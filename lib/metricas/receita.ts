/**
 * Indicadores de receita do dashboard executivo (seção 6.1; tarefa 7.2).
 *
 * MRR, ARR, receita de implantação, receita adicional, receita prevista, contas
 * a receber, valores vencidos e inadimplência.
 *
 * ---------------------------------------------------------------------------
 * Nenhuma regra de dinheiro nova
 * ---------------------------------------------------------------------------
 * Este módulo **não** sabe o que é "vencido", "em aberto", "recebido" nem
 * "assinatura que cobra": ele pede esses números a quem já os define —
 * `lib/financeiro/interno/relatorios.ts` (agregados e inadimplência),
 * `previsaoDeRecebimento` (o que está a vencer e o que o contrato projeta) e
 * `ticketMedioDaCarteira` (a soma das mensalidades que cobram hoje, que é o
 * MRR). Escrever aqui um segundo `WHERE` de "vencido" seria a forma mais
 * rápida de o dashboard passar a discordar da tela de contas a receber na
 * reunião em que as duas são abertas lado a lado.
 *
 * O único número derivado é o ARR, e ele é MRR × 12 por definição contábil de
 * receita recorrente anualizada — não é projeção de crescimento, não lê
 * tendência nenhuma e a tela diz a conta com palavras.
 *
 * ---------------------------------------------------------------------------
 * Realizado e projetado nunca se somam
 * ---------------------------------------------------------------------------
 * `receitaPrevista` tem dois campos separados, com a mesma disciplina de
 * `relatorios.ts`: `aVencerCentavos` é fatura que existe e ainda não venceu, e
 * `projetadoCentavos` é ciclo de assinatura que ainda não virou fatura. Não há
 * nesta API nenhuma função que devolva a soma dos dois, e a tela mostra os dois
 * rotulados. É a regra que impede uma previsão de ser lida como caixa.
 *
 * ---------------------------------------------------------------------------
 * Guarda própria, mais exigente que a da carteira
 * ---------------------------------------------------------------------------
 * Toda função exportada chama `exigirLeituraDeReceita`, que é o **mesmo**
 * portão dos relatórios financeiros (escopo `FLEX` + `financeiro.ler` +
 * `relatorio.ler`), e nenhuma confia na guarda de quem chama (D-250). O que
 * esta superfície mostra é a receita da Flex inteira, então ela é mais fechada
 * que a carteira: quem tem só `relatorio.ler` (o papel comercial) vê a
 * carteira e recebe aqui o bloco indisponível com o motivo escrito, nunca um
 * zero que mentiria sobre a receita.
 *
 * Como a visão é, por natureza, de todas as organizações, o filtro não é um
 * `organization_id` no `WHERE` — é o escopo `FLEX`, que `exigirEscopo` recusa
 * para qualquer sessão de cliente antes de a consulta existir. Empresa excluída
 * logicamente fica fora pelas consultas de `relatorios.ts` (D-252).
 */
import type { Banco } from '../db/driver.ts';
import type { Contexto } from '../tenant/contexto.ts';
import { exigirEscopo, pode } from '../auth/rbac.ts';
import { competenciaDe } from '../financeiro/derivacao.ts';
import { competenciaSeguinte } from '../financeiro/ciclo-fatura.ts';
import {
  ROTULO_TIPO_RECEITA,
  STATUS_ASSINATURA_QUE_COBRA,
  type TipoReceita,
} from '../dominio/financeiro.ts';
import { dataDoDia } from '../dominio/formato.ts';
import {
  exigirLeituraDeRelatorio,
  previsaoDeRecebimento,
  relatorioFinanceiro,
  type FiltroRelatorio,
  type LinhaInadimplenciaCliente,
} from '../financeiro/interno/relatorios.ts';
import { REGRA_DA_PROJECAO } from '../financeiro/interno/relatorios-tipos.ts';
import { PERMISSAO_LEITURA_FINANCEIRA, type BlocoExecutivo } from './carteira.ts';

