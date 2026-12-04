/**
 * Isolamento entre empresas na superfície financeira (tarefa 5.15, seção 8).
 *
 * `tests/isolamento.test.ts` prova o **mecanismo** (a organização vem da
 * sessão, o repositório recusa consulta sem filtro); `isolamento-cadastro`,
 * `isolamento-comercial` e `isolamento-central` provam as entidades das fases
 * 2, 3 e 4. Este arquivo faz o mesmo pela superfície da **fase 5**: assinatura,
 * fatura, pagamento e cartão — dos dois lados, o do cliente (Central) e o da
 * Flex (cartão de cobrança do contrato no Painel).
 *
 * O ataque tem quatro formas, uma por bloco, e um controle:
 *
 *  1. **a leitura não mistura empresas.** Com as duas empresas cheias de massa
 *     equivalente, nenhuma leitura de Alfa deixa escapar uma agulha de Beta. A
 *     lista de agulhas tem uma por superfície nomeada no critério da tarefa —
 *     ids de assinatura, fatura, cartão e contrato, apelido do cartão
 *     (cartão), motivo do cancelamento (fatura) e mensagem de recusa do
 *     gateway (pagamento) —, porque superfície sem agulha é superfície cuja
 *     varredura não pode falhar. O teste varre o JSON da resposta inteira, e
 *     não um campo escolhido a dedo: campo novo acrescentado depois cai dentro
 *     da varredura sem ninguém lembrar de incluí-lo;
 *  2. **id da outra empresa não alcança o alvo.** Alfa manda, na chamada, o id
 *     de uma fatura, assinatura, contrato ou cartão de Beta — e, no Painel,
 *     ainda diz `organizacao: 'org_a'` para que a guarda não tenha como se
 *     apoiar no parâmetro. A porta responde "inexistente" e **o dado de Beta
 *     fica como estava**: a conferência do efeito é o que separa recusa de
 *     verdade de recusa decorativa. A varredura de vencidas entra aqui: ela é
 *     escrita em lote, e lote é onde o filtro por empresa costuma faltar;
 *  3. **a recusa não revela a existência.** Id de outra empresa e id inventado
 *     recebem a mesma resposta. Diferença entre as duas transforma a lista de
 *     ids num oráculo que diz o que existe na outra empresa;
 *  4. **a sessão não troca de lado.** Sessão da Flex é recusada nas portas
 *     financeiras da Central, e sessão de cliente é recusada nas portas do
 *     Painel — inclusive quando o cliente passa a **própria** organização no
 *     parâmetro que essas portas aceitam. E perfil de cliente sem
 *     `financeiro.ler` não lê, sem `pagamento.gerenciar` não paga.
 *
 * E o controle, que não é ataque: as mesmas portas, com o alvo da própria
 * empresa, alcançam. Sem ele o arquivo passaria inteiro com todas as funções
 * quebradas devolvendo `null`.
 *
 * **A camada acima não está aqui, e por quê.** As Server Actions de
 * `app/central/**` derivam a organização da sessão e nunca do `FormData`
 * (D-100); as do Painel leem a empresa do contrato. Quem prova isso com sessão
 * e CSRF de verdade são os e2e de cada tela.
 */
