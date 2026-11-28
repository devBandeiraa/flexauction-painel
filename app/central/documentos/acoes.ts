'use server';

import { revalidatePath } from 'next/cache';
import { processarDocumento } from '@/lib/cadastro/fluxo-documentos';
import type { EstadoDocumentos } from '@/lib/cadastro/estados';

const ROTA = '/central/documentos';

/**
 * Recebe um arquivo na pasta de documentos da empresa (seção 5.2, tarefa 4.7).
 *
 * É a mesma borda do passo do cadastro: `processarDocumento` confere a sessão,
 * o porteiro de mutação e manda ao serviço, que tem a permissão, o recorte por
 * empresa, o formato, o tamanho, a varredura, o versionamento e a trilha.
 * Nenhuma regra mora aqui, e nenhum identificador de empresa vem do formulário.
 *
 * `revalidatePath`, ao contrário da gêmea do cadastro, porque esta tela mostra
 * o histórico de alterações logo abaixo da lista: sem revalidar, a linha nova
 * da trilha ficaria de fora e a tela afirmaria menos do que aconteceu. A lista
 * em si o componente já atualiza com `router.refresh()`.
 */
export async function enviarDocumentoDaEmpresa(
  _anterior: EstadoDocumentos,
  dados: FormData,
): Promise<EstadoDocumentos> {
  const estado = await processarDocumento(dados);
  if (estado.enviado) revalidatePath(ROTA);
  return estado;
}
