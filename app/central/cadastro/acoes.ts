'use server';

import { processarEmpresa } from '@/lib/cadastro/fluxo-empresa';
import { processarResposta } from '@/lib/cadastro/fluxo-complementacao';
import type { EstadoEmpresa, EstadoResposta } from '@/lib/cadastro/estados';

/**
 * Salva os dados da empresa do cadastro aberto da organização da sessão.
 *
 * Sem `revalidatePath`: as telas do cadastro são `force-dynamic` e leem o lead a
 * cada requisição, então a próxima navegação já mostra o estado novo. Invalidar
 * cache que não existe só acrescentaria uma dependência de runtime à ação.
 */
export async function salvarEmpresa(
  _anterior: EstadoEmpresa,
  dados: FormData,
): Promise<EstadoEmpresa> {
  return processarEmpresa(dados);
}

/**
 * Registra a resposta do interessado a um pedido de complementação (seção 4.6).
 *
 * Sem `revalidatePath`, como as outras ações do cadastro: a tela é
 * `force-dynamic` e o componente pede `router.refresh()` quando a resposta
 * passa, então a lista já volta com o estado novo.
 */
export async function responderPedido(
  _anterior: EstadoResposta,
  dados: FormData,
): Promise<EstadoResposta> {
  return processarResposta(dados);
}
