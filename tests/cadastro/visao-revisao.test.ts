/**
 * A visão das telas de revisão e de acompanhamento (seção 4.6, tarefa 2.14b).
 *
 * O que estes testes protegem:
 *   1. a revisão mostra **todos** os campos, inclusive os vazios: campo
 *      omitido é indistinguível de campo esquecido;
 *   2. cada grupo traz a rota do passo que o corrige;
 *   3. o botão de enviar só libera quando o serviço de envio liberaria —
 *      a tela não tem opinião própria sobre isso;
 *   4. o acompanhamento mostra os nove status públicos, inclusive os três que
 *      saem de `cadastroAberto` (aprovado, não aprovado, arquivado);
 *   5. nenhum título de acompanhamento promete acesso ao sistema de leilões;
 *   6. isolamento: a revisão de uma empresa não vaza para a outra.
 */
import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { bancoMigrado } from '../ajuda/banco.ts';
import { ctxComPapel } from '../ajuda/cenario.ts';
import type { Banco } from '../../lib/db/driver.ts';
import { enviarDocumento } from '../../lib/documentos/upload.ts';
import { exigenciasDeDocumento } from '../../lib/cadastro/envio.ts';
import { cadastroAberto } from '../../lib/cadastro/dados-empresa.ts';
import {
  criarArmazenamentoLocal,
  type PortaArmazenamento,
} from '../../lib/integracoes/armazenamento/index.ts';
import { criarAntivirusDev } from '../../lib/integracoes/antivirus/dev.ts';
import { criarSessao } from '../../lib/auth/sessao.ts';
import { contextoDaSessao, type Contexto } from '../../lib/tenant/contexto.ts';
import { criarContaRepresentante } from '../../lib/cadastro/conta-representante.ts';
import { salvarDadosEmpresa } from '../../lib/cadastro/dados-empresa.ts';
import { salvarQuestionario } from '../../lib/cadastro/questionario.ts';
import { documentoLegal } from '../../lib/dominio/legal.ts';
import { repositorio } from '../../lib/db/repositorio.ts';
import { STATUS_LEAD, rotuloPublico, type StatusLead } from '../../lib/dominio/lead-status.ts';
import { definirEscritor } from '../../lib/log.ts';
import {
  PROXIMO_PASSO,
  TITULO_ACOMPANHAMENTO,
  gruposDaRevisao,
  visaoDaRevisao,
  visaoDoAcompanhamento,
} from '../../lib/cadastro/visao-revisao.ts';
import { ROTA_DOCUMENTOS, ROTA_EMPRESA, ROTA_QUESTIONARIO } from '../../lib/cadastro/passos.ts';

definirEscritor(() => {});

const T0 = new Date('2026-11-25T12:00:00.000Z');
const ORIGEM = { area: 'CENTRAL' as const, ip: '203.0.113.7', userAgent: 'Mozilla/5.0' };

type Cadastro = {
  ctx: Contexto;
  leadId: string;
  orgId: string;
  ator: { tipo: 'USUARIO'; userId: string; email: string };
};

function abrirCadastro(db: Banco, sufixo: string, cnpj: string): Cadastro {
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
    ator: { tipo: 'USUARIO', userId: criacao.userId, email },
  };
}

function preencherEmpresa(db: Banco, cadastro: Cadastro, extra: Record<string, string> = {}): void {
  const r = salvarDadosEmpresa(
    db,
    cadastro.ctx,
    {
      razaoSocial: 'Alfa Leilões Ltda',
      cep: '80010-010',
      logradouro: 'Rua XV de Novembro',
      numero: '1200',
      bairro: 'Centro',
      cidade: 'Curitiba',
      uf: 'PR',
      emailGeral: 'contato@alfaleiloes.test',
      telefoneGeral: '(41) 3333-4444',
      representanteNome: 'Ana Pereira',
      representanteCargo: 'Sócia administradora',
      ...extra,
    },
    { ator: cadastro.ator, origem: ORIGEM, agora: T0 },
  );
  assert.equal(r.ok, true);
}

