/**
 * As permissões da implantação, num módulo folha (tarefa 6.15).
 *
 * Existe separado de `implantacao.ts` para quebrar um ciclo: `producao.ts`
 * precisa da chave de leitura para ter guarda própria (D-250, D-252), e
 * `implantacao.ts` importa `producao.ts`. Com as duas constantes aqui — um
 * módulo que não importa nada de dentro do domínio — as duas pontas leem a
 * mesma chave sem se referenciarem.
 *
 * A implantação reaproveita o par que já governa o inventário de ambientes e os
 * endereços do produto (D-B53): ela é provisionamento, e quem implanta é quem
 * opera infraestrutura.
 */
import type { ChavePermissao } from '../auth/permissoes.ts';

export const PERMISSAO_LEITURA_PRODUCAO: ChavePermissao = 'infra.ler';
export const PERMISSAO_EDICAO_PRODUCAO: ChavePermissao = 'infra.editar';
