/**
 * Contatos da empresa na Central (tarefa 4.6, seção 5.2).
 *
 * O que este arquivo afirma:
 *
 *  1. **a leitura é da empresa da sessão**: contato de Beta não aparece para
 *     Alfa, nem na lista, nem no histórico;
 *  2. **cada função confere a própria permissão e o próprio escopo** (D-250,
 *     D-252): sessão da Flex é recusada por escopo, perfil sem `cadastro.ler`
 *     não lê, perfil sem `cadastro.editar` não grava nem remove;
 *  3. **um papel, uma pessoa**: gravar duas vezes atualiza a mesma linha, e
 *     depois de remover o papel aceita gente nova;
 *  4. **o papel vem conferido contra a lista**: representante legal, comercial
 *     e lixo da requisição são recusados, e os dois primeiros continuam
 *     aparecendo em leitura;
 *  5. **a escrita é auditada campo a campo**, com valor anterior e novo, na
 *     mesma transação, e gravação sem diferença não inventa trilha;
 *  6. **a remoção é lógica e auditada**: a linha sai da tela e continua no
 *     histórico;
 *  7. **a validação é a do cadastro** (seção 4.3): nome obrigatório, um canal
 *     basta, e-mail e telefone conferidos, limites cobrados.
 */
import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { cenarioDuasEmpresas, ctxComPapel, T0, type Cenario } from '../ajuda/cenario.ts';
import {
  ACAO_CONTATO,
  historicoDeContatos,
  meusContatos,
  removerContato,
  salvarContato,
  totalDoHistoricoDeContatos,
  validarContato,
  type EntradaContato,
} from '../../lib/central/contatos.ts';
import { EscopoIncorretoError, PermissaoNegadaError } from '../../lib/auth/rbac.ts';
import { definirEscritor } from '../../lib/log.ts';

definirEscritor(() => {});

const AGORA = T0.toISOString();

const ESCRITA = {
  ator: { tipo: 'USUARIO' as const, userId: 'usr_a', nome: 'Ana (Alfa)', email: 'ana@alfa.test' },
  origem: { area: 'CENTRAL' as const, ip: '198.51.100.9', userAgent: 'teste' },
};

const ESCRITA_B = {
  ator: { tipo: 'USUARIO' as const, userId: 'usr_b', nome: 'Bia (Beta)', email: 'bia@beta.test' },
  origem: { area: 'CENTRAL' as const, ip: '198.51.100.10', userAgent: 'teste' },
};

/** Entrada válida; o teste muda só o campo que lhe interessa. */
function entrada(mudancas: Partial<EntradaContato> = {}): EntradaContato {
  return {
    tipo: 'FINANCEIRO',
    nome: 'Marina Souza',
    email: 'financeiro@alfaleiloes.com.br',
    telefone: '(41) 3333-4444',
    cargo: 'Coordenadora financeira',
    observacao: 'Atende das 9h às 17h.',
    ...mudancas,
  };
}

/** Contato preenchido pela equipe da Flex, que esta tela só mostra. */
function comContatoDaFlex(c: Cenario, tipo: string, organizacao = 'org_a'): void {
  c.db.run(
    `INSERT INTO organization_contatos
       (id, organization_id, tipo, nome, email, criado_em, atualizado_em)
     VALUES (?, ?, ?, ?, ?, ?, ?)`,
    [`oct_${tipo.toLowerCase()}_${organizacao}`, organizacao, tipo, 'Joana Prado', 'joana@x.test', AGORA, AGORA],
  );
}

function papeisVivos(c: Cenario, organizacao: string): string[] {
  return c.db
    .query<{ tipo: string }>(
      `SELECT tipo FROM organization_contatos
        WHERE organization_id = ? AND excluido_em IS NULL ORDER BY tipo`,
      [organizacao],
    )
    .map((linha) => linha.tipo);
}

// ---------------------------------------------------------------------------
// Validação
// ---------------------------------------------------------------------------

