import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { bancoMigrado } from '../ajuda/banco.ts';
import { cenarioDuasEmpresas, ctxComPapel } from '../ajuda/cenario.ts';
import {
  pode,
  exigirPermissao,
  exigirAlguma,
  exigirTodas,
  exigirEscopo,
  permissoesEfetivas,
  PermissaoNegadaError,
  EscopoIncorretoError,
} from '../../lib/auth/rbac.ts';
import {
  CATALOGO_PAPEIS,
  CATALOGO_PERMISSOES,
  areaAtendeEscopo,
  ePapelConhecido,
  ePermissaoConhecida,
  papelExigeMfa,
  type ChavePapel,
  type ChavePermissao,
} from '../../lib/auth/permissoes.ts';
import { contextoDoSistema } from '../../lib/tenant/contexto.ts';

describe('catálogo de papéis e permissões', () => {
  test('o catálogo em código tem exatamente as permissões do banco, com a mesma área', () => {
    const db = bancoMigrado();
    const doBanco = new Map(
      db
        .query<{ chave: string; area: string }>('SELECT chave, area FROM permissions')
        .map((l) => [l.chave, l.area] as const),
    );

    const doCodigo = new Map(Object.entries(CATALOGO_PERMISSOES));
    assert.deepEqual(
      [...doCodigo.keys()].sort(),
      [...doBanco.keys()].sort(),
      'divergência entre CATALOGO_PERMISSOES e a tabela permissions',
    );
    for (const [chave, area] of doCodigo) {
      assert.equal(doBanco.get(chave), area, `área divergente em ${chave}`);
    }
    db.close();
  });

  test('o catálogo em código tem exatamente os papéis do banco, com o mesmo escopo', () => {
    const db = bancoMigrado();
    const doBanco = new Map(
      db
        .query<{ chave: string; escopo: string }>('SELECT chave, escopo FROM roles')
        .map((l) => [l.chave, l.escopo] as const),
    );

    assert.deepEqual(Object.keys(CATALOGO_PAPEIS).sort(), [...doBanco.keys()].sort());
    for (const [chave, descricao] of Object.entries(CATALOGO_PAPEIS)) {
      assert.equal(doBanco.get(chave), descricao.escopo, `escopo divergente em ${chave}`);
    }
    db.close();
  });

  test('nenhum papel recebe permissão de área incompatível com o próprio escopo', () => {
    const db = bancoMigrado();
    const vinculos = db.query<{
      papel: string;
      escopo: 'FLEX' | 'CLIENTE';
      chave: string;
      area: string;
    }>(
      `SELECT r.chave AS papel, r.escopo AS escopo, p.chave AS chave, p.area AS area
         FROM role_permissions rp
         JOIN roles r ON r.id = rp.role_id
         JOIN permissions p ON p.id = rp.permission_id`,
    );
    assert.ok(vinculos.length > 0);
    for (const v of vinculos) {
      assert.ok(
        areaAtendeEscopo(v.area as 'PAINEL' | 'CENTRAL' | 'AMBAS', v.escopo),
        `papel ${v.papel} (${v.escopo}) recebeu ${v.chave} de área ${v.area}`,
      );
    }
    db.close();
  });

  test('chave fora do catálogo não é reconhecida', () => {
    assert.equal(ePermissaoConhecida('contrato.acietar'), false);
    assert.equal(ePapelConhecido('ADMIN'), false);
    assert.ok(ePermissaoConhecida('contrato.aceitar'));
    assert.ok(ePapelConhecido('ADMIN_MASTER'));
  });

  test('todo papel administrativo da Flex exige MFA e nenhum papel de cliente exige', () => {
    for (const [chave, d] of Object.entries(CATALOGO_PAPEIS)) {
      assert.equal(papelExigeMfa(chave), d.escopo === 'FLEX', chave);
    }
    // Papel desconhecido é tratado como exigente — ausência de dado não libera.
    assert.equal(papelExigeMfa('PAPEL_QUE_NAO_EXISTE'), true);
  });
});

