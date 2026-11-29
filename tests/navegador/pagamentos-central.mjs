/**
 * Verificação no navegador dos pagamentos na Central e das faturas no Painel
 * (tarefas 5.3 e 5.4, seção 5.5).
 *
 *     CHROMIUM_BIN=<chromium> node tests/navegador/pagamentos-central.mjs
 *
 * Um comando, três larguras, três contas, e **falha** quando o console tem
 * erro, quando a página rola na horizontal, quando o estado vazio não diz que
 * cadastro não gera cobrança, quando a mensalidade ou a fatura emitida não
 * aparecem, quando o rascunho de fatura atravessa para o cliente, ou quando
 * algum link leva a rota que esta fase não construiu.
 *
 * O último passo entra no Painel, na tela do contrato, e confere o bloco de
 * faturas: o histórico, a competência da próxima emissão antes do botão e a
 * ausência de "paga" entre os destinos do seletor.
 *
 * As três contas são os três desenhos possíveis da tela:
 *
 *  1. **financeiro do cliente, no pior caso** — cobrança trimestral, com item
 *     adicional de descrição longa sem espaço, desconto que abate e implantação
 *     de cobrança única, para medir a quebra de linha e o alinhamento dos
 *     valores em 320 px;
 *  2. **empresa sem cobrança** — o estado vazio honesto;
 *  3. **perfil técnico** — vê o cadastro e não vê valores: a tela diz qual
 *     permissão falta, e o item nem aparece no menu.
 *
 * A massa nasce das **funções do domínio** (proposta, aceite, conversão, envio,
 * aceite do contrato e criação da cobrança), nunca por `INSERT` à mão: a
 * assinatura só existe sobre contrato `ATIVO`, e é o gatilho do banco que cobra
 * isso. Massa fabricada por SQL passaria pela tela e mentiria sobre a regra.
 */
import { carregarEnvLocal } from '../../lib/config/env-local.ts';
carregarEnvLocal();

const { abrirBanco } = await import('../../lib/db/driver.ts');
const { criarSessao } = await import('../../lib/auth/sessao.ts');
const { NOME_COOKIE } = await import('../../lib/auth/cookie.ts');
const { contextoDaSessao } = await import('../../lib/tenant/contexto.ts');
const { criarProposta, definirCondicoes, adicionarItem } = await import(
  '../../lib/propostas/montagem.ts'
);
const { enviarProposta, registrarDecisaoDaProposta } = await import('../../lib/propostas/ciclo.ts');
const { converterPropostaEmContrato } = await import('../../lib/contratos/conversao.ts');
const { enviarContrato, registrarAceitePeloPainel } = await import(
  '../../lib/contratos/formalizacao.ts'
);
const { criarAssinaturaDoContrato, mudarStatusDaAssinatura } = await import(
  '../../lib/financeiro/assinaturas.ts'
);
const { emitirFaturaDoCiclo, mudarStatusDaFatura } = await import(
  '../../lib/financeiro/faturas.ts'
);
const { enviarAlertasDeCobranca } = await import(
  '../../lib/financeiro/alertas.ts'
);
const { nomeCookieCsrf, vinculoDe } = await import('../../lib/seguranca/csrf-comum.ts');
const { gerarTokenCsrf } = await import('../../lib/seguranca/csrf.ts');
const { CAMPO_CARTAO } = await import('../../lib/financeiro/cartoes-tipos.ts');
const { CAMPO_PAGAMENTO } = await import('../../lib/financeiro/pagamento-tipos.ts');
const { abrirNavegador, novaAba } = await import('./cdp.mjs');

/** Nome do campo do token de checkout, lido do próprio vocabulário da tela. */
const CAMPO_CARTAO_TOKEN = CAMPO_CARTAO.tokenDeCheckout;
const CAMPO_PAGAMENTO_FATURA = CAMPO_PAGAMENTO.fatura;

const BASE = process.env.APP_URL ?? process.env.VERIF_BASE ?? 'http://localhost:3001';
const DESTINO = process.argv[2] ?? 'docs/relatorios/capturas/fase-5';
const ROTA = '/central/pagamentos';
const db = abrirBanco('var/flex-dev.sqlite');
const ts = new Date().toISOString();

// ---------------------------------------------------------------------------
// Massa
// ---------------------------------------------------------------------------

/** 90 caracteres sem espaço: o pior caso de quebra numa descrição de item. */
const ITEM_LONGO = `${'modulo-de-leiloes-judiciais-'.repeat(3)}completo`;

const CONTAS = [
  {
    rotulo: 'financeiro',
    org: 'org_verif53_a',
    usuario: 'usr_verif53_a',
    nome: 'Fátima Financeiro',
    cnpj: '53222333000181',
    papel: 'rol_cli_financeiro',
    comCobranca: true,
    verValores: true,
  },
  {
    rotulo: 'vazio',
    org: 'org_verif53_b',
    usuario: 'usr_verif53_b',
    nome: 'Vera Vazia',
    cnpj: '53222333000182',
    papel: 'rol_cli_financeiro',
    comCobranca: false,
    verValores: true,
  },
  {
    rotulo: 'tecnico',
    org: 'org_verif53_c',
    usuario: 'usr_verif53_c',
    nome: 'Tito Técnico',
    cnpj: '53222333000183',
    papel: 'rol_cli_tecnico',
    comCobranca: false,
    verValores: false,
  },
];

/** O que a massa produziu por conta: contrato e assinatura. */
const COBRANCAS = new Map();

const FLEX = {
  usuario: 'usr_verif53_flex',
  nome: 'Caio Comercial (Flex)',
  email: 'verif53flex@flex.test',
};

/**
 * O representante legal da empresa: é o único que pode aceitar contrato
 * (`contrato.aceitar`, de `001_base.sql`), e o aceite é o que leva o contrato a
 * `ATIVO` — sem ele, nenhuma assinatura pode nascer.
 */
const legalDe = (conta) => 'usr_verif53_legal_' + conta.rotulo;

function limpar() {
  for (const c of CONTAS) {
    // A empresa é apagada primeiro, e ela leva tudo: contrato vigente e versão
    // congelada não se apagam um a um (gatilhos de 014), e o cascade da
    // organização é a exceção deliberada. `audit_log` é append-only e fica.
    const legal = legalDe(c);
    db.run('DELETE FROM sessions WHERE user_id = ?', [legal]);
    db.run('DELETE FROM memberships WHERE user_id = ?', [legal]);
    db.run('DELETE FROM sessions WHERE user_id = ?', [c.usuario]);
    db.run('DELETE FROM memberships WHERE user_id = ?', [c.usuario]);
    db.run('DELETE FROM organizations WHERE id = ?', [c.org]);
    db.run('DELETE FROM users WHERE id = ?', [c.usuario]);
    db.run('DELETE FROM users WHERE id = ?', [legal]);
  }
  db.run('DELETE FROM sessions WHERE user_id = ?', [FLEX.usuario]);
  db.run('DELETE FROM memberships WHERE user_id = ?', [FLEX.usuario]);
  db.run('DELETE FROM users WHERE id = ?', [FLEX.usuario]);
}

