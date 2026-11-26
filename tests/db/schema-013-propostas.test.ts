/**
 * Migração 013_propostas — proposta, versões e itens.
 *
 * O que estes testes cobram são as garantias que o banco dá sozinho, porque
 * sobrevivem a qualquer defeito de aplicação:
 *
 *  - uma proposta não aponta para o cadastro de outra empresa, e um item não
 *    pertence a uma versão de outra proposta nem de outra empresa;
 *  - versão congelada é imutável, itens inclusive — é o que torna o total
 *    reproduzível e dispensa guardá-lo (decisão 3 da migração);
 *  - desconto é negativo e só desconto é negativo, para que
 *    `SUM(quantidade * valor_unitario_centavos)` — a consulta óbvia — já seja o
 *    total certo;
 *  - decisão sem envio, envio sem congelamento e recusa sem motivo não entram;
 *  - as listas de `CHECK` são as mesmas de `lib/dominio/proposta.ts`.
 */
import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { bancoMigrado } from '../ajuda/banco.ts';
import type { Banco } from '../../lib/db/driver.ts';
import {
  STATUS_PROPOSTA,
  CATEGORIAS_ITEM_PROPOSTA,
  RECORRENCIAS_ITEM_PROPOSTA,
  PERIODICIDADES_PAGAMENTO,
  INDICES_REAJUSTE,
  DECISOES_VERSAO_PROPOSTA,
  DIA_VENCIMENTO_MAXIMO,
  VALOR_ITEM_MAXIMO_CENTAVOS,
} from '../../lib/dominio/proposta.ts';
import { TABELAS_MULTI_TENANT } from '../../lib/db/repositorio.ts';

const AGORA = '2026-11-26T12:00:00.000Z';
const DEPOIS = '2026-11-26T13:00:00.000Z';
const SQL = readFileSync('migrations/013_propostas.sql', 'utf8');

const TABELAS_NOVAS = ['propostas', 'proposta_versoes', 'proposta_itens'] as const;

type Campos = Record<string, string | number | null | undefined>;

function inserir(db: Banco, tabela: string, campos: Campos): void {
  const nomes = Object.keys(campos).filter((n) => campos[n] !== undefined);
  db.run(
    `INSERT INTO ${tabela} (${nomes.join(', ')}) VALUES (${nomes.map(() => '?').join(', ')})`,
    nomes.map((n) => campos[n] ?? null),
  );
}

function colunas(db: Banco, tabela: string): string[] {
  return db
    .query<{ name: string }>('SELECT name FROM pragma_table_info(?)', [tabela])
    .map((l) => l.name);
}

/** Duas empresas, cada uma com um cadastro enviado, e um usuário da Flex. */
function bancoComDuasEmpresas(): Banco {
  const db = bancoMigrado();
  for (const [org, lead, cnpj] of [
    ['org_a', 'led_a', '11111111000191'],
    ['org_b', 'led_b', '22222222000180'],
  ] as const) {
    inserir(db, 'organizations', {
      id: org,
      razao_social: `Empresa ${org}`,
      cnpj,
      status: 'PROSPECT',
      status_em: AGORA,
      criado_em: AGORA,
      atualizado_em: AGORA,
    });
    inserir(db, 'leads', {
      id: lead,
      organization_id: org,
      protocolo: `FX-2026-${org.toUpperCase()}`,
      status: 'NEGOCIACAO',
      status_em: AGORA,
      enviado_em: AGORA,
      razao_social: `Empresa ${org}`,
      cnpj,
      criado_em: AGORA,
      atualizado_em: AGORA,
    });
  }
  inserir(db, 'users', {
    id: 'usr_flex',
    escopo: 'FLEX',
    nome: 'Bruno Comercial',
    email: 'bruno@flex.test',
    senha_hash: 'h',
    criado_em: AGORA,
    atualizado_em: AGORA,
  });
  return db;
}

/** Proposta em rascunho da empresa A, com a versão 1 aberta. */
function comProposta(db: Banco, extras: Campos = {}): void {
  inserir(db, 'propostas', {
    id: 'prp_1',
    organization_id: 'org_a',
    lead_id: 'led_a',
    codigo: 'PROP-2026-0001',
    titulo: 'Plataforma de leilões — plano inicial',
    status: 'RASCUNHO',
    status_em: AGORA,
    responsavel_user_id: 'usr_flex',
    criado_por_user_id: 'usr_flex',
    criado_em: AGORA,
    atualizado_em: AGORA,
    ...extras,
  });
  inserir(db, 'proposta_versoes', {
    id: 'pvr_1',
    organization_id: 'org_a',
    proposta_id: 'prp_1',
    numero: 1,
    atual: 1,
    prazo_meses: 12,
    fidelidade_meses: 12,
    pagamento_periodicidade: 'MENSAL',
    pagamento_dia_vencimento: 10,
    escopo: 'Leilão eletrônico, painel do leiloeiro e relatórios.',
    valida_ate: '2026-12-31',
    criado_em: AGORA,
    atualizado_em: AGORA,
  });
}

