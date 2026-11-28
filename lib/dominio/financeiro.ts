/**
 * Vocabulário do financeiro: estados de assinatura, fatura e pagamento, tipos
 * de receita e meios de recebimento (seções 5.5, 6.5 e 7).
 *
 * Módulo **sem nenhum import**, como `dinheiro.ts` e `proposta.ts`: parte das
 * telas da Central que mostram fatura é `'use client'`, e um módulo que
 * alcançasse o banco quebraria o build do cliente — foi o defeito D-111.
 *
 * As listas daqui são a **única** lista: os `CHECK` de `021_financeiro.sql`
 * repetem estes nomes e o teste de schema compara os dois lados. Nome de estado
 * em dois lugares que divergem é fatura que a tela não sabe desenhar.
 */

/** Estados da assinatura (seção 7, linha "Assinatura"). */
export const STATUS_ASSINATURA = [
  'PENDENTE',
  'ATIVA',
  'EM_ATRASO',
  'SUSPENSA',
  'CANCELADA',
  'ENCERRADA',
] as const;

export type StatusAssinatura = (typeof STATUS_ASSINATURA)[number];

export function eStatusAssinatura(valor: unknown): valor is StatusAssinatura {
  return typeof valor === 'string' && (STATUS_ASSINATURA as readonly string[]).includes(valor);
}

/** Assinatura que já não cobra nada: fim de linha, sem volta. */
export const STATUS_ASSINATURA_TERMINAIS: readonly StatusAssinatura[] = ['CANCELADA', 'ENCERRADA'];

/**
 * Assinatura que gera fatura. `SUSPENSA` não gera — é o que a política de
 * inadimplência (tarefa 5.14) desliga sem apagar a contratação — e `PENDENTE`
 * também não, porque é a assinatura que existe antes de o primeiro ciclo abrir.
 */
export const STATUS_ASSINATURA_QUE_COBRA: readonly StatusAssinatura[] = ['ATIVA', 'EM_ATRASO'];

/** Estados da fatura (seção 7, linha "Fatura"; a seção 5.5 lista os visíveis). */
export const STATUS_FATURA = [
  'RASCUNHO',
  'ABERTA',
  'EM_PROCESSAMENTO',
  'PAGA',
  'VENCIDA',
  'ESTORNADA',
  'CANCELADA',
] as const;

export type StatusFatura = (typeof STATUS_FATURA)[number];

export function eStatusFatura(valor: unknown): valor is StatusFatura {
  return typeof valor === 'string' && (STATUS_FATURA as readonly string[]).includes(valor);
}

/** Fatura encerrada: não recebe pagamento novo nem volta a cobrar. */
export const STATUS_FATURA_TERMINAIS: readonly StatusFatura[] = ['ESTORNADA', 'CANCELADA'];

/** Fatura que a empresa pode pagar agora. */
export const STATUS_FATURA_PAGAVEIS: readonly StatusFatura[] = ['ABERTA', 'VENCIDA'];

/**
 * Para onde cada estado de fatura pode ir.
 *
 * Mapa explícito, e não "qualquer um para qualquer um": sem ele, uma fatura
 * estornada voltaria a `ABERTA` e seria cobrada de novo. O banco cobra o mesmo
 * por gatilho — este mapa é o que a aplicação consulta antes de tentar.
 */
export const TRANSICOES_FATURA: Record<StatusFatura, readonly StatusFatura[]> = {
  RASCUNHO: ['ABERTA', 'CANCELADA'],
  ABERTA: ['EM_PROCESSAMENTO', 'PAGA', 'VENCIDA', 'CANCELADA'],
  EM_PROCESSAMENTO: ['ABERTA', 'PAGA', 'VENCIDA', 'CANCELADA'],
  VENCIDA: ['EM_PROCESSAMENTO', 'PAGA', 'CANCELADA'],
  PAGA: ['ESTORNADA'],
  ESTORNADA: [],
  CANCELADA: [],
};

export function transicaoDeFaturaPermitida(de: StatusFatura, para: StatusFatura): boolean {
  return TRANSICOES_FATURA[de].includes(para);
}

