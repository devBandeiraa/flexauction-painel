/**
 * Migração 012 — os três atalhos que sobraram em `011_clientes.sql`.
 *
 * Cada teste aqui é um atalho que a revisão independente da tarefa 3.8 abriu à
 * mão e que agora tem de estar fechado: reusar linha antiga de histórico para
 * mudar estado, nascer num estado pronto por `INSERT`, e trocar o estado de uma
 * linha existente com `INSERT OR REPLACE`, que não dispara gatilho de UPDATE.
 *
 * O caso 1 é o que mais importa: ele passava, não gravava nada, recuava
 * `status_em` e deixava o histórico contradizendo o estado.
 */
import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { bancoMigrado } from '../ajuda/banco.ts';
import type { Banco } from '../../lib/db/driver.ts';

const T = (hora: number): string =>
  `2026-11-26T${String(hora).padStart(2, '0')}:00:00.000Z`;

function bancoComCliente(): Banco {
  const db = bancoMigrado();
  db.run(
    `INSERT INTO organizations (id, razao_social, cnpj, status, status_em, cliente_desde, criado_em, atualizado_em)
     VALUES ('org_a', 'Alfa Leilões Ltda', '11111111000191', 'PROSPECT', ?, ?, ?, ?)`,
    [T(12), T(12), T(12), T(12)],
  );
  return db;
}

/** Transição legítima: histórico primeiro, UPDATE depois, tempo para frente. */
function transitar(db: Banco, de: string, para: string, hora: number, motivo?: string): void {
  db.run(
    `INSERT INTO organization_status_transicoes
       (id, organization_id, de, para, motivo, ocorrido_em, criado_em)
     VALUES (?, 'org_a', ?, ?, ?, ?, ?)`,
    [`ost_${de}_${para}_${hora}`, de, para, motivo ?? null, T(hora), T(hora)],
  );
  db.run('UPDATE organizations SET status = ?, status_em = ? WHERE id = ?', [para, T(hora), 'org_a']);
}

/** Leva o cliente a ATIVO tendo passado por uma suspensão e voltado. */
function comHistoricoDeSuspensao(db: Banco): void {
  transitar(db, 'PROSPECT', 'EM_IMPLANTACAO', 13);
  transitar(db, 'EM_IMPLANTACAO', 'ATIVO', 14);
  transitar(db, 'ATIVO', 'SUSPENSO', 15, 'Inadimplência.');
  transitar(db, 'SUSPENSO', 'ATIVO', 16);
}

function status(db: Banco): { status: string; status_em: string } {
  const linha = db.one<{ status: string; status_em: string }>(
    "SELECT status, status_em FROM organizations WHERE id = 'org_a'",
  );
  assert.ok(linha);
  return linha;
}

function contarHistorico(db: Banco): number {
  return db.one<{ n: number }>('SELECT COUNT(*) AS n FROM organization_status_transicoes')?.n ?? 0;
}

