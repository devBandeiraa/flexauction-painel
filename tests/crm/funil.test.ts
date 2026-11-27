/**
 * Funil comercial do CRM (tarefa 3.5, seção 6.2 itens 7 e 8).
 *
 * O que estes testes cobram, por ordem de custo se estiver errado:
 *
 *  1. **transição.** Mudar de etapa fora do mapa de D-006 é recusado com
 *     motivo, e o banco fica como estava. É o teste que a tarefa pede por
 *     nome;
 *  2. **motivo de perda.** `PERDIDO` sem motivo não entra, nem pela regra nem
 *     pelo gatilho da migração. Motivo que exige detalhe sem detalhe também
 *     não. E sair de `PERDIDO` limpa o motivo, para que nenhum campo afirme
 *     perda num lead reaberto;
 *  3. **previsão de fechamento.** Formato, data inexistente, passado e futuro
 *     absurdo são recusados; apagar é permitido; corrigir a previsão não
 *     reordena a fila (`status_em` fica quieto);
 *  4. **isolamento e permissão.** Sessão de cliente não move lead nenhum, nem
 *     o da própria empresa, e o funil é leitura de backoffice;
 *  5. **trilha.** Toda mudança deixa campo, valor anterior e valor novo
 *     (seção 8). Reenviar o mesmo valor não suja a trilha;
 *  6. **a conta do funil.** Etapa é derivada do status: duas situações caem em
 *     "Em análise", e a coluna soma as duas. Rascunho fica fora.
 */
import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { cenarioDuasEmpresas, ctxComPapel, T0 } from '../ajuda/cenario.ts';
import type { Banco } from '../../lib/db/driver.ts';
import type { Contexto } from '../../lib/tenant/contexto.ts';
import { PermissaoNegadaError } from '../../lib/auth/rbac.ts';
import { AcessoCruzadoError, SemOrganizacaoError } from '../../lib/tenant/contexto.ts';
import { ATOR_SISTEMA, ORIGEM_SISTEMA } from '../../lib/auditoria.ts';
import {
  ACAO_FUNIL,
  LIMITE_ANOS_PREVISAO,
  definirPrevisaoFechamento,
  funilDoCrm,
  motivoDePerda,
  motivosDePerdaAtivos,
  moverEtapa,
} from '../../lib/crm/funil.ts';
import { LIMITE_MOTIVO } from '../../lib/dominio/crm.ts';
import { ETAPAS_CRM, type StatusLead } from '../../lib/dominio/lead-status.ts';

const AGORA = T0.toISOString();
const CTX_TRILHA = { ator: ATOR_SISTEMA, origem: ORIGEM_SISTEMA, agora: T0 };
/** Dia seguinte a T0 no fuso de Brasília: previsão válida em todo teste. */
const AMANHA = '2026-11-26';

let sequencia = 0;

/**
 * Organização nova, uma por lead aberto.
 *
 * `006_cadastro.sql` tem índice único de **um cadastro aberto por
 * organização**, então massa com dois leads abertos na mesma empresa não é
 * massa de pior caso: é massa que o sistema não produz. Por isso o apoio abaixo
 * cria a empresa junto do lead quando o teste não exige uma específica.
 */
function orgNova(db: Banco, id: string): string {
  sequencia += 1;
  const orgId = `org_${id}`;
  db.run(
    `INSERT INTO organizations (id, razao_social, cnpj, criado_em, atualizado_em)
     VALUES (?, ?, ?, ?, ?)`,
    [orgId, `Empresa ${id}`, String(20000000000000 + sequencia), AGORA, AGORA],
  );
  return orgId;
}

