/**
 * Acesso ao sistema de leilões (tarefa 4.13, seção 5.7).
 *
 * O que este arquivo afirma:
 *
 *  1. **as três condições são três**, e cada combinação de falta tem o seu
 *     próprio teste: sem liberação, sem contrato vigente, estado barrando,
 *     sem permissão individual, e as combinações;
 *  2. **nenhuma URL vaza numa resposta bloqueada** — nem no objeto devolvido,
 *     nem serializada em JSON, em nenhuma das faltas;
 *  3. **isolamento entre empresas**: a ficha de Beta não aparece para Alfa, nem
 *     na Central nem pela leitura do Painel, e um `organization_id` trocado à
 *     mão não atravessa;
 *  4. **guarda própria em cada função** (D-250, D-252): escopo errado é
 *     recusado, perfil sem `infra.ler` não lê, perfil sem `infra.editar` não
 *     grava;
 *  5. **a liberação é auditada na mesma transação**, com autor, data, origem,
 *     valor anterior e valor novo, e tem evento próprio;
 *  6. **não se libera o que não tem endereço**, e só `https://` entra.
 */
import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { cenarioDuasEmpresas, ctxComPapel, T0, type Cenario } from '../ajuda/cenario.ts';
import {
  ACAO_ACESSO,
  fichaDeAcesso,
  meuAcessoAoProduto,
  normalizarUrl,
  salvarAcessoAoProduto,
  type EntradaAcesso,
} from '../../lib/produto/acesso-produto.ts';
import { LIMITE_URL_PRODUTO } from '../../lib/produto/acesso-tipos.ts';
import { bancoComTrilhaQuebrada, TrilhaQuebradaError } from '../ajuda/trilha.ts';
import { EscopoIncorretoError, PermissaoNegadaError } from '../../lib/auth/rbac.ts';
import { definirEscritor } from '../../lib/log.ts';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { criarArmazenamentoLocal } from '../../lib/integracoes/armazenamento/index.ts';
import { comContratoVigente } from '../ajuda/contrato-ativo.ts';
import { comImplantacaoConcluida } from '../ajuda/implantacao-pronta.ts';

definirEscritor(() => {});

// O contrato que a formalização apresenta vira PDF; a pasta é temporária.
const armazenamento = criarArmazenamentoLocal({ raiz: mkdtempSync(join(tmpdir(), 'flex-acesso-')) });

const AGORA = T0.toISOString();
// Instantes crescentes para as transições de estado: o gatilho da migração 011
// exige que cada `status_em` seja posterior ao anterior.
const IMPLANTACAO = '2026-11-26T10:00:00.000Z';
const ATIVACAO = '2026-11-26T12:00:00.000Z';
const SUSPENSAO = '2026-11-27T09:00:00.000Z';

const ESCRITA = {
  ator: { tipo: 'USUARIO' as const, userId: 'usr_f', nome: 'Caio (Flex)', email: 'caio@flex.test' },
  origem: { area: 'PAINEL' as const, ip: '203.0.113.7', userAgent: 'teste' },
};

const BACKEND = 'https://admin.alfaleiloes.com.br/';
const SITE = 'https://leiloes.alfaleiloes.com.br/';

function entrada(mudancas: Partial<EntradaAcesso> = {}): EntradaAcesso {
  return {
    organizacaoId: 'org_a',
    liberacao: 'LIBERADO',
    urls: {
      backend: BACKEND,
      site: SITE,
      homologacao: '',
      treinamento: '',
      documentacao: '',
      ...(mudancas.urls ?? {}),
    },
    ...Object.fromEntries(Object.entries(mudancas).filter(([k]) => k !== 'urls')),
  } as EntradaAcesso;
}

/**
 * Põe a empresa num estado, pelo caminho que o banco exige.
 *
 * O gatilho `trg_organizations_status_exige_transicao` (migração 011) recusa
 * `UPDATE organizations SET status` sem a linha de histórico correspondente —
 * e é bom que recuse. A transição entra antes, com o mesmo de/para e o mesmo
 * instante, como o Painel faz.
 */
