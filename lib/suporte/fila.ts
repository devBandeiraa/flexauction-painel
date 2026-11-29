/**
 * Fila central de chamados, no Painel da Flex (seção 6.8; tarefa 6.13).
 *
 * ---------------------------------------------------------------------------
 * O que esta tela responde
 * ---------------------------------------------------------------------------
 * "O que está na minha mão agora, de quem é, e qual prazo vence primeiro." A
 * fila atravessa a carteira de propósito: a pergunta da operação de suporte não
 * é "como está o cliente X" e sim "o que está aberto, em toda a base".
 *
 * ---------------------------------------------------------------------------
 * Guarda e travessia
 * ---------------------------------------------------------------------------
 * Toda função exportada confere por conta própria (D-250): escopo `FLEX` e
 * `suporte.ler` para ler, `suporte.responder` para atribuir, classificar e
 * escrever. O escopo vem **antes** da permissão porque `suporte.ler` é de área
 * `AMBAS` — sem a trava, um usuário de empresa com `suporte.ler` leria os
 * chamados de toda a carteira.
 *
 * A travessia de organização é explícita e só acontece depois do porteiro. As
 * consultas levam `organization_id` na projeção e no `WHERE` quando há recorte
 * por cliente (D-252); o que elas não fazem é usar o recorte da sessão, porque
 * a sessão da Flex não tem empresa.
 *
 * ---------------------------------------------------------------------------
 * Comentário interno
 * ---------------------------------------------------------------------------
 * Aqui — e **só** aqui — a leitura traz `visibilidade = 'INTERNA'`. A leitura
 * da Central (`chamados.ts`) filtra por `VISIBILIDADE_DO_CLIENTE` e nunca
 * recebe a linha; o teste que prova isso bate na função de leitura do cliente,
 * não na tela. Quando a Flex escreve, a visibilidade é **campo do formulário**
 * com lista fechada, e o anexo herda a visibilidade da mensagem — o gatilho da
 * migração 104 recusa a divergência.
 *
 * ---------------------------------------------------------------------------
 * Trilha
 * ---------------------------------------------------------------------------
 * Atribuição, classificação, mudança de estado e mensagem gravam auditoria
 * **dentro da mesma transação** da escrita que elas descrevem (seção 8), com
 * valor anterior e valor novo. O estado é relido dentro da transação: lido
 * fora, duas pessoas trabalhando o mesmo chamado gravariam transição inválida.
 */
import { registrarAlteracao, registrarEvento } from '../auditoria.ts';
import type { ChavePermissao } from '../auth/permissoes.ts';
import { exigirEscopo, exigirPermissao, pode } from '../auth/rbac.ts';
import type { Banco, Parametro } from '../db/driver.ts';
import { apenasDigitos, formatarCnpj } from '../dominio/documentos-br.ts';
import { dataHoraBR } from '../dominio/formato.ts';
import { novoId } from '../dominio/id.ts';
import type { ArquivoRecebido } from '../documentos/arquivo.ts';
import type { Contexto } from '../tenant/contexto.ts';
import {
  anexosDoChamado,
  prepararAnexos,
  registrarAnexos,
  type AnexoPreparado,
  type AnexoVisivel,
  type MotivoRecusaAnexo,
} from './anexos.ts';
import { ACAO_TICKET, ENTIDADE_TICKET, type Escrita } from './chamados.ts';
import {
  LIMITES,
  PRIORIDADES_TICKET,
  ROTULO_CATEGORIA,
  ROTULO_PRIORIDADE,
  ROTULO_STATUS_INTERNO,
  STATUS_TICKET,
  TRANSICOES_TICKET,
  VISIBILIDADES,
  VISIBILIDADE_DO_CLIENTE,
  ePrioridade,
  eStatus,
  encerrado,
  transicaoPermitida,
  type CategoriaTicket,
  type PrioridadeTicket,
  type StatusTicket,
  type Visibilidade,
} from './estados.ts';
import { MANTER_STATUS, SEM_RESPONSAVEL } from './fila-tipos.ts';
import {
  slaDoChamado,
  tabelaDeSla,
  type SlaDoChamado,
  type TabelaDeSla,
} from './sla.ts';

export const PERMISSAO_LEITURA_FILA: ChavePermissao = 'suporte.ler';
export const PERMISSAO_ESCRITA_FILA: ChavePermissao = 'suporte.responder';

export const ROTA_FILA = '/admin/suporte';

export type { Escrita } from './chamado-tipos.ts';

/**
 * O portão da fila: equipe da Flex com `suporte.ler`.
 *
 * Guarda própria, não herdada de quem chama (D-250).
 */
export function exigirAcessoDaFila(ctx: Contexto): void {
  exigirEscopo(ctx, 'FLEX');
  exigirPermissao(ctx, PERMISSAO_LEITURA_FILA);
}

/** Quem atribui, classifica e responde. A tela fica em leitura quando não. */
export function podeTrabalharAFila(ctx: Contexto): boolean {
  return ctx.escopo === 'FLEX' && pode(ctx, PERMISSAO_ESCRITA_FILA);
}

// ---------------------------------------------------------------------------
// Filtro, ordenação e URL
// ---------------------------------------------------------------------------

/**
 * Situação pedida pelo filtro.
 *
 * `ABERTOS` é o padrão e não é um status do banco: é "tudo que não está
 * encerrado", que é a fila de trabalho. Quem abre o Painel para atender não
 * quer a lista histórica, e um padrão de "todos" empurraria o trabalho de hoje
 * para a página três.
 */
export const SITUACOES_FILA = ['ABERTOS', 'TODOS', ...STATUS_TICKET] as const;
export type SituacaoFila = (typeof SITUACOES_FILA)[number];