export { PERMISSAO_LEITURA_FINANCEIRA } from './carteira.ts';

/**
 * O portão desta superfície. É o dos relatórios financeiros, importado e não
 * reescrito: dois portões para o mesmo dado divergem na primeira mudança de
 * papel.
 */
export function exigirLeituraDeReceita(ctx: Contexto): void {
  exigirLeituraDeRelatorio(ctx);
}

/** Quantos meses a janela de receita realizada cobre. Um ano fechado. */
export const MESES_DA_RECEITA = 12;

/** Os tipos de receita que a seção 6.1 chama de "receita adicional". */
export const TIPOS_RECEITA_ADICIONAL: readonly TipoReceita[] = [
  'INTEGRACAO',
  'SERVICO_ADICIONAL',
  'INFRAESTRUTURA',
  'MULTA_OU_JUROS',
  'OUTRO',
];

/**
 * O tipo que a seção 6.1 chama de "receita de implantação". Um só, e separado
 * do adicional porque implantação é cobrada uma vez por cliente: misturá-la ao
 * recorrente faria o MRR subir no mês de uma venda nova e cair no seguinte.
 */
export const TIPO_RECEITA_IMPLANTACAO: TipoReceita = 'IMPLANTACAO';

/** A mensalidade; fica de fora dos dois blocos acima, que são o não recorrente. */
export const TIPO_RECEITA_MENSALIDADE: TipoReceita = 'MENSALIDADE';

// ---------------------------------------------------------------------------
// Receita recorrente
// ---------------------------------------------------------------------------

export type ReceitaRecorrente = {
  /** Assinaturas em estado que cobra (`ATIVA` ou `EM_ATRASO`), de clientes. */
  assinaturas: number;
  /** Soma das mensalidades contratadas, em centavos. */
  mrrCentavos: number;
  /** MRR × 12. Convenção contábil, não previsão de crescimento. */
  arrCentavos: number;
  /** Média por assinatura, em centavos. `null` sem assinatura nenhuma. */
  medioCentavos: number | null;
};

/**
 * MRR e ARR: a soma das mensalidades das assinaturas que cobram hoje.
 *
 * ---------------------------------------------------------------------------
 * O universo é o de quem **é cobrado**, não o da carteira
 * ---------------------------------------------------------------------------
 * Toda assinatura `ATIVA` ou `EM_ATRASO` de empresa não excluída entra, tenha
 * a empresa sido promovida a cliente ou não. A promoção é ato comercial
 * separado (`lib/clientes/gestao-cliente.ts`) e a geração de fatura não a
 * exige: a mensalidade de uma assinatura ativa de empresa ainda não promovida
 * **é cobrada de verdade**, e deixá-la fora faria o MRR declarar menos receita
 * recorrente do que a Flex fatura.
 *
 * É de propósito um universo diferente do ticket médio da carteira (D-393), que
 * responde "quanto vale o cliente médio" e por isso conta só cliente promovido.
 * Este responde "quanto entra por mês", e é o **mesmo** universo da projeção de
 * `previsaoDeRecebimento`, que é o número ao lado na tela — duas definições de
 * "assinatura que cobra" na mesma página se contradizem em palavras.
 *
 * A lista de estados que cobram vem de `STATUS_ASSINATURA_QUE_COBRA`, que é a
 * única (D-396): o que se repete aqui é a consulta, não a regra.
 */
export function receitaRecorrente(db: Banco, ctx: Contexto): ReceitaRecorrente {
  exigirLeituraDeReceita(ctx);

  const marcadores = STATUS_ASSINATURA_QUE_COBRA.map(() => '?').join(', ');
  const linha = db.one<{ total: number; soma: number | null }>(
    `SELECT COUNT(*) AS total, SUM(s.valor_mensal_centavos) AS soma
       FROM subscriptions s
       JOIN organizations o
         ON o.id = s.organization_id AND o.excluido_em IS NULL
      WHERE s.status IN (${marcadores})`,
    [...STATUS_ASSINATURA_QUE_COBRA],
  );

  const assinaturas = linha?.total ?? 0;
  const mrrCentavos = linha?.soma ?? 0;

  return {
    assinaturas,
    mrrCentavos,
    arrCentavos: mrrCentavos * 12,
    medioCentavos: assinaturas === 0 ? null : Math.round(mrrCentavos / assinaturas),
  };
}