function porEstado(c: Cenario, organizacao: string, para: string, quando = AGORA): void {
  const de = c.db.one<{ status: string }>('SELECT status FROM organizations WHERE id = ?', [
    organizacao,
  ]);
  if (!de || de.status === para) return;
  c.db.run(
    `INSERT INTO organization_status_transicoes
       (id, organization_id, de, para, motivo, ocorrido_em, criado_em)
     VALUES (?, ?, ?, ?, ?, ?, ?)`,
    [
      `ost_${organizacao}_${para}`,
      organizacao,
      de.status,
      para,
      // Suspensão e encerramento exigem motivo escrito (CHECK da migração 011).
      para === 'SUSPENSO' || para === 'ENCERRADO' ? 'Motivo de teste.' : null,
      quando,
      quando,
    ],
  );
  c.db.run('UPDATE organizations SET status = ?, status_em = ? WHERE id = ?', [
    para,
    quando,
    organizacao,
  ]);
}

/**
 * A empresa em estado que não barra o produto **e** com contrato vigente.
 *
 * As duas metades do portão contratual, e nenhuma delas é decoração: o estado
 * do cliente é decisão comercial — `mudarStatusCliente` nunca consulta
 * `contratos` —, então empresa `ATIVO` sem contrato nenhum não tem acesso
 * formalizado. A versão anterior desta função fabricava só o estado e, com
 * isso, os testes de "os endereços aparecem" passavam pelo motivo errado
 * (achado do portão da fase 4, que revê D-B02).
 *
 * Instantes distintos e crescentes: o gatilho exige `status_em` posterior ao da
 * transição anterior, e duas transições no mesmo milissegundo seriam histórico
 * impossível.
 */
async function comContaAtiva(c: Cenario, organizacao = 'org_a'): Promise<void> {
  await comContratoVigente(c, armazenamento, { organizacao });
  porEstado(c, organizacao, 'EM_IMPLANTACAO', IMPLANTACAO);
  porEstado(c, organizacao, 'ATIVO', ATIVACAO);
}

/**
 * Deixa a empresa com a implantação que autoriza a entrada em produção.
 *
 * A tarefa 6.15 pôs uma trava no servidor: a transição para `LIBERADO` exige
 * implantação `CONCLUIDA` com todo item obrigatório marcado. Os testes daqui
 * tratam das três condições da seção 5.7, e não da implantação — mas liberam o
 * acesso pelo caminho real, então a condição precisa existir de verdade,
 * montada pelo ciclo real (ver `comImplantacaoConcluida`).
 *
 * Idempotente de propósito: o índice único da migração 106 só admite uma
 * implantação viva por empresa, e um teste que libere duas vezes não deveria
 * quebrar por causa do apoio.
 */
function prontaParaProducao(c: Cenario, organizacao: string): void {
  const ja = c.db.one<{ n: number }>(
    'SELECT count(*) AS n FROM implantacoes WHERE organization_id = ? AND excluido_em IS NULL',
    [organizacao],
  );
  if ((ja?.n ?? 0) === 0) comImplantacaoConcluida(c, organizacao);
}

/** Libera o acesso pelo caminho real, que é o único que existe. */
function liberar(c: Cenario, organizacao = 'org_a'): void {
  prontaParaProducao(c, organizacao);
  const r = salvarAcessoAoProduto(
    c.db,
    c.ctxFlex,
    entrada({ organizacaoId: organizacao }),
    ESCRITA,
  );
  assert.equal(r.ok, true, JSON.stringify(r));
}

/** Nenhum pedaço de endereço em nenhum canto da resposta. */
function semVazamento(valor: unknown, mensagem: string): void {
  const texto = JSON.stringify(valor);
  for (const agulha of [BACKEND, SITE, 'alfaleiloes.com.br', 'https://']) {
    assert.ok(!texto.includes(agulha), `${mensagem}: "${agulha}" apareceu em ${texto}`);
  }
}

// ---------------------------------------------------------------------------
// As três condições
// ---------------------------------------------------------------------------