describe('exigirPermissao', () => {
  test('deixa passar quem tem a permissão e nega quem não tem', () => {
    const c = cenarioDuasEmpresas();
    // Administrador da empresa envia documento; não aceita contrato.
    assert.doesNotThrow(() => exigirPermissao(c.ctxClienteA, 'documento.enviar'));
    assert.throws(
      () => exigirPermissao(c.ctxClienteA, 'contrato.aceitar'),
      (erro: unknown) => {
        assert.ok(erro instanceof PermissaoNegadaError);
        assert.equal(erro.motivo, 'SEM_PERMISSAO');
        assert.equal(erro.status, 403);
        assert.equal(erro.papel, 'CLIENTE_ADMIN');
        return true;
      },
    );
    c.db.close();
  });

  test('usuário sem vínculo ativo não exerce nenhuma permissão', () => {
    const c = cenarioDuasEmpresas();
    assert.throws(() => exigirPermissao(c.ctxSemVinculo, 'cadastro.ler'), PermissaoNegadaError);
    assert.deepEqual(permissoesEfetivas(c.ctxSemVinculo), []);
    c.db.close();
  });

  test('o contexto do sistema não exerce permissão de usuário', () => {
    const ctx = contextoDoSistema();
    assert.throws(() => exigirPermissao(ctx, 'auditoria.ler'), PermissaoNegadaError);
    assert.equal(pode(ctx, 'relatorio.ler'), false);
  });

  test('permissão fora do catálogo é negada com motivo próprio', () => {
    const c = cenarioDuasEmpresas();
    assert.throws(
      () => exigirPermissao(c.ctxFlex, 'contrato.acietar' as ChavePermissao),
      (erro: unknown) => {
        assert.ok(erro instanceof PermissaoNegadaError);
        assert.equal(erro.motivo, 'PERMISSAO_DESCONHECIDA');
        return true;
      },
    );
    c.db.close();
  });

  test('permissão de Central não é exercida por sessão do Painel, nem o contrário', () => {
    const c = cenarioDuasEmpresas();
    // O admin master tem todas as permissões de PAINEL e AMBAS, e nenhuma só de
    // CENTRAL — mas mesmo se um erro de dado concedesse, a área barra.
    const flexComChaveDeCentral = {
      ...c.ctxFlex,
      permissoes: new Set([...c.ctxFlex.permissoes, 'pagamento.gerenciar']),
    };
    assert.throws(
      () => exigirPermissao(flexComChaveDeCentral, 'pagamento.gerenciar'),
      (erro: unknown) => {
        assert.ok(erro instanceof PermissaoNegadaError);
        assert.equal(erro.motivo, 'AREA_INCOMPATIVEL');
        return true;
      },
    );

    const clienteComChaveDePainel = {
      ...c.ctxClienteA,
      permissoes: new Set([...c.ctxClienteA.permissoes, 'preco.ler']),
    };
    assert.throws(
      () => exigirPermissao(clienteComChaveDePainel, 'preco.ler'),
      (erro: unknown) => {
        assert.ok(erro instanceof PermissaoNegadaError);
        assert.equal(erro.motivo, 'AREA_INCOMPATIVEL');
        return true;
      },
    );
    c.db.close();
  });

  test('exigirAlguma aceita uma das chaves e nega lista vazia', () => {
    const c = cenarioDuasEmpresas();
    assert.doesNotThrow(() =>
      exigirAlguma(c.ctxClienteA, ['contrato.aceitar', 'documento.enviar']),
    );
    assert.throws(() => exigirAlguma(c.ctxClienteA, []), PermissaoNegadaError);
    assert.throws(() => exigirAlguma(c.ctxClienteA, ['contrato.aceitar']), PermissaoNegadaError);
    c.db.close();
  });

  test('exigirTodas cobra o conjunto inteiro', () => {
    const c = cenarioDuasEmpresas();
    assert.doesNotThrow(() => exigirTodas(c.ctxClienteA, ['cadastro.ler', 'documento.ler']));
    assert.throws(
      () => exigirTodas(c.ctxClienteA, ['cadastro.ler', 'contrato.aceitar']),
      PermissaoNegadaError,
    );
    c.db.close();
  });

  test('exigirEscopo separa o Painel da Central', () => {
    const c = cenarioDuasEmpresas();
    assert.doesNotThrow(() => exigirEscopo(c.ctxFlex, 'FLEX'));
    assert.doesNotThrow(() => exigirEscopo(c.ctxClienteA, 'CLIENTE'));
    assert.throws(() => exigirEscopo(c.ctxClienteA, 'FLEX'), EscopoIncorretoError);
    assert.throws(() => exigirEscopo(c.ctxFlex, 'CLIENTE'), EscopoIncorretoError);
    c.db.close();
  });
});

