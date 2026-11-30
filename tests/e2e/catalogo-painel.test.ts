/**
 * Ponta a ponta da configuração do catálogo de documentos (tarefa 3.7b, seções
 * 4.4, 6.6 e 8).
 *
 * `tests/documentos/catalogo.test.ts` já cobre a regra, com 53 testes:
 * validação, chave imutável, travas de desativação, declassificação e trilha.
 * O que se exercita aqui é a **costura** — o par cookie/campo de CSRF numa
 * Server Action de verdade, a sessão lida dos cookies, a permissão
 * `catalogo_documento.gerenciar`, a conversão de MB para bytes e a leitura que
 * a tela desenha (`visaoDoCatalogo`).
 *
 * Quatro casos valem mais que os outros:
 *
 *  - **`catalogo_documento.gerenciar` é a permissão**, não `documento.analisar`
 *    nem `lead.editar`: o comercial trabalha a fila inteira e não mexe na
 *    exigência — e a tela diz qual permissão falta;
 *  - **a sessão da Central não chega aqui**: cookie de cliente não é cookie de
 *    Painel, e a configuração é da Flex;
 *  - **o teto global é recusado em MB**, não em bytes. A frase canônica fala
 *    bytes porque é o que o envio confere; numa tela de configuração,
 *    "15728640" é jargão que ninguém verifica de cabeça;
 *  - **nada de dado de cliente atravessa a visão**: o uso de cada tipo é
 *    contagem, e o teste cobra que nenhuma razão social apareça no que a tela
 *    recebe.
 */
