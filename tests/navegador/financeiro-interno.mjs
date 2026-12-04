/**
 * Verificação no navegador do financeiro interno do Painel — contas a receber
 * e cobrança avulsa (5.10), conciliação (5.11) e relatórios (5.12), seção 6.5.
 *
 *     CHROMIUM_BIN=<chromium> node tests/navegador/financeiro-interno.mjs
 *
 * Um comando, três larguras, três contas, mais a lista vazia e a emissão de
 * uma cobrança avulsa de verdade. **Falha** quando o console tem erro, quando
 * a página rola na horizontal, quando a tela oferece emitir cobrança a quem não
 * pode, quando os totais não fecham com a soma das linhas exibidas, quando o
 * valor extremo não aparece inteiro, ou quando algum link leva a rota que esta
 * fase não construiu.
 *
 * As três contas são os três desenhos possíveis:
 *
 *  1. **financeiro** — vê tudo e emite. É a conta que age;
 *  2. **só leitura** — tem `financeiro.ler` e não `financeiro.editar`: vê a
 *     lista e **não** vê o atalho de emitir;
 *  3. **sem financeiro** — perfil sem a permissão: a tela diz o que falta, e
 *     não mostra número nenhum.
 *
 * A massa é própria, criada e removida por este script. Ela cobre o pior caso:
 * razão social de 140 caracteres, fatura de R$ 9.999.999,99, as cinco situações
 * de cobrança, recorrente e avulsa, e uma empresa sem fatura nenhuma.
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
const DESTINO = process.argv[2] ?? 'docs/relatorios/capturas/fase-5';
const ROTA = '/admin/financeiro';
const ROTA_AVULSA = '/admin/financeiro/avulsa';
const ROTA_CONCILIACAO = '/admin/financeiro/conciliacao';
const ROTA_RELATORIOS = '/admin/financeiro/relatorios';
const ROTA_EXPORTAR = '/admin/financeiro/exportar';
const db = abrirBanco('var/flex-dev.sqlite');
const ts = new Date().toISOString();
const hoje = ts.slice(0, 10);

// ---------------------------------------------------------------------------
// Massa
// ---------------------------------------------------------------------------

/** 140 caracteres: muito além de qualquer razão social, e é o ponto de ruptura. */
const RAZAO_LONGA =
  'Companhia Nacional de Leilões Judiciais e Extrajudiciais do Litoral Norte Paranaense ' +
  'e Regiões Metropolitanas Associadas Ltda';

const EMPRESAS = [
  { id: 'org_verif510_a', razao: RAZAO_LONGA, cnpj: '51000111000181', cliente: true },
  { id: 'org_verif510_b', razao: 'Beta Leilões Verificação 5.10 Ltda', cnpj: '51000111000182', cliente: true },
  // Sem fatura nenhuma: é o que prova que o seletor de cliente do filtro só
  // oferece quem tem fatura, e que esta empresa ainda assim é faturável.
  { id: 'org_verif510_c', razao: 'Gama Leilões Verificação 5.10 Ltda', cnpj: '51000111000183', cliente: true },
  // Interessado, não cliente: não pode aparecer no seletor da avulsa.
  { id: 'org_verif510_d', razao: 'Delta Interessado Verificação 5.10 Ltda', cnpj: '51000111000184', cliente: false },
];

/**
 * Papel só de leitura do financeiro, criado por este script.
 *
 * Nenhum papel semeado serve: `FINANCEIRO` tem `financeiro.ler` **e**
 * `financeiro.editar`, e `COMERCIAL` e `SUPORTE` não têm nenhuma das duas. O
 * caso "vê a lista e não emite" é real — a seção 6.6 deixa a Flex editar
 * papéis — e sem este papel a tela nunca seria verificada nele. Ele é massa
 * deste script, e `limpar()` o remove.
 */
const PAPEL_SO_LEITURA = 'rol_verif510_leitura';

const CONTAS = [
  { rotulo: 'financeiro', usuario: 'usr_verif510_f', nome: 'Fátima Financeiro', papel: 'rol_financeiro', le: true, emite: true, relata: true },
  // Tem `financeiro.ler` e **não** `relatorio.ler`: é a conta que prova que o
  // relatório exige as duas permissões, e não só a do financeiro.
  { rotulo: 'so-leitura', usuario: 'usr_verif510_l', nome: 'Lúcia Leitura', papel: PAPEL_SO_LEITURA, le: true, emite: false, relata: false },
  { rotulo: 'sem-financeiro', usuario: 'usr_verif510_s', nome: 'Sara Suporte', papel: 'rol_suporte', le: false, emite: false, relata: false },
];

/** R$ 9.999.999,99: o maior valor que uma linha da tabela tem de caber. */
const VALOR_EXTREMO = 999_999_999;
const VALOR_EXTREMO_FORMATADO = 'R$ 9.999.999,99';

const FATURAS = [
  {
    id: 'inv_verif510_1',
    org: 'org_verif510_a',
    numero: 'VF-2026-900001',
    competencia: hoje.slice(0, 7),
    vencimento: hoje,
    destino: 'ABERTA',
    itens: [{ d: 'Mensalidade da plataforma', t: 'MENSALIDADE', q: 1, v: 250_000 }],
  },
  {
    id: 'inv_verif510_2',
    org: 'org_verif510_a',
    numero: 'VF-2026-900002',
    competencia: hoje.slice(0, 7),
    vencimento: '2026-01-10',
    destino: 'ABERTA',
    // Parcial e atrasada: o caso em que a situação é "parcial" e o atraso
    // aparece ao lado, e não dentro da etiqueta.
    itens: [{ d: 'Implantação em etapas', t: 'IMPLANTACAO', q: 1, v: 500_000 }],
    pagamentos: [{ v: 200_000, s: 'PARCIAL' }],
  },
  {
    id: 'inv_verif510_3',
    org: 'org_verif510_a',
    numero: 'VF-2026-900003',
    competencia: '2026-01',
    vencimento: '2026-01-20',
    destino: 'ABERTA',
    itens: [{ d: 'Serviço adicional sem pagamento', t: 'SERVICO_ADICIONAL', q: 1, v: 90_000 }],
  },
  {
    id: 'inv_verif510_4',
    org: 'org_verif510_b',
    numero: 'VF-2026-900004',
    competencia: hoje.slice(0, 7),
    vencimento: '2026-02-10',
    destino: 'PAGA',
    // O valor extremo, e com dois itens: também prova que o total cobrado não
    // é multiplicado pelo número de itens.
    itens: [
      { d: 'Integração de sistema legado do tribunal', t: 'INTEGRACAO', q: 1, v: VALOR_EXTREMO - 1 },
      { d: 'Taxa de ativação', t: 'OUTRO', q: 1, v: 1 },
    ],
    pagamentos: [{ v: VALOR_EXTREMO, s: 'RECEBIDO' }],
  },
  {
    id: 'inv_verif510_5',
    org: 'org_verif510_b',
    numero: 'VF-2026-900005',
    competencia: '2026-02',
    vencimento: '2026-02-20',
    destino: 'ESTORNADA',
    itens: [{ d: 'Multa devolvida', t: 'MULTA_OU_JUROS', q: 1, v: 40_000 }],
    pagamentos: [{ v: 40_000, s: 'RECEBIDO' }],
  },
];

