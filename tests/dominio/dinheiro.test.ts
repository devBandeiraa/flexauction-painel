/**
 * Reais escritos à mão ↔ centavos inteiros (tarefa 3.11b).
 *
 * Este é o único lugar do sistema em que texto digitado por uma pessoa se torna
 * um valor de dinheiro, então ele é testado nos dois sentidos e nas bordas:
 * ida e volta, separadores ambíguos, sinal, espaço invisível de planilha, e os
 * casos em que a recusa é a resposta certa.
 *
 * O que estes testes protegem, em ordem:
 *
 *  1. **nenhuma entrada legível vira valor errado em silêncio** — é pior que a
 *     recusa, porque o número errado entra na proposta e ninguém revê;
 *  2. a regra do ponto sozinho é a declarada, e não a que o acaso der;
 *  3. mais de duas casas decimais é recusado, nunca arredondado;
 *  4. a volta formata o que a ida leu: `reais(centavos(x)) === x`.
 */
import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import {
  CENTAVOS_POR_REAL,
  centavosParaReais,
  formatarReais,
  reaisParaCentavos,
} from '../../lib/dominio/dinheiro.ts';

describe('reaisParaCentavos', () => {
  test('lê o que uma pessoa escreve em português', () => {
    assert.equal(reaisParaCentavos('1.200,00'), 120_000);
    assert.equal(reaisParaCentavos('1200,00'), 120_000);
    assert.equal(reaisParaCentavos('1200,5'), 120_050);
    assert.equal(reaisParaCentavos('1200'), 120_000);
    assert.equal(reaisParaCentavos('0,01'), 1);
    assert.equal(reaisParaCentavos(',50'), 50);
    assert.equal(reaisParaCentavos('1.234.567,89'), 123_456_789);
  });

  test('aceita o símbolo da moeda e o espaço invisível de planilha', () => {
    assert.equal(reaisParaCentavos('R$ 1.200,00'), 120_000);
    assert.equal(reaisParaCentavos('r$1200'), 120_000);
    // ` ` e ` ` entram por cópia e cola de PDF e de planilha. Sem
    // tirá-los, um valor correto é recusado e a pessoa relê o mesmo texto no
    // campo sem achar o defeito.
    assert.equal(reaisParaCentavos('R$ 1.200,00'), 120_000);
    assert.equal(reaisParaCentavos('1 200,00'), 120_000);
  });

  test('ponto sozinho: agrupamento exato é milhar, o resto é decimal', () => {
    // A regra declarada no módulo e no texto de ajuda do campo.
    assert.equal(reaisParaCentavos('1.200'), 120_000);
    assert.equal(reaisParaCentavos('1.234.567'), 123_456_700);
    assert.equal(reaisParaCentavos('1.2'), 120);
    assert.equal(reaisParaCentavos('1.23'), 123);
    // Quatro dígitos depois do ponto não é agrupamento de milhar nem decimal
    // de dinheiro: é recusa, e não uma escolha nossa entre as duas leituras.
    assert.equal(reaisParaCentavos('1.2345'), 'invalido');
  });

  test('desconto é negativo, e o sinal sobrevive à leitura', () => {
    assert.equal(reaisParaCentavos('-1.200,00'), -120_000);
    assert.equal(reaisParaCentavos('-0,01'), -1);
    assert.equal(reaisParaCentavos('R$ -50'), -5_000);
  });

  test('campo vazio é null, e não zero', () => {
    // A diferença decide a mensagem: zero inventado aqui gravaria item de
    // valor zero, que a regra recusa com uma frase que não explicaria nada.
    assert.equal(reaisParaCentavos(''), null);
    assert.equal(reaisParaCentavos('   '), null);
    assert.equal(reaisParaCentavos('R$'), null);
    assert.equal(reaisParaCentavos(null), null);
    assert.equal(reaisParaCentavos(undefined), null);
  });

  test('“-0,00” é zero, e não menos zero', () => {
    // `-0` passa por `Number.isSafeInteger` e se compara igual a zero, mas
    // serializa como "-0" no JSON da trilha de auditoria.
    const zero = reaisParaCentavos('-0,00');
    assert.equal(zero, 0);
    assert.equal(Object.is(zero, -0), false);
  });

  test('recusa o que não é número de dinheiro', () => {
    for (const entrada of [
      '1.2OO,00', // letra O no lugar do zero
      'mil',
      '1,2,3',
      '1,2.3',
      '1,005',
      '12.34.56', // agrupamento que não fecha
      '--1',
      '1e3',
      '1 200 reais',
      'R$ ,',
      '.',
      ',',
    ]) {
      assert.equal(reaisParaCentavos(entrada), 'invalido', `aceitou "${entrada}"`);
    }
    assert.equal(reaisParaCentavos(1200), 'invalido');
    assert.equal(reaisParaCentavos({}), 'invalido');
  });

  test('recusa valor que escapa do inteiro exato', () => {
    // Acima de 2^53 a multiplicação já perdeu dígitos, e o número que
    // chegaria ao banco não seria o digitado.
    assert.equal(reaisParaCentavos('999999999999999999,99'), 'invalido');
    assert.equal(reaisParaCentavos(String(Number.MAX_SAFE_INTEGER)), 'invalido');
  });
});

describe('centavosParaReais', () => {
  test('formata com milhar e duas casas', () => {
    assert.equal(centavosParaReais(0), '0,00');
    assert.equal(centavosParaReais(1), '0,01');
    assert.equal(centavosParaReais(120_000), '1.200,00');
    assert.equal(centavosParaReais(123_456_789), '1.234.567,89');
    assert.equal(centavosParaReais(100), '1,00');
  });

  test('o sinal do desconto fica antes do número', () => {
    assert.equal(centavosParaReais(-120_000), '-1.200,00');
    assert.equal(centavosParaReais(-1), '-0,01');
  });

  test('formatarReais põe o símbolo, e só ele', () => {
    assert.equal(formatarReais(120_050), 'R$ 1.200,50');
    // O sinal vem antes do símbolo: numa coluna alinhada à direita, o sinal
    // entre o cifrão e o primeiro dígito desaparece.
    assert.equal(formatarReais(-120_050), '-R$ 1.200,50');
  });

  test('ida e volta: formatar e reler devolve o mesmo centavo', () => {
    const casos = [0, 1, 99, 100, 101, 999, 1_000, 120_000, 123_456_789, -1, -120_000];
    for (const centavos of casos) {
      assert.equal(
        reaisParaCentavos(centavosParaReais(centavos)),
        centavos,
        `a volta perdeu ${centavos}`,
      );
    }
  });

  test('CENTAVOS_POR_REAL é cem, e é de onde a conta sai', () => {
    assert.equal(CENTAVOS_POR_REAL, 100);
    assert.equal(reaisParaCentavos('1,00'), CENTAVOS_POR_REAL);
  });
});
