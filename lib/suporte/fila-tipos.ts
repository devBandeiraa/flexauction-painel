/**
 * Nomes de campo e estados de tela da fila do Painel, sem dependência de
 * servidor (tarefa 6.13).
 *
 * Existe separado de `fila.ts` pelo mesmo motivo de `chamado-tipos.ts`: o
 * componente de cliente e o script de verificação no navegador, que roda em
 * `node` puro, importam daqui — e `fila.ts` arrasta `next/headers` pela via da
 * borda e `node:crypto` pela via do anexo.
 */

/** Nome das partes dos formulários da fila. Lido pela tela, pela borda e pelo teste. */
export const CAMPOS_FILA = {
  chamado: 'chamadoId',
  responsavel: 'responsavelUserId',
  prioridade: 'prioridade',
  status: 'status',
  corpo: 'corpo',
  visibilidade: 'visibilidade',
  arquivos: 'anexos',
} as const;

/** Valor do campo de responsável que quer dizer "ninguém". */
export const SEM_RESPONSAVEL = 'nenhum';

/** Valor do campo de estado que quer dizer "não mexer no estado". */
export const MANTER_STATUS = 'manter';

/** O que a tela da fila desenha depois de uma gravação. */
export type EstadoFila = {
  /** Mensagem de confirmação, quando a gravação passa. */
  feito?: string;
  /** Faixa geral de erro. */
  erro?: string;
  /** Erro por campo, quando há onde pendurá-lo. */
  campos?: Record<string, string>;
  /** O que o formulário redesenha depois de uma recusa. */
  valores?: Record<string, string>;
  /** Carimbo da tentativa, para o `useActionState` distinguir duas iguais. */
  tentativa: number;
};

export const ESTADO_FILA_INICIAL: EstadoFila = { tentativa: 0 };

/** Quantos arquivos uma resposta da Flex aceita de uma vez. */
export const MAX_ANEXOS_DA_FLEX = 3;
