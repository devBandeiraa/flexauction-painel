/**
 * O inventário de ambientes do Painel (seção 6.7; tarefa 6.1).
 *
 * ---------------------------------------------------------------------------
 * O que esta tela responde
 * ---------------------------------------------------------------------------
 * A seção 6.7 abre com "inventário de ambientes por cliente: provedor, região,
 * identificador da instância, domínio, IP quando necessário, status e
 * responsável" e segue com versão do sistema, última atualização e janela de
 * manutenção. É uma lista que atravessa a carteira: a pergunta operacional não
 * é "como está o cliente X", é "o que está fora do ar agora, e de quem é".
 *
 * Por isso a leitura é cruzada, como a carteira e a fila de interessados, e o
 * portão é o mesmo desenho: `exigirAcessoDeInfraestrutura` (escopo `FLEX` +
 * `infra.ler`) antes de qualquer consulta, sem permissão emprestada de quem
 * chama (D-250).
 *
 * ---------------------------------------------------------------------------
 * Por que não passa pelo repositório
 * ---------------------------------------------------------------------------
 * `repositorio()` resolve uma organização por consulta, e lista cruzada não tem
 * uma: `escopoDeDados` recusaria, corretamente, uma leitura da Flex sem empresa
 * declarada. O inventário é esse caso — o mesmo de `carteiraDeClientes` — e
 * paga o preço por escrito: consulta crua, com três garantias.
 *
 *  1. travessia de organização só depois do porteiro (escopo `FLEX` +
 *     `infra.ler`): sessão de cliente não passa, porque `infra.ler` de um
 *     usuário de empresa só vale na Central e o escopo é conferido antes;
 *  2. nenhuma entrada da requisição chega ao SQL por concatenação — coluna de
 *     ordenação e direção vêm de mapas fechados, e todo valor entra por `?`;
 *  3. `%` e `_` digitados na busca são escapados: busca é o texto que a pessoa
 *     escreveu, não um padrão que ela montou.
 *
 * A leitura **por empresa** é outra função (`inventarioDaEmpresa`), e essa sim
 * recorta por `organization_id`, resolvido por `escopoDeDados` — é a que a
 * ficha do cliente usa. A infraestrutura contratada na Central (tarefa 6.4) é
 * leitura de outra área, com porteiro próprio de `CENTRAL`: ela não passa por
 * este portão.
 *
 * ---------------------------------------------------------------------------
 * Nada de telemetria inventada
 * ---------------------------------------------------------------------------
 * Os quatro status de serviço saem do banco como estão, e `SEM_DADO` é o padrão
 * de todos. Esta função não calcula, não estima e não preenche nenhum deles: a
 * seção 5.6 só admite consumo "quando houver telemetria confiável", e não há
 * integração de monitoramento nesta fase. A tela escreve "sem dado" com essas
 * palavras.
 *
 * ---------------------------------------------------------------------------
 * Toda linha é copiada para objeto novo
 * ---------------------------------------------------------------------------
 * `node:sqlite` devolve linha com protótipo `null`, e o React recusa o objeto
 * na fronteira servidor/cliente (defeito D-111, que já derrubou uma rota com
 * 500). Nada sai daqui sem ter sido copiado campo a campo, já em camelCase.
 */
import type { Banco } from '../db/driver.ts';
import { exigirEscopo, exigirPermissao } from '../auth/rbac.ts';
import type { ChavePermissao } from '../auth/permissoes.ts';
import { escopoDeDados, type Contexto } from '../tenant/contexto.ts';
import { apenasDigitos, formatarCnpj } from '../dominio/documentos-br.ts';
import {
  ROTULO_RESPONSABILIDADE,
  ROTULO_STATUS_AMBIENTE,
  ROTULO_TIPO_AMBIENTE,
  STATUS_AMBIENTE,
  eResponsabilidadeFinanceira,
  eStatusAmbiente,
  eStatusServico,
  eTipoAmbiente,
  type ResponsabilidadeFinanceira,
  type StatusAmbiente,
  type StatusServico,
  type TipoAmbiente,
} from './inventario-tipos.ts';

/** Quem lê o inventário no Painel, e quem o edita. */
export const PERMISSAO_LEITURA: ChavePermissao = 'infra.ler';
export const PERMISSAO_EDICAO: ChavePermissao = 'infra.editar';

/** Rota da tela. */
export const ROTA_INVENTARIO = '/admin/infraestrutura';