// ---------------------------------------------------------------------------
// Receita faturada na janela de doze meses
// ---------------------------------------------------------------------------

export type LinhaReceitaTipo = {
  tipo: TipoReceita;
  rotulo: string;
  faturadoCentavos: number;
};

export type ReceitaFaturada = {
  /** Primeira e última competência da janela, em `AAAA-MM`. */
  de: string;
  ate: string;
  /** Faturas consideradas na janela. */
  faturas: number;
  /** Tudo que foi cobrado na janela, em centavos. */
  faturadoCentavos: number;
  /** Quanto disso já entrou. */
  recebidoCentavos: number;
  /** Mensalidade, implantação e adicional, somados por tipo de item. */
  mensalidadeCentavos: number;
  implantacaoCentavos: number;
  adicionalCentavos: number;
  /** A composição inteira, para a tela mostrar o que sobra dos três acima. */
  porTipo: LinhaReceitaTipo[];
  /** Faturado da competência de referência, só do mês. */
  mesFaturadoCentavos: number;
  mesRecebidoCentavos: number;
  /** Nenhuma fatura apresentada em empresa nenhuma, antes de qualquer recorte. */
  carteiraInteiraVazia: boolean;
  /** O recorte bateu no teto de faturas e os totais estão incompletos. */
  truncada: boolean;
};

/**
 * O que foi faturado nos últimos doze meses, por competência e por tipo.
 *
 * **Faturado, não recebido**: os valores por tipo saem dos itens das faturas
 * do recorte, que é o que `relatorios.ts` sabe quebrar por tipo. O recebido
 * aparece ao lado, no total, e a tela rotula os dois — chamar faturado de
 * receita realizada seria afirmar entrada de caixa que ninguém conferiu, e sem
 * gateway contratado não há conciliação automática que a sustente.
 *
 * A janela é de competência, e não de vencimento: competência é o mês a que a
 * receita pertence, e é por ela que a Flex fecha o mês.
 */
export function receitaFaturada(db: Banco, ctx: Contexto, referencia: Date): ReceitaFaturada {
  exigirLeituraDeReceita(ctx);

  const ate = competenciaDe(dataDoDia(referencia));
  const de = competenciaSeguinte(ate, -(MESES_DA_RECEITA - 1));

  const relatorio = relatorioFinanceiro(db, ctx, filtroDaJanela(de, ate), referencia);
  const porTipo: LinhaReceitaTipo[] = relatorio.porTipoReceita.map((l) => ({
    tipo: l.tipo,
    rotulo: ROTULO_TIPO_RECEITA[l.tipo],
    faturadoCentavos: l.totalCentavos,
  }));

  const somaDe = (tipos: readonly TipoReceita[]): number =>
    porTipo.reduce((soma, l) => (tipos.includes(l.tipo) ? soma + l.faturadoCentavos : soma), 0);

  const mes = relatorio.porPeriodo.find((l) => l.chave === ate);

  return {
    de,
    ate,
    faturas: relatorio.totais.faturas,
    faturadoCentavos: relatorio.totais.cobradoCentavos,
    recebidoCentavos: relatorio.totais.recebidoCentavos,
    mensalidadeCentavos: somaDe([TIPO_RECEITA_MENSALIDADE]),
    implantacaoCentavos: somaDe([TIPO_RECEITA_IMPLANTACAO]),
    adicionalCentavos: somaDe(TIPOS_RECEITA_ADICIONAL),
    porTipo,
    mesFaturadoCentavos: mes?.cobradoCentavos ?? 0,
    mesRecebidoCentavos: mes?.recebidoCentavos ?? 0,
    carteiraInteiraVazia: relatorio.carteiraInteiraVazia,
    truncada: relatorio.truncada,
  };
}

