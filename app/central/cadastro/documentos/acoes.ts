'use server';

import { processarDocumento } from '@/lib/cadastro/fluxo-documentos';
import type { EstadoDocumentos } from '@/lib/cadastro/estados';

/**
 * Recebe um documento do cadastro aberto da organização da sessão (seção 4.4).
 *
 * Sem `revalidatePath`: a tela é `force-dynamic` e pede a lista nova com
 * `router.refresh()` quando o envio é aceito. Invalidar cache que não existe só
 * acrescentaria uma dependência de runtime à ação — a mesma razão de
 * `salvarEmpresa`.
 */
export async function enviarDocumentoDoCadastro(
  _anterior: EstadoDocumentos,
  dados: FormData,
): Promise<EstadoDocumentos> {
  return processarDocumento(dados);
}
