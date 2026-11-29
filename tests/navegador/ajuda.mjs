/**
 * Verificação no navegador da ajuda nas duas pontas: a Central da empresa e as
 * telas de comunicado e base de conhecimento do Painel (tarefa 6.14, seções
 * 5.8 e 6.8).
 *
 *     CHROMIUM_BIN=<chromium> node tests/navegador/ajuda.mjs
 *
 * Um comando, três larguras, e **falha** quando o console tem erro, quando a
 * página rola na horizontal, quando conteúdo que o cliente não devia ler
 * aparece na tela dele (rascunho, comunicado encerrado, comunicado de outra
 * empresa), quando o estado vazio não ensina nada, quando o formulário de
 * comunicado aceita entrada vazia, quando quem não tem `suporte.ler` vê a
 * tela, ou quando algum link leva a rota que esta fase não construiu.
 *
 * O roteiro tem duas passagens de propósito:
 *
 *  1. **base vazia**, antes de publicar qualquer coisa: é a única hora em que o
 *     estado vazio da ajuda existe, porque a base é global da Flex;
 *  2. **base cheia**, com título de 160 caracteres sem espaço, corpo de três
 *     mil, verbete de outra empresa, rascunho e comunicado encerrado.
 *
 * A massa é criada pelas **funções do domínio** (`salvarComunicado`,
 * `salvarVerbete`, `definirPublicacao*`), e não por `INSERT`: a vigência em
 * instante de Brasília, a situação derivada e a trilha nascem lá, e massa
 * fabricada por SQL passaria pela tela mentindo sobre as três.
 */
import { carregarEnvLocal } from '../../lib/config/env-local.ts';
carregarEnvLocal();

const { abrirBanco } = await import('../../lib/db/driver.ts');
const { criarSessao } = await import('../../lib/auth/sessao.ts');
const { NOME_COOKIE } = await import('../../lib/auth/cookie.ts');
const { nomeCookieCsrf, vinculoDe } = await import('../../lib/seguranca/csrf-comum.ts');
const { gerarTokenCsrf } = await import('../../lib/seguranca/csrf.ts');
const { contextoDaSessao } = await import('../../lib/tenant/contexto.ts');
const { ATOR_SISTEMA, ORIGEM_SISTEMA } = await import('../../lib/auditoria.ts');
const {
  salvarComunicado,
  salvarVerbete,
  definirPublicacaoDeComunicado,
  definirPublicacaoDeVerbete,
  ROTA_AJUDA_CENTRAL,
  ROTA_COMUNICADOS,
  ROTA_CONHECIMENTO,
} = await import('../../lib/suporte/conteudo.ts');
const { abrirNavegador, novaAba } = await import('./cdp.mjs');

const BASE = process.env.APP_URL ?? process.env.VERIF_BASE ?? 'http://localhost:3001';
const DESTINO = process.argv[2] ?? 'docs/relatorios/capturas/fase-6';
const ROTA = ROTA_AJUDA_CENTRAL;
const db = abrirBanco('var/flex-dev.sqlite');
const ts = new Date().toISOString();
const ESCRITA = { ator: ATOR_SISTEMA, origem: ORIGEM_SISTEMA };

// ---------------------------------------------------------------------------
// Massa
// ---------------------------------------------------------------------------

/** 160 caracteres sem espaço: o pior caso de quebra de linha num título. */
const TITULO_LONGO = `${'manutencao-programada-do-servidor-de-leilao-'.repeat(4)}fim`.slice(0, 160);

/** Três mil caracteres: o comunicado que alguém escreve de verdade às 2h. */
const CORPO_LONGO = `${'A janela de manutenção afeta o envio de lances e a emissão de nota. '.repeat(
  45,
)}`.slice(0, 3000);

const MARCAS = {
  rascunho: 'RASCUNHO-NAO-PODE-VAZAR',
  encerrado: 'ENCERRADO-NAO-PODE-VAZAR',
  deOutraEmpresa: 'SO-DA-BETA-NAO-PODE-VAZAR',
};

