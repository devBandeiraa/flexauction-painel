/**
 * As contas de vigência do contrato (seções 5.4 e 7).
 *
 * Módulo de funções puras, sem banco e sem permissão, e separado de
 * `formalizacao.ts` na tarefa 4.11 por uma razão concreta: o aditivo precisa
 * das mesmas contas, e `aditivo.ts` já lê `formalizacao.ts` — deixá-las lá
 * fecharia um ciclo entre os dois módulos. `formalizacao.ts` reexporta
 * `fimDaVigencia`, que era público por lá desde a tarefa 3.14b.
 */
import { dataDoDia } from '../dominio/formato.ts';

/**
 * O fim da vigência, a partir do início e do prazo contratado.
 *
 * Calculado, e não digitado: o prazo já está na versão, herdado da proposta
 * aceita, e pedir a data de novo é a redigitação que a seção 6.4 proíbe. Prazo
 * ausente deixa `vigencia_fim_em` nulo — contrato sem prazo definido não
 * expira sozinho, e inventar um fim seria pior que não ter.
 *
 * Soma meses e volta um dia: 24 meses a partir de 2026-01-01 terminam em
 * 2027-12-31, e não em 2028-01-01, porque o último dia ainda é de vigência.
 * Dia que não existe no mês de destino é preso ao último dia dele (31 de
 * janeiro mais um mês é 28 de fevereiro), o que o `setUTCMonth` do JavaScript
 * não faz sozinho — ele transbordaria para março.
 */
export function fimDaVigencia(inicio: string, prazoMeses: number | null): string | null {
  if (prazoMeses === null || !Number.isInteger(prazoMeses) || prazoMeses <= 0) return null;
  const partes = /^(\d{4})-(\d{2})-(\d{2})$/.exec(inicio);
  if (!partes) throw new Error(`Início de vigência não é data ISO: ${String(inicio)}`);
  const ano = Number(partes[1]);
  const mes = Number(partes[2]);
  const dia = Number(partes[3]);

  const mesesTotais = (ano * 12 + (mes - 1)) + prazoMeses;
  const anoDestino = Math.floor(mesesTotais / 12);
  const mesDestino = mesesTotais % 12;
  // Dia 0 do mês seguinte é o último dia do mês de destino.
  const ultimoDia = new Date(Date.UTC(anoDestino, mesDestino + 1, 0)).getUTCDate();
  const destino = new Date(Date.UTC(anoDestino, mesDestino, Math.min(dia, ultimoDia)));
  destino.setUTCDate(destino.getUTCDate() - 1);
  // A data é montada das partes **UTC**, e não por `dataDoDia`: ali o instante
  // é convertido para o fuso de Brasília, e meia-noite UTC em Brasília ainda é
  // o dia anterior — o fim da vigência voltaria um dia. `dataDoDia` continua
  // certa para "hoje", que nasce de um instante real; esta conta é calendário
  // puro, sem instante nenhum.
  return [
    String(destino.getUTCFullYear()).padStart(4, '0'),
    String(destino.getUTCMonth() + 1).padStart(2, '0'),
    String(destino.getUTCDate()).padStart(2, '0'),
  ].join('-');
}

/** O dia seguinte a uma data `AAAA-MM-DD`, em calendário puro. */
export function diaSeguinte(data: string): string {
  const partes = /^(\d{4})-(\d{2})-(\d{2})$/.exec(data);
  if (!partes) throw new Error(`Data de vigência não é data ISO: ${String(data)}`);
  const alvo = new Date(Date.UTC(Number(partes[1]), Number(partes[2]) - 1, Number(partes[3]) + 1));
  return [
    String(alvo.getUTCFullYear()).padStart(4, '0'),
    String(alvo.getUTCMonth() + 1).padStart(2, '0'),
    String(alvo.getUTCDate()).padStart(2, '0'),
  ].join('-');
}

