/**
 * Caixa de notificações: criação, leitura e marcação (seção 6.10; tarefa 7.7).
 *
 * O que estes testes protegem, em ordem de gravidade:
 *
 *  1. **isolamento entre empresas e entre pessoas.** A caixa é da pessoa, e o
 *     recorte é duplo (destinatário e empresa). Conferido na função de leitura,
 *     não na tela: é a leitura que filtra, e um teste de tela passaria mesmo com
 *     a linha chegando ao navegador;
 *  2. **aviso interno da Flex não entra no recorte de cliente**, e vice-versa;
 *  3. **marcar como lida não alcança a notificação de outra pessoa**, nem com o
 *     id correto na mão;
 *  4. idempotência da criação e da marcação;
 *  5. a área do tipo decide se a empresa é obrigatória ou proibida.
 */
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';

import {
  contarNaoLidas,
  eCaminhoInterno,
  filtroDasNotificacoes,
  marcarComoLida,
  marcarTodasComoLidas,
  minhasNotificacoes,
  notificar,
  NotificacaoInvalidaError,
  recorteDaCaixa,
  SemCaixaDeEntradaError,
} from '../../lib/notificacoes/notificacoes.ts';
import { cenarioDuasEmpresas, T0, type Cenario } from '../ajuda/cenario.ts';

const FILTRO = filtroDasNotificacoes({});

function avisoDoCliente(
  c: Cenario,
  org: string,
  userId: string,
  titulo = 'Fatura 2026-11 vencida',
) {
  return notificar(
    c.db,
    {
      tipo: 'fatura.vencida',
      organizationId: org,
      destinatarioUserId: userId,
      titulo,
      corpo: 'A fatura de novembro venceu ontem e segue em aberto.',
      entidade: 'fatura',
      entidadeId: 'inv_1',
      caminho: '/central/cobranca',
    },
    T0,
  );
}

function avisoInterno(c: Cenario, userId: string, titulo = 'Cadastro novo na fila') {
  return notificar(
    c.db,
    {
      tipo: 'lead.novo',
      destinatarioUserId: userId,
      titulo,
      corpo: 'Um cadastro foi enviado pela landing page.',
      caminho: '/admin/interessados',
    },
    T0,
  );
}

