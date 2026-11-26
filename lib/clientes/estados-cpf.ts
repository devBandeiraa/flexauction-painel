/**
 * Nomes dos campos e forma da resposta da revelação do CPF do representante
 * (tarefa 3.9b).
 *
 * Módulo **sem nenhum import**, pelo mesmo motivo de `estados-catalogo.ts` e
 * `estados-analise.ts`: o componente que usa estes nomes é `'use client'` e não
 * pode puxar módulo que alcance `next/headers`, o banco ou `node:crypto` — foi
 * o defeito D-111, achado só no navegador.
 *
 * Estado próprio, e não `EstadoControleLead`, por uma diferença de forma que é
 * a regra desta tarefa: o sucesso aqui **carrega um dado pessoal**. Ele viaja
 * só na resposta da ação, para o componente que a chamou, e nunca no payload da
 * página (D-169). Nenhum outro estado do projeto tem esse cuidado, porque
 * nenhum outro devolve CPF.
 */

export const CAMPO_CPF = {
  /** A empresa de que se pede o CPF. O servidor confere o alcance dela. */
  organizacao: 'organizacaoId',
} as const;

export type EstadoCpf = {
  /** O número inteiro, formatado. Só na resposta da ação. */
  cpf?: string;
  /** Mensagem do que impediu: sessão, CSRF, permissão, cadastro sem CPF. */
  erro?: string;
  /** Muda a cada resposta: é o que faz o leitor de tela reanunciar o aviso. */
  tentativa?: number;
};

export const ESTADO_CPF_INICIAL: EstadoCpf = {};