// ---------------------------------------------------------------------------
// Contas a receber, vencidos e inadimplência
// ---------------------------------------------------------------------------

export type ContasEmAberto = {
  /** Saldo de tudo que está em aberto, sem recorte de período, em centavos. */
  emAbertoCentavos: number;
  /** A parte do saldo acima que já venceu. */
  vencidoCentavos: number;
  /** Faturas atrasadas e clientes atrasados. */
  faturasVencidas: number;
  clientesInadimplentes: number;
  /**
   * `vencidoCentavos / emAbertoCentavos`, de 0 a 1. `null` quando não há saldo
   * nenhum em aberto: divisão por zero não é 0 % de inadimplência.
   */
  taxaInadimplencia: number | null;
  /** Maior atraso em dias entre as faturas vencidas; zero quando não há. */
  maiorAtrasoDias: number;
  /** Os cinco maiores devedores, para a tela não exigir outro clique. */
  maioresDevedores: LinhaInadimplenciaCliente[];
  /** Nada atrasado no momento — afirmação diferente de "nada conferido". */
  semInadimplencia: boolean;
  truncada: boolean;
};

/** Quantos devedores a tela lista antes de mandar para o relatório inteiro. */
export const DEVEDORES_NO_DASHBOARD = 5;

/**
 * Contas a receber, valores vencidos e inadimplência, de toda a carteira.
 *
 * **Sem recorte de período**, de propósito: conta a receber é saldo, e saldo
 * não tem mês — uma fatura de março que ninguém pagou continua sendo dinheiro
 * a entrar hoje. Limitá-la aos doze meses da janela acima esconderia o atraso
 * mais velho, que é justamente o que a seção 6.1 quer ver.
 */
export function contasEmAberto(db: Banco, ctx: Contexto, referencia: Date): ContasEmAberto {
  exigirLeituraDeReceita(ctx);

  const relatorio = relatorioFinanceiro(db, ctx, filtroDaJanela(null, null), referencia);
  const { inadimplencia, totais } = relatorio;

  const emAbertoCentavos = totais.emAbertoCentavos;
  const maiorAtrasoDias = inadimplencia.porCliente.reduce(
    (maior, c) => Math.max(maior, c.maiorAtrasoDias),
    0,
  );

  return {
    emAbertoCentavos,
    vencidoCentavos: totais.vencidoCentavos,
    faturasVencidas: inadimplencia.totalFaturas,
    clientesInadimplentes: inadimplencia.porCliente.length,
    taxaInadimplencia: emAbertoCentavos === 0 ? null : totais.vencidoCentavos / emAbertoCentavos,
    maiorAtrasoDias,
    maioresDevedores: [...inadimplencia.porCliente]
      .sort((a, b) => b.saldoCentavos - a.saldoCentavos || b.maiorAtrasoDias - a.maiorAtrasoDias)
      .slice(0, DEVEDORES_NO_DASHBOARD),
    semInadimplencia: inadimplencia.semInadimplencia,
    truncada: relatorio.truncada,
  };
}

// ---------------------------------------------------------------------------
// Receita prevista
// ---------------------------------------------------------------------------

export type ReceitaPrevista = {
  /** Horizonte da previsão, em `AAAA-MM`. */
  de: string;
  ate: string;
  /** Fatura que existe, está em aberto e ainda não venceu. Realizado. */
  aVencerCentavos: number;
  /** Ciclo de assinatura que ainda não virou fatura. **Projeção.** */
  projetadoCentavos: number;
  /** Assinaturas que entraram na projeção. */
  assinaturas: number;
  /** Ciclos com competência vencida e sem fatura: faturamento atrasado. */
  ciclosAtrasados: number;
  /** Nem fatura a vencer, nem ciclo a projetar. */
  semPrevisao: boolean;
  /**
   * Nenhuma assinatura **produziu ciclo** no horizonte. Não é o mesmo que "não
   * há assinatura cobrando": vigência terminada e contrato encerrado também
   * zeram a projeção de uma assinatura que segue `ATIVA`. A tela diz a frase
   * que este campo sustenta, e não a outra.
   */
  semAssinaturaQueProjeta: boolean;
  /** A regra da projeção, em texto, para a tela mostrar junto do número. */
  regra: string;
};

