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
import { config, foraDeDesenvolvimentoLocal } from '../lib/config/ambiente.ts';
import { carregarEnvLocal } from '../lib/config/env-local.ts';
import { abrirBanco } from '../lib/db/driver.ts';
import { rodadaDeCobranca } from '../lib/financeiro/rodada-cobranca.ts';

carregarEnvLocal();

// Guarda de ambiente, como em `migrar.ts` e `semear.ts`, e pelo critério que
// não depende só de `NODE_ENV`: num agendador este script roda com `node` puro,
// a variável costuma vir vazia, e sem esta linha a rodada subiria o e-mail
// `dev`, gravaria `cobranca_alertas` e o `UNIQUE (invoice_id, tipo, marco)`
// impediria o aviso verdadeiro de sair depois (achado da revisão do portão da
// fase 5). Cobrar de verdade é decisão humana, com fornecedor contratado.
if (foraDeDesenvolvimentoLocal()) {
  console.error(
    'Este comando é para o banco local de desenvolvimento e de teste. ' +
      'Rodada de cobrança valendo depende de gateway e de e-mail contratados, ' +
      'e de agendador definido por gente — ver "Pendências humanas".',
  );
  process.exit(1);
}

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