function limpar() {
  for (const e of EMPRESAS) {
    // A trilha não é apagada: `audit_log` é append-only (lib/auditoria.ts), e a
    // chave estrangeira da organização é ON DELETE SET NULL.
    //
    // A fatura sai **primeiro**, e o pagamento vai com ela por cascade: o
    // esquema recusa apagar pagamento recebido de fatura que existe
    // (`trg_payments_nao_apaga` — desfazer é estorno, não exclusão), e só deixa
    // passar o cascade, quando o pai já não está lá. Apagar o pagamento antes
    // da fatura é exatamente o que o gatilho barra.
    db.run('DELETE FROM invoices WHERE organization_id = ?', [e.id]);
    db.run('DELETE FROM cobranca_tentativas WHERE organization_id = ?', [e.id]);
    db.run('DELETE FROM payments WHERE organization_id = ?', [e.id]);
    db.run('DELETE FROM invoice_itens WHERE organization_id = ?', [e.id]);
    db.run('DELETE FROM organizations WHERE id = ?', [e.id]);
  }
  for (const c of CONTAS) {
    db.run('DELETE FROM sessions WHERE user_id = ?', [c.usuario]);
    db.run('DELETE FROM memberships WHERE user_id = ?', [c.usuario]);
    db.run('DELETE FROM users WHERE id = ?', [c.usuario]);
  }
  db.run('DELETE FROM rate_limit_eventos WHERE chave LIKE ?', ['usr_verif510%']);
  // O papel de massa sai por último: `role_permissions` cai por cascade.
  db.run('DELETE FROM roles WHERE id = ?', [PAPEL_SO_LEITURA]);
}

