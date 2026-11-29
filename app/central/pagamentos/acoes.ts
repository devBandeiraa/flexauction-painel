'use server';

import { revalidatePath } from 'next/cache';
import {
  processarCartao,
  processarRemocaoDeCartao,
  processarTrocaDePrincipal,
  type EstadoCartao,
} from '@/lib/financeiro/fluxo-cartao';
import {
  processarPagamentoDeFatura,
  type EstadoPagamento,
} from '@/lib/financeiro/fluxo-pagamento';
import { ROTA_PAGAMENTOS_CENTRAL } from '@/lib/central/pagamentos';

/**
 * As três ações do meio de pagamento (seção 5.5, tarefa 5.5).
 *
 * Nenhuma delas decide nada: o fluxo confere a sessão e o porteiro de mutação, e
 * o serviço tem a permissão, o limite de cartões, a promoção do principal, o
 * recorte por empresa e a trilha.
 *
 * `revalidatePath` depois de cada sucesso não é detalhe de cache: a lista de
 * cartões é lida no servidor, e sem revalidar a confirmação ("cartão ···· 4242
 * cadastrado") apareceria acima de uma lista que ainda não o tem — a tela
 * afirmando uma coisa e mostrando outra.
 */
export async function cadastrarCartaoDaEmpresa(
  _anterior: EstadoCartao,
  dados: FormData,
): Promise<EstadoCartao> {
  const estado = await processarCartao(dados);
  if (estado.registrado) revalidatePath(ROTA_PAGAMENTOS_CENTRAL);
  return estado;
}

export async function tornarCartaoPrincipal(
  _anterior: EstadoCartao,
  dados: FormData,
): Promise<EstadoCartao> {
  const estado = await processarTrocaDePrincipal(dados);
  if (estado.tornadoPrincipal) revalidatePath(ROTA_PAGAMENTOS_CENTRAL);
  return estado;
}

export async function removerCartaoDaEmpresa(
  _anterior: EstadoCartao,
  dados: FormData,
): Promise<EstadoCartao> {
  const estado = await processarRemocaoDeCartao(dados);
  if (estado.removido) revalidatePath(ROTA_PAGAMENTOS_CENTRAL);
  return estado;
}

/**
 * Pagar uma fatura (seção 5.5, tarefa 5.7).
 *
 * Como as três acima, não decide nada: o fluxo confere a sessão e o porteiro de
 * mutação, e o serviço tem a permissão, a situação da fatura, o saldo, o cartão,
 * a idempotência, o recorte por empresa e a trilha. `revalidatePath` depois de
 * qualquer desfecho — inclusive a recusa — porque uma tentativa recusada muda o
 * histórico de cobranças que a mesma tela mostra.
 */
export async function pagarFaturaDaEmpresa(
  _anterior: EstadoPagamento,
  dados: FormData,
): Promise<EstadoPagamento> {
  const estado = await processarPagamentoDeFatura(dados);
  revalidatePath(ROTA_PAGAMENTOS_CENTRAL);
  return estado;
}
