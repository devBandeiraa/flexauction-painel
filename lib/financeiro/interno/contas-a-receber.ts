/**
 * Contas a receber, no Painel da Flex (seção 6.5; tarefa 5.10).
 *
 * ---------------------------------------------------------------------------
 * O que esta tela responde
 * ---------------------------------------------------------------------------
 * "Quanto cada cliente deve, de qual competência, e quanto disso já entrou."
 * Por cliente e por competência, como a seção 6.5 pede, distinguindo cobrança
 * **recorrente** (fatura com assinatura) de **avulsa** (fatura sem assinatura)
 * e separando a receita por tipo (mensalidade, implantação, integração,
 * serviço adicional e o resto de `TIPOS_RECEITA`).
 *
 * ---------------------------------------------------------------------------
 * Quem entra na lista, e por que rascunho e cancelada não entram
 * ---------------------------------------------------------------------------
 * Conta a receber é fatura **apresentada e não cancelada**. `RASCUNHO` fica
 * fora porque ainda não foi cobrada de ninguém — somá-la diria que o cliente
 * deve um valor que ele nunca viu. `CANCELADA` fica fora porque deixou de ser
 * devida. As duas continuam no banco; o que elas não fazem é entrar no total de
 * "a receber".
 *
 * `ESTORNADA` entra, com situação própria: ela existiu, entrou e voltou, e
 * sumir com ela faria a receita do mês não fechar com o extrato. O que ela não
 * faz é somar no "em aberto".
 *
 * ---------------------------------------------------------------------------
 * A situação de cobrança é derivada, e derivada num lugar só
 * ---------------------------------------------------------------------------
 * `situacaoDaFatura` é a única função que produz `SituacaoCobranca`. Ela olha
 * `invoices.status`, o quanto os `payments` que abatem somam e a data de
 * vencimento contra hoje — e não só a coluna `status`, porque a fatura só vira
 * `VENCIDA` no banco quando a rotina de vencimento passa (tarefa 5.14, frente
 * A). Até lá, uma fatura `ABERTA` com vencimento na semana passada está
 * vencida de fato, e a tela que dissesse "pendente" estaria mentindo sobre o
 * estado.
 *
 * ---------------------------------------------------------------------------
 * Dinheiro: centavos inteiros, soma em SQL e em inteiro
 * ---------------------------------------------------------------------------
 * Nenhuma soma deste módulo passa por ponto flutuante: todo valor é `INTEGER`
 * no banco e inteiro aqui, somado por `SUM` ou por `+`. A formatação acontece
 * só na borda, na tela, por `formatarReais`.
 *
 * O quanto já entrou vem da **soma dos pagamentos que abatem**
 * (`STATUS_PAGAMENTO_QUE_ABATE`), e não da coluna `valor_pago_centavos` — é o
 * que a seção 6.5 descreve, e é a soma que a conciliação (tarefa 5.11) vai
 * conferir. A coluna é lida em paralelo e, quando as duas divergem, a linha
 * carrega `divergente: true`: o banco mantém as duas iguais por gatilho, então
 * divergência é defeito de dado, e tela que esconde defeito de dado de dinheiro
 * é pior que tela que o mostra.
 *
 * ---------------------------------------------------------------------------
 * Guarda e recorte
 * ---------------------------------------------------------------------------
 * Toda função exportada confere escopo e permissão por conta própria (D-250).
 * Esta é a tela da Flex, que atende muitas empresas: a leitura é de escopo
 * `FLEX` e, quando o recorte pede um cliente, `organization_id` entra no
 * `WHERE` por `?` (D-252). Sessão de cliente é recusada por escopo antes de
 * qualquer leitura — `financeiro.ler` vale nas duas áreas, e sem a trava de
 * escopo um `CLIENTE_FINANCEIRO` leria a receita de todas as empresas.
 *
 * Na criação da avulsa o recorte é mais estreito ainda: a empresa vem do
 * formulário e passa por `repositorio`, que resolve a organização por
 * `escopoDeDados` e recusa escrita sem empresa explícita.
 */
import { registrarEvento, type Ator, type Origem } from '../../auditoria.ts';
import type { ChavePermissao } from '../../auth/permissoes.ts';
import { exigirEscopo, exigirPermissao } from '../../auth/rbac.ts';
import type { Banco, Parametro } from '../../db/driver.ts';
import { repositorio } from '../../db/repositorio.ts';
import { apenasDigitos, formatarCnpj } from '../../dominio/documentos-br.ts';
import {
  ROTULO_STATUS_FATURA,
  ROTULO_TIPO_RECEITA,
  STATUS_PAGAMENTO_QUE_ABATE,
  TIPOS_RECEITA,
  eCompetencia,
  eStatusFatura,
  eTipoReceita,
  formatarCompetencia,
  somarItens,
  type StatusFatura,
  type TipoReceita,
} from '../../dominio/financeiro.ts';
import { dataDoDia } from '../../dominio/formato.ts';
import { novoId } from '../../dominio/id.ts';
import type { Contexto } from '../../tenant/contexto.ts';
import {
  ITENS_MAXIMOS_AVULSA,
  LIMITE_DESCRICAO_ITEM_AVULSA,
  QUANTIDADE_INTOCADA,
  QUANTIDADE_MAXIMA_ITEM_AVULSA,
  SITUACOES_COBRANCA,
  SITUACOES_EM_ABERTO,
  VALOR_MAXIMO_ITEM_AVULSA_CENTAVOS,
  eRecorrenciaCobranca,
  eSituacaoCobranca,
  type RecorrenciaCobranca,
  type SituacaoCobranca,
} from './contas-tipos.ts';

export const ENTIDADE_FATURA = 'invoice';

export const PERMISSAO_LEITURA_FINANCEIRA: ChavePermissao = 'financeiro.ler';
export const PERMISSAO_EDICAO_FINANCEIRA: ChavePermissao = 'financeiro.editar';

export const ACAO_CONTAS = {
  avulsaCriada: 'fatura_avulsa.criada',
} as const;

/** Rota da tela. */
export const ROTA_CONTAS_A_RECEBER = '/admin/financeiro';

