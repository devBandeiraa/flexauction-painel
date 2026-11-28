/**
 * Papéis, rótulos e limites dos contatos da empresa (seção 5.2).
 *
 * Módulo **sem nenhum import**, pelo mesmo motivo de `estados.ts` e de
 * `lib/cadastro/limites.ts`: o formulário é `'use client'` e precisa dos mesmos
 * papéis e dos mesmos números que o servidor cobra. Importá-los de
 * `contatos.ts` arrastaria o banco e `node:crypto` para o pacote do navegador,
 * que é o defeito D-111.
 */

/** Os três papéis que a empresa mantém sozinha (seção 5.2, terceiro item). */
export const TIPOS_CONTATO_CENTRAL = ['ADMINISTRATIVO', 'FINANCEIRO', 'TECNICO'] as const;
export type TipoContatoCentral = (typeof TIPOS_CONTATO_CENTRAL)[number];

/**
 * Como cada papel se apresenta na tela.
 *
 * O apoio diz **para que serve** o contato, não o que é óbvio pelo título:
 * quem preenche precisa saber qual mensagem vai chegar a essa pessoa.
 */
export const ROTULO_CONTATO_CENTRAL: Record<
  TipoContatoCentral,
  { titulo: string; apoio: string }
> = {
  ADMINISTRATIVO: {
    titulo: 'Administrativo',
    apoio: 'Quem responde pelo dia a dia da conta: cadastro, contrato e documentos.',
  },
  FINANCEIRO: {
    titulo: 'Financeiro',
    apoio: 'Quem recebe fatura, comprovante e aviso de cobrança.',
  },
  TECNICO: {
    titulo: 'Técnico ou operacional',
    apoio: 'Quem acompanha implantação, ambientes e chamados técnicos.',
  },
};

/** Limites de texto de cada campo do contato. */
export const LIMITE_CONTATO = {
  nome: 120,
  email: 254,
  cargo: 80,
  observacao: 600,
} as const;

/** Nomes dos campos do formulário. O servidor confere o tipo contra a lista. */
export const CAMPO_CONTATO = {
  tipo: 'tipoContato',
  nome: 'nomeContato',
  email: 'emailContato',
  telefone: 'telefoneContato',
  cargo: 'cargoContato',
  observacao: 'observacaoContato',
} as const;

/**
 * Resposta da gravação e da remoção de um contato.
 *
 * `removido` é separado de `salvo` de propósito: as duas ações moram no mesmo
 * bloco, e um "pronto" genérico depois de esvaziar faria a pessoa achar que
 * gravou alguém.
 */
export type EstadoContato = {
  /** Papel tocado, quando a resposta foi boa. */
  papel?: string;
  /** `true` quando o papel estava vazio e passou a ter alguém. */
  criado?: boolean;
  /** `true` quando o papel foi esvaziado. */
  removido?: boolean;
  /** Rótulo de cada campo que mudou de fato. Vazio = nada mudou. */
  alterados?: string[];
  /** `true` quando a gravação passou, mesmo sem nenhum campo diferente. */
  salvo?: boolean;
  /** Mensagem geral da recusa. */
  erro?: string;
  /** Mensagem por campo. */
  campos?: Record<string, string>;
  /** O que foi digitado, devolvido para a pessoa não redigitar. */
  valores?: Record<string, string>;
  /** Muda a cada resposta: é o que faz o leitor de tela reanunciar o aviso. */
  tentativa?: number;
};

export const ESTADO_CONTATO_INICIAL: EstadoContato = {};
