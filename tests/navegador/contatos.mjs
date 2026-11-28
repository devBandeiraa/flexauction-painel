/**
 * Verificação no navegador dos contatos da empresa na Central (tarefa 4.6,
 * seção 5.2).
 *
 *     CHROMIUM_BIN=<chromium> node tests/navegador/contatos.mjs
 *
 * Um comando, três larguras, duas contas, e **falha** quando o console tem
 * erro, quando a página rola na horizontal, quando o formulário aparece para
 * quem não pode editar, quando a gravação ou a remoção não confirmam o que
 * fizeram, quando o contato que a Flex mantém aparece como campo editável ou
 * quando algum link leva a rota que esta fase não construiu.
 *
 * As duas contas são os dois desenhos possíveis da tela:
 *
 *  1. **administrador, no pior caso de texto** — nome de pessoa com 120
 *     caracteres, e-mail longo sem espaço, observação no teto de 600, um papel
 *     vindo do cadastro e os dois contatos que só a Flex mantém. É aqui que a
 *     tela rompe, se romper. Esta conta também grava, erra de propósito e
 *     remove;
 *  2. **perfil de consulta** — vê e não altera: nenhum campo, nenhum botão.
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
const ROTA = '/central/contatos';
const db = abrirBanco('var/flex-dev.sqlite');
const ts = new Date().toISOString();

// ---------------------------------------------------------------------------
// Massa
// ---------------------------------------------------------------------------

/** 120 caracteres: o teto de `LIMITE_CONTATO.nome`. */
const NOME_LONGO =
  'Maria Aparecida de Souza Albuquerque Bittencourt do Nascimento Filha de Oliveira Rodrigues ' +
  'Pereira da Silva Jun';

/** 600 caracteres: o teto de `LIMITE_CONTATO.observacao`. */
const OBSERVACAO_LONGA =
  'Atende de segunda a sexta, das 9h às 12h e das 14h às 17h, pelo telefone fixo do setor; ' +
  'fora desse horário, somente por e-mail, com resposta no próximo dia útil. Em período de ' +
  'fechamento contábil, entre o primeiro e o quinto dia útil de cada mês, as solicitações de ' +
  'segunda via de nota fiscal e de alteração de dados de cobrança devem ser enviadas com no ' +
  'mínimo quarenta e oito horas de antecedência, com o número do contrato no assunto da ' +
  'mensagem, para que a conferência seja feita antes do encerramento do período. Férias ' +
  'coletivas em janeiro: procurar o contato administrativo nesse intervalo.';

const CONTAS = [
  {
    rotulo: 'admin',
    org: 'org_verif46_a',
    usuario: 'usr_verif46_a',
    nome: 'Ana Admin',
    cnpj: '46222333000181',
    papel: 'rol_cli_admin',
    editavel: true,
    atua: true,
  },
  {
    rotulo: 'consulta',
    org: 'org_verif46_b',
    usuario: 'usr_verif46_b',
    nome: 'Caio Consulta',
    cnpj: '46222333000182',
    papel: 'rol_cli_consulta',
    editavel: false,
    atua: false,
  },
];

const LEAD = 'lead_verif46_a';
const CONTATO_DO_CADASTRO = 'ctt_verif46_a';

function limpar() {
  for (const c of CONTAS) {
    // A trilha não é apagada: `audit_log` é append-only (lib/auditoria.ts), e
    // a chave estrangeira da organização é ON DELETE SET NULL — as linhas desta
    // massa ficam sem empresa e fora do recorte de qualquer consulta da Central.
    db.run('DELETE FROM organization_contatos WHERE organization_id = ?', [c.org]);
    db.run('DELETE FROM lead_contatos WHERE organization_id = ?', [c.org]);
    db.run('DELETE FROM leads WHERE organization_id = ?', [c.org]);
    db.run('DELETE FROM sessions WHERE user_id = ?', [c.usuario]);
    db.run('DELETE FROM memberships WHERE user_id = ?', [c.usuario]);
    db.run('DELETE FROM users WHERE id = ?', [c.usuario]);
    db.run('DELETE FROM organizations WHERE id = ?', [c.org]);
  }
}

