/**
 * Nomes dos campos do formulário de decisão documental (tarefa 3.6b).
 *
 * Módulo sem import de servidor, pelo mesmo motivo de `lib/crm/estados.ts`: o
 * componente da tela é `'use client'` e não pode puxar módulo que alcance
 * `next/headers`, o banco ou `node:crypto` — foi exatamente o defeito D-111,
 * achado só no navegador.
 *
 * Separado de `CAMPO_FUNIL` e companhia porque é outro formulário, de outra
 * família: ele fala de uma **versão de documento**, não de um lead. O id do
 * lead viaja junto só porque é o que o porteiro da ficha confere para resolver
 * a organização (ver `borda-painel.ts`).
 */

export const CAMPO_ANALISE = {
  lead: 'leadId',
  /** Id da versão atual do dossiê. É sobre ela que se decide. */
  versao: 'versaoId',
  decisao: 'decisao',
  motivo: 'motivoDecisao',
  nota: 'notaInterna',
} as const;

/** Valor do grupo de decisão que significa "nada escolhido ainda". */
export const SEM_DECISAO = '';
