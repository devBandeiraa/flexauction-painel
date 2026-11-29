'use server';

import { revalidatePath } from 'next/cache';
import {
  processarDadosDeCobranca,
  type EstadoCobranca,
} from '@/lib/central/fluxo-dados-cobranca';

const ROTA = '/central/cobranca';

/**
 * Grava os dados de cobrança da empresa (seção 5.5, tarefa 5.9).
 *
 * A action não decide nada: o fluxo confere a sessão e o porteiro de mutação, e
 * o serviço é quem tem a permissão, o recorte por empresa e a trilha.
 *
 * `revalidatePath` depois de gravar não é detalhe de cache: a tela diz que a
 * mudança "fica no histórico, no fim da página", e sem revalidar o histórico
 * continuaria sendo o do render anterior — a frase afirmaria algo que a lista
 * logo abaixo dela desmente.
 */
export async function salvarDadosDeCobranca(
  _anterior: EstadoCobranca,
  dados: FormData,
): Promise<EstadoCobranca> {
  const estado = await processarDadosDeCobranca(dados);
  if (estado.salvo) revalidatePath(ROTA);
  return estado;
}
