/**
 * Resumo da conta na Central (tarefa 4.2, seção 5.1).
 *
 * O que este arquivo afirma:
 *
 *  1. **a situação da conta é a da empresa da sessão**, com o rótulo escrito
 *     para ela, e o motivo da suspensão aparece — é o único lugar onde a
 *     empresa lê esse motivo, porque `audit_log` é leitura de Painel;
 *  2. **motivo antigo não vale como explicação de agora**: quando a conta volta
 *     a ATIVO, o motivo da suspensão sai da tela;
 *  3. **isolamento**: pendência, contrato e motivo de Beta não entram no resumo
 *     de Alfa, e a sessão da equipe Flex é recusada por escopo;
 *  4. **cada bloco confere a própria permissão** (D-250): o que o perfil não
 *     pode ler não aparece — nem como dado, nem como a frase de "ainda não
 *     disponível", que já diria que existe cobrança a ver;
 *  5. **ação com caminho só quando o caminho existe**: o pedido de
 *     complementação leva ao cadastro; o contrato aguardando aceite ainda não
 *     tem tela na Central e sai sem link.
 */
import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { cenarioDuasEmpresas, ctxComPapel, T0, type Cenario } from '../ajuda/cenario.ts';
import { resumoDaCentral } from '../../lib/central/resumo.ts';
import { mudarStatusCliente, promoverLeadACliente } from '../../lib/clientes/gestao-cliente.ts';
import { converterPropostaEmContrato } from '../../lib/contratos/conversao.ts';
import { enviarContrato } from '../../lib/contratos/formalizacao.ts';
import { criarArmazenamentoLocal } from '../../lib/integracoes/armazenamento/index.ts';
import { enviarProposta, registrarDecisaoDaProposta } from '../../lib/propostas/ciclo.ts';
import { adicionarItem, criarProposta, definirCondicoes } from '../../lib/propostas/montagem.ts';
import { EscopoIncorretoError } from '../../lib/auth/rbac.ts';
import { definirEscritor } from '../../lib/log.ts';

definirEscritor(() => {});

const AGORA = T0.toISOString();
const IMPLANTACAO = new Date('2026-11-26T10:00:00.000Z');
const ATIVACAO = new Date('2026-11-26T12:00:00.000Z');
const SUSPENSAO = new Date('2026-11-27T09:00:00.000Z');
const RETOMADA = new Date('2026-11-28T09:00:00.000Z');

const raiz = mkdtempSync(join(tmpdir(), 'flex-resumo-central-'));
const armazenamento = criarArmazenamentoLocal({ raiz });

const CTX_PAINEL = {
  ator: { tipo: 'USUARIO' as const, userId: 'usr_f', nome: 'Caio (Flex)', email: 'caio@flex.test' },
  origem: { area: 'PAINEL' as const, ip: '203.0.113.7', userAgent: 'teste' },
  agora: IMPLANTACAO,
  armazenamento,
};

const em = (quando: Date) => ({ ...CTX_PAINEL, agora: quando });