export const ROTULO_SITUACAO_FILA: Record<SituacaoFila, string> = {
  ABERTOS: 'Em aberto',
  TODOS: 'Todos',
  ...ROTULO_STATUS_INTERNO,
};

export const SITUACAO_PADRAO: SituacaoFila = 'ABERTOS';

function eSituacaoFila(valor: string): valor is SituacaoFila {
  return (SITUACOES_FILA as readonly string[]).includes(valor);
}

export const CHAVES_ORDENACAO_FILA = ['prioridade', 'abertura', 'empresa', 'estado'] as const;
export type ChaveOrdenacaoFila = (typeof CHAVES_ORDENACAO_FILA)[number];
export type Direcao = 'asc' | 'desc';

/**
 * Expressão de cada ordenação.
 *
 * Mapa fechado, como na carteira e no inventário: a chave vem da URL e o SQL é
 * nosso. `ORDER BY` montado com texto da requisição aceita subconsulta no
 * SQLite, ou seja, leitura capaz de atravessar o que este módulo controla.
 *
 * Em `prioridade`, chamado **sem classificação** vem primeiro: classificar é o
 * primeiro trabalho da fila, e chamado sem prioridade é chamado sem prazo —
 * deixá-lo no fim é como se perde o que ninguém olhou.
 *
 * Não há ordenação "por prazo de SLA": o prazo é calculado fora do banco, a
 * partir da política que vale para aquele contrato, e uma coluna de ordenação
 * que fingisse ordenar por ele ordenaria por outra coisa. A gravidade do prazo
 * aparece em cada linha, e a ordem por prioridade é a aproximação honesta.
 */
const ORDENACOES: Record<ChaveOrdenacaoFila, { sql: string; rotulo: string }> = {
  prioridade: {
    sql: `CASE
            WHEN t.prioridade IS NULL THEN 0
            WHEN t.prioridade = 'CRITICA' THEN 1
            WHEN t.prioridade = 'ALTA' THEN 2
            WHEN t.prioridade = 'MEDIA' THEN 3
            ELSE 4
          END`,
    rotulo: 'Prioridade',
  },
  abertura: { sql: 't.aberto_em', rotulo: 'Abertura' },
  empresa: { sql: 'o.razao_social COLLATE NOCASE', rotulo: 'Empresa' },
  estado: { sql: 't.status', rotulo: 'Estado' },
};

const DIRECAO_PADRAO: Record<ChaveOrdenacaoFila, Direcao> = {
  prioridade: 'asc',
  abertura: 'asc',
  empresa: 'asc',
  estado: 'asc',
};

export const ORDENACAO_PADRAO: ChaveOrdenacaoFila = 'prioridade';

export function rotuloDaOrdenacaoFila(chave: ChaveOrdenacaoFila): string {
  return ORDENACOES[chave].rotulo;
}

export const POR_PAGINA_PADRAO = 25;
const POR_PAGINA_MAXIMO = 100;

export type FiltroFila = {
  /** `null` = toda a carteira. */
  cliente: string | null;
  situacao: SituacaoFila;
  /** `null` = qualquer prioridade; `'SEM'` = ainda não classificado. */
  prioridade: PrioridadeTicket | 'SEM' | null;
  /** `null` = qualquer responsável; `SEM_RESPONSAVEL` = ninguém pegou. */
  responsavel: string | null;
  ordenarPor: ChaveOrdenacaoFila;
  direcao: Direcao;
  pagina: number;
  porPagina: number;
};

type ValorParametro = string | string[] | undefined;

function primeiro(valor: ValorParametro): string {
  if (Array.isArray(valor)) return valor[0] ?? '';
  return valor ?? '';
}

function inteiro(valor: ValorParametro, padrao: number, minimo: number, maximo: number): number {
  const texto = primeiro(valor).trim();
  if (!/^\d{1,6}$/.test(texto)) return padrao;
  return Math.min(Math.max(Number(texto), minimo), maximo);
}

/** Id opaco vindo da URL: só o formato, antes de ir para o `?`. */
function idDaUrl(valor: string): string | null {
  const limpo = valor.trim();
  return /^[A-Za-z0-9_-]{1,64}$/.test(limpo) ? limpo : null;
}

export function filtroDaFila(params: Record<string, ValorParametro> = {}): FiltroFila {
  const situacaoBruta = primeiro(params.situacao);
  const prioridadeBruta = primeiro(params.prioridade);
  const ordenarBruto = primeiro(params.ordenar);
  const ordenarPor = CHAVES_ORDENACAO_FILA.includes(ordenarBruto as ChaveOrdenacaoFila)
    ? (ordenarBruto as ChaveOrdenacaoFila)
    : ORDENACAO_PADRAO;
  const direcaoBruta = primeiro(params.direcao);

  return {
    cliente: idDaUrl(primeiro(params.cliente)),
    situacao: eSituacaoFila(situacaoBruta) ? situacaoBruta : SITUACAO_PADRAO,
    prioridade: ePrioridade(prioridadeBruta)
      ? prioridadeBruta
      : prioridadeBruta === 'SEM'
        ? 'SEM'
        : null,
    responsavel:
      primeiro(params.responsavel) === SEM_RESPONSAVEL
        ? SEM_RESPONSAVEL
        : idDaUrl(primeiro(params.responsavel)),
    ordenarPor,
    direcao:
      direcaoBruta === 'asc' || direcaoBruta === 'desc' ? direcaoBruta : DIRECAO_PADRAO[ordenarPor],
    pagina: inteiro(params.pagina, 1, 1, 100000),
    porPagina: inteiro(params.porPagina, POR_PAGINA_PADRAO, 10, POR_PAGINA_MAXIMO),
  };
}