function contextoDe(userId, organizationId, escopo) {
  const { sessao } = criarSessao(db, { userId, escopo, organizationId }, new Date());
  return { ctx: contextoDaSessao(db, sessao), sessaoId: sessao.id };
}

const exigir = (resultado, oque) => {
  if (!resultado?.ok) throw new Error(`${oque} falhou: ${JSON.stringify(resultado)}`);
  return resultado;
};

async function cobrancaDaConta(ctxFlex, conta, escrita) {
  const organizacao = conta.org;
  const criada = exigir(
    criarProposta(
      db,
      ctxFlex,
      { organizacao, titulo: 'Plataforma de leilões', leadId: `lead_verif53_${conta.rotulo}` },
      escrita,
    ),
    'criar proposta',
  );

  exigir(
    definirCondicoes(
      db,
      ctxFlex,
      {
        organizacao,
        propostaId: criada.propostaId,
        prazoMeses: 24,
        fidelidadeMeses: 12,
        // Trimestral de propósito: é o caso em que a tela precisa dizer o valor
        // do ciclo **e** o equivalente mensal sem confundir os dois.
        periodicidade: 'TRIMESTRAL',
        diaVencimento: 28,
        condicoesPagamento: 'Boleto registrado, com cinco dias úteis de carência.',
        indiceReajuste: 'IPCA',
        reajustePeriodicidadeMeses: 12,
        escopo: 'Plataforma de leilões judiciais e extrajudiciais.',
        validaAte: '2027-12-31',
      },
      escrita,
    ),
    'definir condições',
  );

  for (const item of [
    {
      categoria: 'MENSALIDADE',
      recorrencia: 'MENSAL',
      descricao: 'Mensalidade da plataforma, com dois ambientes',
      valorUnitarioCentavos: 250_000,
    },
    {
      categoria: 'MODULO',
      recorrencia: 'MENSAL',
      descricao: ITEM_LONGO,
      valorUnitarioCentavos: 47_900,
    },
    {
      categoria: 'DESCONTO',
      recorrencia: 'MENSAL',
      descricao: 'Desconto comercial do primeiro ano',
      valorUnitarioCentavos: -30_000,
    },
    {
      categoria: 'IMPLANTACAO',
      recorrencia: 'UNICA',
      descricao: 'Implantação e migração do acervo existente',
      valorUnitarioCentavos: 1_200_000,
    },
  ]) {
    exigir(
      adicionarItem(db, ctxFlex, { organizacao, propostaId: criada.propostaId, ...item }, escrita),
      'adicionar item',
    );
  }

  exigir(
    await enviarProposta(db, ctxFlex, { organizacao, propostaId: criada.propostaId }, escrita),
    'enviar proposta',
  );
  exigir(
    registrarDecisaoDaProposta(
      db,
      ctxFlex,
      { organizacao, propostaId: criada.propostaId, decisao: 'ACEITA' },
      escrita,
    ),
    'aceitar proposta',
  );
  const conversao = exigir(
    converterPropostaEmContrato(
      db,
      ctxFlex,
      { organizacao, propostaId: criada.propostaId },
      escrita,
    ),
    'converter em contrato',
  );
  exigir(
    await enviarContrato(db, ctxFlex, { organizacao, contratoId: conversao.contratoId }, escrita),
    'apresentar contrato',
  );
  exigir(
    registrarAceitePeloPainel(
      db,
      ctxFlex,
      {
        organizacao,
        contratoId: conversao.contratoId,
        aceitanteUserId: legalDe(conta),
      },
      escrita,
    ),
    'registrar aceite',
  );

  const assinatura = exigir(
    criarAssinaturaDoContrato(
      db,
      ctxFlex,
      { contratoId: conversao.contratoId, organizacao },
      escrita,
    ),
    'gerar cobrança',
  );
  // Ativa, para a tela mostrar o desenho de quem já é cobrado. O estado
  // pendente é coberto pelos testes do serviço.
  exigir(
    mudarStatusDaAssinatura(
      db,
      ctxFlex,
      { assinaturaId: assinatura.assinaturaId, para: 'ATIVA', organizacao },
      escrita,
    ),
    'ativar cobrança',
  );
  // Duas faturas, pelo caminho real: a primeira vai a VENCIDA (o desenho do
  // atraso, que é o estado mais severo desta tela) e a segunda fica ABERTA. É o
  // histórico mínimo que mostra dois tons e duas competências.
  const primeira = exigir(
    emitirFaturaDoCiclo(
      db,
      ctxFlex,
      { assinaturaId: assinatura.assinaturaId, organizacao },
      escrita,
    ),
    'emitir primeira fatura',
  );
  exigir(
    mudarStatusDaFatura(
      db,
      ctxFlex,
      { faturaId: primeira.faturaId, para: 'VENCIDA', organizacao },
      escrita,
    ),
    'vencer a primeira fatura',
  );
  exigir(
    emitirFaturaDoCiclo(
      db,
      ctxFlex,
      { assinaturaId: assinatura.assinaturaId, organizacao },
      escrita,
    ),
    'emitir segunda fatura',
  );

  // Um rascunho fabricado à mão, para a verificação provar que ele **não**
  // atravessa para o cliente. A tela do Painel o mostra; a da Central, não.
  db.run(
    `INSERT INTO invoices (id, organization_id, subscription_id, numero, competencia, status,
                           status_em, vencimento_em, valor_total_centavos, criado_em, atualizado_em)
     VALUES (?, ?, ?, ?, '2099-12', 'RASCUNHO', ?, '2099-12-28', 123456, ?, ?)`,
    [
      `inv_verif54_${conta.rotulo}`,
      organizacao,
      assinatura.assinaturaId,
      'FAT-209912-RASCUNHO',
      ts,
      ts,
      ts,
    ],
  );

  return { assinaturaId: assinatura.assinaturaId, contratoId: conversao.contratoId };
}

