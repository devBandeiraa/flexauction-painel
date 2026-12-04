/**
 * Verificação no navegador do inventário de ambientes (tarefa 6.1; seções 5.6,
 * 6.7 e 7).
 *
 *     CHROMIUM_BIN=<chromium> node tests/navegador/infraestrutura.mjs
 *
 * Um comando, três larguras, três contas, mais o recorte por estado, a busca e
 * o inventário vazio. **Falha** quando o console tem erro, quando a página rola
 * na horizontal, quando o conteúdo é cortado, quando a tela mostra ambiente a
 * quem não tem `infra.ler`, quando o estado vazio deixa de dizer que nada foi
 * registrado, quando a contagem do cabeçalho não bate com as linhas, quando a
 * tela afirma status de serviço sem telemetria, ou quando algum link leva a
 * rota que esta fase não construiu.
 *
 * As três contas são os três desenhos possíveis:
 *
 *  1. **técnico** — tem `infra.ler` e é quem opera a tela;
 *  2. **administrador master** — vê o inventário e todo o resto do menu;
 *  3. **sem infraestrutura** — perfil comercial: a tela diz o que falta, e não
 *     mostra domínio, IP nem instância de ninguém.
 *
 * A massa é própria, criada e removida por este script, e cobre o pior caso:
 * razão social de 140 caracteres, nome de ambiente de 80, domínio de 120 sem um
 * único hífen onde quebrar, janela de manutenção de 200 caracteres, ambiente
 * sem nenhum dado além do nome, e uma empresa com 30 ambientes para a
 * paginação existir de verdade.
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
const ROTA = '/admin/infraestrutura';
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
const NOME_AMBIENTE_LONGO =
  'ProducaoPrincipalComRedundanciaAtivaEBancoGerenciadoNaRegiaoSudesteDoBrasil2026';

/** Domínio longo e sem ponto de quebra natural no meio do rótulo. */
const DOMINIO_LONGO =
  'ambiente-de-producao-principal-do-leiloeiro-com-nome-muito-comprido.alfaleiloesjudiciais.com.br';

/** 200 caracteres: o limite da janela de manutenção. */
const JANELA_LONGA =
  'Todo primeiro domingo do mês, das 2h às 5h (horário de Brasília), com aviso ao ' +
  'responsável técnico do cliente na véspera e contingência na quarta seguinte, ' +
  'no mesmo horário.';

const EMPRESAS = [
  { id: 'org_verif61_a', razao: RAZAO_LONGA, cnpj: '61000111000181', responsabilidade: 'FATURADO_FLEX', provedor: 'AWS' },
  { id: 'org_verif61_b', razao: 'Beta Leilões Verificação 6.1 Ltda', cnpj: '61000111000182', responsabilidade: 'CLIENTE_DIRETO', provedor: 'Magalu Cloud' },
  // Cliente sem ambiente nenhum: prova que o inventário não inventa linha para
  // quem não tem infraestrutura registrada.
  { id: 'org_verif61_c', razao: 'Gama Leilões Verificação 6.1 Ltda', cnpj: '61000111000183', responsabilidade: 'FATURADO_FLEX', provedor: 'Data center próprio', semInfra: true },
];

const CONTAS = [
  { rotulo: 'tecnico', usuario: 'usr_verif61_t', nome: 'Tadeu Técnico', papel: 'rol_tecnico', le: true },
  { rotulo: 'admin-master', usuario: 'usr_verif61_m', nome: 'Marta Master', papel: 'rol_admin_master', le: true },
  { rotulo: 'sem-infra', usuario: 'usr_verif61_c', nome: 'Carla Comercial', papel: 'rol_comercial', le: false },
];