/** Para onde cada estado de assinatura pode ir (seção 7: transições auditadas). */
export const TRANSICOES_ASSINATURA: Record<StatusAssinatura, readonly StatusAssinatura[]> = {
  PENDENTE: ['ATIVA', 'CANCELADA'],
  ATIVA: ['EM_ATRASO', 'SUSPENSA', 'CANCELADA', 'ENCERRADA'],
  EM_ATRASO: ['ATIVA', 'SUSPENSA', 'CANCELADA', 'ENCERRADA'],
  SUSPENSA: ['ATIVA', 'CANCELADA', 'ENCERRADA'],
  CANCELADA: [],
  ENCERRADA: [],
};

export function transicaoDeAssinaturaPermitida(
  de: StatusAssinatura,
  para: StatusAssinatura,
): boolean {
  return TRANSICOES_ASSINATURA[de].includes(para);
}

/**
 * Estados do pagamento. São as palavras da seção 6.5 ("recebidos, pendentes,
 * parciais, estornados e vencidos") menos "vencido", que é estado da **fatura**
 * e não do pagamento: cobrança que não entrou não é linha de pagamento, é
 * tentativa — e tentativa tem tabela própria (`cobranca_tentativas`).
 */
export const STATUS_PAGAMENTO = ['PENDENTE', 'PARCIAL', 'RECEBIDO', 'ESTORNADO'] as const;

export type StatusPagamento = (typeof STATUS_PAGAMENTO)[number];

export function eStatusPagamento(valor: unknown): valor is StatusPagamento {
  return typeof valor === 'string' && (STATUS_PAGAMENTO as readonly string[]).includes(valor);
}

/** Pagamento que entra na soma do que a fatura já recebeu. */
export const STATUS_PAGAMENTO_QUE_ABATE: readonly StatusPagamento[] = ['PARCIAL', 'RECEBIDO'];

/**
 * Tipo de receita (seção 6.5: "implantação, integração e serviços adicionais",
 * além da mensalidade e do que a infraestrutura faturada pela Flex gera).
 */
export const TIPOS_RECEITA = [
  'MENSALIDADE',
  'IMPLANTACAO',
  'INTEGRACAO',
  'SERVICO_ADICIONAL',
  'INFRAESTRUTURA',
  'MULTA_OU_JUROS',
  'OUTRO',
] as const;

export type TipoReceita = (typeof TIPOS_RECEITA)[number];

export function eTipoReceita(valor: unknown): valor is TipoReceita {
  return typeof valor === 'string' && (TIPOS_RECEITA as readonly string[]).includes(valor);
}

/**
 * Meio pelo qual o dinheiro chegou. `TRANSFERENCIA` e `OUTRO` existem para o
 * lançamento manual da seção 6.5, que acontece fora do gateway.
 */
export const MEIOS_PAGAMENTO = ['CARTAO', 'PIX', 'BOLETO', 'TRANSFERENCIA', 'OUTRO'] as const;

export type MeioPagamento = (typeof MEIOS_PAGAMENTO)[number];

export function eMeioPagamento(valor: unknown): valor is MeioPagamento {
  return typeof valor === 'string' && (MEIOS_PAGAMENTO as readonly string[]).includes(valor);
}

/**
 * De onde veio o lançamento. `MANUAL` é o da seção 6.5 — e é o único que exige
 * justificativa escrita e autor, porque é o único que alguém digita.
 */
export const ORIGENS_PAGAMENTO = ['GATEWAY', 'MANUAL'] as const;

export type OrigemPagamento = (typeof ORIGENS_PAGAMENTO)[number];

export function eOrigemPagamento(valor: unknown): valor is OrigemPagamento {
  return typeof valor === 'string' && (ORIGENS_PAGAMENTO as readonly string[]).includes(valor);
}

/** Situação do cartão tokenizado guardado. */
export const STATUS_CARTAO = ['ATIVO', 'REMOVIDO', 'EXPIRADO'] as const;

export type StatusCartao = (typeof STATUS_CARTAO)[number];

export function eStatusCartao(valor: unknown): valor is StatusCartao {
  return typeof valor === 'string' && (STATUS_CARTAO as readonly string[]).includes(valor);
}