describe('as três condições da seção 5.7', () => {
  test('com as três valendo, os endereços aparecem', async () => {
    const c = cenarioDuasEmpresas();
    await comContaAtiva(c);
    liberar(c);

    const acesso = meuAcessoAoProduto(c.db, c.ctxClienteA);

    assert.equal(acesso.liberado, true);
    assert.deepEqual(acesso.faltas, []);
    assert.deepEqual(
      acesso.links.map((l) => l.chave),
      ['backend', 'site'],
    );
    assert.equal(acesso.links[0]?.url, BACKEND);
    assert.ok(acesso.liberadoEm, 'a tela precisa dizer desde quando está liberado');
    c.db.close();
  });

  test('sem liberação: falta só a liberação, e nenhuma URL sai', async () => {
    const c = cenarioDuasEmpresas();
    await comContaAtiva(c);
    // Endereços cadastrados e acesso **bloqueado**: é o caso que mais importa,
    // porque o dado existe no banco e não pode sair.
    const r = salvarAcessoAoProduto(c.db, c.ctxFlex, entrada({ liberacao: 'BLOQUEADO' }), ESCRITA);
    assert.equal(r.ok, true, JSON.stringify(r));

    const acesso = meuAcessoAoProduto(c.db, c.ctxClienteA);

    assert.equal(acesso.liberado, false);
    assert.deepEqual(
      acesso.faltas.map((f) => f.chave),
      ['liberacao'],
    );
    assert.deepEqual(acesso.links, []);
    assert.equal(acesso.liberadoEm, null);
    semVazamento(acesso, 'bloqueado por falta de liberação');
    c.db.close();

  // -------------------------------------------------------------------------
  // A metade esquecida do portão contratual (achado do portão da fase 4)
  // -------------------------------------------------------------------------

  test('empresa ATIVO sem contrato nenhum não recebe endereço', async () => {
    const c = cenarioDuasEmpresas();
    // Só o estado, sem passar pelo ciclo de contrato: é o que
    // `mudarStatusCliente` permite, porque ele nunca consulta `contratos`.
    porEstado(c, 'org_a', 'EM_IMPLANTACAO', IMPLANTACAO);
    porEstado(c, 'org_a', 'ATIVO', ATIVACAO);
    liberar(c);
    assert.equal(
      c.db.query<{ n: number }>('SELECT COUNT(*) AS n FROM contratos')[0]?.n,
      0,
      'a premissa do teste é não haver contrato nenhum',
    );

    const acesso = meuAcessoAoProduto(c.db, c.ctxClienteA);

    assert.equal(acesso.liberado, false);
    assert.deepEqual(
      acesso.faltas.map((f) => f.chave),
      ['contrato'],
    );
    assert.deepEqual(acesso.links, []);
    semVazamento(acesso, 'ativo sem contrato formalizado');
    c.db.close();
  });

  test('contrato rescindido tira o acesso, ainda que a conta siga ATIVO', async () => {
    const c = cenarioDuasEmpresas();
    await comContaAtiva(c);
    liberar(c);
    assert.equal(meuAcessoAoProduto(c.db, c.ctxClienteA).liberado, true);

    // A rescisão pelo caminho real derruba a vigência; o estado da empresa é
    // outra decisão e pode demorar a acompanhar — e é exatamente nessa janela
    // que o acesso não pode continuar aberto.
    c.db.run(
      `UPDATE contratos SET status = 'RESCINDIDO', status_em = ?, rescindido_em = ?,
              rescisao_motivo = 'Encerramento a pedido da empresa.' WHERE organization_id = 'org_a'`,
      [SUSPENSAO, SUSPENSAO],
    );

    const acesso = meuAcessoAoProduto(c.db, c.ctxClienteA);

    assert.equal(acesso.liberado, false);
    assert.deepEqual(
      acesso.faltas.map((f) => f.chave),
      ['contrato'],
    );
    assert.deepEqual(acesso.links, []);
    semVazamento(acesso, 'contrato rescindido');
    c.db.close();
  });
  });

  test('sem ficha nenhuma: a falta é a liberação, e a tela explica', async () => {
    const c = cenarioDuasEmpresas();
    await comContaAtiva(c);

    const acesso = meuAcessoAoProduto(c.db, c.ctxClienteA);

    assert.deepEqual(
      acesso.faltas.map((f) => f.chave),
      ['liberacao'],
    );
    assert.ok((acesso.faltas[0]?.texto ?? '').length > 40, 'a falta precisa dizer o que falta');
    c.db.close();
  });

  test('liberado, mas a conta é PROSPECT: a falta é a situação contratual', () => {
    const c = cenarioDuasEmpresas();
    liberar(c);

    const acesso = meuAcessoAoProduto(c.db, c.ctxClienteA);

    assert.equal(acesso.liberado, false);
    assert.deepEqual(
      acesso.faltas.map((f) => f.chave),
      ['contrato'],
    );
    semVazamento(acesso, 'bloqueado por conta não ativa');
    c.db.close();
  });

  test('liberado numa conta ativa que depois é suspensa: a falta volta', async () => {
    const c = cenarioDuasEmpresas();
    await comContaAtiva(c);
    liberar(c);
    porEstado(c, 'org_a', 'SUSPENSO', SUSPENSAO);

    const acesso = meuAcessoAoProduto(c.db, c.ctxClienteA);

    assert.equal(acesso.liberado, false);
    assert.deepEqual(
      acesso.faltas.map((f) => f.chave),
      ['contrato'],
    );
    semVazamento(acesso, 'bloqueado por conta suspensa');
    c.db.close();
  });

  test('tudo pronto, mas o perfil não tem a permissão individual', async () => {
    const c = cenarioDuasEmpresas();
    await comContaAtiva(c);
    liberar(c);
    // Consulta e financeiro não têm `acesso_produto.usar` (migração 001).
    const consulta = ctxComPapel(c.db, 'CLIENTE_CONSULTA');

    const acesso = meuAcessoAoProduto(c.db, consulta);

    assert.equal(acesso.liberado, false);
    assert.deepEqual(
      acesso.faltas.map((f) => f.chave),
      ['permissao'],
    );
    semVazamento(acesso, 'bloqueado por falta de permissão');
    c.db.close();
  });

  test('as três faltando ao mesmo tempo: as três são ditas', () => {
    const c = cenarioDuasEmpresas();
    const consulta = ctxComPapel(c.db, 'CLIENTE_CONSULTA');

    const acesso = meuAcessoAoProduto(c.db, consulta);

    assert.deepEqual(
      acesso.faltas.map((f) => f.chave),
      ['liberacao', 'contrato', 'permissao'],
    );
    assert.deepEqual(acesso.links, []);
    c.db.close();
  });

  test('duas faltando: liberação e permissão, com o contrato em ordem', async () => {
    const c = cenarioDuasEmpresas();
    await comContaAtiva(c);
    const consulta = ctxComPapel(c.db, 'CLIENTE_CONSULTA');

    const acesso = meuAcessoAoProduto(c.db, consulta);

    assert.deepEqual(
      acesso.faltas.map((f) => f.chave),
      ['liberacao', 'permissao'],
    );
    c.db.close();
  });

  test('conta encerrada barra o acesso, mesmo liberado e com endereço', async () => {
    const c = cenarioDuasEmpresas();
    await comContaAtiva(c);
    liberar(c);
    porEstado(c, 'org_a', 'ENCERRADO', SUSPENSAO);

    const acesso = meuAcessoAoProduto(c.db, c.ctxClienteA);

    assert.deepEqual(
      acesso.faltas.map((f) => f.chave),
      ['contrato'],
    );
    semVazamento(acesso, 'bloqueado por conta encerrada');
    c.db.close();
  });

  test('os links de treinamento e documentação seguem o mesmo portão (D-B01)', async () => {
    const c = cenarioDuasEmpresas();
    await comContaAtiva(c);
    const r = salvarAcessoAoProduto(
      c.db,
      c.ctxFlex,
      entrada({
        liberacao: 'BLOQUEADO',
        urls: {
          backend: '',
          site: '',
          homologacao: '',
          treinamento: 'https://treinamento.flexauction.test/',
          documentacao: 'https://docs.flexauction.test/',
        },
      }),
      ESCRITA,
    );
    assert.equal(r.ok, true, JSON.stringify(r));

    const acesso = meuAcessoAoProduto(c.db, c.ctxClienteA);

    assert.deepEqual(acesso.links, []);
    assert.ok(!JSON.stringify(acesso).includes('treinamento.flexauction'));
    c.db.close();
  });
});

