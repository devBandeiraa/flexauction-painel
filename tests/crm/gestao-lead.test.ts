/**
 * Classificação, responsável e origem do interessado (seção 6.2, item 3).
 *
 * O que estes testes cobram, por ordem de custo se estiver errado:
 *
 *  1. **isolamento.** Sessão de cliente não alcança lead de outra empresa, e
 *     nem o da própria por estas funções (são de Painel). A equipe da Flex
 *     precisa dizer de qual organização está falando;
 *  2. **trilha.** Toda mudança deixa autor, campo, valor anterior e valor novo
 *     (seção 8). Mudança que não mudou nada não suja a trilha;
 *  3. **histórico de responsável.** Nunca duas linhas abertas, e a anterior
 *     fica legível depois de trocada;
 *  4. **entrada.** Valor fora do catálogo e texto longo demais são recusados
 *     com motivo, não gravados pela metade.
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
  ACAO_CRM,
  LIMITE_CAMPANHA,
  LIMITE_MOTIVO,
  atribuicaoAberta,
  atribuirResponsavel,
  classificarLead,
  historicoDeAtribuicoes,
  origemDoLead,
  registrarOrigem,
} from '../../lib/crm/gestao-lead.ts';

const AGORA = T0.toISOString();
const CTX_TRILHA = { ator: ATOR_SISTEMA, origem: ORIGEM_SISTEMA, agora: T0 };

function inserirLead(db: Banco, id: string, org: string, status = 'ENVIADO'): string {
  db.run(
    `INSERT INTO leads
       (id, organization_id, protocolo, status, status_em, enviado_em, razao_social,
        cnpj, criado_em, atualizado_em)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    [id, org, `FX-${id}`, status, AGORA, AGORA, `Empresa ${id}`, `0000000000${id.length}0`, AGORA, AGORA],
  );
  return id;
}

/** Usuário da Flex apto a receber lead: escopo FLEX e papel com `lead.atribuir`. */
function comercialDaFlex(db: Banco, sufixo: string): string {
  const userId = `usr_com_${sufixo}`;
  db.run(
    `INSERT INTO users (id, escopo, nome, email, senha_hash, criado_em, atualizado_em)
     VALUES (?, 'FLEX', ?, ?, 'h', ?, ?)`,
    [userId, `Comercial ${sufixo}`, `com.${sufixo}@flex.test`, AGORA, AGORA],
  );
  db.run(
    `INSERT INTO memberships (id, user_id, organization_id, role_id, principal, criado_em, atualizado_em)
     VALUES (?, ?, NULL, 'rol_comercial', 1, ?, ?)`,
    [`mem_com_${sufixo}`, userId, AGORA, AGORA],
  );
  return userId;
}

function trilha(db: Banco, acao: string) {
  return db.query<{
    acao: string;
    entidade: string;
    entidade_id: string;
    organization_id: string | null;
    campo: string | null;
    valor_anterior: string | null;
    valor_novo: string | null;
    detalhe: string | null;
  }>(
    // Ordem de inserção vem do `rowid`, não do `id`: o id da trilha é opaco
    // (TEXT aleatório), e `ORDER BY id` ordenaria por acaso alfabético. Os
    // eventos destes testes compartilham o mesmo instante (T0), então
    // `ocorrido_em` também não serve para desempatar.
    `SELECT acao, entidade, entidade_id, organization_id, campo, valor_anterior, valor_novo, detalhe
       FROM audit_log WHERE acao = ? ORDER BY rowid ASC`,
    [acao],
  );
}

/**
 * O elemento na posição, com falha explícita quando não existe.
 *
 * `tsconfig` roda com `noUncheckedIndexedAccess`, então `linhas[0]` é
 * possivelmente indefinido. Resolver isso com `?.` deixaria a asserção passar
 * comparando `undefined` com `undefined` — exatamente o teste que não falha
 * quando deveria. Aqui a lista vazia quebra o teste, com o motivo escrito.
 */
function em<T>(linhas: readonly T[], indice: number, oQue: string): T {
  const linha = linhas[indice];
  assert.ok(linha, `${oQue}: esperava um item na posição ${indice}, a lista tem ${linhas.length}`);
  return linha;
}

/** Painel com todas as permissões de lead. `rol_comercial` é quem faz isso. */
function ctxComercial(db: Banco): Contexto {
  return ctxComPapel(db, 'COMERCIAL');
}

