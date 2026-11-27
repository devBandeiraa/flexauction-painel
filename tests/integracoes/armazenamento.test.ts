/**
 * Armazenamento privado de documentos (tarefa 2.10, seções 4.4 e 8).
 *
 * O que estes testes cobram é o conjunto de regras que faz o armazenamento ser
 * privado de verdade: chave que não vira caminho de sistema, raiz fora de pasta
 * pública, adaptador de desenvolvimento que não sobe em produção, e nenhuma URL
 * em nenhum lugar da porta.
 */
import { test, describe, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, existsSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, sep } from 'node:path';
import {
  criarArmazenamentoLocal,
  definirPortaArmazenamento,
  portaArmazenamento,
  validarChave,
  chaveValida,
  chaveDaVersao,
  chaveDaVersaoPorId,
  extensaoDoMime,
  ChaveInvalidaError,
  ArquivoNaoEncontradoError,
  RaizPublicaError,
  type PortaArmazenamento,
} from '../../lib/integracoes/armazenamento/index.ts';
import {
  AdaptadorDesconhecidoError,
  AdaptadorDeDesenvolvimentoEmProducaoError,
} from '../../lib/integracoes/porta.ts';
import { definirEscritor } from '../../lib/log.ts';

definirEscritor(() => {});

function definirEnv(nome: string, valor: string | undefined): void {
  if (valor === undefined) Reflect.deleteProperty(process.env, nome);
  else Reflect.set(process.env, nome, valor);
}

function raizTemporaria(): string {
  return mkdtempSync(join(tmpdir(), 'flex-doc-'));
}

function arquivoDeTeste(texto = 'conteudo do pdf'): Uint8Array {
  return new TextEncoder().encode(texto);
}

afterEach(() => {
  definirPortaArmazenamento(null);
  definirEnv('ARMAZENAMENTO_ADAPTADOR', undefined);
  definirEnv('ARMAZENAMENTO_LOCAL_RAIZ', undefined);
  definirEnv('NODE_ENV', 'test');
});

describe('validação da chave', () => {
  test('a chave montada pela porta é válida', () => {
    const chave = chaveDaVersao({
      organizationId: 'org_abc123',
      documentoId: 'doc_xyz789',
      numero: 2,
      tipoMime: 'application/pdf',
    });
    assert.equal(chave, 'organizacoes/org_abc123/documentos/doc_xyz789/v2.pdf');
    validarChave(chave);
  });

  // A chave pelo id da versão existe porque o número da versão só pode ser
  // lido dentro da transação, e o arquivo vai para o armazenamento antes dela
  // (D-273). O id nasce no servidor e não depende de leitura nenhuma.
  test('a chave pelo id da versão é válida e não depende do número', () => {
    const chave = chaveDaVersaoPorId({
      organizationId: 'org_abc123',
      versaoId: 'dvs_xyz789',
      tipoMime: 'application/pdf',
    });
    assert.equal(chave, 'organizacoes/org_abc123/documentos/versoes/dvs_xyz789.pdf');
    validarChave(chave);
  });

  test('a chave pelo id recusa id que escaparia do prefixo', () => {
    for (const ruim of ['../fuga', 'dvs/../..', 'dvs a b']) {
      assert.throws(
        () =>
          chaveDaVersaoPorId({
            organizationId: 'org_abc123',
            versaoId: ruim,
            tipoMime: 'application/pdf',
          }),
        ChaveInvalidaError,
        ruim,
      );
    }
  });

  test('nada que pareça URL passa', () => {
    for (const ruim of [
      'https://bucket.exemplo/doc.pdf',
      'http://localhost/doc.pdf',
      's3://bucket/doc.pdf',
    ]) {
      assert.throws(() => validarChave(ruim), ChaveInvalidaError, ruim);
    }
  });

  test('nada que suba de pasta passa', () => {
    for (const ruim of [
      '../../etc/passwd',
      'organizacoes/../../segredo',
      'organizacoes/org_a/..',
      '/etc/passwd',
      'organizacoes//org_a/doc.pdf',
      'organizacoes/org_a/',
    ]) {
      assert.throws(() => validarChave(ruim), ChaveInvalidaError, ruim);
    }
  });

  test('caractere fora do alfabeto restrito é recusado', () => {
    for (const ruim of [
      'organizacoes/Org_A/doc.pdf',
      'organizacoes/org a/doc.pdf',
      'organizacoes/org_a/doc\0.pdf',
      'organizacoes\\org_a\\doc.pdf',
      'organizacoes/org_a/relatório.pdf',
      'organizacoes/org_a/doc%2e%2e.pdf',
    ]) {
      assert.equal(chaveValida(ruim), false, ruim);
    }
  });

  test('chave vazia, longa demais e com número de versão inválido são recusadas', () => {
    assert.throws(() => validarChave(''), ChaveInvalidaError);
    assert.throws(() => validarChave('a/'.repeat(300)), ChaveInvalidaError);
    assert.throws(
      () =>
        chaveDaVersao({
          organizationId: 'org_a',
          documentoId: 'doc_a',
          numero: 0,
          tipoMime: 'application/pdf',
        }),
      ChaveInvalidaError,
    );
  });

  test('a extensão vem do tipo MIME, não do nome enviado', () => {
    assert.equal(extensaoDoMime('application/pdf'), 'pdf');
    assert.equal(extensaoDoMime('image/jpeg'), 'jpg');
    assert.equal(extensaoDoMime('image/png'), 'png');
    assert.equal(
      extensaoDoMime('application/x-msdownload'),
      'bin',
      'tipo desconhecido não herda extensão executável',
    );
  });

  test('nome enviado pelo navegador não entra na chave', () => {
    const chave = chaveDaVersao({
      organizationId: 'org_a',
      documentoId: 'doc_a',
      numero: 1,
      tipoMime: 'image/png',
    });
    assert.ok(!chave.includes('..'));
    assert.match(chave, /^organizacoes\/org_a\/documentos\/doc_a\/v1\.png$/);
  });
});