function comItem(db: Banco, id: string, extras: Campos = {}): void {
  inserir(db, 'proposta_itens', {
    id,
    organization_id: 'org_a',
    proposta_id: 'prp_1',
    versao_id: 'pvr_1',
    categoria: 'MENSALIDADE',
    recorrencia: 'MENSAL',
    descricao: 'Mensalidade da plataforma',
    quantidade: 1,
    valor_unitario_centavos: 250_000,
    criado_em: AGORA,
    atualizado_em: AGORA,
    ...extras,
  });
}

/** Congela a versão 1 pelo caminho de verdade: congelar, enviar, decidir. */
function congelar(db: Banco): void {
  db.run('UPDATE proposta_versoes SET congelada_em = ?, atualizado_em = ? WHERE id = ?', [
    DEPOIS,
    DEPOIS,
    'pvr_1',
  ]);
}

describe('013_propostas — a proposta e o cadastro são da mesma empresa', () => {
  test('proposta da empresa A não aponta para o cadastro da empresa B', () => {
    const db = bancoComDuasEmpresas();
    assert.throws(
      () =>
        inserir(db, 'propostas', {
          id: 'prp_x',
          organization_id: 'org_a',
          // O id do cadastro da outra empresa, como chegaria de um formulário.
          lead_id: 'led_b',
          codigo: 'PROP-2026-9999',
          titulo: 'Proposta cruzada',
          status: 'RASCUNHO',
          status_em: AGORA,
          criado_em: AGORA,
          atualizado_em: AGORA,
        }),
      /mesma organizacao/i,
    );
    db.close();
  });

  test('e nem passa a apontar depois, por UPDATE', () => {
    const db = bancoComDuasEmpresas();
    comProposta(db);
    assert.throws(
      () => db.run('UPDATE propostas SET lead_id = ? WHERE id = ?', ['led_b', 'prp_1']),
      /mesma organizacao/i,
    );
    // Nem trocando a empresa da proposta para debaixo do cadastro certo.
    assert.throws(
      () => db.run('UPDATE propostas SET organization_id = ? WHERE id = ?', ['org_b', 'prp_1']),
      /mesma organizacao/i,
    );
    db.close();
  });

  test('proposta sem cadastro de origem é aceita (renovação, expansão)', () => {
    const db = bancoComDuasEmpresas();
    inserir(db, 'propostas', {
      id: 'prp_sem_lead',
      organization_id: 'org_a',
      lead_id: null,
      codigo: 'PROP-2026-0002',
      titulo: 'Renovação',
      status: 'RASCUNHO',
      status_em: AGORA,
      criado_em: AGORA,
      atualizado_em: AGORA,
    });
    assert.equal(
      db.one<{ n: number }>('SELECT COUNT(*) AS n FROM propostas')?.n,
      1,
      'lead_id nulo é o espaço da proposta feita a cliente já promovido',
    );
    db.close();
  });

  test('o código da proposta é único em toda a Flex, não por empresa', () => {
    const db = bancoComDuasEmpresas();
    comProposta(db);
    assert.throws(
      () =>
        inserir(db, 'propostas', {
          id: 'prp_2',
          organization_id: 'org_b',
          lead_id: 'led_b',
          codigo: 'PROP-2026-0001',
          titulo: 'Mesmo número, outra empresa',
          status: 'RASCUNHO',
          status_em: AGORA,
          criado_em: AGORA,
          atualizado_em: AGORA,
        }),
      /UNIQUE|constraint/i,
    );
    db.close();
  });
});

