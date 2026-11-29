/**
 * A aritmética do ciclo de faturamento (tarefa 5.4).
 *
 * Testa o módulo puro: competência, vencimento e as linhas que a fatura cobra.
 * O que este arquivo afirma:
 *
 *  1. dia 29, 30 e 31 caem no último dia do mês, nunca no mês seguinte;
 *  2. a competência anda pelo calendário, inclusive virando o ano;
 *  3. item mensal entra multiplicado pelos meses do ciclo, na **quantidade**,
 *     e o preço unitário acordado continua legível na linha;
 *  4. item de cobrança única entra **só** na primeira fatura da assinatura;
 *  5. o fim da vigência desliga o ciclo pela competência, não pelo dia.
 */
import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import {
  competenciaPassouDaVigencia,
  competenciaSeguinte,
  diasDaCompetencia,
  itensDaFatura,
  mesesDentroDaVigencia,
  totalDaFatura,
  vencimentoDaCompetencia,
} from '../../lib/financeiro/ciclo-fatura.ts';
import type { CondicoesDerivadas, ItemDeCobranca } from '../../lib/financeiro/derivacao.ts';

function item(parcial: Partial<ItemDeCobranca>): ItemDeCobranca {
  return {
    categoria: 'MENSALIDADE',
    recorrencia: 'MENSAL',
    descricao: 'Mensalidade da plataforma',
    detalhe: null,
    quantidade: 1,
    valorUnitarioCentavos: 250_000,
    totalCentavos: 250_000,
    tipoReceita: 'MENSALIDADE',
    ...parcial,
  };
}

function condicoes(parcial: Partial<CondicoesDerivadas> = {}): CondicoesDerivadas {
  const mesesDoCiclo = parcial.mesesDoCiclo ?? 1;
  return {
    versaoId: 'cvs_1',
    numeroVersao: 1,
    periodicidade: 'MENSAL',
    diaVencimento: 10,
    prazoMeses: 24,
    fidelidadeMeses: 12,
    valorMensalCentavos: 250_000,
    valorDoCicloCentavos: 250_000 * mesesDoCiclo,
    itensUnicos: [],
    totalUnicoCentavos: 0,
    ...parcial,
    mesesDoCiclo,
    itensMensais: parcial.itensMensais ?? [item({})],
  };
}

describe('vencimento da competência', () => {
  test('o dia contratado, quando o mês o tem', () => {
    assert.equal(vencimentoDaCompetencia('2026-11', 10), '2026-11-10');
    assert.equal(vencimentoDaCompetencia('2026-11', 1), '2026-11-01');
  });

  test('dia 31 em mês de 30 cai no último dia, não no mês seguinte', () => {
    assert.equal(vencimentoDaCompetencia('2026-04', 31), '2026-04-30');
    assert.equal(vencimentoDaCompetencia('2026-02', 31), '2026-02-28');
  });

  test('fevereiro bissexto tem 29', () => {
    assert.equal(diasDaCompetencia('2028-02'), 29);
    assert.equal(vencimentoDaCompetencia('2028-02', 30), '2028-02-29');
    // 2100 não é bissexto: divisível por 100 e não por 400.
    assert.equal(diasDaCompetencia('2100-02'), 28);
    assert.equal(diasDaCompetencia('2000-02'), 29);
  });

  test('competência com mês impossível não produz vencimento inventado', () => {
    assert.throws(() => vencimentoDaCompetencia('2026-13', 10), /competência inválida/);
  });
});

describe('a competência anda', () => {
  test('um mês, e vira o ano', () => {
    assert.equal(competenciaSeguinte('2026-11', 1), '2026-12');
    assert.equal(competenciaSeguinte('2026-12', 1), '2027-01');
  });

  test('ciclo trimestral, semestral e anual', () => {
    assert.equal(competenciaSeguinte('2026-11', 3), '2027-02');
    assert.equal(competenciaSeguinte('2026-11', 6), '2027-05');
    assert.equal(competenciaSeguinte('2026-11', 12), '2027-11');
  });
});

describe('o fim da vigência desliga o ciclo', () => {
  test('a última fatura cobre o mês em que o contrato acaba', () => {
    // Vigência até 15/12: a competência de dezembro ainda é faturada.
    assert.equal(competenciaPassouDaVigencia('2026-12', '2026-12-15'), false);
    assert.equal(competenciaPassouDaVigencia('2027-01', '2026-12-15'), true);
  });

  test('sem fim de vigência, o ciclo não para', () => {
    assert.equal(competenciaPassouDaVigencia('2099-12', null), false);
  });
});

