'use server';

import {
  processarCobrancaAvulsa,
  type EstadoAvulsa,
} from '@/lib/financeiro/interno/fluxo-avulsa';

/**
 * Emite a cobrança avulsa (tarefa 5.10, seção 6.5).
 *
 * Só repassa para o fluxo, como as outras ações do Painel: a sessão, o CSRF, a
 * permissão, a validação, a regra de só faturar cliente promovido e a trilha
 * moram em `lib/`, que o teste alcança sem simular o framework.
 *
 * Sem `revalidatePath`: a lista é `force-dynamic` e o componente pede
 * `router.refresh()` quando a emissão passa, então a fatura nova e os totais
 * voltam juntos.
 */
export async function emitirCobrancaAvulsa(
  _anterior: EstadoAvulsa,
  dados: FormData,
): Promise<EstadoAvulsa> {
  return processarCobrancaAvulsa(dados);
}