describe('criação de notificação', () => {
  it('cria o aviso do cliente com a empresa e devolve o id', () => {
    const c = cenarioDuasEmpresas();
    const { id, repetida } = avisoDoCliente(c, c.orgA, 'usr_a');

    assert.equal(repetida, false);
    const linha = c.db.one<{ area: string; organization_id: string | null; lida_em: string | null }>(
      'SELECT area, organization_id, lida_em FROM notificacoes WHERE id = ?',
      [id],
    );
    assert.equal(linha?.area, 'CENTRAL');
    assert.equal(linha?.organization_id, c.orgA);
    assert.equal(linha?.lida_em, null, 'nasce não lida');
  });

  it('recusa aviso da Central sem empresa', () => {
    const c = cenarioDuasEmpresas();
    assert.throws(
      () =>
        notificar(c.db, {
          tipo: 'fatura.vencida',
          destinatarioUserId: 'usr_a',
          titulo: 'Fatura vencida',
          corpo: 'x',
        }),
      (erro: unknown) =>
        erro instanceof NotificacaoInvalidaError && erro.campo === 'organizationId',
    );
  });

  it('recusa aviso interno do Painel com empresa', () => {
    const c = cenarioDuasEmpresas();
    assert.throws(
      () =>
        notificar(c.db, {
          tipo: 'lead.novo',
          organizationId: c.orgA,
          destinatarioUserId: 'usr_f',
          titulo: 'Cadastro novo',
          corpo: 'x',
        }),
      (erro: unknown) =>
        erro instanceof NotificacaoInvalidaError && erro.campo === 'organizationId',
    );
  });

  it('recusa caminho que leva para fora da plataforma, em todas as formas', () => {
    const c = cenarioDuasEmpresas();
    // `//host` é o caso que escapava: começa com barra e mesmo assim é URL
    // absoluta, que o navegador resolve para outro domínio.
    const perigosos = [
      'https://exemplo.invalido/phishing',
      '//exemplo.invalido/phishing',
      '/\\exemplo.invalido',
      '/admin/../../fora',
      '/%2f%2fexemplo.invalido',
      'admin/interessados',
    ];
    for (const caminho of perigosos) {
      assert.throws(
        () =>
          notificar(c.db, {
            tipo: 'lead.novo',
            destinatarioUserId: 'usr_f',
            titulo: 'Cadastro novo',
            corpo: 'x',
            caminho,
          }),
        (erro: unknown) => erro instanceof NotificacaoInvalidaError && erro.campo === 'caminho',
        `deveria recusar "${caminho}"`,
      );
    }
    assert.equal(eCaminhoInterno('/admin/interessados'), true, 'rota interna continua passando');
  });

  it('recusa título com quebra de linha, que o e-mail não aceita como assunto', () => {
    const c = cenarioDuasEmpresas();
    assert.throws(
      () =>
        notificar(c.db, {
          tipo: 'lead.novo',
          destinatarioUserId: 'usr_f',
          titulo: 'Cadastro novo\nBcc: alguem@fora.test',
          corpo: 'x',
        }),
      (erro: unknown) => erro instanceof NotificacaoInvalidaError && erro.campo === 'titulo',
    );
  });

  it('recusa destinatário sem vínculo ativo com a empresa do aviso', () => {
    const c = cenarioDuasEmpresas();
    assert.throws(
      () =>
        notificar(c.db, {
          tipo: 'fatura.vencida',
          organizationId: c.orgB,
          // A Ana é da Alfa: avisá-la "pela Beta" criaria um aviso que nenhum
          // recorte alcança — inexistente na prática, e sem ninguém saber.
          destinatarioUserId: 'usr_a',
          titulo: 'Fatura vencida',
          corpo: 'x',
        }),
      (erro: unknown) =>
        erro instanceof NotificacaoInvalidaError && erro.campo === 'destinatarioUserId',
    );
  });

  it('a mesma chave de negócio em duas empresas gera dois avisos', () => {
    const c = cenarioDuasEmpresas();
    // A rodada das automações monta a chave a partir do negócio
    // ("fatura.vencida:2026-11"). Sem empresa e destinatário dentro dela, a
    // segunda empresa ficaria **sem aviso** e receberia de volta o id da
    // primeira — que é o id que iria para o despacho.
    const chaveIdempotencia = 'fatura.vencida:2026-11';
    const daAlfa = notificar(c.db, {
      tipo: 'fatura.vencida',
      organizationId: c.orgA,
      destinatarioUserId: 'usr_a',
      titulo: 'Fatura da Alfa',
      corpo: 'x',
      chaveIdempotencia,
    });
    const daBeta = notificar(c.db, {
      tipo: 'fatura.vencida',
      organizationId: c.orgB,
      destinatarioUserId: 'usr_b',
      titulo: 'Fatura da Beta',
      corpo: 'x',
      chaveIdempotencia,
    });

    assert.equal(daBeta.repetida, false);
    assert.notEqual(daBeta.id, daAlfa.id);
    assert.equal(minhasNotificacoes(c.db, c.ctxClienteA, FILTRO).itens[0]?.titulo, 'Fatura da Alfa');
    assert.equal(minhasNotificacoes(c.db, c.ctxClienteB, FILTRO).itens[0]?.titulo, 'Fatura da Beta');
  });

  it('a chave de idempotência devolve o mesmo aviso em vez de criar outro', () => {
    const c = cenarioDuasEmpresas();
    const primeira = notificar(c.db, {
      tipo: 'fatura.vencida',
      organizationId: c.orgA,
      destinatarioUserId: 'usr_a',
      titulo: 'Fatura vencida',
      corpo: 'A fatura venceu.',
      chaveIdempotencia: 'fatura.vencida:inv_1:2026-11-26',
    });
    const segunda = notificar(c.db, {
      tipo: 'fatura.vencida',
      organizationId: c.orgA,
      destinatarioUserId: 'usr_a',
      titulo: 'Fatura vencida (de novo)',
      corpo: 'A fatura venceu.',
      chaveIdempotencia: 'fatura.vencida:inv_1:2026-11-26',
    });

    assert.equal(segunda.repetida, true);
    assert.equal(segunda.id, primeira.id);
    assert.equal(
      c.db.query('SELECT id FROM notificacoes').length,
      1,
      'duas chamadas, um aviso',
    );
  });
});

