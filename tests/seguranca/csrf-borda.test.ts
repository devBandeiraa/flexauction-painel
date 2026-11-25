import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import {
  gerarTokenCsrf,
  validarTokenCsrf,
  vinculoDe,
  NOME_COOKIE_CSRF,
  NOME_COOKIE_CSRF_ANONIMO,
  nomeCookieCsrf,
  areaDaRota,
} from '../../lib/seguranca/csrf.ts';
import { assinarNaBorda, gerarTokenCsrfNaBorda } from '../../lib/seguranca/csrf-borda.ts';

/**
 * O middleware assina na borda (Web Crypto) e o servidor valida no Node
 * (`node:crypto`). Se as duas implementações divergirem, todo primeiro envio de
 * formulário da plataforma passa a falhar — e falha de um jeito difícil de
 * diagnosticar, porque nada parece errado nos dois lados isoladamente. Este
 * arquivo existe para que a divergência apareça como teste vermelho.
 */
describe('paridade entre a assinatura da borda e a do Node', () => {
  test('token gerado na borda é aceito pelo validador do Node', async () => {
    const vinculo = vinculoDe('CENTRAL');
    const token = await gerarTokenCsrfNaBorda(vinculo);
    assert.equal(validarTokenCsrf(token, token, vinculo).ok, true);
  });

  test('a assinatura é idêntica para o mesmo nonce e o mesmo vínculo', async () => {
    const vinculo = vinculoDe('PAINEL', 'ses_abc');
    const doNode = gerarTokenCsrf(vinculo);
    const [nonce, assinaturaNode] = doNode.split('.') as [string, string];
    assert.equal(await assinarNaBorda(nonce, vinculo), assinaturaNode);
  });

  test('token da borda tem o formato nonce.assinatura em base64url sem padding', async () => {
    const token = await gerarTokenCsrfNaBorda(vinculoDe('PUBLICO'));
    assert.match(token, /^[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$/);
    assert.equal(token.includes('='), false);
  });

  test('cada chamada gera nonce novo', async () => {
    const vinculo = vinculoDe('CENTRAL');
    const tokens = new Set(
      await Promise.all([1, 2, 3, 4, 5].map(() => gerarTokenCsrfNaBorda(vinculo))),
    );
    assert.equal(tokens.size, 5);
  });

  test('token da borda de uma área não vale na outra', async () => {
    const token = await gerarTokenCsrfNaBorda(vinculoDe('CENTRAL'));
    const leitura = validarTokenCsrf(token, token, vinculoDe('PAINEL'));
    assert.equal(leitura.ok, false);
    if (leitura.ok) return;
    assert.equal(leitura.motivo, 'assinatura_invalida');
  });

  test('token anônimo da borda não vale para mutação com sessão', async () => {
    const token = await gerarTokenCsrfNaBorda(vinculoDe('CENTRAL'));
    assert.equal(validarTokenCsrf(token, token, vinculoDe('CENTRAL', 'ses_1')).ok, false);
  });
});

describe('areaDaRota — qual cookie o middleware semeia', () => {
  test('cada área tem o seu, e o resto é público', () => {
    assert.equal(areaDaRota('/admin/login'), 'PAINEL');
    assert.equal(areaDaRota('/admin'), 'PAINEL');
    assert.equal(areaDaRota('/central/login'), 'CENTRAL');
    assert.equal(areaDaRota('/central'), 'CENTRAL');
    assert.equal(areaDaRota('/'), 'PUBLICO');
    assert.equal(areaDaRota('/cadastro'), 'PUBLICO');
    // Prefixo parecido não herda a área da outra.
    assert.equal(areaDaRota('/administrativo'), 'PUBLICO');
  });

  test('os três cookies têm nomes distintos', () => {
    const nomes = new Set(Object.values(NOME_COOKIE_CSRF));
    assert.equal(nomes.size, 3);
  });
});

describe('dois cofres de CSRF por área', () => {
  test('o cofre anônimo e o da sessão têm nomes diferentes', () => {
    for (const area of ['PAINEL', 'CENTRAL', 'PUBLICO'] as const) {
      assert.notEqual(NOME_COOKIE_CSRF[area], NOME_COOKIE_CSRF_ANONIMO[area]);
    }
    // Seis nomes, todos distintos: nenhum cofre é alcançável por outra área.
    const todos = [
      ...Object.values(NOME_COOKIE_CSRF),
      ...Object.values(NOME_COOKIE_CSRF_ANONIMO),
    ];
    assert.equal(new Set(todos).size, 6);
  });

  test('o cofre segue o vínculo: sem sessão, anônimo; com sessão, o da sessão', () => {
    assert.equal(nomeCookieCsrf('CENTRAL'), NOME_COOKIE_CSRF_ANONIMO.CENTRAL);
    assert.equal(nomeCookieCsrf('CENTRAL', null), NOME_COOKIE_CSRF_ANONIMO.CENTRAL);
    assert.equal(nomeCookieCsrf('CENTRAL', 'ses_1'), NOME_COOKIE_CSRF.CENTRAL);
  });

  test('sobra de sessão morta não ocupa o lugar do token da tela de login', () => {
    // É este o bug que a separação resolve: o token da sessão vale 12 h e a
    // sessão morre em 1 h de inatividade. Em cofres separados, o login continua
    // lendo o cofre anônimo, que o middleware mantém semeado.
    const daSessaoMorta = gerarTokenCsrf(vinculoDe('CENTRAL', 'ses_morta'));
    const doLogin = gerarTokenCsrf(vinculoDe('CENTRAL'));
    assert.notEqual(
      nomeCookieCsrf('CENTRAL', 'ses_morta'),
      nomeCookieCsrf('CENTRAL'),
    );
    assert.equal(validarTokenCsrf(doLogin, doLogin, vinculoDe('CENTRAL')).ok, true);
    assert.equal(validarTokenCsrf(daSessaoMorta, daSessaoMorta, vinculoDe('CENTRAL')).ok, false);
  });
});