export function urlDaFila(filtro: FiltroFila, caminho: string = ROTA_FILA): string {
  const p = new URLSearchParams();
  if (filtro.cliente) p.set('cliente', filtro.cliente);
  if (filtro.situacao !== SITUACAO_PADRAO) p.set('situacao', filtro.situacao);
  if (filtro.prioridade) p.set('prioridade', filtro.prioridade);
  if (filtro.responsavel) p.set('responsavel', filtro.responsavel);
  if (filtro.ordenarPor !== ORDENACAO_PADRAO) p.set('ordenar', filtro.ordenarPor);
  if (filtro.direcao !== DIRECAO_PADRAO[filtro.ordenarPor]) p.set('direcao', filtro.direcao);
  if (filtro.pagina > 1) p.set('pagina', String(filtro.pagina));
  if (filtro.porPagina !== POR_PAGINA_PADRAO) p.set('porPagina', String(filtro.porPagina));
  const consulta = p.toString();
  return consulta ? `${caminho}?${consulta}` : caminho;
}

/** A fila está sem nenhum recorte além do padrão? A tela usa para o vazio. */
export function filaSemRecorte(filtro: FiltroFila): boolean {
  return (
    filtro.cliente === null &&
    filtro.situacao === SITUACAO_PADRAO &&
    filtro.prioridade === null &&
    filtro.responsavel === null
  );
}

// ---------------------------------------------------------------------------
// Leitura da fila
// ---------------------------------------------------------------------------

export type LinhaDaFila = {
  id: string;
  codigo: string;
  organizationId: string;
  razaoSocial: string;
  cnpjFormatado: string | null;
  assunto: string;
  categoria: CategoriaTicket;
  categoriaRotulo: string;
  status: StatusTicket;
  statusRotulo: string;
  prioridade: PrioridadeTicket | null;
  prioridadeRotulo: string | null;
  prioridadeSugerida: PrioridadeTicket | null;
  prioridadeSugeridaRotulo: string | null;
  /** `true` quando a Flex classificou diferente do que o cliente pediu. */
  prioridadeDivergente: boolean;
  responsavelUserId: string | null;
  responsavel: string | null;
  abertoEm: string;
  /** Data e hora da última mensagem, pública ou interna. */
  ultimoMovimentoEm: string;
  mensagensPublicas: number;
  comentariosInternos: number;
  encerrado: boolean;
  sla: SlaDoChamado;
};

export type OpcaoCliente = { id: string; razaoSocial: string; abertos: number };
export type OpcaoResponsavel = { id: string; nome: string; abertos: number };

export type PaginaDaFila = {
  itens: LinhaDaFila[];
  total: number;
  pagina: number;
  porPagina: number;
  paginas: number;
  /** Contagens do recorte inteiro, não só da página. */
  emAberto: number;
  semResponsavel: number;
  semClassificacao: number;
  clientes: OpcaoCliente[];
  responsaveis: OpcaoResponsavel[];
  podeEditar: boolean;
};

type LinhaBruta = {
  id: string;
  codigo: string;
  organization_id: string;
  razao_social: string;
  cnpj: string | null;
  assunto: string;
  categoria: string;
  status: string;
  prioridade: string | null;
  prioridade_sugerida: string | null;
  responsavel_user_id: string | null;
  responsavel_nome: string | null;
  aberto_em: string;
  primeira_resposta_em: string | null;
  fechado_em: string | null;
  atualizado_em: string;
  ultimo_movimento_em: string | null;
  publicas: number;
  internas: number;
};

/**
 * As colunas da fila e o `FROM` dela, separados.
 *
 * Separados porque o detalhe pede duas colunas e uma junção a mais, e a
 * alternativa — montar o SQL do detalhe com `replace` no texto do SELECT da
 * lista — é a forma de um renome de coluna passar a produzir SQL inválido em
 * silêncio. Lista e detalhe compartilham a projeção, que é o que faz a mesma
 * linha ser lida igual nas duas telas.
 */
const COLUNAS_FILA = `
  t.id, t.codigo, t.organization_id, o.razao_social, o.cnpj, t.assunto, t.categoria,
  t.status, t.prioridade, t.prioridade_sugerida, t.responsavel_user_id,
  t.aberto_em, t.primeira_resposta_em, t.fechado_em, t.atualizado_em,
  u.nome AS responsavel_nome,
  (SELECT MAX(m.criado_em) FROM ticket_mensagens m
    WHERE m.ticket_id = t.id AND m.organization_id = t.organization_id)
    AS ultimo_movimento_em,
  (SELECT COUNT(*) FROM ticket_mensagens m
    WHERE m.ticket_id = t.id AND m.organization_id = t.organization_id
      AND m.visibilidade = 'PUBLICA') AS publicas,
  (SELECT COUNT(*) FROM ticket_mensagens m
    WHERE m.ticket_id = t.id AND m.organization_id = t.organization_id
      AND m.visibilidade = 'INTERNA') AS internas
`;

const FROM_FILA = `
  FROM tickets t
  JOIN organizations o ON o.id = t.organization_id
  LEFT JOIN users u ON u.id = t.responsavel_user_id
`;

const SELECT_FILA = `SELECT ${COLUNAS_FILA} ${FROM_FILA}`;

const STATUS_ENCERRADOS_SQL = "('RESOLVIDO', 'FECHADO')";

