/**
 * Relatórios financeiros, no Painel da Flex (seção 6.5; tarefa 5.12).
 *
 * ---------------------------------------------------------------------------
 * O que esta tela responde
 * ---------------------------------------------------------------------------
 * Três perguntas que as contas a receber (tarefa 5.10) não respondem, porque
 * lá a unidade é a **fatura** e aqui é o **agregado**:
 *
 *  1. "Quanto foi cobrado e quanto entrou, por período, cliente, tipo de
 *     receita e status" — o relatório;
 *  2. "Quanto deve entrar nos próximos meses" — a previsão de recebimento;
 *  3. "Quanto está atrasado, há quanto tempo e de quem" — a inadimplência.
 *
 * ---------------------------------------------------------------------------
 * A regra que organiza o módulo inteiro: projeção não é receita
 * ---------------------------------------------------------------------------
 * A previsão é a única parte daqui que produz número que não existe no banco.
 * Ela fica **fora** de todo total de faturado, em campo próprio
 * (`projetadoCentavos`), com a natureza tipada (`NaturezaValor`), e nunca é
 * somada ao realizado por este módulo — não existe função aqui que devolva a
 * soma das duas. A tela mostra as duas colunas lado a lado e rotula a segunda;
 * o que ela não tem é um total que as una, porque é exatamente esse total que
 * viraria "a receita de março" numa reunião.
 *
 * Sem fornecedor de gateway contratado não há telemetria de recebimento real:
 * o que este módulo sabe é o que a plataforma registrou. Quando não há nada
 * registrado, o retorno **diz** que não há (`carteiraInteiraVazia`,
 * `semInadimplencia`, `semAssinaturaQueProjeta`) em vez de devolver zeros que a
 * tela desenharia como "nada atrasado" — que é afirmação diferente de "nada
 * conferido".
 *
 * ---------------------------------------------------------------------------
 * Nenhuma regra de dinheiro escrita duas vezes
 * ---------------------------------------------------------------------------
 * A situação de cobrança, a lista de status que entram na carteira e a lista de
 * situações que ainda são saldo vêm **importadas** de `contas-a-receber.ts` e de
 * `contas-tipos.ts`. Este módulo não tem a sua própria noção de "vencido" nem
 * de "recebido": duas definições de vencido em duas telas da mesma seção é como
 * um relatório passa a discordar da lista que o originou. O mesmo vale para o
 * passo do ciclo, que vem de `ciclo-fatura.ts` — a projeção anda a competência
 * pela **mesma** função que a geração de fatura usa, senão a previsão passaria
 * a prever um calendário que a cobrança não segue.
 *
 * O que se repete aqui é a **consulta** (o `JOIN` com `organizations` e a
 * subconsulta do recebido), não a regra. Consulta repetida devolve o mesmo
 * número; regra repetida diverge.
 *
 * ---------------------------------------------------------------------------
 * Isolamento e permissão
 * ---------------------------------------------------------------------------
 * Toda função exportada que lê chama `exigirLeituraDeRelatorio` como guarda
 * **própria**, e não emprestada da página (D-250), e exige escopo `FLEX`: sem o
 * escopo, um `CLIENTE_FINANCEIRO` com `relatorio.ler` leria a receita de todas
 * as empresas de uma vez — que é o pior vazamento possível nesta seção. O
 * relatório da Flex é, por natureza, sobre todas as organizações, e é o escopo
 * `FLEX` que autoriza essa visão; o filtro de cliente recorta dentro dela, e
 * `o.excluido_em IS NULL` mantém fora a empresa removida (D-252).
 */
import type { ChavePermissao } from '../../auth/permissoes.ts';
import { exigirEscopo, exigirPermissao } from '../../auth/rbac.ts';
import type { Banco, Parametro } from '../../db/driver.ts';
import { apenasDigitos, formatarCnpj } from '../../dominio/documentos-br.ts';
import {
  MESES_POR_PERIODICIDADE,
  ROTULO_TIPO_RECEITA,
  STATUS_PAGAMENTO_QUE_ABATE,
  TIPOS_RECEITA,
  eCompetencia,
  eStatusFatura,
  eTipoReceita,
  formatarCompetencia,
  type TipoReceita,
} from '../../dominio/financeiro.ts';
import { dataDoDia } from '../../dominio/formato.ts';
import { ePeriodicidadePagamento } from '../../dominio/proposta.ts';
import type { Contexto } from '../../tenant/contexto.ts';
import {
  competenciaPassouDaVigencia,
  competenciaSeguinte,
  mesesDentroDaVigencia,
  vencimentoDaCompetencia,
} from '../ciclo-fatura.ts';
import {
  PERMISSAO_LEITURA_FINANCEIRA,
  STATUS_FATURA_NA_CARTEIRA,
  situacaoDaFatura,
} from './contas-a-receber.ts';
import {
  ROTULO_SITUACAO_COBRANCA,
  SITUACOES_COBRANCA,
  SITUACOES_EM_ABERTO,
  atrasoDaFatura,
  eSituacaoCobranca,
  type SituacaoCobranca,
} from './contas-tipos.ts';
import {
  FAIXAS_ATRASO,
  HORIZONTE_PROJECAO_MESES,
  REGRA_DA_PROJECAO,
  STATUS_ASSINATURA_QUE_PROJETA,
  eBasePeriodo,
  faixaDoAtraso,
  rotuloDaFaixaAtraso,
  type BasePeriodo,
  type ChaveFaixaAtraso,
} from './relatorios-tipos.ts';

export const PERMISSAO_LEITURA_RELATORIO: ChavePermissao = 'relatorio.ler';
export const PERMISSAO_EXPORTACAO_RELATORIO: ChavePermissao = 'relatorio.exportar';

/** Rota da tela. */
export const ROTA_RELATORIOS = '/admin/financeiro/relatorios';