describe('a caixa é da pessoa, dentro da empresa dela', () => {
  it('o cliente de uma empresa não vê o aviso de outra', () => {
    const c = cenarioDuasEmpresas();
    avisoDoCliente(c, c.orgA, 'usr_a', 'Aviso da Alfa');
    avisoDoCliente(c, c.orgB, 'usr_b', 'Aviso da Beta');

    const daAlfa = minhasNotificacoes(c.db, c.ctxClienteA, FILTRO);
    assert.equal(daAlfa.itens.length, 1);
    assert.equal(daAlfa.itens[0]?.titulo, 'Aviso da Alfa');

    const daBeta = minhasNotificacoes(c.db, c.ctxClienteB, FILTRO);
    assert.equal(daBeta.itens.length, 1);
    assert.equal(daBeta.itens[0]?.titulo, 'Aviso da Beta');
  });

  it('o aviso de um colega da mesma empresa não aparece na minha caixa', () => {
    const c = cenarioDuasEmpresas();
    const agora = T0.toISOString();
    c.db.run(
      `INSERT INTO users (id, escopo, nome, email, senha_hash, criado_em, atualizado_em)
       VALUES ('usr_a2', 'CLIENTE', 'Colega (Alfa)', 'colega@alfa.test', 'h', ?, ?)`,
      [agora, agora],
    );
    c.db.run(
      `INSERT INTO memberships (id, user_id, organization_id, role_id, criado_em, atualizado_em)
       SELECT 'mem_a2', 'usr_a2', ?, id, ?, ? FROM roles WHERE chave = 'CLIENTE_FINANCEIRO'`,
      [c.orgA, agora, agora],
    );
    avisoDoCliente(c, c.orgA, 'usr_a2', 'Aviso do colega');

    const minha = minhasNotificacoes(c.db, c.ctxClienteA, FILTRO);
    assert.equal(minha.itens.length, 0, 'mesma empresa, outra pessoa: não é minha caixa');
    assert.equal(contarNaoLidas(c.db, c.ctxClienteA), 0);
  });

  it('o aviso interno da Flex não entra na caixa de nenhum cliente', () => {
    const c = cenarioDuasEmpresas();
    avisoInterno(c, 'usr_f');

    assert.equal(minhasNotificacoes(c.db, c.ctxClienteA, FILTRO).itens.length, 0);
    assert.equal(minhasNotificacoes(c.db, c.ctxFlex, FILTRO).itens.length, 1);
  });

  it('o aviso de cliente não entra na caixa da Flex, nem gravado à força', () => {
    const c = cenarioDuasEmpresas();
    // `notificar` recusa a combinação (área PAINEL com empresa), então a linha
    // entra por SQL direto: a pergunta é o que a **leitura** faz com um dado
    // assim, e um teste que olhasse só o texto do `WHERE` continuaria verde se
    // a consulta deixasse de usá-lo.
    c.db.run(
      `INSERT INTO notificacoes (id, organization_id, destinatario_user_id, tipo, area,
                                 titulo, corpo, criada_em)
       VALUES ('ntf_forcada', NULL, 'usr_f', 'lead.novo', 'PAINEL',
               'Aviso interno', 'x', ?)`,
      [T0.toISOString()],
    );
    avisoDoCliente(c, c.orgA, 'usr_a', 'Aviso da Alfa');

    const daFlex = minhasNotificacoes(c.db, c.ctxFlex, FILTRO);
    assert.deepEqual(
      daFlex.itens.map((i) => i.titulo),
      ['Aviso interno'],
      'a caixa da Flex traz só o que não tem empresa',
    );
  });

  it('o recorte do cliente carrega a empresa da sessão, não a da requisição', () => {
    const c = cenarioDuasEmpresas();
    const recorte = recorteDaCaixa(c.ctxClienteA);
    assert.match(recorte.sql, /destinatario_user_id = \?/);
    assert.match(recorte.sql, /organization_id = \?/);
    assert.deepEqual(recorte.parametros, ['usr_a', 'CENTRAL', c.orgA]);
  });

  it('sessão sem vínculo ativo não tem caixa', () => {
    const c = cenarioDuasEmpresas();
    assert.throws(
      () => minhasNotificacoes(c.db, c.ctxSemVinculo, FILTRO),
      SemCaixaDeEntradaError,
    );
    assert.throws(() => contarNaoLidas(c.db, c.ctxSemVinculo), SemCaixaDeEntradaError);
  });
});

