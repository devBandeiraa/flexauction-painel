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
 *      outra;
 *   7. recorte por cadastro: dossiê do cadastro fechado não conta no cadastro
 *      novo da mesma empresa, e dossiê sem cadastro continua aparecendo.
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
import {
  enviarDocumento,
  versoesDoDocumento,
  type ContextoEnvio,
} from '../../lib/documentos/upload.ts';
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
import { exigenciasDeDocumento, pendenciasDoEnvio } from '../../lib/cadastro/envio.ts';
import { cadastroAberto } from '../../lib/cadastro/dados-empresa.ts';
import { visaoDaRevisao } from '../../lib/cadastro/visao-revisao.ts';
import { novoId } from '../../lib/dominio/id.ts';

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
): Promise<{ documentoId: string; versaoId: string; numero: number }> {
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
  return { documentoId: r.documentoId, versaoId: r.versaoId, numero: r.numero };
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

describe('recorte por cadastro dentro da mesma empresa', () => {
  const SQL_FECHAR = `UPDATE leads
       SET status = 'PERDIDO', status_em = ?, motivo_perda_id = 'mpd_concorrente',
           enviado_em = ?, protocolo = ?
     WHERE id = ?`;

  const SQL_ABRIR = `INSERT INTO leads
       (id, organization_id, status, status_em, representante_user_id,
        razao_social, cnpj, criado_em, atualizado_em)
     VALUES (?, ?, 'RASCUNHO', ?, ?, 'Alfa Leilões Ltda', '11.222.333/0001-81', ?, ?)`;

  /** Perde o cadastro atual. O CHECK da tabela exige protocolo e data de envio. */
  function fechar(cadastro: Cadastro, protocolo: string): void {
    const iso = T1.toISOString();
    db.run(SQL_FECHAR, [iso, iso, protocolo, cadastro.leadId]);
  }

  /** Abre um cadastro novo em rascunho para a mesma organização. */
  function abrirOutro(cadastro: Cadastro): string {
    const iso = T1.toISOString();
    const leadId = novoId('led');
    db.run(SQL_ABRIR, [leadId, cadastro.orgId, iso, cadastro.userId, iso, iso]);
    return leadId;
  }

  test('o dossiê do cadastro fechado não aparece no cadastro novo', async () => {
    const cadastro = abrirCadastro('alfa', '11.222.333/0001-81');
    await enviar(cadastro, 'CARTAO_CNPJ', { nome: 'cartao-antigo.pdf' });
    await enviar(cadastro, 'CONTRATO_SOCIAL', { nome: 'contrato-antigo.pdf' });
    assert.equal(visaoDosDocumentos(db, cadastro.ctx).obrigatoriosFaltando, 0);

    fechar(cadastro, 'FX-2026-AAAA11');
    abrirOutro(cadastro);

    const visao = visaoDosDocumentos(db, cadastro.ctx);
    assert.equal(visao.enviados, 0, 'dossiê do cadastro perdido vazou para o novo');
    assert.equal(visao.obrigatoriosFaltando, 2);
    for (const g of visao.grupos) assert.equal(g.dossies.length, 0);
  });

  test('o envio do cadastro novo continua travado pelos documentos obrigatórios', async () => {
    const cadastro = abrirCadastro('alfa', '11.222.333/0001-81');
    await enviar(cadastro, 'CARTAO_CNPJ', { nome: 'cartao-antigo.pdf' });
    await enviar(cadastro, 'CONTRATO_SOCIAL', { nome: 'contrato-antigo.pdf' });
    fechar(cadastro, 'FX-2026-BBBB22');
    abrirOutro(cadastro);

    const lead = cadastroAberto(db, cadastro.ctx);
    assert.ok(lead, 'o segundo cadastro deveria estar aberto');
    assert.equal(lead.status, 'RASCUNHO');

    for (const exigencia of exigenciasDeDocumento(db, cadastro.ctx, lead.id).filter(
      (e) => e.obrigatoriedade === 'OBRIGATORIO',
    )) {
      assert.equal(exigencia.status, 'AUSENTE', `${exigencia.chave} veio do cadastro anterior`);
    }

    assert.ok(
      pendenciasDoEnvio(db, cadastro.ctx, lead).some((pendencia) => pendencia.chave === 'documentos'),
      'o envio destravou com o documento do cadastro perdido',
    );

    const revisao = visaoDaRevisao(db, cadastro.ctx);
    assert.ok(revisao);
    assert.equal(revisao.podeEnviar, false);
    for (const documento of revisao.documentos.filter((d) => d.obrigatoriedade === 'OBRIGATORIO')) {
      assert.equal(documento.faltaAnexar, true);
    }
  });

  test('o reenvio no cadastro novo nasce como dossiê do cadastro novo', async () => {
    const cadastro = abrirCadastro('alfa', '11.222.333/0001-81');
    const antigo = await enviar(cadastro, 'CARTAO_CNPJ', { nome: 'cartao-antigo.pdf' });
    await enviar(cadastro, 'CONTRATO_SOCIAL', { nome: 'contrato-antigo.pdf' });
    fechar(cadastro, 'FX-2026-DDDD44');
    const novoLead = abrirOutro(cadastro);

    // O caminho que a 3.24 cria: a empresa vê "falta anexar" e anexa de novo.
    // Antes de 016 o reenvio virava versão 2 do dossiê do cadastro fechado, que
    // o recorte esconde — arquivo aceito e invisível, exigência travada.
    const reenvio = await enviar(cadastro, 'CARTAO_CNPJ', {
      nome: 'cartao-novo.pdf',
      agora: T1,
    });
    await enviar(cadastro, 'CONTRATO_SOCIAL', { nome: 'contrato-novo.pdf', agora: T1 });
    assert.notEqual(reenvio.documentoId, antigo.documentoId, 'reenvio virou versão do dossiê velho');

    const linha = db.one<{ lead_id: string | null }>(
      'SELECT lead_id FROM documentos WHERE id = ?',
      [reenvio.documentoId],
    );
    assert.equal(linha?.lead_id, novoLead);

    const visao = visaoDosDocumentos(db, cadastro.ctx);
    const cartao = grupo(visao.grupos, 'CARTAO_CNPJ');
    assert.equal(cartao.dossies.length, 1, 'o cadastro novo deveria ver só o próprio dossiê');
    assert.equal(cartao.dossies[0]!.id, reenvio.documentoId);
    assert.equal(cartao.dossies[0]!.atual?.numero, 1, 'o dossiê novo começa na versão 1');
    assert.equal(cartao.pendente, false, 'a exigência continuou ausente depois do reenvio');

    const lead = cadastroAberto(db, cadastro.ctx);
    assert.ok(lead);
    assert.equal(
      pendenciasDoEnvio(db, cadastro.ctx, lead).some((p) => p.chave === 'documentos'),
      false,
      'o envio continuou travado mesmo com o documento anexado',
    );
  });

  test('o dossiê do cadastro fechado fica intacto depois do reenvio', async () => {
    const cadastro = abrirCadastro('alfa', '11.222.333/0001-81');
    const antigo = await enviar(cadastro, 'CARTAO_CNPJ', { nome: 'cartao-antigo.pdf' });
    fechar(cadastro, 'FX-2026-EEEE55');
    abrirOutro(cadastro);
    await enviar(cadastro, 'CARTAO_CNPJ', { nome: 'cartao-novo.pdf', agora: T1 });

    // Histórico do cadastro fechado não se move nem se remenda: as versões, as
    // decisões e o motivo de recusa seguem presos ao cadastro que os gerou.
    const versoes = versoesDoDocumento(db, cadastro.ctx, antigo.documentoId);
    assert.equal(versoes.length, 1);
    assert.equal(versoes[0]!.numero, 1);
    assert.equal(versoes[0]!.atual, 1, 'a versão do dossiê antigo foi rebaixada');
    const linha = db.one<{ lead_id: string | null }>(
      'SELECT lead_id FROM documentos WHERE id = ?',
      [antigo.documentoId],
    );
    assert.equal(linha?.lead_id, cadastro.leadId, 'o dossiê antigo mudou de cadastro');
  });

  test('o dossiê sem cadastro é adotado pelo cadastro novo, não duplicado', async () => {
    // Cenário A da revisão: a empresa anexa com a aba aberta enquanto a equipe
    // decide o cadastro, o envio cai sem lead, e depois um cadastro novo abre.
    const cadastro = abrirCadastro('alfa', '11.222.333/0001-81');
    fechar(cadastro, 'FX-2026-FFFF66');
    const orfao = await enviar(cadastro, 'CARTAO_CNPJ', { nome: 'cartao-sem-cadastro.pdf' });
    const novoLead = abrirOutro(cadastro);

    const reenvio = await enviar(cadastro, 'CARTAO_CNPJ', { nome: 'cartao-novo.pdf', agora: T1 });
    assert.equal(reenvio.documentoId, orfao.documentoId, 'nasceu um segundo dossiê do mesmo tipo');
    assert.equal(reenvio.numero, 2);

    const cartao = grupo(visaoDosDocumentos(db, cadastro.ctx).grupos, 'CARTAO_CNPJ');
    assert.equal(cartao.dossies.length, 1, 'dois dossiês do mesmo tipo na mesma tela');

    // A adoção estampa o cadastro: sem isso, a decisão da equipe sobre o dossiê
    // não reflete em lead nenhum e a tela avisa uma recusa que não limpa.
    const linha = db.one<{ lead_id: string | null }>(
      'SELECT lead_id FROM documentos WHERE id = ?',
      [orfao.documentoId],
    );
    assert.equal(linha?.lead_id, novoLead);
  });

  test('a recusa do dossiê sem cadastro é limpa pelo reenvio no cadastro novo', async () => {
    // Cenário C da revisão: o aviso "documento aguardando você" que nenhum
    // reenvio limpava, porque o reenvio ia para outro dossiê.
    const cadastro = abrirCadastro('alfa', '11.222.333/0001-81');
    fechar(cadastro, 'FX-2026-HHHH88');
    const orfao = await enviar(cadastro, 'CARTAO_CNPJ', { nome: 'cartao-sem-cadastro.pdf' });
    db.run(
      `UPDATE documento_versoes
          SET decisao = 'RECUSADO', decidido_em = ?, motivo = 'Cópia sem a última página.'
        WHERE documento_id = ?`,
      [T1.toISOString(), orfao.documentoId],
    );
    abrirOutro(cadastro);
    assert.equal(visaoDosDocumentos(db, cadastro.ctx).exigindoAcao, 1);

    await enviar(cadastro, 'CARTAO_CNPJ', { nome: 'cartao-corrigido.pdf', agora: T1 });

    const visao = visaoDosDocumentos(db, cadastro.ctx);
    assert.equal(visao.exigindoAcao, 0, 'o aviso de recusa sobreviveu ao reenvio');
    assert.equal(grupo(visao.grupos, 'CARTAO_CNPJ').status, 'PENDENTE');
  });

  test('sem cadastro aberto, o reenvio continua o dossiê que a tela mostra', async () => {
    // Cenário B: cadastro ganho, nenhum aberto, e a empresa envia versão nova.
    const cadastro = abrirCadastro('alfa', '11.222.333/0001-81');
    const primeiro = await enviar(cadastro, 'CARTAO_CNPJ', { nome: 'cartao-1.pdf' });
    db.run(
      `UPDATE leads SET status = 'GANHO', status_em = ?, enviado_em = ?, protocolo = 'FX-2026-GGGG77'
        WHERE id = ?`,
      [T1.toISOString(), T1.toISOString(), cadastro.leadId],
    );
    assert.equal(cadastroAberto(db, cadastro.ctx), null);

    const reenvio = await enviar(cadastro, 'CARTAO_CNPJ', { nome: 'cartao-2.pdf', agora: T1 });
    assert.equal(reenvio.documentoId, primeiro.documentoId, 'nasceu dossiê irmão sem cadastro');
    assert.equal(reenvio.numero, 2);
    const cartao = grupo(visaoDosDocumentos(db, cadastro.ctx).grupos, 'CARTAO_CNPJ');
    assert.equal(cartao.dossies.length, 1);
    assert.equal(cartao.dossies[0]!.versoes.length, 2);
  });

  test('dossiê enviado sem cadastro aberto continua visível no cadastro seguinte', async () => {
    const cadastro = abrirCadastro('alfa', '11.222.333/0001-81');
    fechar(cadastro, 'FX-2026-CCCC33');
    // Sem cadastro em aberto, o envio grava lead_id nulo: o arquivo é
    // da empresa, e esconder arquivo entregue seria pior que mostrá-lo no
    // cadastro seguinte.
    await enviar(cadastro, 'CARTAO_CNPJ', { nome: 'cartao-sem-cadastro.pdf' });
    abrirOutro(cadastro);

    const visao = visaoDosDocumentos(db, cadastro.ctx);
    assert.equal(visao.enviados, 1);
    assert.equal(grupo(visao.grupos, 'CARTAO_CNPJ').dossies.length, 1);
  });
});

/**
 * Guarda própria da leitura (achado do portão da fase 3).
 *
 * `visaoDosDocumentos` devolve o nome de arquivo de toda versão de todo dossiê
 * da empresa e tem quatro chamadores na Central. A permissão não pode morar só
 * nas páginas: o quinto chamador herdaria uma guarda que mora longe da
 * leitura. Mesma regra da gêmea do Painel (`visao-analise.ts`, D-242).
 */
describe('guarda própria', () => {
  test('sessão sem documento.ler não recebe nome de arquivo nenhum', async () => {
    const cadastro = abrirCadastro('alfa', '11.222.333/0001-81');
    await enviar(cadastro, 'CARTAO_CNPJ', { nome: 'segredo-do-cliente.pdf' });

    const semPermissao: Contexto = { ...cadastro.ctx, permissoes: new Set<string>() };
    assert.throws(
      () => visaoDosDocumentos(db, semPermissao),
      (erro: unknown) => erro instanceof Error && erro.name === 'PermissaoNegadaError',
    );
  });

  test('sessão da Flex não entra pela porta da Central, mesmo com a permissão', () => {
    const cadastro = abrirCadastro('alfa', '11.222.333/0001-81');
    // `documento.ler` é de área AMBAS: sem o escopo declarado na leitura, a
    // permissão sozinha deixaria o backoffice entrar pela porta do cliente.
    const daFlex: Contexto = {
      ...cadastro.ctx,
      escopo: 'FLEX',
      organizationId: null,
      permissoes: new Set(['documento.ler']),
    };
    assert.throws(
      () => visaoDosDocumentos(db, daFlex),
      (erro: unknown) => erro instanceof Error && erro.name === 'EscopoIncorretoError',
    );
  });
});