// ---------------------------------------------------------------------------
// Isolamento
// ---------------------------------------------------------------------------

describe('isolamento entre empresas', () => {
  test('o acesso de Beta não aparece para Alfa', async () => {
    const c = cenarioDuasEmpresas();
    await comContaAtiva(c, 'org_b');
    liberar(c, 'org_b');

    const alfa = meuAcessoAoProduto(c.db, c.ctxClienteA);

    assert.equal(alfa.liberado, false);
    semVazamento(alfa, 'Alfa lendo o acesso de Beta');

    // E Beta continua vendo o dela: o recorte não é "ninguém vê nada".
    const beta = meuAcessoAoProduto(c.db, c.ctxClienteB);
    assert.equal(beta.liberado, true);
    assert.equal(beta.links.length, 2);
    c.db.close();
  });

  test('a sessão de cliente não lê a ficha do Painel de empresa nenhuma', async () => {
    const c = cenarioDuasEmpresas();
    await comContaAtiva(c);
    liberar(c);

    assert.throws(() => fichaDeAcesso(c.db, c.ctxClienteA, 'org_a'), EscopoIncorretoError);
    assert.throws(() => fichaDeAcesso(c.db, c.ctxClienteA, 'org_b'), EscopoIncorretoError);
    c.db.close();
  });

  test('a sessão da Flex não escreve na empresa errada por id inventado', () => {
    const c = cenarioDuasEmpresas();

    const r = salvarAcessoAoProduto(
      c.db,
      c.ctxFlex,
      entrada({ organizacaoId: 'org_inexistente' }),
      ESCRITA,
    );

    assert.equal(r.ok, false);
    if (r.ok) throw new Error('inalcançável');
    assert.equal(r.motivo, 'sem_empresa');
    c.db.close();
  });

  test('gravar em Alfa não cria nem toca a ficha de Beta', () => {
    const c = cenarioDuasEmpresas();
    liberar(c, 'org_a');

    const linhas = c.db.query<{ total: number }>(
      "SELECT COUNT(*) AS total FROM product_access WHERE organization_id = 'org_b'",
    );
    assert.equal(Number(linhas[0]?.total), 0);
    c.db.close();
  });

  test('a sessão da Flex não lê a Central: `meuAcessoAoProduto` exige escopo CLIENTE', () => {
    const c = cenarioDuasEmpresas();
    assert.throws(() => meuAcessoAoProduto(c.db, c.ctxFlex), EscopoIncorretoError);
    c.db.close();
  });
});

