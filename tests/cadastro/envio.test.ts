/**
 * Envio e acompanhamento do cadastro (seção 4.6, tarefa 2.14).
 *
 * O que estes testes protegem:
 *   1. **o envio não cria cliente ativo nem acesso ao produto** (seções 2 e 7);
 *   2. revisão antes do envio: o resumo mostra o que será enviado e o que falta;
 *   3. protocolo gerado uma vez, único, no formato combinado;
 *   4. status visível ao interessado sai do mapa único (D-006);
 *   5. aviso por e-mail sempre, e por WhatsApp só com o canal ligado;
 *   6. falha de aviso não desfaz o envio;
 *   7. isolamento entre empresas na superfície nova.
 */
import { test, describe } from 'node:test';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import assert from 'node:assert/strict';
import { bancoMigrado } from '../ajuda/banco.ts';
import type { Banco } from '../../lib/db/driver.ts';
import { criarSessao } from '../../lib/auth/sessao.ts';
import { contextoDaSessao, type Contexto } from '../../lib/tenant/contexto.ts';
import { criarContaRepresentante } from '../../lib/cadastro/conta-representante.ts';
import { salvarDadosEmpresa } from '../../lib/cadastro/dados-empresa.ts';
import { salvarQuestionario } from '../../lib/cadastro/questionario.ts';
import { enviarDocumento } from '../../lib/documentos/upload.ts';
import { documentoLegal } from '../../lib/dominio/legal.ts';
import { rotuloPublico } from '../../lib/dominio/lead-status.ts';
import { definirEscritor } from '../../lib/log.ts';
import { criarPortaEmailDev, definirPortaEmail } from '../../lib/integracoes/email/index.ts';
import type { PortaEmailDev } from '../../lib/integracoes/email/dev.ts';
import { criarPortaWhatsAppDev, definirPortaWhatsApp } from '../../lib/integracoes/whatsapp/index.ts';
import type { PortaWhatsAppDev } from '../../lib/integracoes/whatsapp/dev.ts';
import { criarArmazenamentoLocal, type PortaArmazenamento } from '../../lib/integracoes/armazenamento/index.ts';
import { criarAntivirusDev } from '../../lib/integracoes/antivirus/dev.ts';
import {
  ACAO_ENVIO,
  ETIQUETA_AVISO,
  FORMATO_PROTOCOLO,
  acompanhamentoDoCadastro,
  enviarCadastro,
  exigenciasDeDocumento,
  gerarProtocolo,
  pendenciasDoEnvio,
  resumoDoCadastro,
} from '../../lib/cadastro/envio.ts';
import { cadastroAberto } from '../../lib/cadastro/dados-empresa.ts';
import { lerRascunho, salvarRascunho } from '../../lib/cadastro/rascunho.ts';

definirEscritor(() => {});

const T0 = new Date('2026-11-25T12:00:00.000Z');
const T1 = new Date('2026-11-25T13:00:00.000Z');
const ORIGEM = { area: 'CENTRAL' as const, ip: '203.0.113.7', userAgent: 'Mozilla/5.0' };

let email: PortaEmailDev;
let whatsapp: PortaWhatsAppDev;

/** Portas em memória: nenhum envio real, e a caixa é inspecionável. */
function prepararPortas(opcoes?: { whatsappAtivo?: boolean }) {
  email = criarPortaEmailDev();
  definirPortaEmail(email);
  whatsapp = criarPortaWhatsAppDev({ ativo: opcoes?.whatsappAtivo ?? false });
  definirPortaWhatsApp(whatsapp);
}

type Cadastro = {
  ctx: Contexto;
  leadId: string;
  orgId: string;
  userId: string;
  ator: { tipo: 'USUARIO'; userId: string; email: string };
};

