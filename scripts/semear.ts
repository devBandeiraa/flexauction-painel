/**
 * Semeia a massa de desenvolvimento no banco local.
 *
 *   npm run db:seed            -> banco de desenvolvimento (DATABASE_FILE)
 *   npm run db:seed -- --teste -> banco de teste (DATABASE_FILE_TEST)
 *
 * Idempotente: rodar duas vezes não duplica nada. A senha vem de `SEED_SENHA`;
 * sem a variável, uma é sorteada e impressa aqui — é a única vez que ela
 * aparece.
 */
import { config } from '../lib/config/ambiente.ts';
import { carregarEnvLocal } from '../lib/config/env-local.ts';
import { abrirBanco } from '../lib/db/driver.ts';
import { semear } from '../lib/dev/seed.ts';

carregarEnvLocal();

if (process.env.NODE_ENV === 'production') {
  console.error('O seed de desenvolvimento não roda em produção.');
  process.exit(1);
}

const paraTeste = process.argv.slice(2).includes('--teste');
const db = abrirBanco(paraTeste ? config.arquivoBancoTeste : config.arquivoBanco);

try {
  const r = semear(db);
  console.log(`seed aplicado em ${db.caminho}\n`);
  for (const conta of r.contas) {
    const onde = conta.organizacao ? ` · organização ${conta.organizacao}` : '';
    console.log(`  ${conta.area.padEnd(7)} ${conta.email.padEnd(28)} ${conta.papel}${onde}`);
  }
  if (r.mantidos.length > 0) {
    console.log(`\nja existia e foi mantido: ${r.mantidos.join(', ')}`);
  }
  if (r.senhaSorteada) {
    console.log(`\nsenha sorteada das tres contas: ${r.senha}`);
    console.log('(defina SEED_SENHA no .env para escolher a sua)');
  } else {
    console.log('\nsenha das tres contas: a definida em SEED_SENHA');
  }
  console.log(
    '\nO administrador master da Flex entra pelo Painel e se inscreve no MFA na primeira sessão.',
  );
} catch (erro) {
  console.error(erro instanceof Error ? erro.message : erro);
  process.exit(1);
} finally {
  db.close();
}
