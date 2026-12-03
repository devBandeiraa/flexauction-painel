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

// ---------------------------------------------------------------------------
// Abas
// ---------------------------------------------------------------------------

/** Faixa de abas do canvas (`.tabs`): linha de base e abas lado a lado. */
export const ABAS = 'flex flex-wrap gap-1 border-b border-fx-border';
/** Aba 13/500 em text-2; 10×14 de recuo dá 38 px de alvo. */
export const ABA =
  'relative inline-flex items-center gap-1.5 px-3.5 py-2.5 text-[13px] font-medium leading-[18px] text-fx-text-2 transition-colors duration-150 hover:text-fx-text-1';
/**
 * Aba ativa: magenta 600 e o traço de 2 px no gradiente sobre a linha de base
 * — é o "indicador ativo", um dos quatro lugares onde o gradiente vale.
 */
export const ABA_ATIVA =
  'font-semibold text-fx-brand-magenta hover:text-fx-brand-magenta after:absolute after:inset-x-0 after:-bottom-px after:h-0.5 after:bg-fx-gradient';
/** Contagem dentro da aba. */
export const ABA_CONTAGEM =
  'rounded-fx-pill bg-fx-bg px-1.5 text-[11px] font-semibold leading-4 tabular-nums text-fx-text-2';
export const ABA_CONTAGEM_ATIVA = 'bg-fx-brand-magenta-soft text-fx-brand-magenta';

// ---------------------------------------------------------------------------
// Seção (de formulário ou de ficha)
// ---------------------------------------------------------------------------

/** Bloco da seção: cabeçalho e conteúdo a 14 px. */
export const SECAO = 'flex flex-col gap-3.5';
/**
 * Cabeçalho do canvas (`.sec-h`): barra 4×18 no gradiente vertical — a "barra
 * de seção", outro dos quatro usos do gradiente —, título e apoio na mesma
 * linha quando cabem.
 */
export const SECAO_CABECALHO =
  'flex flex-wrap items-center gap-x-2.5 gap-y-1 before:h-[18px] before:w-1 before:shrink-0 before:rounded-fx-pill before:bg-fx-gradient-v';
export const SECAO_TITULO = 'text-[15px] font-semibold leading-[22px] text-fx-text-1';
export const SECAO_APOIO = TIPO.legenda;

/** Pares rótulo–valor (`.kv`): duas colunas de 160 px + resto, uma no celular. */
export const KV = 'grid grid-cols-1 gap-x-4 gap-y-2.5 text-[13px] leading-[18px] sm:grid-cols-[160px_minmax(0,1fr)]';
export const KV_CHAVE = 'text-fx-text-2';
export const KV_VALOR = 'min-w-0 font-medium text-fx-text-1 [overflow-wrap:anywhere]';

// ---------------------------------------------------------------------------
// Estado vazio
// ---------------------------------------------------------------------------

/**
 * Estado vazio do canvas (`.empty`): centralizado, título 14/600 e explicação
 * 13 em text-2 — o canvas põe a explicação em text-3, que fica em 2,96:1.
 */
export const VAZIO =
  'flex flex-col items-center gap-2 px-6 py-10 text-center text-[13px] leading-[18px] text-fx-text-2';
export const VAZIO_TITULO = 'text-[14px] font-semibold leading-5 text-fx-text-1';

// ---------------------------------------------------------------------------
// Trilha (histórico lateral)
// ---------------------------------------------------------------------------

/** Item do histórico (`.hist`): ponto, o que aconteceu (13/600) e quando/quem (12). */
export const TRILHA_ITEM = 'flex gap-3 border-t border-fx-border py-3';
export const TRILHA_PONTO = 'mt-1.5 h-2 w-2 shrink-0 rounded-fx-pill bg-fx-border-strong';
export const TRILHA_TITULO = 'text-[13px] font-semibold leading-[18px] text-fx-text-1';
export const TRILHA_DETALHE = `block ${TIPO.legenda}`;

// ---------------------------------------------------------------------------
// Checklist e progresso
// ---------------------------------------------------------------------------

/** Linha do checklist (`.checkrow`). */
export const CHECKLIST_ITEM = 'flex items-start gap-3 border-t border-fx-border py-3.5';
/** Marca 22 px, raio 6, borda 1,5 px. */
export const CHECKLIST_MARCA =
  'flex h-[22px] w-[22px] shrink-0 items-center justify-center rounded-fx-sm border-[1.5px] border-fx-border-strong';
/**
 * Marca feita: magenta sólido. O canvas usa o gradiente aqui, mas checklist não
 * está entre os quatro usos permitidos.
 */
export const CHECKLIST_MARCA_FEITA = 'border-transparent bg-fx-brand-magenta text-white';

/** Barra de progresso (`.prog`), 6 px. Preenchimento sólido pelo mesmo motivo. */
export const PROGRESSO = 'h-1.5 overflow-hidden rounded-fx-pill bg-fx-border';
export const PROGRESSO_BARRA = 'block h-full bg-fx-brand-magenta';
