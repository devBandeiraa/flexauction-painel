/**
 * Verificação no navegador do ciclo da proposta (tarefa 3.12).
 *
 * Um comando, três larguras, e **falha** quando o console tem erro ou a página
 * rola na horizontal:
 *
 *     CHROMIUM_BIN=<chromium> node tests/navegador/ciclo-proposta.mjs
 *
 * Mesmo desenho de `construtor-proposta.mjs`: a massa é semeada pelas funções
 * de verdade (`criarProposta`, `definirCondicoes`, `adicionarItem`,
 * `enviarProposta`, `registrarDecisaoDaProposta`, `abrirVersaoNova`), com o
 * relógio injetado para que "validade vencida" seja um fato do banco e não uma
 * data escrita à mão. Idempotente.
 *
 * ---------------------------------------------------------------------------
 * Os estados, e por que cada um existe
 * ---------------------------------------------------------------------------
 *  1. **pronta**: rascunho sem pendência — o painel oferece "Enviar à empresa";
 *  2. **pendente**: rascunho recém-criado — o envio fica inerte e a frase manda
 *     ler o que falta;
 *  3. **enviada**: as três respostas e a revisão, com a evidência de quem
 *     apresentou;
 *  4. **recusa aberta**: o campo de motivo revelado no lugar, sem modal;
 *  5. **aceita**: nenhuma ação, e a frase que diz que nada foi liberado;
 *  6. **recusada no pior caso**: motivo de 2.000 caracteres sem espaço, que é
 *     o texto que estoura largura de coluna;
 *  7. **expirada**: validade no passado, registrada com o relógio adiantado;
 *  8. **revisada**: versão 2 aberta, com a versão 1 inteira no histórico.
 */
import { carregarEnvLocal } from '../../lib/config/env-local.ts';
carregarEnvLocal();

const { abrirBanco } = await import('../../lib/db/driver.ts');
const { criarSessao } = await import('../../lib/auth/sessao.ts');
const { NOME_COOKIE } = await import('../../lib/auth/cookie.ts');
const { criarProposta, definirCondicoes, adicionarItem } = await import(
  '../../lib/propostas/montagem.ts'
);
const { enviarProposta, registrarDecisaoDaProposta, abrirVersaoNova } = await import(
  '../../lib/propostas/ciclo.ts'
);
const { definirEscritor } = await import('../../lib/log.ts');
const { abrirNavegador, novaAba } = await import('./cdp.mjs');

// A massa grava muita trilha, e cada linha ia para a saída: o que se lê aqui é
// o resultado das telas.
definirEscritor(() => {});

const BASE = process.env.APP_URL ?? process.env.VERIF_BASE ?? 'http://localhost:3001';
const DESTINO = process.argv[2] ?? 'docs/relatorios/capturas/fase-3';
const db = abrirBanco('var/flex-dev.sqlite');
const ts = new Date().toISOString();

/** O relógio da massa: o envio acontece antes da validade, a decisão depois. */
const ANTES = new Date('2026-11-01T12:00:00.000Z');
const DEPOIS = new Date('2026-12-02T12:00:00.000Z');
const VALIDADE = '2026-12-01';

const OPERADOR = 'usr_verif_312';

function garantirOperador() {
  const existe = db.one('SELECT id FROM users WHERE id = ?', [OPERADOR]);
  if (!existe) {
    db.run(
      `INSERT INTO users (id, escopo, nome, email, senha_hash, criado_em, atualizado_em)
       VALUES (?, 'FLEX', 'Verificação 3.12', 'verif312@flex.test', 'nao-usada', ?, ?)`,
      [OPERADOR, ts, ts],
    );
    db.run(
      `INSERT INTO memberships (id, user_id, organization_id, role_id, principal,
                                criado_em, atualizado_em)
       VALUES ('mem_verif_312', ?, NULL, 'rol_admin_master', 1, ?, ?)`,
      [OPERADOR, ts, ts],
    );
  }
  return db.one('SELECT id, nome, email FROM users WHERE id = ?', [OPERADOR]);
}

const operador = garantirOperador();

const ctx = {
  userId: operador.id,
  organizationId: null,
  escopo: 'FLEX',
  papel: 'ADMIN_MASTER',
  permissoes: new Set(
    db
      .query(
        `SELECT p.chave FROM role_permissions rp
           JOIN permissions p ON p.id = rp.permission_id
          WHERE rp.role_id = 'rol_admin_master'`,
      )
      .map((l) => l.chave),
  ),
};