describe('validação do contato', () => {
  test('nome é obrigatório', () => {
    const { erros } = validarContato(entrada({ nome: '  ' }));
    assert.equal(erros.nome, 'Informe o nome do contato.');
  });

  test('um canal basta: sem e-mail e sem telefone, recusa', () => {
    const semNada = validarContato(entrada({ email: '', telefone: '' }));
    assert.equal(semNada.erros.email, 'Informe e-mail ou telefone deste contato.');

    const soEmail = validarContato(entrada({ telefone: '' }));
    assert.deepEqual(soEmail.erros, {});
    assert.equal(soEmail.valores.telefone, null);

    const soTelefone = validarContato(entrada({ email: '' }));
    assert.deepEqual(soTelefone.erros, {});
    // O banco guarda só dígitos; a tela é que formata.
    assert.equal(soTelefone.valores.telefone, '4133334444');
  });

  test('e-mail e telefone implausíveis são recusados', () => {
    assert.equal(validarContato(entrada({ email: 'marina@' })).erros.email, 'Esse e-mail não parece válido.');
    assert.ok(validarContato(entrada({ telefone: '1234' })).erros.telefone);
  });

  test('limites de nome, cargo e observação são cobrados', () => {
    const longo = validarContato(
      entrada({ nome: 'a'.repeat(121), cargo: 'b'.repeat(81), observacao: 'c'.repeat(601) }),
    );
    assert.ok(longo.erros.nome);
    assert.ok(longo.erros.cargo);
    assert.ok(longo.erros.observacao);
  });

  test('e-mail chega em caixa baixa e campo vazio vira nulo, não string vazia', () => {
    const { valores } = validarContato(
      entrada({ email: 'Financeiro@Alfa.Test', cargo: '', observacao: '' }),
    );
    assert.equal(valores.email, 'financeiro@alfa.test');
    assert.equal(valores.cargo, null);
    assert.equal(valores.observacao, null);
  });

  test('papel fora da lista não é aceito como veio da requisição', () => {
    for (const tipo of ['REPRESENTANTE_LEGAL', 'COMERCIAL', 'OUTRO', 'administrativo', 'x']) {
      assert.equal(validarContato(entrada({ tipo })).tipo, null, `${tipo} não é papel da Central`);
    }
    for (const tipo of ['ADMINISTRATIVO', 'FINANCEIRO', 'TECNICO']) {
      assert.equal(validarContato(entrada({ tipo })).tipo, tipo);
    }
  });
});

// ---------------------------------------------------------------------------
// Leitura
// ---------------------------------------------------------------------------

