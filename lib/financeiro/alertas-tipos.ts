/**
 * O vocabulário do aviso de cobrança (tarefa 5.8, seção 5.5).
 *
 * Mora à parte do serviço porque a tela da Central mostra o histórico de avisos
 * e o teste monta marcos à mão: os três lados precisam do mesmo tipo, e nenhum
 * deles deveria arrastar a porta de e-mail e o banco só para nomear um aviso.
 */

/**
 * O que motivou o aviso.
 *
 * `NO_VENCIMENTO` é separado de `ANTES`/`APOS` de propósito: o texto do dia do
 * vencimento não é "vence em 0 dias", e juntar os três deixaria a frase à
 * mercê de um cálculo de sinal.
 */
export const TIPOS_ALERTA_COBRANCA = [
  'ANTES_VENCIMENTO',
  'NO_VENCIMENTO',
  'APOS_VENCIMENTO',
  'FALHA_COBRANCA',
] as const;

export type TipoAlertaCobranca = (typeof TIPOS_ALERTA_COBRANCA)[number];

export function eTipoAlertaCobranca(valor: unknown): valor is TipoAlertaCobranca {
  return (
    typeof valor === 'string' && (TIPOS_ALERTA_COBRANCA as readonly string[]).includes(valor)
  );
}

export const ROTULO_TIPO_ALERTA_COBRANCA: Record<TipoAlertaCobranca, string> = {
  ANTES_VENCIMENTO: 'Aviso de vencimento próximo',
  NO_VENCIMENTO: 'Aviso de vencimento hoje',
  APOS_VENCIMENTO: 'Aviso de fatura em atraso',
  FALHA_COBRANCA: 'Aviso de falha na cobrança',
};

/**
 * O ponto do calendário ou do evento que motivou o aviso, e a chave que impede
 * o reenvio (`UNIQUE (invoice_id, tipo, marco)` em `023`).
 *
 * É calculado do prazo, nunca da data do envio: a rotina pode rodar dez vezes
 * no mesmo dia, ou rodar atrasada no dia seguinte, e o marco continua o mesmo.
 */
export function marcoAntes(dias: number): string {
  return `D-${dias}`;
}

export const MARCO_NO_VENCIMENTO = 'D0';

export function marcoDepois(dias: number): string {
  return `D+${dias}`;
}

export function marcoDaFalha(tentativaId: string): string {
  return `tentativa:${tentativaId}`;
}

/** Etiqueta que vai para a porta de e-mail e agrupa o histórico (seção 6.10). */
export function etiquetaDoAlerta(tipo: TipoAlertaCobranca): string {
  return `cobranca.alerta.${tipo.toLowerCase()}`;
}

/** Um aviso devido: o que mandar e a chave que diz se já foi mandado. */
export type AlertaDevido = {
  invoiceId: string;
  organizationId: string;
  tipo: TipoAlertaCobranca;
  marco: string;
  /** Dias de distância do vencimento, com sinal. Zero no dia; ausente na falha. */
  dias?: number;
};

/** Uma linha do histórico, como a Central a mostra. */
export type AlertaEnviado = {
  id: string;
  tipo: TipoAlertaCobranca;
  rotulo: string;
  marco: string;
  enviadoEm: string;
  assunto: string;
};

/**
 * O que o `adaptador` guarda enquanto o aviso é só reserva.
 *
 * A linha nasce antes do envio para travar o marco, e só a confirmação a
 * troca pela definitiva. Enquanto ela estiver assim, o aviso **não** saiu:
 * a Central não a mostra e a rodada pode retomá-la. É o que impede o
 * processo morto no meio da chamada de rede (deploy, timeout, SIGKILL) de
 * deixar para sempre um 'avisamos você' que nunca foi enviado.
 */
export const ADAPTADOR_RESERVA = 'reservado';
