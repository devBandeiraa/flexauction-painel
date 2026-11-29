/**
 * Solicitação de upgrade ou downgrade de infraestrutura: estados e regras
 * (seções 5.6, 6.7 e 7; tarefa 6.8).
 *
 * ---------------------------------------------------------------------------
 * A regra que manda neste arquivo
 * ---------------------------------------------------------------------------
 * A seção 7 resume o objeto Infraestrutura em oito estados e uma linha de
 * regra: **"Upgrade requer validação técnica e comercial"**. A seção 5.6
 * acrescenta duas condições — "confirmação de preço e aceite antes da
 * execução" e "não executar upgrade destrutivo ou com risco de
 * indisponibilidade sem confirmação, validação técnica, política de backup e
 * janela de manutenção".
 *
 * Então não existe um botão "executar": existe uma lista de requisitos, e
 * `requisitosDaTransicao` é a única função que decide se um pedido pode andar.
 * Ela é pura e nomeia o que falta, pelos dois motivos de sempre: o teste a
 * alcança sem banco, e a tela consegue dizer à pessoa **qual** condição falta
 * em vez de um "não permitido" que não ensina nada. O banco impõe o mesmo
 * portão em gatilho (`024_infraestrutura.sql`, decisão 6): esta camada existe
 * para explicar, não para substituir.
 *
 * Módulo de tipos e funções puras, sem nenhum import de servidor (D-111): a
 * tela do Painel é `'use client'` e importa daqui.
 */

// ---------------------------------------------------------------------------
// Estados
// ---------------------------------------------------------------------------

/** Os oito estados da seção 7, na ordem em que acontecem. */
export const STATUS_MUDANCA = [
  'SOLICITADA',
  'EM_ANALISE',
  'APROVADA',
  'AGUARDANDO_PAGAMENTO',
  'AGENDADA',
  'EXECUTANDO',
  'CONCLUIDA',
  'RECUSADA',
] as const;

export type StatusMudanca = (typeof STATUS_MUDANCA)[number];

export function eStatusMudanca(valor: unknown): valor is StatusMudanca {
  return typeof valor === 'string' && (STATUS_MUDANCA as readonly string[]).includes(valor);
}

/** Rótulo curto, o mesmo no Painel e na Central: um estado, um nome. */
export const ROTULO_STATUS_MUDANCA: Record<StatusMudanca, string> = {
  SOLICITADA: 'Solicitada',
  EM_ANALISE: 'Em análise',
  APROVADA: 'Aprovada',
  AGUARDANDO_PAGAMENTO: 'Aguardando pagamento',
  AGENDADA: 'Agendada',
  EXECUTANDO: 'Executando',
  CONCLUIDA: 'Concluída',
  RECUSADA: 'Recusada',
};

/**
 * O que o estado significa para quem pediu.
 *
 * Escrito para o cliente ler na Central, em segunda pessoa e sem jargão
 * interno: a pessoa quer saber o que falta e de quem é a vez.
 */
export const DESCRICAO_STATUS_MUDANCA: Record<StatusMudanca, string> = {
  SOLICITADA: 'O pedido chegou à Flex Auction e entra na fila da equipe técnica.',
  EM_ANALISE: 'A equipe está dimensionando a mudança e conferindo se ela cabe no seu ambiente.',
  APROVADA:
    'A mudança foi validada tecnicamente e aprovada. O próximo passo é agendar a execução.',
  AGUARDANDO_PAGAMENTO: 'Falta o seu aceite do valor. Nada é cobrado nem executado antes dele.',
  AGENDADA: 'A execução está marcada. Você recebe aviso quando ela começar.',
  EXECUTANDO: 'A mudança está sendo aplicada no seu ambiente agora.',
  CONCLUIDA: 'A mudança foi aplicada e o ambiente está com a nova configuração.',
  RECUSADA: 'O pedido não seguiu. O motivo está registrado abaixo.',
};

/**
 * A linha do tempo que a tela desenha. `RECUSADA` fica fora: ela não é uma
 * etapa adiante, é a saída — e desenhá-la ao lado de "Concluída" sugeriria que
 * um pedido passa pelas duas.
 */
export const ORDEM_MUDANCA: readonly StatusMudanca[] = STATUS_MUDANCA.filter(
  (status) => status !== 'RECUSADA',
);

