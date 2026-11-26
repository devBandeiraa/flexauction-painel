/**
 * Trilha de auditoria (seção 2 e seção 6.10).
 *
 * Contrato deste módulo:
 *
 *  * append-only. Não existe função de atualizar nem de apagar evento. Quem
 *    precisar corrigir um registro grava um evento novo que explica a correção;
 *  * uma linha por campo alterado, com valor anterior e valor novo, porque a
 *    pergunta que a auditoria responde é "quem mudou isto, quando, de onde, de
 *    quanto para quanto";
 *  * campo sensível entra como `[redigido]`. A trilha registra *que* a senha
 *    mudou; guardar o valor seria guardar a senha;
 *  * o ator fica gravado por id e por e-mail: o id dá o vínculo, o e-mail
 *    sobrevive à exclusão do usuário.
 *
 * Todo evento também sai no log estruturado, para quem observa o sistema em
 * tempo real sem consultar o banco.
 */
import type { Banco } from './db/driver.ts';
import { novoId } from './dominio/id.ts';
import { log, campoSensivel, redigir, MARCA_REDIGIDO } from './log.ts';
import { ipDaRequisicao } from './seguranca/requisicao.ts';
import type { Contexto } from './tenant/contexto.ts';

export type AreaOrigem = 'PAINEL' | 'CENTRAL' | 'PUBLICO' | 'API' | 'SISTEMA';
export type TipoAtor = 'USUARIO' | 'SISTEMA' | 'ANONIMO';

export type Ator = {
  tipo: TipoAtor;
  userId?: string | null;
  email?: string | null;
  nome?: string | null;
};

export type Origem = {
  area: AreaOrigem;
  ip?: string | null;
  userAgent?: string | null;
  sessaoId?: string | null;
};

export type Evento = {
  ator: Ator;
  origem: Origem;
  /** Tenant do dado tocado, não o do ator. Evento interno da Flex fica nulo. */
  organizationId?: string | null;
  /** Verbo no padrão `entidade.acao`, ex.: `login.sucesso`, `lead.status.mudou`. */
  acao: string;
  entidade: string;
  entidadeId?: string | null;
  campo?: string | null;
  valorAnterior?: unknown;
  valorNovo?: unknown;
  /** Contexto extra (motivo, protocolo, origem do pedido). Vai como JSON. */
  detalhe?: Record<string, unknown> | null;
};

export const ATOR_SISTEMA: Ator = { tipo: 'SISTEMA', nome: 'sistema' };
export const ATOR_ANONIMO: Ator = { tipo: 'ANONIMO' };

/** Origem de uma rotina interna, sem requisição HTTP por trás. */
export const ORIGEM_SISTEMA: Origem = { area: 'SISTEMA' };

/**
 * Serializa valor para a coluna TEXT. `undefined` e `null` viram NULL; objeto
 * vira JSON; o resto vira texto.
 *
 * **Serializar e truncar são duas coisas, e misturá-las custou uma alteração
 * sem trilha.** Até a tarefa 3.11 havia uma função só, que serializava e
 * truncava em 2.000 caracteres, e `registrarAlteracao` comparava o resultado
 * dela para decidir se o campo mudou. Nenhum campo auditado passava do limite,
 * então o defeito era teórico; a proposta trouxe `escopo` (10.000),
 * `observacoes` (5.000) e mais dois que encostam no limite.
 *
 * O que acontecia: editar a cláusula de escopo no caractere 2.500 — inserir
 * "rescisão sem multa" no meio do texto contratual — produzia dois valores
 * truncados **idênticos**. A comparação dizia "não mudou", o `continue` pulava
 * o campo, e a alteração ia para o banco **sem autor, sem data e sem par de
 * valores**, contra a seção 8.
 *
 * Agora `serializar` devolve o texto inteiro e é ele que a comparação usa;
 * `paraTexto` trunca, e só o que vai para a coluna passa por ele. A truncagem
 * continua existindo pelo motivo de sempre — documento colado em campo de
 * texto não deve inchar a trilha —, mas ela nunca mais decide se algo mudou.
 */
const LIMITE_VALOR = 2000;

function serializar(valor: unknown): string | null {
  if (valor === undefined || valor === null) return null;
  return typeof valor === 'string'
    ? valor
    : typeof valor === 'object'
      ? JSON.stringify(valor)
      : String(valor);
}

function paraTexto(valor: unknown): string | null {
  const texto = serializar(valor);
  if (texto === null) return null;
  return texto.length > LIMITE_VALOR ? `${texto.slice(0, LIMITE_VALOR)}…[truncado]` : texto;
}

