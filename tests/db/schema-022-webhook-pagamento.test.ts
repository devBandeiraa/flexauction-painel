/**
 * Migração 022_webhook_pagamento — eventos de webhook do gateway.
 *
 * O que estes testes cobram são as garantias que o banco dá sozinho, e que por
 * isso sobrevivem a qualquer defeito de aplicação:
 *
 *  - **a idempotência é do banco**: `UNIQUE (adaptador, evento_id)` recusa o
 *    mesmo evento duas vezes, e trocar de fornecedor não faz os ids colidirem;
 *  - **uma cobrança do gateway aponta para uma fatura só**
 *    (`idx_invoices_gateway_fatura`), para o webhook nunca escolher a fatura por
 *    ordem de leitura;
 *  - **identidade e empresa do evento não mudam** depois de escritas;
 *  - **fatura e pagamento do evento são da mesma empresa dele**;
 *  - **evento concluído não muda de resultado**, e aplicado não se apaga;
 *  - os estados possíveis são os quatro do módulo, e `ERRO` é o único sem data
 *    de processamento;
 *  - a tabela está registrada na guarda de isolamento (`TABELAS_MULTI_TENANT`).
 */
import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { bancoMigrado } from '../ajuda/banco.ts';
import type { Banco } from '../../lib/db/driver.ts';
import { TABELAS_MULTI_TENANT } from '../../lib/db/repositorio.ts';

const AGORA = '2026-11-28T12:00:00.000Z';
const DEPOIS = '2026-11-28T13:00:00.000Z';
const SQL = readFileSync('migrations/022_webhook_pagamento.sql', 'utf8');

type Campos = Record<string, string | number | null | undefined>;

function inserir(db: Banco, tabela: string, campos: Campos): void {
  const nomes = Object.keys(campos).filter((n) => campos[n] !== undefined);
  db.run(
    `INSERT INTO ${tabela} (${nomes.join(', ')}) VALUES (${nomes.map(() => '?').join(', ')})`,
    nomes.map((n) => campos[n] ?? null),
  );
}

/**
 * Duas empresas e uma fatura aberta em cada, pelo caminho que o banco aceita.
 *
 * Fatura avulsa (`subscription_id` nulo) de propósito: o que esta migração
 * precisa é de uma fatura, não da contratação inteira — e assim o teste não
 * depende do caminho de assinatura, que é da 021.
 */
function bancoBase(): Banco {
  const db = bancoMigrado();
  const empresas: readonly { org: string; cnpj: string }[] = [
    { org: 'org_a', cnpj: '11111111000191' },
    { org: 'org_b', cnpj: '22222222000192' },
  ];
  for (const { org, cnpj } of empresas) {
    inserir(db, 'organizations', {
      id: org,
      razao_social: `Empresa ${org}`,
      cnpj,
      criado_em: AGORA,
      atualizado_em: AGORA,
    });
    inserir(db, 'invoices', {
      id: `inv_${org}`,
      organization_id: org,
      numero: `FAT-2026-${org.toUpperCase()}`,
      competencia: '2026-12',
      status: 'RASCUNHO',
      status_em: AGORA,
      vencimento_em: '2026-12-10',
      criado_em: AGORA,
      atualizado_em: AGORA,
    });
    inserir(db, 'invoice_itens', {
      id: `iit_${org}`,
      organization_id: org,
      invoice_id: `inv_${org}`,
      ordem: 1,
      descricao: 'Mensalidade',
      tipo_receita: 'MENSALIDADE',
      quantidade: 1,
      valor_unitario_centavos: 250_000,
      criado_em: AGORA,
    });
    db.run(
      `UPDATE invoices
          SET status = 'ABERTA', status_em = ?, aberta_em = ?, valor_total_centavos = 250000,
              atualizado_em = ?
        WHERE id = ?`,
      [DEPOIS, DEPOIS, DEPOIS, `inv_${org}`],
    );
  }
  return db;
}

function comEvento(db: Banco, extras: Campos = {}): string {
  const id = String(extras.id ?? 'gwe_a');
  inserir(db, 'gateway_eventos', {
    id,
    adaptador: 'dev',
    evento_id: `evt_${id}`,
    tipo: 'COBRANCA_CONFIRMADA',
    gateway_cobranca_id: 'chg_a',
    recebido_em: AGORA,
    resultado: 'ERRO',
    detalhe: 'recebido, em processamento',
    criado_em: AGORA,
    atualizado_em: AGORA,
    ...extras,
  });
  return id;
}

/** Evento concluído, apontando para a fatura de Alfa. */
function comEventoAplicado(db: Banco, extras: Campos = {}): string {
  return comEvento(db, {
    id: 'gwe_ok',
    organization_id: 'org_a',
    invoice_id: 'inv_org_a',
    resultado: 'APLICADO',
    detalhe: undefined,
    processado_em: DEPOIS,
    ...extras,
  });
}

