'use server';

import {
  processarEstadoDaManutencao,
  processarEstadoDoIncidente,
  processarIncidente,
  processarManutencao,
  type EstadoMutacaoHistorico,
} from '@/lib/infraestrutura/fluxo-historico';

/**
 * As quatro escritas do histórico de infraestrutura (tarefa 6.10).
 *
 * Só repassam para o fluxo, como as outras ações do Painel: sessão, CSRF,
 * permissão, validação, a ordem das escritas e a trilha moram em `lib/`, que o
 * teste alcança sem simular o framework.
 *
 * Sem `revalidatePath`: a tela é `force-dynamic` e o componente pede
 * `router.refresh()` quando a gravação passa, então a linha do tempo volta com
 * o registro novo no lugar certo.
 */
export async function registrarManutencaoDeInfra(
  _anterior: EstadoMutacaoHistorico,
  dados: FormData,
): Promise<EstadoMutacaoHistorico> {
  return processarManutencao(dados);
}

export async function registrarIncidenteDeInfra(
  _anterior: EstadoMutacaoHistorico,
  dados: FormData,
): Promise<EstadoMutacaoHistorico> {
  return processarIncidente(dados);
}

export async function moverManutencaoDeInfra(
  _anterior: EstadoMutacaoHistorico,
  dados: FormData,
): Promise<EstadoMutacaoHistorico> {
  return processarEstadoDaManutencao(dados);
}

export async function moverIncidenteDeInfra(
  _anterior: EstadoMutacaoHistorico,
  dados: FormData,
): Promise<EstadoMutacaoHistorico> {
  return processarEstadoDoIncidente(dados);
}
