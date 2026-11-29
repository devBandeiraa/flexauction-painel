/**
 * Migração 021_financeiro — assinatura, fatura, itens, pagamento, cartão
 * tokenizado e tentativas de cobrança.
 *
 * O que estes testes cobram são as garantias que o banco dá sozinho, porque
 * sobrevivem a qualquer defeito de aplicação:
 *
 *  - **nenhuma coluna guarda número de cartão ou CVV**, e o campo do token
 *    recusa qualquer valor com 13 dígitos seguidos — o menor PAN que existe;
 *  - assinatura só nasce de contrato `ATIVO` da **mesma** empresa: é o que
 *    garante que cadastro não gera cobrança (seções 2, 5.5 e 7);
 *  - fatura abre com itens e com total igual à soma deles, e item de fatura
 *    apresentada não muda;
 *  - `valor_pago_centavos` da fatura é a soma dos pagamentos que abatem, e o
 *    banco recusa qualquer outro número;
 *  - pagamento não excede o que a fatura cobra, não se apaga e não volta de
 *    estorno; lançamento manual exige justificativa e autor;
 *  - tentativa de cobrança é histórico: não se reescreve nem se apaga;
 *  - nenhum filho pertence à empresa errada, e as listas de `CHECK` são as de
 *    `lib/dominio/financeiro.ts`.
 */
import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { bancoMigrado } from '../ajuda/banco.ts';
import type { Banco } from '../../lib/db/driver.ts';
import {
  MEIOS_PAGAMENTO,
  ORIGENS_PAGAMENTO,
  RESULTADOS_TENTATIVA,
  STATUS_ASSINATURA,
  STATUS_CARTAO,
  STATUS_FATURA,
  STATUS_PAGAMENTO,
  TIPOS_RECEITA,
} from '../../lib/dominio/financeiro.ts';
import { PERIODICIDADES_PAGAMENTO } from '../../lib/dominio/proposta.ts';
import { TABELAS_MULTI_TENANT } from '../../lib/db/repositorio.ts';

const AGORA = '2026-11-28T12:00:00.000Z';
const DEPOIS = '2026-11-28T13:00:00.000Z';
const MAIS_TARDE = '2026-11-28T14:00:00.000Z';
const SQL = readFileSync('migrations/021_financeiro.sql', 'utf8');

const TABELAS_NOVAS = [
  'subscriptions',
  'invoices',
  'invoice_itens',
  'payments',
  'payment_method_tokens',
  'cobranca_tentativas',
] as const;

const HASH = 'a'.repeat(64);

type Campos = Record<string, string | number | null | undefined>;

function inserir(db: Banco, tabela: string, campos: Campos): void {
  const nomes = Object.keys(campos).filter((n) => campos[n] !== undefined);
  db.run(
    `INSERT INTO ${tabela} (${nomes.join(', ')}) VALUES (${nomes.map(() => '?').join(', ')})`,
    nomes.map((n) => campos[n] ?? null),
  );
}

function colunas(db: Banco, tabela: string): string[] {
  return db
    .query<{ name: string }>('SELECT name FROM pragma_table_info(?)', [tabela])
    .map((l) => l.name);
}

/**
 * Duas empresas, cada uma com um contrato `ATIVO` montado pelo caminho que o
 * banco aceita: proposta congelada e aceita, versão de contrato congelada,
 * enviada e sem exigência de aceite, vigência iniciada.
 */
function bancoBase(): Banco {
  const db = bancoMigrado();
  inserir(db, 'users', {
    id: 'usr_flex',
    escopo: 'FLEX',
    nome: 'Bruno Financeiro',
    email: 'bruno@flex.test',
    senha_hash: 'h',
    criado_em: AGORA,
    atualizado_em: AGORA,
  });
  inserir(db, 'memberships', {
    id: 'mbr_flex',
    user_id: 'usr_flex',
    organization_id: null,
    role_id: 'rol_comercial',
    criado_em: AGORA,
    atualizado_em: AGORA,
  });

  for (const [org, lead, cnpj, prp, pvr, ctr, cvr] of [
    ['org_a', 'led_a', '11111111000191', 'prp_a', 'pvr_a', 'ctr_a', 'cvr_a'],
    ['org_b', 'led_b', '22222222000180', 'prp_b', 'pvr_b', 'ctr_b', 'cvr_b'],
  ] as const) {
    inserir(db, 'organizations', {
      id: org,
      razao_social: `Empresa ${org}`,
      cnpj,
      status: 'PROSPECT',
      status_em: AGORA,
      criado_em: AGORA,
      atualizado_em: AGORA,
    });
    inserir(db, 'leads', {
      id: lead,
      organization_id: org,
      protocolo: `FX-2026-${org.toUpperCase()}`,
      status: 'NEGOCIACAO',
      status_em: AGORA,
      enviado_em: AGORA,
      razao_social: `Empresa ${org}`,
      cnpj,
      criado_em: AGORA,
      atualizado_em: AGORA,
    });
    inserir(db, 'propostas', {
      id: prp,
      organization_id: org,
      lead_id: lead,
      codigo: `PROP-2026-${org.toUpperCase()}`,
      titulo: 'Plataforma de leilões',
      status: 'RASCUNHO',
      status_em: AGORA,
      criado_em: AGORA,
      atualizado_em: AGORA,
    });
    inserir(db, 'proposta_versoes', {
      id: pvr,
      organization_id: org,
      proposta_id: prp,
      numero: 1,
      atual: 1,
      prazo_meses: 12,
      pagamento_periodicidade: 'MENSAL',
      pagamento_dia_vencimento: 10,
      escopo: 'Leilão eletrônico.',
      criado_em: AGORA,
      atualizado_em: AGORA,
    });
    db.run(
      'UPDATE proposta_versoes SET congelada_em = ?, documento_storage_chave = ?,' +
        ' documento_storage_adaptador = ?, documento_sha256 = ?, documento_gerado_em = ?,' +
        ' atualizado_em = ? WHERE id = ?',
      [DEPOIS, `propostas/${pvr}.html`, 'local', HASH, DEPOIS, DEPOIS, pvr],
    );
    db.run('UPDATE proposta_versoes SET enviada_em = ? WHERE id = ?', [DEPOIS, pvr]);
    db.run('UPDATE proposta_versoes SET decisao = ?, decidida_em = ? WHERE id = ?', [
      'ACEITA',
      DEPOIS,
      pvr,
    ]);

    inserir(db, 'contratos', {
      id: ctr,
      organization_id: org,
      proposta_id: prp,
      codigo: `CTR-2026-${org.toUpperCase()}`,
      titulo: 'Contrato de licença e serviços',
      status: 'RASCUNHO',
      status_em: AGORA,
      criado_por_user_id: 'usr_flex',
      criado_em: AGORA,
      atualizado_em: AGORA,
    });
    inserir(db, 'contrato_versoes', {
      id: cvr,
      organization_id: org,
      contrato_id: ctr,
      numero: 1,
      atual: 1,
      tipo: 'ORIGINAL',
      proposta_versao_id: pvr,
      prazo_meses: 12,
      pagamento_periodicidade: 'MENSAL',
      pagamento_dia_vencimento: 10,
      escopo: 'Leilão eletrônico.',
      exige_aceite: 0,
      criado_em: AGORA,
      atualizado_em: AGORA,
    });
    db.run(
      'UPDATE contrato_versoes SET congelada_em = ?, documento_storage_chave = ?,' +
        ' documento_storage_adaptador = ?, documento_sha256 = ?, documento_gerado_em = ?,' +
        ' atualizado_em = ? WHERE id = ?',
      [DEPOIS, `contratos/${cvr}.html`, 'local', HASH, DEPOIS, DEPOIS, cvr],
    );
    db.run('UPDATE contrato_versoes SET enviada_em = ? WHERE id = ?', [DEPOIS, cvr]);
    db.run(
      'UPDATE contratos SET status = ?, status_em = ?, vigencia_inicio_em = ? WHERE id = ?',
      ['ATIVO', DEPOIS, '2026-12-01', ctr],
    );
  }
  return db;
}

