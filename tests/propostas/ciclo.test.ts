/**
 * Ciclo da proposta (tarefa 3.12, seção 6.4 e seção 7).
 *
 * O que estes testes cobram, em ordem de importância:
 *
 *  1. **aceitar não contrata, não libera e não cobra**: o estado da empresa e
 *     o do cadastro não mudam, nenhuma tabela de contrato ou de acesso nasce;
 *  2. a versão enviada é **imutável**: condição e item não mudam mais, e o
 *     desfecho registrado não se reescreve;
 *  3. os estados da seção 7 andam só pelos caminhos legítimos — rascunho →
 *     enviada → aceita/recusada/expirada, e revisão volta a rascunho;
 *  4. recusa exige motivo e expiração exige validade vencida;
 *  5. revisão copia condições e itens, preserva a anterior inteira e **não**
 *     se aplica a proposta aceita;
 *  6. cada transição deixa trilha com autor, data e par de valores;
 *  7. empresa nenhuma alcança a proposta da outra, nem com o id na mão, e
 *     papel sem preço não decide nada.
 */
import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createHash } from 'node:crypto';
import {
  chaveDaVersaoDeProposta,
  criarArmazenamentoLocal,
} from '../../lib/integracoes/armazenamento/index.ts';
import { documentoDaVersao } from '../../lib/propostas/documento-versao.ts';
import { cenarioDuasEmpresas, ctxComPapel, T0, type Cenario } from '../ajuda/cenario.ts';
import {
  abrirVersaoNova,
  ACAO_CICLO,
  enviarProposta,
  registrarDecisaoDaProposta,
  VERSOES_MAXIMAS_POR_PROPOSTA,
} from '../../lib/propostas/ciclo.ts';
import {
  adicionarItem,
  atualizarProposta,
  criarProposta,
  definirCondicoes,
  montagemDaProposta,
  propostaDaEquipe,
  versaoAtual,
} from '../../lib/propostas/montagem.ts';
import { LIMITE_MOTIVO_DECISAO } from '../../lib/dominio/proposta.ts';
import { EscopoIncorretoError } from '../../lib/auth/rbac.ts';
import { PermissaoNegadaError } from '../../lib/auth/rbac.ts';
import { eventosDaEntidade } from '../ajuda/auditoria-bruta.ts';
import { definirEscritor } from '../../lib/log.ts';

definirEscritor(() => {});

const AGORA = T0.toISOString();
/** O relógio das escritas. Um instante depois da massa, como em montagem.test. */
const DEPOIS = new Date('2026-11-26T15:00:00.000Z');
const MAIS_TARDE = new Date('2026-11-27T10:00:00.000Z');
const OUTRO_DIA = new Date('2026-11-28T10:00:00.000Z');

/**
 * Armazenamento em pasta temporária: o envio grava o documento da versão
 * (tarefa 3.12b), e teste não escreve na raiz de desenvolvimento.
 */
const armazenamento = criarArmazenamentoLocal({
  raiz: mkdtempSync(join(tmpdir(), 'flex-ciclo-')),
});

const CTX = {
  ator: { tipo: 'USUARIO' as const, userId: 'usr_f', nome: 'Caio (Flex)', email: 'caio@flex.test' },
  origem: { area: 'PAINEL' as const, ip: '203.0.113.7', userAgent: 'teste' },
  agora: DEPOIS,
  armazenamento,
};

const em = (quando: Date) => ({ ...CTX, agora: quando });

function comLead(c: Cenario, organizacao = 'org_a', leadId = 'led_1', status = 'NEGOCIACAO'): void {
  c.db.run(
    `INSERT INTO leads (id, organization_id, protocolo, status, status_em, enviado_em, motivo_perda_id, razao_social, cnpj, criado_em, atualizado_em)
     VALUES (?, ?, ?, ?, ?, ?, NULL, ?, ?, ?, ?)`,
    [
      leadId,
      organizacao,
      `FX-2026-${leadId.toUpperCase()}`,
      status,
      AGORA,
      AGORA,
      'Alfa Leilões e Gestão Patrimonial Ltda',
      organizacao === 'org_a' ? '11111111000191' : '22222222000192',
      AGORA,
      AGORA,
    ],
  );
}

/**
 * Proposta montada ao ponto de poder ser enviada: as condições que são
 * pendência (escopo, prazo, dia de vencimento) e um item de mensalidade.
 *
 * `validaAte` entra por padrão porque é o que a expiração precisa — e porque
 * proposta sem validade é a exceção, não a regra.
 */
function propostaPronta(
  c: Cenario,
  { organizacao = 'org_a', leadId = 'led_1', validaAte = '2026-12-31' } = {},
) {
  const criada = criarProposta(
    c.db,
    c.ctxFlex,
    { organizacao, titulo: 'Plataforma de leilões — plano Alfa', leadId },
    CTX,
  );
  assert.equal(criada.ok, true, JSON.stringify(criada));
  if (!criada.ok) throw new Error('inalcançável');

  const condicoes = definirCondicoes(
    c.db,
    c.ctxFlex,
    {
      organizacao,
      propostaId: criada.propostaId,
      prazoMeses: 24,
      fidelidadeMeses: 12,
      diaVencimento: 10,
      escopo: 'Plataforma de leilões judiciais, com dois ambientes e integração de pagamento.',
      validaAte,
    },
    CTX,
  );
  assert.equal(condicoes.ok, true, JSON.stringify(condicoes));

  const item = adicionarItem(
    c.db,
    c.ctxFlex,
    {
      organizacao,
      propostaId: criada.propostaId,
      categoria: 'MENSALIDADE',
      recorrencia: 'MENSAL',
      descricao: 'Mensalidade da plataforma',
      valorUnitarioCentavos: 250_000,
    },
    CTX,
  );
  assert.equal(item.ok, true, JSON.stringify(item));

  const implantacao = adicionarItem(
    c.db,
    c.ctxFlex,
    {
      organizacao,
      propostaId: criada.propostaId,
      categoria: 'IMPLANTACAO',
      recorrencia: 'UNICA',
      descricao: 'Implantação e treinamento',
      valorUnitarioCentavos: 800_000,
    },
    CTX,
  );
  assert.equal(implantacao.ok, true, JSON.stringify(implantacao));

  return { propostaId: criada.propostaId, versaoId: criada.versaoId as string };
}

/** Proposta pronta e já enviada: o ponto de partida de toda decisão. */
async function propostaEnviada(c: Cenario, opcoes: Parameters<typeof propostaPronta>[1] = {}) {
  const alvo = propostaPronta(c, opcoes);
  const envio = await enviarProposta(
    c.db,
    c.ctxFlex,
    { organizacao: opcoes.organizacao ?? 'org_a', propostaId: alvo.propostaId },
    em(MAIS_TARDE),
  );
  assert.equal(envio.ok, true, JSON.stringify(envio));
  return alvo;
}

const status = (c: Cenario, propostaId: string) =>
  propostaDaEquipe(c.db, c.ctxFlex, propostaId, 'org_a')?.status;

// ---------------------------------------------------------------------------

