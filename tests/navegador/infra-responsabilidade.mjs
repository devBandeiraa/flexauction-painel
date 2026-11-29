/**
 * Verificação no navegador da responsabilidade financeira da infraestrutura
 * (tarefa 6.2; seções 5.6 e 6.7).
 *
 *     CHROMIUM_BIN=<chromium> node tests/navegador/infra-responsabilidade.mjs
 *
 * Um comando, três larguras, três contas e os dois modelos. **Falha** quando o
 * console tem erro, quando a página rola na horizontal, quando o conteúdo é
 * cortado, quando a tela mostra valor da Flex numa infraestrutura paga direto
 * ao provedor (a cobrança simulada que a seção 5.6 proíbe), quando o total
 * parcial não se declara parcial, quando quem não pode editar recebe
 * formulário, ou quando algum link leva a rota que esta fase não construiu.
 *
 * As três contas:
 *
 *  1. **técnico** — tem `infra.ler` e `infra.editar`: lê e edita;
 *  2. **suporte** — tem `infra.ler` e não tem `infra.editar`: lê e não edita;
 *  3. **comercial** — não tem `infra.ler`: a tela diz o que falta e não mostra
 *     provedor, item nem valor de ninguém.
 *
 * A massa cobre o pior caso: razão social de 140 caracteres, rótulo de recurso
 * de 80 sem espaço para quebrar, valor de sete dígitos, item sem valor
 * informado (o total parcial), empresa com a conta no provedor e empresa sem
 * recurso nenhum.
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
const DESTINO = process.argv[2] ?? 'docs/relatorios/capturas/fase-6';
const ROTA = '/admin/infraestrutura/responsabilidade';
const db = abrirBanco('var/flex-dev.sqlite');
const ts = new Date().toISOString();

// ---------------------------------------------------------------------------
// Massa
// ---------------------------------------------------------------------------

/** 140 caracteres: muito além de qualquer razão social, e é o ponto de ruptura. */
const RAZAO_LONGA =
  'Companhia Nacional de Leilões Judiciais e Extrajudiciais do Litoral Norte Paranaense ' +
  'e Regiões Metropolitanas Associadas Ltda';

/** 80 caracteres, o limite da coluna, sem espaço nenhum para quebrar. */
const ROTULO_LONGO =
  'ArmazenamentoDeObjetosComRedundanciaGeograficaEVersionamentoHabilitado2026SP01';

const EMPRESAS = [
  {
    id: 'org_verif62_a',
    razao: RAZAO_LONGA,
    cnpj: '62000111000181',
    modelo: 'FATURADO_FLEX',
    provedor: 'AWS',
  },
  {
    id: 'org_verif62_b',
    razao: 'Beta Leilões Verificação 6.2 Ltda',
    cnpj: '62000111000182',
    modelo: 'CLIENTE_DIRETO',
    provedor: 'Magalu Cloud',
  },
  {
    // Configuração sem recurso nenhum: o estado vazio honesto da lista de itens.
    id: 'org_verif62_c',
    razao: 'Gama Leilões Verificação 6.2 Ltda',
    cnpj: '62000111000183',
    modelo: 'FATURADO_FLEX',
    provedor: 'Data center próprio',
    semRecurso: true,
  },
];

/** Valor de sete dígitos: R$ 1.234.567,89 na coluna e no total. */
const VALOR_ALTO = 123456789;

const CONTAS = [
  {
    rotulo: 'tecnico',
    usuario: 'usr_verif62_t',
    nome: 'Tadeu Técnico',
    papel: 'rol_tecnico',
    le: true,
    edita: true,
  },
  {
    rotulo: 'suporte',
    usuario: 'usr_verif62_s',
    nome: 'Sara Suporte',
    papel: 'rol_suporte',
    le: true,
    edita: false,
  },
  {
    rotulo: 'sem-infra',
    usuario: 'usr_verif62_c',
    nome: 'Carla Comercial',
    papel: 'rol_comercial',
    le: false,
    edita: false,
  },
];

