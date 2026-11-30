/**
 * Nomes dos campos e forma da resposta dos formulários do catálogo de
 * documentos (tarefa 3.7b).
 *
 * Módulo **sem nenhum import**, pelo mesmo motivo de `estados-analise.ts`: o
 * componente da tela é `'use client'` e não pode puxar módulo que alcance
 * `next/headers`, o banco ou `node:crypto` — foi o defeito D-111, achado só no
 * navegador.
 *
 * Estado próprio, e não o `EstadoControleLead` das outras telas do Painel, por
 * duas diferenças de forma: aqui a criação devolve **qual** tipo nasceu (a tela
 * fecha o formulário e abre a linha nova), e a alteração pode voltar pedindo uma
 * confirmação que o formulário ainda não deu — tirar a sensibilidade de um tipo
 * que já tem arquivo guardado.
 */

export const CAMPO_CATALOGO = {
  /** Só na edição e na ativação. Na criação não existe tipo ainda. */
  tipo: 'tipoId',
  chave: 'chave',
  nome: 'nome',
  descricao: 'descricao',
  obrigatoriedade: 'obrigatoriedade',
  condicao: 'condicao',
  escopo: 'escopo',
  /** Repetido uma vez por formato marcado. Lido com `getAll`. */
  formatos: 'formatosMime',
  /** Em MiB na tela, convertido para bytes na borda. Vazio é "sem teto próprio". */
  tamanho: 'tamanhoMaximoMiB',
  /**
   * Prazo de validade em meses. Vazio é "não vence" — e é por isso que o campo
   * é de texto e não `type="number"`: o navegador apaga o que não sabe ler, e
   * string vazia aqui **apaga** o prazo gravado.
   */
  validade: 'validadeMeses',
  sensivel: 'sensivel',
  multiplos: 'multiplos',
  ordem: 'ordem',
  /** Só na ação de ativar e desativar: `1` liga, `0` desliga. */
  ativo: 'ativo',
  confirmarDeclassificacao: 'confirmarDeclassificacao',
} as const;

/** Valor que uma caixa marcada envia. Desmarcada não envia campo nenhum. */
export const CAIXA_MARCADA = '1';

export type EstadoCatalogo = {
  /** `true` quando a gravação aconteceu. */
  salvo?: boolean;
  /** `true` quando a requisição passou e nada mudou: reenvio do mesmo valor. */
  semMudanca?: boolean;
  /** Id do tipo que acabou de nascer. Só na criação. */
  criado?: string;
  /** Mensagem geral: sessão, CSRF, permissão, tipo que sumiu. */
  erro?: string;
  /** Mensagem por campo, na chave do campo do formulário. */
  campos?: Record<string, string>;
  /**
   * `true` quando a alteração foi recusada só por falta da confirmação de
   * declassificação. A tela já pede essa confirmação quando sabe que o tipo tem
   * arquivo guardado; isto cobre o caso em que o primeiro arquivo chegou
   * **depois** de a tela ter sido desenhada.
   */
  pedeConfirmacao?: boolean;
  /** Muda a cada resposta: é o que faz o leitor de tela reanunciar o aviso. */
  tentativa?: number;
};

export const ESTADO_CATALOGO_INICIAL: EstadoCatalogo = {};
