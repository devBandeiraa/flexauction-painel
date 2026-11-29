/**
 * O que cada modelo de responsabilidade financeira autoriza a tela a dizer
 * (seções 5.6 e 6.7; tarefa 6.2).
 *
 * Módulo **sem nenhum import de servidor**, como `inventario-tipos.ts` e
 * `dinheiro.ts`: o formulário do Painel é `'use client'` e a infraestrutura da
 * Central (tarefa 6.4) renderiza a mesma apresentação. Arrastar `lib/db` para
 * dentro de um componente de cliente pelo nome de um modelo é o defeito D-111.
 *
 * ---------------------------------------------------------------------------
 * A regra, em uma frase
 * ---------------------------------------------------------------------------
 * A seção 5.6 manda: quando a infraestrutura é contratada e faturada
 * diretamente pelo cliente junto ao provedor, a Central apresenta a
 * infraestrutura como gerenciada e monitorada pela Flex, **sem simular
 * cobrança da Flex**; quando a Flex contrata e fatura, os itens e valores são
 * discriminados.
 *
 * Por isso `apresentacaoFinanceira` é a única porta: ela decide o que pode
 * aparecer, e no modelo `CLIENTE_DIRETO` ela **descarta** valor que por algum
 * motivo tenha chegado até aqui. O banco já barra esse valor na origem
 * (migração `025`); esta função é a segunda tranca, do lado de quem desenha.
 */
import type { ResponsabilidadeFinanceira } from './inventario-tipos.ts';

export type { ResponsabilidadeFinanceira } from './inventario-tipos.ts';

// ---------------------------------------------------------------------------
// Item contratado
// ---------------------------------------------------------------------------

/** Um recurso contratado, do jeito que a leitura o entrega. */
export type ItemContratado = {
  id: string;
  /** Ambiente a que o recurso pertence, para a tela agrupar. */
  ambiente: string;
  rotulo: string;
  unidade: string;
  quantidadeContratada: number;
  quantidadeProvisionada: number | null;
  /** Valor mensal cobrado **pela Flex**. Nulo é "não informado", nunca zero. */
  custoMensalCentavos: number | null;
};

/** O item como a tela o mostra: sem valor nenhum no modelo do provedor. */
export type ItemApresentado = Omit<ItemContratado, 'custoMensalCentavos'> & {
  /** Nulo quando a Flex não fatura, ou quando o valor não foi informado. */
  custoMensalCentavos: number | null;
};

// ---------------------------------------------------------------------------
// Apresentação
// ---------------------------------------------------------------------------

/** O que fazer com um pedido de upgrade em cada modelo (seção 5.6). */
export type CaminhoDeUpgrade = 'SOLICITACAO_TECNICA' | 'PROPOSTA_DA_FLEX';

export type ApresentacaoFinanceira = {
  modelo: ResponsabilidadeFinanceira;
  /** A tela pode escrever valor cobrado pela Flex? */
  exibeCobrancaDaFlex: boolean;
  titulo: string;
  /** Uma frase que diz de quem é a conta. É o texto que a Central mostra. */
  explicacao: string;
  /** O que acontece quando o cliente pede mais recurso. */
  caminhoUpgrade: CaminhoDeUpgrade;
  explicacaoUpgrade: string;
  /** Os itens contratados, com valor só quando a Flex fatura. */
  itens: ItemApresentado[];
  /** Soma dos valores informados. `null` quando a Flex não fatura. */
  totalMensalCentavos: number | null;
  /** Quantos itens estão sem valor informado. Só faz sentido com a Flex faturando. */
  itensSemValor: number;
  /** Itens que existem e não couberam no teto da leitura. */
  itensOmitidos: number;
  /**
   * O total existe mas está incompleto: há item sem valor informado, ou há item
   * que a leitura não trouxe. Nos dois casos a tela diz "soma do que foi
   * informado", nunca "total".
   */
  totalParcial: boolean;
};

export const TITULO_RESPONSABILIDADE: Record<ResponsabilidadeFinanceira, string> = {
  CLIENTE_DIRETO: 'Infraestrutura gerenciada pela Flex e faturada pelo provedor',
  FATURADO_FLEX: 'Infraestrutura contratada e faturada pela Flex',
};

export const EXPLICACAO_RESPONSABILIDADE: Record<ResponsabilidadeFinanceira, string> = {
  CLIENTE_DIRETO:
    'O contrato da nuvem é da sua empresa, direto com o provedor, e a fatura chega dele. A Flex opera e monitora os ambientes; o que o provedor cobra não passa por aqui, então esta tela não mostra valor nenhum dessa conta.',
  FATURADO_FLEX:
    'A Flex contrata a infraestrutura e repassa os itens abaixo na sua fatura, cada um com o seu valor.',
};

/**
 * Rótulo curto de cada modelo no formulário, do ponto de vista de quem opera.
 *
 * Separado de `ROTULO_RESPONSABILIDADE` (que a coluna do inventário usa) porque
 * ali a frase descreve uma linha de tabela e aqui ela nomeia uma escolha: a
 * opção diz o que vai passar a valer, com sujeito e verbo.
 */
export const ROTULO_RESPONSABILIDADE_FORM: Record<ResponsabilidadeFinanceira, string> = {
  CLIENTE_DIRETO: 'A empresa contrata e paga o provedor',
  FATURADO_FLEX: 'A Flex contrata e fatura para a empresa',
};

export const EXPLICACAO_UPGRADE: Record<ResponsabilidadeFinanceira, string> = {
  CLIENTE_DIRETO:
    'Pedido de mais recurso entra como solicitação técnica: a Flex dimensiona a mudança e diz o que fazer, e a contratação é aprovada por você na conta do provedor.',
  FATURADO_FLEX:
    'Pedido de mais recurso vem com preço e eventual cobrança proporcional, e só vai para execução depois do seu aceite.',
};

