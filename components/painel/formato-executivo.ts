/**
 * Os dois formatadores que as seções do dashboard executivo compartilham
 * (tarefas 7.1 e 7.2).
 *
 * Nasceram dentro de `DashboardCarteira.tsx` e saíram para cá quando a seção de
 * receita passou a precisar dos mesmos: duas cópias de "porcentagem com uma
 * decimal" é como a mesma tela passa a arredondar diferente em duas tabelas.
 *
 * Módulo sem nenhum import, como os outros de formato: as seções do dashboard
 * são componentes de servidor hoje, mas nada aqui impede uma ser cliente
 * amanhã.
 */

/** Porcentagem com uma decimal. `null` vira travessão: base zero não é 0 %. */
export function porcentagem(fracao: number | null): string {
  if (fracao === null) return '—';
  return `${(fracao * 100).toLocaleString('pt-BR', {
    minimumFractionDigits: 1,
    maximumFractionDigits: 1,
  })}%`;
}

const MESES_CURTOS = [
  'jan.',
  'fev.',
  'mar.',
  'abr.',
  'mai.',
  'jun.',
  'jul.',
  'ago.',
  'set.',
  'out.',
  'nov.',
  'dez.',
];

/** AAAA-MM vira "nov. 2026", que é como a equipe fala de competência. */
export function mesBR(competencia: string): string {
  const [ano, mes] = competencia.split('-');
  const indice = Number(mes) - 1;
  if (!ano || Number.isNaN(indice) || indice < 0 || indice > 11) return competencia;
  return `${MESES_CURTOS[indice]} ${ano}`;
}