describe('envio — congelar é o ato que torna a versão registro', () => {
  test('envia: congela a versão, marca autor e data, e leva a proposta a ENVIADA', async () => {
    const c = cenarioDuasEmpresas();
    comLead(c);
    const { propostaId, versaoId } = propostaPronta(c);

    const r = await enviarProposta(
      c.db,
      c.ctxFlex,
      { organizacao: 'org_a', propostaId },
      em(MAIS_TARDE),
    );
    assert.equal(r.ok, true, JSON.stringify(r));
    if (!r.ok) throw new Error('inalcançável');
    assert.equal(r.versaoId, versaoId);

    const versao = c.db.one<{
      congelada_em: string | null;
      enviada_em: string | null;
      enviada_por_user_id: string | null;
      enviada_por_nome: string | null;
      decisao: string | null;
    }>(
      `SELECT congelada_em, enviada_em, enviada_por_user_id, enviada_por_nome, decisao
         FROM proposta_versoes WHERE id = ?`,
      [versaoId],
    );
    assert.equal(versao?.congelada_em, MAIS_TARDE.toISOString());
    assert.equal(versao?.enviada_em, MAIS_TARDE.toISOString());
    assert.equal(versao?.enviada_por_user_id, 'usr_f');
    // O nome fica copiado: evidência de quem apresentou continua legível
    // depois de a pessoa sair da Flex.
    assert.equal(versao?.enviada_por_nome, 'Caio (Flex)');
    assert.equal(versao?.decisao, null);

    const proposta = propostaDaEquipe(c.db, c.ctxFlex, propostaId, 'org_a');
    assert.equal(proposta?.status, 'ENVIADA');
    assert.equal(proposta?.status_em, MAIS_TARDE.toISOString());
    c.db.close();
  });

  test('enviar não contrata, não libera acesso e não cria cobrança', async () => {
    const c = cenarioDuasEmpresas();
    comLead(c);
    const { propostaId } = propostaPronta(c);
    const antes = c.db.one<{ status: string }>('SELECT status FROM organizations WHERE id = ?', [
      'org_a',
    ]);

    await enviarProposta(c.db, c.ctxFlex, { organizacao: 'org_a', propostaId }, em(MAIS_TARDE));

    const depois = c.db.one<{ status: string }>('SELECT status FROM organizations WHERE id = ?', [
      'org_a',
    ]);
    assert.equal(depois?.status, antes?.status);
    const lead = c.db.one<{ status: string }>('SELECT status FROM leads WHERE id = ?', ['led_1']);
    assert.equal(lead?.status, 'NEGOCIACAO');
    // Nem contrato, nem assinatura, nem cobrança, nem acesso: enviar proposta
    // não é o passo que os cria. `contratos` passou a existir na tarefa 3.13,
    // então a conferência deixou de ser a ausência da tabela e virou a que
    // sempre importou — **nenhuma linha**. O que ainda não existe continua
    // conferido pela ausência.
    const tabelas = c.db
      .query<{ name: string }>("SELECT name FROM sqlite_master WHERE type = 'table'")
      .map((l) => l.name);
    const proibidas = ['contratos', 'contrato_versoes', 'aceites', 'assinaturas', 'faturas'];
    for (const proibida of [...proibidas, 'product_access']) {
      if (!tabelas.includes(proibida)) continue;
      assert.equal(
        c.db.one<{ n: number }>(`SELECT COUNT(*) AS n FROM ${proibida}`)?.n,
        0,
        `enviar proposta escreveu em ${proibida}: envio não contrata`,
      );
    }
    c.db.close();
  });

  test('versão com pendência de montagem não é enviada', async () => {
    const c = cenarioDuasEmpresas();
    comLead(c);
    // Proposta recém-criada: sem item, sem escopo, sem prazo, sem vencimento.
    const criada = criarProposta(
      c.db,
      c.ctxFlex,
      { organizacao: 'org_a', titulo: 'Só o título', leadId: 'led_1' },
      CTX,
    );
    assert.equal(criada.ok, true);
    if (!criada.ok) throw new Error('inalcançável');

    const r = await enviarProposta(
      c.db,
      c.ctxFlex,
      { organizacao: 'org_a', propostaId: criada.propostaId },
      em(MAIS_TARDE),
    );
    assert.deepEqual(r, { ok: false, motivo: 'montagem_pendente' });
    // Nada foi congelado: a versão continua editável.
    const versao = versaoAtual(c.db, c.ctxFlex, criada.propostaId, 'org_a');
    assert.equal(versao?.congelada_em, null);
    assert.equal(status(c, criada.propostaId), 'RASCUNHO');
    c.db.close();
  });

  test('versão já congelada não é enviada de novo', async () => {
    const c = cenarioDuasEmpresas();
    comLead(c);
    const { propostaId } = await propostaEnviada(c);

    const r = await enviarProposta(
      c.db,
      c.ctxFlex,
      { organizacao: 'org_a', propostaId },
      em(OUTRO_DIA),
    );
    assert.deepEqual(r, { ok: false, motivo: 'versao_congelada' });
    c.db.close();
  });

  test('depois do envio, condição e item não mudam mais', async () => {
    const c = cenarioDuasEmpresas();
    comLead(c);
    const { propostaId } = await propostaEnviada(c);

    const condicoes = definirCondicoes(
      c.db,
      c.ctxFlex,
      { organizacao: 'org_a', propostaId, prazoMeses: 36 },
      em(OUTRO_DIA),
    );
    assert.deepEqual(condicoes, { ok: false, motivo: 'versao_congelada' });

    const item = adicionarItem(
      c.db,
      c.ctxFlex,
      {
        organizacao: 'org_a',
        propostaId,
        categoria: 'MODULO',
        recorrencia: 'MENSAL',
        descricao: 'Módulo acrescentado por fora',
        valorUnitarioCentavos: 10_000,
      },
      em(OUTRO_DIA),
    );
    assert.deepEqual(item, { ok: false, motivo: 'versao_congelada' });
    c.db.close();
  });

  test('o envio deixa trilha com o par de valores do estado e com os totais', async () => {
    const c = cenarioDuasEmpresas();
    comLead(c);
    const { propostaId, versaoId } = await propostaEnviada(c);

    const daProposta = eventosDaEntidade(c.db, 'propostas', propostaId).filter(
      (e) => e.acao === ACAO_CICLO.enviada,
    );
    assert.equal(daProposta.length, 1);
    assert.equal(daProposta[0]?.campo, 'status');
    assert.equal(daProposta[0]?.valor_anterior, 'RASCUNHO');
    assert.equal(daProposta[0]?.valor_novo, 'ENVIADA');
    assert.equal(daProposta[0]?.ator_user_id, 'usr_f');
    assert.equal(daProposta[0]?.organization_id, 'org_a');
    assert.equal(daProposta[0]?.ocorrido_em, MAIS_TARDE.toISOString());

    const daVersao = eventosDaEntidade(c.db, 'proposta_versoes', versaoId).filter(
      (e) => e.acao === ACAO_CICLO.enviada,
    );
    // Um evento de contexto (com os totais) e uma linha por coluna alterada.
    const contexto = daVersao.filter((e) => e.campo === null);
    assert.equal(contexto.length, 1);
    const detalhe = JSON.parse(contexto[0]?.detalhe ?? '{}') as Record<string, unknown>;
    assert.equal(detalhe.numeroProposta, 'PROP-2026-0001');
    assert.equal(detalhe.numeroVersao, 1);
    assert.equal(detalhe.mensalCentavos, 250_000);
    assert.equal(detalhe.unicaCentavos, 800_000);
    assert.equal(detalhe.validaAte, '2026-12-31');

    // O par de valores das colunas que mudaram, que é o que a seção 8 cobra.
    const porCampo = new Map(daVersao.filter((e) => e.campo).map((e) => [e.campo, e]));
    for (const campo of ['congelada_em', 'enviada_em']) {
      const linha = porCampo.get(campo);
      assert.ok(linha, 'faltou trilha de ' + campo);
      assert.equal(linha.valor_anterior, null);
      assert.equal(linha.valor_novo, MAIS_TARDE.toISOString());
    }

    // E a versão aponta o evento que a congelou.
    const apontada = c.db.one('SELECT auditoria_id FROM proposta_versoes WHERE id = ?', [versaoId]);
    assert.equal(apontada?.auditoria_id, contexto[0]?.id);
    c.db.close();
  });
});

