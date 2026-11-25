import { test, describe, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { bancoMigrado } from '../ajuda/banco.ts';
import type { Banco } from '../../lib/db/driver.ts';
import {
  solicitarRedefinicao,
  validarTokenReset,
  redefinirSenha,
  areaDoEscopo,
} from '../../lib/auth/recuperacao-senha.ts';
import { gerarHashSenha, verificarSenha } from '../../lib/auth/password.ts';
import { criarSessao, lerSessao } from '../../lib/auth/sessao.ts';
import { definirPortaEmail, criarPortaEmailDev } from '../../lib/integracoes/email/index.ts';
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

function cenario(): { db: Banco } {
  const db = bancoMigrado();
  const agora = T0.toISOString();
  db.run(
    `INSERT INTO organizations (id, razao_social, criado_em, atualizado_em)
     VALUES ('org_a', 'Alfa Leilões', ?, ?)`,
    [agora, agora],
  );
  db.run(
    `INSERT INTO users (id, escopo, nome, email, senha_hash, criado_em, atualizado_em)
     VALUES ('usr_a', 'CLIENTE', 'Ana', 'Ana@Alfa.test', ?, ?, ?),
            ('usr_f', 'FLEX', 'Caio', 'caio@flex.test', ?, ?, ?),
            ('usr_i', 'CLIENTE', 'Inativa', 'inativa@alfa.test', ?, ?, ?)`,
    [
      gerarHashSenha(SENHA_ANTIGA),
      agora,
      agora,
      gerarHashSenha(SENHA_ANTIGA),
      agora,
      agora,
      gerarHashSenha(SENHA_ANTIGA),
      agora,
      agora,
    ],
  );
  db.run("UPDATE users SET ativo = 0 WHERE id = 'usr_i'");
  db.run(
    `INSERT INTO memberships (id, user_id, organization_id, role_id, principal, criado_em, atualizado_em)
     VALUES ('mem_a', 'usr_a', 'org_a', 'rol_cli_admin', 1, ?, ?)`,
    [agora, agora],
  );
  return { db };
}

/** Extrai o token do link que foi para o e-mail — o único caminho que existe. */
function tokenDoEmail(email: string): string {
  const envio = caixa.ultimoPara(email);
  assert.ok(envio, `nenhum e-mail foi enviado para ${email}`);
  const achado = /redefinir-senha\?token=([^\s]+)/.exec(envio.mensagem.texto);
  assert.ok(achado?.[1], 'o e-mail não traz link com token');
  return decodeURIComponent(achado[1]);
}

describe('solicitação de redefinição', () => {
  test('a resposta é a mesma para e-mail existente e inexistente', async () => {
    const { db } = cenario();
    const existente = await solicitarRedefinicao(
      db,
      { email: 'ana@alfa.test', escopo: 'CLIENTE' },
      T0,
    );
    const inexistente = await solicitarRedefinicao(
      db,
      { email: 'ninguem@lugar.test', escopo: 'CLIENTE' },
      T0,
    );

    assert.equal(existente.aceito, true);
    assert.equal(inexistente.aceito, true);
    // Só o dono do endereço percebe a diferença: um recebe e-mail, o outro não.
    assert.equal(caixa.porEtiqueta('senha.reset').length, 1);
    assert.equal(caixa.ultimoPara('ninguem@lugar.test'), undefined);
    db.close();
  });

  test('a resposta não vaza o token nem em campo escondido', async () => {
    const { db } = cenario();
    const r = await solicitarRedefinicao(db, { email: 'ana@alfa.test', escopo: 'CLIENTE' }, T0);
    const token = tokenDoEmail('Ana@Alfa.test');
    assert.ok(!JSON.stringify(r).includes(token));
    db.close();
  });

  test('o e-mail é achado sem diferenciar maiúscula de minúscula', async () => {
    const { db } = cenario();
    const r = await solicitarRedefinicao(db, { email: '  ANA@alfa.TEST ', escopo: 'CLIENTE' }, T0);
    assert.equal(r.enviado, true);
    db.close();
  });

  test('escopo errado não encontra o usuário: o da Central não recupera pelo Painel', async () => {
    const { db } = cenario();
    const r = await solicitarRedefinicao(db, { email: 'ana@alfa.test', escopo: 'FLEX' }, T0);
    assert.equal(r.enviado, false);
    assert.equal(r.motivo, 'email_desconhecido');
    assert.equal(caixa.caixaDeSaida().length, 0);
    db.close();
  });

  test('usuário inativo não recebe link, e a resposta continua igual', async () => {
    const { db } = cenario();
    const r = await solicitarRedefinicao(db, { email: 'inativa@alfa.test', escopo: 'CLIENTE' }, T0);
    assert.equal(r.aceito, true);
    assert.equal(r.motivo, 'usuario_inativo');
    assert.equal(caixa.caixaDeSaida().length, 0);
    db.close();
  });

  test('o token guardado é hash, nunca o valor do link', async () => {
    const { db } = cenario();
    await solicitarRedefinicao(db, { email: 'ana@alfa.test', escopo: 'CLIENTE' }, T0);
    const token = tokenDoEmail('Ana@Alfa.test');

    const linha = db.one<{ token_hash: string }>('SELECT token_hash FROM password_reset_tokens');
    assert.ok(linha);
    assert.notEqual(linha.token_hash, token);
    assert.equal(
      db.query('SELECT 1 FROM password_reset_tokens WHERE token_hash = ?', [token]).length,
      0,
    );
    db.close();
  });

  test('pedir de novo invalida o link anterior', async () => {
    const { db } = cenario();
    await solicitarRedefinicao(db, { email: 'ana@alfa.test', escopo: 'CLIENTE' }, T0);
    const primeiro = tokenDoEmail('Ana@Alfa.test');
    await solicitarRedefinicao(db, { email: 'ana@alfa.test', escopo: 'CLIENTE' }, minutos(1));
    const segundo = tokenDoEmail('Ana@Alfa.test');

    assert.notEqual(primeiro, segundo);
    assert.deepEqual(validarTokenReset(db, primeiro, minutos(2)), {
      ok: false,
      motivo: 'invalidado',
    });
    assert.equal(validarTokenReset(db, segundo, minutos(2)).ok, true);
    db.close();
  });

  test('acima do limite por hora o envio para, sem mudar a resposta', async () => {
    const { db } = cenario();
    for (let i = 0; i < 3; i += 1) {
      const r = await solicitarRedefinicao(
        db,
        { email: 'ana@alfa.test', escopo: 'CLIENTE' },
        minutos(i),
      );
      assert.equal(r.enviado, true);
    }
    const quarta = await solicitarRedefinicao(
      db,
      { email: 'ana@alfa.test', escopo: 'CLIENTE' },
      minutos(4),
    );
    assert.equal(quarta.aceito, true);
    assert.equal(quarta.motivo, 'limite_por_hora');
    assert.equal(caixa.porEtiqueta('senha.reset').length, 3);

    // Passada a janela de uma hora, volta a enviar.
    const depois = await solicitarRedefinicao(
      db,
      { email: 'ana@alfa.test', escopo: 'CLIENTE' },
      minutos(70),
    );
    assert.equal(depois.enviado, true);
    db.close();
  });

  test('a solicitação fica em auditoria, com o motivo e sem o token', async () => {
    const { db } = cenario();
    await solicitarRedefinicao(
      db,
      { email: 'ana@alfa.test', escopo: 'CLIENTE', ip: '203.0.113.7' },
      T0,
    );
    const token = tokenDoEmail('Ana@Alfa.test');

    const evento = db.one<{ acao: string; origem_ip: string; detalhe: string; origem_area: string }>(
      "SELECT * FROM audit_log WHERE acao = 'senha.reset.solicitado'",
    );
    assert.ok(evento);
    assert.equal(evento.origem_area, 'CENTRAL');
    assert.equal(evento.origem_ip, '203.0.113.7');
    assert.equal(JSON.parse(evento.detalhe).resultado, 'enviado');
    assert.ok(!evento.detalhe.includes(token), 'o token não pode entrar na trilha');
    db.close();
  });

  test('tentativa com e-mail desconhecido também é auditada, como anônima', async () => {
    const { db } = cenario();
    await solicitarRedefinicao(db, { email: 'varredura@lugar.test', escopo: 'CLIENTE' }, T0);
    const evento = db.one<{ ator_tipo: string; ator_email: string; detalhe: string }>(
      "SELECT * FROM audit_log WHERE acao = 'senha.reset.solicitado'",
    );
    assert.equal(evento?.ator_tipo, 'ANONIMO');
    assert.equal(evento?.ator_email, 'varredura@lugar.test');
    assert.equal(JSON.parse(String(evento?.detalhe)).resultado, 'email_desconhecido');
    db.close();
  });

  test('o link aponta para a área certa de cada escopo', async () => {
    const { db } = cenario();
    await solicitarRedefinicao(db, { email: 'ana@alfa.test', escopo: 'CLIENTE' }, T0);
    assert.match(String(caixa.ultimoPara('Ana@Alfa.test')?.mensagem.texto), /\/central\/redefinir-senha/);

    await solicitarRedefinicao(db, { email: 'caio@flex.test', escopo: 'FLEX' }, T0);
    assert.match(String(caixa.ultimoPara('caio@flex.test')?.mensagem.texto), /\/admin\/redefinir-senha/);

    assert.equal(areaDoEscopo('FLEX'), 'PAINEL');
    assert.equal(areaDoEscopo('CLIENTE'), 'CENTRAL');
    db.close();
  });
});

describe('validação do token', () => {
  test('token desconhecido e token vazio são recusados', () => {
    const { db } = cenario();
    assert.deepEqual(validarTokenReset(db, 'inventado', T0), { ok: false, motivo: 'desconhecido' });
    assert.deepEqual(validarTokenReset(db, '', T0), { ok: false, motivo: 'desconhecido' });
    db.close();
  });

  test('token expirado é recusado no limite exato', async () => {
    const { db } = cenario();
    await solicitarRedefinicao(db, { email: 'ana@alfa.test', escopo: 'CLIENTE' }, T0);
    const token = tokenDoEmail('Ana@Alfa.test');

    // Padrão: 30 minutos.
    assert.equal(validarTokenReset(db, token, minutos(29)).ok, true);
    assert.deepEqual(validarTokenReset(db, token, minutos(30)), { ok: false, motivo: 'expirado' });
    assert.deepEqual(validarTokenReset(db, token, minutos(31)), { ok: false, motivo: 'expirado' });
    db.close();
  });

  test('usuário desativado depois do pedido invalida o link', async () => {
    const { db } = cenario();
    await solicitarRedefinicao(db, { email: 'ana@alfa.test', escopo: 'CLIENTE' }, T0);
    const token = tokenDoEmail('Ana@Alfa.test');
    db.run("UPDATE users SET ativo = 0 WHERE id = 'usr_a'");
    assert.deepEqual(validarTokenReset(db, token, minutos(1)), {
      ok: false,
      motivo: 'usuario_inativo',
    });
    db.close();
  });
});

describe('redefinição', () => {
  test('o token troca a senha, é consumido e não serve de novo', async () => {
    const { db } = cenario();
    await solicitarRedefinicao(db, { email: 'ana@alfa.test', escopo: 'CLIENTE' }, T0);
    const token = tokenDoEmail('Ana@Alfa.test');

    const r = await redefinirSenha(db, { token, novaSenha: SENHA_NOVA }, minutos(5));
    assert.equal(r.ok, true);

    const usuario = db.one<{ senha_hash: string }>("SELECT senha_hash FROM users WHERE id = 'usr_a'");
    assert.ok(usuario);
    assert.equal(verificarSenha(SENHA_NOVA, usuario.senha_hash).ok, true);
    assert.equal(verificarSenha(SENHA_ANTIGA, usuario.senha_hash).ok, false);

    const segunda = await redefinirSenha(db, { token, novaSenha: 'OutraSenha!2026' }, minutos(6));
    assert.deepEqual(segunda, { ok: false, motivo: 'usado' });
    db.close();
  });

  test('a redefinição derruba todas as sessões do usuário', async () => {
    const { db } = cenario();
    const a = criarSessao(db, { userId: 'usr_a', escopo: 'CLIENTE', organizationId: 'org_a' }, T0);
    const b = criarSessao(db, { userId: 'usr_a', escopo: 'CLIENTE', organizationId: 'org_a' }, T0);

    await solicitarRedefinicao(db, { email: 'ana@alfa.test', escopo: 'CLIENTE' }, T0);
    const token = tokenDoEmail('Ana@Alfa.test');
    const r = await redefinirSenha(db, { token, novaSenha: SENHA_NOVA }, minutos(5));

    assert.ok(r.ok);
    assert.equal(r.sessoesRevogadas, 2);
    assert.deepEqual(lerSessao(db, a.token, 'CLIENTE', minutos(6)), {
      ok: false,
      motivo: 'revogada',
    });
    assert.deepEqual(lerSessao(db, b.token, 'CLIENTE', minutos(6)), {
      ok: false,
      motivo: 'revogada',
    });
    db.close();
  });

  test('senha fraca é recusada e o token continua válido', async () => {
    const { db } = cenario();
    await solicitarRedefinicao(db, { email: 'ana@alfa.test', escopo: 'CLIENTE' }, T0);
    const token = tokenDoEmail('Ana@Alfa.test');

    const r = await redefinirSenha(db, { token, novaSenha: '123' }, minutos(1));
    assert.equal(r.ok, false);
    if (!r.ok) {
      assert.equal(r.motivo, 'senha_fraca');
      assert.ok((r.problemas?.length ?? 0) > 0);
    }
    assert.equal(validarTokenReset(db, token, minutos(2)).ok, true, 'o link não é gasto em vão');
    db.close();
  });

  test('repetir a senha anterior é recusado', async () => {
    const { db } = cenario();
    await solicitarRedefinicao(db, { email: 'ana@alfa.test', escopo: 'CLIENTE' }, T0);
    const token = tokenDoEmail('Ana@Alfa.test');

    const r = await redefinirSenha(db, { token, novaSenha: SENHA_ANTIGA }, minutos(1));
    assert.deepEqual(r, { ok: false, motivo: 'senha_repetida' });
    db.close();
  });

  test('token expirado não redefine', async () => {
    const { db } = cenario();
    await solicitarRedefinicao(db, { email: 'ana@alfa.test', escopo: 'CLIENTE' }, T0);
    const token = tokenDoEmail('Ana@Alfa.test');

    const r = await redefinirSenha(db, { token, novaSenha: SENHA_NOVA }, minutos(31));
    assert.deepEqual(r, { ok: false, motivo: 'expirado' });
    const usuario = db.one<{ senha_hash: string }>("SELECT senha_hash FROM users WHERE id = 'usr_a'");
    assert.equal(verificarSenha(SENHA_ANTIGA, String(usuario?.senha_hash)).ok, true);
    db.close();
  });

  test('a conclusão fica em auditoria, com senha.alterada sem valor nenhum', async () => {
    const { db } = cenario();
    await solicitarRedefinicao(db, { email: 'ana@alfa.test', escopo: 'CLIENTE' }, T0);
    const token = tokenDoEmail('Ana@Alfa.test');
    await redefinirSenha(db, { token, novaSenha: SENHA_NOVA, ip: '198.51.100.3' }, minutos(5));

    const acoes = db
      .query<{ acao: string }>("SELECT acao FROM audit_log ORDER BY ocorrido_em, id")
      .map((l) => l.acao);
    assert.ok(acoes.includes('senha.reset.concluido'));
    assert.ok(acoes.includes('senha.alterada'));

    const alterada = db.one<{ valor_anterior: string | null; valor_novo: string | null; origem_ip: string }>(
      "SELECT * FROM audit_log WHERE acao = 'senha.alterada'",
    );
    assert.equal(alterada?.valor_anterior, null);
    assert.equal(alterada?.valor_novo, null);
    assert.equal(alterada?.origem_ip, '198.51.100.3');

    const bruto = JSON.stringify(db.query('SELECT * FROM audit_log'));
    assert.ok(!bruto.includes(SENHA_NOVA), 'a senha nova não pode aparecer na trilha');
    assert.ok(!bruto.includes(token), 'o token não pode aparecer na trilha');
    db.close();
  });

  test('o usuário é avisado por e-mail de que a senha mudou', async () => {
    const { db } = cenario();
    await solicitarRedefinicao(db, { email: 'ana@alfa.test', escopo: 'CLIENTE' }, T0);
    const token = tokenDoEmail('Ana@Alfa.test');
    await redefinirSenha(db, { token, novaSenha: SENHA_NOVA }, minutos(5));

    const aviso = caixa.porEtiqueta('senha.alterada');
    assert.equal(aviso.length, 1);
    assert.match(String(aviso[0]?.mensagem.assunto), /senha foi alterada/i);
    assert.ok(
      !String(aviso[0]?.mensagem.texto).includes(SENHA_NOVA),
      'o aviso não repete a senha',
    );
    db.close();
  });

  test('os outros tokens pendentes do usuário morrem com a redefinição', async () => {
    const { db } = cenario();
    // Dois pedidos: o segundo já invalida o primeiro. Depois de usar o segundo,
    // nenhum token do usuário continua disponível.
    await solicitarRedefinicao(db, { email: 'ana@alfa.test', escopo: 'CLIENTE' }, T0);
    await solicitarRedefinicao(db, { email: 'ana@alfa.test', escopo: 'CLIENTE' }, minutos(1));
    const token = tokenDoEmail('Ana@Alfa.test');
    await redefinirSenha(db, { token, novaSenha: SENHA_NOVA }, minutos(2));

    const disponiveis = db.query(
      'SELECT 1 FROM password_reset_tokens WHERE usado_em IS NULL AND invalidado_em IS NULL',
    );
    assert.equal(disponiveis.length, 0);
    db.close();
  });
});