function limpar() {
  for (const e of EMPRESAS) {
    db.run('DELETE FROM resources WHERE organization_id = ?', [e.id]);
    db.run('DELETE FROM environments WHERE organization_id = ?', [e.id]);
    db.run('DELETE FROM infrastructures WHERE organization_id = ?', [e.id]);
    db.run('DELETE FROM audit_log WHERE organization_id = ?', [e.id]);
    db.run('DELETE FROM organizations WHERE id = ?', [e.id]);
  }
  for (const c of CONTAS) {
    db.run('DELETE FROM sessions WHERE user_id = ?', [c.usuario]);
    db.run('DELETE FROM memberships WHERE user_id = ?', [c.usuario]);
    db.run('DELETE FROM users WHERE id = ?', [c.usuario]);
  }
}

function criarMassa() {
  limpar();

  for (const e of EMPRESAS) {
    db.run(
      `INSERT INTO organizations (id, razao_social, nome_fantasia, cnpj, status, status_em,
                                  cliente_desde, criado_em, atualizado_em)
       VALUES (?, ?, ?, ?, 'PROSPECT', ?, ?, ?, ?)`,
      [e.id, e.razao, e.razao.slice(0, 40), e.cnpj, ts, '2026-01-05', ts, ts],
    );
    db.run(
      `INSERT INTO infrastructures
         (id, organization_id, provedor, responsabilidade_financeira, vigencia_inicio,
          responsavel_nome, criado_em, atualizado_em)
       VALUES (?, ?, ?, ?, '2026-01-05', 'Equipe técnica Flex', ?, ?)`,
      [`inf_${e.id}`, e.id, e.provedor, e.modelo, ts, ts],
    );
    db.run(
      `INSERT INTO environments
         (id, organization_id, infrastructure_id, nome, tipo, status, criado_em, atualizado_em)
       VALUES (?, ?, ?, 'Produção', 'PRODUCAO', 'ATIVO', ?, ?)`,
      [`env_${e.id}`, e.id, `inf_${e.id}`, ts, ts],
    );
    if (e.semRecurso) continue;

    // No modelo do provedor o valor não pode nem ser gravado (migração 025),
    // então a massa da Beta nasce sem valor: é a verdade do modelo.
    const comValor = e.modelo === 'FATURADO_FLEX';
    db.run(
      `INSERT INTO resources
         (id, organization_id, environment_id, tipo, rotulo, unidade,
          quantidade_contratada, quantidade_provisionada, custo_mensal_centavos,
          criado_em, atualizado_em)
       VALUES (?, ?, ?, 'ARMAZENAMENTO', ?, 'GB', 2048, 2048, ?, ?, ?)`,
      [`res_${e.id}_1`, e.id, `env_${e.id}`, ROTULO_LONGO, comValor ? VALOR_ALTO : null, ts, ts],
    );
    db.run(
      `INSERT INTO resources
         (id, organization_id, environment_id, tipo, rotulo, unidade,
          quantidade_contratada, quantidade_provisionada, custo_mensal_centavos,
          criado_em, atualizado_em)
       VALUES (?, ?, ?, 'VCPU', 'vCPU', 'vCPU', 8, 8, NULL, ?, ?)`,
      [`res_${e.id}_2`, e.id, `env_${e.id}`, ts, ts],
    );
  }

  for (const c of CONTAS) {
    db.run(
      `INSERT INTO users (id, escopo, nome, email, senha_hash, email_confirmado_em,
                          ultimo_acesso_em, criado_em, atualizado_em)
       VALUES (?, 'FLEX', ?, ?, 'nao-usada', ?, ?, ?, ?)`,
      [c.usuario, c.nome, `verif62${c.rotulo}@flex.test`, ts, ts, ts, ts],
    );
    db.run(
      `INSERT INTO memberships (id, user_id, organization_id, role_id, principal,
                                criado_em, atualizado_em)
       VALUES (?, ?, NULL, ?, 1, ?, ?)`,
      [`mem_${c.usuario}`, c.usuario, c.papel, ts, ts],
    );
  }
}

