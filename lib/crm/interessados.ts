/**
 * Lista de interessados do Painel (seção 6.2): paginação, filtro, busca e
 * ordenação.
 *
 * ---------------------------------------------------------------------------
 * Por que esta consulta não passa pelo repositório
 * ---------------------------------------------------------------------------
 * `lib/db/repositorio.ts` impõe filtro por organização em toda leitura de dado
 * de cliente, e é assim que o isolamento funciona em todo o resto do sistema.
 * A fila do backoffice é o caso em que esse filtro não se aplica: ela existe
 * justamente para a equipe da Flex ver o que chegou de **todas** as empresas.
 *
 * Isso não afrouxa nada, porque a travessia é explícita e tem porteiro
 * (`exigirAcessoDeBackoffice`):
 *
 *  1. escopo `FLEX` obrigatório — sessão de cliente é recusada com
 *     `EscopoIncorretoError` antes de a consulta ser montada. Um usuário de
 *     empresa não lê esta lista nem com permissão plantada no vínculo;
 *  2. permissão `lead.ler` obrigatória;
 *  3. nenhuma entrada da requisição chega ao SQL por concatenação: coluna de
 *     ordenação e direção vêm de mapas fechados, e todo valor entra por `?`.
 *
 * O teste de isolamento da fase cobra os itens 1 e 2, e o de injeção cobra o 3.
 */
import type { Banco } from '../db/driver.ts';
import type { Contexto } from '../tenant/contexto.ts';
import { exigirEscopo, exigirPermissao } from '../auth/rbac.ts';
import {
  STATUS_LEAD,
  eStatusLead,
  etapaCrm,
  type EtapaCrm,
  type StatusLead,
} from '../dominio/lead-status.ts';
import { eClassificacaoLead, eCanalOrigem, type ClassificacaoLead } from '../dominio/crm.ts';
import { apenasDigitos } from '../dominio/documentos-br.ts';

/** Porteiro único da leitura entre organizações feita pelo backoffice. */
export function exigirAcessoDeBackoffice(ctx: Contexto): void {
  exigirEscopo(ctx, 'FLEX');
  exigirPermissao(ctx, 'lead.ler');
}

/**
 * Colunas por que a lista pode ser ordenada.
 *
 * Mapa fechado de propósito: a chave vem da URL e a expressão SQL é nossa.
 * Aceitar nome de coluna da requisição abriria `ORDER BY` arbitrário, que no
 * SQLite aceita subconsulta — ou seja, leitura capaz de atravessar o que este
 * módulo controla.
 */
const ORDENACOES = {
  recentes: { sql: 'l.criado_em', rotulo: 'Entrada' },
  movimento: { sql: 'l.status_em', rotulo: 'Última mudança' },
  empresa: { sql: 'l.razao_social', rotulo: 'Empresa' },
  etapa: { sql: 'l.status', rotulo: 'Etapa' },
  previsao: { sql: 'l.previsao_fechamento_em', rotulo: 'Previsão' },
} as const;

export type ChaveOrdenacao = keyof typeof ORDENACOES;
export const CHAVES_ORDENACAO = Object.keys(ORDENACOES) as ChaveOrdenacao[];

export function rotuloDaOrdenacao(chave: ChaveOrdenacao): string {
  return ORDENACOES[chave].rotulo;
}

export type Direcao = 'asc' | 'desc';

/** Padrão de cada ordenação: o que a pessoa espera ver primeiro. */
const DIRECAO_PADRAO: Record<ChaveOrdenacao, Direcao> = {
  recentes: 'desc',
  movimento: 'desc',
  empresa: 'asc',
  etapa: 'asc',
  previsao: 'asc',
};

export const POR_PAGINA_PADRAO = 25;
const POR_PAGINA_MAXIMO = 100;

/**
 * Recortes da fila, em vez de uma caixa de seleção com onze status.
 *
 * A seção 6.2 fala em etapas; quem trabalha a fila pensa em "o que chegou",
 * "o que está comigo" e "o que está parado esperando a empresa". Os recortes
 * são combinações de status, e o filtro por etapa continua existindo à parte.
 */
