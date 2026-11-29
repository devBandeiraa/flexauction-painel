/**
 * Conciliação financeira, no Painel da Flex (seção 6.5; tarefa 5.11).
 *
 * ---------------------------------------------------------------------------
 * As duas perguntas desta tela
 * ---------------------------------------------------------------------------
 * "O que entrou bate com o que a plataforma registra?" e "o que entrou fora do
 * gateway, como é que eu registro?" A seção 6.5 chama as duas de conciliação, e
 * elas são caminhos diferentes: a primeira **confere**, a segunda **escreve**.
 *
 * ---------------------------------------------------------------------------
 * Via gateway: consulta, nunca cobrança — e estado vazio honesto
 * ---------------------------------------------------------------------------
 * O confronto usa só `consultar` da porta (`lib/integracoes/pagamento`). Ele
 * não cobra, não estorna e não tokeniza nada: conciliar é ato de leitura, e uma
 * tela de conferência que pudesse mover dinheiro seria uma armadilha.
 *
 * Nenhum fornecedor está contratado, então o adaptador em uso é o `dev`, que
 * declara `realizaOperacaoReal: false`. Nesse caso o confronto **não acontece**
 * e devolve `consultado: false` com o motivo — a tela mostra estado vazio
 * honesto e nenhum número. Inventar "0 divergências" ali seria pior que o
 * vazio: diria que a conferência passou, quando ela nem rodou.
 *
 * ---------------------------------------------------------------------------
 * Divergência interna vale sempre, e vem separada
 * ---------------------------------------------------------------------------
 * Três achados saem só dos nossos próprios registros e por isso valem com ou
 * sem gateway: soma da fatura fora dos pagamentos, fatura paga sem pagamento
 * que a sustente, e pagamento que abate em fatura cancelada ou estornada.
 * `eDivergenciaDeConfronto` separa as duas famílias para que achado interno
 * nunca apareça como se o gateway o tivesse apontado.
 *
 * ---------------------------------------------------------------------------
 * Lançamento manual: justificativa, teto do esquema e nada de edição
 * ---------------------------------------------------------------------------
 * O lançamento manual nasce com `origem = 'MANUAL'`, justificativa de dez
 * caracteres ou mais, autor e data — é o que o `CHECK` de `payments` exige, e
 * aqui a recusa chega antes do banco, com a frase que diz o que falta.
 *
 * O abatimento respeita o teto do esquema: a soma do que abate nunca passa do
 * total da fatura. Quando o valor pedido passa do saldo, a recusa **diz quanto
 * é o saldo** em vez de repetir a mensagem do gatilho — e nenhuma mensagem
 * desta borda cita SQL, tabela ou coluna.
 *
 * **Nenhum estorno e nenhum ajuste silencioso.** Este módulo não expõe edição
 * nem remoção de pagamento: o esquema proíbe apagar pagamento que abate, e
 * desfazer é lançamento novo, auditado. Não há função de "corrigir o anterior"
 * aqui, e isso é a decisão, não um esquecimento.
 *
 * ---------------------------------------------------------------------------
 * Guarda, recorte e trilha
 * ---------------------------------------------------------------------------
 * Toda função exportada confere escopo e permissão por conta própria (D-250),
 * nunca emprestada de quem chama. Leitura exige escopo `FLEX` com
 * `financeiro.ler`; escrita, `financeiro.editar`. O recorte por empresa entra
 * no `WHERE` por `?` (D-252), e a escrita resolve a organização por
 * `escopoDeDados` a partir da **fatura** — não do que o formulário mandou.
 *
 * A trilha (autor, data, origem, valor anterior e valor novo da fatura) é
 * gravada **na mesma transação** da escrita que ela descreve.
 */
import { registrarAlteracao, registrarEvento, type Ator, type Origem } from '../../auditoria.ts';
import type { Banco, Parametro } from '../../db/driver.ts';
import { repositorio } from '../../db/repositorio.ts';
import {
  MEIOS_PAGAMENTO,
  STATUS_PAGAMENTO_QUE_ABATE,
  eCompetencia,
  eMeioPagamento,
  formatarCompetencia,
  type MeioPagamento,
  type StatusFatura,
  type StatusPagamento,
} from '../../dominio/financeiro.ts';
import { dataDoDia } from '../../dominio/formato.ts';
import { novoId } from '../../dominio/id.ts';
import {
  GatewayIndisponivelError,
  STATUS_COBRANCA_PARA_PAGAMENTO,
  pareceNumeroDeCartao,
  portaPagamento,
  type PortaPagamento,
} from '../../integracoes/pagamento/index.ts';
import type { Contexto } from '../../tenant/contexto.ts';
import {
  ENTIDADE_FATURA,
  STATUS_FATURA_NA_CARTEIRA,
  exigirEdicaoFinanceira,
  exigirLeituraFinanceira,
  situacaoDaFatura,
} from './contas-a-receber.ts';
import {
  LIMITE_JUSTIFICATIVA_LANCAMENTO,
  MINIMO_JUSTIFICATIVA_LANCAMENTO,
  VALOR_MAXIMO_LANCAMENTO_CENTAVOS,
  eDivergenciaDeConfronto,
  type MotivoSemConfronto,
  type TipoDivergencia,
} from './conciliacao-tipos.ts';
import type { SituacaoCobranca } from './contas-tipos.ts';

export const ENTIDADE_PAGAMENTO = 'payment';

export const ROTA_CONCILIACAO = '/admin/financeiro/conciliacao';

