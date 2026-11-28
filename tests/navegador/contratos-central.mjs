/**
 * Verificação no navegador dos contratos na Central (tarefa 4.10, seção 5.4).
 *
 *     CHROMIUM_BIN=<chromium> node tests/navegador/contratos-central.mjs
 *
 * Um comando, três larguras, três contas, e **falha** quando o console tem
 * erro, quando a página rola na horizontal, quando a caixa de aceite aparece
 * para quem não pode aceitar, quando o aviso de que o aceite não é assinatura
 * eletrônica não chega à tela, quando o documento guardado não é entregue,
 * quando o aceite de ponta a ponta não grava a evidência, ou quando algum link
 * leva a rota que esta fase não construiu.
 *
 * As três contas são os três desenhos possíveis da tela:
 *
 *  1. **representante legal, no pior caso** — um contrato aguardando aceite com
 *     título de 120 caracteres sem espaço, escopo longo e condições completas,
 *     e é nele que o aceite é praticado de verdade, pela tela;
 *  2. **perfil de consulta** — vê e não aceita: nenhuma caixa de confirmação,
 *     e a tela diz de quem é o ato;
 *  3. **empresa nova** — nenhum contrato: o estado vazio precisa dizer que
 *     cadastro não é contratação, e não parecer uma tela quebrada.
 *
 * A massa é criada pelas **funções do domínio** (proposta, aceite da proposta,
 * conversão, envio do contrato), e não por `INSERT` à mão: `contrato_versoes`
 * só congela com documento gravado e hash conferido, e é justamente o documento
 * que esta tela entrega. Massa fabricada por SQL passaria pela tela e mentiria
 * no download.
 */
import { carregarEnvLocal } from '../../lib/config/env-local.ts';
carregarEnvLocal();

const { abrirBanco } = await import('../../lib/db/driver.ts');
const { criarSessao } = await import('../../lib/auth/sessao.ts');
const { NOME_COOKIE } = await import('../../lib/auth/cookie.ts');
const { nomeCookieCsrf, vinculoDe } = await import('../../lib/seguranca/csrf-comum.ts');
const { gerarTokenCsrf } = await import('../../lib/seguranca/csrf.ts');
const { contextoDaSessao } = await import('../../lib/tenant/contexto.ts');
const { criarProposta, definirCondicoes, adicionarItem } = await import(
  '../../lib/propostas/montagem.ts'
);
const { enviarProposta, registrarDecisaoDaProposta } = await import('../../lib/propostas/ciclo.ts');
const { converterPropostaEmContrato } = await import('../../lib/contratos/conversao.ts');
const { enviarContrato } = await import('../../lib/contratos/formalizacao.ts');
const { CAMPO_ACEITE_CONTRATO } = await import('../../lib/central/contratos-tipos.ts');
const { abrirNavegador, novaAba } = await import('./cdp.mjs');

const BASE = process.env.APP_URL ?? process.env.VERIF_BASE ?? 'http://localhost:3001';
const DESTINO = process.argv[2] ?? 'docs/relatorios/capturas/fase-4';
const ROTA = '/central/contratos';
const ROTA_ARQUIVO = '/central/contrato-arquivo';
const db = abrirBanco('var/flex-dev.sqlite');
const ts = new Date().toISOString();

// ---------------------------------------------------------------------------
// Massa
// ---------------------------------------------------------------------------

/** 120 caracteres sem espaço: o pior caso de quebra de linha num título. */
const TITULO_LONGO = `${'plataforma-de-leiloes-'.repeat(5)}plano-completo`;

const ESCOPO_LONGO =
  'Plataforma de leilões judiciais e extrajudiciais, com ambiente de produção e de homologação, ' +
  'migração do acervo existente, integração com dois tribunais, treinamento de até vinte pessoas ' +
  'da equipe da contratante e suporte em horário comercial, conforme o plano acordado na proposta ' +
  'que deu origem a este instrumento.';

