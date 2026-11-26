'use server';

import {
  processarCondicoesDaProposta,
  processarIdentidadeDaProposta,
  processarItemDaProposta,
  processarRemocaoDeItem,
  type EstadoProposta,
} from '@/lib/propostas/fluxo-proposta';

/**
 * As quatro mutações da tela do construtor de proposta (tarefa 3.11b).
 *
 * Só repassam para o fluxo, como as ações da ficha do interessado, da ficha do
 * cliente e do catálogo: a regra, a sessão, o CSRF, a permissão, a organização
 * dona e a trilha moram em `lib/`, que o teste alcança sem simular o framework.
 *
 * **Sem `revalidatePath`**: a tela é `force-dynamic` e o componente pede
 * `router.refresh()` quando a resposta chega — na gravação e também na recusa,
 * porque recusa aqui costuma ser tela velha. A releitura traz a lista de itens,
 * os dois totais e as pendências de agora, todos juntos.
 *
 * A criação da proposta **não** está aqui: ela nasce na ficha do interessado e
 * mora em `app/admin/interessados/acoes.ts`, junto das outras ações daquela
 * tela, porque é lá que o formulário dela vive.
 */

export async function gravarIdentidadeDaProposta(
  _anterior: EstadoProposta,
  dados: FormData,
): Promise<EstadoProposta> {
  return processarIdentidadeDaProposta(dados);
}

export async function gravarCondicoesDaProposta(
  _anterior: EstadoProposta,
  dados: FormData,
): Promise<EstadoProposta> {
  return processarCondicoesDaProposta(dados);
}

/** Acrescenta ou altera um item. A presença de `itemId` separa as duas. */
export async function gravarItemDaProposta(
  _anterior: EstadoProposta,
  dados: FormData,
): Promise<EstadoProposta> {
  return processarItemDaProposta(dados);
}

export async function removerItemDaProposta(
  _anterior: EstadoProposta,
  dados: FormData,
): Promise<EstadoProposta> {
  return processarRemocaoDeItem(dados);
}
