/**
 * Migração 008_documentos — catálogo, dossiê, versões e acessos.
 *
 * O que estes testes cobram são as regras que o banco precisa garantir sozinho,
 * porque sobrevivem a qualquer defeito de aplicação: recusa sem motivo não
 * entra, duas versões atuais do mesmo dossiê não existem, chave de
 * armazenamento não pode parecer URL nem travessia de caminho, e a lista de
 * decisões do CHECK é a mesma de `lib/dominio/documentos.ts`.
 */
import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { bancoMigrado } from '../ajuda/banco.ts';
import type { Banco } from '../../lib/db/driver.ts';
import {
  DECISOES_DOCUMENTO,
  STATUS_ANTIVIRUS,
  OBRIGATORIEDADES,
  ACOES_ACESSO,
  TIPOS_DOCUMENTO_INICIAIS,
  FORMATOS_MIME_PADRAO,
} from '../../lib/dominio/documentos.ts';
import { TABELAS_MULTI_TENANT } from '../../lib/db/repositorio.ts';

const AGORA = '2026-11-25T12:00:00.000Z';
const SHA = 'a'.repeat(64);

function bancoComDossie(): Banco {
  const db = bancoMigrado();
  db.run(
    `INSERT INTO organizations (id, razao_social, cnpj, criado_em, atualizado_em)
     VALUES ('org_a', 'Alfa Leilões Ltda', '11111111000191', ?, ?)`,
    [AGORA, AGORA],
  );
  db.run(
    `INSERT INTO users (id, escopo, nome, email, senha_hash, criado_em, atualizado_em)
     VALUES ('usr_a', 'CLIENTE', 'Ana', 'ana@alfa.test', 'h', ?, ?)`,
    [AGORA, AGORA],
  );
  db.run(
    `INSERT INTO documentos (id, organization_id, tipo_documento_id, criado_em, atualizado_em)
     VALUES ('doc_1', 'org_a', 'tpd_cartao_cnpj', ?, ?)`,
    [AGORA, AGORA],
  );
  return db;
}

type Campos = Record<string, string | number | null | undefined>;

function inserirVersao(db: Banco, extra: Campos = {}): string {
  const base: Campos = {
    id: 'dvs_1',
    organization_id: 'org_a',
    documento_id: 'doc_1',
    numero: 1,
    atual: 1,
    nome_original: 'cartao-cnpj.pdf',
    tipo_mime: 'application/pdf',
    tamanho_bytes: 1024,
    sha256: SHA,
    storage_chave: 'org_a/doc_1/1-cartao.pdf',
    storage_adaptador: 'local',
    enviado_em: AGORA,
    enviado_por_user_id: 'usr_a',
    enviado_por_email: 'ana@alfa.test',
    ...extra,
  };
  const nomes = Object.keys(base).filter((n) => base[n] !== undefined);
  db.run(
    `INSERT INTO documento_versoes (${nomes.join(', ')})
     VALUES (${nomes.map(() => '?').join(', ')})`,
    nomes.map((n) => base[n] ?? null),
  );
  return String(base.id);
}

function colunas(db: Banco, tabela: string): string[] {
  return db
    .query<{ name: string }>('SELECT name FROM pragma_table_info(?)', [tabela])
    .map((l) => l.name);
}

