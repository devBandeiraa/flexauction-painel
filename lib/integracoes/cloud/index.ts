/**
 * Escolha do adaptador de provedor cloud (tarefa 6.9).
 *
 * `CLOUD_ADAPTADOR` escolhe o adaptador. Hoje existe só `dev`, que não
 * provisiona nada: escolher provedor é decisão humana (ver "Pendências
 * humanas" em docs/flex-progresso.md), e automação de provisionamento depende
 * do modelo de contratação (seção 9).
 */
import { config } from '../../config/ambiente.ts';
import { AdaptadorDesconhecidoError } from '../porta.ts';
import { criarPortaCloudDev, INTEGRACAO, VARIAVEL_ADAPTADOR } from './dev.ts';
import type { OrdemDeProvisionamento, PortaCloud, RespostaDeProvisionamento } from './porta.ts';

export * from './porta.ts';
export { criarPortaCloudDev } from './dev.ts';

const ADAPTADORES: Record<string, () => PortaCloud> = {
  dev: () => criarPortaCloudDev(),
};

let porta: PortaCloud | null = null;

export function portaCloud(): PortaCloud {
  if (porta) return porta;
  const escolhido = config.cloudAdaptador;
  const criar = ADAPTADORES[escolhido];
  if (!criar) {
    throw new AdaptadorDesconhecidoError(INTEGRACAO, escolhido, Object.keys(ADAPTADORES));
  }
  porta = criar();
  return porta;
}

/** Troca a porta do processo. Serve ao teste e ao arranque de um adaptador novo. */
export function definirPortaCloud(nova: PortaCloud | null): void {
  porta = nova;
}

/** Há provedor contratado e ligado? A tela consulta isto para não mentir. */
export function cloudAtivo(): boolean {
  return portaCloud().ativo;
}

export function aplicarNoProvedor(
  ordem: OrdemDeProvisionamento,
): Promise<RespostaDeProvisionamento> {
  return portaCloud().aplicar(ordem);
}

export { VARIAVEL_ADAPTADOR, INTEGRACAO };
