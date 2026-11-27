/**
 * Corrida nas funções de apoio corrigidas na varredura de D-212/D-264/D-272/D-273.
 *
 * Treze funções liam, **antes do `BEGIN`**, o estado que decide a escrita. A
 * correção moveu a leitura para dentro da transação (e, onde a janela tem um
 * `await` de rede no meio, condicionou o `UPDATE` ao estado lido). Este arquivo
 * é a regressão dessa correção.
 *
 * ---------------------------------------------------------------------------
 * O instrumento, e o que ele mede
 * ---------------------------------------------------------------------------
 * `comIntercalacao` (tests/ajuda/corrida.ts) enfia a requisição concorrente na
 * primeira chamada a `db.transacao`, isto é, **antes do `BEGIN`** da função sob
 * teste. O que isso reproduz é o *estado* que a corrida produz: a linha mudou
 * entre o momento em que a requisição foi montada e o momento em que ela
 * escreve. Com a leitura dentro da transação, a função relê e vê o estado de
 * agora; com a leitura antes do `BEGIN`, ela escreveria por cima.
 *
 * O que ele não mede está escrito no próprio apoio: atomicidade entre processos
 * é sustentada pelo conflito de escrita do WAL, e disso nenhum teste de um
 * processo só dá notícia.
 *
 * Uma função não cabe nesse molde e usa intercalação **de verdade**, não
 * simulada: `enviarDocumento` tem dois `await` antes da transação, então dois
 * envios disparados juntos se intercalam sozinhos (ver o `describe` dela).
 *
 * Cada teste cobra o **estado do banco**, e não só o valor devolvido: recusa
 * que devolve o motivo certo e grava a linha de todo jeito continua sendo o
 * defeito.
 */
import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { bancoMigrado } from '../ajuda/banco.ts';
import { cenarioDuasEmpresas, ctxComPapel, T0, type Cenario } from '../ajuda/cenario.ts';
import { comIntercalacao } from '../ajuda/corrida.ts';
import type { Banco } from '../../lib/db/driver.ts';
import { criarSessao } from '../../lib/auth/sessao.ts';
import { contextoDaSessao, type Contexto } from '../../lib/tenant/contexto.ts';
import { definirEscritor } from '../../lib/log.ts';

import {
  ACAO_CADASTRO,
  criarContaRepresentante,
} from '../../lib/cadastro/conta-representante.ts';
import { documentoLegal } from '../../lib/dominio/legal.ts';
import { autenticar } from '../../lib/auth/login.ts';
import { mfaObrigatorioPara } from '../../lib/auth/mfa.ts';
import { gerarHashSenha } from '../../lib/auth/password.ts';
import { criarPortaEmailDev, definirPortaEmail } from '../../lib/integracoes/email/index.ts';
import {
  criarPortaWhatsAppDev,
  definirPortaWhatsApp,
} from '../../lib/integracoes/whatsapp/index.ts';
import {
  criarArmazenamentoLocal,
  type PortaArmazenamento,
} from '../../lib/integracoes/armazenamento/index.ts';
import { criarAntivirusDev } from '../../lib/integracoes/antivirus/dev.ts';
import {
  definirPortaCadastroEmpresa,
  type PortaCadastroEmpresa,
} from '../../lib/integracoes/cadastro-empresa/index.ts';

import { consumirLimite, limiteDa } from '../../lib/seguranca/limite.ts';
import { enviarCadastro, exigenciasDeDocumento } from '../../lib/cadastro/envio.ts';
import { cadastroAberto, salvarDadosEmpresa } from '../../lib/cadastro/dados-empresa.ts';
import { salvarQuestionario } from '../../lib/cadastro/questionario.ts';
import { descartarRascunho, salvarRascunho } from '../../lib/cadastro/rascunho.ts';
import { solicitarComplementacao } from '../../lib/cadastro/complementacao.ts';
import { atualizarSituacaoCadastral } from '../../lib/cadastro/situacao-cnpj.ts';
import { mudarStatusCliente, promoverLeadACliente } from '../../lib/clientes/gestao-cliente.ts';
import { criarProposta } from '../../lib/propostas/montagem.ts';
import { enviarDocumento } from '../../lib/documentos/upload.ts';

definirEscritor(() => {});

const AGORA = T0.toISOString();
const DEPOIS = new Date('2026-11-26T15:00:00.000Z');
const ORIGEM_CENTRAL = { area: 'CENTRAL' as const, ip: '198.51.100.7', userAgent: 'teste' };
const ORIGEM_PAINEL = { area: 'PAINEL' as const, ip: '203.0.113.9', userAgent: 'teste' };

/** Ator da equipe, para as funções de Painel. */
const CTX_PAINEL = {
  ator: { tipo: 'USUARIO' as const, userId: 'usr_f', nome: 'Caio (Flex)', email: 'caio@flex.test' },
  origem: ORIGEM_PAINEL,
  agora: DEPOIS,
};

// ---------------------------------------------------------------------------
// Apoio do cadastro público (mesmo caminho de tests/cadastro/envio.test.ts)
// ---------------------------------------------------------------------------

type Cadastro = {
  ctx: Contexto;
  leadId: string;
  orgId: string;
  userId: string;
  ator: { tipo: 'USUARIO'; userId: string; email: string };
};

/** Portas em memória: nenhum envio real sai daqui. */
function prepararPortas(): void {
  definirPortaEmail(criarPortaEmailDev());
  definirPortaWhatsApp(criarPortaWhatsAppDev({ ativo: false }));
}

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
  assert.equal(criacao.ok, true, 'o cenário do cadastro deveria nascer');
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

function dadosEmpresa(extra: Record<string, string> = {}) {
  return {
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
  };
}

function preencherEmpresa(db: Banco, cadastro: Cadastro): void {
  const r = salvarDadosEmpresa(db, cadastro.ctx, dadosEmpresa(), {
    ator: cadastro.ator,
    origem: ORIGEM_CENTRAL,
    agora: T0,
  });
  assert.equal(r.ok, true, 'o preenchimento da empresa deveria passar');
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
    { ator: cadastro.ator, origem: ORIGEM_CENTRAL, agora: T0 },
  );
  assert.equal(r.ok, true, 'o questionário deveria passar');
}

/** PDF mínimo que passa pela conferência de assinatura do conteúdo. */
function pdf(extra = 'documento de teste'): Uint8Array {
  return new TextEncoder().encode(`%PDF-1.7\n${extra}\n%%EOF\n`);
}

function armazenamentoDeTeste(): PortaArmazenamento {
  return criarArmazenamentoLocal({ raiz: mkdtempSync(join(tmpdir(), 'flex-corrida-')) });
}

