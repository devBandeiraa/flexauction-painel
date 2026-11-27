/**
 * Migração 016_documento_por_cadastro — o cadastro entra na chave do dossiê.
 *
 * `idx_documentos_unico` passou a incluir `coalesce(lead_id, '')` (D-262). São
 * três regras, e as três têm de valer sem ajuda da aplicação: dois cadastros da
 * mesma empresa podem ter cada um o seu dossiê do mesmo tipo; o **mesmo**
 * cadastro não pode ter dois; e o dossiê sem cadastro também tem vaga única,
 * porque `NULL` não colide com `NULL` em índice do SQLite e o `coalesce` é
 * justamente o que fecha esse furo.
 */
import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { bancoMigrado } from '../ajuda/banco.ts';
import type { Banco } from '../../lib/db/driver.ts';

const AGORA = '2026-11-25T12:00:00.000Z';

function bancoComDoisCadastros(): Banco {
  const db = bancoMigrado();
  db.run(
    `INSERT INTO organizations (id, razao_social, cnpj, criado_em, atualizado_em)
     VALUES ('org_a', 'Alfa Leilões Ltda', '11111111000191', ?, ?)`,
    [AGORA, AGORA],
  );
  db.run(
    `INSERT INTO leads (id, organization_id, status, status_em, razao_social, cnpj, enviado_em, protocolo,
                        motivo_perda_id, criado_em, atualizado_em)
     VALUES ('led_1', 'org_a', 'PERDIDO', ?, 'Alfa Leilões Ltda', '11111111000191', ?, 'FX-2026-AAAA11', 'mpd_concorrente', ?, ?)`,
    [AGORA, AGORA, AGORA, AGORA],
  );
  db.run(
    `INSERT INTO leads (id, organization_id, status, status_em, razao_social, cnpj, criado_em, atualizado_em)
     VALUES ('led_2', 'org_a', 'RASCUNHO', ?, 'Alfa Leilões Ltda', '11111111000191', ?, ?)`,
    [AGORA, AGORA, AGORA],
  );
  return db;
}

function inserirDossie(db: Banco, id: string, lead: string | null, titulo: string | null): void {
  db.run(
    `INSERT INTO documentos (id, organization_id, lead_id, tipo_documento_id, titulo,
                             criado_em, atualizado_em)
     VALUES (?, 'org_a', ?, 'tpd_cartao_cnpj', ?, ?, ?)`,
    [id, lead, titulo, AGORA, AGORA],
  );
}

describe('migração 016_documento_por_cadastro', () => {
  test('cada cadastro tem o próprio dossiê do mesmo tipo', () => {
    const db = bancoComDoisCadastros();
    inserirDossie(db, 'doc_1', 'led_1', null);
    inserirDossie(db, 'doc_2', 'led_2', null);
    assert.equal(db.query('SELECT id FROM documentos').length, 2);
    db.close();
  });

  test('o mesmo cadastro não pode ter dois dossiês do mesmo tipo e título', () => {
    const db = bancoComDoisCadastros();
    inserirDossie(db, 'doc_1', 'led_2', null);
    assert.throws(() => inserirDossie(db, 'doc_2', 'led_2', null), /UNIQUE/i);
    // Com título distinto passa, como em 008: é assim que dois dossiês do
    // mesmo tipo coexistem no mesmo cadastro.
    inserirDossie(db, 'doc_3', 'led_2', 'Segunda via');
    db.close();
  });

  test('o dossiê sem cadastro também tem vaga única', () => {
    const db = bancoComDoisCadastros();
    inserirDossie(db, 'doc_1', null, null);
    assert.throws(() => inserirDossie(db, 'doc_2', null, null), /UNIQUE/i);
    db.close();
  });

  test('dossiê excluído libera a vaga do cadastro', () => {
    const db = bancoComDoisCadastros();
    inserirDossie(db, 'doc_1', 'led_2', null);
    db.run('UPDATE documentos SET excluido_em = ? WHERE id = ?', [AGORA, 'doc_1']);
    inserirDossie(db, 'doc_2', 'led_2', null);
    db.close();
  });
});
