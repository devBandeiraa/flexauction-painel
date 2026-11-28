/**
 * Porta de assinatura eletrônica (seções 5.4 e 9; tarefa 4.12).
 *
 * A seção 5.4 termina com uma recomendação e uma proibição. A recomendação:
 * usar provedor de assinatura eletrônica com trilha de auditoria "quando for
 * necessária formalização robusta". A proibição: não apresentar um checkbox de
 * aceite como equivalente automático a assinatura qualificada ou avançada.
 *
 * Esta porta é a recomendação, e `AVISO_ACEITE_NAO_E_ASSINATURA` em
 * `lib/dominio/contrato.ts` é a proibição. As duas convivem: o fluxo de hoje é
 * o aceite em tela, com evidência (tarefas 4.10 e 4.11), e ele continua sendo
 * o fluxo enquanto nenhum fornecedor for contratado.
 *
 * **O nível de formalização é decisão humana**, não de código: quem assume o
 * risco jurídico de aceitar confirmação em tela como prova é a Flex, e trocar
 * isso por assinatura avançada ou qualificada custa fornecedor, certificado e
 * processo. Por isso `ASSINATURA_ELETRONICA_NIVEL` nasce em `ACEITE_ELETRONICO`
 * e a porta nasce desligada: pedir assinatura sem provedor contratado só
 * produziria envelope que ninguém assina.
 *
 * **A interface fala em envelope, documento final e trilha**, porque é o que
 * todo provedor sério entrega e é o que a seção 9 exige guardar. Ela não fala
 * na tela de assinatura de um fornecedor específico: isso varia de provedor
 * para provedor, e amarrá-lo aqui faria a troca de fornecedor virar reescrita
 * de quem chama.
 *
 * **Nada de CPF nem de documento do signatário.** Parte dos provedores pede
 * para assinatura avançada; quem precisar disso acrescenta o campo no mesmo ato
 * em que escolhe o fornecedor, e aí a decisão de guardar dado pessoal a mais é
 * tomada por quem sabe para quê. Dado pessoal sem uso hoje não entra em
 * interface "por generalidade".
 */
import type { Porta } from '../porta.ts';

/**
 * Quanto de formalização o contrato recebe.
 *
 * `ACEITE_ELETRONICO` é o que a plataforma faz sozinha: confirmação explícita
 * em tela, com autor, data, hora, IP e impressão digital do documento. Os
 * outros dois exigem provedor externo e são as palavras da seção 5.4.
 */
export const NIVEIS_FORMALIZACAO = [
  'ACEITE_ELETRONICO',
  'ASSINATURA_AVANCADA',
  'ASSINATURA_QUALIFICADA',
] as const;

export type NivelFormalizacao = (typeof NIVEIS_FORMALIZACAO)[number];

export function eNivelFormalizacao(valor: unknown): valor is NivelFormalizacao {
  return typeof valor === 'string' && (NIVEIS_FORMALIZACAO as readonly string[]).includes(valor);
}

/** Só os dois níveis de assinatura dependem de fornecedor contratado. */
export function exigeProvedorExterno(nivel: NivelFormalizacao): boolean {
  return nivel !== 'ACEITE_ELETRONICO';
}

export const ROTULO_NIVEL_FORMALIZACAO: Record<NivelFormalizacao, string> = {
  ACEITE_ELETRONICO: 'aceite eletrônico com evidência',
  ASSINATURA_AVANCADA: 'assinatura eletrônica avançada',
  ASSINATURA_QUALIFICADA: 'assinatura eletrônica qualificada',
};

/**
 * O que a tela diz sobre a formalização em uso.
 *
 * Uma frase por nível, e nenhuma delas promete mais do que o sistema entrega:
 * no nível de hoje ela nomeia o que o aceite é e o que ele não é; nos outros
 * dois ela diz que o ato acontece no provedor, porque é lá que acontece.
 */
export function avisoDeFormalizacao(nivel: NivelFormalizacao): string {
  if (nivel === 'ACEITE_ELETRONICO') {
    return (
      'A formalização em uso é o aceite eletrônico com evidência: confirmação explícita em ' +
      'tela, com autor, data, hora, endereço IP e impressão digital do documento. Não é ' +
      'assinatura eletrônica qualificada nem avançada — essas dependem de provedor de ' +
      'assinatura contratado.'
    );
  }
  return (
    `A formalização em uso é ${ROTULO_NIVEL_FORMALIZACAO[nivel]}, feita no provedor de ` +
    'assinatura. O documento final e a trilha de auditoria vêm dele; o aceite em tela, quando ' +
    'houver, é registro complementar e não substitui a assinatura.'
  );
}

