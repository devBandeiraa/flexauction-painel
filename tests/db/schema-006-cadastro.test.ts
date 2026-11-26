/**
 * Migração 006_cadastro — o schema do cadastro público.
 *
 * O que estes testes cobram não é "a tabela existe", e sim as regras que o
 * banco precisa garantir sozinho, porque são as que sobrevivem a qualquer
 * defeito de aplicação: cadastro enviado sempre tem protocolo, "não sei
 * informar" não convive com valor, resposta vazia não entra, e a lista de
 * status do CHECK é a mesma de `lib/dominio/lead-status.ts` (D-006).
 */
import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { bancoMigrado } from '../ajuda/banco.ts';
import type { Banco } from '../../lib/db/driver.ts';
import { STATUS_LEAD } from '../../lib/dominio/lead-status.ts';
import { TABELAS_MULTI_TENANT } from '../../lib/db/repositorio.ts';

const AGORA = '2026-11-25T12:00:00.000Z';

/** Banco migrado com uma organização e um representante prontos. */
function bancoComEmpresa(): Banco {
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
  return db;
}

type Campos = Record<string, string | number | null | undefined>;

function inserirLead(db: Banco, extra: Campos = {}): string {
  const base: Campos = {
    id: 'led_1',
    organization_id: 'org_a',
    status: 'RASCUNHO',
    status_em: AGORA,
    representante_user_id: 'usr_a',
    razao_social: 'Alfa Leilões Ltda',
    cnpj: '11111111000191',
    criado_em: AGORA,
    atualizado_em: AGORA,
    ...extra,
  };
  const nomes = Object.keys(base).filter((n) => base[n] !== undefined);
  db.run(
    `INSERT INTO leads (${nomes.join(', ')}) VALUES (${nomes.map(() => '?').join(', ')})`,
    nomes.map((n) => base[n] ?? null),
  );
  return String(base.id);
}

function colunas(db: Banco, tabela: string): string[] {
  return db
    .query<{ name: string }>('SELECT name FROM pragma_table_info(?)', [tabela])
    .map((l) => l.name);
}

