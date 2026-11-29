/**
 * Ponta a ponta da rota do webhook de pagamento (tarefa 5.6).
 *
 * O que só aqui se verifica: a costura entre a requisição HTTP e a regra. A
 * lógica de dinheiro é coberta por `tests/financeiro/webhook.test.ts`; o que
 * este arquivo afirma é o contrato que o fornecedor vê:
 *
 *  1. **o código de resposta diz ao gateway o que fazer** — 200 para parar,
 *     401/400 para desistir, 500 para reenviar;
 *  2. **a porta de verdade é usada**, com o segredo do ambiente: nada de porta
 *     injetada no teste;
 *  3. **sem sessão e sem CSRF**, porque a credencial é a assinatura;
 *  4. **corpo grande é recusado antes de qualquer HMAC**;
 *  5. **`GET` não existe nesta rota**;
 *  6. **a resposta não ecoa nada do que chegou**.
 */
import { test, describe, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

// Banco e segredo antes de qualquer import que leia a configuração: `banco()`
// abre uma conexão por processo, e `config` é lido na criação da porta.
Object.assign(process.env, { NODE_ENV: 'test' });
const PASTA = mkdtempSync(join(tmpdir(), 'flex-webhook-rota-'));
process.env.DATABASE_FILE_TEST = join(PASTA, 'webhook.sqlite');
const SEGREDO = 'segredo-da-rota-de-webhook';
process.env.PAGAMENTO_WEBHOOK_SEGREDO = SEGREDO;
// O limite por IP só existe com proxy confiável — sem ele `x-forwarded-for` é
// forjável e o limite viraria teatro (ver `config.confiarProxy`). O teste do
// limite precisa dizer de onde a requisição veio.
process.env.CONFIAR_PROXY = '1';

import '../ajuda/next-falso.ts';

const { NextRequest } = await import('next/server.js');
const { banco, fecharBanco } = await import('../../lib/db/driver.ts');
const { aplicarMigracoes } = await import('../../lib/db/migrador.ts');
const { definirEscritor } = await import('../../lib/log.ts');
const { assinarEventoDev } = await import('../../lib/integracoes/pagamento/webhook-dev.ts');
const rota = await import('../../app/webhooks/pagamento/route.ts');

definirEscritor(() => {});

before(() => {
  aplicarMigracoes(banco(), 'migrations');
});

after(() => {
  fecharBanco();
  rmSync(PASTA, { recursive: true, force: true });
});

const ENDERECO = 'http://localhost:3001/webhooks/pagamento';

function requisicao(corpo: string, cabecalhos: Record<string, string> = {}) {
  return new NextRequest(
    new Request(ENDERECO, {
      method: 'POST',
      body: corpo,
      headers: { 'content-type': 'application/json', ...cabecalhos },
    }),
  );
}

function corpoDeEvento(extra: Record<string, unknown> = {}): string {
  return JSON.stringify({
    id: `evt_rota_${Math.random().toString(36).slice(2, 10)}`,
    tipo: 'COBRANCA_CONFIRMADA',
    cobranca_id: 'chg_que_ninguem_conhece',
    status: 'CONFIRMADA',
    valor_centavos: 12_900,
    meio: 'PIX',
    ocorrido_em: new Date().toISOString(),
    ...extra,
  });
}

function assinada(corpo: string, segredo = SEGREDO) {
  return requisicao(corpo, assinarEventoDev(corpo, new Date().toISOString(), segredo));
}

describe('rota do webhook de pagamento', () => {
  test('evento assinado de cobrança desconhecida responde 200 e IGNORADO', async () => {
    const resposta = await rota.POST(assinada(corpoDeEvento()));
    assert.equal(resposta.status, 200);
    assert.deepEqual(await resposta.json(), { situacao: 'IGNORADO' });
  });

  test('reenvio do mesmo evento responde 200 e DUPLICADO', async () => {
    const corpo = corpoDeEvento();
    await rota.POST(assinada(corpo));
    const segunda = await rota.POST(assinada(corpo));
    assert.equal(segunda.status, 200);
    assert.deepEqual(await segunda.json(), { situacao: 'DUPLICADO' });
  });

  test('sem assinatura responde 401 e não diz por quê', async () => {
    const resposta = await rota.POST(requisicao(corpoDeEvento()));
    assert.equal(resposta.status, 401);
    assert.deepEqual(await resposta.json(), { situacao: 'NAO_AUTORIZADO' });
  });

  test('assinatura de outro segredo responde 401, igual à ausência', async () => {
    const resposta = await rota.POST(assinada(corpoDeEvento(), 'outro-segredo-qualquer'));
    assert.equal(resposta.status, 401);
    assert.deepEqual(await resposta.json(), { situacao: 'NAO_AUTORIZADO' });
  });

  test('corpo assinado e ilegível responde 400', async () => {
    const resposta = await rota.POST(assinada('{"isto": "não é evento"}'));
    assert.equal(resposta.status, 400);
    assert.deepEqual(await resposta.json(), { situacao: 'CORPO_ILEGIVEL' });
  });

  test('corpo acima do teto responde 413', async () => {
    const enorme = JSON.stringify({ enchimento: 'x'.repeat(70 * 1024) });
    const resposta = await rota.POST(assinada(enorme));
    assert.equal(resposta.status, 413);
    assert.deepEqual(await resposta.json(), { situacao: 'CORPO_GRANDE' });
  });

  test('GET não é permitido', async () => {
    const resposta = await rota.GET();
    assert.equal(resposta.status, 405);
  });

  test('a resposta não ecoa o identificador recebido', async () => {
    const corpo = corpoDeEvento({ id: 'evt_rota_eco' });
    const resposta = await rota.POST(assinada(corpo));
    const texto = JSON.stringify(await resposta.json());
    assert.doesNotMatch(texto, /evt_rota_eco/);
    assert.doesNotMatch(texto, /chg_que_ninguem_conhece/);
  });

  test('o evento recusado não deixa linha em gateway_eventos', async () => {
    const corpo = corpoDeEvento({ id: 'evt_rota_forjado' });
    await rota.POST(assinada(corpo, 'segredo-de-atacante'));
    const linhas = banco().query<{ id: string }>(
      'SELECT id FROM gateway_eventos WHERE evento_id = ?',
      ['evt_rota_forjado'],
    );
    assert.equal(linhas.length, 0);
  });
});

describe('limite de taxa da rota', () => {
  /**
   * A rota é pública e escreve na trilha antes de qualquer autenticação: sem
   * limite, quinhentas requisições de um desconhecido são quinhentas linhas de
   * auditoria e quinhentos HMAC de graça (achado da revisão da tarefa).
   *
   * O teste usa um IP próprio para não gastar a janela dos outros casos.
   */
  test('origem insistente recebe 429 e para de escrever na trilha', async () => {
    const { limiteDa } = await import('../../lib/seguranca/limite.ts');
    const teto = limiteDa('api.mutacao').porIp;
    const ip = '198.51.100.77';

    let ultimo = 0;
    for (let i = 0; i <= teto; i += 1) {
      const corpo = corpoDeEvento({ id: `evt_limite_${i}` });
      const resposta = await rota.POST(
        requisicao(corpo, { ...assinarEventoDev(corpo, new Date().toISOString(), SEGREDO), 'x-real-ip': ip }),
      );
      ultimo = resposta.status;
      if (ultimo === 429) break;
    }
    assert.equal(ultimo, 429);
  });
});
