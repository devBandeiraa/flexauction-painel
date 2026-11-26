/**
 * Estado que os controles da ficha do interessado recebem de volta das Server
 * Actions.
 *
 * Módulo **sem nenhum import**, pelo mesmo motivo de `lib/cadastro/estados.ts`:
 * é o único pedaço que atravessa a fronteira servidor/cliente. O componente dos
 * controles é `'use client'` e não pode importar módulo que puxe `next/headers`
 * ou o banco.
 *
 * Um tipo só para os três controles (classificação, responsável, origem), e não
 * três quase iguais: o que muda entre eles é a mensagem, não a forma da
 * resposta. Cada formulário guarda a sua própria instância, então o aviso de um
 * nunca aparece embaixo do outro.
 */
export type EstadoControleLead = {
  /** `true` quando a mudança foi gravada. */
  salvo?: boolean;
  /**
   * `true` quando a requisição passou e nada mudou — reenviar o mesmo valor.
   * Estado diferente de `salvo`: não houve gravação nem linha de trilha, e
   * dizer "salvo" ali faria a pessoa procurar na auditoria um evento que não
   * existe.
   */
  semMudanca?: boolean;
  /** Mensagem geral: sessão, CSRF, permissão, cadastro fora do alcance. */
  erro?: string;
  /** Mensagem por campo, na chave do campo do formulário. */
  campos?: Record<string, string>;
  /** Muda a cada resposta: é o que faz o leitor de tela reanunciar o aviso. */
  tentativa?: number;
};

export const ESTADO_CONTROLE_INICIAL: EstadoControleLead = {};

/**
 * Nomes dos campos do formulário dos controles.
 *
 * Moram aqui, e não no fluxo, pelo mesmo motivo do estado: o componente é
 * `'use client'` e o fluxo puxa `next/headers` e o banco. Com os nomes num
 * módulo sem import, as duas pontas e o teste leem a mesma constante em vez de
 * repetir a string — que é como um campo renomeado passa a ser ignorado em
 * silêncio pelo servidor.
 */
export const CAMPO = {
  lead: 'leadId',
  classificacao: 'classificacao',
  responsavel: 'responsavel',
  motivo: 'motivo',
  canal: 'canal',
  campanha: 'campanha',
  indicadoPor: 'indicadoPor',
  observacao: 'observacao',
  utmSource: 'utmSource',
  utmMedium: 'utmMedium',
  utmCampaign: 'utmCampaign',
  utmTerm: 'utmTerm',
  utmContent: 'utmContent',
} as const;

/** Valor do controle de classificação que significa "tirar a classificação". */
export const SEM_CLASSIFICACAO = '';

/** Valor do seletor de responsável que significa "devolver para a fila". */
export const SEM_RESPONSAVEL_NO_FORM = '';

/**
 * Nomes dos campos do histórico de interações (tarefa 3.4b).
 *
 * Separados de `CAMPO` porque são outro formulário, com outro conjunto de
 * campos — e porque o formulário do histórico envia `interacao` onde os
 * controles enviam `lead`. Mesma razão de existir: as duas pontas e o teste
 * leem a mesma constante.
 */
export const CAMPO_INTERACAO = {
  lead: 'leadId',
  interacao: 'interacaoId',
  tipo: 'tipo',
  canal: 'canalInteracao',
  assunto: 'assunto',
  descricao: 'descricao',
  ocorridaEm: 'ocorridaEm',
  agendadaEm: 'agendadaEm',
  tarefaResponsavel: 'tarefaResponsavel',
  status: 'status',
  motivo: 'motivoExclusao',
} as const;

/** Valor do seletor de responsável da tarefa que significa "ninguém ainda". */
export const SEM_RESPONSAVEL_DE_TAREFA = '';
