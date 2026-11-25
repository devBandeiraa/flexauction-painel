import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { scryptSync } from 'node:crypto';
import { bancoMigrado } from '../ajuda/banco.ts';
import type { Banco } from '../../lib/db/driver.ts';
import { gerarHashSenha } from '../../lib/auth/password.ts';
import { lerSessao } from '../../lib/auth/sessao.ts';
import {
  autenticar,
  encerrarSessao,
  estadoDoBloqueio,
  mensagemFalhaLogin,
  MENSAGEM_CREDENCIAL_INVALIDA,
  normalizarEmail,
  registrarTentativa,
  type FalhaLogin,
} from '../../lib/auth/login.ts';
import { definirEscritor } from '../../lib/log.ts';
import { restanteDoLimite, consumirLimite } from '../../lib/seguranca/limite.ts';

definirEscritor(() => {});

const T0 = new Date('2026-11-25T12:00:00.000Z');
const minutos = (n: number) => new Date(T0.getTime() + n * 60_000);

const SENHA = 'SenhaBoaDeTeste!2026';
const OUTRA = 'OutraSenhaQualquer!2026';

/**
 * Massa do login: duas organizações, um admin de cliente em cada, um usuário da
 * Flex, uma conta inativa, uma bloqueada e uma sem vínculo ativo.
 */
function cenario(): Banco {
  const db = bancoMigrado();
  const ts = T0.toISOString();
  const hash = gerarHashSenha(SENHA);

  db.run(
    `INSERT INTO organizations (id, razao_social, criado_em, atualizado_em) VALUES
       ('org_a', 'Alfa Leilões', ?, ?),
       ('org_b', 'Beta Leilões', ?, ?),
       ('org_x', 'Excluída Ltda', ?, ?)`,
    [ts, ts, ts, ts, ts, ts],
  );
  db.run("UPDATE organizations SET excluido_em = ? WHERE id = 'org_x'", [ts]);

  const usuarios: Array<[string, 'FLEX' | 'CLIENTE', string, string]> = [
    ['usr_a', 'CLIENTE', 'Ana (Alfa)', 'Ana@Alfa.test'],
    ['usr_b', 'CLIENTE', 'Bia (Beta)', 'bia@beta.test'],
    ['usr_f', 'FLEX', 'Caio (Flex)', 'caio@flex.test'],
    ['usr_i', 'CLIENTE', 'Inativa', 'inativa@alfa.test'],
    ['usr_q', 'CLIENTE', 'Bloqueada', 'bloqueada@alfa.test'],
    ['usr_s', 'CLIENTE', 'Sem vínculo', 'sem@alfa.test'],
    ['usr_x', 'CLIENTE', 'Org excluída', 'orgx@alfa.test'],
  ];
  for (const [id, escopo, nome, email] of usuarios) {
    db.run(
      `INSERT INTO users (id, escopo, nome, email, senha_hash, criado_em, atualizado_em)
       VALUES (?, ?, ?, ?, ?, ?, ?)`,
      [id, escopo, nome, email, hash, ts, ts],
    );
  }
  db.run("UPDATE users SET ativo = 0 WHERE id = 'usr_i'");
  db.run("UPDATE users SET bloqueado_em = ?, motivo_bloqueio = 'teste' WHERE id = 'usr_q'", [ts]);

  const vinculos: Array<[string, string, string | null, string]> = [
    ['mem_a', 'usr_a', 'org_a', 'rol_cli_admin'],
    ['mem_b', 'usr_b', 'org_b', 'rol_cli_admin'],
    ['mem_f', 'usr_f', null, 'rol_admin_master'],
    ['mem_i', 'usr_i', 'org_a', 'rol_cli_admin'],
    ['mem_q', 'usr_q', 'org_a', 'rol_cli_admin'],
    ['mem_x', 'usr_x', 'org_x', 'rol_cli_admin'],
  ];
  for (const [id, userId, orgId, roleId] of vinculos) {
    db.run(
      `INSERT INTO memberships (id, user_id, organization_id, role_id, principal, criado_em, atualizado_em)
       VALUES (?, ?, ?, ?, 1, ?, ?)`,
      [id, userId, orgId, roleId, ts, ts],
    );
  }
  return db;
}

