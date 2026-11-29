'use server';

import {
  processarAbertura,
  processarConclusao,
  processarEstado,
  processarItem,
  processarRemocaoDeItem,
  type EstadoImplantacaoTela,
} from '@/lib/implantacao/fluxo-implantacao';

/**
 * As cinco mutações da ficha de implantação (tarefa 6.15, seções 6.8 e 7).
 *
 * Só repassam para o fluxo, como as outras ações do Painel: a sessão, o CSRF, a
 * permissão, as transições válidas e a trilha moram em `lib/`, que o teste
 * alcança sem simular o framework.
 *
 * Sem `revalidatePath`: a ficha é `force-dynamic` e o componente pede
 * `router.refresh()` quando a gravação passa, então o estado novo, o checklist
 * e a conferência de entrada em produção voltam juntos.
 */
export async function abrirImplantacaoDoCliente(
  _anterior: EstadoImplantacaoTela,
  dados: FormData,
): Promise<EstadoImplantacaoTela> {
  return processarAbertura(dados);
}

export async function mudarEstadoDaImplantacaoDoCliente(
  _anterior: EstadoImplantacaoTela,
  dados: FormData,
): Promise<EstadoImplantacaoTela> {
  return processarEstado(dados);
}

export async function salvarItemDoChecklist(
  _anterior: EstadoImplantacaoTela,
  dados: FormData,
): Promise<EstadoImplantacaoTela> {
  return processarItem(dados);
}

export async function definirConclusaoDoItemDoChecklist(
  _anterior: EstadoImplantacaoTela,
  dados: FormData,
): Promise<EstadoImplantacaoTela> {
  return processarConclusao(dados);
}

export async function removerItemDoChecklist(
  _anterior: EstadoImplantacaoTela,
  dados: FormData,
): Promise<EstadoImplantacaoTela> {
  return processarRemocaoDeItem(dados);
}
