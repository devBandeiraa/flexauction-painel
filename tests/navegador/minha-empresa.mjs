/**
 * Verificação no navegador de "Minha empresa" na Central (tarefa 4.3, seção 5.2).
 *
 *     CHROMIUM_BIN=<chromium> node tests/navegador/minha-empresa.mjs
 *
 * Um comando, três larguras, três contas, e **falha** quando o console tem
 * erro, quando a página rola na horizontal, quando o formulário aparece para
 * quem não pode editar, quando os dados sob conferência da Flex aparecem como
 * campo editável, quando a gravação não confirma o que mudou ou quando algum
 * link leva a rota que esta fase não construiu.
 *
 * As três contas são os três desenhos possíveis da tela:
 *
 *  1. **editável, no pior caso de texto** — razão social de banco de dados
 *     real, poderes do representante em 600 caracteres e nome fantasia no
 *     teto. É aqui que a tela rompe, se romper. Esta conta também grava: o
 *     script altera a cidade e cobra a confirmação e o histórico;
 *  2. **cadastro em rascunho** — a edição é no cadastro, então a tela fica em
 *     leitura e aponta para lá;
 *  3. **perfil de consulta** — vê e não altera: nenhum campo, nenhum botão.
 *
 * A massa é própria, criada e removida por este script.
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
const ROTA = '/central/minha-empresa';
const db = abrirBanco('var/flex-dev.sqlite');
const ts = new Date().toISOString();

// ---------------------------------------------------------------------------
// Massa
// ---------------------------------------------------------------------------

/** 600 caracteres: o teto de `LIMITE_EMPRESA.poderes`. */
const PODERES_LONGOS =
  'Poderes para representar a sociedade ativa e passivamente, em juízo ou fora dele, assinar ' +
  'contratos de prestação de serviços, instrumentos particulares e públicos, termos de adesão, ' +
  'aditivos contratuais e distratos, constituir procuradores, abrir, movimentar e encerrar ' +
  'contas bancárias, emitir, aceitar, endossar e avalizar títulos de crédito, transigir, ' +
  'renunciar a direitos, firmar compromissos de arbitragem, representar a sociedade perante ' +
  'órgãos públicos federais, estaduais e municipais, autarquias, juntas comerciais, cartórios ' +
  'e entidades de classe, nos limites do contrato social vigente e da ata de eleição.';

const CONTAS = [
  {
    rotulo: 'editavel',
    org: 'org_verif43_a',
    usuario: 'usr_verif43_a',
    razaoSocial:
      'Companhia Nacional de Leilões Judiciais e Patrimoniais do Vale do Rio Grande S.A.',
    fantasia: 'Companhia Nacional de Leilões Judiciais e Patrimoniais do Vale do Rio Grande',
    nome: 'Maria Aparecida de Souza Albuquerque Bittencourt do Nascimento Filha',
    cnpj: '43222333000181',
    papel: 'rol_cli_admin',
    lead: { id: 'lead_verif43_a', status: 'EM_ANALISE' },
    editavel: true,
    grava: true,
  },
  {
    rotulo: 'rascunho',
    org: 'org_verif43_b',
    usuario: 'usr_verif43_b',
    razaoSocial: 'Verificação 4.3 Rascunho Leilões Ltda',
    fantasia: 'Verificação 4.3 Rascunho',
    nome: 'Ana Admin',
    cnpj: '43222333000182',
    papel: 'rol_cli_admin',
    lead: { id: 'lead_verif43_b', status: 'RASCUNHO' },
    editavel: false,
    grava: false,
  },
  {
    rotulo: 'consulta',
    org: 'org_verif43_c',
    usuario: 'usr_verif43_c',
    razaoSocial: 'Verificação 4.3 Consulta Leilões Ltda',
    fantasia: 'Verificação 4.3 Consulta',
    nome: 'Caio Consulta',
    cnpj: '43222333000183',
    papel: 'rol_cli_consulta',
    lead: { id: 'lead_verif43_c', status: 'EM_ANALISE' },
    editavel: false,
    grava: false,
  },
];

