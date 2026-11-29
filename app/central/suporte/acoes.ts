'use server';

import { revalidatePath } from 'next/cache';
import {
  processarAberturaDeChamado,
  processarRespostaDeChamado,
} from '@/lib/suporte/fluxo-chamado';
import type { EstadoAbertura, EstadoResposta } from '@/lib/suporte/chamado-tipos';
import { ROTA_SUPORTE_CENTRAL } from '@/lib/suporte/chamados';

/**
 * Abertura de chamado na Central (seção 5.8, tarefa 6.11).
 *
 * A borda (`processarAberturaDeChamado`) confere a sessão e o porteiro de
 * mutação, e o serviço tem a permissão, o recorte por empresa, a validação, a
 * varredura do anexo, o protocolo e a trilha. Nenhuma regra mora aqui, e nenhum
 * identificador de empresa vem do formulário.
 *
 * `revalidatePath` na lista: a tela de abertura vira recibo com link para o
 * chamado novo, e sem revalidar a lista mostraria uma fila sem ele.
 */
export async function abrirChamadoDaEmpresa(
  _anterior: EstadoAbertura,
  dados: FormData,
): Promise<EstadoAbertura> {
  const estado = await processarAberturaDeChamado(dados);
  if (estado.aberto) revalidatePath(ROTA_SUPORTE_CENTRAL);
  return estado;
}

/**
 * Resposta do cliente num chamado (seção 5.8, terceiro item).
 *
 * Revalida a lista **e** o detalhe: a resposta pode mudar o estado do chamado
 * (de "aguardando você" para "em atendimento"), e as duas telas o mostram.
 */
export async function responderChamadoDaEmpresa(
  _anterior: EstadoResposta,
  dados: FormData,
): Promise<EstadoResposta> {
  const estado = await processarRespostaDeChamado(dados);
  if (estado.respondido) {
    revalidatePath(ROTA_SUPORTE_CENTRAL);
    revalidatePath(`${ROTA_SUPORTE_CENTRAL}/[id]`, 'page');
  }
  return estado;
}
