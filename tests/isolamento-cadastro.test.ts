/**
 * Isolamento entre empresas na superfície do cadastro (tarefa 2.16).
 *
 * `tests/isolamento.test.ts` prova o **mecanismo**: a organização vem da
 * sessão, o repositório recusa consulta sem filtro, a sessão não atravessa
 * área nem empresa. Este arquivo prova que cada **entidade nova da fase 2** usa
 * esse mecanismo de verdade: lead, rascunho, documento, versão de documento,
 * link assinado, resposta de questionário e pendência de complementação.
 *
 * A forma do teste é sempre a mesma, e é a que a especificação manda na seção
 * 8: a empresa A tem em mãos o **id real** de um registro da empresa B — o
 * ataque que não depende de adivinhar nada — e tenta ler e escrever com ele.
 * Em todos os casos, o resultado tem de ser "não encontrado", e o registro da
 * B tem de sair intacto.
 *
 * Duas regras que estes testes também cobram:
 *
 *  * **a recusa não revela a existência.** Id de outra empresa e id inventado
 *    recebem a mesma resposta. Diferença entre as duas transforma a lista de
 *    ids num oráculo que diz quais empresas existem;
 *  * **a recusa não produz efeito.** Nada do que a A tentou pode aparecer no
 *    dado da B, nem como linha nova, nem como coluna mudada.
 */
