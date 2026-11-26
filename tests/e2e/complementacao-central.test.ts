/**
 * Ponta a ponta da resposta a um pedido de complementação (tarefa 2.15, seções
 * 4.6 e 8).
 *
 * Por que existe, se `tests/cadastro/complementacao.test.ts` já cobre abertura,
 * resposta, encerramento e isolamento: ali o serviço é chamado direto, com
 * contexto montado à mão. Aqui o que se exercita é a **costura** — o par
 * cookie/campo de CSRF numa Server Action de verdade, a sessão lida dos
 * cookies, o id do pedido vindo do corpo da requisição e a recusa que volta
 * para a tela. É nesse tipo de emenda que defeito real passa por centenas de
 * testes verdes.
 *
 * O caso que mais importa aqui: o id do pedido chega **pelo corpo**, e o corpo
 * é do cliente. Uma empresa mandando o id de pendência de outra tem de receber
 * a mesma resposta de id inexistente, sem revelar que o registro existe e sem
 * tocar nele.
 *
 * O que é real: a ação de `app/central/cadastro/acoes.ts`, o CSRF, a sessão, o
 * domínio, a auditoria e o banco. Simulados, só `next/headers`,
 * `next/navigation` e a porta de e-mail.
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
const PASTA = mkdtempSync(join(tmpdir(), 'flex-e2e-compl-'));
process.env.DATABASE_FILE_TEST = join(PASTA, 'e2e-compl.sqlite');

import '../ajuda/next-falso.ts';
import { cookieGravado, prepararRequisicao } from '../ajuda/contexto-next.ts';

const { banco, fecharBanco } = await import('../../lib/db/driver.ts');
const { aplicarMigracoes } = await import('../../lib/db/migrador.ts');
const { definirEscritor } = await import('../../lib/log.ts');
const { NOME_COOKIE } = await import('../../lib/auth/cookie.ts');
const { criarSessao } = await import('../../lib/auth/sessao.ts');
const { contextoDaSessao } = await import('../../lib/tenant/contexto.ts');
const { criarContaRepresentante } = await import('../../lib/cadastro/conta-representante.ts');
const { documentoLegal } = await import('../../lib/dominio/legal.ts');
const { rotacionarCsrfParaSessao } = await import('../../lib/auth/servidor.ts');
const { criarPortaEmailDev, definirPortaEmail } = await import(
  '../../lib/integracoes/email/index.ts'
);
const {
  ACAO_COMPLEMENTACAO,
  complementacoesDaCentral,
  solicitarComplementacao,
} = await import('../../lib/cadastro/complementacao.ts');
const { CAMPO_MENSAGEM, CAMPO_PENDENCIA } = await import(
  '../../lib/cadastro/fluxo-complementacao.ts'
);
const acoes = await import('../../app/central/cadastro/acoes.ts');

definirEscritor(() => {});

const T0 = new Date('2026-11-25T12:00:00.000Z');
const COFRE_CENTRAL = 'flex_csrf_central';
const ORIGEM_PAINEL = { area: 'PAINEL' as const, ip: '203.0.113.9', userAgent: 'Mozilla/5.0' };

type Conta = {
  cookies: Record<string, string>;
  userId: string;
  orgId: string;
  leadId: string;
  email: string;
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
  definirPortaEmail(criarPortaEmailDev());
});

after(() => {
  fecharBanco();
  rmSync(PASTA, { recursive: true, force: true });
});

// ---------------------------------------------------------------------------
// Apoio
// ---------------------------------------------------------------------------

/** Conta de cliente com o cadastro já em análise, como depois do envio. */
function abrirConta(sufixo: string, cnpj: string): Conta {
  const db = banco();
  const endereco = `ana@${sufixo}leiloes.test`;
  const criacao = criarContaRepresentante(
    db,
    {
      nome: 'Ana Pereira',
      email: endereco,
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

  db.run("UPDATE leads SET status = 'EM_ANALISE', protocolo = ?, enviado_em = ? WHERE id = ?", [
    `FX-2026-${sufixo.slice(0, 2).toUpperCase()}23KQ`,
    T0.toISOString(),
    criacao.leadId,
  ]);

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
    email: endereco,
  };
}

function contextoDaConta(conta: Conta) {
  const db = banco();
  const sessao = db.one<{ id: string }>(
    'SELECT * FROM sessions WHERE user_id = ? ORDER BY criado_em DESC LIMIT 1',
    [conta.userId],
  );
  assert.ok(sessao);
  return contextoDaSessao(db, sessao as never);
}

/** Contexto de um usuário da Flex com `lead.editar`, para abrir o pedido. */
function contextoComercial() {
  const db = banco();
  const agora = T0.toISOString();
  db.run(
    `INSERT INTO users (id, escopo, nome, email, senha_hash, criado_em, atualizado_em)
     VALUES ('usr_com', 'FLEX', 'Caio Comercial', 'caio@flex.test', 'h', ?, ?)`,
    [agora, agora],
  );
  db.run(
    `INSERT INTO memberships (id, user_id, organization_id, role_id, principal, criado_em, atualizado_em)
     VALUES ('mem_com', 'usr_com', NULL, 'rol_comercial', 1, ?, ?)`,
    [agora, agora],
  );
  const { sessao } = criarSessao(db, {
    userId: 'usr_com',
    escopo: 'FLEX',
    organizationId: null,
  });
  return contextoDaSessao(db, sessao);
}

async function abrirPedido(conta: Conta, descricao?: string): Promise<string> {
  const ctxFlex = contextoComercial();
  const r = await solicitarComplementacao(
    banco(),
    ctxFlex,
    {
      leadId: conta.leadId,
      organizacao: conta.orgId,
      tipo: 'DOCUMENTO',
      referencia: 'CONTRATO_SOCIAL',
      descricao:
        descricao ??
        'O contrato social enviado está sem a última alteração. Anexe a versão consolidada.',
    },
    {
      ator: { tipo: 'USUARIO', userId: ctxFlex.userId, email: 'caio@flex.test' },
      origem: ORIGEM_PAINEL,
      agora: T0,
    },
  );
  assert.equal(r.ok, true);
  if (!r.ok) throw new Error('cenário inválido');
  return r.pendenciaId;
}

/** Coloca a conta "no navegador" para a próxima ação. */
function comoConta(conta: Conta, extra: { ip?: string } = {}): void {
  prepararRequisicao({ cookies: conta.cookies, ip: extra.ip ?? '203.0.113.7' });
}

function formulario(opcoes: { csrf?: string; pendencia?: string; mensagem?: string }): FormData {
  const dados = new FormData();
  if (opcoes.csrf) dados.set('_csrf', opcoes.csrf);
  if (opcoes.pendencia !== undefined) dados.set(CAMPO_PENDENCIA, opcoes.pendencia);
  if (opcoes.mensagem !== undefined) dados.set(CAMPO_MENSAGEM, opcoes.mensagem);
  return dados;
}

async function responder(
  conta: Conta,
  opcoes: { pendencia?: string; mensagem?: string; csrf?: string | null } = {},
): Promise<Record<string, unknown>> {
  comoConta(conta);
  const csrf = opcoes.csrf === null ? undefined : (opcoes.csrf ?? conta.cookies[COFRE_CENTRAL]);
  return (await acoes.responderPedido(
    {},
    formulario({
      ...(csrf ? { csrf } : {}),
      pendencia: opcoes.pendencia ?? '',
      ...(opcoes.mensagem === undefined ? {} : { mensagem: opcoes.mensagem }),
    }),
  )) as Record<string, unknown>;
}

function statusDaPendencia(id: string): string | undefined {
  return banco().one<{ status: string }>('SELECT status FROM lead_pendencias WHERE id = ?', [id])
    ?.status;
}

// ---------------------------------------------------------------------------
// 1. Proteção da mutação
// ---------------------------------------------------------------------------

describe('proteção da ação de resposta', () => {
  test('sem o campo de CSRF, a resposta não é registrada', async () => {
    const conta = abrirConta('alfa', '11.222.333/0001-81');
    const pedido = await abrirPedido(conta);

    const resposta = await responder(conta, { pendencia: pedido, csrf: null });
    assert.match(String(resposta.erro), /\S/);
    assert.equal(resposta.respondido, undefined);
    assert.equal(statusDaPendencia(pedido), 'ABERTA');
  });

  test('com o CSRF de outra sessão, a resposta não é registrada', async () => {
    const conta = abrirConta('alfa', '11.222.333/0001-81');
    const outra = abrirConta('beta', '45.997.418/0001-53');
    const pedido = await abrirPedido(conta);

    const resposta = await responder(conta, {
      pendencia: pedido,
      csrf: outra.cookies[COFRE_CENTRAL],
    });
    assert.equal(resposta.respondido, undefined);
    assert.equal(statusDaPendencia(pedido), 'ABERTA');
  });

  test('sem sessão, a resposta não é registrada', async () => {
    const conta = abrirConta('alfa', '11.222.333/0001-81');
    const pedido = await abrirPedido(conta);

    prepararRequisicao({ cookies: { [COFRE_CENTRAL]: conta.cookies[COFRE_CENTRAL] as string } });
    const resposta = (await acoes.responderPedido(
      {},
      formulario({ csrf: conta.cookies[COFRE_CENTRAL] as string, pendencia: pedido }),
    )) as Record<string, unknown>;

    assert.match(String(resposta.erro), /sessão/i);
    assert.equal(statusDaPendencia(pedido), 'ABERTA');
  });

  test('sem id de pedido no corpo, a ação recusa e explica', async () => {
    const conta = abrirConta('alfa', '11.222.333/0001-81');
    await abrirPedido(conta);

    const resposta = await responder(conta, { pendencia: '' });
    assert.match(String(resposta.erro), /qual pedido/i);
  });
});

// ---------------------------------------------------------------------------
// 2. Caminho que funciona
// ---------------------------------------------------------------------------

describe('resposta pela tela', () => {
  test('registra a resposta, devolve o id do pedido e grava a trilha', async () => {
    const conta = abrirConta('alfa', '11.222.333/0001-81');
    const pedido = await abrirPedido(conta);

    const resposta = await responder(conta, {
      pendencia: pedido,
      mensagem: 'Anexei o contrato consolidado de 2026.',
    });

    assert.equal(resposta.respondido, true);
    // O id volta para a tela saber de qual linha da lista é esta resposta.
    assert.equal(resposta.pendenciaId, pedido);
    assert.equal(statusDaPendencia(pedido), 'RESPONDIDA');

    const evento = banco().one<{ ator_user_id: string; origem_area: string; detalhe: string }>(
      'SELECT * FROM audit_log WHERE acao = ? LIMIT 1',
      [ACAO_COMPLEMENTACAO.respondida],
    );
    assert.equal(evento?.ator_user_id, conta.userId);
    assert.equal(evento?.origem_area, 'CENTRAL');
    assert.match(evento?.detalhe ?? '', /contrato consolidado de 2026/);
  });

  test('a lista da Central reflete a resposta na requisição seguinte', async () => {
    const conta = abrirConta('alfa', '11.222.333/0001-81');
    const pedido = await abrirPedido(conta);

    const antes = complementacoesDaCentral(banco(), contextoDaConta(conta));
    assert.equal(antes[0]?.aguardaVoce, true);

    await responder(conta, { pendencia: pedido });

    const depois = complementacoesDaCentral(banco(), contextoDaConta(conta));
    assert.equal(depois[0]?.aguardaVoce, false);
    assert.equal(depois[0]?.rotuloStatus, 'Em conferência');
  });

  test('responder duas vezes não registra a segunda', async () => {
    const conta = abrirConta('alfa', '11.222.333/0001-81');
    const pedido = await abrirPedido(conta);

    assert.equal((await responder(conta, { pendencia: pedido })).respondido, true);
    const segunda = await responder(conta, { pendencia: pedido });
    // Já está em conferência: a segunda resposta não tem o que mudar, e a tela
    // recebe o motivo em vez de um sucesso falso.
    assert.equal(segunda.respondido, undefined);
    assert.match(String(segunda.erro), /\S/);
  });

  test('mensagem acima do limite é recusada e o pedido fica aberto', async () => {
    const conta = abrirConta('alfa', '11.222.333/0001-81');
    const pedido = await abrirPedido(conta);

    const resposta = await responder(conta, { pendencia: pedido, mensagem: 'x'.repeat(2001) });
    assert.equal(resposta.respondido, undefined);
    assert.match(String(resposta.erro), /Resuma/);
    assert.equal(statusDaPendencia(pedido), 'ABERTA');
  });
});

// ---------------------------------------------------------------------------
// 3. Isolamento entre empresas na superfície nova
// ---------------------------------------------------------------------------

describe('isolamento entre empresas pela ação', () => {
  test('mandar o id da pendência da outra empresa não a toca', async () => {
    const alfa = abrirConta('alfa', '11.222.333/0001-81');
    const beta = abrirConta('beta', '45.997.418/0001-53');
    const daBeta = await abrirPedido(beta);

    // Sessão da Alfa, CSRF da Alfa, id da Beta: tudo o que um atacante com
    // conta na plataforma consegue montar.
    const resposta = await responder(alfa, { pendencia: daBeta, mensagem: 'respondendo pela outra' });

    assert.equal(resposta.respondido, undefined);
    assert.match(String(resposta.erro), /\S/);
    assert.equal(statusDaPendencia(daBeta), 'ABERTA');

    // E a trilha da Beta não ganhou evento de resposta.
    const eventos = banco().query<{ um: number }>(
      'SELECT 1 AS um FROM audit_log WHERE acao = ? AND organization_id = ?',
      [ACAO_COMPLEMENTACAO.respondida, beta.orgId],
    );
    assert.equal(eventos.length, 0);
  });

  test('a lista de uma empresa nunca traz pedido da outra', async () => {
    const alfa = abrirConta('alfa', '11.222.333/0001-81');
    const beta = abrirConta('beta', '45.997.418/0001-53');
    await abrirPedido(beta, 'Pedido que só a Beta deve ver, com texto próprio.');

    const daAlfa = complementacoesDaCentral(banco(), contextoDaConta(alfa));
    assert.deepEqual(daAlfa, []);

    const daBeta = complementacoesDaCentral(banco(), contextoDaConta(beta));
    assert.equal(daBeta.length, 1);
    assert.match(daBeta[0]?.descricao ?? '', /só a Beta deve ver/);
  });
});
