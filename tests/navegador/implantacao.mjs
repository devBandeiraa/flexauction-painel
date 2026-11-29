/**
 * Verificação no navegador da implantação e do checklist de entrada em produção
 * (tarefa 6.15; seções 6.8 e 7).
 *
 *     CHROMIUM_BIN=<chromium> node tests/navegador/implantacao.mjs
 *
 * Um comando, três larguras, três contas, mais o ciclo inteiro: abrir a
 * implantação, marcar o checklist, avançar o estado e ver a conferência de
 * entrada em produção virar. **Falha** quando o console tem erro, quando a
 * página rola na horizontal, quando o conteúdo é cortado, quando a tela mostra
 * implantação a quem não tem `infra.ler`, quando o estado vazio deixa de dizer
 * que ninguém abriu o projeto, quando a contagem do cabeçalho não bate com as
 * linhas, quando o seletor oferece transição que não existe, quando a tela diz
 * "pode liberar" com item obrigatório pendente, ou quando algum link leva a
 * rota que esta fase não construiu.
 *
 * As três contas são os três desenhos possíveis:
 *
 *  1. **técnico** — tem `infra.ler` e `infra.editar`: é quem implanta;
 *  2. **administrador master** — vê e edita tudo;
 *  3. **sem infraestrutura** — perfil comercial: a tela diz o que falta, e não
 *     mostra o checklist nem a observação de cliente nenhum.
 *
 * A massa é própria, criada e removida por este script, e cobre o pior caso:
 * razão social de 140 caracteres, título de item de 160 (o limite da coluna) sem
 * um único espaço onde quebrar, observação de 2.000 caracteres, checklist vazio,
 * empresa sem implantação nenhuma e uma implantação bloqueada.
 */
import { carregarEnvLocal } from '../../lib/config/env-local.ts';
carregarEnvLocal();

const { abrirBanco } = await import('../../lib/db/driver.ts');
const { criarSessao } = await import('../../lib/auth/sessao.ts');
const { NOME_COOKIE } = await import('../../lib/auth/cookie.ts');
const { nomeCookieCsrf, vinculoDe } = await import('../../lib/seguranca/csrf-comum.ts');
const { gerarTokenCsrf } = await import('../../lib/seguranca/csrf.ts');
const { CAMPOS_IMPLANTACAO } = await import('../../lib/implantacao/implantacao-tipos.ts');
const { abrirNavegador, novaAba } = await import('./cdp.mjs');

const BASE = process.env.APP_URL ?? process.env.VERIF_BASE ?? 'http://localhost:3001';
const DESTINO = process.argv[2] ?? 'docs/relatorios/capturas/fase-6';
const ROTA = '/admin/implantacao';
const db = abrirBanco('var/flex-dev.sqlite');
const ts = new Date().toISOString();

// ---------------------------------------------------------------------------
// Massa
// ---------------------------------------------------------------------------

/** 140 caracteres: muito além de qualquer razão social, e é o ponto de ruptura. */
const RAZAO_LONGA =
  'Companhia Nacional de Leilões Judiciais e Extrajudiciais do Litoral Norte Paranaense ' +
  'e Regiões Metropolitanas Associadas Ltda';

/** 160 caracteres, o limite da coluna `titulo`, sem espaço para quebrar. */
const TITULO_LONGO =
  'ConferenciaDeIntegracaoDoCadastroDeComitentesComOErpDoClienteEMigracaoDoAcervoHistoricoDeLeiloesAnterioresIncluindoLotesFotosELancesRegistradosAteDezembro';

/** 2.000 caracteres: o limite da observação da implantação. */
const OBSERVACAO_LONGA =
  'Impedimento registrado pela equipe técnica. ' +
  'O cliente ainda não liberou o acesso de rede ao banco de dados legado, e sem ele a migração do acervo não roda. '.repeat(
    17,
  );

const EMPRESAS = [
  // Alfa: a implantação do ciclo completo, com checklist e o item longo.
  {
    id: 'org_verif615_a',
    razao: RAZAO_LONGA,
    cnpj: '61500111000181',
    status: 'EM_IMPLANTACAO',
    implantacao: { id: 'imp_verif615_a', estado: 'EM_ANDAMENTO', itens: 'completos' },
  },
  // Beta: bloqueada, com a observação longa. É o caso em que a tela precisa
  // mostrar o impedimento inteiro sem vazar pela borda.
  {
    id: 'org_verif615_b',
    razao: 'Beta Leilões Verificação 6.15 Ltda',
    cnpj: '61500111000182',
    status: 'ATIVO',
    implantacao: {
      id: 'imp_verif615_b',
      estado: 'BLOQUEADA',
      observacao: OBSERVACAO_LONGA.slice(0, 2000),
      itens: 'vazio',
    },
  },
  // Gama: cliente sem implantação nenhuma. É o caso que a fila existe para não
  // deixar passar, e o que a ficha abre com um botão.
  {
    id: 'org_verif615_c',
    razao: 'Gama Leilões Verificação 6.15 Ltda',
    cnpj: '61500111000183',
    status: 'ATIVO',
    implantacao: null,
  },
];

