/**
 * Ponta a ponta do questionário na Central (tarefa 2.20, seções 4.5 e 8).
 *
 * Por que existe, se `tests/cadastro/questionario.test.ts` já cobre validação e
 * gravação: ali o serviço é chamado direto, com contexto montado à mão. Aqui o
 * que se exercita é a **costura** — o par cookie/campo de CSRF numa Server
 * Action de verdade, a tradução do `FormData` em respostas, o bloco que vem do
 * formulário e o destino que só volta quando a gravação passa. Foi nesse tipo
 * de emenda que dois defeitos reais passaram por centenas de testes verdes na
 * fase 1.
 *
 * O que é real: a ação de `app/central/cadastro/questionario/acoes.ts`, o CSRF,
 * os limites, a sessão, a auditoria e o banco. Simulados, só `next/headers` e
 * `next/navigation`.
 */
import { test, describe, before, beforeEach, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

// O banco precisa ser escolhido antes de qualquer import que leia a
// configuração. `NODE_ENV=test` junto: fora de `test`, `config.arquivoBanco`
// devolve o banco de **desenvolvimento**.
Object.assign(process.env, { NODE_ENV: 'test' });
const PASTA = mkdtempSync(join(tmpdir(), 'flex-e2e-qst-'));
process.env.DATABASE_FILE_TEST = join(PASTA, 'e2e-questionario.sqlite');

import '../ajuda/next-falso.ts';
import { cookieGravado, prepararRequisicao } from '../ajuda/contexto-next.ts';

const { banco, fecharBanco } = await import('../../lib/db/driver.ts');
const { aplicarMigracoes } = await import('../../lib/db/migrador.ts');
const { definirEscritor } = await import('../../lib/log.ts');
const { NOME_COOKIE } = await import('../../lib/auth/cookie.ts');
const { criarSessao } = await import('../../lib/auth/sessao.ts');
const { criarContaRepresentante } = await import('../../lib/cadastro/conta-representante.ts');
const { documentoLegal } = await import('../../lib/dominio/legal.ts');
const { rotacionarCsrfParaSessao } = await import('../../lib/auth/servidor.ts');
const { campoDaPergunta } = await import('../../lib/cadastro/fluxo-questionario.ts');
const acoes = await import('../../app/central/cadastro/questionario/acoes.ts');

definirEscritor(() => {});

const T0 = new Date('2026-11-25T12:00:00.000Z');
const COFRE_CENTRAL = 'flex_csrf_central';

type Conta = { cookies: Record<string, string>; userId: string; orgId: string; leadId: string };

type LinhaDoBanco = {
  pergunta: string;
  nao_sei: number;
  valor_numero: number | null;
  valor_faixa: string | null;
  valor_booleano: number | null;
  valor_opcoes: string | null;
  valor_texto: string | null;
};

before(() => {
  aplicarMigracoes(banco(), 'migrations');
});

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
});

after(() => {
  fecharBanco();
  rmSync(PASTA, { recursive: true, force: true });
});

// ---------------------------------------------------------------------------
// Apoio
// ---------------------------------------------------------------------------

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

  // A sessão nasce **agora**, não em T0: a ação lê a sessão com a hora real do
  // processo, e uma sessão datada no passado cairia na janela de inatividade.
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

/** Coloca a conta "no navegador" para a próxima ação. */
function comoConta(conta: Conta, extra: { ip?: string } = {}): void {
  prepararRequisicao({ cookies: conta.cookies, ip: extra.ip ?? '203.0.113.7' });
}

type Campos = Record<string, string | string[]>;

/** O formulário como a tela o monta: um bloco, um destino e os campos dele. */
function formulario(opcoes: {
  bloco: string;
  csrf?: string;
  destino?: string;
  campos?: Campos;
}): FormData {
  const dados = new FormData();
  dados.set('bloco', opcoes.bloco);
  if (opcoes.csrf) dados.set('_csrf', opcoes.csrf);
  if (opcoes.destino) dados.set('destino', opcoes.destino);
  for (const [nome, valor] of Object.entries(opcoes.campos ?? {})) {
    if (Array.isArray(valor)) for (const item of valor) dados.append(nome, item);
    else dados.set(nome, valor);
  }
  return dados;
}