describe('leitura dos contatos', () => {
  test('empresa sem contato nenhum vê os três papéis vazios, e não um erro', () => {
    const c = cenarioDuasEmpresas();
    const visao = meusContatos(c.db, c.ctxClienteA);

    assert.deepEqual(Object.keys(visao.gerenciaveis).sort(), [
      'ADMINISTRATIVO',
      'FINANCEIRO',
      'TECNICO',
    ]);
    assert.equal(visao.gerenciaveis.FINANCEIRO, null);
    assert.deepEqual(visao.outros, []);
    assert.deepEqual(visao.historico, []);
    assert.equal(visao.historicoTotal, 0);
    assert.equal(visao.podeEditar, true);
  });

  test('representante legal e comercial aparecem em leitura, fora dos gerenciáveis', () => {
    const c = cenarioDuasEmpresas();
    comContatoDaFlex(c, 'REPRESENTANTE_LEGAL');
    comContatoDaFlex(c, 'COMERCIAL');

    const visao = meusContatos(c.db, c.ctxClienteA);
    assert.deepEqual(
      visao.outros.map((o) => o.papel).sort(),
      ['Comercial', 'Representante legal'],
    );
    assert.equal(visao.gerenciaveis.ADMINISTRATIVO, null);
  });

  test('isolamento: o contato de Beta não aparece para Alfa', () => {
    const c = cenarioDuasEmpresas();
    assert.equal(salvarContato(c.db, c.ctxClienteB, entrada({ nome: 'Bruno (Beta)' }), ESCRITA_B).ok, true);

    const alfa = meusContatos(c.db, c.ctxClienteA);
    assert.equal(alfa.gerenciaveis.FINANCEIRO, null);
    assert.equal(JSON.stringify(alfa).includes('Bruno (Beta)'), false);

    const beta = meusContatos(c.db, c.ctxClienteB);
    assert.equal(beta.gerenciaveis.FINANCEIRO?.nome, 'Bruno (Beta)');
  });

  test('telefone sai formatado na leitura e cru para o formulário', () => {
    const c = cenarioDuasEmpresas();
    assert.equal(salvarContato(c.db, c.ctxClienteA, entrada(), ESCRITA).ok, true);

    const contato = meusContatos(c.db, c.ctxClienteA).gerenciaveis.FINANCEIRO;
    assert.equal(contato?.telefone, '(41) 3333-4444');
    assert.equal(contato?.telefoneCru, '4133334444');
  });

  test('sessão da equipe Flex é recusada por escopo', () => {
    const c = cenarioDuasEmpresas();
    assert.throws(() => meusContatos(c.db, c.ctxFlex), EscopoIncorretoError);
    assert.throws(() => historicoDeContatos(c.db, c.ctxFlex), EscopoIncorretoError);
    assert.throws(() => totalDoHistoricoDeContatos(c.db, c.ctxFlex), EscopoIncorretoError);
  });

  test('perfil de cliente sem `cadastro.ler` não lê os contatos', () => {
    const c = cenarioDuasEmpresas();
    c.db.run(
      `INSERT INTO roles (id, chave, nome, escopo, descricao) VALUES
         ('rol_cli_nada', 'cliente_nada', 'Sem permissão', 'CLIENTE', 'papel de teste')`,
    );
    const ctx = ctxComPapel(c.db, 'cliente_nada');
    assert.throws(() => meusContatos(c.db, ctx), PermissaoNegadaError);
    assert.throws(() => historicoDeContatos(c.db, ctx), PermissaoNegadaError);
    assert.throws(() => totalDoHistoricoDeContatos(c.db, ctx), PermissaoNegadaError);
  });
});

// ---------------------------------------------------------------------------
// Escrita
// ---------------------------------------------------------------------------

