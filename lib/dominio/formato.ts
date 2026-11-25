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

/** `25/11/2026` */
export function dataBR(iso: string): string {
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
