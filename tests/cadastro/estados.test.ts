/**
 * O texto que a tela mostra quando o envio não chega ao servidor (tarefa 2.21).
 *
 * Por que isto é um teste e não só uma string no componente: esta é a única
 * falha do cadastro que o servidor nunca vê. Não há linha de log, não há estado
 * de resposta e não há nada para auditar — o texto na tela é a resposta
 * inteira. Um teste de função pura não consegue provocar a falha (ela mora no
 * navegador, antes da requisição sair da máquina), então o que dá para proteger
 * é o conteúdo da mensagem: que ela não prometa o que não aconteceu, que aponte
 * a causa medida e que diga o que fazer.
 *
 * A medição que achou a causa está no comentário de `MENSAGEM_ENVIO_SEM_RESPOSTA`
 * e no relatório da fase 2. Em resumo: é o caminho do arquivo passando de 260
 * caracteres no Windows, e não o tamanho do nome.
 */
import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { MENSAGEM_ENVIO_SEM_RESPOSTA } from '../../lib/cadastro/estados.ts';

describe('mensagem de envio que não chegou ao servidor', () => {
  test('diz que o envio não chegou, sem prometer que o arquivo foi recebido', () => {
    assert.match(MENSAGEM_ENVIO_SEM_RESPOSTA, /não chegou ao servidor/);
    assert.doesNotMatch(MENSAGEM_ENVIO_SEM_RESPOSTA, /recebi|enviado com|guardamos/i);
  });

  test('aponta a causa medida, que é o caminho da pasta', () => {
    assert.match(MENSAGEM_ENVIO_SEM_RESPOSTA, /pasta/);
    assert.match(MENSAGEM_ENVIO_SEM_RESPOSTA, /caminho/);
  });

  test('não manda renomear o arquivo: essa causa foi descartada na medição', () => {
    assert.doesNotMatch(MENSAGEM_ENVIO_SEM_RESPOSTA, /renomei|nome do arquivo/i);
  });

  test('oferece uma saída que a pessoa consegue executar', () => {
    assert.match(MENSAGEM_ENVIO_SEM_RESPOSTA, /tente de novo/);
    assert.match(MENSAGEM_ENVIO_SEM_RESPOSTA, /Copie o arquivo para uma pasta mais curta/);
  });

  test('é texto corrido, sem marcação nem jargão de erro de rede', () => {
    assert.doesNotMatch(MENSAGEM_ENVIO_SEM_RESPOSTA, /[<>*_`]|ERR_|MAX_PATH|fetch/);
    assert.ok(MENSAGEM_ENVIO_SEM_RESPOSTA.trim() === MENSAGEM_ENVIO_SEM_RESPOSTA);
  });
});