/** `true` quando o pedido terminou e nenhuma ação resta. */
export function eEstadoFinal(status: StatusMudanca): boolean {
  return status === 'CONCLUIDA' || status === 'RECUSADA';
}

// ---------------------------------------------------------------------------
// Tipo do pedido
// ---------------------------------------------------------------------------

/** Os cinco tipos de `change_requests.tipo` (024_infraestrutura.sql). */
export const TIPOS_MUDANCA = [
  'UPGRADE',
  'DOWNGRADE',
  'EXPANSAO',
  'MIGRACAO',
  'MANUTENCAO',
] as const;

export type TipoMudanca = (typeof TIPOS_MUDANCA)[number];

export function eTipoMudanca(valor: unknown): valor is TipoMudanca {
  return typeof valor === 'string' && (TIPOS_MUDANCA as readonly string[]).includes(valor);
}

export const ROTULO_TIPO_MUDANCA: Record<TipoMudanca, string> = {
  UPGRADE: 'Aumento de capacidade',
  DOWNGRADE: 'Redução de capacidade',
  EXPANSAO: 'Ambiente novo',
  MIGRACAO: 'Migração',
  MANUTENCAO: 'Manutenção',
};

/**
 * Os tipos que o cliente pede pela Central (seção 5.6: "permitir solicitar
 * upgrade/downgrade"). `EXPANSAO` entra sozinho quando a opção escolhida é de
 * categoria `AMBIENTE` — ambiente novo não é "mais capacidade". Migração e
 * manutenção nascem da operação, não do catálogo, e não aparecem na Central.
 */
export const TIPOS_DO_CLIENTE = ['UPGRADE', 'DOWNGRADE'] as const;

export type TipoDoCliente = (typeof TIPOS_DO_CLIENTE)[number];

export function eTipoDoCliente(valor: unknown): valor is TipoDoCliente {
  return typeof valor === 'string' && (TIPOS_DO_CLIENTE as readonly string[]).includes(valor);
}

export const ROTULO_TIPO_DO_CLIENTE: Record<TipoDoCliente, string> = {
  UPGRADE: 'Aumentar a capacidade',
  DOWNGRADE: 'Reduzir a capacidade',
};

// ---------------------------------------------------------------------------
// A solicitação, como as duas telas a leem
// ---------------------------------------------------------------------------

export type SolicitacaoDeMudanca = {
  id: string;
  organizationId: string;
  /** Ambiente alvo, ou `null` em pedido que cria ambiente. */
  ambienteId: string | null;
  ambienteNome: string | null;
  tipo: TipoMudanca;
  status: StatusMudanca;
  escopo: string;
  /**
   * `true` quando **a Flex fatura** esta infraestrutura, congelado no pedido
   * (`028_cobranca_da_mudanca.sql`).
   *
   * É o que separa os dois sentidos opostos de `precoCentavos` nulo: "não há
   * valor da Flex" (infraestrutura paga direto ao provedor) e "há valor, e ele
   * ainda não foi definido". Sem esta coluna, a segunda situação — que é a
   * normal, porque o catálogo nasce sem preço — passava por "sem cobrança" e o
   * pedido seguia até a execução sem aceite nenhum.
   */
  cobrancaDaFlex: boolean;
  /** Acréscimo mensal congelado no pedido, em centavos. `null` = ainda por definir. */
  precoCentavos: number | null;
  /** Rateio do mês da efetivação, congelado no pedido. */
  proporcionalCentavos: number | null;
  solicitadoPorNome: string;
  solicitadoEm: string;
  validadoTecnicamenteEm: string | null;
  aprovadoEm: string | null;
  aceitoEm: string | null;
  riscoIndisponibilidade: boolean;
  janelaManutencaoId: string | null;
  /** Janela ligada ao pedido, quando há. */
  janelaInicio: string | null;
  janelaFim: string | null;
  politicaBackup: string | null;
  agendadoPara: string | null;
  executadoEm: string | null;
  concluidoEm: string | null;
  motivoRecusa: string | null;
  atualizadoEm: string;
};

/**
 * `true` quando o pedido tem valor da Flex a ser aceito.
 *
 * Valor zero não é cobrança: cortesia é decisão humana e não pede aceite de
 * preço. E no modelo em que o cliente paga o provedor direto o pedido nasce sem
 * preço nenhum (seção 5.6), então nunca cai aqui.
 */
