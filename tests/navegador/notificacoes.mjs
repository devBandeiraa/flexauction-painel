/**
 * Verificação no navegador do centro de notificações (tarefa 7.7; seção 6.10).
 *
 *     CHROMIUM_BIN=<chromium> APP_URL=http://localhost:3002 \
 *       node tests/navegador/notificacoes.mjs ../docs/relatorios/capturas/fase-7
 *
 * Um comando, três larguras, duas portas (Painel e Central), mais as mutações:
 * marcar uma como lida, marcar todas e gravar preferências. **Falha** quando o
 * console tem erro, quando a página rola na horizontal, quando o conteúdo é
 * cortado, quando o sino conta errado, quando o aviso de outra empresa aparece,
 * quando a caixa de e-mail essencial não vem travada, quando marcar como lida
 * não derruba a contagem, quando o estado vazio deixa de ensinar a tela, ou
 * quando algum link leva a rota que não existe.
 *
 * A massa é própria, criada e removida por este script, e cobre o pior caso:
 * título de 160 caracteres (o limite da coluna) sem espaço onde quebrar, corpo
 * de 2.000, razão social de 140, aviso de outra empresa (que não pode aparecer),
 * aviso de um colega da mesma empresa (que também não pode), envio com falha
 * (para o motivo aparecer no histórico) e avisos suficientes para a lista ter
 * segunda página.
 */
import { carregarEnvLocal } from '../../lib/config/env-local.ts';
carregarEnvLocal();

const { abrirBanco } = await import('../../lib/db/driver.ts');
const { criarSessao } = await import('../../lib/auth/sessao.ts');
const { NOME_COOKIE } = await import('../../lib/auth/cookie.ts');
const { nomeCookieCsrf, vinculoDe } = await import('../../lib/seguranca/csrf-comum.ts');
const { gerarTokenCsrf } = await import('../../lib/seguranca/csrf.ts');
const { notificar } = await import('../../lib/notificacoes/notificacoes.ts');
const { definirEscritor } = await import('../../lib/log.ts');
const { abrirNavegador, novaAba } = await import('./cdp.mjs');

definirEscritor(() => {});

const BASE = process.env.APP_URL ?? process.env.VERIF_BASE ?? 'http://localhost:3001';
const DESTINO = process.argv[2] ?? 'docs/relatorios/capturas/fase-7';
const ROTA_PAINEL = '/admin/notificacoes';
const ROTA_CENTRAL = '/central/notificacoes';
const db = abrirBanco('var/flex-dev.sqlite');
const ts = new Date().toISOString();

// ---------------------------------------------------------------------------
// Massa
// ---------------------------------------------------------------------------

const MARCA = 'verif77';

/** 140 caracteres: muito além de qualquer razão social, e é o ponto de ruptura. */
const RAZAO_LONGA =
  'Companhia Nacional de Leilões Judiciais e Extrajudiciais do Litoral Norte Paranaense ' +
  'e Regiões Metropolitanas Associadas Ltda';

/** 160 caracteres, o limite da coluna de título, sem espaço onde quebrar. */
const TITULO_LONGO = `fatura-${'abcdefghij'.repeat(15)}`.slice(0, 160);

/** 2.000 caracteres, o limite da coluna de corpo. */
const CORPO_LONGO = `detalhe-${'0123456789'.repeat(199)}`.slice(0, 2000);

// CNPJs próprios: `construtor-proposta.mjs` usa 41111111000191 e
// 42222222000192 e deixa a massa dele no banco, e o CNPJ é único — com os
// mesmos números, este script parava no INSERT da empresa.
const EMPRESAS = [
  { id: `org_${MARCA}_a`, razao: RAZAO_LONGA, cnpj: '48111111000191' },
  { id: `org_${MARCA}_b`, razao: 'Beta Leilões Ltda', cnpj: '49222222000192' },
];