describe('decisão — aceite, recusa e expiração', () => {
  test('aceite registra desfecho, autor e data, e não libera nada', async () => {
    const c = cenarioDuasEmpresas();
    comLead(c);
    const { propostaId, versaoId } = await propostaEnviada(c);
    const antesDaEmpresa = c.db.one<{ status: string }>(
      'SELECT status FROM organizations WHERE id = ?',
      ['org_a'],
    );

    const r = registrarDecisaoDaProposta(
      c.db,
      c.ctxFlex,
      { organizacao: 'org_a', propostaId, decisao: 'ACEITA' },
      em(OUTRO_DIA),
    );
    assert.equal(r.ok, true, JSON.stringify(r));

    const versao = c.db.one<{
      decisao: string | null;
      decidida_em: string | null;
      decidida_por_user_id: string | null;
      decidida_por_nome: string | null;
      decisao_motivo: string | null;
    }>(
      `SELECT decisao, decidida_em, decidida_por_user_id, decidida_por_nome, decisao_motivo
         FROM proposta_versoes WHERE id = ?`,
      [versaoId],
    );
    assert.equal(versao?.decisao, 'ACEITA');
    assert.equal(versao?.decidida_em, OUTRO_DIA.toISOString());
    assert.equal(versao?.decidida_por_user_id, 'usr_f');
    assert.equal(versao?.decidida_por_nome, 'Caio (Flex)');
    assert.equal(versao?.decisao_motivo, null);
    assert.equal(status(c, propostaId), 'ACEITA');

    // A regra que não se negocia: aceite não é contratação nem liberação.
    const depoisDaEmpresa = c.db.one<{ status: string }>(
      'SELECT status FROM organizations WHERE id = ?',
      ['org_a'],
    );
    assert.equal(depoisDaEmpresa?.status, antesDaEmpresa?.status);
    const lead = c.db.one<{ status: string }>('SELECT status FROM leads WHERE id = ?', ['led_1']);
    assert.equal(lead?.status, 'NEGOCIACAO');
    c.db.close();
  });

  test('recusa sem motivo é recusada; com motivo, grava o motivo', async () => {
    const c = cenarioDuasEmpresas();
    comLead(c);
    const { propostaId, versaoId } = await propostaEnviada(c);

    const sem = registrarDecisaoDaProposta(
      c.db,
      c.ctxFlex,
      { organizacao: 'org_a', propostaId, decisao: 'RECUSADA', motivo: '   ' },
      em(OUTRO_DIA),
    );
    assert.deepEqual(sem, { ok: false, motivo: 'decisao_motivo_obrigatorio', campo: 'motivo' });
    assert.equal(status(c, propostaId), 'ENVIADA');

    const com = registrarDecisaoDaProposta(
      c.db,
      c.ctxFlex,
      {
        organizacao: 'org_a',
        propostaId,
        decisao: 'RECUSADA',
        motivo: 'Preço acima do orçamento aprovado para 2027.',
      },
      em(OUTRO_DIA),
    );
    assert.equal(com.ok, true, JSON.stringify(com));
    const versao = c.db.one<{ decisao: string; decisao_motivo: string }>(
      'SELECT decisao, decisao_motivo FROM proposta_versoes WHERE id = ?',
      [versaoId],
    );
    assert.equal(versao?.decisao, 'RECUSADA');
    assert.equal(versao?.decisao_motivo, 'Preço acima do orçamento aprovado para 2027.');
    assert.equal(status(c, propostaId), 'RECUSADA');
    c.db.close();
  });

  test('motivo acima do limite é recusado antes de tocar o banco', async () => {
    const c = cenarioDuasEmpresas();
    comLead(c);
    const { propostaId } = await propostaEnviada(c);

    const r = registrarDecisaoDaProposta(
      c.db,
      c.ctxFlex,
      {
        organizacao: 'org_a',
        propostaId,
        decisao: 'RECUSADA',
        motivo: 'x'.repeat(LIMITE_MOTIVO_DECISAO + 1),
      },
      em(OUTRO_DIA),
    );
    assert.deepEqual(r, { ok: false, motivo: 'texto_longo', campo: 'motivo' });
    assert.equal(status(c, propostaId), 'ENVIADA');
    c.db.close();
  });

  test('expirar exige validade vencida: proposta que ainda vale não expira', async () => {
    const c = cenarioDuasEmpresas();
    comLead(c);
    const { propostaId } = await propostaEnviada(c, { validaAte: '2026-12-31' });

    const r = registrarDecisaoDaProposta(
      c.db,
      c.ctxFlex,
      { organizacao: 'org_a', propostaId, decisao: 'EXPIRADA' },
      em(OUTRO_DIA),
    );
    assert.deepEqual(r, { ok: false, motivo: 'validade_nao_vencida', campo: 'decisao' });
    assert.equal(status(c, propostaId), 'ENVIADA');

    // No dia seguinte à validade, expira.
    const depois = registrarDecisaoDaProposta(
      c.db,
      c.ctxFlex,
      { organizacao: 'org_a', propostaId, decisao: 'EXPIRADA' },
      em(new Date('2027-01-02T10:00:00.000Z')),
    );
    assert.equal(depois.ok, true, JSON.stringify(depois));
    assert.equal(status(c, propostaId), 'EXPIRADA');
    c.db.close();
  });

  test('proposta sem validade nunca expira: o desfecho dela é recusa, com motivo', async () => {
    const c = cenarioDuasEmpresas();
    comLead(c);
    const { propostaId } = await propostaEnviada(c, { validaAte: null as unknown as string });

    const r = registrarDecisaoDaProposta(
      c.db,
      c.ctxFlex,
      { organizacao: 'org_a', propostaId, decisao: 'EXPIRADA' },
      em(new Date('2030-01-02T10:00:00.000Z')),
    );
    assert.deepEqual(r, { ok: false, motivo: 'validade_nao_vencida', campo: 'decisao' });
    c.db.close();
  });

  test('versão não enviada não recebe desfecho', () => {
    const c = cenarioDuasEmpresas();
    comLead(c);
    const { propostaId } = propostaPronta(c);

    const r = registrarDecisaoDaProposta(
      c.db,
      c.ctxFlex,
      { organizacao: 'org_a', propostaId, decisao: 'ACEITA' },
      em(MAIS_TARDE),
    );
    assert.deepEqual(r, { ok: false, motivo: 'versao_nao_enviada' });
    assert.equal(status(c, propostaId), 'RASCUNHO');
    c.db.close();
  });

  test('desfecho registrado não se reescreve', async () => {
    const c = cenarioDuasEmpresas();
    comLead(c);
    const { propostaId, versaoId } = await propostaEnviada(c);
    registrarDecisaoDaProposta(
      c.db,
      c.ctxFlex,
      { organizacao: 'org_a', propostaId, decisao: 'ACEITA' },
      em(OUTRO_DIA),
    );

    const r = registrarDecisaoDaProposta(
      c.db,
      c.ctxFlex,
      { organizacao: 'org_a', propostaId, decisao: 'RECUSADA', motivo: 'Mudamos de ideia' },
      em(new Date('2026-11-29T10:00:00.000Z')),
    );
    assert.deepEqual(r, { ok: false, motivo: 'decisao_ja_registrada' });
    const versao = c.db.one<{ decisao: string }>(
      'SELECT decisao FROM proposta_versoes WHERE id = ?',
      [versaoId],
    );
    assert.equal(versao?.decisao, 'ACEITA');
    assert.equal(status(c, propostaId), 'ACEITA');
    c.db.close();
  });

  test('desfecho fora do catálogo é recusado com motivo legível', async () => {
    const c = cenarioDuasEmpresas();
    comLead(c);
    const { propostaId } = await propostaEnviada(c);

    const r = registrarDecisaoDaProposta(
      c.db,
      c.ctxFlex,
      { organizacao: 'org_a', propostaId, decisao: 'GANHA' },
      em(OUTRO_DIA),
    );
    assert.deepEqual(r, { ok: false, motivo: 'decisao_invalida', campo: 'decisao' });
    c.db.close();
  });

  test('cada desfecho tem o seu verbo na trilha, com motivo no detalhe', async () => {
    const c = cenarioDuasEmpresas();
    comLead(c);
    const { propostaId, versaoId } = await propostaEnviada(c);
    registrarDecisaoDaProposta(
      c.db,
      c.ctxFlex,
      { organizacao: 'org_a', propostaId, decisao: 'RECUSADA', motivo: 'Preço' },
      em(OUTRO_DIA),
    );

    const daProposta = eventosDaEntidade(c.db, 'propostas', propostaId).filter(
      (e) => e.acao === ACAO_CICLO.recusada,
    );
    assert.equal(daProposta.length, 1);
    assert.equal(daProposta[0]?.valor_anterior, 'ENVIADA');
    assert.equal(daProposta[0]?.valor_novo, 'RECUSADA');

    const daVersao = eventosDaEntidade(c.db, 'proposta_versoes', versaoId).filter(
      (e) => e.acao === ACAO_CICLO.recusada,
    );
    const contextoDaVersao = daVersao.find((e) => e.campo === null);
    const detalhe = JSON.parse(contextoDaVersao?.detalhe ?? '{}') as Record<string, unknown>;
    assert.equal(detalhe.decisao, 'RECUSADA');
    assert.equal(detalhe.motivo, 'Preço');
    assert.equal(detalhe.numeroVersao, 1);

    // O motivo também entra como par de valores, e não só no detalhe: o
    // detalhe é truncado no mesmo limite do campo.
    const porCampo = new Map(daVersao.filter((e) => e.campo).map((e) => [e.campo, e]));
    assert.equal(porCampo.get('decisao')?.valor_anterior, null);
    assert.equal(porCampo.get('decisao')?.valor_novo, 'RECUSADA');
    assert.equal(porCampo.get('decisao_motivo')?.valor_novo, 'Preço');
    c.db.close();
  });

  test('dois passos no mesmo instante continuam ordenados', async () => {
    const c = cenarioDuasEmpresas();
    comLead(c);
    const { propostaId } = propostaPronta(c);

    // Mesmo relógio nas duas transições: o gatilho exige `status_em` crescente,
    // e a proposta respondida por telefone no mesmo minuto é caminho legítimo.
    const envio = await enviarProposta(c.db, c.ctxFlex, { organizacao: 'org_a', propostaId }, em(DEPOIS));
    assert.equal(envio.ok, true, JSON.stringify(envio));
    const aceite = registrarDecisaoDaProposta(
      c.db,
      c.ctxFlex,
      { organizacao: 'org_a', propostaId, decisao: 'ACEITA' },
      em(DEPOIS),
    );
    assert.equal(aceite.ok, true, JSON.stringify(aceite));
    assert.equal(status(c, propostaId), 'ACEITA');

    // O instante avançado vale para o ato inteiro: `status_em` não é um
    // contador que discorda de `decidida_em`, e a trilha fica na mesma hora.
    const proposta = propostaDaEquipe(c.db, c.ctxFlex, propostaId, 'org_a');
    const versao = versaoAtual(c.db, c.ctxFlex, propostaId, 'org_a');
    const decidida = c.db.one(
      'SELECT decidida_em FROM proposta_versoes WHERE id = ?',
      [versao?.id ?? ''],
    );
    assert.equal(proposta?.status_em, decidida?.decidida_em);
    assert.ok((proposta?.status_em ?? '') > (versao?.enviada_em ?? ''));
    const trilha = eventosDaEntidade(c.db, 'propostas', propostaId).filter(
      (e) => e.acao === ACAO_CICLO.aceita,
    );
    assert.equal(trilha[0]?.ocorrido_em, decidida?.decidida_em);
    c.db.close();
  });
});

