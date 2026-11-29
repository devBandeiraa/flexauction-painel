/**
 * Porta de provedor cloud (seções 5.6, 6.7, 6.9 e 9; tarefa 6.9).
 *
 * A seção 9 diz do provedor cloud que "automação depende do provedor e do
 * modelo de contratação", e nenhum fornecedor foi contratado. Esta porta existe
 * para que contratar um seja escrever um adaptador — e não reescrever o fluxo
 * de mudança de infraestrutura.
 *
 * **Esta é a única integração do projeto que escreve na infraestrutura do
 * cliente**, e por isso ela é a mais travada:
 *
 *   1. toda ordem carrega uma `Autorizacao`, que só `lib/infraestrutura`
 *      consegue montar a partir de uma solicitação com a lista de requisitos
 *      vazia. A porta recusa ordem sem ela — a regra "nenhum upgrade de
 *      infraestrutura executado sem validação" vale aqui dentro também, e não
 *      só em quem chama;
 *   2. ela não recebe credencial do cliente: provedor, região e identificador
 *      da instância bastam para o adaptador real resolver o resto com a
 *      credencial **dele**, que vem do ambiente do processo;
 *   3. o adaptador de desenvolvimento não provisiona nada e diz isso em
 *      `realizaOperacaoReal: false`, que a trilha grava e a tela mostra.
 *
 * Ler métrica é da porta de monitoramento, que não escreve. Separadas de
 * propósito: juntar as duas daria à coleta de consumo o direito de redimensionar
 * o ambiente.
 */
import type { Porta } from '../porta.ts';

/** O que se pede a um provedor. Só o que o fluxo de mudança precisa hoje. */
export const OPERACOES_CLOUD = ['REDIMENSIONAR', 'MIGRAR', 'MANUTENCAO'] as const;

export type OperacaoCloud = (typeof OPERACOES_CLOUD)[number];

export function eOperacaoCloud(valor: unknown): valor is OperacaoCloud {
  return typeof valor === 'string' && (OPERACOES_CLOUD as readonly string[]).includes(valor);
}

/** O ambiente alvo. Nada de credencial: o adaptador usa a credencial dele. */
export type AmbienteAlvo = {
  id: string;
  provedor: string | null;
  regiao: string | null;
  instanciaIdentificador: string | null;
};

/**
 * A prova de que a mudança pode ser executada.
 *
 * `requisitosPendentes` é a lista de `requisitosDaExecucao`. Ela viaja junto —
 * em vez de um `boolean` — para que a porta recuse dizendo **o que** falta, e
 * para que um chamador que esqueceu de conferir não consiga fabricar um `true`
 * sem olhar o pedido.
 */
export type Autorizacao = {
  solicitacaoId: string;
  requisitosPendentes: readonly string[];
  /** Risco de indisponibilidade declarado no pedido. */
  riscoIndisponibilidade: boolean;
  /** Janela combinada, obrigatória quando há risco (seção 5.6). */
  janelaManutencaoId: string | null;
  /** Política de backup declarada, obrigatória quando há risco. */
  politicaBackup: string | null;
};

/** A ordem entregue ao provedor. */
export type OrdemDeProvisionamento = {
  operacao: OperacaoCloud;
  ambiente: AmbienteAlvo;
  /** O escopo em texto, como foi combinado com o cliente. */
  escopo: string;
  autorizacao: Autorizacao;
};

/** A resposta do provedor, já normalizada. */
export type RespostaDeProvisionamento = {
  adaptador: string;
  /** `false` quando o adaptador apenas simulou a operação. */
  realizaOperacaoReal: boolean;
  /** `APLICADO` só quando o provedor fez a mudança. */
  status: 'SIMULADO' | 'APLICADO' | 'FALHOU';
  /** Resumo legível do que foi pedido e do que voltou. Sem segredo. */
  detalhe: string;
  mensagemErro: string | null;
};

/** A ordem chegou sem a autorização que a regra exige. */
export class ProvisionamentoSemAutorizacaoError extends Error {
  readonly pendentes: readonly string[];

  constructor(pendentes: readonly string[]) {
    super(
      'Ordem de provisionamento recusada pela porta: a mudança ainda não cumpriu ' +
        `${pendentes.length === 0 ? 'as condições de execução' : pendentes.join(', ')}. ` +
        'Nenhuma alteração de infraestrutura é executada sem validação.',
    );
    this.name = 'ProvisionamentoSemAutorizacaoError';
    this.pendentes = pendentes;
  }
}

/**
 * Trava comum a **todos** os adaptadores, presentes e futuros.
 *
 * Mora na porta e não em cada adaptador de propósito: o dia em que alguém
 * escrever o adaptador do provedor de verdade, a conferência já está feita do
 * lado de cá, e esquecê-la não é uma opção disponível.
 */
export function exigirAutorizacao(autorizacao: Autorizacao): void {
  if (autorizacao.requisitosPendentes.length > 0) {
    throw new ProvisionamentoSemAutorizacaoError(autorizacao.requisitosPendentes);
  }
  if (autorizacao.riscoIndisponibilidade) {
    const faltam: string[] = [];
    if (!autorizacao.janelaManutencaoId) faltam.push('janela de manutenção combinada');
    if (!autorizacao.politicaBackup) faltam.push('política de backup declarada');
    if (faltam.length > 0) throw new ProvisionamentoSemAutorizacaoError(faltam);
  }
}

export type PortaCloud = Porta & {
  /** O provedor está contratado e configurado? Com `false`, nada é aplicado. */
  readonly ativo: boolean;
  /** Envia a ordem. Lança `ProvisionamentoSemAutorizacaoError` sem autorização. */
  aplicar(ordem: OrdemDeProvisionamento): Promise<RespostaDeProvisionamento>;
};