export function temValorDaFlex(solicitacao: {
  cobrancaDaFlex: boolean;
  precoCentavos: number | null;
  proporcionalCentavos: number | null;
}): boolean {
  if (!solicitacao.cobrancaDaFlex) return false;
  return (solicitacao.precoCentavos ?? 0) > 0 || (solicitacao.proporcionalCentavos ?? 0) > 0;
}

/**
 * `true` quando a Flex cobra esta mudança e o preço ainda não foi definido.
 *
 * É o estado em que o catálogo nasce (`027`: preço é decisão humana), e é por
 * isso que ele vira **requisito** em vez de silêncio: executar uma mudança
 * faturada sem preço definido é cobrar depois um valor que o cliente nunca viu.
 */
export function precoPorDefinir(solicitacao: {
  cobrancaDaFlex: boolean;
  precoCentavos: number | null;
}): boolean {
  return solicitacao.cobrancaDaFlex && solicitacao.precoCentavos === null;
}

// ---------------------------------------------------------------------------
// Os requisitos
// ---------------------------------------------------------------------------

export type Requisito =
  | 'VALIDACAO_TECNICA'
  | 'PRECO_DEFINIDO'
  | 'APROVACAO'
  | 'ACEITE_DO_CLIENTE'
  | 'JANELA_DE_MANUTENCAO'
  | 'POLITICA_DE_BACKUP'
  | 'AGENDAMENTO';

/** O que falta, em uma frase que a tela mostra como está. */
export const FRASE_REQUISITO: Record<Requisito, string> = {
  VALIDACAO_TECNICA: 'validação técnica registrada por quem responde pelo ambiente',
  PRECO_DEFINIDO: 'preço da mudança definido pela equipe comercial',
  APROVACAO: 'aprovação comercial do pedido',
  ACEITE_DO_CLIENTE: 'aceite do valor pelo cliente, na Central',
  JANELA_DE_MANUTENCAO: 'janela de manutenção combinada',
  POLITICA_DE_BACKUP: 'política de backup declarada',
  AGENDAMENTO: 'data e hora de execução',
};

/**
 * Tudo o que a execução exige, na ordem em que acontece.
 *
 * As três primeiras condições são da seção 7 e da 5.6 ("validação técnica e
 * comercial", "aceite antes da execução"); as duas do meio só valem para
 * mudança marcada com risco de indisponibilidade, e são literalmente o que a
 * seção 5.6 lista. Lista vazia é a única autorização de execução que existe
 * neste código.
 */
export function requisitosDaExecucao(solicitacao: SolicitacaoDeMudanca): Requisito[] {
  const faltam: Requisito[] = [];
  if (!solicitacao.validadoTecnicamenteEm) faltam.push('VALIDACAO_TECNICA');
  if (precoPorDefinir(solicitacao)) faltam.push('PRECO_DEFINIDO');
  if (!solicitacao.aprovadoEm) faltam.push('APROVACAO');
  if (temValorDaFlex(solicitacao) && !solicitacao.aceitoEm) faltam.push('ACEITE_DO_CLIENTE');
  if (solicitacao.riscoIndisponibilidade) {
    if (!solicitacao.janelaManutencaoId) faltam.push('JANELA_DE_MANUTENCAO');
    if (!solicitacao.politicaBackup) faltam.push('POLITICA_DE_BACKUP');
  }
  if (!solicitacao.agendadoPara) faltam.push('AGENDAMENTO');
  return faltam;
}

/** `true` só quando nenhuma condição falta. É a única autorização de execução. */
export function podeExecutar(solicitacao: SolicitacaoDeMudanca): boolean {
  return requisitosDaExecucao(solicitacao).length === 0;
}

/** As transições válidas de cada estado (seção 7). */
export const TRANSICOES: Record<StatusMudanca, readonly StatusMudanca[]> = {
  SOLICITADA: ['EM_ANALISE', 'RECUSADA'],
  EM_ANALISE: ['APROVADA', 'RECUSADA'],
  APROVADA: ['AGUARDANDO_PAGAMENTO', 'AGENDADA', 'RECUSADA'],
  AGUARDANDO_PAGAMENTO: ['AGENDADA', 'RECUSADA'],
  AGENDADA: ['EXECUTANDO', 'RECUSADA'],
  EXECUTANDO: ['CONCLUIDA'],
  CONCLUIDA: [],
  RECUSADA: [],
};

