/**
 * Vocabulário das contas a receber no Painel (seção 6.5; tarefa 5.10).
 *
 * Módulo **sem nenhum import de servidor**, pelo mesmo motivo de
 * `acesso-tipos.ts` e `financeiro.ts`: o formulário da cobrança avulsa é
 * `'use client'`, e arrastar `lib/db` ou `next/headers` para dentro dele pelo
 * nome de um campo é o defeito D-111.
 *
 * Aqui mora o que a tela e o servidor precisam concordar: a situação de
 * cobrança derivada, o recorte por recorrência, os nomes dos campos do
 * formulário e os limites de tamanho.
 */

/**
 * Situação de cobrança de uma fatura, derivada — **não** é coluna do banco.
 *
 * São as cinco palavras da seção 6.5 ("pagamentos recebidos, pendentes,
 * parciais, estornados e vencidos"). Elas não são `invoices.status`: o status
 * guarda o ciclo da fatura (rascunho, aberta, em processamento…) e a seção 6.5
 * pergunta outra coisa — quanto desta conta já entrou. Duas faturas `ABERTA`
 * podem estar em situações diferentes, uma com metade paga e outra sem nada.
 *
 * A derivação está em `situacaoDaFatura` (`contas-a-receber.ts`) e é o único
 * lugar que a produz.
 */
export const SITUACOES_COBRANCA = [
  'RECEBIDO',
  'PARCIAL',
  'VENCIDO',
  'PENDENTE',
  'ESTORNADO',
] as const;

export type SituacaoCobranca = (typeof SITUACOES_COBRANCA)[number];

export function eSituacaoCobranca(valor: unknown): valor is SituacaoCobranca {
  return typeof valor === 'string' && (SITUACOES_COBRANCA as readonly string[]).includes(valor);
}

export const ROTULO_SITUACAO_COBRANCA: Record<SituacaoCobranca, string> = {
  RECEBIDO: 'Recebido',
  PARCIAL: 'Parcial',
  VENCIDO: 'Vencido',
  PENDENTE: 'Pendente',
  ESTORNADO: 'Estornado',
};

/**
 * O que cada situação quer dizer, em uma frase. Vai para a tela porque
 * "parcial" e "vencido" são a mesma palavra para coisas diferentes em cada
 * sistema financeiro que a equipe já usou.
 */
export const EXPLICACAO_SITUACAO_COBRANCA: Record<SituacaoCobranca, string> = {
  RECEBIDO: 'A fatura entrou inteira.',
  PARCIAL: 'Entrou parte do valor, e o saldo continua a receber.',
  VENCIDO: 'Passou do vencimento sem nenhum pagamento que abata.',
  PENDENTE: 'A vencer, sem pagamento registrado.',
  ESTORNADO: 'Foi paga e devolvida; não é mais conta a receber.',
};

/**
 * Situação que ainda representa dinheiro a entrar. `ESTORNADO` sai: valor
 * devolvido não é conta a receber, e somá-lo no "em aberto" inflaria a
 * previsão com dinheiro que ninguém vai pagar.
 */
export const SITUACOES_EM_ABERTO: readonly SituacaoCobranca[] = ['PARCIAL', 'VENCIDO', 'PENDENTE'];

/** Recorte por origem da cobrança (seção 6.5: "recorrentes e avulsas"). */
export const RECORRENCIAS_COBRANCA = ['RECORRENTE', 'AVULSA'] as const;

export type RecorrenciaCobranca = (typeof RECORRENCIAS_COBRANCA)[number];

export function eRecorrenciaCobranca(valor: unknown): valor is RecorrenciaCobranca {
  return typeof valor === 'string' && (RECORRENCIAS_COBRANCA as readonly string[]).includes(valor);
}

export const ROTULO_RECORRENCIA_COBRANCA: Record<RecorrenciaCobranca, string> = {
  RECORRENTE: 'Recorrente',
  AVULSA: 'Avulsa',
};

// ---------------------------------------------------------------------------
// Cobrança avulsa: campos do formulário e limites
// ---------------------------------------------------------------------------

/**
 * Nomes dos campos, em um lugar só. A tela escreve e a borda lê pela mesma
 * constante: campo renomeado em um lado só é formulário que grava silêncio.
 */
export const CAMPO_AVULSA = {
  organizacao: 'organizacao',
  competencia: 'competencia',
  vencimento: 'vencimento',


  /** Quantos itens o formulário mandou; cada item usa o sufixo do índice. */
  itens: 'itens',
} as const;

