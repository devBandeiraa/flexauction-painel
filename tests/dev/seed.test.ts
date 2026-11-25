import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { bancoMigrado } from '../ajuda/banco.ts';
import {
  EMAIL_ALFA,
  EMAIL_BETA,
  EMAIL_FLEX,
  ORG_ALFA,
  ORG_BETA,
  USUARIO_ALFA,
  USUARIO_FLEX,
  semear,
} from '../../lib/dev/seed.ts';
import { verificarSenha } from '../../lib/auth/password.ts';
import { AcessoCruzadoError, contextoDaSessao, escopoDeDados } from '../../lib/tenant/contexto.ts';
import { criarSessao } from '../../lib/auth/sessao.ts';
import { mfaObrigatorioPara, estadoMfa } from '../../lib/auth/mfa.ts';

const T0 = new Date('2026-11-25T12:00:00.000Z');

describe('seed de desenvolvimento', () => {
  test('cria o admin master da Flex e duas organizações com um usuário cada', () => {
    const db = bancoMigrado();
    const r = semear(db, T0);

    assert.equal(r.contas.length, 3);
    const emails = r.contas.map((c) => c.email).sort();
    assert.deepEqual(emails, [EMAIL_ALFA, EMAIL_BETA, EMAIL_FLEX].sort());

    const orgs = db.query<{ id: string }>('SELECT id FROM organizations ORDER BY id');
    assert.deepEqual(
      orgs.map((o) => o.id),
      [ORG_ALFA, ORG_BETA],
    );

    // Um usuário por organização, e o da Flex sem organização nenhuma.
    const vinculos = db.query<{ organization_id: string | null; total: number }>(
      'SELECT organization_id, COUNT(*) AS total FROM memberships GROUP BY organization_id',
    );
    for (const v of vinculos) assert.equal(v.total, 1, `vínculos demais em ${v.organization_id}`);
    db.close();
  });

  test('a senha das contas é a de SEED_SENHA quando definida', () => {
    const anterior = process.env.SEED_SENHA;
    process.env.SEED_SENHA = 'SenhaDeDesenvolvimento#2026';
    try {
      const db = bancoMigrado();
      const r = semear(db, T0);
      assert.equal(r.senhaSorteada, false);

      const usuario = db.one<{ senha_hash: string }>('SELECT senha_hash FROM users WHERE id = ?', [
        USUARIO_FLEX,
      ]);
      assert.ok(usuario);
      assert.equal(verificarSenha('SenhaDeDesenvolvimento#2026', usuario.senha_hash).ok, true);
      assert.equal(verificarSenha('outra', usuario.senha_hash).ok, false);
      db.close();
    } finally {
      if (anterior === undefined) delete process.env.SEED_SENHA;
      else process.env.SEED_SENHA = anterior;
    }
  });

  test('sem SEED_SENHA a senha é sorteada, não embutida no código', () => {
    const anterior = process.env.SEED_SENHA;
    delete process.env.SEED_SENHA;
    try {
      const a = semear(bancoMigrado(), T0);
      const b = semear(bancoMigrado(), T0);
      assert.equal(a.senhaSorteada, true);
      assert.notEqual(a.senha, b.senha, 'senha sorteada não pode repetir entre execuções');
      assert.ok(a.senha.length >= 12);
    } finally {
      if (anterior !== undefined) process.env.SEED_SENHA = anterior;
    }
  });

  test('nenhuma senha de exemplo está escrita no código do seed', async () => {
    const { readFile } = await import('node:fs/promises');
    const fonte = await readFile('lib/dev/seed.ts', 'utf8');
    assert.ok(!/SEED_SENHA\s*\|\|\s*['"]/.test(fonte), 'senha padrão embutida');
    assert.ok(!/senha\s*=\s*['"][^'"]{6,}['"]/i.test(fonte), 'senha literal no código');
  });

  test('rodar duas vezes não duplica nem sobrescreve', () => {
    const db = bancoMigrado();
    semear(db, T0);
    const hashAntes = db.one<{ senha_hash: string }>('SELECT senha_hash FROM users WHERE id = ?', [
      USUARIO_FLEX,
    ])?.senha_hash;

    const segunda = semear(db, T0);
    assert.equal(segunda.mantidos.length, 5, 'duas organizações e três usuários mantidos');

    const totais = db.one<{ orgs: number; usuarios: number; vinculos: number }>(
      `SELECT (SELECT COUNT(*) FROM organizations) AS orgs,
              (SELECT COUNT(*) FROM users) AS usuarios,
              (SELECT COUNT(*) FROM memberships) AS vinculos`,
    );
    // O driver devolve linha sem protótipo; o espalhamento compara só os dados.
    assert.deepEqual({ ...totais }, { orgs: 2, usuarios: 3, vinculos: 3 });

    const hashDepois = db.one<{ senha_hash: string }>('SELECT senha_hash FROM users WHERE id = ?', [
      USUARIO_FLEX,
    ])?.senha_hash;
    assert.equal(hashDepois, hashAntes, 'o seed não troca a senha de quem já existe');
    db.close();
  });

  test('nenhuma organização nasce ATIVA: cadastro não é contratação', () => {
    const db = bancoMigrado();
    semear(db, T0);
    const status = db
      .query<{ id: string; status: string }>('SELECT id, status FROM organizations')
      .map((o) => o.status);
    assert.ok(!status.includes('ATIVO'), 'nenhuma empresa semeada pode nascer ativa');
    db.close();
  });

  test('o MFA do admin master fica obrigatório e pendente de inscrição', () => {
    const db = bancoMigrado();
    semear(db, T0);
    assert.equal(mfaObrigatorioPara(db, USUARIO_FLEX), true);
    const estado = estadoMfa(db, USUARIO_FLEX);
    assert.equal(estado.confirmado, false, 'o seed não fabrica segredo de MFA');
    db.close();
  });

  test('a massa serve ao teste de isolamento: cada cliente só vê a própria empresa', () => {
    const db = bancoMigrado();
    semear(db, T0);
    const { sessao } = criarSessao(
      db,
      { userId: USUARIO_ALFA, escopo: 'CLIENTE', organizationId: ORG_ALFA },
      T0,
    );
    const ctx = contextoDaSessao(db, sessao);
    assert.equal(ctx.organizationId, ORG_ALFA);
    // Pedir a outra empresa é acesso cruzado, mesmo com o id correto em mãos.
    assert.throws(() => escopoDeDados(ctx, ORG_BETA), AcessoCruzadoError);
    assert.equal(escopoDeDados(ctx, ORG_ALFA), ORG_ALFA);
    db.close();
  });

  test('o seed recusa rodar em produção', () => {
    const anterior = process.env.NODE_ENV;
    const db = bancoMigrado();
    try {
      definirNodeEnv('production');
      assert.throws(() => semear(db, T0), /não roda em produção/);
      assert.equal(
        db.one<{ total: number }>('SELECT COUNT(*) AS total FROM users')?.total,
        0,
        'nada deve ser gravado quando o seed recusa',
      );
    } finally {
      definirNodeEnv(anterior);
      db.close();
    }
  });
});

/**
 * `NODE_ENV` é somente-leitura no tipo do Node, e com razão. O teste troca de
 * propósito, para provar que o seed recusa produção, e restaura no `finally`.
 */
function definirNodeEnv(valor: string | undefined): void {
  if (valor === undefined) Reflect.deleteProperty(process.env, 'NODE_ENV');
  else Reflect.set(process.env, 'NODE_ENV', valor);
}