const CONTAS = [
  {
    rotulo: 'alfa',
    org: 'org_verif614_a',
    usuario: 'usr_verif614_a',
    nome: 'Alice Admin',
    cnpj: '61444555000181',
    papel: 'rol_cli_admin',
  },
  {
    rotulo: 'beta',
    org: 'org_verif614_b',
    usuario: 'usr_verif614_b',
    nome: 'Bruno Beta',
    cnpj: '61444555000182',
    papel: 'rol_cli_admin',
  },
];

const FLEX = {
  usuario: 'usr_verif614_flex',
  nome: 'Sofia Suporte (Flex)',
  email: 'verif614flex@flex.test',
  papel: 'SUPORTE',
};

/**
 * Usuário da Flex **sem** `suporte.ler`: é ele que prova que as telas de
 * conteúdo recusam quem não é do suporte, com a frase da tela certa.
 */
const FLEX_SEM_SUPORTE = {
  usuario: 'usr_verif614_comercial',
  nome: 'Cora Comercial (Flex)',
  email: 'verif614comercial@flex.test',
  papel: 'COMERCIAL',
};

function limpar() {
  // A trilha não é apagada: `audit_log` é append-only. O conteúdo é apagado
  // pelo prefixo do título, porque comunicado e verbete não pendem de
  // organização no caso geral (público "todas").
  db.run("DELETE FROM comunicados WHERE titulo LIKE 'V614%'");
  db.run("DELETE FROM base_conhecimento WHERE titulo LIKE 'V614%'");
  for (const c of CONTAS) {
    db.run('DELETE FROM sessions WHERE user_id = ?', [c.usuario]);
    db.run('DELETE FROM memberships WHERE user_id = ?', [c.usuario]);
    db.run('DELETE FROM organizations WHERE id = ?', [c.org]);
    db.run('DELETE FROM users WHERE id = ?', [c.usuario]);
  }
  for (const flex of [FLEX, FLEX_SEM_SUPORTE]) {
    db.run('DELETE FROM sessions WHERE user_id = ?', [flex.usuario]);
    db.run('DELETE FROM memberships WHERE user_id = ?', [flex.usuario]);
    db.run('DELETE FROM users WHERE id = ?', [flex.usuario]);
  }
}

const exigir = (resultado, oque) => {
  if (!resultado?.ok) throw new Error(`${oque} falhou: ${JSON.stringify(resultado)}`);
  return resultado;
};

/**
 * Dia civil de Brasília, deslocado em dias. O corte de `toISOString()` é UTC:
 * entre 21h e meia-noite de Brasília ele já devolve o dia seguinte, e o
 * comunicado "ativo" da massa nasceria programado — a verificação falharia
 * pelo motivo errado, só de noite.
 */
const DIA_BR = new Intl.DateTimeFormat('en-CA', {
  timeZone: 'America/Sao_Paulo',
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
});

function dia(deslocamento) {
  return DIA_BR.format(new Date(Date.now() + deslocamento * 24 * 60 * 60 * 1000));
}

