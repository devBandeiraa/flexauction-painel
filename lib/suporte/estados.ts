/**
 * Vocabulário do chamado: categoria, prioridade, status e visibilidade
 * (seções 5.8 e 6.8).
 *
 * A seção 7 da especificação não lista estado de chamado — ela cobre cadastro,
 * cliente, contrato, assinatura, fatura, implantação, infraestrutura e
 * documento. Os cinco daqui foram escolhidos pelo que a seção 6.8 exige da
 * fila: separar "ninguém pegou" de "estou atendendo", registrar que a bola está
 * com o cliente (é o que para o relógio de resolução, na 6.13), e distinguir
 * "resolvido" de "encerrado" — porque chamado resolvido que o cliente reabre é
 * rotina, e chamado fechado é fim de linha. Ver D-B01.
 *
 * Este módulo não lê banco e não confere permissão: é tabela de verdade do
 * domínio, importada pela Central, pelo Painel e pelos testes. Quem escreve
 * estado é `lib/suporte/chamados.ts`, e é lá que a transição é cobrada.
 */

// ---------------------------------------------------------------------------
// Categoria
// ---------------------------------------------------------------------------

export const CATEGORIAS_TICKET = [
  'ACESSO',
  'FINANCEIRO',
  'TECNICO',
  'CADASTRO',
  'DUVIDA',
  'OUTRO',
] as const;

export type CategoriaTicket = (typeof CATEGORIAS_TICKET)[number];

/**
 * Rótulo e frase de apoio de cada categoria.
 *
 * A frase existe porque categoria mal escolhida é chamado na fila errada, e a
 * pessoa que abre não sabe como a Flex divide o trabalho. "Acesso" e "Técnico"
 * são o par que mais se confunde: um é não conseguir entrar, o outro é o
 * sistema se comportando mal depois de entrar.
 */
export const ROTULO_CATEGORIA: Record<CategoriaTicket, { titulo: string; apoio: string }> = {
  ACESSO: {
    titulo: 'Acesso ao sistema',
    apoio: 'Login, senha, segundo fator ou endereço do ambiente de leilões.',
  },
  FINANCEIRO: {
    titulo: 'Financeiro',
    apoio: 'Fatura, cobrança, nota fiscal, cartão ou dados de faturamento.',
  },
  TECNICO: {
    titulo: 'Problema técnico',
    apoio: 'Erro, lentidão ou comportamento inesperado no sistema de leilões.',
  },
  CADASTRO: {
    titulo: 'Cadastro e documentos',
    apoio: 'Dados da empresa, documentos, contatos e usuários da Central.',
  },
  DUVIDA: {
    titulo: 'Dúvida de uso',
    apoio: 'Como fazer alguma coisa no sistema ou na Central.',
  },
  OUTRO: {
    titulo: 'Outro assunto',
    apoio: 'Qualquer coisa que não se encaixe nas opções acima.',
  },
};

export function eCategoria(valor: string): valor is CategoriaTicket {
  return (CATEGORIAS_TICKET as readonly string[]).includes(valor);
}

// ---------------------------------------------------------------------------
// Prioridade
// ---------------------------------------------------------------------------

export const PRIORIDADES_TICKET = ['BAIXA', 'MEDIA', 'ALTA', 'CRITICA'] as const;
export type PrioridadeTicket = (typeof PRIORIDADES_TICKET)[number];

export const ROTULO_PRIORIDADE: Record<PrioridadeTicket, string> = {
  BAIXA: 'Baixa',
  MEDIA: 'Média',
  ALTA: 'Alta',
  CRITICA: 'Crítica',
};

/**
 * O que cada nível quer dizer, na linguagem de quem abre o chamado.
 *
 * Sem isto, todo chamado chega "crítico": a escala só funciona se o texto disser
 * o custo de escolher cada degrau. A Flex reclassifica (`prioridade`), e o que
 * o cliente marcou continua registrado (`prioridade_sugerida`).
 */
export const APOIO_PRIORIDADE: Record<PrioridadeTicket, string> = {
  BAIXA: 'Pode esperar. Nada parado por causa disso.',
  MEDIA: 'Atrapalha o dia, mas há como trabalhar.',
  ALTA: 'Uma operação importante está parada.',
  CRITICA: 'A empresa não consegue operar leilão agora.',
};

