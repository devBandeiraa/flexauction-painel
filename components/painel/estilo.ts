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
 * do cartão. O `after` estende a área de clique a 36 px sem mudar o desenho:
 * 3 px para cada lado, porque ele parte da caixa interna e a borda tira 2 px.
 */
export const LINK_BOTAO_SM =
  'relative inline-flex h-8 shrink-0 items-center gap-1.5 rounded-fx-md border border-fx-border-strong bg-fx-surface px-2.5 text-[12px] font-semibold leading-none text-fx-text-1 transition-colors duration-150 hover:bg-fx-bg after:absolute after:inset-x-0 after:-inset-y-[3px]';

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

// ---------------------------------------------------------------------------
// Cabeçalho de página
// ---------------------------------------------------------------------------

/** Título 24/700 e apoio 14 em text-2, com ações à direita quando houver. */
export const PAGINA_CABECALHO = 'flex flex-wrap items-start justify-between gap-x-4 gap-y-3';
export const PAGINA_APOIO = `mt-1 ${TIPO.corpo}`;

// ---------------------------------------------------------------------------
// Campos crus (filtros em `GET`, que não passam pelos componentes de `ui/`)
// ---------------------------------------------------------------------------

/** Rótulo de campo do canvas (`.field label`): 12/500 em text-2. */
export const ROTULO = 'block text-[12px] font-medium leading-4 text-fx-text-2';
/**
 * Controle de 38 px (`.input`), com o mesmo foco do `Campo` no Painel: borda e
 * anel magenta, mais o contorno de foco de `painel.css`.
 */
export const CONTROLE =
  'h-[38px] w-full rounded-fx-md border border-fx-border-strong bg-fx-surface px-3 text-[13px] text-fx-text-1 transition-[border-color,box-shadow] duration-150 ease-out placeholder:text-fx-text-2 focus:border-fx-brand-magenta focus:outline-none focus:ring-4 focus:ring-fx-brand-magenta-soft';
/** Barra de filtros dentro do cartão da lista (14×16 no canvas). */
export const FILTROS = 'border-b border-fx-border px-4 py-3.5';

// ---------------------------------------------------------------------------
// Botões e escolhas desenhados à mão
// ---------------------------------------------------------------------------

/** `LINK_BOTAO_SM` para `<button>`: o mesmo desenho, com o estado desligado. */
export const BOTAO_SM = `${LINK_BOTAO_SM} disabled:pointer-events-none disabled:opacity-55`;

/**
 * Escolha em pílula: rótulo que embrulha um rádio escondido (`sr-only`). O
 * contorno de foco vai no rótulo, porque o rádio escondido não aparece.
 */
export const ESCOLHA =
  'inline-flex min-h-9 cursor-pointer items-center gap-2 rounded-fx-md border px-3 text-[13px] font-semibold leading-[18px] transition-colors duration-150 has-[:focus-visible]:outline has-[:focus-visible]:outline-2 has-[:focus-visible]:outline-offset-2 has-[:focus-visible]:outline-fx-brand-magenta';
export const ESCOLHA_MARCADA = 'border-fx-brand-magenta bg-fx-brand-magenta text-white';
export const ESCOLHA_LIVRE = 'border-fx-border-strong bg-fx-surface text-fx-text-1 hover:bg-fx-bg';
export const ESCOLHA_IMPEDIDA = 'cursor-not-allowed border-fx-border bg-fx-bg text-fx-text-2';

/** Filtro em pílula (botão com `aria-pressed`): 32 px de desenho, 36 de alvo. */
export const FILTRO_PILULA =
  'relative inline-flex h-8 items-center gap-1.5 rounded-fx-pill border px-3 text-[12px] font-semibold transition-colors duration-150 after:absolute after:inset-x-0 after:-inset-y-[3px]';
export const FILTRO_PILULA_ATIVA = 'border-fx-brand-navy bg-fx-brand-navy text-white';
export const FILTRO_PILULA_LIVRE =
  'border-fx-border-strong bg-fx-surface text-fx-text-2 hover:bg-fx-bg hover:text-fx-text-1';

/** Caixa de apoio dentro de um cartão: bloco recolhido, confirmação, motivo. */
export const CAIXA = 'rounded-fx-md border border-fx-border bg-fx-bg';

// ---------------------------------------------------------------------------
// Rótulo e valor em linhas
// ---------------------------------------------------------------------------

/**
 * `.kv` com cada par num `<div>` próprio (`dl > div > dt + dd`), que é como as
 * fichas já marcam: 160 px de rótulo e o resto de valor, empilhado no celular.
 */
export const KV_LISTA = 'space-y-2.5 text-[13px] leading-[18px]';
export const KV_LINHA = 'grid grid-cols-1 gap-0.5 sm:grid-cols-[160px_minmax(0,1fr)] sm:gap-4';