function comAssinatura(db: Banco, extras: Campos = {}): string {
  const id = String(extras.id ?? 'sub_a');
  inserir(db, 'subscriptions', {
    id,
    organization_id: 'org_a',
    contrato_id: 'ctr_a',
    contrato_versao_id: 'cvr_a',
    codigo: `ASS-2026-${id.toUpperCase()}`,
    status: 'PENDENTE',
    status_em: AGORA,
    periodicidade: 'MENSAL',
    dia_vencimento: 10,
    valor_mensal_centavos: 250_000,
    inicio_em: '2026-12-01',
    criado_por_user_id: 'usr_flex',
    criado_em: AGORA,
    atualizado_em: AGORA,
    ...extras,
  });
  return id;
}

/** Ativa a assinatura pelo caminho que o gatilho aceita. */
function ativarAssinatura(db: Banco, id = 'sub_a'): void {
  db.run(
    'UPDATE subscriptions SET status = ?, status_em = ?, proxima_competencia = ? WHERE id = ?',
    ['ATIVA', DEPOIS, '2026-12', id],
  );
}

function comFatura(db: Banco, extras: Campos = {}): string {
  const id = String(extras.id ?? 'inv_a');
  inserir(db, 'invoices', {
    id,
    organization_id: 'org_a',
    subscription_id: 'sub_a',
    numero: `FAT-2026-${id.toUpperCase()}`,
    competencia: '2026-12',
    status: 'RASCUNHO',
    status_em: AGORA,
    vencimento_em: '2026-12-10',
    valor_total_centavos: 250_000,
    criado_por_user_id: 'usr_flex',
    criado_em: AGORA,
    atualizado_em: AGORA,
    ...extras,
  });
  return id;
}

function comItem(db: Banco, fatura = 'inv_a', extras: Campos = {}): void {
  inserir(db, 'invoice_itens', {
    id: `iit_${fatura}`,
    organization_id: 'org_a',
    invoice_id: fatura,
    ordem: 1,
    descricao: 'Mensalidade da plataforma',
    tipo_receita: 'MENSALIDADE',
    quantidade: 1,
    valor_unitario_centavos: 250_000,
    criado_em: AGORA,
    ...extras,
  });
}

function abrirFatura(db: Banco, fatura = 'inv_a'): void {
  db.run('UPDATE invoices SET status = ?, status_em = ?, aberta_em = ? WHERE id = ?', [
    'ABERTA',
    DEPOIS,
    DEPOIS,
    fatura,
  ]);
}

/** Uma fatura aberta da empresa A, com item e total conferidos. */
function faturaAberta(db: Banco): void {
  comAssinatura(db);
  ativarAssinatura(db);
  comFatura(db);
  comItem(db);
  abrirFatura(db);
}

function comCartao(db: Banco, extras: Campos = {}): string {
  const id = String(extras.id ?? 'pmt_a');
  inserir(db, 'payment_method_tokens', {
    id,
    organization_id: 'org_a',
    token: `tok_dev_${id}`,
    ultimos_digitos: '4242',
    bandeira: 'DEV',
    principal: 1,
    status: 'ATIVO',
    criado_em: AGORA,
    atualizado_em: AGORA,
    ...extras,
  });
  return id;
}

function comPagamento(db: Banco, extras: Campos = {}): string {
  const id = String(extras.id ?? 'pay_a');
  inserir(db, 'payments', {
    id,
    organization_id: 'org_a',
    invoice_id: 'inv_a',
    status: 'RECEBIDO',
    valor_centavos: 250_000,
    meio: 'PIX',
    origem: 'GATEWAY',
    gateway_pagamento_id: `pay_dev_${id}`,
    recebido_em: MAIS_TARDE,
    criado_em: MAIS_TARDE,
    atualizado_em: MAIS_TARDE,
    ...extras,
  });
  return id;
}

