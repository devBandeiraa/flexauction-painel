/**
 * Migração 011_clientes — ficha do cliente, contatos e histórico de estado.
 *
 * O que estes testes cobram são as garantias que o banco dá sozinho, porque
 * sobrevivem a qualquer defeito de aplicação: mudança de estado sem a linha de
 * histórico que a explica é recusada, suspensão e encerramento sem motivo não
 * entram, transição de um estado para ele mesmo não entra, dois contatos da
 * mesma função no mesmo cliente não existem, um contato do cadastro não pode
 * originar duas linhas da ficha, e a lista de `CHECK` é a mesma de
 * `lib/dominio/cliente-status.ts`.
 */
import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { bancoMigrado } from '../ajuda/banco.ts';
import type { Banco } from '../../lib/db/driver.ts';
import { STATUS_CLIENTE } from '../../lib/dominio/cliente-status.ts';
import { TABELAS_MULTI_TENANT } from '../../lib/db/repositorio.ts';

const AGORA = '2026-11-26T12:00:00.000Z';
const DEPOIS = '2026-11-26T13:00:00.000Z';
const SQL = readFileSync('migrations/011_clientes.sql', 'utf8');

type Campos = Record<string, string | number | null | undefined>;

function inserir(db: Banco, tabela: string, campos: Campos): void {
  const nomes = Object.keys(campos).filter((n) => campos[n] !== undefined);
  db.run(
    `INSERT INTO ${tabela} (${nomes.join(', ')}) VALUES (${nomes.map(() => '?').join(', ')})`,
    nomes.map((n) => campos[n] ?? null),
  );
}

/**
 * Banco com a organização Alfa no estado pedido.
 *
 * Desde `012_estado_cliente_sem_atalho.sql` nenhuma organização nasce pronta:
 * ela nasce `PROSPECT` e caminha, gravando o histórico de cada passo. Por isso
 * o apoio caminha também, em vez de inserir o estado final — era o atalho que
 * a revisão da tarefa 3.8 encontrou, e teste que usa atalho fechado não prova
 * o caminho que o código percorre.
 */
function bancoComCliente(status = 'PROSPECT'): Banco {
  const db = bancoMigrado();
  inserir(db, 'organizations', {
    id: 'org_a',
    razao_social: 'Alfa Leilões Ltda',
    cnpj: '11111111000191',
    status: 'PROSPECT',
    status_em: AGORA,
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
    status: 'GANHO',
    status_em: AGORA,
    enviado_em: AGORA,
    razao_social: 'Alfa Leilões Ltda',
    cnpj: '11111111000191',
    criado_em: AGORA,
    atualizado_em: AGORA,
  });

  // O caminho até o estado pedido, um passo por hora para que `status_em`
  // ande para frente, como o gatilho de 012 exige.
  const CAMINHO = ['PROSPECT', 'EM_IMPLANTACAO', 'ATIVO'] as const;
  const destino = CAMINHO.indexOf(status as (typeof CAMINHO)[number]);
  if (destino < 0) {
    throw new Error(`bancoComCliente não sabe caminhar até ${status}`);
  }
  for (let passo = 1; passo <= destino; passo += 1) {
    const quando = `2026-11-26T${String(12 + passo).padStart(2, '0')}:00:00.000Z`;
    const de = CAMINHO[passo - 1] as string;
    const para = CAMINHO[passo] as string;
    inserir(db, 'organization_status_transicoes', {
      id: `ost_apoio_${passo}`,
      organization_id: 'org_a',
      de,
      para,
      ocorrido_em: quando,
      criado_em: quando,
    });
    db.run('UPDATE organizations SET status = ?, status_em = ? WHERE id = ?', [
      para,
      quando,
      'org_a',
    ]);
  }
  return db;
}

function colunas(db: Banco, tabela: string): string[] {
  return db
    .query<{ name: string }>('SELECT name FROM pragma_table_info(?)', [tabela])
    .map((l) => l.name);
}

/**
 * Transição válida gravada do jeito que a aplicação grava: histórico primeiro,
 * UPDATE depois, mesmo `ocorrido_em` nas duas pontas.
 */
