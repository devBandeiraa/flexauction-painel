/**
 * Dados de cobrança e contato financeiro na Central (tarefa 5.9, seção 5.5).
 *
 * O que este arquivo afirma:
 *
 *  1. **cada função confere a própria permissão e o próprio escopo** (D-250,
 *     D-252): sessão da Flex é recusada por escopo, perfil sem `financeiro.ler`
 *     não lê, e perfil sem `pagamento.gerenciar` — inclusive o administrador da
 *     empresa — não grava;
 *  2. **a leitura e a gravação são da empresa da sessão**: o dado de Beta não
 *     aparece para Alfa, nem na tela, nem no histórico, e pedir o id do contato
 *     de Beta numa requisição de Alfa é recusa;
 *  3. **linha ausente é linha vazia**: a tela não quebra, e ler não cria nada;
 *  4. **a validação roda no servidor**, campo a campo e em conjunto: e-mail,
 *     CEP, UF, CNPJ com dígito verificador, telefone, limites, endereço pela
 *     metade e razão social sem CNPJ;
 *  5. **a escrita é auditada campo a campo**, com valor anterior e valor novo,
 *     **na mesma transação**: trilha que falha não deixa dado gravado;
 *  6. **o contato é uma referência conferida**: só contato financeiro vivo da
 *     própria empresa, e o técnico não serve;
 *  7. **nenhum dado de cartão** tem lugar nesta tabela.
 */
import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { cenarioDuasEmpresas, ctxComPapel, T0, type Cenario } from '../ajuda/cenario.ts';
import { bancoComTrilhaQuebrada, TrilhaQuebradaError } from '../ajuda/trilha.ts';
import {
  ACAO_COBRANCA,
  gravarDadosDeCobranca,
  historicoDeCobranca,
  lerDadosDeCobranca,
  podeGravarDadosDeCobranca,
  totalDoHistoricoDeCobranca,
  validarDadosDeCobranca,
  type EntradaCobranca,
} from '../../lib/central/dados-cobranca.ts';
import { EscopoIncorretoError, PermissaoNegadaError } from '../../lib/auth/rbac.ts';
import type { Banco } from '../../lib/db/driver.ts';
import type { Contexto } from '../../lib/tenant/contexto.ts';
import { definirEscritor } from '../../lib/log.ts';

definirEscritor(() => {});

const AGORA = T0.toISOString();

const ESCRITA = {
  ator: { tipo: 'USUARIO' as const, userId: 'usr_a', nome: 'Ana (Alfa)', email: 'ana@alfa.test' },
  origem: { area: 'CENTRAL' as const, ip: '198.51.100.9', userAgent: 'teste' },
};

/** Entrada válida e completa; o teste muda só o campo que lhe interessa. */
function entrada(mudancas: Partial<EntradaCobranca> = {}): EntradaCobranca {
  return {
    email: 'financeiro@alfaleiloes.com.br',
    telefone: '(41) 3333-4444',
    cep: '80010-010',
    logradouro: 'Rua XV de Novembro',
    numero: '1200',
    complemento: 'Sala 8',
    bairro: 'Centro',
    cidade: 'Curitiba',
    uf: 'PR',
    razaoSocial: 'Alfa Participações Ltda',
    // CNPJ com dígito verificador válido.
    cnpj: '11.222.333/0001-81',
    observacao: 'Centro de custo 42.',
    contato: '',
    ...mudancas,
  };
}

/** Entrada vazia: nenhum campo informado, que é estado válido. */
function vazia(mudancas: Partial<EntradaCobranca> = {}): EntradaCobranca {
  return {
    email: '',
    telefone: '',
    cep: '',
    logradouro: '',
    numero: '',
    complemento: '',
    bairro: '',
    cidade: '',
    uf: '',
    razaoSocial: '',
    cnpj: '',
    observacao: '',
    contato: '',
    ...mudancas,
  };
}

