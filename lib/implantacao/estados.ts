/**
 * Vocabulário da implantação: estado, lado responsável e checklist de partida
 * (seções 6.8 e 7).
 *
 * Os seis estados vêm da seção 7 tal como ela os escreve — não iniciada; em
 * andamento; aguardando cliente; homologação; concluída; bloqueada —, e a regra
 * essencial da mesma linha ("acesso ao produto só é liberado quando
 * autorizado") é cobrada em `lib/produto/acesso-produto.ts`, não aqui.
 *
 * Este módulo não lê banco e não confere permissão: é tabela de verdade do
 * domínio, importada pelo Painel, pela trava do acesso e pelos testes. Quem
 * escreve estado é `lib/implantacao/implantacao.ts`, e é lá que a transição é
 * cobrada.
 */

// ---------------------------------------------------------------------------
// Estado
// ---------------------------------------------------------------------------

export const ESTADOS_IMPLANTACAO = [
  'NAO_INICIADA',
  'EM_ANDAMENTO',
  'AGUARDANDO_CLIENTE',
  'HOMOLOGACAO',
  'CONCLUIDA',
  'BLOQUEADA',
] as const;

export type EstadoImplantacao = (typeof ESTADOS_IMPLANTACAO)[number];

export const ROTULO_ESTADO: Record<EstadoImplantacao, string> = {
  NAO_INICIADA: 'Não iniciada',
  EM_ANDAMENTO: 'Em andamento',
  AGUARDANDO_CLIENTE: 'Aguardando cliente',
  HOMOLOGACAO: 'Homologação',
  CONCLUIDA: 'Concluída',
  BLOQUEADA: 'Bloqueada',
};

/**
 * O que cada estado quer dizer para quem trabalha na fila.
 *
 * A frase existe por um motivo prático: "homologação" e "aguardando cliente"
 * são o par que mais se confunde — nos dois a bola está com o cliente, mas num
 * deles ele está testando o ambiente pronto e no outro ele deve alguma coisa.
 */
export const APOIO_ESTADO: Record<EstadoImplantacao, string> = {
  NAO_INICIADA: 'O projeto existe e ninguém começou.',
  EM_ANDAMENTO: 'A Flex está provisionando e configurando.',
  AGUARDANDO_CLIENTE: 'Falta alguma coisa que só o cliente entrega.',
  HOMOLOGACAO: 'O ambiente está de pé e o cliente está validando.',
  CONCLUIDA: 'Entrada em produção aprovada. Só aqui o acesso pode ser liberado.',
  BLOQUEADA: 'Parada por um impedimento registrado na observação.',
};

export function eEstadoImplantacao(valor: string): valor is EstadoImplantacao {
  return (ESTADOS_IMPLANTACAO as readonly string[]).includes(valor);
}

/**
 * Transições permitidas.
 *
 * Três decisões, e nenhuma delas é arbitrária:
 *
 *  1. **`CONCLUIDA` não é terminal.** Implantação aprovada por engano precisa
 *     voltar, e o caminho de volta é `EM_ANDAMENTO` ou `BLOQUEADA` — o que
 *     derruba a trava do acesso ao produto no mesmo instante, porque a trava lê
 *     o estado de agora e não o de quando a liberação foi feita;
 *  2. **`BLOQUEADA` sai para `EM_ANDAMENTO`.** Desbloquear é retomar o
 *     trabalho, não pular para homologação: o que estava impedido precisa ser
 *     refeito antes de ser validado;
 *  3. **`NAO_INICIADA` não recebe ninguém de volta.** "Nunca começou" é um fato
 *     sobre o passado, e voltar a ele apagaria a data de início.
 */
