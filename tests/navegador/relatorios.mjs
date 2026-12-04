/**
 * Verificação no navegador da central de relatórios de gestão (tarefa 7.8,
 * seção 6.10).
 *
 *     CHROMIUM_BIN=<chromium> node tests/navegador/relatorios.mjs
 *
 * Um comando, três larguras, e **falha** quando o console tem erro, quando a
 * página rola na horizontal, quando algum dos oito relatórios não desenha a
 * tabela que promete, quando o recorte de período não viaja na troca de aba,
 * quando um filtro não recorta, quando um controle do formulário fica sem
 * rótulo amarrado, ou quando o relatório proibido ao perfil abre.
 *
 * A massa é própria, criada e removida por este script: duas empresas, uma
 * assinatura que cobra, uma fatura vencida, uma implantação concluída, um
 * chamado e um ambiente com custo. A segunda empresa é a agulha do recorte por
 * cliente: nenhum número dela pode aparecer quando a primeira é escolhida.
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
const db = abrirBanco('var/flex-dev.sqlite');
const ts = new Date().toISOString();
const hoje = ts.slice(0, 10);
const dia = (deslocamento) =>
  new Date(Date.now() + deslocamento * 86_400_000).toISOString().slice(0, 10);
const instante = (deslocamento) =>
  new Date(Date.now() + deslocamento * 86_400_000).toISOString();

const ENCERRADO_EM = instante(-10);

const ORG = 'org_verif78';
const ORG2 = 'org_verif78b';
const USR_FLEX = 'usr_verif78_flex';
const USR_COM = 'usr_verif78_com';

function limpar() {
  for (const org of [ORG, ORG2]) {
    db.run("DELETE FROM audit_log WHERE organization_id = ?", [org]);
    db.run('DELETE FROM payments WHERE organization_id = ?', [org]);
    // A fatura sai primeiro: o gatilho de `021` barra apagar item de fatura
    // apresentada, e deixa passar o cascade de `invoices`, que apaga o pai
    // antes dos filhos.
    db.run('DELETE FROM invoices WHERE organization_id = ?', [org]);
    db.run('DELETE FROM invoice_itens WHERE organization_id = ?', [org]);
    db.run('DELETE FROM ticket_mensagens WHERE organization_id = ?', [org]);
    db.run('DELETE FROM tickets WHERE organization_id = ?', [org]);
    db.run('DELETE FROM implantacao_itens WHERE organization_id = ?', [org]);
    db.run('DELETE FROM implantacoes WHERE organization_id = ?', [org]);
    db.run('DELETE FROM resources WHERE organization_id = ?', [org]);
    db.run('DELETE FROM environments WHERE organization_id = ?', [org]);
    db.run('DELETE FROM infrastructures WHERE organization_id = ?', [org]);
    db.run('DELETE FROM lead_atribuicoes WHERE organization_id = ?', [org]);
    db.run('DELETE FROM leads WHERE organization_id = ?', [org]);
    db.run('DELETE FROM organization_status_transicoes WHERE organization_id = ?', [org]);
    db.run('DELETE FROM organizations WHERE id = ?', [org]);
  }
  for (const usr of [USR_FLEX, USR_COM]) {
    // A exportação da carteira inteira é evento interno e fica sem
    // organização: o laço de cima não a alcança (tarefa 7.9).
    db.run('DELETE FROM audit_log WHERE ator_user_id = ?', [usr]);
    db.run('DELETE FROM sessions WHERE user_id = ?', [usr]);
    db.run('DELETE FROM memberships WHERE user_id = ?', [usr]);
    db.run('DELETE FROM users WHERE id = ?', [usr]);
  }
}

function criarMassa() {
  limpar();

  for (const [org, razao, fantasia, cnpj] of [
    [ORG, 'Verificação 7.8 Leilões Ltda', 'Verificação 7.8', '78033444000182'],
    [ORG2, 'Agulha 7.8 Leilões Ltda', 'Agulha 7.8', '78033444000183'],
  ]) {
    db.run(
      `INSERT INTO organizations (id, razao_social, nome_fantasia, cnpj, status, status_em,
                                  cliente_desde, criado_em, atualizado_em)
       VALUES (?, ?, ?, ?, 'PROSPECT', ?, ?, ?, ?)`,
      // `status_em` nasce no passado: o gatilho de `012` exige que cada
      // transição tenha data posterior à anterior, e as transições da massa
      // estão sessenta dias atrás.
      [org, razao, fantasia, cnpj, instante(-60), instante(-60), ts, ts],
    );
    // O estado anda por transição, como o gatilho de `012` exige.
    for (const [de, para, quando] of [
      ['PROSPECT', 'EM_IMPLANTACAO', instante(-59)],
      ['EM_IMPLANTACAO', 'ATIVO', instante(-50)],
    ]) {
      db.run(
        `INSERT INTO organization_status_transicoes
           (id, organization_id, de, para, ator_user_id, ator_nome, origem_area,
            ocorrido_em, criado_em)
         VALUES (?, ?, ?, ?, NULL, 'Verificação', 'SISTEMA', ?, ?)`,
        [`ost_${org}_${para}`, org, de, para, quando, ts],
      );
      db.run('UPDATE organizations SET status = ?, status_em = ? WHERE id = ?', [para, quando, org]);
    }
  }

  // A agulha encerra: é o que dá linha ao relatório de churn sem depender do
  // ciclo de contrato. A mensalidade encerrada dela é zero, e zero é o que o
  // banco tem — o relatório não inventa valor para preencher coluna.
  db.run(
    `INSERT INTO organization_status_transicoes
       (id, organization_id, de, para, motivo, ator_user_id, ator_nome, origem_area,
        ocorrido_em, criado_em)
     VALUES (?, ?, 'ATIVO', 'ENCERRADO', 'Encerrado para a verificação da tarefa 7.8',
             NULL, 'Verificação', 'SISTEMA', ?, ?)`,
    [`ost_${ORG2}_ENCERRADO`, ORG2, ENCERRADO_EM, ts],
  );
  // O mesmo instante nas duas escritas: o gatilho de `012` casa
  // `ocorrido_em` com `status_em` e dois `instante(-10)` diferem em
  // milissegundos.
  db.run("UPDATE organizations SET status = 'ENCERRADO', status_em = ? WHERE id = ?", [
    ENCERRADO_EM,
    ORG2,
  ]);

  db.run(
    `INSERT INTO users (id, escopo, nome, email, senha_hash, email_confirmado_em,
                        criado_em, atualizado_em)
     VALUES (?, 'FLEX', 'Caio Master', 'verif78@flex.test', 'nao-usada', ?, ?, ?),
            (?, 'FLEX', 'Lia Comercial', 'verif78com@flex.test', 'nao-usada', ?, ?, ?)`,
    [USR_FLEX, ts, ts, ts, USR_COM, ts, ts, ts],
  );
  db.run(
    `INSERT INTO memberships (id, user_id, organization_id, role_id, principal,
                              criado_em, atualizado_em)
     VALUES (?, ?, NULL, 'rol_admin_master', 1, ?, ?),
            (?, ?, NULL, 'rol_comercial', 1, ?, ?)`,
    [`mem_${USR_FLEX}`, USR_FLEX, ts, ts, `mem_${USR_COM}`, USR_COM, ts, ts],
  );

  // Responsável comercial vigente da primeira empresa.
  db.run(
    `INSERT INTO leads (id, organization_id, protocolo, status, status_em, enviado_em,
                        razao_social, cnpj, criado_em, atualizado_em)
     VALUES ('led_verif78', ?, 'FX-VERIF78', 'GANHO', ?, ?, 'Verificação 7.8 Leilões Ltda',
             '78033444000182', ?, ?)`,
    [ORG, ts, ts, ts, ts],
  );
  db.run(
    `INSERT INTO lead_atribuicoes
       (id, organization_id, lead_id, responsavel_user_id, responsavel_nome, atribuida_em,
        criado_em, atualizado_em)
     VALUES ('atr_verif78', ?, 'led_verif78', ?, 'Lia Comercial', ?, ?, ?)`,
    [ORG, USR_COM, ts, ts, ts],
  );

  // Fatura vencida: nasce RASCUNHO, ganha item, abre e vence.
  db.run(
    `INSERT INTO invoices
       (id, organization_id, subscription_id, numero, competencia, status, status_em,
        vencimento_em, valor_total_centavos, valor_pago_centavos, criado_em, atualizado_em)
     VALUES ('inv_verif78', ?, NULL, 'VERIF78-0001', ?, 'RASCUNHO', ?, ?, 0, 0, ?, ?)`,
    [ORG, hoje.slice(0, 7), ts, dia(-9), ts, ts],
  );
  db.run(
    `INSERT INTO invoice_itens
       (id, organization_id, invoice_id, ordem, descricao, tipo_receita, quantidade,
        valor_unitario_centavos, criado_em)
     VALUES ('inv_verif78_i1', ?, 'inv_verif78', 1, 'Mensalidade da verificação',
             'MENSALIDADE', 1, 123400, ?)`,
    [ORG, ts],
  );
  // Cada mudança de estado tem data posterior à anterior, como o gatilho de
  // `021` exige: dois `ts` iguais seriam a fatura voltando no tempo.
  const abertaEm = new Date(Date.now() + 1000).toISOString();
  const vencidaEm = new Date(Date.now() + 2000).toISOString();
  db.run(
    `UPDATE invoices SET status = 'ABERTA', status_em = ?, aberta_em = ?,
            valor_total_centavos = 123400, atualizado_em = ? WHERE id = 'inv_verif78'`,
    [abertaEm, ts, ts],
  );
  db.run(
    `UPDATE invoices SET status = 'VENCIDA', status_em = ?, atualizado_em = ?
      WHERE id = 'inv_verif78'`,
    [vencidaEm, ts],
  );

  // Implantação concluída, com um item pendente e um concluído.
  db.run(
    `INSERT INTO implantacoes
       (id, organization_id, estado, responsavel_user_id, iniciada_em, concluida_em,
        criado_em, atualizado_em)
     VALUES ('imp_verif78', ?, 'CONCLUIDA', ?, ?, ?, ?, ?)`,
    [ORG, USR_FLEX, instante(-40), instante(-20), ts, ts],
  );
  db.run(
    `INSERT INTO implantacao_itens
       (id, organization_id, implantacao_id, titulo, responsavel, concluido_em,
        concluido_por_user_id, criado_em, atualizado_em)
     VALUES ('iti_verif78_1', ?, 'imp_verif78', 'Treinamento da equipe', 'FLEX', ?, ?, ?, ?),
            ('iti_verif78_2', ?, 'imp_verif78', 'Carga de acervo', 'CLIENTE', NULL, NULL, ?, ?)`,
    [ORG, instante(-21), USR_FLEX, ts, ts, ORG, ts, ts],
  );

  // Chamado respondido e fechado.
  db.run(
    `INSERT INTO tickets
       (id, organization_id, codigo, categoria, assunto, descricao, prioridade, status,
        responsavel_user_id, aberto_em, primeira_resposta_em, fechado_em, atualizado_em)
     VALUES ('tk_verif78', ?, 'TK-VERIF78', 'TECNICO', 'Lances lentos no leilão de teste',
             'Os lances levaram oito segundos para confirmar durante a verificação.',
             'ALTA', 'FECHADO', ?, ?, ?, ?, ?)`,
    [ORG, USR_FLEX, instante(-5), instante(-4), instante(-3), ts],
  );

  // Infraestrutura faturada pela Flex, com custo nos recursos.
  db.run(
    `INSERT INTO infrastructures
       (id, organization_id, provedor, responsabilidade_financeira, vigencia_inicio,
        criado_em, atualizado_em)
     VALUES ('inf_verif78', ?, 'AWS', 'FATURADO_FLEX', ?, ?, ?)`,
    [ORG, dia(-50), ts, ts],
  );
  db.run(
    `INSERT INTO environments
       (id, organization_id, infrastructure_id, nome, tipo, status, provedor, regiao,
        versao_sistema, responsavel_user_id, criado_em, atualizado_em)
     VALUES ('env_verif78', ?, 'inf_verif78', 'Produção da verificação', 'PRODUCAO', 'ATIVO',
             'AWS', 'sa-east-1', '2.0.0', ?, ?, ?)`,
    [ORG, USR_FLEX, ts, ts],
  );
  db.run(
    `INSERT INTO resources
       (id, organization_id, environment_id, tipo, rotulo, unidade, quantidade_contratada,
        custo_mensal_centavos, criado_em, atualizado_em)
     VALUES ('rsc_verif78', ?, 'env_verif78', 'VCPU', 'vCPU da aplicação', 'vCPU', 8, 98700, ?, ?)`,
    [ORG, ts, ts],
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

function cookiesDe(userId, escopo, org, area) {
  const { sessao, token } = criarSessao(db, { userId, escopo, organizationId: org }, new Date());
  return {
    sessao: token,
    csrf: {
      nome: nomeCookieCsrf(area, sessao.id),
      valor: gerarTokenCsrf(vinculoDe(area, sessao.id)),
    },
  };
}

const nav = await abrirNavegador(9401);
const aba = await novaAba(nav);
const problemas = [];

const LARGURAS = [
  ['1440', 1440, 1100, false],
  ['390', 390, 844, true],
  ['320', 320, 700, true],
];

/** Os oito relatórios, com uma palavra que só a tabela dele mostra. */
const RELATORIOS = [
  ['carteira', 'Carteira de clientes', 'Dias na carteira'],
  // Sem linha de propósito: assinatura exige contrato ATIVO, e o ciclo inteiro
  // (proposta aceita, apresentação, aceite do representante) está coberto pelos
  // testes de unidade. Aqui o que se verifica é o estado vazio honesto.
  ['receita-recorrente', 'Receita recorrente', null],
  ['implantacao', 'Implantação', 'Itens pendentes'],
  ['inadimplencia', 'Inadimplência', 'Saldo devedor'],
  ['churn', 'Churn', 'Mensalidade encerrada'],
  ['chamados', 'Chamados', 'Horas até responder'],
  ['infraestrutura', 'Infraestrutura', 'Custo mensal'],
  ['rentabilidade', 'Rentabilidade por cliente', 'Margem'],
];

