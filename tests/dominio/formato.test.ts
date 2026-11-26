/**
 * Formatação de data, hora e tamanho (tarefa 2.19).
 *
 * Teste pequeno e de propósito: estes textos aparecem em toda lista de
 * documento e de histórico, e o erro aqui é do tipo que ninguém revisa — fuso
 * do servidor vazando para a tela, ou "0.5 MB" com ponto no lugar da vírgula.
 */
import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { dataBR, dataHoraBR, tamanhoLegivel } from '../../lib/dominio/formato.ts';

describe('data e hora', () => {
  test('mostra o instante no fuso de Brasília, não em UTC', () => {
    // 12:00 UTC é 09:00 em São Paulo (UTC-3).
    assert.equal(dataHoraBR('2026-11-25T12:00:00.000Z'), '25/11/2026 às 09:00');
    assert.equal(dataBR('2026-11-25T12:00:00.000Z'), '25/11/2026');
  });

  test('a virada do dia em UTC ainda é o dia anterior no Brasil', () => {
    assert.equal(dataBR('2026-11-26T01:30:00.000Z'), '25/11/2026');
  });

  test('data civil não anda para trás: ela não tem fuso', () => {
    // `new Date('2026-11-26')` é meia-noite UTC, que em Brasília é 21h do dia
    // 25. Previsão de fechamento e dia de referência do funil são data civil:
    // o dia escolhido no campo é o dia mostrado, sem conversão nenhuma.
    assert.equal(dataBR('2026-11-26'), '26/11/2026');
    assert.equal(dataBR('2027-01-01'), '01/01/2027');
    assert.equal(dataBR('2026-03-01'), '01/03/2026');
    assert.equal(dataBR('2028-02-29'), '29/02/2028');
  });

  test('data civil impossível não vira texto de aparência legítima', () => {
    // O formato casar não basta: trocar a ordem imprimiria "45/13/2026" com
    // cara de dado. O caminho de instante recusa, e "Invalid Date" pelo menos
    // é visivelmente errado.
    // Dia que não existe vira travessão — e não exceção, que derrubaria a
    // tela inteira por causa de uma linha estranha.
    assert.equal(dataBR('2026-13-45'), '—');
    assert.equal(dataBR('2026-02-31'), '—');
    assert.equal(dataBR('2027-02-29'), '—');
    assert.equal(dataBR('isto não é data'), '—');
  });
});

describe('tamanho de arquivo', () => {
  test('bytes, KB e MB, com vírgula decimal', () => {
    assert.equal(tamanhoLegivel(0), '0 bytes');
    assert.equal(tamanhoLegivel(1), '1 byte');
    assert.equal(tamanhoLegivel(900), '900 bytes');
    assert.equal(tamanhoLegivel(2048), '2 KB');
    assert.equal(tamanhoLegivel(1024 * 1024), '1,0 MB');
    assert.equal(tamanhoLegivel(15 * 1024 * 1024), '15,0 MB');
  });

  test('valor impossível não vira texto estranho na tela', () => {
    assert.equal(tamanhoLegivel(-1), '—');
    assert.equal(tamanhoLegivel(Number.NaN), '—');
  });
});
