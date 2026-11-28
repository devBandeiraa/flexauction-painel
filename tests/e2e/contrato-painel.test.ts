/**
 * Ponta a ponta da tela do contrato (tarefa 3.14c; seções 6.4, 5.4, 6.6 e 8).
 *
 * `tests/contratos/conversao.test.ts` e `tests/contratos/formalizacao.test.ts`
 * já cobrem a regra, com 51 testes: a herança das dez colunas, a proposta
 * aceita exigida, um contrato por proposta, o congelamento com documento e
 * `sha256`, o aceitante com poder, a vigência calculada do prazo e as três
 * ausências inegociáveis. O que se exercita aqui é a **costura da tela** — o
 * par cookie/campo de CSRF numa Server Action de verdade, a sessão lida dos
 * cookies, a permissão certa cobrada com a frase certa, e a tradução do
 * resultado em estado de tela.
 *
 * Os casos que valem mais:
 *
 *  - **nenhum campo de condição atravessa a borda** (seção 6.4): mandar prazo,
 *    escopo ou vencimento no formulário da conversão não muda nada — as dez
 *    colunas continuam iguais às da versão de proposta aceita;
 *  - **nenhum formulário carrega organização** (D-100): a empresa sai da
 *    proposta e do contrato, no servidor. Trocar o id no navegador não alcança
 *    a empresa de outro, e o teste de isolamento prova isso com o id na mão;
 *  - **a segunda conversão devolve o caminho** em vez de criar o gêmeo;
 *  - **as quatro permissões** são cobradas com quatro frases diferentes
 *    (D-209);
 *  - **a sessão da Central não chega a nenhuma das três**;
 *  - **o aceite não libera acesso**: o contrato vai a `ATIVO` e nada em
 *    `organizations` ou `leads` se move.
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
const PASTA = mkdtempSync(join(tmpdir(), 'flex-e2e-contrato-'));
process.env.DATABASE_FILE_TEST = join(PASTA, 'e2e-contrato.sqlite');
// O envio congela a versão e grava o documento do contrato: a raiz do
// armazenamento também vai para a pasta temporária, nunca para a de
// desenvolvimento.
process.env.ARMAZENAMENTO_LOCAL_RAIZ = join(PASTA, 'arquivos');

import '../ajuda/next-falso.ts';
import { cookieGravado, prepararRequisicao } from '../ajuda/contexto-next.ts';

const { banco } = await import('../../lib/db/driver.ts');
const { aplicarMigracoes } = await import('../../lib/db/migrador.ts');
const { definirEscritor } = await import('../../lib/log.ts');
const { NOME_COOKIE } = await import('../../lib/auth/cookie.ts');
const { criarSessao } = await import('../../lib/auth/sessao.ts');
const { rotacionarCsrfParaSessao } = await import('../../lib/auth/servidor.ts');
const { contextoDaSessao } = await import('../../lib/tenant/contexto.ts');
const { CAMPO_CICLO, CAMPO_CONDICOES, CAMPO_ITEM, CAMPO_NOVA_PROPOSTA, CAMPO_PROPOSTA } =
  await import('../../lib/propostas/estados-proposta.ts');
const { CAMPO_ACEITE, CAMPO_CONTRATO, CAMPO_CONVERSAO } = await import(
  '../../lib/contratos/estados-contrato.ts'
);
const {
  MENSAGEM_CONTRATO_FORA_DE_ALCANCE,
  MENSAGEM_CONTRATO_SEM_IDENTIFICACAO,
  MENSAGEM_PROPOSTA_FORA_DE_ALCANCE_NA_CONVERSAO,
  MENSAGEM_SEM_EDICAO_DE_CONTRATO,
  MENSAGEM_SEM_LEITURA_DE_CONTRATO,
  MENSAGEM_SEM_PRECO_NO_CONTRATO,
  MENSAGEM_SEM_LEITURA_DE_PROPOSTA_NO_CONTRATO,
  mensagemRecusaConversao,
  mensagemRecusaFormalizacao,
} = await import('../../lib/contratos/fluxo-contrato.ts');
const { visaoDoContrato, aceitantesPossiveis } = await import(
  '../../lib/contratos/visao-contrato.ts'
);
const { contratoDaProposta, converterPropostaEmContrato, COLUNAS_HERDADAS } = await import(
  '../../lib/contratos/conversao.ts'
);
const { enviarContrato, registrarAceitePeloPainel } = await import(
  '../../lib/contratos/formalizacao.ts'
);
const { MENSAGEM_SESSAO_PAINEL } = await import('../../lib/painel/porteiro.ts');
const { eventosDaEntidade } = await import('../ajuda/auditoria-bruta.ts');
const acoesLead = await import('../../app/admin/interessados/acoes.ts');
const acoesProposta = await import('../../app/admin/propostas/acoes.ts');
const acoesContrato = await import('../../app/admin/contratos/acoes.ts');

definirEscritor(() => {});

const COFRE = 'flex_csrf_painel';
const AGORA = '2026-11-26T10:00:00.000Z';

type Operador = { cookies: Record<string, string>; userId: string; sessaoId: string };
type Estado = {
  salvo?: boolean;
  erro?: string;
  campos?: Record<string, string>;
  observacao?: string;
  propostaId?: string;
  contratoId?: string;
};

before(() => {
  aplicarMigracoes(banco(), 'migrations');
});

beforeEach(() => {
  const db = banco();
  // **A organização sai primeiro, e o resto vem pela cascata.** Apagar
  // `contratos` direto esbarra em `trg_contratos_nao_apaga_delete`, que protege
  // o instrumento apresentado (D-230) — e é certo que esbarre: limpeza de teste
  // não deve ter um caminho que a operação não tem. A cascata de
  // `organizations` leva lead, proposta, contrato, versão e aceite juntos, e
  // **não** dispara gatilho, porque `recursive_triggers` vem desligado no
  // SQLite. `users` sai depois dela, para que nenhum `ON DELETE SET NULL`
  // alcance uma versão já congelada.
  for (const tabela of ['audit_log', 'organizations', 'sessions', 'memberships', 'users']) {
    db.run(`DELETE FROM ${tabela}`);
  }
  // Os papéis voltam ao que a migração semeou: um teste revoga uma permissão
  // de cada vez para alcançar frases de recusa que nenhum papel semeado produz.
  db.run(`INSERT OR IGNORE INTO role_permissions (role_id, permission_id)
          VALUES ('rol_comercial', 'per_proposta_ler'),
                 ('rol_comercial', 'per_proposta_editar'),
                 ('rol_comercial', 'per_preco_ler')`);
});

let sequencia = 0;

function operador(sufixo: string, papel = 'rol_admin_master'): Operador {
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

/** Sessão da Central, para provar que ela não alcança o Painel. */
function cliente(organizacao: string): Operador {
  const db = banco();
  const userId = 'usr_da_empresa_sessao';
  db.run(
    `INSERT INTO users (id, escopo, nome, email, senha_hash, criado_em, atualizado_em)
     VALUES (?, 'CLIENTE', 'Pessoa da empresa', 'sessao@empresa.test', 'h', ?, ?)`,
    [userId, AGORA, AGORA],
  );
  db.run(
    `INSERT INTO memberships (id, user_id, organization_id, role_id, principal, criado_em, atualizado_em)
     VALUES ('mem_da_empresa_sessao', ?, ?, 'rol_cli_admin', 1, ?, ?)`,
    [userId, organizacao, AGORA, AGORA],
  );
  const { token, sessao } = criarSessao(db, {
    userId,
    escopo: 'CLIENTE',
    organizationId: organizacao,
  });
  prepararRequisicao({ cookies: { [NOME_COOKIE.CLIENTE]: token } });
  rotacionarCsrfParaSessao('CENTRAL', sessao.id);
  const cofre = cookieGravado('flex_csrf_central');
  assert.ok(cofre?.value, 'o cofre de CSRF da Central não foi emitido');
  return {
    cookies: { [NOME_COOKIE.CLIENTE]: token, [COFRE]: cofre.value },
    userId,
    sessaoId: sessao.id,
  };
}

