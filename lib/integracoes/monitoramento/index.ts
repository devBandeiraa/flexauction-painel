/**
 * Escolha do adaptador de monitoramento e ponto único de coleta.
 *
 * `MONITORAMENTO_ADAPTADOR` escolhe o adaptador e `MONITORAMENTO_ATIVO` liga a
 * coleta — duas decisões, como no WhatsApp: ter fornecedor e querer coletar.
 * Hoje existe só `dev`, e a coleta nasce desligada, porque sem fornecedor não
 * há métrica a ler e a seção 5.6 manda a tela dizer que não há telemetria.
 */
import { config } from '../../config/ambiente.ts';
import { AdaptadorDesconhecidoError } from '../porta.ts';
import { criarPortaMonitoramentoDev, INTEGRACAO, VARIAVEL_ADAPTADOR } from './dev.ts';
import type { AmbienteMonitorado, ColetaDeConsumo, PortaMonitoramento } from './porta.ts';

export * from './porta.ts';
export { criarPortaMonitoramentoDev } from './dev.ts';

const ADAPTADORES: Record<string, () => PortaMonitoramento> = {
  dev: () => criarPortaMonitoramentoDev({ ativo: config.monitoramentoAtivo }),
};

let porta: PortaMonitoramento | null = null;

export function portaMonitoramento(): PortaMonitoramento {
  if (porta) return porta;
  const escolhido = config.monitoramentoAdaptador;
  const criar = ADAPTADORES[escolhido];
  if (!criar) {
    throw new AdaptadorDesconhecidoError(INTEGRACAO, escolhido, Object.keys(ADAPTADORES));
  }
  porta = criar();
  return porta;
}

/** Troca a porta do processo. Serve ao teste e ao arranque de um adaptador novo. */
export function definirPortaMonitoramento(nova: PortaMonitoramento | null): void {
  porta = nova;
}

/** A coleta está ligada? Quem sincroniza telemetria consulta isto antes. */
export function monitoramentoAtivo(): boolean {
  return portaMonitoramento().ativo;
}

export function coletarConsumo(
  ambientes: readonly AmbienteMonitorado[],
): Promise<ColetaDeConsumo> {
  return portaMonitoramento().coletar(ambientes);
}

export { VARIAVEL_ADAPTADOR, INTEGRACAO };
