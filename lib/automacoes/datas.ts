/**
 * Contas de calendário das automações (tarefa 7.10).
 *
 * Funções puras sobre data civil `AAAA-MM-DD`, sem instante e sem fuso: a
 * distância entre hoje e o fim de uma vigência é calendário, e misturá-la com
 * hora produziria "faltam 29 dias" às 23h de Brasília. "Hoje" vem de fora,
 * sempre, por `dataDoDia` — é a única função que sabe o fuso da operação.
 *
 * `somarMeses` não é `fimDaVigencia` de `lib/contratos/vigencia.ts`: aquela
 * volta um dia, porque o último dia de vigência ainda é de vigência. Validade
 * de documento não: aprovado em 15/01 com 3 meses vale **até** 15/04, e não
 * até 14/04. Mesma prisão ao último dia do mês (31/01 mais um mês é 28/02).
 */
const DATA = /^(\d{4})-(\d{2})-(\d{2})$/;

export function eDataCivil(valor: string): boolean {
  const partes = DATA.exec(valor);
  if (!partes) return false;
  const [, ano, mes, dia] = partes;
  const alvo = new Date(Date.UTC(Number(ano), Number(mes) - 1, Number(dia)));
  return (
    alvo.getUTCFullYear() === Number(ano) &&
    alvo.getUTCMonth() === Number(mes) - 1 &&
    alvo.getUTCDate() === Number(dia)
  );
}

function exigirData(valor: string, nome: string): Date {
  if (!eDataCivil(valor)) throw new Error(`${nome} não é data civil AAAA-MM-DD: ${valor}`);
  const [, ano, mes, dia] = DATA.exec(valor) as RegExpExecArray;
  return new Date(Date.UTC(Number(ano), Number(mes) - 1, Number(dia)));
}

function paraTexto(alvo: Date): string {
  return [
    String(alvo.getUTCFullYear()).padStart(4, '0'),
    String(alvo.getUTCMonth() + 1).padStart(2, '0'),
    String(alvo.getUTCDate()).padStart(2, '0'),
  ].join('-');
}

/** Dias civis de `de` até `ate`. Negativo quando `ate` já passou. */
export function diasEntre(de: string, ate: string): number {
  const inicio = exigirData(de, 'data inicial');
  const fim = exigirData(ate, 'data final');
  return Math.round((fim.getTime() - inicio.getTime()) / 86_400_000);
}

/** A data `meses` meses adiante, presa ao último dia do mês de destino. */
export function somarMeses(data: string, meses: number): string {
  if (!Number.isInteger(meses) || meses < 0) {
    throw new Error(`meses precisa ser inteiro não negativo: ${String(meses)}`);
  }
  const base = exigirData(data, 'data');
  const totais = base.getUTCFullYear() * 12 + base.getUTCMonth() + meses;
  const anoDestino = Math.floor(totais / 12);
  const mesDestino = totais % 12;
  const ultimoDia = new Date(Date.UTC(anoDestino, mesDestino + 1, 0)).getUTCDate();
  return paraTexto(
    new Date(Date.UTC(anoDestino, mesDestino, Math.min(base.getUTCDate(), ultimoDia))),
  );
}

/**
 * O dia civil de um instante ISO, em Brasília.
 *
 * Existe porque metade das datas das automações vem de coluna de instante
 * (`decidido_em`, `enviada_em`) e a outra metade de coluna de data civil
 * (`vigencia_fim_em`): a conta só fecha se as duas chegarem no mesmo formato.
 */
export function diaDoInstante(iso: string): string | null {
  const momento = new Date(iso);
  if (Number.isNaN(momento.getTime())) return null;
  const partes = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'America/Sao_Paulo',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(momento);
  return eDataCivil(partes) ? partes : null;
}
