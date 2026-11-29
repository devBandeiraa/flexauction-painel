/**
 * Verificação no navegador do pedido de mudança de infraestrutura
 * (tarefa 6.8, seções 5.6, 6.7 e 7).
 *
 *     CHROMIUM_BIN=<chromium> node tests/navegador/solicitacao-mudanca.mjs
 *
 * Um comando, duas áreas, três larguras, e **falha** quando o console tem erro,
 * quando a página rola na horizontal, quando a lista de pedidos não aparece,
 * quando o aceite não está onde a vez é do cliente, quando a fila do Painel não
 * diz o que falta para executar, **ou quando o Painel oferece "Iniciar
 * execução" num pedido que ainda não cumpriu as condições** — que é a regra da
 * seção 7 vista de fora.
 *
 * A massa tem os quatro estados que importam na tela:
 *
 *  1. `SOLICITADA` sem valor: pedido novo, nada a aceitar;
 *  2. `AGUARDANDO_PAGAMENTO` com valor: a vez é do cliente, e o aceite aparece;
 *  3. `AGENDADA` com risco de indisponibilidade, janela e backup: tudo cumprido;
 *  4. `RECUSADA` com motivo: a frase que o cliente lê.
 *
 * Também há uma interação de verdade: o cliente clica no aceite, e o script
 * confere que o carimbo foi para o banco. A massa é própria, criada e removida
 * por este script.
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
const db = abrirBanco('var/flex-dev.sqlite');
const ts = new Date().toISOString();

const ORG = 'org_verif68';
const USR_CLIENTE = 'usr_verif68_cli';
const USR_FLEX = 'usr_verif68_flex';
const INFRA = 'inf_verif68';
const AMBIENTE = 'env_verif68';
const JANELA = 'mnt_verif68';

/** `AAAA-MM-DDTHH:MM` de Brasília virado em instante UTC, como a borda faz. */
function utc(local) {
  return new Date(`${local}:00-03:00`).toISOString();
}

const PEDIDOS = [
  {
    id: 'chg_verif68_nova',
    status: 'SOLICITADA',
    tipo: 'UPGRADE',
    escopo: 'Acrescentar: mais vCPU — 4 vCPU.',
    preco: null,
    proporcional: null,
    risco: 0,
  },
  {
    id: 'chg_verif68_aceite',
    status: 'AGUARDANDO_PAGAMENTO',
    tipo: 'UPGRADE',
    escopo: 'Acrescentar: mais memória — 16 GB de RAM.',
    preco: 40_000,
    proporcional: 12_900,
    risco: 0,
    validado: ts,
    aprovado: ts,
  },
  {
    id: 'chg_verif68_agendada',
    status: 'AGENDADA',
    tipo: 'UPGRADE',
    escopo: 'Acrescentar: mais armazenamento — 200 GB.',
    preco: 9_900,
    proporcional: null,
    risco: 1,
    validado: ts,
    aprovado: ts,
    aceito: ts,
    janela: JANELA,
    backup: 'Snapshot do disco e dump do banco antes de aplicar; rollback pelo snapshot.',
    agendado: utc('2027-01-10T02:00'),
  },
  {
    // Em execução, com todas as condições cumpridas: é o único estado em que a
    // fila mostra a ordem enviada ao provedor cloud (tarefa 6.9).
    id: 'chg_verif68_executando',
    status: 'EXECUTANDO',
    tipo: 'UPGRADE',
    escopo: 'Acrescentar: mais tráfego — 2 TB por mês.',
    preco: 15_000,
    proporcional: null,
    risco: 0,
    validado: ts,
    aprovado: ts,
    aceito: ts,
    agendado: utc('2027-01-09T02:00'),
    executado: ts,
  },
  {
    id: 'chg_verif68_recusada',
    status: 'RECUSADA',
    tipo: 'DOWNGRADE',
    escopo: 'Reduzir: mais vCPU — 2 vCPU.',
    preco: null,
    proporcional: null,
    risco: 0,
    motivo: 'O ambiente já está no mínimo que o contrato prevê para produção.',
  },
];

