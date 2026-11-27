/**
 * Estado que as telas da Central recebem de volta das Server Actions.
 *
 * Módulo **sem nenhum import**, pelo mesmo motivo de `lib/cadastro/estados.ts`:
 * é o único pedaço que atravessa a fronteira servidor/cliente, e o componente
 * de formulário é `'use client'` — ele não pode importar módulo que puxe
 * `next/headers` ou o banco.
 */

/** Resposta da gravação dos dados da empresa (seção 5.2). */
export type EstadoDadosEmpresa = {
  /** Rótulo de cada campo que mudou de fato. Vazio = nada mudou. */
  alterados?: string[];
  /** `true` quando a gravação passou, mesmo sem nenhum campo diferente. */
  salvo?: boolean;
  /** Mensagem geral da recusa. */
  erro?: string;
  /** Mensagem por campo. */
  campos?: Record<string, string>;
  /** O que foi digitado, devolvido para a pessoa não redigitar tudo. */
  valores?: Record<string, string>;
  /**
   * `true` quando a tela deixou de ser o lugar da edição entre o render e o
   * envio (o cadastro voltou a rascunho em outra aba). O formulário sai:
   * insistir nele não tem como dar certo.
   */
  bloqueado?: boolean;
  /** Muda a cada resposta: é o que faz o leitor de tela reanunciar o aviso. */
  tentativa?: number;
};

export const ESTADO_DADOS_EMPRESA_INICIAL: EstadoDadosEmpresa = {};

/** Campos do formulário de pedido de alteração de dado sensível (tarefa 4.4). */
export const CAMPO_PEDIDO = {
  /** Coluna sensível escolhida. O servidor confere contra a lista. */
  campo: 'campoSensivel',
  valor: 'valorPedido',
  justificativa: 'justificativa',
  /** Usado só no cancelamento: qual pedido pendente sai. */
  pedido: 'pedidoId',
} as const;

/**
 * Resposta do pedido de alteração e do cancelamento dele.
 *
 * `pedido` e `cancelado` são separados de propósito: as duas ações moram na
 * mesma tela, e um "pronto" genérico depois de cancelar faria a pessoa achar
 * que mandou outro pedido.
 */
export type EstadoPedidoAlteracao = {
  /** Rótulo do dado pedido, quando o pedido entrou. */
  pedido?: string;
  /** Rótulo do dado cujo pedido foi cancelado. */
  cancelado?: string;
  /** Mensagem geral da recusa. */
  erro?: string;
  /** Mensagem por campo do formulário. */
  campos?: Record<string, string>;
  /** O que foi digitado, devolvido para a pessoa não redigitar. */
  valores?: Record<string, string>;
  /** Muda a cada resposta: é o que faz o leitor de tela reanunciar o aviso. */
  tentativa?: number;
};

export const ESTADO_PEDIDO_ALTERACAO_INICIAL: EstadoPedidoAlteracao = {};
