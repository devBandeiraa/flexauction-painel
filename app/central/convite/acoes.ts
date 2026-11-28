'use server';

import {
  processarAceiteDeConvite,
  type EstadoAceite,
} from '@/lib/central/fluxo-usuarios';

/**
 * Aceita o convite e cria a conta (seção 5.3, tarefa 4.8).
 *
 * Sem `revalidatePath`: a tela de conclusão não lê nada do banco — ela diz que
 * a conta existe e manda entrar. A lista de usuários da empresa, que passa a
 * ter uma pessoa a mais, é outra rota e é revalidada por quem a abrir.
 */
export async function aceitarConviteDaCentral(
  _anterior: EstadoAceite,
  dados: FormData,
): Promise<EstadoAceite> {
  return processarAceiteDeConvite(dados);
}