describe('013_propostas — o filho carrega o tenant do pai', () => {
  test('a versão não muda de empresa sem mudar de proposta', () => {
    const db = bancoComDuasEmpresas();
    comProposta(db);
    assert.throws(
      () =>
        inserir(db, 'proposta_versoes', {
          id: 'pvr_x',
          // A proposta é da empresa A; declarar B aqui quebraria o isolamento.
          organization_id: 'org_b',
          proposta_id: 'prp_1',
          numero: 2,
          atual: 0,
          criado_em: AGORA,
          atualizado_em: AGORA,
        }),
      /FOREIGN KEY|constraint/i,
    );
    db.close();
  });

  test('o item não pertence a uma versão de outra proposta nem de outra empresa', () => {
    const db = bancoComDuasEmpresas();
    comProposta(db);
    // Uma segunda proposta, da empresa B, com versão própria.
    inserir(db, 'propostas', {
      id: 'prp_b',
      organization_id: 'org_b',
      lead_id: 'led_b',
      codigo: 'PROP-2026-0003',
      titulo: 'Proposta da empresa B',
      status: 'RASCUNHO',
      status_em: AGORA,
      criado_em: AGORA,
      atualizado_em: AGORA,
    });
    inserir(db, 'proposta_versoes', {
      id: 'pvr_b',
      organization_id: 'org_b',
      proposta_id: 'prp_b',
      numero: 1,
      atual: 1,
      criado_em: AGORA,
      atualizado_em: AGORA,
    });

    // Item que diz ser da empresa A e da proposta A, mas aponta para a versão
    // da empresa B: o trio não existe em `proposta_versoes`.
    assert.throws(
      () => comItem(db, 'pit_x', { versao_id: 'pvr_b' }),
      /FOREIGN KEY|constraint/i,
    );
    // E o inverso: item honesto sobre a versão, mentindo sobre a proposta.
    assert.throws(
      () =>
        comItem(db, 'pit_y', {
          versao_id: 'pvr_b',
          proposta_id: 'prp_b',
          organization_id: 'org_a',
        }),
      /FOREIGN KEY|constraint/i,
    );
    db.close();
  });

  test('o item do trio certo entra', () => {
    const db = bancoComDuasEmpresas();
    comProposta(db);
    comItem(db, 'pit_1');
    assert.equal(db.one<{ n: number }>('SELECT COUNT(*) AS n FROM proposta_itens')?.n, 1);
    db.close();
  });
});

