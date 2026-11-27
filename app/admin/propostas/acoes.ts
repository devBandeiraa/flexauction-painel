'use server';

import {
  processarCondicoesDaProposta,
  processarDecisaoDaProposta,
  processarEnvioDaProposta,
  processarIdentidadeDaProposta,
  processarItemDaProposta,
  processarRemocaoDeItem,
  processarRevisaoDaProposta,
  type EstadoProposta,
} from '@/lib/propostas/fluxo-proposta';
import {
  processarConversaoDeProposta,
  type EstadoContrato,
} from '@/lib/contratos/fluxo-contrato';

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

// ---------------------------------------------------------------------------
// Ciclo da versão (tarefa 3.12)
// ---------------------------------------------------------------------------

/** Congela a versão aberta e registra que ela foi apresentada à empresa. */
export async function enviarPropostaAEmpresa(
  _anterior: EstadoProposta,
  dados: FormData,
): Promise<EstadoProposta> {
  return processarEnvioDaProposta(dados);
}

/** Registra a resposta da empresa: aceite, recusa ou expiração. */
export async function registrarRespostaDaProposta(
  _anterior: EstadoProposta,
  dados: FormData,
): Promise<EstadoProposta> {
  return processarDecisaoDaProposta(dados);
}

/** Abre a versão seguinte, com as condições e os itens da atual. */
export async function abrirVersaoNovaDaProposta(
  _anterior: EstadoProposta,
  dados: FormData,
): Promise<EstadoProposta> {
  return processarRevisaoDaProposta(dados);
}

// ---------------------------------------------------------------------------
// Conversão em contrato (tarefa 3.14c)
// ---------------------------------------------------------------------------

/**
 * Converte a proposta aceita em contrato, sem redigitar condição nenhuma.
 *
 * Mora aqui, e não em `app/admin/contratos/acoes.ts`, porque o formulário vive
 * nesta tela: é na coluna de ações da proposta aceita que o gesto nasce. Mesmo
 * corte da criação da proposta, que mora nas ações da ficha do interessado.
 */
export async function converterPropostaAceitaEmContrato(
  _anterior: EstadoContrato,
  dados: FormData,
): Promise<EstadoContrato> {
  return processarConversaoDeProposta(dados);
}
