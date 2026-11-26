/**
 * Migração 009_crm — classificação, atribuição, origem, interações e perda.
 *
 * O que estes testes cobram são as garantias que o banco precisa dar sozinho,
 * porque sobrevivem a qualquer defeito de aplicação: lead perdido sem motivo
 * não entra nem por INSERT nem por UPDATE, dois responsáveis abertos no mesmo
 * cadastro não existem, duas origens no mesmo cadastro não existem, campo de
 * tarefa em linha que não é tarefa é recusado, e as listas de `CHECK` são as
 * mesmas de `lib/dominio/crm.ts`.
 */
import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { bancoMigrado } from '../ajuda/banco.ts';
import type { Banco } from '../../lib/db/driver.ts';
import {
  CLASSIFICACOES_LEAD,
  TIPOS_INTERACAO,
  CANAIS_INTERACAO,
  CANAIS_ORIGEM,
  STATUS_TAREFA,
  MOTIVOS_PERDA_INICIAIS,
} from '../../lib/dominio/crm.ts';
import { TABELAS_MULTI_TENANT } from '../../lib/db/repositorio.ts';

const AGORA = '2026-11-25T12:00:00.000Z';
const SQL = readFileSync('migrations/009_crm.sql', 'utf8');

type Campos = Record<string, string | number | null | undefined>;

function inserir(db: Banco, tabela: string, campos: Campos): void {
  const nomes = Object.keys(campos).filter((n) => campos[n] !== undefined);
  db.run(
    `INSERT INTO ${tabela} (${nomes.join(', ')}) VALUES (${nomes.map(() => '?').join(', ')})`,
    nomes.map((n) => campos[n] ?? null),
  );
}

function bancoComLead(status = 'EM_ANALISE'): Banco {
  const db = bancoMigrado();
  inserir(db, 'organizations', {
    id: 'org_a',
    razao_social: 'Alfa Leilões Ltda',
    cnpj: '11111111000191',
    criado_em: AGORA,
    atualizado_em: AGORA,
  });
  inserir(db, 'users', {
    id: 'usr_flex',
    escopo: 'FLEX',
    nome: 'Bruno Comercial',
    email: 'bruno@flex.test',
    senha_hash: 'h',
    criado_em: AGORA,
    atualizado_em: AGORA,
  });
  inserir(db, 'leads', {
    id: 'led_1',
    organization_id: 'org_a',
    protocolo: 'FX-2026-AAA111',
    status,
    status_em: AGORA,
    enviado_em: AGORA,
    razao_social: 'Alfa Leilões Ltda',
    cnpj: '11111111000191',
    criado_em: AGORA,
    atualizado_em: AGORA,
  });
  return db;
}

/** Uma linha que precisa existir: afirma antes de devolver. */
function linhaUnica<T extends Record<string, unknown>>(
  db: Banco,
  sql: string,
  parametros: (string | number)[] = [],
): T {
  const linha = db.one<T>(sql, parametros);
  assert.ok(linha, `consulta sem resultado: ${sql}`);
  return linha;
}

/** Contagem de linhas de uma tabela já validada pelo teste. */
function contar(db: Banco, sql: string, parametros: (string | number)[] = []): number {
  return linhaUnica<{ n: number }>(db, sql, parametros).n;
}

function colunas(db: Banco, tabela: string): string[] {
  return db
    .query<{ name: string }>('SELECT name FROM pragma_table_info(?)', [tabela])
    .map((l) => l.name);
}

/**
 * Valores aceitos por um CHECK de lista, lidos do SQL da migração.
 * `inicioDaDeclaracao` é o começo literal da linha da coluna, porque o mesmo
 * nome de coluna aparece em mais de uma tabela desta migração.
 */
function listaDoCheck(inicioDaDeclaracao: string): string[] {
  const posicao = SQL.indexOf(inicioDaDeclaracao);
  assert.notEqual(posicao, -1, `não achei "${inicioDaDeclaracao}" em 009_crm.sql`);
  const trecho = SQL.slice(posicao);
  const inicio = trecho.indexOf('IN (');
  const fim = trecho.indexOf(')', inicio);
  return trecho
    .slice(inicio + 4, fim)
    .split(',')
    .map((v) => v.trim().replace(/^'|'$/g, ''))
    .filter((v) => v.length > 0);
}