import { test, describe, before, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

// O banco precisa ser escolhido antes de qualquer import que leia a
// configuração. `NODE_ENV=test` junto: fora de `test`, `config.arquivoBanco`
// devolve o banco de **desenvolvimento**.
Object.assign(process.env, { NODE_ENV: 'test' });
const PASTA = mkdtempSync(join(tmpdir(), 'flex-e2e-catalogo-'));
process.env.DATABASE_FILE_TEST = join(PASTA, 'e2e-catalogo.sqlite');

import '../ajuda/next-falso.ts';
import { cookieGravado, prepararRequisicao } from '../ajuda/contexto-next.ts';

const { banco } = await import('../../lib/db/driver.ts');
const { aplicarMigracoes } = await import('../../lib/db/migrador.ts');
const { definirEscritor } = await import('../../lib/log.ts');
const { NOME_COOKIE } = await import('../../lib/auth/cookie.ts');
const { criarSessao } = await import('../../lib/auth/sessao.ts');
const { rotacionarCsrfParaSessao } = await import('../../lib/auth/servidor.ts');
const { contextoDaSessao } = await import('../../lib/tenant/contexto.ts');
const { CAMPO_CATALOGO, CAIXA_MARCADA } = await import('../../lib/documentos/estados-catalogo.ts');
const { ACAO_CATALOGO } = await import('../../lib/documentos/catalogo.ts');
const { visaoDoCatalogo } = await import('../../lib/documentos/visao-catalogo.ts');
const acoes = await import('../../app/admin/configuracoes/documentos/acoes.ts');

definirEscritor(() => {});

const COFRE = 'flex_csrf_painel';
const AGORA = new Date('2026-11-26T10:00:00.000Z').toISOString();
const MIB = 1024 * 1024;

type Operador = {
  cookies: Record<string, string>;
  userId: string;
  sessaoId: string;
};

before(() => {
  aplicarMigracoes(banco(), 'migrations');
});

beforeEach(() => {
  const db = banco();
  // Ordem importa: filha antes de mãe, por causa das chaves estrangeiras.
  for (const tabela of [
    'audit_log',
    'documento_acessos',
    'documento_versoes',
    'documentos',
    'lead_pendencias',
    'leads',
    'sessions',
    'memberships',
    'users',
    'organizations',
  ]) {
    db.run(`DELETE FROM ${tabela}`);
  }
  // O catálogo volta ao que a migração semeou: cada teste edita tipos, e a
  // tabela não é limpa (documento já enviado precisa continuar sabendo a que
  // exigência respondeu — não existe exclusão de tipo).
  db.run(`DELETE FROM tipos_documento WHERE id NOT LIKE 'tpd_%' OR id = 'tpd_novo'`);
  db.run(
    `UPDATE tipos_documento
        SET ativo = 1, sensivel = CASE chave
              WHEN 'CONTRATO_SOCIAL' THEN 1
              WHEN 'DOCUMENTO_REPRESENTANTE' THEN 1
              WHEN 'PROCURACAO' THEN 1
              WHEN 'BALANCO_PATRIMONIAL' THEN 1
              ELSE 0 END,
            multiplos = CASE WHEN chave IN ('PROCURACAO', 'OUTROS') THEN 1 ELSE 0 END,
            tamanho_maximo_bytes = NULL,
            validade_meses = NULL,
            atualizado_por_user_id = NULL,
            nome = CASE chave WHEN 'CARTAO_CNPJ'
              THEN 'Cartão CNPJ ou comprovante de inscrição e situação cadastral'
              ELSE nome END`,
  );
});

let sequencia = 0;

/** Operador do Painel com sessão e cofre de CSRF emitidos. */
function operador(sufixo: string, papel = 'rol_admin_master'): Operador {
  const db = banco();
  const userId = `usr_${sufixo}`;
  db.run(
    `INSERT INTO users (id, escopo, nome, email, senha_hash, criado_em, atualizado_em)
     VALUES (?, 'FLEX', ?, ?, 'h', ?, ?)`,
    [userId, `Operador ${sufixo}`, `${sufixo}@flex.test`, AGORA, AGORA],
  );
  db.run(
    `INSERT INTO memberships (id, user_id, organization_id, role_id, principal, criado_em, atualizado_em)
     VALUES (?, ?, NULL, ?, 1, ?, ?)`,
    [`mem_${sufixo}`, userId, papel, AGORA, AGORA],
  );

  const { token, sessao } = criarSessao(db, { userId, escopo: 'FLEX', organizationId: null });
  prepararRequisicao({ cookies: { [NOME_COOKIE.FLEX]: token } });
  rotacionarCsrfParaSessao('PAINEL', sessao.id);
  const cofre = cookieGravado(COFRE);
  assert.ok(cofre?.value, 'o cofre de CSRF da sessão não foi emitido');

  return {
    cookies: { [NOME_COOKIE.FLEX]: token, [COFRE]: cofre.value },
    userId,
    sessaoId: sessao.id,
  };
}

/** Contexto de leitura do operador, para chamar `visaoDoCatalogo` como a página. */
function contextoDe(op: Operador) {
  const sessao = banco().one<Record<string, unknown>>('SELECT * FROM sessions WHERE id = ?', [
    op.sessaoId,
  ]);
  assert.ok(sessao, 'a sessão do operador desapareceu');
  return contextoDaSessao(banco(), sessao as never);
}

function formulario(campos: Record<string, string | string[]>): FormData {
  const dados = new FormData();
  for (const [nome, valor] of Object.entries(campos)) {
    if (Array.isArray(valor)) for (const item of valor) dados.append(nome, item);
    else dados.set(nome, valor);
  }
  return dados;
}

type Estado = Record<string, unknown>;

type Chamada = {
  op: Operador;
  campos: Record<string, string | string[]>;
  csrf?: string | null;
};

async function chamar(
  acao: (anterior: Estado, dados: FormData) => Promise<unknown>,
  { op, campos, csrf }: Chamada,
): Promise<Estado> {
  prepararRequisicao({ cookies: op.cookies, ip: '203.0.113.9' });
  const token = csrf === null ? undefined : (csrf ?? op.cookies[COFRE]);
  return (await acao({}, formulario({ ...(token ? { _csrf: token } : {}), ...campos }))) as Estado;
}

const criar = (chamada: Chamada) => chamar(acoes.criarTipoDoCatalogo as never, chamada);
const editar = (chamada: Chamada) => chamar(acoes.editarTipoDoCatalogo as never, chamada);
const alternar = (chamada: Chamada) => chamar(acoes.alternarAtivacaoDoTipo as never, chamada);

/** Campos mínimos de um tipo novo, no formato que o formulário envia. */
function camposDeCriacao(
  extra: Record<string, string | string[]> = {},
): Record<string, string | string[]> {
  sequencia += 1;
  return {
    [CAMPO_CATALOGO.chave]: `BALANCO_${sequencia}`,
    [CAMPO_CATALOGO.nome]: 'Balanço patrimonial do último exercício',
    [CAMPO_CATALOGO.descricao]: '',
    [CAMPO_CATALOGO.obrigatoriedade]: 'OBRIGATORIO',
    [CAMPO_CATALOGO.condicao]: '',
    [CAMPO_CATALOGO.escopo]: 'EMPRESA',
    [CAMPO_CATALOGO.formatos]: ['application/pdf'],
    [CAMPO_CATALOGO.tamanho]: '',
    [CAMPO_CATALOGO.validade]: '',
    [CAMPO_CATALOGO.ordem]: '100',
    ...extra,
  };
}

/** Campos do formulário de edição, partindo do que está gravado. */
function camposDeEdicao(
  tipoId: string,
  extra: Record<string, string | string[]> = {},
): Record<string, string | string[]> {
  const tipo = banco().one<{
    chave: string;
    nome: string;
    descricao: string | null;
    obrigatoriedade: string;
    condicao: string | null;
    escopo: string;
    formatos_mime: string;
    tamanho_maximo_bytes: number | null;
    validade_meses: number | null;
    sensivel: number;
    multiplos: number;
    ordem: number;
  }>('SELECT * FROM tipos_documento WHERE id = ?', [tipoId]);
  assert.ok(tipo, `tipo ${tipoId} ausente`);

  return {
    [CAMPO_CATALOGO.tipo]: tipoId,
    [CAMPO_CATALOGO.chave]: tipo.chave,
    [CAMPO_CATALOGO.nome]: tipo.nome,
    [CAMPO_CATALOGO.descricao]: tipo.descricao ?? '',
    [CAMPO_CATALOGO.obrigatoriedade]: tipo.obrigatoriedade,
    [CAMPO_CATALOGO.condicao]: tipo.condicao ?? '',
    [CAMPO_CATALOGO.escopo]: tipo.escopo,
    [CAMPO_CATALOGO.formatos]: JSON.parse(tipo.formatos_mime) as string[],
    [CAMPO_CATALOGO.tamanho]:
      tipo.tamanho_maximo_bytes === null ? '' : String(tipo.tamanho_maximo_bytes / MIB),
    [CAMPO_CATALOGO.validade]:
      tipo.validade_meses === null ? '' : String(tipo.validade_meses),
    [CAMPO_CATALOGO.ordem]: String(tipo.ordem),
    ...(tipo.sensivel === 1 ? { [CAMPO_CATALOGO.sensivel]: CAIXA_MARCADA } : {}),
    ...(tipo.multiplos === 1 ? { [CAMPO_CATALOGO.multiplos]: CAIXA_MARCADA } : {}),
    ...extra,
  };
}

function tipoNoBanco(chaveOuId: string) {
  const linha = banco().one<{
    id: string;
    chave: string;
    nome: string;
    obrigatoriedade: string;
    condicao: string | null;
    formatos_mime: string;
    tamanho_maximo_bytes: number | null;
    validade_meses: number | null;
    sensivel: number;
    multiplos: number;
    ordem: number;
    ativo: number;
    atualizado_por_user_id: string | null;
  }>('SELECT * FROM tipos_documento WHERE id = ? OR chave = ?', [chaveOuId, chaveOuId]);
  return linha;
}

function trilha(acao: string) {
  return banco().query<{
    acao: string;
    entidade: string | null;
    entidade_id: string | null;
    organization_id: string | null;
    ator_user_id: string | null;
    campo: string | null;
    valor_anterior: string | null;
    valor_novo: string | null;
    detalhe: string | null;
  }>('SELECT * FROM audit_log WHERE acao = ? ORDER BY ocorrido_em ASC, id ASC', [acao]);
}

/** Uma empresa com um cadastro enviado, para plantar uso de um tipo. */
function empresaComLead(sufixo: string): { orgId: string; leadId: string } {
  const db = banco();
  sequencia += 1;
  const orgId = `org_${sufixo}`;
  const leadId = `lead_${sufixo}`;
  const cnpj = String(11222333000180 + sequencia);
  db.run(
    `INSERT INTO organizations (id, razao_social, cnpj, criado_em, atualizado_em)
     VALUES (?, ?, ?, ?, ?)`,
    [orgId, `${sufixo} Leilões Ltda`, cnpj, AGORA, AGORA],
  );
  db.run(
    `INSERT INTO leads
       (id, organization_id, protocolo, status, status_em, enviado_em,
        razao_social, cnpj, criado_em, atualizado_em)
     VALUES (?, ?, ?, 'EM_ANALISE', ?, ?, ?, ?, ?, ?)`,
    [
      leadId,
      orgId,
      `FX-${sufixo.toUpperCase()}`,
      AGORA,
      AGORA,
      `${sufixo} Leilões Ltda`,
      cnpj,
      AGORA,
      AGORA,
    ],
  );
  return { orgId, leadId };
}

/** Um dossiê de um tipo, com ou sem decisão na versão atual. */
function dossie(
  orgId: string,
  leadId: string | null,
  tipoId: string,
  opcoes: { decisao?: string | null; titulo?: string | null } = {},
): string {
  const db = banco();
  sequencia += 1;
  const documentoId = `doc_${sequencia}`;
  const versaoId = `dvs_${sequencia}`;
  db.run(
    `INSERT INTO documentos
       (id, organization_id, lead_id, tipo_documento_id, titulo, criado_em, atualizado_em)
     VALUES (?, ?, ?, ?, ?, ?, ?)`,
    [documentoId, orgId, leadId, tipoId, opcoes.titulo ?? null, AGORA, AGORA],
  );
  const decisao = opcoes.decisao ?? null;
  db.run(
    `INSERT INTO documento_versoes
       (id, organization_id, documento_id, numero, atual, nome_original, tipo_mime,
        tamanho_bytes, sha256, storage_chave, storage_adaptador, antivirus_status,
        antivirus_verificado_em, enviado_em, enviado_por_email, enviado_por_area,
        decisao, decidido_em, motivo)
     VALUES (?, ?, ?, 1, 1, 'arquivo.pdf', 'application/pdf', 20480, ?, ?, 'local', 'LIMPO',
             ?, ?, 'rep@cliente.test', 'CENTRAL', ?, ?, ?)`,
    [
      versaoId,
      orgId,
      documentoId,
      String(sequencia).padStart(64, 'c'),
      `${orgId}/${documentoId}/${versaoId}`,
      AGORA,
      AGORA,
      decisao,
      decisao ? AGORA : null,
      // O CHECK de `008` exige motivo em toda decisão que não é aprovação.
      decisao && decisao !== 'APROVADO' ? 'A cópia está ilegível na margem direita.' : null,
    ],
  );
  return documentoId;
}

/** Pedido de complementação vivo apontando para a chave do tipo. */
function pendenciaViva(orgId: string, leadId: string, chaveTipo: string): void {
  sequencia += 1;
  banco().run(
    `INSERT INTO lead_pendencias
       (id, organization_id, lead_id, tipo, referencia, descricao, status,
        criado_em, atualizado_em)
     VALUES (?, ?, ?, 'DOCUMENTO', ?, 'Anexe o documento pedido.', 'ABERTA', ?, ?)`,
    [`lpd_${sequencia}`, orgId, leadId, chaveTipo, AGORA, AGORA],
  );
}

// ---------------------------------------------------------------------------
// 1. Proteção da mutação
// ---------------------------------------------------------------------------

describe('proteção da configuração do catálogo', () => {
  test('sem o campo de CSRF, o tipo não é criado', async () => {
    const op = operador('ana');
    const campos = camposDeCriacao();

    const estado = await criar({ op, campos, csrf: null });

    assert.match(String(estado.erro), /\S/);
    assert.equal(estado.salvo, undefined);
    assert.equal(tipoNoBanco(String(campos[CAMPO_CATALOGO.chave])), null);
  });

  test('com token de outra sessão, a edição é recusada', async () => {
    const op = operador('bia');
    const outro = operador('cau');

    const estado = await editar({
      op,
      campos: camposDeEdicao('tpd_cartao_cnpj', { [CAMPO_CATALOGO.nome]: 'Nome trocado' }),
      csrf: outro.cookies[COFRE],
    });

    assert.match(String(estado.erro), /\S/);
    assert.equal(tipoNoBanco('tpd_cartao_cnpj')?.nome.startsWith('Cartão CNPJ'), true);
  });

  test('sem sessão de Painel, nada é configurado', async () => {
    const op = operador('dio');
    const semCookie: Operador = { ...op, cookies: { [COFRE]: op.cookies[COFRE]! } };

    const estado = await alternar({
      op: semCookie,
      campos: { [CAMPO_CATALOGO.tipo]: 'tpd_outros', [CAMPO_CATALOGO.ativo]: '0' },
    });

    assert.match(String(estado.erro), /sessão do Painel/i);
    assert.equal(tipoNoBanco('tpd_outros')?.ativo, 1);
  });

  test('sessão da Central não configura o catálogo da Flex', async () => {
    const db = banco();
    const { orgId } = empresaComLead('teta');
    db.run(
      `INSERT INTO users (id, escopo, nome, email, senha_hash, criado_em, atualizado_em)
       VALUES ('usr_cliente_teta', 'CLIENTE', 'Representante', 'rep.teta@cliente.test', 'h', ?, ?)`,
      [AGORA, AGORA],
    );
    db.run(
      `INSERT INTO memberships (id, user_id, organization_id, role_id, principal, criado_em, atualizado_em)
       VALUES ('mem_cliente_teta', 'usr_cliente_teta', ?, 'rol_cli_admin', 1, ?, ?)`,
      [orgId, AGORA, AGORA],
    );
    const { token } = criarSessao(db, {
      userId: 'usr_cliente_teta',
      escopo: 'CLIENTE',
      organizationId: orgId,
    });

    // O cookie é o da Central. `sessaoDaArea('PAINEL')` lê outro nome de
    // cookie, então nem chega a haver sessão — e a configuração é da Flex.
    prepararRequisicao({ cookies: { [NOME_COOKIE.CLIENTE]: token } });
    const estado = (await acoes.editarTipoDoCatalogo(
      {},
      formulario(camposDeEdicao('tpd_cartao_cnpj', { [CAMPO_CATALOGO.nome]: 'Nome do cliente' })),
    )) as Estado;

    assert.match(String(estado.erro), /sessão do Painel/i);
    assert.equal(tipoNoBanco('tpd_cartao_cnpj')?.nome.startsWith('Cartão CNPJ'), true);
  });

  test('o comercial trabalha a fila e não mexe na exigência', async () => {
    const op = operador('eva', 'rol_comercial');

    const estado = await editar({
      op,
      campos: camposDeEdicao('tpd_cartao_cnpj', {
        [CAMPO_CATALOGO.obrigatoriedade]: 'OPCIONAL',
      }),
    });

    assert.match(String(estado.erro), /configurar os documentos exigidos/i);
    assert.equal(tipoNoBanco('tpd_cartao_cnpj')?.obrigatoriedade, 'OBRIGATORIO');
    assert.equal(trilha(ACAO_CATALOGO.alterado).length, 0);
  });
});

// ---------------------------------------------------------------------------
// 2. Criação
// ---------------------------------------------------------------------------

describe('criar um tipo pela tela', () => {
  test('o tipo nasce ativo, na posição escolhida, com trilha', async () => {
    const op = operador('ana');
    const campos = camposDeCriacao({
      [CAMPO_CATALOGO.descricao]: 'Balanço assinado pelo contador.',
      [CAMPO_CATALOGO.sensivel]: CAIXA_MARCADA,
      [CAMPO_CATALOGO.formatos]: ['application/pdf', 'image/png'],
    });

    const estado = await criar({ op, campos });

    assert.equal(estado.salvo, true);
    assert.match(String(estado.criado), /^tpd_/);

    const gravado = tipoNoBanco(String(campos[CAMPO_CATALOGO.chave]));
    assert.ok(gravado);
    assert.equal(gravado.ativo, 1);
    assert.equal(gravado.ordem, 100);
    assert.equal(gravado.sensivel, 1);
    assert.equal(gravado.multiplos, 0);
    assert.deepEqual(JSON.parse(gravado.formatos_mime), ['application/pdf', 'image/png']);
    assert.equal(gravado.atualizado_por_user_id, op.userId);

    const eventos = trilha(ACAO_CATALOGO.criado);
    assert.equal(eventos.length > 0, true);
    assert.equal(eventos[0]!.entidade, 'tipos_documento');
    assert.equal(eventos[0]!.entidade_id, gravado.id);
    // Configuração da plataforma, não dado de cliente: evento sem tenant.
    assert.equal(eventos[0]!.organization_id, null);
    assert.equal(eventos[0]!.ator_user_id, op.userId);
    assert.match(String(eventos[0]!.detalhe), new RegExp(String(campos[CAMPO_CATALOGO.chave])));
  });

  test('identificador já usado volta no campo do identificador', async () => {
    const op = operador('ana');

    const estado = await criar({
      op,
      campos: camposDeCriacao({ [CAMPO_CATALOGO.chave]: 'CARTAO_CNPJ' }),
    });

    const campos = estado.campos as Record<string, string> | undefined;
    assert.match(String(campos?.[CAMPO_CATALOGO.chave]), /identificador/i);
    assert.equal(estado.salvo, undefined);
  });

  test('condicional sem dizer quando é exigido volta no campo da condição', async () => {
    const op = operador('ana');

    const estado = await criar({
      op,
      campos: camposDeCriacao({ [CAMPO_CATALOGO.obrigatoriedade]: 'CONDICIONAL' }),
    });

    const campos = estado.campos as Record<string, string> | undefined;
    assert.match(String(campos?.[CAMPO_CATALOGO.condicao]), /quando é exigido/i);
  });

  test('formato que a plataforma não sabe conferir é recusado no campo dos formatos', async () => {
    const op = operador('ana');

    const estado = await criar({
      op,
      campos: camposDeCriacao({ [CAMPO_CATALOGO.formatos]: ['image/gif'] }),
    });

    const campos = estado.campos as Record<string, string> | undefined;
    assert.match(String(campos?.[CAMPO_CATALOGO.formatos]), /conferir o conteúdo/i);
  });

  test('nenhum formato marcado é recusado no campo dos formatos', async () => {
    const op = operador('ana');
    const campos = camposDeCriacao();
    delete campos[CAMPO_CATALOGO.formatos];

    const estado = await criar({ op, campos });

    const porCampo = estado.campos as Record<string, string> | undefined;
    assert.match(String(porCampo?.[CAMPO_CATALOGO.formatos]), /formato/i);
  });

  test('o tamanho vem em MB e é gravado em bytes, aceitando vírgula', async () => {
    const op = operador('ana');
    const campos = camposDeCriacao({ [CAMPO_CATALOGO.tamanho]: '2,5' });

    const estado = await criar({ op, campos });

    assert.equal(estado.salvo, true);
    assert.equal(
      tipoNoBanco(String(campos[CAMPO_CATALOGO.chave]))?.tamanho_maximo_bytes,
      Math.round(2.5 * MIB),
    );
  });

  test('tamanho acima do limite da plataforma é recusado em MB, não em bytes', async () => {
    const op = operador('ana');

    const estado = await criar({
      op,
      campos: camposDeCriacao({ [CAMPO_CATALOGO.tamanho]: '500' }),
    });

    const campos = estado.campos as Record<string, string> | undefined;
    const mensagem = String(campos?.[CAMPO_CATALOGO.tamanho]);
    assert.match(mensagem, /limite da plataforma/i);
    assert.match(mensagem, /MB\)/);
    assert.doesNotMatch(mensagem, /bytes/i);
  });

  test('tamanho que não é número volta como erro do campo, sem chamar a regra', async () => {
    const op = operador('ana');

    const estado = await criar({
      op,
      campos: camposDeCriacao({ [CAMPO_CATALOGO.tamanho]: 'dois megas' }),
    });

    const campos = estado.campos as Record<string, string> | undefined;
    assert.match(String(campos?.[CAMPO_CATALOGO.tamanho]), /número maior que zero/i);
  });

  test('ordem em branco é cobrada: o tipo não nasce no topo em silêncio', async () => {
    const op = operador('ana');

    const estado = await criar({
      op,
      campos: camposDeCriacao({ [CAMPO_CATALOGO.ordem]: '' }),
    });

    const campos = estado.campos as Record<string, string> | undefined;
    assert.match(String(campos?.[CAMPO_CATALOGO.ordem]), /posição/i);
    assert.equal(estado.salvo, undefined);
  });
});

