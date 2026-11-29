'use server';

import {
  processarAceite,
  processarPedido,
  type EstadoMutacaoMudanca,
} from '@/lib/infraestrutura/fluxo-solicitacao';

/**
 * Pedir e aceitar mudança de infraestrutura, da Central (tarefa 6.8, seção 5.6).
 *
 * As duas ações só repassam para a borda, como as outras da plataforma: sessão,
 * CSRF, permissão, validação, a ordem das escritas e a trilha moram em `lib/`,
 * que o teste alcança sem simular o framework.
 *
 * Sem `revalidatePath`: a página é `force-dynamic` e os componentes pedem
 * `router.refresh()` quando a gravação passa.
 */
export async function pedirMudancaDeInfraestrutura(
  _anterior: EstadoMutacaoMudanca,
  dados: FormData,
): Promise<EstadoMutacaoMudanca> {
  return processarPedido(dados);
}

export async function aceitarValorDaMudanca(
  _anterior: EstadoMutacaoMudanca,
  dados: FormData,
): Promise<EstadoMutacaoMudanca> {
  return processarAceite(dados);
}