/**
 * Status de fatura que são conta a receber. Lista explícita, tipada contra
 * `StatusFatura`, para que um status novo no domínio apareça aqui como decisão
 * em vez de desaparecer da tela em silêncio.
 */
export const STATUS_FATURA_NA_CARTEIRA: readonly StatusFatura[] = [
  'ABERTA',
  'EM_PROCESSAMENTO',
  'PAGA',
  'VENCIDA',
  'ESTORNADA',
];

/** Escopo `FLEX` mais `financeiro.ler`: o portão de toda leitura daqui. */
export function exigirLeituraFinanceira(ctx: Contexto): void {
  exigirEscopo(ctx, 'FLEX');
  exigirPermissao(ctx, PERMISSAO_LEITURA_FINANCEIRA);
}

/** Escopo `FLEX` mais `financeiro.editar`: o portão de toda escrita daqui. */
export function exigirEdicaoFinanceira(ctx: Contexto): void {
  exigirEscopo(ctx, 'FLEX');
  exigirPermissao(ctx, PERMISSAO_EDICAO_FINANCEIRA);
}

// ---------------------------------------------------------------------------
// A situação derivada
// ---------------------------------------------------------------------------

export type DadosDaSituacao = {
  status: StatusFatura;
  totalCentavos: number;
  recebidoCentavos: number;
  vencimentoEm: string;
};

/**
 * A situação de cobrança de uma fatura. Única produtora de `SituacaoCobranca`.
 *
 * A ordem das perguntas é a regra, e ela é esta:
 *
 *  1. `ESTORNADA` → `ESTORNADO`. Devolvido é um fim, não um saldo;
 *  2. quitada (o status já é `PAGA`, ou entrou o total) → `RECEBIDO`;
 *  3. entrou algo, mas não tudo → `PARCIAL`. Vem **antes** de vencido de
 *     propósito: quem cobra um saldo parcial trata a linha de outro jeito de
 *     quem cobra uma fatura intocada, e a linha marca o atraso em separado
 *     (`atrasada`) para não perder essa informação;
 *  4. passou do vencimento → `VENCIDO`;
 *  5. o resto → `PENDENTE`.
 */
export function situacaoDaFatura(dados: DadosDaSituacao, hoje: string): SituacaoCobranca {
  if (dados.status === 'ESTORNADA') return 'ESTORNADO';
  if (dados.status === 'PAGA') return 'RECEBIDO';
  if (dados.totalCentavos > 0 && dados.recebidoCentavos >= dados.totalCentavos) return 'RECEBIDO';
  if (dados.recebidoCentavos > 0) return 'PARCIAL';
  if (dados.vencimentoEm < hoje) return 'VENCIDO';
  // A coluna também vale: a rotina de vencimento (tarefa 5.14) já marcou esta
  // fatura, e dizer "pendente" porque a data ainda não virou aqui seria a tela
  // contradizendo o banco por um desvio de relógio ou de fuso.
  if (dados.status === 'VENCIDA') return 'VENCIDO';
  return 'PENDENTE';
}

// ---------------------------------------------------------------------------
// Filtro
// ---------------------------------------------------------------------------

const ORDENACOES = {
  vencimento: { sql: 'i.vencimento_em', rotulo: 'Vencimento' },
  competencia: { sql: 'i.competencia', rotulo: 'Competência' },
  cliente: { sql: 'o.razao_social COLLATE NOCASE', rotulo: 'Cliente' },
  valor: { sql: 'i.valor_total_centavos', rotulo: 'Valor' },
} as const;

export type ChaveOrdenacaoContas = keyof typeof ORDENACOES;
export const CHAVES_ORDENACAO_CONTAS = Object.keys(ORDENACOES) as ChaveOrdenacaoContas[];

export function rotuloDaOrdenacaoContas(chave: ChaveOrdenacaoContas): string {
  return ORDENACOES[chave].rotulo;
}

export type Direcao = 'asc' | 'desc';

const DIRECAO_PADRAO: Record<ChaveOrdenacaoContas, Direcao> = {
  vencimento: 'asc',
  competencia: 'desc',
  cliente: 'asc',
  valor: 'desc',
};

export const ORDENACAO_PADRAO: ChaveOrdenacaoContas = 'vencimento';
export const POR_PAGINA_PADRAO = 50;
const POR_PAGINA_MAXIMO = 200;

