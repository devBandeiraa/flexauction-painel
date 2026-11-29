/**
 * Tipos, rótulos e transições do histórico de infraestrutura (seções 6.7 e
 * 6.8; tarefa 6.10).
 *
 * ---------------------------------------------------------------------------
 * Três origens, uma linha do tempo
 * ---------------------------------------------------------------------------
 * A seção 6.7 pede "histórico de incidentes e custos associados" e a 6.8 pede
 * "registro de incidentes, causa raiz, impacto e resolução". O que a operação
 * técnica pergunta, porém, não é "me liste os incidentes": é "o que aconteceu
 * com este ambiente". A resposta mistura três coisas que o banco já guarda em
 * tabelas separadas — a alteração pedida (`change_requests`), a janela de
 * manutenção (`manutencoes`) e o incidente (`incidentes`) — e é por isso que a
 * tela é uma linha do tempo só, com a origem etiquetada em cada linha, e não
 * três listas lado a lado.
 *
 * ---------------------------------------------------------------------------
 * Por que as transições moram aqui
 * ---------------------------------------------------------------------------
 * O banco (migração `024`) já recusa o estado incoerente: manutenção
 * `CONCLUIDA` sem `fim_real`, incidente `RESOLVIDO` sem causa raiz, impacto e
 * resolução. Esse `CHECK` é a rede, não a regra: ele levanta erro de SQL, que
 * não é frase para mostrar a ninguém. A regra fica aqui, em função pura com
 * teste, e a tela só oferece a transição que vale — oferecer as quatro e deixar
 * o servidor recusar ensinaria errado o que o fluxo permite (a escolha da
 * tarefa 6.8, mantida).
 *
 * Módulo sem nenhum import de servidor: ele atravessa a borda para o
 * componente de cliente (defeito D-111).
 */

// ---------------------------------------------------------------------------
// Manutenção
// ---------------------------------------------------------------------------

export const STATUS_MANUTENCAO = [
  'PLANEJADA',
  'EM_ANDAMENTO',
  'CONCLUIDA',
  'CANCELADA',
] as const;

export type StatusManutencao = (typeof STATUS_MANUTENCAO)[number];

export function eStatusManutencao(valor: string): valor is StatusManutencao {
  return (STATUS_MANUTENCAO as readonly string[]).includes(valor);
}

export const ROTULO_STATUS_MANUTENCAO: Record<StatusManutencao, string> = {
  PLANEJADA: 'Planejada',
  EM_ANDAMENTO: 'Em andamento',
  CONCLUIDA: 'Concluída',
  CANCELADA: 'Cancelada',
};

/**
 * Para onde cada estado de janela pode ir.
 *
 * Janela nasce combinada (`PLANEJADA`) e pode ser cancelada enquanto não
 * terminou. `CONCLUIDA` e `CANCELADA` são terminais: janela que acabou não
 * volta a acontecer — se houve uma segunda, ela é outra linha, com as próprias
 * datas. Começar direto em `CONCLUIDA` também vale, porque manutenção feita às
 * pressas de madrugada é registrada depois do fato.
 */
export const TRANSICOES_MANUTENCAO: Record<StatusManutencao, readonly StatusManutencao[]> = {
  PLANEJADA: ['EM_ANDAMENTO', 'CONCLUIDA', 'CANCELADA'],
  EM_ANDAMENTO: ['CONCLUIDA', 'CANCELADA'],
  CONCLUIDA: [],
  CANCELADA: [],
};

export function transicoesDaManutencao(de: StatusManutencao): readonly StatusManutencao[] {
  return TRANSICOES_MANUTENCAO[de];
}

export function podeMoverManutencao(de: StatusManutencao, para: StatusManutencao): boolean {
  return TRANSICOES_MANUTENCAO[de].includes(para);
}

// ---------------------------------------------------------------------------
// Incidente
// ---------------------------------------------------------------------------

export const SEVERIDADE_INCIDENTE = ['BAIXA', 'MEDIA', 'ALTA', 'CRITICA'] as const;