const CONTAS = [
  {
    rotulo: 'master',
    usuario: `usr_${MARCA}_master`,
    nome: 'Marina (administração)',
    email: `marina.${MARCA}@flex.test`,
    escopo: 'FLEX',
    papel: 'rol_admin_master',
    org: null,
    area: 'PAINEL',
    rota: ROTA_PAINEL,
  },
  {
    rotulo: 'cliente',
    usuario: `usr_${MARCA}_cliente`,
    nome: 'Ana (Alfa)',
    email: `ana.${MARCA}@alfa.test`,
    escopo: 'CLIENTE',
    papel: 'rol_cli_admin',
    org: EMPRESAS[0].id,
    area: 'CENTRAL',
    rota: ROTA_CENTRAL,
  },
  // Colega da mesma empresa: a caixa dele não pode aparecer na da Ana.
  {
    rotulo: 'colega',
    usuario: `usr_${MARCA}_colega`,
    nome: 'Caio (Alfa)',
    email: `caio.${MARCA}@alfa.test`,
    escopo: 'CLIENTE',
    papel: 'rol_cli_financeiro',
    org: EMPRESAS[0].id,
    area: 'CENTRAL',
    rota: ROTA_CENTRAL,
  },
  // Pessoa da outra empresa: a caixa dela também não.
  {
    rotulo: 'outra',
    usuario: `usr_${MARCA}_outra`,
    nome: 'Bia (Beta)',
    email: `bia.${MARCA}@beta.test`,
    escopo: 'CLIENTE',
    papel: 'rol_cli_admin',
    org: EMPRESAS[1].id,
    area: 'CENTRAL',
    rota: ROTA_CENTRAL,
  },
];

const TITULO_DO_COLEGA = 'Aviso endereçado ao colega da mesma empresa';
const TITULO_DA_OUTRA = 'Aviso endereçado a outra empresa';

function limpar(tentativas = 6) {
  for (let i = 0; i < tentativas; i += 1) {
    try {
      db.run('SELECT 1');
      break;
    } catch {
      const fim = Date.now() + 200;
      while (Date.now() < fim) {
        /* espera */
      }
    }
  }

  for (const c of CONTAS) {
    db.run(
      'DELETE FROM notificacao_envios WHERE destinatario_user_id = ?',
      [c.usuario],
    );
    db.run('DELETE FROM notificacoes WHERE destinatario_user_id = ?', [c.usuario]);
    db.run('DELETE FROM notificacao_preferencias WHERE user_id = ?', [c.usuario]);
    db.run('DELETE FROM audit_log WHERE ator_user_id = ?', [c.usuario]);
    db.run('DELETE FROM sessions WHERE user_id = ?', [c.usuario]);
    db.run('DELETE FROM memberships WHERE user_id = ?', [c.usuario]);
    db.run('DELETE FROM users WHERE id = ?', [c.usuario]);
  }
  for (const e of EMPRESAS) {
    db.run('DELETE FROM notificacao_envios WHERE organization_id = ?', [e.id]);
    db.run('DELETE FROM notificacoes WHERE organization_id = ?', [e.id]);
    db.run('DELETE FROM audit_log WHERE organization_id = ?', [e.id]);
    db.run('DELETE FROM organizations WHERE id = ?', [e.id]);
  }
}

