'use server';

import { redirect } from 'next/navigation';
import { processarConta } from '@/lib/cadastro/fluxo-conta';
import type { EstadoConta } from '@/lib/cadastro/estados';

/**
 * Cria a conta do representante e abre o cadastro. Em sucesso não retorna:
 * redireciona para o passo da empresa, já com sessão da Central.
 */
export async function criarConta(
  _anterior: EstadoConta,
  dados: FormData,
): Promise<EstadoConta> {
  const resultado = processarConta(dados);
  // `redirect` lança para interromper a ação; precisa ficar fora de try/catch.
  if (resultado.tipo === 'ok') redirect(resultado.destino);
  return resultado.estado;
}
