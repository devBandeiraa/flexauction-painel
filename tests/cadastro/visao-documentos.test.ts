/**
 * A visão da tela de documentos do cadastro (tarefa 2.19, seção 4.4).
 *
 * O que estes testes protegem:
 *   1. a lista é o **catálogo**, então tipo sem arquivo aparece como ausente;
 *   2. só tipo obrigatório sem arquivo conta como pendência — condicional e
 *      opcional não travam o envio;
 *   3. o estado do tipo é o do dossiê que está **pior**, para a recusa não
 *      desaparecer atrás de um arquivo aprovado;
 *   4. histórico de versões completo, da mais nova para a mais velha;
 *   5. varredura inconclusiva e arquivo não liberado aparecem na tela;
 *   6. isolamento entre empresas: a visão de uma organização não traz nada da
 *      outra.
 */
import { test, describe, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { bancoMigrado } from '../ajuda/banco.ts';
import type { Banco } from '../../lib/db/driver.ts';
import { criarSessao } from '../../lib/auth/sessao.ts';
import { contextoDaSessao, type Contexto } from '../../lib/tenant/contexto.ts';
import { criarContaRepresentante } from '../../lib/cadastro/conta-representante.ts';
import { documentoLegal } from '../../lib/dominio/legal.ts';
import { enviarDocumento, type ContextoEnvio } from '../../lib/documentos/upload.ts';
import {
  criarArmazenamentoLocal,
  type PortaArmazenamentoLocal,
} from '../../lib/integracoes/armazenamento/local.ts';
import { criarAntivirusDev } from '../../lib/integracoes/antivirus/dev.ts';
import { definirEscritor } from '../../lib/log.ts';
import {
  formatosLegiveis,
  visaoDosDocumentos,
  type GrupoDocumento,
} from '../../lib/cadastro/visao-documentos.ts';

definirEscritor(() => {});

const T0 = new Date('2026-11-25T12:00:00.000Z');
const T1 = new Date('2026-11-25T15:30:00.000Z');
const ORIGEM = { area: 'CENTRAL' as const, ip: '203.0.113.7', userAgent: 'teste' };

type Cadastro = { ctx: Contexto; leadId: string; orgId: string; userId: string; email: string };

let db: Banco;
let armazenamento: PortaArmazenamentoLocal;

function pdf(extra = 'conteudo'): Uint8Array {
  return new TextEncoder().encode(`%PDF-1.7\n${extra}\n%%EOF\n`);
}

function abrirCadastro(sufixo: string, cnpj: string): Cadastro {
  const email = `ana@${sufixo}leiloes.test`;
  const criacao = criarContaRepresentante(
    db,
    {
      nome: 'Ana Pereira',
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
  return {
    ctx: contextoDaSessao(db, sessao),
    leadId: criacao.leadId,
    orgId: criacao.organizationId,
    userId: criacao.userId,
    email,
  };
}

function contexto(cadastro: Cadastro, agora = T0): ContextoEnvio {
  return {
    ator: { tipo: 'USUARIO', userId: cadastro.userId, email: cadastro.email, nome: 'Ana Pereira' },
    origem: ORIGEM,
    agora,
    armazenamento,
    antivirus: criarAntivirusDev(),
  };
}

async function enviar(
  cadastro: Cadastro,
  chaveTipo: string,
  opcoes: { nome?: string; titulo?: string; conteudo?: Uint8Array; agora?: Date } = {},
): Promise<{ documentoId: string; versaoId: string }> {
  const r = await enviarDocumento(
    db,
    cadastro.ctx,
    {
      chaveTipo,
      titulo: opcoes.titulo ?? null,
      arquivo: {
        nomeOriginal: opcoes.nome ?? 'cartao-cnpj.pdf',
        tipoMime: 'application/pdf',
        conteudo: opcoes.conteudo ?? pdf(opcoes.nome ?? 'a'),
      },
    },
    contexto(cadastro, opcoes.agora),
  );
  assert.equal(r.ok, true, r.ok === false ? `envio recusado: ${r.motivo}` : '');
  if (!r.ok) throw new Error('envio recusado');
  return { documentoId: r.documentoId, versaoId: r.versaoId };
}

function grupo(grupos: readonly GrupoDocumento[], chave: string): GrupoDocumento {
  const encontrado = grupos.find((g) => g.chave === chave);
  assert.ok(encontrado, `grupo ${chave} ausente da visão`);
  return encontrado;
}

beforeEach(() => {
  db = bancoMigrado();
  armazenamento = criarArmazenamentoLocal({ raiz: mkdtempSync(join(tmpdir(), 'flex-visdoc-')) });
});

afterEach(() => {
  armazenamento.limpar();
  db.close();
});

describe('a lista é o catálogo', () => {
  test('todos os tipos ativos aparecem, mesmo sem nenhum arquivo enviado', () => {
    const cadastro = abrirCadastro('alfa', '11.222.333/0001-81');
    const visao = visaoDosDocumentos(db, cadastro.ctx);

    assert.equal(visao.grupos.length, 6);
    assert.equal(visao.enviados, 0);
    assert.deepEqual(
      visao.grupos.map((g) => g.status),
      ['AUSENTE', 'AUSENTE', 'AUSENTE', 'AUSENTE', 'AUSENTE', 'AUSENTE'],
    );
    assert.equal(grupo(visao.grupos, 'CARTAO_CNPJ').dossies.length, 0);
  });

  test('tipo inativo sai da lista: o Painel configura o catálogo', () => {
    const cadastro = abrirCadastro('alfa', '11.222.333/0001-81');
    db.run("UPDATE tipos_documento SET ativo = 0 WHERE chave = 'PROCURACAO'");

    const chaves = visaoDosDocumentos(db, cadastro.ctx).grupos.map((g) => g.chave);
    assert.ok(!chaves.includes('PROCURACAO'));
    assert.equal(chaves.length, 5);
  });

  test('só o obrigatório sem arquivo conta como pendência', () => {
    const cadastro = abrirCadastro('alfa', '11.222.333/0001-81');
    const visao = visaoDosDocumentos(db, cadastro.ctx);

    assert.equal(visao.obrigatoriosFaltando, 2);
    assert.equal(grupo(visao.grupos, 'CARTAO_CNPJ').pendente, true);
    assert.equal(grupo(visao.grupos, 'COMPROVANTE_ENDERECO').pendente, false);
    assert.equal(grupo(visao.grupos, 'OUTROS').pendente, false);
  });

  test('arquivo em análise já resolve a pendência: a aprovação é da equipe', async () => {
    const cadastro = abrirCadastro('alfa', '11.222.333/0001-81');
    await enviar(cadastro, 'CARTAO_CNPJ');

    const visao = visaoDosDocumentos(db, cadastro.ctx);
    const cartao = grupo(visao.grupos, 'CARTAO_CNPJ');
    assert.equal(cartao.status, 'PENDENTE');
    assert.equal(cartao.dossies[0]?.rotuloStatus, 'Em análise');
    assert.equal(cartao.dossies[0]?.exigeAcao, false);
    assert.equal(cartao.pendente, false);
    assert.equal(visao.obrigatoriosFaltando, 1);
    assert.equal(visao.enviados, 1);
  });
});

describe('estado do tipo', () => {
  test('recusa de um dossiê não desaparece atrás de outro aprovado', async () => {
    const cadastro = abrirCadastro('alfa', '11.222.333/0001-81');
    const primeira = await enviar(cadastro, 'PROCURACAO', {
      titulo: 'Procuração da sócia',
      nome: 'procuracao-socia.pdf',
    });
    const segunda = await enviar(cadastro, 'PROCURACAO', {
      titulo: 'Procuração do gerente',
      nome: 'procuracao-gerente.pdf',
    });

    db.run("UPDATE documento_versoes SET decisao = 'APROVADO', decidido_em = '2026-11-25T18:00:00.000Z' WHERE documento_id = ?", [
      primeira.documentoId,
    ]);
    db.run(
      "UPDATE documento_versoes SET decisao = 'RECUSADO', decidido_em = '2026-11-25T18:00:00.000Z', motivo = 'Cópia sem a última página.' WHERE documento_id = ?",
      [segunda.documentoId],
    );

    const procuracao = grupo(visaoDosDocumentos(db, cadastro.ctx).grupos, 'PROCURACAO');
    assert.equal(procuracao.status, 'RECUSADO');
    assert.equal(procuracao.dossies.length, 2);
    assert.equal(procuracao.multiplos, true);
    assert.deepEqual(
      procuracao.dossies.map((d) => d.titulo),
      ['Procuração da sócia', 'Procuração do gerente'],
    );

    const recusado = procuracao.dossies[1]!;
    assert.equal(recusado.exigeAcao, true);
    assert.equal(recusado.atual?.motivo, 'Cópia sem a última página.');
  });

  test('reenvio pedido pela equipe conta como documento aguardando a empresa', async () => {
    const cadastro = abrirCadastro('alfa', '11.222.333/0001-81');
    const envio = await enviar(cadastro, 'CARTAO_CNPJ');
    db.run(
      "UPDATE documento_versoes SET decisao = 'REENVIAR', decidido_em = '2026-11-25T18:00:00.000Z', motivo = 'Emitido há mais de 90 dias.' WHERE id = ?",
      [envio.versaoId],
    );

    const visao = visaoDosDocumentos(db, cadastro.ctx);
    assert.equal(visao.exigindoAcao, 1);
    assert.equal(grupo(visao.grupos, 'CARTAO_CNPJ').status, 'REENVIAR');
    // E volta a travar o envio: reenvio pedido não satisfaz a exigência.
    assert.equal(grupo(visao.grupos, 'CARTAO_CNPJ').pendente, true);
  });
});

describe('histórico de versões', () => {
  test('toda versão fica na lista, da mais nova para a mais antiga', async () => {
    const cadastro = abrirCadastro('alfa', '11.222.333/0001-81');
    await enviar(cadastro, 'CARTAO_CNPJ', { nome: 'cartao-v1.pdf', agora: T0 });
    await enviar(cadastro, 'CARTAO_CNPJ', { nome: 'cartao-v2.pdf', agora: T1 });

    const dossie = grupo(visaoDosDocumentos(db, cadastro.ctx).grupos, 'CARTAO_CNPJ').dossies[0]!;
    assert.equal(dossie.versoes.length, 2);
    assert.deepEqual(
      dossie.versoes.map((v) => v.numero),
      [2, 1],
    );
    assert.equal(dossie.atual?.numero, 2);
    assert.equal(dossie.atual?.nome, 'cartao-v2.pdf');
    assert.equal(dossie.atual?.enviadoEm, '25/11/2026 às 12:30');
    assert.equal(dossie.atual?.enviadoPor, cadastro.email);
    assert.equal(dossie.versoes[1]!.atual, false);
  });

  test('nome de arquivo hostil é limpo antes de chegar à tela', async () => {
    const cadastro = abrirCadastro('alfa', '11.222.333/0001-81');
    await enviar(cadastro, 'CARTAO_CNPJ', { nome: `../../etc/"cartao".pdf` });

    const atual = grupo(visaoDosDocumentos(db, cadastro.ctx).grupos, 'CARTAO_CNPJ').dossies[0]!
      .atual;
    assert.ok(atual);
    assert.ok(!atual.nome.includes('/'));
    assert.ok(!atual.nome.includes('"'));
  });
});

describe('varredura antivírus', () => {
  test('arquivo com varredura pendente não é abrível pela tela', async () => {
    const cadastro = abrirCadastro('alfa', '11.222.333/0001-81');
    const envio = await enviar(cadastro, 'CARTAO_CNPJ');
    db.run("UPDATE documento_versoes SET antivirus_status = 'PENDENTE' WHERE id = ?", [
      envio.versaoId,
    ]);

    const atual = grupo(visaoDosDocumentos(db, cadastro.ctx).grupos, 'CARTAO_CNPJ').dossies[0]!
      .atual;
    assert.equal(atual?.abrivel, false);
    assert.equal(atual?.varreduraIncerta, false);
  });

  test('varredura sem resultado confiável libera o arquivo e avisa na tela', async () => {
    const cadastro = abrirCadastro('alfa', '11.222.333/0001-81');
    const envio = await enviar(cadastro, 'CARTAO_CNPJ');
    db.run("UPDATE documento_versoes SET antivirus_status = 'NAO_VERIFICADO' WHERE id = ?", [
      envio.versaoId,
    ]);

    const atual = grupo(visaoDosDocumentos(db, cadastro.ctx).grupos, 'CARTAO_CNPJ').dossies[0]!
      .atual;
    assert.equal(atual?.abrivel, true);
    assert.equal(atual?.varreduraIncerta, true);
  });
});

describe('limites e formatos na tela', () => {
  test('o texto dos formatos sai do catálogo, sem jargão de MIME', () => {
    assert.equal(formatosLegiveis(['application/pdf']), 'PDF');
    assert.equal(formatosLegiveis(['application/pdf', 'image/jpeg']), 'PDF ou JPG');
    assert.equal(
      formatosLegiveis(['application/pdf', 'image/jpeg', 'image/png']),
      'PDF, JPG ou PNG',
    );
    assert.equal(formatosLegiveis([]), 'nenhum formato configurado');
  });

  test('o teto do tipo vence o global quando é menor, e a tela diz os dois em texto', () => {
    const cadastro = abrirCadastro('alfa', '11.222.333/0001-81');
    db.run(
      "UPDATE tipos_documento SET tamanho_maximo_bytes = 2097152 WHERE chave = 'CARTAO_CNPJ'",
    );

    const cartao = grupo(visaoDosDocumentos(db, cadastro.ctx).grupos, 'CARTAO_CNPJ');
    assert.equal(cartao.tetoBytes, 2 * 1024 * 1024);
    assert.equal(cartao.tetoLegivel, '2,0 MB');
    assert.equal(cartao.extensoes, '.pdf,.jpg,.jpeg,.png');
  });

  test('catálogo com formatos corrompidos não oferece formato nenhum', () => {
    const cadastro = abrirCadastro('alfa', '11.222.333/0001-81');
    db.run("UPDATE tipos_documento SET formatos_mime = '{quebrado' WHERE chave = 'CARTAO_CNPJ'");

    const cartao = grupo(visaoDosDocumentos(db, cadastro.ctx).grupos, 'CARTAO_CNPJ');
    assert.equal(cartao.extensoes, '');
    assert.equal(cartao.formatos, 'nenhum formato configurado');
  });
});

describe('cadastro já enviado', () => {
  test('a visão diz que o cadastro foi enviado e mostra o protocolo', async () => {
    const cadastro = abrirCadastro('alfa', '11.222.333/0001-81');
    db.run("UPDATE leads SET status = 'ENVIADO', status_em = '2026-11-25T18:00:00.000Z', enviado_em = '2026-11-25T18:00:00.000Z', protocolo = 'FX-2026-7F3K9Q' WHERE id = ?", [
      cadastro.leadId,
    ]);

    const visao = visaoDosDocumentos(db, cadastro.ctx);
    assert.equal(visao.cadastroEnviado, true);
    assert.equal(visao.protocolo, 'FX-2026-7F3K9Q');
  });
});

describe('isolamento entre empresas', () => {
  test('a visão de uma empresa não traz dossiê, versão nem contagem da outra', async () => {
    const alfa = abrirCadastro('alfa', '11.222.333/0001-81');
    const beta = abrirCadastro('beta', '19.131.243/0001-97');

    await enviar(alfa, 'CARTAO_CNPJ', { nome: 'cartao-alfa.pdf' });
    await enviar(alfa, 'CONTRATO_SOCIAL', { nome: 'contrato-alfa.pdf' });

    const visaoBeta = visaoDosDocumentos(db, beta.ctx);
    assert.equal(visaoBeta.enviados, 0);
    assert.equal(visaoBeta.obrigatoriosFaltando, 2);
    for (const g of visaoBeta.grupos) assert.equal(g.dossies.length, 0);

    const visaoAlfa = visaoDosDocumentos(db, alfa.ctx);
    assert.equal(visaoAlfa.enviados, 2);
    assert.equal(visaoAlfa.obrigatoriosFaltando, 0);
  });
});
