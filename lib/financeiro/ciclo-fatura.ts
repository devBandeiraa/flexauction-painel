/**
 * O ciclo da fatura: competência, vencimento e as linhas que ela cobra
 * (seções 5.5 e 7; tarefa 5.4).
 *
 * ---------------------------------------------------------------------------
 * Por que um módulo sem nenhum import de servidor
 * ---------------------------------------------------------------------------
 * A aritmética do ciclo é calendário civil e inteiro em centavos, e nada mais:
 * nenhum banco, nenhuma sessão, nenhum `Date`. Isso a torna o único lugar onde
 * "quando vence" e "o que entra na fatura" são decididos — e o teste a alcança
 * sem montar um cenário de duas empresas.
 *
 * `Date` fica de fora de propósito: competência e vencimento são data civil, e
 * passar por `Date` traria fuso horário para dentro de uma conta de calendário.
 * Fatura que vence dia 1º viraria fatura que vence dia 30 do mês anterior para
 * quem está a oeste de Greenwich. A mesma escolha de `competenciaDe` em
 * `derivacao.ts`.
 */
import type { TipoReceita } from '../dominio/financeiro.ts';
import { somarItens } from '../dominio/financeiro.ts';
import type { CondicoesDerivadas, ItemDeCobranca } from './derivacao.ts';

/** Uma linha da fatura, no formato que `invoice_itens` recebe. */
export type ItemDeFatura = {
  ordem: number;
  descricao: string;
  tipoReceita: TipoReceita;
  quantidade: number;
  valorUnitarioCentavos: number;
};

const DIAS_POR_MES = [31, 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31];

function eBissexto(ano: number): boolean {
  return (ano % 4 === 0 && ano % 100 !== 0) || ano % 400 === 0;
}

/** Quantos dias tem o mês da competência. Fevereiro conta o bissexto. */
export function diasDaCompetencia(competencia: string): number {
  const ano = Number(competencia.slice(0, 4));
  const mes = Number(competencia.slice(5, 7));
  if (mes === 2 && eBissexto(ano)) return 29;
  const dias = DIAS_POR_MES[mes - 1];
  // Mês fora de 1..12 não é normalizado em silêncio: competência estragada
  // produziria vencimento inventado, e vencimento inventado é cobrança errada.
  if (dias === undefined) throw new Error(`competência inválida: ${competencia}`);
  return dias;
}

/**
 * O vencimento da competência, no dia contratado.
 *
 * Dia 31 em fevereiro cai no último dia do mês, não no dia 3 de março: o
 * contrato diz "vence no fim do mês", e empurrar para o mês seguinte mudaria a
 * competência da cobrança. Mesmo tratamento que todo sistema de cobrança dá a
 * dia 29, 30 e 31 — e aqui ele é explícito, não efeito colateral de `Date`.
 */
export function vencimentoDaCompetencia(competencia: string, diaVencimento: number): string {
  const limite = diasDaCompetencia(competencia);
  const dia = Math.min(Math.max(diaVencimento, 1), limite);
  return `${competencia}-${String(dia).padStart(2, '0')}`;
}

/** A competência `meses` adiante. Só recorte de texto e aritmética de inteiro. */
export function competenciaSeguinte(competencia: string, meses: number): string {
  const ano = Number(competencia.slice(0, 4));
  const mes = Number(competencia.slice(5, 7));
  const total = (ano * 12 + (mes - 1)) + meses;
  const anoNovo = Math.floor(total / 12);
  const mesNovo = (total % 12) + 1;
  return `${String(anoNovo).padStart(4, '0')}-${String(mesNovo).padStart(2, '0')}`;
}

/**
 * `true` quando a competência está depois do mês em que a vigência termina.
 *
 * É o que desliga o ciclo: assinatura com fim de vigência não segue gerando
 * fatura depois dele, e a conta é de competência (mês), não de dia, porque a
 * última fatura cobre o mês em que o contrato acaba.
 */