/**
 * Troca o status direto no banco: aqui o objeto de estudo é a visão, não a
 * transição. O protocolo vem junto porque o `CHECK` da migração exige os dois:
 * status fora de rascunho sem protocolo não existe no banco.
 */
function definirStatus(
  db: Banco,
  cadastro: Cadastro,
  status: StatusLead,
  protocolo = 'FX-2026-K7M4PQ',
) {
  repositorio(db, cadastro.ctx).atualizar('leads', cadastro.leadId, {
    status,
    status_em: T0.toISOString(),
    ...(protocolo ? { protocolo, enviado_em: T0.toISOString() } : {}),
    // Perder exige motivo desde 009_crm.sql (seção 6.2). O banco cobra isso, e
    // o que este arquivo testa é a visão do interessado: vale qualquer motivo
    // do catálogo.
    ...(status === 'PERDIDO' ? { motivo_perda_id: 'mpd_outro' } : {}),
    atualizado_em: T0.toISOString(),
  });
}

/** Armazenamento em pasta temporária: o teste não toca `var/`. */
let armazenamento: PortaArmazenamento | null = null;
function armazenamentoDeTeste(): PortaArmazenamento {
  if (!armazenamento) {
    armazenamento = criarArmazenamentoLocal({ raiz: mkdtempSync(join(tmpdir(), 'flex-rev-')) });
  }
  return armazenamento;
}

async function anexarObrigatorios(db: Banco, cadastro: Cadastro): Promise<void> {
  for (const exigencia of exigenciasDeDocumento(db, cadastro.ctx, cadastroAberto(db, cadastro.ctx)?.id ?? null).filter(
    (e) => e.obrigatoriedade === 'OBRIGATORIO',
  )) {
    const r = await enviarDocumento(
      db,
      cadastro.ctx,
      {
        chaveTipo: exigencia.chave,
        arquivo: {
          nomeOriginal: `${exigencia.chave.toLowerCase()}.pdf`,
          tipoMime: 'application/pdf',
          conteudo: new TextEncoder().encode('%PDF-1.4\n% documento de teste\n'),
        },
      },
      {
        ator: cadastro.ator,
        origem: ORIGEM,
        agora: T0,
        armazenamento: armazenamentoDeTeste(),
        antivirus: criarAntivirusDev(),
      },
    );
    assert.equal(r.ok, true, `envio de ${exigencia.chave} falhou`);
  }
}