export type SeveridadeIncidente = (typeof SEVERIDADE_INCIDENTE)[number];

export function eSeveridadeIncidente(valor: string): valor is SeveridadeIncidente {
  return (SEVERIDADE_INCIDENTE as readonly string[]).includes(valor);
}

export const ROTULO_SEVERIDADE: Record<SeveridadeIncidente, string> = {
  BAIXA: 'Baixa',
  MEDIA: 'Média',
  ALTA: 'Alta',
  CRITICA: 'Crítica',
};

export const STATUS_INCIDENTE = ['ABERTO', 'EM_ANALISE', 'MITIGADO', 'RESOLVIDO'] as const;

export type StatusIncidente = (typeof STATUS_INCIDENTE)[number];

export function eStatusIncidente(valor: string): valor is StatusIncidente {
  return (STATUS_INCIDENTE as readonly string[]).includes(valor);
}

export const ROTULO_STATUS_INCIDENTE: Record<StatusIncidente, string> = {
  ABERTO: 'Aberto',
  EM_ANALISE: 'Em análise',
  MITIGADO: 'Mitigado',
  RESOLVIDO: 'Resolvido',
};

/**
 * Para onde cada estado de incidente pode ir.
 *
 * O caminho esperado é aberto → em análise → mitigado → resolvido, mas o atalho
 * existe de propósito: incidente que foi diagnosticado e corrigido no mesmo
 * minuto não precisa passar por três telas para ser fechado. O que **não**
 * existe é voltar: incidente resolvido com causa raiz escrita é história, e
 * reabrir apagaria a resolução que alguém leu. Voltou a acontecer, é outro
 * incidente, com a própria detecção.
 */
export const TRANSICOES_INCIDENTE: Record<StatusIncidente, readonly StatusIncidente[]> = {
  ABERTO: ['EM_ANALISE', 'MITIGADO', 'RESOLVIDO'],
  EM_ANALISE: ['MITIGADO', 'RESOLVIDO'],
  MITIGADO: ['RESOLVIDO'],
  RESOLVIDO: [],
};

export function transicoesDoIncidente(de: StatusIncidente): readonly StatusIncidente[] {
  return TRANSICOES_INCIDENTE[de];
}

export function podeMoverIncidente(de: StatusIncidente, para: StatusIncidente): boolean {
  return TRANSICOES_INCIDENTE[de].includes(para);
}

/**
 * O que falta para fechar um incidente.
 *
 * `RESOLVIDO` é o único estado que a seção 6.8 descreve por inteiro — causa
 * raiz, impacto e resolução — e o `CHECK` da migração `024` concorda. A lista
 * volta vazia quando dá para fechar, e a tela mostra o que falta **antes** de
 * oferecer o botão.
 */
export type RequisitoResolucao = 'causaRaiz' | 'impacto' | 'resolucao';

export const FRASE_REQUISITO_RESOLUCAO: Record<RequisitoResolucao, string> = {
  causaRaiz: 'Escreva a causa raiz: o que de fato provocou o incidente.',
  impacto: 'Escreva o impacto: quem ficou sem o quê, e por quanto tempo.',
  resolucao: 'Escreva a resolução: o que foi feito para encerrar.',
};

export function requisitosDaResolucao(texto: {
  causaRaiz: string | null;
  impacto: string | null;
  resolucao: string | null;
}): RequisitoResolucao[] {
  const faltam: RequisitoResolucao[] = [];
  if ((texto.causaRaiz ?? '').trim() === '') faltam.push('causaRaiz');
  if ((texto.impacto ?? '').trim() === '') faltam.push('impacto');
  if ((texto.resolucao ?? '').trim() === '') faltam.push('resolucao');
  return faltam;
}

// ---------------------------------------------------------------------------
// A linha do tempo
// ---------------------------------------------------------------------------

export const ORIGENS_HISTORICO = ['ALTERACAO', 'MANUTENCAO', 'INCIDENTE'] as const;

