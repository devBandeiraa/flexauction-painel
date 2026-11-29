/**
 * Adaptador de desenvolvimento da porta de monitoramento.
 *
 * Não fala com provedor nenhum e **não inventa consumo**: devolve amostra
 * marcada como simulada (`confiavel: false`), e quem grava registra isso na
 * coluna `adaptador_real = 0`, que a leitura da Central descarta. Assim a
 * integração pode ser exercitada de ponta a ponta no desenvolvimento sem que o
 * cliente veja um número que ninguém mediu — que é o que a seção 5.6 proíbe.
 *
 * O valor simulado é derivado do limite contratado por uma conta fixa, sem
 * `Math.random`: série aleatória faria o teste depender de sorte, e número que
 * muda a cada chamada atrapalha a comparação de captura de tela.
 *
 * Recusa iniciar fora do desenvolvimento local, como as outras portas: um
 * deploy que esquecer de trocar `MONITORAMENTO_ADAPTADOR` falha ao subir, em
 * vez de encher a tabela de amostras simuladas em produção.
 */
import { log } from '../../log.ts';
import { recusarEmProducao } from '../porta.ts';
import {
  MonitoramentoDesligadoError,
  validarAmostra,
  type AmbienteMonitorado,
  type AmostraDeConsumo,
  type ColetaDeConsumo,
  type PortaMonitoramento,
} from './porta.ts';

export const VARIAVEL_ADAPTADOR = 'MONITORAMENTO_ADAPTADOR';
export const INTEGRACAO = 'Monitoramento';

/**
 * Fração do limite contratado que o adaptador devolve como "uso", por métrica.
 * Números escolhidos para exercitar os três casos da tela: uso folgado, uso
 * apertado e uso acima do limite (tráfego, que é o que estoura na vida real).
 */
const FRACAO_SIMULADA: Record<string, number> = {
  VCPU: 0.41,
  RAM: 0.68,
  ARMAZENAMENTO: 0.93,
  TRAFEGO: 1.12,
  OUTRO: 0.5,
};

export type PortaMonitoramentoDev = PortaMonitoramento & {
  /** O que foi coletado neste processo, para o teste inspecionar. */
  coletas(): readonly ColetaDeConsumo[];
  limpar(): void;
};

export function criarPortaMonitoramentoDev(opcoes?: {
  ativo?: boolean;
  /** Hora da coleta. Injetada para o teste não depender do relógio. */
  agora?: () => Date;
}): PortaMonitoramentoDev {
  recusarEmProducao(INTEGRACAO, VARIAVEL_ADAPTADOR);

  const historico: ColetaDeConsumo[] = [];
  const ativo = opcoes?.ativo ?? false;
  const agora = opcoes?.agora ?? (() => new Date());

  return {
    adaptador: 'dev',
    realizaOperacaoReal: false,
    ativo,

    async coletar(ambientes: readonly AmbienteMonitorado[]): Promise<ColetaDeConsumo> {
      if (!ativo) throw new MonitoramentoDesligadoError();

      const coletadoEm = agora().toISOString();
      const amostras: AmostraDeConsumo[] = [];
      for (const ambiente of ambientes) {
        for (const recurso of ambiente.recursos) {
          const fracao = FRACAO_SIMULADA[recurso.metrica] ?? 0.5;
          const amostra: AmostraDeConsumo = {
            ambienteId: ambiente.id,
            recursoId: recurso.id,
            metrica: recurso.metrica,
            unidade: recurso.unidade,
            valorMilesimos: Math.round(recurso.quantidadeContratada * 1000 * fracao),
            coletadoEm,
          };
          validarAmostra(amostra);
          amostras.push(amostra);
        }
      }

      const coleta: ColetaDeConsumo = { adaptador: 'dev', confiavel: false, amostras };
      historico.push(coleta);

      log.info('monitoramento.simulado', {
        ambientes: ambientes.length,
        amostras: amostras.length,
        aviso: 'adaptador de desenvolvimento: nenhuma métrica real foi lida, e a Central não exibe estas amostras',
      });

      return coleta;
    },

    coletas: () => historico,
    limpar: () => {
      historico.length = 0;
    },
  };
}
