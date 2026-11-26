/**
 * A carteira: lista das empresas que já são clientes (seção 6.3; tarefa 3.9).
 *
 * ---------------------------------------------------------------------------
 * Quem entra nesta lista
 * ---------------------------------------------------------------------------
 * Empresa **promovida** (`cliente_desde IS NOT NULL`). Empresa que só
 * preencheu o cadastro é interessado e vive na fila de `/admin/interessados`:
 * misturar as duas faria a carteira contar como cliente quem nunca fechou
 * nada, e "quantos clientes temos" é número que vai para o painel executivo da
 * fase 7.
 *
 * A consequência é que a carteira pode ficar vazia com o banco cheio de
 * cadastros — e esse estado vazio é verdadeiro, não um defeito. A tela diz
 * isso com palavras e aponta a fila.
 *
 * ---------------------------------------------------------------------------
 * Mesmas três garantias da fila de interessados
 * ---------------------------------------------------------------------------
 *  1. travessia de organização só pelo porteiro do backoffice
 *     (`exigirAcessoDeClientes`: escopo `FLEX` + `cliente.ler`);
 *  2. nenhuma entrada da requisição chega ao SQL por concatenação — coluna de
 *     ordenação e direção vêm de mapas fechados, e todo valor entra por `?`;
 *  3. `%` e `_` digitados na busca são escapados, porque busca é o texto que a
 *     pessoa escreveu, não um padrão que ela montou.
 */
import type { Banco } from '../db/driver.ts';
import type { Contexto } from '../tenant/contexto.ts';
import { apenasDigitos, formatarCnpj } from '../dominio/documentos-br.ts';
import {
  STATUS_CLIENTE,
  eStatusCliente,
  rotuloInternoCliente,
  type StatusCliente,
} from '../dominio/cliente-status.ts';
import { exigirAcessoDeClientes } from './ficha-cliente.ts';

/**
 * Colunas por que a carteira pode ser ordenada.
 *
 * Mapa fechado de propósito, igual ao de `interessados.ts`: a chave vem da URL
 * e a expressão SQL é nossa. `ORDER BY` montado com texto da requisição aceita
 * subconsulta no SQLite — ou seja, leitura capaz de atravessar o que este
 * módulo controla.
 */
const ORDENACOES = {
  empresa: { sql: 'o.razao_social COLLATE NOCASE', rotulo: 'Empresa' },
  desde: { sql: 'o.cliente_desde', rotulo: 'Cliente desde' },
  movimento: { sql: 'o.status_em', rotulo: 'Última mudança' },
  estado: { sql: 'o.status', rotulo: 'Estado' },
} as const;

export type ChaveOrdenacaoCarteira = keyof typeof ORDENACOES;
export const CHAVES_ORDENACAO_CARTEIRA = Object.keys(ORDENACOES) as ChaveOrdenacaoCarteira[];

export function rotuloDaOrdenacaoCarteira(chave: ChaveOrdenacaoCarteira): string {
  return ORDENACOES[chave].rotulo;
}

export type Direcao = 'asc' | 'desc';

const DIRECAO_PADRAO: Record<ChaveOrdenacaoCarteira, Direcao> = {
  empresa: 'asc',
  desde: 'desc',
  movimento: 'desc',
  estado: 'asc',
};

export const POR_PAGINA_PADRAO = 25;
const POR_PAGINA_MAXIMO = 100;

export const ORDENACAO_PADRAO: ChaveOrdenacaoCarteira = 'empresa';