/**
 * O portão de toda leitura daqui: escopo `FLEX`, mais **as duas** permissões.
 *
 * `relatorio.ler` é o que a tarefa pede, e ela sozinha não basta. Quem a tem
 * sem ter `financeiro.ler` é o papel `COMERCIAL` (migração `001`), e o que esta
 * tela mostra é a receita da empresa inteira, o saldo em aberto e a
 * inadimplência nominal por cliente, com CNPJ. A seção 6.6 manda "restringir
 * dados financeiros conforme necessidade", e um relatório é a forma mais
 * concentrada desse dado que existe no sistema: liberá-lo por
 * `relatorio.ler` sozinha daria ao comercial, de uma vez, tudo o que a lista de
 * faturas lhe nega uma por uma.
 *
 * Então `relatorio.ler` continua sendo o que distingue **esta superfície** da
 * lista de faturas, e `financeiro.ler` é o que autoriza **o dado**. Hoje isso
 * dá acesso ao papel financeiro e ao administrador master.
 *
 * Para reverter, apague a linha de `PERMISSAO_LEITURA_FINANCEIRA` abaixo; a
 * tela volta a abrir para o comercial.
 */
export function exigirLeituraDeRelatorio(ctx: Contexto): void {
  exigirEscopo(ctx, 'FLEX');
  exigirPermissao(ctx, PERMISSAO_LEITURA_FINANCEIRA);
  exigirPermissao(ctx, PERMISSAO_LEITURA_RELATORIO);
}

/**
 * Escopo `FLEX` mais `relatorio.ler` mais `relatorio.exportar`.
 *
 * Já mora aqui porque a exportação (tarefa 5.13) é da mesma seção e tem de
 * atravessar o **mesmo** portão de leitura mais o seu: quem só tem
 * `relatorio.ler` vê e não exporta, e a exportação nunca pode ser uma porta
 * que dispensa a guarda da leitura.
 */
export function exigirExportacaoDeRelatorio(ctx: Contexto): void {
  exigirLeituraDeRelatorio(ctx);
  exigirPermissao(ctx, PERMISSAO_EXPORTACAO_RELATORIO);
}

// ---------------------------------------------------------------------------
// Filtro
// ---------------------------------------------------------------------------

export type FiltroRelatorio = {
  base: BasePeriodo;
  /** Começo da faixa, em `AAAA-MM`. `null` = sem começo. */
  de: string | null;
  /** Fim da faixa, em `AAAA-MM`. `null` = sem fim. */
  ate: string | null;
  cliente: string | null;
  tipoReceita: TipoReceita | null;
  situacao: SituacaoCobranca | null;
  busca: string;
};

export const BASE_PADRAO: BasePeriodo = 'COMPETENCIA';

type ValorParametro = string | string[] | undefined;

function primeiro(valor: ValorParametro): string {
  if (Array.isArray(valor)) return valor[0] ?? '';
  return valor ?? '';
}

/**
 * Lê a URL e devolve filtro válido. Valor desconhecido cai no padrão em
 * silêncio, pelo mesmo critério das contas a receber: `?base=INVENTADA` não é
 * erro do usuário para mostrar na tela, é link velho ou URL mexida à mão.
 *
 * A faixa invertida (`de` depois de `ate`) é **endireitada** em vez de
 * recusada: quem digita de 03/2026 até 01/2026 quer os três meses, e devolver
 * relatório vazio com os dois campos preenchidos é a tela calando o motivo.
 */
export function filtroDeRelatorio(params: Record<string, ValorParametro> = {}): FiltroRelatorio {
  const baseBruta = primeiro(params.base).trim();
  const deBruto = primeiro(params.de).trim();
  const ateBruto = primeiro(params.ate).trim();
  const clienteBruto = primeiro(params.cliente).trim();
  const tipoBruto = primeiro(params.tipo).trim();
  const situacaoBruta = primeiro(params.situacao).trim();

  let de = eCompetencia(deBruto) ? deBruto : null;
  let ate = eCompetencia(ateBruto) ? ateBruto : null;
  if (de && ate && de > ate) [de, ate] = [ate, de];

  return {
    base: eBasePeriodo(baseBruta) ? baseBruta : BASE_PADRAO,
    de,
    ate,
    // 64 caracteres cobre o id opaco (`org_` + 32 hex) com folga e corta antes
    // de o valor chegar ao banco como texto quilométrico.
    cliente: /^[A-Za-z0-9_-]{1,64}$/.test(clienteBruto) ? clienteBruto : null,
    tipoReceita: eTipoReceita(tipoBruto) ? tipoBruto : null,
    situacao: eSituacaoCobranca(situacaoBruta) ? situacaoBruta : null,
    busca: primeiro(params.busca).trim().slice(0, 120),
  };
}

/** O filtro de volta para a URL, só com o que difere do padrão. */
export function urlDeRelatorio(
  filtro: Partial<FiltroRelatorio>,
  caminho = ROTA_RELATORIOS,
): string {
  const p = new URLSearchParams();
  if (filtro.base && filtro.base !== BASE_PADRAO) p.set('base', filtro.base);
  if (filtro.de) p.set('de', filtro.de);
  if (filtro.ate) p.set('ate', filtro.ate);
  if (filtro.cliente) p.set('cliente', filtro.cliente);
  if (filtro.tipoReceita) p.set('tipo', filtro.tipoReceita);
  if (filtro.situacao) p.set('situacao', filtro.situacao);
  if (filtro.busca) p.set('busca', filtro.busca);
  const consulta = p.toString();
  return consulta ? `${caminho}?${consulta}` : caminho;
}

export function relatorioSemRecorte(filtro: FiltroRelatorio): boolean {
  return (
    filtro.base === BASE_PADRAO &&
    filtro.de === null &&
    filtro.ate === null &&
    filtro.cliente === null &&
    filtro.tipoReceita === null &&
    filtro.situacao === null &&
    filtro.busca === ''
  );
}

// ---------------------------------------------------------------------------
// A consulta das faturas do recorte
// ---------------------------------------------------------------------------

const ESCAPE_LIKE = String.raw`ESCAPE '\'`;

function escaparLike(termo: string): string {
  return termo.replace(/[\\%_]/g, (c) => `\\${c}`);
}

const MARCADORES_QUE_ABATEM = STATUS_PAGAMENTO_QUE_ABATE.map(() => '?').join(', ');
const MARCADORES_NA_CARTEIRA = STATUS_FATURA_NA_CARTEIRA.map(() => '?').join(', ');

