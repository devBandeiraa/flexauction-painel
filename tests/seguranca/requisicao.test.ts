import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { bancoMigrado } from '../ajuda/banco.ts';
import {
  CABECALHO_CSRF,
  CAMPO_CSRF,
  nomeCookieCsrf,
  gerarTokenCsrf,
  origemPropria,
  vinculoDe,
} from '../../lib/seguranca/csrf.ts';
import { limiteDa } from '../../lib/seguranca/limite.ts';
import {
  cookieDoCabecalho,
  ipDaRequisicao,
  ipObservado,
  mensagemRecusa,
  protegerMutacao,
  tokenApresentado,
} from '../../lib/seguranca/requisicao.ts';
import { definirEscritor } from '../../lib/log.ts';

const T0 = new Date('2026-11-25T12:00:00.000Z');
const PROPRIA = origemPropria();

definirEscritor(() => {});

type Opcoes = {
  metodo?: string;
  origem?: string | null;
  cookie?: string | null;
  token?: string | null;
  area?: 'PAINEL' | 'CENTRAL' | 'PUBLICO';
  /** Cofre de onde o cookie vem: sem sessão é o anônimo (ver nomeCookieCsrf). */
  sessaoId?: string | null;
};

function requisicao(o: Opcoes = {}) {
  const area = o.area ?? 'CENTRAL';
  const cabecalhos = new Headers();
  if (o.origem !== null) cabecalhos.set('origin', o.origem ?? PROPRIA);
  if (o.cookie) {
    const nome = nomeCookieCsrf(area, o.sessaoId === undefined ? 'ses_1' : o.sessaoId);
    cabecalhos.set('cookie', `${nome}=${o.cookie}`);
  }
  if (o.token) cabecalhos.set(CABECALHO_CSRF, o.token);
  return { method: o.metodo ?? 'POST', headers: cabecalhos };
}

function tokenValido(sessaoId: string | null = 'ses_1', area: 'PAINEL' | 'CENTRAL' | 'PUBLICO' = 'CENTRAL') {
  return gerarTokenCsrf(vinculoDe(area, sessaoId));
}

describe('porteiro de mutação — caminho feliz', () => {
  test('método, origem, token e limites corretos passam', () => {
    const db = bancoMigrado();
    const token = tokenValido();
    const r = protegerMutacao(
      db,
      requisicao({ cookie: token, token }),
      { area: 'CENTRAL', acao: 'api.mutacao', sessaoId: 'ses_1', enderecoDireto: '198.51.100.4' },
      null,
      T0,
    );
    assert.equal(r.ok, true);
    if (r.ok) assert.equal(r.ip, '198.51.100.4');
    db.close();
  });

  test('o token também pode vir no campo oculto do formulário', () => {
    const db = bancoMigrado();
    const token = tokenValido();
    const corpo = new FormData();
    corpo.set(CAMPO_CSRF, token);

    const r = protegerMutacao(
      db,
      requisicao({ cookie: token }),
      { area: 'CENTRAL', acao: 'api.mutacao', sessaoId: 'ses_1' },
      corpo,
      T0,
    );
    assert.equal(r.ok, true);
    db.close();
  });
});

