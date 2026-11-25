/**
 * Fluxo da redefinição de senha por token, do lado do servidor.
 *
 * Casca: lê a requisição, passa pelo porteiro de mutação e delega a regra para
 * `redefinicao.ts`, que é testável sem servidor.
 *
 * O token chega em campo oculto do formulário, não na URL do POST: assim ele
 * não aparece em log de acesso nem em `Referer` da requisição de envio.
 *
 * O limite de taxa usa a ação `senha.reset.aplicar`. A identidade do limite é o
 * **usuário do token**, quando o token é válido — nunca o token em si, que não
 * entra em log, nem em chave de limite.
 */
import { banco } from '../db/driver.ts';
import { protegerMutacao, mensagemRecusa } from '../seguranca/requisicao.ts';
import { aplicarRedefinicao } from './redefinicao.ts';
import { validarTokenReset } from './recuperacao-senha.ts';
import { cabecalhosAtuais, requisicaoAtual } from './servidor.ts';
import type { EstadoRedefinicao } from './estados.ts';
import type { Area } from './rotas.ts';

export type { EstadoRedefinicao } from './estados.ts';

function texto(dados: FormData, campo: string): string {
  const valor = dados.get(campo);
  return typeof valor === 'string' ? valor : '';
}

export async function processarRedefinicao(
  area: Area,
  dados: FormData,
): Promise<EstadoRedefinicao> {
  const db = banco();
  const token = texto(dados, 'token');
  const { ip, userAgent } = requisicaoAtual();
  const tentativa = Date.now();

  // Leitura só para achar a identidade do limite de taxa. Não consome o token
  // e não decide nada: quem decide é `aplicarRedefinicao`, logo abaixo.
  const alvo = validarTokenReset(db, token);

  const protecao = protegerMutacao(
    db,
    { method: 'POST', headers: cabecalhosAtuais() },
    {
      area,
      acao: 'senha.reset.aplicar',
      identidade: alvo.ok ? alvo.userId : null,
      sessaoId: null,
      enderecoDireto: ip,
    },
    dados,
  );
  if (!protecao.ok) {
    return { erro: mensagemRecusa(protecao), tentativa };
  }

  const resultado = await aplicarRedefinicao(db, {
    area,
    token,
    senha: texto(dados, 'senha'),
    confirmacao: texto(dados, 'confirmacao'),
    ip: protecao.ip,
    userAgent,
  });

  if (resultado.ok) return { concluido: true };

  return {
    erro: resultado.erro,
    campos: resultado.campos,
    problemas: resultado.problemas,
    linkInvalido: resultado.linkInvalido,
    tentativa,
  };
}