function contato(id, org, tipo, dados) {
  db.run(
    `INSERT INTO organization_contatos
       (id, organization_id, tipo, nome, email, telefone, cargo, observacao,
        origem_lead_contato_id, criado_em, atualizado_em)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    [
      id,
      org,
      tipo,
      dados.nome,
      dados.email ?? null,
      dados.telefone ?? null,
      dados.cargo ?? null,
      dados.observacao ?? null,
      dados.origem ?? null,
      ts,
      ts,
    ],
  );
}

function criarMassa() {
  limpar();
  for (const c of CONTAS) {
    db.run(
      `INSERT INTO organizations (id, razao_social, nome_fantasia, cnpj, status, status_em,
                                  criado_em, atualizado_em)
       VALUES (?, ?, ?, ?, 'PROSPECT', ?, ?, ?)`,
      [c.org, `Verificação 4.6 ${c.rotulo} Leilões Ltda`, `Verificação 4.6 ${c.rotulo}`, c.cnpj, ts, ts, ts],
    );
    db.run(
      `INSERT INTO users (id, escopo, nome, email, senha_hash, email_confirmado_em,
                          criado_em, atualizado_em)
       VALUES (?, 'CLIENTE', ?, ?, 'nao-usada', ?, ?, ?)`,
      [c.usuario, c.nome, `verif46${c.rotulo}@cliente.test`, ts, ts, ts],
    );
    db.run(
      `INSERT INTO memberships (id, user_id, organization_id, role_id, principal,
                                criado_em, atualizado_em)
       VALUES (?, ?, ?, ?, 1, ?, ?)`,
      [`mem_${c.usuario}`, c.usuario, c.org, c.papel, ts, ts],
    );

    // Financeiro no pior caso de texto: nome no teto, e-mail longo sem espaço
    // para quebrar, observação no teto.
    contato(`oct_fin_${c.rotulo}`, c.org, 'FINANCEIRO', {
      nome: NOME_LONGO,
      email: 'contas.a.pagar.e.a.receber.departamento.financeiro@companhianacionaldeleiloes.com.br',
      telefone: '4133334444',
      cargo: 'Coordenadora do departamento financeiro e de contas a pagar',
      observacao: OBSERVACAO_LONGA,
    });
    // Contatos que só a Flex mantém: aparecem em leitura, nunca como campo.
    contato(`oct_com_${c.rotulo}`, c.org, 'COMERCIAL', {
      nome: 'Joana Prado',
      email: 'joana@flexauction.test',
    });
    contato(`oct_leg_${c.rotulo}`, c.org, 'REPRESENTANTE_LEGAL', {
      nome: 'Roberto Nogueira',
      telefone: '4133330000',
    });
  }

  // Técnico vindo do cadastro, na conta que atua: é o que mostra a etiqueta
  // "Criado a partir do seu cadastro".
  const a = CONTAS[0];
  db.run(
    `INSERT INTO leads (id, organization_id, status, status_em, razao_social, cnpj,
                        criado_em, atualizado_em, enviado_em, protocolo)
     VALUES (?, ?, 'EM_ANALISE', ?, ?, ?, ?, ?, ?, 'FX-2026-00004601')`,
    [LEAD, a.org, ts, `Verificação 4.6 admin Leilões Ltda`, a.cnpj, ts, ts, ts],
  );
  db.run(
    `INSERT INTO lead_contatos (id, organization_id, lead_id, tipo, nome, email,
                                criado_em, atualizado_em)
     VALUES (?, ?, ?, 'TECNICO', 'Téo Técnico', 'teo@empresa.test', ?, ?)`,
    [CONTATO_DO_CADASTRO, a.org, LEAD, ts, ts],
  );
  contato(`oct_tec_${a.rotulo}`, a.org, 'TECNICO', {
    nome: 'Téo Técnico',
    email: 'teo@empresa.test',
    origem: CONTATO_DO_CADASTRO,
  });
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
 * porteiro recusaria a gravação.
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

const nav = await abrirNavegador(9379);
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
    erros: [...principal.querySelectorAll('[aria-invalid="true"]')].map((el) => el.getAttribute('name')),
    links: [...principal.querySelectorAll('a')].map((a) => ({
      href: new URL(a.getAttribute('href'), location.origin).pathname,
      protocolo: new URL(a.getAttribute('href'), location.origin).protocol,
      rotulo: texto(a),
    })),
    corpoTexto: texto(principal),
  });
})()`;

/** Rotas que existem nesta fase. Link para fora delas é promessa quebrada. */
const ROTAS_PERMITIDAS = ['/central', '/central/cadastro', '/central/minha-empresa', ROTA];

/** Campos que um formulário de contato pode ter. */
const CAMPOS_ESPERADOS = [
  'nomeContato',
  'emailContato',
  'telefoneContato',
  'cargoContato',
  'observacaoContato',
];

const PAPEIS_NA_TELA = ['Administrativo', 'Financeiro', 'Técnico ou operacional'];

/** Escreve num campo do formulário de um papel, pelo caminho que o React vê. */
function escrever(tipo, nome, valor) {
  return `(() => {
    const form = [...document.querySelectorAll('main#conteudo form')]
      .find((f) => f.querySelector('input[name=tipoContato][value=${tipo}]')
                && f.querySelector('[name=nomeContato]'));
    if (!form) return 'sem formulário de ${tipo}';
    const el = form.querySelector('[name="${nome}"]');
    if (!el) return 'sem campo ${nome}';
    const proto = el instanceof HTMLTextAreaElement
      ? HTMLTextAreaElement.prototype
      : HTMLInputElement.prototype;
    Object.getOwnPropertyDescriptor(proto, 'value').set.call(el, ${JSON.stringify(valor)});
    el.dispatchEvent(new Event('input', { bubbles: true }));
    el.dispatchEvent(new Event('change', { bubbles: true }));
    return 'ok';
  })()`;
}

/** Envia o formulário de salvar, ou o de remover, de um papel. */
function enviar(tipo, { remover = false } = {}) {
  return `(() => {
    const forms = [...document.querySelectorAll('main#conteudo form')]
      .filter((f) => f.querySelector('input[name=tipoContato][value=${tipo}]'));
    const form = forms.find((f) => ${remover ? '!' : ''}f.querySelector('[name=nomeContato]'));
    if (!form) return 'sem formulário de ${tipo}';
    form.requestSubmit(form.querySelector('button[type=submit]'));
    return 'enviado';
  })()`;
}

const esperar = (ms) => new Promise((r) => setTimeout(r, ms));

try {
  for (const conta of CONTAS) {
    const cookies = cookiesDe(conta);
    await aba.cookie(NOME_COOKIE.CLIENTE, cookies.sessao, '/central');
    await aba.cookie(cookies.csrf.nome, cookies.csrf.valor, '/');

    for (const [rotulo, largura, altura, celular] of LARGURAS) {
      const nome = `4-6-${conta.rotulo}-${rotulo}`;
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
      if (m.h1 !== 'Contatos da empresa') {
        problemas.push(`${nome}: a manchete é "${m.h1}" e deveria ser "Contatos da empresa"`);
      }
      if (!m.tituloDaAba.includes('Contatos')) {
        problemas.push(`${nome}: o título da aba não é o da tela ("${m.tituloDaAba}")`);
      }
      for (const papel of PAPEIS_NA_TELA) {
        if (!m.secoes.includes(papel)) {
          problemas.push(`${nome}: o papel "${papel}" não aparece como seção`);
        }
      }
      // O contato que a Flex mantém aparece em leitura, e dito como tal.
      for (const termo of ['Representante legal', 'Comercial']) {
        if (!m.termos.includes(termo)) {
          problemas.push(`${nome}: "${termo}" não aparece na lista de leitura`);
        }
      }
      if (!/Mantidos pela Flex/i.test(m.corpoTexto)) {
        problemas.push(`${nome}: a tela não diz quem mantém os contatos de leitura`);
      }

      const campos = m.campos.filter((c) => c !== null);
      if (conta.editavel) {
        const inesperados = campos.filter((c) => !CAMPOS_ESPERADOS.includes(c));
        if (inesperados.length > 0) {
          problemas.push(`${nome}: campo editável fora da lista ${JSON.stringify(inesperados)}`);
        }
        // Três papéis, cinco campos cada: menos que isso é formulário faltando.
        if (campos.filter((c) => c === 'nomeContato').length !== 3) {
          problemas.push(`${nome}: há ${campos.filter((c) => c === 'nomeContato').length} formulários de contato, e deveriam ser 3`);
        }
        if (!m.botoes.some((b) => /Informar contato/i.test(b))) {
          problemas.push(`${nome}: o papel vazio não oferece "Informar contato"`);
        }
        if (!m.botoes.some((b) => /Remover contato/i.test(b))) {
          problemas.push(`${nome}: o papel preenchido não oferece remoção`);
        }
        if (!/Criado a partir do seu cadastro/i.test(m.corpoTexto)) {
          problemas.push(`${nome}: o contato vindo do cadastro não é dito como tal`);
        }
      } else {
        if (campos.length > 0) {
          problemas.push(
            `${nome}: campo editável para quem não pode editar ${JSON.stringify(campos)}`,
          );
        }
        if (m.botoes.some((b) => /Salvar|Informar|Remover/i.test(b))) {
          problemas.push(`${nome}: botão de alteração para quem não pode editar`);
        }
        if (!/Quem administra a conta da sua empresa/i.test(m.corpoTexto)) {
          problemas.push(`${nome}: a tela não diz por que a edição não está aqui`);
        }
      }

      const forasDeRota = m.links.filter(
        // `mailto:` e `tel:` são o motivo de a tela existir: alcançar a pessoa.
        // O que o teste cobra é rota interna que a fase não construiu.
        (l) => l.protocolo.startsWith('http') && !ROTAS_PERMITIDAS.includes(l.href),
      );
      if (forasDeRota.length > 0) {
        problemas.push(`${nome}: link para rota inexistente ${JSON.stringify(forasDeRota)}`);
      }
    }

    if (!conta.atua) continue;

    // -----------------------------------------------------------------------
    // 1. Erro de validação, no caminho de quem esquece um campo.
    // -----------------------------------------------------------------------
    await aba.tamanho(1440, 900, false);
    await aba.ir(`${BASE}${ROTA}`, 1600);
    await aba.avaliar(escrever('ADMINISTRATIVO', 'emailContato', 'sem-nome@empresa.test'));
    await aba.avaliar(enviar('ADMINISTRATIVO'));
    await esperar(2500);

    const comErro = JSON.parse(await aba.avaliar(MEDIR));
    await aba.capturar(`${DESTINO}/4-6-admin-erro-1440.png`, true);
    console.log(`4-6-admin-erro | invalidos=${JSON.stringify(comErro.erros)}`);
    if (!comErro.erros.includes('nomeContato')) {
      problemas.push('validação: o campo sem nome não foi marcado como inválido');
    }
    if (!/Informe o nome do contato/i.test(comErro.corpoTexto)) {
      problemas.push('validação: a tela não diz o que está errado');
    }
    const naoGravou = db.one(
      `SELECT COUNT(*) AS n FROM organization_contatos
        WHERE organization_id = ? AND tipo = 'ADMINISTRATIVO'`,
      [conta.org],
    );
    if (Number(naoGravou?.n ?? 0) !== 0) {
      problemas.push('validação: a recusa gravou contato no banco');
    }

    // -----------------------------------------------------------------------
    // 2. Gravação: o papel vazio passa a ter gente.
    // -----------------------------------------------------------------------
    await aba.ir(`${BASE}${ROTA}`, 1600);
    await aba.avaliar(escrever('ADMINISTRATIVO', 'nomeContato', 'Paula Administrativa'));
    await aba.avaliar(escrever('ADMINISTRATIVO', 'emailContato', 'paula@empresa.test'));
    await aba.avaliar(escrever('ADMINISTRATIVO', 'telefoneContato', '(41) 3333-1212'));
    await aba.avaliar(enviar('ADMINISTRATIVO'));
    await esperar(2500);

    const salvo = JSON.parse(await aba.avaliar(MEDIR));
    await aba.capturar(`${DESTINO}/4-6-admin-salvo-1440.png`, true);
    console.log(`4-6-admin-salvo | avisos=${JSON.stringify(salvo.avisos).slice(0, 160)}`);

    if (!salvo.avisos.some((a) => /registrado/i.test(a))) {
      problemas.push('gravação: a tela não confirmou o contato novo');
    }
    if (!/Paula Administrativa/.test(salvo.corpoTexto)) {
      problemas.push('gravação: o contato novo não aparece no bloco do papel');
    }
    const gravado = db.one(
      `SELECT nome, telefone FROM organization_contatos
        WHERE organization_id = ? AND tipo = 'ADMINISTRATIVO' AND excluido_em IS NULL`,
      [conta.org],
    );
    if (gravado?.nome !== 'Paula Administrativa' || gravado?.telefone !== '4133331212') {
      problemas.push(`gravação: o banco ficou com ${JSON.stringify(gravado)}`);
    }
    const trilha = db.one(
      `SELECT COUNT(*) AS n FROM audit_log
        WHERE organization_id = ? AND acao = 'central.contato.salvo' AND campo = 'nome'`,
      [conta.org],
    );
    if (Number(trilha?.n ?? 0) !== 1) {
      problemas.push(`gravação: a trilha tem ${trilha?.n} linha(s) de nome, e deveria ter 1`);
    }

    // -----------------------------------------------------------------------
    // 3. Remoção: o papel volta a ficar vazio, e o histórico guarda a passagem.
    // -----------------------------------------------------------------------
    await aba.ir(`${BASE}${ROTA}`, 1600);
    await aba.avaliar(enviar('FINANCEIRO', { remover: true }));
    await esperar(2500);

    const removido = JSON.parse(await aba.avaliar(MEDIR));
    await aba.capturar(`${DESTINO}/4-6-admin-removido-1440.png`, true);
    console.log(`4-6-admin-removido | avisos=${JSON.stringify(removido.avisos).slice(0, 160)}`);

    if (!removido.avisos.some((a) => /Contato removido/i.test(a))) {
      problemas.push('remoção: a tela não confirmou a remoção');
    }
    const semFinanceiro = db.one(
      `SELECT COUNT(*) AS n FROM organization_contatos
        WHERE organization_id = ? AND tipo = 'FINANCEIRO' AND excluido_em IS NULL`,
      [conta.org],
    );
    if (Number(semFinanceiro?.n ?? 0) !== 0) {
      problemas.push('remoção: o contato financeiro continua vivo no banco');
    }
    if (!/contato removido/i.test(removido.corpoTexto)) {
      problemas.push('remoção: o histórico não registra a remoção');
    }
    const evento = db.one(
      `SELECT COUNT(*) AS n FROM audit_log
        WHERE organization_id = ? AND acao = 'central.contato.removido'`,
      [conta.org],
    );
    if (Number(evento?.n ?? 0) !== 1) {
      problemas.push(`remoção: a trilha tem ${evento?.n} evento(s), e deveria ter 1`);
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
console.log('\nSem problemas: contatos da empresa verificados nas duas contas.');
