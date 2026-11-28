/**
 * Vocabulário do financeiro (`lib/dominio/financeiro.ts`).
 *
 * As transições são a parte que importa: é o mapa que a aplicação consulta
 * antes de mexer em dinheiro, e o banco cobra o mesmo por gatilho. Teste aqui e
 * teste lá, de propósito — se os dois lados divergirem, um deles falha.
 */
import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import {
  MESES_POR_PERIODICIDADE,
  STATUS_ASSINATURA,
  STATUS_ASSINATURA_QUE_COBRA,
  STATUS_FATURA,
  STATUS_FATURA_PAGAVEIS,
  STATUS_PAGAMENTO_QUE_ABATE,
  TRANSICOES_ASSINATURA,
  TRANSICOES_FATURA,
  eCompetencia,
  eStatusFatura,
  formatarCompetencia,
  somarItens,
  transicaoDeAssinaturaPermitida,
  transicaoDeFaturaPermitida,
} from '../../lib/dominio/financeiro.ts';
import { PERIODICIDADES_PAGAMENTO } from '../../lib/dominio/proposta.ts';

describe('financeiro — estados e transições', () => {
  test('todo estado tem destino declarado, e os terminais não têm nenhum', () => {
    for (const status of STATUS_FATURA) {
      assert.ok(status in TRANSICOES_FATURA, `fatura ${status} sem destinos declarados`);
    }
    for (const status of STATUS_ASSINATURA) {
      assert.ok(status in TRANSICOES_ASSINATURA, `assinatura ${status} sem destinos declarados`);
    }
    assert.deepEqual(TRANSICOES_FATURA.ESTORNADA, []);
    assert.deepEqual(TRANSICOES_FATURA.CANCELADA, []);
    assert.deepEqual(TRANSICOES_ASSINATURA.CANCELADA, []);
    assert.deepEqual(TRANSICOES_ASSINATURA.ENCERRADA, []);
  });

  test('nenhum destino é estado inventado', () => {
    for (const [de, destinos] of Object.entries(TRANSICOES_FATURA)) {
      for (const para of destinos) {
        assert.ok(eStatusFatura(para), `${de} → ${para} não é estado de fatura`);
      }
    }
  });

  test('fatura estornada não volta a cobrar, e paga só sai por estorno', () => {
    assert.equal(transicaoDeFaturaPermitida('ESTORNADA', 'ABERTA'), false);
    assert.equal(transicaoDeFaturaPermitida('CANCELADA', 'ABERTA'), false);
    assert.deepEqual(TRANSICOES_FATURA.PAGA, ['ESTORNADA']);
    assert.equal(transicaoDeFaturaPermitida('ABERTA', 'PAGA'), true);
    // Rascunho não vai direto a pago: fatura se apresenta antes de receber.
    assert.equal(transicaoDeFaturaPermitida('RASCUNHO', 'PAGA'), false);
  });

  test('assinatura suspensa volta a ativa, cancelada não', () => {
    assert.equal(transicaoDeAssinaturaPermitida('SUSPENSA', 'ATIVA'), true);
    assert.equal(transicaoDeAssinaturaPermitida('CANCELADA', 'ATIVA'), false);
    assert.equal(transicaoDeAssinaturaPermitida('PENDENTE', 'EM_ATRASO'), false);
  });

  test('quem cobra, quem abate e quem se paga', () => {
    assert.deepEqual([...STATUS_ASSINATURA_QUE_COBRA], ['ATIVA', 'EM_ATRASO']);
    assert.ok(!STATUS_ASSINATURA_QUE_COBRA.includes('SUSPENSA'));
    assert.deepEqual([...STATUS_PAGAMENTO_QUE_ABATE], ['PARCIAL', 'RECEBIDO']);
    assert.deepEqual([...STATUS_FATURA_PAGAVEIS], ['ABERTA', 'VENCIDA']);
  });
});

describe('financeiro — competência e soma', () => {
  test('competência é AAAA-MM de mês que existe', () => {
    assert.ok(eCompetencia('2026-01'));
    assert.ok(eCompetencia('2026-12'));
    assert.ok(!eCompetencia('2026-13'));
    assert.ok(!eCompetencia('2026-00'));
    assert.ok(!eCompetencia('2026-1'));
    assert.ok(!eCompetencia('2026-12-01'));
    assert.ok(!eCompetencia(''));
    assert.ok(!eCompetencia(202_612));
  });

  test('competência se lê em português', () => {
    assert.equal(formatarCompetencia('2026-03'), '03/2026');
    // Valor inválido volta como veio: a tela não inventa mês.
    assert.equal(formatarCompetencia('2026-13'), '2026-13');
  });

  test('a soma dos itens é feita em centavos inteiros', () => {
    assert.equal(somarItens([]), 0);
    assert.equal(
      somarItens([
        { quantidade: 1, valorUnitarioCentavos: 250_000 },
        { quantidade: 3, valorUnitarioCentavos: 15_050 },
      ]),
      295_150,
    );
    // Desconto é item negativo, e a soma o respeita.
    assert.equal(
      somarItens([
        { quantidade: 1, valorUnitarioCentavos: 250_000 },
        { quantidade: 1, valorUnitarioCentavos: -50_000 },
      ]),
      200_000,
    );
  });

  test('toda periodicidade de pagamento tem a sua contagem de meses', () => {
    for (const p of PERIODICIDADES_PAGAMENTO) {
      assert.ok(p in MESES_POR_PERIODICIDADE, `${p} sem contagem de meses`);
    }
    assert.equal(MESES_POR_PERIODICIDADE.ANUAL, 12);
  });
});
