/**
 * Vocabulário, limites e nomes de campo do conteúdo de ajuda — comunicados e
 * base de conhecimento (seções 5.8 e 6.8; tarefa 6.14).
 *
 * Existe separado de `conteudo.ts` pelo mesmo motivo de `chamado-tipos.ts` e
 * `fila-tipos.ts`: o componente de cliente e o script de verificação no
 * navegador, que roda em `node` puro, importam daqui — e `conteudo.ts` arrasta
 * `node:crypto` pela via do id e `next/headers` pela via da borda.
 */

// ---------------------------------------------------------------------------
// Comunicados
// ---------------------------------------------------------------------------

/** Os três tipos do CHECK de `comunicados.tipo` (migração 104). */
export const TIPOS_COMUNICADO = ['MANUTENCAO', 'INDISPONIBILIDADE', 'ATUALIZACAO'] as const;
export type TipoComunicado = (typeof TIPOS_COMUNICADO)[number];

export const ROTULO_TIPO_COMUNICADO: Record<TipoComunicado, string> = {
  MANUTENCAO: 'Manutenção',
  INDISPONIBILIDADE: 'Indisponibilidade',
  ATUALIZACAO: 'Atualização',
};

/** O que cada tipo quer dizer, para quem publica escolher sem adivinhar. */
export const APOIO_TIPO_COMUNICADO: Record<TipoComunicado, string> = {
  MANUTENCAO: 'Janela planejada, com data e hora combinadas antes.',
  INDISPONIBILIDADE: 'O sistema está fora agora, ou ficou fora.',
  ATUALIZACAO: 'Mudança no produto que o cliente precisa saber.',
};

/**
 * Situação do comunicado, derivada de `publicado_em` e da vigência — nunca
 * gravada. Coluna de situação viraria o segundo lugar que decide o que o
 * cliente lê, e os dois divergem no dia em que a vigência vence.
 */
export const SITUACOES_COMUNICADO = ['RASCUNHO', 'PROGRAMADO', 'ATIVO', 'ENCERRADO'] as const;
export type SituacaoComunicado = (typeof SITUACOES_COMUNICADO)[number];

export const ROTULO_SITUACAO_COMUNICADO: Record<SituacaoComunicado, string> = {
  RASCUNHO: 'Rascunho',
  PROGRAMADO: 'Programado',
  ATIVO: 'Ativo',
  ENCERRADO: 'Encerrado',
};

// ---------------------------------------------------------------------------
// Base de conhecimento
// ---------------------------------------------------------------------------

/** Os três tipos do CHECK de `base_conhecimento.tipo` (migração 104). */
export const TIPOS_VERBETE = ['ARTIGO', 'FAQ', 'VIDEO'] as const;
export type TipoVerbete = (typeof TIPOS_VERBETE)[number];

export const ROTULO_TIPO_VERBETE: Record<TipoVerbete, string> = {
  ARTIGO: 'Artigo',
  FAQ: 'Pergunta frequente',
  VIDEO: 'Vídeo',
};

export const APOIO_TIPO_VERBETE: Record<TipoVerbete, string> = {
  ARTIGO: 'Passo a passo ou explicação mais longa.',
  FAQ: 'Uma pergunta e a resposta curta dela.',
  VIDEO: 'Gravação hospedada fora, com o endereço do vídeo.',
};

// ---------------------------------------------------------------------------
// Limites, iguais aos CHECK da migração 104
// ---------------------------------------------------------------------------

export const LIMITES_CONTEUDO = {
  tituloMin: 3,
  tituloMax: 160,
  corpoComunicadoMin: 10,
  corpoComunicadoMax: 10000,
  corpoVerbeteMin: 10,
  corpoVerbeteMax: 20000,
  categoriaMin: 2,
  categoriaMax: 60,
  /** Teto do endereço do vídeo. A coluna não tem CHECK; a tela e a URL têm. */
  videoMax: 500,
  /** O que a busca da Central aceita digitado. */
  buscaMax: 80,
  ordemMax: 9999,
} as const;

/**
 * Valor do campo de público-alvo que quer dizer "todas as empresas" — o
 * `organization_id IS NULL` da migração, com nome para a tela. String vazia
 * seria ambígua com "o campo não veio".
 */
export const PUBLICO_GERAL = 'geral';

// ---------------------------------------------------------------------------
// Nomes de campo dos formulários
// ---------------------------------------------------------------------------

export const CAMPOS_COMUNICADO = {
  id: 'comunicadoId',
  tipo: 'tipo',
  titulo: 'titulo',
  corpo: 'corpo',
  inicio: 'vigenciaInicio',
  fim: 'vigenciaFim',
  publico: 'publico',
  publicar: 'publicar',
} as const;

export const CAMPOS_VERBETE = {
  id: 'verbeteId',
  tipo: 'tipo',
  categoria: 'categoria',
  titulo: 'titulo',
  corpo: 'corpo',
  video: 'videoUrl',
  ordem: 'ordem',
  publico: 'publico',
  publicar: 'publicar',
} as const;

/** Nome dos parâmetros de busca da Central. Lido pela tela e pelo script. */
export const CAMPOS_BUSCA_AJUDA = {
  busca: 'busca',
  categoria: 'categoria',
} as const;

/** O que a tela do Painel desenha depois de uma gravação. */
export type EstadoConteudo = {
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

export const ESTADO_CONTEUDO_INICIAL: EstadoConteudo = { tentativa: 0 };