function criarMassa() {
  limpar();

  for (const e of EMPRESAS) {
    db.run(
      // Sem `status`: a empresa nasce PROSPECT, e mudar isso é só por
      // `organization_status_transicoes` (regra da 012). A massa não precisa de
      // empresa ativa — a caixa de notificações não olha o estado da empresa.
      `INSERT INTO organizations (id, razao_social, cnpj, criado_em, atualizado_em)
       VALUES (?, ?, ?, ?, ?)`,
      [e.id, e.razao, e.cnpj, ts, ts],
    );
  }

  for (const c of CONTAS) {
    db.run(
      `INSERT INTO users (id, escopo, nome, email, senha_hash, telefone, criado_em, atualizado_em)
       VALUES (?, ?, ?, ?, 'h', '41999990000', ?, ?)`,
      [c.usuario, c.escopo, c.nome, c.email, ts, ts],
    );
    db.run(
      `INSERT INTO memberships (id, user_id, organization_id, role_id, principal, criado_em, atualizado_em)
       VALUES (?, ?, ?, ?, 1, ?, ?)`,
      [`mem_${c.usuario}`, c.usuario, c.org, c.papel, ts, ts],
    );
  }

  const minuto = (n) => new Date(Date.parse(ts) - n * 60_000);
  const cliente = CONTAS[1];

  // O pior caso: título no limite da coluna, corpo no limite, sem espaço.
  notificar(
    db,
    {
      tipo: 'fatura.vencida',
      organizationId: EMPRESAS[0].id,
      destinatarioUserId: cliente.usuario,
      titulo: TITULO_LONGO,
      corpo: CORPO_LONGO,
      caminho: '/central/cobranca',
    },
    minuto(1),
  );

  // Um aviso com histórico de envio que falhou: o motivo tem de aparecer.
  const comFalha = notificar(
    db,
    {
      tipo: 'contrato.aguardando_aceite',
      organizationId: EMPRESAS[0].id,
      destinatarioUserId: cliente.usuario,
      titulo: 'Contrato 2026/014 aguardando o seu aceite',
      corpo: 'O contrato está disponível na área de contratos e aguarda aceite.',
      caminho: '/central/contratos',
    },
    minuto(2),
  );
  db.run(
    `INSERT INTO notificacao_envios (
       id, notificacao_id, organization_id, destinatario_user_id, canal, destino,
       etiqueta, status, motivo_falha, chave_idempotencia, criado_em, atualizado_em
     ) VALUES (?, ?, ?, ?, 'EMAIL', ?, 'notificacao.contrato.aguardando_aceite',
               'FALHOU', 'caixa de entrada do destinatário recusou a mensagem', ?, ?, ?)`,
    [
      `nev_${MARCA}_falha`,
      comFalha.id,
      EMPRESAS[0].id,
      cliente.usuario,
      cliente.email,
      `notificacao:${comFalha.id}:EMAIL`,
      ts,
      ts,
    ],
  );

  // Um aviso já enviado, para o histórico ter o caso bom ao lado do ruim.
  const enviado = notificar(
    db,
    {
      tipo: 'documento.vencendo',
      organizationId: EMPRESAS[0].id,
      destinatarioUserId: cliente.usuario,
      titulo: 'Contrato social vence em 15 dias',
      corpo: 'O documento aprovado em janeiro vence no dia 15 do mês que vem.',
      caminho: '/central/documentos',
    },
    minuto(3),
  );
  db.run(
    `INSERT INTO notificacao_envios (
       id, notificacao_id, organization_id, destinatario_user_id, canal, destino,
       etiqueta, status, adaptador, envio_id, chave_idempotencia,
       criado_em, atualizado_em, enviado_em
     ) VALUES (?, ?, ?, ?, 'EMAIL', ?, 'notificacao.documento.vencendo',
               'ENVIADO', 'dev', ?, ?, ?, ?, ?)`,
    [
      `nev_${MARCA}_ok`,
      enviado.id,
      EMPRESAS[0].id,
      cliente.usuario,
      cliente.email,
      `eml_${MARCA}`,
      `notificacao:${enviado.id}:EMAIL`,
      ts,
      ts,
      ts,
    ],
  );

  // O que não pode aparecer na caixa da Ana.
  notificar(
    db,
    {
      tipo: 'fatura.vencida',
      organizationId: EMPRESAS[0].id,
      destinatarioUserId: CONTAS[2].usuario,
      titulo: TITULO_DO_COLEGA,
      corpo: 'Este aviso é de outra pessoa da mesma empresa.',
    },
    minuto(4),
  );
  notificar(
    db,
    {
      tipo: 'fatura.vencida',
      organizationId: EMPRESAS[1].id,
      destinatarioUserId: CONTAS[3].usuario,
      titulo: TITULO_DA_OUTRA,
      corpo: 'Este aviso é de outra empresa.',
    },
    minuto(5),
  );

  // Volume, para a segunda página (a caixa pagina de 20 em 20).
  for (let i = 0; i < 24; i += 1) {
    notificar(
      db,
      {
        tipo: 'chamado.respondido',
        organizationId: EMPRESAS[0].id,
        destinatarioUserId: cliente.usuario,
        titulo: `Resposta no chamado 2026-${String(i).padStart(4, '0')}`,
        corpo: 'A equipe da Flex respondeu o seu chamado.',
        caminho: '/central/suporte',
      },
      minuto(10 + i),
    );
  }

  // A caixa do Painel: aviso interno da Flex, sem empresa.
  notificar(
    db,
    {
      tipo: 'chamado.novo',
      destinatarioUserId: CONTAS[0].usuario,
      titulo: 'Chamado novo na fila',
      corpo: 'Um cliente abriu um chamado de prioridade alta.',
      caminho: '/admin/suporte',
    },
    minuto(6),
  );
  notificar(
    db,
    {
      tipo: 'pagamento.falhou',
      destinatarioUserId: CONTAS[0].usuario,
      titulo: 'Cobrança recusada pelo gateway',
      corpo: 'A tentativa de cobrança da fatura 2026-11 foi recusada.',
      caminho: '/admin/financeiro',
    },
    minuto(7),
  );
}

