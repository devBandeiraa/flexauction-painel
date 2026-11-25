/**
 * Porta de e-mail transacional (seção 9).
 *
 * O resto do sistema só conhece `PortaEmail`. Confirmação de cadastro, convite,
 * redefinição de senha, aviso de cobrança e notificação passam por aqui.
 *
 * A validação da mensagem é da porta, não do adaptador: o fornecedor futuro não
 * decide o que é mensagem válida, e o teste cobra a regra uma vez só.
 */
import type { Porta } from '../porta.ts';

export type Destinatario = { email: string; nome?: string };

export type Mensagem = {
  para: Destinatario | Destinatario[];
  assunto: string;
  /** Corpo em texto puro. Obrigatório: cliente de e-mail que não lê HTML existe. */
  texto: string;
  html?: string;
  responderPara?: string;
  /**
   * Classificação do envio, ex.: `cadastro.confirmacao`. Serve ao log, ao
   * histórico de envio (seção 6.10) e à preferência de notificação.
   */
  etiqueta: string;
  /**
   * Chave de idempotência. Dois envios com a mesma chave contam como um —
   * é o que permite reprocessar fila sem mandar e-mail repetido.
   */
  chaveIdempotencia?: string;
};

export type ResultadoEnvio = {
  /** Id do envio: do fornecedor quando houver, local no adaptador `dev`. */
  id: string;
  adaptador: string;
  enviadoEm: string;
  /** `true` quando a chave de idempotência já havia sido usada. */
  repetido: boolean;
};

export type PortaEmail = Porta & {
  enviar(mensagem: Mensagem): Promise<ResultadoEnvio>;
};

export class MensagemInvalidaError extends Error {
  readonly campo: string;
  constructor(campo: string, motivo: string) {
    super(`Mensagem de e-mail inválida em "${campo}": ${motivo}`);
    this.name = 'MensagemInvalidaError';
    this.campo = campo;
  }
}

// Validação deliberadamente simples: endereço de verdade só se confirma
// enviando. O que não pode passar é endereço vazio, sem arroba ou com espaço.
const FORMATO_EMAIL = /^[^\s@,;]+@[^\s@,;]+\.[^\s@,;]{2,}$/;

export function eEnderecoPlausivel(email: string): boolean {
  return email.length <= 254 && FORMATO_EMAIL.test(email);
}

export function destinatarios(mensagem: Mensagem): Destinatario[] {
  return Array.isArray(mensagem.para) ? mensagem.para : [mensagem.para];
}

/** Valida a mensagem. Lança `MensagemInvalidaError` no primeiro problema. */
export function validarMensagem(mensagem: Mensagem): void {
  const lista = destinatarios(mensagem);
  if (lista.length === 0) throw new MensagemInvalidaError('para', 'nenhum destinatário');
  if (lista.length > 50) throw new MensagemInvalidaError('para', 'mais de 50 destinatários');
  for (const d of lista) {
    if (!eEnderecoPlausivel(d.email)) {
      throw new MensagemInvalidaError('para', `endereço implausível: ${d.email}`);
    }
  }
  if (mensagem.assunto.trim() === '') throw new MensagemInvalidaError('assunto', 'vazio');
  if (mensagem.assunto.length > 200) {
    throw new MensagemInvalidaError('assunto', 'mais de 200 caracteres');
  }
  // Quebra de linha no assunto é a forma clássica de injetar cabeçalho.
  if (/[\r\n]/.test(mensagem.assunto)) {
    throw new MensagemInvalidaError('assunto', 'quebra de linha não é permitida');
  }
  if (mensagem.texto.trim() === '') throw new MensagemInvalidaError('texto', 'corpo vazio');
  if (mensagem.etiqueta.trim() === '') throw new MensagemInvalidaError('etiqueta', 'vazia');
  if (mensagem.responderPara && !eEnderecoPlausivel(mensagem.responderPara)) {
    throw new MensagemInvalidaError('responderPara', 'endereço implausível');
  }
}