describe('009_crm — colunas comerciais do lead', () => {
  test('o lead ganha classificação, previsão e motivo de perda', () => {
    const db = bancoComLead();
    const nomes = colunas(db, 'leads');
    for (const c of [
      'classificacao',
      'previsao_fechamento_em',
      'motivo_perda_id',
      'motivo_perda_detalhe',
    ]) {
      assert.ok(nomes.includes(c), `leads deveria ter a coluna ${c}`);
    }
  });

  test('lead existente continua sem classificação e sem previsão', () => {
    const db = bancoComLead();
    const lead = linhaUnica<{ classificacao: string | null; previsao_fechamento_em: string | null }>(
      db,
      'SELECT classificacao, previsao_fechamento_em FROM leads WHERE id = ?',
      ['led_1'],
    );
    assert.equal(lead.classificacao, null);
    assert.equal(lead.previsao_fechamento_em, null);
  });

  test('classificação fora da lista é recusada', () => {
    const db = bancoComLead();
    assert.throws(
      () => db.run('UPDATE leads SET classificacao = ? WHERE id = ?', ['MUITO_QUENTE', 'led_1']),
      /CHECK/i,
    );
  });

  test('as classificações do CHECK são as de lib/dominio/crm.ts', () => {
    assert.deepEqual(listaDoCheck('classificacao TEXT'), [...CLASSIFICACOES_LEAD]);
  });

  test('previsão de fechamento precisa ser data AAAA-MM-DD', () => {
    const db = bancoComLead();
    db.run('UPDATE leads SET previsao_fechamento_em = ? WHERE id = ?', ['2026-12-31', 'led_1']);
    for (const ruim of ['31/12/2026', '2026-12-31T00:00:00.000Z', 'amanhã', '2026-12']) {
      assert.throws(
        () => db.run('UPDATE leads SET previsao_fechamento_em = ? WHERE id = ?', [ruim, 'led_1']),
        /CHECK/i,
        `deveria recusar ${ruim}`,
      );
    }
  });
});

describe('009_crm — motivo de perda obrigatório', () => {
  test('o catálogo semeado é o que o código espera', () => {
    const db = bancoMigrado();
    const chaves = db
      .query<{ chave: string }>('SELECT chave FROM motivos_perda ORDER BY ordem')
      .map((l) => l.chave);
    assert.deepEqual([...chaves].sort(), [...MOTIVOS_PERDA_INICIAIS].sort());
  });

  test('UPDATE para PERDIDO sem motivo é abortado', () => {
    const db = bancoComLead();
    assert.throws(
      () =>
        db.run('UPDATE leads SET status = ?, status_em = ? WHERE id = ?', [
          'PERDIDO',
          AGORA,
          'led_1',
        ]),
      /motivo de perda/i,
    );
  });

  test('UPDATE para PERDIDO com motivo passa', () => {
    const db = bancoComLead();
    db.run('UPDATE leads SET status = ?, status_em = ?, motivo_perda_id = ? WHERE id = ?', [
      'PERDIDO',
      AGORA,
      'mpd_preco',
      'led_1',
    ]);
    const lead = linhaUnica<{ status: string; motivo_perda_id: string }>(
      db,
      'SELECT status, motivo_perda_id FROM leads WHERE id = ?',
      ['led_1'],
    );
    assert.equal(lead.status, 'PERDIDO');
    assert.equal(lead.motivo_perda_id, 'mpd_preco');
  });

  test('apagar o motivo de um lead já perdido é abortado', () => {
    const db = bancoComLead();
    db.run('UPDATE leads SET status = ?, status_em = ?, motivo_perda_id = ? WHERE id = ?', [
      'PERDIDO',
      AGORA,
      'mpd_preco',
      'led_1',
    ]);
    assert.throws(
      () => db.run('UPDATE leads SET motivo_perda_id = NULL WHERE id = ?', ['led_1']),
      /motivo de perda/i,
    );
  });

  test('INSERT nascendo PERDIDO sem motivo é abortado', () => {
    const db = bancoComLead();
    assert.throws(
      () =>
        inserir(db, 'leads', {
          id: 'led_2',
          organization_id: 'org_a',
          protocolo: 'FX-2026-BBB222',
          status: 'PERDIDO',
          status_em: AGORA,
          enviado_em: AGORA,
          razao_social: 'Alfa Leilões Ltda',
          cnpj: '11111111000191',
          criado_em: AGORA,
          atualizado_em: AGORA,
        }),
      /motivo de perda/i,
    );
  });

  test('motivo que saiu de uso é desativado, não apagado', () => {
    const db = bancoMigrado();
    const nomes = colunas(db, 'motivos_perda');
    assert.ok(nomes.includes('ativo'));
    db.run('UPDATE motivos_perda SET ativo = 0 WHERE chave = ?', ['PRECO']);
    assert.equal(
      contar(db, 'SELECT COUNT(*) AS n FROM motivos_perda'),
      MOTIVOS_PERDA_INICIAIS.length,
    );
  });

  test('motivos_perda não tem tenant e fica fora do registro multi-tenant', () => {
    const db = bancoMigrado();
    assert.ok(!colunas(db, 'motivos_perda').includes('organization_id'));
    assert.equal(TABELAS_MULTI_TENANT.motivos_perda, undefined);
  });
});

