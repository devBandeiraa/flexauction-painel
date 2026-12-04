/**
 * Verificação no navegador das telas que a tarefa 3.27 corrigiu e que nenhum
 * outro script cobria: a fila de interessados, a carteira de clientes, o
 * catálogo de documentos e o cabeçalho do Painel.
 *
 *     CHROMIUM_BIN=<chromium> node tests/navegador/listas-catalogo.mjs
 *
 * Um comando, cinco larguras, e **falha** quando o console tem erro, quando a
 * página rola na horizontal ou quando uma das quatro medições abaixo não
 * confere. Captura não prova nenhuma delas: as três primeiras são corte
 * silencioso, que a imagem mostra como se o conteúdo não existisse.
 *
 * ---------------------------------------------------------------------------
 * O que cada medição vigia
 * ---------------------------------------------------------------------------
 *  1. **tabela rolável** (item 2 da auditoria): as oito colunas da fila e da
 *     carteira pedem ~1.300 px. Dentro de um `overflow-hidden` o excesso era
 *     cortado sem barra e a coluna "Entrada" desaparecia em 1280 px. A medição
 *     é no wrapper da tabela: `overflow-x` precisa ser rolável sempre que a
 *     tabela for mais larga que ele;
 *  2. **nome do usuário** (item 3): ele vai a 120 caracteres (`TEXT` no
 *     banco). Sem truncagem, empurrava o cabeçalho e punha a página inteira a
 *     rolar, em todas as telas do Painel. Desde o redesign o nome fica no
 *     rodapé do menu lateral (gaveta abaixo de 1024 px), ao lado do botão de
 *     sair: a medição confere que ele está truncado e que o botão de sair não
 *     saiu do menu;
 *  3. **etiquetas inteiras** (item 4): cinco etiquetas somam ~457 px contra
 *     256 px úteis, e "Restrito" e "Vários arquivos" — que mudam a regra do
 *     documento — eram as primeiras a sair pelo corte. A medição compara a
 *     borda direita de cada etiqueta com a do `<ul>` que a contém;
 *  4. **catálogo sem nenhum tipo em vigor** (item 9): desativar o último tipo
 *     ativo é alcançável pelo botão da linha, e o bloco "Em vigor" apenas
 *     desaparecia. A tela tem de dizer que o cadastro deixou de pedir
 *     documento algum.
 *
 * A massa segue a regra dos irmãos deste diretório: o que já existe no banco de
 * desenvolvimento é reaproveitado, e só o que a medição exige é escrito. O
 * nome de 120 caracteres é de um operador próprio; o tipo de documento com as
 * cinco etiquetas é criado desativado e removido no fim; a desativação em massa
 * do catálogo é feita numa transação e desfeita pelos valores originais.
 */
import { carregarEnvLocal } from '../../lib/config/env-local.ts';
carregarEnvLocal();

const { abrirBanco } = await import('../../lib/db/driver.ts');
const { criarSessao } = await import('../../lib/auth/sessao.ts');
const { NOME_COOKIE } = await import('../../lib/auth/cookie.ts');
const { abrirNavegador, novaAba } = await import('./cdp.mjs');

const BASE = process.env.APP_URL ?? process.env.VERIF_BASE ?? 'http://localhost:3001';
const DESTINO = process.argv[2] ?? 'docs/relatorios/capturas/fase-3';
const db = abrirBanco('var/flex-dev.sqlite');
const ts = new Date().toISOString();

// ---------------------------------------------------------------------------
// Massa
// ---------------------------------------------------------------------------

const OPERADOR = 'usr_verif_327';
// 120 caracteres: o limite do campo. É o pior caso do cabeçalho, e não um
// exagero inventado — o nome vem de formulário e a coluna é `TEXT`.
const NOME_LONGO =
  'Maria Aparecida Gonçalves de Albuquerque Cavalcanti Vasconcelos do Nascimento Silveira Toledo Ribeiro Pinheiro Jr.'.padEnd(120, 'o');