/** Cadastro da empresa, no estado em que o backoffice já o analisa. */
function comLead(c: Cenario, organizacao = 'org_a', leadId = 'led_a', status = 'EM_ANALISE'): string {
  c.db.run(
    `INSERT INTO leads (id, organization_id, protocolo, status, status_em, enviado_em,
                        razao_social, cnpj, criado_em, atualizado_em)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    [
      leadId,
      organizacao,
      `FX-2026-${leadId.toUpperCase()}`,
      status,
      AGORA,
      AGORA,
      organizacao === 'org_a' ? 'Alfa Leilões Ltda' : 'Beta Leilões Ltda',
      organizacao === 'org_a' ? '11111111000191' : '22222222000192',
      AGORA,
      AGORA,
    ],
  );
  return leadId;
}

/** Pedido de complementação vivo, do jeito que o Painel o deixa. */
function comPedidoAberto(c: Cenario, leadId: string, organizacao = 'org_a', id = 'pen_1'): void {
  c.db.run(
    `INSERT INTO lead_pendencias (id, organization_id, lead_id, tipo, referencia, descricao,
                                  status, criado_em, atualizado_em)
     VALUES (?, ?, ?, 'DOCUMENTO', 'contrato_social', 'Envie o contrato social consolidado.',
             'ABERTA', ?, ?)`,
    [id, organizacao, leadId, AGORA, AGORA],
  );
}

/**
 * Leva a empresa de PROSPECT a ATIVO pelas transições válidas da seção 7.
 *
 * Sair de PROSPECT exige ficha de cliente promovida — é o que `mudarStatusCliente`
 * cobra com `cliente_nao_promovido` —, então a empresa nasce aqui com um
 * cadastro ganho e passa pela promoção real.
 */
function ativar(c: Cenario, organizacao = 'org_a'): void {
  const leadId = organizacao === 'org_a' ? 'led_ganho_a' : 'led_ganho_b';
  comLead(c, organizacao, leadId, 'GANHO');
  const promocao = promoverLeadACliente(
    c.db,
    c.ctxFlex,
    { leadId, organizacao },
    em(IMPLANTACAO),
  );
  assert.equal(promocao.ok, true, `promoção: ${JSON.stringify(promocao)}`);

  for (const [para, quando] of [
    ['EM_IMPLANTACAO', IMPLANTACAO],
    ['ATIVO', ATIVACAO],
  ] as const) {
    const r = mudarStatusCliente(c.db, c.ctxFlex, { organizacao, para }, em(quando));
    assert.equal(r.ok, true, `transição para ${para}: ${JSON.stringify(r)}`);
  }
}

/**
 * Contrato aguardando aceite, pelo caminho real: proposta montada, enviada,
 * aceita, convertida e apresentada. Atalho por `UPDATE contratos SET status`
 * não existe — o gatilho da migração 014 exige a versão congelada e enviada.
 */
async function comContratoAguardandoAceite(c: Cenario, organizacao = 'org_a', leadId = 'led_a') {
  const criada = criarProposta(
    c.db,
    c.ctxFlex,
    { organizacao, titulo: 'Plataforma de leilões', leadId },
    CTX_PAINEL,
  );
  assert.equal(criada.ok, true, JSON.stringify(criada));
  if (!criada.ok) throw new Error('inalcançável');
  const propostaId = criada.propostaId;

  const condicoes = definirCondicoes(
    c.db,
    c.ctxFlex,
    {
      organizacao,
      propostaId,
      prazoMeses: 24,
      fidelidadeMeses: 12,
      periodicidade: 'MENSAL',
      diaVencimento: 10,
      condicoesPagamento: 'Boleto, com 5 dias úteis de carência.',
      indiceReajuste: 'IPCA',
      reajustePeriodicidadeMeses: 12,
      escopo: 'Plataforma de leilões judiciais, com dois ambientes.',
      observacoes: null,
      validaAte: '2026-12-31',
    },
    CTX_PAINEL,
  );
  assert.equal(condicoes.ok, true, JSON.stringify(condicoes));

  const item = adicionarItem(
    c.db,
    c.ctxFlex,
    {
      organizacao,
      propostaId,
      categoria: 'MENSALIDADE',
      recorrencia: 'MENSAL',
      descricao: 'Mensalidade da plataforma',
      valorUnitarioCentavos: 250_000,
    },
    CTX_PAINEL,
  );
  assert.equal(item.ok, true, JSON.stringify(item));

  const envioProposta = await enviarProposta(
    c.db,
    c.ctxFlex,
    { organizacao, propostaId },
    em(new Date('2026-11-26T14:00:00.000Z')),
  );
  assert.equal(envioProposta.ok, true, JSON.stringify(envioProposta));

  const decisao = registrarDecisaoDaProposta(
    c.db,
    c.ctxFlex,
    { organizacao, propostaId, decisao: 'ACEITA' },
    em(new Date('2026-11-26T15:00:00.000Z')),
  );
  assert.equal(decisao.ok, true, JSON.stringify(decisao));

  const conversao = converterPropostaEmContrato(
    c.db,
    c.ctxFlex,
    { organizacao, propostaId },
    em(new Date('2026-11-26T16:00:00.000Z')),
  );
  assert.equal(conversao.ok, true, JSON.stringify(conversao));
  if (!conversao.ok) throw new Error('inalcançável');

  const envio = await enviarContrato(
    c.db,
    c.ctxFlex,
    { organizacao, contratoId: conversao.contratoId },
    em(new Date('2026-11-26T17:00:00.000Z')),
  );
  assert.equal(envio.ok, true, JSON.stringify(envio));

  return { codigo: conversao.codigo };
}

describe('situação da conta', () => {
  test('a empresa recém-cadastrada lê o rótulo escrito para ela, não o interno', () => {
    const c = cenarioDuasEmpresas();

    const { conta } = resumoDaCentral(c.db, c.ctxClienteA);

    assert.equal(conta.status, 'PROSPECT');
    assert.equal(conta.rotulo, 'Cadastro em avaliação');
    assert.notEqual(conta.rotulo, 'Prospect');
    assert.match(conta.descricao, /não há contrato ativo/i);
    // Sem transição nenhuma, "desde" é a criação da conta, não uma data vazia.
    assert.ok(conta.desde.length > 0);
    assert.equal(conta.motivo, null);
    c.db.close();
  });

  test('a suspensão chega à Central com o motivo que a Flex escreveu', () => {
    const c = cenarioDuasEmpresas();
    ativar(c);
    const r = mudarStatusCliente(
      c.db,
      c.ctxFlex,
      {
        organizacao: 'org_a',
        para: 'SUSPENSO',
        motivo: 'Fatura de outubro em aberto há mais de 30 dias.',
        notaInterna: 'Cliente avisado por telefone pela equipe financeira.',
      },
      em(SUSPENSAO),
    );
    assert.equal(r.ok, true, JSON.stringify(r));

    const { conta } = resumoDaCentral(c.db, c.ctxClienteA);

    assert.equal(conta.status, 'SUSPENSO');
    assert.equal(conta.motivo, 'Fatura de outubro em aberto há mais de 30 dias.');
    // A nota interna é da equipe e não sai para a empresa.
    assert.doesNotMatch(JSON.stringify(conta), /telefone/i);
    c.db.close();
  });

  test('conta retomada não mostra o motivo da suspensão antiga', () => {
    const c = cenarioDuasEmpresas();
    ativar(c);
    mudarStatusCliente(
      c.db,
      c.ctxFlex,
      { organizacao: 'org_a', para: 'SUSPENSO', motivo: 'Fatura em aberto.' },
      em(SUSPENSAO),
    );
    const volta = mudarStatusCliente(
      c.db,
      c.ctxFlex,
      { organizacao: 'org_a', para: 'ATIVO' },
      em(RETOMADA),
    );
    assert.equal(volta.ok, true, JSON.stringify(volta));

    const { conta } = resumoDaCentral(c.db, c.ctxClienteA);

    assert.equal(conta.status, 'ATIVO');
    assert.equal(conta.motivo, null);
    c.db.close();
  });

  test('transição que não explica o estado de agora não empresta o motivo dela', () => {
    const c = cenarioDuasEmpresas();
    ativar(c);
    // Histórico e estado divergindo: a linha de transição existe e a coluna de
    // `organizations` não acompanhou. O gatilho da migração 011 cobre o
    // caminho inverso (UPDATE sem histórico), e não este. Sem a conferência de
    // `para === status`, a conta ATIVA exibiria "suspensa porque..." — texto
    // que a empresa leria como corte de serviço.
    c.db.run(
      `INSERT INTO organization_status_transicoes
         (id, organization_id, de, para, motivo, origem_area, ocorrido_em, criado_em)
       VALUES ('trs_solta', 'org_a', 'ATIVO', 'SUSPENSO', 'Motivo que não vale mais.',
               'PAINEL', ?, ?)`,
      [RETOMADA.toISOString(), RETOMADA.toISOString()],
    );

    const { conta } = resumoDaCentral(c.db, c.ctxClienteA);

    assert.equal(conta.status, 'ATIVO');
    assert.equal(conta.motivo, null);
    c.db.close();
  });

  test('o motivo de uma empresa não aparece na conta da outra', () => {
    const c = cenarioDuasEmpresas();
    // As **duas** suspensas, em instantes diferentes: com só uma suspensa, a
    // conferência de `para === status` já zeraria o motivo na outra conta e o
    // teste passaria mesmo sem filtro de empresa na consulta do histórico.
    for (const organizacao of ['org_a', 'org_b']) {
      ativar(c, organizacao);
      const r = mudarStatusCliente(
        c.db,
        c.ctxFlex,
        {
          organizacao,
          para: 'SUSPENSO',
          motivo: organizacao === 'org_a' ? 'Pendência da Alfa.' : 'Pendência da Beta.',
        },
        em(new Date(SUSPENSAO.getTime() + (organizacao === 'org_a' ? 0 : 3_600_000))),
      );
      assert.equal(r.ok, true, JSON.stringify(r));
    }

    const alfa = resumoDaCentral(c.db, c.ctxClienteA);
    const beta = resumoDaCentral(c.db, c.ctxClienteB);

    assert.equal(alfa.conta.motivo, 'Pendência da Alfa.');
    assert.equal(beta.conta.motivo, 'Pendência da Beta.');
    c.db.close();
  });

  test('sessão da equipe Flex é recusada por escopo', () => {
    const c = cenarioDuasEmpresas();

    assert.throws(() => resumoDaCentral(c.db, c.ctxFlex), EscopoIncorretoError);
    c.db.close();
  });
});

describe('cadastro e o que exige ação', () => {
  test('sem cadastro não há bloco de cadastro nem ação inventada', () => {
    const c = cenarioDuasEmpresas();

    const resumo = resumoDaCentral(c.db, c.ctxClienteA);

    assert.equal(resumo.cadastro, null);
    assert.deepEqual(resumo.acoes, []);
    c.db.close();
  });

  test('o cadastro traz a situação da análise e o protocolo', () => {
    const c = cenarioDuasEmpresas();
    comLead(c);

    const resumo = resumoDaCentral(c.db, c.ctxClienteA);

    assert.equal(resumo.cadastro?.titulo, 'Cadastro em análise');
    assert.equal(resumo.cadastro?.protocolo, 'FX-2026-LED_A');
    assert.equal(resumo.cadastro?.pedidosAbertos, 0);
    assert.deepEqual(resumo.acoes, []);
    c.db.close();
  });

  test('pedido de complementação vira ação com caminho para o cadastro', () => {
    const c = cenarioDuasEmpresas();
    const leadId = comLead(c);
    comPedidoAberto(c, leadId);

    const resumo = resumoDaCentral(c.db, c.ctxClienteA);

    assert.equal(resumo.cadastro?.pedidosAbertos, 1);
    assert.equal(resumo.acoes.length, 1);
    assert.equal(resumo.acoes[0]?.chave, 'cadastro-pedido');
    assert.equal(resumo.acoes[0]?.href, '/central/cadastro');
    assert.match(resumo.acoes[0]?.titulo ?? '', /uma informação/);
    c.db.close();
  });

  test('o pedido aberto na empresa vizinha não conta para esta conta', () => {
    const c = cenarioDuasEmpresas();
    const leadA = comLead(c);
    const leadB = comLead(c, 'org_b', 'led_b');
    comPedidoAberto(c, leadB, 'org_b', 'pen_b');

    const alfa = resumoDaCentral(c.db, c.ctxClienteA);
    const beta = resumoDaCentral(c.db, c.ctxClienteB);

    assert.equal(leadA, 'led_a');
    assert.equal(alfa.cadastro?.pedidosAbertos, 0);
    assert.deepEqual(alfa.acoes, []);
    assert.equal(beta.cadastro?.pedidosAbertos, 1);
    c.db.close();
  });

  test('contrato aguardando aceite avisa e leva até a tela de contratos', async () => {
    const c = cenarioDuasEmpresas();
    comLead(c, 'org_a', 'led_a', 'NEGOCIACAO');
    const { codigo } = await comContratoAguardandoAceite(c);

    const resumo = resumoDaCentral(c.db, c.ctxClienteA);

    const aviso = resumo.acoes.find((a) => a.chave === 'contrato-aceite');
    assert.ok(aviso, `nenhum aviso de contrato: ${JSON.stringify(resumo.acoes)}`);
    assert.match(aviso.titulo, new RegExp(codigo));
    // A tela de contratos da Central existe desde a tarefa 4.10, e o aviso leva
    // até ela: era `null` enquanto não havia para onde levar.
    assert.equal(aviso.href, '/central/contratos');
    assert.equal(aviso.rotuloHref, 'Abrir os contratos');
    c.db.close();
  });

  test('o contrato da empresa vizinha não entra neste resumo', async () => {
    const c = cenarioDuasEmpresas();
    comLead(c, 'org_b', 'led_b', 'NEGOCIACAO');
    await comContratoAguardandoAceite(c, 'org_b', 'led_b');

    const alfa = resumoDaCentral(c.db, c.ctxClienteA);
    const beta = resumoDaCentral(c.db, c.ctxClienteB);

    assert.equal(
      alfa.acoes.find((a) => a.chave === 'contrato-aceite'),
      undefined,
    );
    assert.ok(beta.acoes.find((a) => a.chave === 'contrato-aceite'));
    c.db.close();
  });

  test('quem não pode ler contrato não fica sabendo que há um aguardando aceite', async () => {
    const c = cenarioDuasEmpresas();
    comLead(c, 'org_a', 'led_a', 'NEGOCIACAO');
    await comContratoAguardandoAceite(c);
    const tecnico = ctxComPapel(c.db, 'CLIENTE_TECNICO');

    const resumo = resumoDaCentral(c.db, tecnico);

    assert.equal(
      resumo.acoes.find((a) => a.chave === 'contrato-aceite'),
      undefined,
    );
    c.db.close();
  });

  test('quem não pode ler o cadastro não recebe o bloco nem o pedido', () => {
    const c = cenarioDuasEmpresas();
    const leadId = comLead(c);
    comPedidoAberto(c, leadId);
    // Papel de cliente sem `cadastro.ler` não existe no seed, então a chave é
    // revogada **antes** de a sessão nascer: o contexto é montado pelo banco,
    // como em produção, e não por um objeto escrito à mão no teste.
    c.db.run('DELETE FROM role_permissions WHERE role_id = ? AND permission_id = ?', [
      'rol_cli_consulta',
      'per_cadastro_ler',
    ]);
    const semCadastro = ctxComPapel(c.db, 'CLIENTE_CONSULTA');
    assert.equal(semCadastro.permissoes.has('cadastro.ler'), false);

    const resumo = resumoDaCentral(c.db, semCadastro);

    assert.equal(resumo.cadastro, null);
    assert.equal(
      resumo.acoes.find((a) => a.chave === 'cadastro-pedido'),
      undefined,
    );
    c.db.close();
  });
});

describe('blocos que ainda não existem', () => {
  test('o administrador do cliente vê os quatro, cada um dizendo o que falta', () => {
    const c = cenarioDuasEmpresas();

    const { indisponiveis } = resumoDaCentral(c.db, c.ctxClienteA);

    assert.deepEqual(
      indisponiveis.map((b) => b.chave),
      ['assinatura', 'implantacao', 'acesso-produto', 'suporte'],
    );
    for (const bloco of indisponiveis) {
      assert.ok(bloco.motivo.length > 20, `bloco ${bloco.chave} sem explicação`);
    }
    // A regra inegociável da seção 2 dita o texto do acesso ao produto.
    const acesso = indisponiveis.find((b) => b.chave === 'acesso-produto');
    assert.match(acesso?.motivo ?? '', /Nenhum acesso foi liberado/);
    assert.match(acesso?.motivo ?? '', /contrato formalizado e provisionamento/);
    c.db.close();
  });

  test('o perfil financeiro não vê infraestrutura nem acesso ao produto', () => {
    const c = cenarioDuasEmpresas();
    const financeiro = ctxComPapel(c.db, 'CLIENTE_FINANCEIRO');

    const { indisponiveis } = resumoDaCentral(c.db, financeiro);

    assert.deepEqual(
      indisponiveis.map((b) => b.chave),
      ['assinatura', 'suporte'],
    );
    c.db.close();
  });

  test('o perfil técnico não vê a linha de assinatura e cobrança', () => {
    const c = cenarioDuasEmpresas();
    const tecnico = ctxComPapel(c.db, 'CLIENTE_TECNICO');

    const { indisponiveis } = resumoDaCentral(c.db, tecnico);

    assert.deepEqual(
      indisponiveis.map((b) => b.chave),
      ['implantacao', 'acesso-produto', 'suporte'],
    );
    c.db.close();
  });
});