describe('porteiro de mutação — recusas', () => {
  test('método seguro chamando o porteiro é recusado com 405', () => {
    const db = bancoMigrado();
    const token = tokenValido();
    const r = protegerMutacao(
      db,
      requisicao({ metodo: 'GET', cookie: token, token }),
      { area: 'CENTRAL', acao: 'api.mutacao', sessaoId: 'ses_1' },
      null,
      T0,
    );
    assert.equal(r.ok, false);
    if (!r.ok) {
      assert.equal(r.motivo, 'metodo_nao_permitido');
      assert.equal(r.status, 405);
    }
    db.close();
  });

  test('POST de outro site é recusado com 403, mesmo com cookie válido', () => {
    const db = bancoMigrado();
    const token = tokenValido();
    const r = protegerMutacao(
      db,
      requisicao({ origem: 'https://atacante.test', cookie: token, token }),
      { area: 'CENTRAL', acao: 'api.mutacao', sessaoId: 'ses_1' },
      null,
      T0,
    );
    assert.equal(r.ok, false);
    if (!r.ok) {
      assert.equal(r.motivo, 'origem_externa');
      assert.equal(r.status, 403);
    }
    db.close();
  });

  test('cookie presente sem token repetido é recusado — é o ataque clássico', () => {
    const db = bancoMigrado();
    const token = tokenValido();
    const r = protegerMutacao(
      db,
      requisicao({ cookie: token }),
      { area: 'CENTRAL', acao: 'api.mutacao', sessaoId: 'ses_1' },
      null,
      T0,
    );
    assert.equal(r.ok, false);
    if (!r.ok) assert.equal(r.motivo, 'token_ausente');
    db.close();
  });

  test('token de outra sessão é recusado', () => {
    const db = bancoMigrado();
    const token = tokenValido('ses_outra');
    const r = protegerMutacao(
      db,
      requisicao({ cookie: token, token }),
      { area: 'CENTRAL', acao: 'api.mutacao', sessaoId: 'ses_1' },
      null,
      T0,
    );
    assert.equal(r.ok, false);
    if (!r.ok) assert.equal(r.motivo, 'assinatura_invalida');
    db.close();
  });

  test('token do Painel não serve a uma mutação da Central', () => {
    const db = bancoMigrado();
    const doPainel = tokenValido('ses_1', 'PAINEL');
    const cabecalhos = new Headers({
      origin: PROPRIA,
      cookie: `${nomeCookieCsrf('CENTRAL', 'ses_1')}=${doPainel}`,
      [CABECALHO_CSRF]: doPainel,
    });
    const r = protegerMutacao(
      db,
      { method: 'POST', headers: cabecalhos },
      { area: 'CENTRAL', acao: 'api.mutacao', sessaoId: 'ses_1' },
      null,
      T0,
    );
    assert.equal(r.ok, false);
    if (!r.ok) assert.equal(r.motivo, 'assinatura_invalida');
    db.close();
  });

  test('recusa de CSRF não gasta tentativa do limite', () => {
    const db = bancoMigrado();
    protegerMutacao(
      db,
      requisicao({ cookie: null, token: null }),
      { area: 'CENTRAL', acao: 'api.mutacao', sessaoId: 'ses_1' },
      null,
      T0,
    );
    const total = db.one<{ total: number }>(
      'SELECT COUNT(*) AS total FROM rate_limit_eventos',
    )?.total;
    assert.equal(total, 0);
    db.close();
  });

  test('estourar o limite devolve 429 com Retry-After calculado', () => {
    const db = bancoMigrado();
    const limite = limiteDa('senha.reset.solicitar');
    const token = tokenValido(null, 'PUBLICO');
    const contexto = {
      area: 'PUBLICO' as const,
      acao: 'senha.reset.solicitar' as const,
      sessaoId: null,
      identidade: 'ana@alfa.test',
      enderecoDireto: '198.51.100.9',
    };

    for (let i = 0; i < limite.porIdentidade; i += 1) {
      const r = protegerMutacao(
        db,
        requisicao({ cookie: token, token, area: 'PUBLICO', sessaoId: null }),
        contexto,
        null,
        T0,
      );
      assert.equal(r.ok, true, `tentativa ${i + 1} deveria passar`);
    }

    const r = protegerMutacao(
      db,
      requisicao({ cookie: token, token, area: 'PUBLICO', sessaoId: null }),
      contexto,
      null,
      T0,
    );
    assert.equal(r.ok, false);
    if (!r.ok) {
      assert.equal(r.motivo, 'limite_excedido');
      assert.equal(r.status, 429);
      assert.equal(r.dimensao, 'IDENTIDADE');
      assert.equal(r.esperarSegundos, limite.janelaSegundos);
    }
    db.close();
  });

  test('a mensagem ao usuário não revela qual barreira recusou', () => {
    const db = bancoMigrado();
    const semToken = protegerMutacao(
      db,
      requisicao({ cookie: null }),
      { area: 'CENTRAL', acao: 'api.mutacao', sessaoId: 'ses_1' },
      null,
      T0,
    );
    const outraOrigem = protegerMutacao(
      db,
      requisicao({ origem: 'https://atacante.test' }),
      { area: 'CENTRAL', acao: 'api.mutacao', sessaoId: 'ses_1' },
      null,
      T0,
    );
    assert.equal(mensagemRecusa(semToken), mensagemRecusa(outraOrigem));
    assert.ok(!mensagemRecusa(semToken).toLowerCase().includes('csrf'));
    assert.ok(!mensagemRecusa(outraOrigem).toLowerCase().includes('origem'));
    db.close();
  });
});