function salvar(conta: Conta, opcoes: { bloco: string; destino?: string; campos?: Campos }) {
  comoConta(conta);
  return acoes.salvarBlocoDoQuestionario(
    {},
    formulario({ ...opcoes, csrf: conta.cookies[COFRE_CENTRAL] }),
  );
}

/**
 * As respostas lidas direto do banco, e não pelo repositório: aqui o teste é a
 * testemunha de fora, e ler pelo mesmo módulo que gravou esconderia um filtro
 * de organização errado.
 */
function respostasDaConta(conta: Conta): Record<string, LinhaDoBanco> {
  const linhas = banco().query<LinhaDoBanco>(
    'SELECT * FROM lead_respostas_questionario WHERE lead_id = ?',
    [conta.leadId],
  );
  const mapa: Record<string, LinhaDoBanco> = {};
  for (const linha of linhas) mapa[linha.pergunta] = linha;
  return mapa;
}

function contarRespostas(orgId: string): number {
  return (
    banco().one<{ t: number }>(
      'SELECT COUNT(*) AS t FROM lead_respostas_questionario r JOIN leads l ON l.id = r.lead_id WHERE l.organization_id = ?',
      [orgId],
    )?.t ?? 0
  );
}

// ---------------------------------------------------------------------------
// 1. Proteção da mutação
// ---------------------------------------------------------------------------

describe('proteção da ação do questionário', () => {
  test('sem o campo de CSRF, nada é gravado', async () => {
    const conta = abrirConta('alfa', '11.222.333/0001-81');
    comoConta(conta);

    const estado = await acoes.salvarBlocoDoQuestionario(
      {},
      formulario({ bloco: 'equipe', campos: { [campoDaPergunta('numero', 'funcionarios')]: '40' } }),
    );

    assert.equal(estado.salvo, undefined);
    assert.ok(estado.erro, 'a recusa precisa chegar à tela');
    assert.equal(contarRespostas(conta.orgId), 0);
  });

  test('bloco fora da lista fechada não grava nem ecoa o valor recebido', async () => {
    const conta = abrirConta('alfa', '11.222.333/0001-81');
    const estado = await salvar(conta, {
      bloco: '<script>alert(1)</script>',
      campos: { [campoDaPergunta('numero', 'funcionarios')]: '40' },
    });

    assert.equal(estado.salvo, undefined);
    assert.ok(estado.erro);
    assert.equal(estado.erro?.includes('script'), false);
    assert.equal(contarRespostas(conta.orgId), 0);
  });

  test('campo de pergunta de outro bloco é ignorado', async () => {
    const conta = abrirConta('alfa', '11.222.333/0001-81');
    const estado = await salvar(conta, {
      bloco: 'audiencia',
      campos: {
        [campoDaPergunta('opcao', 'acessos_mensais')]: 'DE_10_A_50_MIL',
        // `modelo_operacao` é do bloco "sistemas": a pessoa não o viu nesta tela.
        [campoDaPergunta('opcao', 'modelo_operacao')]: 'JUDICIAL',
      },
    });

    assert.equal(estado.salvo, true);
    const respostas = respostasDaConta(conta);
    assert.ok(respostas.acessos_mensais, 'a pergunta do bloco tinha de ser gravada');
    assert.equal(respostas.modelo_operacao, undefined, 'pergunta de outro bloco foi gravada');
  });
});

// ---------------------------------------------------------------------------
// 2. Gravação por bloco e avanço
// ---------------------------------------------------------------------------