/** O documento que vai para o provedor: o mesmo arquivo imutável já gerado. */
export type DocumentoParaAssinatura = {
  /** Nome do arquivo como o signatário vai vê-lo. */
  nome: string;
  tipoMime: string;
  conteudo: Uint8Array;
  /** Impressão digital do conteúdo, em hexadecimal minúsculo. */
  sha256: string;
};

export const PAPEIS_SIGNATARIO = ['CONTRATANTE', 'CONTRATADA', 'TESTEMUNHA'] as const;

export type PapelSignatario = (typeof PAPEIS_SIGNATARIO)[number];

export type SignatarioSolicitado = {
  nome: string;
  email: string;
  papel: PapelSignatario;
};

/**
 * A que o envelope se refere. Guardado para que a conciliação com o contrato
 * não dependa de ler o nome do arquivo, e para que a leitura do envelope possa
 * ser filtrada pela empresa como qualquer outro dado.
 */
export type ReferenciaDeAssinatura = {
  organizacaoId: string;
  contratoId: string;
  versaoId: string;
};

export type SolicitacaoDeAssinatura = {
  referencia: ReferenciaDeAssinatura;
  documento: DocumentoParaAssinatura;
  signatarios: readonly SignatarioSolicitado[];
  nivel: NivelFormalizacao;
  /** Classificação do pedido, ex.: `contrato.original`. Serve ao log. */
  etiqueta: string;
  /** Dias até o envelope expirar no provedor. */
  prazoDias?: number;
  /** Dois pedidos com a mesma chave contam como um. */
  chaveIdempotencia?: string;
};

export const STATUS_ENVELOPE = [
  'AGUARDANDO_ASSINATURAS',
  'CONCLUIDO',
  'RECUSADO',
  'CANCELADO',
  'EXPIRADO',
] as const;

export type StatusEnvelope = (typeof STATUS_ENVELOPE)[number];

/** Envelope fechado: não aceita mais assinatura, cancelamento nem recusa. */
export function envelopeEncerrado(status: StatusEnvelope): boolean {
  return status !== 'AGUARDANDO_ASSINATURAS';
}

export const STATUS_SIGNATARIO = ['PENDENTE', 'ASSINADO', 'RECUSADO'] as const;

export type StatusSignatario = (typeof STATUS_SIGNATARIO)[number];

export type SignatarioDoEnvelope = SignatarioSolicitado & {
  status: StatusSignatario;
  /** ISO 8601, quando já assinou ou recusou. */
  decididoEm: string | null;
};

/** Um passo da trilha de auditoria do provedor (seção 9). */
export type EventoDaTrilha = {
  em: string;
  evento: string;
  /** Quem agiu: e-mail do signatário, ou `sistema`. */
  ator: string;
  detalhe: string;
};

export type EnvelopeDeAssinatura = {
  id: string;
  adaptador: string;
  referencia: ReferenciaDeAssinatura;
  nivel: NivelFormalizacao;
  status: StatusEnvelope;
  criadoEm: string;
  atualizadoEm: string;
  expiraEm: string | null;
  documentoSha256: string;
  signatarios: readonly SignatarioDoEnvelope[];
  trilha: readonly EventoDaTrilha[];
  /** `true` quando a chave de idempotência devolveu um envelope já existente. */
  repetido: boolean;
};

/** O documento assinado e a trilha que o acompanha. Só existe se concluído. */
export type DocumentoFinalAssinado = {
  envelopeId: string;
  nome: string;
  tipoMime: string;
  conteudo: Uint8Array;
  sha256: string;
  /** Impressão digital do documento que entrou, para confronto. */
  documentoOriginalSha256: string;
  trilha: readonly EventoDaTrilha[];
};

export type PortaAssinaturaEletronica = Porta & {
  /** Nível declarado em configuração. Quem formaliza consulta antes de agir. */
  readonly nivel: NivelFormalizacao;
  /** A porta está ligada? Com `false`, o caminho é o aceite em tela. */
  readonly ativa: boolean;
  solicitar(solicitacao: SolicitacaoDeAssinatura): Promise<EnvelopeDeAssinatura>;
  consultar(envelopeId: string): Promise<EnvelopeDeAssinatura>;
  cancelar(envelopeId: string, motivo: string): Promise<EnvelopeDeAssinatura>;
  documentoFinal(envelopeId: string): Promise<DocumentoFinalAssinado>;
};

