import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { bancoMigrado } from '../ajuda/banco.ts';

const AGORA = '2026-11-25T12:00:00.000Z';

describe('migração 003_auditoria', () => {
  test('a tabela tem autor, data/hora, origem, valor anterior e valor novo', () => {
    const db = bancoMigrado();
    const colunas = db
      .query<{ name: string }>("SELECT name FROM pragma_table_info('audit_log')")
      .map((l) => l.name);
    for (const esperada of [
      'ator_user_id',
      'ator_email',
      'ocorrido_em',
      'origem_area',
      'origem_ip',
      'origem_user_agent',
      'organization_id',
      'acao',
      'entidade',
      'entidade_id',
      'campo',
      'valor_anterior',
      'valor_novo',
    ]) {
      assert.ok(colunas.includes(esperada), `falta a coluna ${esperada}`);
    }
    db.close();
  });

  test('registro de alteração guarda os dois valores', () => {
    const db = bancoMigrado();
    db.run(
      `INSERT INTO audit_log
         (id, ator_email, ocorrido_em, origem_area, acao, entidade, entidade_id, campo, valor_anterior, valor_novo)
       VALUES ('a1', 'ana@flex.test', ?, 'PAINEL', 'lead.status.alterado', 'leads', 'l1', 'status', 'ENVIADO', 'EM_ANALISE')`,
      [AGORA],
    );
    const linha = db.one<{ valor_anterior: string; valor_novo: string }>(
      "SELECT valor_anterior, valor_novo FROM audit_log WHERE id = 'a1'",
    );
    assert.equal(linha?.valor_anterior, 'ENVIADO');
    assert.equal(linha?.valor_novo, 'EM_ANALISE');
    db.close();
  });

  test('a trilha sobrevive à exclusão do autor, guardando o e-mail', () => {
    const db = bancoMigrado();
    db.run(
      `INSERT INTO users (id, escopo, nome, email, senha_hash, criado_em, atualizado_em)
       VALUES ('u1', 'FLEX', 'Ana', 'ana@flex.test', 'h', ?, ?)`,
      [AGORA, AGORA],
    );
    db.run(
      `INSERT INTO audit_log (id, ator_user_id, ator_email, ocorrido_em, origem_area, acao, entidade)
       VALUES ('a1', 'u1', 'ana@flex.test', ?, 'PAINEL', 'login.sucesso', 'users')`,
      [AGORA],
    );

    db.run("DELETE FROM users WHERE id = 'u1'");
    const linha = db.one<{ ator_user_id: string | null; ator_email: string }>(
      "SELECT ator_user_id, ator_email FROM audit_log WHERE id = 'a1'",
    );
    assert.equal(linha?.ator_user_id, null, 'o vínculo é solto');
    assert.equal(linha?.ator_email, 'ana@flex.test', 'o autor continua identificável');
    db.close();
  });

  test('origem e tipo de ator fora do domínio são recusados', () => {
    const db = bancoMigrado();
    assert.throws(
      () =>
        db.run(
          `INSERT INTO audit_log (id, ocorrido_em, origem_area, acao, entidade)
           VALUES ('a1', ?, 'INVENTADO', 'x', 'y')`,
          [AGORA],
        ),
      /CHECK/i,
    );
    assert.throws(
      () =>
        db.run(
          `INSERT INTO audit_log (id, ator_tipo, ocorrido_em, origem_area, acao, entidade)
           VALUES ('a2', 'ROBOZINHO', ?, 'SISTEMA', 'x', 'y')`,
          [AGORA],
        ),
      /CHECK/i,
    );
    db.close();
  });

  test('evento do sistema e evento anônimo são registráveis sem usuário', () => {
    const db = bancoMigrado();
    db.run(
      `INSERT INTO audit_log (id, ator_tipo, ocorrido_em, origem_area, acao, entidade)
       VALUES ('a1', 'SISTEMA', ?, 'SISTEMA', 'sessao.expirada', 'sessions')`,
      [AGORA],
    );
    db.run(
      `INSERT INTO audit_log (id, ator_tipo, ocorrido_em, origem_area, acao, entidade, detalhe)
       VALUES ('a2', 'ANONIMO', ?, 'PUBLICO', 'login.falha', 'users', '{"motivo":"credencial_invalida"}')`,
      [AGORA],
    );
    assert.equal(db.query('SELECT 1 FROM audit_log').length, 2);
    db.close();
  });

  test('a trilha fica com a organização do dado tocado, e NULL em evento interno', () => {
    const db = bancoMigrado();
    db.run(
      `INSERT INTO organizations (id, razao_social, criado_em, atualizado_em)
       VALUES ('o1', 'Alfa', ?, ?)`,
      [AGORA, AGORA],
    );
    db.run(
      `INSERT INTO audit_log (id, organization_id, ocorrido_em, origem_area, acao, entidade)
       VALUES ('a1', 'o1', ?, 'CENTRAL', 'cadastro.alterado', 'organizations')`,
      [AGORA],
    );
    db.run(
      `INSERT INTO audit_log (id, ocorrido_em, origem_area, acao, entidade)
       VALUES ('a2', ?, 'PAINEL', 'permissao.alterada', 'memberships')`,
      [AGORA],
    );
    assert.equal(
      db.query("SELECT 1 FROM audit_log WHERE organization_id = 'o1'").length,
      1,
      'consulta por cliente só traz o evento do cliente',
    );
    db.close();
  });
});
