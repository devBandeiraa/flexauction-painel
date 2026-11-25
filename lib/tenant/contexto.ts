/**
 * Contexto de tenant da requisição.
 *
 * A organização vem SEMPRE da sessão. Nenhuma função deste módulo aceita
 * organização por parâmetro de URL, corpo de requisição ou cabeçalho — é a
 * regra que a seção 2 impõe e que o teste de isolamento da fase cobra.
 *
 * Usuário da Flex não pertence a tenant: ele atravessa organizações por dever
 * de ofício, mas essa travessia é explícita (`escopoDeDados`) e auditável,
 * nunca implícita.
 */
import type { Banco } from '../db/driver.ts';
import type { EscopoSessao, Sessao } from '../auth/sessao.ts';

export type Contexto = {
  escopo: EscopoSessao;
  userId: string;
  sessaoId: string;
  /** Organização da sessão. Sempre preenchida para CLIENTE, sempre null para FLEX. */
  organizationId: string | null;
  papel: string;
  permissoes: ReadonlySet<string>;
};

export class AcessoCruzadoError extends Error {
  readonly organizacaoDaSessao: string | null;
  readonly organizacaoSolicitada: string;

  constructor(organizacaoDaSessao: string | null, organizacaoSolicitada: string) {
    super(
      'Acesso negado: a requisição pede dados de outra organização. ' +
        'A organização vem da sessão, não da requisição.',
    );
    this.name = 'AcessoCruzadoError';
    this.organizacaoDaSessao = organizacaoDaSessao;
    this.organizacaoSolicitada = organizacaoSolicitada;
  }
}

export class SemOrganizacaoError extends Error {
  constructor(mensagem = 'Esta consulta exige uma organização e o contexto não tem nenhuma.') {
    super(mensagem);
    this.name = 'SemOrganizacaoError';
  }
}

/**
 * Monta o contexto a partir de uma sessão já validada.
 *
 * O papel e as permissões vêm do vínculo ativo. Usuário sem vínculo ativo fica
 * sem nenhuma permissão — ausência de vínculo é ausência de acesso, não acesso
 * total.
 */
export function contextoDaSessao(db: Banco, sessao: Sessao): Contexto {
  const vinculo = db.one<{ role_id: string; chave: string }>(
    `SELECT m.role_id, r.chave
       FROM memberships m
       JOIN roles r ON r.id = m.role_id
      WHERE m.user_id = ?
        AND m.revogado_em IS NULL
        AND ((? IS NULL AND m.organization_id IS NULL) OR m.organization_id = ?)
      LIMIT 1`,
    [sessao.user_id, sessao.organization_id, sessao.organization_id],
  );

  const permissoes = vinculo
    ? new Set(
        db
          .query<{ chave: string }>(
            `SELECT p.chave
               FROM role_permissions rp
               JOIN permissions p ON p.id = rp.permission_id
              WHERE rp.role_id = ?`,
            [vinculo.role_id],
          )
          .map((l) => l.chave),
      )
    : new Set<string>();

  return {
    escopo: sessao.escopo,
    userId: sessao.user_id,
    sessaoId: sessao.id,
    organizationId: sessao.organization_id,
    papel: vinculo?.chave ?? 'SEM_VINCULO',
    permissoes,
  };
}

/** Contexto do próprio sistema (rotinas automáticas). Não tem tenant. */
export function contextoDoSistema(): Contexto {
  return {
    escopo: 'FLEX',
    userId: 'sistema',
    sessaoId: 'sistema',
    organizationId: null,
    papel: 'SISTEMA',
    permissoes: new Set<string>(),
  };
}

export function eContextoDeCliente(
  ctx: Contexto,
): ctx is Contexto & { organizationId: string } {
  return ctx.escopo === 'CLIENTE' && typeof ctx.organizationId === 'string';
}

/**
 * Organização obrigatória do contexto. Para CLIENTE é a da sessão; para FLEX
 * não existe — a equipe interna precisa dizer de qual cliente está falando,
 * por `escopoDeDados`.
 */
export function orgIdObrigatorio(ctx: Contexto): string {
  if (eContextoDeCliente(ctx)) return ctx.organizationId;
  throw new SemOrganizacaoError(
    'Usuário da Flex não tem organização própria: informe o cliente explicitamente.',
  );
}

/**
 * Decide qual organização a consulta vai usar. Único ponto do código
 * autorizado a responder "de quem são os dados desta requisição".
 *
 *  - CLIENTE: sempre a da sessão. Se a requisição pedir outra, é tentativa de
 *    acesso cruzado e levanta erro — mesmo que o id exista.
 *  - FLEX: a organização pedida, que precisa vir explícita.
 */
export function escopoDeDados(ctx: Contexto, organizacaoSolicitada?: string | null): string {
  if (eContextoDeCliente(ctx)) {
    if (
      organizacaoSolicitada !== undefined &&
      organizacaoSolicitada !== null &&
      organizacaoSolicitada !== ctx.organizationId
    ) {
      throw new AcessoCruzadoError(ctx.organizationId, organizacaoSolicitada);
    }
    return ctx.organizationId;
  }

  if (!organizacaoSolicitada) {
    throw new SemOrganizacaoError(
      'Consulta a dado de cliente pela equipe da Flex exige a organização explícita.',
    );
  }
  return organizacaoSolicitada;
}

export function temPermissao(ctx: Contexto, chave: string): boolean {
  return ctx.permissoes.has(chave);
}
