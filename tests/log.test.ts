import { test, describe, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { log, redigir, definirEscritor, MARCA_REDIGIDO } from '../lib/log.ts';

function capturar(): { linhas: string[]; registros: () => Record<string, unknown>[] } {
  const linhas: string[] = [];
  definirEscritor((l) => linhas.push(l));
  return {
    linhas,
    registros: () => linhas.map((l) => JSON.parse(l) as Record<string, unknown>),
  };
}

afterEach(() => definirEscritor(null));

describe('log estruturado', () => {
  test('cada evento sai como uma linha JSON com carimbo, nível e evento', () => {
    const c = capturar();
    log.info('login.sucesso', { userId: 'usr_1', area: 'CENTRAL' });

    assert.equal(c.linhas.length, 1);
    const r = c.registros()[0];
    assert.ok(r);
    assert.equal(r.nivel, 'info');
    assert.equal(r.evento, 'login.sucesso');
    assert.equal(r.userId, 'usr_1');
    assert.match(String(r.ts), /^\d{4}-\d{2}-\d{2}T/);
  });

  test('senha, token e segredo não aparecem na saída', () => {
    const c = capturar();
    log.warn('login.falha', {
      email: 'ana@alfa.test',
      senha: 'SenhaSuperSecreta123',
      senha_hash: 'scrypt$1$abc',
      token: 'abc123',
      tokenDeSessao: 'xyz789',
      APP_SECRET: 'segredo-de-producao',
      authorization: 'Bearer abc.def.ghi',
      cookie: 'flex_central=valor',
    });

    const bruto = c.linhas.join('\n');
    for (const vazado of [
      'SenhaSuperSecreta123',
      'scrypt$1$abc',
      'abc123',
      'xyz789',
      'segredo-de-producao',
      'flex_central=valor',
    ]) {
      assert.ok(!bruto.includes(vazado), `vazou no log: ${vazado}`);
    }
    // O que não é segredo continua legível: log redigido ainda tem de servir.
    assert.ok(bruto.includes('ana@alfa.test'));

    const r = c.registros()[0];
    assert.equal(r?.senha, MARCA_REDIGIDO);
    assert.equal(r?.token, MARCA_REDIGIDO);
    assert.equal(r?.APP_SECRET, MARCA_REDIGIDO);
  });

  test('a redação alcança objeto aninhado, lista, Map e Set', () => {
    const c = capturar();
    log.error('erro.requisicao', {
      requisicao: {
        cabecalhos: { authorization: 'Bearer segredo', aceita: 'application/json' },
        corpo: { usuarios: [{ nome: 'Ana', senha: 'p1' }, { nome: 'Bia', senha: 'p2' }] },
      },
      mapa: new Map([['csrf_token', 'valor-csrf']]),
      conjunto: new Set(['publico']),
    });

    const bruto = c.linhas.join('\n');
    for (const vazado of ['Bearer segredo', 'p1', 'p2', 'valor-csrf']) {
      assert.ok(!bruto.includes(vazado), `vazou no log: ${vazado}`);
    }
    assert.ok(bruto.includes('Ana'));
    assert.ok(bruto.includes('publico'));
  });

  test('valor com cara de credencial é redigido mesmo em campo de nome inocente', () => {
    const r = redigir({
      observacao: 'Bearer abcdefghij',
      jwt: 'aaaaaaaaaaaa.bbbbbbbbbbbb.cccccccccccc',
      hexLongo: 'a'.repeat(64),
      texto: 'tudo normal por aqui',
    }) as Record<string, unknown>;
    assert.equal(r.observacao, MARCA_REDIGIDO);
    assert.equal(r.jwt, MARCA_REDIGIDO);
    assert.equal(r.hexLongo, MARCA_REDIGIDO);
    assert.equal(r.texto, 'tudo normal por aqui');
  });

  test('objeto cíclico, profundidade e erro não derrubam o log', () => {
    const c = capturar();
    const ciclico: Record<string, unknown> = { nome: 'raiz' };
    ciclico.eu = ciclico;

    assert.doesNotThrow(() => log.error('erro.inesperado', {
      ciclico,
      erro: new Error('falhou de propósito'),
    }));

    const r = c.registros()[0];
    assert.equal(r?.evento, 'erro.inesperado');
    const erro = r?.erro as Record<string, unknown>;
    assert.equal(erro.mensagem, 'falhou de propósito');
    assert.equal((r?.ciclico as Record<string, unknown>).eu, '[cíclico]');
  });

  test('nível abaixo do configurado não é emitido', () => {
    const anterior = process.env.LOG_NIVEL;
    try {
      Reflect.set(process.env, 'LOG_NIVEL', 'warn');
      const c = capturar();
      log.debug('ignorado');
      log.info('ignorado');
      log.warn('emitido');
      log.error('emitido');
      assert.deepEqual(
        c.registros().map((r) => r.evento),
        ['emitido', 'emitido'],
      );
    } finally {
      if (anterior === undefined) Reflect.deleteProperty(process.env, 'LOG_NIVEL');
      else Reflect.set(process.env, 'LOG_NIVEL', anterior);
    }
  });
});