function condicoesDaFila(filtro: FiltroFila): { onde: string; parametros: Parametro[] } {
  const condicoes: string[] = [];
  const parametros: Parametro[] = [];

  if (filtro.cliente !== null) {
    condicoes.push('t.organization_id = ?');
    parametros.push(filtro.cliente);
  }

  if (filtro.situacao === 'ABERTOS') {
    condicoes.push(`t.status NOT IN ${STATUS_ENCERRADOS_SQL}`);
  } else if (filtro.situacao !== 'TODOS') {
    condicoes.push('t.status = ?');
    parametros.push(filtro.situacao);
  }

  if (filtro.prioridade === 'SEM') {
    condicoes.push('t.prioridade IS NULL');
  } else if (filtro.prioridade !== null) {
    condicoes.push('t.prioridade = ?');
    parametros.push(filtro.prioridade);
  }

  if (filtro.responsavel === SEM_RESPONSAVEL) {
    condicoes.push('t.responsavel_user_id IS NULL');
  } else if (filtro.responsavel !== null) {
    condicoes.push('t.responsavel_user_id = ?');
    parametros.push(filtro.responsavel);
  }

  return { onde: condicoes.length > 0 ? condicoes.join(' AND ') : '1 = 1', parametros };
}

function converterLinha(l: LinhaBruta, tabela: TabelaDeSla, agora: Date): LinhaDaFila {
  const status = String(l.status) as StatusTicket;
  const categoria = String(l.categoria) as CategoriaTicket;
  const prioridade = l.prioridade === null ? null : (String(l.prioridade) as PrioridadeTicket);
  const sugerida =
    l.prioridade_sugerida === null ? null : (String(l.prioridade_sugerida) as PrioridadeTicket);
  const digitos = apenasDigitos(String(l.cnpj ?? ''));

  const sla = slaDoChamado(
    {
      organizationId: String(l.organization_id),
      abertoEm: String(l.aberto_em),
      prioridade,
      status,
      primeiraRespostaEm: l.primeira_resposta_em === null ? null : String(l.primeira_resposta_em),
      fechadoEm: l.fechado_em === null ? null : String(l.fechado_em),
    },
    tabela,
    agora,
  );

  return {
    id: String(l.id),
    codigo: String(l.codigo),
    organizationId: String(l.organization_id),
    razaoSocial: String(l.razao_social),
    cnpjFormatado: digitos.length === 14 ? formatarCnpj(digitos) : null,
    assunto: String(l.assunto),
    categoria,
    categoriaRotulo: ROTULO_CATEGORIA[categoria].titulo,
    status,
    statusRotulo: ROTULO_STATUS_INTERNO[status],
    prioridade,
    prioridadeRotulo: prioridade === null ? null : ROTULO_PRIORIDADE[prioridade],
    prioridadeSugerida: sugerida,
    prioridadeSugeridaRotulo: sugerida === null ? null : ROTULO_PRIORIDADE[sugerida],
    prioridadeDivergente: prioridade !== null && sugerida !== null && prioridade !== sugerida,
    responsavelUserId: l.responsavel_user_id === null ? null : String(l.responsavel_user_id),
    responsavel: l.responsavel_nome === null ? null : String(l.responsavel_nome),
    abertoEm: dataHoraBR(String(l.aberto_em)),
    ultimoMovimentoEm: dataHoraBR(String(l.ultimo_movimento_em ?? l.aberto_em)),
    mensagensPublicas: Number(l.publicas ?? 0),
    comentariosInternos: Number(l.internas ?? 0),
    encerrado: encerrado(status),
    sla,
  };
}

/**
 * A fila de todos os clientes, com recorte, ordenação e página.
 *
 * As contagens do cabeçalho vêm do recorte inteiro, não da página: "3 sem
 * responsável" que mudasse ao virar a página não responderia pergunta nenhuma.
 * O SLA, ao contrário, é calculado linha a linha — ele depende da política do
 * contrato de cada empresa, e a tabela de políticas é lida uma vez.
 */
export function filaDeChamados(
  db: Banco,
  ctx: Contexto,
  filtro: FiltroFila,
  agora: Date = new Date(),
): PaginaDaFila {
  exigirAcessoDaFila(ctx);

  const { onde, parametros } = condicoesDaFila(filtro);
  const ordem = ORDENACOES[filtro.ordenarPor].sql;
  const direcao = filtro.direcao === 'desc' ? 'DESC' : 'ASC';

  const total =
    db.one<{ n: number }>(
      `SELECT COUNT(*) AS n FROM tickets t JOIN organizations o ON o.id = t.organization_id
        WHERE ${onde}`,
      parametros,
    )?.n ?? 0;

  const paginas = Math.max(1, Math.ceil(total / filtro.porPagina));
  const pagina = Math.min(filtro.pagina, paginas);

  const linhas = db.query<LinhaBruta>(
    `${SELECT_FILA}
      WHERE ${onde}
      ORDER BY ${ordem} ${direcao}, t.aberto_em ASC, t.id ASC
      LIMIT ? OFFSET ?`,
    [...parametros, filtro.porPagina, (pagina - 1) * filtro.porPagina],
  );

  // As políticas só das empresas desta página: ler a tabela inteira traria o
  // prazo contratado de quem não está na tela (D-252).
  const tabela = tabelaDeSla(db, ctx, linhas.map((l) => String(l.organization_id)));

  const resumo = db.one<{ abertos: number; sem_resp: number; sem_prio: number }>(
    `SELECT
       SUM(CASE WHEN t.status NOT IN ${STATUS_ENCERRADOS_SQL} THEN 1 ELSE 0 END) AS abertos,
       SUM(CASE WHEN t.responsavel_user_id IS NULL
                 AND t.status NOT IN ${STATUS_ENCERRADOS_SQL} THEN 1 ELSE 0 END) AS sem_resp,
       SUM(CASE WHEN t.prioridade IS NULL
                 AND t.status NOT IN ${STATUS_ENCERRADOS_SQL} THEN 1 ELSE 0 END) AS sem_prio
     FROM tickets t JOIN organizations o ON o.id = t.organization_id
     WHERE ${onde}`,
    parametros,
  );

  // Opções dos filtros: só empresa e atendente que **têm** chamado em aberto.
  // Lista de todos os clientes num seletor de filtro de suporte é lista de
  // nomes que não levam a lugar nenhum.
  const clientes = db
    .query<{ id: string; razao_social: string; n: number }>(
      `SELECT o.id, o.razao_social, COUNT(*) AS n
         FROM tickets t JOIN organizations o ON o.id = t.organization_id
        WHERE t.status NOT IN ${STATUS_ENCERRADOS_SQL}
        GROUP BY o.id, o.razao_social
        ORDER BY o.razao_social COLLATE NOCASE`,
    )
    .map((l) => ({ id: String(l.id), razaoSocial: String(l.razao_social), abertos: Number(l.n) }));

  const responsaveis = db
    .query<{ id: string; nome: string; n: number }>(
      `SELECT u.id, u.nome, COUNT(*) AS n
         FROM tickets t JOIN users u ON u.id = t.responsavel_user_id
        WHERE t.status NOT IN ${STATUS_ENCERRADOS_SQL}
        GROUP BY u.id, u.nome
        ORDER BY u.nome COLLATE NOCASE`,
    )
    .map((l) => ({ id: String(l.id), nome: String(l.nome), abertos: Number(l.n) }));

  return {
    itens: linhas.map((l) => converterLinha(l, tabela, agora)),
    total,
    pagina,
    porPagina: filtro.porPagina,
    paginas,
    emAberto: Number(resumo?.abertos ?? 0),
    semResponsavel: Number(resumo?.sem_resp ?? 0),
    semClassificacao: Number(resumo?.sem_prio ?? 0),
    clientes,
    responsaveis,
    podeEditar: podeTrabalharAFila(ctx),
  };
}

