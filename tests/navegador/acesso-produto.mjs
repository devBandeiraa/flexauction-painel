/**
 * Verificação no navegador do acesso ao sistema de leilões (tarefa 4.13,
 * seção 5.7).
 *
 *     CHROMIUM_BIN=<chromium> node tests/navegador/acesso-produto.mjs
 *
 * Um comando, três larguras, três contas, e **falha** quando o console tem
 * erro, quando a página rola na horizontal, quando a tela bloqueada mostra
 * qualquer pedaço de endereço, quando a tela liberada não mostra os endereços,
 * quando a explicação do que falta não aparece ou quando algum link leva a rota
 * que esta fase não construiu.
 *
 * As três contas são os três desenhos possíveis:
 *
 *  1. **bloqueada** — conta em PROSPECT, sem liberação, mas com os endereços já
 *     cadastrados no banco. É o caso que mais importa: o dado existe e não
 *     pode sair. A tela tem de listar as duas faltas;
 *  2. **liberada** — conta ativa, liberação concedida e os cinco endereços,
 *     incluindo um no pior caso de texto (URL de 150 caracteres sem espaço, que
 *     é o que rola a página em 320 px se ninguém mandar quebrar);
 *  3. **sem permissão** — perfil de consulta, com a empresa liberada e ativa. A
 *     tela diz que o perfil não abre o produto, e nenhum endereço aparece.
 *
 * A massa é própria, criada e removida por este script.
 */
import { carregarEnvLocal } from '../../lib/config/env-local.ts';
carregarEnvLocal();

const { abrirBanco } = await import('../../lib/db/driver.ts');
const { criarSessao } = await import('../../lib/auth/sessao.ts');
const { NOME_COOKIE } = await import('../../lib/auth/cookie.ts');
const { abrirNavegador, novaAba } = await import('./cdp.mjs');

const BASE = process.env.APP_URL ?? process.env.VERIF_BASE ?? 'http://localhost:3001';
const DESTINO = process.argv[2] ?? 'docs/relatorios/capturas/fase-4';
const ROTA = '/central/acesso';
const db = abrirBanco('var/flex-dev.sqlite');
const ts = new Date().toISOString();

// ---------------------------------------------------------------------------
// Massa
// ---------------------------------------------------------------------------

const BACKEND = 'https://admin.verif413.test/';
const SITE = 'https://leiloes.verif413.test/';
/** 150 caracteres sem espaço: o pior caso de quebra numa tela de 320 px. */
const HOMOLOGACAO =
  'https://homologacao.ambiente-de-testes-do-leiloeiro.verif413.test/painel/administracao/' +
  'processos/lotes/configuracao/avancada/parametros/x';
const TREINAMENTO = 'https://treinamento.verif413.test/trilhas/operacao';
const DOCUMENTACAO = 'https://docs.verif413.test/manual';

const CONTAS = [
  {
    rotulo: 'bloqueada',
    org: 'org_verif413_a',
    usuario: 'usr_verif413_a',
    nome: 'Ana Admin',
    cnpj: '41333444000181',
    papel: 'rol_cli_admin',
    ativa: false,
    liberado: false,
    comUrls: true,
    // PROSPECT sem liberação: duas faltas.
    faltas: 2,
    mostraEndereco: false,
  },
  {
    rotulo: 'liberada',
    org: 'org_verif413_b',
    usuario: 'usr_verif413_b',
    nome: 'Bruno Admin',
    cnpj: '41333444000182',
    papel: 'rol_cli_admin',
    ativa: true,
    liberado: true,
    comUrls: true,
    faltas: 0,
    mostraEndereco: true,
  },
  {
    rotulo: 'sem-permissao',
    org: 'org_verif413_c',
    usuario: 'usr_verif413_c',
    nome: 'Carla Consulta',
    cnpj: '41333444000183',
    papel: 'rol_cli_consulta',
    ativa: true,
    liberado: true,
    comUrls: true,
    faltas: 1,
    mostraEndereco: false,
  },
];

const OPERADOR = 'usr_verif413_flex';