describe('revisão do cadastro', () => {
  test('sem cadastro aberto não há revisão', () => {
    const db = bancoMigrado();
    const cadastro = abrirCadastro(db, 'alfa', '11.222.333/0001-81');
    definirStatus(db, cadastro, 'GANHO');
    assert.equal(visaoDaRevisao(db, cadastro.ctx), null);
  });

  test('campo em branco aparece como ausente, em vez de desaparecer', () => {
    const db = bancoMigrado();
    const cadastro = abrirCadastro(db, 'alfa', '11.222.333/0001-81');
    preencherEmpresa(db, cadastro);
    const visao = visaoDaRevisao(db, cadastro.ctx);
    assert.ok(visao);

    const identificacao = visao.grupos.find((g) => g.chave === 'identificacao');
    const fantasia = identificacao?.itens.find((i) => i.rotulo === 'Nome fantasia');
    // Nome fantasia é opcional e não foi informado: o rótulo continua na lista.
    assert.ok(fantasia, 'o rótulo do campo vazio saiu da revisão');
    assert.equal(fantasia?.valor, null);
  });

  test('CNPJ, CEP e telefone aparecem formatados', () => {
    const db = bancoMigrado();
    const cadastro = abrirCadastro(db, 'alfa', '11.222.333/0001-81');
    preencherEmpresa(db, cadastro);
    const visao = visaoDaRevisao(db, cadastro.ctx);
    assert.ok(visao);

    const valor = (chaveGrupo: string, rotulo: string) =>
      visao.grupos.find((g) => g.chave === chaveGrupo)?.itens.find((i) => i.rotulo === rotulo)
        ?.valor;

    assert.equal(valor('identificacao', 'CNPJ'), '11.222.333/0001-81');
    assert.equal(valor('endereco', 'CEP'), '80010-010');
    assert.equal(valor('contato', 'Telefone'), '(41) 3333-4444');
    assert.equal(valor('endereco', 'Cidade e UF'), 'Curitiba / PR');
  });

  test('logradouro, número e complemento viram uma linha só', () => {
    const db = bancoMigrado();
    const cadastro = abrirCadastro(db, 'alfa', '11.222.333/0001-81');
    preencherEmpresa(db, cadastro, { complemento: 'Sala 1203' });
    const visao = visaoDaRevisao(db, cadastro.ctx);
    const linha = visao?.grupos
      .find((g) => g.chave === 'endereco')
      ?.itens.find((i) => i.rotulo === 'Logradouro');
    assert.equal(linha?.valor, 'Rua XV de Novembro, 1200 — Sala 1203');
  });

  test('todo grupo aponta para um passo que existe', () => {
    const db = bancoMigrado();
    const cadastro = abrirCadastro(db, 'alfa', '11.222.333/0001-81');
    preencherEmpresa(db, cadastro);
    const visao = visaoDaRevisao(db, cadastro.ctx);
    assert.ok(visao);
    for (const grupo of visao.grupos) {
      assert.equal(grupo.rota, ROTA_EMPRESA, `grupo ${grupo.chave} sem rota de correção`);
    }
    assert.equal(visao.rotaDocumentos, ROTA_DOCUMENTOS);
    assert.equal(visao.rotaQuestionario, ROTA_QUESTIONARIO);
  });

  test('contato adicional não informado aparece com o nome do papel', () => {
    const db = bancoMigrado();
    const cadastro = abrirCadastro(db, 'alfa', '11.222.333/0001-81');
    preencherEmpresa(db, cadastro);
    const visao = visaoDaRevisao(db, cadastro.ctx);
    const contatos = visao?.grupos.find((g) => g.chave === 'contatos');
    assert.equal(contatos?.itens.length, 2);
    for (const item of contatos?.itens ?? []) assert.equal(item.valor, null);
  });

  test('contato informado sai com nome, e-mail e telefone na mesma linha', () => {
    const db = bancoMigrado();
    const cadastro = abrirCadastro(db, 'alfa', '11.222.333/0001-81');
    preencherEmpresa(db, cadastro, {
      financeiroNome: 'Bruno Lima',
      financeiroEmail: 'financeiro@alfaleiloes.test',
      financeiroTelefone: '(41) 98888-7777',
    });
    const visao = visaoDaRevisao(db, cadastro.ctx);
    const financeiro = visao?.grupos
      .find((g) => g.chave === 'contatos')
      ?.itens.find((i) => i.rotulo.toLowerCase().includes('financeiro'));
    assert.equal(
      financeiro?.valor,
      'Bruno Lima · financeiro@alfaleiloes.test · (41) 98888-7777',
    );
  });

  test('cadastro incompleto não libera o envio, e diz o que falta', () => {
    const db = bancoMigrado();
    const cadastro = abrirCadastro(db, 'alfa', '11.222.333/0001-81');
    const visao = visaoDaRevisao(db, cadastro.ctx);
    assert.ok(visao);
    assert.equal(visao.podeEnviar, false);
    assert.ok(visao.pendencias.length > 0);
    // Cada pendência precisa oferecer o caminho de volta, não só a notícia.
    for (const pendencia of visao.pendencias) {
      assert.ok(pendencia.rota.startsWith('/central/cadastro'), pendencia.rota);
      assert.ok(pendencia.descricao.length > 0);
    }
  });

  test('cadastro já enviado entra em leitura e não libera o envio de novo', () => {
    const db = bancoMigrado();
    const cadastro = abrirCadastro(db, 'alfa', '11.222.333/0001-81');
    preencherEmpresa(db, cadastro);
    definirStatus(db, cadastro, 'ENVIADO', 'FX-2026-K7M4PQ');
    const visao = visaoDaRevisao(db, cadastro.ctx);
    assert.ok(visao);
    assert.equal(visao.cadastroEnviado, true);
    assert.equal(visao.podeEnviar, false);
  });

  test('o questionário entra na revisão com o resumo de cada resposta', () => {
    const db = bancoMigrado();
    const cadastro = abrirCadastro(db, 'alfa', '11.222.333/0001-81');
    preencherEmpresa(db, cadastro);
    const r = salvarQuestionario(
      db,
      cadastro.ctx,
      { funcionarios: { numero: '42' }, picos_simultaneos: { naoSei: true } },
      { ator: cadastro.ator, origem: ORIGEM, agora: T0 },
    );
    assert.equal(r.ok, true);

    const visao = visaoDaRevisao(db, cadastro.ctx);
    assert.ok(visao);
    const funcionarios = visao.questionario.find((q) => q.chave === 'funcionarios');
    assert.equal(funcionarios?.resumo, '42');
    const picos = visao.questionario.find((q) => q.chave === 'picos_simultaneos');
    assert.match(picos?.resumo ?? '', /não sei/i);
    // Onze obrigatórias no catálogo, uma respondida com número e outra com
    // "não sei informar" — que também é resposta.
    assert.equal(visao.questionarioFaltando, 9);
  });

  test('os documentos obrigatórios do catálogo aparecem, mesmo sem nenhum arquivo', () => {
    const db = bancoMigrado();
    const cadastro = abrirCadastro(db, 'alfa', '11.222.333/0001-81');
    preencherEmpresa(db, cadastro);
    const visao = visaoDaRevisao(db, cadastro.ctx);
    assert.ok(visao);
    const obrigatorios = visao.documentos.filter((d) => d.obrigatoriedade === 'OBRIGATORIO');
    assert.ok(obrigatorios.length > 0);
    for (const documento of obrigatorios) {
      assert.equal(documento.status, 'AUSENTE');
      assert.equal(documento.faltaAnexar, true);
      assert.equal(documento.aprovado, false);
      assert.ok(documento.rotulo.length > 0);
    }
  });

  test('"falta anexar" usa a mesma regra do envio, e a tela não se contradiz', async () => {
    // Defeito achado na verificação no navegador: a tela dizia "nenhuma
    // pendência" no alto e "faltam 2 documentos obrigatórios" embaixo, porque
    // a contagem usava `satisfazExigencia` (que é falso em "em análise") e o
    // envio usa "está ausente". Quem anexou e espera análise já fez a parte
    // dela.
    const db = bancoMigrado();
    const cadastro = abrirCadastro(db, 'alfa', '11.222.333/0001-81');
    preencherEmpresa(db, cadastro);
    await anexarObrigatorios(db, cadastro);

    const visao = visaoDaRevisao(db, cadastro.ctx);
    assert.ok(visao);

    const faltando = visao.documentos.filter((d) => d.faltaAnexar);
    const pendenciaDeDocumento = visao.pendencias.filter((p) => p.chave === 'documentos');
    assert.equal(faltando.length, 0, 'documento anexado continuou contando como ausente');
    assert.equal(pendenciaDeDocumento.length, 0);
    // Em análise não é aprovado: a tela mostra o estado real de cada arquivo.
    for (const documento of visao.documentos.filter((d) => d.obrigatoriedade === 'OBRIGATORIO')) {
      assert.equal(documento.status, 'PENDENTE');
      assert.equal(documento.aprovado, false);
    }
    // E a contagem da tela precisa concordar com a lista de pendências em
    // qualquer estado: zero de um lado, zero do outro.
    assert.equal(faltando.length > 0, pendenciaDeDocumento.length > 0);
  });

  test('a revisão de uma empresa não enxerga o cadastro da outra', () => {
    const db = bancoMigrado();
    const alfa = abrirCadastro(db, 'alfa', '11.222.333/0001-81');
    const beta = abrirCadastro(db, 'beta', '45.997.418/0001-53');
    preencherEmpresa(db, alfa, { razaoSocial: 'Alfa Leilões Ltda' });
    preencherEmpresa(db, beta, { razaoSocial: 'Beta Leilões Ltda' });

    const visaoAlfa = visaoDaRevisao(db, alfa.ctx);
    const visaoBeta = visaoDaRevisao(db, beta.ctx);
    assert.equal(visaoAlfa?.lead.id, alfa.leadId);
    assert.equal(visaoBeta?.lead.id, beta.leadId);
    assert.notEqual(visaoAlfa?.lead.cnpj, visaoBeta?.lead.cnpj);
  });

  test('o CPF do representante só sai inteiro para quem edita o cadastro', () => {
    const db = bancoMigrado();
    const cadastro = abrirCadastro(db, 'alfa', '11.222.333/0001-81');
    preencherEmpresa(db, cadastro, { representanteCpf: '529.982.247-25' });

    // O administrador informou o dado e confere o que digitou: inteiro.
    const doAdmin = visaoDaRevisao(db, cadastro.ctx);
    const cpfDoAdmin = doAdmin?.grupos
      .find((g) => g.chave === 'representante')
      ?.itens.find((i) => i.rotulo === 'CPF')?.valor;
    assert.equal(cpfDoAdmin, '529.982.247-25');

    // Papel de consulta lê o cadastro, não o CPF do representante.
    const consulta = ctxComPapel(db, 'CLIENTE_CONSULTA', cadastro.orgId);
    const daConsulta = visaoDaRevisao(db, consulta);
    const cpfDaConsulta = daConsulta?.grupos
      .find((g) => g.chave === 'representante')
      ?.itens.find((i) => i.rotulo === 'CPF')?.valor;
    assert.equal(cpfDaConsulta, '***.982.247-**');
    assert.ok(!JSON.stringify(daConsulta?.grupos).includes('529.982.247-25'));
    assert.ok(!JSON.stringify(daConsulta?.grupos).includes('52998224725'));
    db.close();
  });

  test('gruposDaRevisao mascara o CPF quando ninguém pediu o integral', () => {
    const db = bancoMigrado();
    const cadastro = abrirCadastro(db, 'alfa', '11.222.333/0001-81');
    preencherEmpresa(db, cadastro, { representanteCpf: '529.982.247-25' });
    const lead = cadastroAberto(db, cadastro.ctx);
    assert.ok(lead);

    // Omissão é a opção segura: quem quer o CPF inteiro tem de dizer.
    const grupos = gruposDaRevisao(lead, {});
    const cpf = grupos
      .find((g) => g.chave === 'representante')
      ?.itens.find((i) => i.rotulo === 'CPF')?.valor;
    assert.equal(cpf, '***.982.247-**');
    db.close();
  });

  test('gruposDaRevisao não quebra com lead vazio', () => {
    // Função pura: cadastro recém-aberto tem quase tudo nulo, e a revisão é
    // justamente a tela que a pessoa abre antes de preencher.
    const grupos = gruposDaRevisao(
      { id: 'x', status: 'RASCUNHO', protocolo: null, cnpj: '', razao_social: '' },
      {},
    );
    assert.ok(grupos.length >= 5);
    for (const grupo of grupos) {
      for (const item of grupo.itens) assert.ok(item.rotulo.length > 0);
    }
  });
});

