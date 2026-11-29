'use server';

import {
  processarResponsabilidade,
  type EstadoResponsabilidade,
} from '@/lib/infraestrutura/fluxo-responsabilidade';

/**
 * Grava a responsabilidade financeira da infraestrutura (tarefa 6.2, seções
 * 5.6 e 6.7).
 *
 * Só repassa para o fluxo, como as outras ações do Painel: sessão, CSRF,
 * permissão, validação, a ordem das escritas e a trilha moram em `lib/`, que o
 * teste alcança sem simular o framework.
 *
 * Sem `revalidatePath`: a tela é `force-dynamic` e o componente pede
 * `router.refresh()` quando a gravação passa, então o modelo, os itens e o
 * total voltam juntos.
 */
export async function gravarResponsabilidadeFinanceira(
  _anterior: EstadoResponsabilidade,
  dados: FormData,
): Promise<EstadoResponsabilidade> {
  return processarResponsabilidade(dados);
}