// ---------------------------------------------------------------------------
// Leitura do chamado, do lado da Flex
// ---------------------------------------------------------------------------

export type MensagemInterna = {
  id: string;
  autor: string;
  daFlex: boolean;
  /** `true` em comentário interno: a Central nunca recebe esta linha. */
  interna: boolean;
  quando: string;
  corpo: string;
};

export type ChamadoDaFila = LinhaDaFila & {
  descricao: string;
  abertoPor: string | null;
  historico: MensagemInterna[];
  anexos: AnexoVisivel[];
  /** Destinos de estado válidos a partir do estado atual. */
  destinos: { valor: StatusTicket; rotulo: string }[];
  atendentes: { id: string; nome: string }[];
  podeEditar: boolean;
};

/**
 * Um chamado, com histórico completo (público e interno) e anexos.
 *
 * `null` quando o id não existe. Aqui não há o disfarce da Central — a equipe
 * da Flex alcança a carteira inteira de propósito, então "não encontrado" quer
 * dizer mesmo que não existe.
 */
export function chamadoDaFila(
  db: Banco,
  ctx: Contexto,
  id: string,
  agora: Date = new Date(),
): ChamadoDaFila | null {
  exigirAcessoDaFila(ctx);

  const bruta = db.one<LinhaBruta & { descricao: string; aberto_por_nome: string | null }>(
    `SELECT ${COLUNAS_FILA}, t.descricao, a.nome AS aberto_por_nome
       ${FROM_FILA}
       LEFT JOIN users a ON a.id = t.aberto_por_user_id
      WHERE t.id = ?`,
    [id],
  );
  if (!bruta) return null;

  const resumo = converterLinha(
    bruta,
    tabelaDeSla(db, ctx, [String(bruta.organization_id)]),
    agora,
  );
  const orgId = resumo.organizationId;

  const mensagens = db.query<{
    id: string;
    lado: string;
    visibilidade: string;
    autor_nome: string;
    corpo: string;
    criado_em: string;
  }>(
    `SELECT id, lado, visibilidade, autor_nome, corpo, criado_em
       FROM ticket_mensagens
      WHERE organization_id = ? AND ticket_id = ?
      ORDER BY criado_em, id`,
    [orgId, id],
  );

  const atendentes = db
    .query<{ id: string; nome: string }>(
      `SELECT id, nome FROM users
        WHERE escopo = 'FLEX' AND excluido_em IS NULL
        ORDER BY nome COLLATE NOCASE`,
    )
    .map((l) => ({ id: String(l.id), nome: String(l.nome) }));

  return {
    ...resumo,
    descricao: String(bruta.descricao),
    abertoPor: bruta.aberto_por_nome === null ? null : String(bruta.aberto_por_nome),
    historico: mensagens.map((m) => ({
      id: String(m.id),
      autor: String(m.autor_nome),
      daFlex: m.lado === 'FLEX',
      interna: String(m.visibilidade) !== VISIBILIDADE_DO_CLIENTE,
      quando: dataHoraBR(String(m.criado_em)),
      corpo: String(m.corpo),
    })),
    // `incluirInternos`: é a única leitura do projeto que o liga.
    anexos: anexosDoChamado(db, ctx, id, { incluirInternos: true, organizacao: orgId }),
    destinos: TRANSICOES_TICKET[resumo.status].map((valor) => ({
      valor,
      rotulo: ROTULO_STATUS_INTERNO[valor],
    })),
    atendentes,
    podeEditar: podeTrabalharAFila(ctx),
  };
}

// ---------------------------------------------------------------------------
// Escrita
// ---------------------------------------------------------------------------

export type MotivoRecusaFila =
  | 'sem_permissao'
  | 'invalido'
  | 'nao_encontrado'
  | 'encerrado'
  | 'transicao_invalida'
  | 'responsavel_invalido'
  | 'anexo';

export type ResultadoFila =
  | { ok: true; id: string; codigo: string; mudou: boolean }
  | {
      ok: false;
      motivo: MotivoRecusaFila;
      campos?: Record<string, string>;
      detalheAnexo?: { motivo: MotivoRecusaAnexo; detalhe?: string };
    };

