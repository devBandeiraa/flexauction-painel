'use server';

import { processarRevelacaoDeCpf, type EstadoCpf } from '@/lib/clientes/fluxo-cpf';

/**
 * A única mutação das telas de cliente (tarefa 3.9b).
 *
 * "Mutação" porque ela **escreve**: o que ela grava é a trilha da leitura do
 * CPF, antes de devolver o número (D-169). Ler dado pessoal sensível é ato
 * registrado, e por isso passa por Server Action com CSRF em vez de vir no
 * payload da página.
 *
 * Só repassa para o fluxo, como as ações da ficha do interessado e do catálogo:
 * a regra, a sessão, o CSRF e a trilha moram em `lib/`, que o teste alcança sem
 * simular o framework.
 *
 * Sem `revalidatePath` e sem releitura: o número não está na página, então não
 * há o que revalidar — e revalidar apagaria a resposta que a pessoa pediu.
 */
export async function revelarCpfDoCliente(
  _anterior: EstadoCpf,
  dados: FormData,
): Promise<EstadoCpf> {
  return processarRevelacaoDeCpf(dados);
}
