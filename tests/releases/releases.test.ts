/**
 * Versões, notas de versão e atualização dos ambientes (tarefa 6.16; seção
 * 6.9).
 *
 * O que este arquivo afirma:
 *
 *  1. **notas por tipo**: correção, melhoria e funcionalidade entram, saem
 *     agrupadas e na ordem de leitura da nota de versão;
 *  2. **cobertura por cliente**: a lista e a ficha dizem quantos clientes e
 *     quantos ambientes estão de fato na versão, e só o que concluiu conta;
 *  3. **agendamento no futuro**: data passada é recusada pelo servidor;
 *  4. **falha registra causa**: marcar falha sem causa é recusado, e a causa
 *     fica na linha;
 *  5. **rollback só de `CONCLUIDO` ou `FALHOU`**, e toda outra transição fora
 *     de `TRANSICOES_DEPLOY` é recusada;
 *  6. **auditoria na mesma transação**, com valor anterior e novo, e trilha
 *     quebrada faz a escrita inteira voltar;
 *  7. **permissão `release.gerenciar`** exigida para escrever, e `infra.ler`
 *     para ler, com guarda própria em cada função (D-250, D-252);
 *  8. **isolamento entre empresas**: ambiente de Beta não entra numa
 *     atualização declarada de Alfa, e a versão do ambiente de uma empresa não
 *     é escrita a partir da outra.
 */
import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { cenarioDuasEmpresas, ctxComPapel, T0, type Cenario } from '../ajuda/cenario.ts';
import { bancoComTrilhaQuebrada, TrilhaQuebradaError } from '../ajuda/trilha.ts';
import { definirEscritor } from '../../lib/log.ts';
import { EscopoIncorretoError, PermissaoNegadaError } from '../../lib/auth/rbac.ts';
import type { Banco } from '../../lib/db/driver.ts';
import type { Contexto } from '../../lib/tenant/contexto.ts';
import {
  ACAO_RELEASE,
  agendarAtualizacao,
  fichaDeRelease,
  listaDeReleases,
  mudarEstadoDaAtualizacao,
  notasPorTipo,
  removerNota,
  salvarNota,
  salvarRelease,
} from '../../lib/releases/releases.ts';
import {
  ESTADOS_DEPLOY,
  ESTADOS_QUE_PERMITEM_ROLLBACK,
  TRANSICOES_DEPLOY,
  transicaoDeployPermitida,
  type EstadoDeploy,
} from '../../lib/releases/estados.ts';
import { SEM_AMBIENTE } from '../../lib/releases/releases-tipos.ts';

definirEscritor(() => {});

const AGORA = T0;
/** Uma hora depois de `T0`: agendamento no futuro em todo teste. */
const DEPOIS = new Date(T0.getTime() + 60 * 60 * 1000).toISOString();
/** Uma hora antes de `T0`: o passado que o servidor recusa. */
const ANTES = new Date(T0.getTime() - 60 * 60 * 1000).toISOString();

function ctxTecnico(c: Cenario, organizacao = 'org_a') {
  return ctxComPapel(c.db, 'TECNICO', organizacao, { sufixo: `rt${organizacao}` });
}

function ctxSuporte(c: Cenario, organizacao = 'org_a') {
  return ctxComPapel(c.db, 'SUPORTE', organizacao, { sufixo: `rs${organizacao}` });
}

function escritaDe(ctx: Contexto) {
  return {
    ator: {
      tipo: 'USUARIO' as const,
      userId: ctx.userId,
      nome: 'Técnico de releases',
      email: 'tecnico.rel@flex.test',
    },
    origem: { area: 'PAINEL' as const, ip: '203.0.113.9', userAgent: 'teste' },
  };
}

/**
 * Promove as duas empresas do cenário a cliente e dá um ambiente a cada uma.
 *
 * `environments` é tabela da frente A (migração `024`) e o cenário não a semeia:
 * sem ambiente nenhum, nada aqui exercitaria a conferência de que o ambiente é
 * da empresa dita — que é justamente a regra que a FK ausente deixou para a
 * aplicação cobrar (ver o cabeçalho da `105`).
 */
function comAmbientes(db: Banco): { ambienteA: string; ambienteB: string } {
  const iso = AGORA.toISOString();
  // Transição primeiro, UPDATE depois: é a ordem que o gatilho da migração
  // `011` cobra, e o cenário nasce com as duas empresas em `PROSPECT`.
  db.run(
    `INSERT INTO organization_status_transicoes
       (id, organization_id, de, para, motivo, origem_area, ocorrido_em, criado_em) VALUES
       ('trs_ra', 'org_a', 'PROSPECT', 'ATIVO', 'Entrou em produção.', 'PAINEL', ?, ?),
       ('trs_rb', 'org_b', 'PROSPECT', 'ATIVO', 'Entrou em produção.', 'PAINEL', ?, ?)`,
    [iso, iso, iso, iso],
  );
  db.run("UPDATE organizations SET status = 'ATIVO', status_em = ? WHERE id IN ('org_a', 'org_b')", [
    iso,
  ]);
  db.run(
    `INSERT INTO infrastructures
       (id, organization_id, provedor, responsabilidade_financeira, vigencia_inicio,
        criado_em, atualizado_em) VALUES
       ('inf_a', 'org_a', 'Provedor de teste', 'FATURADO_FLEX', '2026-01-01', ?, ?),
       ('inf_b', 'org_b', 'Provedor de teste', 'FATURADO_FLEX', '2026-01-01', ?, ?)`,
    [iso, iso, iso, iso],
  );
  db.run(
    `INSERT INTO environments
       (id, organization_id, infrastructure_id, nome, tipo, criado_em, atualizado_em) VALUES
       ('env_a', 'org_a', 'inf_a', 'Produção Alfa', 'PRODUCAO', ?, ?),
       ('env_b', 'org_b', 'inf_b', 'Produção Beta', 'PRODUCAO', ?, ?)`,
    [iso, iso, iso, iso],
  );
  return { ambienteA: 'env_a', ambienteB: 'env_b' };
}

