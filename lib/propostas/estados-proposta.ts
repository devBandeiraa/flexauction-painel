/**
 * Nomes dos campos e forma da resposta das cinco mutações da tela do
 * construtor de proposta (tarefa 3.11b).
 *
 * Módulo **sem nenhum import**, pelo mesmo motivo de `estados-cliente.ts`: os
 * componentes que usam estes nomes são `'use client'` e não podem puxar módulo
 * que alcance `next/headers`, o banco ou `node:crypto` — foi o defeito D-111,
 * achado só no navegador.
 *
 * ---------------------------------------------------------------------------
 * Nenhum formulário carrega organização
 * ---------------------------------------------------------------------------
 * As quatro mutações da tela mandam `propostaId`; a criação manda `leadId`. A
 * organização dona sai do alvo no servidor, nunca do formulário (D-100) — é o
 * mesmo caminho que a promoção a cliente usa, e o que impede trocar um campo
 * escondido no navegador para escrever na empresa de outro.
 *
 * Isto difere da mudança de estado do cliente, que manda `organizacaoId`
 * porque lá o alvo **é** a organização. Aqui o alvo é a proposta, e a proposta
 * sabe de que empresa é.
 */

/** Formulário de identidade: título e responsável da proposta. */
export const CAMPO_PROPOSTA = {
  /** A proposta editada. O servidor resolve a empresa a partir dela. */
  proposta: 'propostaId',
  titulo: 'titulo',
  /** Vazio devolve a proposta para "sem responsável". */
  responsavel: 'responsavel',
} as const;

/** Formulário das sete condições comerciais da seção 6.4. */
export const CAMPO_CONDICOES = {
  proposta: 'propostaId',
  prazoMeses: 'prazoMeses',
  fidelidadeMeses: 'fidelidadeMeses',
  periodicidade: 'periodicidade',
  diaVencimento: 'diaVencimento',
  condicoesPagamento: 'condicoesPagamento',
  indiceReajuste: 'indiceReajuste',
  reajustePeriodicidadeMeses: 'reajustePeriodicidadeMeses',
  reajusteObservacao: 'reajusteObservacao',
  escopo: 'escopo',
  observacoes: 'observacoes',
  validaAte: 'validaAte',
  notaInterna: 'notaInterna',
} as const;

/**
 * Formulário de um item de preço, tanto o novo quanto o editado.
 *
 * Um mapa só para as duas operações porque é um formulário só: quem edita
 * preenche os mesmos campos de quem acrescenta, e a presença de `item`
 * distingue as duas no servidor. Dois mapas seriam duas verdades sobre o mesmo
 * conjunto de nomes.
 *
 * `valorUnitario` é em **reais**, escrito como se escreve: a conversão para
 * centavos é de `reaisParaCentavos`, na borda. O campo do banco é centavos, e
 * o nome diferente aqui existe para que ninguém mande reais onde se espera
 * centavos.
 */
export const CAMPO_ITEM = {
  proposta: 'propostaId',
  /** Ausente, é item novo; presente, é o item que está sendo alterado. */
  item: 'itemId',
  categoria: 'categoria',
  recorrencia: 'recorrencia',
  descricao: 'descricao',
  detalhe: 'detalhe',
  quantidade: 'quantidade',
  valorUnitario: 'valorUnitario',
  ordem: 'ordem',
} as const;

/** Formulário de criação, que mora na ficha do interessado. */
export const CAMPO_NOVA_PROPOSTA = {
  /** O cadastro de origem. A empresa é lida dele, nunca do formulário. */
  lead: 'leadId',
  titulo: 'titulo',
} as const;

/**
 * Resposta das mutações desta tela.
 *
 * Mesma forma de `EstadoMutacaoCliente`, e isso é deliberado: os componentes
 * tratam recusa, gravação e "nada mudou" com a costura que o resto do Painel
 * já usa. Dois campos novos:
 *
 *  - `propostaId`, que a criação devolve para a tela abrir o construtor sem
 *    que a pessoa precise procurar a proposta que ela acabou de criar;
 *  - `itemId`, que a inclusão devolve para a tela saber qual linha acabou de
 *    entrar.
 */
export type EstadoProposta = {
  /** `true` quando a gravação aconteceu. */
  salvo?: boolean;
  /**
   * `true` quando a requisição passou e nada mudou — reenviar o formulário sem
   * ter mexido em nada. Diferente de `salvo`: não houve linha de trilha, e
   * dizer "gravado" mandaria a pessoa procurar na auditoria um evento que não
   * existe.
   */
  semMudanca?: boolean;
  /** Mensagem geral: sessão, CSRF, permissão, proposta fora de alcance. */
  erro?: string;
  /** Mensagem por campo, na chave do campo do formulário. */
  campos?: Record<string, string>;
  /** Segunda frase, para a consequência que precisa ser dita depois do êxito. */
  observacao?: string;
  /** A proposta criada, para a tela ir até ela. */
  propostaId?: string;
  /** O item que acabou de entrar na versão. */
  itemId?: string;
  /** Muda a cada resposta: é o que faz o leitor de tela reanunciar o aviso. */
  tentativa?: number;
};

export const ESTADO_PROPOSTA_INICIAL: EstadoProposta = {};

/**
 * Formulário do ciclo da proposta (tarefa 3.12): envio, decisão e revisão.
 *
 * Três gestos, um mapa só, porque os três mandam a mesma coisa — a proposta e,
 * na decisão, o desfecho e o motivo. A organização não está aqui, como em
 * nenhum formulário desta tela (D-100): a empresa dona sai da proposta, no
 * servidor.
 */
export const CAMPO_CICLO = {
  proposta: 'propostaId',
  /** `ACEITA`, `RECUSADA` ou `EXPIRADA`. Só o formulário da decisão o manda. */
  decisao: 'decisao',
  /** Obrigatório na recusa; observação opcional no aceite e na expiração. */
  motivo: 'motivoDecisao',
} as const;