/** Os ambientes fixos, que as asserções citam pelo nome. */
const AMBIENTES = [
  {
    id: 'env_verif61_a1',
    org: 'org_verif61_a',
    nome: NOME_AMBIENTE_LONGO,
    tipo: 'PRODUCAO',
    status: 'INDISPONIVEL',
    regiao: 'sa-east-1',
    instancia: 'i-0abcdef1234567890',
    dominio: DOMINIO_LONGO,
    ip: '203.0.113.10',
    responsavel: 'Tadeu Técnico',
    versao: '2.14.0',
    atualizadoEm: '2026-11-20T10:00:00.000Z',
    janela: JANELA_LONGA,
    // Falha de backup e alerta de banco: é o caso em que a tela nomeia o que
    // está ruim, em vez de resumir em verde.
    servicos: { aplicacao: 'OK', banco: 'ALERTA', backup: 'FALHA', monitoramento: 'OK' },
  },
  {
    id: 'env_verif61_a2',
    org: 'org_verif61_a',
    nome: 'Homologação',
    tipo: 'HOMOLOGACAO',
    status: 'EM_MANUTENCAO',
    dominio: 'homolog.alfaleiloesjudiciais.com.br',
    servicos: { aplicacao: 'OK', banco: 'OK', backup: 'OK', monitoramento: 'OK' },
  },
  {
    // O ambiente pelado: só nome e tipo. Nenhuma célula pode ficar vazia nem
    // afirmar o que não se sabe.
    id: 'env_verif61_b1',
    org: 'org_verif61_b',
    nome: 'Produção',
    tipo: 'PRODUCAO',
    status: 'PROVISIONANDO',
    servicos: null,
  },
];

