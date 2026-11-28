/**
 * Documentos da empresa na Central (tarefa 4.7, seção 5.2).
 *
 * O que este arquivo afirma:
 *
 *  1. **a pasta é da empresa da sessão**: arquivo de Beta não aparece para
 *     Alfa, nem na lista, nem no histórico, nem com a trilha forjada para
 *     apontar para a versão da outra empresa;
 *  2. **cada função confere a própria permissão e o próprio escopo** (D-250,
 *     D-252): sessão da Flex é recusada por escopo, e perfil sem
 *     `documento.ler` não lê a lista, o histórico nem o total;
 *  3. **a pasta responde pela empresa inteira**, e não pelo cadastro aberto:
 *     documento de cadastro anterior continua sendo documento da empresa — é o
 *     que distingue esta tela do passo da seção 4.4;
 *  4. **a tela não promete o que o servidor nega**: `podeEnviar` vem da
 *     permissão `documento.enviar`, que consulta e técnico não têm;
 *  5. **o histórico é envio mais decisão**, com tipo, versão e autor, e sem
 *     ação interna da Flex;
 *  6. **as solicitações são só as de documento**: pedido de informação se
 *     responde no cadastro, não aqui;
 *  7. **o corte do histórico é honesto**: o total conta o mesmo recorte da
 *     lista.
 */
