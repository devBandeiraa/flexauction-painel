import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { bancoMigrado } from '../ajuda/banco.ts';
import type { Banco } from '../../lib/db/driver.ts';
import {
  criarSessao,
  lerSessao,
  renovarSessao,
  revogarSessao,
  revogarSessoesDoUsuario,
  sessoesAtivasDoUsuario,
  marcarMfaVerificado,
  hashToken,
  gerarTokenSessao,
} from '../../lib/auth/sessao.ts';
import {
  opcoesCookieSessao,
  opcoesCookieExpirado,
  NOME_COOKIE,
} from '../../lib/auth/cookie.ts';

const T0 = new Date('2026-11-25T12:00:00.000Z');
const minutos = (n: number) => new Date(T0.getTime() + n * 60_000);

function cenario(): { db: Banco } {
  const db = bancoMigrado();
  db.run(
    `INSERT INTO organizations (id, razao_social, criado_em, atualizado_em)
     VALUES ('o1', 'Alfa Leilões', ?, ?), ('o2', 'Beta Leilões', ?, ?)`,
    [T0.toISOString(), T0.toISOString(), T0.toISOString(), T0.toISOString()],
  );
  db.run(
    `INSERT INTO users (id, escopo, nome, email, senha_hash, criado_em, atualizado_em)
     VALUES ('uc', 'CLIENTE', 'Ana', 'ana@alfa.test', 'h', ?, ?),
            ('uf', 'FLEX', 'Bruno', 'bruno@flex.test', 'h', ?, ?)`,
    [T0.toISOString(), T0.toISOString(), T0.toISOString(), T0.toISOString()],
  );
  return { db };
}