function falha(resultado: ReturnType<typeof autenticar>): FalhaLogin {
  assert.equal(resultado.ok, false, 'esperava falha de login');
  return resultado as FalhaLogin;
}

describe('autenticar — caminho de sucesso', () => {
  test('cliente entra pela Central e a sessão nasce com a organização do vínculo', () => {
    const db = cenario();
    const r = autenticar(db, { email: 'ana@alfa.test', senha: SENHA, area: 'CENTRAL' }, T0);

    assert.equal(r.ok, true);
    if (!r.ok) return;
    assert.equal(r.sessao.escopo, 'CLIENTE');
    assert.equal(r.sessao.organization_id, 'org_a');
    assert.equal(r.mfaPendente, false);
    assert.equal(r.destino, '/central');

    // O token devolvido abre a sessão; o banco nunca guardou o token em si.
    const leitura = lerSessao(db, r.token, 'CLIENTE', T0);
    assert.equal(leitura.ok, true);
    assert.equal(db.one('SELECT 1 AS x FROM sessions WHERE token_hash = ?', [r.token]), null);
    db.close();
  });

  test('e-mail é normalizado: maiúsculas e espaços não impedem a entrada', () => {
    const db = cenario();
    const r = autenticar(db, { email: '  ANA@alfa.TEST  ', senha: SENHA, area: 'CENTRAL' }, T0);
    assert.equal(r.ok, true);
    db.close();
  });

  test('login registra tentativa de sucesso, último acesso e auditoria', () => {
    const db = cenario();
    const r = autenticar(
      db,
      { email: 'ana@alfa.test', senha: SENHA, area: 'CENTRAL', ip: '203.0.113.5', userAgent: 'ua' },
      T0,
    );
    assert.equal(r.ok, true);

    const tentativa = db.one<{ sucesso: number; email: string; ip: string }>(
      'SELECT sucesso, email, ip FROM login_attempts ORDER BY ocorrido_em DESC LIMIT 1',
    );
    assert.equal(tentativa?.sucesso, 1);
    assert.equal(tentativa?.email, 'ana@alfa.test');
    assert.equal(tentativa?.ip, '203.0.113.5');

    const usuario = db.one<{ ultimo_acesso_em: string }>(
      "SELECT ultimo_acesso_em FROM users WHERE id = 'usr_a'",
    );
    assert.equal(usuario?.ultimo_acesso_em, T0.toISOString());

    const evento = db.one<{ acao: string; origem_area: string; organization_id: string }>(
      "SELECT acao, origem_area, organization_id FROM audit_log WHERE acao = 'login.sucesso'",
    );
    assert.equal(evento?.origem_area, 'CENTRAL');
    assert.equal(evento?.organization_id, 'org_a');
    db.close();
  });

  test('a senha tentada nunca é gravada em login_attempts nem na auditoria', () => {
    const db = cenario();
    autenticar(db, { email: 'ana@alfa.test', senha: SENHA, area: 'CENTRAL' }, T0);
    autenticar(db, { email: 'ana@alfa.test', senha: OUTRA, area: 'CENTRAL' }, minutos(1));

    const bruto = JSON.stringify([
      db.query('SELECT * FROM login_attempts'),
      db.query('SELECT * FROM audit_log'),
    ]);
    assert.equal(bruto.includes(SENHA), false);
    assert.equal(bruto.includes(OUTRA), false);
    db.close();
  });

  test('senha com parâmetros antigos é reescrita no login', () => {
    const db = cenario();
    // Hash legítimo, mas com custo menor que o atual: simula parâmetro antigo.
    const antigo =
      'scrypt$16384$8$1$' +
      Buffer.from('salfixodeteste16').toString('base64url') +
      '$' +
      Buffer.from(
        scryptSync(SENHA, Buffer.from('salfixodeteste16'), 64, {
          N: 16384,
          r: 8,
          p: 1,
          maxmem: 192 * 1024 * 1024,
        }),
      ).toString('base64url');
    db.run("UPDATE users SET senha_hash = ? WHERE id = 'usr_a'", [antigo]);

    const r = autenticar(db, { email: 'ana@alfa.test', senha: SENHA, area: 'CENTRAL' }, T0);
    assert.equal(r.ok, true);

    const depois = db.one<{ senha_hash: string }>("SELECT senha_hash FROM users WHERE id = 'usr_a'");
    assert.notEqual(depois?.senha_hash, antigo);
    assert.ok(depois?.senha_hash.startsWith('scrypt$65536$'));
    db.close();
  });
});