describe('classificação do interessado', () => {
  test('classifica, grava a trilha com valor anterior e valor novo, e persiste', () => {
    const { db, orgA, ctxFlex } = cenarioDuasEmpresas();
    inserirLead(db, 'led1', orgA);

    const r = classificarLead(
      db,
      ctxFlex,
      { leadId: 'led1', organizacao: orgA, classificacao: 'QUENTE' },
      CTX_TRILHA,
    );

    assert.deepEqual(r, { ok: true, alterou: true });
    assert.equal(db.one<{ c: string }>('SELECT classificacao c FROM leads WHERE id = ?', ['led1'])?.c, 'QUENTE');

    const eventos = trilha(db, ACAO_CRM.classificado);
    assert.equal(eventos.length, 1);
    const evento = em(eventos, 0, 'trilha da classificação');
    assert.equal(evento.entidade, 'leads');
    assert.equal(evento.entidade_id, 'led1');
    assert.equal(evento.organization_id, orgA);
    assert.equal(evento.campo, 'classificacao');
    assert.equal(evento.valor_anterior, null);
    assert.equal(evento.valor_novo, 'QUENTE');
  });

  test('reclassificar para o mesmo valor não grava trilha', () => {
    const { db, orgA, ctxFlex } = cenarioDuasEmpresas();
    inserirLead(db, 'led1', orgA);
    const entrada = { leadId: 'led1', organizacao: orgA, classificacao: 'MORNO' as const };

    classificarLead(db, ctxFlex, entrada, CTX_TRILHA);
    const segunda = classificarLead(db, ctxFlex, entrada, CTX_TRILHA);

    assert.deepEqual(segunda, { ok: true, alterou: false });
    assert.equal(trilha(db, ACAO_CRM.classificado).length, 1);
  });

  test('desclassificar volta para nulo e a trilha registra de MORNO para nada', () => {
    const { db, orgA, ctxFlex } = cenarioDuasEmpresas();
    inserirLead(db, 'led1', orgA);
    classificarLead(db, ctxFlex, { leadId: 'led1', organizacao: orgA, classificacao: 'MORNO' }, CTX_TRILHA);

    const r = classificarLead(db, ctxFlex, { leadId: 'led1', organizacao: orgA, classificacao: null }, CTX_TRILHA);

    assert.deepEqual(r, { ok: true, alterou: true });
    assert.equal(db.one<{ c: string | null }>('SELECT classificacao c FROM leads WHERE id = ?', ['led1'])?.c, null);
    const eventos = trilha(db, ACAO_CRM.classificado);
    assert.equal(eventos.length, 2);
    const desclassificacao = em(eventos, 1, 'trilha da desclassificação');
    assert.equal(desclassificacao.valor_anterior, 'MORNO');
    assert.equal(desclassificacao.valor_novo, null);
  });

  test('classificação fora do catálogo é recusada sem gravar nada', () => {
    const { db, orgA, ctxFlex } = cenarioDuasEmpresas();
    inserirLead(db, 'led1', orgA);

    const r = classificarLead(
      db,
      ctxFlex,
      { leadId: 'led1', organizacao: orgA, classificacao: 'FERVENDO' as never },
      CTX_TRILHA,
    );

    assert.deepEqual(r, { ok: false, motivo: 'classificacao_invalida', campo: 'classificacao' });
    assert.equal(db.one<{ c: string | null }>('SELECT classificacao c FROM leads WHERE id = ?', ['led1'])?.c, null);
    assert.equal(trilha(db, ACAO_CRM.classificado).length, 0);
  });

  test('lead inexistente devolve motivo e não cria linha', () => {
    const { db, orgA, ctxFlex } = cenarioDuasEmpresas();
    const r = classificarLead(
      db,
      ctxFlex,
      { leadId: 'led_nao_existe', organizacao: orgA, classificacao: 'FRIO' },
      CTX_TRILHA,
    );
    assert.deepEqual(r, { ok: false, motivo: 'lead_inexistente' });
  });
});