describe('endereço de origem', () => {
  test('sem CONFIAR_PROXY, x-forwarded-for forjado é ignorado', () => {
    const cabecalhos = new Headers({ 'x-forwarded-for': '1.2.3.4, 5.6.7.8' });
    assert.equal(ipDaRequisicao(cabecalhos, '198.51.100.1'), '198.51.100.1');
  });

  test('com CONFIAR_PROXY, vale o último salto da cadeia', () => {
    const anterior = process.env.CONFIAR_PROXY;
    process.env.CONFIAR_PROXY = '1';
    try {
      const cabecalhos = new Headers({ 'x-forwarded-for': '1.2.3.4, 203.0.113.9' });
      assert.equal(ipDaRequisicao(cabecalhos, '10.0.0.1'), '203.0.113.9');
      assert.equal(ipDaRequisicao(new Headers({ 'x-real-ip': '203.0.113.5' }), null), '203.0.113.5');
    } finally {
      if (anterior === undefined) delete process.env.CONFIAR_PROXY;
      else process.env.CONFIAR_PROXY = anterior;
    }
  });

  test('sem nenhum sinal, o endereço é nulo (e o limite usa chave própria)', () => {
    assert.equal(ipDaRequisicao(new Headers(), null), null);
  });
});

/**
 * O endereço **probatório** é outro problema que o do controle, e a 4.10 mostrou
 * a diferença: sem `CONFIAR_PROXY`, `ipDaRequisicao` descarta `x-forwarded-for`
 * — que o próprio servidor Next escreve com o endereço do socket —, e o aceite
 * de contrato ficava impossível, porque o esquema exige IP na evidência de
 * origem `CENTRAL`.
 */
describe('endereço observado, para campo probatório', () => {
  test('vale o x-forwarded-for mesmo sem CONFIAR_PROXY, e é o primeiro salto', () => {
    assert.equal(ipObservado(new Headers({ 'x-forwarded-for': '198.51.100.22, 10.0.0.1' })), '198.51.100.22');
    assert.equal(ipObservado(new Headers({ 'x-forwarded-for': '::1' })), '::1');
    assert.equal(ipObservado(new Headers({ 'x-real-ip': '203.0.113.5' })), '203.0.113.5');
  });

  test('com CONFIAR_PROXY, o observado é o confiável: uma resposta, não duas', () => {
    const anterior = process.env.CONFIAR_PROXY;
    process.env.CONFIAR_PROXY = '1';
    try {
      const cabecalhos = new Headers({ 'x-forwarded-for': '1.2.3.4, 203.0.113.9' });
      assert.equal(ipObservado(cabecalhos), ipDaRequisicao(cabecalhos));
      assert.equal(ipObservado(cabecalhos), '203.0.113.9');
    } finally {
      if (anterior === undefined) delete process.env.CONFIAR_PROXY;
      else process.env.CONFIAR_PROXY = anterior;
    }
  });

  test('sem cabeçalho nenhum continua nulo: não se inventa endereço', () => {
    assert.equal(ipObservado(new Headers()), null);
    assert.equal(ipObservado(new Headers({ 'x-forwarded-for': ' , ' })), null);
  });
});

describe('leitura de cabeçalhos', () => {
  test('o cookie é lido pelo nome exato, não por prefixo', () => {
    const cabecalhos = new Headers({
      cookie: 'outro=1; flex_csrf_central_falso=x; flex_csrf_central=valor%2Fcerto; mais=2',
    });
    assert.equal(cookieDoCabecalho(cabecalhos, 'flex_csrf_central'), 'valor/certo');
    assert.equal(cookieDoCabecalho(cabecalhos, 'inexistente'), null);
    assert.equal(cookieDoCabecalho(new Headers(), 'flex_csrf_central'), null);
  });

  test('cookie com codificação quebrada vale como ausente, não como erro', () => {
    // `%zz` faz `decodeURIComponent` lançar. Sem tratamento, o `URIError`
    // subia de dentro do porteiro de mutação e virava 500 em toda ação: um
    // cookie estragado transformava recusa limpa em erro de servidor.
    const cabecalhos = new Headers({ cookie: 'flex_csrf_central=%zz' });
    assert.equal(cookieDoCabecalho(cabecalhos, 'flex_csrf_central'), null);
  });

  test('o cabeçalho tem prioridade sobre o campo do formulário', () => {
    const corpo = new FormData();
    corpo.set(CAMPO_CSRF, 'do-formulario');
    const cabecalhos = new Headers({ [CABECALHO_CSRF]: 'do-cabecalho' });
    assert.equal(tokenApresentado(cabecalhos, corpo), 'do-cabecalho');
    assert.equal(tokenApresentado(new Headers(), corpo), 'do-formulario');
    assert.equal(tokenApresentado(new Headers(), null), null);
  });
});