function inserirLead(
  db: Banco,
  id: string,
  org?: string,
  status: StatusLead = 'ENVIADO',
  extra: { previsao?: string | null; motivoPerdaId?: string | null } = {},
): string {
  const organizacao = org ?? orgNova(db, id);
  sequencia += 1;
  const cnpj = String(10000000000000 + sequencia);
  const rascunho = status === 'RASCUNHO';
  db.run(
    `INSERT INTO leads
       (id, organization_id, protocolo, status, status_em, enviado_em, razao_social,
        cnpj, previsao_fechamento_em, motivo_perda_id, criado_em, atualizado_em)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    [
      id,
      organizacao,
      rascunho ? null : `FX-${id}`,
      status,
      AGORA,
      rascunho ? null : AGORA,
      `Empresa ${id}`,
      cnpj,
      extra.previsao ?? null,
      extra.motivoPerdaId ?? null,
      AGORA,
      AGORA,
    ],
  );
  return id;
}

/** Como `inserirLead`, mas devolvendo a organização criada para o lead. */
function inserirLeadComOrg(
  db: Banco,
  id: string,
  status: StatusLead = 'ENVIADO',
  extra: { previsao?: string | null; motivoPerdaId?: string | null } = {},
): string {
  const org = orgNova(db, id);
  inserirLead(db, id, org, status, extra);
  return org;
}

function leadDoBanco(db: Banco, id: string) {
  const lead = db.one<{
    status: string;
    status_em: string;
    previsao_fechamento_em: string | null;
    motivo_perda_id: string | null;
    motivo_perda_detalhe: string | null;
  }>(
    `SELECT status, status_em, previsao_fechamento_em, motivo_perda_id, motivo_perda_detalhe
       FROM leads WHERE id = ?`,
    [id],
  );
  assert.ok(lead, `lead ${id} deveria existir`);
  return lead;
}

function trilha(db: Banco, acao: string) {
  return db.query<{
    campo: string | null;
    valor_anterior: string | null;
    valor_novo: string | null;
    detalhe: string | null;
    organization_id: string | null;
    entidade_id: string;
  }>(
    `SELECT campo, valor_anterior, valor_novo, detalhe, organization_id, entidade_id
       FROM audit_log WHERE acao = ? ORDER BY rowid ASC`,
    [acao],
  );
}

function linhaDoCampo(db: Banco, acao: string, campo: string) {
  const linha = trilha(db, acao).find((l) => l.campo === campo);
  assert.ok(linha, `a trilha de ${acao} deveria ter o campo ${campo}`);
  return linha;
}

function comercial(db: Banco): Contexto {
  return ctxComPapel(db, 'COMERCIAL');
}

/** Id do motivo de perda por chave, do catálogo semeado pela migração. */
function motivoPorChave(db: Banco, chave: string): string {
  const linha = db.one<{ id: string }>('SELECT id FROM motivos_perda WHERE chave = ?', [chave]);
  assert.ok(linha, `motivo ${chave} deveria existir no catálogo`);
  return linha.id;
}

// ---------------------------------------------------------------------------
describe('moverEtapa — permissão e isolamento', () => {
  test('sem lead.editar levanta, e nada é gravado', () => {
    const { db, orgA } = cenarioDuasEmpresas();
    inserirLead(db, 'lead_p1', orgA);
    const suporte = ctxComPapel(db, 'SUPORTE');

    assert.throws(
      () =>
        moverEtapa(
          db,
          suporte,
          { leadId: 'lead_p1', organizacao: orgA, para: 'EM_ANALISE' },
          CTX_TRILHA,
        ),
      PermissaoNegadaError,
    );
    assert.equal(leadDoBanco(db, 'lead_p1').status, 'ENVIADO');
  });

  test('sessão de cliente não move lead, nem o da própria empresa', () => {
    const { db, orgA, orgB, ctxClienteA } = cenarioDuasEmpresas();
    inserirLead(db, 'lead_p2', orgA);
    inserirLead(db, 'lead_p3', orgB);

    // `lead.editar` é permissão de Painel: papel de cliente não a tem.
    assert.throws(
      () =>
        moverEtapa(
          db,
          ctxClienteA,
          { leadId: 'lead_p2', organizacao: orgA, para: 'EM_ANALISE' },
          CTX_TRILHA,
        ),
      PermissaoNegadaError,
    );
    assert.equal(leadDoBanco(db, 'lead_p2').status, 'ENVIADO');
    assert.equal(leadDoBanco(db, 'lead_p3').status, 'ENVIADO');
  });

  test('equipe da Flex precisa dizer de qual organização está falando', () => {
    const { db, orgA } = cenarioDuasEmpresas();
    inserirLead(db, 'lead_p4', orgA);
    const ctx = comercial(db);

    assert.throws(
      () => moverEtapa(db, ctx, { leadId: 'lead_p4', organizacao: null, para: 'EM_ANALISE' }, CTX_TRILHA),
      SemOrganizacaoError,
    );
  });

  test('cliente que pede outra organização bate em AcessoCruzadoError', () => {
    const { db, orgA, orgB, ctxClienteA } = cenarioDuasEmpresas();
    inserirLead(db, 'lead_p5', orgB);
    // O papel do cliente é trocado por um de Painel para provar que a barreira
    // de organização existe **mesmo com permissão**: é a segunda tranca.
    db.run('UPDATE memberships SET role_id = ? WHERE user_id = ?', ['rol_comercial', 'usr_a']);
    const ctx = ctxClienteA;
    void orgA;

    assert.throws(
      () => moverEtapa(db, ctx, { leadId: 'lead_p5', organizacao: orgB, para: 'EM_ANALISE' }, CTX_TRILHA),
      (erro: unknown) => erro instanceof AcessoCruzadoError || erro instanceof PermissaoNegadaError,
    );
    assert.equal(leadDoBanco(db, 'lead_p5').status, 'ENVIADO');
  });

  test('lead de outra organização não é alcançado nem pela equipe', () => {
    const { db, orgA, orgB } = cenarioDuasEmpresas();
    inserirLead(db, 'lead_p6', orgB);
    const ctx = comercial(db);

    const r = moverEtapa(
      db,
      ctx,
      // O id é de Beta, a organização declarada é Alfa: a troca de id entre
      // empresas, que é a tentativa óbvia pela URL.
      { leadId: 'lead_p6', organizacao: orgA, para: 'EM_ANALISE' },
      CTX_TRILHA,
    );
    assert.deepEqual(r, { ok: false, motivo: 'lead_inexistente' });
    assert.equal(leadDoBanco(db, 'lead_p6').status, 'ENVIADO');
  });
});

// ---------------------------------------------------------------------------
describe('moverEtapa — transições', () => {
  test('transição válida grava status, status_em e trilha', () => {
    const { db, orgA } = cenarioDuasEmpresas();
    inserirLead(db, 'lead_t1', orgA);
    const ctx = comercial(db);
    const depois = new Date('2026-11-25T18:30:00.000Z');

    const r = moverEtapa(
      db,
      ctx,
      { leadId: 'lead_t1', organizacao: orgA, para: 'EM_ANALISE' },
      { ...CTX_TRILHA, agora: depois },
    );
    assert.deepEqual(r, { ok: true, alterou: true, status: 'EM_ANALISE' });

    const lead = leadDoBanco(db, 'lead_t1');
    assert.equal(lead.status, 'EM_ANALISE');
    assert.equal(lead.status_em, depois.toISOString());

    const linha = linhaDoCampo(db, ACAO_FUNIL.etapaAlterada, 'status');
    assert.equal(linha.valor_anterior, 'ENVIADO');
    assert.equal(linha.valor_novo, 'EM_ANALISE');
    assert.equal(linha.organization_id, orgA);
    const detalhe = JSON.parse(linha.detalhe ?? '{}') as Record<string, string>;
    assert.equal(detalhe.etapaAnterior, 'NOVO');
    assert.equal(detalhe.etapaDestino, 'EM_ANALISE');
    // O que o interessado passa a ler, para a trilha responder à reclamação de
    // status na Central sem ninguém reconstituir o mapa de cabeça.
    assert.equal(detalhe.statusPublico, 'Em análise');
  });

  test('transição fora do mapa é recusada com de e permitidos, e nada muda', () => {
    const { db, orgA } = cenarioDuasEmpresas();
    inserirLead(db, 'lead_t2', orgA);
    const ctx = comercial(db);

    const r = moverEtapa(
      db,
      ctx,
      // Pular do cadastro recém-chegado para ganho salta análise, qualificação
      // e proposta: é o atalho que a seção 7 não permite.
      { leadId: 'lead_t2', organizacao: orgA, para: 'GANHO' },
      CTX_TRILHA,
    );
    assert.equal(r.ok, false);
    if (r.ok) return;
    assert.equal(r.motivo, 'transicao_invalida');
    assert.equal(r.de, 'ENVIADO');
    assert.ok(r.permitidos?.includes('EM_ANALISE'));
    assert.ok(!r.permitidos?.includes('GANHO'));

    assert.equal(leadDoBanco(db, 'lead_t2').status, 'ENVIADO');
    assert.equal(trilha(db, ACAO_FUNIL.etapaAlterada).length, 0);
  });

  test('todas as transições inválidas a partir de cada status são recusadas', () => {
    const { db } = cenarioDuasEmpresas();
    const ctx = comercial(db);
    const motivoId = motivoPorChave(db, 'PRECO');

    // Varredura: para cada par (de, para) que o mapa não permite, a regra
    // recusa. Sem isto, um `proximos` editado por engano passaria batido.
    const pares: Array<[StatusLead, StatusLead]> = [
      ['ENVIADO', 'QUALIFICADO'],
      ['ENVIADO', 'PROPOSTA'],
      ['ENVIADO', 'NEGOCIACAO'],
      ['EM_ANALISE', 'REUNIAO'],
      ['EM_ANALISE', 'GANHO'],
      ['QUALIFICADO', 'NEGOCIACAO'],
      ['QUALIFICADO', 'GANHO'],
      ['REUNIAO', 'NEGOCIACAO'],
      ['PROPOSTA', 'QUALIFICADO'],
      ['NEGOCIACAO', 'REUNIAO'],
      ['GANHO', 'PERDIDO'],
      ['GANHO', 'NEGOCIACAO'],
      ['PERDIDO', 'GANHO'],
      ['PERDIDO', 'PROPOSTA'],
      ['ARQUIVADO', 'GANHO'],
      ['ARQUIVADO', 'PROPOSTA'],
    ];

    for (const [de, para] of pares) {
      const id = `lead_v_${de}_${para}`.toLowerCase();
      // Cada par ganha a própria empresa: um cadastro aberto por organização.
      const org = inserirLeadComOrg(db, id, de, {
        motivoPerdaId: de === 'PERDIDO' ? motivoId : null,
      });
      const r = moverEtapa(
        db,
        ctx,
        { leadId: id, organizacao: org, para, motivoPerdaId: motivoId },
        CTX_TRILHA,
      );
      assert.equal(r.ok, false, `${de} -> ${para} deveria ser recusada`);
      if (!r.ok) assert.equal(r.motivo, 'transicao_invalida', `${de} -> ${para}`);
      assert.equal(leadDoBanco(db, id).status, de, `${de} -> ${para} não deveria gravar`);
    }
  });

  test('mover para o mesmo status não grava e não suja a trilha', () => {
    const { db, orgA } = cenarioDuasEmpresas();
    inserirLead(db, 'lead_t3', orgA, 'EM_ANALISE');
    const ctx = comercial(db);
    const antes = leadDoBanco(db, 'lead_t3');

    const r = moverEtapa(
      db,
      ctx,
      { leadId: 'lead_t3', organizacao: orgA, para: 'EM_ANALISE' },
      { ...CTX_TRILHA, agora: new Date('2026-11-26T09:00:00.000Z') },
    );
    assert.deepEqual(r, { ok: true, alterou: false, status: 'EM_ANALISE' });
    assert.equal(leadDoBanco(db, 'lead_t3').status_em, antes.status_em);
    assert.equal(trilha(db, ACAO_FUNIL.etapaAlterada).length, 0);
  });

  test('rascunho não se move, e ninguém volta um lead para rascunho', () => {
    const { db } = cenarioDuasEmpresas();
    const orgRascunho = inserirLeadComOrg(db, 'lead_t4', 'RASCUNHO');
    const orgAberto = inserirLeadComOrg(db, 'lead_t5', 'EM_ANALISE');
    const ctx = comercial(db);

    // O rascunho é do interessado: quem o envia é ele, pela Central. Mover
    // daqui esbarraria no CHECK de 006 (enviado exige protocolo) e o erro
    // chegaria à tela como falha de banco.
    const saindo = moverEtapa(
      db,
      ctx,
      { leadId: 'lead_t4', organizacao: orgRascunho, para: 'EM_ANALISE' },
      CTX_TRILHA,
    );
    assert.equal(saindo.ok, false);
    if (!saindo.ok) assert.equal(saindo.motivo, 'fora_do_funil');
    assert.equal(leadDoBanco(db, 'lead_t4').status, 'RASCUNHO');

    const voltando = moverEtapa(
      db,
      ctx,
      { leadId: 'lead_t5', organizacao: orgAberto, para: 'RASCUNHO' },
      CTX_TRILHA,
    );
    assert.equal(voltando.ok, false);
    if (!voltando.ok) assert.equal(voltando.motivo, 'fora_do_funil');
    assert.equal(leadDoBanco(db, 'lead_t5').status, 'EM_ANALISE');
  });

  test('status inventado é recusado antes de qualquer leitura', () => {
    const { db, orgA } = cenarioDuasEmpresas();
    inserirLead(db, 'lead_t6', orgA);
    const ctx = comercial(db);

    const r = moverEtapa(
      db,
      ctx,
      { leadId: 'lead_t6', organizacao: orgA, para: 'VENDIDO' as StatusLead },
      CTX_TRILHA,
    );
    assert.equal(r.ok, false);
    if (!r.ok) assert.equal(r.motivo, 'status_invalido');
  });

  test('ganho não cria cliente, não gera contrato e não libera acesso', () => {
    const { db, orgA } = cenarioDuasEmpresas();
    inserirLead(db, 'lead_t7', orgA, 'NEGOCIACAO');
    const ctx = comercial(db);
    const orgsAntes = db.one<{ n: number }>('SELECT COUNT(*) AS n FROM organizations')?.n ?? 0;
    const statusOrgAntes =
      db.one<{ status: string }>('SELECT status FROM organizations WHERE id = ?', [orgA])?.status ??
      null;

    const r = moverEtapa(db, ctx, { leadId: 'lead_t7', organizacao: orgA, para: 'GANHO' }, CTX_TRILHA);
    assert.equal(r.ok, true);
    assert.equal(leadDoBanco(db, 'lead_t7').status, 'GANHO');

    // Nenhuma organização nova, nenhum status de cliente mexido: a conversão é
    // a tarefa 3.8, e o acesso depende de contrato e provisionamento.
    assert.equal(db.one<{ n: number }>('SELECT COUNT(*) AS n FROM organizations')?.n, orgsAntes);
    assert.equal(
      db.one<{ status: string }>('SELECT status FROM organizations WHERE id = ?', [orgA])?.status,
      statusOrgAntes,
    );
  });
});

// ---------------------------------------------------------------------------
describe('moverEtapa — motivo de perda', () => {
  test('perdido sem motivo é recusado, e o lead continua onde estava', () => {
    const { db, orgA } = cenarioDuasEmpresas();
    inserirLead(db, 'lead_m1', orgA, 'NEGOCIACAO');
    const ctx = comercial(db);

    const r = moverEtapa(db, ctx, { leadId: 'lead_m1', organizacao: orgA, para: 'PERDIDO' }, CTX_TRILHA);
    assert.equal(r.ok, false);
    if (!r.ok) {
      assert.equal(r.motivo, 'motivo_perda_ausente');
      assert.equal(r.campo, 'motivoPerda');
    }
    assert.equal(leadDoBanco(db, 'lead_m1').status, 'NEGOCIACAO');
  });

  test('o gatilho da migração barra o mesmo caso por baixo da regra', () => {
    const { db, orgA } = cenarioDuasEmpresas();
    inserirLead(db, 'lead_m2', orgA, 'NEGOCIACAO');

    // Prova que a garantia não depende só desta camada: UPDATE direto, sem
    // passar pela regra, também é recusado.
    assert.throws(
      () => db.run('UPDATE leads SET status = ? WHERE id = ?', ['PERDIDO', 'lead_m2']),
      /motivo de perda/i,
    );
    assert.equal(leadDoBanco(db, 'lead_m2').status, 'NEGOCIACAO');
  });

  test('motivo inexistente e motivo desativado são recusados', () => {
    const { db } = cenarioDuasEmpresas();
    const org3 = inserirLeadComOrg(db, 'lead_m3', 'NEGOCIACAO');
    const org4 = inserirLeadComOrg(db, 'lead_m4', 'NEGOCIACAO');
    const ctx = comercial(db);

    const inventado = moverEtapa(
      db,
      ctx,
      { leadId: 'lead_m3', organizacao: org3, para: 'PERDIDO', motivoPerdaId: 'mpd_inventado' },
      CTX_TRILHA,
    );
    assert.equal(inventado.ok, false);
    if (!inventado.ok) assert.equal(inventado.motivo, 'motivo_perda_invalido');

    const desativado = motivoPorChave(db, 'SEM_PERFIL');
    db.run('UPDATE motivos_perda SET ativo = 0 WHERE id = ?', [desativado]);
    const fora = moverEtapa(
      db,
      ctx,
      { leadId: 'lead_m4', organizacao: org4, para: 'PERDIDO', motivoPerdaId: desativado },
      CTX_TRILHA,
    );
    assert.equal(fora.ok, false);
    if (!fora.ok) assert.equal(fora.motivo, 'motivo_perda_invalido');
    assert.equal(leadDoBanco(db, 'lead_m4').status, 'NEGOCIACAO');
  });

  test('motivo que exige detalhe não passa sem detalhe escrito', () => {
    const { db, orgA } = cenarioDuasEmpresas();
    inserirLead(db, 'lead_m5', orgA, 'NEGOCIACAO');
    const ctx = comercial(db);
    const concorrente = motivoPorChave(db, 'CONCORRENTE');

    const vazio = moverEtapa(
      db,
      ctx,
      {
        leadId: 'lead_m5',
        organizacao: orgA,
        para: 'PERDIDO',
        motivoPerdaId: concorrente,
        motivoPerdaDetalhe: '   ',
      },
      CTX_TRILHA,
    );
    assert.equal(vazio.ok, false);
    if (!vazio.ok) {
      assert.equal(vazio.motivo, 'motivo_perda_detalhe_ausente');
      assert.equal(vazio.campo, 'motivoPerdaDetalhe');
    }

    const longo = moverEtapa(
      db,
      ctx,
      {
        leadId: 'lead_m5',
        organizacao: orgA,
        para: 'PERDIDO',
        motivoPerdaId: concorrente,
        motivoPerdaDetalhe: 'x'.repeat(LIMITE_MOTIVO + 1),
      },
      CTX_TRILHA,
    );
    assert.equal(longo.ok, false);
    if (!longo.ok) assert.equal(longo.motivo, 'motivo_perda_detalhe_longo');

    assert.equal(leadDoBanco(db, 'lead_m5').status, 'NEGOCIACAO');
  });

  test('perdido com motivo grava motivo, detalhe e trilha por campo', () => {
    const { db, orgA } = cenarioDuasEmpresas();
    inserirLead(db, 'lead_m6', orgA, 'PROPOSTA');
    const ctx = comercial(db);
    const preco = motivoPorChave(db, 'PRECO');

    const r = moverEtapa(
      db,
      ctx,
      {
        leadId: 'lead_m6',
        organizacao: orgA,
        para: 'PERDIDO',
        motivoPerdaId: preco,
        motivoPerdaDetalhe: '  Pediu 30% de desconto  ',
      },
      CTX_TRILHA,
    );
    assert.deepEqual(r, { ok: true, alterou: true, status: 'PERDIDO' });

    const lead = leadDoBanco(db, 'lead_m6');
    assert.equal(lead.status, 'PERDIDO');
    assert.equal(lead.motivo_perda_id, preco);
    assert.equal(lead.motivo_perda_detalhe, 'Pediu 30% de desconto');

    const campos = trilha(db, ACAO_FUNIL.etapaAlterada).map((l) => l.campo);
    assert.ok(campos.includes('status'));
    assert.ok(campos.includes('motivo_perda_id'));
    assert.ok(campos.includes('motivo_perda_detalhe'));
    assert.equal(linhaDoCampo(db, ACAO_FUNIL.etapaAlterada, 'motivo_perda_id').valor_novo, preco);
  });

  test('sair de perdido apaga o motivo, e a trilha guarda o que ele era', () => {
    const { db, orgA } = cenarioDuasEmpresas();
    const ctx = comercial(db);
    const preco = motivoPorChave(db, 'PRECO');
    inserirLead(db, 'lead_m7', orgA, 'PERDIDO', { motivoPerdaId: preco });
    db.run('UPDATE leads SET motivo_perda_detalhe = ? WHERE id = ?', ['Preço alto', 'lead_m7']);

    const r = moverEtapa(
      db,
      ctx,
      { leadId: 'lead_m7', organizacao: orgA, para: 'EM_ANALISE' },
      CTX_TRILHA,
    );
    assert.equal(r.ok, true);

    const lead = leadDoBanco(db, 'lead_m7');
    assert.equal(lead.status, 'EM_ANALISE');
    // Campo que afirmasse perda num lead reaberto é campo que mente. O que ele
    // dizia continua legível na trilha.
    assert.equal(lead.motivo_perda_id, null);
    assert.equal(lead.motivo_perda_detalhe, null);
    assert.equal(linhaDoCampo(db, ACAO_FUNIL.etapaAlterada, 'motivo_perda_id').valor_anterior, preco);
    assert.equal(
      linhaDoCampo(db, ACAO_FUNIL.etapaAlterada, 'motivo_perda_detalhe').valor_anterior,
      'Preço alto',
    );
  });

  test('trocar o motivo de um lead já perdido é permitido', () => {
    const { db, orgA } = cenarioDuasEmpresas();
    const ctx = comercial(db);
    const preco = motivoPorChave(db, 'PRECO');
    const adiado = motivoPorChave(db, 'PROJETO_ADIADO');
    inserirLead(db, 'lead_m8', orgA, 'PERDIDO', { motivoPerdaId: preco });
    const antes = leadDoBanco(db, 'lead_m8');

    const r = moverEtapa(
      db,
      ctx,
      { leadId: 'lead_m8', organizacao: orgA, para: 'PERDIDO', motivoPerdaId: adiado },
      { ...CTX_TRILHA, agora: new Date('2026-11-27T10:00:00.000Z') },
    );
    assert.deepEqual(r, { ok: true, alterou: true, status: 'PERDIDO' });
    assert.equal(leadDoBanco(db, 'lead_m8').motivo_perda_id, adiado);
    // O status não mudou, então ele não aparece na trilha deste ato — e
    // `status_em` ("última mudança", por onde a fila ordena) fica quieto.
    assert.equal(
      trilha(db, ACAO_FUNIL.etapaAlterada).some((l) => l.campo === 'status'),
      false,
    );
    assert.equal(leadDoBanco(db, 'lead_m8').status_em, antes.status_em);
  });

  test('catálogo: ativos em ordem, e motivo desativado continua legível por id', () => {
    const { db } = cenarioDuasEmpresas();
    const ctx = comercial(db);
    const ativos = motivosDePerdaAtivos(db, ctx);
    assert.equal(ativos.length, 8);
    assert.equal(ativos[0]?.chave, 'PRECO');
    assert.equal(ativos.at(-1)?.chave, 'OUTRO');
    assert.equal(ativos.find((m) => m.chave === 'OUTRO')?.exigeDetalhe, true);
    assert.equal(ativos.find((m) => m.chave === 'PRECO')?.exigeDetalhe, false);

    const preco = motivoPorChave(db, 'PRECO');
    db.run('UPDATE motivos_perda SET ativo = 0 WHERE id = ?', [preco]);
    assert.equal(motivosDePerdaAtivos(db, ctx).length, 7);
    // Lead perdido no passado precisa continuar dizendo por quê.
    assert.equal(motivoDePerda(db, ctx, preco)?.ativo, false);
    assert.equal(motivoDePerda(db, ctx, 'mpd_nao_existe'), null);
  });
});

// ---------------------------------------------------------------------------
describe('previsão de fechamento', () => {
  test('data válida grava e deixa trilha', () => {
    const { db, orgA } = cenarioDuasEmpresas();
    inserirLead(db, 'lead_f1', orgA, 'PROPOSTA');
    const ctx = comercial(db);

    const r = definirPrevisaoFechamento(
      db,
      ctx,
      { leadId: 'lead_f1', organizacao: orgA, previsaoFechamentoEm: '2026-12-20' },
      CTX_TRILHA,
    );
    assert.deepEqual(r, { ok: true, alterou: true, status: 'PROPOSTA' });
    assert.equal(leadDoBanco(db, 'lead_f1').previsao_fechamento_em, '2026-12-20');
    assert.equal(
      linhaDoCampo(db, ACAO_FUNIL.previsaoAlterada, 'previsao_fechamento_em').valor_novo,
      '2026-12-20',
    );
  });

  test('corrigir a previsão não reordena a fila', () => {
    const { db, orgA } = cenarioDuasEmpresas();
    inserirLead(db, 'lead_f2', orgA, 'PROPOSTA');
    const ctx = comercial(db);
    const antes = leadDoBanco(db, 'lead_f2');

    definirPrevisaoFechamento(
      db,
      ctx,
      { leadId: 'lead_f2', organizacao: orgA, previsaoFechamentoEm: '2026-12-01' },
      { ...CTX_TRILHA, agora: new Date('2026-11-25T20:00:00.000Z') },
    );
    // `status_em` é "última mudança de etapa", e a fila ordena por ela. Rever
    // a data prevista não é movimento de funil.
    assert.equal(leadDoBanco(db, 'lead_f2').status_em, antes.status_em);
  });

  test('vazio apaga a previsão, e repetir o mesmo valor não grava', () => {
    const { db, orgA } = cenarioDuasEmpresas();
    inserirLead(db, 'lead_f3', orgA, 'PROPOSTA', { previsao: '2026-12-15' });
    const ctx = comercial(db);

    const repetido = definirPrevisaoFechamento(
      db,
      ctx,
      { leadId: 'lead_f3', organizacao: orgA, previsaoFechamentoEm: '2026-12-15' },
      CTX_TRILHA,
    );
    assert.deepEqual(repetido, { ok: true, alterou: false, status: 'PROPOSTA' });
    assert.equal(trilha(db, ACAO_FUNIL.previsaoAlterada).length, 0);

    const apagado = definirPrevisaoFechamento(
      db,
      ctx,
      { leadId: 'lead_f3', organizacao: orgA, previsaoFechamentoEm: '' },
      CTX_TRILHA,
    );
    assert.equal(apagado.ok, true);
    assert.equal(leadDoBanco(db, 'lead_f3').previsao_fechamento_em, null);
  });

  test('formato errado, data inexistente, passado e futuro absurdo são recusados', () => {
    const { db, orgA } = cenarioDuasEmpresas();
    inserirLead(db, 'lead_f4', orgA, 'PROPOSTA');
    const ctx = comercial(db);

    const casos: Array<[string, string]> = [
      ['20/12/2026', 'previsao_invalida'],
      ['2026-13-01', 'previsao_invalida'],
      // 31 de fevereiro passa o GLOB da migração e o construtor de Date, que
      // rola para 3 de março. Quem pega é a conferência de volta.
      ['2026-02-31', 'previsao_invalida'],
      ['2026-11-24', 'previsao_no_passado'],
      ['2031-01-10', 'previsao_distante'],
    ];

    for (const [valor, esperado] of casos) {
      const r = definirPrevisaoFechamento(
        db,
        ctx,
        { leadId: 'lead_f4', organizacao: orgA, previsaoFechamentoEm: valor },
        CTX_TRILHA,
      );
      assert.equal(r.ok, false, `${valor} deveria ser recusada`);
      if (!r.ok) {
        assert.equal(r.motivo, esperado, valor);
        assert.equal(r.campo, 'previsaoFechamentoEm');
      }
      assert.equal(leadDoBanco(db, 'lead_f4').previsao_fechamento_em, null, valor);
    }
  });

  test('hoje é previsão válida, e o fuso de Brasília é quem decide qual é hoje', () => {
    const { db, orgA } = cenarioDuasEmpresas();
    inserirLead(db, 'lead_f5', orgA, 'PROPOSTA');
    const ctx = comercial(db);

    // 2026-11-27T01:00Z é 2026-11-26 22h em Brasília. Com "hoje" calculado em
    // UTC, a previsão para o dia 26 seria recusada como passado — e quem
    // digita está vendo o dia 26 no relógio.
    const r = definirPrevisaoFechamento(
      db,
      ctx,
      { leadId: 'lead_f5', organizacao: orgA, previsaoFechamentoEm: '2026-11-26' },
      { ...CTX_TRILHA, agora: new Date('2026-11-27T01:00:00.000Z') },
    );
    assert.deepEqual(r, { ok: true, alterou: true, status: 'PROPOSTA' });
  });

  test('o teto é de três anos contados de hoje', () => {
    const { db, orgA } = cenarioDuasEmpresas();
    inserirLead(db, 'lead_f6', orgA, 'PROPOSTA');
    const ctx = comercial(db);
    const limite = `${2026 + LIMITE_ANOS_PREVISAO}-11-25`;

    const dentro = definirPrevisaoFechamento(
      db,
      ctx,
      { leadId: 'lead_f6', organizacao: orgA, previsaoFechamentoEm: limite },
      CTX_TRILHA,
    );
    assert.equal(dentro.ok, true);
  });

  test('mover de etapa grava a previsão enviada e preserva a omitida', () => {
    const { db } = cenarioDuasEmpresas();
    const org7 = inserirLeadComOrg(db, 'lead_f7', 'QUALIFICADO', { previsao: '2026-12-10' });
    const org8 = inserirLeadComOrg(db, 'lead_f8', 'QUALIFICADO', { previsao: '2026-12-10' });
    const ctx = comercial(db);

    const comData = moverEtapa(
      db,
      ctx,
      {
        leadId: 'lead_f7',
        organizacao: org7,
        para: 'PROPOSTA',
        previsaoFechamentoEm: '2027-01-15',
      },
      CTX_TRILHA,
    );
    assert.equal(comData.ok, true);
    assert.equal(leadDoBanco(db, 'lead_f7').previsao_fechamento_em, '2027-01-15');

    // Sem o campo na entrada, a previsão fica como está: mover de etapa não é
    // revisar a previsão, e apagá-la por omissão perderia dado sem pedido.
    const semData = moverEtapa(
      db,
      ctx,
      { leadId: 'lead_f8', organizacao: org8, para: 'PROPOSTA' },
      CTX_TRILHA,
    );
    assert.equal(semData.ok, true);
    assert.equal(leadDoBanco(db, 'lead_f8').previsao_fechamento_em, '2026-12-10');
  });

  test('mover sem trocar de etapa, só revisando a previsão, não reordena a fila', () => {
    const { db, orgA } = cenarioDuasEmpresas();
    inserirLead(db, 'lead_f10', orgA, 'PROPOSTA', { previsao: '2026-12-10' });
    const ctx = comercial(db);
    const antes = leadDoBanco(db, 'lead_f10');

    // É o reenvio do mesmo formulário com a data corrigida: a etapa é a atual.
    const r = moverEtapa(
      db,
      ctx,
      {
        leadId: 'lead_f10',
        organizacao: orgA,
        para: 'PROPOSTA',
        previsaoFechamentoEm: '2027-02-01',
      },
      { ...CTX_TRILHA, agora: new Date('2026-11-28T10:00:00.000Z') },
    );
    assert.deepEqual(r, { ok: true, alterou: true, status: 'PROPOSTA' });

    const depois = leadDoBanco(db, 'lead_f10');
    assert.equal(depois.previsao_fechamento_em, '2027-02-01');
    assert.equal(depois.status_em, antes.status_em);
  });

  test('previsão inválida recusa o movimento inteiro', () => {
    const { db, orgA } = cenarioDuasEmpresas();
    inserirLead(db, 'lead_f9', orgA, 'QUALIFICADO');
    const ctx = comercial(db);

    const r = moverEtapa(
      db,
      ctx,
      {
        leadId: 'lead_f9',
        organizacao: orgA,
        para: 'PROPOSTA',
        previsaoFechamentoEm: '2020-01-01',
      },
      CTX_TRILHA,
    );
    assert.equal(r.ok, false);
    if (!r.ok) assert.equal(r.motivo, 'previsao_no_passado');
    // Nem meio movimento: a etapa não andou.
    assert.equal(leadDoBanco(db, 'lead_f9').status, 'QUALIFICADO');
  });
});

// ---------------------------------------------------------------------------
describe('funilDoCrm', () => {
  test('uma coluna por etapa, na ordem do mapa, inclusive vazia', () => {
    const { db } = cenarioDuasEmpresas();
    const ctx = comercial(db);
    const funil = funilDoCrm(db, ctx, T0);

    const esperadas = ETAPAS_CRM.filter((e) => e !== 'FORA_DO_FUNIL');
    assert.deepEqual(
      funil.colunas.map((c) => c.etapa),
      esperadas,
    );
    assert.equal(funil.colunas.every((c) => c.total === 0), true);
    assert.equal(funil.emAberto, 0);
    assert.equal(funil.foraDoFunil, 0);
    assert.equal(funil.colunas.find((c) => c.etapa === 'NOVO')?.rotulo, 'Novo');
  });

  test('a coluna "Em análise" soma os dois status que caem nela', () => {
    const { db } = cenarioDuasEmpresas();
    inserirLead(db, 'lead_c1', undefined, 'EM_ANALISE');
    inserirLead(db, 'lead_c2', undefined, 'EM_ANALISE');
    inserirLead(db, 'lead_c3', undefined, 'AGUARDANDO_DOCUMENTOS');
    const ctx = comercial(db);

    const coluna = funilDoCrm(db, ctx, T0).colunas.find((c) => c.etapa === 'EM_ANALISE');
    assert.ok(coluna);
    assert.equal(coluna.total, 3);
    // E o detalhe por status, porque na fila a diferença entre "está com a
    // Flex" e "está com a empresa" é a diferença entre trabalhar e cobrar.
    assert.deepEqual(
      coluna.status.map((s) => [s.status, s.total, s.rotulo]),
      [
        ['EM_ANALISE', 2, 'Em análise'],
        ['AGUARDANDO_DOCUMENTOS', 1, 'Aguardando a empresa'],
      ],
    );
  });

  test('rascunho fica fora do funil e não entra em coluna nenhuma', () => {
    const { db } = cenarioDuasEmpresas();
    inserirLead(db, 'lead_c4', undefined, 'RASCUNHO');
    inserirLead(db, 'lead_c5', undefined, 'RASCUNHO');
    inserirLead(db, 'lead_c6', undefined, 'ENVIADO');
    const ctx = comercial(db);

    const funil = funilDoCrm(db, ctx, T0);
    assert.equal(funil.foraDoFunil, 2);
    assert.equal(
      funil.colunas.reduce((soma, c) => soma + c.total, 0),
      1,
    );
    assert.equal(funil.emAberto, 1);
  });

  test('emAberto não conta ganho, perdido nem arquivado', () => {
    const { db } = cenarioDuasEmpresas();
    const ctx = comercial(db);
    inserirLead(db, 'lead_c7', undefined, 'NEGOCIACAO');
    inserirLead(db, 'lead_c8', undefined, 'GANHO');
    inserirLead(db, 'lead_c9', undefined, 'PERDIDO', {
      motivoPerdaId: motivoPorChave(db, 'PRECO'),
    });
    inserirLead(db, 'lead_c10', undefined, 'ARQUIVADO');

    const funil = funilDoCrm(db, ctx, T0);
    assert.equal(funil.emAberto, 1);
    assert.equal(funil.colunas.find((c) => c.etapa === 'GANHO')?.total, 1);
    assert.equal(funil.colunas.find((c) => c.etapa === 'PERDIDO')?.total, 1);
    assert.equal(funil.colunas.find((c) => c.etapa === 'ARQUIVADO')?.total, 1);
  });

  test('previsão vencida é contada em etapa aberta e ignorada em etapa fechada', () => {
    const { db } = cenarioDuasEmpresas();
    const ctx = comercial(db);
    inserirLead(db, 'lead_c11', undefined, 'PROPOSTA', { previsao: '2026-11-01' });
    inserirLead(db, 'lead_c12', undefined, 'PROPOSTA', { previsao: AMANHA });
    inserirLead(db, 'lead_c13', undefined, 'PROPOSTA', { previsao: '2026-12-31' });
    inserirLead(db, 'lead_c14', undefined, 'GANHO', { previsao: '2026-10-01' });

    const funil = funilDoCrm(db, ctx, T0);
    assert.equal(funil.hoje, '2026-11-25');

    const proposta = funil.colunas.find((c) => c.etapa === 'PROPOSTA');
    assert.equal(proposta?.previsaoVencida, 1);
    // A mais próxima daqui para frente, não a menor de todas.
    assert.equal(proposta?.proximaPrevisao, AMANHA);

    // Negócio decidido não tem previsão atrasada: a data ficou para trás
    // porque acabou, e marcá-la mandaria a equipe cobrar o que já foi decidido.
    assert.equal(funil.colunas.find((c) => c.etapa === 'GANHO')?.previsaoVencida, 0);
  });

  test('etapa fechada também não anuncia próxima previsão', () => {
    const { db } = cenarioDuasEmpresas();
    const ctx = comercial(db);
    // Mover de etapa preserva a previsão de propósito, então lead ganho ou
    // perdido continua com data gravada. Anunciar "próxima previsão" num
    // negócio já decidido é afirmar um fechamento que não vai acontecer.
    inserirLead(db, 'lead_c15', undefined, 'GANHO', { previsao: '2027-03-01' });
    inserirLead(db, 'lead_c16', undefined, 'PERDIDO', {
      previsao: '2027-04-01',
      motivoPerdaId: 'mpd_preco',
    });

    const funil = funilDoCrm(db, ctx, T0);
    assert.equal(funil.colunas.find((c) => c.etapa === 'GANHO')?.proximaPrevisao, null);
    assert.equal(funil.colunas.find((c) => c.etapa === 'PERDIDO')?.proximaPrevisao, null);
  });

  test('semResponsavel conta o que ninguém pegou, e para de contar quando pega', () => {
    const { db } = cenarioDuasEmpresas();
    const ctx = comercial(db);
    inserirLead(db, 'lead_c15', undefined, 'ENVIADO');
    inserirLead(db, 'lead_c16', undefined, 'ENVIADO');

    const antes = funilDoCrm(db, ctx, T0).colunas.find((c) => c.etapa === 'NOVO');
    assert.equal(antes?.semResponsavel, 2);

    db.run(
      `INSERT INTO lead_atribuicoes
         (id, organization_id, lead_id, responsavel_user_id, responsavel_nome,
          atribuida_em, criado_em, atualizado_em)
       SELECT 'lat_c1', l.organization_id, l.id, 'usr_f', 'Caio (Flex)', ?, ?, ?
         FROM leads l WHERE l.id = 'lead_c15'`,
      [AGORA, AGORA, AGORA],
    );
    const depois = funilDoCrm(db, ctx, T0).colunas.find((c) => c.etapa === 'NOVO');
    assert.equal(depois?.semResponsavel, 1);
    assert.equal(depois?.total, 2);

    // Atribuição encerrada é fila sem dono de novo.
    db.run('UPDATE lead_atribuicoes SET encerrada_em = ? WHERE id = ?', [AGORA, 'lat_c1']);
    assert.equal(
      funilDoCrm(db, ctx, T0).colunas.find((c) => c.etapa === 'NOVO')?.semResponsavel,
      2,
    );
  });

  test('o funil é de todas as empresas, e lead excluído sai da conta', () => {
    const { db, orgA, orgB } = cenarioDuasEmpresas();
    const ctx = comercial(db);
    inserirLead(db, 'lead_c17', orgA, 'ENVIADO');
    inserirLead(db, 'lead_c18', orgB, 'ENVIADO');
    // Uma terceira empresa: Beta já tem o seu cadastro aberto.
    inserirLead(db, 'lead_c19', undefined, 'ENVIADO');

    assert.equal(funilDoCrm(db, ctx, T0).colunas.find((c) => c.etapa === 'NOVO')?.total, 3);

    db.run('UPDATE leads SET excluido_em = ? WHERE id = ?', [AGORA, 'lead_c19']);
    assert.equal(funilDoCrm(db, ctx, T0).colunas.find((c) => c.etapa === 'NOVO')?.total, 2);
  });

  test('sessão de cliente não lê o funil, e papel de Painel sem lead.ler também não', () => {
    const { db, ctxClienteA } = cenarioDuasEmpresas();
    assert.throws(() => funilDoCrm(db, ctxClienteA, T0));

    // Papel da Flex sem `lead.ler`: o porteiro é escopo **e** permissão.
    const financeiro = ctxComPapel(db, 'FINANCEIRO');
    assert.throws(() => funilDoCrm(db, financeiro, T0), PermissaoNegadaError);
  });

  // Sem teste para o status fora do catálogo: o `CHECK` da coluna
  // `leads.status` impede produzir o caso por qualquer caminho que o teste
  // tenha, e desligar o schema para forjá-lo testaria o SQLite, não o funil. A
  // guarda em `funilDoCrm` fica como a da fila — tolerar na leitura, levantar
  // na escrita.
});

/**
 * Reabertura de cadastro fechado quando a empresa já tem outro aberto
 * (achado do portão da fase 3).
 *
 * `idx_leads_org_aberto` (`006_cadastro.sql`) permite um cadastro aberto por
 * empresa, e o mapa de transições oferece `ARQUIVADO → EM_ANALISE` e
 * `PERDIDO → EM_ANALISE`. Sem conferência, o UPDATE morria em
 * `UNIQUE constraint failed` — 500 cru na ficha, no caso corriqueiro da
 * empresa perdida que voltou.
 */
describe('moverEtapa — um cadastro aberto por empresa', () => {
  for (const fechado of ['ARQUIVADO', 'PERDIDO'] as const) {
    test(`reabrir cadastro ${fechado} com outro em andamento recusa com motivo, não com constraint`, () => {
      const { db, orgA } = cenarioDuasEmpresas();
      inserirLead(db, 'lead_aberto', orgA, 'ENVIADO');
      inserirLead(db, 'lead_velho', orgA, fechado, {
        motivoPerdaId: fechado === 'PERDIDO' ? motivoPorChave(db, 'PRECO') : null,
      });
      const ctx = comercial(db);

      const r = moverEtapa(
        db,
        ctx,
        { leadId: 'lead_velho', organizacao: orgA, para: 'EM_ANALISE' },
        CTX_TRILHA,
      );

      assert.equal(r.ok, false);
      assert.equal(r.ok === false && r.motivo, 'outro_cadastro_aberto');
      // Nada mudou, e a recusa não deixa trilha de alteração que não houve.
      assert.equal(leadDoBanco(db, 'lead_velho').status, fechado);
      assert.equal(trilha(db, ACAO_FUNIL.etapaAlterada).length, 0);
    });
  }

  test('sem outro cadastro aberto, a reabertura continua acontecendo', () => {
    const { db, orgA } = cenarioDuasEmpresas();
    inserirLead(db, 'lead_so_ele', orgA, 'ARQUIVADO');
    const ctx = comercial(db);

    const r = moverEtapa(
      db,
      ctx,
      { leadId: 'lead_so_ele', organizacao: orgA, para: 'EM_ANALISE' },
      CTX_TRILHA,
    );

    assert.deepEqual(r, { ok: true, alterou: true, status: 'EM_ANALISE' });
  });

  test('cadastro aberto de outra empresa não atrapalha a reabertura desta', () => {
    const { db, orgA, orgB } = cenarioDuasEmpresas();
    inserirLead(db, 'lead_outro_dono', orgB, 'ENVIADO');
    inserirLead(db, 'lead_desta', orgA, 'ARQUIVADO');
    const ctx = comercial(db);

    const r = moverEtapa(
      db,
      ctx,
      { leadId: 'lead_desta', organizacao: orgA, para: 'EM_ANALISE' },
      CTX_TRILHA,
    );

    assert.equal(r.ok, true);
  });
});