// ---------------------------------------------------------------------------
// Guardas por perfil
// ---------------------------------------------------------------------------

describe('guardas', () => {
  test('perfil da Flex sem `infra.ler` não lê a ficha', () => {
    const c = cenarioDuasEmpresas();
    const comercial = ctxComPapel(c.db, 'COMERCIAL');

    assert.throws(() => fichaDeAcesso(c.db, comercial, 'org_a'), PermissaoNegadaError);
    c.db.close();
  });

  test('perfil da Flex sem `infra.editar` não grava', () => {
    const c = cenarioDuasEmpresas();
    // SUPORTE lê infraestrutura e não a edita (migração 001).
    const suporte = ctxComPapel(c.db, 'SUPORTE');

    const r = salvarAcessoAoProduto(c.db, suporte, entrada(), ESCRITA);

    assert.equal(r.ok, false);
    if (r.ok) throw new Error('inalcançável');
    assert.equal(r.motivo, 'sem_permissao');
    // E nada foi gravado.
    assert.equal(
      Number(
        c.db.query<{ total: number }>('SELECT COUNT(*) AS total FROM product_access')[0]?.total,
      ),
      0,
    );
    c.db.close();
  });

  test('sessão de cliente não grava, nem com os campos certos', () => {
    const c = cenarioDuasEmpresas();
    assert.throws(
      () => salvarAcessoAoProduto(c.db, c.ctxClienteA, entrada(), ESCRITA),
      EscopoIncorretoError,
    );
    c.db.close();
  });

  test('o perfil técnico da Flex lê e edita: é quem provisiona', () => {
    const c = cenarioDuasEmpresas();
    const tecnico = ctxComPapel(c.db, 'TECNICO');
    prontaParaProducao(c, "org_a");

    const r = salvarAcessoAoProduto(c.db, tecnico, entrada(), ESCRITA);

    assert.equal(r.ok, true, JSON.stringify(r));
    assert.equal(fichaDeAcesso(c.db, tecnico, 'org_a').liberacao, 'LIBERADO');
    c.db.close();
  });
});

// ---------------------------------------------------------------------------
// Validação das URLs e a regra de liberar
// ---------------------------------------------------------------------------

