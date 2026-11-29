/**
 * Vocabulário do financeiro interno que `financeiro.ts` não tem (seções 5.5,
 * 6.5 e 15; tarefa 5.14).
 *
 * Arquivo novo em vez de linhas novas em `lib/dominio/financeiro.ts`: naquele
 * mora o vocabulário compartilhado entre a Central e o Painel, e a divisão da
 * frente B o declara leitura compartilhada. Aqui fica o que é só do Painel.
 *
 * Módulo **sem nenhum import de servidor**, pelo mesmo motivo de
 * `conciliacao-tipos.ts`: o formulário da política é `'use client'`, e arrastar
 * `lib/db` para dentro dele pelo nome de um campo é o defeito D-111.
 */

// ---------------------------------------------------------------------------
// A ação que a inadimplência pede
// ---------------------------------------------------------------------------

/**
 * O que a política manda fazer com uma fatura vencida. Lista fechada e em
 * ordem crescente de severidade — `acaoDevida` devolve exatamente um destes.
 *
 * `NENHUMA` é o valor que aparece quando não há política definida, e é por isso
 * que ele é o primeiro: o padrão do sistema é não agir (seções 2 e 14).
 */
export const ACOES_INADIMPLENCIA = ['NENHUMA', 'AVISAR', 'SUSPENDER', 'CANCELAR'] as const;

export type AcaoInadimplencia = (typeof ACOES_INADIMPLENCIA)[number];

export function eAcaoInadimplencia(valor: unknown): valor is AcaoInadimplencia {
  return typeof valor === 'string' && (ACOES_INADIMPLENCIA as readonly string[]).includes(valor);
}

export const ROTULO_ACAO_INADIMPLENCIA: Record<AcaoInadimplencia, string> = {
  NENHUMA: 'Nada a fazer',
  AVISAR: 'Avisar a empresa',
  SUSPENDER: 'Suspender o acesso',
  CANCELAR: 'Cancelar o contrato',
};

// ---------------------------------------------------------------------------
// Reativação
// ---------------------------------------------------------------------------

/** O que acontece quando a empresa quita o atraso. */
export const MODOS_REATIVACAO = ['AUTOMATICA', 'MANUAL'] as const;

export type ModoReativacao = (typeof MODOS_REATIVACAO)[number];

export function eModoReativacao(valor: unknown): valor is ModoReativacao {
  return typeof valor === 'string' && (MODOS_REATIVACAO as readonly string[]).includes(valor);
}

export const ROTULO_REATIVACAO: Record<ModoReativacao, string> = {
  AUTOMATICA: 'Volta sozinha ao quitar',
  MANUAL: 'Espera liberação da Flex',
};

export const EXPLICACAO_REATIVACAO: Record<ModoReativacao, string> = {
  AUTOMATICA:
    'Assim que a última fatura em atraso é quitada, o acesso é devolvido sem ninguém da Flex ' +
    'precisar agir.',
  MANUAL:
    'Quitar não devolve o acesso por si: alguém da Flex confere e libera. Use quando a volta ' +
    'depender de conferência de contrato ou de infraestrutura.',
};

// ---------------------------------------------------------------------------
// De onde vem a política que está valendo
// ---------------------------------------------------------------------------

/**
 * Origem da política vigente para uma empresa.
 *
 *  * `ORGANIZACAO` — a empresa tem a sua, e é ela que vale;
 *  * `PADRAO_FLEX` — a empresa não tem, e o padrão da Flex está definido;
 *  * `NENHUMA` — nem uma nem outro. Nada acontece, e a tela diz isso.
 */
export const ORIGENS_POLITICA = ['ORGANIZACAO', 'PADRAO_FLEX', 'NENHUMA'] as const;

export type OrigemPolitica = (typeof ORIGENS_POLITICA)[number];

export const ROTULO_ORIGEM_POLITICA: Record<OrigemPolitica, string> = {
  ORGANIZACAO: 'Política própria desta empresa',
  PADRAO_FLEX: 'Padrão da Flex',
  NENHUMA: 'Política não definida',
};

/** O alvo da linha padrão, espelhado de `101_politica_inadimplencia.sql`. */
export const ALVO_PADRAO_FLEX = 'PADRAO_FLEX';

// ---------------------------------------------------------------------------
// A política como dado
// ---------------------------------------------------------------------------

/**
 * A política como ela sai do banco. Os três campos de regra são anuláveis
 * porque **nenhum número foi decidido por esta implementação**: eles nascem
 * nulos e só uma pessoa os preenche (seção 15).
 */