/** `descricao_0`, `tipo_2`… O índice amarra os quatro campos de um item. */
export function campoDoItem(
  nome: 'descricao' | 'tipo' | 'quantidade' | 'valor',
  indice: number,
): string {
  return `item_${nome}_${indice}`;
}

export const LIMITE_DESCRICAO_ITEM_AVULSA = 160;


export const ITENS_MAXIMOS_AVULSA = 30;
export const QUANTIDADE_MAXIMA_ITEM_AVULSA = 9999;

/**
 * Quantidades que contam como "a linha não foi tocada".
 *
 * `1` é o que o campo já traz quando a linha nasce, e vazio é o que sobra se
 * alguém apagar o campo. Qualquer outro número é alguém tendo digitado, e aí
 * a linha deixa de ser descartável.
 */
export const QUANTIDADE_INTOCADA: ReadonlySet<string> = new Set(['', '1']);

/**
 * Teto por item, em centavos: R$ 1.000.000,00. O banco aceita até
 * R$ 1.000.000.000,00; este limite é da **tela**, e existe para que um zero a
 * mais digitado por engano seja recusado com uma frase em vez de virar uma
 * fatura de um bilhão que só o cancelamento desfaz.
 */
export const VALOR_MAXIMO_ITEM_AVULSA_CENTAVOS = 100_000_000;

export type EstadoAvulsa = {
  erro?: string;
  campos?: Record<string, string>;
  /** Número da fatura criada, para a tela confirmar com o que a pessoa vê. */
  criada?: { numero: string; totalCentavos: number };
  tentativa: number;
};

export const ESTADO_AVULSA_INICIAL: EstadoAvulsa = { tentativa: 0 };

// ---------------------------------------------------------------------------
// Atraso: a única definição
// ---------------------------------------------------------------------------

/**
 * Dias corridos entre duas datas civis, nunca negativo.
 *
 * Mora aqui, e não nos dois módulos que precisam dela, porque é a aritmética
 * que sustenta a faixa de inadimplência — e `Math.max(0, …)` repetido em dois
 * arquivos é a forma mais discreta de as duas telas começarem a discordar.
 */
export function diasEntreDatas(de: string, ate: string): number {
  const inicio = Date.parse(`${de}T00:00:00.000Z`);
  const fim = Date.parse(`${ate}T00:00:00.000Z`);
  if (!Number.isFinite(inicio) || !Number.isFinite(fim)) return 0;
  return Math.max(0, Math.round((fim - inicio) / 86_400_000));
}

/**
 * Se a fatura está atrasada, e há quantos dias. **Única** produtora dessa
 * resposta, pelo mesmo motivo de `situacaoDaFatura` ser a única produtora da
 * situação.
 *
 * A pergunta é derivada da **situação**, e não da data crua. A diferença
 * aparece num caso real: a rotina de vencimento (`marcarFaturasVencidas`)
 * recebe o seu `hoje` por parâmetro, e o relatório calcula o dele em
 * `America/Sao_Paulo`. Quando os dois discordam por um dia, existe fatura com
 * `status = 'VENCIDA'` no banco e `vencimento_em >= hoje` na conta da tela.
 * `situacaoDaFatura` já trata esse caso e devolve `VENCIDO`; uma comparação de
 * data ao lado dela devolvia `false`, e a mesma página passava a afirmar três
 * coisas diferentes — "1 fatura vencida" no status, "R$ 0,00" no total vencido
 * e "nenhuma fatura atrasada" na inadimplência. Achado da revisão da 5.12.
 *
 * Por isso o piso de **1 dia**: fatura que o banco marcou como vencida está
 * atrasada, mesmo quando a subtração de datas dá zero. Sem o piso ela cairia
 * fora de todas as faixas e a soma das faixas deixaria de fechar com o total.
 */
export function atrasoDaFatura(
  dados: { situacao: SituacaoCobranca; vencimentoEm: string },
  hoje: string,
): { atrasada: boolean; dias: number } {
  const atrasada =
    dados.situacao === 'VENCIDO' ||
    (dados.situacao === 'PARCIAL' && dados.vencimentoEm < hoje);
  if (!atrasada) return { atrasada: false, dias: 0 };
  return { atrasada: true, dias: Math.max(1, diasEntreDatas(dados.vencimentoEm, hoje)) };
}
