/**
 * Verificação no navegador das versões e das notas de versão (tarefa 6.16;
 * seção 6.9).
 *
 *     CHROMIUM_BIN=<chromium> node tests/navegador/releases.mjs
 *
 * Um comando, três larguras, três contas, mais o ciclo: cadastrar versão,
 * acrescentar nota, agendar atualização e avançar o estado até a falha com
 * causa. **Falha** quando o console tem erro, quando a página rola na
 * horizontal, quando o conteúdo é cortado, quando a tela mostra as versões a
 * quem não tem `infra.ler`, quando o estado vazio deixa de dizer o que fazer,
 * quando a contagem do cabeçalho não bate com as linhas, quando o seletor
 * oferece transição que não existe, quando a causa da falha não aparece, ou
 * quando algum link leva a rota que esta fase não construiu.
 *
 * As três contas são os três desenhos possíveis:
 *
 *  1. **técnico** — tem `infra.ler` e `release.gerenciar`: é quem cadastra;
 *  2. **suporte** — tem `infra.ler` e **não** tem `release.gerenciar`: vê a
 *     tela inteira sem um único formulário;
 *  3. **sem infraestrutura** — perfil comercial: a tela diz o que falta, e não
 *     mostra versão nem cliente nenhum.
 *
 * A massa é própria, criada e removida por este script, e cobre o pior caso:
 * número de versão de 40 caracteres (o limite da coluna) sem um espaço onde
 * quebrar, resumo de 400, título de nota de 200 sem espaço, causa de falha de
 * 2.000, razão social de 140, versão sem nota nenhuma e versão sem atualização
 * nenhuma.
 */
import { carregarEnvLocal } from '../../lib/config/env-local.ts';
carregarEnvLocal();

const { abrirBanco } = await import('../../lib/db/driver.ts');
const { criarSessao } = await import('../../lib/auth/sessao.ts');
const { NOME_COOKIE } = await import('../../lib/auth/cookie.ts');
const { nomeCookieCsrf, vinculoDe } = await import('../../lib/seguranca/csrf-comum.ts');
const { gerarTokenCsrf } = await import('../../lib/seguranca/csrf.ts');
const { CAMPOS_RELEASE } = await import('../../lib/releases/releases-tipos.ts');
const { abrirNavegador, novaAba } = await import('./cdp.mjs');

const BASE = process.env.APP_URL ?? process.env.VERIF_BASE ?? 'http://localhost:3001';
const DESTINO = process.argv[2] ?? 'docs/relatorios/capturas/fase-6';
const ROTA = '/admin/releases';
const db = abrirBanco('var/flex-dev.sqlite');
const ts = new Date().toISOString();
/** Uma hora à frente: o agendamento que o servidor aceita. */
const FUTURO = new Date(Date.parse(ts) + 60 * 60 * 1000);

// ---------------------------------------------------------------------------
// Massa
// ---------------------------------------------------------------------------

/** 140 caracteres: muito além de qualquer razão social, e é o ponto de ruptura. */
const RAZAO_LONGA =
  'Companhia Nacional de Leilões Judiciais e Extrajudiciais do Litoral Norte Paranaense ' +
  'e Regiões Metropolitanas Associadas Ltda';

/** 40 caracteres, o limite da coluna `versao`, sem espaço para quebrar. */
const VERSAO_LONGA = '2026.11.29-rc1+homologacao.acervo.b7f3e9';

/** 400 caracteres, o limite do resumo. */
const RESUMO_LONGO =
  'Entrega do trimestre: relatório de carteira por consultor, busca de lote reescrita e a correção do total da fatura com desconto proporcional. '.repeat(
    3,
  );

/** 200 caracteres, o limite do título da nota, sem espaço onde quebrar. */
const TITULO_NOTA_LONGO =
  'RelatorioDeCarteiraPorConsultorComRecorteDeOrigemCampanhaEEtapaDoFunilIncluindoExportacaoEmPlanilhaEEnvioAgendadoPorEmailParaAEquipeComercialTodaSegundaFeiraDeManhaSemIntervencaoHumanaNenhumaAqui';

