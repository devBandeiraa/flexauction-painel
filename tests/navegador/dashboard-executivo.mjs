/**
 * Verificação no navegador da visão executiva do Painel — carteira
 * (tarefa 7.1, seção 6.1).
 *
 *     CHROMIUM_BIN=<chromium> node tests/navegador/dashboard-executivo.mjs
 *
 * Um comando, três larguras, três contas, mais o estado de carteira vazia.
 * **Falha** quando o console tem erro, quando a página rola na horizontal,
 * quando alguma tabela larga não tem rolagem própria, quando a soma das linhas
 * da composição não fecha com o total que a tela afirma, quando um número que a
 * tela mostra não bate com a massa, ou quando algum link leva a rota que não
 * existe.
 *
 * As três contas são os três desenhos possíveis:
 *
 *  1. **financeiro** — tem `relatorio.ler` e `financeiro.ler`: vê a carteira e
 *     o ticket médio;
 *  2. **comercial** — tem `relatorio.ler` e não `financeiro.ler`: vê a
 *     carteira e, no lugar do ticket, o motivo de não ver;
 *  3. **técnico** — não tem `relatorio.ler`: não vê o item na barra e a rota
 *     o recusa.
 *
 * A massa é própria, criada e removida por este script, e cobre o pior caso:
 * razão social de 140 caracteres, um encerramento no mês de referência, uma
 * empresa que nunca foi promovida e um estado sem ninguém.
 */
import { carregarEnvLocal } from '../../lib/config/env-local.ts';
carregarEnvLocal();

const { abrirBanco } = await import('../../lib/db/driver.ts');
const { criarSessao } = await import('../../lib/auth/sessao.ts');
const { NOME_COOKIE } = await import('../../lib/auth/cookie.ts');
const { nomeCookieCsrf, vinculoDe } = await import('../../lib/seguranca/csrf-comum.ts');
const { gerarTokenCsrf } = await import('../../lib/seguranca/csrf.ts');
const { abrirNavegador, novaAba } = await import('./cdp.mjs');

const BASE = process.env.APP_URL ?? process.env.VERIF_BASE ?? 'http://localhost:3001';
const DESTINO = process.argv[2] ?? 'docs/relatorios/capturas/fase-7';
const ROTA = '/admin/dashboard';
const db = abrirBanco('var/flex-dev.sqlite');
const ts = new Date().toISOString();

// ---------------------------------------------------------------------------
// Massa
// ---------------------------------------------------------------------------

/** 140 caracteres: muito além de qualquer razão social, e é o ponto de ruptura. */
const RAZAO_LONGA =
  'Companhia Nacional de Leilões Judiciais e Extrajudiciais do Litoral Norte Paranaense ' +
  'e Regiões Metropolitanas Associadas Ltda';

const hoje = new Date();
const anoMes = `${hoje.getUTCFullYear()}-${String(hoje.getUTCMonth() + 1).padStart(2, '0')}`;
/** Dia 1 do mês corrente: a promoção e o encerramento caem no mês de referência. */
const diaUm = `${anoMes}-01`;
const instanteDoMes = `${anoMes}-01T10:00:00.000Z`;

/**
 * Quatro empresas. As três primeiras são carteira; a quarta é interessado e não
 * pode aparecer em número nenhum desta tela.
 *
 * `transicoes` é aplicada pelo caminho que o banco exige (linha de histórico +
 * `UPDATE`), porque `trg_organizations_status_exige_transicao` recusa o atalho.
 */
const EMPRESAS = [
  {
    id: 'org_verif71_a',
    razao: RAZAO_LONGA,
    cnpj: '71000111000181',
    clienteDesde: diaUm,
    transicoes: [
      ['EM_IMPLANTACAO', instanteDoMes],
      ['ATIVO', `${anoMes}-02T10:00:00.000Z`],
    ],
  },
  {
    id: 'org_verif71_b',
    razao: 'Beta Leilões Verificação 7.1 Ltda',
    cnpj: '71000111000182',
    clienteDesde: '2026-01-05',
    transicoes: [
      ['EM_IMPLANTACAO', '2026-01-05T10:00:00.000Z'],
      ['ATIVO', '2026-01-20T10:00:00.000Z'],
      // Encerramento no mês de referência: é o que faz churn e saída existirem.
      ['ENCERRADO', `${anoMes}-03T10:00:00.000Z`],
    ],
  },
  {
    id: 'org_verif71_c',
    razao: 'Gama Leilões Verificação 7.1 Ltda',
    cnpj: '71000111000183',
    clienteDesde: '2026-02-10',
    transicoes: [['EM_IMPLANTACAO', '2026-02-10T10:00:00.000Z']],
  },
  {
    id: 'org_verif71_d',
    razao: 'Delta Interessado Verificação 7.1 Ltda',
    cnpj: '71000111000184',
    clienteDesde: null,
    transicoes: [],
  },
];

