/**
 * Ponta a ponta do cadastro público (seções 4.2 e 4.3, tarefa 2.7): a borda
 * semeando o cofre de CSRF da área pública, a Server Action que cria a conta e
 * abre a sessão, e a ação autenticada que grava os dados da empresa.
 *
 * Por que não bastam os testes de função pura que já existem: o que liga as
 * duas telas é o par cookie/campo de CSRF de **áreas diferentes** — a primeira
 * é `PUBLICO`, a segunda é `CENTRAL` com token amarrado à sessão. Foi
 * exatamente nesse tipo de costura que dois defeitos reais passaram por
 * centenas de testes verdes na fase 1.
 *
 * O que é real: o middleware de produção, as ações de `app/cadastro/acoes.ts` e
 * `app/central/cadastro/acoes.ts`, o CSRF, os limites, a sessão e o banco.
 * Simulados, só `next/headers` e `next/navigation`.
 */
import { test, describe, before, beforeEach, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

// O banco precisa ser escolhido antes de qualquer import que leia a
// configuração, e `NODE_ENV=test` junto: fora de `test`, `config.arquivoBanco`
// devolve o banco de **desenvolvimento**.
Object.assign(process.env, { NODE_ENV: 'test' });
const PASTA = mkdtempSync(join(tmpdir(), 'flex-e2e-cad-'));
process.env.DATABASE_FILE_TEST = join(PASTA, 'e2e-cadastro.sqlite');

import '../ajuda/next-falso.ts';
import {
  cookieGravado,
  cookiesParaProximaRequisicao,
  destinoDe,
  prepararRequisicao,
} from '../ajuda/contexto-next.ts';

const { NextRequest } = await import('next/server.js');
const { middleware } = await import('../../middleware.ts');
const { banco, fecharBanco } = await import('../../lib/db/driver.ts');
const { aplicarMigracoes } = await import('../../lib/db/migrador.ts');
const { definirEscritor } = await import('../../lib/log.ts');
const { NOME_COOKIE } = await import('../../lib/auth/cookie.ts');
const { documentoLegal } = await import('../../lib/dominio/legal.ts');
const { definirPortaEmail, criarPortaEmailDev } = await import(
  '../../lib/integracoes/email/index.ts'
);
const { definirPortaCadastroEmpresa, criarPortaCadastroEmpresaDev } = await import(
  '../../lib/integracoes/cadastro-empresa/index.ts'
);
const cadastro = await import('../../app/cadastro/acoes.ts');
const cadastroCentral = await import('../../app/central/cadastro/acoes.ts');

definirEscritor(() => {});

const SENHA = 'SenhaForteDeTeste!2026';
const VERSAO_AVISO = documentoLegal('AVISO_CADASTRO').versao;

before(() => {
  aplicarMigracoes(banco(), 'migrations');
  // Porta de e-mail de desenvolvimento, sem efeito externo: a ação dispara a
  // confirmação de posse do endereço e não deve falhar por falta de adaptador.
  definirPortaEmail(criarPortaEmailDev({ pasta: join(PASTA, 'emails') }));
});

/** Porta de CNPJ observável, trocada a cada teste para contar as consultas. */
let portaCnpj: ReturnType<typeof criarPortaCadastroEmpresaDev>;

/**
 * Espera a tarefa disparada sem `await` terminar.
 *
 * A consulta de CNPJ e o e-mail de confirmação saem com `void ... .catch()`
 * de propósito (ninguém espera por provedor de terceiro). Como o adaptador de
 * desenvolvimento não faz E/S de verdade, drenar a fila de microtarefas
 * algumas vezes basta — e a condição é conferida a cada volta, em vez de um
 * `setTimeout` com número mágico.
 */
async function aguardarEfeitoSolto(condicao: () => boolean, voltas = 20): Promise<void> {
  for (let i = 0; i < voltas && !condicao(); i += 1) {
    await new Promise((resolve) => setImmediate(resolve));
  }
}

beforeEach(() => {
  const db = banco();
  // Ordem importa: filha antes de mãe, por causa das chaves estrangeiras.
  for (const tabela of [
    'audit_log',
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
  portaCnpj = criarPortaCadastroEmpresaDev();
  definirPortaCadastroEmpresa(portaCnpj);
});

after(() => {
  fecharBanco();
  definirPortaEmail(null);
  definirPortaCadastroEmpresa(null);
  rmSync(PASTA, { recursive: true, force: true });
});

// ---------------------------------------------------------------------------
// Apoio
// ---------------------------------------------------------------------------

function requisicao(caminho: string, cookies: Record<string, string> = {}) {
  const cabecalho = Object.entries(cookies)
    .map(([nome, valor]) => `${nome}=${encodeURIComponent(valor)}`)
    .join('; ');
  return new NextRequest(
    new Request(`http://localhost:3001${caminho}`, {
      headers: cabecalho ? { cookie: cabecalho } : undefined,
    }),
  );
}

function cookiesDaResposta(resposta: Response): Record<string, string> {
  const guardados: Record<string, string> = {};
  for (const bruto of resposta.headers.getSetCookie()) {
    const [par] = bruto.split(';');
    const corte = par?.indexOf('=') ?? -1;
    if (!par || corte < 0) continue;
    guardados[par.slice(0, corte).trim()] = decodeURIComponent(par.slice(corte + 1).trim());
  }
  return guardados;
}

/** Cofre que a borda semeia ao abrir a página pública do cadastro. */
async function cofrePublico(): Promise<Record<string, string>> {
  return cookiesDaResposta(await middleware(requisicao('/cadastro')));
}

function formulario(campos: Record<string, string>): FormData {
  const dados = new FormData();
  for (const [nome, valor] of Object.entries(campos)) dados.set(nome, valor);
  return dados;
}

function camposDaConta(extra: Record<string, string> = {}): Record<string, string> {
  return {
    nome: 'Ana Pereira',
    email: 'ana@alfaleiloes.test',
    telefone: '(41) 99999-8888',
    cargo: 'REPRESENTANTE_LEGAL',
    senha: SENHA,
    razaoSocial: 'Alfa Leilões Ltda',
    cnpj: '11.222.333/0001-81',
    aceitouAviso: '1',
    versaoAviso: VERSAO_AVISO,
    ...extra,
  };
}

const EMPRESA = {
  razaoSocial: 'Alfa Leilões Ltda',
  nomeFantasia: 'Alfa Leilões',
  inscricaoEstadual: '1234567890',
  inscricaoMunicipal: '',
  cep: '80010-010',
  logradouro: 'Rua XV de Novembro',
  numero: '1200',
  complemento: 'Sala 42',
  bairro: 'Centro',
  cidade: 'Curitiba',
  uf: 'PR',
  site: 'alfaleiloes.com.br',
  emailGeral: 'contato@alfaleiloes.test',
  telefoneGeral: '(41) 3333-4444',
  representanteNome: 'Ana Pereira',
  representanteCpf: '',
  representanteCargo: 'Sócia administradora',
  representantePoderes: '',
  financeiroNome: '',
  financeiroEmail: '',
  financeiroTelefone: '',
  tecnicoNome: '',
  tecnicoEmail: '',
  tecnicoTelefone: '',
};

/**
 * Faz o primeiro passo de verdade e devolve os cookies do "navegador" — cofre
 * da sessão incluído, que é o que a segunda ação exige.
 */
async function abrirCadastro(
  extra: Record<string, string> = {},
): Promise<Record<string, string>> {
  const cofre = await cofrePublico();
  prepararRequisicao({ cookies: cofre });
  const destino = await destinoDe(() =>
    cadastro.criarConta(
      {},
      formulario({
        ...camposDaConta(extra),
        _csrf: cofre['flex_csrf_anon_publico'] as string,
      }),
    ),
  );
  assert.equal(destino, '/central/cadastro/empresa');
  return cookiesParaProximaRequisicao();
}

// ---------------------------------------------------------------------------
// 1. Primeiro passo: conta do representante
// ---------------------------------------------------------------------------

describe('criação da conta pela Server Action', () => {
  test('sem o campo de CSRF, nada é criado', async () => {
    const cofre = await cofrePublico();
    prepararRequisicao({ cookies: cofre });

    const estadoFinal = await cadastro.criarConta({}, formulario(camposDaConta()));

    assert.ok(estadoFinal.erro, 'a recusa não apareceu na tela');
    const db = banco();
    assert.equal(db.one<{ t: number }>('SELECT COUNT(*) AS t FROM users')?.t, 0);
    assert.equal(db.one<{ t: number }>('SELECT COUNT(*) AS t FROM organizations')?.t, 0);
    assert.equal(db.one<{ t: number }>('SELECT COUNT(*) AS t FROM leads')?.t, 0);
  });

  test('com o cofre público e o campo correspondente, abre o cadastro e a sessão', async () => {
    const cofre = await cofrePublico();
    prepararRequisicao({ cookies: cofre });

    const destino = await destinoDe(() =>
      cadastro.criarConta(
        {},
        formulario({
          ...camposDaConta(),
          _csrf: cofre['flex_csrf_anon_publico'] as string,
        }),
      ),
    );

    assert.equal(destino, '/central/cadastro/empresa');
    const sessao = cookieGravado(NOME_COOKIE.CLIENTE);
    assert.ok(sessao?.value, 'o cookie de sessão da Central não foi gravado');
    assert.equal(sessao?.httpOnly, true);
    // Cofre da sessão emitido: a partir daqui o token anônimo não serve mais.
    assert.ok(cookieGravado('flex_csrf_central')?.value);

    const db = banco();
    // A regra que não se negocia: cadastro não é contratação.
    assert.equal(
      db.one<{ status: string }>('SELECT status FROM organizations')?.status,
      'PROSPECT',
    );
    assert.equal(db.one<{ status: string }>('SELECT status FROM leads')?.status, 'RASCUNHO');
    // E a posse do e-mail ainda não foi provada.
    assert.equal(
      db.one<{ email_confirmado_em: string | null }>(
        'SELECT email_confirmado_em FROM users',
      )?.email_confirmado_em,
      null,
    );
  });

  test('a situação cadastral do CNPJ é consultada ao abrir o cadastro', async () => {
    // Tarefa 3.18: a porta existia desde a fase 2 e **ninguém a chamava**, então
    // `leads.situacao_cadastral` ficava em `NAO_CONSULTADA` para sempre e
    // contratar o fornecedor não faria nada acontecer. Este teste prova que o
    // ponto de chamada existe: o que depende de fornecedor é o conteúdo da
    // resposta, não o caminho.
    await abrirCadastro();
    await aguardarEfeitoSolto(() => portaCnpj.consultados().length > 0);

    assert.deepEqual(
      portaCnpj.consultados(),
      ['11222333000181'],
      'a consulta saiu com o CNPJ normalizado do lead',
    );
    // O adaptador de desenvolvimento não consulta nada e não finge: a situação
    // segue `NAO_CONSULTADA`, e é isso que a equipe precisa ler.
    assert.equal(
      banco().one<{ situacao_cadastral: string }>(
        'SELECT situacao_cadastral FROM leads',
      )?.situacao_cadastral,
      'NAO_CONSULTADA',
    );
  });

  test('consulta de CNPJ que falha não derruba a criação da conta', async () => {
    definirPortaCadastroEmpresa({
      adaptador: 'quebrada',
      realizaOperacaoReal: false,
      consultar: () => Promise.reject(new Error('provedor fora do ar')),
    });

    // A conta é criada do mesmo jeito: a consulta nunca é barreira de cadastro.
    const cookies = await abrirCadastro();
    assert.ok(cookies[NOME_COOKIE.CLIENTE], 'a sessão foi aberta');
    await aguardarEfeitoSolto(
      () =>
        banco().one<{ situacao_cadastral: string }>(
          'SELECT situacao_cadastral FROM leads',
        )?.situacao_cadastral === 'INDISPONIVEL',
    );
    assert.equal(
      banco().one<{ situacao_cadastral: string }>(
        'SELECT situacao_cadastral FROM leads',
      )?.situacao_cadastral,
      'INDISPONIVEL',
      'falha de terceiro é registrada como indisponibilidade, não como situação boa',
    );
  });

  test('aviso de privacidade não aceito barra o cadastro', async () => {
    const cofre = await cofrePublico();
    prepararRequisicao({ cookies: cofre });

    const semCaixa = camposDaConta();
    delete semCaixa.aceitouAviso;
    const estadoFinal = await cadastro.criarConta(
      {},
      formulario({ ...semCaixa, _csrf: cofre['flex_csrf_anon_publico'] as string }),
    );

    assert.ok(estadoFinal.campos?.aceitouAviso);
    assert.equal(banco().one<{ t: number }>('SELECT COUNT(*) AS t FROM users')?.t, 0);
    // E a senha digitada não volta para a tela em nenhum campo do estado.
    assert.equal(JSON.stringify(estadoFinal).includes(SENHA), false);
  });
});

// ---------------------------------------------------------------------------
// 2. Segundo passo: dados da empresa
// ---------------------------------------------------------------------------

describe('dados da empresa pela Server Action', () => {
  test('com a sessão aberta no passo 1, grava os dados no cadastro da própria empresa', async () => {
    const cookies = await abrirCadastro();
    prepararRequisicao({ cookies });

    const estadoFinal = await cadastroCentral.salvarEmpresa(
      {},
      formulario({ ...EMPRESA, _csrf: cookies['flex_csrf_central'] as string }),
    );

    assert.equal(estadoFinal.salvo, true, estadoFinal.erro ?? JSON.stringify(estadoFinal.campos));
    const lead = banco().one<{ cidade: string; status: string }>(
      'SELECT cidade, status FROM leads',
    );
    assert.equal(lead?.cidade, 'Curitiba');
    assert.equal(lead?.status, 'RASCUNHO', 'salvar dado não envia o cadastro');
  });

  test('o token do cofre anônimo não serve para a mutação autenticada', async () => {
    const cofre = await cofrePublico();
    const tokenAnonimo = cofre['flex_csrf_anon_publico'] as string;
    prepararRequisicao({ cookies: cofre });
    await destinoDe(() =>
      cadastro.criarConta({}, formulario({ ...camposDaConta(), _csrf: tokenAnonimo })),
    );

    prepararRequisicao({ cookies: cookiesParaProximaRequisicao() });
    const estadoFinal = await cadastroCentral.salvarEmpresa(
      {},
      formulario({ ...EMPRESA, _csrf: tokenAnonimo }),
    );

    assert.ok(estadoFinal.erro, 'a recusa não apareceu na tela');
    assert.equal(banco().one<{ cidade: string | null }>('SELECT cidade FROM leads')?.cidade, null);
  });

  test('campo inválido volta marcado e nada é gravado', async () => {
    const cookies = await abrirCadastro();
    prepararRequisicao({ cookies });

    const estadoFinal = await cadastroCentral.salvarEmpresa(
      {},
      formulario({
        ...EMPRESA,
        cep: '1',
        emailGeral: 'não é e-mail',
        _csrf: cookies['flex_csrf_central'] as string,
      }),
    );

    assert.ok(estadoFinal.campos?.cep);
    assert.ok(estadoFinal.campos?.emailGeral);
    assert.equal(estadoFinal.salvo, undefined);
    assert.equal(banco().one<{ cidade: string | null }>('SELECT cidade FROM leads')?.cidade, null);
  });

  test('sem sessão, a ação não grava e manda entrar de novo', async () => {
    const cookies = await abrirCadastro();
    // Mesma máquina, sessão perdida: só o cofre de CSRF sobrou.
    const semSessao = { ...cookies };
    delete semSessao[NOME_COOKIE.CLIENTE];
    prepararRequisicao({ cookies: semSessao });

    const estadoFinal = await cadastroCentral.salvarEmpresa(
      {},
      formulario({ ...EMPRESA, _csrf: cookies['flex_csrf_central'] as string }),
    );

    assert.match(estadoFinal.erro ?? '', /sess/i);
    assert.equal(banco().one<{ cidade: string | null }>('SELECT cidade FROM leads')?.cidade, null);
  });
});

// ---------------------------------------------------------------------------
// 3. Rascunho do passo da empresa (tarefa 2.8)
// ---------------------------------------------------------------------------

describe('rascunho do cadastro pela Server Action', () => {
  /** O que está guardado no rascunho da organização, direto do banco. */
  function rascunhoGravado(): Record<string, Record<string, string>> {
    const linha = banco().one<{ dados: string }>('SELECT dados FROM cadastro_rascunhos');
    return JSON.parse(linha?.dados ?? '{}');
  }

  test('"continuar depois" guarda o formulário incompleto e não toca o cadastro', async () => {
    const cookies = await abrirCadastro();
    prepararRequisicao({ cookies });

    const estadoFinal = await cadastroCentral.salvarEmpresa(
      {},
      formulario({
        ...EMPRESA,
        // Valores que a validação do lead recusaria, que é o ponto: eles
        // precisam sobreviver a fechar a aba.
        cep: '8001',
        emailGeral: 'contato@',
        cidade: '',
        intencao: 'rascunho',
        _csrf: cookies['flex_csrf_central'] as string,
      }),
    );

    assert.equal(estadoFinal.rascunhoSalvo, true, estadoFinal.erro);
    assert.equal(estadoFinal.campos, undefined, 'guardar rascunho não recusa campo');
    assert.equal(rascunhoGravado().empresa?.cep, '8001');
    assert.equal(rascunhoGravado().empresa?.emailGeral, 'contato@');
    assert.equal(rascunhoGravado().empresa?.cidade, undefined, 'campo vazio não é rascunho');
    // O cadastro continua como estava: nada foi gravado no lead.
    const lead = banco().one<{ cidade: string | null; cep: string | null; status: string }>(
      'SELECT cidade, cep, status FROM leads',
    );
    assert.equal(lead?.cep, null);
    assert.equal(lead?.status, 'RASCUNHO');
  });

  test('recusa por dado inválido guarda o rascunho junto com a recusa', async () => {
    const cookies = await abrirCadastro();
    prepararRequisicao({ cookies });

    const estadoFinal = await cadastroCentral.salvarEmpresa(
      {},
      formulario({
        ...EMPRESA,
        cep: '1',
        cidade: 'Curitiba',
        _csrf: cookies['flex_csrf_central'] as string,
      }),
    );

    assert.ok(estadoFinal.campos?.cep, 'a recusa do campo precisa continuar aparecendo');
    // E o que foi escrito ficou guardado: sair da página agora não perde nada.
    assert.equal(rascunhoGravado().empresa?.cidade, 'Curitiba');
    assert.equal(rascunhoGravado().empresa?.cep, '1');
  });

  test('salvar com tudo válido limpa o rascunho da etapa', async () => {
    const cookies = await abrirCadastro();
    prepararRequisicao({ cookies });
    await cadastroCentral.salvarEmpresa(
      {},
      formulario({
        ...EMPRESA,
        cep: '8001',
        intencao: 'rascunho',
        _csrf: cookies['flex_csrf_central'] as string,
      }),
    );
    assert.ok(rascunhoGravado().empresa, 'o rascunho não foi guardado');

    prepararRequisicao({ cookies });
    const estadoFinal = await cadastroCentral.salvarEmpresa(
      {},
      formulario({ ...EMPRESA, _csrf: cookies['flex_csrf_central'] as string }),
    );

    assert.equal(estadoFinal.salvo, true, estadoFinal.erro);
    // Rascunho velho por cima do que acabou de ser salvo seria defeito visível
    // na próxima visita: o valor validado é o canônico.
    assert.deepEqual(rascunhoGravado(), {});
  });

  test('descartar devolve a tela aos valores gravados', async () => {
    const cookies = await abrirCadastro();
    prepararRequisicao({ cookies });
    await cadastroCentral.salvarEmpresa(
      {},
      formulario({
        ...EMPRESA,
        cidade: 'Londrina',
        intencao: 'rascunho',
        _csrf: cookies['flex_csrf_central'] as string,
      }),
    );

    prepararRequisicao({ cookies });
    const estadoFinal = await cadastroCentral.salvarEmpresa(
      {},
      formulario({ intencao: 'descartar', _csrf: cookies['flex_csrf_central'] as string }),
    );

    assert.equal(estadoFinal.descartado, true, estadoFinal.erro);
    // Sem `valores`: é o que faz o formulário voltar ao que está gravado.
    assert.equal(estadoFinal.valores, undefined);
    assert.deepEqual(rascunhoGravado(), {});
  });

  test('sem o campo de CSRF, o rascunho não é guardado nem descartado', async () => {
    const cookies = await abrirCadastro();
    prepararRequisicao({ cookies });

    const semToken = await cadastroCentral.salvarEmpresa(
      {},
      formulario({ ...EMPRESA, cep: '8001', intencao: 'rascunho' }),
    );
    assert.ok(semToken.erro, 'a recusa não apareceu na tela');
    assert.deepEqual(rascunhoGravado(), {});

    // E a mesma recusa vale para o descarte: ele também é mutação.
    prepararRequisicao({ cookies });
    await cadastroCentral.salvarEmpresa(
      {},
      formulario({
        ...EMPRESA,
        cep: '8001',
        intencao: 'rascunho',
        _csrf: cookies['flex_csrf_central'] as string,
      }),
    );
    prepararRequisicao({ cookies });
    const descarteSemToken = await cadastroCentral.salvarEmpresa(
      {},
      formulario({ intencao: 'descartar' }),
    );
    assert.ok(descarteSemToken.erro);
    assert.equal(rascunhoGravado().empresa?.cep, '8001', 'o rascunho foi descartado sem CSRF');
  });

  test('intenção inventada cai no caminho que valida, não no mais permissivo', async () => {
    const cookies = await abrirCadastro();
    prepararRequisicao({ cookies });

    const estadoFinal = await cadastroCentral.salvarEmpresa(
      {},
      formulario({
        ...EMPRESA,
        cep: '1',
        intencao: 'qualquer-coisa',
        _csrf: cookies['flex_csrf_central'] as string,
      }),
    );

    assert.ok(estadoFinal.campos?.cep, 'intenção desconhecida escapou da validação');
    assert.equal(estadoFinal.rascunhoSalvo, undefined);
  });
});

// ---------------------------------------------------------------------------
// 4. Isolamento entre empresas
// ---------------------------------------------------------------------------

describe('isolamento entre empresas no cadastro', () => {
  test('a sessão da empresa B grava no cadastro de B, nunca no de A', async () => {
    const cookiesA = await abrirCadastro();
    prepararRequisicao({ cookies: cookiesA });
    await cadastroCentral.salvarEmpresa(
      {},
      formulario({ ...EMPRESA, _csrf: cookiesA['flex_csrf_central'] as string }),
    );

    const cookiesB = await abrirCadastro({
      nome: 'Bia Souza',
      email: 'bia@betaleiloes.test',
      razaoSocial: 'Beta Leilões Ltda',
      cnpj: '45.723.174/0001-10',
    });
    prepararRequisicao({ cookies: cookiesB });
    const estadoB = await cadastroCentral.salvarEmpresa(
      {},
      formulario({
        ...EMPRESA,
        razaoSocial: 'Beta Leilões Ltda',
        cidade: 'Londrina',
        _csrf: cookiesB['flex_csrf_central'] as string,
      }),
    );
    assert.equal(estadoB.salvo, true);

    const db = banco();
    const alfa = db.one<{ cidade: string }>('SELECT cidade FROM leads WHERE cnpj = ?', [
      '11222333000181',
    ]);
    const beta = db.one<{ cidade: string }>('SELECT cidade FROM leads WHERE cnpj = ?', [
      '45723174000110',
    ]);
    assert.equal(alfa?.cidade, 'Curitiba', 'o cadastro da empresa A foi alterado por B');
    assert.equal(beta?.cidade, 'Londrina');

    // E cada evento de auditoria ficou no tenant de quem o gerou.
    const orgs = db.query<{ organization_id: string }>(
      "SELECT DISTINCT organization_id FROM audit_log WHERE acao = 'cadastro.empresa.salvo'",
    );
    assert.equal(orgs.length, 2, 'as duas gravações caíram no mesmo tenant');
  });

  test('o rascunho da empresa B não encosta no da empresa A', async () => {
    const cookiesA = await abrirCadastro();
    prepararRequisicao({ cookies: cookiesA });
    await cadastroCentral.salvarEmpresa(
      {},
      formulario({
        ...EMPRESA,
        cidade: 'Curitiba',
        intencao: 'rascunho',
        _csrf: cookiesA['flex_csrf_central'] as string,
      }),
    );
    const orgA = banco().one<{ id: string }>('SELECT id FROM organizations')?.id;

    const cookiesB = await abrirCadastro({
      nome: 'Bia Souza',
      email: 'bia@betaleiloes.test',
      razaoSocial: 'Beta Leilões Ltda',
      cnpj: '45.723.174/0001-10',
    });
    prepararRequisicao({ cookies: cookiesB });
    await cadastroCentral.salvarEmpresa(
      {},
      formulario({
        ...EMPRESA,
        cidade: 'Londrina',
        intencao: 'rascunho',
        _csrf: cookiesB['flex_csrf_central'] as string,
      }),
    );

    const db = banco();
    const deA = db.one<{ dados: string }>(
      'SELECT dados FROM cadastro_rascunhos WHERE organization_id = ?',
      [orgA as string],
    );
    assert.equal(JSON.parse(deA?.dados ?? '{}').empresa?.cidade, 'Curitiba');
    assert.equal(
      db.one<{ t: number }>('SELECT COUNT(*) AS t FROM cadastro_rascunhos')?.t,
      2,
      'cada empresa precisa do próprio rascunho',
    );

    // E o descarte de B também não atravessa.
    prepararRequisicao({ cookies: cookiesB });
    await cadastroCentral.salvarEmpresa(
      {},
      formulario({ intencao: 'descartar', _csrf: cookiesB['flex_csrf_central'] as string }),
    );
    const aindaDeA = db.one<{ dados: string }>(
      'SELECT dados FROM cadastro_rascunhos WHERE organization_id = ?',
      [orgA as string],
    );
    assert.equal(JSON.parse(aindaDeA?.dados ?? '{}').empresa?.cidade, 'Curitiba');
  });

  test('id de organização pedido por cookie ou cabeçalho é ignorado', async () => {
    const cookiesA = await abrirCadastro();
    const orgA = banco().one<{ id: string }>('SELECT id FROM organizations')?.id;

    prepararRequisicao({
      cookies: { ...cookiesA, organization_id: 'org_outra' },
    });
    const estadoFinal = await cadastroCentral.salvarEmpresa(
      {},
      formulario({
        ...EMPRESA,
        organizationId: 'org_outra',
        organization_id: 'org_outra',
        leadId: 'led_outro',
        _csrf: cookiesA['flex_csrf_central'] as string,
      }),
    );

    assert.equal(estadoFinal.salvo, true);
    const lead = banco().one<{ organization_id: string }>('SELECT organization_id FROM leads');
    assert.equal(lead?.organization_id, orgA);
  });
});