describe('responsável comercial', () => {
  test('atribuir abre uma linha e a trilha diz quem passou a responder', () => {
    const { db, orgA, ctxFlex } = cenarioDuasEmpresas();
    inserirLead(db, 'led1', orgA);
    const alvo = comercialDaFlex(db, 'rita');

    const r = atribuirResponsavel(
      db,
      ctxFlex,
      { leadId: 'led1', organizacao: orgA, responsavelUserId: alvo },
      CTX_TRILHA,
    );

    assert.deepEqual(r, { ok: true, alterou: true });
    const aberta = atribuicaoAberta(db, ctxFlex, 'led1', orgA);
    assert.equal(aberta?.responsavel_user_id, alvo);
    assert.equal(aberta?.responsavel_nome, 'Comercial rita');

    const eventos = trilha(db, ACAO_CRM.atribuido);
    assert.equal(eventos.length, 1);
    const evento = em(eventos, 0, 'trilha da atribuição');
    assert.equal(evento.valor_anterior, null);
    assert.equal(evento.valor_novo, alvo);
    assert.equal(evento.organization_id, orgA);
    assert.match(String(evento.detalhe), /Comercial rita/);
  });

  test('trocar de responsável fecha a linha anterior e nunca deixa duas abertas', () => {
    const { db, orgA, ctxFlex } = cenarioDuasEmpresas();
    inserirLead(db, 'led1', orgA);
    const rita = comercialDaFlex(db, 'rita');
    const paulo = comercialDaFlex(db, 'paulo');

    atribuirResponsavel(db, ctxFlex, { leadId: 'led1', organizacao: orgA, responsavelUserId: rita }, CTX_TRILHA);
    atribuirResponsavel(
      db,
      ctxFlex,
      { leadId: 'led1', organizacao: orgA, responsavelUserId: paulo, motivo: 'Rita saiu de férias' },
      CTX_TRILHA,
    );

    const abertas = db.query<{ n: number }>(
      'SELECT COUNT(*) AS n FROM lead_atribuicoes WHERE lead_id = ? AND encerrada_em IS NULL',
      ['led1'],
    );
    assert.equal(em(abertas, 0, 'contagem de atribuições abertas').n, 1);
    assert.equal(atribuicaoAberta(db, ctxFlex, 'led1', orgA)?.responsavel_user_id, paulo);

    const historico = historicoDeAtribuicoes(db, ctxFlex, 'led1', orgA);
    assert.equal(historico.length, 2);
    // A anterior continua legível, com hora de encerramento.
    const antiga = historico.find((h) => h.responsavel_user_id === rita);
    assert.ok(antiga, 'a atribuição anterior sumiu do histórico');
    assert.ok(antiga.encerrada_em, 'a atribuição anterior ficou aberta');
  });

  test('liberar o cadastro fecha a linha e registra o verbo próprio', () => {
    const { db, orgA, ctxFlex } = cenarioDuasEmpresas();
    inserirLead(db, 'led1', orgA);
    const rita = comercialDaFlex(db, 'rita');
    atribuirResponsavel(db, ctxFlex, { leadId: 'led1', organizacao: orgA, responsavelUserId: rita }, CTX_TRILHA);

    const r = atribuirResponsavel(
      db,
      ctxFlex,
      { leadId: 'led1', organizacao: orgA, responsavelUserId: null },
      CTX_TRILHA,
    );

    assert.deepEqual(r, { ok: true, alterou: true });
    assert.equal(atribuicaoAberta(db, ctxFlex, 'led1', orgA), null);
    const eventos = trilha(db, ACAO_CRM.liberado);
    assert.equal(eventos.length, 1);
    const evento = em(eventos, 0, 'trilha da liberação');
    assert.equal(evento.valor_anterior, rita);
    assert.equal(evento.valor_novo, null);
  });

  test('reatribuir para a mesma pessoa não abre linha nova nem suja a trilha', () => {
    const { db, orgA, ctxFlex } = cenarioDuasEmpresas();
    inserirLead(db, 'led1', orgA);
    const rita = comercialDaFlex(db, 'rita');
    const entrada = { leadId: 'led1', organizacao: orgA, responsavelUserId: rita };

    atribuirResponsavel(db, ctxFlex, entrada, CTX_TRILHA);
    const segunda = atribuirResponsavel(db, ctxFlex, entrada, CTX_TRILHA);

    assert.deepEqual(segunda, { ok: true, alterou: false });
    const linhas = db.query<{ n: number }>('SELECT COUNT(*) AS n FROM lead_atribuicoes', []);
    assert.equal(em(linhas, 0, 'contagem de atribuições').n, 1);
    assert.equal(trilha(db, ACAO_CRM.atribuido).length, 1);
  });

  test('usuário de cliente não pode receber lead, nem com id válido', () => {
    const { db, orgA, ctxFlex } = cenarioDuasEmpresas();
    inserirLead(db, 'led1', orgA);

    const r = atribuirResponsavel(
      db,
      ctxFlex,
      // `usr_a` existe, está ativo e é administrador da Alfa — e mesmo assim
      // não é da Flex, então não responde por cadastro nenhum.
      { leadId: 'led1', organizacao: orgA, responsavelUserId: 'usr_a' },
      CTX_TRILHA,
    );

    assert.deepEqual(r, { ok: false, motivo: 'responsavel_sem_permissao', campo: 'responsavel' });
    assert.equal(atribuicaoAberta(db, ctxFlex, 'led1', orgA), null);
  });

  test('usuário da Flex sem `lead.atribuir` no papel também é recusado', () => {
    const { db, orgA, ctxFlex } = cenarioDuasEmpresas();
    inserirLead(db, 'led1', orgA);
    db.run(
      `INSERT INTO users (id, escopo, nome, email, senha_hash, criado_em, atualizado_em)
       VALUES ('usr_suporte_flex', 'FLEX', 'Suporte', 'sup@flex.test', 'h', ?, ?)`,
      [AGORA, AGORA],
    );
    db.run(
      `INSERT INTO memberships (id, user_id, organization_id, role_id, principal, criado_em, atualizado_em)
       VALUES ('mem_sup_flex', 'usr_suporte_flex', NULL, 'rol_suporte', 1, ?, ?)`,
      [AGORA, AGORA],
    );

    const r = atribuirResponsavel(
      db,
      ctxFlex,
      { leadId: 'led1', organizacao: orgA, responsavelUserId: 'usr_suporte_flex' },
      CTX_TRILHA,
    );

    assert.deepEqual(r, { ok: false, motivo: 'responsavel_sem_permissao', campo: 'responsavel' });
  });

  test('usuário inexistente ou desligado é recusado', () => {
    const { db, orgA, ctxFlex } = cenarioDuasEmpresas();
    inserirLead(db, 'led1', orgA);
    const rita = comercialDaFlex(db, 'rita');
    db.run('UPDATE users SET ativo = 0 WHERE id = ?', [rita]);

    assert.deepEqual(
      atribuirResponsavel(db, ctxFlex, { leadId: 'led1', organizacao: orgA, responsavelUserId: 'usr_fantasma' }, CTX_TRILHA),
      { ok: false, motivo: 'responsavel_inexistente', campo: 'responsavel' },
    );
    assert.deepEqual(
      atribuirResponsavel(db, ctxFlex, { leadId: 'led1', organizacao: orgA, responsavelUserId: rita }, CTX_TRILHA),
      { ok: false, motivo: 'responsavel_inexistente', campo: 'responsavel' },
    );
  });

  test('motivo acima do limite é recusado antes de qualquer escrita', () => {
    const { db, orgA, ctxFlex } = cenarioDuasEmpresas();
    inserirLead(db, 'led1', orgA);
    const rita = comercialDaFlex(db, 'rita');

    const r = atribuirResponsavel(
      db,
      ctxFlex,
      { leadId: 'led1', organizacao: orgA, responsavelUserId: rita, motivo: 'x'.repeat(LIMITE_MOTIVO + 1) },
      CTX_TRILHA,
    );

    assert.deepEqual(r, { ok: false, motivo: 'motivo_longo', campo: 'motivo' });
    assert.equal(atribuicaoAberta(db, ctxFlex, 'led1', orgA), null);
  });
});