describe('021_financeiro — nada de número de cartão nem de CVV', () => {
  test('nenhuma coluna de nenhuma tabela nova tem nome de dado sensível de cartão', () => {
    const db = bancoMigrado();
    const proibido =
      /(cvv|cvc|cvv2|^pan$|numero_?cartao|cartao_?numero|card_?number|codigo_?seguranca|security_?code|titular)/i;
    for (const tabela of TABELAS_NOVAS) {
      for (const coluna of colunas(db, tabela)) {
        assert.ok(
          !proibido.test(coluna),
          `a coluna ${tabela}.${coluna} tem nome de dado sensível de cartão`,
        );
      }
    }
  });

  test('os últimos dígitos são exatamente quatro dígitos', () => {
    const db = bancoBase();
    assert.throws(() => comCartao(db, { ultimos_digitos: '424242' }), /CHECK/);
    assert.throws(() => comCartao(db, { id: 'pmt_x', ultimos_digitos: '42a2' }), /CHECK/);
    comCartao(db);
  });

  test('o campo do token recusa PAN, inclusive com espaço, hífen e ponto', () => {
    const db = bancoBase();
    // Um PAN de 16 dígitos tentando se esconder no campo do token.
    assert.throws(() => comCartao(db, { token: '4111111111111111' }), /CHECK/);
    // E um PAN de 13, que é o menor que existe.
    assert.throws(() => comCartao(db, { id: 'pmt_y', token: '4111111111111' }), /CHECK/);
    // Como gente escreve cartão: em grupos. A primeira versão do CHECK exigia
    // dígitos contíguos e deixava estes três entrarem — achado da revisão.
    assert.throws(() => comCartao(db, { id: 'pmt_1', token: '4111 1111 1111 1111' }), /CHECK/);
    assert.throws(() => comCartao(db, { id: 'pmt_2', token: '4111-1111-1111-1111' }), /CHECK/);
    assert.throws(() => comCartao(db, { id: 'pmt_3', token: '4111.1111.1111.1111' }), /CHECK/);
    // Token opaco de verdade passa.
    comCartao(db, { id: 'pmt_z', token: 'tok_dev_9f2a1c', principal: 0 });
  });

  test('apelido, bandeira e id do cliente também recusam PAN, e apelido recusa CVV', () => {
    const db = bancoBase();
    assert.throws(
      () => comCartao(db, { id: 'pmt_1', token: 'tok_1', apelido: '4111 1111 1111 1111' }),
      /CHECK/,
    );
    // Três ou quatro dígitos sozinhos no apelido é a cara de um CVV.
    assert.throws(() => comCartao(db, { id: 'pmt_2', token: 'tok_2', apelido: '123' }), /CHECK/);
    assert.throws(() => comCartao(db, { id: 'pmt_3', token: 'tok_3', apelido: '1234' }), /CHECK/);
    assert.throws(
      () => comCartao(db, { id: 'pmt_4', token: 'tok_4', bandeira: '4111111111111' }),
      /CHECK/,
    );
    assert.throws(
      () =>
        comCartao(db, { id: 'pmt_5', token: 'tok_5', gateway_cliente_id: '4111111111111111' }),
      /CHECK/,
    );
    // Apelido de gente passa.
    comCartao(db, { id: 'pmt_ok', token: 'tok_ok', apelido: 'Cartão do financeiro' });
  });

  test('o texto livre do financeiro também recusa PAN (migração 103)', () => {
    // Achado da revisão do portão da fase 5: `payments.justificativa` e
    // `invoice_itens.descricao` são texto que gente digita e que vai cru para a
    // trilha append-only. A 021 travava só os campos do cartão; a 103 põe o
    // mesmo critério — 13 dígitos contíguos, tirados espaço, hífen e ponto —
    // nos campos de texto livre, por gatilho.
    const db = bancoBase();
    faturaAberta(db);

    assert.throws(
      () =>
        comPagamento(db, {
          id: 'pay_pan',
          origem: 'MANUAL',
          gateway_pagamento_id: null,
          registrado_por_user_id: 'usr_flex',
          justificativa: 'Deposito do cartao 4111 1111 1111 1111 conferido no extrato.',
        }),
      /numero de cartao/,
    );

    const db2 = bancoBase();
    comAssinatura(db2);
    comFatura(db2);
    assert.throws(
      () => comItem(db2, 'inv_a', { id: 'iit_pan', descricao: 'Avulsa ref. 4111111111111' }),
      /numero de cartao/,
    );

    // Texto de gente, com número curto, continua passando.
    comItem(db2, 'inv_a', { id: 'iit_ok', descricao: 'Avulsa ref. pedido 4821' });
  });

  test('cartão fora de uso não cobra: principal exige status ATIVO', () => {
    const db = bancoBase();
    assert.throws(
      () => comCartao(db, { principal: 1, status: 'REMOVIDO', removido_em: DEPOIS }),
      /CHECK/,
    );
  });

  test('a empresa mantém no máximo dois cartões ativos', () => {
    const db = bancoBase();
    comCartao(db, { id: 'pmt_1', token: 'tok_dev_1', principal: 1 });
    comCartao(db, { id: 'pmt_2', token: 'tok_dev_2', principal: 0 });
    assert.throws(
      () => comCartao(db, { id: 'pmt_3', token: 'tok_dev_3', principal: 0 }),
      /no maximo dois cartoes ativos/,
    );
    // Removido abre vaga.
    db.run('UPDATE payment_method_tokens SET status = ?, removido_em = ?, principal = 0 WHERE id = ?', [
      'REMOVIDO',
      DEPOIS,
      'pmt_2',
    ]);
    comCartao(db, { id: 'pmt_3', token: 'tok_dev_3', principal: 0 });
  });

  test('cartão removido não volta, e o token de um cartão não muda', () => {
    const db = bancoBase();
    comCartao(db, { id: 'pmt_1', token: 'tok_dev_1', principal: 0 });
    db.run('UPDATE payment_method_tokens SET status = ?, removido_em = ? WHERE id = ?', [
      'REMOVIDO',
      DEPOIS,
      'pmt_1',
    ]);
    assert.throws(
      () =>
        db.run('UPDATE payment_method_tokens SET status = ?, removido_em = NULL WHERE id = ?', [
          'ATIVO',
          'pmt_1',
        ]),
      /cartao removido nao volta/,
    );
    assert.throws(
      () =>
        db.run('UPDATE payment_method_tokens SET token = ? WHERE id = ?', [
          'tok_dev_outro',
          'pmt_1',
        ]),
      /token de um cartao nao muda/,
    );
  });

  test('um só cartão principal por empresa, e cada empresa tem o seu', () => {
    const db = bancoBase();
    comCartao(db, { id: 'pmt_1', token: 'tok_dev_1', principal: 1 });
    assert.throws(
      () => comCartao(db, { id: 'pmt_2', token: 'tok_dev_2', principal: 1 }),
      /UNIQUE/,
    );
    comCartao(db, { id: 'pmt_b', organization_id: 'org_b', token: 'tok_dev_b', principal: 1 });
  });
});

