/**
 * Formatação de data, hora e tamanho para a tela, **feita no servidor**.
 *
 * No servidor de propósito: o mesmo texto no HTML e na hidratação, sem depender
 * do fuso nem do idioma da máquina de quem abre a página. O fuso é o de
 * Brasília, que é onde a operação acontece.
 *
 * Data e hora saem de dois formatadores, e não de um `dateStyle`+`timeStyle`,
 * porque o conjunto do `pt-BR` devolve "25/11/2026, 17:45" — vírgula no meio de
 * uma frase que diz "enviado em ... às ...".
 */

const DATA = new Intl.DateTimeFormat('pt-BR', {
  dateStyle: 'short',
  timeZone: 'America/Sao_Paulo',
});

const HORA = new Intl.DateTimeFormat('pt-BR', {
  timeStyle: 'short',
  timeZone: 'America/Sao_Paulo',
});

/**
 * `25/11/2026`
 *
 * Aceita instante (`2026-11-25T20:45:00.000Z`) e **data civil**
 * (`2026-11-25`), e trata os dois diferente de propósito.
 *
 * Data civil não tem instante: `new Date('2026-11-26')` é meia-noite **UTC**,
 * que em Brasília ainda é 21h do dia 25 — e a tela mostrava a previsão de
 * fechamento um dia antes do que estava gravado. Medido na visão do funil:
 * referência `2026-11-26` saía "25/11/2026". Dia que a pessoa escolheu num
 * `input[type=date]` não passa por fuso nenhum; ele só troca de ordem.
 */
const DATA_CIVIL = /^(\d{4})-(\d{2})-(\d{2})$/;

export function dataBR(iso: string): string {
  const civil = DATA_CIVIL.exec(iso);
  if (civil) return `${civil[3]}/${civil[2]}/${civil[1]}`;
  return DATA.format(new Date(iso));
}

/** `25/11/2026 às 17:45` */
export function dataHoraBR(iso: string): string {
  const momento = new Date(iso);
  return `${DATA.format(momento)} às ${HORA.format(momento)}`;
}

/**
 * Tamanho de arquivo em unidade binária, com uma casa decimal a partir de MB.
 *
 * KB e MB, não KiB e MiB: a tela conversa com quem anexa um contrato social, e
 * o sistema operacional dessa pessoa também escreve "MB" para 1024 KB.
 */
export function tamanhoLegivel(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes < 0) return '—';
  if (bytes < 1024) return `${bytes} ${bytes === 1 ? 'byte' : 'bytes'}`;
  const kb = bytes / 1024;
  if (kb < 1024) return `${Math.round(kb)} KB`;
  const mb = kb / 1024;
  return `${mb.toFixed(1).replace('.', ',')} MB`;
}

/**
 * `2026-11-26` no fuso da operação (Brasília), a partir de um instante.
 *
 * Existe porque `toISOString().slice(0, 10)` responde em UTC: às 23h de
 * Brasília o UTC já virou o dia seguinte, e a regra da previsão de fechamento
 * (que compara com "hoje") recusaria uma data que para quem digita ainda é
 * hoje. O fuso é o mesmo dos formatadores acima, pelo mesmo motivo.
 */
const DATA_ISO = new Intl.DateTimeFormat('en-CA', {
  timeZone: 'America/Sao_Paulo',
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
});

export function dataDoDia(momento: Date): string {
  return DATA_ISO.format(momento);
}
