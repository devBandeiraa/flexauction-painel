/**
 * Verificação no navegador da moldura da Central (tarefa 4.1).
 *
 *     CHROMIUM_BIN=<chromium> node tests/navegador/moldura-central.mjs
 *
 * Um comando, quatro larguras, duas empresas, e **falha** quando o console tem
 * erro, quando a página rola na horizontal, quando a navegação oferece caminho
 * que não existe ou quando a identificação da empresa não aparece.
 *
 * O que está sendo vigiado:
 *
 *  1. **a empresa é visível em toda largura.** É o dado que responde "estou na
 *     conta certa?", e em celular ele sai do canto direito do cabeçalho e desce
 *     para a faixa de navegação. Se a descida quebrar, a tela de celular perde
 *     a resposta — e nenhuma captura de desktop mostra isso;
 *  2. **o pior caso de texto não rompe o cabeçalho.** Razão social e nome de
 *     usuário vão a 120 caracteres no banco; sem teto e truncagem, o cabeçalho
 *     empurra a página a rolar na horizontal. A segunda empresa deste script é
 *     exatamente esse caso;
 *  3. **a navegação só tem o que existe.** Os endereços dos itens são
 *     comparados com a lista construída nesta fase; item a mais seria caminho
 *     inventado (seção 14), item a menos seria área sem porta;
 *  4. **o atalho de teclado funciona.** "Pular para o conteúdo" é o primeiro
 *     focável e aparece ao receber foco.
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
// Massa: duas empresas, a segunda com o pior caso de texto
// ---------------------------------------------------------------------------

const NOME_CURTO = 'Verificação 4.1 Leilões';
/** 120 caracteres, o teto de `TEXT` usado no cadastro. */
const NOME_LONGO =
  'Companhia Nacional de Leilões Judiciais, Extrajudiciais, Rurais e Patrimoniais do Vale do Rio Grande Participações S.A.';
const USUARIO_LONGO = 'Maria Aparecida de Souza Albuquerque Bittencourt do Nascimento Filha';

const EMPRESAS = [
  {
    rotulo: 'curta',
    org: 'org_verif41_a',
    usuario: 'usr_verif41_a',
    razaoSocial: `${NOME_CURTO} Ltda`,
    fantasia: NOME_CURTO,
    nome: 'Ana Admin',
    cnpj: '41222333000181',
    papel: 'rol_cli_admin',
    esperaEmpresa: NOME_CURTO,
  },
  {
    rotulo: 'longa',
    org: 'org_verif41_b',
    usuario: 'usr_verif41_b',
    razaoSocial: NOME_LONGO,
    fantasia: null,
    nome: USUARIO_LONGO,
    cnpj: '41222333000182',
    papel: 'rol_cli_consulta',
    // Truncado na tela: a verificação procura o começo, que é o que o olho lê.
    esperaEmpresa: 'Companhia Nacional de Leilões',
  },
];

/**
 * A empresa "curta" tem um cadastro já enviado, que é o estado normal de quem
 * usa a Central: é nele que o fluxo do cadastro mostra o acompanhamento, e é
 * dele que a volta ao resumo precisa existir.
 */
const LEAD = 'lead_verif41';

function limpar() {
  db.run('DELETE FROM leads WHERE id = ?', [LEAD]);
  for (const e of EMPRESAS) {
    db.run('DELETE FROM sessions WHERE user_id = ?', [e.usuario]);
    db.run('DELETE FROM memberships WHERE user_id = ?', [e.usuario]);
    db.run('DELETE FROM users WHERE id = ?', [e.usuario]);
    db.run('DELETE FROM organizations WHERE id = ?', [e.org]);
  }
}

function criarMassa() {
  limpar();
  for (const e of EMPRESAS) {
    db.run(
      `INSERT INTO organizations (id, razao_social, nome_fantasia, cnpj, criado_em, atualizado_em)
       VALUES (?, ?, ?, ?, ?, ?)`,
      [e.org, e.razaoSocial, e.fantasia, e.cnpj, ts, ts],
    );
    db.run(
      `INSERT INTO users (id, escopo, nome, email, senha_hash, email_confirmado_em,
                          criado_em, atualizado_em)
       VALUES (?, 'CLIENTE', ?, ?, 'nao-usada', ?, ?, ?)`,
      [e.usuario, e.nome, `verif41${e.rotulo}@cliente.test`, ts, ts, ts],
    );
    db.run(
      `INSERT INTO memberships (id, user_id, organization_id, role_id, principal,
                                criado_em, atualizado_em)
       VALUES (?, ?, ?, ?, 1, ?, ?)`,
      [`mem_${e.usuario}`, e.usuario, e.org, e.papel, ts, ts],
    );
  }
  db.run(
    `INSERT INTO leads (id, organization_id, status, status_em, razao_social, cnpj,
                        criado_em, atualizado_em, enviado_em, protocolo)
     VALUES (?, ?, 'ENVIADO', ?, ?, ?, ?, ?, ?, 'VERIF-41-0001')`,
    [LEAD, EMPRESAS[0].org, ts, EMPRESAS[0].razaoSocial, EMPRESAS[0].cnpj, ts, ts, ts],
  );
}
criarMassa();

