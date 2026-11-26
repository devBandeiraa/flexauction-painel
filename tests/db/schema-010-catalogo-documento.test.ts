/**
 * Migração 010_catalogo_documento — a permissão de configurar a lista de
 * documentos exigidos (tarefa 3.7, seções 4.4 e 6.6).
 *
 * A migração é curta e a garantia que ela precisa dar é exatamente uma: a
 * permissão existe, é de Painel e chega a **um** papel. Dois erros fáceis
 * seriam esquecer o vínculo (ninguém no sistema configuraria o catálogo,
 * porque o `SELECT` que semeia o administrador master em `001_base.sql` já
 * rodou) e vinculá-la demais (suporte e técnico passariam a mudar a exigência
 * documental de toda a base).
 */
import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { bancoMigrado } from '../ajuda/banco.ts';
import { PERMISSAO_CATALOGO } from '../../lib/documentos/catalogo.ts';

const SQL = readFileSync('migrations/010_catalogo_documento.sql', 'utf8');

describe('migração 010_catalogo_documento', () => {
  test('a permissão existe e é de Painel', () => {
    const db = bancoMigrado();
    const linha = db.one<{ chave: string; area: string; descricao: string }>(
      'SELECT chave, area, descricao FROM permissions WHERE chave = ?',
      [PERMISSAO_CATALOGO],
    );
    assert.ok(linha, 'a permissão do catálogo tem de estar no banco');
    assert.equal(linha.area, 'PAINEL');
    assert.ok(linha.descricao.length > 20, 'a descrição é lida na tela de permissões');
    db.close();
  });

  test('só o administrador master a exerce', () => {
    const db = bancoMigrado();
    const papeis = db
      .query<{ chave: string }>(
        `SELECT r.chave FROM role_permissions rp
           JOIN roles r ON r.id = rp.role_id
           JOIN permissions p ON p.id = rp.permission_id
          WHERE p.chave = ?
          ORDER BY r.chave`,
        [PERMISSAO_CATALOGO],
      )
      .map((l) => l.chave);
    assert.deepEqual(papeis, ['ADMIN_MASTER']);
    db.close();
  });

  test('a migração não cria nem altera tabela', () => {
    // Se um dia precisar de coluna, ela vem em migração própria: esta existe
    // para registrar que o catálogo de `008` já bastava.
    assert.doesNotMatch(SQL, /CREATE TABLE|ALTER TABLE|DROP /i);
  });
});
