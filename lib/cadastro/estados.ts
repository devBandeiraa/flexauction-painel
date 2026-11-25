/**
 * Estado que as telas do cadastro recebem de volta das Server Actions.
 *
 * Mora num módulo **sem nenhum import**, pelo mesmo motivo de
 * `lib/auth/estados.ts`: é o único pedaço que atravessa a fronteira
 * servidor/cliente. O componente de formulário é `'use client'` e não pode
 * importar módulo que puxe `next/headers` ou o banco.
 */

/** Passo 1: conta do representante e abertura do cadastro. */
export type EstadoConta = {
  /** Mensagem geral do formulário. */
  erro?: string;
  /** Mensagem por campo. */
  campos?: Record<string, string>;
  /** O que foi digitado, devolvido para a pessoa não redigitar tudo. */
  valores?: Record<string, string>;
  /** Muda a cada resposta: é o que faz o leitor de tela reanunciar o erro. */
  tentativa?: number;
};

export const ESTADO_CONTA_INICIAL: EstadoConta = {};

/** Passo 2: dados da empresa (seção 4.3). */
export type EstadoEmpresa = {
  /** `true` quando os dados foram gravados. */
  salvo?: boolean;
  /** Quais campos mudaram na última gravação. Serve à confirmação na tela. */
  alterados?: number;
  erro?: string;
  campos?: Record<string, string>;
  valores?: Record<string, string>;
  /**
   * `true` quando o cadastro deixou de ser editável entre o render e o envio
   * (foi enviado em outra aba, por exemplo). A tela esconde o formulário:
   * insistir nele não tem como dar certo.
   */
  bloqueado?: boolean;
  tentativa?: number;
};

export const ESTADO_EMPRESA_INICIAL: EstadoEmpresa = {};
