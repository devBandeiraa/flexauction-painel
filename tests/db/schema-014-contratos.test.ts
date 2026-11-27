/**
 * Migração 014_contratos — contrato, versões (inclusive aditivo) e aceite.
 *
 * O que estes testes cobram são as garantias que o banco dá sozinho, porque
 * sobrevivem a qualquer defeito de aplicação:
 *
 *  - um contrato não nasce da proposta de outra empresa, e um aceite não
 *    pertence à versão de outro contrato nem de outra empresa;
 *  - versão de contrato nasce de versão de proposta **congelada e aceita** —
 *    é o que cumpre "converter proposta aprovada em contrato sem redigitação"
 *    (seção 6.4) e o que mantém o dinheiro num só lugar;
 *  - versão congelada é imutável, documento inclusive: a cópia que a seção 5.4
 *    exige não se reescreve;
 *  - aceite é evidência: não muda, não se apaga, é de quem tem vínculo com a
 *    empresa, e o `sha256` gravado nele bate com o do documento da versão;
 *  - `ATIVO` exige aceite registrado e início de vigência — nenhum UPDATE de
 *    uma linha põe contrato em vigor sem ninguém ter aceitado nada;
 *  - as listas de `CHECK` são as de `lib/dominio/contrato.ts` e, no que é
 *    vocabulário comercial compartilhado, as de `lib/dominio/proposta.ts`.
 */
import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { bancoMigrado } from '../ajuda/banco.ts';
import type { Banco } from '../../lib/db/driver.ts';
import {
  STATUS_CONTRATO,
  TIPOS_VERSAO_CONTRATO,
  ORIGENS_ACEITE,
} from '../../lib/dominio/contrato.ts';
import { PERIODICIDADES_PAGAMENTO, INDICES_REAJUSTE } from '../../lib/dominio/proposta.ts';
import { TABELAS_MULTI_TENANT } from '../../lib/db/repositorio.ts';

const AGORA = '2026-11-26T12:00:00.000Z';
const DEPOIS = '2026-11-26T13:00:00.000Z';
const MAIS_TARDE = '2026-11-26T14:00:00.000Z';
const SQL = readFileSync('migrations/014_contratos.sql', 'utf8');

const TABELAS_NOVAS = ['contratos', 'contrato_versoes', 'aceites'] as const;

/** sha256 de faz-de-conta, com os 64 caracteres que o CHECK exige. */
const HASH_A = 'a'.repeat(64);
const HASH_B = 'b'.repeat(64);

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

/**
 * Duas empresas, cada uma com cadastro, uma pessoa da empresa com vínculo
 * ativo, e uma proposta cuja versão 1 está congelada, enviada e ACEITA — que é
 * a origem exigida por toda versão de contrato.
 */
