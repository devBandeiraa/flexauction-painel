/**
 * Verificação no navegador da trilha de auditoria consultável (tarefa 7.5;
 * seção 6.10).
 *
 *     CHROMIUM_BIN=<chromium> node tests/navegador/auditoria.mjs
 *
 * Um comando, três larguras, duas contas, mais o recorte: filtrar por tipo de
 * ação, por período, por responsável, virar a página e limpar. **Falha** quando
 * o console tem erro, quando a página rola na horizontal, quando o conteúdo é
 * cortado, quando a trilha aparece para quem não tem `auditoria.ler`, quando o
 * CPF da massa aparece na tela, quando o filtro devolve linha de outro tipo,
 * quando a contagem do cabeçalho não bate com as linhas, quando a página 2
 * repete a 1, quando o estado vazio deixa de dizer o que houve, ou quando algum
 * link leva a rota que não existe.
 *
 * As duas contas são os dois desenhos possíveis:
 *
 *  1. **administrador master** — tem `auditoria.ler`: vê a trilha inteira;
 *  2. **comercial** — não tem: a tela diz o que falta e não mostra um evento.
 *
 * A massa é própria, criada e removida por este script, e cobre o pior caso:
 * valor anterior de 2.000 caracteres (o limite da coluna) sem espaço onde
 * quebrar, user agent de 300, verbo de ação longo, razão social de 140, CPF em
 * campo de documento (que a tela tem de mascarar), evento sem par de valores,
 * evento do próprio sistema, evento interno da Flex sem empresa, e eventos
 * suficientes para a lista ter uma segunda página.
 */
import { carregarEnvLocal } from '../../lib/config/env-local.ts';
carregarEnvLocal();

const { abrirBanco } = await import('../../lib/db/driver.ts');
const { criarSessao } = await import('../../lib/auth/sessao.ts');
const { NOME_COOKIE } = await import('../../lib/auth/cookie.ts');
const { nomeCookieCsrf, vinculoDe } = await import('../../lib/seguranca/csrf-comum.ts');
const { gerarTokenCsrf } = await import('../../lib/seguranca/csrf.ts');
const { registrarEvento, ATOR_SISTEMA, ORIGEM_SISTEMA } = await import('../../lib/auditoria.ts');
const { definirEscritor } = await import('../../lib/log.ts');
const { abrirNavegador, novaAba } = await import('./cdp.mjs');

// A escrita da trilha também vai para o log estruturado; aqui ela só faria
// ruído na saída do verificador.
definirEscritor(() => {});

const BASE = process.env.APP_URL ?? process.env.VERIF_BASE ?? 'http://localhost:3001';
const DESTINO = process.argv[2] ?? 'docs/relatorios/capturas/fase-7';
const ROTA = '/admin/auditoria';
const db = abrirBanco('var/flex-dev.sqlite');
const ts = new Date().toISOString();

// ---------------------------------------------------------------------------
// Massa
// ---------------------------------------------------------------------------

/** Marca de tudo o que este script cria, para a limpeza achar e remover. */
const MARCA = 'verif75';

/** 140 caracteres: muito além de qualquer razão social, e é o ponto de ruptura. */
const RAZAO_LONGA =
  'Companhia Nacional de Leilões Judiciais e Extrajudiciais do Litoral Norte Paranaense ' +
  'e Regiões Metropolitanas Associadas Ltda';

/** 2.000 caracteres, o limite da coluna de valor, sem espaço onde quebrar. */
const VALOR_LONGO = `clausula-de-escopo-${'abcdefghij'.repeat(198)}`;

/** 300 caracteres, o limite do user agent. */
const AGENTE_LONGO = `Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) ${'Chrome/131.0.0.0 Safari/537.36 '.repeat(
  7,
)}`.slice(0, 300);

/** O CPF que a tela não pode mostrar. */
const CPF_DA_MASSA = '52998224725';

const EMPRESAS = [
  { id: `org_${MARCA}_a`, razao: RAZAO_LONGA, cnpj: '31111111000191' },
  { id: `org_${MARCA}_b`, razao: 'Beta Leilões Ltda', cnpj: '32222222000192' },
];

