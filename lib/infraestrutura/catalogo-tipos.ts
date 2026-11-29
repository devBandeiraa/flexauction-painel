/**
 * Catálogo de upgrade e a aritmética da simulação (seção 5.6; tarefa 6.7).
 *
 * ---------------------------------------------------------------------------
 * Por que a conta mora num módulo sem banco e sem sessão
 * ---------------------------------------------------------------------------
 * A mesma razão de `lib/financeiro/ciclo-fatura.ts`: a conta de preço e de
 * rateio é inteiro em centavos e calendário civil, e nada mais. Sem banco, sem
 * `Date`, sem sessão — o teste alcança cada caso de borda (mês de 28 dias,
 * efetivação no último dia, preço ausente) sem montar cenário de duas
 * empresas, e a conta fica num lugar só.
 *
 * `Date` fica de fora de propósito: "o dia em que a mudança passa a valer" é
 * data civil, e atravessar `Date` traria fuso para dentro do rateio. Efetivação
 * no dia 1º viraria dia 30 do mês anterior para quem está a oeste de
 * Greenwich, e o cliente veria um dia de cobrança que não existe.
 *
 * ---------------------------------------------------------------------------
 * As três coisas que a simulação se recusa a fazer
 * ---------------------------------------------------------------------------
 * 1. **Não inventa preço.** Opção sem preço de tabela sai como
 *    `SOB_CONSULTA`, não como R$ 0,00. Zero é um preço (cortesia acordada);
 *    ausência de preço é ausência de decisão humana, e dizer "R$ 0,00" ali
 *    seria afirmar que a Flex não vai cobrar.
 * 2. **Não cobra pela Flex o que a Flex não fatura.** No modelo
 *    `CLIENTE_DIRETO` a simulação não tem valor nenhum a mostrar: a conta da
 *    nuvem é do cliente com o provedor (seção 5.6). Quem chama atravessa
 *    `exigirCobrancaPelaFlex` antes de somar o primeiro centavo.
 * 3. **Não rateia ciclo que não conhece.** Preço de catálogo é mensal. Em
 *    assinatura trimestral, semestral ou anual o rateio depende de onde o
 *    ciclo começou, e a simulação diz que a Flex confirma o valor na análise
 *    em vez de dividir por um mês que não é o ciclo.
 *
 * E a simulação **não** é aprovação: nada aqui muda estado, e o pedido com
 * aceite e aprovação é a tarefa 6.8.
 */
import { diasDaCompetencia, competenciaSeguinte } from '../financeiro/ciclo-fatura.ts';
import type { ResponsabilidadeFinanceira } from './inventario-tipos.ts';

/** As duas famílias de opção do catálogo. */
export const CATEGORIAS_UPGRADE = ['RECURSO', 'AMBIENTE'] as const;

export type CategoriaUpgrade = (typeof CATEGORIAS_UPGRADE)[number];

export function eCategoriaUpgrade(valor: unknown): valor is CategoriaUpgrade {
  return typeof valor === 'string' && (CATEGORIAS_UPGRADE as readonly string[]).includes(valor);
}

export const ROTULO_CATEGORIA_UPGRADE: Record<CategoriaUpgrade, string> = {
  RECURSO: 'Mais capacidade no ambiente que já existe',
  AMBIENTE: 'Ambiente ou máquina a mais',
};

/** Uma opção do catálogo, como o servidor a lê. */
export type OpcaoDeUpgrade = {
  id: string;
  codigo: string;
  nome: string;
  descricao: string;
  categoria: CategoriaUpgrade;
  /** Unidade do incremento: "vCPU", "GB", "ambiente". */
  unidade: string;
  /** O que uma unidade da opção entrega: 2 vCPU, 4 GB, 1 ambiente. */
  quantidadeIncremento: number;
  /** Teto de unidades por pedido, para a URL não multiplicar sem limite. */
  quantidadeMaxima: number;
  /** Preço de tabela por incremento, ou `null` enquanto ninguém o definir. */
  precoMensalCentavos: number | null;
  precoUnicoCentavos: number | null;
  riscoIndisponibilidade: boolean;
  observacaoTecnica: string | null;
};

/**
 * O ciclo de cobrança vigente da empresa, no que a simulação precisa dele.
 *
 * `null` quando não há assinatura cobrando hoje — empresa em implantação, ou
 * assinatura suspensa. Sem ciclo não há proporcional a calcular, e a simulação
 * diz isso em vez de supor um mês.
 */