describe('migração 006_cadastro — leads', () => {
  test('as tabelas do cadastro existem', () => {
    const db = bancoMigrado();
    const existentes = db
      .query<{ name: string }>("SELECT name FROM sqlite_master WHERE type = 'table'")
      .map((l) => l.name);
    for (const tabela of [
      'leads',
      'lead_contatos',
      'lead_respostas_questionario',
      'cadastro_rascunhos',
      'lead_pendencias',
      'consentimentos',
    ]) {
      assert.ok(existentes.includes(tabela), `falta a tabela ${tabela}`);
    }
    db.close();
  });

  test('o lead cobre os campos da seção 4.3', () => {
    const db = bancoMigrado();
    const nomes = colunas(db, 'leads');
    for (const esperada of [
      'razao_social',
      'nome_fantasia',
      'cnpj',
      'inscricao_estadual',
      'inscricao_municipal',
      'situacao_cadastral',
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
      'representante_cpf',
      'representante_cargo',
      'representante_poderes',
      'protocolo',
      'status',
      'enviado_em',
    ]) {
      assert.ok(nomes.includes(esperada), `falta a coluna ${esperada}`);
    }
    db.close();
  });

  test('o CHECK de status é exatamente a lista canônica de D-006', () => {
    const db = bancoComEmpresa();
    // Todo status canônico é aceito pelo banco.
    for (const [i, status] of STATUS_LEAD.entries()) {
      const enviado = status === 'RASCUNHO' ? {} : { enviado_em: AGORA, protocolo: `FLX-${i}` };
      // `PERDIDO` exige motivo desde 009_crm.sql (seção 6.2: registrar motivo
      // de perda). O gatilho que cobra isso tem teste próprio em
      // schema-009-crm; aqui o motivo entra só para o status caber no banco.
      const perda = status === 'PERDIDO' ? { motivo_perda_id: 'mpd_outro' } : {};
      inserirLead(db, { id: `led_${i}`, status, ...enviado, ...perda });
      // Fecha o lead para não bater no índice de "um cadastro aberto por
      // organização" na iteração seguinte.
      db.run('UPDATE leads SET excluido_em = ? WHERE id = ?', [AGORA, `led_${i}`]);
    }
    assert.equal(db.query('SELECT 1 FROM leads').length, STATUS_LEAD.length);

    // E nada além dela.
    assert.throws(() => inserirLead(db, { id: 'led_x', status: 'INVENTADO' }), /CHECK/i);
    db.close();
  });

  test('o texto do CHECK não tem status que o código desconheça', () => {
    const sql = readFileSync('migrations/006_cadastro.sql', 'utf8');
    const bloco = /status\s+TEXT NOT NULL DEFAULT 'RASCUNHO'\s*CHECK \(status IN \(([^)]*)\)\)/s.exec(
      sql,
    );
    assert.ok(bloco, 'não achei o CHECK de status na migração');
    const noSql = [...(bloco[1] ?? '').matchAll(/'([A-Z_]+)'/g)].map((m) => m[1]).sort();
    assert.deepEqual(
      noSql,
      [...STATUS_LEAD].sort(),
      'a lista do banco e a de lib/dominio/lead-status.ts divergiram',
    );
  });

  test('cadastro enviado exige protocolo e data de envio', () => {
    const db = bancoComEmpresa();
    assert.throws(
      () => inserirLead(db, { status: 'ENVIADO', enviado_em: AGORA }),
      /CHECK/i,
      'enviado sem protocolo passou',
    );
    assert.throws(
      () => inserirLead(db, { status: 'ENVIADO', protocolo: 'FLX-1' }),
      /CHECK/i,
      'enviado sem data de envio passou',
    );
    inserirLead(db, { status: 'ENVIADO', enviado_em: AGORA, protocolo: 'FLX-1' });
    db.close();
  });

  test('rascunho não carrega protocolo: protocolo é efeito do envio', () => {
    const db = bancoComEmpresa();
    assert.throws(() => inserirLead(db, { protocolo: 'FLX-1' }), /CHECK/i);
    db.close();
  });

  test('o protocolo é único entre cadastros', () => {
    const db = bancoComEmpresa();
    db.run(
      `INSERT INTO organizations (id, razao_social, criado_em, atualizado_em)
       VALUES ('org_b', 'Beta', ?, ?)`,
      [AGORA, AGORA],
    );
    inserirLead(db, { status: 'ENVIADO', enviado_em: AGORA, protocolo: 'FLX-2026-000001' });
    assert.throws(
      () =>
        inserirLead(db, {
          id: 'led_2',
          organization_id: 'org_b',
          status: 'ENVIADO',
          enviado_em: AGORA,
          protocolo: 'FLX-2026-000001',
        }),
      /UNIQUE/i,
    );
    db.close();
  });

  test('uma empresa tem um cadastro aberto por vez, e pode recomeçar depois de fechado', () => {
    const db = bancoComEmpresa();
    inserirLead(db);
    assert.throws(() => inserirLead(db, { id: 'led_2' }), /UNIQUE/i, 'dois rascunhos abertos');

    // O motivo de perda acompanha o status desde 009_crm.sql.
    db.run(
      "UPDATE leads SET status = 'PERDIDO', enviado_em = ?, protocolo = 'FLX-1', " +
        "motivo_perda_id = 'mpd_outro' WHERE id = 'led_1'",
      [AGORA],
    );
    inserirLead(db, { id: 'led_2' });
    assert.equal(db.query('SELECT 1 FROM leads').length, 2);
    db.close();
  });

  test('o cadastro sobrevive à saída do representante, e morre com a organização', () => {
    const db = bancoComEmpresa();
    inserirLead(db);

    db.run("DELETE FROM users WHERE id = 'usr_a'");
    const lead = db.one<{ representante_user_id: string | null }>(
      "SELECT representante_user_id FROM leads WHERE id = 'led_1'",
    );
    assert.equal(lead?.representante_user_id, null, 'o vínculo com a pessoa é solto');

    db.run("DELETE FROM organizations WHERE id = 'org_a'");
    assert.equal(db.query('SELECT 1 FROM leads').length, 0, 'o cadastro segue a organização');
    db.close();
  });

  test('UF fora de duas letras é recusada', () => {
    const db = bancoComEmpresa();
    assert.throws(() => inserirLead(db, { uf: 'Paraná' }), /CHECK/i);
    inserirLead(db, { uf: 'PR' });
    db.close();
  });

  test('situação cadastral começa em NAO_CONSULTADA e não aceita valor inventado', () => {
    const db = bancoComEmpresa();
    inserirLead(db);
    const lead = db.one<{ situacao_cadastral: string; origem: string }>(
      "SELECT situacao_cadastral, origem FROM leads WHERE id = 'led_1'",
    );
    assert.equal(lead?.situacao_cadastral, 'NAO_CONSULTADA');
    assert.equal(lead?.origem, 'CADASTRO_PUBLICO');
    assert.throws(
      () => db.run("UPDATE leads SET situacao_cadastral = 'TALVEZ' WHERE id = 'led_1'"),
      /CHECK/i,
    );
    db.close();
  });
});

