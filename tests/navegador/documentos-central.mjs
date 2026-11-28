/**
 * Verificação no navegador da pasta de documentos da Central (tarefa 4.7,
 * seção 5.2).
 *
 *     CHROMIUM_BIN=<chromium> node tests/navegador/documentos-central.mjs
 *
 * Um comando, três larguras, três contas, e **falha** quando o console tem
 * erro, quando a página rola na horizontal, quando o campo de arquivo aparece
 * para quem não pode enviar, quando o motivo da recusa não chega à tela, quando
 * o link do arquivo não pede a volta para esta tela, quando a lista vazia
 * mente, ou quando algum link leva a rota que esta fase não construiu.
 *
 * As três contas são os três desenhos possíveis da tela:
 *
 *  1. **administrador, no pior caso** — seis tipos do catálogo, um dossiê com
 *     três versões, um recusado com motivo longo, um aprovado, um título de
 *     dossiê com 120 caracteres sem espaço, um pedido da equipe com prazo
 *     vencido e um pedido encerrado. É aqui que a tela rompe, se romper;
 *  2. **perfil de consulta** — vê e não envia: nenhum campo de arquivo,
 *     nenhum botão de envio;
 *  3. **empresa nova** — nada enviado e nenhum pedido: o estado vazio precisa
 *     dizer que nada foi enviado, e não parecer uma tela completa.
 *
 * A massa é própria, criada e removida por este script. Os arquivos não existem
 * no armazenamento: a verificação é da tela, e abrir o arquivo é o que
 * `tests/documentos/acesso.test.ts` cobra.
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
const ROTA = '/central/documentos';
const db = abrirBanco('var/flex-dev.sqlite');
const ts = new Date().toISOString();

// ---------------------------------------------------------------------------
// Massa
// ---------------------------------------------------------------------------

/** Motivo de recusa longo: é o texto que a pessoa precisa ler inteiro. */
const MOTIVO_LONGO =
  'A página do comprovante está cortada na lateral direita e o número de inscrição não aparece ' +
  'por inteiro. Envie outra cópia, em PDF, com a página completa e sem recorte, emitida nos ' +
  'últimos noventa dias no site da Receita Federal.';

/** 120 caracteres sem espaço: o pior caso de quebra de linha num título. */
const TITULO_LONGO = 'procuracao-'.repeat(10) + 'assinada';

const CONTAS = [
  {
    rotulo: 'admin',
    org: 'org_verif47_a',
    usuario: 'usr_verif47_a',
    nome: 'Ana Admin',
    cnpj: '47222333000181',
    papel: 'rol_cli_admin',
    envia: true,
    comArquivo: true,
  },
  {
    rotulo: 'consulta',
    org: 'org_verif47_b',
    usuario: 'usr_verif47_b',
    nome: 'Caio Consulta',
    cnpj: '47222333000182',
    papel: 'rol_cli_consulta',
    envia: false,
    comArquivo: true,
  },
  {
    rotulo: 'vazio',
    org: 'org_verif47_c',
    usuario: 'usr_verif47_c',
    nome: 'Vera Vazia',
    cnpj: '47222333000183',
    papel: 'rol_cli_admin',
    envia: true,
    comArquivo: false,
  },
];

function limpar() {
  for (const c of CONTAS) {
    // A trilha não é apagada: `audit_log` é append-only (lib/auditoria.ts), e a
    // chave estrangeira da organização é ON DELETE SET NULL — as linhas desta
    // massa ficam sem empresa e fora do recorte de qualquer consulta.
    db.run('DELETE FROM documento_acessos WHERE organization_id = ?', [c.org]);
    db.run('DELETE FROM documento_versoes WHERE organization_id = ?', [c.org]);
    db.run('DELETE FROM documentos WHERE organization_id = ?', [c.org]);
    db.run('DELETE FROM lead_pendencias WHERE organization_id = ?', [c.org]);
    db.run('DELETE FROM leads WHERE organization_id = ?', [c.org]);
    db.run('DELETE FROM sessions WHERE user_id = ?', [c.usuario]);
    db.run('DELETE FROM memberships WHERE user_id = ?', [c.usuario]);
    db.run('DELETE FROM users WHERE id = ?', [c.usuario]);
    db.run('DELETE FROM organizations WHERE id = ?', [c.org]);
  }
}

let seq = 0;

/**
 * Sufixo desta corrida nos ids de trilha.
 *
 * `limpar()` não apaga `audit_log` — ela é append-only —, então id fixo bateria
 * na chave única na segunda vez que o script rodasse.
 */
const CORRIDA = Date.now().toString(36);

function tipoId(chave) {
  return db.one('SELECT id FROM tipos_documento WHERE chave = ?', [chave]).id;
}