const contextoEm = (agora) => ({
  ator: { tipo: 'USUARIO', userId: operador.id, nome: operador.nome, email: operador.email },
  origem: { area: 'PAINEL', ip: '127.0.0.1', userAgent: 'verificar-3-12' },
  agora,
});

function empresaComCadastro({ id, razao, cnpj }) {
  const leadId = `led_${id}`;
  db.run('DELETE FROM leads WHERE organization_id = ?', [id]);
  db.run('DELETE FROM propostas WHERE organization_id = ?', [id]);
  db.run('DELETE FROM organizations WHERE id = ?', [id]);
  db.run(
    `INSERT INTO organizations (id, razao_social, cnpj, status, status_em, criado_em, atualizado_em)
     VALUES (?, ?, ?, 'PROSPECT', ?, ?, ?)`,
    [id, razao, cnpj, ts, ts, ts],
  );
  db.run(
    `INSERT INTO leads (id, organization_id, status, status_em, protocolo, enviado_em,
                        razao_social, cnpj, cep, logradouro, numero, bairro, cidade, uf,
                        email_geral, telefone_geral, representante_nome, representante_cargo,
                        criado_em, atualizado_em)
     VALUES (?, ?, 'NEGOCIACAO', ?, ?, ?, ?, ?, '80010000', 'Rua das Flores', '120',
             'Centro', 'Curitiba', 'PR', 'contato@verif.test', '4133221100',
             'Ana Pereira', 'Sócia', ?, ?)`,
    [leadId, id, ts, `FX-312-${id.replace("org_verif312_", "").toUpperCase()}`, ts, razao, cnpj, ts, ts],
  );
  return { organizacao: id, leadId };
}

function exigir(resultado, oque) {
  if (!resultado.ok) {
    throw new Error(`a massa falhou em ${oque}: ${resultado.motivo} (${resultado.campo ?? '—'})`);
  }
  return resultado;
}

/**
 * Proposta montada ao ponto de poder ser enviada.
 *
 * `escopoLongo` e `descricaoLonga` existem para o caso 6: o pior caso precisa
 * do texto que estoura coluna, e os demais precisam de texto que se lê.
 */
function propostaMontada({ sufixo, razao, cnpj, titulo, descricao, escopo }) {
  const alvo = empresaComCadastro({ id: `org_verif312_${sufixo}`, razao, cnpj });
  const criada = exigir(
    criarProposta(db, ctx, { organizacao: alvo.organizacao, titulo, leadId: alvo.leadId }, contextoEm(ANTES)),
    'criar a proposta',
  );
  exigir(
    definirCondicoes(
      db,
      ctx,
      {
        organizacao: alvo.organizacao,
        propostaId: criada.propostaId,
        prazoMeses: 24,
        fidelidadeMeses: 12,
        periodicidade: 'MENSAL',
        diaVencimento: 10,
        condicoesPagamento: 'Implantação em três parcelas iguais, a primeira na assinatura.',
        indiceReajuste: 'IPCA',
        reajustePeriodicidadeMeses: 12,
        escopo,
        validaAte: VALIDADE,
        notaInterna: 'Margem aprovada pelo diretor comercial.',
      },
      contextoEm(ANTES),
    ),
    'gravar as condições',
  );
  exigir(
    adicionarItem(
      db,
      ctx,
      {
        organizacao: alvo.organizacao,
        propostaId: criada.propostaId,
        categoria: 'MENSALIDADE',
        recorrencia: 'MENSAL',
        descricao,
        quantidade: 1,
        valorUnitarioCentavos: 480_000,
      },
      contextoEm(ANTES),
    ),
    'lançar a mensalidade',
  );
  exigir(
    adicionarItem(
      db,
      ctx,
      {
        organizacao: alvo.organizacao,
        propostaId: criada.propostaId,
        categoria: 'IMPLANTACAO',
        recorrencia: 'UNICA',
        descricao: 'Implantação, migração do acervo e treinamento',
        quantidade: 1,
        valorUnitarioCentavos: 1_250_000,
      },
      contextoEm(ANTES),
    ),
    'lançar a implantação',
  );
  return { ...alvo, propostaId: criada.propostaId };
}

const ESCOPO =
  'Plataforma de leilões, dois pregões simultâneos, cadastro ilimitado de lotes e ' +
  'suporte em horário comercial.';

// 1. Pronta para enviar.
const pronta = propostaMontada({
  sufixo: 'pronta',
  razao: 'Leilões Aurora Ltda',
  cnpj: '44111111000191',
  titulo: 'Plano Aurora, pronto para apresentar',
  descricao: 'Plataforma de leilões, plano Aurora',
  escopo: ESCOPO,
});

