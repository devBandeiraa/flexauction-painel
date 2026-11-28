/**
 * Perfis, rótulos, limites e estados da gestão de usuários da empresa
 * (seção 5.3).
 *
 * Módulo **sem nenhum import**, pelo mesmo motivo de `contatos-tipos.ts`: a
 * tela é `'use client'` e precisa dos mesmos perfis e dos mesmos nomes de campo
 * que o servidor cobra. Importá-los de `usuarios.ts` arrastaria o banco e
 * `node:crypto` para o pacote do navegador, que é o defeito D-111.
 */

/**
 * Os cinco perfis da seção 5.3, na ordem em que a tela os oferece: do mais
 * amplo ao mais restrito, com o representante legal por último porque é o
 * único definido por poderes de contrato e não por área de trabalho.
 *
 * A chave é a de `roles` em `001_base.sql`; o id do papel não aparece aqui —
 * quem traduz chave em `role_id` é o servidor, contra a tabela.
 */
export const PERFIS_DA_EMPRESA = [
  'CLIENTE_ADMIN',
  'CLIENTE_FINANCEIRO',
  'CLIENTE_TECNICO',
  'CLIENTE_CONSULTA',
  'CLIENTE_REPRESENTANTE_LEGAL',
] as const;

export type PerfilDaEmpresa = (typeof PERFIS_DA_EMPRESA)[number];

/**
 * Os perfis que a empresa **atribui** nesta tela.
 *
 * `CLIENTE_REPRESENTANTE_LEGAL` fica de fora, e isso é regra de negócio, não
 * economia de opção: esse papel carrega `contrato.aceitar`, e quem o exerce é
 * quem tem poderes no contrato social — o que a Flex confere no cadastro, e o
 * que a tarefa 4.4 trata como alteração de dado sensível, sujeita a aprovação.
 * Se a tela o oferecesse, o administrador da empresa se poria nele e passaria a
 * aceitar contrato em nome dela; o aceite da seção 5.4 ("usuário autorizado",
 * com evidência de quem aceitou) deixaria de valer. Quem já é representante
 * legal continua aparecendo na lista com o rótulo dele — só não se troca o
 * perfil de ninguém **para** ele por aqui.
 */
export const PERFIS_ATRIBUIVEIS = [
  'CLIENTE_ADMIN',
  'CLIENTE_FINANCEIRO',
  'CLIENTE_TECNICO',
  'CLIENTE_CONSULTA',
] as const;

export type PerfilAtribuivel = (typeof PERFIS_ATRIBUIVEIS)[number];

/**
 * Como cada perfil se apresenta.
 *
 * O apoio diz **o que a pessoa vai conseguir fazer**, não o nome do perfil
 * outra vez: quem convida está decidindo quanto acesso dar, e "Financeiro:
 * perfil financeiro" não ajuda a decidir nada. O texto espelha
 * `role_permissions` de `001_base.sql`; mudar um sem o outro faria a tela
 * prometer acesso que o sistema nega.
 */
export const ROTULO_PERFIL: Record<PerfilDaEmpresa, { titulo: string; apoio: string }> = {
  CLIENTE_ADMIN: {
    titulo: 'Administrador',
    apoio:
      'Vê e edita o cadastro, os documentos, o contrato e a cobrança, e administra quem tem acesso.',
  },
  CLIENTE_FINANCEIRO: {
    titulo: 'Financeiro',
    apoio: 'Faturas, meio de pagamento, documentos e chamados. Não administra usuários.',
  },
  CLIENTE_TECNICO: {
    titulo: 'Técnico',
    apoio:
      'Infraestrutura, ambientes, chamados técnicos e os acessos ao sistema de leilões. Não vê cobrança.',
  },
  CLIENTE_CONSULTA: {
    titulo: 'Consulta',
    apoio: 'Só leitura do que a empresa já tem na Central. Não altera nada.',
  },
  CLIENTE_REPRESENTANTE_LEGAL: {
    titulo: 'Representante legal',
    apoio: 'Aceita contrato e aditivo em nome da empresa, conforme os poderes cadastrados.',
  },
};

/** Limites de texto do convite. Os mesmos do cadastro, para não divergirem. */
export const LIMITE_CONVITE = {
  nome: 120,
  email: 254,
} as const;

/** Nomes dos campos dos formulários desta tela. */
export const CAMPO_USUARIO = {
  nome: 'nomeConvidado',
  email: 'emailConvidado',
  perfil: 'perfilConvidado',
  /** Id do vínculo (`memberships`), nunca id de usuário nem de empresa. */
  vinculo: 'vinculoId',
  convite: 'conviteId',
  /** Qual ação a linha pediu: `bloquear`, `reativar`, `encerrar_sessoes`. */
  acao: 'acaoDoMembro',
} as const;

/** Nomes dos campos da tela de aceite do convite. */
export const CAMPO_ACEITE = {
  token: 'token',
  nome: 'nomeDaPessoa',
  senha: 'senha',
  confirmacao: 'confirmacao',
} as const;

/**
 * Resposta do convite.
 *
 * `enviado` é separado de `substituiu` porque são duas notícias diferentes para
 * quem clicou: a primeira é "o link saiu", a segunda é "o link anterior deixou
 * de valer" — e quem convida de novo precisa saber que o e-mail antigo morreu.
 */
export type EstadoConvite = {
  enviado?: boolean;
  /** E-mail para o qual o convite saiu, para a confirmação citá-lo. */
  email?: string;
  /** `true` quando este convite substituiu um anterior ainda aberto. */
  substituiu?: boolean;
  erro?: string;
  campos?: Record<string, string>;
  valores?: Record<string, string>;
  tentativa?: number;
};

export const ESTADO_CONVITE_INICIAL: EstadoConvite = {};

/**
 * Resposta das ações sobre uma pessoa ou um convite já existente.
 *
 * Uma só forma para as cinco ações (perfil, bloqueio, reativação, sessões,
 * cancelamento de convite), porque a tela as mostra no mesmo lugar: a linha da
 * pessoa. `feito` diz que algo mudou; `semMudanca` diz que a ação passou e nada
 * estava diferente — um "pronto" genérico nos dois casos faria quem escolheu o
 * perfil que já valia achar que trocou alguma coisa.
 */
export type EstadoMembro = {
  feito?: boolean;
  semMudanca?: boolean;
  /** Nome de quem foi tocado, para a confirmação citá-lo. */
  pessoa?: string;
  /** Qual ação respondeu: decide o texto da confirmação. */
  acao?: 'perfil' | 'bloqueio' | 'reativacao' | 'sessoes' | 'convite_cancelado';
  /** Quantas sessões caíram, quando a ação foi `sessoes`. */
  sessoes?: number;
  /** Perfil que passou a valer, quando a ação foi `perfil`. */
  perfil?: string;
  erro?: string;
  tentativa?: number;
};

export const ESTADO_MEMBRO_INICIAL: EstadoMembro = {};

/** Resposta da tela de aceite do convite. */
export type EstadoAceite = {
  /** Conta criada: a tela manda entrar. */
  concluido?: boolean;
  erro?: string;
  campos?: Record<string, string>;
  /** O que falta na senha, item por item. */
  problemas?: string[];
  /** `true` quando o link em si não vale mais: a tela troca de assunto. */
  linkInvalido?: boolean;
  valores?: Record<string, string>;
  tentativa?: number;
};

export const ESTADO_ACEITE_INICIAL: EstadoAceite = {};
