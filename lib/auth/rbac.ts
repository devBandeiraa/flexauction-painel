/**
 * Autorização no servidor (RBAC da seção 6.6).
 *
 * Regras que este módulo garante:
 *
 *  1. Decisão só no servidor. Esconder botão na tela é conveniência; quem nega
 *     acesso é `exigirPermissao`, chamado na rota ou na ação de servidor antes
 *     de qualquer leitura ou escrita.
 *  2. Ausência é negação. Usuário sem vínculo, papel desconhecido ou permissão
 *     fora do catálogo não passam.
 *  3. A área da permissão tem de combinar com o escopo da sessão. Mesmo que um
 *     erro de dado dê `pagamento.gerenciar` a um papel da Flex, a sessão do
 *     Painel não exerce permissão de Central — e vice-versa.
 *
 * Este módulo não consulta o banco: ele decide a partir do contexto já montado
 * por `contextoDaSessao`, que é quem lê vínculo e permissões.
 */
import type { Contexto } from '../tenant/contexto.ts';
import {
  CATALOGO_PERMISSOES,
  areaAtendeEscopo,
  ePermissaoConhecida,
  type ChavePermissao,
} from './permissoes.ts';

export type MotivoNegativa =
  /** A permissão pedida não existe no catálogo — provável erro de digitação. */
  | 'PERMISSAO_DESCONHECIDA'
  /** O papel não tem a permissão. */
  | 'SEM_PERMISSAO'
  /** A permissão existe e o papel tem, mas ela não vale nesta área. */
  | 'AREA_INCOMPATIVEL'
  /** A sessão é da outra porta (Painel x Central). */
  | 'ESCOPO_INCORRETO';

/**
 * Negativa de autorização. A mensagem é interna: a interface responde ao
 * usuário com texto neutro, sem revelar qual permissão falta nem a existência
 * do recurso.
 */
export class PermissaoNegadaError extends Error {
  readonly motivo: MotivoNegativa;
  readonly chave: string;
  readonly papel: string;
  readonly userId: string;
  /** Resposta HTTP correspondente. 403 em todos os casos: a sessão é válida. */
  readonly status = 403;

  constructor(motivo: MotivoNegativa, chave: string, ctx: Contexto) {
    super(`Acesso negado (${motivo}): papel ${ctx.papel} não exerce "${chave}".`);
    this.name = 'PermissaoNegadaError';
    this.motivo = motivo;
    this.chave = chave;
    this.papel = ctx.papel;
    this.userId = ctx.userId;
  }
}

/** Negativa de escopo: sessão da Central tentando o Painel, ou o contrário. */
export class EscopoIncorretoError extends Error {
  readonly escopoDaSessao: string;
  readonly escopoExigido: string;
  readonly status = 403;

  constructor(ctx: Contexto, escopoExigido: 'FLEX' | 'CLIENTE') {
    super(
      `Acesso negado: sessão de escopo ${ctx.escopo} não entra em área ${escopoExigido}.`,
    );
    this.name = 'EscopoIncorretoError';
    this.escopoDaSessao = ctx.escopo;
    this.escopoExigido = escopoExigido;
  }
}

function avaliar(ctx: Contexto, chave: string): MotivoNegativa | null {
  if (!ePermissaoConhecida(chave)) return 'PERMISSAO_DESCONHECIDA';
  if (!areaAtendeEscopo(CATALOGO_PERMISSOES[chave], ctx.escopo)) return 'AREA_INCOMPATIVEL';
  if (!ctx.permissoes.has(chave)) return 'SEM_PERMISSAO';
  return null;
}

/** Versão booleana, para decidir o que a tela mostra. Nunca substitui a guarda. */
export function pode(ctx: Contexto, chave: ChavePermissao): boolean {
  return avaliar(ctx, chave) === null;
}

/** Guarda. Lança `PermissaoNegadaError` quando o contexto não exerce a chave. */
export function exigirPermissao(ctx: Contexto, chave: ChavePermissao): void {
  const motivo = avaliar(ctx, chave);
  if (motivo) throw new PermissaoNegadaError(motivo, chave, ctx);
}

/** Guarda com alternativas: basta uma das chaves. Lista vazia nega. */
export function exigirAlguma(ctx: Contexto, chaves: readonly ChavePermissao[]): void {
  if (chaves.some((c) => avaliar(ctx, c) === null)) return;
  throw new PermissaoNegadaError('SEM_PERMISSAO', chaves.join(' | ') || '(nenhuma)', ctx);
}

/** Guarda cumulativa: todas as chaves. */
export function exigirTodas(ctx: Contexto, chaves: readonly ChavePermissao[]): void {
  for (const chave of chaves) exigirPermissao(ctx, chave);
}

/** Guarda de área, usada pela proteção de rota de `/admin/*` e `/central/*`. */
export function exigirEscopo(ctx: Contexto, escopo: 'FLEX' | 'CLIENTE'): void {
  if (ctx.escopo !== escopo) throw new EscopoIncorretoError(ctx, escopo);
}

/**
 * Permissões que o contexto realmente exerce, já filtradas por área. É o que a
 * interface usa para montar menu e botão, sem repetir a regra.
 */
export function permissoesEfetivas(ctx: Contexto): ChavePermissao[] {
  return (Object.keys(CATALOGO_PERMISSOES) as ChavePermissao[]).filter((c) => pode(ctx, c));
}