describe('013_propostas — versão', () => {
  test('exatamente uma versão atual por proposta', () => {
    const db = bancoComDuasEmpresas();
    comProposta(db);
    assert.throws(
      () =>
        inserir(db, 'proposta_versoes', {
          id: 'pvr_2',
          organization_id: 'org_a',
          proposta_id: 'prp_1',
          numero: 2,
          atual: 1,
          criado_em: AGORA,
          atualizado_em: AGORA,
        }),
      /UNIQUE|constraint/i,
    );
    db.close();
  });

  test('o número da versão não repete na mesma proposta', () => {
    const db = bancoComDuasEmpresas();
    comProposta(db);
    db.run('UPDATE proposta_versoes SET atual = 0 WHERE id = ?', ['pvr_1']);
    assert.throws(
      () =>
        inserir(db, 'proposta_versoes', {
          id: 'pvr_2',
          organization_id: 'org_a',
          proposta_id: 'prp_1',
          numero: 1,
          atual: 1,
          criado_em: AGORA,
          atualizado_em: AGORA,
        }),
      /UNIQUE|constraint/i,
    );
    db.close();
  });

  test('rascunho não se envia e não se decide', () => {
    const db = bancoComDuasEmpresas();
    comProposta(db);
    assert.throws(
      () => db.run('UPDATE proposta_versoes SET enviada_em = ? WHERE id = ?', [DEPOIS, 'pvr_1']),
      /constraint/i,
      'enviar exige versão congelada',
    );
    assert.throws(
      () =>
        db.run('UPDATE proposta_versoes SET decisao = ?, decidida_em = ? WHERE id = ?', [
          'ACEITA',
          DEPOIS,
          'pvr_1',
        ]),
      /constraint/i,
      'decidir exige versão congelada e enviada',
    );
    db.close();
  });

  test('versão congelada mas não enviada também não se decide', () => {
    const db = bancoComDuasEmpresas();
    comProposta(db);
    congelar(db);
    assert.throws(
      () =>
        db.run('UPDATE proposta_versoes SET decisao = ?, decidida_em = ? WHERE id = ?', [
          'ACEITA',
          DEPOIS,
          'pvr_1',
        ]),
      /constraint/i,
      'ninguém aceita uma proposta que não recebeu',
    );
    db.close();
  });

  test('decisão e data andam juntas', () => {
    const db = bancoComDuasEmpresas();
    comProposta(db);
    congelar(db);
    db.run('UPDATE proposta_versoes SET enviada_em = ? WHERE id = ?', [DEPOIS, 'pvr_1']);
    assert.throws(
      () => db.run('UPDATE proposta_versoes SET decisao = ? WHERE id = ?', ['ACEITA', 'pvr_1']),
      /constraint/i,
    );
    assert.throws(
      () => db.run('UPDATE proposta_versoes SET decidida_em = ? WHERE id = ?', [DEPOIS, 'pvr_1']),
      /constraint/i,
    );
    db.close();
  });

  test('recusa sem motivo escrito não entra', () => {
    const db = bancoComDuasEmpresas();
    comProposta(db);
    congelar(db);
    db.run('UPDATE proposta_versoes SET enviada_em = ? WHERE id = ?', [DEPOIS, 'pvr_1']);
    assert.throws(
      () =>
        db.run('UPDATE proposta_versoes SET decisao = ?, decidida_em = ? WHERE id = ?', [
          'RECUSADA',
          DEPOIS,
          'pvr_1',
        ]),
      /constraint/i,
    );
    // Espaço em branco também não é motivo.
    assert.throws(
      () =>
        db.run(
          'UPDATE proposta_versoes SET decisao = ?, decidida_em = ?, decisao_motivo = ? WHERE id = ?',
          ['RECUSADA', DEPOIS, '   ', 'pvr_1'],
        ),
      /constraint/i,
    );
    db.run(
      'UPDATE proposta_versoes SET decisao = ?, decidida_em = ?, decisao_motivo = ? WHERE id = ?',
      ['RECUSADA', DEPOIS, 'Preço acima do orçamento aprovado.', 'pvr_1'],
    );
    assert.equal(
      db.one<{ decisao: string }>('SELECT decisao FROM proposta_versoes WHERE id = ?', ['pvr_1'])
        ?.decisao,
      'RECUSADA',
    );
    db.close();
  });

  test('aceite e expiração não exigem motivo', () => {
    for (const decisao of ['ACEITA', 'EXPIRADA']) {
      const db = bancoComDuasEmpresas();
      comProposta(db);
      congelar(db);
      db.run('UPDATE proposta_versoes SET enviada_em = ? WHERE id = ?', [DEPOIS, 'pvr_1']);
      db.run('UPDATE proposta_versoes SET decisao = ?, decidida_em = ? WHERE id = ?', [
        decisao,
        DEPOIS,
        'pvr_1',
      ]);
      assert.equal(
        db.one<{ decisao: string }>('SELECT decisao FROM proposta_versoes WHERE id = ?', ['pvr_1'])
          ?.decisao,
        decisao,
      );
      db.close();
    }
  });

  test('índice de reajuste e periodicidade são um pacote', () => {
    const db = bancoComDuasEmpresas();
    comProposta(db);
    assert.throws(
      () => db.run("UPDATE proposta_versoes SET reajuste_indice = 'IPCA' WHERE id = 'pvr_1'"),
      /constraint/i,
      'índice sem periodicidade é cláusula pela metade',
    );
    assert.throws(
      () =>
        db.run('UPDATE proposta_versoes SET reajuste_periodicidade_meses = 12 WHERE id = ?', [
          'pvr_1',
        ]),
      /constraint/i,
      'periodicidade sem índice é número sem significado',
    );
    assert.throws(
      () =>
        db.run(
          "UPDATE proposta_versoes SET reajuste_indice = 'OUTRO', reajuste_periodicidade_meses = 12 WHERE id = 'pvr_1'",
        ),
      /constraint/i,
      'OUTRO exige dizer qual',
    );
    db.run(
      "UPDATE proposta_versoes SET reajuste_indice = 'OUTRO', reajuste_periodicidade_meses = 12, reajuste_observacao = 'Média de IPCA e IGPM' WHERE id = 'pvr_1'",
    );
    db.close();
  });

  test('dia de vencimento vai de 1 a 28, porque fevereiro existe', () => {
    const db = bancoComDuasEmpresas();
    comProposta(db);
    for (const dia of [0, 29, 31, -1]) {
      assert.throws(
        () =>
          db.run('UPDATE proposta_versoes SET pagamento_dia_vencimento = ? WHERE id = ?', [
            dia,
            'pvr_1',
          ]),
        /constraint/i,
        `dia ${dia} não devia entrar`,
      );
    }
    db.run('UPDATE proposta_versoes SET pagamento_dia_vencimento = ? WHERE id = ?', [
      DIA_VENCIMENTO_MAXIMO,
      'pvr_1',
    ]);
    db.close();
  });

  test('validade é data civil AAAA-MM-DD, ou nada', () => {
    const db = bancoComDuasEmpresas();
    comProposta(db);
    for (const valor of ['31/12/2026', '2026-12-31T00:00:00Z', '2026-12', 'amanhã']) {
      assert.throws(
        () => db.run('UPDATE proposta_versoes SET valida_ate = ? WHERE id = ?', [valor, 'pvr_1']),
        /constraint/i,
        `"${valor}" não é data civil`,
      );
    }
    db.close();
  });

  test('prazo zero e fidelidade negativa não entram; fidelidade zero entra', () => {
    const db = bancoComDuasEmpresas();
    comProposta(db);
    assert.throws(
      () => db.run('UPDATE proposta_versoes SET prazo_meses = 0 WHERE id = ?', ['pvr_1']),
      /constraint/i,
    );
    assert.throws(
      () => db.run('UPDATE proposta_versoes SET fidelidade_meses = -1 WHERE id = ?', ['pvr_1']),
      /constraint/i,
    );
    db.run('UPDATE proposta_versoes SET fidelidade_meses = 0 WHERE id = ?', ['pvr_1']);
    db.close();
  });
});