/** O representante legal da empresa, que é quem pode aceitar contrato. */
function representante(organizacao: string, sufixo: string): string {
  const db = banco();
  const userId = `usr_legal_${sufixo}`;
  db.run(
    `INSERT INTO users (id, escopo, nome, email, senha_hash, criado_em, atualizado_em)
     VALUES (?, 'CLIENTE', ?, ?, 'h', ?, ?)`,
    [userId, `Ana Pereira ${sufixo}`, `legal${sufixo}@empresa.test`, AGORA, AGORA],
  );
  db.run(
    `INSERT INTO memberships (id, user_id, organization_id, role_id, principal, criado_em, atualizado_em)
     VALUES (?, ?, ?, 'rol_cli_legal', 1, ?, ?)`,
    [`mem_legal_${sufixo}`, userId, organizacao, AGORA, AGORA],
  );
  return userId;
}

/** Pessoa da empresa **sem** o poder de aceitar: só consulta. */
function consultor(organizacao: string, sufixo: string): string {
  const db = banco();
  const userId = `usr_consulta_${sufixo}`;
  db.run(
    `INSERT INTO users (id, escopo, nome, email, senha_hash, criado_em, atualizado_em)
     VALUES (?, 'CLIENTE', ?, ?, 'h', ?, ?)`,
    [userId, `Bruno Lima ${sufixo}`, `consulta${sufixo}@empresa.test`, AGORA, AGORA],
  );
  db.run(
    `INSERT INTO memberships (id, user_id, organization_id, role_id, principal, criado_em, atualizado_em)
     VALUES (?, ?, ?, 'rol_cli_consulta', 1, ?, ?)`,
    [`mem_consulta_${sufixo}`, userId, organizacao, AGORA, AGORA],
  );
  return userId;
}

type Cadastro = { organizacao: string; leadId: string };

/** Empresa com cadastro em negociação, que é onde a proposta nasce. */
function cadastro(): Cadastro {
  const db = banco();
  sequencia += 1;
  const organizacao = `org_${sequencia}`;
  const leadId = `led_${sequencia}`;
  const cnpj = `4444444400019${sequencia}`;

  db.run(
    `INSERT INTO organizations (id, razao_social, cnpj, status, status_em, criado_em, atualizado_em)
     VALUES (?, ?, ?, 'PROSPECT', ?, ?, ?)`,
    [organizacao, `Delta Leilões ${sequencia} Ltda`, cnpj, AGORA, AGORA, AGORA],
  );
  db.run(
    `INSERT INTO leads (id, organization_id, status, status_em, protocolo, enviado_em,
                        razao_social, nome_fantasia, cnpj, cep, logradouro, numero, bairro,
                        cidade, uf, email_geral, telefone_geral,
                        representante_nome, representante_cargo, criado_em, atualizado_em)
     VALUES (?, ?, 'NEGOCIACAO', ?, ?, ?, ?, 'Delta', ?, '80010000', 'Rua das Flores', '120',
             'Centro', 'Curitiba', 'PR', 'contato@delta.test', '4133221100',
             'Ana Pereira', 'Sócia', ?, ?)`,
    [
      leadId,
      organizacao,
      AGORA,
      `FX-2026-${String(3000 + sequencia)}`,
      AGORA,
      `Delta Leilões ${sequencia} Ltda`,
      cnpj,
      AGORA,
      AGORA,
    ],
  );
  return { organizacao, leadId };
}

/**
 * Contagem de **todas** as tabelas, para provar o que um ato não escreveu.
 *
 * A conferência por nome de tabela proibida pula tudo enquanto `product_access`
 * e as tabelas de cobrança não existem (fases 4 e 5) — foi assim que um teste
 * da 3.14b passou sem asserção nenhuma. Comparar a contagem inteira antes e
 * depois faz o teste falhar no dia em que a escrita aparecer onde não devia
 * (achado 4 da revisão da 3.14c; mesmo padrão de `formalizacao.test.ts`).
 */
function contagens(): Record<string, number> {
  const db = banco();
  return Object.fromEntries(
    db
      .query<{ name: string }>(
        "SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%'",
      )
      .map((t) => [t.name, db.one<{ n: number }>(`SELECT COUNT(*) AS n FROM "${t.name}"`)?.n ?? 0]),
  );
}

/**
 * As tabelas que ganharam ou perderam linha entre as duas medições.
 *
 * `rate_limit_eventos` fica de fora: toda requisição que passa pelo porteiro
 * grava uma linha ali, e ela diria "mexeu" em qualquer ato — é ruído da
 * travessia, não escrita do ato. Nenhuma outra tabela é excluída, porque a
 * graça da conferência é justamente ela não ter exceções cômodas.
 */
function mexidas(antes: Record<string, number>, depois: Record<string, number>): string[] {
  return Object.keys(depois)
    .filter((t) => t !== 'rate_limit_eventos' && (antes[t] ?? 0) !== depois[t])
    .sort();
}

function formulario(campos: Record<string, string>): FormData {
  const dados = new FormData();
  for (const [nome, valor] of Object.entries(campos)) dados.set(nome, valor);
  return dados;
}