/** Semeia a fatura pelo caminho que os gatilhos do esquema permitem. */
function semear(f) {
  let passo = 0;
  const base = Date.parse(ts);
  const proximo = () => new Date(base + (passo += 1000)).toISOString();

  db.run(
    `INSERT INTO invoices (id, organization_id, subscription_id, numero, competencia,
                           status, status_em, vencimento_em, valor_total_centavos,
                           valor_pago_centavos, criado_em, atualizado_em)
     VALUES (?, ?, NULL, ?, ?, 'RASCUNHO', ?, ?, 0, 0, ?, ?)`,
    [f.id, f.org, f.numero, f.competencia, proximo(), f.vencimento, ts, ts],
  );

  let total = 0;
  f.itens.forEach((item, i) => {
    total += item.q * item.v;
    db.run(
      `INSERT INTO invoice_itens (id, organization_id, invoice_id, ordem, descricao,
                                  tipo_receita, quantidade, valor_unitario_centavos, criado_em)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [`${f.id}_i${i}`, f.org, f.id, i + 1, item.d, item.t, item.q, item.v, ts],
    );
  });

  db.run(
    `UPDATE invoices SET status = 'ABERTA', status_em = ?, aberta_em = ?,
            valor_total_centavos = ?, atualizado_em = ? WHERE id = ?`,
    [proximo(), ts, total, ts, f.id],
  );

  let pago = 0;
  (f.pagamentos ?? []).forEach((p, i) => {
    db.run(
      `INSERT INTO payments (id, organization_id, invoice_id, status, valor_centavos, meio,
                             origem, justificativa, registrado_por_user_id, recebido_em,
                             criado_em, atualizado_em)
       VALUES (?, ?, ?, ?, ?, 'TRANSFERENCIA', 'MANUAL',
               'Massa da verificacao de tela da tarefa 5.10', ?, ?, ?, ?)`,
      [`${f.id}_p${i}`, f.org, f.id, p.s, p.v, CONTAS[0].usuario, ts, ts, ts],
    );
    pago += p.v;
    db.run('UPDATE invoices SET valor_pago_centavos = ?, atualizado_em = ? WHERE id = ?', [
      pago,
      ts,
      f.id,
    ]);
  });

  if (f.destino === 'PAGA' || f.destino === 'ESTORNADA') {
    db.run(
      `UPDATE invoices SET status = 'PAGA', status_em = ?, pago_em = ?, atualizado_em = ?
        WHERE id = ?`,
      [proximo(), ts, ts, f.id],
    );
  }
  if (f.destino === 'ESTORNADA') {
    db.run(
      `UPDATE invoices SET status = 'ESTORNADA', status_em = ?, estornado_em = ?,
              estorno_motivo = 'Estorno da massa de verificacao', atualizado_em = ? WHERE id = ?`,
      [proximo(), ts, ts, f.id],
    );
  }
}

function criarMassa() {
  limpar();

  for (const e of EMPRESAS) {
    db.run(
      `INSERT INTO organizations (id, razao_social, nome_fantasia, cnpj, status, status_em,
                                  cliente_desde, criado_em, atualizado_em)
       VALUES (?, ?, ?, ?, 'PROSPECT', ?, ?, ?, ?)`,
      [e.id, e.razao, e.razao.slice(0, 40), e.cnpj, ts, e.cliente ? '2026-01-05' : null, ts, ts],
    );
  }

  db.run(
    `INSERT INTO roles (id, chave, nome, escopo, descricao)
     VALUES (?, 'VERIF510_SO_LEITURA', 'Financeiro (so leitura)', 'FLEX', ?)`,
    [
      PAPEL_SO_LEITURA,
      'Papel de massa da verificacao 5.10: le o financeiro e nao emite cobranca.',
    ],
  );
  db.run(
    `INSERT INTO role_permissions (role_id, permission_id)
     SELECT ?, id FROM permissions WHERE chave = 'financeiro.ler'`,
    [PAPEL_SO_LEITURA],
  );

  for (const c of CONTAS) {
    db.run(
      `INSERT INTO users (id, escopo, nome, email, senha_hash, email_confirmado_em,
                          ultimo_acesso_em, criado_em, atualizado_em)
       VALUES (?, 'FLEX', ?, ?, 'nao-usada', ?, ?, ?, ?)`,
      [c.usuario, c.nome, `verif510${c.rotulo}@flex.test`, ts, ts, ts, ts],
    );
    db.run(
      `INSERT INTO memberships (id, user_id, organization_id, role_id, principal,
                                criado_em, atualizado_em)
       VALUES (?, ?, NULL, ?, 1, ?, ?)`,
      [`mem_${c.usuario}`, c.usuario, c.papel, ts, ts],
    );
  }

  for (const f of FATURAS) semear(f);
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
 * Sessão e cofre de CSRF da conta.
 *
 * O cookie de CSRF entra aqui porque a tela de avulsa **grava**: em produção
 * ele é emitido no login, e uma sessão criada direto no banco nasce sem ele.
 */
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

const nav = await abrirNavegador(9385);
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
  // Transbordo real: elemento cujo conteúdo é mais largo que a própria caixa e
  // que não tem rolagem própria. É o que "conteúdo cortado" significa.
  const cortados = [...principal.querySelectorAll('td, th, dd, p, h1, h2, span')]
    .filter(visivel)
    .filter((el) => {
      const s = getComputedStyle(el);
      if (s.overflowX === 'auto' || s.overflowX === 'scroll') return false;
      // Truncagem declarada é decisão de desenho, não corte acidental: a célula
      // mostra as reticências e o título completo vai no \`title\`.
      if (s.textOverflow === 'ellipsis') return false;
      // Texto só para leitor de tela (\`sr-only\`) é 1 px de caixa com o texto
      // inteiro dentro, por construção — contá-lo como corte acusava a tela de
      // esconder justamente a legenda de acessibilidade que ela acrescenta.
      if (el.closest('.sr-only') || el.clientWidth <= 4) return false;
      return el.scrollWidth > el.clientWidth + 2;
    })
    .map((el) => el.tagName + ':' + texto(el).slice(0, 40));
  return JSON.stringify({
    h1: texto(principal.querySelector('h1')),
    tituloDaAba: document.title,
    secoes: [...principal.querySelectorAll('h2')].map(texto),
    campos: [...principal.querySelectorAll('input:not([type=hidden]), select, textarea')]
      .filter(visivel)
      .map((el) => el.getAttribute('name')),
    botoes: [...principal.querySelectorAll('button')].filter(visivel).map(texto),
    avisos: [...principal.querySelectorAll('[role=status], [role=alert]')].filter(visivel).map(texto),
    etiquetas: [...principal.querySelectorAll('span.rounded-full')].filter(visivel).map(texto),
    navegacao: [...document.querySelectorAll('nav a')].map(texto),
    links: [...principal.querySelectorAll('a')].map((a) => ({
      href: new URL(a.getAttribute('href'), location.origin).pathname,
      rotulo: texto(a),
    })),
    // Só o **primeiro** valor de cada célula de valor: o segundo é "quanto já
    // entrou", e somá-lo inflaria a conferência contra o total cobrado.
    valoresDaColuna: [...principal.querySelectorAll('table tbody tr td:last-child')]
      .map((td) => texto(td.querySelector('span > span')))
      .filter((t) => t.startsWith('R$')),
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
  '/admin/configuracoes/documentos',
  '/admin/login',
  ROTA,
  ROTA_AVULSA,
  ROTA_CONCILIACAO,
  ROTA_RELATORIOS,
  ROTA_EXPORTAR,
  // A tela da política (tarefa 5.14) ganhou atalho nas contas a receber: sem
  // ela aqui, o próprio atalho seria acusado de levar a rota inexistente.
  '/admin/financeiro/politica',
];

function escrever(seletor, valor) {
  return `(() => {
    const el = document.querySelector('main ' + ${JSON.stringify(seletor)});
    if (!el) return 'sem campo ' + ${JSON.stringify(seletor)};
    const proto = el instanceof HTMLSelectElement
      ? HTMLSelectElement.prototype
      : el instanceof HTMLTextAreaElement
        ? HTMLTextAreaElement.prototype
        : HTMLInputElement.prototype;
    Object.getOwnPropertyDescriptor(proto, 'value').set.call(el, ${JSON.stringify(valor)});
    el.dispatchEvent(new Event('input', { bubbles: true }));
    el.dispatchEvent(new Event('change', { bubbles: true }));
    return 'ok';
  })()`;
}

function clicar(rotulo) {
  return `(() => {
    const alvo = [...document.querySelectorAll('main button')]
      .find((b) => b.textContent.replace(/\\s+/g, ' ').trim().startsWith(${JSON.stringify(rotulo)}));
    if (!alvo) return 'sem botão ${rotulo}';
    alvo.click();
    return 'clicado';
  })()`;
}

const esperar = (ms) => new Promise((r) => setTimeout(r, ms));

/** "R$ 1.234,56" → 123456. Para conferir a soma do que a tela mostra. */
function centavosDe(texto) {
  const digitos = String(texto).replace(/[^\d]/g, '');
  return digitos === '' ? 0 : Number(digitos);
}

async function medir(nome, url) {
  await aba.ir(url, 1800);
  const rolagem = await aba.avaliar('document.documentElement.scrollWidth');
  const janela = await aba.avaliar('window.innerWidth');
  const m = JSON.parse(await aba.avaliar(MEDIR));
  const arquivo = await aba.capturar(`${DESTINO}/${nome}.png`, true);
  console.log(
    `${nome} | h1="${m.h1}" | campos=${m.campos.length} | largura=${rolagem}/${janela} | ${arquivo}`,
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
  // -------------------------------------------------------------------------
  // Relatórios financeiros (tarefa 5.12)
  // -------------------------------------------------------------------------
  //
  // Vem primeiro de propósito: a seção da conciliação, mais abaixo, quita a
  // fatura `VF-2026-900002` de verdade, e com ela quitada a inadimplência da
  // massa deixaria de ter a faixa de atraso mais velha para mostrar.
  //
  // O que esta seção **não** verifica é a aritmética da projeção com
  // assinatura ativa: criar assinatura exige contrato formalizado inteiro (três
  // gatilhos do esquema), e fabricá-lo aqui seria massa sem valor de prova. A
  // aritmética está trancada em `tests/financeiro-interno/relatorios.test.ts`,
  // com onze casos. Aqui o que importa é o oposto, e é mais fácil de errar: que
  // a tela **diga** que não há projeção, em vez de desenhar uma coluna de zeros
  // que se leria como "nada a receber".
  for (const conta of CONTAS) {
    const cookies = cookiesDe(conta);
    await aba.cookie(NOME_COOKIE.FLEX, cookies.sessao, '/admin');
    await aba.cookie(cookies.csrf.nome, cookies.csrf.valor, '/');

    for (const [rotulo, largura, altura, celular] of LARGURAS) {
      await aba.tamanho(largura, altura, celular);
      const nome = `5-12-relatorios-${conta.rotulo}-${rotulo}`;
      const m = await medir(nome, `${BASE}${ROTA_RELATORIOS}`);

      if (!conta.relata) {
        // `relatorio.ler` é exigida **além** de `financeiro.ler`: a conta de só
        // leitura tem a segunda e não a primeira, e é ela que prova a regra.
        if (!/não tem acesso aos relatórios financeiros/i.test(m.corpoTexto)) {
          problemas.push(`${nome}: a tela não diz que falta permissão para o relatório`);
        }
        if (/R\$/.test(m.corpoTexto)) {
          problemas.push(`${nome}: a tela mostra valor a quem não pode ver o relatório`);
        }
        continue;
      }

      if (m.h1 !== 'Relatórios financeiros') {
        problemas.push(`${nome}: a manchete é "${m.h1}" e deveria ser "Relatórios financeiros"`);
      }
      if (!m.tituloDaAba.includes('Relatórios')) {
        problemas.push(`${nome}: o título da aba não é o da tela ("${m.tituloDaAba}")`);
      }

      // As seções que a seção 6.5 pede, uma a uma.
      for (const secao of [
        'Por período',
        'Por cliente',
        'Por tipo de receita',
        'Por status',
        'Previsão de recebimento',
        'Inadimplência',
      ]) {
        if (!m.corpoTexto.includes(secao)) {
          problemas.push(`${nome}: falta a seção "${secao}"`);
        }
      }

      // Os quatro totais, todos de realizado.
      for (const total of ['Cobrado', 'Recebido', 'Em aberto', 'Vencido']) {
        if (!m.corpoTexto.includes(total)) {
          problemas.push(`${nome}: falta o total "${total}"`);
        }
      }

      // A projeção é rotulada e a regra está escrita na tela, não só no código.
      if (!/Projeção/.test(m.corpoTexto)) {
        problemas.push(`${nome}: a coluna de projeção não está rotulada`);
      }
      if (!/Como a projeção é calculada/.test(m.corpoTexto)) {
        problemas.push(`${nome}: a regra da projeção não está escrita na tela`);
      }
      if (!/Não é fatura/.test(m.corpoTexto)) {
        problemas.push(`${nome}: a tela não diz que a projeção não é fatura`);
      }
      // E nenhum total que una realizado com projeção.
      if (/Total (geral|previsto|esperado)/i.test(m.corpoTexto)) {
        problemas.push(`${nome}: a tela tem um total que soma faturado com projeção`);
      }

      // A previsão vazia e o valor extremo inteiro dependem só da massa deste
      // script, e a base de desenvolvimento pode ter outras empresas com
      // cobrança (a Alfa tem contrato ativo e fatura paga): os dois são
      // conferidos abaixo, no recorte da Beta, que é toda desta massa.

      // A inadimplência nomeia as quatro faixas de atraso.
      for (const faixa of ['Até 30 dias', 'De 31 a 60 dias', 'De 61 a 90 dias', 'Mais de 90 dias']) {
        if (!m.corpoTexto.includes(faixa)) {
          problemas.push(`${nome}: falta a faixa de atraso "${faixa}"`);
        }
      }

      // O pior caso de texto: a razão social de 140 caracteres cabe (truncada
      // com `title`, que `MEDIR` já aceita) sem rolar a página.

      // Toda tabela larga rola dentro do próprio contêiner. Sem isto, as
      // tabelas de seis colunas empurrariam a página em 320 px — o que `medir`
      // pegaria como rolagem horizontal, mas aqui a causa fica nomeada.
      const tabelasSemRolagem = JSON.parse(
        await aba.avaliar(`(() => {
          const fora = [];
          for (const t of document.querySelectorAll('main table')) {
            const pai = t.parentElement;
            const s = getComputedStyle(pai);
            if (s.overflowX !== 'auto' && s.overflowX !== 'scroll') {
              fora.push((t.querySelector('caption')?.textContent || 'sem legenda').slice(0, 40));
            }
          }
          return JSON.stringify(fora);
        })()`),
      );
      if (tabelasSemRolagem.length > 0) {
        problemas.push(
          `${nome}: tabela sem contêiner de rolagem própria: ${JSON.stringify(tabelasSemRolagem)}`,
        );
      }
    }
  }

  // Recorte da Beta, que é toda desta massa: sem assinatura, o vazio da
  // previsão é honesto (diz que não há contrato gerando ciclo, e não que o
  // valor é zero), e o valor extremo, de fatura PAGA, aparece inteiro no
  // recebido. Sem o recorte, outra empresa da base de desenvolvimento entra
  // na soma e nas duas medições.
  {
    const cookies = cookiesDe(CONTAS[0]);
    await aba.cookie(NOME_COOKIE.FLEX, cookies.sessao, '/admin');
    await aba.cookie(cookies.csrf.nome, cookies.csrf.valor, '/');
    for (const [rotulo, largura, altura, celular] of LARGURAS) {
      await aba.tamanho(largura, altura, celular);
      const nome = `5-12-relatorios-beta-${rotulo}`;
      const m = await medir(nome, `${BASE}${ROTA_RELATORIOS}?cliente=org_verif510_b`);
      if (!/nenhuma assinatura em estado que cobre/i.test(m.corpoTexto)) {
        problemas.push(`${nome}: a previsão não explica por que não há projeção`);
      }
      if (!m.corpoTexto.includes(VALOR_EXTREMO_FORMATADO)) {
        problemas.push(`${nome}: o valor extremo ${VALOR_EXTREMO_FORMATADO} não aparece inteiro`);
      }
    }
  }

  // O recorte funciona pela URL, e a tela diz em que base está.
  {
    const cookies = cookiesDe(CONTAS[0]);
    await aba.cookie(NOME_COOKIE.FLEX, cookies.sessao, '/admin');
    await aba.cookie(cookies.csrf.nome, cookies.csrf.valor, '/');
    await aba.tamanho(1440, 900, false);

    const porVencimento = await medir(
      '5-12-relatorios-base-vencimento-1440',
      `${BASE}${ROTA_RELATORIOS}?base=VENCIMENTO&de=2026-01&ate=2026-01`,
    );
    if (!/Período por vencimento/i.test(porVencimento.corpoTexto)) {
      problemas.push('recorte: a tela não diz que a base é vencimento');
    }
    // Janeiro de 2026 tem as duas faturas atrasadas da Alfa, e nenhuma da Beta
    // (que vence em fevereiro). A conferência é sobre as **tabelas**, e não
    // sobre o corpo inteiro: o seletor de cliente do filtro oferece toda
    // empresa que tem fatura, de propósito, e o nome da Beta está lá de
    // qualquer jeito — foi o que esta asserção confundiu na primeira escrita.
    const recorte = JSON.parse(
      await aba.avaliar(`(() => {
        const linhas = (legenda) => {
          const t = [...document.querySelectorAll('main table')].find((x) =>
            (x.querySelector('caption')?.textContent || '').includes(legenda),
          );
          if (!t) return null;
          return [...t.querySelectorAll('tbody tr th')].map((th) =>
            th.textContent.replace(/\\s+/g, ' ').trim(),
          );
        };
        return JSON.stringify({
          periodos: linhas('Receita por mês'),
          clientes: linhas('Receita por cliente'),
        });
      })()`),
    );
    if (JSON.stringify(recorte.periodos) !== JSON.stringify(['01/2026'])) {
      problemas.push(
        `recorte: a tabela de período deveria ter só 01/2026 e tem ${JSON.stringify(recorte.periodos)}`,
      );
    }
    if ((recorte.clientes ?? []).length !== 1) {
      problemas.push(
        `recorte: a tabela de cliente deveria ter só a Alfa e tem ${JSON.stringify(recorte.clientes)}`,
      );
    }

    const semResultado = await medir(
      '5-12-relatorios-recorte-vazio-1440',
      `${BASE}${ROTA_RELATORIOS}?de=2030-01&ate=2030-12`,
    );
    // O vazio de recorte, que não é o vazio de carteira: a massa tem faturas.
    if (!/Nenhuma fatura neste recorte/i.test(semResultado.corpoTexto)) {
      problemas.push('recorte vazio: a tela não distingue recorte vazio de carteira vazia');
    }
    if (/Ainda não há receita para relatar/i.test(semResultado.corpoTexto)) {
      problemas.push('recorte vazio: a tela afirma que nunca houve receita, e há');
    }
  }

  for (const conta of CONTAS) {
    const cookies = cookiesDe(conta);
    await aba.cookie(NOME_COOKIE.FLEX, cookies.sessao, '/admin');
    await aba.cookie(cookies.csrf.nome, cookies.csrf.valor, '/');

    for (const [rotulo, largura, altura, celular] of LARGURAS) {
      await aba.tamanho(largura, altura, celular);
      const nome = `5-10-contas-${conta.rotulo}-${rotulo}`;
      const m = await medir(nome, `${BASE}${ROTA}`);

      if (!m.tituloDaAba.includes('Financeiro')) {
        problemas.push(`${nome}: o título da aba não é o da tela ("${m.tituloDaAba}")`);
      }

      if (!conta.le) {
        // Sem a permissão: a tela diz o que falta e **nenhum número** aparece.
        if (!/não tem acesso ao financeiro/i.test(m.corpoTexto)) {
          problemas.push(`${nome}: a tela não diz que falta a permissão`);
        }
        if (/R\$/.test(m.corpoTexto)) {
          problemas.push(`${nome}: a tela mostra valor a quem não tem financeiro.ler`);
        }
        // No menu do redesign, "Financeiro" é o grupo (texto, não link) e o
        // item desta tela é "Contas a receber".
        if (m.navegacao.includes('Contas a receber')) {
          problemas.push(`${nome}: o menu oferece Contas a receber a quem não tem a permissão`);
        }
        continue;
      }

      if (m.h1 !== 'Contas a receber') {
        problemas.push(`${nome}: a manchete é "${m.h1}" e deveria ser "Contas a receber"`);
      }
      if (!m.navegacao.includes('Contas a receber')) {
        problemas.push(`${nome}: o menu não tem o item Contas a receber`);
      }

      // Os quatro totais e a composição por tipo.
      for (const rotuloTotal of ['Cobrado no recorte', 'Recebido', 'Em aberto', 'Vencido']) {
        if (!m.corpoTexto.includes(rotuloTotal)) {
          problemas.push(`${nome}: falta o total "${rotuloTotal}"`);
        }
      }
      if (!m.corpoTexto.includes('Receita por tipo')) {
        problemas.push(`${nome}: falta a composição da receita por tipo`);
      }

      // O pior caso de texto e de valor está na tela, e não cortado.
      if (!m.corpoTexto.includes(VALOR_EXTREMO_FORMATADO)) {
        problemas.push(`${nome}: o valor extremo ${VALOR_EXTREMO_FORMATADO} não aparece inteiro`);
      }

      // As cinco situações existem na massa e a faixa de abas as conta.
      for (const situacao of ['Recebido', 'Parcial', 'Vencido', 'Pendente', 'Estornado']) {
        if (!m.corpoTexto.includes(situacao)) {
          problemas.push(`${nome}: a situação "${situacao}" não aparece em lugar nenhum`);
        }
      }
      // Recorrente e avulsa, nomeadas.
      if (!m.corpoTexto.includes('Avulsa')) {
        problemas.push(`${nome}: a tela não distingue cobrança avulsa de recorrente`);
      }

      // O atalho de emitir só para quem emite.
      const temAtalho = m.links.some((l) => l.href === ROTA_AVULSA);
      if (conta.emite && !temAtalho) {
        problemas.push(`${nome}: quem tem financeiro.editar não vê o atalho de emitir`);
      }
      if (!conta.emite && temAtalho) {
        problemas.push(`${nome}: a tela oferece emitir cobrança a quem não tem financeiro.editar`);
      }

      // O atalho dos relatórios segue a mesma regra: quem não tem
      // `relatorio.ler` não vê o botão, em vez de chegar a uma tela de recusa.
      const temRelatorios = m.links.some((l) => l.href === ROTA_RELATORIOS);
      if (conta.relata && !temRelatorios) {
        problemas.push(`${nome}: quem tem relatorio.ler não vê o atalho dos relatórios`);
      }
      if (!conta.relata && temRelatorios) {
        problemas.push(`${nome}: a tela oferece relatórios a quem não tem relatorio.ler`);
      }

      // Os totais fecham com a soma das linhas exibidas (só no desktop, que é
      // onde a tabela existe).
      if (rotulo === '1440' && m.valoresDaColuna.length > 0) {
        const somaDasLinhas = m.valoresDaColuna.reduce((s, t) => s + centavosDe(t), 0);
        const cobrado = centavosDe(
          // A forma exata do dinheiro, com os dois centavos: `[\d.,]+` solto
          // engolia o "5 faturas" grudado no número e lia um valor a mais.
          /Cobrado no recorte\s*(R\$ [\d.]+,\d{2})/.exec(m.corpoTexto)?.[1] ?? '',
        );
        if (somaDasLinhas !== cobrado) {
          problemas.push(
            `${nome}: o total cobrado (${cobrado}) não fecha com a soma das linhas (${somaDasLinhas})`,
          );
        }
      }
    }

    // Recorte sem resultado: o vazio honesto, e não um zero sem explicação.
    if (conta.le) {
      await aba.tamanho(1440, 900, false);
      const vazio = await medir(
        `5-10-contas-${conta.rotulo}-vazio`,
        `${BASE}${ROTA}?busca=zzz-nada-encontra-isto`,
      );
      if (!/Nenhuma fatura neste recorte/i.test(vazio.corpoTexto)) {
        problemas.push(`${conta.rotulo}: o recorte vazio não diz que é o recorte que está vazio`);
      }
      if (/Nenhuma fatura foi emitida ainda/i.test(vazio.corpoTexto)) {
        problemas.push(`${conta.rotulo}: o recorte vazio afirma que não há fatura nenhuma`);
      }
    }

    // Filtro por cliente: só as faturas daquela empresa.
    if (conta.le) {
      const recorte = await medir(
        `5-10-contas-${conta.rotulo}-por-cliente`,
        `${BASE}${ROTA}?cliente=org_verif510_b`,
      );
      if (recorte.corpoTexto.includes('VF-2026-900001')) {
        problemas.push(`${conta.rotulo}: o recorte por cliente trouxe fatura de outra empresa`);
      }
      if (!recorte.corpoTexto.includes('VF-2026-900004')) {
        problemas.push(`${conta.rotulo}: o recorte por cliente não trouxe a fatura da empresa`);
      }
    }
  }

  // -------------------------------------------------------------------------
  // Cobrança avulsa
  // -------------------------------------------------------------------------

  // Quem não emite: a tela diz, e não há formulário.
  {
    const cookies = cookiesDe(CONTAS[1]);
    await aba.cookie(NOME_COOKIE.FLEX, cookies.sessao, '/admin');
    await aba.cookie(cookies.csrf.nome, cookies.csrf.valor, '/');
    await aba.tamanho(1440, 900, false);
    const m = await medir('5-10-avulsa-sem-permissao-1440', `${BASE}${ROTA_AVULSA}`);
    if (!/não emite cobrança/i.test(m.corpoTexto)) {
      problemas.push('avulsa: a tela não diz a quem falta a permissão de emitir');
    }
    if (m.campos.length > 0) {
      problemas.push('avulsa: o formulário aparece para quem não tem financeiro.editar');
    }
  }

  const cookiesFinanceiro = cookiesDe(CONTAS[0]);
  await aba.cookie(NOME_COOKIE.FLEX, cookiesFinanceiro.sessao, '/admin');
  await aba.cookie(cookiesFinanceiro.csrf.nome, cookiesFinanceiro.csrf.valor, '/');

  for (const [rotulo, largura, altura, celular] of LARGURAS) {
    await aba.tamanho(largura, altura, celular);
    const m = await medir(`5-10-avulsa-${rotulo}`, `${BASE}${ROTA_AVULSA}`);
    if (m.h1 !== 'Nova cobrança avulsa') {
      problemas.push(`avulsa (${rotulo}): a manchete é "${m.h1}"`);
    }
    for (const campo of ['organizacao', 'competencia', 'vencimento', 'item_descricao_0']) {
      if (!m.campos.includes(campo)) {
        problemas.push(`avulsa (${rotulo}): falta o campo "${campo}"`);
      }
    }
    if (!m.corpoTexto.includes('Total a cobrar')) {
      problemas.push(`avulsa (${rotulo}): a tela não mostra o total a cobrar`);
    }
    // Interessado não é oferecido: cadastro não é contratação.
    if (m.corpoTexto.includes('Delta Interessado')) {
      problemas.push(`avulsa (${rotulo}): o seletor oferece empresa que não é cliente`);
    }
    if (!m.corpoTexto.includes('Gama Leilões Verificação 5.10')) {
      problemas.push(`avulsa (${rotulo}): o seletor não oferece cliente sem fatura`);
    }
  }

  // A recusa, nomeando o campo: vencimento no passado.
  await aba.tamanho(1440, 900, false);
  await aba.ir(`${BASE}${ROTA_AVULSA}`, 1800);
  await aba.avaliar(escrever('#avulsa-cliente', 'org_verif510_c'));
  await aba.avaliar(escrever('#avulsa-vencimento', '2026-01-01'));
  await aba.avaliar(escrever('input[name="item_descricao_0"]', 'Serviço de verificação'));
  await aba.avaliar(escrever('select[name="item_tipo_0"]', 'SERVICO_ADICIONAL'));
  await aba.avaliar(escrever('input[name="item_valor_0"]', '1.250,00'));
  await aba.avaliar(clicar('Emitir cobrança'));
  await esperar(3500);

  const recusada = JSON.parse(await aba.avaliar(MEDIR));
  await aba.capturar(`${DESTINO}/5-10-avulsa-recusada-1440.png`, true);
  console.log(`5-10-avulsa-recusada | avisos=${JSON.stringify(recusada.avisos)}`);
  if (!/vencimento não pode ser anterior a hoje/i.test(recusada.corpoTexto)) {
    problemas.push('avulsa: o vencimento no passado não foi recusado com a frase do campo');
  }
  const antesDaEmissao = Number(
    db.one('SELECT COUNT(*) AS n FROM invoices WHERE organization_id = ?', ['org_verif510_c'])?.n ??
      0,
  );
  if (antesDaEmissao !== 0) {
    problemas.push('avulsa: a recusa deixou fatura no banco');
  }

  // A emissão de verdade, com dois itens.
  const daquiA10 = new Date(Date.parse(`${hoje}T00:00:00.000Z`) + 10 * 86_400_000)
    .toISOString()
    .slice(0, 10);
  await aba.ir(`${BASE}${ROTA_AVULSA}`, 1800);
  await aba.avaliar(escrever('#avulsa-cliente', 'org_verif510_c'));
  await aba.avaliar(escrever('#avulsa-competencia', hoje.slice(0, 7)));
  await aba.avaliar(escrever('#avulsa-vencimento', daquiA10));
  await aba.avaliar(escrever('input[name="item_descricao_0"]', 'Treinamento extra da equipe'));
  await aba.avaliar(escrever('select[name="item_tipo_0"]', 'SERVICO_ADICIONAL'));
  await aba.avaliar(escrever('input[name="item_quantidade_0"]', '2'));
  await aba.avaliar(escrever('input[name="item_valor_0"]', '1.250,00'));
  await aba.avaliar(clicar('Acrescentar item'));
  await esperar(500);
  await aba.avaliar(escrever('input[name="item_descricao_1"]', 'Integração de carga inicial'));
  await aba.avaliar(escrever('select[name="item_tipo_1"]', 'INTEGRACAO'));
  await aba.avaliar(escrever('input[name="item_valor_1"]', '3.000,00'));
  await esperar(300);

  const antesDeEmitir = JSON.parse(await aba.avaliar(MEDIR));
  if (!antesDeEmitir.corpoTexto.includes('R$ 5.500,00')) {
    problemas.push(
      `avulsa: o total na tela não é R$ 5.500,00 antes de emitir (2×1250 + 3000)`,
    );
  }

  await aba.avaliar(clicar('Emitir cobrança'));
  await esperar(4000);

  const emitida = JSON.parse(await aba.avaliar(MEDIR));
  await aba.capturar(`${DESTINO}/5-10-avulsa-emitida-1440.png`, true);
  console.log(`5-10-avulsa-emitida | avisos=${JSON.stringify(emitida.avisos)}`);
  if (!/emitida/i.test(emitida.corpoTexto)) {
    problemas.push('avulsa: a tela não confirma a emissão');
  }

  const criada = db.one(
    `SELECT numero, status, subscription_id, valor_total_centavos, competencia, vencimento_em
       FROM invoices WHERE organization_id = ? ORDER BY criado_em DESC LIMIT 1`,
    ['org_verif510_c'],
  );
  if (!criada) {
    problemas.push('avulsa: nenhuma fatura foi gravada');
  } else {
    if (criada.status !== 'ABERTA') {
      problemas.push(`avulsa: a fatura ficou ${criada.status} em vez de ABERTA`);
    }
    if (criada.subscription_id !== null) {
      problemas.push('avulsa: a fatura nasceu com assinatura e deveria ser avulsa');
    }
    if (Number(criada.valor_total_centavos) !== 550_000) {
      problemas.push(`avulsa: o total gravado foi ${criada.valor_total_centavos}, não 550000`);
    }
    if (criada.vencimento_em !== daquiA10) {
      problemas.push(`avulsa: o vencimento gravado foi ${criada.vencimento_em}`);
    }
    const trilha = db.one(
      `SELECT ator_user_id, origem_area, valor_anterior, valor_novo FROM audit_log
        WHERE acao = 'fatura_avulsa.criada' AND organization_id = ?
        ORDER BY ocorrido_em DESC LIMIT 1`,
      ['org_verif510_c'],
    );
    if (!trilha) {
      problemas.push('avulsa: a emissão não deixou trilha de auditoria');
    } else if (trilha.ator_user_id !== CONTAS[0].usuario || trilha.origem_area !== 'PAINEL') {
      problemas.push(`avulsa: a trilha ficou ${JSON.stringify(trilha)}`);
    }
  }

  // A fatura nova aparece na lista, como avulsa e pendente.
  const listaDepois = await medir('5-10-contas-depois-da-emissao-1440', `${BASE}${ROTA}`);
  if (criada && !listaDepois.corpoTexto.includes(criada.numero)) {
    problemas.push('avulsa: a fatura emitida não aparece nas contas a receber');
  }

  // -------------------------------------------------------------------------
  // Conciliação (tarefa 5.11)
  // -------------------------------------------------------------------------

  // A fatura estornada da massa tem pagamento que ainda abate nela: é a
  // divergência interna que a seção de achados tem de apontar, e ela existe na
  // massa da 5.10 porque o estorno real não chegou a mexer no pagamento.
  for (const conta of CONTAS) {
    const cookies = cookiesDe(conta);
    await aba.cookie(NOME_COOKIE.FLEX, cookies.sessao, '/admin');
    await aba.cookie(cookies.csrf.nome, cookies.csrf.valor, '/');

    for (const [rotulo, largura, altura, celular] of LARGURAS) {
      await aba.tamanho(largura, altura, celular);
      const nome = `5-11-conciliacao-${conta.rotulo}-${rotulo}`;
      const m = await medir(nome, `${BASE}${ROTA_CONCILIACAO}`);

      if (!m.tituloDaAba.includes('Conciliação')) {
        problemas.push(`${nome}: o título da aba não é o da tela ("${m.tituloDaAba}")`);
      }

      if (!conta.le) {
        if (!/não tem acesso ao financeiro/i.test(m.corpoTexto)) {
          problemas.push(`${nome}: a tela não diz que falta a permissão`);
        }
        if (/R\$/.test(m.corpoTexto)) {
          problemas.push(`${nome}: a tela sem permissão mostra valor em reais`);
        }
        continue;
      }

      if (m.h1 !== 'Conciliação') problemas.push(`${nome}: a manchete é "${m.h1}"`);

      // Estado vazio honesto: com o adaptador `dev`, a tela diz que **não
      // houve conferência**, e não que está tudo certo.
      if (!/Nenhuma conferência foi feita/i.test(m.corpoTexto)) {
        problemas.push(`${nome}: a seção do gateway não declara que nada foi confrontado`);
      }
      if (!/Adaptador em uso: dev/i.test(m.corpoTexto)) {
        problemas.push(`${nome}: a tela não nomeia o adaptador em uso`);
      }
      if (/divergências do gateway|0 divergências/i.test(m.corpoTexto)) {
        problemas.push(`${nome}: a tela insinua conferência de gateway que não aconteceu`);
      }
      if (!/Divergências nos nossos registros/i.test(m.corpoTexto)) {
        problemas.push(`${nome}: falta a seção de divergências internas`);
      }
      // A fatura estornada com pagamento que abate: o achado tem de aparecer.
      if (!/cancelada ou estornada/i.test(m.corpoTexto)) {
        problemas.push(`${nome}: a divergência da fatura estornada não aparece`);
      }
      if (!/Fila de conciliação/i.test(m.corpoTexto)) {
        problemas.push(`${nome}: falta a fila de conciliação`);
      }
      // Fatura quitada não é fila.
      if (m.corpoTexto.includes('VF-2026-900004')) {
        problemas.push(`${nome}: fatura já quitada aparece na fila`);
      }

      const temAcao = m.corpoTexto.includes('Lançar pagamento');
      if (conta.emite && !temAcao) {
        problemas.push(`${nome}: quem lança não vê a ação de lançar`);
      }
      if (!conta.emite && temAcao) {
        problemas.push(`${nome}: quem só lê vê a ação de lançar`);
      }
    }
  }

  // Estado vazio do recorte: empresa sem fatura em aberto.
  await aba.cookie(NOME_COOKIE.FLEX, cookiesFinanceiro.sessao, '/admin');
  await aba.cookie(cookiesFinanceiro.csrf.nome, cookiesFinanceiro.csrf.valor, '/');
  await aba.tamanho(1440, 900, false);
  const vazia = await medir(
    '5-11-conciliacao-recorte-vazio-1440',
    `${BASE}${ROTA_CONCILIACAO}?cliente=org_verif510_b&competencia=2026-02`,
  );
  if (!/Nada a conciliar neste recorte/i.test(vazia.corpoTexto)) {
    problemas.push('conciliação: o recorte sem saldo não mostra estado vazio honesto');
  }

  // O formulário do lançamento, na fatura parcial e atrasada (saldo R$ 3.000,00).
  const ALVO = 'inv_verif510_2';
  for (const [rotulo, largura, altura, celular] of LARGURAS) {
    await aba.tamanho(largura, altura, celular);
    const m = await medir(
      `5-11-lancamento-${rotulo}`,
      `${BASE}${ROTA_CONCILIACAO}?fatura=${ALVO}`,
    );
    for (const campo of ['valor', 'meio', 'recebido_em', 'justificativa']) {
      if (!m.campos.includes(campo)) {
        problemas.push(`lançamento (${rotulo}): falta o campo "${campo}"`);
      }
    }
    if (!m.corpoTexto.includes('R$ 3.000,00')) {
      problemas.push(`lançamento (${rotulo}): a tela não mostra o saldo de R$ 3.000,00`);
    }
    if (!/Registrado não se edita nem se apaga/i.test(m.corpoTexto)) {
      problemas.push(`lançamento (${rotulo}): a tela não avisa que o lançamento é definitivo`);
    }
    // Cartão passa pelo gateway: não é meio de lançamento manual.
    if (/>\s*Cartão\s*</.test(m.corpoTexto)) {
      problemas.push(`lançamento (${rotulo}): o seletor de meio oferece cartão`);
    }
  }

  // Recusa 1: sem justificativa.
  await aba.tamanho(1440, 900, false);
  await aba.ir(`${BASE}${ROTA_CONCILIACAO}?fatura=${ALVO}`, 1800);
  await aba.avaliar(escrever('input[name="valor"]', '500,00'));
  await aba.avaliar(escrever('select[name="meio"]', 'PIX'));
  await aba.avaliar(clicar('Registrar pagamento'));
  await esperar(3500);

  const semJustificativa = JSON.parse(await aba.avaliar(MEDIR));
  await aba.capturar(`${DESTINO}/5-11-lancamento-sem-justificativa-1440.png`, true);
  console.log(`5-11-lancamento-sem-justificativa | avisos=${JSON.stringify(semJustificativa.avisos)}`);
  if (!/justificativa é obrigatória/i.test(semJustificativa.corpoTexto)) {
    problemas.push('lançamento: a falta de justificativa não foi recusada com a frase do campo');
  }

  // Recusa 2: acima do saldo, e a recusa diz quanto falta.
  await aba.ir(`${BASE}${ROTA_CONCILIACAO}?fatura=${ALVO}`, 1800);
  await aba.avaliar(escrever('input[name="valor"]', '9.999,00'));
  await aba.avaliar(escrever('select[name="meio"]', 'TRANSFERENCIA'));
  await aba.avaliar(
    escrever('textarea[name="justificativa"]', 'Transferência conferida no extrato de hoje.'),
  );
  await aba.avaliar(clicar('Registrar pagamento'));
  await esperar(3500);

  const acimaDoSaldo = JSON.parse(await aba.avaliar(MEDIR));
  await aba.capturar(`${DESTINO}/5-11-lancamento-acima-do-saldo-1440.png`, true);
  if (!/Falta R\$ 3\.000,00/i.test(acimaDoSaldo.corpoTexto)) {
    problemas.push('lançamento: a recusa acima do saldo não diz quanto falta');
  }
  const pagamentosAntes = Number(
    db.one('SELECT COUNT(*) AS n FROM payments WHERE invoice_id = ?', [ALVO])?.n ?? 0,
  );
  if (pagamentosAntes !== 1) {
    problemas.push(`lançamento: as recusas deixaram ${pagamentosAntes} pagamentos na fatura`);
  }

  // O lançamento de verdade: parcial, R$ 1.000,00 do saldo de R$ 3.000,00.
  await aba.ir(`${BASE}${ROTA_CONCILIACAO}?fatura=${ALVO}`, 1800);
  await aba.avaliar(escrever('input[name="valor"]', '1.000,00'));
  await aba.avaliar(escrever('select[name="meio"]', 'PIX'));
  await aba.avaliar(
    escrever(
      'textarea[name="justificativa"]',
      'Pix recebido na conta da Flex, comprovante no e-mail do cliente.',
    ),
  );
  await aba.avaliar(clicar('Registrar pagamento'));
  await esperar(4000);

  const lancado = JSON.parse(await aba.avaliar(MEDIR));
  await aba.capturar(`${DESTINO}/5-11-lancamento-registrado-1440.png`, true);
  console.log(`5-11-lancamento-registrado | avisos=${JSON.stringify(lancado.avisos)}`);
  if (!/Pagamento registrado/i.test(lancado.corpoTexto)) {
    problemas.push('lançamento: a tela não confirma o registro');
  }
  if (!/Faltam R\$ 2\.000,00/i.test(lancado.corpoTexto)) {
    problemas.push('lançamento: a tela não diz quanto ainda falta depois do parcial');
  }

  const noBanco = db.one(
    `SELECT p.status, p.origem, p.meio, p.justificativa, p.conciliado_em,
            p.registrado_por_user_id AS autor, i.valor_pago_centavos AS pago, i.status AS fatura
       FROM payments p JOIN invoices i ON i.id = p.invoice_id
      WHERE p.invoice_id = ? AND p.origem = 'MANUAL' AND p.conciliado_em IS NOT NULL
      ORDER BY p.criado_em DESC LIMIT 1`,
    [ALVO],
  );
  if (!noBanco) {
    problemas.push('lançamento: nenhum pagamento conciliado foi gravado');
  } else {
    if (noBanco.status !== 'PARCIAL') {
      problemas.push(`lançamento: o pagamento ficou ${noBanco.status} em vez de PARCIAL`);
    }
    if (Number(noBanco.pago) !== 300_000) {
      problemas.push(`lançamento: a soma da fatura ficou ${noBanco.pago}, não 300000`);
    }
    if (noBanco.fatura !== 'ABERTA') {
      problemas.push(`lançamento: a fatura virou ${noBanco.fatura} com pagamento parcial`);
    }
    if (noBanco.autor !== CONTAS[0].usuario) {
      problemas.push(`lançamento: o autor gravado foi ${noBanco.autor}`);
    }
  }

  const trilhaLancamento = db.query(
    `SELECT entidade, campo, valor_anterior, valor_novo, ator_user_id, origem_area
       FROM audit_log WHERE acao = 'pagamento.lancado_manual' AND organization_id = ?`,
    ['org_verif510_a'],
  );
  if (trilhaLancamento.length !== 2) {
    problemas.push(
      `lançamento: a trilha tem ${trilhaLancamento.length} eventos (esperados 2: pagamento e soma)`,
    );
  }
  const somaNaTrilha = trilhaLancamento.find((e) => e.campo === 'valor_pago_centavos');
  if (!somaNaTrilha || somaNaTrilha.valor_anterior !== '200000' || somaNaTrilha.valor_novo !== '300000') {
    problemas.push(`lançamento: a trilha da soma ficou ${JSON.stringify(somaNaTrilha)}`);
  }

  // Quitar o resto: a fatura sai da fila e vira PAGA.
  await aba.ir(`${BASE}${ROTA_CONCILIACAO}?fatura=${ALVO}`, 1800);
  await aba.avaliar(escrever('input[name="valor"]', '2.000,00'));
  await aba.avaliar(escrever('select[name="meio"]', 'BOLETO'));
  await aba.avaliar(
    escrever('textarea[name="justificativa"]', 'Boleto liquidado, baixa confirmada no banco.'),
  );
  await aba.avaliar(clicar('Registrar pagamento'));
  await esperar(4000);

  const quitada = JSON.parse(await aba.avaliar(MEDIR));
  await aba.capturar(`${DESTINO}/5-11-lancamento-quitada-1440.png`, true);
  if (!/está quitada/i.test(quitada.corpoTexto)) {
    problemas.push('lançamento: a tela não confirma a quitação');
  }
  const depoisDeQuitar = db.one('SELECT status, valor_pago_centavos AS pago FROM invoices WHERE id = ?', [
    ALVO,
  ]);
  if (depoisDeQuitar?.status !== 'PAGA' || Number(depoisDeQuitar?.pago) !== 500_000) {
    problemas.push(`lançamento: depois de quitar a fatura ficou ${JSON.stringify(depoisDeQuitar)}`);
  }

  const filaDepois = await medir('5-11-conciliacao-depois-do-lancamento-1440', `${BASE}${ROTA_CONCILIACAO}`);
  if (filaDepois.corpoTexto.includes('VF-2026-900002')) {
    problemas.push('conciliação: a fatura quitada continua na fila');
  }

  // -------------------------------------------------------------------------
  // Exportação CSV e XLSX (tarefa 5.13)
  // -------------------------------------------------------------------------
  //
  // Vem no fim porque o que ela confere é a saída do que já foi verificado: o
  // controle nas duas telas, o recorte viajando no link, a recusa de quem não
  // pode exportar, e o arquivo chegando de verdade pela rota — cabeçalho, tipo
  // e primeiros bytes. Baixar o arquivo pelo navegador é o único jeito de
  // saber que a rota, e não só o módulo, entrega planilha.
  for (const conta of CONTAS) {
    const cookies = cookiesDe(conta);
    await aba.cookie(NOME_COOKIE.FLEX, cookies.sessao, '/admin');
    await aba.cookie(cookies.csrf.nome, cookies.csrf.valor, '/');

    for (const [rotulo, largura, altura, celular] of LARGURAS) {
      await aba.tamanho(largura, altura, celular);

      // --- a tela de contas a receber ---------------------------------------
      const nomeContas = `5-13-exportar-contas-${conta.rotulo}-${rotulo}`;
      const competencia = hoje.slice(0, 7);
      const contas = await medir(nomeContas, `${BASE}${ROTA}?competencia=${competencia}`);

      // Só o papel financeiro tem `relatorio.exportar`; os outros dois não, e
      // para eles o cartão não existe — nem desabilitado.
      const deveExportar = conta.relata;
      const temCartao = /Exportar/.test(contas.corpoTexto);
      if (deveExportar && !temCartao) {
        problemas.push(`${nomeContas}: falta o cartão de exportação de quem pode exportar`);
      }
      if (!deveExportar && temCartao) {
        problemas.push(`${nomeContas}: a tela oferece exportação a quem não tem a permissão`);
      }

      if (deveExportar) {
        // O recorte da tela viaja no link, e a paginação não.
        const links = contas.links.filter((l) => l.href === ROTA_EXPORTAR);
        if (links.length !== 2) {
          problemas.push(`${nomeContas}: esperava CSV e XLSX, achei ${links.length} link(s)`);
        }
        const consultas = JSON.parse(
          await aba.avaliar(
            `JSON.stringify([...document.querySelectorAll('main a[href*="/financeiro/exportar"]')].map((a) => a.getAttribute('href')))`,
          ),
        );
        for (const href of consultas) {
          if (!href.includes(`competencia=${competencia}`)) {
            problemas.push(`${nomeContas}: o link de exportação perdeu o recorte (${href})`);
          }
          if (/[?&]pagina=/.test(href)) {
            problemas.push(`${nomeContas}: o link de exportação carrega paginação (${href})`);
          }
        }
        if (!/UTF-8|ponto e vírgula/.test(contas.corpoTexto)) {
          problemas.push(`${nomeContas}: a tela não documenta a codificação do CSV`);
        }
        if (!/auditoria/i.test(contas.corpoTexto)) {
          problemas.push(`${nomeContas}: a tela não diz que a exportação fica registrada`);
        }
      }

      // --- a tela de relatórios ---------------------------------------------
      if (!conta.relata) continue;
      const nomeRel = `5-13-exportar-relatorios-${conta.rotulo}-${rotulo}`;
      const rel = await medir(nomeRel, `${BASE}${ROTA_RELATORIOS}`);
      for (const fonte of ['Faturas do relatório', 'Previsão de recebimento', 'Inadimplência']) {
        if (!rel.corpoTexto.includes(fonte)) {
          problemas.push(`${nomeRel}: falta a fonte de exportação "${fonte}"`);
        }
      }
      if (rel.links.filter((l) => l.href === ROTA_EXPORTAR).length !== 6) {
        problemas.push(`${nomeRel}: esperava três fontes em dois formatos na exportação`);
      }
    }
  }

  // --- o arquivo, baixado pela rota ----------------------------------------
  //
  // Duas respostas, por permissão: a conta do financeiro recebe a planilha; a
  // de só leitura é devolvida à tela com aviso, mesmo com a URL na mão.
  await aba.tamanho(1440, 900, false);
  for (const conta of CONTAS) {
    const cookies = cookiesDe(conta);
    await aba.cookie(NOME_COOKIE.FLEX, cookies.sessao, '/admin');
    await aba.cookie(cookies.csrf.nome, cookies.csrf.valor, '/');
    await aba.ir(`${BASE}${ROTA}`, 1200);

    const resposta = JSON.parse(
      await aba.avaliar(`(async () => {
        const r = await fetch('${ROTA_EXPORTAR}?fonte=contas&formato=csv', { redirect: 'follow' });
        const bytes = new Uint8Array(await r.clone().arrayBuffer());
        const texto = await r.text();
        return JSON.stringify({
          status: r.status,
          tipo: r.headers.get('content-type'),
          disposicao: r.headers.get('content-disposition'),
          cache: r.headers.get('cache-control'),
          caminho: new URL(r.url).pathname + new URL(r.url).search,
          inicio: texto.slice(0, 400),
          // text() come o BOM na decodificacao: a marca se confere nos bytes.
          tresPrimeirosBytes: [bytes[0], bytes[1], bytes[2]],
        });
      })()`),
    );

    if (conta.relata) {
      if (resposta.status !== 200) {
        problemas.push(`exportação (${conta.rotulo}): a rota respondeu ${resposta.status}`);
      }
      if (!String(resposta.tipo).startsWith('text/csv')) {
        problemas.push(`exportação (${conta.rotulo}): tipo "${resposta.tipo}"`);
      }
      if (!/attachment; filename="contas-a-receber-\d{4}-\d{2}-\d{2}\.csv"/.test(String(resposta.disposicao))) {
        problemas.push(`exportação (${conta.rotulo}): disposição "${resposta.disposicao}"`);
      }
      if (!String(resposta.cache).includes('no-store')) {
        problemas.push(`exportação (${conta.rotulo}): o arquivo é cacheável ("${resposta.cache}")`);
      }
      if (String(resposta.tresPrimeirosBytes) !== '239,187,191') {
        problemas.push(
          `exportação (${conta.rotulo}): o CSV veio sem BOM (${resposta.tresPrimeirosBytes})`,
        );
      }
      if (!resposta.inicio.includes('Contas a receber')) {
        problemas.push(`exportação (${conta.rotulo}): o arquivo não traz o título do recorte`);
      }
      if (!resposta.inicio.includes('Fatura;')) {
        problemas.push(`exportação (${conta.rotulo}): o arquivo veio sem cabeçalho de grade`);
      }
      console.log(`exportação (${conta.rotulo}) | ${resposta.tipo} | ${resposta.disposicao}`);
    } else {
      // Sem `relatorio.exportar`: a rota devolve à tela com aviso, e nunca
      // bytes de planilha.
      if (String(resposta.tipo ?? '').startsWith('text/csv')) {
        problemas.push(`exportação (${conta.rotulo}): recebeu planilha sem ter a permissão`);
      }
      if (!resposta.caminho.includes('aviso=')) {
        problemas.push(`exportação (${conta.rotulo}): a recusa não voltou com aviso (${resposta.caminho})`);
      }
      console.log(`exportação (${conta.rotulo}) recusada | ${resposta.caminho}`);
    }
  }

  // Link velho ou URL mexida à mão: volta com aviso, sem erro de servidor.
  const invalida = JSON.parse(
    await aba.avaliar(`(async () => {
      const r = await fetch('${ROTA_EXPORTAR}?fonte=tudo&formato=pdf', { redirect: 'follow' });
      return JSON.stringify({
        status: r.status,
        caminho: new URL(r.url).pathname + new URL(r.url).search,
      });
    })()`),
  );
  if (invalida.status >= 500 || !invalida.caminho.includes('aviso=exportacao_invalida')) {
    problemas.push(`exportação inválida: ${JSON.stringify(invalida)}`);
  }
  const financeiro = CONTAS.find((c) => c.relata);
  const cookiesFin = cookiesDe(financeiro);
  await aba.cookie(NOME_COOKIE.FLEX, cookiesFin.sessao, '/admin');
  await aba.cookie(cookiesFin.csrf.nome, cookiesFin.csrf.valor, '/');
  const telaDoAviso = await medir(
    '5-13-exportar-aviso-1440',
    `${BASE}${ROTA}?aviso=exportacao_sem_permissao`,
  );
  if (!/não saiu/i.test(telaDoAviso.corpoTexto)) {
    problemas.push('exportação: a tela não mostra o aviso de recusa');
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
console.log(
  '\nSem problemas: contas a receber, avulsa, conciliação, relatórios e exportação verificados.',
);