export const MENSAGEM_RECUSA_FILA: Record<MotivoRecusaFila, string> = {
  sem_permissao: 'O seu perfil lê a fila, mas não atribui, classifica nem responde chamado.',
  invalido: 'Confira os campos antes de gravar.',
  nao_encontrado: 'Esse chamado não existe mais. Recarregue a fila.',
  encerrado: 'Esse chamado está fechado: ele não aceita mudança nem mensagem nova.',
  transicao_invalida:
    'Esse destino não é mais válido: o estado do chamado mudou enquanto a tela estava aberta.',
  responsavel_invalido: 'Responsável de chamado tem de ser alguém da equipe da Flex.',
  anexo: 'Não foi possível anexar o arquivo.',
};

type LinhaAtual = {
  id: string;
  codigo: string;
  organization_id: string;
  status: string;
  prioridade: string | null;
  responsavel_user_id: string | null;
  primeira_resposta_em: string | null;
};

const SELECT_ATUAL = `SELECT id, codigo, organization_id, status, prioridade,
                             responsavel_user_id, primeira_resposta_em
                        FROM tickets WHERE id = ?`;

/** Confere o chamado antes da transação, para recusar com mensagem útil. */
function lerAtual(db: Banco, id: string): LinhaAtual | null {
  return db.one<LinhaAtual>(SELECT_ATUAL, [id]);
}

/**
 * Atribui — ou desatribui — o responsável de um chamado (seção 6.8).
 *
 * `null` desatribui, e isso é um ato legítimo: devolver o chamado à fila quando
 * quem o pegou sai de férias é melhor do que mantê-lo com dono ausente.
 *
 * O responsável tem de ser usuário de escopo `FLEX`. A regra também está no
 * gatilho da migração 104 — conferida aqui para a tela dar frase em vez de erro
 * de banco, e lá porque quem escrever direto não passa por aqui.
 */
export function atribuirChamado(
  db: Banco,
  ctx: Contexto,
  entrada: { chamadoId: string; responsavelUserId: string | null },
  escrita: Escrita,
  agora: Date = new Date(),
): ResultadoFila {
  exigirAcessoDaFila(ctx);
  if (!podeTrabalharAFila(ctx)) return { ok: false, motivo: 'sem_permissao' };

  const atual = lerAtual(db, entrada.chamadoId);
  if (!atual) return { ok: false, motivo: 'nao_encontrado' };
  if (String(atual.status) === 'FECHADO') return { ok: false, motivo: 'encerrado' };

  const novo = entrada.responsavelUserId;
  if (novo !== null) {
    const pessoa = db.one<{ id: string; nome: string }>(
      "SELECT id, nome FROM users WHERE id = ? AND escopo = 'FLEX' AND excluido_em IS NULL",
      [novo],
    );
    if (!pessoa) return { ok: false, motivo: 'responsavel_invalido' };
  }

  const orgId = String(atual.organization_id);
  const iso = agora.toISOString();

  const feito = db.transacao(() => {
    // Releitura dentro da transação, como nas outras duas escritas: o
    // cabeçalho do módulo promete isso, e é o que impede gravar `antes` com
    // o valor que outra pessoa acabou de trocar.
    const confirmado = db.one<LinhaAtual>(SELECT_ATUAL, [entrada.chamadoId]);
    if (!confirmado) return { erro: 'nao_encontrado' as const, mudou: false };
    if (String(confirmado.status) === 'FECHADO') {
      return { erro: 'encerrado' as const, mudou: false };
    }

    const antesDeAgora =
      confirmado.responsavel_user_id === null ? null : String(confirmado.responsavel_user_id);
    if (antesDeAgora === novo) return { erro: null, mudou: false };

    db.run(
      'UPDATE tickets SET responsavel_user_id = ?, atualizado_em = ? WHERE id = ?',
      [novo, iso, entrada.chamadoId],
    );
    registrarAlteracao(
      db,
      {
        ...escrita,
        organizationId: orgId,
        acao: ACAO_TICKET.responsavelMudou,
        entidade: ENTIDADE_TICKET,
        entidadeId: entrada.chamadoId,
        antes: { responsavel: antesDeAgora },
        depois: { responsavel: novo },
        detalhe: { protocolo: String(confirmado.codigo) },
      },
      agora,
    );

    return { erro: null, mudou: true };
  });

  if (feito.erro) return { ok: false, motivo: feito.erro };
  return { ok: true, id: entrada.chamadoId, codigo: String(atual.codigo), mudou: feito.mudou };
}

/**
 * Classifica a prioridade efetiva e, se pedido, muda o estado (seção 6.8).
 *
 * A prioridade **efetiva** é a decisão da Flex: ela é o que define o prazo de
 * SLA, e é por isso que esta é a primeira coisa que a fila cobra. O que o
 * cliente sugeriu fica como está, em `prioridade_sugerida` — a tela mostra as
 * duas, e a conversa "você marcou crítica, nós classificamos como média" tem
 * onde acontecer.
 *
 * Estado e prioridade entram na mesma transação, com uma linha de trilha para
 * cada: são duas afirmações diferentes sobre o chamado, e quem audita precisa
 * das duas separadas.
 */