const CONTAS = [
  {
    rotulo: 'tecnico',
    usuario: 'usr_verif615_t',
    nome: 'Tadeu Técnico',
    papel: 'rol_tecnico',
    le: true,
    edita: true,
  },
  {
    rotulo: 'admin-master',
    usuario: 'usr_verif615_m',
    nome: 'Marta Master',
    papel: 'rol_admin_master',
    le: true,
    edita: true,
  },
  {
    rotulo: 'sem-infra',
    usuario: 'usr_verif615_c',
    nome: 'Carla Comercial',
    papel: 'rol_comercial',
    le: false,
    edita: false,
  },
];

/** O checklist da Alfa: um obrigatório pendente é o que trava a liberação. */
const ITENS_ALFA = [
  { id: 'imi_verif615_1', titulo: 'Contrato formalizado e aceite registrado', obrigatorio: 1, lado: 'FLEX', concluido: true },
  { id: 'imi_verif615_2', titulo: 'Documentos obrigatórios aprovados', obrigatorio: 1, lado: 'FLEX', concluido: true },
  { id: 'imi_verif615_3', titulo: 'Ambiente provisionado e monitorado', obrigatorio: 1, lado: 'FLEX', concluido: true },
  // O pendente obrigatório, com o título no limite da coluna.
  { id: 'imi_verif615_4', titulo: TITULO_LONGO, obrigatorio: 1, lado: 'FLEX', concluido: false },
  // Opcional pendente: não trava nada, e a tela não pode dizer que trava.
  { id: 'imi_verif615_5', titulo: 'Treinamento da equipe do cliente', obrigatorio: 0, lado: 'CLIENTE', concluido: false },
];

function limpar() {
  for (const e of EMPRESAS) {
    db.run('DELETE FROM implantacao_itens WHERE organization_id = ?', [e.id]);
    db.run('DELETE FROM implantacoes WHERE organization_id = ?', [e.id]);
    db.run('DELETE FROM product_access WHERE organization_id = ?', [e.id]);
    db.run('DELETE FROM organization_status_transicoes WHERE organization_id = ?', [e.id]);
    db.run('DELETE FROM organizations WHERE id = ?', [e.id]);
  }
  for (const c of CONTAS) {
    db.run('DELETE FROM sessions WHERE user_id = ?', [c.usuario]);
    db.run('DELETE FROM memberships WHERE user_id = ?', [c.usuario]);
    db.run('DELETE FROM audit_log WHERE ator_user_id = ?', [c.usuario]);
    db.run('DELETE FROM users WHERE id = ?', [c.usuario]);
  }
  db.run('DELETE FROM rate_limit_eventos WHERE chave LIKE ?', ['usr_verif615%']);
}

/**
 * Leva a empresa até o estado pedido pelo caminho que o banco exige: o gatilho
 * da migração 011 recusa `UPDATE organizations SET status` sem a linha de
 * histórico com o mesmo de/para e instante posterior ao anterior.
 *
 * Os instantes são relativos a `ts`, e não datas de calendário: a empresa nasce
 * com `status_em = ts`, e uma data anterior a hoje faria o gatilho recusar o
 * primeiro passo.
 */
function promover(org, destino) {
  if (destino === 'PROSPECT') return;
  const minuto = (n) => new Date(Date.parse(ts) + n * 60_000).toISOString();
  const caminho = [['PROSPECT', 'EM_IMPLANTACAO']];
  if (destino === 'ATIVO') caminho.push(['EM_IMPLANTACAO', 'ATIVO']);
  caminho.forEach(([de, para], i) => {
    const quando = minuto(i + 1);
    db.run(
      `INSERT INTO organization_status_transicoes
         (id, organization_id, de, para, ocorrido_em, criado_em)
       VALUES (?, ?, ?, ?, ?, ?)`,
      [`ost_${org}_${para}`, org, de, para, quando, quando],
    );
    db.run('UPDATE organizations SET status = ?, status_em = ? WHERE id = ?', [para, quando, org]);
  });
}