describe('gravação de um bloco', () => {
  test('grava o que veio, conta o que mudou e devolve o destino', async () => {
    const conta = abrirConta('alfa', '11.222.333/0001-81');
    const estado = await salvar(conta, {
      bloco: 'equipe',
      destino: 'audiencia',
      campos: {
        [campoDaPergunta('numero', 'funcionarios')]: '1.200',
        [campoDaPergunta('numero', 'usuarios_sistema')]: '48',
        [campoDaPergunta('opcao', 'usuarios_simultaneos')]: 'DE_11_A_50',
        [campoDaPergunta('naoSei', 'unidades')]: '1',
      },
    });

    assert.equal(estado.salvo, true);
    assert.equal(estado.alteradas, 4);
    assert.equal(estado.destino, 'audiencia');
    assert.equal(estado.completo, false);

    const respostas = respostasDaConta(conta);
    assert.equal(respostas.funcionarios?.valor_numero, 1200);
    assert.equal(respostas.usuarios_simultaneos?.valor_faixa, 'DE_11_A_50');
    assert.equal(respostas.unidades?.nao_sei, 1);
  });

  test('bloco inteiro em branco não apaga o que já estava respondido', async () => {
    const conta = abrirConta('alfa', '11.222.333/0001-81');
    await salvar(conta, {
      bloco: 'equipe',
      campos: { [campoDaPergunta('numero', 'funcionarios')]: '40' },
    });

    const estado = await salvar(conta, { bloco: 'equipe', destino: 'audiencia' });

    assert.equal(estado.salvo, true);
    assert.equal(estado.alteradas, 0);
    assert.equal(respostasDaConta(conta).funcionarios?.valor_numero, 40);
  });

  test('resposta recusada volta por campo, sem destino e sem gravar nada', async () => {
    const conta = abrirConta('alfa', '11.222.333/0001-81');
    const estado = await salvar(conta, {
      bloco: 'equipe',
      destino: 'audiencia',
      campos: {
        [campoDaPergunta('numero', 'funcionarios')]: 'quarenta',
        [campoDaPergunta('numero', 'usuarios_sistema')]: '48',
      },
    });

    assert.equal(estado.salvo, undefined);
    assert.equal(estado.destino, undefined, 'tela não pode avançar por cima de uma correção');
    assert.ok(estado.campos?.funcionarios);
    // Nem a resposta válida do mesmo bloco entra: a gravação é uma transação.
    assert.equal(contarRespostas(conta.orgId), 0);
  });

  test('"não sei informar" junto com um valor é recusado como escolha dupla', async () => {
    const conta = abrirConta('alfa', '11.222.333/0001-81');
    const estado = await salvar(conta, {
      bloco: 'equipe',
      campos: {
        [campoDaPergunta('naoSei', 'funcionarios')]: '1',
        [campoDaPergunta('numero', 'funcionarios')]: '40',
      },
    });

    assert.ok(estado.campos?.funcionarios);
    assert.equal(contarRespostas(conta.orgId), 0);
  });

  test('seleção múltipla, sim/não e complemento em texto atravessam a ação', async () => {
    const conta = abrirConta('alfa', '11.222.333/0001-81');
    const estado = await salvar(conta, {
      bloco: 'sistemas',
      campos: {
        [campoDaPergunta('opcoes', 'integracoes')]: ['ERP', 'WHATSAPP'],
        [campoDaPergunta('simNao', 'migracao_dados')]: 'SIM',
        [campoDaPergunta('texto', 'migracao_dados')]: 'Planilhas de 2019 em diante, cerca de 4 GB.',
        [campoDaPergunta('opcao', 'modelo_operacao')]: 'AMBOS',
        [campoDaPergunta('texto', 'necessidades_especiais')]: 'Pico de acesso em janeiro.',
      },
    });

    assert.equal(estado.salvo, true);
    const respostas = respostasDaConta(conta);
    assert.equal(respostas.integracoes?.valor_opcoes, JSON.stringify(['ERP', 'WHATSAPP']));
    assert.equal(respostas.migracao_dados?.valor_booleano, 1);
    assert.ok(respostas.migracao_dados?.valor_texto?.startsWith('Planilhas'));
    assert.equal(respostas.necessidades_especiais?.valor_texto, 'Pico de acesso em janeiro.');
  });

  test('"nenhuma integração" junto com outra é recusado', async () => {
    const conta = abrirConta('alfa', '11.222.333/0001-81');
    const estado = await salvar(conta, {
      bloco: 'sistemas',
      campos: { [campoDaPergunta('opcoes', 'integracoes')]: ['NENHUMA', 'ERP'] },
    });

    assert.ok(estado.campos?.integracoes);
    assert.equal(contarRespostas(conta.orgId), 0);
  });

  test('os quatro blocos somados fecham o questionário', async () => {
    const conta = abrirConta('alfa', '11.222.333/0001-81');
    await salvar(conta, {
      bloco: 'equipe',
      campos: {
        [campoDaPergunta('numero', 'funcionarios')]: '40',
        [campoDaPergunta('numero', 'usuarios_sistema')]: '12',
        [campoDaPergunta('naoSei', 'usuarios_simultaneos')]: '1',
      },
    });
    await salvar(conta, {
      bloco: 'audiencia',
      campos: {
        [campoDaPergunta('opcao', 'acessos_mensais')]: 'DE_10_A_50_MIL',
        [campoDaPergunta('naoSei', 'picos_simultaneos')]: '1',
      },
    });
    await salvar(conta, {
      bloco: 'operacao',
      campos: {
        [campoDaPergunta('numero', 'processos_mes')]: '12',
        [campoDaPergunta('opcao', 'lotes_mes')]: 'DE_101_A_500',
        [campoDaPergunta('opcao', 'volume_arquivos')]: 'DE_10_A_100_GB',
      },
    });
    const ultimo = await salvar(conta, {
      bloco: 'sistemas',
      campos: {
        [campoDaPergunta('opcoes', 'integracoes')]: ['NENHUMA'],
        [campoDaPergunta('simNao', 'migracao_dados')]: 'NAO',
        [campoDaPergunta('opcao', 'modelo_operacao')]: 'JUDICIAL',
      },
    });

    assert.equal(ultimo.salvo, true);
    assert.equal(ultimo.completo, true, 'com as 11 obrigatórias respondidas, está completo');
    assert.equal(ultimo.destino, undefined, 'o último bloco não tem para onde avançar');
  });
});

