/**
 * Vocabulário do meio de pagamento que atravessa a fronteira servidor/cliente
 * (seção 5.5; tarefa 5.5).
 *
 * Mora em arquivo próprio porque o componente é `'use client'` e importar
 * `cartoes.ts` de lá arrastaria a porta do gateway, o repositório e a auditoria
 * para o pacote do navegador. Aqui só há nome de campo e forma de estado.
 *
 * **Nenhum tipo deste arquivo tem campo para número de cartão ou CVV.** Não é
 * omissão: é a mesma regra do banco (`021_financeiro.sql`) e da porta
 * (`validarEntradaDeCartao`) escrita onde o formulário a lê.
 */

/** Nome dos campos do formulário de cartão. O servidor e a tela leem daqui. */
export const CAMPO_CARTAO = {
  /**
   * Token de uso único que o checkout do gateway devolve ao **navegador**. É o
   * que substitui o cartão: o PAN nunca chega ao servidor da Flex.
   */
  tokenDeCheckout: 'token_checkout',
  apelido: 'apelido',
  principal: 'principal',
  /** Id do cartão já guardado, nas ações que mexem em um existente. */
  cartaoId: 'cartao_id',
} as const;

/** Quanto texto o apelido aceita. Caber na linha da lista é o critério. */
export const LIMITE_APELIDO = 40;

/** O que a tela redesenha depois de cada ação. */
export type EstadoCartao = {
  /** Mensagem geral de recusa. */
  erro?: string;
  /** Recusa pendurada no campo que a causou. */
  campos?: Record<string, string>;
  /** Valores a devolver ao formulário quando a resposta é recusa. */
  valores?: Record<string, string>;
  /** Cartão registrado: os quatro dígitos, para a confirmação nomear qual. */
  registrado?: string;
  /** Cartão que passou a cobrar primeiro. */
  tornadoPrincipal?: string;
  /** Cartão removido. */
  removido?: string;
  /** Instante da tentativa: faz o aviso reaparecer em duas recusas iguais. */
  tentativa?: number;
};

export const ESTADO_CARTAO_INICIAL: EstadoCartao = {};
