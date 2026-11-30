/**
 * Verificação no navegador da visão executiva do Painel — carteira, receita e
 * operação (tarefas 7.1 a 7.3, seção 6.1).
 *
 *     CHROMIUM_BIN=<chromium> node tests/navegador/dashboard-executivo.mjs
 *
 * Um comando, três larguras, quatro contas, mais o estado de carteira vazia.
 * **Falha** quando o console tem erro, quando a página rola na horizontal,
 * quando alguma tabela larga não tem rolagem própria, quando a soma das linhas
 * da composição não fecha com o total que a tela afirma, quando um número que a
 * tela mostra não bate com a massa, ou quando algum link leva a rota que não
 * existe.
 *
 * As quatro contas são os quatro desenhos possíveis:
 *
 *  1. **financeiro** — tem `relatorio.ler` e `financeiro.ler`: vê a carteira e
 *     o ticket médio;
 *  2. **comercial** — tem `relatorio.ler` e não `financeiro.ler`: vê a
 *     carteira e, no lugar do ticket, o motivo de não ver;
 *  3. **técnico** — não tem `relatorio.ler`: não vê o item na barra e a rota
 *     o recusa;
 *  4. **master** — tem tudo: é a única que vê os três blocos da operação com
 *     número, e as outras duas que leem a tela mostram o motivo no lugar do
 *     bloco cuja permissão de área lhes falta.
 *
 * A massa é própria, criada e removida por este script, e cobre o pior caso:
 * razão social de 140 caracteres, um encerramento no mês de referência, uma
 * empresa que nunca foi promovida e um estado sem ninguém.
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
const DESTINO = process.argv[2] ?? 'docs/relatorios/capturas/fase-7';
const ROTA = '/admin/dashboard';
const db = abrirBanco('var/flex-dev.sqlite');
const ts = new Date().toISOString();

// ---------------------------------------------------------------------------
// Massa
// ---------------------------------------------------------------------------

/** 140 caracteres: muito além de qualquer razão social, e é o ponto de ruptura. */
const RAZAO_LONGA =
  'Companhia Nacional de Leilões Judiciais e Extrajudiciais do Litoral Norte Paranaense ' +
  'e Regiões Metropolitanas Associadas Ltda';

const hoje = new Date();
const anoMes = `${hoje.getUTCFullYear()}-${String(hoje.getUTCMonth() + 1).padStart(2, '0')}`;
/** Dia 1 do mês corrente: a promoção e o encerramento caem no mês de referência. */
const diaUm = `${anoMes}-01`;
const instanteDoMes = `${anoMes}-01T10:00:00.000Z`;

/**
 * Quatro empresas. As três primeiras são carteira; a quarta é interessado e não
 * pode aparecer em número nenhum desta tela.
 *
 * `transicoes` é aplicada pelo caminho que o banco exige (linha de histórico +
 * `UPDATE`), porque `trg_organizations_status_exige_transicao` recusa o atalho.
 */
const EMPRESAS = [
  {
    id: 'org_verif71_a',
    razao: RAZAO_LONGA,
    cnpj: '71000111000181',
    clienteDesde: diaUm,
    transicoes: [
      ['EM_IMPLANTACAO', instanteDoMes],
      ['ATIVO', `${anoMes}-02T10:00:00.000Z`],
    ],
  },
  {
    id: 'org_verif71_b',
    razao: 'Beta Leilões Verificação 7.1 Ltda',
    cnpj: '71000111000182',
    clienteDesde: '2026-01-05',
    transicoes: [
      ['EM_IMPLANTACAO', '2026-01-05T10:00:00.000Z'],
      ['ATIVO', '2026-01-20T10:00:00.000Z'],
      // Encerramento no mês de referência: é o que faz churn e saída existirem.
      ['ENCERRADO', `${anoMes}-03T10:00:00.000Z`],
    ],
  },
  {
    id: 'org_verif71_c',
    razao: 'Gama Leilões Verificação 7.1 Ltda',
    cnpj: '71000111000183',
    clienteDesde: '2026-02-10',
    transicoes: [['EM_IMPLANTACAO', '2026-02-10T10:00:00.000Z']],
  },
  {
    id: 'org_verif71_d',
    razao: 'Delta Interessado Verificação 7.1 Ltda',
    cnpj: '71000111000184',
    clienteDesde: null,
    transicoes: [],
  },
];

/**
 * Faturas da verificação da receita (tarefa 7.2).
 *
 * Três, uma para cada desenho que a seção de receita tem: uma vencida (entra em
 * vencido e faz a tabela de devedores existir, com a razão social de 140
 * caracteres como pior caso), uma a vencer (entra em "em aberto" e na previsão
 * sem entrar em vencido) e uma paga (entra em faturado e recebido, e não em
 * conta a receber).
 *
 * As datas são relativas ao dia de hoje, e não fixas: um vencimento fixo vira
 * atraso de anos conforme o tempo passa, e a fatura "a vencer" deixaria de
 * existir no dia seguinte ao escrito.
 */
const diaEm = (dias) =>
  new Date(hoje.getTime() + dias * 86_400_000).toISOString().slice(0, 10);

const VENCIDA_EM = diaEm(-40);
const A_VENCER_EM = diaEm(20);
const PAGA_EM = diaEm(-90);

const FATURAS = [
  {
    id: 'inv_verif72_a',
    org: 'org_verif71_a',
    numero: 'V72-0001',
    vencimento: VENCIDA_EM,
    itens: [{ tipo: 'MENSALIDADE', quantidade: 1, unitario: 123_400 }],
  },
  {
    id: 'inv_verif72_b',
    org: 'org_verif71_c',
    numero: 'V72-0002',
    vencimento: A_VENCER_EM,
    itens: [{ tipo: 'IMPLANTACAO', quantidade: 1, unitario: 250_000 }],
  },
  {
    id: 'inv_verif72_c',
    org: 'org_verif71_b',
    numero: 'V72-0003',
    vencimento: PAGA_EM,
    itens: [{ tipo: 'SERVICO_ADICIONAL', quantidade: 2, unitario: 12_500 }],
    paga: true,
  },
];

