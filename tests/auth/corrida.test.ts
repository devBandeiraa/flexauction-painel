/**
 * Corrida na autenticação — a leitura que decide a escrita vive na mesma
 * transação (D-212, D-264, varredura da tarefa 3.30).
 *
 * O instrumento é o de `tests/ajuda/corrida.ts`: a requisição concorrente roda
 * na janela entre a leitura e o `BEGIN`. O que estes testes cobram são as
 * consequências de **segurança** do defeito nesta família de funções, que não é
 * trilha mentirosa como no CRM, e sim fator consumido duas vezes:
 *
 * - o mesmo código TOTP de seis dígitos aceito duas vezes (replay);
 * - o mesmo código de recuperação de uso único gasto duas vezes;
 * - o mesmo link de redefinição de senha trocando a senha duas vezes;
 * - sessão aberta para quem a equipe desativou ou desvinculou no instante do login.
 */
import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { bancoMigrado } from '../ajuda/banco.ts';
import { comIntercalacao } from '../ajuda/corrida.ts';
import type { Banco } from '../../lib/db/driver.ts';
import { codigoAtual } from '../../lib/auth/totp.ts';
import {
  confirmarInscricaoMfa,
  estadoMfa,
  iniciarInscricaoMfa,
  verificarMfa,
} from '../../lib/auth/mfa.ts';
import { autenticar } from '../../lib/auth/login.ts';
import { redefinirSenha, validarTokenReset } from '../../lib/auth/recuperacao-senha.ts';
import { gerarHashSenha, verificarSenha } from '../../lib/auth/password.ts';
import { hashToken } from '../../lib/auth/sessao.ts';
import { definirEscritor } from '../../lib/log.ts';

definirEscritor(() => {});