describe('021_financeiro — assinatura só nasce de contrato ATIVO', () => {
  test('contrato ATIVO da mesma empresa gera assinatura', () => {
    const db = bancoBase();
    comAssinatura(db);
    assert.equal(
      db.query<{ status: string }>('SELECT status FROM subscriptions WHERE id = ?', ['sub_a'])[0]
        ?.status,
      'PENDENTE',
    );
  });

  test('cadastro não gera cobrança: sem contrato ATIVO não há assinatura', () => {
    const db = bancoBase();
    // Um segundo contrato da mesma empresa, parado em rascunho — que é o
    // estado de quem acabou de se cadastrar e ainda não contratou nada.
    inserir(db, 'contratos', {
      id: 'ctr_rascunho',
      organization_id: 'org_a',
      // Sem proposta: `contratos.proposta_id` é único, e a de org_a já está
      // presa ao contrato vigente. A versão continua nascendo da versão de
      // proposta aceita, que é o que 014 exige.
      proposta_id: null,
      codigo: 'CTR-2026-RASCUNHO',
      titulo: 'Contrato em negociação',
      status: 'RASCUNHO',
      status_em: AGORA,
      criado_por_user_id: 'usr_flex',
      criado_em: AGORA,
      atualizado_em: AGORA,
    });
    inserir(db, 'contrato_versoes', {
      id: 'cvr_rascunho',
      organization_id: 'org_a',
      contrato_id: 'ctr_rascunho',
      numero: 1,
      atual: 1,
      tipo: 'ORIGINAL',
      proposta_versao_id: 'pvr_a',
      pagamento_periodicidade: 'MENSAL',
      pagamento_dia_vencimento: 10,
      criado_em: AGORA,
      atualizado_em: AGORA,
    });
    assert.throws(
      () =>
        comAssinatura(db, {
          id: 'sub_r',
          contrato_id: 'ctr_rascunho',
          contrato_versao_id: 'cvr_rascunho',
        }),
      /contrato ATIVO/,
    );
  });

  test('o contrato de outra empresa não serve', () => {
    const db = bancoBase();
    assert.throws(
      () => comAssinatura(db, { contrato_id: 'ctr_b', contrato_versao_id: 'cvr_b' }),
      /FOREIGN KEY|contrato ATIVO/,
    );
  });

  test('a versão tem de ser do contrato apontado', () => {
    const db = bancoBase();
    assert.throws(() => comAssinatura(db, { contrato_versao_id: 'cvr_b' }), /FOREIGN KEY/);
  });

  test('assinatura nasce PENDENTE', () => {
    const db = bancoBase();
    assert.throws(
      () => comAssinatura(db, { status: 'ATIVA', proxima_competencia: '2026-12' }),
      /nasce PENDENTE/,
    );
  });

  test('uma assinatura viva por contrato; cancelada abre vaga', () => {
    const db = bancoBase();
    comAssinatura(db, { id: 'sub_1' });
    assert.throws(() => comAssinatura(db, { id: 'sub_2' }), /UNIQUE/);
    db.run(
      'UPDATE subscriptions SET status = ?, status_em = ?, cancelado_em = ?,' +
        ' cancelamento_motivo = ? WHERE id = ?',
      ['CANCELADA', DEPOIS, DEPOIS, 'Cliente desistiu da contratação.', 'sub_1'],
    );
    comAssinatura(db, { id: 'sub_2' });
  });

  test('assinatura que cobra sabe de que competência cobrar e não tem cancelamento', () => {
    const db = bancoBase();
    comAssinatura(db);
    assert.throws(
      () =>
        db.run('UPDATE subscriptions SET status = ?, status_em = ? WHERE id = ?', [
          'ATIVA',
          DEPOIS,
          'sub_a',
        ]),
      /CHECK/,
    );
    ativarAssinatura(db);
  });

  test('transição de assinatura segue a seção 7, e terminal é terminal', () => {
    const db = bancoBase();
    comAssinatura(db);
    // PENDENTE não vai direto para EM_ATRASO.
    assert.throws(
      () =>
        db.run(
          'UPDATE subscriptions SET status = ?, status_em = ?, proxima_competencia = ? WHERE id = ?',
          ['EM_ATRASO', DEPOIS, '2026-12', 'sub_a'],
        ),
      /transicao de assinatura nao permitida/,
    );
    ativarAssinatura(db);
    db.run('UPDATE subscriptions SET status = ?, status_em = ?, encerrado_em = ? WHERE id = ?', [
      'ENCERRADA',
      MAIS_TARDE,
      MAIS_TARDE,
      'sub_a',
    ]);
    assert.throws(
      () =>
        db.run(
          'UPDATE subscriptions SET status = ?, status_em = ?, encerrado_em = NULL WHERE id = ?',
          ['ATIVA', '2026-11-28T15:00:00.000Z', 'sub_a'],
        ),
      /transicao de assinatura nao permitida/,
    );
  });

  test('cancelamento vem com motivo, e a data de estado anda para frente', () => {
    const db = bancoBase();
    comAssinatura(db);
    assert.throws(
      () =>
        db.run('UPDATE subscriptions SET status = ?, status_em = ?, cancelado_em = ? WHERE id = ?', [
          'CANCELADA',
          DEPOIS,
          DEPOIS,
          'sub_a',
        ]),
      /CHECK/,
    );
    assert.throws(
      () =>
        db.run(
          'UPDATE subscriptions SET status = ?, status_em = ?, cancelado_em = ?,' +
            ' cancelamento_motivo = ? WHERE id = ?',
          ['CANCELADA', '2026-11-28T11:00:00.000Z', DEPOIS, 'Desistência.', 'sub_a'],
        ),
      /status_em anterior/,
    );
  });

  test('a empresa e o contrato de uma assinatura não mudam', () => {
    const db = bancoBase();
    comAssinatura(db);
    assert.throws(
      () =>
        db.run('UPDATE subscriptions SET organization_id = ? WHERE id = ?', ['org_b', 'sub_a']),
      /empresa de uma assinatura nao muda/,
    );
    assert.throws(
      () => db.run('UPDATE subscriptions SET contrato_id = ? WHERE id = ?', ['ctr_b', 'sub_a']),
      /contrato de uma assinatura nao muda/,
    );
  });
});