describe('gravação do contato', () => {
  test('cria o contato e audita cada campo com valor anterior e novo', () => {
    const c = cenarioDuasEmpresas();

    const r = salvarContato(c.db, c.ctxClienteA, entrada(), ESCRITA);
    assert.equal(r.ok, true, JSON.stringify(r));
    if (!r.ok) throw new Error('inalcançável');
    assert.equal(r.criado, true);
    assert.equal(r.papel, 'Financeiro');

    const linha = c.db.one<{ nome: string; email: string; telefone: string; tipo: string }>(
      `SELECT nome, email, telefone, tipo FROM organization_contatos
        WHERE organization_id = ? AND excluido_em IS NULL`,
      ['org_a'],
    );
    assert.equal(linha?.tipo, 'FINANCEIRO');
    assert.equal(linha?.nome, 'Marina Souza');
    assert.equal(linha?.telefone, '4133334444');

    const trilha = c.db.query<{ campo: string; valor_anterior: string | null; valor_novo: string }>(
      'SELECT campo, valor_anterior, valor_novo FROM audit_log WHERE acao = ? AND organization_id = ?',
      [ACAO_CONTATO.salvo, 'org_a'],
    );
    assert.equal(trilha.length, r.alterados.length);
    const nome = trilha.find((l) => l.campo === 'nome');
    assert.equal(nome?.valor_anterior, null);
    assert.equal(nome?.valor_novo, 'Marina Souza');
  });

  test('gravar de novo atualiza a mesma linha: um papel, uma pessoa', () => {
    const c = cenarioDuasEmpresas();
    assert.equal(salvarContato(c.db, c.ctxClienteA, entrada(), ESCRITA).ok, true);

    const r = salvarContato(c.db, c.ctxClienteA, entrada({ nome: 'Rita Alves' }), ESCRITA);
    assert.equal(r.ok, true);
    if (!r.ok) throw new Error('inalcançável');
    assert.equal(r.criado, false);
    assert.deepEqual(r.alterados, ['Nome']);

    const vivas = c.db.query<{ id: string }>(
      `SELECT id FROM organization_contatos
        WHERE organization_id = ? AND tipo = 'FINANCEIRO' AND excluido_em IS NULL`,
      ['org_a'],
    );
    assert.equal(vivas.length, 1);

    const troca = c.db.one<{ valor_anterior: string; valor_novo: string }>(
      `SELECT valor_anterior, valor_novo FROM audit_log
        WHERE acao = ? AND organization_id = ? AND campo = 'nome'
        ORDER BY ocorrido_em DESC, id DESC LIMIT 1`,
      [ACAO_CONTATO.salvo, 'org_a'],
    );
    assert.equal(troca?.valor_anterior, 'Marina Souza');
    assert.equal(troca?.valor_novo, 'Rita Alves');
  });

  test('gravação sem diferença não inventa trilha nem alteração', () => {
    const c = cenarioDuasEmpresas();
    assert.equal(salvarContato(c.db, c.ctxClienteA, entrada(), ESCRITA).ok, true);

    const contar = () =>
      Number(
        c.db.one<{ n: number }>(
          'SELECT COUNT(*) AS n FROM audit_log WHERE acao = ? AND organization_id = ?',
          [ACAO_CONTATO.salvo, 'org_a'],
        )?.n ?? 0,
      );
    const antes = contar();

    const r = salvarContato(c.db, c.ctxClienteA, entrada(), ESCRITA);
    assert.equal(r.ok, true);
    if (!r.ok) throw new Error('inalcançável');
    assert.deepEqual(r.alterados, []);
    assert.equal(contar(), antes);
  });

  test('os três papéis convivem, cada um na sua linha', () => {
    const c = cenarioDuasEmpresas();
    for (const tipo of ['ADMINISTRATIVO', 'FINANCEIRO', 'TECNICO']) {
      assert.equal(salvarContato(c.db, c.ctxClienteA, entrada({ tipo }), ESCRITA).ok, true, tipo);
    }
    assert.deepEqual(papeisVivos(c, 'org_a'), ['ADMINISTRATIVO', 'FINANCEIRO', 'TECNICO']);
  });

  test('papel fora da lista é recusado antes de qualquer escrita', () => {
    const c = cenarioDuasEmpresas();
    for (const tipo of ['REPRESENTANTE_LEGAL', 'COMERCIAL', 'OUTRO', 'DROP TABLE']) {
      const r = salvarContato(c.db, c.ctxClienteA, entrada({ tipo }), ESCRITA);
      assert.equal(r.ok, false, tipo);
      if (!r.ok) assert.equal(r.motivo, 'tipo_desconhecido');
    }
    assert.deepEqual(papeisVivos(c, 'org_a'), []);
  });

  test('entrada inválida recusa com erro por campo e não grava nada', () => {
    const c = cenarioDuasEmpresas();
    const r = salvarContato(c.db, c.ctxClienteA, entrada({ nome: '' }), ESCRITA);
    assert.equal(r.ok, false);
    if (r.ok) throw new Error('inalcançável');
    assert.equal(r.motivo, 'invalido');
    assert.ok(r.erros?.nome);
    assert.deepEqual(papeisVivos(c, 'org_a'), []);
  });

  test('isolamento: gravar na sessão de Beta não toca o contato de Alfa', () => {
    const c = cenarioDuasEmpresas();
    assert.equal(salvarContato(c.db, c.ctxClienteA, entrada(), ESCRITA).ok, true);
    assert.equal(
      salvarContato(c.db, c.ctxClienteB, entrada({ nome: 'Bruno (Beta)' }), ESCRITA_B).ok,
      true,
    );

    assert.equal(meusContatos(c.db, c.ctxClienteA).gerenciaveis.FINANCEIRO?.nome, 'Marina Souza');
    assert.equal(meusContatos(c.db, c.ctxClienteB).gerenciaveis.FINANCEIRO?.nome, 'Bruno (Beta)');
  });

  test('sessão da equipe Flex é recusada por escopo, na escrita e na remoção', () => {
    const c = cenarioDuasEmpresas();
    assert.throws(() => salvarContato(c.db, c.ctxFlex, entrada(), ESCRITA), EscopoIncorretoError);
    assert.throws(
      () => removerContato(c.db, c.ctxFlex, 'FINANCEIRO', ESCRITA),
      EscopoIncorretoError,
    );
  });

  test('perfil de cliente sem `cadastro.editar` não grava nem remove', () => {
    const c = cenarioDuasEmpresas();
    assert.equal(salvarContato(c.db, c.ctxClienteA, entrada(), ESCRITA).ok, true);

    // Financeiro, técnico e consulta leem a ficha e não a alteram
    // (`001_base.sql`): os contatos seguem a mesma chave `cadastro.editar`.
    for (const papel of ['CLIENTE_FINANCEIRO', 'CLIENTE_TECNICO', 'CLIENTE_CONSULTA']) {
      const ctx = ctxComPapel(c.db, papel);
      const gravacao = salvarContato(c.db, ctx, entrada({ nome: 'Quem não pode' }), ESCRITA);
      assert.equal(gravacao.ok, false, papel);
      if (!gravacao.ok) assert.equal(gravacao.motivo, 'sem_permissao');

      const remocao = removerContato(c.db, ctx, 'FINANCEIRO', ESCRITA);
      assert.equal(remocao.ok, false, papel);
      if (!remocao.ok) assert.equal(remocao.motivo, 'sem_permissao');

      // E a leitura desse perfil diz a verdade sobre o que ele pode fazer.
      assert.equal(meusContatos(c.db, ctx).podeEditar, false, papel);
    }

    assert.equal(meusContatos(c.db, c.ctxClienteA).gerenciaveis.FINANCEIRO?.nome, 'Marina Souza');
  });
});