/** Invoca uma ação da tela da proposta, com o id da proposta no formulário. */
async function agirNaProposta(
  qual: 'condicoes' | 'item' | 'enviar' | 'decidir',
  { op, propostaId, campos = {} }: { op: Operador; propostaId: string; campos?: Record<string, string> },
): Promise<Estado> {
  prepararRequisicao({ cookies: op.cookies, ip: '203.0.113.9' });
  const dados = formulario({
    _csrf: op.cookies[COFRE]!,
    [CAMPO_PROPOSTA.proposta]: propostaId,
    ...campos,
  });
  const acao = {
    condicoes: acoesProposta.gravarCondicoesDaProposta,
    item: acoesProposta.gravarItemDaProposta,
    enviar: acoesProposta.enviarPropostaAEmpresa,
    decidir: acoesProposta.registrarRespostaDaProposta,
  }[qual];
  return (await acao({}, dados)) as Estado;
}

/** Converte: a única ação cujo alvo é a proposta, não o contrato. */
async function converter({
  op,
  propostaId,
  campos = {},
  csrf,
}: {
  op: Operador;
  propostaId: string;
  campos?: Record<string, string>;
  csrf?: string | null;
}): Promise<Estado> {
  prepararRequisicao({ cookies: op.cookies, ip: '203.0.113.9' });
  const token = csrf === null ? undefined : (csrf ?? op.cookies[COFRE]);
  return (await acoesProposta.converterPropostaAceitaEmContrato(
    {},
    formulario({
      ...(token ? { _csrf: token } : {}),
      [CAMPO_CONVERSAO.proposta]: propostaId,
      ...campos,
    }),
  )) as Estado;
}

/** Invoca uma das duas ações da tela do contrato. */
async function agirNoContrato(
  qual: 'enviar' | 'aceitar',
  {
    op,
    contratoId,
    campos = {},
    csrf,
  }: {
    op: Operador;
    contratoId: string;
    campos?: Record<string, string>;
    csrf?: string | null;
  },
): Promise<Estado> {
  prepararRequisicao({ cookies: op.cookies, ip: '203.0.113.9' });
  const token = csrf === null ? undefined : (csrf ?? op.cookies[COFRE]);
  const dados = formulario({
    ...(token ? { _csrf: token } : {}),
    [CAMPO_CONTRATO.contrato]: contratoId,
    ...campos,
  });
  const acao =
    qual === 'enviar' ? acoesContrato.enviarContratoAEmpresa : acoesContrato.registrarAceiteDoContrato;
  return (await acao({}, dados)) as Estado;
}

/** Contexto de leitura de um operador, para chamar a visão como a página faz. */
function contexto(op: Operador) {
  const sessao = banco().one<Record<string, unknown>>('SELECT * FROM sessions WHERE id = ?', [
    op.sessaoId,
  ]);
  assert.ok(sessao, 'a sessão do operador desapareceu');
  return contextoDaSessao(banco(), sessao as never);
}

const ITEM_MENSAL = {
  [CAMPO_ITEM.categoria]: 'MENSALIDADE',
  [CAMPO_ITEM.recorrencia]: 'MENSAL',
  [CAMPO_ITEM.descricao]: 'Plataforma de leilões, plano Delta',
  [CAMPO_ITEM.quantidade]: '1',
  [CAMPO_ITEM.valorUnitario]: '1.200,00',
};

const CONDICOES = {
  [CAMPO_CONDICOES.prazoMeses]: '24',
  [CAMPO_CONDICOES.fidelidadeMeses]: '12',
  [CAMPO_CONDICOES.periodicidade]: 'MENSAL',
  [CAMPO_CONDICOES.diaVencimento]: '10',
  [CAMPO_CONDICOES.condicoesPagamento]: 'Boleto, com nota no dia 1.',
  [CAMPO_CONDICOES.indiceReajuste]: 'IPCA',
  [CAMPO_CONDICOES.reajustePeriodicidadeMeses]: '12',
  [CAMPO_CONDICOES.escopo]: 'Plataforma, implantação e treinamento da equipe.',
  [CAMPO_CONDICOES.observacoes]: 'Migração do acervo em duas etapas.',
};

/**
 * Proposta aceita pelo caminho de verdade: criada, montada, apresentada e
 * respondida pelas Server Actions. É o ponto de partida de todo o resto.
 */
async function propostaAceita(sufixo: string) {
  const alvo = cadastro();
  const op = operador(`ctr_${sufixo}`);
  prepararRequisicao({ cookies: op.cookies, ip: '203.0.113.9' });
  const criada = (await acoesLead.criarPropostaDoInteressado(
    {},
    formulario({
      _csrf: op.cookies[COFRE]!,
      [CAMPO_NOVA_PROPOSTA.lead]: alvo.leadId,
      [CAMPO_NOVA_PROPOSTA.titulo]: 'Plano Delta 2026',
    }),
  )) as Estado;
  assert.equal(criada.salvo, true, `a massa não criou a proposta: ${String(criada.erro)}`);
  const propostaId = criada.propostaId!;

  const condicoes = await agirNaProposta('condicoes', { op, propostaId, campos: CONDICOES });
  assert.equal(condicoes.salvo, true, `condições: ${String(condicoes.erro)}`);
  const item = await agirNaProposta('item', { op, propostaId, campos: ITEM_MENSAL });
  assert.equal(item.salvo, true, `item: ${String(item.erro)}`);
  const enviada = await agirNaProposta('enviar', { op, propostaId });
  assert.equal(enviada.salvo, true, `envio: ${String(enviada.erro)}`);
  const aceita = await agirNaProposta('decidir', {
    op,
    propostaId,
    campos: { [CAMPO_CICLO.decisao]: 'ACEITA' },
  });
  assert.equal(aceita.salvo, true, `aceite: ${String(aceita.erro)}`);

  return { ...alvo, op, propostaId };
}

/** Proposta aceita já convertida: o ponto de partida das duas outras ações. */
async function contratoEmRascunho(sufixo: string) {
  const base = await propostaAceita(sufixo);
  const estado = await converter({ op: base.op, propostaId: base.propostaId });
  assert.equal(estado.salvo, true, `a massa não converteu: ${String(estado.erro)}`);
  assert.ok(estado.contratoId);
  return { ...base, contratoId: estado.contratoId! };
}

// ---------------------------------------------------------------------------
// Converter
// ---------------------------------------------------------------------------

