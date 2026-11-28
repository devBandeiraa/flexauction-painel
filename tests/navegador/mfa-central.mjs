/**
 * Verificação no navegador do segundo fator da conta, na Central (tarefa 4.14,
 * seção 8).
 *
 *     CHROMIUM_BIN=<chromium> node tests/navegador/mfa-central.mjs
 *
 * Um comando, três larguras, e **falha** quando o console tem erro, quando a
 * página rola na horizontal, quando a chave de um fator já ativo aparece na
 * tela, quando os códigos de recuperação não aparecem depois da confirmação ou
 * quando o perfil que não administra o fator vê a chave ou o menu.
 *
 * O fluxo percorrido é o da pessoa, de ponta a ponta, em cada largura:
 *
 *  1. **desativado** — a explicação do que muda e o botão de ativar;
 *  2. **ativando** — o QR desenhado, a chave em texto e o campo do código. O
 *     código é calculado aqui a partir da chave que a tela mostrou, que é
 *     exatamente o que o aplicativo autenticador faria;
 *  3. **ativo** — depois da confirmação, os dez códigos de recuperação, uma
 *     única vez, e o estado da conta;
 *  4. **desativando** — o formulário que pede código, recusando um código
 *     errado antes de aceitar um código de recuperação.
 *
 * A quarta conta é o contraste: perfil de consulta, que não administra o fator.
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
const { codigoAtual } = await import('../../lib/auth/totp.ts');
const { abrirNavegador, novaAba } = await import('./cdp.mjs');

const BASE = process.env.APP_URL ?? process.env.VERIF_BASE ?? 'http://localhost:3001';
const DESTINO = process.argv[2] ?? 'docs/relatorios/capturas/fase-4';
const ROTA = '/central/seguranca';
const db = abrirBanco('var/flex-dev.sqlite');
const ts = new Date().toISOString();

// ---------------------------------------------------------------------------
// Massa
// ---------------------------------------------------------------------------

const LARGURAS = [
  ['1440', 1440, 900, false],
  ['390', 390, 844, true],
  ['320', 320, 700, true],
];

/**
 * Uma conta de administrador **por largura**, e não uma só para as três.
 *
 * O ciclo inteiro gasta cinco tentativas da ação `mfa.verificar`, cujo limite
 * é de oito por identidade em dez minutos (`lib/seguranca/limite.ts`).
 * Reaproveitar a mesma conta nas três larguras batia no limitador no meio da
 * segunda — comportamento certo do porteiro, desenho errado do teste. Contas
 * separadas mantêm o limite valendo e o fluxo verificável.
 */
const ADMINS = LARGURAS.map(([rotulo], i) => ({
  rotulo: `administrador-${rotulo}`,
  largura: rotulo,
  org: `org_verif414_a${i}`,
  usuario: `usr_verif414_a${i}`,
  // Nome longo de propósito: o cabeçalho da moldura tem de caber em 320 px.
  nome: 'Ana Carolina Albuquerque de Vasconcelos Administradora',
  cnpj: `4144455500018${i}`,
  papel: 'rol_cli_admin',
}));

const CONSULTA = {
  rotulo: 'consulta',
  org: 'org_verif414_c',
  usuario: 'usr_verif414_c',
  nome: 'Carla Consulta',
  cnpj: '41444555000195',
  papel: 'rol_cli_consulta',
};

const CONTAS = [...ADMINS, CONSULTA];

function limpar() {
  for (const c of CONTAS) {
    // O limitador de tentativas conta por identidade numa janela de dez
    // minutos e **sobrevive** ao usuário: as contas deste script têm id fixo,
    // então duas execuções seguidas somavam as tentativas e a segunda morria
    // no meio do ciclo. Apagar só as linhas destas identidades mantém o limite
    // valendo dentro de cada execução, que é o que o teste quer exercitar.
    db.run('DELETE FROM rate_limit_eventos WHERE chave = ?', [c.usuario]);
    // A trilha não é apagada: `audit_log` é append-only (lib/auditoria.ts).
    db.run('DELETE FROM mfa_recovery_codes WHERE user_id = ?', [c.usuario]);
    db.run('DELETE FROM mfa_secrets WHERE user_id = ?', [c.usuario]);
    db.run('DELETE FROM sessions WHERE user_id = ?', [c.usuario]);
    db.run('DELETE FROM memberships WHERE user_id = ?', [c.usuario]);
    db.run('DELETE FROM users WHERE id = ?', [c.usuario]);
    db.run('DELETE FROM organizations WHERE id = ?', [c.org]);
  }
}

