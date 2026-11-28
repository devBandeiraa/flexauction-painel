/**
 * Segundo fator opcional do administrador do cliente (tarefa 4.14, seção 8).
 *
 * O que este arquivo afirma:
 *
 *  1. **o ciclo completo funciona**: ativar gera chave sem ativar nada,
 *     confirmar com código válido ativa e devolve dez códigos de recuperação,
 *     e desativar com código derruba o fator;
 *  2. **código errado não ativa e não desativa**, e código de recuperação já
 *     usado não serve de novo;
 *  3. **ninguém mexe no fator de outra pessoa, nem de outra empresa**: as
 *     funções não têm por onde receber outro usuário, e a prova disso é que o
 *     fator de Beta sobrevive intacto a tudo o que Alfa faz;
 *  4. **guarda própria em cada função** (D-250, D-252): escopo FLEX é recusado,
 *     e papel de cliente que não administra o fator é recusado sem que o
 *     segredo seja lido do banco;
 *  5. **a ativação e a desativação são auditadas na mesma transação**, com
 *     autor, data e origem — e o segredo nunca entra na trilha;
 *  6. **o login passa a exigir o segundo fator depois de ativado**, que é a
 *     única coisa que torna a ativação útil;
 *  7. **nenhum segredo e nenhum código de recuperação em texto no banco** além
 *     do que o esquema já faz (segredo cifrado, códigos em hash);
 *  8. **quem ativou e depois passou o bastão continua dono do fator**: ligar
 *     segue o papel, ver e desligar seguem o fator (achado da revisão da 4.14).
 */
import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { cenarioDuasEmpresas, ctxComPapel, T0, type Cenario } from '../ajuda/cenario.ts';
import {
  confirmarMeuSegundoFator,
  desativarMeuSegundoFator,
  iniciarMeuSegundoFator,
  minhaSeguranca,
  PAPEIS_QUE_GERENCIAM_O_PROPRIO_FATOR,
} from '../../lib/central/seguranca.ts';
import {
  estadoMfa,
  mfaExigidoNoLogin,
  QUANTIDADE_CODIGOS_RECUPERACAO,
  temMfaConfirmado,
} from '../../lib/auth/mfa.ts';
import { codigoAtual, codigoDoPasso, passoDe } from '../../lib/auth/totp.ts';
import { qrDeTexto } from '../../lib/auth/qr.ts';
import { EscopoIncorretoError } from '../../lib/auth/rbac.ts';
import { bancoComTrilhaQuebrada, TrilhaQuebradaError } from '../ajuda/trilha.ts';
import { identidadeDaCentral } from '../../lib/central/identidade.ts';
import { criarSessao } from '../../lib/auth/sessao.ts';
import { contextoDaSessao } from '../../lib/tenant/contexto.ts';
import { definirEscritor } from '../../lib/log.ts';
import type { Banco } from '../../lib/db/driver.ts';
import type { Contexto } from '../../lib/tenant/contexto.ts';

// `navegacao.ts` é código de tela e importa pelo alias `@/`, que o Node não
// resolve sozinho; o apoio instala o gancho. A navegação entra por
// `await import`, depois do gancho — o mesmo arranjo de `moldura.test.ts`.
import '../ajuda/next-falso.ts';
const { navegacaoDaCentral } = await import('../../components/central/navegacao.ts');

definirEscritor(() => {});

const ORIGEM = { ip: '203.0.113.7', userAgent: 'teste', sessaoId: 'ses_1' };

/** Ativa o fator do contexto dado e devolve o segredo e os códigos. */
function ativar(
  db: Banco,
  ctx: Contexto,
): { segredo: string; codigos: string[] } {
  const inicio = iniciarMeuSegundoFator(db, ctx);
  assert.ok(inicio.ok, 'começar a ativação deveria passar');

  const pendente = minhaSeguranca(db, ctx).pendente;
  assert.ok(pendente, 'depois de começar, a tela deveria ter uma chave pendente');

  const resultado = confirmarMeuSegundoFator(
    db,
    ctx,
    codigoAtual(pendente.chave),
    { ...ORIGEM, organizationId: ctx.organizationId },
  );
  assert.ok(resultado.ok, 'a confirmação com código válido deveria passar');
  return { segredo: pendente.chave, codigos: resultado.codigos };
}