describe('converter a proposta aceita em contrato, pela tela', () => {
  test('cria o contrato em rascunho e devolve o id para a tela abrir', async () => {
    const base = await propostaAceita('cria');

    const estado = await converter({ op: base.op, propostaId: base.propostaId });

    assert.equal(estado.salvo, true);
    assert.ok(estado.contratoId);
    const db = banco();
    const linha = db.one<{ codigo: string; status: string; proposta_id: string; org: string }>(
      'SELECT codigo, status, proposta_id, organization_id AS org FROM contratos WHERE id = ?',
      [estado.contratoId!],
    );
    assert.match(linha!.codigo, /^CTR-\d{4}-\d{4}$/);
    assert.equal(linha!.status, 'RASCUNHO');
    assert.equal(linha!.proposta_id, base.propostaId);
    // A organização veio da proposta, no servidor: o formulário nunca a mandou.
    assert.equal(linha!.org, base.organizacao);
    // E a frase do êxito diz o que não aconteceu.
    assert.match(String(estado.observacao), /rascunho/i);
    assert.match(String(estado.observacao), /nenhum acesso/i);
  });

  test('as dez condições vêm herdadas, e campo de condição no formulário não muda nada', async () => {
    const base = await propostaAceita('herda');

    // O formulário manda, de propósito, campos de condição que a tela não tem:
    // é a tentativa de redigitar pela borda. A regra não os lê, e é isso que
    // "sem redigitação" significa no código (seção 6.4).
    const estado = await converter({
      op: base.op,
      propostaId: base.propostaId,
      campos: {
        [CAMPO_CONDICOES.prazoMeses]: '6',
        [CAMPO_CONDICOES.escopo]: 'Escopo inventado pela borda',
        [CAMPO_CONDICOES.diaVencimento]: '28',
      },
    });
    assert.equal(estado.salvo, true);

    const db = banco();
    const colunas = COLUNAS_HERDADAS.join(', ');
    const contrato = db.one<Record<string, unknown>>(
      `SELECT ${colunas} FROM contrato_versoes WHERE contrato_id = ? AND atual = 1`,
      [estado.contratoId!],
    );
    const proposta = db.one<Record<string, unknown>>(
      `SELECT ${colunas} FROM proposta_versoes WHERE proposta_id = ? AND atual = 1`,
      [base.propostaId],
    );
    for (const coluna of COLUNAS_HERDADAS) {
      assert.deepEqual(
        contrato![coluna],
        proposta![coluna],
        `a coluna ${coluna} não foi herdada da versão de proposta aceita`,
      );
    }
    // E o que o formulário tentou escrever não entrou em nenhuma delas.
    assert.equal(contrato!.prazo_meses, 24);
    assert.equal(contrato!.pagamento_dia_vencimento, 10);
    assert.match(String(contrato!.escopo), /treinamento/);
  });

  test('proposta não aceita é recusada, e nada é criado', async () => {
    const alvo = cadastro();
    const op = operador('nao_aceita');
    prepararRequisicao({ cookies: op.cookies, ip: '203.0.113.9' });
    const criada = (await acoesLead.criarPropostaDoInteressado(
      {},
      formulario({
        _csrf: op.cookies[COFRE]!,
        [CAMPO_NOVA_PROPOSTA.lead]: alvo.leadId,
        [CAMPO_NOVA_PROPOSTA.titulo]: 'Plano Delta em rascunho',
      }),
    )) as Estado;
    assert.equal(criada.salvo, true);

    const estado = await converter({ op, propostaId: criada.propostaId! });

    assert.equal(estado.salvo, undefined);
    assert.equal(estado.erro, mensagemRecusaConversao('proposta_nao_aceita'));
    const n = banco().one<{ n: number }>('SELECT COUNT(*) AS n FROM contratos WHERE proposta_id = ?', [
      criada.propostaId!,
    ]);
    assert.equal(n!.n, 0);
  });

  test('a segunda conversão não cria o gêmeo e devolve o caminho até o que existe', async () => {
    const base = await contratoEmRascunho('gemeo');

    const estado = await converter({ op: base.op, propostaId: base.propostaId });

    assert.equal(estado.salvo, undefined);
    assert.equal(estado.erro, mensagemRecusaConversao('contrato_existente'));
    // O id do que ganhou a corrida vem na resposta: é com ele que a tela
    // oferece "abrir o contrato" em vez de deixar a pessoa procurar.
    assert.equal(estado.contratoId, base.contratoId);
    const n = banco().one<{ n: number }>('SELECT COUNT(*) AS n FROM contratos WHERE proposta_id = ?', [
      base.propostaId,
    ]);
    assert.equal(n!.n, 1);
  });

  test('converter não libera acesso, não move a empresa e não cria cobrança', async () => {
    const base = await propostaAceita('nao_libera');
    const db = banco();
    const antes = db.one<{ status: string }>('SELECT status FROM organizations WHERE id = ?', [
      base.organizacao,
    ]);
    const tabelasAntes = contagens();

    const estado = await converter({ op: base.op, propostaId: base.propostaId });
    assert.equal(estado.salvo, true);

    // Só o contrato, a versão 1 e a trilha ganham linha. Conferir por nome de
    // tabela proibida pularia tudo enquanto acesso e cobrança não existem
    // (fases 4 e 5); a contagem inteira falha no dia em que a escrita aparecer
    // onde não devia (achado 4 da revisão).
    assert.deepEqual(mexidas(tabelasAntes, contagens()), [
      'audit_log',
      'contrato_versoes',
      'contratos',
    ]);

    const depois = db.one<{ status: string }>('SELECT status FROM organizations WHERE id = ?', [
      base.organizacao,
    ]);
    assert.equal(depois!.status, antes!.status);
    const lead = db.one<{ status: string }>('SELECT status FROM leads WHERE id = ?', [base.leadId]);
    assert.equal(lead!.status, 'NEGOCIACAO');
    const transicoes = db.one<{ n: number }>(
      'SELECT COUNT(*) AS n FROM organization_status_transicoes WHERE organization_id = ?',
      [base.organizacao],
    );
    assert.equal(transicoes!.n, 0);
  });

  test('sem CSRF nada é convertido', async () => {
    const base = await propostaAceita('sem_csrf');

    const estado = await converter({ op: base.op, propostaId: base.propostaId, csrf: null });

    assert.equal(estado.salvo, undefined);
    assert.ok(estado.erro);
    const n = banco().one<{ n: number }>('SELECT COUNT(*) AS n FROM contratos');
    assert.equal(n!.n, 0);
  });

  test('proposta inventada responde "fora de alcance", sem contar o que existe', async () => {
    const op = operador('inventada');
    const estado = await converter({ op, propostaId: 'prp_que_nao_existe' });
    assert.equal(estado.erro, MENSAGEM_PROPOSTA_FORA_DE_ALCANCE_NA_CONVERSAO);
  });
});

// ---------------------------------------------------------------------------
// Apresentar o instrumento
// ---------------------------------------------------------------------------

