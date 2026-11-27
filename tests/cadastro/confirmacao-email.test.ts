/**
 * Confirmação de posse do e-mail (seção 4.2, tarefa 2.5).
 *
 * O token sai do sistema só dentro do e-mail, então o teste o pega onde a
 * pessoa o pegaria: na caixa de saída do adaptador de desenvolvimento. É o que
 * prova, de passagem, que o link realmente vai no corpo da mensagem.
 */
import { test, describe, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { bancoMigrado } from '../ajuda/banco.ts';
import { comIntercalacao } from '../ajuda/corrida.ts';
import type { Banco } from '../../lib/db/driver.ts';
import {
  ACAO_CONFIRMACAO,
  confirmarEmail,
  emailConfirmado,
  enviarConfirmacaoEmail,
  MAX_ENVIOS_POR_HORA,
  MENSAGEM_TOKEN,
  registrarTrocaDeEmail,
  VALIDADE_MINUTOS,
} from '../../lib/cadastro/confirmacao-email.ts';
import { criarContaRepresentante } from '../../lib/cadastro/conta-representante.ts';
import { documentoLegal } from '../../lib/dominio/legal.ts';
import { criarPortaEmailDev, definirPortaEmail } from '../../lib/integracoes/email/index.ts';
import type { PortaEmailDev } from '../../lib/integracoes/email/dev.ts';
import { definirEscritor } from '../../lib/log.ts';

definirEscritor(() => {});

const T0 = new Date('2026-11-25T12:00:00.000Z');
const ORIGEM = { area: 'PUBLICO' as const, ip: '203.0.113.7', userAgent: 'Mozilla/5.0' };

let caixa: PortaEmailDev;

beforeEach(() => {
  caixa = criarPortaEmailDev();
  definirPortaEmail(caixa);
});

function cenario(): { db: Banco; userId: string; organizationId: string } {
  const db = bancoMigrado();
  const r = criarContaRepresentante(
    db,
    {
      nome: 'Ana Pereira',
      email: 'ana@alfaleiloes.test',
      telefone: '(41) 99999-8888',
      cargo: 'REPRESENTANTE_LEGAL',
      senha: 'SenhaBoaDeTeste!2026',
      razaoSocial: 'Alfa Leilões Ltda',
      cnpj: '11.222.333/0001-81',
      aceitouAviso: true,
      versaoAviso: documentoLegal('AVISO_CADASTRO').versao,
    },
    { origem: ORIGEM, agora: T0 },
  );
  if (!r.ok) throw new Error('cenário: a conta não foi criada');
  return { db, userId: r.userId, organizationId: r.organizationId };
}

/** Extrai o token do corpo do último e-mail, como a pessoa clicaria no link. */
function tokenDoEmail(): string {
  const envio = caixa.porEtiqueta('cadastro.confirmacao').at(-1);
  assert.ok(envio, 'nenhum e-mail de confirmação na caixa de saída');
  const achado = /confirmar\?token=([^\s]+)/.exec(envio.mensagem.texto);
  assert.ok(achado, 'o corpo do e-mail não traz o link de confirmação');
  return decodeURIComponent(achado[1] as string);
}

describe('envio da confirmação', () => {
  test('manda um e-mail com link, e o token não aparece em resposta nem em auditoria', async () => {
    const { db, userId } = cenario();
    const r = await enviarConfirmacaoEmail(db, { userId, origem: ORIGEM }, T0);
    assert.deepEqual(r, { aceito: true, enviado: true, motivo: 'enviado' });

    const token = tokenDoEmail();
    assert.ok(token.length >= 32);

    const serializado = JSON.stringify(r) + JSON.stringify(db.query('SELECT * FROM audit_log'));
    assert.doesNotMatch(serializado, new RegExp(token.slice(0, 20)), 'o token vazou');

    // No banco fica só o hash.
    const linha = db.one<{ token_hash: string; email: string }>(
      'SELECT token_hash, email FROM email_confirmation_tokens',
    );
    assert.notEqual(linha?.token_hash, token);
    assert.equal(linha?.email, 'ana@alfaleiloes.test');
    db.close();
  });

  test('o e-mail diz que confirmar não contrata nada', async () => {
    const { db, userId } = cenario();
    await enviarConfirmacaoEmail(db, { userId, origem: ORIGEM }, T0);
    const envio = caixa.porEtiqueta('cadastro.confirmacao').at(-1);
    assert.match(envio?.mensagem.texto ?? '', /não contrata nada/i);
    assert.match(envio?.mensagem.texto ?? '', /solicitação de/i);
    db.close();
  });

  test('reenviar invalida o link anterior: vale só o último', async () => {
    const { db, userId } = cenario();
    await enviarConfirmacaoEmail(db, { userId, origem: ORIGEM }, T0);
    const primeiro = tokenDoEmail();
    await enviarConfirmacaoEmail(db, { userId, origem: ORIGEM }, new Date(T0.getTime() + 60_000));
    const segundo = tokenDoEmail();
    assert.notEqual(primeiro, segundo);

    const r = confirmarEmail(db, primeiro, ORIGEM, new Date(T0.getTime() + 120_000));
    assert.equal(r.ok, false);
    if (!r.ok) assert.equal(r.motivo, 'invalidado');

    assert.equal(confirmarEmail(db, segundo, ORIGEM, new Date(T0.getTime() + 120_000)).ok, true);
    db.close();
  });

  test('o reenvio tem limite por hora, e o bloqueio fica na auditoria', async () => {
    const { db, userId } = cenario();
    for (let i = 0; i < MAX_ENVIOS_POR_HORA; i += 1) {
      const r = await enviarConfirmacaoEmail(
        db,
        { userId, origem: ORIGEM },
        new Date(T0.getTime() + i * 60_000),
      );
      assert.equal(r.enviado, true, `envio ${i + 1}`);
    }

    const excedido = await enviarConfirmacaoEmail(
      db,
      { userId, origem: ORIGEM },
      new Date(T0.getTime() + MAX_ENVIOS_POR_HORA * 60_000),
    );
    assert.equal(excedido.enviado, false);
    assert.equal(excedido.motivo, 'limite_por_hora');
    assert.equal(
      caixa.porEtiqueta('cadastro.confirmacao').length,
      MAX_ENVIOS_POR_HORA,
      'nenhum e-mail a mais saiu',
    );
    assert.ok(db.one('SELECT 1 FROM audit_log WHERE acao = ?', [ACAO_CONFIRMACAO.limite]));
    db.close();
  });

  test('passada a janela, o reenvio volta a funcionar', async () => {
    const { db, userId } = cenario();
    for (let i = 0; i < MAX_ENVIOS_POR_HORA; i += 1) {
      await enviarConfirmacaoEmail(db, { userId, origem: ORIGEM }, new Date(T0.getTime() + i * 60_000));
    }
    const depois = new Date(T0.getTime() + 61 * 60_000);
    assert.equal((await enviarConfirmacaoEmail(db, { userId, origem: ORIGEM }, depois)).enviado, true);
    db.close();
  });

  test('usuário desconhecido, inativo ou já confirmado não gera e-mail', async () => {
    const { db, userId } = cenario();

    const desconhecido = await enviarConfirmacaoEmail(db, { userId: 'usr_nada', origem: ORIGEM }, T0);
    assert.equal(desconhecido.motivo, 'usuario_desconhecido');

    db.run('UPDATE users SET ativo = 0 WHERE id = ?', [userId]);
    assert.equal((await enviarConfirmacaoEmail(db, { userId, origem: ORIGEM }, T0)).motivo, 'usuario_inativo');

    db.run('UPDATE users SET ativo = 1, email_confirmado_em = ? WHERE id = ?', [
      T0.toISOString(),
      userId,
    ]);
    assert.equal((await enviarConfirmacaoEmail(db, { userId, origem: ORIGEM }, T0)).motivo, 'ja_confirmado');

    assert.equal(caixa.caixaDeSaida().length, 0);
    db.close();
  });

  test('o evento de envio fica no tenant da empresa', async () => {
    const { db, userId, organizationId } = cenario();
    await enviarConfirmacaoEmail(db, { userId, origem: ORIGEM }, T0);
    const evento = db.one<{ organization_id: string | null }>(
      'SELECT organization_id FROM audit_log WHERE acao = ?',
      [ACAO_CONFIRMACAO.enviada],
    );
    assert.equal(evento?.organization_id, organizationId);
    db.close();
  });
});

describe('uso do link', () => {
  test('confirma o e-mail e registra a mudança com valor anterior e novo', async () => {
    const { db, userId } = cenario();
    await enviarConfirmacaoEmail(db, { userId, origem: ORIGEM }, T0);
    const token = tokenDoEmail();

    assert.equal(emailConfirmado(db, userId), false);
    const r = confirmarEmail(db, token, ORIGEM, new Date(T0.getTime() + 60_000));
    assert.equal(r.ok, true);
    if (r.ok) {
      assert.equal(r.userId, userId);
      assert.equal(r.jaEstavaConfirmado, false);
    }
    assert.equal(emailConfirmado(db, userId), true);

    const evento = db.one<{ campo: string; valor_anterior: string | null; valor_novo: string }>(
      'SELECT campo, valor_anterior, valor_novo FROM audit_log WHERE acao = ?',
      [ACAO_CONFIRMACAO.confirmado],
    );
    assert.equal(evento?.campo, 'email_confirmado_em');
    assert.equal(evento?.valor_anterior, null);
    assert.equal(evento?.valor_novo, new Date(T0.getTime() + 60_000).toISOString());
    db.close();
  });

  test('o token é de uso único', async () => {
    const { db, userId } = cenario();
    await enviarConfirmacaoEmail(db, { userId, origem: ORIGEM }, T0);
    const token = tokenDoEmail();
    assert.equal(confirmarEmail(db, token, ORIGEM, T0).ok, true);

    const segunda = confirmarEmail(db, token, ORIGEM, T0);
    assert.equal(segunda.ok, false);
    if (!segunda.ok) assert.equal(segunda.motivo, 'usado');
    // E o e-mail continua confirmado: clicar duas vezes não desfaz nada.
    assert.equal(emailConfirmado(db, userId), true);
    db.close();
  });

  test('token expirado é recusado', async () => {
    const { db, userId } = cenario();
    await enviarConfirmacaoEmail(db, { userId, origem: ORIGEM }, T0);
    const token = tokenDoEmail();
    const depois = new Date(T0.getTime() + (VALIDADE_MINUTOS + 1) * 60_000);

    const r = confirmarEmail(db, token, ORIGEM, depois);
    assert.equal(r.ok, false);
    if (!r.ok) assert.equal(r.motivo, 'expirado');
    assert.equal(emailConfirmado(db, userId), false);
    db.close();
  });

  test('token inventado, vazio e de outra forma são recusados sem vazar nada', () => {
    const { db } = cenario();
    for (const tentativa of ['', '   ', 'token-inventado', '../../etc/passwd', 'a'.repeat(200)]) {
      const r = confirmarEmail(db, tentativa, ORIGEM, T0);
      assert.equal(r.ok, false, tentativa);
      if (!r.ok) assert.equal(r.motivo, 'desconhecido');
    }
    const falhas = db.query('SELECT 1 FROM audit_log WHERE acao = ?', [ACAO_CONFIRMACAO.falha]);
    assert.equal(falhas.length, 5, 'cada tentativa fica registrada');
    db.close();
  });

  test('e-mail trocado depois do envio mata o link antigo', async () => {
    const { db, userId } = cenario();
    await enviarConfirmacaoEmail(db, { userId, origem: ORIGEM }, T0);
    const token = tokenDoEmail();

    registrarTrocaDeEmail(db, userId, 'ANA.NOVA@alfaleiloes.test', new Date(T0.getTime() + 60_000));
    const r = confirmarEmail(db, token, ORIGEM, new Date(T0.getTime() + 120_000));
    assert.equal(r.ok, false);
    // O token foi invalidado pela troca; a checagem de endereço é a segunda
    // linha de defesa, para o caso de a troca acontecer por outro caminho.
    if (!r.ok) assert.ok(['invalidado', 'email_mudou'].includes(r.motivo), r.motivo);

    const u = db.one<{ email: string; email_confirmado_em: string | null }>(
      'SELECT email, email_confirmado_em FROM users WHERE id = ?',
      [userId],
    );
    assert.equal(u?.email, 'ana.nova@alfaleiloes.test');
    assert.equal(u?.email_confirmado_em, null, 'endereço novo prova posse por conta própria');
    db.close();
  });

  test('a troca de e-mail deixa trilha com valor anterior e valor novo', async () => {
    const { db, userId, organizationId } = cenario();
    await enviarConfirmacaoEmail(db, { userId, origem: ORIGEM }, T0);
    const confirmacao = confirmarEmail(db, tokenDoEmail(), ORIGEM, T0);
    assert.equal(confirmacao.ok, true);

    const quando = new Date(T0.getTime() + 60_000);
    registrarTrocaDeEmail(db, userId, 'ANA.NOVA@alfaleiloes.test', quando);

    const eventos = db.query<{
      campo: string;
      valor_anterior: string | null;
      valor_novo: string | null;
      entidade: string;
      entidade_id: string | null;
      organization_id: string | null;
      ator_tipo: string;
      ocorrido_em: string;
    }>('SELECT * FROM audit_log WHERE acao = ? ORDER BY campo', [ACAO_CONFIRMACAO.trocado]);

    // Uma linha por campo alterado, com o par de valores: é o que a seção 8
    // pede, e era exatamente o que a troca de e-mail não gravava.
    assert.deepEqual(
      eventos.map((e) => [e.campo, e.valor_anterior, e.valor_novo]),
      [
        ['email', 'ana@alfaleiloes.test', 'ana.nova@alfaleiloes.test'],
        ['email_confirmado_em', T0.toISOString(), null],
      ],
    );
    for (const evento of eventos) {
      assert.equal(evento.entidade, 'users');
      assert.equal(evento.entidade_id, userId);
      assert.equal(evento.organization_id, organizationId);
      // Sem chamador com sessão, o ator é o sistema: nulo honesto em vez de
      // autor inventado.
      assert.equal(evento.ator_tipo, 'SISTEMA');
      assert.equal(evento.ocorrido_em, quando.toISOString());
    }
    db.close();
  });

  test('a troca feita por uma sessão grava o ator e a origem dela', async () => {
    const { db, userId } = cenario();
    await enviarConfirmacaoEmail(db, { userId, origem: ORIGEM }, T0);

    registrarTrocaDeEmail(db, userId, 'ana.nova@alfaleiloes.test', T0, {
      ator: { tipo: 'USUARIO', userId, email: 'ana@alfaleiloes.test', nome: 'Ana Pereira' },
      origem: ORIGEM,
    });

    const evento = db.one<{ ator_user_id: string | null; ator_email: string | null; origem_area: string; origem_ip: string | null }>(
      'SELECT * FROM audit_log WHERE acao = ? AND campo = ?',
      [ACAO_CONFIRMACAO.trocado, 'email'],
    );
    assert.equal(evento?.ator_user_id, userId);
    assert.equal(evento?.ator_email, 'ana@alfaleiloes.test');
    assert.equal(evento?.origem_area, 'PUBLICO');
    assert.equal(evento?.origem_ip, '203.0.113.7');
    db.close();
  });

  test('conta desativada entre o envio e o clique não confirma', async () => {
    const { db, userId } = cenario();
    await enviarConfirmacaoEmail(db, { userId, origem: ORIGEM }, T0);
    const token = tokenDoEmail();
    db.run('UPDATE users SET bloqueado_em = ? WHERE id = ?', [T0.toISOString(), userId]);

    const r = confirmarEmail(db, token, ORIGEM, T0);
    assert.equal(r.ok, false);
    if (!r.ok) assert.equal(r.motivo, 'usuario_inativo');
    db.close();
  });

  test('toda recusa tem mensagem de tela, e nenhuma revela se o endereço tem conta', () => {
    for (const [motivo, mensagem] of Object.entries(MENSAGEM_TOKEN)) {
      assert.ok(mensagem.length > 10, motivo);
      assert.doesNotMatch(mensagem, /não existe|inexistente|não encontrad/i, motivo);
    }
  });
});

/**
 * Corrida na confirmação (D-212, D-264, varredura da tarefa 3.30).
 *
 * O token de confirmação é de uso único, e `usado_em IS NULL` era lido antes do
 * `BEGIN`. Dois cliques simultâneos no mesmo link passavam os dois pela
 * conferência: o token era gasto duas vezes e a trilha ganhava dois eventos de
 * confirmação, o segundo com `valor_anterior` nulo sobre um e-mail que já
 * estava confirmado — um par de valores que descreve um estado que não existiu.
 */
describe('corrida na confirmação do e-mail', () => {
  test('o mesmo link não confirma duas vezes nem duplica a trilha', async () => {
    const { db, userId } = cenario();
    await enviarConfirmacaoEmail(db, { userId, origem: ORIGEM }, T0);
    const token = tokenDoEmail();
    const quando = new Date(T0.getTime() + 60_000);

    const alvo = comIntercalacao(db, () => {
      const primeira = confirmarEmail(db, token, ORIGEM, quando);
      assert.equal(primeira.ok, true, 'a primeira confirmação deveria passar');
    });

    const segunda = confirmarEmail(alvo, token, ORIGEM, quando);
    assert.equal(segunda.ok, false, 'token de uso único gasto duas vezes');
    if (!segunda.ok) assert.equal(segunda.motivo, 'usado');

    const confirmados = db.query<{ valor_anterior: string | null; valor_novo: string | null }>(
      'SELECT valor_anterior, valor_novo FROM audit_log WHERE acao = ?',
      [ACAO_CONFIRMACAO.confirmado],
    );
    assert.equal(confirmados.length, 1, 'a trilha gravou duas confirmações para um só token');
    assert.equal(confirmados[0]?.valor_anterior, null);
    assert.ok(emailConfirmado(db, userId));
    db.close();
  });

  test('conta bloqueada na janela do clique não confirma o e-mail', async () => {
    const { db, userId } = cenario();
    await enviarConfirmacaoEmail(db, { userId, origem: ORIGEM }, T0);
    const token = tokenDoEmail();
    const quando = new Date(T0.getTime() + 60_000);

    const alvo = comIntercalacao(db, () => {
      // Fora da janela esta mesma conta é recusada com `usuario_inativo`
      // (teste acima): dentro dela tem de ser recusada igual.
      db.run('UPDATE users SET bloqueado_em = ? WHERE id = ?', [quando.toISOString(), userId]);
    });

    const r = confirmarEmail(alvo, token, ORIGEM, quando);
    assert.equal(r.ok, false, 'conta bloqueada na janela teve o e-mail confirmado');
    if (!r.ok) assert.equal(r.motivo, 'usuario_inativo');
    assert.equal(emailConfirmado(db, userId), false);

    // O link não foi gasto: quem está recusada é a conta.
    const tok = db.one<{ usado_em: string | null }>(
      'SELECT usado_em FROM email_confirmation_tokens',
    );
    assert.equal(tok?.usado_em, null, 'o token foi gasto por um clique que não confirmou nada');
    db.close();
  });
});