async function criarMassa() {
  limpar();

  db.run(
    `INSERT INTO users (id, escopo, nome, email, senha_hash, email_confirmado_em,
                        criado_em, atualizado_em)
     VALUES (?, 'FLEX', ?, ?, 'nao-usada', ?, ?, ?)`,
    [FLEX.usuario, FLEX.nome, FLEX.email, ts, ts, ts],
  );
  // ADMIN_MASTER: a massa precisa de contrato, preço, proposta e financeiro ao
  // mesmo tempo, e é o papel que tem os quatro.
  const papelFlex = db.one("SELECT id FROM roles WHERE chave = 'ADMIN_MASTER'");
  if (!papelFlex) throw new Error('papel ADMIN_MASTER não está no banco');
  db.run(
    `INSERT INTO memberships (id, user_id, organization_id, role_id, principal,
                              criado_em, atualizado_em)
     VALUES (?, ?, NULL, ?, 1, ?, ?)`,
    [`mem_${FLEX.usuario}`, FLEX.usuario, papelFlex.id, ts, ts],
  );

  for (const c of CONTAS) {
    db.run(
      `INSERT INTO organizations (id, razao_social, nome_fantasia, cnpj, status, status_em,
                                  criado_em, atualizado_em)
       VALUES (?, ?, ?, ?, 'PROSPECT', ?, ?, ?)`,
      [
        c.org,
        `Verificação 5.3 ${c.rotulo} Leilões Ltda`,
        `Verificação 5.3 ${c.rotulo}`,
        c.cnpj,
        ts,
        ts,
        ts,
      ],
    );
    db.run(
      `INSERT INTO users (id, escopo, nome, email, senha_hash, email_confirmado_em,
                          criado_em, atualizado_em)
       VALUES (?, 'CLIENTE', ?, ?, 'nao-usada', ?, ?, ?)`,
      [c.usuario, c.nome, `verif53${c.rotulo}@cliente.test`, ts, ts, ts],
    );
    db.run(
      `INSERT INTO memberships (id, user_id, organization_id, role_id, principal,
                                criado_em, atualizado_em)
       VALUES (?, ?, ?, ?, 1, ?, ?)`,
      [`mem_${c.usuario}`, c.usuario, c.org, c.papel, ts, ts],
    );

    if (!c.comCobranca) continue;

    // O representante legal, que é quem aceita o contrato. Ele existe só nas
    // contas com cobrança: sem aceite não há contrato ativo, e sem contrato
    // ativo não há assinatura — que é justamente o que a conta "vazio" prova.
    db.run(
      `INSERT INTO users (id, escopo, nome, email, senha_hash, email_confirmado_em,
                          criado_em, atualizado_em)
       VALUES (?, 'CLIENTE', ?, ?, 'nao-usada', ?, ?, ?)`,
      [
        legalDe(c),
        `Lia Legal (${c.rotulo})`,
        `verif53legal${c.rotulo}@cliente.test`,
        ts,
        ts,
        ts,
      ],
    );
    db.run(
      `INSERT INTO memberships (id, user_id, organization_id, role_id, principal,
                                criado_em, atualizado_em)
       VALUES (?, ?, ?, 'rol_cli_legal', 0, ?, ?)`,
      [`mem_${legalDe(c)}`, legalDe(c), c.org, ts, ts],
    );

    db.run(
      `INSERT INTO leads (id, organization_id, status, status_em, razao_social, cnpj,
                          criado_em, atualizado_em, enviado_em, protocolo)
       VALUES (?, ?, 'NEGOCIACAO', ?, ?, ?, ?, ?, ?, ?)`,
      [
        `lead_verif53_${c.rotulo}`,
        c.org,
        ts,
        `Verificação 5.3 ${c.rotulo} Leilões Ltda`,
        c.cnpj,
        ts,
        ts,
        ts,
        `FX-2026-0530${c.rotulo === 'financeiro' ? '1' : '2'}`,
      ],
    );
  }

  const { ctx: ctxFlex, sessaoId } = contextoDe(FLEX.usuario, null, 'FLEX');
  const escrita = {
    ator: { tipo: 'USUARIO', userId: FLEX.usuario, nome: FLEX.nome, email: FLEX.email },
    origem: { area: 'PAINEL', ip: '203.0.113.9', userAgent: 'verificacao-5.3', sessaoId },
  };

  for (const c of CONTAS.filter((conta) => conta.comCobranca)) {
    COBRANCAS.set(c.rotulo, await cobrancaDaConta(ctxFlex, c, escrita));
  }
}

try {
  await criarMassa();
} catch (erro) {
  limpar();
  throw erro;
}

// ---------------------------------------------------------------------------
// Navegador
// ---------------------------------------------------------------------------

function cookieDe(conta) {
  const { token } = criarSessao(
    db,
    { userId: conta.usuario, escopo: 'CLIENTE', organizationId: conta.org },
    new Date(),
  );
  return token;
}

/**
 * Sessão **mais** o cofre de CSRF, para o passo que grava (tarefa 5.5).
 *
 * Em produção o cookie de CSRF é emitido no login; sessão criada direto no
 * banco nasce sem ele, e o porteiro de mutação recusa com `cookie_ausente` —
 * que foi exatamente o que aconteceu na primeira tentativa deste passo.
 */
function cookiesDeEscrita(conta) {
  const { sessao, token } = criarSessao(
    db,
    { userId: conta.usuario, escopo: 'CLIENTE', organizationId: conta.org },
    new Date(),
  );
  return {
    sessao: token,
    csrf: {
      nome: nomeCookieCsrf('CENTRAL', sessao.id),
      valor: gerarTokenCsrf(vinculoDe('CENTRAL', sessao.id)),
    },
  };
}

const nav = await abrirNavegador(9530);
const aba = await novaAba(nav);

const problemas = [];

const LARGURAS = [
  ['1440', 1440, 900, false],
  ['390', 390, 844, true],
  ['320', 320, 700, true],
];

const MEDIR = `(() => {
  const visivel = (el) => {
    const r = el.getBoundingClientRect();
    const s = getComputedStyle(el);
    return r.width > 0 && r.height > 0 && s.visibility !== 'hidden' && s.display !== 'none';
  };
  const principal = document.querySelector('main#conteudo');
  const texto = (el) => (el ? el.textContent.replace(/\\s+/g, ' ').trim() : '');
  return JSON.stringify({
    h1: texto(principal.querySelector('h1')),
    tituloDaAba: document.title,
    secoes: [...principal.querySelectorAll('h2')].map(texto),
    itensDeMenu: [...document.querySelectorAll('nav a')].map(texto),
    links: [...principal.querySelectorAll('a')].map((a) => {
      const u = new URL(a.getAttribute('href'), location.origin);
      return { href: u.pathname, protocolo: u.protocol, rotulo: texto(a) };
    }),
    corpoTexto: texto(principal),
  });
})()`;

/** A mesma medição, no `main` da moldura do Painel, que não tem id próprio. */
const MEDIR_PAINEL = MEDIR.replace("querySelector('main#conteudo')", "querySelector('main')");

/**
 * Varredura do formulário por campo de cartão (tarefa 5.5).
 *
 * É a verificação de tela da regra que não se negocia: a Central **não pede**
 * número de cartão nem código de segurança. Em vez de confiar na leitura do
 * código, esta medição olha o DOM que foi servido ao navegador e acusa qualquer
 * campo cujo nome, id, rótulo, `autocomplete` ou tipo cheire a PAN ou CVV.
 */