const T0 = new Date('2026-11-25T12:00:00.000Z');
/** Dois passos TOTP depois de T0: a inscrição já consumiu o passo de T0. */
const T2 = new Date(T0.getTime() + 60_000);
const SENHA = 'SenhaAntiga!2026';
const SENHA_NOVA = 'SenhaNovaBoa!2026';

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
     VALUES ('usr_c', 'CLIENTE', 'Ana Lima', 'ana@alfa.test', ?, ?, ?)`,
    [gerarHashSenha(SENHA), agora, agora],
  );
  db.run(
    `INSERT INTO memberships (id, user_id, organization_id, role_id, principal, criado_em, atualizado_em)
     VALUES ('mem_a', 'usr_c', 'org_a', 'rol_cli_admin', 1, ?, ?)`,
    [agora, agora],
  );
  return db;
}

function inscrever(db: Banco): { segredo: string; codigos: string[] } {
  const inscricao = iniciarInscricaoMfa(db, 'usr_c', T0);
  const r = confirmarInscricaoMfa(db, 'usr_c', codigoAtual(inscricao.segredoBase32, T0), T0);
  assert.ok(r.ok, 'a confirmação deveria passar');
  return { segredo: inscricao.segredoBase32, codigos: r.codigosRecuperacao };
}

describe('corrida no segundo fator', () => {
  test('o mesmo código TOTP não é aceito duas vezes', () => {
    const db = cenario();
    const { segredo } = inscrever(db);
    // Passo novo: a inscrição consumiu o de T0, e código do passo já gravado
    // seria recusado pela conferência de reuso antes de chegar à transação —
    // o teste tem de chegar nela.
    const codigo = codigoAtual(segredo, T2);

    // A concorrente verifica o mesmo código e ganha a corrida.
    const alvo = comIntercalacao(db, () => {
      const primeira = verificarMfa(db, 'usr_c', codigo, T2);
      assert.ok(primeira.ok, 'a primeira verificação deveria passar');
    });

    const segunda = verificarMfa(alvo, 'usr_c', codigo, T2);
    assert.equal(segunda.ok, false, 'o mesmo código valeu duas vezes: é replay');
    assert.equal(segunda.ok === false && segunda.motivo, 'codigo_reutilizado');
  });

  test('o mesmo código de recuperação não é gasto duas vezes', () => {
    const db = cenario();
    const { codigos } = inscrever(db);
    const codigo = codigos[0] as string;

    const alvo = comIntercalacao(db, () => {
      const primeira = verificarMfa(db, 'usr_c', codigo, T0);
      assert.ok(primeira.ok, 'a primeira deveria passar');
    });

    const segunda = verificarMfa(alvo, 'usr_c', codigo, T0);
    assert.equal(segunda.ok, false, 'código de uso único gasto duas vezes');
    // Só um código saiu de circulação: o segundo consumo não aconteceu.
    assert.equal(
      estadoMfa(db, 'usr_c').codigosRecuperacaoRestantes,
      codigos.length - 1,
      'o segundo consumo descontou um código que ninguém usou',
    );
  });

  test('a inscrição confirmada por quem ganhou a corrida não é reconfirmada', () => {
    const db = cenario();
    const inscricao = iniciarInscricaoMfa(db, 'usr_c', T0);
    const codigo = codigoAtual(inscricao.segredoBase32, T0);

    let codigosDaPrimeira: string[] = [];
    const alvo = comIntercalacao(db, () => {
      const primeira = confirmarInscricaoMfa(db, 'usr_c', codigo, T0);
      assert.ok(primeira.ok, 'a primeira confirmação deveria passar');
      codigosDaPrimeira = primeira.codigosRecuperacao;
    });

    const segunda = confirmarInscricaoMfa(alvo, 'usr_c', codigo, T0);
    assert.equal(segunda.ok, false, 'a segunda confirmação apagaria os códigos da primeira');
    assert.equal(segunda.ok === false && segunda.motivo, 'ja_confirmado');

    // Os códigos que o usuário viu na primeira continuam valendo.
    const usar = verificarMfa(db, 'usr_c', codigosDaPrimeira[0] as string, T0);
    assert.ok(usar.ok, 'o código de recuperação entregue na primeira deixou de valer');
  });
});

describe('corrida na redefinição de senha', () => {
  test('o mesmo link não troca a senha duas vezes', async () => {
    const db = cenario();
    const agora = T0.toISOString();
    const token = 'tok-de-teste-para-corrida';
    db.run(
      `INSERT INTO password_reset_tokens (id, token_hash, user_id, criado_em, expira_em)
       VALUES ('prt_1', ?, 'usr_c', ?, ?)`,
      [hashToken(token), agora, new Date(T0.getTime() + 60 * 60_000).toISOString()],
    );
    assert.ok(validarTokenReset(db, token, T0).ok, 'o token deveria nascer válido');

    const alvo = comIntercalacao(db, () => {
      // A concorrente gasta o token e grava a senha dela.
      db.run('UPDATE password_reset_tokens SET usado_em = ? WHERE id = ?', [agora, 'prt_1']);
      db.run('UPDATE users SET senha_hash = ? WHERE id = ?', [
        gerarHashSenha('SenhaDaPrimeira!2026'),
        'usr_c',
      ]);
    });

    const segunda = await redefinirSenha(alvo, { token, novaSenha: SENHA_NOVA }, T0);
    assert.equal(segunda.ok, false, 'token de uso único gasto duas vezes');
    assert.equal(segunda.ok === false && segunda.motivo, 'usado');

    // A senha de quem ganhou a corrida continua valendo: a perdedora não escreveu.
    const linha = db.one<{ senha_hash: string }>('SELECT senha_hash FROM users WHERE id = ?', [
      'usr_c',
    ]);
    assert.ok(linha, 'usuário desapareceu');
    assert.ok(
      verificarSenha('SenhaDaPrimeira!2026', linha.senha_hash).ok,
      'a chamada que perdeu a corrida sobrescreveu a senha de quem ganhou',
    );
  });
});

describe('corrida na redefinição de senha — estado da conta', () => {
  test('conta bloqueada na janela não tem a senha trocada', async () => {
    const db = cenario();
    const agora = T0.toISOString();
    const token = 'tok-de-teste-conta-bloqueada';
    db.run(
      `INSERT INTO password_reset_tokens (id, token_hash, user_id, criado_em, expira_em)
       VALUES ('prt_2', ?, 'usr_c', ?, ?)`,
      [hashToken(token), agora, new Date(T0.getTime() + 60 * 60_000).toISOString()],
    );

    const alvo = comIntercalacao(db, () => {
      // A equipe bloqueia a conta comprometida depois de o link ser lido.
      db.run('UPDATE users SET bloqueado_em = ? WHERE id = ?', [agora, 'usr_c']);
    });

    const r = await redefinirSenha(alvo, { token, novaSenha: SENHA_NOVA }, T0);
    assert.equal(r.ok, false, 'conta bloqueada na janela teve a senha trocada');
    assert.equal(r.ok === false && r.motivo, 'usuario_inativo');

    const linha = db.one<{ senha_hash: string }>('SELECT senha_hash FROM users WHERE id = ?', [
      'usr_c',
    ]);
    assert.ok(verificarSenha(SENHA, linha!.senha_hash).ok, 'a senha antiga foi substituída');
    // E o link não foi gasto: a conta é que está recusada, não o token.
    const tok = db.one<{ usado_em: string | null }>(
      'SELECT usado_em FROM password_reset_tokens WHERE id = ?',
      ['prt_2'],
    );
    assert.equal(tok?.usado_em, null, 'o token foi gasto por um pedido que não trocou nada');
  });
});

describe('corrida no login', () => {
  test('usuário desativado na janela do login não ganha sessão', () => {
    const db = cenario();

    const alvo = comIntercalacao(db, () => {
      // A equipe desativa a conta entre a conferência da senha e o `BEGIN`.
      db.run('UPDATE users SET ativo = 0 WHERE id = ?', ['usr_c']);
    });

    const r = autenticar(alvo, { email: 'ana@alfa.test', senha: SENHA, area: 'CENTRAL' }, T0);
    assert.equal(r.ok, false, 'conta desativada entrou mesmo assim');
    assert.equal(r.ok === false && r.motivo, 'usuario_inativo');
    assert.equal(
      db.one<{ total: number }>('SELECT COUNT(*) AS total FROM sessions')?.total,
      0,
      'sessão aberta para conta desativada',
    );
  });

  test('vínculo revogado na janela do login não ganha sessão', () => {
    const db = cenario();

    const alvo = comIntercalacao(db, () => {
      db.run('UPDATE memberships SET revogado_em = ? WHERE id = ?', [T0.toISOString(), 'mem_a']);
    });

    const r = autenticar(alvo, { email: 'ana@alfa.test', senha: SENHA, area: 'CENTRAL' }, T0);
    assert.equal(r.ok, false, 'vínculo revogado abriu sessão na organização que não é mais dele');
    assert.equal(r.ok === false && r.motivo, 'sem_vinculo');
    assert.equal(
      db.one<{ total: number }>('SELECT COUNT(*) AS total FROM sessions')?.total,
      0,
      'sessão aberta para vínculo revogado',
    );
  });
});
