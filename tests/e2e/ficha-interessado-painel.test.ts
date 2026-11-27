/**
 * Ponta a ponta dos três controles da ficha do interessado (tarefa 3.3b,
 * seções 6.2 e 8).
 *
 * Por que existe, se `tests/crm/gestao-lead.test.ts` já cobre classificação,
 * atribuição, origem, trilha e isolamento: ali as funções são chamadas direto,
 * com contexto montado à mão. Aqui o que se exercita é a **costura** — o par
 * cookie/campo de CSRF numa Server Action de verdade, a sessão lida dos
 * cookies, o id do lead vindo do corpo e a recusa que volta para a tela. É
 * nesse tipo de emenda que defeito real passa por centenas de testes verdes.
 *
 * O caso que mais importa aqui: **a organização não vem do formulário.** O
 * corpo é do navegador, e um campo escondido de organização seria a primeira
 * coisa que alguém trocaria. O teste planta esse campo e cobra que ele não
 * mude nada.
 *
 * O que é real: as ações de `app/admin/interessados/acoes.ts`, o CSRF, a
 * sessão, as regras, a auditoria e o banco. Simulados, só `next/headers` e
 * `next/navigation`.
 */
import { test, describe, before, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

// O banco precisa ser escolhido antes de qualquer import que leia a
// configuração. `NODE_ENV=test` junto: fora de `test`, `config.arquivoBanco`
// devolve o banco de **desenvolvimento**.
Object.assign(process.env, { NODE_ENV: 'test' });
const PASTA = mkdtempSync(join(tmpdir(), 'flex-e2e-ficha-'));
process.env.DATABASE_FILE_TEST = join(PASTA, 'e2e-ficha.sqlite');

import '../ajuda/next-falso.ts';
import { cookieGravado, prepararRequisicao } from '../ajuda/contexto-next.ts';

const { banco } = await import('../../lib/db/driver.ts');
const { aplicarMigracoes } = await import('../../lib/db/migrador.ts');
const { definirEscritor } = await import('../../lib/log.ts');
const { NOME_COOKIE } = await import('../../lib/auth/cookie.ts');
const { criarSessao } = await import('../../lib/auth/sessao.ts');
const { rotacionarCsrfParaSessao } = await import('../../lib/auth/servidor.ts');
const { CAMPO } = await import('../../lib/crm/estados.ts');
const { contextoDaSessao } = await import('../../lib/tenant/contexto.ts');
const { atribuicaoAberta, origemDoLead } = await import('../../lib/crm/gestao-lead.ts');
const acoes = await import('../../app/admin/interessados/acoes.ts');

definirEscritor(() => {});

const COFRE = 'flex_csrf_painel';
const AGORA = new Date('2026-11-26T10:00:00.000Z').toISOString();

type Operador = { cookies: Record<string, string>; userId: string; sessaoId: string };

/**
 * Contexto de leitura de um operador, para chamar as leituras como a página faz.
 *
 * `atribuicaoAberta` e `origemDoLead` passaram a exigir sessão e organização na
 * tarefa 3.16: as duas liam tabela multiempresa sem filtro de empresa.
 */
function contexto(op: Operador) {
  const sessao = banco().one<Record<string, unknown>>('SELECT * FROM sessions WHERE id = ?', [
    op.sessaoId,
  ]);
  assert.ok(sessao, 'a sessão do operador desapareceu');
  return contextoDaSessao(banco(), sessao as never);
}

before(() => {
  aplicarMigracoes(banco(), 'migrations');
});

beforeEach(() => {
  const db = banco();
  // Ordem importa: filha antes de mãe, por causa das chaves estrangeiras.
  for (const tabela of [
    'audit_log',
    'lead_origens',
    'lead_atribuicoes',
    'lead_interacoes',
    'lead_pendencias',
    'leads',
    'sessions',
    'memberships',
    'users',
    'organizations',
  ]) {
    db.run(`DELETE FROM ${tabela}`);
  }
});

/**
 * CNPJ distinto por empresa do cenário.
 *
 * `organizations.cnpj` é único, e derivar o número do comprimento do sufixo
 * fazia "alfa" e "beta" colidirem — o teste falhava por causa da massa, não da
 * regra.
 */
let sequencia = 0;
function cnpjDeTeste(): string {
  sequencia += 1;
  return String(11222333000180 + sequencia);
}

/** Uma empresa com cadastro enviado, pronta para a ficha abrir. */
function empresaComLead(sufixo: string): { orgId: string; leadId: string } {
  const db = banco();
  const orgId = `org_${sufixo}`;
  const leadId = `lead_${sufixo}`;
  const cnpj = cnpjDeTeste();
  db.run(
    `INSERT INTO organizations (id, razao_social, cnpj, criado_em, atualizado_em)
     VALUES (?, ?, ?, ?, ?)`,
    [orgId, `${sufixo} Leilões Ltda`, cnpj, AGORA, AGORA],
  );
  db.run(
    `INSERT INTO leads
       (id, organization_id, protocolo, status, status_em, enviado_em,
        razao_social, cnpj, criado_em, atualizado_em)
     VALUES (?, ?, ?, 'EM_ANALISE', ?, ?, ?, ?, ?, ?)`,
    [
      leadId,
      orgId,
      `FX-${sufixo.toUpperCase()}`,
      AGORA,
      AGORA,
      `${sufixo} Leilões Ltda`,
      cnpj,
      AGORA,
      AGORA,
    ],
  );
  return { orgId, leadId };
}

/** Operador do Painel com sessão e cofre de CSRF emitidos. */
function operador(sufixo: string, papel = 'rol_comercial'): Operador {
  const db = banco();
  const userId = `usr_${sufixo}`;
  db.run(
    `INSERT INTO users (id, escopo, nome, email, senha_hash, criado_em, atualizado_em)
     VALUES (?, 'FLEX', ?, ?, 'h', ?, ?)`,
    [userId, `Operador ${sufixo}`, `${sufixo}@flex.test`, AGORA, AGORA],
  );
  db.run(
    `INSERT INTO memberships (id, user_id, organization_id, role_id, principal, criado_em, atualizado_em)
     VALUES (?, ?, NULL, ?, 1, ?, ?)`,
    [`mem_${sufixo}`, userId, papel, AGORA, AGORA],
  );

  // A sessão nasce **agora**, não numa data fixa: a ação lê a sessão com a hora
  // real do processo, e uma sessão datada no passado cairia na janela de
  // inatividade.
  const { token, sessao } = criarSessao(db, { userId, escopo: 'FLEX', organizationId: null });

  prepararRequisicao({ cookies: { [NOME_COOKIE.FLEX]: token } });
  rotacionarCsrfParaSessao('PAINEL', sessao.id);
  const cofre = cookieGravado(COFRE);
  assert.ok(cofre?.value, 'o cofre de CSRF da sessão não foi emitido');

  return {
    cookies: { [NOME_COOKIE.FLEX]: token, [COFRE]: cofre.value },
    userId,
    sessaoId: sessao.id,
  };
}

function comoOperador(op: Operador): void {
  prepararRequisicao({ cookies: op.cookies, ip: '203.0.113.7' });
}

function formulario(campos: Record<string, string>): FormData {
  const dados = new FormData();
  for (const [nome, valor] of Object.entries(campos)) dados.set(nome, valor);
  return dados;
}

type Estado = Record<string, unknown>;

/** Um dos três controles, com CSRF do próprio operador, salvo quando dito. */
async function acionar(
  acao: (anterior: Estado, dados: FormData) => Promise<unknown>,
  op: Operador,
  campos: Record<string, string>,
  opcoes: { csrf?: string | null } = {},
): Promise<Estado> {
  comoOperador(op);
  const csrf = opcoes.csrf === null ? undefined : (opcoes.csrf ?? op.cookies[COFRE]);
  return (await acao({}, formulario({ ...(csrf ? { _csrf: csrf } : {}), ...campos }))) as Estado;
}

function classificacaoNoBanco(leadId: string): string | null | undefined {
  return banco().one<{ classificacao: string | null }>(
    'SELECT classificacao FROM leads WHERE id = ?',
    [leadId],
  )?.classificacao;
}

function trilha(acao: string) {
  return banco().query<{
    acao: string;
    entidade_id: string;
    organization_id: string | null;
    ator_user_id: string | null;
    campo: string | null;
    valor_anterior: string | null;
    valor_novo: string | null;
  }>('SELECT * FROM audit_log WHERE acao = ? ORDER BY ocorrido_em ASC, id ASC', [acao]);
}

// ---------------------------------------------------------------------------
// 1. Proteção da mutação
// ---------------------------------------------------------------------------

describe('proteção das ações da ficha', () => {
  test('sem o campo de CSRF, nada é gravado', async () => {
    const { leadId } = empresaComLead('alfa');
    const op = operador('ana');

    const estado = await acionar(
      acoes.classificarInteressado,
      op,
      { [CAMPO.lead]: leadId, [CAMPO.classificacao]: 'QUENTE' },
      { csrf: null },
    );

    assert.match(String(estado.erro), /\S/);
    assert.equal(estado.salvo, undefined);
    assert.equal(classificacaoNoBanco(leadId), null);
  });

  test('com o CSRF de outra sessão, nada é gravado', async () => {
    const { leadId } = empresaComLead('alfa');
    const op = operador('ana');
    const outro = operador('bento');

    const estado = await acionar(
      acoes.classificarInteressado,
      op,
      { [CAMPO.lead]: leadId, [CAMPO.classificacao]: 'QUENTE' },
      { csrf: outro.cookies[COFRE] },
    );

    assert.equal(estado.salvo, undefined);
    assert.equal(classificacaoNoBanco(leadId), null);
  });

  test('sem sessão do Painel, a ação recusa e fala de sessão', async () => {
    const { leadId } = empresaComLead('alfa');
    const op = operador('ana');

    // Só o cofre de CSRF, sem o cookie de sessão: é o que sobra quando a
    // sessão expira com a aba aberta.
    prepararRequisicao({ cookies: { [COFRE]: op.cookies[COFRE] as string } });
    const estado = (await acoes.classificarInteressado(
      {},
      formulario({
        _csrf: op.cookies[COFRE] as string,
        [CAMPO.lead]: leadId,
        [CAMPO.classificacao]: 'QUENTE',
      }),
    )) as Estado;

    assert.match(String(estado.erro), /sess[ãa]o/i);
    assert.equal(classificacaoNoBanco(leadId), null);
  });

  test('papel sem permissão de CRM recusa com mensagem, e não grava', async () => {
    const { leadId } = empresaComLead('alfa');
    // Suporte não tem `lead.ler` nem `lead.editar` (seção 6.6).
    const suporte = operador('sueli', 'rol_suporte');

    const estado = await acionar(acoes.classificarInteressado, suporte, {
      [CAMPO.lead]: leadId,
      [CAMPO.classificacao]: 'QUENTE',
    });

    assert.match(String(estado.erro), /permiss[ãa]o/i);
    assert.equal(classificacaoNoBanco(leadId), null);
  });

  test('lead inexistente recebe a mesma resposta de lead fora do alcance', async () => {
    empresaComLead('alfa');
    const op = operador('ana');

    const estado = await acionar(acoes.classificarInteressado, op, {
      [CAMPO.lead]: 'lead_que_nao_existe',
      [CAMPO.classificacao]: 'QUENTE',
    });

    assert.match(String(estado.erro), /n[ãa]o est[áa] mais no seu alcance/i);
  });
});

// ---------------------------------------------------------------------------
// 2. A organização sai do lead, nunca do formulário
// ---------------------------------------------------------------------------

describe('a organização não vem do corpo da requisição', () => {
  test('campo de organização plantado no formulário não muda nada', async () => {
    const alfa = empresaComLead('alfa');
    const beta = empresaComLead('beta');
    const op = operador('ana');

    const estado = await acionar(acoes.classificarInteressado, op, {
      [CAMPO.lead]: alfa.leadId,
      [CAMPO.classificacao]: 'QUENTE',
      // Nomes plausíveis para um campo escondido de organização. Nenhum é
      // lido: se um dia passarem a ser, este teste cai.
      organizacao: beta.orgId,
      organizationId: beta.orgId,
      organization_id: beta.orgId,
    });

    assert.equal(estado.salvo, true);
    // O lead de Alfa mudou, e a trilha aponta para a organização de Alfa.
    assert.equal(classificacaoNoBanco(alfa.leadId), 'QUENTE');
    assert.equal(classificacaoNoBanco(beta.leadId), null);

    const eventos = trilha('lead.classificacao.alterada');
    assert.equal(eventos.length, 1);
    assert.equal(eventos[0]?.organization_id, alfa.orgId);
    assert.equal(eventos[0]?.entidade_id, alfa.leadId);
  });
});

// ---------------------------------------------------------------------------
// 3. Classificação
// ---------------------------------------------------------------------------

describe('classificar pela ficha', () => {
  test('grava, deixa trilha com valor anterior e valor novo, e reler devolve o novo', async () => {
    const { leadId, orgId } = empresaComLead('alfa');
    const op = operador('ana');

    assert.equal(
      (
        await acionar(acoes.classificarInteressado, op, {
          [CAMPO.lead]: leadId,
          [CAMPO.classificacao]: 'MORNO',
        })
      ).salvo,
      true,
    );
    assert.equal(classificacaoNoBanco(leadId), 'MORNO');

    assert.equal(
      (
        await acionar(acoes.classificarInteressado, op, {
          [CAMPO.lead]: leadId,
          [CAMPO.classificacao]: 'QUENTE',
        })
      ).salvo,
      true,
    );

    const eventos = trilha('lead.classificacao.alterada');
    assert.deepEqual(
      eventos.map((e) => [e.valor_anterior, e.valor_novo]),
      [
        [null, 'MORNO'],
        ['MORNO', 'QUENTE'],
      ],
    );
    assert.equal(eventos[0]?.ator_user_id, op.userId);
    assert.equal(eventos[0]?.organization_id, orgId);
  });

  test('campo vazio desclassifica, porque "ainda não sei" é resposta', async () => {
    const { leadId } = empresaComLead('alfa');
    const op = operador('ana');

    await acionar(acoes.classificarInteressado, op, {
      [CAMPO.lead]: leadId,
      [CAMPO.classificacao]: 'FRIO',
    });
    const estado = await acionar(acoes.classificarInteressado, op, {
      [CAMPO.lead]: leadId,
      [CAMPO.classificacao]: '',
    });

    assert.equal(estado.salvo, true);
    assert.equal(classificacaoNoBanco(leadId), null);
  });

  test('reenviar o mesmo valor diz que nada mudou e não suja a trilha', async () => {
    const { leadId } = empresaComLead('alfa');
    const op = operador('ana');

    await acionar(acoes.classificarInteressado, op, {
      [CAMPO.lead]: leadId,
      [CAMPO.classificacao]: 'QUENTE',
    });
    const estado = await acionar(acoes.classificarInteressado, op, {
      [CAMPO.lead]: leadId,
      [CAMPO.classificacao]: 'QUENTE',
    });

    assert.equal(estado.semMudanca, true);
    assert.equal(estado.salvo, undefined);
    assert.equal(trilha('lead.classificacao.alterada').length, 1);
  });

  test('valor fora do catálogo volta como erro do campo, não como erro geral', async () => {
    const { leadId } = empresaComLead('alfa');
    const op = operador('ana');

    const estado = await acionar(acoes.classificarInteressado, op, {
      [CAMPO.lead]: leadId,
      [CAMPO.classificacao]: 'FERVENDO',
    });

    assert.equal(estado.erro, undefined);
    assert.match(
      String((estado.campos as Record<string, string> | undefined)?.[CAMPO.classificacao]),
      /lista/i,
    );
    assert.equal(classificacaoNoBanco(leadId), null);
  });
});

// ---------------------------------------------------------------------------
// 4. Responsável
// ---------------------------------------------------------------------------

describe('atribuir pela ficha', () => {
  test('atribui, e liberar devolve o cadastro para a fila', async () => {
    const { leadId, orgId } = empresaComLead('alfa');
    const op = operador('ana');
    const rita = operador('rita');
    // `operador` deixou a requisição montada como Rita; volta a ser Ana.
    comoOperador(op);

    const atribuido = await acionar(acoes.atribuirInteressado, op, {
      [CAMPO.lead]: leadId,
      [CAMPO.responsavel]: rita.userId,
      [CAMPO.motivo]: 'Carteira do Paraná.',
    });
    assert.equal(atribuido.salvo, true);
    assert.equal(atribuicaoAberta(banco(), contexto(op), leadId, orgId)?.responsavel_user_id, rita.userId);

    const liberado = await acionar(acoes.atribuirInteressado, op, {
      [CAMPO.lead]: leadId,
      [CAMPO.responsavel]: '',
    });
    assert.equal(liberado.salvo, true);
    assert.equal(atribuicaoAberta(banco(), contexto(op), leadId, orgId), null);

    assert.deepEqual(
      trilha('lead.responsavel.atribuido').map((e) => e.valor_novo),
      [rita.userId],
    );
    assert.deepEqual(
      trilha('lead.responsavel.liberado').map((e) => [e.valor_anterior, e.valor_novo]),
      [[rita.userId, null]],
    );
  });

  test('pendurar o cadastro num usuário de cliente é recusado no campo', async () => {
    const alfa = empresaComLead('alfa');
    const db = banco();
    db.run(
      `INSERT INTO users (id, escopo, nome, email, senha_hash, criado_em, atualizado_em)
       VALUES ('usr_cliente', 'CLIENTE', 'Cliente Alfa', 'cli@alfa.test', 'h', ?, ?)`,
      [AGORA, AGORA],
    );
    db.run(
      `INSERT INTO memberships (id, user_id, organization_id, role_id, principal, criado_em, atualizado_em)
       VALUES ('mem_cliente', 'usr_cliente', ?, 'rol_cli_admin', 1, ?, ?)`,
      [alfa.orgId, AGORA, AGORA],
    );
    const op = operador('ana');

    const estado = await acionar(acoes.atribuirInteressado, op, {
      [CAMPO.lead]: alfa.leadId,
      [CAMPO.responsavel]: 'usr_cliente',
    });

    assert.match(
      String((estado.campos as Record<string, string> | undefined)?.[CAMPO.responsavel]),
      /permiss[ãa]o/i,
    );
    assert.equal(atribuicaoAberta(banco(), contexto(op), alfa.leadId, alfa.orgId), null);
  });

  test('papel com lead.editar e sem lead.atribuir não atribui', async () => {
    const { leadId, orgId } = empresaComLead('alfa');
    const db = banco();
    // Papel novo com `lead.ler` e `lead.editar`, sem `lead.atribuir`: é a
    // combinação que a seção 6.6 permite e que a tela precisa tratar.
    db.run(
      `INSERT INTO roles (id, chave, nome, escopo, descricao)
       VALUES ('rol_pre', 'PRE_VENDAS', 'Pré-vendas', 'FLEX', 'Trabalha a fila sem dono.')`,
    );
    db.run(
      `INSERT INTO role_permissions (role_id, permission_id)
       VALUES ('rol_pre', 'per_lead_ler'), ('rol_pre', 'per_lead_editar')`,
    );
    const pre = operador('pedro', 'rol_pre');

    const estado = await acionar(acoes.atribuirInteressado, pre, {
      [CAMPO.lead]: leadId,
      [CAMPO.responsavel]: pre.userId,
    });

    assert.match(String(estado.erro), /atribuir/i);
    assert.equal(atribuicaoAberta(banco(), contexto(pre), leadId, orgId), null);

    // E o mesmo papel continua podendo classificar: a recusa é da ação certa.
    const classificou = await acionar(acoes.classificarInteressado, pre, {
      [CAMPO.lead]: leadId,
      [CAMPO.classificacao]: 'FRIO',
    });
    assert.equal(classificou.salvo, true);
  });

  test('motivo longo demais volta no campo e não grava', async () => {
    const { leadId, orgId } = empresaComLead('alfa');
    const op = operador('ana');
    const rita = operador('rita');
    comoOperador(op);

    const estado = await acionar(acoes.atribuirInteressado, op, {
      [CAMPO.lead]: leadId,
      [CAMPO.responsavel]: rita.userId,
      [CAMPO.motivo]: 'x'.repeat(501),
    });

    assert.match(
      String((estado.campos as Record<string, string> | undefined)?.[CAMPO.motivo]),
      /500/,
    );
    assert.equal(atribuicaoAberta(banco(), contexto(op), leadId, orgId), null);
  });
});

// ---------------------------------------------------------------------------
// 5. Origem e campanha
// ---------------------------------------------------------------------------

describe('registrar origem pela ficha', () => {
  test('grava canal, campanha e UTM, e reenviar igual não suja a trilha', async () => {
    const { leadId, orgId } = empresaComLead('alfa');
    const op = operador('ana');

    const campos = {
      [CAMPO.lead]: leadId,
      [CAMPO.canal]: 'ANUNCIO',
      [CAMPO.campanha]: 'Leilão Judicial — abril',
      [CAMPO.indicadoPor]: '',
      [CAMPO.observacao]: 'Chegou por anúncio de busca paga.',
      [CAMPO.utmSource]: 'google',
      [CAMPO.utmMedium]: 'cpc',
    };

    assert.equal((await acionar(acoes.registrarOrigemDoInteressado, op, campos)).salvo, true);

    const origem = origemDoLead(banco(), contexto(op), leadId, orgId);
    assert.equal(origem?.canal, 'ANUNCIO');
    assert.equal(origem?.campanha, 'Leilão Judicial — abril');
    assert.equal(origem?.utm_source, 'google');
    assert.equal(origem?.indicado_por, null);

    // Uma linha de trilha por campo mudado (seção 8 pede valor anterior e
    // valor novo, e isso só existe por campo): canal, campanha, observação e
    // os dois UTM. Os campos deixados em branco não geram linha.
    assert.equal(trilha('lead.origem.registrada').length, 5);

    const repetido = await acionar(acoes.registrarOrigemDoInteressado, op, campos);
    assert.equal(repetido.semMudanca, true);
    assert.equal(trilha('lead.origem.registrada').length, 5);
  });

  test('canal fora do catálogo volta no campo do canal', async () => {
    const { leadId, orgId } = empresaComLead('alfa');
    const op = operador('ana');

    const estado = await acionar(acoes.registrarOrigemDoInteressado, op, {
      [CAMPO.lead]: leadId,
      [CAMPO.canal]: 'TELEPATIA',
    });

    assert.match(
      String((estado.campos as Record<string, string> | undefined)?.[CAMPO.canal]),
      /lista/i,
    );
    assert.equal(origemDoLead(banco(), contexto(op), leadId, orgId), null);
  });

  test('texto longo em "indicado por" volta no campo do formulário, não no da coluna', async () => {
    const { leadId, orgId } = empresaComLead('alfa');
    const op = operador('ana');

    const estado = await acionar(acoes.registrarOrigemDoInteressado, op, {
      [CAMPO.lead]: leadId,
      [CAMPO.canal]: 'INDICACAO',
      [CAMPO.indicadoPor]: 'z'.repeat(161),
    });

    const campos = estado.campos as Record<string, string> | undefined;
    // `indicadoPor` é o nome do campo na tela; `indicado_por` é o da coluna. A
    // mensagem tem de cair no primeiro, senão nenhum campo da tela a mostra.
    assert.ok(campos?.[CAMPO.indicadoPor], 'a mensagem não caiu no campo da tela');
    assert.equal(campos?.indicado_por, undefined);
    assert.equal(origemDoLead(banco(), contexto(op), leadId, orgId), null);
  });
});