function transitar(
  db: Banco,
  de: string,
  para: string,
  opcoes: { motivo?: string | null; quando?: string } = {},
): void {
  const quando = opcoes.quando ?? DEPOIS;
  inserir(db, 'organization_status_transicoes', {
    id: `ost_${de}_${para}`,
    organization_id: 'org_a',
    de,
    para,
    motivo: opcoes.motivo ?? null,
    ator_user_id: 'usr_flex',
    ator_nome: 'Bruno Comercial',
    origem_area: 'PAINEL',
    ocorrido_em: quando,
    criado_em: quando,
  });
  db.run('UPDATE organizations SET status = ?, status_em = ? WHERE id = ?', [para, quando, 'org_a']);
}

describe('011_clientes — ficha do cliente em organizations', () => {
  test('as colunas da ficha existem', () => {
    const db = bancoComCliente();
    const nomes = colunas(db, 'organizations');
    for (const esperada of [
      'status_em',
      'cliente_desde',
      'lead_origem_id',
      'inscricao_estadual',
      'inscricao_municipal',
      'cep',
      'logradouro',
      'numero',
      'complemento',
      'bairro',
      'cidade',
      'uf',
      'site',
      'email_geral',
      'telefone_geral',
      'representante_nome',
      'representante_cargo',
      'representante_poderes',
      'observacao_interna',
    ]) {
      assert.ok(nomes.includes(esperada), `falta a coluna ${esperada} em organizations`);
    }
  });

  test('o CPF do representante NÃO é duplicado na ficha (decisão 2 de 011)', () => {
    const db = bancoComCliente();
    assert.ok(
      !colunas(db, 'organizations').includes('representante_cpf'),
      'o CPF do representante vive no lead; duplicá-lo dobra a exposição de dado pessoal',
    );
  });

  test('organização existente ganha status_em preenchido pela migração', () => {
    // O banco migrado em memória não tem linha anterior à migração, então o
    // que se cobra aqui é a instrução de backfill estar no arquivo.
    assert.match(SQL, /UPDATE organizations SET status_em = criado_em WHERE status_em IS NULL/);
  });

  test('uf da ficha aceita só duas letras', () => {
    const db = bancoComCliente();
    db.run("UPDATE organizations SET uf = 'SP' WHERE id = 'org_a'");
    assert.throws(() => db.run("UPDATE organizations SET uf = 'SPX' WHERE id = 'org_a'"));
  });
});

