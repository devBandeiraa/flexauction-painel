/**
 * Análise documental (tarefa 3.6, seções 4.4 e 7).
 *
 * O que estes testes cobram, por ordem de custo se estiver errado:
 *
 *  1. **os três estados da seção 7.** Aprovar, recusar e exigir reenvio levam
 *     o documento a `APROVADO`, `RECUSADO` e `REENVIAR`, e o estado é sempre
 *     derivado da versão atual — nunca uma segunda coluna;
 *  2. **recusa sem motivo não entra.** Nem pela regra, nem pelo CHECK da
 *     migração. E o motivo obedece ao mínimo da pendência, porque é ele que
 *     vira o texto que o interessado lê;
 *  3. **a pendência reflete no lead.** Recusar abre pedido de complementação e
 *     leva o lead para `AGUARDANDO_DOCUMENTOS`; aprovar encerra o pedido e
 *     devolve o lead a `EM_ANALISE` quando nada mais sobra. A visão do
 *     interessado é a que já existe, não uma segunda;
 *  4. **versão superada não é decidida.** Decisão de versão antiga é histórico;
 *  5. **arquivo que ninguém pode abrir não é aprovado.** Infectado e não
 *     varrido são recusados na aprovação e aceitos na recusa;
 *  6. **isolamento e permissão.** Sessão de cliente não analisa nada, nem o
 *     documento da própria empresa; a Flex precisa da organização explícita; e
 *     organização trocada no pedido é recusada;
 *  7. **trilha.** Toda decisão deixa campo, valor anterior e valor novo
 *     (seção 8), e o que não acontece no lead fica registrado como dispensado.
 */
