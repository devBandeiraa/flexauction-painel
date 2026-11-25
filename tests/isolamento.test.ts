/**
 * Teste de isolamento entre empresas (seção 8, critério da seção 13).
 *
 * Roda em **toda fase**, crescendo junto com a superfície. A pergunta é sempre
 * a mesma: um usuário da empresa A consegue ler ou escrever dado da empresa B
 * manipulando URL, corpo de requisição, parâmetro de consulta ou troca de id?
 *
 * Na fase 1 a superfície é a autenticação: sessão, contexto de tenant, guarda
 * de repositório, separação das duas portas e destino de redirecionamento.
 */
import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { cenarioDuasEmpresas } from './ajuda/cenario.ts';
import { bancoMigrado } from './ajuda/banco.ts';
import { gerarHashSenha } from '../lib/auth/password.ts';
import { autenticar } from '../lib/auth/login.ts';
import { destinoSeguro } from '../lib/auth/rotas.ts';
import { criarSessao, lerSessao } from '../lib/auth/sessao.ts';
import {
  AcessoCruzadoError,
  SemOrganizacaoError,
  contextoDaSessao,
  escopoDeDados,
  orgIdObrigatorio,
} from '../lib/tenant/contexto.ts';
import { ConsultaSemFiltroError, repositorio } from '../lib/db/repositorio.ts';
import { definirEscritor } from '../lib/log.ts';
import { registrarEvento } from '../lib/auditoria.ts';

definirEscritor(() => {});

const T0 = new Date('2026-11-25T12:00:00.000Z');
const SENHA = 'SenhaBoaDeTeste!2026';

describe('isolamento — a organização vem da sessão, nunca da requisição', () => {
  test('pedir a organização da outra empresa levanta acesso cruzado', () => {
    const c = cenarioDuasEmpresas();
    // Simula o id da empresa B chegando por URL, corpo ou parâmetro: para o
    // servidor é tudo a mesma coisa, um valor que veio de fora.
    assert.throws(() => escopoDeDados(c.ctxClienteA, c.orgB), AcessoCruzadoError);
    assert.throws(() => escopoDeDados(c.ctxClienteB, c.orgA), AcessoCruzadoError);
    c.db.close();
  });

  test('pedir a própria organização, ou não pedir nada, devolve a da sessão', () => {
    const c = cenarioDuasEmpresas();
    assert.equal(escopoDeDados(c.ctxClienteA, c.orgA), c.orgA);
    assert.equal(escopoDeDados(c.ctxClienteA, null), c.orgA);
    assert.equal(escopoDeDados(c.ctxClienteA, undefined), c.orgA);
    assert.equal(orgIdObrigatorio(c.ctxClienteA), c.orgA);
    c.db.close();
  });

  test('id inventado não vira acesso: continua sendo acesso cruzado', () => {
    const c = cenarioDuasEmpresas();
    for (const forjado of ['org_inexistente', '', ' ', 'org_a ', 'ORG_A', '%2Forg_b']) {
      if (forjado === c.orgA) continue;
      assert.throws(() => escopoDeDados(c.ctxClienteA, forjado), AcessoCruzadoError, forjado);
    }
    c.db.close();
  });

  test('usuário da Flex precisa dizer de qual cliente fala — não há padrão', () => {
    const c = cenarioDuasEmpresas();
    assert.throws(() => escopoDeDados(c.ctxFlex, null), SemOrganizacaoError);
    assert.throws(() => orgIdObrigatorio(c.ctxFlex), SemOrganizacaoError);
    // E quando diz, a travessia é explícita e auditável.
    assert.equal(escopoDeDados(c.ctxFlex, c.orgB), c.orgB);
    c.db.close();
  });

  test('consulta crua a tabela multiempresa sem filtro de organização é recusada', () => {
    const c = cenarioDuasEmpresas();
    const repo = repositorio(c.db, c.ctxClienteA);
    // Sem a coluna de tenant no SQL.
    assert.throws(
      () => repo.consultaCrua('SELECT * FROM audit_log', [], { tabela: 'audit_log' }),
      ConsultaSemFiltroError,
    );
    // Com a coluna no SQL, mas sem a organização entre os parâmetros: o filtro
    // existiria no texto e não no valor, que é o erro mais fácil de cometer.
    assert.throws(
      () =>
        repo.consultaCrua('SELECT * FROM audit_log WHERE organization_id = ?', ['org_b'], {
          tabela: 'audit_log',
        }),
      ConsultaSemFiltroError,
    );
    c.db.close();
  });

  test('o dado de uma empresa não aparece na consulta da outra', () => {
    const c = cenarioDuasEmpresas();
    const evento = (orgId: string, acao: string) =>
      registrarEvento(c.db, {
        ator: { tipo: 'SISTEMA' },
        origem: { area: 'SISTEMA' },
        organizationId: orgId,
        acao,
        entidade: 'teste',
        entidadeId: orgId,
      });
    evento(c.orgA, 'alfa.evento');
    evento(c.orgB, 'beta.evento');

    const daAlfa = repositorio(c.db, c.ctxClienteA).lista<{ acao: string }>('audit_log');
    assert.deepEqual(
      daAlfa.map((l) => l.acao),
      ['alfa.evento'],
    );

    // E a mesma consulta pela Beta não vê nada da Alfa.
    const daBeta = repositorio(c.db, c.ctxClienteB).lista<{ acao: string }>('audit_log');
    assert.deepEqual(
      daBeta.map((l) => l.acao),
      ['beta.evento'],
    );
    c.db.close();
  });
});