// ---------------------------------------------------------------------------
// Navegador
// ---------------------------------------------------------------------------

function cookieDe(empresa) {
  const { token } = criarSessao(
    db,
    { userId: empresa.usuario, escopo: 'CLIENTE', organizationId: empresa.org },
    new Date(),
  );
  return token;
}

const nav = await abrirNavegador(9373);
const aba = await novaAba(nav);

const problemas = [];

const LARGURAS = [
  ['1440', 1440, 900, false],
  ['820', 820, 900, false],
  ['celular', 390, 844, true],
  ['320', 320, 700, true],
];

/** Navegação visível, identificação da empresa e o atalho de teclado. */
const MEDIR = `(() => {
  const visivel = (el) => {
    if (!el) return false;
    const r = el.getBoundingClientRect();
    const s = getComputedStyle(el);
    return r.width > 0 && r.height > 0 && s.visibility !== 'hidden' && s.display !== 'none';
  };
  const navs = [...document.querySelectorAll('nav[aria-label="Áreas da Central"]')];
  const barra = navs.find(visivel) ?? null;
  const itens = barra ? [...barra.querySelectorAll('a')].map((a) => ({
    href: new URL(a.getAttribute('href'), location.origin).pathname,
    rotulo: a.textContent.trim(),
    atual: a.getAttribute('aria-current') === 'page',
  })) : [];
  const atalho = document.querySelector('a[href="#conteudo"]');
  const cabecalho = document.querySelector('header');
  const empresaVisivel = cabecalho
    ? [...cabecalho.querySelectorAll('p, span')].filter(visivel)
        .map((el) => el.textContent.replace(/\\s+/g, ' ').trim()).join(' | ')
    : '';
  return JSON.stringify({
    itens,
    temAtalho: Boolean(atalho),
    atalhoEPrimeiro: atalho ? atalho === document.querySelector('a, button, input') : false,
    empresaVisivel,
    temConteudo: Boolean(document.querySelector('main#conteudo')),
    temRodape: Boolean(document.querySelector('footer')),
    titulo: (document.querySelector('h1') || {}).textContent || '',
    tituloDaAba: document.title,
  });
})()`;

const ITENS_DA_CENTRAL = [
  '/central',
  '/central/cadastro',
  '/central/minha-empresa',
  '/central/contatos',
  '/central/documentos',
];

/**
 * A navegação não é a mesma para as duas contas desde a tarefa 4.8, e cresceu
 * com a fase: "Usuários" exige `usuario.ler`, "Contratos" exige
 * `contrato.ler`, "Acesso" exige `acesso_produto.usar` e "Segurança" segue o
 * papel que administra o próprio segundo fator (D-B06, D-B09). A conta "curta"
 * é administradora e vê os nove itens; a "longa" é de consulta: lê contrato,
 * mas não vê usuários, acesso nem segurança. Esperar a mesma lista para as duas
 * apagaria justamente a regra de que o menu só mostra o que o perfil abre.
 */
const ESPERADO = {
  curta: [
    ...ITENS_DA_CENTRAL,
    '/central/usuarios',
    '/central/contratos',
    '/central/acesso',
    '/central/seguranca',
  ],
  longa: [...ITENS_DA_CENTRAL, '/central/contratos'],
};