describe('sessão', () => {
  test('o token não é guardado no banco, só o hash', () => {
    const { db } = cenario();
    const { token, sessao } = criarSessao(
      db,
      { userId: 'uc', escopo: 'CLIENTE', organizationId: 'o1' },
      T0,
    );
    const linha = db.one<{ token_hash: string }>('SELECT token_hash FROM sessions WHERE id = ?', [
      sessao.id,
    ]);
    assert.notEqual(linha?.token_hash, token);
    assert.equal(linha?.token_hash, hashToken(token));
    assert.equal(
      db.query('SELECT 1 FROM sessions WHERE token_hash = ?', [token]).length,
      0,
      'o token em texto puro não encontra nada',
    );
    db.close();
  });

  test('cada token é único', () => {
    const vistos = new Set(Array.from({ length: 50 }, () => gerarTokenSessao()));
    assert.equal(vistos.size, 50);
  });

  test('a sessão criada é lida com o token e carrega a organização ativa', () => {
    const { db } = cenario();
    const { token } = criarSessao(
      db,
      { userId: 'uc', escopo: 'CLIENTE', organizationId: 'o1' },
      T0,
    );
    const r = lerSessao(db, token, 'CLIENTE', minutos(1));
    assert.equal(r.ok, true);
    if (r.ok) {
      assert.equal(r.sessao.user_id, 'uc');
      assert.equal(r.sessao.organization_id, 'o1');
    }
    db.close();
  });

  test('sessão de cliente sem organização é recusada na criação', () => {
    const { db } = cenario();
    assert.throws(() => criarSessao(db, { userId: 'uc', escopo: 'CLIENTE' }, T0), /exige organização/);
    db.close();
  });

  test('sessão da Flex não pertence a organização', () => {
    const { db } = cenario();
    assert.throws(
      () => criarSessao(db, { userId: 'uf', escopo: 'FLEX', organizationId: 'o1' }, T0),
      /não pertence/,
    );
    const { sessao } = criarSessao(db, { userId: 'uf', escopo: 'FLEX' }, T0);
    assert.equal(sessao.organization_id, null);
    db.close();
  });

  test('token desconhecido e token vazio são recusados', () => {
    const { db } = cenario();
    criarSessao(db, { userId: 'uc', escopo: 'CLIENTE', organizationId: 'o1' }, T0);
    assert.deepEqual(lerSessao(db, 'inventado', 'CLIENTE', T0), {
      ok: false,
      motivo: 'token_desconhecido',
    });
    assert.deepEqual(lerSessao(db, '', 'CLIENTE', T0), {
      ok: false,
      motivo: 'token_desconhecido',
    });
    db.close();
  });

  test('sessão da Central não serve ao Painel, nem o contrário', () => {
    const { db } = cenario();
    const central = criarSessao(
      db,
      { userId: 'uc', escopo: 'CLIENTE', organizationId: 'o1' },
      T0,
    );
    const painel = criarSessao(db, { userId: 'uf', escopo: 'FLEX' }, T0);

    assert.deepEqual(lerSessao(db, central.token, 'FLEX', T0), {
      ok: false,
      motivo: 'escopo_incorreto',
    });
    assert.deepEqual(lerSessao(db, painel.token, 'CLIENTE', T0), {
      ok: false,
      motivo: 'escopo_incorreto',
    });
    db.close();
  });

  test('sessão expirada pela validade absoluta é recusada e revogada', () => {
    const { db } = cenario();
    const { token, sessao } = criarSessao(
      db,
      { userId: 'uc', escopo: 'CLIENTE', organizationId: 'o1' },
      T0,
    );
    // Padrão: 12 horas de validade absoluta e 60 minutos de inatividade. Uso
    // contínuo mantém a sessão viva até o limite absoluto.
    renovarSessao(db, sessao.id, minutos(11 * 60));
    assert.equal(lerSessao(db, token, 'CLIENTE', minutos(11 * 60 + 30)).ok, true);

    renovarSessao(db, sessao.id, minutos(12 * 60 - 5));
    const depois = lerSessao(db, token, 'CLIENTE', minutos(12 * 60 + 1));
    assert.deepEqual(depois, { ok: false, motivo: 'expirada' });

    const linha = db.one<{ revogada_em: string; motivo_revogacao: string }>(
      'SELECT revogada_em, motivo_revogacao FROM sessions WHERE id = ?',
      [sessao.id],
    );
    assert.ok(linha?.revogada_em);
    assert.equal(linha?.motivo_revogacao, 'expirada');
    db.close();
  });

  test('inatividade acima do limite encerra a sessão', () => {
    const { db } = cenario();
    const { token } = criarSessao(
      db,
      { userId: 'uc', escopo: 'CLIENTE', organizationId: 'o1' },
      T0,
    );
    // Padrão: 60 minutos de inatividade.
    assert.equal(lerSessao(db, token, 'CLIENTE', minutos(59)).ok, true);
    assert.deepEqual(lerSessao(db, token, 'CLIENTE', minutos(61)), {
      ok: false,
      motivo: 'inativa',
    });
    db.close();
  });

  test('renovar empurra a inatividade mas não a validade absoluta', () => {
    const { db } = cenario();
    const { token, sessao } = criarSessao(
      db,
      { userId: 'uc', escopo: 'CLIENTE', organizationId: 'o1' },
      T0,
    );
    renovarSessao(db, sessao.id, minutos(50));
    assert.equal(lerSessao(db, token, 'CLIENTE', minutos(100)).ok, true, 'uso recente vale');

    renovarSessao(db, sessao.id, minutos(12 * 60 - 1));
    assert.deepEqual(
      lerSessao(db, token, 'CLIENTE', minutos(12 * 60 + 1)),
      { ok: false, motivo: 'expirada' },
      'renovar não estende a validade absoluta',
    );
    db.close();
  });

  test('revogar uma sessão não derruba as outras do mesmo usuário', () => {
    const { db } = cenario();
    const a = criarSessao(db, { userId: 'uc', escopo: 'CLIENTE', organizationId: 'o1' }, T0);
    const b = criarSessao(db, { userId: 'uc', escopo: 'CLIENTE', organizationId: 'o1' }, T0);

    revogarSessao(db, a.sessao.id, 'logout', minutos(1));
    assert.deepEqual(lerSessao(db, a.token, 'CLIENTE', minutos(2)), {
      ok: false,
      motivo: 'revogada',
    });
    assert.equal(lerSessao(db, b.token, 'CLIENTE', minutos(2)).ok, true);
    db.close();
  });

  test('revogar todas as sessões do usuário derruba tudo, com exceção opcional', () => {
    const { db } = cenario();
    const a = criarSessao(db, { userId: 'uc', escopo: 'CLIENTE', organizationId: 'o1' }, T0);
    const b = criarSessao(db, { userId: 'uc', escopo: 'CLIENTE', organizationId: 'o1' }, T0);
    const outro = criarSessao(db, { userId: 'uf', escopo: 'FLEX' }, T0);

    const alteradas = revogarSessoesDoUsuario(db, 'uc', 'troca_de_senha', minutos(1), b.sessao.id);
    assert.equal(alteradas, 1);
    assert.deepEqual(lerSessao(db, a.token, 'CLIENTE', minutos(2)), {
      ok: false,
      motivo: 'revogada',
    });
    assert.equal(lerSessao(db, b.token, 'CLIENTE', minutos(2)).ok, true, 'a sessão atual sobrevive');
    assert.equal(lerSessao(db, outro.token, 'FLEX', minutos(2)).ok, true, 'outro usuário intocado');

    assert.equal(revogarSessoesDoUsuario(db, 'uc', 'bloqueio', minutos(3)), 1);
    assert.equal(sessoesAtivasDoUsuario(db, 'uc').length, 0);
    db.close();
  });

  test('sessão com MFA exigido só vale depois da verificação', () => {
    const { db } = cenario();
    const { token, sessao } = criarSessao(
      db,
      { userId: 'uf', escopo: 'FLEX', mfaExigido: true },
      T0,
    );
    const pendente = lerSessao(db, token, 'FLEX', minutos(1));
    assert.equal(pendente.ok, false);
    if (pendente.ok) return;
    assert.equal(pendente.motivo, 'mfa_pendente');
    // Só esta recusa devolve a sessão: a tela de MFA precisa saber de quem é o
    // fator que está pedindo. As outras recusas não devolvem nada.
    assert.equal(pendente.sessao?.id, sessao.id);

    marcarMfaVerificado(db, sessao.id, minutos(1));
    assert.equal(lerSessao(db, token, 'FLEX', minutos(2)).ok, true);
    db.close();
  });

  test('apagar a organização derruba as sessões dela', () => {
    const { db } = cenario();
    const { token } = criarSessao(
      db,
      { userId: 'uc', escopo: 'CLIENTE', organizationId: 'o1' },
      T0,
    );
    db.run("DELETE FROM organizations WHERE id = 'o1'");
    assert.deepEqual(lerSessao(db, token, 'CLIENTE', minutos(1)), {
      ok: false,
      motivo: 'token_desconhecido',
    });
    db.close();
  });
});