function garantirOperador() {
  const existe = db.one('SELECT id FROM users WHERE id = ?', [OPERADOR]);
  if (existe) {
    db.run('UPDATE users SET nome = ?, atualizado_em = ? WHERE id = ?', [NOME_LONGO, ts, OPERADOR]);
  } else {
    db.run(
      `INSERT INTO users (id, escopo, nome, email, senha_hash, criado_em, atualizado_em)
       VALUES (?, 'FLEX', ?, 'verif327@flex.test', 'nao-usada', ?, ?)`,
      [OPERADOR, NOME_LONGO, ts, ts],
    );
    db.run(
      `INSERT INTO memberships (id, user_id, organization_id, role_id, principal,
                                criado_em, atualizado_em)
       VALUES ('mem_verif_327', ?, NULL, 'rol_admin_master', 1, ?, ?)`,
      [OPERADOR, ts, ts],
    );
  }
}

garantirOperador();

if (NOME_LONGO.length !== 120) {
  throw new Error(`o nome do pior caso tem ${NOME_LONGO.length} caracteres, e deveria ter 120`);
}

/**
 * Tipo de documento com as cinco etiquetas ao mesmo tempo: desativado,
 * obrigatoriedade, escopo, restrito e vários arquivos. É o caso que o corte
 * engolia, e nenhum tipo do conteúdo inicial reúne os cinco.
 */
const TIPO_CINCO = 'tdoc_verif_327';
function criarTipoDeCincoEtiquetas() {
  db.run('DELETE FROM tipos_documento WHERE id = ?', [TIPO_CINCO]);
  db.run(
    `INSERT INTO tipos_documento (id, chave, nome, descricao, obrigatoriedade, condicao, escopo,
                                  sensivel, multiplos, ordem, ativo, criado_em, atualizado_em)
     VALUES (?, 'VERIF_327_CINCO_ETIQUETAS',
             'Procuração com poderes especiais de representação em leilão judicial',
             'Tipo da verificação 3.27: reúne as cinco etiquetas de uma vez.',
             'CONDICIONAL',
             'Quando o representante não é sócio-administrador com poderes no contrato social.',
             'REPRESENTANTE', 1, 1, 900, 0, ?, ?)`,
    [TIPO_CINCO, ts, ts],
  );
}

function removerTipoDeCincoEtiquetas() {
  db.run('DELETE FROM tipos_documento WHERE id = ?', [TIPO_CINCO]);
}

criarTipoDeCincoEtiquetas();

/**
 * A carteira só mostra quem tem `cliente_desde`, e o banco de desenvolvimento
 * pode não ter nenhum: a medição da tabela precisa de linha, então a massa
 * garante uma empresa cliente própria, com razão social longa, e a remove no
 * fim. A fila reaproveita os leads que o seed já criou.
 *
 * O estado é `PROSPECT` com `cliente_desde` preenchido, que é exatamente o que
 * `promoverLeadACliente` deixa: o banco recusa organização que nasce em
 * qualquer outro estado — "cadastro não é contratação" é regra de `CHECK`, não
 * de camada de aplicação — e a carteira recorta por `cliente_desde`.
 */
const CLIENTE = 'org_verif327_cliente';
function garantirClienteNaCarteira() {
  db.run('DELETE FROM organizations WHERE id = ?', [CLIENTE]);
  db.run(
    `INSERT INTO organizations (id, razao_social, nome_fantasia, cnpj, status, status_em,
                                cliente_desde, criado_em, atualizado_em)
     VALUES (?, 'Companhia Nacional de Leilões, Avaliações Judiciais e Gestão de Ativos do Centro-Sul Ltda',
             'Nacional Leilões', '46444444000194', 'PROSPECT', ?, ?, ?, ?)`,
    [CLIENTE, ts, ts, ts, ts],
  );
}
function removerClienteDaCarteira() {
  db.run('DELETE FROM organizations WHERE id = ?', [CLIENTE]);
}
garantirClienteNaCarteira();

const totalLeads = db.one('SELECT COUNT(*) AS n FROM leads')?.n ?? 0;
const totalClientes =
  db.one(
    'SELECT COUNT(*) AS n FROM organizations WHERE cliente_desde IS NOT NULL AND excluido_em IS NULL',
  )?.n ?? 0;