import { test, describe, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { cenarioDuasEmpresas, ctxComPapel, T0, type Cenario } from '../ajuda/cenario.ts';
import type { Banco } from '../../lib/db/driver.ts';
import type { Contexto } from '../../lib/tenant/contexto.ts';
import { PermissaoNegadaError } from '../../lib/auth/rbac.ts';
import { AcessoCruzadoError, SemOrganizacaoError } from '../../lib/tenant/contexto.ts';
import { ATOR_SISTEMA, ORIGEM_SISTEMA } from '../../lib/auditoria.ts';
import { definirEscritor } from '../../lib/log.ts';
import {
  ACAO_ANALISE,
  MENSAGEM_RECUSA_ANALISE,
  analisarDocumento,
  type ContextoAnalise,
  type MotivoRecusaAnalise,
} from '../../lib/documentos/analise.ts';
import { documentosDaOrganizacao, versoesDoDocumento } from '../../lib/documentos/upload.ts';
import { statusDoDocumento } from '../../lib/dominio/documentos.ts';
import { LIMITE_DESCRICAO, LIMITE_NOTA_INTERNA } from '../../lib/dominio/pendencias.ts';
import {
  complementacoesVisiveis,
  pendenciasVivas,
} from '../../lib/cadastro/complementacao.ts';

definirEscritor(() => {});

const AGORA = T0.toISOString();
const CTX: ContextoAnalise = { ator: ATOR_SISTEMA, origem: ORIGEM_SISTEMA, agora: T0 };
/** Motivo de recusa longo o bastante para a pendência aceitar. */
const MOTIVO = 'O arquivo está ilegível na página do CNPJ. Envie outra cópia.';

let cenario: Cenario;
let sequencia = 0;

type Fixture = { leadId: string; documentoId: string; versaoId: string };

function inserirLead(db: Banco, org: string, status = 'ENVIADO'): string {
  sequencia += 1;
  const id = `lead_${sequencia}`;
  db.run(
    `INSERT INTO leads
       (id, organization_id, protocolo, status, status_em, enviado_em, razao_social,
        cnpj, criado_em, atualizado_em)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    [
      id,
      org,
      status === 'RASCUNHO' ? null : `FX-${id}`,
      status,
      AGORA,
      status === 'RASCUNHO' ? null : AGORA,
      `Empresa ${id}`,
      String(30000000000000 + sequencia),
      AGORA,
      AGORA,
    ],
  );
  return id;
}

/**
 * Dossiê com uma versão atual, enviada e não analisada.
 *
 * A versão entra por SQL e não por `enviarDocumento` de propósito: o que está
 * sob teste é a decisão, e passar pelo envio traria armazenamento e antivírus
 * para dentro de um teste que não fala deles. Os CHECK da migração continuam
 * valendo.
 */
function dossie(
  db: Banco,
  org: string,
  opcoes: {
    leadId?: string | null;
    chaveTipo?: string;
    antivirus?: string;
    decisao?: string | null;
    motivo?: string | null;
  } = {},
): Fixture {
  const leadId = opcoes.leadId === undefined ? inserirLead(db, org) : opcoes.leadId;
  const chave = opcoes.chaveTipo ?? 'CARTAO_CNPJ';
  const tipo = db.one<{ id: string }>('SELECT id FROM tipos_documento WHERE chave = ?', [chave]);
  sequencia += 1;
  const documentoId = `doc_${sequencia}`;
  db.run(
    `INSERT INTO documentos (id, organization_id, lead_id, tipo_documento_id, criado_em, atualizado_em)
     VALUES (?, ?, ?, ?, ?, ?)`,
    [documentoId, org, leadId, tipo!.id, AGORA, AGORA],
  );
  const versaoId = inserirVersao(db, org, documentoId, 1, opcoes);
  return { leadId: leadId ?? '', documentoId, versaoId };
}

function inserirVersao(
  db: Banco,
  org: string,
  documentoId: string,
  numero: number,
  opcoes: { antivirus?: string; decisao?: string | null; motivo?: string | null } = {},
): string {
  sequencia += 1;
  const id = `dvs_${sequencia}`;
  const antivirus = opcoes.antivirus ?? 'LIMPO';
  const decisao = opcoes.decisao ?? null;
  db.run(
    `INSERT INTO documento_versoes
       (id, organization_id, documento_id, numero, atual, nome_original, tipo_mime,
        tamanho_bytes, sha256, storage_chave, storage_adaptador, antivirus_status,
        antivirus_verificado_em, enviado_em, enviado_por_user_id, enviado_por_email,
        enviado_por_area, decisao, decidido_em, motivo)
     VALUES (?, ?, ?, ?, 1, ?, 'application/pdf', 1024, ?, ?, 'local', ?, ?, ?, 'usr_a',
             'ana@alfa.test', 'CENTRAL', ?, ?, ?)`,
    [
      id,
      org,
      documentoId,
      numero,
      `cartao-cnpj-v${numero}.pdf`,
      String(numero).padStart(64, 'a'),
      `${org}/${documentoId}/${id}`,
      antivirus,
      antivirus === 'PENDENTE' ? null : AGORA,
      AGORA,
      decisao,
      decisao ? AGORA : null,
      opcoes.motivo ?? (decisao && decisao !== 'APROVADO' ? MOTIVO : null),
    ],
  );
  return id;
}

/** Status do documento como a leitura compartilhada o devolve. */
function statusNaLeitura(db: Banco, ctx: Contexto, documentoId: string, org?: string) {
  const dossies = documentosDaOrganizacao(db, ctx, org ? { organizacao: org } : undefined);
  const encontrado = dossies.find((d) => d.documento.id === documentoId);
  return encontrado?.status ?? null;
}

function trilha(db: Banco, acao: string) {
  return db.query<{
    acao: string;
    campo: string | null;
    valor_anterior: string | null;
    valor_novo: string | null;
    detalhe: string | null;
    entidade_id: string | null;
  }>('SELECT * FROM audit_log WHERE acao = ? ORDER BY ocorrido_em, id', [acao]);
}

beforeEach(() => {
  cenario = cenarioDuasEmpresas();
  sequencia = 0;
});

afterEach(() => {
  cenario.db.close();
});

describe('os três estados da seção 7', () => {
  test('aprovar leva o documento a APROVADO e a decisão fica na versão atual', async () => {
    const { db, ctxFlex, orgA } = cenario;
    const f = dossie(db, orgA);
    assert.equal(statusNaLeitura(db, ctxFlex, f.documentoId, orgA), 'PENDENTE');

    const r = await analisarDocumento(
      db,
      ctxFlex,
      { versaoId: f.versaoId, organizacao: orgA, decisao: 'APROVADO' },
      CTX,
    );
    assert.equal(r.ok, true);
    assert.equal(r.ok && r.alterou, true);
    assert.equal(r.ok && r.status, 'APROVADO');
    assert.equal(statusNaLeitura(db, ctxFlex, f.documentoId, orgA), 'APROVADO');

    const versao = versoesDoDocumento(db, ctxFlex, f.documentoId, { organizacao: orgA })[0]!;
    assert.equal(versao.decisao, 'APROVADO');
    assert.equal(versao.decidido_em, AGORA);
    assert.equal(versao.decidido_por_user_id, 'usr_f');
    assert.equal(versao.motivo, null, 'documento aprovado não carrega motivo de recusa');
  });

  test('recusar leva a RECUSADO e guarda o motivo que o interessado lê', async () => {
    const { db, ctxFlex, orgA } = cenario;
    const f = dossie(db, orgA);

    const r = await analisarDocumento(
      db,
      ctxFlex,
      { versaoId: f.versaoId, organizacao: orgA, decisao: 'RECUSADO', motivo: MOTIVO },
      CTX,
    );
    assert.equal(r.ok, true);
    assert.equal(r.ok && r.status, 'RECUSADO');
    const versao = versoesDoDocumento(db, ctxFlex, f.documentoId, { organizacao: orgA })[0]!;
    assert.equal(versao.motivo, MOTIVO);
  });

  test('exigir reenvio leva a REENVIAR', async () => {
    const { db, ctxFlex, orgA } = cenario;
    const f = dossie(db, orgA);

    const r = await analisarDocumento(
      db,
      ctxFlex,
      { versaoId: f.versaoId, organizacao: orgA, decisao: 'REENVIAR', motivo: MOTIVO },
      CTX,
    );
    assert.equal(r.ok && r.status, 'REENVIAR');
    assert.equal(statusNaLeitura(db, ctxFlex, f.documentoId, orgA), 'REENVIAR');
  });

  test('o estado vem da versão atual, não de coluna no dossiê', async () => {
    const { db, ctxFlex, orgA } = cenario;
    const f = dossie(db, orgA);
    await analisarDocumento(
      db,
      ctxFlex,
      { versaoId: f.versaoId, organizacao: orgA, decisao: 'RECUSADO', motivo: MOTIVO },
      CTX,
    );

    // Versão nova rebaixa a anterior: o estado volta a PENDENTE sem ninguém
    // reescrever estado nenhum.
    db.run('UPDATE documento_versoes SET atual = 0 WHERE id = ?', [f.versaoId]);
    inserirVersao(db, orgA, f.documentoId, 2);

    assert.equal(statusNaLeitura(db, ctxFlex, f.documentoId, orgA), 'PENDENTE');
    const colunas = db.query<{ name: string }>("SELECT name FROM pragma_table_info('documentos')");
    assert.ok(
      !colunas.some((c) => c.name === 'status'),
      'o dossiê não tem coluna de status: o estado é derivado (decisão 2 de 008)',
    );
  });

  test('decisão fora do catálogo é recusada', async () => {
    const { db, ctxFlex, orgA } = cenario;
    const f = dossie(db, orgA);
    const r = await analisarDocumento(
      db,
      ctxFlex,
      { versaoId: f.versaoId, organizacao: orgA, decisao: 'TALVEZ' as never },
      CTX,
    );
    assert.equal(r.ok, false);
    assert.equal(r.ok === false && r.motivo, 'decisao_invalida');
  });

  test('reenviar a mesma decisão não altera nada nem suja a trilha', async () => {
    const { db, ctxFlex, orgA } = cenario;
    const f = dossie(db, orgA, { decisao: 'APROVADO' });

    const r = await analisarDocumento(
      db,
      ctxFlex,
      { versaoId: f.versaoId, organizacao: orgA, decisao: 'APROVADO' },
      CTX,
    );
    assert.equal(r.ok && r.alterou, false);
    assert.equal(trilha(db, ACAO_ANALISE.decidida).length, 0);
  });

  test('decisão errada da versão atual pode ser corrigida, e o anterior fica na trilha', async () => {
    const { db, ctxFlex, orgA } = cenario;
    const f = dossie(db, orgA, { decisao: 'APROVADO' });

    const r = await analisarDocumento(
      db,
      ctxFlex,
      { versaoId: f.versaoId, organizacao: orgA, decisao: 'RECUSADO', motivo: MOTIVO },
      CTX,
    );
    assert.equal(r.ok && r.status, 'RECUSADO');
    // Uma linha por campo que mudou (`registrarAlteracao`): a decisão e o
    // motivo que a acompanha.
    const linhas = trilha(db, ACAO_ANALISE.decidida);
    assert.deepEqual(
      linhas.map((l) => l.campo).sort(),
      ['decisao', 'motivo'],
    );
    const decisao = linhas.find((l) => l.campo === 'decisao')!;
    assert.match(String(decisao.valor_anterior), /APROVADO/);
    assert.match(String(decisao.valor_novo), /RECUSADO/);
  });
});

describe('motivo da recusa', () => {
  test('recusa sem motivo é recusada pela regra', async () => {
    const { db, ctxFlex, orgA } = cenario;
    const f = dossie(db, orgA);
    for (const decisao of ['RECUSADO', 'REENVIAR'] as const) {
      const r = await analisarDocumento(
        db,
        ctxFlex,
        { versaoId: f.versaoId, organizacao: orgA, decisao, motivo: '   ' },
        CTX,
      );
      assert.equal(r.ok, false);
      assert.equal(r.ok === false && r.motivo, 'motivo_ausente');
    }
    const versao = versoesDoDocumento(db, ctxFlex, f.documentoId, { organizacao: orgA })[0]!;
    assert.equal(versao.decisao, null, 'nada foi gravado');
  });

  test('o banco também recusa: o CHECK da migração é a segunda barreira', () => {
    const { db, orgA } = cenario;
    const f = dossie(db, orgA);
    assert.throws(
      () =>
        db.run('UPDATE documento_versoes SET decisao = ?, decidido_em = ? WHERE id = ?', [
          'RECUSADO',
          AGORA,
          f.versaoId,
        ]),
      /CHECK|constraint/i,
    );
  });

  test('motivo abaixo do mínimo da pendência é recusado antes de gravar', async () => {
    const { db, ctxFlex, orgA } = cenario;
    const f = dossie(db, orgA);
    const r = await analisarDocumento(
      db,
      ctxFlex,
      { versaoId: f.versaoId, organizacao: orgA, decisao: 'RECUSADO', motivo: 'ilegível' },
      CTX,
    );
    assert.equal(r.ok === false && r.motivo, 'motivo_curto');
    assert.ok('ilegível'.length < LIMITE_DESCRICAO.minimo);
  });

  test('motivo e nota interna acima do teto são recusados', async () => {
    const { db, ctxFlex, orgA } = cenario;
    const f = dossie(db, orgA);
    const longo = await analisarDocumento(
      db,
      ctxFlex,
      {
        versaoId: f.versaoId,
        organizacao: orgA,
        decisao: 'RECUSADO',
        motivo: 'x'.repeat(LIMITE_DESCRICAO.maximo + 1),
      },
      CTX,
    );
    assert.equal(longo.ok === false && longo.motivo, 'motivo_longo');

    const nota = await analisarDocumento(
      db,
      ctxFlex,
      {
        versaoId: f.versaoId,
        organizacao: orgA,
        decisao: 'APROVADO',
        notaInterna: 'x'.repeat(LIMITE_NOTA_INTERNA + 1),
      },
      CTX,
    );
    assert.equal(nota.ok === false && nota.motivo, 'nota_longa');
  });

  test('a nota interna não vai para a visão do interessado', async () => {
    const { db, ctxFlex, ctxClienteA, orgA } = cenario;
    const f = dossie(db, orgA);
    await analisarDocumento(
      db,
      ctxFlex,
      {
        versaoId: f.versaoId,
        organizacao: orgA,
        decisao: 'RECUSADO',
        motivo: MOTIVO,
        notaInterna: 'cliente insistente, ligar antes de recusar de novo',
      },
      CTX,
    );

    const visiveis = complementacoesVisiveis(db, ctxClienteA, f.leadId);
    const texto = JSON.stringify(visiveis);
    assert.ok(texto.includes('ilegível'), 'o motivo escrito pela equipe aparece');
    assert.ok(!texto.includes('insistente'), 'a nota interna não sai do Painel');
  });

  test('toda mensagem de recusa tem texto', () => {
    const motivos: MotivoRecusaAnalise[] = [
      'versao_inexistente',
      'versao_superada',
      'decisao_invalida',
      'motivo_ausente',
      'motivo_curto',
      'motivo_longo',
      'nota_longa',
      'arquivo_nao_liberavel',
    ];
    for (const m of motivos) {
      assert.ok(MENSAGEM_RECUSA_ANALISE[m].length > 10, m);
    }
  });
});

describe('a pendência refletida no lead e na visão do interessado', () => {
  test('recusar abre pendência e leva o lead para AGUARDANDO_DOCUMENTOS', async () => {
    const { db, ctxFlex, ctxClienteA, orgA } = cenario;
    const f = dossie(db, orgA);

    const r = await analisarDocumento(
      db,
      ctxFlex,
      { versaoId: f.versaoId, organizacao: orgA, decisao: 'RECUSADO', motivo: MOTIVO },
      CTX,
    );
    assert.equal(r.ok, true);
    assert.ok(r.ok && r.pendenciaId, 'a pendência foi aberta');
    assert.equal(r.ok && r.statusLead, 'AGUARDANDO_DOCUMENTOS');

    const status = db.one<{ status: string }>('SELECT status FROM leads WHERE id = ?', [f.leadId]);
    assert.equal(status!.status, 'AGUARDANDO_DOCUMENTOS');

    const visiveis = complementacoesVisiveis(db, ctxClienteA, f.leadId);
    assert.equal(visiveis.length, 1);
    assert.match(JSON.stringify(visiveis[0]), /Cartão CNPJ/);
  });

  test('exigir reenvio também abre pendência', async () => {
    const { db, ctxFlex, orgA } = cenario;
    const f = dossie(db, orgA);
    const r = await analisarDocumento(
      db,
      ctxFlex,
      { versaoId: f.versaoId, organizacao: orgA, decisao: 'REENVIAR', motivo: MOTIVO },
      CTX,
    );
    assert.ok(r.ok && r.pendenciaId);
  });

  test('aprovar encerra a pendência daquele documento e devolve o lead a EM_ANALISE', async () => {
    const { db, ctxFlex, orgA } = cenario;
    const f = dossie(db, orgA);

    await analisarDocumento(
      db,
      ctxFlex,
      { versaoId: f.versaoId, organizacao: orgA, decisao: 'RECUSADO', motivo: MOTIVO },
      CTX,
    );
    // O interessado manda outra cópia: versão nova, pendente de análise.
    db.run('UPDATE documento_versoes SET atual = 0 WHERE id = ?', [f.versaoId]);
    const nova = inserirVersao(db, orgA, f.documentoId, 2);

    const r = await analisarDocumento(
      db,
      ctxFlex,
      { versaoId: nova, organizacao: orgA, decisao: 'APROVADO' },
      CTX,
    );
    assert.equal(r.ok && r.pendenciasResolvidas, 1);
    assert.equal(r.ok && r.statusLead, 'EM_ANALISE');
    assert.equal(pendenciasVivas(db, ctxFlex, f.leadId, { organizacao: orgA }).length, 0);
  });

  test('aprovar com outra pendência viva não devolve o lead à análise', async () => {
    const { db, ctxFlex, orgA } = cenario;
    const f = dossie(db, orgA);
    const outro = dossie(db, orgA, {
      leadId: f.leadId,
      chaveTipo: 'COMPROVANTE_ENDERECO',
    });

    await analisarDocumento(
      db,
      ctxFlex,
      { versaoId: f.versaoId, organizacao: orgA, decisao: 'RECUSADO', motivo: MOTIVO },
      CTX,
    );
    await analisarDocumento(
      db,
      ctxFlex,
      { versaoId: outro.versaoId, organizacao: orgA, decisao: 'RECUSADO', motivo: MOTIVO },
      CTX,
    );
    assert.equal(pendenciasVivas(db, ctxFlex, f.leadId, { organizacao: orgA }).length, 2);

    db.run('UPDATE documento_versoes SET atual = 0 WHERE id = ?', [f.versaoId]);
    const nova = inserirVersao(db, orgA, f.documentoId, 2);
    const r = await analisarDocumento(
      db,
      ctxFlex,
      { versaoId: nova, organizacao: orgA, decisao: 'APROVADO' },
      CTX,
    );
    assert.equal(r.ok && r.statusLead, 'AGUARDANDO_DOCUMENTOS');
    assert.equal(pendenciasVivas(db, ctxFlex, f.leadId, { organizacao: orgA }).length, 1);
  });

  test('recusar duas vezes o mesmo documento não empilha dois pedidos', async () => {
    const { db, ctxFlex, ctxClienteA, orgA } = cenario;
    const f = dossie(db, orgA);

    const primeira = await analisarDocumento(
      db,
      ctxFlex,
      { versaoId: f.versaoId, organizacao: orgA, decisao: 'RECUSADO', motivo: MOTIVO },
      CTX,
    );
    const segunda = await analisarDocumento(
      db,
      ctxFlex,
      {
        versaoId: f.versaoId,
        organizacao: orgA,
        decisao: 'REENVIAR',
        motivo: 'Agora precisamos da versão consolidada e assinada.',
      },
      CTX,
    );
    assert.equal(segunda.ok && segunda.pendenciaDispensada, 'pendencia_ja_aberta');
    assert.equal(
      segunda.ok && segunda.pendenciaId,
      primeira.ok ? primeira.pendenciaId : null,
      'a pendência que já existia é a que o resultado aponta',
    );
    assert.equal(complementacoesVisiveis(db, ctxClienteA, f.leadId).length, 1);
    // A decisão nova valeu de qualquer jeito.
    assert.equal(segunda.ok && segunda.status, 'REENVIAR');
  });

  test('lead já decidido não recebe pendência, e a decisão vale', async () => {
    const { db, ctxFlex, orgA } = cenario;
    const lead = inserirLead(db, orgA, 'GANHO');
    const f = dossie(db, orgA, { leadId: lead });

    const r = await analisarDocumento(
      db,
      ctxFlex,
      { versaoId: f.versaoId, organizacao: orgA, decisao: 'RECUSADO', motivo: MOTIVO },
      CTX,
    );
    assert.equal(r.ok && r.status, 'RECUSADO', 'a análise não é desfeita pelo lead');
    assert.equal(r.ok && r.pendenciaDispensada, 'lead_nao_aceita');
    assert.equal(r.ok && r.pendenciaId, null);
    assert.equal(
      db.one<{ status: string }>('SELECT status FROM leads WHERE id = ?', [lead])!.status,
      'GANHO',
    );
    const dispensas = trilha(db, ACAO_ANALISE.pendenciaDispensada);
    assert.equal(dispensas.length, 1);
    assert.match(String(dispensas[0]!.detalhe), /lead_nao_aceita/);
  });

  test('documento sem lead não tem onde repercutir e não registra dispensa', async () => {
    const { db, ctxFlex, orgA } = cenario;
    const f = dossie(db, orgA, { leadId: null });

    const r = await analisarDocumento(
      db,
      ctxFlex,
      { versaoId: f.versaoId, organizacao: orgA, decisao: 'RECUSADO', motivo: MOTIVO },
      CTX,
    );
    assert.equal(r.ok && r.status, 'RECUSADO');
    assert.equal(r.ok && r.statusLead, null);
    assert.equal(r.ok && r.pendenciaDispensada, null);
    assert.equal(trilha(db, ACAO_ANALISE.pendenciaDispensada).length, 0);
  });

  test('quem analisa sem lead.editar decide o documento e a pendência fica dispensada', async () => {
    const { db, orgA } = cenario;
    // Papel que a seção 6.6 admite: analisa documento e não mexe no CRM.
    db.run(
      `INSERT INTO roles (id, chave, nome, escopo, descricao)
       VALUES ('rol_analista', 'ANALISTA_DOC', 'Analista documental', 'FLEX', 'Só analisa documento.')`,
    );
    db.run(
      `INSERT INTO role_permissions (role_id, permission_id)
       VALUES ('rol_analista', 'per_doc_ler'), ('rol_analista', 'per_doc_analisar')`,
    );
    const ctxAnalista = ctxComPapel(db, 'ANALISTA_DOC');
    const f = dossie(db, orgA);

    const r = await analisarDocumento(
      db,
      ctxAnalista,
      { versaoId: f.versaoId, organizacao: orgA, decisao: 'RECUSADO', motivo: MOTIVO },
      CTX,
    );
    assert.equal(r.ok && r.status, 'RECUSADO');
    assert.equal(r.ok && r.pendenciaDispensada, 'sem_permissao');
    assert.equal(
      db.one<{ status: string }>('SELECT status FROM leads WHERE id = ?', [f.leadId])!.status,
      'ENVIADO',
      'sem lead.editar o status do lead não se move',
    );
  });
});

describe('versão superada', () => {
  test('versão que não é a atual não é decidida', async () => {
    const { db, ctxFlex, orgA } = cenario;
    const f = dossie(db, orgA);
    db.run('UPDATE documento_versoes SET atual = 0 WHERE id = ?', [f.versaoId]);
    inserirVersao(db, orgA, f.documentoId, 2);

    const r = await analisarDocumento(
      db,
      ctxFlex,
      { versaoId: f.versaoId, organizacao: orgA, decisao: 'APROVADO' },
      CTX,
    );
    assert.equal(r.ok === false && r.motivo, 'versao_superada');
  });

  test('a decisão da versão antiga continua legível no histórico', async () => {
    const { db, ctxFlex, orgA } = cenario;
    const f = dossie(db, orgA);
    await analisarDocumento(
      db,
      ctxFlex,
      { versaoId: f.versaoId, organizacao: orgA, decisao: 'RECUSADO', motivo: MOTIVO },
      CTX,
    );
    db.run('UPDATE documento_versoes SET atual = 0 WHERE id = ?', [f.versaoId]);
    inserirVersao(db, orgA, f.documentoId, 2);

    const versoes = versoesDoDocumento(db, ctxFlex, f.documentoId, { organizacao: orgA });
    assert.equal(versoes.length, 2);
    const antiga = versoes.find((v) => v.id === f.versaoId)!;
    assert.equal(antiga.decisao, 'RECUSADO');
    assert.equal(antiga.motivo, MOTIVO);
  });

  test('versão inexistente é recusada', async () => {
    const { db, ctxFlex, orgA } = cenario;
    const r = await analisarDocumento(
      db,
      ctxFlex,
      { versaoId: 'dvs_que_nao_existe', organizacao: orgA, decisao: 'APROVADO' },
      CTX,
    );
    assert.equal(r.ok === false && r.motivo, 'versao_inexistente');
  });
});

describe('arquivo que ninguém pode abrir', () => {
  for (const antivirus of ['INFECTADO', 'PENDENTE'] as const) {
    test(`arquivo ${antivirus} não é aprovado`, async () => {
      const { db, ctxFlex, orgA } = cenario;
      const f = dossie(db, orgA, { antivirus });
      const r = await analisarDocumento(
        db,
        ctxFlex,
        { versaoId: f.versaoId, organizacao: orgA, decisao: 'APROVADO' },
        CTX,
      );
      assert.equal(r.ok === false && r.motivo, 'arquivo_nao_liberavel');
    });

    test(`arquivo ${antivirus} pode ser recusado`, async () => {
      const { db, ctxFlex, orgA } = cenario;
      const f = dossie(db, orgA, { antivirus });
      const r = await analisarDocumento(
        db,
        ctxFlex,
        {
          versaoId: f.versaoId,
          organizacao: orgA,
          decisao: 'RECUSADO',
          motivo: 'O arquivo foi barrado pela varredura antivírus. Envie outro.',
        },
        CTX,
      );
      assert.equal(r.ok && r.status, 'RECUSADO');
    });
  }

  for (const antivirus of ['ERRO', 'NAO_VERIFICADO'] as const) {
    test(`arquivo ${antivirus} é aprovável: não há varredura disponível`, async () => {
      const { db, ctxFlex, orgA } = cenario;
      const f = dossie(db, orgA, { antivirus });
      const r = await analisarDocumento(
        db,
        ctxFlex,
        { versaoId: f.versaoId, organizacao: orgA, decisao: 'APROVADO' },
        CTX,
      );
      assert.equal(r.ok && r.status, 'APROVADO');
    });
  }
});

describe('isolamento entre empresas e permissão', () => {
  test('sessão de cliente não analisa, nem o documento da própria empresa', async () => {
    const { db, ctxClienteA, orgA } = cenario;
    const f = dossie(db, orgA);
    await assert.rejects(
      () =>
        analisarDocumento(
          db,
          ctxClienteA,
          { versaoId: f.versaoId, organizacao: orgA, decisao: 'APROVADO' },
          CTX,
        ),
      PermissaoNegadaError,
    );
    assert.equal(
      versoesDoDocumento(db, ctxClienteA, f.documentoId)[0]!.decisao,
      null,
      'nada foi gravado',
    );
  });

  test('papel de Painel sem documento.analisar é recusado', async () => {
    const { db, orgA } = cenario;
    const f = dossie(db, orgA);
    for (const papel of ['SUPORTE', 'TECNICO', 'FINANCEIRO']) {
      const ctx = ctxComPapel(db, papel);
      await assert.rejects(
        () =>
          analisarDocumento(
            db,
            ctx,
            { versaoId: f.versaoId, organizacao: orgA, decisao: 'APROVADO' },
            CTX,
          ),
        PermissaoNegadaError,
        papel,
      );
    }
  });

  test('comercial analisa: é o papel que a seção 6.6 dá a permissão', async () => {
    const { db, orgA } = cenario;
    const f = dossie(db, orgA);
    const ctx = ctxComPapel(db, 'COMERCIAL');
    const r = await analisarDocumento(
      db,
      ctx,
      { versaoId: f.versaoId, organizacao: orgA, decisao: 'APROVADO' },
      CTX,
    );
    assert.equal(r.ok && r.status, 'APROVADO');
  });

  test('a Flex precisa dizer de que organização é o documento', async () => {
    const { db, ctxFlex, orgA } = cenario;
    const f = dossie(db, orgA);
    await assert.rejects(
      () =>
        analisarDocumento(
          db,
          ctxFlex,
          { versaoId: f.versaoId, organizacao: null as never, decisao: 'APROVADO' },
          CTX,
        ),
      SemOrganizacaoError,
    );
  });

  test('organização trocada não alcança o documento de outra empresa', async () => {
    const { db, ctxFlex, orgA, orgB } = cenario;
    const f = dossie(db, orgA);

    // A Flex pedindo a organização errada: a versão existe, mas não naquele
    // tenant, e a consulta não a encontra.
    const r = await analisarDocumento(
      db,
      ctxFlex,
      { versaoId: f.versaoId, organizacao: orgB, decisao: 'APROVADO' },
      CTX,
    );
    assert.equal(r.ok === false && r.motivo, 'versao_inexistente');
    assert.equal(versoesDoDocumento(db, ctxFlex, f.documentoId, { organizacao: orgA })[0]!.decisao, null);
  });

  test('cliente pedindo a organização de outra empresa é barrado pelo escopo', async () => {
    const { db, ctxClienteB, orgA } = cenario;
    const f = dossie(db, orgA);
    await assert.rejects(
      () =>
        analisarDocumento(
          db,
          ctxClienteB,
          { versaoId: f.versaoId, organizacao: orgA, decisao: 'APROVADO' },
          CTX,
        ),
      (erro) => erro instanceof PermissaoNegadaError || erro instanceof AcessoCruzadoError,
    );
  });

  test('a decisão de uma empresa não aparece na leitura da outra', async () => {
    const { db, ctxFlex, ctxClienteB, orgA } = cenario;
    const f = dossie(db, orgA);
    await analisarDocumento(
      db,
      ctxFlex,
      { versaoId: f.versaoId, organizacao: orgA, decisao: 'APROVADO' },
      CTX,
    );
    assert.equal(statusNaLeitura(db, ctxClienteB, f.documentoId), null);
  });
});

describe('trilha', () => {
  test('a decisão deixa campo, valor anterior e valor novo', async () => {
    const { db, ctxFlex, orgA } = cenario;
    const f = dossie(db, orgA);
    await analisarDocumento(
      db,
      ctxFlex,
      { versaoId: f.versaoId, organizacao: orgA, decisao: 'RECUSADO', motivo: MOTIVO },
      CTX,
    );

    const linhas = trilha(db, ACAO_ANALISE.decidida);
    assert.deepEqual(
      linhas.map((l) => l.campo).sort(),
      ['decisao', 'motivo'],
      'uma linha por campo alterado, como no resto da trilha',
    );
    const linha = linhas.find((l) => l.campo === 'decisao')!;
    assert.equal(linha.entidade_id, f.versaoId);
    assert.ok(linha.valor_novo !== null);
    assert.match(String(linha.valor_novo), /RECUSADO/);
    const detalhe = JSON.parse(String(linha.detalhe)) as Record<string, unknown>;
    assert.equal(detalhe.tipoDocumento, 'CARTAO_CNPJ');
    assert.equal(detalhe.statusDocumento, 'RECUSADO');
    assert.equal(detalhe.versao, 1);
  });

  test('o status derivado na trilha é o mesmo que a leitura mostra', async () => {
    const { db, ctxFlex, orgA } = cenario;
    const f = dossie(db, orgA);
    await analisarDocumento(
      db,
      ctxFlex,
      { versaoId: f.versaoId, organizacao: orgA, decisao: 'REENVIAR', motivo: MOTIVO },
      CTX,
    );
    const detalhe = JSON.parse(String(trilha(db, ACAO_ANALISE.decidida)[0]!.detalhe)) as {
      statusDocumento: string;
    };
    assert.equal(detalhe.statusDocumento, statusDoDocumento({ decisao: 'REENVIAR' }));
    assert.equal(detalhe.statusDocumento, statusNaLeitura(db, ctxFlex, f.documentoId, orgA));
  });
});
