/**
 * Decisões da tela de redefinição por token (tarefa 1.30).
 *
 * O que estes testes protegem, acima de "funciona": o token é de uso único, e
 * erro de digitação na confirmação **não** pode gastá-lo. Era o defeito mais
 * fácil de introduzir aqui, e é o que o bloco "não gasta o token" cobre.
 */
import { test, describe, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { bancoMigrado } from '../ajuda/banco.ts';
import type { Banco } from '../../lib/db/driver.ts';
import {
  aplicarRedefinicao,
  lerLink,
  mascararEmail,
  MENSAGEM_LINK,
} from '../../lib/auth/redefinicao.ts';
import {
  gerarTokenReset,
  solicitarRedefinicao,
  validarTokenReset,
} from '../../lib/auth/recuperacao-senha.ts';
import { gerarHashSenha, verificarSenha } from '../../lib/auth/password.ts';
import { criarSessao, lerSessao } from '../../lib/auth/sessao.ts';
import { criarPortaEmailDev, definirPortaEmail } from '../../lib/integracoes/email/index.ts';
import { definirEscritor } from '../../lib/log.ts';

definirEscritor(() => {});

const T0 = new Date('2026-11-25T12:00:00.000Z');
const minutos = (n: number) => new Date(T0.getTime() + n * 60_000);
const SENHA_ANTIGA = 'SenhaAntiga!2026';
const SENHA_NOVA = 'SenhaNovaBoa!2026';

let caixa = criarPortaEmailDev();

beforeEach(() => {
  caixa = criarPortaEmailDev();
  definirPortaEmail(caixa);
});
afterEach(() => definirPortaEmail(null));

function cenario(): Banco {
  const db = bancoMigrado();
  const agora = T0.toISOString();
  db.run(
    `INSERT INTO organizations (id, razao_social, criado_em, atualizado_em)
     VALUES ('org_a', 'Alfa Leilões', ?, ?)`,
    [agora, agora],
  );
  db.run(
    `INSERT INTO users (id, escopo, nome, email, senha_hash, criado_em, atualizado_em)
     VALUES ('usr_a', 'CLIENTE', 'Ana Lima', 'ana.lima@alfa.test', ?, ?, ?),
            ('usr_f', 'FLEX', 'Caio Flex', 'caio@flex.test', ?, ?, ?)`,
    [gerarHashSenha(SENHA_ANTIGA), agora, agora, gerarHashSenha(SENHA_ANTIGA), agora, agora],
  );
  db.run(
    `INSERT INTO memberships (id, user_id, organization_id, role_id, principal, criado_em, atualizado_em)
     VALUES ('mem_a', 'usr_a', 'org_a', 'rol_cli_admin', 1, ?, ?)`,
    [agora, agora],
  );
  return db;
}

/** Pede o link e devolve o token lido do e-mail da caixa de desenvolvimento. */
async function tokenDe(db: Banco, email: string, escopo: 'CLIENTE' | 'FLEX'): Promise<string> {
  await solicitarRedefinicao(db, { email, escopo }, T0);
  const registro = caixa.porEtiqueta('senha.reset').at(-1);
  assert.ok(registro, 'nenhum e-mail de redefinição foi enviado');
  const achado = /redefinir-senha\?token=([A-Za-z0-9_%-]+)/.exec(registro.mensagem.texto ?? '');
  assert.ok(achado, 'o e-mail não trouxe link com token');
  return decodeURIComponent(achado[1] as string);
}

describe('mascararEmail', () => {
  test('preserva o domínio e só duas letras do nome', () => {
    assert.equal(mascararEmail('ana.lima@alfa.test'), 'an•••@alfa.test');
  });

  test('nome curto perde tudo menos a primeira letra', () => {
    assert.equal(mascararEmail('ana@alfa.test'), 'a•••@alfa.test');
  });

  test('texto sem arroba não vira endereço mascarado pela metade', () => {
    assert.equal(mascararEmail('semarroba'), '•••');
  });
});

describe('lerLink', () => {
  test('token válido da própria área abre o formulário', async () => {
    const db = cenario();
    const token = await tokenDe(db, 'ana.lima@alfa.test', 'CLIENTE');

    const leitura = lerLink(db, 'CENTRAL', token, minutos(1));
    assert.equal(leitura.ok, true);
    assert.ok(leitura.ok && leitura.emailMascarado === 'an•••@alfa.test');
    assert.ok(leitura.ok && leitura.nome === 'Ana Lima');
  });

  test('token da Central não abre na tela do Painel', async () => {
    const db = cenario();
    const token = await tokenDe(db, 'ana.lima@alfa.test', 'CLIENTE');

    const leitura = lerLink(db, 'PAINEL', token, minutos(1));
    assert.deepEqual(leitura, { ok: false, motivo: 'area_errada' });
  });

  test('token do Painel não abre na tela da Central', async () => {
    const db = cenario();
    const token = await tokenDe(db, 'caio@flex.test', 'FLEX');

    const leitura = lerLink(db, 'CENTRAL', token, minutos(1));
    assert.deepEqual(leitura, { ok: false, motivo: 'area_errada' });
  });

  test('token desconhecido, expirado e vazio são recusados', async () => {
    const db = cenario();
    const token = await tokenDe(db, 'ana.lima@alfa.test', 'CLIENTE');

    assert.deepEqual(lerLink(db, 'CENTRAL', '', minutos(1)), {
      ok: false,
      motivo: 'desconhecido',
    });
    assert.deepEqual(lerLink(db, 'CENTRAL', gerarTokenReset(), minutos(1)), {
      ok: false,
      motivo: 'desconhecido',
    });
    // A validade padrão é de minutos; um dia depois, nenhuma dúvida.
    assert.deepEqual(lerLink(db, 'CENTRAL', token, minutos(60 * 24)), {
      ok: false,
      motivo: 'expirado',
    });
  });

  test('ler o link não consome o token', async () => {
    const db = cenario();
    const token = await tokenDe(db, 'ana.lima@alfa.test', 'CLIENTE');

    lerLink(db, 'CENTRAL', token, minutos(1));
    lerLink(db, 'CENTRAL', token, minutos(2));

    assert.equal(validarTokenReset(db, token, minutos(3)).ok, true);
  });

  test('toda recusa tem mensagem, e nenhuma delas revela se a conta existe', () => {
    for (const motivo of [
      'desconhecido',
      'expirado',
      'usado',
      'invalidado',
      'usuario_inativo',
      'area_errada',
    ] as const) {
      const mensagem = MENSAGEM_LINK[motivo];
      assert.ok(mensagem && mensagem.length > 10, `motivo sem mensagem: ${motivo}`);
    }
    // Os dois motivos que dependem da existência da conta dizem a mesma coisa.
    assert.equal(MENSAGEM_LINK.desconhecido, MENSAGEM_LINK.usuario_inativo);
  });
});

describe('aplicarRedefinicao', () => {
  test('senha nova válida troca a senha e derruba as sessões abertas', async () => {
    const db = cenario();
    const token = await tokenDe(db, 'ana.lima@alfa.test', 'CLIENTE');
    const sessao = criarSessao(db, {
      userId: 'usr_a',
      escopo: 'CLIENTE',
      organizationId: 'org_a',
    });

    const resultado = await aplicarRedefinicao(
      db,
      {
        area: 'CENTRAL',
        token,
        senha: SENHA_NOVA,
        confirmacao: SENHA_NOVA,
        ip: '203.0.113.9',
        userAgent: 'teste',
      },
      minutos(2),
    );

    assert.deepEqual(resultado, { ok: true });

    const guardado = db.one<{ senha_hash: string }>(
      'SELECT senha_hash FROM users WHERE id = ?',
      ['usr_a'],
    );
    assert.equal(verificarSenha(SENHA_NOVA, guardado!.senha_hash).ok, true);
    assert.equal(verificarSenha(SENHA_ANTIGA, guardado!.senha_hash).ok, false);

    const depois = lerSessao(db, sessao.token, 'CLIENTE', minutos(3));
    assert.equal(depois.ok, false);
  });

  test('o mesmo link não serve duas vezes', async () => {
    const db = cenario();
    const token = await tokenDe(db, 'ana.lima@alfa.test', 'CLIENTE');

    const primeira = await aplicarRedefinicao(
      db,
      { area: 'CENTRAL', token, senha: SENHA_NOVA, confirmacao: SENHA_NOVA },
      minutos(2),
    );
    assert.equal(primeira.ok, true);

    const segunda = await aplicarRedefinicao(
      db,
      { area: 'CENTRAL', token, senha: 'OutraSenha!2026', confirmacao: 'OutraSenha!2026' },
      minutos(3),
    );
    assert.equal(segunda.ok, false);
    assert.equal(segunda.ok === false && segunda.linkInvalido, true);
    assert.equal(segunda.ok === false && segunda.erro, MENSAGEM_LINK.usado);
  });

  describe('não gasta o token', () => {
    test('quando a confirmação não bate', async () => {
      const db = cenario();
      const token = await tokenDe(db, 'ana.lima@alfa.test', 'CLIENTE');

      const resultado = await aplicarRedefinicao(
        db,
        { area: 'CENTRAL', token, senha: SENHA_NOVA, confirmacao: 'Sen' },
        minutos(2),
      );

      assert.equal(resultado.ok, false);
      assert.equal(resultado.ok === false && resultado.campos?.confirmacao, 'As duas senhas não são iguais.');
      assert.equal(resultado.ok === false && resultado.linkInvalido, undefined);
      // E o link continua servindo, que é o ponto.
      assert.equal(validarTokenReset(db, token, minutos(3)).ok, true);
    });

    test('quando a senha é fraca', async () => {
      const db = cenario();
      const token = await tokenDe(db, 'ana.lima@alfa.test', 'CLIENTE');

      const resultado = await aplicarRedefinicao(
        db,
        { area: 'CENTRAL', token, senha: '12345678', confirmacao: '12345678' },
        minutos(2),
      );

      assert.equal(resultado.ok, false);
      assert.ok(resultado.ok === false && (resultado.problemas?.length ?? 0) > 0);
      assert.equal(validarTokenReset(db, token, minutos(3)).ok, true);
    });

    test('quando a senha repete a anterior', async () => {
      const db = cenario();
      const token = await tokenDe(db, 'ana.lima@alfa.test', 'CLIENTE');

      const resultado = await aplicarRedefinicao(
        db,
        { area: 'CENTRAL', token, senha: SENHA_ANTIGA, confirmacao: SENHA_ANTIGA },
        minutos(2),
      );

      assert.equal(resultado.ok, false);
      assert.match(
        (resultado.ok === false && resultado.campos?.senha) || '',
        /diferente da anterior/,
      );
      assert.equal(validarTokenReset(db, token, minutos(3)).ok, true);
    });

    test('quando o campo de senha vem vazio', async () => {
      const db = cenario();
      const token = await tokenDe(db, 'ana.lima@alfa.test', 'CLIENTE');

      const resultado = await aplicarRedefinicao(
        db,
        { area: 'CENTRAL', token, senha: '', confirmacao: '' },
        minutos(2),
      );

      assert.equal(resultado.ok, false);
      assert.ok(resultado.ok === false && resultado.campos?.senha);
      assert.equal(validarTokenReset(db, token, minutos(3)).ok, true);
    });
  });

  test('token de outra área não troca senha nenhuma', async () => {
    const db = cenario();
    const token = await tokenDe(db, 'caio@flex.test', 'FLEX');

    const resultado = await aplicarRedefinicao(
      db,
      { area: 'CENTRAL', token, senha: SENHA_NOVA, confirmacao: SENHA_NOVA },
      minutos(2),
    );

    assert.equal(resultado.ok, false);
    assert.equal(resultado.ok === false && resultado.erro, MENSAGEM_LINK.area_errada);
    const guardado = db.one<{ senha_hash: string }>(
      'SELECT senha_hash FROM users WHERE id = ?',
      ['usr_f'],
    );
    assert.equal(verificarSenha(SENHA_ANTIGA, guardado!.senha_hash).ok, true);
  });

  test('link expirado entre o render e o envio é recusado sem trocar a senha', async () => {
    const db = cenario();
    const token = await tokenDe(db, 'ana.lima@alfa.test', 'CLIENTE');

    const resultado = await aplicarRedefinicao(
      db,
      { area: 'CENTRAL', token, senha: SENHA_NOVA, confirmacao: SENHA_NOVA },
      minutos(60 * 24),
    );

    assert.equal(resultado.ok, false);
    assert.equal(resultado.ok === false && resultado.linkInvalido, true);
    const guardado = db.one<{ senha_hash: string }>(
      'SELECT senha_hash FROM users WHERE id = ?',
      ['usr_a'],
    );
    assert.equal(verificarSenha(SENHA_ANTIGA, guardado!.senha_hash).ok, true);
  });
});