/** Um contato da empresa, do tipo pedido. Devolve o id. */
function comContato(
  c: Cenario,
  tipo: string,
  organizacao = 'org_a',
  nome = 'Marina Souza',
): string {
  const id = `oct_${tipo.toLowerCase()}_${organizacao}`;
  c.db.run(
    `INSERT INTO organization_contatos
       (id, organization_id, tipo, nome, email, telefone, criado_em, atualizado_em)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
    [id, organizacao, tipo, nome, 'marina@x.test', '4133334444', AGORA, AGORA],
  );
  return id;
}

/** Contexto do financeiro do cliente — o único papel que grava aqui. */
function ctxFinanceiro(db: Banco, organizacao = 'org_a'): Contexto {
  return ctxComPapel(db, 'CLIENTE_FINANCEIRO', organizacao, {
    sufixo: organizacao,
  });
}

function linhaDoBanco(c: Cenario, organizacao: string) {
  return c.db.one<Record<string, string | null>>(
    `SELECT email_cobranca, cep, cidade, uf, cnpj_faturamento, contato_financeiro_id
       FROM dados_cobranca WHERE organization_id = ?`,
    [organizacao],
  );
}

// ---------------------------------------------------------------------------
// Validação
// ---------------------------------------------------------------------------

describe('validação dos dados de cobrança', () => {
  test('entrada vazia é válida: quem não informa nada é faturado pelo cadastro', () => {
    const { erros, valores } = validarDadosDeCobranca(vazia());
    assert.deepEqual(erros, {});
    assert.equal(valores.email_cobranca, null);
    assert.equal(valores.cep, null);
    assert.equal(valores.contato_financeiro_id, null);
  });

  test('entrada completa é válida e normaliza para o formato do banco', () => {
    const { erros, valores } = validarDadosDeCobranca(entrada());
    assert.deepEqual(erros, {});
    // Telefone, CEP e CNPJ entram só com dígitos; a tela é que formata.
    assert.equal(valores.telefone_cobranca, '4133334444');
    assert.equal(valores.cep, '80010010');
    assert.equal(valores.cnpj_faturamento, '11222333000181');
    assert.equal(valores.uf, 'PR');
  });

  test('e-mail implausível é recusado', () => {
    assert.ok(validarDadosDeCobranca(entrada({ email: 'financeiro@' })).erros.email);
  });

  test('telefone sem DDD é recusado', () => {
    assert.ok(validarDadosDeCobranca(entrada({ telefone: '3333-4444' })).erros.telefone);
  });

  test('CEP com menos de oito dígitos é recusado', () => {
    assert.ok(validarDadosDeCobranca(entrada({ cep: '8001001' })).erros.cep);
  });

  test('UF fora da lista é recusada', () => {
    assert.ok(validarDadosDeCobranca(entrada({ uf: 'XX' })).erros.uf);
    // Minúscula é aceita e normalizada: digitação, não erro.
    const minuscula = validarDadosDeCobranca(entrada({ uf: 'pr' }));
    assert.equal(minuscula.erros.uf, undefined);
    assert.equal(minuscula.valores.uf, 'PR');
  });

  test('CNPJ com dígito verificador errado é recusado', () => {
    assert.ok(validarDadosDeCobranca(entrada({ cnpj: '11.222.333/0001-99' })).erros.cnpj);
    assert.ok(validarDadosDeCobranca(entrada({ cnpj: '1122233300018' })).erros.cnpj);
    // Todos os dígitos iguais passa no módulo 11 e não é CNPJ.
    assert.ok(validarDadosDeCobranca(entrada({ cnpj: '11111111111111' })).erros.cnpj);
  });

  test('endereço pela metade é recusado, campo a campo', () => {
    const meio = validarDadosDeCobranca(vazia({ cidade: 'Curitiba' }));
    assert.ok(meio.erros.cep);
    assert.ok(meio.erros.logradouro);
    assert.ok(meio.erros.numero);
    assert.ok(meio.erros.uf);
    assert.equal(meio.erros.cidade, undefined);
  });

  test('complemento vazio não obriga o endereço inteiro', () => {
    const semComplemento = validarDadosDeCobranca(entrada({ complemento: '' }));
    assert.deepEqual(semComplemento.erros, {});
  });

  test('só o complemento também é endereço pela metade', () => {
    const so = validarDadosDeCobranca(vazia({ complemento: 'Sala 8' }));
    assert.ok(so.erros.cep);
    assert.ok(so.erros.logradouro);
    assert.ok(so.erros.cidade);
  });

  test('razão social e CNPJ de faturamento andam juntos', () => {
    assert.ok(validarDadosDeCobranca(entrada({ cnpj: '' })).erros.cnpj);
    assert.ok(validarDadosDeCobranca(entrada({ razaoSocial: '' })).erros.razaoSocial);
  });

  test('limites de texto são cobrados', () => {
    const longo = validarDadosDeCobranca(
      entrada({
        logradouro: 'a'.repeat(181),
        bairro: 'b'.repeat(81),
        razaoSocial: 'c'.repeat(201),
        observacao: 'd'.repeat(601),
      }),
    );
    assert.ok(longo.erros.logradouro);
    assert.ok(longo.erros.bairro);
    assert.ok(longo.erros.razaoSocial);
    assert.ok(longo.erros.observacao);
  });

  test('a observação da nota recusa o que parece número de cartão', () => {
    // Achado da revisão do portão da fase 5: é o campo de texto mais largo que
    // o cliente digita no financeiro, e o valor vai cru para a trilha
    // append-only. A última trava é o gatilho da migração 103.
    for (const texto of [
      'Pagar no cartão 4111111111111111, por favor.',
      'Cartao 4111 1111 1111 1111',
      'Use o 4111-1111-1111-1111',
    ]) {
      assert.ok(
        validarDadosDeCobranca(entrada({ observacao: texto })).erros.observacao,
        texto,
      );
    }

    // Número curto de verdade — centro de custo, pedido — continua passando.
    assert.equal(
      validarDadosDeCobranca(entrada({ observacao: 'Centro de custo 4821, pedido 99.' })).erros
        .observacao,
      undefined,
    );
  });
});

// ---------------------------------------------------------------------------
// Guarda e escopo
// ---------------------------------------------------------------------------

describe('guarda própria de cada função', () => {
  test('sessão da Flex é recusada por escopo', () => {
    const c = cenarioDuasEmpresas();
    assert.throws(() => lerDadosDeCobranca(c.db, c.ctxFlex), EscopoIncorretoError);
    assert.throws(() => historicoDeCobranca(c.db, c.ctxFlex), EscopoIncorretoError);
    assert.throws(() => totalDoHistoricoDeCobranca(c.db, c.ctxFlex), EscopoIncorretoError);
    assert.throws(
      () => gravarDadosDeCobranca(c.db, c.ctxFlex, entrada(), ESCRITA),
      EscopoIncorretoError,
    );
  });

  test('perfil sem financeiro.ler não lê', () => {
    const c = cenarioDuasEmpresas();
    const tecnico = ctxComPapel(c.db, 'CLIENTE_TECNICO');
    assert.throws(() => lerDadosDeCobranca(c.db, tecnico), PermissaoNegadaError);
    assert.throws(() => historicoDeCobranca(c.db, tecnico), PermissaoNegadaError);
  });

  test('gravação sem pagamento.gerenciar é negada, inclusive para o administrador', () => {
    const c = cenarioDuasEmpresas();
    // `ctxClienteA` é CLIENTE_ADMIN: vê o financeiro e não mexe na cobrança.
    assert.equal(podeGravarDadosDeCobranca(c.ctxClienteA), false);
    const recusa = gravarDadosDeCobranca(c.db, c.ctxClienteA, entrada(), ESCRITA);
    assert.equal(recusa.ok, false);
    assert.equal(recusa.ok === false && recusa.motivo, 'sem_permissao');
    // E nada foi gravado.
    assert.equal(linhaDoBanco(c, 'org_a'), null);
    assert.equal(totalDoHistoricoDeCobranca(c.db, c.ctxClienteA), 0);
  });

  test('o financeiro do cliente grava', () => {
    const c = cenarioDuasEmpresas();
    const fin = ctxFinanceiro(c.db);
    assert.equal(podeGravarDadosDeCobranca(fin), true);
    assert.equal(gravarDadosDeCobranca(c.db, fin, entrada(), ESCRITA).ok, true);
  });
});

// ---------------------------------------------------------------------------
// Leitura
// ---------------------------------------------------------------------------

describe('leitura', () => {
  test('linha ausente é linha vazia, e ler não cria nada', () => {
    const c = cenarioDuasEmpresas();
    const dados = lerDadosDeCobranca(c.db, c.ctxClienteA);

    assert.equal(dados.vazio, true);
    assert.equal(dados.valores.email, null);
    assert.equal(dados.valores.cnpj, null);
    assert.equal(dados.contato, null);
    assert.deepEqual(dados.historico, []);
    assert.equal(dados.podeEditar, false);

    const n = c.db.one<{ n: number }>('SELECT COUNT(*) AS n FROM dados_cobranca');
    assert.equal(n?.n, 0, 'a leitura criou linha no banco');
  });

  test('depois de gravar, a tela mostra o valor formatado', () => {
    const c = cenarioDuasEmpresas();
    gravarDadosDeCobranca(c.db, ctxFinanceiro(c.db), entrada(), ESCRITA);

    const dados = lerDadosDeCobranca(c.db, c.ctxClienteA);
    assert.equal(dados.vazio, false);
    assert.equal(dados.valores.telefone, '(41) 3333-4444');
    assert.equal(dados.valores.cep, '80010-010');
    assert.equal(dados.valores.cnpj, '11.222.333/0001-81');
    // O formulário recebe o valor cru, sem máscara.
    assert.equal(dados.crus.cep, '80010010');
    assert.equal(dados.crus.cnpj, '11222333000181');
  });

  test('só os contatos financeiros vivos da empresa são escolhíveis', () => {
    const c = cenarioDuasEmpresas();
    const idA = comContato(c, 'FINANCEIRO', 'org_a');
    comContato(c, 'TECNICO', 'org_a');
    comContato(c, 'FINANCEIRO', 'org_b', 'Outra empresa');

    const dados = lerDadosDeCobranca(c.db, c.ctxClienteA);
    assert.deepEqual(
      dados.contatosEscolhiveis.map((x) => x.id),
      [idA],
    );
  });

  test('a linha vazia que a migração cria não quebra a tela nem conta como dado', () => {
    const c = cenarioDuasEmpresas();
    // É a linha que `102_dados_cobranca.sql` cria para cada empresa existente:
    // o cenário de teste nasce depois da migração, então ela entra à mão.
    c.db.run(
      `INSERT INTO dados_cobranca (id, organization_id, criado_em, atualizado_em)
       VALUES ('dco_vazia_a', 'org_a', ?, ?)`,
      [AGORA, AGORA],
    );

    const dados = lerDadosDeCobranca(c.db, c.ctxClienteA);
    assert.equal(dados.vazio, true);
    assert.equal(dados.valores.cidade, null);
    assert.equal(dados.contato, null);
    assert.equal(dados.crus.cep, '');

    // E gravar por cima dela atualiza a linha que já existe, sem criar outra.
    gravarDadosDeCobranca(c.db, ctxFinanceiro(c.db), entrada(), ESCRITA);
    const n = c.db.one<{ n: number }>(
      'SELECT COUNT(*) AS n FROM dados_cobranca WHERE organization_id = ?',
      ['org_a'],
    );
    assert.equal(n?.n, 1);
    assert.equal(linhaDoBanco(c, 'org_a')?.cidade, 'Curitiba');
  });

  test('formulário vazio em empresa sem linha não grava nada nem inventa trilha', () => {
    const c = cenarioDuasEmpresas();
    const fin = ctxFinanceiro(c.db);
    const r = gravarDadosDeCobranca(c.db, fin, vazia(), ESCRITA);

    assert.equal(r.ok, true);
    assert.deepEqual(r.ok === true && r.alterados, []);
    assert.equal(linhaDoBanco(c, 'org_a'), null, 'gravou linha toda nula sem trilha');
    assert.equal(totalDoHistoricoDeCobranca(c.db, fin), 0);
  });

  test('contato removido depois de escolhido continua aparecendo, marcado', () => {
    const c = cenarioDuasEmpresas();
    const id = comContato(c, 'FINANCEIRO', 'org_a');
    gravarDadosDeCobranca(c.db, ctxFinanceiro(c.db), entrada({ contato: id }), ESCRITA);

    c.db.run('UPDATE organization_contatos SET excluido_em = ? WHERE id = ?', [AGORA, id]);

    const dados = lerDadosDeCobranca(c.db, c.ctxClienteA);
    assert.equal(dados.contato?.id, id);
    assert.equal(dados.contato?.removido, true);
    assert.deepEqual(dados.contatosEscolhiveis, []);
  });
});

// ---------------------------------------------------------------------------
// Isolamento entre empresas
// ---------------------------------------------------------------------------

describe('isolamento entre empresas', () => {
  test('o dado de Beta não aparece para Alfa', () => {
    const c = cenarioDuasEmpresas();
    gravarDadosDeCobranca(
      c.db,
      ctxFinanceiro(c.db, 'org_b'),
      entrada({ email: 'beta@beta.test' }),
      ESCRITA,
    );

    const alfa = lerDadosDeCobranca(c.db, c.ctxClienteA);
    assert.equal(alfa.vazio, true);
    assert.equal(alfa.valores.email, null);
    assert.equal(totalDoHistoricoDeCobranca(c.db, c.ctxClienteA), 0);

    const beta = lerDadosDeCobranca(c.db, c.ctxClienteB);
    assert.equal(beta.valores.email, 'beta@beta.test');
    assert.ok(totalDoHistoricoDeCobranca(c.db, c.ctxClienteB) > 0);
  });

  test('gravar na empresa da sessão não toca a outra', () => {
    const c = cenarioDuasEmpresas();
    gravarDadosDeCobranca(c.db, ctxFinanceiro(c.db, 'org_a'), entrada(), ESCRITA);
    gravarDadosDeCobranca(
      c.db,
      ctxFinanceiro(c.db, 'org_b'),
      entrada({ cidade: 'Londrina', cep: '86010-000' }),
      ESCRITA,
    );

    assert.equal(linhaDoBanco(c, 'org_a')?.cidade, 'Curitiba');
    assert.equal(linhaDoBanco(c, 'org_b')?.cidade, 'Londrina');
  });

  test('pedir o id do contato da outra empresa é recusa', () => {
    const c = cenarioDuasEmpresas();
    const idDeBeta = comContato(c, 'FINANCEIRO', 'org_b', 'Pessoa da Beta');

    const recusa = gravarDadosDeCobranca(
      c.db,
      ctxFinanceiro(c.db, 'org_a'),
      entrada({ contato: idDeBeta }),
      ESCRITA,
    );

    assert.equal(recusa.ok, false);
    assert.equal(recusa.ok === false && recusa.motivo, 'contato_invalido');
    // E a recusa não gravou nada: nem a linha, nem os outros campos.
    assert.equal(linhaDoBanco(c, 'org_a'), null);
  });

  test('o histórico não resolve id de contato de outra empresa em nome', () => {
    const c = cenarioDuasEmpresas();
    const idDeBeta = comContato(c, 'FINANCEIRO', 'org_b', 'Pessoa da Beta');
    const fin = ctxFinanceiro(c.db, 'org_a');
    gravarDadosDeCobranca(c.db, fin, entrada(), ESCRITA);

    // Trilha forjada apontando para o contato da outra empresa: a tela tem de
    // mostrar o id cru, nunca o nome de alguém de outro cliente.
    c.db.run(
      `INSERT INTO audit_log
         (id, organization_id, acao, entidade, entidade_id, campo, valor_anterior,
          valor_novo, ator_tipo, ator_user_id, ator_nome, origem_area, ocorrido_em)
       VALUES (?, 'org_a', ?, 'dados_cobranca', 'x', 'contato_financeiro_id', NULL,
               ?, 'USUARIO', 'usr_a', 'Ana (Alfa)', 'CENTRAL', ?)`,
      ['aud_forjado', ACAO_COBRANCA, idDeBeta, AGORA],
    );

    const historico = historicoDeCobranca(c.db, c.ctxClienteA);
    const forjado = historico.find((h) => h.id === 'aud_forjado');
    assert.equal(forjado?.para, idDeBeta, 'o nome do contato de outra empresa vazou');
  });
});

// ---------------------------------------------------------------------------
// Contato conferido
// ---------------------------------------------------------------------------

describe('contato financeiro responsável', () => {
  test('contato financeiro vivo da própria empresa é aceito', () => {
    const c = cenarioDuasEmpresas();
    const id = comContato(c, 'FINANCEIRO', 'org_a');
    const r = gravarDadosDeCobranca(
      c.db,
      ctxFinanceiro(c.db),
      entrada({ contato: id }),
      ESCRITA,
    );
    assert.equal(r.ok, true);
    assert.equal(linhaDoBanco(c, 'org_a')?.contato_financeiro_id, id);
  });

  test('contato técnico não serve de responsável pela cobrança', () => {
    const c = cenarioDuasEmpresas();
    const tecnico = comContato(c, 'TECNICO', 'org_a');
    const recusa = gravarDadosDeCobranca(
      c.db,
      ctxFinanceiro(c.db),
      entrada({ contato: tecnico }),
      ESCRITA,
    );
    assert.equal(recusa.ok === false && recusa.motivo, 'contato_invalido');
  });

  test('o contato que já estava gravado não trava a tela depois de removido', () => {
    // O caso que a revisão da tarefa 5.9 encontrou: a empresa indica o
    // financeiro, depois o remove em "Contatos", e o formulário reenvia o id
    // que continua gravado. Reconferir esse id trancaria toda a tela — nenhum
    // endereço poderia mais ser corrigido.
    const c = cenarioDuasEmpresas();
    const id = comContato(c, 'FINANCEIRO', 'org_a');
    const fin = ctxFinanceiro(c.db);
    gravarDadosDeCobranca(c.db, fin, entrada({ contato: id }), ESCRITA);

    c.db.run('UPDATE organization_contatos SET excluido_em = ? WHERE id = ?', [AGORA, id]);
    assert.deepEqual(lerDadosDeCobranca(c.db, fin).contatosEscolhiveis, []);

    const r = gravarDadosDeCobranca(
      c.db,
      fin,
      entrada({ contato: id, cidade: 'Londrina' }),
      ESCRITA,
    );
    assert.equal(r.ok, true, 'a gravação foi recusada por um contato que não mudou');
    assert.deepEqual(r.ok === true && r.alterados, ['Cidade']);
    assert.equal(linhaDoBanco(c, 'org_a')?.cidade, 'Londrina');
    assert.equal(linhaDoBanco(c, 'org_a')?.contato_financeiro_id, id);
  });

  test('desindicar o contato removido continua sendo possível', () => {
    const c = cenarioDuasEmpresas();
    const id = comContato(c, 'FINANCEIRO', 'org_a');
    const fin = ctxFinanceiro(c.db);
    gravarDadosDeCobranca(c.db, fin, entrada({ contato: id }), ESCRITA);
    c.db.run('UPDATE organization_contatos SET excluido_em = ? WHERE id = ?', [AGORA, id]);

    const r = gravarDadosDeCobranca(c.db, fin, entrada({ contato: '' }), ESCRITA);
    assert.equal(r.ok, true);
    assert.equal(linhaDoBanco(c, 'org_a')?.contato_financeiro_id, null);
  });

  test('trocar por contato de outra empresa continua recusado mesmo havendo um gravado', () => {
    const c = cenarioDuasEmpresas();
    const meu = comContato(c, 'FINANCEIRO', 'org_a');
    const dela = comContato(c, 'FINANCEIRO', 'org_b', 'Pessoa da Beta');
    const fin = ctxFinanceiro(c.db);
    gravarDadosDeCobranca(c.db, fin, entrada({ contato: meu }), ESCRITA);

    const r = gravarDadosDeCobranca(c.db, fin, entrada({ contato: dela }), ESCRITA);
    assert.equal(r.ok === false && r.motivo, 'contato_invalido');
    assert.equal(linhaDoBanco(c, 'org_a')?.contato_financeiro_id, meu);
  });

  test('id inventado é recusado', () => {
    const c = cenarioDuasEmpresas();
    const recusa = gravarDadosDeCobranca(
      c.db,
      ctxFinanceiro(c.db),
      entrada({ contato: 'oct_nao_existe' }),
      ESCRITA,
    );
    assert.equal(recusa.ok === false && recusa.motivo, 'contato_invalido');
  });

  test('o banco é a segunda rede: o gatilho recusa contato de outra empresa', () => {
    const c = cenarioDuasEmpresas();
    const idDeBeta = comContato(c, 'FINANCEIRO', 'org_b');
    assert.throws(() =>
      c.db.run(
        `INSERT INTO dados_cobranca
           (id, organization_id, contato_financeiro_id, criado_em, atualizado_em)
         VALUES ('dco_x', 'org_a', ?, ?, ?)`,
        [idDeBeta, AGORA, AGORA],
      ),
    );
  });
});

// ---------------------------------------------------------------------------
// Trilha
// ---------------------------------------------------------------------------

describe('trilha de auditoria', () => {
  test('uma linha por campo preenchido, com valor anterior e valor novo', () => {
    const c = cenarioDuasEmpresas();
    const fin = ctxFinanceiro(c.db);

    const primeira = gravarDadosDeCobranca(c.db, fin, entrada(), ESCRITA);
    assert.equal(primeira.ok, true);
    // Doze campos informados (o contato ficou vazio).
    assert.equal(primeira.ok === true && primeira.alterados.length, 12);

    const segunda = gravarDadosDeCobranca(
      c.db,
      fin,
      entrada({ cidade: 'Londrina' }),
      ESCRITA,
    );
    assert.deepEqual(segunda.ok === true && segunda.alterados, ['Cidade']);

    const linha = c.db.one<{
      valor_anterior: string | null;
      valor_novo: string | null;
      ator_nome: string | null;
      origem_area: string | null;
      campo: string | null;
    }>(
      `SELECT valor_anterior, valor_novo, ator_nome, origem_area, campo
         FROM audit_log
        WHERE acao = ? AND campo = 'cidade'
        ORDER BY ocorrido_em DESC, id DESC
        LIMIT 1`,
      [ACAO_COBRANCA],
    );
    assert.equal(linha?.valor_anterior, 'Curitiba');
    assert.equal(linha?.valor_novo, 'Londrina');
    assert.equal(linha?.ator_nome, 'Ana (Alfa)');
    assert.equal(linha?.origem_area, 'CENTRAL');
  });

  test('gravação sem diferença não inventa trilha', () => {
    const c = cenarioDuasEmpresas();
    const fin = ctxFinanceiro(c.db);
    gravarDadosDeCobranca(c.db, fin, entrada(), ESCRITA);
    const antes = totalDoHistoricoDeCobranca(c.db, fin);

    const repetida = gravarDadosDeCobranca(c.db, fin, entrada(), ESCRITA);
    assert.deepEqual(repetida.ok === true && repetida.alterados, []);
    assert.equal(totalDoHistoricoDeCobranca(c.db, fin), antes);
  });

  test('apagar um campo entra na trilha como valor novo nulo', () => {
    const c = cenarioDuasEmpresas();
    const fin = ctxFinanceiro(c.db);
    gravarDadosDeCobranca(c.db, fin, entrada(), ESCRITA);
    gravarDadosDeCobranca(c.db, fin, vazia(), ESCRITA);

    const historico = historicoDeCobranca(c.db, fin);
    const apagado = historico.find((h) => h.campo === 'E-mail de cobrança');
    assert.equal(apagado?.para, null);
    assert.equal(apagado?.de, 'financeiro@alfaleiloes.com.br');
  });

  test('o histórico mostra o nome do contato, não o id opaco', () => {
    const c = cenarioDuasEmpresas();
    const id = comContato(c, 'FINANCEIRO', 'org_a', 'Marina Souza');
    const fin = ctxFinanceiro(c.db);
    gravarDadosDeCobranca(c.db, fin, entrada({ contato: id }), ESCRITA);

    const item = historicoDeCobranca(c.db, fin).find(
      (h) => h.campo === 'Contato financeiro responsável',
    );
    assert.equal(item?.para, 'Marina Souza');
  });

  test('o histórico formata telefone, CEP e CNPJ como a tela os mostra', () => {
    const c = cenarioDuasEmpresas();
    const fin = ctxFinanceiro(c.db);
    gravarDadosDeCobranca(c.db, fin, entrada(), ESCRITA);

    const historico = historicoDeCobranca(c.db, fin);
    assert.equal(historico.find((h) => h.campo === 'CEP')?.para, '80010-010');
    assert.equal(
      historico.find((h) => h.campo === 'CNPJ de faturamento')?.para,
      '11.222.333/0001-81',
    );
    assert.equal(
      historico.find((h) => h.campo === 'Telefone de cobrança')?.para,
      '(41) 3333-4444',
    );
  });

  test('trilha que falha desfaz a gravação: nada de dado sem trilha', () => {
    const c = cenarioDuasEmpresas();
    const fin = ctxFinanceiro(c.db);

    assert.throws(
      () => gravarDadosDeCobranca(bancoComTrilhaQuebrada(c.db), fin, entrada(), ESCRITA),
      TrilhaQuebradaError,
    );

    assert.equal(linhaDoBanco(c, 'org_a'), null, 'a linha ficou gravada sem trilha');
    assert.equal(totalDoHistoricoDeCobranca(c.db, fin), 0);
  });

  test('trilha que falha na segunda gravação deixa o valor antigo de pé', () => {
    const c = cenarioDuasEmpresas();
    const fin = ctxFinanceiro(c.db);
    gravarDadosDeCobranca(c.db, fin, entrada(), ESCRITA);

    assert.throws(
      () =>
        gravarDadosDeCobranca(
          bancoComTrilhaQuebrada(c.db),
          fin,
          entrada({ cidade: 'Londrina' }),
          ESCRITA,
        ),
      TrilhaQuebradaError,
    );

    assert.equal(linhaDoBanco(c, 'org_a')?.cidade, 'Curitiba');
  });
});

// ---------------------------------------------------------------------------
// Nada de cartão
// ---------------------------------------------------------------------------

describe('nenhum dado de cartão nesta tabela', () => {
  test('a tabela não tem coluna de cartão, CVV, validade nem titular', () => {
    const c = cenarioDuasEmpresas();
    const colunas = c.db
      .query<{ name: string }>("SELECT name FROM pragma_table_info('dados_cobranca')")
      .map((l) => l.name.toLowerCase());

    for (const proibida of ['cartao', 'card', 'cvv', 'pan', 'titular', 'validade', 'token']) {
      assert.ok(
        !colunas.some((nome) => nome.includes(proibida)),
        `coluna "${proibida}" existe em dados_cobranca`,
      );
    }
  });
});