function criarMassa() {
  limpar();

  for (const c of CONTAS) {
    db.run(
      `INSERT INTO users (id, escopo, nome, email, senha_hash, email_confirmado_em,
                          ultimo_acesso_em, criado_em, atualizado_em)
       VALUES (?, 'FLEX', ?, ?, 'nao-usada', ?, ?, ?, ?)`,
      [c.usuario, c.nome, `verif615${c.rotulo}@flex.test`, ts, ts, ts, ts],
    );
    db.run(
      `INSERT INTO memberships (id, user_id, organization_id, role_id, principal,
                                criado_em, atualizado_em)
       VALUES (?, ?, NULL, ?, 1, ?, ?)`,
      [`mem_${c.usuario}`, c.usuario, c.papel, ts, ts],
    );
  }

  for (const e of EMPRESAS) {
    // Nasce PROSPECT sempre: o gatilho da migração 011 recusa empresa que
    // nasce em outro estado, porque cadastro não é contratação. O estado que
    // a massa quer vem depois, por `promover`.
    db.run(
      `INSERT INTO organizations (id, razao_social, nome_fantasia, cnpj, status, status_em,
                                  cliente_desde, criado_em, atualizado_em)
       VALUES (?, ?, ?, ?, 'PROSPECT', ?, ?, ?, ?)`,
      [e.id, e.razao, e.razao.slice(0, 40), e.cnpj, ts, '2026-02-10', ts, ts],
    );
    promover(e.id, e.status);

    if (!e.implantacao) continue;
    const imp = e.implantacao;
    db.run(
      `INSERT INTO implantacoes (id, organization_id, estado, responsavel_user_id, observacao,
                                 iniciada_em, concluida_em, criado_em, atualizado_em)
       VALUES (?, ?, ?, ?, ?, ?, NULL, ?, ?)`,
      [
        imp.id,
        e.id,
        imp.estado,
        // O técnico responde pela Alfa; a Beta fica sem responsável de
        // propósito, para a tela ter de dizer "ninguém".
        imp.itens === 'completos' ? 'usr_verif615_t' : null,
        imp.observacao ?? null,
        '2026-02-12T12:00:00.000Z',
        ts,
        ts,
      ],
    );

    if (imp.itens !== 'completos') continue;
    let ordem = 0;
    for (const item of ITENS_ALFA) {
      ordem += 1;
      db.run(
        `INSERT INTO implantacao_itens
           (id, organization_id, implantacao_id, titulo, obrigatorio, responsavel, ordem,
            concluido_em, concluido_por_user_id, observacao, criado_em, atualizado_em)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        [
          item.id,
          e.id,
          imp.id,
          item.titulo,
          item.obrigatorio,
          item.lado,
          ordem,
          item.concluido ? '2026-02-14T15:30:00.000Z' : null,
          item.concluido ? 'usr_verif615_t' : null,
          null,
          ts,
          ts,
        ],
      );
    }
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

const nav = await abrirNavegador(9397);
const aba = await novaAba(nav);

const problemas = [];

const LARGURAS = [
  ['1440', 1440, 900, false],
  ['390', 390, 844, true],
  ['320', 320, 700, true],
];

/** O que a tela afirma, mais os números e os controles que ela mostra. */
const MEDIR = `(() => {
  const visivel = (el) => {
    const r = el.getBoundingClientRect();
    const s = getComputedStyle(el);
    return r.width > 0 && r.height > 0 && s.visibility !== 'hidden' && s.display !== 'none';
  };
  const principal = document.querySelector('main#conteudo') || document.querySelector('main');
  const texto = (el) => (el ? el.textContent.replace(/\\s+/g, ' ').trim() : '');
  const cortados = [...principal.querySelectorAll('td, th, dd, dt, p, h1, h2, h3, span, label, legend, li')]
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
  const linhasTabela = [...principal.querySelectorAll('table tbody tr')].filter(visivel).map(texto);
  // Só os cartões da fila: \`ul[class*="divide-y"] > li\` é a lista de empresas
  // no celular e a lista de itens do checklist na ficha.
  const cartoes = [...principal.querySelectorAll('ul[class*="divide-y"] > li')]
    .filter(visivel)
    .map(texto);
  return JSON.stringify({
    h1: texto(principal.querySelector('h1')),
    tituloDaAba: document.title,
    campos: [...principal.querySelectorAll('input:not([type=hidden]), select, textarea')]
      .filter(visivel)
      .map((el) => el.getAttribute('name')),
    botoes: [...principal.querySelectorAll('button')].filter(visivel).map(texto),
    etiquetas: [...principal.querySelectorAll('span.rounded-full')].filter(visivel).map(texto),
    // O que o seletor de estado oferece: transição inventada aparece aqui.
    opcoesDeEstado: [
      ...principal.querySelectorAll('select[name="${CAMPOS_IMPLANTACAO.estado}"] option'),
    ].map((o) => o.getAttribute('value')).filter((v) => v !== null && v !== ''),
    // O que cada seletor traz escolhido ao abrir a ficha.
    estadoEscolhido: (() => {
      const el = principal.querySelector('select[name="${CAMPOS_IMPLANTACAO.estado}"]');
      return el ? el.value : null;
    })(),
    responsavelEscolhido: (() => {
      const el = principal.querySelector('select[name="${CAMPOS_IMPLANTACAO.responsavel}"]');
      return el ? el.value : null;
    })(),
    linhasTabela,
    cartoes,
    linhas: linhasTabela.length > 0 ? linhasTabela : cartoes,
    links: [...principal.querySelectorAll('a')].map((a) => ({
      href: new URL(a.getAttribute('href'), location.origin).pathname,
      rotulo: texto(a),
    })),
    cortados,
    largos: [...principal.querySelectorAll('*')]
      .filter(visivel)
      .filter((el) => el.getBoundingClientRect().width > window.innerWidth + 1)
      .slice(0, 8)
      .map((el) => {
        const r = el.getBoundingClientRect();
        return el.tagName + '.' + String(el.className).slice(0, 70) + ' w=' + Math.round(r.width);
      }),
    corpoTexto: texto(principal),
  });
})()`;

/**
 * Rotas que existem nesta fase. Link para fora delas é promessa quebrada.
 *
 * A ficha de implantação de **qualquer** empresa conta como permitida (ver
 * `rotaPermitida`): a fila mostra todo cliente do banco de desenvolvimento,
 * e não só a massa deste script.
 */
const ROTAS_PERMITIDAS = [
  '/admin',
  '/admin/interessados',
  '/admin/funil',
  '/admin/clientes',
  '/admin/financeiro',
  '/admin/infraestrutura',
  '/admin/suporte',
  '/admin/configuracoes/documentos',
  '/admin/login',
  ROTA,
  ...EMPRESAS.map((e) => `${ROTA}/${e.id}`),
];

/** A rota é conhecida, ou é a ficha de implantação de alguma empresa. */
function rotaPermitida(href) {
  if (ROTAS_PERMITIDAS.includes(href)) return true;
  return new RegExp(`^${ROTA}/[A-Za-z0-9_-]+$`).test(href);
}

const esperar = (ms) => new Promise((r) => setTimeout(r, ms));

/** A largura que a próxima medição tem de encontrar. */
let larguraEsperada = 0;

/**
 * Aplica o tamanho e **confere** que ele valeu.
 *
 * `aba.tamanho` usa `tentar`, que engole a falha, e a captura de página
 * inteira (`captureBeyondViewport`) deixa as métricas do viewport alteradas.
 * Sem a conferência, a tela era medida numa largura que ninguém pediu e a
 * verificação de celular passava sem ter acontecido.
 */
async function ajustar(largura, altura, movel) {
  larguraEsperada = largura;
  for (let tentativa = 1; tentativa <= 3; tentativa += 1) {
    // Limpar antes de aplicar: a captura de página inteira deixa um override
    // de métricas preso, e `setDeviceMetricsOverride` sobre ele não vale.
    await aba.tentar('Emulation.clearDeviceMetricsOverride', {});
    await aba.tamanho(largura, altura, movel);
    const agora = Number(await aba.avaliar('window.innerWidth'));
    if (agora === largura) return;
    await esperar(150);
  }
  problemas.push(`largura ${largura}: o viewport não aceitou o tamanho pedido`);
}

async function medir(nome, url) {
  await aba.ir(url, 1800);
  const rolagem = await aba.avaliar('document.documentElement.scrollWidth');
  const janela = Number(await aba.avaliar('window.innerWidth'));
  const m = JSON.parse(await aba.avaliar(MEDIR));
  // Com emulação de celular, `innerWidth` é a viewport de layout: ela cresce
  // até a largura do conteúdo quando algum elemento não encolhe. Largura que
  // não bate é, portanto, transbordo — e o culpado vem na mensagem.
  if (larguraEsperada > 0 && janela !== larguraEsperada) {
    problemas.push(
      `${nome}: medido a ${janela} px, e a largura pedida era ${larguraEsperada} px` +
        ` — mais largos que a janela: ${JSON.stringify(m.largos)}`,
    );
  }
  const arquivo = await aba.capturar(`${DESTINO}/${nome}.png`, true);
  // A captura de página inteira altera as métricas: devolvê-las aqui evita
  // que a medição seguinte herde a largura errada.
  if (larguraEsperada > 0) await aba.tamanho(larguraEsperada, janela >= 768 ? 900 : 844, janela < 768);
  console.log(
    `${nome} | h1="${m.h1}" | linhas=${m.linhas.length} | largura=${rolagem}/${janela} | ${arquivo}`,
  );
  if (rolagem > janela + 1) {
    problemas.push(`${nome}: a página rola na horizontal (${rolagem} > ${janela})`);
  }
  if (m.cortados.length > 0) {
    problemas.push(`${nome}: conteúdo cortado sem rolagem própria em ${JSON.stringify(m.cortados)}`);
  }
  for (const link of m.links) {
    if (!rotaPermitida(link.href)) {
      problemas.push(`${nome}: link "${link.rotulo}" leva a ${link.href}, que não existe`);
    }
  }
  return m;
}

/** Relê a ficha e devolve a medição, depois de uma gravação. */
async function relerFicha(nome, org) {
  return medir(nome, `${BASE}${ROTA}/${org}`);
}

/** Marca o item obrigatório pendente, pelo botão que a pessoa clicaria. */
const CONCLUIR_PENDENTE = `(() => {
  const forms = [...document.querySelectorAll('main form')];
  const alvo = forms.find((f) => {
    const item = f.elements.namedItem('${CAMPOS_IMPLANTACAO.item}');
    const concluir = f.elements.namedItem('${CAMPOS_IMPLANTACAO.concluir}');
    return item && item.value === '${ITENS_ALFA[3].id}' && concluir;
  });
  if (!alvo) return 'sem formulário de concluir para o item pendente';
  alvo.requestSubmit(alvo.querySelector('button[type=submit]'));
  return 'enviado';
})()`;

/** Leva a implantação para o estado pedido, pelo seletor da ficha. */
function mudarEstado(destino) {
  return `(() => {
  const campo = document.querySelector('main select[name="${CAMPOS_IMPLANTACAO.estado}"]');
  if (!campo) return 'sem seletor de estado';
  const tem = [...campo.options].some((o) => o.value === '${destino}');
  if (!tem) return 'o seletor não oferece ${destino}';
  campo.value = '${destino}';
  campo.dispatchEvent(new Event('change', { bubbles: true }));
  const form = campo.closest('form');
  if (!form) return 'seletor fora de formulário';
  form.requestSubmit(form.querySelector('button[type=submit]'));
  return 'enviado';
})()`;
}

/** Abre a implantação da empresa que não tem nenhuma. */
const ABRIR_IMPLANTACAO = `(() => {
  const form = document.querySelector('main form');
  if (!form) return 'sem formulário de abertura';
  form.requestSubmit(form.querySelector('button[type=submit]'));
  return 'enviado';
})()`;

/** Acrescenta um item ao checklist, como a pessoa faria. */
const ACRESCENTAR_ITEM = `(() => {
  const campo = document.querySelector('main input[name="${CAMPOS_IMPLANTACAO.titulo}"]');
  if (!campo) return 'sem campo de título';
  campo.value = 'Certificado digital do leiloeiro instalado no ambiente';
  campo.dispatchEvent(new Event('change', { bubbles: true }));
  const form = campo.closest('form');
  if (!form) return 'campo fora de formulário';
  form.requestSubmit(form.querySelector('button[type=submit]'));
  return 'enviado';
})()`;

try {
  // -------------------------------------------------------------------------
  // A fila, nas três larguras e nas três contas
  // -------------------------------------------------------------------------
  for (const [rotulo, largura, altura, movel] of LARGURAS) {
    await ajustar(largura, altura, movel);

    for (const conta of CONTAS) {
      const cookies = cookiesDe(conta);
      await aba.cookie(NOME_COOKIE.FLEX, cookies.sessao, '/admin');
      await aba.cookie(cookies.csrf.nome, cookies.csrf.valor, '/');

      const nome = `6-15-fila-${conta.rotulo}-${rotulo}`;
      const m = await medir(nome, `${BASE}${ROTA}`);

      if (movel) {
        await aba.capturar(`${DESTINO}/${nome}-topo.png`, false);
      }

      if (!conta.le) {
        if (!/não acessa as implantações/i.test(m.corpoTexto)) {
          problemas.push(`${nome}: a tela não diz que falta a permissão`);
        }
        // Nada de checklist, observação ou nome de cliente para quem não lê.
        for (const vazamento of [TITULO_LONGO.slice(0, 60), 'Gama Leilões Verificação 6.15']) {
          if (m.corpoTexto.includes(vazamento)) {
            problemas.push(`${nome}: vazou "${vazamento.slice(0, 30)}" para quem não tem infra.ler`);
          }
        }
        if (m.linhas.length > 0) {
          problemas.push(`${nome}: mostrou ${m.linhas.length} linha(s) a quem não pode ler`);
        }
        if (m.links.some((l) => l.href === ROTA)) {
          problemas.push(`${nome}: o menu oferece a tela a quem não pode abri-la`);
        }
        continue;
      }

      if (m.h1 !== 'Implantação') {
        problemas.push(`${nome}: h1 "${m.h1}"`);
      }
      // As três empresas da massa entram na fila: duas com implantação e a
      // Gama, que é cliente e não tem nenhuma.
      for (const e of EMPRESAS) {
        if (!m.corpoTexto.includes(e.razao.slice(0, 40))) {
          problemas.push(`${nome}: a empresa ${e.id} não aparece na fila`);
        }
      }
      // A Gama precisa ser nomeada como "sem implantação", e não com "—":
      // é esse o caso que a fila existe para não deixar passar.
      const gama = m.linhas.find((l) => l.includes('Gama Leilões Verificação 6.15'));
      if (!gama) {
        problemas.push(`${nome}: a empresa sem implantação não tem linha na fila`);
      } else if (!/Sem implantação/i.test(gama)) {
        problemas.push(`${nome}: a linha sem implantação não se declara sem implantação`);
      }
      // O obrigatório pendente da Alfa fica dito na linha, não só contado.
      if (!/1 obrigatório pendente/i.test(m.corpoTexto)) {
        problemas.push(`${nome}: a fila não diz quantos obrigatórios estão pendentes`);
      }
      // A Beta tem checklist vazio: a linha diz isso em vez de "0 de 0".
      const beta = m.linhas.find((l) => l.includes('Beta Leilões Verificação 6.15'));
      if (beta && !/Sem checklist/i.test(beta)) {
        problemas.push(`${nome}: a linha sem checklist não se declara sem checklist`);
      }
      if (!/Bloqueada/i.test(m.corpoTexto)) {
        problemas.push(`${nome}: o estado bloqueado não aparece na fila`);
      }
      // O cabeçalho conta, e a contagem tem de bater com as linhas que a
      // própria tela desenhou. Número fixo mediria a semeadura do banco de
      // desenvolvimento, que tem clientes fora desta massa.
      const semImplantacao = m.linhas.filter((l) => /Sem implantação/i.test(l)).length;
      const concluidas = m.linhas.filter((l) => /Concluída/i.test(l)).length;
      const abertas = m.linhas.length - semImplantacao - concluidas;
      const diz = (padrao) => new RegExp(padrao).test(m.corpoTexto);
      if (abertas > 0 && !diz(`${abertas} em aberto`)) {
        problemas.push(`${nome}: o cabeçalho não conta ${abertas} implantações em aberto`);
      }
      if (abertas === 0 && !diz("Nenhuma implantação em aberto")) {
        problemas.push(`${nome}: o cabeçalho não diz que nada está em aberto`);
      }
      if (semImplantacao === 0) {
        problemas.push(`${nome}: a empresa sem implantação da massa não entrou na fila`);
      } else if (!diz(`${semImplantacao} cliente[s]? sem implantação aberta`)) {
        problemas.push(
          `${nome}: o cabeçalho não conta os ${semImplantacao} clientes sem implantação`,
        );
      }
      // Nenhuma implantação da massa está concluída nesta altura do script.
      if (/Companhia Nacional de Leilões[^|]*Concluída/i.test(m.corpoTexto)) {
        problemas.push(`${nome}: a implantação da massa aparece concluída antes do ciclo`);
      }
    }
  }

  // -------------------------------------------------------------------------
  // A ficha, nas três larguras, na conta do técnico
  // -------------------------------------------------------------------------
  const tecnico = CONTAS[0];
  const cookiesTec = cookiesDe(tecnico);
  await aba.cookie(NOME_COOKIE.FLEX, cookiesTec.sessao, '/admin');
  await aba.cookie(cookiesTec.csrf.nome, cookiesTec.csrf.valor, '/');

  for (const [rotulo, largura, altura, movel] of LARGURAS) {
    await ajustar(largura, altura, movel);

    const nome = `6-15-ficha-alfa-${rotulo}`;
    const m = await medir(nome, `${BASE}${ROTA}/org_verif615_a`);
    if (movel) await aba.capturar(`${DESTINO}/${nome}-topo.png`, false);

    // A conferência de entrada em produção é a mesma do servidor, e com um
    // obrigatório pendente ela recusa — e nomeia o que falta.
    if (!/ainda não pode ser liberado/i.test(m.corpoTexto)) {
      problemas.push(`${nome}: a tela não diz que o acesso ao produto não pode ser liberado`);
    }
    if (!m.corpoTexto.includes(TITULO_LONGO.slice(0, 50))) {
      problemas.push(`${nome}: a conferência não nomeia o item obrigatório pendente`);
    }
    if (/Entrada em produção autorizada/i.test(m.corpoTexto)) {
      problemas.push(`${nome}: a tela autoriza a produção com item obrigatório pendente`);
    }
    // O opcional pendente não pode ser cobrado como se travasse.
    if (!/Opcional/i.test(m.corpoTexto)) {
      problemas.push(`${nome}: o item opcional não é marcado como opcional`);
    }
    // O seletor de estado só oferece transição que existe a partir de
    // `EM_ANDAMENTO`. `NAO_INICIADA` não é destino de nada.
    if (m.opcoesDeEstado.includes('NAO_INICIADA')) {
      problemas.push(`${nome}: o seletor oferece voltar a "não iniciada", que não é transição`);
    }
    if (m.opcoesDeEstado.length === 0) {
      problemas.push(`${nome}: o seletor de estado não oferece nenhuma transição`);
    }
    // Quem concluiu cada item aparece: é o par (item, pessoa) que autoriza.
    if (!/por Tadeu Técnico/i.test(m.corpoTexto)) {
      problemas.push(`${nome}: a ficha não diz quem concluiu o item`);
    }
    // Os dois seletores abrem em "não mexer". A opção `vazio` do componente é
    // renderizada `disabled` e o navegador a pula: com ela, a ficha chegava
    // com a primeira transição já escolhida e com o responsável marcado para
    // ser apagado, e um clique em "Mudar estado" fazia as duas coisas.
    if (m.estadoEscolhido !== '') {
      problemas.push(
        `${nome}: o seletor de estado abre já escolhido em "${m.estadoEscolhido}"`,
      );
    }
    if (m.responsavelEscolhido !== 'manter') {
      problemas.push(
        `${nome}: o seletor de responsável abre em "${m.responsavelEscolhido}", e não em "não alterar"`,
      );
    }
  }

  // A Beta: bloqueada, checklist vazio e observação de 2.000 caracteres.
  for (const [rotulo, largura, altura, movel] of LARGURAS) {
    await ajustar(largura, altura, movel);
    const nome = `6-15-ficha-beta-bloqueada-${rotulo}`;
    const m = await medir(nome, `${BASE}${ROTA}/org_verif615_b`);
    if (movel) await aba.capturar(`${DESTINO}/${nome}-topo.png`, false);

    if (!/O checklist está vazio/i.test(m.corpoTexto)) {
      problemas.push(`${nome}: o checklist vazio não se declara vazio`);
    }
    if (!/Bloqueada/i.test(m.corpoTexto)) {
      problemas.push(`${nome}: o estado bloqueado não aparece na ficha`);
    }
    if (!/Impedimento registrado pela equipe técnica/i.test(m.corpoTexto)) {
      problemas.push(`${nome}: a observação do impedimento não aparece`);
    }
    if (!/ninguém/i.test(m.corpoTexto)) {
      problemas.push(`${nome}: a implantação sem responsável não diz que não tem`);
    }
  }

  // -------------------------------------------------------------------------
  // O ciclo que a equipe faz: abrir a implantação de quem não tem
  // -------------------------------------------------------------------------
  await ajustar(1440, 900, false);
  const semImplantacao = await medir('6-15-ficha-gama-sem-implantacao', `${BASE}${ROTA}/org_verif615_c`);
  if (!/não tem implantação aberta/i.test(semImplantacao.corpoTexto)) {
    problemas.push('ficha-gama: a ficha não diz que a empresa não tem implantação aberta');
  }

  const abriu = await aba.avaliar(ABRIR_IMPLANTACAO);
  if (abriu !== 'enviado') {
    problemas.push(`abrir implantação: ${abriu}`);
  } else {
    await esperar(1500);
    const depois = await relerFicha('6-15-ficha-gama-aberta', 'org_verif615_c');
    if (!/Não iniciada/i.test(depois.corpoTexto)) {
      problemas.push('abrir implantação: a implantação não nasceu em "não iniciada"');
    }
    // Ela nasce com o checklist de partida, e não vazia.
    if (/O checklist está vazio/i.test(depois.corpoTexto)) {
      problemas.push('abrir implantação: nasceu sem o checklist de partida');
    }
    if (!/Contrato formalizado e aceite registrado/i.test(depois.corpoTexto)) {
      problemas.push('abrir implantação: o checklist de partida não veio');
    }
    // E o acesso ao produto continua travado, porque nada foi concluído.
    if (!/ainda não pode ser liberado/i.test(depois.corpoTexto)) {
      problemas.push('abrir implantação: a implantação recém-aberta já autoriza a produção');
    }
  }

  // -------------------------------------------------------------------------
  // O ciclo completo na Alfa: marcar o pendente e concluir a implantação
  // -------------------------------------------------------------------------
  await medir('6-15-ficha-alfa-antes-de-concluir', `${BASE}${ROTA}/org_verif615_a`);

  const marcou = await aba.avaliar(CONCLUIR_PENDENTE);
  if (marcou !== 'enviado') {
    problemas.push(`concluir pendente: ${marcou}`);
  } else {
    await esperar(1500);
    const m = await relerFicha('6-15-ficha-alfa-checklist-fechado', 'org_verif615_a');
    // Checklist obrigatório fechado, mas o estado ainda é `EM_ANDAMENTO`: a
    // produção continua não autorizada, e é esse o par que a trava confere.
    if (!/ainda não pode ser liberado/i.test(m.corpoTexto)) {
      problemas.push(
        'checklist fechado: a tela autoriza a produção com a implantação fora de "concluída"',
      );
    }
    if (!/por Tadeu Técnico/i.test(m.corpoTexto)) {
      problemas.push('checklist fechado: o item marcado não registrou quem marcou');
    }
  }

  // Agora o estado, passo a passo até `CONCLUIDA`.
  for (const destino of ['HOMOLOGACAO', 'CONCLUIDA']) {
    const passo = await aba.avaliar(mudarEstado(destino));
    if (passo !== 'enviado') {
      problemas.push(`mudar estado para ${destino}: ${passo}`);
      break;
    }
    await esperar(1500);
    await relerFicha(`6-15-ficha-alfa-${destino.toLowerCase()}`, 'org_verif615_a');
  }

  const concluida = await relerFicha('6-15-ficha-alfa-autorizada', 'org_verif615_a');
  // Duas mudanças de estado depois, quem responde pela implantação continua o
  // mesmo: o formulário não toca no responsável quando ninguém o escolhe.
  if (!/Tadeu Técnico/.test(concluida.corpoTexto)) {
    problemas.push(
      'ciclo completo: o responsável da implantação sumiu depois das mudanças de estado',
    );
  }
  if (!/Entrada em produção autorizada/i.test(concluida.corpoTexto)) {
    problemas.push('ciclo completo: a produção não foi autorizada com tudo pronto');
  }
  if (/ainda não pode ser liberado/i.test(concluida.corpoTexto)) {
    problemas.push('ciclo completo: a tela ainda recusa a liberação com tudo pronto');
  }

  // E a fila passa a contar uma implantação pronta para liberar.
  const filaDepois = await medir('6-15-fila-com-pronta', `${BASE}${ROTA}`);
  if (!/1 pronta para liberar/.test(filaDepois.corpoTexto)) {
    problemas.push('fila: a implantação concluída não é contada como pronta para liberar');
  }

  // -------------------------------------------------------------------------
  // Acrescentar item ao checklist, na ficha da Beta
  // -------------------------------------------------------------------------
  await relerFicha('6-15-ficha-beta-antes-do-item', 'org_verif615_b');
  const acrescentou = await aba.avaliar(ACRESCENTAR_ITEM);
  if (acrescentou !== 'enviado') {
    problemas.push(`acrescentar item: ${acrescentou}`);
  } else {
    await esperar(1500);
    const m = await relerFicha('6-15-ficha-beta-com-item', 'org_verif615_b');
    if (!/Certificado digital do leiloeiro/i.test(m.corpoTexto)) {
      problemas.push('acrescentar item: o item não aparece no checklist');
    }
    if (/O checklist está vazio/i.test(m.corpoTexto)) {
      problemas.push('acrescentar item: a tela ainda diz que o checklist está vazio');
    }
  }

  // -------------------------------------------------------------------------
  // Empresa que não existe: a mesma resposta de um id inventado
  // -------------------------------------------------------------------------
  // A resposta é conferida pelo código HTTP, e não pelo texto: a página de
  // erro do Next muda de palavra entre desenvolvimento e produção, e o que
  // importa aqui é que a ficha **não** foi servida.
  const resposta = await fetch(`${BASE}${ROTA}/org_que_nao_existe_615`, {
    headers: { cookie: `${NOME_COOKIE.FLEX}=${cookiesTec.sessao}` },
    redirect: 'manual',
  });
  if (resposta.status !== 404) {
    problemas.push(`id inexistente: a ficha respondeu ${resposta.status}, esperado 404`);
  }
  const corpo404 = await resposta.text();
  if (/Checklist de entrada em produção/i.test(corpo404)) {
    problemas.push('id inexistente: a ficha foi servida para uma empresa que não existe');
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
console.log('\nSem problemas: implantação e checklist verificados em 1440, 390 e 320 px.');
