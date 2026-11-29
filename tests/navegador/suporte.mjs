/**
 * Verificação no navegador do suporte nas duas pontas: a Central da empresa
 * (tarefa 6.11, seção 5.8) e a fila do Painel (tarefa 6.13, seção 6.8).
 *
 *     CHROMIUM_BIN=<chromium> node tests/navegador/suporte.mjs
 *
 * Um comando, três larguras, três contas, e **falha** quando o console tem
 * erro, quando a página rola na horizontal, quando o comentário interno da
 * equipe aparece em qualquer tela do cliente, quando o estado vazio não é dito,
 * quando o formulário de abertura não recusa entrada vazia, quando quem não
 * pode abrir chamado vê o formulário, ou quando algum link leva a rota que esta
 * fase não construiu.
 *
 * As três contas são os três desenhos possíveis da tela:
 *
 *  1. **administrador, no pior caso** — três chamados, um deles com assunto de
 *     160 caracteres sem espaço, descrição de três mil caracteres, anexo,
 *     resposta pública da Flex **e um comentário interno**: é esta conta que
 *     prova que o comentário não vaza;
 *  2. **perfil de consulta** — vê e não abre: nenhum formulário, e a tela diz
 *     de quem é o ato;
 *  3. **empresa nova** — nenhum chamado: o estado vazio precisa ensinar para
 *     que serve a tela, e não parecer uma tela quebrada.
 *
 * A massa é criada pelas **funções do domínio** (`abrirChamado`), e não por
 * `INSERT` à mão: o protocolo, o anexo no armazenamento e a trilha nascem lá, e
 * massa fabricada por SQL passaria pela tela e mentiria no anexo. O que entra
 * por SQL é só o que a 6.13 vai escrever (mensagem e comentário da Flex), que
 * ainda não tem função.
 */
import { carregarEnvLocal } from '../../lib/config/env-local.ts';
carregarEnvLocal();

const { abrirBanco } = await import('../../lib/db/driver.ts');
const { criarSessao } = await import('../../lib/auth/sessao.ts');
const { NOME_COOKIE } = await import('../../lib/auth/cookie.ts');
const { nomeCookieCsrf, vinculoDe } = await import('../../lib/seguranca/csrf-comum.ts');
const { gerarTokenCsrf } = await import('../../lib/seguranca/csrf.ts');
const { contextoDaSessao } = await import('../../lib/tenant/contexto.ts');
const { abrirChamado } = await import('../../lib/suporte/chamados.ts');
const { CAMPOS_CHAMADO } = await import('../../lib/suporte/chamado-tipos.ts');
const { CAMPOS_FILA } = await import('../../lib/suporte/fila-tipos.ts');
const { abrirNavegador, novaAba } = await import('./cdp.mjs');

const BASE = process.env.APP_URL ?? process.env.VERIF_BASE ?? 'http://localhost:3001';
const DESTINO = process.argv[2] ?? 'docs/relatorios/capturas/fase-6';
const ROTA = '/central/suporte';
const ROTA_NOVO = `${ROTA}/novo`;
const ROTA_ANEXO = `${ROTA}/anexo`;
const ROTA_FILA = '/admin/suporte';
const ROTA_ANEXO_FILA = `${ROTA_FILA}/anexo`;
const db = abrirBanco('var/flex-dev.sqlite');
const ts = new Date().toISOString();

// ---------------------------------------------------------------------------
// Massa
// ---------------------------------------------------------------------------

/** 160 caracteres sem espaço: o pior caso de quebra de linha num assunto. */
const ASSUNTO_LONGO = `${'lance-nao-confirma-no-leilao-'.repeat(5)}erro-intermitente`.slice(0, 160);

/** Três mil caracteres: a descrição que uma pessoa irritada escreve de verdade. */
const DESCRICAO_LONGA = `${'Ao confirmar o lance a tela volta para a lista sem mensagem nenhuma. '.repeat(
  45,
)}`.slice(0, 3000);

const COMENTARIO_INTERNO =
  'COMENTARIO-INTERNO-NAO-PODE-VAZAR: cliente já reclamou três vezes, ver com o jurídico.';

const RESPOSTA_PUBLICA = 'Reproduzimos o erro no ambiente de homologação e já temos a causa.';

const CONTAS = [
  {
    rotulo: 'admin',
    org: 'org_verif611_a',
    usuario: 'usr_verif611_a',
    nome: 'Alice Admin',
    cnpj: '61222333000181',
    papel: 'rol_cli_admin',
    abre: true,
    comChamado: true,
  },
  {
    rotulo: 'consulta',
    org: 'org_verif611_b',
    usuario: 'usr_verif611_b',
    nome: 'Caio Consulta',
    cnpj: '61222333000182',
    papel: 'rol_cli_consulta',
    abre: false,
    comChamado: true,
  },
  {
    rotulo: 'vazio',
    org: 'org_verif611_c',
    usuario: 'usr_verif611_c',
    nome: 'Vera Vazia',
    cnpj: '61222333000183',
    papel: 'rol_cli_admin',
    abre: true,
    comChamado: false,
  },
];

/** Usuário da Flex que responde e comenta internamente. */
const FLEX = {
  usuario: 'usr_verif611_flex',
  nome: 'Sofia Suporte (Flex)',
  email: 'verif611flex@flex.test',
  papel: 'SUPORTE',
};

/**
 * Usuário da Flex **sem** `suporte.ler`: é ele que prova que a fila recusa
 * quem não é do suporte em vez de mostrar chamado de cliente a qualquer perfil.
 */
const FLEX_SEM_SUPORTE = {
  usuario: 'usr_verif613_comercial',
  nome: 'Cora Comercial (Flex)',
  email: 'verif613comercial@flex.test',
  papel: 'COMERCIAL',
};

function limpar() {
  for (const c of CONTAS) {
    // A trilha não é apagada: `audit_log` é append-only, e a chave estrangeira
    // da organização é ON DELETE SET NULL — as linhas desta massa ficam sem
    // empresa e fora do recorte de qualquer consulta. A empresa é apagada
    // primeiro, e o cascade leva chamado, mensagem e anexo.
    // Duas contas por empresa: a da tela e, nas que nao abrem chamado, a que
    // abriu a massa. Esquecer a segunda derruba a execucao seguinte na chave
    // unica de e-mail.
    for (const userId of [c.usuario, `${c.usuario}_autor`]) {
      db.run('DELETE FROM sessions WHERE user_id = ?', [userId]);
      db.run('DELETE FROM memberships WHERE user_id = ?', [userId]);
    }
    db.run('DELETE FROM organizations WHERE id = ?', [c.org]);
    for (const userId of [c.usuario, `${c.usuario}_autor`]) {
      db.run('DELETE FROM users WHERE id = ?', [userId]);
    }
  }
  for (const flex of [FLEX, FLEX_SEM_SUPORTE]) {
    db.run('DELETE FROM sessions WHERE user_id = ?', [flex.usuario]);
    db.run('DELETE FROM memberships WHERE user_id = ?', [flex.usuario]);
    db.run('DELETE FROM users WHERE id = ?', [flex.usuario]);
  }
}