describe('o que o sistema aceita guardar', () => {
  test('só https://, e com domínio', () => {
    assert.equal(normalizarUrl('https://a.test/').ok, true);
    assert.equal(normalizarUrl('   ').ok, true, 'vazio é ausência, não erro');
    assert.equal(normalizarUrl('http://a.test/').ok, false);
    assert.equal(normalizarUrl('javascript:alert(1)').ok, false);
    assert.equal(normalizarUrl('data:text/html,<b>x').ok, false);
    assert.equal(normalizarUrl('ftp://a.test/').ok, false);
    assert.equal(normalizarUrl('admin.a.test').ok, false, 'sem esquema não é endereço');
    assert.equal(normalizarUrl(`https://a.test/${'x'.repeat(600)}`).ok, false);
  });

  /**
   * Achado da revisão independente: `https://admin:senha@host` é URL válida, de
   * esquema permitido e com domínio, e carrega a senha do back-end do cliente.
   * Sem a recusa ela ia para a coluna, para `audit_log`, para a tela da Central
   * e de volta para o formulário do Painel — os quatro lugares que a seção 5.7
   * proíbe.
   */
  test('credencial embutida no endereço é recusada, e não chega a lugar nenhum', () => {
    const COM_SENHA = 'https://admin:Senha!2026@admin.alfaleiloes.com.br/painel';

    const validacao = normalizarUrl(COM_SENHA);
    assert.equal(validacao.ok, false);
    if (validacao.ok) throw new Error('inalcançável');
    assert.match(validacao.erro, /usu[áa]rio e a senha/i);

    assert.equal(normalizarUrl('https://admin@a.test/').ok, false, 'só o usuário também não');

    const c = cenarioDuasEmpresas();
    const r = salvarAcessoAoProduto(
      c.db,
      c.ctxFlex,
      entrada({
        urls: { backend: COM_SENHA, site: SITE, homologacao: '', treinamento: '', documentacao: '' },
      }),
      ESCRITA,
    );

    assert.equal(r.ok, false);
    if (r.ok) throw new Error('inalcançável');
    assert.ok(r.erros?.urlBackend);

    // Nem no banco, nem na trilha.
    for (const tabela of ['product_access', 'audit_log']) {
      const linhas = c.db.query<Record<string, unknown>>(`SELECT * FROM ${tabela}`);
      assert.ok(
        !JSON.stringify(linhas).includes('Senha!2026'),
        `a senha embutida chegou a ${tabela}`,
      );
    }
    c.db.close();
  });

  test('o teto de tamanho é medido no endereço normalizado, não no digitado', () => {
    // 300 acentos viram 600 caracteres depois do percent-encoding de `new URL`.
    const digitado = `https://a.test/${'á'.repeat(300)}`;
    assert.ok(digitado.length < LIMITE_URL_PRODUTO, 'o texto digitado cabe no teto');

    const r = normalizarUrl(digitado);

    assert.equal(r.ok, false, 'o que seria gravado passa do teto, e isso é o que conta');
  });

  test('a gravação recusa esquema proibido, campo por campo', () => {
    const c = cenarioDuasEmpresas();

    const r = salvarAcessoAoProduto(
      c.db,
      c.ctxFlex,
      entrada({ urls: { backend: 'javascript:alert(1)', site: SITE, homologacao: '', treinamento: '', documentacao: '' } }),
      ESCRITA,
    );

    assert.equal(r.ok, false);
    if (r.ok) throw new Error('inalcançável');
    assert.equal(r.motivo, 'invalido');
    assert.ok(r.erros?.urlBackend, 'o erro fica no campo do back-end');
    assert.ok(!r.erros?.urlSite, 'o campo bom não é marcado');
    c.db.close();
  });

  test('não se libera sem o back-end e sem o site público', () => {
    const c = cenarioDuasEmpresas();

    const r = salvarAcessoAoProduto(
      c.db,
      c.ctxFlex,
      entrada({ urls: { backend: '', site: '', homologacao: '', treinamento: '', documentacao: '' } }),
      ESCRITA,
    );

    assert.equal(r.ok, false);
    if (r.ok) throw new Error('inalcançável');
    assert.equal(r.motivo, 'invalido');
    assert.ok(r.erros?.urlBackend);
    assert.ok(r.erros?.urlSite);
    c.db.close();
  });

  test('bloqueado aceita ficha vazia: a Flex preenche aos poucos', () => {
    const c = cenarioDuasEmpresas();

    const r = salvarAcessoAoProduto(
      c.db,
      c.ctxFlex,
      entrada({
        liberacao: 'BLOQUEADO',
        urls: { backend: '', site: '', homologacao: '', treinamento: '', documentacao: '' },
      }),
      ESCRITA,
    );

    assert.equal(r.ok, true, JSON.stringify(r));
    c.db.close();
  });

  test('estado de liberação fora da lista é recusado', () => {
    const c = cenarioDuasEmpresas();

    const r = salvarAcessoAoProduto(c.db, c.ctxFlex, entrada({ liberacao: 'TALVEZ' }), ESCRITA);

    assert.equal(r.ok, false);
    if (r.ok) throw new Error('inalcançável');
    assert.equal(r.motivo, 'status_desconhecido');
    c.db.close();
  });

  test('nenhuma coluna da tabela guarda credencial', () => {
    const c = cenarioDuasEmpresas();
    const colunas = c.db
      .query<{ name: string }>('SELECT name FROM pragma_table_info(?)', ['product_access'])
      .map((l) => l.name);

    for (const proibida of ['senha', 'password', 'usuario', 'token', 'segredo', 'secret', 'credencial', 'observacao']) {
      assert.ok(
        !colunas.some((c) => c.includes(proibida)),
        `a tabela tem coluna "${proibida}", e a seção 5.7 proíbe guardar credencial`,
      );
    }
    c.db.close();
  });
});