function dossie(org, lead, chave, titulo = null) {
  seq += 1;
  const id = `doc_verif47_${seq}`;
  db.run(
    `INSERT INTO documentos (id, organization_id, lead_id, tipo_documento_id, titulo,
                             criado_em, atualizado_em)
     VALUES (?, ?, ?, ?, ?, ?, ?)`,
    [id, org, lead, tipoId(chave), titulo, ts, ts],
  );
  return id;
}

function versao(org, documentoId, numero, { atual = 1, decisao = null, motivo = null, remetente } = {}) {
  seq += 1;
  const id = `dvs_verif47_${seq}`;
  db.run(
    `INSERT INTO documento_versoes
       (id, organization_id, documento_id, numero, atual, nome_original, tipo_mime,
        tamanho_bytes, sha256, storage_chave, storage_adaptador, antivirus_status,
        antivirus_verificado_em, enviado_em, enviado_por_user_id, enviado_por_email,
        enviado_por_area, decisao, decidido_em, motivo)
     VALUES (?, ?, ?, ?, ?, ?, 'application/pdf', 204800, ?, ?, 'local', 'LIMPO',
             ?, ?, ?, ?, 'CENTRAL', ?, ?, ?)`,
    [
      id,
      org,
      documentoId,
      numero,
      atual,
      `comprovante-de-inscricao-e-situacao-cadastral-v${numero}.pdf`,
      String(seq).padStart(64, 'b'),
      `${org}/${documentoId}/${id}`,
      ts,
      ts,
      remetente.usuario,
      remetente.email,
      decisao,
      decisao ? ts : null,
      motivo,
    ],
  );
  // Trilha do envio: é o que o histórico da tela lê.
  db.run(
    `INSERT INTO audit_log
       (id, ocorrido_em, origem_area, acao, ator_tipo, ator_nome, ator_email,
        organization_id, entidade, entidade_id, campo)
     VALUES (?, ?, 'CENTRAL', 'documento.enviado', 'USUARIO', ?, ?, ?, 'documento_versoes', ?, 'CARTAO_CNPJ')`,
    [`aud_verif47_env_${CORRIDA}_${seq}`, ts, remetente.nome, remetente.email, org, id],
  );
  if (decisao) {
    db.run(
      `INSERT INTO audit_log
         (id, ocorrido_em, origem_area, acao, ator_tipo, ator_nome, ator_email,
          organization_id, entidade, entidade_id, campo, valor_anterior, valor_novo)
       VALUES (?, ?, 'PAINEL', 'documento.analise.decidida', 'USUARIO', 'Caio (Flex)',
               'caio@flex.test', ?, 'documento_versoes', ?, 'decisao', NULL, ?)`,
      [`aud_verif47_dec_${CORRIDA}_${seq}`, ts, org, id, decisao],
    );
  }
  return id;
}