function contextoDe(userId, organizationId, escopo) {
  const { sessao } = criarSessao(db, { userId, escopo, organizationId }, new Date());
  return { ctx: contextoDaSessao(db, sessao), sessaoId: sessao.id };
}

/** PDF mínimo de verdade: a assinatura do conteúdo é conferida no envio. */
function pdf(marca) {
  return new Uint8Array([
    ...[0x25, 0x50, 0x44, 0x46, 0x2d, 0x31, 0x2e, 0x34, 0x0a],
    ...Buffer.from(marca, 'utf8'),
  ]);
}

const exigir = (resultado, oque) => {
  if (!resultado?.ok) throw new Error(`${oque} falhou: ${JSON.stringify(resultado)}`);
  return resultado;
};

function mensagemDaFlex(ticketId, organizationId, visibilidade, corpo, sufixo) {
  db.run(
    `INSERT INTO ticket_mensagens
       (id, organization_id, ticket_id, visibilidade, lado, autor_user_id, autor_nome,
        corpo, criado_em)
     VALUES (?, ?, ?, ?, 'FLEX', ?, ?, ?, ?)`,
    [
      `tms_verif611_${sufixo}`,
      organizationId,
      ticketId,
      visibilidade,
      FLEX.usuario,
      FLEX.nome,
      corpo,
      ts,
    ],
  );
}

