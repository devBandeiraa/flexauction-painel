/**
 * Nomes dos campos e forma da resposta das duas mutações da tarefa 3.9c:
 * promover o interessado ganho a cliente e mudar o estado do cliente.
 *
 * Módulo **sem nenhum import**, pelo mesmo motivo de `estados-cpf.ts`,
 * `estados-catalogo.ts` e `estados-analise.ts`: os componentes que usam estes
 * nomes são `'use client'` e não podem puxar módulo que alcance `next/headers`,
 * o banco ou `node:crypto` — foi o defeito D-111, achado só no navegador.
 *
 * **Um mapa de campo só, e não dois.** Mudar de estado mora na ficha do cliente
 * e precisa dos próprios nomes, que estão aqui. A promoção mora na ficha do
 * interessado e é enviada pela costura que já existe lá, que grava `CAMPO.lead`
 * de `lib/crm/estados.ts` — um segundo nome para o mesmo campo seria duas
 * verdades sobre um formulário só. E ela não tem campo de organização de
 * propósito: a empresa da promoção é lida do lead, nunca do formulário (D-100).
 *
 * A **forma** da resposta é a mesma dos controles do interessado, e isso é
 * deliberado: o componente trata recusa, gravação e "nada mudou" com a mesma
 * costura que o resto do Painel já usa.
 */

/**
 * Limites de texto das duas colunas que a mudança de estado escreve.
 *
 * Nasceram em `gestao-cliente.ts`, que é quem os cobra, e vieram para cá na
 * tarefa 3.9c porque o campo da tela precisa do mesmo número — e aquele módulo
 * alcança o banco, então componente de cliente não o importa. `gestao-cliente`
 * passou a ler daqui e a reexportar: o número continua um só, e quem já
 * importava de lá não precisou mudar.
 */
export const LIMITE_MOTIVO_STATUS = 500;
export const LIMITE_NOTA_INTERNA = 2000;

/** Campos do formulário de mudança de estado do cliente. */
export const CAMPO_ESTADO_CLIENTE = {
  /** A empresa cujo estado muda. O servidor confere o alcance dela. */
  organizacao: 'organizacaoId',
  /** Estado de destino. Pode ser o atual, e aí nada é gravado. */
  destino: 'destino',
  /** Obrigatório ao suspender e ao encerrar. A empresa lê na Central. */
  motivo: 'motivo',
  /** Nota da equipe. Não sai para a Central. */
  notaInterna: 'notaInterna',
} as const;

export type EstadoMutacaoCliente = {
  /** `true` quando a mudança foi gravada. */
  salvo?: boolean;
  /**
   * `true` quando a requisição passou e nada mudou — pedir o estado que já
   * vale. Diferente de `salvo`: não houve gravação nem linha de trilha, e
   * dizer "gravado" ali manda a pessoa procurar na auditoria um evento que
   * não existe.
   */
  semMudanca?: boolean;
  /** Mensagem geral: sessão, CSRF, permissão, empresa fora de alcance. */
  erro?: string;
  /** Mensagem por campo, na chave do campo do formulário. */
  campos?: Record<string, string>;
  /**
   * Segunda frase, para quando a gravação passou e alguma consequência
   * **não** aconteceu — ou aconteceu e precisa ser dita. A promoção a usa
   * para repetir, depois do sucesso, que nenhum acesso foi liberado.
   */
  observacao?: string;
  /** Muda a cada resposta: é o que faz o leitor de tela reanunciar o aviso. */
  tentativa?: number;
};

export const ESTADO_MUTACAO_CLIENTE_INICIAL: EstadoMutacaoCliente = {};

/**
 * Campos do formulário de decisão sobre pedido de alteração cadastral
 * (tarefa 4.4). A organização vem no formulário pelo mesmo motivo da mudança
 * de estado: a equipe da Flex administra a carteira inteira, `cliente.editar`
 * é permissão de área PAINEL, e o repositório recorta por organização em toda
 * consulta.
 */
export const CAMPO_DECISAO_CADASTRAL = {
  organizacao: 'organizacaoId',
  pedido: 'pedidoId',
  /** `aprovar` ou `recusar`. Dois botões, um campo. */
  decisao: 'decisao',
  /** Obrigatório na recusa: o cliente lê este texto na Central. */
  motivo: 'motivoDecisao',
} as const;

export type EstadoDecisaoCadastral = {
  /** Rótulo do dado decidido, quando a decisão foi gravada. */
  decidido?: string;
  /** `true` quando a decisão gravada foi a aprovação. */
  aprovado?: boolean;
  /**
   * `false` quando a aprovação não mudou nada porque a ficha já estava com o
   * valor pedido. Sem isso a tela diria "atualizado, com registro na
   * auditoria" para uma aprovação que não gerou linha de trilha nenhuma.
   */
  alterou?: boolean;
  /**
   * Qual pedido esta resposta decide. A ficha desenha um cartão por pendente e
   * todos compartilham um `useFormState`: sem o id, o erro de um cartão pinta
   * o campo de todos, e o aviso de sucesso não diz de qual pedido veio.
   */
  pedido?: string;
  erro?: string;
  campos?: Record<string, string>;
  tentativa?: number;
};

export const ESTADO_DECISAO_CADASTRAL_INICIAL: EstadoDecisaoCadastral = {};
