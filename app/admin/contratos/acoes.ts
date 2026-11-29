'use server';

import {
  processarAberturaDeAditivo,
  processarAceiteDoContrato,
  processarRetiradaDeVersao,
  processarEnvioDoContrato,
  type EstadoContrato,
} from '@/lib/contratos/fluxo-contrato';
import {
  processarCriacaoDaCobranca,
  processarMudancaDeEstadoDaCobranca,
  type EstadoCobranca,
} from '@/lib/financeiro/fluxo-assinatura';
import {
  processarEmissaoDeFatura,
  processarMudancaDeEstadoDaFatura,
} from '@/lib/financeiro/fluxo-fatura';

/**
 * As duas mutações da tela do contrato (tarefa 3.14c).
 *
 * Só repassam para o fluxo, como as ações das outras telas do Painel: a regra,
 * a sessão, o CSRF, a permissão, a organização dona e a trilha moram em `lib/`,
 * que o teste alcança sem simular o framework.
 *
 * **Sem `revalidatePath`**: a tela é `force-dynamic` e o componente pede
 * `router.refresh()` quando a resposta chega — na gravação e também na recusa,
 * porque recusa aqui costuma ser tela velha.
 *
 * A **conversão** não está aqui: ela nasce na coluna de ações da tela da
 * proposta e mora em `app/admin/propostas/acoes.ts`, junto das outras ações
 * daquela tela, porque é lá que o formulário dela vive. Mesmo corte da criação
 * da proposta, que mora na ficha do interessado.
 */

/** Congela a versão, grava o documento e apresenta o contrato à empresa. */
export async function enviarContratoAEmpresa(
  _anterior: EstadoContrato,
  dados: FormData,
): Promise<EstadoContrato> {
  return processarEnvioDoContrato(dados);
}

/** Registra o aceite recebido fora da plataforma e ativa o contrato. */
export async function registrarAceiteDoContrato(
  _anterior: EstadoContrato,
  dados: FormData,
): Promise<EstadoContrato> {
  return processarAceiteDoContrato(dados);
}

/** Abre a versão seguinte do contrato em vigor: aditivo ou renovação. */
export async function abrirVersaoNovaDoContrato(
  _anterior: EstadoContrato,
  dados: FormData,
): Promise<EstadoContrato> {
  return processarAberturaDeAditivo(dados);
}

/** Retira a versão apresentada que ficou sem resposta da empresa. */
export async function retirarVersaoApresentada(
  _anterior: EstadoContrato,
  dados: FormData,
): Promise<EstadoContrato> {
  return processarRetiradaDeVersao(dados);
}

/**
 * Gera a cobrança recorrente a partir deste contrato (tarefa 5.3).
 *
 * Mora aqui, com as ações da tela do contrato, porque é desta tela que o gesto
 * nasce: a cobrança é derivada do instrumento ativo, e a conferência das
 * condições acontece ao lado do que foi aceito.
 */
export async function gerarCobrancaDoContrato(
  _anterior: EstadoCobranca,
  dados: FormData,
): Promise<EstadoCobranca> {
  return processarCriacaoDaCobranca(dados);
}

/** Move a cobrança deste contrato de estado, pelo mapa da seção 7. */
export async function mudarEstadoDaCobranca(
  _anterior: EstadoCobranca,
  dados: FormData,
): Promise<EstadoCobranca> {
  return processarMudancaDeEstadoDaCobranca(dados);
}

/** Emite a fatura do ciclo em aberto da cobrança deste contrato (tarefa 5.4). */
export async function emitirFaturaDaCobranca(
  _anterior: EstadoCobranca,
  dados: FormData,
): Promise<EstadoCobranca> {
  return processarEmissaoDeFatura(dados);
}

/** Move uma fatura de estado, pelo mapa da seção 7 (tarefa 5.4). */
export async function mudarEstadoDaFatura(
  _anterior: EstadoCobranca,
  dados: FormData,
): Promise<EstadoCobranca> {
  return processarMudancaDeEstadoDaFatura(dados);
}
