/**
 * Vocabulário do acesso ao sistema de leilões (seção 5.7; tarefa 4.13).
 *
 * Módulo **sem nenhum import de servidor**, como `contatos-tipos.ts` e
 * `usuarios-tipos.ts`: os dois componentes desta funcionalidade são
 * `'use client'`, e arrastar `lib/db` ou `next/headers` para dentro deles pelo
 * nome de um campo é o defeito D-111.
 *
 * Aqui mora o que a tela e o servidor precisam concordar: os nomes dos campos
 * do formulário do Painel, os quatro destinos da tabela da seção 5.7, o estado
 * da liberação e os limites de tamanho.
 */

/** Estado da liberação do ambiente. O padrão do sistema é não liberar. */
export const STATUS_LIBERACAO = ['BLOQUEADO', 'LIBERADO'] as const;

export type StatusLiberacao = (typeof STATUS_LIBERACAO)[number];

export function eStatusLiberacao(valor: unknown): valor is StatusLiberacao {
  return typeof valor === 'string' && (STATUS_LIBERACAO as readonly string[]).includes(valor);
}

export const ROTULO_STATUS_LIBERACAO: Record<StatusLiberacao, string> = {
  BLOQUEADO: 'Bloqueado',
  LIBERADO: 'Liberado',
};

/**
 * Os destinos da tabela da seção 5.7, na ordem em que a Central os mostra.
 *
 * `ambiente: true` marca o que é endereço do ambiente do cliente — é o que a
 * liberação da implantação governa. Treinamento e documentação ficam no mesmo
 * portão por decisão D-B01: são material da Flex, mas aparecem na mesma tela e
 * nada na especificação pede um portão separado para eles.
 */
export const DESTINOS_DO_PRODUTO = [
  {
    chave: 'backend',
    coluna: 'url_backend',
    campo: 'urlBackend',
    titulo: 'Painel administrativo do leiloeiro',
    descricao:
      'Ambiente privado onde a sua equipe administra processos, lotes, lances, usuários e relatórios.',
    /** Sem ele a liberação não é possível: é o ambiente de trabalho. */
    essencial: true,
    ambiente: true,
  },
  {
    chave: 'site',
    coluna: 'url_site',
    campo: 'urlSite',
    titulo: 'Site público de leilões',
    descricao: 'O endereço que os seus visitantes acessam para consultar leilões e lotes.',
    essencial: true,
    ambiente: true,
  },
  {
    chave: 'homologacao',
    coluna: 'url_homologacao',
    campo: 'urlHomologacao',
    titulo: 'Homologação',
    descricao: 'Cópia de testes, para validar alterações antes de publicá-las.',
    essencial: false,
    ambiente: true,
  },
  {
    chave: 'treinamento',
    coluna: 'url_treinamento',
    campo: 'urlTreinamento',
    titulo: 'Treinamento',
    descricao: 'Vídeos e trilhas para a sua equipe aprender a operar o sistema.',
    essencial: false,
    ambiente: false,
  },
  {
    chave: 'documentacao',
    coluna: 'url_documentacao',
    campo: 'urlDocumentacao',
    titulo: 'Documentação',
    descricao: 'Manuais, tutoriais e orientações de uso.',
    essencial: false,
    ambiente: false,
  },
] as const;

export type DestinoDoProduto = (typeof DESTINOS_DO_PRODUTO)[number];
export type ChaveDestino = DestinoDoProduto['chave'];

/** Campos do formulário do Painel. O id da empresa viaja em campo próprio. */
export const CAMPO_ACESSO_PRODUTO = {
  organizacao: 'organizacaoId',
  liberacao: 'liberacaoStatus',
  urlBackend: 'urlBackend',
  urlSite: 'urlSite',
  urlHomologacao: 'urlHomologacao',
  urlTreinamento: 'urlTreinamento',
  urlDocumentacao: 'urlDocumentacao',
} as const;

/**
 * Teto de cada URL. 500 é folgado para endereço real e curto o bastante para
 * caber na tela sem virar parede de texto.
 */
export const LIMITE_URL_PRODUTO = 500;

/** Resposta da gravação, na forma que as outras telas do Painel já usam. */
export type EstadoAcessoProduto = {
  /** `true` quando a gravação passou, mesmo sem nenhum campo diferente. */
  salvo?: boolean;
  /** Rótulos dos campos que mudaram de fato. Vazio = nada mudou. */
  alterados?: string[];
  /** `true` quando esta gravação liberou o acesso; `false` quando bloqueou. */
  liberou?: boolean;
  bloqueou?: boolean;
  /** Mensagem geral da recusa: sessão, CSRF, permissão, empresa fora de alcance. */
  erro?: string;
  /** Mensagem por campo, na chave do campo do formulário. */
  campos?: Record<string, string>;
  /** Muda a cada resposta: é o que faz o leitor de tela reanunciar o aviso. */
  tentativa?: number;
};

export const ESTADO_ACESSO_PRODUTO_INICIAL: EstadoAcessoProduto = {};
