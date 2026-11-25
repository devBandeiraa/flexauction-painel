import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { cenarioDuasEmpresas } from '../ajuda/cenario.ts';
import {
  escopoDeDados,
  orgIdObrigatorio,
  temPermissao,
  contextoDoSistema,
  eContextoDeCliente,
  AcessoCruzadoError,
  SemOrganizacaoError,
  contextoDaSessao,
} from '../../lib/tenant/contexto.ts';
import type { Sessao } from '../../lib/auth/sessao.ts';

describe('contexto de tenant', () => {
  test('o contexto do cliente carrega a organização da sessão e o papel do vínculo', () => {
    const c = cenarioDuasEmpresas();
    assert.equal(c.ctxClienteA.organizationId, 'org_a');
    assert.equal(c.ctxClienteA.papel, 'CLIENTE_ADMIN');
    assert.equal(c.ctxClienteB.organizationId, 'org_b');
    assert.ok(eContextoDeCliente(c.ctxClienteA));
    c.db.close();
  });

  test('o contexto da Flex não tem organização própria', () => {
    const c = cenarioDuasEmpresas();
    assert.equal(c.ctxFlex.organizationId, null);
    assert.equal(c.ctxFlex.papel, 'ADMIN_MASTER');
    assert.throws(() => orgIdObrigatorio(c.ctxFlex), SemOrganizacaoError);
    c.db.close();
  });

  test('usuário sem vínculo ativo fica sem nenhuma permissão', () => {
    const c = cenarioDuasEmpresas();
    assert.equal(c.ctxSemVinculo.papel, 'SEM_VINCULO');
    assert.equal(c.ctxSemVinculo.permissoes.size, 0);
    assert.equal(temPermissao(c.ctxSemVinculo, 'cadastro.ler'), false);
    c.db.close();
  });

  test('vínculo revogado tira o papel e as permissões na próxima requisição', () => {
    const c = cenarioDuasEmpresas();
    assert.ok(temPermissao(c.ctxClienteA, 'cadastro.ler'));

    c.db.run("UPDATE memberships SET revogado_em = '2026-11-25T13:00:00.000Z' WHERE id = 'mem_a'");
    const sessao = c.db.one<Sessao>("SELECT * FROM sessions WHERE user_id = 'usr_a' LIMIT 1");
    assert.ok(sessao);

    const depois = contextoDaSessao(c.db, sessao);
    assert.equal(depois.papel, 'SEM_VINCULO');
    assert.equal(depois.permissoes.size, 0);
    assert.equal(temPermissao(depois, 'cadastro.ler'), false);
    c.db.close();
  });

  test('o cliente só enxerga a própria organização, mesmo pedindo outra', () => {
    const c = cenarioDuasEmpresas();
    assert.equal(escopoDeDados(c.ctxClienteA), 'org_a');
    assert.equal(escopoDeDados(c.ctxClienteA, 'org_a'), 'org_a');
    assert.throws(() => escopoDeDados(c.ctxClienteA, 'org_b'), AcessoCruzadoError);
    c.db.close();
  });

  test('id de organização inexistente pedido pelo cliente também é recusado', () => {
    const c = cenarioDuasEmpresas();
    assert.throws(() => escopoDeDados(c.ctxClienteA, 'org_inexistente'), AcessoCruzadoError);
    c.db.close();
  });

  test('a equipe da Flex precisa dizer de qual cliente está falando', () => {
    const c = cenarioDuasEmpresas();
    assert.throws(() => escopoDeDados(c.ctxFlex), SemOrganizacaoError);
    assert.throws(() => escopoDeDados(c.ctxFlex, null), SemOrganizacaoError);
    assert.throws(() => escopoDeDados(c.ctxFlex, ''), SemOrganizacaoError);
    assert.equal(escopoDeDados(c.ctxFlex, 'org_b'), 'org_b');
    c.db.close();
  });

  test('o erro de acesso cruzado registra as duas organizações', () => {
    const c = cenarioDuasEmpresas();
    try {
      escopoDeDados(c.ctxClienteA, 'org_b');
      assert.fail('deveria ter lançado');
    } catch (erro) {
      assert.ok(erro instanceof AcessoCruzadoError);
      assert.equal(erro.organizacaoDaSessao, 'org_a');
      assert.equal(erro.organizacaoSolicitada, 'org_b');
      assert.ok(!erro.message.includes('org_b'), 'a mensagem não devolve id de outra empresa');
    }
    c.db.close();
  });

  test('o contexto do sistema não tem tenant nem permissão de usuário', () => {
    const ctx = contextoDoSistema();
    assert.equal(ctx.organizationId, null);
    assert.equal(ctx.permissoes.size, 0);
    assert.equal(ctx.papel, 'SISTEMA');
  });
});