// ---------------------------------------------------------------------------
// 3. Isolamento entre empresas
// ---------------------------------------------------------------------------

describe('isolamento entre empresas na ação do questionário', () => {
  test('a resposta vai para o cadastro da sessão, e nenhuma outra empresa é tocada', async () => {
    const alfa = abrirConta('alfa', '11.222.333/0001-81');
    const beta = abrirConta('beta', '45.997.418/0001-53');

    await salvar(beta, {
      bloco: 'equipe',
      campos: { [campoDaPergunta('numero', 'funcionarios')]: '900' },
    });

    assert.equal(contarRespostas(beta.orgId), 1);
    assert.equal(contarRespostas(alfa.orgId), 0);

    // O formulário não tem onde dizer "o lead é outro" — e, mesmo mandando o id
    // da outra empresa em campos inventados, a gravação é da sessão.
    await salvar(alfa, {
      bloco: 'equipe',
      campos: {
        [campoDaPergunta('numero', 'funcionarios')]: '5',
        leadId: beta.leadId,
        lead_id: beta.leadId,
        organizationId: beta.orgId,
      },
    });

    assert.equal(respostasDaConta(alfa).funcionarios?.valor_numero, 5);
    assert.equal(respostasDaConta(beta).funcionarios?.valor_numero, 900);
  });
});

// ---------------------------------------------------------------------------
// 4. Cadastro já enviado
// ---------------------------------------------------------------------------

describe('cadastro já enviado', () => {
  test('a ação recusa e manda a tela para a leitura', async () => {
    const conta = abrirConta('alfa', '11.222.333/0001-81');
    await salvar(conta, {
      bloco: 'equipe',
      campos: { [campoDaPergunta('numero', 'funcionarios')]: '40' },
    });

    // Envio simulado no banco pelo caminho que o CHECK da migração exige:
    // status fora de rascunho só existe com data de envio e protocolo.
    banco().run('UPDATE leads SET status = ?, enviado_em = ?, protocolo = ? WHERE id = ?', [
      'ENVIADO',
      T0.toISOString(),
      'FX-2026-000123',
      conta.leadId,
    ]);

    const estado = await salvar(conta, {
      bloco: 'equipe',
      campos: { [campoDaPergunta('numero', 'funcionarios')]: '99' },
    });

    assert.equal(estado.salvo, undefined);
    assert.equal(estado.bloqueado, true);
    assert.ok(estado.erro?.includes('análise'));
    assert.equal(respostasDaConta(conta).funcionarios?.valor_numero, 40);
  });
});