describe('origem e campanha', () => {
  test('registra a origem na primeira vez e grava uma linha de trilha por campo', () => {
    const { db, orgA, ctxFlex } = cenarioDuasEmpresas();
    inserirLead(db, 'led1', orgA);

    const r = registrarOrigem(
      db,
      ctxFlex,
      { leadId: 'led1', organizacao: orgA, canal: 'ANUNCIO', campanha: 'leilao-judicial-2026' },
      CTX_TRILHA,
    );

    assert.deepEqual(r, { ok: true, alterou: true });
    const origem = origemDoLead(db, ctxFlex, 'led1', orgA);
    assert.equal(origem?.canal, 'ANUNCIO');
    assert.equal(origem?.campanha, 'leilao-judicial-2026');

    const eventos = trilha(db, ACAO_CRM.origemRegistrada);
    // Só canal e campanha mudaram; os outros sete campos continuam nulos e
    // não geram linha.
    assert.deepEqual(
      eventos.map((e) => e.campo).sort(),
      ['campanha', 'canal'],
    );
    const canal = eventos.find((e) => e.campo === 'canal');
    assert.equal(canal?.valor_anterior, null);
    assert.equal(canal?.valor_novo, 'ANUNCIO');
  });

  test('atualizar a origem mantém uma linha só e registra a mudança de canal', () => {
    const { db, orgA, ctxFlex } = cenarioDuasEmpresas();
    inserirLead(db, 'led1', orgA);
    registrarOrigem(db, ctxFlex, { leadId: 'led1', organizacao: orgA, canal: 'ANUNCIO' }, CTX_TRILHA);

    const r = registrarOrigem(
      db,
      ctxFlex,
      { leadId: 'led1', organizacao: orgA, canal: 'INDICACAO', indicadoPor: 'Fórum da comarca' },
      CTX_TRILHA,
    );

    assert.deepEqual(r, { ok: true, alterou: true });
    const origens = db.query<{ n: number }>('SELECT COUNT(*) AS n FROM lead_origens WHERE lead_id = ?', ['led1']);
    assert.equal(em(origens, 0, 'contagem de origens').n, 1);
    const eventos = trilha(db, ACAO_CRM.origemRegistrada);
    const troca = eventos.find((e) => e.campo === 'canal' && e.valor_anterior === 'ANUNCIO');
    assert.ok(troca, 'a troca de canal não entrou na trilha');
    assert.equal(troca.valor_novo, 'INDICACAO');
  });

  test('registrar a mesma origem de novo não grava nada', () => {
    const { db, orgA, ctxFlex } = cenarioDuasEmpresas();
    inserirLead(db, 'led1', orgA);
    const entrada = { leadId: 'led1', organizacao: orgA, canal: 'EVENTO' as const, campanha: 'expo' };

    registrarOrigem(db, ctxFlex, entrada, CTX_TRILHA);
    const antes = trilha(db, ACAO_CRM.origemRegistrada).length;
    const segunda = registrarOrigem(db, ctxFlex, entrada, CTX_TRILHA);

    assert.deepEqual(segunda, { ok: true, alterou: false });
    assert.equal(trilha(db, ACAO_CRM.origemRegistrada).length, antes);
  });

  test('canal fora do catálogo e campo longo demais são recusados', () => {
    const { db, orgA, ctxFlex } = cenarioDuasEmpresas();
    inserirLead(db, 'led1', orgA);

    assert.deepEqual(
      registrarOrigem(db, ctxFlex, { leadId: 'led1', organizacao: orgA, canal: 'TELEPATIA' as never }, CTX_TRILHA),
      { ok: false, motivo: 'canal_invalido', campo: 'canal' },
    );
    assert.deepEqual(
      registrarOrigem(
        db,
        ctxFlex,
        { leadId: 'led1', organizacao: orgA, canal: 'ANUNCIO', campanha: 'c'.repeat(LIMITE_CAMPANHA + 1) },
        CTX_TRILHA,
      ),
      { ok: false, motivo: 'campo_longo', campo: 'campanha' },
    );
    assert.equal(origemDoLead(db, ctxFlex, 'led1', orgA), null);
  });

  test('os parâmetros de rastreio são guardados como vieram', () => {
    const { db, orgA, ctxFlex } = cenarioDuasEmpresas();
    inserirLead(db, 'led1', orgA);

    registrarOrigem(
      db,
      ctxFlex,
      {
        leadId: 'led1',
        organizacao: orgA,
        canal: 'ANUNCIO',
        utm: { source: 'google', medium: 'cpc', campaign: 'leilao', term: 'leilão judicial', content: 'v2' },
      },
      CTX_TRILHA,
    );

    const origem = origemDoLead(db, ctxFlex, 'led1', orgA);
    assert.equal(origem?.utm_source, 'google');
    assert.equal(origem?.utm_term, 'leilão judicial');
    assert.equal(origem?.utm_content, 'v2');
  });
});