/** Eventos da trilha de um usuário, em ordem. */
function trilhaDe(db: Banco, userId: string): { acao: string; detalhe: string | null; ip: string | null }[] {
  return db.query<{ acao: string; detalhe: string | null; ip: string | null }>(
    `SELECT acao, detalhe, origem_ip AS ip FROM audit_log
      WHERE entidade = 'usuario' AND entidade_id = ?
      ORDER BY rowid`,
    [userId],
  );
}

function cenario(): Cenario {
  return cenarioDuasEmpresas();
}

// ---------------------------------------------------------------------------

describe('ciclo de ativação', () => {
  test('começar a ativação gera chave e QR sem ativar nada', () => {
    const c = cenario();

    const antes = minhaSeguranca(c.db, c.ctxClienteA);
    assert.equal(antes.podeAtivar, true);
    assert.equal(antes.ativo, false);
    assert.equal(antes.pendente, null);
    assert.equal(antes.codigosRestantes, 0);

    assert.ok(iniciarMeuSegundoFator(c.db, c.ctxClienteA).ok);

    const depois = minhaSeguranca(c.db, c.ctxClienteA);
    assert.equal(depois.ativo, false, 'inscrição começada não é fator ativo');
    assert.ok(depois.pendente, 'a chave pendente deveria estar disponível');
    assert.match(depois.pendente.chave, /^[A-Z2-7]{32}$/, 'chave base32 de 160 bits');
    assert.match(
      depois.pendente.uri,
      /^otpauth:\/\/totp\/FlexAuction%3Aana%40alfa\.test\?secret=[A-Z2-7]{32}&issuer=FlexAuction&/,
      'a URI leva a conta e o emissor, com o segredo desta inscrição',
    );
    assert.ok(depois.pendente.qr.caminho.length > 100, 'o QR deveria ter caminho desenhado');
    assert.equal(
      mfaExigidoNoLogin(c.db, 'usr_a'),
      false,
      'enquanto não confirma, o fator não pode bloquear a entrada',
    );
  });

  test('confirmar com código válido ativa e devolve dez códigos de recuperação', () => {
    const c = cenario();
    const { codigos } = ativar(c.db, c.ctxClienteA);

    assert.equal(codigos.length, QUANTIDADE_CODIGOS_RECUPERACAO);
    assert.equal(new Set(codigos).size, QUANTIDADE_CODIGOS_RECUPERACAO, 'sem código repetido');
    for (const codigo of codigos) assert.match(codigo, /^[0-9A-F]{5}-[0-9A-F]{5}$/);

    const depois = minhaSeguranca(c.db, c.ctxClienteA);
    assert.equal(depois.ativo, true);
    assert.equal(depois.codigosRestantes, QUANTIDADE_CODIGOS_RECUPERACAO);
    assert.equal(
      depois.pendente,
      null,
      'fator confirmado não devolve mais a chave para a tela',
    );
  });

  test('confirmar com código errado não ativa', () => {
    const c = cenario();
    assert.ok(iniciarMeuSegundoFator(c.db, c.ctxClienteA).ok);
    const pendente = minhaSeguranca(c.db, c.ctxClienteA).pendente;
    assert.ok(pendente);

    // Código de um passo distante: válido em forma, errado em valor.
    const errado = codigoDoPasso(pendente.chave, passoDe(T0) + 500);
    const resultado = confirmarMeuSegundoFator(c.db, c.ctxClienteA, errado);

    assert.equal(resultado.ok, false);
    assert.equal(resultado.ok === false && resultado.motivo, 'codigo_invalido');
    assert.equal(minhaSeguranca(c.db, c.ctxClienteA).ativo, false);
    assert.equal(mfaExigidoNoLogin(c.db, 'usr_a'), false);
  });

  test('confirmar sem ter começado é recusado', () => {
    const c = cenario();
    const resultado = confirmarMeuSegundoFator(c.db, c.ctxClienteA, '000000');
    assert.equal(resultado.ok, false);
    assert.equal(resultado.ok === false && resultado.motivo, 'sem_inscricao');
  });

  test('começar de novo com o fator já ativo é recusado, e a chave ativa não volta', () => {
    const c = cenario();
    ativar(c.db, c.ctxClienteA);

    const resultado = iniciarMeuSegundoFator(c.db, c.ctxClienteA);
    assert.equal(resultado.ok, false);
    assert.equal(resultado.ok === false && resultado.motivo, 'ja_ativo');
    assert.equal(minhaSeguranca(c.db, c.ctxClienteA).pendente, null);
  });

  test('começar de novo antes de confirmar troca a chave pendente', () => {
    const c = cenario();
    assert.ok(iniciarMeuSegundoFator(c.db, c.ctxClienteA).ok);
    const primeira = minhaSeguranca(c.db, c.ctxClienteA).pendente?.chave;
    assert.ok(iniciarMeuSegundoFator(c.db, c.ctxClienteA).ok);
    const segunda = minhaSeguranca(c.db, c.ctxClienteA).pendente?.chave;

    assert.ok(primeira && segunda);
    assert.notEqual(primeira, segunda, 'recomeçar deveria gerar chave nova');

    // E a chave antiga para de servir: quem fotografou o primeiro QR e
    // demorou não pode confirmar com ele.
    const resultado = confirmarMeuSegundoFator(c.db, c.ctxClienteA, codigoAtual(primeira));
    assert.equal(resultado.ok, false);
    assert.equal(resultado.ok === false && resultado.motivo, 'codigo_invalido');
  });
});

