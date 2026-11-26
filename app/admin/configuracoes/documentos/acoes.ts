'use server';

import {
  processarAtivacaoDeTipo,
  processarCriacaoDeTipo,
  processarEdicaoDeTipo,
  type EstadoCatalogo,
} from '@/lib/documentos/fluxo-catalogo';

/**
 * As três ações da configuração do catálogo (tarefa 3.7b, seção 4.4).
 *
 * Cada uma só repassa para o fluxo, como as ações da ficha do interessado: a
 * regra, a sessão, o CSRF e a trilha moram em `lib/`, que o teste alcança sem
 * simular o framework.
 *
 * Sem `revalidatePath`: a tela é `force-dynamic` e o componente pede
 * `router.refresh()` quando a requisição volta, então a lista aparece com o
 * estado novo — inclusive as travas, que dependem do dado de hoje.
 */
export async function criarTipoDoCatalogo(
  _anterior: EstadoCatalogo,
  dados: FormData,
): Promise<EstadoCatalogo> {
  return processarCriacaoDeTipo(dados);
}

export async function editarTipoDoCatalogo(
  _anterior: EstadoCatalogo,
  dados: FormData,
): Promise<EstadoCatalogo> {
  return processarEdicaoDeTipo(dados);
}

/** Desativar e reativar: mesma linha mudando, formulário próprio de um botão. */
export async function alternarAtivacaoDoTipo(
  _anterior: EstadoCatalogo,
  dados: FormData,
): Promise<EstadoCatalogo> {
  return processarAtivacaoDeTipo(dados);
}
