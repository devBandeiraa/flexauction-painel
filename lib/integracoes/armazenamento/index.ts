/**
 * Escolha do adaptador de armazenamento e ponto único de acesso.
 *
 * `ARMAZENAMENTO_ADAPTADOR` decide. Hoje existe só `local`; quando a Flex
 * escolher o provedor de nuvem, o adaptador novo entra em `ADAPTADORES` e a
 * variável passa a apontar para ele. Nenhum outro arquivo muda — e nenhum
 * adaptador, nem o de nuvem, devolve URL de leitura direta (ver `porta.ts`).
 */
import { config } from '../../config/ambiente.ts';
import { AdaptadorDesconhecidoError } from '../porta.ts';
import { criarArmazenamentoLocal, INTEGRACAO, VARIAVEL_ADAPTADOR } from './local.ts';
import type { PortaArmazenamento } from './porta.ts';

export * from './porta.ts';
export { criarArmazenamentoLocal, RaizPublicaError } from './local.ts';

const ADAPTADORES: Record<string, () => PortaArmazenamento> = {
  local: () => criarArmazenamentoLocal({ raiz: config.armazenamentoRaiz }),
};

let porta: PortaArmazenamento | null = null;

/** Porta de armazenamento do processo, criada uma vez. */
export function portaArmazenamento(): PortaArmazenamento {
  if (porta) return porta;
  const escolhido = config.armazenamentoAdaptador;
  const criar = ADAPTADORES[escolhido];
  if (!criar) {
    throw new AdaptadorDesconhecidoError(INTEGRACAO, escolhido, Object.keys(ADAPTADORES));
  }
  porta = criar();
  return porta;
}

/** Troca a porta do processo. Serve ao teste e ao arranque de um adaptador novo. */
export function definirPortaArmazenamento(nova: PortaArmazenamento | null): void {
  porta = nova;
}

export { VARIAVEL_ADAPTADOR, INTEGRACAO };