// ---------------------------------------------------------------------------

describe('desativação', () => {
  test('desativar com código do aplicativo derruba o fator', () => {
    const c = cenario();
    const { segredo } = ativar(c.db, c.ctxClienteA);

    // Passo seguinte ao consumido na confirmação: código já usado não vale.
    const resultado = desativarMeuSegundoFator(
      c.db,
      c.ctxClienteA,
      codigoDoPasso(segredo, passoDe(new Date()) + 1),
      ORIGEM,
    );

    assert.ok(resultado.ok, 'desativar com código válido deveria passar');
    assert.equal(minhaSeguranca(c.db, c.ctxClienteA).ativo, false);
    assert.equal(temMfaConfirmado(c.db, 'usr_a'), false);
    assert.equal(
      mfaExigidoNoLogin(c.db, 'usr_a'),
      false,
      'desativado, a entrada volta a pedir só a senha',
    );
    assert.equal(
      c.db.one<{ total: number }>(
        'SELECT COUNT(*) AS total FROM mfa_recovery_codes WHERE user_id = ?',
        ['usr_a'],
      )?.total,
      0,
      'os códigos de recuperação antigos deixam de existir',
    );
  });

  test('desativar com código de recuperação derruba o fator', () => {
    const c = cenario();
    const { codigos } = ativar(c.db, c.ctxClienteA);

    const resultado = desativarMeuSegundoFator(c.db, c.ctxClienteA, codigos[0]!, ORIGEM);

    assert.ok(resultado.ok);
    assert.equal(minhaSeguranca(c.db, c.ctxClienteA).ativo, false);
  });

  test('código de recuperação usado não serve de novo', () => {
    const c = cenario();
    const { codigos } = ativar(c.db, c.ctxClienteA);
    const usado = codigos[0]!;

    // Consome o código na desativação, reativa e tenta o mesmo código.
    assert.ok(desativarMeuSegundoFator(c.db, c.ctxClienteA, usado, ORIGEM).ok);
    const segunda = ativar(c.db, c.ctxClienteA);
    assert.ok(!segunda.codigos.includes(usado), 'a reativação gera códigos novos');

    const resultado = desativarMeuSegundoFator(c.db, c.ctxClienteA, usado, ORIGEM);
    assert.equal(resultado.ok, false);
    assert.equal(resultado.ok === false && resultado.motivo, 'codigo_invalido');
    assert.equal(minhaSeguranca(c.db, c.ctxClienteA).ativo, true, 'o fator continua de pé');
  });

  test('o mesmo código de recuperação não desativa duas vezes sem reativar', () => {
    const c = cenario();
    const { codigos } = ativar(c.db, c.ctxClienteA);
    assert.ok(desativarMeuSegundoFator(c.db, c.ctxClienteA, codigos[0]!, ORIGEM).ok);

    const resultado = desativarMeuSegundoFator(c.db, c.ctxClienteA, codigos[1]!, ORIGEM);
    assert.equal(resultado.ok, false);
    assert.equal(resultado.ok === false && resultado.motivo, 'nao_ativo');
  });

  test('desativar sem código válido não derruba nada', () => {
    const c = cenario();
    ativar(c.db, c.ctxClienteA);

    for (const tentativa of ['', '000000', 'AAAAA-BBBBB', 'qualquer coisa']) {
      const resultado = desativarMeuSegundoFator(c.db, c.ctxClienteA, tentativa, ORIGEM);
      assert.equal(resultado.ok, false, `"${tentativa}" não deveria desativar`);
      assert.equal(resultado.ok === false && resultado.motivo, 'codigo_invalido');
    }
    assert.equal(minhaSeguranca(c.db, c.ctxClienteA).ativo, true);
    assert.equal(mfaExigidoNoLogin(c.db, 'usr_a'), true);
  });

  test('desativar sem fator ativo é recusado', () => {
    const c = cenario();
    const resultado = desativarMeuSegundoFator(c.db, c.ctxClienteA, '000000', ORIGEM);
    assert.equal(resultado.ok, false);
    assert.equal(resultado.ok === false && resultado.motivo, 'nao_ativo');
  });
});