// 2. Pendente: recém-criada, sem condição e sem item.
const alvoPendente = empresaComCadastro({
  id: 'org_verif312_pendente',
  razao: 'Martelo Digital Leilões Ltda',
  cnpj: '44222222000192',
});
const propostaPendente = exigir(
  criarProposta(
    db,
    ctx,
    {
      organizacao: alvoPendente.organizacao,
      titulo: 'Plano Martelo, primeira conversa',
      leadId: alvoPendente.leadId,
    },
    contextoEm(ANTES),
  ),
  'criar a proposta pendente',
).propostaId;

// 3. Enviada, aguardando resposta.
const enviada = propostaMontada({
  sufixo: 'enviada',
  razao: 'Praça Leilões e Avaliações Ltda',
  cnpj: '44333333000193',
  titulo: 'Plano Praça 2026, 24 meses',
  descricao: 'Plataforma de leilões, plano Praça',
  escopo: ESCOPO,
});
exigir(
  await enviarProposta(db, ctx, { organizacao: enviada.organizacao, propostaId: enviada.propostaId }, contextoEm(ANTES)),
  'enviar a proposta',
);

// 5. Aceita.
const aceita = propostaMontada({
  sufixo: 'aceita',
  razao: 'Arremate Gestão de Ativos Ltda',
  cnpj: '44444444000194',
  titulo: 'Plano Arremate 2026',
  descricao: 'Plataforma de leilões, plano Arremate',
  escopo: ESCOPO,
});
exigir(
  await enviarProposta(db, ctx, { organizacao: aceita.organizacao, propostaId: aceita.propostaId }, contextoEm(ANTES)),
  'enviar a aceita',
);
exigir(
  registrarDecisaoDaProposta(
    db,
    ctx,
    { organizacao: aceita.organizacao, propostaId: aceita.propostaId, decisao: 'ACEITA' },
    contextoEm(DEPOIS),
  ),
  'registrar o aceite',
);

// 6. Recusada no pior caso: motivo de 2.000 caracteres sem espaço.
const recusada = propostaMontada({
  sufixo: 'recusada',
  razao:
    'Companhia Brasileira de Leilões, Avaliações Patrimoniais e Gestão de Ativos Judiciais do Sul S.A.',
  cnpj: '44555555000195',
  titulo: 'R'.repeat(160),
  descricao: 'x'.repeat(200),
  escopo: `${'Escopo extenso sem quebra: '}${'e'.repeat(400)} ${'palavra '.repeat(1150)}`.slice(0, 10_000),
});
exigir(
  await enviarProposta(db, ctx, { organizacao: recusada.organizacao, propostaId: recusada.propostaId }, contextoEm(ANTES)),
  'enviar a recusada',
);
exigir(
  registrarDecisaoDaProposta(
    db,
    ctx,
    {
      organizacao: recusada.organizacao,
      propostaId: recusada.propostaId,
      decisao: 'RECUSADA',
      motivo: 'm'.repeat(2000),
    },
    contextoEm(DEPOIS),
  ),
  'registrar a recusa',
);

// 7. Expirada: enviada antes da validade, expirada depois dela.
const expirada = propostaMontada({
  sufixo: 'expirada',
  razao: 'Pregão Sul Leilões Ltda',
  cnpj: '44666666000196',
  titulo: 'Plano Pregão Sul, sem resposta',
  descricao: 'Plataforma de leilões, plano Pregão Sul',
  escopo: ESCOPO,
});
exigir(
  await enviarProposta(db, ctx, { organizacao: expirada.organizacao, propostaId: expirada.propostaId }, contextoEm(ANTES)),
  'enviar a expirada',
);
exigir(
  registrarDecisaoDaProposta(
    db,
    ctx,
    { organizacao: expirada.organizacao, propostaId: expirada.propostaId, decisao: 'EXPIRADA' },
    contextoEm(DEPOIS),
  ),
  'registrar a expiração',
);