export function ePrioridade(valor: string): valor is PrioridadeTicket {
  return (PRIORIDADES_TICKET as readonly string[]).includes(valor);
}

// ---------------------------------------------------------------------------
// Status
// ---------------------------------------------------------------------------

export const STATUS_TICKET = [
  'ABERTO',
  'EM_ATENDIMENTO',
  'AGUARDANDO_CLIENTE',
  'RESOLVIDO',
  'FECHADO',
] as const;

export type StatusTicket = (typeof STATUS_TICKET)[number];

export const ROTULO_STATUS: Record<StatusTicket, string> = {
  ABERTO: 'Aberto',
  EM_ATENDIMENTO: 'Em atendimento',
  AGUARDANDO_CLIENTE: 'Aguardando você',
  RESOLVIDO: 'Resolvido',
  FECHADO: 'Fechado',
};

/** O mesmo estado, dito para a equipe da Flex. "Aguardando você" é da Central. */
export const ROTULO_STATUS_INTERNO: Record<StatusTicket, string> = {
  ...ROTULO_STATUS,
  AGUARDANDO_CLIENTE: 'Aguardando cliente',
};

/** Estado encerrado: não entra na fila de trabalho nem conta para SLA aberto. */
export const STATUS_ENCERRADOS: readonly StatusTicket[] = ['RESOLVIDO', 'FECHADO'];

export function eStatus(valor: string): valor is StatusTicket {
  return (STATUS_TICKET as readonly string[]).includes(valor);
}

export function encerrado(status: StatusTicket): boolean {
  return STATUS_ENCERRADOS.includes(status);
}

/**
 * Transições permitidas.
 *
 * `FECHADO` é terminal de propósito: chamado fechado não volta. Quem precisa do
 * assunto de novo abre outro, que nasce com protocolo próprio — e a fila não
 * perde a conta de quantas vezes aquilo aconteceu. `RESOLVIDO` não é terminal:
 * a resposta do cliente num chamado resolvido o traz de volta para
 * `EM_ATENDIMENTO`, que é o que `responderChamado` faz.
 */
export const TRANSICOES_TICKET: Record<StatusTicket, readonly StatusTicket[]> = {
  ABERTO: ['EM_ATENDIMENTO', 'AGUARDANDO_CLIENTE', 'RESOLVIDO', 'FECHADO'],
  EM_ATENDIMENTO: ['AGUARDANDO_CLIENTE', 'RESOLVIDO', 'FECHADO'],
  AGUARDANDO_CLIENTE: ['EM_ATENDIMENTO', 'RESOLVIDO', 'FECHADO'],
  RESOLVIDO: ['EM_ATENDIMENTO', 'FECHADO'],
  FECHADO: [],
};

export function transicaoPermitida(de: StatusTicket, para: StatusTicket): boolean {
  return TRANSICOES_TICKET[de].includes(para);
}

// ---------------------------------------------------------------------------
// Visibilidade e lado
// ---------------------------------------------------------------------------

export const VISIBILIDADES = ['PUBLICA', 'INTERNA'] as const;
export type Visibilidade = (typeof VISIBILIDADES)[number];

export const LADOS = ['CLIENTE', 'FLEX'] as const;
export type LadoMensagem = (typeof LADOS)[number];

/**
 * A visibilidade que a Central pode ler. Uma constante, e não um literal
 * espalhado pelas consultas: é ela que separa comentário interno de resposta ao
 * cliente, e um literal errado numa consulta nova é o vazamento que a tarefa
 * 6.13 pede para testar.
 */
export const VISIBILIDADE_DO_CLIENTE: Visibilidade = 'PUBLICA';

// ---------------------------------------------------------------------------
// Limites de texto, iguais aos CHECK da migração 104
// ---------------------------------------------------------------------------

export const LIMITES = {
  assuntoMin: 3,
  assuntoMax: 160,
  descricaoMin: 10,
  descricaoMax: 5000,
  mensagemMin: 1,
  mensagemMax: 5000,
} as const;