/**
 * O portão do inventário: equipe da Flex com `infra.ler`.
 *
 * Guarda própria, e não herdada de quem chama (D-250). `infra.ler` é permissão
 * de área `AMBAS`, então o escopo é conferido **antes** dela: sem isso, um
 * usuário de empresa com `infra.ler` leria o inventário de toda a carteira.
 */
export function exigirAcessoDeInfraestrutura(ctx: Contexto): void {
  exigirEscopo(ctx, 'FLEX');
  exigirPermissao(ctx, PERMISSAO_LEITURA);
}

// ---------------------------------------------------------------------------
// Filtro, ordenação e URL
// ---------------------------------------------------------------------------

export const CHAVES_ORDENACAO_INVENTARIO = ['empresa', 'ambiente', 'estado', 'atualizacao'] as const;

export type ChaveOrdenacaoInventario = (typeof CHAVES_ORDENACAO_INVENTARIO)[number];

export type Direcao = 'asc' | 'desc';

const ORDENACOES: Record<ChaveOrdenacaoInventario, { sql: string; rotulo: string }> = {
  empresa: { sql: 'o.razao_social COLLATE NOCASE', rotulo: 'Empresa' },
  ambiente: { sql: 'e.nome COLLATE NOCASE', rotulo: 'Ambiente' },
  // A ordem do estado é a do ciclo de vida, e não a alfabética: o que a equipe
  // quer no topo é o que está fora do ar, não o que começa com A.
  estado: {
    sql: `CASE e.status
            WHEN 'INDISPONIVEL' THEN 0
            WHEN 'EM_MANUTENCAO' THEN 1
            WHEN 'PROVISIONANDO' THEN 2
            WHEN 'ATIVO' THEN 3
            ELSE 4 END`,
    rotulo: 'Estado',
  },
  atualizacao: { sql: 'e.atualizado_sistema_em', rotulo: 'Atualização' },
};

const DIRECAO_PADRAO: Record<ChaveOrdenacaoInventario, Direcao> = {
  empresa: 'asc',
  ambiente: 'asc',
  estado: 'asc',
  atualizacao: 'desc',
};

export const ORDENACAO_PADRAO: ChaveOrdenacaoInventario = 'estado';

export const POR_PAGINA_PADRAO = 25;
const POR_PAGINA_MAXIMO = 100;

export function rotuloDaOrdenacaoInventario(chave: ChaveOrdenacaoInventario): string {
  return ORDENACOES[chave].rotulo;
}