const RECORTES = {
  abertos: {
    rotulo: 'Em aberto',
    descricao: 'Tudo que ainda tem decisão comercial pendente.',
    status: STATUS_LEAD.filter((s) => s !== 'RASCUNHO' && s !== 'GANHO' && s !== 'PERDIDO' && s !== 'ARQUIVADO'),
  },
  novos: {
    rotulo: 'Novos',
    descricao: 'Cadastros enviados e ainda não analisados.',
    status: ['ENVIADO'] as const,
  },
  aguardando: {
    rotulo: 'Aguardando a empresa',
    descricao: 'Parados esperando documento ou informação do interessado.',
    status: ['AGUARDANDO_DOCUMENTOS'] as const,
  },
  fechados: {
    rotulo: 'Fechados',
    descricao: 'Ganhos, perdidos e arquivados.',
    status: ['GANHO', 'PERDIDO', 'ARQUIVADO'] as const,
  },
  rascunhos: {
    rotulo: 'Rascunhos',
    descricao: 'Começaram o cadastro e ainda não enviaram. Não entram no funil.',
    status: ['RASCUNHO'] as const,
  },
  todos: {
    rotulo: 'Todos',
    descricao: 'Inclusive rascunhos e cadastros já fechados.',
    status: STATUS_LEAD,
  },
} as const;

export type ChaveRecorte = keyof typeof RECORTES;
export const RECORTES_DA_FILA = (Object.keys(RECORTES) as ChaveRecorte[]).map((chave) => ({
  chave,
  rotulo: RECORTES[chave].rotulo,
  descricao: RECORTES[chave].descricao,
}));

export const RECORTE_PADRAO: ChaveRecorte = 'abertos';

export type FiltroInteressados = {
  recorte: ChaveRecorte;
  /** Etapa do funil, derivada do status (D-006). `null` = todas. */
  etapa: EtapaCrm | null;
  classificacao: ClassificacaoLead | null;
  /** `'sem_responsavel'` é um filtro de verdade: é a fila que ninguém pegou. */
  responsavel: string | null;
  canal: string | null;
  busca: string;
  ordenarPor: ChaveOrdenacao;
  direcao: Direcao;
  pagina: number;
  porPagina: number;
};

export const SEM_RESPONSAVEL = 'sem_responsavel';

/** Um valor de `searchParams` do Next, que pode vir repetido. */
type ValorParametro = string | string[] | undefined;

function primeiro(valor: ValorParametro): string {
  if (Array.isArray(valor)) return valor[0] ?? '';
  return valor ?? '';
}

function inteiro(valor: ValorParametro, padrao: number, minimo: number, maximo: number): number {
  const texto = primeiro(valor).trim();
  if (!/^\d{1,6}$/.test(texto)) return padrao;
  const n = Number(texto);
  return Math.min(Math.max(n, minimo), maximo);
}

/**
 * Lê a URL e devolve filtro válido.
 *
 * Valor desconhecido **cai no padrão em silêncio**, e isso é deliberado:
 * `?etapa=INVENTADA` não é erro do usuário para mostrar na tela, é link velho
 * ou URL mexida à mão. A alternativa — devolver erro — encheria a tela de
 * mensagem para quem não pediu nada.
 */
export function filtroDaUrl(
  params: Record<string, ValorParametro> = {},
): FiltroInteressados {
  const recorteBruto = primeiro(params.recorte);
  const recorte = (Object.keys(RECORTES) as ChaveRecorte[]).includes(recorteBruto as ChaveRecorte)
    ? (recorteBruto as ChaveRecorte)
    : RECORTE_PADRAO;

  const etapaBruta = primeiro(params.etapa);
  // A etapa vem do mapa de D-006, nunca de lista própria: inventar uma segunda
  // lista de etapas aqui é o começo da divergência que D-006 evita.
  const etapasConhecidas = new Set(STATUS_LEAD.map((s) => etapaCrm(s)));
  const etapa = etapasConhecidas.has(etapaBruta as EtapaCrm) ? (etapaBruta as EtapaCrm) : null;

  const classificacaoBruta = primeiro(params.classificacao);
  const classificacao = eClassificacaoLead(classificacaoBruta) ? classificacaoBruta : null;

  const canalBruto = primeiro(params.canal);
  const canal = eCanalOrigem(canalBruto) ? canalBruto : null;

  const responsavelBruto = primeiro(params.responsavel).trim();
  const responsavel =
    responsavelBruto === SEM_RESPONSAVEL || /^usr_[a-z0-9]{1,64}$/.test(responsavelBruto)
      ? responsavelBruto
      : null;

  const ordenarBruto = primeiro(params.ordenar);
  const ordenarPor = CHAVES_ORDENACAO.includes(ordenarBruto as ChaveOrdenacao)
    ? (ordenarBruto as ChaveOrdenacao)
    : 'recentes';

  const direcaoBruta = primeiro(params.direcao);
  const direcao: Direcao =
    direcaoBruta === 'asc' || direcaoBruta === 'desc' ? direcaoBruta : DIRECAO_PADRAO[ordenarPor];

  return {
    recorte,
    etapa,
    classificacao,
    responsavel,
    canal,
    // 120 caracteres é mais do que qualquer razão social precisa, e corta a
    // busca absurda antes de ela virar `LIKE` de 10 mil caracteres.
    busca: primeiro(params.busca).trim().slice(0, 120),
    ordenarPor,
    direcao,
    pagina: inteiro(params.pagina, 1, 1, 100000),
    porPagina: inteiro(params.porPagina, POR_PAGINA_PADRAO, 10, POR_PAGINA_MAXIMO),
  };
}