// ---------------------------------------------------------------------------
// Navegador
// ---------------------------------------------------------------------------

const agora = new Date();
const { sessao, token } = criarSessao(
  db,
  { userId: OPERADOR, escopo: 'FLEX', organizationId: null, mfaExigido: true },
  agora,
);
db.run('UPDATE sessions SET mfa_verificado_em = ? WHERE id = ?', [agora.toISOString(), sessao.id]);

const nav = await abrirNavegador(9361);
const aba = await novaAba(nav);
await aba.cookie(NOME_COOKIE.FLEX, token, '/admin');

const problemas = [];

/**
 * A tabela larga precisa de barra, e não de corte: devolve o par
 * (tabela mais larga que o wrapper, wrapper rolável) para a tela aberta.
 */
const MEDIR_TABELA = `(() => {
  const tabela = document.querySelector('table');
  if (!tabela) return 'sem-tabela';
  const wrapper = tabela.parentElement;
  const estilo = getComputedStyle(wrapper);
  const excede = tabela.scrollWidth > wrapper.clientWidth + 1;
  const rolavel = estilo.overflowX === 'auto' || estilo.overflowX === 'scroll';
  const cabecalhos = [...tabela.querySelectorAll('thead th')].map((n) => n.textContent.trim());
  return JSON.stringify({ excede, rolavel, cabecalhos });
})()`;

/** O nome do usuário no rodapé do menu lateral: truncado, e o sair dentro do menu. */
const MEDIR_CABECALHO = `(() => {
  const menu = document.querySelector('aside#menu-lateral');
  const alvo = menu && [...menu.querySelectorAll('span[title]')].find(
    (n) => n.textContent.trim().length > 60,
  );
  if (!alvo) return 'sem-nome';
  const sair = alvo.closest('div').querySelector('form button');
  const limite = menu.getBoundingClientRect().right;
  return JSON.stringify({
    largura: Math.round(alvo.getBoundingClientRect().width),
    cortado: alvo.scrollWidth > alvo.clientWidth,
    sairDentro: !!sair && sair.getBoundingClientRect().right <= limite + 1,
  });
})()`;

/** Nenhuma etiqueta do catálogo pode passar da borda do seu próprio `<ul>`. */
const MEDIR_ETIQUETAS = `(() => {
  const listas = [...document.querySelectorAll('ul')].filter((ul) => ul.querySelector('li'));
  const fora = [];
  for (const ul of listas) {
    const limite = ul.getBoundingClientRect().right;
    for (const li of ul.querySelectorAll(':scope > li')) {
      for (const etiqueta of li.querySelectorAll('span, div')) {
        const texto = etiqueta.textContent.trim();
        if (texto !== 'Restrito' && texto !== 'Vários arquivos' && texto !== 'Desativado') continue;
        if (etiqueta.children.length > 0) continue;
        const caixa = etiqueta.getBoundingClientRect();
        if (caixa.width === 0) continue;
        if (caixa.right > limite + 1) fora.push(texto + ' @' + Math.round(caixa.right - limite));
      }
    }
  }
  return JSON.stringify({ fora });
})()`;

const TEXTO_DA_PAGINA = `document.body.textContent.replace(/\\s+/g, ' ').trim()`;

async function abrir(nome, caminho, largura, altura, celular) {
  await aba.tamanho(largura, altura, celular);
  await aba.ir(`${BASE}${caminho}`, 1600);
  const titulo = await aba.avaliar('document.title');
  const rolagem = await aba.avaliar('document.documentElement.scrollWidth');
  const visivel = await aba.avaliar('window.innerWidth');
  const arquivo = await aba.capturar(`${DESTINO}/${nome}.png`, true);
  // Um pixel de folga porque o próprio `scrollWidth` arredonda.
  if (rolagem > visivel + 1) {
    problemas.push(`${nome}: a página rola na horizontal (${rolagem} > ${visivel})`);
  }
  console.log(`${nome} | ${titulo} | largura=${rolagem}/${visivel} | ${arquivo}`);
}