export const ACAO_CONCILIACAO = {
  lancamentoManual: 'pagamento.lancado_manual',
} as const;

/** Status de fatura que ainda aceitam pagamento (os do gatilho do esquema). */
export const STATUS_FATURA_COBRAVEL: readonly StatusFatura[] = [
  'ABERTA',
  'EM_PROCESSAMENTO',
  'VENCIDA',
  'PAGA',
];

const MARCADORES_QUE_ABATEM = STATUS_PAGAMENTO_QUE_ABATE.map(() => '?').join(', ');
const MARCADORES_NA_CARTEIRA = STATUS_FATURA_NA_CARTEIRA.map(() => '?').join(', ');
const MARCADORES_COBRAVEL = STATUS_FATURA_COBRAVEL.map(() => '?').join(', ');

/** Soma dos pagamentos que abatem a fatura, em centavos inteiros. */
const RECEBIDO_SQL = `COALESCE((
  SELECT SUM(p.valor_centavos) FROM payments p
   WHERE p.invoice_id = i.id AND p.organization_id = i.organization_id
     AND p.status IN (${MARCADORES_QUE_ABATEM})
), 0)`;

// ---------------------------------------------------------------------------
// Recorte
// ---------------------------------------------------------------------------

export type FiltroConciliacao = {
  /** `organization_id` do cliente, ou vazio para todos. */
  cliente: string;
  /** Competência `AAAA-MM`, ou vazio para todas. */
  competencia: string;
  /** Fatura escolhida para o lançamento manual, ou vazio. */
  fatura: string;
};

type ValorParametro = string | string[] | undefined;

function primeiro(valor: ValorParametro): string {
  if (Array.isArray(valor)) return (valor[0] ?? '').trim();
  return (valor ?? '').trim();
}

/**
 * Forma de um identificador opaco deste projeto.
 *
 * Rede de sanidade, e **não** a defesa contra injeção — essa é o `?` em toda
 * consulta (D-252). Serve para que lixo colado na URL (`../../etc`, SQL,
 * caminho de arquivo) vire recorte vazio em vez de ir ao banco. O formato é
 * deliberadamente largo: apertá-lo para o tamanho de `novoId` barraria
 * identificadores curtos legítimos, e o que estreita o resultado é o `WHERE`,
 * não este teste.
 */
const ID_PLAUSIVEL = /^[A-Za-z0-9_-]{1,64}$/;

export function filtroDeConciliacao(
  params: Record<string, ValorParametro> = {},
): FiltroConciliacao {
  const competencia = primeiro(params.competencia);
  const cliente = primeiro(params.cliente);
  const fatura = primeiro(params.fatura);
  return {
    // Parâmetro ilegível é ignorado, não recusado: URL colada pela metade abre
    // a tela sem recorte em vez de dar erro em cima de uma lista que existe.
    cliente: ID_PLAUSIVEL.test(cliente) ? cliente : '',
    competencia: eCompetencia(competencia) ? competencia : '',
    fatura: ID_PLAUSIVEL.test(fatura) ? fatura : '',
  };
}

export function urlDeConciliacao(
  filtro: Partial<FiltroConciliacao>,
  caminho = ROTA_CONCILIACAO,
): string {
  const busca = new URLSearchParams();
  if (filtro.cliente) busca.set('cliente', filtro.cliente);
  if (filtro.competencia) busca.set('competencia', filtro.competencia);
  if (filtro.fatura) busca.set('fatura', filtro.fatura);
  const query = busca.toString();
  return query ? `${caminho}?${query}` : caminho;
}

type Condicoes = { sql: string[]; parametros: Parametro[] };

/** Recorte por empresa e competência, sempre por `?` (D-252). */
function condicoes(filtro: FiltroConciliacao): Condicoes {
  const sql: string[] = [];
  const parametros: Parametro[] = [];
  if (filtro.cliente) {
    sql.push('i.organization_id = ?');
    parametros.push(filtro.cliente);
  }
  if (filtro.competencia) {
    sql.push('i.competencia = ?');
    parametros.push(filtro.competencia);
  }
  return { sql, parametros };
}

function statusDaFatura(valor: string): StatusFatura {
  return valor as StatusFatura;
}

// ---------------------------------------------------------------------------
// Fila: faturas a conciliar
// ---------------------------------------------------------------------------

export type LinhaConciliavel = {
  faturaId: string;
  organizationId: string;
  cliente: string;
  numero: string;
  competencia: string;
  competenciaRotulo: string;
  vencimento: string;
  statusFatura: StatusFatura;
  situacao: SituacaoCobranca;
  totalCentavos: number;
  recebidoCentavos: number;
  saldoCentavos: number;
  /** Quantos pagamentos já abatem esta fatura. */
  pagamentos: number;
  /** Quantos deles ainda não foram conferidos. */
  pagamentosSemConciliar: number;
};

/** Teto de linhas da fila. Exposto em `truncado`: corte silencioso mente. */
export const TETO_FILA = 500;

export type FilaDeConciliacao = {
  linhas: LinhaConciliavel[];
  /** Soma dos saldos das linhas exibidas, em centavos. */
  saldoCentavos: number;
  truncado: boolean;
  /** `true` quando não existe fatura nenhuma na carteira, sem recorte algum. */
  carteiraVazia: boolean;
};