function criarVersao(
  c: Cenario,
  ctx: Contexto,
  versao = '2.4.0',
  tipo = 'MENOR',
  publicadoEm = '2026-11-20',
): string {
  const r = salvarRelease(
    c.db,
    ctx,
    { id: '', versao, tipo, resumo: 'Entrega do trimestre.', publicadoEm, estrategiaRollback: '' },
    escritaDe(ctx),
  );
  assert.equal(r.ok, true, `criar versão ${versao}`);
  return (r as { ok: true; id: string }).id;
}

function agendar(
  c: Cenario,
  ctx: Contexto,
  releaseId: string,
  organizacaoId: string,
  environmentId: string,
): string {
  const r = agendarAtualizacao(
    c.db,
    ctx,
    { releaseId, organizacaoId, environmentId, agendadoPara: DEPOIS, observacao: '' },
    escritaDe(ctx),
    AGORA,
  );
  assert.equal(r.ok, true, 'agendar atualização');
  return (r as { ok: true; id: string }).id;
}

/** Leva uma atualização até `CONCLUIDO`, passando por `EXECUTANDO`. */
function concluir(c: Cenario, ctx: Contexto, releaseId: string, id: string): void {
  for (const estado of ['EXECUTANDO', 'CONCLUIDO']) {
    const r = mudarEstadoDaAtualizacao(
      c.db,
      ctx,
      { releaseId, id, estado, causaFalha: '' },
      escritaDe(ctx),
      AGORA,
    );
    assert.equal(r.ok, true, `avançar para ${estado}`);
  }
}

/** Leva uma atualização até `FALHOU`, com causa. */
function falhar(c: Cenario, ctx: Contexto, releaseId: string, id: string, causa: string): void {
  const exec = mudarEstadoDaAtualizacao(
    c.db,
    ctx,
    { releaseId, id, estado: 'EXECUTANDO', causaFalha: '' },
    escritaDe(ctx),
    AGORA,
  );
  assert.equal(exec.ok, true);
  const r = mudarEstadoDaAtualizacao(
    c.db,
    ctx,
    { releaseId, id, estado: 'FALHOU', causaFalha: causa },
    escritaDe(ctx),
    AGORA,
  );
  assert.equal(r.ok, true);
}

// ---------------------------------------------------------------------------

describe('cadastro da versão', () => {
  test('nasce rascunho quando a data de publicação fica vazia, com evento próprio', () => {
    const c = cenarioDuasEmpresas();
    const ctx = ctxTecnico(c);

    const id = criarVersao(c, ctx, '3.0.0', 'MAIOR', '');
    const ficha = fichaDeRelease(c.db, ctx, id);
    assert.ok(ficha);
    assert.equal(ficha.rascunho, true);
    assert.equal(ficha.publicadoEm, null);
    assert.equal(ficha.tipo, 'MAIOR');

    const evento = c.db.one<{ valor_novo: string; organization_id: string | null }>(
      'SELECT valor_novo, organization_id FROM audit_log WHERE acao = ? AND entidade_id = ?',
      [ACAO_RELEASE.criada, id],
    );
    assert.equal(evento?.valor_novo, '3.0.0');
    // Versão do produto não pertence a empresa nenhuma.
    assert.equal(evento?.organization_id, null);
  });

  test('publicar é preencher a data, e a trilha diz que foi publicação', () => {
    const c = cenarioDuasEmpresas();
    const ctx = ctxTecnico(c);
    const id = criarVersao(c, ctx, '3.0.0', 'MAIOR', '');

    const r = salvarRelease(
      c.db,
      ctx,
      {
        id,
        versao: '3.0.0',
        tipo: 'MAIOR',
        resumo: '',
        publicadoEm: '2026-12-01',
        estrategiaRollback: 'Voltar a imagem anterior e restaurar o dump das 23h.',
      },
      escritaDe(ctx),
    );
    assert.equal(r.ok, true);

    const ficha = fichaDeRelease(c.db, ctx, id);
    assert.equal(ficha?.rascunho, false);
    assert.equal(ficha?.publicadoEmIso, '2026-12-01');
    assert.match(ficha?.estrategiaRollback ?? '', /dump das 23h/);

    const trilha = c.db.query<{ campo: string; valor_anterior: string | null; valor_novo: string }>(
      'SELECT campo, valor_anterior, valor_novo FROM audit_log WHERE acao = ? AND entidade_id = ?',
      [ACAO_RELEASE.publicada, id],
    );
    const data = trilha.find((l) => l.campo === 'publicado_em');
    assert.equal(data?.valor_anterior, null);
    assert.equal(data?.valor_novo, '2026-12-01');
  });

  test('versão repetida entre as vivas é recusada, com erro no campo', () => {
    const c = cenarioDuasEmpresas();
    const ctx = ctxTecnico(c);
    criarVersao(c, ctx, '2.4.0');

    const r = salvarRelease(
      c.db,
      ctx,
      { id: '', versao: '2.4.0', tipo: 'CORRECAO', resumo: '', publicadoEm: '', estrategiaRollback: '' },
      escritaDe(ctx),
    );
    assert.equal(r.ok, false);
    assert.equal(r.ok === false && r.motivo, 'versao_repetida');
    assert.ok(r.ok === false && r.campos?.versao);
  });

  test('data de publicação impossível é recusada', () => {
    const c = cenarioDuasEmpresas();
    const ctx = ctxTecnico(c);

    const r = salvarRelease(
      c.db,
      ctx,
      {
        id: '',
        versao: '2.4.1',
        tipo: 'CORRECAO',
        resumo: '',
        publicadoEm: '2026-02-31',
        estrategiaRollback: '',
      },
      escritaDe(ctx),
    );
    assert.equal(r.ok, false);
    assert.ok(r.ok === false && r.campos?.publicadoEm);
  });

  test('tipo fora do vocabulário é recusado', () => {
    const c = cenarioDuasEmpresas();
    const ctx = ctxTecnico(c);

    const r = salvarRelease(
      c.db,
      ctx,
      { id: '', versao: '9.9.9', tipo: 'GIGANTE', resumo: '', publicadoEm: '', estrategiaRollback: '' },
      escritaDe(ctx),
    );
    assert.equal(r.ok, false);
    assert.ok(r.ok === false && r.campos?.tipo);
  });
});

