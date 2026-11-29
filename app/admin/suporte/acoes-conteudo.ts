'use server';

import {
  processarComunicado,
  processarPublicacaoDeComunicado,
  processarPublicacaoDeVerbete,
  processarVerbete,
  type EstadoConteudo,
} from '@/lib/suporte/fluxo-conteudo';

/**
 * Ações das telas de comunicado e de base de conhecimento (tarefa 6.14).
 *
 * Sem `revalidatePath`, como nas ações da fila: as telas são `force-dynamic` e
 * o componente pede `router.refresh()` quando a gravação passa, o que atualiza
 * a lista sem perder a mensagem de confirmação.
 *
 * Nenhuma regra aqui: cada uma chama o `processar*` da borda, que confere
 * sessão e CSRF e entrega ao serviço.
 */
export async function gravarComunicado(
  _anterior: EstadoConteudo,
  dados: FormData,
): Promise<EstadoConteudo> {
  return processarComunicado(dados);
}

export async function publicarComunicado(
  _anterior: EstadoConteudo,
  dados: FormData,
): Promise<EstadoConteudo> {
  return processarPublicacaoDeComunicado(dados);
}

export async function gravarVerbete(
  _anterior: EstadoConteudo,
  dados: FormData,
): Promise<EstadoConteudo> {
  return processarVerbete(dados);
}

export async function publicarVerbete(
  _anterior: EstadoConteudo,
  dados: FormData,
): Promise<EstadoConteudo> {
  return processarPublicacaoDeVerbete(dados);
}