const CONTAS = [
  {
    rotulo: 'financeiro',
    usuario: 'usr_verif71_f',
    nome: 'Fátima Financeiro',
    papel: 'rol_financeiro',
    le: true,
    ticket: true,
  },
  {
    rotulo: 'comercial',
    usuario: 'usr_verif71_c',
    nome: 'Clara Comercial',
    papel: 'rol_comercial',
    le: true,
    ticket: false,
  },
  {
    rotulo: 'tecnico',
    usuario: 'usr_verif71_t',
    nome: 'Tadeu Técnico',
    papel: 'rol_tecnico',
    le: false,
    ticket: false,
  },
  {
    // A conta que vê as três seções inteiras, incluindo a operação (7.3):
    // nenhuma das outras tem `suporte.ler` e `infra.ler` ao mesmo tempo.
    rotulo: 'master',
    usuario: 'usr_verif71_m',
    nome: 'Marta Master',
    papel: 'rol_admin_master',
    le: true,
    ticket: true,
  },
];

function limpar() {
  // A fatura é apagada **primeiro**, e só então o pagamento e os itens: dois
  // gatilhos (item de fatura apresentada, pagamento recebido) barram a remoção
  // enquanto a fatura existe, e deixam passar quando ela já não está lá. O
  // gatilho que barra item apagado à mão
  // de fatura já apresentada, e deixa passar o cascade (a fatura já não existe
  // quando ele roda).
  for (const f of FATURAS) {
    db.run('DELETE FROM invoices WHERE id = ?', [f.id]);
    db.run('DELETE FROM payments WHERE invoice_id = ?', [f.id]);
    db.run('DELETE FROM invoice_itens WHERE invoice_id = ?', [f.id]);
  }
  for (const e of EMPRESAS) {
    db.run('DELETE FROM organization_status_transicoes WHERE organization_id = ?', [e.id]);
    db.run('DELETE FROM organizations WHERE id = ?', [e.id]);
  }
  for (const c of CONTAS) {
    db.run('DELETE FROM sessions WHERE user_id = ?', [c.usuario]);
    db.run('DELETE FROM memberships WHERE user_id = ?', [c.usuario]);
    db.run('DELETE FROM users WHERE id = ?', [c.usuario]);
  }
  db.run('DELETE FROM rate_limit_eventos WHERE chave LIKE ?', ['usr_verif71%']);
}