type LinhaBrutaFila = {
  id: string;
  organization_id: string;
  cliente: string;
  numero: string;
  competencia: string;
  vencimento_em: string;
  status: string;
  valor_total_centavos: number;
  valor_pago_centavos: number;
  recebido_centavos: number;
  pagamentos: number;
  pagamentos_sem_conciliar: number;
};

/**
 * A fila: faturas cobráveis com saldo a receber, mais velha primeiro.
 *
 * Só o que ainda tem saldo, porque esta tela existe para fechar conta aberta.
 * Fatura quitada sai da fila e continua nas contas a receber — a lista completa
 * é a da tarefa 5.10, e repeti-la aqui faria duas telas dizerem a mesma coisa.
 */
export function filaDeConciliacao(
  db: Banco,
  ctx: Contexto,
  filtro: FiltroConciliacao,
  hoje = dataDoDia(new Date()),
): FilaDeConciliacao {
  exigirLeituraFinanceira(ctx);

  const { sql, parametros } = condicoes(filtro);
  const onde = [
    `i.status IN (${MARCADORES_COBRAVEL})`,
    'o.excluido_em IS NULL',
    ...sql,
    /**
     * O saldo é recortado **no `WHERE`**, e não depois do `LIMIT`.
     *
     * Já esteve depois, em TypeScript, e era um defeito sério: `PAGA` está em
     * `STATUS_FATURA_COBRAVEL`, a ordem é por vencimento crescente, e as
     * faturas mais antigas são justamente as já quitadas. Quinhentas delas
     * ocupavam as vagas do `LIMIT`, a fila voltava vazia havendo saldo a
     * receber, e a tela afirmava "todas já receberam o valor inteiro" — uma
     * frase falsa sobre dinheiro. Achado da revisão da tarefa 5.11.
     */
    `i.valor_total_centavos > ${RECEBIDO_SQL}`,
  ];

  const linhasBrutas = db.query<LinhaBrutaFila>(
    `SELECT i.id, i.organization_id, o.razao_social AS cliente, i.numero, i.competencia,
            i.vencimento_em, i.status, i.valor_total_centavos, i.valor_pago_centavos,
            ${RECEBIDO_SQL} AS recebido_centavos,
            (SELECT COUNT(*) FROM payments p
              WHERE p.invoice_id = i.id AND p.organization_id = i.organization_id
                AND p.status IN (${MARCADORES_QUE_ABATEM})) AS pagamentos,
            (SELECT COUNT(*) FROM payments p
              WHERE p.invoice_id = i.id AND p.organization_id = i.organization_id
                AND p.status IN (${MARCADORES_QUE_ABATEM})
                AND p.conciliado_em IS NULL) AS pagamentos_sem_conciliar
       FROM invoices i
       JOIN organizations o ON o.id = i.organization_id
      WHERE ${onde.join(' AND ')}
      ORDER BY i.vencimento_em ASC, i.numero ASC
      LIMIT ?`,
    [
      ...STATUS_PAGAMENTO_QUE_ABATE,
      ...STATUS_PAGAMENTO_QUE_ABATE,
      ...STATUS_PAGAMENTO_QUE_ABATE,
      ...STATUS_FATURA_COBRAVEL,
      ...parametros,
      ...STATUS_PAGAMENTO_QUE_ABATE,
      TETO_FILA + 1,
    ],
  );

  const truncado = linhasBrutas.length > TETO_FILA;
  const linhas = linhasBrutas.slice(0, TETO_FILA).map<LinhaConciliavel>((bruta) => {
    // O `WHERE` já garantiu saldo positivo: aqui só se calcula.
    const saldo = bruta.valor_total_centavos - bruta.recebido_centavos;
    return (
      {
        faturaId: bruta.id,
        organizationId: bruta.organization_id,
        cliente: bruta.cliente,
        numero: bruta.numero,
        competencia: bruta.competencia,
        competenciaRotulo: formatarCompetencia(bruta.competencia),
        vencimento: bruta.vencimento_em,
        statusFatura: statusDaFatura(bruta.status),
        situacao: situacaoDaFatura(
          {
            status: statusDaFatura(bruta.status),
            vencimentoEm: bruta.vencimento_em,
            totalCentavos: bruta.valor_total_centavos,
            recebidoCentavos: bruta.recebido_centavos,
          },
          hoje,
        ),
        totalCentavos: bruta.valor_total_centavos,
        recebidoCentavos: bruta.recebido_centavos,
        saldoCentavos: saldo,
        pagamentos: bruta.pagamentos,
        pagamentosSemConciliar: bruta.pagamentos_sem_conciliar,
      }
    );
  });

  return {
    linhas,
    saldoCentavos: linhas.reduce((soma, linha) => soma + linha.saldoCentavos, 0),
    truncado,
    carteiraVazia: carteiraVazia(db),
  };
}

/** Existe fatura na carteira, em qualquer empresa? Separa "vazio" de "sem recorte". */
function carteiraVazia(db: Banco): boolean {
  const linha = db.one<{ existe: number }>(
    `SELECT EXISTS (SELECT 1 FROM invoices WHERE status IN (${MARCADORES_NA_CARTEIRA})) AS existe`,
    [...STATUS_FATURA_NA_CARTEIRA],
  );
  return !linha || linha.existe === 0;
}

// ---------------------------------------------------------------------------
// Divergências
// ---------------------------------------------------------------------------