export type OrigemHistorico = (typeof ORIGENS_HISTORICO)[number];

export function eOrigemHistorico(valor: string): valor is OrigemHistorico {
  return (ORIGENS_HISTORICO as readonly string[]).includes(valor);
}

export const ROTULO_ORIGEM: Record<OrigemHistorico, string> = {
  ALTERACAO: 'Alteração',
  MANUTENCAO: 'Manutenção',
  INCIDENTE: 'Incidente',
};

/** O que cada origem é, em uma frase, para a legenda do filtro. */
export const DESCRICAO_ORIGEM: Record<OrigemHistorico, string> = {
  ALTERACAO: 'Mudança de capacidade ou configuração pedida pelo cliente ou pela Flex.',
  MANUTENCAO: 'Janela combinada, com ou sem indisponibilidade prevista.',
  INCIDENTE: 'Falha não planejada, com causa raiz, impacto e resolução.',
};

/**
 * Uma linha da linha do tempo, já no formato que a tela desenha.
 *
 * Campo opcional é opcional de verdade: nenhuma origem preenche todos. O que é
 * comum às três — quando, de quem, em que ambiente, em que estado — está sempre
 * presente, e é por isso que a lista ordena e filtra sem perguntar a origem.
 */
export type EventoHistorico = {
  id: string;
  origem: OrigemHistorico;
  organizationId: string;
  empresaRotulo: string;
  ambienteId: string | null;
  ambienteNome: string | null;
  /** Instante do evento em ISO 8601, e a chave da ordenação. */
  quando: string;
  /** Por que esta é a data do evento ("detectado em", "concluída em"…). */
  rotuloQuando: string;
  titulo: string;
  /** Estado atual, já traduzido. */
  estado: string;
  /** Chave crua do estado, para a cor da etiqueta. */
  estadoChave: string;
  /** Texto principal: escopo da mudança, descrição da janela, impacto. */
  detalhe: string | null;
  causaRaiz: string | null;
  resolucao: string | null;
  impacto: string | null;
  severidade: SeveridadeIncidente | null;
  custoCentavos: number | null;
  responsavelNome: string | null;
  /** Janela: o que foi combinado e o que de fato aconteceu. */
  inicioPrevisto: string | null;
  fimPrevisto: string | null;
  inicioReal: string | null;
  fimReal: string | null;
  /** `true` quando a janela derruba o ambiente. */
  indisponibilidade: boolean;
  /** Transições que o estado atual admite, já traduzidas. */
  proximos: Array<{ chave: string; rotulo: string }>;
  /** O que falta para resolver, quando é incidente aberto. */
  faltamParaResolver: RequisitoResolucao[];
};

// ---------------------------------------------------------------------------
// Formulários
// ---------------------------------------------------------------------------

export const LIMITE_TITULO = 160;
export const LIMITE_TEXTO_LONGO = 4000;

/** Nomes dos campos, num mapa só: a borda e o teste leem daqui. */
export const CAMPO_HISTORICO = {
  organizacao: 'organizacao',
  ambiente: 'ambiente',
  titulo: 'titulo',
  descricao: 'descricao',
  inicioPrevisto: 'inicioPrevisto',
  fimPrevisto: 'fimPrevisto',
  indisponibilidade: 'indisponibilidade',
  severidade: 'severidade',
  detectadoEm: 'detectadoEm',
  impacto: 'impacto',
  causaRaiz: 'causaRaiz',
  resolucao: 'resolucao',
  custo: 'custo',
  evento: 'evento',
  estado: 'estado',
} as const;

export type EstadoMutacaoHistorico = {
  erro?: string;
  campos?: Partial<Record<string, string>>;
  gravado?: { id: string; rotulo: string };
  /** Muda a cada envio, para o efeito da tela reagir a dois erros iguais. */
  tentativa?: number;
};

export const ESTADO_MUTACAO_HISTORICO_INICIAL: EstadoMutacaoHistorico = {};
