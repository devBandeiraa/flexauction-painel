/**
 * Ponta a ponta da análise documental na ficha do interessado (tarefa 3.6b,
 * seções 4.4, 6.2, 6.6 e 8).
 *
 * `tests/documentos/analise.test.ts` já cobre a regra: decisão, motivo,
 * pendência, trilha e os seis motivos de recusa. O que se exercita aqui é a
 * **costura** — o par cookie/campo de CSRF numa Server Action de verdade, a
 * sessão lida dos cookies, a permissão `documento.analisar` no porteiro, a
 * organização resolvida pelo lead e a leitura que a tela desenha
 * (`visaoDaAnalise`).
 *
 * Quatro casos valem mais que os outros:
 *
 *  - **documento sensível não sai para quem não pode abri-lo.** Cinco dos seis
 *    tipos do catálogo inicial são sensíveis, e a seção 6.6 reserva a leitura a
 *    quem tem `documento.sensivel.ler`. O teste cobra que nem o nome do arquivo
 *    chegue à visão;
 *  - **a organização não vem do formulário.** O corpo é do navegador: o teste
 *    planta o campo e cobra que ele não mude nada (D-100);
 *  - **versão de outra empresa não é decidida**, mesmo com id correto no corpo;
 *  - **`documento.analisar` é a permissão da decisão**, não `lead.editar`: quem
 *    só edita lead não decide, e a tela diz o que falta.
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
const PASTA = mkdtempSync(join(tmpdir(), 'flex-e2e-analise-'));
process.env.DATABASE_FILE_TEST = join(PASTA, 'e2e-analise.sqlite');

import '../ajuda/next-falso.ts';
import { cookieGravado, prepararRequisicao } from '../ajuda/contexto-next.ts';

const { banco } = await import('../../lib/db/driver.ts');
const { aplicarMigracoes } = await import('../../lib/db/migrador.ts');
const { definirEscritor } = await import('../../lib/log.ts');
const { NOME_COOKIE } = await import('../../lib/auth/cookie.ts');
const { criarSessao } = await import('../../lib/auth/sessao.ts');
const { rotacionarCsrfParaSessao } = await import('../../lib/auth/servidor.ts');
const { contextoDaSessao } = await import('../../lib/tenant/contexto.ts');
const { CAMPO_ANALISE } = await import('../../lib/documentos/estados-analise.ts');
const { ACAO_ANALISE } = await import('../../lib/documentos/analise.ts');
const { visaoDaAnalise } = await import('../../lib/documentos/visao-analise.ts');
const { organizacaoDoDocumento } = await import('../../lib/documentos/acesso.ts');
const acoes = await import('../../app/admin/interessados/acoes.ts');

definirEscritor(() => {});

const COFRE = 'flex_csrf_painel';
const AGORA = new Date('2026-11-26T10:00:00.000Z').toISOString();
const MOTIVO = 'A cópia está cortada na margem direita e o número do CNPJ não aparece inteiro.';

type Operador = {
  cookies: Record<string, string>;
  userId: string;
  sessaoId: string;
  token: string;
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
    'lead_origens',
    'lead_atribuicoes',
    'lead_interacoes',
    'leads',
    'sessions',
    'memberships',
    'users',
    'organizations',
  ]) {
    db.run(`DELETE FROM ${tabela}`);
  }
});

let sequencia = 0;
function cnpjDeTeste(): string {
  sequencia += 1;
  return String(11222333000180 + sequencia);
}

/** Uma empresa com cadastro aberto. */
function empresaComLead(sufixo: string, status = 'EM_ANALISE'): { orgId: string; leadId: string } {
  const db = banco();
  const orgId = `org_${sufixo}`;
  const leadId = `lead_${sufixo}`;
  const cnpj = cnpjDeTeste();
  db.run(
    `INSERT INTO organizations (id, razao_social, cnpj, criado_em, atualizado_em)
     VALUES (?, ?, ?, ?, ?)`,
    [orgId, `${sufixo} Leilões Ltda`, cnpj, AGORA, AGORA],
  );
  // `RASCUNHO` não tem protocolo nem data de envio: o CHECK de
  // `006_cadastro.sql` exige o par só no cadastro já enviado.
  const rascunho = status === 'RASCUNHO';
  db.run(
    `INSERT INTO leads
       (id, organization_id, protocolo, status, status_em, enviado_em,
        razao_social, cnpj, criado_em, atualizado_em)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    [
      leadId,
      orgId,
      rascunho ? null : `FX-${sufixo.toUpperCase()}`,
      status,
      AGORA,
      rascunho ? null : AGORA,
      `${sufixo} Leilões Ltda`,
      cnpj,
      AGORA,
      AGORA,
    ],
  );
  // O representante que recebe o aviso da pendência.
  db.run(
    `INSERT INTO users (id, escopo, nome, email, senha_hash, criado_em, atualizado_em)
     VALUES (?, 'CLIENTE', ?, ?, 'h', ?, ?)`,
    [`usr_cli_${sufixo}`, `Representante ${sufixo}`, `rep.${sufixo}@cliente.test`, AGORA, AGORA],
  );
  db.run(
    `INSERT INTO lead_contatos
       (id, organization_id, lead_id, tipo, nome, email, criado_em, atualizado_em)
     VALUES (?, ?, ?, 'REPRESENTANTE_LEGAL', ?, ?, ?, ?)`,
    [
      `lct_${sufixo}`,
      orgId,
      leadId,
      `Representante ${sufixo}`,
      `rep.${sufixo}@cliente.test`,
      AGORA,
      AGORA,
    ],
  );
  return { orgId, leadId };
}

function idDoTipo(chave: string): string {
  const linha = banco().one<{ id: string }>('SELECT id FROM tipos_documento WHERE chave = ?', [
    chave,
  ]);
  assert.ok(linha, `tipo ${chave} ausente no catálogo`);
  return linha.id;
}

/** Um dossiê com uma versão atual. */
function dossie(
  orgId: string,
  leadId: string | null,
  chaveTipo: string,
  opcoes: {
    antivirus?: string;
    decisao?: string | null;
    nome?: string;
    titulo?: string | null;
  } = {},
): { documentoId: string; versaoId: string } {
  const db = banco();
  sequencia += 1;
  const documentoId = `doc_${sequencia}`;
  db.run(
    `INSERT INTO documentos
       (id, organization_id, lead_id, tipo_documento_id, titulo, criado_em, atualizado_em)
     VALUES (?, ?, ?, ?, ?, ?, ?)`,
    [documentoId, orgId, leadId, idDoTipo(chaveTipo), opcoes.titulo ?? null, AGORA, AGORA],
  );
  const versaoId = versao(orgId, documentoId, 1, opcoes);
  return { documentoId, versaoId };
}

function versao(
  orgId: string,
  documentoId: string,
  numero: number,
  opcoes: { antivirus?: string; decisao?: string | null; nome?: string } = {},
): string {
  const db = banco();
  sequencia += 1;
  const id = `dvs_${sequencia}`;
  const antivirus = opcoes.antivirus ?? 'LIMPO';
  const decisao = opcoes.decisao ?? null;
  db.run('UPDATE documento_versoes SET atual = 0 WHERE documento_id = ?', [documentoId]);
  db.run(
    `INSERT INTO documento_versoes
       (id, organization_id, documento_id, numero, atual, nome_original, tipo_mime,
        tamanho_bytes, sha256, storage_chave, storage_adaptador, antivirus_status,
        antivirus_verificado_em, enviado_em, enviado_por_user_id, enviado_por_email,
        enviado_por_area, decisao, decidido_em, motivo)
     VALUES (?, ?, ?, ?, 1, ?, 'application/pdf', 20480, ?, ?, 'local', ?, ?, ?, NULL,
             'rep@cliente.test', 'CENTRAL', ?, ?, ?)`,
    [
      id,
      orgId,
      documentoId,
      numero,
      opcoes.nome ?? `documento-v${numero}.pdf`,
      String(numero).padStart(64, 'b'),
      `${orgId}/${documentoId}/${id}`,
      antivirus,
      antivirus === 'PENDENTE' ? null : AGORA,
      AGORA,
      decisao,
      decisao ? AGORA : null,
      decisao && decisao !== 'APROVADO' ? MOTIVO : null,
    ],
  );
  return id;
}

/**
 * Um papel do Painel que vê interessado e documento mas **não** analisa.
 *
 * Nenhum papel semeado isola essa combinação: `lead.ler` só existe em
 * `ADMIN_MASTER` e `COMERCIAL`, e os dois têm `documento.analisar`. Sem este
 * papel, o teste de permissão passava com o código quebrado — era barrado pela
 * conferência de `lead.ler` e casava a mensagem por acaso. Achado na revisão
 * independente.
 */
function papelQueNaoAnalisa(chave = 'rol_conferente'): string {
  const db = banco();
  if (db.one('SELECT id FROM roles WHERE id = ?', [chave])) return chave;
  db.run(
    `INSERT INTO roles (id, chave, nome, escopo, descricao)
     VALUES (?, ?, 'Conferente de teste', 'FLEX', 'Vê interessado, não decide documento.')`,
    [chave, chave.toUpperCase()],
  );
  db.run(
    `INSERT INTO role_permissions (role_id, permission_id)
       SELECT ?, id FROM permissions WHERE chave IN ('lead.ler', 'lead.editar', 'documento.ler')`,
    [chave],
  );
  return chave;
}

/** Operador do Painel com sessão e cofre de CSRF emitidos. */
function operador(sufixo: string, papel = 'rol_comercial'): Operador {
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
    token,
  };
}

/** Contexto de leitura do operador, para chamar `visaoDaAnalise` como a página. */
function contextoDe(op: Operador) {
  const db = banco();
  const linha = db.one<{ id: string }>('SELECT id FROM sessions WHERE id = ?', [op.sessaoId]);
  assert.ok(linha, 'a sessão do operador desapareceu');
  const sessao = db.one<Record<string, unknown>>('SELECT * FROM sessions WHERE id = ?', [
    op.sessaoId,
  ]);
  return contextoDaSessao(db, sessao as never);
}

function formulario(campos: Record<string, string>): FormData {
  const dados = new FormData();
  for (const [nome, valor] of Object.entries(campos)) dados.set(nome, valor);
  return dados;
}

type Estado = Record<string, unknown>;

async function decidir(
  op: Operador,
  campos: Record<string, string>,
  opcoes: { csrf?: string | null } = {},
): Promise<Estado> {
  prepararRequisicao({ cookies: op.cookies, ip: '203.0.113.9' });
  const csrf = opcoes.csrf === null ? undefined : (opcoes.csrf ?? op.cookies[COFRE]);
  return (await acoes.decidirDocumentoDoInteressado(
    {},
    formulario({ ...(csrf ? { _csrf: csrf } : {}), ...campos }),
  )) as Estado;
}

function versaoNoBanco(versaoId: string) {
  const linha = banco().one<{
    decisao: string | null;
    motivo: string | null;
    nota_interna: string | null;
    decidido_por_user_id: string | null;
  }>(
    'SELECT decisao, motivo, nota_interna, decidido_por_user_id FROM documento_versoes WHERE id = ?',
    [versaoId],
  );
  assert.ok(linha, 'a versão do cenário desapareceu');
  return linha;
}

function trilha(acao: string) {
  return banco().query<{
    acao: string;
    entidade_id: string | null;
    organization_id: string | null;
    ator_user_id: string | null;
    campo: string | null;
    valor_anterior: string | null;
    valor_novo: string | null;
    detalhe: string | null;
  }>('SELECT * FROM audit_log WHERE acao = ? ORDER BY ocorrido_em ASC, id ASC', [acao]);
}

// ---------------------------------------------------------------------------
// 1. Proteção da mutação
// ---------------------------------------------------------------------------

describe('proteção da decisão documental', () => {
  test('sem o campo de CSRF, a decisão não é gravada', async () => {
    const { orgId, leadId } = empresaComLead('alfa');
    const { versaoId } = dossie(orgId, leadId, 'CARTAO_CNPJ');
    const op = operador('ana');

    const estado = await decidir(
      op,
      {
        [CAMPO_ANALISE.lead]: leadId,
        [CAMPO_ANALISE.versao]: versaoId,
        [CAMPO_ANALISE.decisao]: 'APROVADO',
      },
      { csrf: null },
    );

    assert.match(String(estado.erro), /\S/);
    assert.equal(estado.salvo, undefined);
    assert.equal(versaoNoBanco(versaoId).decisao, null);
  });

  test('com o CSRF de outra sessão, a decisão não é gravada', async () => {
    const { orgId, leadId } = empresaComLead('alfa');
    const { versaoId } = dossie(orgId, leadId, 'CARTAO_CNPJ');
    const op = operador('ana');
    const outro = operador('bento');

    const estado = await decidir(
      op,
      {
        [CAMPO_ANALISE.lead]: leadId,
        [CAMPO_ANALISE.versao]: versaoId,
        [CAMPO_ANALISE.decisao]: 'APROVADO',
      },
      { csrf: outro.cookies[COFRE] },
    );

    assert.equal(estado.salvo, undefined);
    assert.equal(versaoNoBanco(versaoId).decisao, null);
  });

  test('sem sessão do Painel, a ação fala de sessão e nada é gravado', async () => {
    const { orgId, leadId } = empresaComLead('alfa');
    const { versaoId } = dossie(orgId, leadId, 'CARTAO_CNPJ');
    const op = operador('ana');

    prepararRequisicao({ cookies: { [COFRE]: op.cookies[COFRE] as string } });
    const estado = (await acoes.decidirDocumentoDoInteressado(
      {},
      formulario({
        _csrf: op.cookies[COFRE] as string,
        [CAMPO_ANALISE.lead]: leadId,
        [CAMPO_ANALISE.versao]: versaoId,
        [CAMPO_ANALISE.decisao]: 'APROVADO',
      }),
    )) as Estado;

    assert.match(String(estado.erro), /sessão/i);
    assert.equal(versaoNoBanco(versaoId).decisao, null);
  });

  test('a permissão cobrada é documento.analisar, e não lead.editar', async () => {
    const { orgId, leadId } = empresaComLead('alfa');
    const { versaoId } = dossie(orgId, leadId, 'CARTAO_CNPJ');
    // Vê o interessado e pode editá-lo; só não decide sobre documento. É o
    // único jeito de o teste cair na segunda conferência do porteiro.
    const op = operador('sofia', papelQueNaoAnalisa());

    const estado = await decidir(op, {
      [CAMPO_ANALISE.lead]: leadId,
      [CAMPO_ANALISE.versao]: versaoId,
      [CAMPO_ANALISE.decisao]: 'APROVADO',
    });

    assert.match(String(estado.erro), /analisar documentos/i);
    assert.equal(versaoNoBanco(versaoId).decisao, null);

    // E o complemento, que é o que prova que a recusa foi da permissão certa:
    // o mesmo operador consegue uma ação que pede apenas `lead.editar`.
    prepararRequisicao({ cookies: op.cookies, ip: '203.0.113.9' });
    const comEtapa = (await acoes.moverEtapaDoInteressado(
      {},
      formulario({
        _csrf: op.cookies[COFRE] as string,
        leadId,
        destino: 'QUALIFICADO',
      }),
    )) as Estado;
    assert.equal(comEtapa.salvo, true, 'o papel do teste deveria poder mover a etapa');
  });

  test('quem não vê interessado ouve que falta ver interessado, não analisar', async () => {
    const { orgId, leadId } = empresaComLead('alfa');
    const { versaoId } = dossie(orgId, leadId, 'CARTAO_CNPJ');
    // Suporte não tem `lead.ler`.
    const op = operador('davi', 'rol_suporte');

    const estado = await decidir(op, {
      [CAMPO_ANALISE.lead]: leadId,
      [CAMPO_ANALISE.versao]: versaoId,
      [CAMPO_ANALISE.decisao]: 'APROVADO',
    });

    assert.match(String(estado.erro), /ver interessados/i);
    assert.doesNotMatch(String(estado.erro), /analisar documentos/i);
    assert.equal(versaoNoBanco(versaoId).decisao, null);
  });
});

// ---------------------------------------------------------------------------
// 2. Isolamento entre empresas
// ---------------------------------------------------------------------------

describe('isolamento entre empresas na análise', () => {
  test('versão de outra empresa não é decidida, mesmo com o id correto', async () => {
    const alfa = empresaComLead('alfa');
    const beta = empresaComLead('beta');
    const daBeta = dossie(beta.orgId, beta.leadId, 'CARTAO_CNPJ');
    const op = operador('ana');

    // O lead é o da Alfa (é dele que sai a organização); a versão é da Beta.
    const estado = await decidir(op, {
      [CAMPO_ANALISE.lead]: alfa.leadId,
      [CAMPO_ANALISE.versao]: daBeta.versaoId,
      [CAMPO_ANALISE.decisao]: 'APROVADO',
    });

    assert.equal(estado.salvo, undefined);
    assert.match(String(estado.erro), /não encontramos/i);
    assert.equal(versaoNoBanco(daBeta.versaoId).decisao, null);
  });

  test('campo escondido de organização no formulário não muda nada', async () => {
    const alfa = empresaComLead('alfa');
    const beta = empresaComLead('beta');
    const daAlfa = dossie(alfa.orgId, alfa.leadId, 'CARTAO_CNPJ');
    const op = operador('ana');

    const estado = await decidir(op, {
      [CAMPO_ANALISE.lead]: alfa.leadId,
      [CAMPO_ANALISE.versao]: daAlfa.versaoId,
      [CAMPO_ANALISE.decisao]: 'APROVADO',
      // O que alguém trocaria no navegador.
      organizacao: beta.orgId,
      organization_id: beta.orgId,
    });

    assert.equal(estado.salvo, true);
    const registros = trilha(ACAO_ANALISE.decidida);
    assert.equal(registros.length, 1);
    assert.equal(registros[0]?.organization_id, alfa.orgId);
  });

  test('a visão da análise de uma empresa não traz documento da outra', () => {
    const alfa = empresaComLead('alfa');
    const beta = empresaComLead('beta');
    dossie(alfa.orgId, alfa.leadId, 'CARTAO_CNPJ', { nome: 'cnpj-da-alfa.pdf' });
    dossie(beta.orgId, beta.leadId, 'CARTAO_CNPJ', { nome: 'cnpj-da-beta.pdf' });
    const op = operador('ana');

    const visao = visaoDaAnalise(banco(), contextoDe(op), alfa.leadId, alfa.orgId);
    const nomes = visao.grupos
      .flatMap((g) => g.dossies)
      .flatMap((d) => d.versoes)
      .map((v) => v.nome);

    assert.deepEqual(nomes, ['cnpj-da-alfa.pdf']);
    assert.equal(visao.totalDossies, 1);
  });

  test('a organização do dossiê é resolvida do banco, não da requisição', () => {
    const alfa = empresaComLead('alfa');
    const { documentoId } = dossie(alfa.orgId, alfa.leadId, 'CARTAO_CNPJ');
    const op = operador('ana');
    const ctx = contextoDe(op);

    assert.equal(organizacaoDoDocumento(banco(), ctx, documentoId), alfa.orgId);
    assert.equal(organizacaoDoDocumento(banco(), ctx, 'doc_inventado'), null);
  });
});

// ---------------------------------------------------------------------------
// 3. Documento sensível
// ---------------------------------------------------------------------------

describe('documento sensível na visão do Painel', () => {
  test('sem documento.sensivel.ler, o nome do arquivo não chega à tela', () => {
    const { orgId, leadId } = empresaComLead('alfa');
    dossie(orgId, leadId, 'CONTRATO_SOCIAL', { nome: 'contrato-social-familia.pdf' });
    // Suporte: tem `documento.ler`, não tem `documento.sensivel.ler`.
    const op = operador('sofia', 'rol_suporte');

    const visao = visaoDaAnalise(banco(), contextoDe(op), leadId, orgId);
    const grupo = visao.grupos.find((g) => g.chave === 'CONTRATO_SOCIAL');
    assert.ok(grupo, 'o grupo do contrato social não apareceu');
    const dossieNaTela = grupo.dossies[0];
    assert.ok(dossieNaTela, 'o dossiê não apareceu na visão');

    assert.equal(dossieNaTela.restrito, true);
    assert.equal(dossieNaTela.atual, null);
    assert.deepEqual(dossieNaTela.versoes, []);
    assert.equal(dossieNaTela.decidivel, false);
    assert.equal(visao.restritos, 1);
    // O estado continua visível: é informação de processo, não conteúdo.
    assert.equal(dossieNaTela.status, 'PENDENTE');
    // E o nome do arquivo não está em lugar nenhum do que vai para a tela.
    assert.doesNotMatch(JSON.stringify(visao), /contrato-social-familia/);
  });

  test('o título do dossiê sensível também não sai para quem não pode abri-lo', () => {
    const { orgId, leadId } = empresaComLead('alfa');
    // `PROCURACAO` é o caso que importa: sensível **e** de título obrigatório.
    dossie(orgId, leadId, 'PROCURACAO', {
      titulo: 'Procuracao de Maria Silva, CPF 123.456.789-00',
      nome: 'procuracao-maria.pdf',
    });
    const op = operador('sofia', 'rol_suporte');

    const visao = visaoDaAnalise(banco(), contextoDe(op), leadId, orgId);
    const dossieNaTela = visao.grupos.find((g) => g.chave === 'PROCURACAO')?.dossies[0];

    assert.equal(dossieNaTela?.restrito, true);
    assert.equal(dossieNaTela?.titulo, null);
    assert.doesNotMatch(JSON.stringify(visao), /Maria Silva|123[.]456/);
  });

  test('com a permissão, o mesmo documento aparece inteiro', () => {
    const { orgId, leadId } = empresaComLead('alfa');
    dossie(orgId, leadId, 'CONTRATO_SOCIAL', { nome: 'contrato-social-familia.pdf' });
    const op = operador('ana');

    const visao = visaoDaAnalise(banco(), contextoDe(op), leadId, orgId);
    const dossieNaTela = visao.grupos.find((g) => g.chave === 'CONTRATO_SOCIAL')?.dossies[0];

    assert.equal(dossieNaTela?.restrito, false);
    assert.equal(dossieNaTela?.atual?.nome, 'contrato-social-familia.pdf');
    assert.equal(dossieNaTela?.decidivel, true);
    assert.equal(visao.restritos, 0);
  });
});

// ---------------------------------------------------------------------------
// 4. O que a tela desenha
// ---------------------------------------------------------------------------

describe('a leitura que a tela desenha', () => {
  test('a lista é o catálogo: tipo exigido sem arquivo aparece como ausente', () => {
    const { orgId, leadId } = empresaComLead('alfa');
    const op = operador('ana');

    const visao = visaoDaAnalise(banco(), contextoDe(op), leadId, orgId);
    const chaves = visao.grupos.map((g) => g.chave);

    assert.ok(chaves.includes('CARTAO_CNPJ'), 'o catálogo não veio inteiro');
    assert.ok(visao.grupos.every((g) => g.status === 'AUSENTE'));
    assert.ok(visao.obrigatoriosFaltando > 0);
    assert.equal(visao.totalDossies, 0);
  });

  test('o estado do tipo é o do dossiê que está pior', () => {
    const { orgId, leadId } = empresaComLead('alfa');
    // `PROCURACAO` aceita mais de um dossiê: um aprovado e um recusado.
    dossie(orgId, leadId, 'PROCURACAO', { decisao: 'APROVADO', titulo: 'Procuração de João' });
    dossie(orgId, leadId, 'PROCURACAO', { decisao: 'RECUSADO', titulo: 'Procuração de Maria' });
    const op = operador('ana');

    const visao = visaoDaAnalise(banco(), contextoDe(op), leadId, orgId);
    const grupo = visao.grupos.find((g) => g.chave === 'PROCURACAO');

    assert.equal(grupo?.dossies.length, 2);
    assert.equal(grupo?.status, 'RECUSADO');
    assert.equal(visao.aprovados, 1);
    assert.equal(visao.esperandoCliente, 1);
  });

  test('arquivo barrado pela varredura não é aprovável, e a tela sabe', () => {
    const { orgId, leadId } = empresaComLead('alfa');
    dossie(orgId, leadId, 'CARTAO_CNPJ', { antivirus: 'INFECTADO' });
    const op = operador('ana');

    const visao = visaoDaAnalise(banco(), contextoDe(op), leadId, orgId);
    const dossieNaTela = visao.grupos.find((g) => g.chave === 'CARTAO_CNPJ')?.dossies[0];

    assert.equal(dossieNaTela?.aprovavel, false);
    assert.equal(dossieNaTela?.atual?.abrivel, false);
    assert.equal(dossieNaTela?.atual?.rotuloAntivirus, 'Barrado pela varredura');
    // Decidir continua possível: recusar e pedir reenvio são o caminho.
    assert.equal(dossieNaTela?.decidivel, true);
  });

  test('o histórico de versões traz a decisão que cada versão teve', () => {
    const { orgId, leadId } = empresaComLead('alfa');
    const { documentoId } = dossie(orgId, leadId, 'CARTAO_CNPJ', {
      decisao: 'RECUSADO',
      nome: 'primeira.pdf',
    });
    versao(orgId, documentoId, 2, { nome: 'segunda.pdf' });
    const op = operador('ana');

    const visao = visaoDaAnalise(banco(), contextoDe(op), leadId, orgId);
    const dossieNaTela = visao.grupos.find((g) => g.chave === 'CARTAO_CNPJ')?.dossies[0];

    assert.equal(dossieNaTela?.totalVersoes, 2);
    assert.equal(dossieNaTela?.atual?.nome, 'segunda.pdf');
    assert.equal(dossieNaTela?.status, 'PENDENTE');
    const anterior = dossieNaTela?.versoes.find((v) => !v.atual);
    assert.equal(anterior?.nome, 'primeira.pdf');
    assert.equal(anterior?.decisao, 'RECUSADO');
    assert.match(String(anterior?.motivo), /cortada/);
  });

  test('o pedido vivo de complementação aparece no grupo do tipo pedido', async () => {
    const { orgId, leadId } = empresaComLead('alfa');
    const { versaoId } = dossie(orgId, leadId, 'CARTAO_CNPJ');
    const op = operador('ana');

    await decidir(op, {
      [CAMPO_ANALISE.lead]: leadId,
      [CAMPO_ANALISE.versao]: versaoId,
      [CAMPO_ANALISE.decisao]: 'RECUSADO',
      [CAMPO_ANALISE.motivo]: MOTIVO,
    });

    const visao = visaoDaAnalise(banco(), contextoDe(op), leadId, orgId);
    const grupo = visao.grupos.find((g) => g.chave === 'CARTAO_CNPJ');

    assert.equal(grupo?.pendencias.length, 1);
    assert.match(String(grupo?.pendencias[0]?.descricao), /cortada/);
    assert.equal(visao.esperandoCliente, 1);
  });

  test('documento de outro cadastro da mesma empresa não entra nesta ficha', () => {
    // `ARQUIVADO` e não `PERDIDO`: perder exige motivo de perda, e o que este
    // teste precisa é só de um cadastro fechado.
    const { orgId, leadId } = empresaComLead('alfa', 'ARQUIVADO');
    dossie(orgId, leadId, 'CARTAO_CNPJ', { decisao: 'APROVADO', nome: 'cnpj-do-arquivado.pdf' });

    // A mesma empresa volta e abre outro cadastro. `idx_leads_org_aberto` só
    // impede dois **abertos**, então este é um caminho comum, não exótico.
    banco().run(
      `INSERT INTO leads
         (id, organization_id, protocolo, status, status_em, enviado_em,
          razao_social, cnpj, criado_em, atualizado_em)
       VALUES ('lead_novo', ?, 'FX-NOVO', 'EM_ANALISE', ?, ?, 'Alfa Leiloes Ltda', ?, ?, ?)`,
      [orgId, AGORA, AGORA, cnpjDeTeste(), AGORA, AGORA],
    );
    const op = operador('ana');

    const visao = visaoDaAnalise(banco(), contextoDe(op), 'lead_novo', orgId);
    const grupo = visao.grupos.find((g) => g.chave === 'CARTAO_CNPJ');

    assert.equal(visao.totalDossies, 0, 'o dossiê do cadastro anterior entrou na ficha nova');
    assert.equal(grupo?.status, 'AUSENTE');
    // E a exigência obrigatória volta a aparecer como não cumprida, que é o
    // que o recorte errado escondia.
    assert.equal(grupo?.pendente, true);
    assert.ok(visao.obrigatoriosFaltando > 0);

    // O cadastro anterior continua vendo o que é dele.
    const antiga = visaoDaAnalise(banco(), contextoDe(op), leadId, orgId);
    assert.equal(antiga.totalDossies, 1);
  });

  test('sem documento.analisar, a visão é só leitura', () => {
    const { orgId, leadId } = empresaComLead('alfa');
    dossie(orgId, leadId, 'CARTAO_CNPJ');
    const op = operador('sofia', 'rol_suporte');

    const visao = visaoDaAnalise(banco(), contextoDe(op), leadId, orgId);

    assert.equal(visao.podeAnalisar, false);
    assert.ok(visao.grupos.flatMap((g) => g.dossies).every((d) => d.decidivel === false));
  });
});

// ---------------------------------------------------------------------------
// 5. A decisão de ponta a ponta
// ---------------------------------------------------------------------------

describe('a decisão de ponta a ponta', () => {
  test('aprovar grava a decisão, o autor e a trilha', async () => {
    const { orgId, leadId } = empresaComLead('alfa');
    const { versaoId } = dossie(orgId, leadId, 'CARTAO_CNPJ');
    const op = operador('ana');

    const estado = await decidir(op, {
      [CAMPO_ANALISE.lead]: leadId,
      [CAMPO_ANALISE.versao]: versaoId,
      [CAMPO_ANALISE.decisao]: 'APROVADO',
      [CAMPO_ANALISE.nota]: 'Conferido contra a Receita.',
    });

    assert.equal(estado.salvo, true);
    const linha = versaoNoBanco(versaoId);
    assert.equal(linha.decisao, 'APROVADO');
    assert.equal(linha.nota_interna, 'Conferido contra a Receita.');
    assert.equal(linha.decidido_por_user_id, op.userId);

    // Uma linha de trilha **por campo alterado** (é o que `registrarAlteracao`
    // faz): a decisão e a nota interna mudaram, então são duas. Conferir o
    // total escondia o que importa, que é cada campo ter valor anterior,
    // valor novo e autor.
    const registros = trilha(ACAO_ANALISE.decidida);
    const campos = registros.map((r) => r.campo).sort();
    assert.deepEqual(campos, ['decisao', 'nota_interna']);
    const daDecisao = registros.find((r) => r.campo === 'decisao');
    assert.equal(daDecisao?.valor_anterior, null);
    assert.equal(daDecisao?.valor_novo, 'APROVADO');
    assert.equal(daDecisao?.entidade_id, versaoId);
    // A trilha tem autor: a seção 8 não aceita alteração anônima.
    assert.ok(registros.every((r) => r.ator_user_id === op.userId));
  });

  test('recusar sem motivo volta erro no campo e não grava', async () => {
    const { orgId, leadId } = empresaComLead('alfa');
    const { versaoId } = dossie(orgId, leadId, 'CARTAO_CNPJ');
    const op = operador('ana');

    const estado = await decidir(op, {
      [CAMPO_ANALISE.lead]: leadId,
      [CAMPO_ANALISE.versao]: versaoId,
      [CAMPO_ANALISE.decisao]: 'RECUSADO',
      [CAMPO_ANALISE.motivo]: '',
    });

    const campos = estado.campos as Record<string, string> | undefined;
    assert.match(String(campos?.[CAMPO_ANALISE.motivo]), /motivo/i);
    assert.equal(estado.salvo, undefined);
    assert.equal(versaoNoBanco(versaoId).decisao, null);
  });

  test('pedir reenvio abre o pedido e leva o cadastro para aguardando documentos', async () => {
    const { orgId, leadId } = empresaComLead('alfa');
    const { versaoId } = dossie(orgId, leadId, 'CARTAO_CNPJ');
    const op = operador('ana');

    const estado = await decidir(op, {
      [CAMPO_ANALISE.lead]: leadId,
      [CAMPO_ANALISE.versao]: versaoId,
      [CAMPO_ANALISE.decisao]: 'REENVIAR',
      [CAMPO_ANALISE.motivo]: MOTIVO,
    });

    assert.equal(estado.salvo, true);
    assert.equal(estado.observacao, undefined);
    const lead = banco().one<{ status: string }>('SELECT status FROM leads WHERE id = ?', [leadId]);
    assert.equal(lead?.status, 'AGUARDANDO_DOCUMENTOS');
    const pedidos = banco().query<{ status: string; descricao: string }>(
      'SELECT status, descricao FROM lead_pendencias WHERE lead_id = ?',
      [leadId],
    );
    assert.equal(pedidos.length, 1);
    assert.equal(pedidos[0]?.status, 'ABERTA');
  });

  test('a mesma decisão enviada de novo não grava nem registra', async () => {
    const { orgId, leadId } = empresaComLead('alfa');
    const { versaoId } = dossie(orgId, leadId, 'CARTAO_CNPJ', { decisao: 'APROVADO' });
    const op = operador('ana');

    const estado = await decidir(op, {
      [CAMPO_ANALISE.lead]: leadId,
      [CAMPO_ANALISE.versao]: versaoId,
      [CAMPO_ANALISE.decisao]: 'APROVADO',
    });

    assert.equal(estado.semMudanca, true);
    assert.equal(estado.salvo, undefined);
    assert.equal(trilha(ACAO_ANALISE.decidida).length, 0);
  });

  test('em cadastro já fechado a decisão vale e a tela diz que nada foi pedido', async () => {
    const { orgId, leadId } = empresaComLead('alfa', 'GANHO');
    const { versaoId } = dossie(orgId, leadId, 'CARTAO_CNPJ');
    const op = operador('ana');

    const estado = await decidir(op, {
      [CAMPO_ANALISE.lead]: leadId,
      [CAMPO_ANALISE.versao]: versaoId,
      [CAMPO_ANALISE.decisao]: 'RECUSADO',
      [CAMPO_ANALISE.motivo]: MOTIVO,
    });

    assert.equal(estado.salvo, true);
    assert.match(String(estado.observacao), /ganho, perdido ou arquivado/i);
    assert.equal(versaoNoBanco(versaoId).decisao, 'RECUSADO');
    const pedidos = banco().query('SELECT id FROM lead_pendencias WHERE lead_id = ?', [leadId]);
    assert.equal(pedidos.length, 0);
    assert.equal(trilha(ACAO_ANALISE.pendenciaDispensada).length, 1);
  });

  test('reenviar a mesma recusa não diz "nada mudou" e "gravada" na mesma frase', async () => {
    const { orgId, leadId } = empresaComLead('alfa');
    const { versaoId } = dossie(orgId, leadId, 'CARTAO_CNPJ');
    const op = operador('ana');
    const campos = {
      [CAMPO_ANALISE.lead]: leadId,
      [CAMPO_ANALISE.versao]: versaoId,
      [CAMPO_ANALISE.decisao]: 'RECUSADO',
      [CAMPO_ANALISE.motivo]: MOTIVO,
    };

    await decidir(op, campos);
    const repetido = await decidir(op, campos);

    assert.equal(repetido.semMudanca, true);
    assert.equal(repetido.salvo, undefined);
    // A observação explica o pedido que não abriu e **não** anuncia gravação:
    // quem diz o que houve com a decisão é o estado.
    assert.match(String(repetido.observacao), /já existe um em aberto/i);
    assert.doesNotMatch(String(repetido.observacao), /decisão foi gravada/i);
  });

  test('cadastro em rascunho não é anunciado como fechado', async () => {
    const { orgId, leadId } = empresaComLead('alfa', 'RASCUNHO');
    const { versaoId } = dossie(orgId, leadId, 'CARTAO_CNPJ');
    const op = operador('ana');

    const estado = await decidir(op, {
      [CAMPO_ANALISE.lead]: leadId,
      [CAMPO_ANALISE.versao]: versaoId,
      [CAMPO_ANALISE.decisao]: 'RECUSADO',
      [CAMPO_ANALISE.motivo]: MOTIVO,
    });

    assert.equal(estado.salvo, true);
    assert.match(String(estado.observacao), /rascunho/i);
    assert.doesNotMatch(String(estado.observacao), /já está fechado/i);
    assert.equal(versaoNoBanco(versaoId).decisao, 'RECUSADO');
  });

  test('decisão desconhecida no corpo volta erro de campo', async () => {
    const { orgId, leadId } = empresaComLead('alfa');
    const { versaoId } = dossie(orgId, leadId, 'CARTAO_CNPJ');
    const op = operador('ana');

    const estado = await decidir(op, {
      [CAMPO_ANALISE.lead]: leadId,
      [CAMPO_ANALISE.versao]: versaoId,
      [CAMPO_ANALISE.decisao]: 'ARQUIVADO_SEM_LER',
    });

    const campos = estado.campos as Record<string, string> | undefined;
    assert.match(String(campos?.[CAMPO_ANALISE.decisao]), /aprovar, recusar ou pedir reenvio/i);
    assert.equal(versaoNoBanco(versaoId).decisao, null);
  });

  test('versão superada não é decidida: a decisão dela é histórico', async () => {
    const { orgId, leadId } = empresaComLead('alfa');
    const { documentoId, versaoId } = dossie(orgId, leadId, 'CARTAO_CNPJ');
    versao(orgId, documentoId, 2);
    const op = operador('ana');

    const estado = await decidir(op, {
      [CAMPO_ANALISE.lead]: leadId,
      [CAMPO_ANALISE.versao]: versaoId,
      [CAMPO_ANALISE.decisao]: 'APROVADO',
    });

    assert.equal(estado.salvo, undefined);
    assert.match(String(estado.erro), /versão mais nova/i);
    assert.equal(versaoNoBanco(versaoId).decisao, null);
  });
});