describe('acompanhamento do cadastro', () => {
  test('sem cadastro nenhum não há acompanhamento', () => {
    const db = bancoMigrado();
    const cadastro = abrirCadastro(db, 'alfa', '11.222.333/0001-81');
    // Apagar o lead é só para montar o cenário "organização sem cadastro"; o
    // repositório não tem remoção, e o produto também não remove lead.
    db.run('DELETE FROM lead_contatos WHERE lead_id = ?', [cadastro.leadId]);
    db.run('DELETE FROM leads WHERE id = ?', [cadastro.leadId]);
    assert.equal(visaoDoAcompanhamento(db, cadastro.ctx), null);
  });

  test('o status enviado traz protocolo, data e o rótulo público', () => {
    const db = bancoMigrado();
    const cadastro = abrirCadastro(db, 'alfa', '11.222.333/0001-81');
    preencherEmpresa(db, cadastro);
    definirStatus(db, cadastro, 'ENVIADO', 'FX-2026-K7M4PQ');

    const visao = visaoDoAcompanhamento(db, cadastro.ctx);
    assert.ok(visao);
    assert.equal(visao.protocolo, 'FX-2026-K7M4PQ');
    assert.equal(visao.statusPublico, rotuloPublico('ENVIADO'));
    assert.equal(visao.cnpj, '11.222.333/0001-81');
    assert.ok(visao.enviadoEm && visao.enviadoEm.includes('25/11/2026'));
    assert.equal(visao.aguardaResposta, false);
    assert.equal(visao.encerrado, false);
  });

  test('cadastro decidido continua visível ao interessado', () => {
    // GANHO, PERDIDO e ARQUIVADO saem de `cadastroAberto`, e a seção 4.6 manda
    // mostrar os três. É por isso que o acompanhamento lê o mais recente.
    for (const status of ['GANHO', 'PERDIDO', 'ARQUIVADO'] as const) {
      const db = bancoMigrado();
      const cadastro = abrirCadastro(db, 'alfa', '11.222.333/0001-81');
      definirStatus(db, cadastro, status, 'FX-2026-K7M4PQ');
      const visao = visaoDoAcompanhamento(db, cadastro.ctx);
      assert.ok(visao, `acompanhamento vazio em ${status}`);
      assert.equal(visao.status, status);
      assert.equal(visao.statusPublico, rotuloPublico(status));
      assert.equal(visao.encerrado, true);
    }
  });

  test('aguardando documentos marca que a bola está com a empresa', () => {
    const db = bancoMigrado();
    const cadastro = abrirCadastro(db, 'alfa', '11.222.333/0001-81');
    definirStatus(db, cadastro, 'AGUARDANDO_DOCUMENTOS', 'FX-2026-K7M4PQ');
    const visao = visaoDoAcompanhamento(db, cadastro.ctx);
    assert.equal(visao?.aguardaResposta, true);
  });

  test('todo status tem título e próximo passo, e nenhum promete acesso ao sistema', () => {
    for (const status of STATUS_LEAD) {
      const titulo = TITULO_ACOMPANHAMENTO[status];
      const proximo = PROXIMO_PASSO[status];
      assert.ok(titulo && titulo.length > 0, `sem título em ${status}`);
      assert.ok(proximo && proximo.length > 0, `sem próximo passo em ${status}`);
      // Regra que não se negocia: nada aqui pode soar como "seu sistema está
      // liberado". Em GANHO a frase fala de contrato e provisionamento.
      assert.equal(/liberado agora|acesse o sistema|já pode usar/i.test(titulo), false, titulo);
    }
    assert.match(PROXIMO_PASSO.GANHO, /contrato/i);
    assert.match(PROXIMO_PASSO.GANHO, /provisionamento/i);
  });

  test('o acompanhamento de uma empresa não vaza para a outra', () => {
    const db = bancoMigrado();
    const alfa = abrirCadastro(db, 'alfa', '11.222.333/0001-81');
    const beta = abrirCadastro(db, 'beta', '45.997.418/0001-53');
    definirStatus(db, alfa, 'ENVIADO', 'FX-2026-AAAAAA');
    definirStatus(db, beta, 'PROPOSTA', 'FX-2026-BBBBBB');

    assert.equal(visaoDoAcompanhamento(db, alfa.ctx)?.protocolo, 'FX-2026-AAAAAA');
    assert.equal(visaoDoAcompanhamento(db, beta.ctx)?.protocolo, 'FX-2026-BBBBBB');
  });
});
