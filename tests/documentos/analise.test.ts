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
import { comIntercalacao } from '../ajuda/corrida.ts';
import type { Banco } from '../../lib/db/driver.ts';
import type { Contexto } from '../../lib/tenant/contexto.ts';
import { PermissaoNegadaError } from '../../lib/auth/rbac.ts';
import { SemOrganizacaoError } from '../../lib/tenant/contexto.ts';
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
  pendenciasDoLead,
  pendenciasVivas,
  responderComplementacao,
} from '../../lib/cadastro/complementacao.ts';
import { visaoDosDocumentos } from '../../lib/cadastro/visao-documentos.ts';

definirEscritor(() => {});

const AGORA = T0.toISOString();
/**
 * Contexto de trilha com ator **humano**, e não `ATOR_SISTEMA`.
 *
 * A seção 8 exige autor em toda alteração relevante, e com ator do sistema a
 * suíte passava mesmo se o código trocasse `contexto.ator` por `ATOR_SISTEMA`
 * — toda decisão documental viraria anônima na trilha sem nenhum teste
 * reclamar. É o mesmo ator que `atorDoContexto` monta para `usr_f` em
 * `lib/crm/borda-painel.ts`.
 */
const CTX: ContextoAnalise = {
  ator: { tipo: 'USUARIO', userId: 'usr_f', email: 'caio@flex.test', nome: 'Caio (Flex)' },
  origem: { area: 'PAINEL', ip: '198.51.100.9', userAgent: 'teste' },
  agora: T0,
};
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
    ator_tipo: string;
    ator_user_id: string | null;
    origem_area: string;
    origem_ip: string | null;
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
      { versaoId: f.versaoId, leadId: f.leadId, organizacao: orgA, decisao: 'APROVADO' },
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
      { versaoId: f.versaoId, leadId: f.leadId, organizacao: orgA, decisao: 'RECUSADO', motivo: MOTIVO },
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
      { versaoId: f.versaoId, leadId: f.leadId, organizacao: orgA, decisao: 'REENVIAR', motivo: MOTIVO },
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
      { versaoId: f.versaoId, leadId: f.leadId, organizacao: orgA, decisao: 'RECUSADO', motivo: MOTIVO },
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
      { versaoId: f.versaoId, leadId: f.leadId, organizacao: orgA, decisao: 'TALVEZ' as never },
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
      { versaoId: f.versaoId, leadId: f.leadId, organizacao: orgA, decisao: 'APROVADO' },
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
      { versaoId: f.versaoId, leadId: f.leadId, organizacao: orgA, decisao: 'RECUSADO', motivo: MOTIVO },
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
        { versaoId: f.versaoId, leadId: f.leadId, organizacao: orgA, decisao, motivo: '   ' },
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
      { versaoId: f.versaoId, leadId: f.leadId, organizacao: orgA, decisao: 'RECUSADO', motivo: 'ilegível' },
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
        leadId: f.leadId,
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
        leadId: f.leadId,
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
        leadId: f.leadId,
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

    // A segunda superfície, que é a que a tela de documentos da Central lê.
    // Sem este assert, acrescentar `notaInterna` a `versaoNaTela` entregaria o
    // recado interno ao próprio interessado e a suíte continuaria verde.
    const visao = visaoDosDocumentos(db, ctxClienteA);
    const comoACentralVe = JSON.stringify(visao);
    assert.ok(!comoACentralVe.includes('insistente'), 'nem pela visão de documentos');
    const naTela = visao.grupos.flatMap((g) => g.dossies).find((d) => d.id === f.documentoId);
    assert.ok(naTela, 'o dossiê aparece na visão da Central');
    assert.ok(
      !Object.keys(naTela!.atual ?? {}).some((k) => /nota/i.test(k)),
      'a versão na tela não carrega campo de nota',
    );
  });

  test('a nota interna pode ser apagada: campo enviado em branco grava nulo', async () => {
    const { db, ctxFlex, orgA } = cenario;
    const f = dossie(db, orgA);
    await analisarDocumento(
      db,
      ctxFlex,
      {
        versaoId: f.versaoId,
        leadId: f.leadId,
        organizacao: orgA,
        decisao: 'APROVADO',
        notaInterna: 'dado pessoal que não devia estar aqui',
      },
      CTX,
    );
    assert.match(
      String(versoesDoDocumento(db, ctxFlex, f.documentoId, { organizacao: orgA })[0]!.nota_interna),
      /dado pessoal/,
    );

    // Campo enviado vazio apaga (retenção e descarte, seção 8). Campo ausente
    // preserva — são coisas diferentes.
    const apagou = await analisarDocumento(
      db,
      ctxFlex,
      { versaoId: f.versaoId, leadId: f.leadId, organizacao: orgA, decisao: 'APROVADO', notaInterna: '' },
      CTX,
    );
    assert.equal(apagou.ok && apagou.alterou, true);
    assert.equal(
      versoesDoDocumento(db, ctxFlex, f.documentoId, { organizacao: orgA })[0]!.nota_interna,
      null,
    );

    const preservou = await analisarDocumento(
      db,
      ctxFlex,
      { versaoId: f.versaoId, leadId: f.leadId, organizacao: orgA, decisao: 'APROVADO' },
      CTX,
    );
    assert.equal(preservou.ok && preservou.alterou, false);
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
      { versaoId: f.versaoId, leadId: f.leadId, organizacao: orgA, decisao: 'RECUSADO', motivo: MOTIVO },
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
      { versaoId: f.versaoId, leadId: f.leadId, organizacao: orgA, decisao: 'REENVIAR', motivo: MOTIVO },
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
      { versaoId: f.versaoId, leadId: f.leadId, organizacao: orgA, decisao: 'RECUSADO', motivo: MOTIVO },
      CTX,
    );
    // O interessado manda outra cópia: versão nova, pendente de análise.
    db.run('UPDATE documento_versoes SET atual = 0 WHERE id = ?', [f.versaoId]);
    const nova = inserirVersao(db, orgA, f.documentoId, 2);

    const r = await analisarDocumento(
      db,
      ctxFlex,
      { versaoId: nova, leadId: f.leadId, organizacao: orgA, decisao: 'APROVADO' },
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
      { versaoId: f.versaoId, leadId: f.leadId, organizacao: orgA, decisao: 'RECUSADO', motivo: MOTIVO },
      CTX,
    );
    await analisarDocumento(
      db,
      ctxFlex,
      { versaoId: outro.versaoId, leadId: outro.leadId, organizacao: orgA, decisao: 'RECUSADO', motivo: MOTIVO },
      CTX,
    );
    assert.equal(pendenciasVivas(db, ctxFlex, f.leadId, { organizacao: orgA }).length, 2);

    db.run('UPDATE documento_versoes SET atual = 0 WHERE id = ?', [f.versaoId]);
    const nova = inserirVersao(db, orgA, f.documentoId, 2);
    const r = await analisarDocumento(
      db,
      ctxFlex,
      { versaoId: nova, leadId: f.leadId, organizacao: orgA, decisao: 'APROVADO' },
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
      { versaoId: f.versaoId, leadId: f.leadId, organizacao: orgA, decisao: 'RECUSADO', motivo: MOTIVO },
      CTX,
    );
    const segunda = await analisarDocumento(
      db,
      ctxFlex,
      {
        versaoId: f.versaoId,
        leadId: f.leadId,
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

  test('aprovar um dossiê não encerra o pedido de outro dossiê do mesmo tipo', async () => {
    // `lead_pendencias.referencia` guarda a **chave do tipo**, e dois tipos do
    // catálogo admitem vários dossiês. Sem a conferência, aprovar a procuração
    // de João encerrava o pedido da procuração de Maria e devolvia o lead à
    // análise com documentação recusada pendurada.
    const { db, ctxFlex, orgA } = cenario;
    const maria = dossie(db, orgA, { chaveTipo: 'PROCURACAO' });
    db.run('UPDATE documentos SET titulo = ? WHERE id = ?', ['Maria', maria.documentoId]);
    const joao = dossie(db, orgA, {
      leadId: maria.leadId,
      chaveTipo: 'PROCURACAO',
    });
    db.run('UPDATE documentos SET titulo = ? WHERE id = ?', ['João', joao.documentoId]);

    await analisarDocumento(
      db,
      ctxFlex,
      { versaoId: maria.versaoId, leadId: maria.leadId, organizacao: orgA, decisao: 'RECUSADO', motivo: MOTIVO },
      CTX,
    );
    const r = await analisarDocumento(
      db,
      ctxFlex,
      { versaoId: joao.versaoId, leadId: joao.leadId, organizacao: orgA, decisao: 'APROVADO' },
      CTX,
    );

    assert.equal(r.ok && r.status, 'APROVADO', 'a decisão sobre o dossiê de João vale');
    assert.equal(r.ok && r.pendenciasResolvidas, 0);
    assert.equal(r.ok && r.pendenciaDispensada, 'outro_dossie_do_tipo_pendente');
    assert.equal(
      pendenciasVivas(db, ctxFlex, maria.leadId, { organizacao: orgA }).length,
      1,
      'o pedido da procuração de Maria continua vivo',
    );
    assert.equal(
      db.one<{ status: string }>('SELECT status FROM leads WHERE id = ?', [maria.leadId])!.status,
      'AGUARDANDO_DOCUMENTOS',
    );
  });

  test('aprovar o último dossiê pendente do tipo encerra o pedido', async () => {
    const { db, ctxFlex, orgA } = cenario;
    const maria = dossie(db, orgA, { chaveTipo: 'PROCURACAO' });
    db.run('UPDATE documentos SET titulo = ? WHERE id = ?', ['Maria', maria.documentoId]);
    const joao = dossie(db, orgA, { leadId: maria.leadId, chaveTipo: 'PROCURACAO' });
    db.run('UPDATE documentos SET titulo = ? WHERE id = ?', ['João', joao.documentoId]);

    await analisarDocumento(
      db,
      ctxFlex,
      { versaoId: maria.versaoId, leadId: maria.leadId, organizacao: orgA, decisao: 'RECUSADO', motivo: MOTIVO },
      CTX,
    );
    await analisarDocumento(
      db,
      ctxFlex,
      { versaoId: joao.versaoId, leadId: joao.leadId, organizacao: orgA, decisao: 'APROVADO' },
      CTX,
    );
    // Agora Maria manda outra cópia e ela é aprovada: nada mais devendo.
    db.run('UPDATE documento_versoes SET atual = 0 WHERE id = ?', [maria.versaoId]);
    const nova = inserirVersao(db, orgA, maria.documentoId, 2);
    const r = await analisarDocumento(
      db,
      ctxFlex,
      { versaoId: nova, leadId: maria.leadId, organizacao: orgA, decisao: 'APROVADO' },
      CTX,
    );

    assert.equal(r.ok && r.pendenciasResolvidas, 1);
    assert.equal(r.ok && r.statusLead, 'EM_ANALISE');
  });

  test('recusar de novo pedido já respondido reabre em vez de dispensar', async () => {
    const { db, ctxFlex, ctxClienteA, orgA } = cenario;
    const f = dossie(db, orgA);
    await analisarDocumento(
      db,
      ctxFlex,
      { versaoId: f.versaoId, leadId: f.leadId, organizacao: orgA, decisao: 'RECUSADO', motivo: MOTIVO },
      CTX,
    );
    const pendencia = pendenciasVivas(db, ctxFlex, f.leadId, { organizacao: orgA })[0]!;
    // O interessado responde: a bola passa a ser da Flex.
    responderComplementacao(
      db,
      ctxClienteA,
      { pendenciaId: pendencia.id, mensagem: 'Enviei a cópia nova.' },
      { ator: CTX.ator, origem: CTX.origem, agora: T0 },
    );
    assert.equal(
      pendenciasVivas(db, ctxFlex, f.leadId, { organizacao: orgA })[0]!.status,
      'RESPONDIDA',
    );

    const MOTIVO_NOVO = 'A cópia nova continua sem a página das assinaturas.';
    const r = await analisarDocumento(
      db,
      ctxFlex,
      { versaoId: f.versaoId, leadId: f.leadId, organizacao: orgA, decisao: 'REENVIAR', motivo: MOTIVO_NOVO },
      CTX,
    );

    assert.equal(r.ok && r.pendenciaDispensada, null, 'não é dispensa: o pedido reabre');
    assert.equal(r.ok && r.pendenciaId, pendencia.id);
    const reaberta = pendenciasVivas(db, ctxFlex, f.leadId, { organizacao: orgA })[0]!;
    assert.equal(reaberta.status, 'ABERTA');
    assert.equal(reaberta.descricao, MOTIVO_NOVO, 'o motivo novo é o que o cliente passa a ler');
    assert.equal(reaberta.respondidaEm, null, 'a data da resposta que não serviu sai do caminho');
    // E a Central volta a dizer que a bola é do interessado.
    const visivel = complementacoesVisiveis(db, ctxClienteA, f.leadId)[0]!;
    assert.match(JSON.stringify(visivel), /assinaturas/);
  });

  test('o motivo no teto do campo chega inteiro ao texto que o cliente lê', async () => {
    // O prefixo com o nome do documento foi removido justamente por isto: com
    // ele, um motivo no limite era cortado no meio, e o fim desaparecia do
    // cartão da Central e do e-mail.
    const { db, ctxFlex, ctxClienteA, orgA } = cenario;
    const f = dossie(db, orgA);
    const noTeto = `${'A'.repeat(LIMITE_DESCRICAO.maximo - 1)}Z`;

    const r = await analisarDocumento(
      db,
      ctxFlex,
      { versaoId: f.versaoId, leadId: f.leadId, organizacao: orgA, decisao: 'RECUSADO', motivo: noTeto },
      CTX,
    );
    assert.equal(r.ok, true);
    const visivel = complementacoesVisiveis(db, ctxClienteA, f.leadId)[0]!;
    assert.equal(visivel.descricao, noTeto);
    assert.ok(visivel.descricao.endsWith('Z'), 'o fim do motivo não foi truncado');
  });

  test('a nota da análise não sobrescreve a nota escrita na abertura do pedido', async () => {
    const { db, ctxFlex, orgA } = cenario;
    const f = dossie(db, orgA);
    await analisarDocumento(
      db,
      ctxFlex,
      {
        versaoId: f.versaoId,
        leadId: f.leadId,
        organizacao: orgA,
        decisao: 'RECUSADO',
        motivo: MOTIVO,
        notaInterna: 'NOTA-DA-RECUSA',
      },
      CTX,
    );
    const pendencia = pendenciasVivas(db, ctxFlex, f.leadId, { organizacao: orgA })[0]!;
    assert.equal(pendencia.notaInterna, 'NOTA-DA-RECUSA');

    db.run('UPDATE documento_versoes SET atual = 0 WHERE id = ?', [f.versaoId]);
    const nova = inserirVersao(db, orgA, f.documentoId, 2);
    await analisarDocumento(
      db,
      ctxFlex,
      {
        versaoId: nova,
        leadId: f.leadId,
        organizacao: orgA,
        decisao: 'APROVADO',
        notaInterna: 'NOTA-DA-APROVACAO',
      },
      CTX,
    );

    // A nota da pendência é histórico do pedido. Substituí-la aqui apagaria o
    // que foi escrito na abertura sem valor anterior em lugar nenhum.
    const encerrada = pendenciasDoLead(db, ctxFlex, f.leadId, { organizacao: orgA })[0]!;
    assert.equal(encerrada.notaInterna, 'NOTA-DA-RECUSA');
    // A observação do analista mora na versão, com valor anterior e novo.
    assert.equal(
      versoesDoDocumento(db, ctxFlex, f.documentoId, { organizacao: orgA })[0]!.nota_interna,
      'NOTA-DA-APROVACAO',
    );
  });

  test('lead já decidido não recebe pendência, e a decisão vale', async () => {
    const { db, ctxFlex, orgA } = cenario;
    const lead = inserirLead(db, orgA, 'GANHO');
    const f = dossie(db, orgA, { leadId: lead });

    const r = await analisarDocumento(
      db,
      ctxFlex,
      { versaoId: f.versaoId, leadId: f.leadId, organizacao: orgA, decisao: 'RECUSADO', motivo: MOTIVO },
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
      { versaoId: f.versaoId, leadId: f.leadId, organizacao: orgA, decisao: 'RECUSADO', motivo: MOTIVO },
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
      { versaoId: f.versaoId, leadId: f.leadId, organizacao: orgA, decisao: 'RECUSADO', motivo: MOTIVO },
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
      { versaoId: f.versaoId, leadId: f.leadId, organizacao: orgA, decisao: 'APROVADO' },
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
      { versaoId: f.versaoId, leadId: f.leadId, organizacao: orgA, decisao: 'RECUSADO', motivo: MOTIVO },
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
      { versaoId: 'dvs_que_nao_existe', leadId: inserirLead(db, orgA), organizacao: orgA, decisao: 'APROVADO' },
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
        { versaoId: f.versaoId, leadId: f.leadId, organizacao: orgA, decisao: 'APROVADO' },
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
          leadId: f.leadId,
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
        { versaoId: f.versaoId, leadId: f.leadId, organizacao: orgA, decisao: 'APROVADO' },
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
          { versaoId: f.versaoId, leadId: f.leadId, organizacao: orgA, decisao: 'APROVADO' },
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
            { versaoId: f.versaoId, leadId: f.leadId, organizacao: orgA, decisao: 'APROVADO' },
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
      { versaoId: f.versaoId, leadId: f.leadId, organizacao: orgA, decisao: 'APROVADO' },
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
          { versaoId: f.versaoId, leadId: f.leadId, organizacao: null as never, decisao: 'APROVADO' },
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
      { versaoId: f.versaoId, leadId: f.leadId, organizacao: orgB, decisao: 'APROVADO' },
      CTX,
    );
    assert.equal(r.ok === false && r.motivo, 'versao_inexistente');
    assert.equal(versoesDoDocumento(db, ctxFlex, f.documentoId, { organizacao: orgA })[0]!.decisao, null);
  });

  test('a guarda de tenant é da própria função, não só do repositório', async () => {
    // `escopoDeDados` é o que recusa travessia dentro de `analisarDocumento`.
    // O teste precisa de um contexto que **alcance** a função — sessão de
    // cliente para em `exigirPermissao` antes disso, então o papel aqui é da
    // Flex e o pedido é de uma organização que não é a dona do documento.
    const { db, orgA, orgB } = cenario;
    const f = dossie(db, orgA);
    const ctx = ctxComPapel(db, 'COMERCIAL');

    const r = await analisarDocumento(
      db,
      ctx,
      { versaoId: f.versaoId, leadId: f.leadId, organizacao: orgB, decisao: 'APROVADO' },
      CTX,
    );
    assert.equal(r.ok === false && r.motivo, 'versao_inexistente');

    // E cliente com papel de cliente não chega nem perto: a permissão
    // `documento.analisar` é de Painel no catálogo.
    await assert.rejects(
      () =>
        analisarDocumento(
          db,
          cenario.ctxClienteB,
          { versaoId: f.versaoId, leadId: f.leadId, organizacao: orgA, decisao: 'APROVADO' },
          CTX,
        ),
      PermissaoNegadaError,
    );
  });

  test('a decisão de uma empresa não aparece na leitura da outra', async () => {
    const { db, ctxFlex, ctxClienteB, orgA } = cenario;
    const f = dossie(db, orgA);
    await analisarDocumento(
      db,
      ctxFlex,
      { versaoId: f.versaoId, leadId: f.leadId, organizacao: orgA, decisao: 'APROVADO' },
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
      { versaoId: f.versaoId, leadId: f.leadId, organizacao: orgA, decisao: 'RECUSADO', motivo: MOTIVO },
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

    // O autor (seção 8). Sem estes asserts, trocar `contexto.ator` por
    // `ATOR_SISTEMA` deixaria toda decisão documental anônima na trilha e a
    // suíte inteira continuaria verde.
    assert.equal(linha.ator_tipo, 'USUARIO');
    assert.equal(linha.ator_user_id, 'usr_f');
    assert.equal(linha.origem_area, 'PAINEL');
    assert.equal(linha.origem_ip, '198.51.100.9');
    // E a trilha concorda com a coluna da própria versão.
    assert.equal(
      versoesDoDocumento(db, ctxFlex, f.documentoId, { organizacao: orgA })[0]!
        .decidido_por_user_id,
      linha.ator_user_id,
    );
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
      { versaoId: f.versaoId, leadId: f.leadId, organizacao: orgA, decisao: 'REENVIAR', motivo: MOTIVO },
      CTX,
    );
    const detalhe = JSON.parse(String(trilha(db, ACAO_ANALISE.decidida)[0]!.detalhe)) as {
      statusDocumento: string;
    };
    assert.equal(detalhe.statusDocumento, statusDoDocumento({ decisao: 'REENVIAR' }));
    assert.equal(detalhe.statusDocumento, statusNaLeitura(db, ctxFlex, f.documentoId, orgA));
  });
});

// ---------------------------------------------------------------------------

/**
 * Recorte por cadastro, e não só por organização (D-269, tarefa 3.29).
 *
 * `analisarDocumento` lia a versão e o dossiê só por `(id, organization_id)`.
 * Uma empresa pode ter um cadastro aberto e outros fechados, então o
 * `versaoId` de um cadastro vizinho, posto no formulário à mão, decidia sobre
 * documento que a ficha aberta nunca mostrou — e `refletirNoLead` abria
 * pendência e movia o status **do outro cadastro**, com a trilha dizendo
 * "salvo" sobre o cadastro errado (seção 8).
 */
describe('recorte por cadastro', () => {
  test('versão de outro cadastro da mesma empresa não é decidida por esta ficha', async () => {
    const { db, ctxFlex, orgA } = cenario;
    // A empresa tem um cadastro aberto e um fechado — `idx_leads_org_aberto`
    // deixa só um aberto —, que é a situação em que o id do vizinho existe.
    const aqui = dossie(db, orgA);
    const vizinho = dossie(db, orgA, { leadId: inserirLead(db, orgA, 'ARQUIVADO') });

    const r = await analisarDocumento(
      db,
      ctxFlex,
      {
        versaoId: vizinho.versaoId,
        leadId: aqui.leadId,
        organizacao: orgA,
        decisao: 'RECUSADO',
        motivo: MOTIVO,
      },
      CTX,
    );

    // Mesma resposta de id que não existe: a recusa não revela que o registro
    // existe em outro cadastro.
    assert.equal(r.ok, false);
    assert.equal(r.ok === false && r.motivo, 'versao_inexistente');

    const versao = versoesDoDocumento(db, ctxFlex, vizinho.documentoId, { organizacao: orgA })[0]!;
    assert.equal(versao.decisao, null, 'a decisão caiu no documento do cadastro vizinho');
    assert.equal(
      pendenciasVivas(db, ctxFlex, vizinho.leadId, { organizacao: orgA }).length,
      0,
      'a recusa abriu pendência no cadastro vizinho',
    );
    assert.equal(
      db.one<{ total: number }>(
        'SELECT COUNT(*) AS total FROM audit_log WHERE entidade_id = ?',
        [vizinho.versaoId],
      )?.total,
      0,
      'a trilha registrou decisão sobre o cadastro vizinho',
    );
  });

  test('o dossiê sem cadastro continua decidível pela ficha do cadastro aberto', async () => {
    const { db, ctxFlex, orgA } = cenario;
    // É o dossiê que `enviarDocumento` grava com `lead_id` nulo: é da empresa,
    // e a ficha do cadastro aberto o mostra (D-263).
    const semCadastro = dossie(db, orgA, { leadId: null });
    const aberto = inserirLead(db, orgA);

    const r = await analisarDocumento(
      db,
      ctxFlex,
      { versaoId: semCadastro.versaoId, leadId: aberto, organizacao: orgA, decisao: 'APROVADO' },
      CTX,
    );

    assert.equal(r.ok, true, JSON.stringify(r));
    assert.equal(r.ok && r.status, 'APROVADO');
  });

  test('cadastro de outra empresa no mesmo pedido não alcança o documento', async () => {
    const { db, ctxFlex, orgA, orgB } = cenario;
    const aqui = dossie(db, orgA);
    const deB = dossie(db, orgB);
    assert.notEqual(deB.leadId, '');

    // Organização da requisição é a de A, o cadastro é o de B: as duas
    // conferências são independentes, e a leitura não devolve nada.
    const r = await analisarDocumento(
      db,
      ctxFlex,
      { versaoId: aqui.versaoId, leadId: deB.leadId, organizacao: orgA, decisao: 'APROVADO' },
      CTX,
    );
    assert.equal(r.ok === false && r.motivo, 'versao_inexistente');
  });
});

// ---------------------------------------------------------------------------

/**
 * A leitura que decide a escrita mora na transação (D-212, D-264, tarefa 3.29).
 *
 * A versão lida é o `antes` da trilha e é ela que decide se há escrita. Lida
 * antes do `BEGIN`, a decisão de quem perdeu a corrida gravava trilha com
 * `valor_anterior` que nunca existiu e — por o `antes` velho coincidir com o
 * `depois` — apagava motivo e nota interna da concorrente **sem** nenhuma
 * linha de auditoria. A nota interna é o único dado pessoal que a aplicação
 * remove (seção 8).
 */
describe('corrida na decisão documental', () => {
  test('a trilha descreve a decisão que de fato substituiu, e a nota não some calada', async () => {
    const { db, ctxFlex, orgA } = cenario;
    const f = dossie(db, orgA);

    // Entre a leitura e a escrita, um colega recusa a mesma versão e escreve
    // nota interna com dado pessoal.
    const dbComCorrida = comIntercalacao(db, () => {
      db.run(
        `UPDATE documento_versoes
            SET decisao = 'RECUSADO', decidido_em = ?, motivo = ?, nota_interna = ?
          WHERE id = ?`,
        [AGORA, MOTIVO, 'CPF 123.456.789-00 confere', f.versaoId],
      );
    });

    const r = await analisarDocumento(
      dbComCorrida,
      ctxFlex,
      {
        versaoId: f.versaoId,
        leadId: f.leadId,
        organizacao: orgA,
        decisao: 'APROVADO',
        // Campo em branco é o caminho pelo qual a aplicação **apaga** a nota.
        notaInterna: '',
      },
      CTX,
    );
    assert.equal(r.ok, true, JSON.stringify(r));

    const eventos = trilha(db, ACAO_ANALISE.decidida);
    const decisao = eventos.find((e) => e.campo === 'decisao');
    assert.equal(
      decisao?.valor_anterior,
      'RECUSADO',
      'a trilha diz que aprovou uma versão sem decisão, e a recusa do colega já estava gravada',
    );
    assert.equal(decisao?.valor_novo, 'APROVADO');

    // A aprovação apaga motivo e nota — e isso é legítimo. O que não é
    // legítimo é apagá-los sem a linha que diz qual era o valor anterior.
    const versao = versoesDoDocumento(db, ctxFlex, f.documentoId, { organizacao: orgA })[0]!;
    assert.equal(versao.nota_interna, null);
    const nota = eventos.find((e) => e.campo === 'nota_interna');
    assert.equal(
      nota?.valor_anterior,
      'CPF 123.456.789-00 confere',
      'a nota interna foi removida sem trilha do valor anterior (seção 8)',
    );
  });
});

/**
 * O dossiê sem cadastro repercute no cadastro da ficha (D-263, tarefa 3.29).
 *
 * A ficha do cadastro aberto mostra o dossiê que nasceu sem cadastro, e desde
 * o recorte desta tarefa ele também é decidido por ali. Recusá-lo tem de abrir
 * pedido de complementação em algum cadastro: sem isso a tela dizia "salvo", o
 * interessado nunca era avisado e nada ficava registrado como dispensado.
 */
describe('efeito no cadastro do dossiê sem cadastro', () => {
  test('a recusa abre pendência no cadastro da ficha e avisa o representante', async () => {
    const { db, ctxFlex, orgA } = cenario;
    const semCadastro = dossie(db, orgA, { leadId: null });
    const aberto = inserirLead(db, orgA);

    const r = await analisarDocumento(
      db,
      ctxFlex,
      {
        versaoId: semCadastro.versaoId,
        leadId: aberto,
        organizacao: orgA,
        decisao: 'RECUSADO',
        motivo: MOTIVO,
      },
      CTX,
    );

    assert.equal(r.ok, true, JSON.stringify(r));
    assert.notEqual(r.ok && r.pendenciaId, null, 'a recusa não abriu pendência nenhuma');
    assert.equal(r.ok && r.pendenciaDispensada, null);
    assert.equal(r.ok && r.statusLead, 'AGUARDANDO_DOCUMENTOS');

    const vivas = pendenciasVivas(db, ctxFlex, aberto, { organizacao: orgA });
    assert.equal(vivas.length, 1);
    assert.equal(vivas[0]!.descricao, MOTIVO, 'o interessado lê o motivo que a equipe escreveu');
  });

  test('aprovar o irmão não encerra o pedido enquanto o dossiê órfão do tipo devolve', async () => {
    const { db, ctxFlex, orgA } = cenario;
    const aberto = inserirLead(db, orgA);
    // Dois dossiês do mesmo tipo na mesma ficha: um do cadastro, um órfão.
    const orfao = dossie(db, orgA, { leadId: null, chaveTipo: 'PROCURACAO' });
    const doCadastro = dossie(db, orgA, { leadId: aberto, chaveTipo: 'PROCURACAO' });

    await analisarDocumento(
      db,
      ctxFlex,
      {
        versaoId: orfao.versaoId,
        leadId: aberto,
        organizacao: orgA,
        decisao: 'RECUSADO',
        motivo: MOTIVO,
      },
      CTX,
    );
    assert.equal(pendenciasVivas(db, ctxFlex, aberto, { organizacao: orgA }).length, 1);

    const r = await analisarDocumento(
      db,
      ctxFlex,
      { versaoId: doCadastro.versaoId, leadId: aberto, organizacao: orgA, decisao: 'APROVADO' },
      CTX,
    );

    assert.equal(r.ok && r.pendenciaDispensada, 'outro_dossie_do_tipo_pendente');
    assert.equal(
      pendenciasVivas(db, ctxFlex, aberto, { organizacao: orgA }).length,
      1,
      'o pedido foi encerrado com a procuração órfã ainda recusada',
    );
  });
});
