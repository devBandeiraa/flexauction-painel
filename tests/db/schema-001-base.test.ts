import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { bancoMigrado } from '../ajuda/banco.ts';

const AGORA = '2026-11-25T12:00:00.000Z';

function tabelas(db: ReturnType<typeof bancoMigrado>): string[] {
  return db
    .query<{ name: string }>("SELECT name FROM sqlite_master WHERE type = 'table' ORDER BY name")
    .map((l) => l.name);
}

function permissoesDoPapel(db: ReturnType<typeof bancoMigrado>, chaveDoPapel: string): string[] {
  return db
    .query<{ chave: string }>(
      `SELECT p.chave
         FROM role_permissions rp
         JOIN roles r ON r.id = rp.role_id
         JOIN permissions p ON p.id = rp.permission_id
        WHERE r.chave = ?
        ORDER BY p.chave`,
      [chaveDoPapel],
    )
    .map((l) => l.chave);
}

describe('migração 001_base', () => {
  test('cria as tabelas da seção 10 previstas para a fase 1', () => {
    const db = bancoMigrado();
    for (const esperada of [
      'organizations',
      'users',
      'memberships',
      'roles',
      'permissions',
      'role_permissions',
    ]) {
      assert.ok(tabelas(db).includes(esperada), `falta a tabela ${esperada}`);
    }
    db.close();
  });

  test('os cinco papéis da equipe Flex e os cinco perfis do cliente existem', () => {
    const db = bancoMigrado();
    const flex = db
      .query<{ chave: string }>("SELECT chave FROM roles WHERE escopo = 'FLEX' ORDER BY chave")
      .map((l) => l.chave);
    assert.deepEqual(flex, ['ADMIN_MASTER', 'COMERCIAL', 'FINANCEIRO', 'SUPORTE', 'TECNICO']);

    const cliente = db
      .query<{ chave: string }>("SELECT chave FROM roles WHERE escopo = 'CLIENTE' ORDER BY chave")
      .map((l) => l.chave);
    assert.deepEqual(cliente, [
      'CLIENTE_ADMIN',
      'CLIENTE_CONSULTA',
      'CLIENTE_FINANCEIRO',
      'CLIENTE_REPRESENTANTE_LEGAL',
      'CLIENTE_TECNICO',
    ]);
    db.close();
  });

  test('suporte e técnico não recebem preço nem documento sensível (seção 6.6)', () => {
    const db = bancoMigrado();
    for (const papel of ['SUPORTE', 'TECNICO']) {
      const permissoes = permissoesDoPapel(db, papel);
      assert.ok(!permissoes.includes('preco.ler'), `${papel} não pode ver preço`);
      assert.ok(
        !permissoes.includes('documento.sensivel.ler'),
        `${papel} não pode abrir documento sensível`,
      );
    }
    db.close();
  });

  test('admin master recebe toda permissão de Painel', () => {
    const db = bancoMigrado();
    const doPainel = db
      .query<{ chave: string }>(
        "SELECT chave FROM permissions WHERE area IN ('PAINEL', 'AMBAS') ORDER BY chave",
      )
      .map((l) => l.chave);
    assert.deepEqual(permissoesDoPapel(db, 'ADMIN_MASTER'), doPainel);
    assert.ok(doPainel.includes('auditoria.ler'));
    assert.ok(doPainel.includes('permissao.gerenciar'));
    db.close();
  });

  test('nenhum perfil de cliente recebe permissão exclusiva do Painel', () => {
    const db = bancoMigrado();
    const vazamentos = db.query<{ chave: string; papel: string }>(
      `SELECT p.chave, r.chave AS papel
         FROM role_permissions rp
         JOIN roles r ON r.id = rp.role_id
         JOIN permissions p ON p.id = rp.permission_id
        WHERE r.escopo = 'CLIENTE' AND p.area = 'PAINEL'`,
    );
    assert.deepEqual(vazamentos, []);
    db.close();
  });

  test('nenhum papel da Flex recebe permissão exclusiva da Central', () => {
    const db = bancoMigrado();
    const vazamentos = db.query(
      `SELECT p.chave
         FROM role_permissions rp
         JOIN roles r ON r.id = rp.role_id
         JOIN permissions p ON p.id = rp.permission_id
        WHERE r.escopo = 'FLEX' AND p.area = 'CENTRAL'`,
    );
    assert.deepEqual(vazamentos, []);
    db.close();
  });

  test('e-mail de usuário é único na plataforma', () => {
    const db = bancoMigrado();
    const inserir = (id: string, escopo: string, email: string) =>
      db.run(
        `INSERT INTO users (id, escopo, nome, email, senha_hash, criado_em, atualizado_em)
         VALUES (?, ?, 'Teste', ?, 'x', ?, ?)`,
        [id, escopo, email, AGORA, AGORA],
      );

    inserir('u1', 'FLEX', 'alguem@flex.test');
    assert.throws(() => inserir('u2', 'CLIENTE', 'alguem@flex.test'), /UNIQUE/i);
    db.close();
  });

  test('escopo e status fora do domínio são recusados pelo banco', () => {
    const db = bancoMigrado();
    assert.throws(
      () =>
        db.run(
          `INSERT INTO users (id, escopo, nome, email, senha_hash, criado_em, atualizado_em)
           VALUES ('u9', 'OUTRO', 'X', 'x@x.test', 'h', ?, ?)`,
          [AGORA, AGORA],
        ),
      /CHECK/i,
    );
    assert.throws(
      () =>
        db.run(
          `INSERT INTO organizations (id, razao_social, status, criado_em, atualizado_em)
           VALUES ('o9', 'X', 'INVENTADO', ?, ?)`,
          [AGORA, AGORA],
        ),
      // Desde `012_estado_cliente_sem_atalho.sql` quem recusa primeiro é o
      // gatilho de nascimento, que só aceita `PROSPECT` — barreira mais alta
      // que o `CHECK`, e por isso a mensagem mudou. O estado inventado
      // continua recusado, que é o que este teste cobra.
      /CHECK|nasce PROSPECT/i,
    );
    db.close();
  });

  test('um vínculo ativo por usuário em cada organização; revogado libera novo', () => {
    const db = bancoMigrado();
    db.run(
      `INSERT INTO organizations (id, razao_social, criado_em, atualizado_em)
       VALUES ('o1', 'Alfa Leilões', ?, ?)`,
      [AGORA, AGORA],
    );
    db.run(
      `INSERT INTO users (id, escopo, nome, email, senha_hash, criado_em, atualizado_em)
       VALUES ('u1', 'CLIENTE', 'Ana', 'ana@alfa.test', 'h', ?, ?)`,
      [AGORA, AGORA],
    );
    const vincular = (id: string, revogado: string | null) =>
      db.run(
        `INSERT INTO memberships (id, user_id, organization_id, role_id, criado_em, atualizado_em, revogado_em)
         VALUES (?, 'u1', 'o1', 'rol_cli_admin', ?, ?, ?)`,
        [id, AGORA, AGORA, revogado],
      );

    vincular('m1', null);
    assert.throws(() => vincular('m2', null), /UNIQUE/i);

    db.run("UPDATE memberships SET revogado_em = ? WHERE id = 'm1'", [AGORA]);
    vincular('m3', null);
    assert.equal(
      db.query("SELECT 1 FROM memberships WHERE revogado_em IS NULL AND user_id = 'u1'").length,
      1,
    );
    db.close();
  });

  test('CNPJ é único quando informado e livre quando ausente', () => {
    const db = bancoMigrado();
    const inserir = (id: string, cnpj: string | null) =>
      db.run(
        `INSERT INTO organizations (id, razao_social, cnpj, criado_em, atualizado_em)
         VALUES (?, 'X', ?, ?, ?)`,
        [id, cnpj, AGORA, AGORA],
      );

    inserir('o1', '12345678000190');
    assert.throws(() => inserir('o2', '12345678000190'), /UNIQUE/i);
    inserir('o3', null);
    inserir('o4', null);
    db.close();
  });
});

describe('unicidade de e-mail', () => {
  // A unicidade era sobre a coluna crua, enquanto toda consulta de
  // autenticação filtra por `lower(email)` e pega a primeira linha sem ordem
  // definida: duas variantes de caixa deixariam indeterminado qual conta
  // autentica e qual recebe o link de redefinição. A migração 005 fecha isso
  // antes de existir autocadastro (fase 2).
  test('variante de caixa do mesmo endereço é recusada', () => {
    const db = bancoMigrado();
    const agora = '2026-11-25T12:00:00.000Z';
    db.run(
      `INSERT INTO users (id, escopo, nome, email, senha_hash, criado_em, atualizado_em)
       VALUES ('u1', 'FLEX', 'Ana', 'ana@flex.test', 'h', ?, ?)`,
      [agora, agora],
    );
    assert.throws(
      () =>
        db.run(
          `INSERT INTO users (id, escopo, nome, email, senha_hash, criado_em, atualizado_em)
           VALUES ('u2', 'FLEX', 'Outra', 'Ana@Flex.TEST', 'h', ?, ?)`,
          [agora, agora],
        ),
      /UNIQUE|constraint/i,
    );
    db.close();
  });
});