function limpar() {
  db.run('DELETE FROM sessions WHERE user_id = ?', [OPERADOR]);
  db.run('DELETE FROM memberships WHERE user_id = ?', [OPERADOR]);
  db.run('DELETE FROM users WHERE id = ?', [OPERADOR]);
  for (const c of CONTAS) {
    // A trilha não é apagada: `audit_log` é append-only (lib/auditoria.ts), e a
    // chave estrangeira da organização é ON DELETE SET NULL.
    // Contrato, versão e proposta **não** saem um a um: o gatilho D-230 protege
    // instrumento apresentado, e apagar a versão congelada é recusado. Quem os
    // leva é a cascata de `organizations`, no fim desta lista — a cascata não
    // dispara gatilho porque `recursive_triggers` vem desligado no SQLite
    // (mesmo caminho de `contrato.mjs`).
    db.run('DELETE FROM product_access WHERE organization_id = ?', [c.org]);
    db.run('DELETE FROM organization_status_transicoes WHERE organization_id = ?', [c.org]);
    db.run('DELETE FROM sessions WHERE user_id = ?', [c.usuario]);
    db.run('DELETE FROM memberships WHERE user_id = ?', [c.usuario]);
    db.run('DELETE FROM users WHERE id = ?', [c.usuario]);
    db.run('DELETE FROM organizations WHERE id = ?', [c.org]);
  }
}

/**
 * Leva a empresa a ATIVO pelo caminho que o banco exige: o gatilho da migração
 * 011 recusa `UPDATE organizations SET status` sem a linha de histórico com o
 * mesmo de/para e instante posterior ao anterior.
 *
 * Os instantes são relativos a `ts`, e não datas fixas: a empresa nasce com
 * `status_em = ts`, e uma data de calendário anterior a hoje faria o gatilho
 * recusar o primeiro passo.
 */
function ativar(org) {
  const minuto = (n) => new Date(Date.parse(ts) + n * 60_000).toISOString();
  const passos = [
    ['PROSPECT', 'EM_IMPLANTACAO', minuto(1)],
    ['EM_IMPLANTACAO', 'ATIVO', minuto(2)],
  ];
  for (const [de, para, quando] of passos) {
    db.run(
      `INSERT INTO organization_status_transicoes
         (id, organization_id, de, para, ocorrido_em, criado_em)
       VALUES (?, ?, ?, ?, ?, ?)`,
      [`ost_${org}_${para}`, org, de, para, quando, quando],
    );
    db.run('UPDATE organizations SET status = ?, status_em = ? WHERE id = ?', [para, quando, org]);
  }
}

/**
 * Um contrato vigente para a empresa, pelo caminho mais curto que o banco
 * aceita: versão única que **dispensa** aceite (o "instrumento que já vale" de
 * `aceite_dispensado`), congelada e apresentada.
 *
 * Existe desde a correção do portão da fase 4: o acesso ao produto passou a
 * exigir contrato `ATIVO` dentro da vigência, além do estado da empresa. Sem
 * isto a conta "liberada" desta verificação não tinha acesso nenhum — e era
 * justamente esse o furo, porque antes ela recebia os endereços sem contrato.
 *
 * Por SQL, e não pelos serviços da fase 3: o ciclo completo (proposta, itens,
 * envio, decisão, conversão, apresentação) precisaria de um contexto da Flex
 * com meia dúzia de permissões, e o que esta verificação precisa provar é o que
 * a **tela** faz com um contrato vigente. A regra em si é testada em
 * `tests/produto/acesso-produto.test.ts`, com o ciclo real.
 */