// ---------------------------------------------------------------------------
// 3. Edição
// ---------------------------------------------------------------------------

describe('editar um tipo pela tela', () => {
  test('o nome muda e a trilha guarda o valor anterior e o novo', async () => {
    const op = operador('ana');

    const estado = await editar({
      op,
      campos: camposDeEdicao('tpd_cartao_cnpj', {
        [CAMPO_CATALOGO.nome]: 'Comprovante de inscrição no CNPJ',
      }),
    });

    assert.equal(estado.salvo, true);
    assert.equal(tipoNoBanco('tpd_cartao_cnpj')?.nome, 'Comprovante de inscrição no CNPJ');

    const eventos = trilha(ACAO_CATALOGO.alterado).filter((e) => e.campo === 'nome');
    assert.equal(eventos.length, 1);
    assert.match(String(eventos[0]!.valor_anterior), /^Cartão CNPJ/);
    assert.equal(eventos[0]!.valor_novo, 'Comprovante de inscrição no CNPJ');
  });

  test('reenviar os mesmos valores não grava nem gera trilha', async () => {
    const op = operador('ana');

    const estado = await editar({ op, campos: camposDeEdicao('tpd_cartao_cnpj') });

    assert.equal(estado.semMudanca, true);
    assert.equal(estado.salvo, undefined);
    assert.equal(trilha(ACAO_CATALOGO.alterado).length, 0);
  });

  test('o identificador não muda, e a recusa cai no campo dele', async () => {
    const op = operador('ana');

    const estado = await editar({
      op,
      campos: camposDeEdicao('tpd_cartao_cnpj', { [CAMPO_CATALOGO.chave]: 'CARTAO_CNPJ_NOVO' }),
    });

    const campos = estado.campos as Record<string, string> | undefined;
    assert.match(String(campos?.[CAMPO_CATALOGO.chave]), /não muda/i);
    assert.equal(tipoNoBanco('tpd_cartao_cnpj')?.chave, 'CARTAO_CNPJ');
  });

  test('deixar de ser condicional apaga a condição', async () => {
    const op = operador('ana');

    const estado = await editar({
      op,
      campos: camposDeEdicao('tpd_procuracao', {
        [CAMPO_CATALOGO.obrigatoriedade]: 'OPCIONAL',
      }),
    });

    assert.equal(estado.salvo, true);
    assert.equal(tipoNoBanco('tpd_procuracao')?.condicao, null);
  });

  test('tirar a marca de restrito com arquivo guardado exige confirmação', async () => {
    const op = operador('ana');
    const { orgId, leadId } = empresaComLead('alfa');
    dossie(orgId, leadId, 'tpd_contrato_social', { decisao: 'APROVADO' });

    const semConfirmar = camposDeEdicao('tpd_contrato_social');
    delete semConfirmar[CAMPO_CATALOGO.sensivel];

    const recusa = await editar({ op, campos: semConfirmar });

    assert.equal(recusa.pedeConfirmacao, true);
    const campos = recusa.campos as Record<string, string> | undefined;
    assert.match(String(campos?.[CAMPO_CATALOGO.sensivel]), /confirme/i);
    assert.equal(tipoNoBanco('tpd_contrato_social')?.sensivel, 1);

    const aceito = await editar({
      op,
      campos: {
        ...semConfirmar,
        [CAMPO_CATALOGO.confirmarDeclassificacao]: CAIXA_MARCADA,
      },
    });

    assert.equal(aceito.salvo, true);
    assert.equal(tipoNoBanco('tpd_contrato_social')?.sensivel, 0);
  });

  test('desligar "vários arquivos" com dossiê titulado volta no campo dele', async () => {
    const op = operador('ana');
    const { orgId, leadId } = empresaComLead('beta');
    dossie(orgId, leadId, 'tpd_procuracao', {
      decisao: 'APROVADO',
      titulo: 'Procuração do segundo sócio',
    });

    const campos = camposDeEdicao('tpd_procuracao');
    delete campos[CAMPO_CATALOGO.multiplos];

    const estado = await editar({ op, campos });

    const porCampo = estado.campos as Record<string, string> | undefined;
    assert.match(String(porCampo?.[CAMPO_CATALOGO.multiplos]), /mais de um arquivo/i);
    assert.equal(tipoNoBanco('tpd_procuracao')?.multiplos, 1);
  });

  test('editar não mexe em `ativo`: nem liga o desativado, nem desliga o ativo', async () => {
    const op = operador('ana');

    // O formulário de edição não tem caixa de "ativo" — quem liga e desliga é
    // a outra ação. Se a borda passasse a ler esse campo, toda edição
    // desativaria o tipo em silêncio, e nenhum outro teste veria.
    const ativo = await editar({
      op,
      campos: camposDeEdicao('tpd_cartao_cnpj', { [CAMPO_CATALOGO.nome]: 'Cartão CNPJ (Receita)' }),
    });
    assert.equal(ativo.salvo, true);
    assert.equal(tipoNoBanco('tpd_cartao_cnpj')?.ativo, 1);

    banco().run("UPDATE tipos_documento SET ativo = 0 WHERE id = 'tpd_outros'");
    const inativo = await editar({
      op,
      campos: camposDeEdicao('tpd_outros', { [CAMPO_CATALOGO.nome]: 'Outros documentos' }),
    });
    assert.equal(inativo.salvo, true);
    assert.equal(tipoNoBanco('tpd_outros')?.ativo, 0);
  });

  test('o teto de tamanho sobrevive à ida e volta por MB', async () => {
    const op = operador('ana');
    // 12.944.671 bytes não cai na grade de duas casas de MB: a tela mostra
    // 12,35 e reenviar isso gravaria 12.949.914. A tela não manda o campo
    // quando ninguém o tocou, e a borda preserva o campo ausente.
    const bytes = 12944671;
    banco().run('UPDATE tipos_documento SET tamanho_maximo_bytes = ? WHERE id = ?', [
      bytes,
      'tpd_outros',
    ]);

    const campos = camposDeEdicao('tpd_outros');
    delete campos[CAMPO_CATALOGO.tamanho];

    const estado = await editar({ op, campos });

    assert.equal(estado.semMudanca, true);
    assert.equal(tipoNoBanco('tpd_outros')?.tamanho_maximo_bytes, bytes);
  });

  test('campo de tamanho vazio apaga o teto próprio; ausente preserva', async () => {
    const op = operador('ana');
    banco().run('UPDATE tipos_documento SET tamanho_maximo_bytes = ? WHERE id = ?', [
      5 * MIB,
      'tpd_outros',
    ]);

    const preservou = await editar({
      op,
      campos: (() => {
        const c = camposDeEdicao('tpd_outros');
        delete c[CAMPO_CATALOGO.tamanho];
        return c;
      })(),
    });
    assert.equal(preservou.semMudanca, true);
    assert.equal(tipoNoBanco('tpd_outros')?.tamanho_maximo_bytes, 5 * MIB);

    const apagou = await editar({
      op,
      campos: camposDeEdicao('tpd_outros', { [CAMPO_CATALOGO.tamanho]: '' }),
    });
    assert.equal(apagou.salvo, true);
    assert.equal(tipoNoBanco('tpd_outros')?.tamanho_maximo_bytes, null);
  });

  test('tipo que já não existe volta como mensagem geral, não como erro de campo', async () => {
    const op = operador('ana');

    const estado = await editar({
      op,
      campos: {
        ...camposDeEdicao('tpd_cartao_cnpj'),
        [CAMPO_CATALOGO.tipo]: 'tpd_inexistente',
      },
    });

    assert.match(String(estado.erro), /não existe/i);
    assert.equal(estado.campos, undefined);
  });
});

