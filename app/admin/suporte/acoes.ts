'use server';

import {
  processarAtribuicao,
  processarClassificacao,
  processarEscrita,
  type EstadoFila,
} from '@/lib/suporte/fluxo-fila';

/**
 * As três mutações da fila de chamados (tarefa 6.13, seção 6.8).
 *
 * Só repassam para o fluxo, como as outras ações do Painel: a sessão, o CSRF, a
 * permissão, as transições válidas, a visibilidade da mensagem e a trilha moram
 * em `lib/`, que o teste alcança sem simular o framework.
 *
 * Sem `revalidatePath`: as duas telas são `force-dynamic` e o componente pede
 * `router.refresh()` quando a gravação passa, então o estado novo, o histórico
 * e o prazo recalculado voltam juntos.
 */
export async function atribuirResponsavelDoChamado(
  _anterior: EstadoFila,
  dados: FormData,
): Promise<EstadoFila> {
  return processarAtribuicao(dados);
}

export async function classificarChamadoDaFila(
  _anterior: EstadoFila,
  dados: FormData,
): Promise<EstadoFila> {
  return processarClassificacao(dados);
}

export async function escreverNoChamadoDaFila(
  _anterior: EstadoFila,
  dados: FormData,
): Promise<EstadoFila> {
  return processarEscrita(dados);
}