describe('011_clientes — mudança de estado exige histórico', () => {
  test('a lista do CHECK é a mesma de cliente-status.ts', () => {
    for (const status of STATUS_CLIENTE) {
      assert.ok(SQL.includes(`'${status}'`), `${status} não aparece nos CHECK de 011`);
    }
    const noCheck = SQL.match(/de\s+TEXT NOT NULL CHECK \(de IN\s*\n?\s*\(([^)]+)\)/);
    assert.ok(noCheck, 'CHECK de "de" não encontrado');
    const listados = (noCheck[1] ?? '')
      .split(',')
      .map((v) => v.trim().replaceAll("'", ''))
      .filter(Boolean)
      .sort();
    assert.deepEqual(listados, [...STATUS_CLIENTE].sort());
  });

  test('UPDATE de status sem linha de histórico é recusado', () => {
    const db = bancoComCliente();
    assert.throws(
      () => db.run("UPDATE organizations SET status = 'EM_IMPLANTACAO' WHERE id = 'org_a'"),
      /organization_status_transicoes/,
      'o banco tem de recusar mudança de estado sem o histórico que a explica',
    );
    assert.equal(
      db.one<{ status: string }>("SELECT status FROM organizations WHERE id = 'org_a'")?.status,
      'PROSPECT',
    );
  });

  test('UPDATE com histórico de outro par de estados é recusado', () => {
    const db = bancoComCliente();
    inserir(db, 'organization_status_transicoes', {
      id: 'ost_1',
      organization_id: 'org_a',
      de: 'EM_IMPLANTACAO',
      para: 'ATIVO',
      ocorrido_em: DEPOIS,
      criado_em: DEPOIS,
    });
    assert.throws(() =>
      db.run('UPDATE organizations SET status = ?, status_em = ? WHERE id = ?', [
        'EM_IMPLANTACAO',
        DEPOIS,
        'org_a',
      ]),
    );
  });

  test('UPDATE com histórico de instante diferente é recusado', () => {
    const db = bancoComCliente();
    inserir(db, 'organization_status_transicoes', {
      id: 'ost_1',
      organization_id: 'org_a',
      de: 'PROSPECT',
      para: 'EM_IMPLANTACAO',
      ocorrido_em: DEPOIS,
      criado_em: DEPOIS,
    });
    assert.throws(
      () =>
        db.run('UPDATE organizations SET status = ?, status_em = ? WHERE id = ?', [
          'EM_IMPLANTACAO',
          '2026-11-26T14:00:00.000Z',
          'org_a',
        ]),
      /organization_status_transicoes/,
      'histórico de um instante e status_em de outro não é a mesma transição',
    );
  });

  test('UPDATE com histórico de outra organização é recusado', () => {
    const db = bancoComCliente();
    inserir(db, 'organizations', {
      id: 'org_b',
      razao_social: 'Beta Leilões Ltda',
      cnpj: '22222222000192',
      status_em: AGORA,
      criado_em: AGORA,
      atualizado_em: AGORA,
    });
    inserir(db, 'organization_status_transicoes', {
      id: 'ost_b',
      organization_id: 'org_b',
      de: 'PROSPECT',
      para: 'EM_IMPLANTACAO',
      ocorrido_em: DEPOIS,
      criado_em: DEPOIS,
    });
    assert.throws(() =>
      db.run('UPDATE organizations SET status = ?, status_em = ? WHERE id = ?', [
        'EM_IMPLANTACAO',
        DEPOIS,
        'org_a',
      ]),
    );
  });

  test('a transição gravada na ordem certa passa', () => {
    const db = bancoComCliente();
    transitar(db, 'PROSPECT', 'EM_IMPLANTACAO');
    const linha = db.one<{ status: string; status_em: string }>(
      "SELECT status, status_em FROM organizations WHERE id = 'org_a'",
    );
    assert.equal(linha?.status, 'EM_IMPLANTACAO');
    assert.equal(linha?.status_em, DEPOIS);
  });

  test('UPDATE que não toca o status continua livre', () => {
    const db = bancoComCliente();
    db.run("UPDATE organizations SET nome_fantasia = 'Alfa' WHERE id = 'org_a'");
    assert.equal(
      db.one<{ nome_fantasia: string }>("SELECT nome_fantasia FROM organizations WHERE id = 'org_a'")
        ?.nome_fantasia,
      'Alfa',
    );
  });

  test('suspensão e encerramento sem motivo não entram', () => {
    const db = bancoComCliente();
    for (const para of ['SUSPENSO', 'ENCERRADO']) {
      assert.throws(
        () =>
          inserir(db, 'organization_status_transicoes', {
            id: `ost_${para}`,
            organization_id: 'org_a',
            de: 'ATIVO',
            para,
            ocorrido_em: DEPOIS,
            criado_em: DEPOIS,
          }),
        /CHECK|constraint/i,
        `${para} sem motivo tem de ser recusado`,
      );
    }
  });

  test('motivo só com espaço vale como motivo ausente', () => {
    const db = bancoComCliente();
    assert.throws(() =>
      inserir(db, 'organization_status_transicoes', {
        id: 'ost_susp',
        organization_id: 'org_a',
        de: 'ATIVO',
        para: 'SUSPENSO',
        motivo: '   ',
        ocorrido_em: DEPOIS,
        criado_em: DEPOIS,
      }),
    );
  });

  test('suspensão com motivo entra', () => {
    const db = bancoComCliente('ATIVO');
    // Depois das 14h, que é quando o apoio deixou o cliente ativo: o gatilho
    // de 012 exige que o tempo do estado ande para frente.
    transitar(db, 'ATIVO', 'SUSPENSO', {
      motivo: 'Inadimplência de duas faturas.',
      quando: '2026-11-26T15:00:00.000Z',
    });
    assert.equal(
      db.one<{ status: string }>("SELECT status FROM organizations WHERE id = 'org_a'")?.status,
      'SUSPENSO',
    );
  });

  test('transição de um estado para ele mesmo não entra', () => {
    const db = bancoComCliente();
    assert.throws(() =>
      inserir(db, 'organization_status_transicoes', {
        id: 'ost_igual',
        organization_id: 'org_a',
        de: 'PROSPECT',
        para: 'PROSPECT',
        ocorrido_em: DEPOIS,
        criado_em: DEPOIS,
      }),
    );
  });

  test('estado fora do catálogo não entra no histórico', () => {
    const db = bancoComCliente();
    assert.throws(() =>
      inserir(db, 'organization_status_transicoes', {
        id: 'ost_x',
        organization_id: 'org_a',
        de: 'PROSPECT',
        para: 'CANCELADO',
        ocorrido_em: DEPOIS,
        criado_em: DEPOIS,
      }),
    );
  });

  test('o histórico não tem exclusão lógica: ele é append-only', () => {
    const db = bancoComCliente();
    assert.ok(
      !colunas(db, 'organization_status_transicoes').includes('excluido_em'),
      'apagar o motivo de uma suspensão é apagar a explicação que a empresa tem direito de ler',
    );
  });
});