const MEDIR = `(() => {
  const visivel = (el) => {
    const r = el.getBoundingClientRect();
    const s = getComputedStyle(el);
    return r.width > 0 && r.height > 0 && s.visibility !== 'hidden' && s.display !== 'none';
  };
  const texto = (el) => (el ? el.textContent.replace(/\\s+/g, ' ').trim() : '');
  const abas = [...document.querySelectorAll('nav[aria-label="Relatórios de gestão"] a, nav[aria-label="Relatórios de gestão"] span')]
    .filter(visivel);
  return JSON.stringify({
    titulo: texto(document.querySelector('main h1')),
    relatorio: texto(document.querySelector('main h2')),
    abas: abas.map(texto),
    desabilitadas: abas.filter((e) => e.tagName === 'SPAN').map(texto),
    atual: texto(document.querySelector('nav[aria-label="Relatórios de gestão"] [aria-current="page"]')),
    colunas: [...document.querySelectorAll('main table thead th')].map(texto),
    linhasTabela: document.querySelectorAll('main table tbody tr').length,
    cartoes: document.querySelectorAll('main ul.space-y-3 > li').length,
    resumo: [...document.querySelectorAll('main dl > div > dt')].map(texto),
    campos: [...document.querySelectorAll('main form [name]')].map((e) => e.name),
    semRotulo: [...document.querySelectorAll('main form input, main form select')]
      .filter((e) => e.type !== 'hidden' && !(e.labels && e.labels.length))
      .map((e) => e.name || e.type),
    texto: texto(document.querySelector('main')),
    // Só o conteúdo dos dados: o seletor de cliente lista a carteira
    // inteira, e procurar o nome no texto da página inteira acharia a opção do
    // filtro em vez da linha da tabela.
    textoDados: [...document.querySelectorAll('main table tbody, main ul.space-y-3')]
      .map(texto)
      .join(' '),
    // Exportação (tarefa 7.9): os links visíveis e o rótulo acessível de cada
    // um. Lista vazia é o estado de quem não tem \`relatorio.exportar\`.
    exportar: [...document.querySelectorAll('main a[href*="/admin/relatorios/exportar"]')]
      .filter(visivel)
      .map((e) => ({ href: e.getAttribute('href'), rotulo: e.getAttribute('aria-label') })),
  });
})()`;

