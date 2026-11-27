/**
 * Minha empresa: ficha vigente na Central (tarefa 4.3, seção 5.2).
 *
 * O que este arquivo afirma:
 *
 *  1. **a leitura é da empresa da sessão**, nunca da outra, e o valor que falta
 *     na ficha vem do cadastro declarado — dito na origem, não disfarçado;
 *  2. **razão social, CNPJ e representante saem só como leitura**, e nenhuma
 *     coluna interna da equipe (`observacao_interna`) atravessa para a Central;
 *  3. **cada função confere a própria permissão e o próprio escopo** (D-250,
 *     D-252): sessão da Flex é recusada por escopo, perfil sem `cadastro.ler`
 *     não lê, perfil sem `cadastro.editar` não grava;
 *  4. **a gravação é auditada campo a campo**, com valor anterior e novo, na
 *     mesma transação da escrita, e gravação sem diferença não inventa trilha;
 *  5. **um lugar por vez para editar**: com cadastro em rascunho, a tela fica
 *     em leitura e a escrita recusa, mesmo vinda de uma página velha;
 *  6. **o histórico é o recorte da empresa**: alteração de Beta não aparece
 *     para Alfa, e ação de outra natureza não entra na lista.
 */
import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { cenarioDuasEmpresas, ctxComPapel, T0, type Cenario } from '../ajuda/cenario.ts';
import {
  ACAO_MEU_CADASTRO,
  CAMPOS_EDITAVEIS,
  historicoDoMeuCadastro,
  meuCadastro,
  salvarMeuCadastro,
  totalDoHistorico,
  validarMeuCadastro,
  type EntradaMeuCadastro,
} from '../../lib/central/meu-cadastro.ts';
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

/** Entrada válida e completa; o teste muda só o campo que lhe interessa. */
function entrada(mudancas: Partial<EntradaMeuCadastro> = {}): EntradaMeuCadastro {
  return {
    nomeFantasia: 'Alfa Leilões',
    inscricaoEstadual: '123456789',
    inscricaoMunicipal: '',
    cep: '80010-010',
    logradouro: 'Rua XV de Novembro',
    numero: '1000',
    complemento: 'Sala 12',
    bairro: 'Centro',
    cidade: 'Curitiba',
    uf: 'PR',
    site: 'alfaleiloes.com.br',
    emailGeral: 'contato@alfaleiloes.com.br',
    telefoneGeral: '(41) 3333-4444',
    ...mudancas,
  };
}

/** Cadastro da empresa no estado dado. Em RASCUNHO, a edição é no cadastro. */
function comLead(
  c: Cenario,
  {
    organizacao = 'org_a',
    leadId = 'led_a',
    status = 'EM_ANALISE',
    cidade = 'Londrina',
    uf = 'PR',
    representante = 'Joana Prado',
  }: {
    organizacao?: string;
    leadId?: string;
    status?: string;
    cidade?: string | null;
    uf?: string | null;
    representante?: string | null;
  } = {},
): string {
  c.db.run(
    `INSERT INTO leads (id, organization_id, protocolo, status, status_em, enviado_em,
                        razao_social, cnpj, cidade, uf, email_geral, telefone_geral,
                        representante_nome, representante_cargo, representante_cpf,
                        criado_em, atualizado_em)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'Sócia-administradora', '52998224725', ?, ?)`,
    [
      leadId,
      organizacao,
      status === 'RASCUNHO' ? null : `FX-2026-${leadId.toUpperCase()}`,
      status,
      AGORA,
      status === 'RASCUNHO' ? null : AGORA,
      organizacao === 'org_a' ? 'Alfa Leilões Ltda' : 'Beta Leilões Ltda',
      organizacao === 'org_a' ? '11111111000191' : '22222222000192',
      cidade,
      uf,
      'declarado@alfaleiloes.com.br',
      '4133330000',
      representante,
      AGORA,
      AGORA,
    ],
  );
  return leadId;
}