async function criarMassa() {
  limpar();

  for (const flex of [FLEX, FLEX_SEM_SUPORTE]) {
    db.run(
      `INSERT INTO users (id, escopo, nome, email, senha_hash, email_confirmado_em,
                          criado_em, atualizado_em)
       VALUES (?, 'FLEX', ?, ?, 'nao-usada', ?, ?, ?)`,
      [flex.usuario, flex.nome, flex.email, ts, ts, ts],
    );
    const papelFlex = db.one('SELECT id FROM roles WHERE chave = ?', [flex.papel]);
    if (!papelFlex) throw new Error(`papel ${flex.papel} não está no banco`);
    db.run(
      `INSERT INTO memberships (id, user_id, organization_id, role_id, principal,
                                criado_em, atualizado_em)
       VALUES (?, ?, NULL, ?, 1, ?, ?)`,
      [`mem_${flex.usuario}`, flex.usuario, papelFlex.id, ts, ts],
    );
  }

  for (const c of CONTAS) {
    db.run(
      `INSERT INTO organizations (id, razao_social, nome_fantasia, cnpj, status, status_em,
                                  criado_em, atualizado_em)
       VALUES (?, ?, ?, ?, 'PROSPECT', ?, ?, ?)`,
      [
        c.org,
        `Verificação 6.11 ${c.rotulo} Leilões Ltda`,
        `Verificação 6.11 ${c.rotulo}`,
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
      [c.usuario, c.nome, `verif611${c.rotulo}@cliente.test`, ts, ts, ts],
    );
    db.run(
      `INSERT INTO memberships (id, user_id, organization_id, role_id, principal,
                                criado_em, atualizado_em)
       VALUES (?, ?, ?, ?, 1, ?, ?)`,
      [`mem_${c.usuario}`, c.usuario, c.org, c.papel, ts, ts],
    );
  }

  const chamados = {};

  // O chamado do perfil de consulta precisa de quem o abriu: a conta de
  // consulta não abre chamado, e um chamado sem autor não é caso real. Ele é
  // aberto por um usuário administrador temporário da mesma empresa.
  for (const c of CONTAS.filter((conta) => conta.comChamado)) {
    const autor = c.abre ? c : { ...c, papel: 'rol_cli_admin' };
    let userId = c.usuario;

    if (!c.abre) {
      userId = `${c.usuario}_autor`;
      db.run(
        `INSERT INTO users (id, escopo, nome, email, senha_hash, email_confirmado_em,
                            criado_em, atualizado_em)
         VALUES (?, 'CLIENTE', ?, ?, 'nao-usada', ?, ?, ?)`,
        [userId, `${c.nome} (autor)`, `verif611${c.rotulo}autor@cliente.test`, ts, ts, ts],
      );
      db.run(
        `INSERT INTO memberships (id, user_id, organization_id, role_id, principal,
                                  criado_em, atualizado_em)
         VALUES (?, ?, ?, 'rol_cli_admin', 1, ?, ?)`,
        [`mem_${userId}`, userId, c.org, ts, ts],
      );
    }

    const { ctx, sessaoId } = contextoDe(userId, c.org, 'CLIENTE');
    const escrita = {
      ator: { tipo: 'USUARIO', userId, nome: autor.nome, email: `verif611${c.rotulo}@cliente.test` },
      origem: { area: 'CENTRAL', ip: '203.0.113.11', userAgent: 'verificacao-6.11', sessaoId },
    };

    const pior = exigir(
      await abrirChamado(
        db,
        ctx,
        {
          categoria: 'TECNICO',
          assunto: ASSUNTO_LONGO,
          descricao: DESCRICAO_LONGA,
          prioridadeSugerida: 'CRITICA',
          arquivos: [
            {
              nomeOriginal: 'print-da-tela-do-erro-ao-confirmar-o-lance.pdf',
              tipoMime: 'application/pdf',
              conteudo: pdf(`evidencia-${c.rotulo}`),
            },
          ],
        },
        escrita,
      ),
      `abrir chamado (pior caso, ${c.rotulo})`,
    );

    // A conversa: uma resposta pública e um comentário interno no mesmo
    // chamado. É o par que o teste de vazamento precisa.
    mensagemDaFlex(pior.id, c.org, 'PUBLICA', RESPOSTA_PUBLICA, `pub_${c.rotulo}`);
    mensagemDaFlex(pior.id, c.org, 'INTERNA', COMENTARIO_INTERNO, `int_${c.rotulo}`);
    db.run(
      `UPDATE tickets
          SET status = 'AGUARDANDO_CLIENTE', prioridade = 'ALTA',
              responsavel_user_id = ?, primeira_resposta_em = ?
        WHERE id = ?`,
      [FLEX.usuario, ts, pior.id],
    );

    // Um chamado curto e um fechado, para a lista ter mais de uma linha e mais
    // de um estado.
    const duvida = exigir(
      await abrirChamado(
        db,
        ctx,
        {
          categoria: 'DUVIDA',
          assunto: 'Como troco o responsável financeiro?',
          descricao: 'Preciso trocar quem recebe a fatura e não achei a tela.',
          prioridadeSugerida: 'BAIXA',
        },
        escrita,
      ),
      'abrir chamado (dúvida)',
    );
    const fechado = exigir(
      await abrirChamado(
        db,
        ctx,
        {
          categoria: 'ACESSO',
          assunto: 'Senha não chegava por e-mail',
          descricao: 'Resolvido com a nossa equipe de TI, pode encerrar.',
          prioridadeSugerida: 'MEDIA',
        },
        escrita,
      ),
      'abrir chamado (fechado)',
    );
    db.run(
      `UPDATE tickets SET status = 'FECHADO', fechado_em = ?, prioridade = 'MEDIA' WHERE id = ?`,
      [ts, fechado.id],
    );

    chamados[c.rotulo] = { pior: pior.id, duvida: duvida.id, fechado: fechado.id };
  }

  return chamados;
}

let chamados;
try {
  chamados = await criarMassa();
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

/** Sessão do Painel para um usuário da Flex. */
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

const nav = await abrirNavegador(9611);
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
  const principal = document.querySelector('main#conteudo') || document.querySelector('main');
  const texto = (el) => (el ? el.textContent.replace(/\\s+/g, ' ').trim() : '');
  return JSON.stringify({
    h1: texto(principal.querySelector('h1')),
    tituloDaAba: document.title,
    secoes: [...principal.querySelectorAll('h2')].map(texto),
    formularios: principal.querySelectorAll('form').length,
    arquivos: [...principal.querySelectorAll('input[type=file]')].filter(visivel).length,
    radios: [...principal.querySelectorAll('input[type=radio]')].filter(visivel).length,
    botoes: [...principal.querySelectorAll('button')].filter(visivel).map(texto),
    avisos: [...principal.querySelectorAll('[role=status], [role=alert]')]
      .filter(visivel)
      .map(texto),
    links: [...principal.querySelectorAll('a')].map((a) => {
      const u = new URL(a.getAttribute('href'), location.origin);
      return { href: u.pathname, busca: u.search, protocolo: u.protocol, rotulo: texto(a) };
    }),
    // Elementos mais largos que a janela. Comparar scrollWidth com innerWidth
    // nao basta: na emulacao de celular o navegador reescala a janela de layout
    // para caber o conteudo, e os dois numeros crescem juntos -- o transbordo
    // passa, e a pessoa ve a tela inteira menor.
    largos: [...principal.querySelectorAll('*')]
      .filter((el) => {
        const r = el.getBoundingClientRect();
        return r.width > window.innerWidth + 1 || r.right > window.innerWidth + 1;
      })
      .slice(0, 6)
      .map((el) => {
        const r = el.getBoundingClientRect();
        return el.tagName + '.' + String(el.className).slice(0, 60) + ' w=' + Math.round(r.width);
      }),
    janela: window.innerWidth,
    corpoTexto: texto(principal),
    corpoInteiro: document.body.textContent.replace(/\\s+/g, ' ').trim(),
  });
})()`;

/** Envia o formulário de abertura sem preencher nada. */
const ENVIAR_VAZIO = `(() => {
  const form = document.querySelector('main form');
  if (!form) return 'sem formulário';
  form.requestSubmit(form.querySelector('button[type=submit]'));
  return 'enviado';
})()`;

/** Preenche a abertura e envia, como a pessoa faria. */
const ABRIR_DE_VERDADE = `(() => {
  const form = document.querySelector('main form');
  if (!form) return 'sem formulário';
  const set = (nome, valor) => {
    const el = form.elements.namedItem(nome);
    if (!el) return false;
    el.value = valor;
    el.dispatchEvent(new Event('change', { bubbles: true }));
    return true;
  };
  if (!set('${CAMPOS_CHAMADO.categoria}', 'FINANCEIRO')) return 'sem categoria';
  if (!set('${CAMPOS_CHAMADO.assunto}', 'Fatura de dezembro com valor diferente do contrato'))
    return 'sem assunto';
  if (!set('${CAMPOS_CHAMADO.descricao}',
    'A fatura veio com dois itens que não estão no contrato assinado. Pedimos a revisão.'))
    return 'sem descricao';
  const media = form.querySelector('input[name="${CAMPOS_CHAMADO.prioridade}"][value="MEDIA"]');
  if (!media) return 'sem prioridade';
  media.click();
  form.requestSubmit(form.querySelector('button[type=submit]'));
  return 'enviado';
})()`;

/** Responde o chamado pela tela de detalhe. */
const RESPONDER = `(() => {
  const area = document.querySelector('main textarea[name="${CAMPOS_CHAMADO.corpo}"]');
  if (!area) return 'sem caixa de resposta';
  area.value = 'Conferimos aqui e o erro continua no leilão de hoje à tarde.';
  area.dispatchEvent(new Event('change', { bubbles: true }));
  const form = area.closest('form');
  if (!form) return 'caixa fora de formulário';
  form.requestSubmit(form.querySelector('button[type=submit]'));
  return 'enviado';
})()`;

/** Classifica a prioridade pela tela da fila. */
const CLASSIFICAR_NA_FILA = `(() => {
  const campo = document.querySelector('main select[name="${CAMPOS_FILA.prioridade}"]');
  if (!campo) return 'sem seletor de prioridade';
  campo.value = 'ALTA';
  campo.dispatchEvent(new Event('change', { bubbles: true }));
  const form = campo.closest('form');
  if (!form) return 'seletor fora de formulário';
  form.requestSubmit(form.querySelector('button[type=submit]'));
  return 'enviado';
})()`;

/** Atribui o chamado ao usuário de suporte da massa. */
const ATRIBUIR_NA_FILA = `(() => {
  const campo = document.querySelector('main select[name="${CAMPOS_FILA.responsavel}"]');
  if (!campo) return 'sem seletor de responsável';
  campo.value = '${FLEX.usuario}';
  campo.dispatchEvent(new Event('change', { bubbles: true }));
  const form = campo.closest('form');
  if (!form) return 'seletor fora de formulário';
  form.requestSubmit(form.querySelector('button[type=submit]'));
  return 'enviado';
})()`;

/** Escreve no chamado com a visibilidade pedida. */
function escreverNaFila(visibilidade, corpo) {
  return `(() => {
    const radio = document.querySelector(
      'main input[name="${CAMPOS_FILA.visibilidade}"][value="${visibilidade}"]',
    );
    if (!radio) return 'sem escolha de visibilidade';
    radio.click();
    const area = document.querySelector('main textarea[name="${CAMPOS_FILA.corpo}"]');
    if (!area) return 'sem caixa de texto';
    area.value = ${JSON.stringify(corpo)};
    area.dispatchEvent(new Event('change', { bubbles: true }));
    const form = area.closest('form');
    if (!form) return 'caixa fora de formulário';
    form.requestSubmit(form.querySelector('button[type=submit]'));
    return 'enviado';
  })()`;
}

const COMENTAR_INTERNAMENTE = escreverNaFila(
  'INTERNA',
  'ESCRITO-PELA-FILA: cliente já ligou duas vezes, combinar com o jurídico antes de responder.',
);

const RESPONDER_AO_CLIENTE = escreverNaFila(
  'PUBLICA',
  'Trocar o responsável financeiro é feito na Central, em Contatos. Mandamos o caminho por e-mail.',
);

const esperar = (ms) => new Promise((r) => setTimeout(r, ms));

/** Rotas que existem nesta fase. Link para fora delas é promessa quebrada. */
const ROTAS_PERMITIDAS = [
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
  ROTA,
];

const naRota = (href) => ROTAS_PERMITIDAS.includes(href) || href.startsWith(`${ROTA}/`);

/**
 * Confere a largura: nada mais largo que a janela, e a janela de layout tem de
 * ser a que foi pedida. O segundo teste existe porque a emulacao de celular
 * reescala a janela para caber o conteudo, e sem ele o transbordo passa.
 */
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

/** O comentário interno não pode estar em lugar nenhum da resposta HTTP. */
function conferirVazamento(nome, medida) {
  if (medida.corpoInteiro.includes('COMENTARIO-INTERNO-NAO-PODE-VAZAR')) {
    problemas.push(`${nome}: o comentário interno da equipe apareceu na tela do cliente`);
  }
  if (/jurídico/i.test(medida.corpoInteiro)) {
    problemas.push(`${nome}: trecho do comentário interno chegou ao cliente`);
  }
}

try {
  for (const conta of CONTAS) {
    const cookies = cookiesDe(conta);
    await aba.cookie(NOME_COOKIE.CLIENTE, cookies.sessao, '/central');
    await aba.cookie(cookies.csrf.nome, cookies.csrf.valor, '/');

    for (const [rotulo, largura, altura, celular] of LARGURAS) {
      // --- a lista ---------------------------------------------------------
      const nomeLista = `6-11-lista-${conta.rotulo}-${rotulo}`;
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

      conferirLargura(nomeLista, lista, largura, rolagem, janela);
      if (lista.h1 !== 'Chamados') {
        problemas.push(`${nomeLista}: a manchete é "${lista.h1}" e deveria ser "Chamados"`);
      }
      if (!lista.tituloDaAba.includes('Chamados')) {
        problemas.push(`${nomeLista}: o título da aba não é o da tela ("${lista.tituloDaAba}")`);
      }
      conferirVazamento(nomeLista, lista);

      if (conta.comChamado) {
        if (!/aguarda a sua resposta/i.test(lista.corpoTexto)) {
          problemas.push(`${nomeLista}: a lista não avisa que há chamado esperando a empresa`);
        }
        if (!/Aguardando você/i.test(lista.corpoTexto)) {
          problemas.push(`${nomeLista}: o estado do chamado não aparece na linha`);
        }
        if (!/CH-20/.test(lista.corpoTexto)) {
          problemas.push(`${nomeLista}: o protocolo não aparece na lista`);
        }
        if (!/Fechado/i.test(lista.corpoTexto)) {
          problemas.push(`${nomeLista}: o chamado encerrado não aparece na lista`);
        }
      } else {
        if (!/Nenhum chamado por aqui/i.test(lista.corpoTexto)) {
          problemas.push(`${nomeLista}: a lista vazia não é dita`);
        }
        if (/Aguardando você/i.test(lista.corpoTexto)) {
          problemas.push(`${nomeLista}: a empresa sem chamado mostra pendência`);
        }
      }

      if (conta.abre && !/Abrir chamado/i.test(lista.corpoTexto)) {
        problemas.push(`${nomeLista}: quem pode abrir chamado não vê o caminho`);
      }
      if (!conta.abre) {
        if (/Abrir chamado/i.test(lista.corpoTexto)) {
          problemas.push(`${nomeLista}: quem não pode abrir vê o botão de abrir`);
        }
        if (!/administrador, o financeiro ou o técnico/i.test(lista.corpoTexto)) {
          problemas.push(`${nomeLista}: a tela não diz de quem é o ato de abrir chamado`);
        }
      }

      for (const fora of lista.links.filter(
        (l) => l.protocolo.startsWith('http') && !naRota(l.href),
      )) {
        problemas.push(`${nomeLista}: link para rota inexistente ${JSON.stringify(fora)}`);
      }

      // --- a abertura ------------------------------------------------------
      const nomeNovo = `6-11-abertura-${conta.rotulo}-${rotulo}`;
      await aba.ir(`${BASE}${ROTA_NOVO}`, 1800);
      rolagem = await aba.avaliar('document.documentElement.scrollWidth');
      janela = await aba.avaliar('window.innerWidth');
      const novo = JSON.parse(await aba.avaliar(MEDIR));
      const arquivoNovo = await aba.capturar(`${DESTINO}/${nomeNovo}.png`, true);
      console.log(
        `${nomeNovo} | radios=${novo.radios} | arquivos=${novo.arquivos} | ` +
          `largura=${rolagem}/${janela} | ${arquivoNovo}`,
      );

      conferirLargura(nomeNovo, novo, largura, rolagem, janela);
      if (conta.abre) {
        if (novo.radios !== 4) {
          problemas.push(`${nomeNovo}: a urgência tem ${novo.radios} opções e deveria ter 4`);
        }
        if (novo.arquivos !== 1) {
          problemas.push(`${nomeNovo}: o campo de anexo não está na tela`);
        }
        if (!/A empresa não consegue operar leilão agora/i.test(novo.corpoTexto)) {
          problemas.push(`${nomeNovo}: a escala de urgência não explica os níveis`);
        }
      } else {
        if (novo.arquivos > 0 || novo.radios > 0) {
          problemas.push(`${nomeNovo}: formulário de abertura para quem não pode abrir`);
        }
        if (!/não abre chamado pela empresa/i.test(novo.corpoTexto)) {
          problemas.push(`${nomeNovo}: a recusa não é dita a quem não pode abrir`);
        }
      }

      if (!conta.comChamado) continue;

      // --- o detalhe -------------------------------------------------------
      const nomeFicha = `6-11-chamado-${conta.rotulo}-${rotulo}`;
      await aba.ir(`${BASE}${ROTA}/${chamados[conta.rotulo].pior}`, 1800);

      rolagem = await aba.avaliar('document.documentElement.scrollWidth');
      janela = await aba.avaliar('window.innerWidth');
      const ficha = JSON.parse(await aba.avaliar(MEDIR));
      const arquivoFicha = await aba.capturar(`${DESTINO}/${nomeFicha}.png`, true);
      console.log(
        `${nomeFicha} | secoes=${JSON.stringify(ficha.secoes)} | ` +
          `largura=${rolagem}/${janela} | ${arquivoFicha}`,
      );

      conferirLargura(nomeFicha, ficha, largura, rolagem, janela);
      conferirVazamento(nomeFicha, ficha);

      if (!ficha.secoes.includes('Histórico')) {
        problemas.push(`${nomeFicha}: a seção "Histórico" não aparece`);
      }
      if (!ficha.corpoTexto.includes(RESPOSTA_PUBLICA.slice(0, 40))) {
        problemas.push(`${nomeFicha}: a resposta pública da equipe não chega à tela`);
      }
      if (!ficha.corpoTexto.includes(DESCRICAO_LONGA.slice(0, 50))) {
        problemas.push(`${nomeFicha}: a descrição do chamado não chega à tela`);
      }
      if (!/print-da-tela-do-erro/i.test(ficha.corpoTexto)) {
        problemas.push(`${nomeFicha}: o anexo enviado não aparece`);
      }
      if (!/Você sugeriu crítica/i.test(ficha.corpoTexto)) {
        problemas.push(`${nomeFicha}: a prioridade sugerida pelo cliente não é mostrada`);
      }
      if (conta.abre && !ficha.secoes.includes('Responder')) {
        problemas.push(`${nomeFicha}: quem pode responder não tem a caixa de resposta`);
      }
      if (!conta.abre && ficha.secoes.includes('Responder')) {
        problemas.push(`${nomeFicha}: caixa de resposta para quem não pode responder`);
      }

      // Nenhum dado da outra empresa nesta tela.
      for (const outra of CONTAS.filter((c) => c.org !== conta.org)) {
        if (ficha.corpoInteiro.includes(outra.cnpj)) {
          problemas.push(`${nomeFicha}: dado da empresa ${outra.rotulo} aparece nesta tela`);
        }
      }

      for (const fora of ficha.links.filter(
        (l) => l.protocolo.startsWith('http') && !naRota(l.href) && l.href !== ROTA_ANEXO,
      )) {
        problemas.push(`${nomeFicha}: link para rota inexistente ${JSON.stringify(fora)}`);
      }
    }
  }

  // -------------------------------------------------------------------------
  // Isolamento pela URL: chamado de outra empresa não abre
  // -------------------------------------------------------------------------
  const admin = CONTAS[0];
  const cookiesAdmin = cookiesDe(admin);
  await aba.cookie(NOME_COOKIE.CLIENTE, cookiesAdmin.sessao, '/central');
  await aba.cookie(cookiesAdmin.csrf.nome, cookiesAdmin.csrf.valor, '/');
  await aba.tamanho(1440, 900, false);

  await aba.ir(`${BASE}${ROTA}/${chamados.consulta.pior}`, 1800);
  const alheio = await aba.avaliar(
    "document.body.textContent.replace(/\\s+/g, ' ').slice(0, 1200)",
  );
  await aba.capturar(`${DESTINO}/6-11-chamado-de-outra-empresa-1440.png`, true);
  console.log(`6-11-chamado-de-outra-empresa | ${alheio.slice(0, 80)}`);

  if (alheio.includes(ASSUNTO_LONGO.slice(0, 40))) {
    problemas.push('isolamento: o chamado de outra empresa abriu pela URL');
  }
  if (alheio.includes('COMENTARIO-INTERNO-NAO-PODE-VAZAR')) {
    problemas.push('isolamento: comentário interno de outra empresa vazou pela URL');
  }

  // -------------------------------------------------------------------------
  // O anexo é entregue, e só por link assinado
  // -------------------------------------------------------------------------
  const anexo = db.one(
    'SELECT id FROM ticket_anexos WHERE organization_id = ? AND ticket_id = ?',
    [admin.org, chamados.admin.pior],
  );
  if (!anexo) {
    problemas.push('anexo: a massa não gravou anexo nenhum');
  } else {
    await aba.ir(`${BASE}${ROTA_ANEXO}?chamado=${chamados.admin.pior}&anexo=${anexo.id}`, 2200);
    const caminhoAnexo = await aba.avaliar('location.pathname');
    const buscaAnexo = await aba.avaliar('location.search');
    console.log(`6-11-anexo | caminho=${caminhoAnexo} | assinado=${buscaAnexo.includes('t=')}`);

    if (caminhoAnexo !== ROTA_ANEXO) {
      problemas.push(`anexo: a rota levou a ${caminhoAnexo}`);
    }
    if (!buscaAnexo.includes('t=')) {
      problemas.push('anexo: o arquivo não saiu por link assinado');
    }

    // Bilhete adulterado: nada sai, e a pessoa volta para a lista com o aviso.
    await aba.ir(`${BASE}${ROTA_ANEXO}?t=v1.org.doc.ver.VISUALIZACAO.9999999999.falsa`, 2200);
    const depoisDaRecusa = JSON.parse(await aba.avaliar(MEDIR));
    const caminhoRecusa = await aba.avaliar('location.pathname');
    await aba.capturar(`${DESTINO}/6-11-anexo-recusado-1440.png`, true);
    console.log(`6-11-anexo-recusado | caminho=${caminhoRecusa}`);

    if (caminhoRecusa !== ROTA) {
      problemas.push(`anexo adulterado: a recusa levou a ${caminhoRecusa} em vez de ${ROTA}`);
    }
    if (!/link do anexo expirou|não abre anexo|não existe neste chamado/i.test(
      depoisDaRecusa.corpoTexto,
    )) {
      problemas.push('anexo adulterado: a tela não diz por que o arquivo não abriu');
    }
  }

  // -------------------------------------------------------------------------
  // Erro de validação na abertura
  // -------------------------------------------------------------------------
  await aba.ir(`${BASE}${ROTA_NOVO}`, 1800);
  const cliqueVazio = await aba.avaliar(ENVIAR_VAZIO);
  await esperar(2200);
  const comErro = JSON.parse(await aba.avaliar(MEDIR));
  await aba.capturar(`${DESTINO}/6-11-abertura-erro-1440.png`, true);
  console.log(`6-11-abertura-erro | envio=${cliqueVazio} | avisos=${comErro.avisos.length}`);

  if (cliqueVazio !== 'enviado') {
    problemas.push(`validação: não foi possível enviar o formulário (${cliqueVazio})`);
  }
  for (const esperada of [
    'Escreva um assunto com pelo menos 3 caracteres',
    'Conte o que aconteceu em pelo menos 10 caracteres',
    // "do chamado" de proposito: "Escolha a categoria" sozinho e o rotulo da
    // opcao vazia do select, e casaria mesmo sem recusa nenhuma.
    'Escolha a categoria do chamado',
    'Diga qual é a urgência',
  ]) {
    if (!comErro.corpoTexto.includes(esperada)) {
      problemas.push(`validação: o formulário vazio não disse "${esperada}"`);
    }
  }

  // -------------------------------------------------------------------------
  // Abertura de verdade, pela tela
  // -------------------------------------------------------------------------
  await aba.ir(`${BASE}${ROTA_NOVO}`, 1800);
  const cliqueAbrir = await aba.avaliar(ABRIR_DE_VERDADE);
  await esperar(2800);
  const depoisDeAbrir = JSON.parse(await aba.avaliar(MEDIR));
  await aba.capturar(`${DESTINO}/6-11-abertura-recibo-1440.png`, true);
  console.log(
    `6-11-abertura-recibo | envio=${cliqueAbrir} | avisos=${JSON.stringify(
      depoisDeAbrir.avisos,
    ).slice(0, 160)}`,
  );

  if (cliqueAbrir !== 'enviado') {
    problemas.push(`abertura: não foi possível enviar o formulário (${cliqueAbrir})`);
  }
  if (!/Chamado CH-20\d\d-\d{4} aberto/i.test(depoisDeAbrir.corpoTexto)) {
    problemas.push('abertura: a tela não confirma o chamado com o protocolo');
  }
  if (depoisDeAbrir.radios > 0) {
    problemas.push('abertura: o formulário continua na tela depois do chamado aberto');
  }

  const gravado = db.one(
    `SELECT codigo, categoria, prioridade_sugerida, prioridade, status
       FROM tickets
      WHERE organization_id = ? AND assunto = ?`,
    [admin.org, 'Fatura de dezembro com valor diferente do contrato'],
  );
  if (!gravado) {
    problemas.push('abertura: o chamado aberto pela tela não está no banco');
  } else {
    if (gravado.categoria !== 'FINANCEIRO') {
      problemas.push(`abertura: a categoria gravada é ${gravado.categoria}`);
    }
    if (gravado.prioridade_sugerida !== 'MEDIA') {
      problemas.push(`abertura: a urgência sugerida gravada é ${gravado.prioridade_sugerida}`);
    }
    if (gravado.prioridade !== null) {
      problemas.push('abertura: a prioridade efetiva nasceu preenchida sem a Flex classificar');
    }
    if (gravado.status !== 'ABERTO') {
      problemas.push(`abertura: o estado inicial gravado é ${gravado.status}`);
    }
  }

  // -------------------------------------------------------------------------
  // Resposta do cliente, pela tela
  // -------------------------------------------------------------------------
  await aba.ir(`${BASE}${ROTA}/${chamados.admin.pior}`, 1800);
  const cliqueResposta = await aba.avaliar(RESPONDER);
  await esperar(3000);
  const depoisDaResposta = JSON.parse(await aba.avaliar(MEDIR));
  await aba.capturar(`${DESTINO}/6-11-resposta-1440.png`, true);
  console.log(`6-11-resposta | envio=${cliqueResposta}`);

  if (cliqueResposta !== 'enviado') {
    problemas.push(`resposta: não foi possível enviar (${cliqueResposta})`);
  }
  if (!/o erro continua no leilão de hoje/i.test(depoisDaResposta.corpoTexto)) {
    problemas.push('resposta: a mensagem enviada não aparece no histórico');
  }
  if (!/Em atendimento/i.test(depoisDaResposta.corpoTexto)) {
    problemas.push('resposta: o chamado não voltou para atendimento depois da resposta');
  }
  conferirVazamento('6-11-resposta', depoisDaResposta);

  const mensagemGravada = db.one(
    `SELECT visibilidade, lado FROM ticket_mensagens
      WHERE organization_id = ? AND ticket_id = ? AND lado = 'CLIENTE'
      ORDER BY criado_em DESC`,
    [admin.org, chamados.admin.pior],
  );
  if (!mensagemGravada) {
    problemas.push('resposta: a mensagem do cliente não está no banco');
  } else if (mensagemGravada.visibilidade !== 'PUBLICA') {
    problemas.push(`resposta: a visibilidade gravada é ${mensagemGravada.visibilidade}`);
  }

  // -------------------------------------------------------------------------
  // A fila do Painel (tarefa 6.13, seção 6.8)
  // -------------------------------------------------------------------------
  const cookiesSuporte = cookiesDaFlex(FLEX);
  await aba.cookie(NOME_COOKIE.FLEX, cookiesSuporte.sessao, '/admin');
  await aba.cookie(cookiesSuporte.csrf.nome, cookiesSuporte.csrf.valor, '/');

  for (const [rotulo, largura, altura, celular] of LARGURAS) {
    // --- a fila ------------------------------------------------------------
    const nomeFila = `6-13-fila-${rotulo}`;
    await aba.tamanho(largura, altura, celular);
    await aba.ir(`${BASE}${ROTA_FILA}`, 2000);

    let rolagemFila = await aba.avaliar('document.documentElement.scrollWidth');
    let janelaFila = await aba.avaliar('window.innerWidth');
    const fila = JSON.parse(await aba.avaliar(MEDIR));
    const arquivoFila = await aba.capturar(`${DESTINO}/${nomeFila}.png`, true);
    console.log(
      `${nomeFila} | h1="${fila.h1}" | largura=${rolagemFila}/${janelaFila} | ${arquivoFila}`,
    );

    conferirLargura(nomeFila, fila, largura, rolagemFila, janelaFila);
    if (fila.h1 !== 'Suporte') {
      problemas.push(`${nomeFila}: a manchete é "${fila.h1}" e deveria ser "Suporte"`);
    }
    if (!/CH-20/.test(fila.corpoTexto)) {
      problemas.push(`${nomeFila}: nenhum protocolo aparece na fila`);
    }
    // A fila atravessa a carteira: as empresas com chamado têm de aparecer.
    for (const conta of CONTAS.filter((c) => c.comChamado)) {
      if (!fila.corpoTexto.includes(`Verificação 6.11 ${conta.rotulo}`)) {
        problemas.push(`${nomeFila}: a empresa ${conta.rotulo} não aparece na fila`);
      }
    }
    if (
      !/SLA não definido|Dentro do prazo|Próximo do limite|Prazo estourado/.test(fila.corpoTexto)
    ) {
      problemas.push(`${nomeFila}: a fila não diz o prazo de nenhuma linha`);
    }
    if (!/a classificar|sem responsável/i.test(fila.corpoTexto)) {
      problemas.push(`${nomeFila}: a fila não conta o que falta fazer`);
    }

    // --- o detalhe ---------------------------------------------------------
    const nomeFichaFila = `6-13-chamado-${rotulo}`;
    await aba.ir(`${BASE}${ROTA_FILA}/${chamados.admin.pior}`, 2000);
    rolagemFila = await aba.avaliar('document.documentElement.scrollWidth');
    janelaFila = await aba.avaliar('window.innerWidth');
    const fichaFila = JSON.parse(await aba.avaliar(MEDIR));
    const arquivoFichaFila = await aba.capturar(`${DESTINO}/${nomeFichaFila}.png`, true);
    console.log(
      `${nomeFichaFila} | secoes=${JSON.stringify(fichaFila.secoes)} | ` +
        `largura=${rolagemFila}/${janelaFila} | ${arquivoFichaFila}`,
    );

    conferirLargura(nomeFichaFila, fichaFila, largura, rolagemFila, janelaFila);

    // Aqui o comentário interno **tem** de aparecer: é a tela da equipe.
    if (!fichaFila.corpoInteiro.includes('COMENTARIO-INTERNO-NAO-PODE-VAZAR')) {
      problemas.push(`${nomeFichaFila}: o comentário interno não chega à tela da equipe`);
    }
    if (!/Interno/i.test(fichaFila.corpoTexto)) {
      problemas.push(`${nomeFichaFila}: a nota interna não é marcada como interna`);
    }
    for (const secao of ['Prazo de SLA', 'Responsável', 'Classificação', 'Escrever no chamado']) {
      if (!fichaFila.secoes.includes(secao)) {
        problemas.push(`${nomeFichaFila}: a seção "${secao}" não aparece`);
      }
    }
    if (!/sugeriu|Cliente pediu/i.test(fichaFila.corpoTexto)) {
      problemas.push(`${nomeFichaFila}: a prioridade sugerida pelo cliente não é mostrada`);
    }
    if (fichaFila.radios !== 2) {
      problemas.push(
        `${nomeFichaFila}: a escolha de quem lê tem ${fichaFila.radios} opções e deveria ter 2`,
      );
    }
    for (const fora of fichaFila.links.filter(
      (l) =>
        l.protocolo.startsWith('http') &&
        !l.href.startsWith('/admin/') &&
        l.href !== '/' &&
        l.href !== ROTA_ANEXO_FILA,
    )) {
      problemas.push(`${nomeFichaFila}: link para rota inexistente ${JSON.stringify(fora)}`);
    }
  }

  // --- recorte vazio -------------------------------------------------------
  await aba.tamanho(1440, 900, false);
  await aba.ir(`${BASE}${ROTA_FILA}?cliente=org_que_nao_existe&situacao=TODOS`, 2000);
  const filaVazia = JSON.parse(await aba.avaliar(MEDIR));
  await aba.capturar(`${DESTINO}/6-13-fila-vazia-1440.png`, true);
  console.log(`6-13-fila-vazia | avisos=${filaVazia.avisos.length}`);
  if (!/Nenhum chamado/i.test(filaVazia.corpoTexto)) {
    problemas.push('fila vazia: o recorte sem linha não é dito');
  }

  // --- classificação pela tela ---------------------------------------------
  const alvoDaFila = chamados.admin.duvida;
  await aba.ir(`${BASE}${ROTA_FILA}/${alvoDaFila}`, 2000);
  const cliqueClassificar = await aba.avaliar(CLASSIFICAR_NA_FILA);
  await esperar(3200);
  const depoisDeClassificar = JSON.parse(await aba.avaliar(MEDIR));
  await aba.capturar(`${DESTINO}/6-13-classificacao-1440.png`, true);
  console.log(`6-13-classificacao | envio=${cliqueClassificar}`);

  if (cliqueClassificar !== 'enviado') {
    problemas.push(`classificação: não foi possível enviar (${cliqueClassificar})`);
  }
  if (!/Chamado classificado/i.test(depoisDeClassificar.corpoTexto)) {
    problemas.push('classificação: a tela não confirma a gravação');
  }
  const classificado = db.one('SELECT prioridade, status FROM tickets WHERE id = ?', [alvoDaFila]);
  if (classificado?.prioridade !== 'ALTA') {
    problemas.push(`classificação: a prioridade gravada é ${classificado?.prioridade}`);
  }
  if (!/Dentro do prazo|Próximo do limite|Prazo estourado/.test(depoisDeClassificar.corpoTexto)) {
    problemas.push('classificação: o prazo não apareceu depois de classificar');
  }

  // --- comentário interno escrito pela tela --------------------------------
  const cliqueInterno = await aba.avaliar(COMENTAR_INTERNAMENTE);
  await esperar(3400);
  const depoisDoInterno = JSON.parse(await aba.avaliar(MEDIR));
  await aba.capturar(`${DESTINO}/6-13-comentario-interno-1440.png`, true);
  console.log(`6-13-comentario-interno | envio=${cliqueInterno}`);

  if (cliqueInterno !== 'enviado') {
    problemas.push(`comentário interno: não foi possível enviar (${cliqueInterno})`);
  }
  if (!/Comentário interno gravado|O cliente não o vê/i.test(depoisDoInterno.corpoTexto)) {
    problemas.push('comentário interno: a tela não confirma que o cliente não o vê');
  }
  const internoGravado = db.one(
    "SELECT visibilidade, lado FROM ticket_mensagens WHERE ticket_id = ? AND corpo LIKE '%ESCRITO-PELA-FILA%'",
    [alvoDaFila],
  );
  if (!internoGravado) {
    problemas.push('comentário interno: a mensagem não está no banco');
  } else {
    if (internoGravado.visibilidade !== 'INTERNA') {
      problemas.push(`comentário interno: a visibilidade gravada é ${internoGravado.visibilidade}`);
    }
    if (internoGravado.lado !== 'FLEX') {
      problemas.push(`comentário interno: o lado gravado é ${internoGravado.lado}`);
    }
  }
  const semPrimeiraResposta = db.one('SELECT primeira_resposta_em FROM tickets WHERE id = ?', [
    alvoDaFila,
  ]);
  if (semPrimeiraResposta?.primeira_resposta_em !== null) {
    problemas.push('comentário interno: marcou a primeira resposta do SLA');
  }

  // O cliente dono do chamado volta à Central: a nota não pode estar lá.
  const donoDoChamado = CONTAS[0];
  const cookiesDono = cookiesDe(donoDoChamado);
  await aba.cookie(NOME_COOKIE.CLIENTE, cookiesDono.sessao, '/central');
  await aba.cookie(cookiesDono.csrf.nome, cookiesDono.csrf.valor, '/');
  await aba.ir(`${BASE}${ROTA}/${alvoDaFila}`, 2000);
  const naCentralDepois = JSON.parse(await aba.avaliar(MEDIR));
  await aba.capturar(`${DESTINO}/6-13-central-sem-a-nota-1440.png`, true);
  console.log(`6-13-central-sem-a-nota | h1="${naCentralDepois.h1}"`);

  if (naCentralDepois.corpoInteiro.includes('ESCRITO-PELA-FILA')) {
    problemas.push('vazamento: o comentário interno escrito na fila apareceu na Central');
  }
  if (!/Alta/i.test(naCentralDepois.corpoTexto)) {
    problemas.push('classificação: a prioridade definida pela Flex não chega à Central');
  }

  // --- resposta ao cliente pela fila ---------------------------------------
  await aba.cookie(NOME_COOKIE.FLEX, cookiesSuporte.sessao, '/admin');
  await aba.cookie(cookiesSuporte.csrf.nome, cookiesSuporte.csrf.valor, '/');
  await aba.ir(`${BASE}${ROTA_FILA}/${alvoDaFila}`, 2000);
  const cliquePublico = await aba.avaliar(RESPONDER_AO_CLIENTE);
  await esperar(3400);
  const depoisDaPublicaNaFila = JSON.parse(await aba.avaliar(MEDIR));
  await aba.capturar(`${DESTINO}/6-13-resposta-ao-cliente-1440.png`, true);
  console.log(`6-13-resposta-ao-cliente | envio=${cliquePublico}`);

  if (cliquePublico !== 'enviado') {
    problemas.push(`resposta ao cliente: não foi possível enviar (${cliquePublico})`);
  }
  const comPrimeiraResposta = db.one(
    'SELECT primeira_resposta_em, status FROM tickets WHERE id = ?',
    [alvoDaFila],
  );
  if (!comPrimeiraResposta?.primeira_resposta_em) {
    problemas.push('resposta ao cliente: a primeira resposta do SLA não foi marcada');
  }
  if (comPrimeiraResposta?.status !== 'EM_ATENDIMENTO') {
    problemas.push(`resposta ao cliente: o estado ficou ${comPrimeiraResposta?.status}`);
  }
  if (!/No prazo|Dentro do prazo|Prazo estourado|Próximo do limite/.test(
    depoisDaPublicaNaFila.corpoTexto,
  )) {
    problemas.push('resposta ao cliente: o prazo não é mostrado depois da resposta');
  }

  // --- atribuição pela tela ------------------------------------------------
  const cliqueAtribuir = await aba.avaliar(ATRIBUIR_NA_FILA);
  await esperar(3200);
  const depoisDeAtribuir = JSON.parse(await aba.avaliar(MEDIR));
  await aba.capturar(`${DESTINO}/6-13-atribuicao-1440.png`, true);
  console.log(`6-13-atribuicao | envio=${cliqueAtribuir}`);

  if (cliqueAtribuir !== 'enviado') {
    problemas.push(`atribuição: não foi possível enviar (${cliqueAtribuir})`);
  }
  if (!/Responsável atualizado/i.test(depoisDeAtribuir.corpoTexto)) {
    problemas.push('atribuição: a tela não confirma a gravação');
  }
  const atribuido = db.one('SELECT responsavel_user_id FROM tickets WHERE id = ?', [alvoDaFila]);
  if (atribuido?.responsavel_user_id !== FLEX.usuario) {
    problemas.push(`atribuição: o responsável gravado é ${atribuido?.responsavel_user_id}`);
  }

  // --- anexo do chamado, entregue só por link assinado ---------------------
  const anexoDaFila = db.one(
    'SELECT id, ticket_id FROM ticket_anexos WHERE ticket_id = ? LIMIT 1',
    [chamados.admin.pior],
  );
  if (anexoDaFila) {
    await aba.ir(
      `${BASE}${ROTA_ANEXO_FILA}?chamado=${anexoDaFila.ticket_id}&anexo=${anexoDaFila.id}`,
      2400,
    );
    const buscaAnexoFila = await aba.avaliar('location.search');
    console.log(`6-13-anexo | assinado=${buscaAnexoFila.includes('t=')}`);
    if (!buscaAnexoFila.includes('t=')) {
      problemas.push('anexo da fila: o arquivo não saiu por link assinado');
    }
  }

  // --- quem não é do suporte não abre a fila -------------------------------
  const cookiesComercial = cookiesDaFlex(FLEX_SEM_SUPORTE);
  await aba.cookie(NOME_COOKIE.FLEX, cookiesComercial.sessao, '/admin');
  await aba.cookie(cookiesComercial.csrf.nome, cookiesComercial.csrf.valor, '/');
  await aba.ir(`${BASE}${ROTA_FILA}`, 2000);
  const recusada = JSON.parse(await aba.avaliar(MEDIR));
  await aba.capturar(`${DESTINO}/6-13-fila-sem-permissao-1440.png`, true);
  console.log(`6-13-fila-sem-permissao | avisos=${recusada.avisos.length}`);

  if (!/não acessa a fila de chamados/i.test(recusada.corpoTexto)) {
    problemas.push('sem permissão: a fila não diz o que falta a quem não é do suporte');
  }
  if (/CH-20/.test(recusada.corpoInteiro)) {
    problemas.push('sem permissão: protocolo de chamado chegou a quem não tem suporte.ler');
  }
  for (const conta of CONTAS) {
    if (recusada.corpoInteiro.includes(conta.cnpj)) {
      problemas.push('sem permissão: CNPJ de cliente chegou a quem não tem suporte.ler');
    }
  }
  if (recusada.links.some((l) => l.href === ROTA_FILA)) {
    problemas.push('sem permissão: o menu oferece a fila a quem não a abre');
  }

  const erros = [
    ...aba.falhas,
    ...aba.console.filter((l) => l.tipo === 'error').map((l) => l.texto),
  ].filter((t) => String(t).trim() !== '')
    // O 404 e deliberado: a verificacao de isolamento navega para o chamado de
    // outra empresa, e `notFound()` responde 404 -- que e exatamente o
    // comportamento esperado.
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
  '\nSem problemas: suporte da Central verificado nas três contas, e a fila do Painel ' +
    'verificada em 1440, 390 e 320.',
);