// ---------------------------------------------------------------------------
// Navegador
// ---------------------------------------------------------------------------

function cookiesDe(conta) {
  const { sessao, token } = criarSessao(
    db,
    { userId: conta.usuario, escopo: conta.escopo, organizationId: conta.org },
    new Date(),
  );
  return {
    sessao: token,
    nomeSessao: NOME_COOKIE[conta.escopo],
    csrf: {
      nome: nomeCookieCsrf(conta.area, sessao.id),
      valor: gerarTokenCsrf(vinculoDe(conta.area, sessao.id)),
    },
  };
}

const nav = await abrirNavegador(9377);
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
  const cortados = [...principal.querySelectorAll('td, th, dd, dt, p, h1, h2, h3, span, label, legend, li')]
    .filter(visivel)
    .filter((el) => {
      const s = getComputedStyle(el);
      if (s.overflowX === 'auto' || s.overflowX === 'scroll') return false;
      if (s.textOverflow === 'ellipsis') return false;
      if (s.webkitLineClamp && s.webkitLineClamp !== 'none') return false;
      if (el.closest('.sr-only') || el.clientWidth <= 4) return false;
      if (el.tagName === 'OPTION') return false;
      return el.scrollWidth > el.clientWidth + 2;
    })
    .map((el) => el.tagName + ':' + texto(el).slice(0, 40));
  const sino = document.querySelector('header a[aria-label^="Notificações"]');
  return JSON.stringify({
    h1: texto(principal.querySelector('h1')),
    tituloDaAba: document.title,
    sino: sino ? { rotulo: sino.getAttribute('aria-label'), numero: texto(sino) } : null,
    // Só a lista de avisos: na mesma tela há a lista de envios dentro de cada
    // linha e a de preferências abaixo, e um \`ul > li\` solto contava as três.
    avisos: [...principal.querySelectorAll('ul[aria-label="Avisos"] > li')]
      .filter(visivel)
      .map(texto),
    botoes: [...principal.querySelectorAll('button')].filter(visivel).map(texto),
    caixas: [...principal.querySelectorAll('input[type=checkbox]')].map((el) => ({
      valor: el.getAttribute('value'),
      marcada: el.checked,
      travada: el.disabled,
    })),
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

/** Rotas que existem nesta fase. Link para fora delas é promessa quebrada. */
const ROTAS_PERMITIDAS = [
  '/admin',
  '/admin/dashboard',
  '/admin/interessados',
  '/admin/funil',
  '/admin/clientes',
  '/admin/financeiro',
  '/admin/infraestrutura',
  '/admin/implantacao',
  '/admin/releases',
  '/admin/suporte',
  '/admin/auditoria',
  '/admin/configuracoes/documentos',
  '/admin/login',
  ROTA_PAINEL,
  '/central',
  '/central/minha-empresa',
  '/central/cadastro',
  '/central/documentos',
  '/central/contratos',
  '/central/cobranca',
  '/central/pagamentos',
  '/central/contatos',
  '/central/usuarios',
  '/central/infraestrutura',
  '/central/suporte',
  '/central/ajuda',
  '/central/acesso',
  '/central/seguranca',
  '/central/login',
  ROTA_CENTRAL,
];

const esperar = (ms) => new Promise((r) => setTimeout(r, ms));

let larguraEsperada = 0;

async function ajustar(largura, altura, movel) {
  larguraEsperada = largura;
  for (let tentativa = 1; tentativa <= 3; tentativa += 1) {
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
  if (larguraEsperada > 0 && janela !== larguraEsperada) {
    problemas.push(
      `${nome}: medido a ${janela} px, e a largura pedida era ${larguraEsperada} px` +
        ` — mais largos que a janela: ${JSON.stringify(m.largos)}`,
    );
  }
  const arquivo = await aba.capturar(`${DESTINO}/${nome}.png`, true);
  if (larguraEsperada > 0) {
    await aba.tamanho(larguraEsperada, janela >= 768 ? 900 : 844, janela < 768);
  }
  console.log(
    `${nome} | h1="${m.h1}" | avisos=${m.avisos.length} | sino=${
      m.sino ? m.sino.numero || '0' : 'ausente'
    } | largura=${rolagem}/${janela} | ${arquivo}`,
  );
  if (rolagem > janela + 1) {
    problemas.push(`${nome}: a página rola na horizontal (${rolagem} > ${janela})`);
  }
  if (m.cortados.length > 0) {
    problemas.push(`${nome}: conteúdo cortado sem rolagem própria em ${JSON.stringify(m.cortados)}`);
  }
  for (const link of m.links) {
    if (!ROTAS_PERMITIDAS.includes(link.href)) {
      problemas.push(`${nome}: link "${link.rotulo}" leva a ${link.href}, que não existe`);
    }
  }
  if (m.corpoTexto.includes(TITULO_DO_COLEGA)) {
    problemas.push(`${nome}: o aviso de outra pessoa da mesma empresa apareceu`);
  }
  if (m.corpoTexto.includes(TITULO_DA_OUTRA) || m.corpoTexto.includes('Beta Leilões')) {
    problemas.push(`${nome}: dado de outra empresa apareceu`);
  }
  return m;
}

async function entrar(conta) {
  const cookies = cookiesDe(conta);
  await aba.cookie(cookies.nomeSessao, cookies.sessao);
  await aba.cookie(cookies.csrf.nome, cookies.csrf.valor);
}

/** Clica o primeiro botão cujo texto casa, e espera a tela voltar. */
async function clicar(padrao, espera = 1800) {
  const resultado = await aba.avaliar(`(() => {
    const botao = [...document.querySelectorAll('main button')]
      .find((b) => /${padrao}/i.test(b.textContent) && !b.disabled);
    if (!botao) return 'sem botão';
    const form = botao.closest('form');
    if (!form) return 'botão fora de formulário';
    form.requestSubmit(botao);
    return 'enviado';
  })()`);
  await esperar(espera);
  return resultado;
}

try {
  criarMassa();

  // -------------------------------------------------------------------------
  // A caixa da Central, nas três larguras
  // -------------------------------------------------------------------------
  const cliente = CONTAS[1];
  await entrar(cliente);

  for (const [rotulo, largura, altura, movel] of LARGURAS) {
    await ajustar(largura, altura, movel);
    const m = await medir(`7-7-central-${rotulo}`, `${BASE}${ROTA_CENTRAL}`);

    if (!/^Notificações$/.test(m.h1)) {
      problemas.push(`central ${rotulo}: o h1 é "${m.h1}"`);
    }
    if (m.avisos.length === 0) {
      problemas.push(`central ${rotulo}: a caixa não listou nenhum aviso`);
    }
    if (!m.sino) {
      problemas.push(`central ${rotulo}: o sino não está no cabeçalho`);
    } else if (!/27 não lidas/.test(m.sino.rotulo)) {
      problemas.push(
        `central ${rotulo}: o sino anuncia "${m.sino.rotulo}", e a massa tem 27 não lidas`,
      );
    }
    if (!/Não lidas \(27\)/.test(m.corpoTexto)) {
      problemas.push(`central ${rotulo}: o filtro não diz quantas não lidas há`);
    }
    if (!/falhou em/.test(m.corpoTexto) || !/recusou a mensagem/.test(m.corpoTexto)) {
      problemas.push(`central ${rotulo}: o histórico não mostra a falha de envio com o motivo`);
    }
    if (!/enviado em/.test(m.corpoTexto)) {
      problemas.push(`central ${rotulo}: o histórico não mostra o envio que deu certo`);
    }
    // A caixa de e-mail de tipo essencial vem marcada e travada. Só tipo que
    // algum módulo emite aparece na tela (D-408), e o essencial dos emitidos
    // na Central é o contrato a vencer.
    const essencial = m.caixas.find((c) => c.valor === 'contrato.vencendo:EMAIL');
    if (!essencial) {
      problemas.push(`central ${rotulo}: falta a preferência de e-mail de contrato a vencer`);
    } else if (!essencial.marcada || !essencial.travada) {
      problemas.push(
        `central ${rotulo}: o e-mail essencial deveria vir marcado e travado (marcada=${essencial.marcada}, travada=${essencial.travada})`,
      );
    }
    const opcional = m.caixas.find((c) => c.valor === 'documento.vencendo:EMAIL');
    if (!opcional || opcional.travada) {
      problemas.push(`central ${rotulo}: a preferência opcional deveria ser editável`);
    }
  }

  // -------------------------------------------------------------------------
  // Filtro, paginação e vazio
  // -------------------------------------------------------------------------
  await ajustar(1440, 900, false);

  const porTipo = await medir(
    '7-7-central-filtro-1440',
    `${BASE}${ROTA_CENTRAL}?tipo=fatura.vencida`,
  );
  if (porTipo.avisos.length !== 1) {
    problemas.push(`filtro por tipo: ${porTipo.avisos.length} avisos, e a massa tem 1`);
  }
  if (!porTipo.corpoTexto.includes(TITULO_LONGO.slice(0, 40))) {
    problemas.push('filtro por tipo: o aviso de fatura vencida não apareceu');
  }

  const pagina2 = await medir('7-7-central-pagina-2-1440', `${BASE}${ROTA_CENTRAL}?pagina=2`);
  if (pagina2.avisos.length === 0) {
    problemas.push('paginação: a página 2 está vazia');
  }
  if (!/Página 2 de/.test(pagina2.corpoTexto)) {
    problemas.push('paginação: a tela não diz em que página está');
  }

  // -------------------------------------------------------------------------
  // Marcar como lida, e marcar todas
  // -------------------------------------------------------------------------
  const antesDeMarcar = await medir('7-7-central-antes-1440', `${BASE}${ROTA_CENTRAL}`);
  const resultadoUma = await clicar('Marcar como lida');
  if (resultadoUma !== 'enviado') {
    problemas.push(`marcar uma: ${resultadoUma}`);
  }
  const depoisDeUma = await medir('7-7-central-uma-lida-1440', `${BASE}${ROTA_CENTRAL}`);
  if (depoisDeUma.sino?.rotulo === antesDeMarcar.sino?.rotulo) {
    problemas.push(
      `marcar uma: o sino continua em "${depoisDeUma.sino?.rotulo}" depois da marcação`,
    );
  }
  if (!/26 não lidas/.test(depoisDeUma.sino?.rotulo ?? '')) {
    problemas.push(`marcar uma: o sino anuncia "${depoisDeUma.sino?.rotulo}", e deveria ser 26`);
  }
  if (!/lida em/.test(depoisDeUma.corpoTexto)) {
    problemas.push('marcar uma: a linha lida não mostra quando foi lida');
  }

  const resultadoTodas = await clicar('Marcar todas como lidas');
  if (resultadoTodas !== 'enviado') {
    problemas.push(`marcar todas: ${resultadoTodas}`);
  }
  const depoisDeTodas = await medir('7-7-central-todas-lidas-1440', `${BASE}${ROTA_CENTRAL}`);
  if (!/nenhuma não lida/.test(depoisDeTodas.sino?.rotulo ?? '')) {
    problemas.push(
      `marcar todas: o sino anuncia "${depoisDeTodas.sino?.rotulo}" com tudo lido`,
    );
  }
  if (!/Não lidas \(0\)/.test(depoisDeTodas.corpoTexto)) {
    problemas.push('marcar todas: o filtro não voltou a zero');
  }

  // O vazio com filtro: "nenhum aviso neste recorte", e não lista muda.
  const vazio = await medir(
    '7-7-central-vazio-1440',
    `${BASE}${ROTA_CENTRAL}?situacao=nao_lidas`,
  );
  if (!/Nenhum aviso neste recorte/.test(vazio.corpoTexto)) {
    problemas.push('estado vazio: a tela não diz que o recorte não tem aviso');
  }

  await ajustar(320, 700, true);
  await medir('7-7-central-vazio-320', `${BASE}${ROTA_CENTRAL}?situacao=nao_lidas`);

  // -------------------------------------------------------------------------
  // Preferências: gravar e conferir que a trilha registrou
  // -------------------------------------------------------------------------
  await ajustar(1440, 900, false);
  await medir('7-7-central-preferencias-1440', `${BASE}${ROTA_CENTRAL}`);
  const desmarcou = await aba.avaliar(`(() => {
    // type=checkbox no seletor: o campo oculto "presentes" tem o mesmo
    // valor e vem antes no DOM, e sem isso o clique caía nele.
    const caixa = document.querySelector(
      'main input[type=checkbox][value="documento.vencendo:EMAIL"]',
    );
    if (!caixa) return 'sem caixa';
    if (caixa.checked) caixa.click();
    const form = caixa.closest('form');
    form.requestSubmit(form.querySelector('button[type=submit]'));
    return 'enviado';
  })()`);
  await esperar(2000);
  if (desmarcou !== 'enviado') {
    problemas.push(`preferências: ${desmarcou}`);
  }
  const gravado = db.one(
    'SELECT ativo FROM notificacao_preferencias WHERE user_id = ? AND tipo = ? AND canal = ?',
    [cliente.usuario, 'documento.vencendo', 'EMAIL'],
  );
  if (!gravado || gravado.ativo !== 0) {
    problemas.push('preferências: a escolha não foi gravada como desligada');
  }
  const trilha = db.query(
    'SELECT campo FROM audit_log WHERE acao = ? AND ator_user_id = ?',
    ['notificacao.preferencia.alterada', cliente.usuario],
  );
  if (trilha.length === 0) {
    problemas.push('preferências: a mudança não foi registrada na trilha de auditoria');
  }
  const depoisDeGravar = await medir(
    '7-7-central-preferencias-gravada-1440',
    `${BASE}${ROTA_CENTRAL}`,
  );
  const desligada = depoisDeGravar.caixas.find((c) => c.valor === 'documento.vencendo:EMAIL');
  if (!desligada || desligada.marcada) {
    problemas.push('preferências: a tela não voltou com a caixa desligada');
  }

  // -------------------------------------------------------------------------
  // A caixa do Painel, nas três larguras
  // -------------------------------------------------------------------------
  await entrar(CONTAS[0]);
  for (const [rotulo, largura, altura, movel] of LARGURAS) {
    await ajustar(largura, altura, movel);
    const m = await medir(`7-7-painel-${rotulo}`, `${BASE}${ROTA_PAINEL}`);

    if (!/^Notificações$/.test(m.h1)) {
      problemas.push(`painel ${rotulo}: o h1 é "${m.h1}"`);
    }
    if (m.avisos.length === 0) {
      problemas.push(`painel ${rotulo}: a caixa interna não listou nenhum aviso`);
    }
    if (!/Chamado novo na fila/.test(m.corpoTexto)) {
      problemas.push(`painel ${rotulo}: o aviso interno da Flex não apareceu`);
    }
    if (!m.sino || !/2 não lidas/.test(m.sino.rotulo)) {
      problemas.push(
        `painel ${rotulo}: o sino anuncia "${m.sino?.rotulo}", e a massa tem 2 não lidas`,
      );
    }
    // Tipo da Central não entra nas preferências do Painel, e vice-versa.
    if (m.caixas.some((c) => String(c.valor).startsWith('fatura.vencida:'))) {
      problemas.push(`painel ${rotulo}: preferência de tipo da Central apareceu no Painel`);
    }
    if (!m.caixas.some((c) => c.valor === 'chamado.sem_resposta:EMAIL')) {
      problemas.push(`painel ${rotulo}: falta a preferência de chamado sem resposta`);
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
console.log('\nSem problemas: centro de notificações verificado em 1440, 390 e 320 px.');
