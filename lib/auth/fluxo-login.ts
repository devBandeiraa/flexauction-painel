/**
 * Fluxo de login do lado do servidor: o que uma Server Action precisa fazer
 * entre receber o formulário e entregar o cookie.
 *
 * Fica separado do arquivo `'use server'` porque um módulo de ações só pode
 * exportar função assíncrona — tipo e constante ficariam proibidos ali. E fica
 * separado de `login.ts` porque `login.ts` não conhece HTTP.
 *
 * Ordem das barreiras, da mais barata para a mais cara:
 *
 *  1. `protegerMutacao`: método, origem, CSRF e os dois limites de taxa;
 *  2. validação de forma dos campos, **no servidor** (seção 11);
 *  3. `autenticar`: credencial, bloqueio por tentativas e abertura da sessão.
 */
import { banco } from '../db/driver.ts';
import { protegerMutacao, mensagemRecusa } from '../seguranca/requisicao.ts';
import { CAMPO_CSRF } from '../seguranca/csrf-comum.ts';
import {
  autenticar,
  mensagemFalhaLogin,
  normalizarEmail,
  type Area,
} from './login.ts';
import type { EstadoLogin } from './estados.ts';
import {
  cabecalhosAtuais,
  definirCookieSessao,
  destinoSeguro,
  limparCsrf,
  requisicaoAtual,
  rotacionarCsrfParaSessao,
} from './servidor.ts';

export type { EstadoLogin } from './estados.ts';

export type ResultadoFluxo =
  | { tipo: 'erro'; estado: EstadoLogin }
  | { tipo: 'ok'; destino: string };

function texto(dados: FormData, nome: string): string {
  const valor = dados.get(nome);
  return typeof valor === 'string' ? valor : '';
}

/** Validação de forma. Não diz se a conta existe — isso é papel de `autenticar`. */
function validar(email: string, senha: string): EstadoLogin['campos'] {
  const campos: { email?: string; senha?: string } = {};
  if (email === '') campos.email = 'Informe seu e-mail.';
  // Validação deliberadamente frouxa: a regra do que é um endereço válido é do
  // servidor de e-mail, não nossa. Barrar "sem arroba" pega o erro de digitação
  // sem recusar endereço legítimo de formato incomum.
  else if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) campos.email = 'E-mail em formato inválido.';
  else if (email.length > 254) campos.email = 'E-mail longo demais.';
  if (senha === '') campos.senha = 'Informe sua senha.';
  return Object.keys(campos).length > 0 ? campos : undefined;
}

export function processarLogin(
  area: Area,
  dados: FormData,
  tentativa = Date.now(),
): ResultadoFluxo {
  const db = banco();
  const email = normalizarEmail(texto(dados, 'email'));
  const senha = texto(dados, 'senha');
  const { ip, userAgent } = requisicaoAtual();

  const protecao = protegerMutacao(
    db,
    { method: 'POST', headers: cabecalhosAtuais() },
    { area, acao: 'login', identidade: email || null, sessaoId: null, enderecoDireto: ip },
    dados,
  );

  if (!protecao.ok) {
    // Token incompatível com o vínculo anônimo da área (acontece quando sobra o
    // cookie de uma sessão anterior): apaga, para o middleware semear um novo e
    // a tentativa seguinte funcionar sem o usuário entender de CSRF.
    if (protecao.motivo !== 'limite_excedido' && texto(dados, CAMPO_CSRF) !== '') {
      limparCsrf(area);
    }
    return {
      tipo: 'erro',
      estado: { erro: mensagemRecusa(protecao), email, tentativa },
    };
  }

  const campos = validar(email, senha);
  if (campos) {
    return { tipo: 'erro', estado: { campos, email, tentativa } };
  }

  const resultado = autenticar(db, { email, senha, area, ip: protecao.ip, userAgent });
  if (!resultado.ok) {
    return { tipo: 'erro', estado: { erro: mensagemFalhaLogin(resultado), email, tentativa } };
  }

  definirCookieSessao(area, resultado.token);
  rotacionarCsrfParaSessao(area, resultado.sessao.id);

  // Com segundo fator pendente, o destino pedido é ignorado: a tela de MFA é a
  // única parada possível até o fator ser verificado.
  const destino = resultado.mfaPendente
    ? resultado.destino
    : destinoSeguro(area, texto(dados, 'destino') || null);

  return { tipo: 'ok', destino };
}