// ---------------------------------------------------------------------------
// Remoção
// ---------------------------------------------------------------------------

describe('remoção do contato', () => {
  test('esvaziar é exclusão lógica, auditada, e o papel volta a aceitar gente', () => {
    const c = cenarioDuasEmpresas();
    assert.equal(salvarContato(c.db, c.ctxClienteA, entrada(), ESCRITA).ok, true);

    const r = removerContato(c.db, c.ctxClienteA, 'FINANCEIRO', ESCRITA);
    assert.equal(r.ok, true, JSON.stringify(r));
    if (!r.ok) throw new Error('inalcançável');
    assert.equal(r.removido, true);

    // A linha continua no banco, marcada; a tela já não a mostra.
    const linha = c.db.one<{ excluido_em: string | null; nome: string }>(
      `SELECT excluido_em, nome FROM organization_contatos
        WHERE organization_id = ? AND tipo = 'FINANCEIRO'`,
      ['org_a'],
    );
    assert.ok(linha?.excluido_em);
    assert.equal(meusContatos(c.db, c.ctxClienteA).gerenciaveis.FINANCEIRO, null);

    const evento = c.db.one<{ campo: string; valor_anterior: string }>(
      'SELECT campo, valor_anterior FROM audit_log WHERE acao = ? AND organization_id = ?',
      [ACAO_CONTATO.removido, 'org_a'],
    );
    assert.equal(evento?.campo, 'FINANCEIRO');
    assert.ok(String(evento?.valor_anterior).includes('Marina Souza'));

    // O papel vazio aceita a próxima pessoa, sem esbarrar no índice único.
    const novo = salvarContato(c.db, c.ctxClienteA, entrada({ nome: 'Rita Alves' }), ESCRITA);
    assert.equal(novo.ok, true, JSON.stringify(novo));
    if (!novo.ok) throw new Error('inalcançável');
    assert.equal(novo.criado, true);
    assert.equal(meusContatos(c.db, c.ctxClienteA).gerenciaveis.FINANCEIRO?.nome, 'Rita Alves');
  });

  test('remover papel vazio recusa, e não grava evento nenhum', () => {
    const c = cenarioDuasEmpresas();
    const r = removerContato(c.db, c.ctxClienteA, 'TECNICO', ESCRITA);
    assert.equal(r.ok, false);
    if (r.ok) throw new Error('inalcançável');
    assert.equal(r.motivo, 'sem_contato');

    const n = c.db.one<{ n: number }>('SELECT COUNT(*) AS n FROM audit_log WHERE acao = ?', [
      ACAO_CONTATO.removido,
    ]);
    assert.equal(Number(n?.n ?? 0), 0);
  });

  test('papel fora da lista não remove contato da equipe da Flex', () => {
    const c = cenarioDuasEmpresas();
    comContatoDaFlex(c, 'COMERCIAL');

    const r = removerContato(c.db, c.ctxClienteA, 'COMERCIAL', ESCRITA);
    assert.equal(r.ok, false);
    if (r.ok) throw new Error('inalcançável');
    assert.equal(r.motivo, 'tipo_desconhecido');
    assert.deepEqual(papeisVivos(c, 'org_a'), ['COMERCIAL']);
  });

  test('isolamento: remover em Beta não esvazia o papel de Alfa', () => {
    const c = cenarioDuasEmpresas();
    assert.equal(salvarContato(c.db, c.ctxClienteA, entrada(), ESCRITA).ok, true);
    assert.equal(salvarContato(c.db, c.ctxClienteB, entrada(), ESCRITA_B).ok, true);

    assert.equal(removerContato(c.db, c.ctxClienteB, 'FINANCEIRO', ESCRITA_B).ok, true);

    assert.deepEqual(papeisVivos(c, 'org_a'), ['FINANCEIRO']);
    assert.deepEqual(papeisVivos(c, 'org_b'), []);
  });
});