describe('revisão — a versão seguinte, com o que a anterior dizia', () => {
  test('copia condições e itens, numera a seguinte e volta a RASCUNHO', async () => {
    const c = cenarioDuasEmpresas();
    comLead(c);
    const { propostaId, versaoId } = await propostaEnviada(c);
    registrarDecisaoDaProposta(
      c.db,
      c.ctxFlex,
      { organizacao: 'org_a', propostaId, decisao: 'RECUSADA', motivo: 'Preço' },
      em(OUTRO_DIA),
    );

    const r = abrirVersaoNova(
      c.db,
      c.ctxFlex,
      { organizacao: 'org_a', propostaId },
      em(new Date('2026-11-29T10:00:00.000Z')),
    );
    assert.equal(r.ok, true, JSON.stringify(r));
    if (!r.ok) throw new Error('inalcançável');
    assert.notEqual(r.versaoId, versaoId);

    const montagem = montagemDaProposta(c.db, c.ctxFlex, propostaId, 'org_a');
    assert.ok(montagem?.versao);
    assert.equal(montagem.versao.id, r.versaoId);
    assert.equal(montagem.versao.numero, 2);
    assert.equal(montagem.versao.congelada_em, null);
    assert.equal(montagem.versao.enviada_em, null);
    assert.equal(montagem.versao.decisao, null);
    // Condições herdadas, sem redigitação.
    assert.equal(montagem.versao.prazo_meses, 24);
    assert.equal(montagem.versao.fidelidade_meses, 12);
    assert.equal(montagem.versao.pagamento_dia_vencimento, 10);
    assert.ok(montagem.versao.escopo?.startsWith('Plataforma de leilões judiciais'));
    // Validade **não** é herdada: herdá-la faria a versão nova nascer vencida.
    assert.equal(montagem.versao.valida_ate, null);
    // Itens copiados, com ids novos e os mesmos valores.
    assert.equal(montagem.itens.length, 2);
    assert.equal(montagem.totais.mensalCentavos, 250_000);
    assert.equal(montagem.totais.unicaCentavos, 800_000);
    assert.equal(status(c, propostaId), 'RASCUNHO');
    c.db.close();
  });

  test('a versão anterior fica inteira, com a decisão e os itens dela', async () => {
    const c = cenarioDuasEmpresas();
    comLead(c);
    const { propostaId, versaoId } = await propostaEnviada(c);
    registrarDecisaoDaProposta(
      c.db,
      c.ctxFlex,
      { organizacao: 'org_a', propostaId, decisao: 'RECUSADA', motivo: 'Preço' },
      em(OUTRO_DIA),
    );
    abrirVersaoNova(
      c.db,
      c.ctxFlex,
      { organizacao: 'org_a', propostaId },
      em(new Date('2026-11-29T10:00:00.000Z')),
    );

    const anterior = c.db.one<{
      atual: number;
      decisao: string;
      decisao_motivo: string;
      congelada_em: string;
    }>('SELECT atual, decisao, decisao_motivo, congelada_em FROM proposta_versoes WHERE id = ?', [
      versaoId,
    ]);
    assert.equal(anterior?.atual, 0);
    assert.equal(anterior?.decisao, 'RECUSADA');
    assert.equal(anterior?.decisao_motivo, 'Preço');
    assert.equal(anterior?.congelada_em, MAIS_TARDE.toISOString());

    const itensDaAnterior = c.db.one<{ total: number }>(
      'SELECT COUNT(*) AS total FROM proposta_itens WHERE versao_id = ?',
      [versaoId],
    );
    assert.equal(itensDaAnterior?.total, 2);

    // Só uma versão atual, sempre.
    const versoesAtuais = c.db.one<{ total: number }>(
      'SELECT COUNT(*) AS total FROM proposta_versoes WHERE proposta_id = ? AND atual = 1',
      [propostaId],
    );
    assert.equal(versoesAtuais?.total, 1);
    c.db.close();
  });

  test('proposta aceita não se revisa: mudar o aceito é aditivo de contrato', async () => {
    const c = cenarioDuasEmpresas();
    comLead(c);
    const { propostaId } = await propostaEnviada(c);
    registrarDecisaoDaProposta(
      c.db,
      c.ctxFlex,
      { organizacao: 'org_a', propostaId, decisao: 'ACEITA' },
      em(OUTRO_DIA),
    );

    const r = abrirVersaoNova(
      c.db,
      c.ctxFlex,
      { organizacao: 'org_a', propostaId },
      em(new Date('2026-11-29T10:00:00.000Z')),
    );
    assert.deepEqual(r, { ok: false, motivo: 'proposta_aceita' });
    assert.equal(status(c, propostaId), 'ACEITA');
    c.db.close();
  });

  test('versão ainda aberta não se duplica', () => {
    const c = cenarioDuasEmpresas();
    comLead(c);
    const { propostaId } = propostaPronta(c);

    const r = abrirVersaoNova(
      c.db,
      c.ctxFlex,
      { organizacao: 'org_a', propostaId },
      em(MAIS_TARDE),
    );
    assert.deepEqual(r, { ok: false, motivo: 'versao_aberta_existente' });
    c.db.close();
  });

  test('revisar proposta enviada e ainda sem resposta vale: a negociação andou', async () => {
    const c = cenarioDuasEmpresas();
    comLead(c);
    const { propostaId } = await propostaEnviada(c);

    const r = abrirVersaoNova(
      c.db,
      c.ctxFlex,
      { organizacao: 'org_a', propostaId },
      em(OUTRO_DIA),
    );
    assert.equal(r.ok, true, JSON.stringify(r));
    assert.equal(status(c, propostaId), 'RASCUNHO');
    c.db.close();
  });

  test('a revisão deixa trilha com a versão de origem e os totais copiados', async () => {
    const c = cenarioDuasEmpresas();
    comLead(c);
    const { propostaId, versaoId } = await propostaEnviada(c);
    const r = abrirVersaoNova(
      c.db,
      c.ctxFlex,
      { organizacao: 'org_a', propostaId },
      em(OUTRO_DIA),
    );
    assert.equal(r.ok, true);
    if (!r.ok) throw new Error('inalcançável');

    const eventos = eventosDaEntidade(c.db, 'proposta_versoes', r.versaoId as string);
    const abertura = eventos.find((e) => e.acao === ACAO_CICLO.versaoAberta);
    assert.ok(abertura);
    const detalhe = JSON.parse(abertura.detalhe ?? '{}') as Record<string, unknown>;
    assert.equal(detalhe.copiadaDe, versaoId);
    assert.equal(detalhe.numeroAnterior, 1);
    assert.equal(detalhe.numeroVersao, 2);
    assert.equal(detalhe.itensCopiados, 2);
    assert.equal(detalhe.mensalCentavos, 250_000);

    const daProposta = eventosDaEntidade(c.db, 'propostas', propostaId).filter(
      (e) => e.acao === ACAO_CICLO.versaoAberta,
    );
    assert.equal(daProposta[0]?.valor_anterior, 'ENVIADA');
    assert.equal(daProposta[0]?.valor_novo, 'RASCUNHO');
    c.db.close();
  });
});

