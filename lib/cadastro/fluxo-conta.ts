/**
 * Fluxo do primeiro passo do cadastro (seção 4.2) do lado do servidor: o que a
 * Server Action precisa fazer entre receber o formulário e levar a pessoa ao
 * passo da empresa.
 *
 * Ordem das barreiras, da mais barata para a mais cara:
 *
 *  1. `protegerMutacao`: método, origem, CSRF e os dois limites de taxa, com a
 *     ação `cadastro.criar` do catálogo — a superfície é pública, então é por
 *     aqui que entra robô;
 *  2. `criarContaRepresentante`, que valida tudo de novo no servidor e grava
 *     numa transação só;
 *  3. sessão aberta na hora, e o e-mail de confirmação a caminho.
 *
 * **Por que a sessão abre antes de o e-mail ser confirmado**: o cadastro tem
 * vários passos e a pessoa precisa continuar agora, não depois de sair da
 * página para abrir a caixa de entrada. A confirmação não trava nem o
 * preenchimento nem o envio (D-067); ela serve à entrega do que vem depois.
 * Em nenhum momento disso a conta vira cliente: a organização está em
 * `PROSPECT` e nada do produto foi liberado.
 */
import { banco } from '../db/driver.ts';
import { protegerMutacao, mensagemRecusa } from '../seguranca/requisicao.ts';
import {
  criarContaRepresentante,
  DOCUMENTO_DO_CADASTRO,
  type EntradaConta,
} from './conta-representante.ts';
import { enviarConfirmacaoEmail } from './confirmacao-email.ts';
import { atualizarSituacaoCadastral } from './situacao-cnpj.ts';
import { documentoLegal } from '../dominio/legal.ts';
import {
  cabecalhosAtuais,
  definirCookieSessao,
  requisicaoAtual,
  rotacionarCsrfParaSessao,
} from '../auth/servidor.ts';
import { criarSessao } from '../auth/sessao.ts';
import { log } from '../log.ts';
import type { EstadoConta } from './estados.ts';

export type { EstadoConta } from './estados.ts';

/** Onde o cadastro continua depois do primeiro passo. */
export const ROTA_PASSO_EMPRESA = '/central/cadastro/empresa';

export type ResultadoFluxoConta =
  | { tipo: 'erro'; estado: EstadoConta }
  | { tipo: 'ok'; destino: string };

function texto(dados: FormData, nome: string): string {
  const valor = dados.get(nome);
  return typeof valor === 'string' ? valor : '';
}

/**
 * Campos que voltam para a tela quando a resposta é erro. A senha **não** está
 * na lista: devolvê-la significaria ter a senha em claro no estado do
 * formulário, que é exatamente o que não se faz.
 */
const CAMPOS_DEVOLVIDOS = [
  'nome',
  'email',
  'telefone',
  'cargo',
  'cargoOutro',
  'razaoSocial',
  'cnpj',
] as const;

function devolver(dados: FormData): Record<string, string> {
  const valores: Record<string, string> = {};
  for (const campo of CAMPOS_DEVOLVIDOS) valores[campo] = texto(dados, campo);
  return valores;
}

export function entradaDoFormulario(dados: FormData): EntradaConta {
  return {
    nome: texto(dados, 'nome'),
    email: texto(dados, 'email'),
    telefone: texto(dados, 'telefone'),
    cargo: texto(dados, 'cargo'),
    cargoOutro: texto(dados, 'cargoOutro'),
    senha: texto(dados, 'senha'),
    razaoSocial: texto(dados, 'razaoSocial'),
    cnpj: texto(dados, 'cnpj'),
    aceitouAviso: dados.get('aceitouAviso') !== null,
    // A versão vem do campo oculto da própria página: é assim que o servidor
    // sabe **qual texto** a pessoa tinha na tela. Divergente do catálogo, o
    // cadastro é recusado em vez de registrar aceite de texto não lido.
    versaoAviso: texto(dados, 'versaoAviso'),
  };
}

export function processarConta(dados: FormData, tentativa = Date.now()): ResultadoFluxoConta {
  const db = banco();
  const entrada = entradaDoFormulario(dados);
  const { ip, userAgent } = requisicaoAtual();
  const email = entrada.email.trim().toLowerCase();

  const protecao = protegerMutacao(
    db,
    { method: 'POST', headers: cabecalhosAtuais() },
    {
      area: 'PUBLICO',
      acao: 'cadastro.criar',
      identidade: email || null,
      sessaoId: null,
      enderecoDireto: ip,
    },
    dados,
  );
  if (!protecao.ok) {
    return {
      tipo: 'erro',
      estado: { erro: mensagemRecusa(protecao), valores: devolver(dados), tentativa },
    };
  }

  // Versão ausente no formulário (campo oculto perdido, página muito antiga):
  // trata como divergência, que é o que ela é.
  if (entrada.versaoAviso === '') {
    entrada.versaoAviso = 'desconhecida';
  }

  const resultado = criarContaRepresentante(db, entrada, {
    origem: { area: 'PUBLICO', ip: protecao.ip, userAgent },
  });

  if (!resultado.ok) {
    return {
      tipo: 'erro',
      estado: { campos: resultado.erros, valores: devolver(dados), tentativa },
    };
  }

  const { sessao, token } = criarSessao(
    db,
    {
      userId: resultado.userId,
      escopo: 'CLIENTE',
      organizationId: resultado.organizationId,
      ip: protecao.ip,
      userAgent,
    },
  );
  definirCookieSessao('CENTRAL', token);
  rotacionarCsrfParaSessao('CENTRAL', sessao.id);

  // Sem `await`: o envio fala com um provedor externo e a pessoa não tem o que
  // fazer com essa espera. Falha vai para o log, e a tela do passo seguinte
  // oferece reenviar.
  void enviarConfirmacaoEmail(db, {
    userId: resultado.userId,
    origem: { area: 'PUBLICO', ip: protecao.ip, userAgent },
  }).catch((erro: unknown) => {
    log.error('cadastro.email.confirmacao_falhou', { erro: String(erro) });
  });

  // Mesmo desenho, mesmo motivo (tarefa 3.18): a situação cadastral do CNPJ
  // vem de serviço de terceiro, não é barreira de cadastro e ninguém fica
  // esperando por ela. Com o adaptador `dev` nada visível muda; o que muda é o
  // caminho existir para quando o fornecedor for contratado.
  void atualizarSituacaoCadastral(db, {
    leadId: resultado.leadId,
    organizationId: resultado.organizationId,
    origem: { area: 'PUBLICO', ip: protecao.ip, userAgent },
  }).catch((erro: unknown) => {
    log.error('cadastro.situacao_cadastral.falhou', { erro: String(erro) });
  });

  return { tipo: 'ok', destino: ROTA_PASSO_EMPRESA };
}

/** Versão do aviso de privacidade que a página do cadastro exibe hoje. */
export function versaoAvisoAtual(): string {
  return documentoLegal(DOCUMENTO_DO_CADASTRO).versao;
}
