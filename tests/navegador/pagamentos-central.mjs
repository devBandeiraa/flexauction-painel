/**
 * Verificação no navegador dos pagamentos na Central (tarefa 5.3, seção 5.5).
 *
 *     CHROMIUM_BIN=<chromium> node tests/navegador/pagamentos-central.mjs
 *
 * Um comando, três larguras, três contas, e **falha** quando o console tem
 * erro, quando a página rola na horizontal, quando o estado vazio não diz que
 * cadastro não gera cobrança, quando a mensalidade não aparece, quando a tela
 * promete fatura que esta tarefa não entrega, ou quando algum link leva a rota
 * que esta fase não construiu.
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
const { abrirNavegador, novaAba } = await import('./cdp.mjs');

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
  return assinatura.assinaturaId;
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
    await cobrancaDaConta(ctxFlex, c, escrita);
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
      const nome = `5-3-pagamentos-${conta.rotulo}-${rotulo}`;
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
        // Esta tarefa não entrega fatura: prometê-la seria texto falso.
        if (/\bfatura (aberta|vencida|em processamento)\b/i.test(tela.corpoTexto)) {
          problemas.push(`${nome}: a tela promete fatura que esta tarefa não entrega`);
        }
      } else {
        if (!/cadastro na plataforma não gera cobrança/i.test(tela.corpoTexto)) {
          problemas.push(`${nome}: o estado vazio não diz que cadastro não gera cobrança`);
        }
        if (/R\$/.test(tela.corpoTexto)) {
          problemas.push(`${nome}: valor na tela de empresa sem cobrança`);
        }
      }

      for (const link of tela.links) {
        if (link.protocolo.startsWith('http') && !ROTAS_PERMITIDAS.includes(link.href)) {
          problemas.push(`${nome}: link para rota inexistente "${link.href}" (${link.rotulo})`);
        }
      }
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