export type Divergencia = {
  tipo: TipoDivergencia;
  faturaId: string;
  organizationId: string;
  cliente: string;
  numeroFatura: string;
  competencia: string;
  competenciaRotulo: string;
  /** Pagamento envolvido, quando a divergência é de um pagamento. */
  pagamentoId: string | null;
  /** O que a plataforma registra, em centavos. */
  registradoCentavos: number;
  /** O que a outra ponta diz, em centavos. Nulo quando não há número do outro lado. */
  esperadoCentavos: number | null;
  /** Uma frase com o fato, sem SQL e sem nome de coluna. */
  detalhe: string;
};

type LinhaBrutaDivergencia = {
  id: string;
  organization_id: string;
  cliente: string;
  numero: string;
  competencia: string;
  status: string;
  valor_total_centavos: number;
  valor_pago_centavos: number;
  recebido_centavos: number;
  pagamentos_que_abatem: number;
};

function baseDaDivergencia(bruta: LinhaBrutaDivergencia) {
  return {
    faturaId: bruta.id,
    organizationId: bruta.organization_id,
    cliente: bruta.cliente,
    numeroFatura: bruta.numero,
    competencia: bruta.competencia,
    competenciaRotulo: formatarCompetencia(bruta.competencia),
  };
}

/**
 * Divergências que saem dos nossos próprios registros.
 *
 * Valem com ou sem gateway contratado, e é por isso que elas existem em função
 * separada: são fato nosso, não telemetria de fornecedor.
 *
 * A classificação é feita aqui, em TypeScript, e não em três consultas: uma
 * fatura marcada como paga sem nenhum pagamento tem a soma divergente **e** o
 * pagamento faltando, e reportar as duas coisas faria a tela listar o mesmo
 * problema duas vezes com nomes diferentes. O achado específico ganha.
 */
export function divergenciasInternas(
  db: Banco,
  ctx: Contexto,
  filtro: FiltroConciliacao,
): Divergencia[] {
  exigirLeituraFinanceira(ctx);

  const { sql, parametros } = condicoes(filtro);
  // Aqui a carteira inclui `CANCELADA`, que a fila não inclui: pagamento que
  // abate em fatura cancelada é exatamente um dos achados.
  const onde = ['o.excluido_em IS NULL', "i.status <> 'RASCUNHO'", ...sql];

  const brutas = db.query<LinhaBrutaDivergencia>(
    `SELECT i.id, i.organization_id, o.razao_social AS cliente, i.numero, i.competencia,
            i.status, i.valor_total_centavos, i.valor_pago_centavos,
            ${RECEBIDO_SQL} AS recebido_centavos,
            (SELECT COUNT(*) FROM payments p
              WHERE p.invoice_id = i.id AND p.organization_id = i.organization_id
                AND p.status IN (${MARCADORES_QUE_ABATEM})) AS pagamentos_que_abatem
       FROM invoices i
       JOIN organizations o ON o.id = i.organization_id
      WHERE ${onde.join(' AND ')}
      ORDER BY i.competencia DESC, i.numero ASC`,
    [...STATUS_PAGAMENTO_QUE_ABATE, ...STATUS_PAGAMENTO_QUE_ABATE, ...parametros],
  );

  const achados: Divergencia[] = [];

  for (const bruta of brutas) {
    const base = baseDaDivergencia(bruta);
    const status = statusDaFatura(bruta.status);
    const encerrada = status === 'CANCELADA' || status === 'ESTORNADA';

    if (encerrada && bruta.pagamentos_que_abatem > 0) {
      const quantos = bruta.pagamentos_que_abatem;
      achados.push({
        ...base,
        tipo: 'PAGAMENTO_EM_FATURA_ENCERRADA',
        pagamentoId: null,
        registradoCentavos: bruta.recebido_centavos,
        esperadoCentavos: 0,
        detalhe:
          `A fatura ${bruta.numero} está ${status === 'CANCELADA' ? 'cancelada' : 'estornada'} e ` +
          `ainda tem ${quantos} pagamento${quantos === 1 ? '' : 's'} abatendo nela.`,
      });
      continue;
    }

    if (status === 'PAGA' && bruta.pagamentos_que_abatem === 0) {
      achados.push({
        ...base,
        tipo: 'PAGO_SEM_PAGAMENTO',
        pagamentoId: null,
        registradoCentavos: bruta.valor_pago_centavos,
        esperadoCentavos: 0,
        detalhe:
          `A fatura ${bruta.numero} está marcada como paga e nenhum pagamento foi registrado ` +
          'nela.',
      });
      continue;
    }

    if (bruta.valor_pago_centavos !== bruta.recebido_centavos) {
      achados.push({
        ...base,
        tipo: 'SOMA_DIVERGENTE',
        pagamentoId: null,
        registradoCentavos: bruta.valor_pago_centavos,
        esperadoCentavos: bruta.recebido_centavos,
        detalhe:
          `A fatura ${bruta.numero} registra um valor pago diferente da soma dos pagamentos que ` +
          'abatem nela.',
      });
    }
  }

  return achados;
}

// ---------------------------------------------------------------------------
// Confronto com o gateway
// ---------------------------------------------------------------------------

export type ResultadoConfronto = {
  /** Nome do adaptador em uso, ex.: `dev`. */
  adaptador: string;
  realizaOperacaoReal: boolean;
  /** `false` quando nada foi confrontado. Aí `motivo` diz por quê. */
  consultado: boolean;
  motivo: MotivoSemConfronto | null;
  /** Quantos pagamentos foram efetivamente consultados no fornecedor. */
  conferidos: number;
  truncado: boolean;
  divergencias: Divergencia[];
};