function abrirCadastro(db: Banco, sufixo: string, cnpj: string): Cadastro {
  const criacao = criarContaRepresentante(
    db,
    {
      nome: 'Ana Pereira',
      email: `ana@${sufixo}leiloes.test`,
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
    ator: { tipo: 'USUARIO', userId: criacao.userId, email: `ana@${sufixo}leiloes.test` },
  };
}

function preencherEmpresa(db: Banco, cadastro: Cadastro): void {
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
    },
    { ator: cadastro.ator, origem: ORIGEM, agora: T0 },
  );
  assert.equal(r.ok, true);
}

function preencherQuestionario(db: Banco, cadastro: Cadastro): void {
  const r = salvarQuestionario(
    db,
    cadastro.ctx,
    {
      funcionarios: { numero: '42' },
      usuarios_sistema: { numero: '18' },
      usuarios_simultaneos: { opcao: 'DE_11_A_50' },
      acessos_mensais: { opcao: 'DE_10_A_50_MIL' },
      picos_simultaneos: { naoSei: true },
      processos_mes: { numero: '12' },
      lotes_mes: { opcao: 'DE_101_A_500' },
      volume_arquivos: { numero: '250' },
      integracoes: { opcoes: ['ERP'] },
      migracao_dados: { simNao: 'NAO' },
      modelo_operacao: { opcao: 'AMBOS' },
    },
    { ator: cadastro.ator, origem: ORIGEM, agora: T0 },
  );
  assert.equal(r.ok, true);
}

/** PDF mínimo que passa pela conferência de assinatura do conteúdo. */
function pdf(): Uint8Array {
  return new TextEncoder().encode('%PDF-1.4\n% documento de teste\n');
}

/** Armazenamento em pasta temporária: o teste não toca `var/`. */
function armazenamentoDeTeste(): PortaArmazenamento {
  if (!armazenamento) armazenamento = criarArmazenamentoLocal({ raiz: mkdtempSync(join(tmpdir(), 'flex-env-')) });
  return armazenamento;
}
let armazenamento: PortaArmazenamento | null = null;