/**
 * Armazenamento com porteira no primeiro `gravar`.
 *
 * `Promise.all` **não** intercala `enviarDocumento` sozinho: cada chamada vai
 * do começo ao commit antes de a outra ler, e um teste apoiado nisso passa com
 * as leituras dentro ou fora da transação — ou seja, não mede nada (achado da
 * revisão do portão da fase 3). A porteira força a ordem que o defeito exige:
 * o primeiro envio para no `gravar`, o segundo passa inteiro e commita, e só
 * então o primeiro segue. Com as leituras antes do `BEGIN`, o primeiro calcula
 * `numero = 1` com o banco de antes e colide; com elas dentro, lê `1` e grava
 * `2`.
 */
function armazenamentoComPorteira(base: PortaArmazenamento): {
  porta: PortaArmazenamento;
  primeiroChegou: Promise<void>;
  liberar: () => void;
} {
  let avisarChegada!: () => void;
  let liberar!: () => void;
  const primeiroChegou = new Promise<void>((r) => {
    avisarChegada = r;
  });
  const liberado = new Promise<void>((r) => {
    liberar = r;
  });
  let primeiro = true;

  const porta: PortaArmazenamento = {
    ...base,
    gravar: async (arquivo) => {
      if (primeiro) {
        primeiro = false;
        avisarChegada();
        await liberado;
      }
      return base.gravar(arquivo);
    },
  };
  return { porta, primeiroChegou, liberar };
}

async function anexarObrigatorios(
  db: Banco,
  cadastro: Cadastro,
  armazenamento: PortaArmazenamento,
): Promise<void> {
  const leadId = cadastroAberto(db, cadastro.ctx)?.id ?? null;
  const chaves = exigenciasDeDocumento(db, cadastro.ctx, leadId)
    .filter((e) => e.obrigatoriedade === 'OBRIGATORIO')
    .map((e) => e.chave);

  for (const chave of chaves) {
    const r = await enviarDocumento(
      db,
      cadastro.ctx,
      {
        chaveTipo: chave,
        arquivo: {
          nomeOriginal: `${chave.toLowerCase()}.pdf`,
          tipoMime: 'application/pdf',
          conteudo: pdf(chave),
        },
      },
      {
        ator: cadastro.ator,
        origem: ORIGEM_CENTRAL,
        agora: T0,
        armazenamento,
        antivirus: criarAntivirusDev(),
      },
    );
    assert.equal(r.ok, true, `o envio de ${chave} deveria passar`);
  }
}

/** Cadastro pronto para enviar: empresa, documentos e questionário completos. */
async function cadastroPronto(): Promise<{ db: Banco; cadastro: Cadastro }> {
  prepararPortas();
  const db = bancoMigrado();
  const cadastro = abrirCadastro(db, 'alfa', '11.222.333/0001-81');
  preencherEmpresa(db, cadastro);
  await anexarObrigatorios(db, cadastro, armazenamentoDeTeste());
  preencherQuestionario(db, cadastro);
  return { db, cadastro };
}

/**
 * Marca o cadastro como enviado por via direta.
 *
 * A concorrente de `comIntercalacao` é síncrona (`() => void`), e o envio de
 * verdade é `async`. Onde o que importa é só o **estado** que a concorrente
 * deixa — cadastro fora de `RASCUNHO` —, o SQL direto é o que descreve esse
 * estado sem fingir uma chamada que não caberia ali. O `CHECK` de
 * `006_cadastro.sql` amarra os três campos, então os três são escritos.
 */
function marcarEnviado(db: Banco, leadId: string, protocolo = 'FX-2026-7F3K9Q'): void {
  const alteradas = db.run(
    `UPDATE leads
        SET status = 'ENVIADO', status_em = ?, enviado_em = ?, protocolo = ?, atualizado_em = ?
      WHERE id = ?`,
    [AGORA, AGORA, protocolo, AGORA, leadId],
  ).alteradas;
  assert.equal(alteradas, 1, 'a concorrente deveria ter enviado o cadastro');
}

/** Muda o status do lead por via direta, respeitando os gatilhos de 006 e 009. */
function mudarStatusLead(db: Banco, leadId: string, para: string): void {
  const motivo = para === 'PERDIDO' ? 'mpd_preco' : null;
  const alteradas = db.run(
    `UPDATE leads SET status = ?, status_em = ?, motivo_perda_id = ?, atualizado_em = ? WHERE id = ?`,
    [para, AGORA, motivo, AGORA, leadId],
  ).alteradas;
  assert.equal(alteradas, 1, `a concorrente deveria ter levado o lead para ${para}`);
}

/** O blob de `cadastro_rascunhos.dados`, lido cru do banco. */
function blobDoRascunho(db: Banco, leadId: string): Record<string, Record<string, string>> {
  const linha = db.one<{ dados: string }>(
    'SELECT dados FROM cadastro_rascunhos WHERE lead_id = ?',
    [leadId],
  );
  assert.ok(linha, 'a linha do rascunho deveria existir');
  return JSON.parse(linha.dados) as Record<string, Record<string, string>>;
}

// ---------------------------------------------------------------------------
// Apoio do Painel (CRM, propostas e clientes)
// ---------------------------------------------------------------------------

