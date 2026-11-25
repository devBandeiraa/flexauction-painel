import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import {
  NOME_COOKIE_CSRF,
  NOME_COOKIE_CSRF_ANONIMO,
  gerarTokenCsrf,
  metodoMuta,
  opcoesCookieCsrf,
  origemPropria,
  validarTokenCsrf,
  verificarOrigem,
  vinculoDe,
} from '../../lib/seguranca/csrf.ts';

const VINCULO = vinculoDe('CENTRAL', 'ses_123');

function cabecalhos(valores: Record<string, string>): Headers {
  return new Headers(valores);
}

describe('CSRF — método', () => {
  test('GET, HEAD e OPTIONS não mutam; o resto muta', () => {
    for (const m of ['GET', 'get', 'HEAD', 'OPTIONS']) {
      assert.equal(metodoMuta(m), false, `${m} não deveria mutar`);
    }
    for (const m of ['POST', 'put', 'PATCH', 'DELETE']) {
      assert.equal(metodoMuta(m), true, `${m} deveria mutar`);
    }
  });
});

describe('CSRF — token', () => {
  test('token válido no cookie e no formulário passa', () => {
    const token = gerarTokenCsrf(VINCULO);
    assert.deepEqual(validarTokenCsrf(token, token, VINCULO), { ok: true });
  });

  test('cada token é único', () => {
    const vistos = new Set(Array.from({ length: 50 }, () => gerarTokenCsrf(VINCULO)));
    assert.equal(vistos.size, 50);
  });

  test('sem cookie, sem token ou com valores divergentes, recusa', () => {
    const token = gerarTokenCsrf(VINCULO);
    const outro = gerarTokenCsrf(VINCULO);

    assert.deepEqual(validarTokenCsrf(null, token, VINCULO), {
      ok: false,
      motivo: 'cookie_ausente',
    });
    assert.deepEqual(validarTokenCsrf(token, null, VINCULO), {
      ok: false,
      motivo: 'token_ausente',
    });
    assert.deepEqual(validarTokenCsrf(token, outro, VINCULO), {
      ok: false,
      motivo: 'token_divergente',
    });
  });

  test('token forjado sem a chave da aplicação é recusado', () => {
    const forjado = 'noncefalso.assinaturafalsa';
    assert.deepEqual(validarTokenCsrf(forjado, forjado, VINCULO), {
      ok: false,
      motivo: 'assinatura_invalida',
    });
  });

  test('token sem a parte da assinatura é recusado', () => {
    const semAssinatura = 'apenasnonce';
    assert.deepEqual(validarTokenCsrf(semAssinatura, semAssinatura, VINCULO), {
      ok: false,
      motivo: 'token_malformado',
    });
  });

  test('assinatura alterada em um caractere é recusada', () => {
    const token = gerarTokenCsrf(VINCULO);
    const [nonce, assinatura] = token.split('.') as [string, string];
    const trocado = assinatura[0] === 'A' ? 'B' : 'A';
    const alterado = `${nonce}.${trocado}${assinatura.slice(1)}`;
    assert.deepEqual(validarTokenCsrf(alterado, alterado, VINCULO), {
      ok: false,
      motivo: 'assinatura_invalida',
    });
  });

  test('token de outra sessão não serve: o vínculo está na assinatura', () => {
    const daSessaoA = gerarTokenCsrf(vinculoDe('CENTRAL', 'ses_aaa'));
    const resultado = validarTokenCsrf(
      daSessaoA,
      daSessaoA,
      vinculoDe('CENTRAL', 'ses_bbb'),
    );
    assert.deepEqual(resultado, { ok: false, motivo: 'assinatura_invalida' });
  });

  test('token da tela pública de login não serve a uma mutação com sessão', () => {
    const anonimo = gerarTokenCsrf(vinculoDe('CENTRAL', null));
    assert.deepEqual(validarTokenCsrf(anonimo, anonimo, vinculoDe('CENTRAL', 'ses_1')), {
      ok: false,
      motivo: 'assinatura_invalida',
    });
  });

  test('token de uma área não serve a outra', () => {
    const doPainel = gerarTokenCsrf(vinculoDe('PAINEL', null));
    assert.deepEqual(validarTokenCsrf(doPainel, doPainel, vinculoDe('CENTRAL', null)), {
      ok: false,
      motivo: 'assinatura_invalida',
    });
  });
});