export type FiltroCarteira = {
  /** `null` = todos os estados. */
  estado: StatusCliente | null;
  busca: string;
  ordenarPor: ChaveOrdenacaoCarteira;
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
 * Lê a URL e devolve filtro válido.
 *
 * Valor desconhecido cai no padrão **em silêncio**, pelo mesmo motivo de
 * `filtroDaUrl` em `interessados.ts`: `?estado=INVENTADO` não é erro do
 * usuário para mostrar na tela, é link velho ou URL mexida à mão.
 */
export function filtroDaCarteira(params: Record<string, ValorParametro> = {}): FiltroCarteira {
  const estadoBruto = primeiro(params.estado);
  const ordenarBruto = primeiro(params.ordenar);
  const ordenarPor = CHAVES_ORDENACAO_CARTEIRA.includes(ordenarBruto as ChaveOrdenacaoCarteira)
    ? (ordenarBruto as ChaveOrdenacaoCarteira)
    : ORDENACAO_PADRAO;
  const direcaoBruta = primeiro(params.direcao);

  return {
    estado: eStatusCliente(estadoBruto) ? estadoBruto : null,
    // 120 caracteres é mais do que qualquer razão social precisa, e corta a
    // busca absurda antes de ela virar `LIKE` de 10 mil caracteres.
    busca: primeiro(params.busca).trim().slice(0, 120),
    ordenarPor,
    direcao:
      direcaoBruta === 'asc' || direcaoBruta === 'desc'
        ? direcaoBruta
        : DIRECAO_PADRAO[ordenarPor],
    pagina: inteiro(params.pagina, 1, 1, 100000),
    porPagina: inteiro(params.porPagina, POR_PAGINA_PADRAO, 10, POR_PAGINA_MAXIMO),
  };
}

/** O filtro de volta para a URL, só com o que difere do padrão. */
export function urlDaCarteira(filtro: FiltroCarteira, caminho = '/admin/clientes'): string {
  const p = new URLSearchParams();
  if (filtro.estado) p.set('estado', filtro.estado);
  if (filtro.busca) p.set('busca', filtro.busca);
  if (filtro.ordenarPor !== ORDENACAO_PADRAO) p.set('ordenar', filtro.ordenarPor);
  if (filtro.direcao !== DIRECAO_PADRAO[filtro.ordenarPor]) p.set('direcao', filtro.direcao);
  if (filtro.pagina > 1) p.set('pagina', String(filtro.pagina));
  if (filtro.porPagina !== POR_PAGINA_PADRAO) p.set('porPagina', String(filtro.porPagina));
  const consulta = p.toString();
  return consulta ? `${caminho}?${consulta}` : caminho;
}

export function carteiraSemRecorte(filtro: FiltroCarteira): boolean {
  return filtro.estado === null && filtro.busca === '';
}

export type LinhaCarteira = {
  id: string;
  razaoSocial: string;
  nomeFantasia: string | null;
  cnpj: string | null;
  cnpjFormatado: string | null;
  cidade: string | null;
  uf: string | null;
  status: StatusCliente;
  rotuloStatus: string;
  statusEm: string | null;
  clienteDesde: string | null;
  usuariosAtivos: number;
  cadastroDeOrigemId: string | null;
};

export type PaginaDaCarteira = {
  linhas: LinhaCarteira[];
  total: number;
  pagina: number;
  paginas: number;
  porPagina: number;
  /** Índices humanos do intervalo mostrado: "26–50 de 213". */
  primeiro: number;
  ultimo: number;
  /** Quantas empresas há em cada estado, com o filtro de busca aplicado. */
  porEstado: Array<{ estado: StatusCliente; rotulo: string; total: number }>;
};

const ESCAPE_LIKE = String.raw`ESCAPE '\'`;

function escaparLike(termo: string): string {
  return termo.replace(/[\\%_]/g, (c) => `\\${c}`);
}

/**
 * Condições do filtro. A busca entende nome da empresa e CNPJ digitado como
 * der — o termo é reduzido a dígitos antes de encostar na coluna de CNPJ,
 * porque procurar "11.222.333" num CNPJ guardado sem pontuação não acha nada.
 */
function condicoes(
  filtro: FiltroCarteira,
  comEstado: boolean,
): { sql: string[]; parametros: (string | number)[] } {
  const sql: string[] = ['o.excluido_em IS NULL', 'o.cliente_desde IS NOT NULL'];
  const parametros: (string | number)[] = [];

  if (comEstado && filtro.estado) {
    sql.push('o.status = ?');
    parametros.push(filtro.estado);
  }

  if (filtro.busca !== '') {
    const termo = `%${escaparLike(filtro.busca)}%`;
    const digitos = apenasDigitos(filtro.busca);
    const partes = [
      `o.razao_social LIKE ? ${ESCAPE_LIKE}`,
      `o.nome_fantasia LIKE ? ${ESCAPE_LIKE}`,
    ];
    parametros.push(termo, termo);
    if (digitos !== '') {
      partes.push('o.cnpj LIKE ?');
      parametros.push(`%${digitos}%`);
    }
    sql.push(`(${partes.join(' OR ')})`);
  }

  return { sql, parametros };
}

type LinhaBruta = {
  id: string;
  razao_social: string;
  nome_fantasia: string | null;
  cnpj: string | null;
  cidade: string | null;
  uf: string | null;
  status: string;
  status_em: string | null;
  cliente_desde: string | null;
  lead_origem_id: string | null;
  usuarios_ativos: number;
};

export function carteiraDeClientes(
  db: Banco,
  ctx: Contexto,
  filtro: FiltroCarteira,
): PaginaDaCarteira {
  exigirAcessoDeClientes(ctx);

  const { sql, parametros } = condicoes(filtro, true);
  const onde = sql.join(' AND ');

  const total =
    db.one<{ n: number }>(`SELECT COUNT(*) AS n FROM organizations o WHERE ${onde}`, parametros)
      ?.n ?? 0;

  const porPagina = filtro.porPagina;
  const paginas = Math.max(1, Math.ceil(total / porPagina));
  // Página além do fim volta para a última: a alternativa é lista vazia com
  // "213 clientes" no cabeçalho, que é tela contradizendo a si mesma.
  const pagina = Math.min(filtro.pagina, paginas);
  const deslocamento = (pagina - 1) * porPagina;

  const ordem = ORDENACOES[filtro.ordenarPor].sql;
  const direcao = filtro.direcao === 'asc' ? 'ASC' : 'DESC';

  const linhas = db.query<LinhaBruta>(
    `SELECT o.id, o.razao_social, o.nome_fantasia, o.cnpj, o.cidade, o.uf,
            o.status, o.status_em, o.cliente_desde, o.lead_origem_id,
            (SELECT COUNT(*)
               FROM memberships m
               JOIN users u ON u.id = m.user_id
              WHERE m.organization_id = o.id
                AND m.revogado_em IS NULL
                AND u.excluido_em IS NULL
                AND u.ativo = 1
                AND u.bloqueado_em IS NULL) AS usuarios_ativos
       FROM organizations o
      WHERE ${onde}
      ORDER BY ${ordem} ${direcao}, o.id ASC
      LIMIT ? OFFSET ?`,
    [...parametros, porPagina, deslocamento],
  );

  // A contagem por estado ignora o filtro de estado e respeita o de busca:
  // é o que faz os atalhos de estado continuarem legíveis depois de um deles
  // ser escolhido. Mesmo critério das abas do funil.
  const semEstado = condicoes(filtro, false);
  const contagens = db.query<{ status: string; n: number }>(
    `SELECT o.status, COUNT(*) AS n
       FROM organizations o
      WHERE ${semEstado.sql.join(' AND ')}
      GROUP BY o.status`,
    semEstado.parametros,
  );
  const mapa = new Map(contagens.map((c) => [c.status, Number(c.n)]));

  return {
    linhas: linhas.map((l) => {
      if (!eStatusCliente(l.status)) {
        throw new Error(`Status de cliente desconhecido no banco: ${String(l.status)}`);
      }
      return {
        id: l.id,
        razaoSocial: l.razao_social,
        nomeFantasia: l.nome_fantasia,
        cnpj: l.cnpj,
        cnpjFormatado: l.cnpj ? formatarCnpj(l.cnpj) : null,
        cidade: l.cidade,
        uf: l.uf,
        status: l.status,
        rotuloStatus: rotuloInternoCliente(l.status),
        statusEm: l.status_em,
        clienteDesde: l.cliente_desde,
        usuariosAtivos: Number(l.usuarios_ativos ?? 0),
        cadastroDeOrigemId: l.lead_origem_id,
      };
    }),
    total,
    pagina,
    paginas,
    porPagina,
    primeiro: total === 0 ? 0 : deslocamento + 1,
    ultimo: total === 0 ? 0 : deslocamento + linhas.length,
    // Estado sem nenhuma empresa aparece com zero, e não desaparece: a
    // ausência é informação ("nenhum cliente suspenso") e um atalho que some
    // faz a tela parecer outra a cada carga.
    porEstado: STATUS_CLIENTE.map((estado) => ({
      estado,
      rotulo: rotuloInternoCliente(estado),
      total: mapa.get(estado) ?? 0,
    })),
  };
}