const CONTAS = [
  {
    rotulo: 'legal',
    org: 'org_verif410_a',
    usuario: 'usr_verif410_a',
    nome: 'Lia Legal',
    cnpj: '41222333000181',
    papel: 'rol_cli_legal',
    aceita: true,
    comContrato: true,
  },
  {
    rotulo: 'consulta',
    org: 'org_verif410_b',
    usuario: 'usr_verif410_b',
    nome: 'Caio Consulta',
    cnpj: '41222333000182',
    papel: 'rol_cli_consulta',
    aceita: false,
    comContrato: true,
  },
  {
    rotulo: 'vazio',
    org: 'org_verif410_c',
    usuario: 'usr_verif410_c',
    nome: 'Vera Vazia',
    cnpj: '41222333000183',
    papel: 'rol_cli_legal',
    aceita: true,
    comContrato: false,
  },
];

/** Usuário da Flex que prepara a proposta e apresenta o contrato. */
const FLEX = {
  usuario: 'usr_verif410_flex',
  nome: 'Caio Comercial (Flex)',
  email: 'verif410flex@flex.test',
};

function limpar() {
  for (const c of CONTAS) {
    // A trilha não é apagada: `audit_log` é append-only (lib/auditoria.ts), e a
    // chave estrangeira da organização é ON DELETE SET NULL — as linhas desta
    // massa ficam sem empresa e fora do recorte de qualquer consulta.
    // **A empresa é apagada primeiro, e ela leva tudo.** Contrato apresentado e
    // versão congelada não se apagam um a um: `trg_contratos_vigente_nao_apaga`
    // e `trg_contrato_versoes_congelada_nao_apaga` recusam, e é de propósito
    // (014) — o que teve efeito jurídico fica. Os dois gatilhos abrem exceção
    // para o cascade deliberado da organização, que é o caminho da exclusão a
    // pedido do titular, e é esse caminho que a massa de verificação usa.
    db.run('DELETE FROM sessions WHERE user_id = ?', [c.usuario]);
    db.run('DELETE FROM memberships WHERE user_id = ?', [c.usuario]);
    db.run('DELETE FROM organizations WHERE id = ?', [c.org]);
    db.run('DELETE FROM users WHERE id = ?', [c.usuario]);
  }
  db.run('DELETE FROM sessions WHERE user_id = ?', [FLEX.usuario]);
  db.run('DELETE FROM memberships WHERE user_id = ?', [FLEX.usuario]);
  db.run('DELETE FROM users WHERE id = ?', [FLEX.usuario]);
}

/** Contexto a partir de uma sessão real: é o que o serviço espera receber. */
function contextoDe(userId, organizationId, escopo) {
  const { sessao } = criarSessao(db, { userId, escopo, organizationId }, new Date());
  return { ctx: contextoDaSessao(db, sessao), sessaoId: sessao.id };
}

const exigir = (resultado, oque) => {
  if (!resultado?.ok) throw new Error(`${oque} falhou: ${JSON.stringify(resultado)}`);
  return resultado;
};

