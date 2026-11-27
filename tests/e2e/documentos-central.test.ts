/**
 * Ponta a ponta dos documentos na Central (tarefa 2.19, seções 4.4 e 8).
 *
 * Por que este teste existe, se `tests/documentos/*` já cobre envio e acesso:
 * ali o serviço é chamado direto, com contexto montado à mão. Aqui o que se
 * exercita é a **costura** — o par cookie/campo de CSRF numa Server Action que
 * carrega arquivo, e a rota que emite o bilhete e entrega os bytes. Foi nesse
 * tipo de emenda que dois defeitos reais passaram por centenas de testes verdes
 * na fase 1.
 *
 * O que é real: o middleware de produção, a ação de
 * `app/central/cadastro/documentos/acoes.ts`, a rota de
 * `app/central/arquivo/route.ts`, o CSRF, os limites, a sessão, o
 * armazenamento local, o link assinado, a auditoria e o banco. Simulados, só
 * `next/headers` e `next/navigation`.
 */
import { test, describe, before, beforeEach, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

// O banco e a raiz do armazenamento precisam ser escolhidos antes de qualquer
// import que leia a configuração. `NODE_ENV=test` junto: fora de `test`,
// `config.arquivoBanco` devolve o banco de **desenvolvimento**.
Object.assign(process.env, { NODE_ENV: 'test' });
const PASTA = mkdtempSync(join(tmpdir(), 'flex-e2e-doc-'));
process.env.DATABASE_FILE_TEST = join(PASTA, 'e2e-documentos.sqlite');
process.env.ARMAZENAMENTO_LOCAL_RAIZ = join(PASTA, 'documentos');

import '../ajuda/next-falso.ts';
import { cookieGravado, prepararRequisicao } from '../ajuda/contexto-next.ts';

const { NextRequest } = await import('next/server.js');
const { middleware } = await import('../../middleware.ts');
const { banco, fecharBanco } = await import('../../lib/db/driver.ts');
const { aplicarMigracoes } = await import('../../lib/db/migrador.ts');
const { definirEscritor } = await import('../../lib/log.ts');
const { NOME_COOKIE } = await import('../../lib/auth/cookie.ts');
const { criarSessao } = await import('../../lib/auth/sessao.ts');
const { contextoDaSessao } = await import('../../lib/tenant/contexto.ts');
const { criarContaRepresentante } = await import('../../lib/cadastro/conta-representante.ts');
const { documentoLegal } = await import('../../lib/dominio/legal.ts');
const { rotacionarCsrfParaSessao } = await import('../../lib/auth/servidor.ts');
const { ROTA_ARQUIVO } = await import('../../lib/documentos/acesso.ts');
const acoes = await import('../../app/central/cadastro/documentos/acoes.ts');
const { analisarDocumento } = await import('../../lib/documentos/analise.ts');
const rota = await import('../../app/central/arquivo/route.ts');

definirEscritor(() => {});

const T0 = new Date('2026-11-25T12:00:00.000Z');
const ORIGEM_APP = 'http://localhost:3001';
const COFRE_CENTRAL = 'flex_csrf_central';

type Conta = { cookies: Record<string, string>; userId: string; orgId: string; leadId: string };

before(() => {
  aplicarMigracoes(banco(), 'migrations');
});

beforeEach(() => {
  const db = banco();
  // Ordem importa: filha antes de mãe, por causa das chaves estrangeiras.
  for (const tabela of [
    'audit_log',
    'documento_acessos',
    'documento_versoes',
    'documentos',
    'email_confirmation_tokens',
    'consentimentos',
    'cadastro_rascunhos',
    'lead_contatos',
    'lead_pendencias',
    'lead_respostas_questionario',
    'leads',
    'sessions',
    'memberships',
    'users',
    'organizations',
    'rate_limit_eventos',
    'login_attempts',
  ]) {
    db.run(`DELETE FROM ${tabela}`);
  }
});

after(() => {
  fecharBanco();
  rmSync(PASTA, { recursive: true, force: true });
});

// ---------------------------------------------------------------------------
// Apoio
// ---------------------------------------------------------------------------

function pdf(marca = 'conteudo'): Uint8Array<ArrayBuffer> {
  return new TextEncoder().encode(`%PDF-1.7\n${marca}\n%%EOF\n`);
}

function formulario(campos: {
  chaveTipo: string;
  csrf?: string;
  titulo?: string;
  arquivo?: { nome: string; tipo: string; conteudo: Uint8Array<ArrayBuffer> } | null;
}): FormData {
  const dados = new FormData();
  dados.set('chaveTipo', campos.chaveTipo);
  if (campos.csrf) dados.set('_csrf', campos.csrf);
  if (campos.titulo !== undefined) dados.set('titulo', campos.titulo);
  if (campos.arquivo) {
    dados.set(
      'arquivo',
      new File([campos.arquivo.conteudo], campos.arquivo.nome, { type: campos.arquivo.tipo }),
    );
  }
  return dados;
}

/**
 * Conta, organização, cadastro em rascunho e sessão da Central já abertos.
 *
 * O cofre de CSRF da sessão é emitido por `rotacionarCsrfParaSessao`, que é o
 * que a ação de login faz de verdade: o teste não inventa token, ele usa o
 * caminho de emissão da aplicação.
 */
function abrirConta(sufixo: string, cnpj: string): Conta {
  const db = banco();
  const criacao = criarContaRepresentante(
    db,
    {
      nome: 'Ana Pereira',
      email: `ana@${sufixo}leiloes.test`,
      telefone: '(41) 99999-8888',
      cargo: 'REPRESENTANTE_LEGAL',
      senha: 'SenhaForteDeTeste!2026',
      razaoSocial: `${sufixo} Leilões Ltda`,
      cnpj,
      aceitouAviso: true,
      versaoAviso: documentoLegal('AVISO_CADASTRO').versao,
    },
    { origem: { area: 'PUBLICO' }, agora: T0 },
  );
  assert.equal(criacao.ok, true);
  if (!criacao.ok) throw new Error('cenário inválido');

  // A sessão nasce **agora**, não em T0: a ação e a rota leem a sessão com a
  // hora real do processo, e uma sessão datada no passado cairia na janela de
  // inatividade antes de o teste chegar ao envio.
  const { token, sessao } = criarSessao(db, {
    userId: criacao.userId,
    escopo: 'CLIENTE',
    organizationId: criacao.organizationId,
  });

  prepararRequisicao({ cookies: { [NOME_COOKIE.CLIENTE]: token } });
  rotacionarCsrfParaSessao('CENTRAL', sessao.id);
  const cofre = cookieGravado(COFRE_CENTRAL);
  assert.ok(cofre?.value, 'o cofre de CSRF da sessão não foi emitido');

  return {
    cookies: { [NOME_COOKIE.CLIENTE]: token, [COFRE_CENTRAL]: cofre.value },
    userId: criacao.userId,
    orgId: criacao.organizationId,
    leadId: criacao.leadId,
  };
}

/** Coloca a conta "no navegador" para a próxima ação ou requisição. */
function comoConta(conta: Conta, extra: { ip?: string } = {}): void {
  prepararRequisicao({ cookies: conta.cookies, ip: extra.ip ?? '203.0.113.7' });
}

async function enviarArquivo(
  conta: Conta,
  chaveTipo: string,
  opcoes: { nome?: string; tipo?: string; conteudo?: Uint8Array<ArrayBuffer>; titulo?: string } = {},
) {
  comoConta(conta);
  return acoes.enviarDocumentoDoCadastro(
    {},
    formulario({
      chaveTipo,
      csrf: conta.cookies[COFRE_CENTRAL],
      ...(opcoes.titulo !== undefined ? { titulo: opcoes.titulo } : {}),
      arquivo: {
        nome: opcoes.nome ?? 'cartao-cnpj.pdf',
        tipo: opcoes.tipo ?? 'application/pdf',
        conteudo: opcoes.conteudo ?? pdf(opcoes.nome ?? 'a'),
      },
    }),
  );
}

function requisicao(caminho: string, cookies: Record<string, string>) {
  const cabecalho = Object.entries(cookies)
    .map(([nome, valor]) => `${nome}=${encodeURIComponent(valor)}`)
    .join('; ');
  return new NextRequest(
    new Request(`${ORIGEM_APP}${caminho}`, {
      headers: cabecalho ? { cookie: cabecalho } : undefined,
    }),
  );
}

function dossieDaConta(conta: Conta): { id: string; versaoId: string } {
  const db = banco();
  const documento = db.one<{ id: string }>(
    'SELECT id FROM documentos WHERE organization_id = ? ORDER BY criado_em LIMIT 1',
    [conta.orgId],
  );
  assert.ok(documento, 'nenhum dossiê para esta organização');
  const versao = db.one<{ id: string }>(
    'SELECT id FROM documento_versoes WHERE documento_id = ? AND atual = 1',
    [documento.id],
  );
  assert.ok(versao);
  return { id: documento.id, versaoId: versao.id };
}

function contarAcessos(acao: string): number {
  return (
    banco().one<{ t: number }>('SELECT COUNT(*) AS t FROM documento_acessos WHERE acao = ?', [
      acao,
    ])?.t ?? 0
  );
}

// ---------------------------------------------------------------------------
// 1. Envio pela Server Action
// ---------------------------------------------------------------------------

describe('envio do documento pela Server Action', () => {
  test('sem o campo de CSRF, nenhum arquivo é gravado', async () => {
    const conta = abrirConta('alfa', '11.222.333/0001-81');
    comoConta(conta);

    const estado = await acoes.enviarDocumentoDoCadastro(
      {},
      formulario({
        chaveTipo: 'CARTAO_CNPJ',
        arquivo: { nome: 'cartao.pdf', tipo: 'application/pdf', conteudo: pdf() },
      }),
    );

    assert.ok(estado.erro, 'a recusa não apareceu na tela');
    assert.equal(banco().one<{ t: number }>('SELECT COUNT(*) AS t FROM documentos')?.t, 0);
  });

  test('com o cofre da sessão e o campo correspondente, grava a versão 1', async () => {
    const conta = abrirConta('alfa', '11.222.333/0001-81');
    const estado = await enviarArquivo(conta, 'CARTAO_CNPJ', { nome: 'cartao-cnpj.pdf' });

    assert.equal(estado.erro, undefined);
    assert.deepEqual(estado.enviado, { nome: 'cartao-cnpj.pdf', numero: 1 });
    assert.equal(estado.chaveTipo, 'CARTAO_CNPJ');

    const db = banco();
    const linha = db.one<{ organization_id: string; lead_id: string }>(
      'SELECT organization_id, lead_id FROM documentos',
    );
    assert.equal(linha?.organization_id, conta.orgId);
    // O documento nasce amarrado ao cadastro em análise.
    assert.equal(linha?.lead_id, conta.leadId);
    assert.equal(
      db.one<{ t: number }>("SELECT COUNT(*) AS t FROM audit_log WHERE acao = 'documento.enviado'")
        ?.t,
      1,
    );
  });

  test('reenvio de documento recusado responde ao pedido que a recusa abriu', async () => {
    // Antes, o reenvio deixava o documento em "Em análise" e a pendência em
    // ABERTA: a Central pedia ao interessado que anexasse o arquivo que ele
    // acabara de anexar, e o prazo podia vencer sobre pedido já atendido.
    const conta = abrirConta('alfa', '11.222.333/0001-81');
    await enviarArquivo(conta, 'CARTAO_CNPJ', { nome: 'v1.pdf' });

    const db = banco();
    // Analista da Flex: papel comercial, que é quem a seção 6.6 dá
    // `documento.analisar` e `lead.editar`.
    db.run(
      `INSERT INTO users (id, escopo, nome, email, senha_hash, criado_em, atualizado_em)
       VALUES ('usr_flex_analise', 'FLEX', 'Analista', 'flex@flex.test', 'h', ?, ?)`,
      [T0.toISOString(), T0.toISOString()],
    );
    db.run(
      `INSERT INTO memberships (id, user_id, organization_id, role_id, principal, criado_em, atualizado_em)
       VALUES ('mem_flex_analise', 'usr_flex_analise', NULL, 'rol_comercial', 1, ?, ?)`,
      [T0.toISOString(), T0.toISOString()],
    );
    const { sessao } = criarSessao(
      db,
      { userId: 'usr_flex_analise', escopo: 'FLEX', organizationId: null },
      T0,
    );
    const ctxFlex = contextoDaSessao(db, sessao);
    // Cadastro enviado: antes do envio não há análise, e o que falta aparece
    // como pendência do próprio cadastro, não como pedido da equipe.
    db.run(
      `UPDATE leads SET status = 'ENVIADO', status_em = ?, enviado_em = ?, protocolo = 'FX-E2E'
        WHERE id = ?`,
      [T0.toISOString(), T0.toISOString(), conta.leadId],
    );
    const versao = db.one<{ id: string }>(
      'SELECT id FROM documento_versoes WHERE atual = 1',
    )!;
    const decisao = await analisarDocumento(
      db,
      ctxFlex,
      {
        versaoId: versao.id,
        leadId: conta.leadId,
        organizacao: conta.orgId,
        decisao: 'RECUSADO',
        motivo: 'A imagem está ilegível na linha do CNPJ. Envie outra cópia.',
      },
      {
        ator: { tipo: 'USUARIO', userId: 'usr_flex_analise', email: 'flex@flex.test', nome: 'Flex' },
        origem: { area: 'PAINEL', ip: '198.51.100.9', userAgent: 'teste' },
        agora: T0,
      },
    );
    assert.equal(decisao.ok && decisao.pendenciaId !== null, true);
    assert.equal(
      db.one<{ status: string }>('SELECT status FROM lead_pendencias')!.status,
      'ABERTA',
    );

    // O interessado reenvia pela Central, pela ação de verdade.
    comoConta(conta);
    const estado = await enviarArquivo(conta, 'CARTAO_CNPJ', { nome: 'v2.pdf' });
    assert.equal(estado.erro, undefined);

    assert.equal(
      db.one<{ status: string }>('SELECT status FROM lead_pendencias')!.status,
      'RESPONDIDA',
      'a bola passou a ser da Flex',
    );
    assert.equal(
      db.one<{ t: number }>('SELECT COUNT(*) AS t FROM lead_pendencias')!.t,
      1,
      'e nenhuma pendência nova foi criada',
    );
  });

  test('o segundo envio do mesmo tipo vira versão 2, sem apagar a anterior', async () => {
    const conta = abrirConta('alfa', '11.222.333/0001-81');
    await enviarArquivo(conta, 'CARTAO_CNPJ', { nome: 'v1.pdf' });
    const estado = await enviarArquivo(conta, 'CARTAO_CNPJ', { nome: 'v2.pdf' });

    assert.equal(estado.enviado?.numero, 2);
    const db = banco();
    assert.equal(db.one<{ t: number }>('SELECT COUNT(*) AS t FROM documentos')?.t, 1);
    assert.equal(db.one<{ t: number }>('SELECT COUNT(*) AS t FROM documento_versoes')?.t, 2);
    assert.equal(
      db.one<{ t: number }>('SELECT COUNT(*) AS t FROM documento_versoes WHERE atual = 1')?.t,
      1,
    );
  });

  test('formulário sem arquivo escolhido recebe texto que diz o que fazer', async () => {
    const conta = abrirConta('alfa', '11.222.333/0001-81');
    comoConta(conta);

    const estado = await acoes.enviarDocumentoDoCadastro(
      {},
      formulario({
        chaveTipo: 'CARTAO_CNPJ',
        csrf: conta.cookies[COFRE_CENTRAL],
        arquivo: null,
      }),
    );

    assert.equal(estado.erro, 'Escolha um arquivo para enviar.');
    assert.equal(banco().one<{ t: number }>('SELECT COUNT(*) AS t FROM documentos')?.t, 0);
  });

  test('HTML renomeado para .pdf é recusado pelo conteúdo, não pelo nome', async () => {
    const conta = abrirConta('alfa', '11.222.333/0001-81');
    const estado = await enviarArquivo(conta, 'CARTAO_CNPJ', {
      nome: 'cartao.pdf',
      conteudo: new TextEncoder().encode('<script>alert(1)</script>'),
    });

    assert.match(estado.erro ?? '', /conteúdo do arquivo/i);
    assert.equal(banco().one<{ t: number }>('SELECT COUNT(*) AS t FROM documentos')?.t, 0);
    // A recusa fica na trilha, com o motivo e sem nada do conteúdo.
    const evento = banco().one<{ detalhe: string }>(
      "SELECT detalhe FROM audit_log WHERE acao = 'documento.envio_recusado'",
    );
    assert.match(evento?.detalhe ?? '', /conteudo_divergente/);
    assert.ok(!(evento?.detalhe ?? '').includes('script'));
  });

  test('arquivo acima do teto é recusado antes de ir para a memória', async () => {
    const anterior = process.env.DOCUMENTO_TAMANHO_MAXIMO_BYTES;
    process.env.DOCUMENTO_TAMANHO_MAXIMO_BYTES = '2048';
    try {
      const conta = abrirConta('alfa', '11.222.333/0001-81');
      const estado = await enviarArquivo(conta, 'CARTAO_CNPJ', {
        conteudo: pdf('x'.repeat(4096)),
      });

      assert.equal(estado.erro, 'O arquivo tem 4 KB e o limite é 2 KB.');
      assert.equal(banco().one<{ t: number }>('SELECT COUNT(*) AS t FROM documentos')?.t, 0);
    } finally {
      if (anterior === undefined) delete process.env.DOCUMENTO_TAMANHO_MAXIMO_BYTES;
      else process.env.DOCUMENTO_TAMANHO_MAXIMO_BYTES = anterior;
    }
  });

  test('tipo que aceita vários arquivos cobra o nome no campo do nome', async () => {
    const conta = abrirConta('alfa', '11.222.333/0001-81');
    const semNome = await enviarArquivo(conta, 'PROCURACAO', { titulo: '' });
    assert.ok(semNome.erroTitulo, 'o erro deveria estar no campo de nome');
    assert.equal(semNome.erro, undefined);

    const comNome = await enviarArquivo(conta, 'PROCURACAO', {
      titulo: 'Procuração da sócia',
      nome: 'procuracao.pdf',
    });
    assert.equal(comNome.enviado?.numero, 1);
    assert.equal(
      banco().one<{ titulo: string }>('SELECT titulo FROM documentos')?.titulo,
      'Procuração da sócia',
    );
  });

  test('chave de tipo inventada no corpo da requisição não grava nada', async () => {
    const conta = abrirConta('alfa', '11.222.333/0001-81');
    const estado = await enviarArquivo(conta, 'TIPO_QUE_NAO_EXISTE');

    assert.equal(estado.erro, 'Este tipo de documento não existe.');
    assert.equal(banco().one<{ t: number }>('SELECT COUNT(*) AS t FROM documentos')?.t, 0);
  });
});

// ---------------------------------------------------------------------------
// 2. Rota do arquivo: emissão do bilhete e entrega
// ---------------------------------------------------------------------------

describe('rota do arquivo', () => {
  test('emite o bilhete, redireciona e entrega os bytes', async () => {
    const conta = abrirConta('alfa', '11.222.333/0001-81');
    await enviarArquivo(conta, 'CARTAO_CNPJ', { nome: 'cartao-cnpj.pdf' });
    const dossie = dossieDaConta(conta);

    comoConta(conta);
    const emissao = await rota.GET(
      requisicao(`${ROTA_ARQUIVO}?documento=${dossie.id}&acao=abrir`, conta.cookies),
    );
    assert.equal(emissao.status, 303);
    const destino = new URL(emissao.headers.get('location') ?? '', ORIGEM_APP);
    assert.equal(destino.pathname, ROTA_ARQUIVO);
    const bilhete = destino.searchParams.get('t');
    assert.ok(bilhete, 'o bilhete não veio na URL');
    assert.equal(contarAcessos('LINK_EMITIDO'), 1);

    comoConta(conta);
    const entrega = await rota.GET(
      requisicao(`${ROTA_ARQUIVO}?t=${encodeURIComponent(bilhete)}`, conta.cookies),
    );
    assert.equal(entrega.status, 200);
    assert.equal(entrega.headers.get('content-type'), 'application/pdf');
    assert.match(entrega.headers.get('content-disposition') ?? '', /^inline; filename="cartao-cnpj\.pdf"/);
    assert.match(entrega.headers.get('cache-control') ?? '', /no-store/);
    const corpo = new Uint8Array(await entrega.arrayBuffer());
    assert.ok(new TextDecoder().decode(corpo).startsWith('%PDF-1.7'));

    // A trilha separa "pedi o link" de "o arquivo saiu".
    assert.equal(contarAcessos('VISUALIZACAO'), 1);
    assert.equal(
      banco().one<{ t: number }>(
        "SELECT COUNT(*) AS t FROM audit_log WHERE acao = 'documento.visualizado'",
      )?.t,
      1,
    );
  });

  test('baixar pede o anexo e registra download, não visualização', async () => {
    const conta = abrirConta('alfa', '11.222.333/0001-81');
    await enviarArquivo(conta, 'CARTAO_CNPJ');
    const dossie = dossieDaConta(conta);

    comoConta(conta);
    const emissao = await rota.GET(
      requisicao(`${ROTA_ARQUIVO}?documento=${dossie.id}&acao=baixar`, conta.cookies),
    );
    const destino = new URL(emissao.headers.get('location') ?? '', ORIGEM_APP);
    assert.equal(destino.searchParams.get('modo'), 'baixar');

    comoConta(conta);
    const entrega = await rota.GET(
      requisicao(`${ROTA_ARQUIVO}${destino.search}`, conta.cookies),
    );
    assert.equal(entrega.status, 200);
    assert.match(entrega.headers.get('content-disposition') ?? '', /^attachment;/);
    assert.equal(contarAcessos('DOWNLOAD'), 1);
    assert.equal(contarAcessos('VISUALIZACAO'), 0);
  });

  test('bilhete adulterado volta para a lista com aviso, e a tentativa fica na trilha', async () => {
    const conta = abrirConta('alfa', '11.222.333/0001-81');
    await enviarArquivo(conta, 'CARTAO_CNPJ');

    comoConta(conta);
    const resposta = await rota.GET(
      requisicao(`${ROTA_ARQUIVO}?t=v1.inventado.assinatura`, conta.cookies),
    );

    assert.equal(resposta.status, 303);
    const destino = new URL(resposta.headers.get('location') ?? '', ORIGEM_APP);
    assert.equal(destino.pathname, '/central/cadastro/documentos');
    assert.equal(destino.searchParams.get('aviso'), 'link_invalido');
    assert.equal(
      banco().one<{ t: number }>(
        "SELECT COUNT(*) AS t FROM audit_log WHERE acao = 'documento.acesso_recusado'",
      )?.t,
      1,
    );
  });

  test('sem sessão, a rota manda para o login e não entrega nada', async () => {
    const conta = abrirConta('alfa', '11.222.333/0001-81');
    await enviarArquivo(conta, 'CARTAO_CNPJ');
    const dossie = dossieDaConta(conta);

    // Cofre de CSRF sem cookie de sessão: é o estado de quem saiu da conta.
    prepararRequisicao({ cookies: { [COFRE_CENTRAL]: conta.cookies[COFRE_CENTRAL] as string } });
    const resposta = await rota.GET(
      requisicao(`${ROTA_ARQUIVO}?documento=${dossie.id}&acao=abrir`, {}),
    );

    assert.equal(resposta.status, 303);
    assert.match(resposta.headers.get('location') ?? '', /\/central\/login\?destino=/);
    assert.equal(contarAcessos('LINK_EMITIDO'), 0);
  });

  test('o middleware barra a rota do arquivo sem cookie de sessão', async () => {
    const resposta = await middleware(requisicao(`${ROTA_ARQUIVO}?documento=doc_1`, {}));
    assert.equal(resposta.status, 307);
    const destino = new URL(resposta.headers.get('location') ?? '', ORIGEM_APP);
    assert.equal(destino.pathname, '/central/login');
    assert.ok(destino.searchParams.get('destino')?.startsWith(ROTA_ARQUIVO));
  });
});

// ---------------------------------------------------------------------------
// 3. Isolamento entre empresas
// ---------------------------------------------------------------------------

describe('isolamento entre empresas na superfície nova', () => {
  test('trocar o id do documento na URL não abre o arquivo da outra empresa', async () => {
    const alfa = abrirConta('alfa', '11.222.333/0001-81');
    await enviarArquivo(alfa, 'CARTAO_CNPJ', { nome: 'cartao-alfa.pdf' });
    const dossieAlfa = dossieDaConta(alfa);

    const beta = abrirConta('beta', '19.131.243/0001-97');
    comoConta(beta);
    const resposta = await rota.GET(
      requisicao(`${ROTA_ARQUIVO}?documento=${dossieAlfa.id}&acao=abrir`, beta.cookies),
    );

    assert.equal(resposta.status, 303);
    const destino = new URL(resposta.headers.get('location') ?? '', ORIGEM_APP);
    assert.equal(destino.searchParams.get('aviso'), 'nao_encontrado');
    assert.equal(destino.searchParams.get('t'), null);
    assert.equal(contarAcessos('LINK_EMITIDO'), 0);
  });

  test('bilhete emitido por uma empresa não serve na sessão da outra', async () => {
    const alfa = abrirConta('alfa', '11.222.333/0001-81');
    await enviarArquivo(alfa, 'CARTAO_CNPJ', { nome: 'cartao-alfa.pdf' });
    const dossieAlfa = dossieDaConta(alfa);

    comoConta(alfa);
    const emissao = await rota.GET(
      requisicao(`${ROTA_ARQUIVO}?documento=${dossieAlfa.id}&acao=abrir`, alfa.cookies),
    );
    const bilhete = new URL(emissao.headers.get('location') ?? '', ORIGEM_APP).searchParams.get(
      't',
    ) as string;

    const beta = abrirConta('beta', '19.131.243/0001-97');
    comoConta(beta);
    const entrega = await rota.GET(
      requisicao(`${ROTA_ARQUIVO}?t=${encodeURIComponent(bilhete)}`, beta.cookies),
    );

    assert.equal(entrega.status, 303);
    assert.equal(
      new URL(entrega.headers.get('location') ?? '', ORIGEM_APP).searchParams.get('aviso'),
      'link_invalido',
    );
  });

  test('o envio grava sempre na organização da sessão, nunca em outra', async () => {
    const alfa = abrirConta('alfa', '11.222.333/0001-81');
    const beta = abrirConta('beta', '19.131.243/0001-97');

    await enviarArquivo(alfa, 'CARTAO_CNPJ', { nome: 'cartao-alfa.pdf' });
    await enviarArquivo(beta, 'CARTAO_CNPJ', { nome: 'cartao-beta.pdf' });

    const db = banco();
    const porOrg = db.query<{ organization_id: string; t: number }>(
      'SELECT organization_id, COUNT(*) AS t FROM documentos GROUP BY organization_id',
    );
    assert.equal(porOrg.length, 2);
    for (const linha of porOrg) assert.equal(linha.t, 1);
  });
});
