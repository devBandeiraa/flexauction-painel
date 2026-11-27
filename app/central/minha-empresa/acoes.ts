'use server';

import { revalidatePath } from 'next/cache';
import {
  processarDadosDaEmpresa,
  type EstadoDadosEmpresa,
} from '@/lib/central/fluxo-meu-cadastro';

const ROTA = '/central/minha-empresa';

/**
 * Grava os dados da empresa (seção 5.2).
 *
 * A action não decide nada: o fluxo confere a sessão, o porteiro de mutação e
 * o serviço, que é quem tem a permissão, o recorte por empresa e a trilha.
 *
 * `revalidatePath` depois de gravar não é detalhe de cache: a tela diz que a
 * alteração "fica registrada no histórico abaixo", e sem revalidar o histórico
 * continuaria sendo o do render anterior — a frase afirmaria algo que a lista
 * ao lado dela desmente. Medido no navegador antes de entrar aqui.
 */
export async function salvarDadosDaEmpresa(
  _anterior: EstadoDadosEmpresa,
  dados: FormData,
): Promise<EstadoDadosEmpresa> {
  const estado = await processarDadosDaEmpresa(dados);
  if (estado.salvo) revalidatePath(ROTA);
  return estado;
}
