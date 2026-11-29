/**
 * Os tipos e as constantes que o cartão de cobrança e a borda de servidor
 * compartilham (tarefa 5.3).
 *
 * Módulo sem nenhuma dependência de servidor, pela mesma regra que fez nascer
 * `estados-contrato.ts` (D-111): o cartão é `'use client'`, e importar daqui
 * `fluxo-assinatura.ts` arrastaria o driver do banco e `node:crypto` para o
 * pacote do navegador — a página do contrato inteira responderia 500.
 */
import type { StatusAssinatura } from '../dominio/financeiro.ts';

/** Os campos dos dois formulários do cartão. */
export const CAMPO_COBRANCA = {
  contrato: 'contrato',
  assinatura: 'assinatura',
  status: 'status',
  motivo: 'motivo',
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
};