describe('marcação de lida', () => {
  it('marca a minha, com instante, e a contagem do sino cai', () => {
    const c = cenarioDuasEmpresas();
    const { id } = avisoDoCliente(c, c.orgA, 'usr_a');
    assert.equal(contarNaoLidas(c.db, c.ctxClienteA), 1);

    assert.equal(marcarComoLida(c.db, c.ctxClienteA, id, T0), true);
    assert.equal(contarNaoLidas(c.db, c.ctxClienteA), 0);
    assert.equal(
      c.db.one<{ lida_em: string | null }>('SELECT lida_em FROM notificacoes WHERE id = ?', [id])
        ?.lida_em,
      T0.toISOString(),
    );
  });

  it('marcar duas vezes mantém o primeiro instante', () => {
    const c = cenarioDuasEmpresas();
    const { id } = avisoDoCliente(c, c.orgA, 'usr_a');
    const depois = new Date(T0.getTime() + 60_000);

    marcarComoLida(c.db, c.ctxClienteA, id, T0);
    assert.equal(marcarComoLida(c.db, c.ctxClienteA, id, depois), true);
    assert.equal(
      c.db.one<{ lida_em: string }>('SELECT lida_em FROM notificacoes WHERE id = ?', [id])
        ?.lida_em,
      T0.toISOString(),
      'a pessoa leu na primeira vez, não na segunda',
    );
  });

  it('o id de outra empresa não é marcado, mesmo correto na mão', () => {
    const c = cenarioDuasEmpresas();
    const daBeta = avisoDoCliente(c, c.orgB, 'usr_b');

    assert.equal(marcarComoLida(c.db, c.ctxClienteA, daBeta.id, T0), false);
    assert.equal(
      c.db.one<{ lida_em: string | null }>('SELECT lida_em FROM notificacoes WHERE id = ?', [
        daBeta.id,
      ])?.lida_em,
      null,
      'a notificação da Beta continua não lida',
    );
  });

  it('marcar todas alcança só a minha caixa', () => {
    const c = cenarioDuasEmpresas();
    avisoDoCliente(c, c.orgA, 'usr_a', 'Um');
    avisoDoCliente(c, c.orgA, 'usr_a', 'Dois');
    avisoDoCliente(c, c.orgB, 'usr_b', 'Da Beta');

    assert.equal(marcarTodasComoLidas(c.db, c.ctxClienteA, T0), 2);
    assert.equal(contarNaoLidas(c.db, c.ctxClienteB), 1, 'a caixa da Beta não foi tocada');
  });
});

describe('lista e filtro', () => {
  it('o filtro de não lidas esconde as lidas, e o total acompanha', () => {
    const c = cenarioDuasEmpresas();
    const primeira = avisoDoCliente(c, c.orgA, 'usr_a', 'Um');
    avisoDoCliente(c, c.orgA, 'usr_a', 'Dois');
    marcarComoLida(c.db, c.ctxClienteA, primeira.id, T0);

    const naoLidas = minhasNotificacoes(
      c.db,
      c.ctxClienteA,
      filtroDasNotificacoes({ situacao: 'nao_lidas' }),
    );
    assert.equal(naoLidas.itens.length, 1);
    assert.equal(naoLidas.itens[0]?.titulo, 'Dois');
    assert.equal(naoLidas.naoLidas, 1);
  });

  it('página além do fim volta para a última, e não para lista vazia (D-B66)', () => {
    const c = cenarioDuasEmpresas();
    avisoDoCliente(c, c.orgA, 'usr_a', 'Único');

    const pagina = minhasNotificacoes(
      c.db,
      c.ctxClienteA,
      filtroDasNotificacoes({ pagina: '9' }),
    );
    assert.equal(pagina.pagina, 1);
    assert.equal(pagina.itens.length, 1);
  });

  it('tipo fora do catálogo na URL é ignorado, não vira recorte vazio', () => {
    const c = cenarioDuasEmpresas();
    avisoDoCliente(c, c.orgA, 'usr_a');
    const pagina = minhasNotificacoes(
      c.db,
      c.ctxClienteA,
      filtroDasNotificacoes({ tipo: 'fatura.vencdia' }),
    );
    assert.equal(pagina.itens.length, 1);
  });
});
