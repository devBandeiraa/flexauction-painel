/**
 * Vocabulário do formulário de aceite da Central (seção 5.4; tarefa 4.10).
 *
 * Módulo sem import de servidor, como `usuarios-tipos.ts` e `contatos-tipos.ts`:
 * o componente de aceite é `'use client'`, e arrastar `lib/db` para dentro dele
 * pelo nome de um campo é o defeito D-111.
 */

/** Campos do formulário de aceite. O id do contrato e a caixa, e nada mais. */
export const CAMPO_ACEITE_CONTRATO = {
  contrato: 'contratoId',
  /**
   * A versão que a tela mostrou.
   *
   * Não é detalhe de implementação: entre o render e o clique a Flex pode
   * retirar a versão e apresentar outra, e sem este campo o aceite gravava
   * "a versão atual" — um documento que a pessoa não leu, sob a declaração de
   * que leu (bloqueante do portão da fase 4).
   */
  versao: 'versaoId',
  /**
   * A caixa de confirmação. O valor é fixo; o que importa é o campo estar
   * presente — caixa desmarcada não é enviada pelo navegador, e é assim que a
   * "ação afirmativa" da seção 5.4 chega ao servidor.
   */
  confirmacao: 'confirmacaoAceite',
} as const;

/** O valor que a caixa manda quando marcada. */
export const VALOR_CONFIRMACAO = 'sim';

/** Resposta do aceite, na forma que as outras telas da Central já usam. */
export type EstadoAceiteContrato = {
  /** `true` quando o aceite foi gravado e o contrato ficou ativo. */
  aceito?: boolean;
  /** Mensagem geral: sessão, CSRF, permissão, contrato fora de alcance. */
  erro?: string;
  /** Mensagem por campo, na chave do campo do formulário. */
  campos?: Record<string, string>;
  /** A consequência, dita depois do êxito — inclusive o que o aceite não faz. */
  observacao?: string;
  /** Muda a cada resposta: é o que faz o leitor de tela reanunciar o aviso. */
  tentativa?: number;
};

export const ESTADO_ACEITE_CONTRATO_INICIAL: EstadoAceiteContrato = {};