describe('migração 008_documentos — catálogo de tipos', () => {
  test('as quatro tabelas existem', () => {
    const db = bancoMigrado();
    const existentes = db
      .query<{ name: string }>("SELECT name FROM sqlite_master WHERE type = 'table'")
      .map((l) => l.name);
    for (const tabela of ['tipos_documento', 'documentos', 'documento_versoes', 'documento_acessos']) {
      assert.ok(existentes.includes(tabela), `falta a tabela ${tabela}`);
    }
    db.close();
  });

  test('o catálogo nasce com os seis tipos da seção 4.4', () => {
    const db = bancoMigrado();
    const chaves = db
      .query<{ chave: string }>('SELECT chave FROM tipos_documento ORDER BY ordem')
      .map((l) => l.chave);
    assert.deepEqual(chaves, [...TIPOS_DOCUMENTO_INICIAIS]);
    db.close();
  });

  test('o catálogo é da Flex e não tem tenant', () => {
    const db = bancoMigrado();
    assert.ok(
      !colunas(db, 'tipos_documento').includes('organization_id'),
      'tipos_documento é catálogo único da Flex; coluna de tenant aqui criaria lista por empresa',
    );
    assert.equal(TABELAS_MULTI_TENANT['tipos_documento'], undefined);
    db.close();
  });

  test('cartão CNPJ e contrato social nascem obrigatórios; os condicionais dizem quando se aplicam', () => {
    const db = bancoMigrado();
    const tipos = db.query<{ chave: string; obrigatoriedade: string; condicao: string | null }>(
      'SELECT chave, obrigatoriedade, condicao FROM tipos_documento',
    );
    const por = (chave: string) => tipos.find((t) => t.chave === chave)!;
    assert.equal(por('CARTAO_CNPJ').obrigatoriedade, 'OBRIGATORIO');
    assert.equal(por('CONTRATO_SOCIAL').obrigatoriedade, 'OBRIGATORIO');
    for (const t of tipos.filter((t) => t.obrigatoriedade === 'CONDICIONAL')) {
      assert.ok(t.condicao && t.condicao.length > 0, `${t.chave} é condicional sem dizer quando`);
    }
    db.close();
  });

  test('condicional sem condição é recusado pelo banco', () => {
    const db = bancoMigrado();
    assert.throws(
      () =>
        db.run(
          `INSERT INTO tipos_documento (id, chave, nome, obrigatoriedade, criado_em, atualizado_em)
           VALUES ('tpd_x', 'NOVO', 'Novo', 'CONDICIONAL', ?, ?)`,
          [AGORA, AGORA],
        ),
      /CHECK/i,
    );
    db.close();
  });

  test('a obrigatoriedade aceita só as faixas do código', () => {
    const db = bancoMigrado();
    for (const [i, faixa] of OBRIGATORIEDADES.entries()) {
      db.run(
        `INSERT INTO tipos_documento (id, chave, nome, obrigatoriedade, condicao, criado_em, atualizado_em)
         VALUES (?, ?, 'Tipo', ?, 'quando aplicável', ?, ?)`,
        [`tpd_f${i}`, `FAIXA_${i}`, faixa, AGORA, AGORA],
      );
    }
    assert.throws(
      () =>
        db.run(
          `INSERT INTO tipos_documento (id, chave, nome, obrigatoriedade, condicao, criado_em, atualizado_em)
           VALUES ('tpd_z', 'INVENTADA', 'Tipo', 'TALVEZ', 'x', ?, ?)`,
          [AGORA, AGORA],
        ),
      /CHECK/i,
    );
    db.close();
  });

  test('os formatos padrão do catálogo são os da seção 4.4', () => {
    const db = bancoMigrado();
    const linha = db.one<{ formatos_mime: string }>(
      "SELECT formatos_mime FROM tipos_documento WHERE chave = 'CARTAO_CNPJ'",
    );
    assert.deepEqual(JSON.parse(linha!.formatos_mime).sort(), [...FORMATOS_MIME_PADRAO].sort());
    db.close();
  });

  test('tamanho máximo tem de ser positivo quando informado', () => {
    const db = bancoMigrado();
    assert.throws(
      () =>
        db.run("UPDATE tipos_documento SET tamanho_maximo_bytes = 0 WHERE chave = 'CARTAO_CNPJ'"),
      /CHECK/i,
    );
    db.run("UPDATE tipos_documento SET tamanho_maximo_bytes = 1 WHERE chave = 'CARTAO_CNPJ'");
    db.close();
  });
});