function inserirLead(c: Cenario, id: string, status: string, organizacao = 'org_a'): string {
  c.db.run(
    `INSERT INTO leads (
       id, organization_id, protocolo, status, status_em, enviado_em, motivo_perda_id,
       razao_social, nome_fantasia, cnpj,
       cep, logradouro, numero, bairro, cidade, uf,
       email_geral, telefone_geral, representante_nome, representante_cargo,
       criado_em, atualizado_em
     ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    [
      id,
      organizacao,
      status === 'RASCUNHO' ? null : `FX-2026-${id.slice(-4).toUpperCase()}`,
      status,
      AGORA,
      status === 'RASCUNHO' ? null : AGORA,
      status === 'PERDIDO' ? 'mpd_preco' : null,
      'Alfa Leilões e Gestão Patrimonial Ltda',
      'Alfa Leilões',
      organizacao === 'org_a' ? '11111111000191' : '22222222000192',
      '01310100',
      'Avenida Paulista',
      '1578',
      'Bela Vista',
      'São Paulo',
      'SP',
      'contato@alfa.test',
      '1133334444',
      'Dóris Nascimento Façanha',
      'Sócia-administradora',
      AGORA,
      AGORA,
    ],
  );
  return id;
}

/** Promove e leva o cliente até ATIVO pelo caminho válido do domínio. */
function levarAteAtivo(c: Cenario, leadId: string): void {
  const promovido = promoverLeadACliente(
    c.db,
    c.ctxFlex,
    { leadId, organizacao: 'org_a' },
    CTX_PAINEL,
  );
  assert.deepEqual(promovido, { ok: true, alterou: true }, 'a promoção deveria passar');

  for (const [para, hora] of [
    ['EM_IMPLANTACAO', '2026-11-26T16:00:00.000Z'],
    ['ATIVO', '2026-11-26T17:00:00.000Z'],
  ] as const) {
    const r = mudarStatusCliente(
      c.db,
      c.ctxFlex,
      { organizacao: 'org_a', para },
      { ...CTX_PAINEL, agora: new Date(hora) },
    );
    assert.deepEqual(r, { ok: true, alterou: true }, `a transição para ${para} deveria passar`);
  }
}

function historicoCru(db: Banco, organizacao: string) {
  return db.query<{ de: string; para: string; ocorrido_em: string }>(
    `SELECT de, para, ocorrido_em FROM organization_status_transicoes
      WHERE organization_id = ? ORDER BY ocorrido_em, id`,
    [organizacao],
  );
}

function statusDaOrganizacao(db: Banco, organizacao: string): string {
  return db.one<{ status: string }>('SELECT status FROM organizations WHERE id = ?', [
    organizacao,
  ])!.status;
}

// ---------------------------------------------------------------------------
// 1. consumirLimite
// ---------------------------------------------------------------------------

describe('corrida em consumirLimite', () => {
  test('tentativa concorrente faz a seguinte estourar o teto por identidade', () => {
    // Pega o furo de D-272: contando antes do `BEGIN`, N pedidos paralelos
    // liam a mesma contagem abaixo do teto e cada um gravava a sua tentativa,
    // então o teto de 3 aceitava 4. Com o `INSERT` abrindo a transação, a
    // contagem já enxerga a tentativa da concorrente — e a própria.
    const db = bancoMigrado();
    const teto = limiteDa('cadastro.criar').porIdentidade;

    // Sem IP de propósito: a única dimensão em jogo é a identidade, então a
    // recusa só pode vir dela.
    const tentar = (alvo: Banco) =>
      consumirLimite(alvo, { acao: 'cadastro.criar', ip: null, identidade: 'ana@alfa.test' }, T0);

    for (let i = 0; i < teto - 1; i += 1) {
      assert.equal(tentar(db).ok, true, `tentativa ${i + 1} deveria passar`);
    }

    // A concorrente gasta a última tentativa livre (a enésima, que ainda passa).
    const alvo = comIntercalacao(db, () => {
      assert.equal(tentar(db).ok, true, 'a concorrente deveria gastar a última tentativa');
    });

    const contar = () =>
      db.one<{ n: number }>(
        `SELECT COUNT(*) AS n FROM rate_limit_eventos
          WHERE acao = 'cadastro.criar' AND dimensao = 'IDENTIDADE'`,
      )!.n;
    // A concorrente ainda não rodou: `comIntercalacao` só a dispara no `BEGIN`
    // da tentativa abaixo.
    assert.equal(contar(), teto - 1, 'as tentativas semeadas');

    const estourou = tentar(alvo);
    assert.equal(estourou.ok, false);
    if (!estourou.ok) {
      assert.equal(estourou.dimensao, 'IDENTIDADE');
      assert.equal(estourou.limite, teto);
    }

    // Terceira regra do módulo: recusa não conta. O `ROLLBACK` desfaz o
    // `INSERT` que a própria tentativa fez para poder se contar, então o que
    // sobra são as semeadas mais a da concorrente — nenhum evento novo.
    assert.equal(
      contar(),
      teto,
      'a tentativa recusada deixou evento gravado, e quem insiste empurraria a janela para sempre',
    );
    db.close();
  });
});

// ---------------------------------------------------------------------------
// 2. enviarCadastro
// ---------------------------------------------------------------------------

describe('corrida em enviarCadastro', () => {
  test('o segundo envio recebe o protocolo de quem ganhou, sem sobrescrevê-lo', async () => {
    // Pega o defeito de D-212 no envio: status e pendências lidos antes do
    // `BEGIN` com `UPDATE` incondicional geravam dois protocolos, o segundo
    // sobrescrevia o primeiro, e o interessado ficava com um protocolo de
    // e-mail que já não existia no cadastro.
    const { db, cadastro } = await cadastroPronto();
    const contexto = { ator: cadastro.ator, origem: ORIGEM_CENTRAL, agora: T0 };

    // `enviarCadastro` é `async`, mas a parte transacional é síncrona: chamada
    // sem `await`, ela já gravou o envio quando a concorrente devolve. A
    // promessa é guardada para ser aguardada no fim (os avisos são `await`).
    let primeira: Promise<Awaited<ReturnType<typeof enviarCadastro>>> | null = null;
    const alvo = comIntercalacao(db, () => {
      primeira = enviarCadastro(db, cadastro.ctx, contexto);
    });

    const segunda = await enviarCadastro(alvo, cadastro.ctx, contexto);
    const ganhadora = await primeira!;

    assert.equal(ganhadora.ok, true, 'o primeiro envio deveria passar');
    if (!ganhadora.ok) return;

    assert.equal(segunda.ok, false);
    assert.equal(segunda.ok === false && segunda.motivo, 'cadastro_enviado');
    assert.equal(
      segunda.ok === false && segunda.protocolo,
      ganhadora.protocolo,
      'o segundo clique recebe o protocolo que já existe, não um novo',
    );

    // A invariante no banco: um protocolo, o de quem ganhou.
    const lead = db.one<{ status: string; protocolo: string | null }>(
      'SELECT status, protocolo FROM leads WHERE id = ?',
      [cadastro.leadId],
    );
    assert.equal(lead?.status, 'ENVIADO');
    assert.equal(lead?.protocolo, ganhadora.protocolo, 'o protocolo do lead foi sobrescrito');

    // E nenhum protocolo órfão: o perdedor não gravou o dele em lugar nenhum.
    const protocolos = db.query<{ n: number }>(
      'SELECT COUNT(DISTINCT protocolo) AS n FROM leads WHERE protocolo IS NOT NULL',
    );
    assert.equal(protocolos[0]?.n, 1);
    db.close();
  });
});

// ---------------------------------------------------------------------------
// 3. salvarRascunho e descartarRascunho
// ---------------------------------------------------------------------------

describe('corrida em salvarRascunho e descartarRascunho', () => {
  test('a etapa da concorrente sobrevive ao salvamento desta', () => {
    // Pega o lost update do blob: lendo `dados` antes do `BEGIN`, duas etapas
    // salvas ao mesmo tempo partiam do mesmo JSON e a segunda apagava a etapa
    // da primeira — sem autor e sem par de valores, e a pessoa reencontrava o
    // formulário em branco.
    const db = bancoMigrado();
    const cadastro = abrirCadastro(db, 'alfa', '11.222.333/0001-81');
    const contexto = { ator: cadastro.ator, origem: ORIGEM_CENTRAL, agora: T0 };

    const alvo = comIntercalacao(db, () => {
      const r = salvarRascunho(
        db,
        cadastro.ctx,
        { etapa: 'questionario', campos: { funcionarios: '42' } },
        contexto,
      );
      assert.equal(r.ok, true, 'o salvamento da concorrente deveria passar');
    });

    const r = salvarRascunho(
      alvo,
      cadastro.ctx,
      { etapa: 'empresa', campos: { cep: '80010010' } },
      contexto,
    );
    assert.equal(r.ok, true);

    const dados = blobDoRascunho(db, cadastro.leadId);
    assert.equal(dados.empresa?.cep, '80010010', 'a etapa desta gravação');
    assert.equal(
      dados.questionario?.funcionarios,
      '42',
      'a etapa da concorrente foi apagada pelo blob lido antes do BEGIN',
    );
    db.close();
  });

  test('descartar uma etapa não ressuscita nem apaga a etapa da concorrente', () => {
    // Mesmo defeito do outro lado: o blob lido antes do `BEGIN` faria o
    // descarte de uma etapa regravar o conteúdo que outra gravação acabou de
    // mudar — apagando a etapa nova junto com a descartada.
    const db = bancoMigrado();
    const cadastro = abrirCadastro(db, 'alfa', '11.222.333/0001-81');
    const contexto = { ator: cadastro.ator, origem: ORIGEM_CENTRAL, agora: T0 };

    assert.equal(
      salvarRascunho(
        db,
        cadastro.ctx,
        { etapa: 'empresa', campos: { cep: '80010010' } },
        contexto,
      ).ok,
      true,
    );

    const alvo = comIntercalacao(db, () => {
      const r = salvarRascunho(
        db,
        cadastro.ctx,
        { etapa: 'questionario', campos: { funcionarios: '42' } },
        contexto,
      );
      assert.equal(r.ok, true, 'o salvamento da concorrente deveria passar');
    });

    const r = descartarRascunho(alvo, cadastro.ctx, { etapa: 'empresa' }, contexto);
    assert.deepEqual(r, { ok: true, descartou: true });

    const dados = blobDoRascunho(db, cadastro.leadId);
    assert.equal(dados.empresa, undefined, 'a etapa descartada saiu');
    assert.equal(
      dados.questionario?.funcionarios,
      '42',
      'o descarte de uma etapa levou embora a etapa da concorrente',
    );
    db.close();
  });
});

// ---------------------------------------------------------------------------
// 4. mudarStatusCliente
// ---------------------------------------------------------------------------

describe('corrida em mudarStatusCliente', () => {
  test('duas transições concorrentes para o mesmo estado não gravam dois históricos', () => {
    // Pega o defeito de D-264: estado lido antes do `BEGIN`, duas mudanças
    // concorrentes passavam as duas pela validação de transição e gravavam dois
    // históricos dizendo ambos `de = ATIVO`.
    const c = cenarioDuasEmpresas();
    const lead = inserirLead(c, 'led_status_igual', 'GANHO');
    levarAteAtivo(c, lead);
    const antes = historicoCru(c.db, 'org_a').length;

    const alvo = comIntercalacao(c.db, () => {
      const r = mudarStatusCliente(
        c.db,
        c.ctxFlex,
        { organizacao: 'org_a', para: 'ENCERRADO', motivo: 'encerrado pela concorrente' },
        { ...CTX_PAINEL, agora: new Date('2026-11-26T18:00:00.000Z') },
      );
      assert.deepEqual(r, { ok: true, alterou: true }, 'a concorrente deveria encerrar');
    });

    const r = mudarStatusCliente(
      alvo,
      c.ctxFlex,
      { organizacao: 'org_a', para: 'ENCERRADO', motivo: 'encerrado por esta' },
      { ...CTX_PAINEL, agora: new Date('2026-11-26T19:00:00.000Z') },
    );

    // Relendo dentro da transação, esta vê que o estado pedido já vale: nada é
    // gravado, e o histórico não ganha ruído.
    assert.deepEqual(r, { ok: true, alterou: false });

    const historico = historicoCru(c.db, 'org_a');
    assert.equal(historico.length, antes + 1, 'uma transição aconteceu, e o histórico diz uma');
    const ultima = historico.at(-1);
    assert.equal(ultima?.de, 'ATIVO');
    assert.equal(ultima?.para, 'ENCERRADO');
    assert.equal(
      statusDaOrganizacao(c.db, 'org_a'),
      ultima?.para,
      'o status da organização tem de ser o destino da última transição gravada',
    );
    c.db.close();
  });

  test('a transição pedida sobre o estado velho parte do estado de agora', () => {
    // O mesmo defeito na forma em que ele mente: a perdedora gravava
    // `de = ATIVO` sobre um cliente que já estava SUSPENSO, e o histórico
    // deixava de ser uma cadeia.
    const c = cenarioDuasEmpresas();
    const lead = inserirLead(c, 'led_status_cadeia', 'GANHO');
    levarAteAtivo(c, lead);

    const alvo = comIntercalacao(c.db, () => {
      const r = mudarStatusCliente(
        c.db,
        c.ctxFlex,
        { organizacao: 'org_a', para: 'SUSPENSO', motivo: 'inadimplência' },
        { ...CTX_PAINEL, agora: new Date('2026-11-26T18:00:00.000Z') },
      );
      assert.deepEqual(r, { ok: true, alterou: true }, 'a concorrente deveria suspender');
    });

    // Esta requisição foi montada com o cliente em ATIVO e pede o encerramento.
    const r = mudarStatusCliente(
      alvo,
      c.ctxFlex,
      { organizacao: 'org_a', para: 'ENCERRADO', motivo: 'encerramento a pedido' },
      { ...CTX_PAINEL, agora: new Date('2026-11-26T19:00:00.000Z') },
    );
    assert.deepEqual(r, { ok: true, alterou: true });

    // O histórico é uma cadeia: o `de` de cada linha é o `para` da anterior.
    const historico = historicoCru(c.db, 'org_a');
    for (let i = 1; i < historico.length; i += 1) {
      assert.equal(
        historico[i]!.de,
        historico[i - 1]!.para,
        `a linha ${i} parte de um estado que a anterior não deixou`,
      );
    }
    const ultima = historico.at(-1);
    assert.equal(ultima?.de, 'SUSPENSO', 'o estado que esta transição de fato substituiu');
    assert.equal(ultima?.para, 'ENCERRADO');
    assert.equal(statusDaOrganizacao(c.db, 'org_a'), 'ENCERRADO');

    // E nenhuma linha diz que o cliente saiu de ATIVO direto para ENCERRADO.
    const inventada = historico.filter((h) => h.de === 'ATIVO' && h.para === 'ENCERRADO');
    assert.equal(inventada.length, 0, 'histórico com um par de valores que nunca existiu');
    c.db.close();
  });
});

// ---------------------------------------------------------------------------
// 5. salvarDadosEmpresa
// ---------------------------------------------------------------------------

describe('corrida em salvarDadosEmpresa', () => {
  test('cadastro enviado pela concorrente não recebe mais edição', () => {
    // Pega o defeito de D-212 no passo da empresa: status lido antes do
    // `BEGIN`, o cadastro enviado na janela ainda recebia edição — e a seção
    // 5.2 diz que alteração depois do envio passa por outra regra.
    const db = bancoMigrado();
    const cadastro = abrirCadastro(db, 'alfa', '11.222.333/0001-81');
    preencherEmpresa(db, cadastro);

    const alvo = comIntercalacao(db, () => {
      marcarEnviado(db, cadastro.leadId);
    });

    const r = salvarDadosEmpresa(
      alvo,
      cadastro.ctx,
      dadosEmpresa({ cidade: 'Londrina', razaoSocial: 'Razão da Edição Tardia Ltda' }),
      { ator: cadastro.ator, origem: ORIGEM_CENTRAL, agora: DEPOIS },
    );

    assert.equal(r.ok, false);
    assert.equal(r.ok === false && r.motivo, 'cadastro_enviado');

    // Nada dos dados novos entrou: nem no lead, nem na organização que o passo
    // da empresa também regrava.
    const lead = db.one<{ cidade: string | null; razao_social: string }>(
      'SELECT cidade, razao_social FROM leads WHERE id = ?',
      [cadastro.leadId],
    );
    assert.equal(lead?.cidade, 'Curitiba', 'a cidade da edição tardia foi gravada');
    assert.equal(lead?.razao_social, 'Alfa Leilões Ltda');

    const org = db.one<{ razao_social: string }>(
      'SELECT razao_social FROM organizations WHERE id = ?',
      [cadastro.orgId],
    );
    assert.equal(org?.razao_social, 'Alfa Leilões Ltda');
    db.close();
  });
});

// ---------------------------------------------------------------------------
// 6. solicitarComplementacao
// ---------------------------------------------------------------------------

describe('corrida em solicitarComplementacao', () => {
  test('lead encerrado pela concorrente não ganha pendência nenhuma', async () => {
    // Pega o defeito de D-212 na complementação: status lido antes do `BEGIN`,
    // o cadastro que virava GANHO, PERDIDO ou ARQUIVADO na janela recebia
    // pendência ABERTA que ninguém mais fecharia, e o interessado levava um
    // e-mail pedindo complemento de um cadastro já encerrado.
    prepararPortas();
    const db = bancoMigrado();
    const ctxFlex = ctxComPapel(db, 'COMERCIAL');
    const cadastro = abrirCadastro(db, 'alfa', '11.222.333/0001-81');
    marcarEnviado(db, cadastro.leadId);
    mudarStatusLead(db, cadastro.leadId, 'EM_ANALISE');

    const alvo = comIntercalacao(db, () => {
      mudarStatusLead(db, cadastro.leadId, 'ARQUIVADO');
    });

    const r = await solicitarComplementacao(
      alvo,
      ctxFlex,
      {
        leadId: cadastro.leadId,
        organizacao: cadastro.orgId,
        tipo: 'DOCUMENTO',
        referencia: 'CONTRATO_SOCIAL',
        descricao:
          'O contrato social enviado está sem a última alteração. Anexe a versão consolidada.',
      },
      { ator: CTX_PAINEL.ator, origem: ORIGEM_PAINEL, agora: DEPOIS },
    );

    assert.equal(r.ok, false);
    assert.equal(r.ok === false && r.motivo, 'lead_encerrado');

    const pendencias = db.one<{ n: number }>(
      'SELECT COUNT(*) AS n FROM lead_pendencias WHERE lead_id = ?',
      [cadastro.leadId],
    );
    assert.equal(pendencias?.n, 0, 'pendência aberta em cadastro encerrado');

    // E o lead não foi arrastado para AGUARDANDO_DOCUMENTOS pelo pedido recusado.
    const lead = db.one<{ status: string }>('SELECT status FROM leads WHERE id = ?', [
      cadastro.leadId,
    ]);
    assert.equal(lead?.status, 'ARQUIVADO');
    db.close();
  });
});

// ---------------------------------------------------------------------------
// 7. criarProposta
// ---------------------------------------------------------------------------

describe('corrida em criarProposta', () => {
  test('cadastro que virou PERDIDO pela concorrente não recebe proposta', () => {
    // Pega o defeito de D-212 na montagem: conferências lidas antes do
    // `BEGIN`, o cadastro que virava PERDIDO ou ARQUIVADO na janela recebia
    // proposta nova com a versão 1 aberta.
    const c = cenarioDuasEmpresas();
    const lead = inserirLead(c, 'led_proposta', 'NEGOCIACAO');

    const alvo = comIntercalacao(c.db, () => {
      mudarStatusLead(c.db, lead, 'PERDIDO');
    });

    const r = criarProposta(
      alvo,
      c.ctxFlex,
      { organizacao: 'org_a', titulo: 'Plataforma de leilões — plano Alfa', leadId: lead },
      CTX_PAINEL,
    );

    assert.equal(r.ok, false);
    assert.equal(r.ok === false && r.motivo, 'lead_nao_negociavel');

    // Nem proposta, nem a versão 1 que nasceria com ela.
    const propostas = c.db.one<{ n: number }>('SELECT COUNT(*) AS n FROM propostas')!;
    assert.equal(propostas.n, 0, 'proposta gravada para cadastro perdido');
    const versoes = c.db.one<{ n: number }>('SELECT COUNT(*) AS n FROM proposta_versoes')!;
    assert.equal(versoes.n, 0, 'versão aberta sem proposta que a sustente');
    c.db.close();
  });
});

// ---------------------------------------------------------------------------
// 8. enviarDocumento
// ---------------------------------------------------------------------------

describe('corrida em enviarDocumento', () => {
  test('dois envios do mesmo dossiê numeram 1 e 2, com uma única versão atual', async () => {
    // A intercalação é **forçada** por `armazenamentoComPorteira`, e não
    // deixada por conta do laço de eventos: `Promise.all` sozinho serializa as
    // duas chamadas (cada uma commita antes de a outra ler) e o teste passaria
    // com as leituras dentro ou fora da transação.
    //
    // Pega o defeito que o próprio comentário da função descreve: com as quatro
    // leituras antes do `BEGIN`, os dois envios calculavam o mesmo `numero` e
    // batiam no índice único, e o perdedor rebaixava uma versão que já não era
    // a atual e inseria uma segunda `atual = 1`.
    const c = cenarioDuasEmpresas();
    const porteira = armazenamentoComPorteira(armazenamentoDeTeste());
    const armazenamento = porteira.porta;
    const contexto = {
      ator: { tipo: 'USUARIO' as const, userId: 'usr_a', email: 'ana@alfa.test', nome: 'Ana' },
      origem: ORIGEM_CENTRAL,
      agora: T0,
      armazenamento,
      antivirus: criarAntivirusDev(),
    };

    const enviar = (marca: string) =>
      enviarDocumento(
        c.db,
        c.ctxClienteA,
        {
          chaveTipo: 'CARTAO_CNPJ',
          arquivo: {
            nomeOriginal: `cartao-${marca}.pdf`,
            tipoMime: 'application/pdf',
            conteudo: pdf(marca),
          },
        },
        contexto,
      );

    // O primeiro envio para no armazenamento; o segundo passa inteiro e
    // commita; só então o primeiro é liberado para entrar na transação.
    const pendente = enviar('primeiro');
    await porteira.primeiroChegou;
    const b = await enviar('segundo');
    porteira.liberar();
    const a = await pendente;
    assert.equal(a.ok, true, `o primeiro envio falhou: ${JSON.stringify(a)}`);
    assert.equal(b.ok, true, `o segundo envio falhou: ${JSON.stringify(b)}`);

    // Um dossiê só: o segundo envio é reenvio, não documento novo.
    const dossies = c.db.query<{ id: string }>(
      'SELECT id FROM documentos WHERE organization_id = ?',
      ['org_a'],
    );
    assert.equal(dossies.length, 1, 'os dois envios deveriam continuar o mesmo dossiê');

    const versoes = c.db.query<{ numero: number; atual: number }>(
      'SELECT numero, atual FROM documento_versoes WHERE documento_id = ? ORDER BY numero',
      [dossies[0]!.id],
    );
    assert.deepEqual(
      versoes.map((v) => v.numero),
      [1, 2],
      'os dois envios calcularam o mesmo número de versão',
    );
    assert.equal(
      versoes.filter((v) => v.atual === 1).length,
      1,
      'duas versões atuais para o mesmo dossiê',
    );
    // E a atual é a última, não a que perdeu a corrida.
    assert.equal(versoes.find((v) => v.atual === 1)?.numero, 2);
    c.db.close();
  });
});

// ---------------------------------------------------------------------------
// 9. atualizarSituacaoCadastral
// ---------------------------------------------------------------------------

/**
 * Porta que diz ter consultado de verdade.
 *
 * O adaptador `dev` nunca devolve `consultaReal: true`, e está certo — nada
 * real aconteceu nele. O caminho de consulta conclusiva precisa de um dublê, e
 * é este. (Mesma função de `tests/cadastro/situacao-cnpj.test.ts`; duplicada
 * aqui porque ela é o dublê deste arquivo, não apoio compartilhado.)
 */
function portaReal(situacao: string): PortaCadastroEmpresa {
  return {
    adaptador: 'fornecedor-de-teste',
    realizaOperacaoReal: true,
    consultar: () =>
      Promise.resolve({
        situacao: situacao as never,
        consultadoEm: T0.toISOString(),
        adaptador: 'fornecedor-de-teste',
        consultaReal: true,
      }),
  };
}

describe('corrida em atualizarSituacaoCadastral', () => {
  test('situação gravada pela concorrente durante a consulta de rede não é sobrescrita', async () => {
    // A janela daqui é a maior do sistema: entre a leitura do estado e a
    // escrita há um `await` de rede. Sem o `UPDATE` condicionado ao estado
    // lido (D-272), duas consultas gravavam a resposta mais velha por cima da
    // mais nova — desaprendendo uma situação recém-verificada — e a trilha saía
    // com um `antes` que já não era o valor substituído.
    const db = bancoMigrado();
    const cadastro = abrirCadastro(db, 'alfa', '11.222.333/0001-81');
    definirPortaCadastroEmpresa(portaReal('ATIVA'));

    const consultadoPelaConcorrente = '2026-11-26T20:00:00.000Z';
    const alvo = comIntercalacao(db, () => {
      const alteradas = db.run(
        `UPDATE leads SET situacao_cadastral = 'SUSPENSA', situacao_consultada_em = ?,
                          atualizado_em = ? WHERE id = ?`,
        [consultadoPelaConcorrente, consultadoPelaConcorrente, cadastro.leadId],
      ).alteradas;
      assert.equal(alteradas, 1, 'a concorrente deveria gravar a situação dela');
    });

    const r = await atualizarSituacaoCadastral(alvo, {
      leadId: cadastro.leadId,
      organizationId: cadastro.orgId,
      origem: ORIGEM_CENTRAL,
      agora: DEPOIS,
    });

    assert.equal(r.gravou, false, 'quem perde a corrida não escreve');
    assert.equal(r.consulta?.situacao, 'ATIVA', 'a consulta aconteceu; só não foi gravada');

    const lead = db.one<{ situacao_cadastral: string; situacao_consultada_em: string | null }>(
      'SELECT situacao_cadastral, situacao_consultada_em FROM leads WHERE id = ?',
      [cadastro.leadId],
    );
    assert.equal(lead?.situacao_cadastral, 'SUSPENSA', 'a situação da concorrente foi desaprendida');
    assert.equal(lead?.situacao_consultada_em, consultadoPelaConcorrente);

    // Nada escrito, nada auditado: trilha de uma gravação que não aconteceu
    // seria pior que a ausência dela.
    const trilha = db.one<{ n: number }>(
      `SELECT COUNT(*) AS n FROM audit_log
        WHERE entidade = 'leads' AND entidade_id = ?
          AND acao = 'cadastro.situacao_cadastral.consultada'`,
      [cadastro.leadId],
    );
    assert.equal(trilha?.n, 0);

    definirPortaCadastroEmpresa(null);
    db.close();
  });
});

// ---------------------------------------------------------------------------
// 10. promoverLeadACliente
// ---------------------------------------------------------------------------

describe('corrida em promoverLeadACliente', () => {
  test('lead que deixou de ser GANHO pela concorrente não vira cliente', () => {
    // Achado 5 da revisão da 3.8: lead e ficha lidos antes do `BEGIN`, um
    // cadastro que saía de GANHO na janela (voltava a negociação, era
    // arquivado) ainda virava cliente, com `cliente_desde` marcado e os
    // contatos copiados.
    const c = cenarioDuasEmpresas();
    const lead = inserirLead(c, 'led_promocao', 'GANHO');
    c.db.run(
      `INSERT INTO lead_contatos
         (id, organization_id, lead_id, tipo, nome, email, telefone, cargo, criado_em, atualizado_em)
       VALUES ('ctt_fin', 'org_a', ?, 'FINANCEIRO', 'Carla Ribeiro', 'carla@alfa.test',
               '1133334445', 'Gerente financeira', ?, ?)`,
      [lead, AGORA, AGORA],
    );

    const alvo = comIntercalacao(c.db, () => {
      mudarStatusLead(c.db, lead, 'ARQUIVADO');
    });

    const r = promoverLeadACliente(
      alvo,
      c.ctxFlex,
      { leadId: lead, organizacao: 'org_a' },
      CTX_PAINEL,
    );

    assert.deepEqual(r, { ok: false, motivo: 'lead_nao_ganho' });

    const org = c.db.one<{ cliente_desde: string | null; lead_origem_id: string | null; status: string }>(
      'SELECT cliente_desde, lead_origem_id, status FROM organizations WHERE id = ?',
      ['org_a'],
    );
    assert.equal(org?.cliente_desde, null, 'a empresa virou cliente com o cadastro arquivado');
    assert.equal(org?.lead_origem_id, null);
    assert.equal(org?.status, 'PROSPECT');

    // E nenhum contato foi copiado para a ficha.
    const contatos = c.db.one<{ n: number }>(
      'SELECT COUNT(*) AS n FROM organization_contatos WHERE organization_id = ?',
      ['org_a'],
    );
    assert.equal(contatos?.n, 0);
    c.db.close();
  });
});

// ---------------------------------------------------------------------------
// 11. salvarQuestionario
// ---------------------------------------------------------------------------

/** Os eventos de uma pergunta do questionário, por ordem de inserção. */
function trilhaDaPergunta(db: Banco, pergunta: string) {
  return db.query<{ valor_anterior: string | null; valor_novo: string | null }>(
    `SELECT valor_anterior, valor_novo FROM audit_log
      WHERE entidade = 'lead_respostas_questionario' AND campo = ?
        AND acao = 'cadastro.questionario.salvo'
      ORDER BY rowid`,
    [pergunta],
  );
}

function respostaNumerica(db: Banco, leadId: string, pergunta: string): number | null {
  return (
    db.one<{ valor_numero: number | null }>(
      'SELECT valor_numero FROM lead_respostas_questionario WHERE lead_id = ? AND pergunta = ?',
      [leadId, pergunta],
    )?.valor_numero ?? null
  );
}

describe('corrida em salvarQuestionario', () => {
  test('a trilha registra o valor que esta gravação de fato substituiu', () => {
    // Pega o defeito de D-212 no questionário: o conjunto de respostas lido
    // antes do `BEGIN` virava o `antes` da trilha, e a segunda gravação saía
    // com um par de valores que nunca coexistiu — "de 10 para 30" sobre uma
    // resposta que valia 20.
    const db = bancoMigrado();
    const cadastro = abrirCadastro(db, 'alfa', '11.222.333/0001-81');
    const contexto = { ator: cadastro.ator, origem: ORIGEM_CENTRAL, agora: T0 };

    assert.equal(
      salvarQuestionario(db, cadastro.ctx, { funcionarios: { numero: '10' } }, contexto).ok,
      true,
    );

    const alvo = comIntercalacao(db, () => {
      const r = salvarQuestionario(
        db,
        cadastro.ctx,
        { funcionarios: { numero: '20' } },
        contexto,
      );
      assert.equal(r.ok, true, 'a gravação da concorrente deveria passar');
    });

    const r = salvarQuestionario(
      alvo,
      cadastro.ctx,
      { funcionarios: { numero: '30' } },
      contexto,
    );
    assert.equal(r.ok, true);
    assert.deepEqual(r.ok === true && r.perguntasAlteradas, ['funcionarios']);

    assert.equal(respostaNumerica(db, cadastro.leadId, 'funcionarios'), 30);

    const eventos = trilhaDaPergunta(db, 'funcionarios');
    assert.equal(eventos.length, 3, 'três gravações reais, três eventos');
    const ultimo = eventos.at(-1);
    assert.equal(ultimo?.valor_anterior, '20', 'a trilha aponta o valor de dois passos atrás');
    assert.equal(ultimo?.valor_novo, '30');
    db.close();
  });

  test('valor que a concorrente já gravou não vira alteração nem evento', () => {
    // O outro lado do mesmo defeito: com o `antes` lido fora da transação, a
    // função comparava 10 com 20, escrevia de novo por cima do 20 da
    // concorrente e inventava um evento "de 10 para 20" que ninguém causou.
    const db = bancoMigrado();
    const cadastro = abrirCadastro(db, 'alfa', '11.222.333/0001-81');
    const contexto = { ator: cadastro.ator, origem: ORIGEM_CENTRAL, agora: T0 };

    assert.equal(
      salvarQuestionario(db, cadastro.ctx, { funcionarios: { numero: '10' } }, contexto).ok,
      true,
    );

    const alvo = comIntercalacao(db, () => {
      const r = salvarQuestionario(
        db,
        cadastro.ctx,
        { funcionarios: { numero: '20' } },
        contexto,
      );
      assert.equal(r.ok, true, 'a gravação da concorrente deveria passar');
    });

    // A concorrente ainda não rodou: ela só dispara no `BEGIN` da chamada
    // abaixo, então o único evento que pode entrar daqui para frente é o dela.
    const antes = trilhaDaPergunta(db, 'funcionarios').length;
    const r = salvarQuestionario(
      alvo,
      cadastro.ctx,
      { funcionarios: { numero: '20' } },
      contexto,
    );

    assert.equal(r.ok, true);
    assert.deepEqual(
      r.ok === true && r.perguntasAlteradas,
      [],
      'relendo dentro da transação, não há nada a mudar',
    );

    assert.equal(respostaNumerica(db, cadastro.leadId, 'funcionarios'), 20);
    assert.equal(
      trilhaDaPergunta(db, 'funcionarios').length,
      antes + 1,
      'evento inventado para uma alteração que não aconteceu',
    );
    db.close();
  });
});

// ---------------------------------------------------------------------------
// 12. autenticar
// ---------------------------------------------------------------------------

const SENHA_LOGIN = 'SenhaBoaDeTeste!2026';

/** Usuário de cliente com vínculo em papel que não exige segundo fator. */
function cenarioDeLogin(): Banco {
  const db = bancoMigrado();
  db.run(
    `INSERT INTO organizations (id, razao_social, criado_em, atualizado_em)
     VALUES ('org_a', 'Alfa Leilões', ?, ?)`,
    [AGORA, AGORA],
  );
  db.run(
    `INSERT INTO users (id, escopo, nome, email, senha_hash, criado_em, atualizado_em)
     VALUES ('usr_c', 'CLIENTE', 'Ana Lima', 'ana@alfa.test', ?, ?, ?)`,
    [gerarHashSenha(SENHA_LOGIN), AGORA, AGORA],
  );
  db.run(
    `INSERT INTO memberships (id, user_id, organization_id, role_id, principal, criado_em, atualizado_em)
     VALUES ('mem_a', 'usr_c', 'org_a', 'rol_cli_admin', 1, ?, ?)`,
    [AGORA, AGORA],
  );
  return db;
}

describe('corrida no login — papel que exige segundo fator', () => {
  test('promoção a papel com MFA na janela abre a sessão já com o fator exigido', () => {
    // Pega o furo de segurança que a correção fechou: `sessions.mfa_exigido` é
    // decidido pelo papel, e lido antes do `BEGIN` quem fosse promovido a papel
    // que exige segundo fator no instante do login abria sessão com
    // `mfaExigido = false` — segundo fator contornado por uma janela (seção 8).
    //
    // O papel é trocado no próprio vínculo porque é ele que
    // `mfaObrigatorioPara` lê: nenhum papel de cliente exige MFA hoje, então a
    // promoção que muda a resposta é a que leva o vínculo a papel de equipe.
    const db = cenarioDeLogin();
    assert.equal(
      mfaObrigatorioPara(db, 'usr_c'),
      false,
      'o cenário precisa começar sem MFA obrigatório',
    );

    const alvo = comIntercalacao(db, () => {
      const alteradas = db.run(
        "UPDATE memberships SET role_id = 'rol_comercial', atualizado_em = ? WHERE id = 'mem_a'",
        [AGORA],
      ).alteradas;
      assert.equal(alteradas, 1, 'a promoção da concorrente deveria valer');
      assert.equal(mfaObrigatorioPara(db, 'usr_c'), true, 'o papel novo exige MFA');
    });

    const r = autenticar(
      alvo,
      { email: 'ana@alfa.test', senha: SENHA_LOGIN, area: 'CENTRAL' },
      T0,
    );

    assert.equal(r.ok, true, `o login deveria passar: ${JSON.stringify(r)}`);
    assert.equal(r.ok === true && r.mfaPendente, true, 'segundo fator contornado pela janela');

    // A coluna é a trava de verdade: é dela que cada requisição seguinte lê se
    // o fator ainda está pendente.
    const sessoes = db.query<{ mfa_exigido: number; mfa_verificado_em: string | null }>(
      'SELECT mfa_exigido, mfa_verificado_em FROM sessions',
    );
    assert.equal(sessoes.length, 1, 'uma sessão aberta');
    assert.equal(
      sessoes[0]?.mfa_exigido,
      1,
      'a sessão nasceu sem exigir o segundo fator que o papel novo exige',
    );
    assert.equal(sessoes[0]?.mfa_verificado_em, null, 'o fator não foi dado como verificado');
    db.close();
  });
});

// ---------------------------------------------------------------------------
// 13. criarContaRepresentante
// ---------------------------------------------------------------------------

function entradaDeConta(extra: Record<string, string> = {}) {
  return {
    nome: 'Ana Pereira',
    email: 'ana@alfaleiloes.test',
    telefone: '(41) 99999-8888',
    cargo: 'REPRESENTANTE_LEGAL' as const,
    senha: 'SenhaBoaDeTeste!2026',
    razaoSocial: 'Alfa Leilões Ltda',
    cnpj: '11.222.333/0001-81',
    aceitouAviso: true,
    versaoAviso: documentoLegal('AVISO_CADASTRO').versao,
    ...extra,
  };
}

/** Quantas linhas o primeiro passo do cadastro deixou, por tabela. */
function contagens(db: Banco) {
  const um = (sql: string) => db.one<{ n: number }>(sql)!.n;
  return {
    users: um('SELECT COUNT(*) AS n FROM users'),
    organizations: um('SELECT COUNT(*) AS n FROM organizations'),
    leads: um('SELECT COUNT(*) AS n FROM leads'),
  };
}

function eventosDaRecusa(db: Banco, acao: string): number {
  return db.one<{ n: number }>('SELECT COUNT(*) AS n FROM audit_log WHERE acao = ?', [acao])!.n;
}

describe('corrida em criarContaRepresentante', () => {
  test('e-mail tomado pela conta concorrente recusa com mensagem, não com constraint', () => {
    // Pega o defeito que a correção fechou: conferências de unicidade lidas
    // antes do `BEGIN`, dois cadastros simultâneos com o mesmo e-mail passavam
    // os dois. O índice único impedia a linha duplicada, mas o perdedor
    // estourava erro cru em vez da mensagem que aponta login e recuperação de
    // senha — e a tentativa não entrava na trilha, que é o registro que a
    // equipe lê.
    const db = bancoMigrado();
    const ctx = { origem: { area: 'PUBLICO' as const }, agora: T0 };

    const alvo = comIntercalacao(db, () => {
      const primeira = criarContaRepresentante(db, entradaDeConta(), ctx);
      assert.equal(primeira.ok, true, 'a conta da concorrente deveria nascer');
    });

    assert.deepEqual(
      contagens(db),
      { users: 0, organizations: 0, leads: 0 },
      'a concorrente só roda no BEGIN da chamada abaixo',
    );

    // Mesmo e-mail, CNPJ livre: o que tem de recusar é o e-mail.
    const segunda = criarContaRepresentante(
      alvo,
      entradaDeConta({ cnpj: '11.444.777/0001-61', razaoSocial: 'Beta Leilões Ltda' }),
      ctx,
    );

    assert.equal(segunda.ok, false, 'duas contas com o mesmo e-mail');
    assert.ok(
      segunda.ok === false && segunda.erros.email,
      'a recusa precisa cair no campo do e-mail',
    );
    assert.equal(
      segunda.ok === false && segunda.erros.cnpj,
      undefined,
      'o CNPJ desta tentativa está livre',
    );

    // A recusa não é erro: o `COMMIT` acontece e a trilha da tentativa fica.
    assert.equal(eventosDaRecusa(db, ACAO_CADASTRO.emailEmUso), 1);

    // E nada da tentativa perdida sobrou: nem usuário, nem organização, nem lead.
    assert.deepEqual(
      contagens(db),
      { users: 1, organizations: 1, leads: 1 },
      'a tentativa perdida deixou linha para trás',
    );
    db.close();
  });

  test('CNPJ tomado pela conta concorrente recusa no campo do CNPJ', () => {
    // Mesmo defeito na outra conferência, e o estrago é maior: duas
    // organizações para o mesmo CNPJ partem o tenant da empresa em dois.
    const db = bancoMigrado();
    const ctx = { origem: { area: 'PUBLICO' as const }, agora: T0 };

    const alvo = comIntercalacao(db, () => {
      const primeira = criarContaRepresentante(db, entradaDeConta(), ctx);
      assert.equal(primeira.ok, true, 'a conta da concorrente deveria nascer');
    });

    // Mesmo CNPJ, e-mail livre: o que tem de recusar é o CNPJ.
    const segunda = criarContaRepresentante(
      alvo,
      entradaDeConta({ email: 'bruno@alfaleiloes.test', nome: 'Bruno Alves' }),
      ctx,
    );

    assert.equal(segunda.ok, false, 'duas organizações para o mesmo CNPJ');
    assert.ok(
      segunda.ok === false && segunda.erros.cnpj,
      'a recusa precisa cair no campo do CNPJ',
    );
    assert.equal(
      segunda.ok === false && segunda.erros.email,
      undefined,
      'o e-mail desta tentativa está livre',
    );

    assert.equal(eventosDaRecusa(db, ACAO_CADASTRO.cnpjEmUso), 1);
    assert.deepEqual(
      contagens(db),
      { users: 1, organizations: 1, leads: 1 },
      'a tentativa perdida deixou linha para trás',
    );
    db.close();
  });
});