export function eTransicaoValida(de: StatusMudanca, para: StatusMudanca): boolean {
  return TRANSICOES[de].includes(para);
}

/** Dispensa tudo: o destino não é um passo adiante na execução. */
const TODOS_OS_REQUISITOS: readonly Requisito[] = [
  'VALIDACAO_TECNICA',
  'PRECO_DEFINIDO',
  'APROVACAO',
  'ACEITE_DO_CLIENTE',
  'JANELA_DE_MANUTENCAO',
  'POLITICA_DE_BACKUP',
  'AGENDAMENTO',
];

/**
 * Os requisitos que cada destino **não** cobra, por não ser a vez deles.
 *
 * `Record` completo e não `Partial`: estado novo em `STATUS_MUDANCA` obriga a
 * declarar o que ele dispensa, em vez de nascer sem requisito nenhum porque a
 * chave faltou (achado da revisão da 6.8).
 */
const DISPENSA: Record<StatusMudanca, readonly Requisito[]> = {
  // Os três primeiros não são passos adiante na execução: pôr em análise e
  // recusar não precisam de condição nenhuma.
  SOLICITADA: TODOS_OS_REQUISITOS,
  EM_ANALISE: TODOS_OS_REQUISITOS,
  RECUSADA: TODOS_OS_REQUISITOS,
  // Aprovar cobra a validação técnica e o preço, que é o que a resposta
  // comercial tem de trazer junto.
  APROVADA: [
    'APROVACAO',
    'ACEITE_DO_CLIENTE',
    'AGENDAMENTO',
    'JANELA_DE_MANUTENCAO',
    'POLITICA_DE_BACKUP',
  ],
  AGUARDANDO_PAGAMENTO: [
    'ACEITE_DO_CLIENTE',
    'AGENDAMENTO',
    'JANELA_DE_MANUTENCAO',
    'POLITICA_DE_BACKUP',
  ],
  // O agendamento é o que esta transição grava, então ela não o cobra de si
  // mesma — a janela e o backup, sim: é na hora de marcar que a equipe tem de
  // dizer quando o ambiente cai e como ele volta.
  AGENDADA: ['AGENDAMENTO'],
  EXECUTANDO: [],
  CONCLUIDA: [],
};

/**
 * O que falta para o pedido chegar a `destino`.
 *
 * Cada estado cobra só o que a regra liga a ele: aprovar cobra a validação
 * técnica e o preço, agendar cobra o aceite do valor, e executar cobra a lista
 * inteira. Nenhum estado cobra o que ainda não é a vez de existir.
 */
export function requisitosDaTransicao(
  solicitacao: SolicitacaoDeMudanca,
  destino: StatusMudanca,
): Requisito[] {
  const dispensa = DISPENSA[destino];
  return requisitosDaExecucao(solicitacao).filter((r) => !dispensa.includes(r));
}

/** A frase de recusa de uma transição, com o que falta nomeado. */
export function recusaPorRequisitos(faltam: readonly Requisito[]): string {
  const lista = faltam.map((r) => FRASE_REQUISITO[r]);
  const texto =
    lista.length <= 1
      ? (lista[0] ?? 'uma condição anterior')
      : `${lista.slice(0, -1).join(', ')} e ${lista[lista.length - 1]}`;
  return `Esta mudança ainda não pode andar: falta ${texto}.`;
}

// ---------------------------------------------------------------------------
// As ações da fila do Painel
// ---------------------------------------------------------------------------

export const ACOES_MUDANCA = [
  'analisar',
  'validar',
  'aprovar',
  'cobrar',
  'agendar',
  'executar',
  'concluir',
  'recusar',
] as const;

export type AcaoMudanca = (typeof ACOES_MUDANCA)[number];

export function eAcaoMudanca(valor: unknown): valor is AcaoMudanca {
  return typeof valor === 'string' && (ACOES_MUDANCA as readonly string[]).includes(valor);
}

export type DefinicaoAcao = {
  rotulo: string;
  /**
   * O estado que a ação grava, ou `null` quando ela só registra um fato.
   * `validar` é o único `null`: a validação técnica é um carimbo dentro da
   * análise, não um estado novo (a seção 7 não lista "validada").
   */
  destino: StatusMudanca | null;
  /** Estados a partir dos quais a ação aparece. */
  de: readonly StatusMudanca[];
  exigeMotivo?: true;
  exigeAgendamento?: true;
  /** A ação traz o preço quando a Flex cobra e ele ainda não foi definido. */
  aceitaPreco?: true;
};

