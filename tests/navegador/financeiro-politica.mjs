/**
 * Verificação no navegador da política de suspensão por inadimplência
 * (tarefa 5.14; seções 5.5, 6.5 e 15).
 *
 *     CHROMIUM_BIN=<chromium> node tests/navegador/financeiro-politica.mjs
 *
 * Um comando, três larguras, três contas, e os três estados que a tela pode
 * ter: política não definida, política do padrão da Flex e política própria de
 * uma empresa. **Falha** quando o console tem erro, quando a página rola na
 * horizontal, quando o conteúdo é cortado, quando a tela oferece o formulário a
 * quem não pode gravar, quando o estado vazio deixa de dizer que nada é
 * suspenso, quando a régua de dias não bate com os números gravados, ou quando
 * algum link leva a rota que esta fase não construiu.
 *
 * As três contas são os três desenhos possíveis:
 *
 *  1. **financeiro** — lê e grava a política;
 *  2. **só leitura** — tem `financeiro.ler` e não `financeiro.editar`: vê a
 *     régua e **não** vê o formulário;
 *  3. **sem financeiro** — a tela diz o que falta, e não mostra número nenhum.
 *
 * A massa é própria, criada e removida por este script. Ela cobre o pior caso:
 * razão social de 140 caracteres e os dois extremos da régua (tolerância zero e
 * tolerância igual ao prazo de cancelamento).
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
const DESTINO = process.argv[2] ?? 'docs/relatorios/capturas/fase-5';
const ROTA = '/admin/financeiro/politica';
const ROTA_CONTAS = '/admin/financeiro';
const db = abrirBanco('var/flex-dev.sqlite');
const ts = new Date().toISOString();

// ---------------------------------------------------------------------------
// Massa
// ---------------------------------------------------------------------------

/** 140 caracteres: muito além de qualquer razão social, e é o ponto de ruptura. */
const RAZAO_LONGA =
  'Companhia Nacional de Leilões Judiciais e Extrajudiciais do Litoral Norte Paranaense ' +
  'e Regiões Metropolitanas Associadas Ltda';

const EMPRESAS = [
  // Com política própria gravada por este script: é a que mostra a régua cheia.
  {
    id: 'org_verif514_a',
    razao: RAZAO_LONGA,
    cnpj: '51400111000181',
    politica: { tolerancia: 5, cancelamento: 30, reativacao: 'AUTOMATICA' },
  },
  // Sem política própria: cai no padrão da Flex, que este script também grava.
  { id: 'org_verif514_b', razao: 'Beta Leilões Verificação 5.14 Ltda', cnpj: '51400111000182', politica: null },
  // Tolerância zero e cancelamento igual a ela: a régua degenerada, em que a
  // faixa de suspensão não existe e a tela não pode inventá-la.
  {
    id: 'org_verif514_c',
    razao: 'Gama Leilões Verificação 5.14 Ltda',
    cnpj: '51400111000183',
    politica: { tolerancia: 0, cancelamento: 0, reativacao: 'MANUAL' },
  },
];

/** O padrão da Flex durante a verificação. Restaurado ao fim, em `limpar()`. */
const PADRAO = { tolerancia: 10, cancelamento: 90, reativacao: 'MANUAL' };

const PAPEL_SO_LEITURA = 'rol_verif514_leitura';

const CONTAS = [
  { rotulo: 'financeiro', usuario: 'usr_verif514_f', nome: 'Fátima Financeiro', papel: 'rol_financeiro', le: true, grava: true },
  { rotulo: 'so-leitura', usuario: 'usr_verif514_l', nome: 'Lúcia Leitura', papel: PAPEL_SO_LEITURA, le: true, grava: false },
  { rotulo: 'sem-financeiro', usuario: 'usr_verif514_s', nome: 'Sara Suporte', papel: 'rol_suporte', le: false, grava: false },
];

