'use server';

import {
  processarDecisao,
  type EstadoMutacaoMudanca,
} from '@/lib/infraestrutura/fluxo-solicitacao';

/**
 * Decide uma solicitação de mudança de infraestrutura (tarefa 6.8, seções 5.6,
 * 6.7 e 7).
 *
 * Só repassa para a borda: sessão, CSRF, permissão, transições válidas, os
 * requisitos de execução, a ordem das escritas e a trilha moram em `lib/`.
 */
export async function decidirSolicitacaoDeMudanca(
  _anterior: EstadoMutacaoMudanca,
  dados: FormData,
): Promise<EstadoMutacaoMudanca> {
  return processarDecisao(dados);
}
