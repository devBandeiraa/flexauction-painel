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
import {
  processarConfirmacaoDoSegundoFator,
  processarDesativacaoDoSegundoFator,
  processarInicioDoSegundoFator,
  type EstadoSeguranca,
} from '@/lib/central/fluxo-seguranca';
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

const AREA = 'CENTRAL' as const;

/** Entra na Central. Em sucesso não retorna: redireciona. */
export async function entrarNaCentral(
  _anterior: EstadoLogin,
  dados: FormData,
): Promise<EstadoLogin> {
  const resultado = processarLogin(AREA, dados);
  // `redirect` lança para interromper a ação; precisa ficar fora de try/catch.
  if (resultado.tipo === 'ok') redirect(resultado.destino);
  return resultado.estado;
}

/**
 * Sai da Central.
 *
 * Mesmo o logout passa pelo porteiro de mutação: sem isso, um site de terceiro
 * poderia derrubar a sessão de quem está trabalhando — incômodo pequeno, mas é
 * uma mutação de estado como qualquer outra.
 *
 * A sessão é revogada no banco antes de o cookie ser apagado. Na ordem inversa,
 * um cookie copiado continuaria valendo.
 */
export async function sairDaCentral(dados: FormData): Promise<void> {
  const db = banco();
  const leitura = sessaoDaArea(AREA);
  const { ip } = requisicaoAtual();

  const protecao = protegerMutacao(
    db,
    { method: 'POST', headers: cabecalhosAtuais() },
    {
      area: AREA,
      acao: 'api.mutacao',
      sessaoId: leitura.sessao?.id ?? null,
      identidade: leitura.sessao?.user_id ?? null,
      enderecoDireto: ip,
    },
    dados,
  );

  // Recusa não apaga nada: apagar o cookie já entregaria a um terceiro o
  // efeito que ele queria. A sessão segue de pé e a pessoa continua onde está.
  if (!protecao.ok) redirect('/central');

  if (leitura.sessao) encerrarSessao(db, leitura.sessao);
  limparCookieSessao(AREA);
  limparCsrf(AREA, leitura.sessao?.id ?? 'qualquer');
  redirect('/central/login?saiu=1');
}

/** Pede o link de redefinição de senha da Central. Resposta sempre igual. */
export async function recuperarSenhaDaCentral(
  _anterior: EstadoRecuperacao,
  dados: FormData,
): Promise<EstadoRecuperacao> {
  return processarRecuperacao(AREA, dados);
}

// ---------------------------------------------------------------------------
// Segundo fator. Na Central ele é oferecido, não imposto (seção 8): a tela só
// aparece para quem tem a sessão marcada com segundo fator pendente.
// ---------------------------------------------------------------------------

export async function iniciarMfaDaCentral(dados: FormData): Promise<void> {
  iniciarInscricao(AREA, dados);
  redirect(ROTA_MFA[AREA]);
}

export async function confirmarMfaDaCentral(
  _anterior: EstadoMfa,
  dados: FormData,
): Promise<EstadoMfa> {
  return confirmarInscricao(AREA, dados);
}

export async function verificarMfaDaCentral(
  _anterior: EstadoMfa,
  dados: FormData,
): Promise<EstadoMfa> {
  const resultado = verificarSegundoFator(AREA, dados);
  if (resultado.ok) redirect(RAIZ_DA_AREA[AREA]);
  return resultado.estado;
}

// ---------------------------------------------------------------------------
// Segundo fator da própria conta, na tela de segurança da Central (seção 8;
// tarefa 4.14). Casca: cada função só nomeia a sua etapa. A conta é a da
// sessão — nenhuma das três aceita identificador de usuário.
// ---------------------------------------------------------------------------

export async function iniciarSegundoFatorDaConta(
  _anterior: EstadoSeguranca,
  dados: FormData,
): Promise<EstadoSeguranca> {
  return processarInicioDoSegundoFator(dados);
}

export async function confirmarSegundoFatorDaConta(
  _anterior: EstadoSeguranca,
  dados: FormData,
): Promise<EstadoSeguranca> {
  return processarConfirmacaoDoSegundoFator(dados);
}

export async function desativarSegundoFatorDaConta(
  _anterior: EstadoSeguranca,
  dados: FormData,
): Promise<EstadoSeguranca> {
  return processarDesativacaoDoSegundoFator(dados);
}

/** Aplica a senha nova a partir do token do e-mail. */
export async function redefinirSenhaDaCentral(
  _anterior: EstadoRedefinicao,
  dados: FormData,
): Promise<EstadoRedefinicao> {
  return processarRedefinicao(AREA, dados);
}