/** O filtro de volta para a URL, só com o que difere do padrão. */
export function urlDoFiltro(filtro: FiltroInteressados, caminho = '/admin/interessados'): string {
  const p = new URLSearchParams();
  if (filtro.recorte !== RECORTE_PADRAO) p.set('recorte', filtro.recorte);
  if (filtro.etapa) p.set('etapa', filtro.etapa);
  if (filtro.classificacao) p.set('classificacao', filtro.classificacao);
  if (filtro.responsavel) p.set('responsavel', filtro.responsavel);
  if (filtro.canal) p.set('canal', filtro.canal);
  if (filtro.busca) p.set('busca', filtro.busca);
  if (filtro.ordenarPor !== 'recentes') p.set('ordenar', filtro.ordenarPor);
  if (filtro.direcao !== DIRECAO_PADRAO[filtro.ordenarPor]) p.set('direcao', filtro.direcao);
  if (filtro.pagina > 1) p.set('pagina', String(filtro.pagina));
  if (filtro.porPagina !== POR_PAGINA_PADRAO) p.set('porPagina', String(filtro.porPagina));
  const consulta = p.toString();
  return consulta ? `${caminho}?${consulta}` : caminho;
}

/** Filtro sem nenhum recorte aplicado, para o estado vazio saber qual é o caso. */
export function filtroEstaLimpo(filtro: FiltroInteressados): boolean {
  return (
    filtro.etapa === null &&
    filtro.classificacao === null &&
    filtro.responsavel === null &&
    filtro.canal === null &&
    filtro.busca === ''
  );
}

export type LinhaInteressado = {
  id: string;
  organizationId: string;
  protocolo: string | null;
  razaoSocial: string;
  nomeFantasia: string | null;
  cnpj: string;
  cidade: string | null;
  uf: string | null;
  status: StatusLead;
  statusEm: string;
  criadoEm: string;
  enviadoEm: string | null;
  classificacao: ClassificacaoLead | null;
  previsaoFechamentoEm: string | null;
  responsavelUserId: string | null;
  responsavelNome: string | null;
  canalOrigem: string | null;
  campanha: string | null;
  pendenciasAbertas: number;
};

export type PaginaDeInteressados = {
  linhas: LinhaInteressado[];
  total: number;
  pagina: number;
  paginas: number;
  porPagina: number;
  /** Índices humanos do intervalo mostrado: "26–50 de 213". */
  primeiro: number;
  ultimo: number;
};

type LinhaBruta = {
  id: string;
  organization_id: string;
  protocolo: string | null;
  razao_social: string;
  nome_fantasia: string | null;
  cnpj: string;
  cidade: string | null;
  uf: string | null;
  status: string;
  status_em: string;
  criado_em: string;
  enviado_em: string | null;
  classificacao: string | null;
  previsao_fechamento_em: string | null;
  responsavel_user_id: string | null;
  responsavel_nome: string | null;
  canal_origem: string | null;
  campanha: string | null;
  pendencias_abertas: number;
};

/**
 * Cláusula de escape do `LIKE`, e o escape correspondente no termo.
 *
 * Sem isto, `%` digitado na busca é curinga e devolve a fila inteira como se
 * fosse resultado, e `_` casa com qualquer letra. Busca é o texto que a pessoa
 * escreveu, não um padrão que ela montou.
 */
const ESCAPE_LIKE = String.raw`ESCAPE '\'`;

function escaparLike(termo: string): string {
  return termo.replace(/[\\%_]/g, (c) => `\\${c}`);
}

/**
 * Condições e parâmetros do filtro.
 *
 * A busca entende três coisas, porque são as três com que a equipe chega: nome
 * da empresa, CNPJ (digitado como der) e protocolo. Procurar "11.222.333" num
 * CNPJ guardado sem pontuação não acha nada, então o termo é reduzido a
 * dígitos antes de encostar na coluna de CNPJ.
 */