const CONTAS = [
  {
    rotulo: 'financeiro',
    usuario: 'usr_verif71_f',
    nome: 'Fátima Financeiro',
    papel: 'rol_financeiro',
    le: true,
    ticket: true,
  },
  {
    rotulo: 'comercial',
    usuario: 'usr_verif71_c',
    nome: 'Clara Comercial',
    papel: 'rol_comercial',
    le: true,
    ticket: false,
  },
  {
    rotulo: 'tecnico',
    usuario: 'usr_verif71_t',
    nome: 'Tadeu Técnico',
    papel: 'rol_tecnico',
    le: false,
    ticket: false,
  },
];

function limpar() {
  for (const e of EMPRESAS) {
    db.run('DELETE FROM organization_status_transicoes WHERE organization_id = ?', [e.id]);
    db.run('DELETE FROM organizations WHERE id = ?', [e.id]);
  }
  for (const c of CONTAS) {
    db.run('DELETE FROM sessions WHERE user_id = ?', [c.usuario]);
    db.run('DELETE FROM memberships WHERE user_id = ?', [c.usuario]);
    db.run('DELETE FROM users WHERE id = ?', [c.usuario]);
  }
  db.run('DELETE FROM rate_limit_eventos WHERE chave LIKE ?', ['usr_verif71%']);
}

function semear() {
  limpar();

  for (const e of EMPRESAS) {
    db.run(
      `INSERT INTO organizations (id, razao_social, nome_fantasia, cnpj, cliente_desde,
                                  criado_em, atualizado_em)
       VALUES (?, ?, ?, ?, ?, ?, ?)`,
      [e.id, e.razao, e.razao.slice(0, 40), e.cnpj, e.clienteDesde, ts, ts],
    );

    let de = 'PROSPECT';
    for (const [para, quando] of e.transicoes) {
      db.run(
        `INSERT INTO organization_status_transicoes
           (id, organization_id, de, para, motivo, ator_nome, origem_area, ocorrido_em, criado_em)
         VALUES (?, ?, ?, ?, ?, 'Verificação 7.1', 'PAINEL', ?, ?)`,
        [
          `ost_${e.id}_${para}`,
          e.id,
          de,
          para,
          para === 'SUSPENSO' || para === 'ENCERRADO' ? 'motivo escrito na verificação' : null,
          quando,
          ts,
        ],
      );
      db.run('UPDATE organizations SET status = ?, status_em = ? WHERE id = ?', [
        para,
        quando,
        e.id,
      ]);
      de = para;
    }
  }

  for (const c of CONTAS) {
    db.run(
      `INSERT INTO users (id, escopo, nome, email, senha_hash, criado_em, atualizado_em)
       VALUES (?, 'FLEX', ?, ?, 'h', ?, ?)`,
      [c.usuario, c.nome, `${c.usuario}@flex.test`, ts, ts],
    );
    db.run(
      `INSERT INTO memberships (id, user_id, organization_id, role_id, principal, criado_em, atualizado_em)
       VALUES (?, ?, NULL, ?, 1, ?, ?)`,
      [`mem_${c.usuario}`, c.usuario, c.papel, ts, ts],
    );
  }
}

/**
 * Quantos clientes a carteira inteira do banco de desenvolvimento tem, por
 * estado — a massa deste script e o que mais estiver lá.
 *
 * A tela mostra a carteira toda, não só a massa, então o número esperado é
 * lido do banco com a **mesma definição de universo** do módulo e comparado
 * com o que a página afirma. O que a massa garante é que nenhum estado fique
 * em zero por acidente e que o encerramento do mês exista.
 */
function esperadoDoBanco() {
  const linhas = db.query(
    `SELECT status, COUNT(*) AS total
       FROM organizations
      WHERE cliente_desde IS NOT NULL AND excluido_em IS NULL
      GROUP BY status`,
  );
  const por = Object.fromEntries(linhas.map((l) => [l.status, l.total]));
  const total = linhas.reduce((s, l) => s + l.total, 0);
  const interessados = db.one(
    `SELECT COUNT(*) AS total FROM organizations
      WHERE cliente_desde IS NULL AND excluido_em IS NULL`,
  );
  return { por, total, interessados: interessados?.total ?? 0 };
}