const CAMINHO_UPGRADE: Record<ResponsabilidadeFinanceira, CaminhoDeUpgrade> = {
  CLIENTE_DIRETO: 'SOLICITACAO_TECNICA',
  FATURADO_FLEX: 'PROPOSTA_DA_FLEX',
};

/**
 * O que a tela pode mostrar, dado o modelo e os itens contratados.
 *
 * No modelo `CLIENTE_DIRETO` o valor de cada item sai como `null` e o total
 * também: não é formatação, é a recusa de afirmar que a Flex cobra o que a Flex
 * não cobra. No modelo `FATURADO_FLEX` o total soma **só o que foi informado** e
 * `totalParcial` avisa que falta item — somar como se o item sem preço valesse
 * zero daria um total menor que a fatura, que é o pior dos dois erros.
 */
export function apresentacaoFinanceira(
  modelo: ResponsabilidadeFinanceira,
  itens: ItemContratado[],
  /**
   * Itens que a leitura não trouxe por causa do teto. Entra no cálculo porque
   * um total somado sobre lista cortada é um número menor que a fatura, dito
   * com a palavra "total" — achado pela revisão independente da tarefa 6.2.
   */
  itensOmitidos = 0,
): ApresentacaoFinanceira {
  const base = {
    modelo,
    titulo: TITULO_RESPONSABILIDADE[modelo],
    explicacao: EXPLICACAO_RESPONSABILIDADE[modelo],
    caminhoUpgrade: CAMINHO_UPGRADE[modelo],
    explicacaoUpgrade: EXPLICACAO_UPGRADE[modelo],
  };

  if (modelo === 'CLIENTE_DIRETO') {
    return {
      ...base,
      exibeCobrancaDaFlex: false,
      itens: itens.map((item) => ({ ...item, custoMensalCentavos: null })),
      totalMensalCentavos: null,
      itensSemValor: 0,
      itensOmitidos,
      totalParcial: false,
    };
  }

  const comValor = itens.filter((item) => item.custoMensalCentavos !== null);
  const total = comValor.reduce((soma, item) => soma + (item.custoMensalCentavos ?? 0), 0);
  const semValor = itens.length - comValor.length;

  return {
    ...base,
    exibeCobrancaDaFlex: true,
    itens: itens.map((item) => ({ ...item })),
    // Nenhum item com valor informado não é "R$ 0,00": é ausência de valor.
    // Mostrar zero afirmaria que a Flex não cobra pela infraestrutura, a mesma
    // mentira que a lista vazia já evita — achado no portão da fase 6.
    totalMensalCentavos: comValor.length === 0 ? null : total,
    itensSemValor: semValor,
    itensOmitidos,
    totalParcial: semValor > 0 || itensOmitidos > 0,
  };
}

// ---------------------------------------------------------------------------
// A guarda de cobrança
// ---------------------------------------------------------------------------

/** Tentativa de cobrar pela Flex uma infraestrutura que não é faturada por ela. */
export class CobrancaDaFlexIndevidaError extends Error {
  /** Propriedade declarada no corpo: o executor de testes roda TypeScript em
   *  modo "strip-only", onde propriedade de parâmetro não existe. */
  readonly modelo: ResponsabilidadeFinanceira;

  constructor(modelo: ResponsabilidadeFinanceira) {
    super(
      'Esta infraestrutura é paga diretamente pelo cliente ao provedor: não há cobrança da Flex a calcular.',
    );
    this.name = 'CobrancaDaFlexIndevidaError';
    this.modelo = modelo;
  }
}

/**
 * Porta que todo cálculo de cobrança de infraestrutura atravessa.
 *
 * A simulação de preço de upgrade (tarefa 6.7) e a cobrança proporcional
 * (6.8) chamam esta função antes de somar o primeiro centavo. Ela existe para
 * que a proibição da seção 5.6 falhe alto no servidor, e não em silêncio na
 * tela.
 */
export function exigirCobrancaPelaFlex(modelo: ResponsabilidadeFinanceira): void {
  if (modelo !== 'FATURADO_FLEX') throw new CobrancaDaFlexIndevidaError(modelo);
}

// ---------------------------------------------------------------------------
// O formulário do Painel
// ---------------------------------------------------------------------------

export const CAMPO_RESPONSABILIDADE = {
  empresa: 'empresa',
  modelo: 'modelo',
  /** Prefixo do campo de valor de cada recurso: `custo_<id do recurso>`. */
  prefixoCusto: 'custo_',
  /** Confirmação de que os valores da Flex serão apagados. */
  confirmarLimpeza: 'confirmar_limpeza',
  /** O mesmo nome que `lib/seguranca/csrf-comum.ts` lê (`CAMPO_CSRF`). Escrever
   *  outro nome aqui faria o porteiro recusar toda gravação da tela. */
  csrf: '_csrf',
} as const;

export function campoDeCusto(recursoId: string): string {
  return `${CAMPO_RESPONSABILIDADE.prefixoCusto}${recursoId}`;
}

export type ErrosResponsabilidade = Record<string, string>;

export type EstadoResponsabilidade = {
  erro?: string;
  campos?: ErrosResponsabilidade;
  gravado?: {
    organizacao: string;
    modelo: ResponsabilidadeFinanceira;
    /** Campos alterados, pelo nome que a trilha usa. */
    alterados: string[];
    /** Quantos valores da Flex foram apagados pela troca de modelo. */
    valoresApagados: number;
  };
  /** Muda a cada envio, para o efeito da tela disparar de novo. */
  tentativa?: number;
};

export const ESTADO_RESPONSABILIDADE_INICIAL: EstadoResponsabilidade = {};
