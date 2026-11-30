/**
 * Porta de WhatsApp (seções 4.6 e 9).
 *
 * A seção 4.6 pede confirmação por e-mail e, "se configurado", por WhatsApp.
 * As duas palavras moldam esta porta: o canal é opcional, e quem decide se ele
 * está ligado é configuração, não código. Com o canal desligado o cadastro
 * segue igual, e o e-mail continua sendo o aviso que sempre sai.
 *
 * **A interface fala em modelo, não em texto livre**, e isso não é
 * generalidade gratuita: mensagem de empresa para quem não escreveu primeiro
 * só sai por modelo previamente aprovado, em qualquer provedor sério da API do
 * WhatsApp Business. Uma porta que aceitasse texto solto prometeria uma coisa
 * que nenhum adaptador real pode cumprir, e a troca de fornecedor viraria
 * reescrita de quem a chama.
 *
 * O nome do modelo e o texto aprovado são decisão humana, registrada em
 * "Pendências humanas": o código só nomeia o modelo que espera encontrar.
 */
import type { Porta } from '../porta.ts';

/**
 * Modelos que a aplicação usa hoje. O valor é o nome que o provedor conhece;
 * cadastrar e aprovar o texto é tarefa de quem contratar o fornecedor.
 */
export const MODELOS_WHATSAPP = {
  /** Cadastro enviado: avisa o protocolo e onde acompanhar. */
  cadastroEnviado: 'flex_cadastro_enviado',
  /**
   * Notificação do centro de avisos (seção 6.10): dois parâmetros, o título do
   * aviso e uma linha de resumo. Modelo único para todos os tipos, de
   * propósito — cada tipo com o seu modelo significaria aprovar um texto novo
   * no provedor a cada aviso que a plataforma passar a mandar.
   */
  notificacao: 'flex_notificacao',
} as const;

export type MensagemWhatsApp = {
  /** Telefone do destinatário, em dígitos, com DDI e DDD. */
  telefone: string;
  /** Nome do modelo aprovado no provedor. */
  modelo: string;
  /**
   * Parâmetros do modelo, na ordem em que ele os espera. Texto curto: modelo
   * de WhatsApp não aceita parágrafo nem quebra de linha em parâmetro.
   */
  parametros: readonly string[];
  /** Classificação do envio, ex.: `cadastro.enviado`. Serve ao log e ao histórico. */
  etiqueta: string;
  /** Dois envios com a mesma chave contam como um. */
  chaveIdempotencia?: string;
};

export type ResultadoWhatsApp = {
  /** Id do envio: do fornecedor quando houver, local no adaptador `dev`. */
  id: string;
  adaptador: string;
  enviadoEm: string;
  repetido: boolean;
};

export type PortaWhatsApp = Porta & {
  /** O canal está ligado? Com `false`, quem chama não deve tentar enviar. */
  readonly ativo: boolean;
  enviar(mensagem: MensagemWhatsApp): Promise<ResultadoWhatsApp>;
};

export class MensagemWhatsAppInvalidaError extends Error {
  readonly campo: string;
  constructor(campo: string, motivo: string) {
    super(`Mensagem de WhatsApp inválida em "${campo}": ${motivo}`);
    this.name = 'MensagemWhatsAppInvalidaError';
    this.campo = campo;
  }
}

/** O canal está desligado e alguém tentou enviar. */
export class CanalWhatsAppDesligadoError extends Error {
  constructor() {
    super(
      'O canal de WhatsApp está desligado (WHATSAPP_ATIVO=0). O aviso por e-mail não depende ' +
        'dele; para ligar o canal é preciso contratar o fornecedor e aprovar os modelos.',
    );
    this.name = 'CanalWhatsAppDesligadoError';
  }
}

/** Só dígitos: é como o número vai para qualquer provedor. */
export function normalizarTelefoneWhatsApp(telefone: string): string {
  return telefone.replace(/\D/g, '');
}

/**
 * Número plausível para WhatsApp.
 *
 * O E.164 admite de 8 a 15 dígitos com DDI. Número brasileiro guardado sem DDI
 * tem 10 ou 11 dígitos, e é assim que o cadastro grava telefone; quem chama
 * precisa acrescentar o DDI antes de enviar, e esta função aceita as duas
 * formas para não recusar o número que o banco tem.
 */
export function eTelefoneWhatsAppPlausivel(telefone: string): boolean {
  const digitos = normalizarTelefoneWhatsApp(telefone);
  return digitos.length >= 10 && digitos.length <= 15;
}

export function validarMensagemWhatsApp(mensagem: MensagemWhatsApp): void {
  if (!eTelefoneWhatsAppPlausivel(mensagem.telefone)) {
    throw new MensagemWhatsAppInvalidaError('telefone', `número implausível: ${mensagem.telefone}`);
  }
  if (mensagem.modelo.trim() === '') {
    throw new MensagemWhatsAppInvalidaError('modelo', 'vazio');
  }
  if (!/^[a-z][a-z0-9_]{2,60}$/.test(mensagem.modelo)) {
    // Nome de modelo é identificador no provedor, não frase.
    throw new MensagemWhatsAppInvalidaError('modelo', `nome inválido: ${mensagem.modelo}`);
  }
  if (mensagem.etiqueta.trim() === '') {
    throw new MensagemWhatsAppInvalidaError('etiqueta', 'vazia');
  }
  if (mensagem.parametros.length > 10) {
    throw new MensagemWhatsAppInvalidaError('parametros', 'mais de 10 parâmetros');
  }
  for (const [indice, parametro] of mensagem.parametros.entries()) {
    if (parametro.trim() === '') {
      throw new MensagemWhatsAppInvalidaError('parametros', `parâmetro ${indice + 1} vazio`);
    }
    if (/[\r\n\t]/.test(parametro)) {
      throw new MensagemWhatsAppInvalidaError(
        'parametros',
        `parâmetro ${indice + 1} tem quebra de linha`,
      );
    }
    if (parametro.length > 200) {
      throw new MensagemWhatsAppInvalidaError('parametros', `parâmetro ${indice + 1} longo demais`);
    }
  }
}