// ---------------------------------------------------------------------------

describe('é sempre a própria conta', () => {
  test('nenhuma função aceita identificador de usuário', () => {
    // A garantia é de assinatura: o alvo é `ctx.userId`. Se alguém acrescentar
    // um parâmetro de usuário, este teste cai e a revisão pergunta por quê.
    assert.equal(minhaSeguranca.length, 2, 'minhaSeguranca(db, ctx)');
    assert.equal(iniciarMeuSegundoFator.length, 2, 'iniciarMeuSegundoFator(db, ctx)');
    assert.equal(confirmarMeuSegundoFator.length, 3, 'confirmar(db, ctx, codigo)');
    assert.equal(desativarMeuSegundoFator.length, 3, 'desativar(db, ctx, codigo)');
  });

  test('o fator de outro usuário da mesma empresa não é tocado', () => {
    const c = cenario();
    const outro = ctxComPapel(c.db, 'CLIENTE_ADMIN', 'org_a', { sufixo: 'dois' });

    const dele = ativar(c.db, outro);
    const dela = ativar(c.db, c.ctxClienteA);
    assert.notEqual(dele.segredo, dela.segredo, 'cada conta tem o seu próprio segredo');

    // O código de recuperação do outro administrador não serve na sessão de
    // Ana: a ação roda sobre a conta de quem está na sessão, e o código é
    // conferido contra os hashes **dessa** conta.
    const tentativa = desativarMeuSegundoFator(c.db, c.ctxClienteA, dele.codigos[0]!, ORIGEM);
    assert.equal(tentativa.ok, false, 'código de outra conta não serve nesta sessão');
    assert.equal(tentativa.ok === false && tentativa.motivo, 'codigo_invalido');

    // Ana desativa o fator dela, com um código dela. O do outro fica de pé.
    assert.ok(desativarMeuSegundoFator(c.db, c.ctxClienteA, dela.codigos[0]!, ORIGEM).ok);
    assert.equal(temMfaConfirmado(c.db, 'usr_a'), false);
    assert.equal(
      temMfaConfirmado(c.db, outro.userId),
      true,
      'o fator do outro administrador continua de pé',
    );
    // E o código que o outro não usou continua valendo na conta dele.
    assert.equal(minhaSeguranca(c.db, outro).codigosRestantes, QUANTIDADE_CODIGOS_RECUPERACAO);
  });

  test('isolamento entre empresas: o fator de Beta sobrevive ao que Alfa faz', () => {
    const c = cenario();
    const beta = ativar(c.db, c.ctxClienteB);
    const alfa = ativar(c.db, c.ctxClienteA);

    assert.notEqual(alfa.segredo, beta.segredo, 'cada conta tem o seu próprio segredo');

    // Alfa desativa o fator dela com um código de recuperação dela.
    assert.ok(desativarMeuSegundoFator(c.db, c.ctxClienteA, alfa.codigos[0]!, ORIGEM).ok);

    assert.equal(temMfaConfirmado(c.db, 'usr_a'), false);
    assert.equal(temMfaConfirmado(c.db, 'usr_b'), true, 'Beta não foi tocada');
    assert.equal(minhaSeguranca(c.db, c.ctxClienteB).ativo, true);
    assert.equal(minhaSeguranca(c.db, c.ctxClienteB).codigosRestantes, QUANTIDADE_CODIGOS_RECUPERACAO);

    // E um código de recuperação de Beta não serve na sessão de Alfa.
    const atravessou = desativarMeuSegundoFator(c.db, c.ctxClienteA, beta.codigos[1]!, ORIGEM);
    assert.equal(atravessou.ok, false);
    assert.equal(temMfaConfirmado(c.db, 'usr_b'), true);
  });
});