async function anexarObrigatorios(db: Banco, cadastro: Cadastro): Promise<void> {
  for (const chave of exigenciasDeDocumento(db, cadastro.ctx, cadastroAberto(db, cadastro.ctx)?.id ?? null)
    .filter((e) => e.obrigatoriedade === 'OBRIGATORIO')
    .map((e) => e.chave)) {
    const r = await enviarDocumento(
      db,
      cadastro.ctx,
      {
        chaveTipo: chave,
        arquivo: {
          nomeOriginal: `${chave.toLowerCase()}.pdf`,
          tipoMime: 'application/pdf',
          conteudo: pdf(),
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
    assert.equal(r.ok, true, `envio de ${chave} falhou`);
  }
}

/** Cadastro pronto para enviar: empresa, documentos e questionário completos. */
async function cadastroPronto(): Promise<{ db: Banco; cadastro: Cadastro }> {
  const db = bancoMigrado();
  const cadastro = abrirCadastro(db, 'alfa', '11.222.333/0001-81');
  preencherEmpresa(db, cadastro);
  await anexarObrigatorios(db, cadastro);
  preencherQuestionario(db, cadastro);
  return { db, cadastro };
}

describe('protocolo', () => {
  test('tem o formato combinado, com o ano do envio', () => {
    const protocolo = gerarProtocolo(T1, () => false);
    assert.match(protocolo, FORMATO_PROTOCOLO);
    assert.ok(protocolo.startsWith('FX-2026-'));
  });

  test('não usa caractere ambíguo', () => {
    // Protocolo é lido ao telefone: 0 e O, 1 e I custam uma ligação a mais.
    for (let i = 0; i < 200; i += 1) {
      const sufixo = gerarProtocolo(T1, () => false).split('-')[2] ?? '';
      assert.equal(/[01OI]/.test(sufixo), false, `sufixo ambíguo: ${sufixo}`);
    }
  });

  test('desvia de protocolo já usado', () => {
    let primeiro: string | null = null;
    const protocolo = gerarProtocolo(T1, (candidato) => {
      if (primeiro === null) {
        primeiro = candidato;
        return true;
      }
      return false;
    });
    assert.notEqual(protocolo, primeiro);
  });

  test('desiste em voz alta quando não acha protocolo livre', () => {
    assert.throws(() => gerarProtocolo(T1, () => true), /20 tentativas/);
  });
});

describe('revisão antes do envio', () => {
  test('lista o que falta, com o endereço do passo que resolve', async () => {
    prepararPortas();
    const db = bancoMigrado();
    const cadastro = abrirCadastro(db, 'alfa', '11.222.333/0001-81');

    const resumo = resumoDoCadastro(db, cadastro.ctx);
    assert.ok(resumo);
    assert.equal(resumo.podeEnviar, false);
    assert.deepEqual(
      resumo.pendencias.map((p) => p.chave),
      ['empresa', 'documentos', 'questionario'],
    );
    for (const pendencia of resumo.pendencias) {
      assert.ok(pendencia.rota.startsWith('/central/cadastro'), pendencia.rota);
      assert.ok(pendencia.descricao.length > 0);
    }
  });

  test('pendência de documento nomeia o que falta anexar', async () => {
    const db = bancoMigrado();
    const cadastro = abrirCadastro(db, 'alfa', '11.222.333/0001-81');
    const lead = cadastroAberto(db, cadastro.ctx);
    assert.ok(lead);

    const pendencia = pendenciasDoEnvio(db, cadastro.ctx, lead).find(
      (p) => p.chave === 'documentos',
    );
    assert.ok(pendencia);
    // O catálogo nasce com contrato social e documento do representante
    // obrigatórios (migração 008).
    assert.match(pendencia.descricao, /Falta anexar/);
  });

  test('documento condicional e opcional não travam o envio', async () => {
    prepararPortas();
    const { db, cadastro } = await cadastroPronto();
    const exigencias = exigenciasDeDocumento(db, cadastro.ctx, cadastroAberto(db, cadastro.ctx)?.id ?? null);
    const naoObrigatorios = exigencias.filter((e) => e.obrigatoriedade !== 'OBRIGATORIO');
    assert.ok(naoObrigatorios.length > 0, 'o catálogo precisa ter tipo não obrigatório');
    assert.ok(naoObrigatorios.some((e) => e.status === 'AUSENTE'));

    const resumo = resumoDoCadastro(db, cadastro.ctx);
    assert.ok(resumo);
    assert.deepEqual(resumo.pendencias, []);
    assert.equal(resumo.podeEnviar, true);
  });

  test('mostra as respostas do questionário em texto, na ordem do catálogo', async () => {
    prepararPortas();
    const { db, cadastro } = await cadastroPronto();
    const resumo = resumoDoCadastro(db, cadastro.ctx);
    assert.ok(resumo);
    assert.equal(resumo.questionario[0]?.chave, 'funcionarios');
    assert.equal(resumo.questionario[0]?.resumo, '42');
    const picos = resumo.questionario.find((r) => r.chave === 'picos_simultaneos');
    assert.equal(picos?.resumo, 'Não sei informar');
    const volume = resumo.questionario.find((r) => r.chave === 'volume_arquivos');
    assert.equal(volume?.resumo, '250 GB');
  });

  test('sem cadastro aberto, não há resumo nem invenção de resumo', () => {
    const db = bancoMigrado();
    const agora = T0.toISOString();
    db.run(
      `INSERT INTO organizations (id, razao_social, cnpj, criado_em, atualizado_em)
       VALUES ('org_z', 'Zeta', '33333333000133', ?, ?)`,
      [agora, agora],
    );
    db.run(
      `INSERT INTO users (id, escopo, nome, email, senha_hash, criado_em, atualizado_em)
       VALUES ('usr_z', 'CLIENTE', 'Zilda', 'zilda@zeta.test', 'h', ?, ?)`,
      [agora, agora],
    );
    db.run(
      `INSERT INTO memberships (id, user_id, organization_id, role_id, principal, criado_em, atualizado_em)
       VALUES ('mem_z', 'usr_z', 'org_z', 'rol_cli_admin', 1, ?, ?)`,
      [agora, agora],
    );
    const { sessao } = criarSessao(
      db,
      { userId: 'usr_z', escopo: 'CLIENTE', organizationId: 'org_z' },
      T0,
    );
    assert.equal(resumoDoCadastro(db, contextoDaSessao(db, sessao)), null);
  });
});

describe('envio do cadastro', () => {
  test('gera protocolo, muda o status e devolve o rótulo público', async () => {
    prepararPortas();
    const { db, cadastro } = await cadastroPronto();

    const r = await enviarCadastro(db, cadastro.ctx, {
      ator: cadastro.ator,
      origem: ORIGEM,
      agora: T1,
    });
    assert.equal(r.ok, true);
    if (!r.ok) return;
    assert.match(r.protocolo, FORMATO_PROTOCOLO);
    assert.equal(r.status, 'ENVIADO');
    // O rótulo vem do mapa único de D-006, e não de texto solto aqui.
    assert.equal(r.statusPublico, rotuloPublico('ENVIADO'));

    const lead = cadastroAberto(db, cadastro.ctx);
    assert.equal(lead?.status, 'ENVIADO');
    assert.equal(lead?.protocolo, r.protocolo);
    assert.equal(lead?.enviado_em, T1.toISOString());
  });

  test('o envio apaga o rascunho, que guarda dado pessoal sem finalidade', async () => {
    prepararPortas();
    const { db, cadastro } = await cadastroPronto();
    const contextoRascunho = { ator: cadastro.ator, origem: ORIGEM, agora: T1 };

    // Rascunho com o que a pessoa digitou e ainda não validou: endereço,
    // contato e o CPF do representante. É exatamente o que não pode sobrar
    // depois que o cadastro vira análise (seção 8).
    salvarRascunho(
      db,
      cadastro.ctx,
      {
        etapa: 'empresa',
        campos: {
          logradouro: 'Rua das Flores',
          representanteCpf: '529.982.247-25',
          contatoFinanceiroEmail: 'financeiro@alfa.test',
        },
      },
      contextoRascunho,
    );
    const leadId = cadastroAberto(db, cadastro.ctx)?.id ?? '';
    const antes = lerRascunho(db, cadastro.ctx, leadId);
    assert.ok(antes, 'o rascunho precisa existir antes do envio');
    assert.deepEqual(Object.keys(antes.dados), ['empresa']);

    const r = await enviarCadastro(db, cadastro.ctx, {
      ator: cadastro.ator,
      origem: ORIGEM,
      agora: T1,
    });
    assert.equal(r.ok, true);

    const depois = lerRascunho(db, cadastro.ctx, leadId);
    assert.deepEqual(depois?.dados ?? {}, {}, 'nenhum dado digitado sobrevive ao envio');

    // O descarte entra na trilha: quem auditar depois vê que a linha foi
    // esvaziada pelo envio, e não por alguém mexendo no banco.
    const eventos = db.query<{ acao: string }>(
      'SELECT acao FROM audit_log WHERE entidade = ? ORDER BY rowid',
      ['cadastro_rascunhos'],
    );
    assert.ok(
      eventos.some((e) => e.acao === 'cadastro.rascunho.descartado'),
      'o descarte do rascunho precisa estar na auditoria',
    );
  });

  test('cadastro incompleto não é enviado e volta com as pendências', async () => {
    prepararPortas();
    const db = bancoMigrado();
    const cadastro = abrirCadastro(db, 'alfa', '11.222.333/0001-81');

    const r = await enviarCadastro(db, cadastro.ctx, {
      ator: cadastro.ator,
      origem: ORIGEM,
      agora: T1,
    });
    assert.equal(r.ok, false);
    if (r.ok) return;
    assert.equal(r.motivo, 'cadastro_incompleto');
    assert.equal(r.pendencias?.length, 3);

    const lead = cadastroAberto(db, cadastro.ctx);
    assert.equal(lead?.status, 'RASCUNHO');
    assert.equal(lead?.protocolo, null);
    assert.equal(email.caixaDeSaida().length, 0);
  });

  test('enviar duas vezes não gera dois protocolos', async () => {
    prepararPortas();
    const { db, cadastro } = await cadastroPronto();
    const contexto = { ator: cadastro.ator, origem: ORIGEM, agora: T1 };

    const primeiro = await enviarCadastro(db, cadastro.ctx, contexto);
    assert.equal(primeiro.ok, true);
    if (!primeiro.ok) return;

    const segundo = await enviarCadastro(db, cadastro.ctx, contexto);
    assert.equal(segundo.ok, false);
    if (segundo.ok) return;
    assert.equal(segundo.motivo, 'cadastro_enviado');
    // O segundo clique recebe o protocolo que já existe, em vez de um erro seco.
    assert.equal(segundo.protocolo, primeiro.protocolo);
    assert.equal(email.porEtiqueta(ETIQUETA_AVISO).length, 1);
  });

  test('o protocolo é único entre empresas', async () => {
    prepararPortas();
    const db = bancoMigrado();

    const protocolos = new Set<string>();
    for (const [sufixo, cnpj] of [
      ['alfa', '11.222.333/0001-81'],
      ['beta', '19.131.243/0001-97'],
    ] as const) {
      const cadastro = abrirCadastro(db, sufixo, cnpj);
      preencherEmpresa(db, cadastro);
      await anexarObrigatorios(db, cadastro);
      preencherQuestionario(db, cadastro);
      const r = await enviarCadastro(db, cadastro.ctx, {
        ator: cadastro.ator,
        origem: ORIGEM,
        agora: T1,
      });
      assert.equal(r.ok, true);
      if (r.ok) protocolos.add(r.protocolo);
    }
    assert.equal(protocolos.size, 2);
  });

  test('a trilha guarda a mudança de status com valor anterior e novo', async () => {
    prepararPortas();
    const { db, cadastro } = await cadastroPronto();
    const r = await enviarCadastro(db, cadastro.ctx, {
      ator: cadastro.ator,
      origem: ORIGEM,
      agora: T1,
    });
    assert.equal(r.ok, true);

    const linha = db.one<{
      campo: string;
      valor_anterior: string | null;
      valor_novo: string | null;
      ator_user_id: string | null;
      origem_ip: string | null;
    }>(
      `SELECT campo, valor_anterior, valor_novo, ator_user_id, origem_ip
         FROM audit_log WHERE organization_id = ? AND acao = ?`,
      [cadastro.orgId, ACAO_ENVIO.enviado],
    );
    assert.equal(linha?.campo, 'status');
    assert.equal(linha?.valor_anterior, 'RASCUNHO');
    assert.equal(linha?.valor_novo, 'ENVIADO');
    assert.equal(linha?.ator_user_id, cadastro.userId);
    assert.equal(linha?.origem_ip, ORIGEM.ip);
  });

  test('recusa por cadastro incompleto também fica na trilha', async () => {
    prepararPortas();
    const db = bancoMigrado();
    const cadastro = abrirCadastro(db, 'alfa', '11.222.333/0001-81');
    await enviarCadastro(db, cadastro.ctx, { ator: cadastro.ator, origem: ORIGEM, agora: T1 });

    const total = db.one<{ total: number }>(
      'SELECT COUNT(*) AS total FROM audit_log WHERE organization_id = ? AND acao = ?',
      [cadastro.orgId, ACAO_ENVIO.recusado],
    );
    assert.equal(total?.total, 1);
  });

  test('o acompanhamento traz protocolo, status público e data do envio', async () => {
    prepararPortas();
    const { db, cadastro } = await cadastroPronto();
    await enviarCadastro(db, cadastro.ctx, { ator: cadastro.ator, origem: ORIGEM, agora: T1 });

    const lead = cadastroAberto(db, cadastro.ctx);
    assert.ok(lead);
    const acompanhamento = acompanhamentoDoCadastro(lead);
    assert.match(acompanhamento.protocolo ?? '', FORMATO_PROTOCOLO);
    assert.equal(acompanhamento.status, 'ENVIADO');
    assert.equal(acompanhamento.statusPublico, 'Enviado');
    assert.ok(acompanhamento.descricaoStatus.length > 0);
    assert.equal(acompanhamento.enviadoEm, T1.toISOString());
  });
});

describe('cadastro não é contratação (seções 2 e 7)', () => {
  test('o envio não ativa cliente, não cria contrato e não libera acesso', async () => {
    prepararPortas();
    const { db, cadastro } = await cadastroPronto();
    const r = await enviarCadastro(db, cadastro.ctx, {
      ator: cadastro.ator,
      origem: ORIGEM,
      agora: T1,
    });
    assert.equal(r.ok, true);

    // A organização continua em PROSPECT: quem só se cadastrou não é cliente.
    const org = db.one<{ status: string }>('SELECT status FROM organizations WHERE id = ?', [
      cadastro.orgId,
    ]);
    assert.equal(org?.status, 'PROSPECT');

    // Nem contrato, nem assinatura, nem acesso ao produto. Enquanto a tabela
    // não existia, a conferência era a ausência dela; `contratos` existe desde
    // a tarefa 3.13, e a partir dela a conferência é a que sempre importou —
    // **nenhuma linha**. Tabela que ainda não existe continua sendo conferida
    // pela ausência, e passa a ser olhada por linha no dia em que nascer.
    const tabelas = db
      .query<{ name: string }>("SELECT name FROM sqlite_master WHERE type = 'table'")
      .map((t) => t.name);
    const proibidas = ['contratos', 'contrato_versoes', 'aceites', 'subscriptions', 'product_access'];
    for (const proibida of proibidas) {
      if (!tabelas.includes(proibida)) continue;
      assert.equal(
        db.one<{ n: number }>(`SELECT COUNT(*) AS n FROM ${proibida}`)?.n,
        0,
        `o envio do cadastro escreveu em ${proibida}: cadastro não é contratação`,
      );
    }

    // E o lead está em ENVIADO, que é estado de análise, não de ganho.
    assert.equal(cadastroAberto(db, cadastro.ctx)?.status, 'ENVIADO');
  });

  test('o aviso diz que o cadastro não libera acesso', async () => {
    prepararPortas();
    const { db, cadastro } = await cadastroPronto();
    await enviarCadastro(db, cadastro.ctx, { ator: cadastro.ator, origem: ORIGEM, agora: T1 });

    const aviso = email.porEtiqueta(ETIQUETA_AVISO)[0];
    assert.ok(aviso);
    assert.match(aviso.mensagem.texto, /não cria contrato nem libera acesso/);
  });
});

describe('aviso ao interessado', () => {
  test('o e-mail sai com o protocolo no assunto e no corpo', async () => {
    prepararPortas();
    const { db, cadastro } = await cadastroPronto();
    const r = await enviarCadastro(db, cadastro.ctx, {
      ator: cadastro.ator,
      origem: ORIGEM,
      agora: T1,
    });
    assert.equal(r.ok, true);
    if (!r.ok) return;

    const aviso = email.ultimoPara(cadastro.ator.email);
    assert.ok(aviso);
    assert.match(aviso.mensagem.assunto, new RegExp(r.protocolo));
    assert.match(aviso.mensagem.texto, new RegExp(r.protocolo));
    assert.match(aviso.mensagem.texto, /Central do Cliente/);
    assert.equal(aviso.mensagem.etiqueta, ETIQUETA_AVISO);
  });

  test('com o canal desligado, nada de WhatsApp e o envio segue', async () => {
    prepararPortas({ whatsappAtivo: false });
    const { db, cadastro } = await cadastroPronto();
    const r = await enviarCadastro(db, cadastro.ctx, {
      ator: cadastro.ator,
      origem: ORIGEM,
      agora: T1,
    });
    assert.equal(r.ok, true);
    assert.equal(whatsapp.caixaDeSaida().length, 0);
    assert.equal(email.caixaDeSaida().length, 1);
  });

  test('com o canal ligado, o WhatsApp sai pelo modelo aprovado', async () => {
    prepararPortas({ whatsappAtivo: true });
    const { db, cadastro } = await cadastroPronto();
    const r = await enviarCadastro(db, cadastro.ctx, {
      ator: cadastro.ator,
      origem: ORIGEM,
      agora: T1,
    });
    assert.equal(r.ok, true);
    if (!r.ok) return;

    const envio = whatsapp.porEtiqueta(ETIQUETA_AVISO)[0];
    assert.ok(envio);
    assert.equal(envio.mensagem.modelo, 'flex_cadastro_enviado');
    assert.deepEqual(envio.mensagem.parametros, ['Ana Pereira', r.protocolo]);
  });

  test('falha no aviso não desfaz o envio', async () => {
    prepararPortas();
    // Porta que quebra: o cadastro já está enviado quando o aviso roda, e o
    // protocolo que a pessoa viu na tela não pode desaparecer.
    definirPortaEmail({
      adaptador: 'quebrado',
      realizaOperacaoReal: false,
      enviar: async () => {
        throw new Error('fornecedor fora do ar');
      },
    });
    const { db, cadastro } = await cadastroPronto();

    const r = await enviarCadastro(db, cadastro.ctx, {
      ator: cadastro.ator,
      origem: ORIGEM,
      agora: T1,
    });
    assert.equal(r.ok, true);
    assert.equal(cadastroAberto(db, cadastro.ctx)?.status, 'ENVIADO');
  });
});

describe('isolamento entre empresas no envio', () => {
  test('o envio de uma empresa não mexe no cadastro da outra', async () => {
    prepararPortas();
    const db = bancoMigrado();

    const alfa = abrirCadastro(db, 'alfa', '11.222.333/0001-81');
    preencherEmpresa(db, alfa);
    await anexarObrigatorios(db, alfa);
    preencherQuestionario(db, alfa);

    const beta = abrirCadastro(db, 'beta', '19.131.243/0001-97');

    const r = await enviarCadastro(db, alfa.ctx, { ator: alfa.ator, origem: ORIGEM, agora: T1 });
    assert.equal(r.ok, true);

    const leadBeta = cadastroAberto(db, beta.ctx);
    assert.equal(leadBeta?.status, 'RASCUNHO');
    assert.equal(leadBeta?.protocolo, null);
  });

  test('cada resumo vê só a própria empresa', async () => {
    prepararPortas();
    const db = bancoMigrado();

    const alfa = abrirCadastro(db, 'alfa', '11.222.333/0001-81');
    preencherEmpresa(db, alfa);
    preencherQuestionario(db, alfa);
    const beta = abrirCadastro(db, 'beta', '19.131.243/0001-97');

    const resumoAlfa = resumoDoCadastro(db, alfa.ctx);
    const resumoBeta = resumoDoCadastro(db, beta.ctx);
    assert.equal(resumoAlfa?.lead.id, alfa.leadId);
    assert.equal(resumoBeta?.lead.id, beta.leadId);
    // A Beta não respondeu nada, e o resumo dela não herda resposta da Alfa.
    assert.deepEqual(resumoBeta?.questionario, []);
    assert.ok((resumoAlfa?.questionario.length ?? 0) > 0);
  });
});