/** O que o aceite grava em `contratos`, e se ele ativou o contrato. */
export type EfeitoDoAceite = {
  /** Campos para o UPDATE de `contratos`, já sem os que não mudam. */
  campos: Record<string, string | null>;
  /** A vigência depois do ato, para a trilha e para a resposta. */
  vigenciaInicioEm: string | null;
  vigenciaFimEm: string | null;
  /** `true` quando este aceite é o que leva o contrato a `ATIVO`. */
  ativou: boolean;
};

/**
 * O efeito do aceite no contrato, nos dois caminhos (tarefa 4.11).
 *
 * **Instrumento original** (`AGUARDANDO_ACEITE`): o aceite ativa o contrato e
 * fixa o começo da vigência — é o que `trg_contratos_status_exige_evidencia`
 * cobra para admitir `ATIVO`.
 *
 * **Aditivo de contrato vigente** (`ATIVO`): o estado não muda, porque o
 * contrato já vigora, e `status_em` fica onde está — inventar uma transição
 * faria a trilha afirmar uma mudança de estado que não houve. Só `RENOVACAO`
 * toca a vigência, e prorroga **a partir do dia seguinte ao fim atual**: é o
 * que prorrogar significa. Renovação de contrato sem fim definido não tem o que
 * prorrogar, e aditivo que muda condição não mexe em prazo de vigência.
 */
export function efeitoDoAceiteNoContrato(
  contrato: { status: string; vigencia_inicio_em: string | null; vigencia_fim_em: string | null },
  versao: { tipo: string; prazo_meses: number | null },
  opcoes: { inicioPedido?: string | null; agora: Date; iso: string },
): EfeitoDoAceite {
  if (contrato.status !== 'ATIVO') {
    const inicio = opcoes.inicioPedido ?? dataDoDia(opcoes.agora);
    const fim = fimDaVigencia(inicio, versao.prazo_meses);
    return {
      campos: {
        status: 'ATIVO',
        status_em: opcoes.iso,
        vigencia_inicio_em: inicio,
        vigencia_fim_em: fim,
        atualizado_em: opcoes.iso,
      },
      vigenciaInicioEm: inicio,
      vigenciaFimEm: fim,
      ativou: true,
    };
  }

  const fimAtual = contrato.vigencia_fim_em;
  const inicioAtual = contrato.vigencia_inicio_em;
  // `RENOVACAO` prorroga a partir do dia seguinte ao fim atual: é o que
  // prorrogar significa.
  const prorroga = versao.tipo === 'RENOVACAO' && fimAtual !== null;
  // `ADITIVO` que muda o prazo **reconta a vigência desde o início do
  // contrato** (achado 1 da revisão da 4.11). `prazo_meses` é coluna herdada,
  // então o aditivo pode trazer um prazo diferente da versão anterior; deixar
  // `vigencia_fim_em` como estava fazia a condição em vigor e o banco
  // discordarem — a tela diria 60 meses e o contrato expiraria em 24, e é o
  // `vigencia_fim_em` que a fase 5 lê para cobrar e a 4.13 lê como status
  // contratual válido. O prazo conta do começo do contrato porque é isso que
  // "prazo do contrato" quer dizer: prorrogação tem tipo próprio, `RENOVACAO`.
  const reconta = versao.tipo === 'ADITIVO' && inicioAtual !== null;
  const fim = prorroga
    ? fimDaVigencia(diaSeguinte(fimAtual), versao.prazo_meses)
    : reconta
      ? fimDaVigencia(inicioAtual, versao.prazo_meses)
      : fimAtual;
  const campos: Record<string, string | null> = { atualizado_em: opcoes.iso };
  if (fim !== fimAtual) campos.vigencia_fim_em = fim;
  return {
    campos,
    vigenciaInicioEm: contrato.vigencia_inicio_em,
    vigenciaFimEm: fim,
    ativou: false,
  };
}