describe('021_financeiro — a fatura abre com itens e com o total conferido', () => {
  test('fatura nasce rascunho e abre com item e total igual à soma', () => {
    const db = bancoBase();
    comAssinatura(db);
    ativarAssinatura(db);
    comFatura(db);
    assert.throws(() => abrirFatura(db), /abre com ao menos um item/);
    comItem(db, 'inv_a', { quantidade: 1, valor_unitario_centavos: 100_000 });
    assert.throws(() => abrirFatura(db), /total igual a soma dos itens/);
    db.run('UPDATE invoices SET valor_total_centavos = ? WHERE id = ?', [100_000, 'inv_a']);
    abrirFatura(db);
  });

  test('fatura não nasce aberta', () => {
    const db = bancoBase();
    comAssinatura(db);
    ativarAssinatura(db);
    assert.throws(() => comFatura(db, { status: 'ABERTA', aberta_em: AGORA }), /nasce RASCUNHO/);
  });

  test('item de fatura apresentada não entra, não muda e não se apaga', () => {
    const db = bancoBase();
    faturaAberta(db);
    assert.throws(
      () => comItem(db, 'inv_a', { id: 'iit_2', ordem: 2 }),
      /nao recebe item novo/,
    );
    assert.throws(
      () => db.run('UPDATE invoice_itens SET valor_unitario_centavos = 1 WHERE id = ?', ['iit_inv_a']),
      /nao muda/,
    );
    assert.throws(
      () => db.run('DELETE FROM invoice_itens WHERE id = ?', ['iit_inv_a']),
      /nao se apaga/,
    );
  });

  test('o total de uma fatura apresentada não muda', () => {
    const db = bancoBase();
    faturaAberta(db);
    // Inflar o total deixava a fatura cobrar o que os itens não sustentam, e
    // rebaixá-lo fazia `PAGA` ser alcançada com menos dinheiro do que o devido.
    assert.throws(
      () => db.run('UPDATE invoices SET valor_total_centavos = ? WHERE id = ?', [999_999_999, 'inv_a']),
      /total de uma fatura apresentada nao muda/,
    );
    assert.throws(
      () => db.run('UPDATE invoices SET valor_total_centavos = ? WHERE id = ?', [1_000, 'inv_a']),
      /total de uma fatura apresentada nao muda/,
    );
  });

  test('item de fatura tem teto de sanidade, e nenhum total vira ponto flutuante', () => {
    const db = bancoBase();
    comAssinatura(db);
    ativarAssinatura(db);
    comFatura(db);
    // Valor que chegou em reais onde se esperava centavos, e produto que
    // estouraria o inteiro de 64 bits — o que fazia o SUM virar `real`.
    assert.throws(
      () => comItem(db, 'inv_a', { valor_unitario_centavos: 100_000_000_001 }),
      /CHECK/,
    );
    assert.throws(
      () =>
        comItem(db, 'inv_a', {
          id: 'iit_grande',
          ordem: 2,
          quantidade: 4_000_000_000,
          valor_unitario_centavos: 4_000_000_000,
        }),
      /CHECK/,
    );
    // Item de valor zero não é item.
    assert.throws(
      () => comItem(db, 'inv_a', { id: 'iit_zero', ordem: 3, valor_unitario_centavos: 0 }),
      /CHECK/,
    );
    assert.throws(
      () =>
        db.run('UPDATE invoices SET valor_total_centavos = ? WHERE id = ?', [
          16_000_000_000_000_000_000,
          'inv_a',
        ]),
      /CHECK/,
    );
  });

  test('rascunho descartado pode ser cancelado sem nunca ter sido aberto', () => {
    const db = bancoBase();
    comAssinatura(db);
    ativarAssinatura(db);
    comFatura(db);
    db.run(
      'UPDATE invoices SET status = ?, status_em = ?, cancelado_em = ?,' +
        ' cancelamento_motivo = ? WHERE id = ?',
      ['CANCELADA', DEPOIS, DEPOIS, 'Emitida por engano.', 'inv_a'],
    );
  });

  test('uma fatura por assinatura e competência, salvo as canceladas', () => {
    const db = bancoBase();
    comAssinatura(db);
    ativarAssinatura(db);
    comFatura(db);
    assert.throws(
      () => comFatura(db, { id: 'inv_2', numero: 'FAT-2026-X' }),
      /UNIQUE/,
    );
    db.run(
      'UPDATE invoices SET status = ?, status_em = ?, cancelado_em = ?,' +
        ' cancelamento_motivo = ? WHERE id = ?',
      ['CANCELADA', DEPOIS, DEPOIS, 'Emitida por engano.', 'inv_a'],
    );
    comFatura(db, { id: 'inv_2', numero: 'FAT-2026-X' });
  });

  test('PAGA exige data e o valor inteiro recebido', () => {
    const db = bancoBase();
    faturaAberta(db);
    assert.throws(
      () =>
        db.run('UPDATE invoices SET status = ?, status_em = ?, pago_em = ? WHERE id = ?', [
          'PAGA',
          MAIS_TARDE,
          MAIS_TARDE,
          'inv_a',
        ]),
      /CHECK/,
    );
    comPagamento(db);
    db.run('UPDATE invoices SET valor_pago_centavos = ? WHERE id = ?', [250_000, 'inv_a']);
    db.run('UPDATE invoices SET status = ?, status_em = ?, pago_em = ? WHERE id = ?', [
      'PAGA',
      MAIS_TARDE,
      MAIS_TARDE,
      'inv_a',
    ]);
  });

  test('fatura estornada e fatura cancelada não voltam a cobrar', () => {
    const db = bancoBase();
    faturaAberta(db);
    comPagamento(db);
    db.run('UPDATE invoices SET valor_pago_centavos = ? WHERE id = ?', [250_000, 'inv_a']);
    db.run('UPDATE invoices SET status = ?, status_em = ?, pago_em = ? WHERE id = ?', [
      'PAGA',
      MAIS_TARDE,
      MAIS_TARDE,
      'inv_a',
    ]);
    db.run(
      'UPDATE invoices SET status = ?, status_em = ?, estornado_em = ?,' +
        ' estorno_motivo = ? WHERE id = ?',
      ['ESTORNADA', '2026-11-28T15:00:00.000Z', MAIS_TARDE, 'Cobrança em duplicidade.', 'inv_a'],
    );
    assert.throws(
      () =>
        db.run('UPDATE invoices SET status = ?, status_em = ? WHERE id = ?', [
          'ABERTA',
          '2026-11-28T16:00:00.000Z',
          'inv_a',
        ]),
      /transicao de fatura nao permitida/,
    );
  });

  test('estorno só depois de pago, e com motivo', () => {
    const db = bancoBase();
    faturaAberta(db);
    assert.throws(
      () =>
        db.run('UPDATE invoices SET estornado_em = ?, estorno_motivo = ? WHERE id = ?', [
          MAIS_TARDE,
          'Qualquer coisa.',
          'inv_a',
        ]),
      /CHECK/,
    );
  });

  test('a empresa de uma fatura não muda', () => {
    const db = bancoBase();
    faturaAberta(db);
    assert.throws(
      () => db.run('UPDATE invoices SET organization_id = ? WHERE id = ?', ['org_b', 'inv_a']),
      /empresa de uma fatura nao muda/,
    );
  });
});

