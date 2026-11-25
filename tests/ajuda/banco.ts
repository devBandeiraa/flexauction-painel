/**
 * Apoio para os testes: banco em memória com todas as migrações aplicadas.
 * Nunca toca o banco de desenvolvimento.
 */
import { abrirBanco, type Banco } from '../../lib/db/driver.ts';
import { aplicarMigracoes } from '../../lib/db/migrador.ts';

export function bancoMigrado(): Banco {
  const db = abrirBanco(':memory:');
  aplicarMigracoes(db, 'migrations');
  return db;
}
