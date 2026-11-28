/**
 * Migração 018 — o papel ADMINISTRATIVO em `organization_contatos`.
 *
 * A migração reconstrói a tabela para trocar um CHECK, que é a operação em que
 * SQLite perde regra em silêncio: o que este arquivo afirma é que nada de
 * `011_clientes.sql` ficou atrás no caminho — nem o papel único por empresa,
 * nem a idempotência da cópia feita na promoção, nem a recusa de papel
 * inventado — e que o papel novo entra.
 */
import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { bancoMigrado } from '../ajuda/banco.ts';
import type { Banco } from '../../lib/db/driver.ts';

const AGORA = '2026-11-27T12:00:00.000Z';

function bancoComEmpresa(): Banco {
  const db = bancoMigrado();
  db.run(
    `INSERT INTO organizations (id, razao_social, cnpj, criado_em, atualizado_em)
     VALUES ('org_a', 'Alfa Leilões Ltda', '11111111000191', ?, ?)`,
    [AGORA, AGORA],
  );
  return db;
}

function inserirContato(db: Banco, id: string, tipo: string, extra: Record<string, string> = {}) {
  db.run(
    `INSERT INTO organization_contatos
       (id, organization_id, tipo, nome, email, criado_em, atualizado_em, excluido_em, origem_lead_contato_id)
     VALUES (?, 'org_a', ?, 'Pessoa', 'p@x.test', ?, ?, ?, ?)`,
    [id, tipo, AGORA, AGORA, extra.excluido_em ?? null, extra.origem ?? null],
  );
}

describe('migração 018 — contato administrativo', () => {
  test('o papel ADMINISTRATIVO é aceito', () => {
    const db = bancoComEmpresa();
    inserirContato(db, 'oct_1', 'ADMINISTRATIVO');
    assert.equal(
      db.one<{ n: number }>(
        `SELECT COUNT(*) AS n FROM organization_contatos WHERE tipo = 'ADMINISTRATIVO'`,
      )?.n,
      1,
    );
  });

  test('papel inventado continua recusado pelo CHECK', () => {
    const db = bancoComEmpresa();
    assert.throws(() => inserirContato(db, 'oct_2', 'ADMINISTRATIVO_GERAL'));
    assert.throws(() => inserirContato(db, 'oct_3', 'qualquer'));
  });

  test('o papel continua único por empresa, e exclusão lógica o libera', () => {
    const db = bancoComEmpresa();
    inserirContato(db, 'oct_4', 'ADMINISTRATIVO');
    assert.throws(() => inserirContato(db, 'oct_5', 'ADMINISTRATIVO'));

    db.run('UPDATE organization_contatos SET excluido_em = ? WHERE id = ?', [AGORA, 'oct_4']);
    inserirContato(db, 'oct_6', 'ADMINISTRATIVO');
    assert.equal(
      db.one<{ n: number }>(
        `SELECT COUNT(*) AS n FROM organization_contatos
          WHERE tipo = 'ADMINISTRATIVO' AND excluido_em IS NULL`,
      )?.n,
      1,
    );
  });

  test('OUTRO continua fora da regra do papel único', () => {
    const db = bancoComEmpresa();
    inserirContato(db, 'oct_7', 'OUTRO');
    inserirContato(db, 'oct_8', 'OUTRO');
    assert.equal(
      db.one<{ n: number }>(`SELECT COUNT(*) AS n FROM organization_contatos WHERE tipo = 'OUTRO'`)
        ?.n,
      2,
    );
  });

  test('o índice por organização continua cheio, como 012 o deixou', () => {
    // A primeira versão desta migração recriou os três índices copiando de
    // 011 e desfez a correção de 012 em silêncio — índice parcial não serve o
    // `ON DELETE CASCADE`, que varre inclusive a linha já excluída. Quem pegou
    // foi o teste de 012, por acidente de nome; este caso é para a próxima
    // reconstrução desta tabela não repetir o mesmo (D-290).
    const db = bancoComEmpresa();
    const indice = db.one<{ sql: string | null }>(
      "SELECT sql FROM sqlite_master WHERE type = 'index' AND name = 'idx_organization_contatos_org'",
    );
    assert.ok(indice, 'o índice tem de existir depois do rebuild');
    assert.ok(
      !(indice.sql ?? '').includes('WHERE'),
      `o índice voltou a ser parcial: ${indice.sql}`,
    );
    assert.ok(
      !(indice.sql ?? '').includes('tipo'),
      `o índice voltou a incluir o tipo: ${indice.sql}`,
    );
  });

  test('a idempotência da cópia do cadastro continua valendo', () => {
    const db = bancoComEmpresa();
    db.run(
      `INSERT INTO leads (id, organization_id, razao_social, cnpj, status, status_em, criado_em, atualizado_em)
       VALUES ('led_1', 'org_a', 'Alfa Leilões Ltda', '11111111000191', 'RASCUNHO', ?, ?, ?)`,
      [AGORA, AGORA, AGORA],
    );
    db.run(
      `INSERT INTO lead_contatos (id, organization_id, lead_id, tipo, nome, criado_em, atualizado_em)
       VALUES ('ctt_1', 'org_a', 'led_1', 'FINANCEIRO', 'Pessoa', ?, ?)`,
      [AGORA, AGORA],
    );

    inserirContato(db, 'oct_9', 'FINANCEIRO', { origem: 'ctt_1' });
    // Segunda promoção não duplica o que já foi copiado.
    assert.throws(() => inserirContato(db, 'oct_10', 'TECNICO', { origem: 'ctt_1' }));
  });
});