describe('o último ciclo cobra só os meses contratados', () => {
  test('ciclo anual com seis meses de vigência pela frente cobra seis', () => {
    assert.equal(mesesDentroDaVigencia('2027-11', 12, '2028-04-30'), 6);
  });

  test('ciclo inteiro dentro da vigência cobra o ciclo inteiro', () => {
    assert.equal(mesesDentroDaVigencia('2026-11', 3, '2027-12-31'), 3);
    assert.equal(mesesDentroDaVigencia('2026-11', 12, null), 12);
  });

  test('nunca menos de um mês: a competência já passou pela conferência', () => {
    assert.equal(mesesDentroDaVigencia('2026-11', 3, '2026-11-30'), 1);
  });

  test('as linhas seguem os meses cobrados, não os do ciclo', () => {
    const linhas = itensDaFatura(condicoes({ mesesDoCiclo: 12, periodicidade: 'ANUAL' }), {
      primeiroCiclo: false,
      mesesACobrar: 6,
    });
    assert.equal(linhas[0]?.quantidade, 6);
    assert.match(linhas[0]?.descricao ?? '', /\(6 meses\)/);
    assert.equal(totalDaFatura(linhas), 1_500_000);
  });
});

describe('as linhas da fatura', () => {
  test('ciclo mensal: uma linha por item mensal, na ordem da proposta', () => {
    const linhas = itensDaFatura(
      condicoes({
        itensMensais: [
          item({ descricao: 'Mensalidade da plataforma' }),
          item({
            categoria: 'MODULO',
            descricao: 'Módulo de leilão judicial',
            valorUnitarioCentavos: 40_000,
            tipoReceita: 'SERVICO_ADICIONAL',
          }),
        ],
      }),
      { primeiroCiclo: false },
    );

    assert.deepEqual(
      linhas.map((linha) => [linha.ordem, linha.descricao, linha.quantidade]),
      [
        [1, 'Mensalidade da plataforma', 1],
        [2, 'Módulo de leilão judicial', 1],
      ],
    );
    assert.equal(totalDaFatura(linhas), 290_000);
  });

  test('ciclo trimestral multiplica a quantidade, não o preço unitário', () => {
    const linhas = itensDaFatura(condicoes({ mesesDoCiclo: 3, periodicidade: 'TRIMESTRAL' }), {
      primeiroCiclo: false,
    });

    assert.equal(linhas.length, 1);
    assert.equal(linhas[0]?.quantidade, 3);
    // O preço mensal acordado continua legível na linha.
    assert.equal(linhas[0]?.valorUnitarioCentavos, 250_000);
    assert.match(linhas[0]?.descricao ?? '', /\(3 meses\)/);
    assert.equal(totalDaFatura(linhas), 750_000);
  });

  test('cobrança única entra só na primeira fatura', () => {
    const condicao = condicoes({
      itensUnicos: [
        item({
          categoria: 'IMPLANTACAO',
          recorrencia: 'UNICA',
          descricao: 'Implantação',
          valorUnitarioCentavos: 500_000,
          totalCentavos: 500_000,
          tipoReceita: 'IMPLANTACAO',
        }),
      ],
      totalUnicoCentavos: 500_000,
    });

    const primeira = itensDaFatura(condicao, { primeiroCiclo: true });
    assert.equal(primeira.length, 2);
    assert.equal(primeira[1]?.descricao, 'Implantação');
    assert.equal(primeira[1]?.tipoReceita, 'IMPLANTACAO');
    assert.equal(totalDaFatura(primeira), 750_000);

    const segunda = itensDaFatura(condicao, { primeiroCiclo: false });
    assert.equal(segunda.length, 1);
    assert.equal(totalDaFatura(segunda), 250_000);
  });

  test('desconto mensal abate o total, como linha negativa', () => {
    const linhas = itensDaFatura(
      condicoes({
        itensMensais: [
          item({}),
          item({
            categoria: 'DESCONTO',
            descricao: 'Desconto comercial',
            valorUnitarioCentavos: -20_000,
            totalCentavos: -20_000,
            tipoReceita: 'OUTRO',
          }),
        ],
      }),
      { primeiroCiclo: false },
    );
    assert.equal(totalDaFatura(linhas), 230_000);
  });
});