function criarContas() {
  limpar();

  for (const flex of [FLEX, FLEX_SEM_SUPORTE]) {
    db.run(
      `INSERT INTO users (id, escopo, nome, email, senha_hash, email_confirmado_em,
                          criado_em, atualizado_em)
       VALUES (?, 'FLEX', ?, ?, 'nao-usada', ?, ?, ?)`,
      [flex.usuario, flex.nome, flex.email, ts, ts, ts],
    );
    const papel = db.one('SELECT id FROM roles WHERE chave = ?', [flex.papel]);
    if (!papel) throw new Error(`papel ${flex.papel} não está no banco`);
    db.run(
      `INSERT INTO memberships (id, user_id, organization_id, role_id, principal,
                                criado_em, atualizado_em)
       VALUES (?, ?, NULL, ?, 1, ?, ?)`,
      [`mem_${flex.usuario}`, flex.usuario, papel.id, ts, ts],
    );
  }

  for (const c of CONTAS) {
    db.run(
      `INSERT INTO organizations (id, razao_social, nome_fantasia, cnpj, status, status_em,
                                  criado_em, atualizado_em)
       VALUES (?, ?, ?, ?, 'PROSPECT', ?, ?, ?)`,
      [
        c.org,
        `Verificação 6.14 ${c.rotulo} Leilões Ltda`,
        `Verificação 6.14 ${c.rotulo}`,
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
      [c.usuario, c.nome, `verif614${c.rotulo}@cliente.test`, ts, ts, ts],
    );
    db.run(
      `INSERT INTO memberships (id, user_id, organization_id, role_id, principal,
                                criado_em, atualizado_em)
       VALUES (?, ?, ?, ?, 1, ?, ?)`,
      [`mem_${c.usuario}`, c.usuario, c.org, c.papel, ts, ts],
    );
  }
}

/** Contexto da Flex para criar a massa pelas funções do domínio. */
function ctxDaFlex() {
  const { sessao } = criarSessao(
    db,
    { userId: FLEX.usuario, escopo: 'FLEX', organizationId: null },
    new Date(),
  );
  return contextoDaSessao(db, sessao);
}

function criarConteudo() {
  const ctx = ctxDaFlex();
  const alfa = CONTAS[0];
  const beta = CONTAS[1];
  const ids = {};

  const comunicado = (entrada, publicar) => {
    const r = exigir(salvarComunicado(db, ctx, entrada, ESCRITA), `comunicado ${entrada.titulo}`);
    if (publicar) {
      exigir(
        definirPublicacaoDeComunicado(db, ctx, { id: r.id, publicar: true }, ESCRITA),
        'publicação do comunicado',
      );
    }
    return r.id;
  };

  const verbete = (entrada, publicar) => {
    const r = exigir(salvarVerbete(db, ctx, entrada, ESCRITA), `verbete ${entrada.titulo}`);
    if (publicar) {
      exigir(
        definirPublicacaoDeVerbete(db, ctx, { id: r.id, publicar: true }, ESCRITA),
        'publicação do verbete',
      );
    }
    return r.id;
  };

  // Ativo, no pior caso de texto.
  ids.longo = comunicado(
    {
      tipo: 'MANUTENCAO',
      titulo: `V614 ${TITULO_LONGO}`.slice(0, 160),
      corpo: CORPO_LONGO,
      vigenciaInicio: dia(-1),
      vigenciaFim: dia(2),
      publico: 'geral',
    },
    true,
  );

  // Ativo e grave: é o que tem de chegar primeiro na tela.
  ids.fora = comunicado(
    {
      tipo: 'INDISPONIBILIDADE',
      titulo: 'V614 Lances fora do ar desde as 9h',
      corpo: 'A equipe está com a causa identificada. Atualizamos este comunicado a cada 30 min.',
      vigenciaInicio: dia(0),
      vigenciaFim: '',
      publico: 'geral',
    },
    true,
  );

  // Programado: aparece em separado, e não como alerta.
  ids.programado = comunicado(
    {
      tipo: 'ATUALIZACAO',
      titulo: 'V614 Versão 2.4 na semana que vem',
      corpo: 'A tela de lances ganha o histórico por lote. Nada muda no acesso nem na cobrança.',
      vigenciaInicio: dia(5),
      vigenciaFim: dia(9),
      publico: 'geral',
    },
    true,
  );

  // Rascunho: não pode vazar.
  ids.rascunho = comunicado(
    {
      tipo: 'MANUTENCAO',
      titulo: `V614 ${MARCAS.rascunho}`,
      corpo: `${MARCAS.rascunho} — texto ainda em revisão interna.`,
      vigenciaInicio: dia(0),
      vigenciaFim: '',
      publico: 'geral',
    },
    false,
  );

  // Publicado e encerrado: não pode vazar.
  ids.encerrado = comunicado(
    {
      tipo: 'INDISPONIBILIDADE',
      titulo: `V614 ${MARCAS.encerrado}`,
      corpo: `${MARCAS.encerrado} — janela da semana passada, já resolvida.`,
      vigenciaInicio: dia(-9),
      vigenciaFim: dia(-2),
      publico: 'geral',
    },
    true,
  );

  // Dirigido só à Beta: não pode aparecer na Alfa.
  ids.daBeta = comunicado(
    {
      tipo: 'MANUTENCAO',
      titulo: `V614 ${MARCAS.deOutraEmpresa}`,
      corpo: `${MARCAS.deOutraEmpresa} — ambiente dedicado da Beta.`,
      vigenciaInicio: dia(0),
      vigenciaFim: '',
      publico: beta.org,
    },
    true,
  );

  ids.verbete = verbete(
    {
      tipo: 'FAQ',
      categoria: 'Faturamento',
      titulo: 'V614 Onde encontro a nota fiscal do mês?',
      corpo:
        'Na Central, em Pagamentos: cada fatura paga traz o link da nota ao lado do recibo.\n\nSe a nota não estiver lá depois de dois dias úteis, abra um chamado na categoria Financeiro.',
      videoUrl: '',
      ordem: '1',
      publico: 'geral',
    },
    true,
  );

  ids.artigo = verbete(
    {
      tipo: 'ARTIGO',
      categoria: 'Operação do leilão',
      titulo: `V614 ${TITULO_LONGO}`.slice(0, 160),
      corpo: CORPO_LONGO,
      videoUrl: '',
      ordem: '2',
      publico: 'geral',
    },
    true,
  );

  ids.video = verbete(
    {
      tipo: 'VIDEO',
      categoria: 'Primeiros passos',
      titulo: 'V614 Como dar o primeiro lance',
      corpo: 'Gravação de quatro minutos mostrando a tela de lote e a confirmação do lance.',
      videoUrl: 'https://videos.flexauction.test/primeiro-lance',
      ordem: '1',
      publico: 'geral',
    },
    true,
  );

  ids.verbeteRascunho = verbete(
    {
      tipo: 'ARTIGO',
      categoria: 'Faturamento',
      titulo: `V614 ${MARCAS.rascunho} artigo`,
      corpo: `${MARCAS.rascunho} — artigo em escrita.`,
      videoUrl: '',
      ordem: '9',
      publico: 'geral',
    },
    false,
  );

  ids.verbeteDaBeta = verbete(
    {
      tipo: 'ARTIGO',
      categoria: 'Ambiente dedicado',
      titulo: `V614 ${MARCAS.deOutraEmpresa} artigo`,
      corpo: `${MARCAS.deOutraEmpresa} — rotina do ambiente da Beta.`,
      videoUrl: '',
      ordem: '1',
      publico: beta.org,
    },
    true,
  );

  if (!alfa) throw new Error('massa sem conta Alfa');
  return ids;
}

// ---------------------------------------------------------------------------
// Navegador
// ---------------------------------------------------------------------------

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

function cookiesDaFlex(flex) {
  const { sessao, token } = criarSessao(
    db,
    { userId: flex.usuario, escopo: 'FLEX', organizationId: null },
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

const nav = await abrirNavegador(9614);
const aba = await novaAba(nav);

const problemas = [];

const LARGURAS = [
  ['1440', 1440, 900, false],
  ['390', 390, 844, true],
  ['320', 320, 700, true],
];

/** O que a tela afirma: manchete, seções, controles, avisos, links e corpo. */
const MEDIR = `(() => {
  const visivel = (el) => {
    const r = el.getBoundingClientRect();
    const s = getComputedStyle(el);
    return r.width > 0 && r.height > 0 && s.visibility !== 'hidden' && s.display !== 'none';
  };
  // A página de 404 não tem \`main\`: o roteiro passa por ela de propósito, ao
  // conferir que verbete de outra empresa e rascunho não abrem.
  const principal =
    document.querySelector('main#conteudo') || document.querySelector('main') || document.body;
  const texto = (el) => (el ? el.textContent.replace(/\\s+/g, ' ').trim() : '');
  return JSON.stringify({
    h1: texto(principal.querySelector('h1')),
    tituloDaAba: document.title,
    secoes: [...principal.querySelectorAll('h2')].map(texto),
    formularios: principal.querySelectorAll('form').length,
    campos: [...principal.querySelectorAll('input, select, textarea')].filter(visivel).length,
    invalidos: principal.querySelectorAll('[aria-invalid="true"]').length,
    botoes: [...principal.querySelectorAll('button')].filter(visivel).map(texto),
    avisos: [...principal.querySelectorAll('[role=status], [role=alert]')]
      .filter(visivel)
      .map(texto),
    links: [...principal.querySelectorAll('a')].map((a) => {
      const u = new URL(a.getAttribute('href'), location.origin);
      return { href: u.pathname, busca: u.search, protocolo: u.protocol, rotulo: texto(a) };
    }),
    largos: [...principal.querySelectorAll('*')]
      .filter((el) => {
        const r = el.getBoundingClientRect();
        return r.width > window.innerWidth + 1 || r.right > window.innerWidth + 1;
      })
      .slice(0, 6)
      .map((el) => ({
        tag: el.tagName.toLowerCase(),
        classe: String(el.className).slice(0, 80),
        largura: Math.round(el.getBoundingClientRect().width),
      })),
    janela: window.innerWidth,
    corpoTexto: texto(principal),
    corpoInteiro: document.body.textContent.replace(/\\s+/g, ' ').trim(),
  });
})()`;

/** Abre o `<details>` cujo resumo casa com o texto e envia o formulário vazio. */
const enviarVazio = (resumo) => `(() => {
  const alvo = [...document.querySelectorAll('details > summary')]
    .find((s) => s.textContent.includes(${JSON.stringify(resumo)}));
  if (!alvo) return 'sem resumo';
  alvo.parentElement.open = true;
  const form = alvo.parentElement.querySelector('form');
  if (!form) return 'sem formulario';
  form.requestSubmit();
  return 'enviado';
})()`;

const esperar = (ms) => new Promise((r) => setTimeout(r, ms));

/** Rotas que existem nesta fase. Link para fora delas é promessa quebrada. */
const ROTAS_CENTRAL = [
  '/central',
  '/central/cadastro',
  '/central/minha-empresa',
  '/central/contatos',
  '/central/documentos',
  '/central/usuarios',
  '/central/contratos',
  '/central/acesso',
  '/central/pagamentos',
  '/central/cobranca',
  '/central/seguranca',
  '/central/suporte',
  ROTA,
];

const naRotaCentral = (href) =>
  ROTAS_CENTRAL.includes(href) || href.startsWith(`${ROTA}/`) || href.startsWith('/central/suporte/');

function conferirLargura(nome, medida, pedida, rolagem, janela) {
  if (rolagem > janela + 1) {
    problemas.push(`${nome}: a pagina rola na horizontal (${rolagem} > ${janela})`);
  }
  if (janela > pedida + 1) {
    problemas.push(
      `${nome}: a janela de layout virou ${janela}px numa tela de ${pedida}px ` +
        `(conteudo largo demais): ${JSON.stringify(medida.largos)}`,
    );
  }
  if (medida.largos.length > 0) {
    problemas.push(`${nome}: elemento mais largo que a janela: ${JSON.stringify(medida.largos)}`);
  }
}

/** Nada que o cliente não devia ler pode estar na resposta HTTP. */
function conferirVazamento(nome, medida) {
  for (const [qual, marca] of Object.entries(MARCAS)) {
    if (medida.corpoInteiro.includes(marca)) {
      problemas.push(`${nome}: conteúdo ${qual} apareceu na tela do cliente`);
    }
  }
}

async function medir(nome, url, largura, altura, celular, { central = true } = {}) {
  await aba.tamanho(largura, altura, celular);
  await aba.ir(url, 1800);
  const rolagem = await aba.avaliar('document.documentElement.scrollWidth');
  const janela = await aba.avaliar('window.innerWidth');
  const medida = JSON.parse(await aba.avaliar(MEDIR));
  const arquivo = await aba.capturar(`${DESTINO}/${nome}.png`, true);
  console.log(
    `${nome} | h1="${medida.h1}" | secoes=${medida.secoes.length} | ` +
      `largura=${rolagem}/${janela} | ${arquivo}`,
  );
  conferirLargura(nome, medida, largura, rolagem, janela);
  if (central) {
    conferirVazamento(nome, medida);
    for (const link of medida.links) {
      if (link.protocolo !== 'http:' && link.protocolo !== 'https:') continue;
      if (link.href.startsWith('/admin')) {
        problemas.push(`${nome}: a Central aponta para o Painel (${link.href})`);
      }
      if (link.href.startsWith('/central') && !naRotaCentral(link.href)) {
        problemas.push(`${nome}: link para rota inexistente (${link.href} — "${link.rotulo}")`);
      }
    }
  }
  return medida;
}

try {
  criarContas();

  const alfa = CONTAS[0];
  const cookiesAlfa = cookiesDe(alfa);
  await aba.cookie(NOME_COOKIE.CLIENTE, cookiesAlfa.sessao, '/central');
  await aba.cookie(cookiesAlfa.csrf.nome, cookiesAlfa.csrf.valor, '/');

  // -------------------------------------------------------------------------
  // 1. Base vazia — o estado que só existe antes da primeira publicação
  // -------------------------------------------------------------------------
  for (const [rotulo, largura, altura, celular] of LARGURAS) {
    const nome = `6-14-ajuda-vazia-${rotulo}`;
    const medida = await medir(nome, `${BASE}${ROTA}`, largura, altura, celular);

    if (medida.h1 !== 'Ajuda') {
      problemas.push(`${nome}: a manchete é "${medida.h1}" e deveria ser "Ajuda"`);
    }
    if (!/ainda está sendo escrita/i.test(medida.corpoTexto)) {
      problemas.push(`${nome}: o estado vazio da base não ensina para que a tela serve`);
    }
    if (!/Nenhuma manutenção/i.test(medida.corpoTexto)) {
      problemas.push(`${nome}: o estado vazio dos comunicados não foi dito`);
    }
  }

  // -------------------------------------------------------------------------
  // 2. Base cheia, no pior caso
  // -------------------------------------------------------------------------
  const ids = criarConteudo();

  for (const [rotulo, largura, altura, celular] of LARGURAS) {
    const nome = `6-14-ajuda-cheia-${rotulo}`;
    const medida = await medir(nome, `${BASE}${ROTA}`, largura, altura, celular);

    if (!medida.secoes.includes('Comunicados')) {
      problemas.push(`${nome}: falta a seção de comunicados: ${JSON.stringify(medida.secoes)}`);
    }
    if (!medida.secoes.includes('Base de conhecimento')) {
      problemas.push(`${nome}: falta a seção da base: ${JSON.stringify(medida.secoes)}`);
    }
    if (!/Lances fora do ar/i.test(medida.corpoTexto)) {
      problemas.push(`${nome}: o comunicado de indisponibilidade não está na tela`);
    }
    if (!/Versão 2.4/i.test(medida.corpoTexto)) {
      problemas.push(`${nome}: o comunicado programado não está na tela`);
    }
    if (!/nota fiscal do mês/i.test(medida.corpoTexto)) {
      problemas.push(`${nome}: o verbete publicado não está na lista`);
    }
    if (!/Faturamento/i.test(medida.corpoTexto)) {
      problemas.push(`${nome}: a categoria não agrupa a lista`);
    }
  }

  // Busca sem resultado: a tela tem de separar "nada encontrado" de base vazia.
  for (const [rotulo, largura, altura, celular] of LARGURAS) {
    const nome = `6-14-ajuda-busca-vazia-${rotulo}`;
    const medida = await medir(
      nome,
      `${BASE}${ROTA}?busca=contrato+social+digitalizado`,
      largura,
      altura,
      celular,
    );
    if (!/Nada encontrado/i.test(medida.corpoTexto)) {
      problemas.push(`${nome}: a busca sem resultado não diz que não achou`);
    }
    if (/ainda está sendo escrita/i.test(medida.corpoTexto)) {
      problemas.push(`${nome}: busca sem resultado virou "base vazia", o que é falso`);
    }
  }

  // Busca que acha: o recorte tem de aparecer.
  {
    const nome = '6-14-ajuda-busca-achou-1440';
    const medida = await medir(nome, `${BASE}${ROTA}?busca=nota+fiscal`, 1440, 900, false);
    if (!/nota fiscal do mês/i.test(medida.corpoTexto)) {
      problemas.push(`${nome}: a busca não achou o verbete pelo título`);
    }
    if (/primeiro lance/i.test(medida.corpoTexto)) {
      problemas.push(`${nome}: a busca trouxe verbete fora do termo`);
    }
  }

  // Detalhe do verbete, inclusive o de pior caso.
  for (const [chave, titulo] of [
    ['verbete', 'nota fiscal do mês'],
    ['artigo', 'manutencao-programada'],
  ]) {
    for (const [rotulo, largura, altura, celular] of LARGURAS) {
      const nome = `6-14-verbete-${chave}-${rotulo}`;
      const medida = await medir(
        nome,
        `${BASE}${ROTA}/${ids[chave]}`,
        largura,
        altura,
        celular,
      );
      if (!new RegExp(titulo, 'i').test(medida.corpoTexto)) {
        problemas.push(`${nome}: o verbete aberto não é o pedido`);
      }
    }
  }

  // Verbete de outra empresa: 404, não "existe mas não é seu".
  {
    const alvo = `${BASE}${ROTA}/${ids.verbeteDaBeta}`;
    await aba.tamanho(1440, 900, false);
    await aba.ir(alvo, 1500);
    const medida = JSON.parse(await aba.avaliar(MEDIR));
    const arquivo = await aba.capturar(`${DESTINO}/6-14-verbete-de-outra-empresa-1440.png`, true);
    console.log(`6-14-verbete-de-outra-empresa-1440 | h1="${medida.h1}" | ${arquivo}`);
    if (medida.corpoInteiro.includes(MARCAS.deOutraEmpresa)) {
      problemas.push('6-14-verbete-de-outra-empresa: o conteúdo da outra empresa apareceu');
    }
  }

  // Rascunho pelo id direto: também 404.
  {
    await aba.ir(`${BASE}${ROTA}/${ids.verbeteRascunho}`, 1500);
    const medida = JSON.parse(await aba.avaliar(MEDIR));
    if (medida.corpoInteiro.includes(MARCAS.rascunho)) {
      problemas.push('6-14-verbete-rascunho: o rascunho abriu pelo id direto');
    }
  }

  // -------------------------------------------------------------------------
  // 3. Painel: comunicados e base de conhecimento
  // -------------------------------------------------------------------------
  const cookiesFlex = cookiesDaFlex(FLEX);
  await aba.cookie(NOME_COOKIE.FLEX, cookiesFlex.sessao, '/admin');
  await aba.cookie(cookiesFlex.csrf.nome, cookiesFlex.csrf.valor, '/');

  for (const [rotulo, largura, altura, celular] of LARGURAS) {
    const nome = `6-14-painel-comunicados-${rotulo}`;
    const medida = await medir(
      nome,
      `${BASE}${ROTA_COMUNICADOS}`,
      largura,
      altura,
      celular,
      { central: false },
    );
    if (medida.h1 !== 'Comunicados') {
      problemas.push(`${nome}: a manchete é "${medida.h1}" e deveria ser "Comunicados"`);
    }
    if (!medida.corpoTexto.includes('Rascunho')) {
      problemas.push(`${nome}: o Painel precisa mostrar o rascunho que a Central não vê`);
    }
    if (!medida.corpoTexto.includes('Encerrado')) {
      problemas.push(`${nome}: o Painel precisa mostrar o comunicado encerrado`);
    }
    if (!medida.botoes.some((b) => /Publicar|Recolher/.test(b))) {
      problemas.push(`${nome}: faltam os controles de publicação`);
    }
  }

  for (const [rotulo, largura, altura, celular] of LARGURAS) {
    const nome = `6-14-painel-conhecimento-${rotulo}`;
    const medida = await medir(
      nome,
      `${BASE}${ROTA_CONHECIMENTO}`,
      largura,
      altura,
      celular,
      { central: false },
    );
    if (medida.h1 !== 'Base de conhecimento') {
      problemas.push(`${nome}: a manchete é "${medida.h1}"`);
    }
    if (!medida.corpoTexto.includes('Publicado')) {
      problemas.push(`${nome}: falta a situação de cada verbete`);
    }
  }

  // Formulário vazio: a recusa é por campo, e a tela não grava nada.
  {
    const antes = db.one("SELECT COUNT(*) AS n FROM comunicados WHERE titulo LIKE 'V614%'");
    await aba.tamanho(1440, 900, false);
    await aba.ir(`${BASE}${ROTA_COMUNICADOS}`, 1800);
    const abriu = await aba.avaliar(enviarVazio('Novo comunicado'));
    if (!String(abriu).includes('enviado')) {
      problemas.push(`6-14-comunicado-vazio: não deu para enviar o formulário (${abriu})`);
    }
    await esperar(1500);
    const medida = JSON.parse(await aba.avaliar(MEDIR));
    const arquivo = await aba.capturar(`${DESTINO}/6-14-comunicado-vazio-1440.png`, true);
    console.log(
      `6-14-comunicado-vazio-1440 | invalidos=${medida.invalidos} | ` +
        `avisos=${medida.avisos.length} | ${arquivo}`,
    );
    if (medida.invalidos === 0) {
      problemas.push('6-14-comunicado-vazio: o formulário aceitou entrada vazia sem marcar campo');
    }
    const depois = db.one("SELECT COUNT(*) AS n FROM comunicados WHERE titulo LIKE 'V614%'");
    if (Number(depois?.n) !== Number(antes?.n)) {
      problemas.push('6-14-comunicado-vazio: o envio vazio gravou comunicado');
    }
  }

  // Formulário vazio em 320: a recusa precisa caber na tela estreita.
  {
    await aba.tamanho(320, 700, true);
    await aba.ir(`${BASE}${ROTA_CONHECIMENTO}`, 1800);
    const abriu = await aba.avaliar(enviarVazio('Novo verbete'));
    if (!String(abriu).includes('enviado')) {
      problemas.push(`6-14-verbete-vazio-320: não deu para enviar o formulário (${abriu})`);
    }
    await esperar(1500);
    const rolagem = await aba.avaliar('document.documentElement.scrollWidth');
    const janela = await aba.avaliar('window.innerWidth');
    const medida = JSON.parse(await aba.avaliar(MEDIR));
    const arquivo = await aba.capturar(`${DESTINO}/6-14-verbete-vazio-320.png`, true);
    console.log(
      `6-14-verbete-vazio-320 | invalidos=${medida.invalidos} | largura=${rolagem}/${janela} | ${arquivo}`,
    );
    conferirLargura('6-14-verbete-vazio-320', medida, 320, rolagem, janela);
    if (medida.invalidos === 0) {
      problemas.push('6-14-verbete-vazio-320: o formulário aceitou entrada vazia');
    }
  }

  // Quem não tem `suporte.ler` não vê conteúdo de cliente nenhum.
  {
    const cookiesSemSuporte = cookiesDaFlex(FLEX_SEM_SUPORTE);
    await aba.cookie(NOME_COOKIE.FLEX, cookiesSemSuporte.sessao, '/admin');
    await aba.cookie(cookiesSemSuporte.csrf.nome, cookiesSemSuporte.csrf.valor, '/');

    for (const [rota, nome] of [
      [ROTA_COMUNICADOS, '6-14-comunicados-sem-permissao-1440'],
      [ROTA_CONHECIMENTO, '6-14-conhecimento-sem-permissao-1440'],
    ]) {
      await aba.tamanho(1440, 900, false);
      await aba.ir(`${BASE}${rota}`, 1800);
      const medida = JSON.parse(await aba.avaliar(MEDIR));
      const arquivo = await aba.capturar(`${DESTINO}/${nome}.png`, true);
      console.log(`${nome} | avisos=${medida.avisos.length} | ${arquivo}`);
      if (!/não acessa/i.test(medida.corpoTexto)) {
        problemas.push(`${nome}: a recusa não foi dita`);
      }
      if (medida.corpoInteiro.includes('V614')) {
        problemas.push(`${nome}: conteúdo apareceu para quem não tem suporte.ler`);
      }
      if (medida.botoes.some((b) => /Publicar|Recolher/.test(b))) {
        problemas.push(`${nome}: controle de publicação apareceu sem permissão`);
      }
    }
  }

  const erros = [
    ...aba.falhas,
    ...aba.console.filter((l) => l.tipo === 'error').map((l) => l.texto),
  ]
    .filter((t) => String(t).trim() !== '')
    // O 404 é deliberado: a verificação de isolamento navega para o verbete de
    // outra empresa e para o rascunho, e `notFound()` responde 404 — que é
    // exatamente o comportamento esperado.
    .filter((t) => !/status of 404/i.test(String(t)));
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
  '\nSem problemas: ajuda da Central verificada vazia, cheia e em busca sem resultado, e as ' +
    'telas de comunicado e base do Painel verificadas em 1440, 390 e 320.',
);
