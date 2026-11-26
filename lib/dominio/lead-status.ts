/**
 * Mapa único dos status do lead (ver D-006 em docs/flex-decisoes.md).
 *
 * A especificação traz três listas para o mesmo objeto:
 *   - seção 7:   estados do objeto Cadastro/lead;
 *   - seção 6.2: etapas do funil de CRM;
 *   - seção 4.6: status visível ao interessado.
 *
 * O sistema guarda UMA coluna canônica (`leads.status`). Etapa de CRM e rótulo
 * público são derivados dela, nunca armazenados em paralelo — dois campos
 * sincronizados à mão divergem em silêncio, que é exatamente o problema que
 * este módulo evita.
 */

export const STATUS_LEAD = [
  'RASCUNHO',
  'ENVIADO',
  'EM_ANALISE',
  'AGUARDANDO_DOCUMENTOS',
  'QUALIFICADO',
  'REUNIAO',
  'PROPOSTA',
  'NEGOCIACAO',
  'GANHO',
  'PERDIDO',
  'ARQUIVADO',
] as const;

export type StatusLead = (typeof STATUS_LEAD)[number];

/** Etapas do funil da seção 6.2. `FORA_DO_FUNIL` cobre o rascunho. */
export const ETAPAS_CRM = [
  'FORA_DO_FUNIL',
  'NOVO',
  'EM_ANALISE',
  'QUALIFICACAO',
  'REUNIAO',
  'PROPOSTA',
  'NEGOCIACAO',
  'GANHO',
  'PERDIDO',
  'ARQUIVADO',
] as const;

export type EtapaCrm = (typeof ETAPAS_CRM)[number];

type Definicao = {
  /** Etapa do funil (seção 6.2). */
  etapa: EtapaCrm;
  /** Rótulo da etapa do funil, para o Painel. */
  etapaRotulo: string;
  /** O que o interessado vê (seção 4.6). */
  rotuloPublico: string;
  /** Descrição curta mostrada ao interessado junto do status. */
  descricaoPublica: string;
  /** Status que podem vir depois deste. */
  proximos: readonly StatusLead[];
};

const MAPA: Record<StatusLead, Definicao> = {
  RASCUNHO: {
    etapa: 'FORA_DO_FUNIL',
    etapaRotulo: 'Fora do funil',
    rotuloPublico: 'Rascunho',
    descricaoPublica: 'Você ainda pode editar e enviar quando quiser.',
    proximos: ['ENVIADO', 'ARQUIVADO'],
  },
  ENVIADO: {
    etapa: 'NOVO',
    etapaRotulo: 'Novo',
    rotuloPublico: 'Enviado',
    descricaoPublica: 'Recebemos seu cadastro. Em breve iniciamos a análise.',
    proximos: ['EM_ANALISE', 'AGUARDANDO_DOCUMENTOS', 'ARQUIVADO', 'PERDIDO'],
  },
  EM_ANALISE: {
    etapa: 'EM_ANALISE',
    etapaRotulo: 'Em análise',
    rotuloPublico: 'Em análise',
    descricaoPublica: 'Nossa equipe está avaliando o cadastro e os documentos.',
    proximos: ['AGUARDANDO_DOCUMENTOS', 'QUALIFICADO', 'PERDIDO', 'ARQUIVADO'],
  },
  AGUARDANDO_DOCUMENTOS: {
    etapa: 'EM_ANALISE',
    etapaRotulo: 'Em análise',
    rotuloPublico: 'Aguardando documentos',
    descricaoPublica: 'Há pendência de documento ou informação para continuar.',
    proximos: ['EM_ANALISE', 'QUALIFICADO', 'PERDIDO', 'ARQUIVADO'],
  },
  QUALIFICADO: {
    etapa: 'QUALIFICACAO',
    etapaRotulo: 'Qualificação',
    // Decisão D-006: o estágio interno do funil não interessa ao interessado, e
    // expor "qualificado" criaria expectativa de aprovação que ainda não existe.
    rotuloPublico: 'Em análise',
    descricaoPublica: 'Nossa equipe está avaliando o cadastro e os documentos.',
    proximos: ['REUNIAO', 'PROPOSTA', 'AGUARDANDO_DOCUMENTOS', 'PERDIDO', 'ARQUIVADO'],
  },
  REUNIAO: {
    etapa: 'REUNIAO',
    etapaRotulo: 'Reunião',
    rotuloPublico: 'Em análise',
    descricaoPublica: 'Nossa equipe está avaliando o cadastro e os documentos.',
    proximos: ['PROPOSTA', 'QUALIFICADO', 'PERDIDO', 'ARQUIVADO'],
  },
  PROPOSTA: {
    etapa: 'PROPOSTA',
    etapaRotulo: 'Proposta',
    rotuloPublico: 'Proposta enviada',
    descricaoPublica: 'Enviamos uma proposta para a sua empresa avaliar.',
    proximos: ['NEGOCIACAO', 'GANHO', 'PERDIDO', 'ARQUIVADO'],
  },
  NEGOCIACAO: {
    etapa: 'NEGOCIACAO',
    etapaRotulo: 'Negociação',
    rotuloPublico: 'Em negociação',
    descricaoPublica: 'Estamos ajustando condições com a sua empresa.',
    proximos: ['PROPOSTA', 'GANHO', 'PERDIDO', 'ARQUIVADO'],
  },
  GANHO: {
    etapa: 'GANHO',
    etapaRotulo: 'Ganho',
    rotuloPublico: 'Aprovado',
    // Deliberadamente não promete acesso: a liberação depende de contrato
    // formalizado e provisionamento (seção 2 e seção 14, item 18).
    descricaoPublica: 'Proposta aprovada. Os próximos passos são contrato e implantação.',
    proximos: ['ARQUIVADO'],
  },
  PERDIDO: {
    etapa: 'PERDIDO',
    etapaRotulo: 'Perdido',
    rotuloPublico: 'Não aprovado',
    descricaoPublica: 'Não seguimos com a contratação neste momento.',
    proximos: ['EM_ANALISE', 'ARQUIVADO'],
  },
  ARQUIVADO: {
    etapa: 'ARQUIVADO',
    etapaRotulo: 'Arquivado',
    rotuloPublico: 'Arquivado',
    descricaoPublica: 'Este cadastro foi encerrado sem decisão comercial.',
    proximos: ['EM_ANALISE'],
  },
};

