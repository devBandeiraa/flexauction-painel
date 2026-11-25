'use server';

import { processarQuestionario } from '@/lib/cadastro/fluxo-questionario';
import type { EstadoQuestionario } from '@/lib/cadastro/estados';

/**
 * Grava as respostas de um bloco do questionário no cadastro aberto da
 * organização da sessão (seção 4.5).
 *
 * Sem `revalidatePath`, pelo mesmo motivo das outras ações do cadastro: a
 * página é `force-dynamic` e a tela pede o estado novo com `router.refresh()`
 * quando a gravação passa.
 */
export async function salvarBlocoDoQuestionario(
  _anterior: EstadoQuestionario,
  dados: FormData,
): Promise<EstadoQuestionario> {
  return processarQuestionario(dados);
}