// 8. Revisada: versão 2 aberta depois de uma recusa.
const revisada = propostaMontada({
  sufixo: 'revisada',
  razao: 'Lance Certo Leilões Ltda',
  cnpj: '44777777000197',
  titulo: 'Plano Lance Certo, segunda rodada',
  descricao: 'Plataforma de leilões, plano Lance Certo',
  escopo: ESCOPO,
});
exigir(
  await enviarProposta(db, ctx, { organizacao: revisada.organizacao, propostaId: revisada.propostaId }, contextoEm(ANTES)),
  'enviar a revisada',
);
exigir(
  registrarDecisaoDaProposta(
    db,
    ctx,
    {
      organizacao: revisada.organizacao,
      propostaId: revisada.propostaId,
      decisao: 'RECUSADA',
      motivo: 'Preço acima do orçamento aprovado para 2027.',
    },
    contextoEm(DEPOIS),
  ),
  'registrar a recusa da revisada',
);
exigir(
  abrirVersaoNova(
    db,
    ctx,
    { organizacao: revisada.organizacao, propostaId: revisada.propostaId },
    contextoEm(DEPOIS),
  ),
  'abrir a versão 2',
);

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

const nav = await abrirNavegador(9349);
const aba = await novaAba(nav);
await aba.cookie(NOME_COOKIE.FLEX, token, '/admin');

/**
 * Abre o campo de motivo clicando no botão, como a pessoa faz.
 *
 * O clique é por texto do botão: é o que a pessoa vê, e um seletor de classe
 * passaria a apontar para o lugar errado no primeiro ajuste de estilo.
 */
const ABRIR_RECUSA = `
  (() => {
    const botao = [...document.querySelectorAll('button')]
      .find((b) => b.textContent.trim() === 'Registrar recusa');
    if (!botao) return 'botao-nao-encontrado';
    botao.click();
    return 'clicado';
  })()
`;

/**
 * Abre o passo de aceite. Usado pela tela e pelas três medições da 3.27: o
 * foco tem de sair do `<body>`, o `Esc` tem de fechar o passo e o foco tem de
 * voltar ao botão que o abriu.
 */
const ABRIR_ACEITE = `
  (() => {
    const botao = [...document.querySelectorAll('button')]
      .find((b) => b.textContent.trim() === 'Registrar aceite');
    if (!botao) return 'botao-nao-encontrado';
    botao.click();
    return 'clicado';
  })()
`;

const telas = [
  ['3-12-01-pronta-desktop', `/admin/propostas/${pronta.propostaId}`, 1440, 1000, false],
  ['3-12-02-pendente-desktop', `/admin/propostas/${propostaPendente}`, 1440, 1000, false],
  ['3-12-03-enviada-desktop', `/admin/propostas/${enviada.propostaId}`, 1440, 1000, false],
  ['3-12-04-recusa-aberta-desktop', `/admin/propostas/${enviada.propostaId}`, 1440, 1000, false, ABRIR_RECUSA],
  ['3-12-05-aceita-desktop', `/admin/propostas/${aceita.propostaId}`, 1440, 1000, false],
  ['3-12-06-recusada-pior-desktop', `/admin/propostas/${recusada.propostaId}`, 1440, 1000, false],
  ['3-12-07-expirada-desktop', `/admin/propostas/${expirada.propostaId}`, 1440, 1000, false],
  ['3-12-08-revisada-desktop', `/admin/propostas/${revisada.propostaId}`, 1440, 1000, false],
  ['3-12-09-enviada-celular', `/admin/propostas/${enviada.propostaId}`, 390, 844, true],
  ['3-12-10-recusa-aberta-celular', `/admin/propostas/${enviada.propostaId}`, 390, 844, true, ABRIR_RECUSA],
  ['3-12-11-recusada-pior-celular', `/admin/propostas/${recusada.propostaId}`, 390, 844, true],
  ['3-12-12-revisada-celular', `/admin/propostas/${revisada.propostaId}`, 390, 844, true],
  ['3-12-13-enviada-320', `/admin/propostas/${enviada.propostaId}`, 320, 700, true],
  ['3-12-14-recusa-aberta-320', `/admin/propostas/${enviada.propostaId}`, 320, 700, true, ABRIR_RECUSA],
  ['3-12-15-recusada-pior-320', `/admin/propostas/${recusada.propostaId}`, 320, 700, true],
  ['3-12-16-aceite-aberto-desktop', `/admin/propostas/${enviada.propostaId}`, 1440, 1000, false, ABRIR_ACEITE],
  ['3-12-17-aceite-aberto-320', `/admin/propostas/${enviada.propostaId}`, 320, 700, true, ABRIR_ACEITE],
];

const problemas = [];