// ---------------------------------------------------------------------------

describe('guarda própria', () => {
  test('sessão da equipe Flex é recusada nas quatro funções', () => {
    const c = cenario();
    assert.throws(() => minhaSeguranca(c.db, c.ctxFlex), EscopoIncorretoError);
    assert.throws(() => iniciarMeuSegundoFator(c.db, c.ctxFlex), EscopoIncorretoError);
    assert.throws(() => confirmarMeuSegundoFator(c.db, c.ctxFlex, '000000'), EscopoIncorretoError);
    assert.throws(() => desativarMeuSegundoFator(c.db, c.ctxFlex, '000000'), EscopoIncorretoError);
  });

  test('papel de cliente que não administra o fator é recusado, e nada é lido', () => {
    const c = cenario();
    for (const papel of ['CLIENTE_FINANCEIRO', 'CLIENTE_TECNICO', 'CLIENTE_CONSULTA']) {
      const ctx = ctxComPapel(c.db, papel, 'org_a');

      const leitura = minhaSeguranca(c.db, ctx);
      assert.equal(leitura.podeAtivar, false, papel);
      assert.equal(leitura.pendente, null, `${papel}: nenhuma chave na resposta`);
      assert.equal(leitura.ativo, false, papel);

      // Ligar segue o papel.
      for (const acao of [
        () => iniciarMeuSegundoFator(c.db, ctx),
        () => confirmarMeuSegundoFator(c.db, ctx, '000000'),
      ]) {
        const resultado = acao();
        assert.equal(resultado.ok, false, papel);
        assert.equal(resultado.ok === false && resultado.motivo, 'sem_permissao', papel);
      }

      // Desligar segue o fator, e este perfil não tem nenhum: a recusa é
      // "não está ativo", não "sem permissão". A diferença importa — ver o
      // bloco "quem ativou e depois passou o bastão".
      const semFator = desativarMeuSegundoFator(c.db, ctx, '000000');
      assert.equal(semFator.ok, false, papel);
      assert.equal(semFator.ok === false && semFator.motivo, 'nao_ativo', papel);

      // E nada foi gravado: o papel recusado não deixa inscrição pendente.
      assert.equal(
        c.db.one<{ total: number }>('SELECT COUNT(*) AS total FROM mfa_secrets WHERE user_id = ?', [
          ctx.userId,
        ])?.total,
        0,
        `${papel}: nenhuma inscrição criada`,
      );
    }
  });

  test('a lista de papéis que administram o fator é só o administrador', () => {
    assert.deepEqual([...PAPEIS_QUE_GERENCIAM_O_PROPRIO_FATOR], ['CLIENTE_ADMIN']);
  });
});