describe('migração 008_documentos — dossiê', () => {
  test('tipo do catálogo em uso não pode ser apagado', () => {
    const db = bancoComDossie();
    assert.throws(
      () => db.run("DELETE FROM tipos_documento WHERE id = 'tpd_cartao_cnpj'"),
      /FOREIGN KEY|constraint/i,
    );
    db.close();
  });

  test('um dossiê por empresa, tipo e título', () => {
    const db = bancoComDossie();
    // Segundo dossiê do mesmo tipo sem título: recusado.
    assert.throws(
      () =>
        db.run(
          `INSERT INTO documentos (id, organization_id, tipo_documento_id, criado_em, atualizado_em)
           VALUES ('doc_2', 'org_a', 'tpd_cartao_cnpj', ?, ?)`,
          [AGORA, AGORA],
        ),
      /UNIQUE/i,
    );
    // Com título distinto, passa — é assim que procuração de dois
    // representantes coexiste.
    db.run(
      `INSERT INTO documentos (id, organization_id, tipo_documento_id, titulo, criado_em, atualizado_em)
       VALUES ('doc_3', 'org_a', 'tpd_procuracao', 'Maria', ?, ?)`,
      [AGORA, AGORA],
    );
    db.run(
      `INSERT INTO documentos (id, organization_id, tipo_documento_id, titulo, criado_em, atualizado_em)
       VALUES ('doc_4', 'org_a', 'tpd_procuracao', 'João', ?, ?)`,
      [AGORA, AGORA],
    );
    assert.throws(
      () =>
        db.run(
          `INSERT INTO documentos (id, organization_id, tipo_documento_id, titulo, criado_em, atualizado_em)
           VALUES ('doc_5', 'org_a', 'tpd_procuracao', 'João', ?, ?)`,
          [AGORA, AGORA],
        ),
      /UNIQUE/i,
    );
    db.close();
  });

  test('empresa diferente tem dossiê próprio do mesmo tipo', () => {
    const db = bancoComDossie();
    db.run(
      `INSERT INTO organizations (id, razao_social, cnpj, criado_em, atualizado_em)
       VALUES ('org_b', 'Beta Leilões', '22222222000181', ?, ?)`,
      [AGORA, AGORA],
    );
    db.run(
      `INSERT INTO documentos (id, organization_id, tipo_documento_id, criado_em, atualizado_em)
       VALUES ('doc_b', 'org_b', 'tpd_cartao_cnpj', ?, ?)`,
      [AGORA, AGORA],
    );
    assert.equal(db.query('SELECT 1 FROM documentos').length, 2);
    db.close();
  });

  test('dossiê excluído libera o lugar para outro do mesmo tipo', () => {
    const db = bancoComDossie();
    db.run("UPDATE documentos SET excluido_em = ? WHERE id = 'doc_1'", [AGORA]);
    db.run(
      `INSERT INTO documentos (id, organization_id, tipo_documento_id, criado_em, atualizado_em)
       VALUES ('doc_2', 'org_a', 'tpd_cartao_cnpj', ?, ?)`,
      [AGORA, AGORA],
    );
    db.close();
  });
});

