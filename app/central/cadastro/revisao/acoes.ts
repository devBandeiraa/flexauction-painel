'use server';

import { redirect } from 'next/navigation';
import { processarEnvio } from '@/lib/cadastro/fluxo-envio';
import type { EstadoEnvio } from '@/lib/cadastro/estados';

/**
 * Envia para análise o cadastro aberto da organização da sessão (seção 4.6).
 *
 * O redirecionamento mora aqui, e não em `processarEnvio`: `redirect()` lança
 * uma exceção que o Next intercepta, e deixá-la dentro do módulo de fluxo
 * obrigaria o teste a simular o framework para exercitar a regra. Assim o fluxo
 * devolve o destino e esta borda o executa.
 *
 * Sem `revalidatePath`, como nas outras ações do cadastro: as páginas são
 * `force-dynamic`, e o `redirect` já busca a página nova.
 */
export async function enviarCadastroParaAnalise(
  _anterior: EstadoEnvio,
  dados: FormData,
): Promise<EstadoEnvio> {
  const resultado = await processarEnvio(dados);
  if ('destino' in resultado) redirect(resultado.destino);
  return resultado;
}