function recusa(db: Banco, corpo: () => void, trecho: RegExp): void {
  assert.throws(corpo, (erro: unknown) => {
    assert.match(String((erro as Error).message), trecho);
    return true;
  });
}

describe('022 — a idempotência é do banco', () => {
  test('o mesmo evento do mesmo adaptador não entra duas vezes', () => {
    const db = bancoBase();
    comEvento(db);
    recusa(
      db,
      () => comEvento(db, { id: 'gwe_b', evento_id: 'evt_gwe_a' }),
      /UNIQUE|constraint/i,
    );
  });

  test('adaptadores diferentes podem ter o mesmo id de evento', () => {
    const db = bancoBase();
    comEvento(db);
    comEvento(db, { id: 'gwe_b', adaptador: 'outro', evento_id: 'evt_gwe_a' });
    assert.equal(db.query('SELECT id FROM gateway_eventos').length, 2);
  });

  test('duas faturas não carregam a mesma cobrança do gateway', () => {
    const db = bancoBase();
    db.run(`UPDATE invoices SET gateway_fatura_id = 'chg_x' WHERE id = 'inv_org_a'`);
    recusa(
      db,
      () => db.run(`UPDATE invoices SET gateway_fatura_id = 'chg_x' WHERE id = 'inv_org_b'`),
      /UNIQUE|constraint/i,
    );
  });

  test('o índice único da cobrança existe na migração', () => {
    assert.match(SQL, /CREATE UNIQUE INDEX idx_invoices_gateway_fatura/);
    assert.match(SQL, /CREATE UNIQUE INDEX idx_gateway_eventos_identidade/);
  });
});

describe('022 — identidade e empresa não mudam', () => {
  test('adaptador, id do evento, cobrança e instante de chegada são imutáveis', () => {
    const db = bancoBase();
    comEvento(db);
    for (const [coluna, valor] of [
      ['adaptador', 'outro'],
      ['evento_id', 'evt_outro'],
      ['gateway_cobranca_id', 'chg_outro'],
      ['recebido_em', DEPOIS],
    ] as const) {
      recusa(
        db,
        () => db.run(`UPDATE gateway_eventos SET ${coluna} = ? WHERE id = 'gwe_a'`, [valor]),
        /identidade de um evento de gateway nao muda/,
      );
    }
  });

  test('empresa resolvida não é trocada depois', () => {
    const db = bancoBase();
    comEventoAplicado(db);
    recusa(
      db,
      () =>
        db.run(
          `UPDATE gateway_eventos SET organization_id = 'org_b', invoice_id = 'inv_org_b'
            WHERE id = 'gwe_ok'`,
        ),
      /empresa de um evento de gateway nao muda/,
    );
  });

  test('empresa ainda nula pode ser preenchida', () => {
    const db = bancoBase();
    comEvento(db);
    db.run(
      `UPDATE gateway_eventos
          SET organization_id = 'org_a', invoice_id = 'inv_org_a', resultado = 'APLICADO',
              detalhe = NULL, processado_em = ?
        WHERE id = 'gwe_a'`,
      [DEPOIS],
    );
    const linha = db.one<{ organization_id: string }>(
      'SELECT organization_id FROM gateway_eventos WHERE id = ?',
      ['gwe_a'],
    );
    assert.equal(linha?.organization_id, 'org_a');
  });
});

describe('022 — o evento não aponta para dado de outra empresa', () => {
  test('fatura de outra empresa é recusada na inserção', () => {
    const db = bancoBase();
    recusa(
      db,
      () =>
        comEvento(db, {
          organization_id: 'org_a',
          invoice_id: 'inv_org_b',
          resultado: 'APLICADO',
          detalhe: undefined,
          processado_em: DEPOIS,
        }),
      /fatura do evento e de outra empresa/,
    );
  });

  test('fatura de outra empresa é recusada na atualização', () => {
    const db = bancoBase();
    comEvento(db, { organization_id: 'org_a' });
    recusa(
      db,
      () => db.run(`UPDATE gateway_eventos SET invoice_id = 'inv_org_b' WHERE id = 'gwe_a'`),
      /fatura do evento e de outra empresa/,
    );
  });

  test('pagamento de outra empresa é recusado', () => {
    const db = bancoBase();
    inserir(db, 'payments', {
      id: 'pay_b',
      organization_id: 'org_b',
      invoice_id: 'inv_org_b',
      status: 'RECEBIDO',
      valor_centavos: 250_000,
      meio: 'PIX',
      origem: 'GATEWAY',
      gateway_pagamento_id: 'pay_dev_b',
      recebido_em: DEPOIS,
      criado_em: DEPOIS,
      atualizado_em: DEPOIS,
    });
    recusa(
      db,
      () =>
        comEvento(db, {
          organization_id: 'org_a',
          invoice_id: 'inv_org_a',
          payment_id: 'pay_b',
          resultado: 'APLICADO',
          detalhe: undefined,
          processado_em: DEPOIS,
        }),
      /pagamento do evento e de outra empresa/,
    );
  });
});