function pendencia(org, lead, { chave = 'CARTAO_CNPJ', status = 'ABERTA', prazo = null, descricao } = {}) {
  seq += 1;
  db.run(
    `INSERT INTO lead_pendencias
       (id, organization_id, lead_id, tipo, referencia, descricao, status, prazo_em,
        resolvida_em, criado_em, atualizado_em)
     VALUES (?, ?, ?, 'DOCUMENTO', ?, ?, ?, ?, ?, ?, ?)`,
    [
      `pen_verif47_${seq}`,
      org,
      lead,
      chave,
      descricao,
      status,
      prazo,
      status === 'RESOLVIDA' ? ts : null,
      ts,
      ts,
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
        `Verificação 4.7 ${c.rotulo} Leilões Ltda`,
        `Verificação 4.7 ${c.rotulo}`,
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
      [c.usuario, c.nome, `verif47${c.rotulo}@cliente.test`, ts, ts, ts],
    );
    db.run(
      `INSERT INTO memberships (id, user_id, organization_id, role_id, principal,
                                criado_em, atualizado_em)
       VALUES (?, ?, ?, ?, 1, ?, ?)`,
      [`mem_${c.usuario}`, c.usuario, c.org, c.papel, ts, ts],
    );

    if (!c.comArquivo) continue;

    const lead = `lead_verif47_${c.rotulo}`;
    db.run(
      `INSERT INTO leads (id, organization_id, status, status_em, razao_social, cnpj,
                          criado_em, atualizado_em, enviado_em, protocolo)
       VALUES (?, ?, 'AGUARDANDO_DOCUMENTOS', ?, ?, ?, ?, ?, ?, ?)`,
      [
        lead,
        c.org,
        ts,
        `Verificação 4.7 ${c.rotulo} Leilões Ltda`,
        c.cnpj,
        ts,
        ts,
        ts,
        `FX-2026-0047${c.rotulo === 'admin' ? '01' : '02'}`,
      ],
    );

    // Quem enviou é a pessoa da própria empresa: remetente de outra conta
    // faria o nome dela aparecer no histórico desta, e a verificação de
    // vazamento entre empresas acusaria a massa, não o código.
    const remetente = { usuario: c.usuario, nome: c.nome, email: `verif47${c.rotulo}@cliente.test` };

    // Cartão CNPJ: três versões, a atual recusada com motivo longo.
    const cnpj = dossie(c.org, lead, 'CARTAO_CNPJ');
    versao(c.org, cnpj, 1, { atual: 0, decisao: 'REENVIAR', motivo: MOTIVO_LONGO, remetente });
    versao(c.org, cnpj, 2, { atual: 0, decisao: 'RECUSADO', motivo: MOTIVO_LONGO, remetente });
    versao(c.org, cnpj, 3, { decisao: 'RECUSADO', motivo: MOTIVO_LONGO, remetente });

    // Contrato social: aprovado, para a tela mostrar os dois extremos juntos.
    const social = dossie(c.org, lead, 'CONTRATO_SOCIAL');
    versao(c.org, social, 1, { decisao: 'APROVADO', remetente });

    // Procuração: tipo de vários arquivos, com título longo sem espaço.
    const procuracao = dossie(c.org, lead, 'PROCURACAO', TITULO_LONGO);
    versao(c.org, procuracao, 1, { remetente });

    // Dois pedidos da equipe: um vencido esperando a empresa, um encerrado.
    pendencia(c.org, lead, {
      prazo: '2026-01-05T12:00:00.000Z',
      descricao:
        'Precisamos do comprovante de inscrição e situação cadastral em PDF, com a página ' +
        'completa e emitido nos últimos noventa dias.',
    });
    pendencia(c.org, lead, {
      chave: 'CONTRATO_SOCIAL',
      status: 'RESOLVIDA',
      descricao: 'Contrato social com a última alteração consolidada.',
    });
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

/** Sessão e cofre de CSRF da conta. Esta tela envia arquivo, então grava. */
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

const nav = await abrirNavegador(9381);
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
    arquivos: [...principal.querySelectorAll('input[type=file]')].filter(visivel).length,
    campos: [...principal.querySelectorAll('input:not([type=hidden]), select, textarea')]
      .filter(visivel)
      .map((el) => el.getAttribute('name')),
    botoes: [...principal.querySelectorAll('button')].filter(visivel).map(texto),
    avisos: [...principal.querySelectorAll('[role=status], [role=alert]')].filter(visivel).map(texto),
    links: [...principal.querySelectorAll('a')].map((a) => {
      const u = new URL(a.getAttribute('href'), location.origin);
      return { href: u.pathname, busca: u.search, protocolo: u.protocol, rotulo: texto(a) };
    }),
    corpoTexto: texto(principal),
  });
})()`;

/** Rotas que existem nesta fase. Link para fora delas é promessa quebrada. */
const ROTAS_PERMITIDAS = [
  '/central',
  '/central/cadastro',
  '/central/minha-empresa',
  '/central/contatos',
  '/central/arquivo',
  ROTA,
];

try {
  for (const conta of CONTAS) {
    const cookies = cookiesDe(conta);
    await aba.cookie(NOME_COOKIE.CLIENTE, cookies.sessao, '/central');
    await aba.cookie(cookies.csrf.nome, cookies.csrf.valor, '/');

    for (const [rotulo, largura, altura, celular] of LARGURAS) {
      const nome = `4-7-${conta.rotulo}-${rotulo}`;
      await aba.tamanho(largura, altura, celular);
      await aba.ir(`${BASE}${ROTA}`, 1800);

      const rolagem = await aba.avaliar('document.documentElement.scrollWidth');
      const janela = await aba.avaliar('window.innerWidth');
      const m = JSON.parse(await aba.avaliar(MEDIR));
      const arquivo = await aba.capturar(`${DESTINO}/${nome}.png`, true);
      console.log(
        `${nome} | h1="${m.h1}" | secoes=${m.secoes.length} | arquivos=${m.arquivos} | ` +
          `largura=${rolagem}/${janela} | ${arquivo}`,
      );

      if (rolagem > janela + 1) {
        problemas.push(`${nome}: a página rola na horizontal (${rolagem} > ${janela})`);
      }
      if (m.h1 !== 'Documentos') {
        problemas.push(`${nome}: a manchete é "${m.h1}" e deveria ser "Documentos"`);
      }
      if (!m.tituloDaAba.includes('Documentos')) {
        problemas.push(`${nome}: o título da aba não é o da tela ("${m.tituloDaAba}")`);
      }
      for (const secao of ['Documentos da empresa', 'Histórico de alterações']) {
        if (!m.secoes.includes(secao)) {
          problemas.push(`${nome}: a seção "${secao}" não aparece`);
        }
      }

      // Campo de arquivo: só para quem tem `documento.enviar`.
      if (conta.envia) {
        if (m.arquivos === 0) {
          problemas.push(`${nome}: quem pode enviar não tem campo de arquivo`);
        }
      } else {
        if (m.arquivos > 0) {
          problemas.push(`${nome}: campo de arquivo para quem não pode enviar`);
        }
        if (!/não pode enviar arquivo/i.test(m.corpoTexto)) {
          problemas.push(`${nome}: a tela não diz por que o envio não está aqui`);
        }
      }

      if (conta.comArquivo) {
        if (!m.secoes.includes('Pedidos da equipe Flex')) {
          problemas.push(`${nome}: o pedido da equipe não aparece como seção`);
        }
        if (!m.corpoTexto.includes(MOTIVO_LONGO.slice(0, 60))) {
          problemas.push(`${nome}: o motivo da recusa não chega à tela`);
        }
        if (!/O prazo deste pedido já passou/i.test(m.corpoTexto)) {
          problemas.push(`${nome}: o prazo vencido não é dito`);
        }
        if (!/aguardando você/i.test(m.corpoTexto)) {
          problemas.push(`${nome}: a tela não avisa que há documento esperando a empresa`);
        }
        if (!/arquivo enviado/i.test(m.corpoTexto)) {
          problemas.push(`${nome}: o histórico não registra os envios`);
        }
        if (!/recusou o arquivo/i.test(m.corpoTexto)) {
          problemas.push(`${nome}: o histórico não registra a decisão da Flex`);
        }
        // Link do arquivo: pela rota assinada, e pedindo a volta para esta tela.
        const doArquivo = m.links.filter((l) => l.href === '/central/arquivo');
        if (doArquivo.length === 0) {
          problemas.push(`${nome}: nenhum link abre o arquivo pela rota assinada`);
        }
        const semVolta = doArquivo.filter((l) => !l.busca.includes(`volta=${encodeURIComponent(ROTA)}`));
        if (semVolta.length > 0) {
          problemas.push(`${nome}: ${semVolta.length} link(s) de arquivo sem a volta para esta tela`);
        }
      } else {
        if (m.secoes.includes('Pedidos da equipe Flex')) {
          problemas.push(`${nome}: empresa sem pedido mostra a seção de pedidos`);
        }
        if (!/Nenhuma alteração por aqui ainda/i.test(m.corpoTexto)) {
          problemas.push(`${nome}: o histórico vazio não é dito`);
        }
        if (/arquivo enviado/i.test(m.corpoTexto)) {
          problemas.push(`${nome}: a empresa sem arquivo mostra envio no histórico`);
        }
        if (!/Faltam|Falta/i.test(m.corpoTexto)) {
          problemas.push(`${nome}: a tela não diz que falta documento obrigatório`);
        }
      }

      // Nenhum dado da outra empresa: o CNPJ e o nome das vizinhas.
      for (const outra of CONTAS.filter((c) => c.org !== conta.org)) {
        if (m.corpoTexto.includes(outra.cnpj) || m.corpoTexto.includes(outra.nome)) {
          problemas.push(`${nome}: dado da empresa ${outra.rotulo} aparece nesta tela`);
        }
      }

      const forasDeRota = m.links.filter(
        (l) => l.protocolo.startsWith('http') && !ROTAS_PERMITIDAS.includes(l.href),
      );
      if (forasDeRota.length > 0) {
        problemas.push(`${nome}: link para rota inexistente ${JSON.stringify(forasDeRota)}`);
      }
    }
  }

  // -------------------------------------------------------------------------
  // Aviso da rota do arquivo: a recusa volta para esta tela, com o texto.
  // -------------------------------------------------------------------------
  await aba.tamanho(1440, 900, false);
  await aba.ir(`${BASE}/central/arquivo?documento=nao_existe&acao=abrir&volta=${encodeURIComponent(ROTA)}`, 2000);
  const depoisDaRecusa = JSON.parse(await aba.avaliar(MEDIR));
  const caminho = await aba.avaliar('location.pathname');
  await aba.capturar(`${DESTINO}/4-7-aviso-arquivo-1440.png`, true);
  console.log(`4-7-aviso-arquivo | caminho=${caminho} | avisos=${JSON.stringify(depoisDaRecusa.avisos).slice(0, 160)}`);

  if (caminho !== ROTA) {
    problemas.push(`volta do arquivo: a recusa levou a ${caminho} em vez de ${ROTA}`);
  }
  if (!depoisDaRecusa.avisos.some((a) => /não/i.test(a))) {
    problemas.push('volta do arquivo: a tela não diz por que o arquivo não abriu');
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
console.log('\nSem problemas: pasta de documentos verificada nas três contas.');
