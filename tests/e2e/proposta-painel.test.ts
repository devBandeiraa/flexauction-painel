/**
 * Ponta a ponta do construtor de proposta (tarefa 3.11b; seções 6.4, 6.6 e 8).
 *
 * `tests/propostas/montagem.test.ts` já cobre a regra desde a tarefa 3.11, com
 * 59 testes: o número por ano, a versão 1 criada junto, os dois totais somados
 * no servidor, o teto de itens, a versão congelada que recusa escrita e a
 * trilha dentro da transação. O que se exercita aqui é a **costura das telas** —
 * o par cookie/campo de CSRF numa Server Action de verdade, a sessão lida dos
 * cookies, a permissão certa cobrada com a frase certa, reais digitados virando
 * centavos, e a tradução do resultado em estado de tela.
 *
 * Os casos que valem mais:
 *
 *  - **criar proposta não contrata e não libera nada** (seção 2): o cadastro
 *    não muda de etapa, a empresa continua PROSPECT, e a proposta nasce
 *    RASCUNHO;
 *  - **nenhum formulário carrega organização** (D-100): a empresa sai da
 *    proposta e do lead, no servidor. Trocar o id no navegador não alcança a
 *    empresa de outro — e o teste de isolamento prova isso com o id na mão;
 *  - **`preco.ler` é exigida em tudo** (D-209): quem vê proposta e não vê preço
 *    é recusado em cada uma das cinco ações, com a frase que manda pedir a
 *    permissão certa;
 *  - **reais viram centavos exatos**: "1.200,00" grava 120000, e o total lido
 *    é a multiplicação do servidor, nunca um número que o formulário afirme;
 *  - **a sessão da Central não chega a nenhuma das cinco**: cookie de cliente
 *    não é cookie de Painel.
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
const PASTA = mkdtempSync(join(tmpdir(), 'flex-e2e-proposta-'));
process.env.DATABASE_FILE_TEST = join(PASTA, 'e2e-proposta.sqlite');
// O envio congela a versão e grava o documento dela (tarefa 3.12b): a raiz do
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
const { CAMPO } = await import('../../lib/crm/estados.ts');
const {
  CAMPO_CICLO,
  CAMPO_CONDICOES,
  CAMPO_ITEM,
  CAMPO_NOVA_PROPOSTA,
  CAMPO_PROPOSTA,
} = await import('../../lib/propostas/estados-proposta.ts');
const {
  MENSAGEM_PROPOSTA_FORA_DE_ALCANCE,
  MENSAGEM_PROPOSTA_SEM_IDENTIFICACAO,
  MENSAGEM_SEM_EDICAO_DE_PROPOSTA,
  MENSAGEM_SEM_LEITURA_DE_PROPOSTA,
  MENSAGEM_SEM_PRECO,
  mensagemRecusaProposta,
} = await import('../../lib/propostas/fluxo-proposta.ts');
const { visaoDaProposta, propostasDoLead } = await import('../../lib/propostas/visao-proposta.ts');
const { ACAO_PROPOSTA } = await import('../../lib/propostas/montagem.ts');
const { eventosDaEntidade } = await import('../ajuda/auditoria-bruta.ts');
const acoesLead = await import('../../app/admin/interessados/acoes.ts');
const acoesProposta = await import('../../app/admin/propostas/acoes.ts');

definirEscritor(() => {});

const COFRE = 'flex_csrf_painel';
const AGORA = '2026-11-26T10:00:00.000Z';

type Operador = { cookies: Record<string, string>; userId: string; sessaoId: string };
type Estado = {
  salvo?: boolean;
  semMudanca?: boolean;
  erro?: string;
  campos?: Record<string, string>;
  observacao?: string;
  propostaId?: string;
  itemId?: string;
};

before(() => {
  aplicarMigracoes(banco(), 'migrations');
});

beforeEach(() => {
  const db = banco();
  // Ordem importa: filha antes de mãe, por causa das chaves estrangeiras.
  for (const tabela of [
    'audit_log',
    // Só `propostas`: versão e item saem por `ON DELETE CASCADE`, e a cascata
    // **não** dispara gatilho (`recursive_triggers` vem desligado no SQLite).
    // Apagar `proposta_itens` direto esbarra em
    // `trg_proposta_itens_congelada_delete` assim que um teste congela uma
    // versão com item — que é o que a tarefa 3.12 passou a fazer.
    'propostas',
    'organization_status_transicoes',
    'lead_contatos',
    'leads',
    'sessions',
    'memberships',
    'users',
    'organizations',
  ]) {
    db.run(`DELETE FROM ${tabela}`);
  }
  // Os papéis voltam ao que a migração semeou: dois testes revogam uma
  // permissão para alcançar frases de recusa que nenhum papel semeado produz.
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
  const userId = 'usr_da_empresa';
  db.run(
    `INSERT INTO users (id, escopo, nome, email, senha_hash, criado_em, atualizado_em)
     VALUES (?, 'CLIENTE', 'Pessoa da empresa', 'pessoa@empresa.test', 'h', ?, ?)`,
    [userId, AGORA, AGORA],
  );
  db.run(
    `INSERT INTO memberships (id, user_id, organization_id, role_id, principal, criado_em, atualizado_em)
     VALUES ('mem_da_empresa', ?, ?, 'rol_cli_admin', 1, ?, ?)`,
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

type Cadastro = { organizacao: string; leadId: string };

/** Empresa com cadastro em negociação, que é onde a proposta nasce. */
function cadastro(status = 'NEGOCIACAO'): Cadastro {
  const db = banco();
  sequencia += 1;
  const organizacao = `org_${sequencia}`;
  const leadId = `led_${sequencia}`;
  const cnpj = `3333333300019${sequencia}`;

  db.run(
    `INSERT INTO organizations (id, razao_social, cnpj, status, status_em, criado_em, atualizado_em)
     VALUES (?, ?, ?, 'PROSPECT', ?, ?, ?)`,
    [organizacao, `Gama Leilões ${sequencia} Ltda`, cnpj, AGORA, AGORA, AGORA],
  );
  // Rascunho é o único status sem protocolo e sem `enviado_em`, e a migração
  // 006 cobra o par com um `CHECK`: cadastro não enviado não tem protocolo
  // para citar.
  const rascunho = status === 'RASCUNHO';
  // Cadastro perdido exige motivo de perda: é gatilho da migração 009, e não
  // `CHECK`, porque a regra olha duas colunas de duas tabelas.
  const perdido = status === 'PERDIDO';
  db.run(
    `INSERT INTO leads (id, organization_id, status, status_em, protocolo, enviado_em,
                        razao_social, nome_fantasia, cnpj, cep, logradouro, numero, bairro,
                        cidade, uf, email_geral, telefone_geral,
                        representante_nome, representante_cargo, motivo_perda_id,
                        criado_em, atualizado_em)
     VALUES (?, ?, ?, ?, ?, ?, ?, 'Gama', ?, '80010000', 'Rua das Flores', '120', 'Centro',
             'Curitiba', 'PR', 'contato@gama.test', '4133221100',
             'Ana Pereira', 'Sócia', ?, ?, ?)`,
    [
      leadId,
      organizacao,
      status,
      AGORA,
      rascunho ? null : `FX-2026-${String(2000 + sequencia)}`,
      rascunho ? null : AGORA,
      `Gama Leilões ${sequencia} Ltda`,
      cnpj,
      perdido ? 'mpd_preco' : null,
      AGORA,
      AGORA,
    ],
  );
  return { organizacao, leadId };
}