describe('adaptador local', () => {
  test('grava, confere a existência, lê de volta e calcula o sha256', async () => {
    const porta = criarArmazenamentoLocal({ raiz: raizTemporaria() });
    const chave = 'organizacoes/org_a/documentos/doc_a/v1.pdf';
    const conteudo = arquivoDeTeste();

    const gravado = await porta.gravar({ chave, conteudo, tipoMime: 'application/pdf' });
    assert.equal(gravado.chave, chave);
    assert.equal(gravado.tamanhoBytes, conteudo.byteLength);
    assert.match(gravado.sha256, /^[0-9a-f]{64}$/);
    assert.equal(gravado.adaptador, 'local');

    assert.equal(await porta.existe(chave), true);
    const lido = await porta.ler(chave);
    assert.deepEqual(lido.conteudo, conteudo);
    assert.equal(lido.tipoMime, 'application/pdf');
    porta.limpar();
  });

  test('o arquivo fica fora de public/ — nenhum segmento público no caminho', () => {
    const porta = criarArmazenamentoLocal({ raiz: raizTemporaria() });
    const segmentos = porta.raiz().split(sep);
    assert.ok(!segmentos.includes('public'));
    assert.ok(!segmentos.includes('static'));
    porta.limpar();
  });

  test('raiz dentro de public é recusada ao iniciar', () => {
    assert.throws(
      () => criarArmazenamentoLocal({ raiz: join('public', 'documentos') }),
      RaizPublicaError,
      'documento em pasta pública é documento servido por URL',
    );
  });

  test('a porta não devolve URL em lugar nenhum', async () => {
    const porta = criarArmazenamentoLocal({ raiz: raizTemporaria() });
    const chave = 'organizacoes/org_a/documentos/doc_a/v1.pdf';
    const gravado = await porta.gravar({
      chave,
      conteudo: arquivoDeTeste(),
      tipoMime: 'application/pdf',
    });
    const serializado = JSON.stringify(gravado) + JSON.stringify(await porta.ler(chave));
    assert.ok(!/https?:\/\//.test(serializado), 'nenhum campo da porta carrega endereço');
    assert.ok(!('url' in gravado), 'a porta não tem campo de URL');
    porta.limpar();
  });

  test('ler o que não existe é erro nomeado, não exceção crua', async () => {
    const porta = criarArmazenamentoLocal({ raiz: raizTemporaria() });
    await assert.rejects(
      () => porta.ler('organizacoes/org_a/documentos/doc_sumido/v1.pdf'),
      ArquivoNaoEncontradoError,
    );
    assert.equal(await porta.existe('organizacoes/org_a/documentos/doc_sumido/v1.pdf'), false);
    porta.limpar();
  });

  test('chave com travessia não escapa da raiz nem na gravação nem na leitura', async () => {
    const raiz = raizTemporaria();
    const porta = criarArmazenamentoLocal({ raiz });
    await assert.rejects(
      () =>
        porta.gravar({
          chave: '../fora-da-raiz.pdf',
          conteudo: arquivoDeTeste(),
          tipoMime: 'application/pdf',
        }),
      ChaveInvalidaError,
    );
    await assert.rejects(() => porta.ler('../../etc/passwd'), ChaveInvalidaError);
    assert.equal(existsSync(join(raiz, '..', 'fora-da-raiz.pdf')), false);
    porta.limpar();
  });

  test('remover apaga o objeto e o metadado', async () => {
    const raiz = raizTemporaria();
    const porta = criarArmazenamentoLocal({ raiz });
    const chave = 'organizacoes/org_a/documentos/doc_a/v1.pdf';
    await porta.gravar({ chave, conteudo: arquivoDeTeste(), tipoMime: 'application/pdf' });
    await porta.remover(chave);
    assert.equal(await porta.existe(chave), false);
    assert.equal(existsSync(join(raiz, `${chave}.meta.json`)), false);
    porta.limpar();
  });

  test('gravar a mesma chave de novo substitui o conteúdo', async () => {
    const raiz = raizTemporaria();
    const porta = criarArmazenamentoLocal({ raiz });
    const chave = 'organizacoes/org_a/documentos/doc_a/v1.pdf';
    await porta.gravar({ chave, conteudo: arquivoDeTeste('antes'), tipoMime: 'application/pdf' });
    await porta.gravar({ chave, conteudo: arquivoDeTeste('depois'), tipoMime: 'application/pdf' });
    const lido = await porta.ler(chave);
    assert.equal(new TextDecoder().decode(lido.conteudo), 'depois');
    porta.limpar();
  });

  test('o conteúdo gravado não aparece em nenhum lugar legível fora da raiz', async () => {
    const raiz = raizTemporaria();
    const porta = criarArmazenamentoLocal({ raiz });
    const chave = 'organizacoes/org_a/documentos/doc_a/v1.pdf';
    await porta.gravar({ chave, conteudo: arquivoDeTeste('segredo societário'), tipoMime: 'application/pdf' });
    const noDisco = readFileSync(join(raiz, chave), 'utf8');
    assert.equal(noDisco, 'segredo societário');
    assert.ok(porta.raiz().startsWith(join(tmpdir())));
    porta.limpar();
  });
});

describe('escolha do adaptador', () => {
  test('o padrão é o adaptador local', () => {
    definirEnv('ARMAZENAMENTO_LOCAL_RAIZ', raizTemporaria());
    const porta = portaArmazenamento();
    assert.equal(porta.adaptador, 'local');
    assert.equal(porta.realizaOperacaoReal, false);
  });

  test('adaptador inexistente falha dizendo que a escolha é humana', () => {
    definirEnv('ARMAZENAMENTO_ADAPTADOR', 'nuvem-que-ninguem-contratou');
    assert.throws(() => portaArmazenamento(), AdaptadorDesconhecidoError);
  });

  test('o adaptador local recusa iniciar em produção', () => {
    definirEnv('NODE_ENV', 'production');
    try {
      assert.throws(
        () => criarArmazenamentoLocal({ raiz: raizTemporaria() }),
        AdaptadorDeDesenvolvimentoEmProducaoError,
        'disco local de uma instância não é armazenamento de documento de cliente',
      );
    } finally {
      definirEnv('NODE_ENV', 'test');
    }
  });

  test('a porta trocada no processo é a que o resto do código usa', async () => {
    const dublê: PortaArmazenamento = {
      adaptador: 'duble',
      realizaOperacaoReal: false,
      gravar: async (a) => ({
        chave: a.chave,
        tamanhoBytes: 0,
        sha256: '0'.repeat(64),
        adaptador: 'duble',
        gravadoEm: '2026-11-25T00:00:00.000Z',
      }),
      ler: async () => {
        throw new ArquivoNaoEncontradoError('x');
      },
      existe: async () => false,
      remover: async () => {},
    };
    definirPortaArmazenamento(dublê);
    assert.equal(portaArmazenamento().adaptador, 'duble');
  });
});
