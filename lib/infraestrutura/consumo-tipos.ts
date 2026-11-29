/**
 * Consumo medido e comparação de limites (seção 5.6; tarefas 6.5 e 6.6).
 *
 * Módulo puro, sem import de servidor, pela razão de `inventario-tipos.ts`: a
 * Central e o Painel precisam das mesmas contas, e arrastar `lib/db` para
 * dentro de um componente pelo nome de um rótulo é o defeito D-111.
 *
 * ---------------------------------------------------------------------------
 * As duas perguntas
 * ---------------------------------------------------------------------------
 * A seção 5.6 pede duas coisas seguidas, e elas não são a mesma:
 *
 *  - **"comparar limites contratados com recursos provisionados"** — contrato
 *    contra realidade. Não depende de telemetria nenhuma: as duas quantidades
 *    estão em `resources` desde a `024`, e a comparação vale sempre;
 *  - **"exibir consumo atual e histórico somente quando houver telemetria
 *    confiável"** — quanto do que está de pé está sendo usado. Depende de
 *    medição, e a condição é a parte difícil.
 *
 * Aqui estão as duas, separadas de propósito: um ambiente sem monitoramento
 * ainda mostra contratado contra provisionado, e um recurso com consumo medido
 * continua mostrando a comparação. Misturá-las faria a ausência de telemetria
 * apagar da tela um dado que existe.
 *
 * ---------------------------------------------------------------------------
 * Quando uma amostra é confiável
 * ---------------------------------------------------------------------------
 * Duas condições, as duas necessárias:
 *
 *  1. **veio de monitoramento de verdade** (`adaptadorReal`). O adaptador de
 *     desenvolvimento grava `0`, e `0` nunca chega à tela: sem fornecedor
 *     contratado, o cliente lê "sem telemetria", que é a verdade;
 *  2. **é recente** (`VALIDADE_AMOSTRA_HORAS`). Medição de três semanas atrás
 *     não é "consumo atual". A tela que a exibisse como atual estaria contando
 *     a mentira que a seção 14 proíbe — e o caso real é justamente este: o
 *     coletor para, e a última amostra fica parada no banco parecendo viva.
 *
 * O corte de 48 horas é folgado de propósito: um coletor que roda de hora em
 * hora pode falhar a noite inteira sem a tela piscar "sem dado", e ninguém
 * decide expansão de infraestrutura com dado de dois dias atrás achando que é
 * de agora. Baixá-lo é mudar uma constante.
 */

/** Quantas horas uma amostra continua valendo como "consumo atual". */
export const VALIDADE_AMOSTRA_HORAS = 48;

/** O que a decisão de confiabilidade precisa saber de uma amostra. */
export type AmostraMedida = {
  /** Valor medido em milésimos da unidade (ver `026_telemetria.sql`). */
  valorMilesimos: number;
  /** Hora da medição, ISO-8601. */
  coletadoEm: string;
  /** Veio de monitoramento real, ou do adaptador que simula? */
  adaptadorReal: boolean;
};

/**
 * A amostra pode aparecer como consumo atual?
 *
 * Amostra com data no futuro é recusada: relógio de fonte externa adiantado é
 * caso real, e "coletado em daqui a três dias" não é dado de agora.
 */
export function amostraConfiavel(amostra: AmostraMedida, agora: Date): boolean {
  if (!amostra.adaptadorReal) return false;
  const quando = Date.parse(amostra.coletadoEm);
  if (Number.isNaN(quando)) return false;
  const idadeMs = agora.getTime() - quando;
  if (idadeMs < 0) return false;
  return idadeMs <= VALIDADE_AMOSTRA_HORAS * 3600 * 1000;
}

// ---------------------------------------------------------------------------
// Contratado contra provisionado (tarefa 6.6)
// ---------------------------------------------------------------------------

/**
 * O que a comparação diz de um recurso.
 *
 * `SEM_PROVISIONADO` existe porque "não informado" é o estado mais comum antes
 * da implantação, e preencher o provisionado com o contratado afirmaria que o
 * ambiente está montado conforme o contrato sem ninguém ter conferido.
 */
export const COMPARACOES = ['SEM_PROVISIONADO', 'CONFORME', 'ABAIXO', 'ACIMA'] as const;

export type Comparacao = (typeof COMPARACOES)[number];

export const ROTULO_COMPARACAO: Record<Comparacao, string> = {
  SEM_PROVISIONADO: 'Provisionado não informado',
  CONFORME: 'Conforme o contrato',
  ABAIXO: 'Abaixo do contratado',
  ACIMA: 'Acima do contratado',
};

export const DESCRICAO_COMPARACAO: Record<Comparacao, string> = {
  SEM_PROVISIONADO:
    'A quantidade que está de pé neste ambiente ainda não foi registrada. A comparação aparece quando a equipe da Flex a registrar.',
  CONFORME: 'O que está provisionado é exatamente o que está contratado.',
  ABAIXO:
    'Está provisionado menos do que o contrato prevê. É o caso que pede conferência com a equipe da Flex.',
  ACIMA:
    'Está provisionado mais do que o contrato prevê, sem custo adicional para a empresa enquanto o contrato não mudar.',
};

export function compararLimite(
  quantidadeContratada: number,
  quantidadeProvisionada: number | null,
): Comparacao {
  if (quantidadeProvisionada === null) return 'SEM_PROVISIONADO';
  if (quantidadeProvisionada === quantidadeContratada) return 'CONFORME';
  return quantidadeProvisionada < quantidadeContratada ? 'ABAIXO' : 'ACIMA';
}

/** Comparação que pede ação de alguém. Serve ao resumo e à ordem da tela. */
export function comparacaoPedeAtencao(comparacao: Comparacao): boolean {
  return comparacao === 'ABAIXO';
}