async function contratoApresentado(ctxFlex, conta, escrita) {
  const organizacao = conta.org;
  const criada = exigir(
    criarProposta(
      db,
      ctxFlex,
      { organizacao, titulo: TITULO_LONGO, leadId: `lead_verif410_${conta.rotulo}` },
      escrita,
    ),
    'criar proposta',
  );

  exigir(
    definirCondicoes(
      db,
      ctxFlex,
      {
        organizacao,
        propostaId: criada.propostaId,
        prazoMeses: 24,
        fidelidadeMeses: 12,
        periodicidade: 'TRIMESTRAL',
        diaVencimento: 10,
        condicoesPagamento: 'Boleto registrado, com cinco dias úteis de carência.',
        indiceReajuste: 'IPCA',
        reajustePeriodicidadeMeses: 12,
        escopo: ESCOPO_LONGO,
        observacoes: 'Implantação a partir de janeiro, conforme o cronograma acordado.',
        validaAte: '2027-12-31',
      },
      escrita,
    ),
    'definir condições',
  );

  for (const item of [
    {
      categoria: 'IMPLANTACAO',
      recorrencia: 'UNICA',
      descricao: 'Implantação e migração do acervo existente',
      valorUnitarioCentavos: 1_200_000,
    },
    {
      categoria: 'MENSALIDADE',
      recorrencia: 'MENSAL',
      descricao: 'Mensalidade da plataforma, com dois ambientes',
      valorUnitarioCentavos: 250_000,
    },
  ]) {
    exigir(
      adicionarItem(db, ctxFlex, { organizacao, propostaId: criada.propostaId, ...item }, escrita),
      'adicionar item',
    );
  }

  exigir(
    await enviarProposta(db, ctxFlex, { organizacao, propostaId: criada.propostaId }, escrita),
    'enviar proposta',
  );
  exigir(
    registrarDecisaoDaProposta(
      db,
      ctxFlex,
      { organizacao, propostaId: criada.propostaId, decisao: 'ACEITA' },
      escrita,
    ),
    'aceitar proposta',
  );
  const conversao = exigir(
    converterPropostaEmContrato(db, ctxFlex, { organizacao, propostaId: criada.propostaId }, escrita),
    'converter em contrato',
  );
  exigir(
    await enviarContrato(db, ctxFlex, { organizacao, contratoId: conversao.contratoId }, escrita),
    'apresentar contrato',
  );
  return conversao.contratoId;
}