describe('isolamento entre empresas e permissão', () => {
  test('sessão de cliente não alcança lead de outra empresa', () => {
    const { db, orgA, orgB, ctxClienteB } = cenarioDuasEmpresas();
    inserirLead(db, 'led_a', orgA);

    // Antes de qualquer leitura: a organização pedida não é a da sessão.
    assert.throws(
      () => classificarLead(db, ctxClienteB, { leadId: 'led_a', organizacao: orgA, classificacao: 'QUENTE' }, CTX_TRILHA),
      (erro: unknown) => erro instanceof PermissaoNegadaError || erro instanceof AcessoCruzadoError,
    );
    assert.equal(db.one<{ c: string | null }>('SELECT classificacao c FROM leads WHERE id = ?', ['led_a'])?.c, null);
    assert.equal(orgB, 'org_b');
  });

  test('a equipe da Flex precisa dizer de qual empresa está falando', () => {
    const { db, orgA, ctxFlex } = cenarioDuasEmpresas();
    inserirLead(db, 'led1', orgA);

    assert.throws(
      () => classificarLead(db, ctxFlex, { leadId: 'led1', organizacao: null, classificacao: 'QUENTE' }, CTX_TRILHA),
      SemOrganizacaoError,
    );
  });

  test('organização errada não encontra o lead, mesmo sendo a equipe da Flex', () => {
    const { db, orgA, orgB, ctxFlex } = cenarioDuasEmpresas();
    inserirLead(db, 'led_a', orgA);

    // Troca de id na requisição: o lead existe, mas não naquela organização.
    const r = classificarLead(
      db,
      ctxFlex,
      { leadId: 'led_a', organizacao: orgB, classificacao: 'QUENTE' },
      CTX_TRILHA,
    );

    assert.deepEqual(r, { ok: false, motivo: 'lead_inexistente' });
    assert.equal(db.one<{ c: string | null }>('SELECT classificacao c FROM leads WHERE id = ?', ['led_a'])?.c, null);
  });

  test('papel de suporte não classifica nem atribui', () => {
    const { db } = cenarioDuasEmpresas();
    inserirLead(db, 'led1', 'org_a');
    const ctxSuporte = ctxComPapel(db, 'SUPORTE');

    assert.throws(
      () => classificarLead(db, ctxSuporte, { leadId: 'led1', organizacao: 'org_a', classificacao: 'QUENTE' }, CTX_TRILHA),
      PermissaoNegadaError,
    );
    assert.throws(
      () => atribuirResponsavel(db, ctxSuporte, { leadId: 'led1', organizacao: 'org_a', responsavelUserId: null }, CTX_TRILHA),
      PermissaoNegadaError,
    );
  });

  test('o comercial da Flex faz as três coisas', () => {
    const { db } = cenarioDuasEmpresas();
    inserirLead(db, 'led1', 'org_a');
    const ctx = ctxComercial(db);
    const rita = comercialDaFlex(db, 'rita');

    assert.deepEqual(
      classificarLead(db, ctx, { leadId: 'led1', organizacao: 'org_a', classificacao: 'QUENTE' }, CTX_TRILHA),
      { ok: true, alterou: true },
    );
    assert.deepEqual(
      atribuirResponsavel(db, ctx, { leadId: 'led1', organizacao: 'org_a', responsavelUserId: rita }, CTX_TRILHA),
      { ok: true, alterou: true },
    );
    assert.deepEqual(
      registrarOrigem(db, ctx, { leadId: 'led1', organizacao: 'org_a', canal: 'PARCEIRO' }, CTX_TRILHA),
      { ok: true, alterou: true },
    );
  });

  test('o histórico de atribuições de uma empresa não vaza para outra', () => {
    const { db, orgA, orgB, ctxFlex } = cenarioDuasEmpresas();
    inserirLead(db, 'led_a', orgA);
    const rita = comercialDaFlex(db, 'rita');
    atribuirResponsavel(db, ctxFlex, { leadId: 'led_a', organizacao: orgA, responsavelUserId: rita }, CTX_TRILHA);

    // Mesmo lead, organização do outro cliente: a consulta não devolve nada.
    assert.deepEqual(historicoDeAtribuicoes(db, ctxFlex, 'led_a', orgB), []);
    assert.equal(historicoDeAtribuicoes(db, ctxFlex, 'led_a', orgA).length, 1);
  });

  test('a atribuição nasce na organização do lead, não na do ator', () => {
    const { db, orgA, ctxFlex } = cenarioDuasEmpresas();
    inserirLead(db, 'led_a', orgA);
    const rita = comercialDaFlex(db, 'rita');

    atribuirResponsavel(db, ctxFlex, { leadId: 'led_a', organizacao: orgA, responsavelUserId: rita }, CTX_TRILHA);

    const linha = db.one<{ organization_id: string }>(
      'SELECT organization_id FROM lead_atribuicoes WHERE lead_id = ?',
      ['led_a'],
    );
    assert.equal(linha?.organization_id, orgA);
  });
});