/** Teto de consultas por confronto. Exposto em `truncado`. */
export const TETO_CONFRONTO = 200;

type LinhaBrutaPagamento = {
  pagamento_id: string;
  gateway_pagamento_id: string;
  status: string;
  valor_centavos: number;
  fatura_id: string;
  organization_id: string;
  cliente: string;
  numero: string;
  competencia: string;
};

/**
 * Confronta os pagamentos de origem `GATEWAY` com o que o fornecedor diz.
 *
 * Só `consultar`: nada aqui cobra, estorna ou tokeniza. Com adaptador que não
 * realiza operação real — hoje o `dev`, único que existe — a função devolve
 * `consultado: false` e lista vazia. Ela **não** devolve "nenhuma divergência":
 * a diferença entre "conferi e está certo" e "não há como conferir" é a
 * diferença entre uma tela honesta e uma tela que mente devagar.
 */
export async function confrontarComGateway(
  db: Banco,
  ctx: Contexto,
  filtro: FiltroConciliacao,
  porta: PortaPagamento = portaPagamento(),
): Promise<ResultadoConfronto> {
  exigirLeituraFinanceira(ctx);

  const base = {
    adaptador: porta.adaptador,
    realizaOperacaoReal: porta.realizaOperacaoReal,
    conferidos: 0,
    truncado: false,
    divergencias: [] as Divergencia[],
  };

  if (!porta.realizaOperacaoReal) {
    return { ...base, consultado: false, motivo: 'SEM_ADAPTADOR_REAL' };
  }

  const { sql, parametros } = condicoes(filtro);
  const onde = [
    "p.origem = 'GATEWAY'",
    'p.gateway_pagamento_id IS NOT NULL',
    'o.excluido_em IS NULL',
    ...sql,
  ];

  const pagamentos = db.query<LinhaBrutaPagamento>(
    `SELECT p.id AS pagamento_id, p.gateway_pagamento_id, p.status, p.valor_centavos,
            i.id AS fatura_id, i.organization_id, o.razao_social AS cliente, i.numero,
            i.competencia
       FROM payments p
       JOIN invoices i ON i.id = p.invoice_id AND i.organization_id = p.organization_id
       JOIN organizations o ON o.id = i.organization_id
      WHERE ${onde.join(' AND ')}
      ORDER BY p.criado_em DESC, p.id ASC
      LIMIT ?`,
    [...parametros, TETO_CONFRONTO + 1],
  );

  if (pagamentos.length === 0) {
    return { ...base, consultado: true, motivo: 'SEM_PAGAMENTO_DE_GATEWAY' };
  }

  const truncado = pagamentos.length > TETO_CONFRONTO;
  const aConferir = pagamentos.slice(0, TETO_CONFRONTO);
  const divergencias: Divergencia[] = [];
  let conferidos = 0;

  for (const linha of aConferir) {
    let doGateway;
    try {
      doGateway = await porta.consultar(linha.gateway_pagamento_id);
    } catch (erro) {
      if (erro instanceof GatewayIndisponivelError) {
        // Metade de uma conferência não é conferência: o que já saiu é
        // descartado e a tela diz que nada foi confrontado.
        return { ...base, consultado: false, motivo: 'GATEWAY_INDISPONIVEL' };
      }
      throw erro;
    }
    conferidos += 1;

    const dados = {
      faturaId: linha.fatura_id,
      organizationId: linha.organization_id,
      cliente: linha.cliente,
      numeroFatura: linha.numero,
      competencia: linha.competencia,
      competenciaRotulo: formatarCompetencia(linha.competencia),
      pagamentoId: linha.pagamento_id,
    };

    if (!doGateway) {
      divergencias.push({
        ...dados,
        tipo: 'AUSENTE_NO_GATEWAY',
        registradoCentavos: linha.valor_centavos,
        esperadoCentavos: null,
        detalhe:
          `O pagamento da fatura ${linha.numero} tem identificador de gateway que o fornecedor ` +
          'não encontra.',
      });
      continue;
    }

    if (doGateway.valorCentavos !== linha.valor_centavos) {
      divergencias.push({
        ...dados,
        tipo: 'VALOR_DIFERENTE',
        registradoCentavos: linha.valor_centavos,
        esperadoCentavos: doGateway.valorCentavos,
        detalhe: `O gateway e a plataforma discordam do valor do pagamento da fatura ${linha.numero}.`,
      });
      continue;
    }

    const esperado = STATUS_COBRANCA_PARA_PAGAMENTO[doGateway.status];
    const registrado = linha.status as StatusPagamento;
    // `null` é cobrança recusada ou cancelada: nenhum pagamento deveria
    // existir. `PARCIAL` casa com `RECEBIDO` do gateway, porque parcial é
    // leitura da fatura e o gateway só conhece a cobrança dele.
    const combina =
      esperado === null
        ? false
        : esperado === registrado || (esperado === 'RECEBIDO' && registrado === 'PARCIAL');

    if (!combina) {
      divergencias.push({
        ...dados,
        tipo: 'SITUACAO_DIFERENTE',
        registradoCentavos: linha.valor_centavos,
        esperadoCentavos: doGateway.valorCentavos,
        detalhe:
          `O gateway informa a cobrança da fatura ${linha.numero} em outra situação que não a ` +
          'registrada aqui.',
      });
    }
  }

  return {
    ...base,
    consultado: true,
    motivo: null,
    conferidos,
    truncado,
    divergencias: divergencias.filter((d) => eDivergenciaDeConfronto(d.tipo)),
  };
}

