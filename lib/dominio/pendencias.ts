/**
 * Pendência de complementação (seção 4.6, último item; seção 6.2, item 6).
 *
 * A equipe pede um dado ou um documento a mais, e o interessado vê o pedido na
 * Central. Este módulo é só o domínio: que tipos existem, que estados a
 * pendência percorre, que transição é válida e com que palavras cada estado é
 * dito de cada lado.
 *
 * Pela mesma razão de `lead-status.ts` (D-006), **o banco guarda um status só**
 * e os rótulos saem daqui. Dois mapas — um no Painel, outro na Central —
 * divergem na primeira palavra trocada, e o estrago é o interessado ler
 * "resolvida" sobre um pedido que a equipe considera aberto.
 *
 * Sem import de banco e sem import de Next: é módulo puro, testável de fora.
 */

/** O que a equipe pede. */
export const TIPOS_PENDENCIA = ['DADO', 'DOCUMENTO'] as const;
export type TipoPendencia = (typeof TIPOS_PENDENCIA)[number];

export const STATUS_PENDENCIA = ['ABERTA', 'RESPONDIDA', 'RESOLVIDA', 'CANCELADA'] as const;
export type StatusPendencia = (typeof STATUS_PENDENCIA)[number];

type Definicao = {
  /** Como a equipe lê o estado no Painel. */
  rotuloEquipe: string;
  /** Como o interessado lê o estado na Central. */
  rotuloPublico: string;
  /** Frase curta que acompanha o rótulo na Central. */
  descricaoPublica: string;
  /** Estados que podem vir depois deste. */
  proximos: readonly StatusPendencia[];
};

const MAPA: Record<StatusPendencia, Definicao> = {
  ABERTA: {
    rotuloEquipe: 'Aguardando o cliente',
    rotuloPublico: 'Aguardando você',
    descricaoPublica: 'Precisamos deste item para continuar a análise.',
    // Volta para `ABERTA` não existe daqui: já está aberta. `RESPONDIDA` é o
    // interessado respondendo; `RESOLVIDA` e `CANCELADA` são atos da equipe.
    proximos: ['RESPONDIDA', 'RESOLVIDA', 'CANCELADA'],
  },
  RESPONDIDA: {
    rotuloEquipe: 'Respondida, a conferir',
    rotuloPublico: 'Em conferência',
    descricaoPublica: 'Recebemos a sua resposta e vamos conferir.',
    // `ABERTA` de novo é o caso real de a resposta não resolver: a equipe
    // reabre com o que ainda falta em vez de abrir uma pendência nova e
    // perder o histórico da conversa.
    proximos: ['ABERTA', 'RESOLVIDA', 'CANCELADA'],
  },
  RESOLVIDA: {
    rotuloEquipe: 'Resolvida',
    rotuloPublico: 'Resolvida',
    descricaoPublica: 'Este item está resolvido. Obrigado.',
    proximos: [],
  },
  CANCELADA: {
    rotuloEquipe: 'Cancelada',
    rotuloPublico: 'Não é mais necessário',
    descricaoPublica: 'Cancelamos este pedido. Você não precisa fazer nada.',
    proximos: [],
  },
};

const ROTULO_TIPO: Record<TipoPendencia, string> = {
  DADO: 'Informação',
  DOCUMENTO: 'Documento',
};

export function eTipoPendencia(valor: unknown): valor is TipoPendencia {
  return typeof valor === 'string' && (TIPOS_PENDENCIA as readonly string[]).includes(valor);
}

export function eStatusPendencia(valor: unknown): valor is StatusPendencia {
  return typeof valor === 'string' && (STATUS_PENDENCIA as readonly string[]).includes(valor);
}

function definicao(status: StatusPendencia): Definicao {
  const d = MAPA[status];
  if (!d) throw new Error(`Status de pendência desconhecido: ${String(status)}`);
  return d;
}

export function rotuloEquipePendencia(status: StatusPendencia): string {
  return definicao(status).rotuloEquipe;
}

export function rotuloPublicoPendencia(status: StatusPendencia): string {
  return definicao(status).rotuloPublico;
}

export function descricaoPublicaPendencia(status: StatusPendencia): string {
  return definicao(status).descricaoPublica;
}

export function rotuloTipoPendencia(tipo: TipoPendencia): string {
  return ROTULO_TIPO[tipo];
}

/**
 * A pendência espera uma ação do interessado?
 *
 * É o que decide se o lead fica em `AGUARDANDO_DOCUMENTOS` e se a Central
 * mostra o chamado em destaque. `RESPONDIDA` **não** entra: a bola está com a
 * equipe, e cobrar de novo quem já respondeu é defeito de produto.
 */
export function aguardaInteressado(status: StatusPendencia): boolean {
  return status === 'ABERTA';
}

/** A pendência espera conferência da equipe? */
export function aguardaEquipe(status: StatusPendencia): boolean {
  return status === 'RESPONDIDA';
}

/** A pendência ainda conta como viva — de um lado ou do outro. */
export function pendenciaViva(status: StatusPendencia): boolean {
  return status === 'ABERTA' || status === 'RESPONDIDA';
}

export function pendenciaEncerrada(status: StatusPendencia): boolean {
  return !pendenciaViva(status);
}

export function transicoesValidasPendencia(status: StatusPendencia): readonly StatusPendencia[] {
  return definicao(status).proximos;
}

export function transicaoPendenciaPermitida(de: StatusPendencia, para: StatusPendencia): boolean {
  return de === para || definicao(de).proximos.includes(para);
}

export class TransicaoPendenciaInvalidaError extends Error {
  readonly de: StatusPendencia;
  readonly para: StatusPendencia;

  constructor(de: StatusPendencia, para: StatusPendencia) {
    const possiveis = transicoesValidasPendencia(de);
    super(
      `Transição de pendência inválida: ${de} -> ${para}. ` +
        (possiveis.length === 0
          ? `${de} é estado final.`
          : `A partir de ${de} só é possível ir para: ${possiveis.join(', ')}.`),
    );
    this.name = 'TransicaoPendenciaInvalidaError';
    this.de = de;
    this.para = para;
  }
}

export function exigirTransicaoPendenciaValida(de: StatusPendencia, para: StatusPendencia): void {
  if (!transicaoPendenciaPermitida(de, para)) throw new TransicaoPendenciaInvalidaError(de, para);
}

// ---------------------------------------------------------------------------
// Limites de texto
// ---------------------------------------------------------------------------

/**
 * O pedido precisa dizer o que fazer, e cabe numa tela.
 *
 * O mínimo não é capricho: "manda o doc" numa pendência que chega por e-mail e
 * fica semanas na Central custa uma ligação. O máximo existe porque a
 * descrição é desenhada num cartão, e texto sem fim vira rolagem infinita.
 */
export const LIMITE_DESCRICAO = { minimo: 15, maximo: 1000 } as const;
export const LIMITE_NOTA_INTERNA = 2000;
export const LIMITE_RESPOSTA = 2000;