describe('isolamento — a sessão não atravessa empresa nem área', () => {
  function cenarioLogin() {
    const db = bancoMigrado();
    const ts = T0.toISOString();
    const hash = gerarHashSenha(SENHA);
    db.run(
      `INSERT INTO organizations (id, razao_social, criado_em, atualizado_em) VALUES
         ('org_a', 'Alfa', ?, ?), ('org_b', 'Beta', ?, ?)`,
      [ts, ts, ts, ts],
    );
    db.run(
      `INSERT INTO users (id, escopo, nome, email, senha_hash, criado_em, atualizado_em) VALUES
         ('usr_a', 'CLIENTE', 'Ana', 'ana@alfa.test', ?, ?, ?),
         ('usr_b', 'CLIENTE', 'Bia', 'bia@beta.test', ?, ?, ?),
         ('usr_f', 'FLEX', 'Caio', 'caio@flex.test', ?, ?, ?)`,
      [hash, ts, ts, hash, ts, ts, hash, ts, ts],
    );
    db.run(
      `INSERT INTO memberships (id, user_id, organization_id, role_id, principal, criado_em, atualizado_em) VALUES
         ('mem_a', 'usr_a', 'org_a', 'rol_cli_admin', 1, ?, ?),
         ('mem_b', 'usr_b', 'org_b', 'rol_cli_admin', 1, ?, ?),
         ('mem_f', 'usr_f', NULL, 'rol_admin_master', 1, ?, ?)`,
      [ts, ts, ts, ts, ts, ts],
    );
    return db;
  }

  test('a sessão nasce com a organização do vínculo, não com a pedida', () => {
    const db = cenarioLogin();
    const r = autenticar(db, { email: 'ana@alfa.test', senha: SENHA, area: 'CENTRAL' }, T0);
    assert.equal(r.ok, true);
    if (!r.ok) return;
    assert.equal(r.sessao.organization_id, 'org_a');

    // Revogar o vínculo com a Alfa não "promove" a Ana para a Beta: ela
    // simplesmente deixa de entrar. Não existe organização de reserva.
    db.run("UPDATE memberships SET revogado_em = ? WHERE id = 'mem_a'", [T0.toISOString()]);
    const depois = autenticar(db, { email: 'ana@alfa.test', senha: SENHA, area: 'CENTRAL' }, T0);
    assert.equal(depois.ok, false);
    db.close();
  });

  test('o token de sessão de uma área é recusado na outra', () => {
    const db = cenarioLogin();
    const central = autenticar(db, { email: 'ana@alfa.test', senha: SENHA, area: 'CENTRAL' }, T0);
    const painel = autenticar(db, { email: 'caio@flex.test', senha: SENHA, area: 'PAINEL' }, T0);
    assert.equal(central.ok && painel.ok, true);
    if (!central.ok || !painel.ok) return;

    const cruzada = lerSessao(db, central.token, 'FLEX', T0);
    assert.equal(cruzada.ok, false);
    if (cruzada.ok) return;
    assert.equal(cruzada.motivo, 'escopo_incorreto');
    db.close();
  });

  test('sessão de cliente sem organização é impossível de criar', () => {
    const db = cenarioLogin();
    assert.throws(
      () => criarSessao(db, { userId: 'usr_a', escopo: 'CLIENTE' }, T0),
      /exige organização/i,
    );
    // E a sessão da Flex não pode carregar organização nenhuma.
    assert.throws(
      () => criarSessao(db, { userId: 'usr_f', escopo: 'FLEX', organizationId: 'org_a' }, T0),
      /não pertence a nenhuma organização/i,
    );
    db.close();
  });

  test('trocar o id da organização direto na linha da sessão não engana a leitura', () => {
    const db = cenarioLogin();
    const r = autenticar(db, { email: 'ana@alfa.test', senha: SENHA, area: 'CENTRAL' }, T0);
    assert.equal(r.ok, true);
    if (!r.ok) return;

    // Cenário de banco adulterado: mesmo assim o contexto usa o que está na
    // sessão, e o vínculo da Ana com a Beta não existe — ela fica sem papel.
    db.run("UPDATE sessions SET organization_id = 'org_b' WHERE id = ?", [r.sessao.id]);
    const leitura = lerSessao(db, r.token, 'CLIENTE', T0);
    assert.equal(leitura.ok, true);
    if (!leitura.ok) return;
    assert.equal(leitura.sessao.organization_id, 'org_b');

    const ctx = contextoDaSessao(db, leitura.sessao);
    assert.equal(ctx.papel, 'SEM_VINCULO');
    assert.equal(ctx.permissoes.size, 0);
    db.close();
  });
});

describe('isolamento — URL não leva de uma área para a outra', () => {
  test('destino pedido para a outra área é descartado', () => {
    assert.equal(destinoSeguro('CENTRAL', '/admin/clientes/org_b'), '/central');
    assert.equal(destinoSeguro('PAINEL', '/central/faturas'), '/admin');
  });

  test('destino para fora do site é descartado', () => {
    assert.equal(destinoSeguro('CENTRAL', 'https://exemplo.invalid/central'), '/central');
    assert.equal(destinoSeguro('CENTRAL', '//exemplo.invalid/central'), '/central');
  });
});
