import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { cenarioDuasEmpresas, T0 } from '../ajuda/cenario.ts';
import {
  repositorio,
  TABELAS_MULTI_TENANT,
  ConsultaSemFiltroError,
} from '../../lib/db/repositorio.ts';
import { AcessoCruzadoError, SemOrganizacaoError } from '../../lib/tenant/contexto.ts';

describe('repositório com guarda de isolamento', () => {
  test('a lista do cliente traz só a organização dele', () => {
    const c = cenarioDuasEmpresas();
    const repoA = repositorio(c.db, c.ctxClienteA);

    const orgs = repoA.lista<{ id: string; razao_social: string }>('organizations');
    assert.equal(orgs.length, 1);
    assert.equal(orgs[0]?.id, 'org_a');
    c.db.close();
  });

  test('buscar por id de outra empresa devolve nada, não o registro', () => {
    const c = cenarioDuasEmpresas();
    const repoA = repositorio(c.db, c.ctxClienteA);

    assert.ok(repoA.um('organizations', 'org_a'));
    assert.equal(repoA.um('organizations', 'org_b'), null, 'troca de id na URL não funciona');
    c.db.close();
  });

  test('pedir explicitamente outra organização é erro, não resultado vazio', () => {
    const c = cenarioDuasEmpresas();
    const repoA = repositorio(c.db, c.ctxClienteA);
    assert.throws(() => repoA.lista('organizations', { organizacao: 'org_b' }), AcessoCruzadoError);
    assert.throws(() => repoA.um('memberships', 'mem_b', { organizacao: 'org_b' }), AcessoCruzadoError);
    c.db.close();
  });

  test('a equipe da Flex não consulta sem dizer o cliente', () => {
    const c = cenarioDuasEmpresas();
    const repoFlex = repositorio(c.db, c.ctxFlex);

    assert.throws(() => repoFlex.lista('organizations'), SemOrganizacaoError);
    const orgs = repoFlex.lista<{ id: string }>('organizations', { organizacao: 'org_b' });
    assert.equal(orgs[0]?.id, 'org_b');
    c.db.close();
  });

  test('contar respeita o escopo da organização', () => {
    const c = cenarioDuasEmpresas();
    assert.equal(repositorio(c.db, c.ctxClienteA).contar('memberships'), 1);
    assert.equal(repositorio(c.db, c.ctxClienteB).contar('memberships'), 1);
    assert.equal(
      repositorio(c.db, c.ctxFlex).contar('memberships', { organizacao: 'org_a' }),
      1,
      'a Flex vê o vínculo do cliente que pediu',
    );
    c.db.close();
  });

  test('inserir grava a organização do escopo, não a que vier no corpo', () => {
    const c = cenarioDuasEmpresas();
    const repoA = repositorio(c.db, c.ctxClienteA);

    repoA.inserir('memberships', {
      id: 'mem_novo',
      user_id: 'usr_s',
      role_id: 'rol_cli_consulta',
      // Tentativa de plantar o registro na outra empresa:
      organization_id: 'org_b',
      criado_em: T0.toISOString(),
      atualizado_em: T0.toISOString(),
    });

    const gravado = c.db.one<{ organization_id: string }>(
      "SELECT organization_id FROM memberships WHERE id = 'mem_novo'",
    );
    assert.equal(gravado?.organization_id, 'org_a', 'o cliente não escolhe o próprio tenant');
    c.db.close();
  });

  test('atualizar registro de outra empresa não altera nada', () => {
    const c = cenarioDuasEmpresas();
    const repoA = repositorio(c.db, c.ctxClienteA);

    const alteradas = repoA.atualizar('organizations', 'org_b', { nome_fantasia: 'Invadida' });
    assert.equal(alteradas, 0);
    const beta = c.db.one<{ nome_fantasia: string | null }>(
      "SELECT nome_fantasia FROM organizations WHERE id = 'org_b'",
    );
    assert.equal(beta?.nome_fantasia, null);

    assert.equal(repoA.atualizar('organizations', 'org_a', { nome_fantasia: 'Alfa' }), 1);
    c.db.close();
  });

  test('atualizar não pode mover um registro para outra organização', () => {
    const c = cenarioDuasEmpresas();
    const repoA = repositorio(c.db, c.ctxClienteA);
    assert.throws(
      () => repoA.atualizar('memberships', 'mem_a', { organization_id: 'org_b' }),
      /não pode ser alterada/,
    );
    c.db.close();
  });

  test('exclusão lógica sai das listas por padrão', () => {
    const c = cenarioDuasEmpresas();
    const repoA = repositorio(c.db, c.ctxClienteA);

    c.db.run("UPDATE organizations SET excluido_em = ? WHERE id = 'org_a'", [T0.toISOString()]);
    assert.equal(repoA.lista('organizations').length, 0);
    assert.equal(repoA.lista('organizations', { incluirExcluidas: true }).length, 1);
    c.db.close();
  });

  test('tabela não registrada é recusada em vez de consultada sem filtro', () => {
    const c = cenarioDuasEmpresas();
    const repoA = repositorio(c.db, c.ctxClienteA);
    assert.throws(() => repoA.lista('users'), /não está registrada/);
    assert.throws(() => repoA.lista('login_attempts'), /não está registrada/);
    c.db.close();
  });

  test('nome de tabela ou coluna fora do padrão é recusado (sem interpolação cega)', () => {
    const c = cenarioDuasEmpresas();
    const repoA = repositorio(c.db, c.ctxClienteA);
    assert.throws(() => repoA.lista('organizations; DROP TABLE users'), /Identificador inválido/);
    assert.throws(
      () => repoA.inserir('organizations', { 'razao_social = x': 'y' }),
      /Identificador inválido/,
    );
    c.db.close();
  });

  test('consulta crua sem filtro de organização é recusada', () => {
    const c = cenarioDuasEmpresas();
    const repoA = repositorio(c.db, c.ctxClienteA);

    assert.throws(
      () =>
        repoA.consultaCrua('SELECT * FROM memberships', [], {
          tabela: 'memberships',
        }),
      ConsultaSemFiltroError,
    );

    assert.throws(
      () =>
        repoA.consultaCrua('SELECT * FROM memberships WHERE organization_id = ?', ['org_b'], {
          tabela: 'memberships',
        }),
      ConsultaSemFiltroError,
      'filtrar por outra empresa não passa: o parâmetro tem de ser a organização do escopo',
    );

    assert.throws(
      () =>
        repoA.consultaCrua('SELECT * FROM memberships WHERE organization_id = ?', ['org_b'], {
          tabela: 'memberships',
          organizacao: 'org_b',
        }),
      AcessoCruzadoError,
      'pedir a outra empresa explicitamente é acesso cruzado',
    );

    const linhas = repoA.consultaCrua(
      'SELECT * FROM memberships WHERE organization_id = ?',
      ['org_a'],
      { tabela: 'memberships' },
    );
    assert.equal(linhas.length, 1);
    c.db.close();
  });

  test('toda tabela com coluna organization_id está registrada na guarda', () => {
    const c = cenarioDuasEmpresas();
    const comTenant = c.db
      .query<{ name: string }>(
        `SELECT m.name
           FROM sqlite_master m
          WHERE m.type = 'table'
            AND EXISTS (
              SELECT 1 FROM pragma_table_info(m.name) WHERE name = 'organization_id'
            )`,
      )
      .map((l) => l.name);

    assert.ok(comTenant.length > 0, 'o cenário precisa ter tabela multi-tenant');
    for (const tabela of comTenant) {
      assert.ok(
        Object.hasOwn(TABELAS_MULTI_TENANT, tabela),
        `a tabela ${tabela} tem organization_id e não está em TABELAS_MULTI_TENANT`,
      );
    }
    c.db.close();
  });
});