describe('009_crm — atribuição de responsável', () => {
  function atribuir(db: Banco, extra: Campos = {}): void {
    inserir(db, 'lead_atribuicoes', {
      id: 'lat_1',
      organization_id: 'org_a',
      lead_id: 'led_1',
      responsavel_user_id: 'usr_flex',
      responsavel_nome: 'Bruno Comercial',
      atribuida_em: AGORA,
      atribuida_por_user_id: 'usr_flex',
      criado_em: AGORA,
      atualizado_em: AGORA,
      ...extra,
    });
  }

  test('dois responsáveis abertos no mesmo lead não existem', () => {
    const db = bancoComLead();
    atribuir(db);
    assert.throws(() => atribuir(db, { id: 'lat_2' }), /UNIQUE/i);
  });

  test('encerrada a primeira, outra pode abrir', () => {
    const db = bancoComLead();
    atribuir(db);
    db.run('UPDATE lead_atribuicoes SET encerrada_em = ? WHERE id = ?', [
      '2026-11-26T12:00:00.000Z',
      'lat_1',
    ]);
    atribuir(db, { id: 'lat_2', atribuida_em: '2026-11-26T12:00:00.000Z' });
    assert.equal(
      contar(db, 'SELECT COUNT(*) AS n FROM lead_atribuicoes WHERE encerrada_em IS NULL'),
      1,
    );
  });

  test('encerramento antes da atribuição é recusado', () => {
    const db = bancoComLead();
    assert.throws(
      () => atribuir(db, { encerrada_em: '2026-11-24T12:00:00.000Z' }),
      /CHECK/i,
    );
  });

  test('o nome do responsável sobrevive à saída da pessoa', () => {
    const db = bancoComLead();
    atribuir(db);
    db.run('DELETE FROM users WHERE id = ?', ['usr_flex']);
    const linha = linhaUnica<{ responsavel_user_id: string | null; responsavel_nome: string }>(
      db,
      'SELECT responsavel_user_id, responsavel_nome FROM lead_atribuicoes WHERE id = ?',
      ['lat_1'],
    );
    assert.equal(linha.responsavel_user_id, null);
    assert.equal(linha.responsavel_nome, 'Bruno Comercial');
  });
});

describe('009_crm — origem e campanha', () => {
  function origem(db: Banco, extra: Campos = {}): void {
    inserir(db, 'lead_origens', {
      id: 'lor_1',
      organization_id: 'org_a',
      lead_id: 'led_1',
      canal: 'ANUNCIO',
      campanha: 'leilao-judicial-2026',
      criado_em: AGORA,
      atualizado_em: AGORA,
      ...extra,
    });
  }

  test('uma origem por lead', () => {
    const db = bancoComLead();
    origem(db);
    assert.throws(() => origem(db, { id: 'lor_2' }), /UNIQUE/i);
  });

  test('canal fora da lista é recusado', () => {
    const db = bancoComLead();
    assert.throws(() => origem(db, { canal: 'TELEPATIA' }), /CHECK/i);
  });

  test('sem canal informado, o padrão é NAO_INFORMADO', () => {
    const db = bancoComLead();
    inserir(db, 'lead_origens', {
      id: 'lor_1',
      organization_id: 'org_a',
      lead_id: 'led_1',
      criado_em: AGORA,
      atualizado_em: AGORA,
    });
    assert.equal(
      linhaUnica<{ canal: string }>(db, 'SELECT canal FROM lead_origens WHERE id = ?', ['lor_1'])
        .canal,
      'NAO_INFORMADO',
    );
  });

  test('os canais do CHECK são os de lib/dominio/crm.ts', () => {
    assert.deepEqual(listaDoCheck('canal           TEXT NOT NULL'), [...CANAIS_ORIGEM]);
  });
});

