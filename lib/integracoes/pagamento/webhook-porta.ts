/**
 * Porta do webhook do gateway de pagamento (seções 5.5 e 9; tarefa 5.6).
 *
 * A porta de cobrança (`porta.ts`) tem cinco operações que a plataforma
 * **pede**. Esta tem uma que a plataforma **recebe**, e por isso é outra porta:
 * validar assinatura de evento não se parece com cobrar.
 *
 * ---------------------------------------------------------------------------
 * Uma chamada só, e nessa ordem: valida, depois interpreta
 * ---------------------------------------------------------------------------
 * `validar` faz as duas coisas numa chamada, de propósito. A interface não
 * oferece "interpretar o corpo" separado porque interpretar antes de conferir a
 * assinatura é o erro clássico de quem implementa webhook: o JSON de um
 * desconhecido já teria passado pelo parser, pelo log e, no pior caso, por uma
 * busca no banco. Aqui o corpo é texto opaco até a assinatura conferir.
 *
 * Por isso o corpo chega **bruto** (`corpo: string`), e não como objeto já
 * convertido: assinatura se confere sobre os bytes que chegaram, e qualquer
 * `JSON.parse` + `JSON.stringify` no caminho muda esses bytes e invalida a
 * conferência.
 *
 * ---------------------------------------------------------------------------
 * O evento normalizado é pobre, e isso é escolha
 * ---------------------------------------------------------------------------
 * `EventoDePagamento` carrega o mínimo para mover fatura e pagamento: qual
 * evento é (para a idempotência), qual cobrança do gateway, que estado ela
 * alcançou, quanto, por qual meio e, na recusa, por quê. Nada do corpo original
 * é repassado adiante — nem guardado. Carga de fornecedor costuma trazer dado
 * do pagador, e o que esta plataforma não precisa ela não recebe (seção 8).
 */
import type { Porta } from '../porta.ts';
import {
  validarEntradaDeCartao,
  type Centavos,
  type MeioCobranca,
  type Moeda,
  type StatusCobranca,
} from './porta.ts';

/**
 * O que chegou na rota: corpo bruto e cabeçalhos, em minúsculas.
 *
 * Cabeçalho HTTP é insensível a caixa, e fornecedor nenhum promete em qual
 * caixa manda o seu. Quem monta este objeto normaliza; o adaptador lê pela
 * chave minúscula e não precisa adivinhar.
 */
export type EventoBruto = {
  corpo: string;
  cabecalhos: Readonly<Record<string, string>>;
};

/**
 * O que o evento diz que aconteceu, no vocabulário da Flex.
 *
 * `DESCONHECIDO` existe porque fornecedor manda muito mais evento do que isto
 * (cliente criado, cartão expirando, assinatura renovada). Evento que a
 * plataforma não trata não é erro: é assunto que não é dela, e o caminho dele é
 * ser registrado e ignorado.
 */
export const TIPOS_EVENTO_PAGAMENTO = [
  'COBRANCA_PENDENTE',
  'COBRANCA_CONFIRMADA',
  'COBRANCA_RECUSADA',
  'COBRANCA_ESTORNADA',
  'COBRANCA_CANCELADA',
  'DESCONHECIDO',
] as const;

export type TipoEventoPagamento = (typeof TIPOS_EVENTO_PAGAMENTO)[number];

export function eTipoEventoPagamento(valor: unknown): valor is TipoEventoPagamento {
  return typeof valor === 'string' && (TIPOS_EVENTO_PAGAMENTO as readonly string[]).includes(valor);
}

/** Evento do gateway, normalizado. */
export type EventoDePagamento = {
  /**
   * Identificador do evento no fornecedor. É a chave de idempotência: o mesmo
   * `eventoId` chegando dez vezes conta uma.
   */
  eventoId: string;
  tipo: TipoEventoPagamento;
  /** A cobrança do gateway. É o elo com `invoices.gateway_fatura_id`. */
  cobrancaId: string;
  /** Estado que a cobrança alcançou, no vocabulário da porta de cobrança. */
  status: StatusCobranca;
  valorCentavos?: Centavos;
  moeda?: Moeda;
  meio?: MeioCobranca;
  /** Instante do evento no fornecedor, ISO-8601. */
  ocorridoEm: string;
  /**
   * Identificador do pagamento/transação no fornecedor, quando ele separa
   * cobrança de pagamento. Ausente, a cobrança serve de identificador.
   */
  pagamentoId?: string;
  recusaCodigo?: string;
  recusaMotivo?: string;
  comprovanteReferencia?: string;
  estornoId?: string;
};

/** Por que um evento foi recusado na porta. */
export const MOTIVOS_RECUSA_WEBHOOK = [
  /** Faltou cabeçalho de assinatura, ou ele veio vazio. */
  'assinatura_ausente',
  /** A assinatura não corresponde ao corpo recebido. */
  'assinatura_invalida',
  /** Assinatura válida, mas o instante declarado está fora da janela. */
  'assinatura_expirada',
  /** O segredo de validação não está configurado neste ambiente. */
  'segredo_ausente',
  /** Assinatura confere e o corpo não é um evento legível. */
  'corpo_ilegivel',
] as const;

export type MotivoRecusaWebhook = (typeof MOTIVOS_RECUSA_WEBHOOK)[number];

export type ResultadoValidacaoWebhook =
  | { ok: true; evento: EventoDePagamento }
  | { ok: false; motivo: MotivoRecusaWebhook };

/**
 * A porta. Um método: valida a assinatura e, só então, devolve o evento
 * normalizado.
 */
export type PortaWebhookPagamento = Porta & {
  /**
   * `false` quando o adaptador não tem como conferir assinatura neste ambiente
   * (segredo ausente). A rota recusa o evento nesse caso — webhook de dinheiro
   * sem assinatura conferida é qualquer um na internet mexendo em fatura.
   */
  readonly podeValidar: boolean;
  /** Nome do cabeçalho que leva a assinatura. Serve ao diagnóstico e ao teste. */
  readonly cabecalhoAssinatura: string;
  validar(bruto: EventoBruto): ResultadoValidacaoWebhook;
};

const ISO_8601 = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d{1,3})?(Z|[+-]\d{2}:\d{2})$/;

/**
 * Conferência do evento já interpretado, comum a todo adaptador.
 *
 * Roda **depois** da assinatura: é a segunda rede, a que impede adaptador com
 * defeito de entregar evento pela metade ao código do dinheiro. E passa o
 * evento inteiro por `validarEntradaDeCartao`: fornecedor que mande o PAN num
 * campo de notificação — acontece — não consegue fazê-lo entrar no banco da
 * Flex por este caminho.
 */
export function eventoNormalizadoValido(evento: EventoDePagamento): boolean {
  try {
    validarEntradaDeCartao(evento, 'evento');
  } catch {
    return false;
  }
  if (!evento.eventoId?.trim() || !evento.cobrancaId?.trim()) return false;
  if (!eTipoEventoPagamento(evento.tipo)) return false;
  if (!ISO_8601.test(evento.ocorridoEm)) return false;
  if (
    evento.valorCentavos !== undefined &&
    (!Number.isInteger(evento.valorCentavos) || evento.valorCentavos <= 0)
  ) {
    return false;
  }
  return true;
}