describe('apresentar o contrato, pela tela', () => {
  test('congela a versão, guarda o documento e leva a aguardando aceite', async () => {
    const base = await contratoEmRascunho('apresenta');

    const estado = await agirNoContrato('enviar', { op: base.op, contratoId: base.contratoId });

    assert.equal(estado.salvo, true);
    const db = banco();
    const contrato = db.one<{ status: string }>('SELECT status FROM contratos WHERE id = ?', [
      base.contratoId,
    ]);
    assert.equal(contrato!.status, 'AGUARDANDO_ACEITE');
    const versao = db.one<{
      congelada_em: string | null;
      documento_sha256: string | null;
      enviada_por_nome: string | null;
    }>(
      `SELECT congelada_em, documento_sha256, enviada_por_nome
         FROM contrato_versoes WHERE contrato_id = ? AND atual = 1`,
      [base.contratoId],
    );
    assert.ok(versao!.congelada_em);
    assert.equal(versao!.documento_sha256?.length, 64);
    // A autoria vem da sessão, nunca do formulário.
    assert.match(String(versao!.enviada_por_nome), /Operador ctr_apresenta/);
    assert.match(String(estado.observacao), /aceite/i);
    assert.match(String(estado.observacao), /nenhum acesso/i);
  });

  test('apresentar duas vezes é recusado com a frase da tela velha', async () => {
    const base = await contratoEmRascunho('duas_vezes');
    assert.equal((await agirNoContrato('enviar', { op: base.op, contratoId: base.contratoId })).salvo, true);

    const estado = await agirNoContrato('enviar', { op: base.op, contratoId: base.contratoId });

    assert.equal(estado.salvo, undefined);
    assert.equal(estado.erro, mensagemRecusaFormalizacao('contrato_nao_rascunho'));
  });

  test('contrato sem identificação e contrato inventado têm frases próprias', async () => {
    const op = operador('sem_id');
    prepararRequisicao({ cookies: op.cookies, ip: '203.0.113.9' });
    const semId = (await acoesContrato.enviarContratoAEmpresa(
      {},
      formulario({ _csrf: op.cookies[COFRE]! }),
    )) as Estado;
    assert.equal(semId.erro, MENSAGEM_CONTRATO_SEM_IDENTIFICACAO);

    const inventado = await agirNoContrato('enviar', { op, contratoId: 'ctr_que_nao_existe' });
    assert.equal(inventado.erro, MENSAGEM_CONTRATO_FORA_DE_ALCANCE);
  });
});

// ---------------------------------------------------------------------------
// Registrar o aceite
// ---------------------------------------------------------------------------

/** Contrato apresentado e aguardando aceite, com o representante legal pronto. */
async function contratoApresentado(sufixo: string) {
  const base = await contratoEmRascunho(sufixo);
  const enviado = await agirNoContrato('enviar', { op: base.op, contratoId: base.contratoId });
  assert.equal(enviado.salvo, true, `a massa não apresentou: ${String(enviado.erro)}`);
  return { ...base, legal: representante(base.organizacao, sufixo) };
}

describe('registrar o aceite da empresa, pela tela', () => {
  test('grava a evidência de origem PAINEL e ativa o contrato com a vigência do prazo', async () => {
    const base = await contratoApresentado('aceite');

    const estado = await agirNoContrato('aceitar', {
      op: base.op,
      contratoId: base.contratoId,
      campos: {
        [CAMPO_ACEITE.aceitante]: base.legal,
        [CAMPO_ACEITE.declaracao]: 'Contrato assinado em papel, recebido digitalizado por e-mail.',
      },
    });

    assert.equal(estado.salvo, true);
    const db = banco();
    const contrato = db.one<{
      status: string;
      vigencia_inicio_em: string | null;
      vigencia_fim_em: string | null;
    }>(
      'SELECT status, vigencia_inicio_em, vigencia_fim_em FROM contratos WHERE id = ?',
      [base.contratoId],
    );
    assert.equal(contrato!.status, 'ATIVO');
    assert.ok(contrato!.vigencia_inicio_em);
    // 24 meses de prazo herdado: o fim é calculado, nunca digitado.
    assert.ok(contrato!.vigencia_fim_em);
    assert.ok(contrato!.vigencia_fim_em! > contrato!.vigencia_inicio_em!);

    const aceite = db.one<{
      origem: string;
      usuario_nome: string;
      registrado_por_nome: string | null;
      ip: string | null;
      declaracao: string;
    }>(
      `SELECT origem, usuario_nome, registrado_por_nome, ip, declaracao
         FROM aceites WHERE contrato_id = ?`,
      [base.contratoId],
    );
    assert.equal(aceite!.origem, 'PAINEL');
    assert.match(aceite!.usuario_nome, /Ana Pereira/);
    assert.match(String(aceite!.registrado_por_nome), /Operador ctr_aceite/);
    // Sem IP: o navegador aqui é o da equipe, e gravar o IP do Painel como se
    // fosse o da empresa seria evidência falsa.
    assert.equal(aceite!.ip, null);
    assert.match(aceite!.declaracao, /papel/);
    // E a tela diz que ativo não é acesso liberado.
    assert.match(String(estado.observacao), /não libera o sistema de leilões/i);
  });

  test('contrato ativo não liberou nada: nem acesso, nem cobrança, nem estado', async () => {
    const base = await contratoApresentado('ativo_nao_libera');
    const db = banco();
    // O representante legal nasce **antes** da medição: só o ato do aceite
    // deve aparecer na diferença.
    const tabelasAntes = contagens();

    const estado = await agirNoContrato('aceitar', {
      op: base.op,
      contratoId: base.contratoId,
      campos: { [CAMPO_ACEITE.aceitante]: base.legal },
    });
    assert.equal(estado.salvo, true);

    // `aceites` é a evidência e `audit_log` é a trilha. Mais nada: o contrato
    // muda de status, mas isso é UPDATE, não linha nova — e nenhuma tabela de
    // acesso ou cobrança recebe escrita (achado 4 da revisão).
    assert.deepEqual(mexidas(tabelasAntes, contagens()), ['aceites', 'audit_log']);

    const org = db.one<{ status: string }>('SELECT status FROM organizations WHERE id = ?', [
      base.organizacao,
    ]);
    assert.equal(org!.status, 'PROSPECT');
    const lead = db.one<{ status: string }>('SELECT status FROM leads WHERE id = ?', [base.leadId]);
    assert.equal(lead!.status, 'NEGOCIACAO');
  });

  test('quem não pode aceitar pela empresa é recusado no campo, com frase própria', async () => {
    const base = await contratoApresentado('sem_poder');
    const semPoder = consultor(base.organizacao, 'sem_poder');

    const estado = await agirNoContrato('aceitar', {
      op: base.op,
      contratoId: base.contratoId,
      campos: { [CAMPO_ACEITE.aceitante]: semPoder },
    });

    assert.equal(estado.salvo, undefined);
    assert.equal(
      estado.campos?.[CAMPO_ACEITE.aceitante],
      mensagemRecusaFormalizacao('aceitante_sem_poder'),
    );
    const n = banco().one<{ n: number }>('SELECT COUNT(*) AS n FROM aceites WHERE contrato_id = ?', [
      base.contratoId,
    ]);
    assert.equal(n!.n, 0);
  });

  test('aceitante de outra empresa é recusado, e o contrato continua aguardando', async () => {
    const base = await contratoApresentado('outra_empresa');
    const outra = cadastro();
    const alheio = representante(outra.organizacao, 'alheio');

    const estado = await agirNoContrato('aceitar', {
      op: base.op,
      contratoId: base.contratoId,
      campos: { [CAMPO_ACEITE.aceitante]: alheio },
    });

    assert.equal(estado.salvo, undefined);
    assert.equal(
      estado.campos?.[CAMPO_ACEITE.aceitante],
      mensagemRecusaFormalizacao('aceitante_invalido'),
    );
    const contrato = banco().one<{ status: string }>('SELECT status FROM contratos WHERE id = ?', [
      base.contratoId,
    ]);
    assert.equal(contrato!.status, 'AGUARDANDO_ACEITE');
  });

  test('sem escolher quem aceitou, a recusa cai no campo da escolha', async () => {
    const base = await contratoApresentado('sem_escolha');

    const estado = await agirNoContrato('aceitar', { op: base.op, contratoId: base.contratoId });

    assert.equal(estado.salvo, undefined);
    assert.match(String(estado.campos?.[CAMPO_ACEITE.aceitante]), /quem aceitou/i);
  });

  test('vigência no futuro e data fora do calendário são recusadas no campo da data', async () => {
    const base = await contratoApresentado('vigencia');

    const futura = await agirNoContrato('aceitar', {
      op: base.op,
      contratoId: base.contratoId,
      campos: {
        [CAMPO_ACEITE.aceitante]: base.legal,
        [CAMPO_ACEITE.vigenciaInicio]: '2099-01-01',
      },
    });
    assert.equal(
      futura.campos?.[CAMPO_ACEITE.vigenciaInicio],
      mensagemRecusaFormalizacao('vigencia_futura'),
    );

    const impossivel = await agirNoContrato('aceitar', {
      op: base.op,
      contratoId: base.contratoId,
      campos: {
        [CAMPO_ACEITE.aceitante]: base.legal,
        [CAMPO_ACEITE.vigenciaInicio]: '2026-02-31',
      },
    });
    assert.equal(
      impossivel.campos?.[CAMPO_ACEITE.vigenciaInicio],
      mensagemRecusaFormalizacao('vigencia_invalida'),
    );

    const contrato = banco().one<{ status: string }>('SELECT status FROM contratos WHERE id = ?', [
      base.contratoId,
    ]);
    assert.equal(contrato!.status, 'AGUARDANDO_ACEITE');
  });

  test('o mesmo aceite não se registra duas vezes', async () => {
    const base = await contratoApresentado('duplo');
    const campos = { [CAMPO_ACEITE.aceitante]: base.legal };
    assert.equal((await agirNoContrato('aceitar', { op: base.op, contratoId: base.contratoId, campos })).salvo, true);

    const estado = await agirNoContrato('aceitar', { op: base.op, contratoId: base.contratoId, campos });

    assert.equal(estado.salvo, undefined);
    // A recusa é da **versão**, não do estado do contrato: com o primeiro aceite
    // o contrato passa a `ATIVO` — o estado legítimo de quem pode receber
    // aditivo (tarefa 4.11) —, e quem barra a segunda tentativa é o aceite que
    // já existe na versão atual. O que não se repete é a evidência.
    assert.equal(estado.erro, mensagemRecusaFormalizacao('aceite_existente'));
    const n = banco().one<{ n: number }>('SELECT COUNT(*) AS n FROM aceites WHERE contrato_id = ?', [
      base.contratoId,
    ]);
    assert.equal(n!.n, 1);
  });
});