describe('migração 006_cadastro — contatos por função', () => {
  test('cada função aparece uma vez, e OUTRO repete', () => {
    const db = bancoComEmpresa();
    inserirLead(db);
    const inserir = (id: string, tipo: string) =>
      db.run(
        `INSERT INTO lead_contatos (id, organization_id, lead_id, tipo, nome, criado_em, atualizado_em)
         VALUES (?, 'org_a', 'led_1', ?, 'Contato', ?, ?)`,
        [id, tipo, AGORA, AGORA],
      );

    inserir('ctt_1', 'FINANCEIRO');
    assert.throws(() => inserir('ctt_2', 'FINANCEIRO'), /UNIQUE/i);
    inserir('ctt_3', 'TECNICO');
    inserir('ctt_4', 'OUTRO');
    inserir('ctt_5', 'OUTRO');
    assert.equal(db.query('SELECT 1 FROM lead_contatos').length, 4);
    db.close();
  });

  test('contato excluído libera a função para um novo', () => {
    const db = bancoComEmpresa();
    inserirLead(db);
    db.run(
      `INSERT INTO lead_contatos (id, organization_id, lead_id, tipo, nome, criado_em, atualizado_em)
       VALUES ('ctt_1', 'org_a', 'led_1', 'FINANCEIRO', 'Antigo', ?, ?)`,
      [AGORA, AGORA],
    );
    db.run("UPDATE lead_contatos SET excluido_em = ? WHERE id = 'ctt_1'", [AGORA]);
    db.run(
      `INSERT INTO lead_contatos (id, organization_id, lead_id, tipo, nome, criado_em, atualizado_em)
       VALUES ('ctt_2', 'org_a', 'led_1', 'FINANCEIRO', 'Novo', ?, ?)`,
      [AGORA, AGORA],
    );
    assert.equal(db.query('SELECT 1 FROM lead_contatos').length, 2);
    db.close();
  });

  test('função inventada é recusada', () => {
    const db = bancoComEmpresa();
    inserirLead(db);
    assert.throws(
      () =>
        db.run(
          `INSERT INTO lead_contatos (id, organization_id, lead_id, tipo, nome, criado_em, atualizado_em)
           VALUES ('ctt_1', 'org_a', 'led_1', 'PORTEIRO', 'X', ?, ?)`,
          [AGORA, AGORA],
        ),
      /CHECK/i,
    );
    db.close();
  });
});