try {
  for (const empresa of EMPRESAS) {
    await aba.cookie(NOME_COOKIE.CLIENTE, cookieDe(empresa), '/central');

    for (const [rotulo, largura, altura, celular] of LARGURAS) {
      const nome = `4-1-${empresa.rotulo}-${rotulo}`;
      await aba.tamanho(largura, altura, celular);
      await aba.ir(`${BASE}/central`, 1600);

      const rolagem = await aba.avaliar('document.documentElement.scrollWidth');
      const janela = await aba.avaliar('window.innerWidth');
      const medida = JSON.parse(await aba.avaliar(MEDIR));
      const arquivo = await aba.capturar(`${DESTINO}/${nome}.png`, true);
      console.log(
        `${nome} | ${medida.titulo.trim()} | largura=${rolagem}/${janela} | itens=${medida.itens
          .map((i) => i.rotulo)
          .join(',')} | ${arquivo}`,
      );

      if (rolagem > janela + 1) {
        problemas.push(`${nome}: a página rola na horizontal (${rolagem} > ${janela})`);
      }
      const hrefs = medida.itens.map((i) => i.href);
      if (JSON.stringify(hrefs) !== JSON.stringify(ESPERADO[empresa.rotulo])) {
        problemas.push(
          `${nome}: navegação visível ${JSON.stringify(hrefs)} difere da construída ` +
            JSON.stringify(ESPERADO[empresa.rotulo]),
        );
      }
      if (medida.itens.filter((i) => i.atual).length !== 1) {
        problemas.push(`${nome}: a raiz da Central não marcou exatamente um item como atual`);
      }
      if (!medida.empresaVisivel.includes(empresa.esperaEmpresa)) {
        problemas.push(`${nome}: a empresa não aparece no cabeçalho desta largura`);
      }
      if (!medida.temAtalho || !medida.atalhoEPrimeiro) {
        problemas.push(`${nome}: o atalho "Pular para o conteúdo" não é o primeiro focável`);
      }
      if (!medida.temConteudo || !medida.temRodape) {
        problemas.push(`${nome}: a moldura perdeu o conteúdo principal ou o rodapé`);
      }
      // Desde a tarefa 4.2 a manchete da raiz é a situação da conta, e a
      // identificação da área mora no título da aba e no cabeçalho. O que esta
      // verificação cobra da moldura é que a área continue nomeada e que a
      // página tenha uma manchete — qual é ela, quem cobra é
      // `resumo-central.mjs`, que conhece o estado da conta de cada massa.
      if (!medida.tituloDaAba.includes('Central do Cliente')) {
        problemas.push(`${nome}: o título da aba não é o da Central`);
      }
      if (medida.titulo.trim() === '') {
        problemas.push(`${nome}: a página ficou sem manchete`);
      }
    }

    // O atalho aparece ao receber foco **pelo teclado**, que é o único jeito de
    // alcançá-lo: um `element.focus()` por script não casa `:focus` quando a
    // janela do navegador não está em primeiro plano, e mediria o nada. Daí o
    // Tab de verdade, a partir do corpo da página — que também é a afirmação
    // "é o primeiro focável", medida como o usuário a experimenta.
    await aba.avaliar('document.activeElement && document.activeElement.blur(), 1');
    await aba.tecla('Tab');
    const focoDoAtalho = await aba.avaliar(`(() => {
      const a = document.querySelector('a[href="#conteudo"]');
      const r = a.getBoundingClientRect();
      return JSON.stringify({
        focado: document.activeElement === a,
        w: r.width,
        h: r.height,
        topo: r.top,
      });
    })()`);
    const { focado, w, h, topo } = JSON.parse(focoDoAtalho);
    if (!focado || w < 80 || h < 20 || topo < 0) {
      problemas.push(
        `${empresa.rotulo}: o primeiro Tab não revela o atalho de conteúdo ` +
          `(focado=${focado} ${w}x${h} topo=${topo})`,
      );
    }
  }

  // O item "Cadastro" leva para fora da moldura da Central, de propósito
  // (D-280): ali a trilha de passos orienta melhor que um menu de áreas. O que
  // não pode é virar beco — a volta ao resumo e a saída têm de estar no
  // cabeçalho da tela de destino, em toda largura.
  await aba.cookie(NOME_COOKIE.CLIENTE, cookieDe(EMPRESAS[0]), '/central');
  for (const [rotulo, largura, altura, celular] of LARGURAS) {
    const nome = `4-1-cadastro-${rotulo}`;
    await aba.tamanho(largura, altura, celular);
    await aba.ir(`${BASE}/central/cadastro`, 1600);
    const arquivo = await aba.capturar(`${DESTINO}/${nome}.png`, true);

    const saida = JSON.parse(
      await aba.avaliar(`(() => {
        const cabecalho = document.querySelector('header');
        const volta = cabecalho
          ? [...cabecalho.querySelectorAll('a')].some(
              (a) => new URL(a.getAttribute('href'), location.origin).pathname === '/central',
            )
          : false;
        const sair = cabecalho ? Boolean(cabecalho.querySelector('form button[type=submit]')) : false;
        const paraFora = cabecalho
          ? [...cabecalho.querySelectorAll('a')].some(
              (a) => !a.getAttribute('href').startsWith('/'),
            )
          : false;
        return JSON.stringify({ volta, sair, paraFora });
      })()`),
    );
    const rolagem = await aba.avaliar('document.documentElement.scrollWidth');
    const janela = await aba.avaliar('window.innerWidth');
    console.log(
      `${nome} | volta=${saida.volta} sair=${saida.sair} | largura=${rolagem}/${janela} | ${arquivo}`,
    );

    if (!saida.volta) problemas.push(`${nome}: o cadastro não tem volta ao resumo da Central`);
    if (!saida.sair) problemas.push(`${nome}: o cadastro não tem como sair da sessão`);
    if (saida.paraFora) {
      problemas.push(`${nome}: o cabeçalho ainda oferece sair da área autenticada para o site`);
    }
    if (rolagem > janela + 1) {
      problemas.push(`${nome}: a página rola na horizontal (${rolagem} > ${janela})`);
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
console.log('\nSem problemas: moldura da Central verificada nas duas empresas.');