export type Politica = {
  /** Id da organização, ou `null` no padrão da Flex. */
  organizationId: string | null;
  diasTolerancia: number | null;
  diasAteCancelamento: number | null;
  reativacao: ModoReativacao | null;
  /** Quem respondeu pela política. Sem autor, ela não vale. */
  definidaPorUserId: string | null;
  definidaPorNome: string | null;
  definidaEm: string | null;
};

/**
 * Política completa: a única forma que `acaoDevida` aceita como régua. O tipo
 * existe para que "tem valor" seja garantido pelo compilador, e não por um `!`
 * espalhado por cada leitura.
 */
export type PoliticaDefinida = Politica & {
  diasTolerancia: number;
  diasAteCancelamento: number;
  reativacao: ModoReativacao;
  definidaPorUserId: string;
  definidaEm: string;
};

/**
 * A política está em vigor? Único lugar do código que responde isso.
 *
 * Exige os três campos de regra **e** o autor: política sem autor é política
 * que ninguém assumiu, e a seção 15 manda que a decisão seja humana. Enquanto
 * esta função devolver `false`, `acaoDevida` devolve `NENHUMA` e nada é
 * suspenso nem cancelado.
 */
export function politicaEstaDefinida(
  politica: Politica | null | undefined,
): politica is PoliticaDefinida {
  if (!politica) return false;
  return (
    politica.diasTolerancia !== null &&
    politica.diasAteCancelamento !== null &&
    politica.reativacao !== null &&
    politica.definidaPorUserId !== null &&
    politica.definidaEm !== null
  );
}

// ---------------------------------------------------------------------------
// Limites de digitação
// ---------------------------------------------------------------------------

/**
 * Tetos dos dois campos de dias, espelhados dos `CHECK` de
 * `101_politica_inadimplencia.sql`.
 *
 * Não são a política: são guarda contra zero digitado a mais. Um ano de
 * tolerância e três anos até o cancelamento já são absurdos operacionais — o
 * número que a Flex vai escolher mora muito abaixo disso, e quem escolhe é uma
 * pessoa.
 */
export const MAXIMO_DIAS_TOLERANCIA = 365;
export const MAXIMO_DIAS_ATE_CANCELAMENTO = 1095;

/** Nomes dos campos do formulário, em um lugar só. */
export const CAMPO_POLITICA = {
  alvo: 'alvo',
  diasTolerancia: 'dias_tolerancia',
  diasAteCancelamento: 'dias_ate_cancelamento',
  reativacao: 'reativacao',
  /**
   * Botao de desligar. Existe porque radio marcado nao se desmarca: sem ele,
   * depois da primeira gravacao o estado 'tres campos vazios' deixava de ser
   * alcancavel pela tela, e a promessa de desligar a politica era falsa
   * (achado da revisao da 5.14).
   */
  desligar: 'desligar',
} as const;

// ---------------------------------------------------------------------------
// A função pura: dada uma fatura vencida e a política, o que é devido
// ---------------------------------------------------------------------------

/**
 * O que `acaoDevida` precisa saber de uma fatura. Nada além disto: a função é
 * pura e não abre banco.
 *
 * `quitada` e `encerrada` entram prontas porque quem as calcula é
 * `situacaoDaFatura` (`contas-a-receber.ts`), e duplicar aquela regra aqui
 * seria regra de dinheiro escrita duas vezes.
 */
export type FaturaParaPolitica = {
  /** Vencimento em `AAAA-MM-DD`. */
  vencimentoEm: string;
  /** Já entrou o valor inteiro. */
  quitada: boolean;
  /** Cancelada ou estornada: não é mais cobrança. */
  encerrada: boolean;
};

export type AcaoDevida = {
  acao: AcaoInadimplencia;
  /** Dias corridos de atraso. Zero ou negativo quando ainda não venceu. */
  diasDeAtraso: number;
  /** Por que esta ação, em uma frase, para a tela e para a trilha. */
  motivo: string;
};

/** Dias corridos entre duas datas `AAAA-MM-DD`. Negativo quando `fim` é antes. */
export function diasEntre(inicio: string, fim: string): number {
  const a = Date.parse(`${inicio}T00:00:00.000Z`);
  const b = Date.parse(`${fim}T00:00:00.000Z`);
  if (Number.isNaN(a) || Number.isNaN(b)) return 0;
  return Math.round((b - a) / 86_400_000);
}