export class SolicitacaoDeAssinaturaInvalidaError extends Error {
  readonly campo: string;
  constructor(campo: string, motivo: string) {
    super(`Solicitação de assinatura inválida em "${campo}": ${motivo}`);
    this.name = 'SolicitacaoDeAssinaturaInvalidaError';
    this.campo = campo;
  }
}

/** A porta está desligada e alguém tentou formalizar por ela. */
export class AssinaturaEletronicaDesligadaError extends Error {
  constructor() {
    super(
      'A porta de assinatura eletrônica está desligada (ASSINATURA_ELETRONICA_ATIVA=0). O ' +
        'caminho de formalização é o aceite em tela, com evidência. Ligar a porta exige ' +
        'contratar o provedor e decidir o nível de formalização — ver "Pendências humanas".',
    );
    this.name = 'AssinaturaEletronicaDesligadaError';
  }
}

export class EnvelopeDesconhecidoError extends Error {
  constructor(envelopeId: string) {
    super(`Envelope de assinatura "${envelopeId}" não existe.`);
    this.name = 'EnvelopeDesconhecidoError';
  }
}

/** Envelope já fechado: cancelar ou assinar depois disso não faz sentido. */
export class EnvelopeEncerradoError extends Error {
  readonly status: StatusEnvelope;
  constructor(envelopeId: string, status: StatusEnvelope) {
    super(`Envelope "${envelopeId}" está ${status} e não aceita mais alteração.`);
    this.name = 'EnvelopeEncerradoError';
    this.status = status;
  }
}

/** Pediram o documento final de um envelope que não foi concluído. */
export class DocumentoFinalIndisponivelError extends Error {
  readonly status: StatusEnvelope;
  constructor(envelopeId: string, status: StatusEnvelope) {
    super(
      `O envelope "${envelopeId}" está ${status}: só envelope CONCLUIDO tem documento final e ` +
        'trilha completa.',
    );
    this.name = 'DocumentoFinalIndisponivelError';
    this.status = status;
  }
}

/**
 * `ASSINATURA_ELETRONICA_NIVEL` tem valor que não é nível nenhum.
 *
 * Erro no arranque, e não valor padrão em silêncio: quem escreveu "qualificada"
 * esperando `ASSINATURA_QUALIFICADA` precisa saber que o sistema entendeu outra
 * coisa — e o que o sistema entende muda o que a tela afirma ao cliente.
 */
export class NivelFormalizacaoDesconhecidoError extends Error {
  constructor(valor: string) {
    super(
      `"${valor}" não é um nível de formalização. Valores: ${NIVEIS_FORMALIZACAO.join(', ')}. ` +
        'O nível é decisão humana — veja "Pendências humanas" em docs/flex-progresso.md.',
    );
    this.name = 'NivelFormalizacaoDesconhecidoError';
  }
}

const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;
const SHA256_HEX = /^[0-9a-f]{64}$/;

export const LIMITE_ASSINATURA = {
  nomeDocumento: 180,
  nomeSignatario: 120,
  email: 160,
  etiqueta: 60,
  signatarios: 10,
  motivo: 300,
  prazoDiasMaximo: 365,
} as const;