// ---------------------------------------------------------------------------
// Trilha
// ---------------------------------------------------------------------------

describe('auditoria', () => {
  test('a liberação grava alteração campo a campo e o evento próprio', () => {
    const c = cenarioDuasEmpresas();

    liberar(c);

    const linhas = c.db.query<{
      acao: string;
      campo: string | null;
      valor_anterior: string | null;
      valor_novo: string | null;
      ator_user_id: string | null;
      organization_id: string | null;
      ocorrido_em: string;
      origem_area: string | null;
    }>(
      `SELECT acao, campo, valor_anterior, valor_novo, ator_user_id, organization_id,
              ocorrido_em, origem_area
         FROM audit_log WHERE acao LIKE 'acesso_produto%' ORDER BY rowid`,
    );

    const salvas = linhas.filter((l) => l.acao === ACAO_ACESSO.salvo);
    assert.deepEqual(
      salvas.map((l) => l.campo),
      ['liberacao_status', 'url_backend', 'url_site'],
    );
    const status = salvas[0];
    assert.ok(status, 'a liberação precisa de linha de trilha');
    assert.equal(status.valor_anterior, 'BLOQUEADO');
    assert.equal(status.valor_novo, 'LIBERADO');
    assert.equal(status.ator_user_id, 'usr_f');
    assert.equal(status.organization_id, 'org_a');
    assert.equal(status.origem_area, 'PAINEL');
    assert.ok(status.ocorrido_em, 'a trilha precisa de data');

    const evento = linhas.find((l) => l.acao === ACAO_ACESSO.liberado);
    assert.ok(evento, 'a liberação tem evento próprio na trilha');
    assert.equal(evento?.valor_novo, 'LIBERADO');
    c.db.close();
  });

  test('o bloqueio tem evento próprio, e a data da liberação não é apagada', () => {
    const c = cenarioDuasEmpresas();
    liberar(c);
    const antes = fichaDeAcesso(c.db, c.ctxFlex, 'org_a');

    const r = salvarAcessoAoProduto(c.db, c.ctxFlex, entrada({ liberacao: 'BLOQUEADO' }), ESCRITA);
    assert.equal(r.ok, true, JSON.stringify(r));
    if (!r.ok) throw new Error('inalcançável');
    assert.equal(r.bloqueou, true);
    assert.equal(r.liberou, false);

    const depois = fichaDeAcesso(c.db, c.ctxFlex, 'org_a');
    assert.equal(depois.liberacao, 'BLOQUEADO');
    assert.equal(depois.liberadoEm, antes.liberadoEm, 'quando esteve liberado é fato, e fica');

    const eventos = c.db.query<{ acao: string }>(
      "SELECT acao FROM audit_log WHERE acao = ? ",
      [ACAO_ACESSO.bloqueado],
    );
    assert.equal(eventos.length, 1);
    c.db.close();
  });

  test('gravação sem diferença nenhuma não inventa trilha', () => {
    const c = cenarioDuasEmpresas();
    liberar(c);
    const antes = Number(
      c.db.query<{ total: number }>('SELECT COUNT(*) AS total FROM audit_log')[0]?.total,
    );

    const r = salvarAcessoAoProduto(c.db, c.ctxFlex, entrada(), ESCRITA);
    assert.equal(r.ok, true, JSON.stringify(r));
    if (!r.ok) throw new Error('inalcançável');
    assert.deepEqual(r.alterados, []);

    const depois = Number(
      c.db.query<{ total: number }>('SELECT COUNT(*) AS total FROM audit_log')[0]?.total,
    );
    assert.equal(Number(depois), Number(antes));
    c.db.close();
  });

  /**
   * A prova de atomicidade é a convenção de `tests/auditoria-atomica.test.ts`:
   * um banco que falha em todo `INSERT INTO audit_log`. Contar linhas depois de
   * uma gravação que deu certo passaria igual se a trilha fosse gravada **depois**
   * do `COMMIT` — foi o apontamento da revisão independente.
   */
  test('trilha que falha desfaz a gravação inteira: nada de ficha sem trilha', () => {
    const c = cenarioDuasEmpresas();
    // A trava da tarefa 6.15 recusa antes de chegar à trilha: a implantação
    // pronta é o que mantém este teste sobre o ramo que ele cobre.
    prontaParaProducao(c, "org_a");

    assert.throws(
      () => salvarAcessoAoProduto(bancoComTrilhaQuebrada(c.db), c.ctxFlex, entrada(), ESCRITA),
      TrilhaQuebradaError,
    );
    assert.equal(
      Number(
        c.db.query<{ total: number }>('SELECT COUNT(*) AS total FROM product_access')[0]?.total,
      ),
      0,
      'o INSERT ficou de pé sem a trilha',
    );

    // E o mesmo no caminho do UPDATE, que é outro ramo da função.
    liberar(c);
    const antes = fichaDeAcesso(c.db, c.ctxFlex, 'org_a');
    assert.throws(
      () =>
        salvarAcessoAoProduto(
          bancoComTrilhaQuebrada(c.db),
          c.ctxFlex,
          entrada({ liberacao: 'BLOQUEADO' }),
          ESCRITA,
        ),
      TrilhaQuebradaError,
    );
    assert.equal(
      fichaDeAcesso(c.db, c.ctxFlex, 'org_a').liberacao,
      antes.liberacao,
      'o UPDATE ficou de pé sem a trilha',
    );
    c.db.close();
  });
});