const CONTAS = [
  {
    rotulo: 'master',
    usuario: `usr_${MARCA}_master`,
    nome: 'Marina (administração)',
    papel: 'rol_admin_master',
    le: true,
  },
  {
    rotulo: 'comercial',
    usuario: `usr_${MARCA}_comercial`,
    nome: 'Rui (comercial)',
    papel: 'rol_comercial',
    le: false,
  },
];

function limpar(tentativas = 6) {
  for (let i = 0; i < tentativas; i += 1) {
    try {
      db.run('SELECT 1');
      break;
    } catch {
      // Espera ocupada de propósito: `limpar` roda no `finally`, que não é
      // assíncrono em todo caminho de saída.
      const fim = Date.now() + 200;
      while (Date.now() < fim) {
        /* espera */
      }
    }
  }

  db.run('DELETE FROM audit_log WHERE entidade_id LIKE ?', [`${MARCA}%`]);
  for (const c of CONTAS) {
    db.run('DELETE FROM audit_log WHERE ator_user_id = ?', [c.usuario]);
    db.run('DELETE FROM sessions WHERE user_id = ?', [c.usuario]);
    db.run('DELETE FROM memberships WHERE user_id = ?', [c.usuario]);
    db.run('DELETE FROM users WHERE id = ?', [c.usuario]);
  }
  for (const e of EMPRESAS) {
    db.run('DELETE FROM audit_log WHERE organization_id = ?', [e.id]);
    db.run('DELETE FROM organizations WHERE id = ?', [e.id]);
  }
}

/**
 * Os eventos da massa.
 *
 * A lista é escrita à mão, e não gerada, porque cada linha existe por um motivo
 * de tela: a primeira é o pior caso de valor longo, a do CPF é a que prova a
 * máscara, a do sistema é a que prova o filtro de responsável, e as trinta
 * repetidas existem só para a lista ter uma segunda página.
 */