// ---------------------------------------------------------------------------

describe('quem ativou e depois passou o bastão', () => {
  /**
   * O caso que a revisão independente da 4.14 achou.
   *
   * `definirPerfilDoMembro` deixa a pessoa trocar o **próprio** perfil — quem
   * administra a conta pode estar passando o bastão. Enquanto ver e desligar o
   * fator seguiam o papel, essa troca prendia a conta: o login continuava
   * pedindo o código (que olha o fator), a tela dizia que não havia fator
   * nenhum, a desativação respondia `sem_permissao`, e ninguém no sistema
   * desliga o fator de outra pessoa. Perdido o celular, a conta morria.
   */
  function rebaixado(c: Cenario): Contexto {
    const papel = c.db.one<{ id: string }>("SELECT id FROM roles WHERE chave = 'CLIENTE_CONSULTA'");
    assert.ok(papel);
    c.db.run('UPDATE memberships SET role_id = ? WHERE id = ?', [papel.id, 'mem_a']);
    return contextoDaSessao(
      c.db,
      criarSessao(c.db, { userId: 'usr_a', escopo: 'CLIENTE', organizationId: 'org_a' }).sessao,
    );
  }

  test('a tela conta a verdade: o fator existe e a entrada o pede', () => {
    const c = cenario();
    ativar(c.db, c.ctxClienteA);
    const ctx = rebaixado(c);

    const leitura = minhaSeguranca(c.db, ctx);
    assert.equal(mfaExigidoNoLogin(c.db, 'usr_a'), true, 'a entrada pede o código');
    assert.equal(leitura.ativo, true, 'e a tela diz que ele está ativo');
    assert.equal(leitura.podeAtivar, false, 'mas este perfil não ligaria o fator de novo');
    assert.equal(leitura.codigosRestantes, QUANTIDADE_CODIGOS_RECUPERACAO);
    assert.equal(leitura.pendente, null, 'e nenhuma chave é lida para quem não pode ativar');
  });

  test('e consegue desligar o fator com um código', () => {
    const c = cenario();
    const { codigos } = ativar(c.db, c.ctxClienteA);
    const ctx = rebaixado(c);

    // Sem código, nada cai — a guarda que vale continua sendo a prova.
    const semProva = desativarMeuSegundoFator(c.db, ctx, '000000', ORIGEM);
    assert.equal(semProva.ok, false);
    assert.equal(semProva.ok === false && semProva.motivo, 'codigo_invalido');
    assert.equal(temMfaConfirmado(c.db, 'usr_a'), true);

    assert.ok(desativarMeuSegundoFator(c.db, ctx, codigos[0]!, ORIGEM).ok);
    assert.equal(temMfaConfirmado(c.db, 'usr_a'), false);
    assert.equal(mfaExigidoNoLogin(c.db, 'usr_a'), false, 'a entrada volta a pedir só a senha');
  });

  test('mas não consegue ligar de novo: ligar segue o papel', () => {
    const c = cenario();
    const { codigos } = ativar(c.db, c.ctxClienteA);
    const ctx = rebaixado(c);
    assert.ok(desativarMeuSegundoFator(c.db, ctx, codigos[0]!, ORIGEM).ok);

    const resultado = iniciarMeuSegundoFator(c.db, ctx);
    assert.equal(resultado.ok, false);
    assert.equal(resultado.ok === false && resultado.motivo, 'sem_permissao');
  });

  test('e o menu da Central leva até a tela enquanto houver fator', () => {
    const c = cenario();
    ativar(c.db, c.ctxClienteA);
    const ctx = rebaixado(c);

    const identidade = identidadeDaCentral(c.db, ctx);
    assert.equal(identidade.temSegundoFator, true);
    assert.ok(
      navegacaoDaCentral(ctx, '/central', { temSegundoFator: identidade.temSegundoFator })
        .map((i) => i.href)
        .includes('/central/seguranca'),
      'sem o item, a única tela que desliga o fator só existe digitando a URL',
    );
  });

  test('e some do menu depois que o fator cai', () => {
    const c = cenario();
    const { codigos } = ativar(c.db, c.ctxClienteA);
    const ctx = rebaixado(c);
    assert.ok(desativarMeuSegundoFator(c.db, ctx, codigos[0]!, ORIGEM).ok);

    const identidade = identidadeDaCentral(c.db, ctx);
    assert.equal(identidade.temSegundoFator, false);
    assert.ok(
      !navegacaoDaCentral(ctx, '/central', { temSegundoFator: identidade.temSegundoFator })
        .map((i) => i.href)
        .includes('/central/seguranca'),
    );
  });
});