// ---------------------------------------------------------------------------
// 4. Desativar e reativar
// ---------------------------------------------------------------------------

describe('desativar e reativar um tipo', () => {
  test('tipo sem uso é desativado e reativado, preservando o resto', async () => {
    const op = operador('ana');

    const desativado = await alternar({
      op,
      campos: { [CAMPO_CATALOGO.tipo]: 'tpd_outros', [CAMPO_CATALOGO.ativo]: '0' },
    });
    assert.equal(desativado.salvo, true);
    const depois = tipoNoBanco('tpd_outros');
    assert.equal(depois?.ativo, 0);
    // A convenção de "campo ausente preserva" é o que faz um formulário de um
    // botão não zerar o resto da linha.
    assert.equal(depois?.multiplos, 1);
    assert.equal(depois?.ordem, 90);

    const reativado = await alternar({
      op,
      campos: { [CAMPO_CATALOGO.tipo]: 'tpd_outros', [CAMPO_CATALOGO.ativo]: CAIXA_MARCADA },
    });
    assert.equal(reativado.salvo, true);
    assert.equal(tipoNoBanco('tpd_outros')?.ativo, 1);
  });

  test('pedido vivo com um interessado trava a desativação, como mensagem geral', async () => {
    const op = operador('ana');
    const { orgId, leadId } = empresaComLead('gama');
    pendenciaViva(orgId, leadId, 'CARTAO_CNPJ');

    const estado = await alternar({
      op,
      campos: { [CAMPO_CATALOGO.tipo]: 'tpd_cartao_cnpj', [CAMPO_CATALOGO.ativo]: '0' },
    });

    assert.match(String(estado.erro), /pedido deste documento em aberto/i);
    assert.equal(estado.campos, undefined);
    assert.equal(tipoNoBanco('tpd_cartao_cnpj')?.ativo, 1);
  });

  test('arquivo esperando decisão trava a desativação', async () => {
    const op = operador('ana');
    const { orgId, leadId } = empresaComLead('delta');
    dossie(orgId, leadId, 'tpd_comprovante_endereco', { decisao: null });

    const estado = await alternar({
      op,
      campos: { [CAMPO_CATALOGO.tipo]: 'tpd_comprovante_endereco', [CAMPO_CATALOGO.ativo]: '0' },
    });

    assert.match(String(estado.erro), /esperando análise ou reenvio/i);
    assert.equal(tipoNoBanco('tpd_comprovante_endereco')?.ativo, 1);
  });

  test('pedido que não diz se ativa ou desativa é recusado', async () => {
    const op = operador('ana');

    const estado = await alternar({
      op,
      campos: { [CAMPO_CATALOGO.tipo]: 'tpd_outros', [CAMPO_CATALOGO.ativo]: 'talvez' },
    });

    assert.match(String(estado.erro), /ativar ou desativar/i);
    assert.equal(tipoNoBanco('tpd_outros')?.ativo, 1);
  });
});