export type FiltroInventario = {
  /** `null` = todos os estados. */
  estado: StatusAmbiente | null;
  /** `null` = todos os tipos. */
  tipo: TipoAmbiente | null;
  busca: string;
  ordenarPor: ChaveOrdenacaoInventario;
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

/**
 * Lê a URL e devolve filtro válido. Valor desconhecido cai no padrão em
 * silêncio, como na carteira: `?estado=INVENTADO` é link velho ou URL mexida à
 * mão, não erro para mostrar na tela.
 */
export function filtroDoInventario(params: Record<string, ValorParametro> = {}): FiltroInventario {
  const estadoBruto = primeiro(params.estado);
  const tipoBruto = primeiro(params.tipo);
  const ordenarBruto = primeiro(params.ordenar);
  const ordenarPor = CHAVES_ORDENACAO_INVENTARIO.includes(
    ordenarBruto as ChaveOrdenacaoInventario,
  )
    ? (ordenarBruto as ChaveOrdenacaoInventario)
    : ORDENACAO_PADRAO;
  const direcaoBruta = primeiro(params.direcao);

  return {
    estado: eStatusAmbiente(estadoBruto) ? estadoBruto : null,
    tipo: eTipoAmbiente(tipoBruto) ? tipoBruto : null,
    busca: primeiro(params.busca).trim().slice(0, 120),
    ordenarPor,
    direcao:
      direcaoBruta === 'asc' || direcaoBruta === 'desc' ? direcaoBruta : DIRECAO_PADRAO[ordenarPor],
    pagina: inteiro(params.pagina, 1, 1, 100000),
    porPagina: inteiro(params.porPagina, POR_PAGINA_PADRAO, 10, POR_PAGINA_MAXIMO),
  };
}

/** O filtro de volta para a URL, só com o que difere do padrão. */
export function urlDoInventario(
  filtro: FiltroInventario,
  caminho: string = ROTA_INVENTARIO,
): string {
  const p = new URLSearchParams();
  if (filtro.estado) p.set('estado', filtro.estado);
  if (filtro.tipo) p.set('tipo', filtro.tipo);
  if (filtro.busca) p.set('busca', filtro.busca);
  if (filtro.ordenarPor !== ORDENACAO_PADRAO) p.set('ordenar', filtro.ordenarPor);
  if (filtro.direcao !== DIRECAO_PADRAO[filtro.ordenarPor]) p.set('direcao', filtro.direcao);
  if (filtro.pagina > 1) p.set('pagina', String(filtro.pagina));
  if (filtro.porPagina !== POR_PAGINA_PADRAO) p.set('porPagina', String(filtro.porPagina));
  const consulta = p.toString();
  return consulta ? `${caminho}?${consulta}` : caminho;
}

export function inventarioSemRecorte(filtro: FiltroInventario): boolean {
  return filtro.estado === null && filtro.tipo === null && filtro.busca === '';
}

// ---------------------------------------------------------------------------
// O que a tela recebe
// ---------------------------------------------------------------------------

export type LinhaInventario = {
  id: string;
  organizationId: string;
  razaoSocial: string;
  nomeFantasia: string | null;
  cnpjFormatado: string | null;
  nome: string;
  tipo: TipoAmbiente;
  rotuloTipo: string;
  status: StatusAmbiente;
  rotuloStatus: string;
  provedor: string | null;
  regiao: string | null;
  instanciaIdentificador: string | null;
  dominio: string | null;
  ip: string | null;
  responsavelNome: string | null;
  versaoSistema: string | null;
  atualizadoSistemaEm: string | null;
  janelaManutencao: string | null;
  statusAplicacao: StatusServico;
  statusBanco: StatusServico;
  statusBackup: StatusServico;
  statusMonitoramento: StatusServico;
  responsabilidadeFinanceira: ResponsabilidadeFinanceira;
  rotuloResponsabilidade: string;
  /** Recursos contratados do ambiente, para a contagem da linha. */
  recursos: number;
};

export type PaginaDoInventario = {
  linhas: LinhaInventario[];
  total: number;
  pagina: number;
  paginas: number;
  porPagina: number;
  /** Índices humanos do intervalo mostrado: "26–50 de 213". */
  primeiro: number;
  ultimo: number;
  /** Quantos ambientes há em cada estado, com busca e tipo aplicados. */
  porEstado: Array<{ estado: StatusAmbiente; rotulo: string; total: number }>;
  /** Quantas empresas aparecem no recorte atual. */
  empresas: number;
};

const ESCAPE_LIKE = String.raw`ESCAPE '\'`;

function escaparLike(termo: string): string {
  return termo.replace(/[\\%_]/g, (c) => `\\${c}`);
}

/**
 * Condições do filtro.
 *
 * A busca cobre o que a equipe tem na mão quando procura um ambiente: nome da
 * empresa, nome do ambiente, domínio, IP e identificador da instância. O CNPJ
 * entra reduzido a dígitos, porque procurar "11.222.333" numa coluna guardada
 * sem pontuação não acha nada.
 */
function condicoes(
  filtro: FiltroInventario,
  comEstado: boolean,
): { sql: string[]; parametros: (string | number)[] } {
  const sql: string[] = ['e.excluido_em IS NULL', 'o.excluido_em IS NULL'];
  const parametros: (string | number)[] = [];

  if (comEstado && filtro.estado) {
    sql.push('e.status = ?');
    parametros.push(filtro.estado);
  }

  if (filtro.tipo) {
    sql.push('e.tipo = ?');
    parametros.push(filtro.tipo);
  }

  if (filtro.busca !== '') {
    const termo = `%${escaparLike(filtro.busca)}%`;
    const digitos = apenasDigitos(filtro.busca);
    const partes = [
      `o.razao_social LIKE ? ${ESCAPE_LIKE}`,
      `o.nome_fantasia LIKE ? ${ESCAPE_LIKE}`,
      `e.nome LIKE ? ${ESCAPE_LIKE}`,
      `e.dominio LIKE ? ${ESCAPE_LIKE}`,
      `e.ip LIKE ? ${ESCAPE_LIKE}`,
      `e.instancia_identificador LIKE ? ${ESCAPE_LIKE}`,
    ];
    parametros.push(termo, termo, termo, termo, termo, termo);
    // Três dígitos, no mínimo: "Nó 1" tem um dígito, e com um só dígito o
    // `LIKE` no CNPJ casava com quase toda a carteira — a busca por nome
    // devolvia empresa nenhuma relacionada. Achado pela revisão independente.
    if (digitos.length >= 3) {
      partes.push('o.cnpj LIKE ?');
      parametros.push(`%${digitos}%`);
    }
    sql.push(`(${partes.join(' OR ')})`);
  }

  return { sql, parametros };
}

type LinhaBruta = {
  id: string;
  organization_id: string;
  razao_social: string;
  nome_fantasia: string | null;
  cnpj: string | null;
  nome: string;
  tipo: string;
  status: string;
  provedor: string | null;
  regiao: string | null;
  instancia_identificador: string | null;
  dominio: string | null;
  ip: string | null;
  responsavel_nome: string | null;
  versao_sistema: string | null;
  atualizado_sistema_em: string | null;
  janela_manutencao: string | null;
  status_aplicacao: string;
  status_banco: string;
  status_backup: string;
  status_monitoramento: string;
  responsabilidade_financeira: string;
  recursos: number;
};

/** Provedor do ambiente, caindo no da configuração quando o ambiente não diz. */
const SELECT_LINHA = `
  SELECT e.id, e.organization_id, o.razao_social, o.nome_fantasia, o.cnpj,
         e.nome, e.tipo, e.status,
         COALESCE(e.provedor, i.provedor) AS provedor,
         e.regiao, e.instancia_identificador, e.dominio, e.ip,
         COALESCE(e.responsavel_nome, i.responsavel_nome) AS responsavel_nome,
         e.versao_sistema, e.atualizado_sistema_em, e.janela_manutencao,
         e.status_aplicacao, e.status_banco, e.status_backup, e.status_monitoramento,
         i.responsabilidade_financeira,
         (SELECT COUNT(*)
            FROM resources r
           WHERE r.environment_id = e.id
             AND r.organization_id = e.organization_id
             AND r.excluido_em IS NULL) AS recursos
    FROM environments e
    JOIN infrastructures i
      ON i.id = e.infrastructure_id AND i.organization_id = e.organization_id
    JOIN organizations o ON o.id = e.organization_id`;

function converter(l: LinhaBruta): LinhaInventario {
  if (!eTipoAmbiente(l.tipo)) {
    throw new Error(`Tipo de ambiente desconhecido no banco: ${String(l.tipo)}`);
  }
  if (!eStatusAmbiente(l.status)) {
    throw new Error(`Status de ambiente desconhecido no banco: ${String(l.status)}`);
  }
  if (!eResponsabilidadeFinanceira(l.responsabilidade_financeira)) {
    throw new Error(
      `Responsabilidade financeira desconhecida no banco: ${String(l.responsabilidade_financeira)}`,
    );
  }
  const servico = (valor: string, coluna: string): StatusServico => {
    if (!eStatusServico(valor)) {
      throw new Error(`Status de serviço desconhecido em ${coluna}: ${String(valor)}`);
    }
    return valor;
  };

  return {
    id: l.id,
    organizationId: l.organization_id,
    razaoSocial: l.razao_social,
    nomeFantasia: l.nome_fantasia,
    cnpjFormatado: l.cnpj ? formatarCnpj(l.cnpj) : null,
    nome: l.nome,
    tipo: l.tipo,
    rotuloTipo: ROTULO_TIPO_AMBIENTE[l.tipo],
    status: l.status,
    rotuloStatus: ROTULO_STATUS_AMBIENTE[l.status],
    provedor: l.provedor,
    regiao: l.regiao,
    instanciaIdentificador: l.instancia_identificador,
    dominio: l.dominio,
    ip: l.ip,
    responsavelNome: l.responsavel_nome,
    versaoSistema: l.versao_sistema,
    atualizadoSistemaEm: l.atualizado_sistema_em,
    janelaManutencao: l.janela_manutencao,
    statusAplicacao: servico(l.status_aplicacao, 'status_aplicacao'),
    statusBanco: servico(l.status_banco, 'status_banco'),
    statusBackup: servico(l.status_backup, 'status_backup'),
    statusMonitoramento: servico(l.status_monitoramento, 'status_monitoramento'),
    responsabilidadeFinanceira: l.responsabilidade_financeira,
    rotuloResponsabilidade: ROTULO_RESPONSABILIDADE[l.responsabilidade_financeira],
    recursos: Number(l.recursos ?? 0),
  };
}

/**
 * O inventário de ambientes de toda a carteira, paginado.
 *
 * Travessia de organização autorizada pelo porteiro, e por nenhum outro
 * caminho: sem `FLEX` + `infra.ler` esta função não devolve linha nenhuma —
 * levanta erro antes de abrir consulta.
 */
export function inventarioDeAmbientes(
  db: Banco,
  ctx: Contexto,
  filtro: FiltroInventario,
): PaginaDoInventario {
  exigirAcessoDeInfraestrutura(ctx);

  const { sql, parametros } = condicoes(filtro, true);
  const onde = sql.join(' AND ');
  const juncao = `FROM environments e
    JOIN infrastructures i
      ON i.id = e.infrastructure_id AND i.organization_id = e.organization_id
    JOIN organizations o ON o.id = e.organization_id`;

  const total =
    db.one<{ n: number }>(`SELECT COUNT(*) AS n ${juncao} WHERE ${onde}`, parametros)?.n ?? 0;
  const empresas =
    db.one<{ n: number }>(
      `SELECT COUNT(DISTINCT e.organization_id) AS n ${juncao} WHERE ${onde}`,
      parametros,
    )?.n ?? 0;

  const porPagina = filtro.porPagina;
  const paginas = Math.max(1, Math.ceil(total / porPagina));
  // Página além do fim volta para a última: a alternativa é lista vazia com
  // "213 ambientes" no cabeçalho, que é tela contradizendo a si mesma.
  const pagina = Math.min(filtro.pagina, paginas);
  const deslocamento = (pagina - 1) * porPagina;

  const ordem = ORDENACOES[filtro.ordenarPor].sql;
  const direcao = filtro.direcao === 'asc' ? 'ASC' : 'DESC';

  const linhas = db.query<LinhaBruta>(
    `${SELECT_LINHA}
      WHERE ${onde}
      ORDER BY ${ordem} ${direcao}, o.razao_social COLLATE NOCASE ASC, e.nome COLLATE NOCASE ASC, e.id ASC
      LIMIT ? OFFSET ?`,
    [...parametros, porPagina, deslocamento],
  );

  // A contagem por estado ignora o filtro de estado e respeita busca e tipo:
  // é o que faz os atalhos de estado continuarem legíveis depois de um deles
  // ser escolhido. Mesmo critério das abas da carteira.
  const semEstado = condicoes(filtro, false);
  const contagens = db.query<{ status: string; n: number }>(
    `SELECT e.status, COUNT(*) AS n ${juncao}
      WHERE ${semEstado.sql.join(' AND ')}
      GROUP BY e.status`,
    semEstado.parametros,
  );
  const mapa = new Map(contagens.map((c) => [c.status, Number(c.n)]));

  return {
    linhas: linhas.map(converter),
    total,
    pagina,
    paginas,
    porPagina,
    primeiro: total === 0 ? 0 : deslocamento + 1,
    ultimo: Math.min(deslocamento + porPagina, total),
    porEstado: STATUS_AMBIENTE.map((estado) => ({
      estado,
      rotulo: ROTULO_STATUS_AMBIENTE[estado],
      total: mapa.get(estado) ?? 0,
    })),
    empresas: Number(empresas),
  };
}

/**
 * O inventário de **uma** empresa.
 *
 * Separada da lista cruzada de propósito: aqui a empresa é explícita e entra no
 * `WHERE` em todas as três tabelas da junção (D-252), o que faz desta a função
 * que a ficha do cliente e o Painel podem chamar sem risco de devolver ambiente
 * de outra. O portão é o mesmo, e é próprio.
 *
 * A empresa consultada **não** é o argumento cru: ela passa por `escopoDeDados`,
 * que é o único ponto do código autorizado a responder de quem são os dados da
 * requisição. Hoje o portão `FLEX` já barraria sessão de cliente, mas o recorte
 * vir do contexto é o padrão do projeto e é o que sobrevive à mudança de
 * portão — a leitura da Central (tarefa 6.4) terá porteiro próprio e poderá
 * reaproveitar esta consulta sem reabrir a travessia.
 */
export function inventarioDaEmpresa(
  db: Banco,
  ctx: Contexto,
  organizacaoSolicitada: string,
): LinhaInventario[] {
  exigirAcessoDeInfraestrutura(ctx);
  const organizationId = escopoDeDados(ctx, organizacaoSolicitada);

  const linhas = db.query<LinhaBruta>(
    `${SELECT_LINHA}
      WHERE e.organization_id = ?
        AND i.organization_id = ?
        AND o.id = ?
        AND e.excluido_em IS NULL
        AND o.excluido_em IS NULL
      ORDER BY e.tipo ASC, e.nome COLLATE NOCASE ASC`,
    [organizationId, organizationId, organizationId],
  );

  return linhas.map(converter);
}