function limpar() {
  // Por empresa **e** por entidade: execuções antigas deixaram trilha de ato
  // do cliente sem a organização gravada, e a contagem de aceites passava a
  // acusar a execução anterior em vez desta.
  db.run('DELETE FROM audit_log WHERE organization_id = ?', [ORG]);
  db.run("DELETE FROM audit_log WHERE entidade_id LIKE '%verif68%'", []);
  db.run('DELETE FROM provisionamentos WHERE organization_id = ?', [ORG]);
  db.run('DELETE FROM change_requests WHERE organization_id = ?', [ORG]);
  db.run('DELETE FROM manutencoes WHERE organization_id = ?', [ORG]);
  db.run('DELETE FROM resources WHERE organization_id = ?', [ORG]);
  db.run('DELETE FROM environments WHERE organization_id = ?', [ORG]);
  db.run('DELETE FROM infrastructures WHERE organization_id = ?', [ORG]);
  for (const u of [USR_CLIENTE, USR_FLEX]) {
    db.run('DELETE FROM sessions WHERE user_id = ?', [u]);
    db.run('DELETE FROM memberships WHERE user_id = ?', [u]);
    db.run('DELETE FROM users WHERE id = ?', [u]);
  }
  db.run('DELETE FROM organizations WHERE id = ?', [ORG]);
}