// ---------------------------------------------------------------------------
// Histórico
// ---------------------------------------------------------------------------

describe('histórico de contatos', () => {
  test('mostra o papel, o campo e a remoção, só da empresa da sessão', () => {
    const c = cenarioDuasEmpresas();
    assert.equal(salvarContato(c.db, c.ctxClienteA, entrada(), ESCRITA).ok, true);
    assert.equal(salvarContato(c.db, c.ctxClienteB, entrada({ nome: 'Bruno (Beta)' }), ESCRITA_B).ok, true);
    assert.equal(removerContato(c.db, c.ctxClienteA, 'FINANCEIRO', ESCRITA).ok, true);

    const historico = historicoDeContatos(c.db, c.ctxClienteA);
    assert.ok(historico.length > 0);
    for (const item of historico) {
      assert.equal(item.papel, 'Financeiro');
      assert.equal(item.autor, 'Ana (Alfa)');
    }
    assert.equal(historico.some((i) => i.removido && i.campo === null), true);
    assert.equal(historico.some((i) => i.campo === 'Nome' && i.para === 'Marina Souza'), true);
    // Nada de Beta atravessa.
    assert.equal(JSON.stringify(historico).includes('Bruno (Beta)'), false);

    const total = totalDoHistoricoDeContatos(c.db, c.ctxClienteA);
    assert.equal(total, historico.length);
  });

  test('o total conta o mesmo recorte da lista cortada', () => {
    const c = cenarioDuasEmpresas();
    assert.equal(salvarContato(c.db, c.ctxClienteA, entrada(), ESCRITA).ok, true);

    const total = totalDoHistoricoDeContatos(c.db, c.ctxClienteA);
    const cortado = historicoDeContatos(c.db, c.ctxClienteA, 2);
    assert.equal(cortado.length, 2);
    assert.ok(total > cortado.length);
  });

  test('ação de outra natureza não entra na lista', () => {
    const c = cenarioDuasEmpresas();
    assert.equal(salvarContato(c.db, c.ctxClienteA, entrada(), ESCRITA).ok, true);
    const antes = totalDoHistoricoDeContatos(c.db, c.ctxClienteA);

    c.db.run(
      `INSERT INTO audit_log (id, ator_tipo, ocorrido_em, origem_area, organization_id, acao, entidade, campo)
       VALUES ('aud_x', 'USUARIO', ?, 'PAINEL', 'org_a', 'cliente.observacao.alterada', 'organizations', 'observacao_interna')`,
      [AGORA],
    );

    assert.equal(totalDoHistoricoDeContatos(c.db, c.ctxClienteA), antes);
    assert.equal(
      historicoDeContatos(c.db, c.ctxClienteA).some((i) => i.campo === 'observacao_interna'),
      false,
    );
  });
});