const LARGURAS = [
  ['1280', 1280, 900, false],
  ['1440', 1440, 900, false],
  ['820', 820, 900, false],
  ['celular', 390, 844, true],
  ['320', 320, 700, true],
];

// --- 1 e 2. Fila e carteira: tabela rolável e cabeçalho com nome de 120 ------
// A tabela só aparece onde cabe sem rolar por dentro: oito colunas a partir de
// 1440 px, seis a partir de 1280. Abaixo disso a tela mostra a lista.
for (const [lista, caminho, minimo, ultimaColuna, tabelaDesde] of [
  ['fila', '/admin/interessados', totalLeads, 'entrada', 1440],
  ['carteira', '/admin/clientes', totalClientes, 'última mudança', 1280],
]) {
  if (minimo === 0) {
    problemas.push(`${lista}: o banco de desenvolvimento não tem nenhuma linha para medir`);
    continue;
  }
  for (const [rotulo, largura, altura, celular] of LARGURAS) {
    const nome = `3-27-${lista}-${rotulo}`;
    await abrir(nome, caminho, largura, altura, celular);

    if (largura >= tabelaDesde) {
      const medida = await aba.avaliar(MEDIR_TABELA);
      if (medida === 'sem-tabela') {
        problemas.push(`${nome}: a tabela não está na página`);
      } else {
        const { excede, rolavel, cabecalhos } = JSON.parse(medida);
        if (excede && !rolavel) {
          problemas.push(
            `${nome}: a tabela é mais larga que o wrapper e o excesso é cortado sem barra`,
          );
        } else if (excede) {
          problemas.push(`${nome}: a tabela rola por dentro na largura em que aparece`);
        }
        // A coluna mais à direita é a que o corte silencioso engolia
        // primeiro: se ela está no cabeçalho, a tabela não perdeu nada.
        if (!cabecalhos.some((c) => c.toLowerCase().includes(ultimaColuna))) {
          problemas.push(`${nome}: a coluna "${ultimaColuna}" não está no cabeçalho da tabela`);
        }
        console.log(`    tabela: excede=${excede} rolavel=${rolavel} colunas=${cabecalhos.length}`);
      }
    }

    // O menu lateral existe em toda largura (gaveta abaixo de 1024 px).
    {
      const medida = await aba.avaliar(MEDIR_CABECALHO);
      if (medida === 'sem-nome') {
        problemas.push(`${nome}: o nome de 120 caracteres não está no menu lateral`);
      } else {
        const { largura: larguraNome, cortado, sairDentro } = JSON.parse(medida);
        if (!cortado) {
          problemas.push(`${nome}: o nome de 120 caracteres não está truncado`);
        }
        if (!sairDentro) {
          problemas.push(`${nome}: o nome empurrou o botão de sair para fora do menu`);
        }
        console.log(`    menu: nome=${larguraNome}px truncado=${cortado} sair=${sairDentro}`);
      }
    }
  }
}

// --- 3. Catálogo: as cinco etiquetas inteiras --------------------------------
const CATALOGO = '/admin/configuracoes/documentos';
for (const [rotulo, largura, altura, celular] of LARGURAS) {
  const nome = `3-27-catalogo-${rotulo}`;
  await abrir(nome, CATALOGO, largura, altura, celular);
  const { fora } = JSON.parse(await aba.avaliar(MEDIR_ETIQUETAS));
  if (fora.length > 0) {
    problemas.push(`${nome}: etiqueta cortada pela borda da lista — ${fora.join(', ')}`);
  }
  const texto = await aba.avaliar(TEXTO_DA_PAGINA);
  for (const esperado of ['Restrito', 'Vários arquivos']) {
    if (!String(texto).includes(esperado)) {
      problemas.push(`${nome}: a etiqueta "${esperado}" não está na página`);
    }
  }
  console.log(`    etiquetas: nenhuma fora da lista`);
}