/** 2.000 caracteres, o limite da causa da falha. */
const CAUSA_LONGA =
  'A migração do acervo estourou a janela combinada de quatro horas. ' +
  'O índice da tabela de lotes foi reconstruído duas vezes porque o dump veio sem as estatísticas do planejador. '.repeat(
    17,
  );

const EMPRESAS = [
  {
    id: 'org_verif616_a',
    razao: RAZAO_LONGA,
    cnpj: '61600111000181',
    status: 'ATIVO',
    ambiente: { id: 'env_verif616_a', nome: 'Produção', tipo: 'PRODUCAO' },
  },
  {
    id: 'org_verif616_b',
    razao: 'Beta Leilões Verificação 6.16 Ltda',
    cnpj: '61600111000182',
    status: 'ATIVO',
    ambiente: { id: 'env_verif616_b', nome: 'Homologação', tipo: 'HOMOLOGACAO' },
  },
];

const VERSOES = [
  // A versão do ciclo completo: notas dos três tipos, duas atualizações, uma
  // concluída e uma que falhou com a causa longa.
  {
    id: 'rls_verif616_a',
    versao: VERSAO_LONGA,
    tipo: 'MAIOR',
    resumo: RESUMO_LONGO.slice(0, 400),
    publicado: '2026-11-20',
    rollback:
      'Voltar a imagem anterior do serviço e restaurar o dump das 23h. A janela de reversão é de 40 minutos.',
    notas: [
      { id: 'rln_verif616_1', tipo: 'FUNCIONALIDADE', titulo: TITULO_NOTA_LONGO },
      { id: 'rln_verif616_2', tipo: 'MELHORIA', titulo: 'Busca de lote três vezes mais rápida' },
      {
        id: 'rln_verif616_3',
        tipo: 'CORRECAO',
        titulo: 'Corrige o total da fatura com desconto proporcional',
        detalhe: 'Afetava só fatura com desconto lançado depois da emissão.',
      },
    ],
    deployments: [
      {
        id: 'dpl_verif616_1',
        org: 'org_verif616_a',
        ambiente: 'env_verif616_a',
        estado: 'CONCLUIDO',
      },
      {
        id: 'dpl_verif616_2',
        org: 'org_verif616_b',
        ambiente: 'env_verif616_b',
        estado: 'FALHOU',
        causa: CAUSA_LONGA.slice(0, 2000),
      },
    ],
  },
  // Rascunho sem nota e sem atualização: os dois estados vazios da ficha.
  {
    id: 'rls_verif616_b',
    versao: '2.5.0',
    tipo: 'CORRECAO',
    resumo: null,
    publicado: null,
    rollback: null,
    notas: [],
    deployments: [],
  },
];

const CONTAS = [
  {
    rotulo: 'tecnico',
    usuario: 'usr_verif616_t',
    nome: 'Tadeu Técnico',
    papel: 'rol_tecnico',
    le: true,
    edita: true,
  },
  {
    rotulo: 'suporte',
    usuario: 'usr_verif616_s',
    nome: 'Sueli Suporte',
    papel: 'rol_suporte',
    le: true,
    edita: false,
  },
  {
    rotulo: 'sem-infra',
    usuario: 'usr_verif616_c',
    nome: 'Carla Comercial',
    papel: 'rol_comercial',
    le: false,
    edita: false,
  },
];

/**
 * Apaga a massa, insistindo quando o banco está travado.
 *
 * O servidor de desenvolvimento escreve em `sessions` e `rate_limit_eventos` no
 * mesmo arquivo SQLite, e a limpeza do `finally` chega junto de uma dessas
 * escritas: sem a insistência, o script morria com `database is locked` **depois**
 * de ter encontrado problemas, e os problemas nunca eram impressos.
 */
function limpar(tentativas = 6) {
  for (let i = 1; i <= tentativas; i += 1) {
    try {
      apagarMassa();
      return;
    } catch (erro) {
      if (erro?.errcode !== 5 || i === tentativas) throw erro;
      // Espera ocupada de propósito: `limpar` roda no `finally`, que não é
      // assíncrono, e 60 ms por tentativa bastam para a escrita do servidor sair.
      const ate = Date.now() + 60;
      while (Date.now() < ate) {
        /* aguarda o banco destravar */
      }
    }
  }
}