describe('CSRF — origem', () => {
  const propria = origemPropria();

  test('Origin igual à da aplicação passa', () => {
    assert.deepEqual(verificarOrigem(cabecalhos({ origin: propria })), { ok: true });
  });

  test('Origin de outro site é recusada', () => {
    assert.deepEqual(verificarOrigem(cabecalhos({ origin: 'https://atacante.test' })), {
      ok: false,
      motivo: 'origem_externa',
    });
  });

  test('Origin "null" (formulário de documento opaco) não passa por omissão', () => {
    assert.deepEqual(verificarOrigem(cabecalhos({ origin: 'null' })), {
      ok: false,
      motivo: 'origem_ausente',
    });
  });

  test('sem Origin, cai para Referer', () => {
    assert.deepEqual(verificarOrigem(cabecalhos({ referer: `${propria}/central/faturas` })), {
      ok: true,
    });
    assert.deepEqual(verificarOrigem(cabecalhos({ referer: 'https://atacante.test/x' })), {
      ok: false,
      motivo: 'origem_externa',
    });
  });

  test('sem Origin e sem Referer, só Sec-Fetch-Site same-origin salva', () => {
    assert.deepEqual(verificarOrigem(cabecalhos({ 'sec-fetch-site': 'same-origin' })), {
      ok: true,
    });
    assert.deepEqual(verificarOrigem(cabecalhos({ 'sec-fetch-site': 'cross-site' })), {
      ok: false,
      motivo: 'origem_ausente',
    });
    // `none` é navegação digitada ou favorito. Não existe mutação legítima
    // assim, e aceitar seria abrir uma porta que nenhum formulário usa.
    assert.deepEqual(verificarOrigem(cabecalhos({ 'sec-fetch-site': 'none' })), {
      ok: false,
      motivo: 'origem_ausente',
    });
    assert.deepEqual(verificarOrigem(cabecalhos({})), { ok: false, motivo: 'origem_ausente' });
  });

  test('Origin malformada é recusada em vez de ignorada', () => {
    assert.deepEqual(verificarOrigem(cabecalhos({ origin: 'nao-e-url' })), {
      ok: false,
      motivo: 'origem_malformada',
    });
  });

  test('subdomínio parecido não conta como própria origem', () => {
    assert.deepEqual(
      verificarOrigem(cabecalhos({ origin: 'http://localhost.atacante.test:3001' })),
      { ok: false, motivo: 'origem_externa' },
    );
  });
});

describe('CSRF — cookie', () => {
  test('cada área tem nome de cookie próprio', () => {
    const nomes = Object.values(NOME_COOKIE_CSRF);
    assert.equal(new Set(nomes).size, nomes.length);
  });

  test('o cookie é httpOnly e SameSite=Lax', () => {
    const o = opcoesCookieCsrf('CENTRAL', 'ses_1');
    assert.equal(o.httpOnly, true);
    assert.equal(o.sameSite, 'lax');
    assert.equal(o.name, NOME_COOKIE_CSRF.CENTRAL);
    assert.ok(o.maxAge > 0);
  });

  test('sem sessão, as opções apontam para o cofre anônimo', () => {
    assert.equal(opcoesCookieCsrf('CENTRAL').name, NOME_COOKIE_CSRF_ANONIMO.CENTRAL);
  });

  test('fora de produção o cookie não exige Secure (localhost é http)', () => {
    assert.equal(opcoesCookieCsrf('PAINEL').secure, process.env.NODE_ENV === 'production');
  });
});