// ---------------------------------------------------------------------------
// Uso medido
// ---------------------------------------------------------------------------

export type UsoMedido = {
  /** Valor medido, já formatado com a unidade. Ex.: "3,5 GB". */
  valor: string;
  /** Percentual do limite em vigor, inteiro. `null` quando não há limite > 0. */
  percentual: number | null;
  /**
   * O consumo passou do limite em vigor? Vem da medição, não do percentual
   * arredondado: 8,04 de 8 vCPU arredonda para 100% e ainda assim excede.
   */
  excede: boolean;
  /** Qual limite serviu de base: o provisionado, ou o contratado na falta dele. */
  base: 'PROVISIONADO' | 'CONTRATADO';
  /** Hora da medição, ISO-8601, para a tela dizer de quando é o número. */
  coletadoEm: string;
};

/**
 * Quanto do limite está em uso.
 *
 * **A base é o provisionado, e o contratado é o substituto quando ninguém
 * registrou o provisionado.** O que limita uma
 * máquina é a memória que ela tem, não a que foi vendida: usar o contratado
 * como base num ambiente provisionado abaixo do contrato mostraria "60%" num
 * ambiente que está a 100% e caindo. Quando o provisionado não foi registrado,
 * o contratado é a única referência que existe — e a tela diz qual das duas
 * usou, em vez de deixar o percentual sem dono.
 */
export function calcularUso(
  amostra: { valorMilesimos: number; unidade: string; coletadoEm: string },
  limites: { quantidadeContratada: number; quantidadeProvisionada: number | null },
): UsoMedido {
  const provisionada = limites.quantidadeProvisionada;
  // Provisionado registrado como zero **é** o limite em vigor, e não falta de
  // informação: cair no contratado ali faria a tela escrever "Provisionado: 0"
  // ao lado de "50% do contratado", afirmando sobre capacidade que ninguém
  // montou. Sem base não há percentual, e a tela mostra só o valor medido.
  const usaProvisionado = provisionada !== null;
  const base = usaProvisionado ? provisionada : limites.quantidadeContratada;
  const temBase = Number.isFinite(base) && base > 0;
  const percentual = temBase ? Math.round((amostra.valorMilesimos / (base * 1000)) * 100) : null;

  return {
    valor: formatarMedida(amostra.valorMilesimos, amostra.unidade),
    percentual,
    excede: temBase && amostra.valorMilesimos > base * 1000,
    base: usaProvisionado ? 'PROVISIONADO' : 'CONTRATADO',
    coletadoEm: amostra.coletadoEm,
  };
}

/**
 * Valor medido em texto, com a unidade.
 *
 * Uma casa decimal, e só quando ela diz algo: "3,5 GB" informa, "4,0 vCPU"
 * só faz ruído. O separador é o brasileiro, como no resto da Central.
 */
export function formatarMedida(valorMilesimos: number, unidade: string): string {
  const valor = valorMilesimos / 1000;
  const casas = Number.isInteger(valor) ? 0 : 1;
  return `${valor.toLocaleString('pt-BR', {
    minimumFractionDigits: casas,
    maximumFractionDigits: casas,
  })} ${unidade}`;
}

/** Quantidade contratada ou provisionada em texto, com a unidade. */
export function formatarQuantidade(quantidade: number, unidade: string): string {
  return `${quantidade.toLocaleString('pt-BR')} ${unidade}`;
}

// ---------------------------------------------------------------------------
// O resumo de um ambiente
// ---------------------------------------------------------------------------

/**
 * O que dizer da telemetria de um ambiente, em uma frase.
 *
 * `sem_telemetria` não é erro nem pendência da empresa: é o estado normal
 * enquanto nenhum monitoramento estiver integrado, e a frase da tela o diz com
 * essas palavras. `parcial` existe porque integração por etapas é o caso real —
 * disco medido, tráfego não — e resumir isso como "com telemetria" faria a tela
 * prometer número que não existe para metade dos itens.
 */
export type ResumoDeConsumo =
  | { tipo: 'sem_recursos' }
  | { tipo: 'sem_telemetria' }
  | { tipo: 'parcial'; medidos: number; total: number }
  | { tipo: 'completo'; total: number };

export function resumoDeConsumo(itens: readonly { uso: UsoMedido | null }[]): ResumoDeConsumo {
  if (itens.length === 0) return { tipo: 'sem_recursos' };
  const medidos = itens.filter((i) => i.uso !== null).length;
  if (medidos === 0) return { tipo: 'sem_telemetria' };
  if (medidos === itens.length) return { tipo: 'completo', total: itens.length };
  return { tipo: 'parcial', medidos, total: itens.length };
}

/**
 * O que dizer da comparação de limites de um ambiente, em uma frase. Mesma
 * lógica do resumo de serviços: nomeia o que está fora, não o que está em dia.
 */
export type ResumoDeLimites =
  | { tipo: 'sem_recursos' }
  | { tipo: 'sem_provisionado' }
  | { tipo: 'conforme' }
  | { tipo: 'divergente'; abaixo: number; acima: number; semProvisionado: number };

export function resumoDeLimites(itens: readonly { comparacao: Comparacao }[]): ResumoDeLimites {
  if (itens.length === 0) return { tipo: 'sem_recursos' };
  const conta = (c: Comparacao) => itens.filter((i) => i.comparacao === c).length;
  const semProvisionado = conta('SEM_PROVISIONADO');
  if (semProvisionado === itens.length) return { tipo: 'sem_provisionado' };
  const abaixo = conta('ABAIXO');
  const acima = conta('ACIMA');
  if (abaixo === 0 && acima === 0 && semProvisionado === 0) return { tipo: 'conforme' };
  return { tipo: 'divergente', abaixo, acima, semProvisionado };
}