describe('migração 008_documentos — versões', () => {
  test('os metadados exigidos pela seção 4.4 existem', () => {
    const db = bancoMigrado();
    const nomes = colunas(db, 'documento_versoes');
    for (const esperada of [
      'nome_original',
      'tipo_mime',
      'tamanho_bytes',
      'enviado_em',
      'enviado_por_user_id',
      'enviado_por_email',
      'decisao',
      'motivo',
      'numero',
      'antivirus_status',
      'storage_chave',
    ]) {
      assert.ok(nomes.includes(esperada), `falta a coluna ${esperada}`);
    }
    db.close();
  });

  test('só uma versão atual por dossiê', () => {
    const db = bancoComDossie();
    inserirVersao(db);
    assert.throws(() => inserirVersao(db, { id: 'dvs_2', numero: 2 }), /UNIQUE/i);
    // Rebaixar a anterior libera a nova — é o caminho da substituição.
    db.run("UPDATE documento_versoes SET atual = 0 WHERE id = 'dvs_1'");
    inserirVersao(db, { id: 'dvs_2', numero: 2, storage_chave: 'org_a/doc_1/2-cartao.pdf' });
    assert.equal(
      db.query("SELECT 1 FROM documento_versoes WHERE atual = 1 AND documento_id = 'doc_1'").length,
      1,
    );
    db.close();
  });

  test('número de versão não repete no mesmo dossiê', () => {
    const db = bancoComDossie();
    inserirVersao(db);
    db.run("UPDATE documento_versoes SET atual = 0 WHERE id = 'dvs_1'");
    assert.throws(
      () => inserirVersao(db, { id: 'dvs_2', numero: 1, storage_chave: 'outra/chave.pdf' }),
      /UNIQUE/i,
    );
    db.close();
  });

  test('a mesma chave de armazenamento não serve a duas versões', () => {
    const db = bancoComDossie();
    inserirVersao(db);
    db.run("UPDATE documento_versoes SET atual = 0 WHERE id = 'dvs_1'");
    assert.throws(() => inserirVersao(db, { id: 'dvs_2', numero: 2 }), /UNIQUE/i);
    db.close();
  });

  test('recusa e reenvio exigem motivo; aprovação não', () => {
    const db = bancoComDossie();
    const decidida = (extra: Campos) => ({
      decidido_em: AGORA,
      decidido_por_user_id: 'usr_a',
      ...extra,
    });

    assert.throws(
      () => inserirVersao(db, decidida({ decisao: 'RECUSADO' })),
      /CHECK/i,
      'recusa sem motivo não é recusa: o interessado não saberia o que corrigir',
    );
    assert.throws(
      () => inserirVersao(db, decidida({ decisao: 'REENVIAR', motivo: '   ' })),
      /CHECK/i,
    );
    inserirVersao(db, decidida({ decisao: 'APROVADO' }));
    db.close();
  });

  test('decisão e data de decisão andam juntas', () => {
    const db = bancoComDossie();
    assert.throws(() => inserirVersao(db, { decisao: 'APROVADO' }), /CHECK/i);
    assert.throws(() => inserirVersao(db, { decidido_em: AGORA }), /CHECK/i);
    db.close();
  });

  test('motivo sem decisão não entra', () => {
    const db = bancoComDossie();
    assert.throws(() => inserirVersao(db, { motivo: 'borrado' }), /CHECK/i);
    db.close();
  });

  test('as decisões aceitas são exatamente as do código', () => {
    const db = bancoComDossie();
    for (const [i, decisao] of DECISOES_DOCUMENTO.entries()) {
      db.run("UPDATE documento_versoes SET atual = 0 WHERE documento_id = 'doc_1'");
      inserirVersao(db, {
        id: `dvs_d${i}`,
        numero: i + 1,
        storage_chave: `org_a/doc_1/${i + 1}.pdf`,
        decisao,
        decidido_em: AGORA,
        motivo: 'motivo',
      });
    }
    db.run("UPDATE documento_versoes SET atual = 0 WHERE documento_id = 'doc_1'");
    assert.throws(
      () =>
        inserirVersao(db, {
          id: 'dvs_x',
          numero: 99,
          storage_chave: 'org_a/doc_1/99.pdf',
          decisao: 'TALVEZ',
          decidido_em: AGORA,
          motivo: 'm',
        }),
      /CHECK/i,
    );
    db.close();
  });

  test('o texto do CHECK de decisão não tem valor que o código desconheça', () => {
    const sql = readFileSync('migrations/008_documentos.sql', 'utf8');
    const bloco = /decisao\s+TEXT CHECK \(decisao IS NULL OR decisao IN\s*\(([^)]*)\)\)/s.exec(sql);
    assert.ok(bloco, 'não achei o CHECK de decisao na migração');
    const noSql = [...(bloco[1] ?? '').matchAll(/'([A-Z_]+)'/g)].map((m) => m[1]).sort();
    assert.deepEqual(noSql, [...DECISOES_DOCUMENTO].sort());
  });

  test('o CHECK de antivírus é a lista do código', () => {
    const sql = readFileSync('migrations/008_documentos.sql', 'utf8');
    const bloco = /CHECK \(antivirus_status IN\s*\n?\s*\(([^)]*)\)\)/s.exec(sql);
    assert.ok(bloco, 'não achei o CHECK de antivirus_status');
    const noSql = [...(bloco[1] ?? '').matchAll(/'([A-Z_]+)'/g)].map((m) => m[1]).sort();
    assert.deepEqual(noSql, [...STATUS_ANTIVIRUS].sort());
  });

  test('varredura concluída exige data da varredura', () => {
    const db = bancoComDossie();
    assert.throws(() => inserirVersao(db, { antivirus_status: 'LIMPO' }), /CHECK/i);
    inserirVersao(db, { antivirus_status: 'LIMPO', antivirus_verificado_em: AGORA });
    db.close();
  });

  test('chave de armazenamento não pode ser URL nem subir de pasta', () => {
    const db = bancoComDossie();
    assert.throws(
      () => inserirVersao(db, { storage_chave: 'https://bucket.exemplo/doc.pdf' }),
      /CHECK/i,
      'documento não se serve por URL pública (seção 8)',
    );
    assert.throws(() => inserirVersao(db, { storage_chave: '../../etc/passwd' }), /CHECK/i);
    assert.throws(() => inserirVersao(db, { storage_chave: '  ' }), /CHECK/i);
    db.close();
  });

  test('tamanho e impressão digital não aceitam valor degenerado', () => {
    const db = bancoComDossie();
    assert.throws(() => inserirVersao(db, { tamanho_bytes: 0 }), /CHECK/i);
    assert.throws(() => inserirVersao(db, { sha256: 'curto' }), /CHECK/i);
    assert.throws(() => inserirVersao(db, { numero: 0 }), /CHECK/i);
    db.close();
  });

  test('versão segue o dossiê quando ele é apagado de verdade', () => {
    const db = bancoComDossie();
    inserirVersao(db);
    db.run("DELETE FROM documentos WHERE id = 'doc_1'");
    assert.equal(db.query('SELECT 1 FROM documento_versoes').length, 0);
    db.close();
  });
});

