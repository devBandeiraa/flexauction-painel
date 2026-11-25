/**
 * Escolha do adaptador de e-mail e ponto único de envio.
 *
 * `EMAIL_ADAPTADOR` decide. Hoje existe só `dev`; quando a Flex contratar o
 * fornecedor, o adaptador novo entra em `ADAPTADORES` e a variável passa a
 * apontar para ele. Nenhum outro arquivo muda.
 */
import { config } from '../../config/ambiente.ts';
import { AdaptadorDesconhecidoError } from '../porta.ts';
import { criarPortaEmailDev, INTEGRACAO, VARIAVEL_ADAPTADOR } from './dev.ts';
import type { Mensagem, PortaEmail, ResultadoEnvio } from './porta.ts';

export * from './porta.ts';
export { criarPortaEmailDev } from './dev.ts';

const ADAPTADORES: Record<string, () => PortaEmail> = {
  dev: () => criarPortaEmailDev(),
};

let porta: PortaEmail | null = null;

/** Porta de e-mail do processo, criada uma vez. */
export function portaEmail(): PortaEmail {
  if (porta) return porta;
  const escolhido = config.emailAdaptador;
  const criar = ADAPTADORES[escolhido];
  if (!criar) {
    throw new AdaptadorDesconhecidoError(INTEGRACAO, escolhido, Object.keys(ADAPTADORES));
  }
  porta = criar();
  return porta;
}

/** Troca a porta do processo. Serve ao teste e ao arranque de um adaptador novo. */
export function definirPortaEmail(nova: PortaEmail | null): void {
  porta = nova;
}

/** Remetente configurado, no formato de cabeçalho. */
export function remetente(): { email: string; nome: string } {
  return { email: config.emailRemetente, nome: config.emailRemetenteNome };
}

/** Envia pela porta do processo. É o que o resto do código chama. */
export function enviarEmail(mensagem: Mensagem): Promise<ResultadoEnvio> {
  return portaEmail().enviar(mensagem);
}

export { VARIAVEL_ADAPTADOR, INTEGRACAO };