function formulario(campos: Record<string, string>): FormData {
  const dados = new FormData();
  for (const [nome, valor] of Object.entries(campos)) dados.set(nome, valor);
  return dados;
}

async function criar({
  op,
  leadId,
  titulo = 'Plano Gama 2026',
  csrf,
}: {
  op: Operador;
  leadId: string;
  titulo?: string;
  csrf?: string | null;
}): Promise<Estado> {
  prepararRequisicao({ cookies: op.cookies, ip: '203.0.113.9' });
  const token = csrf === null ? undefined : (csrf ?? op.cookies[COFRE]);
  return (await acoesLead.criarPropostaDoInteressado(
    {},
    formulario({
      ...(token ? { _csrf: token } : {}),
      [CAMPO_NOVA_PROPOSTA.lead]: leadId,
      [CAMPO_NOVA_PROPOSTA.titulo]: titulo,
    }),
  )) as Estado;
}

/** Invoca uma das quatro ações da tela, com o id da proposta no formulário. */
async function agir(
  qual: 'identidade' | 'condicoes' | 'item' | 'remover' | 'enviar' | 'decidir' | 'revisar',
  {
    op,
    propostaId,
    campos = {},
    csrf,
  }: {
    op: Operador;
    propostaId: string;
    campos?: Record<string, string>;
    csrf?: string | null;
  },
): Promise<Estado> {
  prepararRequisicao({ cookies: op.cookies, ip: '203.0.113.9' });
  const token = csrf === null ? undefined : (csrf ?? op.cookies[COFRE]);
  const dados = formulario({
    ...(token ? { _csrf: token } : {}),
    [CAMPO_PROPOSTA.proposta]: propostaId,
    ...campos,
  });
  const acao = {
    identidade: acoesProposta.gravarIdentidadeDaProposta,
    condicoes: acoesProposta.gravarCondicoesDaProposta,
    item: acoesProposta.gravarItemDaProposta,
    remover: acoesProposta.removerItemDaProposta,
    enviar: acoesProposta.enviarPropostaAEmpresa,
    decidir: acoesProposta.registrarRespostaDaProposta,
    revisar: acoesProposta.abrirVersaoNovaDaProposta,
  }[qual];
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

/** Proposta criada pelo caminho de verdade, com a Server Action. */
async function proposta(opcoes: { status?: string } = {}) {
  const alvo = cadastro(opcoes.status);
  const op = operador(`autor_${sequencia}`);
  const estado = await criar({ op, leadId: alvo.leadId });
  assert.equal(estado.salvo, true, `a massa não criou a proposta: ${String(estado.erro)}`);
  assert.ok(estado.propostaId, 'a criação não devolveu o id da proposta');
  return { ...alvo, op, propostaId: estado.propostaId };
}

const ITEM_MENSAL = {
  [CAMPO_ITEM.categoria]: 'MENSALIDADE',
  [CAMPO_ITEM.recorrencia]: 'MENSAL',
  [CAMPO_ITEM.descricao]: 'Plataforma de leilões, plano Gama',
  [CAMPO_ITEM.quantidade]: '1',
  [CAMPO_ITEM.valorUnitario]: '1.200,00',
};

// ---------------------------------------------------------------------------
// Criar
// ---------------------------------------------------------------------------

describe('criar proposta pela ficha do interessado', () => {
  test('cria a proposta e a versão 1, e devolve o id para a tela abrir', async () => {
    const alvo = cadastro();
    const op = operador('criador');

    const estado = await criar({ op, leadId: alvo.leadId });

    assert.equal(estado.salvo, true);
    assert.ok(estado.propostaId);
    const db = banco();
    const linha = db.one<{ codigo: string; status: string; lead_id: string; org: string }>(
      'SELECT codigo, status, lead_id, organization_id AS org FROM propostas WHERE id = ?',
      [estado.propostaId!],
    );
    assert.match(linha!.codigo, /^PROP-\d{4}-\d{4}$/);
    assert.equal(linha!.status, 'RASCUNHO');
    assert.equal(linha!.lead_id, alvo.leadId);
    // A organização veio do lead, no servidor: o formulário nunca a mandou.
    assert.equal(linha!.org, alvo.organizacao);

    const versao = db.one<{ numero: number; atual: number; congelada_em: string | null }>(
      'SELECT numero, atual, congelada_em FROM proposta_versoes WHERE proposta_id = ?',
      [estado.propostaId!],
    );
    assert.equal(versao!.numero, 1);
    assert.equal(versao!.atual, 1);
    assert.equal(versao!.congelada_em, null);
  });

  test('criar proposta não contrata, não muda a etapa e não libera acesso', async () => {
    const alvo = cadastro();
    const op = operador('nao_libera');

    const estado = await criar({ op, leadId: alvo.leadId });
    assert.equal(estado.salvo, true);

    const db = banco();
    // A etapa do cadastro é da decisão comercial, não deste botão.
    const lead = db.one<{ status: string }>('SELECT status FROM leads WHERE id = ?', [alvo.leadId]);
    assert.equal(lead!.status, 'NEGOCIACAO');
    // A empresa continua PROSPECT, e nenhuma transição de estado foi gravada:
    // acesso ao sistema de leilões depende de contrato formalizado e
    // provisionamento, nunca de uma proposta montada.
    const org = db.one<{ status: string }>('SELECT status FROM organizations WHERE id = ?', [
      alvo.organizacao,
    ]);
    assert.equal(org!.status, 'PROSPECT');
    const transicoes = db.one<{ n: number }>(
      'SELECT COUNT(*) AS n FROM organization_status_transicoes WHERE organization_id = ?',
      [alvo.organizacao],
    );
    assert.equal(transicoes!.n, 0);
    // E a observação do sucesso diz isso, do lado do resultado.
    assert.match(String(estado.observacao), /rascunho/i);
    assert.match(String(estado.observacao), /nenhum acesso/i);
  });

  test('título vazio é recusado no campo do título', async () => {
    const alvo = cadastro();
    const op = operador('sem_titulo');

    const estado = await criar({ op, leadId: alvo.leadId, titulo: '   ' });

    assert.equal(estado.salvo, undefined);
    assert.equal(
      estado.campos?.[CAMPO_NOVA_PROPOSTA.titulo],
      mensagemRecusaProposta('titulo_obrigatorio'),
    );
  });

  test('cadastro em rascunho, perdido ou arquivado não recebe proposta', async () => {
    for (const status of ['RASCUNHO', 'PERDIDO', 'ARQUIVADO']) {
      const alvo = cadastro(status);
      const op = operador(`fechado_${status.toLowerCase()}`);
      const estado = await criar({ op, leadId: alvo.leadId });
      assert.equal(estado.salvo, undefined, `${status} aceitou proposta`);
      // Recusa geral e não de campo: o formulário é um título e um botão, e o
      // problema não está em nenhum dos dois.
      assert.equal(estado.erro, mensagemRecusaProposta('lead_nao_negociavel'));
      const db = banco();
      const n = db.one<{ n: number }>('SELECT COUNT(*) AS n FROM propostas WHERE lead_id = ?', [
        alvo.leadId,
      ]);
      assert.equal(n!.n, 0);
    }
  });

  test('sem CSRF nada é criado', async () => {
    const alvo = cadastro();
    const op = operador('sem_csrf');

    const estado = await criar({ op, leadId: alvo.leadId, csrf: null });

    assert.equal(estado.salvo, undefined);
    assert.ok(estado.erro);
    const db = banco();
    const n = db.one<{ n: number }>('SELECT COUNT(*) AS n FROM propostas');
    assert.equal(n!.n, 0);
  });

  test('a sessão da Central não cria proposta', async () => {
    const alvo = cadastro();
    const dono = cliente(alvo.organizacao);

    const estado = await criar({ op: dono, leadId: alvo.leadId });

    assert.equal(estado.salvo, undefined);
    assert.ok(estado.erro);
    const db = banco();
    const n = db.one<{ n: number }>('SELECT COUNT(*) AS n FROM propostas');
    assert.equal(n!.n, 0);
  });
});

// ---------------------------------------------------------------------------
// Identidade e condições
// ---------------------------------------------------------------------------

describe('identidade e condições', () => {
  test('grava o título e deixa trilha com o par de valores', async () => {
    const alvo = await proposta();

    const estado = await agir('identidade', {
      op: alvo.op,
      propostaId: alvo.propostaId,
      campos: { [CAMPO_PROPOSTA.titulo]: 'Plano Gama 2026, revisado' },
    });

    assert.equal(estado.salvo, true);
    const db = banco();
    const linha = db.one<{ titulo: string }>('SELECT titulo FROM propostas WHERE id = ?', [
      alvo.propostaId,
    ]);
    assert.equal(linha!.titulo, 'Plano Gama 2026, revisado');

    const eventos = eventosDaEntidade(db, 'propostas', alvo.propostaId);
    const alteracao = eventos.find((e) => e.acao === ACAO_PROPOSTA.atualizada);
    assert.ok(alteracao, 'a alteração do título não deixou trilha');
  });

  test('reenviar o mesmo título é “nada mudou”, e não “gravado”', async () => {
    const alvo = await proposta();

    const estado = await agir('identidade', {
      op: alvo.op,
      propostaId: alvo.propostaId,
      campos: { [CAMPO_PROPOSTA.titulo]: 'Plano Gama 2026' },
    });

    // A diferença importa: "gravado" mandaria a pessoa procurar na auditoria
    // um evento que não existe.
    assert.equal(estado.salvo, undefined);
    assert.equal(estado.semMudanca, true);
  });

  test('grava as sete condições de uma vez', async () => {
    const alvo = await proposta();

    const estado = await agir('condicoes', {
      op: alvo.op,
      propostaId: alvo.propostaId,
      campos: {
        [CAMPO_CONDICOES.prazoMeses]: '24',
        [CAMPO_CONDICOES.fidelidadeMeses]: '12',
        [CAMPO_CONDICOES.periodicidade]: 'MENSAL',
        [CAMPO_CONDICOES.diaVencimento]: '10',
        [CAMPO_CONDICOES.condicoesPagamento]: 'Implantação em três parcelas.',
        [CAMPO_CONDICOES.indiceReajuste]: 'IPCA',
        [CAMPO_CONDICOES.reajustePeriodicidadeMeses]: '12',
        [CAMPO_CONDICOES.escopo]: 'Plataforma, dois pregões simultâneos, suporte em horário comercial.',
        [CAMPO_CONDICOES.validaAte]: '2026-12-31',
      },
    });

    assert.equal(estado.salvo, true);
    const db = banco();
    const v = db.one<{
      prazo_meses: number;
      fidelidade_meses: number;
      pagamento_dia_vencimento: number;
      reajuste_indice: string;
      valida_ate: string;
    }>(
      `SELECT prazo_meses, fidelidade_meses, pagamento_dia_vencimento, reajuste_indice, valida_ate
         FROM proposta_versoes WHERE proposta_id = ? AND atual = 1`,
      [alvo.propostaId],
    );
    assert.equal(v!.prazo_meses, 24);
    assert.equal(v!.fidelidade_meses, 12);
    assert.equal(v!.pagamento_dia_vencimento, 10);
    assert.equal(v!.reajuste_indice, 'IPCA');
    assert.equal(v!.valida_ate, '2026-12-31');
  });

  test('fidelidade maior que o prazo grava e aparece como pendência, não como recusa', async () => {
    const alvo = await proposta();

    // Montar é incremental: quem escreve a fidelidade antes de encurtar o
    // prazo teria a escrita travada por um par que ainda estava sendo montado.
    // A conferência fica na saída, onde o congelamento (3.12) a cobra.
    const estado = await agir('condicoes', {
      op: alvo.op,
      propostaId: alvo.propostaId,
      campos: {
        [CAMPO_CONDICOES.prazoMeses]: '12',
        [CAMPO_CONDICOES.fidelidadeMeses]: '24',
      },
    });

    assert.equal(estado.salvo, true);
    const visao = visaoDaProposta(banco(), contexto(alvo.op), alvo.propostaId);
    assert.ok(visao!.pendencias.includes('fidelidade_maior_que_prazo' as never));
  });

  test('fidelidade fora da faixa é recusada no campo da fidelidade', async () => {
    const alvo = await proposta();

    const estado = await agir('condicoes', {
      op: alvo.op,
      propostaId: alvo.propostaId,
      campos: { [CAMPO_CONDICOES.fidelidadeMeses]: '-1' },
    });

    assert.equal(estado.salvo, undefined);
    assert.equal(
      estado.campos?.[CAMPO_CONDICOES.fidelidadeMeses],
      mensagemRecusaProposta('fidelidade_invalida'),
    );
  });

  test('índice “Outro” sem dizer qual é recusado no campo da observação', async () => {
    const alvo = await proposta();

    const estado = await agir('condicoes', {
      op: alvo.op,
      propostaId: alvo.propostaId,
      campos: {
        [CAMPO_CONDICOES.indiceReajuste]: 'OUTRO',
        [CAMPO_CONDICOES.reajustePeriodicidadeMeses]: '12',
        [CAMPO_CONDICOES.reajusteObservacao]: '',
      },
    });

    assert.equal(estado.salvo, undefined);
    assert.equal(
      estado.campos?.[CAMPO_CONDICOES.reajusteObservacao],
      mensagemRecusaProposta('reajuste_observacao_obrigatoria'),
    );
  });

  test('dia de vencimento acima de 28 é recusado no campo do vencimento', async () => {
    const alvo = await proposta();

    const estado = await agir('condicoes', {
      op: alvo.op,
      propostaId: alvo.propostaId,
      campos: { [CAMPO_CONDICOES.diaVencimento]: '31' },
    });

    assert.equal(
      estado.campos?.[CAMPO_CONDICOES.diaVencimento],
      mensagemRecusaProposta('dia_vencimento_invalido'),
    );
  });

  test('campo que o formulário não manda fica intocado', async () => {
    const alvo = await proposta();
    await agir('condicoes', {
      op: alvo.op,
      propostaId: alvo.propostaId,
      campos: { [CAMPO_CONDICOES.prazoMeses]: '24' },
    });

    // Segundo envio só com o vencimento: o prazo não vem no formulário e não
    // deve ser apagado. "Campo ausente é campo intocado" — se a borda mandasse
    // `''` aqui, o prazo gravado e confirmado voltaria a nulo.
    await agir('condicoes', {
      op: alvo.op,
      propostaId: alvo.propostaId,
      campos: { [CAMPO_CONDICOES.diaVencimento]: '5' },
    });

    const db = banco();
    const v = db.one<{ prazo_meses: number | null; pagamento_dia_vencimento: number | null }>(
      `SELECT prazo_meses, pagamento_dia_vencimento FROM proposta_versoes
        WHERE proposta_id = ? AND atual = 1`,
      [alvo.propostaId],
    );
    assert.equal(v!.prazo_meses, 24);
    assert.equal(v!.pagamento_dia_vencimento, 5);
  });
});

// ---------------------------------------------------------------------------
// Itens e dinheiro
// ---------------------------------------------------------------------------

describe('itens de preço', () => {
  test('reais digitados viram centavos exatos, e o total é o do servidor', async () => {
    const alvo = await proposta();

    const estado = await agir('item', {
      op: alvo.op,
      propostaId: alvo.propostaId,
      campos: { ...ITEM_MENSAL, [CAMPO_ITEM.quantidade]: '3' },
    });

    assert.equal(estado.salvo, true);
    const db = banco();
    const item = db.one<{ valor_unitario_centavos: number; quantidade: number }>(
      `SELECT i.valor_unitario_centavos, i.quantidade
         FROM proposta_itens i JOIN proposta_versoes v ON v.id = i.versao_id
        WHERE v.proposta_id = ?`,
      [alvo.propostaId],
    );
    assert.equal(item!.valor_unitario_centavos, 120_000);
    assert.equal(item!.quantidade, 3);

    // O total lido é a multiplicação do servidor, não um número que o
    // formulário tenha afirmado.
    const visao = visaoDaProposta(db, contexto(alvo.op), alvo.propostaId);
    assert.equal(visao!.totais.mensalCentavos, 360_000);
    assert.equal(visao!.totais.unicaCentavos, 0);
    assert.equal(visao!.itens[0]!.totalCentavos, 360_000);
  });

  test('os dois totais são dois, e o desconto baixa o seu', async () => {
    const alvo = await proposta();

    await agir('item', { op: alvo.op, propostaId: alvo.propostaId, campos: ITEM_MENSAL });
    await agir('item', {
      op: alvo.op,
      propostaId: alvo.propostaId,
      campos: {
        [CAMPO_ITEM.categoria]: 'IMPLANTACAO',
        [CAMPO_ITEM.recorrencia]: 'UNICA',
        [CAMPO_ITEM.descricao]: 'Implantação e treinamento',
        [CAMPO_ITEM.quantidade]: '1',
        [CAMPO_ITEM.valorUnitario]: '8.000,00',
      },
    });
    await agir('item', {
      op: alvo.op,
      propostaId: alvo.propostaId,
      campos: {
        [CAMPO_ITEM.categoria]: 'DESCONTO',
        [CAMPO_ITEM.recorrencia]: 'UNICA',
        [CAMPO_ITEM.descricao]: 'Desconto de fechamento na implantação',
        [CAMPO_ITEM.quantidade]: '1',
        [CAMPO_ITEM.valorUnitario]: '-2.000,00',
      },
    });

    const visao = visaoDaProposta(banco(), contexto(alvo.op), alvo.propostaId);
    assert.equal(visao!.totais.mensalCentavos, 120_000);
    // 8.000 − 2.000: o desconto entra na soma óbvia pelo sinal negativo.
    assert.equal(visao!.totais.unicaCentavos, 600_000);
    assert.equal(visao!.totais.itens, 3);
  });

  test('desconto com valor positivo é recusado, e o sinal não é corrigido', async () => {
    const alvo = await proposta();

    const estado = await agir('item', {
      op: alvo.op,
      propostaId: alvo.propostaId,
      campos: {
        [CAMPO_ITEM.categoria]: 'DESCONTO',
        [CAMPO_ITEM.recorrencia]: 'MENSAL',
        [CAMPO_ITEM.descricao]: 'Desconto comercial',
        [CAMPO_ITEM.quantidade]: '1',
        [CAMPO_ITEM.valorUnitario]: '500,00',
      },
    });

    assert.equal(estado.salvo, undefined);
    assert.equal(
      estado.campos?.[CAMPO_ITEM.valorUnitario],
      mensagemRecusaProposta('sinal_do_desconto'),
    );
    // Nada gravado: adivinhar entre "sinal esquecido" e "categoria trocada"
    // produziria proposta com desconto que ninguém concedeu.
    const db = banco();
    const n = db.one<{ n: number }>(
      `SELECT COUNT(*) AS n FROM proposta_itens i
         JOIN proposta_versoes v ON v.id = i.versao_id WHERE v.proposta_id = ?`,
      [alvo.propostaId],
    );
    assert.equal(n!.n, 0);
  });

  test('valor que não é número de dinheiro recusa no campo e ensina o formato', async () => {
    const alvo = await proposta();

    const estado = await agir('item', {
      op: alvo.op,
      propostaId: alvo.propostaId,
      campos: { ...ITEM_MENSAL, [CAMPO_ITEM.valorUnitario]: '1.2OO,00' },
    });

    assert.equal(estado.salvo, undefined);
    assert.match(String(estado.campos?.[CAMPO_ITEM.valorUnitario]), /1\.200,00/);
  });

  test('valor vazio é recusado como valor, e não gravado como zero', async () => {
    const alvo = await proposta();

    const estado = await agir('item', {
      op: alvo.op,
      propostaId: alvo.propostaId,
      campos: { ...ITEM_MENSAL, [CAMPO_ITEM.valorUnitario]: '' },
    });

    assert.equal(estado.salvo, undefined);
    assert.equal(
      estado.campos?.[CAMPO_ITEM.valorUnitario],
      mensagemRecusaProposta('valor_invalido'),
    );
  });

  test('a presença de itemId separa alterar de acrescentar', async () => {
    const alvo = await proposta();
    const inclusao = await agir('item', {
      op: alvo.op,
      propostaId: alvo.propostaId,
      campos: ITEM_MENSAL,
    });
    assert.ok(inclusao.itemId, 'a inclusão não devolveu o id do item');

    const alteracao = await agir('item', {
      op: alvo.op,
      propostaId: alvo.propostaId,
      campos: {
        ...ITEM_MENSAL,
        [CAMPO_ITEM.item]: inclusao.itemId!,
        [CAMPO_ITEM.valorUnitario]: '1.500,00',
      },
    });

    assert.equal(alteracao.salvo, true);
    const visao = visaoDaProposta(banco(), contexto(alvo.op), alvo.propostaId);
    // Um item, e não dois: o mesmo formulário alterou em vez de duplicar.
    assert.equal(visao!.itens.length, 1);
    assert.equal(visao!.itens[0]!.valorUnitarioCentavos, 150_000);
  });

  test('remover tira a linha do total e deixa trilha com o que saiu', async () => {
    const alvo = await proposta();
    const inclusao = await agir('item', {
      op: alvo.op,
      propostaId: alvo.propostaId,
      campos: ITEM_MENSAL,
    });

    const estado = await agir('remover', {
      op: alvo.op,
      propostaId: alvo.propostaId,
      campos: { [CAMPO_ITEM.item]: inclusao.itemId! },
    });

    assert.equal(estado.salvo, true);
    const db = banco();
    const visao = visaoDaProposta(db, contexto(alvo.op), alvo.propostaId);
    assert.equal(visao!.itens.length, 0);
    assert.equal(visao!.totais.mensalCentavos, 0);

    // A trilha do item fica na entidade do item, com o que saiu: é de lá que
    // sai a resposta a "quem tirou o desconto".
    const eventos = eventosDaEntidade(db, 'proposta_itens', inclusao.itemId!);
    assert.ok(
      eventos.some((e) => e.acao === ACAO_PROPOSTA.itemRemovido),
      'a remoção não deixou trilha',
    );
  });

  test('remover sem dizer qual item não grava nada', async () => {
    const alvo = await proposta();
    await agir('item', { op: alvo.op, propostaId: alvo.propostaId, campos: ITEM_MENSAL });

    const estado = await agir('remover', { op: alvo.op, propostaId: alvo.propostaId });

    assert.equal(estado.salvo, undefined);
    assert.ok(estado.erro);
    const visao = visaoDaProposta(banco(), contexto(alvo.op), alvo.propostaId);
    assert.equal(visao!.itens.length, 1);
  });
});

// ---------------------------------------------------------------------------
// Pendências de montagem
// ---------------------------------------------------------------------------

describe('pendências de montagem', () => {
  test('proposta nova tem as pendências que a 6.4 cobra, e elas somem quando resolvidas', async () => {
    const alvo = await proposta();
    const ctx = contexto(alvo.op);

    const nova = visaoDaProposta(banco(), ctx, alvo.propostaId);
    for (const esperada of ['sem_item', 'sem_escopo', 'sem_prazo', 'sem_vencimento']) {
      assert.ok(
        nova!.pendencias.includes(esperada as never),
        `a proposta nova não apontou ${esperada}`,
      );
    }

    await agir('item', { op: alvo.op, propostaId: alvo.propostaId, campos: ITEM_MENSAL });
    await agir('condicoes', {
      op: alvo.op,
      propostaId: alvo.propostaId,
      campos: {
        [CAMPO_CONDICOES.prazoMeses]: '24',
        [CAMPO_CONDICOES.diaVencimento]: '10',
        [CAMPO_CONDICOES.escopo]: 'Plataforma e suporte.',
      },
    });

    const pronta = visaoDaProposta(banco(), contexto(alvo.op), alvo.propostaId);
    assert.deepEqual(pronta!.pendencias, []);
  });

  test('desconto maior que a cobrança aparece como total negativo, sem travar a montagem', async () => {
    const alvo = await proposta();

    // Montar é incremental: quem lança o desconto antes do item deixa o total
    // negativo por um instante, e travar a escrita por isso tornaria a
    // montagem uma luta. A conferência fica na saída.
    const estado = await agir('item', {
      op: alvo.op,
      propostaId: alvo.propostaId,
      campos: {
        [CAMPO_ITEM.categoria]: 'DESCONTO',
        [CAMPO_ITEM.recorrencia]: 'MENSAL',
        [CAMPO_ITEM.descricao]: 'Desconto lançado antes do item',
        [CAMPO_ITEM.quantidade]: '1',
        [CAMPO_ITEM.valorUnitario]: '-500,00',
      },
    });
    assert.equal(estado.salvo, true);

    const visao = visaoDaProposta(banco(), contexto(alvo.op), alvo.propostaId);
    assert.equal(visao!.totais.mensalCentavos, -50_000);
    assert.ok(visao!.pendencias.includes('total_mensal_negativo' as never));
  });
});

// ---------------------------------------------------------------------------
// Permissões (seção 6.6)
// ---------------------------------------------------------------------------

describe('permissões', () => {
  test('quem vê proposta e não vê preço é recusado nas cinco ações, com a frase do preço', async () => {
    const alvo = await proposta();
    const db = banco();
    // O Comercial tem as três chaves; aqui só o preço é revogado, para
    // alcançar a recusa que nenhum papel semeado produz.
    db.run(
      `DELETE FROM role_permissions WHERE role_id = 'rol_comercial' AND permission_id = 'per_preco_ler'`,
    );
    const semPreco = operador('sem_preco', 'rol_comercial');

    const criacao = await criar({ op: semPreco, leadId: alvo.leadId, titulo: 'Outra' });
    assert.equal(criacao.erro, MENSAGEM_SEM_PRECO);

    for (const qual of ['identidade', 'condicoes', 'item', 'remover'] as const) {
      const estado = await agir(qual, { op: semPreco, propostaId: alvo.propostaId });
      assert.equal(estado.erro, MENSAGEM_SEM_PRECO, `${qual} não cobrou preço`);
    }
  });

  test('quem não vê proposta ouve a frase de proposta, não a de preço', async () => {
    const alvo = await proposta();
    const db = banco();
    db.run(
      `DELETE FROM role_permissions
        WHERE role_id = 'rol_comercial'
          AND permission_id IN ('per_proposta_ler', 'per_proposta_editar')`,
    );
    const semProposta = operador('sem_proposta', 'rol_comercial');

    const estado = await agir('identidade', {
      op: semProposta,
      propostaId: alvo.propostaId,
      campos: { [CAMPO_PROPOSTA.titulo]: 'Tentativa' },
    });

    // Mensagem genérica mandaria a pessoa pedir ao administrador a permissão
    // errada — foi defeito corrigido em `borda-painel.ts` e em `fluxo-cpf.ts`.
    assert.equal(estado.erro, MENSAGEM_SEM_LEITURA_DE_PROPOSTA);
  });

  test('criar proposta sem proposta.ler devolve a frase, e não um erro de servidor', async () => {
    // A tarefa 3.15 pôs `proposta.ler` em `PERMISSOES_EDITAR` (D-248): escrever
    // começa lendo a versão. O caminho da **criação** não passa por
    // `abrirProposta` — nasce na ficha do interessado, pela borda, que confere
    // `proposta.editar` — então sem conferência própria o perfil sem
    // `proposta.ler` sairia da Server Action com a exceção crua, e a pessoa
    // leria um erro de servidor em vez da frase que diz o que lhe falta.
    const alvo = await proposta();
    const db = banco();
    db.run(
      `DELETE FROM role_permissions
        WHERE role_id = 'rol_comercial' AND permission_id = 'per_proposta_ler'`,
    );
    const semLeitura = operador('sem_leitura_criar', 'rol_comercial');

    const criacao = await criar({ op: semLeitura, leadId: alvo.leadId, titulo: 'Outra tentativa' });
    assert.equal(criacao.erro, MENSAGEM_SEM_LEITURA_DE_PROPOSTA);

    // E nada nasceu: a recusa é anterior à escrita.
    const quantas = db.one<{ total: number }>(
      'SELECT COUNT(*) AS total FROM propostas WHERE lead_id = ?',
      [alvo.leadId],
    );
    assert.equal(quantas?.total, 1, 'a proposta recusada foi gravada');
  });

  test('quem lê proposta sem poder editar é recusado com a frase da edição', async () => {
    const alvo = await proposta();
    const db = banco();
    db.run(
      `DELETE FROM role_permissions
        WHERE role_id = 'rol_comercial' AND permission_id = 'per_proposta_editar'`,
    );
    const soLeitura = operador('so_leitura', 'rol_comercial');

    const estado = await agir('condicoes', {
      op: soLeitura,
      propostaId: alvo.propostaId,
      campos: { [CAMPO_CONDICOES.prazoMeses]: '36' },
    });

    assert.equal(estado.erro, MENSAGEM_SEM_EDICAO_DE_PROPOSTA);
    const v = db.one<{ prazo_meses: number | null }>(
      'SELECT prazo_meses FROM proposta_versoes WHERE proposta_id = ? AND atual = 1',
      [alvo.propostaId],
    );
    assert.equal(v!.prazo_meses, null);
  });

  test('o Suporte não abre a proposta nem a lista do cadastro', async () => {
    const alvo = await proposta();
    const suporte = operador('suporte', 'rol_suporte');
    const ctx = contexto(suporte);

    // `proposta.ler` não é do Suporte: a leitura levanta em vez de devolver
    // uma visão vazia, que seria lida como "esta proposta não tem nada".
    assert.throws(() => visaoDaProposta(banco(), ctx, alvo.propostaId));
    assert.throws(() => propostasDoLead(banco(), ctx, alvo.leadId, alvo.organizacao));
  });

  test('sem CSRF nenhuma das quatro ações grava', async () => {
    const alvo = await proposta();

    for (const qual of ['identidade', 'condicoes', 'item', 'remover'] as const) {
      const estado = await agir(qual, {
        op: alvo.op,
        propostaId: alvo.propostaId,
        campos: ITEM_MENSAL,
        csrf: null,
      });
      assert.equal(estado.salvo, undefined, `${qual} gravou sem CSRF`);
      assert.ok(estado.erro);
    }

    const visao = visaoDaProposta(banco(), contexto(alvo.op), alvo.propostaId);
    assert.equal(visao!.itens.length, 0);
    assert.equal(visao!.proposta.titulo, 'Plano Gama 2026');
  });

  test('a sessão da Central não alcança nenhuma das quatro', async () => {
    const alvo = await proposta();
    const dono = cliente(alvo.organizacao);

    for (const qual of ['identidade', 'condicoes', 'item', 'remover'] as const) {
      const estado = await agir(qual, {
        op: dono,
        propostaId: alvo.propostaId,
        campos: ITEM_MENSAL,
      });
      assert.equal(estado.salvo, undefined, `${qual} aceitou sessão de Central`);
      assert.ok(estado.erro);
    }
  });

  test('proposta sem id no formulário não vira escrita às cegas', async () => {
    await proposta();
    const op = operador('sem_id');

    const estado = await agir('identidade', {
      op,
      propostaId: '',
      campos: { [CAMPO_PROPOSTA.titulo]: 'Qualquer' },
    });

    assert.equal(estado.erro, MENSAGEM_PROPOSTA_SEM_IDENTIFICACAO);
  });
});

// ---------------------------------------------------------------------------
// Isolamento entre empresas (seção 8)
// ---------------------------------------------------------------------------

describe('isolamento entre empresas', () => {
  test('id de proposta inventado recebe a mesma resposta de proposta excluída', async () => {
    const alvo = await proposta();

    const estado = await agir('identidade', {
      op: alvo.op,
      propostaId: 'prp_inventado',
      campos: { [CAMPO_PROPOSTA.titulo]: 'Qualquer' },
    });

    // A mesma frase nos dois casos: distinguir contaria quais ids existem.
    assert.equal(estado.erro, MENSAGEM_PROPOSTA_FORA_DE_ALCANCE);
    assert.equal(visaoDaProposta(banco(), contexto(alvo.op), 'prp_inventado'), null);
  });

  test('a lista de propostas de um cadastro não traz a proposta da outra empresa', async () => {
    const umaEmpresa = await proposta();
    const outraEmpresa = await proposta();
    await agir('item', {
      op: umaEmpresa.op,
      propostaId: umaEmpresa.propostaId,
      campos: ITEM_MENSAL,
    });

    const db = banco();
    const ctx = contexto(umaEmpresa.op);

    const daPrimeira = propostasDoLead(db, ctx, umaEmpresa.leadId, umaEmpresa.organizacao);
    assert.equal(daPrimeira.length, 1);
    assert.equal(daPrimeira[0]!.id, umaEmpresa.propostaId);
    assert.equal(daPrimeira[0]!.mensalCentavos, 120_000);

    // O cadastro da outra empresa, consultado com a organização da primeira:
    // nenhuma linha. O filtro é no servidor e em toda consulta.
    const cruzada = propostasDoLead(db, ctx, outraEmpresa.leadId, umaEmpresa.organizacao);
    assert.deepEqual(cruzada, []);
  });

  test('a sessão de uma empresa não lê a proposta de outra nem com o id na mão', async () => {
    const dona = await proposta();
    const outra = await proposta();
    const intrusa = cliente(outra.organizacao);
    const ctx = contexto(intrusa);

    // Sessão de Central não tem escopo FLEX: a leitura levanta antes de
    // qualquer consulta, então nenhum id de proposta é testável de fora.
    assert.throws(() => visaoDaProposta(banco(), ctx, dona.propostaId));
  });

  test('a proposta criada pertence à empresa do lead, e a leitura confirma', async () => {
    const alvo = await proposta();
    const visao = visaoDaProposta(banco(), contexto(alvo.op), alvo.propostaId);

    assert.equal(visao!.empresa.id, alvo.organizacao);
    assert.equal(visao!.lead?.id, alvo.leadId);
    assert.equal(visao!.proposta.organization_id, alvo.organizacao);
  });
});

// ---------------------------------------------------------------------------
// Versão congelada
// ---------------------------------------------------------------------------

describe('versão congelada', () => {
  test('recusa condição e item, e continua aceitando o título', async () => {
    const alvo = await proposta();
    await agir('item', { op: alvo.op, propostaId: alvo.propostaId, campos: ITEM_MENSAL });

    const db = banco();
    db.run(
      `UPDATE proposta_versoes SET congelada_em = ? WHERE proposta_id = ? AND atual = 1`,
      [AGORA, alvo.propostaId],
    );

    const condicao = await agir('condicoes', {
      op: alvo.op,
      propostaId: alvo.propostaId,
      campos: { [CAMPO_CONDICOES.prazoMeses]: '36' },
    });
    assert.equal(condicao.erro, mensagemRecusaProposta('versao_congelada'));

    const item = await agir('item', {
      op: alvo.op,
      propostaId: alvo.propostaId,
      campos: ITEM_MENSAL,
    });
    assert.equal(item.erro, mensagemRecusaProposta('versao_congelada'));

    // O título continua: o que foi apresentado é a versão, e corrigir erro de
    // digitação no título não muda isso.
    const titulo = await agir('identidade', {
      op: alvo.op,
      propostaId: alvo.propostaId,
      campos: { [CAMPO_PROPOSTA.titulo]: 'Plano Gama 2026, versão final' },
    });
    assert.equal(titulo.salvo, true);
  });
});

// ---------------------------------------------------------------------------
// Ciclo da versão (tarefa 3.12)
// ---------------------------------------------------------------------------

/** Proposta montada ao ponto de poder ser enviada, pelo caminho das telas. */
async function prontaParaEnviar(validaAte: string | null = '2026-12-31') {
  const alvo = await proposta();
  const condicoes = await agir('condicoes', {
    op: alvo.op,
    propostaId: alvo.propostaId,
    campos: {
      [CAMPO_CONDICOES.prazoMeses]: '24',
      [CAMPO_CONDICOES.diaVencimento]: '10',
      [CAMPO_CONDICOES.escopo]: 'Plataforma de leilões judiciais, com dois ambientes.',
      [CAMPO_CONDICOES.validaAte]: validaAte ?? '',
    },
  });
  assert.equal(condicoes.salvo, true, `a massa não gravou as condições: ${String(condicoes.erro)}`);
  const item = await agir('item', {
    op: alvo.op,
    propostaId: alvo.propostaId,
    campos: ITEM_MENSAL,
  });
  assert.equal(item.salvo, true, `a massa não gravou o item: ${String(item.erro)}`);
  return alvo;
}

describe('ciclo da proposta pela tela', () => {
  test('envia: congela a versão, registra autor e data, e diz que nada foi liberado', async () => {
    const alvo = await prontaParaEnviar();

    const estado = await agir('enviar', { op: alvo.op, propostaId: alvo.propostaId });

    assert.equal(estado.salvo, true, String(estado.erro));
    // A frase de consequência é parte da entrega: sem ela a tela deixaria supor
    // que enviar contratou algo.
    assert.match(String(estado.observacao), /Nada foi contratado/i);
    assert.match(String(estado.observacao), /acesso ao sistema de leilões/i);

    const db = banco();
    const linha = db.one<{
      status: string;
      congelada_em: string | null;
      enviada_por_user_id: string | null;
      enviada_por_nome: string | null;
      documento_storage_chave: string | null;
      documento_sha256: string | null;
    }>(
      `SELECT p.status, v.congelada_em, v.enviada_por_user_id, v.enviada_por_nome,
              v.documento_storage_chave, v.documento_sha256
         FROM propostas p
         JOIN proposta_versoes v ON v.proposta_id = p.id AND v.atual = 1
        WHERE p.id = ?`,
      [alvo.propostaId],
    );
    assert.equal(linha!.status, 'ENVIADA');
    assert.ok(linha!.congelada_em);
    assert.equal(linha!.enviada_por_user_id, alvo.op.userId);
    assert.ok(linha!.enviada_por_nome);
    // O documento da versão apresentada (3.12b) também pelo caminho de
    // verdade: aqui quem monta a porta de armazenamento é o contexto real da
    // ação de servidor, e não o teste.
    assert.ok(linha!.documento_storage_chave?.includes('/propostas/'));
    assert.equal(linha!.documento_sha256?.length, 64);

    // Enviar não muda a etapa do cadastro nem o estado da empresa.
    const lead = db.one<{ status: string }>('SELECT status FROM leads WHERE id = ?', [alvo.leadId]);
    assert.equal(lead!.status, 'NEGOCIACAO');
    const org = db.one<{ status: string }>('SELECT status FROM organizations WHERE id = ?', [
      alvo.organizacao,
    ]);
    assert.equal(org!.status, 'PROSPECT');
  });

  test('proposta com pendência não é enviada, e a tela diz onde olhar', async () => {
    const alvo = await proposta();

    const estado = await agir('enviar', { op: alvo.op, propostaId: alvo.propostaId });

    assert.equal(estado.salvo, undefined);
    assert.equal(estado.erro, mensagemRecusaProposta('montagem_pendente'));
    const db = banco();
    const linha = db.one<{ status: string; congelada_em: string | null }>(
      `SELECT p.status, v.congelada_em FROM propostas p
         JOIN proposta_versoes v ON v.proposta_id = p.id AND v.atual = 1
        WHERE p.id = ?`,
      [alvo.propostaId],
    );
    assert.equal(linha!.status, 'RASCUNHO');
    assert.equal(linha!.congelada_em, null);
  });

  test('aceite registra o sim e não libera acesso nenhum', async () => {
    const alvo = await prontaParaEnviar();
    await agir('enviar', { op: alvo.op, propostaId: alvo.propostaId });

    const estado = await agir('decidir', {
      op: alvo.op,
      propostaId: alvo.propostaId,
      campos: { [CAMPO_CICLO.decisao]: 'ACEITA' },
    });

    assert.equal(estado.salvo, true, String(estado.erro));
    assert.match(String(estado.observacao), /Contrato, assinatura e liberação de acesso/i);

    const db = banco();
    const linha = db.one<{ status: string; decisao: string; nome: string | null }>(
      `SELECT p.status, v.decisao, v.decidida_por_nome AS nome FROM propostas p
         JOIN proposta_versoes v ON v.proposta_id = p.id AND v.atual = 1
        WHERE p.id = ?`,
      [alvo.propostaId],
    );
    assert.equal(linha!.status, 'ACEITA');
    assert.equal(linha!.decisao, 'ACEITA');
    assert.ok(linha!.nome);

    const org = db.one<{ status: string }>('SELECT status FROM organizations WHERE id = ?', [
      alvo.organizacao,
    ]);
    assert.equal(org!.status, 'PROSPECT');
    const transicoes = db.one<{ total: number }>(
      'SELECT COUNT(*) AS total FROM organization_status_transicoes WHERE organization_id = ?',
      [alvo.organizacao],
    );
    assert.equal(transicoes!.total, 0);
  });

  test('recusa sem motivo volta o aviso no campo do motivo', async () => {
    const alvo = await prontaParaEnviar();
    await agir('enviar', { op: alvo.op, propostaId: alvo.propostaId });

    const estado = await agir('decidir', {
      op: alvo.op,
      propostaId: alvo.propostaId,
      campos: { [CAMPO_CICLO.decisao]: 'RECUSADA', [CAMPO_CICLO.motivo]: '' },
    });

    assert.equal(estado.salvo, undefined);
    assert.equal(
      estado.campos?.[CAMPO_CICLO.motivo],
      mensagemRecusaProposta('decisao_motivo_obrigatorio'),
    );
  });

  /**
   * Aqui só a recusa. O caminho em que a expiração **passa** mora em
   * `tests/propostas/ciclo.test.ts`, que injeta o relógio: nesta borda o
   * relógio é o do sistema, e não há como fazer uma data futura virar passado.
   * Antedatar a validade no banco também não serve — a versão congelada é
   * imutável, e o gatilho de 013 recusa, o que é justamente o certo.
   */
  test('expiração é recusada enquanto a validade não passa', async () => {
    const alvo = await prontaParaEnviar('2099-12-31');
    await agir('enviar', { op: alvo.op, propostaId: alvo.propostaId });

    const estado = await agir('decidir', {
      op: alvo.op,
      propostaId: alvo.propostaId,
      campos: { [CAMPO_CICLO.decisao]: 'EXPIRADA' },
    });

    // Mensagem geral, e não aviso no campo: `decisao` é campo escondido, que
    // cada botão preenche — aviso pendurado nele ninguém veria.
    assert.equal(estado.erro, mensagemRecusaProposta('validade_nao_vencida'));
    assert.equal(estado.campos, undefined);
    const linha = banco().one<{ status: string }>('SELECT status FROM propostas WHERE id = ?', [
      alvo.propostaId,
    ]);
    assert.equal(linha!.status, 'ENVIADA');
  });

  test('revisão abre a versão 2 com os itens da 1, e a 1 fica inteira', async () => {
    const alvo = await prontaParaEnviar();
    await agir('enviar', { op: alvo.op, propostaId: alvo.propostaId });
    await agir('decidir', {
      op: alvo.op,
      propostaId: alvo.propostaId,
      campos: { [CAMPO_CICLO.decisao]: 'RECUSADA', [CAMPO_CICLO.motivo]: 'Preço' },
    });

    const estado = await agir('revisar', { op: alvo.op, propostaId: alvo.propostaId });
    assert.equal(estado.salvo, true, String(estado.erro));

    const visao = visaoDaProposta(banco(), contexto(alvo.op), alvo.propostaId);
    assert.ok(visao);
    assert.equal(visao.proposta.status, 'RASCUNHO');
    assert.equal(visao.versao?.numero, 2);
    assert.equal(visao.versao?.congelada_em, null);
    assert.equal(visao.versao?.prazo_meses, 24);
    // Validade não é herdada: a nova versão nasceria vencida.
    assert.equal(visao.versao?.valida_ate, null);
    assert.equal(visao.itens.length, 1);
    assert.equal(visao.totais.mensalCentavos, 120_000);
    // A versão 1 aparece no histórico, com a decisão dela.
    assert.equal(visao.anteriores.length, 1);
    assert.equal(visao.anteriores[0]?.numero, 1);
    assert.equal(visao.anteriores[0]?.decisao, 'RECUSADA');
    // E o painel do ciclo já fala da versão 2, sem envio e sem decisão.
    assert.equal(visao.ciclo?.numero, 2);
    assert.equal(visao.ciclo?.enviadaEm, null);
    assert.equal(visao.ciclo?.decisao, null);

    // Com a versão aberta de novo, condição e item voltam a ser editáveis.
    const condicao = await agir('condicoes', {
      op: alvo.op,
      propostaId: alvo.propostaId,
      campos: { [CAMPO_CONDICOES.prazoMeses]: '36' },
    });
    assert.equal(condicao.salvo, true, String(condicao.erro));
  });

  test('proposta aceita não se revisa pela tela', async () => {
    const alvo = await prontaParaEnviar();
    await agir('enviar', { op: alvo.op, propostaId: alvo.propostaId });
    await agir('decidir', {
      op: alvo.op,
      propostaId: alvo.propostaId,
      campos: { [CAMPO_CICLO.decisao]: 'ACEITA' },
    });

    const estado = await agir('revisar', { op: alvo.op, propostaId: alvo.propostaId });
    assert.equal(estado.erro, mensagemRecusaProposta('proposta_aceita'));
    const versoes = banco().one<{ total: number }>(
      'SELECT COUNT(*) AS total FROM proposta_versoes WHERE proposta_id = ?',
      [alvo.propostaId],
    );
    assert.equal(versoes!.total, 1);
  });

  test('a visão do ciclo traz quem apresentou e a resposta, para o painel', async () => {
    const alvo = await prontaParaEnviar();
    await agir('enviar', { op: alvo.op, propostaId: alvo.propostaId });
    await agir('decidir', {
      op: alvo.op,
      propostaId: alvo.propostaId,
      campos: { [CAMPO_CICLO.decisao]: 'RECUSADA', [CAMPO_CICLO.motivo]: 'Orçamento de 2027' },
    });

    const visao = visaoDaProposta(banco(), contexto(alvo.op), alvo.propostaId);
    assert.ok(visao?.ciclo);
    assert.ok(visao.ciclo.enviadaEm);
    assert.ok(visao.ciclo.enviadaPorNome);
    assert.equal(visao.ciclo.decisao, 'RECUSADA');
    assert.equal(visao.ciclo.decisaoMotivo, 'Orçamento de 2027');
    assert.ok(visao.ciclo.decididaPorNome);
    assert.ok(visao.ciclo.congeladaEm);
  });

  test('sem CSRF nenhuma das três passa', async () => {
    const alvo = await prontaParaEnviar();

    for (const qual of ['enviar', 'decidir', 'revisar'] as const) {
      const estado = await agir(qual, {
        op: alvo.op,
        propostaId: alvo.propostaId,
        campos: { [CAMPO_CICLO.decisao]: 'ACEITA' },
        csrf: null,
      });
      assert.equal(estado.salvo, undefined, `${qual} passou sem CSRF`);
      assert.ok(estado.erro, `${qual} não explicou a recusa`);
    }
    const linha = banco().one<{ status: string }>('SELECT status FROM propostas WHERE id = ?', [
      alvo.propostaId,
    ]);
    assert.equal(linha!.status, 'RASCUNHO');
  });

  test('sessão da Central não movimenta o ciclo de proposta nenhuma', async () => {
    const alvo = await prontaParaEnviar();
    await agir('enviar', { op: alvo.op, propostaId: alvo.propostaId });

    // Cookie de cliente não é cookie de Painel, e o alvo é a proposta da
    // **própria** empresa dessa sessão: nem assim ela decide. Decidir proposta
    // é ato da Flex, e o aceite do cliente é a assinatura do contrato (3.14).
    const sessaoDaEmpresa = cliente(alvo.organizacao);
    const negada = await agir('decidir', {
      op: sessaoDaEmpresa,
      propostaId: alvo.propostaId,
      campos: { [CAMPO_CICLO.decisao]: 'ACEITA' },
    });
    assert.equal(negada.salvo, undefined);
    assert.ok(negada.erro);
    const linha = banco().one<{ status: string }>('SELECT status FROM propostas WHERE id = ?', [
      alvo.propostaId,
    ]);
    assert.equal(linha!.status, 'ENVIADA');
  });

  test('quem vê proposta e não vê preço não movimenta o ciclo', async () => {
    const alvo = await prontaParaEnviar();
    banco().run(
      "DELETE FROM role_permissions WHERE role_id = 'rol_comercial' AND permission_id = 'per_preco_ler'",
    );
    const comercial = operador(`comercial_${sequencia}`, 'rol_comercial');

    for (const qual of ['enviar', 'decidir', 'revisar'] as const) {
      const estado = await agir(qual, {
        op: comercial,
        propostaId: alvo.propostaId,
        campos: { [CAMPO_CICLO.decisao]: 'ACEITA' },
      });
      assert.equal(estado.erro, MENSAGEM_SEM_PRECO, `${qual} não cobrou preço.ler`);
    }
  });
});
