/**
 * Escolha do adaptador de assinatura eletrônica e leitura do nível em uso.
 *
 * Três chaves, três decisões diferentes: `ASSINATURA_ELETRONICA_ADAPTADOR` diz
 * qual provedor atende, `ASSINATURA_ELETRONICA_ATIVA` diz se a formalização
 * passa por ele, e `ASSINATURA_ELETRONICA_NIVEL` diz o que o sistema pode
 * afirmar ao cliente sobre o ato. O nível é o que a tela lê — e por isso ele
 * existe mesmo com a porta desligada: o fluxo de hoje é o aceite em tela, e a
 * tela precisa nomeá-lo sem exagerar.
 *
 * Hoje existe só `dev`, e a porta nasce desligada no nível `ACEITE_ELETRONICO`.
 */
import { config } from '../../config/ambiente.ts';
import { AdaptadorDesconhecidoError } from '../porta.ts';
import { criarPortaAssinaturaEletronicaDev, INTEGRACAO, VARIAVEL_ADAPTADOR } from './dev.ts';
import {
  NivelFormalizacaoDesconhecidoError,
  avisoDeFormalizacao,
  eNivelFormalizacao,
  type NivelFormalizacao,
  type PortaAssinaturaEletronica,
} from './porta.ts';

export * from './porta.ts';
export {
  criarPortaAssinaturaEletronicaDev,
  type PortaAssinaturaEletronicaDev,
} from './dev.ts';

/**
 * O nível declarado em configuração.
 *
 * Lido a cada chamada, e não guardado: a tela do contrato é renderizada no
 * servidor a cada visita, e um nível em cache sobreviveria à troca da variável
 * sem ninguém entender por que a frase na tela não mudou.
 */
export function nivelDeFormalizacao(): NivelFormalizacao {
  const valor = config.assinaturaEletronicaNivel;
  if (!eNivelFormalizacao(valor)) throw new NivelFormalizacaoDesconhecidoError(valor);
  return valor;
}

/** A frase que a tela mostra sobre a formalização em uso. */
export function avisoDeFormalizacaoAtual(): string {
  return avisoDeFormalizacao(nivelDeFormalizacao());
}

const ADAPTADORES: Record<string, () => PortaAssinaturaEletronica> = {
  dev: () =>
    criarPortaAssinaturaEletronicaDev({
      ativa: config.assinaturaEletronicaAtiva,
      nivel: nivelDeFormalizacao(),
    }),
};

let porta: PortaAssinaturaEletronica | null = null;

export function portaAssinaturaEletronica(): PortaAssinaturaEletronica {
  if (porta) return porta;
  const escolhido = config.assinaturaEletronicaAdaptador;
  const criar = ADAPTADORES[escolhido];
  if (!criar) {
    throw new AdaptadorDesconhecidoError(INTEGRACAO, escolhido, Object.keys(ADAPTADORES));
  }
  porta = criar();
  return porta;
}

/** Troca a porta do processo. Serve ao teste e ao arranque de um adaptador novo. */
export function definirPortaAssinaturaEletronica(nova: PortaAssinaturaEletronica | null): void {
  porta = nova;
}

/**
 * A porta está ligada? Quem formaliza consulta antes de agir: desligada, o
 * caminho é o aceite em tela, com evidência (tarefas 4.10 e 4.11).
 */
export function assinaturaEletronicaAtiva(): boolean {
  return portaAssinaturaEletronica().ativa;
}

export { VARIAVEL_ADAPTADOR, INTEGRACAO };