export const TRANSICOES_IMPLANTACAO: Record<EstadoImplantacao, readonly EstadoImplantacao[]> = {
  NAO_INICIADA: ['EM_ANDAMENTO', 'BLOQUEADA'],
  EM_ANDAMENTO: ['AGUARDANDO_CLIENTE', 'HOMOLOGACAO', 'BLOQUEADA'],
  AGUARDANDO_CLIENTE: ['EM_ANDAMENTO', 'HOMOLOGACAO', 'BLOQUEADA'],
  HOMOLOGACAO: ['EM_ANDAMENTO', 'AGUARDANDO_CLIENTE', 'CONCLUIDA', 'BLOQUEADA'],
  CONCLUIDA: ['EM_ANDAMENTO', 'BLOQUEADA'],
  BLOQUEADA: ['EM_ANDAMENTO'],
};

export function transicaoPermitida(de: EstadoImplantacao, para: EstadoImplantacao): boolean {
  return TRANSICOES_IMPLANTACAO[de].includes(para);
}

/**
 * O único estado em que a entrada em produção está aprovada.
 *
 * Uma constante, e não o literal `'CONCLUIDA'` espalhado pelas consultas: é ela
 * que a trava do acesso ao produto compara, e um literal errado numa consulta
 * nova é exatamente o furo que a tarefa 6.15 pede para testar.
 */
export const ESTADO_QUE_AUTORIZA_PRODUCAO: EstadoImplantacao = 'CONCLUIDA';

/** Estado em que ninguém está trabalhando: entra primeiro na lista do Painel. */
export const ESTADOS_ABERTOS: readonly EstadoImplantacao[] = [
  'NAO_INICIADA',
  'EM_ANDAMENTO',
  'AGUARDANDO_CLIENTE',
  'HOMOLOGACAO',
  'BLOQUEADA',
];

// ---------------------------------------------------------------------------
// Lado responsável pelo item
// ---------------------------------------------------------------------------

export const LADOS_ITEM = ['FLEX', 'CLIENTE'] as const;
export type LadoItem = (typeof LADOS_ITEM)[number];

export const ROTULO_LADO: Record<LadoItem, string> = {
  FLEX: 'Flex',
  CLIENTE: 'Cliente',
};

export function eLadoItem(valor: string): valor is LadoItem {
  return (LADOS_ITEM as readonly string[]).includes(valor);
}

// ---------------------------------------------------------------------------
// Limites de texto, iguais aos CHECK da migração 106
// ---------------------------------------------------------------------------

export const LIMITES_IMPLANTACAO = {
  tituloMin: 3,
  tituloMax: 160,
  observacaoItemMax: 1000,
  observacaoMax: 2000,
} as const;

// ---------------------------------------------------------------------------
// Checklist de partida
// ---------------------------------------------------------------------------

/**
 * O checklist com que uma implantação nasce.
 *
 * Existe porque checklist vazio é checklist que ninguém preenche: a equipe abre
 * a ficha, vê a lista do que a Flex sempre faz e tira ou acrescenta o que aquele
 * cliente exige. Os seis itens saem do que as seções 4 a 6 já tratam como
 * condição de entrada em produção — contrato formalizado, documento aprovado,
 * ambiente provisionado, dado migrado, treinamento feito e endereço conferido.
 *
 * Nenhum deles é checado automaticamente contra outro módulo, e isso é
 * deliberado: marcar "contrato formalizado" lendo a tabela de contratos
 * transformaria a conferência da equipe em palpite do sistema, e o item que
 * falta na vida real continuaria marcado na tela. Quem marca é uma pessoa, com
 * nome na trilha.
 */
export const CHECKLIST_PADRAO: readonly {
  titulo: string;
  obrigatorio: boolean;
  responsavel: LadoItem;
}[] = [
  { titulo: 'Contrato formalizado e aceite registrado', obrigatorio: true, responsavel: 'FLEX' },
  { titulo: 'Documentos obrigatórios aprovados', obrigatorio: true, responsavel: 'FLEX' },
  { titulo: 'Ambiente provisionado e monitorado', obrigatorio: true, responsavel: 'FLEX' },
  { titulo: 'Endereços do ambiente conferidos', obrigatorio: true, responsavel: 'FLEX' },
  { titulo: 'Dados e acervo inicial carregados', obrigatorio: false, responsavel: 'CLIENTE' },
  { titulo: 'Treinamento da equipe do cliente', obrigatorio: false, responsavel: 'CLIENTE' },
];