export type CicloVigente = {
  /** `MENSAL` é o único em que o rateio desta tarefa é exato. */
  periodicidade: 'MENSAL' | 'TRIMESTRAL' | 'SEMESTRAL' | 'ANUAL';
  diaVencimento: number;
  /** Mensalidade atual, para a simulação mostrar o antes e o depois. */
  valorMensalCentavos: number;
};

/** O rateio do mês em que a mudança passa a valer. */
export type Proporcional = {
  /** Competência rateada, em AAAA-MM. */
  competencia: string;
  /** Dias cobrados, contando o próprio dia da efetivação. */
  diasCobrados: number;
  diasDoMes: number;
  centavos: number;
};

/**
 * O resultado da simulação. União discriminada porque os três casos são
 * respostas diferentes, não o mesmo número com campos vazios: a tela que
 * esquece de tratar um caso quebra no `tsc`, não no cliente.
 */
export type Simulacao =
  /** A Flex não fatura esta infraestrutura: nenhum valor a simular. */
  | {
      tipo: 'SEM_COBRANCA_DA_FLEX';
      opcao: OpcaoDeUpgrade;
      unidades: number;
      quantidadeTotal: number;
    }
  /** A opção existe, a Flex fatura, e o preço de tabela ainda não foi definido. */
  | {
      tipo: 'SOB_CONSULTA';
      opcao: OpcaoDeUpgrade;
      unidades: number;
      quantidadeTotal: number;
    }
  /** Há preço: o impacto está calculado. */
  | {
      tipo: 'CALCULADA';
      opcao: OpcaoDeUpgrade;
      unidades: number;
      quantidadeTotal: number;
      /** Acréscimo na mensalidade, em centavos. */
      acrescimoMensalCentavos: number;
      /** Mensalidade de hoje, quando há assinatura cobrando. */
      mensalidadeAtualCentavos: number | null;
      /** Mensalidade de hoje mais o acréscimo, quando há assinatura. */
      mensalidadeNovaCentavos: number | null;
      /** Custo único de execução, quando a opção tem um. */
      custoUnicoCentavos: number | null;
      /** O rateio do mês da efetivação, quando dá para calcular. */
      proporcional: Proporcional | null;
      /**
       * Por que não há proporcional, quando não há. Lista fechada para a tela
       * dizer a razão certa em vez de omitir a linha em silêncio.
       */
      motivoSemProporcional: 'SEM_CICLO' | 'CICLO_NAO_MENSAL' | null;
      /** Competência da primeira fatura com o valor cheio, em AAAA-MM. */
      primeiraCompetenciaCheia: string;
    };

/** Erro de entrada da simulação: quantidade fora do que a opção admite. */
export class UnidadesInvalidasError extends Error {
  readonly unidades: number;
  readonly maximo: number;

  constructor(unidades: number, maximo: number) {
    super(`Quantidade pedida fora do permitido para esta opção (1 a ${maximo}).`);
    this.name = 'UnidadesInvalidasError';
    this.unidades = unidades;
    this.maximo = maximo;
  }
}

/**
 * Normaliza a quantidade que veio da URL ou do formulário.
 *
 * Devolve `null` para o que não é número inteiro positivo dentro do teto da
 * opção — e quem chama trata como "nada selecionado", não como 1. Arredondar
 * entrada estragada para um valor válido faria a tela mostrar preço de um
 * pedido que a pessoa não fez.
 */
export function unidadesDaEntrada(valor: unknown, maximo: number): number | null {
  const texto = typeof valor === 'string' ? valor.trim() : valor;
  if (typeof texto !== 'string' && typeof texto !== 'number') return null;
  const n = Number(texto);
  if (!Number.isInteger(n) || n < 1 || n > maximo) return null;
  return n;
}

/** Dia da data civil `AAAA-MM-DD`, sem passar por `Date`. */
function diaDaData(data: string): number {
  const dia = Number(data.slice(8, 10));
  if (!Number.isInteger(dia) || dia < 1 || dia > 31) {
    throw new Error(`data de efetivação inválida: ${data}`);
  }
  return dia;
}

/** A competência (AAAA-MM) da data civil. */
export function competenciaDaData(data: string): string {
  return data.slice(0, 7);
}

/**
 * O rateio do mês da efetivação.
 *
 * Conta o próprio dia da efetivação: quem passa a ter mais memória no dia 20
 * usa o recurso no dia 20, e não cobrar esse dia é cobrar menos do que se
 * entregou. Mudança no dia 1º cobra o mês inteiro; no último dia, um dia.
 * O arredondamento é meio-para-cima sobre centavos inteiros, e o teto é o
 * preço mensal: nenhum rateio pode passar do valor cheio do mês.
 */
