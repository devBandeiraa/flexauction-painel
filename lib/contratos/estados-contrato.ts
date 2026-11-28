/**
 * Nomes dos campos e forma da resposta das três mutações da tela do contrato
 * (tarefa 3.14c).
 *
 * Módulo **sem nenhum import**, pelo mesmo motivo de `estados-proposta.ts`: os
 * componentes que usam estes nomes são `'use client'` e não podem puxar módulo
 * que alcance `next/headers`, o banco ou `node:crypto` (defeito D-111).
 *
 * ---------------------------------------------------------------------------
 * Nenhum formulário carrega organização, e nenhum carrega condição
 * ---------------------------------------------------------------------------
 * A conversão manda só a proposta; o envio e o aceite mandam só o contrato. A
 * empresa dona sai do alvo no servidor (D-100), e **nenhuma condição comercial
 * tem campo em lugar nenhum desta tela** — prazo, pagamento, reajuste e escopo
 * são herdados da versão de proposta aceita, coluna por coluna, por
 * `COLUNAS_HERDADAS`. É a definição de "sem redigitação" da seção 6.4 vista do
 * lado da tela: o campo não existe, então não há onde redigitar.
 */

/** Formulário de converter, que mora na coluna de ações da tela da proposta. */
export const CAMPO_CONVERSAO = {
  /** A proposta aceita. A empresa e as condições saem dela, no servidor. */
  proposta: 'propostaId',
  /**
   * Quem conduz o contrato. Vazio herda o responsável da proposta. Único campo
   * de entrada da conversão, e não é condição comercial: é quem atende o
   * telefone.
   */
  responsavel: 'responsavelContrato',
} as const;

/** Formulário do envio: congelar a versão, gravar o documento e apresentar. */
export const CAMPO_CONTRATO = {
  contrato: 'contratoId',
} as const;

/**
 * Formulário da versão nova — aditivo ou renovação (tarefa 4.11).
 *
 * Nenhuma condição aqui também: o que a versão nova vai dizer está na proposta
 * aceita que o campo `proposta` aponta, e é de lá que as dez colunas são
 * herdadas. O que a tela pede é o que **não** está na proposta: que tipo de
 * versão é, o que ela muda em relação à anterior, e se a empresa precisa aceitar
 * de novo.
 */
export const CAMPO_ADITIVO = {
  contrato: 'contratoId',
  /** `ADITIVO` ou `RENOVACAO`. */
  tipo: 'tipoVersao',
  /** A proposta aceita que negociou a alteração. */
  proposta: 'propostaOrigemId',
  /** O que esta versão muda. Obrigatório. */
  resumo: 'alteracaoResumo',
  /** Caixa marcada = exige aceite novo. Ausente = dispensa (e a tela avisa). */
  exigeAceite: 'exigeAceite',
} as const;

/** Formulário do aceite transcrito pelo Painel. */
export const CAMPO_ACEITE = {
  contrato: 'contratoId',
  /** Quem da empresa aceitou. Precisa de `contrato.aceitar` — o legal. */
  aceitante: 'aceitanteUserId',
  /** O que foi confirmado. Vazio vale a declaração padrão do módulo. */
  declaracao: 'declaracao',
  /** `AAAA-MM-DD`. Vazio é hoje; existe para o aceite recebido em papel. */
  vigenciaInicio: 'vigenciaInicioEm',
} as const;

/**
 * Resposta das mutações desta tela. Mesma forma de `EstadoProposta`, e isso é
 * deliberado: os componentes tratam recusa, gravação e "nada mudou" com a
 * costura que o resto do Painel já usa.
 */
export type EstadoContrato = {
  /** `true` quando a gravação aconteceu. */
  salvo?: boolean;
  /** Mensagem geral: sessão, CSRF, permissão, alvo fora de alcance. */
  erro?: string;
  /** Mensagem por campo, na chave do campo do formulário. */
  campos?: Record<string, string>;
  /** Segunda frase, para a consequência que precisa ser dita depois do êxito. */
  observacao?: string;
  /**
   * O contrato alcançado pela ação.
   *
   * Na conversão é o que nasceu — e também o que **já existia**, quando a
   * recusa é `contrato_existente`: a tela leva até ele em vez de deixar a
   * pessoa procurar o contrato que o colega criou antes dela.
   */
  contratoId?: string;
  /** Muda a cada resposta: é o que faz o leitor de tela reanunciar o aviso. */
  tentativa?: number;
};

export const ESTADO_CONTRATO_INICIAL: EstadoContrato = {};