const MEDIR_CARTAO = `(() => {
  const texto = (el) => (el ? el.textContent.replace(/\\s+/g, ' ').trim() : '');
  const principal = document.querySelector('main#conteudo');
  const secao = [...principal.querySelectorAll('section')].find(
    (s) => /^Meio de pagamento$/i.test(texto(s.querySelector('h2'))),
  );
  const proibido = /(cc-number|cc-csc|cc-exp|cardnumber|card_?number|numero_?cartao|numero_?do_?cartao|cvv|cvc|csc|codigo_?seguranca|security_?code)/i;
  const campos = [...principal.querySelectorAll('input, select, textarea')].map((el) => {
    const rotulo = el.labels && el.labels[0] ? texto(el.labels[0]) : '';
    return {
      nome: el.getAttribute('name') || '',
      id: el.id || '',
      tipo: el.getAttribute('type') || '',
      autocomplete: el.getAttribute('autocomplete') || '',
      rotulo,
      suspeito: proibido.test(
        [el.getAttribute('name'), el.id, el.getAttribute('autocomplete'), rotulo]
          .filter(Boolean)
          .join(' '),
      ),
    };
  });
  return JSON.stringify({
    temSecao: Boolean(secao),
    textoDaSecao: texto(secao),
    campos,
    suspeitos: campos.filter((c) => c.suspeito),
    temCampoDeToken: campos.some((c) => c.nome === '${CAMPO_CARTAO_TOKEN}'),
    botoes: secao
      ? [...secao.querySelectorAll('button')].map((b) => texto(b))
      : [],
    // Só os cartões da **lista**: a confirmação de sucesso também nomeia o
    // cartão por "···· 1234", e contar o texto inteiro dava um cartão a mais.
    mascaras: secao
      ? [...secao.querySelectorAll('li')]
          .map((li) => (texto(li).match(/···· \\d{4}/) || [''])[0])
          .filter(Boolean)
      : [],
  });
})()`;

/** Rotas que existem nesta fase. Link para fora delas é promessa quebrada. */
const ROTAS_PERMITIDAS = [
  '/central',
  '/central/cadastro',
  '/central/minha-empresa',
  '/central/contatos',
  '/central/documentos',
  '/central/usuarios',
  '/central/contratos',
  '/central/acesso',
  '/central/seguranca',
  ROTA,
];

