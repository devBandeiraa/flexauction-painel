/**
 * Escolha do adaptador fiscal.
 *
 * Duas chaves, duas decisões: `FISCAL_ADAPTADOR` diz qual emissor atende e
 * `FISCAL_ATIVA` diz se a nota sai por ele. A segunda existe porque ter
 * adaptador escrito não é o mesmo que estar autorizado a emitir: certificado
 * digital, código de serviço homologado no município e regime tributário
 * conferido são passos humanos. Até eles acontecerem, a plataforma registra a
 * fatura e **não** finge nota.
 *
 * Hoje existe só `dev`, e ele nasce desligado.
 */
import { config } from '../../config/ambiente.ts';
import { AdaptadorDesconhecidoError } from '../porta.ts';
import { criarPortaFiscalDev, INTEGRACAO, VARIAVEL_ADAPTADOR } from './dev.ts';
import type { PortaFiscal } from './porta.ts';

export * from './porta.ts';
export { criarPortaFiscalDev, type PortaFiscalDev } from './dev.ts';

const ADAPTADORES: Record<string, () => PortaFiscal> = {
  dev: () => criarPortaFiscalDev({ ativa: config.fiscalAtiva }),
};

let porta: PortaFiscal | null = null;

export function portaFiscal(): PortaFiscal {
  if (porta) return porta;
  const escolhido = config.fiscalAdaptador;
  const criar = ADAPTADORES[escolhido];
  if (!criar) {
    throw new AdaptadorDesconhecidoError(INTEGRACAO, escolhido, Object.keys(ADAPTADORES));
  }
  porta = criar();
  return porta;
}

/** Troca a porta do processo. Serve ao teste e ao arranque de um adaptador novo. */
export function definirPortaFiscal(nova: PortaFiscal | null): void {
  porta = nova;
}

/**
 * A emissão fiscal está ligada?
 *
 * Duas condições, como no pagamento: a configuração manda ligar **e** o
 * adaptador em uso realiza operação real. A segunda metade é o que impede
 * `FISCAL_ATIVA=1` com adaptador `dev` de fazer a plataforma anunciar nota que
 * nunca saiu.
 */
export function fiscalAtivo(): boolean {
  return config.fiscalAtiva && portaFiscal().realizaOperacaoReal;
}

export { VARIAVEL_ADAPTADOR, INTEGRACAO };
