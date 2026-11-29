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
  // O formato casar não basta: `2026-13-45` casa, e trocar a ordem imprimiria
  // "45/13/2026" com cara de dado legítimo. Antes deste atalho, `Intl` devolvia
  // "Invalid Date", que pelo menos é visivelmente errado. Dia e mês
  // impossíveis caem no caminho de instante, que continua recusando.
  if (civil) {
    // Data civil malformada **não** cai no caminho de instante: lá
    // `new Date('2026-02-31')` rola para 3 de março e a tela imprimiria uma
    // data plausível no lugar de uma impossível.
    return dataExiste(civil[1]!, civil[2]!, civil[3]!)
      ? `${civil[3]}/${civil[2]}/${civil[1]}`
      : '—';
  }
  const momento = new Date(iso);
  // Valor que não é data nenhuma vira travessão, e não exceção: `Intl.format`
  // levanta `RangeError` em data inválida, e uma linha estranha no banco
  // derrubaria a tela inteira. Mesma divisão de `funilDoCrm` — a leitura não é
  // lugar de descobrir dado corrompido; quem recusa é a escrita.
  if (Number.isNaN(momento.getTime())) return '—';
  return DATA.format(momento);
}

/** O dia existe neste mês deste ano? Pega 31 de fevereiro e mês 13. */
function dataExiste(ano: string, mes: string, dia: string): boolean {
  const momento = new Date(`${ano}-${mes}-${dia}T12:00:00.000Z`);
  if (Number.isNaN(momento.getTime())) return false;
  // `new Date('2026-02-31')` não levanta: ele rola para 3 de março. A
  // conferência é comparar a data de volta com o que foi escrito — a mesma de
  // `aferirPrevisao`, em `lib/crm/funil.ts`.
  return momento.toISOString().slice(0, 10) === `${ano}-${mes}-${dia}`;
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

/**
 * Fuso fixo da operação. O Brasil não tem horário de verão desde 2019, então
 * Brasília é `-03:00` todo dia do ano — e um deslocamento fixo é o que permite
 * converter o que a pessoa digitou sem depender do fuso da máquina do servidor.
 */
export const OFFSET_BRASILIA = '-03:00';

const INSTANTE_LOCAL = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})$/;

/**
 * O que o `input[type=datetime-local]` manda (`2026-12-05T02:00`) virado em
 * instante UTC (`2026-12-05T05:00:00.000Z`).
 *
 * `new Date('2026-12-05T02:00')` sem fuso é interpretado **no fuso do
 * servidor**: em uma máquina em UTC, a janela combinada para as 2h da manhã
 * ficaria gravada como 2h UTC e a tela a mostraria às 23h do dia anterior.
 * Então a conversão é explícita, com o deslocamento de Brasília escrito.
 *
 * `null` quando o texto não é um instante possível — inclusive `2026-02-31`,
 * que `Date` aceitaria rolando para março.
 */
export function instanteDeBrasilia(local: string): string | null {
  const partes = INSTANTE_LOCAL.exec(local.trim());
  if (!partes) return null;
  const [, ano, mes, dia, hora, minuto] = partes;
  // Ano fora desta faixa produz ISO expandido (`+010000-01-01T...`), que
  // compara **antes** de `2026-...` em texto e furaria toda comparação de
  // instante feita por string, no código e no `CHECK` do banco.
  const numeroDoAno = Number(ano);
  if (numeroDoAno < 1900 || numeroDoAno > 2999) return null;
  const momento = new Date(`${ano}-${mes}-${dia}T${hora}:${minuto}:00${OFFSET_BRASILIA}`);
  if (Number.isNaN(momento.getTime())) return null;
  // Conferência de volta, como em `dataBR`: dia impossível rola em silêncio.
  const voltou = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'America/Sao_Paulo',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(momento);
  if (voltou !== `${ano}-${mes}-${dia}`) return null;
  return momento.toISOString();
}

/**
 * O caminho de volta: instante UTC no formato que o `datetime-local` aceita de
 * novo, em Brasília. Serve para o formulário reabrir com o que já está
 * agendado, em vez de pedir à pessoa que digite tudo outra vez.
 */
export function localDeBrasilia(iso: string): string {
  const momento = new Date(iso);
  if (Number.isNaN(momento.getTime())) return '';
  const partes = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'America/Sao_Paulo',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23',
  }).formatToParts(momento);
  const parte = (tipo: string) => partes.find((p) => p.type === tipo)?.value ?? '';
  return `${parte('year')}-${parte('month')}-${parte('day')}T${parte('hour')}:${parte('minute')}`;
}