function semear() {
  limpar();

  for (const e of EMPRESAS) {
    db.run(
      `INSERT INTO organizations (id, razao_social, nome_fantasia, cnpj, cliente_desde,
                                  criado_em, atualizado_em)
       VALUES (?, ?, ?, ?, ?, ?, ?)`,
      [e.id, e.razao, e.razao.slice(0, 40), e.cnpj, e.clienteDesde, ts, ts],
    );

    let de = 'PROSPECT';
    for (const [para, quando] of e.transicoes) {
      db.run(
        `INSERT INTO organization_status_transicoes
           (id, organization_id, de, para, motivo, ator_nome, origem_area, ocorrido_em, criado_em)
         VALUES (?, ?, ?, ?, ?, 'Verificação 7.1', 'PAINEL', ?, ?)`,
        [
          `ost_${e.id}_${para}`,
          e.id,
          de,
          para,
          para === 'SUSPENSO' || para === 'ENCERRADO' ? 'motivo escrito na verificação' : null,
          quando,
          ts,
        ],
      );
      db.run('UPDATE organizations SET status = ?, status_em = ? WHERE id = ?', [
        para,
        quando,
        e.id,
      ]);
      de = para;
    }
  }

  for (const c of CONTAS) {
    db.run(
      `INSERT INTO users (id, escopo, nome, email, senha_hash, criado_em, atualizado_em)
       VALUES (?, 'FLEX', ?, ?, 'h', ?, ?)`,
      [c.usuario, c.nome, `${c.usuario}@flex.test`, ts, ts],
    );
    db.run(
      `INSERT INTO memberships (id, user_id, organization_id, role_id, principal, criado_em, atualizado_em)
       VALUES (?, ?, NULL, ?, 1, ?, ?)`,
      [`mem_${c.usuario}`, c.usuario, c.papel, ts, ts],
    );
  }

  // As faturas nascem rascunho e andam pelos estados, como os gatilhos de
  // `021_financeiro.sql` exigem: abrir por `INSERT` direto é recusado, e com
  // razão — abertura e pagamento são atos com data.
  for (const f of FATURAS) {
    let passo = 0;
    const proximo = () => new Date(hoje.getTime() + (passo += 1000)).toISOString();
    db.run(
      `INSERT INTO invoices (id, organization_id, subscription_id, numero, competencia,
                             status, status_em, vencimento_em, valor_total_centavos,
                             valor_pago_centavos, criado_em, atualizado_em)
       VALUES (?, ?, NULL, ?, ?, 'RASCUNHO', ?, ?, 0, 0, ?, ?)`,
      [f.id, f.org, f.numero, f.vencimento.slice(0, 7), ts, f.vencimento, ts, ts],
    );
    let total = 0;
    f.itens.forEach((item, indice) => {
      total += item.quantidade * item.unitario;
      db.run(
        `INSERT INTO invoice_itens (id, organization_id, invoice_id, ordem, descricao,
                                    tipo_receita, quantidade, valor_unitario_centavos, criado_em)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        [
          `${f.id}_i${indice}`,
          f.org,
          f.id,
          indice + 1,
          'Item da verificação 7.2',
          item.tipo,
          item.quantidade,
          item.unitario,
          ts,
        ],
      );
    });
    db.run(
      `UPDATE invoices SET status = 'ABERTA', status_em = ?, aberta_em = ?,
              valor_total_centavos = ?, atualizado_em = ? WHERE id = ?`,
      [proximo(), ts, total, ts, f.id],
    );
    if (f.paga) {
      db.run(
        `INSERT INTO payments (id, organization_id, invoice_id, status, valor_centavos, meio,
                               origem, justificativa, registrado_por_user_id, recebido_em,
                               criado_em, atualizado_em)
         VALUES (?, ?, ?, 'RECEBIDO', ?, 'PIX', 'MANUAL', 'Pagamento da verificação 7.2',
                 ?, ?, ?, ?)`,
        [`${f.id}_p`, f.org, f.id, total, CONTAS[0].usuario, ts, ts, ts],
      );
      db.run(
        `UPDATE invoices SET valor_pago_centavos = ?, status = 'PAGA', status_em = ?,
                pago_em = ?, atualizado_em = ? WHERE id = ?`,
        [total, proximo(), ts, ts, f.id],
      );
    }
  }

}

/**
 * Quantos clientes a carteira inteira do banco de desenvolvimento tem, por
 * estado — a massa deste script e o que mais estiver lá.
 *
 * A tela mostra a carteira toda, não só a massa, então o número esperado é
 * lido do banco com a **mesma definição de universo** do módulo e comparado
 * com o que a página afirma. O que a massa garante é que nenhum estado fique
 * em zero por acidente e que o encerramento do mês exista.
 */
function esperadoDoBanco() {
  const linhas = db.query(
    `SELECT status, COUNT(*) AS total
       FROM organizations
      WHERE cliente_desde IS NOT NULL AND excluido_em IS NULL
      GROUP BY status`,
  );
  const por = Object.fromEntries(linhas.map((l) => [l.status, l.total]));
  const total = linhas.reduce((s, l) => s + l.total, 0);
  const interessados = db.one(
    `SELECT COUNT(*) AS total FROM organizations
      WHERE cliente_desde IS NULL AND excluido_em IS NULL`,
  );
  // O MRR que a tela deve mostrar, lido do banco com o **mesmo** universo do
  // módulo (assinatura que cobra, de empresa promovida e não excluída). O
  // banco de desenvolvimento tem a sua própria massa, então o número não pode
  // ser uma constante escrita aqui.
  const mrr = db.one(
    `SELECT COUNT(*) AS assinaturas, COALESCE(SUM(s.valor_mensal_centavos), 0) AS soma
       FROM subscriptions s
       JOIN organizations o
         ON o.id = s.organization_id AND o.excluido_em IS NULL AND o.cliente_desde IS NOT NULL
      WHERE s.status IN ('ATIVA', 'EM_ATRASO')`,
  );
  return {
    por,
    total,
    interessados: interessados?.total ?? 0,
    assinaturas: mrr?.assinaturas ?? 0,
    mrrCentavos: mrr?.soma ?? 0,
  };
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

// ---------------------------------------------------------------------------
// Massa da operação (tarefa 7.3)
// ---------------------------------------------------------------------------

/**
 * Chamados, incidentes, manutenção, ambientes e atualizações da empresa Alfa da
 * massa, para a seção de operação não ser verificada só em estado vazio.
 *
 * Contrato não é semeado aqui: `trg_contratos_status_exige_evidencia` e
 * `trg_contrato_versoes_proposta_aceita_insert` cobram proposta aceita, aceite
 * e documento congelado, e fabricar isso por SQL seria inventar a prova. Os
 * números de contrato da tela são conferidos contra o que o banco de
 * desenvolvimento tem, como já é feito com o MRR.
 */
const AMBIENTES_OP = [
  ['env_verif73_1', 'org_verif71_a', 'ATIVO', '9.9.0', 'OK'],
  ['env_verif73_2', 'org_verif71_a', 'INDISPONIVEL', '9.8.0', 'FALHA'],
  ['env_verif73_3', 'org_verif71_c', 'ATIVO', null, 'SEM_DADO'],
];
const CHAMADOS_OP = [
  ['tk_verif73_1', 'org_verif71_a', 'ABERTO', 'CRITICA', 5, false, false],
  ['tk_verif73_2', 'org_verif71_a', 'EM_ATENDIMENTO', 'MEDIA', 1, true, true],
  ['tk_verif73_3', 'org_verif71_c', 'ABERTO', null, 3, false, false],
];

const diaOp = (dias) => new Date(hoje.getTime() + dias * 86_400_000).toISOString();

function limparOperacao() {
  for (const [id] of CHAMADOS_OP) db.run('DELETE FROM tickets WHERE id = ?', [id]);
  db.run('DELETE FROM deployments WHERE id LIKE ?', ['dep_verif73%']);
  db.run('DELETE FROM releases WHERE id LIKE ?', ['rel_verif73%']);
  db.run('DELETE FROM incidentes WHERE id LIKE ?', ['inc_verif73%']);
  db.run('DELETE FROM manutencoes WHERE id LIKE ?', ['man_verif73%']);
  for (const [id] of AMBIENTES_OP) db.run('DELETE FROM environments WHERE id = ?', [id]);
  db.run('DELETE FROM infrastructures WHERE id LIKE ?', ['inf_verif73%']);
}

function semearOperacao() {
  limparOperacao();

  for (const [id, org] of [
    ['inf_verif73_a', 'org_verif71_a'],
    ['inf_verif73_c', 'org_verif71_c'],
  ]) {
    db.run(
      `INSERT INTO infrastructures (id, organization_id, provedor, responsabilidade_financeira,
                                    vigencia_inicio, criado_em, atualizado_em)
       VALUES (?, ?, 'Provedor da verificação', 'FATURADO_FLEX', ?, ?, ?)`,
      [id, org, diaOp(-200).slice(0, 10), ts, ts],
    );
  }

  for (const [id, org, status, versao, servico] of AMBIENTES_OP) {
    db.run(
      `INSERT INTO environments (id, organization_id, infrastructure_id, nome, tipo, status,
                                 versao_sistema, status_aplicacao, status_banco, status_backup,
                                 status_monitoramento, criado_em, atualizado_em)
       VALUES (?, ?, ?, ?, 'PRODUCAO', ?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        id,
        org,
        org === 'org_verif71_a' ? 'inf_verif73_a' : 'inf_verif73_c',
        `Produção ${id.slice(-1)} da verificação`,
        status,
        versao,
        servico,
        servico === 'FALHA' ? 'OK' : servico,
        servico === 'FALHA' ? 'OK' : servico,
        servico === 'FALHA' ? 'OK' : servico,
        ts,
        ts,
      ],
    );
  }

  for (const [id, org, status, prioridade, abertoHa, respondido, responsavel] of CHAMADOS_OP) {
    db.run(
      `INSERT INTO tickets (id, organization_id, codigo, categoria, assunto, descricao,
                            prioridade_sugerida, prioridade, status, responsavel_user_id,
                            aberto_em, primeira_resposta_em, atualizado_em)
       VALUES (?, ?, ?, 'TECNICO', ?, 'Chamado da verificação da tarefa 7.3.', 'MEDIA', ?, ?, ?,
               ?, ?, ?)`,
      [
        id,
        org,
        id.toUpperCase(),
        // Assunto longo: é o pior caso da coluna na tabela do dashboard.
        'Ambiente de produção fora do ar depois da janela de manutenção combinada para a madrugada',
        prioridade,
        status,
        responsavel ? CONTAS[0].usuario : null,
        diaOp(-abertoHa),
        respondido ? diaOp(-abertoHa + 0.1) : null,
        ts,
      ],
    );
  }

  db.run(
    `INSERT INTO incidentes (id, organization_id, environment_id, titulo, severidade, status,
                             detectado_em, criado_em, atualizado_em)
     VALUES ('inc_verif73_1', 'org_verif71_a', 'env_verif73_2', 'Banco de dados sem resposta',
             'CRITICA', 'ABERTO', ?, ?, ?),
            ('inc_verif73_2', 'org_verif71_c', NULL, 'Lentidão na listagem de lotes',
             'BAIXA', 'EM_ANALISE', ?, ?, ?)`,
    [diaOp(-1), ts, ts, diaOp(-4), ts, ts],
  );
  db.run(
    `INSERT INTO manutencoes (id, organization_id, environment_id, titulo, status,
                              indisponibilidade_prevista, inicio_previsto, fim_previsto,
                              criado_em, atualizado_em)
     VALUES ('man_verif73_1', 'org_verif71_a', 'env_verif73_1', 'Troca de disco do banco',
             'PLANEJADA', 1, ?, ?, ?, ?)`,
    [diaOp(3), diaOp(3.2), ts, ts],
  );

  db.run(
    `INSERT INTO releases (id, versao, tipo, resumo, publicado_em, criado_em, atualizado_em)
     VALUES ('rel_verif73_1', '9.9.0', 'MAIOR', 'Versão da verificação', ?, ?, ?)`,
    [diaOp(-10).slice(0, 10), ts, ts],
  );
  db.run(
    `INSERT INTO deployments (id, organization_id, release_id, environment_id, estado,
                              agendado_para, criado_em, atualizado_em)
     VALUES ('dep_verif73_1', 'org_verif71_a', 'rel_verif73_1', 'env_verif73_2', 'AGENDADO',
             ?, ?, ?)`,
    [diaOp(2), ts, ts],
  );
}

/**
 * O que a seção de operação tem de dizer, lido do banco pelas mesmas regras do
 * módulo — mas por consultas escritas aqui, sem importar o módulo: é o banco de
 * desenvolvimento, que tem massa própria além da desta verificação.
 */
function esperadoDaOperacao() {
  // O módulo compara datas pelo dia civil de Brasília; usar a data UTC aqui
  // acusaria divergência inexistente entre 00h e 03h UTC.
  const hojeISO = new Date(Date.now() - 3 * 3600_000).toISOString().slice(0, 10);
  const limite = diaOp(90).slice(0, 10);
  const contratos = db.one(
    `SELECT COUNT(*) AS ativos,
            SUM(CASE WHEN c.vigencia_fim_em >= ? AND c.vigencia_fim_em <= ? THEN 1 ELSE 0 END)
              AS a_vencer
       FROM contratos c
       JOIN organizations o ON o.id = c.organization_id AND o.excluido_em IS NULL
      WHERE c.status = 'ATIVO' AND c.excluido_em IS NULL`,
    [hojeISO, limite],
  );
  const chamados = db.one(
    `SELECT COUNT(*) AS abertos
       FROM tickets t
       JOIN organizations o ON o.id = t.organization_id AND o.excluido_em IS NULL
      WHERE t.status NOT IN ('RESOLVIDO', 'FECHADO')`,
  );
  const ambientes = db.one(
    `SELECT COUNT(*) AS total,
            SUM(CASE WHEN e.status = 'INDISPONIVEL' THEN 1 ELSE 0 END) AS indisponiveis
       FROM environments e
       JOIN organizations o ON o.id = e.organization_id AND o.excluido_em IS NULL
      WHERE e.excluido_em IS NULL`,
  );
  const incidentes = db.one(
    `SELECT COUNT(*) AS abertos
       FROM incidentes i
       JOIN organizations o ON o.id = i.organization_id AND o.excluido_em IS NULL
      WHERE i.status <> 'RESOLVIDO' AND i.excluido_em IS NULL`,
  );
  const deploys = db.one(
    `SELECT COUNT(*) AS em_aberto
       FROM deployments d
       JOIN organizations o ON o.id = d.organization_id AND o.excluido_em IS NULL
      WHERE d.estado IN ('AGENDADO', 'EXECUTANDO') AND d.excluido_em IS NULL`,
  );
  return {
    contratosAtivos: contratos?.ativos ?? 0,
    contratosAVencer: contratos?.a_vencer ?? 0,
    chamadosAbertos: chamados?.abertos ?? 0,
    ambientes: ambientes?.total ?? 0,
    indisponiveis: ambientes?.indisponiveis ?? 0,
    incidentesAbertos: incidentes?.abertos ?? 0,
    atualizacoesEmAberto: deploys?.em_aberto ?? 0,
  };
}

/** As permissões que o papel da conta tem, lidas do banco. */
function permissoesDoPapel(papelId) {
  return new Set(
    db
      .query(
        `SELECT p.chave AS chave
           FROM role_permissions rp
           JOIN permissions p ON p.id = rp.permission_id
          WHERE rp.role_id = ?`,
        [papelId],
      )
      .map((l) => l.chave),
  );
}

semear();
semearOperacao();
const ESPERADO = esperadoDoBanco();
const OPERACAO = esperadoDaOperacao();

const nav = await abrirNavegador(9391);
const aba = await novaAba(nav);

const problemas = [];

const LARGURAS = [
  ['1440', 1440, 900, false],
  ['390', 390, 844, true],
  ['320', 320, 700, true],
];

const MEDIR = `(() => {
  const visivel = (el) => {
    const r = el.getBoundingClientRect();
    const s = getComputedStyle(el);
    return r.width > 0 && r.height > 0 && s.visibility !== 'hidden' && s.display !== 'none';
  };
  const principal = document.querySelector('main#conteudo') || document.querySelector('main');
  const texto = (el) => (el ? el.textContent.replace(/\\s+/g, ' ').trim() : '');
  const cortados = [...principal.querySelectorAll('td, th, dd, dt, p, h1, h2, span')]
    .filter(visivel)
    .filter((el) => {
      const s = getComputedStyle(el);
      if (s.overflowX === 'auto' || s.overflowX === 'scroll') return false;
      if (s.textOverflow === 'ellipsis') return false;
      if (el.closest('.sr-only') || el.clientWidth <= 4) return false;
      return el.scrollWidth > el.clientWidth + 2;
    })
    .map((el) => el.tagName + ':' + texto(el).slice(0, 40));
  // Tabela larga tem de rolar dentro do próprio contêiner, e não levar a
  // página com ela. Mesma conferência das telas do financeiro.
  const rolagemDe = (el) => {
    let pai = el.parentElement;
    while (pai && pai !== principal) {
      const s = getComputedStyle(pai);
      if (s.overflowX === 'auto' || s.overflowX === 'scroll') return pai;
      pai = pai.parentElement;
    }
    return null;
  };
  const tabelasSemRolagem = [...principal.querySelectorAll('table')]
    .filter(visivel)
    .filter((t) => !rolagemDe(t) && t.scrollWidth > principal.clientWidth + 2)
    .map((t) => texto(t.querySelector('caption')).slice(0, 40) || 'sem legenda');
  // Tabela que rola dentro do contêiner continua sendo conteúdo escondido: em
  // tela larga ninguém procura rolagem lateral num cartão, e a coluna cortada
  // simplesmente some. Aceitável no celular, nunca em 1440 px.
  const tabelasTransbordando = [...principal.querySelectorAll('table')]
    .filter(visivel)
    .filter((t) => {
      const caixa = rolagemDe(t);
      return caixa !== null && t.scrollWidth > caixa.clientWidth + 2;
    })
    .map((t) => texto(t.querySelector('caption')).slice(0, 40) || 'sem legenda');
  const celulas = (secao) => {
    const tabela = secao ? secao.querySelector('table') : null;
    if (!tabela) return [];
    return [...tabela.querySelectorAll('tbody tr')].map((tr) =>
      [...tr.querySelectorAll('th, td')].map(texto),
    );
  };
  const porId = (id) => principal.querySelector('[aria-labelledby=' + id + ']')
    || [...principal.querySelectorAll('section')].find((s) => s.querySelector('#' + id));
  return JSON.stringify({
    h1: texto(principal.querySelector('h1')),
    tituloDaAba: document.title,
    secoes: [...principal.querySelectorAll('h2')].map(texto),
    faixa: [...principal.querySelectorAll('dl > div')].filter(visivel).map((d) => ({
      rotulo: texto(d.querySelector('dt')),
      valor: texto(d.querySelector('dd')),
      detalhe: texto(d.querySelector('p')),
    })),
    composicao: celulas(porId('exec-composicao')),
    composicaoTotal: (() => {
      const s = porId('exec-composicao');
      const pe = s ? s.querySelector('tfoot tr') : null;
      return pe ? [...pe.querySelectorAll('th, td')].map(texto) : [];
    })(),
    evolucao: celulas(porId('exec-evolucao')),
    receitaTipos: celulas(porId('exec-receita-composicao')),
    receitaTiposPe: (() => {
      const sec = porId('exec-receita-composicao');
      if (!sec) return [];
      return [...sec.querySelectorAll('tfoot tr')].map((tr) =>
        [...tr.querySelectorAll('th, td')].map(texto),
      );
    })(),
    devedores: celulas(porId('exec-receita-contas')),
    opFaixas: celulas(porId('exec-op-faixas')),
    opProximos: celulas(porId('exec-op-proximos')),
    opChamadosStatus: celulas(porId('exec-op-chamados-status')),
    opChamadosPrioridade: celulas(porId('exec-op-chamados-prioridade')),
    opAmbientes: celulas(porId('exec-op-ambientes')),
    opIncidentes: celulas(porId('exec-op-incidentes')),
    opVersoes: celulas(porId('exec-op-versoes')),
    temSecaoOperacao: porId('exec-operacao') !== null,
    temSecaoReceita: porId('exec-receita') !== null,
    temPrevista: porId('exec-receita-prevista') !== null,
    navegacao: [...document.querySelectorAll('nav a')].map(texto),
    links: [...principal.querySelectorAll('a')].map((a) => ({
      href: new URL(a.getAttribute('href'), location.origin).pathname,
      rotulo: texto(a),
    })),
    cortados,
    tabelasSemRolagem,
    tabelasTransbordando,
    corpoTexto: texto(principal),
  });
})()`;

/** Rotas que existem hoje. Link para fora delas é promessa quebrada. */
const ROTAS_PERMITIDAS = [
  '/admin',
  ROTA,
  '/admin/interessados',
  '/admin/funil',
  '/admin/clientes',
  '/admin/financeiro',
  '/admin/financeiro/relatorios',
  '/admin/contratos',
  '/admin/propostas',
  '/admin/auditoria',
  '/admin/infraestrutura',
  '/admin/infraestrutura/historico',
  '/admin/implantacao',
  '/admin/releases',
  '/admin/suporte',
  '/admin/configuracoes/documentos',
  '/admin/login',
];

async function medir(nome, url) {
  await aba.ir(url, 1800);
  const rolagem = await aba.avaliar('document.documentElement.scrollWidth');
  const janela = await aba.avaliar('window.innerWidth');
  const m = JSON.parse(await aba.avaliar(MEDIR));
  const arquivo = await aba.capturar(`${DESTINO}/${nome}.png`, true);
  console.log(
    `${nome} | h1="${m.h1}" | faixa=${m.faixa.length} | largura=${rolagem}/${janela} | ${arquivo}`,
  );
  if (rolagem > janela + 1) {
    problemas.push(`${nome}: a página rola na horizontal (${rolagem} > ${janela})`);
  }
  if (m.cortados.length > 0) {
    problemas.push(`${nome}: conteúdo cortado sem rolagem própria em ${JSON.stringify(m.cortados)}`);
  }
  if (m.tabelasSemRolagem.length > 0) {
    problemas.push(
      `${nome}: tabela sem contêiner de rolagem própria: ${JSON.stringify(m.tabelasSemRolagem)}`,
    );
  }
  if (janela >= 1440 && m.tabelasTransbordando.length > 0) {
    problemas.push(
      `${nome}: em tela larga a tabela esconde coluna atrás de rolagem: ${JSON.stringify(
        m.tabelasTransbordando,
      )}`,
    );
  }
  for (const link of m.links) {
    // A ficha do cliente é rota dinâmica: o devedor da inadimplência aponta para
    // ela, e listar cada id numa lista fixa seria lista que envelhece.
    if (/^[/]admin[/]clientes[/][A-Za-z0-9_-]+([/]infraestrutura)?$/.test(link.href)) continue;
    // O contrato a vencer aponta para a própria ficha, também rota dinâmica.
    if (/^[/]admin[/]contratos[/][A-Za-z0-9_-]+$/.test(link.href)) continue;
    if (!ROTAS_PERMITIDAS.includes(link.href)) {
      problemas.push(`${nome}: link "${link.rotulo}" leva a ${link.href}, que não existe`);
    }
  }
  return m;
}

/** "1.234" → 1234; "33,3%" → 33.3. */
function numeroDe(texto) {
  const limpo = String(texto).replace(/[^\d,.-]/g, '');
  if (limpo === '' || limpo === '-') return null;
  return Number(limpo.replace(/\./g, '').replace(',', '.'));
}

try {
  // -------------------------------------------------------------------------
  // A conta que vê tudo
  // -------------------------------------------------------------------------
  for (const conta of CONTAS) {
    const cookies = cookiesDe(conta);
    await aba.cookie(NOME_COOKIE.FLEX, cookies.sessao, '/admin');
    await aba.cookie(cookies.csrf.nome, cookies.csrf.valor, '/');

    for (const [rotulo, largura, altura, celular] of LARGURAS) {
      await aba.tamanho(largura, altura, celular);
      const nome = `7-1-dashboard-${conta.rotulo}-${rotulo}`;

      if (!conta.le) {
        // Sem `relatorio.ler` a rota tem de recusar, e a barra não pode
        // oferecer o item: menu que leva a "sem permissão" ensina errado.
        const m = await medir(nome, `${BASE}${ROTA}`);
        if (/Visão executiva/i.test(m.navegacao.join(' | '))) {
          problemas.push(`${nome}: a barra oferece a visão executiva a quem não pode lê-la`);
        }
        if (/Composição da carteira/i.test(m.corpoTexto)) {
          problemas.push(`${nome}: a tela mostrou a carteira a quem não tem relatorio.ler`);
        }
        continue;
      }

      const m = await medir(nome, `${BASE}${ROTA}`);

      if (m.h1 !== 'Visão executiva') {
        problemas.push(`${nome}: o h1 é "${m.h1}" e deveria ser "Visão executiva"`);
      }
      if (!m.navegacao.some((t) => /Visão executiva/i.test(t))) {
        problemas.push(`${nome}: a barra não tem o item da visão executiva`);
      }

      // A faixa tem os quatro números, nesta ordem.
      const rotulos = m.faixa.map((f) => f.rotulo);
      for (const esperado of ['CLIENTES ATIVOS', 'NOVOS NO MÊS', 'CHURN NO MÊS', 'TICKET MÉDIO']) {
        if (!rotulos.some((r) => r.toUpperCase() === esperado)) {
          problemas.push(`${nome}: a faixa não tem "${esperado}" (tem ${JSON.stringify(rotulos)})`);
        }
      }

      const ativos = m.faixa.find((f) => /clientes ativos/i.test(f.rotulo));
      if (numeroDe(ativos?.valor) !== (ESPERADO.por.ATIVO ?? 0)) {
        problemas.push(
          `${nome}: a faixa diz ${ativos?.valor} cliente(s) ativo(s) e o banco tem ${ESPERADO.por.ATIVO ?? 0}`,
        );
      }

      // O ticket médio só para quem tem `financeiro.ler`.
      const ticket = m.faixa.find((f) => /ticket médio/i.test(f.rotulo));
      if (conta.ticket) {
        if (/sem acesso/i.test(ticket?.valor ?? '')) {
          problemas.push(`${nome}: o ticket médio foi negado a quem tem financeiro.ler`);
        }
      } else if (!/sem acesso/i.test(ticket?.valor ?? '')) {
        problemas.push(
          `${nome}: o ticket médio apareceu como "${ticket?.valor}" para quem não tem financeiro.ler`,
        );
      }

      // Composição: cinco linhas, e a soma fecha com o total do pé da tabela.
      if (m.composicao.length !== 5) {
        problemas.push(`${nome}: a composição tem ${m.composicao.length} linhas e deveria ter 5`);
      }
      const soma = m.composicao.reduce((s, linha) => s + (numeroDe(linha[1]) ?? 0), 0);
      const totalDaTela = numeroDe(m.composicaoTotal[1]);
      if (soma !== totalDaTela) {
        problemas.push(
          `${nome}: as linhas da composição somam ${soma} e o total exibido é ${totalDaTela}`,
        );
      }
      if (totalDaTela !== ESPERADO.total) {
        problemas.push(
          `${nome}: o total da composição é ${totalDaTela} e o banco tem ${ESPERADO.total} clientes`,
        );
      }

      // Nenhum interessado entrou na carteira: a massa tem um, e o total não
      // pode contá-lo.
      if (ESPERADO.interessados > 0 && totalDaTela === ESPERADO.total + ESPERADO.interessados) {
        problemas.push(`${nome}: a carteira contou os ${ESPERADO.interessados} interessados`);
      }

      // Evolução: doze meses e a saída do mês corrente existe.
      if (m.evolucao.length !== 12) {
        problemas.push(`${nome}: a evolução tem ${m.evolucao.length} linhas e deveria ter 12`);
      }
      const ultima = m.evolucao[m.evolucao.length - 1] ?? [];
      if ((numeroDe(ultima[2]) ?? 0) < 1) {
        problemas.push(
          `${nome}: o mês corrente deveria ter ao menos uma saída (a massa encerra uma empresa)`,
        );
      }
      if (!/mês atual/i.test(ultima[0] ?? '')) {
        problemas.push(`${nome}: a última linha da evolução não está marcada como mês atual`);
      }

      // ---------------------------------------------------------------------
      // Receita (tarefa 7.2)
      // ---------------------------------------------------------------------
      if (!m.temSecaoReceita) {
        problemas.push(`${nome}: a seção de receita não apareceu na tela`);
      }

      // ---------------------------------------------------------------------
      // Operação (tarefa 7.3)
      // ---------------------------------------------------------------------
      if (!m.temSecaoOperacao) {
        problemas.push(`${nome}: a seção de operação não apareceu na tela`);
      }
      const permissoes = permissoesDoPapel(conta.papel);
      const valorDaFaixa = (rotulo) =>
        numeroDe(m.faixa.find((f) => f.rotulo.toUpperCase() === rotulo)?.valor);

      if (permissoes.has('contrato.ler')) {
        if (valorDaFaixa('CONTRATOS ATIVOS') !== OPERACAO.contratosAtivos) {
          problemas.push(
            `${nome}: a tela diz ${valorDaFaixa('CONTRATOS ATIVOS')} contrato(s) ativo(s) e o banco tem ${OPERACAO.contratosAtivos}`,
          );
        }
        if (valorDaFaixa('A VENCER EM 90 DIAS') !== OPERACAO.contratosAVencer) {
          problemas.push(
            `${nome}: a tela diz ${valorDaFaixa('A VENCER EM 90 DIAS')} contrato(s) a vencer e o banco tem ${OPERACAO.contratosAVencer}`,
          );
        }
        // As três faixas aparecem sempre, mesmo valendo zero, e somam o total
        // que a faixa afirma: é a conferência que pega faixa com piso errado.
        if (m.opFaixas.length !== 3) {
          problemas.push(`${nome}: a tabela de faixas tem ${m.opFaixas.length} linhas, não 3`);
        }
        const somaFaixas = m.opFaixas.reduce((s, l) => s + (numeroDe(l[1]) ?? 0), 0);
        if (somaFaixas !== OPERACAO.contratosAVencer) {
          problemas.push(
            `${nome}: as faixas somam ${somaFaixas} e o número de contratos a vencer é ${OPERACAO.contratosAVencer}`,
          );
        }
      } else if (!/não tem acesso aos contratos a vencer/i.test(m.corpoTexto)) {
        problemas.push(`${nome}: os contratos não disseram por que estão indisponíveis`);
      }

      if (permissoes.has('suporte.ler')) {
        if (valorDaFaixa('CHAMADOS ABERTOS') !== OPERACAO.chamadosAbertos) {
          problemas.push(
            `${nome}: a tela diz ${valorDaFaixa('CHAMADOS ABERTOS')} chamado(s) aberto(s) e o banco tem ${OPERACAO.chamadosAbertos}`,
          );
        }
        const somaStatus = m.opChamadosStatus.reduce((s, l) => s + (numeroDe(l[1]) ?? 0), 0);
        if (OPERACAO.chamadosAbertos > 0 && somaStatus !== OPERACAO.chamadosAbertos) {
          problemas.push(
            `${nome}: as linhas de situação somam ${somaStatus} e os abertos são ${OPERACAO.chamadosAbertos}`,
          );
        }
        const somaPrioridade = m.opChamadosPrioridade.reduce(
          (s, l) => s + (numeroDe(l[1]) ?? 0),
          0,
        );
        if (OPERACAO.chamadosAbertos > 0 && somaPrioridade !== OPERACAO.chamadosAbertos) {
          problemas.push(
            `${nome}: as linhas de prioridade somam ${somaPrioridade} e os abertos são ${OPERACAO.chamadosAbertos}`,
          );
        }
      } else {
        if (!/não tem acesso aos números de suporte/i.test(m.corpoTexto)) {
          problemas.push(`${nome}: o suporte não disse por que está indisponível`);
        }
        if (m.opChamadosStatus.length > 0) {
          problemas.push(`${nome}: tabela de chamados desenhada para quem não tem suporte.ler`);
        }
      }

      if (permissoes.has('infra.ler')) {
        for (const [rotulo, esperado] of [
          ['AMBIENTES INDISPONÍVEIS', OPERACAO.indisponiveis],
          ['INCIDENTES ABERTOS', OPERACAO.incidentesAbertos],
          ['ATUALIZAÇÕES EM ABERTO', OPERACAO.atualizacoesEmAberto],
        ]) {
          if (valorDaFaixa(rotulo) !== esperado) {
            problemas.push(
              `${nome}: a tela diz ${valorDaFaixa(rotulo)} em "${rotulo}" e o banco tem ${esperado}`,
            );
          }
        }
        const somaParque = m.opAmbientes.reduce((s, l) => s + (numeroDe(l[1]) ?? 0), 0);
        if (somaParque !== OPERACAO.ambientes) {
          problemas.push(
            `${nome}: o parque por estado soma ${somaParque} e o banco tem ${OPERACAO.ambientes} ambiente(s)`,
          );
        }
        if (m.opIncidentes.length !== 4) {
          problemas.push(
            `${nome}: a tabela de severidade tem ${m.opIncidentes.length} linhas, não 4`,
          );
        }
      } else {
        if (!/não tem acesso aos números de infraestrutura/i.test(m.corpoTexto)) {
          problemas.push(`${nome}: a infraestrutura não disse por que está indisponível`);
        }
        if (m.opAmbientes.length > 0) {
          problemas.push(`${nome}: tabela de ambientes desenhada para quem não tem infra.ler`);
        }
      }

      if (!conta.ticket) {
        // Sem `financeiro.ler`, a seção diz o motivo e nenhum valor de receita
        // escapa — nem o MRR, nem o vencido.
        if (!/não tem acesso aos números de receita/i.test(m.corpoTexto)) {
          problemas.push(`${nome}: a receita não disse por que está indisponível`);
        }
        if (rotulos.some((r) => r.toUpperCase() === 'MRR')) {
          problemas.push(`${nome}: o MRR apareceu para quem não tem financeiro.ler`);
        }
        if (m.devedores.length > 0 || m.receitaTipos.length > 0) {
          problemas.push(`${nome}: tabela de receita desenhada para quem não tem acesso`);
        }
        continue;
      }

      for (const esperado of ['MRR', 'ARR', 'FATURADO NO MÊS', 'VENCIDO', 'EM ABERTO',
                              'TAXA DE INADIMPLÊNCIA', 'FATURADO A VENCER', 'PROJEÇÃO']) {
        if (!rotulos.some((r) => r.toUpperCase() === esperado)) {
          problemas.push(
            `${nome}: a receita não tem "${esperado}" (tem ${JSON.stringify(rotulos)})`,
          );
        }
      }

      // O MRR da tela é a soma que o banco tem, em reais.
      const mrr = m.faixa.find((f) => f.rotulo.toUpperCase() === 'MRR');
      const arr = m.faixa.find((f) => f.rotulo.toUpperCase() === 'ARR');
      if (ESPERADO.assinaturas === 0) {
        if (!/—/.test(mrr?.valor ?? '')) {
          problemas.push(`${nome}: sem assinatura cobrando, o MRR apareceu como "${mrr?.valor}"`);
        }
      } else {
        const mrrNaTela = numeroDe(mrr?.valor);
        if (Math.abs((mrrNaTela ?? 0) * 100 - ESPERADO.mrrCentavos) > 1) {
          problemas.push(
            `${nome}: o MRR da tela é ${mrr?.valor} e o banco soma ${ESPERADO.mrrCentavos} centavos`,
          );
        }
        const arrNaTela = numeroDe(arr?.valor);
        if (Math.abs((arrNaTela ?? 0) - (mrrNaTela ?? 0) * 12) > 0.02) {
          problemas.push(`${nome}: o ARR (${arr?.valor}) não é doze vezes o MRR (${mrr?.valor})`);
        }
      }

      // Vencido nunca é maior que o que está em aberto, e a taxa é a razão dos
      // dois: é a conferência que pega agregado somado com universo diferente.
      const emAberto = numeroDe(m.faixa.find((f) => f.rotulo.toUpperCase() === 'EM ABERTO')?.valor) ?? 0;
      const vencidoFaixa = m.faixa.filter((f) => f.rotulo.toUpperCase() === 'VENCIDO');
      const vencido = numeroDe(vencidoFaixa[vencidoFaixa.length - 1]?.valor) ?? 0;
      const taxa = numeroDe(
        m.faixa.find((f) => f.rotulo.toUpperCase() === 'TAXA DE INADIMPLÊNCIA')?.valor,
      );
      if (vencido > emAberto + 0.01) {
        problemas.push(`${nome}: o vencido (${vencido}) é maior que o em aberto (${emAberto})`);
      }
      if (emAberto > 0 && taxa !== null) {
        const esperada = (vencido / emAberto) * 100;
        if (Math.abs(taxa - esperada) > 0.15) {
          problemas.push(
            `${nome}: a taxa de inadimplência é ${taxa}% e vencido/em aberto dá ${esperada.toFixed(1)}%`,
          );
        }
      }
      // A massa tem uma fatura vencida: a tabela de devedores tem de existir e
      // trazer a empresa de razão social longa.
      if (m.devedores.length === 0) {
        problemas.push(`${nome}: nenhum devedor listado, e a massa tem uma fatura vencida`);
      }
      const somaDevedores = m.devedores.reduce((soma, linha) => soma + (numeroDe(linha[1]) ?? 0), 0);
      if (somaDevedores > vencido + 0.01) {
        problemas.push(
          `${nome}: os devedores listados somam ${somaDevedores} e o vencido total é ${vencido}`,
        );
      }

      // Faturado por tipo: as linhas fecham com o total do pé, e o recebido
      // nunca passa o faturado.
      if (m.receitaTipos.length === 0) {
        problemas.push(`${nome}: a composição da receita está vazia, e a massa tem faturas`);
      }
      const somaTipos = m.receitaTipos.reduce((soma, l) => soma + (numeroDe(l[1]) ?? 0), 0);
      const totalFaturado = numeroDe(m.receitaTiposPe[0]?.[1]);
      const recebido = numeroDe(m.receitaTiposPe[1]?.[1]) ?? 0;
      if (totalFaturado !== null && Math.abs(somaTipos - totalFaturado) > 0.01) {
        problemas.push(
          `${nome}: os tipos de receita somam ${somaTipos} e o total faturado é ${totalFaturado}`,
        );
      }
      if (totalFaturado !== null && recebido > totalFaturado + 0.01) {
        problemas.push(`${nome}: o recebido (${recebido}) passou o faturado (${totalFaturado})`);
      }

      // Previsão: as duas colunas aparecem e a tela não oferece a soma delas.
      if (!m.temPrevista) {
        problemas.push(`${nome}: a receita prevista não apareceu`);
      }
      if (/total previsto/i.test(m.corpoTexto)) {
        problemas.push(`${nome}: a tela somou projeção com faturado num total previsto`);
      }
      if (!/não é fatura/i.test(m.corpoTexto)) {
        problemas.push(`${nome}: a regra da projeção não está escrita junto do número`);
      }
    }
  }

  // -------------------------------------------------------------------------
  // Carteira vazia
  // -------------------------------------------------------------------------
  //
  // O estado vazio é verdadeiro e tem de ser dito com palavras, não com uma
  // tabela de zeros. A massa sai de cena por um instante: `cliente_desde` de
  // toda a carteira do banco é guardado, zerado e devolvido no `finally`.
  const promovidas = db.query(
    'SELECT id, cliente_desde FROM organizations WHERE cliente_desde IS NOT NULL',
  );
  try {
    db.run('UPDATE organizations SET cliente_desde = NULL WHERE cliente_desde IS NOT NULL');

    const cookies = cookiesDe(CONTAS[0]);
    await aba.cookie(NOME_COOKIE.FLEX, cookies.sessao, '/admin');
    await aba.cookie(cookies.csrf.nome, cookies.csrf.valor, '/');

    for (const [rotulo, largura, altura, celular] of LARGURAS) {
      await aba.tamanho(largura, altura, celular);
      const m = await medir(`7-1-dashboard-vazio-${rotulo}`, `${BASE}${ROTA}`);
      if (!/Nenhuma empresa foi promovida a cliente ainda/i.test(m.corpoTexto)) {
        problemas.push(`vazio-${rotulo}: a tela não diz que a carteira está vazia`);
      }
      if (/Composição da carteira/i.test(m.corpoTexto)) {
        problemas.push(`vazio-${rotulo}: a tela desenhou a tabela de zeros em vez do estado vazio`);
      }
      const mrrVazio = m.faixa.find((f) => f.rotulo.toUpperCase() === 'MRR');
      if (mrrVazio && !/—/.test(mrrVazio.valor)) {
        problemas.push(
          `vazio-${rotulo}: sem cliente na carteira, o MRR apareceu como "${mrrVazio.valor}"`,
        );
      }
      const churn = m.faixa.find((f) => /churn/i.test(f.rotulo));
      if (!/—/.test(churn?.valor ?? '')) {
        problemas.push(
          `vazio-${rotulo}: o churn apareceu como "${churn?.valor}" sem base de clientes`,
        );
      }
    }
  } finally {
    for (const p of promovidas) {
      db.run('UPDATE organizations SET cliente_desde = ? WHERE id = ?', [p.cliente_desde, p.id]);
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
  limparOperacao();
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
  '\nSem problemas: visão executiva verificada em quatro contas, três larguras e vazia.',
);
