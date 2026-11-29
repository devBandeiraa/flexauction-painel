/**
 * Derivação das condições de cobrança (tarefa 5.3, seções 5.5 e 6.5).
 *
 * O que este arquivo afirma, sobre a função pura:
 *
 *  1. **a mensalidade é a soma dos itens mensais**, descontos inclusive, e os
 *     itens de cobrança única ficam fora dela;
 *  2. **soma negativa é recusa**, nunca zero em silêncio;
 *  3. **nada é inventado**: sem dia de vencimento, recusa; periodicidade fora
 *     do catálogo, recusa; sem item mensal, recusa;
 *  4. **o ciclo multiplica a mensalidade** pelos meses da periodicidade;
 *  5. **a aritmética é de inteiros em centavos**, no teto do esquema.
 */
import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import {
  competenciaDe,
  derivarCondicoes,
  RECEITA_DA_CATEGORIA,
  type ItemCongelado,
  type VersaoParaDerivacao,
} from '../../lib/financeiro/derivacao.ts';

const VERSAO: VersaoParaDerivacao = {
  id: 'cvs_1',
  numero: 1,
  pagamento_periodicidade: 'MENSAL',
  pagamento_dia_vencimento: 10,
  prazo_meses: 24,
  fidelidade_meses: 12,
};

function item(parcial: Partial<ItemCongelado>): ItemCongelado {
  return {
    categoria: 'MENSALIDADE',
    recorrencia: 'MENSAL',
    descricao: 'Mensalidade da plataforma',
    detalhe: null,
    quantidade: 1,
    valorUnitarioCentavos: 250_000,
    ...parcial,
  };
}