function criarMassa() {
  limpar();

  for (const e of EMPRESAS) {
    db.run(
      `INSERT INTO organizations (id, razao_social, cnpj, criado_em, atualizado_em)
       VALUES (?, ?, ?, ?, ?)`,
      [e.id, e.razao, e.cnpj, ts, ts],
    );
  }

  for (const c of CONTAS) {
    db.run(
      `INSERT INTO users (id, escopo, nome, email, senha_hash, email_confirmado_em,
                          ultimo_acesso_em, criado_em, atualizado_em)
       VALUES (?, 'FLEX', ?, ?, 'nao-usada', ?, ?, ?, ?)`,
      [c.usuario, c.nome, `${MARCA}${c.rotulo}@flex.test`, ts, ts, ts, ts],
    );
    db.run(
      `INSERT INTO memberships (id, user_id, organization_id, role_id, principal,
                                criado_em, atualizado_em)
       VALUES (?, ?, NULL, ?, 1, ?, ?)`,
      [`mem_${c.usuario}`, c.usuario, c.papel, ts, ts],
    );
  }

  const autor = {
    tipo: 'USUARIO',
    userId: CONTAS[0].usuario,
    email: `${MARCA}master@flex.test`,
    nome: CONTAS[0].nome,
  };
  const origem = { area: 'PAINEL', ip: '203.0.113.42', userAgent: AGENTE_LONGO };
  const minuto = (n) => new Date(Date.parse(ts) - n * 60_000);

  const eventos = [
    // Pior caso de valor: 2.000 caracteres sem espaço, dos dois lados.
    {
      acao: 'contrato.editar',
      entidade: 'contrato',
      campo: 'escopo',
      valorAnterior: VALOR_LONGO,
      valorNovo: `${VALOR_LONGO}-revisado`,
      org: EMPRESAS[0].id,
    },
    // A máscara de documento: o número não pode aparecer na tela.
    {
      acao: 'cadastro.dado_sensivel.alterado',
      entidade: 'representante',
      campo: 'cpf',
      valorAnterior: CPF_DA_MASSA,
      valorNovo: '71428362904',
      org: EMPRESAS[0].id,
    },
    // Preço: o verbo é de edição, o campo diz que é preço.
    {
      acao: 'proposta.atualizada',
      entidade: 'proposta',
      campo: 'valor_mensal',
      valorAnterior: '1000.00',
      valorNovo: '1250.00',
      org: EMPRESAS[0].id,
    },
    // Pagamento, que é a categoria do filtro verificado adiante.
    {
      acao: 'pagamento.confirmado',
      entidade: 'fatura',
      campo: null,
      valorAnterior: null,
      valorNovo: null,
      org: EMPRESAS[1].id,
    },
    { acao: 'fatura.emitida', entidade: 'fatura', org: EMPRESAS[1].id },
    // Tentativa barrada: a etiqueta de recusa tem de aparecer.
    { acao: 'login.falha', entidade: 'usuario', org: EMPRESAS[0].id },
    { acao: 'permissao.negada', entidade: 'usuario', org: EMPRESAS[1].id },
    // Infraestrutura, com verbo longo.
    {
      acao: 'infraestrutura.provisionamento.ordenado',
      entidade: 'ambiente',
      org: EMPRESAS[0].id,
    },
  ];

  eventos.forEach((e, i) => {
    registrarEvento(
      db,
      {
        ator: autor,
        origem,
        organizationId: e.org,
        acao: e.acao,
        entidade: e.entidade,
        entidadeId: `${MARCA}_ev_${i}`,
        campo: e.campo ?? null,
        valorAnterior: e.valorAnterior ?? null,
        valorNovo: e.valorNovo ?? null,
      },
      minuto(i + 1),
    );
  });

  // O evento do próprio sistema, sem empresa: prova o filtro de responsável e
  // a coluna "Interno da Flex".
  registrarEvento(
    db,
    {
      ator: ATOR_SISTEMA,
      origem: ORIGEM_SISTEMA,
      organizationId: null,
      acao: 'cobranca.rodada.vencimento',
      entidade: 'rodada',
      entidadeId: `${MARCA}_sistema`,
      detalhe: { faturas: 3, alertas: 1 },
    },
    minuto(20),
  );

  // Massa de volume, só para haver segunda página.
  for (let i = 0; i < 30; i += 1) {
    registrarEvento(
      db,
      {
        ator: autor,
        origem,
        organizationId: i % 2 === 0 ? EMPRESAS[0].id : EMPRESAS[1].id,
        acao: 'lead.etapa.alterada',
        entidade: 'lead',
        entidadeId: `${MARCA}_lead_${i}`,
        campo: 'etapa',
        valorAnterior: 'QUALIFICADO',
        valorNovo: 'PROPOSTA',
      },
      minuto(30 + i),
    );
  }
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

const nav = await abrirNavegador(9375);
const aba = await novaAba(nav);

const problemas = [];

const LARGURAS = [
  ['1440', 1440, 900, false],
  ['390', 390, 844, true],
  ['320', 320, 700, true],
];

/** O que a tela afirma, mais os números e os controles que ela mostra. */
const MEDIR = `(() => {
  const visivel = (el) => {
    const r = el.getBoundingClientRect();
    const s = getComputedStyle(el);
    return r.width > 0 && r.height > 0 && s.visibility !== 'hidden' && s.display !== 'none';
  };
  const principal = document.querySelector('main#conteudo') || document.querySelector('main');
  const texto = (el) => (el ? el.textContent.replace(/\\s+/g, ' ').trim() : '');
  const cortados = [...principal.querySelectorAll('td, th, dd, dt, p, h1, h2, h3, span, label, legend, li')]
    .filter(visivel)
    .filter((el) => {
      const s = getComputedStyle(el);
      if (s.overflowX === 'auto' || s.overflowX === 'scroll') return false;
      if (s.textOverflow === 'ellipsis') return false;
      if (s.webkitLineClamp && s.webkitLineClamp !== 'none') return false;
      if (el.closest('.sr-only') || el.clientWidth <= 4) return false;
      if (el.tagName === 'OPTION') return false;
      return el.scrollWidth > el.clientWidth + 2;
    })
    .map((el) => el.tagName + ':' + texto(el).slice(0, 40));
  const linhasTabela = [...principal.querySelectorAll('table tbody tr')].filter(visivel).map(texto);
  const cartoes = [...principal.querySelectorAll('ul > li')].filter(visivel).map(texto);
  return JSON.stringify({
    h1: texto(principal.querySelector('h1')),
    tituloDaAba: document.title,
    campos: [...principal.querySelectorAll('input:not([type=hidden]), select, textarea')]
      .filter(visivel)
      .map((el) => el.getAttribute('name')),
    botoes: [...principal.querySelectorAll('button')].filter(visivel).map(texto),
    etiquetas: [...principal.querySelectorAll('span.rounded-full')].filter(visivel).map(texto),
    opcoesDeCategoria: [...principal.querySelectorAll('select[name="categoria"] option')]
      .map((o) => o.getAttribute('value'))
      .filter((v) => v !== null && v !== ''),
    linhasTabela,
    cartoes,
    linhas: linhasTabela.length > 0 ? linhasTabela : cartoes,
    links: [...principal.querySelectorAll('a')].map((a) => ({
      href: new URL(a.getAttribute('href'), location.origin).pathname,
      rotulo: texto(a),
    })),
    cortados,
    largos: [...principal.querySelectorAll('*')]
      .filter(visivel)
      .filter((el) => el.getBoundingClientRect().width > window.innerWidth + 1)
      .slice(0, 8)
      .map((el) => {
        const r = el.getBoundingClientRect();
        return el.tagName + '.' + String(el.className).slice(0, 70) + ' w=' + Math.round(r.width);
      }),
    corpoTexto: texto(principal),
  });
})()`;

/** Rotas que existem nesta fase. Link para fora delas é promessa quebrada. */
const ROTAS_PERMITIDAS = [
  '/admin',
  '/admin/interessados',
  '/admin/funil',
  '/admin/clientes',
  '/admin/financeiro',
  '/admin/infraestrutura',
  '/admin/implantacao',
  '/admin/releases',
  '/admin/suporte',
  '/admin/configuracoes/documentos',
  '/admin/login',
  ROTA,
];

const esperar = (ms) => new Promise((r) => setTimeout(r, ms));

/** A largura que a próxima medição tem de encontrar. */
let larguraEsperada = 0;

/** Aplica o tamanho e **confere** que ele valeu (ver D-B57). */
async function ajustar(largura, altura, movel) {
  larguraEsperada = largura;
  for (let tentativa = 1; tentativa <= 3; tentativa += 1) {
    await aba.tentar('Emulation.clearDeviceMetricsOverride', {});
    await aba.tamanho(largura, altura, movel);
    const agora = Number(await aba.avaliar('window.innerWidth'));
    if (agora === largura) return;
    await esperar(150);
  }
  problemas.push(`largura ${largura}: o viewport não aceitou o tamanho pedido`);
}

async function medir(nome, url) {
  await aba.ir(url, 1800);
  const rolagem = await aba.avaliar('document.documentElement.scrollWidth');
  const janela = Number(await aba.avaliar('window.innerWidth'));
  const m = JSON.parse(await aba.avaliar(MEDIR));
  if (larguraEsperada > 0 && janela !== larguraEsperada) {
    problemas.push(
      `${nome}: medido a ${janela} px, e a largura pedida era ${larguraEsperada} px` +
        ` — mais largos que a janela: ${JSON.stringify(m.largos)}`,
    );
  }
  const arquivo = await aba.capturar(`${DESTINO}/${nome}.png`, true);
  if (larguraEsperada > 0) {
    await aba.tamanho(larguraEsperada, janela >= 768 ? 900 : 844, janela < 768);
  }
  console.log(
    `${nome} | h1="${m.h1}" | linhas=${m.linhas.length} | largura=${rolagem}/${janela} | ${arquivo}`,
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
  if (new RegExp(CPF_DA_MASSA).test(m.corpoTexto)) {
    problemas.push(`${nome}: o CPF da massa apareceu na tela`);
  }
  return m;
}

try {
  criarMassa();

  // -------------------------------------------------------------------------
  // As duas contas, nas três larguras
  // -------------------------------------------------------------------------
  for (const conta of CONTAS) {
    const cookies = cookiesDe(conta);
    await aba.cookie(NOME_COOKIE.FLEX, cookies.sessao);
    await aba.cookie(cookies.csrf.nome, cookies.csrf.valor);

    for (const [rotulo, largura, altura, movel] of LARGURAS) {
      await ajustar(largura, altura, movel);
      const m = await medir(`7-5-trilha-${conta.rotulo}-${rotulo}`, `${BASE}${ROTA}`);

      if (!conta.le) {
        if (!/não acessa a trilha de auditoria/i.test(m.corpoTexto)) {
          problemas.push(
            `${conta.rotulo} ${rotulo}: a tela não diz que o perfil não acessa a trilha`,
          );
        }
        if (/pagamento\.confirmado|lead\.etapa\.alterada/.test(m.corpoTexto)) {
          problemas.push(`${conta.rotulo} ${rotulo}: evento vazou para quem não tem auditoria.ler`);
        }
        if (m.linhas.length > 0) {
          problemas.push(`${conta.rotulo} ${rotulo}: a lista tem ${m.linhas.length} linhas`);
        }
        continue;
      }

      if (!/^Auditoria$/.test(m.h1)) {
        problemas.push(`${conta.rotulo} ${rotulo}: o h1 é "${m.h1}"`);
      }
      if (m.linhas.length !== 25) {
        problemas.push(
          `${conta.rotulo} ${rotulo}: a primeira página tem ${m.linhas.length} linhas, e não 25`,
        );
      }
      if (!/\d+ eventos neste recorte/.test(m.corpoTexto)) {
        problemas.push(`${conta.rotulo} ${rotulo}: o cabeçalho não diz quantos eventos há`);
      }
      for (const nome of ['de', 'ate', 'categoria', 'resultado', 'responsavel', 'cliente']) {
        if (!m.campos.includes(nome)) {
          problemas.push(`${conta.rotulo} ${rotulo}: falta o filtro "${nome}"`);
        }
      }
      // O verbo longo e a razão social longa cabem na linha sem cortar nada —
      // o `cortados` acima é que cobra isso; aqui só se confere que apareceram.
      if (!/Alteração de preço/.test(m.corpoTexto)) {
        problemas.push(`${conta.rotulo} ${rotulo}: a etiqueta de preço não apareceu`);
      }

      // O valor de 2.000 caracteres: cortado na terceira linha, mas alcançável.
      // O `cortados` do medidor ignora `line-clamp` de propósito, então quem
      // cobra que o valor inteiro abre é este trecho — sem ele, o corte seria
      // permanente e a tela não responderia "de qual valor para qual".
      const abertura = JSON.parse(
        await aba.avaliar(`(() => {
          // offsetParent descarta a copia escondida: a tabela e os cartoes
          // existem os dois no DOM, e so um deles esta visivel em cada largura.
          const d = [...document.querySelectorAll('details')].find(
            (x) => x.textContent.includes('clausula-de-escopo') && x.offsetParent !== null,
          );
          if (!d) return JSON.stringify({ achou: false });
          const antes = d.getBoundingClientRect().height;
          d.open = true;
          const depois = d.getBoundingClientRect().height;
          const inteiro = d.textContent.includes('${'abcdefghij'.repeat(10)}');
          d.open = false;
          return JSON.stringify({ achou: true, antes, depois, inteiro });
        })()`),
      );
      if (!abertura.achou) {
        problemas.push(`${conta.rotulo} ${rotulo}: o valor longo não tem como ser aberto`);
      } else if (!(abertura.depois > abertura.antes) || !abertura.inteiro) {
        problemas.push(
          `${conta.rotulo} ${rotulo}: abrir o valor longo não revelou o resto` +
            ` (${abertura.antes} → ${abertura.depois} px)`,
        );
      }
    }
  }

  // -------------------------------------------------------------------------
  // O recorte, com a conta que lê
  // -------------------------------------------------------------------------
  const cookiesMaster = cookiesDe(CONTAS[0]);
  await aba.cookie(NOME_COOKIE.FLEX, cookiesMaster.sessao);
  await aba.cookie(cookiesMaster.csrf.nome, cookiesMaster.csrf.valor);
  await ajustar(1440, 900, false);

  const pagamento = await medir(
    '7-5-filtro-pagamento-1440',
    `${BASE}${ROTA}?categoria=PAGAMENTO`,
  );
  if (pagamento.linhas.length === 0) {
    problemas.push('filtro de pagamento: nenhuma linha, e a massa tem duas');
  }
  for (const linha of pagamento.linhas) {
    if (!/Pagamento e cobrança/.test(linha)) {
      problemas.push(`filtro de pagamento: linha de outro tipo — ${linha.slice(0, 80)}`);
    }
  }

  const recusados = await medir('7-5-filtro-recusado-1440', `${BASE}${ROTA}?resultado=RECUSADO`);
  if (!/login\.falha/.test(recusados.corpoTexto)) {
    problemas.push('filtro de recusa: a tentativa de login falhada não apareceu');
  }
  if (/lead\.etapa\.alterada/.test(recusados.corpoTexto)) {
    problemas.push('filtro de recusa: trouxe evento concluído');
  }

  const doSistema = await medir('7-5-filtro-sistema-1440', `${BASE}${ROTA}?responsavel=SISTEMA`);
  if (!/Interno da Flex/.test(doSistema.corpoTexto)) {
    problemas.push('filtro de responsável: o evento do sistema não apareceu');
  }
  // Olhar o corpo inteiro não serve: o parágrafo de abertura da página já diz
  // "Tudo o que o sistema registrou". O autor é cobrado linha a linha.
  if (!doSistema.linhas.some((linha) => /Rotina do sistema/.test(linha))) {
    problemas.push('filtro de responsável: a tela não nomeia o autor do sistema');
  }
  for (const linha of doSistema.linhas) {
    // Parênteses escapados: sem a barra, o padrão casaria "Marina administração",
    // que a tela nunca escreve, e a verificação nunca dispararia.
    if (/Marina \(administração\)/.test(linha)) {
      problemas.push(`filtro de responsável: linha de pessoa no recorte do sistema — ${linha.slice(0, 60)}`);
    }
  }

  const porEmpresa = await medir(
    '7-5-filtro-empresa-1440',
    `${BASE}${ROTA}?cliente=${EMPRESAS[1].id}`,
  );
  // A conferência é nas **linhas**, e não no texto da página: o `<select>` de
  // cliente lista todas as empresas, e a razão social da outra aparece ali por
  // dever de ofício — é a opção de filtro, não um evento vazado.
  for (const linha of porEmpresa.linhas) {
    if (new RegExp(RAZAO_LONGA.slice(0, 30)).test(linha)) {
      problemas.push(`filtro de empresa: linha da outra empresa apareceu — ${linha.slice(0, 60)}`);
    }
  }

  const pagina1 = await medir('7-5-pagina-1-1440', `${BASE}${ROTA}`);
  const pagina2 = await medir('7-5-pagina-2-1440', `${BASE}${ROTA}?pagina=2`);
  if (pagina2.linhas.length === 0) {
    problemas.push('paginação: a página 2 está vazia');
  }
  const repetidas = pagina2.linhas.filter((l) => pagina1.linhas.includes(l));
  if (repetidas.length > 0) {
    problemas.push(`paginação: ${repetidas.length} linhas repetidas entre as páginas 1 e 2`);
  }
  if (!/Página 2 de/.test(pagina2.corpoTexto)) {
    problemas.push('paginação: a tela não diz em que página está');
  }

  // Período que não contém nenhum evento: o vazio tem de explicar o que houve.
  const vazio = await medir(
    '7-5-vazio-1440',
    `${BASE}${ROTA}?de=2000-01-01&ate=2000-01-02`,
  );
  if (!/Nenhum evento neste recorte/.test(vazio.corpoTexto)) {
    problemas.push('estado vazio: a tela não diz que o recorte não tem evento');
  }
  if (!/nunca é apagada/.test(vazio.corpoTexto)) {
    problemas.push('estado vazio: a tela não explica que ausência aqui é ausência de evento');
  }
  if (!vazio.links.some((l) => l.href === ROTA && /Ver a trilha inteira/.test(l.rotulo))) {
    problemas.push('estado vazio: falta a saída para a trilha inteira');
  }

  // O mesmo vazio no celular: é onde o bloco pontilhado costuma estourar.
  await ajustar(320, 700, true);
  await medir('7-5-vazio-320', `${BASE}${ROTA}?de=2000-01-01&ate=2000-01-02`);
  await medir('7-5-filtro-pagamento-320', `${BASE}${ROTA}?categoria=PAGAMENTO`);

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
console.log('\nSem problemas: trilha de auditoria verificada em 1440, 390 e 320 px.');