try {
  for (const conta of CONTAS) {
    await aba.cookie(NOME_COOKIE.CLIENTE, cookieDe(conta), '/central');

    for (const [rotulo, largura, altura, celular] of LARGURAS) {
      const nome = `5-4-pagamentos-${conta.rotulo}-${rotulo}`;
      await aba.tamanho(largura, altura, celular);
      await aba.ir(`${BASE}${ROTA}`, 1500);

      const rolagem = await aba.avaliar('document.documentElement.scrollWidth');
      const janela = await aba.avaliar('window.innerWidth');
      const tela = JSON.parse(await aba.avaliar(MEDIR));
      const arquivo = await aba.capturar(`${DESTINO}/${nome}.png`, true);
      console.log(
        `${nome} | h1="${tela.h1}" | secoes=${tela.secoes.length} | ` +
          `largura=${rolagem}/${janela} | ${arquivo}`,
      );

      if (rolagem > janela + 1) {
        problemas.push(`${nome}: a página rola na horizontal (${rolagem} > ${janela})`);
      }
      if (!tela.tituloDaAba.includes('Pagamentos')) {
        problemas.push(`${nome}: o título da aba não é o da tela ("${tela.tituloDaAba}")`);
      }

      if (!conta.verValores) {
        // O técnico não vê valores, e a tela diz qual permissão falta — sem
        // número nenhum, e sem o item no menu.
        if (!/não inclui acesso ao financeiro/i.test(tela.corpoTexto)) {
          problemas.push(`${nome}: a tela não diz qual permissão falta`);
        }
        if (/R\$/.test(tela.corpoTexto)) {
          problemas.push(`${nome}: valor na tela de quem não vê o financeiro`);
        }
        if (tela.itensDeMenu.some((item) => /^Pagamentos$/i.test(item))) {
          problemas.push(`${nome}: o menu oferece Pagamentos a quem não abre a página`);
        }
        continue;
      }

      if (tela.h1 !== 'Pagamentos e faturas') {
        problemas.push(`${nome}: a manchete é "${tela.h1}"`);
      }
      if (!tela.itensDeMenu.some((item) => /^Pagamentos$/i.test(item))) {
        problemas.push(`${nome}: o menu não tem o item Pagamentos para quem vê valores`);
      }

      if (conta.comCobranca) {
        // Mensalidade: R$ 2.500,00 + R$ 479,00 − R$ 300,00 = R$ 2.679,00.
        if (!tela.corpoTexto.includes('R$ 2.679,00')) {
          problemas.push(`${nome}: a mensalidade derivada não aparece na tela`);
        }
        // Trimestral: três meses por ciclo.
        if (!tela.corpoTexto.includes('R$ 8.037,00')) {
          problemas.push(`${nome}: o valor do ciclo trimestral não aparece`);
        }
        if (!/Dia 28/.test(tela.corpoTexto)) {
          problemas.push(`${nome}: o dia de vencimento não aparece`);
        }
        // A composição não pode convidar à soma dupla: os itens listados são os
        // que **formam** a mensalidade, e a tela diz isso com o número ao lado.
        // A primeira versão dizia "somados à mensalidade acima" e a leitura
        // literal dava R$ 2.858,00 onde a cobrança é de R$ 2.679,00.
        if (!/O que compõe a mensalidade/i.test(tela.corpoTexto)) {
          problemas.push(`${nome}: a composição da mensalidade não aparece`);
        }
        if (!tela.corpoTexto.includes('A soma destes itens é a mensalidade de R$ 2.679,00')) {
          problemas.push(`${nome}: a tela não diz que os itens somam a mensalidade`);
        }
        if (/Somados à mensalidade acima/i.test(tela.corpoTexto)) {
          problemas.push(`${nome}: a tela manda somar os itens de novo sobre o total`);
        }
        if (!tela.corpoTexto.includes('R$ 2.500,00')) {
          problemas.push(`${nome}: a mensalidade base não aparece na composição`);
        }
        if (!/abate da mensalidade/i.test(tela.corpoTexto)) {
          problemas.push(`${nome}: o desconto não é explicado como abatimento`);
        }
        if (!/Cobranças únicas/i.test(tela.corpoTexto)) {
          problemas.push(`${nome}: a implantação de cobrança única não aparece`);
        }
        // As faturas emitidas, com estado, competência, número e linhas.
        if (!tela.secoes.some((secao) => /^Faturas$/i.test(secao))) {
          problemas.push(`${nome}: a seção de faturas não aparece`);
        }
        if (!/Vencida/.test(tela.corpoTexto) || !/Aberta/.test(tela.corpoTexto)) {
          problemas.push(`${nome}: os estados das faturas emitidas não aparecem`);
        }
        if (!/FAT-\d{6}-/.test(tela.corpoTexto)) {
          problemas.push(`${nome}: o número da fatura não aparece`);
        }
        // Ciclo trimestral cobra três meses: R$ 2.679,00 × 3 = R$ 8.037,00,
        // mais a implantação de R$ 12.000,00 só na primeira — R$ 20.037,00.
        if (!tela.corpoTexto.includes('R$ 20.037,00')) {
          problemas.push(`${nome}: o total da primeira fatura não aparece`);
        }
        if (!tela.corpoTexto.includes('R$ 8.037,00')) {
          problemas.push(`${nome}: o total da segunda fatura não aparece`);
        }
        if (!/\(3 meses\)/.test(tela.corpoTexto)) {
          problemas.push(`${nome}: a linha da fatura não diz quantos meses o ciclo cobra`);
        }
        // Rascunho é fatura não apresentada: ele não atravessa para o cliente.
        if (/RASCUNHO|12\/2099/.test(tela.corpoTexto)) {
          problemas.push(`${nome}: rascunho de fatura visível para o cliente`);
        }
      } else {
        if (!/cadastro na plataforma não gera cobrança/i.test(tela.corpoTexto)) {
          problemas.push(`${nome}: o estado vazio não diz que cadastro não gera cobrança`);
        }
        if (/R\$/.test(tela.corpoTexto)) {
          problemas.push(`${nome}: valor na tela de empresa sem cobrança`);
        }
        if (!/Nenhuma fatura emitida/i.test(tela.corpoTexto)) {
          problemas.push(`${nome}: o bloco de faturas não diz que não há fatura`);
        }
      }

      // ---------------------------------------------------------------------
      // Meio de pagamento (tarefa 5.5)
      // ---------------------------------------------------------------------
      if (conta.verValores) {
        const cartao = JSON.parse(await aba.avaliar(MEDIR_CARTAO));

        if (!cartao.temSecao) {
          problemas.push(`${nome}: a seção "Meio de pagamento" não aparece`);
        }
        // A regra que não se negocia, conferida no DOM servido: nenhum campo
        // pede número de cartão, validade digitada ou código de segurança.
        if (cartao.suspeitos.length > 0) {
          problemas.push(
            `${nome}: a tela tem campo de dado de cartão (${JSON.stringify(cartao.suspeitos)})`,
          );
        }

        const gatewayLigadoNaTela = cartao.temCampoDeToken;
        if (gatewayLigadoNaTela) {
          if (!/não passa pela Flex Auction/i.test(cartao.textoDaSecao)) {
            problemas.push(`${nome}: o formulário não diz que o cartão não passa pela Flex`);
          }
          if (!cartao.botoes.some((b) => /^Cadastrar cartão$/i.test(b))) {
            problemas.push(`${nome}: o formulário de cartão não tem o botão de cadastrar`);
          }
        } else {
          if (!/contratação do gateway de pagamento/i.test(cartao.textoDaSecao)) {
            problemas.push(`${nome}: sem gateway, a seção não explica por que não dá para cadastrar`);
          }
          if (cartao.botoes.some((b) => /cadastrar/i.test(b))) {
            problemas.push(`${nome}: botão de cadastrar cartão sem gateway contratado`);
          }
        }
      }

      for (const link of tela.links) {
        if (link.protocolo.startsWith('http') && !ROTAS_PERMITIDAS.includes(link.href)) {
          problemas.push(`${nome}: link para rota inexistente "${link.href}" (${link.rotulo})`);
        }
      }
    }
  }

  // -------------------------------------------------------------------------
  // Cadastrar o cartão de verdade, pelo formulário (tarefa 5.5)
  // -------------------------------------------------------------------------
  //
  // Só roda com o gateway de desenvolvimento ligado (`PAGAMENTO_ATIVA=1` no
  // ambiente do servidor): sem ele a tela não tem formulário, e é isso que o
  // laço acima já confere. Com ele, o fluxo inteiro é percorrido como a pessoa
  // faria, em 1440 e em 390 px.
  {
    const conta = CONTAS.find((c) => c.rotulo === 'financeiro');
    const cookies = cookiesDeEscrita(conta);
    await aba.cookie(NOME_COOKIE.CLIENTE, cookies.sessao, '/central');
    await aba.cookie(cookies.csrf.nome, cookies.csrf.valor, '/');
    await aba.tamanho(1440, 900, false);
    await aba.ir(`${BASE}${ROTA}`, 1500);

    const antes = JSON.parse(await aba.avaliar(MEDIR_CARTAO));
    if (!antes.temCampoDeToken) {
      console.log(
        '5-5-cartao: gateway desligado no servidor — o cadastro pelo formulário não foi ' +
          'percorrido. Para percorrê-lo, suba o dev com PAGAMENTO_ATIVA=1.',
      );
    } else {
      for (const [rotulo, largura, altura, celular, checkout, apelido] of [
        ['1440', 1440, 900, false, 'chk-verif-55-principal', 'Cartão corporativo'],
        ['390', 390, 844, true, 'chk-verif-55-alternativo', 'Cartão da diretoria'],
      ]) {
        await aba.tamanho(largura, altura, celular);
        await aba.ir(`${BASE}${ROTA}`, 1500);

        const enviou = await aba.avaliar(`(() => {
          const campo = document.querySelector('[name="${CAMPO_CARTAO_TOKEN}"]');
          const apelidoEl = document.querySelector('[name="${CAMPO_CARTAO.apelido}"]');
          if (!campo) return 'sem campo de token';
          campo.value = ${JSON.stringify(checkout)};
          campo.dispatchEvent(new Event('input', { bubbles: true }));
          if (apelidoEl) {
            apelidoEl.value = ${JSON.stringify(apelido)};
            apelidoEl.dispatchEvent(new Event('input', { bubbles: true }));
          }
          const botao = [...document.querySelectorAll('button')].find(
            (b) => /Cadastrar cartão/i.test(b.textContent),
          );
          if (!botao) return 'sem botão';
          botao.click();
          return 'enviado';
        })()`);
        if (enviou !== 'enviado') {
          problemas.push(`5-5-cartao-${rotulo}: não deu para enviar o formulário (${enviou})`);
          continue;
        }

        // A action é assíncrona e redesenha **no lugar**: esperar por tempo
        // fixo ou recarregar a página mata a requisição em voo (foi o que a
        // primeira versão deste passo fez, e ela "passava" sem cadastrar nada).
        let depois = null;
        for (let i = 0; i < 20; i += 1) {
          await new Promise((r) => setTimeout(r, 500));
          depois = JSON.parse(await aba.avaliar(MEDIR_CARTAO));
          if (depois.mascaras.length > 0 || /cadastrado\.|[Nn]ão (aceita|respondeu)/.test(depois.textoDaSecao)) {
            break;
          }
        }
        // A confirmação ("cartão ···· 4242 cadastrado") chega antes de a lista
        // revalidada voltar do servidor: a tela já afirma o cadastro enquanto o
        // `revalidatePath` está em voo. Sem esta segunda leitura, o passo
        // acusava "o cartão não aparece mascarado" num cadastro que deu certo —
        // e a página ficou mais pesada com o bloco de pagamento da 5.7, o que
        // tornou a corrida frequente.
        if (depois.mascaras.length === 0 && /cadastrado\./.test(depois.textoDaSecao)) {
          for (let i = 0; i < 10 && depois.mascaras.length === 0; i += 1) {
            await new Promise((r) => setTimeout(r, 500));
            depois = JSON.parse(await aba.avaliar(MEDIR_CARTAO));
          }
        }
        const rolagem = await aba.avaliar('document.documentElement.scrollWidth');
        const janela = await aba.avaliar('window.innerWidth');
        const arquivo = await aba.capturar(`${DESTINO}/5-5-cartao-${rotulo}.png`, true);
        console.log(
          `5-5-cartao-${rotulo} | cartoes=${depois.mascaras.length} | ` +
            `largura=${rolagem}/${janela} | ${arquivo}`,
        );

        if (rolagem > janela + 1) {
          problemas.push(`5-5-cartao-${rotulo}: a página rola na horizontal`);
        }
        if (depois.mascaras.length === 0) {
          problemas.push(`5-5-cartao-${rotulo}: o cartão cadastrado não aparece mascarado`);
        }
        if (!depois.textoDaSecao.includes(apelido)) {
          problemas.push(`5-5-cartao-${rotulo}: o apelido do cartão não aparece`);
        }
        if (!/Cobra primeiro/.test(depois.textoDaSecao)) {
          problemas.push(`5-5-cartao-${rotulo}: a tela não diz qual cartão cobra`);
        }
        if (depois.suspeitos.length > 0) {
          problemas.push(`5-5-cartao-${rotulo}: campo de dado de cartão depois do cadastro`);
        }
      }

      // Dois cartões cadastrados: um principal, um alternativo, e sem vaga.
      const fim = JSON.parse(await aba.avaliar(MEDIR_CARTAO));
      if (fim.mascaras.length !== 2) {
        problemas.push(`5-5-cartao: esperava 2 cartões, a tela mostra ${fim.mascaras.length}`);
      }
      if (!/Alternativo/.test(fim.textoDaSecao)) {
        problemas.push('5-5-cartao: o segundo cartão não aparece como alternativo');
      }
      if (fim.temCampoDeToken) {
        problemas.push('5-5-cartao: o formulário continua aberto com as duas vagas ocupadas');
      }
      if (!/Remova um acima/i.test(fim.textoDaSecao)) {
        problemas.push('5-5-cartao: com as vagas cheias, a tela não diz o que fazer');
      }
      // E o banco não guardou nada além do token e dos quatro dígitos.
      const linhas = db.query(
        'SELECT * FROM payment_method_tokens WHERE organization_id = ?',
        [conta.org],
      );
      if (linhas.length !== 2) {
        problemas.push(`5-5-cartao: o banco tem ${linhas.length} cartões, esperava 2`);
      }
      for (const linha of linhas) {
        for (const [campo, valor] of Object.entries(linha)) {
          if (typeof valor === 'string' && /\d(?:[ .-]?\d){12,}/.test(valor)) {
            problemas.push(`5-5-cartao: a coluna "${campo}" guardou algo com forma de cartão`);
          }
        }
      }
    }
  }


  // -------------------------------------------------------------------------
  // Pagar uma fatura pela Central (tarefa 5.7)
  // -------------------------------------------------------------------------
  //
  // Depende do gateway de desenvolvimento ligado (`PAGAMENTO_ATIVA=1`) e de um
  // cartão cadastrado — o bloco acima deixa dois. Sem gateway, o que a tela
  // deve mostrar é a frase honesta, e é isso que se confere.
  {
    const conta = CONTAS.find((c) => c.rotulo === 'financeiro');
    const cookies = cookiesDeEscrita(conta);
    await aba.cookie(NOME_COOKIE.CLIENTE, cookies.sessao, '/central');
    await aba.cookie(cookies.csrf.nome, cookies.csrf.valor, '/');

    const LER_PAGAMENTO = `(() => {
      const secao = [...document.querySelectorAll('section')].find((s) =>
        /^Faturas$/i.test(s.querySelector('h2')?.textContent?.trim() ?? ''),
      );
      if (!secao) return JSON.stringify({ temSecao: false });
      const linhas = [...secao.querySelectorAll('li')];
      return JSON.stringify({
        temSecao: true,
        texto: secao.innerText,
        botoesPagar: [...secao.querySelectorAll('button')]
          .map((b) => b.textContent.trim())
          .filter((t) => /pagar/i.test(t)),
        recolhiveis: secao.querySelectorAll('details').length,
        linhas: linhas.length,
      });
    })()`;

    // A cobrança é disparada **uma vez** (a primeira largura): tentativa de
    // cobrança é append-only no banco (`trg_cobranca_tentativas_*`), e desfazer
    // para repetir o clique em cada largura seria apagar histórico de dinheiro.
    // As larguras seguintes conferem o desenho do estado que ela deixou.
    let jaPagou = false;
    let faturaCobrada = null;

    for (const [rotulo, largura, altura, celular] of LARGURAS) {
      const nome = `5-7-pagar-${rotulo}`;
      await aba.tamanho(largura, altura, celular);
      await aba.ir(`${BASE}${ROTA}`, 1500);

      const antes = JSON.parse(await aba.avaliar(LER_PAGAMENTO));
      if (!antes.temSecao) {
        problemas.push(`${nome}: a seção de faturas não aparece`);
        continue;
      }

      if (antes.botoesPagar.length === 0 && !jaPagou) {
        // Sem botão só é aceitável se a tela explicar por quê.
        if (
          !/ainda não está disponível|Cadastre um cartão|não administra o pagamento/i.test(
            antes.texto,
          )
        ) {
          problemas.push(`${nome}: sem botão de pagar e sem frase que explique por que`);
        }
        const arquivo = await aba.capturar(`${DESTINO}/${nome}.png`, true);
        console.log(`${nome} | sem pagamento disponível | ${arquivo}`);
        continue;
      }

      if (!jaPagou) {
        // O clique guarda **qual** fatura foi cobrada: é nela que a proteção
        // contra segunda cobrança é conferida adiante. Clicar em "a próxima que
        // tiver botão" cobraria a outra fatura da conta e não provaria nada.
        const clicou = await aba.avaliar(`(() => {
          const formulario = [...document.querySelectorAll('form')].find((f) =>
            [...f.querySelectorAll('button')].some((b) => b.textContent.trim() === 'Pagar agora'),
          );
          if (!formulario) return 'sem botão de pagar';
          const campo = formulario.querySelector('input[name="${CAMPO_PAGAMENTO_FATURA}"]');
          if (!campo) return 'formulário de pagar sem a fatura';
          [...formulario.querySelectorAll('button')]
            .find((b) => b.textContent.trim() === 'Pagar agora')
            .click();
          return campo.value;
        })()`);
        if (/^(sem botão|formulário)/.test(clicou)) {
          problemas.push(`${nome}: ${clicou}`);
          continue;
        }
        faturaCobrada = clicou;
        await new Promise((r) => setTimeout(r, 2500));
        jaPagou = true;
      }

      const depois = JSON.parse(await aba.avaliar(LER_PAGAMENTO));
      const rolagem = await aba.avaliar('document.documentElement.scrollWidth');
      const janela = await aba.avaliar('window.innerWidth');
      const arquivo = await aba.capturar(`${DESTINO}/${nome}.png`, true);
      console.log(
        `${nome} | recolhiveis=${depois.recolhiveis} | largura=${rolagem}/${janela} | ${arquivo}`,
      );

      if (rolagem > janela + 1) {
        problemas.push(`${nome}: a página rola na horizontal (${rolagem} > ${janela})`);
      }
      // O adaptador `dev` aceita a cobrança e **não** a confirma: o desfecho
      // honesto é "em processamento", nunca "pago".
      if (!/processamento/i.test(depois.texto)) {
        problemas.push(`${nome}: a tela não diz que a cobrança ficou em processamento`);
      }
      if (/Pagamento de .* confirmado/i.test(depois.texto)) {
        problemas.push(`${nome}: a tela afirma pagamento confirmado que o gateway não confirmou`);
      }
      if (depois.recolhiveis < 1) {
        problemas.push(`${nome}: o histórico de cobranças da fatura não aparece`);
      }
      if (!/tentativa/i.test(depois.texto)) {
        problemas.push(`${nome}: a tentativa de cobrança não aparece no histórico`);
      }

      // E o banco: tentativa registrada, nenhum pagamento — dinheiro que não
      // entrou não entra na conta.
      const tentativas = db.query(
        'SELECT resultado FROM cobranca_tentativas WHERE organization_id = ?',
        [conta.org],
      );
      // Escopo na **fatura** cobrada, não na empresa: pagamento antigo de
      // outra fatura da mesma org reprovaria o passo por motivo alheio.
      const pagos = faturaCobrada
        ? db.query('SELECT id FROM payments WHERE organization_id = ? AND invoice_id = ?', [
            conta.org,
            faturaCobrada,
          ])
        : [];
      if (tentativas.length === 0) {
        problemas.push(`${nome}: a tentativa não foi registrada no banco`);
      }
      if (tentativas.some((t) => t.resultado === 'SUCESSO')) {
        problemas.push(`${nome}: tentativa marcada como sucesso sem confirmação do gateway`);
      }
      if (pagos.length > 0) {
        problemas.push(`${nome}: pagamento registrado sem o gateway ter confirmado`);
      }

      // A fatura cobrada não oferece **segunda** cobrança: ela está em
      // processamento, e a tela não pode convidar a pagar de novo o que já foi
      // enviado ao banco do cartão. A proteção do serviço é testada em
      // `tests/financeiro/pagamento-fatura.test.ts`; aqui o que se prova é que
      // a tela não oferece o ato que o serviço recusaria.
      if (faturaCobrada) {
        const estadoDaLinha = await aba.avaliar(`(() => {
          const campo = document.querySelector(
            'input[name="${CAMPO_PAGAMENTO_FATURA}"][value="${faturaCobrada}"]',
          );
          return campo ? 'ainda oferece pagar' : 'sem botão para a fatura cobrada';
        })()`);
        if (estadoDaLinha === 'ainda oferece pagar') {
          problemas.push(`${nome}: a fatura em processamento continua oferecendo "Pagar agora"`);
        }
      }
    }
  }
  // -------------------------------------------------------------------------
  // Os avisos de cobrança na tela (tarefa 5.8)
  // -------------------------------------------------------------------------
  //
  // A rodada real é chamada aqui — não há INSERT de aviso à mão: o que a tela
  // mostra tem de ser o que o serviço grava. O contato financeiro ganha um
  // endereço deliberadamente longo e sem espaço, que é o pior caso de quebra
  // de linha em 320 px.
  {
    const conta = CONTAS.find((c) => c.rotulo === 'financeiro');
    const agora = new Date();
    db.run(
      `INSERT INTO organization_contatos
         (id, organization_id, tipo, nome, email, criado_em, atualizado_em)
       SELECT 'ctt_aviso_nav', ?, 'FINANCEIRO', 'Contas a pagar e receber', ?, ?, ?
        WHERE NOT EXISTS (
          SELECT 1 FROM organization_contatos
           WHERE organization_id = ? AND tipo = 'FINANCEIRO' AND excluido_em IS NULL
        )`,
      [
        conta.org,
        'financeiro.contas.a.pagar.e.receber@grupo-alfa-leiloes-e-participacoes.com.br',
        agora.toISOString(),
        agora.toISOString(),
        conta.org,
      ],
    );

    // Prazos largos de propósito: a massa tem fatura vencendo e fatura vencida,
    // e o que interessa aqui é a tela com aviso, não a escolha do prazo (que é
    // decisão humana e nasce vazia em `.env.example`).
    process.env.COBRANCA_ALERTA_DIAS_ANTES = '90,30';
    process.env.COBRANCA_ALERTA_DIAS_DEPOIS = '1';
    process.env.COBRANCA_ALERTA_NO_VENCIMENTO = '1';
    const resumo = await enviarAlertasDeCobranca(db, { agora });
    if (resumo.enviados === 0) {
      problemas.push(
        `5-8-avisos: a rodada não mandou nenhum aviso (${JSON.stringify(resumo)}) — ` +
          'a tela não teria o que mostrar',
      );
    }

    const cookies = cookiesDeEscrita(conta);
    await aba.cookie(NOME_COOKIE.CLIENTE, cookies.sessao, '/central');
    await aba.cookie(cookies.csrf.nome, cookies.csrf.valor, '/');

    const LER_AVISOS = `(() => {
      const secao = [...document.querySelectorAll('section')].find((s) =>
        /^Faturas$/i.test(s.querySelector('h2')?.textContent?.trim() ?? ''),
      );
      if (!secao) return JSON.stringify({ temSecao: false });
      for (const d of secao.querySelectorAll('details')) d.open = true;
      return JSON.stringify({
        temSecao: true,
        texto: secao.innerText,
        resumos: [...secao.querySelectorAll('summary')].map((s) => s.textContent.trim()),
      });
    })()`;

    for (const [rotulo, largura, altura, celular] of LARGURAS) {
      const nome = `5-8-avisos-${rotulo}`;
      await aba.tamanho(largura, altura, celular);
      await aba.ir(`${BASE}${ROTA}`, 1500);
      const visto = JSON.parse(await aba.avaliar(LER_AVISOS));
      if (!visto.temSecao) {
        problemas.push(`${nome}: a seção de faturas não aparece`);
        continue;
      }
      const medida = await aba.avaliar(
        '`${document.documentElement.scrollWidth}|${window.innerWidth}`',
      );
      const [rolagem, janela] = medida.split('|').map(Number);
      const arquivo = await aba.capturar(`${DESTINO}/${nome}.png`, true);
      console.log(`${nome} | largura=${rolagem}/${janela} | ${arquivo}`);

      if (rolagem > janela + 1) {
        problemas.push(`${nome}: a página rola na horizontal (${rolagem} > ${janela})`);
      }
      if (!/Avisos enviados/i.test(visto.texto)) {
        problemas.push(`${nome}: o histórico de avisos não aparece na fatura`);
      }
      if (!/grupo-alfa-leiloes-e-participacoes\.com\.br/i.test(visto.texto)) {
        problemas.push(`${nome}: o aviso não diz para qual endereço foi`);
      }
      // O resumo do recolhível não pode prometer um histórico vazio.
      if (visto.resumos.some((r) => /\(0 /.test(r))) {
        problemas.push(`${nome}: o resumo do recolhível anuncia "(0 ...)"`);
      }
    }
    delete process.env.COBRANCA_ALERTA_DIAS_ANTES;
    delete process.env.COBRANCA_ALERTA_DIAS_DEPOIS;
    delete process.env.COBRANCA_ALERTA_NO_VENCIMENTO;
  }

  // -------------------------------------------------------------------------
  // O bloco de faturas no Painel, na tela do contrato
  // -------------------------------------------------------------------------
  const cobranca = COBRANCAS.get('financeiro');
  if (!cobranca) problemas.push('painel: a massa não produziu contrato para conferir');
  else {
    const agora = new Date();
    const { sessao, token } = criarSessao(
      db,
      { userId: FLEX.usuario, escopo: 'FLEX', organizationId: null, mfaExigido: true },
      agora,
    );
    db.run('UPDATE sessions SET mfa_verificado_em = ? WHERE id = ?', [
      agora.toISOString(),
      sessao.id,
    ]);
    await aba.cookie(NOME_COOKIE.FLEX, token, '/admin');

    for (const [rotulo, largura, altura, celular] of LARGURAS) {
      const nome = `5-4-faturas-painel-${rotulo}`;
      await aba.tamanho(largura, altura, celular);
      await aba.ir(`${BASE}/admin/contratos/${cobranca.contratoId}`, 1500);

      const rolagem = await aba.avaliar('document.documentElement.scrollWidth');
      const janela = await aba.avaliar('window.innerWidth');
      // A moldura do Painel não tem `main#conteudo` (ela é da Central), então
      // aqui a medição lê o `main` da página.
      const tela = JSON.parse(await aba.avaliar(MEDIR_PAINEL));
      const arquivo = await aba.capturar(`${DESTINO}/${nome}.png`, true);
      console.log(`${nome} | secoes=${tela.secoes.length} | largura=${rolagem}/${janela} | ${arquivo}`);

      if (rolagem > janela + 1) {
        problemas.push(`${nome}: a página rola na horizontal (${rolagem} > ${janela})`);
      }
      if (!tela.secoes.some((secao) => /^Faturas$/i.test(secao))) {
        problemas.push(`${nome}: o bloco de faturas não aparece na tela do contrato`);
      }
      // O rascunho aparece aqui: é trabalho em curso de quem emite.
      if (!/12\/2099/.test(tela.corpoTexto)) {
        problemas.push(`${nome}: o rascunho não aparece para quem emite`);
      }
      // O número da competência vem antes do botão, e o botão o repete.
      if (!/A próxima emissão cobra a competência/i.test(tela.corpoTexto)) {
        problemas.push(`${nome}: a tela não diz qual competência a emissão vai cobrar`);
      }
      if (!/Emitir a fatura de \d{2}\/\d{4}/.test(tela.corpoTexto)) {
        problemas.push(`${nome}: o botão de emitir não nomeia a competência`);
      }
    }

    // O seletor de estado de uma fatura não oferece "paga": paga é consequência
    // de pagamento registrado, não de digitação.
    await aba.tamanho(1440, 900, false);
    await aba.ir(`${BASE}/admin/contratos/${cobranca.contratoId}`, 1500);
    // A fatura escolhida é uma **emitida**, não o rascunho: é nela que "paga"
    // seria uma transição do mapa, e portanto onde a ausência prova algo.
    const abriu = await aba.avaliar(`(() => {
      const linha = [...document.querySelectorAll('li')].find(
        (li) =>
          /Vencida|Aberta/.test(li.textContent) &&
          !/Rascunho/.test(li.textContent) &&
          [...li.querySelectorAll('button')].some(
            (b) => b.textContent.trim() === 'Mudar o estado desta fatura',
          ),
      );
      if (!linha) return 'sem fatura emitida com botão de mudar estado';
      [...linha.querySelectorAll('button')]
        .find((b) => b.textContent.trim() === 'Mudar o estado desta fatura')
        .click();
      return 'ok';
    })()`);
    if (abriu !== 'ok') problemas.push(`painel-faturas: ${abriu}`);
    else {
      const opcoes = await aba.avaliar(`(() => {
        const select = document.querySelector('select[name="fatura_status"]');
        if (!select) return 'sem seletor';
        return [...select.options].map((o) => o.textContent.trim()).join('|');
      })()`);
      if (opcoes === 'sem seletor') problemas.push('painel-faturas: o seletor não abriu');
      else if (/Paga/.test(opcoes)) {
        problemas.push(`painel-faturas: o seletor oferece "paga" (${opcoes})`);
      }
      await aba.capturar(`${DESTINO}/5-4-faturas-painel-seletor.png`, true);
    }
  }

  const erros = [
    ...aba.falhas,
    ...aba.console.filter((l) => l.tipo === 'error').map((l) => l.texto),
  ].filter((t) => String(t).trim() !== '');
  if (erros.length > 0) {
    problemas.push(...erros.map((t) => `console: ${String(t).slice(0, 300)}`));
  }
} finally {
  limpar();
  aba.fechar();
  nav.proc.kill();
}

if (problemas.length > 0) {
  console.error('\nPROBLEMAS:');
  for (const p of problemas) console.error(` - ${p}`);
  process.exit(1);
}
console.log('\nSem problemas: pagamentos da Central verificados nas três contas.');