// ---------------------------------------------------------------------------

describe('trilha de auditoria', () => {
  test('a ativação é auditada com autor, data e origem, e sem o segredo', () => {
    const c = cenario();
    const { segredo, codigos } = ativar(c.db, c.ctxClienteA);

    const eventos = trilhaDe(c.db, 'usr_a');
    const inscricao = eventos.filter((e) => e.acao === 'mfa.inscrito');
    assert.equal(inscricao.length, 1, 'um evento de inscrição, nem zero nem dois');
    assert.equal(inscricao[0]!.ip, ORIGEM.ip, 'a origem da requisição entra na trilha');

    const linha = c.db.one<{
      ator_user_id: string;
      ocorrido_em: string;
      origem_area: string;
      sessao_id: string | null;
    }>(
      `SELECT ator_user_id, ocorrido_em, origem_area, sessao_id FROM audit_log
        WHERE acao = 'mfa.inscrito' AND entidade_id = 'usr_a'`,
    );
    assert.equal(linha?.ator_user_id, 'usr_a', 'o autor é quem ativou');
    assert.equal(linha?.origem_area, 'CENTRAL');
    assert.equal(linha?.sessao_id, ORIGEM.sessaoId, 'a sessão de origem entra na trilha');
    assert.ok(linha?.ocorrido_em, 'a data está gravada');

    // Nem o segredo nem os códigos de recuperação aparecem na trilha inteira.
    const tudo = JSON.stringify(c.db.query('SELECT * FROM audit_log'));
    assert.ok(!tudo.includes(segredo), 'o segredo não vai para a trilha');
    for (const codigo of codigos) {
      assert.ok(!tudo.includes(codigo), 'código de recuperação não vai para a trilha');
    }
  });

  test('a desativação é auditada, com a origem e o motivo', () => {
    const c = cenario();
    const { codigos } = ativar(c.db, c.ctxClienteA);
    assert.ok(desativarMeuSegundoFator(c.db, c.ctxClienteA, codigos[0]!, ORIGEM).ok);

    const evento = c.db.one<{ detalhe: string | null; ip: string | null }>(
      `SELECT detalhe, origem_ip AS ip FROM audit_log
        WHERE acao = 'mfa.desativado' AND entidade_id = 'usr_a'`,
    );
    assert.ok(evento, 'a desativação deveria ter o seu próprio evento');
    assert.equal(evento.ip, ORIGEM.ip);
    assert.match(String(evento.detalhe), /desativado_na_central/);
  });

  test('trilha que falha desfaz a ativação: nada de fator ativo sem registro', () => {
    const c = cenario();
    assert.ok(iniciarMeuSegundoFator(c.db, c.ctxClienteA).ok);
    const pendente = minhaSeguranca(c.db, c.ctxClienteA).pendente;
    assert.ok(pendente);

    const quebrado = bancoComTrilhaQuebrada(c.db);
    assert.throws(
      () => confirmarMeuSegundoFator(quebrado, c.ctxClienteA, codigoAtual(pendente.chave)),
      TrilhaQuebradaError,
    );

    assert.equal(
      estadoMfa(c.db, 'usr_a').confirmado,
      false,
      'sem trilha, a ativação não fica de pé',
    );
    assert.equal(
      c.db.one<{ total: number }>(
        'SELECT COUNT(*) AS total FROM mfa_recovery_codes WHERE user_id = ?',
        ['usr_a'],
      )?.total,
      0,
      'nem os códigos de recuperação sobram',
    );
  });

  test('trilha que falha impede a desativação: nada de fator derrubado sem registro', () => {
    const c = cenario();
    const { codigos } = ativar(c.db, c.ctxClienteA);

    const quebrado = bancoComTrilhaQuebrada(c.db);
    assert.throws(
      () => desativarMeuSegundoFator(quebrado, c.ctxClienteA, codigos[0]!, ORIGEM),
      TrilhaQuebradaError,
    );

    assert.equal(temMfaConfirmado(c.db, 'usr_a'), true, 'sem trilha, o fator não cai');
    assert.equal(
      minhaSeguranca(c.db, c.ctxClienteA).codigosRestantes,
      QUANTIDADE_CODIGOS_RECUPERACAO,
      'e o código de recuperação não foi gasto numa desativação que não aconteceu',
    );
  });
});

