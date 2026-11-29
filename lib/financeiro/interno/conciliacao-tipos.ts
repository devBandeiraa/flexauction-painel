/**
 * Vocabulário da conciliação financeira no Painel (seção 6.5; tarefa 5.11).
 *
 * Módulo **sem nenhum import de servidor**, pelo mesmo motivo de
 * `contas-tipos.ts`: o formulário do lançamento manual é `'use client'`, e
 * arrastar `lib/db` ou `next/headers` para dentro dele pelo nome de um campo é
 * o defeito D-111.
 */

// ---------------------------------------------------------------------------
// Divergências
// ---------------------------------------------------------------------------

/**
 * O que pode estar fora de lugar entre o que a Flex registra e o que o dinheiro
 * diz. Lista fechada: divergência nova é decisão, não string improvisada.
 *
 * Duas famílias, e a diferença importa para a tela:
 *
 *  * **internas** — saem só dos nossos registros, e por isso valem sempre,
 *    inclusive sem gateway contratado: `SOMA_DIVERGENTE`,
 *    `PAGO_SEM_PAGAMENTO` e `PAGAMENTO_EM_FATURA_ENCERRADA`;
 *  * **de confronto** — exigem o gateway respondendo de verdade:
 *    `VALOR_DIFERENTE`, `SITUACAO_DIFERENTE` e `AUSENTE_NO_GATEWAY`.
 *
 * `eDivergenciaDeConfronto` é quem separa as duas, para que uma família nunca
 * apareça na seção da outra — mostrar divergência interna como "achado do
 * gateway" é inventar telemetria que não existe.
 */
export const TIPOS_DIVERGENCIA = [
  'VALOR_DIFERENTE',
  'SITUACAO_DIFERENTE',
  'AUSENTE_NO_GATEWAY',
  'SOMA_DIVERGENTE',
  'PAGO_SEM_PAGAMENTO',
  'PAGAMENTO_EM_FATURA_ENCERRADA',
] as const;

export type TipoDivergencia = (typeof TIPOS_DIVERGENCIA)[number];

const DE_CONFRONTO: readonly TipoDivergencia[] = [
  'VALOR_DIFERENTE',
  'SITUACAO_DIFERENTE',
  'AUSENTE_NO_GATEWAY',
];

export function eDivergenciaDeConfronto(tipo: TipoDivergencia): boolean {
  return DE_CONFRONTO.includes(tipo);
}

export const ROTULO_DIVERGENCIA: Record<TipoDivergencia, string> = {
  VALOR_DIFERENTE: 'Valor diferente do gateway',
  SITUACAO_DIFERENTE: 'Situação diferente do gateway',
  AUSENTE_NO_GATEWAY: 'Pagamento que o gateway não conhece',
  SOMA_DIVERGENTE: 'Soma da fatura fora dos pagamentos',
  PAGO_SEM_PAGAMENTO: 'Fatura paga sem pagamento registrado',
  PAGAMENTO_EM_FATURA_ENCERRADA: 'Pagamento em fatura cancelada ou estornada',
};

/** O que fazer com cada divergência. Achado sem próximo passo é achado inútil. */
export const EXPLICACAO_DIVERGENCIA: Record<TipoDivergencia, string> = {
  VALOR_DIFERENTE:
    'O gateway confirmou um valor e o pagamento registrado aqui tem outro. Confira o extrato ' +
    'antes de qualquer lançamento: a diferença pode ser tarifa, estorno parcial ou erro de digitação.',
  SITUACAO_DIFERENTE:
    'O gateway e a plataforma discordam sobre o estado da cobrança. O webhook pode ter sido ' +
    'perdido; reprocessar é o caminho, não editar o pagamento.',
  AUSENTE_NO_GATEWAY:
    'Há pagamento com identificador de gateway que o gateway não encontra. Verifique se o ' +
    'identificador foi digitado à mão ou se a conta consultada é a mesma que cobrou.',
  SOMA_DIVERGENTE:
    'O valor pago gravado na fatura não bate com a soma dos pagamentos que abatem. É defeito de ' +
    'dado, não de operação: nenhum lançamento novo corrige isso.',
  PAGO_SEM_PAGAMENTO:
    'A fatura está marcada como paga e não existe pagamento que a sustente. Lançar o pagamento ' +
    'que entrou, com justificativa, é o que fecha a conta.',
  PAGAMENTO_EM_FATURA_ENCERRADA:
    'Entrou dinheiro em fatura cancelada ou estornada. Isso é devolução a tratar, não receita.',
};

/** Por que o confronto com o gateway não aconteceu. */
export const MOTIVOS_SEM_CONFRONTO = [
  'SEM_ADAPTADOR_REAL',
  'SEM_PAGAMENTO_DE_GATEWAY',
  'GATEWAY_INDISPONIVEL',
] as const;

export type MotivoSemConfronto = (typeof MOTIVOS_SEM_CONFRONTO)[number];

/**
 * O texto do estado vazio honesto. Nenhuma destas frases insinua número:
 * com o adaptador `dev` a tela diz que não há com que confrontar, e é tudo o
 * que ela pode dizer sem inventar.
 */
export const EXPLICACAO_SEM_CONFRONTO: Record<MotivoSemConfronto, string> = {
  SEM_ADAPTADOR_REAL:
    'Nenhum gateway de pagamento está contratado, então não existe extrato para confrontar. ' +
    'Enquanto isso, o que entra por transferência, Pix ou boleto fora da plataforma se registra ' +
    'aqui pelo lançamento manual, sempre com justificativa.',
  SEM_PAGAMENTO_DE_GATEWAY:
    'Não há pagamento de origem gateway no recorte escolhido. O confronto só tem o que comparar ' +
    'depois da primeira cobrança automática.',
  GATEWAY_INDISPONIVEL:
    'O gateway não respondeu à consulta. Nada foi confrontado — e nenhum número foi estimado no ' +
    'lugar dele. Tente de novo mais tarde.',
};

// ---------------------------------------------------------------------------
// Lançamento manual: campos do formulário e limites
// ---------------------------------------------------------------------------

/** Nomes dos campos, em um lugar só: renomear num lado é gravar silêncio. */
export const CAMPO_LANCAMENTO = {
  fatura: 'fatura',
  valor: 'valor',
  meio: 'meio',
  recebidoEm: 'recebido_em',
  justificativa: 'justificativa',
} as const;

/**
 * Mínimo da justificativa, em caracteres depois do `trim`. Dez é o que o
 * `CHECK` de `payments` já exige em `021_financeiro.sql`: a tela repete o
 * número do banco em vez de adivinhar outro.
 */
export const MINIMO_JUSTIFICATIVA_LANCAMENTO = 10;
export const LIMITE_JUSTIFICATIVA_LANCAMENTO = 600;

/**
 * Teto por lançamento, em centavos: R$ 1.000.000,00. O mesmo da cobrança
 * avulsa, e pelo mesmo motivo — um zero a mais digitado por engano é recusado
 * com uma frase em vez de virar um pagamento que não se apaga.
 */
export const VALOR_MAXIMO_LANCAMENTO_CENTAVOS = 100_000_000;

export type EstadoLancamento = {
  erro?: string;
  campos?: Record<string, string>;
  /** O que a tela confirma: fatura, quanto entrou e quanto sobrou. */
  lancado?: {
    numeroFatura: string;
    valorCentavos: number;
    saldoRestanteCentavos: number;
    faturaQuitada: boolean;
  };
  tentativa: number;
};

export const ESTADO_LANCAMENTO_INICIAL: EstadoLancamento = { tentativa: 0 };