function apagarMassa() {
  for (const v of VERSOES) {
    db.run('DELETE FROM deployments WHERE release_id = ?', [v.id]);
    db.run('DELETE FROM release_notas WHERE release_id = ?', [v.id]);
    db.run('DELETE FROM releases WHERE id = ?', [v.id]);
  }
  // A massa do ciclo é criada pela própria tela: apaga pelo número da versão.
  db.run("DELETE FROM releases WHERE versao LIKE 'verif616%'");
  for (const e of EMPRESAS) {
    db.run('DELETE FROM deployments WHERE organization_id = ?', [e.id]);
    db.run('DELETE FROM environments WHERE organization_id = ?', [e.id]);
    db.run('DELETE FROM infrastructures WHERE organization_id = ?', [e.id]);
    db.run('DELETE FROM organization_status_transicoes WHERE organization_id = ?', [e.id]);
    db.run('DELETE FROM organizations WHERE id = ?', [e.id]);
  }
  for (const c of CONTAS) {
    db.run('DELETE FROM sessions WHERE user_id = ?', [c.usuario]);
    db.run('DELETE FROM memberships WHERE user_id = ?', [c.usuario]);
    db.run('DELETE FROM audit_log WHERE ator_user_id = ?', [c.usuario]);
    db.run('DELETE FROM users WHERE id = ?', [c.usuario]);
  }
  db.run('DELETE FROM rate_limit_eventos WHERE chave LIKE ?', ['usr_verif616%']);
}

/**
 * Leva a empresa até `ATIVO` pelo caminho que o banco exige: o gatilho da
 * migração `011` recusa `UPDATE organizations SET status` sem a linha de
 * histórico com o mesmo de/para e instante posterior ao anterior.
 */
