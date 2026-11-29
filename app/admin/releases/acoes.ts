'use server';

import {
  processarAgendamento,
  processarEstadoDaAtualizacao,
  processarNota,
  processarRelease,
  processarRemocaoDeNota,
  type EstadoReleaseTela,
} from '@/lib/releases/fluxo-releases';

/**
 * As cinco mutações das versões (tarefa 6.16, seção 6.9).
 *
 * Só repassam para o fluxo, como as outras ações do Painel: a sessão, o CSRF, a
 * permissão, as transições válidas, o agendamento no futuro e a trilha moram em
 * `lib/`, que o teste alcança sem simular o framework.
 *
 * Sem `revalidatePath`: as duas telas são `force-dynamic` e o componente pede
 * `router.refresh()` quando a gravação passa, então a cobertura, as notas e o
 * estado de rascunho voltam juntos.
 */
export async function salvarVersao(
  _anterior: EstadoReleaseTela,
  dados: FormData,
): Promise<EstadoReleaseTela> {
  return processarRelease(dados);
}

export async function salvarNotaDaVersao(
  _anterior: EstadoReleaseTela,
  dados: FormData,
): Promise<EstadoReleaseTela> {
  return processarNota(dados);
}

export async function removerNotaDaVersao(
  _anterior: EstadoReleaseTela,
  dados: FormData,
): Promise<EstadoReleaseTela> {
  return processarRemocaoDeNota(dados);
}

export async function agendarAtualizacaoDeAmbiente(
  _anterior: EstadoReleaseTela,
  dados: FormData,
): Promise<EstadoReleaseTela> {
  return processarAgendamento(dados);
}

export async function mudarEstadoDaAtualizacaoDeAmbiente(
  _anterior: EstadoReleaseTela,
  dados: FormData,
): Promise<EstadoReleaseTela> {
  return processarEstadoDaAtualizacao(dados);
}