// ---------------------------------------------------------------------------
// Classificação comercial (quente, morno, frio)
// ---------------------------------------------------------------------------

/** Selo do canvas (`.badge` com "●"): a cor nunca vai sem o nome escrito. */
export const SELO =
  'inline-flex items-center gap-1.5 whitespace-nowrap rounded-fx-pill px-2 py-[3px] text-[11px] font-semibold leading-4';
/** Ponto dentro do selo, na cor do texto. */
export const SELO_PONTO = 'h-1.5 w-1.5 shrink-0 rounded-fx-pill bg-current';
export const SELO_NEUTRO = 'bg-fx-bg text-fx-text-2';
/**
 * Tons do canvas. Morno usa `--warn-strong` sobre `--brand-orange-soft`
 * (4,54:1): o laranja-escuro que o canvas usa aqui não está nos tokens.
 */
export const SELO_CLASSIFICACAO = {
  QUENTE: 'bg-fx-brand-magenta-soft text-fx-brand-magenta-strong',
  MORNO: 'bg-fx-brand-orange-soft text-fx-warn-strong',
  FRIO: 'bg-fx-info-soft text-fx-info-strong',
} as const;
/** Ponto solto (ao lado do rádio), quando não há selo em volta. */
export const PONTO_CLASSIFICACAO = {
  QUENTE: 'bg-fx-brand-magenta',
  MORNO: 'bg-fx-brand-orange',
  FRIO: 'bg-fx-info',
} as const;

// ---------------------------------------------------------------------------
// Ficha com coluna lateral (proposta, contrato)
// ---------------------------------------------------------------------------

/** Cartão da coluna principal com seções `.sec` dentro, 24 px de recuo. */
export const CARTAO_SECOES = `${CARTAO} flex flex-col gap-6 p-5 sm:p-6`;
/** Cartão da coluna lateral do canvas: 18 px de recuo e título 14/600. */
export const CARTAO_LATERAL = `${CARTAO} flex flex-col gap-3 p-[18px]`;
export const CARTAO_LATERAL_TITULO = 'text-[14px] font-semibold leading-5 text-fx-text-1';
/** Linha rótulo–valor do canvas ("Totais da versão"): borda em cima, 8 px de respiro. */
export const LINHA_VALOR = 'flex items-baseline justify-between gap-3 border-t border-fx-border py-2';
/** Linha de lista do canvas (itens de preço): borda em cima, 12 px de respiro. */
export const LINHA_LISTA = 'border-t border-fx-border py-3';
/** Texto corrido 13/18: principal em text-1, de apoio em text-2. */
export const TEXTO = 'text-[13px] leading-[18px] text-fx-text-1';
export const TEXTO_APOIO = 'text-[13px] leading-[18px] text-fx-text-2';
/** Nota 12/18 embaixo de um controle ou de uma lista. */
export const NOTA = 'text-[12px] leading-[18px] text-fx-text-2';
/**
 * Callout do canvas (`.callout`): sem borda, raio 10, fundo `*-soft` e texto no
 * tom forte — o mesmo desenho do `Aviso` no Painel, para blocos que não são
 * aviso de estado (sem `role`).
 */
export const CALLOUT = 'flex items-start gap-2.5 rounded-fx-md px-3.5 py-3 text-[13px] leading-[18px]';
export const CALLOUT_INFO = 'bg-fx-info-soft text-fx-info-strong';
export const CALLOUT_ALERTA = 'bg-fx-warn-soft text-fx-warn-strong';
export const CALLOUT_OK = 'bg-fx-ok-soft text-fx-ok-strong';
export const CALLOUT_PERIGO = 'bg-fx-danger-soft text-fx-danger-strong';
/** Sem tom: estado que não é problema nem conquista (prospect, por exemplo). */
export const CALLOUT_NEUTRO = 'border border-fx-border bg-fx-bg text-fx-text-1';
/**
 * Link dentro da linha de metadados de um cabeçalho (empresa, cadastro,
 * proposta): no peso e na cor do valor vizinho, com o sublinhado discreto como
 * a marca de que é link — magenta ali gritaria mais que o título.
 */
export const LINK_PEQUENO =
  'font-medium text-fx-text-1 underline decoration-fx-border-strong underline-offset-2 transition-colors duration-150 hover:text-fx-brand-magenta hover:decoration-current';
/** Botão só-ícone de 36 px numa linha de lista (editar, remover). */
export const BOTAO_ICONE =
  'relative inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-fx-md text-fx-text-2 transition-colors duration-150 hover:bg-fx-bg hover:text-fx-text-1 disabled:pointer-events-none disabled:opacity-55';