describe('021_financeiro — pagamento e fatura contam a mesma história', () => {
  test('valor pago da fatura tem de ser a soma dos pagamentos que abatem', () => {
    const db = bancoBase();
    faturaAberta(db);
    assert.throws(
      () => db.run('UPDATE invoices SET valor_pago_centavos = ? WHERE id = ?', [250_000, 'inv_a']),
      /soma dos pagamentos/,
    );
    comPagamento(db, { status: 'PARCIAL', valor_centavos: 100_000 });
    assert.throws(
      () => db.run('UPDATE invoices SET valor_pago_centavos = ? WHERE id = ?', [250_000, 'inv_a']),
      /soma dos pagamentos/,
    );
    db.run('UPDATE invoices SET valor_pago_centavos = ? WHERE id = ?', [100_000, 'inv_a']);
  });

  test('pagamento não faz a fatura receber mais do que cobra', () => {
    const db = bancoBase();
    faturaAberta(db);
    comPagamento(db, { id: 'pay_1', valor_centavos: 200_000, status: 'PARCIAL' });
    assert.throws(
      () => comPagamento(db, { id: 'pay_2', valor_centavos: 100_000 }),
      /mais do que cobra/,
    );
    comPagamento(db, { id: 'pay_3', valor_centavos: 50_000 });
  });

  test('pagamento exige fatura apresentada', () => {
    const db = bancoBase();
    comAssinatura(db);
    ativarAssinatura(db);
    comFatura(db);
    comItem(db);
    assert.throws(() => comPagamento(db), /fatura apresentada/);
  });

  test('lançamento manual exige justificativa e autor; o do gateway, o id de lá', () => {
    const db = bancoBase();
    faturaAberta(db);
    assert.throws(
      () =>
        comPagamento(db, {
          id: 'pay_m',
          origem: 'MANUAL',
          gateway_pagamento_id: null,
          meio: 'TRANSFERENCIA',
        }),
      /CHECK/,
    );
    assert.throws(
      () =>
        comPagamento(db, {
          id: 'pay_m',
          origem: 'MANUAL',
          gateway_pagamento_id: null,
          meio: 'TRANSFERENCIA',
          justificativa: 'curto',
          registrado_por_user_id: 'usr_flex',
        }),
      /CHECK/,
    );
    comPagamento(db, {
      id: 'pay_m',
      origem: 'MANUAL',
      gateway_pagamento_id: null,
      meio: 'TRANSFERENCIA',
      valor_centavos: 100_000,
      status: 'PARCIAL',
      justificativa: 'Transferência conferida no extrato do dia 10.',
      registrado_por_user_id: 'usr_flex',
    });
    // E o do gateway não entra sem o identificador de lá.
    assert.throws(
      () =>
        comPagamento(db, {
          id: 'pay_g',
          gateway_pagamento_id: null,
          valor_centavos: 50_000,
          status: 'PENDENTE',
          recebido_em: null,
        }),
      /CHECK/,
    );
  });

  test('o mesmo pagamento do gateway não entra duas vezes', () => {
    const db = bancoBase();
    faturaAberta(db);
    comPagamento(db, { id: 'pay_1', valor_centavos: 100_000, status: 'PARCIAL' });
    assert.throws(
      () =>
        comPagamento(db, {
          id: 'pay_2',
          valor_centavos: 100_000,
          status: 'PARCIAL',
          gateway_pagamento_id: 'pay_dev_pay_1',
        }),
      /UNIQUE/,
    );
  });

  test('pagamento recebido não se apaga, não volta a pendente e estorno é fim', () => {
    const db = bancoBase();
    faturaAberta(db);
    comPagamento(db);
    assert.throws(
      () => db.run('DELETE FROM payments WHERE id = ?', ['pay_a']),
      /nao se apaga/,
    );
    assert.throws(
      () => db.run('UPDATE payments SET status = ? WHERE id = ?', ['PENDENTE', 'pay_a']),
      /nao volta a pendente/,
    );
    db.run('UPDATE payments SET status = ?, estornado_em = ?, estorno_motivo = ? WHERE id = ?', [
      'ESTORNADO',
      MAIS_TARDE,
      'Cobrança em duplicidade.',
      'pay_a',
    ]);
    assert.throws(
      () =>
        db.run('UPDATE payments SET status = ?, estornado_em = NULL, estorno_motivo = NULL WHERE id = ?', [
          'RECEBIDO',
          'pay_a',
        ]),
      /estornado nao volta/,
    );
  });

  test('a fatura de um pagamento não muda, nem a empresa', () => {
    const db = bancoBase();
    faturaAberta(db);
    comFatura(db, { id: 'inv_2', numero: 'FAT-2026-2', competencia: '2027-01' });
    comPagamento(db);
    assert.throws(
      () => db.run('UPDATE payments SET invoice_id = ? WHERE id = ?', ['inv_2', 'pay_a']),
      /fatura de um pagamento nao muda/,
    );
    assert.throws(
      () => db.run('UPDATE payments SET organization_id = ? WHERE id = ?', ['org_b', 'pay_a']),
      /empresa de um pagamento nao muda/,
    );
  });

  test('cartão só em pagamento de cartão, e cartão de outra empresa não serve', () => {
    const db = bancoBase();
    faturaAberta(db);
    comCartao(db);
    assert.throws(
      () => comPagamento(db, { meio: 'PIX', payment_method_token_id: 'pmt_a' }),
      /CHECK/,
    );
    comCartao(db, { id: 'pmt_b', organization_id: 'org_b', token: 'tok_dev_b', principal: 1 });
    assert.throws(
      () => comPagamento(db, { meio: 'CARTAO', payment_method_token_id: 'pmt_b' }),
      /cartao cobrado e de outra empresa/,
    );
    comPagamento(db, { meio: 'CARTAO', payment_method_token_id: 'pmt_a' });
  });
});