describe('alcance — empresa, permissão e papel', () => {
  test('sessão de empresa não movimenta o ciclo, nem o da própria proposta', async () => {
    const c = cenarioDuasEmpresas();
    comLead(c);
    const { propostaId } = await propostaEnviada(c);

    // Decidir proposta é ato da Flex: o aceite do cliente é a assinatura do
    // contrato (3.14). O escopo é conferido antes da permissão, então a recusa
    // não depende de qual permissão um papel de cliente venha a receber — e o
    // teste exige **este** erro, e não "um dos dois", para que a troca da
    // guarda por outra mais frouxa apareça aqui.
    for (const alvo of [c.ctxClienteA, c.ctxClienteB]) {
      assert.throws(
        () =>
          registrarDecisaoDaProposta(
            c.db,
            alvo,
            { organizacao: 'org_a', propostaId, decisao: 'ACEITA' },
            em(OUTRO_DIA),
          ),
        EscopoIncorretoError,
      );
      // `enviarProposta` é assíncrona desde a 3.12b: a guarda levanta na
      // promessa, e `assert.throws` não a veria. O erro exigido continua
      // sendo **este**, e não "um dos dois".
      await assert.rejects(
        () => enviarProposta(c.db, alvo, { organizacao: 'org_a', propostaId }, em(OUTRO_DIA)),
        EscopoIncorretoError,
      );
      assert.throws(
        () => abrirVersaoNova(c.db, alvo, { organizacao: 'org_a', propostaId }, em(OUTRO_DIA)),
        EscopoIncorretoError,
      );
    }
    assert.equal(status(c, propostaId), 'ENVIADA');
    c.db.close();
  });

  test('pedir a proposta da Alfa com a organização da Beta não acha nada', async () => {
    const c = cenarioDuasEmpresas();
    comLead(c);
    const { propostaId } = await propostaEnviada(c);

    const r = registrarDecisaoDaProposta(
      c.db,
      c.ctxFlex,
      { organizacao: 'org_b', propostaId, decisao: 'ACEITA' },
      em(OUTRO_DIA),
    );
    assert.deepEqual(r, { ok: false, motivo: 'proposta_inexistente' });
    assert.equal(status(c, propostaId), 'ENVIADA');
    c.db.close();
  });

  test('papel da Flex com proposta e sem preço não movimenta o ciclo', async () => {
    const c = cenarioDuasEmpresas();
    comLead(c);
    const { propostaId } = propostaPronta(c);
    // O papel comercial tem as três permissões; tirar só `preco.ler` dele é o
    // que isola a conferência de preço das outras duas. Sem isto, nenhum teste
    // falharia se `preco.ler` saísse de `PERMISSOES_EDITAR` (achado 11).
    c.db.run(
      "DELETE FROM role_permissions WHERE role_id = 'rol_comercial' AND permission_id = 'per_preco_ler'",
    );
    const comercial = ctxComPapel(c.db, 'COMERCIAL');

    await assert.rejects(
      () => enviarProposta(c.db, comercial, { organizacao: 'org_a', propostaId }, em(MAIS_TARDE)),
      PermissaoNegadaError,
    );
    for (const chamada of [
      () =>
        registrarDecisaoDaProposta(
          c.db,
          comercial,
          { organizacao: 'org_a', propostaId, decisao: 'ACEITA' },
          em(MAIS_TARDE),
        ),
      () => abrirVersaoNova(c.db, comercial, { organizacao: 'org_a', propostaId }, em(MAIS_TARDE)),
    ]) {
      assert.throws(chamada, PermissaoNegadaError);
    }
    assert.equal(status(c, propostaId), 'RASCUNHO');
    c.db.close();
  });

  test('o teto de versões recusa com motivo, e não com erro de banco', async () => {
    const c = cenarioDuasEmpresas();
    comLead(c);
    const { propostaId, versaoId } = await propostaEnviada(c);

    // Versões intermediárias escritas à mão: o que se exercita é o teto, e
    // montar cinquenta rodadas pelo caminho de verdade levaria minutos sem
    // medir nada a mais. Elas nascem fora da atual e abertas, que é o que os
    // gatilhos exigem de quem não é a versão corrente.
    for (let numero = 2; numero <= VERSOES_MAXIMAS_POR_PROPOSTA; numero += 1) {
      c.db.run(
        `INSERT INTO proposta_versoes
           (id, organization_id, proposta_id, numero, atual, criado_em, atualizado_em)
         VALUES (?, 'org_a', ?, ?, 0, ?, ?)`,
        [`pvs_teto_${numero}`, propostaId, numero, AGORA, AGORA],
      );
    }

    const r = abrirVersaoNova(
      c.db,
      c.ctxFlex,
      { organizacao: 'org_a', propostaId },
      em(OUTRO_DIA),
    );
    assert.deepEqual(r, { ok: false, motivo: 'versoes_demais' });
    // E a versão corrente continua sendo a que foi apresentada.
    assert.equal(versaoAtual(c.db, c.ctxFlex, propostaId, 'org_a')?.id, versaoId);
    c.db.close();
  });

  test('papel sem nenhuma das permissões não envia, não decide e não revisa', async () => {
    const c = cenarioDuasEmpresas();
    comLead(c);
    const { propostaId } = propostaPronta(c);
    const suporte = ctxComPapel(c.db, 'SUPORTE');

    await assert.rejects(
      () => enviarProposta(c.db, suporte, { organizacao: 'org_a', propostaId }, em(MAIS_TARDE)),
      PermissaoNegadaError,
    );
    for (const chamada of [
      () =>
        registrarDecisaoDaProposta(
          c.db,
          suporte,
          { organizacao: 'org_a', propostaId, decisao: 'ACEITA' },
          em(MAIS_TARDE),
        ),
      () => abrirVersaoNova(c.db, suporte, { organizacao: 'org_a', propostaId }, em(MAIS_TARDE)),
    ]) {
      assert.throws(chamada, PermissaoNegadaError);
    }
    assert.equal(status(c, propostaId), 'RASCUNHO');
    c.db.close();
  });
});

