'use server';

import { processarRevelacaoDeCpf, type EstadoCpf } from '@/lib/clientes/fluxo-cpf';
import {
  processarMudancaDeEstado,
  type EstadoMutacaoCliente,
} from '@/lib/clientes/fluxo-cliente';
import {
  processarDecisaoCadastral,
  type EstadoDecisaoCadastral,
} from '@/lib/clientes/fluxo-solicitacao';
import {
  processarAcessoAoProduto,
  type EstadoAcessoProduto,
} from '@/lib/produto/fluxo-acesso';

/**
 * A leitura auditada do CPF (tarefa 3.9b).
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

/**
 * Mudar o estado do cliente (tarefa 3.9c, seções 6.3 e 7).
 *
 * Primeira ação **de escrita de verdade** destas telas: até aqui a ficha só
 * lia. Como as outras do Painel, só repassa para o fluxo — a sessão, o CSRF, a
 * permissão, as transições válidas, o motivo obrigatório e a trilha moram em
 * `lib/`, que o teste alcança sem simular o framework.
 *
 * Sem `revalidatePath`: a ficha é `force-dynamic` e o componente pede
 * `router.refresh()` quando a gravação passa, então o estado novo, o histórico
 * e os destinos válidos voltam juntos.
 */
export async function mudarEstadoDoCliente(
  _anterior: EstadoMutacaoCliente,
  dados: FormData,
): Promise<EstadoMutacaoCliente> {
  return processarMudancaDeEstado(dados);
}

/**
 * Decide o pedido de alteração de dado sensível (tarefa 4.4, seção 5.2).
 *
 * Só repassa para o fluxo, como as outras ações da ficha. Sem
 * `revalidatePath`: a ficha é `force-dynamic` e o componente pede
 * `router.refresh()` quando a decisão passa, então o cadastro aplicado, a
 * lista de pendentes e o histórico voltam juntos.
 */
export async function decidirPedidoCadastral(
  _anterior: EstadoDecisaoCadastral,
  dados: FormData,
): Promise<EstadoDecisaoCadastral> {
  return processarDecisaoCadastral(dados);
}

/**
 * Cadastra os endereços do produto e libera ou bloqueia o acesso (tarefa 4.13,
 * seção 5.7).
 *
 * Só repassa para o fluxo, como as outras ações da ficha. Sem `revalidatePath`:
 * a ficha é `force-dynamic` e o componente pede `router.refresh()`, então a
 * ficha de acesso, a data da liberação e o autor dela voltam juntos.
 */
export async function salvarAcessoDoCliente(
  _anterior: EstadoAcessoProduto,
  dados: FormData,
): Promise<EstadoAcessoProduto> {
  return processarAcessoAoProduto(dados);
}
