'use server';

import { revalidatePath } from 'next/cache';
import { processarAceiteNaCentral } from '@/lib/central/fluxo-contratos';
import type { EstadoAceiteContrato } from '@/lib/central/contratos-tipos';
import { ROTA_CONTRATOS_CENTRAL } from '@/lib/central/contratos';

/**
 * Registra o aceite do contrato pela empresa (seção 5.4, terceiro item).
 *
 * Nenhuma regra mora aqui: `processarAceiteNaCentral` confere a sessão e o
 * porteiro de mutação, e o serviço tem a permissão, o recorte por empresa, a
 * leitura do aceitante, a evidência técnica e a trilha. O formulário não carrega
 * identificador de empresa nem de pessoa.
 *
 * `revalidatePath` nas duas rotas: o aceite muda o estado do contrato na ficha
 * **e** o aviso de pendência da lista. Sem revalidar a lista, quem voltasse
 * veria a empresa ainda sendo cobrada por um aceite que ela já deu.
 */
export async function aceitarContratoNaCentral(
  _anterior: EstadoAceiteContrato,
  dados: FormData,
): Promise<EstadoAceiteContrato> {
  const estado = await processarAceiteNaCentral(dados);
  if (estado.aceito) {
    revalidatePath(ROTA_CONTRATOS_CENTRAL);
    revalidatePath(`${ROTA_CONTRATOS_CENTRAL}/[id]`, 'page');
  }
  return estado;
}
