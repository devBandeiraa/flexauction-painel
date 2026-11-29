/**
 * Nomes de campo e estados de tela do chamado, sem dependência de servidor.
 *
 * Existe separado de `fluxo-chamado.ts` pelo mesmo motivo de
 * `lib/central/contratos-tipos.ts`: a borda importa `next/headers`, e quem
 * precisa só do nome de um campo — o componente de cliente e o script de
 * verificação no navegador, que roda em `node` puro — não pode arrastar a
 * árvore do servidor para dentro de si.
 */
import type { Ator, Origem } from '../auditoria.ts';

/**
 * Quem escreveu e de onde, para a trilha. Importado por tipo: nenhum byte de
 * `lib/auditoria.ts` entra no pacote do navegador por causa disto.
 */
export type Escrita = { ator: Ator; origem: Origem };

/** Nome das partes dos formulários. Lido pela tela, pela borda e pelo teste. */
export const CAMPOS_CHAMADO = {
  categoria: 'categoria',
  assunto: 'assunto',
  descricao: 'descricao',
  prioridade: 'prioridadeSugerida',
  arquivos: 'anexos',
  chamado: 'chamadoId',
  corpo: 'corpo',
} as const;

/** O que a tela de abertura desenha depois de enviar. */
export type EstadoAbertura = {
  /** Protocolo do chamado aberto. Presente só no sucesso. */
  aberto?: { id: string; codigo: string };
  /** Faixa geral de erro. */
  erro?: string;
  /** Erro por campo, quando há onde pendurá-lo. */
  campos?: Record<string, string>;
  /** O que o formulário redesenha depois de uma recusa. */
  valores?: Record<string, string>;
  /** Carimbo da tentativa, para o `useActionState` distinguir duas iguais. */
  tentativa: number;
};

/** O que a tela de detalhe desenha depois de responder. */
export type EstadoResposta = {
  respondido?: boolean;
  erro?: string;
  campos?: Record<string, string>;
  valores?: Record<string, string>;
  tentativa: number;
};

export const ESTADO_ABERTURA_INICIAL: EstadoAbertura = { tentativa: 0 };
export const ESTADO_RESPOSTA_INICIAL: EstadoResposta = { tentativa: 0 };

/** Quantos arquivos uma abertura ou uma resposta aceita de uma vez. */
export const MAX_ANEXOS_POR_ENVIO = 3;

/**
 * Anexo como a tela o recebe.
 *
 * Mora aqui, e nao em `anexos.ts`, porque o componente de cliente o importa: o
 * modulo de anexo carrega `node:crypto` pela via do id, e o empacotador do
 * navegador nao resolve `node:`.
 */
export type AnexoVisivel = {
  id: string;
  /** Mensagem a que o anexo pertence. Nulo no anexo da abertura. */
  mensagemId: string | null;
  nome: string;
  tamanho: string;
  /** Data e hora em texto de Brasilia. */
  quando: string;
  /** `true` quando o arquivo veio da Flex. */
  daFlex: boolean;
  /** So o Painel ve anexo interno; a Central nunca recebe um. */
  interno: boolean;
};