/**
 * A ação devida para uma fatura, segundo a política.
 *
 * **Esta função não suspende nada.** Ela responde o que a política manda, e a
 * transição de `organizations.status` e da assinatura continua passando pelo
 * caminho que já existe e é auditado (`lib/clientes/estado-cliente.ts`). Quem
 * decide agir é uma pessoa, lendo o que isto devolve.
 *
 * A ordem das perguntas é a regra, e ela é esta:
 *
 *  1. política não definida → `NENHUMA`. É o portão de tudo: enquanto a
 *     decisão da seção 15 não tiver dono, o sistema não age;
 *  2. fatura encerrada (cancelada ou estornada) → `NENHUMA`. Não é cobrança;
 *  3. fatura quitada → `NENHUMA`. Não há atraso a punir;
 *  4. ainda não venceu (atraso ≤ 0) → `NENHUMA`;
 *  5. atraso ≥ `diasAteCancelamento` → `CANCELAR`. Vem **antes** da suspensão
 *     de propósito: com as duas réguas no mesmo número, o cancelamento é o que
 *     a política quis dizer, e a faixa de suspensão fica vazia;
 *  6. atraso > `diasTolerancia` → `SUSPENDER`;
 *  7. o resto (venceu, dentro da tolerância) → `AVISAR`.
 */
export function acaoDevida(
  fatura: FaturaParaPolitica,
  politica: Politica | null | undefined,
  hoje: string,
): AcaoDevida {
  const diasDeAtraso = diasEntre(fatura.vencimentoEm, hoje);

  if (!politicaEstaDefinida(politica)) {
    return {
      acao: 'NENHUMA',
      diasDeAtraso,
      motivo:
        'Nenhuma política de inadimplência definida: a plataforma não suspende nem cancela ' +
        'enquanto a tolerância, o prazo de cancelamento e a forma de reativação não forem ' +
        'gravados por uma pessoa.',
    };
  }

  if (fatura.encerrada) {
    return {
      acao: 'NENHUMA',
      diasDeAtraso,
      motivo: 'A fatura foi cancelada ou estornada: ela não é mais cobrança em aberto.',
    };
  }

  if (fatura.quitada) {
    return {
      acao: 'NENHUMA',
      diasDeAtraso,
      motivo: 'A fatura foi quitada: não há atraso em aberto nela.',
    };
  }

  if (diasDeAtraso <= 0) {
    return {
      acao: 'NENHUMA',
      diasDeAtraso,
      motivo:
        diasDeAtraso === 0
          ? 'A fatura vence hoje: o atraso começa a contar amanhã.'
          : `A fatura só vence em ${-diasDeAtraso} dia(s).`,
    };
  }

  if (diasDeAtraso >= politica.diasAteCancelamento) {
    return {
      acao: 'CANCELAR',
      diasDeAtraso,
      motivo:
        `${diasDeAtraso} dia(s) de atraso, e a política manda cancelar a partir de ` +
        `${politica.diasAteCancelamento}.`,
    };
  }

  if (diasDeAtraso > politica.diasTolerancia) {
    return {
      acao: 'SUSPENDER',
      diasDeAtraso,
      motivo:
        `${diasDeAtraso} dia(s) de atraso, acima da tolerância de ` +
        `${politica.diasTolerancia} dia(s).`,
    };
  }

  return {
    acao: 'AVISAR',
    diasDeAtraso,
    motivo:
      `${diasDeAtraso} dia(s) de atraso, dentro da tolerância de ` +
      `${politica.diasTolerancia} dia(s): cabe avisar, não suspender.`,
  };
}

/**
 * O que acontece quando a empresa quita o atraso, segundo a política.
 *
 * Sem política definida devolve `null`: "não sei" é resposta honesta, e
 * presumir volta automática seria devolver acesso por omissão — o contrário do
 * padrão da seção 2.
 */
export function reativacaoDevida(politica: Politica | null | undefined): ModoReativacao | null {
  return politicaEstaDefinida(politica) ? politica.reativacao : null;
}

// ---------------------------------------------------------------------------
// Estado do formulário
// ---------------------------------------------------------------------------

/**
 * O que a tela desenha depois de enviar o formulário.
 *
 * Mora aqui, e não na borda de servidor, por causa do defeito D-111: o
 * formulário é `'use client'`, e importar o tipo de `fluxo-politica.ts`
 * arrastava `next/headers` e `lib/db` para o pacote do cliente — o build
 * recusa, e com razão.
 */
export type EstadoPolitica = {
  erro?: string;
  campos?: Record<string, string>;
  /** O que a tela confirma depois de gravar. */
  gravado?: {
    /** `null` quando o alvo é o padrão da Flex. */
    organizacao: string | null;
    alterados: string[];
    definida: boolean;
    limpada: boolean;
  };
  tentativa: number;
};

export const ESTADO_POLITICA_INICIAL: EstadoPolitica = { tentativa: 0 };

// ---------------------------------------------------------------------------
// A régua, em faixas de dias
// ---------------------------------------------------------------------------