// ---------------------------------------------------------------------------

describe('efeito no login', () => {
  test('ativado, a entrada passa a exigir o segundo fator', () => {
    const c = cenario();
    assert.equal(mfaExigidoNoLogin(c.db, 'usr_a'), false, 'antes de ativar, só a senha');

    ativar(c.db, c.ctxClienteA);

    assert.equal(
      mfaExigidoNoLogin(c.db, 'usr_a'),
      true,
      'o MFA opcional só protege se o login passar a exigi-lo',
    );
    assert.equal(mfaExigidoNoLogin(c.db, 'usr_b'), false, 'e só para quem ativou');
  });

  test('o papel da Flex continua exigindo o fator mesmo sem inscrição', () => {
    const c = cenario();
    assert.equal(mfaExigidoNoLogin(c.db, 'usr_f'), true);
    assert.equal(temMfaConfirmado(c.db, 'usr_f'), false);
  });
});

// ---------------------------------------------------------------------------

describe('nada de credencial em texto', () => {
  test('o segredo fica cifrado e os códigos em hash', () => {
    const c = cenario();
    const { segredo, codigos } = ativar(c.db, c.ctxClienteA);

    const guardado = c.db.one<{ segredo_cifrado: string }>(
      'SELECT segredo_cifrado FROM mfa_secrets WHERE user_id = ?',
      ['usr_a'],
    );
    assert.ok(guardado);
    assert.ok(!guardado.segredo_cifrado.includes(segredo), 'o segredo não fica em texto puro');
    assert.match(guardado.segredo_cifrado, /^v1\$/, 'formato cifrado versionado');

    const hashes = c.db.query<{ codigo_hash: string }>(
      'SELECT codigo_hash FROM mfa_recovery_codes WHERE user_id = ?',
      ['usr_a'],
    );
    const todos = JSON.stringify(hashes);
    for (const codigo of codigos) {
      assert.ok(!todos.includes(codigo), 'código de recuperação não fica em texto puro');
    }
  });

  test('a resposta da tela não carrega chave de fator já ativo', () => {
    const c = cenario();
    const { segredo } = ativar(c.db, c.ctxClienteA);

    const serializada = JSON.stringify(minhaSeguranca(c.db, c.ctxClienteA));
    assert.ok(!serializada.includes(segredo), 'a chave ativa não volta para a tela');
  });
});

// ---------------------------------------------------------------------------

describe('QR', () => {
  test('o desenho tem caminho e lado, e muda com o conteúdo', () => {
    const a = qrDeTexto('otpauth://totp/FlexAuction:a@b.test?secret=JBSWY3DPEHPK3PXP');
    const b = qrDeTexto('otpauth://totp/FlexAuction:c@d.test?secret=KBSWY3DPEHPK3PXQ');

    assert.ok(a.lado > 0);
    assert.match(a.caminho, /^M/, 'caminho SVG começa com um movimento');
    assert.notEqual(a.caminho, b.caminho, 'conteúdo diferente, desenho diferente');
    assert.equal(qrDeTexto('igual').caminho, qrDeTexto('igual').caminho, 'e é determinístico');
  });
});