describe('notas de versão', () => {
  test('os três tipos entram e saem agrupados na ordem de leitura', () => {
    const c = cenarioDuasEmpresas();
    const ctx = ctxTecnico(c);
    const id = criarVersao(c, ctx);

    for (const [tipo, titulo] of [
      ['CORRECAO', 'Corrige o total da fatura com desconto'],
      ['FUNCIONALIDADE', 'Relatório de carteira por consultor'],
      ['MELHORIA', 'Busca de lote três vezes mais rápida'],
    ] as const) {
      const r = salvarNota(
        c.db,
        ctx,
        { releaseId: id, id: '', tipo, titulo, detalhe: '' },
        escritaDe(ctx),
      );
      assert.equal(r.ok, true, titulo);
    }

    const ficha = fichaDeRelease(c.db, ctx, id);
    assert.ok(ficha);
    assert.equal(ficha.notas.length, 3);
    // Funcionalidade, melhoria, correção: a ordem em que a nota de versão se lê.
    assert.deepEqual(
      ficha.notas.map((n) => n.tipo),
      ['FUNCIONALIDADE', 'MELHORIA', 'CORRECAO'],
    );
    assert.deepEqual(
      notasPorTipo(ficha.notas).map((g) => g.tipo),
      ['FUNCIONALIDADE', 'MELHORIA', 'CORRECAO'],
    );
    // Tipo sem nota nenhuma não aparece como grupo vazio.
    assert.ok(notasPorTipo(ficha.notas).every((g) => g.notas.length > 0));
  });

  test('nota de tipo desconhecido é recusada, e título curto também', () => {
    const c = cenarioDuasEmpresas();
    const ctx = ctxTecnico(c);
    const id = criarVersao(c, ctx);

    const tipo = salvarNota(
      c.db,
      ctx,
      { releaseId: id, id: '', tipo: 'NOVIDADE', titulo: 'Qualquer coisa', detalhe: '' },
      escritaDe(ctx),
    );
    assert.equal(tipo.ok, false);
    assert.ok(tipo.ok === false && tipo.campos?.tipoNota);

    const curto = salvarNota(
      c.db,
      ctx,
      { releaseId: id, id: '', tipo: 'MELHORIA', titulo: 'ab', detalhe: '' },
      escritaDe(ctx),
    );
    assert.equal(curto.ok, false);
    assert.ok(curto.ok === false && curto.campos?.tituloNota);
  });

  test('nota retirada sai da ficha e deixa o título na trilha', () => {
    const c = cenarioDuasEmpresas();
    const ctx = ctxTecnico(c);
    const id = criarVersao(c, ctx);
    const nota = salvarNota(
      c.db,
      ctx,
      { releaseId: id, id: '', tipo: 'CORRECAO', titulo: 'Nota a retirar', detalhe: '' },
      escritaDe(ctx),
    );
    assert.equal(nota.ok, true);
    const notaId = (nota as { ok: true; id: string }).id;

    const r = removerNota(c.db, ctx, { releaseId: id, id: notaId }, escritaDe(ctx));
    assert.equal(r.ok, true);
    assert.equal(fichaDeRelease(c.db, ctx, id)?.notas.length, 0);

    const evento = c.db.one<{ valor_anterior: string }>(
      'SELECT valor_anterior FROM audit_log WHERE acao = ? AND entidade_id = ?',
      [ACAO_RELEASE.notaRemovida, notaId],
    );
    assert.equal(evento?.valor_anterior, 'Nota a retirar');
  });

  test('nota de outra versão não é alcançada pelo id da versão errada', () => {
    const c = cenarioDuasEmpresas();
    const ctx = ctxTecnico(c);
    const a = criarVersao(c, ctx, '2.4.0');
    const b = criarVersao(c, ctx, '2.5.0');
    const nota = salvarNota(
      c.db,
      ctx,
      { releaseId: a, id: '', tipo: 'MELHORIA', titulo: 'Nota da 2.4.0', detalhe: '' },
      escritaDe(ctx),
    );
    const notaId = (nota as { ok: true; id: string }).id;

    const r = salvarNota(
      c.db,
      ctx,
      { releaseId: b, id: notaId, tipo: 'MELHORIA', titulo: 'Sequestrada', detalhe: '' },
      escritaDe(ctx),
    );
    assert.equal(r.ok, false);
    assert.equal(r.ok === false && r.motivo, 'sem_nota');
    assert.equal(fichaDeRelease(c.db, ctx, a)?.notas[0]?.titulo, 'Nota da 2.4.0');
  });
});