import { test, describe, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { bancoMigrado } from './ajuda/banco.ts';
import { ctxComPapel } from './ajuda/cenario.ts';
import type { Banco } from '../lib/db/driver.ts';
import { criarSessao } from '../lib/auth/sessao.ts';
import { contextoDaSessao, type Contexto } from '../lib/tenant/contexto.ts';
import { definirEscritor } from '../lib/log.ts';
import { documentoLegal } from '../lib/dominio/legal.ts';
import { criarContaRepresentante } from '../lib/cadastro/conta-representante.ts';
import { cadastroAberto, contatosDoCadastro, salvarDadosEmpresa } from '../lib/cadastro/dados-empresa.ts';
import { lerRascunho, salvarRascunho, descartarRascunho } from '../lib/cadastro/rascunho.ts';
import { respostasDoCadastro, salvarQuestionario } from '../lib/cadastro/questionario.ts';
import {
  documentosDaOrganizacao,
  enviarDocumento,
  versoesDoDocumento,
} from '../lib/documentos/upload.ts';
import {
  acessosDoDocumento,
  emitirLinkDeDocumento,
  entregarDocumento,
} from '../lib/documentos/acesso.ts';
import { criarArmazenamentoLocal, type PortaArmazenamento } from '../lib/integracoes/armazenamento/index.ts';
import { criarAntivirusDev } from '../lib/integracoes/antivirus/dev.ts';
import { criarPortaEmailDev, definirPortaEmail } from '../lib/integracoes/email/index.ts';
import { exigenciasDeDocumento } from '../lib/cadastro/envio.ts';
import {
  complementacoesVisiveis,
  pendenciasDoLead,
  responderComplementacao,
  solicitarComplementacao,
} from '../lib/cadastro/complementacao.ts';

definirEscritor(() => {});

const T0 = new Date('2026-11-25T12:00:00.000Z');
const T1 = new Date('2026-11-26T12:00:00.000Z');
const ORIGEM = { area: 'CENTRAL' as const, ip: '203.0.113.7', userAgent: 'Mozilla/5.0' };
const ORIGEM_PAINEL = { area: 'PAINEL' as const, ip: '203.0.113.9', userAgent: 'Mozilla/5.0' };
/** Id que não existe em empresa nenhuma, para comparar a resposta da recusa. */
const ID_INVENTADO = 'doc_00000000000000000000000000000000';

type Empresa = {
  ctx: Contexto;
  leadId: string;
  orgId: string;
  userId: string;
  ator: { tipo: 'USUARIO'; userId: string; email: string };
  documentoId: string;
  versaoId: string;
  pendenciaId: string;
};

let db: Banco;
let armazenamento: PortaArmazenamento;
let pasta: string;
let alfa: Empresa;
let beta: Empresa;
let ctxFlex: Contexto;

/** PDF mínimo que passa pela conferência de assinatura do conteúdo. */
function pdf(texto: string): Uint8Array {
  return new TextEncoder().encode(`%PDF-1.4\n% ${texto}\n`);
}

async function montarEmpresa(sufixo: string, cnpj: string): Promise<Empresa> {
  const email = `ana@${sufixo}.test`;
  const criacao = criarContaRepresentante(
    db,
    {
      nome: `Ana de ${sufixo}`,
      email,
      telefone: '(41) 99999-8888',
      cargo: 'REPRESENTANTE_LEGAL',
      senha: 'SenhaBoaDeTeste!2026',
      razaoSocial: `${sufixo} Leilões Ltda`,
      cnpj,
      aceitouAviso: true,
      versaoAviso: documentoLegal('AVISO_CADASTRO').versao,
    },
    { origem: { area: 'PUBLICO' }, agora: T0 },
  );
  assert.equal(criacao.ok, true);
  if (!criacao.ok) throw new Error('cenário inválido');

  const { sessao } = criarSessao(
    db,
    { userId: criacao.userId, escopo: 'CLIENTE', organizationId: criacao.organizationId },
    T0,
  );
  const ctx = contextoDaSessao(db, sessao);
  const ator = { tipo: 'USUARIO' as const, userId: criacao.userId, email };

  salvarDadosEmpresa(
    db,
    ctx,
    {
      razaoSocial: `${sufixo} Leilões Ltda`,
      cep: '80010-010',
      logradouro: `Rua de ${sufixo}`,
      numero: '100',
      bairro: 'Centro',
      cidade: 'Curitiba',
      uf: 'PR',
      emailGeral: `contato@${sufixo}.test`,
      telefoneGeral: '(41) 3333-4444',
      representanteNome: `Ana de ${sufixo}`,
      representanteCargo: 'Sócia administradora',
    },
    { ator, origem: ORIGEM, agora: T0 },
  );

  salvarRascunho(
    db,
    ctx,
    { etapa: 'empresa', campos: { nomeFantasia: `rascunho secreto de ${sufixo}` } },
    { ator, origem: ORIGEM, agora: T0 },
  );

  salvarQuestionario(
    db,
    ctx,
    { funcionarios: { numero: sufixo === 'alfa' ? '42' : '77' } },
    { ator, origem: ORIGEM, agora: T0 },
  );

  const chave = exigenciasDeDocumento(db, ctx, cadastroAberto(db, ctx)?.id ?? null).find(
    (e) => e.obrigatoriedade === 'OBRIGATORIO',
  )?.chave;
  assert.ok(chave, 'o catálogo precisa de ao menos um documento obrigatório');
  const envio = await enviarDocumento(
    db,
    ctx,
    {
      chaveTipo: chave,
      arquivo: {
        nomeOriginal: `${sufixo}.pdf`,
        tipoMime: 'application/pdf',
        conteudo: pdf(`conteudo de ${sufixo}`),
      },
    },
    { ator, origem: ORIGEM, agora: T0, armazenamento, antivirus: criarAntivirusDev() },
  );
  assert.equal(envio.ok, true);
  if (!envio.ok) throw new Error('cenário inválido');

  // O cadastro entra em análise para a equipe poder abrir pendência.
  db.run("UPDATE leads SET status = 'EM_ANALISE', protocolo = ?, enviado_em = ? WHERE id = ?", [
    `FX-2026-${sufixo.slice(0, 2).toUpperCase()}23KQ`,
    T0.toISOString(),
    criacao.leadId,
  ]);

  const pedido = await solicitarComplementacao(
    db,
    ctxFlex,
    {
      leadId: criacao.leadId,
      organizacao: criacao.organizationId,
      tipo: 'DADO',
      descricao: `Pendência que só a empresa ${sufixo} pode ver na Central.`,
      notaInterna: `nota interna de ${sufixo}`,
    },
    {
      ator: { tipo: 'USUARIO', userId: ctxFlex.userId, email: 'comercial@flex.test' },
      origem: ORIGEM_PAINEL,
      agora: T0,
    },
  );
  assert.equal(pedido.ok, true);
  if (!pedido.ok) throw new Error('cenário inválido');

  return {
    ctx,
    leadId: criacao.leadId,
    orgId: criacao.organizationId,
    userId: criacao.userId,
    ator,
    documentoId: envio.documentoId,
    versaoId: envio.versaoId,
    pendenciaId: pedido.pendenciaId,
  };
}

before(async () => {
  pasta = mkdtempSync(join(tmpdir(), 'flex-iso-cad-'));
  armazenamento = criarArmazenamentoLocal({ raiz: pasta });
  definirPortaEmail(criarPortaEmailDev());
  db = bancoMigrado();
  ctxFlex = ctxComPapel(db, 'COMERCIAL');
  alfa = await montarEmpresa('alfa', '11222333000181');
  beta = await montarEmpresa('beta', '44555666000181');
});

after(() => {
  rmSync(pasta, { recursive: true, force: true });
});

// ---------------------------------------------------------------------------
// Lead e contatos
// ---------------------------------------------------------------------------

describe('isolamento do lead do cadastro', () => {
  test('cada empresa lê o próprio cadastro, e só ele', () => {
    assert.equal(cadastroAberto(db, alfa.ctx)?.id, alfa.leadId);
    assert.equal(cadastroAberto(db, beta.ctx)?.id, beta.leadId);
  });

  test('os contatos pedidos com o lead da outra empresa voltam vazios', () => {
    const daBeta = contatosDoCadastro(db, beta.ctx, beta.leadId);
    assert.ok(Object.keys(daBeta).length >= 0);
    // Mesmo id, sessão errada: nada.
    assert.deepEqual(contatosDoCadastro(db, alfa.ctx, beta.leadId), {});
  });

  test('nenhuma escrita da Alfa alcança a linha do lead da Beta', () => {
    const antes = db.one<Record<string, unknown>>('SELECT * FROM leads WHERE id = ?', [
      beta.leadId,
    ]);

    // `salvarDadosEmpresa` não **aceita** id de lead: resolve o cadastro pela
    // sessão. Então o ataque possível é a escrita vazar por engano de filtro, e
    // é isso que se mede — o resultado da chamada nem importa aqui (nesta massa
    // o cadastro da Alfa já está em análise, e a edição é recusada por isso).
    salvarDadosEmpresa(
      db,
      alfa.ctx,
      {
        razaoSocial: 'Alfa tentando renomear a Beta',
        cep: '80010-010',
        logradouro: 'Rua de alfa',
        numero: '100',
        bairro: 'Centro',
        cidade: 'Curitiba',
        uf: 'PR',
        emailGeral: 'contato@alfa.test',
        telefoneGeral: '(41) 3333-4444',
        representanteNome: 'Ana de alfa',
        representanteCargo: 'Sócia administradora',
      },
      { ator: alfa.ator, origem: ORIGEM, agora: T1 },
    );
    salvarRascunho(
      db,
      alfa.ctx,
      { etapa: 'empresa', campos: { nomeFantasia: 'Alfa escrevendo de novo' } },
      { ator: alfa.ator, origem: ORIGEM, agora: T1 },
    );

    const depois = db.one<Record<string, unknown>>('SELECT * FROM leads WHERE id = ?', [
      beta.leadId,
    ]);
    assert.deepEqual(depois, antes);
  });
});

// ---------------------------------------------------------------------------
// Rascunho
// ---------------------------------------------------------------------------

describe('isolamento do rascunho', () => {
  test('o rascunho da outra empresa não é lido nem com o id do lead dela', () => {
    assert.ok(lerRascunho(db, beta.ctx, beta.leadId), 'a Beta tem rascunho');
    assert.equal(lerRascunho(db, alfa.ctx, beta.leadId), null);
  });

  test('descartar o rascunho da sessão não toca o da outra empresa', () => {
    const antes = lerRascunho(db, beta.ctx, beta.leadId);
    assert.ok(antes);

    descartarRascunho(db, alfa.ctx, { etapa: 'empresa' }, { ator: alfa.ator, origem: ORIGEM, agora: T1 });

    const depois = lerRascunho(db, beta.ctx, beta.leadId);
    assert.deepEqual(depois?.dados, antes.dados);
  });
});

// ---------------------------------------------------------------------------
// Questionário
// ---------------------------------------------------------------------------

describe('isolamento das respostas do questionário', () => {
  test('as respostas pedidas com o lead da outra empresa voltam vazias', () => {
    const daBeta = respostasDoCadastro(db, beta.ctx, beta.leadId);
    assert.equal(daBeta.funcionarios?.valor_numero, 77);

    assert.deepEqual(respostasDoCadastro(db, alfa.ctx, beta.leadId), {});
  });

  test('gravar resposta não cruza de empresa', () => {
    salvarQuestionario(
      db,
      alfa.ctx,
      { funcionarios: { numero: '999' } },
      { ator: alfa.ator, origem: ORIGEM, agora: T1 },
    );
    assert.equal(respostasDoCadastro(db, beta.ctx, beta.leadId).funcionarios?.valor_numero, 77);
  });
});

// ---------------------------------------------------------------------------
// Documentos
// ---------------------------------------------------------------------------

describe('isolamento dos documentos', () => {
  test('a lista de uma empresa não traz dossiê da outra', () => {
    const daAlfa = documentosDaOrganizacao(db, alfa.ctx).map((d) => d.documento.id);
    assert.ok(daAlfa.includes(alfa.documentoId));
    assert.equal(daAlfa.includes(beta.documentoId), false);
  });

  test('as versões do documento da outra empresa voltam vazias', () => {
    assert.ok(versoesDoDocumento(db, beta.ctx, beta.documentoId).length > 0);
    assert.deepEqual(versoesDoDocumento(db, alfa.ctx, beta.documentoId), []);
  });

  test('o link assinado do documento da outra empresa não é emitido', () => {
    const r = emitirLinkDeDocumento(
      db,
      alfa.ctx,
      { documentoId: beta.documentoId, acao: 'VISUALIZACAO' },
      { ator: alfa.ator, origem: ORIGEM, agora: T1 },
    );
    assert.equal(r.ok, false);
    if (r.ok) return;
    assert.equal(r.motivo, 'nao_encontrado');

    // Id inventado recebe a mesma resposta: a recusa não vira oráculo de
    // existência.
    const inventado = emitirLinkDeDocumento(
      db,
      alfa.ctx,
      { documentoId: ID_INVENTADO, acao: 'VISUALIZACAO' },
      { ator: alfa.ator, origem: ORIGEM, agora: T1 },
    );
    assert.equal(inventado.ok, false);
    if (!inventado.ok) assert.equal(inventado.motivo, r.motivo);
  });

  test('o link legítimo de uma empresa não entrega o arquivo para a outra', async () => {
    const emitido = emitirLinkDeDocumento(
      db,
      beta.ctx,
      { documentoId: beta.documentoId, acao: 'VISUALIZACAO' },
      { ator: beta.ator, origem: ORIGEM, agora: T1 },
    );
    assert.equal(emitido.ok, true);
    if (!emitido.ok) return;

    // O link é válido — foi emitido agora, pela dona do documento. O que o
    // recusa é a sessão de quem o apresenta.
    const entrega = await entregarDocumento(db, alfa.ctx, emitido.token, {
      ator: alfa.ator,
      origem: ORIGEM,
      agora: T1,
      armazenamento,
    });
    assert.equal(entrega.ok, false);
  });

  test('o histórico de acesso do documento da outra empresa volta vazio', () => {
    assert.deepEqual(acessosDoDocumento(db, alfa.ctx, beta.documentoId), []);
  });

  test('enviar documento grava na organização da sessão, não na do dossiê pedido', async () => {
    const chave = exigenciasDeDocumento(db, alfa.ctx, cadastroAberto(db, alfa.ctx)?.id ?? null).find(
      (e) => e.obrigatoriedade === 'OBRIGATORIO',
    )?.chave;
    assert.ok(chave);

    const antes = versoesDoDocumento(db, beta.ctx, beta.documentoId).length;
    const envio = await enviarDocumento(
      db,
      alfa.ctx,
      {
        chaveTipo: chave,
        arquivo: {
          nomeOriginal: 'alfa-2.pdf',
          tipoMime: 'application/pdf',
          conteudo: pdf('segunda versao da alfa'),
        },
      },
      { ator: alfa.ator, origem: ORIGEM, agora: T1, armazenamento, antivirus: criarAntivirusDev() },
    );
    assert.equal(envio.ok, true);
    if (!envio.ok) return;

    assert.notEqual(envio.documentoId, beta.documentoId);
    assert.equal(versoesDoDocumento(db, beta.ctx, beta.documentoId).length, antes);
  });
});

// ---------------------------------------------------------------------------
// Pendências de complementação
// ---------------------------------------------------------------------------

describe('isolamento das pendências de complementação', () => {
  test('a visão da Central não traz pendência da outra empresa', () => {
    const daBeta = complementacoesVisiveis(db, beta.ctx, beta.leadId, T1);
    assert.equal(daBeta.length, 1);
    assert.match(daBeta[0]?.descricao ?? '', /empresa beta/);

    assert.deepEqual(complementacoesVisiveis(db, alfa.ctx, beta.leadId, T1), []);
  });

  test('responder com o id da pendência da outra empresa não a toca', () => {
    const r = responderComplementacao(
      db,
      alfa.ctx,
      { pendenciaId: beta.pendenciaId, mensagem: 'resposta que não deveria entrar' },
      { ator: alfa.ator, origem: ORIGEM, agora: T1 },
    );
    assert.equal(r.ok, false);
    if (!r.ok) assert.equal(r.motivo, 'pendencia_inexistente');

    const linha = db.one<{ status: string }>('SELECT status FROM lead_pendencias WHERE id = ?', [
      beta.pendenciaId,
    ]);
    assert.equal(linha?.status, 'ABERTA');
  });

  test('a equipe da Flex precisa acertar a organização, não só o id', () => {
    // Com a organização da Alfa, a pendência da Beta não existe.
    assert.deepEqual(
      pendenciasDoLead(db, ctxFlex, beta.leadId, { organizacao: alfa.orgId }),
      [],
    );
    // Com a da Beta, existe — inclusive com a nota interna, que é do Painel.
    const certas = pendenciasDoLead(db, ctxFlex, beta.leadId, { organizacao: beta.orgId });
    assert.equal(certas.length, 1);
    assert.equal(certas[0]?.notaInterna, 'nota interna de beta');
  });

  test('a nota interna não aparece em nenhuma visão de cliente', () => {
    const tudo = JSON.stringify([
      complementacoesVisiveis(db, alfa.ctx, alfa.leadId, T1),
      complementacoesVisiveis(db, beta.ctx, beta.leadId, T1),
    ]);
    assert.equal(tudo.includes('nota interna'), false);
  });
});

// ---------------------------------------------------------------------------
// A trilha de auditoria também é por empresa
// ---------------------------------------------------------------------------

describe('isolamento da trilha de auditoria do cadastro', () => {
  test('o evento aponta para a organização dona do registro, e não para a outra', () => {
    // A pergunta é "de quem é o registro que este evento descreve", e a
    // resposta precisa vir da tabela do registro — não de uma lista de ids
    // conhecidos. Conferir só que a organização do evento está entre as duas
    // deixaria passar justamente o caso que interessa: evento da Alfa gravado
    // com a organização da Beta.
    const tabelas = [
      ['leads', 'leads'],
      ['documentos', 'documentos'],
      ['lead_pendencias', 'lead_pendencias'],
      ['cadastro_rascunhos', null],
    ] as const;

    let conferidos = 0;
    for (const [entidade, tabela] of tabelas) {
      const eventos = db.query<{ id: string; entidade_id: string | null; organization_id: string }>(
        'SELECT id, entidade_id, organization_id FROM audit_log WHERE entidade = ?',
        [entidade],
      );
      for (const evento of eventos) {
        if (!evento.entidade_id) continue;
        // `cadastro_rascunhos` não guarda organização: o dono vem pelo lead.
        const dono =
          tabela === null
            ? db.one<{ organization_id: string }>(
                `SELECT l.organization_id
                   FROM cadastro_rascunhos r
                   JOIN leads l ON l.id = r.lead_id
                  WHERE r.id = ?`,
                [evento.entidade_id],
              )
            : db.one<{ organization_id: string }>(
                `SELECT organization_id FROM ${tabela} WHERE id = ?`,
                [evento.entidade_id],
              );
        if (!dono) continue;
        assert.equal(
          evento.organization_id,
          dono.organization_id,
          `evento ${evento.id} de ${entidade} aponta para a organização errada`,
        );
        conferidos += 1;
      }
    }

    // Sem esta linha o teste passaria com zero evento conferido, que é a
    // forma mais silenciosa de um teste de isolamento não testar nada.
    assert.ok(conferidos >= 4, `esperava eventos das duas empresas, conferi ${conferidos}`);
  });

  test('o evento da versão enviada pela Beta aponta para a organização da Beta', () => {
    // O envio aceito grava em `documento_versoes` (o evento de `documentos` é
    // o da recusa, que não tem id). A pergunta é a mesma: de quem é o registro.
    const evento = db.one<{ organization_id: string }>(
      'SELECT organization_id FROM audit_log WHERE entidade = ? AND entidade_id = ? LIMIT 1',
      ['documento_versoes', beta.versaoId],
    );
    assert.equal(evento?.organization_id, beta.orgId);
  });
});