describe('013_propostas — versão congelada é imutável', () => {
  test('condição de versão congelada não se reescreve', () => {
    const db = bancoComDuasEmpresas();
    comProposta(db);
    congelar(db);
    for (const [coluna, valor] of [
      ['escopo', 'Escopo reescrito depois de apresentado'],
      ['prazo_meses', 24],
      ['pagamento_dia_vencimento', 5],
      ['valida_ate', '2027-01-31'],
      ['numero', 2],
      ['pagamento_periodicidade', 'ANUAL'],
    ] as const) {
      assert.throws(
        () =>
          db.run(`UPDATE proposta_versoes SET ${coluna} = ? WHERE id = ?`, [valor, 'pvr_1']),
        /imutavel/i,
        `${coluna} não devia mudar depois do congelamento`,
      );
    }
    // Apagar uma condição preenchida também não passa: é o caso que `<>`
    // deixaria escapar e `IS NOT` pega.
    assert.throws(
      () => db.run('UPDATE proposta_versoes SET escopo = NULL WHERE id = ?', ['pvr_1']),
      /imutavel/i,
    );
    db.close();
  });

  test('descongelar não existe', () => {
    const db = bancoComDuasEmpresas();
    comProposta(db);
    congelar(db);
    assert.throws(
      () => db.run('UPDATE proposta_versoes SET congelada_em = NULL WHERE id = ?', ['pvr_1']),
      /imutavel/i,
    );
    assert.throws(
      () => db.run('UPDATE proposta_versoes SET congelada_em = ? WHERE id = ?', [AGORA, 'pvr_1']),
      /imutavel/i,
    );
    db.close();
  });

  test('o ciclo continua andando: enviar, decidir, deixar de ser a atual', () => {
    const db = bancoComDuasEmpresas();
    comProposta(db);
    congelar(db);
    db.run('UPDATE proposta_versoes SET enviada_em = ?, enviada_por_user_id = ? WHERE id = ?', [
      DEPOIS,
      'usr_flex',
      'pvr_1',
    ]);
    db.run(
      'UPDATE proposta_versoes SET decisao = ?, decidida_em = ?, nota_interna = ? WHERE id = ?',
      ['ACEITA', DEPOIS, 'Aceite por e-mail do diretor.', 'pvr_1'],
    );
    db.run('UPDATE proposta_versoes SET atual = 0 WHERE id = ?', ['pvr_1']);
    const v = db.one<{ decisao: string; atual: number }>(
      'SELECT decisao, atual FROM proposta_versoes WHERE id = ?',
      ['pvr_1'],
    );
    assert.equal(v?.decisao, 'ACEITA');
    assert.equal(v?.atual, 0);
    db.close();
  });

  test('decisão tomada é definitiva, e envio feito não se reescreve', () => {
    const db = bancoComDuasEmpresas();
    comProposta(db);
    congelar(db);
    db.run('UPDATE proposta_versoes SET enviada_em = ? WHERE id = ?', [DEPOIS, 'pvr_1']);
    assert.throws(
      () => db.run('UPDATE proposta_versoes SET enviada_em = ? WHERE id = ?', [AGORA, 'pvr_1']),
      /imutavel/i,
    );
    db.run('UPDATE proposta_versoes SET decisao = ?, decidida_em = ? WHERE id = ?', [
      'ACEITA',
      DEPOIS,
      'pvr_1',
    ]);
    assert.throws(
      () =>
        db.run(
          'UPDATE proposta_versoes SET decisao = ?, decisao_motivo = ? WHERE id = ?',
          ['RECUSADA', 'Mudei de ideia', 'pvr_1'],
        ),
      /imutavel/i,
    );
    // Nota interna continua livre: ela não é o que a empresa respondeu.
    db.run('UPDATE proposta_versoes SET nota_interna = ? WHERE id = ?', ['Confirmado', 'pvr_1']);
    db.close();
  });

  test('item de versão congelada: nem entra, nem muda, nem sai', () => {
    const db = bancoComDuasEmpresas();
    comProposta(db);
    comItem(db, 'pit_1');
    congelar(db);
    assert.throws(() => comItem(db, 'pit_2'), /congelada/i);
    assert.throws(
      () =>
        db.run('UPDATE proposta_itens SET valor_unitario_centavos = ? WHERE id = ?', [
          1,
          'pit_1',
        ]),
      /imutavel/i,
    );
    assert.throws(
      () => db.run('DELETE FROM proposta_itens WHERE id = ?', ['pit_1']),
      /nao se apaga/i,
    );
    db.close();
  });

  test('item não migra de uma versão aberta para uma congelada', () => {
    const db = bancoComDuasEmpresas();
    comProposta(db);
    congelar(db);
    // Versão 2, aberta, com um item.
    db.run('UPDATE proposta_versoes SET atual = 0 WHERE id = ?', ['pvr_1']);
    inserir(db, 'proposta_versoes', {
      id: 'pvr_2',
      organization_id: 'org_a',
      proposta_id: 'prp_1',
      numero: 2,
      atual: 1,
      criado_em: DEPOIS,
      atualizado_em: DEPOIS,
    });
    comItem(db, 'pit_2', { versao_id: 'pvr_2' });
    assert.throws(
      () => db.run('UPDATE proposta_itens SET versao_id = ? WHERE id = ?', ['pvr_1', 'pit_2']),
      /imutavel/i,
      'mover item para dentro de versão congelada altera o total dela',
    );
    db.close();
  });

  // ---------------------------------------------------------------------
  // Os três atalhos que a lição de 012 manda procurar. Os três estavam
  // abertos quando a migração foi escrita, e foram medidos antes do commit:
  // `INSERT OR REPLACE` reescrevia e descongelava a versão, e `DELETE` direto
  // a apagava — nos três casos levando os itens embora por cascade, sem
  // passar pelo gatilho de item congelado.
  // ---------------------------------------------------------------------

  test('INSERT OR REPLACE não reescreve a versão congelada', () => {
    const db = bancoComDuasEmpresas();
    comProposta(db);
    comItem(db, 'pit_1');
    congelar(db);
    assert.throws(
      () =>
        db.run(
          `INSERT OR REPLACE INTO proposta_versoes
             (id, organization_id, proposta_id, numero, atual, escopo, congelada_em, criado_em, atualizado_em)
           VALUES (?,?,?,?,?,?,?,?,?)`,
          ['pvr_1', 'org_a', 'prp_1', 1, 1, 'Escopo trocado por baixo', DEPOIS, AGORA, AGORA],
        ),
      /nao se substitui/i,
    );
    // O que mais importa: o item continua lá. O REPLACE o levava por cascade,
    // sem passar pelo gatilho de item congelado.
    assert.equal(db.one<{ n: number }>('SELECT COUNT(*) AS n FROM proposta_itens')?.n, 1);
    assert.equal(
      db.one<{ escopo: string }>('SELECT escopo FROM proposta_versoes WHERE id = ?', ['pvr_1'])
        ?.escopo,
      'Leilão eletrônico, painel do leiloeiro e relatórios.',
    );
    db.close();
  });

  test('INSERT OR REPLACE também não descongela', () => {
    const db = bancoComDuasEmpresas();
    comProposta(db);
    congelar(db);
    assert.throws(
      () =>
        db.run(
          `INSERT OR REPLACE INTO proposta_versoes
             (id, organization_id, proposta_id, numero, atual, criado_em, atualizado_em)
           VALUES (?,?,?,?,?,?,?)`,
          ['pvr_1', 'org_a', 'prp_1', 1, 1, AGORA, AGORA],
        ),
      /nao se substitui/i,
    );
    assert.ok(
      db.one<{ congelada_em: string | null }>(
        'SELECT congelada_em FROM proposta_versoes WHERE id = ?',
        ['pvr_1'],
      )?.congelada_em,
    );
    db.close();
  });

  test('versão nasce aberta: não se insere versão já congelada', () => {
    const db = bancoComDuasEmpresas();
    comProposta(db);
    db.run('UPDATE proposta_versoes SET atual = 0 WHERE id = ?', ['pvr_1']);
    assert.throws(
      () =>
        inserir(db, 'proposta_versoes', {
          id: 'pvr_2',
          organization_id: 'org_a',
          proposta_id: 'prp_1',
          numero: 2,
          atual: 1,
          congelada_em: AGORA,
          criado_em: AGORA,
          atualizado_em: AGORA,
        }),
      /nasce aberta/i,
    );
    db.close();
  });

  test('DELETE direto não apaga a versão congelada', () => {
    const db = bancoComDuasEmpresas();
    comProposta(db);
    comItem(db, 'pit_1');
    congelar(db);
    assert.throws(
      () => db.run('DELETE FROM proposta_versoes WHERE id = ?', ['pvr_1']),
      /nao se apaga/i,
    );
    assert.equal(db.one<{ n: number }>('SELECT COUNT(*) AS n FROM proposta_itens')?.n, 1);
    db.close();
  });

  test('versão aberta se apaga: rascunho descartado não é registro de nada', () => {
    const db = bancoComDuasEmpresas();
    comProposta(db);
    comItem(db, 'pit_1');
    db.run('DELETE FROM proposta_itens WHERE id = ?', ['pit_1']);
    db.run('DELETE FROM proposta_versoes WHERE id = ?', ['pvr_1']);
    assert.equal(db.one<{ n: number }>('SELECT COUNT(*) AS n FROM proposta_versoes')?.n, 0);
    db.close();
  });

  test('INSERT OR REPLACE não substitui a proposta, que levaria versões e itens', () => {
    const db = bancoComDuasEmpresas();
    comProposta(db);
    comItem(db, 'pit_1');
    congelar(db);
    assert.throws(
      () =>
        db.run(
          `INSERT OR REPLACE INTO propostas
             (id, organization_id, lead_id, codigo, titulo, status, status_em, criado_em, atualizado_em)
           VALUES (?,?,?,?,?,?,?,?,?)`,
          ['prp_1', 'org_a', 'led_a', 'PROP-2026-0001', 'Zerada', 'RASCUNHO', AGORA, AGORA, AGORA],
        ),
      /nao se substitui/i,
    );
    assert.equal(db.one<{ n: number }>('SELECT COUNT(*) AS n FROM proposta_versoes')?.n, 1);
    assert.equal(db.one<{ n: number }>('SELECT COUNT(*) AS n FROM proposta_itens')?.n, 1);
    db.close();
  });

  // Ação de chave estrangeira **dispara** gatilho da tabela filha neste
  // SQLite, com `recursive_triggers` desligado — medido, porque o comentário
  // da migração afirmava o contrário na primeira escrita. O que o cascade faz
  // é apagar o pai primeiro, e é daí que sai a distinção entre a mutação
  // cirúrgica (barrada) e o cascade deliberado (permitido). Estes dois testes
  // existem para que ninguém tenha de medir isso de novo.

  test('apagar a proposta inteira continua funcionando, com versão congelada e itens', () => {
    const db = bancoComDuasEmpresas();
    comProposta(db);
    comItem(db, 'pit_1');
    congelar(db);
    db.run('DELETE FROM propostas WHERE id = ?', ['prp_1']);
    assert.equal(db.one<{ n: number }>('SELECT COUNT(*) AS n FROM proposta_versoes')?.n, 0);
    assert.equal(db.one<{ n: number }>('SELECT COUNT(*) AS n FROM proposta_itens')?.n, 0);
    db.close();
  });

  test('apagar a empresa leva tudo: o cascade de três níveis não trava', () => {
    const db = bancoComDuasEmpresas();
    comProposta(db);
    comItem(db, 'pit_1');
    congelar(db);
    db.run('DELETE FROM organizations WHERE id = ?', ['org_a']);
    assert.equal(db.one<{ n: number }>('SELECT COUNT(*) AS n FROM propostas')?.n, 0);
    assert.equal(db.one<{ n: number }>('SELECT COUNT(*) AS n FROM proposta_versoes')?.n, 0);
    assert.equal(db.one<{ n: number }>('SELECT COUNT(*) AS n FROM proposta_itens')?.n, 0);
    db.close();
  });
});

