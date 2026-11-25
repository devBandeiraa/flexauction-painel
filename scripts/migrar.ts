/**
 * Aplica as migrações pendentes no banco local.
 *
 *   npm run db:migrate          -> banco de desenvolvimento (DATABASE_FILE)
 *   npm run db:migrate:test     -> banco de teste (DATABASE_FILE_TEST)
 *   npm run db:migrate -- --recriar   -> apaga o arquivo antes de migrar
 *
 * Só toca banco local de desenvolvimento e de teste.
 */
import { rmSync } from 'node:fs';
import { config } from '../lib/config/ambiente.ts';
import { carregarEnvLocal } from '../lib/config/env-local.ts';
import { abrirBanco } from '../lib/db/driver.ts';
import { aplicarMigracoes } from '../lib/db/migrador.ts';

carregarEnvLocal();

const argumentos = process.argv.slice(2);
const paraTeste = argumentos.includes('--teste');
const recriar = argumentos.includes('--recriar');

if (process.env.NODE_ENV === 'production') {
  console.error(
    'Este script é para o banco local de desenvolvimento e de teste. ' +
      'Migração em produção é operação humana, fora do escopo deste comando.',
  );
  process.exit(1);
}

const arquivo = paraTeste ? config.arquivoBancoTeste : config.arquivoBanco;

if (recriar) {
  for (const sufixo of ['', '-wal', '-shm']) {
    rmSync(`${arquivo}${sufixo}`, { force: true });
  }
  console.log(`banco recriado: ${arquivo}`);
}

const db = abrirBanco(arquivo);
try {
  const novas = aplicarMigracoes(db, 'migrations');
  if (novas.length === 0) {
    console.log(`nada a aplicar em ${db.caminho}`);
  } else {
    console.log(`aplicadas em ${db.caminho}:`);
    for (const versao of novas) console.log(`  - ${versao}`);
  }
} finally {
  db.close();
}