// --- 4. Catálogo com nenhum tipo em vigor -----------------------------------
const ativosAntes = db.query('SELECT id FROM tipos_documento WHERE ativo = 1').map((l) => l.id);
try {
  db.run('UPDATE tipos_documento SET ativo = 0, atualizado_em = ? WHERE ativo = 1', [ts]);
  for (const [rotulo, largura, altura, celular] of [LARGURAS[1], LARGURAS[4]]) {
    const nome = `3-27-catalogo-sem-vigor-${rotulo}`;
    await abrir(nome, CATALOGO, largura, altura, celular);
    const texto = String(await aba.avaliar(TEXTO_DA_PAGINA));
    if (!texto.includes('Nenhum tipo está em vigor')) {
      problemas.push(
        `${nome}: com todos os tipos desativados a tela não diz que o cadastro deixou de pedir documento`,
      );
    } else {
      console.log('    aviso de catálogo sem vigor: presente');
    }
  }
} finally {
  // Desfeito pelos ids originais, e não por um `UPDATE ... SET ativo = 1`
  // genérico: o catálogo de desenvolvimento tem tipo desativado de propósito.
  for (const id of ativosAntes) {
    db.run('UPDATE tipos_documento SET ativo = 1, atualizado_em = ? WHERE id = ?', [ts, id]);
  }
  removerTipoDeCincoEtiquetas();
  removerClienteDaCarteira();
}

// --- 5. Prazo de validade no formulário do tipo (tarefa B-7.11) -------------
/**
 * O campo do prazo vive nos **dois** formulários da tela: o de criação, dentro
 * do `<details>` colapsado do topo, e o de edição, que a linha do catálogo
 * monta no clique. A medição é sempre a do painel de edição aberto, pelo `id`
 * que o botão "Editar" aponta em `aria-controls` — medir pelo primeiro campo do
 * documento dava a geometria de uma subárvore escondida, e o script ficava
 * verde mesmo com o campo ausente do formulário que o operador vê.
 *
 * O que ela vigia, e a captura não prova: o campo existe com rótulo ligado, a
 * ajuda diz a antecedência **configurada** (e não "30 dias" fixo), o prazo vem
 * abaixo do tamanho e na mesma coluna, nada passa da borda do formulário, e
 * abrir o formulário não põe a página a rolar na horizontal em 320 px.
 */
const medirValidade = (idPainel) => `(() => {
  const painel = document.getElementById('${idPainel}');
  if (!painel) return JSON.stringify({ erro: 'sem-painel' });
  const campo = painel.querySelector('input[name="validadeMeses"]');
  if (!campo) return JSON.stringify({ erro: 'sem-campo' });
  const visivel = campo.getClientRects().length > 0;
  const rotulo = campo.labels && campo.labels[0] ? campo.labels[0].textContent.trim() : null;
  const ajudaId = (campo.getAttribute('aria-describedby') || '').split(' ')[0];
  const ajuda = ajudaId ? (document.getElementById(ajudaId) || {}).textContent : null;
  const tamanho = painel.querySelector('input[name="tamanhoMaximoMiB"]');
  const a = campo.getBoundingClientRect();
  const b = tamanho ? tamanho.getBoundingClientRect() : null;
  const forma = campo.closest('form');
  const limite = forma ? forma.getBoundingClientRect() : null;
  return JSON.stringify({
    visivel,
    rotulo,
    ajuda: (ajuda || '').trim(),
    empilhado: b ? a.top > b.top + 8 && Math.abs(a.left - b.left) < 2 : null,
    estouraForma: limite ? a.right > limite.right + 1 : null,
    largura: Math.round(a.width),
  });
})()`;

