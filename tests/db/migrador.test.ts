import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { abrirBanco } from '../../lib/db/driver.ts';
import { aplicarMigracoes, listarArquivosDeMigracao } from '../../lib/db/migrador.ts';

function pastaTemporaria(arquivos: Record<string, string>): string {
  const dir = mkdtempSync(join(tmpdir(), 'flex-migracoes-'));
  for (const [nome, conteudo] of Object.entries(arquivos)) {
    writeFileSync(join(dir, nome), conteudo, 'utf8');
  }
  return dir;
}

describe('runner de migrações', () => {
  test('aplica em ordem numérica, não alfabética ingênua', () => {
    const dir = pastaTemporaria({
      '002_segunda.sql': 'CREATE TABLE b (id INTEGER PRIMARY KEY, a_id INTEGER REFERENCES a(id));',
      '001_primeira.sql': 'CREATE TABLE a (id INTEGER PRIMARY KEY);',
      '010_decima.sql': 'ALTER TABLE a ADD COLUMN nome TEXT;',
      'leia-me.txt': 'ignorado',
    });
    assert.deepEqual(listarArquivosDeMigracao(dir), [
      '001_primeira.sql',
      '002_segunda.sql',
      '010_decima.sql',
    ]);

    const db = abrirBanco(':memory:');
    const novas = aplicarMigracoes(db, dir);
    assert.deepEqual(novas, ['001_primeira', '002_segunda', '010_decima']);
    assert.ok(db.one("SELECT 1 FROM pragma_table_info('a') WHERE name = 'nome'"));
    db.close();
    rmSync(dir, { recursive: true, force: true });
  });

  test('rodar de novo não aplica nada (idempotente)', () => {
    const dir = pastaTemporaria({ '001_a.sql': 'CREATE TABLE a (id INTEGER PRIMARY KEY);' });
    const db = abrirBanco(':memory:');

    assert.deepEqual(aplicarMigracoes(db, dir), ['001_a']);
    assert.deepEqual(aplicarMigracoes(db, dir), []);
    assert.equal(db.query('SELECT * FROM schema_migrations').length, 1);

    db.close();
    rmSync(dir, { recursive: true, force: true });
  });

  test('migração já aplicada que mudou de conteúdo é erro', () => {
    const dir = pastaTemporaria({ '001_a.sql': 'CREATE TABLE a (id INTEGER PRIMARY KEY);' });
    const db = abrirBanco(':memory:');
    aplicarMigracoes(db, dir);

    writeFileSync(join(dir, '001_a.sql'), 'CREATE TABLE a (id INTEGER PRIMARY KEY, x TEXT);');
    assert.throws(() => aplicarMigracoes(db, dir), /conteúdo mudou/);

    db.close();
    rmSync(dir, { recursive: true, force: true });
  });

  test('quebra de linha CRLF não invalida o checksum', () => {
    const dir = pastaTemporaria({ '001_a.sql': 'CREATE TABLE a (id INTEGER PRIMARY KEY);\n' });
    const db = abrirBanco(':memory:');
    aplicarMigracoes(db, dir);

    writeFileSync(join(dir, '001_a.sql'), 'CREATE TABLE a (id INTEGER PRIMARY KEY);\r\n');
    assert.deepEqual(aplicarMigracoes(db, dir), []);

    db.close();
    rmSync(dir, { recursive: true, force: true });
  });

  test('migração com SQL inválido não deixa resíduo nem registro', () => {
    const dir = pastaTemporaria({
      '001_ok.sql': 'CREATE TABLE a (id INTEGER PRIMARY KEY);',
      '002_ruim.sql': 'CREATE TABLE b (id INTEGER PRIMARY KEY); ISTO NAO E SQL;',
    });
    const db = abrirBanco(':memory:');

    assert.throws(() => aplicarMigracoes(db, dir));
    const versoes = db
      .query<{ versao: string }>('SELECT versao FROM schema_migrations')
      .map((l) => l.versao);
    assert.deepEqual(versoes, ['001_ok']);
    assert.equal(db.one("SELECT 1 FROM sqlite_master WHERE name = 'b'"), null);

    db.close();
    rmSync(dir, { recursive: true, force: true });
  });

  test('as migrações reais do projeto aplicam de ponta a ponta', () => {
    const db = abrirBanco(':memory:');
    const novas = aplicarMigracoes(db, 'migrations');
    assert.deepEqual(aplicarMigracoes(db, 'migrations'), []);
    assert.equal(
      novas.length,
      listarArquivosDeMigracao('migrations').length,
      'toda migração de migrations/ deve ser aplicada',
    );
    db.close();
  });
});
