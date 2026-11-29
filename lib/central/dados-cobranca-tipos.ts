/**
 * Campos, limites e estado do formulário de dados de cobrança (seção 5.5,
 * último marcador; tarefa 5.9).
 *
 * Módulo **sem nenhum import**, pelo mesmo motivo de `contatos-tipos.ts` e de
 * `estados.ts`: o formulário é `'use client'` e precisa dos mesmos nomes de
 * campo e dos mesmos limites que o servidor cobra. Importá-los de
 * `dados-cobranca.ts` arrastaria o banco e `node:crypto` para o pacote do
 * navegador, que é o defeito D-111.
 */

/** Nomes dos campos do formulário. O servidor lê por estes nomes. */
export const CAMPO_COBRANCA = {
  email: 'emailCobranca',
  telefone: 'telefoneCobranca',
  cep: 'cepCobranca',
  logradouro: 'logradouroCobranca',
  numero: 'numeroCobranca',
  complemento: 'complementoCobranca',
  bairro: 'bairroCobranca',
  cidade: 'cidadeCobranca',
  uf: 'ufCobranca',
  razaoSocial: 'razaoSocialFaturamento',
  cnpj: 'cnpjFaturamento',
  observacao: 'observacaoNota',
  contato: 'contatoFinanceiroId',
} as const;

export type CampoDaCobranca = keyof typeof CAMPO_COBRANCA;

/**
 * Limites de texto de cada campo, iguais aos `CHECK` da migração 102.
 *
 * Divergir faria o banco recusar o que a tela deixou digitar — e a recusa
 * chegaria como erro de servidor, não como aviso no campo.
 */
export const LIMITE_COBRANCA = {
  email: 254,
  logradouro: 180,
  numero: 20,
  complemento: 80,
  bairro: 80,
  cidade: 80,
  razaoSocial: 200,
  observacao: 600,
} as const;

/** Rótulo de cada campo. É o que a trilha mostra e o que o formulário escreve. */
export const ROTULO_COBRANCA: Record<CampoDaCobranca, string> = {
  email: 'E-mail de cobrança',
  telefone: 'Telefone de cobrança',
  cep: 'CEP',
  logradouro: 'Logradouro',
  numero: 'Número',
  complemento: 'Complemento',
  bairro: 'Bairro',
  cidade: 'Cidade',
  uf: 'UF',
  razaoSocial: 'Razão social de faturamento',
  cnpj: 'CNPJ de faturamento',
  observacao: 'Observação para a nota',
  contato: 'Contato financeiro responsável',
};

/**
 * Resposta da gravação, desenhada pela tela.
 *
 * `alterados` em vez de um "pronto" genérico: gravação que não mudou nada tem
 * de dizer isso, senão a pessoa sai achando que trocou um dado que continua
 * igual — e o histórico logo abaixo não teria linha nenhuma para mostrar.
 */
export type EstadoCobranca = {
  /** `true` quando a gravação passou, mesmo sem nenhum campo diferente. */
  salvo?: boolean;
  /** Rótulo de cada campo que mudou de fato. Vazio = nada mudou. */
  alterados?: string[];
  /** Mensagem geral da recusa. */
  erro?: string;
  /** Mensagem por campo, pelo nome do campo do formulário. */
  campos?: Record<string, string>;
  /** O que foi digitado, devolvido para a pessoa não redigitar. */
  valores?: Record<string, string>;
  /** Muda a cada resposta: é o que faz o leitor de tela reanunciar o aviso. */
  tentativa?: number;
};

export const ESTADO_COBRANCA_INICIAL: EstadoCobranca = {};