// ---------------------------------------------------------------------------
// Permissões (seção 6.6) e sessão
// ---------------------------------------------------------------------------

describe('permissões e sessão nas três ações', () => {
  test('cada permissão que falta tem a sua frase', async () => {
    const base = await propostaAceita('permissoes');
    const db = banco();
    const casos: { permissao: string; frase: string }[] = [
      { permissao: 'per_contrato_ler', frase: MENSAGEM_SEM_LEITURA_DE_CONTRATO },
      { permissao: 'per_contrato_editar', frase: MENSAGEM_SEM_EDICAO_DE_CONTRATO },
      { permissao: 'per_proposta_ler', frase: MENSAGEM_SEM_LEITURA_DE_PROPOSTA_NO_CONTRATO },
      { permissao: 'per_preco_ler', frase: MENSAGEM_SEM_PRECO_NO_CONTRATO },
    ];

    for (const caso of casos) {
      // O papel perde **uma** permissão, para alcançar a frase que nenhum
      // papel semeado produz. A ordem das conferências na borda é contrato.ler,
      // contrato.editar, proposta.ler, preco.ler — então tirar uma de cada vez
      // é o que isola cada frase.
      db.run('DELETE FROM role_permissions WHERE role_id = ? AND permission_id = ?', [
        'rol_admin_master',
        caso.permissao,
      ]);
      const op = operador(`falta_${caso.permissao}`);
      const estado = await converter({ op, propostaId: base.propostaId });
      assert.equal(estado.salvo, undefined, `${caso.permissao} converteu sem permissão`);
      assert.equal(estado.erro, caso.frase);
      db.run(
        'INSERT OR IGNORE INTO role_permissions (role_id, permission_id) VALUES (?, ?)',
        ['rol_admin_master', caso.permissao],
      );
    }
  });

  test('a leitura da tela exige proposta.ler, com proposta_id preenchido ou nulo', async () => {
    const base = await contratoEmRascunho('le_sem_proposta');
    const db = banco();
    // O papel perde só `proposta.ler`. A tela publica os itens e os dois
    // totais **da proposta**, e `itensDaVersao` não tinha guarda própria: sem a
    // chave declarada na visão, a proteção dependia de `propostaDaEquipe` ser
    // chamada — o que só acontece com `proposta_id` preenchido, coluna
    // anulável (bloqueante 1 da revisão). A 3.16 deu guarda própria a
    // `itensDaVersao` (D-250); a chave declarada na visão é o que faz a recusa
    // sair como a frase da tela, e é ela que este teste cobra.
    db.run('DELETE FROM role_permissions WHERE role_id = ? AND permission_id = ?', [
      'rol_admin_master',
      'per_proposta_ler',
    ]);
    const cego = operador('cego_para_proposta');
    const ctx = contexto(cego);

    const semProposta = /proposta\.ler/;
    assert.throws(() => visaoDoContrato(db, ctx, base.contratoId), semProposta);
    // E com o vínculo desfeito — `ON DELETE SET NULL` em `proposta_id` —, a
    // recusa continua: era por aqui que itens e dinheiro vazavam.
    db.run('UPDATE contratos SET proposta_id = NULL WHERE id = ?', [base.contratoId]);
    assert.throws(() => visaoDoContrato(db, ctx, base.contratoId), semProposta);

    db.run('INSERT OR IGNORE INTO role_permissions (role_id, permission_id) VALUES (?, ?)', [
      'rol_admin_master',
      'per_proposta_ler',
    ]);
  });

  test('o cookie da Central não abre nenhuma das três ações do Painel', async () => {
    const base = await contratoApresentado('central');
    const daEmpresa = cliente(base.organizacao);

    // **A recusa é afirmada pelo motivo**, e não só pela ausência de `salvo`:
    // o que barra aqui é o porteiro, que não acha cookie de Painel nenhum. O
    // teste anterior dizia exercitar a guarda de escopo das três mutações e
    // nunca chegava nela (bloqueante 2 da revisão) — a guarda de escopo ganhou
    // teste próprio, logo abaixo, que chama a regra direto.
    const convertida = await converter({ op: daEmpresa, propostaId: base.propostaId });
    assert.equal(convertida.erro, MENSAGEM_SESSAO_PAINEL);
    const enviada = await agirNoContrato('enviar', { op: daEmpresa, contratoId: base.contratoId });
    assert.equal(enviada.erro, MENSAGEM_SESSAO_PAINEL);
    const aceita = await agirNoContrato('aceitar', {
      op: daEmpresa,
      contratoId: base.contratoId,
      campos: { [CAMPO_ACEITE.aceitante]: base.legal },
    });
    assert.equal(aceita.erro, MENSAGEM_SESSAO_PAINEL);

    const contrato = banco().one<{ status: string }>('SELECT status FROM contratos WHERE id = ?', [
      base.contratoId,
    ]);
    assert.equal(contrato!.status, 'AGUARDANDO_ACEITE');
  });

  test('a guarda de escopo barra as três escritas, mesmo com as permissões concedidas', async () => {
    const base = await contratoApresentado('escopo_escritas');
    const db = banco();
    // O perfil de cliente recebe as quatro chaves que as três regras cobram.
    // Sem este preparo, a recusa viria da permissão que falta, e apagar
    // `exigirEscopo` das três não faria teste nenhum falhar (bloqueante 2).
    db.run(
      `INSERT OR IGNORE INTO role_permissions (role_id, permission_id)
       VALUES ('rol_cli_admin', 'per_contrato_ler'), ('rol_cli_admin', 'per_contrato_editar'),
              ('rol_cli_admin', 'per_proposta_ler'), ('rol_cli_admin', 'per_preco_ler')`,
    );
    const daEmpresa = cliente(base.organizacao);
    const ctx = contexto(daEmpresa);
    for (const chave of ['contrato.ler', 'contrato.editar', 'proposta.ler', 'preco.ler']) {
      assert.ok(ctx.permissoes.has(chave), `o preparo não concedeu ${chave}`);
    }
    const ato = {
      ator: { tipo: 'USUARIO' as const, userId: daEmpresa.userId, nome: 'Pessoa da empresa' },
      origem: { area: 'PAINEL' as const, ip: '203.0.113.9', userAgent: 'teste' },
    };
    const deEscopo = /escopo|FLEX/i;

    assert.throws(
      () =>
        converterPropostaEmContrato(
          db,
          ctx,
          { organizacao: base.organizacao, propostaId: base.propostaId },
          ato,
        ),
      deEscopo,
    );
    await assert.rejects(
      () =>
        enviarContrato(db, ctx, { organizacao: base.organizacao, contratoId: base.contratoId }, ato),
      deEscopo,
    );
    assert.throws(
      () =>
        registrarAceitePeloPainel(
          db,
          ctx,
          {
            organizacao: base.organizacao,
            contratoId: base.contratoId,
            aceitanteUserId: base.legal,
          },
          ato,
        ),
      deEscopo,
    );

    const contrato = db.one<{ status: string }>('SELECT status FROM contratos WHERE id = ?', [
      base.contratoId,
    ]);
    assert.equal(contrato!.status, 'AGUARDANDO_ACEITE');
    db.run(
      `DELETE FROM role_permissions
        WHERE role_id = 'rol_cli_admin'
          AND permission_id IN ('per_contrato_editar', 'per_proposta_ler', 'per_preco_ler')`,
    );
  });

  test('sem CSRF, apresentar e registrar aceite não gravam', async () => {
    const base = await contratoApresentado('sem_csrf_contrato');

    const enviada = await agirNoContrato('enviar', {
      op: base.op,
      contratoId: base.contratoId,
      csrf: null,
    });
    assert.equal(enviada.salvo, undefined);
    assert.ok(enviada.erro);
    const aceita = await agirNoContrato('aceitar', {
      op: base.op,
      contratoId: base.contratoId,
      campos: { [CAMPO_ACEITE.aceitante]: base.legal },
      csrf: null,
    });
    assert.equal(aceita.salvo, undefined);
    assert.ok(aceita.erro);

    const n = banco().one<{ n: number }>('SELECT COUNT(*) AS n FROM aceites WHERE contrato_id = ?', [
      base.contratoId,
    ]);
    assert.equal(n!.n, 0);
  });
});