export function proporcionalDoMes(
  acrescimoMensalCentavos: number,
  efetivacao: string,
): Proporcional {
  const competencia = competenciaDaData(efetivacao);
  const diasDoMes = diasDaCompetencia(competencia);
  const dia = Math.min(diaDaData(efetivacao), diasDoMes);
  const diasCobrados = diasDoMes - dia + 1;
  const centavos = Math.min(
    acrescimoMensalCentavos,
    Math.round((acrescimoMensalCentavos * diasCobrados) / diasDoMes),
  );
  return { competencia, diasCobrados, diasDoMes, centavos };
}

/**
 * O impacto de uma opção do catálogo, dado o modelo de responsabilidade, o
 * ciclo vigente e o dia em que a mudança passaria a valer.
 *
 * Nenhuma escrita, nenhum estado: é estimativa, e a tela que a mostra diz isso.
 */
export function simularUpgrade(entrada: {
  opcao: OpcaoDeUpgrade;
  unidades: number;
  modelo: ResponsabilidadeFinanceira;
  ciclo: CicloVigente | null;
  /** Data civil `AAAA-MM-DD` em que a mudança passaria a valer. */
  efetivacao: string;
}): Simulacao {
  const { opcao, unidades, modelo, ciclo, efetivacao } = entrada;
  if (!Number.isInteger(unidades) || unidades < 1 || unidades > opcao.quantidadeMaxima) {
    throw new UnidadesInvalidasError(unidades, opcao.quantidadeMaxima);
  }

  const quantidadeTotal = opcao.quantidadeIncremento * unidades;
  const comum = { opcao, unidades, quantidadeTotal };

  // A conta da nuvem é do cliente com o provedor: aqui não há valor a somar, e
  // somar seria a mentira que a seção 5.6 proíbe. O preço de tabela sai do
  // objeto, não só da tela — mesma escolha de `apresentacaoFinanceira` com os
  // itens contratados (tarefa 6.2): o que não pode ser afirmado não atravessa a
  // porta, e assim nenhuma tela futura pode exibi-lo por descuido.
  if (modelo === 'CLIENTE_DIRETO') {
    return { tipo: 'SEM_COBRANCA_DA_FLEX', ...comum, opcao: semPrecoDaFlex(opcao) };
  }

  // Sem preço de tabela não há simulação, e "R$ 0,00" não é substituto.
  if (opcao.precoMensalCentavos === null && opcao.precoUnicoCentavos === null) {
    return { tipo: 'SOB_CONSULTA', ...comum };
  }

  const acrescimoMensalCentavos = (opcao.precoMensalCentavos ?? 0) * unidades;
  const custoUnicoCentavos =
    opcao.precoUnicoCentavos === null ? null : opcao.precoUnicoCentavos * unidades;

  let proporcional: Proporcional | null = null;
  let motivoSemProporcional: 'SEM_CICLO' | 'CICLO_NAO_MENSAL' | null = null;
  if (acrescimoMensalCentavos === 0) {
    // Nada recorrente a ratear: a opção é só custo único (ou cortesia).
    proporcional = null;
  } else if (ciclo === null) {
    motivoSemProporcional = 'SEM_CICLO';
  } else if (ciclo.periodicidade !== 'MENSAL') {
    motivoSemProporcional = 'CICLO_NAO_MENSAL';
  } else {
    proporcional = proporcionalDoMes(acrescimoMensalCentavos, efetivacao);
  }

  return {
    tipo: 'CALCULADA',
    ...comum,
    acrescimoMensalCentavos,
    mensalidadeAtualCentavos: ciclo === null ? null : ciclo.valorMensalCentavos,
    mensalidadeNovaCentavos:
      ciclo === null ? null : ciclo.valorMensalCentavos + acrescimoMensalCentavos,
    custoUnicoCentavos,
    proporcional,
    motivoSemProporcional,
    primeiraCompetenciaCheia: competenciaSeguinte(competenciaDaData(efetivacao), 1),
  };
}

/**
 * A mesma opção, sem os preços da Flex.
 *
 * Usada no modelo `CLIENTE_DIRETO`: a oferta técnica continua inteira, o preço
 * da Flex não existe ali, e o que não existe não pode vazar para a tela.
 */
export function semPrecoDaFlex(opcao: OpcaoDeUpgrade): OpcaoDeUpgrade {
  return { ...opcao, precoMensalCentavos: null, precoUnicoCentavos: null };
}

/** "2 vCPU", "1 ambiente" — o que a opção entrega por unidade pedida. */
export function entregaDaOpcao(opcao: OpcaoDeUpgrade, unidades = 1): string {
  const total = opcao.quantidadeIncremento * unidades;
  return `${total.toLocaleString('pt-BR')} ${opcao.unidade}`;
}
