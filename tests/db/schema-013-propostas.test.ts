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
  QUANTIDADE_ITEM_MAXIMA,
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
    // Quem barra aqui é `trg_propostas_organizacao_imutavel`, e não o gatilho
    // do cadastro: o `WHEN` daquele começa em `NEW.lead_id IS NOT NULL`, e por
    // isso a proposta de renovação, que nasce sem cadastro, atravessava a
    // fronteira. O teste cobra o guarda que de fato age.
    assert.throws(
      () => db.run('UPDATE propostas SET organization_id = ? WHERE id = ?', ['org_b', 'prp_1']),
      /nao muda de empresa/i,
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
      /codigo nao se repete/i,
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
      /FOREIGN KEY constraint/i,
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
      /FOREIGN KEY constraint/i,
    );
    // E o inverso: item honesto sobre a versão, mentindo sobre a proposta.
    assert.throws(
      () =>
        comItem(db, 'pit_y', {
          versao_id: 'pvr_b',
          proposta_id: 'prp_b',
          organization_id: 'org_a',
        }),
      /FOREIGN KEY constraint/i,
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
      /nao se substitui/i,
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
      /nao se substitui/i,
    );
    db.close();
  });

  test('rascunho não se envia e não se decide', () => {
    const db = bancoComDuasEmpresas();
    comProposta(db);
    assert.throws(
      () => db.run('UPDATE proposta_versoes SET enviada_em = ? WHERE id = ?', [DEPOIS, 'pvr_1']),
      /CHECK constraint/i,
      'enviar exige versão congelada',
    );
    assert.throws(
      () =>
        db.run('UPDATE proposta_versoes SET decisao = ?, decidida_em = ? WHERE id = ?', [
          'ACEITA',
          DEPOIS,
          'pvr_1',
        ]),
      /CHECK constraint/i,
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
      /CHECK constraint/i,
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
      /CHECK constraint/i,
    );
    assert.throws(
      () => db.run('UPDATE proposta_versoes SET decidida_em = ? WHERE id = ?', [DEPOIS, 'pvr_1']),
      /CHECK constraint/i,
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
      /CHECK constraint/i,
    );
    // Espaço em branco também não é motivo.
    assert.throws(
      () =>
        db.run(
          'UPDATE proposta_versoes SET decisao = ?, decidida_em = ?, decisao_motivo = ? WHERE id = ?',
          ['RECUSADA', DEPOIS, '   ', 'pvr_1'],
        ),
      /CHECK constraint/i,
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
      /CHECK constraint/i,
      'índice sem periodicidade é cláusula pela metade',
    );
    assert.throws(
      () =>
        db.run('UPDATE proposta_versoes SET reajuste_periodicidade_meses = 12 WHERE id = ?', [
          'pvr_1',
        ]),
      /CHECK constraint/i,
      'periodicidade sem índice é número sem significado',
    );
    assert.throws(
      () =>
        db.run(
          "UPDATE proposta_versoes SET reajuste_indice = 'OUTRO', reajuste_periodicidade_meses = 12 WHERE id = 'pvr_1'",
        ),
      /CHECK constraint/i,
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
        /CHECK constraint/i,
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
        /CHECK constraint/i,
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
      /CHECK constraint/i,
    );
    assert.throws(
      () => db.run('UPDATE proposta_versoes SET fidelidade_meses = -1 WHERE id = ?', ['pvr_1']),
      /CHECK constraint/i,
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
             (id, organization_id, proposta_id, numero, atual, escopo, criado_em, atualizado_em)
           VALUES (?,?,?,?,?,?,?,?)`,
          ['pvr_1', 'org_a', 'prp_1', 1, 1, 'Escopo trocado por baixo', AGORA, AGORA],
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
      /CHECK constraint/i,
      'desconto positivo somaria no total',
    );
    assert.throws(
      () => comItem(db, 'pit_y', { valor_unitario_centavos: -50_000 }),
      /CHECK constraint/i,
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
      /CHECK constraint/i,
    );
    assert.throws(() => comItem(db, 'pit_q', { quantidade: 0 }), /CHECK constraint/i);
    assert.throws(() => comItem(db, 'pit_q2', { quantidade: -1 }), /CHECK constraint/i);
    db.close();
  });

  test('descrição vazia não entra', () => {
    const db = bancoComDuasEmpresas();
    comProposta(db);
    assert.throws(() => comItem(db, 'pit_d', { descricao: '   ' }), /CHECK constraint/i);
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
      /CHECK constraint/i,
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
      // `status_em` anda para frente de propósito: sem isso o gatilho de
      // estado barra antes, e o teste nunca chega ao CHECK que diz testar.
      () =>
        db.run("UPDATE propostas SET status = 'NEGOCIANDO', status_em = ? WHERE id = 'prp_1'", [
          DEPOIS,
        ]),
      /CHECK constraint/i,
    );
    assert.throws(
      () => comItem(db, 'pit_c', { categoria: 'TREINAMENTO' }),
      /CHECK constraint/i,
    );
    assert.throws(
      () => comItem(db, 'pit_r', { recorrencia: 'ANUAL' }),
      /CHECK constraint/i,
    );
    assert.throws(
      () => db.run("UPDATE proposta_versoes SET pagamento_periodicidade = 'BIENAL' WHERE id = 'pvr_1'"),
      /CHECK constraint/i,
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

// ===========================================================================
// Os caminhos que a revisão independente apontou como abertos ou sem teste.
//
// A lição que gerou este bloco: gatilho de UPDATE não basta, e gatilho de
// não-substituição que olha só a chave primária também não. A resolução
// `REPLACE` do SQLite apaga a linha conflitante em **qualquer** chave única,
// sem disparar gatilho de DELETE, e executa as ações de chave estrangeira —
// então ela leva os itens da versão aceita por cascade, sem passar por gatilho
// de item nenhum. `REPLACE` é estritamente pior que `DELETE`.
// ===========================================================================

/** Versão 1 congelada, enviada e ACEITA, com item; e a versão 2 aberta. */
function comVersaoAceitaEOutraAberta(db: Banco): void {
  comProposta(db);
  comItem(db, 'pit_1');
  congelar(db);
  db.run('UPDATE proposta_versoes SET enviada_em = ? WHERE id = ?', [DEPOIS, 'pvr_1']);
  db.run('UPDATE proposta_versoes SET decisao = ?, decidida_em = ? WHERE id = ?', [
    'ACEITA',
    DEPOIS,
    'pvr_1',
  ]);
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
}

function totalDaVersao(db: Banco, versao: string): number {
  return (
    db.one<{ t: number }>(
      'SELECT COALESCE(SUM(quantidade * valor_unitario_centavos), 0) AS t' +
        ' FROM proposta_itens WHERE versao_id = ?',
      [versao],
    )?.t ?? 0
  );
}

const INSERIR_VERSAO_REPLACE =
  'INSERT OR REPLACE INTO proposta_versoes' +
  ' (id, organization_id, proposta_id, numero, atual, criado_em, atualizado_em)' +
  ' VALUES (?,?,?,?,?,?,?)';

describe('013_propostas — REPLACE em qualquer chave única', () => {
  test('INSERT OR REPLACE com id novo e número repetido não apaga a versão aceita', () => {
    const db = bancoComDuasEmpresas();
    comVersaoAceitaEOutraAberta(db);
    assert.throws(
      () =>
        db.run(INSERIR_VERSAO_REPLACE, [
          'pvr_outro',
          'org_a',
          'prp_1',
          1,
          0,
          AGORA,
          AGORA,
        ]),
      /nao se substitui/i,
    );
    assert.equal(totalDaVersao(db, 'pvr_1'), 250_000, 'o item da versão aceita continua lá');
    assert.equal(
      db.one<{ decisao: string }>('SELECT decisao FROM proposta_versoes WHERE id = ?', ['pvr_1'])
        ?.decisao,
      'ACEITA',
    );
    db.close();
  });

  test('INSERT OR REPLACE colidindo no índice parcial de "versão atual" também não', () => {
    const db = bancoComDuasEmpresas();
    comVersaoAceitaEOutraAberta(db);
    assert.throws(
      () =>
        db.run(INSERIR_VERSAO_REPLACE, ['pvr_outro', 'org_a', 'prp_1', 3, 1, AGORA, AGORA]),
      /nao se substitui/i,
    );
    assert.equal(db.one<{ n: number }>('SELECT COUNT(*) AS n FROM proposta_versoes')?.n, 2);
    db.close();
  });

  test('UPDATE OR REPLACE não destrói a versão aceita pela colisão de número', () => {
    const db = bancoComDuasEmpresas();
    comVersaoAceitaEOutraAberta(db);
    assert.throws(
      () => db.run('UPDATE OR REPLACE proposta_versoes SET numero = 1 WHERE id = ?', ['pvr_2']),
      /nao se substitui/i,
    );
    assert.throws(
      () =>
        db.run('UPDATE OR REPLACE proposta_versoes SET id = ? WHERE id = ?', ['pvr_1', 'pvr_2']),
      /nao se substitui/i,
    );
    assert.equal(totalDaVersao(db, 'pvr_1'), 250_000);
    db.close();
  });

  test('UPDATE OR REPLACE não destrói a proposta pela colisão de código', () => {
    const db = bancoComDuasEmpresas();
    comVersaoAceitaEOutraAberta(db);
    inserir(db, 'propostas', {
      id: 'prp_2',
      organization_id: 'org_a',
      lead_id: 'led_a',
      codigo: 'PROP-2026-0002',
      titulo: 'Outra',
      status: 'RASCUNHO',
      status_em: AGORA,
      criado_em: AGORA,
      atualizado_em: AGORA,
    });
    assert.throws(
      () =>
        db.run('UPDATE OR REPLACE propostas SET codigo = ? WHERE id = ?', [
          'PROP-2026-0001',
          'prp_2',
        ]),
      /nao se substitui/i,
    );
    assert.equal(db.one<{ n: number }>('SELECT COUNT(*) AS n FROM proposta_versoes')?.n, 2);
    assert.equal(totalDaVersao(db, 'pvr_1'), 250_000);
    db.close();
  });

  test('REPLACE não tira o item da versão aceita levando-o para a versão aberta', () => {
    const db = bancoComDuasEmpresas();
    comVersaoAceitaEOutraAberta(db);
    // Este é o furo de dinheiro puro: o destino é versão aberta, então o
    // gatilho de "não recebe item" não vê nada, e o DELETE implícito do
    // REPLACE levaria a linha de dentro da versão aceita sem passar pelo
    // gatilho de DELETE.
    assert.throws(
      () =>
        db.run(
          'INSERT OR REPLACE INTO proposta_itens' +
            ' (id, organization_id, proposta_id, versao_id, categoria, recorrencia,' +
            '  descricao, quantidade, valor_unitario_centavos, criado_em, atualizado_em)' +
            ' VALUES (?,?,?,?,?,?,?,?,?,?,?)',
          [
            'pit_1',
            'org_a',
            'prp_1',
            'pvr_2',
            'MENSALIDADE',
            'MENSAL',
            'Mudado',
            1,
            1,
            AGORA,
            AGORA,
          ],
        ),
      /nao se substitui/i,
    );
    assert.equal(totalDaVersao(db, 'pvr_1'), 250_000, 'o total da versão aceita não mudou');
    assert.equal(totalDaVersao(db, 'pvr_2'), 0);
    db.close();
  });

  test('UPDATE OR REPLACE de item também não', () => {
    const db = bancoComDuasEmpresas();
    comVersaoAceitaEOutraAberta(db);
    comItem(db, 'pit_novo', { versao_id: 'pvr_2', valor_unitario_centavos: 1 });
    assert.throws(
      () =>
        db.run('UPDATE OR REPLACE proposta_itens SET id = ? WHERE id = ?', ['pit_1', 'pit_novo']),
      /nao se substitui/i,
    );
    assert.equal(totalDaVersao(db, 'pvr_1'), 250_000);
    db.close();
  });
});

describe('013_propostas — o estado da proposta fica amarrado à versão', () => {
  test('proposta nasce RASCUNHO', () => {
    const db = bancoComDuasEmpresas();
    assert.throws(
      () =>
        inserir(db, 'propostas', {
          id: 'prp_pronta',
          organization_id: 'org_a',
          lead_id: 'led_a',
          codigo: 'PROP-2026-0009',
          titulo: 'Nasce aceita',
          status: 'ACEITA',
          status_em: AGORA,
          criado_em: AGORA,
          atualizado_em: AGORA,
        }),
      /nasce RASCUNHO/i,
    );
    db.close();
  });

  test('nenhum estado se marca sem a versão que o justifica', () => {
    const db = bancoComDuasEmpresas();
    comProposta(db);
    for (const destino of ['ENVIADA', 'ACEITA', 'RECUSADA', 'EXPIRADA']) {
      assert.throws(
        () =>
          db.run('UPDATE propostas SET status = ?, status_em = ? WHERE id = ?', [
            destino,
            DEPOIS,
            'prp_1',
          ]),
        /exige a versao/i,
        `${destino} não devia passar com a versão em rascunho`,
      );
    }
    db.close();
  });

  test('o caminho de verdade passa: enviar, aceitar, e voltar a rascunho na rodada nova', () => {
    const db = bancoComDuasEmpresas();
    comProposta(db);
    congelar(db);
    db.run('UPDATE proposta_versoes SET enviada_em = ? WHERE id = ?', [DEPOIS, 'pvr_1']);
    db.run('UPDATE propostas SET status = ?, status_em = ? WHERE id = ?', [
      'ENVIADA',
      DEPOIS,
      'prp_1',
    ]);
    db.run('UPDATE proposta_versoes SET decisao = ?, decidida_em = ? WHERE id = ?', [
      'ACEITA',
      DEPOIS,
      'pvr_1',
    ]);
    db.run('UPDATE propostas SET status = ?, status_em = ? WHERE id = ?', [
      'ACEITA',
      '2026-11-26T14:00:00.000Z',
      'prp_1',
    ]);
    assert.equal(
      db.one<{ status: string }>('SELECT status FROM propostas WHERE id = ?', ['prp_1'])?.status,
      'ACEITA',
    );

    // Rodada nova: a versão seguinte nasce aberta e a proposta volta a rascunho.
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
    db.run('UPDATE propostas SET status = ?, status_em = ? WHERE id = ?', [
      'RASCUNHO',
      '2026-11-26T15:00:00.000Z',
      'prp_1',
    ]);
    db.close();
  });

  test('o estado não recua no tempo, nem muda sem dizer quando', () => {
    const db = bancoComDuasEmpresas();
    comProposta(db);
    congelar(db);
    db.run('UPDATE proposta_versoes SET enviada_em = ? WHERE id = ?', [DEPOIS, 'pvr_1']);
    assert.throws(
      () =>
        db.run('UPDATE propostas SET status = ?, status_em = ? WHERE id = ?', [
          'ENVIADA',
          '2020-01-01T00:00:00.000Z',
          'prp_1',
        ]),
      /status_em posterior/i,
    );
    assert.throws(
      () => db.run("UPDATE propostas SET status = 'ENVIADA' WHERE id = 'prp_1'"),
      /status_em posterior/i,
    );
    db.close();
  });
});

describe('013_propostas — autoria congelada, e o usuário ainda se apaga', () => {
  function versaoDecidida(db: Banco): void {
    comProposta(db);
    congelar(db);
    db.run(
      'UPDATE proposta_versoes SET enviada_em = ?, enviada_por_user_id = ?,' +
        ' enviada_por_nome = ? WHERE id = ?',
      [DEPOIS, 'usr_flex', 'Bruno Comercial', 'pvr_1'],
    );
    db.run(
      'UPDATE proposta_versoes SET decisao = ?, decidida_em = ?, decidida_por_user_id = ?,' +
        ' decidida_por_nome = ?, auditoria_id = ? WHERE id = ?',
      ['ACEITA', DEPOIS, 'usr_flex', 'Bruno Comercial', 'aud_1', 'pvr_1'],
    );
  }

  test('o nome de quem enviou e decidiu, e o elo com a trilha, não se reescrevem', () => {
    const db = bancoComDuasEmpresas();
    versaoDecidida(db);
    for (const coluna of ['enviada_por_nome', 'decidida_por_nome', 'auditoria_id']) {
      assert.throws(
        () => db.run(`UPDATE proposta_versoes SET ${coluna} = NULL WHERE id = ?`, ['pvr_1']),
        /imutavel/i,
        `${coluna} não devia poder ser apagada`,
      );
    }
    db.close();
  });

  test('e o usuário continua podendo ser apagado, porque o id não está congelado', () => {
    const db = bancoComDuasEmpresas();
    versaoDecidida(db);
    // Congelar a coluna de id barraria isto, porque ação de chave estrangeira
    // dispara gatilho. Quem guarda a autoria contra o tempo é o nome ao lado.
    db.run('DELETE FROM users WHERE id = ?', ['usr_flex']);
    const v = db.one<{
      enviada_por_user_id: string | null;
      enviada_por_nome: string | null;
      decidida_por_nome: string | null;
    }>(
      'SELECT enviada_por_user_id, enviada_por_nome, decidida_por_nome' +
        ' FROM proposta_versoes WHERE id = ?',
      ['pvr_1'],
    );
    assert.equal(v?.enviada_por_user_id, null);
    assert.equal(v?.enviada_por_nome, 'Bruno Comercial');
    assert.equal(v?.decidida_por_nome, 'Bruno Comercial');
    db.close();
  });
});

describe('013_propostas — o documento apresentado', () => {
  const CONGELAR_COM_DOCUMENTO =
    'UPDATE proposta_versoes SET congelada_em = ?, documento_storage_chave = ?,' +
    ' documento_storage_adaptador = ?, documento_sha256 = ?, documento_tipo_mime = ?,' +
    ' documento_gerado_em = ? WHERE id = ?';

  test('entra no congelamento e depois é imutável', () => {
    const db = bancoComDuasEmpresas();
    comProposta(db);
    db.run(CONGELAR_COM_DOCUMENTO, [
      DEPOIS,
      'propostas/org_a/prp_1/v1.pdf',
      'dev',
      'a'.repeat(64),
      'application/pdf',
      DEPOIS,
      'pvr_1',
    ]);
    assert.throws(
      () =>
        db.run('UPDATE proposta_versoes SET documento_storage_chave = ? WHERE id = ?', [
          'outro.pdf',
          'pvr_1',
        ]),
      /imutavel/i,
    );
    db.close();
  });

  test('rascunho não tem documento apresentado', () => {
    const db = bancoComDuasEmpresas();
    comProposta(db);
    assert.throws(
      () =>
        db.run(
          'UPDATE proposta_versoes SET documento_storage_chave = ?,' +
            ' documento_storage_adaptador = ?, documento_sha256 = ?,' +
            ' documento_gerado_em = ? WHERE id = ?',
          ['x.pdf', 'dev', 'a'.repeat(64), DEPOIS, 'pvr_1'],
        ),
      /CHECK constraint/i,
    );
    db.close();
  });

  test('a chave não é endereço nem travessia, e o pacote vem inteiro', () => {
    const db = bancoComDuasEmpresas();
    comProposta(db);
    for (const chave of ['https://cdn/x.pdf', '../../etc/passwd', '   ']) {
      assert.throws(
        () =>
          db.run(CONGELAR_COM_DOCUMENTO, [
            DEPOIS,
            chave,
            'dev',
            'a'.repeat(64),
            'application/pdf',
            DEPOIS,
            'pvr_1',
          ]),
        /CHECK constraint/i,
        chave,
      );
    }
    // Hash do tamanho errado não entra.
    assert.throws(
      () =>
        db.run(CONGELAR_COM_DOCUMENTO, [
          DEPOIS,
          'ok.pdf',
          'dev',
          'curto',
          'application/pdf',
          DEPOIS,
          'pvr_1',
        ]),
      /CHECK constraint/i,
    );
    // Chave sem hash é arquivo sem prova de integridade.
    assert.throws(
      () =>
        db.run(
          'UPDATE proposta_versoes SET congelada_em = ?, documento_storage_chave = ?,' +
            ' documento_storage_adaptador = ?, documento_gerado_em = ? WHERE id = ?',
          [DEPOIS, 'ok.pdf', 'dev', DEPOIS, 'pvr_1'],
        ),
      /CHECK constraint/i,
    );
    db.close();
  });
});

describe('013_propostas — a soma não escapa para ponto flutuante', () => {
  test('quantidade tem teto, e o produto também', () => {
    const db = bancoComDuasEmpresas();
    comProposta(db);
    assert.ok(
      SQL.includes(String(QUANTIDADE_ITEM_MAXIMA)),
      'o CHECK da migração e QUANTIDADE_ITEM_MAXIMA precisam ser o mesmo número',
    );
    assert.throws(
      () => comItem(db, 'pit_q', { quantidade: QUANTIDADE_ITEM_MAXIMA + 1 }),
      /CHECK constraint/i,
    );
    // Produto acima do teto da linha: cada fator cabe, o produto não.
    assert.throws(
      () =>
        comItem(db, 'pit_p', {
          quantidade: 1000,
          valor_unitario_centavos: VALOR_ITEM_MAXIMO_CENTAVOS,
        }),
      /CHECK constraint/i,
    );
    db.close();
  });

  test('a soma do pior caso que o banco aceita continua inteira', () => {
    const db = bancoComDuasEmpresas();
    comProposta(db);
    // Cem linhas no teto exato do produto. Sem o teto, a soma estouraria
    // int64 e o SQLite devolveria 'real' em silêncio.
    for (let i = 0; i < 100; i++) {
      comItem(db, `pit_${i}`, {
        quantidade: 1,
        valor_unitario_centavos: VALOR_ITEM_MAXIMO_CENTAVOS,
        ordem: i,
      });
    }
    const linha = db.one<{ total: number; tipo: string }>(
      'SELECT SUM(quantidade * valor_unitario_centavos) AS total,' +
        ' typeof(SUM(quantidade * valor_unitario_centavos)) AS tipo' +
        ' FROM proposta_itens WHERE versao_id = ?',
      ['pvr_1'],
    );
    assert.equal(linha?.tipo, 'integer', 'a soma virou ponto flutuante');
    assert.equal(linha?.total, 100 * VALOR_ITEM_MAXIMO_CENTAVOS);
    db.close();
  });
});

describe('013_propostas — validade é data de calendário', () => {
  test('mês 13 e 31 de fevereiro não entram; 29/02 de ano bissexto entra', () => {
    const db = bancoComDuasEmpresas();
    comProposta(db);
    for (const valor of ['2026-13-45', '2026-02-31', '2026-00-10', '2026-04-31']) {
      assert.throws(
        () => db.run('UPDATE proposta_versoes SET valida_ate = ? WHERE id = ?', [valor, 'pvr_1']),
        /CHECK constraint/i,
        `${valor} não é dia que existe`,
      );
    }
    db.run('UPDATE proposta_versoes SET valida_ate = ? WHERE id = ?', ['2024-02-29', 'pvr_1']);
    db.close();
  });
});

describe('013_propostas — os índices que o cascade usa', () => {
  test('cada tabela tem índice não parcial na ordem exata da chave que a aponta', () => {
    const db = bancoComDuasEmpresas();
    const esperados = [
      // Lição de 012: o cascade precisa achar também a linha já excluída
      // logicamente, então o índice da chave não pode ter WHERE. E a ordem das
      // colunas é a da chave filha, senão o SQLite cai no índice de
      // organization_id e apagar uma proposta varre a empresa inteira.
      ['propostas', '(organization_id)'],
      ['proposta_versoes', '(proposta_id, organization_id)'],
      ['proposta_itens', '(versao_id, proposta_id, organization_id)'],
    ] as const;
    for (const [tabela, chave] of esperados) {
      const indices = db.query<{ name: string; sql: string }>(
        "SELECT name, sql FROM sqlite_master WHERE type = 'index' AND tbl_name = ? AND sql IS NOT NULL",
        [tabela],
      );
      assert.ok(
        indices.some((i) => i.sql.includes(chave) && !/\bWHERE\b/i.test(i.sql)),
        `${tabela} precisa de índice SEM WHERE em ${chave} para o ON DELETE CASCADE`,
      );
    }
    db.close();
  });
});

describe('013_propostas — as seis listas são as mesmas, nas duas direções', () => {
  const CASOS = [
    ['status IN', STATUS_PROPOSTA],
    ['categoria IN', CATEGORIAS_ITEM_PROPOSTA],
    ['recorrencia IN', RECORRENCIAS_ITEM_PROPOSTA],
    ['pagamento_periodicidade IN', PERIODICIDADES_PAGAMENTO],
    ['reajuste_indice IN', INDICES_REAJUSTE],
    ['decisao IS NULL OR decisao IN', DECISOES_VERSAO_PROPOSTA],
  ] as const;

  for (const [marca, lista] of CASOS) {
    test(`a lista de ${marca} bate com o módulo de domínio`, () => {
      // Procura o CHECK de verdade, e não a ocorrência do valor em qualquer
      // lugar do arquivo: `SQL.includes("'IPCA'")` passava com o valor só em
      // comentário, e provava apenas TypeScript ⊆ SQL.
      // O `CHECK` pode quebrar linha entre `IN` e a lista, então a busca é
      // pela marca e depois pelo primeiro parêntese que vem dela.
      const i = SQL.indexOf(`CHECK (${marca}`);
      assert.ok(i >= 0, `CHECK de ${marca} não encontrado`);
      const abre = SQL.indexOf('(', i + `CHECK (${marca}`.length);
      const trecho = SQL.slice(abre, SQL.indexOf(')', abre));
      const noBanco = [...trecho.matchAll(/'([A-Z_]+)'/g)].map((m) => m[1]);
      assert.deepEqual(noBanco, [...lista], 'o CHECK e o módulo divergiram, nesta ordem');
    });
  }
});

describe('013_propostas — os dois guardas que as mutações mostraram sem teste', () => {
  test('o teto de quantidade vale sozinho, com o produto abaixo do teto da linha', () => {
    const db = bancoComDuasEmpresas();
    comProposta(db);
    // Separar os dois tetos importa: com valor unitário alto, o produto
    // estourava primeiro e o teste passava sem nunca cobrar `quantidade`.
    // Aqui o produto é 1.000.001 centavos — cabe folgado —, e o que recusa é
    // o teto do fator.
    assert.throws(
      () =>
        comItem(db, 'pit_qt', {
          quantidade: QUANTIDADE_ITEM_MAXIMA + 1,
          valor_unitario_centavos: 1,
        }),
      /CHECK constraint/i,
    );
    comItem(db, 'pit_qt_ok', {
      quantidade: QUANTIDADE_ITEM_MAXIMA,
      valor_unitario_centavos: 1,
    });
    db.close();
  });

  test('versão aberta e sem item não muda de proposta nem de empresa', () => {
    const db = bancoComDuasEmpresas();
    comProposta(db);
    // A proposta da empresa B, destino do desvio.
    inserir(db, 'propostas', {
      id: 'prp_b',
      organization_id: 'org_b',
      lead_id: 'led_b',
      codigo: 'PROP-2026-0777',
      titulo: 'Proposta da empresa B',
      status: 'RASCUNHO',
      status_em: AGORA,
      criado_em: AGORA,
      atualizado_em: AGORA,
    });
    // A FK composta recusa o par incoerente, e com item a `NO ACTION` recusa
    // o movimento — mas versão aberta e vazia passava inteira para a outra
    // empresa, levando escopo, observações e nota interna escritos para a
    // primeira. Quem barra é `trg_proposta_versoes_vinculo_imutavel`.
    assert.throws(
      () =>
        db.run(
          'UPDATE proposta_versoes SET proposta_id = ?, organization_id = ? WHERE id = ?',
          ['prp_b', 'org_b', 'pvr_1'],
        ),
      /nao muda de proposta nem de empresa/i,
    );
    assert.equal(
      db.one<{ organization_id: string }>(
        'SELECT organization_id FROM proposta_versoes WHERE id = ?',
        ['pvr_1'],
      )?.organization_id,
      'org_a',
    );
    db.close();
  });

  test('item aberto também não muda de proposta nem de empresa', () => {
    const db = bancoComDuasEmpresas();
    comProposta(db);
    comItem(db, 'pit_1');
    assert.throws(
      () =>
        db.run('UPDATE proposta_itens SET proposta_id = ?, organization_id = ? WHERE id = ?', [
          'prp_b',
          'org_b',
          'pit_1',
        ]),
      /nao muda de proposta nem de empresa/i,
    );
    db.close();
  });
});