describe('agendamento', () => {
  test('agenda no futuro, nasce AGENDADO e deixa a janela na trilha', () => {
    const c = cenarioDuasEmpresas();
    const ctx = ctxTecnico(c);
    const { ambienteA } = comAmbientes(c.db);
    const id = criarVersao(c, ctx);

    const deployId = agendar(c, ctx, id, 'org_a', ambienteA);
    const ficha = fichaDeRelease(c.db, ctx, id);
    assert.equal(ficha?.atualizacoes.length, 1);
    assert.equal(ficha?.atualizacoes[0]?.estado, 'AGENDADO');
    assert.equal(ficha?.atualizacoes[0]?.ambienteNome, 'Produção Alfa');
    assert.equal(ficha?.cobertura.emAberto, 1);
    assert.equal(ficha?.cobertura.concluidos, 0);

    const evento = c.db.one<{ valor_novo: string; organization_id: string }>(
      'SELECT valor_novo, organization_id FROM audit_log WHERE acao = ? AND entidade_id = ?',
      [ACAO_RELEASE.deployAgendado, deployId],
    );
    assert.equal(evento?.valor_novo, 'AGENDADO');
    // A atualização é dado do cliente: a trilha carrega a empresa.
    assert.equal(evento?.organization_id, 'org_a');
  });

  test('agendamento no passado é recusado pelo servidor', () => {
    const c = cenarioDuasEmpresas();
    const ctx = ctxTecnico(c);
    const { ambienteA } = comAmbientes(c.db);
    const id = criarVersao(c, ctx);

    const r = agendarAtualizacao(
      c.db,
      ctx,
      {
        releaseId: id,
        organizacaoId: 'org_a',
        environmentId: ambienteA,
        agendadoPara: ANTES,
        observacao: '',
      },
      escritaDe(ctx),
      AGORA,
    );
    assert.equal(r.ok, false);
    assert.match(r.ok === false ? (r.campos?.agendadoPara ?? '') : '', /futuro/);
    assert.equal(fichaDeRelease(c.db, ctx, id)?.atualizacoes.length, 0);
  });

  test('agendamento sem ambiente dito é aceito e fica na empresa', () => {
    const c = cenarioDuasEmpresas();
    const ctx = ctxTecnico(c);
    comAmbientes(c.db);
    const id = criarVersao(c, ctx);

    agendar(c, ctx, id, 'org_a', SEM_AMBIENTE);
    const ficha = fichaDeRelease(c.db, ctx, id);
    assert.equal(ficha?.atualizacoes[0]?.ambienteId, null);
    assert.equal(ficha?.atualizacoes[0]?.organizacaoId, 'org_a');
  });

  test('o mesmo ambiente não recebe dois registros da mesma versão', () => {
    const c = cenarioDuasEmpresas();
    const ctx = ctxTecnico(c);
    const { ambienteA } = comAmbientes(c.db);
    const id = criarVersao(c, ctx);
    agendar(c, ctx, id, 'org_a', ambienteA);

    const r = agendarAtualizacao(
      c.db,
      ctx,
      {
        releaseId: id,
        organizacaoId: 'org_a',
        environmentId: ambienteA,
        agendadoPara: DEPOIS,
        observacao: '',
      },
      escritaDe(ctx),
      AGORA,
    );
    assert.equal(r.ok, false);
    assert.equal(r.ok === false && r.motivo, 'atualizacao_repetida');
  });

  test('prospect é recusada pelo servidor, e não só pelo seletor da tela', () => {
    const c = cenarioDuasEmpresas();
    const ctx = ctxTecnico(c);
    comAmbientes(c.db);
    const volta = new Date(T0.getTime() + 60 * 1000).toISOString();
    c.db.run(
      `INSERT INTO organization_status_transicoes
         (id, organization_id, de, para, motivo, origem_area, ocorrido_em, criado_em)
       VALUES ('trs_rp', 'org_b', 'ATIVO', 'PROSPECT', 'Voltou a prospect.', 'PAINEL', ?, ?)`,
      [volta, volta],
    );
    c.db.run("UPDATE organizations SET status = 'PROSPECT', status_em = ? WHERE id = 'org_b'", [
      volta,
    ]);
    const id = criarVersao(c, ctx);

    // Chega pelo formulário com o id que o seletor nunca ofereceu.
    const r = agendarAtualizacao(
      c.db,
      ctx,
      {
        releaseId: id,
        organizacaoId: 'org_b',
        environmentId: SEM_AMBIENTE,
        agendadoPara: DEPOIS,
        observacao: '',
      },
      escritaDe(ctx),
      AGORA,
    );
    assert.equal(r.ok, false);
    assert.equal(r.ok === false && r.motivo, 'sem_empresa');
    assert.equal(fichaDeRelease(c.db, ctx, id)?.atualizacoes.length, 0);
  });

  test('sem ambiente dito, a mesma empresa não recebe dois registros da mesma versão', () => {
    const c = cenarioDuasEmpresas();
    const ctx = ctxTecnico(c);
    comAmbientes(c.db);
    const id = criarVersao(c, ctx);
    agendar(c, ctx, id, 'org_a', SEM_AMBIENTE);

    // O índice único da `105` não pega este caso: o SQLite trata nulo como
    // distinto. Quem pega é a conferência do serviço — sem ela, a cobertura
    // diria "1 cliente · 2 ambientes" para um cliente sem ambiente nenhum.
    const r = agendarAtualizacao(
      c.db,
      ctx,
      {
        releaseId: id,
        organizacaoId: 'org_a',
        environmentId: SEM_AMBIENTE,
        agendadoPara: DEPOIS,
        observacao: '',
      },
      escritaDe(ctx),
      AGORA,
    );
    assert.equal(r.ok, false);
    assert.equal(r.ok === false && r.motivo, 'atualizacao_repetida');
    assert.equal(fichaDeRelease(c.db, ctx, id)?.atualizacoes.length, 1);
  });

  test('empresa que não existe é recusada', () => {
    const c = cenarioDuasEmpresas();
    const ctx = ctxTecnico(c);
    comAmbientes(c.db);
    const id = criarVersao(c, ctx);

    const r = agendarAtualizacao(
      c.db,
      ctx,
      {
        releaseId: id,
        organizacaoId: 'org_inventada',
        environmentId: SEM_AMBIENTE,
        agendadoPara: DEPOIS,
        observacao: '',
      },
      escritaDe(ctx),
      AGORA,
    );
    assert.equal(r.ok, false);
    assert.equal(r.ok === false && r.motivo, 'sem_empresa');
  });

  test('versão que não existe é recusada', () => {
    const c = cenarioDuasEmpresas();
    const ctx = ctxTecnico(c);
    comAmbientes(c.db);

    const r = agendarAtualizacao(
      c.db,
      ctx,
      {
        releaseId: 'rls_inventado',
        organizacaoId: 'org_a',
        environmentId: SEM_AMBIENTE,
        agendadoPara: DEPOIS,
        observacao: '',
      },
      escritaDe(ctx),
      AGORA,
    );
    assert.equal(r.ok, false);
    assert.equal(r.ok === false && r.motivo, 'sem_release');
  });
});

