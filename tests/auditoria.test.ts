import { test, describe, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { cenarioDuasEmpresas, T0 } from './ajuda/cenario.ts';
import {
  ACAO,
  ATOR_SISTEMA,
  ORIGEM_SISTEMA,
  atorDoContexto,
  dadosDaRequisicao,
  origemDoContexto,
  registrarAlteracao,
  registrarAutenticacao,
  registrarEvento,
  type LinhaAuditoria,
} from '../lib/auditoria.ts';
import { eventosDaEntidade } from './ajuda/auditoria-bruta.ts';
import { definirEscritor, MARCA_REDIGIDO } from '../lib/log.ts';

// A auditoria também escreve no log; o teste não quer ruído na saída.
definirEscritor(() => {});
afterEach(() => definirEscritor(() => {}));

describe('auditoria', () => {
  test('o evento guarda autor, data, origem, entidade e valores', () => {
    const c = cenarioDuasEmpresas();
    const ator = atorDoContexto(c.db, c.ctxClienteA);
    const origem = origemDoContexto(c.ctxClienteA, {
      ip: '203.0.113.7',
      userAgent: 'Mozilla/5.0 (teste)',
    });

    const id = registrarEvento(
      c.db,
      {
        ator,
        origem,
        organizationId: c.orgA,
        acao: 'cadastro.alterado',
        entidade: 'organizacao',
        entidadeId: c.orgA,
        campo: 'nome_fantasia',
        valorAnterior: 'Alfa',
        valorNovo: 'Alfa Leilões',
        detalhe: { motivo: 'correção pedida pelo cliente' },
      },
      T0,
    );

    const linha = c.db.one<LinhaAuditoria>('SELECT * FROM audit_log WHERE id = ?', [id]);
    assert.ok(linha);
    assert.equal(linha.ator_user_id, 'usr_a');
    assert.equal(linha.ator_email, 'ana@alfa.test');
    assert.equal(linha.ator_nome, 'Ana (Alfa)');
    assert.equal(linha.ator_tipo, 'USUARIO');
    assert.equal(linha.ocorrido_em, T0.toISOString());
    assert.equal(linha.origem_area, 'CENTRAL');
    assert.equal(linha.origem_ip, '203.0.113.7');
    assert.equal(linha.origem_user_agent, 'Mozilla/5.0 (teste)');
    assert.equal(linha.sessao_id, c.ctxClienteA.sessaoId);
    assert.equal(linha.organization_id, c.orgA);
    assert.equal(linha.campo, 'nome_fantasia');
    assert.equal(linha.valor_anterior, 'Alfa');
    assert.equal(linha.valor_novo, 'Alfa Leilões');
    assert.equal(JSON.parse(linha.detalhe ?? '{}').motivo, 'correção pedida pelo cliente');
    c.db.close();
  });

  test('a área da origem acompanha o escopo: Painel para a Flex, Central para o cliente', () => {
    const c = cenarioDuasEmpresas();
    assert.equal(origemDoContexto(c.ctxFlex).area, 'PAINEL');
    assert.equal(origemDoContexto(c.ctxClienteA).area, 'CENTRAL');
    assert.equal(ORIGEM_SISTEMA.area, 'SISTEMA');
    c.db.close();
  });

  test('uma linha por campo alterado, e campo sem mudança não gera registro', () => {
    const c = cenarioDuasEmpresas();
    const ids = registrarAlteracao(
      c.db,
      {
        ator: atorDoContexto(c.db, c.ctxFlex),
        origem: origemDoContexto(c.ctxFlex),
        organizationId: c.orgA,
        acao: 'cliente.editado',
        entidade: 'organizacao',
        entidadeId: c.orgA,
        antes: { razao_social: 'Alfa Leilões Ltda', cnpj: '11111111000191', status: 'PROSPECT' },
        depois: { razao_social: 'Alfa Leilões S.A.', cnpj: '11111111000191', status: 'ATIVO' },
      },
      T0,
    );

    assert.equal(ids.length, 2, 'só os dois campos que mudaram');
    const eventos = eventosDaEntidade(c.db, 'organizacao', c.orgA);
    assert.deepEqual(
      eventos.map((e) => e.campo).sort(),
      ['razao_social', 'status'],
    );
    const status = eventos.find((e) => e.campo === 'status');
    assert.equal(status?.valor_anterior, 'PROSPECT');
    assert.equal(status?.valor_novo, 'ATIVO');
    c.db.close();
  });

  test('alteração sem diferença nenhuma não escreve nada', () => {
    const c = cenarioDuasEmpresas();
    const ids = registrarAlteracao(c.db, {
      ator: ATOR_SISTEMA,
      origem: ORIGEM_SISTEMA,
      organizationId: c.orgA,
      acao: 'cliente.editado',
      entidade: 'organizacao',
      entidadeId: c.orgA,
      antes: { razao_social: 'Alfa' },
      depois: { razao_social: 'Alfa' },
    });
    assert.deepEqual(ids, []);
    assert.equal(eventosDaEntidade(c.db, 'organizacao', c.orgA).length, 0);
    c.db.close();
  });

  test('campo sensível é registrado como alterado, sem guardar o valor', () => {
    const c = cenarioDuasEmpresas();
    registrarAlteracao(
      c.db,
      {
        ator: atorDoContexto(c.db, c.ctxClienteA),
        origem: origemDoContexto(c.ctxClienteA),
        organizationId: c.orgA,
        acao: ACAO.senhaAlterada,
        entidade: 'usuario',
        entidadeId: 'usr_a',
        antes: { senha_hash: 'scrypt$1$antigo', telefone: '11999990000' },
        depois: { senha_hash: 'scrypt$1$novo', telefone: '11988887777' },
      },
      T0,
    );

    const eventos = eventosDaEntidade(c.db, 'usuario', 'usr_a');
    const senha = eventos.find((e) => e.campo === 'senha_hash');
    assert.ok(senha, 'a mudança de senha tem de aparecer na trilha');
    assert.equal(senha.valor_anterior, MARCA_REDIGIDO);
    assert.equal(senha.valor_novo, MARCA_REDIGIDO);

    const telefone = eventos.find((e) => e.campo === 'telefone');
    assert.equal(telefone?.valor_novo, '11988887777', 'dado comum continua legível');
    c.db.close();
  });

  test('valor muito longo é truncado em vez de inchar a trilha', () => {
    const c = cenarioDuasEmpresas();
    const id = registrarEvento(c.db, {
      ator: ATOR_SISTEMA,
      origem: ORIGEM_SISTEMA,
      acao: 'teste.longo',
      entidade: 'teste',
      entidadeId: 't1',
      campo: 'observacao',
      valorAnterior: null,
      valorNovo: 'x'.repeat(5000),
    });
    const linha = c.db.one<LinhaAuditoria>('SELECT * FROM audit_log WHERE id = ?', [id]);
    assert.ok((linha?.valor_novo?.length ?? 0) < 2100);
    assert.match(String(linha?.valor_novo), /\[truncado\]$/);
    c.db.close();
  });

  test('alteração depois do caractere 2.000 de um campo longo ainda gera trilha', () => {
    const c = cenarioDuasEmpresas();
    // O cenário real: a cláusula de escopo de uma proposta (limite de 10.000
    // caracteres) editada no meio do texto. Os dois valores truncados em 2.000
    // são idênticos — se a comparação usar o truncado, a alteração vai para o
    // banco sem autor, sem data e sem par de valores, contra a seção 8.
    const base = 'a'.repeat(3000);
    const alterado = `${base.slice(0, 2500)}rescisão sem multa${base.slice(2500)}`;

    const ids = registrarAlteracao(c.db, {
      ator: ATOR_SISTEMA,
      origem: ORIGEM_SISTEMA,
      acao: 'teste.escopo',
      entidade: 'teste',
      entidadeId: 't1',
      antes: { escopo: base },
      depois: { escopo: alterado },
    });
    assert.equal(ids.length, 1, 'a alteração tem de deixar exatamente uma linha');

    // E a linha gravada continua truncada: a correção separa "mudou?" de
    // "quanto cabe na coluna", sem desfazer a segunda.
    const linha = c.db.one<LinhaAuditoria>('SELECT * FROM audit_log WHERE id = ?', [ids[0] ?? '']);
    assert.match(String(linha?.valor_novo), /\[truncado\]$/);
    c.db.close();
  });

  test('campo longo que não mudou continua sem gerar linha', () => {
    const c = cenarioDuasEmpresas();
    const mesmo = 'b'.repeat(5000);
    const ids = registrarAlteracao(c.db, {
      ator: ATOR_SISTEMA,
      origem: ORIGEM_SISTEMA,
      acao: 'teste.escopo',
      entidade: 'teste',
      entidadeId: 't2',
      antes: { escopo: mesmo },
      depois: { escopo: mesmo },
    });
    assert.deepEqual(ids, [], 'trilha cheia de "mudou de X para X" esconde o que importa');
    c.db.close();
  });

  test('objeto vira JSON e número vira texto, sem perder o valor', () => {
    const c = cenarioDuasEmpresas();
    const id = registrarEvento(c.db, {
      ator: ATOR_SISTEMA,
      origem: ORIGEM_SISTEMA,
      acao: 'teste.tipos',
      entidade: 'teste',
      entidadeId: 't2',
      campo: 'itens',
      valorAnterior: 3,
      valorNovo: { modulos: ['leilao', 'cadastro'] },
    });
    const linha = c.db.one<LinhaAuditoria>('SELECT * FROM audit_log WHERE id = ?', [id]);
    assert.equal(linha?.valor_anterior, '3');
    assert.deepEqual(JSON.parse(String(linha?.valor_novo)).modulos, ['leilao', 'cadastro']);
    c.db.close();
  });

  test('tentativa de login com e-mail desconhecido fica como ator anônimo', () => {
    const c = cenarioDuasEmpresas();
    const id = registrarAutenticacao(
      c.db,
      {
        acao: ACAO.loginFalha,
        area: 'CENTRAL',
        email: 'ninguem@lugar.test',
        ip: '198.51.100.9',
        detalhe: { motivo: 'credencial_invalida' },
      },
      T0,
    );
    const linha = c.db.one<LinhaAuditoria>('SELECT * FROM audit_log WHERE id = ?', [id]);
    assert.equal(linha?.ator_tipo, 'ANONIMO');
    assert.equal(linha?.ator_user_id, null);
    assert.equal(linha?.ator_email, 'ninguem@lugar.test');
    assert.equal(linha?.acao, 'login.falha');
    assert.equal(linha?.entidade, 'usuario');
    c.db.close();
  });

  test('login bem-sucedido guarda usuário, sessão e organização', () => {
    const c = cenarioDuasEmpresas();
    registrarAutenticacao(
      c.db,
      {
        acao: ACAO.loginSucesso,
        area: 'CENTRAL',
        userId: 'usr_a',
        email: 'ana@alfa.test',
        organizationId: c.orgA,
        sessaoId: c.ctxClienteA.sessaoId,
        ip: '203.0.113.7',
      },
      T0,
    );
    const evento = eventosDaEntidade(c.db, 'usuario', 'usr_a')[0];
    assert.equal(evento?.acao, 'login.sucesso');
    assert.equal(evento?.ator_tipo, 'USUARIO');
    assert.equal(evento?.organization_id, c.orgA);
    assert.equal(evento?.sessao_id, c.ctxClienteA.sessaoId);
    c.db.close();
  });

  test('o ator do contexto do sistema não é um usuário', () => {
    const c = cenarioDuasEmpresas();
    const ator = atorDoContexto(c.db, {
      ...c.ctxFlex,
      userId: 'sistema',
      sessaoId: 'sistema',
    });
    assert.equal(ator.tipo, 'SISTEMA');
    assert.equal(ator.userId, undefined);
    c.db.close();
  });

  test('o e-mail do ator sobrevive à exclusão do usuário', () => {
    const c = cenarioDuasEmpresas();
    registrarAutenticacao(
      c.db,
      { acao: ACAO.loginSucesso, area: 'CENTRAL', userId: 'usr_a', email: 'ana@alfa.test' },
      T0,
    );
    c.db.run("DELETE FROM users WHERE id = 'usr_a'");

    const linha = c.db.one<LinhaAuditoria>(
      "SELECT * FROM audit_log WHERE acao = 'login.sucesso' LIMIT 1",
    );
    assert.equal(linha?.ator_user_id, null, 'o vínculo cai com ON DELETE SET NULL');
    assert.equal(linha?.ator_email, 'ana@alfa.test', 'a identidade continua legível');
    c.db.close();
  });

  test('a lista de eventos vem do mais recente para o mais antigo', () => {
    const c = cenarioDuasEmpresas();
    const base = {
      ator: ATOR_SISTEMA,
      origem: ORIGEM_SISTEMA,
      acao: 'teste.ordem',
      entidade: 'teste',
      entidadeId: 't3',
    };
    registrarEvento(c.db, { ...base, campo: 'a' }, new Date('2026-01-01T00:00:00.000Z'));
    registrarEvento(c.db, { ...base, campo: 'b' }, new Date('2026-06-01T00:00:00.000Z'));
    registrarEvento(c.db, { ...base, campo: 'c' }, new Date('2026-03-01T00:00:00.000Z'));

    assert.deepEqual(
      eventosDaEntidade(c.db, 'teste', 't3').map((e) => e.campo),
      ['b', 'c', 'a'],
    );
    c.db.close();
  });

  test('o módulo não expõe forma de alterar nem apagar evento', async () => {
    const modulo = await import('../lib/auditoria.ts');
    const nomes = Object.keys(modulo);
    for (const nome of nomes) {
      assert.ok(
        !/^(atualizar|apagar|excluir|remover|editar)/i.test(nome),
        `a auditoria é append-only e exporta "${nome}"`,
      );
    }
  });
});

describe('dados da requisição', () => {
  // Sem `CONFIAR_PROXY` ligado — que é o padrão —, cabeçalho de encaminhamento
  // é texto escrito pelo cliente. A auditoria prefere IP nulo a IP plantado.
  test('cabeçalho de proxy é ignorado quando não há proxy confiável na frente', () => {
    const d = dadosDaRequisicao(
      new Headers({
        'x-forwarded-for': '203.0.113.7, 70.41.3.18, 150.172.238.178',
        'user-agent': 'Mozilla/5.0',
      }),
    );
    assert.equal(d.ip, null);
    assert.equal(d.userAgent, 'Mozilla/5.0');
  });

  test('x-real-ip forjado também é ignorado', () => {
    const d = dadosDaRequisicao(new Headers({ 'x-real-ip': '198.51.100.4' }));
    assert.equal(d.ip, null);
  });

  test('sem cabeçalho nenhum o IP fica nulo, não inventado', () => {
    const d = dadosDaRequisicao(new Headers());
    assert.equal(d.ip, null);
    assert.equal(d.userAgent, null);
  });

  test('o user agent gigante é cortado', () => {
    const d = dadosDaRequisicao(new Headers({ 'user-agent': 'U'.repeat(1000) }));
    assert.equal(d.userAgent?.length, 300);
  });

  test('com proxy confiável, vale o último salto — o que o proxy escreveu', () => {
    const anterior = process.env.CONFIAR_PROXY;
    process.env.CONFIAR_PROXY = '1';
    try {
      const d = dadosDaRequisicao(
        new Headers({ 'x-forwarded-for': '203.0.113.7, 70.41.3.18, 150.172.238.178' }),
      );
      assert.equal(d.ip, '150.172.238.178');
    } finally {
      if (anterior === undefined) delete process.env.CONFIAR_PROXY;
      else process.env.CONFIAR_PROXY = anterior;
    }
  });
});