import { test, describe, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { cenarioDuasEmpresas, ctxComPapel, T0, type Cenario } from '../ajuda/cenario.ts';
import type { Banco } from '../../lib/db/driver.ts';
import type { Contexto } from '../../lib/tenant/contexto.ts';
import { EscopoIncorretoError, PermissaoNegadaError } from '../../lib/auth/rbac.ts';
import { definirEscritor } from '../../lib/log.ts';
import {
  historicoDeDocumentos,
  meusDocumentos,
  totalDoHistoricoDeDocumentos,
} from '../../lib/central/documentos.ts';
import { enviarDocumento, type ContextoEnvio } from '../../lib/documentos/upload.ts';
import { analisarDocumento, type ContextoAnalise } from '../../lib/documentos/analise.ts';
import {
  criarArmazenamentoLocal,
  type PortaArmazenamentoLocal,
} from '../../lib/integracoes/armazenamento/local.ts';
import { criarAntivirusDev } from '../../lib/integracoes/antivirus/index.ts';

definirEscritor(() => {});

const AGORA = T0.toISOString();
/** Nome do tipo no catálogo semeado: a tela mostra o nome de agora, inteiro. */
const NOME_CNPJ = 'Cartão CNPJ ou comprovante de inscrição e situação cadastral';
const MOTIVO = 'O arquivo está ilegível na página do CNPJ. Envie outra cópia.';

let cenario: Cenario;
let armazenamento: PortaArmazenamentoLocal;
let antivirus: ReturnType<typeof criarAntivirusDev>;
let sequencia = 0;

/** PDF mínimo: assinatura de verdade, conteúdo irrelevante. */
function pdf(extra = 'conteudo'): Uint8Array {
  return new TextEncoder().encode(`%PDF-1.7\n${extra}\n%%EOF\n`);
}

function contextoDeEnvio(extra: Partial<ContextoEnvio> = {}): ContextoEnvio {
  return {
    ator: { tipo: 'USUARIO', userId: 'usr_a', email: 'ana@alfa.test', nome: 'Ana (Alfa)' },
    origem: { area: 'CENTRAL', ip: '198.51.100.7', userAgent: 'teste' },
    agora: T0,
    armazenamento,
    antivirus,
    ...extra,
  };
}

const CTX_FLEX: ContextoAnalise = {
  ator: { tipo: 'USUARIO', userId: 'usr_f', email: 'caio@flex.test', nome: 'Caio (Flex)' },
  origem: { area: 'PAINEL', ip: '198.51.100.9', userAgent: 'teste' },
  agora: T0,
};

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
      // Rascunho não tem protocolo nem data de envio; é o CHECK da migração 006.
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

/** Envia um arquivo de verdade pela porta de envio e devolve os ids. */
async function enviar(
  ctx: Contexto,
  opcoes: {
    chaveTipo?: string;
    titulo?: string | null;
    nome?: string;
    documentoId?: string;
    contexto?: Partial<ContextoEnvio>;
  } = {},
): Promise<{ documentoId: string; versaoId: string; numero: number }> {
  const r = await enviarDocumento(
    cenario.db,
    ctx,
    {
      chaveTipo: opcoes.chaveTipo ?? 'CARTAO_CNPJ',
      titulo: opcoes.titulo ?? null,
      documentoId: opcoes.documentoId ?? null,
      arquivo: {
        nomeOriginal: opcoes.nome ?? 'cartao-cnpj.pdf',
        tipoMime: 'application/pdf',
        conteudo: pdf(opcoes.nome ?? String(Math.random())),
      },
    },
    contextoDeEnvio(opcoes.contexto),
  );
  assert.equal(r.ok, true, 'o envio do apoio precisa passar');
  if (!r.ok) throw new Error('inalcançável');
  return { documentoId: r.documentoId, versaoId: r.versaoId, numero: r.numero };
}

function grupo(ctx: Contexto, chave: string) {
  return meusDocumentos(cenario.db, ctx).grupos.find((g) => g.chave === chave);
}

beforeEach(() => {
  cenario = cenarioDuasEmpresas();
  armazenamento = criarArmazenamentoLocal({ raiz: mkdtempSync(join(tmpdir(), 'flex-cdoc-')) });
  antivirus = criarAntivirusDev();
});

afterEach(() => {
  armazenamento.limpar();
  cenario.db.close();
});

// ---------------------------------------------------------------------------
// Isolamento entre empresas
// ---------------------------------------------------------------------------

describe('isolamento entre empresas', () => {
  test('o arquivo de Beta não entra na pasta de Alfa', async () => {
    await enviar(cenario.ctxClienteB, { nome: 'beta-cnpj.pdf' });

    const alfa = meusDocumentos(cenario.db, cenario.ctxClienteA);
    assert.equal(alfa.enviados, 0);
    assert.deepEqual(alfa.historico, []);
    assert.equal(alfa.historicoTotal, 0);

    const beta = meusDocumentos(cenario.db, cenario.ctxClienteB);
    assert.equal(beta.enviados, 1);
    assert.equal(beta.historico.length, 1);
  });

  test('trilha com `entidade_id` de outra empresa não traz o documento dela', async () => {
    const daBeta = await enviar(cenario.ctxClienteB, { nome: 'beta-cnpj.pdf' });

    // A linha é de Alfa — é o que o recorte por empresa lê —, mas aponta para a
    // versão de Beta. A junção repete o recorte, então tipo e título saem
    // nulos em vez de revelarem o documento do vizinho.
    cenario.db.run(
      `INSERT INTO audit_log
         (id, ocorrido_em, origem_area, acao, ator_tipo, ator_nome, organization_id, entidade,
          entidade_id, valor_novo)
       VALUES ('aud_forjado', ?, 'CENTRAL', 'documento.enviado', 'USUARIO', 'Forjado',
               ?, 'documento_versoes', ?, NULL)`,
      [AGORA, cenario.orgA, daBeta.versaoId],
    );

    const linhas = historicoDeDocumentos(cenario.db, cenario.ctxClienteA);
    assert.equal(linhas.length, 1);
    assert.equal(linhas[0]!.tipo, null);
    assert.equal(linhas[0]!.titulo, null);
    // A junção com a versão também repete o recorte: sem ela, o número da
    // versão do vizinho vazava por esta linha forjada.
    assert.equal(linhas[0]!.versao, null);
  });
});

// ---------------------------------------------------------------------------
// Guarda própria
// ---------------------------------------------------------------------------

describe('guarda própria de cada função', () => {
  test('sessão da equipe Flex é recusada por escopo nas três leituras', () => {
    const { db, ctxFlex } = cenario;
    assert.throws(() => meusDocumentos(db, ctxFlex), EscopoIncorretoError);
    assert.throws(() => historicoDeDocumentos(db, ctxFlex), EscopoIncorretoError);
    assert.throws(() => totalDoHistoricoDeDocumentos(db, ctxFlex), EscopoIncorretoError);
  });

  test('perfil sem `documento.ler` não lê a pasta, o histórico nem o total', () => {
    const ctx = ctxComPapel(cenario.db, 'CLIENTE_CONSULTA', 'org_a');
    const semDocumento = {
      ...ctx,
      permissoes: new Set([...ctx.permissoes].filter((chave) => chave !== 'documento.ler')),
    };

    assert.throws(() => meusDocumentos(cenario.db, semDocumento), PermissaoNegadaError);
    assert.throws(() => historicoDeDocumentos(cenario.db, semDocumento), PermissaoNegadaError);
    assert.throws(
      () => totalDoHistoricoDeDocumentos(cenario.db, semDocumento),
      PermissaoNegadaError,
    );
  });
});

// ---------------------------------------------------------------------------
// A pasta da empresa
// ---------------------------------------------------------------------------

describe('a pasta responde pela empresa', () => {
  test('a lista é o catálogo, e o tipo sem arquivo aparece como ausente', () => {
    const dados = meusDocumentos(cenario.db, cenario.ctxClienteA);

    assert.equal(dados.grupos.length, 6);
    assert.equal(dados.enviados, 0);
    assert.ok(dados.obrigatoriosFaltando > 0);
    assert.equal(dados.grupos[0]!.status, 'AUSENTE');
  });

  test('documento de cadastro anterior continua na pasta da empresa', async () => {
    // O dossiê nasce amarrado ao cadastro mais recente, e depois um cadastro
    // novo é aberto. O passo do cadastro recorta por cadastro (D-261); a pasta
    // da empresa, não — senão o arquivo que a empresa enviou desapareceria.
    const antigo = inserirLead(cenario.db, cenario.orgA, 'GANHO');
    await enviar(cenario.ctxClienteA);
    cenario.db.run('UPDATE documentos SET lead_id = ? WHERE organization_id = ?', [
      antigo,
      cenario.orgA,
    ]);
    inserirLead(cenario.db, cenario.orgA, 'RASCUNHO');

    const dados = meusDocumentos(cenario.db, cenario.ctxClienteA);
    assert.equal(dados.enviados, 1);
    assert.equal(grupo(cenario.ctxClienteA, 'CARTAO_CNPJ')!.status, 'PENDENTE');
  });

  test('substituir recusado de cadastro anterior continua o mesmo dossiê', async () => {
    // O caso que a pasta da empresa cria e o passo do cadastro não tem: um
    // recusado num cadastro já fechado e outro cadastro aberto. A tela mostra
    // o recusado e manda anexar "no mesmo tipo"; sem o id do dossiê indo
    // junto, nascia um segundo "Cartão CNPJ" ao lado, com o aviso de recusa
    // para sempre (a assimetria de D-262 e D-263).
    const antigo = inserirLead(cenario.db, cenario.orgA, 'GANHO');
    const enviado = await enviar(cenario.ctxClienteA, { nome: 'velho.pdf' });
    cenario.db.run('UPDATE documentos SET lead_id = ? WHERE id = ?', [antigo, enviado.documentoId]);
    await analisarDocumento(
      cenario.db,
      cenario.ctxFlex,
      {
        versaoId: enviado.versaoId,
        leadId: antigo,
        organizacao: cenario.orgA,
        decisao: 'RECUSADO',
        motivo: MOTIVO,
      },
      CTX_FLEX,
    );
    inserirLead(cenario.db, cenario.orgA, 'RASCUNHO');

    const antes = meusDocumentos(cenario.db, cenario.ctxClienteA);
    assert.equal(antes.exigindoAcao, 1);
    const alvo = antes.grupos.find((g) => g.chave === 'CARTAO_CNPJ')!.dossies[0]!;

    const novo = await enviar(cenario.ctxClienteA, {
      nome: 'novo.pdf',
      documentoId: alvo.id,
    });
    assert.equal(novo.documentoId, alvo.id, 'a versão nova precisa continuar o mesmo dossiê');
    assert.equal(novo.numero, 2);

    const depois = meusDocumentos(cenario.db, cenario.ctxClienteA);
    const grupoCnpj = depois.grupos.find((g) => g.chave === 'CARTAO_CNPJ')!;
    assert.equal(grupoCnpj.dossies.length, 1, 'nada de dois dossiês do mesmo tipo');
    assert.equal(grupoCnpj.status, 'PENDENTE');
    assert.equal(depois.exigindoAcao, 0, 'o aviso de recusa some quando a cópia nova chega');
  });

  test('dossiê de outra empresa não é aceito como alvo da substituição', async () => {
    const daBeta = await enviar(cenario.ctxClienteB, { nome: 'beta.pdf' });

    const r = await enviarDocumento(
      cenario.db,
      cenario.ctxClienteA,
      {
        chaveTipo: 'CARTAO_CNPJ',
        documentoId: daBeta.documentoId,
        arquivo: {
          nomeOriginal: 'alfa.pdf',
          tipoMime: 'application/pdf',
          conteudo: pdf('alfa'),
        },
      },
      contextoDeEnvio(),
    );

    assert.equal(r.ok, false);
    assert.equal(r.ok === false && r.motivo, 'dossie_desconhecido');
    // Nem versão nova no dossiê de Beta, nem dossiê novo em Alfa.
    assert.equal(meusDocumentos(cenario.db, cenario.ctxClienteA).enviados, 0);
    const beta = meusDocumentos(cenario.db, cenario.ctxClienteB);
    assert.equal(beta.grupos.find((g) => g.chave === 'CARTAO_CNPJ')!.dossies[0]!.versoes.length, 1);
  });

  test('versão nova entra como atual e a anterior fica no histórico do dossiê', async () => {
    await enviar(cenario.ctxClienteA, { nome: 'primeira.pdf' });
    await enviar(cenario.ctxClienteA, { nome: 'segunda.pdf' });

    const dossie = grupo(cenario.ctxClienteA, 'CARTAO_CNPJ')!.dossies[0]!;
    assert.equal(dossie.versoes.length, 2);
    assert.equal(dossie.atual!.numero, 2);
    assert.equal(dossie.atual!.nome, 'segunda.pdf');
  });

  test('`podeEnviar` segue `documento.enviar`, e não a leitura', () => {
    const admin = meusDocumentos(cenario.db, cenario.ctxClienteA);
    assert.equal(admin.podeEnviar, true);

    const consulta = ctxComPapel(cenario.db, 'CLIENTE_CONSULTA', 'org_a');
    const soLeitura = meusDocumentos(cenario.db, consulta);
    assert.equal(soLeitura.podeEnviar, false);
    assert.equal(soLeitura.grupos.length, 6, 'quem só lê continua vendo a lista');
  });

  test('documento recusado pela Flex aparece exigindo ação, com o motivo', async () => {
    const lead = inserirLead(cenario.db, cenario.orgA);
    const enviado = await enviar(cenario.ctxClienteA);
    cenario.db.run('UPDATE documentos SET lead_id = ? WHERE id = ?', [lead, enviado.documentoId]);

    const r = await analisarDocumento(
      cenario.db,
      cenario.ctxFlex,
      {
        versaoId: enviado.versaoId,
        leadId: lead,
        organizacao: cenario.orgA,
        decisao: 'RECUSADO',
        motivo: MOTIVO,
      },
      CTX_FLEX,
    );
    assert.equal(r.ok, true);

    const dados = meusDocumentos(cenario.db, cenario.ctxClienteA);
    assert.equal(dados.exigindoAcao, 1);
    const dossie = dados.grupos.find((g) => g.chave === 'CARTAO_CNPJ')!.dossies[0]!;
    assert.equal(dossie.status, 'RECUSADO');
    assert.equal(dossie.atual!.motivo, MOTIVO);
  });
});

// ---------------------------------------------------------------------------
// Histórico e solicitações
// ---------------------------------------------------------------------------

describe('histórico de alterações', () => {
  test('o envio entra com tipo, versão e autor da empresa', async () => {
    await enviar(cenario.ctxClienteA);

    const [linha] = historicoDeDocumentos(cenario.db, cenario.ctxClienteA);
    assert.ok(linha);
    assert.equal(linha.envio, true);
    assert.equal(linha.tipo, NOME_CNPJ);
    assert.equal(linha.versao, 1);
    assert.equal(linha.decisao, null);
    assert.equal(linha.autor, 'Ana (Alfa)');
  });

  test('a decisão da Flex entra com o estado novo e o nome de quem decidiu', async () => {
    const lead = inserirLead(cenario.db, cenario.orgA);
    const enviado = await enviar(cenario.ctxClienteA);
    cenario.db.run('UPDATE documentos SET lead_id = ? WHERE id = ?', [lead, enviado.documentoId]);

    await analisarDocumento(
      cenario.db,
      cenario.ctxFlex,
      { versaoId: enviado.versaoId, leadId: lead, organizacao: cenario.orgA, decisao: 'APROVADO' },
      CTX_FLEX,
    );

    const linhas = historicoDeDocumentos(cenario.db, cenario.ctxClienteA);
    const decisao = linhas.find((item) => !item.envio);
    assert.ok(decisao, 'a decisão precisa aparecer no histórico da empresa');
    assert.equal(decisao.decisao, 'APROVADO');
    assert.equal(decisao.autor, 'Caio (Flex)');
    assert.equal(decisao.tipo, NOME_CNPJ);
  });

  test('uma recusa é uma linha só, e a nota interna da Flex não entra', async () => {
    const lead = inserirLead(cenario.db, cenario.orgA);
    const enviado = await enviar(cenario.ctxClienteA);
    cenario.db.run('UPDATE documentos SET lead_id = ? WHERE id = ?', [lead, enviado.documentoId]);

    const NOTA = 'Recado entre colegas da Flex: cliente já reprovado duas vezes.';
    await analisarDocumento(
      cenario.db,
      cenario.ctxFlex,
      {
        versaoId: enviado.versaoId,
        leadId: lead,
        organizacao: cenario.orgA,
        decisao: 'RECUSADO',
        motivo: MOTIVO,
        notaInterna: NOTA,
      },
      CTX_FLEX,
    );

    // `registrarAlteracao` grava uma linha por campo: decisão, motivo e nota
    // interna. A Central lê só a da decisão — as outras duas virariam
    // "decisão registrada" na tela, e a nota interna entraria no modelo de
    // dados de uma leitura do cliente.
    const linhas = historicoDeDocumentos(cenario.db, cenario.ctxClienteA);
    const decisoes = linhas.filter((item) => !item.envio);
    assert.equal(decisoes.length, 1);
    assert.equal(decisoes[0]!.decisao, 'RECUSADO');
    for (const item of linhas) {
      assert.notEqual(item.decisao, NOTA);
      assert.notEqual(item.decisao, MOTIVO);
    }
    // O total conta o mesmo recorte: um envio e uma decisão.
    assert.equal(totalDoHistoricoDeDocumentos(cenario.db, cenario.ctxClienteA), 2);
  });

  test('o total conta o mesmo recorte da lista, e o limite corta sem mentir', async () => {
    await enviar(cenario.ctxClienteA, { nome: 'um.pdf' });
    await enviar(cenario.ctxClienteA, { nome: 'dois.pdf' });
    await enviar(cenario.ctxClienteA, { nome: 'tres.pdf' });

    assert.equal(totalDoHistoricoDeDocumentos(cenario.db, cenario.ctxClienteA), 3);
    assert.equal(historicoDeDocumentos(cenario.db, cenario.ctxClienteA, 2).length, 2);
  });

  test('ação interna da Flex não vira linha do histórico do cliente', async () => {
    await enviar(cenario.ctxClienteA);
    cenario.db.run(
      `INSERT INTO audit_log
         (id, ocorrido_em, origem_area, acao, ator_tipo, ator_nome, organization_id, entidade)
       VALUES ('aud_interno', ?, 'PAINEL', 'lead.nota_interna', 'USUARIO', 'Caio (Flex)', ?, 'leads')`,
      [AGORA, cenario.orgA],
    );

    const linhas = historicoDeDocumentos(cenario.db, cenario.ctxClienteA);
    assert.equal(linhas.length, 1);
    assert.equal(linhas[0]!.envio, true);
  });
});

describe('solicitações da equipe', () => {
  function pendencia(
    db: Banco,
    org: string,
    lead: string,
    tipo: 'DADO' | 'DOCUMENTO',
    referencia: string | null,
  ): void {
    sequencia += 1;
    db.run(
      `INSERT INTO lead_pendencias
         (id, organization_id, lead_id, tipo, referencia, descricao, status, criado_em, atualizado_em)
       VALUES (?, ?, ?, ?, ?, ?, 'ABERTA', ?, ?)`,
      [
        `pen_${sequencia}`,
        org,
        lead,
        tipo,
        referencia,
        `Precisamos de ${tipo === 'DOCUMENTO' ? 'um documento' : 'uma informação'}.`,
        AGORA,
        AGORA,
      ],
    );
  }

  test('só o pedido de documento aparece aqui; o de informação fica no cadastro', () => {
    const lead = inserirLead(cenario.db, cenario.orgA);
    pendencia(cenario.db, cenario.orgA, lead, 'DOCUMENTO', 'CARTAO_CNPJ');
    pendencia(cenario.db, cenario.orgA, lead, 'DADO', 'razao_social');

    const dados = meusDocumentos(cenario.db, cenario.ctxClienteA);
    assert.equal(dados.solicitacoes.length, 1);
    assert.equal(dados.solicitacoes[0]!.tipo, 'DOCUMENTO');
    assert.equal(dados.solicitacoes[0]!.documentoPedido, NOME_CNPJ);
    assert.equal(dados.solicitacoes[0]!.aguardaVoce, true);
  });

  test('o pedido de outra empresa não aparece', () => {
    const leadB = inserirLead(cenario.db, cenario.orgB);
    pendencia(cenario.db, cenario.orgB, leadB, 'DOCUMENTO', 'CARTAO_CNPJ');

    assert.deepEqual(meusDocumentos(cenario.db, cenario.ctxClienteA).solicitacoes, []);
    assert.equal(meusDocumentos(cenario.db, cenario.ctxClienteB).solicitacoes.length, 1);
  });

  test('sem `cadastro.ler` a pasta abre sem a lista de pedidos, em vez de falhar', () => {
    const lead = inserirLead(cenario.db, cenario.orgA);
    pendencia(cenario.db, cenario.orgA, lead, 'DOCUMENTO', 'CARTAO_CNPJ');

    const ctx = ctxComPapel(cenario.db, 'CLIENTE_CONSULTA', 'org_a');
    const semCadastro = {
      ...ctx,
      permissoes: new Set([...ctx.permissoes].filter((chave) => chave !== 'cadastro.ler')),
    };

    const dados = meusDocumentos(cenario.db, semCadastro);
    assert.deepEqual(dados.solicitacoes, []);
    assert.equal(dados.grupos.length, 6);
  });
});