/**
 * A receita prevista dos próximos doze meses, com as duas colunas separadas.
 *
 * Vem inteira de `previsaoDeRecebimento`: o passo do ciclo, o horizonte e a
 * lista de assinaturas que projetam são de lá, e a previsão do dashboard tem
 * de andar pelo **mesmo** calendário que a geração de fatura segue.
 */
export function receitaPrevista(db: Banco, ctx: Contexto, referencia: Date): ReceitaPrevista {
  exigirLeituraDeReceita(ctx);

  const previsao = previsaoDeRecebimento(db, ctx, filtroDaJanela(null, null), referencia);

  return {
    de: previsao.de,
    ate: previsao.ate,
    aVencerCentavos: previsao.totalFaturadoCentavos,
    projetadoCentavos: previsao.totalProjetadoCentavos,
    assinaturas: previsao.assinaturas,
    ciclosAtrasados: previsao.ciclosAtrasados,
    semPrevisao: previsao.semPrevisao,
    semAssinaturaQueProjeta: previsao.semAssinaturaQueProjeta,
    regra: REGRA_DA_PROJECAO,
  };
}

// ---------------------------------------------------------------------------
// A visão inteira
// ---------------------------------------------------------------------------

export type ReceitaExecutiva = {
  /** Dia de referência dos números, em `AAAA-MM-DD`. */
  referencia: string;
  recorrente: ReceitaRecorrente;
  faturada: ReceitaFaturada;
  contas: ContasEmAberto;
  prevista: ReceitaPrevista;
};

/**
 * A parte financeira do dashboard, em uma leitura.
 *
 * Devolve bloco, e não o objeto cru: a tela da visão executiva abre para quem
 * tem `relatorio.ler` sem ter `financeiro.ler` (o papel comercial), e para essa
 * pessoa a resposta certa é o motivo escrito, não uma página de erro nem uma
 * grade de zeros. Quem passa pela guarda recebe os números.
 */
export function visaoDaReceita(
  db: Banco,
  ctx: Contexto,
  referencia: Date,
): BlocoExecutivo<ReceitaExecutiva> {
  // O escopo é conferido **antes** do bloco gentil: sessão de cliente não
  // recebe "o seu perfil não tem acesso", recebe recusa — a frase amável é
  // para quem está do lado certo da fronteira e só não tem a permissão.
  exigirEscopo(ctx, 'FLEX');

  if (!pode(ctx, PERMISSAO_LEITURA_FINANCEIRA)) {
    return {
      disponivel: false,
      motivo:
        'Os números de receita são dado financeiro, e o seu perfil não tem acesso a eles. ' +
        'A carteira acima continua disponível.',
    };
  }

  exigirLeituraDeReceita(ctx);

  return {
    disponivel: true,
    valor: {
      referencia: dataDoDia(referencia),
      recorrente: receitaRecorrente(db, ctx),
      faturada: receitaFaturada(db, ctx, referencia),
      contas: contasEmAberto(db, ctx, referencia),
      prevista: receitaPrevista(db, ctx, referencia),
    },
  };
}

/**
 * O filtro de relatório que o dashboard usa: a carteira inteira, recortada só
 * pela faixa de competência quando há uma.
 *
 * Montado aqui em vez de `filtroDeRelatorio`, que lê URL: não há URL nesta
 * tela, e passar por um analisador de parâmetros para produzir um objeto fixo
 * esconderia qual recorte o dashboard aplica.
 */
function filtroDaJanela(de: string | null, ate: string | null): FiltroRelatorio {
  return {
    base: 'COMPETENCIA',
    de,
    ate,
    cliente: null,
    tipoReceita: null,
    situacao: null,
    busca: '',
  };
}