describe('022 — evento concluído é fato consumado', () => {
  for (const resultado of ['APLICADO', 'IGNORADO', 'RETIDO'] as const) {
    test(`evento ${resultado} não muda de resultado`, () => {
      const db = bancoBase();
      comEventoAplicado(db, {
        resultado,
        detalhe: resultado === 'APLICADO' ? undefined : 'sem efeito',
      });
      recusa(
        db,
        () => db.run(`UPDATE gateway_eventos SET resultado = 'ERRO' WHERE id = 'gwe_ok'`),
        /ja concluido nao muda de resultado/,
      );
    });
  }

  test('evento em ERRO pode concluir', () => {
    const db = bancoBase();
    comEvento(db);
    db.run(
      `UPDATE gateway_eventos SET resultado = 'IGNORADO', detalhe = 'sem efeito', processado_em = ?
        WHERE id = 'gwe_a'`,
      [DEPOIS],
    );
    const linha = db.one<{ resultado: string }>(
      'SELECT resultado FROM gateway_eventos WHERE id = ?',
      ['gwe_a'],
    );
    assert.equal(linha?.resultado, 'IGNORADO');
  });

  test('evento aplicado não se apaga', () => {
    const db = bancoBase();
    comEventoAplicado(db);
    recusa(
      db,
      () => db.run(`DELETE FROM gateway_eventos WHERE id = 'gwe_ok'`),
      /aplicado nao se apaga/,
    );
  });
});

describe('022 — os estados e o que cada um exige', () => {
  test('resultado fora da lista é recusado', () => {
    const db = bancoBase();
    recusa(db, () => comEvento(db, { resultado: 'QUASE' }), /constraint/i);
  });

  test('só ERRO fica sem data de processamento', () => {
    const db = bancoBase();
    // `IGNORADO` sem data é recusado…
    recusa(
      db,
      () => comEvento(db, { resultado: 'IGNORADO', detalhe: 'sem efeito' }),
      /constraint/i,
    );
    // …e `ERRO` com data, também.
    recusa(db, () => comEvento(db, { id: 'gwe_c', processado_em: DEPOIS }), /constraint/i);
  });

  test('o que não foi aplicado explica por quê', () => {
    const db = bancoBase();
    recusa(
      db,
      () =>
        comEvento(db, { resultado: 'IGNORADO', detalhe: undefined, processado_em: DEPOIS }),
      /constraint/i,
    );
  });

  test('aplicado diz de quem é e qual fatura tocou', () => {
    const db = bancoBase();
    recusa(
      db,
      () =>
        comEvento(db, {
          resultado: 'APLICADO',
          detalhe: undefined,
          processado_em: DEPOIS,
        }),
      /constraint/i,
    );
  });

  test('detalhe não é esconderijo de número de cartão', () => {
    const db = bancoBase();
    recusa(
      db,
      () => comEvento(db, { detalhe: 'recusado para 4111 1111 1111 1111' }),
      /constraint/i,
    );
  });

  test('identificador numérico longo do fornecedor é aceito', () => {
    const db = bancoBase();
    // Treze dígitos: a forma do menor PAN, e a forma de um epoch em
    // milissegundos. Em campo de identificador isso é id, não cartão.
    comEvento(db, { evento_id: '1764300000001', gateway_cobranca_id: '1764300000000' });
    assert.equal(db.query('SELECT id FROM gateway_eventos').length, 1);
  });

  test('valor zero ou negativo é recusado', () => {
    const db = bancoBase();
    recusa(db, () => comEvento(db, { valor_centavos: 0 }), /constraint/i);
    recusa(db, () => comEvento(db, { id: 'gwe_c', valor_centavos: -1 }), /constraint/i);
  });
});

describe('022 — a tabela entra na guarda de isolamento', () => {
  test('gateway_eventos está em TABELAS_MULTI_TENANT', () => {
    assert.equal(TABELAS_MULTI_TENANT.gateway_eventos, 'organization_id');
  });

  test('apagar a empresa leva os eventos dela', () => {
    const db = bancoBase();
    comEvento(db, { organization_id: 'org_a' });
    db.run(`DELETE FROM organizations WHERE id = 'org_a'`);
    assert.equal(db.query('SELECT id FROM gateway_eventos').length, 0);
  });
});