describe('isolamento entre empresas', () => {
  test('ambiente de Beta não entra numa atualização declarada de Alfa', () => {
    const c = cenarioDuasEmpresas();
    const ctx = ctxTecnico(c);
    const { ambienteB } = comAmbientes(c.db);
    const id = criarVersao(c, ctx);

    const r = agendarAtualizacao(
      c.db,
      ctx,
      {
        releaseId: id,
        organizacaoId: 'org_a',
        environmentId: ambienteB,
        agendadoPara: DEPOIS,
        observacao: '',
      },
      escritaDe(ctx),
      AGORA,
    );
    assert.equal(r.ok, false);
    assert.equal(r.ok === false && r.motivo, 'ambiente_de_outra_empresa');
    assert.equal(fichaDeRelease(c.db, ctx, id)?.atualizacoes.length, 0);
  });

  test('concluir a atualização de Alfa não escreve a versão do ambiente de Beta', () => {
    const c = cenarioDuasEmpresas();
    const ctx = ctxTecnico(c);
    const { ambienteA } = comAmbientes(c.db);
    const id = criarVersao(c, ctx);
    concluir(c, ctx, id, agendar(c, ctx, id, 'org_a', ambienteA));

    const alfa = c.db.one<{ versao_sistema: string | null }>(
      "SELECT versao_sistema FROM environments WHERE id = 'env_a'",
    );
    const beta = c.db.one<{ versao_sistema: string | null }>(
      "SELECT versao_sistema FROM environments WHERE id = 'env_b'",
    );
    assert.equal(alfa?.versao_sistema, '2.4.0');
    assert.equal(beta?.versao_sistema, null);
  });

  test('atualização de uma versão não é alcançada pelo id de outra versão', () => {
    const c = cenarioDuasEmpresas();
    const ctx = ctxTecnico(c);
    const { ambienteA } = comAmbientes(c.db);
    const a = criarVersao(c, ctx, '2.4.0');
    const b = criarVersao(c, ctx, '2.5.0');
    const deployId = agendar(c, ctx, a, 'org_a', ambienteA);

    const r = mudarEstadoDaAtualizacao(
      c.db,
      ctx,
      { releaseId: b, id: deployId, estado: 'EXECUTANDO', causaFalha: '' },
      escritaDe(ctx),
      AGORA,
    );
    assert.equal(r.ok, false);
    assert.equal(r.ok === false && r.motivo, 'sem_atualizacao');
  });

  test('cliente nenhum lê o catálogo de versões', () => {
    const c = cenarioDuasEmpresas();
    assert.throws(() => listaDeReleases(c.db, c.ctxClienteA), EscopoIncorretoError);
    assert.throws(() => fichaDeRelease(c.db, c.ctxClienteA, 'rls_qualquer'), EscopoIncorretoError);
  });
});