describe('021_financeiro — tentativa de cobrança é histórico', () => {
  function comTentativa(db: Banco, extras: Campos = {}): void {
    inserir(db, 'cobranca_tentativas', {
      id: 'cbt_1',
      organization_id: 'org_a',
      invoice_id: 'inv_a',
      numero: 1,
      tentado_em: MAIS_TARDE,
      resultado: 'FALHA',
      meio: 'CARTAO',
      erro_codigo: 'cartao_recusado',
      erro_mensagem: 'Cartão recusado pelo emissor.',
      adaptador: 'dev',
      criado_em: MAIS_TARDE,
      ...extras,
    });
  }

  test('falha exige código ou mensagem, e sucesso exige o pagamento', () => {
    const db = bancoBase();
    faturaAberta(db);
    assert.throws(
      () => comTentativa(db, { erro_codigo: null, erro_mensagem: null }),
      /CHECK/,
    );
    assert.throws(
      () => comTentativa(db, { resultado: 'SUCESSO', erro_codigo: null, erro_mensagem: null }),
      /CHECK/,
    );
    comTentativa(db);
  });

  test('tentativa não se reescreve nem se apaga', () => {
    const db = bancoBase();
    faturaAberta(db);
    comTentativa(db);
    assert.throws(
      () => db.run('UPDATE cobranca_tentativas SET resultado = ? WHERE id = ?', ['SUCESSO', 'cbt_1']),
      /nao se reescreve/,
    );
    assert.throws(
      () => db.run('DELETE FROM cobranca_tentativas WHERE id = ?', ['cbt_1']),
      /nao se apaga/,
    );
  });

  test('duas tentativas com o mesmo número na mesma fatura não entram', () => {
    const db = bancoBase();
    faturaAberta(db);
    comTentativa(db);
    assert.throws(() => comTentativa(db, { id: 'cbt_2' }), /UNIQUE/);
    comTentativa(db, { id: 'cbt_2', numero: 2 });
  });
});