try {
  const daFlex = cookiesDe(USR_FLEX, 'FLEX', null, 'PAINEL');
  await aba.cookie(NOME_COOKIE.FLEX, daFlex.sessao, '/admin');
  await aba.cookie(daFlex.csrf.nome, daFlex.csrf.valor, '/');

  // -------------------------------------------------------------------------
  // 1. Os oito relatórios, em 1440 px
  // -------------------------------------------------------------------------
  await aba.tamanho(1440, 1100, false);
  // O relatório sem linha nesta massa só fica vazio na base inteira quando a
  // base não tem assinatura nenhuma. A de desenvolvimento pode ter (a Alfa tem
  // contrato ativo): aí o vazio honesto é conferido no recorte desta massa.
  const baseTemAssinatura = db.one('SELECT COUNT(*) AS n FROM subscriptions').n > 0;
  for (const [chave, titulo, colunaPropria] of RELATORIOS) {
    const recortar = colunaPropria === null && baseTemAssinatura;
    await aba.ir(
      `${BASE}/admin/relatorios?relatorio=${chave}${recortar ? `&cliente=${ORG}` : ''}`,
      1800,
    );
    const m = JSON.parse(await aba.avaliar(MEDIR));
    const rolagem = await aba.avaliar('document.documentElement.scrollWidth');
    const janela = await aba.avaliar('window.innerWidth');

    if (m.relatorio !== titulo) {
      problemas.push(`${chave}: o título do relatório é "${m.relatorio}", esperado "${titulo}"`);
    }
    if (m.atual !== titulo) {
      problemas.push(`${chave}: a aba marcada como atual é "${m.atual}"`);
    }
    if (m.abas.length !== 8) {
      problemas.push(`${chave}: a faixa tem ${m.abas.length} relatórios, esperado 8`);
    }
    if (colunaPropria === null) {
      // Relatório sem linha nesta massa: o que se cobra é a tela dizer que não
      // há nada, e não uma tabela vazia com cabeçalho.
      const vazio = recortar ? 'Nenhuma linha neste recorte' : 'Nada a mostrar';
      if (!m.texto.includes(vazio)) {
        problemas.push(`${chave}: sem linha, a tela não diz que não há nada a mostrar`);
      }
      if (m.linhasTabela > 0) {
        problemas.push(`${chave}: a tabela desenhou ${m.linhasTabela} linha(s) sem dado`);
      }
    } else {
      if (!m.colunas.includes(colunaPropria)) {
        problemas.push(
          `${chave}: a tabela não tem a coluna "${colunaPropria}" (tem ${m.colunas.join(', ')})`,
        );
      }
      if (m.linhasTabela < 1) {
        problemas.push(`${chave}: a tabela não tem linha nenhuma com a massa da verificação`);
      }
      if (m.resumo.length < 1) {
        problemas.push(`${chave}: o relatório não trouxe número de resumo`);
      }
    }
    if (m.semRotulo.length > 0) {
      problemas.push(`${chave}: campo sem rótulo amarrado: ${m.semRotulo.join(', ')}`);
    }
    if (rolagem > janela + 1) {
      problemas.push(`${chave}: a página rola na horizontal (${rolagem} > ${janela})`);
    }
    const arquivo = await aba.capturar(`${DESTINO}/7-8-relatorio-${chave}-1440.png`, true);
    console.log(
      `7-8-relatorio-${chave}-1440 | linhas=${m.linhasTabela} | ` +
        `colunas=${m.colunas.length} | largura=${rolagem}/${janela} | ${arquivo}`,
    );
  }

  // -------------------------------------------------------------------------
  // 2. O recorte viaja na troca de aba, e o status não
  // -------------------------------------------------------------------------
  await aba.ir(
    `${BASE}/admin/relatorios?relatorio=carteira&de=${dia(-70)}&cliente=${ORG}&status=ATIVO`,
    1800,
  );
  const href = await aba.avaliar(`(() => {
    const a = [...document.querySelectorAll('nav[aria-label="Relatórios de gestão"] a')]
      .find((e) => e.textContent.includes('Inadimplência'));
    return a ? a.getAttribute('href') : 'nao-encontrada';
  })()`);
  if (!String(href).includes(`de=${dia(-70)}`) || !String(href).includes(`cliente=${ORG}`)) {
    problemas.push(`troca de aba: o recorte não viajou no link (${href})`);
  }
  if (String(href).includes('status=')) {
    problemas.push(`troca de aba: o status de outro relatório viajou no link (${href})`);
  }

  // -------------------------------------------------------------------------
  // 3. O filtro de cliente recorta: a agulha desaparece
  // -------------------------------------------------------------------------
  await aba.ir(`${BASE}/admin/relatorios?relatorio=carteira`, 1800);
  const semFiltro = JSON.parse(await aba.avaliar(MEDIR));
  if (!semFiltro.textoDados.includes('Agulha 7.8')) {
    problemas.push('filtro: a segunda empresa não aparece na carteira sem recorte');
  }
  await aba.ir(`${BASE}/admin/relatorios?relatorio=carteira&cliente=${ORG}`, 1800);
  const comFiltro = JSON.parse(await aba.avaliar(MEDIR));
  if (comFiltro.textoDados.includes('Agulha 7.8')) {
    problemas.push('filtro: a empresa de fora do recorte continuou na tabela');
  }
  if (!comFiltro.textoDados.includes('Verificação 7.8')) {
    problemas.push('filtro: a empresa escolhida saiu da tabela');
  }
  const capturaFiltro = await aba.capturar(`${DESTINO}/7-8-relatorio-filtrado-1440.png`, true);
  console.log(`7-8-relatorio-filtrado-1440 | ${capturaFiltro}`);

  // -------------------------------------------------------------------------
  // 4. Recorte sem resultado: estado vazio com saída
  // -------------------------------------------------------------------------
  await aba.ir(
    `${BASE}/admin/relatorios?relatorio=inadimplencia&de=2019-01-01&ate=2019-01-31`,
    1800,
  );
  const vazio = JSON.parse(await aba.avaliar(MEDIR));
  if (!vazio.texto.includes('Nenhuma linha neste recorte')) {
    problemas.push('vazio: o recorte sem resultado não diz que está vazio');
  }
  if (!vazio.texto.includes('Ver sem recorte')) {
    problemas.push('vazio: o estado vazio não oferece saída do recorte');
  }
  const capturaVazio = await aba.capturar(`${DESTINO}/7-8-relatorio-vazio-1440.png`, true);
  console.log(`7-8-relatorio-vazio-1440 | ${capturaVazio}`);

  // -------------------------------------------------------------------------
  // 5. Exportação (tarefa 7.9): o controle, o recorte no link e os bytes
  // -------------------------------------------------------------------------
  const RECORTE = `de=${dia(-70)}&cliente=${ORG}&status=ATIVO`;
  await aba.ir(`${BASE}/admin/relatorios?relatorio=carteira&${RECORTE}`, 1800);
  const comExportar = JSON.parse(await aba.avaliar(MEDIR));
  if (comExportar.exportar.length !== 2) {
    problemas.push(
      `exportação: o master vê ${comExportar.exportar.length} formato(s), esperado 2 (CSV e XLSX)`,
    );
  }
  for (const link of comExportar.exportar) {
    if (!link.rotulo) {
      problemas.push(`exportação: link sem rótulo acessível (${link.href})`);
    }
    // O arquivo tem de ser do recorte que está na tela; sem isto a planilha
    // sai da carteira inteira e o número não bate com o que a pessoa viu.
    for (const pedaco of [`cliente=${ORG}`, 'status=ATIVO', `de=${dia(-70)}`]) {
      if (!String(link.href).includes(pedaco)) {
        problemas.push(`exportação: o link não leva "${pedaco}" (${link.href})`);
      }
    }
  }
  if (!comExportar.texto.includes('fica na auditoria')) {
    problemas.push('exportação: a tela não diz que a saída fica registrada na auditoria');
  }
  const capturaExportar = await aba.capturar(`${DESTINO}/7-9-exportar-1440.png`, true);
  console.log(`7-9-exportar-1440 | links=${comExportar.exportar.length} | ${capturaExportar}`);

  // Os bytes: a rota entrega anexo, do tipo certo, com o recorte escrito
  // dentro. `fetch` da própria página leva o cookie de sessão.
  const BAIXAR = (url) => `(async () => {
    const r = await fetch(${JSON.stringify(url)}, { redirect: 'follow' });
    const b = await r.arrayBuffer();
    const bytes = new Uint8Array(b);
    let inicio = '';
    for (let i = 0; i < Math.min(bytes.length, 4000); i += 1) {
      inicio += String.fromCharCode(bytes[i]);
    }
    return JSON.stringify({
      status: r.status,
      url: r.url,
      tipo: r.headers.get('content-type'),
      disposicao: r.headers.get('content-disposition'),
      cache: r.headers.get('cache-control'),
      tamanho: bytes.length,
      inicio,
    });
  })()`;

  const csv = JSON.parse(
    await aba.avaliar(
      BAIXAR(`/admin/relatorios/exportar?relatorio=carteira&formato=csv&${RECORTE}`),
    ),
  );
  if (csv.status !== 200) problemas.push(`exportação CSV: status ${csv.status}`);
  if (!String(csv.tipo).includes('text/csv')) {
    problemas.push(`exportação CSV: content-type "${csv.tipo}"`);
  }
  if (!String(csv.disposicao).includes('attachment')) {
    problemas.push(`exportação CSV: content-disposition "${csv.disposicao}"`);
  }
  if (!String(csv.disposicao).includes('relatorio-carteira-')) {
    problemas.push(`exportação CSV: o nome do arquivo não diz o relatório (${csv.disposicao})`);
  }
  if (!String(csv.cache).includes('no-store')) {
    problemas.push(`exportação CSV: cache-control "${csv.cache}" permite guardar a planilha`);
  }
  if (!csv.inicio.includes('Recorte')) {
    problemas.push('exportação CSV: o recorte não viajou dentro do arquivo');
  }
  if (!csv.inicio.includes('Verifica')) {
    problemas.push('exportação CSV: a empresa do recorte não está no arquivo');
  }
  console.log(`7-9-exportar-csv | ${csv.tamanho} bytes | ${csv.disposicao}`);

  const xlsx = JSON.parse(
    await aba.avaliar(
      BAIXAR(`/admin/relatorios/exportar?relatorio=carteira&formato=xlsx&${RECORTE}`),
    ),
  );
  if (xlsx.status !== 200) problemas.push(`exportação XLSX: status ${xlsx.status}`);
  if (!xlsx.inicio.startsWith('PK')) {
    problemas.push('exportação XLSX: o arquivo não começa com a assinatura de ZIP');
  }
  if (!String(xlsx.disposicao).includes('.xlsx')) {
    problemas.push(`exportação XLSX: content-disposition "${xlsx.disposicao}"`);
  }
  console.log(`7-9-exportar-xlsx | ${xlsx.tamanho} bytes | ${xlsx.disposicao}`);

  // Link velho ou URL mexida: volta para a tela com aviso, não erro de servidor.
  await aba.ir(`${BASE}/admin/relatorios/exportar?relatorio=carteira&formato=pdf`, 1800);
  const invalido = JSON.parse(await aba.avaliar(MEDIR));
  if (!invalido.texto.includes('A exportação não foi feita')) {
    problemas.push('exportação: formato inválido não voltou para a tela com aviso');
  }
  const capturaAviso = await aba.capturar(`${DESTINO}/7-9-exportar-aviso-1440.png`, true);
  console.log(`7-9-exportar-aviso-1440 | ${capturaAviso}`);

  // -------------------------------------------------------------------------
  // 5. Celular e tela estreita: cartões, sem rolagem horizontal
  // -------------------------------------------------------------------------
  for (const [rotuloLargura, largura, altura, celular] of LARGURAS.slice(1)) {
    await aba.tamanho(largura, altura, celular);
    for (const chave of ['carteira', 'inadimplencia']) {
      await aba.ir(`${BASE}/admin/relatorios?relatorio=${chave}`, 1800);
      const m = JSON.parse(await aba.avaliar(MEDIR));
      const rolagem = await aba.avaliar('document.documentElement.scrollWidth');
      const janela = await aba.avaliar('window.innerWidth');
      if (rolagem > janela + 1) {
        problemas.push(
          `${chave} em ${rotuloLargura} px: a página rola na horizontal (${rolagem} > ${janela})`,
        );
      }
      if (m.cartoes < 1) {
        problemas.push(`${chave} em ${rotuloLargura} px: a lista de cartões está vazia`);
      }
      if (m.semRotulo.length > 0) {
        problemas.push(
          `${chave} em ${rotuloLargura} px: campo sem rótulo: ${m.semRotulo.join(', ')}`,
        );
      }
      const arquivo = await aba.capturar(
        `${DESTINO}/7-8-relatorio-${chave}-${rotuloLargura}.png`,
        true,
      );
      console.log(
        `7-8-relatorio-${chave}-${rotuloLargura} | cartões=${m.cartoes} | ` +
          `largura=${rolagem}/${janela} | ${arquivo}`,
      );
    }
  }

  // -------------------------------------------------------------------------
  // 6. Perfil sem financeiro.ler: o relatório de dinheiro não abre
  // -------------------------------------------------------------------------
  await aba.tamanho(1440, 1100, false);
  const doComercial = cookiesDe(USR_COM, 'FLEX', null, 'PAINEL');
  await aba.cookie(NOME_COOKIE.FLEX, doComercial.sessao, '/admin');
  await aba.cookie(doComercial.csrf.nome, doComercial.csrf.valor, '/');

  await aba.ir(`${BASE}/admin/relatorios?relatorio=inadimplencia`, 1800);
  const comercial = JSON.parse(await aba.avaliar(MEDIR));
  if (comercial.relatorio === 'Inadimplência') {
    problemas.push('permissão: o comercial abriu o relatório de inadimplência');
  }
  if (!comercial.texto.includes('financeiro.ler')) {
    problemas.push('permissão: a tela não diz qual permissão falta ao comercial');
  }
  if (comercial.desabilitadas.length < 1) {
    problemas.push('permissão: nenhum relatório aparece desabilitado para o comercial');
  }
  if (!comercial.textoDados.includes('Verificação 7.8')) {
    problemas.push('permissão: o comercial não recebeu o relatório que o perfil dele permite');
  }
  const capturaPermissao = await aba.capturar(
    `${DESTINO}/7-8-relatorio-sem-permissao-1440.png`,
    true,
  );
  console.log(`7-8-relatorio-sem-permissao-1440 | ${capturaPermissao}`);

  // -------------------------------------------------------------------------
  // 7. O comercial vê e não leva (tarefa 7.9)
  // -------------------------------------------------------------------------
  await aba.ir(`${BASE}/admin/relatorios?relatorio=carteira`, 1800);
  const carteiraDoComercial = JSON.parse(await aba.avaliar(MEDIR));
  if (carteiraDoComercial.relatorio !== 'Carteira de clientes') {
    problemas.push('exportação: o comercial não abriu a carteira, que o perfil dele permite');
  }
  if (carteiraDoComercial.exportar.length !== 0) {
    problemas.push(
      `exportação: o comercial recebeu ${carteiraDoComercial.exportar.length} link(s) de ` +
        'download sem ter relatorio.exportar',
    );
  }

  // E a URL na mão também não abre: a tela que esconde o botão não é guarda.
  await aba.ir(
    `${BASE}/admin/relatorios/exportar?relatorio=carteira&formato=csv`,
    1800,
  );
  const recusado = JSON.parse(await aba.avaliar(MEDIR));
  const urlFinal = await aba.avaliar('location.pathname + location.search');
  if (!String(urlFinal).startsWith('/admin/relatorios?')) {
    problemas.push(`exportação: a recusa não voltou para a tela de relatórios (${urlFinal})`);
  }
  if (!recusado.texto.includes('A exportação não foi feita')) {
    problemas.push('exportação: a recusa pela URL não explicou o que aconteceu');
  }
  if (recusado.texto.includes('relatorio.exportar')) {
    problemas.push('exportação: o aviso expôs o nome interno da permissão');
  }
  const capturaRecusa = await aba.capturar(`${DESTINO}/7-9-exportar-recusado-1440.png`, true);
  console.log(`7-9-exportar-recusado-1440 | ${urlFinal} | ${capturaRecusa}`);

  // E no celular o controle de quem pode cabe sem rolagem horizontal.
  const doMaster = cookiesDe(USR_FLEX, 'FLEX', null, 'PAINEL');
  await aba.cookie(NOME_COOKIE.FLEX, doMaster.sessao, '/admin');
  await aba.cookie(doMaster.csrf.nome, doMaster.csrf.valor, '/');
  for (const [rotuloLargura, largura, altura, celular] of LARGURAS.slice(1)) {
    await aba.tamanho(largura, altura, celular);
    await aba.ir(`${BASE}/admin/relatorios?relatorio=carteira`, 1800);
    const m = JSON.parse(await aba.avaliar(MEDIR));
    const rolagem = await aba.avaliar('document.documentElement.scrollWidth');
    const janela = await aba.avaliar('window.innerWidth');
    if (m.exportar.length !== 2) {
      problemas.push(
        `exportação em ${rotuloLargura} px: ${m.exportar.length} link(s) visível(is), esperado 2`,
      );
    }
    if (rolagem > janela + 1) {
      problemas.push(
        `exportação em ${rotuloLargura} px: a página rola na horizontal (${rolagem} > ${janela})`,
      );
    }
    const arquivo = await aba.capturar(`${DESTINO}/7-9-exportar-${rotuloLargura}.png`, true);
    console.log(
      `7-9-exportar-${rotuloLargura} | links=${m.exportar.length} | ` +
        `largura=${rolagem}/${janela} | ${arquivo}`,
    );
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
console.log('\nSem problemas: os oito relatórios, os filtros e a guarda por permissão verificados.');