describe('013_propostas — item e dinheiro', () => {
  test('desconto é negativo, e só desconto é negativo', () => {
    const db = bancoComDuasEmpresas();
    comProposta(db);
    assert.throws(
      () =>
        comItem(db, 'pit_x', {
          categoria: 'DESCONTO',
          descricao: 'Desconto comercial',
          valor_unitario_centavos: 50_000,
        }),
      /constraint/i,
      'desconto positivo somaria no total',
    );
    assert.throws(
      () => comItem(db, 'pit_y', { valor_unitario_centavos: -50_000 }),
      /constraint/i,
      'mensalidade negativa seria reembolso silencioso',
    );
    comItem(db, 'pit_ok', {
      categoria: 'DESCONTO',
      recorrencia: 'MENSAL',
      descricao: 'Desconto de fidelidade',
      valor_unitario_centavos: -50_000,
    });
    db.close();
  });

  test('item de valor zero não entra, nem quantidade zero', () => {
    const db = bancoComDuasEmpresas();
    comProposta(db);
    assert.throws(
      () => comItem(db, 'pit_zero', { valor_unitario_centavos: 0 }),
      /constraint/i,
    );
    assert.throws(() => comItem(db, 'pit_q', { quantidade: 0 }), /constraint/i);
    assert.throws(() => comItem(db, 'pit_q2', { quantidade: -1 }), /constraint/i);
    db.close();
  });

  test('descrição vazia não entra', () => {
    const db = bancoComDuasEmpresas();
    comProposta(db);
    assert.throws(() => comItem(db, 'pit_d', { descricao: '   ' }), /constraint/i);
    db.close();
  });

  test('o teto de sanidade é o mesmo do módulo de domínio', () => {
    const db = bancoComDuasEmpresas();
    comProposta(db);
    assert.ok(
      SQL.includes(String(VALOR_ITEM_MAXIMO_CENTAVOS)),
      'o CHECK da migração e VALOR_ITEM_MAXIMO_CENTAVOS precisam ser o mesmo número',
    );
    assert.throws(
      () => comItem(db, 'pit_max', { valor_unitario_centavos: VALOR_ITEM_MAXIMO_CENTAVOS + 1 }),
      /constraint/i,
    );
    comItem(db, 'pit_no_teto', { valor_unitario_centavos: VALOR_ITEM_MAXIMO_CENTAVOS });
    db.close();
  });

  test('a soma óbvia já é o total certo, com desconto incluído', () => {
    const db = bancoComDuasEmpresas();
    comProposta(db);
    comItem(db, 'pit_impl', {
      categoria: 'IMPLANTACAO',
      recorrencia: 'UNICA',
      descricao: 'Implantação e treinamento',
      valor_unitario_centavos: 1_200_000,
    });
    comItem(db, 'pit_mens', { valor_unitario_centavos: 250_000 });
    comItem(db, 'pit_mod', {
      categoria: 'MODULO',
      recorrencia: 'MENSAL',
      descricao: 'Módulo de laudos',
      quantidade: 3,
      valor_unitario_centavos: 30_000,
    });
    comItem(db, 'pit_desc', {
      categoria: 'DESCONTO',
      recorrencia: 'MENSAL',
      descricao: 'Desconto de fidelidade de 12 meses',
      valor_unitario_centavos: -40_000,
    });

    const totais = db
      .query<{ recorrencia: string; total: number }>(
        `SELECT recorrencia, SUM(quantidade * valor_unitario_centavos) AS total
         FROM proposta_itens WHERE versao_id = ? GROUP BY recorrencia ORDER BY recorrencia`,
        ['pvr_1'],
      )
      // O driver devolve linha sem protótipo; o que importa aqui é o número.
      .map((l) => ({ recorrencia: l.recorrencia, total: l.total }));
    assert.deepEqual(totais, [
      // 250.000 + 3 × 30.000 − 40.000 = 300.000 centavos = R$ 3.000,00
      { recorrencia: 'MENSAL', total: 300_000 },
      { recorrencia: 'UNICA', total: 1_200_000 },
    ]);
    // E o total é inteiro: nenhum centavo se perde em ponto flutuante.
    assert.ok(Number.isInteger(totais[0]!.total) && Number.isInteger(totais[1]!.total));
    db.close();
  });

  test('nenhuma coluna de dinheiro é REAL, e toda uma é de centavos', () => {
    const db = bancoComDuasEmpresas();
    for (const tabela of TABELAS_NOVAS) {
      const tipos = db.query<{ name: string; type: string }>(
        'SELECT name, type FROM pragma_table_info(?)',
        [tabela],
      );
      for (const c of tipos) {
        assert.notEqual(c.type.toUpperCase(), 'REAL', `${tabela}.${c.name} é REAL`);
        if (/valor|preco|total|desconto/i.test(c.name)) {
          assert.match(
            c.name,
            /_centavos$/,
            `${tabela}.${c.name} guarda dinheiro e precisa dizer a unidade no nome`,
          );
          assert.equal(c.type.toUpperCase(), 'INTEGER');
        }
      }
    }
    db.close();
  });
});