describe('validação dos dados que a empresa muda sozinha', () => {
  test('aceita a entrada completa e normaliza o que grava', () => {
    const { erros, valores } = validarMeuCadastro(entrada());
    assert.deepEqual(erros, {});
    // CEP e telefone guardados em dígitos, e-mail em minúsculas, site com
    // esquema: a tela formata, o banco guarda o valor canônico.
    assert.equal(valores.cep, '80010010');
    assert.equal(valores.telefone_geral, '4133334444');
    assert.equal(valores.email_geral, 'contato@alfaleiloes.com.br');
    assert.equal(valores.inscricao_municipal, null);
    assert.match(String(valores.site), /alfaleiloes\.com\.br$/);
  });

  test('recusa endereço, e-mail e telefone inválidos, campo por campo', () => {
    const { erros } = validarMeuCadastro(
      entrada({
        cep: '123',
        logradouro: '',
        numero: '',
        bairro: '',
        cidade: '',
        uf: 'XX',
        emailGeral: 'não-é-email',
        telefoneGeral: '1234',
        site: 'http://',
      }),
    );
    for (const campo of [
      'cep',
      'logradouro',
      'numero',
      'bairro',
      'cidade',
      'uf',
      'emailGeral',
      'telefoneGeral',
      'site',
    ] as const) {
      assert.ok(erros[campo], `esperava erro em ${campo}`);
    }
  });

  test('corta texto longo demais em vez de gravar um valor truncado em silêncio', () => {
    const { erros } = validarMeuCadastro(entrada({ nomeFantasia: 'A'.repeat(201) }));
    assert.match(String(erros.nomeFantasia), /200 caracteres/);
  });
});

describe('leitura da ficha vigente', () => {
  test('mostra o valor da ficha quando existe e o do cadastro quando falta', () => {
    const c = cenarioDuasEmpresas();
    comLead(c);
    c.db.run('UPDATE organizations SET cidade = ?, uf = ? WHERE id = ?', [
      'Curitiba',
      'PR',
      'org_a',
    ]);

    const visao = meuCadastro(c.db, c.ctxClienteA);

    assert.equal(visao.valores.cidade, 'Curitiba');
    assert.equal(visao.origem.cidade, 'FICHA');
    // O e-mail institucional só existe no cadastro declarado: aparece, e a tela
    // sabe que ele ainda não é valor próprio da ficha.
    assert.equal(visao.valores.emailGeral, 'declarado@alfaleiloes.com.br');
    assert.equal(visao.origem.emailGeral, 'CADASTRO');
    // Nada declarado e nada na ficha: vazio é vazio, sem placeholder inventado.
    assert.equal(visao.valores.inscricaoEstadual, '');
    assert.equal(visao.origem.inscricaoEstadual, 'VAZIO');
    // Telefone do cadastro chega formatado para o formulário.
    assert.equal(visao.valores.telefoneGeral, '(41) 3333-0000');
  });

  test('identificação e representante vêm como leitura, e o CPF não vem', () => {
    const c = cenarioDuasEmpresas();
    comLead(c);

    const visao = meuCadastro(c.db, c.ctxClienteA);

    assert.equal(visao.sobAprovacao.razaoSocial, 'Alfa Leilões Ltda');
    assert.equal(visao.sobAprovacao.cnpjFormatado, '11.111.111/0001-91');
    assert.equal(visao.sobAprovacao.representanteNome, 'Joana Prado');
    // Nenhum campo editável carrega razão social, CNPJ ou representante: o que
    // o formulário manda é o que a empresa muda sem aprovação.
    const nomes = CAMPOS_EDITAVEIS.map((campo) => campo.nome as string);
    for (const proibido of ['razaoSocial', 'cnpj', 'representanteNome', 'representanteCpf']) {
      assert.equal(nomes.includes(proibido), false, `${proibido} não é editável aqui`);
    }
    // O CPF do representante não atravessa para a Central em nenhum campo.
    assert.equal(JSON.stringify(visao).includes('52998224725'), false);
  });

  test('observação interna da equipe não atravessa para a Central', () => {
    const c = cenarioDuasEmpresas();
    comLead(c);
    c.db.run('UPDATE organizations SET observacao_interna = ? WHERE id = ?', [
      'Cliente pede desconto; não prometer',
      'org_a',
    ]);

    const visao = meuCadastro(c.db, c.ctxClienteA);
    assert.equal(JSON.stringify(visao).includes('desconto'), false);
  });

  test('com cadastro em rascunho a tela fica em leitura e aponta o cadastro', () => {
    const c = cenarioDuasEmpresas();
    comLead(c, { status: 'RASCUNHO' });

    const visao = meuCadastro(c.db, c.ctxClienteA);
    assert.equal(visao.modo, 'NO_CADASTRO');
    assert.equal(visao.podeEditar, false);
  });

  test('isolamento: a ficha de Beta não aparece para Alfa', () => {
    const c = cenarioDuasEmpresas();
    c.db.run('UPDATE organizations SET cidade = ? WHERE id = ?', ['Maringá', 'org_b']);
    c.db.run('UPDATE organizations SET cidade = ? WHERE id = ?', ['Curitiba', 'org_a']);

    assert.equal(meuCadastro(c.db, c.ctxClienteA).valores.cidade, 'Curitiba');
    assert.equal(meuCadastro(c.db, c.ctxClienteB).valores.cidade, 'Maringá');
  });

  test('sessão da equipe Flex é recusada por escopo', () => {
    const c = cenarioDuasEmpresas();
    assert.throws(() => meuCadastro(c.db, c.ctxFlex), EscopoIncorretoError);
  });

  test('perfil de cliente sem `cadastro.ler` não lê a ficha', () => {
    const c = cenarioDuasEmpresas();
    // Papel inventado para o teste: cliente sem nenhuma permissão.
    c.db.run(
      `INSERT INTO roles (id, chave, nome, escopo, descricao) VALUES
         ('rol_cli_nada', 'cliente_nada', 'Sem permissão', 'CLIENTE', 'papel de teste')`,
    );
    const ctx = ctxComPapel(c.db, 'cliente_nada');
    assert.throws(() => meuCadastro(c.db, ctx), PermissaoNegadaError);
  });
});

