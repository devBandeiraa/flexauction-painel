/**
 * A rodada de cobrança: a única entrada que o relógio chama (tarefa 5.17).
 *
 * Duas coisas acontecem por calendário, e nesta ordem:
 *
 *   1. `marcarVencidasPeloSistema` — a fatura `ABERTA` cujo vencimento passou
 *      vira `VENCIDA` (seção 7);
 *   2. `enviarAlertasDeCobranca` — os avisos de cada marco devido saem pela
 *      porta de e-mail (seção 5.5).
 *
 * A ordem não é decorativa. O aviso de "em atraso" e o rótulo da Central leem
 * a mesma linha, e enviar antes de vencer produzia exatamente o defeito que
 * esta tarefa conserta: e-mail dizendo "em atraso" e tela dizendo "Aberta".
 *
 * O passo 1 roda **mesmo sem prazo de aviso configurado**: o vencimento é o que
 * o banco tem de dizer sobre a dívida, e não depende de a Flex ter decidido
 * quando avisa (seção 15, D-347). O passo 2 é que se cala quando a lista de
 * prazos está vazia.
 *
 * Rotina de sistema: sem usuário, sem permissão, sem id vindo de requisição.
 * Ator `SISTEMA` na trilha dos dois passos.
 */
import type { Banco } from '../db/driver.ts';
import { log } from '../log.ts';
import { enviarAlertasDeCobranca, type ResumoDaRodada } from './alertas.ts';
import { marcarVencidasPeloSistema, type ResumoDoVencimento } from './faturas.ts';

export type ResumoDaCobranca = {
  vencimento: ResumoDoVencimento;
  avisos: ResumoDaRodada;
};

export async function rodadaDeCobranca(
  db: Banco,
  opcoes: { agora?: Date; limite?: number } = {},
): Promise<ResumoDaCobranca> {
  const agora = opcoes.agora ?? new Date();

  const vencimento = marcarVencidasPeloSistema(db, { agora, limite: opcoes.limite });
  if (vencimento.vencidas.length > 0 || vencimento.recusadas > 0) {
    log.info('cobranca.rodada.vencimento', {
      vencidas: vencimento.vencidas.length,
      recusadas: vencimento.recusadas,
    });
  }

  const avisos = await enviarAlertasDeCobranca(db, { agora, limite: opcoes.limite });
  return { vencimento, avisos };
}