// ---------------------------------------------------------------------------
// Navegador
// ---------------------------------------------------------------------------

function cookiesDe(conta) {
  const { sessao, token } = criarSessao(
    db,
    { userId: conta.usuario, escopo: 'FLEX', organizationId: null },
    new Date(),
  );
  return {
    sessao: token,
    csrf: {
      nome: nomeCookieCsrf('PAINEL', sessao.id),
      valor: gerarTokenCsrf(vinculoDe('PAINEL', sessao.id)),
    },
  };
}

semear();
const ESPERADO = esperadoDoBanco();

const nav = await abrirNavegador(9391);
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
  const principal = document.querySelector('main#conteudo') || document.querySelector('main');
  const texto = (el) => (el ? el.textContent.replace(/\\s+/g, ' ').trim() : '');
  const cortados = [...principal.querySelectorAll('td, th, dd, dt, p, h1, h2, span')]
    .filter(visivel)
    .filter((el) => {
      const s = getComputedStyle(el);
      if (s.overflowX === 'auto' || s.overflowX === 'scroll') return false;
      if (s.textOverflow === 'ellipsis') return false;
      if (el.closest('.sr-only') || el.clientWidth <= 4) return false;
      return el.scrollWidth > el.clientWidth + 2;
    })
    .map((el) => el.tagName + ':' + texto(el).slice(0, 40));
  // Tabela larga tem de rolar dentro do próprio contêiner, e não levar a
  // página com ela. Mesma conferência das telas do financeiro.
  const rolagemDe = (el) => {
    let pai = el.parentElement;
    while (pai && pai !== principal) {
      const s = getComputedStyle(pai);
      if (s.overflowX === 'auto' || s.overflowX === 'scroll') return pai;
      pai = pai.parentElement;
    }
    return null;
  };
  const tabelasSemRolagem = [...principal.querySelectorAll('table')]
    .filter(visivel)
    .filter((t) => !rolagemDe(t) && t.scrollWidth > principal.clientWidth + 2)
    .map((t) => texto(t.querySelector('caption')).slice(0, 40) || 'sem legenda');
  // Tabela que rola dentro do contêiner continua sendo conteúdo escondido: em
  // tela larga ninguém procura rolagem lateral num cartão, e a coluna cortada
  // simplesmente some. Aceitável no celular, nunca em 1440 px.
  const tabelasTransbordando = [...principal.querySelectorAll('table')]
    .filter(visivel)
    .filter((t) => {
      const caixa = rolagemDe(t);
      return caixa !== null && t.scrollWidth > caixa.clientWidth + 2;
    })
    .map((t) => texto(t.querySelector('caption')).slice(0, 40) || 'sem legenda');
  const celulas = (secao) => {
    const tabela = secao ? secao.querySelector('table') : null;
    if (!tabela) return [];
    return [...tabela.querySelectorAll('tbody tr')].map((tr) =>
      [...tr.querySelectorAll('th, td')].map(texto),
    );
  };
  const porId = (id) => principal.querySelector('[aria-labelledby=' + id + ']')
    || [...principal.querySelectorAll('section')].find((s) => s.querySelector('#' + id));
  return JSON.stringify({
    h1: texto(principal.querySelector('h1')),
    tituloDaAba: document.title,
    secoes: [...principal.querySelectorAll('h2')].map(texto),
    faixa: [...principal.querySelectorAll('dl > div')].filter(visivel).map((d) => ({
      rotulo: texto(d.querySelector('dt')),
      valor: texto(d.querySelector('dd')),
      detalhe: texto(d.querySelector('p')),
    })),
    composicao: celulas(porId('exec-composicao')),
    composicaoTotal: (() => {
      const s = porId('exec-composicao');
      const pe = s ? s.querySelector('tfoot tr') : null;
      return pe ? [...pe.querySelectorAll('th, td')].map(texto) : [];
    })(),
    evolucao: celulas(porId('exec-evolucao')),
    navegacao: [...document.querySelectorAll('nav a')].map(texto),
    links: [...principal.querySelectorAll('a')].map((a) => ({
      href: new URL(a.getAttribute('href'), location.origin).pathname,
      rotulo: texto(a),
    })),
    cortados,
    tabelasSemRolagem,
    tabelasTransbordando,
    corpoTexto: texto(principal),
  });
})()`;

/** Rotas que existem hoje. Link para fora delas é promessa quebrada. */
const ROTAS_PERMITIDAS = [
  '/admin',
  ROTA,
  '/admin/interessados',
  '/admin/funil',
  '/admin/clientes',
  '/admin/financeiro',
  '/admin/infraestrutura',
  '/admin/implantacao',
  '/admin/releases',
  '/admin/suporte',
  '/admin/configuracoes/documentos',
  '/admin/login',
];

async function medir(nome, url) {
  await aba.ir(url, 1800);
  const rolagem = await aba.avaliar('document.documentElement.scrollWidth');
  const janela = await aba.avaliar('window.innerWidth');
  const m = JSON.parse(await aba.avaliar(MEDIR));
  const arquivo = await aba.capturar(`${DESTINO}/${nome}.png`, true);
  console.log(
    `${nome} | h1="${m.h1}" | faixa=${m.faixa.length} | largura=${rolagem}/${janela} | ${arquivo}`,
  );
  if (rolagem > janela + 1) {
    problemas.push(`${nome}: a página rola na horizontal (${rolagem} > ${janela})`);
  }
  if (m.cortados.length > 0) {
    problemas.push(`${nome}: conteúdo cortado sem rolagem própria em ${JSON.stringify(m.cortados)}`);
  }
  if (m.tabelasSemRolagem.length > 0) {
    problemas.push(
      `${nome}: tabela sem contêiner de rolagem própria: ${JSON.stringify(m.tabelasSemRolagem)}`,
    );
  }
  if (janela >= 1440 && m.tabelasTransbordando.length > 0) {
    problemas.push(
      `${nome}: em tela larga a tabela esconde coluna atrás de rolagem: ${JSON.stringify(
        m.tabelasTransbordando,
      )}`,
    );
  }
  for (const link of m.links) {
    if (!ROTAS_PERMITIDAS.includes(link.href)) {
      problemas.push(`${nome}: link "${link.rotulo}" leva a ${link.href}, que não existe`);
    }
  }
  return m;
}

/** "1.234" → 1234; "33,3%" → 33.3. */
function numeroDe(texto) {
  const limpo = String(texto).replace(/[^\d,.-]/g, '');
  if (limpo === '' || limpo === '-') return null;
  return Number(limpo.replace(/\./g, '').replace(',', '.'));
}

try {
  // -------------------------------------------------------------------------
  // A conta que vê tudo
  // -------------------------------------------------------------------------
  for (const conta of CONTAS) {
    const cookies = cookiesDe(conta);
    await aba.cookie(NOME_COOKIE.FLEX, cookies.sessao, '/admin');
    await aba.cookie(cookies.csrf.nome, cookies.csrf.valor, '/');

    for (const [rotulo, largura, altura, celular] of LARGURAS) {
      await aba.tamanho(largura, altura, celular);
      const nome = `7-1-dashboard-${conta.rotulo}-${rotulo}`;

      if (!conta.le) {
        // Sem `relatorio.ler` a rota tem de recusar, e a barra não pode
        // oferecer o item: menu que leva a "sem permissão" ensina errado.
        const m = await medir(nome, `${BASE}${ROTA}`);
        if (/Visão executiva/i.test(m.navegacao.join(' | '))) {
          problemas.push(`${nome}: a barra oferece a visão executiva a quem não pode lê-la`);
        }
        if (/Composição da carteira/i.test(m.corpoTexto)) {
          problemas.push(`${nome}: a tela mostrou a carteira a quem não tem relatorio.ler`);
        }
        continue;
      }

      const m = await medir(nome, `${BASE}${ROTA}`);

      if (m.h1 !== 'Visão executiva') {
        problemas.push(`${nome}: o h1 é "${m.h1}" e deveria ser "Visão executiva"`);
      }
      if (!m.navegacao.some((t) => /Visão executiva/i.test(t))) {
        problemas.push(`${nome}: a barra não tem o item da visão executiva`);
      }

      // A faixa tem os quatro números, nesta ordem.
      const rotulos = m.faixa.map((f) => f.rotulo);
      for (const esperado of ['CLIENTES ATIVOS', 'NOVOS NO MÊS', 'CHURN NO MÊS', 'TICKET MÉDIO']) {
        if (!rotulos.some((r) => r.toUpperCase() === esperado)) {
          problemas.push(`${nome}: a faixa não tem "${esperado}" (tem ${JSON.stringify(rotulos)})`);
        }
      }

      const ativos = m.faixa.find((f) => /clientes ativos/i.test(f.rotulo));
      if (numeroDe(ativos?.valor) !== (ESPERADO.por.ATIVO ?? 0)) {
        problemas.push(
          `${nome}: a faixa diz ${ativos?.valor} cliente(s) ativo(s) e o banco tem ${ESPERADO.por.ATIVO ?? 0}`,
        );
      }

      // O ticket médio só para quem tem `financeiro.ler`.
      const ticket = m.faixa.find((f) => /ticket médio/i.test(f.rotulo));
      if (conta.ticket) {
        if (/sem acesso/i.test(ticket?.valor ?? '')) {
          problemas.push(`${nome}: o ticket médio foi negado a quem tem financeiro.ler`);
        }
      } else if (!/sem acesso/i.test(ticket?.valor ?? '')) {
        problemas.push(
          `${nome}: o ticket médio apareceu como "${ticket?.valor}" para quem não tem financeiro.ler`,
        );
      }

      // Composição: cinco linhas, e a soma fecha com o total do pé da tabela.
      if (m.composicao.length !== 5) {
        problemas.push(`${nome}: a composição tem ${m.composicao.length} linhas e deveria ter 5`);
      }
      const soma = m.composicao.reduce((s, linha) => s + (numeroDe(linha[1]) ?? 0), 0);
      const totalDaTela = numeroDe(m.composicaoTotal[1]);
      if (soma !== totalDaTela) {
        problemas.push(
          `${nome}: as linhas da composição somam ${soma} e o total exibido é ${totalDaTela}`,
        );
      }
      if (totalDaTela !== ESPERADO.total) {
        problemas.push(
          `${nome}: o total da composição é ${totalDaTela} e o banco tem ${ESPERADO.total} clientes`,
        );
      }

      // Nenhum interessado entrou na carteira: a massa tem um, e o total não
      // pode contá-lo.
      if (ESPERADO.interessados > 0 && totalDaTela === ESPERADO.total + ESPERADO.interessados) {
        problemas.push(`${nome}: a carteira contou os ${ESPERADO.interessados} interessados`);
      }

      // Evolução: doze meses e a saída do mês corrente existe.
      if (m.evolucao.length !== 12) {
        problemas.push(`${nome}: a evolução tem ${m.evolucao.length} linhas e deveria ter 12`);
      }
      const ultima = m.evolucao[m.evolucao.length - 1] ?? [];
      if ((numeroDe(ultima[2]) ?? 0) < 1) {
        problemas.push(
          `${nome}: o mês corrente deveria ter ao menos uma saída (a massa encerra uma empresa)`,
        );
      }
      if (!/mês atual/i.test(ultima[0] ?? '')) {
        problemas.push(`${nome}: a última linha da evolução não está marcada como mês atual`);
      }
    }
  }

  // -------------------------------------------------------------------------
  // Carteira vazia
  // -------------------------------------------------------------------------
  //
  // O estado vazio é verdadeiro e tem de ser dito com palavras, não com uma
  // tabela de zeros. A massa sai de cena por um instante: `cliente_desde` de
  // toda a carteira do banco é guardado, zerado e devolvido no `finally`.
  const promovidas = db.query(
    'SELECT id, cliente_desde FROM organizations WHERE cliente_desde IS NOT NULL',
  );
  try {
    db.run('UPDATE organizations SET cliente_desde = NULL WHERE cliente_desde IS NOT NULL');

    const cookies = cookiesDe(CONTAS[0]);
    await aba.cookie(NOME_COOKIE.FLEX, cookies.sessao, '/admin');
    await aba.cookie(cookies.csrf.nome, cookies.csrf.valor, '/');

    for (const [rotulo, largura, altura, celular] of LARGURAS) {
      await aba.tamanho(largura, altura, celular);
      const m = await medir(`7-1-dashboard-vazio-${rotulo}`, `${BASE}${ROTA}`);
      if (!/Nenhuma empresa foi promovida a cliente ainda/i.test(m.corpoTexto)) {
        problemas.push(`vazio-${rotulo}: a tela não diz que a carteira está vazia`);
      }
      if (/Composição da carteira/i.test(m.corpoTexto)) {
        problemas.push(`vazio-${rotulo}: a tela desenhou a tabela de zeros em vez do estado vazio`);
      }
      const churn = m.faixa.find((f) => /churn/i.test(f.rotulo));
      if (!/—/.test(churn?.valor ?? '')) {
        problemas.push(
          `vazio-${rotulo}: o churn apareceu como "${churn?.valor}" sem base de clientes`,
        );
      }
    }
  } finally {
    for (const p of promovidas) {
      db.run('UPDATE organizations SET cliente_desde = ? WHERE id = ?', [p.cliente_desde, p.id]);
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
console.log('\nSem problemas: visão executiva verificada em três contas, três larguras e vazia.');