// ---------------------------------------------------------------------------
// Fatura escolhida para o lançamento
// ---------------------------------------------------------------------------

export type FaturaParaLancamento = {
  faturaId: string;
  organizationId: string;
  cliente: string;
  numero: string;
  competencia: string;
  competenciaRotulo: string;
  vencimento: string;
  statusFatura: StatusFatura;
  totalCentavos: number;
  recebidoCentavos: number;
  saldoCentavos: number;
  /** Pagamentos já lançados, do mais recente para o mais antigo. */
  historico: Array<{
    id: string;
    status: StatusPagamento;
    valorCentavos: number;
    meio: MeioPagamento;
    origem: 'GATEWAY' | 'MANUAL';
    recebidoEm: string | null;
    justificativa: string | null;
    autor: string | null;
  }>;
};

/**
 * A fatura escolhida, com saldo e histórico.
 *
 * O histórico vem junto de propósito: lançar pagamento sem ver o que já entrou
 * é como se lança o mesmo pagamento duas vezes.
 */
export function faturaParaLancamento(
  db: Banco,
  ctx: Contexto,
  faturaId: string,
): FaturaParaLancamento | null {
  exigirLeituraFinanceira(ctx);
  if (!ID_PLAUSIVEL.test(faturaId)) return null;

  const bruta = db.one<{
    id: string;
    organization_id: string;
    cliente: string;
    numero: string;
    competencia: string;
    vencimento_em: string;
    status: string;
    valor_total_centavos: number;
    recebido_centavos: number;
  }>(
    `SELECT i.id, i.organization_id, o.razao_social AS cliente, i.numero, i.competencia,
            i.vencimento_em, i.status, i.valor_total_centavos,
            ${RECEBIDO_SQL} AS recebido_centavos
       FROM invoices i
       JOIN organizations o ON o.id = i.organization_id
      WHERE i.id = ? AND o.excluido_em IS NULL AND i.status IN (${MARCADORES_COBRAVEL})`,
    [...STATUS_PAGAMENTO_QUE_ABATE, faturaId, ...STATUS_FATURA_COBRAVEL],
  );
  if (!bruta) return null;

  const historico = db.query<{
    id: string;
    status: string;
    valor_centavos: number;
    meio: string;
    origem: string;
    recebido_em: string | null;
    justificativa: string | null;
    autor: string | null;
  }>(
    `SELECT p.id, p.status, p.valor_centavos, p.meio, p.origem, p.recebido_em,
            p.justificativa, u.nome AS autor
       FROM payments p
       LEFT JOIN users u ON u.id = p.registrado_por_user_id
      WHERE p.invoice_id = ? AND p.organization_id = ?
      ORDER BY p.criado_em DESC, p.id ASC`,
    [faturaId, bruta.organization_id],
  );

  return {
    faturaId: bruta.id,
    organizationId: bruta.organization_id,
    cliente: bruta.cliente,
    numero: bruta.numero,
    competencia: bruta.competencia,
    competenciaRotulo: formatarCompetencia(bruta.competencia),
    vencimento: bruta.vencimento_em,
    statusFatura: statusDaFatura(bruta.status),
    totalCentavos: bruta.valor_total_centavos,
    recebidoCentavos: bruta.recebido_centavos,
    saldoCentavos: bruta.valor_total_centavos - bruta.recebido_centavos,
    historico: historico.map((h) => ({
      id: h.id,
      status: h.status as StatusPagamento,
      valorCentavos: h.valor_centavos,
      meio: h.meio as MeioPagamento,
      origem: h.origem as 'GATEWAY' | 'MANUAL',
      recebidoEm: h.recebido_em,
      justificativa: h.justificativa,
      autor: h.autor,
    })),
  };
}

// ---------------------------------------------------------------------------
// Lançamento manual
// ---------------------------------------------------------------------------

export type EntradaLancamento = {
  fatura: string;
  /** Já convertido por `reaisParaCentavos`, que devolve `'invalido'` e `null`. */
  valorCentavos: number | null | 'invalido';
  meio: string;
  recebidoEm: string;
  justificativa: string;
};

export type MotivoRecusaLancamento =
  | 'campos'
  | 'fatura_inexistente'
  | 'fatura_quitada'
  | 'acima_do_saldo';

export type ResultadoLancamento =
  | {
      ok: true;
      pagamentoId: string;
      numeroFatura: string;
      valorCentavos: number;
      saldoRestanteCentavos: number;
      faturaQuitada: boolean;
    }
  | {
      ok: false;
      motivo: MotivoRecusaLancamento;
      campos?: Record<string, string>;
      /** Saldo da fatura, para a recusa dizer quanto cabe. */
      saldoCentavos?: number;
    };

export const MENSAGEM_RECUSA_LANCAMENTO: Record<MotivoRecusaLancamento, string> = {
  campos: 'Confira os campos marcados abaixo.',
  fatura_inexistente:
    'Esta fatura não existe mais, não está apresentada ou foi cancelada. Volte à fila e escolha ' +
    'outra.',
  fatura_quitada:
    'Esta fatura já recebeu o valor inteiro. Nada mais entra nela: devolução se trata por ' +
    'estorno, não por lançamento.',
  acima_do_saldo: 'O valor passa do que falta nesta fatura.',
};

const DATA_CIVIL = /^\d{4}-\d{2}-\d{2}$/;

