'use server';

import {
  processarCobrancaAvulsa,
  type EstadoAvulsa,
} from '@/lib/financeiro/interno/fluxo-avulsa';
import {
  processarLancamentoManual,
  type EstadoLancamento,
} from '@/lib/financeiro/interno/fluxo-lancamento';
import {
  processarPolitica,
  type EstadoPolitica,
} from '@/lib/financeiro/interno/fluxo-politica';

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

/**
 * Registra um pagamento recebido fora do gateway (tarefa 5.11, seção 6.5).
 *
 * Só repassa para o fluxo, como as outras ações do Painel: sessão, CSRF,
 * permissão, validação, o teto do saldo e a trilha moram em `lib/`.
 *
 * Sem `revalidatePath`: a conciliação é `force-dynamic` e o componente pede
 * `router.refresh()` quando o lançamento passa, então a fila, o saldo e o
 * histórico voltam juntos.
 */
export async function lancarPagamento(
  _anterior: EstadoLancamento,
  dados: FormData,
): Promise<EstadoLancamento> {
  return processarLancamentoManual(dados);
}

/**
 * Grava a política de suspensão por inadimplência (tarefa 5.14, seções 5.5,
 * 6.5 e 15).
 *
 * Só repassa para o fluxo, como as outras ações do Painel: sessão, CSRF,
 * permissão, validação, a resolução do alvo e a trilha moram em `lib/`.
 *
 * Sem `revalidatePath`: a tela é `force-dynamic` e o componente pede
 * `router.refresh()` quando a gravação passa, então a política vigente e o
 * histórico voltam juntos.
 */
export async function gravarPoliticaInadimplencia(
  _anterior: EstadoPolitica,
  dados: FormData,
): Promise<EstadoPolitica> {
  return processarPolitica(dados);
}