function comContratoVigente(org) {
  const quando = new Date(Date.parse(ts) + 3 * 60_000).toISOString();
  const hoje = quando.slice(0, 10);
  const propostaId = `prp_${org}`;
  const propostaVersaoId = `prv_${org}`;
  const contratoId = `ctr_${org}`;
  const versaoId = `ctv_${org}`;

  db.run(
    `INSERT INTO propostas (id, organization_id, codigo, titulo, status, status_em, criado_em, atualizado_em)
     VALUES (?, ?, ?, 'Plataforma de leilões', 'RASCUNHO', ?, ?, ?)`,
    [propostaId, org, `PRP-${org}`, quando, quando, quando],
  );
  // Versão aberta primeiro, e o congelamento por UPDATE: é o que os gatilhos
  // 013 e 014 exigem, aqui e no contrato, logo abaixo.
  db.run(
    `INSERT INTO proposta_versoes
       (id, organization_id, proposta_id, numero, atual, prazo_meses, fidelidade_meses,
        pagamento_periodicidade, pagamento_dia_vencimento, reajuste_indice,
        reajuste_periodicidade_meses, escopo, valida_ate, criado_em, atualizado_em)
     VALUES (?, ?, ?, 1, 1, 24, 12, 'MENSAL', 10, 'IPCA', 12,
             'Plataforma de leilões judiciais.', '2027-12-31', ?, ?)`,
    [propostaVersaoId, org, propostaId, quando, quando],
  );
  db.run(
    `UPDATE proposta_versoes
        SET congelada_em = ?, enviada_em = ?, decisao = 'ACEITA', decidida_em = ?
      WHERE id = ?`,
    [quando, quando, quando, propostaVersaoId],
  );

  db.run(
    `INSERT INTO contratos (id, organization_id, proposta_id, codigo, titulo, status, status_em,
                            vigencia_inicio_em, criado_em, atualizado_em)
     VALUES (?, ?, ?, ?, 'Contrato de prestação de serviços', 'RASCUNHO', ?, NULL, ?, ?)`,
    [contratoId, org, propostaId, `CTR-${org}`, quando, quando, quando],
  );
  db.run(
    `INSERT INTO contrato_versoes
       (id, organization_id, contrato_id, numero, atual, tipo, proposta_versao_id,
        prazo_meses, fidelidade_meses, pagamento_periodicidade, pagamento_dia_vencimento,
        reajuste_indice, reajuste_periodicidade_meses, escopo, exige_aceite,
        criado_em, atualizado_em)
     VALUES (?, ?, ?, 1, 1, 'ORIGINAL', ?, 24, 12, 'MENSAL', 10, 'IPCA', 12,
             'Plataforma de leilões judiciais.', 0, ?, ?)`,
    [versaoId, org, contratoId, propostaVersaoId, quando, quando],
  );
  db.run(
    `UPDATE contrato_versoes
        SET congelada_em = ?, documento_storage_chave = ?, documento_storage_adaptador = 'LOCAL',
            documento_tipo_mime = 'application/pdf', documento_gerado_em = ?,
            documento_sha256 = ?, enviada_em = ?, enviada_por_nome = 'Equipe Flex'
      WHERE id = ?`,
    [quando, `contratos/${versaoId}.pdf`, quando, 'a'.repeat(64), quando, versaoId],
  );

  // Os dois passos de estado, cada um com a evidência que o gatilho cobra.
  const depois = (n) => new Date(Date.parse(quando) + n * 60_000).toISOString();
  db.run('UPDATE contratos SET status = ?, status_em = ? WHERE id = ?', [
    'ENVIADO',
    depois(1),
    contratoId,
  ]);
  db.run(
    'UPDATE contratos SET status = ?, status_em = ?, vigencia_inicio_em = ? WHERE id = ?',
    ['ATIVO', depois(2), hoje, contratoId],
  );
}

