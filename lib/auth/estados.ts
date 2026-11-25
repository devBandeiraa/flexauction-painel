/**
 * Estado que as telas de autenticação recebem de volta das Server Actions.
 *
 * Mora num módulo próprio, **sem nenhum import**, porque é o único pedaço que
 * atravessa a fronteira servidor/cliente: o componente de formulário é
 * `'use client'` e não pode importar de um módulo que puxe `next/headers` ou o
 * banco. Tipo e valor inicial aqui; regra, em `fluxo-*.ts`.
 */

export type EstadoLogin = {
  /** Mensagem geral do formulário. Sempre neutra em falha de credencial. */
  erro?: string;
  /** Mensagem por campo, só para erro de forma (vazio, formato). */
  campos?: { email?: string; senha?: string };
  /** E-mail digitado, devolvido para a pessoa não redigitar. */
  email?: string;
  /** Muda a cada resposta: é o que faz o leitor de tela reanunciar o erro. */
  tentativa?: number;
};

export const ESTADO_LOGIN_INICIAL: EstadoLogin = {};

export type EstadoRecuperacao = {
  /** `true` quando a solicitação foi aceita (exista ou não a conta). */
  concluido?: boolean;
  erro?: string;
  campos?: { email?: string };
  email?: string;
  tentativa?: number;
};

export const ESTADO_RECUPERACAO_INICIAL: EstadoRecuperacao = {};

export type EstadoMfa = {
  erro?: string;
  /** Códigos de recuperação, mostrados uma única vez após a confirmação. */
  codigosRecuperacao?: string[];
  tentativa?: number;
};

export const ESTADO_MFA_INICIAL: EstadoMfa = {};

export type EstadoRedefinicao = {
  /** `true` quando a senha foi trocada: a tela passa a mostrar a conclusão. */
  concluido?: boolean;
  /** Mensagem geral do formulário. */
  erro?: string;
  /** Mensagem por campo. */
  campos?: { senha?: string; confirmacao?: string };
  /** Regras de senha que a tentativa não cumpriu. */
  problemas?: string[];
  /**
   * `true` quando o token deixou de valer entre o render e o envio. A tela
   * esconde o formulário: insistir nele não tem como dar certo.
   */
  linkInvalido?: boolean;
  tentativa?: number;
};

export const ESTADO_REDEFINICAO_INICIAL: EstadoRedefinicao = {};