describe('derivarCondicoes', () => {
  test('a mensalidade é a soma dos itens mensais', () => {
    const resultado = derivarCondicoes(VERSAO, [
      item({}),
      item({ categoria: 'MODULO', descricao: 'Módulo de judiciais', valorUnitarioCentavos: 40_000 }),
    ]);
    assert.equal(resultado.ok, true);
    if (!resultado.ok) return;
    assert.equal(resultado.condicoes.valorMensalCentavos, 290_000);
    assert.equal(resultado.condicoes.itensMensais.length, 2);
    assert.equal(resultado.condicoes.itensUnicos.length, 0);
  });

  test('a quantidade multiplica o valor do item', () => {
    const resultado = derivarCondicoes(VERSAO, [
      item({}),
      item({
        categoria: 'INTEGRACAO',
        descricao: 'Integração por tribunal',
        quantidade: 3,
        valorUnitarioCentavos: 10_000,
      }),
    ]);
    assert.equal(resultado.ok, true);
    if (!resultado.ok) return;
    assert.equal(resultado.condicoes.valorMensalCentavos, 280_000);
  });

  test('o desconto mensal abate a mensalidade, e não vira campo separado', () => {
    const resultado = derivarCondicoes(VERSAO, [
      item({}),
      item({ categoria: 'DESCONTO', descricao: 'Desconto comercial', valorUnitarioCentavos: -50_000 }),
    ]);
    assert.equal(resultado.ok, true);
    if (!resultado.ok) return;
    assert.equal(resultado.condicoes.valorMensalCentavos, 200_000);
  });

  test('desconto que zera a mensalidade é permitido; abaixo de zero é recusa', () => {
    const zerada = derivarCondicoes(VERSAO, [
      item({ valorUnitarioCentavos: 50_000 }),
      item({ categoria: 'DESCONTO', descricao: 'Cortesia', valorUnitarioCentavos: -50_000 }),
    ]);
    assert.equal(zerada.ok, true);
    if (zerada.ok) assert.equal(zerada.condicoes.valorMensalCentavos, 0);

    const negativa = derivarCondicoes(VERSAO, [
      item({ valorUnitarioCentavos: 50_000 }),
      item({ categoria: 'DESCONTO', descricao: 'Desconto grande', valorUnitarioCentavos: -60_000 }),
    ]);
    assert.equal(negativa.ok, false);
    if (!negativa.ok) assert.equal(negativa.motivo, 'mensalidade_negativa');
  });

  test('item de cobrança única fica fora da mensalidade e soma à parte', () => {
    const resultado = derivarCondicoes(VERSAO, [
      item({}),
      item({
        categoria: 'IMPLANTACAO',
        recorrencia: 'UNICA',
        descricao: 'Implantação',
        valorUnitarioCentavos: 1_500_000,
      }),
    ]);
    assert.equal(resultado.ok, true);
    if (!resultado.ok) return;
    assert.equal(resultado.condicoes.valorMensalCentavos, 250_000);
    assert.equal(resultado.condicoes.totalUnicoCentavos, 1_500_000);
    assert.equal(resultado.condicoes.itensUnicos[0]?.tipoReceita, 'IMPLANTACAO');
  });

  test('contrato só de implantação não gera assinatura', () => {
    const resultado = derivarCondicoes(VERSAO, [
      item({
        categoria: 'IMPLANTACAO',
        recorrencia: 'UNICA',
        descricao: 'Implantação',
        valorUnitarioCentavos: 1_500_000,
      }),
    ]);
    assert.equal(resultado.ok, false);
    if (!resultado.ok) assert.equal(resultado.motivo, 'sem_item_recorrente');
  });

  test('sem item nenhum, recusa', () => {
    const resultado = derivarCondicoes(VERSAO, []);
    assert.equal(resultado.ok, false);
    if (!resultado.ok) assert.equal(resultado.motivo, 'sem_item_recorrente');
  });

  test('sem dia de vencimento, recusa em vez de escolher um dia', () => {
    const resultado = derivarCondicoes(
      { ...VERSAO, pagamento_dia_vencimento: null },
      [item({})],
    );
    assert.equal(resultado.ok, false);
    if (!resultado.ok) assert.equal(resultado.motivo, 'sem_dia_vencimento');
  });

  test('periodicidade fora do catálogo não é normalizada', () => {
    const resultado = derivarCondicoes(
      { ...VERSAO, pagamento_periodicidade: 'QUINZENAL' },
      [item({})],
    );
    assert.equal(resultado.ok, false);
    if (!resultado.ok) assert.equal(resultado.motivo, 'periodicidade_desconhecida');
  });

  test('o ciclo multiplica a mensalidade pelos meses da periodicidade', () => {
    for (const [periodicidade, meses] of [
      ['MENSAL', 1],
      ['TRIMESTRAL', 3],
      ['SEMESTRAL', 6],
      ['ANUAL', 12],
    ] as const) {
      const resultado = derivarCondicoes(
        { ...VERSAO, pagamento_periodicidade: periodicidade },
        [item({})],
      );
      assert.equal(resultado.ok, true, periodicidade);
      if (!resultado.ok) continue;
      assert.equal(resultado.condicoes.mesesDoCiclo, meses);
      assert.equal(resultado.condicoes.valorDoCicloCentavos, 250_000 * meses);
    }
  });

  test('a soma segue inteira no teto do esquema', () => {
    // O teto de `013_propostas.sql`: 100_000_000_000 centavos por item.
    const resultado = derivarCondicoes(VERSAO, [
      item({ valorUnitarioCentavos: 100_000_000_000 }),
    ]);
    assert.equal(resultado.ok, true);
    if (!resultado.ok) return;
    assert.equal(Number.isInteger(resultado.condicoes.valorMensalCentavos), true);
    assert.equal(resultado.condicoes.valorMensalCentavos, 100_000_000_000);
  });

  test('cada categoria tem um tipo de receita, e nenhuma fica de fora', () => {
    for (const categoria of [
      'IMPLANTACAO',
      'MENSALIDADE',
      'MODULO',
      'INTEGRACAO',
      'INFRAESTRUTURA',
      'SERVICO',
      'DESCONTO',
    ] as const) {
      assert.equal(typeof RECEITA_DA_CATEGORIA[categoria], 'string');
    }
  });
});

describe('competenciaDe', () => {
  test('recorta o mês civil da data', () => {
    assert.equal(competenciaDe('2026-11-25'), '2026-11');
    assert.equal(competenciaDe('2027-01-01'), '2027-01');
  });
});
