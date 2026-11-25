/**
 * Nomes dos campos do formulário do questionário (seção 4.5, tarefa 2.20).
 *
 * Mora num módulo **sem nenhum import**, pelo mesmo motivo de
 * `lib/cadastro/estados.ts`: é texto que atravessa a fronteira
 * servidor/cliente. A tela é `'use client'` e não pode importar módulo que
 * puxe `next/headers` ou o banco — e foi exatamente isso que o `next build`
 * recusou quando estas constantes moravam no fluxo do servidor.
 *
 * O nome de cada campo carrega a chave da pergunta como sufixo
 * (`numero:lotes_mes`), porque um bloco tem várias perguntas e cada uma tem
 * até três campos. Dois-pontos separa bem: não aparece em chave de pergunta,
 * que é `a-z_`.
 */

export const CAMPOS_QUESTIONARIO = {
  bloco: 'bloco',
  destino: 'destino',
  naoSei: 'naosei',
  numero: 'numero',
  opcao: 'opcao',
  opcoes: 'opcoes',
  simNao: 'simnao',
  texto: 'texto',
} as const;

export type ParteDeCampo = keyof Omit<typeof CAMPOS_QUESTIONARIO, 'bloco' | 'destino'>;

/** Nome do campo de uma pergunta. A tela usa o mesmo para `name` e para `id`. */
export function campoDaPergunta(parte: ParteDeCampo, chave: string): string {
  return `${CAMPOS_QUESTIONARIO[parte]}:${chave}`;
}

/**
 * Sufixo da chave de erro do campo de texto que acompanha uma pergunta.
 *
 * O valor é o mesmo de `SUFIXO_ERRO_TEXTO` em `lib/cadastro/questionario.ts`,
 * que é quem o produz na validação; aqui ele existe para a tela poder lê-lo
 * sem importar o serviço — e o teste de formato prova que os dois são iguais.
 */
export const SUFIXO_ERRO_TEXTO_TELA = '_texto';