function limpar() {
  for (const e of EMPRESAS) {
    // A trilha não é apagada: `audit_log` é append-only (lib/auditoria.ts), e a
    // chave estrangeira da organização é ON DELETE SET NULL.
    db.run('DELETE FROM politicas_inadimplencia WHERE organization_id = ?', [e.id]);
    db.run('DELETE FROM organizations WHERE id = ?', [e.id]);
  }
  // O padrão da Flex volta a vazio: ele é linha única do banco de
  // desenvolvimento, e deixá-lo com número de verificação seria a verificação
  // decidindo a política — exatamente o que a seção 15 proíbe.
  db.run(
    `UPDATE politicas_inadimplencia
        SET dias_tolerancia = NULL, dias_ate_cancelamento = NULL, reativacao = NULL,
            definida_por_user_id = NULL, definida_em = NULL, atualizado_em = ?
      WHERE alvo = 'PADRAO_FLEX'`,
    [ts],
  );
  for (const c of CONTAS) {
    db.run('DELETE FROM sessions WHERE user_id = ?', [c.usuario]);
    db.run('DELETE FROM memberships WHERE user_id = ?', [c.usuario]);
    db.run('DELETE FROM users WHERE id = ?', [c.usuario]);
  }
  db.run('DELETE FROM rate_limit_eventos WHERE chave LIKE ?', ['usr_verif514%']);
  db.run('DELETE FROM roles WHERE id = ?', [PAPEL_SO_LEITURA]);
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
  }

  db.run(
    `INSERT INTO roles (id, chave, nome, escopo, descricao)
     VALUES (?, 'VERIF514_SO_LEITURA', 'Financeiro (so leitura)', 'FLEX', ?)`,
    [
      PAPEL_SO_LEITURA,
      'Papel de massa da verificacao 5.14: le o financeiro e nao altera a politica.',
    ],
  );
  db.run(
    `INSERT INTO role_permissions (role_id, permission_id)
     SELECT ?, id FROM permissions WHERE chave = 'financeiro.ler'`,
    [PAPEL_SO_LEITURA],
  );

  for (const c of CONTAS) {
    db.run(
      `INSERT INTO users (id, escopo, nome, email, senha_hash, email_confirmado_em,
                          ultimo_acesso_em, criado_em, atualizado_em)
       VALUES (?, 'FLEX', ?, ?, 'nao-usada', ?, ?, ?, ?)`,
      [c.usuario, c.nome, `verif514${c.rotulo}@flex.test`, ts, ts, ts, ts],
    );
    db.run(
      `INSERT INTO memberships (id, user_id, organization_id, role_id, principal,
                                criado_em, atualizado_em)
       VALUES (?, ?, NULL, ?, 1, ?, ?)`,
      [`mem_${c.usuario}`, c.usuario, c.papel, ts, ts],
    );
  }

  // O padrão da Flex, assinado pela conta do financeiro desta verificação.
  db.run(
    `UPDATE politicas_inadimplencia
        SET dias_tolerancia = ?, dias_ate_cancelamento = ?, reativacao = ?,
            definida_por_user_id = ?, definida_em = ?, atualizado_em = ?
      WHERE alvo = 'PADRAO_FLEX'`,
    [PADRAO.tolerancia, PADRAO.cancelamento, PADRAO.reativacao, 'usr_verif514_f', ts, ts],
  );

  for (const e of EMPRESAS) {
    if (!e.politica) continue;
    db.run(
      `INSERT INTO politicas_inadimplencia
         (id, organization_id, alvo, dias_tolerancia, dias_ate_cancelamento, reativacao,
          definida_por_user_id, definida_em, criado_em, atualizado_em)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        `pin_${e.id}`,
        e.id,
        e.id,
        e.politica.tolerancia,
        e.politica.cancelamento,
        e.politica.reativacao,
        'usr_verif514_f',
        ts,
        ts,
        ts,
      ],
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
 * Sessão e cofre de CSRF da conta. O cookie de CSRF entra porque a tela
 * **grava**: em produção ele é emitido no login, e uma sessão criada direto no
 * banco nasce sem ele.
 */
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

const nav = await abrirNavegador(9389);
const aba = await novaAba(nav);

const problemas = [];

const LARGURAS = [
  ['1440', 1440, 900, false],
  ['390', 390, 844, true],
  ['320', 320, 700, true],
];

/** O que a tela afirma, mais os números que ela mostra. */
const MEDIR = `(() => {
  const visivel = (el) => {
    const r = el.getBoundingClientRect();
    const s = getComputedStyle(el);
    return r.width > 0 && r.height > 0 && s.visibility !== 'hidden' && s.display !== 'none';
  };
  const principal = document.querySelector('main#conteudo') || document.querySelector('main');
  const texto = (el) => (el ? el.textContent.replace(/\\s+/g, ' ').trim() : '');
  const cortados = [...principal.querySelectorAll('td, th, dd, dt, p, h1, h2, h3, span, label, legend, option')]
    .filter(visivel)
    .filter((el) => {
      const s = getComputedStyle(el);
      if (s.overflowX === 'auto' || s.overflowX === 'scroll') return false;
      if (s.textOverflow === 'ellipsis') return false;
      if (el.closest('.sr-only') || el.clientWidth <= 4) return false;
      // O <select> encurta o rótulo da opção por desenho do próprio navegador:
      // medir a opção acusaria corte em toda lista com nome longo.
      if (el.tagName === 'OPTION') return false;
      return el.scrollWidth > el.clientWidth + 2;
    })
    .map((el) => el.tagName + ':' + texto(el).slice(0, 40));
  return JSON.stringify({
    h1: texto(principal.querySelector('h1')),
    tituloDaAba: document.title,
    secoes: [...principal.querySelectorAll('h2')].filter(visivel).map(texto),
    campos: [...principal.querySelectorAll('input:not([type=hidden]), select, textarea')]
      .filter(visivel)
      .map((el) => el.getAttribute('name')),
    botoes: [...principal.querySelectorAll('button')].filter(visivel).map(texto),
    avisos: [...principal.querySelectorAll('[role=status], [role=alert]')].filter(visivel).map(texto),
    etiquetas: [...principal.querySelectorAll('span.rounded-full')].filter(visivel).map(texto),
    // As faixas da régua, na ordem em que a tela as desenha.
    faixas: [...principal.querySelectorAll('ol > li')].filter(visivel).map(texto),
    links: [...principal.querySelectorAll('a')].map((a) => ({
      href: new URL(a.getAttribute('href'), location.origin).pathname,
      rotulo: texto(a),
    })),
    cortados,
    corpoTexto: texto(principal),
  });
})()`;

/** Rotas que existem nesta fase. Link para fora delas é promessa quebrada. */
const ROTAS_PERMITIDAS = [
  '/admin',
  '/admin/interessados',
  '/admin/funil',
  '/admin/clientes',
  '/admin/configuracoes/documentos',
  '/admin/login',
  ROTA,
  ROTA_CONTAS,
  // As outras telas do financeiro, porque este script passa pelas contas a
  // receber no fim, para conferir o atalho — e lá estão os atalhos delas.
  '/admin/financeiro/avulsa',
  '/admin/financeiro/conciliacao',
  '/admin/financeiro/relatorios',
  '/admin/financeiro/exportar',
];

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

function clicar(rotulo) {
  return `(() => {
    const alvo = [...document.querySelectorAll('main button')]
      .find((b) => b.textContent.replace(/\\s+/g, ' ').trim().startsWith(${JSON.stringify(rotulo)}));
    if (!alvo) return 'sem botão ${rotulo}';
    alvo.click();
    return 'clicado';
  })()`;
}

const esperar = (ms) => new Promise((r) => setTimeout(r, ms));

async function medir(nome, url) {
  await aba.ir(url, 1800);
  const rolagem = await aba.avaliar('document.documentElement.scrollWidth');
  const janela = await aba.avaliar('window.innerWidth');
  const m = JSON.parse(await aba.avaliar(MEDIR));
  const arquivo = await aba.capturar(`${DESTINO}/${nome}.png`, true);
  console.log(
    `${nome} | h1="${m.h1}" | campos=${m.campos.length} | faixas=${m.faixas.length} | largura=${rolagem}/${janela} | ${arquivo}`,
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
  return m;
}

try {
  for (const [rotulo, largura, altura, movel] of LARGURAS) {
    await aba.tamanho(largura, altura, movel);

    for (const conta of CONTAS) {
      const cookies = cookiesDe(conta);
      await aba.cookie(NOME_COOKIE.FLEX, cookies.sessao, '/admin');
      await aba.cookie(cookies.csrf.nome, cookies.csrf.valor, '/');

      // --- o padrão da Flex ------------------------------------------------
      const nomePadrao = `5-14-politica-padrao-${conta.rotulo}-${rotulo}`;
      const padrao = await medir(nomePadrao, `${BASE}${ROTA}`);

      if (!conta.le) {
        if (!/não tem acesso ao financeiro/i.test(padrao.corpoTexto)) {
          problemas.push(`${nomePadrao}: a tela não diz que falta a permissão`);
        }
        // Nenhum número de política aparece para quem não lê.
        if (/tolerância/i.test(padrao.corpoTexto)) {
          problemas.push(`${nomePadrao}: mostrou a régua a quem não tem financeiro.ler`);
        }
        if (padrao.campos.length > 0) {
          problemas.push(`${nomePadrao}: ofereceu campo a quem não tem financeiro.ler`);
        }
        continue;
      }

      if (padrao.h1 !== 'Política de inadimplência') {
        problemas.push(`${nomePadrao}: h1 "${padrao.h1}"`);
      }
      if (!padrao.corpoTexto.includes(`${PADRAO.tolerancia} dias`)) {
        problemas.push(`${nomePadrao}: a tolerância gravada (${PADRAO.tolerancia}) não aparece`);
      }
      if (!padrao.corpoTexto.includes('Espera liberação da Flex')) {
        problemas.push(`${nomePadrao}: a reativação gravada não aparece`);
      }
      // Régua do padrão (10 / 90): avisar, suspender e cancelar, nesta ordem.
      const esperadas = ['Dias 1 a 10', 'Dias 11 a 89', 'Dia 90 em diante'];
      for (const faixa of esperadas) {
        if (!padrao.faixas.some((f) => f.includes(faixa))) {
          problemas.push(
            `${nomePadrao}: falta a faixa "${faixa}" na régua (${JSON.stringify(padrao.faixas)})`,
          );
        }
      }
      // O formulário só para quem grava.
      const temFormulario = padrao.campos.includes('dias_tolerancia');
      if (conta.grava && !temFormulario) {
        problemas.push(`${nomePadrao}: quem grava não recebeu o formulário`);
      }
      if (!conta.grava) {
        if (temFormulario) {
          problemas.push(`${nomePadrao}: ofereceu o formulário a quem só lê`);
        }
        if (!/só lê/i.test(padrao.corpoTexto)) {
          problemas.push(`${nomePadrao}: a tela não diz por que não há formulário`);
        }
      }

      // --- empresa com política própria ------------------------------------
      const comPropria = EMPRESAS[0];
      const nomePropria = `5-14-politica-propria-${conta.rotulo}-${rotulo}`;
      const propria = await medir(nomePropria, `${BASE}${ROTA}?cliente=${comPropria.id}`);
      if (!propria.etiquetas.some((e) => /própria desta empresa/i.test(e))) {
        problemas.push(
          `${nomePropria}: a tela não diz que a política é da empresa (${JSON.stringify(propria.etiquetas)})`,
        );
      }
      if (!propria.faixas.some((f) => f.includes('Dias 1 a 5'))) {
        problemas.push(`${nomePropria}: a régua da empresa não bate com os 5 dias gravados`);
      }

      // --- empresa que herda o padrão --------------------------------------
      const herdeira = EMPRESAS[1];
      const nomeHerda = `5-14-politica-herdada-${conta.rotulo}-${rotulo}`;
      const herda = await medir(nomeHerda, `${BASE}${ROTA}?cliente=${herdeira.id}`);
      if (!/segue o padrão da Flex/i.test(herda.corpoTexto)) {
        problemas.push(`${nomeHerda}: a tela não avisa que a empresa herda o padrão`);
      }
      if (!herda.corpoTexto.includes(`${PADRAO.tolerancia} dias`)) {
        problemas.push(`${nomeHerda}: a régua herdada não mostra o número do padrão`);
      }

      // --- a régua degenerada ----------------------------------------------
      const rente = EMPRESAS[2];
      const nomeRente = `5-14-politica-rente-${conta.rotulo}-${rotulo}`;
      const degenerada = await medir(nomeRente, `${BASE}${ROTA}?cliente=${rente.id}`);
      // Tolerância zero e cancelamento zero: só a faixa de cancelar existe, e
      // ela começa no dia 1. Faixa inventada aqui seria a tela afirmando regra
      // que o serviço não tem.
      if (degenerada.faixas.length !== 1) {
        problemas.push(
          `${nomeRente}: ${degenerada.faixas.length} faixas numa régua que só tem cancelamento`,
        );
      }
      if (!degenerada.faixas.some((f) => f.includes('Dia 1 em diante'))) {
        problemas.push(`${nomeRente}: a faixa de cancelamento não começa no dia 1`);
      }
      if (/Avisar|Suspender/i.test(degenerada.faixas.join(' '))) {
        problemas.push(`${nomeRente}: inventou faixa de aviso ou suspensão onde não há`);
      }

      // --- id que não é da carteira ----------------------------------------
      const nomeInvalido = `5-14-politica-id-invalido-${conta.rotulo}-${rotulo}`;
      const invalido = await medir(nomeInvalido, `${BASE}${ROTA}?cliente=org_que_nao_existe`);
      if (!/não está na carteira/i.test(invalido.corpoTexto)) {
        problemas.push(`${nomeInvalido}: o id inexistente não devolveu aviso`);
      }
      if (/Beta Leilões Verificação|Companhia Nacional/.test(invalido.h1)) {
        problemas.push(`${nomeInvalido}: o id inexistente trouxe nome de empresa`);
      }
    }
  }

  // -------------------------------------------------------------------------
  // Gravação de verdade: definir, conferir a régua, e desligar
  // -------------------------------------------------------------------------
  await aba.tamanho(1440, 900, false);
  const financeiro = CONTAS.find((c) => c.grava);
  const cookiesFin = cookiesDe(financeiro);
  await aba.cookie(NOME_COOKIE.FLEX, cookiesFin.sessao, '/admin');
  await aba.cookie(cookiesFin.csrf.nome, cookiesFin.csrf.valor, '/');

  const alvoDaGravacao = EMPRESAS[1].id;
  await medir('5-14-politica-gravar-antes', `${BASE}${ROTA}?cliente=${alvoDaGravacao}`);

  console.log(await aba.avaliar(escrever('#pol-tolerancia', '3')));
  console.log(await aba.avaliar(escrever('#pol-cancelamento', '45')));
  console.log(
    await aba.avaliar(
      `(() => {
        const el = document.querySelector('main #pol-reativacao-automatica');
        if (!el) return 'sem radio';
        el.click();
        return el.checked ? 'marcado' : 'nao marcou';
      })()`,
    ),
  );
  console.log(await aba.avaliar(clicar('Definir política')));
  await esperar(2200);

  const gravado = JSON.parse(await aba.avaliar(MEDIR));
  await aba.capturar(`${DESTINO}/5-14-politica-gravada.png`, true);
  if (!/Política gravada/i.test(gravado.corpoTexto)) {
    problemas.push('gravação: a tela não confirmou a política gravada');
  }
  if (!gravado.faixas.some((f) => f.includes('Dias 1 a 3'))) {
    problemas.push(`gravação: a régua não acompanhou os 3 dias (${JSON.stringify(gravado.faixas)})`);
  }
  if (!gravado.faixas.some((f) => f.includes('Dia 45 em diante'))) {
    problemas.push('gravação: a régua não acompanhou o prazo de cancelamento');
  }
  if (!/Volta sozinha ao quitar/.test(gravado.corpoTexto)) {
    problemas.push('gravação: a reativação escolhida não apareceu na política vigente');
  }
  // E o histórico passou a existir, com autor e os dois valores.
  if (!gravado.corpoTexto.includes('Histórico de alterações')) {
    problemas.push('gravação: a tela perdeu a seção de histórico');
  }
  if (!new RegExp(`Dias de tolerância.*vazio.*3`).test(gravado.corpoTexto)) {
    problemas.push('gravação: o histórico não mostra o valor anterior e o novo');
  }
  if (!gravado.corpoTexto.includes(financeiro.nome)) {
    problemas.push('gravação: o histórico não diz quem gravou');
  }

  // Desligar: pelo botão, que é o caminho que a pessoa tem. Apagar os campos
  // à mão não desliga nada — o rádio marcado não se desmarca —, e é por isso
  // que o botão existe (achado da revisão da 5.14).
  await medir(`5-14-politica-desligar-antes`, `${BASE}${ROTA}?cliente=${alvoDaGravacao}`);
  console.log(await aba.avaliar(clicar('Desligar a política')));
  await esperar(2200);

  const desligado = JSON.parse(await aba.avaliar(MEDIR));
  await aba.capturar(`${DESTINO}/5-14-politica-desligada.png`, true);
  if (!/Política desligada/i.test(desligado.corpoTexto)) {
    problemas.push('desligamento: a tela não confirmou que a política saiu');
  }
  // A empresa volta ao padrão da Flex, que continua definido.
  if (!/segue o padrão da Flex/i.test(desligado.corpoTexto)) {
    problemas.push('desligamento: a empresa não voltou a seguir o padrão');
  }
  // E o histórico guarda quem desligou e o que havia antes.
  if (!/desligou a política/i.test(desligado.corpoTexto)) {
    problemas.push('desligamento: o histórico não registra quem desligou');
  }

  // -------------------------------------------------------------------------
  // O estado honesto: nenhuma política em lugar nenhum
  // -------------------------------------------------------------------------
  db.run(
    `UPDATE politicas_inadimplencia
        SET dias_tolerancia = NULL, dias_ate_cancelamento = NULL, reativacao = NULL,
            definida_por_user_id = NULL, definida_em = NULL, atualizado_em = ?
      WHERE alvo = 'PADRAO_FLEX'`,
    [ts],
  );

  for (const [rotulo, largura, altura, movel] of LARGURAS) {
    await aba.tamanho(largura, altura, movel);
    const nome = `5-14-politica-vazia-${rotulo}`;
    const vazia = await medir(nome, `${BASE}${ROTA}`);
    if (!/Política não definida/i.test(vazia.corpoTexto)) {
      problemas.push(`${nome}: o estado vazio não se declara não definido`);
    }
    if (!/nenhuma suspensão acontece/i.test(vazia.corpoTexto)) {
      problemas.push(`${nome}: o estado vazio não diz que nada é suspenso`);
    }
    // E nenhuma régua inventada a partir de campo nulo.
    if (vazia.faixas.length > 0) {
      problemas.push(`${nome}: desenhou régua sem política (${JSON.stringify(vazia.faixas)})`);
    }
    if (/Dias? \d/.test(vazia.corpoTexto.replace(/No máximo \d+ dias?/g, ''))) {
      problemas.push(`${nome}: o estado vazio mostra número de dias`);
    }

    // A empresa sem política própria herda o nada, e diz isso.
    const nomeHerdaNada = `5-14-politica-vazia-empresa-${rotulo}`;
    const herdaNada = await medir(nomeHerdaNada, `${BASE}${ROTA}?cliente=${EMPRESAS[1].id}`);
    if (!/Política não definida/i.test(herdaNada.corpoTexto)) {
      problemas.push(`${nomeHerdaNada}: a empresa sem régua não se declara sem régua`);
    }
  }

  // --- o atalho das contas a receber ---------------------------------------
  await aba.tamanho(1440, 900, false);
  const contas = await medir('5-14-politica-atalho-contas', `${BASE}${ROTA_CONTAS}`);
  if (!contas.links.some((l) => l.href === ROTA)) {
    problemas.push('contas a receber: não há atalho para a política');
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
console.log('\nSem problemas: política de inadimplência verificada em 1440, 390 e 320 px.');