function criarMassa() {
  limpar();

  db.run(
    `INSERT INTO organizations (id, razao_social, nome_fantasia, cnpj, status, status_em,
                                criado_em, atualizado_em)
     VALUES (?, 'Verificação 6.8 Leilões Ltda', 'Verificação 6.8', '68222333000181',
             'PROSPECT', ?, ?, ?)`,
    [ORG, ts, ts, ts],
  );

  db.run(
    `INSERT INTO users (id, escopo, nome, email, senha_hash, email_confirmado_em,
                        criado_em, atualizado_em)
     VALUES (?, 'CLIENTE', 'Ana Admin', 'verif68@cliente.test', 'nao-usada', ?, ?, ?),
            (?, 'FLEX',    'Caio Técnico', 'verif68@flex.test', 'nao-usada', ?, ?, ?)`,
    [USR_CLIENTE, ts, ts, ts, USR_FLEX, ts, ts, ts],
  );
  db.run(
    `INSERT INTO memberships (id, user_id, organization_id, role_id, principal,
                              criado_em, atualizado_em)
     VALUES (?, ?, ?, 'rol_cli_admin', 1, ?, ?),
            (?, ?, NULL, 'rol_tecnico', 1, ?, ?)`,
    [`mem_${USR_CLIENTE}`, USR_CLIENTE, ORG, ts, ts, `mem_${USR_FLEX}`, USR_FLEX, ts, ts],
  );

  db.run(
    `INSERT INTO infrastructures
       (id, organization_id, provedor, responsabilidade_financeira, vigencia_inicio,
        responsavel_nome, criado_em, atualizado_em)
     VALUES (?, ?, 'AWS', 'FATURADO_FLEX', '2026-03-01', 'Equipe técnica Flex', ?, ?)`,
    [INFRA, ORG, ts, ts],
  );
  db.run(
    `INSERT INTO environments
       (id, organization_id, infrastructure_id, nome, tipo, status, regiao,
        criado_em, atualizado_em)
     VALUES (?, ?, ?, 'Produção', 'PRODUCAO', 'ATIVO', 'sa-east-1', ?, ?)`,
    [AMBIENTE, ORG, INFRA, ts, ts],
  );
  db.run(
    `INSERT INTO resources
       (id, organization_id, environment_id, tipo, rotulo, unidade,
        quantidade_contratada, quantidade_provisionada, criado_em, atualizado_em)
     VALUES (?, ?, ?, 'VCPU', 'vCPU', 'vCPU', 8, 8, ?, ?)`,
    [`rsc_${AMBIENTE}`, ORG, AMBIENTE, ts, ts],
  );

  db.run(
    `INSERT INTO manutencoes
       (id, organization_id, environment_id, titulo, descricao, status,
        indisponibilidade_prevista, inicio_previsto, fim_previsto,
        responsavel_nome, criado_em, atualizado_em)
     VALUES (?, ?, ?, 'Execução de mudança de infraestrutura — Produção', 'Ampliar o disco',
             'PLANEJADA', 1, ?, ?, 'Caio Técnico', ?, ?)`,
    [JANELA, ORG, AMBIENTE, utc('2027-01-10T02:00'), utc('2027-01-10T04:00'), ts, ts],
  );

  for (const p of PEDIDOS) {
    db.run(
      `INSERT INTO change_requests
         (id, organization_id, environment_id, tipo, escopo, status, cobranca_da_flex,
          preco_centavos, proporcional_centavos, solicitado_por, solicitado_por_nome,
          solicitado_em, validado_tecnicamente_em, aprovado_em, aceito_em,
          risco_indisponibilidade, janela_manutencao_id, politica_backup, agendado_para,
          executado_em, motivo_recusa, criado_em, atualizado_em)
       VALUES (?, ?, ?, ?, ?, ?, 1, ?, ?, ?, 'Ana Admin', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        p.id,
        ORG,
        AMBIENTE,
        p.tipo,
        p.escopo,
        p.status,
        p.preco,
        p.proporcional,
        USR_CLIENTE,
        ts,
        p.validado ?? null,
        p.aprovado ?? null,
        p.aceito ?? null,
        p.risco,
        p.janela ?? null,
        p.backup ?? null,
        p.agendado ?? null,
        p.executado ?? null,
        p.motivo ?? null,
        ts,
        ts,
      ],
    );
  }

  // A ordem que a execução enviou à porta de provedor cloud: sem provedor
  // contratado ela nasce simulada, e é isso que a fila tem de dizer.
  db.run(
    `INSERT INTO provisionamentos
       (id, organization_id, change_request_id, environment_id, operacao, adaptador,
        realiza_operacao_real, status, detalhe, solicitado_por, solicitado_por_nome, criado_em)
     VALUES (?, ?, ?, ?, 'REDIMENSIONAR', 'dev', 0, 'SIMULADO', ?, ?, 'Caio Técnico', ?)`,
    [
      'prv_verif68',
      ORG,
      'chg_verif68_executando',
      AMBIENTE,
      'REDIMENSIONAR registrada sem provedor contratado. Nenhuma alteração foi aplicada na ' +
        'infraestrutura: o adaptador de desenvolvimento apenas registra a ordem.',
      USR_FLEX,
      ts,
    ],
  );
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
 * Sessão e o par de cookies de CSRF.
 *
 * O token de CSRF é cookie **e** campo do formulário, amarrado à sessão: sem o
 * cookie posto aqui, a borda recusa a mutação com `cookie_ausente` e o script
 * mediria uma tela que não grava (foi o que aconteceu na primeira execução).
 */
function cookiesDe(userId, escopo, org, area) {
  const { sessao, token } = criarSessao(
    db,
    { userId, escopo, organizationId: org },
    new Date(),
  );
  return {
    sessao: token,
    csrf: {
      nome: nomeCookieCsrf(area, sessao.id),
      valor: gerarTokenCsrf(vinculoDe(area, sessao.id)),
    },
  };
}

const nav = await abrirNavegador(9391);
const aba = await novaAba(nav);
const problemas = [];

const LARGURAS = [
  ['1440', 1440, 1000, false],
  ['390', 390, 844, true],
  ['320', 320, 700, true],
];

const MEDIR_CENTRAL = `(() => {
  const visivel = (el) => {
    const r = el.getBoundingClientRect();
    const s = getComputedStyle(el);
    return r.width > 0 && r.height > 0 && s.visibility !== 'hidden' && s.display !== 'none';
  };
  const texto = (el) => (el ? el.textContent.replace(/\\s+/g, ' ').trim() : '');
  const secao = document.querySelector('#pedidos-de-mudanca');
  if (!secao) return JSON.stringify({ existe: false });
  return JSON.stringify({
    existe: true,
    titulo: texto(secao.querySelector('h2')),
    pedidos: [...secao.querySelectorAll('li')].filter(visivel).map((li) => texto(li.querySelector('h3'))),
    etiquetas: [...secao.querySelectorAll('li span.rounded-full')].filter(visivel).map(texto),
    botoesAceite: [...secao.querySelectorAll('button')].filter(visivel).map(texto),
    texto: texto(secao),
  });
})()`;

const MEDIR_FILA = `(() => {
  const visivel = (el) => {
    const r = el.getBoundingClientRect();
    const s = getComputedStyle(el);
    return r.width > 0 && r.height > 0 && s.visibility !== 'hidden' && s.display !== 'none';
  };
  const texto = (el) => (el ? el.textContent.replace(/\\s+/g, ' ').trim() : '');
  const itens = [...document.querySelectorAll('main li')].filter(visivel);
  return JSON.stringify({
    quantos: itens.length,
    linhas: itens.map((li) => ({
      titulo: texto(li.querySelector('h3')),
      botoes: [...li.querySelectorAll('button')].filter(visivel).map(texto),
      texto: texto(li),
    })),
    titulo: texto(document.querySelector('main h1')),
    texto: texto(document.querySelector('main')),
  });
})()`;

const CLICAR = (rotulo) => `
  (() => {
    const botao = [...document.querySelectorAll('button')]
      .find((b) => b.textContent.replace(/\\s+/g, ' ').trim() === ${JSON.stringify(rotulo)});
    if (!botao) return 'nao-encontrado';
    botao.click();
    return 'clicado';
  })()
`;

try {
  // -------------------------------------------------------------------------
  // A Central do cliente
  // -------------------------------------------------------------------------
  const doCliente = cookiesDe(USR_CLIENTE, 'CLIENTE', ORG, 'CENTRAL');
  await aba.cookie(NOME_COOKIE.CLIENTE, doCliente.sessao, '/central');
  await aba.cookie(doCliente.csrf.nome, doCliente.csrf.valor, '/');

  for (const [rotuloLargura, largura, altura, celular] of LARGURAS) {
    await aba.tamanho(largura, altura, celular);
    const nome = `6-8-central-${rotuloLargura}`;
    await aba.ir(`${BASE}/central/infraestrutura`, 1800);

    const rolagem = await aba.avaliar('document.documentElement.scrollWidth');
    const janela = await aba.avaliar('window.innerWidth');
    const m = JSON.parse(await aba.avaliar(MEDIR_CENTRAL));
    const arquivo = await aba.capturar(`${DESTINO}/${nome}.png`, true);
    console.log(
      `${nome} | secao=${m.existe} | pedidos=${m.pedidos?.length ?? 0} | ` +
        `largura=${rolagem}/${janela} | ${arquivo}`,
    );

    if (rolagem > janela + 1) {
      problemas.push(`${nome}: a página rola na horizontal (${rolagem} > ${janela})`);
    }
    if (!m.existe) {
      problemas.push(`${nome}: a seção de pedidos de mudança não existe na página`);
      continue;
    }
    if (m.titulo !== 'Pedidos de mudança') {
      problemas.push(`${nome}: o título da seção é "${m.titulo}"`);
    }
    if (m.pedidos.length !== PEDIDOS.length) {
      problemas.push(
        `${nome}: a lista mostra ${m.pedidos.length} pedidos, e a massa tem ${PEDIDOS.length}`,
      );
    }
    for (const estado of ['Solicitada', 'Aguardando pagamento', 'Agendada', 'Recusada']) {
      if (!m.etiquetas.includes(estado)) {
        problemas.push(`${nome}: falta a etiqueta de estado "${estado}"`);
      }
    }
    // O pedido recusado mostra o motivo, e não a barra de etapas.
    if (!m.texto.includes('no mínimo que o contrato prevê')) {
      problemas.push(`${nome}: o motivo da recusa não aparece para o cliente`);
    }
    // Os valores do pedido que espera aceite.
    for (const esperado of ['R$ 400,00', 'R$ 129,00', 'Aceitar o valor']) {
      if (!m.texto.includes(esperado)) {
        problemas.push(`${nome}: a seção não mostra "${esperado}"`);
      }
    }
    if (!/Etapa \d de 7/.test(m.texto)) {
      problemas.push(`${nome}: a etapa do pedido não é dita em texto, só em barra`);
    }
    // O pedido já aceito não pede aceite outra vez.
    const quantosAceites = m.botoesAceite.filter((t) => /^Aceitar o valor/.test(t)).length;
    if (quantosAceites !== 1) {
      problemas.push(
        `${nome}: há ${quantosAceites} botões de aceite, e só um pedido espera aceite`,
      );
    }
    if (!/parada programada|derruba o ambiente/i.test(m.texto)) {
      problemas.push(`${nome}: o pedido com risco não avisa da parada programada`);
    }
  }

  // O aceite, clicado como a pessoa faz.
  await aba.tamanho(1440, 1000, false);
  await aba.ir(`${BASE}/central/infraestrutura`, 1800);
  const clique = await aba.avaliar(CLICAR('Aceitar o valor e autorizar a execução'));
  if (clique !== 'clicado') {
    problemas.push(`aceite: o botão não foi encontrado na Central (${clique})`);
  } else {
    await aba.ir(`${BASE}/central/infraestrutura`, 2400);
    const gravado = db.one('SELECT aceito_em, aceito_por FROM change_requests WHERE id = ?', [
      'chg_verif68_aceite',
    ]);
    if (!gravado?.aceito_em) {
      problemas.push('aceite: o clique não gravou o carimbo de aceite no banco');
    }
    if (gravado?.aceito_por !== USR_CLIENTE) {
      problemas.push(`aceite: o autor gravado foi "${gravado?.aceito_por}"`);
    }
    const trilha = db.one(
      `SELECT COUNT(*) AS n FROM audit_log
        WHERE entidade_id = ? AND acao = 'infraestrutura.mudanca.aceita'`,
      ['chg_verif68_aceite'],
    );
    if (Number(trilha?.n ?? 0) !== 1) {
      problemas.push(`aceite: a trilha tem ${trilha?.n} registros de aceite, e deveria ter 1`);
    }
    const captura = await aba.capturar(`${DESTINO}/6-8-central-aceito-1440.png`, true);
    console.log(`6-8-central-aceito-1440 | ${captura}`);
  }

  // -------------------------------------------------------------------------
  // A fila do Painel
  // -------------------------------------------------------------------------
  const daFlex = cookiesDe(USR_FLEX, 'FLEX', null, 'PAINEL');
  await aba.cookie(NOME_COOKIE.FLEX, daFlex.sessao, '/admin');
  await aba.cookie(daFlex.csrf.nome, daFlex.csrf.valor, '/');

  for (const [rotuloLargura, largura, altura, celular] of LARGURAS) {
    await aba.tamanho(largura, altura, celular);
    const nome = `6-8-fila-${rotuloLargura}`;
    await aba.ir(`${BASE}/admin/infraestrutura/solicitacoes`, 1800);

    const rolagem = await aba.avaliar('document.documentElement.scrollWidth');
    const janela = await aba.avaliar('window.innerWidth');
    const m = JSON.parse(await aba.avaliar(MEDIR_FILA));
    const arquivo = await aba.capturar(`${DESTINO}/${nome}.png`, true);
    console.log(
      `${nome} | itens=${m.quantos} | largura=${rolagem}/${janela} | ${arquivo}`,
    );

    if (rolagem > janela + 1) {
      problemas.push(`${nome}: a página rola na horizontal (${rolagem} > ${janela})`);
    }
    if (m.titulo !== 'Solicitações de mudança') {
      problemas.push(`${nome}: o título da página é "${m.titulo}"`);
    }
    // Os três em aberto: a recusada é histórico e não entra no recorte padrão.
    const emAberto = m.linhas.filter((l) => l.titulo.includes('Verificação 6.8'));
    if (emAberto.length !== 4) {
      problemas.push(`${nome}: a fila em aberto mostra ${emAberto.length} pedidos, e são 4`);
    }
    if (!m.texto.includes('Falta para executar')) {
      problemas.push(`${nome}: a fila não diz o que falta para executar`);
    }

    // A regra da seção 7, vista de fora: pedido que não cumpriu as condições
    // não pode ter o botão de executar à mão.
    for (const linha of emAberto) {
      const podeExecutar = linha.botoes.some((b) => b === 'Iniciar execução');
      const cumpriu = linha.texto.includes('Todas as condições de execução estão cumpridas');
      if (podeExecutar && !cumpriu) {
        problemas.push(
          `${nome}: "Iniciar execução" oferecido num pedido com condição pendente — ${linha.titulo}`,
        );
      }
      const jaExecutando = linha.botoes.includes('Concluir');
      if (cumpriu && !podeExecutar && !jaExecutando) {
        problemas.push(`${nome}: pedido com tudo cumprido não oferece "Iniciar execução"`);
      }
    }
    // A ordem ao provedor (tarefa 6.9): sem provedor contratado, a fila diz que
    // o ambiente não foi alterado pelo sistema — e não deixa isso implícito.
    if (!m.texto.includes('Nenhum provedor cloud está integrado')) {
      problemas.push(`${nome}: a fila não diz que nenhum provedor cloud está integrado`);
    }
    const emExecucao = emAberto.find((l) => l.texto.includes('mais tráfego'));
    if (!emExecucao) {
      problemas.push(`${nome}: o pedido em execução não aparece na fila`);
    } else {
      for (const esperado of [
        'Ordem ao provedor',
        'Registrada, não aplicada',
        'Nenhuma alteração foi aplicada',
      ]) {
        if (!emExecucao.texto.includes(esperado)) {
          problemas.push(`${nome}: a linha em execução não mostra "${esperado}"`);
        }
      }
    }
    // Pedido que não está em execução não inventa ordem nenhuma.
    const semOrdem = emAberto.filter((l) => l.texto.includes('Ordem ao provedor'));
    if (semOrdem.length !== 1) {
      problemas.push(
        `${nome}: ${semOrdem.length} linhas mostram a ordem ao provedor, e só uma está em execução`,
      );
    }

    // O pedido novo tem de oferecer análise e validação, e nada de execução.
    const nova = emAberto.find((l) => l.texto.includes('mais vCPU'));
    if (!nova) {
      problemas.push(`${nome}: o pedido recém-criado não aparece na fila`);
    } else {
      for (const esperado of ['Pôr em análise', 'Registrar validação técnica', 'Recusar']) {
        if (!nova.botoes.includes(esperado)) {
          problemas.push(`${nome}: o pedido novo não oferece "${esperado}"`);
        }
      }
      if (!/validação técnica/i.test(nova.texto) || !/aprovação comercial/i.test(nova.texto)) {
        problemas.push(`${nome}: o pedido novo não lista os requisitos que faltam`);
      }
    }
  }

  // O formulário de agendamento cobra janela e backup na mudança com risco.
  await aba.tamanho(1440, 1200, false);
  await aba.ir(`${BASE}/admin/infraestrutura/solicitacoes?status=APROVADA`, 1600);
  db.run(`UPDATE change_requests SET status = 'APROVADA' WHERE id = ?`, [
    'chg_verif68_agendada',
  ]);
  await aba.ir(`${BASE}/admin/infraestrutura/solicitacoes?status=APROVADA`, 1800);
  const abriu = await aba.avaliar(CLICAR('Agendar execução'));
  if (abriu !== 'clicado') {
    problemas.push(`agendar: o botão não foi encontrado na fila (${abriu})`);
  } else {
    await new Promise((r) => setTimeout(r, 400));
    const campos = JSON.parse(
      await aba.avaliar(`(() => {
        const nomes = [...document.querySelectorAll('form input, form textarea')]
          .map((e) => e.name).filter(Boolean);
        const rotulos = [...document.querySelectorAll('form label')]
          .map((l) => l.textContent.replace(/\\s+/g, ' ').trim());
        return JSON.stringify({ nomes, rotulos });
      })()`),
    );
    for (const campo of ['agendado_para', 'janela_inicio', 'janela_fim', 'politica_backup']) {
      if (!campos.nomes.includes(campo)) {
        problemas.push(`agendar: o formulário não pede "${campo}" numa mudança com risco`);
      }
    }
    for (const nome of campos.nomes.filter((n) => n !== '_csrf' && !n.startsWith('organiza'))) {
      // Campo de formulário sem rótulo amarrado é o defeito que a auditoria de
      // interface cobra em toda tela desta plataforma.
      if (nome === 'solicitacao' || nome === 'acao') continue;
      // Campo que começa com "$" é o identificador da ação de servidor, posto
      // pelo próprio Next: não é controle da tela e não tem rótulo a ter.
      if (nome.startsWith('$')) continue;
      const temRotulo = await aba.avaliar(
        `Boolean(document.querySelector('form [name=${JSON.stringify(nome)}]')?.labels?.length)`,
      );
      if (temRotulo !== true && temRotulo !== 'true') {
        problemas.push(`agendar: o campo "${nome}" não tem rótulo amarrado`);
      }
    }
    const captura = await aba.capturar(`${DESTINO}/6-8-fila-agendar-1440.png`, true);
    console.log(`6-8-fila-agendar-1440 | ${captura}`);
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
console.log('\nSem problemas: pedido, acompanhamento, aceite e fila de decisão verificados.');