// ---------------------------------------------------------------------------
// 5. A leitura que a tela desenha
// ---------------------------------------------------------------------------

describe('visão do catálogo', () => {
  test('o inativo vem junto, e a ordem é a configurada', () => {
    const op = operador('ana');
    banco().run("UPDATE tipos_documento SET ativo = 0 WHERE chave = 'OUTROS'");

    const visao = visaoDoCatalogo(banco(), contextoDe(op));

    assert.equal(visao.tipos.length >= 6, true);
    const ordens = visao.tipos.map((t) => t.ordem);
    assert.deepEqual([...ordens].sort((a, b) => a - b), ordens);
    assert.equal(visao.tipos.find((t) => t.chave === 'OUTROS')?.ativo, false);
    assert.equal(visao.resumo.inativos, 1);
  });

  test('sem teto próprio, a tela mostra o limite da plataforma e diz que é dele', () => {
    const op = operador('ana');

    const visao = visaoDoCatalogo(banco(), contextoDe(op));
    const tipo = visao.tipos.find((t) => t.chave === 'CARTAO_CNPJ');

    assert.equal(tipo?.tamanhoMaximoBytes, null);
    assert.match(String(tipo?.rotuloTamanho), /limite da plataforma/i);
    assert.equal(visao.tetoGlobalMiB > 0, true);
  });

  test('a trava da desativação chega pronta, com a contagem', () => {
    const op = operador('ana');
    const { orgId, leadId } = empresaComLead('epsilon');
    pendenciaViva(orgId, leadId, 'CARTAO_CNPJ');
    dossie(orgId, leadId, 'tpd_comprovante_endereco', { decisao: 'RECUSADO' });

    const visao = visaoDoCatalogo(banco(), contextoDe(op));

    const comPedido = visao.tipos.find((t) => t.chave === 'CARTAO_CNPJ');
    assert.match(String(comPedido?.travaDesativar), /1 pedido deste documento em aberto/i);

    const comArquivo = visao.tipos.find((t) => t.chave === 'COMPROVANTE_ENDERECO');
    assert.match(String(comArquivo?.travaDesativar), /1 arquivo deste tipo esperando/i);

    const livre = visao.tipos.find((t) => t.chave === 'OUTROS');
    assert.equal(livre?.travaDesativar, null);
  });

  test('a trava de "vários arquivos" e a confirmação de declassificação chegam prontas', () => {
    const op = operador('ana');
    const { orgId, leadId } = empresaComLead('zeta');
    dossie(orgId, leadId, 'tpd_procuracao', {
      decisao: 'APROVADO',
      titulo: 'Procuração do segundo sócio',
    });

    const visao = visaoDoCatalogo(banco(), contextoDe(op));
    const procuracao = visao.tipos.find((t) => t.chave === 'PROCURACAO');

    assert.match(String(procuracao?.travaMultiplos), /título próprio/i);
    assert.equal(procuracao?.exigeConfirmacaoDeclassificacao, true);

    const semArquivo = visao.tipos.find((t) => t.chave === 'CONTRATO_SOCIAL');
    assert.equal(semArquivo?.travaMultiplos, null);
    assert.equal(semArquivo?.exigeConfirmacaoDeclassificacao, false);
  });

  test('a ordem sugerida cai depois do último tipo', () => {
    const op = operador('ana');

    const visao = visaoDoCatalogo(banco(), contextoDe(op));
    const maior = Math.max(...visao.tipos.map((t) => t.ordem));

    assert.equal(visao.ordemSugerida, maior + 10);
  });

  test('nenhum dado de empresa atravessa: o uso é contagem', () => {
    const op = operador('ana');
    const { orgId, leadId } = empresaComLead('eta');
    dossie(orgId, leadId, 'tpd_outros', { decisao: 'APROVADO', titulo: 'Ata da assembleia' });

    const visao = visaoDoCatalogo(banco(), contextoDe(op));
    const serializada = JSON.stringify(visao);

    assert.equal(visao.tipos.find((t) => t.chave === 'OUTROS')?.uso.dossies, 1);
    assert.doesNotMatch(serializada, /Leilões Ltda/);
    assert.doesNotMatch(serializada, /Ata da assembleia/);
    assert.doesNotMatch(serializada, new RegExp(orgId));
  });

  test('quem não configura não lê o catálogo com uso', () => {
    const op = operador('eva', 'rol_comercial');

    assert.throws(() => visaoDoCatalogo(banco(), contextoDe(op)), /permiss/i);
  });
});