export function classificarChamado(
  db: Banco,
  ctx: Contexto,
  entrada: { chamadoId: string; prioridade: string; status?: string | null },
  escrita: Escrita,
  agora: Date = new Date(),
): ResultadoFila {
  exigirAcessoDaFila(ctx);
  if (!podeTrabalharAFila(ctx)) return { ok: false, motivo: 'sem_permissao' };

  if (!ePrioridade(entrada.prioridade)) {
    return { ok: false, motivo: 'invalido', campos: { prioridade: 'Escolha a prioridade.' } };
  }
  const prioridade: PrioridadeTicket = entrada.prioridade;

  const pedidoDeStatus = entrada.status ?? MANTER_STATUS;
  if (pedidoDeStatus !== MANTER_STATUS && !eStatus(pedidoDeStatus)) {
    return { ok: false, motivo: 'invalido', campos: { status: 'Escolha um estado válido.' } };
  }

  const atual = lerAtual(db, entrada.chamadoId);
  if (!atual) return { ok: false, motivo: 'nao_encontrado' };
  if (String(atual.status) === 'FECHADO') return { ok: false, motivo: 'encerrado' };

  const orgId = String(atual.organization_id);
  const iso = agora.toISOString();

  const feito = db.transacao(() => {
    // Releitura dentro da transação: entre a conferência acima e aqui, outra
    // pessoa pode ter movido o chamado.
    const confirmado = db.one<LinhaAtual>(SELECT_ATUAL, [entrada.chamadoId]);
    if (!confirmado) return { erro: 'nao_encontrado' as const, mudou: false };

    const de = String(confirmado.status) as StatusTicket;
    if (de === 'FECHADO') return { erro: 'encerrado' as const, mudou: false };

    const prioridadeAnterior =
      confirmado.prioridade === null ? null : (String(confirmado.prioridade) as PrioridadeTicket);

    const para = pedidoDeStatus === MANTER_STATUS ? null : (pedidoDeStatus as StatusTicket);
    if (para !== null && para !== de && !transicaoPermitida(de, para)) {
      return { erro: 'transicao_invalida' as const, mudou: false };
    }

    let mudou = false;

    if (prioridadeAnterior !== prioridade) {
      db.run('UPDATE tickets SET prioridade = ?, atualizado_em = ? WHERE id = ?', [
        prioridade,
        iso,
        entrada.chamadoId,
      ]);
      registrarAlteracao(
        db,
        {
          ...escrita,
          organizationId: orgId,
          acao: ACAO_TICKET.prioridadeMudou,
          entidade: ENTIDADE_TICKET,
          entidadeId: entrada.chamadoId,
          antes: { prioridade: prioridadeAnterior },
          depois: { prioridade },
          detalhe: { protocolo: String(confirmado.codigo) },
        },
        agora,
      );
      mudou = true;
    }

    if (para !== null && para !== de) {
      const fecha = para === 'RESOLVIDO' || para === 'FECHADO';
      db.run(
        `UPDATE tickets SET status = ?, fechado_em = ${fecha ? '?' : 'NULL'}, atualizado_em = ?
          WHERE id = ?`,
        fecha ? [para, iso, iso, entrada.chamadoId] : [para, iso, entrada.chamadoId],
      );
      registrarAlteracao(
        db,
        {
          ...escrita,
          organizationId: orgId,
          acao: ACAO_TICKET.statusMudou,
          entidade: ENTIDADE_TICKET,
          entidadeId: entrada.chamadoId,
          antes: { status: de },
          depois: { status: para },
          detalhe: { protocolo: String(confirmado.codigo), motivo: 'decisão da equipe' },
        },
        agora,
      );
      mudou = true;
    }

    return { erro: null, mudou };
  });

  if (feito.erro) return { ok: false, motivo: feito.erro };
  return { ok: true, id: entrada.chamadoId, codigo: String(atual.codigo), mudou: feito.mudou };
}

export type EntradaEscrita = {
  chamadoId: string;
  corpo: string;
  visibilidade: string;
  arquivos?: readonly ArquivoRecebido[];
};

/** Tira caractere de controle e corta no teto do CHECK, preservando a quebra. */
function limparTexto(valor: string, maximo: number): string {
  return [...valor]
    .filter((c) => {
      const codigo = c.codePointAt(0) ?? 0;
      return codigo >= 32 || c === '\n';
    })
    .join('')
    .trim()
    .slice(0, maximo);
}

function eVisibilidade(valor: string): valor is Visibilidade {
  return (VISIBILIDADES as readonly string[]).includes(valor);
}

/** Nome de quem escreveu, copiado para a linha sobreviver à saída da pessoa. */
function nomeDoAtor(db: Banco, ctx: Contexto, escrita: Escrita): string {
  if (escrita.ator.nome) return escrita.ator.nome;
  const linha = db.one<{ nome: string }>('SELECT nome FROM users WHERE id = ?', [ctx.userId]);
  return linha?.nome ?? 'Equipe Flex';
}

/**
 * Escreve no chamado: resposta ao cliente ou comentário interno (seção 6.8).
 *
 * Uma função para os dois, com a visibilidade como parâmetro de lista fechada,
 * porque o que muda entre eles é **uma coluna** — e duas funções quase iguais
 * são o jeito de um dia só uma delas ganhar a correção. O que a visibilidade
 * decide:
 *
 *  - `PUBLICA` marca a **primeira resposta** do SLA, se ainda não houver, e
 *    tira o chamado de `ABERTO` (alguém pegou). O anexo vai como público.
 *  - `INTERNA` não marca nada e não muda estado: comentário entre colegas não é
 *    resposta ao cliente, e contá-lo como tal faria o SLA de primeira resposta
 *    dizer que a empresa foi atendida quando ninguém falou com ela.
 *
 * O anexo herda a visibilidade da mensagem, e o gatilho da migração 104 recusa
 * a divergência: anexo de comentário interno marcado como público chegaria ao
 * cliente com o texto filtrado e o arquivo entregue.
 */