describe('gravação dos dados da empresa', () => {
  test('grava os campos editáveis e audita cada mudança com valor anterior e novo', () => {
    const c = cenarioDuasEmpresas();
    comLead(c);

    const r = salvarMeuCadastro(c.db, c.ctxClienteA, entrada(), ESCRITA);
    assert.equal(r.ok, true, JSON.stringify(r));
    if (!r.ok) throw new Error('inalcançável');

    const ficha = c.db.one<{ cidade: string; email_geral: string; telefone_geral: string }>(
      'SELECT cidade, email_geral, telefone_geral FROM organizations WHERE id = ?',
      ['org_a'],
    );
    assert.equal(ficha?.cidade, 'Curitiba');
    assert.equal(ficha?.email_geral, 'contato@alfaleiloes.com.br');
    assert.equal(ficha?.telefone_geral, '4133334444');

    const trilha = c.db.query<{ campo: string; valor_anterior: string | null; valor_novo: string }>(
      'SELECT campo, valor_anterior, valor_novo FROM audit_log WHERE acao = ? AND organization_id = ?',
      [ACAO_MEU_CADASTRO.alterado, 'org_a'],
    );
    assert.equal(trilha.length, r.alterados.length);
    const cidade = trilha.find((linha) => linha.campo === 'cidade');
    assert.equal(cidade?.valor_anterior, null);
    assert.equal(cidade?.valor_novo, 'Curitiba');
    // A razão social não entra na trilha desta ação: ela não é editável aqui.
    assert.equal(
      trilha.some((linha) => linha.campo === 'razao_social'),
      false,
    );
  });

  test('gravação sem diferença não inventa trilha nem alteração', () => {
    const c = cenarioDuasEmpresas();
    comLead(c);
    const contar = () =>
      Number(
        c.db.one<{ n: number }>(
          'SELECT COUNT(*) AS n FROM audit_log WHERE acao = ? AND organization_id = ?',
          [ACAO_MEU_CADASTRO.alterado, 'org_a'],
        )?.n ?? 0,
      );

    assert.equal(salvarMeuCadastro(c.db, c.ctxClienteA, entrada(), ESCRITA).ok, true);
    // A contagem é tirada **antes** da segunda gravação: comparar duas leituras
    // feitas depois dela não afirmaria nada.
    const antes = contar();
    assert.ok(antes > 0);

    const segunda = salvarMeuCadastro(c.db, c.ctxClienteA, entrada(), ESCRITA);
    assert.equal(segunda.ok, true);
    if (!segunda.ok) throw new Error('inalcançável');
    assert.deepEqual(segunda.alterados, []);
    assert.equal(contar(), antes);
  });

  test('entrada inválida não toca a ficha', () => {
    const c = cenarioDuasEmpresas();
    comLead(c);
    const antes = c.db.one<{ cidade: string | null }>(
      'SELECT cidade FROM organizations WHERE id = ?',
      ['org_a'],
    );

    const r = salvarMeuCadastro(c.db, c.ctxClienteA, entrada({ cep: '1' }), ESCRITA);
    assert.equal(r.ok, false);
    if (r.ok) throw new Error('inalcançável');
    assert.equal(r.motivo, 'invalido');
    assert.ok(r.erros?.cep);

    const depois = c.db.one<{ cidade: string | null }>(
      'SELECT cidade FROM organizations WHERE id = ?',
      ['org_a'],
    );
    assert.equal(depois?.cidade, antes?.cidade ?? null);
  });

  test('perfil sem `cadastro.editar` é recusado, e nada é gravado', () => {
    const c = cenarioDuasEmpresas();
    comLead(c);
    for (const papel of ['CLIENTE_FINANCEIRO', 'CLIENTE_TECNICO', 'CLIENTE_CONSULTA']) {
      const ctx = ctxComPapel(c.db, papel);
      const r = salvarMeuCadastro(c.db, ctx, entrada(), ESCRITA);
      assert.equal(r.ok, false, `${papel} não deveria gravar`);
      if (r.ok) throw new Error('inalcançável');
      assert.equal(r.motivo, 'sem_permissao');
    }
    const ficha = c.db.one<{ cidade: string | null }>(
      'SELECT cidade FROM organizations WHERE id = ?',
      ['org_a'],
    );
    assert.equal(ficha?.cidade, null);
  });

  test('sessão da equipe Flex não grava pela Central', () => {
    const c = cenarioDuasEmpresas();
    comLead(c);
    assert.throws(
      () => salvarMeuCadastro(c.db, c.ctxFlex, entrada(), ESCRITA),
      EscopoIncorretoError,
    );
  });

  test('com cadastro em rascunho a escrita recusa, mesmo vinda de página velha', () => {
    const c = cenarioDuasEmpresas();
    comLead(c, { status: 'RASCUNHO' });

    const r = salvarMeuCadastro(c.db, c.ctxClienteA, entrada(), ESCRITA);
    assert.equal(r.ok, false);
    if (r.ok) throw new Error('inalcançável');
    assert.equal(r.motivo, 'cadastro_em_preenchimento');
    const ficha = c.db.one<{ cidade: string | null }>(
      'SELECT cidade FROM organizations WHERE id = ?',
      ['org_a'],
    );
    assert.equal(ficha?.cidade, null);
  });

  test('isolamento: a gravação de Alfa não encosta na ficha de Beta', () => {
    const c = cenarioDuasEmpresas();
    comLead(c);
    comLead(c, { organizacao: 'org_b', leadId: 'led_b' });

    assert.equal(salvarMeuCadastro(c.db, c.ctxClienteA, entrada(), ESCRITA).ok, true);

    const beta = c.db.one<{ cidade: string | null; email_geral: string | null }>(
      'SELECT cidade, email_geral FROM organizations WHERE id = ?',
      ['org_b'],
    );
    assert.equal(beta?.cidade, null);
    assert.equal(beta?.email_geral, null);
  });
});

