'use server';

import { processarEmpresa } from '@/lib/cadastro/fluxo-empresa';
import type { EstadoEmpresa } from '@/lib/cadastro/estados';

/**
 * Salva os dados da empresa do cadastro aberto da organização da sessão.
 *
 * Sem `revalidatePath`: as telas do cadastro são `force-dynamic` e leem o lead a
 * cada requisição, então a próxima navegação já mostra o estado novo. Invalidar
 * cache que não existe só acrescentaria uma dependência de runtime à ação.
 */
export async function salvarEmpresa(
  _anterior: EstadoEmpresa,
  dados: FormData,
): Promise<EstadoEmpresa> {
  return processarEmpresa(dados);
}