function limpar() {
  for (const c of CONTAS) {
    // A trilha não é apagada: `audit_log` é append-only (lib/auditoria.ts), e
    // a chave estrangeira da organização é ON DELETE SET NULL — as linhas desta
    // massa ficam sem empresa e fora do recorte de qualquer consulta da Central.
    db.run('DELETE FROM leads WHERE id = ?', [c.lead.id]);
    db.run('DELETE FROM sessions WHERE user_id = ?', [c.usuario]);
    db.run('DELETE FROM memberships WHERE user_id = ?', [c.usuario]);
    db.run('DELETE FROM users WHERE id = ?', [c.usuario]);
    db.run('DELETE FROM organizations WHERE id = ?', [c.org]);
  }
}

function criarMassa() {
  limpar();
  for (const c of CONTAS) {
    db.run(
      `INSERT INTO organizations (id, razao_social, nome_fantasia, cnpj, status, status_em,
                                  cep, logradouro, numero, bairro, cidade, uf,
                                  email_geral, telefone_geral,
                                  representante_nome, representante_cargo, representante_poderes,
                                  observacao_interna, criado_em, atualizado_em)
       VALUES (?, ?, ?, ?, 'PROSPECT', ?, '80010010', 'Rua XV de Novembro', '1000', 'Centro',
               'Curitiba', 'PR', ?, '4133334444', ?, 'Sócia-administradora', ?,
               'Observação interna da equipe: nunca deve aparecer na Central.', ?, ?)`,
      [
        c.org,
        c.razaoSocial,
        c.fantasia,
        c.cnpj,
        ts,
        `verif43${c.rotulo}@empresa.test`,
        c.nome,
        PODERES_LONGOS,
        ts,
        ts,
      ],
    );
    db.run(
      `INSERT INTO users (id, escopo, nome, email, senha_hash, email_confirmado_em,
                          criado_em, atualizado_em)
       VALUES (?, 'CLIENTE', ?, ?, 'nao-usada', ?, ?, ?)`,
      [c.usuario, c.nome, `verif43${c.rotulo}@cliente.test`, ts, ts, ts],
    );
    db.run(
      `INSERT INTO memberships (id, user_id, organization_id, role_id, principal,
                                criado_em, atualizado_em)
       VALUES (?, ?, ?, ?, 1, ?, ?)`,
      [`mem_${c.usuario}`, c.usuario, c.org, c.papel, ts, ts],
    );
    db.run(
      `INSERT INTO leads (id, organization_id, status, status_em, razao_social, cnpj,
                          criado_em, atualizado_em, enviado_em, protocolo)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        c.lead.id,
        c.org,
        c.lead.status,
        ts,
        c.razaoSocial,
        c.cnpj,
        ts,
        ts,
        c.lead.status === 'RASCUNHO' ? null : ts,
        c.lead.status === 'RASCUNHO' ? null : `FX-2026-0000430${CONTAS.indexOf(c) + 1}`,
      ],
    );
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
 * Sessão e cofre de CSRF da conta.
 *
 * O cookie de CSRF entra aqui porque esta tela **grava**: em produção ele é
 * emitido no login (`rotacionarCsrfParaSessao`), e uma sessão criada direto no
 * banco nasce sem ele — a página renderizaria o campo `_csrf` vazio e o
 * porteiro recusaria a gravação. Gerar o par cookie/token com o mesmo vínculo
 * da sessão é o que reproduz o estado de quem entrou pela tela de login; não é
 * contornar a proteção, é chegar autenticado com ela.
 */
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

const nav = await abrirNavegador(9376);
const aba = await novaAba(nav);

const problemas = [];

const LARGURAS = [
  ['1440', 1440, 900, false],
  ['390', 390, 844, true],
  ['320', 320, 700, true],
];

/** O que a tela afirma: seções, campos, botões, avisos e destino dos links. */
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
    campos: [...principal.querySelectorAll('input:not([type=hidden]), select, textarea')]
      .filter(visivel)
      .map((el) => el.getAttribute('name')),
    botoes: [...principal.querySelectorAll('button')].filter(visivel).map(texto),
    avisos: [...principal.querySelectorAll('[role=status], [role=alert]')].filter(visivel).map(texto),
    termos: [...principal.querySelectorAll('dt')].filter(visivel).map(texto),
    links: [...principal.querySelectorAll('a')].map((a) => ({
      href: new URL(a.getAttribute('href'), location.origin).pathname,
      rotulo: texto(a),
    })),
    corpoTexto: texto(principal),
  });
})()`;

/** Rotas que existem nesta fase. Link para fora delas é promessa quebrada. */
const ROTAS_PERMITIDAS = ['/central', '/central/cadastro', ROTA];

/** Campos que o formulário pode ter. Qualquer outro é dado sob aprovação solto. */
const CAMPOS_ESPERADOS = [
  'nomeFantasia',
  'inscricaoEstadual',
  'inscricaoMunicipal',
  'cep',
  'logradouro',
  'numero',
  'complemento',
  'bairro',
  'cidade',
  'uf',
  'site',
  'emailGeral',
  'telefoneGeral',
];

/** Escreve num campo não controlado pelo caminho que o React reconhece. */
function escrever(nome, valor) {
  return `(() => {
    const el = document.querySelector('main#conteudo [name="${nome}"]');
    if (!el) return 'sem campo ${nome}';
    const proto = el instanceof HTMLSelectElement
      ? HTMLSelectElement.prototype
      : HTMLInputElement.prototype;
    Object.getOwnPropertyDescriptor(proto, 'value').set.call(el, ${JSON.stringify(valor)});
    el.dispatchEvent(new Event('input', { bubbles: true }));
    el.dispatchEvent(new Event('change', { bubbles: true }));
    return 'ok';
  })()`;
}

try {
  for (const conta of CONTAS) {
    const cookies = cookiesDe(conta);
    await aba.cookie(NOME_COOKIE.CLIENTE, cookies.sessao, '/central');
    await aba.cookie(cookies.csrf.nome, cookies.csrf.valor, '/');

    for (const [rotulo, largura, altura, celular] of LARGURAS) {
      const nome = `4-3-${conta.rotulo}-${rotulo}`;
      await aba.tamanho(largura, altura, celular);
      await aba.ir(`${BASE}${ROTA}`, 1600);

      const rolagem = await aba.avaliar('document.documentElement.scrollWidth');
      const janela = await aba.avaliar('window.innerWidth');
      const m = JSON.parse(await aba.avaliar(MEDIR));
      const arquivo = await aba.capturar(`${DESTINO}/${nome}.png`, true);
      console.log(
        `${nome} | h1="${m.h1}" | campos=${m.campos.length} | botoes=${m.botoes.length} | ` +
          `largura=${rolagem}/${janela} | ${arquivo}`,
      );

      if (rolagem > janela + 1) {
        problemas.push(`${nome}: a página rola na horizontal (${rolagem} > ${janela})`);
      }
      if (m.h1 !== 'Minha empresa') {
        problemas.push(`${nome}: a manchete é "${m.h1}" e deveria ser "Minha empresa"`);
      }
      if (!m.tituloDaAba.includes('Minha empresa')) {
        problemas.push(`${nome}: o título da aba não é o da tela ("${m.tituloDaAba}")`);
      }
      // A identificação sob conferência da Flex aparece sempre, e sempre como
      // leitura: ela é o que identifica a empresa no contrato.
      for (const termo of ['Razão social', 'CNPJ', 'Representante legal']) {
        if (!m.termos.includes(termo)) {
          problemas.push(`${nome}: "${termo}" não aparece na identificação`);
        }
      }
      // A observação da equipe é dado interno: nem no texto, nem no HTML.
      if (/Observação interna/i.test(m.corpoTexto)) {
        problemas.push(`${nome}: observação interna da equipe apareceu na Central`);
      }

      const campos = m.campos.filter((c) => c !== null);
      if (conta.editavel) {
        const inesperados = campos.filter((c) => !CAMPOS_ESPERADOS.includes(c));
        if (inesperados.length > 0) {
          problemas.push(`${nome}: campo editável fora da lista ${JSON.stringify(inesperados)}`);
        }
        if (!campos.includes('cidade') || !campos.includes('emailGeral')) {
          problemas.push(`${nome}: o formulário não traz os campos editáveis`);
        }
        if (!m.botoes.some((b) => /Salvar/i.test(b))) {
          problemas.push(`${nome}: o formulário não tem botão de salvar`);
        }
      } else {
        if (campos.length > 0) {
          problemas.push(
            `${nome}: campo editável para quem não pode editar ${JSON.stringify(campos)}`,
          );
        }
        if (m.botoes.some((b) => /Salvar/i.test(b))) {
          problemas.push(`${nome}: botão de salvar para quem não pode editar`);
        }
        if (!/não os altera|preenchidos no seu cadastro/i.test(m.corpoTexto)) {
          problemas.push(`${nome}: a tela não diz por que a edição não está aqui`);
        }
      }

      const forasDeRota = m.links.filter((l) => !ROTAS_PERMITIDAS.includes(l.href));
      if (forasDeRota.length > 0) {
        problemas.push(`${nome}: link para rota inexistente ${JSON.stringify(forasDeRota)}`);
      }
    }

    // -----------------------------------------------------------------------
    // Gravação, no fluxo que a pessoa faz: muda a cidade, salva, confere a
    // confirmação na tela e a linha nova no histórico.
    // -----------------------------------------------------------------------
    if (!conta.grava) continue;

    await aba.tamanho(1440, 900, false);
    await aba.ir(`${BASE}${ROTA}`, 1600);
    await aba.avaliar(escrever('cidade', 'Londrina'));
    await aba.avaliar(escrever('complemento', 'Conjunto 1201, Torre Norte, Edifício Centro Cívico'));
    // O formulário do conteúdo, não o primeiro da página: o cabeçalho da
    // moldura tem o seu, o de sair, e enviar o botão de um para o outro é
    // `TypeError` — foi o que esta linha já fez uma vez.
    await aba.avaliar(
      `(() => {
         const form = document.querySelector('main#conteudo form');
         form.requestSubmit(form.querySelector('button[type=submit]'));
         return 'enviado';
       })()`,
    );
    await new Promise((r) => setTimeout(r, 2500));

    const depois = JSON.parse(await aba.avaliar(MEDIR));
    await aba.capturar(`${DESTINO}/4-3-${conta.rotulo}-salvo-1440.png`, true);
    console.log(`4-3-${conta.rotulo}-salvo | avisos=${JSON.stringify(depois.avisos).slice(0, 160)}`);

    if (!depois.avisos.some((a) => /Dados atualizados/i.test(a))) {
      problemas.push('gravação: a tela não confirmou a alteração');
    }
    if (!/Cidade/.test(depois.corpoTexto) || !/Londrina/.test(depois.corpoTexto)) {
      problemas.push('gravação: o histórico não mostra o campo alterado');
    }
    const gravado = db.one('SELECT cidade FROM organizations WHERE id = ?', [conta.org]);
    if (gravado?.cidade !== 'Londrina') {
      problemas.push(`gravação: o banco ficou com cidade="${gravado?.cidade}"`);
    }
    const trilha = db.one(
      `SELECT COUNT(*) AS n FROM audit_log
        WHERE organization_id = ? AND acao = 'central.dados_empresa.alterado' AND campo = 'cidade'`,
      [conta.org],
    );
    if (Number(trilha?.n ?? 0) !== 1) {
      problemas.push(`gravação: a trilha tem ${trilha?.n} linha(s) de cidade, e deveria ter 1`);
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
console.log('\nSem problemas: "Minha empresa" verificada nas três contas.');