describe('autenticar — separação entre as duas portas', () => {
  test('usuário da Flex não entra pela Central', () => {
    const db = cenario();
    const r = falha(autenticar(db, { email: 'caio@flex.test', senha: SENHA, area: 'CENTRAL' }, T0));
    assert.equal(r.motivo, 'area_incorreta');
    assert.equal(db.one('SELECT 1 AS x FROM sessions'), null);
    db.close();
  });

  test('usuário de cliente não entra pelo Painel', () => {
    const db = cenario();
    const r = falha(autenticar(db, { email: 'ana@alfa.test', senha: SENHA, area: 'PAINEL' }, T0));
    assert.equal(r.motivo, 'area_incorreta');
    assert.equal(db.one('SELECT 1 AS x FROM sessions'), null);
    db.close();
  });

  test('a recusa por área errada é indistinguível da senha errada para o usuário', () => {
    const db = cenario();
    const areaErrada = falha(
      autenticar(db, { email: 'caio@flex.test', senha: SENHA, area: 'CENTRAL' }, T0),
    );
    const senhaErrada = falha(
      autenticar(db, { email: 'ana@alfa.test', senha: OUTRA, area: 'CENTRAL' }, T0),
    );
    const inexistente = falha(
      autenticar(db, { email: 'ninguem@alfa.test', senha: SENHA, area: 'CENTRAL' }, T0),
    );

    assert.equal(mensagemFalhaLogin(areaErrada), MENSAGEM_CREDENCIAL_INVALIDA);
    assert.equal(mensagemFalhaLogin(senhaErrada), MENSAGEM_CREDENCIAL_INVALIDA);
    assert.equal(mensagemFalhaLogin(inexistente), MENSAGEM_CREDENCIAL_INVALIDA);
    db.close();
  });

  test('admin master da Flex entra pelo Painel com MFA pendente e sessão sem organização', () => {
    const db = cenario();
    const r = autenticar(db, { email: 'caio@flex.test', senha: SENHA, area: 'PAINEL' }, T0);
    assert.equal(r.ok, true);
    if (!r.ok) return;
    assert.equal(r.sessao.escopo, 'FLEX');
    assert.equal(r.sessao.organization_id, null);
    assert.equal(r.mfaPendente, true);
    assert.equal(r.destino, '/admin/mfa');

    // Enquanto o MFA não é verificado, a sessão não vale para navegar.
    const leitura = lerSessao(db, r.token, 'FLEX', T0);
    assert.equal(leitura.ok, false);
    if (leitura.ok) return;
    assert.equal(leitura.motivo, 'mfa_pendente');
    db.close();
  });
});

