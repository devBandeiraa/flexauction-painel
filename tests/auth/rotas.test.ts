import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import {
  areaDaRotaDeApp,
  destinoSeguro,
  rotaExigeSessao,
  RAIZ_DA_AREA,
} from '../../lib/auth/rotas.ts';

describe('areaDaRotaDeApp', () => {
  test('reconhece a raiz e as subrotas de cada área', () => {
    assert.equal(areaDaRotaDeApp('/admin'), 'PAINEL');
    assert.equal(areaDaRotaDeApp('/admin/clientes/abc'), 'PAINEL');
    assert.equal(areaDaRotaDeApp('/central'), 'CENTRAL');
    assert.equal(areaDaRotaDeApp('/central/faturas'), 'CENTRAL');
  });

  test('não confunde prefixo parecido com a área', () => {
    for (const caminho of ['/administrativo', '/centralzinha', '/', '/cadastro', '/adminx']) {
      assert.equal(areaDaRotaDeApp(caminho), null, caminho);
    }
  });
});

describe('rotaExigeSessao', () => {
  test('a raiz e as rotas internas das duas áreas exigem sessão', () => {
    assert.equal(rotaExigeSessao('/admin'), 'PAINEL');
    assert.equal(rotaExigeSessao('/admin/clientes'), 'PAINEL');
    assert.equal(rotaExigeSessao('/central'), 'CENTRAL');
    assert.equal(rotaExigeSessao('/central/documentos/1'), 'CENTRAL');
  });

  test('a tela de MFA exige sessão: é a parada de quem já deu a senha', () => {
    assert.equal(rotaExigeSessao('/admin/mfa'), 'PAINEL');
    assert.equal(rotaExigeSessao('/central/mfa'), 'CENTRAL');
  });

  test('login, recuperação e redefinição são públicas nas duas áreas', () => {
    for (const sufixo of ['/login', '/recuperar-senha', '/redefinir-senha']) {
      assert.equal(rotaExigeSessao(`/admin${sufixo}`), null, sufixo);
      assert.equal(rotaExigeSessao(`/central${sufixo}`), null, sufixo);
    }
    assert.equal(rotaExigeSessao('/central/redefinir-senha/abc123'), null);
  });

  test('rota fora das áreas não exige sessão de área nenhuma', () => {
    for (const caminho of ['/', '/cadastro', '/politica-de-privacidade']) {
      assert.equal(rotaExigeSessao(caminho), null, caminho);
    }
  });

  test('rota nova dentro de uma área nasce protegida', () => {
    // O padrão é fechado: inventar um caminho que ninguém previu ainda assim
    // exige sessão. É o que impede que uma tela futura vaze por esquecimento.
    assert.equal(rotaExigeSessao('/central/algo-que-ainda-nao-existe'), 'CENTRAL');
    assert.equal(rotaExigeSessao('/admin/relatorios/financeiro/2026'), 'PAINEL');
  });
});

describe('destinoSeguro', () => {
  test('mantém caminho interno da própria área, com query', () => {
    assert.equal(destinoSeguro('CENTRAL', '/central/faturas'), '/central/faturas');
    assert.equal(
      destinoSeguro('CENTRAL', '/central/documentos?pagina=2'),
      '/central/documentos?pagina=2',
    );
    assert.equal(destinoSeguro('PAINEL', '/admin/clientes/org_1'), '/admin/clientes/org_1');
    assert.equal(destinoSeguro('PAINEL', '/admin'), '/admin');
  });

  test('recusa redirecionamento para fora: cai na raiz da área', () => {
    const perigosos = [
      'https://exemplo.invalid/phishing',
      '//exemplo.invalid/phishing',
      '/\\exemplo.invalid',
      'javascript:alert(1)',
      '/central/ok\nLocation: https://exemplo.invalid',
      '   https://exemplo.invalid',
      'exemplo.invalid',
      '',
      null,
      undefined,
    ];
    for (const valor of perigosos) {
      assert.equal(destinoSeguro('CENTRAL', valor), '/central', String(valor));
    }
  });

  test('não atravessa de uma área para a outra', () => {
    assert.equal(destinoSeguro('CENTRAL', '/admin/clientes'), '/central');
    assert.equal(destinoSeguro('PAINEL', '/central/faturas'), '/admin');
  });

  test('não confunde prefixo parecido com a área', () => {
    assert.equal(destinoSeguro('CENTRAL', '/centralzinha/x'), '/central');
    assert.equal(destinoSeguro('PAINEL', '/administrativo'), '/admin');
  });

  test('travessia por `..` é recusada — o prefixo certo não basta', () => {
    // O navegador resolve `/central/../admin` como `/admin`: começa com a raiz
    // da Central e termina no Painel. Checar só o prefixo deixaria passar.
    const travessias = [
      '/central/../admin',
      '/central/../../etc/passwd',
      '/central/a/../../admin/clientes',
      '/central/%2e%2e/admin',
      '/central/%2E%2E/admin',
      '/central/./../admin',
    ];
    for (const valor of travessias) {
      assert.equal(destinoSeguro('CENTRAL', valor), '/central', valor);
    }
    assert.equal(destinoSeguro('PAINEL', '/admin/../central/faturas'), '/admin');
  });

  test('ponto dentro de um segmento continua valendo', () => {
    // `..` é segmento inteiro; um nome de arquivo com ponto não é travessia.
    assert.equal(destinoSeguro('CENTRAL', '/central/doc.pdf'), '/central/doc.pdf');
    assert.equal(destinoSeguro('CENTRAL', '/central/a..b'), '/central/a..b');
  });

  test('a própria tela de login nunca é destino', () => {
    assert.equal(destinoSeguro('CENTRAL', '/central/login'), '/central');
    assert.equal(destinoSeguro('CENTRAL', '/central/login?destino=/central'), '/central');
    assert.equal(destinoSeguro('PAINEL', '/admin/login'), '/admin');
  });

  test('a raiz da área é destino válido de cada área', () => {
    for (const area of ['PAINEL', 'CENTRAL'] as const) {
      assert.equal(destinoSeguro(area, RAIZ_DA_AREA[area]), RAIZ_DA_AREA[area]);
    }
  });
});