describe('estado da atualização', () => {
  test('EXECUTANDO grava o início, e a retomada depois de falha não o reescreve', () => {
    const c = cenarioDuasEmpresas();
    const ctx = ctxTecnico(c);
    const { ambienteA } = comAmbientes(c.db);
    const id = criarVersao(c, ctx);
    const deployId = agendar(c, ambienteA ? ctx : ctx, id, 'org_a', ambienteA);

    falhar(c, ctx, id, deployId, 'O dump não restaurou dentro da janela.');
    const inicio = c.db.one<{ iniciado_em: string }>(
      'SELECT iniciado_em FROM deployments WHERE id = ?',
      [deployId],
    )?.iniciado_em;

    const r = mudarEstadoDaAtualizacao(
      c.db,
      ctx,
      { releaseId: id, id: deployId, estado: 'EXECUTANDO', causaFalha: '' },
      escritaDe(ctx),
      new Date(T0.getTime() + 3 * 60 * 60 * 1000),
    );
    assert.equal(r.ok, true);
    assert.equal(
      c.db.one<{ iniciado_em: string }>('SELECT iniciado_em FROM deployments WHERE id = ?', [
        deployId,
      ])?.iniciado_em,
      inicio,
    );
  });

  test('falha sem causa é recusada, e com causa a causa fica na linha', () => {
    const c = cenarioDuasEmpresas();
    const ctx = ctxTecnico(c);
    const { ambienteA } = comAmbientes(c.db);
    const id = criarVersao(c, ctx);
    const deployId = agendar(c, ctx, id, 'org_a', ambienteA);

    const exec = mudarEstadoDaAtualizacao(
      c.db,
      ctx,
      { releaseId: id, id: deployId, estado: 'EXECUTANDO', causaFalha: '' },
      escritaDe(ctx),
      AGORA,
    );
    assert.equal(exec.ok, true);

    const sem = mudarEstadoDaAtualizacao(
      c.db,
      ctx,
      { releaseId: id, id: deployId, estado: 'FALHOU', causaFalha: '' },
      escritaDe(ctx),
      AGORA,
    );
    assert.equal(sem.ok, false);
    assert.ok(sem.ok === false && sem.campos?.causaFalha);
    // Recusada é recusada: a linha continua executando.
    assert.equal(
      c.db.one<{ estado: string }>('SELECT estado FROM deployments WHERE id = ?', [deployId])
        ?.estado,
      'EXECUTANDO',
    );

    const com = mudarEstadoDaAtualizacao(
      c.db,
      ctx,
      {
        releaseId: id,
        id: deployId,
        estado: 'FALHOU',
        causaFalha: 'A migração do acervo estourou a janela de 4h.',
      },
      escritaDe(ctx),
      AGORA,
    );
    assert.equal(com.ok, true);

    const ficha = fichaDeRelease(c.db, ctx, id);
    assert.equal(ficha?.atualizacoes[0]?.estado, 'FALHOU');
    assert.match(ficha?.atualizacoes[0]?.causaFalha ?? '', /janela de 4h/);
    assert.ok(ficha?.atualizacoes[0]?.falhouEm);
    assert.equal(ficha?.cobertura.falhas, 1);
  });

  test('rollback sai de CONCLUIDO e de FALHOU, e de nenhum outro estado', () => {
    // A tabela de transições é a fonte: se alguém acrescentar uma saída para
    // `REVERTIDO` num estado novo, este teste acusa antes da tela.
    for (const estado of ESTADOS_DEPLOY) {
      assert.equal(
        transicaoDeployPermitida(estado, 'REVERTIDO'),
        ESTADOS_QUE_PERMITEM_ROLLBACK.includes(estado),
        `rollback a partir de ${estado}`,
      );
    }
    assert.deepEqual(TRANSICOES_DEPLOY.REVERTIDO, []);
  });

  test('reverter o que está apenas AGENDADO é recusado no servidor', () => {
    const c = cenarioDuasEmpresas();
    const ctx = ctxTecnico(c);
    const { ambienteA } = comAmbientes(c.db);
    const id = criarVersao(c, ctx);
    const deployId = agendar(c, ctx, id, 'org_a', ambienteA);

    const r = mudarEstadoDaAtualizacao(
      c.db,
      ctx,
      { releaseId: id, id: deployId, estado: 'REVERTIDO', causaFalha: '' },
      escritaDe(ctx),
      AGORA,
    );
    assert.equal(r.ok, false);
    assert.equal(r.ok === false && r.motivo, 'transicao_invalida');
  });

  test('rollback de uma versão concluída devolve o ambiente à versão anterior', () => {
    const c = cenarioDuasEmpresas();
    const ctx = ctxTecnico(c);
    const { ambienteA } = comAmbientes(c.db);
    const antiga = criarVersao(c, ctx, '2.3.0');
    const nova = criarVersao(c, ctx, '2.4.0');

    concluir(c, ctx, antiga, agendar(c, ctx, antiga, 'org_a', ambienteA));
    assert.equal(
      c.db.one<{ versao_sistema: string }>(
        "SELECT versao_sistema FROM environments WHERE id = 'env_a'",
      )?.versao_sistema,
      '2.3.0',
    );

    const deployNovo = agendar(c, ctx, nova, 'org_a', ambienteA);
    concluir(c, ctx, nova, deployNovo);
    assert.equal(
      c.db.one<{ versao_sistema: string }>(
        "SELECT versao_sistema FROM environments WHERE id = 'env_a'",
      )?.versao_sistema,
      '2.4.0',
    );

    const r = mudarEstadoDaAtualizacao(
      c.db,
      ctx,
      { releaseId: nova, id: deployNovo, estado: 'REVERTIDO', causaFalha: '' },
      escritaDe(ctx),
      AGORA,
    );
    assert.equal(r.ok, true);

    // Volta à 2.3.0, e não a `NULL`: o ambiente continua rodando alguma coisa.
    assert.equal(
      c.db.one<{ versao_sistema: string }>(
        "SELECT versao_sistema FROM environments WHERE id = 'env_a'",
      )?.versao_sistema,
      '2.3.0',
    );
    const trilha = c.db.one<{ valor_anterior: string; valor_novo: string }>(
      `SELECT valor_anterior, valor_novo FROM audit_log
        WHERE acao = ? AND entidade_id = 'env_a' ORDER BY rowid DESC LIMIT 1`,
      [ACAO_RELEASE.versaoDoAmbiente],
    );
    assert.equal(trilha?.valor_anterior, '2.4.0');
    assert.equal(trilha?.valor_novo, '2.3.0');
  });

  test('rollback da única versão concluída deixa o ambiente sem versão dita', () => {
    const c = cenarioDuasEmpresas();
    const ctx = ctxTecnico(c);
    const { ambienteA } = comAmbientes(c.db);
    const id = criarVersao(c, ctx);
    const deployId = agendar(c, ctx, id, 'org_a', ambienteA);
    concluir(c, ctx, id, deployId);

    const r = mudarEstadoDaAtualizacao(
      c.db,
      ctx,
      { releaseId: id, id: deployId, estado: 'REVERTIDO', causaFalha: '' },
      escritaDe(ctx),
      AGORA,
    );
    assert.equal(r.ok, true);
    assert.equal(
      c.db.one<{ versao_sistema: string | null }>(
        "SELECT versao_sistema FROM environments WHERE id = 'env_a'",
      )?.versao_sistema,
      null,
    );
  });

  test('estado fora do vocabulário é recusado', () => {
    const c = cenarioDuasEmpresas();
    const ctx = ctxTecnico(c);
    const { ambienteA } = comAmbientes(c.db);
    const id = criarVersao(c, ctx);
    const deployId = agendar(c, ctx, id, 'org_a', ambienteA);

    const r = mudarEstadoDaAtualizacao(
      c.db,
      ctx,
      { releaseId: id, id: deployId, estado: 'EXPLODIU', causaFalha: '' },
      escritaDe(ctx),
      AGORA,
    );
    assert.equal(r.ok, false);
    assert.equal(r.ok === false && r.motivo, 'estado_desconhecido');
  });

  test('a mudança de estado deixa valor anterior e novo na trilha', () => {
    const c = cenarioDuasEmpresas();
    const ctx = ctxTecnico(c);
    const { ambienteA } = comAmbientes(c.db);
    const id = criarVersao(c, ctx);
    const deployId = agendar(c, ctx, id, 'org_a', ambienteA);
    concluir(c, ctx, id, deployId);

    const linhas = c.db.query<{
      campo: string;
      valor_anterior: string | null;
      valor_novo: string | null;
    }>(
      `SELECT campo, valor_anterior, valor_novo FROM audit_log
        WHERE acao = ? AND entidade_id = ? AND campo = 'estado'
        ORDER BY rowid`,
      [ACAO_RELEASE.deployEstado, deployId],
    );
    assert.deepEqual(
      linhas.map((l) => [l.valor_anterior, l.valor_novo]),
      [
        ['AGENDADO', 'EXECUTANDO'],
        ['EXECUTANDO', 'CONCLUIDO'],
      ],
    );
  });
});