describe('011_clientes — contatos do cliente', () => {
  function comContato(db: Banco, id: string, tipo: string, origem?: string | null): void {
    inserir(db, 'organization_contatos', {
      id,
      organization_id: 'org_a',
      tipo,
      nome: 'Carla Financeiro',
      email: 'carla@alfa.test',
      origem_lead_contato_id: origem ?? null,
      criado_em: AGORA,
      atualizado_em: AGORA,
    });
  }

  test('dois contatos da mesma função no mesmo cliente não existem', () => {
    const db = bancoComCliente();
    comContato(db, 'oct_1', 'FINANCEIRO');
    assert.throws(() => comContato(db, 'oct_2', 'FINANCEIRO'));
  });

  test('a função liberada volta a aceitar contato depois da exclusão lógica', () => {
    const db = bancoComCliente();
    comContato(db, 'oct_1', 'FINANCEIRO');
    db.run("UPDATE organization_contatos SET excluido_em = ? WHERE id = 'oct_1'", [DEPOIS]);
    comContato(db, 'oct_2', 'FINANCEIRO');
    assert.equal(
      db.one<{ n: number }>(
        "SELECT COUNT(*) AS n FROM organization_contatos WHERE organization_id = 'org_a' AND excluido_em IS NULL",
      )?.n,
      1,
    );
  });

  test('OUTRO aceita vários, porque é onde cabe o resto', () => {
    const db = bancoComCliente();
    comContato(db, 'oct_1', 'OUTRO');
    comContato(db, 'oct_2', 'OUTRO');
    assert.equal(
      db.one<{ n: number }>(
        "SELECT COUNT(*) AS n FROM organization_contatos WHERE tipo = 'OUTRO'",
      )?.n,
      2,
    );
  });

  test('um contato do cadastro origina no máximo uma linha da ficha', () => {
    const db = bancoComCliente();
    inserir(db, 'lead_contatos', {
      id: 'ctt_1',
      organization_id: 'org_a',
      lead_id: 'led_1',
      tipo: 'FINANCEIRO',
      nome: 'Carla Financeiro',
      criado_em: AGORA,
      atualizado_em: AGORA,
    });
    comContato(db, 'oct_1', 'FINANCEIRO', 'ctt_1');
    assert.throws(
      () => comContato(db, 'oct_2', 'TECNICO', 'ctt_1'),
      /UNIQUE|constraint/i,
      'promover duas vezes não pode duplicar o contato copiado',
    );
  });
});

describe('011_clientes — isolamento', () => {
  test('as tabelas novas estão registradas em TABELAS_MULTI_TENANT', () => {
    for (const tabela of ['organization_contatos', 'organization_status_transicoes']) {
      assert.equal(
        TABELAS_MULTI_TENANT[tabela],
        'organization_id',
        `${tabela} precisa estar registrada para o teste de isolamento varrê-la`,
      );
    }
  });

  test('toda tabela nova de 011 tem organization_id e índice que começa por ele', () => {
    const db = bancoComCliente();
    for (const tabela of ['organization_contatos', 'organization_status_transicoes']) {
      assert.ok(colunas(db, tabela).includes('organization_id'), `${tabela} sem organization_id`);
      const indices = db.query<{ name: string; sql: string | null }>(
        "SELECT name, sql FROM sqlite_master WHERE type = 'index' AND tbl_name = ?",
        [tabela],
      );
      assert.ok(
        indices.some((i) => i.sql?.includes('(organization_id')),
        `${tabela} sem índice começando por organization_id`,
      );
    }
  });
});