/**
 * Quantos cartões uma empresa mantém ativos: o principal e o alternativo
 * ("cartão principal e, se suportado, cartão alternativo", seção 5.5). Dois, e
 * não "quantos quiser": cada cartão guardado é um dado de pagamento a mais sob
 * responsabilidade da Flex, e a tela precisa dizer qual cobra primeiro.
 */
export const MAXIMO_CARTOES_ATIVOS = 2;

/** Resultado de uma tentativa de cobrança (histórico da seção 5.5). */
export const RESULTADOS_TENTATIVA = ['SUCESSO', 'FALHA', 'PENDENTE'] as const;

export type ResultadoTentativa = (typeof RESULTADOS_TENTATIVA)[number];

export function eResultadoTentativa(valor: unknown): valor is ResultadoTentativa {
  return typeof valor === 'string' && (RESULTADOS_TENTATIVA as readonly string[]).includes(valor);
}

export const ROTULO_STATUS_ASSINATURA: Record<StatusAssinatura, string> = {
  PENDENTE: 'Pendente',
  ATIVA: 'Ativa',
  EM_ATRASO: 'Em atraso',
  SUSPENSA: 'Suspensa',
  CANCELADA: 'Cancelada',
  ENCERRADA: 'Encerrada',
};

export const ROTULO_STATUS_FATURA: Record<StatusFatura, string> = {
  RASCUNHO: 'Rascunho',
  ABERTA: 'Aberta',
  EM_PROCESSAMENTO: 'Em processamento',
  PAGA: 'Paga',
  VENCIDA: 'Vencida',
  ESTORNADA: 'Estornada',
  CANCELADA: 'Cancelada',
};

export const ROTULO_STATUS_PAGAMENTO: Record<StatusPagamento, string> = {
  PENDENTE: 'Pendente',
  PARCIAL: 'Parcial',
  RECEBIDO: 'Recebido',
  ESTORNADO: 'Estornado',
};

export const ROTULO_TIPO_RECEITA: Record<TipoReceita, string> = {
  MENSALIDADE: 'Mensalidade',
  IMPLANTACAO: 'Implantação',
  INTEGRACAO: 'Integração',
  SERVICO_ADICIONAL: 'Serviço adicional',
  INFRAESTRUTURA: 'Infraestrutura',
  MULTA_OU_JUROS: 'Multa ou juros',
  OUTRO: 'Outro',
};

export const ROTULO_MEIO_PAGAMENTO: Record<MeioPagamento, string> = {
  CARTAO: 'Cartão',
  PIX: 'Pix',
  BOLETO: 'Boleto',
  TRANSFERENCIA: 'Transferência',
  OUTRO: 'Outro meio',
};

export const ROTULO_ORIGEM_PAGAMENTO: Record<OrigemPagamento, string> = {
  GATEWAY: 'Gateway de pagamento',
  MANUAL: 'Lançamento manual',
};

/**
 * Competência contábil, no formato `AAAA-MM` (seção 6.5: "contas a receber por
 * cliente e competência"). Mês, e não data: competência é o período a que a
 * receita pertence, independente do dia em que a fatura vence.
 */
export function eCompetencia(valor: unknown): boolean {
  return typeof valor === 'string' && /^[2-9]\d{3}-(0[1-9]|1[0-2])$/.test(valor);
}

/** "2026-03" → "03/2026", que é como se lê competência em português. */
export function formatarCompetencia(competencia: string): string {
  if (!eCompetencia(competencia)) return competencia;
  return `${competencia.slice(5, 7)}/${competencia.slice(0, 4)}`;
}

/** Quantos meses cada periodicidade de pagamento cobre. Usado para andar o ciclo. */
export const MESES_POR_PERIODICIDADE = {
  MENSAL: 1,
  TRIMESTRAL: 3,
  SEMESTRAL: 6,
  ANUAL: 12,
} as const;

/**
 * Soma dos itens, em centavos. Existe para que o total da fatura e o total que
 * a tela mostra nunca sejam calculados por dois caminhos diferentes.
 */
export function somarItens(
  itens: readonly { quantidade: number; valorUnitarioCentavos: number }[],
): number {
  return itens.reduce((total, item) => total + item.quantidade * item.valorUnitarioCentavos, 0);
}
