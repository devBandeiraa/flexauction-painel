/**
 * Escolha do adaptador de WhatsApp e ponto único de envio.
 *
 * `WHATSAPP_ADAPTADOR` escolhe o adaptador e `WHATSAPP_ATIVO` liga o canal.
 * São duas chaves porque são duas decisões: ter fornecedor e querer usar o
 * canal. Hoje existe só `dev`, e o canal nasce desligado — a seção 4.6 trata o
 * WhatsApp como "se configurado".
 */
import { config } from '../../config/ambiente.ts';
import { AdaptadorDesconhecidoError } from '../porta.ts';
import { criarPortaWhatsAppDev, INTEGRACAO, VARIAVEL_ADAPTADOR } from './dev.ts';
import type { MensagemWhatsApp, PortaWhatsApp, ResultadoWhatsApp } from './porta.ts';

export * from './porta.ts';
export { criarPortaWhatsAppDev } from './dev.ts';

const ADAPTADORES: Record<string, () => PortaWhatsApp> = {
  dev: () => criarPortaWhatsAppDev({ ativo: config.whatsappAtivo }),
};

let porta: PortaWhatsApp | null = null;

export function portaWhatsApp(): PortaWhatsApp {
  if (porta) return porta;
  const escolhido = config.whatsappAdaptador;
  const criar = ADAPTADORES[escolhido];
  if (!criar) {
    throw new AdaptadorDesconhecidoError(INTEGRACAO, escolhido, Object.keys(ADAPTADORES));
  }
  porta = criar();
  return porta;
}

/** Troca a porta do processo. Serve ao teste e ao arranque de um adaptador novo. */
export function definirPortaWhatsApp(nova: PortaWhatsApp | null): void {
  porta = nova;
}

/** O canal está ligado? Quem avisa o cliente consulta isto antes de enviar. */
export function whatsappAtivo(): boolean {
  return portaWhatsApp().ativo;
}

export function enviarWhatsApp(mensagem: MensagemWhatsApp): Promise<ResultadoWhatsApp> {
  return portaWhatsApp().enviar(mensagem);
}

export { VARIAVEL_ADAPTADOR, INTEGRACAO };