function limpar() {
  for (const e of EMPRESAS) {
    // A ordem segue as dependências; o cascade da migração faria o resto, mas
    // apagar explicitamente deixa o estado do banco de desenvolvimento óbvio.
    db.run('DELETE FROM incidentes WHERE organization_id = ?', [e.id]);
    db.run('DELETE FROM change_requests WHERE organization_id = ?', [e.id]);
    db.run('DELETE FROM manutencoes WHERE organization_id = ?', [e.id]);
    db.run('DELETE FROM resources WHERE organization_id = ?', [e.id]);
    db.run('DELETE FROM environments WHERE organization_id = ?', [e.id]);
    db.run('DELETE FROM infrastructures WHERE organization_id = ?', [e.id]);
    db.run('DELETE FROM organizations WHERE id = ?', [e.id]);
  }
  for (const c of CONTAS) {
    db.run('DELETE FROM sessions WHERE user_id = ?', [c.usuario]);
    db.run('DELETE FROM memberships WHERE user_id = ?', [c.usuario]);
    db.run('DELETE FROM users WHERE id = ?', [c.usuario]);
  }
  db.run('DELETE FROM rate_limit_eventos WHERE chave LIKE ?', ['usr_verif61%']);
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
    if (e.semInfra) continue;
    db.run(
      `INSERT INTO infrastructures
         (id, organization_id, provedor, responsabilidade_financeira, vigencia_inicio,
          responsavel_nome, criado_em, atualizado_em)
       VALUES (?, ?, ?, ?, '2026-01-05', 'Equipe técnica Flex', ?, ?)`,
      [`inf_${e.id}`, e.id, e.provedor, e.responsabilidade, ts, ts],
    );
  }

  for (const a of AMBIENTES) {
    const s = a.servicos ?? {};
    db.run(
      `INSERT INTO environments
         (id, organization_id, infrastructure_id, nome, tipo, status, regiao,
          instancia_identificador, dominio, ip, responsavel_nome, versao_sistema,
          atualizado_sistema_em, janela_manutencao, status_aplicacao, status_banco,
          status_backup, status_monitoramento, criado_em, atualizado_em)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        a.id,
        a.org,
        `inf_${a.org}`,
        a.nome,
        a.tipo,
        a.status,
        a.regiao ?? null,
        a.instancia ?? null,
        a.dominio ?? null,
        a.ip ?? null,
        a.responsavel ?? null,
        a.versao ?? null,
        a.atualizadoEm ?? null,
        a.janela ?? null,
        s.aplicacao ?? 'SEM_DADO',
        s.banco ?? 'SEM_DADO',
        s.backup ?? 'SEM_DADO',
        s.monitoramento ?? 'SEM_DADO',
        ts,
        ts,
      ],
    );
  }

  // Recursos do primeiro ambiente, para a contagem da linha existir.
  db.run(
    `INSERT INTO resources
       (id, organization_id, environment_id, tipo, rotulo, unidade,
        quantidade_contratada, quantidade_provisionada, criado_em, atualizado_em)
     VALUES ('res_verif61_1', 'org_verif61_a', 'env_verif61_a1', 'VCPU', 'vCPU', 'vCPU', 8, 8, ?, ?),
            ('res_verif61_2', 'org_verif61_a', 'env_verif61_a1', 'RAM', 'Memória', 'GB', 32, 16, ?, ?)`,
    [ts, ts, ts, ts],
  );

  // 30 ambientes de enchimento na Beta: a paginação só é verificável quando
  // existe uma segunda página de verdade.
  for (let i = 1; i <= 30; i += 1) {
    db.run(
      `INSERT INTO environments
         (id, organization_id, infrastructure_id, nome, tipo, status, dominio,
          criado_em, atualizado_em)
       VALUES (?, 'org_verif61_b', 'inf_org_verif61_b', ?, 'OUTRO', 'ATIVO', ?, ?, ?)`,
      [
        `env_verif61_enche_${i}`,
        `Nó auxiliar ${String(i).padStart(2, '0')}`,
        `no-${i}.betaleiloes.com.br`,
        ts,
        ts,
      ],
    );
  }

  for (const c of CONTAS) {
    db.run(
      `INSERT INTO users (id, escopo, nome, email, senha_hash, email_confirmado_em,
                          ultimo_acesso_em, criado_em, atualizado_em)
       VALUES (?, 'FLEX', ?, ?, 'nao-usada', ?, ?, ?, ?)`,
      [c.usuario, c.nome, `verif61${c.rotulo}@flex.test`, ts, ts, ts, ts],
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

// Ambientes que já estavam na base, fora desta massa: a de desenvolvimento
// pode ter (a Alfa tem). A tela conta tudo, então as contagens esperadas somam
// os dois, e a ficha dessas empresas é link legítimo das linhas.
const AMBIENTES_FORA = db.query(
  `SELECT e.organization_id AS org FROM environments e
     JOIN organizations o ON o.id = e.organization_id
    WHERE e.excluido_em IS NULL AND o.excluido_em IS NULL
      AND e.organization_id NOT LIKE 'org_verif61_%'`,
  [],
);
const TOTAL_AMBIENTES = 33 + AMBIENTES_FORA.length;
const EMPRESAS_FORA = [...new Set(AMBIENTES_FORA.map((l) => l.org))];
const TOTAL_EMPRESAS = 2 + EMPRESAS_FORA.length;
const CONTAGEM = `${TOTAL_AMBIENTES} ambientes em ${TOTAL_EMPRESAS} empresas`;
const LINHAS_PAGINA_2 = Math.min(25, TOTAL_AMBIENTES - 25);
const INTERVALO_PAGINA_2 = `26–${25 + LINHAS_PAGINA_2} de ${TOTAL_AMBIENTES}`;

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

const nav = await abrirNavegador(9391);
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
  // As linhas do inventário: a tabela no desktop, os cartões no celular.
  const linhasTabela = [...principal.querySelectorAll('table tbody tr')].filter(visivel).map(texto);
  // Só os cartões da lista de ambientes: a faixa de filtro é uma \`ul\` dentro
  // de \`nav\`, e as etiquetas de serviço de cada cartão são outra \`ul\` — contar
  // \`ul > li\` solto somava etiqueta como se fosse ambiente.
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
    linhasTabela,
    cartoes,
    linhas: linhasTabela.length > 0 ? linhasTabela : cartoes,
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
  '/admin/financeiro',
  '/admin/configuracoes/documentos',
  '/admin/infraestrutura/responsabilidade',
  '/admin/infraestrutura/solicitacoes',
  '/admin/infraestrutura/historico',
  '/admin/login',
  ROTA,
  // A ficha de cada empresa com ambiente, que é o único link das linhas.
  ...EMPRESAS.map((e) => `/admin/clientes/${e.id}`),
  ...EMPRESAS_FORA.map((org) => `/admin/clientes/${org}`),
];

const esperar = (ms) => new Promise((r) => setTimeout(r, ms));

async function medir(nome, url) {
  await aba.ir(url, 1800);
  const rolagem = await aba.avaliar('document.documentElement.scrollWidth');
  const janela = await aba.avaliar('window.innerWidth');
  const m = JSON.parse(await aba.avaliar(MEDIR));
  const arquivo = await aba.capturar(`${DESTINO}/${nome}.png`, true);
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

      const nome = `6-1-inventario-${conta.rotulo}-${rotulo}`;
      const m = await medir(nome, `${BASE}${ROTA}`);

      // A captura inteira de uma lista de 25 cartões passa de 10.000 px de
      // altura, e nessa escala não dá para auditar nem o cabeçalho nem o
      // primeiro cartão. O recorte da janela visível é a captura que se olha.
      if (movel) {
        await aba.capturar(`${DESTINO}/${nome}-topo.png`, false);
      }

      if (!conta.le) {
        if (!/não acessa o inventário/i.test(m.corpoTexto)) {
          problemas.push(`${nome}: a tela não diz que falta a permissão`);
        }
        // Nada de domínio, IP ou instância para quem não tem `infra.ler`.
        for (const vazamento of [DOMINIO_LONGO, '203.0.113.10', 'i-0abcdef1234567890']) {
          if (m.corpoTexto.includes(vazamento)) {
            problemas.push(`${nome}: vazou "${vazamento}" para quem não tem infra.ler`);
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

      if (m.h1 !== 'Infraestrutura') {
        problemas.push(`${nome}: h1 "${m.h1}"`);
      }
      // A página mostra 25 por padrão, e a massa tem 33 ambientes.
      if (m.linhas.length !== 25) {
        problemas.push(`${nome}: ${m.linhas.length} linhas na primeira página, esperado 25`);
      }
      if (!m.corpoTexto.includes(CONTAGEM)) {
        problemas.push(`${nome}: o cabeçalho não conta ${CONTAGEM}`);
      }
      if (!m.corpoTexto.includes(`1–25 de ${TOTAL_AMBIENTES}`)) {
        problemas.push(`${nome}: a paginação não diz o intervalo mostrado`);
      }
      // A ordenação padrão é por estado, e o que está fora do ar vem primeiro.
      if (!m.linhas[0]?.includes('Indisponível')) {
        problemas.push(`${nome}: a primeira linha não é a indisponível`);
      }
      // O ambiente pelado mostra travessão e frases honestas, não célula vazia.
      const pelado = m.linhas.find((l) => /Provisionando/.test(l));
      if (!pelado) {
        problemas.push(`${nome}: o ambiente sem dado nenhum não aparece`);
      } else {
        if (!/instância não informada/i.test(pelado)) {
          problemas.push(`${nome}: o ambiente sem instância não diz que ela falta`);
        }
        if (!/IP não informado/i.test(pelado)) {
          problemas.push(`${nome}: o ambiente sem IP não diz que ele falta`);
        }
        if (!/Sem monitoramento integrado/i.test(pelado)) {
          problemas.push(`${nome}: o ambiente sem telemetria afirma algum status de serviço`);
        }
        if (!/Sem janela combinada/i.test(pelado)) {
          problemas.push(`${nome}: o ambiente sem janela não diz que ela falta`);
        }
      }
      // E o que está ruim é nomeado, não resumido em verde.
      if (!/Backup: falha/i.test(m.corpoTexto)) {
        problemas.push(`${nome}: a falha de backup não aparece na linha`);
      }
      if (!/Banco: alerta/i.test(m.corpoTexto)) {
        problemas.push(`${nome}: o alerta do banco não aparece na linha`);
      }
      // O modelo de cobrança da seção 5.6 fica visível em cada linha.
      if (!/Faturado pela Flex/.test(m.corpoTexto) || !/Cliente paga o provedor/.test(m.corpoTexto)) {
        problemas.push(`${nome}: a responsabilidade financeira não aparece nas linhas`);
      }
      // A empresa sem infraestrutura não ganha linha inventada.
      if (m.corpoTexto.includes('Gama Leilões Verificação 6.1')) {
        problemas.push(`${nome}: inventou linha para empresa sem infraestrutura registrada`);
      }
    }
  }

  // -------------------------------------------------------------------------
  // Recorte, busca e paginação, na conta do técnico
  // -------------------------------------------------------------------------
  const tecnico = CONTAS[0];
  const cookiesTec = cookiesDe(tecnico);
  await aba.cookie(NOME_COOKIE.FLEX, cookiesTec.sessao, '/admin');
  await aba.cookie(cookiesTec.csrf.nome, cookiesTec.csrf.valor, '/');
  await aba.tamanho(1440, 900, false);

  const indisponivel = await medir(
    '6-1-inventario-estado-indisponivel',
    `${BASE}${ROTA}?estado=INDISPONIVEL`,
  );
  if (indisponivel.linhas.length !== 1) {
    problemas.push(
      `recorte por estado: ${indisponivel.linhas.length} linhas, esperado 1`,
    );
  }
  if (!/1 ambiente em 1 empresa/.test(indisponivel.corpoTexto)) {
    problemas.push('recorte por estado: o cabeçalho não acompanhou o recorte');
  }

  const porDominio = await medir(
    '6-1-inventario-busca-dominio',
    `${BASE}${ROTA}?busca=homolog.alfaleiloesjudiciais`,
  );
  if (porDominio.linhas.length !== 1 || !/Homologação/.test(porDominio.linhas[0] ?? '')) {
    problemas.push(`busca por domínio: ${JSON.stringify(porDominio.linhas).slice(0, 200)}`);
  }

  const porIp = await medir('6-1-inventario-busca-ip', `${BASE}${ROTA}?busca=203.0.113.10`);
  if (porIp.linhas.length !== 1) {
    problemas.push(`busca por IP: ${porIp.linhas.length} linhas, esperado 1`);
  }

  const semResultado = await medir(
    '6-1-inventario-busca-vazia',
    `${BASE}${ROTA}?busca=nao-existe-nenhum-ambiente-assim`,
  );
  if (!/Nenhum ambiente neste recorte/i.test(semResultado.corpoTexto)) {
    problemas.push('busca sem resultado: a tela não diz qual vazio é');
  }
  if (/Nenhum ambiente no inventário/i.test(semResultado.corpoTexto)) {
    problemas.push('busca sem resultado: confundiu recorte vazio com inventário vazio');
  }

  const pagina2 = await medir('6-1-inventario-pagina-2', `${BASE}${ROTA}?pagina=2`);
  if (pagina2.linhas.length !== LINHAS_PAGINA_2) {
    problemas.push(`página 2: ${pagina2.linhas.length} linhas, esperado ${LINHAS_PAGINA_2}`);
  }
  if (!pagina2.corpoTexto.includes(INTERVALO_PAGINA_2)) {
    problemas.push('página 2: o intervalo mostrado está errado');
  }

  // Página além do fim volta para a última, e não mostra lista vazia com total
  // cheio no cabeçalho.
  const alemDoFim = await medir('6-1-inventario-pagina-alem', `${BASE}${ROTA}?pagina=99`);
  if (alemDoFim.linhas.length === 0) {
    problemas.push('página além do fim: lista vazia em vez de voltar para a última');
  }

  // URL mexida à mão cai no padrão, sem erro na tela.
  const urlTorta = await medir(
    '6-1-inventario-url-torta',
    `${BASE}${ROTA}?estado=INVENTADO&tipo=QUALQUER&ordenar=xpto&direcao=torta`,
  );
  if (urlTorta.linhas.length !== 25) {
    problemas.push(`URL inválida: ${urlTorta.linhas.length} linhas, esperado o padrão de 25`);
  }

  // -------------------------------------------------------------------------
  // O estado vazio honesto: nenhum ambiente em lugar nenhum
  // -------------------------------------------------------------------------
  db.run('UPDATE environments SET excluido_em = ? WHERE organization_id LIKE ?', [
    ts,
    'org_verif61_%',
  ]);
  const quantosRestam =
    db.one(
      `SELECT COUNT(*) AS n FROM environments e
         JOIN organizations o ON o.id = e.organization_id
        WHERE e.excluido_em IS NULL AND o.excluido_em IS NULL`,
      [],
    )?.n ?? 0;

  if (Number(quantosRestam) === 0) {
    for (const [rotulo, largura, altura, movel] of LARGURAS) {
      await aba.tamanho(largura, altura, movel);
      const nome = `6-1-inventario-vazio-${rotulo}`;
      const vazio = await medir(nome, `${BASE}${ROTA}`);
      if (!/Nenhum ambiente no inventário/i.test(vazio.corpoTexto)) {
        problemas.push(`${nome}: o estado vazio não se declara vazio`);
      }
      if (!/não estima nem supõe/i.test(vazio.corpoTexto)) {
        problemas.push(`${nome}: o estado vazio não diz que nada é suposto`);
      }
      if (vazio.linhas.length > 0) {
        problemas.push(`${nome}: desenhou ${vazio.linhas.length} linha(s) sem ambiente nenhum`);
      }
    }
  } else {
    console.log(
      `aviso: o banco de desenvolvimento tem ${quantosRestam} ambiente(s) fora da massa; ` +
        'o estado vazio não foi verificado nesta execução.',
    );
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
console.log('\nSem problemas: inventário de ambientes verificado em 1440, 390 e 320 px.');
