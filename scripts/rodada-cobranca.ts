/**
 * Roda a rodada de cobrança uma vez (tarefa 5.17): vence as faturas em atraso e
 * manda os avisos de calendário devidos.
 *
 *   npm run cobranca:rodada            -> banco de desenvolvimento
 *   npm run cobranca:rodada -- --teste -> banco de teste
 *
 * É este comando que um agendador chamaria. Qual agendador, em que janela e com
 * que frequência é decisão humana (ver "Pendências humanas"): aqui não há cron
 * nem laço. Os prazos de aviso continuam vindos da configuração, e sem eles o
 * passo de aviso não manda nada — só o vencimento acontece.
 */
import { config } from '../lib/config/ambiente.ts';
import { carregarEnvLocal } from '../lib/config/env-local.ts';
import { abrirBanco } from '../lib/db/driver.ts';
import { rodadaDeCobranca } from '../lib/financeiro/rodada-cobranca.ts';

carregarEnvLocal();

const paraTeste = process.argv.slice(2).includes('--teste');
const db = abrirBanco(paraTeste ? config.arquivoBancoTeste : config.arquivoBanco);

try {
  const resumo = await rodadaDeCobranca(db);
  console.log(`banco: ${db.caminho}`);
  console.log(
    `faturas vencidas: ${resumo.vencimento.vencidas.length}` +
      ` (recusadas: ${resumo.vencimento.recusadas})`,
  );
  console.log(
    `avisos enviados: ${resumo.avisos.enviados}` +
      ` (repetidos: ${resumo.avisos.repetidos},` +
      ` sem destinatário: ${resumo.avisos.semDestinatario},` +
      ` falhas: ${resumo.avisos.falhas})`,
  );
} finally {
  db.close();
}
