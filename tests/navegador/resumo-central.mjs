/**
 * Verificação no navegador do resumo da conta na Central (tarefa 4.2).
 *
 *     CHROMIUM_BIN=<chromium> node tests/navegador/resumo-central.mjs
 *
 * Um comando, três larguras, três contas, e **falha** quando o console tem
 * erro, quando a página rola na horizontal, quando a manchete não concorda com
 * o estado da conta, quando um bloco que o perfil não pode ler aparece na tela
 * ou quando algum link leva a rota que esta fase não construiu.
 *
 * As três contas são os três estados que mudam o desenho da página:
 *
 *  1. **recém-cadastrada e vazia** — nenhum cadastro, nenhuma ação, só a
 *     situação e a lista do que ainda não existe. É o estado vazio honesto;
 *  2. **suspensa, no pior caso de texto** — motivo no teto de 500 caracteres,
 *     pedido de complementação aberto e protocolo longo. É aqui que a tela
 *     rompe, se romper;
 *  3. **perfil técnico** — sem `financeiro.ler` e sem `contrato.ler`: a linha
 *     de assinatura e cobrança não pode aparecer nem como "ainda não
 *     disponível", porque a frase já afirmaria que há cobrança a ver.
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
const db = abrirBanco('var/flex-dev.sqlite');
const ts = new Date().toISOString();

// ---------------------------------------------------------------------------
// Massa
// ---------------------------------------------------------------------------

/** 500 caracteres: o teto de `LIMITE_MOTIVO_STATUS`. */
const MOTIVO_LONGO =
  'Fatura de outubro em aberto há mais de trinta dias, sem retorno aos contatos registrados no ' +
  'cadastro da empresa; a suspensão segue a cláusula 9.2 do contrato e permanece até a ' +
  'regularização integral do débito, incluindo encargos, multa contratual e eventuais custos ' +
  'de cobrança, conforme comunicado enviado ao contato financeiro e ao representante legal, com ' +
  'cópia para o endereço eletrônico geral informado no cadastro, em três tentativas sucessivas.';

const CONTAS = [
  {
    rotulo: 'vazia',
    org: 'org_verif42_a',
    usuario: 'usr_verif42_a',
    razaoSocial: 'Verificação 4.2 Leilões Ltda',
    fantasia: 'Verificação 4.2',
    nome: 'Ana Admin',
    cnpj: '42222333000181',
    papel: 'rol_cli_admin',
    status: 'PROSPECT',
    motivo: null,
    // Primeiro acesso de verdade: a conta nasce com um cadastro em rascunho,
    // na mesma transação (`lib/cadastro/conta-representante.ts`). Empresa sem
    // lead nenhum é estado que produção não produz, e quem o cobre é
    // `tests/central/resumo.test.ts`.
    lead: { id: 'lead_verif42_a', protocolo: null, pendencia: null, status: 'RASCUNHO' },
    manchete: 'Cadastro em avaliação',
    blocos: [
      'Assinatura e próxima cobrança',
      'Implantação e infraestrutura',
      'Chamados e comunicados',
    ],
    esperaAcao: false,
  },
  {
    rotulo: 'suspensa',
    org: 'org_verif42_b',
    usuario: 'usr_verif42_b',
    razaoSocial: 'Companhia Nacional de Leilões Judiciais e Patrimoniais do Vale do Rio Grande S.A.',
    fantasia: null,
    nome: 'Maria Aparecida de Souza Albuquerque Bittencourt do Nascimento Filha',
    cnpj: '42222333000182',
    papel: 'rol_cli_admin',
    status: 'SUSPENSO',
    motivo: MOTIVO_LONGO,
    lead: {
      id: 'lead_verif42_b',
      protocolo: 'FX-2026-000000042',
      pendencia: 'pen_verif42_b',
      status: 'EM_ANALISE',
    },
    manchete: 'Suspenso',
    blocos: [
      'Assinatura e próxima cobrança',
      'Implantação e infraestrutura',
      'Chamados e comunicados',
    ],
    esperaAcao: true,
  },
  {
    rotulo: 'tecnico',
    org: 'org_verif42_c',
    usuario: 'usr_verif42_c',
    razaoSocial: 'Técnica 4.2 Leilões Ltda',
    fantasia: 'Técnica 4.2',
    nome: 'Téo Técnico',
    cnpj: '42222333000183',
    papel: 'rol_cli_tecnico',
    status: 'PROSPECT',
    motivo: null,
    lead: {
      id: 'lead_verif42_c',
      protocolo: 'FX-2026-000000043',
      pendencia: null,
      status: 'EM_ANALISE',
    },
    manchete: 'Cadastro em avaliação',
    blocos: ['Implantação e infraestrutura', 'Chamados e comunicados'],
    esperaAcao: false,
  },
];

