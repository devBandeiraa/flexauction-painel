/**
 * Tipos e nomes de campo que a tela de notificações compartilha com o servidor
 * (tarefa 7.7).
 *
 * Arquivo separado, sem importar nada de servidor, porque o componente é
 * `'use client'` e importar `lib/notificacoes/fluxo.ts` arrastaria banco e
 * sessão para o pacote do navegador.
 */

export const CAMPOS_NOTIFICACAO = {
  csrf: '_csrf',
  notificacao: 'notificacao',
  /** Lista de `tipo:canal` presentes no formulário de preferências. */
  presentes: 'presentes',
  /** Um valor `tipo:canal` por caixa marcada. */
  ligados: 'ligados',
} as const;

export type EstadoLeitura = {
  /** `true` quando a marcação passou. A tela recarrega a lista. */
  marcado?: boolean;
  /** Quantas notificações mudaram de não lida para lida. */
  quantas?: number;
  erro?: string;
  /** Muda a cada envio, para o efeito da tela disparar de novo. */
  tentativa?: number;
};

export const ESTADO_LEITURA_INICIAL: EstadoLeitura = {};

export type EstadoPreferencias = {
  gravado?: boolean;
  alteradas?: number;
  /** Escolhas recusadas (tipo de outra área, ou e-mail essencial). */
  ignoradas?: number;
  erro?: string;
  tentativa?: number;
};

export const ESTADO_PREFERENCIAS_INICIAL: EstadoPreferencias = {};

export const ROTULO_CANAL: Record<string, string> = {
  EMAIL: 'E-mail',
  WHATSAPP: 'WhatsApp',
};

export const ROTULO_STATUS_ENVIO: Record<string, string> = {
  ENFILEIRADO: 'Enfileirado',
  ENVIADO: 'Enviado',
  FALHOU: 'Falhou',
};
