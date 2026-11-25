/**
 * Catálogo do questionário de dimensionamento (seção 4.5, tarefa 2.13).
 *
 * O que estes testes protegem:
 *   1. as 14 perguntas da especificação existem, com o formato que a tabela
 *      da seção 4.5 manda;
 *   2. o catálogo é coerente: chave única, opção única, formato que precisa de
 *      lista tem lista, formato que não precisa não tem;
 *   3. "Não sei informar" vale para toda pergunta, e obrigatória cai
 *      exatamente onde a especificação diz "se aplicável" ou "se disponível".
 */
import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import {
  CHAVES_PERGUNTA,
  FORMATOS_PERGUNTA,
  LIMITE_NUMERO,
  OPCAO_NENHUMA,
  OPCAO_OUTRA,
  OPCAO_SIM,
  PERGUNTAS,
  PERGUNTAS_OBRIGATORIAS,
  eOpcaoValida,
  ePerguntaConhecida,
  perguntaPor,
  rotuloDaOpcao,
} from '../../lib/dominio/questionario.ts';

describe('catálogo do questionário', () => {
  test('tem as 14 perguntas da seção 4.5, com o formato de cada uma', () => {
    // A ordem é a da tabela da especificação, e a tela segue esta lista.
    const esperado: [string, string][] = [
      ['funcionarios', 'NUMERO_OU_FAIXA'],
      ['usuarios_sistema', 'NUMERO'],
      ['usuarios_simultaneos', 'NUMERO_OU_FAIXA'],
      ['acessos_mensais', 'NUMERO_OU_FAIXA'],
      ['picos_simultaneos', 'NUMERO_OU_FAIXA'],
      ['processos_mes', 'NUMERO_OU_FAIXA'],
      ['lotes_mes', 'NUMERO_OU_FAIXA'],
      ['lances_mes', 'NUMERO_OU_FAIXA'],
      ['volume_arquivos', 'NUMERO_OU_FAIXA'],
      ['unidades', 'NUMERO'],
      ['integracoes', 'SELECAO_MULTIPLA'],
      ['migracao_dados', 'SIM_NAO'],
      ['modelo_operacao', 'SELECAO'],
      ['necessidades_especiais', 'TEXTO'],
    ];

    assert.equal(PERGUNTAS.length, 14);
    assert.deepEqual(
      PERGUNTAS.map((p) => [p.chave, p.formato]),
      esperado,
    );
  });

  test('toda pergunta tem chave única, rótulo e ajuda', () => {
    assert.equal(new Set(CHAVES_PERGUNTA).size, PERGUNTAS.length);
    for (const pergunta of PERGUNTAS) {
      assert.match(pergunta.chave, /^[a-z][a-z0-9_]*$/, `chave estranha: ${pergunta.chave}`);
      assert.ok(pergunta.rotulo.length > 0, `${pergunta.chave} sem rótulo`);
      assert.ok(pergunta.ajuda.length > 0, `${pergunta.chave} sem texto de ajuda`);
      assert.ok(FORMATOS_PERGUNTA.includes(pergunta.formato));
    }
  });

  test('formato que depende de lista tem lista, e os demais não têm', () => {
    const comLista = ['NUMERO_OU_FAIXA', 'SELECAO', 'SELECAO_MULTIPLA'];
    for (const pergunta of PERGUNTAS) {
      if (comLista.includes(pergunta.formato)) {
        assert.ok(
          (pergunta.opcoes?.length ?? 0) >= 2,
          `${pergunta.chave} é ${pergunta.formato} e precisa de opções`,
        );
      } else {
        assert.equal(pergunta.opcoes, undefined, `${pergunta.chave} não deveria ter opções`);
      }
    }
  });

  test('opção tem chave única e rótulo dentro de cada pergunta', () => {
    for (const pergunta of PERGUNTAS) {
      const chaves = (pergunta.opcoes ?? []).map((o) => o.chave);
      assert.equal(new Set(chaves).size, chaves.length, `${pergunta.chave} repete opção`);
      for (const opcao of pergunta.opcoes ?? []) {
        assert.match(opcao.chave, /^[A-Z][A-Z0-9_]*$/, `opção estranha em ${pergunta.chave}`);
        assert.ok(opcao.rotulo.length > 0, `opção sem rótulo em ${pergunta.chave}`);
      }
    }
  });

  test('pergunta de texto livre declara o campo de texto e o limite', () => {
    // Sem isso a gravação montaria uma resposta com todas as colunas nulas, e
    // o CHECK do banco recusaria na hora do envio.
    for (const pergunta of PERGUNTAS) {
      if (pergunta.formato !== 'TEXTO') continue;
      assert.ok(pergunta.texto, `${pergunta.chave} é TEXTO e precisa do campo de texto`);
      assert.ok((pergunta.texto?.limite ?? 0) > 0);
    }
  });

  test('texto exigido por opção aponta para opção que existe', () => {
    for (const pergunta of PERGUNTAS) {
      const exigidoPor = pergunta.texto?.exigidoPor;
      if (exigidoPor === undefined) continue;
      if (pergunta.formato === 'SIM_NAO') {
        assert.equal(exigidoPor, OPCAO_SIM, `${pergunta.chave} só pode exigir texto no sim`);
      } else {
        assert.ok(
          eOpcaoValida(pergunta, exigidoPor),
          `${pergunta.chave} exige texto por opção inexistente: ${exigidoPor}`,
        );
      }
    }
  });

  test('obrigatórias são todas menos as que a especificação deixa condicionais', () => {
    // Seção 4.5: lances por mês é "se disponível", unidades é "se aplicável",
    // e necessidades especiais é texto livre de complemento.
    assert.deepEqual(
      CHAVES_PERGUNTA.filter((chave) => !PERGUNTAS_OBRIGATORIAS.includes(chave)),
      ['lances_mes', 'unidades', 'necessidades_especiais'],
    );
  });

  test('integrações tem a opção de nenhuma e a opção de outra, com complemento', () => {
    const pergunta = perguntaPor('integracoes');
    assert.ok(pergunta);
    assert.ok(eOpcaoValida(pergunta, OPCAO_NENHUMA));
    assert.ok(eOpcaoValida(pergunta, OPCAO_OUTRA));
    assert.equal(pergunta.texto?.exigidoPor, OPCAO_OUTRA);
  });

  test('modelo de operação oferece judicial, extrajudicial e ambos', () => {
    const pergunta = perguntaPor('modelo_operacao');
    assert.ok(pergunta);
    assert.deepEqual(
      (pergunta.opcoes ?? []).map((o) => o.chave),
      ['JUDICIAL', 'EXTRAJUDICIAL', 'AMBOS'],
    );
  });

  test('volume de arquivos é medido em GB, como a seção 4.5 pede', () => {
    assert.equal(perguntaPor('volume_arquivos')?.unidade, 'GB');
  });

  test('pergunta desconhecida não é inventada', () => {
    assert.equal(perguntaPor('numero_de_funcionarios'), null);
    assert.equal(ePerguntaConhecida('numero_de_funcionarios'), false);
    assert.equal(ePerguntaConhecida('funcionarios'), true);
  });

  test('rótulo de opção só existe para opção da própria pergunta', () => {
    const funcionarios = perguntaPor('funcionarios');
    const lotes = perguntaPor('lotes_mes');
    assert.ok(funcionarios && lotes);
    assert.equal(rotuloDaOpcao(funcionarios, 'ATE_5'), 'Até 5');
    // `ATE_100` é faixa de lotes, não de funcionários.
    assert.equal(rotuloDaOpcao(funcionarios, 'ATE_100'), null);
    assert.equal(eOpcaoValida(funcionarios, 'ATE_100'), false);
    assert.equal(eOpcaoValida(lotes, 'ATE_100'), true);
  });

  test('o teto do número é alto e finito', () => {
    // Alto para não atrapalhar leiloeira grande; finito para barrar o dígito
    // digitado por acidente. Não é limite técnico de nada (seção 4.5).
    assert.ok(LIMITE_NUMERO >= 1_000_000);
    assert.ok(Number.isSafeInteger(LIMITE_NUMERO));
  });
});