describe('permissões por papel (seção 6.6)', () => {
  /**
   * Cada linha é uma afirmação da especificação sobre um papel. `tem` e `naoTem`
   * são verificados com a guarda, que já aplica o filtro de área.
   */
  const esperado: Array<{
    papel: ChavePapel;
    tem: ChavePermissao[];
    naoTem: ChavePermissao[];
  }> = [
    {
      papel: 'ADMIN_MASTER',
      tem: ['permissao.gerenciar', 'auditoria.ler', 'preco.ler', 'documento.sensivel.ler'],
      naoTem: ['pagamento.gerenciar', 'contrato.aceitar', 'acesso_produto.usar'],
    },
    {
      papel: 'COMERCIAL',
      tem: [
        'lead.ler',
        'lead.editar',
        'lead.atribuir',
        'preco.ler',
        'proposta.editar',
        'contrato.editar',
      ],
      naoTem: ['financeiro.editar', 'permissao.gerenciar', 'infra.editar', 'release.gerenciar'],
    },
    {
      papel: 'FINANCEIRO',
      tem: ['financeiro.ler', 'financeiro.editar', 'preco.ler', 'relatorio.exportar'],
      naoTem: ['lead.editar', 'proposta.editar', 'infra.editar', 'permissao.gerenciar'],
    },
    {
      // Suporte não vê preço nem documento sensível — exigência literal da 6.6.
      papel: 'SUPORTE',
      tem: ['suporte.ler', 'suporte.responder', 'cliente.ler', 'documento.ler'],
      naoTem: ['preco.ler', 'documento.sensivel.ler', 'financeiro.ler', 'contrato.editar'],
    },
    {
      // Técnico também não vê preço nem documento sensível.
      papel: 'TECNICO',
      tem: ['infra.ler', 'infra.editar', 'infra.aprovar', 'release.gerenciar'],
      naoTem: ['preco.ler', 'documento.sensivel.ler', 'financeiro.ler', 'proposta.ler'],
    },
    {
      papel: 'CLIENTE_ADMIN',
      tem: ['cadastro.editar', 'usuario.gerenciar', 'documento.enviar', 'acesso_produto.usar'],
      naoTem: ['contrato.aceitar', 'pagamento.gerenciar', 'documento.analisar'],
    },
    {
      papel: 'CLIENTE_FINANCEIRO',
      tem: ['financeiro.ler', 'pagamento.gerenciar', 'ticket.abrir'],
      naoTem: ['usuario.gerenciar', 'cadastro.editar', 'contrato.aceitar', 'acesso_produto.usar'],
    },
    {
      papel: 'CLIENTE_TECNICO',
      tem: ['infra.ler', 'infra.solicitar', 'acesso_produto.usar', 'ticket.abrir'],
      naoTem: ['pagamento.gerenciar', 'usuario.gerenciar', 'contrato.aceitar', 'financeiro.ler'],
    },
    {
      papel: 'CLIENTE_CONSULTA',
      tem: ['cadastro.ler', 'documento.ler', 'contrato.ler', 'financeiro.ler'],
      naoTem: [
        'cadastro.editar',
        'documento.enviar',
        'contrato.aceitar',
        'pagamento.gerenciar',
        'ticket.abrir',
        'usuario.gerenciar',
        'infra.solicitar',
        'acesso_produto.usar',
      ],
    },
    {
      papel: 'CLIENTE_REPRESENTANTE_LEGAL',
      tem: ['contrato.ler', 'contrato.aceitar'],
      naoTem: [
        'usuario.gerenciar',
        'cadastro.editar',
        'pagamento.gerenciar',
        'acesso_produto.usar',
      ],
    },
  ];

  for (const caso of esperado) {
    test(`${caso.papel}: exerce o que a seção 6.6 manda e nada além`, () => {
      const db = bancoMigrado();
      const ctx = ctxComPapel(db, caso.papel);
      assert.equal(ctx.papel, caso.papel);

      for (const chave of caso.tem) {
        assert.doesNotThrow(
          () => exigirPermissao(ctx, chave),
          `${caso.papel} deveria exercer ${chave}`,
        );
      }
      for (const chave of caso.naoTem) {
        assert.throws(
          () => exigirPermissao(ctx, chave),
          PermissaoNegadaError,
          `${caso.papel} não deveria exercer ${chave}`,
        );
      }
      db.close();
    });
  }

  test('todo papel tem ao menos uma permissão e nenhum papel tem todas', () => {
    const db = bancoMigrado();
    const total = Object.keys(CATALOGO_PERMISSOES).length;
    for (const papel of Object.keys(CATALOGO_PAPEIS)) {
      const ctx = ctxComPapel(db, papel);
      const efetivas = permissoesEfetivas(ctx);
      assert.ok(efetivas.length > 0, `${papel} ficou sem permissão`);
      assert.ok(efetivas.length < total, `${papel} exerce o catálogo inteiro`);
    }
    db.close();
  });
});