// ---------------------------------------------------------------------------
// O documento da versão apresentada (tarefa 3.12b, D-219)
// ---------------------------------------------------------------------------

describe('documento da versão apresentada', () => {
  /** As cinco colunas de evidência, como o banco as guarda. */
  const documentoDaLinha = (c: Cenario, versaoId: string) =>
    c.db.one<{
      documento_storage_chave: string | null;
      documento_storage_adaptador: string | null;
      documento_sha256: string | null;
      documento_tipo_mime: string | null;
      documento_gerado_em: string | null;
      congelada_em: string | null;
    }>(
      `SELECT documento_storage_chave, documento_storage_adaptador, documento_sha256,
              documento_tipo_mime, documento_gerado_em, congelada_em
         FROM proposta_versoes WHERE id = ?`,
      [versaoId],
    );

  test('o envio grava as cinco colunas, e o objeto está no armazenamento', async () => {
    const c = cenarioDuasEmpresas();
    comLead(c);
    const { propostaId, versaoId } = propostaPronta(c);

    const r = await enviarProposta(
      c.db,
      c.ctxFlex,
      { organizacao: 'org_a', propostaId },
      em(MAIS_TARDE),
    );
    assert.equal(r.ok, true, JSON.stringify(r));

    const linha = documentoDaLinha(c, versaoId);
    // A chave carrega o início do hash: duas tentativas da mesma versão não
    // disputam o mesmo nome de arquivo (achado 1 da revisão da 3.12b).
    assert.equal(
      linha?.documento_storage_chave,
      `organizacoes/org_a/propostas/${propostaId.toLowerCase()}/v1-${linha?.documento_sha256?.slice(
        0,
        16,
      )}.html`,
    );
    assert.equal(linha?.documento_storage_adaptador, 'local');
    assert.equal(linha?.documento_tipo_mime, 'text/html');
    assert.equal(linha?.documento_sha256?.length, 64);
    // O instante do documento é o do ato: duas marcas de tempo diferentes no
    // mesmo congelamento fariam a evidência duvidar de si.
    assert.equal(linha?.documento_gerado_em, linha?.congelada_em);

    // E o arquivo existe, com o conteúdo cujo hash foi gravado.
    const lido = await armazenamento.ler(linha!.documento_storage_chave!);
    assert.equal(lido.tipoMime, 'text/html');
    assert.equal(createHash('sha256').update(lido.conteudo).digest('hex'), linha?.documento_sha256);
    const html = new TextDecoder().decode(lido.conteudo);
    // O que o documento tem de provar: qual proposta, qual versão, de quem, e
    // os valores apresentados.
    const proposta = propostaDaEquipe(c.db, c.ctxFlex, propostaId, 'org_a');
    assert.ok(html.includes(proposta!.codigo), 'o número da proposta');
    assert.ok(html.includes('Versão 1'), 'o número da versão');
    assert.ok(html.includes('Alfa Leilões'), 'a empresa');
    assert.ok(html.includes('R$ 2.500,00'), 'a mensalidade');
    assert.ok(html.includes('R$ 8.000,00'), 'a implantação');
    assert.ok(html.includes('Caio (Flex)'), 'quem apresentou');
    c.db.close();
  });

  test('a nota interna não entra no documento, e o escopo sai escapado', async () => {
    const c = cenarioDuasEmpresas();
    comLead(c);
    const { propostaId, versaoId } = propostaPronta(c);

    const condicoes = definirCondicoes(
      c.db,
      c.ctxFlex,
      {
        organizacao: 'org_a',
        propostaId,
        escopo: 'Plataforma <script>alert(1)</script> & dois ambientes',
        notaInterna: 'Desconto aprovado por telefone, NAO MOSTRAR AO CLIENTE',
      },
      em(DEPOIS),
    );
    assert.equal(condicoes.ok, true, JSON.stringify(condicoes));

    const r = await enviarProposta(
      c.db,
      c.ctxFlex,
      { organizacao: 'org_a', propostaId },
      em(MAIS_TARDE),
    );
    assert.equal(r.ok, true, JSON.stringify(r));

    const chave = documentoDaLinha(c, versaoId)!.documento_storage_chave!;
    const html = new TextDecoder().decode((await armazenamento.ler(chave)).conteudo);
    // A nota interna não sai do Painel, e este arquivo é justamente o que sai.
    assert.equal(html.includes('NAO MOSTRAR AO CLIENTE'), false);
    // Texto livre da equipe entra escapado: sem isto o primeiro `<script>`
    // colado no escopo seria XSS armazenado no dia em que uma rota servir este
    // arquivo.
    assert.equal(html.includes('<script>alert(1)</script>'), false);
    assert.ok(html.includes('&lt;script&gt;alert(1)&lt;/script&gt;'));
    assert.ok(html.includes('&amp; dois ambientes'));
    c.db.close();
  });

  test('cada versão tem o seu documento, e a anterior continua com o dela', async () => {
    const c = cenarioDuasEmpresas();
    comLead(c);
    const { propostaId, versaoId } = await propostaEnviada(c);
    const primeiro = documentoDaLinha(c, versaoId);

    const revisao = abrirVersaoNova(
      c.db,
      c.ctxFlex,
      { organizacao: 'org_a', propostaId },
      em(OUTRO_DIA),
    );
    assert.equal(revisao.ok, true, JSON.stringify(revisao));
    if (!revisao.ok) throw new Error('inalcançável');
    const segundaId = revisao.versaoId!;

    // Versão aberta nasce sem documento: documento é de versão apresentada.
    assert.equal(documentoDaLinha(c, segundaId)?.documento_storage_chave, null);

    const envio = await enviarProposta(
      c.db,
      c.ctxFlex,
      { organizacao: 'org_a', propostaId },
      em(new Date('2026-11-29T10:00:00.000Z')),
    );
    assert.equal(envio.ok, true, JSON.stringify(envio));

    const segundo = documentoDaLinha(c, segundaId);
    assert.ok(
      segundo?.documento_storage_chave?.startsWith(
        `organizacoes/org_a/propostas/${propostaId.toLowerCase()}/v2-`,
      ),
    );
    // A da versão 1 ficou intacta: o histórico guarda o que cada rodada
    // apresentou, e não só a última.
    assert.deepEqual(documentoDaLinha(c, versaoId), primeiro);
    assert.notEqual(segundo?.documento_sha256, primeiro?.documento_sha256);
    assert.equal(await armazenamento.existe(primeiro!.documento_storage_chave!), true);
    c.db.close();
  });

  test('o documento da versão congelada não se reescreve', async () => {
    const c = cenarioDuasEmpresas();
    comLead(c);
    const { versaoId } = await propostaEnviada(c);

    // Pela porta dos fundos, que é onde a garantia tem de estar: o gatilho de
    // imutabilidade recusa, e é por isso que gerar o documento no congelamento
    // é "agora ou nunca" (D-219).
    assert.throws(
      () =>
        c.db.run('UPDATE proposta_versoes SET documento_sha256 = ? WHERE id = ?', [
          'f'.repeat(64),
          versaoId,
        ]),
      /congelada e imutavel/,
    );
    c.db.close();
  });

  test('montagem alterada entre o documento e o congelamento recusa o envio', async () => {
    const c = cenarioDuasEmpresas();
    comLead(c);
    const { propostaId, versaoId } = propostaPronta(c);

    // A janela real: a porta de armazenamento é assíncrona e a transação é
    // síncrona, então entre renderizar e congelar alguém pode mexer na versão.
    // O dublê encena exatamente isso, acrescentando um item durante a gravação.
    const intrometido = {
      ...armazenamento,
      async gravar(arquivo: Parameters<typeof armazenamento.gravar>[0]) {
        const item = adicionarItem(
          c.db,
          c.ctxFlex,
          {
            organizacao: 'org_a',
            propostaId,
            categoria: 'SERVICO',
            recorrencia: 'UNICA',
            descricao: 'Item que entrou depois do documento',
            valorUnitarioCentavos: 100_000,
          },
          em(DEPOIS),
        );
        assert.equal(item.ok, true, JSON.stringify(item));
        return armazenamento.gravar(arquivo);
      },
    };

    const r = await enviarProposta(
      c.db,
      c.ctxFlex,
      { organizacao: 'org_a', propostaId },
      { ...em(MAIS_TARDE), armazenamento: intrometido },
    );
    assert.deepEqual(r, { ok: false, motivo: 'montagem_mudou' });
    // Nada foi congelado: evidência errada é pior que evidência nenhuma.
    const linha = documentoDaLinha(c, versaoId);
    assert.equal(linha?.congelada_em, null);
    assert.equal(linha?.documento_storage_chave, null);
    assert.equal(status(c, propostaId), 'RASCUNHO');
    c.db.close();
  });

  test('a trilha do envio registra o hash do documento, e não a chave', async () => {
    const c = cenarioDuasEmpresas();
    comLead(c);
    const { propostaId, versaoId } = propostaPronta(c);
    await enviarProposta(c.db, c.ctxFlex, { organizacao: 'org_a', propostaId }, em(MAIS_TARDE));

    const sha = documentoDaLinha(c, versaoId)?.documento_sha256;
    const daVersao = eventosDaEntidade(c.db, 'proposta_versoes', versaoId);
    const evento = daVersao.find((e) => e.acao === ACAO_CICLO.enviada && e.detalhe);
    // No detalhe entra o início do hash: hexadecimal longo é redigido pelo
    // filtro de segredos, que não distingue hash de token.
    assert.ok(evento?.detalhe?.includes((sha ?? '').slice(0, 12)), 'o início do hash no detalhe');
    assert.equal(evento?.detalhe?.includes('[redigido]'), false);
    // A chave do objeto não entra: o nome `chave` é redigido, e o detalhe
    // guardaria `[redigido]` no lugar de informação.
    assert.equal(evento?.detalhe?.includes('organizacoes/org_a/propostas'), false);
    // E o par de valores da alteração anuncia o documento que passou a existir.
    const porCampo = new Map(daVersao.filter((e) => e.campo).map((e) => [e.campo, e]));
    assert.equal(porCampo.get('documento_sha256')?.valor_anterior, null);
    // E o valor completo está no par, que é a evidência que a seção 8 cobra.
    assert.equal(porCampo.get('documento_sha256')?.valor_novo, sha);
    assert.equal(sha?.length, 64);
    c.db.close();
  });
});

