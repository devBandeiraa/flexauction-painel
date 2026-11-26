'use server';

import {
  processarAtribuicao,
  processarClassificacao,
  processarOrigem,
  type EstadoControleLead,
} from '@/lib/crm/fluxo-ficha-lead';

/**
 * Os três controles da ficha do interessado (seção 6.2, item 3).
 *
 * Cada ação só repassa para o fluxo, como as ações do cadastro: a regra, a
 * sessão, o CSRF e a trilha moram em `lib/crm/`, que o teste alcança sem
 * simular o framework.
 *
 * Sem `revalidatePath`: a ficha é `force-dynamic` e o componente pede
 * `router.refresh()` quando a gravação passa, então a tela volta com o estado
 * novo — e a trilha de auditoria também.
 */
export async function classificarInteressado(
  _anterior: EstadoControleLead,
  dados: FormData,
): Promise<EstadoControleLead> {
  return processarClassificacao(dados);
}

export async function atribuirInteressado(
  _anterior: EstadoControleLead,
  dados: FormData,
): Promise<EstadoControleLead> {
  return processarAtribuicao(dados);
}

export async function registrarOrigemDoInteressado(
  _anterior: EstadoControleLead,
  dados: FormData,
): Promise<EstadoControleLead> {
  return processarOrigem(dados);
}