export async function escreverNoChamado(
  db: Banco,
  ctx: Contexto,
  entrada: EntradaEscrita,
  escrita: Escrita,
  agora: Date = new Date(),
): Promise<ResultadoFila> {
  exigirAcessoDaFila(ctx);
  if (!podeTrabalharAFila(ctx)) return { ok: false, motivo: 'sem_permissao' };

  if (!eVisibilidade(entrada.visibilidade)) {
    return { ok: false, motivo: 'invalido', campos: { visibilidade: 'Escolha o tipo da nota.' } };
  }
  const visibilidade: Visibilidade = entrada.visibilidade;

  const corpo = limparTexto(entrada.corpo ?? '', LIMITES.mensagemMax);
  if (corpo.length < LIMITES.mensagemMin) {
    return {
      ok: false,
      motivo: 'invalido',
      campos: {
        corpo:
          visibilidade === VISIBILIDADE_DO_CLIENTE
            ? 'Escreva a resposta ao cliente.'
            : 'Escreva o comentário interno.',
      },
    };
  }

  const atual = lerAtual(db, entrada.chamadoId);
  if (!atual) return { ok: false, motivo: 'nao_encontrado' };
  if (String(atual.status) === 'FECHADO') return { ok: false, motivo: 'encerrado' };

  const orgId = String(atual.organization_id);
  const autor = nomeDoAtor(db, ctx, escrita);
  const mensagemId = novoId('tms');
  const iso = agora.toISOString();

  let anexos: AnexoPreparado[] = [];
  if (entrada.arquivos && entrada.arquivos.length > 0) {
    const preparo = await prepararAnexos(entrada.arquivos, {
      organizationId: orgId,
      ticketId: entrada.chamadoId,
    });
    if (!preparo.ok) {
      return {
        ok: false,
        motivo: 'anexo',
        detalheAnexo: { motivo: preparo.motivo, detalhe: preparo.detalhe },
      };
    }
    anexos = preparo.anexos;
  }

  const feito = db.transacao(() => {
    const confirmado = db.one<LinhaAtual>(SELECT_ATUAL, [entrada.chamadoId]);
    if (!confirmado) return { erro: 'nao_encontrado' as const };

    const de = String(confirmado.status) as StatusTicket;
    if (de === 'FECHADO') return { erro: 'encerrado' as const };

    db.run(
      `INSERT INTO ticket_mensagens
         (id, organization_id, ticket_id, visibilidade, lado, autor_user_id, autor_nome,
          corpo, criado_em)
       VALUES (?, ?, ?, ?, 'FLEX', ?, ?, ?, ?)`,
      [mensagemId, orgId, entrada.chamadoId, visibilidade, ctx.userId, autor, corpo, iso],
    );

    registrarAnexos(
      db,
      anexos,
      {
        organizationId: orgId,
        ticketId: entrada.chamadoId,
        mensagemId,
        userId: ctx.userId,
        lado: 'FLEX',
        visibilidade,
      },
      agora,
    );

    registrarEvento(
      db,
      {
        ...escrita,
        organizationId: orgId,
        acao:
          visibilidade === VISIBILIDADE_DO_CLIENTE
            ? ACAO_TICKET.mensagemFlex
            : ACAO_TICKET.comentarioInterno,
        entidade: ENTIDADE_TICKET,
        entidadeId: entrada.chamadoId,
        detalhe: {
          mensagemId,
          anexos: anexos.length,
          autor,
          protocolo: String(confirmado.codigo),
          visibilidade,
        },
      },
      agora,
    );

    if (visibilidade !== VISIBILIDADE_DO_CLIENTE) return { erro: null };

    // Primeira resposta **ao cliente**: o marco do SLA. Só a primeira conta.
    if (confirmado.primeira_resposta_em === null) {
      db.run('UPDATE tickets SET primeira_resposta_em = ? WHERE id = ?', [
        iso,
        entrada.chamadoId,
      ]);
    }

    // `ABERTO` quer dizer "ninguém pegou". Quem respondeu, pegou.
    if (de === 'ABERTO' && transicaoPermitida(de, 'EM_ATENDIMENTO')) {
      db.run('UPDATE tickets SET status = ?, atualizado_em = ? WHERE id = ?', [
        'EM_ATENDIMENTO',
        iso,
        entrada.chamadoId,
      ]);
      registrarAlteracao(
        db,
        {
          ...escrita,
          organizationId: orgId,
          acao: ACAO_TICKET.statusMudou,
          entidade: ENTIDADE_TICKET,
          entidadeId: entrada.chamadoId,
          antes: { status: de },
          depois: { status: 'EM_ATENDIMENTO' },
          detalhe: { protocolo: String(confirmado.codigo), motivo: 'resposta da equipe' },
        },
        agora,
      );
    } else {
      db.run('UPDATE tickets SET atualizado_em = ? WHERE id = ?', [iso, entrada.chamadoId]);
    }

    return { erro: null };
  });

  if (feito.erro) return { ok: false, motivo: feito.erro };
  return { ok: true, id: entrada.chamadoId, codigo: String(atual.codigo), mudou: true };
}

/**
 * A empresa dona de um chamado, para a rota do anexo.
 *
 * A rota do Painel precisa dela antes de pedir o link assinado: a sessão da
 * Flex não tem organização, e o bilhete é amarrado a uma. Função separada e com
 * guarda própria (D-250) em vez de um `chamadoDaFila` inteiro, que leria
 * histórico e anexos para devolver um campo.
 */
export function organizacaoDoChamado(db: Banco, ctx: Contexto, ticketId: string): string | null {
  exigirAcessoDaFila(ctx);
  const linha = db.one<{ organization_id: string }>(
    'SELECT organization_id FROM tickets WHERE id = ?',
    [ticketId],
  );
  return linha ? String(linha.organization_id) : null;
}

/** As quatro prioridades, para o seletor da tela. */
export const OPCOES_PRIORIDADE = PRIORIDADES_TICKET.map((valor) => ({
  valor,
  rotulo: ROTULO_PRIORIDADE[valor],
}));