describe('autenticar — recusas', () => {
  test('e-mail desconhecido recusa sem criar sessão e registra tentativa', () => {
    const db = cenario();
    const r = falha(
      autenticar(db, { email: 'ninguem@alfa.test', senha: SENHA, area: 'CENTRAL' }, T0),
    );
    assert.equal(r.motivo, 'credencial_invalida');
    assert.equal(db.one('SELECT 1 AS x FROM sessions'), null);

    const tentativa = db.one<{ sucesso: number; user_id: string | null; email: string }>(
      'SELECT sucesso, user_id, email FROM login_attempts',
    );
    assert.equal(tentativa?.sucesso, 0);
    assert.equal(tentativa?.user_id, null);
    assert.equal(tentativa?.email, 'ninguem@alfa.test');
    db.close();
  });

  test('senha errada recusa e registra o motivo só na trilha interna', () => {
    const db = cenario();
    const r = falha(autenticar(db, { email: 'ana@alfa.test', senha: OUTRA, area: 'CENTRAL' }, T0));
    assert.equal(r.motivo, 'credencial_invalida');

    const evento = db.one<{ acao: string; detalhe: string }>(
      "SELECT acao, detalhe FROM audit_log WHERE acao = 'login.falha'",
    );
    assert.ok(evento);
    assert.match(evento.detalhe, /credencial_invalida/);
    db.close();
  });

  test('conta inativa, conta bloqueada e usuário sem vínculo não abrem sessão', () => {
    const db = cenario();
    const casos: Array<[string, string]> = [
      ['inativa@alfa.test', 'usuario_inativo'],
      ['bloqueada@alfa.test', 'usuario_bloqueado'],
      ['sem@alfa.test', 'sem_vinculo'],
      ['orgx@alfa.test', 'sem_vinculo'],
    ];
    for (const [email, esperado] of casos) {
      const r = falha(autenticar(db, { email, senha: SENHA, area: 'CENTRAL' }, T0));
      assert.equal(r.motivo, esperado, `${email} deveria recusar por ${esperado}`);
    }
    assert.equal(db.one('SELECT 1 AS x FROM sessions'), null);
    db.close();
  });

  test('vínculo revogado derruba o acesso mesmo com a senha certa', () => {
    const db = cenario();
    db.run("UPDATE memberships SET revogado_em = ? WHERE id = 'mem_a'", [T0.toISOString()]);
    const r = falha(autenticar(db, { email: 'ana@alfa.test', senha: SENHA, area: 'CENTRAL' }, T0));
    assert.equal(r.motivo, 'sem_vinculo');
    db.close();
  });

  test('usuário excluído logicamente não entra', () => {
    const db = cenario();
    db.run("UPDATE users SET excluido_em = ? WHERE id = 'usr_a'", [T0.toISOString()]);
    const r = falha(autenticar(db, { email: 'ana@alfa.test', senha: SENHA, area: 'CENTRAL' }, T0));
    assert.equal(r.motivo, 'credencial_invalida');
    db.close();
  });

  test('hash corrompido recusa em vez de deixar passar', () => {
    const db = cenario();
    db.run("UPDATE users SET senha_hash = 'lixo' WHERE id = 'usr_a'");
    const r = falha(autenticar(db, { email: 'ana@alfa.test', senha: SENHA, area: 'CENTRAL' }, T0));
    assert.equal(r.motivo, 'credencial_invalida');
    db.close();
  });
});