async function criarMassa() {
  limpar();

  db.run(
    `INSERT INTO users (id, escopo, nome, email, senha_hash, email_confirmado_em,
                        criado_em, atualizado_em)
     VALUES (?, 'FLEX', ?, ?, 'nao-usada', ?, ?, ?)`,
    [FLEX.usuario, FLEX.nome, FLEX.email, ts, ts, ts],
  );
  // : a massa precisa de contrato, preço e proposta ao mesmo tempo,
  // e é o papel que tem os três sem depender de como o catálogo divide o resto.
  const papelFlex = db.one("SELECT id FROM roles WHERE chave = 'ADMIN_MASTER'");
  if (!papelFlex) throw new Error('papel ADMIN_MASTER não está no banco');
  db.run(
    `INSERT INTO memberships (id, user_id, organization_id, role_id, principal,
                              criado_em, atualizado_em)
     VALUES (?, ?, NULL, ?, 1, ?, ?)`,
    [`mem_${FLEX.usuario}`, FLEX.usuario, papelFlex.id, ts, ts],
  );

  const contratos = {};

  for (const c of CONTAS) {
    db.run(
      `INSERT INTO organizations (id, razao_social, nome_fantasia, cnpj, status, status_em,
                                  criado_em, atualizado_em)
       VALUES (?, ?, ?, ?, 'PROSPECT', ?, ?, ?)`,
      [
        c.org,
        `Verificação 4.10 ${c.rotulo} Leilões Ltda`,
        `Verificação 4.10 ${c.rotulo}`,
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
      [c.usuario, c.nome, `verif410${c.rotulo}@cliente.test`, ts, ts, ts],
    );
    db.run(
      `INSERT INTO memberships (id, user_id, organization_id, role_id, principal,
                                criado_em, atualizado_em)
       VALUES (?, ?, ?, ?, 1, ?, ?)`,
      [`mem_${c.usuario}`, c.usuario, c.org, c.papel, ts, ts],
    );

    if (!c.comContrato) continue;

    db.run(
      `INSERT INTO leads (id, organization_id, status, status_em, razao_social, cnpj,
                          criado_em, atualizado_em, enviado_em, protocolo)
       VALUES (?, ?, 'NEGOCIACAO', ?, ?, ?, ?, ?, ?, ?)`,
      [
        `lead_verif410_${c.rotulo}`,
        c.org,
        ts,
        `Verificação 4.10 ${c.rotulo} Leilões Ltda`,
        c.cnpj,
        ts,
        ts,
        ts,
        `FX-2026-0410${c.rotulo === 'legal' ? '01' : '02'}`,
      ],
    );
  }

  // O contexto da Flex nasce de uma sessão real, como no Painel.
  const { ctx: ctxFlex, sessaoId } = contextoDe(FLEX.usuario, null, 'FLEX');
  const escrita = {
    ator: { tipo: 'USUARIO', userId: FLEX.usuario, nome: FLEX.nome, email: FLEX.email },
    origem: { area: 'PAINEL', ip: '203.0.113.9', userAgent: 'verificacao-4.10', sessaoId },
  };

  for (const c of CONTAS.filter((conta) => conta.comContrato)) {
    contratos[c.rotulo] = await contratoApresentado(ctxFlex, c, escrita);
  }
  return contratos;
}

let contratos;
try {
  contratos = await criarMassa();
} catch (erro) {
  limpar();
  throw erro;
}

// ---------------------------------------------------------------------------
// Navegador
// ---------------------------------------------------------------------------

/** Sessão e cofre de CSRF da conta. Esta tela grava (o aceite), então precisa. */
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

const nav = await abrirNavegador(9410);
const aba = await novaAba(nav);

const problemas = [];

const LARGURAS = [
  ['1440', 1440, 900, false],
  ['390', 390, 844, true],
  ['320', 320, 700, true],
];

/** O que a tela afirma: seções, campos, botões, links e o texto do corpo. */
const MEDIR = `(() => {
  const visivel = (el) => {
    const r = el.getBoundingClientRect();
    const s = getComputedStyle(el);
    return r.width > 0 && r.height > 0 && s.visibility !== 'hidden' && s.display !== 'none';
  };
  const principal = document.querySelector('main#conteudo');
  const texto = (el) => (el ? el.textContent.replace(/\\s+/g, ' ').trim() : '');
  return JSON.stringify({
    h1: texto(principal.querySelector('h1')),
    tituloDaAba: document.title,
    secoes: [...principal.querySelectorAll('h2')].map(texto),
    caixas: [...principal.querySelectorAll('input[type=checkbox]')].filter(visivel).length,
    botoes: [...principal.querySelectorAll('button')].filter(visivel).map(texto),
    avisos: [...principal.querySelectorAll('[role=status], [role=alert]')]
      .filter(visivel)
      .map(texto),
    links: [...principal.querySelectorAll('a')].map((a) => {
      const u = new URL(a.getAttribute('href'), location.origin);
      return { href: u.pathname, busca: u.search, protocolo: u.protocol, rotulo: texto(a) };
    }),
    corpoTexto: texto(principal),
  });
})()`;

/** Marca a caixa de confirmação e envia o formulário do aceite. */
const ACEITAR = `(() => {
  const caixa = document.querySelector('main input[name="${CAMPO_ACEITE_CONTRATO.confirmacao}"]');
  if (!caixa) return 'sem caixa de confirmação';
  caixa.click();
  const form = caixa.closest('form');
  if (!form) return 'caixa fora de formulário';
  form.requestSubmit(form.querySelector('button[type=submit]'));
  return 'enviado';
})()`;

const esperar = (ms) => new Promise((r) => setTimeout(r, ms));

/** Rotas que existem nesta fase. Link para fora delas é promessa quebrada. */
const ROTAS_PERMITIDAS = [
  '/central',
  '/central/cadastro',
  '/central/minha-empresa',
  '/central/contatos',
  '/central/documentos',
  '/central/usuarios',
  ROTA_ARQUIVO,
  ROTA,
];

const naRota = (href) =>
  ROTAS_PERMITIDAS.includes(href) || href.startsWith(`${ROTA}/`);

try {
  for (const conta of CONTAS) {
    const cookies = cookiesDe(conta);
    await aba.cookie(NOME_COOKIE.CLIENTE, cookies.sessao, '/central');
    await aba.cookie(cookies.csrf.nome, cookies.csrf.valor, '/');

    for (const [rotulo, largura, altura, celular] of LARGURAS) {
      // --- a lista ---------------------------------------------------------
      const nomeLista = `4-10-lista-${conta.rotulo}-${rotulo}`;
      await aba.tamanho(largura, altura, celular);
      await aba.ir(`${BASE}${ROTA}`, 1800);

      let rolagem = await aba.avaliar('document.documentElement.scrollWidth');
      let janela = await aba.avaliar('window.innerWidth');
      const lista = JSON.parse(await aba.avaliar(MEDIR));
      const arquivoLista = await aba.capturar(`${DESTINO}/${nomeLista}.png`, true);
      console.log(
        `${nomeLista} | h1="${lista.h1}" | avisos=${lista.avisos.length} | ` +
          `largura=${rolagem}/${janela} | ${arquivoLista}`,
      );

      if (rolagem > janela + 1) {
        problemas.push(`${nomeLista}: a página rola na horizontal (${rolagem} > ${janela})`);
      }
      if (lista.h1 !== 'Contratos') {
        problemas.push(`${nomeLista}: a manchete é "${lista.h1}" e deveria ser "Contratos"`);
      }
      if (!lista.tituloDaAba.includes('Contratos')) {
        problemas.push(`${nomeLista}: o título da aba não é o da tela ("${lista.tituloDaAba}")`);
      }

      if (conta.comContrato) {
        if (!/aguarda o aceite da empresa/i.test(lista.corpoTexto)) {
          problemas.push(`${nomeLista}: a lista não avisa que há contrato esperando aceite`);
        }
        if (!/Aguardando aceite/i.test(lista.corpoTexto)) {
          problemas.push(`${nomeLista}: o estado do contrato não aparece na linha`);
        }
        if (conta.aceita && !/Ler e aceitar/i.test(lista.corpoTexto)) {
          problemas.push(`${nomeLista}: quem pode aceitar não vê o caminho para o ato`);
        }
        if (!conta.aceita && !/representante legal/i.test(lista.corpoTexto)) {
          problemas.push(`${nomeLista}: a tela não diz de quem é o ato de aceitar`);
        }
      } else {
        if (!/Nenhum contrato por aqui/i.test(lista.corpoTexto)) {
          problemas.push(`${nomeLista}: a lista vazia não é dita`);
        }
        if (!/Cadastro não é contratação/i.test(lista.corpoTexto)) {
          problemas.push(`${nomeLista}: o estado vazio não explica por que não há contrato`);
        }
        if (/Aguardando aceite/i.test(lista.corpoTexto)) {
          problemas.push(`${nomeLista}: a empresa sem contrato mostra pendência de aceite`);
        }
      }

      for (const fora of lista.links.filter(
        (l) => l.protocolo.startsWith('http') && !naRota(l.href),
      )) {
        problemas.push(`${nomeLista}: link para rota inexistente ${JSON.stringify(fora)}`);
      }

      if (!conta.comContrato) continue;

      // --- a ficha ---------------------------------------------------------
      const nomeFicha = `4-10-ficha-${conta.rotulo}-${rotulo}`;
      await aba.ir(`${BASE}${ROTA}/${contratos[conta.rotulo]}`, 1800);

      rolagem = await aba.avaliar('document.documentElement.scrollWidth');
      janela = await aba.avaliar('window.innerWidth');
      const ficha = JSON.parse(await aba.avaliar(MEDIR));
      const arquivoFicha = await aba.capturar(`${DESTINO}/${nomeFicha}.png`, true);
      console.log(
        `${nomeFicha} | secoes=${ficha.secoes.length} | caixas=${ficha.caixas} | ` +
          `largura=${rolagem}/${janela} | ${arquivoFicha}`,
      );

      if (rolagem > janela + 1) {
        problemas.push(`${nomeFicha}: a página rola na horizontal (${rolagem} > ${janela})`);
      }
      for (const secao of ['O instrumento', 'Condições desta versão', 'Aceite']) {
        if (!ficha.secoes.includes(secao)) {
          problemas.push(`${nomeFicha}: a seção "${secao}" não aparece`);
        }
      }
      if (!/não é assinatura eletrônica qualificada nem avançada/i.test(ficha.corpoTexto)) {
        problemas.push(`${nomeFicha}: o aviso de que o aceite não é assinatura não está na tela`);
      }
      if (!/Ler o contrato/i.test(ficha.corpoTexto)) {
        problemas.push(`${nomeFicha}: a leitura integral não é oferecida`);
      }
      if (!/Baixar cópia/i.test(ficha.corpoTexto)) {
        problemas.push(`${nomeFicha}: o download da cópia não é oferecido`);
      }
      if (!ficha.corpoTexto.includes(ESCOPO_LONGO.slice(0, 60))) {
        problemas.push(`${nomeFicha}: o escopo congelado não chega à tela`);
      }

      // A caixa de confirmação é só de quem pode aceitar.
      if (conta.aceita && ficha.caixas === 0) {
        problemas.push(`${nomeFicha}: quem pode aceitar não tem caixa de confirmação`);
      }
      if (!conta.aceita) {
        if (ficha.caixas > 0) {
          problemas.push(`${nomeFicha}: caixa de confirmação para quem não pode aceitar`);
        }
        if (!/representante legal/i.test(ficha.corpoTexto)) {
          problemas.push(`${nomeFicha}: a tela não diz de quem é o ato`);
        }
      }

      // Nenhum dado da outra empresa nesta tela.
      for (const outra of CONTAS.filter((c) => c.org !== conta.org)) {
        if (ficha.corpoTexto.includes(outra.cnpj) || ficha.corpoTexto.includes(outra.nome)) {
          problemas.push(`${nomeFicha}: dado da empresa ${outra.rotulo} aparece nesta tela`);
        }
      }

      for (const fora of ficha.links.filter(
        (l) => l.protocolo.startsWith('http') && !naRota(l.href),
      )) {
        problemas.push(`${nomeFicha}: link para rota inexistente ${JSON.stringify(fora)}`);
      }
    }
  }

  // -------------------------------------------------------------------------
  // O documento guardado é entregue de verdade
  // -------------------------------------------------------------------------
  const legal = CONTAS[0];
  const cookiesLegal = cookiesDe(legal);
  await aba.cookie(NOME_COOKIE.CLIENTE, cookiesLegal.sessao, '/central');
  await aba.cookie(cookiesLegal.csrf.nome, cookiesLegal.csrf.valor, '/');
  await aba.tamanho(1440, 900, false);

  await aba.ir(
    `${BASE}${ROTA_ARQUIVO}?contrato=${contratos.legal}&acao=abrir`,
    2000,
  );
  const doDocumento = await aba.avaliar(
    "document.body.textContent.replace(/\\s+/g, ' ').slice(0, 4000)",
  );
  const caminhoDocumento = await aba.avaliar('location.pathname');
  await aba.capturar(`${DESTINO}/4-10-instrumento-1440.png`, true);
  console.log(`4-10-instrumento | caminho=${caminhoDocumento} | ${doDocumento.length} caracteres`);

  if (caminhoDocumento !== ROTA_ARQUIVO) {
    problemas.push(`instrumento: a rota redirecionou para ${caminhoDocumento}`);
  }
  for (const esperado of ['Condições', 'Itens e valores acordados', 'Escopo']) {
    if (!doDocumento.includes(esperado)) {
      problemas.push(`instrumento: o documento entregue não tem "${esperado}"`);
    }
  }

  // Recusa: contrato que não é desta empresa volta para a lista, com o aviso.
  await aba.ir(`${BASE}${ROTA_ARQUIVO}?contrato=ctr_que_nao_existe&acao=abrir`, 2000);
  const depoisDaRecusa = JSON.parse(await aba.avaliar(MEDIR));
  const caminhoRecusa = await aba.avaliar('location.pathname');
  await aba.capturar(`${DESTINO}/4-10-aviso-arquivo-1440.png`, true);
  console.log(`4-10-aviso-arquivo | caminho=${caminhoRecusa}`);

  if (!caminhoRecusa.startsWith(ROTA)) {
    problemas.push(`volta do arquivo: a recusa levou a ${caminhoRecusa} em vez de ${ROTA}`);
  }
  if (!/não está no alcance da sua empresa/i.test(depoisDaRecusa.corpoTexto)) {
    problemas.push('volta do arquivo: a tela não diz por que o documento não abriu');
  }

  // -------------------------------------------------------------------------
  // O aceite, de ponta a ponta, pela tela
  // -------------------------------------------------------------------------
  await aba.ir(`${BASE}${ROTA}/${contratos.legal}`, 1800);
  const resultadoClique = await aba.avaliar(ACEITAR);
  await esperar(2600);
  const depoisDoAceite = JSON.parse(await aba.avaliar(MEDIR));
  await aba.capturar(`${DESTINO}/4-10-aceite-1440.png`, true);
  console.log(
    `4-10-aceite | clique=${resultadoClique} | avisos=${JSON.stringify(
      depoisDoAceite.avisos,
    ).slice(0, 180)}`,
  );

  if (resultadoClique !== 'enviado') {
    problemas.push(`aceite: não foi possível enviar o formulário (${resultadoClique})`);
  }
  if (!/Aceite registrado/i.test(depoisDoAceite.corpoTexto)) {
    problemas.push('aceite: a tela não confirma o registro');
  }
  if (!depoisDoAceite.secoes.includes('Evidência do aceite')) {
    problemas.push('aceite: a evidência não aparece depois do ato');
  }
  if (!/Baixar comprovante do aceite/i.test(depoisDoAceite.corpoTexto)) {
    problemas.push('aceite: o comprovante não é oferecido depois do ato');
  }
  if (depoisDoAceite.caixas > 0) {
    problemas.push('aceite: a caixa de confirmação continua na tela depois do aceite');
  }
  if (!/Ativo/i.test(depoisDoAceite.corpoTexto)) {
    problemas.push('aceite: o contrato não aparece como ativo');
  }

  // E a evidência está no banco, com origem e IP.
  const gravado = db.one(
    `SELECT origem, ip, user_agent, usuario_nome FROM aceites
      WHERE organization_id = ? AND contrato_id = ?`,
    [legal.org, contratos.legal],
  );
  if (!gravado) {
    problemas.push('aceite: nenhuma evidência gravada em aceites');
  } else {
    if (gravado.origem !== 'CENTRAL') {
      problemas.push(`aceite: a origem gravada é ${gravado.origem} e deveria ser CENTRAL`);
    }
    if (!gravado.ip || !gravado.user_agent) {
      problemas.push('aceite: a evidência técnica (IP e agente) não foi gravada');
    }
    if (gravado.usuario_nome !== legal.nome) {
      problemas.push(`aceite: a evidência nomeia ${gravado.usuario_nome}`);
    }
  }

  // -------------------------------------------------------------------------
  // O comprovante do aceite é entregue
  // -------------------------------------------------------------------------
  await aba.ir(
    `${BASE}${ROTA_ARQUIVO}?contrato=${contratos.legal}&acao=abrir&tipo=comprovante`,
    2000,
  );
  const doComprovante = await aba.avaliar(
    "document.body.textContent.replace(/\\s+/g, ' ').slice(0, 4000)",
  );
  await aba.capturar(`${DESTINO}/4-10-comprovante-1440.png`, true);
  console.log(`4-10-comprovante | ${doComprovante.length} caracteres`);

  for (const esperado of [
    'Comprovante de aceite',
    legal.nome,
    'Endereço IP',
    'Impressão digital',
    'não é assinatura eletrônica qualificada nem avançada',
  ]) {
    if (!doComprovante.includes(esperado)) {
      problemas.push(`comprovante: falta "${esperado}"`);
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
console.log('\nSem problemas: contratos da Central verificados nas três contas.');
