import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { bancoMigrado } from '../ajuda/banco.ts';
import type { Banco } from '../../lib/db/driver.ts';

const AGORA = '2026-11-25T12:00:00.000Z';
const DEPOIS = '2026-11-25T23:00:00.000Z';

function comUsuario(db: Banco, id = 'u1', escopo = 'CLIENTE') {
  db.run(
    `INSERT INTO users (id, escopo, nome, email, senha_hash, criado_em, atualizado_em)
     VALUES (?, ?, 'Ana', ?, 'hash', ?, ?)`,
    [id, escopo, `${id}@teste.invalid`, AGORA, AGORA],
  );
  return id;
}

function criarSessao(db: Banco, id: string, tokenHash: string, userId = 'u1') {
  db.run(
    `INSERT INTO sessions (id, token_hash, user_id, escopo, criado_em, ultimo_uso_em, expira_em)
     VALUES (?, ?, ?, 'CLIENTE', ?, ?, ?)`,
    [id, tokenHash, userId, AGORA, AGORA, DEPOIS],
  );
}

describe('migração 002_auth', () => {
  test('cria as tabelas de autenticação da fase 1', () => {
    const db = bancoMigrado();
    const nomes = db
      .query<{ name: string }>("SELECT name FROM sqlite_master WHERE type = 'table'")
      .map((l) => l.name);
    for (const t of [
      'sessions',
      'password_reset_tokens',
      'mfa_secrets',
      'mfa_recovery_codes',
      'login_attempts',
    ]) {
      assert.ok(nomes.includes(t), `falta a tabela ${t}`);
    }
    db.close();
  });

  test('duas sessões não podem compartilhar o mesmo token', () => {
    const db = bancoMigrado();
    comUsuario(db);
    criarSessao(db, 's1', 'hash-do-token');
    assert.throws(() => criarSessao(db, 's2', 'hash-do-token'), /UNIQUE/i);
    db.close();
  });

  test('apagar o usuário apaga sessão, token de senha e MFA em cascata', () => {
    const db = bancoMigrado();
    comUsuario(db);
    criarSessao(db, 's1', 'h1');
    db.run(
      `INSERT INTO password_reset_tokens (id, token_hash, user_id, criado_em, expira_em)
       VALUES ('p1', 'h2', 'u1', ?, ?)`,
      [AGORA, DEPOIS],
    );
    db.run(
      `INSERT INTO mfa_secrets (id, user_id, segredo_cifrado, criado_em, atualizado_em)
       VALUES ('m1', 'u1', 'cifrado', ?, ?)`,
      [AGORA, AGORA],
    );
    db.run(
      `INSERT INTO mfa_recovery_codes (id, user_id, codigo_hash, criado_em)
       VALUES ('r1', 'u1', 'h3', ?)`,
      [AGORA],
    );

    db.run("DELETE FROM users WHERE id = 'u1'");
    assert.equal(db.query('SELECT 1 FROM sessions').length, 0);
    assert.equal(db.query('SELECT 1 FROM password_reset_tokens').length, 0);
    assert.equal(db.query('SELECT 1 FROM mfa_secrets').length, 0);
    assert.equal(db.query('SELECT 1 FROM mfa_recovery_codes').length, 0);
    db.close();
  });

  test('cada usuário tem no máximo um segredo de MFA', () => {
    const db = bancoMigrado();
    comUsuario(db);
    const inserir = (id: string) =>
      db.run(
        `INSERT INTO mfa_secrets (id, user_id, segredo_cifrado, criado_em, atualizado_em)
         VALUES (?, 'u1', 'cifrado', ?, ?)`,
        [id, AGORA, AGORA],
      );
    inserir('m1');
    assert.throws(() => inserir('m2'), /UNIQUE/i);
    db.close();
  });

  test('o mesmo código de recuperação não pode ser cadastrado duas vezes', () => {
    const db = bancoMigrado();
    comUsuario(db);
    const inserir = (id: string) =>
      db.run(
        `INSERT INTO mfa_recovery_codes (id, user_id, codigo_hash, criado_em)
         VALUES (?, 'u1', 'mesmo-hash', ?)`,
        [id, AGORA],
      );
    inserir('r1');
    assert.throws(() => inserir('r2'), /UNIQUE/i);
    db.close();
  });

  test('escopo é restrito ao domínio e e-mail inexistente fica sem usuário vinculado', () => {
    const db = bancoMigrado();
    assert.throws(
      () =>
        db.run(
          `INSERT INTO login_attempts (id, email, escopo, sucesso, ocorrido_em)
           VALUES ('t1', 'x@y.invalid', 'INVENTADO', 0, ?)`,
          [AGORA],
        ),
      /CHECK/i,
    );
    db.run(
      `INSERT INTO login_attempts (id, email, escopo, sucesso, motivo, ip, ocorrido_em)
       VALUES ('t2', 'ninguem@fora.invalid', 'CLIENTE', 0, 'credencial_invalida', '::1', ?)`,
      [AGORA],
    );
    const t = db.one<{ user_id: string | null }>("SELECT user_id FROM login_attempts WHERE id = 't2'");
    assert.equal(t?.user_id, null);
    db.close();
  });

  test('apagar o usuário preserva a tentativa de login e solta o vínculo', () => {
    const db = bancoMigrado();
    comUsuario(db);
    db.run(
      `INSERT INTO login_attempts (id, email, escopo, user_id, sucesso, ocorrido_em)
       VALUES ('t1', 'u1@teste.invalid', 'CLIENTE', 'u1', 1, ?)`,
      [AGORA],
    );
    db.run("DELETE FROM users WHERE id = 'u1'");
    const t = db.one<{ email: string; user_id: string | null }>(
      "SELECT email, user_id FROM login_attempts WHERE id = 't1'",
    );
    assert.equal(t?.email, 'u1@teste.invalid');
    assert.equal(t?.user_id, null);
    db.close();
  });
});