describe('012 — atalho 1: reuso de linha antiga de histórico', () => {
  test('o UPDATE que reaproveita transição passada é recusado', () => {
    const db = bancoComCliente();
    comHistoricoDeSuspensao(db);
    assert.equal(status(db).status, 'ATIVO');
    const antes = contarHistorico(db);

    // Existe no passado `ATIVO -> SUSPENSO @15h`. Em 011 este UPDATE passava:
    // suspendia o cliente, recuava `status_em` e não gravava linha nenhuma.
    assert.throws(
      () =>
        db.run("UPDATE organizations SET status = 'SUSPENSO', status_em = ? WHERE id = 'org_a'", [
          T(15),
        ]),
      /status_em posterior|organization_status_transicoes/,
    );
    assert.equal(status(db).status, 'ATIVO', 'o cliente continua ativo');
    assert.equal(status(db).status_em, T(16), 'e a data do estado não recuou');
    assert.equal(contarHistorico(db), antes, 'nenhuma linha nova — e nenhuma mudança');
  });

  test('a mesma suspensão, com linha nova e tempo para frente, passa', () => {
    const db = bancoComCliente();
    comHistoricoDeSuspensao(db);
    transitar(db, 'ATIVO', 'SUSPENSO', 17, 'Inadimplência de novo.');
    assert.equal(status(db).status, 'SUSPENSO');
    assert.equal(status(db).status_em, T(17));
    assert.equal(contarHistorico(db), 5);
  });

  test('UPDATE sem gravar status_em é recusado', () => {
    const db = bancoComCliente();
    db.run(
      `INSERT INTO organization_status_transicoes
         (id, organization_id, de, para, ocorrido_em, criado_em)
       VALUES ('ost_1', 'org_a', 'PROSPECT', 'EM_IMPLANTACAO', ?, ?)`,
      [T(13), T(13)],
    );
    assert.throws(() =>
      db.run("UPDATE organizations SET status = 'EM_IMPLANTACAO' WHERE id = 'org_a'"),
    );
    assert.equal(status(db).status, 'PROSPECT');
  });

  test('duas transições no mesmo instante: a segunda é recusada', () => {
    const db = bancoComCliente();
    transitar(db, 'PROSPECT', 'EM_IMPLANTACAO', 13);
    // Empate de milissegundo deixava duas linhas casando com o mesmo
    // `status_em`, e aí qual delas explicava o estado era indefinido.
    db.run(
      `INSERT INTO organization_status_transicoes
         (id, organization_id, de, para, ocorrido_em, criado_em)
       VALUES ('ost_empate', 'org_a', 'EM_IMPLANTACAO', 'ATIVO', ?, ?)`,
      [T(13), T(13)],
    );
    assert.throws(() =>
      db.run("UPDATE organizations SET status = 'ATIVO', status_em = ? WHERE id = 'org_a'", [T(13)]),
    );
    assert.equal(status(db).status, 'EM_IMPLANTACAO');
  });

  test('a primeira transição de organização com status_em nulo passa', () => {
    const db = bancoComCliente();
    // Organização anterior à 011 pode ter chegado com `status_em` nulo; a
    // comparação usa COALESCE para que a primeira mudança não fique travada.
    db.run("UPDATE organizations SET status_em = NULL WHERE id = 'org_a'");
    transitar(db, 'PROSPECT', 'EM_IMPLANTACAO', 13);
    assert.equal(status(db).status, 'EM_IMPLANTACAO');
  });
});

describe('012 — atalho 2: nascer num estado pronto', () => {
  test('organização não nasce em implantação, ativa, suspensa nem encerrada', () => {
    const db = bancoMigrado();
    for (const status of ['EM_IMPLANTACAO', 'ATIVO', 'SUSPENSO', 'ENCERRADO']) {
      assert.throws(
        () =>
          db.run(
            `INSERT INTO organizations (id, razao_social, status, status_em, criado_em, atualizado_em)
             VALUES (?, 'Atalho', ?, ?, ?, ?)`,
            [`org_${status}`, status, T(12), T(12), T(12)],
          ),
        /nasce PROSPECT/,
        `organização nascendo ${status} tem de ser recusada`,
      );
    }
    assert.equal(db.one<{ n: number }>('SELECT COUNT(*) AS n FROM organizations')?.n, 0);
  });

  test('nascer PROSPECT passa, e é o padrão da coluna', () => {
    const db = bancoMigrado();
    db.run(
      `INSERT INTO organizations (id, razao_social, criado_em, atualizado_em)
       VALUES ('org_novo', 'Nova', ?, ?)`,
      [T(12), T(12)],
    );
    assert.equal(
      db.one<{ status: string }>("SELECT status FROM organizations WHERE id = 'org_novo'")?.status,
      'PROSPECT',
    );
  });
});

describe('012 — atalho 3: INSERT OR REPLACE', () => {
  test('substituir a linha não troca o estado por fora do histórico', () => {
    const db = bancoComCliente();
    comHistoricoDeSuspensao(db);
    // REPLACE apaga e insere, então não dispara gatilho de UPDATE nenhum. O
    // gatilho de INSERT é quem o barra, porque a linha substituta também nasce.
    assert.throws(
      () =>
        db.run(
          `INSERT OR REPLACE INTO organizations
             (id, razao_social, cnpj, status, status_em, criado_em, atualizado_em)
           VALUES ('org_a', 'Alfa Leilões Ltda', '11111111000191', 'ATIVO', ?, ?, ?)`,
          [T(20), T(12), T(20)],
        ),
      /nasce PROSPECT/,
    );
    assert.equal(status(db).status, 'ATIVO', 'o estado é o que o histórico explica');
    assert.equal(status(db).status_em, T(16));
    assert.equal(contarHistorico(db), 4);
  });
});

describe('012 — índice do contato', () => {
  test('o índice por organização cobre a linha excluída também', () => {
    const db = bancoComCliente();
    const indice = db.one<{ sql: string | null }>(
      "SELECT sql FROM sqlite_master WHERE type = 'index' AND name = 'idx_organization_contatos_org'",
    );
    assert.ok(indice, 'o índice tem de existir');
    assert.ok(
      !(indice.sql ?? '').includes('WHERE'),
      'índice parcial não serve o ON DELETE CASCADE, que varre inclusive o excluído',
    );
  });
});
