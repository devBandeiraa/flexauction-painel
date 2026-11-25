/**
 * Estado derivado do documento (seção 7) e liberação do arquivo.
 *
 * O ponto do módulo é não existir `status` gravado no dossiê: o estado vem da
 * versão atual. Estes testes cobram a derivação e as duas perguntas que a
 * aplicação faz em cima dela — "o interessado tem algo a fazer?" e "a exigência
 * está cumprida?".
 */
import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import {
  STATUS_DOCUMENTO,
  DECISOES_DOCUMENTO,
  STATUS_ANTIVIRUS,
  statusDoDocumento,
  rotuloPublicoDocumento,
  descricaoPublicaDocumento,
  rotuloInternoDocumento,
  exigeAcaoDoCliente,
  satisfazExigencia,
  arquivoLiberavel,
  varreduraInconclusiva,
  EXTENSOES_POR_MIME,
  FORMATOS_MIME_PADRAO,
} from '../../lib/dominio/documentos.ts';

describe('status do documento', () => {
  test('sem versão o documento está ausente, não pendente', () => {
    assert.equal(statusDoDocumento(null), 'AUSENTE');
    assert.equal(statusDoDocumento(undefined), 'AUSENTE');
  });

  test('versão enviada e não analisada é pendente', () => {
    assert.equal(statusDoDocumento({ decisao: null }), 'PENDENTE');
  });

  test('cada decisão vira o status de mesmo nome', () => {
    for (const decisao of DECISOES_DOCUMENTO) {
      assert.equal(statusDoDocumento({ decisao }), decisao);
    }
  });

  test('todo status tem rótulo público, descrição e rótulo interno', () => {
    for (const status of STATUS_DOCUMENTO) {
      assert.ok(rotuloPublicoDocumento(status).length > 0, status);
      assert.ok(descricaoPublicaDocumento(status).length > 0, status);
      assert.ok(rotuloInternoDocumento(status).length > 0, status);
    }
  });

  test('status desconhecido falha em voz alta', () => {
    // @ts-expect-error — é exatamente o caso que o módulo precisa recusar.
    assert.throws(() => rotuloPublicoDocumento('INVENTADO'), /desconhecido/i);
  });

  test('só ausente, recusado e reenviar pedem algo do interessado', () => {
    const pedem = STATUS_DOCUMENTO.filter(exigeAcaoDoCliente);
    assert.deepEqual([...pedem], ['AUSENTE', 'RECUSADO', 'REENVIAR']);
  });

  test('só o aprovado cumpre a exigência', () => {
    const cumprem = STATUS_DOCUMENTO.filter(satisfazExigencia);
    assert.deepEqual(
      [...cumprem],
      ['APROVADO'],
      'tratar "em análise" como cumprido deixaria passar documentação não conferida',
    );
  });
});

describe('liberação do arquivo diante do antivírus', () => {
  test('arquivo infectado nunca é entregue', () => {
    assert.equal(arquivoLiberavel('INFECTADO'), false);
  });

  test('arquivo ainda não varrido não é entregue', () => {
    assert.equal(
      arquivoLiberavel('PENDENTE'),
      false,
      'entregar antes da varredura é entregar o que o antivírus existe para barrar',
    );
  });

  test('sem varredura disponível o arquivo sai, mas o estado é inconclusivo', () => {
    for (const status of ['ERRO', 'NAO_VERIFICADO'] as const) {
      assert.equal(arquivoLiberavel(status), true, status);
      assert.equal(varreduraInconclusiva(status), true, status);
    }
    assert.equal(varreduraInconclusiva('LIMPO'), false);
    assert.equal(varreduraInconclusiva('PENDENTE'), false);
  });

  test('todo status de antivírus tem resposta definida', () => {
    for (const status of STATUS_ANTIVIRUS) {
      assert.equal(typeof arquivoLiberavel(status), 'boolean', status);
    }
  });
});

describe('formatos aceitos', () => {
  test('todo formato padrão tem extensão mapeada', () => {
    for (const mime of FORMATOS_MIME_PADRAO) {
      const extensoes = EXTENSOES_POR_MIME[mime];
      assert.ok(extensoes && extensoes.length > 0, `${mime} sem extensão`);
    }
  });

  test('o mapa não tem formato além dos aceitos', () => {
    assert.deepEqual(Object.keys(EXTENSOES_POR_MIME).sort(), [...FORMATOS_MIME_PADRAO].sort());
  });
});
