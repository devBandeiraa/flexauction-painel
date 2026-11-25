/**
 * Escolha do adaptador de antivírus e ponto único de varredura.
 *
 * `ANTIVIRUS_ADAPTADOR` decide. Hoje existe só `dev`, que não varre nada e
 * devolve `NAO_VERIFICADO`. Contratado o fornecedor, o adaptador novo entra em
 * `ADAPTADORES` e a variável passa a apontar para ele.
 */
import { config } from '../../config/ambiente.ts';
import { AdaptadorDesconhecidoError } from '../porta.ts';
import { criarAntivirusDev, INTEGRACAO, VARIAVEL_ADAPTADOR } from './dev.ts';
import type { ArquivoParaVarrer, PortaAntivirus, ResultadoVarredura } from './porta.ts';

export * from './porta.ts';
export { criarAntivirusDev } from './dev.ts';

const ADAPTADORES: Record<string, () => PortaAntivirus> = {
  dev: () => criarAntivirusDev(),
};

let porta: PortaAntivirus | null = null;

export function portaAntivirus(): PortaAntivirus {
  if (porta) return porta;
  const escolhido = config.antivirusAdaptador;
  const criar = ADAPTADORES[escolhido];
  if (!criar) {
    throw new AdaptadorDesconhecidoError(INTEGRACAO, escolhido, Object.keys(ADAPTADORES));
  }
  porta = criar();
  return porta;
}

export function definirPortaAntivirus(nova: PortaAntivirus | null): void {
  porta = nova;
}

export function varrerArquivo(arquivo: ArquivoParaVarrer): Promise<ResultadoVarredura> {
  return portaAntivirus().varrer(arquivo);
}

export { VARIAVEL_ADAPTADOR, INTEGRACAO };