export function competenciaPassouDaVigencia(competencia: string, fimEm: string | null): boolean {
  if (!fimEm) return false;
  return competencia > fimEm.slice(0, 7);
}

/**
 * As linhas da fatura de um ciclo.
 *
 * Duas regras, e as duas vêm do contrato, não de preferência de desenho:
 *
 *   1. **item mensal entra multiplicado pelos meses do ciclo.** Em ciclo
 *      trimestral, três meses de mensalidade — e a multiplicação vai na
 *      quantidade, nunca no valor unitário: quem lê a fatura precisa ver o
 *      preço acordado por mês, e um unitário inflado esconderia o preço real;
 *   2. **item de cobrança única entra só na primeira fatura** do contrato.
 *      Implantação cobrada todo mês é o defeito clássico desta rotina.
 *
 * `mesesACobrar` é quantos meses do ciclo cabem na vigência (ver
 * `mesesDentroDaVigencia`): o último ciclo de um contrato que acaba no meio
 * dele cobra só o que resta. Omitido, cobra o ciclo cheio.
 *
 * A ordem das linhas é a ordem dos itens da proposta aceita, com os únicos
 * depois dos mensais: é a leitura que o cliente já viu na proposta.
 */
export function itensDaFatura(
  condicoes: CondicoesDerivadas,
  opcoes: { primeiroCiclo: boolean; mesesACobrar?: number },
): ItemDeFatura[] {
  const meses = opcoes.mesesACobrar ?? condicoes.mesesDoCiclo;
  const mensais = condicoes.itensMensais.map(
    (item, indice): ItemDeFatura => ({
      ordem: indice + 1,
      descricao: descricaoDoItem(item, meses),
      tipoReceita: item.tipoReceita,
      quantidade: item.quantidade * meses,
      valorUnitarioCentavos: item.valorUnitarioCentavos,
    }),
  );

  if (!opcoes.primeiroCiclo) return mensais;

  const unicos = condicoes.itensUnicos.map(
    (item, indice): ItemDeFatura => ({
      ordem: mensais.length + indice + 1,
      descricao: item.descricao,
      tipoReceita: item.tipoReceita,
      quantidade: item.quantidade,
      valorUnitarioCentavos: item.valorUnitarioCentavos,
    }),
  );

  return [...mensais, ...unicos];
}

/**
 * A descrição da linha, com os meses do ciclo ditos quando são mais de um.
 *
 * "Mensalidade (3 meses)" e não só "Mensalidade": em ciclo trimestral, a
 * quantidade 3 ao lado do preço mensal precisa de uma palavra que diga o que os
 * três são, senão a linha se lê como três licenças.
 */
function descricaoDoItem(item: ItemDeCobranca, mesesDoCiclo: number): string {
  if (mesesDoCiclo === 1) return item.descricao;
  return `${item.descricao} (${mesesDoCiclo} meses)`;
}

/** O total da fatura, pela mesma soma que a proposta e a assinatura usam. */
export function totalDaFatura(itens: readonly ItemDeFatura[]): number {
  return somarItens(itens);
}

/**
 * Quantos meses do ciclo cabem dentro da vigência, contando a competência.
 *
 * Ciclo anual com seis meses de contrato pela frente cobra seis. Sem isto, a
 * conferência de vigência olharia só o **primeiro** mês do ciclo e a fatura
 * cobraria meses que ninguém contratou — achado da revisão da tarefa 5.4.
 * Devolve ao menos 1: a competência em si já passou pela conferência de
 * `competenciaPassouDaVigencia` antes de chegar aqui.
 */
export function mesesDentroDaVigencia(
  competencia: string,
  mesesDoCiclo: number,
  fimEm: string | null,
): number {
  if (!fimEm) return mesesDoCiclo;
  let meses = 0;
  while (meses < mesesDoCiclo) {
    if (competenciaPassouDaVigencia(competenciaSeguinte(competencia, meses), fimEm)) break;
    meses += 1;
  }
  return Math.max(meses, 1);
}