const RECEBIDO_SQL = `COALESCE((
  SELECT SUM(p.valor_centavos) FROM payments p
   WHERE p.invoice_id = i.id AND p.organization_id = i.organization_id
     AND p.status IN (${MARCADORES_QUE_ABATEM})), 0)`;

/**
 * A coluna que a faixa do período recorta, por base.
 *
 * Na base `VENCIMENTO` a faixa é dada em `AAAA-MM` e comparada contra os sete
 * primeiros caracteres da data — datas ISO ordenam como texto, e é isso que
 * deixa uma faixa de meses recortar uma coluna de dias sem conversão nenhuma.
 */
const COLUNA_DO_PERIODO: Record<BasePeriodo, string> = {
  COMPETENCIA: 'i.competencia',
  VENCIMENTO: 'substr(i.vencimento_em, 1, 7)',
};

type Condicoes = { sql: string[]; parametros: Parametro[] };

/**
 * Condições do recorte, menos a situação — que é derivada por
 * `situacaoDaFatura` e por isso filtrada em memória, depois de a linha estar
 * montada. Filtrar situação em SQL duplicaria a regra dentro de um `CASE`, e
 * regra de dinheiro escrita duas vezes é regra que vai divergir.
 */
function condicoes(filtro: FiltroRelatorio): Condicoes {
  const sql: string[] = [`i.status IN (${MARCADORES_NA_CARTEIRA})`, 'o.excluido_em IS NULL'];
  const parametros: Parametro[] = [...STATUS_FATURA_NA_CARTEIRA];
  const coluna = COLUNA_DO_PERIODO[filtro.base];

  if (filtro.de) {
    sql.push(`${coluna} >= ?`);
    parametros.push(filtro.de);
  }
  if (filtro.ate) {
    sql.push(`${coluna} <= ?`);
    parametros.push(filtro.ate);
  }
  if (filtro.cliente) {
    sql.push('i.organization_id = ?');
    parametros.push(filtro.cliente);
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
      partes.push(`o.cnpj LIKE ? ${ESCAPE_LIKE}`);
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
  cnpj: string | null;
  competencia: string;
  vencimento_em: string;
  status: string;
  subscription_id: string | null;
  valor_total_centavos: number;
  recebido_centavos: number;
};

/**
 * Uma fatura do recorte, com a situação já derivada.
 *
 * Exportada a partir da tarefa 5.13: é a linha de detalhe que a exportação
 * entrega, e é dela que todos os agregados da tela saem. Exportar o agregado
 * sem o detalhe daria uma planilha que ninguém consegue conferir.
 */
export type FaturaDoRelatorio = {
  id: string;
  numero: string;
  organizationId: string;
  cliente: string;
  clienteCnpjFormatado: string | null;
  /** O mês em que esta fatura cai, pela base escolhida. `AAAA-MM`. */
  periodo: string;
  competencia: string;
  vencimentoEm: string;
  situacao: SituacaoCobranca;
  recorrente: boolean;
  totalCentavos: number;
  recebidoCentavos: number;
  saldoCentavos: number;
  atrasada: boolean;
  diasDeAtraso: number;
};

/**
 * Teto de faturas por recorte. Existe porque a situação é derivada em memória;
 * quando ele corta, `truncada` fica verdadeiro e a tela diz que cortou, em vez
 * de apresentar um total parcial como se fosse o total.
 */
export const TETO_FATURAS_RELATORIO = 20_000;

/**
 * Teto de voltas ao pôr o ciclo em dia. 240 é vinte anos de ciclos mensais —
 * muito além de qualquer atraso real de faturamento, e perto o bastante para
 * que um dado corrompido pare o laço em vez de travar a página.
 */
const VOLTAS_MAXIMAS_DE_ATRASO = 240;

function buscarFaturas(
  db: Banco,
  filtro: FiltroRelatorio,
  hoje: string,
): { faturas: FaturaDoRelatorio[]; truncada: boolean } {
  const { sql, parametros } = condicoes(filtro);

  const brutas = db.query<LinhaBruta>(
    `SELECT i.id, i.numero, i.organization_id, o.razao_social, o.cnpj,
            i.competencia, i.vencimento_em, i.status, i.subscription_id,
            i.valor_total_centavos,
            ${RECEBIDO_SQL} AS recebido_centavos
       FROM invoices i
       JOIN organizations o ON o.id = i.organization_id
      WHERE ${sql.join(' AND ')}
      ORDER BY i.competencia DESC, i.numero ASC
      LIMIT ?`,
    [...STATUS_PAGAMENTO_QUE_ABATE, ...parametros, TETO_FATURAS_RELATORIO + 1],
  );

  const truncada = brutas.length > TETO_FATURAS_RELATORIO;
  const dentroDoTeto = truncada ? brutas.slice(0, TETO_FATURAS_RELATORIO) : brutas;

  const todas = dentroDoTeto.map((bruta): FaturaDoRelatorio => {
    if (!eStatusFatura(bruta.status)) {
      throw new Error(`Status de fatura desconhecido no banco: ${String(bruta.status)}`);
    }
    const totalCentavos = Number(bruta.valor_total_centavos);
    const recebidoCentavos = Number(bruta.recebido_centavos);
    const situacao = situacaoDaFatura(
      { status: bruta.status, totalCentavos, recebidoCentavos, vencimentoEm: bruta.vencimento_em },
      hoje,
    );
    // O atraso é derivado da **situação**, por `atrasoDaFatura`, e não de uma
    // comparação de datas escrita aqui. Comparar a data ao lado de
    // `situacaoDaFatura` fazia a mesma página afirmar "1 fatura vencida" no
    // status, "R$ 0,00" no total vencido e "nenhuma atrasada" na
    // inadimplência, sempre que o banco marcava `VENCIDA` antes de a data
    // virar na conta da tela. Achado da revisão da 5.12.
    const atraso = atrasoDaFatura({ situacao, vencimentoEm: bruta.vencimento_em }, hoje);

    return {
      id: bruta.id,
      numero: bruta.numero,
      organizationId: bruta.organization_id,
      cliente: bruta.razao_social,
      clienteCnpjFormatado: bruta.cnpj ? formatarCnpj(bruta.cnpj) : null,
      periodo: filtro.base === 'COMPETENCIA' ? bruta.competencia : bruta.vencimento_em.slice(0, 7),
      competencia: bruta.competencia,
      vencimentoEm: bruta.vencimento_em,
      situacao,
      recorrente: bruta.subscription_id !== null,
      totalCentavos,
      recebidoCentavos,
      // Teto em zero: fatura estornada não vira saldo negativo a receber.
      saldoCentavos: Math.max(0, totalCentavos - recebidoCentavos),
      atrasada: atraso.atrasada,
      diasDeAtraso: atraso.dias,
    };
  });

  const faturas = filtro.situacao ? todas.filter((f) => f.situacao === filtro.situacao) : todas;

  return { faturas, truncada };
}

// ---------------------------------------------------------------------------
// Os agregados
// ---------------------------------------------------------------------------

export type TotaisRelatorio = {
  faturas: number;
  cobradoCentavos: number;
  recebidoCentavos: number;
  emAbertoCentavos: number;
  vencidoCentavos: number;
};

function totaisVazios(): TotaisRelatorio {
  return {
    faturas: 0,
    cobradoCentavos: 0,
    recebidoCentavos: 0,
    emAbertoCentavos: 0,
    vencidoCentavos: 0,
  };
}

/**
 * Acumula uma fatura num total. Única função que soma dinheiro neste módulo:
 * todos os agregados (período, cliente, situação, geral) passam por ela, para
 * que "em aberto" signifique a mesma coisa nas quatro tabelas da tela.
 */
function acumular(totais: TotaisRelatorio, f: FaturaDoRelatorio): void {
  totais.faturas += 1;
  totais.cobradoCentavos += f.totalCentavos;
  totais.recebidoCentavos += f.recebidoCentavos;
  if (SITUACOES_EM_ABERTO.includes(f.situacao)) {
    totais.emAbertoCentavos += f.saldoCentavos;
    if (f.atrasada) totais.vencidoCentavos += f.saldoCentavos;
  }
}

export type LinhaAgregada = TotaisRelatorio & {
  chave: string;
  rotulo: string;
  /** CNPJ formatado nas linhas de cliente; `null` nas de período. */
  detalhe: string | null;
};

function agregar(
  faturas: readonly FaturaDoRelatorio[],
  chaveDe: (f: FaturaDoRelatorio) => [string, string, string | null],
): LinhaAgregada[] {
  const mapa = new Map<string, LinhaAgregada>();
  for (const f of faturas) {
    const [chave, rotulo, detalhe] = chaveDe(f);
    let linha = mapa.get(chave);
    if (!linha) {
      linha = { chave, rotulo, detalhe, ...totaisVazios() };
      mapa.set(chave, linha);
    }
    acumular(linha, f);
  }
  return [...mapa.values()];
}

export type LinhaTipoReceita = {
  tipo: TipoReceita;
  rotulo: string;
  totalCentavos: number;
};

export type LinhaSituacao = {
  situacao: SituacaoCobranca;
  rotulo: string;
  faturas: number;
  cobradoCentavos: number;
  /** Só o que ainda é saldo; zero nas situações que não são conta a receber. */
  saldoCentavos: number;
};

export type LinhaInadimplenciaFaixa = {
  chave: ChaveFaixaAtraso;
  rotulo: string;
  de: number;
  ate: number | null;
  faturas: number;
  saldoCentavos: number;
};

export type LinhaInadimplenciaCliente = {
  organizationId: string;
  cliente: string;
  clienteCnpjFormatado: string | null;
  faturas: number;
  saldoCentavos: number;
  maiorAtrasoDias: number;
  faixaMaisVelha: ChaveFaixaAtraso;
  rotuloFaixaMaisVelha: string;
};

export type Inadimplencia = {
  porFaixa: LinhaInadimplenciaFaixa[];
  porCliente: LinhaInadimplenciaCliente[];
  totalFaturas: number;
  totalSaldoCentavos: number;
  /** Nenhuma fatura atrasada no recorte. Vazio honesto, não zero decorado. */
  semInadimplencia: boolean;
};

export type RelatorioFinanceiro = {
  filtro: FiltroRelatorio;
  base: BasePeriodo;
  /** Dia usado para decidir vencimento, em `AAAA-MM-DD`. */
  hoje: string;
  totais: TotaisRelatorio;
  porPeriodo: LinhaAgregada[];
  porCliente: LinhaAgregada[];
  porTipoReceita: LinhaTipoReceita[];
  porSituacao: LinhaSituacao[];
  inadimplencia: Inadimplencia;
  /** Havia alguma fatura apresentada antes de qualquer recorte? */
  carteiraInteiraVazia: boolean;
  /** O recorte bateu no teto e os agregados estão incompletos. */
  truncada: boolean;
};

/**
 * O relatório financeiro do recorte: período, cliente, tipo de receita, status
 * e inadimplência, todos derivados da **mesma** lista de faturas.
 *
 * Uma consulta só, e os agregados em memória sobre o resultado dela. É o que
 * garante que a soma por período, a soma por cliente e o total geral sejam o
 * mesmo dinheiro contado de três maneiras — cinco consultas com cinco `WHERE`
 * é como um relatório passa a não fechar consigo mesmo.
 */
export function relatorioFinanceiro(
  db: Banco,
  ctx: Contexto,
  filtro: FiltroRelatorio,
  agora = new Date(),
): RelatorioFinanceiro {
  exigirLeituraDeRelatorio(ctx);

  const hoje = dataDoDia(agora);
  const { faturas, truncada } = buscarFaturas(db, filtro, hoje);

  const totais = totaisVazios();
  for (const f of faturas) acumular(totais, f);

  // A contagem por situação ignora o filtro de situação e respeita o resto,
  // pelo mesmo critério das abas da carteira: o número ao lado do rótulo é o
  // número que escolher aquele rótulo vai mostrar.
  const semFiltroDeSituacao = filtro.situacao
    ? buscarFaturas(db, { ...filtro, situacao: null }, hoje).faturas
    : faturas;

  return {
    filtro,
    base: filtro.base,
    hoje,
    totais,
    porPeriodo: agregar(faturas, (f) => [f.periodo, formatarCompetencia(f.periodo), null]).sort(
      (a, b) => b.chave.localeCompare(a.chave),
    ),
    porCliente: agregar(faturas, (f) => [
      f.organizationId,
      f.cliente,
      f.clienteCnpjFormatado,
    ]).sort(
      (a, b) => b.cobradoCentavos - a.cobradoCentavos || a.rotulo.localeCompare(b.rotulo, 'pt-BR'),
    ),
    porTipoReceita: receitaPorTipo(db, faturas),
    porSituacao: SITUACOES_COBRANCA.map((situacao) => {
      const doGrupo = semFiltroDeSituacao.filter((f) => f.situacao === situacao);
      return {
        situacao,
        rotulo: ROTULO_SITUACAO_COBRANCA[situacao],
        faturas: doGrupo.length,
        cobradoCentavos: doGrupo.reduce((soma, f) => soma + f.totalCentavos, 0),
        saldoCentavos: SITUACOES_EM_ABERTO.includes(situacao)
          ? doGrupo.reduce((soma, f) => soma + f.saldoCentavos, 0)
          : 0,
      };
    }),
    inadimplencia: montarInadimplencia(faturas),
    carteiraInteiraVazia: carteiraVazia(db),
    truncada,
  };
}

/** Há alguma fatura apresentada em alguma empresa? Decide qual vazio mostrar. */
function carteiraVazia(db: Banco): boolean {
  const linha = db.one<{ n: number }>(
    // A empresa excluída não conta: sem o laço, a carteira parecia cheia e a
    // tela aconselhava "amplie o período" para um conjunto que nunca vai
    // aparecer, em vez de dizer que não há receita. Achado da revisão.
    `SELECT COUNT(*) AS n
       FROM invoices i JOIN organizations o ON o.id = i.organization_id
      WHERE i.status IN (${MARCADORES_NA_CARTEIRA}) AND o.excluido_em IS NULL`,
    [...STATUS_FATURA_NA_CARTEIRA],
  );
  return (linha?.n ?? 0) === 0;
}

/**
 * A receita do recorte, quebrada por tipo.
 *
 * Consulta separada e em lotes, em vez de `JOIN` na principal: com `JOIN`, uma
 * fatura de três itens viraria três linhas e todo total cobrado seria contado
 * três vezes. O lote de 400 ids existe porque o SQLite tem teto de parâmetros
 * por consulta (999 por padrão).
 *
 * O filtro por tipo **não** recorta esta soma: a tabela mostra a composição
 * inteira das faturas que o filtro trouxe. Esconder os outros itens faria a
 * receita por tipo não fechar com o total cobrado logo acima dela.
 */
function receitaPorTipo(db: Banco, faturas: readonly FaturaDoRelatorio[]): LinhaTipoReceita[] {
  const mapa = new Map<TipoReceita, number>();
  const ids = faturas.map((f) => f.id);
  const LOTE = 400;

  for (let i = 0; i < ids.length; i += LOTE) {
    const lote = ids.slice(i, i + LOTE);
    if (lote.length === 0) break;
    const linhas = db.query<{ tipo_receita: string; total: number }>(
      `SELECT it.tipo_receita, SUM(it.quantidade * it.valor_unitario_centavos) AS total
         FROM invoice_itens it
         -- A empresa entra no laço, e não só o id da fatura: item e fatura são
         -- da mesma organização, e dizê-lo aqui mantém a letra de D-252 —
         -- nenhuma soma de dinheiro sai sem o recorte por empresa escrito.
         JOIN invoices i
           ON i.id = it.invoice_id AND i.organization_id = it.organization_id
        WHERE it.invoice_id IN (${lote.map(() => '?').join(', ')})
        GROUP BY it.tipo_receita`,
      [...lote],
    );
    for (const linha of linhas) {
      if (!eTipoReceita(linha.tipo_receita)) {
        throw new Error(`Tipo de receita desconhecido no banco: ${String(linha.tipo_receita)}`);
      }
      mapa.set(linha.tipo_receita, (mapa.get(linha.tipo_receita) ?? 0) + Number(linha.total));
    }
  }

  // Tipo sem receita no recorte não aparece: a tabela é a composição do que
  // existe, e sete linhas de zero esconderiam as duas que têm valor.
  return TIPOS_RECEITA.filter((tipo) => (mapa.get(tipo) ?? 0) !== 0).map((tipo) => ({
    tipo,
    rotulo: ROTULO_TIPO_RECEITA[tipo],
    totalCentavos: mapa.get(tipo) ?? 0,
  }));
}

/**
 * A inadimplência do recorte: as faturas **atrasadas**, por idade do atraso e
 * por cliente.
 *
 * Deriva da mesma lista do relatório, e por isso respeita todos os filtros —
 * inclusive o de situação, que é o que faz `?situacao=RECEBIDO` devolver
 * inadimplência vazia. Isso é correto e não é defeito: entre as faturas
 * recebidas não há nenhuma atrasada, e a tela dizer "nenhuma" ali é a resposta
 * certa para a pergunta que foi feita.
 *
 * `saldoCentavos > 0` entra na condição junto com `atrasada` porque as duas
 * respondem coisas diferentes: `atrasada` é a data, o saldo é o dinheiro. Uma
 * fatura vencida e depois quitada não é inadimplência de ninguém.
 */
function montarInadimplencia(faturas: readonly FaturaDoRelatorio[]): Inadimplencia {
  const atrasadas = faturas.filter((f) => f.atrasada && f.saldoCentavos > 0);

  const porFaixa = FAIXAS_ATRASO.map((faixa): LinhaInadimplenciaFaixa => {
    const doGrupo = atrasadas.filter((f) => faixaDoAtraso(f.diasDeAtraso) === faixa.chave);
    return {
      chave: faixa.chave,
      rotulo: faixa.rotulo,
      de: faixa.de,
      ate: faixa.ate,
      faturas: doGrupo.length,
      saldoCentavos: doGrupo.reduce((soma, f) => soma + f.saldoCentavos, 0),
    };
  });

  const porCliente = new Map<string, LinhaInadimplenciaCliente>();
  for (const f of atrasadas) {
    const faixa = faixaDoAtraso(f.diasDeAtraso);
    if (!faixa) continue;
    let linha = porCliente.get(f.organizationId);
    if (!linha) {
      linha = {
        organizationId: f.organizationId,
        cliente: f.cliente,
        clienteCnpjFormatado: f.clienteCnpjFormatado,
        faturas: 0,
        saldoCentavos: 0,
        maiorAtrasoDias: 0,
        faixaMaisVelha: faixa,
        rotuloFaixaMaisVelha: rotuloDaFaixaAtraso(faixa),
      };
      porCliente.set(f.organizationId, linha);
    }
    linha.faturas += 1;
    linha.saldoCentavos += f.saldoCentavos;
    if (f.diasDeAtraso > linha.maiorAtrasoDias) {
      linha.maiorAtrasoDias = f.diasDeAtraso;
      linha.faixaMaisVelha = faixa;
      linha.rotuloFaixaMaisVelha = rotuloDaFaixaAtraso(faixa);
    }
  }

  return {
    porFaixa,
    // O pior primeiro: quem cobra abre esta tabela para saber por onde começar.
    porCliente: [...porCliente.values()].sort(
      (a, b) => b.saldoCentavos - a.saldoCentavos || a.cliente.localeCompare(b.cliente, 'pt-BR'),
    ),
    totalFaturas: atrasadas.length,
    totalSaldoCentavos: atrasadas.reduce((soma, f) => soma + f.saldoCentavos, 0),
    semInadimplencia: atrasadas.length === 0,
  };
}

// ---------------------------------------------------------------------------
// Previsão de recebimento
// ---------------------------------------------------------------------------

export type LinhaPrevisao = {
  /** Competência, em `AAAA-MM`. */
  competencia: string;
  rotulo: string;
  /** Faturas que existem, estão em aberto e ainda não venceram. Realizado. */
  faturadoCentavos: number;
  faturas: number;
  /** Ciclos de assinatura que ainda não viraram fatura. **Projeção.** */
  projetadoCentavos: number;
  ciclos: number;
};

export type Previsao = {
  hoje: string;
  /** Primeira e última competência do horizonte, em `AAAA-MM`. */
  de: string;
  ate: string;
  linhas: LinhaPrevisao[];
  /** Soma do que já está faturado e a vencer. Dinheiro que existe. */
  totalFaturadoCentavos: number;
  /** Soma da projeção. **Não** é receita, e não se soma à de cima. */
  totalProjetadoCentavos: number;
  /** Quantas assinaturas entraram na projeção. */
  assinaturas: number;
  /**
   * Não há nenhuma assinatura em estado que cobre. A tela diz isso, em vez de
   * mostrar uma coluna de projeção zerada que se leria como "nada a receber".
   */
  semAssinaturaQueProjeta: boolean;
  /**
   * Ciclos de assinatura cuja competência já passou e que ainda não viraram
   * fatura. Ficam **fora** da tabela, que é dos próximos meses, e a tela diz
   * quantos são: faturamento atrasado é informação, não ruído para esconder.
   */
  ciclosAtrasados: number;
  /** Nem fatura a vencer, nem ciclo a projetar, no horizonte. */
  semPrevisao: boolean;
  /** A regra do cálculo, em texto, para a tela mostrar junto dos números. */
  regra: string;
  /**
   * A projeção foi recortada por tipo de receita diferente de mensalidade e
   * por isso está fora. A tela precisa dizer **por que** a coluna está vazia.
   */
  projecaoForaDoRecorte: boolean;
};

type AssinaturaBruta = {
  id: string;
  organization_id: string;
  periodicidade: string;
  dia_vencimento: number;
  valor_mensal_centavos: number;
  proxima_competencia: string | null;
  fim_em: string | null;
};

/**
 * O tipo de receita que um ciclo de assinatura projeta.
 *
 * A assinatura guarda `valor_mensal_centavos` e não itens, então o ciclo
 * projetado é mensalidade — é o que `itensDaFatura` produz a partir dos itens
 * mensais do contrato. Por isso um recorte por qualquer **outro** tipo tira a
 * projeção inteira da conta: projetar implantação recorrente seria inventar
 * receita de um item que só é cobrado uma vez.
 */
const TIPO_PROJETADO: TipoReceita = 'MENSALIDADE';

/**
 * A previsão de recebimento: o que já está faturado e a vencer, mais a projeção
 * dos ciclos de assinatura que ainda não viraram fatura.
 *
 * ---------------------------------------------------------------------------
 * Por que as duas colunas não se somam
 * ---------------------------------------------------------------------------
 * `faturadoCentavos` é fatura que existe, está em aberto e vence dentro do
 * horizonte. `projetadoCentavos` é cálculo sobre o contrato. Elas não se
 * sobrepõem (a projeção começa em `proxima_competencia`, que por definição é o
 * primeiro ciclo **ainda não faturado**) e também não se somam aqui: a soma é
 * decisão de quem lê, feita com as duas palavras na frente, e não um número que
 * este módulo entrega já misturado.
 *
 * ---------------------------------------------------------------------------
 * Quais filtros a previsão honra, e por quê
 * ---------------------------------------------------------------------------
 * `cliente` e `tipoReceita`, sim. A faixa de período, **não**: o horizonte é a
 * faixa da previsão, e aplicar um recorte de meses passados a um cálculo para
 * frente devolveria vazio sempre. A situação também não, porque previsão é, por
 * construção, o que está a vencer. A tela escreve o horizonte na tabela, para
 * que ninguém leia estes números como se fossem da faixa escolhida acima.
 *
 * O atrasado fica fora de propósito: ele é dinheiro que já devia ter entrado, e
 * o lugar dele é a inadimplência. Somá-lo à previsão dos próximos meses
 * esconderia o atraso dentro de uma expectativa.
 */
export function previsaoDeRecebimento(
  db: Banco,
  ctx: Contexto,
  filtro: FiltroRelatorio,
  agora = new Date(),
): Previsao {
  exigirLeituraDeRelatorio(ctx);

  const hoje = dataDoDia(agora);
  const de = hoje.slice(0, 7);
  const ate = competenciaSeguinte(de, HORIZONTE_PROJECAO_MESES - 1);

  const linhas = new Map<string, LinhaPrevisao>();
  const linhaDe = (competencia: string): LinhaPrevisao => {
    let linha = linhas.get(competencia);
    if (!linha) {
      linha = {
        competencia,
        rotulo: formatarCompetencia(competencia),
        faturadoCentavos: 0,
        faturas: 0,
        projetadoCentavos: 0,
        ciclos: 0,
      };
      linhas.set(competencia, linha);
    }
    return linha;
  };

  // -------------------------------------------------------------------------
  // Realizado: faturas em aberto que ainda não venceram
  // -------------------------------------------------------------------------
  const parametrosFatura: Parametro[] = [...STATUS_PAGAMENTO_QUE_ABATE, ...STATUS_FATURA_NA_CARTEIRA];
  const condicoesFatura = [
    `i.status IN (${MARCADORES_NA_CARTEIRA})`,
    'o.excluido_em IS NULL',
    // A vencer: a data ainda não passou. O que já passou é inadimplência.
    'i.vencimento_em >= ?',
    'substr(i.vencimento_em, 1, 7) <= ?',
  ];
  parametrosFatura.push(hoje, ate);
  if (filtro.cliente) {
    condicoesFatura.push('i.organization_id = ?');
    parametrosFatura.push(filtro.cliente);
  }
  if (filtro.tipoReceita) {
    condicoesFatura.push(
      `EXISTS (SELECT 1 FROM invoice_itens it
                WHERE it.invoice_id = i.id AND it.organization_id = i.organization_id
                  AND it.tipo_receita = ?)`,
    );
    parametrosFatura.push(filtro.tipoReceita);
  }

  const aVencer = db.query<{
    competencia: string;
    vencimento_em: string;
    status: string;
    valor_total_centavos: number;
    recebido_centavos: number;
  }>(
    `SELECT i.competencia, i.vencimento_em, i.status, i.valor_total_centavos,
            ${RECEBIDO_SQL} AS recebido_centavos
       FROM invoices i
       JOIN organizations o ON o.id = i.organization_id
      WHERE ${condicoesFatura.join(' AND ')}
      LIMIT ?`,
    [...parametrosFatura, TETO_FATURAS_RELATORIO],
  );

  for (const bruta of aVencer) {
    if (!eStatusFatura(bruta.status)) {
      throw new Error(`Status de fatura desconhecido no banco: ${String(bruta.status)}`);
    }
    const totalCentavos = Number(bruta.valor_total_centavos);
    const recebidoCentavos = Number(bruta.recebido_centavos);
    const situacao = situacaoDaFatura(
      { status: bruta.status, totalCentavos, recebidoCentavos, vencimentoEm: bruta.vencimento_em },
      hoje,
    );
    // Só o que ainda é saldo entra: fatura já quitada antes do vencimento não é
    // dinheiro a entrar, e a estornada não é dinheiro nenhum.
    if (!SITUACOES_EM_ABERTO.includes(situacao)) continue;
    // E o que já está atrasado também não: o lugar dele é a inadimplência, e
    // contá-lo aqui esconderia o atraso dentro de uma expectativa. O `WHERE`
    // acima já corta pela data; esta guarda pega a fatura que o banco marcou
    // `VENCIDA` antes de a data virar na conta da tela — o mesmo caso que
    // `atrasoDaFatura` existe para resolver. Achado da revisão.
    if (atrasoDaFatura({ situacao, vencimentoEm: bruta.vencimento_em }, hoje).atrasada) continue;
    const saldo = Math.max(0, totalCentavos - recebidoCentavos);
    if (saldo === 0) continue;
    // A linha é indexada pelo **vencimento**, e não pela competência: a
    // pergunta da previsão é quando o dinheiro entra no caixa.
    const linha = linhaDe(bruta.vencimento_em.slice(0, 7));
    linha.faturadoCentavos += saldo;
    linha.faturas += 1;
  }

  // -------------------------------------------------------------------------
  // Projeção: os ciclos de assinatura que ainda não viraram fatura
  // -------------------------------------------------------------------------
  const projecaoForaDoRecorte = filtro.tipoReceita !== null && filtro.tipoReceita !== TIPO_PROJETADO;

  const marcadoresStatus = STATUS_ASSINATURA_QUE_PROJETA.map(() => '?').join(', ');
  const parametrosAssinatura: Parametro[] = [...STATUS_ASSINATURA_QUE_PROJETA];
  const condicoesAssinatura = [
    `s.status IN (${marcadoresStatus})`,
    'o.excluido_em IS NULL',
    // Sem próximo ciclo não há o que projetar, e inventar um a partir do
    // `inicio_em` recalcularia um calendário que a cobrança não usa.
    's.proxima_competencia IS NOT NULL',
  ];
  if (filtro.cliente) {
    condicoesAssinatura.push('s.organization_id = ?');
    parametrosAssinatura.push(filtro.cliente);
  }

  const assinaturas = projecaoForaDoRecorte
    ? []
    : db.query<AssinaturaBruta>(
        `SELECT s.id, s.organization_id, s.periodicidade, s.dia_vencimento,
                s.valor_mensal_centavos, s.proxima_competencia, s.fim_em
           FROM subscriptions s
           JOIN organizations o ON o.id = s.organization_id
          WHERE ${condicoesAssinatura.join(' AND ')}`,
        parametrosAssinatura,
      );

  let comCiclo = 0;
  let ciclosAtrasados = 0;
  for (const assinatura of assinaturas) {
    if (!ePeriodicidadePagamento(assinatura.periodicidade)) {
      throw new Error(
        `Periodicidade desconhecida no banco: ${String(assinatura.periodicidade)}`,
      );
    }
    const mesesDoCiclo = MESES_POR_PERIODICIDADE[assinatura.periodicidade];
    const mensal = Number(assinatura.valor_mensal_centavos);
    let projetouAlgum = false;

    /**
     * Quantos meses este ciclo cobra, pela **mesma** função que a geração de
     * fatura usa (`faturas.ts` chama `mesesDentroDaVigencia` antes de emitir).
     * O último ciclo de um contrato que acaba no meio dele cobra só o que
     * resta: sem isto, um ciclo trimestral com dois meses de vigência pela
     * frente era projetado por três, e a previsão ficava 50% inflada no ciclo
     * final — onze doze avos, em periodicidade anual. Achado da revisão.
     */
    const mesesDe = (competencia: string) =>
      mesesDentroDaVigencia(competencia, mesesDoCiclo, assinatura.fim_em);

    let competencia = assinatura.proxima_competencia as string;

    // Põe o ciclo em dia antes de projetar.
    //
    // `proxima_competencia` pode estar no passado sem nenhum `UPDATE` à mão:
    // ela nasce de `competenciaDe(inicio_em)`, e um contrato com vigência
    // iniciada meses atrás cuja assinatura só foi ativada agora já nasce
    // atrasado de faturamento. Projetar esses ciclos dentro da tabela os
    // colocaria sob um cabeçalho que diz "os próximos meses" e empurraria para
    // fora os meses do fim do horizonte. Eles não somem: viram `ciclosAtrasados`,
    // e a tela diz quantos são. Achado da revisão.
    for (let volta = 0; volta < VOLTAS_MAXIMAS_DE_ATRASO && competencia < de; volta += 1) {
      if (competenciaPassouDaVigencia(competencia, assinatura.fim_em)) break;
      ciclosAtrasados += 1;
      competencia = competenciaSeguinte(competencia, mesesDe(competencia));
    }

    // O teto de voltas é o horizonte em meses: uma assinatura mensal, que é a
    // de passo mais curto, dá no máximo `HORIZONTE_PROJECAO_MESES` ciclos nele.
    for (let volta = 0; volta < HORIZONTE_PROJECAO_MESES; volta += 1) {
      if (competencia > ate) break;
      if (competenciaPassouDaVigencia(competencia, assinatura.fim_em)) break;
      const meses = mesesDe(competencia);
      // Ciclo com valor zero (cortesia acordada em contrato) não some: ele
      // conta como ciclo, e a tela mostra a contagem ao lado do valor.
      const vencimento = vencimentoDaCompetencia(competencia, assinatura.dia_vencimento);
      const linha = linhaDe(vencimento.slice(0, 7));
      linha.projetadoCentavos += mensal * meses;
      linha.ciclos += 1;
      projetouAlgum = true;
      competencia = competenciaSeguinte(competencia, meses);
    }
    if (projetouAlgum) comCiclo += 1;
  }

  const ordenadas = [...linhas.values()].sort((a, b) => a.competencia.localeCompare(b.competencia));
  const totalFaturadoCentavos = ordenadas.reduce((soma, l) => soma + l.faturadoCentavos, 0);
  const totalProjetadoCentavos = ordenadas.reduce((soma, l) => soma + l.projetadoCentavos, 0);

  return {
    hoje,
    de,
    ate,
    linhas: ordenadas,
    totalFaturadoCentavos,
    totalProjetadoCentavos,
    assinaturas: comCiclo,
    semAssinaturaQueProjeta: comCiclo === 0,
    ciclosAtrasados,
    semPrevisao: ordenadas.length === 0 && ciclosAtrasados === 0,
    regra: REGRA_DA_PROJECAO,
    projecaoForaDoRecorte,
  };
}

/**
 * As faturas do recorte, uma por linha, com a situação derivada.
 *
 * Existe para a exportação (tarefa 5.13), que entrega o detalhe por trás dos
 * agregados da tela. Guarda **própria**, não emprestada de quem chama, por
 * D-250: esta função lê receita e CNPJ de todos os clientes, e quem a chamar
 * de um caminho novo passa pelo mesmo portão da tela.
 */
export function faturasDoRelatorio(
  db: Banco,
  ctx: Contexto,
  filtro: FiltroRelatorio,
  agora = new Date(),
): { faturas: FaturaDoRelatorio[]; truncada: boolean; hoje: string } {
  exigirLeituraDeRelatorio(ctx);
  const hoje = dataDoDia(agora);
  const { faturas, truncada } = buscarFaturas(db, filtro, hoje);
  return { faturas, truncada, hoje };
}

/**
 * O que oferecer no seletor de cliente: só quem **tem** fatura. Seletor com
 * 300 clientes dos quais 12 têm fatura é seletor que faz a pessoa procurar o
 * vazio.
 */
export function clientesComRelatorio(
  db: Banco,
  ctx: Contexto,
): Array<{ id: string; rotulo: string }> {
  exigirLeituraDeRelatorio(ctx);
  const linhas = db.query<{ id: string; razao_social: string }>(
    `SELECT DISTINCT o.id, o.razao_social
       FROM invoices i JOIN organizations o ON o.id = i.organization_id
      WHERE i.status IN (${MARCADORES_NA_CARTEIRA}) AND o.excluido_em IS NULL
      ORDER BY o.razao_social COLLATE NOCASE ASC`,
    [...STATUS_FATURA_NA_CARTEIRA],
  );
  return linhas.map((l) => ({ id: l.id, rotulo: l.razao_social }));
}

/**
 * A faixa de meses que o seletor de período oferece: as competências que têm
 * fatura, mais recente primeiro.
 */
export function competenciasComRelatorio(
  db: Banco,
  ctx: Contexto,
): Array<{ valor: string; rotulo: string }> {
  exigirLeituraDeRelatorio(ctx);
  const linhas = db.query<{ competencia: string }>(
    `SELECT DISTINCT i.competencia
       FROM invoices i JOIN organizations o ON o.id = i.organization_id
      WHERE i.status IN (${MARCADORES_NA_CARTEIRA}) AND o.excluido_em IS NULL
      ORDER BY i.competencia DESC`,
    [...STATUS_FATURA_NA_CARTEIRA],
  );
  return linhas.map((l) => ({
    valor: l.competencia,
    rotulo: formatarCompetencia(l.competencia),
  }));
}