function valorGravavel(campo: string | null | undefined, valor: unknown): string | null {
  if (campo && campoSensivel(campo)) return valor === undefined || valor === null ? null : MARCA_REDIGIDO;
  return paraTexto(valor);
}

/** Grava um evento e devolve o id. Nunca lança por causa do log. */
export function registrarEvento(db: Banco, evento: Evento, agora = new Date()): string {
  const id = novoId('aud');
  const campo = evento.campo ?? null;

  db.run(
    `INSERT INTO audit_log (
       id, ator_user_id, ator_email, ator_nome, ator_tipo,
       ocorrido_em, origem_area, origem_ip, origem_user_agent, sessao_id,
       organization_id, acao, entidade, entidade_id, campo,
       valor_anterior, valor_novo, detalhe
     ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    [
      id,
      evento.ator.userId ?? null,
      evento.ator.email ?? null,
      evento.ator.nome ?? null,
      evento.ator.tipo,
      agora.toISOString(),
      evento.origem.area,
      evento.origem.ip ?? null,
      evento.origem.userAgent ?? null,
      evento.origem.sessaoId ?? null,
      evento.organizationId ?? null,
      evento.acao,
      evento.entidade,
      evento.entidadeId ?? null,
      campo,
      valorGravavel(campo, evento.valorAnterior),
      valorGravavel(campo, evento.valorNovo),
      // O detalhe passa pela mesma redação do log: ele é um objeto livre, e
      // quem escrever um `token` ou uma `senha` ali não deve conseguir gravar
      // o valor na trilha só porque entrou por outro campo.
      evento.detalhe ? paraTexto(redigir(evento.detalhe)) : null,
    ],
  );

  log.info('auditoria', {
    auditoriaId: id,
    acao: evento.acao,
    entidade: evento.entidade,
    entidadeId: evento.entidadeId ?? null,
    campo,
    organizationId: evento.organizationId ?? null,
    atorUserId: evento.ator.userId ?? null,
    atorTipo: evento.ator.tipo,
    area: evento.origem.area,
    ip: evento.origem.ip ?? null,
  });

  return id;
}

export type Alteracao = Omit<Evento, 'campo' | 'valorAnterior' | 'valorNovo'> & {
  antes: Record<string, unknown>;
  depois: Record<string, unknown>;
  /** Restringe quais campos entram. Padrão: a união das chaves dos dois lados. */
  campos?: readonly string[];
};

/**
 * Grava uma linha por campo que realmente mudou. Campo com valor igual não
 * gera registro: trilha cheia de "mudou de X para X" esconde o que importa.
 * Devolve os ids gravados — lista vazia significa que nada mudou.
 */
export function registrarAlteracao(db: Banco, alteracao: Alteracao, agora = new Date()): string[] {
  const { antes, depois, campos, ...base } = alteracao;
  const nomes = campos ?? [...new Set([...Object.keys(antes), ...Object.keys(depois)])];

  const ids: string[] = [];
  for (const campo of nomes) {
    const anterior = antes[campo];
    const novo = depois[campo];
    // `serializar`, e não `paraTexto`: comparar o valor **truncado** deixava
    // passar sem trilha toda alteração feita depois do caractere 2.000 de um
    // campo longo. Ver o comentário de `serializar`.
    if (serializar(anterior) === serializar(novo)) continue;
    ids.push(
      registrarEvento(
        db,
        { ...base, campo, valorAnterior: anterior, valorNovo: novo },
        agora,
      ),
    );
  }
  return ids;
}

/**
 * Ator a partir do contexto da sessão. Busca e-mail e nome no banco para que a
 * trilha não dependa do usuário continuar existindo.
 */
export function atorDoContexto(db: Banco, ctx: Contexto): Ator {
  if (ctx.userId === 'sistema') return ATOR_SISTEMA;
  const usuario = db.one<{ email: string; nome: string }>(
    'SELECT email, nome FROM users WHERE id = ?',
    [ctx.userId],
  );
  return {
    tipo: 'USUARIO',
    userId: ctx.userId,
    email: usuario?.email ?? null,
    nome: usuario?.nome ?? null,
  };
}

/** Origem a partir do contexto da sessão mais os dados da requisição. */
export function origemDoContexto(
  ctx: Contexto,
  requisicao?: { ip?: string | null; userAgent?: string | null },
): Origem {
  return {
    area: ctx.escopo === 'FLEX' ? 'PAINEL' : 'CENTRAL',
    ip: requisicao?.ip ?? null,
    userAgent: requisicao?.userAgent ?? null,
    sessaoId: ctx.sessaoId === 'sistema' ? null : ctx.sessaoId,
  };
}

/**
 * Lê IP e user agent dos cabeçalhos da requisição.
 *
 * A origem sai de `ipDaRequisicao`, que é o único lugar com a política de
 * proxy: cabeçalho de encaminhamento só é lido com `CONFIAR_PROXY` ligado, e
 * mesmo aí vale o **último** salto, que é o escrito pelo proxy — os anteriores
 * vêm do cliente. Esta função já teve regra própria, lendo `x-forwarded-for` e
 * `x-real-ip` sem guarda nenhuma: qualquer cliente escrevia o IP que a
 * auditoria registraria. Nulo honesto é melhor que IP inventado.
 */
export function dadosDaRequisicao(cabecalhos: Headers): { ip: string | null; userAgent: string | null } {
  const ip = ipDaRequisicao(cabecalhos, null);
  const userAgent = cabecalhos.get('user-agent');
  return {
    ip: ip && ip.length <= 100 ? ip : null,
    userAgent: userAgent ? userAgent.slice(0, 300) : null,
  };
}

export type LinhaAuditoria = {
  id: string;
  ator_user_id: string | null;
  ator_email: string | null;
  ator_nome: string | null;
  ator_tipo: TipoAtor;
  ocorrido_em: string;
  origem_area: AreaOrigem;
  origem_ip: string | null;
  origem_user_agent: string | null;
  sessao_id: string | null;
  organization_id: string | null;
  acao: string;
  entidade: string;
  entidade_id: string | null;
  campo: string | null;
  valor_anterior: string | null;
  valor_novo: string | null;
  detalhe: string | null;
};

/**
 * Eventos de uma entidade, do mais recente para o mais antigo. É a leitura
 * mínima que as fases seguintes usam para montar histórico; a consulta ampla da
 * seção 6.10 vem na fase 7.
 */
export function eventosDaEntidade(
  db: Banco,
  entidade: string,
  entidadeId: string,
  limite = 100,
): LinhaAuditoria[] {
  return db.query<LinhaAuditoria>(
    `SELECT * FROM audit_log
      WHERE entidade = ? AND entidade_id = ?
      ORDER BY ocorrido_em DESC, id DESC
      LIMIT ?`,
    [entidade, entidadeId, limite],
  );
}

// ---------------------------------------------------------------------------
// Ações de autenticação. Nomes fixos, para que a consulta da seção 6.10 e o
// teste de cobertura da fase 7 não dependam de texto digitado em cada chamada.
// ---------------------------------------------------------------------------
export const ACAO = {
  loginSucesso: 'login.sucesso',
  loginFalha: 'login.falha',
  loginBloqueado: 'login.bloqueado',
  logout: 'logout',
  senhaAlterada: 'senha.alterada',
  senhaResetSolicitado: 'senha.reset.solicitado',
  senhaResetConcluido: 'senha.reset.concluido',
  sessoesRevogadas: 'sessao.revogada',
  mfaInscrito: 'mfa.inscrito',
  mfaVerificado: 'mfa.verificado',
  mfaFalha: 'mfa.falha',
  mfaDesativado: 'mfa.desativado',
  mfaCodigosRegerados: 'mfa.codigos_regerados',
  permissaoAlterada: 'permissao.alterada',
  permissaoNegada: 'permissao.negada',
} as const;

/**
 * Atalho para evento de autenticação, onde a entidade é sempre o usuário e o
 * ator pode nem existir ainda (tentativa com e-mail desconhecido).
 */
export function registrarAutenticacao(
  db: Banco,
  dados: {
    acao: string;
    area: AreaOrigem;
    userId?: string | null;
    email?: string | null;
    nome?: string | null;
    organizationId?: string | null;
    sessaoId?: string | null;
    ip?: string | null;
    userAgent?: string | null;
    detalhe?: Record<string, unknown> | null;
  },
  agora = new Date(),
): string {
  return registrarEvento(
    db,
    {
      ator: dados.userId
        ? { tipo: 'USUARIO', userId: dados.userId, email: dados.email ?? null, nome: dados.nome ?? null }
        : { tipo: 'ANONIMO', email: dados.email ?? null },
      origem: {
        area: dados.area,
        ip: dados.ip ?? null,
        userAgent: dados.userAgent ?? null,
        sessaoId: dados.sessaoId ?? null,
      },
      organizationId: dados.organizationId ?? null,
      acao: dados.acao,
      entidade: 'usuario',
      entidadeId: dados.userId ?? null,
      detalhe: dados.detalhe ?? null,
    },
    agora,
  );
}