function bancoBase(): Banco {
  const db = bancoMigrado();
  inserir(db, 'users', {
    id: 'usr_flex',
    escopo: 'FLEX',
    nome: 'Bruno Comercial',
    email: 'bruno@flex.test',
    senha_hash: 'h',
    criado_em: AGORA,
    atualizado_em: AGORA,
  });
  inserir(db, 'memberships', {
    id: 'mbr_flex',
    user_id: 'usr_flex',
    organization_id: null,
    role_id: 'rol_comercial',
    criado_em: AGORA,
    atualizado_em: AGORA,
  });

  for (const [org, lead, cnpj, prp, pvr, usr] of [
    ['org_a', 'led_a', '11111111000191', 'prp_a', 'pvr_a', 'usr_a'],
    ['org_b', 'led_b', '22222222000180', 'prp_b', 'pvr_b', 'usr_b'],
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
    inserir(db, 'users', {
      id: usr,
      escopo: 'CLIENTE',
      nome: `Representante ${org}`,
      email: `rep@${org}.test`,
      senha_hash: 'h',
      criado_em: AGORA,
      atualizado_em: AGORA,
    });
    inserir(db, 'memberships', {
      id: `mbr_${usr}`,
      user_id: usr,
      organization_id: org,
      role_id: 'rol_cli_admin',
      principal: 1,
      criado_em: AGORA,
      atualizado_em: AGORA,
    });

    // A proposta de origem, levada até ACEITA pelo caminho de verdade.
    inserir(db, 'propostas', {
      id: prp,
      organization_id: org,
      lead_id: lead,
      codigo: `PROP-2026-${org.toUpperCase()}`,
      titulo: 'Plataforma de leilões',
      status: 'RASCUNHO',
      status_em: AGORA,
      criado_em: AGORA,
      atualizado_em: AGORA,
    });
    inserir(db, 'proposta_versoes', {
      id: pvr,
      organization_id: org,
      proposta_id: prp,
      numero: 1,
      atual: 1,
      prazo_meses: 12,
      fidelidade_meses: 12,
      pagamento_periodicidade: 'MENSAL',
      pagamento_dia_vencimento: 10,
      escopo: 'Leilão eletrônico e relatórios.',
      criado_em: AGORA,
      atualizado_em: AGORA,
    });
    inserir(db, 'proposta_itens', {
      id: `pit_${org}`,
      organization_id: org,
      proposta_id: prp,
      versao_id: pvr,
      categoria: 'MENSALIDADE',
      recorrencia: 'MENSAL',
      descricao: 'Mensalidade da plataforma',
      quantidade: 1,
      valor_unitario_centavos: 250_000,
      criado_em: AGORA,
      atualizado_em: AGORA,
    });
    db.run(
      'UPDATE proposta_versoes SET congelada_em = ?, documento_storage_chave = ?,' +
        ' documento_storage_adaptador = ?, documento_sha256 = ?, documento_gerado_em = ?,' +
        ' atualizado_em = ? WHERE id = ?',
      [DEPOIS, `propostas/${pvr}.html`, 'local', HASH_B, DEPOIS, DEPOIS, pvr],
    );
    db.run('UPDATE proposta_versoes SET enviada_em = ? WHERE id = ?', [DEPOIS, pvr]);
    db.run('UPDATE proposta_versoes SET decisao = ?, decidida_em = ? WHERE id = ?', [
      'ACEITA',
      DEPOIS,
      pvr,
    ]);
  }
  return db;
}

/** Contrato em rascunho da empresa A, com a versão 1 (ORIGINAL) aberta. */
function comContrato(db: Banco, extras: Campos = {}, extrasVersao: Campos = {}): void {
  inserir(db, 'contratos', {
    id: 'ctr_1',
    organization_id: 'org_a',
    proposta_id: 'prp_a',
    codigo: 'CTR-2026-0001',
    titulo: 'Contrato de licença e serviços',
    status: 'RASCUNHO',
    status_em: AGORA,
    responsavel_user_id: 'usr_flex',
    criado_por_user_id: 'usr_flex',
    criado_em: AGORA,
    atualizado_em: AGORA,
    ...extras,
  });
  inserir(db, 'contrato_versoes', {
    id: 'cvr_1',
    organization_id: 'org_a',
    contrato_id: 'ctr_1',
    numero: 1,
    atual: 1,
    tipo: 'ORIGINAL',
    proposta_versao_id: 'pvr_a',
    prazo_meses: 12,
    fidelidade_meses: 12,
    pagamento_periodicidade: 'MENSAL',
    pagamento_dia_vencimento: 10,
    escopo: 'Leilão eletrônico e relatórios.',
    criado_em: AGORA,
    atualizado_em: AGORA,
    ...extrasVersao,
  });
}

/** Congela a versão com a cópia imutável do documento, como a tabela exige. */
function congelar(db: Banco, versao = 'cvr_1', hash = HASH_A): void {
  db.run(
    'UPDATE contrato_versoes SET congelada_em = ?, documento_storage_chave = ?,' +
      ' documento_storage_adaptador = ?, documento_sha256 = ?, documento_tipo_mime = ?,' +
      ' documento_gerado_em = ?, atualizado_em = ? WHERE id = ?',
    [DEPOIS, `contratos/${versao}.html`, 'local', hash, 'text/html', DEPOIS, DEPOIS, versao],
  );
}

function enviar(db: Banco, versao = 'cvr_1'): void {
  db.run(
    'UPDATE contrato_versoes SET enviada_em = ?, enviada_por_user_id = ?,' +
      ' enviada_por_nome = ?, atualizado_em = ? WHERE id = ?',
    [DEPOIS, 'usr_flex', 'Bruno Comercial', DEPOIS, versao],
  );
}

function aceitar(db: Banco, extras: Campos = {}): void {
  inserir(db, 'aceites', {
    id: 'ace_1',
    organization_id: 'org_a',
    contrato_id: 'ctr_1',
    versao_id: 'cvr_1',
    user_id: 'usr_a',
    usuario_nome: 'Representante org_a',
    usuario_email: 'rep@org_a.test',
    aceito_em: MAIS_TARDE,
    declaracao: 'Li e aceito as condições do contrato CTR-2026-0001, versão 1.',
    origem: 'CENTRAL',
    ip: '203.0.113.7',
    user_agent: 'Mozilla/5.0',
    documento_sha256: HASH_A,
    criado_em: MAIS_TARDE,
    ...extras,
  });
}

/** Leva o contrato até ATIVO pelo caminho de verdade. */
function ativar(db: Banco): void {
  db.run(
    'UPDATE contratos SET status = ?, status_em = ?, vigencia_inicio_em = ?,' +
      ' vigencia_fim_em = ? WHERE id = ?',
    ['ATIVO', MAIS_TARDE, '2026-12-01', '2027-11-30', 'ctr_1'],
  );
}

describe('014_contratos — o contrato e a proposta são da mesma empresa', () => {
  test('contrato da empresa A não aponta para a proposta da empresa B', () => {
    const db = bancoBase();
    assert.throws(
      () => comContrato(db, { proposta_id: 'prp_b' }),
      /mesma organizacao/,
      'proposta de outra empresa entrou como origem do contrato',
    );
    db.close();
  });

  test('e nem passa a apontar depois, por UPDATE', () => {
    const db = bancoBase();
    comContrato(db);
    assert.throws(
      () => db.run('UPDATE contratos SET proposta_id = ? WHERE id = ?', ['prp_b', 'ctr_1']),
      /mesma organizacao/,
    );
    db.close();
  });

  test('contrato não muda de empresa, mesmo sem proposta de origem', () => {
    const db = bancoBase();
    comContrato(db, { proposta_id: null });
    assert.throws(
      () => db.run('UPDATE contratos SET organization_id = ? WHERE id = ?', ['org_b', 'ctr_1']),
      /nao muda de empresa/,
    );
    db.close();
  });

  test('o código do contrato é único em toda a Flex, não por empresa', () => {
    const db = bancoBase();
    comContrato(db);
    assert.throws(
      () =>
        inserir(db, 'contratos', {
          id: 'ctr_2',
          organization_id: 'org_b',
          codigo: 'CTR-2026-0001',
          titulo: 'Outro',
          status: 'RASCUNHO',
          status_em: AGORA,
          criado_em: AGORA,
          atualizado_em: AGORA,
        }),
      /codigo/,
    );
    db.close();
  });
});

describe('014_contratos — a versão nasce de proposta congelada e aceita', () => {
  test('versão de contrato não nasce de rascunho de proposta', () => {
    const db = bancoBase();
    // Uma versão 2 de proposta, aberta.
    db.run('UPDATE proposta_versoes SET atual = 0 WHERE id = ?', ['pvr_a']);
    inserir(db, 'proposta_versoes', {
      id: 'pvr_a2',
      organization_id: 'org_a',
      proposta_id: 'prp_a',
      numero: 2,
      atual: 1,
      criado_em: DEPOIS,
      atualizado_em: DEPOIS,
    });
    assert.throws(
      () => comContrato(db, {}, { proposta_versao_id: 'pvr_a2' }),
      /congelada e aceita/,
      'contrato herdou condições de um rascunho que ainda muda',
    );
    db.close();
  });

  test('nem de proposta recusada', () => {
    const db = bancoBase();
    db.run('UPDATE proposta_versoes SET atual = 0 WHERE id = ?', ['pvr_a']);
    inserir(db, 'proposta_versoes', {
      id: 'pvr_a2',
      organization_id: 'org_a',
      proposta_id: 'prp_a',
      numero: 2,
      atual: 1,
      criado_em: DEPOIS,
      atualizado_em: DEPOIS,
    });
    db.run(
      'UPDATE proposta_versoes SET congelada_em = ?, enviada_em = ?, decisao = ?,' +
        ' decidida_em = ?, decisao_motivo = ? WHERE id = ?',
      [DEPOIS, DEPOIS, 'RECUSADA', DEPOIS, 'Preço acima do orçamento', 'pvr_a2'],
    );
    assert.throws(() => comContrato(db, {}, { proposta_versao_id: 'pvr_a2' }), /congelada e aceita/);
    db.close();
  });

  test('nem da proposta aceita de outra empresa', () => {
    const db = bancoBase();
    assert.throws(
      () => comContrato(db, {}, { proposta_versao_id: 'pvr_b' }),
      /FOREIGN KEY|constraint/i,
      'a FK composta tinha de recusar a versão de proposta de outra empresa',
    );
    db.close();
  });

  test('e não passa a apontar para um rascunho depois, por UPDATE', () => {
    const db = bancoBase();
    comContrato(db);
    inserir(db, 'propostas', {
      id: 'prp_a2',
      organization_id: 'org_a',
      codigo: 'PROP-2026-A2',
      titulo: 'Expansão',
      status: 'RASCUNHO',
      status_em: AGORA,
      criado_em: AGORA,
      atualizado_em: AGORA,
    });
    inserir(db, 'proposta_versoes', {
      id: 'pvr_a3',
      organization_id: 'org_a',
      proposta_id: 'prp_a2',
      numero: 1,
      atual: 1,
      criado_em: AGORA,
      atualizado_em: AGORA,
    });
    assert.throws(
      () =>
        db.run('UPDATE contrato_versoes SET proposta_versao_id = ? WHERE id = ?', [
          'pvr_a3',
          'cvr_1',
        ]),
      /congelada e aceita/,
    );
    db.close();
  });

  test('a versão de proposta aceita não se apaga enquanto o contrato a citar', () => {
    const db = bancoBase();
    comContrato(db);
    assert.throws(
      () => db.run('DELETE FROM proposta_versoes WHERE id = ?', ['pvr_a']),
      /congelada nao se apaga|FOREIGN KEY|constraint/i,
    );
    db.close();
  });
});

describe('014_contratos — versão e tipo', () => {
  test('exatamente uma versão atual por contrato', () => {
    const db = bancoBase();
    comContrato(db);
    assert.throws(
      () =>
        inserir(db, 'contrato_versoes', {
          id: 'cvr_2',
          organization_id: 'org_a',
          contrato_id: 'ctr_1',
          numero: 2,
          atual: 1,
          tipo: 'ADITIVO',
          alteracao_resumo: 'Inclui módulo de relatórios',
          proposta_versao_id: 'pvr_a',
          criado_em: DEPOIS,
          atualizado_em: DEPOIS,
        }),
      /nao se substitui|UNIQUE/i,
    );
    db.close();
  });

  test('a primeira versão é ORIGINAL, e só ela', () => {
    const db = bancoBase();
    assert.throws(
      () => comContrato(db, {}, { tipo: 'ADITIVO', alteracao_resumo: 'x' }),
      /CHECK/i,
      'aditivo número 1 altera um contrato que nunca existiu',
    );
    db.close();
  });

  test('ORIGINAL com número 2 também não entra', () => {
    const db = bancoBase();
    comContrato(db);
    db.run('UPDATE contrato_versoes SET atual = 0 WHERE id = ?', ['cvr_1']);
    assert.throws(
      () =>
        inserir(db, 'contrato_versoes', {
          id: 'cvr_2',
          organization_id: 'org_a',
          contrato_id: 'ctr_1',
          numero: 2,
          atual: 1,
          tipo: 'ORIGINAL',
          proposta_versao_id: 'pvr_a',
          criado_em: DEPOIS,
          atualizado_em: DEPOIS,
        }),
      /CHECK/i,
    );
    db.close();
  });

  test('aditivo e renovação dizem o que mudaram', () => {
    const db = bancoBase();
    comContrato(db);
    db.run('UPDATE contrato_versoes SET atual = 0 WHERE id = ?', ['cvr_1']);
    const base = {
      organization_id: 'org_a',
      contrato_id: 'ctr_1',
      numero: 2,
      atual: 1,
      proposta_versao_id: 'pvr_a',
      criado_em: DEPOIS,
      atualizado_em: DEPOIS,
    };
    assert.throws(
      () => inserir(db, 'contrato_versoes', { id: 'cvr_2', tipo: 'ADITIVO', ...base }),
      /CHECK/i,
    );
    assert.throws(
      () =>
        inserir(db, 'contrato_versoes', {
          id: 'cvr_2',
          tipo: 'RENOVACAO',
          alteracao_resumo: '   ',
          ...base,
        }),
      /CHECK/i,
    );
    inserir(db, 'contrato_versoes', {
      id: 'cvr_2',
      tipo: 'ADITIVO',
      alteracao_resumo: 'Inclui o módulo de relatórios e prorroga por 12 meses',
      ...base,
    });
    assert.equal(
      db.one<{ n: number }>('SELECT COUNT(*) AS n FROM contrato_versoes WHERE contrato_id = ?', [
        'ctr_1',
      ])?.n,
      2,
    );
    db.close();
  });

  test('versão nasce aberta: não se insere versão já congelada', () => {
    const db = bancoBase();
    assert.throws(
      () =>
        comContrato(
          db,
          {},
          {
            congelada_em: DEPOIS,
            documento_storage_chave: 'contratos/x.html',
            documento_storage_adaptador: 'local',
            documento_sha256: HASH_A,
            documento_gerado_em: DEPOIS,
          },
        ),
      /nasce aberta/,
    );
    db.close();
  });

  test('versão congelada tem documento: a cópia imutável não é opcional', () => {
    const db = bancoBase();
    comContrato(db);
    assert.throws(
      () => db.run('UPDATE contrato_versoes SET congelada_em = ? WHERE id = ?', [DEPOIS, 'cvr_1']),
      /CHECK/i,
      'versão congelada sem documento é aceite do que ninguém pode reler',
    );
    db.close();
  });

  test('não se envia rascunho para aceite', () => {
    const db = bancoBase();
    comContrato(db);
    assert.throws(() => enviar(db), /CHECK/i);
    db.close();
  });

  test('índice de reajuste e periodicidade são um pacote, como na proposta', () => {
    const db = bancoBase();
    comContrato(db);
    assert.throws(
      () =>
        db.run('UPDATE contrato_versoes SET reajuste_indice = ? WHERE id = ?', ['IPCA', 'cvr_1']),
      /CHECK/i,
    );
    assert.throws(
      () =>
        db.run('UPDATE contrato_versoes SET reajuste_periodicidade_meses = ? WHERE id = ?', [
          12,
          'cvr_1',
        ]),
      /CHECK/i,
    );
    assert.throws(
      () =>
        db.run(
          'UPDATE contrato_versoes SET reajuste_indice = ?, reajuste_periodicidade_meses = ?' +
            ' WHERE id = ?',
          ['OUTRO', 12, 'cvr_1'],
        ),
      /CHECK/i,
      'OUTRO sem dizer qual é índice sem nome',
    );
    db.run(
      'UPDATE contrato_versoes SET reajuste_indice = ?, reajuste_periodicidade_meses = ?' +
        ' WHERE id = ?',
      ['IPCA', 12, 'cvr_1'],
    );
    db.close();
  });
});

describe('014_contratos — versão congelada é imutável', () => {
  test('condição e documento de versão congelada não se reescrevem', () => {
    const db = bancoBase();
    comContrato(db);
    congelar(db);
    for (const [coluna, valor] of [
      ['prazo_meses', 24],
      ['escopo', 'Outro escopo'],
      ['exige_aceite', 0],
      ['tipo', 'ADITIVO'],
      ['documento_sha256', HASH_B],
      ['documento_storage_chave', 'contratos/outro.html'],
      ['numero', 2],
    ] as const) {
      assert.throws(
        () => db.run(`UPDATE contrato_versoes SET ${coluna} = ? WHERE id = ?`, [valor, 'cvr_1']),
        /congelada e imutavel|CHECK/i,
        `${coluna} mudou numa versão congelada`,
      );
    }
    db.close();
  });

  test('a versão congelada não passa a herdar de outra proposta aceita', () => {
    const db = bancoBase();
    comContrato(db);
    congelar(db);
    // Uma segunda proposta da empresa A, também congelada e aceita: origem
    // legítima para uma versão nova, nunca para reescrever a congelada.
    inserir(db, 'propostas', {
      id: 'prp_a2',
      organization_id: 'org_a',
      codigo: 'PROP-2026-A2',
      titulo: 'Expansão',
      status: 'RASCUNHO',
      status_em: AGORA,
      criado_em: AGORA,
      atualizado_em: AGORA,
    });
    inserir(db, 'proposta_versoes', {
      id: 'pvr_a4',
      organization_id: 'org_a',
      proposta_id: 'prp_a2',
      numero: 1,
      atual: 1,
      criado_em: AGORA,
      atualizado_em: AGORA,
    });
    db.run(
      'UPDATE proposta_versoes SET congelada_em = ?, enviada_em = ?, decisao = ?,' +
        ' decidida_em = ? WHERE id = ?',
      [DEPOIS, DEPOIS, 'ACEITA', DEPOIS, 'pvr_a4'],
    );
    assert.throws(
      () =>
        db.run('UPDATE contrato_versoes SET proposta_versao_id = ? WHERE id = ?', [
          'pvr_a4',
          'cvr_1',
        ]),
      /congelada e imutavel/,
      'a origem das condições mudou debaixo de um instrumento já apresentado',
    );
    db.close();
  });

  test('descongelar não existe', () => {
    const db = bancoBase();
    comContrato(db);
    congelar(db);
    assert.throws(
      () => db.run('UPDATE contrato_versoes SET congelada_em = NULL WHERE id = ?', ['cvr_1']),
      /congelada e imutavel/,
    );
    db.close();
  });

  test('o ciclo continua andando: enviar e deixar de ser a atual', () => {
    const db = bancoBase();
    comContrato(db);
    congelar(db);
    enviar(db);
    db.run('UPDATE contrato_versoes SET atual = 0 WHERE id = ?', ['cvr_1']);
    const v = db.one<{ atual: number; enviada_em: string }>(
      'SELECT atual, enviada_em FROM contrato_versoes WHERE id = ?',
      ['cvr_1'],
    );
    assert.equal(v?.atual, 0);
    assert.equal(v?.enviada_em, DEPOIS);
    db.close();
  });

  test('envio feito não se reescreve, e o nome de quem enviou fica', () => {
    const db = bancoBase();
    comContrato(db);
    congelar(db);
    enviar(db);
    assert.throws(
      () =>
        db.run('UPDATE contrato_versoes SET enviada_em = ? WHERE id = ?', [MAIS_TARDE, 'cvr_1']),
      /congelada e imutavel/,
    );
    assert.throws(
      () =>
        db.run('UPDATE contrato_versoes SET enviada_por_nome = ? WHERE id = ?', ['Outra', 'cvr_1']),
      /congelada e imutavel/,
    );
    db.close();
  });

  test('e o usuário continua podendo ser apagado, porque o id não está congelado', () => {
    const db = bancoBase();
    comContrato(db);
    congelar(db);
    enviar(db);
    db.run('DELETE FROM users WHERE id = ?', ['usr_flex']);
    const v = db.one<{ enviada_por_user_id: string | null; enviada_por_nome: string }>(
      'SELECT enviada_por_user_id, enviada_por_nome FROM contrato_versoes WHERE id = ?',
      ['cvr_1'],
    );
    assert.equal(v?.enviada_por_user_id, null);
    assert.equal(v?.enviada_por_nome, 'Bruno Comercial', 'a autoria resiste à saída da pessoa');
    db.close();
  });

  test('versão congelada não se apaga, versão aberta sim', () => {
    const db = bancoBase();
    comContrato(db);
    congelar(db);
    assert.throws(
      () => db.run('DELETE FROM contrato_versoes WHERE id = ?', ['cvr_1']),
      /nao se apaga/,
    );
    db.close();

    const db2 = bancoBase();
    comContrato(db2);
    db2.run('DELETE FROM contrato_versoes WHERE id = ?', ['cvr_1']);
    assert.equal(
      db2.one<{ n: number }>('SELECT COUNT(*) AS n FROM contrato_versoes')?.n,
      0,
      'rascunho descartado não é registro de nada',
    );
    db2.close();
  });

  test('apagar a empresa leva tudo: o cascade de três níveis não trava', () => {
    const db = bancoBase();
    comContrato(db);
    congelar(db);
    enviar(db);
    aceitar(db);
    db.run('DELETE FROM organizations WHERE id = ?', ['org_a']);
    for (const tabela of TABELAS_NOVAS) {
      assert.equal(
        db.one<{ n: number }>(`SELECT COUNT(*) AS n FROM ${tabela}`)?.n,
        0,
        `${tabela} sobreviveu ao cascade da empresa`,
      );
    }
    db.close();
  });
});

describe('014_contratos — o aceite é a evidência', () => {
  test('não se aceita rascunho nem versão não enviada', () => {
    const db = bancoBase();
    comContrato(db);
    assert.throws(() => aceitar(db), /exige a versao atual, congelada/);
    congelar(db);
    assert.throws(() => aceitar(db), /exige a versao atual, congelada/);
    enviar(db);
    aceitar(db);
    db.close();
  });

  test('o sha256 do aceite é o do documento da versão', () => {
    const db = bancoBase();
    comContrato(db);
    congelar(db);
    enviar(db);
    assert.throws(
      () => aceitar(db, { documento_sha256: HASH_B }),
      /sha256 do documento gravado/,
      'evidência de aceite de um documento diferente do guardado',
    );
    db.close();
  });

  test('quem aceita tem vínculo ativo na empresa do contrato', () => {
    const db = bancoBase();
    comContrato(db);
    congelar(db);
    enviar(db);
    // Pessoa da empresa B.
    assert.throws(() => aceitar(db, { user_id: 'usr_b' }), /vinculo ativo na empresa/);
    // Pessoa da Flex: vínculo sem organização não aceita em nome do cliente.
    assert.throws(() => aceitar(db, { user_id: 'usr_flex' }), /vinculo ativo na empresa/);
    // Sem pessoa nenhuma.
    assert.throws(() => aceitar(db, { user_id: null }), /vinculo ativo na empresa/);
    // Vínculo revogado deixa de valer.
    db.run('UPDATE memberships SET revogado_em = ? WHERE user_id = ?', [DEPOIS, 'usr_a']);
    assert.throws(() => aceitar(db), /vinculo ativo na empresa/);
    db.close();
  });

  test('o aceite não pertence à versão de outro contrato nem de outra empresa', () => {
    const db = bancoBase();
    comContrato(db);
    congelar(db);
    enviar(db);
    assert.throws(
      () =>
        aceitar(db, {
          organization_id: 'org_b',
          user_id: 'usr_b',
          usuario_nome: 'Representante org_b',
          usuario_email: 'rep@org_b.test',
        }),
      /FOREIGN KEY|constraint/i,
      'o trio (versão, contrato, empresa) tinha de ser conferido junto',
    );
    db.close();
  });

  test('a mesma pessoa aceita a mesma versão uma vez', () => {
    const db = bancoBase();
    comContrato(db);
    congelar(db);
    enviar(db);
    aceitar(db);
    assert.throws(() => aceitar(db, { id: 'ace_2' }), /nao se substitui|UNIQUE/i);
    db.close();
  });

  test('aceite não se reescreve', () => {
    const db = bancoBase();
    comContrato(db);
    congelar(db);
    enviar(db);
    aceitar(db);
    for (const [coluna, valor] of [
      ['aceito_em', DEPOIS],
      ['declaracao', 'Outra frase'],
      ['ip', '198.51.100.9'],
      ['user_agent', 'curl/8'],
      ['documento_sha256', HASH_B],
      ['usuario_nome', 'Outra pessoa'],
      ['usuario_email', 'outra@org_a.test'],
      ['origem', 'PAINEL'],
      ['user_id', 'usr_b'],
    ] as const) {
      assert.throws(
        () => db.run(`UPDATE aceites SET ${coluna} = ? WHERE id = ?`, [valor, 'ace_1']),
        /nao se reescreve/,
        `${coluna} mudou numa evidência`,
      );
    }
    db.close();
  });

  test('aceite não muda de versão nem de empresa', () => {
    const db = bancoBase();
    comContrato(db);
    congelar(db);
    enviar(db);
    aceitar(db);
    assert.throws(
      () => db.run('UPDATE aceites SET versao_id = ? WHERE id = ?', ['cvr_1', 'ace_1']),
      /nao muda de versao/,
    );
    db.close();
  });

  test('o comprovante e o elo de trilha se preenchem uma vez', () => {
    const db = bancoBase();
    comContrato(db);
    congelar(db);
    enviar(db);
    aceitar(db);
    db.run(
      'UPDATE aceites SET comprovante_storage_chave = ?, comprovante_storage_adaptador = ?,' +
        ' comprovante_sha256 = ?, comprovante_tipo_mime = ?, comprovante_gerado_em = ?' +
        ' WHERE id = ?',
      ['aceites/ace_1.html', 'local', HASH_B, 'text/html', MAIS_TARDE, 'ace_1'],
    );
    assert.throws(
      () =>
        db.run('UPDATE aceites SET comprovante_sha256 = ? WHERE id = ?', [HASH_A, 'ace_1']),
      /nao se reescreve/,
    );
    db.run('UPDATE aceites SET auditoria_id = ? WHERE id = ?', ['aud_1', 'ace_1']);
    assert.throws(
      () => db.run('UPDATE aceites SET auditoria_id = ? WHERE id = ?', ['aud_2', 'ace_1']),
      /nao se reescreve/,
    );
    db.close();
  });

  test('a chave do comprovante não é endereço nem travessia, e o pacote vem inteiro', () => {
    const db = bancoBase();
    comContrato(db);
    congelar(db);
    enviar(db);
    for (const chave of ['https://cdn.exemplo/ace.pdf', '../../etc/passwd', '   ']) {
      assert.throws(
        () =>
          aceitar(db, {
            comprovante_storage_chave: chave,
            comprovante_storage_adaptador: 'local',
            comprovante_sha256: HASH_B,
            comprovante_gerado_em: MAIS_TARDE,
          }),
        /CHECK/i,
        `chave de comprovante inválida aceita: ${chave}`,
      );
    }
    assert.throws(
      () => aceitar(db, { comprovante_storage_chave: 'aceites/x.html' }),
      /CHECK/i,
      'chave sem hash é arquivo sem prova de integridade',
    );
    db.close();
  });

  test('aceite não se apaga enquanto a versão existir', () => {
    const db = bancoBase();
    comContrato(db);
    congelar(db);
    enviar(db);
    aceitar(db);
    assert.throws(() => db.run('DELETE FROM aceites WHERE id = ?', ['ace_1']), /nao se apaga/);
    db.close();
  });

  test('e a pessoa continua podendo ser apagada, porque nome e e-mail ficam', () => {
    const db = bancoBase();
    comContrato(db);
    congelar(db);
    enviar(db);
    aceitar(db);
    db.run('DELETE FROM users WHERE id = ?', ['usr_a']);
    const a = db.one<{ user_id: string | null; usuario_nome: string; usuario_email: string }>(
      'SELECT user_id, usuario_nome, usuario_email FROM aceites WHERE id = ?',
      ['ace_1'],
    );
    assert.equal(a?.user_id, null);
    assert.equal(a?.usuario_nome, 'Representante org_a');
    assert.equal(a?.usuario_email, 'rep@org_a.test');
    db.close();
  });

  test('declaração vazia não entra: a prova é saber o que estava escrito', () => {
    const db = bancoBase();
    comContrato(db);
    congelar(db);
    enviar(db);
    assert.throws(() => aceitar(db, { declaracao: '   ' }), /CHECK/i);
    db.close();
  });
});

describe('014_contratos — o estado do contrato fica amarrado à evidência', () => {
  test('contrato nasce RASCUNHO', () => {
    const db = bancoBase();
    assert.throws(() => comContrato(db, { status: 'ATIVO' }), /nasce RASCUNHO/);
    db.close();
  });

  test('ATIVO exige aceite registrado e início de vigência', () => {
    const db = bancoBase();
    comContrato(db);
    congelar(db);
    enviar(db);
    // Sem aceite: não ativa.
    assert.throws(() => ativar(db), /exige a evidencia/);
    aceitar(db);
    // Com aceite, mas sem vigência: também não.
    assert.throws(
      () =>
        db.run('UPDATE contratos SET status = ?, status_em = ? WHERE id = ?', [
          'ATIVO',
          MAIS_TARDE,
          'ctr_1',
        ]),
      /exige a evidencia/,
    );
    ativar(db);
    assert.equal(
      db.one<{ status: string }>('SELECT status FROM contratos WHERE id = ?', ['ctr_1'])?.status,
      'ATIVO',
    );
    db.close();
  });

  test('versão que dispensa aceite ativa sem aceite, e é escolha explícita', () => {
    const db = bancoBase();
    comContrato(db, {}, { exige_aceite: 0 });
    congelar(db);
    enviar(db);
    ativar(db);
    assert.equal(
      db.one<{ status: string }>('SELECT status FROM contratos WHERE id = ?', ['ctr_1'])?.status,
      'ATIVO',
    );
    db.close();
  });

  test('AGUARDANDO_ACEITE exige versão enviada que exige aceite e ainda não o tem', () => {
    const db = bancoBase();
    comContrato(db);
    assert.throws(
      () =>
        db.run('UPDATE contratos SET status = ?, status_em = ? WHERE id = ?', [
          'AGUARDANDO_ACEITE',
          DEPOIS,
          'ctr_1',
        ]),
      /exige a evidencia/,
    );
    congelar(db);
    enviar(db);
    db.run('UPDATE contratos SET status = ?, status_em = ? WHERE id = ?', [
      'AGUARDANDO_ACEITE',
      DEPOIS,
      'ctr_1',
    ]);
    aceitar(db);
    // Com o aceite dado, o estado de espera não volta.
    assert.throws(
      () =>
        db.run('UPDATE contratos SET status = ?, status_em = ? WHERE id = ?', [
          'RASCUNHO',
          MAIS_TARDE,
          'ctr_1',
        ]),
      /exige a evidencia/,
    );
    db.close();
  });

  test('EXPIRADO e RESCINDIDO só depois de ter vigorado', () => {
    const db = bancoBase();
    comContrato(db);
    congelar(db);
    enviar(db);
    assert.throws(
      () =>
        db.run('UPDATE contratos SET status = ?, status_em = ?, vigencia_fim_em = ? WHERE id = ?', [
          'EXPIRADO',
          MAIS_TARDE,
          '2027-11-30',
          'ctr_1',
        ]),
      /exige a evidencia/,
    );
    aceitar(db);
    ativar(db);
    db.run('UPDATE contratos SET status = ?, status_em = ? WHERE id = ?', [
      'EXPIRADO',
      '2027-12-01T00:00:00.000Z',
      'ctr_1',
    ]);
    db.close();
  });

  test('rescisão vem com motivo, e não se rescinde rascunho', () => {
    const db = bancoBase();
    comContrato(db);
    assert.throws(
      () => db.run('UPDATE contratos SET rescindido_em = ? WHERE id = ?', [MAIS_TARDE, 'ctr_1']),
      /CHECK/i,
      'rescisão sem motivo é fim de relação que ninguém explica depois',
    );
    congelar(db);
    enviar(db);
    aceitar(db);
    ativar(db);
    assert.throws(
      () =>
        db.run('UPDATE contratos SET status = ?, status_em = ? WHERE id = ?', [
          'RESCINDIDO',
          '2027-01-10T00:00:00.000Z',
          'ctr_1',
        ]),
      /CHECK/i,
      'RESCINDIDO sem a rescisão registrada',
    );
    db.run(
      'UPDATE contratos SET status = ?, status_em = ?, rescindido_em = ?, rescisao_motivo = ?' +
        ' WHERE id = ?',
      [
        'RESCINDIDO',
        '2027-01-10T00:00:00.000Z',
        '2027-01-10T00:00:00.000Z',
        'Rescisão por acordo entre as partes',
        'ctr_1',
      ],
    );
    db.close();
  });

  test('o estado não recua no tempo, nem muda sem dizer quando', () => {
    const db = bancoBase();
    comContrato(db);
    congelar(db);
    enviar(db);
    assert.throws(
      () =>
        db.run('UPDATE contratos SET status = ?, status_em = ? WHERE id = ?', [
          'ENVIADO',
          '2020-01-01T00:00:00.000Z',
          'ctr_1',
        ]),
      /status_em posterior/,
    );
    assert.throws(
      () => db.run('UPDATE contratos SET status = ? WHERE id = ?', ['ENVIADO', 'ctr_1']),
      /status_em posterior/,
    );
    db.close();
  });

  test('vigência é data civil, e fim antes do começo não entra', () => {
    const db = bancoBase();
    comContrato(db);
    for (const valor of ['2026-13-01', '2026-02-31', '26-01-01', '2026-01-01T00:00:00.000Z']) {
      assert.throws(
        () => db.run('UPDATE contratos SET vigencia_inicio_em = ? WHERE id = ?', [valor, 'ctr_1']),
        /CHECK/i,
        `data impossível aceita: ${valor}`,
      );
    }
    db.run('UPDATE contratos SET vigencia_inicio_em = ? WHERE id = ?', ['2024-02-29', 'ctr_1']);
    assert.throws(
      () => db.run('UPDATE contratos SET vigencia_fim_em = ? WHERE id = ?', ['2024-01-01', 'ctr_1']),
      /CHECK/i,
    );
    db.close();
  });
});

describe('014_contratos — REPLACE em qualquer chave única', () => {
  /** Contrato ativo com a versão 1 congelada, enviada e aceita. */
  function comContratoAtivo(db: Banco): void {
    comContrato(db);
    congelar(db);
    enviar(db);
    aceitar(db);
    ativar(db);
  }

  test('INSERT OR REPLACE não substitui o contrato, que levaria versões e aceites', () => {
    const db = bancoBase();
    comContratoAtivo(db);
    assert.throws(
      () =>
        db.run(
          'INSERT OR REPLACE INTO contratos (id, organization_id, codigo, titulo, status,' +
            ' status_em, criado_em, atualizado_em) VALUES (?,?,?,?,?,?,?,?)',
          ['ctr_1', 'org_a', 'CTR-2026-0001', 'Outro', 'RASCUNHO', AGORA, AGORA, AGORA],
        ),
      /nao se substitui|nasce RASCUNHO/,
    );
    assert.equal(db.one<{ n: number }>('SELECT COUNT(*) AS n FROM aceites')?.n, 1);
    db.close();
  });

  test('INSERT OR REPLACE com id novo e código repetido também não', () => {
    const db = bancoBase();
    comContratoAtivo(db);
    assert.throws(
      () =>
        db.run(
          'INSERT OR REPLACE INTO contratos (id, organization_id, codigo, titulo, status,' +
            ' status_em, criado_em, atualizado_em) VALUES (?,?,?,?,?,?,?,?)',
          ['ctr_novo', 'org_a', 'CTR-2026-0001', 'Outro', 'RASCUNHO', AGORA, AGORA, AGORA],
        ),
      /nao se substitui|codigo/,
    );
    assert.equal(db.one<{ n: number }>('SELECT COUNT(*) AS n FROM aceites')?.n, 1);
    db.close();
  });

  test('INSERT OR REPLACE de versão, colidindo no número, não apaga o aceite', () => {
    const db = bancoBase();
    comContratoAtivo(db);
    assert.throws(
      () =>
        db.run(
          'INSERT OR REPLACE INTO contrato_versoes (id, organization_id, contrato_id, numero,' +
            ' atual, tipo, proposta_versao_id, criado_em, atualizado_em)' +
            ' VALUES (?,?,?,?,?,?,?,?,?)',
          ['cvr_novo', 'org_a', 'ctr_1', 1, 1, 'ORIGINAL', 'pvr_a', DEPOIS, DEPOIS],
        ),
      /nao se substitui/,
    );
    assert.equal(db.one<{ n: number }>('SELECT COUNT(*) AS n FROM aceites')?.n, 1);
    assert.equal(
      db.one<{ n: number }>('SELECT COUNT(*) AS n FROM contrato_versoes')?.n,
      1,
      'a versão em vigor desapareceu',
    );
    db.close();
  });

  test('INSERT OR REPLACE colidindo no índice parcial de "versão atual" também não', () => {
    const db = bancoBase();
    comContratoAtivo(db);
    assert.throws(
      () =>
        db.run(
          'INSERT OR REPLACE INTO contrato_versoes (id, organization_id, contrato_id, numero,' +
            ' atual, tipo, proposta_versao_id, alteracao_resumo, criado_em, atualizado_em)' +
            ' VALUES (?,?,?,?,?,?,?,?,?,?)',
          ['cvr_novo', 'org_a', 'ctr_1', 2, 1, 'ADITIVO', 'pvr_a', 'x', DEPOIS, DEPOIS],
        ),
      /nao se substitui/,
    );
    assert.equal(db.one<{ n: number }>('SELECT COUNT(*) AS n FROM aceites')?.n, 1);
    db.close();
  });

  test('UPDATE OR REPLACE não destrói a versão em vigor pela colisão de número', () => {
    const db = bancoBase();
    comContratoAtivo(db);
    db.run('UPDATE contrato_versoes SET atual = 0 WHERE id = ?', ['cvr_1']);
    inserir(db, 'contrato_versoes', {
      id: 'cvr_2',
      organization_id: 'org_a',
      contrato_id: 'ctr_1',
      numero: 2,
      atual: 1,
      tipo: 'ADITIVO',
      alteracao_resumo: 'Inclui módulo',
      proposta_versao_id: 'pvr_a',
      criado_em: DEPOIS,
      atualizado_em: DEPOIS,
    });
    assert.throws(
      () => db.run('UPDATE OR REPLACE contrato_versoes SET numero = 1 WHERE id = ?', ['cvr_2']),
      /nao se substitui/,
    );
    assert.equal(db.one<{ n: number }>('SELECT COUNT(*) AS n FROM aceites')?.n, 1);
    db.close();
  });

  test('INSERT OR REPLACE de aceite não troca a evidência da mesma pessoa', () => {
    const db = bancoBase();
    comContratoAtivo(db);
    assert.throws(
      () =>
        db.run(
          'INSERT OR REPLACE INTO aceites (id, organization_id, contrato_id, versao_id, user_id,' +
            ' usuario_nome, usuario_email, aceito_em, declaracao, origem, documento_sha256,' +
            ' criado_em) VALUES (?,?,?,?,?,?,?,?,?,?,?,?)',
          [
            'ace_novo',
            'org_a',
            'ctr_1',
            'cvr_1',
            'usr_a',
            'Outra pessoa',
            'outra@org_a.test',
            MAIS_TARDE,
            'Outra frase',
            'PAINEL',
            HASH_A,
            MAIS_TARDE,
          ],
        ),
      /nao se substitui/,
    );
    const a = db.one<{ declaracao: string }>('SELECT declaracao FROM aceites WHERE id = ?', [
      'ace_1',
    ]);
    assert.match(a?.declaracao ?? '', /Li e aceito/);
    db.close();
  });
});

describe('014_contratos — isolamento', () => {
  test('as três tabelas novas estão registradas em TABELAS_MULTI_TENANT', () => {
    for (const tabela of TABELAS_NOVAS) {
      assert.equal(
        TABELAS_MULTI_TENANT[tabela],
        'organization_id',
        `${tabela} precisa estar registrada para o teste de isolamento varrê-la`,
      );
    }
  });

  test('toda tabela nova de 014 tem organization_id e índice que começa por ele', () => {
    const db = bancoBase();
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

  test('cada tabela tem índice não parcial na ordem exata da chave que a aponta', () => {
    const db = bancoBase();
    const esperados = [
      // Lição de 012: o cascade precisa achar também a linha já excluída
      // logicamente, então o índice da chave não pode ter WHERE. E a ordem das
      // colunas é a da chave filha, senão o SQLite cai no índice de
      // organization_id e apagar um contrato varre a empresa inteira.
      ['contratos', '(organization_id)'],
      ['contrato_versoes', '(contrato_id, organization_id)'],
      ['aceites', '(versao_id, contrato_id, organization_id)'],
    ] as const;
    for (const [tabela, chave] of esperados) {
      const indices = db.query<{ name: string; sql: string }>(
        "SELECT name, sql FROM sqlite_master WHERE type = 'index' AND tbl_name = ?" +
          ' AND sql IS NOT NULL',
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

describe('014_contratos — nenhuma coluna guarda dinheiro, e nenhuma libera o produto', () => {
  test('não há coluna de valor nas três tabelas', () => {
    const db = bancoBase();
    for (const tabela of TABELAS_NOVAS) {
      for (const coluna of colunas(db, tabela)) {
        assert.ok(
          !/centavos|valor|preco|preço|total|cartao|cartão|cvv|iban/i.test(coluna),
          `${tabela}.${coluna}: o dinheiro do contrato são os itens da proposta aceita`,
        );
      }
    }
    db.close();
  });

  test('nem coluna de URL de produto, credencial ou liberação de acesso', () => {
    const db = bancoBase();
    for (const tabela of TABELAS_NOVAS) {
      for (const coluna of colunas(db, tabela)) {
        assert.ok(
          !/senha|credencial|token|url_|_url|acesso_liberado|product|produto/i.test(coluna),
          `${tabela}.${coluna}: contrato ativo não libera o produto (seção 5.7)`,
        );
      }
    }
    db.close();
  });
});

describe('014_contratos — as listas do banco são as do domínio', () => {
  const CASOS = [
    ['status IN', STATUS_CONTRATO],
    ['tipo IN', TIPOS_VERSAO_CONTRATO],
    ['origem IN', ORIGENS_ACEITE],
    ['pagamento_periodicidade IN', PERIODICIDADES_PAGAMENTO],
    ['reajuste_indice IN', INDICES_REAJUSTE],
  ] as const;

  for (const [marca, lista] of CASOS) {
    test(`a lista de ${marca} bate com o módulo de domínio`, () => {
      // Procura o CHECK de verdade, e não a ocorrência do valor em qualquer
      // lugar do arquivo: o valor em comentário provaria apenas TypeScript ⊆
      // SQL. O CHECK pode quebrar linha entre `IN` e a lista, então a busca é
      // pela marca e depois pelo primeiro parêntese que vem dela.
      const i = SQL.indexOf(`CHECK (${marca}`);
      assert.ok(i >= 0, `CHECK de ${marca} não encontrado`);
      const abre = SQL.indexOf('(', i + `CHECK (${marca}`.length);
      const trecho = SQL.slice(abre, SQL.indexOf(')', abre));
      const noBanco = [...trecho.matchAll(/'([A-Z_]+)'/g)].map((m) => m[1]);
      assert.deepEqual(noBanco, [...lista], 'o CHECK e o módulo divergiram, nesta ordem');
    });
  }

  test('os seis estados da seção 7 estão todos no CHECK', () => {
    const db = bancoBase();
    comContrato(db);
    assert.throws(
      () =>
        db.run('UPDATE contratos SET status = ?, status_em = ? WHERE id = ?', [
          'VIGENTE',
          DEPOIS,
          'ctr_1',
        ]),
      /CHECK/i,
      'estado fora da lista da seção 7 entrou',
    );
    db.close();
  });
});

// ===========================================================================
// Os caminhos que a revisão independente da 3.13 abriu — cinco bloqueantes e
// o que mais passava sem teste.
//
// A lição que gerou este bloco: gatilho de `UPDATE OF <coluna>` não vê o
// UPDATE que mexe em outra coluna, e gatilho que valida só o **destino** do
// estado não impede o caminho de volta. O que tem de valer em toda escrita da
// linha é `CHECK` de tabela. E a cadeia de guardas condicionada à existência
// do pai é derrotada por quem apaga a raiz.
// ===========================================================================

/** Contrato ativo: versão 1 congelada, enviada e aceita, vigência em curso. */
function contratoAtivo(db: Banco): void {
  comContrato(db);
  congelar(db);
  enviar(db);
  aceitar(db);
  ativar(db);
}

describe('014_contratos — apagar o contrato não apaga a evidência', () => {
  test('contrato apresentado, vigente ou com aceite não se apaga', () => {
    const db = bancoBase();
    contratoAtivo(db);
    assert.throws(
      () => db.run('DELETE FROM contratos WHERE id = ?', ['ctr_1']),
      /nao se apaga: use excluido_em/,
      'uma instrução apagava versão congelada e aceite por cascade',
    );
    assert.equal(db.one<{ n: number }>('SELECT COUNT(*) AS n FROM aceites')?.n, 1);
    assert.equal(db.one<{ n: number }>('SELECT COUNT(*) AS n FROM contrato_versoes')?.n, 1);
    db.close();
  });

  test('contrato só com versão congelada, sem aceite, também não', () => {
    const db = bancoBase();
    comContrato(db);
    congelar(db);
    assert.throws(
      () => db.run('DELETE FROM contratos WHERE id = ?', ['ctr_1']),
      /nao se apaga: use excluido_em/,
    );
    db.close();
  });

  test('rascunho sem nada apresentado se apaga', () => {
    const db = bancoBase();
    comContrato(db);
    db.run('DELETE FROM contratos WHERE id = ?', ['ctr_1']);
    assert.equal(db.one<{ n: number }>('SELECT COUNT(*) AS n FROM contratos')?.n, 0);
    db.close();
  });

  test('apagar a empresa leva tudo, com duas empresas e dois contratos', () => {
    // O teste que o comentário da decisão 2 cita: ele existe para flagrar se a
    // ordem em que o SQLite resolve os cascades mudar, porque a FK para
    // `proposta_versoes` é `NO ACTION`.
    const db = bancoBase();
    contratoAtivo(db);
    inserir(db, 'contratos', {
      id: 'ctr_b',
      organization_id: 'org_b',
      proposta_id: 'prp_b',
      codigo: 'CTR-2026-000B',
      titulo: 'Contrato da empresa B',
      status: 'RASCUNHO',
      status_em: AGORA,
      criado_em: AGORA,
      atualizado_em: AGORA,
    });
    inserir(db, 'contrato_versoes', {
      id: 'cvr_b',
      organization_id: 'org_b',
      contrato_id: 'ctr_b',
      numero: 1,
      atual: 1,
      tipo: 'ORIGINAL',
      proposta_versao_id: 'pvr_b',
      criado_em: AGORA,
      atualizado_em: AGORA,
    });

    db.run('DELETE FROM organizations WHERE id = ?', ['org_a']);
    assert.equal(
      db.one<{ n: number }>('SELECT COUNT(*) AS n FROM contratos')?.n,
      1,
      'o cascade da empresa A levou (ou deixou) o contrato errado',
    );
    assert.equal(db.one<{ n: number }>('SELECT COUNT(*) AS n FROM aceites')?.n, 0);
    db.run('DELETE FROM organizations WHERE id = ?', ['org_b']);
    for (const tabela of TABELAS_NOVAS) {
      assert.equal(db.one<{ n: number }>(`SELECT COUNT(*) AS n FROM ${tabela}`)?.n, 0);
    }
    db.close();
  });
});

describe('014_contratos — fim é fim, e ativo não convive com rescisão', () => {
  test('contrato rescindido não volta a ATIVO', () => {
    const db = bancoBase();
    contratoAtivo(db);
    db.run(
      'UPDATE contratos SET status = ?, status_em = ?, rescindido_em = ?, rescisao_motivo = ?' +
        ' WHERE id = ?',
      [
        'RESCINDIDO',
        '2027-01-10T00:00:00.000Z',
        '2027-01-10T00:00:00.000Z',
        'Rescisão por acordo entre as partes',
        'ctr_1',
      ],
    );
    assert.throws(
      () =>
        db.run('UPDATE contratos SET status = ?, status_em = ? WHERE id = ?', [
          'ATIVO',
          '2027-02-01T00:00:00.000Z',
          'ctr_1',
        ]),
      /exige a evidencia|CHECK/i,
      'cliente rescindido voltou a ser faturável',
    );
    db.close();
  });

  test('contrato expirado também não', () => {
    const db = bancoBase();
    contratoAtivo(db);
    db.run('UPDATE contratos SET status = ?, status_em = ? WHERE id = ?', [
      'EXPIRADO',
      '2027-12-01T00:00:00.000Z',
      'ctr_1',
    ]);
    assert.throws(
      () =>
        db.run('UPDATE contratos SET status = ?, status_em = ? WHERE id = ?', [
          'ATIVO',
          '2027-12-02T00:00:00.000Z',
          'ctr_1',
        ]),
      /exige a evidencia/,
    );
    db.close();
  });

  test('ATIVO não convive com rescisão registrada', () => {
    const db = bancoBase();
    contratoAtivo(db);
    assert.throws(
      () =>
        db.run('UPDATE contratos SET rescindido_em = ?, rescisao_motivo = ? WHERE id = ?', [
          '2027-01-10T00:00:00.000Z',
          'Acordo',
          'ctr_1',
        ]),
      /CHECK/i,
      'o UPDATE que não toca status escapava do gatilho',
    );
    db.close();
  });

  test('ATIVO não perde o início de vigência por um UPDATE de outra coluna', () => {
    const db = bancoBase();
    contratoAtivo(db);
    assert.throws(
      () => db.run('UPDATE contratos SET vigencia_inicio_em = NULL WHERE id = ?', ['ctr_1']),
      /CHECK/i,
      'contrato ativo ficava sem data nenhuma',
    );
    db.close();
  });

  test('rescisão registrada não se reescreve nem recua', () => {
    const db = bancoBase();
    contratoAtivo(db);
    db.run(
      'UPDATE contratos SET status = ?, status_em = ?, rescindido_em = ?, rescisao_motivo = ?' +
        ' WHERE id = ?',
      [
        'RESCINDIDO',
        '2027-01-10T00:00:00.000Z',
        '2027-01-10T00:00:00.000Z',
        'Rescisão por acordo entre as partes',
        'ctr_1',
      ],
    );
    assert.throws(
      () =>
        db.run('UPDATE contratos SET rescisao_motivo = ? WHERE id = ?', ['Outro motivo', 'ctr_1']),
      /rescisao registrada nao se reescreve/,
    );
    assert.throws(
      () =>
        db.run('UPDATE contratos SET rescindido_em = ? WHERE id = ?', [
          '2026-01-01T00:00:00.000Z',
          'ctr_1',
        ]),
      /rescisao registrada nao se reescreve/,
    );
    db.close();
  });
});

describe('014_contratos — contrato excluído não vigora e não recebe aceite', () => {
  test('contrato com excluido_em não passa de RASCUNHO', () => {
    const db = bancoBase();
    comContrato(db, { excluido_em: AGORA });
    congelar(db);
    enviar(db);
    assert.throws(
      () =>
        db.run('UPDATE contratos SET status = ?, status_em = ? WHERE id = ?', [
          'ENVIADO',
          DEPOIS,
          'ctr_1',
        ]),
      /CHECK/i,
      'contrato invisível na fila do Painel ficava ativo para a cobrança',
    );
    db.close();
  });

  test('e não recebe aceite', () => {
    const db = bancoBase();
    comContrato(db, { excluido_em: AGORA });
    congelar(db);
    enviar(db);
    assert.throws(() => aceitar(db), /contrato excluido nao recebe aceite/);
    db.close();
  });

  test('excluir logicamente um contrato que vigorou não entra', () => {
    const db = bancoBase();
    contratoAtivo(db);
    assert.throws(
      () => db.run('UPDATE contratos SET excluido_em = ? WHERE id = ?', [MAIS_TARDE, 'ctr_1']),
      /CHECK/i,
    );
    db.close();
  });
});

describe('014_contratos — a identidade de quem aceitou é cópia conferida', () => {
  test('nome e e-mail gravados têm de ser os da pessoa apontada', () => {
    const db = bancoBase();
    comContrato(db);
    congelar(db);
    enviar(db);
    assert.throws(
      () => aceitar(db, { usuario_nome: 'Nome Qualquer' }),
      /nome e e-mail iguais aos dele/,
      'a evidência apontava para uma pessoa com o nome de outra',
    );
    assert.throws(
      () => aceitar(db, { usuario_email: 'outro@org_a.test' }),
      /nome e e-mail iguais aos dele/,
    );
    db.close();
  });

  test('aceite em tela traz IP e agente', () => {
    const db = bancoBase();
    comContrato(db);
    congelar(db);
    enviar(db);
    assert.throws(() => aceitar(db, { ip: null }), /CHECK/i);
    assert.throws(() => aceitar(db, { user_agent: null }), /CHECK/i);
    db.close();
  });

  test('aceite lançado pelo Painel diz quem o lançou, e quem lança é da Flex', () => {
    const db = bancoBase();
    comContrato(db);
    congelar(db);
    enviar(db);
    assert.throws(
      () => aceitar(db, { origem: 'PAINEL', ip: null, user_agent: null }),
      /CHECK/i,
      'aceite fabricável, sem rastro de quem o criou',
    );
    // Nome que não é de ninguém da Flex.
    assert.throws(
      () =>
        aceitar(db, {
          origem: 'PAINEL',
          ip: null,
          user_agent: null,
          registrado_por_user_id: 'usr_flex',
          registrado_por_nome: 'Outro Nome',
        }),
      /usuario da Flex, com o nome igual ao dele/,
    );
    // Pessoa da empresa não lança aceite pelo Painel.
    assert.throws(
      () =>
        aceitar(db, {
          origem: 'PAINEL',
          ip: null,
          user_agent: null,
          registrado_por_user_id: 'usr_a',
          registrado_por_nome: 'Representante org_a',
        }),
      /usuario da Flex/,
    );
    // O caminho legítimo passa.
    aceitar(db, {
      origem: 'PAINEL',
      ip: null,
      user_agent: null,
      registrado_por_user_id: 'usr_flex',
      registrado_por_nome: 'Bruno Comercial',
    });
    db.close();
  });

  test('aceite em tela não tem lançador', () => {
    const db = bancoBase();
    comContrato(db);
    congelar(db);
    enviar(db);
    assert.throws(
      () => aceitar(db, { registrado_por_nome: 'Bruno Comercial' }),
      /CHECK/i,
      'a coluna não serve para dizer "aceitou por intermédio de"',
    );
    db.close();
  });

  test('o lançador não é reapontado depois, e o usuário ainda se apaga', () => {
    const db = bancoBase();
    comContrato(db);
    congelar(db);
    enviar(db);
    inserir(db, 'users', {
      id: 'usr_flex2',
      escopo: 'FLEX',
      nome: 'Clara Comercial',
      email: 'clara@flex.test',
      senha_hash: 'h',
      criado_em: AGORA,
      atualizado_em: AGORA,
    });
    aceitar(db, {
      origem: 'PAINEL',
      ip: null,
      user_agent: null,
      registrado_por_user_id: 'usr_flex',
      registrado_por_nome: 'Bruno Comercial',
    });
    assert.throws(
      () =>
        db.run('UPDATE aceites SET registrado_por_user_id = ? WHERE id = ?', [
          'usr_flex2',
          'ace_1',
        ]),
      /nao se reescreve/,
    );
    db.run('DELETE FROM users WHERE id = ?', ['usr_flex']);
    const a = db.one<{ registrado_por_user_id: string | null; registrado_por_nome: string }>(
      'SELECT registrado_por_user_id, registrado_por_nome FROM aceites WHERE id = ?',
      ['ace_1'],
    );
    assert.equal(a?.registrado_por_user_id, null);
    assert.equal(a?.registrado_por_nome, 'Bruno Comercial');
    db.close();
  });

  test('a data do aceite tem forma ISO e não antecede o envio', () => {
    const db = bancoBase();
    comContrato(db);
    congelar(db);
    enviar(db);
    for (const quando of ['ontem', '2026-11-26', '26/11/2026']) {
      assert.throws(
        () => aceitar(db, { aceito_em: quando }),
        /CHECK|exige a versao atual/i,
        `data aceita: `,
      );
    }
    assert.throws(
      () => aceitar(db, { aceito_em: '1999-01-01T00:00:00.000Z' }),
      /enviada antes do aceite|exige a versao atual/,
      'evidência de aceite anterior ao próprio envio',
    );
    db.close();
  });

  test('não se aceita a versão que já foi superada', () => {
    const db = bancoBase();
    comContrato(db);
    congelar(db);
    enviar(db);
    db.run('UPDATE contrato_versoes SET atual = 0 WHERE id = ?', ['cvr_1']);
    inserir(db, 'contrato_versoes', {
      id: 'cvr_2',
      organization_id: 'org_a',
      contrato_id: 'ctr_1',
      numero: 2,
      atual: 1,
      tipo: 'ADITIVO',
      alteracao_resumo: 'Inclui módulo de relatórios',
      proposta_versao_id: 'pvr_a',
      criado_em: DEPOIS,
      atualizado_em: DEPOIS,
    });
    assert.throws(() => aceitar(db), /exige a versao atual/);
    db.close();
  });
});

describe('014_contratos — o documento do contrato é cópia imutável e conferível', () => {
  test('a chave não é endereço, travessia, caminho absoluto nem caminho Windows', () => {
    const db = bancoBase();
    comContrato(db);
    const chaves = [
      'https://cdn.exemplo/contrato.pdf',
      '../../etc/passwd',
      '/etc/passwd',
      'C:\\segredo.pdf',
      '   ',
    ];
    for (const chave of chaves) {
      assert.throws(
        () =>
          db.run(
            'UPDATE contrato_versoes SET congelada_em = ?, documento_storage_chave = ?,' +
              ' documento_storage_adaptador = ?, documento_sha256 = ?, documento_gerado_em = ?' +
              ' WHERE id = ?',
            [DEPOIS, chave, 'local', HASH_A, DEPOIS, 'cvr_1'],
          ),
        /CHECK/i,
        `chave inválida aceita: ${chave}`,
      );
    }
    db.close();
  });

  test('o pacote do documento vem inteiro', () => {
    const db = bancoBase();
    comContrato(db);
    const campos = {
      documento_storage_chave: 'contratos/cvr_1.html',
      documento_storage_adaptador: 'local',
      documento_sha256: HASH_A,
      documento_gerado_em: DEPOIS,
    } as Record<string, string>;
    for (const faltando of Object.keys(campos)) {
      const nomes = Object.keys(campos).filter((n) => n !== faltando);
      assert.throws(
        () =>
          db.run(
            `UPDATE contrato_versoes SET congelada_em = ?, ${nomes
              .map((n) => `${n} = ?`)
              .join(', ')} WHERE id = ?`,
            [DEPOIS, ...nomes.map((n) => campos[n] ?? null), 'cvr_1'],
          ),
        /CHECK/i,
        `documento sem ${faltando} entrou`,
      );
    }
    db.close();
  });

  test('o hash é hexadecimal, não 64 caracteres quaisquer', () => {
    const db = bancoBase();
    comContrato(db);
    assert.throws(
      () => congelar(db, 'cvr_1', 'z'.repeat(64)),
      /CHECK/i,
      '64 letras quaisquer passavam como prova de integridade',
    );
    congelar(db);
    enviar(db);
    assert.throws(
      () => aceitar(db, { documento_sha256: 'Z'.repeat(64) }),
      /CHECK|sha256 do documento gravado/i,
    );
    db.close();
  });

  test('rascunho não tem documento apresentado', () => {
    const db = bancoBase();
    comContrato(db);
    assert.throws(
      () =>
        db.run(
          'UPDATE contrato_versoes SET documento_storage_chave = ?,' +
            ' documento_storage_adaptador = ?, documento_sha256 = ?, documento_gerado_em = ?' +
            ' WHERE id = ?',
          ['contratos/x.html', 'local', HASH_A, DEPOIS, 'cvr_1'],
        ),
      /CHECK/i,
    );
    db.close();
  });

  test('o comprovante do aceite vem inteiro, privado e com hash hexadecimal', () => {
    const db = bancoBase();
    comContrato(db);
    congelar(db);
    enviar(db);
    aceitar(db);
    const incompletos: Record<string, string>[] = [
      { comprovante_storage_chave: 'aceites/x.html', comprovante_sha256: HASH_B },
      {
        comprovante_storage_chave: 'aceites/x.html',
        comprovante_storage_adaptador: 'local',
        comprovante_sha256: HASH_B,
      },
      {
        comprovante_storage_chave: 'aceites/x.html',
        comprovante_storage_adaptador: 'local',
        comprovante_sha256: 'z'.repeat(64),
        comprovante_gerado_em: MAIS_TARDE,
      },
      {
        comprovante_storage_chave: '/tmp/x.html',
        comprovante_storage_adaptador: 'local',
        comprovante_sha256: HASH_B,
        comprovante_gerado_em: MAIS_TARDE,
      },
    ];
    for (const campos of incompletos) {
      const nomes = Object.keys(campos);
      assert.throws(
        () =>
          db.run(`UPDATE aceites SET ${nomes.map((n) => `${n} = ?`).join(', ')} WHERE id = ?`, [
            ...nomes.map((n) => campos[n] ?? null),
            'ace_1',
          ]),
        /CHECK/i,
        `comprovante inválido aceito: ${nomes.join(', ')}`,
      );
    }
    db.close();
  });
});

describe('014_contratos — a versão aberta e a autoria congelada', () => {
  test('versão aberta não muda de contrato nem de empresa', () => {
    const db = bancoBase();
    comContrato(db);
    inserir(db, 'contratos', {
      id: 'ctr_b',
      organization_id: 'org_b',
      codigo: 'CTR-2026-000B',
      titulo: 'Contrato da empresa B',
      status: 'RASCUNHO',
      status_em: AGORA,
      criado_em: AGORA,
      atualizado_em: AGORA,
    });
    assert.throws(
      () =>
        db.run('UPDATE contrato_versoes SET contrato_id = ?, organization_id = ? WHERE id = ?', [
          'ctr_b',
          'org_b',
          'cvr_1',
        ]),
      /nao muda de contrato nem de empresa/,
      'a versão atravessava a fronteira levando escopo e observações',
    );
    assert.throws(
      () =>
        db.run('UPDATE contrato_versoes SET organization_id = ? WHERE id = ?', ['org_b', 'cvr_1']),
      /nao muda de contrato nem de empresa/,
    );
    db.close();
  });

  test('o id de quem enviou não reponta para outra pessoa', () => {
    const db = bancoBase();
    comContrato(db);
    congelar(db);
    enviar(db);
    inserir(db, 'users', {
      id: 'usr_flex2',
      escopo: 'FLEX',
      nome: 'Clara Comercial',
      email: 'clara@flex.test',
      senha_hash: 'h',
      criado_em: AGORA,
      atualizado_em: AGORA,
    });
    assert.throws(
      () =>
        db.run('UPDATE contrato_versoes SET enviada_por_user_id = ? WHERE id = ?', [
          'usr_flex2',
          'cvr_1',
        ]),
      /congelada e imutavel/,
      'ficava um registro que se contradiz: id de uma pessoa, nome de outra',
    );
    db.close();
  });
});

describe('014_contratos — REPLACE nas chaves que faltavam', () => {
  test('UPDATE OR REPLACE do código de contrato não apaga o outro contrato', () => {
    const db = bancoBase();
    contratoAtivo(db);
    inserir(db, 'contratos', {
      id: 'ctr_2',
      organization_id: 'org_a',
      codigo: 'CTR-2026-0002',
      titulo: 'Outro contrato',
      status: 'RASCUNHO',
      status_em: AGORA,
      criado_em: AGORA,
      atualizado_em: AGORA,
    });
    assert.throws(
      () =>
        db.run('UPDATE OR REPLACE contratos SET codigo = ? WHERE id = ?', [
          'CTR-2026-0001',
          'ctr_2',
        ]),
      /nao se substitui/,
      'a colisão de código apagava o contrato vigente com versões e aceites',
    );
    assert.equal(db.one<{ n: number }>('SELECT COUNT(*) AS n FROM aceites')?.n, 1);
    assert.equal(db.one<{ n: number }>('SELECT COUNT(*) AS n FROM contratos')?.n, 2);
    db.close();
  });

  test('UPDATE OR REPLACE de aceite não troca a evidência da mesma pessoa', () => {
    const db = bancoBase();
    contratoAtivo(db);
    inserir(db, 'users', {
      id: 'usr_a2',
      escopo: 'CLIENTE',
      nome: 'Segunda Pessoa',
      email: 'segunda@org_a.test',
      senha_hash: 'h',
      criado_em: AGORA,
      atualizado_em: AGORA,
    });
    inserir(db, 'memberships', {
      id: 'mbr_usr_a2',
      user_id: 'usr_a2',
      organization_id: 'org_a',
      role_id: 'rol_cli_admin',
      criado_em: AGORA,
      atualizado_em: AGORA,
    });
    aceitar(db, {
      id: 'ace_2',
      user_id: 'usr_a2',
      usuario_nome: 'Segunda Pessoa',
      usuario_email: 'segunda@org_a.test',
    });
    assert.throws(
      () => db.run('UPDATE OR REPLACE aceites SET user_id = ? WHERE id = ?', ['usr_a', 'ace_2']),
      /nao se substitui|nao se reescreve/,
    );
    assert.equal(db.one<{ n: number }>('SELECT COUNT(*) AS n FROM aceites')?.n, 2);
    db.close();
  });
});