export function validarSolicitacaoDeAssinatura(solicitacao: SolicitacaoDeAssinatura): void {
  const { referencia, documento, signatarios, nivel, etiqueta, prazoDias } = solicitacao;

  for (const [campo, valor] of [
    ['referencia.organizacaoId', referencia?.organizacaoId],
    ['referencia.contratoId', referencia?.contratoId],
    ['referencia.versaoId', referencia?.versaoId],
  ] as const) {
    if (typeof valor !== 'string' || valor.trim() === '') {
      throw new SolicitacaoDeAssinaturaInvalidaError(campo, 'vazio');
    }
  }

  if (!eNivelFormalizacao(nivel)) {
    throw new SolicitacaoDeAssinaturaInvalidaError('nivel', `nível desconhecido: ${String(nivel)}`);
  }
  // Pedir envelope no nível de aceite em tela é contradição: o aceite não passa
  // por provedor nenhum. Recusar aqui evita envelope que ninguém saberia ler.
  if (!exigeProvedorExterno(nivel)) {
    throw new SolicitacaoDeAssinaturaInvalidaError(
      'nivel',
      'ACEITE_ELETRONICO não vai a provedor: esse caminho é o aceite em tela, com evidência',
    );
  }

  if (documento?.nome === undefined || documento.nome.trim() === '') {
    throw new SolicitacaoDeAssinaturaInvalidaError('documento.nome', 'vazio');
  }
  if (documento.nome.length > LIMITE_ASSINATURA.nomeDocumento) {
    throw new SolicitacaoDeAssinaturaInvalidaError('documento.nome', 'longo demais');
  }
  if (!documento.tipoMime || !/^[\w.+-]+\/[\w.+-]+$/.test(documento.tipoMime)) {
    throw new SolicitacaoDeAssinaturaInvalidaError(
      'documento.tipoMime',
      `tipo inválido: ${String(documento.tipoMime)}`,
    );
  }
  if (!(documento.conteudo instanceof Uint8Array) || documento.conteudo.byteLength === 0) {
    throw new SolicitacaoDeAssinaturaInvalidaError('documento.conteudo', 'vazio');
  }
  if (!SHA256_HEX.test(documento.sha256 ?? '')) {
    throw new SolicitacaoDeAssinaturaInvalidaError(
      'documento.sha256',
      'não é sha-256 em hexadecimal minúsculo',
    );
  }

  if (!Array.isArray(signatarios) || signatarios.length === 0) {
    throw new SolicitacaoDeAssinaturaInvalidaError('signatarios', 'nenhum signatário');
  }
  if (signatarios.length > LIMITE_ASSINATURA.signatarios) {
    throw new SolicitacaoDeAssinaturaInvalidaError(
      'signatarios',
      `mais de ${LIMITE_ASSINATURA.signatarios} signatários`,
    );
  }
  const vistos = new Set<string>();
  for (const [indice, signatario] of signatarios.entries()) {
    const onde = `signatarios[${indice}]`;
    if (!signatario.nome || signatario.nome.trim() === '') {
      throw new SolicitacaoDeAssinaturaInvalidaError(`${onde}.nome`, 'vazio');
    }
    if (signatario.nome.length > LIMITE_ASSINATURA.nomeSignatario) {
      throw new SolicitacaoDeAssinaturaInvalidaError(`${onde}.nome`, 'longo demais');
    }
    const email = (signatario.email ?? '').trim().toLowerCase();
    if (!EMAIL.test(email) || email.length > LIMITE_ASSINATURA.email) {
      throw new SolicitacaoDeAssinaturaInvalidaError(
        `${onde}.email`,
        `endereço inválido: ${String(signatario.email)}`,
      );
    }
    // Mesmo endereço duas vezes viraria dois convites para a mesma pessoa, e o
    // envelope ficaria pendente para sempre esperando a segunda assinatura.
    if (vistos.has(email)) {
      throw new SolicitacaoDeAssinaturaInvalidaError(`${onde}.email`, `repetido: ${email}`);
    }
    vistos.add(email);
    if (!(PAPEIS_SIGNATARIO as readonly string[]).includes(signatario.papel)) {
      throw new SolicitacaoDeAssinaturaInvalidaError(
        `${onde}.papel`,
        `papel desconhecido: ${String(signatario.papel)}`,
      );
    }
  }

  if (!etiqueta || etiqueta.trim() === '') {
    throw new SolicitacaoDeAssinaturaInvalidaError('etiqueta', 'vazia');
  }
  if (etiqueta.length > LIMITE_ASSINATURA.etiqueta) {
    throw new SolicitacaoDeAssinaturaInvalidaError('etiqueta', 'longa demais');
  }

  if (prazoDias !== undefined) {
    if (!Number.isInteger(prazoDias) || prazoDias < 1) {
      throw new SolicitacaoDeAssinaturaInvalidaError('prazoDias', 'não é inteiro positivo');
    }
    if (prazoDias > LIMITE_ASSINATURA.prazoDiasMaximo) {
      throw new SolicitacaoDeAssinaturaInvalidaError(
        'prazoDias',
        `acima de ${LIMITE_ASSINATURA.prazoDiasMaximo} dias`,
      );
    }
  }
}
