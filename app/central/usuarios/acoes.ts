'use server';

import { revalidatePath } from 'next/cache';
import {
  processarAcaoDoMembro,
  processarCancelamentoDeConvite,
  processarConvite,
  processarPerfilDoMembro,
  type EstadoConvite,
  type EstadoMembro,
} from '@/lib/central/fluxo-usuarios';

const ROTA = '/central/usuarios';

/**
 * As quatro actions da tela de usuários (seção 5.3, tarefa 4.8).
 *
 * Nenhuma decide nada: o fluxo confere a sessão e o porteiro de mutação, e o
 * serviço é quem tem a permissão, o recorte por empresa, as travas do último
 * administrador e de si mesmo, e a trilha.
 *
 * `revalidatePath` depois de cada uma não é detalhe de cache: a tela afirma
 * coisas que o banco acabou de mudar — "nenhuma sessão aberta", "aguardando
 * aceite", o perfil de cada pessoa, o histórico no fim da página. Sem revalidar,
 * a confirmação diria uma coisa e a lista logo acima dela outra.
 */
export async function convidarParaAEmpresa(
  _anterior: EstadoConvite,
  dados: FormData,
): Promise<EstadoConvite> {
  const estado = await processarConvite(dados);
  if (estado.enviado) revalidatePath(ROTA);
  return estado;
}

export async function cancelarConviteDaEmpresa(
  _anterior: EstadoMembro,
  dados: FormData,
): Promise<EstadoMembro> {
  const estado = await processarCancelamentoDeConvite(dados);
  if (estado.feito) revalidatePath(ROTA);
  return estado;
}

export async function definirPerfilNaEmpresa(
  _anterior: EstadoMembro,
  dados: FormData,
): Promise<EstadoMembro> {
  const estado = await processarPerfilDoMembro(dados);
  if (estado.feito) revalidatePath(ROTA);
  return estado;
}

/** Bloquear, reativar e encerrar sessões. O verbo vem em campo oculto. */
export async function agirSobreMembro(
  _anterior: EstadoMembro,
  dados: FormData,
): Promise<EstadoMembro> {
  const estado = await processarAcaoDoMembro(dados);
  if (estado.feito) revalidatePath(ROTA);
  return estado;
}