describe('migração 006_cadastro — questionário', () => {
  function responder(db: Banco, campos: Record<string, string | number | null>) {
    const base: Record<string, string | number | null> = {
      id: 'qst_1',
      organization_id: 'org_a',
      lead_id: 'led_1',
      pergunta: 'usuarios_simultaneos',
      respondido_em: AGORA,
      atualizado_em: AGORA,
      ...campos,
    };
    const nomes = Object.keys(base);
    db.run(
      `INSERT INTO lead_respostas_questionario (${nomes.join(', ')})
       VALUES (${nomes.map(() => '?').join(', ')})`,
      nomes.map((n) => base[n] ?? null),
    );
  }

  test('as formas que a seção 4.5 admite são todas gravaveis', () => {
    const db = bancoComEmpresa();
    inserirLead(db);
    responder(db, { id: 'qst_n', pergunta: 'usuarios_sistema', valor_numero: 40 });
    responder(db, { id: 'qst_f', pergunta: 'acessos_mensais', valor_faixa: '10k_50k' });
    responder(db, { id: 'qst_b', pergunta: 'migracao_dados', valor_booleano: 1, valor_texto: 'ERP antigo' });
    responder(db, { id: 'qst_o', pergunta: 'integracoes', valor_opcoes: '["ERP","WHATSAPP"]' });
    responder(db, { id: 'qst_t', pergunta: 'necessidades_especiais', valor_texto: 'picos sazonais' });
    responder(db, { id: 'qst_s', pergunta: 'lances_por_mes', nao_sei: 1 });
    assert.equal(db.query('SELECT 1 FROM lead_respostas_questionario').length, 6);
    db.close();
  });

  test('"não sei informar" não convive com valor', () => {
    const db = bancoComEmpresa();
    inserirLead(db);
    assert.throws(() => responder(db, { nao_sei: 1, valor_numero: 10 }), /CHECK/i);
    assert.throws(() => responder(db, { nao_sei: 1, valor_texto: 'uns 10' }), /CHECK/i);
    db.close();
  });

  test('resposta sem valor algum e sem "não sei" é recusada', () => {
    const db = bancoComEmpresa();
    inserirLead(db);
    assert.throws(() => responder(db, {}), /CHECK/i);
    db.close();
  });

  test('número negativo é recusado', () => {
    const db = bancoComEmpresa();
    inserirLead(db);
    assert.throws(() => responder(db, { valor_numero: -1 }), /CHECK/i);
    responder(db, { valor_numero: 0 });
    db.close();
  });

  test('a mesma pergunta não se responde duas vezes no mesmo cadastro', () => {
    const db = bancoComEmpresa();
    inserirLead(db);
    responder(db, { valor_numero: 10 });
    assert.throws(() => responder(db, { id: 'qst_2', valor_numero: 20 }), /UNIQUE/i);
    db.close();
  });

  test('as respostas vão embora com o cadastro', () => {
    const db = bancoComEmpresa();
    inserirLead(db);
    responder(db, { valor_numero: 10 });
    db.run("DELETE FROM leads WHERE id = 'led_1'");
    assert.equal(db.query('SELECT 1 FROM lead_respostas_questionario').length, 0);
    db.close();
  });
});

describe('migração 006_cadastro — rascunho e pendências', () => {
  test('um rascunho por cadastro', () => {
    const db = bancoComEmpresa();
    inserirLead(db);
    const inserir = (id: string) =>
      db.run(
        `INSERT INTO cadastro_rascunhos (id, organization_id, lead_id, etapa_atual, criado_em, atualizado_em)
         VALUES (?, 'org_a', 'led_1', 'empresa', ?, ?)`,
        [id, AGORA, AGORA],
      );
    inserir('rsc_1');
    assert.throws(() => inserir('rsc_2'), /UNIQUE/i);

    const linha = db.one<{ dados: string; etapas_concluidas: string }>(
      "SELECT dados, etapas_concluidas FROM cadastro_rascunhos WHERE id = 'rsc_1'",
    );
    assert.equal(linha?.dados, '{}', 'rascunho novo começa vazio, não nulo');
    assert.equal(linha?.etapas_concluidas, '[]');
    db.close();
  });

  test('pendência nasce aberta e separa o texto do interessado da nota interna', () => {
    const db = bancoComEmpresa();
    inserirLead(db);
    db.run(
      `INSERT INTO lead_pendencias
         (id, organization_id, lead_id, tipo, descricao, nota_interna, criado_em, atualizado_em)
       VALUES ('pnd_1', 'org_a', 'led_1', 'DOCUMENTO', 'Envie o contrato social consolidado.',
               'Sócio divergente da Receita', ?, ?)`,
      [AGORA, AGORA],
    );
    const p = db.one<{ status: string; descricao: string; nota_interna: string }>(
      "SELECT status, descricao, nota_interna FROM lead_pendencias WHERE id = 'pnd_1'",
    );
    assert.equal(p?.status, 'ABERTA');
    assert.match(p?.descricao ?? '', /contrato social/);
    assert.match(p?.nota_interna ?? '', /Receita/);
    db.close();
  });

  test('pendência resolvida sem data de resolução é recusada', () => {
    const db = bancoComEmpresa();
    inserirLead(db);
    db.run(
      `INSERT INTO lead_pendencias (id, organization_id, lead_id, tipo, descricao, criado_em, atualizado_em)
       VALUES ('pnd_1', 'org_a', 'led_1', 'DADO', 'Confirme a inscrição estadual.', ?, ?)`,
      [AGORA, AGORA],
    );
    assert.throws(
      () => db.run("UPDATE lead_pendencias SET status = 'RESOLVIDA' WHERE id = 'pnd_1'"),
      /CHECK/i,
    );
    db.run("UPDATE lead_pendencias SET status = 'RESOLVIDA', resolvida_em = ? WHERE id = 'pnd_1'", [
      AGORA,
    ]);
    db.close();
  });
});