describe('cobertura por cliente', () => {
  test('só o que concluiu conta, e um cliente com dois ambientes conta uma vez', () => {
    const c = cenarioDuasEmpresas();
    const ctx = ctxTecnico(c);
    comAmbientes(c.db);
    const iso = AGORA.toISOString();
    c.db.run(
      `INSERT INTO environments
         (id, organization_id, infrastructure_id, nome, tipo, criado_em, atualizado_em)
       VALUES ('env_a2', 'org_a', 'inf_a', 'Homologação Alfa', 'HOMOLOGACAO', ?, ?)`,
      [iso, iso],
    );
    const id = criarVersao(c, ctx);

    concluir(c, ctx, id, agendar(c, ctx, id, 'org_a', 'env_a'));
    concluir(c, ctx, id, agendar(c, ctx, id, 'org_a', 'env_a2'));
    // Beta fica agendada: não conta como cliente coberto.
    agendar(c, ctx, id, 'org_b', 'env_b');

    const ficha = fichaDeRelease(c.db, ctx, id);
    assert.equal(ficha?.cobertura.clientes, 1);
    assert.equal(ficha?.cobertura.concluidos, 2);
    assert.equal(ficha?.cobertura.emAberto, 1);

    const lista = listaDeReleases(c.db, ctx);
    const linha = lista.linhas.find((l) => l.id === id);
    assert.equal(linha?.clientes, 1);
    assert.equal(linha?.concluidos, 2);
    assert.equal(linha?.emAberto, 1);
    assert.equal(lista.emAberto, 1);
  });

  test('a lista separa rascunho de publicada e põe o rascunho no topo', () => {
    const c = cenarioDuasEmpresas();
    const ctx = ctxTecnico(c);
    criarVersao(c, ctx, '2.4.0', 'MENOR', '2026-11-20');
    const rascunho = criarVersao(c, ctx, '2.5.0', 'MENOR', '');

    const lista = listaDeReleases(c.db, ctx);
    assert.equal(lista.publicadas, 1);
    assert.equal(lista.rascunhos, 1);
    assert.equal(lista.linhas[0]?.id, rascunho);
    assert.equal(lista.linhas[0]?.rascunho, true);
  });

  test('o seletor de empresas não oferece prospect', () => {
    const c = cenarioDuasEmpresas();
    const ctx = ctxTecnico(c);
    comAmbientes(c.db);
    // Transição antes do UPDATE, pelo gatilho da `011`: `comAmbientes` já
    // passou Beta a ATIVO, e voltar atrás é outra mudança de estado.
    const volta = new Date(T0.getTime() + 60 * 1000).toISOString();
    c.db.run(
      `INSERT INTO organization_status_transicoes
         (id, organization_id, de, para, motivo, origem_area, ocorrido_em, criado_em)
       VALUES ('trs_rv', 'org_b', 'ATIVO', 'PROSPECT', 'Voltou a prospect.', 'PAINEL', ?, ?)`,
      [volta, volta],
    );
    c.db.run("UPDATE organizations SET status = 'PROSPECT', status_em = ? WHERE id = 'org_b'", [
      volta,
    ]);
    const id = criarVersao(c, ctx);

    const ficha = fichaDeRelease(c.db, ctx, id);
    assert.deepEqual(
      ficha?.empresas.map((e) => e.id),
      ['org_a'],
    );
    assert.deepEqual(
      ficha?.empresas[0]?.ambientes.map((a) => a.id),
      ['env_a'],
    );
  });

  test('versão inexistente ou excluída não tem ficha', () => {
    const c = cenarioDuasEmpresas();
    const ctx = ctxTecnico(c);
    const id = criarVersao(c, ctx);
    assert.equal(fichaDeRelease(c.db, ctx, 'rls_inventado'), null);
    assert.equal(fichaDeRelease(c.db, ctx, ''), null);

    c.db.run('UPDATE releases SET excluido_em = ? WHERE id = ?', [AGORA.toISOString(), id]);
    assert.equal(fichaDeRelease(c.db, ctx, id), null);
  });
});