// ---------------------------------------------------------------------------
// A janela entre renderizar e congelar (D-222), caso a caso
// ---------------------------------------------------------------------------

describe('a janela entre o documento e o congelamento', () => {
  /**
   * Um armazenamento que executa `interferir` durante a gravação.
   *
   * É a encenação fiel da janela: a porta é assíncrona e a transação é
   * síncrona, então o que acontecer aqui acontece depois de o documento estar
   * renderizado e antes de a versão congelar.
   */
  const intrometido = (interferir: () => void) => ({
    ...armazenamento,
    async gravar(arquivo: Parameters<typeof armazenamento.gravar>[0]) {
      interferir();
      return armazenamento.gravar(arquivo);
    },
  });

  const enviarCom = (c: Cenario, propostaId: string, interferir: () => void) =>
    enviarProposta(
      c.db,
      c.ctxFlex,
      { organizacao: 'org_a', propostaId },
      { ...em(MAIS_TARDE), armazenamento: intrometido(interferir) },
    );

  const congelada = (c: Cenario, versaoId: string) =>
    c.db.one<{ congelada_em: string | null }>(
      'SELECT congelada_em FROM proposta_versoes WHERE id = ?',
      [versaoId],
    )?.congelada_em;

  test('condição alterada na janela recusa o envio', async () => {
    const c = cenarioDuasEmpresas();
    comLead(c);
    const { propostaId, versaoId } = propostaPronta(c);

    const r = await enviarCom(c, propostaId, () => {
      const alterada = definirCondicoes(
        c.db,
        c.ctxFlex,
        { organizacao: 'org_a', propostaId, escopo: 'Escopo trocado durante a gravação' },
        em(DEPOIS),
      );
      assert.equal(alterada.ok, true, JSON.stringify(alterada));
    });

    assert.deepEqual(r, { ok: false, motivo: 'montagem_mudou' });
    assert.equal(congelada(c, versaoId), null);
    c.db.close();
  });

  test('título alterado na janela recusa o envio', async () => {
    const c = cenarioDuasEmpresas();
    comLead(c);
    const { propostaId, versaoId } = propostaPronta(c);

    // O título entra no cabeçalho do documento e `atualizarProposta` não toca
    // `status_em`: sem o cabeçalho na impressão digital, a versão congelaria
    // com um documento imutável que diz outro nome.
    const r = await enviarCom(c, propostaId, () => {
      const alterada = atualizarProposta(
        c.db,
        c.ctxFlex,
        { organizacao: 'org_a', propostaId, titulo: 'Outro título, trocado na janela' },
        em(DEPOIS),
      );
      assert.equal(alterada.ok, true, JSON.stringify(alterada));
    });

    assert.deepEqual(r, { ok: false, motivo: 'montagem_mudou' });
    assert.equal(congelada(c, versaoId), null);
    c.db.close();
  });

  test('o nome da empresa alterado na janela recusa o envio', async () => {
    const c = cenarioDuasEmpresas();
    comLead(c);
    const { propostaId, versaoId } = propostaPronta(c);

    const r = await enviarCom(c, propostaId, () => {
      c.db.run("UPDATE organizations SET razao_social = 'Outra Razão Social Ltda' WHERE id = ?", [
        'org_a',
      ]);
    });

    assert.deepEqual(r, { ok: false, motivo: 'montagem_mudou' });
    assert.equal(congelada(c, versaoId), null);
    c.db.close();
  });

  test('dois envios simultâneos não sobrescrevem o documento do vencedor', async () => {
    const c = cenarioDuasEmpresas();
    comLead(c);
    const { propostaId, versaoId } = propostaPronta(c);

    // O documento da tentativa **vencedora**, gerado e gravado pelos mesmos
    // caminhos do envio, com outro instante — o que basta para o conteúdo, e
    // portanto o hash, diferirem.
    const montagem = montagemDaProposta(c.db, c.ctxFlex, propostaId, 'org_a', MAIS_TARDE)!;
    const vencedor = documentoDaVersao(
      {
        codigo: montagem.proposta.codigo,
        titulo: montagem.proposta.titulo,
        empresaNome: 'Alfa Leilões e Gestão Patrimonial Ltda',
        empresaCnpj: '11111111000191',
        versao: montagem.versao!,
        itens: montagem.itens,
        totais: montagem.totais,
        apresentadaPor: 'Outra pessoa',
      },
      OUTRO_DIA,
    );
    const chaveVencedora = chaveDaVersaoDeProposta({
      organizationId: 'org_a',
      propostaId,
      numero: 1,
      tipoMime: vencedor.tipoMime,
      sha256: vencedor.sha256,
    });
    await armazenamento.gravar({
      chave: chaveVencedora,
      conteudo: vencedor.conteudo,
      tipoMime: vencedor.tipoMime,
    });

    // A tentativa perdedora é a que está gravando quando a vencedora congela:
    // o `await` da porta é exatamente a janela em que isso cabe.
    let chavePerdedora = '';
    const r = await enviarProposta(
      c.db,
      c.ctxFlex,
      { organizacao: 'org_a', propostaId },
      {
        ...em(MAIS_TARDE),
        armazenamento: {
          ...armazenamento,
          async gravar(arquivo: Parameters<typeof armazenamento.gravar>[0]) {
            chavePerdedora = arquivo.chave;
            c.db.run(
              `UPDATE proposta_versoes
                  SET congelada_em = ?, enviada_em = ?, enviada_por_nome = 'Outra pessoa',
                      documento_storage_chave = ?, documento_storage_adaptador = 'local',
                      documento_sha256 = ?, documento_tipo_mime = ?,
                      documento_gerado_em = ?, atualizado_em = ?
                WHERE id = ?`,
              [
                OUTRO_DIA.toISOString(),
                OUTRO_DIA.toISOString(),
                chaveVencedora,
                vencedor.sha256,
                vencedor.tipoMime,
                vencedor.geradoEm,
                OUTRO_DIA.toISOString(),
                versaoId,
              ],
            );
            return armazenamento.gravar(arquivo);
          },
        },
      },
    );

    assert.deepEqual(r, { ok: false, motivo: 'versao_congelada' });
    // O que a perdedora gravou foi para outro nome, e o objeto que a coluna
    // imutável resume continua sendo o da vencedora, byte por byte. Com a
    // chave sem hash, a perdedora pousaria em cima dele e a coluna passaria a
    // provar um arquivo que não existe mais — sem correção possível.
    assert.notEqual(chavePerdedora, chaveVencedora);
    const guardado = await armazenamento.ler(chaveVencedora);
    assert.equal(
      createHash('sha256').update(guardado.conteudo).digest('hex'),
      vencedor.sha256,
    );
  });

  test('texto livre de item também sai escapado no documento', async () => {
    const c = cenarioDuasEmpresas();
    comLead(c);
    const { propostaId, versaoId } = propostaPronta(c);

    const item = adicionarItem(
      c.db,
      c.ctxFlex,
      {
        organizacao: 'org_a',
        propostaId,
        categoria: 'SERVICO',
        recorrencia: 'UNICA',
        descricao: '"><img src=x onerror=alert(1)>',
        detalhe: "Detalhe com 'aspas' & sinal <b>",
        valorUnitarioCentavos: 50_000,
      },
      em(DEPOIS),
    );
    assert.equal(item.ok, true, JSON.stringify(item));

    const r = await enviarProposta(
      c.db,
      c.ctxFlex,
      { organizacao: 'org_a', propostaId },
      em(MAIS_TARDE),
    );
    assert.equal(r.ok, true, JSON.stringify(r));

    const chave = c.db.one<{ documento_storage_chave: string }>(
      'SELECT documento_storage_chave FROM proposta_versoes WHERE id = ?',
      [versaoId],
    )!.documento_storage_chave;
    const html = new TextDecoder().decode((await armazenamento.ler(chave)).conteudo);
    assert.equal(html.includes('<img src=x'), false);
    assert.equal(html.includes('<b>'), false);
    assert.ok(html.includes('&lt;img src=x onerror=alert(1)&gt;'));
    assert.ok(html.includes('&#39;aspas&#39;'));
    c.db.close();
  });
});