describe('009_crm — interações', () => {
  function interacao(db: Banco, extra: Campos = {}): void {
    inserir(db, 'lead_interacoes', {
      id: 'lin_1',
      organization_id: 'org_a',
      lead_id: 'led_1',
      tipo: 'CONTATO',
      canal: 'TELEFONE',
      assunto: 'Primeira ligação',
      ocorrida_em: AGORA,
      registrada_por_user_id: 'usr_flex',
      registrada_por_nome: 'Bruno Comercial',
      criado_em: AGORA,
      atualizado_em: AGORA,
      ...extra,
    });
  }

  test('contato sem canal é recusado', () => {
    const db = bancoComLead();
    assert.throws(() => interacao(db, { canal: null }), /CHECK/i);
  });

  test('contato sem data de ocorrência é recusado', () => {
    const db = bancoComLead();
    assert.throws(() => interacao(db, { ocorrida_em: null }), /CHECK/i);
  });

  test('nota com canal é recusada', () => {
    const db = bancoComLead();
    assert.throws(
      () => interacao(db, { tipo: 'NOTA', canal: 'EMAIL' }),
      /CHECK/i,
    );
  });

  test('reunião precisa de hora marcada', () => {
    const db = bancoComLead();
    assert.throws(
      () => interacao(db, { tipo: 'REUNIAO', canal: 'VIDEO', agendada_em: null }),
      /CHECK/i,
    );
    interacao(db, {
      id: 'lin_2',
      tipo: 'REUNIAO',
      canal: 'VIDEO',
      agendada_em: '2026-12-01T14:00:00.000Z',
      ocorrida_em: null,
    });
  });

  test('tarefa exige status, e linha que não é tarefa não tem campo de tarefa', () => {
    const db = bancoComLead();
    assert.throws(
      () =>
        interacao(db, {
          tipo: 'TAREFA',
          canal: null,
          ocorrida_em: null,
          tarefa_status: null,
        }),
      /CHECK/i,
    );
    assert.throws(() => interacao(db, { tarefa_status: 'ABERTA' }), /CHECK/i);
    assert.throws(() => interacao(db, { tarefa_responsavel_user_id: 'usr_flex' }), /CHECK/i);
  });

  test('tarefa concluída exige a hora da conclusão, e aberta não a tem', () => {
    const db = bancoComLead();
    const tarefa: Campos = {
      tipo: 'TAREFA',
      canal: null,
      ocorrida_em: null,
      agendada_em: '2026-12-01T14:00:00.000Z',
      tarefa_responsavel_user_id: 'usr_flex',
    };
    assert.throws(
      () => interacao(db, { ...tarefa, tarefa_status: 'CONCLUIDA' }),
      /CHECK/i,
    );
    assert.throws(
      () => interacao(db, { ...tarefa, tarefa_status: 'ABERTA', concluida_em: AGORA }),
      /CHECK/i,
    );
    interacao(db, { ...tarefa, tarefa_status: 'ABERTA' });
  });

  test('tipo e canal do CHECK são os de lib/dominio/crm.ts', () => {
    assert.deepEqual(listaDoCheck('tipo            TEXT NOT NULL'), [...TIPOS_INTERACAO]);
    assert.deepEqual(listaDoCheck('canal           TEXT CHECK'), [...CANAIS_INTERACAO]);
    assert.deepEqual(listaDoCheck('tarefa_status   TEXT CHECK'), [...STATUS_TAREFA]);
  });

  test('o histórico é apagado logicamente', () => {
    const db = bancoComLead();
    interacao(db);
    db.run('UPDATE lead_interacoes SET excluido_em = ? WHERE id = ?', [AGORA, 'lin_1']);
    assert.equal(contar(db, 'SELECT COUNT(*) AS n FROM lead_interacoes'), 1);
  });
});

describe('009_crm — isolamento', () => {
  test('as três tabelas novas de cliente estão no registro multi-tenant', () => {
    for (const tabela of ['lead_atribuicoes', 'lead_origens', 'lead_interacoes']) {
      assert.equal(TABELAS_MULTI_TENANT[tabela], 'organization_id');
    }
  });

  test('apagar a organização leva as linhas do CRM com ela', () => {
    const db = bancoComLead();
    inserir(db, 'lead_atribuicoes', {
      id: 'lat_1',
      organization_id: 'org_a',
      lead_id: 'led_1',
      responsavel_nome: 'Bruno Comercial',
      atribuida_em: AGORA,
      criado_em: AGORA,
      atualizado_em: AGORA,
    });
    inserir(db, 'lead_origens', {
      id: 'lor_1',
      organization_id: 'org_a',
      lead_id: 'led_1',
      criado_em: AGORA,
      atualizado_em: AGORA,
    });
    inserir(db, 'lead_interacoes', {
      id: 'lin_1',
      organization_id: 'org_a',
      lead_id: 'led_1',
      tipo: 'NOTA',
      assunto: 'Nota interna',
      ocorrida_em: AGORA,
      registrada_por_nome: 'Bruno Comercial',
      criado_em: AGORA,
      atualizado_em: AGORA,
    });
    db.run('DELETE FROM organizations WHERE id = ?', ['org_a']);
    for (const tabela of ['lead_atribuicoes', 'lead_origens', 'lead_interacoes']) {
      assert.equal(
        contar(db, `SELECT COUNT(*) AS n FROM ${tabela}`),
        0,
        `${tabela} deveria ter ido com a organização`,
      );
    }
  });
});