describe('permissão, com guarda própria em cada função', () => {
  test('suporte lê as versões e não as escreve', () => {
    const c = cenarioDuasEmpresas();
    const tecnico = ctxTecnico(c);
    const suporte = ctxSuporte(c);
    const { ambienteA } = comAmbientes(c.db);
    const id = criarVersao(c, tecnico);
    const deployId = agendar(c, tecnico, id, 'org_a', ambienteA);

    // Lê: `infra.ler`, que o papel de suporte tem.
    assert.equal(fichaDeRelease(c.db, suporte, id)?.versao, '2.4.0');
    assert.equal(fichaDeRelease(c.db, suporte, id)?.podeEditar, false);
    assert.ok(listaDeReleases(c.db, suporte).linhas.length > 0);

    // Não escreve: `release.gerenciar`, que ele não tem. Todas as cinco
    // mutações recusam, cada uma com a guarda dela.
    const escrita = escritaDe(suporte);
    for (const resultado of [
      salvarRelease(
        c.db,
        suporte,
        { id: '', versao: '9.0.0', tipo: 'MAIOR', resumo: '', publicadoEm: '', estrategiaRollback: '' },
        escrita,
      ),
      salvarNota(
        c.db,
        suporte,
        { releaseId: id, id: '', tipo: 'MELHORIA', titulo: 'Tentativa', detalhe: '' },
        escrita,
      ),
      removerNota(c.db, suporte, { releaseId: id, id: 'rln_qualquer' }, escrita),
      agendarAtualizacao(
        c.db,
        suporte,
        {
          releaseId: id,
          organizacaoId: 'org_a',
          environmentId: SEM_AMBIENTE,
          agendadoPara: DEPOIS,
          observacao: '',
        },
        escrita,
        AGORA,
      ),
      mudarEstadoDaAtualizacao(
        c.db,
        suporte,
        { releaseId: id, id: deployId, estado: 'EXECUTANDO', causaFalha: '' },
        escrita,
        AGORA,
      ),
    ]) {
      assert.equal(resultado.ok, false);
      assert.equal(resultado.ok === false && resultado.motivo, 'sem_permissao');
    }

    // Nada mudou.
    assert.equal(
      c.db.one<{ estado: string }>('SELECT estado FROM deployments WHERE id = ?', [deployId])
        ?.estado,
      'AGENDADO',
    );
  });

  test('perfil sem infra.ler não lê, mesmo sendo da Flex', () => {
    const c = cenarioDuasEmpresas();
    const ctx = ctxTecnico(c);
    const id = criarVersao(c, ctx);
    // Comercial é da Flex e não tem `infra.ler` (migração `001`).
    const comercial = ctxComPapel(c.db, 'COMERCIAL', 'org_a', { sufixo: 'rc' });

    assert.throws(() => listaDeReleases(c.db, comercial), PermissaoNegadaError);
    assert.throws(() => fichaDeRelease(c.db, comercial, id), PermissaoNegadaError);
  });

  test('escopo de cliente é recusado antes da permissão em toda escrita', () => {
    const c = cenarioDuasEmpresas();
    const escrita = escritaDe(c.ctxClienteA);
    assert.throws(
      () =>
        salvarRelease(
          c.db,
          c.ctxClienteA,
          { id: '', versao: '1.0.0', tipo: 'MENOR', resumo: '', publicadoEm: '', estrategiaRollback: '' },
          escrita,
        ),
      EscopoIncorretoError,
    );
    assert.throws(
      () =>
        agendarAtualizacao(
          c.db,
          c.ctxClienteA,
          {
            releaseId: 'rls_x',
            organizacaoId: 'org_a',
            environmentId: SEM_AMBIENTE,
            agendadoPara: DEPOIS,
            observacao: '',
          },
          escrita,
          AGORA,
        ),
      EscopoIncorretoError,
    );
  });
});

describe('auditoria na mesma transação', () => {
  test('trilha quebrada desfaz o cadastro da versão', () => {
    const c = cenarioDuasEmpresas();
    const ctx = ctxTecnico(c);
    const quebrado = bancoComTrilhaQuebrada(c.db);

    assert.throws(
      () =>
        salvarRelease(
          quebrado,
          ctx,
          { id: '', versao: '4.0.0', tipo: 'MAIOR', resumo: '', publicadoEm: '', estrategiaRollback: '' },
          escritaDe(ctx),
        ),
      TrilhaQuebradaError,
    );
    assert.equal(
      c.db.one<{ total: number }>('SELECT COUNT(*) AS total FROM releases')?.total,
      0,
    );
  });

  test('trilha quebrada desfaz o agendamento', () => {
    const c = cenarioDuasEmpresas();
    const ctx = ctxTecnico(c);
    const { ambienteA } = comAmbientes(c.db);
    const id = criarVersao(c, ctx);
    const quebrado = bancoComTrilhaQuebrada(c.db);

    assert.throws(
      () =>
        agendarAtualizacao(
          quebrado,
          ctx,
          {
            releaseId: id,
            organizacaoId: 'org_a',
            environmentId: ambienteA,
            agendadoPara: DEPOIS,
            observacao: '',
          },
          escritaDe(ctx),
          AGORA,
        ),
      TrilhaQuebradaError,
    );
    assert.equal(
      c.db.one<{ total: number }>('SELECT COUNT(*) AS total FROM deployments')?.total,
      0,
    );
  });

  test('trilha quebrada desfaz a mudança de estado e a versão do ambiente', () => {
    const c = cenarioDuasEmpresas();
    const ctx = ctxTecnico(c);
    const { ambienteA } = comAmbientes(c.db);
    const id = criarVersao(c, ctx);
    const deployId = agendar(c, ctx, id, 'org_a', ambienteA);
    const exec = mudarEstadoDaAtualizacao(
      c.db,
      ctx,
      { releaseId: id, id: deployId, estado: 'EXECUTANDO', causaFalha: '' },
      escritaDe(ctx),
      AGORA,
    );
    assert.equal(exec.ok, true);

    const quebrado = bancoComTrilhaQuebrada(c.db);
    assert.throws(
      () =>
        mudarEstadoDaAtualizacao(
          quebrado,
          ctx,
          { releaseId: id, id: deployId, estado: 'CONCLUIDO', causaFalha: '' },
          escritaDe(ctx),
          AGORA,
        ),
      TrilhaQuebradaError,
    );

    const linha = c.db.one<{ estado: string }>('SELECT estado FROM deployments WHERE id = ?', [
      deployId,
    ]);
    assert.equal(linha?.estado, 'EXECUTANDO');
    assert.equal(
      c.db.one<{ versao_sistema: string | null }>(
        "SELECT versao_sistema FROM environments WHERE id = 'env_a'",
      )?.versao_sistema,
      null,
    );
  });
});

describe('a tabela de transições', () => {
  test('nenhum estado oferece a si mesmo como destino', () => {
    for (const estado of ESTADOS_DEPLOY) {
      assert.equal(
        transicaoDeployPermitida(estado, estado),
        false,
        `${estado} não vai para si mesmo`,
      );
    }
  });

  test('todo destino oferecido existe no vocabulário', () => {
    for (const [de, destinos] of Object.entries(TRANSICOES_DEPLOY)) {
      for (const para of destinos) {
        assert.ok(
          (ESTADOS_DEPLOY as readonly string[]).includes(para),
          `${de} → ${para as EstadoDeploy}`,
        );
      }
    }
  });
});
