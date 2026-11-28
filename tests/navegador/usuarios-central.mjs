/**
 * Verificação no navegador dos usuários e permissões da empresa, na Central
 * (tarefa 4.8, seção 5.3).
 *
 *     CHROMIUM_BIN=<chromium> node tests/navegador/usuarios-central.mjs
 *
 * Um comando, três larguras, duas contas, mais a tela aberta de aceite do
 * convite. **Falha** quando o console tem erro, quando a página rola na
 * horizontal, quando controle de administração aparece para quem não
 * administra, quando a tela oferece bloquear a si mesma ou rebaixar o último
 * administrador, quando convidar, trocar perfil, bloquear, encerrar sessão ou
 * cancelar convite não confirmam o que fizeram, ou quando algum link leva a
 * rota que esta fase não construiu.
 *
 * As duas contas são os dois desenhos possíveis da tela:
 *
 *  1. **administradora, no pior caso** — ela mesma na lista (sem botão de
 *     bloqueio), uma pessoa bloqueada, uma que nunca entrou, um nome de 120
 *     caracteres, um e-mail longo sem espaço, um convite aberto e um convite
 *     vencido. É aqui que a tela rompe, se romper, e é esta conta que age;
 *  2. **perfil de consulta** — não tem `usuario.ler`: a tela diz isso e não
 *     mostra lista nenhuma.
 *
 * A massa é própria, criada e removida por este script.
 */
import { carregarEnvLocal } from '../../lib/config/env-local.ts';
carregarEnvLocal();

const { abrirBanco } = await import('../../lib/db/driver.ts');
const { criarSessao, hashToken } = await import('../../lib/auth/sessao.ts');
const { NOME_COOKIE } = await import('../../lib/auth/cookie.ts');
const { nomeCookieCsrf, vinculoDe } = await import('../../lib/seguranca/csrf-comum.ts');
const { gerarTokenCsrf } = await import('../../lib/seguranca/csrf.ts');
const { abrirNavegador, novaAba } = await import('./cdp.mjs');

const BASE = process.env.APP_URL ?? process.env.VERIF_BASE ?? 'http://localhost:3001';
const DESTINO = process.argv[2] ?? 'docs/relatorios/capturas/fase-4';
const ROTA = '/central/usuarios';
const ROTA_CONVITE = '/central/convite';
const db = abrirBanco('var/flex-dev.sqlite');
const ts = new Date().toISOString();

// ---------------------------------------------------------------------------
// Massa
// ---------------------------------------------------------------------------

/** 120 caracteres: o teto de `LIMITE_CONVITE.nome`. */
const NOME_LONGO =
  'Maria Aparecida de Souza Albuquerque Bittencourt do Nascimento Filha de Oliveira Rodrigues ' +
  'Pereira da Silva Jun';

const EMAIL_LONGO =
  'maria.aparecida.de.souza.albuquerque.bittencourt@companhianacionaldeleiloesdoparana.com.br';

const CONTAS = [
  {
    rotulo: 'admin',
    org: 'org_verif48_a',
    usuario: 'usr_verif48_a',
    nome: 'Ana Admin',
    cnpj: '48222333000181',
    papel: 'rol_cli_admin',
    gerencia: true,
    atua: true,
  },
  {
    rotulo: 'consulta',
    org: 'org_verif48_b',
    usuario: 'usr_verif48_b',
    nome: 'Caio Consulta',
    cnpj: '48222333000182',
    papel: 'rol_cli_consulta',
    gerencia: false,
    atua: false,
  },
];

const A = CONTAS[0];

/** Pessoas de apoio na empresa da administradora. */
const EQUIPE = [
  {
    id: 'usr_verif48_longa',
    vinculo: 'mem_verif48_longa',
    nome: NOME_LONGO,
    email: EMAIL_LONGO,
    papel: 'rol_cli_financeiro',
    bloqueada: false,
    comSessao: true,
    ultimoAcesso: ts,
  },
  {
    id: 'usr_verif48_bloq',
    vinculo: 'mem_verif48_bloq',
    nome: 'Beto Bloqueado',
    email: 'beto.bloqueado@empresa.test',
    // Administrador **bloqueado**, e de propósito: `administradoresAtivos` não
    // conta bloqueados, então este é o caso em que a tela chamava de "último
    // administrador" quem está fora e escondia dele o "Reativar acesso"
    // (bloqueante do portão da fase 4). Com o papel de técnico, a verificação
    // de reativação passava sem tocar no defeito.
    papel: 'rol_cli_admin',
    bloqueada: true,
    comSessao: false,
    ultimoAcesso: ts,
  },
  {
    id: 'usr_verif48_novo',
    vinculo: 'mem_verif48_novo',
    nome: 'Nina Nunca Entrou',
    email: 'nina@empresa.test',
    papel: 'rol_cli_consulta',
    bloqueada: false,
    comSessao: false,
    ultimoAcesso: null,
  },
];