try {
  criarMassa();
} catch (erro) {
  limpar();
  throw erro;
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

const nav = await abrirNavegador(9393);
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
  const cortados = [...principal.querySelectorAll('td, th, dd, dt, p, h1, h2, h3, span, label, legend')]
    .filter(visivel)
    .filter((el) => {
      const s = getComputedStyle(el);
      if (s.overflowX === 'auto' || s.overflowX === 'scroll') return false;
      if (s.textOverflow === 'ellipsis') return false;
      if (el.closest('.sr-only') || el.clientWidth <= 4) return false;
      if (el.tagName === 'OPTION') return false;
      return el.scrollWidth > el.clientWidth + 2;
    })
    .map((el) => el.tagName + ':' + texto(el).slice(0, 40));
  return JSON.stringify({
    h1: texto(principal.querySelector('h1')),
    h2: [...principal.querySelectorAll('h2')].filter(visivel).map(texto),
    campos: [...principal.querySelectorAll('input:not([type=hidden]), select, textarea')]
      .filter(visivel)
      .map((el) => el.getAttribute('name')),
    botoes: [...principal.querySelectorAll('button')].filter(visivel).map(texto),
    linhasTabela: [...principal.querySelectorAll('table tbody tr')].filter(visivel).map(texto),
    rodapeTabela: [...principal.querySelectorAll('table tfoot tr')].filter(visivel).map(texto),
    cabecalhosTabela: [...principal.querySelectorAll('table thead th')].filter(visivel).map(texto),
    links: [...principal.querySelectorAll('a')].map((a) => ({
      href: new URL(a.getAttribute('href'), location.origin).pathname,
      rotulo: texto(a),
    })),
    cortados,
    html: principal.innerHTML,
    corpoTexto: texto(principal),
  });
})()`;

/** Rotas que existem nesta fase. Link para fora delas é promessa quebrada. */
const ROTAS_PERMITIDAS = [
  '/admin',
  '/admin/interessados',
  '/admin/funil',
  '/admin/clientes',
  '/admin/financeiro',
  '/admin/configuracoes/documentos',
  '/admin/login',
  '/admin/infraestrutura',
  ROTA,
];

const esperar = (ms) => new Promise((r) => setTimeout(r, ms));

/** Escreve num campo do formulário, pelo caminho que o React vê. */
function escrever(nome, valor) {
  return `(() => {
    const el = document.querySelector('[name="${nome}"]');
    if (!el) return 'sem campo ${nome}';
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(
      el,
      ${JSON.stringify(valor)},
    );
    el.dispatchEvent(new Event('input', { bubbles: true }));
    el.dispatchEvent(new Event('change', { bubbles: true }));
    return 'ok';
  })()`;
}

/** Envia o formulário do modelo — e não o seletor de empresa, que é o primeiro. */
const ENVIAR = `(() => {
  const campo = document.querySelector('[name="modelo"]');
  const form = campo && campo.closest('form');
  if (!form) return 'sem formulário de modelo';
  form.requestSubmit(form.querySelector('button[type=submit]'));
  return 'enviado';
})()`;

async function medir(nome, url, larguraPedida) {
  await aba.ir(url, 1800);
  const rolagem = await aba.avaliar('document.documentElement.scrollWidth');
  const janela = await aba.avaliar('window.innerWidth');
  const m = JSON.parse(await aba.avaliar(MEDIR));
  const arquivo = await aba.capturar(`${DESTINO}/${nome}.png`, true);
  console.log(`${nome} | h1="${m.h1}" | itens=${m.linhasTabela.length} | largura=${rolagem}/${janela} | ${arquivo}`);
  if (rolagem > janela + 1) {
    problemas.push(`${nome}: a página rola na horizontal (${rolagem} > ${janela})`);
  }
  // A janela tem de ser a largura pedida. Sem esta conferência, conteúdo que
  // estica o viewport passava: a rolagem e a janela cresciam juntas, e a
  // comparação acima dava igual. Foi assim que o rótulo de 80 caracteres sem
  // espaço esticou a tela de 390 px para 607 px sem ninguém notar.
  if (larguraPedida && janela > larguraPedida + 1) {
    problemas.push(
      `${nome}: o conteúdo esticou a janela de ${larguraPedida} px para ${janela} px`,
    );
  }
  if (m.cortados.length > 0) {
    problemas.push(`${nome}: conteúdo cortado sem rolagem própria em ${JSON.stringify(m.cortados)}`);
  }
  for (const link of m.links) {
    if (!ROTAS_PERMITIDAS.includes(link.href)) {
      problemas.push(`${nome}: link "${link.rotulo}" leva a ${link.href}, que não existe`);
    }
  }
  return m;
}

/** O valor da Flex não pode aparecer de forma nenhuma: nem texto, nem HTML. */
function semValorDaFlex(nome, m) {
  for (const marca of ['1.234.567,89', 'Valor mensal', 'Total mensal']) {
    if (m.corpoTexto.includes(marca) || m.html.includes(marca)) {
      problemas.push(`${nome}: "${marca}" aparece numa infraestrutura paga ao provedor`);
    }
  }
}

try {
  for (const [rotulo, largura, altura, movel] of LARGURAS) {
    await aba.tamanho(largura, altura, movel);

    for (const conta of CONTAS) {
      const cookies = cookiesDe(conta);
      await aba.cookie(NOME_COOKIE.FLEX, cookies.sessao, '/admin');
      await aba.cookie(cookies.csrf.nome, cookies.csrf.valor, '/');

      // --- A empresa com a Flex faturando
      const nomeA = `6-2-responsabilidade-flex-${conta.rotulo}-${rotulo}`;
      const a = await medir(nomeA, `${BASE}${ROTA}?empresa=org_verif62_a`, largura);
      if (movel) await aba.capturar(`${DESTINO}/${nomeA}-topo.png`, false);

      if (!conta.le) {
        if (!/não acessa a infraestrutura/i.test(a.corpoTexto)) {
          problemas.push(`${nomeA}: a tela não diz que falta a permissão`);
        }
        for (const vazamento of ['1.234.567,89', ROTULO_LONGO, 'Magalu Cloud', 'AWS']) {
          if (a.corpoTexto.includes(vazamento)) {
            problemas.push(`${nomeA}: vazou "${vazamento}" para quem não tem infra.ler`);
          }
        }
        continue;
      }

      if (a.h1 !== 'Responsabilidade financeira') {
        problemas.push(`${nomeA}: h1 "${a.h1}"`);
      }
      if (!/Infraestrutura contratada e faturada pela Flex/.test(a.corpoTexto)) {
        problemas.push(`${nomeA}: o título do modelo não aparece`);
      }
      // Os itens saem com valor, e o total se declara parcial: um dos dois
      // itens está sem valor informado.
      if (!a.corpoTexto.includes('R$ 1.234.567,89')) {
        problemas.push(`${nomeA}: o valor do item não aparece`);
      }
      if (!/sem valor informado/i.test(a.corpoTexto)) {
        problemas.push(`${nomeA}: o item sem valor não diz que o valor falta`);
      }
      if (!/Soma dos itens com valor informado \(faltam 1\)/.test(a.corpoTexto)) {
        problemas.push(`${nomeA}: o total não se declara incompleto`);
      }
      if (!a.cabecalhosTabela.includes('Valor mensal')) {
        problemas.push(`${nomeA}: a tabela não tem coluna de valor no modelo da Flex`);
      }

      if (conta.edita) {
        if (!a.campos.includes('modelo')) {
          problemas.push(`${nomeA}: quem edita não recebeu a escolha do modelo`);
        }
        if (!a.campos.includes('custo_res_org_verif62_a_1')) {
          problemas.push(`${nomeA}: falta o campo de valor do item`);
        }
        if (!a.botoes.some((b) => /Gravar/.test(b))) {
          problemas.push(`${nomeA}: falta o botão de gravar`);
        }
      } else {
        if (a.campos.includes('modelo') || a.botoes.some((b) => /Gravar/.test(b))) {
          problemas.push(`${nomeA}: ofereceu edição a quem não tem infra.editar`);
        }
      }

      // --- A empresa que paga o provedor: nenhum valor da Flex em lugar nenhum
      const nomeB = `6-2-responsabilidade-provedor-${conta.rotulo}-${rotulo}`;
      const b = await medir(nomeB, `${BASE}${ROTA}?empresa=org_verif62_b`, largura);
      if (movel) await aba.capturar(`${DESTINO}/${nomeB}-topo.png`, false);

      semValorDaFlex(nomeB, b);
      if (!/gerenciada pela Flex e faturada pelo provedor/i.test(b.corpoTexto)) {
        problemas.push(`${nomeB}: o título do modelo do provedor não aparece`);
      }
      if (!/não mostra valor nenhum dessa conta/i.test(b.corpoTexto)) {
        problemas.push(`${nomeB}: a tela não diz por que não há valor`);
      }
      if (!/solicitação técnica/i.test(b.corpoTexto)) {
        problemas.push(`${nomeB}: o caminho de upgrade do modelo do provedor não aparece`);
      }
      // O item continua listado: é a infraestrutura, só a cobrança é que não é
      // da Flex.
      if (b.linhasTabela.length !== 2) {
        problemas.push(`${nomeB}: ${b.linhasTabela.length} itens, esperado 2`);
      }
    }
  }

  // -------------------------------------------------------------------------
  // Bordas, na conta do técnico, em 1440
  // -------------------------------------------------------------------------
  const tecnico = CONTAS[0];
  const cookiesTec = cookiesDe(tecnico);
  await aba.cookie(NOME_COOKIE.FLEX, cookiesTec.sessao, '/admin');
  await aba.cookie(cookiesTec.csrf.nome, cookiesTec.csrf.valor, '/');
  await aba.tamanho(1440, 900, false);

  const semRecurso = await medir(
    '6-2-responsabilidade-sem-recurso',
    `${BASE}${ROTA}?empresa=org_verif62_c`,
    1440,
  );
  if (!/Nenhum recurso contratado registrado/i.test(semRecurso.corpoTexto)) {
    problemas.push('sem recurso: a lista vazia não se declara vazia');
  }
  if (semRecurso.linhasTabela.length > 0) {
    problemas.push('sem recurso: desenhou item sem recurso nenhum');
  }

  const inventada = await medir(
    '6-2-responsabilidade-empresa-invalida',
    `${BASE}${ROTA}?empresa=org_que_nao_existe`,
    1440,
  );
  if (!/não tem configuração de infraestrutura/i.test(inventada.corpoTexto)) {
    problemas.push('empresa inválida: a tela não avisa que o link não vale');
  }
  if (inventada.h1 !== 'Responsabilidade financeira') {
    problemas.push('empresa inválida: a tela não caiu na primeira empresa da lista');
  }

  // -------------------------------------------------------------------------
  // A gravação de verdade
  // -------------------------------------------------------------------------
  // Esta parte existe porque a revisão independente achou um defeito que nem a
  // suíte nem a medição de tela pegavam: o campo do token de CSRF tinha outro
  // nome, e **nenhuma** gravação passava pelo porteiro. Medir o desenho não
  // prova que o botão funciona.
  await medir('6-2-responsabilidade-antes-de-gravar', `${BASE}${ROTA}?empresa=org_verif62_a`, 1440);

  const preenchido = await aba.avaliar(escrever('custo_res_org_verif62_a_2', '750,00'));
  if (preenchido !== 'ok') problemas.push(`gravação: ${preenchido}`);
  const enviado = await aba.avaliar(ENVIAR);
  if (enviado !== 'enviado') problemas.push(`gravação: ${enviado}`);
  await esperar(2500);

  const depois = JSON.parse(await aba.avaliar(MEDIR));
  await aba.capturar(`${DESTINO}/6-2-responsabilidade-gravado.png`, true);
  if (!/Gravado/i.test(depois.corpoTexto)) {
    problemas.push(`gravação: a tela não confirmou (texto: ${depois.corpoTexto.slice(0, 200)})`);
  }
  const gravado = db.one(
    'SELECT custo_mensal_centavos AS v FROM resources WHERE id = ?',
    ['res_org_verif62_a_2'],
  );
  if (Number(gravado?.v) !== 75000) {
    problemas.push(`gravação: o banco tem ${String(gravado?.v)} centavos, esperado 75000`);
  }
  const trilha = db.one(
    `SELECT COUNT(*) AS n FROM audit_log
      WHERE entidade = 'infraestrutura_recurso' AND entidade_id = ? AND campo = 'custo_mensal_centavos'`,
    ['res_org_verif62_a_2'],
  );
  if (Number(trilha?.n) !== 1) {
    problemas.push(`gravação: ${String(trilha?.n)} linha(s) de trilha, esperado 1`);
  }

  await esperar(200);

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
console.log(
  '\nSem problemas: responsabilidade financeira verificada nos dois modelos, em 1440, 390 e 320 px.',
);