describe('migração 008_documentos — registro de acesso', () => {
  function inserirAcesso(db: Banco, extra: Campos = {}): void {
    const base: Campos = {
      id: 'dac_1',
      organization_id: 'org_a',
      documento_id: 'doc_1',
      versao_id: 'dvs_1',
      acao: 'DOWNLOAD',
      user_id: 'usr_a',
      user_email: 'ana@alfa.test',
      area: 'CENTRAL',
      ocorrido_em: AGORA,
      ...extra,
    };
    const nomes = Object.keys(base).filter((n) => base[n] !== undefined);
    db.run(
      `INSERT INTO documento_acessos (${nomes.join(', ')})
       VALUES (${nomes.map(() => '?').join(', ')})`,
      nomes.map((n) => base[n] ?? null),
    );
  }

  test('as ações aceitas são exatamente as do código', () => {
    const db = bancoComDossie();
    inserirVersao(db);
    for (const [i, acao] of ACOES_ACESSO.entries()) {
      const extra: Campos = { id: `dac_${i}`, acao };
      if (acao === 'ACESSO_RECUSADO') extra.motivo = 'link expirado';
      if (acao === 'LINK_EMITIDO') extra.link_expira_em = AGORA;
      inserirAcesso(db, extra);
    }
    assert.throws(() => inserirAcesso(db, { id: 'dac_x', acao: 'ESPIADA' }), /CHECK/i);
    db.close();
  });

  test('recusa de acesso exige motivo e link emitido exige validade', () => {
    const db = bancoComDossie();
    inserirVersao(db);
    assert.throws(() => inserirAcesso(db, { acao: 'ACESSO_RECUSADO' }), /CHECK/i);
    assert.throws(() => inserirAcesso(db, { acao: 'LINK_EMITIDO' }), /CHECK/i);
    db.close();
  });

  test('o acesso fica no tenant do documento, não no de quem acessou', () => {
    const db = bancoComDossie();
    inserirVersao(db);
    // Pessoa da Flex, que não pertence a organização nenhuma.
    db.run(
      `INSERT INTO users (id, escopo, nome, email, senha_hash, criado_em, atualizado_em)
       VALUES ('usr_flex', 'FLEX', 'Carla', 'carla@flexauction.test', 'h', ?, ?)`,
      [AGORA, AGORA],
    );
    inserirAcesso(db, {
      id: 'dac_flex',
      user_id: 'usr_flex',
      user_email: 'carla@flexauction.test',
      area: 'PAINEL',
    });
    const linha = db.one<{ organization_id: string }>(
      "SELECT organization_id FROM documento_acessos WHERE id = 'dac_flex'",
    );
    assert.equal(
      linha!.organization_id,
      'org_a',
      'a pergunta "quem viu meu documento" é feita no tenant do documento',
    );
    db.close();
  });

  test('o registro de acesso sobrevive à saída da pessoa', () => {
    const db = bancoComDossie();
    inserirVersao(db);
    inserirAcesso(db);
    db.run("DELETE FROM users WHERE id = 'usr_a'");
    const linha = db.one<{ user_id: string | null; user_email: string }>(
      "SELECT user_id, user_email FROM documento_acessos WHERE id = 'dac_1'",
    );
    assert.equal(linha!.user_id, null);
    assert.equal(linha!.user_email, 'ana@alfa.test', 'trilha que perde o autor não é trilha');
    db.close();
  });
});

describe('migração 008_documentos — isolamento', () => {
  test('dossiê, versão e acesso carregam a coluna de tenant e estão na guarda', () => {
    const db = bancoMigrado();
    for (const tabela of ['documentos', 'documento_versoes', 'documento_acessos']) {
      assert.ok(colunas(db, tabela).includes('organization_id'), `${tabela} sem organization_id`);
      assert.equal(TABELAS_MULTI_TENANT[tabela], 'organization_id');
    }
    db.close();
  });
});