describe('histórico de alterações', () => {
  test('lista o que mudou, com rótulo, autor e valores, só da empresa da sessão', () => {
    const c = cenarioDuasEmpresas();
    comLead(c);
    comLead(c, { organizacao: 'org_b', leadId: 'led_b' });

    assert.equal(salvarMeuCadastro(c.db, c.ctxClienteA, entrada(), ESCRITA).ok, true);
    assert.equal(
      salvarMeuCadastro(c.db, c.ctxClienteB, entrada({ cidade: 'Maringá' }), ESCRITA_B).ok,
      true,
    );

    const alfa = historicoDoMeuCadastro(c.db, c.ctxClienteA);
    assert.ok(alfa.length > 0);
    const cidade = alfa.find((item) => item.campo === 'Cidade');
    assert.equal(cidade?.de, null);
    assert.equal(cidade?.para, 'Curitiba');
    assert.equal(cidade?.autor, 'Ana (Alfa)');
    // Nada de Beta aqui, nem como valor.
    assert.equal(
      alfa.some((item) => item.para === 'Maringá'),
      false,
    );

    const beta = historicoDoMeuCadastro(c.db, c.ctxClienteB);
    assert.equal(
      beta.some((item) => item.para === 'Maringá'),
      true,
    );
  });

  test('ação de outra natureza não entra no histórico desta tela', () => {
    const c = cenarioDuasEmpresas();
    comLead(c);
    c.db.run(
      `INSERT INTO audit_log (id, ator_tipo, ocorrido_em, origem_area, organization_id,
                              acao, entidade, entidade_id, campo, valor_anterior, valor_novo)
       VALUES ('aud_x', 'USUARIO', ?, 'PAINEL', 'org_a', 'cliente.status.mudou',
               'organizations', 'org_a', 'status', 'PROSPECT', 'EM_IMPLANTACAO')`,
      [AGORA],
    );

    assert.deepEqual(historicoDoMeuCadastro(c.db, c.ctxClienteA), []);
  });

  test('a lista vem cortada e o total diz quantas alterações existem', () => {
    const c = cenarioDuasEmpresas();
    comLead(c);

    // Duas gravações bastam para passar de vinte linhas: a primeira materializa
    // os campos vazios da ficha, a segunda altera o endereço inteiro.
    assert.equal(salvarMeuCadastro(c.db, c.ctxClienteA, entrada(), ESCRITA).ok, true);
    assert.equal(
      salvarMeuCadastro(
        c.db,
        c.ctxClienteA,
        entrada({
          cidade: 'Maringá',
          bairro: 'Zona 7',
          logradouro: 'Avenida Brasil',
          numero: '200',
          complemento: 'Sala 3',
          cep: '87010-000',
          site: 'outro.com.br',
          emailGeral: 'novo@alfaleiloes.com.br',
          telefoneGeral: '(44) 3222-1111',
          nomeFantasia: 'Alfa Norte',
        }),
        ESCRITA,
      ).ok,
      true,
    );

    const visao = meuCadastro(c.db, c.ctxClienteA);
    assert.equal(visao.historico.length, 20);
    assert.ok(
      visao.historicoTotal > visao.historico.length,
      `total ${visao.historicoTotal} deveria passar das 20 mostradas`,
    );
    assert.equal(visao.historicoTotal, totalDoHistorico(c.db, c.ctxClienteA));
  });

  test('o total do histórico é só da empresa da sessão', () => {
    const c = cenarioDuasEmpresas();
    comLead(c);
    comLead(c, { organizacao: 'org_b', leadId: 'led_b' });
    assert.equal(salvarMeuCadastro(c.db, c.ctxClienteA, entrada(), ESCRITA).ok, true);

    assert.ok(totalDoHistorico(c.db, c.ctxClienteA) > 0);
    assert.equal(totalDoHistorico(c.db, c.ctxClienteB), 0);
  });

  test('sessão da equipe Flex não lê o histórico pela Central', () => {
    const c = cenarioDuasEmpresas();
    assert.throws(() => historicoDoMeuCadastro(c.db, c.ctxFlex), EscopoIncorretoError);
  });
});
