/**
 * Escolha do adaptador de pagamento.
 *
 * Duas chaves, duas decisões: `PAGAMENTO_ADAPTADOR` diz qual fornecedor atende
 * e `PAGAMENTO_ATIVA` diz se a cobrança passa por ele. A segunda existe porque
 * ter adaptador escrito não é o mesmo que estar autorizado a cobrar: conta
 * aprovada, chaves de produção e homologação fiscal são passos humanos, e até
 * eles acontecerem a plataforma registra a fatura e **não** finge cobrança.
 *
 * Hoje existe só `dev`, e ele nasce desligado.
 */
import { config } from '../../config/ambiente.ts';
import { AdaptadorDesconhecidoError } from '../porta.ts';
import { criarPortaPagamentoDev, INTEGRACAO, VARIAVEL_ADAPTADOR } from './dev.ts';
import { MOEDAS, type Moeda, type PortaPagamento } from './porta.ts';
import { criarPortaWebhookDev, INTEGRACAO_WEBHOOK } from './webhook-dev.ts';
import type { PortaWebhookPagamento } from './webhook-porta.ts';

export * from './porta.ts';
export * from './webhook-porta.ts';
export { criarPortaPagamentoDev, type PortaPagamentoDev } from './dev.ts';
export {
  criarPortaWebhookDev,
  CABECALHO_ASSINATURA,
  CABECALHO_INSTANTE,
  JANELA_SEGUNDOS,
} from './webhook-dev.ts';

/** A moeda em uso. Uma lista fechada para que erro de digitação apareça aqui. */
export class MoedaDesconhecidaError extends Error {
  constructor(valor: string) {
    super(`Moeda "${valor}" não é uma das aceitas: ${MOEDAS.join(', ')}.`);
    this.name = 'MoedaDesconhecidaError';
  }
}

export function moedaConfigurada(): Moeda {
  const valor = config.pagamentoMoeda;
  if (!(MOEDAS as readonly string[]).includes(valor)) throw new MoedaDesconhecidaError(valor);
  return valor as Moeda;
}

const ADAPTADORES: Record<string, () => PortaPagamento> = {
  // `ativa` vem de `PAGAMENTO_ATIVA`, e é só ela que libera a tokenização de
  // cartão no ambiente local (tarefa 5.5). Cobrança real continua barrada por
  // `realizaOperacaoReal`, que este adaptador mantém falsa — ver `pagamentoAtivo()`.
  dev: () => criarPortaPagamentoDev({ moeda: moedaConfigurada(), ativa: config.pagamentoAtiva }),
};

let porta: PortaPagamento | null = null;

export function portaPagamento(): PortaPagamento {
  if (porta) return porta;
  const escolhido = config.pagamentoAdaptador;
  const criar = ADAPTADORES[escolhido];
  if (!criar) {
    throw new AdaptadorDesconhecidoError(INTEGRACAO, escolhido, Object.keys(ADAPTADORES));
  }
  porta = criar();
  return porta;
}

/** Troca a porta do processo. Serve ao teste e ao arranque de um adaptador novo. */
export function definirPortaPagamento(nova: PortaPagamento | null): void {
  porta = nova;
}

/**
 * A cobrança automática está ligada?
 *
 * Duas condições: a configuração manda ligar **e** o adaptador em uso realiza
 * operação real. A segunda metade é o que impede `PAGAMENTO_ATIVA=1` com
 * adaptador `dev` de fazer a plataforma anunciar cobrança que nunca saiu.
 */
export function pagamentoAtivo(): boolean {
  return config.pagamentoAtiva && portaPagamento().realizaOperacaoReal;
}

// ---------------------------------------------------------------------------
// A porta que **recebe** (tarefa 5.6)
// ---------------------------------------------------------------------------
// Mesma chave de adaptador (`PAGAMENTO_ADAPTADOR`): quem valida o evento é o
// fornecedor que cobra, e manter duas chaves permitiria a combinação absurda de
// validar evento de um gateway e cobrar por outro.
const ADAPTADORES_WEBHOOK: Record<string, () => PortaWebhookPagamento> = {
  dev: () => criarPortaWebhookDev(),
};

let portaWebhook: PortaWebhookPagamento | null = null;

export function portaWebhookPagamento(): PortaWebhookPagamento {
  if (portaWebhook) return portaWebhook;
  const escolhido = config.pagamentoAdaptador;
  const criar = ADAPTADORES_WEBHOOK[escolhido];
  if (!criar) {
    throw new AdaptadorDesconhecidoError(
      INTEGRACAO_WEBHOOK,
      escolhido,
      Object.keys(ADAPTADORES_WEBHOOK),
    );
  }
  portaWebhook = criar();
  return portaWebhook;
}

/** Troca a porta de webhook do processo. Serve ao teste e ao adaptador novo. */
export function definirPortaWebhookPagamento(nova: PortaWebhookPagamento | null): void {
  portaWebhook = nova;
}

export { VARIAVEL_ADAPTADOR, INTEGRACAO, INTEGRACAO_WEBHOOK };