/** Faixa de dias de atraso e o que a política manda fazer nela. */
export type Faixa = { acao: AcaoInadimplencia; dias: string; frase: string };

/**
 * A régua da política, traduzida em dias.
 *
 * É a única forma de conferir uma política sem fazer a conta de cabeça: os
 * números gravados dizem "5" e "30", e o que a equipe precisa ler é "do dia 1
 * ao 5, avisa; do 6 ao 29, suspende; do 30 em diante, cancela". A ordem das
 * faixas é a mesma de `acaoDevida`, inclusive quando uma delas não existe.
 */
export function faixasDaPolitica(politica: PoliticaDefinida): Faixa[] {
  const { diasTolerancia: tolerancia, diasAteCancelamento: cancelamento } = politica;
  const faixas: Faixa[] = [];

  const intervalo = (de: number, ate: number) =>
    de === ate ? `Dia ${de}` : `Dias ${de} a ${ate}`;

  // Avisar: do primeiro dia de atraso até o fim da tolerância. Só existe com
  // tolerância maior que zero.
  if (tolerancia >= 1 && cancelamento >= 1) {
    const fim = Math.min(tolerancia, cancelamento - 1);
    if (fim >= 1) {
      faixas.push({
        acao: 'AVISAR',
        dias: intervalo(1, fim),
        frase: 'A fatura está vencida e dentro da tolerância: cabe cobrar, não cortar.',
      });
    }
  }

  // Suspender: depois da tolerância e antes do cancelamento. Faixa vazia
  // quando os dois números são iguais — e aí ela não aparece, em vez de
  // aparecer dizendo "dias 6 a 5".
  if (cancelamento - 1 >= tolerancia + 1) {
    faixas.push({
      acao: 'SUSPENDER',
      dias: intervalo(tolerancia + 1, cancelamento - 1),
      frase:
        'A suspensão passa a ser devida. Quem suspende é uma pessoa, na ficha do cliente: esta ' +
        'tela não corta acesso de ninguém.',
    });
  }

  faixas.push({
    acao: 'CANCELAR',
    // Com cancelamento zero a régua começa no primeiro dia de atraso, e não no
    // dia do vencimento: `acaoDevida` não age no dia zero.
    dias: `Dia ${Math.max(cancelamento, 1)} em diante`,
    frase: 'O cancelamento do contrato passa a ser devido, também por decisão de uma pessoa.',
  });

  return faixas;
}

// ---------------------------------------------------------------------------
// A entrada do formulário
// ---------------------------------------------------------------------------

/**
 * O que o formulário manda. Texto cru: vazio nos três campos significa
 * desligar, e quem converte para número é `validarPolitica`.
 */
export type EntradaPolitica = {
  /** Id da organização, ou `null` para o padrão da Flex. */
  organizacao: string | null;
  diasTolerancia: string;
  diasAteCancelamento: string;
  reativacao: string;
};

/**
 * Traduz o `FormData` do formulário.
 *
 * Mora no domínio, e não na borda de servidor, por dois motivos: ela é pura, e
 * o teste que prova o botão de desligar não consegue importar a borda, que
 * arrasta `next/headers`.
 *
 * O alvo vem como texto: `PADRAO_FLEX` (ou vazio) é o padrão da Flex, e
 * qualquer outro valor é id de empresa — que o serviço resolve por
 * `escopoDeDados` e confere ser cliente. O formulário escolher a empresa é
 * próprio desta tela: quem a abre é a Flex, cuja sessão não tem organização.
 */
export function entradaDaPolitica(dados: FormData): EntradaPolitica {
  const texto = (nome: string): string => {
    const valor = dados.get(nome);
    return typeof valor === 'string' ? valor : '';
  };

  const alvo = texto(CAMPO_POLITICA.alvo).trim();
  const organizacao = alvo === '' || alvo === ALVO_PADRAO_FLEX ? null : alvo;

  // Desligar é um botão, não a ausência de preenchimento: `<input type=radio>`
  // marcado não se desmarca por teclado nem por mouse, então "apague os três
  // campos" nunca foi um caminho que a pessoa pudesse percorrer depois da
  // primeira gravação (achado da revisão da 5.14). O botão manda os três campos
  // vazios, que é o que o serviço entende como desligamento.
  if (dados.get(CAMPO_POLITICA.desligar) !== null) {
    return { organizacao, diasTolerancia: '', diasAteCancelamento: '', reativacao: '' };
  }

  return {
    organizacao,
    diasTolerancia: texto(CAMPO_POLITICA.diasTolerancia),
    diasAteCancelamento: texto(CAMPO_POLITICA.diasAteCancelamento),
    reativacao: texto(CAMPO_POLITICA.reativacao),
  };
}
