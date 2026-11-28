'use server';

import { revalidatePath } from 'next/cache';
import {
  processarContato,
  processarRemocaoDeContato,
  type EstadoContato,
} from '@/lib/central/fluxo-contato';

const ROTA = '/central/contatos';

/**
 * Grava o contato de um papel (seção 5.2, tarefa 4.6).
 *
 * A action não decide nada: o fluxo confere a sessão e o porteiro de mutação, e
 * o serviço é quem tem a permissão, o recorte por empresa e a trilha.
 *
 * `revalidatePath` depois de gravar não é detalhe de cache: a tela diz que a
 * mudança "fica no histórico, no fim da página", e sem revalidar o histórico
 * continuaria sendo o do render anterior — a frase afirmaria algo que a lista
 * logo abaixo dela desmente. O mesmo vale para o resumo da pessoa no alto do
 * bloco, que é lido do banco.
 */
export async function salvarContatoDaEmpresa(
  _anterior: EstadoContato,
  dados: FormData,
): Promise<EstadoContato> {
  const estado = await processarContato(dados);
  if (estado.salvo) revalidatePath(ROTA);
  return estado;
}

/** Esvazia o papel. Revalida: o bloco volta a dizer "ninguém informado". */
export async function removerContatoDaEmpresa(
  _anterior: EstadoContato,
  dados: FormData,
): Promise<EstadoContato> {
  const estado = await processarRemocaoDeContato(dados);
  if (estado.removido) revalidatePath(ROTA);
  return estado;
}
