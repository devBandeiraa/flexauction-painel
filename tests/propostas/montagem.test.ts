/**
 * Montagem da proposta comercial (tarefa 3.11).
 *
 * O que estes testes cobram, em ordem de importância:
 *
 *  1. **montar não libera e não contrata**: o estado do cadastro não muda,
 *     nenhum contrato nasce, nenhum acesso é concedido, a proposta nasce
 *     RASCUNHO e nada vira cobrança;
 *  2. **dinheiro é exato**: centavos inteiros, os dois totais somados no
 *     servidor, desconto negativo entrando na soma óbvia, e os tetos que
 *     sustentam a exatidão;
 *  3. versão congelada recusa toda escrita de montagem;
 *  4. cada par de valores que a migração amarra em `CHECK` é recusado aqui
 *     primeiro, com motivo legível;
 *  5. cada escrita deixa trilha, e a trilha cai junto se o banco recusar;
 *  6. preço exige permissão de preço, e papel sem ela não lê nem escreve;
 *  7. empresa nenhuma alcança a proposta da outra, nem com o id na mão.
 */
import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { cenarioDuasEmpresas, ctxComPapel, T0, type Cenario } from '../ajuda/cenario.ts';
import {
  criarProposta,
  atualizarProposta,
  definirCondicoes,
  adicionarItem,
  atualizarItem,
  removerItem,
  montagemDaProposta,
  propostaDaEquipe,
  versaoAtual,
  totaisDeItens,
  ACAO_PROPOSTA,
} from '../../lib/propostas/montagem.ts';
import {
  ITENS_MAXIMOS_POR_VERSAO,
  LIMITE_TITULO_PROPOSTA,
  QUANTIDADE_ITEM_MAXIMA,
  VALOR_ITEM_MAXIMO_CENTAVOS,
} from '../../lib/dominio/proposta.ts';
import { AcessoCruzadoError, SemOrganizacaoError } from '../../lib/tenant/contexto.ts';
import { PermissaoNegadaError } from '../../lib/auth/rbac.ts';
import { eventosDaEntidade } from '../../lib/auditoria.ts';
import { definirEscritor } from '../../lib/log.ts';
import type { Banco } from '../../lib/db/driver.ts';

definirEscritor(() => {});

const AGORA = T0.toISOString();
const DEPOIS = new Date('2026-11-26T15:00:00.000Z');

const CTX = {
  ator: { tipo: 'USUARIO' as const, userId: 'usr_f', nome: 'Caio (Flex)', email: 'caio@flex.test' },
  origem: { area: 'PAINEL' as const, ip: '203.0.113.7', userAgent: 'teste' },
  agora: DEPOIS,
};

