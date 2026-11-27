/**
 * Verificação no navegador do pedido de alteração de dado sensível
 * (tarefa 4.4, seção 5.2).
 *
 *     CHROMIUM_BIN=<chromium> node tests/navegador/pedido-alteracao.mjs
 *
 * Um comando, duas telas, três larguras, e o fluxo inteiro na ordem em que as
 * duas pessoas o fazem:
 *
 *  1. a empresa abre "Minha empresa", pede a alteração da razão social e vê o
 *     pedido em análise;
 *  2. a equipe abre a ficha do cliente, lê a justificativa, tenta recusar sem
 *     motivo (e é barrada no campo), escreve o motivo e recusa;
 *  3. a empresa lê a recusa e o motivo na Central;
 *  4. a empresa pede de novo, a equipe aprova, e **a ficha muda** — conferido
 *     no banco, junto com a linha de trilha com valor anterior e valor novo.
 *
 * Falha quando o console tem erro, quando a página rola na horizontal, quando a
 * recusa sem motivo passa, quando a aprovação não aplica o valor ou não audita,
 * ou quando alguma tela afirma algo que o banco desmente.
 *
 * A massa é própria, criada e removida por este script.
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
const DESTINO = process.argv[2] ?? 'docs/relatorios/capturas/fase-4';
const ROTA_CENTRAL = '/central/minha-empresa';
const db = abrirBanco('var/flex-dev.sqlite');
const ts = new Date().toISOString();

const ORG = 'org_verif44';
const USUARIO_CLIENTE = 'usr_verif44_cli';
const USUARIO_FLEX = 'usr_verif44_flex';
const RAZAO_ORIGINAL = 'Verificação 4.4 Leilões e Gestão Patrimonial Ltda';
const RAZAO_PEDIDA =
  'Companhia Nacional de Leilões Judiciais e Patrimoniais do Vale do Rio Grande S.A.';
const JUSTIFICATIVA =
  'Transformação em sociedade anônima aprovada em assembleia geral extraordinária, com ' +
  'arquivamento na Junta Comercial do Paraná sob o número 20260001234.';
const MOTIVO_RECUSA =
  'Falta a certidão simplificada da Junta Comercial com a razão social nova. Envie o documento ' +
  'pela Central e peça a alteração outra vez.';
const ROTA_FICHA = `/admin/clientes/${ORG}`;

function limpar() {
  db.run('DELETE FROM solicitacoes_cadastrais WHERE organization_id = ?', [ORG]);
  db.run('DELETE FROM leads WHERE organization_id = ?', [ORG]);
  for (const usuario of [USUARIO_CLIENTE, USUARIO_FLEX]) {
    db.run('DELETE FROM sessions WHERE user_id = ?', [usuario]);
    db.run('DELETE FROM memberships WHERE user_id = ?', [usuario]);
    db.run('DELETE FROM users WHERE id = ?', [usuario]);
  }
  db.run('DELETE FROM organizations WHERE id = ?', [ORG]);
}

function criarMassa() {
  limpar();
  db.run(
    `INSERT INTO organizations (id, razao_social, nome_fantasia, cnpj, status, status_em,
                                cliente_desde, cep, logradouro, numero, bairro, cidade, uf,
                                email_geral, telefone_geral,
                                representante_nome, representante_cargo, criado_em, atualizado_em)
     VALUES (?, ?, 'Verificação 4.4', '44222333000181', 'PROSPECT', ?, ?, '80010010',
             'Rua XV de Novembro', '1000', 'Centro', 'Curitiba', 'PR',
             'verif44@empresa.test', '4133334444', 'Ana Representante',
             'Sócia-administradora', ?, ?)`,
    [ORG, RAZAO_ORIGINAL, ts, ts, ts, ts],
  );
  db.run(
    `INSERT INTO users (id, escopo, nome, email, senha_hash, email_confirmado_em,
                        criado_em, atualizado_em)
     VALUES (?, 'CLIENTE', 'Ana Administradora', 'verif44@cliente.test', 'nao-usada', ?, ?, ?),
            (?, 'FLEX', 'Caio da Equipe Flex', 'verif44@flex.test', 'nao-usada', ?, ?, ?)`,
    [USUARIO_CLIENTE, ts, ts, ts, USUARIO_FLEX, ts, ts, ts],
  );
  db.run(
    `INSERT INTO memberships (id, user_id, organization_id, role_id, principal,
                              criado_em, atualizado_em)
     VALUES (?, ?, ?, 'rol_cli_admin', 1, ?, ?),
            (?, ?, NULL, 'rol_admin_master', 1, ?, ?)`,
    [
      `mem_${USUARIO_CLIENTE}`,
      USUARIO_CLIENTE,
      ORG,
      ts,
      ts,
      `mem_${USUARIO_FLEX}`,
      USUARIO_FLEX,
      ts,
      ts,
    ],
  );
  // Cadastro enviado: sem ele a tela da Central fica em modo "edite no
  // cadastro", que é outro desenho (verificado em minha-empresa.mjs).
  db.run(
    `INSERT INTO leads (id, organization_id, status, status_em, razao_social, cnpj,
                        criado_em, atualizado_em, enviado_em, protocolo)
     VALUES ('lead_verif44', ?, 'GANHO', ?, ?, '44222333000181', ?, ?, ?, 'FX-2026-00004401')`,
    [ORG, ts, RAZAO_ORIGINAL, ts, ts, ts],
  );
}

try {
  criarMassa();
} catch (erro) {
  limpar();
  throw erro;
}

/** Sessão mais o par cookie/token de CSRF, como o login os emite. */
function cookiesDe(usuario, escopo, organizationId, area) {
  const { sessao, token } = criarSessao(
    db,
    { userId: usuario, escopo, organizationId },
    new Date(),
  );
  return {
    sessao: token,
    csrf: {
      nome: nomeCookieCsrf(area, sessao.id),
      valor: gerarTokenCsrf(vinculoDe(area, sessao.id)),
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
  const principal = (document.querySelector('main#conteudo') ?? document.querySelector('main'));
  const texto = (el) => (el ? el.textContent.replace(/\\s+/g, ' ').trim() : '');
  return JSON.stringify({
    secoes: [...principal.querySelectorAll('h2, h3')].map(texto),
    campos: [...principal.querySelectorAll('input:not([type=hidden]), select, textarea')]
      .filter(visivel)
      .map((el) => el.getAttribute('name')),
    botoes: [...principal.querySelectorAll('button')].filter(visivel).map(texto),
    avisos: [...principal.querySelectorAll('[role=status], [role=alert]')].filter(visivel).map(texto),
    errosDeCampo: [...principal.querySelectorAll('[aria-invalid="true"]')].map((el) =>
      el.getAttribute('name'),
    ),
    corpoTexto: texto(principal),
  });
})()`;

function escrever(nome, valor) {
  return `(() => {
    const el = (document.querySelector('main#conteudo') ?? document.querySelector('main')).querySelector('[name="${nome}"]');
    if (!el) return 'sem campo ${nome}';
    const proto = el instanceof HTMLSelectElement
      ? HTMLSelectElement.prototype
      : el instanceof HTMLTextAreaElement
        ? HTMLTextAreaElement.prototype
        : HTMLInputElement.prototype;
    Object.getOwnPropertyDescriptor(proto, 'value').set.call(el, ${JSON.stringify(valor)});
    el.dispatchEvent(new Event('input', { bubbles: true }));
    el.dispatchEvent(new Event('change', { bubbles: true }));
    return 'ok';
  })()`;
}

/** Clica no botão cujo texto casa, dentro do conteúdo. */
function clicar(rotulo) {
  return `(() => {
    const alvo = [...(document.querySelector('main#conteudo') ?? document.querySelector('main')).querySelectorAll('button')].find((b) =>
      b.textContent.replace(/\\s+/g, ' ').trim().startsWith(${JSON.stringify(rotulo)}),
    );
    if (!alvo) return 'sem botão ${rotulo}';
    alvo.click();
    return 'ok';
  })()`;
}

/** Envia o formulário que contém o campo dado, pelo botão de rótulo dado. */
function enviar(campo, rotuloDoBotao) {
  return `(() => {
    const el = (document.querySelector('main#conteudo') ?? document.querySelector('main')).querySelector('[name="${campo}"]');
    if (!el) return 'sem campo ${campo}';
    const form = el.closest('form');
    const botao = [...form.querySelectorAll('button[type=submit]')].find((b) =>
      b.textContent.replace(/\\s+/g, ' ').trim().startsWith(${JSON.stringify(rotuloDoBotao)}),
    );
    if (!botao) return 'sem botão ${rotuloDoBotao}';
    form.requestSubmit(botao);
    return 'enviado';
  })()`;
}

const esperar = (ms) => new Promise((r) => setTimeout(r, ms));

async function usarCentral() {
  const c = cookiesDe(USUARIO_CLIENTE, 'CLIENTE', ORG, 'CENTRAL');
  await aba.cookie(NOME_COOKIE.CLIENTE, c.sessao, '/central');
  await aba.cookie(c.csrf.nome, c.csrf.valor, '/');
}

async function usarPainel() {
  const c = cookiesDe(USUARIO_FLEX, 'FLEX', null, 'PAINEL');
  await aba.cookie(NOME_COOKIE.FLEX, c.sessao, '/admin');
  await aba.cookie(c.csrf.nome, c.csrf.valor, '/');
}

/** Pede a alteração da razão social pela Central. Devolve a medição depois. */
async function pedirPelaCentral(valor) {
  await aba.tamanho(1440, 900, false);
  await aba.ir(`${BASE}${ROTA_CENTRAL}`, 1600);
  await aba.avaliar(clicar('Pedir alteração'));
  await esperar(500);
  await aba.avaliar(escrever('campoSensivel', 'razao_social'));
  await aba.avaliar(escrever('valorPedido', valor));
  await aba.avaliar(escrever('justificativa', JUSTIFICATIVA));
  await aba.avaliar(enviar('valorPedido', 'Enviar pedido'));
  await esperar(2500);
  return JSON.parse(await aba.avaliar(MEDIR));
}

function pedidoNoBanco() {
  return db.one(
    `SELECT id, status, valor_anterior, valor_solicitado, motivo_decisao
       FROM solicitacoes_cadastrais WHERE organization_id = ?
      ORDER BY solicitado_em DESC, id DESC LIMIT 1`,
    [ORG],
  );
}

function razaoNoBanco() {
  return db.one('SELECT razao_social FROM organizations WHERE id = ?', [ORG])?.razao_social;
}

try {
  // -----------------------------------------------------------------------
  // 1. A empresa pede.
  // -----------------------------------------------------------------------
  await usarCentral();
  const depoisDoPedido = await pedirPelaCentral(RAZAO_PEDIDA);
  await aba.capturar(`${DESTINO}/4-4-central-pedido-enviado-1440.png`, true);

  if (!depoisDoPedido.avisos.some((a) => /Pedido enviado/i.test(a))) {
    problemas.push(`central: a tela não confirmou o pedido (${JSON.stringify(depoisDoPedido.avisos)})`);
  }
  if (!/Em análise/i.test(depoisDoPedido.corpoTexto)) {
    problemas.push('central: o pedido não aparece como em análise');
  }
  const pedido1 = pedidoNoBanco();
  if (pedido1?.status !== 'PENDENTE') {
    problemas.push(`central: o pedido ficou com status ${pedido1?.status}`);
  }
  if (razaoNoBanco() !== RAZAO_ORIGINAL) {
    problemas.push('central: pedir alterou a ficha, e não deveria');
  }

  // A Central em três larguras, com pedido pendente e o formulário aberto.
  for (const [rotulo, largura, altura, celular] of LARGURAS) {
    const nome = `4-4-central-${rotulo}`;
    await aba.tamanho(largura, altura, celular);
    await aba.ir(`${BASE}${ROTA_CENTRAL}`, 1600);
    await aba.avaliar(clicar('Pedir alteração'));
    await esperar(300);
    const rolagem = await aba.avaliar('document.documentElement.scrollWidth');
    const janela = await aba.avaliar('window.innerWidth');
    const m = JSON.parse(await aba.avaliar(MEDIR));
    const arquivo = await aba.capturar(`${DESTINO}/${nome}.png`, true);
    console.log(`${nome} | campos=${m.campos.length} | largura=${rolagem}/${janela} | ${arquivo}`);
    if (rolagem > janela + 1) {
      problemas.push(`${nome}: a página rola na horizontal (${rolagem} > ${janela})`);
    }
    for (const campo of ['campoSensivel', 'valorPedido', 'justificativa']) {
      if (!m.campos.includes(campo)) problemas.push(`${nome}: o formulário não traz ${campo}`);
    }
    if (!m.botoes.some((b) => /Cancelar pedido/i.test(b))) {
      problemas.push(`${nome}: o pedido pendente não oferece cancelamento`);
    }
  }

  // -----------------------------------------------------------------------
  // 2. A equipe tenta recusar sem motivo e depois recusa com motivo.
  // -----------------------------------------------------------------------
  await usarPainel();
  for (const [rotulo, largura, altura, celular] of LARGURAS) {
    const nome = `4-4-painel-${rotulo}`;
    await aba.tamanho(largura, altura, celular);
    await aba.ir(`${BASE}${ROTA_FICHA}`, 1800);
    const rolagem = await aba.avaliar('document.documentElement.scrollWidth');
    const janela = await aba.avaliar('window.innerWidth');
    const m = JSON.parse(await aba.avaliar(MEDIR));
    const arquivo = await aba.capturar(`${DESTINO}/${nome}.png`, true);
    console.log(`${nome} | botoes=${m.botoes.length} | largura=${rolagem}/${janela} | ${arquivo}`);
    if (rolagem > janela + 1) {
      problemas.push(`${nome}: a página rola na horizontal (${rolagem} > ${janela})`);
    }
    if (!m.secoes.some((s) => /Pedidos de alteração cadastral/i.test(s))) {
      problemas.push(`${nome}: o bloco de pedidos não aparece na ficha`);
    }
    if (!m.corpoTexto.includes('Junta Comercial do Paraná')) {
      problemas.push(`${nome}: a justificativa da empresa não aparece`);
    }
    if (!m.corpoTexto.includes(RAZAO_PEDIDA)) {
      problemas.push(`${nome}: o valor pedido não aparece`);
    }
    if (!m.botoes.some((b) => /Aprovar e aplicar/i.test(b))) {
      problemas.push(`${nome}: a ficha não oferece a aprovação`);
    }
  }

  await aba.tamanho(1440, 900, false);
  await aba.ir(`${BASE}${ROTA_FICHA}`, 1800);
  await aba.avaliar(enviar('motivoDecisao', 'Recusar'));
  await esperar(2500);
  const semMotivo = JSON.parse(await aba.avaliar(MEDIR));
  await aba.capturar(`${DESTINO}/4-4-painel-recusa-sem-motivo-1440.png`, true);
  if (!semMotivo.errosDeCampo.includes('motivoDecisao')) {
    problemas.push('painel: a recusa sem motivo passou sem marcar o campo');
  }
  if (pedidoNoBanco()?.status !== 'PENDENTE') {
    problemas.push('painel: a recusa sem motivo gravou a decisão');
  }

  await aba.avaliar(escrever('motivoDecisao', MOTIVO_RECUSA));
  await aba.avaliar(enviar('motivoDecisao', 'Recusar'));
  await esperar(3000);
  const recusado = JSON.parse(await aba.avaliar(MEDIR));
  await aba.capturar(`${DESTINO}/4-4-painel-recusado-1440.png`, true);
  if (!recusado.avisos.some((a) => /Pedido recusado/i.test(a))) {
    problemas.push(`painel: a recusa não foi confirmada (${JSON.stringify(recusado.avisos)})`);
  }
  const pedidoRecusado = pedidoNoBanco();
  if (pedidoRecusado?.status !== 'RECUSADA') {
    problemas.push(`painel: o pedido ficou com status ${pedidoRecusado?.status}`);
  }
  if (razaoNoBanco() !== RAZAO_ORIGINAL) {
    problemas.push('painel: a recusa alterou a ficha');
  }

  // -----------------------------------------------------------------------
  // 3. A empresa lê a recusa e o motivo.
  // -----------------------------------------------------------------------
  await usarCentral();
  await aba.ir(`${BASE}${ROTA_CENTRAL}`, 1600);
  const naCentral = JSON.parse(await aba.avaliar(MEDIR));
  await aba.capturar(`${DESTINO}/4-4-central-recusado-1440.png`, true);
  if (!/Recusado/i.test(naCentral.corpoTexto)) {
    problemas.push('central: a recusa não aparece na lista da empresa');
  }
  if (!naCentral.corpoTexto.includes('certidão simplificada da Junta Comercial')) {
    problemas.push('central: o motivo da recusa não chegou à empresa');
  }

  // -----------------------------------------------------------------------
  // 4. Pede de novo, a equipe aprova, e a ficha muda.
  // -----------------------------------------------------------------------
  const segundoPedido = await pedirPelaCentral(RAZAO_PEDIDA);
  if (!segundoPedido.avisos.some((a) => /Pedido enviado/i.test(a))) {
    problemas.push('central: o segundo pedido não foi aceito depois da recusa');
  }

  await usarPainel();
  await aba.ir(`${BASE}${ROTA_FICHA}`, 1800);
  await aba.avaliar(enviar('motivoDecisao', 'Aprovar e aplicar'));
  await esperar(3000);
  const aprovado = JSON.parse(await aba.avaliar(MEDIR));
  await aba.capturar(`${DESTINO}/4-4-painel-aprovado-1440.png`, true);
  if (!aprovado.avisos.some((a) => /Pedido aprovado/i.test(a))) {
    problemas.push(`painel: a aprovação não foi confirmada (${JSON.stringify(aprovado.avisos)})`);
  }
  if (razaoNoBanco() !== RAZAO_PEDIDA) {
    problemas.push(`painel: a ficha ficou com razão social "${razaoNoBanco()}"`);
  }
  const trilha = db.one(
    `SELECT valor_anterior, valor_novo, ator_nome FROM audit_log
      WHERE organization_id = ? AND acao = 'cadastro.dado_sensivel.alterado' AND campo = 'razao_social'
      ORDER BY ocorrido_em DESC, id DESC LIMIT 1`,
    [ORG],
  );
  if (trilha?.valor_anterior !== RAZAO_ORIGINAL || trilha?.valor_novo !== RAZAO_PEDIDA) {
    problemas.push(`painel: a trilha da aprovação ficou ${JSON.stringify(trilha)}`);
  }
  if (trilha?.ator_nome !== 'Caio da Equipe Flex') {
    problemas.push(`painel: a trilha não registrou o autor (${trilha?.ator_nome})`);
  }

  // A empresa vê o valor novo já na identificação.
  await usarCentral();
  await aba.ir(`${BASE}${ROTA_CENTRAL}`, 1600);
  const final = JSON.parse(await aba.avaliar(MEDIR));
  await aba.capturar(`${DESTINO}/4-4-central-aprovado-1440.png`, true);
  if (!final.corpoTexto.includes(RAZAO_PEDIDA)) {
    problemas.push('central: a identificação não mostra a razão social aprovada');
  }
  if (!/Aprovado/i.test(final.corpoTexto)) {
    problemas.push('central: o pedido aprovado não aparece como aprovado');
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
console.log('\nSem problemas: o pedido de alteração de dado sensível foi verificado de ponta a ponta.');
