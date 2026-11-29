/**
 * Vocabulário dos relatórios financeiros (seção 6.5; tarefa 5.12).
 *
 * Módulo **sem nenhum import de servidor**, pelo mesmo motivo de
 * `contas-tipos.ts`: a tela lê estas constantes para desenhar rótulos e
 * seletores, e arrastar `lib/db` para dentro de um componente pelo nome de uma
 * faixa de atraso é o defeito D-111.
 *
 * Aqui mora o que a tela e o servidor precisam concordar: a base do período, a
 * faixa de atraso da inadimplência e as palavras que separam **realizado** de
 * **projeção**.
 */

// ---------------------------------------------------------------------------
// A base do período
// ---------------------------------------------------------------------------

/**
 * Sobre qual data a faixa do relatório incide.
 *
 * A seção 6.5 pede "relatórios por período" sem dizer qual data é o período, e
 * as duas leituras são legítimas e dão números diferentes: por **competência**
 * é a receita do mês a que o serviço se refere (a leitura contábil, que fecha
 * com o contrato), e por **vencimento** é o dinheiro que a faixa deveria ter
 * trazido para o caixa (a leitura de cobrança). Uma fatura de competência
 * 2026-01 que vence em 2026-02 entra em meses diferentes em cada uma.
 *
 * Por isso a base é escolha explícita na tela, e não um padrão escondido: o
 * relatório diz em que base está, porque "R$ 40.000 em janeiro" sem essa
 * palavra é um número que duas pessoas vão defender com valores diferentes.
 */
export const BASES_PERIODO = ['COMPETENCIA', 'VENCIMENTO'] as const;

export type BasePeriodo = (typeof BASES_PERIODO)[number];

export function eBasePeriodo(valor: unknown): valor is BasePeriodo {
  return typeof valor === 'string' && (BASES_PERIODO as readonly string[]).includes(valor);
}

export const ROTULO_BASE_PERIODO: Record<BasePeriodo, string> = {
  COMPETENCIA: 'Competência',
  VENCIMENTO: 'Vencimento',
};

/** O que cada base conta, em uma frase, para a tela dizer antes dos números. */
export const EXPLICACAO_BASE_PERIODO: Record<BasePeriodo, string> = {
  COMPETENCIA: 'O mês a que a cobrança se refere, como no contrato.',
  VENCIMENTO: 'O mês em que a cobrança venceu ou vence.',
};

// ---------------------------------------------------------------------------
// Inadimplência: as faixas de atraso
// ---------------------------------------------------------------------------

/**
 * Faixas de idade do atraso. Os limites são fechados nas duas pontas e não se
 * sobrepõem, e é isso que faz a soma das faixas fechar com o total vencido.
 *
 * `ATE_30` começa em **1**, não em zero: fatura que vence hoje não está
 * atrasada (`situacaoDaFatura` compara `vencimento < hoje`), e colocá-la na
 * primeira faixa cobraria juros de quem está em dia. O dia 30 fecha a primeira
 * faixa, o 31 abre a segunda, o 90 fecha a terceira e o 91 abre a última — as
 * quatro bordas que o teste tranca.
 */
export const FAIXAS_ATRASO = [
  { chave: 'ATE_30', de: 1, ate: 30, rotulo: 'Até 30 dias' },
  { chave: 'DE_31_A_60', de: 31, ate: 60, rotulo: 'De 31 a 60 dias' },
  { chave: 'DE_61_A_90', de: 61, ate: 90, rotulo: 'De 61 a 90 dias' },
  // Sem teto: o atraso mais velho da carteira não tem limite conhecido, e uma
  // faixa final aberta é o que impede uma fatura de três anos de sumir da soma.
  { chave: 'ACIMA_DE_90', de: 91, ate: null, rotulo: 'Mais de 90 dias' },
] as const;

export type ChaveFaixaAtraso = (typeof FAIXAS_ATRASO)[number]['chave'];

/**
 * A faixa de um atraso em dias. `null` quando não há atraso — zero ou negativo
 * não é faixa nenhuma, e devolver a primeira faixa aqui seria a origem de uma
 * inadimplência inflada por faturas em dia.
 */
export function faixaDoAtraso(dias: number): ChaveFaixaAtraso | null {
  if (!Number.isFinite(dias) || dias < 1) return null;
  for (const faixa of FAIXAS_ATRASO) {
    if (faixa.ate === null || dias <= faixa.ate) return faixa.chave;
  }
  return null;
}

export function rotuloDaFaixaAtraso(chave: ChaveFaixaAtraso): string {
  return FAIXAS_ATRASO.find((f) => f.chave === chave)?.rotulo ?? chave;
}

// ---------------------------------------------------------------------------
// Realizado e projeção: as duas palavras que não se misturam
// ---------------------------------------------------------------------------

/**
 * A natureza de um número do relatório.
 *
 * `REALIZADO` é fatura que existe no banco. `PROJETADO` é ciclo de assinatura
 * que ainda não virou fatura — um cálculo nosso sobre o que o contrato diz,
 * não um fato. A distinção é tipada e não decorativa: toda linha de projeção
 * carrega esta marca, e a tela é obrigada a rotulá-la, porque somar as duas
 * num total só é como uma previsão vira "receita do mês" numa reunião.
 */
export const NATUREZAS_VALOR = ['REALIZADO', 'PROJETADO'] as const;

export type NaturezaValor = (typeof NATUREZAS_VALOR)[number];

export const ROTULO_NATUREZA_VALOR: Record<NaturezaValor, string> = {
  REALIZADO: 'Faturado',
  PROJETADO: 'Projeção',
};

/**
 * A regra da projeção, em texto, para a tela mostrar junto do número — a
 * tarefa pede a regra na tela, e não só no código.
 */
export const REGRA_DA_PROJECAO =
  'A projeção multiplica a mensalidade de cada assinatura que cobra pela ' +
  'periodicidade dela, a partir do próximo ciclo ainda não faturado e dentro ' +
  'da vigência do contrato. Não é fatura: nada aqui foi cobrado de ninguém, e ' +
  'estes valores não entram em nenhum total de faturado.';

/** Quantos meses à frente a projeção vai. */
export const HORIZONTE_PROJECAO_MESES = 12;

/**
 * Status de assinatura que projeta receita.
 *
 * `ATIVA` e `EM_ATRASO` são os dois estados que **cobram** — é a mesma dupla
 * que o esquema de `021_financeiro.sql` obriga a ter `proxima_competencia`
 * preenchida, e assinatura em atraso continua gerando ciclo. `SUSPENSA`,
 * `CANCELADA`, `ENCERRADA` e `PENDENTE` ficam fora: projetar receita de
 * contrato parado é inventar caixa.
 */
export const STATUS_ASSINATURA_QUE_PROJETA = ['ATIVA', 'EM_ATRASO'] as const;
