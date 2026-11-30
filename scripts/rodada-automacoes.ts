/**
 * Roda as automações de eficiência uma vez (tarefa 7.10): lembrete de
 * vencimento de contrato, aceite parado, documento vencido ou a vencer e
 * chamado sem primeira resposta.
 *
 *   npm run automacoes:rodada                      -> banco de desenvolvimento
 *   npm run automacoes:rodada -- --teste           -> banco de teste
 *   npm run automacoes:rodada -- --sem-despacho    -> só o sino, sem e-mail
 *
 * É este comando que um agendador chamaria. Qual agendador, em que janela e com
 * que frequência é decisão humana (ver "Pendências humanas"): aqui não há cron
 * nem laço. Rodar duas vezes no mesmo dia é seguro — a chave de idempotência de
 * cada aviso é determinística e o banco recusa o segundo.
 */
import { config, foraDeDesenvolvimentoLocal } from '../lib/config/ambiente.ts';
import { carregarEnvLocal } from '../lib/config/env-local.ts';
import { rodadaDeAutomacoes } from '../lib/automacoes/rodada.ts';
import { abrirBanco } from '../lib/db/driver.ts';

carregarEnvLocal();

// Guarda de ambiente, como em `rodada-cobranca.ts`, e pelo mesmo motivo: num
// agendador este script roda com `node` puro, `NODE_ENV` costuma vir vazia, e a
// rodada mandaria e-mail pelo adaptador `dev` gravando a chave de idempotência
// — o que impediria o aviso verdadeiro de sair depois, quando houver fornecedor
// contratado.
if (foraDeDesenvolvimentoLocal()) {
  console.error(
    'Este comando é para o banco local de desenvolvimento e de teste. ' +
      'Automação valendo depende de e-mail contratado e de agendador definido ' +
      'por gente — ver "Pendências humanas".',
  );
  process.exit(1);
}

const argumentos = process.argv.slice(2);
const paraTeste = argumentos.includes('--teste');
const despachar = !argumentos.includes('--sem-despacho');
const db = abrirBanco(paraTeste ? config.arquivoBancoTeste : config.arquivoBanco);

try {
  const resumo = await rodadaDeAutomacoes(db, { despachar });
  console.log(`banco: ${db.caminho}`);
  console.log(`dia avaliado: ${resumo.dia}`);
  for (const linha of resumo.porAutomacao) {
    console.log(
      `${linha.automacao}: ${linha.avaliados} devidos, ${linha.notificados} avisados` +
        `, ${linha.repetidos} repetidos, ${linha.semDestinatario} sem destinatário` +
        `, ${linha.falhas} falhas${linha.erro ? ` (${linha.erro})` : ''}`,
    );
  }
} finally {
  db.close();
}