export const DEFINICAO_ACAO: Record<AcaoMudanca, DefinicaoAcao> = {
  analisar: { rotulo: 'Pôr em análise', destino: 'EM_ANALISE', de: ['SOLICITADA'] },
  validar: {
    rotulo: 'Registrar validação técnica',
    destino: null,
    de: ['SOLICITADA', 'EM_ANALISE'],
  },
  // Aprovar é onde o preço entra: é a resposta comercial ao pedido, e a seção
  // 5.6 chama isso de "confirmação de preço". Aprovar sem dizer o valor de uma
  // mudança que a Flex fatura deixaria o aceite do cliente sem objeto.
  aprovar: {
    rotulo: 'Aprovar',
    destino: 'APROVADA',
    de: ['EM_ANALISE'],
    aceitaPreco: true,
  },
  cobrar: {
    rotulo: 'Pedir aceite do valor',
    destino: 'AGUARDANDO_PAGAMENTO',
    de: ['APROVADA'],
  },
  agendar: {
    rotulo: 'Agendar execução',
    destino: 'AGENDADA',
    de: ['APROVADA', 'AGUARDANDO_PAGAMENTO'],
    exigeAgendamento: true,
  },
  executar: { rotulo: 'Iniciar execução', destino: 'EXECUTANDO', de: ['AGENDADA'] },
  concluir: { rotulo: 'Concluir', destino: 'CONCLUIDA', de: ['EXECUTANDO'] },
  recusar: {
    rotulo: 'Recusar',
    destino: 'RECUSADA',
    de: ['SOLICITADA', 'EM_ANALISE', 'APROVADA', 'AGUARDANDO_PAGAMENTO', 'AGENDADA'],
    exigeMotivo: true,
  },
};

/**
 * As ações oferecidas para um pedido.
 *
 * `validar` sai da lista quando a validação já está registrada: carimbar duas
 * vezes não muda nada e o botão prometeria trabalho inexistente. As demais
 * saem pelo estado.
 */
export function acoesDisponiveis(solicitacao: SolicitacaoDeMudanca): AcaoMudanca[] {
  return ACOES_MUDANCA.filter((acao) => {
    const def = DEFINICAO_ACAO[acao];
    if (!def.de.includes(solicitacao.status)) return false;
    if (acao === 'validar') return solicitacao.validadoTecnicamenteEm === null;
    // Pedir aceite de um pedido que não tem valor da Flex punha a Central em
    // "Aguardando pagamento" dizendo "falta o seu aceite do valor" sobre
    // infraestrutura que o cliente paga ao provedor — cobrança afirmada que
    // não existe (achado da revisão da 6.8).
    if (acao === 'cobrar') return temValorDaFlex(solicitacao) && solicitacao.aceitoEm === null;
    return true;
  });
}

// ---------------------------------------------------------------------------
// Campos dos formulários e limites
// ---------------------------------------------------------------------------

export const CAMPO_SOLICITACAO = {
  opcao: 'opcao',
  unidades: 'unidades',
  tipo: 'tipo',
  ambiente: 'ambiente',
  observacao: 'observacao',
  solicitacao: 'solicitacao',
  acao: 'acao',
  motivo: 'motivo',
  agendadoPara: 'agendado_para',
  janelaInicio: 'janela_inicio',
  janelaFim: 'janela_fim',
  politicaBackup: 'politica_backup',
  preco: 'preco',
  proporcional: 'proporcional',
} as const;

export const LIMITE_OBSERVACAO = 1000;
export const LIMITE_MOTIVO_RECUSA = 1000;
export const LIMITE_POLITICA_BACKUP = 2000;

/** Erros por campo, como as outras telas os desenham. */
export type ErrosMudanca = Partial<Record<string, string>>;

export type EstadoMutacaoMudanca = {
  erro?: string;
  campos?: ErrosMudanca;
  gravado?: {
    id: string;
    status: StatusMudanca;
    acao: AcaoMudanca | 'solicitar' | 'aceitar';
    rotulo: string;
  };
  /** Carimbo para a tela distinguir duas respostas iguais seguidas. */
  tentativa?: number;
};

export const ESTADO_MUTACAO_MUDANCA_INICIAL: EstadoMutacaoMudanca = {};