const CONVITE_ABERTO = 'cvt_verif48_aberto';
const CONVITE_VENCIDO = 'cvt_verif48_vencido';
const CONVITE_ACEITE = 'cvt_verif48_aceite';
const TOKEN_ABERTO = 'token-de-verificacao-48-aberto';
const TOKEN_VENCIDO = 'token-de-verificacao-48-vencido';
const TOKEN_ACEITE = 'token-de-verificacao-48-aceite';
const EMAIL_CONVIDADO = 'pedro.convidado@empresa.test';
const EMAIL_A_CANCELAR = 'convite.a.cancelar@empresa.test';
const EMAIL_NOVO_CONVITE = 'novo.convidado@empresa.test';
const SENHA_DO_ACEITE = 'SenhaDoConvite!2026';

function limpar() {
  for (const c of CONTAS) {
    // A trilha não é apagada: `audit_log` é append-only (lib/auditoria.ts), e a
    // chave estrangeira da organização é ON DELETE SET NULL — as linhas desta
    // massa ficam sem empresa e fora do recorte de qualquer consulta.
    db.run('DELETE FROM convites_usuario WHERE organization_id = ?', [c.org]);
    db.run(
      `DELETE FROM sessions WHERE user_id IN
         (SELECT user_id FROM memberships WHERE organization_id = ?)`,
      [c.org],
    );
    const pessoas = db
      .query('SELECT user_id FROM memberships WHERE organization_id = ?', [c.org])
      .map((l) => String(l.user_id));
    db.run('DELETE FROM memberships WHERE organization_id = ?', [c.org]);
    for (const id of pessoas) db.run('DELETE FROM users WHERE id = ?', [id]);
    db.run('DELETE FROM users WHERE id = ?', [c.usuario]);
    db.run('DELETE FROM organizations WHERE id = ?', [c.org]);
  }
  // A conta que o aceite cria, para o script poder rodar duas vezes.
  db.run('DELETE FROM memberships WHERE user_id IN (SELECT id FROM users WHERE email = ?)', [
    EMAIL_CONVIDADO,
  ]);
  db.run('DELETE FROM users WHERE email IN (?, ?, ?)', [
    EMAIL_CONVIDADO,
    EMAIL_NOVO_CONVITE,
    EMAIL_A_CANCELAR,
  ]);
}