import { test, describe, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { cenarioDuasEmpresas, ctxComPapel, T0, type Cenario } from './ajuda/cenario.ts';
import { comContratoVigente } from './ajuda/contrato-ativo.ts';
import type { Banco } from '../lib/db/driver.ts';
import type { Contexto } from '../lib/tenant/contexto.ts';
import { EscopoIncorretoError, PermissaoNegadaError } from '../lib/auth/rbac.ts';
import { definirEscritor } from '../lib/log.ts';
import { criarArmazenamentoLocal } from '../lib/integracoes/armazenamento/index.ts';
import { criarPortaEmailDev, definirPortaEmail } from '../lib/integracoes/email/index.ts';
import {
  criarPortaPagamentoDev,
  type PedidoDeCobranca,
  type PortaPagamento,
  type ResultadoDeCobranca,
} from '../lib/integracoes/pagamento/index.ts';

import {
  cobrancaDoContrato,
  condicoesDeCobrancaDoContrato,
  criarAssinaturaDoContrato,
  mudarStatusDaAssinatura,
} from '../lib/financeiro/assinaturas.ts';
import {
  emitirFaturaDoCiclo,
  ensaioDeEmissao,
  historicoDeFaturas,
  marcarFaturasVencidas,
  mudarStatusDaFatura,
} from '../lib/financeiro/faturas.ts';
import { visaoDaCobrancaDoContrato } from '../lib/financeiro/visao-cobranca.ts';
import {
  definirCartaoPrincipal,
  meusCartoes,
  registrarCartao,
  removerCartao,
} from '../lib/financeiro/cartoes.ts';
import { pagarFaturaDaCentral } from '../lib/financeiro/pagamento-fatura.ts';
import { minhasFaturas } from '../lib/central/faturas.ts';
import { minhasCobrancas } from '../lib/central/cobrancas.ts';
import { minhaContratacao } from '../lib/central/pagamentos.ts';

definirEscritor(() => {});

const armazenamento = criarArmazenamentoLocal({
  raiz: mkdtempSync(join(tmpdir(), 'flex-isolamento-financeiro-')),
});

before(() => definirPortaEmail(criarPortaEmailDev()));
after(() => definirPortaEmail(null));

const ATOR_FLEX = {
  tipo: 'USUARIO' as const,
  userId: 'usr_f',
  nome: 'Caio (Flex)',
  email: 'caio@flex.test',
};
const ORIGEM_PAINEL = { area: 'PAINEL' as const, ip: '203.0.113.7', userAgent: 'teste' };
const ORIGEM_CENTRAL = { area: 'CENTRAL' as const, ip: '198.51.100.22', userAgent: 'teste' };

const NO_PAINEL = {
  ator: ATOR_FLEX,
  origem: ORIGEM_PAINEL,
  agora: new Date(T0.getTime() + 60_000),
};

/** A escrita vista da Central, em nome de quem a sessão diz ser. */
function naCentral(ctx: Contexto, quando = new Date(T0.getTime() + 120_000)) {
  return {
    ator: {
      tipo: 'USUARIO' as const,
      userId: ctx.userId,
      nome: 'Financeiro da empresa',
      email: 'fin@teste.test',
    },
    origem: ORIGEM_CENTRAL,
    agora: quando,
  };
}

/** Uma data civil bem depois de todo vencimento do cenário. */
const DEPOIS_DE_TUDO = '2027-06-01';

/**
 * O texto que toda tentativa cruzada planta.
 *
 * Um só, e nomeado, para que o retrato da outra empresa possa ser varrido por
 * ele: escrita que vazasse carimbando `cancelamento_motivo` sem mudar `status`
 * passaria por uma asserção de estado, mas não por esta.
 */
const TEXTO_DA_TENTATIVA = 'Tentativa feita no lugar da outra empresa.';

type Perfil = {
  org: string;
  apelidoCartao: string;
  apelidoAlternativo: string;
  motivoCancelamento: string;
  recusaDoGateway: string;
  /**
   * Mensalidade distinta por empresa, em centavos.
   *
   * Sem isso a superfície de dinheiro fica sem agulha: as leituras que
   * devolvem só valor e estado — `ensaioDeEmissao`,
   * `condicoesDeCobrancaDoContrato` — responderiam o mesmo JSON para as duas
   * empresas, e a varredura passaria com o filtro por empresa arrancado
   * (achado da revisão desta tarefa).
   */
  mensalidadeCentavos: number;
  descricaoDoItem: string;
  /** Agulhas: textos, valores e ids que só existem nesta empresa. */
  agulhas: string[];
};

const ALFA: Perfil = {
  org: 'org_a',
  apelidoCartao: 'Cartão corporativo da Alfa',
  apelidoAlternativo: 'Cartão reserva da Alfa',
  motivoCancelamento: 'Competência emitida em dobro pela Alfa; cancelada para reemissão.',
  recusaDoGateway: 'Cartão da Alfa sem limite disponível.',
  mensalidadeCentavos: 250_000,
  descricaoDoItem: 'Mensalidade da plataforma contratada pela Alfa',
  agulhas: [],
};

const BETA: Perfil = {
  org: 'org_b',
  apelidoCartao: 'Cartão corporativo da Beta',
  apelidoAlternativo: 'Cartão reserva da Beta',
  motivoCancelamento: 'Competência emitida em dobro pela Beta; cancelada para reemissão.',
  recusaDoGateway: 'Cartão da Beta sem limite disponível.',
  mensalidadeCentavos: 317_500,
  descricaoDoItem: 'Mensalidade da plataforma contratada pela Beta',
  agulhas: [],
};

/**
 * Um gateway de mentira: aceita a tokenização pelo adaptador `dev` e recusa a
 * cobrança com a mensagem que o teste escolheu.
 *
 * A recusa é o desfecho de propósito: ela grava a tentativa com a mensagem do
 * fornecedor — a agulha da superfície de pagamento — e **deixa a fatura
 * aberta**, o que mantém o alvo pagável para o bloco do controle.
 */
function portaQueRecusa(perfil: Perfil): PortaPagamento {
  const dev = criarPortaPagamentoDev({ ativa: true, agora: () => T0.toISOString() });
  let sequencia = 0;
  return {
    ...dev,
    adaptador: 'falso',
    async cobrar(pedido: PedidoDeCobranca): Promise<ResultadoDeCobranca> {
      sequencia += 1;
      return {
        cobrancaId: `cob_falso_${perfil.org}_${sequencia}`,
        status: 'RECUSADA',
        valorCentavos: pedido.valorCentavos,
        moeda: 'BRL',
        meio: pedido.meio,
        repetida: false,
        recusaCodigo: 'sem_saldo',
        recusaMotivo: perfil.recusaDoGateway,
      };
    },
  };
}

type Massa = {
  perfil: Perfil;
  /** Financeiro da empresa: o papel com `financeiro.ler` e `pagamento.gerenciar`. */
  financeiro: Contexto;
  /**
   * O gateway `dev` que tokenizou os cartões desta empresa.
   *
   * Guardado, e não criado de novo em cada chamada, porque o adaptador `dev`
   * guarda os cartões numa caixa em memória própria: uma instância nova não
   * reconhece o token da anterior e responde `gateway_falhou`. Um fornecedor de
   * verdade é um só para o processo inteiro, e é esse mundo que o teste imita.
   */
  gateway: PortaPagamento;
  contratoId: string;
  assinaturaId: string;
  /** A fatura cancelada, que carrega o motivo do cancelamento. */
  faturaCanceladaId: string;
  /** A fatura viva: alvo do pagamento e da varredura de vencidas. */
  faturaAbertaId: string;
  cartaoPrincipalId: string;
  cartaoAlternativoId: string;
};

/**
 * Empresa cheia: contrato ativo, cobrança ativa, duas faturas (uma cancelada,
 * uma aberta), dois cartões e uma tentativa de cobrança recusada.
 *
 * Tudo pelo caminho real da fase 5 — nenhuma linha fabricada por SQL —, porque
 * massa fabricada à mão é massa que o teste inventou e a aplicação nunca
 * produziria.
 */
async function encher(c: Cenario, perfil: Perfil): Promise<Massa> {
  const org = perfil.org;
  const { contratoId } = await comContratoVigente(c, armazenamento, {
    organizacao: org,
    mensalidadeCentavos: perfil.mensalidadeCentavos,
    descricaoDoItem: perfil.descricaoDoItem,
  });

  const criada = criarAssinaturaDoContrato(
    c.db,
    c.ctxFlex,
    { contratoId, organizacao: org },
    NO_PAINEL,
  );
  assert.equal(criada.ok, true, JSON.stringify(criada));
  if (!criada.ok) throw new Error('inalcançável');
  const assinaturaId = criada.assinaturaId;

  const ativa = mudarStatusDaAssinatura(
    c.db,
    c.ctxFlex,
    { assinaturaId, para: 'ATIVA', organizacao: org },
    NO_PAINEL,
  );
  assert.equal(ativa.ok, true, JSON.stringify(ativa));

  const primeira = emitirFaturaDoCiclo(
    c.db,
    c.ctxFlex,
    { assinaturaId, organizacao: org },
    NO_PAINEL,
  );
  assert.equal(primeira.ok, true, JSON.stringify(primeira));
  if (!primeira.ok) throw new Error('inalcançável');

  const cancelada = mudarStatusDaFatura(
    c.db,
    c.ctxFlex,
    {
      faturaId: primeira.faturaId,
      para: 'CANCELADA',
      motivo: perfil.motivoCancelamento,
      organizacao: org,
    },
    NO_PAINEL,
  );
  assert.equal(cancelada.ok, true, JSON.stringify(cancelada));

  const segunda = emitirFaturaDoCiclo(
    c.db,
    c.ctxFlex,
    { assinaturaId, organizacao: org },
    NO_PAINEL,
  );
  assert.equal(segunda.ok, true, JSON.stringify(segunda));
  if (!segunda.ok) throw new Error('inalcançável');

  const financeiro = ctxComPapel(c.db, 'CLIENTE_FINANCEIRO', org, { sufixo: org });
  const dev = criarPortaPagamentoDev({ ativa: true, agora: () => T0.toISOString() });

  const principal = await registrarCartao(
    c.db,
    financeiro,
    { tokenDeCheckout: `chk_${org}_1`, apelido: perfil.apelidoCartao, principal: true },
    naCentral(financeiro, new Date(T0.getTime() + 90_000)),
    dev,
  );
  assert.equal(principal.ok, true, JSON.stringify(principal));

  const alternativo = await registrarCartao(
    c.db,
    financeiro,
    { tokenDeCheckout: `chk_${org}_2`, apelido: perfil.apelidoAlternativo, principal: false },
    naCentral(financeiro, new Date(T0.getTime() + 95_000)),
    dev,
  );
  assert.equal(alternativo.ok, true, JSON.stringify(alternativo));

  // Pelo apelido, e não pela ordem de criação: ordem é detalhe de relógio, e
  // se ela escorregar os dois ids trocam de papel em silêncio — o teste
  // quebraria pelo motivo errado.
  const cartaoDe = (apelido: string) =>
    c.db.one<{ id: string; token: string; gateway_cliente_id: string; ultimos_digitos: string }>(
      `SELECT id, token, gateway_cliente_id, ultimos_digitos
         FROM payment_method_tokens WHERE organization_id = ? AND apelido = ?`,
      [org, apelido],
    );
  const linhaPrincipal = cartaoDe(perfil.apelidoCartao);
  const linhaAlternativa = cartaoDe(perfil.apelidoAlternativo);
  if (!linhaPrincipal || !linhaAlternativa) throw new Error('cartão não encontrado pelo apelido');
  assert.equal(contarDaEmpresa(c.db, 'payment_method_tokens', org), 2);

  // A tentativa recusada: deixa a mensagem do fornecedor no histórico de
  // cobranças e a fatura aberta.
  const recusado = await pagarFaturaDaCentral(
    c.db,
    financeiro,
    { faturaId: segunda.faturaId },
    naCentral(financeiro, new Date(T0.getTime() + 100_000)),
    portaQueRecusa(perfil),
  );
  assert.equal(recusado.ok, false, JSON.stringify(recusado));
  if (!recusado.ok) assert.equal(recusado.motivo, 'recusada');

  const massa: Massa = {
    perfil,
    financeiro,
    gateway: dev,
    contratoId,
    assinaturaId,
    faturaCanceladaId: primeira.faturaId,
    faturaAbertaId: segunda.faturaId,
    cartaoPrincipalId: linhaPrincipal.id,
    cartaoAlternativoId: linhaAlternativa.id,
  };

  // As agulhas só existem depois da massa: id e token são duas delas, e nascem
  // aqui. A lista cobre uma por superfície do critério da tarefa — cobrança
  // (id e mensalidade), fatura (id, motivo do cancelamento e descrição do
  // item), pagamento (mensagem de recusa do fornecedor) e cartão (id, apelido,
  // token, cadastro no fornecedor e últimos dígitos) —, mais a própria
  // organização, que é a agulha mais universal.
  perfil.agulhas = [
    perfil.org,
    perfil.apelidoCartao,
    perfil.apelidoAlternativo,
    perfil.motivoCancelamento,
    perfil.recusaDoGateway,
    perfil.descricaoDoItem,
    String(perfil.mensalidadeCentavos),
    massa.contratoId,
    massa.assinaturaId,
    massa.faturaCanceladaId,
    massa.faturaAbertaId,
    linhaPrincipal.id,
    linhaPrincipal.token,
    linhaPrincipal.gateway_cliente_id,
    linhaPrincipal.ultimos_digitos,
    linhaAlternativa.id,
    linhaAlternativa.token,
    linhaAlternativa.ultimos_digitos,
  ];

  return massa;
}

/** O cenário completo: as duas empresas cheias, construído uma vez por teste. */
async function duasEmpresasCheias(): Promise<{ c: Cenario; a: Massa; b: Massa }> {
  const c = cenarioDuasEmpresas();
  const a = await encher(c, ALFA);
  const b = await encher(c, BETA);
  return { c, a, b };
}

/**
 * A agulha está no texto? Agulha só de dígitos (os últimos dígitos do cartão,
 * a mensalidade em centavos) conta apenas inteira, sem letra ou dígito colado
 * dos lados. Os últimos dígitos de Beta são fixos (`4208` e `0412`, do token
 * de checkout), mas os ids da resposta são `prefixo_` + 32 hex sorteados, e
 * quatro dígitos seguidos surgem por acaso dentro de um id de Alfa: a
 * varredura acusava vazamento em rodada aleatória. Um cartão vazado aparece
 * como valor próprio — `"4208"`, `•••• 4208`, `final 4208` — e continua
 * achado; o id, o token e o cadastro no fornecedor seguem por substring.
 */
function contemAgulha(texto: string, agulha: string): boolean {
  if (!/^\d+$/.test(agulha)) return texto.includes(agulha);
  return new RegExp(`(?<![0-9A-Za-z])${agulha}(?![0-9A-Za-z])`).test(texto);
}

/** Nenhuma agulha da outra empresa em nenhum canto da resposta. */
function semAgulhasDe(valor: unknown, perfil: Perfil, onde: string): void {
  const texto = JSON.stringify(valor ?? null);
  for (const agulha of perfil.agulhas) {
    assert.ok(
      !contemAgulha(texto, agulha),
      `${onde}: "${agulha}" (da empresa ${perfil.org}) apareceu na resposta`,
    );
  }
}

/** Alguma agulha da própria empresa na resposta: a varredura não é vazia. */
function comAlgumaAgulhaDe(valor: unknown, perfil: Perfil, onde: string): void {
  const texto = JSON.stringify(valor ?? null);
  assert.ok(
    perfil.agulhas.some((agulha) => contemAgulha(texto, agulha)),
    `${onde}: nenhuma agulha da própria empresa ${perfil.org} apareceu — a varredura passaria com a leitura quebrada`,
  );
}

function faturaNoBanco(db: Banco, faturaId: string) {
  return db.one<{ status: string; valor_pago_centavos: number; pago_em: string | null }>(
    'SELECT status, valor_pago_centavos, pago_em FROM invoices WHERE id = ?',
    [faturaId],
  );
}

function cartaoNoBanco(db: Banco, cartaoId: string) {
  return db.one<{ status: string; principal: number; apelido: string }>(
    'SELECT status, principal, apelido FROM payment_method_tokens WHERE id = ?',
    [cartaoId],
  );
}

function statusDaAssinatura(db: Banco, assinaturaId: string): string | undefined {
  return db.one<{ status: string }>('SELECT status FROM subscriptions WHERE id = ?', [
    assinaturaId,
  ])?.status;
}

function contarDaEmpresa(db: Banco, tabela: 'invoices' | 'payments' | 'subscriptions' | 'cobranca_tentativas' | 'payment_method_tokens', org: string): number {
  return (
    db.one<{ total: number }>(
      `SELECT COUNT(*) AS total FROM ${tabela} WHERE organization_id = ?`,
      [org],
    )?.total ?? -1
  );
}

/**
 * As tabelas em que o dinheiro de uma empresa mora, mais a trilha.
 *
 * Todas têm `organization_id`, e é por ele que o retrato recorta.
 */
const TABELAS_DO_DINHEIRO = [
  'subscriptions',
  'invoices',
  'invoice_itens',
  'payments',
  'cobranca_tentativas',
  'payment_method_tokens',
  'audit_log',
] as const;

/**
 * Tudo o que a empresa tem de financeiro, coluna por coluna.
 *
 * Por que o retrato inteiro, e não os campos que a tela mostra: a revisão desta
 * tarefa provou que conferir `status` não basta. Os `CHECK` da migração 021
 * aceitam `cancelado_em` e `cancelamento_motivo` preenchidos **sem** mudança de
 * `status`, de modo que uma escrita cruzada poderia carimbar a linha da outra
 * empresa e passar por uma asserção de estado. `SELECT *` fecha essa porta e
 * ainda cobre coluna que nem existe hoje; `audit_log` entra porque trilha da
 * outra empresa também é dado da outra empresa.
 */
function retratoFinanceiro(db: Banco, org: string): Record<string, unknown[]> {
  const retrato: Record<string, unknown[]> = {};
  for (const tabela of TABELAS_DO_DINHEIRO) {
    retrato[tabela] = db.query<Record<string, unknown>>(
      `SELECT * FROM ${tabela} WHERE organization_id = ? ORDER BY id`,
      [org],
    );
  }
  return retrato;
}

/** O retrato de Beta não mudou, e nada do que Alfa tentou plantar está nele. */
function betaIntacta(db: Banco, antes: Record<string, unknown[]>, onde: string): void {
  const depois = retratoFinanceiro(db, 'org_b');
  assert.deepEqual(depois, antes, `${onde}: o retrato financeiro de Beta mudou`);
  assert.ok(
    !JSON.stringify(depois).includes(TEXTO_DA_TENTATIVA),
    `${onde}: o texto plantado por Alfa apareceu em alguma linha de Beta`,
  );
}

// ---------------------------------------------------------------------------
// 1. A leitura não mistura empresas
// ---------------------------------------------------------------------------

describe('a leitura financeira é da empresa da sessão', () => {
  test('nenhuma leitura da Central de Alfa escapa uma agulha de Beta, nem o contrário', async () => {
    const { c, a, b } = await duasEmpresasCheias();

    const leituras: Array<[string, (ctx: Contexto) => unknown]> = [
      ['minhasFaturas', (ctx) => minhasFaturas(c.db, ctx)],
      ['minhasCobrancas', (ctx) => minhasCobrancas(c.db, ctx)],
      ['minhaContratacao', (ctx) => minhaContratacao(c.db, ctx)],
      [
        'meusCartoes',
        (ctx) =>
          meusCartoes(c.db, ctx, {
            porta: criarPortaPagamentoDev({ ativa: true, agora: () => T0.toISOString() }),
            agora: T0,
          }),
      ],
    ];

    for (const [nome, ler] of leituras) {
      semAgulhasDe(ler(a.financeiro), BETA, `${nome} no financeiro de Alfa`);
      semAgulhasDe(ler(b.financeiro), ALFA, `${nome} no financeiro de Beta`);
      comAlgumaAgulhaDe(ler(a.financeiro), ALFA, `${nome} no financeiro de Alfa`);
      comAlgumaAgulhaDe(ler(b.financeiro), BETA, `${nome} no financeiro de Beta`);
    }

    c.db.close();
  });

  test('nenhuma leitura do Painel sobre Alfa escapa uma agulha de Beta, nem o contrário', async () => {
    const { c, a, b } = await duasEmpresasCheias();

    const leituras: Array<[string, (m: Massa) => unknown]> = [
      [
        'cobrancaDoContrato',
        (m) => cobrancaDoContrato(c.db, c.ctxFlex, m.contratoId, m.perfil.org),
      ],
      [
        'visaoDaCobrancaDoContrato',
        (m) => visaoDaCobrancaDoContrato(c.db, c.ctxFlex, m.contratoId, m.perfil.org),
      ],
      [
        'condicoesDeCobrancaDoContrato',
        (m) => condicoesDeCobrancaDoContrato(c.db, c.ctxFlex, m.contratoId, m.perfil.org),
      ],
      [
        'historicoDeFaturas',
        (m) => historicoDeFaturas(c.db, c.ctxFlex, m.assinaturaId, m.perfil.org),
      ],
      ['ensaioDeEmissao', (m) => ensaioDeEmissao(c.db, c.ctxFlex, m.assinaturaId, m.perfil.org)],
    ];

    // Toda leitura desta lista é varrida nos dois sentidos **e** cobrada por
    // agulha própria. A cobrança da agulha própria é o que mantém a varredura
    // viva: `ensaioDeEmissao` devolve só competência e total, e enquanto as
    // duas empresas tinham a mesma mensalidade a resposta era idêntica byte a
    // byte — `semAgulhasDe` passaria com o filtro por empresa arrancado
    // (achado da revisão desta tarefa). A mensalidade distinta de cada empresa
    // é a agulha que resolve isso.
    for (const [nome, ler] of leituras) {
      semAgulhasDe(ler(a), BETA, `${nome} sobre Alfa`);
      semAgulhasDe(ler(b), ALFA, `${nome} sobre Beta`);
      comAlgumaAgulhaDe(ler(a), ALFA, `${nome} sobre Alfa`);
      comAlgumaAgulhaDe(ler(b), BETA, `${nome} sobre Beta`);
    }

    c.db.close();
  });
});

// ---------------------------------------------------------------------------
// 2. Id da outra empresa não alcança o alvo
// ---------------------------------------------------------------------------

describe('id de outra empresa passado na chamada', () => {
  test('a fatura de Beta não é paga por Alfa, e fica como estava', async () => {
    const { c, a, b } = await duasEmpresasCheias();
    const antes = retratoFinanceiro(c.db, 'org_b');

    const r = await pagarFaturaDaCentral(
      c.db,
      a.financeiro,
      { faturaId: b.faturaAbertaId },
      naCentral(a.financeiro),
      criarPortaPagamentoDev({ ativa: true, agora: () => T0.toISOString() }),
    );
    assert.equal(r.ok, false);
    if (!r.ok) assert.equal(r.motivo, 'fatura_nao_encontrada');

    betaIntacta(c.db, antes, 'pagamento com a fatura de Beta');

    c.db.close();
  });

  test('o cartão de Beta não é promovido nem removido por Alfa', async () => {
    const { c, a, b } = await duasEmpresasCheias();
    const antes = retratoFinanceiro(c.db, 'org_b');

    const promover = definirCartaoPrincipal(
      c.db,
      a.financeiro,
      b.cartaoAlternativoId,
      naCentral(a.financeiro),
    );
    assert.equal(promover.ok, false);

    const remover = removerCartao(c.db, a.financeiro, b.cartaoPrincipalId, naCentral(a.financeiro));
    assert.equal(remover.ok, false);

    // O efeito: os cartões de Beta seguem como eram, coluna por coluna.
    betaIntacta(c.db, antes, 'promoção e remoção de cartão de Beta');
    assert.equal(cartaoNoBanco(c.db, b.cartaoPrincipalId)?.principal, 1);
    assert.equal(cartaoNoBanco(c.db, b.cartaoAlternativoId)?.principal, 0);

    c.db.close();
  });

  test('a cobrança e a fatura de Beta não mudam de estado por um operador que diz "org_a"', async () => {
    const { c, b } = await duasEmpresasCheias();
    const antes = retratoFinanceiro(c.db, 'org_b');

    const fatura = mudarStatusDaFatura(
      c.db,
      c.ctxFlex,
      {
        faturaId: b.faturaAbertaId,
        para: 'CANCELADA',
        motivo: TEXTO_DA_TENTATIVA,
        organizacao: 'org_a',
      },
      NO_PAINEL,
    );
    assert.equal(fatura.ok, false);
    if (!fatura.ok) assert.equal(fatura.motivo, 'fatura_inexistente');

    const assinatura = mudarStatusDaAssinatura(
      c.db,
      c.ctxFlex,
      {
        assinaturaId: b.assinaturaId,
        para: 'SUSPENSA',
        motivo: TEXTO_DA_TENTATIVA,
        organizacao: 'org_a',
      },
      NO_PAINEL,
    );
    assert.equal(assinatura.ok, false);
    if (!assinatura.ok) assert.equal(assinatura.motivo, 'assinatura_inexistente');

    const emissao = emitirFaturaDoCiclo(
      c.db,
      c.ctxFlex,
      { assinaturaId: b.assinaturaId, organizacao: 'org_a' },
      NO_PAINEL,
    );
    assert.equal(emissao.ok, false);
    if (!emissao.ok) assert.equal(emissao.motivo, 'assinatura_inexistente');

    const criacao = criarAssinaturaDoContrato(
      c.db,
      c.ctxFlex,
      { contratoId: b.contratoId, organizacao: 'org_a' },
      NO_PAINEL,
    );
    assert.equal(criacao.ok, false);
    if (!criacao.ok) assert.equal(criacao.motivo, 'contrato_inexistente');

    // O efeito: nada de Beta se moveu, nada nasceu em Beta e nenhuma linha dela
    // ficou com o carimbo da tentativa.
    betaIntacta(c.db, antes, 'transições pedidas no lugar de Alfa');
    assert.equal(statusDaAssinatura(c.db, b.assinaturaId), 'ATIVA');
    assert.equal(faturaNoBanco(c.db, b.faturaAbertaId)?.status, 'ABERTA');

    c.db.close();
  });

  test('a leitura do Painel com id de Beta e organizacao org_a não devolve nada de Beta', async () => {
    const { c, b } = await duasEmpresasCheias();

    assert.deepEqual(historicoDeFaturas(c.db, c.ctxFlex, b.assinaturaId, 'org_a'), []);

    const cobranca = cobrancaDoContrato(c.db, c.ctxFlex, b.contratoId, 'org_a');
    assert.equal(cobranca.assinatura, null);
    assert.equal(cobranca.impedimento, 'contrato_inexistente');
    semAgulhasDe(cobranca, BETA, 'cobrancaDoContrato com id de Beta e organizacao org_a');

    const condicoes = condicoesDeCobrancaDoContrato(c.db, c.ctxFlex, b.contratoId, 'org_a');
    assert.equal(condicoes.ok, false);
    if (!condicoes.ok) assert.equal(condicoes.motivo, 'contrato_inexistente');

    const ensaio = ensaioDeEmissao(c.db, c.ctxFlex, b.assinaturaId, 'org_a');
    assert.equal(ensaio.ok, false);
    if (!ensaio.ok) assert.equal(ensaio.motivo, 'assinatura_inexistente');

    // A leitura composta da tela do Painel ganha asserção própria: ela **ecoa**
    // o `contratoId` recebido, e por isso a varredura genérica de agulhas
    // acharia o id de Beta na resposta mesmo com a guarda correta. O que
    // importa dela é o que vem do banco: cobrança, condições e faturas.
    const visao = visaoDaCobrancaDoContrato(c.db, c.ctxFlex, b.contratoId, 'org_a');
    assert.equal(visao.assinatura, null);
    assert.equal(visao.condicoes, null);
    assert.deepEqual(visao.faturas, []);

    c.db.close();
  });

  test('a varredura de vencidas de uma empresa não vence a fatura da outra', async () => {
    const { c, a, b } = await duasEmpresasCheias();

    const r = marcarFaturasVencidas(
      c.db,
      c.ctxFlex,
      { hoje: DEPOIS_DE_TUDO, organizacao: 'org_a' },
      NO_PAINEL,
    );

    assert.deepEqual(r.vencidas, [a.faturaAbertaId]);
    assert.equal(faturaNoBanco(c.db, a.faturaAbertaId)?.status, 'VENCIDA');
    // A de Beta vencia no mesmo dia e segue aberta: o lote filtrou por empresa.
    assert.equal(faturaNoBanco(c.db, b.faturaAbertaId)?.status, 'ABERTA');

    c.db.close();
  });
});

// ---------------------------------------------------------------------------
// 3. A recusa não revela a existência
// ---------------------------------------------------------------------------

describe('a recusa não diz se o alvo existe na outra empresa', () => {
  test('id de Beta e id inventado recebem a mesma resposta', async () => {
    const { c, a, b } = await duasEmpresasCheias();
    const porta = criarPortaPagamentoDev({ ativa: true, agora: () => T0.toISOString() });
    const inventado = 'inv_nao_existe_em_lugar_algum';

    const pagamentoDeBeta = await pagarFaturaDaCentral(
      c.db,
      a.financeiro,
      { faturaId: b.faturaAbertaId },
      naCentral(a.financeiro),
      porta,
    );
    const pagamentoInventado = await pagarFaturaDaCentral(
      c.db,
      a.financeiro,
      { faturaId: inventado },
      naCentral(a.financeiro),
      porta,
    );
    assert.deepEqual(pagamentoDeBeta, pagamentoInventado);

    assert.deepEqual(
      definirCartaoPrincipal(c.db, a.financeiro, b.cartaoAlternativoId, naCentral(a.financeiro)),
      definirCartaoPrincipal(c.db, a.financeiro, inventado, naCentral(a.financeiro)),
    );
    assert.deepEqual(
      removerCartao(c.db, a.financeiro, b.cartaoPrincipalId, naCentral(a.financeiro)),
      removerCartao(c.db, a.financeiro, inventado, naCentral(a.financeiro)),
    );

    const transicaoDeBeta = mudarStatusDaFatura(
      c.db,
      c.ctxFlex,
      { faturaId: b.faturaAbertaId, para: 'CANCELADA', motivo: TEXTO_DA_TENTATIVA, organizacao: 'org_a' },
      NO_PAINEL,
    );
    const transicaoInventada = mudarStatusDaFatura(
      c.db,
      c.ctxFlex,
      { faturaId: inventado, para: 'CANCELADA', motivo: TEXTO_DA_TENTATIVA, organizacao: 'org_a' },
      NO_PAINEL,
    );
    assert.deepEqual(transicaoDeBeta, transicaoInventada);

    const emissaoDeBeta = emitirFaturaDoCiclo(
      c.db,
      c.ctxFlex,
      { assinaturaId: b.assinaturaId, organizacao: 'org_a' },
      NO_PAINEL,
    );
    const emissaoInventada = emitirFaturaDoCiclo(
      c.db,
      c.ctxFlex,
      { assinaturaId: inventado, organizacao: 'org_a' },
      NO_PAINEL,
    );
    assert.deepEqual(emissaoDeBeta, emissaoInventada);

    const criacaoDeBeta = criarAssinaturaDoContrato(
      c.db,
      c.ctxFlex,
      { contratoId: b.contratoId, organizacao: 'org_a' },
      NO_PAINEL,
    );
    const criacaoInventada = criarAssinaturaDoContrato(
      c.db,
      c.ctxFlex,
      { contratoId: inventado, organizacao: 'org_a' },
      NO_PAINEL,
    );
    assert.deepEqual(criacaoDeBeta, criacaoInventada);

    c.db.close();
  });
});

// ---------------------------------------------------------------------------
// 4. A sessão não troca de lado
// ---------------------------------------------------------------------------

describe('a sessão não troca de lado', () => {
  test('a sessão da Flex é recusada nas portas financeiras da Central', async () => {
    const { c } = await duasEmpresasCheias();
    const porta = criarPortaPagamentoDev({ ativa: true, agora: () => T0.toISOString() });

    const portas: Array<[string, () => unknown]> = [
      ['minhasFaturas', () => minhasFaturas(c.db, c.ctxFlex)],
      ['minhasCobrancas', () => minhasCobrancas(c.db, c.ctxFlex)],
      ['minhaContratacao', () => minhaContratacao(c.db, c.ctxFlex)],
      ['meusCartoes', () => meusCartoes(c.db, c.ctxFlex, { porta, agora: T0 })],
      [
        'definirCartaoPrincipal',
        () => definirCartaoPrincipal(c.db, c.ctxFlex, 'qualquer', naCentral(c.ctxFlex)),
      ],
      ['removerCartao', () => removerCartao(c.db, c.ctxFlex, 'qualquer', naCentral(c.ctxFlex))],
    ];

    for (const [nome, chamar] of portas) {
      assert.throws(
        chamar,
        (erro: unknown) =>
          erro instanceof EscopoIncorretoError || erro instanceof PermissaoNegadaError,
        `${nome} aceitou a sessão da Flex`,
      );
    }

    await assert.rejects(
      () =>
        pagarFaturaDaCentral(
          c.db,
          c.ctxFlex,
          { faturaId: 'qualquer' },
          naCentral(c.ctxFlex),
          porta,
        ),
      EscopoIncorretoError,
      'pagarFaturaDaCentral aceitou a sessão da Flex',
    );

    await assert.rejects(
      () =>
        registrarCartao(
          c.db,
          c.ctxFlex,
          { tokenDeCheckout: 'chk_flex', apelido: 'Cartão da Flex', principal: true },
          naCentral(c.ctxFlex),
          porta,
        ),
      EscopoIncorretoError,
      'registrarCartao aceitou a sessão da Flex',
    );

    c.db.close();
  });

  test('a sessão do cliente é recusada nas portas do Painel, mesmo com a própria empresa no parâmetro', async () => {
    const { c, a } = await duasEmpresasCheias();

    const portas: Array<[string, () => unknown]> = [
      ['cobrancaDoContrato', () => cobrancaDoContrato(c.db, a.financeiro, a.contratoId, 'org_a')],
      [
        'condicoesDeCobrancaDoContrato',
        () => condicoesDeCobrancaDoContrato(c.db, a.financeiro, a.contratoId, 'org_a'),
      ],
      [
        'visaoDaCobrancaDoContrato',
        () => visaoDaCobrancaDoContrato(c.db, a.financeiro, a.contratoId, 'org_a'),
      ],
      [
        'historicoDeFaturas',
        () => historicoDeFaturas(c.db, a.financeiro, a.assinaturaId, 'org_a'),
      ],
      ['ensaioDeEmissao', () => ensaioDeEmissao(c.db, a.financeiro, a.assinaturaId, 'org_a')],
      [
        'criarAssinaturaDoContrato',
        () =>
          criarAssinaturaDoContrato(
            c.db,
            a.financeiro,
            { contratoId: a.contratoId, organizacao: 'org_a' },
            naCentral(a.financeiro),
          ),
      ],
      [
        'emitirFaturaDoCiclo',
        () =>
          emitirFaturaDoCiclo(
            c.db,
            a.financeiro,
            { assinaturaId: a.assinaturaId, organizacao: 'org_a' },
            naCentral(a.financeiro),
          ),
      ],
      [
        'mudarStatusDaFatura',
        () =>
          mudarStatusDaFatura(
            c.db,
            a.financeiro,
            {
              faturaId: a.faturaAbertaId,
              para: 'CANCELADA',
              motivo: TEXTO_DA_TENTATIVA,
              organizacao: 'org_a',
            },
            naCentral(a.financeiro),
          ),
      ],
      [
        'mudarStatusDaAssinatura',
        () =>
          mudarStatusDaAssinatura(
            c.db,
            a.financeiro,
            {
              assinaturaId: a.assinaturaId,
              para: 'SUSPENSA',
              motivo: TEXTO_DA_TENTATIVA,
              organizacao: 'org_a',
            },
            naCentral(a.financeiro),
          ),
      ],
      [
        'marcarFaturasVencidas',
        () =>
          marcarFaturasVencidas(
            c.db,
            a.financeiro,
            { hoje: DEPOIS_DE_TUDO, organizacao: 'org_a' },
            naCentral(a.financeiro),
          ),
      ],
    ];

    for (const [nome, chamar] of portas) {
      assert.throws(
        chamar,
        (erro: unknown) =>
          erro instanceof EscopoIncorretoError || erro instanceof PermissaoNegadaError,
        `${nome} aceitou a sessão do cliente`,
      );
    }

    // O efeito: a fatura e a cobrança de Alfa seguem como estavam.
    assert.equal(faturaNoBanco(c.db, a.faturaAbertaId)?.status, 'ABERTA');
    assert.equal(statusDaAssinatura(c.db, a.assinaturaId), 'ATIVA');
    assert.equal(contarDaEmpresa(c.db, 'invoices', 'org_a'), 2);

    c.db.close();
  });

  test('perfil de cliente sem permissão financeira não lê e não paga', async () => {
    const { c, a } = await duasEmpresasCheias();
    const porta = criarPortaPagamentoDev({ ativa: true, agora: () => T0.toISOString() });

    // Técnico da empresa: não tem `financeiro.ler`.
    const tecnico = ctxComPapel(c.db, 'CLIENTE_TECNICO', 'org_a');
    for (const [nome, chamar] of [
      ['minhasFaturas', () => minhasFaturas(c.db, tecnico)],
      ['minhasCobrancas', () => minhasCobrancas(c.db, tecnico)],
      ['minhaContratacao', () => minhaContratacao(c.db, tecnico)],
      ['meusCartoes', () => meusCartoes(c.db, tecnico, { porta, agora: T0 })],
    ] as const) {
      assert.throws(chamar, PermissaoNegadaError, `${nome} aceitou perfil sem financeiro.ler`);
    }

    // Consulta: lê o financeiro, mas não tem `pagamento.gerenciar`.
    const consulta = ctxComPapel(c.db, 'CLIENTE_CONSULTA', 'org_a');
    assert.ok(Array.isArray(minhasFaturas(c.db, consulta)));

    const pagamento = await pagarFaturaDaCentral(
      c.db,
      consulta,
      { faturaId: a.faturaAbertaId },
      naCentral(consulta),
      porta,
    );
    assert.equal(pagamento.ok, false);
    if (!pagamento.ok) assert.equal(pagamento.motivo, 'sem_permissao');

    const cartao = await registrarCartao(
      c.db,
      consulta,
      { tokenDeCheckout: 'chk_consulta', apelido: 'Cartão da consulta', principal: true },
      naCentral(consulta),
      porta,
    );
    assert.equal(cartao.ok, false);
    if (!cartao.ok) assert.equal(cartao.motivo, 'sem_permissao');

    // As duas outras escritas de cartão, barradas pela mesma permissão.
    const promover = definirCartaoPrincipal(
      c.db,
      consulta,
      a.cartaoAlternativoId,
      naCentral(consulta),
    );
    assert.equal(promover.ok, false);
    if (!promover.ok) assert.equal(promover.motivo, 'sem_permissao');

    const remover = removerCartao(c.db, consulta, a.cartaoPrincipalId, naCentral(consulta));
    assert.equal(remover.ok, false);
    if (!remover.ok) assert.equal(remover.motivo, 'sem_permissao');

    assert.equal(cartaoNoBanco(c.db, a.cartaoPrincipalId)?.principal, 1);
    assert.equal(faturaNoBanco(c.db, a.faturaAbertaId)?.status, 'ABERTA');
    assert.equal(contarDaEmpresa(c.db, 'payment_method_tokens', 'org_a'), 2);

    c.db.close();
  });
});

// ---------------------------------------------------------------------------
// 5. Controle: a própria empresa alcança
// ---------------------------------------------------------------------------

describe('controle: as mesmas portas alcançam o alvo da própria empresa', () => {
  test('Alfa paga a própria fatura, troca o próprio cartão principal e remove o próprio cartão', async () => {
    const { c, a, b } = await duasEmpresasCheias();
    const betaAntes = retratoFinanceiro(c.db, 'org_b');

    const promover = definirCartaoPrincipal(
      c.db,
      a.financeiro,
      a.cartaoAlternativoId,
      naCentral(a.financeiro),
    );
    assert.equal(promover.ok, true, JSON.stringify(promover));
    assert.equal(cartaoNoBanco(c.db, a.cartaoAlternativoId)?.principal, 1);

    const remover = removerCartao(c.db, a.financeiro, a.cartaoPrincipalId, naCentral(a.financeiro));
    assert.equal(remover.ok, true, JSON.stringify(remover));

    const pagamento = await pagarFaturaDaCentral(
      c.db,
      a.financeiro,
      { faturaId: a.faturaAbertaId },
      naCentral(a.financeiro, new Date(T0.getTime() + 200_000)),
      a.gateway,
    );
    assert.equal(pagamento.ok, true, JSON.stringify(pagamento));
    // A cobrança nasceu: uma tentativa nova na fatura de Alfa. O desfecho fica
    // de fora de propósito — ele é do fornecedor simulado, e prendê-lo aqui
    // faria o controle quebrar quando o simulado mudasse, sem nada de errado.
    assert.equal(
      c.db.query('SELECT id FROM cobranca_tentativas WHERE invoice_id = ?', [a.faturaAbertaId])
        .length,
      2,
    );

    // E nada disso tocou Beta — nem uma coluna.
    betaIntacta(c.db, betaAntes, 'escritas de Alfa no controle');

    c.db.close();
  });

  test('a Flex lê e move a cobrança da empresa que ela pediu', async () => {
    const { c, a, b } = await duasEmpresasCheias();

    assert.equal(historicoDeFaturas(c.db, c.ctxFlex, a.assinaturaId, 'org_a').length, 2);
    assert.ok(cobrancaDoContrato(c.db, c.ctxFlex, a.contratoId, 'org_a').assinatura);

    const r = mudarStatusDaAssinatura(
      c.db,
      c.ctxFlex,
      {
        assinaturaId: a.assinaturaId,
        para: 'SUSPENSA',
        motivo: 'Inadimplência confirmada pela equipe.',
        organizacao: 'org_a',
      },
      NO_PAINEL,
    );
    assert.equal(r.ok, true, JSON.stringify(r));

    assert.equal(statusDaAssinatura(c.db, a.assinaturaId), 'SUSPENSA');
    // A de Beta segue ativa: a escrita foi de uma empresa só.
    assert.equal(statusDaAssinatura(c.db, b.assinaturaId), 'ATIVA');

    c.db.close();
  });
});