/**
 * O prazo de validade pela tela (tarefa B-7.11).
 *
 * A coluna `tipos_documento.validade_meses` existe desde a migração `108`, mas
 * só se preenchia por migração ou seed: a automação `documento.validade` nascia
 * sem nada a avisar. O que estes casos cobram é a ponta inteira — o campo do
 * formulário chega à coluna, o branco apaga, o lixo é recusado sem gravar, e a
 * automação passa a avisar **por causa** do que foi configurado na tela.
 */
describe('prazo de validade pela tela', () => {
  const documentosComValidade = async (hoje: string) =>
    (await import('../../lib/automacoes/regras.ts')).documentosComValidade(banco(), hoje);

  test('o prazo digitado na tela chega à coluna e volta para a visão', async () => {
    const op = operador('ana');

    const estado = await editar({
      op,
      campos: camposDeEdicao('tpd_cartao_cnpj', { [CAMPO_CATALOGO.validade]: '12' }),
    });

    assert.equal(estado.salvo, true, JSON.stringify(estado));
    assert.equal(tipoNoBanco('tpd_cartao_cnpj')!.validade_meses, 12);

    const visao = visaoDoCatalogo(banco(), contextoDe(op));
    const cartao = visao.tipos.find((t) => t.id === 'tpd_cartao_cnpj');
    assert.equal(cartao?.validadeMeses, 12);
    assert.equal(cartao?.rotuloValidade, 'Vence em 12 meses');
  });

  test('campo em branco apaga o prazo: o documento volta a não vencer', async () => {
    const op = operador('ana');
    banco().run("UPDATE tipos_documento SET validade_meses = 6 WHERE id = 'tpd_cartao_cnpj'");

    const estado = await editar({
      op,
      campos: camposDeEdicao('tpd_cartao_cnpj', { [CAMPO_CATALOGO.validade]: '' }),
    });

    assert.equal(estado.salvo, true, JSON.stringify(estado));
    assert.equal(tipoNoBanco('tpd_cartao_cnpj')!.validade_meses, null);
    assert.equal(
      visaoDoCatalogo(banco(), contextoDe(op)).tipos.find((t) => t.id === 'tpd_cartao_cnpj')
        ?.rotuloValidade,
      'Não vence',
    );
  });

  test('prazo que não é mês inteiro é recusado no campo, sem gravar', async () => {
    const op = operador('ana');
    banco().run("UPDATE tipos_documento SET validade_meses = 6 WHERE id = 'tpd_cartao_cnpj'");

    // '1e3' e '0x10' são inteiros para `Number`, e nenhum é um número de
    // meses digitado por gente: o campo recusa os dois pela forma.
    for (const digitado of ['12,5', '12.5', '0', '-3', 'doze', '1e3', '0x10', '+12']) {
      const estado = await editar({
        op,
        campos: camposDeEdicao('tpd_cartao_cnpj', { [CAMPO_CATALOGO.validade]: digitado }),
      });
      const campos = estado.campos as Record<string, string> | undefined;
      assert.match(
        String(campos?.[CAMPO_CATALOGO.validade]),
        /meses/,
        `"${digitado}" tinha de ser recusado no campo do prazo`,
      );
      assert.equal(
        tipoNoBanco('tpd_cartao_cnpj')!.validade_meses,
        6,
        `"${digitado}" não pode mexer no prazo gravado`,
      );
    }
  });

  test('o prazo acima da faixa é recusado com a frase do campo', async () => {
    const op = operador('ana');

    const estado = await editar({
      op,
      campos: camposDeEdicao('tpd_cartao_cnpj', { [CAMPO_CATALOGO.validade]: '601' }),
    });

    const campos = estado.campos as Record<string, string> | undefined;
    assert.match(String(campos?.[CAMPO_CATALOGO.validade]), /600/);
    assert.equal(tipoNoBanco('tpd_cartao_cnpj')!.validade_meses, null);
  });

  test('tipo criado pela tela com prazo nasce com o prazo', async () => {
    const op = operador('ana');

    const campos = camposDeCriacao({ [CAMPO_CATALOGO.validade]: '24' });
    const estado = await criar({ op, campos });

    assert.equal(estado.salvo, true, JSON.stringify(estado));
    assert.equal(tipoNoBanco(String(campos[CAMPO_CATALOGO.chave]))!.validade_meses, 24);
  });

  test('a automação avisa o vencimento de um tipo configurado pela tela', async () => {
    const op = operador('ana');
    const { orgId, leadId } = empresaComLead('val');
    // Documento aprovado em 26/11/2026, no tipo que a tela vai configurar.
    dossie(orgId, leadId, 'tpd_cartao_cnpj', { decisao: 'APROVADO' });

    // Sem prazo configurado não há o que avisar: é o estado em que a automação
    // nasceu, e o motivo desta tarefa.
    assert.deepEqual(await documentosComValidade('2027-01-10'), []);

    const estado = await editar({
      op,
      campos: camposDeEdicao('tpd_cartao_cnpj', { [CAMPO_CATALOGO.validade]: '1' }),
    });
    assert.equal(estado.salvo, true, JSON.stringify(estado));

    // Aprovado em 26/11 + 1 mês = 26/12/2026. Em 10/01/2027 já venceu.
    const avisos = await documentosComValidade('2027-01-10');
    assert.equal(avisos.length, 1);
    assert.equal(avisos[0]?.automacao, 'documento.validade');
    assert.equal(avisos[0]?.tipo, 'documento.vencido');
    assert.equal(avisos[0]?.janela, 'vencido:2026-12-26');
    assert.equal(avisos[0]?.organizationId, orgId, 'o aviso nasce na empresa do documento');

    // E o aviso para de existir quando a configuração volta a "não vence".
    await editar({
      op,
      campos: camposDeEdicao('tpd_cartao_cnpj', { [CAMPO_CATALOGO.validade]: '' }),
    });
    assert.deepEqual(await documentosComValidade('2027-01-10'), []);
  });

  test('quem não configura o catálogo não muda o prazo pela tela', async () => {
    const op = operador('eva', 'rol_comercial');
    banco().run("UPDATE tipos_documento SET validade_meses = 6 WHERE id = 'tpd_cartao_cnpj'");

    const estado = await editar({
      op,
      campos: camposDeEdicao('tpd_cartao_cnpj', { [CAMPO_CATALOGO.validade]: '36' }),
    });

    assert.match(String(estado.erro), /permiss/i);
    assert.equal(tipoNoBanco('tpd_cartao_cnpj')!.validade_meses, 6);
  });
});