function limpar() {
  for (const c of CONTAS) {
    if (c.lead) {
      db.run('DELETE FROM lead_pendencias WHERE lead_id = ?', [c.lead.id]);
      db.run('DELETE FROM leads WHERE id = ?', [c.lead.id]);
    }
    db.run('DELETE FROM organization_status_transicoes WHERE organization_id = ?', [c.org]);
    db.run('DELETE FROM sessions WHERE user_id = ?', [c.usuario]);
    db.run('DELETE FROM memberships WHERE user_id = ?', [c.usuario]);
    db.run('DELETE FROM users WHERE id = ?', [c.usuario]);
    db.run('DELETE FROM organizations WHERE id = ?', [c.org]);
  }
}

/**
 * Leva a organização a SUSPENSO como o banco exige: cada transição gravada
 * antes do `UPDATE`, com o mesmo `status_em` — é o gatilho da migração 011, e
 * ele é o motivo de este trecho não ser um `UPDATE` só.
 */
function suspender(conta) {
  const passos = [
    ['PROSPECT', 'EM_IMPLANTACAO', null],
    ['EM_IMPLANTACAO', 'ATIVO', null],
    ['ATIVO', 'SUSPENSO', conta.motivo],
  ];
  let i = 0;
  for (const [de, para, motivo] of passos) {
    i += 1;
    const quando = new Date(Date.parse(ts) + i * 60_000).toISOString();
    db.run(
      `INSERT INTO organization_status_transicoes
         (id, organization_id, de, para, motivo, origem_area, ocorrido_em, criado_em)
       VALUES (?, ?, ?, ?, ?, 'PAINEL', ?, ?)`,
      [`trs_verif42_${conta.rotulo}_${i}`, conta.org, de, para, motivo, quando, quando],
    );
    db.run('UPDATE organizations SET status = ?, status_em = ?, atualizado_em = ? WHERE id = ?', [
      para,
      quando,
      quando,
      conta.org,
    ]);
  }
}