describe('cookie de sessão', () => {
  test('é httpOnly, SameSite strict e tem nome e caminho por área', () => {
    const central = opcoesCookieSessao('CLIENTE', 3600);
    const painel = opcoesCookieSessao('FLEX', 3600);

    assert.equal(central.httpOnly, true);
    assert.equal(painel.httpOnly, true);
    assert.equal(central.sameSite, 'strict');
    assert.notEqual(central.name, painel.name);
    assert.equal(central.name, NOME_COOKIE.CLIENTE);
    assert.equal(central.path, '/central');
    assert.equal(painel.path, '/admin');
  });

  test('secure acompanha o ambiente: ligado em produção', () => {
    const anterior = process.env.NODE_ENV;
    try {
      definirNodeEnv('development');
      assert.equal(opcoesCookieSessao('CLIENTE', 60).secure, false);
      definirNodeEnv('production');
      assert.equal(opcoesCookieSessao('CLIENTE', 60).secure, true);
    } finally {
      definirNodeEnv(anterior);
    }
  });

  test('o cookie de logout expira imediatamente', () => {
    assert.equal(opcoesCookieExpirado('CLIENTE').maxAge, 0);
  });
});

/**
 * `NODE_ENV` é somente-leitura no tipo do Node, e com razão: ninguém troca o
 * ambiente em tempo de execução. O teste troca de propósito, para provar que o
 * cookie fica `secure` em produção, e restaura no `finally`.
 */
function definirNodeEnv(valor: string | undefined): void {
  if (valor === undefined) Reflect.deleteProperty(process.env, 'NODE_ENV');
  else Reflect.set(process.env, 'NODE_ENV', valor);
}

describe('sessão e o estado do dono', () => {
  // O bloqueio e a desativação valiam só para login novo: quem já estava
  // dentro seguia por até a validade absoluta da sessão, renovando a janela de
  // inatividade a cada clique. Desligar alguém não pode levar 12 horas.
  test('usuário desativado perde a sessão aberta na requisição seguinte', () => {
    const { db } = cenario();
    const { token } = criarSessao(db, { userId: 'uc', escopo: 'CLIENTE', organizationId: 'o1' }, T0);

    assert.equal(lerSessao(db, token, 'CLIENTE', minutos(1)).ok, true);

    db.run("UPDATE users SET ativo = 0 WHERE id = 'uc'");
    const depois = lerSessao(db, token, 'CLIENTE', minutos(2));

    assert.equal(depois.ok, false);
    assert.equal(depois.ok === false && depois.motivo, 'usuario_inativo');
    const linha = db.one<{ revogada_em: string | null; motivo_revogacao: string | null }>(
      'SELECT revogada_em, motivo_revogacao FROM sessions',
    );
    assert.ok(linha?.revogada_em, 'a sessão deveria ter sido revogada, não só recusada');
    assert.equal(linha?.motivo_revogacao, 'usuario_inativo');
    db.close();
  });

  test('usuário bloqueado perde a sessão aberta', () => {
    const { db } = cenario();
    const { token } = criarSessao(db, { userId: 'uc', escopo: 'CLIENTE', organizationId: 'o1' }, T0);
    db.run("UPDATE users SET bloqueado_em = ? WHERE id = 'uc'", [T0.toISOString()]);

    const leitura = lerSessao(db, token, 'CLIENTE', minutos(1));
    assert.equal(leitura.ok === false && leitura.motivo, 'usuario_inativo');
    db.close();
  });

  test('usuário excluído logicamente perde a sessão aberta', () => {
    const { db } = cenario();
    const { token } = criarSessao(db, { userId: 'uc', escopo: 'CLIENTE', organizationId: 'o1' }, T0);
    db.run("UPDATE users SET excluido_em = ? WHERE id = 'uc'", [T0.toISOString()]);

    const leitura = lerSessao(db, token, 'CLIENTE', minutos(1));
    assert.equal(leitura.ok === false && leitura.motivo, 'usuario_inativo');
    db.close();
  });
});