export function eStatusLead(valor: unknown): valor is StatusLead {
  return typeof valor === 'string' && (STATUS_LEAD as readonly string[]).includes(valor);
}

function definicao(status: StatusLead): Definicao {
  const d = MAPA[status];
  if (!d) throw new Error(`Status de lead desconhecido: ${String(status)}`);
  return d;
}

/** Etapa do funil (seção 6.2) derivada do status canônico. */
export function etapaCrm(status: StatusLead): EtapaCrm {
  return definicao(status).etapa;
}

export function etapaCrmRotulo(status: StatusLead): string {
  return definicao(status).etapaRotulo;
}

/** O que o interessado vê (seção 4.6). */
/**
 * Rótulo da etapa do funil, a partir da etapa (e não de um status dela).
 *
 * Sai do mesmo `MAPA`: o funil da tarefa 3.5 desenha uma coluna por etapa,
 * inclusive etapa sem nenhum lead, e nesses casos não há status em mão para
 * perguntar o rótulo. Uma segunda tabela de nomes de etapa seria a divergência
 * que D-006 existe para evitar.
 */
export function rotuloDaEtapa(etapa: EtapaCrm): string {
  if (etapa === 'FORA_DO_FUNIL') return 'Fora do funil';
  for (const status of STATUS_LEAD) {
    const d = MAPA[status];
    if (d.etapa === etapa) return d.etapaRotulo;
  }
  throw new Error(`Etapa de CRM desconhecida: ${String(etapa)}`);
}

export function rotuloPublico(status: StatusLead): string {
  return definicao(status).rotuloPublico;
}

export function descricaoPublica(status: StatusLead): string {
  return definicao(status).descricaoPublica;
}

/** Status que entram no funil do CRM (o rascunho fica fora). */
export function entraNoFunil(status: StatusLead): boolean {
  return definicao(status).etapa !== 'FORA_DO_FUNIL';
}

/** Status terminais do ponto de vista comercial. */
export function eFechado(status: StatusLead): boolean {
  return status === 'GANHO' || status === 'PERDIDO' || status === 'ARQUIVADO';
}

/** `PERDIDO` exige motivo de perda registrado (seção 6.2). */
export function exigeMotivoDePerda(status: StatusLead): boolean {
  return status === 'PERDIDO';
}

export function transicoesValidas(status: StatusLead): readonly StatusLead[] {
  return definicao(status).proximos;
}

export function transicaoPermitida(de: StatusLead, para: StatusLead): boolean {
  return de === para || definicao(de).proximos.includes(para);
}

export class TransicaoInvalidaError extends Error {
  // Campo declarado à parte de propósito: o Node roda TypeScript em modo
  // strip-only, que não aceita propriedade declarada no parâmetro do construtor.
  readonly de: StatusLead;
  readonly para: StatusLead;

  constructor(de: StatusLead, para: StatusLead) {
    super(
      `Transição de status inválida: ${de} -> ${para}. ` +
        `A partir de ${de} só é possível ir para: ${transicoesValidas(de).join(', ')}.`,
    );
    this.name = 'TransicaoInvalidaError';
    this.de = de;
    this.para = para;
  }
}

/** Lança quando a transição não é permitida. Use antes de gravar. */
export function exigirTransicaoValida(de: StatusLead, para: StatusLead): void {
  if (!transicaoPermitida(de, para)) throw new TransicaoInvalidaError(de, para);
}

/**
 * Status que o cliente vira quando o lead é ganho. Não libera acesso ao
 * produto: a liberação depende de contrato e provisionamento.
 */
export const STATUS_ORGANIZACAO_AO_GANHAR = 'PROSPECT' as const;

/**
 * Rótulo que a equipe da Flex lê no Painel.
 *
 * Por que não serve `etapaCrmRotulo`: duas situações caem na etapa "Em
 * análise" — `EM_ANALISE`, que está com a Flex, e `AGUARDANDO_DOCUMENTOS`, que
 * está com a empresa. Na fila do backoffice essa é a diferença entre trabalhar
 * a linha e cobrar o interessado, e a etiqueta precisa dizer qual é.
 *
 * E por que não serve `rotuloPublico`: ele esconde o estágio interno de
 * propósito (D-006), que é justamente o que o Painel precisa ver.
 */
const ROTULO_INTERNO: Record<StatusLead, string> = {
  RASCUNHO: 'Rascunho',
  ENVIADO: 'Novo',
  EM_ANALISE: 'Em análise',
  AGUARDANDO_DOCUMENTOS: 'Aguardando a empresa',
  QUALIFICADO: 'Qualificado',
  REUNIAO: 'Reunião',
  PROPOSTA: 'Proposta',
  NEGOCIACAO: 'Negociação',
  GANHO: 'Ganho',
  PERDIDO: 'Perdido',
  ARQUIVADO: 'Arquivado',
};

export function rotuloInterno(status: StatusLead): string {
  return ROTULO_INTERNO[status];
}
