/**
 * O atalho do segredo de desenvolvimento.
 *
 * Ele existia atrelado só a `NODE_ENV`: um contêiner com `NODE_ENV=staging`,
 * ou um servidor próprio que não define a variável, subiria usando
 * `dev-insecure-APP_SECRET` — chave que qualquer pessoa deriva deste
 * repositório, com a qual se forja token de CSRF válido e se decifra todo
 * segredo de segundo fator guardado no banco.
 */
import { test, describe, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { segredoObrigatorio } from '../../lib/config/ambiente.ts';

const ORIGINAIS = { APP_URL: process.env.APP_URL, TESTE_SEGREDO: process.env.TESTE_SEGREDO };

afterEach(() => {
  for (const [nome, valor] of Object.entries(ORIGINAIS)) {
    if (valor === undefined) delete process.env[nome];
    else process.env[nome] = valor;
  }
});

describe('segredo obrigatório', () => {
  test('o valor definido sempre vence', () => {
    process.env.TESTE_SEGREDO = 'valor-de-verdade';
    assert.equal(segredoObrigatorio('TESTE_SEGREDO'), 'valor-de-verdade');
  });

  test('servindo em localhost, o atalho de desenvolvimento vale', () => {
    delete process.env.TESTE_SEGREDO;
    process.env.APP_URL = 'http://localhost:3001';
    assert.equal(segredoObrigatorio('TESTE_SEGREDO'), 'dev-insecure-TESTE_SEGREDO');
  });

  test('servindo em domínio de verdade, a ausência derruba a inicialização', () => {
    delete process.env.TESTE_SEGREDO;
    process.env.APP_URL = 'https://gestao.flexauction.com.br';
    assert.throws(() => segredoObrigatorio('TESTE_SEGREDO'), /obrigatória fora de desenvolvimento/);
  });

  test('APP_URL ilegível não é motivo para afrouxar', () => {
    delete process.env.TESTE_SEGREDO;
    process.env.APP_URL = 'isto-nao-e-url';
    assert.throws(() => segredoObrigatorio('TESTE_SEGREDO'), /obrigatória fora de desenvolvimento/);
  });
});