// ---------------------------------------------------------------------------
// Leitura da tela e isolamento entre empresas
// ---------------------------------------------------------------------------

describe('a leitura da tela', () => {
  test('traz as condições herdadas, os itens da proposta e a procedência', async () => {
    const base = await contratoEmRascunho('visao');
    const ctx = contexto(base.op);

    const visao = visaoDoContrato(banco(), ctx, base.contratoId);

    assert.ok(visao);
    assert.equal(visao!.contrato.status, 'RASCUNHO');
    assert.equal(visao!.versao?.prazo_meses, 24);
    // Os valores vêm da versão de proposta, porque o contrato não guarda preço.
    assert.equal(visao!.totais.mensalCentavos, 120000);
    assert.equal(visao!.itens.length, 1);
    // A procedência: qual proposta, e qual versão dela.
    assert.equal(visao!.proposta?.id, base.propostaId);
    assert.equal(visao!.proposta?.versaoNumero, 1);
    // E o contrato em rascunho não tem aceite nem vigência.
    assert.equal(visao!.aceite, null);
    assert.equal(visao!.contrato.vigencia_inicio_em, null);
    assert.deepEqual(visao!.pendencias, []);
  });

  test('o contrato de uma empresa não aparece na consulta da outra', async () => {
    const dona = await contratoEmRascunho('isolamento');
    const outra = await contratoEmRascunho('isolamento_outra');
    const ctx = contexto(dona.op);
    const db = banco();

    // A pergunta "esta proposta já tem contrato?" feita com a organização
    // errada não devolve o contrato alheio: o filtro é no servidor e em toda
    // consulta (seção 8). Sem ele, a tela da proposta de uma empresa ofereceria
    // o caminho até o instrumento da outra.
    assert.equal(contratoDaProposta(db, ctx, outra.propostaId, dona.organizacao), null);

    // E quem pode aceitar por uma empresa não aparece na lista da outra. As
    // duas têm representante legal, de propósito: com a lista de uma delas
    // vazia, tirar o filtro de organização do servidor passaria sem ninguém
    // notar (mutação conferida).
    const legalDaDona = representante(dona.organizacao, 'iso_dona');
    const legalDaOutra = representante(outra.organizacao, 'iso_outra');
    const listaDaDona = aceitantesPossiveis(db, ctx, dona.organizacao);
    assert.deepEqual(
      listaDaDona.map((p) => p.id),
      [legalDaDona],
    );
    const listaDaOutra = aceitantesPossiveis(db, ctx, outra.organizacao);
    assert.deepEqual(
      listaDaOutra.map((p) => p.id),
      [legalDaOutra],
    );
  });

  test('a guarda de escopo barra a Central mesmo com as duas leituras concedidas', async () => {
    const dona = await contratoEmRascunho('escopo');
    const db = banco();
    // O perfil de cliente recebe `preco.ler` além de `contrato.ler`, que ele já
    // tem: sem este preparo, a recusa viria da permissão que falta e a guarda
    // de escopo passaria despercebida se alguém a removesse (mutação
    // conferida). Contrato em rascunho é instrumento que ainda não existe para
    // a empresa, e é o escopo que o esconde (D-234).
    db.run(
      `INSERT OR IGNORE INTO role_permissions (role_id, permission_id)
       VALUES ('rol_cli_admin', 'per_contrato_ler'), ('rol_cli_admin', 'per_preco_ler')`,
    );
    const intrusa = cliente(dona.organizacao);
    const ctx = contexto(intrusa);

    assert.ok(ctx.permissoes.has('contrato.ler'));
    assert.ok(ctx.permissoes.has('preco.ler'));
    const deEscopo = /escopo|FLEX/i;
    assert.throws(() => visaoDoContrato(banco(), ctx, dona.contratoId), deEscopo);
    assert.throws(
      () => contratoDaProposta(banco(), ctx, dona.propostaId, dona.organizacao),
      deEscopo,
    );

    // Só `per_preco_ler` sai: `per_contrato_ler` de `rol_cli_admin` **vem da
    // migração** (001), e apagá-la deixaria todo teste seguinte que usa
    // `cliente()` passando por um motivo diferente do que anuncia (achado 3 da
    // revisão).
    db.run(
      `DELETE FROM role_permissions
        WHERE role_id = 'rol_cli_admin' AND permission_id = 'per_preco_ler'`,
    );
  });

  test('a sessão de uma empresa não lê o contrato de outra nem com o id na mão', async () => {
    const dona = await contratoEmRascunho('central_le');
    const outra = cadastro();
    const intrusa = cliente(outra.organizacao);
    const ctx = contexto(intrusa);

    // Sessão de Central não tem escopo FLEX: a leitura levanta antes de
    // qualquer consulta, então nenhum id de contrato é testável de fora. A
    // leitura de contrato pela Central é a tarefa 4.10, com o recorte dela
    // (D-234).
    const deEscopo = /escopo|FLEX/i;
    assert.throws(() => visaoDoContrato(banco(), ctx, dona.contratoId), deEscopo);
    assert.throws(() => aceitantesPossiveis(banco(), ctx, dona.organizacao), deEscopo);

    // E a escrita: o contrato continua em rascunho.
    const enviada = await agirNoContrato('enviar', { op: intrusa, contratoId: dona.contratoId });
    assert.equal(enviada.salvo, undefined);
    const contrato = banco().one<{ status: string }>('SELECT status FROM contratos WHERE id = ?', [
      dona.contratoId,
    ]);
    assert.equal(contrato!.status, 'RASCUNHO');
  });

  test('id de contrato inventado recebe a mesma resposta de contrato excluído', async () => {
    const base = await contratoEmRascunho('inventado_leitura');
    const ctx = contexto(base.op);

    // A mesma resposta nos dois casos: distinguir contaria quais ids existem
    // (D-104).
    assert.equal(visaoDoContrato(banco(), ctx, 'ctr_inventado'), null);
    banco().run('UPDATE contratos SET excluido_em = ? WHERE id = ?', [AGORA, base.contratoId]);
    assert.equal(visaoDoContrato(banco(), ctx, base.contratoId), null);
  });

  test('a leitura do contrato que já existe é a mesma pergunta da conversão', async () => {
    const base = await contratoEmRascunho('mesma_pergunta');
    const ctx = contexto(base.op);

    const existente = contratoDaProposta(banco(), ctx, base.propostaId, base.organizacao);

    assert.equal(existente?.id, base.contratoId);
    assert.equal(existente?.status, 'RASCUNHO');
    assert.equal(existente?.total, 1);
  });

  test('a lista de aceitantes só traz quem tem o poder de aceitar', async () => {
    const base = await contratoApresentado('lista');
    consultor(base.organizacao, 'lista');
    const ctx = contexto(base.op);

    const lista = aceitantesPossiveis(banco(), ctx, base.organizacao);

    assert.equal(lista.length, 1);
    assert.equal(lista[0]!.id, base.legal);
  });
});

// ---------------------------------------------------------------------------
// Trilha
// ---------------------------------------------------------------------------

describe('trilha das três ações', () => {
  test('conversão, apresentação e aceite ficam registrados com autor e data', async () => {
    const base = await contratoApresentado('trilha');
    const aceite = await agirNoContrato('aceitar', {
      op: base.op,
      contratoId: base.contratoId,
      campos: { [CAMPO_ACEITE.aceitante]: base.legal },
    });
    assert.equal(aceite.salvo, true);

    const eventos = eventosDaEntidade(banco(), 'contratos', base.contratoId);
    const acoes = eventos.map((e) => e.acao);
    assert.ok(acoes.includes('contrato.convertido'), `faltou a conversão: ${acoes.join(', ')}`);
    for (const evento of eventos) {
      assert.ok(evento.ator_user_id, `evento ${evento.acao} sem autor`);
      assert.ok(evento.ocorrido_em, `evento ${evento.acao} sem data`);
      assert.equal(evento.origem_area, 'PAINEL');
    }
  });
});
