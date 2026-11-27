/**
 * Ponta a ponta do envio do cadastro na Central (tarefa 2.14b, seções 4.6 e 8).
 *
 * Por que existe, se `tests/cadastro/envio.test.ts` já cobre protocolo, status,
 * pendências e aviso: ali o serviço é chamado direto, com contexto montado à
 * mão. Aqui o que se exercita é a **costura** — o par cookie/campo de CSRF numa
 * Server Action de verdade, a sessão lida dos cookies, o redirecionamento para
 * o acompanhamento e a recusa que volta para a tela com a lista de pendências.
 * Foi nesse tipo de emenda que dois defeitos reais passaram por centenas de
 * testes verdes na fase 1.
 *
 * O que é real: a ação de `app/central/cadastro/revisao/acoes.ts`, o CSRF, a
 * sessão, o domínio de status, a auditoria e o banco. Simulados, só
 * `next/headers`, `next/navigation` e as portas de e-mail e WhatsApp.
 */
import { test, describe, before, beforeEach, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

// O banco precisa ser escolhido antes de qualquer import que leia a
// configuração. `NODE_ENV=test` junto: fora de `test`, `config.arquivoBanco`
// devolve o banco de **desenvolvimento**.
Object.assign(process.env, { NODE_ENV: 'test' });
const PASTA = mkdtempSync(join(tmpdir(), 'flex-e2e-envio-'));
process.env.DATABASE_FILE_TEST = join(PASTA, 'e2e-envio.sqlite');

import '../ajuda/next-falso.ts';
import { cookieGravado, prepararRequisicao, RedirecionamentoDeTeste } from '../ajuda/contexto-next.ts';

const { banco, fecharBanco } = await import('../../lib/db/driver.ts');
const { aplicarMigracoes } = await import('../../lib/db/migrador.ts');
const { definirEscritor } = await import('../../lib/log.ts');
const { NOME_COOKIE } = await import('../../lib/auth/cookie.ts');
const { criarSessao } = await import('../../lib/auth/sessao.ts');
const { contextoDaSessao } = await import('../../lib/tenant/contexto.ts');
const { criarContaRepresentante } = await import('../../lib/cadastro/conta-representante.ts');
const { salvarDadosEmpresa, cadastroAberto } = await import(
  '../../lib/cadastro/dados-empresa.ts'
);
const { salvarQuestionario } = await import('../../lib/cadastro/questionario.ts');
const { enviarDocumento } = await import('../../lib/documentos/upload.ts');
const { exigenciasDeDocumento, ACAO_ENVIO, FORMATO_PROTOCOLO, ROTA_ACOMPANHAMENTO } = await import(
  '../../lib/cadastro/envio.ts'
);
const { documentoLegal } = await import('../../lib/dominio/legal.ts');
const { rotacionarCsrfParaSessao } = await import('../../lib/auth/servidor.ts');
const { criarPortaEmailDev, definirPortaEmail } = await import(
  '../../lib/integracoes/email/index.ts'
);
const { criarPortaWhatsAppDev, definirPortaWhatsApp } = await import(
  '../../lib/integracoes/whatsapp/index.ts'
);
const { criarArmazenamentoLocal } = await import('../../lib/integracoes/armazenamento/index.ts');
const { criarAntivirusDev } = await import('../../lib/integracoes/antivirus/dev.ts');
const acoes = await import('../../app/central/cadastro/revisao/acoes.ts');

definirEscritor(() => {});

const T0 = new Date('2026-11-25T12:00:00.000Z');
const COFRE_CENTRAL = 'flex_csrf_central';
const ORIGEM = { area: 'CENTRAL' as const, ip: '203.0.113.7', userAgent: 'Mozilla/5.0' };

type Conta = {
  cookies: Record<string, string>;
  userId: string;
  orgId: string;
  leadId: string;
  email: string;
};

let armazenamento: ReturnType<typeof criarArmazenamentoLocal>;
let email: ReturnType<typeof criarPortaEmailDev>;

before(() => {
  aplicarMigracoes(banco(), 'migrations');
  armazenamento = criarArmazenamentoLocal({ raiz: join(PASTA, 'arquivos') });
});

beforeEach(() => {
  const db = banco();
  // Ordem importa: filha antes de mãe, por causa das chaves estrangeiras.
  for (const tabela of [
    'audit_log',
    'documento_acessos',
    'documento_versoes',
    'documentos',
    'email_confirmation_tokens',
    'consentimentos',
    'cadastro_rascunhos',
    'lead_contatos',
    'lead_pendencias',
    'lead_respostas_questionario',
    'leads',
    'sessions',
    'memberships',
    'users',
    'organizations',
    'rate_limit_eventos',
    'login_attempts',
  ]) {
    db.run(`DELETE FROM ${tabela}`);
  }
  // Portas em memória: nenhum envio real, e a caixa é inspecionável.
  email = criarPortaEmailDev();
  definirPortaEmail(email);
  definirPortaWhatsApp(criarPortaWhatsAppDev({ ativo: false }));
});

after(() => {
  fecharBanco();
  rmSync(PASTA, { recursive: true, force: true });
});

// ---------------------------------------------------------------------------
// Apoio
// ---------------------------------------------------------------------------

function abrirConta(sufixo: string, cnpj: string): Conta {
  const db = banco();
  const endereco = `ana@${sufixo}leiloes.test`;
  const criacao = criarContaRepresentante(
    db,
    {
      nome: 'Ana Pereira',
      email: endereco,
      telefone: '(41) 99999-8888',
      cargo: 'REPRESENTANTE_LEGAL',
      senha: 'SenhaForteDeTeste!2026',
      razaoSocial: `${sufixo} Leilões Ltda`,
      cnpj,
      aceitouAviso: true,
      versaoAviso: documentoLegal('AVISO_CADASTRO').versao,
    },
    { origem: { area: 'PUBLICO' }, agora: T0 },
  );
  assert.equal(criacao.ok, true);
  if (!criacao.ok) throw new Error('cenário inválido');

  // A sessão nasce **agora**, não em T0: a ação lê a sessão com a hora real do
  // processo, e uma sessão datada no passado cairia na janela de inatividade.
  const { token, sessao } = criarSessao(db, {
    userId: criacao.userId,
    escopo: 'CLIENTE',
    organizationId: criacao.organizationId,
  });

  prepararRequisicao({ cookies: { [NOME_COOKIE.CLIENTE]: token } });
  rotacionarCsrfParaSessao('CENTRAL', sessao.id);
  const cofre = cookieGravado(COFRE_CENTRAL);
  assert.ok(cofre?.value, 'o cofre de CSRF da sessão não foi emitido');

  return {
    cookies: { [NOME_COOKIE.CLIENTE]: token, [COFRE_CENTRAL]: cofre.value },
    userId: criacao.userId,
    orgId: criacao.organizationId,
    leadId: criacao.leadId,
    email: endereco,
  };
}

function contextoDaConta(conta: Conta) {
  const db = banco();
  const sessao = db.one<{ id: string; user_id: string; escopo: string; organization_id: string }>(
    'SELECT * FROM sessions WHERE user_id = ? ORDER BY criado_em DESC LIMIT 1',
    [conta.userId],
  );
  assert.ok(sessao);
  return contextoDaSessao(db, sessao as never);
}

function ator(conta: Conta) {
  return { tipo: 'USUARIO' as const, userId: conta.userId, email: conta.email };
}

function preencherEmpresa(conta: Conta): void {
  const r = salvarDadosEmpresa(
    banco(),
    contextoDaConta(conta),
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
    { ator: ator(conta), origem: ORIGEM, agora: T0 },
  );
  assert.equal(r.ok, true);
}

function preencherQuestionario(conta: Conta): void {
  const r = salvarQuestionario(
    banco(),
    contextoDaConta(conta),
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
    { ator: ator(conta), origem: ORIGEM, agora: T0 },
  );
  assert.equal(r.ok, true);
}

/** PDF mínimo que passa pela conferência de assinatura do conteúdo. */
function pdf(): Uint8Array {
  return new TextEncoder().encode('%PDF-1.4\n% documento de teste\n');
}

async function anexarObrigatorios(conta: Conta): Promise<void> {
  const db = banco();
  const ctx = contextoDaConta(conta);
  for (const exigencia of exigenciasDeDocumento(db, ctx, cadastroAberto(db, ctx)?.id ?? null).filter(
    (e) => e.obrigatoriedade === 'OBRIGATORIO',
  )) {
    const r = await enviarDocumento(
      db,
      ctx,
      {
        chaveTipo: exigencia.chave,
        arquivo: {
          nomeOriginal: `${exigencia.chave.toLowerCase()}.pdf`,
          tipoMime: 'application/pdf',
          conteudo: pdf(),
        },
      },
      {
        ator: ator(conta),
        origem: ORIGEM,
        agora: T0,
        armazenamento,
        antivirus: criarAntivirusDev(),
      },
    );
    assert.equal(r.ok, true, `envio de ${exigencia.chave} falhou`);
  }
}

/** Conta com o cadastro pronto para enviar. */
async function contaPronta(sufixo = 'alfa', cnpj = '11.222.333/0001-81'): Promise<Conta> {
  const conta = abrirConta(sufixo, cnpj);
  preencherEmpresa(conta);
  await anexarObrigatorios(conta);
  preencherQuestionario(conta);
  return conta;
}

/** Coloca a conta "no navegador" para a próxima ação. */
function comoConta(conta: Conta, extra: { ip?: string } = {}): void {
  prepararRequisicao({ cookies: conta.cookies, ip: extra.ip ?? '203.0.113.7' });
}

function formulario(csrf?: string): FormData {
  const dados = new FormData();
  if (csrf) dados.set('_csrf', csrf);
  return dados;
}

/**
 * Chama a ação e devolve o que aconteceu: o estado de recusa, ou o destino do
 * redirecionamento quando o envio passa.
 */
async function enviar(
  conta: Conta,
  opcoes: { csrf?: string | null; ip?: string } = {},
): Promise<Record<string, unknown>> {
  comoConta(conta, opcoes.ip ? { ip: opcoes.ip } : {});
  const csrf = opcoes.csrf === null ? undefined : (opcoes.csrf ?? conta.cookies[COFRE_CENTRAL]);
  try {
    return (await acoes.enviarCadastroParaAnalise({}, formulario(csrf))) as Record<string, unknown>;
  } catch (erro) {
    if (erro instanceof RedirecionamentoDeTeste) return { destino: erro.destino };
    throw erro;
  }
}

function leadDoBanco(leadId: string) {
  return banco().one<{ status: string; protocolo: string | null; enviado_em: string | null }>(
    'SELECT status, protocolo, enviado_em FROM leads WHERE id = ?',
    [leadId],
  );
}

// ---------------------------------------------------------------------------
// 1. Proteção da mutação
// ---------------------------------------------------------------------------

describe('proteção da ação de envio', () => {
  test('sem o campo de CSRF, o cadastro não é enviado', async () => {
    const conta = await contaPronta();
    const resposta = await enviar(conta, { csrf: null });

    assert.equal('destino' in resposta, false, 'o envio passou sem CSRF');
    assert.match(String(resposta.erro), /\S/);
    assert.equal(leadDoBanco(conta.leadId)?.status, 'RASCUNHO');
  });

  test('com o campo de CSRF de outra sessão, o cadastro não é enviado', async () => {
    const conta = await contaPronta();
    const outra = abrirConta('beta', '45.997.418/0001-53');
    const resposta = await enviar(conta, { csrf: outra.cookies[COFRE_CENTRAL] });

    assert.equal('destino' in resposta, false);
    assert.equal(leadDoBanco(conta.leadId)?.status, 'RASCUNHO');
  });

  test('sem sessão, o cadastro não é enviado', async () => {
    const conta = await contaPronta();
    prepararRequisicao({ cookies: { [COFRE_CENTRAL]: conta.cookies[COFRE_CENTRAL] as string } });
    let resposta: Record<string, unknown>;
    try {
      resposta = (await acoes.enviarCadastroParaAnalise(
        {},
        formulario(conta.cookies[COFRE_CENTRAL]),
      )) as Record<string, unknown>;
    } catch (erro) {
      if (erro instanceof RedirecionamentoDeTeste) {
        throw new Error('o envio passou sem sessão');
      }
      throw erro;
    }
    assert.match(String(resposta.erro), /sess/i);
    assert.equal(leadDoBanco(conta.leadId)?.status, 'RASCUNHO');
  });
});

// ---------------------------------------------------------------------------
// 2. O envio em si
// ---------------------------------------------------------------------------

describe('envio pela ação da tela', () => {
  test('cadastro completo é enviado e a pessoa vai para o acompanhamento', async () => {
    const conta = await contaPronta();
    const resposta = await enviar(conta);

    assert.deepEqual(resposta, { destino: ROTA_ACOMPANHAMENTO });

    const lead = leadDoBanco(conta.leadId);
    assert.equal(lead?.status, 'ENVIADO');
    assert.match(lead?.protocolo ?? '', FORMATO_PROTOCOLO);
    assert.ok(lead?.enviado_em, 'o cadastro foi enviado sem data de envio');
  });

  test('no sucesso a ação redireciona e não devolve estado nenhum', async () => {
    // Contrato do qual a tela depende: `FormularioEnvio` recebe `undefined`
    // quando o envio passa, porque a navegação já está a caminho. A primeira
    // versão da tela guardava esse `undefined` no estado e quebrava no render
    // seguinte — com o cadastro já enviado do lado do servidor. Se um dia a
    // ação voltar a devolver objeto no sucesso, este teste cai antes da tela.
    const conta = await contaPronta();
    comoConta(conta);
    await assert.rejects(
      () => acoes.enviarCadastroParaAnalise({}, formulario(conta.cookies[COFRE_CENTRAL])),
      (erro: unknown) => {
        assert.ok(erro instanceof RedirecionamentoDeTeste);
        assert.equal(erro.destino, ROTA_ACOMPANHAMENTO);
        return true;
      },
    );
  });

  test('o envio avisa o representante por e-mail, com o protocolo', async () => {
    const conta = await contaPronta();
    await enviar(conta);

    const registro = email.ultimoPara(conta.email);
    assert.ok(registro, 'nenhum e-mail saiu do envio para o representante');
    const mensagem = registro.mensagem;
    const protocolo = leadDoBanco(conta.leadId)?.protocolo ?? '';
    assert.ok(
      `${mensagem.assunto} ${mensagem.texto}`.includes(protocolo),
      'o aviso saiu sem o protocolo',
    );
  });

  test('o envio não libera acesso ao produto', async () => {
    const conta = await contaPronta();
    await enviar(conta);

    // Regra que não se negocia: cadastro não é contratação. A organização
    // continua prospect e nenhum ambiente é provisionado.
    const org = banco().one<{ status: string }>('SELECT status FROM organizations WHERE id = ?', [
      conta.orgId,
    ]);
    assert.notEqual(org?.status, 'ATIVO');
  });

  test('o segundo clique não gera um segundo protocolo', async () => {
    const conta = await contaPronta();
    await enviar(conta);
    const primeiro = leadDoBanco(conta.leadId)?.protocolo;

    const resposta = await enviar(conta);
    assert.equal('destino' in resposta, false, 'o segundo envio redirecionou como se fosse novo');
    assert.equal(resposta.protocolo, primeiro);
    assert.match(String(resposta.erro), /já foi enviado/i);
    assert.equal(leadDoBanco(conta.leadId)?.protocolo, primeiro);
  });

  test('cadastro incompleto é recusado, com a lista do que falta e a rota de cada item', async () => {
    const conta = abrirConta('alfa', '11.222.333/0001-81');
    const resposta = await enviar(conta);

    assert.equal('destino' in resposta, false);
    const pendencias = resposta.pendencias as { chave: string; rota: string }[] | undefined;
    assert.ok(pendencias && pendencias.length > 0, 'recusou sem dizer o que falta');
    for (const pendencia of pendencias) {
      assert.ok(pendencia.rota.startsWith('/central/cadastro'), pendencia.rota);
    }
    assert.equal(leadDoBanco(conta.leadId)?.status, 'RASCUNHO');
  });

  test('o envio fica na auditoria, com autor, origem e a troca de status', async () => {
    const conta = await contaPronta();
    await enviar(conta, { ip: '198.51.100.9' });

    const evento = banco().one<{
      acao: string;
      ator_user_id: string | null;
      ator_email: string | null;
      origem_area: string | null;
      origem_ip: string | null;
      origem_user_agent: string | null;
      entidade: string;
      entidade_id: string | null;
      campo: string | null;
      valor_anterior: string | null;
      valor_novo: string | null;
    }>('SELECT * FROM audit_log WHERE acao = ? ORDER BY ocorrido_em DESC LIMIT 1', [
      ACAO_ENVIO.enviado,
    ]);
    assert.ok(evento, 'o envio não foi auditado');
    assert.equal(evento.ator_user_id, conta.userId);
    assert.equal(evento.ator_email, conta.email);
    assert.equal(evento.origem_area, 'CENTRAL');
    assert.equal(evento.entidade, 'leads');
    assert.equal(evento.entidade_id, conta.leadId);
    assert.equal(evento.campo, 'status');
    assert.equal(evento.valor_anterior, 'RASCUNHO');
    assert.equal(evento.valor_novo, 'ENVIADO');
    assert.equal(evento.origem_user_agent, 'teste/1.0');
    // IP nulo aqui é o comportamento correto, não uma falha do registro:
    // `ipDaRequisicao` só lê cabeçalho de encaminhamento com `CONFIAR_PROXY`
    // ligado, e neste harness não há endereço de socket. Nulo honesto é melhor
    // que IP escrito pelo próprio cliente.
    assert.equal(evento.origem_ip, null);
  });

  test('a recusa por cadastro incompleto também fica na auditoria', async () => {
    const conta = abrirConta('alfa', '11.222.333/0001-81');
    await enviar(conta);

    const evento = banco().one<{ detalhe: string | null; ator_user_id: string | null }>(
      'SELECT * FROM audit_log WHERE acao = ? ORDER BY ocorrido_em DESC LIMIT 1',
      [ACAO_ENVIO.recusado],
    );
    assert.ok(evento, 'a recusa não foi auditada');
    assert.equal(evento.ator_user_id, conta.userId);
    assert.match(String(evento.detalhe), /incompleto/i);
  });
});

// ---------------------------------------------------------------------------
// 3. Isolamento entre empresas
// ---------------------------------------------------------------------------

describe('isolamento no envio', () => {
  test('enviar pela conta de uma empresa não mexe no cadastro da outra', async () => {
    const alfa = await contaPronta('alfa', '11.222.333/0001-81');
    const beta = await contaPronta('beta', '45.997.418/0001-53');

    await enviar(alfa);

    assert.equal(leadDoBanco(alfa.leadId)?.status, 'ENVIADO');
    // Nenhum id de lead atravessa a requisição: a organização vem da sessão.
    // Então a conta de beta continua com o cadastro dela em rascunho.
    assert.equal(leadDoBanco(beta.leadId)?.status, 'RASCUNHO');
    assert.equal(leadDoBanco(beta.leadId)?.protocolo, null);
  });

  test('as duas empresas recebem protocolos diferentes', async () => {
    const alfa = await contaPronta('alfa', '11.222.333/0001-81');
    const beta = await contaPronta('beta', '45.997.418/0001-53');

    await enviar(alfa);
    await enviar(beta);

    const umA = leadDoBanco(alfa.leadId)?.protocolo;
    const umB = leadDoBanco(beta.leadId)?.protocolo;
    assert.match(umA ?? '', FORMATO_PROTOCOLO);
    assert.match(umB ?? '', FORMATO_PROTOCOLO);
    assert.notEqual(umA, umB);
  });
});