describe('migração 006_cadastro — evidência de consentimento', () => {
  test('o consentimento guarda versão, hora e origem, e sobrevive ao usuário', () => {
    const db = bancoComEmpresa();
    inserirLead(db);
    db.run(
      `INSERT INTO consentimentos
         (id, organization_id, user_id, email, documento, versao, aceito_em,
          origem_ip, origem_user_agent, origem_area, lead_id, criado_em)
       VALUES ('cns_1', 'org_a', 'usr_a', 'ana@alfa.test', 'AVISO_CADASTRO', '2026-11-25.1', ?,
               '203.0.113.7', 'Mozilla/5.0', 'PUBLICO', 'led_1', ?)`,
      [AGORA, AGORA],
    );
    db.run("DELETE FROM users WHERE id = 'usr_a'");
    const c = db.one<{ user_id: string | null; email: string; versao: string }>(
      "SELECT user_id, email, versao FROM consentimentos WHERE id = 'cns_1'",
    );
    assert.equal(c?.user_id, null);
    assert.equal(c?.email, 'ana@alfa.test', 'a evidência continua identificando quem consentiu');
    assert.equal(c?.versao, '2026-11-25.1');
    db.close();
  });

  test('documento e área fora do domínio são recusados', () => {
    const db = bancoComEmpresa();
    const inserir = (id: string, documento: string, area: string) =>
      db.run(
        `INSERT INTO consentimentos (id, email, documento, versao, aceito_em, origem_area, criado_em)
         VALUES (?, 'ana@alfa.test', ?, 'v1', ?, ?, ?)`,
        [id, documento, AGORA, area, AGORA],
      );
    assert.throws(() => inserir('cns_x', 'QUALQUER_COISA', 'PUBLICO'), /CHECK/i);
    assert.throws(() => inserir('cns_y', 'TERMOS_USO', 'OUTRO_LUGAR'), /CHECK/i);
    inserir('cns_ok', 'TERMOS_USO', 'CENTRAL');
    db.close();
  });
});

describe('migração 006_cadastro — isolamento', () => {
  test('toda tabela nova com organization_id está registrada na guarda', () => {
    const db = bancoMigrado();
    const tabelas = db
      .query<{ name: string }>(
        "SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%'",
      )
      .map((l) => l.name);

    for (const tabela of tabelas) {
      if (!colunas(db, tabela).includes('organization_id')) continue;
      assert.ok(
        TABELAS_MULTI_TENANT[tabela],
        `a tabela ${tabela} tem organization_id e não está em TABELAS_MULTI_TENANT`,
      );
      assert.equal(TABELAS_MULTI_TENANT[tabela], 'organization_id');
    }
    db.close();
  });

  test('toda tabela do cadastro carrega a coluna de tenant', () => {
    const db = bancoMigrado();
    for (const tabela of [
      'leads',
      'lead_contatos',
      'lead_respostas_questionario',
      'cadastro_rascunhos',
      'lead_pendencias',
      'consentimentos',
    ]) {
      assert.ok(
        colunas(db, tabela).includes('organization_id'),
        `${tabela} precisa de organization_id para ser filtrável por empresa`,
      );
    }
    db.close();
  });
});
