/**
 * Vocabulário do pagamento de fatura que atravessa a fronteira servidor/cliente
 * (seção 5.5; tarefa 5.7).
 *
 * Mora em arquivo próprio pelo mesmo motivo de `cartoes-tipos.ts`: a lista de
 * faturas é `'use client'`, e importar `pagamento-fatura.ts` de lá arrastaria a
 * porta do gateway, o banco e a auditoria para o pacote do navegador.
 */

/** Nome dos campos do formulário de pagamento. O servidor e a tela leem daqui. */
export const CAMPO_PAGAMENTO = {
  fatura: 'pagar_fatura',
} as const;

/** O que a tela redesenha depois da tentativa de pagamento. */
export type EstadoPagamento = {
  /** Mensagem geral de recusa, já em português. */
  erro?: string;
  /** O que o fornecedor disse, quando a recusa veio dele. */
  detalhe?: string;
  /** Fatura que a resposta se refere: a confirmação aparece na linha certa. */
  faturaId?: string;
  /** Pagamento confirmado na hora: o valor que entrou. */
  pago?: string;
  /** Cobrança aceita e pendente de confirmação do banco do pagador. */
  emProcessamento?: boolean;
  /** A fatura ficou quitada com esta cobrança? */
  quitada?: boolean;
  /** Instante da tentativa: faz o aviso reaparecer em duas respostas iguais. */
  tentativa?: number;
};

export const ESTADO_PAGAMENTO_INICIAL: EstadoPagamento = {};
