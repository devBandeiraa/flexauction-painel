import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import {
  CABECALHOS_SEM_CACHE,
  cabecalhosSeguranca,
  politicaConteudo,
} from '../../lib/seguranca/cabecalhos.ts';

const NONCE = 'abc123nonce';

function diretivas(csp: string): Map<string, string> {
  const mapa = new Map<string, string>();
  for (const parte of csp.split(';')) {
    const limpo = parte.trim();
    if (limpo === '') continue;
    const corte = limpo.indexOf(' ');
    if (corte < 0) mapa.set(limpo, '');
    else mapa.set(limpo.slice(0, corte), limpo.slice(corte + 1));
  }
  return mapa;
}

describe('cabeçalhos de segurança', () => {
  test('a seção 8 exige CSP, nosniff, frame-options e referrer-policy', () => {
    const c = cabecalhosSeguranca({ nonce: NONCE, producao: true });
    assert.ok(c['Content-Security-Policy']);
    assert.equal(c['X-Content-Type-Options'], 'nosniff');
    assert.equal(c['X-Frame-Options'], 'DENY');
    assert.equal(c['Referrer-Policy'], 'strict-origin-when-cross-origin');
  });

  test('HSTS só em produção, com includeSubDomains e sem preload', () => {
    const prod = cabecalhosSeguranca({ nonce: NONCE, producao: true });
    const dev = cabecalhosSeguranca({ nonce: NONCE, producao: false });

    const hsts = prod['Strict-Transport-Security'];
    assert.ok(hsts, 'produção precisa de HSTS');
    assert.match(hsts, /max-age=\d{7,}/);
    assert.match(hsts, /includeSubDomains/);
    assert.ok(!hsts.includes('preload'), 'preload é decisão humana, não automática');

    assert.equal(
      dev['Strict-Transport-Security'],
      undefined,
      'HSTS em localhost atrapalharia outros projetos da mesma máquina',
    );
  });

  test('a CSP carrega o nonce da requisição e nega object, base e enquadramento', () => {
    const d = diretivas(politicaConteudo({ nonce: NONCE, producao: true }));
    assert.match(d.get('script-src') ?? '', new RegExp(`'nonce-${NONCE}'`));
    assert.equal(d.get('object-src'), "'none'");
    assert.equal(d.get('base-uri'), "'none'");
    assert.equal(d.get('frame-ancestors'), "'none'");
    assert.equal(d.get('form-action'), "'self'");
    assert.equal(d.get('default-src'), "'self'");
  });

  test('em produção a CSP não abre unsafe-eval para script', () => {
    const prod = politicaConteudo({ nonce: NONCE, producao: true });
    assert.ok(!prod.includes("'unsafe-eval'"), 'unsafe-eval em produção anula a CSP');
    assert.match(prod, /upgrade-insecure-requests/);

    // Em desenvolvimento o hot reload do Next.js precisa de eval e websocket.
    const dev = politicaConteudo({ nonce: NONCE, producao: false });
    assert.match(dev, /'unsafe-eval'/);
    assert.match(dev, /connect-src [^;]*ws:/);
  });

  test('nonce diferente gera CSP diferente', () => {
    const a = politicaConteudo({ nonce: 'um', producao: true });
    const b = politicaConteudo({ nonce: 'dois', producao: true });
    assert.notEqual(a, b);
  });

  test('o módulo é puro: nada de node: nem process.env', async () => {
    const { readFile } = await import('node:fs/promises');
    const bruto = await readFile('lib/seguranca/cabecalhos.ts', 'utf8');
    // Sem comentários: a única menção a process.env no módulo é a linha de
    // documentação que diz justamente que ele não usa process.env.
    const fonte = bruto.replaceAll(/\/\*[\s\S]*?\*\/|\/\/.*/g, '');
    assert.ok(
      !fonte.includes("from 'node:"),
      'o middleware roda na borda e quebraria com import de node:*',
    );
    assert.ok(!fonte.includes('process.env'), 'o módulo recebe tudo por parâmetro');
  });

  test('resposta autenticada tem Cache-Control no-store', () => {
    assert.match(CABECALHOS_SEM_CACHE['Cache-Control'] ?? '', /no-store/);
  });
});
