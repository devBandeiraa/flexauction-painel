/**
 * Vocabulário do CRM: classificação, canal e tipo de interação.
 *
 * O que interessa testar aqui é o comportamento diante de valor ausente ou
 * desconhecido, porque é dele que sai texto de tela: "sem classificação" e
 * "não informado" dizem a verdade, e inventar rótulo faria a tela afirmar o
 * que ninguém registrou.
 */
import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import {
  CLASSIFICACOES_LEAD,
  CANAIS_INTERACAO,
  CANAIS_ORIGEM,
  TIPOS_INTERACAO,
  STATUS_TAREFA,
  eClassificacaoLead,
  eCanalInteracao,
  eCanalOrigem,
  eTipoInteracao,
  eStatusTarefa,
  classificacaoRotulo,
  canalRotulo,
  canalOrigemRotulo,
  tipoInteracaoRotulo,
} from '../../lib/dominio/crm.ts';

describe('crm — reconhecimento de valor', () => {
  test('cada lista reconhece os próprios valores e recusa o resto', () => {
    const casos = [
      { lista: CLASSIFICACOES_LEAD, reconhece: eClassificacaoLead },
      { lista: CANAIS_INTERACAO, reconhece: eCanalInteracao },
      { lista: CANAIS_ORIGEM, reconhece: eCanalOrigem },
      { lista: TIPOS_INTERACAO, reconhece: eTipoInteracao },
      { lista: STATUS_TAREFA, reconhece: eStatusTarefa },
    ] as const;

    for (const { lista, reconhece } of casos) {
      for (const valor of lista) assert.ok(reconhece(valor), `deveria reconhecer ${valor}`);
      for (const ruim of [null, undefined, '', 'QUALQUER', 0, {}, []]) {
        assert.ok(!reconhece(ruim), `não deveria reconhecer ${JSON.stringify(ruim)}`);
      }
    }
  });

  test('a classificação é caixa-sensível: "quente" não é QUENTE', () => {
    assert.ok(!eClassificacaoLead('quente'));
  });
});

describe('crm — rótulos de tela', () => {
  test('toda classificação conhecida tem rótulo próprio', () => {
    const rotulos = CLASSIFICACOES_LEAD.map(classificacaoRotulo);
    assert.equal(new Set(rotulos).size, CLASSIFICACOES_LEAD.length);
    assert.ok(!rotulos.includes('Sem classificação'));
  });

  test('sem classificação registrada, a tela diz isso', () => {
    for (const vazio of [null, undefined, '', 'INVENTADO']) {
      assert.equal(classificacaoRotulo(vazio), 'Sem classificação');
    }
  });

  test('canal ausente ou desconhecido vira "Não informado"', () => {
    for (const vazio of [null, undefined, '', 'POMBO_CORREIO']) {
      assert.equal(canalRotulo(vazio), 'Não informado');
      assert.equal(canalOrigemRotulo(vazio), 'Não informado');
    }
    assert.equal(canalRotulo('WHATSAPP'), 'WhatsApp');
    assert.equal(canalOrigemRotulo('BUSCA_ORGANICA'), 'Busca orgânica');
  });

  test('todo canal e todo tipo conhecidos têm rótulo distinto', () => {
    assert.equal(new Set(CANAIS_INTERACAO.map(canalRotulo)).size, CANAIS_INTERACAO.length);
    assert.equal(new Set(CANAIS_ORIGEM.map(canalOrigemRotulo)).size, CANAIS_ORIGEM.length);
    assert.equal(new Set(TIPOS_INTERACAO.map(tipoInteracaoRotulo)).size, TIPOS_INTERACAO.length);
  });

  test('"Não informado" é rótulo de canal de origem e também valor da lista', () => {
    // `NAO_INFORMADO` é opção explícita em `lead_origens.canal`: o padrão da
    // coluna. O rótulo do valor e o rótulo da ausência coincidem de propósito.
    assert.ok((CANAIS_ORIGEM as readonly string[]).includes('NAO_INFORMADO'));
    assert.equal(canalOrigemRotulo('NAO_INFORMADO'), canalOrigemRotulo(null));
  });
});