describe('013_propostas — as listas do banco são as do domínio', () => {
  test('status da proposta', () => {
    for (const s of STATUS_PROPOSTA) assert.ok(SQL.includes(`'${s}'`), `${s} fora da migração`);
    const lista = /CHECK \(status IN \(([^)]*)\)\)/.exec(SQL);
    assert.ok(lista, 'CHECK de status não encontrado');
    const noBanco = [...lista[1]!.matchAll(/'([A-Z_]+)'/g)].map((m) => m[1]);
    assert.deepEqual(noBanco, [...STATUS_PROPOSTA]);
  });

  test('categoria, recorrência, periodicidade, índice e decisão', () => {
    for (const lista of [
      CATEGORIAS_ITEM_PROPOSTA,
      RECORRENCIAS_ITEM_PROPOSTA,
      PERIODICIDADES_PAGAMENTO,
      INDICES_REAJUSTE,
      DECISOES_VERSAO_PROPOSTA,
    ]) {
      for (const valor of lista) {
        assert.ok(SQL.includes(`'${valor}'`), `${valor} fora da migração`);
      }
    }
    // E o banco não aceita valor fora das listas.
    const db = bancoComDuasEmpresas();
    comProposta(db);
    assert.throws(
      () => db.run("UPDATE propostas SET status = 'NEGOCIANDO' WHERE id = 'prp_1'"),
      /constraint/i,
    );
    assert.throws(
      () => comItem(db, 'pit_c', { categoria: 'TREINAMENTO' }),
      /constraint/i,
    );
    assert.throws(
      () => comItem(db, 'pit_r', { recorrencia: 'ANUAL' }),
      /constraint/i,
    );
    assert.throws(
      () => db.run("UPDATE proposta_versoes SET pagamento_periodicidade = 'BIENAL' WHERE id = 'pvr_1'"),
      /constraint/i,
    );
    db.close();
  });
});

describe('013_propostas — isolamento', () => {
  test('as três tabelas novas estão registradas em TABELAS_MULTI_TENANT', () => {
    for (const tabela of TABELAS_NOVAS) {
      assert.equal(
        TABELAS_MULTI_TENANT[tabela],
        'organization_id',
        `${tabela} precisa estar registrada para o teste de isolamento varrê-la`,
      );
    }
  });

  test('toda tabela nova de 013 tem organization_id e índice que começa por ele', () => {
    const db = bancoComDuasEmpresas();
    for (const tabela of TABELAS_NOVAS) {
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
    db.close();
  });
});