describe('021_financeiro — separação por empresa e cascade', () => {
  test('as seis tabelas estão registradas como multi-tenant', () => {
    for (const tabela of TABELAS_NOVAS) {
      assert.equal(
        TABELAS_MULTI_TENANT[tabela],
        'organization_id',
        `${tabela} precisa estar em TABELAS_MULTI_TENANT`,
      );
    }
  });

  test('todo filho carrega o tenant do pai, e é a chave estrangeira que exige', () => {
    const db = bancoBase();
    comAssinatura(db);
    ativarAssinatura(db);
    comFatura(db);
    // Fatura em rascunho, de propósito: assim quem recusa o item é a chave
    // composta, e não o gatilho de "fatura apresentada não recebe item novo".
    assert.throws(
      () => comItem(db, 'inv_a', { id: 'iit_x', organization_id: 'org_b', ordem: 9 }),
      /FOREIGN KEY/,
    );
    comItem(db);
    abrirFatura(db);
    // No pagamento quem recusa primeiro é `trg_payments_fatura_cobravel`, que
    // procura a fatura **pela empresa declarada** — o gatilho BEFORE roda antes
    // da conferência de chave estrangeira. O recorte por empresa está nas duas
    // guardas; a mensagem é a do gatilho.
    assert.throws(
      () => comPagamento(db, { organization_id: 'org_b' }),
      /fatura apresentada e nao cancelada/,
    );
  });

  test('a tentativa não aponta para o pagamento de outra empresa', () => {
    const db = bancoBase();
    faturaAberta(db);
    comPagamento(db);
    assert.throws(
      () =>
        inserir(db, 'cobranca_tentativas', {
          id: 'cbt_b',
          organization_id: 'org_b',
          invoice_id: 'inv_a',
          payment_id: 'pay_a',
          numero: 1,
          tentado_em: MAIS_TARDE,
          resultado: 'SUCESSO',
          meio: 'PIX',
          adaptador: 'dev',
          criado_em: MAIS_TARDE,
        }),
      /FOREIGN KEY|de outra empresa/,
    );
  });

  test('apagar a empresa leva assinatura, fatura, itens, pagamentos e cartões', () => {
    const db = bancoBase();
    faturaAberta(db);
    comCartao(db);
    comPagamento(db, { meio: 'CARTAO', payment_method_token_id: 'pmt_a' });
    inserir(db, 'cobranca_tentativas', {
      id: 'cbt_1',
      organization_id: 'org_a',
      invoice_id: 'inv_a',
      payment_id: 'pay_a',
      numero: 1,
      tentado_em: MAIS_TARDE,
      resultado: 'SUCESSO',
      meio: 'CARTAO',
      adaptador: 'dev',
      criado_em: MAIS_TARDE,
    });
    // A empresa B segue com a sua assinatura, para o teste provar que só A sai.
    inserir(db, 'subscriptions', {
      id: 'sub_b',
      organization_id: 'org_b',
      contrato_id: 'ctr_b',
      contrato_versao_id: 'cvr_b',
      codigo: 'ASS-2026-B',
      status: 'PENDENTE',
      status_em: AGORA,
      periodicidade: 'MENSAL',
      dia_vencimento: 10,
      valor_mensal_centavos: 100_000,
      inicio_em: '2026-12-01',
      criado_em: AGORA,
      atualizado_em: AGORA,
    });

    db.run('DELETE FROM organizations WHERE id = ?', ['org_a']);

    for (const tabela of TABELAS_NOVAS) {
      const restantes = db.query<{ n: number }>(
        `SELECT COUNT(*) AS n FROM ${tabela} WHERE organization_id = ?`,
        ['org_a'],
      )[0]?.n;
      assert.equal(restantes, 0, `${tabela} ficou com linha da empresa apagada`);
    }
    assert.equal(
      db.query<{ n: number }>('SELECT COUNT(*) AS n FROM subscriptions WHERE organization_id = ?', [
        'org_b',
      ])[0]?.n,
      1,
    );
  });

  test('a fatura sobrevive ao fim da assinatura', () => {
    const db = bancoBase();
    faturaAberta(db);
    db.run(
      'UPDATE subscriptions SET status = ?, status_em = ?, cancelado_em = ?,' +
        ' cancelamento_motivo = ? WHERE id = ?',
      ['CANCELADA', MAIS_TARDE, MAIS_TARDE, 'Encerramento contratual.', 'sub_a'],
    );
    db.run('DELETE FROM subscriptions WHERE id = ?', ['sub_a']);
    const fatura = db.query<{ subscription_id: string | null }>(
      'SELECT subscription_id FROM invoices WHERE id = ?',
      ['inv_a'],
    )[0];
    assert.equal(fatura?.subscription_id, null);
  });
});

describe('021_financeiro — as listas de CHECK são as do domínio', () => {
  test('os nomes do SQL e os de lib/dominio/financeiro.ts batem', () => {
    const listas: [string, readonly string[]][] = [
      ['status da assinatura', STATUS_ASSINATURA],
      ['status da fatura', STATUS_FATURA],
      ['status do pagamento', STATUS_PAGAMENTO],
      ['tipo de receita', TIPOS_RECEITA],
      ['meio de pagamento', MEIOS_PAGAMENTO],
      ['origem do pagamento', ORIGENS_PAGAMENTO],
      ['status do cartão', STATUS_CARTAO],
      ['resultado da tentativa', RESULTADOS_TENTATIVA],
      ['periodicidade', PERIODICIDADES_PAGAMENTO],
    ];
    for (const [nome, lista] of listas) {
      for (const valor of lista) {
        assert.ok(SQL.includes(`'${valor}'`), `${nome}: ${valor} não aparece no SQL`);
      }
    }
  });

  test('o banco recusa valor fora das listas', () => {
    const db = bancoBase();
    assert.throws(() => comAssinatura(db, { periodicidade: 'QUINZENAL' }), /CHECK/);
    assert.throws(
      () => comAssinatura(db, { id: 'sub_2', status: 'RASCUNHO' }),
      /CHECK|nasce PENDENTE/,
    );
    comAssinatura(db);
    ativarAssinatura(db);
    comFatura(db);
    assert.throws(() => comItem(db, 'inv_a', { tipo_receita: 'DOACAO' }), /CHECK/);
  });

  test('competência é AAAA-MM de mês que existe', () => {
    const db = bancoBase();
    comAssinatura(db);
    ativarAssinatura(db);
    assert.throws(() => comFatura(db, { competencia: '2026-13' }), /CHECK/);
    assert.throws(() => comFatura(db, { id: 'inv_x', competencia: '2026-00' }), /CHECK/);
    assert.throws(() => comFatura(db, { id: 'inv_y', competencia: '2026-12-01' }), /CHECK/);
    comFatura(db);
  });

  test('dinheiro em centavos: nada de mensalidade negativa nem pagamento zerado', () => {
    const db = bancoBase();
    assert.throws(() => comAssinatura(db, { valor_mensal_centavos: -1 }), /CHECK/);
    faturaAberta(db);
    assert.throws(() => comPagamento(db, { valor_centavos: 0 }), /CHECK/);
  });
});
