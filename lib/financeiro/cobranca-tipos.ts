/**
 * Os tipos e as constantes que o cartão de cobrança e a borda de servidor
 * compartilham (tarefa 5.3).
 *
 * Módulo sem nenhuma dependência de servidor, pela mesma regra que fez nascer
 * `estados-contrato.ts` (D-111): o cartão é `'use client'`, e importar daqui
 * `fluxo-assinatura.ts` arrastaria o driver do banco e `node:crypto` para o
 * pacote do navegador — a página do contrato inteira responderia 500.
 */
import type { StatusAssinatura, StatusFatura } from '../dominio/financeiro.ts';

/** Os campos dos dois formulários do cartão. */
export const CAMPO_COBRANCA = {
  contrato: 'contrato',
  assinatura: 'assinatura',
  status: 'status',
  motivo: 'motivo',
} as const;

/**
 * Os campos dos formulários das faturas (tarefa 5.4).
 *
 * Separados dos da cobrança porque convivem na mesma tela: um `name="status"`
 * compartilhado faria o formulário da fatura mandar o estado da assinatura
 * quando os dois estivessem na página.
 */
export const CAMPO_FATURA = {
  contrato: 'contrato',
  assinatura: 'assinatura',
  fatura: 'fatura',
  status: 'fatura_status',
  motivo: 'fatura_motivo',
} as const;

export type EstadoCobranca = {
  /** `true` quando a gravação aconteceu. */
  salvo?: boolean;
  /** Mensagem geral: sessão, CSRF, permissão, alvo fora de alcance. */
  erro?: string;
  /** Mensagem por campo, na chave do campo do formulário. */
  campos?: Record<string, string>;
  /** Segunda frase: a consequência que precisa ser dita depois do êxito. */
  observacao?: string;
  tentativa?: number;
};

export const ESTADO_COBRANCA_INICIAL: EstadoCobranca = {};

/** A assinatura viva, já formatada no servidor. */
export type AssinaturaNaTela = {
  id: string;
  codigo: string;
  status: StatusAssinatura;
  statusRotulo: string;
  mensalidade: string;
  periodicidadeRotulo: string;
  diaVencimento: number;
  inicioEm: string;
  fimEm: string | null;
  proximaCompetencia: string | null;
};

/** As condições derivadas do contrato, já formatadas no servidor. */
export type CondicoesNaTela = {
  mensalidade: string;
  periodicidadeRotulo: string;
  diaVencimento: number;
  quantidadeItensMensais: number;
  quantidadeItensUnicos: number;
  totalUnico: string | null;
};

/** Uma linha do histórico de faturas, já formatada no servidor (tarefa 5.4). */
export type FaturaNaTela = {
  id: string;
  numero: string;
  competencia: string;
  status: StatusFatura;
  statusRotulo: string;
  vencimentoEm: string;
  valor: string;
  /** O que já entrou, quando entrou algo e a fatura não está quitada. */
  valorPago: string | null;
  /** Motivo do cancelamento ou do estorno, quando houver. */
  observacao: string | null;
  itens: { descricao: string; quantidade: number; valor: string; abate: boolean }[];
  /**
   * Para onde esta fatura pode ir, pelo mapa da seção 7, **menos** `PAGA`: o
   * seletor não pode oferecer uma transição que o serviço recusa, e "paga" é
   * consequência de pagamento registrado (tarefa 5.7).
   */
  destinos: { valor: StatusFatura; rotulo: string }[];
};

/** O que a página do contrato lê e passa ao cartão. */
export type VisaoDaCobranca = {
  contratoId: string;
  /** Nulo quando o contrato ainda não tem cobrança viva. */
  assinatura: AssinaturaNaTela | null;
  /** Nulo quando não é possível derivar as condições. */
  condicoes: CondicoesNaTela | null;
  /** A frase do impedimento, quando a derivação não é possível. */
  impedimento: string | null;
  /** Para onde o estado atual pode ir, pelo mapa da seção 7. */
  destinos: { valor: StatusAssinatura; rotulo: string }[];
  /** O histórico de faturas da cobrança, da mais recente para a mais antiga. */
  faturas: FaturaNaTela[];
  /**
   * A frase que explica por que não é possível emitir a fatura do ciclo agora,
   * ou `null` quando é.
   *
   * Vem do próprio serviço de emissão, em ensaio: a tela não duplica a regra, e
   * o botão não aparece habilitado para um ato que seria recusado.
   */
  impedimentoDaEmissao: string | null;
  /** A competência que a próxima emissão vai cobrar, quando há uma. */
  competenciaAFaturar: string | null;
};
