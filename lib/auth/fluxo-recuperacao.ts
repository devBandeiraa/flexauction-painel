/**
 * Fluxo da solicitação de redefinição de senha, do lado do servidor.
 *
 * A resposta é **sempre a mesma**, exista o e-mail ou não (seção 8): a tela de
 * recuperação não pode virar um verificador de quem tem conta na plataforma. O
 * motivo real — enviado, desconhecido, inativo, limite por hora — fica na
 * trilha de auditoria, que `solicitarRedefinicao` já grava.
 */
import { banco } from '../db/driver.ts';
import { protegerMutacao, mensagemRecusa } from '../seguranca/requisicao.ts';
import { solicitarRedefinicao } from './recuperacao-senha.ts';
import { ESCOPO_DA_AREA, normalizarEmail, type Area } from './login.ts';
import { cabecalhosAtuais, requisicaoAtual } from './servidor.ts';
import { log } from '../log.ts';
import type { EstadoRecuperacao } from './estados.ts';

export type { EstadoRecuperacao } from './estados.ts';

export async function processarRecuperacao(
  area: Area,
  dados: FormData,
  tentativa = Date.now(),
): Promise<EstadoRecuperacao> {
  const db = banco();
  const bruto = dados.get('email');
  const email = normalizarEmail(typeof bruto === 'string' ? bruto : '');
  const { ip, userAgent } = requisicaoAtual();

  const protecao = protegerMutacao(
    db,
    { method: 'POST', headers: cabecalhosAtuais() },
    {
      area,
      acao: 'senha.reset.solicitar',
      identidade: email || null,
      sessaoId: null,
      enderecoDireto: ip,
    },
    dados,
  );
  if (!protecao.ok) {
    return { erro: mensagemRecusa(protecao), email, tentativa };
  }

  if (email === '' || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
    return { campos: { email: 'Informe um e-mail válido.' }, email, tentativa };
  }

  // **Sem `await`.** Esperar o envio faria o endereço que existe pagar a
  // latência do provedor de e-mail, enquanto o inexistente volta em
  // milissegundos — a mesma frase na tela, dois tempos de resposta diferentes,
  // e a tela vira consulta de quem é cliente. A promessa segue sozinha; o erro
  // dela vai para o log, porque ninguém está esperando por ele.
  void solicitarRedefinicao(db, {
    email,
    escopo: ESCOPO_DA_AREA[area],
    ip: protecao.ip,
    userAgent,
  }).catch((erro: unknown) => {
    log.error('senha.reset.solicitacao_falhou', { erro: String(erro) });
  });

  return { concluido: true, email };
}