function condicoes(filtro: FiltroInteressados): { sql: string[]; parametros: (string | number)[] } {
  const sql: string[] = ['l.excluido_em IS NULL'];
  const parametros: (string | number)[] = [];

  const status = RECORTES[filtro.recorte].status;
  sql.push(`l.status IN (${status.map(() => '?').join(', ')})`);
  parametros.push(...status);

  if (filtro.etapa) {
    // A etapa não é coluna: é derivada do status (D-006). Então o filtro por
    // etapa vira a lista de status que caem nela, calculada pelo módulo de
    // domínio — nunca por um `CASE` repetido em SQL.
    const daEtapa = STATUS_LEAD.filter((s) => etapaCrm(s) === filtro.etapa);
    if (daEtapa.length === 0) {
      sql.push('0 = 1');
    } else {
      sql.push(`l.status IN (${daEtapa.map(() => '?').join(', ')})`);
      parametros.push(...daEtapa);
    }
  }

  if (filtro.classificacao) {
    sql.push('l.classificacao = ?');
    parametros.push(filtro.classificacao);
  }

  if (filtro.responsavel === SEM_RESPONSAVEL) {
    sql.push('a.id IS NULL');
  } else if (filtro.responsavel) {
    sql.push('a.responsavel_user_id = ?');
    parametros.push(filtro.responsavel);
  }

  if (filtro.canal) {
    sql.push('COALESCE(o.canal, ?) = ?');
    parametros.push('NAO_INFORMADO', filtro.canal);
  }

  if (filtro.busca) {
    const termo = `%${escaparLike(filtro.busca.toLowerCase())}%`;
    const digitos = apenasDigitos(filtro.busca);
    const partes = [
      `lower(l.razao_social) LIKE ? ${ESCAPE_LIKE}`,
      `lower(COALESCE(l.nome_fantasia, '')) LIKE ? ${ESCAPE_LIKE}`,
      `lower(COALESCE(l.protocolo, '')) LIKE ? ${ESCAPE_LIKE}`,
    ];
    parametros.push(termo, termo, termo);
    if (digitos.length >= 3) {
      partes.push(`l.cnpj LIKE ? ${ESCAPE_LIKE}`);
      parametros.push(`%${digitos}%`);
    }
    sql.push(`(${partes.join(' OR ')})`);
  }

  return { sql, parametros };
}

/**
 * `FROM` compartilhado pela contagem e pela página.
 *
 * `lead_atribuicoes` entra com `encerrada_em IS NULL`: é o responsável de agora,
 * e o índice único parcial garante que esse LEFT JOIN não multiplica linha.
 */
const DE = `
  FROM leads l
  JOIN organizations org ON org.id = l.organization_id
  LEFT JOIN lead_atribuicoes a
         ON a.lead_id = l.id AND a.encerrada_em IS NULL
  LEFT JOIN lead_origens o ON o.lead_id = l.id
`;

export function listarInteressados(
  db: Banco,
  ctx: Contexto,
  filtro: FiltroInteressados,
): PaginaDeInteressados {
  exigirAcessoDeBackoffice(ctx);

  const { sql: onde, parametros } = condicoes(filtro);
  const where = `WHERE ${onde.join(' AND ')}`;

  const total =
    db.one<{ total: number }>(`SELECT COUNT(*) AS total ${DE} ${where}`, parametros)?.total ?? 0;

  const paginas = Math.max(1, Math.ceil(total / filtro.porPagina));
  // Página além do fim mostra a última com conteúdo, em vez de uma tela vazia
  // que não diz o que aconteceu. Acontece ao filtrar estando na página 7.
  const pagina = Math.min(filtro.pagina, paginas);
  const deslocamento = (pagina - 1) * filtro.porPagina;

  const ordem = ORDENACOES[filtro.ordenarPor].sql;
  const direcao = filtro.direcao === 'asc' ? 'ASC' : 'DESC';
  // Previsão nula vai para o fim nos dois sentidos: "sem previsão" não é nem a
  // mais próxima nem a mais distante, e no SQLite NULL ordena antes de tudo.
  const nulosNoFim = filtro.ordenarPor === 'previsao' ? `${ordem} IS NULL, ` : '';

  const linhas = db.query<LinhaBruta>(
    `SELECT l.id,
            l.organization_id,
            l.protocolo,
            l.razao_social,
            l.nome_fantasia,
            l.cnpj,
            l.cidade,
            l.uf,
            l.status,
            l.status_em,
            l.criado_em,
            l.enviado_em,
            l.classificacao,
            l.previsao_fechamento_em,
            a.responsavel_user_id,
            a.responsavel_nome,
            o.canal AS canal_origem,
            o.campanha,
            (SELECT COUNT(*) FROM lead_pendencias p
              WHERE p.lead_id = l.id AND p.status = 'ABERTA') AS pendencias_abertas
       ${DE}
       ${where}
      ORDER BY ${nulosNoFim}${ordem} ${direcao}, l.id ASC
      LIMIT ? OFFSET ?`,
    [...parametros, filtro.porPagina, deslocamento],
  );

  return {
    linhas: linhas.map(converter),
    total,
    pagina,
    paginas,
    porPagina: filtro.porPagina,
    primeiro: total === 0 ? 0 : deslocamento + 1,
    ultimo: deslocamento + linhas.length,
  };
}