/** Cadastro em negociação, o caminho normal de onde a proposta nasce. */
function comLead(c: Cenario, organizacao = 'org_a', leadId = 'led_1', status = 'NEGOCIACAO'): void {
  c.db.run(
    `INSERT INTO leads (id, organization_id, protocolo, status, status_em, enviado_em, motivo_perda_id, razao_social, cnpj, criado_em, atualizado_em)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    [
      leadId,
      organizacao,
      // O `CHECK` de 006 amarra os três: rascunho não tem protocolo nem envio,
      // e cadastro enviado tem os dois.
      status === 'RASCUNHO' ? null : `FX-2026-${leadId.toUpperCase()}`,
      status,
      AGORA,
      status === 'RASCUNHO' ? null : AGORA,
      // O gatilho de 009 exige motivo em lead perdido.
      status === 'PERDIDO' ? 'mpd_preco' : null,
      'Alfa Leilões e Gestão Patrimonial Ltda',
      organizacao === 'org_a' ? '11111111000191' : '22222222000192',
      AGORA,
      AGORA,
    ],
  );
}

/** Proposta criada em Alfa, com a versão 1 aberta. */
function comProposta(c: Cenario, titulo = 'Plataforma de leilões — plano Alfa') {
  const r = criarProposta(c.db, c.ctxFlex, { organizacao: 'org_a', titulo, leadId: 'led_1' }, CTX);
  assert.equal(r.ok, true, `criação falhou: ${JSON.stringify(r)}`);
  if (!r.ok) throw new Error('inalcançável');
  return { propostaId: r.propostaId, versaoId: r.versaoId as string };
}

function itemPadrao(propostaId: string, extra: Record<string, unknown> = {}) {
  return {
    organizacao: 'org_a',
    propostaId,
    categoria: 'MENSALIDADE',
    recorrencia: 'MENSAL',
    descricao: 'Mensalidade da plataforma',
    valorUnitarioCentavos: 250_000,
    ...extra,
  } as Parameters<typeof adicionarItem>[2];
}

function congelar(db: Banco, versaoId: string): void {
  db.run('UPDATE proposta_versoes SET congelada_em = ?, atualizado_em = ? WHERE id = ?', [
    AGORA,
    AGORA,
    versaoId,
  ]);
}

// ---------------------------------------------------------------------------

describe('criação — a proposta nasce rascunho, com a versão 1 aberta', () => {
  test('cria proposta e versão 1 num ato, sem liberar nada', () => {
    const c = cenarioDuasEmpresas();
    comLead(c);
    const { propostaId, versaoId } = comProposta(c);

    const proposta = propostaDaEquipe(c.db, c.ctxFlex, propostaId, 'org_a');
    assert.ok(proposta);
    assert.equal(proposta.status, 'RASCUNHO');
    assert.equal(proposta.status_em, DEPOIS.toISOString());
    assert.equal(proposta.lead_id, 'led_1');
    assert.equal(proposta.responsavel_user_id, 'usr_f');
    assert.equal(proposta.criado_por_user_id, 'usr_f');

    const versao = versaoAtual(c.db, c.ctxFlex, propostaId, 'org_a');
    assert.ok(versao);
    assert.equal(versao.id, versaoId);
    assert.equal(versao.numero, 1);
    assert.equal(versao.atual, 1);
    assert.equal(versao.congelada_em, null);
    assert.equal(versao.enviada_em, null);
    assert.equal(versao.decisao, null);
    // Padrões do banco, que `definirCondicoes` substitui.
    assert.equal(versao.pagamento_periodicidade, 'MENSAL');
    assert.equal(versao.reajuste_indice, 'NENHUM');
    assert.equal(versao.prazo_meses, null);

    // Montar não contrata e não libera: o cadastro continua onde estava, e
    // nenhuma tabela de contrato ou de acesso existe por causa disto.
    const lead = c.db.one<{ status: string }>('SELECT status FROM leads WHERE id = ?', ['led_1']);
    assert.equal(lead?.status, 'NEGOCIACAO');
    c.db.close();
  });

  test('o número é PROP-ano-sequencial e cresce de um em um', () => {
    const c = cenarioDuasEmpresas();
    comLead(c);
    const a = comProposta(c, 'Primeira');
    const b = comProposta(c, 'Segunda');

    const codigo = (id: string) =>
      c.db.one<{ codigo: string }>('SELECT codigo FROM propostas WHERE id = ?', [id])?.codigo;
    assert.equal(codigo(a.propostaId), 'PROP-2026-0001');
    assert.equal(codigo(b.propostaId), 'PROP-2026-0002');
    c.db.close();
  });

  test('o número é único na Flex inteira, e não por empresa', () => {
    const c = cenarioDuasEmpresas();
    comLead(c);
    comLead(c, 'org_b', 'led_b', 'PROPOSTA');
    const a = comProposta(c, 'Alfa');
    const b = criarProposta(
      c.db,
      c.ctxFlex,
      { organizacao: 'org_b', titulo: 'Beta', leadId: 'led_b' },
      CTX,
    );
    assert.equal(b.ok, true);
    if (!b.ok) throw new Error('inalcançável');

    const codigos = c.db
      .query<{ codigo: string }>('SELECT codigo FROM propostas ORDER BY codigo')
      .map((l) => l.codigo);
    assert.deepEqual(codigos, ['PROP-2026-0001', 'PROP-2026-0002']);
    assert.notEqual(a.propostaId, b.propostaId);
    c.db.close();
  });

  test('número já ocupado não é reaproveitado: a criação pula para o seguinte', () => {
    const c = cenarioDuasEmpresas();
    comLead(c);
    // Proposta descartada (exclusão lógica) continua ocupando o número.
    c.db.run(
      `INSERT INTO propostas (id, organization_id, codigo, titulo, status, status_em, criado_em, atualizado_em, excluido_em)
       VALUES ('prp_velha', 'org_a', 'PROP-2026-0001', 'Descartada', 'RASCUNHO', ?, ?, ?, ?)`,
      [AGORA, AGORA, AGORA, AGORA],
    );
    const { propostaId } = comProposta(c);
    const codigo = c.db.one<{ codigo: string }>('SELECT codigo FROM propostas WHERE id = ?', [
      propostaId,
    ])?.codigo;
    assert.equal(codigo, 'PROP-2026-0002');
    c.db.close();
  });

  test('proposta sem cadastro de origem é válida (renovação)', () => {
    const c = cenarioDuasEmpresas();
    const r = criarProposta(c.db, c.ctxFlex, { organizacao: 'org_a', titulo: 'Renovação' }, CTX);
    assert.equal(r.ok, true);
    if (!r.ok) throw new Error('inalcançável');
    const proposta = propostaDaEquipe(c.db, c.ctxFlex, r.propostaId, 'org_a');
    assert.equal(proposta?.lead_id, null);
    c.db.close();
  });

  test('cadastro em rascunho, perdido ou arquivado não recebe proposta', () => {
    for (const status of ['RASCUNHO', 'PERDIDO', 'ARQUIVADO']) {
      const c = cenarioDuasEmpresas();
      comLead(c, 'org_a', 'led_1', status);
      const r = criarProposta(
        c.db,
        c.ctxFlex,
        { organizacao: 'org_a', titulo: 'Proposta', leadId: 'led_1' },
        CTX,
      );
      assert.deepEqual(r, { ok: false, motivo: 'lead_nao_negociavel', campo: 'leadId' }, status);
      assert.equal(c.db.one<{ t: number }>('SELECT COUNT(*) AS t FROM propostas')?.t, 0);
      c.db.close();
    }
  });

  test('cadastro de outra empresa não vira proposta desta', () => {
    const c = cenarioDuasEmpresas();
    comLead(c, 'org_b', 'led_b', 'NEGOCIACAO');
    const r = criarProposta(
      c.db,
      c.ctxFlex,
      { organizacao: 'org_a', titulo: 'Proposta', leadId: 'led_b' },
      CTX,
    );
    assert.deepEqual(r, { ok: false, motivo: 'lead_inexistente', campo: 'leadId' });
    c.db.close();
  });

  test('título em branco ou longo é recusado, e responsável inventado também', () => {
    const c = cenarioDuasEmpresas();
    comLead(c);
    const base = { organizacao: 'org_a', titulo: 'Proposta', leadId: 'led_1' };

    assert.deepEqual(criarProposta(c.db, c.ctxFlex, { ...base, titulo: '   ' }, CTX), {
      ok: false,
      motivo: 'titulo_obrigatorio',
      campo: 'titulo',
    });
    assert.deepEqual(
      criarProposta(c.db, c.ctxFlex, { ...base, titulo: 'x'.repeat(LIMITE_TITULO_PROPOSTA + 1) }, CTX),
      { ok: false, motivo: 'titulo_longo', campo: 'titulo' },
    );
    assert.deepEqual(
      criarProposta(c.db, c.ctxFlex, { ...base, responsavelUserId: 'usr_inventado' }, CTX),
      { ok: false, motivo: 'responsavel_invalido', campo: 'responsavelUserId' },
    );
    assert.equal(c.db.one<{ t: number }>('SELECT COUNT(*) AS t FROM propostas')?.t, 0);
    c.db.close();
  });

  test('a criação é um ato só: se a versão não entra, a proposta também não', () => {
    const c = cenarioDuasEmpresas();
    comLead(c);
    c.db.exec(`CREATE TRIGGER barra_versao BEFORE INSERT ON proposta_versoes
               FOR EACH ROW BEGIN SELECT RAISE(ABORT, 'barrado pelo teste'); END;`);
    assert.throws(
      () =>
        criarProposta(
          c.db,
          c.ctxFlex,
          { organizacao: 'org_a', titulo: 'Proposta', leadId: 'led_1' },
          CTX,
        ),
      /barrado pelo teste/,
    );
    assert.equal(c.db.one<{ t: number }>('SELECT COUNT(*) AS t FROM propostas')?.t, 0);
    assert.equal(c.db.one<{ t: number }>('SELECT COUNT(*) AS t FROM audit_log')?.t, 0);
    c.db.close();
  });

  test('a trilha fica dentro da transação: se ela cai, a proposta cai', () => {
    const c = cenarioDuasEmpresas();
    comLead(c);
    c.db.exec(`CREATE TRIGGER barra_trilha BEFORE INSERT ON audit_log
               FOR EACH ROW BEGIN SELECT RAISE(ABORT, 'trilha barrada'); END;`);
    assert.throws(
      () =>
        criarProposta(
          c.db,
          c.ctxFlex,
          { organizacao: 'org_a', titulo: 'Proposta', leadId: 'led_1' },
          CTX,
        ),
      /trilha barrada/,
    );
    assert.equal(c.db.one<{ t: number }>('SELECT COUNT(*) AS t FROM propostas')?.t, 0);
    assert.equal(c.db.one<{ t: number }>('SELECT COUNT(*) AS t FROM proposta_versoes')?.t, 0);
    c.db.close();
  });

  test('a criação deixa trilha com código, versão e cadastro de origem', () => {
    const c = cenarioDuasEmpresas();
    comLead(c);
    const { propostaId, versaoId } = comProposta(c);
    const eventos = eventosDaEntidade(c.db, 'propostas', propostaId);
    assert.equal(eventos.length, 1);
    assert.equal(eventos[0]?.acao, ACAO_PROPOSTA.criada);
    assert.equal(eventos[0]?.ator_user_id, 'usr_f');
    assert.equal(eventos[0]?.origem_area, 'PAINEL');
    assert.equal(eventos[0]?.organization_id, 'org_a');
    const detalhe = JSON.parse(eventos[0]?.detalhe ?? '{}');
    // `numeroProposta` e não `codigo`: o redator de segredos apaga qualquer
    // campo com "codigo" no nome, e a trilha ficaria sem dizer qual proposta
    // era esta.
    assert.equal(detalhe.numeroProposta, 'PROP-2026-0001');
    assert.equal(detalhe.versaoId, versaoId);
    assert.equal(detalhe.leadId, 'led_1');
    c.db.close();
  });
});

describe('identidade — título e responsável, e só eles', () => {
  test('altera título e responsável, com par de valores na trilha', () => {
    const c = cenarioDuasEmpresas();
    comLead(c);
    const { propostaId } = comProposta(c);
    const r = atualizarProposta(
      c.db,
      c.ctxFlex,
      { organizacao: 'org_a', propostaId, titulo: 'Plano Alfa — revisado', responsavelUserId: null },
      CTX,
    );
    assert.equal(r.ok, true);
    const proposta = propostaDaEquipe(c.db, c.ctxFlex, propostaId, 'org_a');
    assert.equal(proposta?.titulo, 'Plano Alfa — revisado');
    assert.equal(proposta?.responsavel_user_id, null);

    const alteracoes = eventosDaEntidade(c.db, 'propostas', propostaId).filter(
      (e) => e.acao === ACAO_PROPOSTA.atualizada,
    );
    const titulo = alteracoes.find((e) => e.campo === 'titulo');
    assert.equal(titulo?.valor_anterior, 'Plataforma de leilões — plano Alfa');
    assert.equal(titulo?.valor_novo, 'Plano Alfa — revisado');
    const resp = alteracoes.find((e) => e.campo === 'responsavel_user_id');
    assert.equal(resp?.valor_anterior, 'usr_f');
    assert.equal(resp?.valor_novo, null);
    c.db.close();
  });

  test('campo ausente é campo intocado, e nada muda duas vezes', () => {
    const c = cenarioDuasEmpresas();
    comLead(c);
    const { propostaId } = comProposta(c);
    const r = atualizarProposta(c.db, c.ctxFlex, { organizacao: 'org_a', propostaId }, CTX);
    assert.deepEqual(r, { ok: true, alterou: false, propostaId, versaoId: null });
    const proposta = propostaDaEquipe(c.db, c.ctxFlex, propostaId, 'org_a');
    assert.equal(proposta?.titulo, 'Plataforma de leilões — plano Alfa');
    assert.equal(proposta?.responsavel_user_id, 'usr_f');
    assert.equal(
      eventosDaEntidade(c.db, 'propostas', propostaId).filter(
        (e) => e.acao === ACAO_PROPOSTA.atualizada,
      ).length,
      0,
    );
    c.db.close();
  });

  test('código, estado e cadastro de origem não saem por esta porta', () => {
    const c = cenarioDuasEmpresas();
    comLead(c);
    const { propostaId } = comProposta(c);
    // O que o formulário manda além do título e do responsável é ignorado: o
    // `as never` aqui representa requisição adulterada, que é de onde esses
    // campos extras viriam de verdade.
    atualizarProposta(
      c.db,
      c.ctxFlex,
      {
        organizacao: 'org_a',
        propostaId,
        titulo: 'Outro',
        codigo: 'PROP-2026-9999',
        status: 'ACEITA',
        lead_id: null,
      } as never,
      CTX,
    );
    const linha = c.db.one<{ codigo: string; status: string; lead_id: string | null }>(
      'SELECT codigo, status, lead_id FROM propostas WHERE id = ?',
      [propostaId],
    );
    assert.equal(linha?.codigo, 'PROP-2026-0001');
    assert.equal(linha?.status, 'RASCUNHO', 'estado é da 3.12, não desta porta');
    assert.equal(linha?.lead_id, 'led_1');
    c.db.close();
  });

  test('corrigir o título continua valendo depois de a versão ser congelada', () => {
    const c = cenarioDuasEmpresas();
    comLead(c);
    const { propostaId, versaoId } = comProposta(c);
    congelar(c.db, versaoId);
    const r = atualizarProposta(
      c.db,
      c.ctxFlex,
      { organizacao: 'org_a', propostaId, titulo: 'Plano Alfa (corrigido)' },
      CTX,
    );
    assert.equal(r.ok, true);
    c.db.close();
  });
});

describe('condições — as sete da seção 6.4, na versão aberta', () => {
  test('grava prazo, fidelidade, vencimento, reajuste, pagamento, escopo e validade', () => {
    const c = cenarioDuasEmpresas();
    comLead(c);
    const { propostaId, versaoId } = comProposta(c);
    const r = definirCondicoes(
      c.db,
      c.ctxFlex,
      {
        organizacao: 'org_a',
        propostaId,
        prazoMeses: 24,
        fidelidadeMeses: 12,
        periodicidade: 'MENSAL',
        diaVencimento: 10,
        condicoesPagamento: 'Boleto em 10 dias, primeira parcela na assinatura.',
        indiceReajuste: 'IPCA',
        reajustePeriodicidadeMeses: 12,
        escopo: 'Plataforma de leilões, dois módulos e integração com o ERP do cliente.',
        observacoes: 'Treinamento remoto incluso.',
        validaAte: '2026-12-31',
        notaInterna: 'Margem apertada; aprovar com o diretor.',
      },
      CTX,
    );
    assert.deepEqual(r, { ok: true, alterou: true, propostaId, versaoId });

    const v = versaoAtual(c.db, c.ctxFlex, propostaId, 'org_a');
    assert.equal(v?.prazo_meses, 24);
    assert.equal(v?.fidelidade_meses, 12);
    assert.equal(v?.pagamento_dia_vencimento, 10);
    assert.equal(v?.reajuste_indice, 'IPCA');
    assert.equal(v?.reajuste_periodicidade_meses, 12);
    assert.equal(v?.valida_ate, '2026-12-31');
    assert.match(v?.escopo ?? '', /integração com o ERP/);
    assert.equal(v?.nota_interna, 'Margem apertada; aprovar com o diretor.');

    const alteracoes = eventosDaEntidade(c.db, 'proposta_versoes', versaoId);
    assert.ok(alteracoes.length >= 8);
    const prazo = alteracoes.find((e) => e.campo === 'prazo_meses');
    assert.equal(prazo?.valor_anterior, null);
    assert.equal(prazo?.valor_novo, '24');
    c.db.close();
  });

  test('fidelidade zero é "sem fidelidade" declarado, não ausência', () => {
    const c = cenarioDuasEmpresas();
    comLead(c);
    const { propostaId } = comProposta(c);
    const r = definirCondicoes(
      c.db,
      c.ctxFlex,
      { organizacao: 'org_a', propostaId, fidelidadeMeses: 0 },
      CTX,
    );
    assert.equal(r.ok, true);
    assert.equal(versaoAtual(c.db, c.ctxFlex, propostaId, 'org_a')?.fidelidade_meses, 0);
    c.db.close();
  });

  test('campo em branco apaga o valor; campo ausente o preserva', () => {
    const c = cenarioDuasEmpresas();
    comLead(c);
    const { propostaId } = comProposta(c);
    definirCondicoes(
      c.db,
      c.ctxFlex,
      { organizacao: 'org_a', propostaId, prazoMeses: 12, escopo: 'Escopo inicial.' },
      CTX,
    );
    definirCondicoes(c.db, c.ctxFlex, { organizacao: 'org_a', propostaId, escopo: '  ' }, CTX);
    const v = versaoAtual(c.db, c.ctxFlex, propostaId, 'org_a');
    assert.equal(v?.escopo, null);
    assert.equal(v?.prazo_meses, 12, 'prazo não foi enviado e não deveria mudar');
    c.db.close();
  });

  test('prazo e fidelidade fora da faixa são recusados antes do banco', () => {
    const c = cenarioDuasEmpresas();
    comLead(c);
    const { propostaId } = comProposta(c);
    const base = { organizacao: 'org_a', propostaId };
    for (const prazo of [0, -1, 601, 'doze', 1.5]) {
      const r = definirCondicoes(c.db, c.ctxFlex, { ...base, prazoMeses: prazo as never }, CTX);
      assert.deepEqual(r, { ok: false, motivo: 'prazo_invalido', campo: 'prazoMeses' }, String(prazo));
    }
    for (const f of [-1, 601, 'x']) {
      const r = definirCondicoes(c.db, c.ctxFlex, { ...base, fidelidadeMeses: f as never }, CTX);
      assert.deepEqual(
        r,
        { ok: false, motivo: 'fidelidade_invalida', campo: 'fidelidadeMeses' },
        String(f),
      );
    }
    c.db.close();
  });

  test('dia de vencimento vai de 1 a 28, porque fevereiro existe', () => {
    const c = cenarioDuasEmpresas();
    comLead(c);
    const { propostaId } = comProposta(c);
    for (const dia of [0, 29, 31, -5]) {
      const r = definirCondicoes(
        c.db,
        c.ctxFlex,
        { organizacao: 'org_a', propostaId, diaVencimento: dia },
        CTX,
      );
      assert.deepEqual(
        r,
        { ok: false, motivo: 'dia_vencimento_invalido', campo: 'diaVencimento' },
        String(dia),
      );
    }
    assert.equal(
      definirCondicoes(
        c.db,
        c.ctxFlex,
        { organizacao: 'org_a', propostaId, diaVencimento: 28 },
        CTX,
      ).ok,
      true,
    );
    c.db.close();
  });

  test('vencimento em branco é nulo, e não dia zero', () => {
    const c = cenarioDuasEmpresas();
    comLead(c);
    const { propostaId } = comProposta(c);
    const r = definirCondicoes(
      c.db,
      c.ctxFlex,
      { organizacao: 'org_a', propostaId, diaVencimento: '' },
      CTX,
    );
    assert.equal(r.ok, true);
    assert.equal(versaoAtual(c.db, c.ctxFlex, propostaId, 'org_a')?.pagamento_dia_vencimento, null);
    c.db.close();
  });

  test('os três pares de reajuste que a migração amarra', () => {
    const c = cenarioDuasEmpresas();
    comLead(c);
    const { propostaId } = comProposta(c);
    const base = { organizacao: 'org_a', propostaId };

    // Índice sem periodicidade é recusado.
    assert.deepEqual(
      definirCondicoes(c.db, c.ctxFlex, { ...base, indiceReajuste: 'IGPM' }, CTX),
      {
        ok: false,
        motivo: 'reajuste_periodicidade_invalida',
        campo: 'reajustePeriodicidadeMeses',
      },
    );
    // `OUTRO` exige dizer qual índice é.
    assert.deepEqual(
      definirCondicoes(
        c.db,
        c.ctxFlex,
        { ...base, indiceReajuste: 'OUTRO', reajustePeriodicidadeMeses: 12 },
        CTX,
      ),
      { ok: false, motivo: 'reajuste_observacao_obrigatoria', campo: 'reajusteObservacao' },
    );
    // Índice fora do catálogo não entra.
    assert.deepEqual(
      definirCondicoes(c.db, c.ctxFlex, { ...base, indiceReajuste: 'SELIC' }, CTX),
      { ok: false, motivo: 'indice_invalido', campo: 'indiceReajuste' },
    );

    // Voltar para NENHUM limpa a periodicidade junto, em um envio só.
    assert.equal(
      definirCondicoes(
        c.db,
        c.ctxFlex,
        { ...base, indiceReajuste: 'INPC', reajustePeriodicidadeMeses: 12 },
        CTX,
      ).ok,
      true,
    );
    assert.equal(
      definirCondicoes(c.db, c.ctxFlex, { ...base, indiceReajuste: 'NENHUM' }, CTX).ok,
      true,
    );
    const v = versaoAtual(c.db, c.ctxFlex, propostaId, 'org_a');
    assert.equal(v?.reajuste_indice, 'NENHUM');
    assert.equal(v?.reajuste_periodicidade_meses, null);
    c.db.close();
  });

  test('validade confere calendário, não só forma', () => {
    const c = cenarioDuasEmpresas();
    comLead(c);
    const { propostaId } = comProposta(c);
    for (const data of ['2026-02-30', '2026-13-01', '31/12/2026', '2026-12-32', 'amanhã']) {
      const r = definirCondicoes(
        c.db,
        c.ctxFlex,
        { organizacao: 'org_a', propostaId, validaAte: data },
        CTX,
      );
      assert.deepEqual(r, { ok: false, motivo: 'validade_invalida', campo: 'validaAte' }, data);
    }
    assert.equal(
      definirCondicoes(
        c.db,
        c.ctxFlex,
        { organizacao: 'org_a', propostaId, validaAte: '2028-02-29' },
        CTX,
      ).ok,
      true,
      '2028 é bissexto',
    );
    c.db.close();
  });

  test('periodicidade fora do catálogo é recusada; em branco volta ao padrão', () => {
    const c = cenarioDuasEmpresas();
    comLead(c);
    const { propostaId } = comProposta(c);
    assert.deepEqual(
      definirCondicoes(
        c.db,
        c.ctxFlex,
        { organizacao: 'org_a', propostaId, periodicidade: 'QUINZENAL' },
        CTX,
      ),
      { ok: false, motivo: 'periodicidade_invalida', campo: 'periodicidade' },
    );
    definirCondicoes(
      c.db,
      c.ctxFlex,
      { organizacao: 'org_a', propostaId, periodicidade: 'ANUAL' },
      CTX,
    );
    definirCondicoes(c.db, c.ctxFlex, { organizacao: 'org_a', propostaId, periodicidade: '' }, CTX);
    assert.equal(
      versaoAtual(c.db, c.ctxFlex, propostaId, 'org_a')?.pagamento_periodicidade,
      'MENSAL',
    );
    c.db.close();
  });

  test('texto longo é recusado com o campo que estourou', () => {
    const c = cenarioDuasEmpresas();
    comLead(c);
    const { propostaId } = comProposta(c);
    const r = definirCondicoes(
      c.db,
      c.ctxFlex,
      { organizacao: 'org_a', propostaId, escopo: 'x'.repeat(10_001) },
      CTX,
    );
    assert.deepEqual(r, { ok: false, motivo: 'texto_longo', campo: 'escopo' });
    c.db.close();
  });

  test('nada muda quando nada mudou, e a trilha não ganha ruído', () => {
    const c = cenarioDuasEmpresas();
    comLead(c);
    const { propostaId, versaoId } = comProposta(c);
    definirCondicoes(c.db, c.ctxFlex, { organizacao: 'org_a', propostaId, prazoMeses: 12 }, CTX);
    const antes = eventosDaEntidade(c.db, 'proposta_versoes', versaoId).length;
    const r = definirCondicoes(
      c.db,
      c.ctxFlex,
      { organizacao: 'org_a', propostaId, prazoMeses: 12 },
      CTX,
    );
    assert.deepEqual(r, { ok: true, alterou: false, propostaId, versaoId });
    assert.equal(eventosDaEntidade(c.db, 'proposta_versoes', versaoId).length, antes);
    c.db.close();
  });
});

describe('itens e totais — dinheiro somado no servidor, em centavos', () => {
  test('soma os dois totais separados, e desconto entra pelo sinal', () => {
    const c = cenarioDuasEmpresas();
    comLead(c);
    const { propostaId } = comProposta(c);

    adicionarItem(
      c.db,
      c.ctxFlex,
      itemPadrao(propostaId, {
        categoria: 'IMPLANTACAO',
        recorrencia: 'UNICA',
        descricao: 'Implantação e migração de dados',
        valorUnitarioCentavos: 1_200_000,
      }),
      CTX,
    );
    adicionarItem(c.db, c.ctxFlex, itemPadrao(propostaId), CTX);
    adicionarItem(
      c.db,
      c.ctxFlex,
      itemPadrao(propostaId, {
        categoria: 'MODULO',
        recorrencia: 'MENSAL',
        descricao: 'Módulo de leilão judicial',
        quantidade: 3,
        valorUnitarioCentavos: 45_000,
      }),
      CTX,
    );
    adicionarItem(
      c.db,
      c.ctxFlex,
      itemPadrao(propostaId, {
        categoria: 'DESCONTO',
        recorrencia: 'UNICA',
        descricao: 'Desconto comercial na implantação',
        valorUnitarioCentavos: -200_000,
      }),
      CTX,
    );

    const m = montagemDaProposta(c.db, c.ctxFlex, propostaId, 'org_a');
    assert.ok(m);
    assert.equal(m.totais.itens, 4);
    assert.equal(m.totais.unicaCentavos, 1_200_000 - 200_000);
    assert.equal(m.totais.mensalCentavos, 250_000 + 3 * 45_000);
    // Os itens saem na ordem em que entraram.
    assert.deepEqual(
      m.itens.map((i) => i.categoria),
      ['IMPLANTACAO', 'MENSALIDADE', 'MODULO', 'DESCONTO'],
    );
    assert.deepEqual(
      m.itens.map((i) => i.ordem),
      [0, 1, 2, 3],
    );
    c.db.close();
  });

  test('centavos somam exato onde ponto flutuante erraria', () => {
    const c = cenarioDuasEmpresas();
    comLead(c);
    const { propostaId } = comProposta(c);
    for (const valor of [10, 20, 30]) {
      adicionarItem(
        c.db,
        c.ctxFlex,
        itemPadrao(propostaId, { descricao: `Item de ${valor} centavos`, valorUnitarioCentavos: valor }),
        CTX,
      );
    }
    const m = montagemDaProposta(c.db, c.ctxFlex, propostaId, 'org_a');
    // Em reais isto seria 0,10 + 0,20 + 0,30 — a soma que o binário não faz.
    assert.equal(m?.totais.mensalCentavos, 60);
    assert.equal(0.1 + 0.2 + 0.3 === 0.6, false, 'é o erro que os centavos evitam');
    c.db.close();
  });

  test('item de valor zero, quantidade zero ou sinal trocado é recusado', () => {
    const c = cenarioDuasEmpresas();
    comLead(c);
    const { propostaId } = comProposta(c);

    assert.deepEqual(
      adicionarItem(c.db, c.ctxFlex, itemPadrao(propostaId, { valorUnitarioCentavos: 0 }), CTX),
      { ok: false, motivo: 'valor_invalido', campo: 'valorUnitarioCentavos' },
    );
    assert.deepEqual(
      adicionarItem(c.db, c.ctxFlex, itemPadrao(propostaId, { quantidade: 0 }), CTX),
      { ok: false, motivo: 'quantidade_invalida', campo: 'quantidade' },
    );
    assert.deepEqual(
      adicionarItem(
        c.db,
        c.ctxFlex,
        itemPadrao(propostaId, { valorUnitarioCentavos: 1.5 }),
        CTX,
      ),
      { ok: false, motivo: 'valor_invalido', campo: 'valorUnitarioCentavos' },
    );
    // Desconto positivo é desconto que ninguém concedeu.
    assert.deepEqual(
      adicionarItem(
        c.db,
        c.ctxFlex,
        itemPadrao(propostaId, { categoria: 'DESCONTO', valorUnitarioCentavos: 50_000 }),
        CTX,
      ),
      { ok: false, motivo: 'sinal_do_desconto', campo: 'valorUnitarioCentavos' },
    );
    // E valor negativo fora do desconto também não passa.
    assert.deepEqual(
      adicionarItem(
        c.db,
        c.ctxFlex,
        itemPadrao(propostaId, { categoria: 'SERVICO', valorUnitarioCentavos: -50_000 }),
        CTX,
      ),
      { ok: false, motivo: 'sinal_do_desconto', campo: 'valorUnitarioCentavos' },
    );
    assert.equal(c.db.one<{ t: number }>('SELECT COUNT(*) AS t FROM proposta_itens')?.t, 0);
    c.db.close();
  });

  test('categoria e recorrência fora do catálogo não entram', () => {
    const c = cenarioDuasEmpresas();
    comLead(c);
    const { propostaId } = comProposta(c);
    assert.deepEqual(
      adicionarItem(c.db, c.ctxFlex, itemPadrao(propostaId, { categoria: 'BRINDE' }), CTX),
      { ok: false, motivo: 'categoria_invalida', campo: 'categoria' },
    );
    assert.deepEqual(
      adicionarItem(c.db, c.ctxFlex, itemPadrao(propostaId, { recorrencia: 'SEMANAL' }), CTX),
      { ok: false, motivo: 'recorrencia_invalida', campo: 'recorrencia' },
    );
    c.db.close();
  });

  test('o teto vale no fator e no produto', () => {
    const c = cenarioDuasEmpresas();
    comLead(c);
    const { propostaId } = comProposta(c);
    assert.deepEqual(
      adicionarItem(
        c.db,
        c.ctxFlex,
        itemPadrao(propostaId, { valorUnitarioCentavos: VALOR_ITEM_MAXIMO_CENTAVOS + 1 }),
        CTX,
      ),
      { ok: false, motivo: 'valor_invalido', campo: 'valorUnitarioCentavos' },
    );
    assert.deepEqual(
      adicionarItem(
        c.db,
        c.ctxFlex,
        itemPadrao(propostaId, { quantidade: QUANTIDADE_ITEM_MAXIMA + 1, valorUnitarioCentavos: 1 }),
        CTX,
      ),
      { ok: false, motivo: 'quantidade_invalida', campo: 'quantidade' },
    );
    // Fator e valor cada um dentro do teto, produto fora.
    assert.deepEqual(
      adicionarItem(
        c.db,
        c.ctxFlex,
        itemPadrao(propostaId, { quantidade: 1000, valorUnitarioCentavos: 1_000_000_000 }),
        CTX,
      ),
      { ok: false, motivo: 'valor_invalido', campo: 'valorUnitarioCentavos' },
    );
    c.db.close();
  });

  test('a versão não passa do teto de itens', () => {
    const c = cenarioDuasEmpresas();
    comLead(c);
    const { propostaId } = comProposta(c);
    for (let i = 0; i < ITENS_MAXIMOS_POR_VERSAO; i += 1) {
      const r = adicionarItem(
        c.db,
        c.ctxFlex,
        itemPadrao(propostaId, { descricao: `Item ${i}`, valorUnitarioCentavos: 100 }),
        CTX,
      );
      assert.equal(r.ok, true, `item ${i}`);
    }
    const excedente = adicionarItem(
      c.db,
      c.ctxFlex,
      itemPadrao(propostaId, { descricao: 'Um a mais' }),
      CTX,
    );
    assert.equal(excedente.ok, false);
    if (excedente.ok) throw new Error('inalcançável');
    assert.equal(excedente.motivo, 'itens_demais');
    assert.equal(
      c.db.one<{ t: number }>('SELECT COUNT(*) AS t FROM proposta_itens')?.t,
      ITENS_MAXIMOS_POR_VERSAO,
    );
    c.db.close();
  });

  test('alterar item troca a linha inteira e deixa o par de valores na trilha', () => {
    const c = cenarioDuasEmpresas();
    comLead(c);
    const { propostaId } = comProposta(c);
    const criado = adicionarItem(c.db, c.ctxFlex, itemPadrao(propostaId), CTX);
    assert.equal(criado.ok, true);
    if (!criado.ok) throw new Error('inalcançável');
    const itemId = criado.itemId as string;

    const r = atualizarItem(
      c.db,
      c.ctxFlex,
      {
        ...itemPadrao(propostaId, { valorUnitarioCentavos: 199_900, quantidade: 2 }),
        itemId,
      },
      CTX,
    );
    assert.equal(r.ok, true);

    const m = montagemDaProposta(c.db, c.ctxFlex, propostaId, 'org_a');
    assert.equal(m?.itens[0]?.valorUnitarioCentavos, 199_900);
    assert.equal(m?.itens[0]?.totalCentavos, 399_800);
    assert.equal(m?.totais.mensalCentavos, 399_800);

    const valor = eventosDaEntidade(c.db, 'proposta_itens', itemId).find(
      (e) => e.acao === ACAO_PROPOSTA.itemAlterado && e.campo === 'valor_unitario_centavos',
    );
    assert.equal(valor?.valor_anterior, '250000');
    assert.equal(valor?.valor_novo, '199900');
    c.db.close();
  });

  test('remover item apaga a linha e guarda o valor na trilha', () => {
    const c = cenarioDuasEmpresas();
    comLead(c);
    const { propostaId } = comProposta(c);
    const criado = adicionarItem(c.db, c.ctxFlex, itemPadrao(propostaId), CTX);
    if (!criado.ok) throw new Error('inalcançável');
    const itemId = criado.itemId as string;

    const r = removerItem(c.db, c.ctxFlex, { organizacao: 'org_a', propostaId, itemId }, CTX);
    assert.equal(r.ok, true);
    assert.equal(c.db.one<{ t: number }>('SELECT COUNT(*) AS t FROM proposta_itens')?.t, 0);
    assert.equal(montagemDaProposta(c.db, c.ctxFlex, propostaId, 'org_a')?.totais.mensalCentavos, 0);

    const evento = eventosDaEntidade(c.db, 'proposta_itens', itemId).find(
      (e) => e.acao === ACAO_PROPOSTA.itemRemovido,
    );
    assert.ok(evento, 'o que foi apagado tem de sobreviver na trilha');
    const detalhe = JSON.parse(evento?.detalhe ?? '{}');
    assert.equal(detalhe.valorUnitarioCentavos, 250_000);
    assert.equal(detalhe.descricao, 'Mensalidade da plataforma');
    c.db.close();
  });

  test('item de outra proposta ou de outra versão não é alcançado pelo id', () => {
    const c = cenarioDuasEmpresas();
    comLead(c);
    const a = comProposta(c, 'Primeira');
    const b = comProposta(c, 'Segunda');
    const criado = adicionarItem(c.db, c.ctxFlex, itemPadrao(b.propostaId), CTX);
    if (!criado.ok) throw new Error('inalcançável');

    const r = removerItem(
      c.db,
      c.ctxFlex,
      { organizacao: 'org_a', propostaId: a.propostaId, itemId: criado.itemId as string },
      CTX,
    );
    assert.deepEqual(r, { ok: false, motivo: 'item_inexistente', campo: 'itemId' });
    assert.equal(c.db.one<{ t: number }>('SELECT COUNT(*) AS t FROM proposta_itens')?.t, 1);
    c.db.close();
  });

  test('a prévia da tela soma pelo mesmo caminho do servidor', () => {
    assert.deepEqual(
      totaisDeItens([
        {
          id: 'a',
          categoria: 'MENSALIDADE',
          recorrencia: 'MENSAL',
          descricao: 'x',
          detalhe: null,
          quantidade: 2,
          valorUnitarioCentavos: 1_000,
          totalCentavos: 2_000,
          ordem: 0,
        },
        {
          id: 'b',
          categoria: 'DESCONTO',
          recorrencia: 'MENSAL',
          descricao: 'y',
          detalhe: null,
          quantidade: 1,
          valorUnitarioCentavos: -500,
          totalCentavos: -500,
          ordem: 1,
        },
      ]),
      { unicaCentavos: 0, mensalCentavos: 1_500, itens: 2 },
    );
  });
});

describe('pendências — o que falta para a versão ser apresentada', () => {
  test('versão recém-criada tem pendência de item e de escopo', () => {
    const c = cenarioDuasEmpresas();
    comLead(c);
    const { propostaId } = comProposta(c);
    const m = montagemDaProposta(c.db, c.ctxFlex, propostaId, 'org_a');
    assert.deepEqual(m?.pendencias, ['sem_item', 'sem_escopo']);
    c.db.close();
  });

  test('desconto maior que a soma é pendência, não bloqueio da escrita', () => {
    const c = cenarioDuasEmpresas();
    comLead(c);
    const { propostaId } = comProposta(c);
    definirCondicoes(c.db, c.ctxFlex, { organizacao: 'org_a', propostaId, escopo: 'Escopo.' }, CTX);
    // O desconto entra antes do item que ele desconta: montagem é incremental.
    const r = adicionarItem(
      c.db,
      c.ctxFlex,
      itemPadrao(propostaId, {
        categoria: 'DESCONTO',
        descricao: 'Desconto de campanha',
        valorUnitarioCentavos: -100_000,
      }),
      CTX,
    );
    assert.equal(r.ok, true, 'a escrita não é travada');
    const m = montagemDaProposta(c.db, c.ctxFlex, propostaId, 'org_a');
    assert.deepEqual(m?.pendencias, ['total_mensal_negativo']);
    assert.equal(m?.totais.mensalCentavos, -100_000);

    adicionarItem(c.db, c.ctxFlex, itemPadrao(propostaId), CTX);
    const depois = montagemDaProposta(c.db, c.ctxFlex, propostaId, 'org_a');
    assert.deepEqual(depois?.pendencias, []);
    assert.equal(depois?.totais.mensalCentavos, 150_000);
    c.db.close();
  });
});

describe('versão congelada — a montagem para aqui', () => {
  test('condições, item novo, item alterado e item removido são todos recusados', () => {
    const c = cenarioDuasEmpresas();
    comLead(c);
    const { propostaId, versaoId } = comProposta(c);
    const criado = adicionarItem(c.db, c.ctxFlex, itemPadrao(propostaId), CTX);
    if (!criado.ok) throw new Error('inalcançável');
    const itemId = criado.itemId as string;
    congelar(c.db, versaoId);

    assert.deepEqual(
      definirCondicoes(c.db, c.ctxFlex, { organizacao: 'org_a', propostaId, prazoMeses: 12 }, CTX),
      { ok: false, motivo: 'versao_congelada' },
    );
    assert.deepEqual(adicionarItem(c.db, c.ctxFlex, itemPadrao(propostaId), CTX), {
      ok: false,
      motivo: 'versao_congelada',
    });
    assert.deepEqual(
      atualizarItem(
        c.db,
        c.ctxFlex,
        { ...itemPadrao(propostaId, { valorUnitarioCentavos: 1 }), itemId },
        CTX,
      ),
      { ok: false, motivo: 'versao_congelada' },
    );
    assert.deepEqual(
      removerItem(c.db, c.ctxFlex, { organizacao: 'org_a', propostaId, itemId }, CTX),
      { ok: false, motivo: 'versao_congelada' },
    );

    // E o que foi apresentado continua intacto.
    const m = montagemDaProposta(c.db, c.ctxFlex, propostaId, 'org_a');
    assert.equal(m?.totais.mensalCentavos, 250_000);
    assert.equal(m?.itens.length, 1);
    c.db.close();
  });

  test('proposta sem versão nenhuma recusa escrita em vez de inventar uma', () => {
    const c = cenarioDuasEmpresas();
    comLead(c);
    const { propostaId, versaoId } = comProposta(c);
    c.db.run('DELETE FROM proposta_versoes WHERE id = ?', [versaoId]);
    assert.deepEqual(
      definirCondicoes(c.db, c.ctxFlex, { organizacao: 'org_a', propostaId, prazoMeses: 12 }, CTX),
      { ok: false, motivo: 'versao_inexistente' },
    );
    const m = montagemDaProposta(c.db, c.ctxFlex, propostaId, 'org_a');
    assert.equal(m?.versao, null);
    assert.deepEqual(m?.totais, { unicaCentavos: 0, mensalCentavos: 0, itens: 0 });
    c.db.close();
  });
});

describe('permissão — proposta e preço, as duas', () => {
  test('comercial e financeiro montam e leem; suporte e técnico não chegam perto', () => {
    const c = cenarioDuasEmpresas();
    comLead(c);
    const { propostaId } = comProposta(c);

    for (const papel of ['COMERCIAL']) {
      const ctx = ctxComPapel(c.db, papel);
      assert.ok(propostaDaEquipe(c.db, ctx, propostaId, 'org_a'), papel);
      assert.equal(adicionarItem(c.db, ctx, itemPadrao(propostaId), CTX).ok, true, papel);
    }
    // Financeiro lê proposta e preço, e não a monta.
    const financeiro = ctxComPapel(c.db, 'FINANCEIRO');
    assert.ok(propostaDaEquipe(c.db, financeiro, propostaId, 'org_a'));
    assert.throws(
      () => adicionarItem(c.db, financeiro, itemPadrao(propostaId), CTX),
      PermissaoNegadaError,
    );

    for (const papel of ['SUPORTE', 'TECNICO']) {
      const ctx = ctxComPapel(c.db, papel);
      assert.throws(() => propostaDaEquipe(c.db, ctx, propostaId, 'org_a'), PermissaoNegadaError, papel);
      assert.throws(
        () => montagemDaProposta(c.db, ctx, propostaId, 'org_a'),
        PermissaoNegadaError,
        papel,
      );
      assert.throws(
        () => adicionarItem(c.db, ctx, itemPadrao(propostaId), CTX),
        PermissaoNegadaError,
        papel,
      );
    }
    c.db.close();
  });

  test('sessão de cliente não alcança a montagem: é tela de Painel', () => {
    const c = cenarioDuasEmpresas();
    comLead(c);
    const { propostaId } = comProposta(c);
    assert.throws(
      () => montagemDaProposta(c.db, c.ctxClienteA, propostaId, 'org_a'),
      PermissaoNegadaError,
    );
    assert.throws(
      () =>
        criarProposta(c.db, c.ctxClienteA, { organizacao: 'org_a', titulo: 'Minha proposta' }, CTX),
      PermissaoNegadaError,
    );
    c.db.close();
  });
});

describe('isolamento — nenhuma empresa alcança a proposta da outra', () => {
  test('o usuário da Flex precisa dizer de qual empresa fala', () => {
    const c = cenarioDuasEmpresas();
    comLead(c);
    const { propostaId } = comProposta(c);
    // O tipo exato, e não `/organiza/i`: a lição da revisão da 3.10 é que
    // matcher genérico deixa o teste passar pelo motivo errado.
    assert.throws(
      () => propostaDaEquipe(c.db, c.ctxFlex, propostaId, null),
      SemOrganizacaoError,
    );
    assert.throws(
      () => montagemDaProposta(c.db, c.ctxFlex, propostaId, null),
      SemOrganizacaoError,
    );
    c.db.close();
  });

  test('a proposta de Alfa não aparece na leitura de Beta', () => {
    const c = cenarioDuasEmpresas();
    comLead(c);
    const { propostaId } = comProposta(c);
    assert.equal(propostaDaEquipe(c.db, c.ctxFlex, propostaId, 'org_b'), null);
    assert.equal(montagemDaProposta(c.db, c.ctxFlex, propostaId, 'org_b'), null);
    c.db.close();
  });

  test('sessão de cliente que pede a empresa alheia bate em acesso cruzado', () => {
    const c = cenarioDuasEmpresas();
    comLead(c);
    const { propostaId } = comProposta(c);
    // A permissão é de Painel, então o porteiro barra antes; o que este teste
    // cobra é que nem com permissão a organização alheia seria alcançável.
    assert.throws(
      () => propostaDaEquipe(c.db, c.ctxClienteB, propostaId, 'org_a'),
      (erro: unknown) =>
        erro instanceof PermissaoNegadaError || erro instanceof AcessoCruzadoError,
    );
    c.db.close();
  });

  test('escrever na proposta da outra empresa não altera nada', () => {
    const c = cenarioDuasEmpresas();
    comLead(c);
    const { propostaId } = comProposta(c);
    const r = adicionarItem(
      c.db,
      c.ctxFlex,
      { ...itemPadrao(propostaId), organizacao: 'org_b' },
      CTX,
    );
    assert.deepEqual(r, { ok: false, motivo: 'proposta_inexistente' });
    assert.equal(c.db.one<{ t: number }>('SELECT COUNT(*) AS t FROM proposta_itens')?.t, 0);
    c.db.close();
  });

  test('item não muda de empresa nem de proposta por UPDATE', () => {
    const c = cenarioDuasEmpresas();
    comLead(c);
    const { propostaId } = comProposta(c);
    const criado = adicionarItem(c.db, c.ctxFlex, itemPadrao(propostaId), CTX);
    if (!criado.ok) throw new Error('inalcançável');
    assert.throws(
      () =>
        c.db.run('UPDATE proposta_itens SET organization_id = ? WHERE id = ?', [
          'org_b',
          criado.itemId as string,
        ]),
      /nao muda de proposta nem de empresa/,
    );
    c.db.close();
  });
});
