/**
 * Porta de monitoramento (seções 5.6, 6.7 e 9).
 *
 * A seção 5.6 só autoriza mostrar consumo "quando houver telemetria confiável",
 * e a 6.7 pede o status de aplicação, banco, backup e monitoramento "se
 * integrado". As duas condições moldam esta porta: ela existe para que o dia em
 * que um fornecedor for contratado seja um adaptador novo, e não uma reescrita
 * da Central.
 *
 * **A porta lê, nunca escreve no provedor.** Monitoramento é observação: pedir
 * leitura não muda nada na infraestrutura do cliente, e por isso esta é a única
 * integração do projeto sem operação de escrita. Provisionar, redimensionar e
 * reiniciar são assunto da porta de provedor cloud (tarefa 6.9), que é outra
 * porta de propósito — misturar as duas daria à coleta de métrica a permissão
 * de alterar o ambiente.
 *
 * **Quem decide se o número é confiável não é esta porta, é
 * `realizaOperacaoReal`.** O adaptador de desenvolvimento devolve amostra
 * marcada como simulada, e a leitura da Central descarta amostra simulada. Sem
 * fornecedor, portanto, o cliente vê "sem telemetria" — que é a verdade — em
 * vez de um gráfico inventado.
 */
import type { Porta } from '../porta.ts';

/**
 * O que se mede. A mesma lista de `resources.tipo` (024_infraestrutura.sql):
 * medir o que não é contratável não ajudaria a comparação da seção 5.6, e
 * `OUTRO` cobre o resto.
 */
export const METRICAS_MONITORADAS = ['VCPU', 'RAM', 'ARMAZENAMENTO', 'TRAFEGO', 'OUTRO'] as const;

export type MetricaMonitorada = (typeof METRICAS_MONITORADAS)[number];

export function eMetricaMonitorada(valor: unknown): valor is MetricaMonitorada {
  return typeof valor === 'string' && (METRICAS_MONITORADAS as readonly string[]).includes(valor);
}

/** O ambiente sobre o qual se pergunta. Só o que identifica, nada de credencial. */
export type AmbienteMonitorado = {
  /** Id do ambiente na plataforma. Volta em cada amostra, para o lado de cá casar. */
  id: string;
  /** Identificador da instância no provedor, quando registrado. */
  instanciaIdentificador: string | null;
  /** Provedor e região, quando registrados: o adaptador real precisa deles. */
  provedor: string | null;
  regiao: string | null;
  /** Os itens contratados, para o adaptador saber o que medir e em que unidade. */
  recursos: readonly {
    id: string;
    metrica: MetricaMonitorada;
    unidade: string;
    /** Limite contratado, na unidade do recurso. Serve de escala à medição. */
    quantidadeContratada: number;
  }[];
};

/** Uma medição de um instante. */
export type AmostraDeConsumo = {
  ambienteId: string;
  /** Recurso medido, quando a métrica corresponde a um item contratado. */
  recursoId: string | null;
  metrica: MetricaMonitorada;
  unidade: string;
  /** Valor medido em milésimos da unidade, inteiro (ver 026_telemetria.sql). */
  valorMilesimos: number;
  /** Hora da medição segundo a fonte, ISO-8601 UTC. */
  coletadoEm: string;
};

export type ColetaDeConsumo = {
  /** Nome do adaptador que coletou, ex.: `dev`. */
  adaptador: string;
  /** `false` quando as amostras são simuladas: a Central não as exibe. */
  confiavel: boolean;
  amostras: readonly AmostraDeConsumo[];
};

export type PortaMonitoramento = Porta & {
  /** A integração está ligada? Com `false`, ninguém deve tentar coletar. */
  readonly ativo: boolean;
  /** Lê as métricas atuais dos ambientes pedidos. Nunca altera nada. */
  coletar(ambientes: readonly AmbienteMonitorado[]): Promise<ColetaDeConsumo>;
};

/** A integração de monitoramento está desligada (`MONITORAMENTO_ATIVO=0`). */
export class MonitoramentoDesligadoError extends Error {
  constructor() {
    super(
      'A integração de monitoramento está desligada (MONITORAMENTO_ATIVO=0). Nenhuma métrica é ' +
        'coletada, e a Central mostra "sem telemetria" — que é a verdade enquanto não houver ' +
        'fornecedor contratado.',
    );
    this.name = 'MonitoramentoDesligadoError';
  }
}

/** A amostra não serve para gravar. */
export class AmostraInvalidaError extends Error {
  constructor(motivo: string) {
    super(`Amostra de telemetria inválida: ${motivo}.`);
    this.name = 'AmostraInvalidaError';
  }
}

/**
 * Hora de fonte externa em UTC canônico. É o conversor da borda: o adaptador
 * do fornecedor passa por aqui antes de montar a amostra.
 */
export function horaEmUtc(valor: string): string {
  const quando = Date.parse(valor);
  if (Number.isNaN(quando)) throw new AmostraInvalidaError('hora não é uma data ISO-8601');
  return new Date(quando).toISOString();
}

/**
 * Confere uma amostra antes de ela virar linha no banco.
 *
 * Vive na porta, e não no adaptador, porque é o contrato: o adaptador do
 * fornecedor contratado amanhã passa pela mesma peneira que o `dev`, e um
 * provedor que devolver `-1` de uso de disco ou uma data sem fuso não contamina
 * a série.
 */
export function validarAmostra(amostra: AmostraDeConsumo): void {
  if (!amostra.ambienteId.trim()) throw new AmostraInvalidaError('sem ambiente');
  if (!eMetricaMonitorada(amostra.metrica)) {
    throw new AmostraInvalidaError(`métrica desconhecida (${String(amostra.metrica)})`);
  }
  const unidade = amostra.unidade.trim();
  if (unidade.length < 1 || unidade.length > 20) {
    throw new AmostraInvalidaError('unidade deve ter de 1 a 20 caracteres');
  }
  if (!Number.isSafeInteger(amostra.valorMilesimos) || amostra.valorMilesimos < 0) {
    throw new AmostraInvalidaError('valor deve ser inteiro em milésimos da unidade, não negativo');
  }
  if (Number.isNaN(Date.parse(amostra.coletadoEm))) {
    throw new AmostraInvalidaError('hora da coleta não é uma data ISO-8601');
  }
  // UTC, com o `Z`, e nada mais. A consulta que escolhe a amostra mais recente
  // compara `coletado_em` como **texto** (é o que o SQLite tem), e uma amostra
  // gravada com `-03:00` ordenaria depois de uma mais nova em `Z` — a tela
  // mostraria a medição velha como se fosse a de agora. Quem converte é
  // `horaEmUtc`, na borda; aqui a regra é só recusar o resto.
  if (amostra.coletadoEm !== horaEmUtc(amostra.coletadoEm)) {
    throw new AmostraInvalidaError(
      'hora da coleta precisa estar em UTC com Z (use horaEmUtc na borda)',
    );
  }
}