function converter(l: LinhaBruta): LinhaInteressado {
  return {
    id: l.id,
    organizationId: l.organization_id,
    protocolo: l.protocolo,
    razaoSocial: l.razao_social,
    nomeFantasia: l.nome_fantasia,
    cnpj: l.cnpj,
    cidade: l.cidade,
    uf: l.uf,
    // Status fora do catálogo só existiria por defeito de migração; cair em
    // `ENVIADO` mentiria sobre a etapa. `ARQUIVADO` é o estado sem promessa.
    status: eStatusLead(l.status) ? l.status : 'ARQUIVADO',
    statusEm: l.status_em,
    criadoEm: l.criado_em,
    enviadoEm: l.enviado_em,
    classificacao: eClassificacaoLead(l.classificacao) ? l.classificacao : null,
    previsaoFechamentoEm: l.previsao_fechamento_em,
    responsavelUserId: l.responsavel_user_id,
    responsavelNome: l.responsavel_nome,
    canalOrigem: l.canal_origem,
    campanha: l.campanha,
    pendenciasAbertas: Number(l.pendencias_abertas ?? 0),
  };
}

/**
 * Quem pode receber um interessado: equipe da Flex com a permissão pedida.
 *
 * Serve ao filtro "responsável", à atribuição do cadastro (tarefa 3.3) e ao
 * seletor de responsável da tarefa do histórico (tarefa 3.4b).
 */
export function responsaveisPossiveis(
  db: Banco,
  ctx: Contexto,
  /**
   * Permissão que a pessoa precisa ter para aparecer na lista.
   *
   * O padrão é `lead.atribuir`, que é quem pode responder pelo cadastro. A
   * tarefa de um histórico é outra coisa: quem a recebe precisa de
   * `lead.editar`, e é por isso que o parâmetro existe — seletor e servidor
   * conferindo chaves diferentes ofereceriam nomes que a gravação recusa.
   */
  permissao: 'lead.atribuir' | 'lead.editar' | 'proposta.editar' | 'contrato.editar' = 'lead.atribuir',
): Array<{ id: string; nome: string }> {
  exigirAcessoDeBackoffice(ctx);
  // `.map` para objeto novo não é enfeite: linha de `node:sqlite` tem protótipo
  // `null`, e esta lista alimenta o seletor de responsável da ficha, que é
  // componente de cliente — o React recusa o objeto cru na fronteira.
  return db
    .query<{ id: string; nome: string }>(
      `SELECT DISTINCT u.id, u.nome
       FROM users u
       JOIN memberships m ON m.user_id = u.id AND m.revogado_em IS NULL
       JOIN roles r ON r.id = m.role_id AND r.escopo = 'FLEX'
       JOIN role_permissions rp ON rp.role_id = r.id
       JOIN permissions p ON p.id = rp.permission_id AND p.chave = ?
      WHERE u.escopo = 'FLEX' AND u.excluido_em IS NULL AND u.ativo = 1
      ORDER BY u.nome COLLATE NOCASE ASC`,
      [permissao],
    )
    .map((u) => ({ id: u.id, nome: u.nome }));
}

/**
 * Quantos interessados em cada recorte, para a barra de recortes dizer o
 * tamanho da fila antes de a pessoa clicar.
 */
export function contagemPorRecorte(
  db: Banco,
  ctx: Contexto,
  filtro: FiltroInteressados,
): Record<ChaveRecorte, number> {
  exigirAcessoDeBackoffice(ctx);
  const contagem = {} as Record<ChaveRecorte, number>;
  for (const chave of Object.keys(RECORTES) as ChaveRecorte[]) {
    // Conta com os demais filtros valendo: senão o número da aba discordaria
    // da lista que ela abre.
    const { sql: onde, parametros } = condicoes({ ...filtro, recorte: chave });
    contagem[chave] =
      db.one<{ total: number }>(
        `SELECT COUNT(*) AS total ${DE} WHERE ${onde.join(' AND ')}`,
        parametros,
      )?.total ?? 0;
  }
  return contagem;
}