// ---------------------------------------------------------------------------
// A ficha do Painel
// ---------------------------------------------------------------------------

describe('a ficha do Painel', () => {
  test('empresa sem ficha nasce vazia, bloqueada e dizendo o que falta', () => {
    const c = cenarioDuasEmpresas();

    const ficha = fichaDeAcesso(c.db, c.ctxFlex, 'org_a');

    assert.equal(ficha.id, null);
    assert.equal(ficha.liberacao, 'BLOQUEADO');
    assert.equal(ficha.liberadoEm, null);
    assert.deepEqual(Object.values(ficha.urls), ['', '', '', '', '']);
    assert.equal(ficha.estadoBarra, true, 'PROSPECT barra o produto');
    assert.equal(ficha.rotuloEstado, 'Prospect');
    assert.equal(ficha.implantacaoId, null, 'a implantação só nasce na fase 6');
    c.db.close();
  });

  test('a ficha diz quem liberou, para a trilha ter cara na tela', async () => {
    const c = cenarioDuasEmpresas();
    await comContaAtiva(c);
    liberar(c);

    const ficha = fichaDeAcesso(c.db, c.ctxFlex, 'org_a');

    assert.equal(ficha.liberacao, 'LIBERADO');
    assert.equal(ficha.liberadoPor, 'Caio (Flex)');
    assert.equal(ficha.estadoBarra, false);
    assert.equal(ficha.rotuloEstado, 'Ativo');
    assert.equal(ficha.urls.backend, BACKEND);
    c.db.close();
  });

  test('o estado lido é o da empresa pedida, e não o da outra', async () => {
    const c = cenarioDuasEmpresas();
    await comContaAtiva(c, 'org_b');

    assert.equal(fichaDeAcesso(c.db, c.ctxFlex, 'org_a').estadoBarra, true);
    assert.equal(fichaDeAcesso(c.db, c.ctxFlex, 'org_b').estadoBarra, false);
    c.db.close();
  });
});