describe('repositório: o que entra no SQL', () => {
  // `colunas`, `ordem` e `onde` eram texto livre concatenado. Nenhum chamador
  // passava dado de requisição, mas a primeira tela com `?ordenar=` entregaria
  // `ORDER BY` arbitrário — e no SQLite `ORDER BY` aceita subconsulta, o que
  // vira leitura capaz de atravessar organização dentro do módulo que existe
  // justamente para impedir isso.
  test('coluna com qualquer coisa fora de um identificador é recusada', () => {
    const c = cenarioDuasEmpresas();
    const repo = repositorio(c.db, c.ctxClienteA);

    assert.throws(
      () => repo.lista('organizations', { colunas: ['id, (SELECT razao_social FROM organizations)'] }),
      /Identificador inválido/,
    );
    assert.deepEqual(
      repo.lista<{ id: string }>('organizations', { colunas: ['id'] }).map((l) => l.id),
      ['org_a'],
    );
    c.db.close();
  });

  test('ordenação é por coluna e direção, não por texto livre', () => {
    const c = cenarioDuasEmpresas();
    const repo = repositorio(c.db, c.ctxClienteA);

    assert.throws(
      () =>
        repo.lista('organizations', {
          ordem: { coluna: '(SELECT 1 FROM users WHERE organization_id IS NULL)' },
        }),
      /Identificador inválido/,
    );
    assert.doesNotThrow(() =>
      repo.lista('organizations', { ordem: { coluna: 'razao_social', direcao: 'desc' } }),
    );
    c.db.close();
  });

  test('condição com marcador a mais ou a menos é recusada', () => {
    const c = cenarioDuasEmpresas();
    const repo = repositorio(c.db, c.ctxClienteA);

    // Marcador sem parâmetro: alguém concatenou o valor em algum ponto, ou
    // esqueceu de passá-lo. Nos dois casos a consulta não é o que parece.
    assert.throws(
      () => repo.lista('organizations', { onde: 'razao_social = ?', parametros: [] }),
      /todo valor precisa entrar por/,
    );
    // Parâmetro sobrando desloca a ligação dos demais: também é erro.
    assert.throws(
      () =>
        repo.lista('organizations', {
          onde: 'razao_social = ?',
          parametros: ['Alfa Leilões Ltda', 'sobra'],
        }),
      /todo valor precisa entrar por/,
    );
    assert.doesNotThrow(() =>
      repo.lista('organizations', { onde: 'razao_social = ?', parametros: ['Alfa Leilões Ltda'] }),
    );
    c.db.close();
  });
});
