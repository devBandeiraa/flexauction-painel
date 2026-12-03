/**
 * Classes do Painel sobre os tokens de `app/admin/tokens.css`.
 *
 * Antes cada tela declarava as suas (`CARTAO`, `TH`, `TD`…) com os mesmos
 * valores; aqui ficam uma vez, já na identidade nova, para as telas migradas
 * importarem. Só classes `fx-*` e medidas de layout — nenhuma cor, raio ou
 * sombra solta.
 *
 * Regra de cor de texto: texto semântico usa o tom `*-strong` (passa 4,5:1 no
 * branco e no `--bg`); o tom original (`--danger`, `--ok`…) fica para barra,
 * ponto, ícone e borda.
 */

/** Escala tipográfica do spec (Inter). */
export const TIPO = {
  /** 24/30 Bold — título da página. */
  h1: 'text-[24px] font-bold leading-[30px] text-fx-text-1',
  /** 20/28 Semibold — seção da página. */
  h2: 'text-[20px] font-semibold leading-7 text-fx-text-1',
  /** 14/20 Regular — texto de apoio da página e da seção. */
  corpo: 'text-[14px] leading-5 text-fx-text-2',
  /** 12/16 — legenda, nota e texto secundário. */
  legenda: 'text-[12px] leading-4 text-fx-text-2',
  /** 11/14 Semibold, caixa alta, .05em — rótulo de KPI e cabeçalho de tabela. */
  overline: 'text-[11px] font-semibold uppercase leading-[14px] tracking-[0.05em] text-fx-text-2',
  /** 26/32 Bold — valor de KPI. */
  kpi: 'text-[26px] font-bold leading-8',
} as const;

// ---------------------------------------------------------------------------
// Cartão
// ---------------------------------------------------------------------------

export const CARTAO = 'rounded-fx-lg border border-fx-border bg-fx-surface shadow-fx-card';
export const CARTAO_TABELA = `min-w-0 overflow-hidden ${CARTAO}`;
/** Cabeçalho 16×20 com título 15/600 e subtítulo 12. */
export const CARTAO_CABECALHO =
  'flex flex-wrap items-center justify-between gap-x-3 gap-y-2 border-b border-fx-border px-5 py-4';
export const CARTAO_TITULO = 'text-[15px] font-semibold leading-[22px] text-fx-text-1';
export const CARTAO_SUBTITULO = `mt-0.5 ${TIPO.legenda}`;
/** Contagem ou resumo à direita do título. */
export const CARTAO_META = `shrink-0 tabular-nums ${TIPO.legenda}`;
export const CARTAO_RODAPE = `border-t border-fx-border px-5 py-3 ${TIPO.legenda}`;
/** Frase no lugar da tabela quando não há linha. */
export const CARTAO_VAZIO = 'px-5 py-6 text-[13px] leading-[18px] text-fx-text-2';

// ---------------------------------------------------------------------------
// Tabela
// ---------------------------------------------------------------------------

export const TABELA = 'w-full border-collapse text-[13px] leading-[18px]';
export const THEAD = 'bg-fx-bg';
export const TH = `px-4 py-2.5 text-left ${TIPO.overline}`;
export const TH_NUM = `px-4 py-2.5 text-right ${TIPO.overline}`;
/** Linha do corpo: 56 px, borda em cima, hover do spec. */
export const TR = 'h-14 border-t border-fx-border transition-colors duration-150 hover:bg-fx-surface-hover';
export const TD = 'px-4 text-fx-text-1';
export const TD_NUM = 'whitespace-nowrap px-4 text-right tabular-nums text-fx-text-2';
export const TD_NUM_FORTE = 'whitespace-nowrap px-4 text-right font-semibold tabular-nums text-fx-text-1';
export const TD_NUM_PERIGO =
  'whitespace-nowrap px-4 text-right font-semibold tabular-nums text-fx-danger-strong';
/** Texto 12 abaixo do principal, dentro da mesma célula. */
export const TD_SECUNDARIO = `mt-0.5 block ${TIPO.legenda}`;
export const TFOOT = 'border-t border-fx-border bg-fx-bg';
export const TR_PE = 'h-14';

// ---------------------------------------------------------------------------
// Links
// ---------------------------------------------------------------------------

/** Link dentro de texto: magenta (5,5:1) e sublinhado, para não depender só da cor. */
export const LINK =
  'font-medium text-fx-brand-magenta underline decoration-1 underline-offset-2 transition-colors duration-150 hover:text-fx-brand-magenta-strong';

/**
 * Link com cara de botão secundário pequeno (32 px), para "Ver …" no cabeçalho
 * do cartão. O `after` estende a área de clique a 36 px sem mudar o desenho.
 */
export const LINK_BOTAO_SM =
  'relative inline-flex h-8 shrink-0 items-center gap-1.5 rounded-fx-md border border-fx-border-strong bg-fx-surface px-2.5 text-[12px] font-semibold leading-none text-fx-text-1 transition-colors duration-150 hover:bg-fx-bg after:absolute after:inset-x-0 after:-inset-y-0.5';