function criarMassa() {
  limpar();
  for (const c of CONTAS) {
    db.run(
      `INSERT INTO organizations (id, razao_social, nome_fantasia, cnpj, status, status_em,
                                  cliente_desde, criado_em, atualizado_em)
       VALUES (?, ?, ?, ?, 'PROSPECT', ?, ?, ?, ?)`,
      [c.org, c.razaoSocial, c.fantasia, c.cnpj, ts, c.status === 'PROSPECT' ? null : ts, ts, ts],
    );
    db.run(
      `INSERT INTO users (id, escopo, nome, email, senha_hash, email_confirmado_em,
                          criado_em, atualizado_em)
       VALUES (?, 'CLIENTE', ?, ?, 'nao-usada', ?, ?, ?)`,
      [c.usuario, c.nome, `verif42${c.rotulo}@cliente.test`, ts, ts, ts],
    );
    db.run(
      `INSERT INTO memberships (id, user_id, organization_id, role_id, principal,
                                criado_em, atualizado_em)
       VALUES (?, ?, ?, ?, 1, ?, ?)`,
      [`mem_${c.usuario}`, c.usuario, c.org, c.papel, ts, ts],
    );

    if (c.lead) {
      db.run(
        `INSERT INTO leads (id, organization_id, status, status_em, razao_social, cnpj,
                            criado_em, atualizado_em, enviado_em, protocolo)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        // Rascunho não tem envio nem protocolo: é o que o CHECK da migração
        // 006 exige, e é o estado de quem acabou de criar a conta.
        [
          c.lead.id,
          c.org,
          c.lead.status,
          ts,
          c.razaoSocial,
          c.cnpj,
          ts,
          ts,
          c.lead.protocolo ? ts : null,
          c.lead.protocolo,
        ],
      );
      if (c.lead.pendencia) {
        db.run(
          `INSERT INTO lead_pendencias (id, organization_id, lead_id, tipo, referencia, descricao,
                                        status, criado_em, atualizado_em)
           VALUES (?, ?, ?, 'DOCUMENTO', 'contrato_social',
                   'Envie o contrato social consolidado e registrado na junta comercial.',
                   'ABERTA', ?, ?)`,
          [c.lead.pendencia, c.org, c.lead.id, ts, ts],
        );
      }
    }

    if (c.status === 'SUSPENSO') suspender(c);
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

function cookieDe(conta) {
  const { token } = criarSessao(
    db,
    { userId: conta.usuario, escopo: 'CLIENTE', organizationId: conta.org },
    new Date(),
  );
  return token;
}

const nav = await abrirNavegador(9374);
const aba = await novaAba(nav);

const problemas = [];

const LARGURAS = [
  ['1440', 1440, 900, false],
  ['390', 390, 844, true],
  ['320', 320, 700, true],
];

/** O que a tela afirma: manchete, blocos, ações e para onde os links levam. */
const MEDIR = `(() => {
  const visivel = (el) => {
    const r = el.getBoundingClientRect();
    const s = getComputedStyle(el);
    return r.width > 0 && r.height > 0 && s.visibility !== 'hidden' && s.display !== 'none';
  };
  const principal = document.querySelector('main#conteudo');
  const texto = (el) => (el ? el.textContent.replace(/\\s+/g, ' ').trim() : '');
  const secoes = [...principal.querySelectorAll('h2')].map(texto);
  const blocos = [...principal.querySelectorAll('dl dt')].filter(visivel).map(texto);
  const textoDosBlocos = [...principal.querySelectorAll('dl')].filter(visivel).map(texto).join(' ');
  const avisos = [...principal.querySelectorAll('[role=status], [role=alert]')]
    .filter(visivel)
    .map(texto);
  const links = [...principal.querySelectorAll('a')].map((a) => ({
    href: new URL(a.getAttribute('href'), location.origin).pathname,
    rotulo: texto(a),
  }));
  const h1 = principal.querySelector('h1');
  return JSON.stringify({
    h1: texto(h1),
    tituloDaAba: document.title,
    secoes,
    blocos,
    textoDosBlocos,
    avisos,
    links,
    corpoTexto: texto(principal),
  });
})()`;

/** Rotas que existem nesta fase. Link para fora delas é promessa quebrada. */
const ROTAS_PERMITIDAS = ['/central', '/central/cadastro'];

try {
  for (const conta of CONTAS) {
    await aba.cookie(NOME_COOKIE.CLIENTE, cookieDe(conta), '/central');

    for (const [rotulo, largura, altura, celular] of LARGURAS) {
      const nome = `4-2-${conta.rotulo}-${rotulo}`;
      await aba.tamanho(largura, altura, celular);
      await aba.ir(`${BASE}/central`, 1600);

      const rolagem = await aba.avaliar('document.documentElement.scrollWidth');
      const janela = await aba.avaliar('window.innerWidth');
      const m = JSON.parse(await aba.avaliar(MEDIR));
      const arquivo = await aba.capturar(`${DESTINO}/${nome}.png`, true);
      console.log(
        `${nome} | h1="${m.h1}" | blocos=${m.blocos.length} | avisos=${m.avisos.length} | ` +
          `largura=${rolagem}/${janela} | ${arquivo}`,
      );

      if (rolagem > janela + 1) {
        problemas.push(`${nome}: a página rola na horizontal (${rolagem} > ${janela})`);
      }
      // A manchete é o estado da conta, com o prefixo que só o leitor de tela
      // ouve ("Situação da conta: …"). Cobrar o texto inteiro verifica as duas
      // coisas de uma vez: o estado certo e o prefixo que o explica a quem não
      // vê a página.
      const esperada = `Situação da conta: ${conta.manchete}`;
      if (m.h1 !== esperada) {
        problemas.push(`${nome}: a manchete é "${m.h1}" e deveria ser "${esperada}"`);
      }
      if (!m.tituloDaAba.includes('Central do Cliente')) {
        problemas.push(`${nome}: o título da aba não é o da Central ("${m.tituloDaAba}")`);
      }
      if (JSON.stringify(m.blocos) !== JSON.stringify(conta.blocos)) {
        problemas.push(
          `${nome}: blocos ${JSON.stringify(m.blocos)} diferem do que o perfil pode ler ` +
            JSON.stringify(conta.blocos),
        );
      }
      // A regra inegociável da seção 2 mudou de lugar na tarefa 4.13, não de
      // valor: o estado do acesso ao produto passou a ser dito na tela própria
      // (`/central/acesso`, verificada por `acesso-produto.mjs`), que consulta
      // as três condições. O que o resumo não pode fazer é afirmar liberação
      // sem ter consultado nada — nenhuma destas contas tem acesso liberado.
      if (/acesso (foi |está )?liberado|ambiente liberado/i.test(m.corpoTexto)) {
        problemas.push(`${nome}: o resumo afirma acesso liberado sem ter consultado o estado`);
      }
      // Nada de cobrança para quem não tem `financeiro.ler` — medido nos
      // blocos, que é o que a permissão governa. O motivo de uma suspensão
      // pode citar fatura e é da empresa: ela tem direito de saber por que
      // perdeu o serviço, e esse texto não passa por `financeiro.ler`.
      if (!conta.blocos.includes('Assinatura e próxima cobrança')) {
        if (/cobran|fatura|assinatura/i.test(m.textoDosBlocos)) {
          problemas.push(`${nome}: perfil sem financeiro.ler vê bloco de cobrança`);
        }
      }
      if (conta.motivo) {
        if (!m.avisos.some((a) => a.includes(conta.motivo.slice(0, 60)))) {
          problemas.push(`${nome}: o motivo da suspensão não aparece para a empresa`);
        }
      } else if (m.avisos.some((a) => /suspens/i.test(a))) {
        problemas.push(`${nome}: aviso de suspensão em conta que não está suspensa`);
      }
      const temAcao = m.secoes.includes('Precisa da sua atenção');
      if (temAcao !== conta.esperaAcao) {
        problemas.push(
          `${nome}: seção de ação ${temAcao ? 'apareceu' : 'faltou'} contra o esperado`,
        );
      }
      const forasDeRota = m.links.filter((l) => !ROTAS_PERMITIDAS.includes(l.href));
      if (forasDeRota.length > 0) {
        problemas.push(`${nome}: link para rota inexistente ${JSON.stringify(forasDeRota)}`);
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
}

if (problemas.length > 0) {
  console.error('\nPROBLEMAS:');
  for (const p of problemas) console.error(` - ${p}`);
  process.exit(1);
}
console.log('\nSem problemas: resumo da Central verificado nas três contas.');