function criarMassa() {
  limpar();
  // Operador da Flex, para a metade desta verificação que é do Painel.
  db.run(
    `INSERT INTO users (id, escopo, nome, email, senha_hash, email_confirmado_em,
                        criado_em, atualizado_em)
     VALUES (?, 'FLEX', 'Verificação 4.13 Flex', 'verif413@flex.test', 'nao-usada', ?, ?, ?)`,
    [OPERADOR, ts, ts, ts],
  );
  db.run(
    `INSERT INTO memberships (id, user_id, organization_id, role_id, principal,
                              criado_em, atualizado_em)
     VALUES ('mem_verif413_flex', ?, NULL, 'rol_admin_master', 1, ?, ?)`,
    [OPERADOR, ts, ts],
  );

  for (const c of CONTAS) {
    db.run(
      `INSERT INTO organizations (id, razao_social, nome_fantasia, cnpj, status, status_em,
                                  criado_em, atualizado_em)
       VALUES (?, ?, ?, ?, 'PROSPECT', ?, ?, ?)`,
      [
        c.org,
        `Verificação 4.13 ${c.rotulo} Leilões Ltda`,
        `Verificação 4.13 ${c.rotulo}`,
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
      [c.usuario, c.nome, `verif413${c.rotulo}@cliente.test`, ts, ts, ts],
    );
    db.run(
      `INSERT INTO memberships (id, user_id, organization_id, role_id, principal,
                                criado_em, atualizado_em)
       VALUES (?, ?, ?, ?, 1, ?, ?)`,
      [`mem_${c.usuario}`, c.usuario, c.org, c.papel, ts, ts],
    );

    if (c.ativa) {
      ativar(c.org);
      // Conta ativa **com** contrato vigente: as duas metades do portão
      // contratual (correção do portão da fase 4).
      comContratoVigente(c.org);
    }

    if (c.comUrls) {
      db.run(
        `INSERT INTO product_access
           (id, organization_id, url_backend, url_site, url_homologacao, url_treinamento,
            url_documentacao, liberacao_status, liberado_em, criado_em, atualizado_em)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        [
          `pac_${c.rotulo}`,
          c.org,
          BACKEND,
          SITE,
          HOMOLOGACAO,
          TREINAMENTO,
          DOCUMENTACAO,
          c.liberado ? 'LIBERADO' : 'BLOQUEADO',
          c.liberado ? ts : null,
          ts,
          ts,
        ],
      );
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

/**
 * Só o cookie de sessão: esta tela não grava nada, então não precisa do cofre
 * de CSRF que as telas de formulário exigem.
 */
function cookieDe(conta) {
  const { token } = criarSessao(
    db,
    { userId: conta.usuario, escopo: 'CLIENTE', organizationId: conta.org },
    new Date(),
  );
  return token;
}

const nav = await abrirNavegador(9381);
const aba = await novaAba(nav);

const problemas = [];

const LARGURAS = [
  ['1440', 1440, 900, false],
  ['390', 390, 844, true],
  ['320', 320, 700, true],
];

/** O que a tela afirma: manchete, seções, links, termos e o texto inteiro. */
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
    termos: [...principal.querySelectorAll('dt')].filter(visivel).map(texto),
    externos: [...principal.querySelectorAll('a[target=_blank]')].map((a) => a.getAttribute('href')),
    // A varredura de vazamento não pode olhar só o texto e os links abertos em
    // aba nova: endereco escondido num title, num data-* ou num href sem
    // target vaza igual. Aqui vai o HTML inteiro do conteudo, atributos
    // incluídos — apontamento da revisão independente da 4.13.
    htmlDoConteudo: principal.innerHTML,
    links: [...principal.querySelectorAll('a')].map((a) => ({
      href: new URL(a.getAttribute('href'), location.origin).pathname,
      protocolo: new URL(a.getAttribute('href'), location.origin).protocol,
    })),
    navegacao: [...document.querySelectorAll('nav a')].map(texto),
    corpoTexto: texto(principal),
  });
})()`;

/** Rotas internas que existem nesta fase. Link para fora delas é promessa quebrada. */
const ROTAS_PERMITIDAS = [
  '/central',
  '/central/cadastro',
  '/central/minha-empresa',
  '/central/contatos',
  '/central/documentos',
  '/central/usuarios',
  '/central/contratos',
  ROTA,
];

/** Nenhum pedaço de endereço pode aparecer numa tela bloqueada. */
const AGULHAS = [BACKEND, SITE, HOMOLOGACAO, TREINAMENTO, DOCUMENTACAO, 'verif413.test', 'https://'];

try {
  for (const conta of CONTAS) {
    await aba.cookie(NOME_COOKIE.CLIENTE, cookieDe(conta), '/central');

    for (const [rotulo, largura, altura, celular] of LARGURAS) {
      const nome = `4-13-${conta.rotulo}-${rotulo}`;
      await aba.tamanho(largura, altura, celular);
      await aba.ir(`${BASE}${ROTA}`, 1600);

      const rolagem = await aba.avaliar('document.documentElement.scrollWidth');
      const janela = await aba.avaliar('window.innerWidth');
      const m = JSON.parse(await aba.avaliar(MEDIR));
      const arquivo = await aba.capturar(`${DESTINO}/${nome}.png`, true);
      console.log(
        `${nome} | h1="${m.h1}" | externos=${m.externos.length} | faltas=${m.termos.length} | ` +
          `largura=${rolagem}/${janela} | ${arquivo}`,
      );

      if (rolagem > janela + 1) {
        problemas.push(`${nome}: a página rola na horizontal (${rolagem} > ${janela})`);
      }
      if (m.h1 !== 'Acesso ao sistema de leilões') {
        problemas.push(`${nome}: a manchete é "${m.h1}"`);
      }
      if (!m.tituloDaAba.includes('Acesso')) {
        problemas.push(`${nome}: o título da aba não é o da tela ("${m.tituloDaAba}")`);
      }

      if (conta.mostraEndereco) {
        if (!/Liberado/.test(m.corpoTexto)) {
          problemas.push(`${nome}: a tela liberada não diz que está liberada`);
        }
        // Cinco endereços cadastrados, cinco links externos.
        if (m.externos.length !== 5) {
          problemas.push(`${nome}: há ${m.externos.length} endereços, e deveriam ser 5`);
        }
        if (!m.externos.includes(BACKEND)) {
          problemas.push(`${nome}: o painel administrativo não está entre os endereços`);
        }
        if (!/não guarda nem compartilha credencial/i.test(m.corpoTexto)) {
          problemas.push(`${nome}: a tela não diz que a Flex não guarda credencial`);
        }
      } else {
        // O caso que mais importa: o dado existe no banco e não pode sair.
        for (const agulha of AGULHAS) {
          if (m.htmlDoConteudo.includes(agulha) || m.externos.length > 0) {
            problemas.push(
              `${nome}: a tela bloqueada vazou endereço ("${agulha}" / ${m.externos.length} links externos)`,
            );
            break;
          }
        }
        if (m.termos.length !== conta.faltas) {
          problemas.push(
            `${nome}: a tela lista ${m.termos.length} faltas, e deveriam ser ${conta.faltas}`,
          );
        }
        if (!/nenhum endereço é mostrado/i.test(m.corpoTexto)) {
          problemas.push(`${nome}: a tela não diz que nenhum endereço aparece até lá`);
        }
        if (conta.rotulo === 'sem-permissao' && !/perfil não abre/i.test(m.corpoTexto)) {
          problemas.push(`${nome}: a falta de permissão não é dita`);
        }
      }

      // O item do menu segue a permissão individual, e só ela.
      const temItem = m.navegacao.includes('Acesso');
      if (conta.rotulo === 'sem-permissao' && temItem) {
        problemas.push(`${nome}: o menu oferece a tela a quem não tem a permissão`);
      }
      if (conta.rotulo !== 'sem-permissao' && !temItem) {
        problemas.push(`${nome}: o menu não oferece a tela a quem tem a permissão`);
      }

      const forasDeRota = m.links.filter(
        (l) => l.protocolo.startsWith('http') && !ROTAS_PERMITIDAS.includes(l.href),
      );
      // Os endereços do produto são externos de propósito: o que o teste cobra
      // é rota interna que a fase não construiu.
      const internosQuebrados = forasDeRota.filter((l) => !m.externos.some((e) => e.includes(l.href)));
      if (conta.mostraEndereco ? false : internosQuebrados.length > 0) {
        problemas.push(`${nome}: link para rota inexistente ${JSON.stringify(internosQuebrados)}`);
      }
    }
  }

  // -------------------------------------------------------------------------
  // O Painel: o cartão onde a Flex cadastra e libera.
  // -------------------------------------------------------------------------
  const agora = new Date();
  const sessaoFlex = criarSessao(
    db,
    { userId: OPERADOR, escopo: 'FLEX', organizationId: null, mfaExigido: true },
    agora,
  );
  db.run('UPDATE sessions SET mfa_verificado_em = ? WHERE id = ?', [
    agora.toISOString(),
    sessaoFlex.sessao.id,
  ]);
  await aba.cookie(NOME_COOKIE.FLEX, sessaoFlex.token, '/admin');

  const MEDIR_PAINEL = `(() => {
    const visivel = (el) => {
      const r = el.getBoundingClientRect();
      const s = getComputedStyle(el);
      return r.width > 0 && r.height > 0 && s.visibility !== 'hidden' && s.display !== 'none';
    };
    // Barra dupla no "s" da regex: este corpo vive dentro de um template
    // literal, e a barra simples viraria a letra "s" — a regex apagaria todos
    // os esses do texto, e nenhum título bateria.
    const texto = (el) => (el ? el.textContent.replace(/\\s+/g, ' ').trim() : '');
    const cartao = [...document.querySelectorAll('section')]
      .find((sec) => texto(sec.querySelector('h2')) === 'Acesso ao sistema de leilões');
    if (!cartao) return JSON.stringify({ achou: false });
    return JSON.stringify({
      achou: true,
      campos: [...cartao.querySelectorAll('input:not([type=hidden])')]
        .filter(visivel)
        .map((el) => el.getAttribute('name')),
      valores: [...cartao.querySelectorAll('input[type=url]')].map((el) => el.value),
      botoes: [...cartao.querySelectorAll('button')].filter(visivel).map(texto),
      corpoTexto: texto(cartao),
    });
  })()`;

  // As duas empresas que importam: a que está liberada e ativa, e a que está
  // bloqueada em PROSPECT (onde o cartão tem de avisar que o estado barra).
  for (const conta of [CONTAS[1], CONTAS[0]]) {
    for (const [rotulo, largura, altura, celular] of LARGURAS) {
      const nome = `4-13-painel-${conta.rotulo}-${rotulo}`;
      await aba.tamanho(largura, altura, celular);
      await aba.ir(`${BASE}/admin/clientes/${conta.org}`, 1800);

      const rolagem = await aba.avaliar('document.documentElement.scrollWidth');
      const janela = await aba.avaliar('window.innerWidth');
      const m = JSON.parse(await aba.avaliar(MEDIR_PAINEL));
      const arquivo = await aba.capturar(`${DESTINO}/${nome}.png`, true);
      console.log(
        `${nome} | achou=${m.achou} | campos=${m.campos?.length ?? 0} | ` +
          `largura=${rolagem}/${janela} | ${arquivo}`,
      );

      if (rolagem > janela + 1) {
        problemas.push(`${nome}: a página rola na horizontal (${rolagem} > ${janela})`);
      }
      if (!m.achou) {
        problemas.push(`${nome}: o cartão de acesso ao produto não está na ficha`);
        continue;
      }
      // Cinco endereços e os dois rádios de liberação.
      if ((m.campos ?? []).filter((c) => c?.startsWith('url')).length !== 5) {
        problemas.push(`${nome}: há ${m.campos.length} campos, e deveriam ser 5 endereços`);
      }
      if (!m.botoes.some((b) => /Gravar o acesso/i.test(b))) {
        problemas.push(`${nome}: o cartão não oferece a gravação`);
      }
      // Nenhum campo de credencial, em nenhuma largura.
      for (const proibido of ['senha', 'password', 'usuario', 'token', 'credencial']) {
        if ((m.campos ?? []).some((c) => String(c).toLowerCase().includes(proibido))) {
          problemas.push(`${nome}: o cartão tem campo "${proibido}", e a seção 5.7 proíbe`);
        }
      }
      if (!/Nenhuma credencial é guardada aqui/i.test(m.corpoTexto)) {
        problemas.push(`${nome}: o cartão não diz que não guarda credencial`);
      }
      if (conta.rotulo === 'bloqueada' && !/continuar barrando/i.test(m.corpoTexto)) {
        problemas.push(`${nome}: o cartão não avisa que o estado da conta ainda barra`);
      }
      if (conta.rotulo === 'liberada' && (m.valores ?? [])[0] !== BACKEND) {
        problemas.push(`${nome}: o endereço cadastrado não volta no formulário`);
      }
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

if (problemas.length > 0) {
  console.error('\nProblemas encontrados:');
  for (const p of problemas) console.error(` - ${p}`);
  process.exit(1);
}

console.log('\nTudo certo: nenhuma rolagem horizontal, nenhum vazamento de endereço, console limpo.');
