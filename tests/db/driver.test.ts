import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { abrirBanco } from '../../lib/db/driver.ts';

function bancoDeTeste() {
  const db = abrirBanco(':memory:');
  db.exec(`
    CREATE TABLE pai (id INTEGER PRIMARY KEY, nome TEXT NOT NULL);
    CREATE TABLE filho (
      id INTEGER PRIMARY KEY,
      pai_id INTEGER NOT NULL REFERENCES pai(id),
      nome TEXT NOT NULL
    );
  `);
  return db;
}

describe('driver de banco', () => {
  test('run devolve linhas alteradas e último id', () => {
    const db = bancoDeTeste();
    const r = db.run('INSERT INTO pai (nome) VALUES (?)', ['Alfa']);
    assert.equal(r.alteradas, 1);
    assert.equal(r.ultimoId, 1);
    db.close();
  });

  test('query devolve lista e one devolve primeira linha ou null', () => {
    const db = bancoDeTeste();
    db.run('INSERT INTO pai (nome) VALUES (?)', ['Alfa']);
    db.run('INSERT INTO pai (nome) VALUES (?)', ['Beta']);

    const todos = db.query<{ id: number; nome: string }>('SELECT * FROM pai ORDER BY id');
    assert.equal(todos.length, 2);
    assert.equal(todos[0]?.nome, 'Alfa');

    const um = db.one<{ nome: string }>('SELECT * FROM pai WHERE nome = ?', ['Beta']);
    assert.equal(um?.nome, 'Beta');

    assert.equal(db.one('SELECT * FROM pai WHERE nome = ?', ['Gama']), null);
    db.close();
  });

  test('aceita parâmetros nomeados', () => {
    const db = bancoDeTeste();
    db.run('INSERT INTO pai (nome) VALUES (:nome)', { nome: 'Alfa' });
    const um = db.one<{ nome: string }>('SELECT * FROM pai WHERE nome = :nome', { nome: 'Alfa' });
    assert.equal(um?.nome, 'Alfa');
    db.close();
  });

  test('PRAGMA foreign_keys está ligada: chave estrangeira inválida falha', () => {
    const db = bancoDeTeste();
    assert.equal(db.one<{ foreign_keys: number }>('PRAGMA foreign_keys')?.foreign_keys, 1);
    assert.throws(
      () => db.run('INSERT INTO filho (pai_id, nome) VALUES (?, ?)', [999, 'orfao']),
      /FOREIGN KEY/i,
    );
    db.close();
  });

  test('transacao confirma em sucesso', () => {
    const db = bancoDeTeste();
    const id = db.transacao(() => db.run('INSERT INTO pai (nome) VALUES (?)', ['Alfa']).ultimoId);
    assert.equal(db.query('SELECT * FROM pai').length, 1);
    assert.equal(id, 1);
    db.close();
  });

  test('transacao desfaz tudo em erro', () => {
    const db = bancoDeTeste();
    assert.throws(() => {
      db.transacao(() => {
        db.run('INSERT INTO pai (nome) VALUES (?)', ['Alfa']);
        throw new Error('falha no meio da transação');
      });
    }, /falha no meio/);
    assert.equal(db.query('SELECT * FROM pai').length, 0);
    db.close();
  });

  test('transacao aninhada desfaz só o bloco interno', () => {
    const db = bancoDeTeste();
    db.transacao(() => {
      db.run('INSERT INTO pai (nome) VALUES (?)', ['externo']);
      try {
        db.transacao(() => {
          db.run('INSERT INTO pai (nome) VALUES (?)', ['interno']);
          throw new Error('falha interna');
        });
      } catch {
        // tratado de propósito: o bloco externo precisa sobreviver
      }
    });
    const nomes = db.query<{ nome: string }>('SELECT nome FROM pai').map((l) => l.nome);
    assert.deepEqual(nomes, ['externo']);
    db.close();
  });
});