function eDataCivil(valor: string): boolean {
  if (!DATA_CIVIL.test(valor)) return false;
  const data = new Date(`${valor}T00:00:00.000Z`);
  return !Number.isNaN(data.getTime()) && data.toISOString().slice(0, 10) === valor;
}

type Validado = {
  valorCentavos: number;
  meio: MeioPagamento;
  recebidoEm: string;
  justificativa: string;
};

/** Valida campo por campo e devolve o nome do campo com a frase do problema. */
function validarLancamento(
  entrada: EntradaLancamento,
  hoje: string,
): { ok: true; dados: Validado } | { ok: false; campos: Record<string, string> } {
  const campos: Record<string, string> = {};

  const valor = entrada.valorCentavos;
  if (valor === null) campos.valor = 'Informe o valor que entrou.';
  else if (valor === 'invalido') campos.valor = 'Valor não reconhecido. Use o formato 1.234,56.';
  else if (!Number.isInteger(valor)) campos.valor = 'O valor tem de chegar em centavos inteiros.';
  else if (valor <= 0) campos.valor = 'O valor tem de ser maior que zero.';
  else if (valor > VALOR_MAXIMO_LANCAMENTO_CENTAVOS) {
    campos.valor = 'Valor acima do teto de R$ 1.000.000,00 por lançamento.';
  }

  if (!entrada.meio) campos.meio = 'Escolha por onde o dinheiro entrou.';
  else if (!eMeioPagamento(entrada.meio)) campos.meio = 'Meio de recebimento desconhecido.';

  const data = entrada.recebidoEm.trim();
  if (!data) campos.recebido_em = 'Informe a data em que o dinheiro entrou.';
  else if (!eDataCivil(data)) campos.recebido_em = 'Data inválida. Use o seletor de data.';
  else if (data > hoje) campos.recebido_em = 'A data não pode estar no futuro.';

  const justificativa = entrada.justificativa.trim();
  if (!justificativa) {
    campos.justificativa =
      'A justificativa é obrigatória: lançamento manual sem explicação não se concilia depois.';
  } else if (justificativa.length < MINIMO_JUSTIFICATIVA_LANCAMENTO) {
    campos.justificativa =
      `Escreva ao menos ${MINIMO_JUSTIFICATIVA_LANCAMENTO} caracteres dizendo de onde veio o ` +
      'dinheiro.';
  } else if (justificativa.length > LIMITE_JUSTIFICATIVA_LANCAMENTO) {
    campos.justificativa = `Use no máximo ${LIMITE_JUSTIFICATIVA_LANCAMENTO} caracteres.`;
  } else if (pareceNumeroDeCartao(justificativa)) {
    // Texto livre do operador que vai cru para a trilha append-only: número de
    // cartão não entra, nem por engano (achado da revisão do portão da fase 5;
    // a última trava é o gatilho da migração 103).
    campos.justificativa =
      'A justificativa tem uma sequência longa de dígitos, parecida com um número de cartão. ' +
      'Dado de cartão não se guarda aqui: cite o comprovante por outro identificador.';
  }

  if (Object.keys(campos).length > 0) return { ok: false, campos };

  return {
    ok: true,
    dados: {
      valorCentavos: valor as number,
      meio: entrada.meio as MeioPagamento,
      recebidoEm: data,
      justificativa,
    },
  };
}

/**
 * Registra um pagamento que entrou fora do gateway (seção 6.5).
 *
 * Tudo em uma transação: o pagamento, a soma nova da fatura, a quitação quando
 * for o caso e a trilha com autor, data, origem, valor anterior e valor novo.
 * Se qualquer passo falhar, nada fica — inclusive a trilha, que é o que o teste
 * de rollback prova.
 */
