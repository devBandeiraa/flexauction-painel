/**
 * Nomes de campo e estado de tela da implantação, sem dependência de servidor
 * (tarefa 6.15).
 *
 * Separado de `implantacao.ts` pelo mesmo motivo de `fila-tipos.ts`: o
 * componente de cliente e o script de verificação no navegador, que roda em
 * `node` puro, importam daqui — e `implantacao.ts` arrasta o driver do banco, o
 * repositório e a trilha.
 */

/**
 * Nome das partes dos formulários da ficha. Lido pela tela, pela borda e pelo
 * script do navegador, para que o teste não repita a string do formulário.
 */
export const CAMPOS_IMPLANTACAO = {
  csrf: '_csrf',
  empresa: 'organizacaoId',
  estado: 'estado',
  responsavel: 'responsavelUserId',
  observacao: 'observacao',
  item: 'itemId',
  titulo: 'titulo',
  obrigatorio: 'obrigatorio',
  lado: 'responsavel',
  observacaoItem: 'observacaoItem',
  concluir: 'concluir',
} as const;

/** Valor do campo de responsável que quer dizer "ninguém". */
export const SEM_RESPONSAVEL_IMPLANTACAO = 'nenhum';

/**
 * Valor do campo de responsável que quer dizer "não mexer".
 *
 * Precisa ser um valor de verdade, e não o campo vazio: a opção `vazio` de
 * `components/ui/Selecao.tsx` é renderizada `disabled`, e o navegador pula
 * opção desabilitada ao escolher a seleção inicial. Com o campo vazio
 * significando "não mexer", todo avanço de estado chegava ao servidor
 * pedindo para apagar o responsável — achado da revisão da 6.15.
 */
export const MANTER_RESPONSAVEL = 'manter';

/** Valor do seletor de estado que quer dizer "ainda não escolhi". */
export const ESTADO_NAO_ESCOLHIDO = '';

/** O que a ficha redesenha depois de uma gravação. */
export type EstadoImplantacaoTela = {
  /** Mensagem de confirmação, quando a gravação passa. */
  feito?: string;
  /** Faixa geral de erro. */
  erro?: string;
  /** Erro por campo, quando há onde pendurá-lo. */
  campos?: Record<string, string>;
  /** O que o formulário redesenha depois de uma recusa. */
  valores?: Record<string, string>;
  /** Carimbo da tentativa, para o `useFormState` distinguir duas iguais. */
  tentativa: number;
};

export const ESTADO_IMPLANTACAO_TELA_INICIAL: EstadoImplantacaoTela = { tentativa: 0 };