export type FiltroContas = {
  /** `null` = todos os clientes. */
  cliente: string | null;
  /** `null` = todas as competências. `AAAA-MM`. */
  competencia: string | null;
  situacao: SituacaoCobranca | null;
  tipoReceita: TipoReceita | null;
  recorrencia: RecorrenciaCobranca | null;
  busca: string;
  ordenarPor: ChaveOrdenacaoContas;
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
 * silêncio, igual à carteira de clientes: `?situacao=INVENTADA` não é erro do
 * usuário para mostrar na tela, é link velho ou URL mexida à mão.
 *
 * O id do cliente é aceito como texto opaco e só é usado como parâmetro `?`;
 * cliente inexistente devolve lista vazia, que é a resposta correta.
 */
export function filtroDeContas(params: Record<string, ValorParametro> = {}): FiltroContas {
  const clienteBruto = primeiro(params.cliente).trim();
  const competenciaBruta = primeiro(params.competencia).trim();
  const situacaoBruta = primeiro(params.situacao).trim();
  const tipoBruto = primeiro(params.tipo).trim();
  const recorrenciaBruta = primeiro(params.recorrencia).trim();
  const ordenarBruto = primeiro(params.ordenar).trim();
  const ordenarPor = CHAVES_ORDENACAO_CONTAS.includes(ordenarBruto as ChaveOrdenacaoContas)
    ? (ordenarBruto as ChaveOrdenacaoContas)
    : ORDENACAO_PADRAO;
  const direcaoBruta = primeiro(params.direcao).trim();

  return {
    // 64 caracteres cobre o id opaco (`org_` + 32 hex) com folga e corta antes
    // de o valor chegar ao banco como texto quilométrico.
    cliente: /^[A-Za-z0-9_-]{1,64}$/.test(clienteBruto) ? clienteBruto : null,
    competencia: eCompetencia(competenciaBruta) ? competenciaBruta : null,
    situacao: eSituacaoCobranca(situacaoBruta) ? situacaoBruta : null,
    tipoReceita: eTipoReceita(tipoBruto) ? tipoBruto : null,
    recorrencia: eRecorrenciaCobranca(recorrenciaBruta) ? recorrenciaBruta : null,
    busca: primeiro(params.busca).trim().slice(0, 120),
    ordenarPor,
    direcao:
      direcaoBruta === 'asc' || direcaoBruta === 'desc' ? direcaoBruta : DIRECAO_PADRAO[ordenarPor],
    pagina: inteiro(params.pagina, 1, 1, 100000),
    porPagina: inteiro(params.porPagina, POR_PAGINA_PADRAO, 10, POR_PAGINA_MAXIMO),
  };
}

/** O filtro de volta para a URL, só com o que difere do padrão. */
export function urlDeContas(filtro: FiltroContas, caminho = ROTA_CONTAS_A_RECEBER): string {
  const p = new URLSearchParams();
  if (filtro.cliente) p.set('cliente', filtro.cliente);
  if (filtro.competencia) p.set('competencia', filtro.competencia);
  if (filtro.situacao) p.set('situacao', filtro.situacao);
  if (filtro.tipoReceita) p.set('tipo', filtro.tipoReceita);
  if (filtro.recorrencia) p.set('recorrencia', filtro.recorrencia);
  if (filtro.busca) p.set('busca', filtro.busca);
  if (filtro.ordenarPor !== ORDENACAO_PADRAO) p.set('ordenar', filtro.ordenarPor);
  if (filtro.direcao !== DIRECAO_PADRAO[filtro.ordenarPor]) p.set('direcao', filtro.direcao);
  if (filtro.pagina > 1) p.set('pagina', String(filtro.pagina));
  if (filtro.porPagina !== POR_PAGINA_PADRAO) p.set('porPagina', String(filtro.porPagina));
  const consulta = p.toString();
  return consulta ? `${caminho}?${consulta}` : caminho;
}

export function contasSemRecorte(filtro: FiltroContas): boolean {
  return (
    filtro.cliente === null &&
    filtro.competencia === null &&
    filtro.situacao === null &&
    filtro.tipoReceita === null &&
    filtro.recorrencia === null &&
    filtro.busca === ''
  );
}

// ---------------------------------------------------------------------------
// Leitura
// ---------------------------------------------------------------------------

export type ReceitaPorTipo = {
  tipo: TipoReceita;
  rotulo: string;
  totalCentavos: number;
};

export type LinhaContas = {
  faturaId: string;
  numero: string;
  organizationId: string;
  cliente: string;
  clienteCnpjFormatado: string | null;
  competencia: string;
  competenciaFormatada: string;
  vencimentoEm: string;
  status: StatusFatura;
  rotuloStatus: string;
  situacao: SituacaoCobranca;
  recorrencia: RecorrenciaCobranca;
  totalCentavos: number;
  recebidoCentavos: number;
  /** Teto em zero: fatura estornada não vira saldo negativo a receber. */
  saldoCentavos: number;
  /** Passou do vencimento e ainda há saldo. */
  atrasada: boolean;
  /** Dias de atraso, só quando atrasada. */
  diasDeAtraso: number;
  /** A soma dos pagamentos não bate com `invoices.valor_pago_centavos`. */
  divergente: boolean;
  receitaPorTipo: ReceitaPorTipo[];
};

export type TotaisContas = {
  faturas: number;
  cobradoCentavos: number;
  recebidoCentavos: number;
  emAbertoCentavos: number;
  vencidoCentavos: number;
};

export type AgrupamentoContas = {
  chave: string;
  rotulo: string;
  faturas: number;
  cobradoCentavos: number;
  recebidoCentavos: number;
  emAbertoCentavos: number;
};

export type PaginaDeContas = {
  linhas: LinhaContas[];
  total: number;
  pagina: number;
  paginas: number;
  porPagina: number;
  primeiro: number;
  ultimo: number;
  /** Totais do **recorte inteiro**, não só da página. */
  totais: TotaisContas;
  /** Subtotal só das linhas desta página, para a soma visível fechar. */
  totaisDaPagina: TotaisContas;
  porCompetencia: AgrupamentoContas[];
  porCliente: AgrupamentoContas[];
  porTipoReceita: ReceitaPorTipo[];
  porSituacao: Array<{ situacao: SituacaoCobranca; faturas: number }>;
  porRecorrencia: Array<{
    recorrencia: RecorrenciaCobranca;
    faturas: number;
    cobradoCentavos: number;
  }>;
  /** Havia alguma fatura apresentada antes de qualquer recorte? */
  carteiraInteiraVazia: boolean;
  /** O recorte bateu no teto e a lista está incompleta. */
  truncada: boolean;
  /** Dia usado para decidir vencimento, em `AAAA-MM-DD`. */
  hoje: string;
};

const ESCAPE_LIKE = String.raw`ESCAPE '\'`;

function escaparLike(termo: string): string {
  return termo.replace(/[\\%_]/g, (c) => `\\${c}`);
}

const MARCADORES_QUE_ABATEM = STATUS_PAGAMENTO_QUE_ABATE.map(() => '?').join(', ');
const MARCADORES_NA_CARTEIRA = STATUS_FATURA_NA_CARTEIRA.map(() => '?').join(', ');

/**
 * O quanto entrou em cada fatura, como subconsulta. `COALESCE` porque fatura
 * sem pagamento nenhum tem de somar zero, e não `NULL` — `NULL` em soma de
 * dinheiro contamina o total inteiro.
 */
const RECEBIDO_SQL = `COALESCE((
  SELECT SUM(p.valor_centavos) FROM payments p
   WHERE p.invoice_id = i.id AND p.organization_id = i.organization_id
     AND p.status IN (${MARCADORES_QUE_ABATEM})), 0)`;

type Condicoes = { sql: string[]; parametros: Parametro[] };

/**
 * Condições do recorte, menos a situação — que é derivada e por isso filtrada
 * em memória, depois de a linha estar montada. Filtrar situação em SQL
 * duplicaria a regra de `situacaoDaFatura` dentro de um `CASE`, e regra de
 * dinheiro escrita duas vezes é regra que vai divergir.
 */
function condicoes(filtro: FiltroContas): Condicoes {
  const sql: string[] = [`i.status IN (${MARCADORES_NA_CARTEIRA})`, 'o.excluido_em IS NULL'];
  const parametros: Parametro[] = [...STATUS_FATURA_NA_CARTEIRA];

  if (filtro.cliente) {
    sql.push('i.organization_id = ?');
    parametros.push(filtro.cliente);
  }
  if (filtro.competencia) {
    sql.push('i.competencia = ?');
    parametros.push(filtro.competencia);
  }
  if (filtro.recorrencia) {
    sql.push(
      filtro.recorrencia === 'RECORRENTE'
        ? 'i.subscription_id IS NOT NULL'
        : 'i.subscription_id IS NULL',
    );
  }
  if (filtro.tipoReceita) {
    // `EXISTS` e não `JOIN`: a fatura entra inteira quando tem **algum** item
    // do tipo pedido. Um `JOIN` multiplicaria a linha por item e dobraria o
    // total cobrado de qualquer fatura com dois itens do mesmo tipo.
    sql.push(
      `EXISTS (SELECT 1 FROM invoice_itens it
                WHERE it.invoice_id = i.id AND it.organization_id = i.organization_id
                  AND it.tipo_receita = ?)`,
    );
    parametros.push(filtro.tipoReceita);
  }
  if (filtro.busca !== '') {
    const termo = `%${escaparLike(filtro.busca)}%`;
    const digitos = apenasDigitos(filtro.busca);
    const partes = [
      `o.razao_social LIKE ? ${ESCAPE_LIKE}`,
      `o.nome_fantasia LIKE ? ${ESCAPE_LIKE}`,
      `i.numero LIKE ? ${ESCAPE_LIKE}`,
    ];
    parametros.push(termo, termo, termo);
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
  numero: string;
  organization_id: string;
  razao_social: string;
  nome_fantasia: string | null;
  cnpj: string | null;
  competencia: string;
  vencimento_em: string;
  status: string;
  subscription_id: string | null;
  valor_total_centavos: number;
  valor_pago_centavos: number;
  recebido_centavos: number;
};

function diasEntre(de: string, ate: string): number {
  const inicio = Date.parse(`${de}T00:00:00.000Z`);
  const fim = Date.parse(`${ate}T00:00:00.000Z`);
  if (!Number.isFinite(inicio) || !Number.isFinite(fim)) return 0;
  return Math.max(0, Math.round((fim - inicio) / 86_400_000));
}

function totaisVazios(): TotaisContas {
  return {
    faturas: 0,
    cobradoCentavos: 0,
    recebidoCentavos: 0,
    emAbertoCentavos: 0,
    vencidoCentavos: 0,
  };
}

function acumular(totais: TotaisContas, linha: LinhaContas): void {
  totais.faturas += 1;
  totais.cobradoCentavos += linha.totalCentavos;
  totais.recebidoCentavos += linha.recebidoCentavos;
  if (SITUACOES_EM_ABERTO.includes(linha.situacao)) {
    totais.emAbertoCentavos += linha.saldoCentavos;
    if (linha.atrasada) totais.vencidoCentavos += linha.saldoCentavos;
  }
}

/**
 * Monta a linha a partir do bruto do banco. Lançar em status desconhecido é
 * deliberado: palavra que o domínio não conhece numa tela de dinheiro é melhor
 * como erro alto do que como linha desenhada por acaso.
 */
function montarLinha(
  bruta: LinhaBruta,
  receitas: Map<string, ReceitaPorTipo[]>,
  hoje: string,
): LinhaContas {
  if (!eStatusFatura(bruta.status)) {
    throw new Error(`Status de fatura desconhecido no banco: ${String(bruta.status)}`);
  }
  const totalCentavos = Number(bruta.valor_total_centavos);
  const recebidoCentavos = Number(bruta.recebido_centavos);
  const situacao = situacaoDaFatura(
    { status: bruta.status, totalCentavos, recebidoCentavos, vencimentoEm: bruta.vencimento_em },
    hoje,
  );
  const atrasada = bruta.vencimento_em < hoje && SITUACOES_EM_ABERTO.includes(situacao);

  return {
    faturaId: bruta.id,
    numero: bruta.numero,
    organizationId: bruta.organization_id,
    cliente: bruta.razao_social,
    clienteCnpjFormatado: bruta.cnpj ? formatarCnpj(bruta.cnpj) : null,
    competencia: bruta.competencia,
    competenciaFormatada: formatarCompetencia(bruta.competencia),
    vencimentoEm: bruta.vencimento_em,
    status: bruta.status,
    rotuloStatus: ROTULO_STATUS_FATURA[bruta.status],
    situacao,
    recorrencia: bruta.subscription_id ? 'RECORRENTE' : 'AVULSA',
    totalCentavos,
    recebidoCentavos,
    saldoCentavos: Math.max(0, totalCentavos - recebidoCentavos),
    atrasada,
    diasDeAtraso: atrasada ? diasEntre(bruta.vencimento_em, hoje) : 0,
    divergente: Number(bruta.valor_pago_centavos) !== recebidoCentavos,
    receitaPorTipo: receitas.get(bruta.id) ?? [],
  };
}

/**
 * Teto de linhas por recorte. Existe porque a situação é derivada em memória;
 * quando ele corta, `truncada` fica verdadeiro e a tela diz que cortou, em vez
 * de apresentar um total parcial como se fosse o total.
 */
export const TETO_LINHAS = 5000;

/**
 * As contas a receber.
 *
 * Uma consulta só traz **todas** as faturas do recorte (até o teto), para que
 * os totais, os agrupamentos e as contagens por situação sejam do recorte
 * inteiro — e para que a situação, que é derivada, possa filtrar. A paginação
 * é fatiamento em memória depois disso: paginar no SQL antes de derivar
 * devolveria "página 1 de 3" sobre um conjunto que ainda ia encolher.
 */
export function contasAReceber(
  db: Banco,
  ctx: Contexto,
  filtro: FiltroContas,
  agora = new Date(),
): PaginaDeContas {
  exigirLeituraFinanceira(ctx);

  const hoje = dataDoDia(agora);
  const { sql, parametros } = condicoes(filtro);
  const onde = sql.join(' AND ');

  const brutas = db.query<LinhaBruta>(
    `SELECT i.id, i.numero, i.organization_id, o.razao_social, o.nome_fantasia, o.cnpj,
            i.competencia, i.vencimento_em, i.status, i.subscription_id,
            i.valor_total_centavos, i.valor_pago_centavos,
            ${RECEBIDO_SQL} AS recebido_centavos
       FROM invoices i
       JOIN organizations o ON o.id = i.organization_id
      WHERE ${onde}
      ORDER BY ${ORDENACOES[filtro.ordenarPor].sql} ${filtro.direcao === 'asc' ? 'ASC' : 'DESC'},
               i.numero ASC
      LIMIT ?`,
    [...STATUS_PAGAMENTO_QUE_ABATE, ...parametros, TETO_LINHAS + 1],
  );

  const truncada = brutas.length > TETO_LINHAS;
  const dentroDoTeto = truncada ? brutas.slice(0, TETO_LINHAS) : brutas;

  const receitas = receitaPorFatura(
    db,
    dentroDoTeto.map((b) => b.id),
  );

  const semFiltroDeSituacao = dentroDoTeto.map((b) => montarLinha(b, receitas, hoje));
  const todas = filtro.situacao
    ? semFiltroDeSituacao.filter((l) => l.situacao === filtro.situacao)
    : semFiltroDeSituacao;

  const totais = totaisVazios();
  for (const linha of todas) acumular(totais, linha);

  const porPagina = filtro.porPagina;
  const paginas = Math.max(1, Math.ceil(todas.length / porPagina));
  // Página além do fim volta para a última: a alternativa é lista vazia com
  // "213 faturas" no cabeçalho, que é tela contradizendo a si mesma.
  const pagina = Math.min(filtro.pagina, paginas);
  const deslocamento = (pagina - 1) * porPagina;
  const linhas = todas.slice(deslocamento, deslocamento + porPagina);

  const totaisDaPagina = totaisVazios();
  for (const linha of linhas) acumular(totaisDaPagina, linha);

  return {
    linhas,
    total: todas.length,
    pagina,
    paginas,
    porPagina,
    primeiro: todas.length === 0 ? 0 : deslocamento + 1,
    ultimo: todas.length === 0 ? 0 : deslocamento + linhas.length,
    totais,
    totaisDaPagina,
    porCompetencia: agrupar(todas, (l) => [l.competencia, l.competenciaFormatada]).sort((a, b) =>
      b.chave.localeCompare(a.chave),
    ),
    porCliente: agrupar(todas, (l) => [l.organizationId, l.cliente]).sort(
      (a, b) => b.cobradoCentavos - a.cobradoCentavos || a.rotulo.localeCompare(b.rotulo, 'pt-BR'),
    ),
    porTipoReceita: somarReceitaPorTipo(todas),
    // A contagem por situação ignora o filtro de situação e respeita o resto,
    // pelo mesmo critério das abas da carteira: o número ao lado da aba é o
    // número que a aba vai mostrar.
    porSituacao: SITUACOES_COBRANCA.map((situacao) => ({
      situacao,
      faturas: semFiltroDeSituacao.filter((l) => l.situacao === situacao).length,
    })),
    porRecorrencia: (['RECORRENTE', 'AVULSA'] as const).map((recorrencia) => {
      const doGrupo = todas.filter((l) => l.recorrencia === recorrencia);
      return {
        recorrencia,
        faturas: doGrupo.length,
        cobradoCentavos: doGrupo.reduce((soma, l) => soma + l.totalCentavos, 0),
      };
    }),
    carteiraInteiraVazia: carteiraVazia(db),
    truncada,
    hoje,
  };
}

/** Há alguma fatura apresentada em alguma empresa? Decide qual vazio mostrar. */
function carteiraVazia(db: Banco): boolean {
  const linha = db.one<{ n: number }>(
    `SELECT COUNT(*) AS n FROM invoices WHERE status IN (${MARCADORES_NA_CARTEIRA})`,
    [...STATUS_FATURA_NA_CARTEIRA],
  );
  return (linha?.n ?? 0) === 0;
}

function agrupar(
  linhas: readonly LinhaContas[],
  chaveDe: (l: LinhaContas) => [string, string],
): AgrupamentoContas[] {
  const mapa = new Map<string, AgrupamentoContas>();
  for (const linha of linhas) {
    const [chave, rotulo] = chaveDe(linha);
    let grupo = mapa.get(chave);
    if (!grupo) {
      grupo = {
        chave,
        rotulo,
        faturas: 0,
        cobradoCentavos: 0,
        recebidoCentavos: 0,
        emAbertoCentavos: 0,
      };
      mapa.set(chave, grupo);
    }
    grupo.faturas += 1;
    grupo.cobradoCentavos += linha.totalCentavos;
    grupo.recebidoCentavos += linha.recebidoCentavos;
    if (SITUACOES_EM_ABERTO.includes(linha.situacao)) {
      grupo.emAbertoCentavos += linha.saldoCentavos;
    }
  }
  return [...mapa.values()];
}

function somarReceitaPorTipo(linhas: readonly LinhaContas[]): ReceitaPorTipo[] {
  const mapa = new Map<TipoReceita, number>();
  for (const linha of linhas) {
    for (const receita of linha.receitaPorTipo) {
      mapa.set(receita.tipo, (mapa.get(receita.tipo) ?? 0) + receita.totalCentavos);
    }
  }
  // Tipo sem receita no recorte não aparece: a lista é a composição do que
  // existe, e sete linhas de zero esconderiam as duas que têm valor.
  return TIPOS_RECEITA.filter((tipo) => (mapa.get(tipo) ?? 0) !== 0).map((tipo) => ({
    tipo,
    rotulo: ROTULO_TIPO_RECEITA[tipo],
    totalCentavos: mapa.get(tipo) ?? 0,
  }));
}

/**
 * A receita de cada fatura, quebrada por tipo.
 *
 * Consulta separada e em lotes, em vez de `JOIN` na principal: com `JOIN`, uma
 * fatura de três itens viraria três linhas e todo total cobrado seria contado
 * três vezes. O lote de 400 ids existe porque o SQLite tem teto de parâmetros
 * por consulta (999 por padrão).
 *
 * O filtro por tipo **não** recorta esta soma: a tela mostra a composição
 * inteira da fatura que o filtro trouxe. Esconder os outros itens faria o
 * "Receita por tipo" não fechar com o total cobrado logo acima dele.
 */
function receitaPorFatura(db: Banco, ids: readonly string[]): Map<string, ReceitaPorTipo[]> {
  const mapa = new Map<string, ReceitaPorTipo[]>();
  const LOTE = 400;

  for (let i = 0; i < ids.length; i += LOTE) {
    const lote = ids.slice(i, i + LOTE);
    if (lote.length === 0) break;
    const linhas = db.query<{ invoice_id: string; tipo_receita: string; total: number }>(
      `SELECT it.invoice_id, it.tipo_receita,
              SUM(it.quantidade * it.valor_unitario_centavos) AS total
         FROM invoice_itens it
         -- A empresa entra no laço, e não só o id da fatura: item e fatura são
         -- da mesma organização, e dizê-lo aqui mantém a letra de D-252 —
         -- nenhuma soma de dinheiro sai sem o recorte por empresa escrito.
         JOIN invoices i
           ON i.id = it.invoice_id AND i.organization_id = it.organization_id
        WHERE it.invoice_id IN (${lote.map(() => '?').join(', ')})
        GROUP BY it.invoice_id, it.tipo_receita`,
      [...lote],
    );
    for (const linha of linhas) {
      if (!eTipoReceita(linha.tipo_receita)) {
        throw new Error(`Tipo de receita desconhecido no banco: ${String(linha.tipo_receita)}`);
      }
      const lista = mapa.get(linha.invoice_id) ?? [];
      lista.push({
        tipo: linha.tipo_receita,
        rotulo: ROTULO_TIPO_RECEITA[linha.tipo_receita],
        totalCentavos: Number(linha.total),
      });
      mapa.set(linha.invoice_id, lista);
    }
  }
  return mapa;
}

// ---------------------------------------------------------------------------
// Opções dos filtros
// ---------------------------------------------------------------------------

export type OpcoesDeFiltro = {
  clientes: Array<{ id: string; rotulo: string }>;
  competencias: Array<{ valor: string; rotulo: string }>;
};

/**
 * O que oferecer nos seletores: só cliente e competência que **têm** fatura.
 * Seletor com 300 clientes dos quais 12 têm fatura é seletor que faz a pessoa
 * procurar o vazio.
 */
export function opcoesDosFiltros(db: Banco, ctx: Contexto): OpcoesDeFiltro {
  exigirLeituraFinanceira(ctx);

  const clientes = db.query<{ id: string; razao_social: string }>(
    `SELECT DISTINCT o.id, o.razao_social
       FROM invoices i JOIN organizations o ON o.id = i.organization_id
      WHERE i.status IN (${MARCADORES_NA_CARTEIRA}) AND o.excluido_em IS NULL
      ORDER BY o.razao_social COLLATE NOCASE ASC`,
    [...STATUS_FATURA_NA_CARTEIRA],
  );

  const competencias = db.query<{ competencia: string }>(
    `SELECT DISTINCT competencia FROM invoices
      WHERE status IN (${MARCADORES_NA_CARTEIRA})
      ORDER BY competencia DESC`,
    [...STATUS_FATURA_NA_CARTEIRA],
  );

  return {
    clientes: clientes.map((c) => ({ id: c.id, rotulo: c.razao_social })),
    competencias: competencias.map((c) => ({
      valor: c.competencia,
      rotulo: formatarCompetencia(c.competencia),
    })),
  };
}

/**
 * Empresas que podem receber uma cobrança avulsa: as que já são **clientes**
 * (`cliente_desde` preenchido).
 *
 * Interessado não entra, e isso não é conveniência de tela: "cadastro não é
 * contratação" é regra da seção 2, e emitir fatura para quem nunca fechou nada
 * é exatamente a contratação presumida que a regra proíbe.
 */
export function clientesFaturaveis(
  db: Banco,
  ctx: Contexto,
): Array<{ id: string; rotulo: string; cnpjFormatado: string | null }> {
  exigirLeituraFinanceira(ctx);
  const linhas = db.query<{ id: string; razao_social: string; cnpj: string | null }>(
    `SELECT id, razao_social, cnpj FROM organizations
      WHERE excluido_em IS NULL AND cliente_desde IS NOT NULL
      ORDER BY razao_social COLLATE NOCASE ASC`,
  );
  return linhas.map((l) => ({
    id: l.id,
    rotulo: l.razao_social,
    cnpjFormatado: l.cnpj ? formatarCnpj(l.cnpj) : null,
  }));
}

// ---------------------------------------------------------------------------
// Cobrança avulsa
// ---------------------------------------------------------------------------

export type ItemAvulsa = {
  descricao: string;
  tipoReceita: string;
  quantidade: string;
  /** Já em centavos, como `reaisParaCentavos` devolve. */
  valorCentavos: number | null | 'invalido';
};

export type EntradaAvulsa = {
  organizacao: string;
  competencia: string;
  vencimento: string;
  itens: ItemAvulsa[];
};

export type MotivoRecusaAvulsa = 'campos' | 'sem_empresa' | 'sem_itens';

export type ResultadoAvulsa =
  | { ok: true; faturaId: string; numero: string; totalCentavos: number }
  | { ok: false; motivo: MotivoRecusaAvulsa; campos?: Record<string, string> };

export const MENSAGEM_RECUSA_AVULSA: Record<MotivoRecusaAvulsa, string> = {
  campos: 'Confira os campos marcados e envie de novo.',
  sem_empresa:
    'Essa empresa não está na carteira de clientes. Só cliente promovido recebe cobrança: ' +
    'cadastro enviado não é contratação.',
  sem_itens: 'Uma cobrança precisa de ao menos um item com descrição, tipo e valor.',
};

const PREFIXO_NUMERO_AVULSA = 'AV';

/**
 * Próximo número de fatura avulsa, no formato `AV-AAAA-000001`.
 *
 * `AV` separa a numeração da avulsa (desta frente) da recorrente (da frente A):
 * duas rotinas escrevendo na mesma sequência brigariam pelo mesmo número, e
 * `invoices.numero` é `UNIQUE`. O ano entra para a sequência não crescer para
 * sempre, e a contagem sai de `MAX` dentro da transação — se duas transações
 * reservarem o mesmo número, a chave única recusa a segunda e a transação
 * inteira volta, sem fatura meia-feita.
 */
function proximoNumeroAvulsa(db: Banco, ano: string): string {
  const linha = db.one<{ numero: string }>(
    `SELECT numero FROM invoices
      WHERE numero LIKE ? ESCAPE '\\'
      ORDER BY numero DESC LIMIT 1`,
    [`${PREFIXO_NUMERO_AVULSA}-${ano}-%`],
  );
  const atual = linha ? Number(linha.numero.slice(-6)) : 0;
  const proximo = (Number.isFinite(atual) ? atual : 0) + 1;
  return `${PREFIXO_NUMERO_AVULSA}-${ano}-${String(proximo).padStart(6, '0')}`;
}

function eDataCivil(valor: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(valor)) return false;
  const data = new Date(`${valor}T00:00:00.000Z`);
  return !Number.isNaN(data.getTime()) && data.toISOString().slice(0, 10) === valor;
}

type ItemValidado = {
  descricao: string;
  tipoReceita: TipoReceita;
  quantidade: number;
  valorUnitarioCentavos: number;
};

/**
 * Valida a entrada e devolve os itens em centavos inteiros.
 *
 * Toda recusa nomeia o campo, porque a tela marca o campo. Mensagem geral
 * ("dados inválidos") num formulário de dez campos faz a pessoa reler os dez.
 */
function validarAvulsa(
  entrada: EntradaAvulsa,
  hoje: string,
): { ok: true; itens: ItemValidado[] } | { ok: false; campos: Record<string, string> } {
  const campos: Record<string, string> = {};

  if (entrada.organizacao.trim() === '') {
    campos.organizacao = 'Escolha o cliente que vai receber a cobrança.';
  }
  if (!eCompetencia(entrada.competencia)) {
    campos.competencia = 'Informe a competência no formato AAAA-MM (por exemplo, 2026-11).';
  }
  if (!eDataCivil(entrada.vencimento)) {
    campos.vencimento = 'Informe o vencimento como uma data válida.';
  } else if (entrada.vencimento < hoje) {
    // Vencimento no passado é recusado porque fatura que nasce vencida é
    // cobrança que a Central mostra em atraso no instante em que aparece, sem
    // o cliente ter tido um dia para pagar.
    campos.vencimento = 'O vencimento não pode ser anterior a hoje.';
  }

  // Linha intocada é descartada em silêncio: o formulário nasce com uma linha
  // em branco, e "Acrescentar item" cria outra, e cobrar o preenchimento de
  // uma linha que ninguém tocou seria recusar o caso comum. A primeira linha
  // nunca é descartada, porque cobrança sem nenhum item não existe.
  //
  // A quantidade não entra no teste de "intocada" quando ainda é o padrão: o
  // formulário sempre a manda preenchida com `1` (`linhaVazia` no componente,
  // e o `|| '1'` de `entradaDaAvulsa`), então exigir que ela esteja vazia
  // nunca descartaria linha nenhuma. Quantidade **digitada**, diferente do
  // padrão, é toque: a linha fica e é validada.
  //
  // O índice preservado é o do formulário, e não a posição depois do filtro:
  // a tela pinta o erro em `item_*_<indice>` do `<form>`
  // (`FinanceiroCobrancaAvulsa.tsx`), e reindexar apontaria o erro para a
  // linha de cima.
  const preenchidos = entrada.itens
    .map((item, indice) => ({ item, indice }))
    .filter(
      ({ item, indice }) =>
        indice === 0 ||
        item.descricao.trim() !== '' ||
        item.tipoReceita.trim() !== '' ||
        item.valorCentavos !== null ||
        !QUANTIDADE_INTOCADA.has(item.quantidade.trim()),
    );

  if (preenchidos.length > ITENS_MAXIMOS_AVULSA) {
    campos.itens = `Uma cobrança aceita no máximo ${ITENS_MAXIMOS_AVULSA} itens.`;
  }

  const candidatos = preenchidos.slice(0, ITENS_MAXIMOS_AVULSA);

  candidatos.forEach(({ item, indice }) => {
    const descricaoItem = item.descricao.trim();
    if (descricaoItem === '') {
      campos[`item_descricao_${indice}`] = 'Diga o que está sendo cobrado.';
    } else if (descricaoItem.length > LIMITE_DESCRICAO_ITEM_AVULSA) {
      campos[`item_descricao_${indice}`] =
        `Use no máximo ${LIMITE_DESCRICAO_ITEM_AVULSA} caracteres.`;
    }

    if (!eTipoReceita(item.tipoReceita)) {
      campos[`item_tipo_${indice}`] = 'Escolha o tipo de receita.';
    }

    const bruto = item.quantidade.trim();
    const quantidade = Number(bruto);
    const quantidadeValida =
      /^\d{1,4}$/.test(bruto) && quantidade >= 1 && quantidade <= QUANTIDADE_MAXIMA_ITEM_AVULSA;
    if (!quantidadeValida) {
      campos[`item_quantidade_${indice}`] =
        `Quantidade inteira, de 1 a ${QUANTIDADE_MAXIMA_ITEM_AVULSA}.`;
    }

    if (item.valorCentavos === 'invalido' || item.valorCentavos === null) {
      campos[`item_valor_${indice}`] = 'Informe o valor unitário, como 1.250,00.';
    } else if (item.valorCentavos <= 0) {
      // Item negativo existe no esquema (desconto), mas não nesta tela: dar
      // desconto é outra decisão, com outra trilha, e misturá-la na emissão
      // deixaria "cobrança avulsa de R$ 0,00" ser emitida sem ninguém notar.
      campos[`item_valor_${indice}`] = 'O valor unitário tem de ser maior que zero.';
    } else if (item.valorCentavos > VALOR_MAXIMO_ITEM_AVULSA_CENTAVOS) {
      campos[`item_valor_${indice}`] = 'Valor acima do teto de R$ 1.000.000,00 por item.';
    } else if (
      quantidadeValida &&
      quantidade * item.valorCentavos > VALOR_MAXIMO_ITEM_AVULSA_CENTAVOS
    ) {
      campos[`item_valor_${indice}`] =
        'Quantidade vezes valor passa do teto de R$ 1.000.000,00 por item.';
    }
  });

  if (Object.keys(campos).length > 0) return { ok: false, campos };

  return {
    ok: true,
    itens: candidatos.map(({ item }) => ({
      descricao: item.descricao.trim(),
      tipoReceita: item.tipoReceita as TipoReceita,
      quantidade: Number(item.quantidade.trim()),
      valorUnitarioCentavos: item.valorCentavos as number,
    })),
  };
}

/**
 * Cria a cobrança avulsa: fatura sem assinatura, com itens, competência,
 * vencimento e tipo de receita (seção 6.5).
 *
 * Uma transação só, e tudo dentro dela: o rascunho, os itens, a abertura e a
 * trilha. O esquema exige essa ordem — `trg_invoices_nasce_rascunho` recusa
 * fatura nascendo `ABERTA`, e `trg_invoices_abre_com_itens` só deixa abrir com
 * itens e com o total igual à soma deles. A trilha vai na mesma transação
 * porque escrita de dinheiro sem trilha é o que a seção 8 proíbe, e trilha
 * fora da transação é trilha que sobrevive a um rollback descrevendo uma
 * fatura que não existe.
 */
export function criarCobrancaAvulsa(
  db: Banco,
  ctx: Contexto,
  entrada: EntradaAvulsa,
  escrita: { ator: Ator; origem: Origem; agora?: Date },
): ResultadoAvulsa {
  exigirEdicaoFinanceira(ctx);

  const agora = escrita.agora ?? new Date();
  const iso = agora.toISOString();
  const hoje = dataDoDia(agora);
  /**
   * O rascunho nasce um milissegundo antes da abertura.
   *
   * Não é enfeite: `trg_invoices_transicao` exige `status_em` **posterior** ao
   * do estado anterior, e aqui as duas escritas acontecem no mesmo instante da
   * mesma transação. Recuar o rascunho, em vez de adiantar a abertura, deixa o
   * `status_em` da fatura sendo o instante real em que ela foi apresentada —
   * que é a data que a Central e os relatórios vão mostrar.
   */
  const isoRascunho = new Date(agora.getTime() - 1).toISOString();

  const validacao = validarAvulsa(entrada, hoje);
  if (!validacao.ok) return { ok: false, motivo: 'campos', campos: validacao.campos };
  if (validacao.itens.length === 0) return { ok: false, motivo: 'sem_itens' };

  // `repositorio` resolve a organização por `escopoDeDados`: para a Flex ela
  // tem de vir explícita, e sessão de cliente que mandasse outra empresa
  // levanta `AcessoCruzadoError` antes de qualquer escrita.
  const repo = repositorio(db, ctx);
  const orgId = repo.organizacaoDe(entrada.organizacao.trim());

  const cliente = db.one<{ id: string }>(
    `SELECT id FROM organizations
      WHERE id = ? AND excluido_em IS NULL AND cliente_desde IS NOT NULL`,
    [orgId],
  );
  if (!cliente) return { ok: false, motivo: 'sem_empresa' };

  const totalCentavos = somarItens(validacao.itens);

  return db.transacao<ResultadoAvulsa>(() => {
    const numero = proximoNumeroAvulsa(db, entrada.competencia.slice(0, 4));
    const faturaId = novoId('inv');

    repo.inserir(
      'invoices',
      {
        id: faturaId,
        subscription_id: null,
        numero,
        competencia: entrada.competencia,
        status: 'RASCUNHO',
        status_em: isoRascunho,
        vencimento_em: entrada.vencimento,
        valor_total_centavos: 0,
        valor_pago_centavos: 0,
        criado_por_user_id: ctx.userId,
        criado_em: iso,
        atualizado_em: iso,
      },
      orgId,
    );

    validacao.itens.forEach((item, indice) => {
      repo.inserir(
        'invoice_itens',
        {
          id: novoId('iit'),
          invoice_id: faturaId,
          ordem: indice + 1,
          descricao: item.descricao,
          tipo_receita: item.tipoReceita,
          quantidade: item.quantidade,
          valor_unitario_centavos: item.valorUnitarioCentavos,
          criado_em: iso,
        },
        orgId,
      );
    });

    // O total entra junto com a abertura, e não antes: o gatilho confere os
    // dois na mesma escrita, e separar daria uma janela com total sem itens.
    repo.atualizar(
      'invoices',
      faturaId,
      {
        status: 'ABERTA',
        status_em: iso,
        aberta_em: iso,
        valor_total_centavos: totalCentavos,
        atualizado_em: iso,
      },
      orgId,
    );

    registrarEvento(db, {
      ator: escrita.ator,
      origem: escrita.origem,
      organizationId: orgId,
      acao: ACAO_CONTAS.avulsaCriada,
      entidade: ENTIDADE_FATURA,
      entidadeId: faturaId,
      campo: 'valor_total_centavos',
      // A fatura não existia: o valor anterior é zero, não `null`. A seção 8
      // pede valor anterior e novo, e "nada" numa coluna de dinheiro é zero.
      valorAnterior: 0,
      valorNovo: totalCentavos,
      detalhe: {
        numero,
        competencia: entrada.competencia,
        vencimento: entrada.vencimento,
        recorrencia: 'AVULSA',
        itens: validacao.itens.map((item) => ({
          descricao: item.descricao,
          tipoReceita: item.tipoReceita,
          quantidade: item.quantidade,
          valorUnitarioCentavos: item.valorUnitarioCentavos,
        })),
      },
      // O mesmo relógio da escrita: sem ele, `ocorrido_em` fica no tempo real
      // enquanto `criado_em` e `aberta_em` usam `escrita.agora`, e a trilha
      // diria que a fatura foi emitida num instante diferente do seu.
    }, agora);

    return { ok: true, faturaId, numero, totalCentavos };
  });
}