export function lancarPagamentoManual(
  db: Banco,
  ctx: Contexto,
  entrada: EntradaLancamento,
  escrita: { ator: Ator; origem: Origem; agora?: Date },
): ResultadoLancamento {
  exigirEdicaoFinanceira(ctx);

  const agora = escrita.agora ?? new Date();
  const iso = agora.toISOString();
  const hoje = dataDoDia(agora);

  const validacao = validarLancamento(entrada, hoje);
  if (!validacao.ok) return { ok: false, motivo: 'campos', campos: validacao.campos };
  const dados = validacao.dados;

  if (!ID_PLAUSIVEL.test(entrada.fatura)) return { ok: false, motivo: 'fatura_inexistente' };

  const fatura = db.one<{
    id: string;
    organization_id: string;
    numero: string;
    status: string;
    status_em: string;
    valor_total_centavos: number;
    valor_pago_centavos: number;
    recebido_centavos: number;
  }>(
    /**
     * As **duas** leituras do que já entrou, e elas não são a mesma coisa.
     *
     * `recebido_centavos` é a soma dos pagamentos que abatem, e é ela que
     * decide o saldo. `valor_pago_centavos` é o que a coluna da fatura diz —
     * e as duas divergem justamente nos achados `SOMA_DIVERGENTE` e
     * `PAGO_SEM_PAGAMENTO`, que são o que esta tela existe para reparar. A
     * trilha tem de registrar o valor **da coluna** antes e depois, senão ela
     * afirma uma alteração que não houve e esconde que a coluna já estava
     * errada. Achado da revisão da tarefa 5.11.
     */
    `SELECT i.id, i.organization_id, i.numero, i.status, i.status_em, i.valor_total_centavos,
            i.valor_pago_centavos,
            ${RECEBIDO_SQL} AS recebido_centavos
       FROM invoices i
       JOIN organizations o ON o.id = i.organization_id
      WHERE i.id = ? AND o.excluido_em IS NULL AND i.status IN (${MARCADORES_COBRAVEL})`,
    [...STATUS_PAGAMENTO_QUE_ABATE, entrada.fatura, ...STATUS_FATURA_COBRAVEL],
  );
  if (!fatura) return { ok: false, motivo: 'fatura_inexistente' };

  // A empresa sai da **fatura**, nunca do formulário, e passa por
  // `escopoDeDados`: sessão fora do escopo levanta antes de qualquer escrita.
  const repo = repositorio(db, ctx);
  const orgId = repo.organizacaoDe(fatura.organization_id);

  const saldo = fatura.valor_total_centavos - fatura.recebido_centavos;
  if (saldo <= 0) return { ok: false, motivo: 'fatura_quitada', saldoCentavos: 0 };
  if (dados.valorCentavos > saldo) {
    return { ok: false, motivo: 'acima_do_saldo', saldoCentavos: saldo };
  }

  const pagoDepois = fatura.recebido_centavos + dados.valorCentavos;
  const quita = pagoDepois >= fatura.valor_total_centavos;
  const statusAnterior = statusDaFatura(fatura.status);
  const vaiQuitar = quita && statusAnterior !== 'PAGA';

  /**
   * `status_em` nunca pode ser anterior nem igual ao atual
   * (`trg_invoices_transicao`). Fatura aberta e quitada no mesmo instante é
   * raro em produção e comum em teste, e um milissegundo à frente é mais
   * honesto que uma transação abortada pelo banco no meio da conciliação.
   */
  const statusEm = new Date(
    Math.max(agora.getTime(), Date.parse(fatura.status_em) + 1),
  ).toISOString();

  return db.transacao<ResultadoLancamento>(() => {
    const pagamentoId = novoId('pay');

    repo.inserir(
      'payments',
      {
        id: pagamentoId,
        invoice_id: fatura.id,
        // `RECEBIDO` quando este lançamento fecha a fatura; `PARCIAL` quando
        // ainda sobra saldo. Os dois abatem — a diferença é o que a linha diz
        // a quem lê o histórico.
        status: quita ? 'RECEBIDO' : 'PARCIAL',
        valor_centavos: dados.valorCentavos,
        meio: dados.meio,
        origem: 'MANUAL',
        justificativa: dados.justificativa,
        registrado_por_user_id: ctx.userId,
        // Meio-dia UTC: a data civil que a pessoa digitou não escorrega para o
        // dia anterior em nenhum fuso do Brasil.
        recebido_em: `${dados.recebidoEm}T12:00:00.000Z`,
        // Lançamento manual nasce conciliado: ele **é** o ato de conferência.
        conciliado_em: iso,
        criado_em: iso,
        atualizado_em: iso,
      },
      orgId,
    );

    // A soma vai junto com a quitação, numa escrita só: o gatilho confere a
    // soma contra os pagamentos daquele instante, e `PAGA` exige `pago_em` e
    // soma cheia na mesma linha.
    repo.atualizar(
      'invoices',
      fatura.id,
      {
        valor_pago_centavos: pagoDepois,
        atualizado_em: iso,
        ...(vaiQuitar ? { status: 'PAGA', status_em: statusEm, pago_em: iso } : {}),
      },
      orgId,
    );

    registrarEvento(
      db,
      {
        ator: escrita.ator,
        origem: escrita.origem,
        organizationId: orgId,
        acao: ACAO_CONCILIACAO.lancamentoManual,
        entidade: ENTIDADE_PAGAMENTO,
        entidadeId: pagamentoId,
        campo: 'valor_centavos',
        // O pagamento não existia: o anterior é zero, não `null`. Dinheiro que
        // não havia é zero (mesma regra da cobrança avulsa).
        valorAnterior: 0,
        valorNovo: dados.valorCentavos,
        detalhe: {
          faturaId: fatura.id,
          numeroFatura: fatura.numero,
          meio: dados.meio,
          origem: 'MANUAL',
          recebidoEm: dados.recebidoEm,
          justificativa: dados.justificativa,
        },
      },
      agora,
    );

    registrarAlteracao(
      db,
      {
        ator: escrita.ator,
        origem: escrita.origem,
        organizationId: orgId,
        acao: ACAO_CONCILIACAO.lancamentoManual,
        entidade: ENTIDADE_FATURA,
        entidadeId: fatura.id,
        // O valor que estava **na coluna**, não a soma dos pagamentos.
        antes: { valor_pago_centavos: fatura.valor_pago_centavos, status: statusAnterior },
        depois: {
          valor_pago_centavos: pagoDepois,
          status: vaiQuitar ? 'PAGA' : statusAnterior,
        },
      },
      agora,
    );

    return {
      ok: true,
      pagamentoId,
      numeroFatura: fatura.numero,
      valorCentavos: dados.valorCentavos,
      saldoRestanteCentavos: fatura.valor_total_centavos - pagoDepois,
      faturaQuitada: quita,
    };
  });
}

/** Meios oferecidos no lançamento manual. Cartão sai: cartão passa pelo gateway. */
export const MEIOS_LANCAMENTO_MANUAL: readonly MeioPagamento[] = MEIOS_PAGAMENTO.filter(
  (meio) => meio !== 'CARTAO',
);