for (const [nome, caminho, largura, altura, celular, antesDaCaptura] of telas) {
  await aba.tamanho(largura, altura, celular);
  await aba.ir(`${BASE}${caminho}`, 1600);
  if (antesDaCaptura) {
    const resposta = await aba.avaliar(antesDaCaptura);
    if (resposta !== 'clicado') {
      problemas.push(`${nome}: o gesto antes da captura não aconteceu (${String(resposta)})`);
    }
    // Um quadro para o campo revelado entrar e o foco assentar.
    await aba.avaliar('new Promise((r) => setTimeout(r, 350))');
  }
  const titulo = await aba.avaliar('document.title');
  const h1 = await aba.avaliar("document.querySelector('h1')?.textContent ?? '(sem h1)'");
  const rolagem = await aba.avaliar('document.documentElement.scrollWidth');
  const visivel = await aba.avaliar('window.innerWidth');
  const arquivo = await aba.capturar(`${DESTINO}/${nome}.png`, true);

  if (rolagem > visivel + 1) {
    problemas.push(`${nome}: a página rola na horizontal (${rolagem} > ${visivel})`);
  }
  console.log(
    `${nome} | ${titulo} | h1=${String(h1).slice(0, 48)} | largura=${rolagem}/${visivel} | ${arquivo}`,
  );
}

// ---------------------------------------------------------------------------
// Itens 7 e 8 da auditoria de interface: a trava do envio e o foco do aceite
// ---------------------------------------------------------------------------
// Nenhum dos três aparece em captura: foco e `Esc` são comportamento, e um
// botão travado por `disabled` é indistinguível, na imagem, de um travado por
// `aria-disabled`.

await aba.tamanho(1440, 1000, false);
await aba.ir(`${BASE}/admin/propostas/${propostaPendente}`, 1600);
const trava = JSON.parse(
  await aba.avaliar(`
    (() => {
      const botao = [...document.querySelectorAll('button')]
        .find((b) => b.textContent.trim().startsWith('Enviar à empresa'));
      if (!botao) return JSON.stringify({ achou: false });
      const id = botao.getAttribute('aria-describedby');
      const frase = id ? document.getElementById(id) : null;
      return JSON.stringify({
        achou: true,
        desabilitado: botao.disabled,
        inerte: botao.getAttribute('aria-disabled') === 'true',
        alcancavel: botao.tabIndex >= 0,
        explica: Boolean(frase && frase.textContent.includes('Antes de enviar')),
      });
    })()
  `),
);
if (!trava.achou) {
  problemas.push('trava do envio: o botão "Enviar à empresa" não está na proposta pendente');
} else {
  if (trava.desabilitado) problemas.push('trava do envio: o botão está travado por disabled');
  if (!trava.inerte) problemas.push('trava do envio: falta aria-disabled no botão travado');
  if (!trava.alcancavel) problemas.push('trava do envio: o botão saiu da ordem de tabulação');
  if (!trava.explica) {
    problemas.push('trava do envio: o aria-describedby não aponta a frase que explica a trava');
  }
  console.log(
    `trava do envio: inerte=${trava.inerte} alcançável=${trava.alcancavel} explicada=${trava.explica}`,
  );
}

await aba.ir(`${BASE}/admin/propostas/${enviada.propostaId}`, 1600);
await aba.avaliar(ABRIR_ACEITE);
await aba.avaliar('new Promise((r) => setTimeout(r, 350))');
const focoAberto = await aba.avaliar(
  "document.activeElement === document.body ? 'body' : (document.activeElement.getAttribute('aria-label') ?? document.activeElement.tagName)",
);
if (String(focoAberto) !== 'Confirmar o aceite desta versão') {
  problemas.push(`aceite: ao abrir, o foco ficou em "${focoAberto}" em vez do passo`);
}
// `Esc` fecha sem gravar, e o foco volta ao botão que abriu o passo.
await aba.tecla('Escape');
await aba.avaliar('new Promise((r) => setTimeout(r, 350))');
const depoisDoEsc = JSON.parse(
  await aba.avaliar(`
    JSON.stringify({
      fechou: ![...document.querySelectorAll('button')].some(
        (b) => b.textContent.trim() === 'Confirmar o aceite',
      ),
      foco: document.activeElement === document.body
        ? 'body'
        : document.activeElement.textContent.trim(),
    })
  `),
);
if (!depoisDoEsc.fechou) problemas.push('aceite: o Esc não fechou o passo');
if (depoisDoEsc.foco !== 'Registrar aceite') {
  problemas.push(`aceite: depois do Esc o foco ficou em "${depoisDoEsc.foco}"`);
}
console.log(
  `aceite: foco=${focoAberto} | esc fechou=${depoisDoEsc.fechou} e devolveu=${depoisDoEsc.foco}`,
);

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
console.log(`\nok: ${telas.length} telas, nenhum erro de console e nenhum transbordo.`);