function criarMassa() {
  limpar();
  for (const c of CONTAS) {
    db.run(
      `INSERT INTO organizations (id, razao_social, nome_fantasia, cnpj, status, status_em,
                                  criado_em, atualizado_em)
       VALUES (?, ?, ?, ?, 'PROSPECT', ?, ?, ?)`,
      [
        c.org,
        `Verificação 4.14 ${c.rotulo} Leilões Ltda`,
        `Verificação 4.14 ${c.rotulo}`,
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
      [c.usuario, c.nome, `verif414${c.rotulo}@cliente.test`, ts, ts, ts],
    );
    db.run(
      `INSERT INTO memberships (id, user_id, organization_id, role_id, principal,
                                criado_em, atualizado_em)
       VALUES (?, ?, ?, ?, 1, ?, ?)`,
      [`mem_${c.usuario}`, c.usuario, c.org, c.papel, ts, ts],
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

/**
 * Sessão e cofre de CSRF da conta.
 *
 * O cookie de CSRF entra aqui porque esta tela **grava**: em produção ele é
 * emitido no login, e uma sessão criada direto no banco nasce sem ele — a
 * página renderizaria o campo `_csrf` vazio e o porteiro recusaria.
 */
function cookiesDe(conta) {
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

const nav = await abrirNavegador(9382);
const aba = await novaAba(nav);

const problemas = [];

/** O que a tela afirma: manchete, seções, estado, chave, códigos e botões. */
const MEDIR = `(() => {
  const visivel = (el) => {
    const r = el.getBoundingClientRect();
    const s = getComputedStyle(el);
    return r.width > 0 && r.height > 0 && s.visibility !== 'hidden' && s.display !== 'none';
  };
  const principal = document.querySelector('main#conteudo');
  // Barra dupla no "s" da regex: este corpo vive dentro de um template
  // literal, e a barra simples viraria a letra "s".
  const texto = (el) => (el ? el.textContent.replace(/\\s+/g, ' ').trim() : '');
  const corpo = texto(principal);
  // A chave base32 de 32 caracteres: é o que não pode aparecer depois de ativo.
  const chaves = (principal.innerHTML.match(/[A-Z2-7]{32}/g) ?? []);
  return JSON.stringify({
    h1: texto(principal.querySelector('h1')),
    tituloDaAba: document.title,
    rolagem: document.documentElement.scrollWidth,
    janela: window.innerWidth,
    secoes: [...principal.querySelectorAll('h2')].filter(visivel).map(texto),
    etiqueta: texto(principal.querySelector('h1')?.parentElement?.querySelector('span')),
    temQr: principal.querySelectorAll('svg[role=img] path').length,
    rotuloDoQr: principal.querySelector('svg[role=img]')?.getAttribute('aria-label') ?? '',
    chaves,
    campos: [...principal.querySelectorAll('input:not([type=hidden])')]
      .filter(visivel)
      .map((el) => el.getAttribute('name')),
    botoes: [...principal.querySelectorAll('button')].filter(visivel).map(texto),
    // Códigos de recuperação: dez itens no formato ABCDE-12345.
    codigos: [...principal.querySelectorAll('li')].map(texto).filter((t) => /^[0-9A-F]{5}-[0-9A-F]{5}$/.test(t)),
    avisos: [...principal.querySelectorAll('[role=alert], [role=status]')].filter(visivel).map(texto),
    navegacao: [...document.querySelectorAll('nav a')].map(texto),
    htmlDoConteudo: principal.innerHTML,
    corpoTexto: corpo,
  });
})()`;

/** Preenche o campo do código respeitando o React (setter do protótipo). */
function digitar(valor) {
  return `(() => {
    const el = document.querySelector('main#conteudo input[name=codigo_segundo_fator]');
    if (!el) return 'sem campo';
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(
      el, ${JSON.stringify(valor)},
    );
    el.dispatchEvent(new Event('input', { bubbles: true }));
    el.dispatchEvent(new Event('change', { bubbles: true }));
    return 'ok';
  })()`;
}

/** Envia o formulário que contém o botão cujo texto casa com o pedido. */
function enviar(textoDoBotao) {
  return `(() => {
    const alvo = [...document.querySelectorAll('main#conteudo button[type=submit]')]
      .find((b) => b.textContent.includes(${JSON.stringify(textoDoBotao)}));
    if (!alvo) return 'sem botão ${textoDoBotao}';
    alvo.form.requestSubmit(alvo);
    return 'enviado';
  })()`;
}

const esperar = (ms) => new Promise((r) => setTimeout(r, ms));

/** Zera o fator da conta, para cada largura recomeçar do mesmo lugar. */
function zerar(conta) {
  db.run('DELETE FROM mfa_recovery_codes WHERE user_id = ?', [conta.usuario]);
  db.run('DELETE FROM mfa_secrets WHERE user_id = ?', [conta.usuario]);
}

/** Chave base32 pendente da conta, lida do banco como o aplicativo a teria. */
async function chavePendente(conta) {
  const { decifrarSegredo } = await import('../../lib/auth/mfa.ts');
  const linha = db.one('SELECT segredo_cifrado FROM mfa_secrets WHERE user_id = ?', [
    conta.usuario,
  ]);
  return linha ? decifrarSegredo(linha.segredo_cifrado) : null;
}

/** Rotas internas que existem nesta fase. Link para fora delas é promessa quebrada. */
const ROTAS_PERMITIDAS = [
  '/central',
  '/central/cadastro',
  '/central/minha-empresa',
  '/central/contatos',
  '/central/documentos',
  '/central/usuarios',
  '/central/contratos',
  '/central/acesso',
  ROTA,
];

try {
  // -------------------------------------------------------------------------
  // O administrador: o ciclo inteiro, em cada largura.
  // -------------------------------------------------------------------------
  for (const [indice, [rotulo, largura, altura, celular]] of LARGURAS.entries()) {
    const admin = ADMINS[indice];
    zerar(admin);
    const cookies = cookiesDe(admin);
    await aba.cookie(NOME_COOKIE.CLIENTE, cookies.sessao, '/central');
    await aba.cookie(cookies.csrf.nome, cookies.csrf.valor, '/');
    await aba.tamanho(largura, altura, celular);

    // --- 1. Desativado -----------------------------------------------------
    await aba.ir(`${BASE}${ROTA}`, 1600);
    let m = JSON.parse(await aba.avaliar(MEDIR));
    let arquivo = await aba.capturar(`${DESTINO}/4-14-desativado-${rotulo}.png`, true);
    console.log(
      `4-14-desativado-${rotulo} | h1="${m.h1}" | etiqueta="${m.etiqueta}" | ${arquivo}`,
    );

    conferirMoldura(`4-14-desativado-${rotulo}`, m);
    if (m.etiqueta !== 'Desativado') {
      problemas.push(`4-14-desativado-${rotulo}: a etiqueta diz "${m.etiqueta}"`);
    }
    if (!/passa a pedir um código de seis dígitos/i.test(m.corpoTexto)) {
      problemas.push(`4-14-desativado-${rotulo}: a tela não explica o que muda ao ativar`);
    }
    if (m.chaves.length > 0) {
      problemas.push(`4-14-desativado-${rotulo}: há chave na tela antes de começar a ativação`);
    }

    // --- 2. Ativando -------------------------------------------------------
    await aba.avaliar(enviar('Ativar o segundo fator'));
    await esperar(1400);
    m = JSON.parse(await aba.avaliar(MEDIR));
    arquivo = await aba.capturar(`${DESTINO}/4-14-ativando-${rotulo}.png`, true);
    console.log(
      `4-14-ativando-${rotulo} | qr=${m.temQr} | chaves=${m.chaves.length} | ${arquivo}`,
    );

    conferirMoldura(`4-14-ativando-${rotulo}`, m);
    if (m.temQr !== 1) {
      problemas.push(`4-14-ativando-${rotulo}: o QR tem ${m.temQr} caminhos, e deveria ter 1`);
    }
    if (!/chave do segundo fator/i.test(m.rotuloDoQr)) {
      problemas.push(`4-14-ativando-${rotulo}: o QR não tem rótulo acessível ("${m.rotuloDoQr}")`);
    }
    // Duas ocorrências por desenho: o texto para digitar e o link
    // `otpauth://`. O que não pode é haver chave **diferente** na tela.
    if (m.chaves.length === 0) {
      problemas.push(`4-14-ativando-${rotulo}: a tela não mostra a chave para digitar`);
    }
    if (new Set(m.chaves).size !== 1) {
      problemas.push(
        `4-14-ativando-${rotulo}: há ${new Set(m.chaves).size} chaves distintas na tela`,
      );
    }
    if (!m.campos.includes('codigo_segundo_fator')) {
      problemas.push(`4-14-ativando-${rotulo}: falta o campo do código`);
    }

    // Um código errado antes do certo: a tela tem de recusar e continuar aqui.
    await aba.avaliar(digitar('000000'));
    await aba.avaliar(enviar('Confirmar e ativar'));
    await esperar(1400);
    m = JSON.parse(await aba.avaliar(MEDIR));
    arquivo = await aba.capturar(`${DESTINO}/4-14-codigo-errado-${rotulo}.png`, true);
    console.log(`4-14-codigo-errado-${rotulo} | avisos=${m.avisos.length} | ${arquivo}`);

    if (!m.avisos.some((a) => /Código não confere/i.test(a))) {
      problemas.push(
        `4-14-codigo-errado-${rotulo}: a recusa não é dita (avisos: ${JSON.stringify(m.avisos)})`,
      );
    }
    if (m.codigos.length > 0) {
      problemas.push(`4-14-codigo-errado-${rotulo}: código errado devolveu códigos de recuperação`);
    }

    // --- 3. Ativo, com os códigos de recuperação ---------------------------
    const chave = await chavePendente(admin);
    if (!chave) throw new Error('a inscrição pendente não chegou ao banco');
    await aba.avaliar(digitar(codigoAtual(chave)));
    await aba.avaliar(enviar('Confirmar e ativar'));
    await esperar(1600);
    m = JSON.parse(await aba.avaliar(MEDIR));
    arquivo = await aba.capturar(`${DESTINO}/4-14-codigos-recuperacao-${rotulo}.png`, true);
    console.log(
      `4-14-codigos-recuperacao-${rotulo} | codigos=${m.codigos.length} | ${arquivo}`,
    );

    if (m.codigos.length !== 10) {
      problemas.push(
        `4-14-codigos-recuperacao-${rotulo}: ${m.codigos.length} códigos de recuperação, e deveriam ser 10`,
      );
    }
    if (!/uma única vez/i.test(m.corpoTexto)) {
      problemas.push(
        `4-14-codigos-recuperacao-${rotulo}: a tela não avisa que os códigos aparecem uma única vez`,
      );
    }
    if (m.chaves.includes(chave)) {
      problemas.push(`4-14-codigos-recuperacao-${rotulo}: a chave do fator ativo ficou na tela`);
    }
    const codigosVistos = [...m.codigos];

    // --- 4. Ativo, recarregado: nada de chave, e a desativação -------------
    await aba.ir(`${BASE}${ROTA}`, 1600);
    m = JSON.parse(await aba.avaliar(MEDIR));
    arquivo = await aba.capturar(`${DESTINO}/4-14-ativo-${rotulo}.png`, true);
    console.log(`4-14-ativo-${rotulo} | etiqueta="${m.etiqueta}" | ${arquivo}`);

    conferirMoldura(`4-14-ativo-${rotulo}`, m);
    if (m.etiqueta !== 'Ativo') {
      problemas.push(`4-14-ativo-${rotulo}: a etiqueta diz "${m.etiqueta}"`);
    }
    if (m.chaves.length > 0) {
      problemas.push(
        `4-14-ativo-${rotulo}: a tela do fator ativo mostra chave (${JSON.stringify(m.chaves)})`,
      );
    }
    for (const codigo of codigosVistos) {
      if (m.htmlDoConteudo.includes(codigo)) {
        problemas.push(`4-14-ativo-${rotulo}: código de recuperação reapareceu ao recarregar`);
        break;
      }
    }
    if (!/10 códigos ainda não usados/i.test(m.corpoTexto)) {
      problemas.push(`4-14-ativo-${rotulo}: a tela não diz quantos códigos sobraram`);
    }
    if (!m.secoes.includes('Desativar o segundo fator')) {
      problemas.push(`4-14-ativo-${rotulo}: falta a seção de desativar`);
    }

    // Código errado não desativa.
    await aba.avaliar(digitar('123456'));
    await aba.avaliar(enviar('Desativar o segundo fator'));
    await esperar(1400);
    m = JSON.parse(await aba.avaliar(MEDIR));
    if (!m.avisos.some((a) => /Código não confere/i.test(a))) {
      problemas.push(`4-14-ativo-${rotulo}: código errado não foi recusado na desativação`);
    }
    if (!db.one('SELECT 1 AS um FROM mfa_secrets WHERE user_id = ?', [admin.usuario])) {
      problemas.push(`4-14-ativo-${rotulo}: código errado derrubou o fator`);
    }

    // Código de recuperação desativa.
    await aba.avaliar(digitar(codigosVistos[0]));
    await aba.avaliar(enviar('Desativar o segundo fator'));
    await esperar(1600);
    m = JSON.parse(await aba.avaliar(MEDIR));
    arquivo = await aba.capturar(`${DESTINO}/4-14-desativando-${rotulo}.png`, true);
    console.log(`4-14-desativando-${rotulo} | avisos=${m.avisos.length} | ${arquivo}`);

    if (!/volta a pedir apenas e-mail e senha/i.test(m.corpoTexto)) {
      problemas.push(`4-14-desativando-${rotulo}: a desativação não é confirmada em texto`);
    }
    if (db.one('SELECT 1 AS um FROM mfa_secrets WHERE user_id = ?', [admin.usuario])) {
      problemas.push(`4-14-desativando-${rotulo}: o fator continua no banco depois de desativar`);
    }
  }

  // -------------------------------------------------------------------------
  // O perfil de consulta: não administra o fator, e não vê o menu.
  // -------------------------------------------------------------------------
  const consulta = CONSULTA;
  const cookiesConsulta = cookiesDe(consulta);
  await aba.cookie(NOME_COOKIE.CLIENTE, cookiesConsulta.sessao, '/central');
  await aba.cookie(cookiesConsulta.csrf.nome, cookiesConsulta.csrf.valor, '/');

  for (const [rotulo, largura, altura, celular] of LARGURAS) {
    await aba.tamanho(largura, altura, celular);
    await aba.ir(`${BASE}${ROTA}`, 1600);
    const m = JSON.parse(await aba.avaliar(MEDIR));
    const arquivo = await aba.capturar(`${DESTINO}/4-14-sem-permissao-${rotulo}.png`, true);
    console.log(`4-14-sem-permissao-${rotulo} | botoes=${m.botoes.length} | ${arquivo}`);

    conferirMoldura(`4-14-sem-permissao-${rotulo}`, m);
    if (!/perfil de administrador/i.test(m.corpoTexto)) {
      problemas.push(`4-14-sem-permissao-${rotulo}: a tela não explica quem administra o fator`);
    }
    if (m.chaves.length > 0 || m.temQr > 0) {
      problemas.push(`4-14-sem-permissao-${rotulo}: chave ou QR aparece para quem não gerencia`);
    }
    if (m.campos.length > 0) {
      problemas.push(
        `4-14-sem-permissao-${rotulo}: há campo de formulário (${JSON.stringify(m.campos)})`,
      );
    }
    if (m.navegacao.includes('Segurança')) {
      problemas.push(`4-14-sem-permissao-${rotulo}: o menu oferece a tela a quem não a usa`);
    }
    if (
      !db.one('SELECT 1 AS um FROM users WHERE id = ?', [consulta.usuario]) ||
      db.one('SELECT 1 AS um FROM mfa_secrets WHERE user_id = ?', [consulta.usuario])
    ) {
      problemas.push(`4-14-sem-permissao-${rotulo}: a visita criou inscrição de fator`);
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
  db.close();
}

/** O que vale em toda largura e em todo estado da tela. */
function conferirMoldura(nome, m) {
  if (m.rolagem > m.janela + 1) {
    problemas.push(`${nome}: a página rola na horizontal (${m.rolagem} > ${m.janela})`);
  }
  if (m.h1 !== 'Segundo fator de autenticação') {
    problemas.push(`${nome}: a manchete é "${m.h1}"`);
  }
  if (!m.tituloDaAba.includes('Segundo fator')) {
    problemas.push(`${nome}: o título da aba não é o da tela ("${m.tituloDaAba}")`);
  }
  const forasDeRota = [
    ...new Set(
      (m.htmlDoConteudo.match(/href="(\/central[^"]*)"/g) ?? []).map((h) =>
        h.slice(6, -1).split('?')[0],
      ),
    ),
  ].filter((href) => !ROTAS_PERMITIDAS.includes(href));
  if (forasDeRota.length > 0) {
    problemas.push(`${nome}: link para rota inexistente ${JSON.stringify(forasDeRota)}`);
  }
}

if (problemas.length > 0) {
  console.error('\nProblemas encontrados:');
  for (const p of problemas) console.error(` - ${p}`);
  process.exit(1);
}

console.log(
  '\nTudo certo: ciclo completo em três larguras, nenhuma chave de fator ativo na tela, console limpo.',
);