describe('bloqueio por tentativas', () => {
  const errar = (db: Banco, quantas: number, email = 'ana@alfa.test') => {
    for (let i = 0; i < quantas; i += 1) {
      registrarTentativa(
        db,
        { email, escopo: 'CLIENTE', sucesso: false, motivo: 'credencial_invalida' },
        minutos(i),
      );
    }
  };

  test('abaixo do teto não bloqueia', () => {
    const db = cenario();
    errar(db, 4);
    assert.equal(estadoDoBloqueio(db, 'ana@alfa.test', 'CLIENTE', minutos(5)).bloqueado, false);
    db.close();
  });

  test('no teto bloqueia e informa quando libera', () => {
    const db = cenario();
    errar(db, 5);
    const estado = estadoDoBloqueio(db, 'ana@alfa.test', 'CLIENTE', minutos(5));
    assert.equal(estado.bloqueado, true);
    if (!estado.bloqueado) return;
    // Última falha em T0+4min, janela de 15min: libera em T0+19min.
    assert.equal(estado.liberaEm.toISOString(), minutos(19).toISOString());
    assert.ok(estado.esperarSegundos > 0);
    db.close();
  });

  test('senha certa durante o bloqueio ainda é recusada e nenhuma sessão abre', () => {
    const db = cenario();
    errar(db, 5);
    const r = falha(
      autenticar(db, { email: 'ana@alfa.test', senha: SENHA, area: 'CENTRAL' }, minutos(5)),
    );
    assert.equal(r.motivo, 'bloqueado_por_tentativas');
    assert.equal(db.one('SELECT 1 AS x FROM sessions'), null);
    assert.match(mensagemFalhaLogin(r), /Aguarde \d+ minutos?/);
    db.close();
  });

  test('insistir durante o bloqueio não grava tentativa nova nem prolonga a janela', () => {
    const db = cenario();
    errar(db, 5);
    const antes = db.one<{ total: number }>('SELECT COUNT(*) AS total FROM login_attempts');
    autenticar(db, { email: 'ana@alfa.test', senha: OUTRA, area: 'CENTRAL' }, minutos(6));
    autenticar(db, { email: 'ana@alfa.test', senha: OUTRA, area: 'CENTRAL' }, minutos(7));
    const depois = db.one<{ total: number }>('SELECT COUNT(*) AS total FROM login_attempts');
    assert.equal(depois?.total, antes?.total);

    const estado = estadoDoBloqueio(db, 'ana@alfa.test', 'CLIENTE', minutos(7));
    assert.equal(estado.bloqueado, true);
    if (!estado.bloqueado) return;
    assert.equal(estado.liberaEm.toISOString(), minutos(19).toISOString());
    db.close();
  });

  test('passada a janela, a conta volta a aceitar login', () => {
    const db = cenario();
    errar(db, 5);
    const r = autenticar(db, { email: 'ana@alfa.test', senha: SENHA, area: 'CENTRAL' }, minutos(20));
    assert.equal(r.ok, true);
    db.close();
  });

  test('o bloqueio conta por área: falhar na Central não tranca o Painel', () => {
    const db = cenario();
    errar(db, 5, 'caio@flex.test');
    db.run("UPDATE login_attempts SET escopo = 'CLIENTE'");
    assert.equal(estadoDoBloqueio(db, 'caio@flex.test', 'FLEX', minutos(5)).bloqueado, false);
    assert.equal(estadoDoBloqueio(db, 'caio@flex.test', 'CLIENTE', minutos(5)).bloqueado, true);
    db.close();
  });

  test('acerto zera o histórico de falhas', () => {
    const db = cenario();
    errar(db, 4);
    const r = autenticar(db, { email: 'ana@alfa.test', senha: SENHA, area: 'CENTRAL' }, minutos(4));
    assert.equal(r.ok, true);
    errar(db, 2, 'ana@alfa.test');
    const estado = estadoDoBloqueio(db, 'ana@alfa.test', 'CLIENTE', minutos(10));
    assert.equal(estado.bloqueado, false);
    assert.equal(estado.falhasRecentes, 0);
    db.close();
  });

  test('e-mail inexistente também é contado: o bloqueio não é oráculo de existência', () => {
    const db = cenario();
    for (let i = 0; i < 5; i += 1) {
      autenticar(db, { email: 'ninguem@alfa.test', senha: OUTRA, area: 'CENTRAL' }, minutos(i));
    }
    const estado = estadoDoBloqueio(db, 'ninguem@alfa.test', 'CLIENTE', minutos(5));
    assert.equal(estado.bloqueado, true);
    db.close();
  });

  test('login bem-sucedido perdoa o histórico do rate limiting daquela identidade', () => {
    const db = cenario();
    for (let i = 0; i < 3; i += 1) {
      consumirLimite(db, { acao: 'login', ip: '203.0.113.5', identidade: 'ana@alfa.test' }, T0);
    }
    assert.equal(restanteDoLimite(db, { acao: 'login', identidade: 'ana@alfa.test' }, T0).restanteIdentidade, 2);

    autenticar(db, { email: 'ana@alfa.test', senha: SENHA, area: 'CENTRAL' }, T0);
    assert.equal(restanteDoLimite(db, { acao: 'login', identidade: 'ana@alfa.test' }, T0).restanteIdentidade, 5);
    db.close();
  });
});

describe('encerrarSessao', () => {
  test('logout revoga a sessão, registra auditoria e é idempotente', () => {
    const db = cenario();
    const r = autenticar(db, { email: 'ana@alfa.test', senha: SENHA, area: 'CENTRAL' }, T0);
    assert.equal(r.ok, true);
    if (!r.ok) return;

    encerrarSessao(db, r.sessao, minutos(1));
    const leitura = lerSessao(db, r.token, 'CLIENTE', minutos(2));
    assert.equal(leitura.ok, false);
    if (leitura.ok) return;
    assert.equal(leitura.motivo, 'revogada');

    const eventos = db.query<{ acao: string }>("SELECT acao FROM audit_log WHERE acao = 'logout'");
    assert.equal(eventos.length, 1);

    // Repetir não lança e não troca o motivo original da revogação.
    encerrarSessao(db, r.sessao, minutos(3));
    const sessao = db.one<{ motivo_revogacao: string }>(
      'SELECT motivo_revogacao FROM sessions WHERE id = ?',
      [r.sessao.id],
    );
    assert.equal(sessao?.motivo_revogacao, 'logout');
    db.close();
  });
});

describe('normalizarEmail', () => {
  test('tira espaço e caixa, sem tocar no resto', () => {
    assert.equal(normalizarEmail('  Ana.Souza+flex@Alfa.TEST '), 'ana.souza+flex@alfa.test');
  });
});
