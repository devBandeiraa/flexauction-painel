'use server';

import { redirect } from 'next/navigation';
import { processarLogin, type EstadoLogin } from '@/lib/auth/fluxo-login';
import {
  processarRecuperacao,
  type EstadoRecuperacao,
} from '@/lib/auth/fluxo-recuperacao';
import {
  processarRedefinicao,
  type EstadoRedefinicao,
} from '@/lib/auth/fluxo-redefinicao';
import { encerrarSessao } from '@/lib/auth/login';
import {
  confirmarInscricao,
  iniciarInscricao,
  verificarSegundoFator,
} from '@/lib/auth/fluxo-mfa';
import type { EstadoMfa } from '@/lib/auth/estados';
import { RAIZ_DA_AREA, ROTA_MFA } from '@/lib/auth/rotas';
import {
  cabecalhosAtuais,
  limparCookieSessao,
  limparCsrf,
  requisicaoAtual,
  sessaoDaArea,
} from '@/lib/auth/servidor';
import { banco } from '@/lib/db/driver';
import { protegerMutacao } from '@/lib/seguranca/requisicao';

const AREA = 'PAINEL' as const;

export async function entrarNoPainel(
  _anterior: EstadoLogin,
  dados: FormData,
): Promise<EstadoLogin> {
  const resultado = processarLogin(AREA, dados);
  if (resultado.tipo === 'ok') redirect(resultado.destino);
  return resultado.estado;
}

export async function sairDoPainel(dados: FormData): Promise<void> {
  const db = banco();
  const leitura = sessaoDaArea(AREA);
  // A sessão com MFA pendente também precisa poder sair: quem desistiu no meio
  // do segundo fator não deve ficar com sessão aberta pendurada — e `sessaoDaArea`
  // devolve a sessão justamente nesse caso.
  const sessao = leitura.sessao;
  const { ip } = requisicaoAtual();

  const protecao = protegerMutacao(
    db,
    { method: 'POST', headers: cabecalhosAtuais() },
    {
      area: AREA,
      acao: 'api.mutacao',
      sessaoId: sessao?.id ?? null,
      identidade: sessao?.user_id ?? null,
      enderecoDireto: ip,
    },
    dados,
  );

  if (!protecao.ok) redirect('/admin');

  if (sessao) encerrarSessao(db, sessao);
  limparCookieSessao(AREA);
  limparCsrf(AREA, sessao?.id ?? 'qualquer');
  redirect('/admin/login?saiu=1');
}

/** Começa a inscrição do segundo fator. Só grava por POST, nunca em render. */
export async function iniciarMfa(dados: FormData): Promise<void> {
  iniciarInscricao(AREA, dados);
  redirect(ROTA_MFA[AREA]);
}

/** Confirma a inscrição e devolve os códigos de recuperação uma única vez. */
export async function confirmarMfa(_anterior: EstadoMfa, dados: FormData): Promise<EstadoMfa> {
  return confirmarInscricao(AREA, dados);
}

/** Verifica o segundo fator. Em sucesso não retorna: entra no Painel. */
export async function verificarMfaDaSessao(
  _anterior: EstadoMfa,
  dados: FormData,
): Promise<EstadoMfa> {
  const resultado = verificarSegundoFator(AREA, dados);
  if (resultado.ok) redirect(RAIZ_DA_AREA[AREA]);
  return resultado.estado;
}

/** Pede o link de redefinição de senha do Painel. Resposta sempre igual. */
export async function recuperarSenhaDoPainel(
  _anterior: EstadoRecuperacao,
  dados: FormData,
): Promise<EstadoRecuperacao> {
  return processarRecuperacao(AREA, dados);
}

/** Aplica a senha nova a partir do token do e-mail. */
export async function redefinirSenhaDoPainel(
  _anterior: EstadoRedefinicao,
  dados: FormData,
): Promise<EstadoRedefinicao> {
  return processarRedefinicao(AREA, dados);
}