function convite(id, org, token, dados) {
  db.run(
    `INSERT INTO convites_usuario
       (id, organization_id, email, nome, role_id, token_hash, convidado_por_user_id,
        criado_em, expira_em)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    [
      id,
      org,
      dados.email,
      dados.nome,
      dados.papel,
      hashToken(token),
      dados.por ?? null,
      dados.criadoEm ?? ts,
      dados.expiraEm,
    ],
  );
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
        `Verificação 4.8 ${c.rotulo} Leilões Ltda`,
        `Verificação 4.8 ${c.rotulo}`,
        c.cnpj,
        ts,
        ts,
        ts,
      ],
    );
    db.run(
      `INSERT INTO users (id, escopo, nome, email, senha_hash, email_confirmado_em,
                          ultimo_acesso_em, criado_em, atualizado_em)
       VALUES (?, 'CLIENTE', ?, ?, 'nao-usada', ?, ?, ?, ?)`,
      [c.usuario, c.nome, `verif48${c.rotulo}@cliente.test`, ts, ts, ts, ts],
    );
    db.run(
      `INSERT INTO memberships (id, user_id, organization_id, role_id, principal,
                                criado_em, atualizado_em)
       VALUES (?, ?, ?, ?, 1, ?, ?)`,
      [`mem_${c.usuario}`, c.usuario, c.org, c.papel, ts, ts],
    );
  }

  for (const p of EQUIPE) {
    db.run(
      `INSERT INTO users (id, escopo, nome, email, senha_hash, email_confirmado_em,
                          ativo, bloqueado_em, motivo_bloqueio, ultimo_acesso_em,
                          criado_em, atualizado_em)
       VALUES (?, 'CLIENTE', ?, ?, 'nao-usada', ?, ?, ?, ?, ?, ?, ?)`,
      [
        p.id,
        p.nome,
        p.email,
        // A pessoa que nunca entrou também não confirmou o e-mail: é o par de
        // estados que a etiqueta "E-mail não confirmado" descreve.
        p.ultimoAcesso === null ? null : ts,
        p.bloqueada ? 0 : 1,
        p.bloqueada ? ts : null,
        p.bloqueada ? 'Bloqueado por quem administra a conta da empresa.' : null,
        p.ultimoAcesso,
        ts,
        ts,
      ],
    );
    db.run(
      `INSERT INTO memberships (id, user_id, organization_id, role_id, principal,
                                criado_em, atualizado_em)
       VALUES (?, ?, ?, ?, 0, ?, ?)`,
      [p.vinculo, p.id, A.org, p.papel, ts, ts],
    );
    if (p.comSessao) {
      criarSessao(db, { userId: p.id, escopo: 'CLIENTE', organizationId: A.org }, new Date());
    }
  }

  const amanha = new Date(Date.now() + 48 * 60 * 60_000).toISOString();
  const ontem = new Date(Date.now() - 24 * 60 * 60_000).toISOString();
  convite(CONVITE_ABERTO, A.org, TOKEN_ABERTO, {
    email: EMAIL_A_CANCELAR,
    nome: 'Convite a Cancelar',
    papel: 'rol_cli_consulta',
    por: A.usuario,
    expiraEm: amanha,
  });
  // Convite próprio para o aceite, separado do que o script cancela: um
  // convite serve a um caminho só, senão o passo 6 dependeria do passo 5.
  convite(CONVITE_ACEITE, A.org, TOKEN_ACEITE, {
    email: EMAIL_CONVIDADO,
    nome: 'Pedro Convidado',
    papel: 'rol_cli_financeiro',
    por: A.usuario,
    expiraEm: amanha,
  });
  convite(CONVITE_VENCIDO, A.org, TOKEN_VENCIDO, {
    email: EMAIL_LONGO.replace('maria', 'vencido'),
    nome: NOME_LONGO,
    papel: 'rol_cli_consulta',
    por: A.usuario,
    criadoEm: ontem,
    expiraEm: ontem,
  });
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
 * emitido no login (`rotacionarCsrfParaSessao`), e uma sessão criada direto no
 * banco nasce sem ele — a página renderizaria o campo `_csrf` vazio e o
 * porteiro recusaria a gravação.
 */
function cookiesDe(conta) {
  const { sessao, token } = criarSessao(
    db,
    { userId: conta.usuario, escopo: 'CLIENTE', organizationId: conta.org },
    new Date(),
  );
  return {
    sessao: token,
    sessaoId: sessao.id,
    csrf: {
      nome: nomeCookieCsrf('CENTRAL', sessao.id),
      valor: gerarTokenCsrf(vinculoDe('CENTRAL', sessao.id)),
    },
  };
}

const nav = await abrirNavegador(9381);
const aba = await novaAba(nav);

const problemas = [];

const LARGURAS = [
  ['1440', 1440, 900, false],
  ['390', 390, 844, true],
  ['320', 320, 700, true],
];

/** O que a tela afirma: seções, campos, botões, avisos e destino dos links. */
const MEDIR = `(() => {
  const visivel = (el) => {
    const r = el.getBoundingClientRect();
    const s = getComputedStyle(el);
    return r.width > 0 && r.height > 0 && s.visibility !== 'hidden' && s.display !== 'none';
  };
  const principal = document.querySelector('main#conteudo') || document.querySelector('main');
  const texto = (el) => (el ? el.textContent.replace(/\\s+/g, ' ').trim() : '');
  return JSON.stringify({
    h1: texto(principal.querySelector('h1')),
    tituloDaAba: document.title,
    secoes: [...principal.querySelectorAll('h2')].map(texto),
    campos: [...principal.querySelectorAll('input:not([type=hidden]), select, textarea')]
      .filter(visivel)
      .map((el) => el.getAttribute('name')),
    botoes: [...principal.querySelectorAll('button')].filter(visivel).map(texto),
    avisos: [...principal.querySelectorAll('[role=status], [role=alert]')].filter(visivel).map(texto),
    etiquetas: [...principal.querySelectorAll('span.rounded-full')].filter(visivel).map(texto),
    erros: [...principal.querySelectorAll('[aria-invalid="true"]')].map((el) => el.getAttribute('name')),
    links: [...principal.querySelectorAll('a')].map((a) => ({
      href: new URL(a.getAttribute('href'), location.origin).pathname,
      protocolo: new URL(a.getAttribute('href'), location.origin).protocol,
      rotulo: texto(a),
    })),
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
  '/central/login',
  ROTA,
];

/**
 * Escreve num campo, pelo caminho que o React vê.
 *
 * O seletor é por **id**, e não por `name`: a tela tem um `perfilConvidado` em
 * cada linha da lista mais o do formulário de convite, e escrever "no primeiro
 * com esse nome" mexia na linha de uma pessoa achando que preenchia o convite.
 */
function escrever(seletor, valor) {
  return `(() => {
    const el = document.querySelector('main ' + ${JSON.stringify(seletor)});
    if (!el) return 'sem campo ' + ${JSON.stringify(seletor)};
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

/** Clica no botão cujo rótulo casa com o texto dado. */
function clicar(rotulo) {
  return `(() => {
    const alvo = [...document.querySelectorAll('main button')]
      .find((b) => b.textContent.replace(/\\s+/g, ' ').trim().startsWith(${JSON.stringify(rotulo)}));
    if (!alvo) return 'sem botão ${rotulo}';
    alvo.click();
    return 'clicado';
  })()`;
}

/** Envia o formulário que contém um campo oculto com este valor. */
function enviarDe(campo, valor) {
  return `(() => {
    const form = [...document.querySelectorAll('main form')]
      .find((f) => f.querySelector('input[name="${campo}"][value="${valor}"]'));
    if (!form) return 'sem formulário com ${campo}=${valor}';
    form.requestSubmit(form.querySelector('button[type=submit]'));
    return 'enviado';
  })()`;
}

const esperar = (ms) => new Promise((r) => setTimeout(r, ms));

function contar(sql, parametros) {
  return Number(db.one(sql, parametros)?.n ?? 0);
}

try {
  for (const conta of CONTAS) {
    const cookies = cookiesDe(conta);
    await aba.cookie(NOME_COOKIE.CLIENTE, cookies.sessao, '/central');
    await aba.cookie(cookies.csrf.nome, cookies.csrf.valor, '/');

    for (const [rotulo, largura, altura, celular] of LARGURAS) {
      const nome = `4-8-${conta.rotulo}-${rotulo}`;
      await aba.tamanho(largura, altura, celular);
      await aba.ir(`${BASE}${ROTA}`, 1600);

      const rolagem = await aba.avaliar('document.documentElement.scrollWidth');
      const janela = await aba.avaliar('window.innerWidth');
      const m = JSON.parse(await aba.avaliar(MEDIR));
      const arquivo = await aba.capturar(`${DESTINO}/${nome}.png`, true);
      console.log(
        `${nome} | h1="${m.h1}" | campos=${m.campos.length} | botoes=${m.botoes.length} | ` +
          `largura=${rolagem}/${janela} | ${arquivo}`,
      );

      if (rolagem > janela + 1) {
        problemas.push(`${nome}: a página rola na horizontal (${rolagem} > ${janela})`);
      }
      if (!m.tituloDaAba.includes('Usuários')) {
        problemas.push(`${nome}: o título da aba não é o da tela ("${m.tituloDaAba}")`);
      }

      if (conta.gerencia) {
        if (m.h1 !== 'Usuários da empresa') {
          problemas.push(`${nome}: a manchete é "${m.h1}" e deveria ser "Usuários da empresa"`);
        }
        for (const secao of [
          'Quem tem acesso',
          'Convites em aberto',
          'Convidar alguém',
          'Histórico de acesso',
        ]) {
          if (!m.secoes.includes(secao)) {
            problemas.push(`${nome}: a seção "${secao}" não aparece`);
          }
        }
        // O pior caso de texto está na tela, e não cortado nem transbordando.
        if (!m.corpoTexto.includes(NOME_LONGO)) {
          problemas.push(`${nome}: o nome de 120 caracteres não aparece inteiro`);
        }
        if (!m.corpoTexto.includes(EMAIL_LONGO)) {
          problemas.push(`${nome}: o e-mail longo não aparece inteiro`);
        }
        for (const etiqueta of ['Ativo', 'Bloqueado', 'E-mail não confirmado']) {
          if (!m.etiquetas.some((e) => e === etiqueta)) {
            problemas.push(`${nome}: falta a etiqueta "${etiqueta}" na lista`);
          }
        }
        if (!/nunca entrou/i.test(m.corpoTexto)) {
          problemas.push(`${nome}: quem nunca entrou não é dito como tal`);
        }
        if (!/Prazo vencido/i.test(m.corpoTexto)) {
          problemas.push(`${nome}: o convite vencido não é dito como tal`);
        }
        if (!/Aguardando aceite/i.test(m.corpoTexto)) {
          problemas.push(`${nome}: o convite aberto não é dito como tal`);
        }
        if (!m.botoes.some((b) => /Enviar convite/i.test(b))) {
          problemas.push(`${nome}: não há como convidar alguém`);
        }
        if (!m.botoes.some((b) => /Cancelar convite/i.test(b))) {
          problemas.push(`${nome}: não há como cancelar o convite aberto`);
        }
        if (!m.botoes.some((b) => /Reativar acesso/i.test(b))) {
          problemas.push(`${nome}: a pessoa bloqueada não oferece reativação`);
        }
        if (!m.botoes.some((b) => /Encerrar minhas outras sessões/i.test(b))) {
          problemas.push(`${nome}: a própria linha não oferece encerrar as outras sessões`);
        }
        // Ana é a única administradora: a tela não pode oferecer bloquear-se
        // nem trocar o próprio perfil, porque as duas coisas seriam negadas.
        const linhaDela = m.corpoTexto.includes('Ana Admin · você');
        if (!linhaDela) {
          problemas.push(`${nome}: a própria pessoa não é marcada como "você" na lista`);
        }
        if (!/único administrador ativo/i.test(m.corpoTexto)) {
          problemas.push(`${nome}: a tela não explica a trava do único administrador`);
        }
        // Três pessoas na lista, e o seletor de perfil só nas duas que não são
        // ela: o dela está travado por ser a única administradora.
        const seletores = m.campos.filter((c) => c === 'perfilConvidado').length;
        // Um por pessoa elegível (3) mais o do formulário de convite (1).
        if (seletores !== 4) {
          problemas.push(`${nome}: há ${seletores} seletores de perfil, e deveriam ser 4`);
        }
      } else {
        if (m.h1 !== 'Você não vê quem tem acesso') {
          problemas.push(`${nome}: quem não tem a permissão vê "${m.h1}"`);
        }
        if (m.campos.length > 0) {
          problemas.push(
            `${nome}: campo editável para quem não administra ${JSON.stringify(m.campos)}`,
          );
        }
        if (!/não inclui a permissão de ver os usuários/i.test(m.corpoTexto)) {
          problemas.push(`${nome}: a tela não diz por que a lista não está aqui`);
        }
      }

      const forasDeRota = m.links.filter(
        // `mailto:` é o motivo de a tela existir: alcançar a pessoa. O que o
        // teste cobra é rota interna que a fase não construiu.
        (l) => l.protocolo.startsWith('http') && !ROTAS_PERMITIDAS.includes(l.href),
      );
      if (forasDeRota.length > 0) {
        problemas.push(`${nome}: link para rota inexistente ${JSON.stringify(forasDeRota)}`);
      }
    }

    if (!conta.atua) continue;

    await aba.tamanho(1440, 900, false);

    // -----------------------------------------------------------------------
    // 1. Convite com e-mail inválido: a recusa é no campo, e nada é enviado.
    // -----------------------------------------------------------------------
    await aba.ir(`${BASE}${ROTA}`, 1600);
    await aba.avaliar(escrever('#convite-nome', 'Fulano Sem E-mail'));
    await aba.avaliar(escrever('#convite-email', 'nao-e-email'));
    await aba.avaliar(escrever('#convite-perfil', 'CLIENTE_CONSULTA'));
    await aba.avaliar(clicar('Enviar convite'));
    await esperar(2500);

    const comErro = JSON.parse(await aba.avaliar(MEDIR));
    await aba.capturar(`${DESTINO}/4-8-admin-erro-1440.png`, true);
    console.log(`4-8-admin-erro | invalidos=${JSON.stringify(comErro.erros)}`);
    if (!comErro.erros.includes('emailConvidado')) {
      problemas.push('validação: o e-mail inválido não foi marcado como inválido');
    }
    if (contar('SELECT COUNT(*) AS n FROM convites_usuario WHERE organization_id = ?', [A.org]) !== 3) {
      problemas.push('validação: a recusa criou convite no banco');
    }

    // -----------------------------------------------------------------------
    // 2. Convite válido: a tela confirma e o convite entra na lista.
    // -----------------------------------------------------------------------
    await aba.ir(`${BASE}${ROTA}`, 1600);
    await aba.avaliar(escrever('#convite-nome', 'Nova Pessoa'));
    await aba.avaliar(escrever('#convite-email', EMAIL_NOVO_CONVITE));
    await aba.avaliar(escrever('#convite-perfil', 'CLIENTE_TECNICO'));
    await aba.avaliar(clicar('Enviar convite'));
    await esperar(3000);

    const convidado = JSON.parse(await aba.avaliar(MEDIR));
    await aba.capturar(`${DESTINO}/4-8-admin-convite-1440.png`, true);
    console.log(`4-8-admin-convite | avisos=${JSON.stringify(convidado.avisos).slice(0, 180)}`);
    if (!convidado.avisos.some((a) => /Convite enviado/i.test(a))) {
      problemas.push('convite: a tela não confirmou o envio');
    }
    if (!convidado.corpoTexto.includes(EMAIL_NOVO_CONVITE)) {
      problemas.push('convite: o endereço convidado não aparece na lista de abertos');
    }
    if (
      contar('SELECT COUNT(*) AS n FROM convites_usuario WHERE organization_id = ? AND email = ?', [
        A.org,
        EMAIL_NOVO_CONVITE,
      ]) !== 1
    ) {
      problemas.push('convite: o banco não tem o convite novo');
    }
    if (
      contar(
        "SELECT COUNT(*) AS n FROM audit_log WHERE organization_id = ? AND acao = 'central.usuario.convidado'",
        [A.org],
      ) !== 1
    ) {
      problemas.push('convite: a trilha não registrou o convite');
    }

    // -----------------------------------------------------------------------
    // 3. Troca de perfil de outra pessoa.
    // -----------------------------------------------------------------------
    await aba.ir(`${BASE}${ROTA}`, 1600);
    await aba.avaliar(
      `(() => {
        const form = [...document.querySelectorAll('main form')]
          .find((f) => f.querySelector('input[name=vinculoId][value="${EQUIPE[0].vinculo}"]')
                    && f.querySelector('[name=perfilConvidado]'));
        if (!form) return 'sem formulário de perfil';
        const el = form.querySelector('[name=perfilConvidado]');
        Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value')
          .set.call(el, 'CLIENTE_CONSULTA');
        el.dispatchEvent(new Event('change', { bubbles: true }));
        form.requestSubmit(form.querySelector('button[type=submit]'));
        return 'enviado';
      })()`,
    );
    await esperar(3000);

    const trocado = JSON.parse(await aba.avaliar(MEDIR));
    await aba.capturar(`${DESTINO}/4-8-admin-perfil-1440.png`, true);
    console.log(`4-8-admin-perfil | avisos=${JSON.stringify(trocado.avisos).slice(0, 180)}`);
    if (!trocado.avisos.some((a) => /passou para o perfil/i.test(a))) {
      problemas.push('perfil: a tela não confirmou a troca');
    }
    const papelAgora = db.one('SELECT role_id FROM memberships WHERE id = ?', [EQUIPE[0].vinculo]);
    if (papelAgora?.role_id !== 'rol_cli_consulta') {
      problemas.push(`perfil: o banco ficou com ${JSON.stringify(papelAgora)}`);
    }

    // -----------------------------------------------------------------------
    // 4. Bloqueio em dois passos: o primeiro clique só pede confirmação.
    // -----------------------------------------------------------------------
    await aba.ir(`${BASE}${ROTA}`, 1600);
    await aba.avaliar(
      `(() => {
        const form = [...document.querySelectorAll('main form')]
          .find((f) => f.querySelector('input[name=acaoDoMembro][value=bloquear]')
                    && f.querySelector('input[name=vinculoId][value="${EQUIPE[0].vinculo}"]'));
        if (!form) return 'sem formulário de bloqueio';
        form.querySelector('button').click();
        return 'clicado';
      })()`,
    );
    await esperar(600);
    const pedindo = JSON.parse(await aba.avaliar(MEDIR));
    await aba.capturar(`${DESTINO}/4-8-admin-bloqueio-confirmar-1440.png`, true);
    if (!pedindo.botoes.some((b) => /Confirmar bloqueio/i.test(b))) {
      problemas.push('bloqueio: o primeiro clique não pediu confirmação');
    }
    const aindaAtiva = db.one('SELECT ativo FROM users WHERE id = ?', [EQUIPE[0].id]);
    if (Number(aindaAtiva?.ativo) !== 1) {
      problemas.push('bloqueio: o primeiro clique já bloqueou, sem confirmação');
    }

    await aba.avaliar(clicar('Confirmar bloqueio'));
    await esperar(3000);
    const bloqueado = JSON.parse(await aba.avaliar(MEDIR));
    await aba.capturar(`${DESTINO}/4-8-admin-bloqueio-1440.png`, true);
    console.log(`4-8-admin-bloqueio | avisos=${JSON.stringify(bloqueado.avisos).slice(0, 180)}`);
    if (!bloqueado.avisos.some((a) => /não entra mais na Central/i.test(a))) {
      problemas.push('bloqueio: a tela não confirmou o bloqueio');
    }
    const agoraBloqueada = db.one('SELECT ativo, bloqueado_em FROM users WHERE id = ?', [
      EQUIPE[0].id,
    ]);
    if (Number(agoraBloqueada?.ativo) !== 0 || !agoraBloqueada?.bloqueado_em) {
      problemas.push('bloqueio: o banco não registrou o bloqueio');
    }
    if (
      contar(
        'SELECT COUNT(*) AS n FROM sessions WHERE user_id = ? AND revogada_em IS NULL',
        [EQUIPE[0].id],
      ) !== 0
    ) {
      problemas.push('bloqueio: a sessão da pessoa bloqueada continua aberta');
    }

    // -----------------------------------------------------------------------
    // 5. Cancelamento do convite aberto.
    // -----------------------------------------------------------------------
    await aba.ir(`${BASE}${ROTA}`, 1600);
    await aba.avaliar(enviarDe('conviteId', CONVITE_ABERTO));
    await esperar(3000);

    const cancelado = JSON.parse(await aba.avaliar(MEDIR));
    await aba.capturar(`${DESTINO}/4-8-admin-convite-cancelado-1440.png`, true);
    console.log(`4-8-admin-cancelado | avisos=${JSON.stringify(cancelado.avisos).slice(0, 180)}`);
    if (!cancelado.avisos.some((a) => /não vale mais/i.test(a))) {
      problemas.push('cancelamento: a tela não confirmou o cancelamento');
    }
    const foiCancelado = db.one('SELECT cancelado_em FROM convites_usuario WHERE id = ?', [
      CONVITE_ABERTO,
    ]);
    if (!foiCancelado?.cancelado_em) {
      problemas.push('cancelamento: o convite continua aberto no banco');
    }
  }

  // -------------------------------------------------------------------------
  // 6. A tela aberta de aceite: link vencido, e depois o link que vale.
  // -------------------------------------------------------------------------
  await aba.limparCookies?.();
  for (const [rotulo, largura, altura, celular] of LARGURAS) {
    await aba.tamanho(largura, altura, celular);
    await aba.ir(`${BASE}${ROTA_CONVITE}?token=${TOKEN_VENCIDO}`, 1600);
    const vencido = JSON.parse(await aba.avaliar(MEDIR));
    const rolagem = await aba.avaliar('document.documentElement.scrollWidth');
    const janela = await aba.avaliar('window.innerWidth');
    await aba.capturar(`${DESTINO}/4-8-convite-vencido-${rotulo}.png`, true);
    console.log(`4-8-convite-vencido-${rotulo} | h1="${vencido.h1}" | largura=${rolagem}/${janela}`);
    if (rolagem > janela + 1) {
      problemas.push(`convite vencido (${rotulo}): a página rola na horizontal`);
    }
    if (!/não vale mais/i.test(vencido.h1)) {
      problemas.push(`convite vencido (${rotulo}): a tela não diz que o link morreu ("${vencido.h1}")`);
    }
    if (vencido.campos.length > 0) {
      problemas.push(`convite vencido (${rotulo}): a tela pede senha para um link morto`);
    }
  }

  for (const [rotulo, largura, altura, celular] of LARGURAS) {
    await aba.tamanho(largura, altura, celular);
    await aba.ir(`${BASE}${ROTA_CONVITE}?token=${TOKEN_ACEITE}`, 1600);
    const valido = JSON.parse(await aba.avaliar(MEDIR));
    const rolagem = await aba.avaliar('document.documentElement.scrollWidth');
    const janela = await aba.avaliar('window.innerWidth');
    await aba.capturar(`${DESTINO}/4-8-convite-${rotulo}.png`, true);
    console.log(`4-8-convite-${rotulo} | h1="${valido.h1}" | largura=${rolagem}/${janela}`);
    if (rolagem > janela + 1) {
      problemas.push(`aceite (${rotulo}): a página rola na horizontal`);
    }
    if (valido.h1 !== 'Criar o seu acesso') {
      problemas.push(`aceite (${rotulo}): a manchete é "${valido.h1}"`);
    }
    if (!valido.corpoTexto.includes(EMAIL_CONVIDADO)) {
      problemas.push(`aceite (${rotulo}): a tela não diz com qual e-mail a pessoa vai entrar`);
    }
    if (!/Financeiro/.test(valido.corpoTexto)) {
      problemas.push(`aceite (${rotulo}): a tela não diz qual perfil a pessoa recebeu`);
    }
  }

  // O aceite em si: a conta nasce e a tela manda entrar.
  await aba.tamanho(1440, 900, false);
  await aba.ir(`${BASE}${ROTA_CONVITE}?token=${TOKEN_ACEITE}`, 1600);
  await aba.avaliar(escrever('#aceite-nome', 'Pedro Convidado da Silva'));
  await aba.avaliar(escrever('#aceite-senha', SENHA_DO_ACEITE));
  await aba.avaliar(escrever('#aceite-confirmacao', SENHA_DO_ACEITE));
  await aba.avaliar(clicar('Criar a minha conta'));
  await esperar(4000);

  const aceito = JSON.parse(await aba.avaliar(MEDIR));
  await aba.capturar(`${DESTINO}/4-8-convite-aceito-1440.png`, true);
  console.log(
    `4-8-convite-aceito | h1="${aceito.h1}" | avisos=${JSON.stringify(aceito.avisos)} ` +
      `| erros=${JSON.stringify(aceito.erros)}`,
  );
  if (aceito.h1 !== 'Conta criada') {
    problemas.push(`aceite: depois de criar a conta a tela diz "${aceito.h1}"`);
  }
  const contaNova = db.one('SELECT id, escopo, email_confirmado_em FROM users WHERE email = ?', [
    EMAIL_CONVIDADO,
  ]);
  if (!contaNova || contaNova.escopo !== 'CLIENTE') {
    problemas.push(`aceite: a conta não nasceu como esperado ${JSON.stringify(contaNova)}`);
  } else {
    const vinculo = db.one(
      'SELECT organization_id, role_id FROM memberships WHERE user_id = ?',
      [contaNova.id],
    );
    if (vinculo?.organization_id !== A.org || vinculo?.role_id !== 'rol_cli_financeiro') {
      problemas.push(`aceite: o vínculo ficou ${JSON.stringify(vinculo)}`);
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
console.log('\nSem problemas: usuários da empresa e aceite de convite verificados.');