for (const [rotulo, largura, altura, celular] of [LARGURAS[1], LARGURAS[3], LARGURAS[4]]) {
  const nome = `b-7-11-validade-${rotulo}`;
  await abrir(nome, CATALOGO, largura, altura, celular);

  // O clique devolve o `id` do painel que ele abriu: é ele, e não a ordem dos
  // campos no documento, que diz qual formulário medir.
  const idPainel = await aba.avaliar(`(() => {
    const botao = [...document.querySelectorAll('button[aria-controls]')].find(
      (b) => b.textContent.trim().startsWith('Editar'),
    );
    if (!botao) return 'sem-botao';
    if (botao.getAttribute('aria-expanded') !== 'true') botao.click();
    return botao.getAttribute('aria-controls');
  })()`);
  if (!idPainel || idPainel === 'sem-botao') {
    problemas.push(`${nome}: o botão de editar o tipo não está na lista`);
    continue;
  }

  await new Promise((r) => setTimeout(r, 400));

  const medida = JSON.parse(await aba.avaliar(medirValidade(idPainel)));
  if (medida.erro) {
    problemas.push(
      `${nome}: o campo do prazo de validade não está no formulário de edição (${medida.erro})`,
    );
  } else {
    if (!medida.visivel) {
      problemas.push(`${nome}: o campo do prazo existe no DOM mas não está visível`);
    }
    if (!/validade/i.test(String(medida.rotulo))) {
      problemas.push(`${nome}: o campo do prazo não tem rótulo ligado (veio "${medida.rotulo}")`);
    }
    // A antecedência é configurável: a ajuda tem de vir do servidor.
    if (!/avisa a empresa/.test(medida.ajuda)) {
      problemas.push(`${nome}: a ajuda do prazo não diz o que a plataforma faz — "${medida.ajuda}"`);
    }
    if (medida.estouraForma) {
      problemas.push(`${nome}: o campo do prazo passa da borda do formulário`);
    }
    // Um por linha, e não em duas colunas: a ajuda de cada um tem três
    // linhas, e lado a lado os dois campos ficavam em alturas diferentes.
    if (medida.empilhado !== true) {
      problemas.push(
        `${nome}: o campo do prazo deveria vir abaixo do de tamanho, na mesma coluna`,
      );
    }
    console.log(
      `    prazo: rotulo ok | empilhado=${medida.empilhado} | largura=${medida.largura}px`,
    );
  }

  // A linha de dados de cada tipo diz o prazo em palavras. A conferência é
  // literal porque o defeito desta tela foi literal: sem a migração `108` a
  // coluna vinha `undefined` e a lista anunciava "Vence em undefined meses".
  // `innerText` e não `textContent`: o segundo traz junto o payload do React
  // que vive em `<script>`, onde `$undefined` é vocabulário normal — e a
  // conferência de valor não resolvido acusava a página inteira.
  const textoDaLista = String(await aba.avaliar('document.body.innerText'));
  if (!/(Vence em \d+ (mês|meses))|(Não vence)/.test(textoDaLista)) {
    problemas.push(`${nome}: nenhum tipo diz se vence ou não vence`);
  }
  const naoResolvido = ['undefined', 'NaN', '[object Object]'].find((t) =>
    textoDaLista.includes(t),
  );
  if (naoResolvido) {
    problemas.push(`${nome}: a página mostra um valor não resolvido: "${naoResolvido}"`);
  }

  const rolagem = await aba.avaliar('document.documentElement.scrollWidth');
  const visivel = await aba.avaliar('window.innerWidth');
  if (rolagem > visivel + 1) {
    problemas.push(`${nome}: com o formulário aberto a página rola na horizontal`);
  }
  await aba.capturar(`${DESTINO}/${nome}-formulario.png`, true);
}

// ---------------------------------------------------------------------------
// Desfecho
// ---------------------------------------------------------------------------

const erros = [
  ...aba.falhas,
  ...aba.console.filter((l) => l.tipo === 'error').map((l) => l.texto),
].filter((t) => String(t).trim() !== '');
if (erros.length > 0) {
  problemas.push(...erros.map((t) => `console: ${String(t).slice(0, 300)}`));
}

const avisos = aba.console.filter((l) => l.tipo === 'warning');
if (avisos.length > 0) {
  console.log('--- avisos do console (não falham, mas leia) ---');
  console.log(JSON.stringify(avisos.slice(0, 10), null, 1));
}

aba.fechar();
nav.proc.kill();

if (problemas.length > 0) {
  console.error('\n--- a verificação falhou ---');
  for (const p of problemas) console.error(`  • ${p}`);
  process.exit(1);
}
console.log('\nok: fila, carteira e catálogo em cinco larguras, com as quatro medições da 3.27.');