function promover(org) {
  const minuto = (n) => new Date(Date.parse(ts) + n * 60_000).toISOString();
  [
    ['PROSPECT', 'EM_IMPLANTACAO'],
    ['EM_IMPLANTACAO', 'ATIVO'],
  ].forEach(([de, para], i) => {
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
      [c.usuario, c.nome, `verif616${c.rotulo}@flex.test`, ts, ts, ts, ts],
    );
    db.run(
      `INSERT INTO memberships (id, user_id, organization_id, role_id, principal,
                                criado_em, atualizado_em)
       VALUES (?, ?, NULL, ?, 1, ?, ?)`,
      [`mem_${c.usuario}`, c.usuario, c.papel, ts, ts],
    );
  }

  for (const e of EMPRESAS) {
    // Nasce PROSPECT sempre: o gatilho da `011` recusa empresa que nasce em
    // outro estado, porque cadastro não é contratação.
    db.run(
      `INSERT INTO organizations (id, razao_social, nome_fantasia, cnpj, status, status_em,
                                  cliente_desde, criado_em, atualizado_em)
       VALUES (?, ?, ?, ?, 'PROSPECT', ?, ?, ?, ?)`,
      [e.id, e.razao, e.razao.slice(0, 40), e.cnpj, ts, '2026-02-10', ts, ts],
    );
    promover(e.id);

    db.run(
      `INSERT INTO infrastructures
         (id, organization_id, provedor, responsabilidade_financeira, vigencia_inicio,
          criado_em, atualizado_em)
       VALUES (?, ?, 'Provedor de verificação', 'FATURADO_FLEX', '2026-01-01', ?, ?)`,
      [`inf_${e.id}`, e.id, ts, ts],
    );
    db.run(
      `INSERT INTO environments
         (id, organization_id, infrastructure_id, nome, tipo, criado_em, atualizado_em)
       VALUES (?, ?, ?, ?, ?, ?, ?)`,
      [e.ambiente.id, e.id, `inf_${e.id}`, e.ambiente.nome, e.ambiente.tipo, ts, ts],
    );
  }

  for (const v of VERSOES) {
    db.run(
      `INSERT INTO releases
         (id, versao, tipo, resumo, publicado_em, estrategia_rollback, criado_em, atualizado_em)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
      [v.id, v.versao, v.tipo, v.resumo, v.publicado, v.rollback, ts, ts],
    );

    let ordem = 0;
    for (const n of v.notas) {
      ordem += 10;
      db.run(
        `INSERT INTO release_notas
           (id, release_id, tipo, titulo, detalhe, ordem, criado_em, atualizado_em)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
        [n.id, v.id, n.tipo, n.titulo, n.detalhe ?? null, ordem, ts, ts],
      );
    }

    for (const d of v.deployments) {
      const concluido = d.estado === 'CONCLUIDO' ? ts : null;
      const falhou = d.estado === 'FALHOU' ? ts : null;
      db.run(
        `INSERT INTO deployments
           (id, organization_id, release_id, environment_id, estado, agendado_para,
            iniciado_em, concluido_em, falhou_em, causa_falha, criado_em, atualizado_em)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        [
          d.id,
          d.org,
          v.id,
          d.ambiente,
          d.estado,
          '2026-11-21T02:00:00.000Z',
          '2026-11-21T02:05:00.000Z',
          concluido,
          falhou,
          d.causa ?? null,
          ts,
          ts,
        ],
      );
      if (d.estado === 'CONCLUIDO') {
        db.run(
          'UPDATE environments SET versao_sistema = ?, atualizado_sistema_em = ? WHERE id = ?',
          [v.versao, ts, d.ambiente],
        );
      }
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

const nav = await abrirNavegador(9398);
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
    // O que cada seletor de estado oferece: transição inventada aparece aqui.
    opcoesDeEstado: [
      ...principal.querySelectorAll('select[name="${CAMPOS_RELEASE.estado}"] option'),
    ].map((o) => o.getAttribute('value')).filter((v) => v !== null && v !== ''),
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

/** Rotas que existem nesta fase. Link para fora delas é promessa quebrada. */
const ROTAS_PERMITIDAS = [
  '/admin',
  '/admin/interessados',
  '/admin/funil',
  '/admin/clientes',
  '/admin/financeiro',
  '/admin/infraestrutura',
  '/admin/implantacao',
  '/admin/suporte',
  '/admin/configuracoes/documentos',
  '/admin/login',
  ROTA,
];

/** A rota é conhecida, ou é a ficha de alguma versão. */
function rotaPermitida(href) {
  if (ROTAS_PERMITIDAS.includes(href)) return true;
  return new RegExp(`^${ROTA}/[A-Za-z0-9_+.-]+$`).test(href);
}

const esperar = (ms) => new Promise((r) => setTimeout(r, ms));

/** A largura que a próxima medição tem de encontrar. */
let larguraEsperada = 0;

/**
 * Aplica o tamanho e **confere** que ele valeu.
 *
 * `aba.tamanho` usa `tentar`, que engole a falha, e a captura de página inteira
 * (`captureBeyondViewport`) deixa as métricas do viewport alteradas. Sem a
 * conferência, a tela era medida numa largura que ninguém pediu e a verificação
 * de celular passava sem ter acontecido (ver D-B57).
 */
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

/** Abre um formulário escondido atrás de um botão, pelo rótulo dele. */
const abrirPor = (rotulo) => `(() => {
  const alvo = [...document.querySelectorAll('main button')].find(
    (b) => b.textContent.replace(/\\s+/g, ' ').trim() === ${JSON.stringify(rotulo)},
  );
  if (!alvo) return 'sem o botão ' + ${JSON.stringify(rotulo)};
  alvo.click();
  return 'aberto';
})()`;

/** Preenche campos por `name` e envia o formulário que os contém. */
const preencherEEnviar = (valores) => `(() => {
  const nomes = Object.keys(${JSON.stringify(valores)});
  const valores = ${JSON.stringify(valores)};
  const primeiro = document.querySelector('main [name="' + nomes[0] + '"]');
  if (!primeiro) return 'sem o campo ' + nomes[0];
  const form = primeiro.closest('form');
  if (!form) return 'o campo ' + nomes[0] + ' não está num formulário';
  for (const nome of nomes) {
    const el = form.elements.namedItem(nome);
    if (!el) return 'sem o campo ' + nome + ' no formulário';
    el.focus();
    el.value = valores[nome];
    el.dispatchEvent(new Event('input', { bubbles: true }));
    el.dispatchEvent(new Event('change', { bubbles: true }));
  }
  form.requestSubmit(form.querySelector('button[type=submit]'));
  return 'enviado';
})()`;

/** O valor local (sem fuso) que o campo `datetime-local` entende. */
function paraCampoLocal(data) {
  const p = (n) => String(n).padStart(2, '0');
  return `${data.getFullYear()}-${p(data.getMonth() + 1)}-${p(data.getDate())}T${p(
    data.getHours(),
  )}:${p(data.getMinutes())}`;
}

try {
  const cookiesTec = cookiesDe(CONTAS[0]);

  // -------------------------------------------------------------------------
  // As três contas, nas três larguras
  // -------------------------------------------------------------------------
  for (const conta of CONTAS) {
    const cookies = conta === CONTAS[0] ? cookiesTec : cookiesDe(conta);
    await aba.cookie(NOME_COOKIE.FLEX, cookies.sessao);
    await aba.cookie(cookies.csrf.nome, cookies.csrf.valor);

    for (const [rotulo, largura, altura, movel] of LARGURAS) {
      await ajustar(largura, altura, movel);

      const lista = await medir(`6-16-lista-${conta.rotulo}-${rotulo}`, `${BASE}${ROTA}`);

      if (!conta.le) {
        if (!/não acessa as versões/i.test(lista.corpoTexto)) {
          problemas.push(
            `${conta.rotulo} ${rotulo}: a tela não diz que o perfil não acessa as versões`,
          );
        }
        if (new RegExp(VERSAO_LONGA.slice(0, 12)).test(lista.corpoTexto)) {
          problemas.push(`${conta.rotulo} ${rotulo}: versão vazou para quem não tem infra.ler`);
        }
        continue;
      }

      if (!/^Versões$/.test(lista.h1)) {
        problemas.push(`${conta.rotulo} ${rotulo}: o h1 da lista é "${lista.h1}"`);
      }
      if (!new RegExp(VERSAO_LONGA.slice(0, 12)).test(lista.corpoTexto)) {
        problemas.push(`${conta.rotulo} ${rotulo}: a versão da massa não aparece na lista`);
      }
      if (!/rascunho/i.test(lista.corpoTexto)) {
        problemas.push(`${conta.rotulo} ${rotulo}: a lista não marca o rascunho`);
      }
      // Cadastrar versão exige `release.gerenciar`: o botão não existe para
      // quem só lê, e botão que leva a "sem permissão" ensina errado.
      const temCadastro = lista.botoes.some((b) => /Nova versão/i.test(b));
      if (conta.edita !== temCadastro) {
        problemas.push(
          `${conta.rotulo} ${rotulo}: o botão de nova versão ${
            temCadastro ? 'aparece' : 'falta'
          } e deveria ${conta.edita ? 'aparecer' : 'faltar'}`,
        );
      }

      // A ficha da versão do ciclo completo.
      const ficha = await medir(
        `6-16-ficha-${conta.rotulo}-${rotulo}`,
        `${BASE}${ROTA}/rls_verif616_a`,
      );
      for (const esperado of ['Funcionalidade', 'Melhoria', 'Correção']) {
        if (!new RegExp(esperado).test(ficha.corpoTexto)) {
          problemas.push(`${conta.rotulo} ${rotulo}: a ficha não agrupa "${esperado}"`);
        }
      }
      if (!/Causa da falha/i.test(ficha.corpoTexto)) {
        problemas.push(`${conta.rotulo} ${rotulo}: a ficha não mostra a causa da falha`);
      }
      if (!new RegExp(RAZAO_LONGA.slice(0, 25)).test(ficha.corpoTexto)) {
        problemas.push(`${conta.rotulo} ${rotulo}: a ficha não nomeia o cliente coberto`);
      }
      if (conta.edita) {
        // De `CONCLUIDO` só sai `REVERTIDO`; de `FALHOU`, `EXECUTANDO` e
        // `REVERTIDO`. Qualquer outra opção é transição inventada.
        const fora = ficha.opcoesDeEstado.filter(
          (e) => !['REVERTIDO', 'EXECUTANDO'].includes(e),
        );
        if (fora.length > 0) {
          problemas.push(
            `${conta.rotulo} ${rotulo}: o seletor oferece transição que não existe: ${JSON.stringify(fora)}`,
          );
        }
      } else if (ficha.opcoesDeEstado.length > 0) {
        problemas.push(
          `${conta.rotulo} ${rotulo}: o seletor de estado aparece para quem não edita`,
        );
      }
      if (conta.edita === /Somente leitura para o seu perfil/i.test(ficha.corpoTexto)) {
        problemas.push(`${conta.rotulo} ${rotulo}: o aviso de somente leitura está trocado`);
      }

      // O rascunho: os dois estados vazios, e o aviso de rascunho.
      const rascunho = await medir(
        `6-16-rascunho-${conta.rotulo}-${rotulo}`,
        `${BASE}${ROTA}/rls_verif616_b`,
      );
      if (!/Esta versão é um rascunho/i.test(rascunho.corpoTexto)) {
        problemas.push(`${conta.rotulo} ${rotulo}: o rascunho não é anunciado`);
      }
      if (!/Nenhuma nota escrita/i.test(rascunho.corpoTexto)) {
        problemas.push(`${conta.rotulo} ${rotulo}: o estado vazio das notas não aparece`);
      }
      if (!/Nenhuma atualização registrada/i.test(rascunho.corpoTexto)) {
        problemas.push(`${conta.rotulo} ${rotulo}: o estado vazio da cobertura não aparece`);
      }
    }
  }

  // -------------------------------------------------------------------------
  // O ciclo de escrita, como técnico, em 1440
  // -------------------------------------------------------------------------
  await aba.cookie(NOME_COOKIE.FLEX, cookiesTec.sessao);
  await aba.cookie(cookiesTec.csrf.nome, cookiesTec.csrf.valor);
  await ajustar(1440, 900, false);

  // 1. Cadastrar versão, pelo formulário que a pessoa abriria.
  await medir('6-16-ciclo-1-lista', `${BASE}${ROTA}`);
  const abriu = await aba.avaliar(abrirPor('Nova versão'));
  if (abriu !== 'aberto') {
    problemas.push(`cadastro: ${abriu}`);
  } else {
    await esperar(300);
    const enviou = await aba.avaliar(
      preencherEEnviar({
        [CAMPOS_RELEASE.versao]: 'verif616-ciclo',
        [CAMPOS_RELEASE.tipo]: 'MENOR',
        [CAMPOS_RELEASE.resumo]: 'Versão criada pela verificação no navegador.',
      }),
    );
    if (enviou !== 'enviado') {
      problemas.push(`cadastro: ${enviou}`);
    } else {
      await esperar(1800);
      const m = await medir('6-16-ciclo-2-cadastrada', `${BASE}${ROTA}`);
      if (!/verif616-ciclo/.test(m.corpoTexto)) {
        problemas.push('cadastro: a versão nova não aparece na lista');
      }
      if (!/Rascunho/i.test(m.corpoTexto)) {
        problemas.push('cadastro: a versão nova não nasce como rascunho');
      }
    }
  }

  const criada = db.one(
    "SELECT id FROM releases WHERE versao = 'verif616-ciclo' AND excluido_em IS NULL",
  );
  if (!criada) {
    problemas.push('cadastro: a versão não chegou ao banco; o ciclo para aqui');
  } else {
    const fichaUrl = `${BASE}${ROTA}/${criada.id}`;

    // 2. Acrescentar nota.
    await medir('6-16-ciclo-3-ficha-nova', fichaUrl);
    const abriuNota = await aba.avaliar(abrirPor('Acrescentar nota'));
    if (abriuNota !== 'aberto') {
      problemas.push(`nota: ${abriuNota}`);
    } else {
      await esperar(300);
      const enviouNota = await aba.avaliar(
        preencherEEnviar({
          [CAMPOS_RELEASE.tipoNota]: 'MELHORIA',
          [CAMPOS_RELEASE.tituloNota]: 'Exportação da carteira em planilha',
        }),
      );
      if (enviouNota !== 'enviado') {
        problemas.push(`nota: ${enviouNota}`);
      } else {
        await esperar(1800);
        const m = await medir('6-16-ciclo-4-com-nota', fichaUrl);
        if (!/Exportação da carteira em planilha/.test(m.corpoTexto)) {
          problemas.push('nota: a nota não aparece na ficha');
        }
        if (/Nenhuma nota escrita/i.test(m.corpoTexto)) {
          problemas.push('nota: a ficha ainda diz que não há nota escrita');
        }
      }
    }

    // 3. Título curto é recusado, com o erro no campo e nada gravado.
    await medir('6-16-ciclo-5-antes-do-erro', fichaUrl);
    const abriuErro = await aba.avaliar(abrirPor('Acrescentar nota'));
    if (abriuErro === 'aberto') {
      await esperar(300);
      await aba.avaliar(
        preencherEEnviar({
          [CAMPOS_RELEASE.tipoNota]: 'CORRECAO',
          [CAMPOS_RELEASE.tituloNota]: 'ab',
        }),
      );
      await esperar(1500);
      const m = JSON.parse(await aba.avaliar(MEDIR));
      await aba.capturar(`${DESTINO}/6-16-ciclo-6-erro-de-validacao.png`, true);
      await aba.tamanho(1440, 900, false);
      if (!/de 3 a 200 caracteres/i.test(m.corpoTexto)) {
        problemas.push('validação: o erro do título curto não aparece no campo');
      }
      const nolimbo = db.one(
        "SELECT id FROM release_notas WHERE titulo = 'ab' AND excluido_em IS NULL",
      );
      if (nolimbo) problemas.push('validação: a nota de título curto foi gravada');
    }

    // 4. Agendar atualização e levá-la a falha com causa.
    const abriuAgenda = await aba.avaliar(abrirPor('Agendar atualização'));
    if (abriuAgenda !== 'aberto') {
      problemas.push(`agendamento: ${abriuAgenda}`);
    } else {
      await esperar(300);
      const enviouAgenda = await aba.avaliar(
        preencherEEnviar({
          [CAMPOS_RELEASE.empresa]: 'org_verif616_a',
          [CAMPOS_RELEASE.ambiente]: 'env_verif616_a',
          [CAMPOS_RELEASE.agendadoPara]: paraCampoLocal(FUTURO),
        }),
      );
      if (enviouAgenda !== 'enviado') {
        problemas.push(`agendamento: ${enviouAgenda}`);
      } else {
        await esperar(1800);
        const m = await medir('6-16-ciclo-7-agendada', fichaUrl);
        if (!/Agendado/.test(m.corpoTexto)) {
          problemas.push('agendamento: a atualização não aparece como agendada');
        }
        if (/Nenhuma atualização registrada/i.test(m.corpoTexto)) {
          problemas.push('agendamento: a ficha ainda diz que não há atualização');
        }
        // De `AGENDADO` só sai `EXECUTANDO`.
        if (JSON.stringify(m.opcoesDeEstado) !== JSON.stringify(['EXECUTANDO'])) {
          problemas.push(
            `agendamento: o seletor oferece ${JSON.stringify(m.opcoesDeEstado)}, e de AGENDADO só sai EXECUTANDO`,
          );
        }

        const enviouEstado = await aba.avaliar(
          preencherEEnviar({ [CAMPOS_RELEASE.estado]: 'EXECUTANDO' }),
        );
        if (enviouEstado !== 'enviado') {
          problemas.push(`estado: ${enviouEstado}`);
        } else {
          await esperar(1800);
          const executando = await medir('6-16-ciclo-8-executando', fichaUrl);
          if (!/Executando/.test(executando.corpoTexto)) {
            problemas.push('estado: a atualização não passou a executando');
          }
          // Agora falha. A causa é obrigatória, e o campo dela só nasce ao
          // escolher a falha no seletor — o seletor traz `CONCLUIDO` primeiro.
          const enviouFalha = await aba.avaliar(
            preencherEEnviar({ [CAMPOS_RELEASE.estado]: 'FALHOU' }),
          );
          if (enviouFalha !== 'enviado') {
            problemas.push(`falha: ${enviouFalha}`);
          } else {
            await esperar(1800);
            // O navegador barra o envio no `required` do campo de causa, antes
            // de a requisição sair: o que se confere aqui é que o campo nasceu
            // e que **nada** mudou. A recusa do servidor com mensagem é coberta
            // por `tests/releases/releases.test.ts`, que chama a função direto —
            // é lá que a regra tem de estar, e é lá que o teste a prova.
            const semCausa = JSON.parse(await aba.avaliar(MEDIR));
            if (!semCausa.campos.includes(CAMPOS_RELEASE.causa)) {
              problemas.push('falha: o campo de causa não aparece ao escolher a falha');
            }
            const invalido = await aba.avaliar(
              `(() => {
                 const el = document.querySelector('main [name="${CAMPOS_RELEASE.causa}"]');
                 return el ? String(!el.checkValidity()) : 'sem campo';
               })()`,
            );
            if (String(invalido) !== 'true') {
              problemas.push('falha: a causa vazia não é barrada pelo navegador');
            }
            const ainda = db.one('SELECT estado FROM deployments WHERE release_id = ?', [criada.id]);
            if (ainda?.estado !== 'EXECUTANDO') {
              problemas.push(
                `falha sem causa: o estado virou ${ainda?.estado} e deveria continuar EXECUTANDO`,
              );
            }
            await aba.capturar(`${DESTINO}/6-16-ciclo-9-falha-sem-causa.png`, true);
            await aba.tamanho(1440, 900, false);

            const enviouComCausa = await aba.avaliar(
              preencherEEnviar({
                [CAMPOS_RELEASE.estado]: 'FALHOU',
                [CAMPOS_RELEASE.causa]: 'A janela de 4h não deu conta da migração do acervo.',
              }),
            );
            if (enviouComCausa !== 'enviado') {
              problemas.push(`falha com causa: ${enviouComCausa}`);
            } else {
              await esperar(1800);
              const m2 = await medir('6-16-ciclo-10-falhou', fichaUrl);
              if (!/A janela de 4h não deu conta/.test(m2.corpoTexto)) {
                problemas.push('falha com causa: a causa não aparece na linha');
              }
              // De `FALHOU` saem `EXECUTANDO` e `REVERTIDO`, e só eles.
              const fora = m2.opcoesDeEstado.filter(
                (e) => !['EXECUTANDO', 'REVERTIDO'].includes(e),
              );
              if (fora.length > 0) {
                problemas.push(
                  `falha com causa: o seletor oferece ${JSON.stringify(fora)} a partir de FALHOU`,
                );
              }
            }
          }
        }
      }
    }
  }

  // -------------------------------------------------------------------------
  // Versão que não existe: a mesma resposta de um id inventado
  // -------------------------------------------------------------------------
  const resposta = await fetch(`${BASE}${ROTA}/rls_que_nao_existe_616`, {
    headers: { cookie: `${NOME_COOKIE.FLEX}=${cookiesTec.sessao}` },
    redirect: 'manual',
  });
  if (resposta.status !== 404) {
    problemas.push(`id inexistente: a ficha respondeu ${resposta.status}, esperado 404`);
  }
  const corpo404 = await resposta.text();
  if (/Notas de versão/i.test(corpo404)) {
    problemas.push('id inexistente: a ficha foi servida para uma versão que não existe');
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
console.log('\nSem problemas: versões e notas de versão verificadas em 1440, 390 e 320 px.');
