/**
 * Verificação no navegador da tela do contrato (tarefa 3.14c).
 *
 * Um comando, três larguras, e **falha** quando o console tem erro ou a página
 * rola na horizontal:
 *
 *     CHROMIUM_BIN=<chromium> node tests/navegador/contrato.mjs
 *
 * Mesmo desenho de `ciclo-proposta.mjs`: a massa é semeada pelas funções de
 * verdade (`criarProposta` … `registrarDecisaoDaProposta`,
 * `converterPropostaEmContrato`, `enviarContrato`,
 * `registrarAceitePeloPainel`), com o relógio injetado, e é idempotente.
 *
 * ---------------------------------------------------------------------------
 * Os estados, e por que cada um existe
 * ---------------------------------------------------------------------------
 *  1. **rascunho**: convertido agora — a coluna oferece "Apresentar à empresa",
 *     e as condições aparecem em leitura, com a procedência;
 *  2. **aguardando aceite**: apresentado, com documento e impressão digital —
 *     a coluna oferece registrar o aceite;
 *  3. **aceite aberto**: o formulário revelado no lugar, sem modal;
 *  4. **ativo**: a evidência do aceite e a vigência calculada do prazo;
 *  5. **pior caso**: título de 160 caracteres, escopo de milhares de
 *     caracteres, descrição de item sem espaço e declaração de aceite de 2.000
 *     caracteres sem espaço — o texto que estoura largura de coluna;
 *  6. **sem aceitante**: empresa sem representante legal, em que o painel diz o
 *     que falta em vez de abrir uma lista vazia;
 *  7. **a proposta aceita sem contrato**: o painel "Contrato" com o botão de
 *     converter, na tela da proposta;
 *  8. **a proposta já convertida**: o mesmo painel apontando o contrato que
 *     existe, sem oferecer converter de novo.
 */
import { carregarEnvLocal } from '../../lib/config/env-local.ts';
carregarEnvLocal();

const { abrirBanco } = await import('../../lib/db/driver.ts');
const { criarSessao } = await import('../../lib/auth/sessao.ts');
const { NOME_COOKIE } = await import('../../lib/auth/cookie.ts');
const { criarProposta, definirCondicoes, adicionarItem } = await import(
  '../../lib/propostas/montagem.ts'
);
const { enviarProposta, registrarDecisaoDaProposta } = await import('../../lib/propostas/ciclo.ts');
const { converterPropostaEmContrato } = await import('../../lib/contratos/conversao.ts');
const { enviarContrato, registrarAceitePeloPainel } = await import(
  '../../lib/contratos/formalizacao.ts'
);
const { abrirVersaoDoContrato } = await import('../../lib/contratos/aditivo.ts');
const { definirEscritor } = await import('../../lib/log.ts');
const { abrirNavegador, novaAba } = await import('./cdp.mjs');

// A massa grava muita trilha, e cada linha ia para a saída: o que se lê aqui é
// o resultado das telas.
definirEscritor(() => {});

const BASE = process.env.APP_URL ?? process.env.VERIF_BASE ?? 'http://localhost:3001';
const DESTINO = process.argv[2] ?? 'docs/relatorios/capturas/fase-3';
const db = abrirBanco('var/flex-dev.sqlite');
const ts = new Date().toISOString();

/** O relógio da massa: montar, apresentar e aceitar em dias diferentes. */
const ANTES = new Date('2026-11-01T12:00:00.000Z');
const DEPOIS = new Date('2026-11-20T12:00:00.000Z');

const OPERADOR = 'usr_verif_314c';

function garantirOperador() {
  const existe = db.one('SELECT id FROM users WHERE id = ?', [OPERADOR]);
  if (!existe) {
    db.run(
      `INSERT INTO users (id, escopo, nome, email, senha_hash, criado_em, atualizado_em)
       VALUES (?, 'FLEX', 'Verificação 3.14c', 'verif314c@flex.test', 'nao-usada', ?, ?)`,
      [OPERADOR, ts, ts],
    );
    db.run(
      `INSERT INTO memberships (id, user_id, organization_id, role_id, principal,
                                criado_em, atualizado_em)
       VALUES ('mem_verif_314c', ?, NULL, 'rol_admin_master', 1, ?, ?)`,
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
  origem: { area: 'PAINEL', ip: '127.0.0.1', userAgent: 'verificar-3-14c' },
  agora,
});

/**
 * Empresa com cadastro em negociação, limpa a cada execução.
 *
 * A ordem da limpeza é a da operação: `contratos` sai por
 * `excluido_em`? Não — aqui a empresa inteira sai, e a cascata de
 * `organizations` leva lead, proposta, contrato, versão e aceite. É o único
 * caminho que não esbarra no gatilho que protege instrumento apresentado
 * (D-230), e a cascata não dispara gatilho porque `recursive_triggers` vem
 * desligado no SQLite.
 */
function empresaComCadastro({ id, razao, cnpj, protocolo }) {
  const leadId = `led_${id}`;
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
    [leadId, id, ts, protocolo, ts, razao, cnpj, ts, ts],
  );
  return { organizacao: id, leadId };
}

/** O representante legal da empresa: o único perfil que pode aceitar. */
function representanteLegal(organizacao, sufixo, nome) {
  const userId = `usr_legal_${sufixo}`;
  db.run('DELETE FROM users WHERE id = ?', [userId]);
  db.run(
    `INSERT INTO users (id, escopo, nome, email, senha_hash, criado_em, atualizado_em)
     VALUES (?, 'CLIENTE', ?, ?, 'nao-usada', ?, ?)`,
    [userId, nome, `legal.${sufixo}@verif.test`, ts, ts],
  );
  db.run(
    `INSERT INTO memberships (id, user_id, organization_id, role_id, principal,
                              criado_em, atualizado_em)
     VALUES (?, ?, ?, 'rol_cli_legal', 1, ?, ?)`,
    [`mem_legal_${sufixo}`, userId, organizacao, ts, ts],
  );
  return userId;
}

function exigir(resultado, oque) {
  if (!resultado.ok) {
    throw new Error(`a massa falhou em ${oque}: ${resultado.motivo} (${resultado.campo ?? '—'})`);
  }
  return resultado;
}

const ESCOPO =
  'Plataforma de leilões, dois pregões simultâneos, cadastro ilimitado de lotes e ' +
  'suporte em horário comercial.';

/** Proposta aceita: o ponto de partida de todo contrato. */
async function propostaAceita({ sufixo, razao, cnpj, titulo, descricao, escopo, protocolo }) {
  const alvo = empresaComCadastro({ id: `org_verif314c_${sufixo}`, razao, cnpj, protocolo });
  return propostaAceitaNaEmpresa(alvo, { titulo, descricao, escopo });
}

/**
 * A mesma proposta aceita, numa empresa que **já existe** — é o que o aditivo
 * precisa (tarefa 4.11): `empresaComCadastro` apaga a organização antes de
 * criá-la, então semear a segunda proposta por `propostaAceita` levaria embora
 * o contrato vigente de que o aditivo nasce.
 */
async function propostaAceitaNaEmpresa(alvo, { titulo, descricao, escopo }) {
  const criada = exigir(
    criarProposta(
      db,
      ctx,
      { organizacao: alvo.organizacao, titulo, leadId: alvo.leadId },
      contextoEm(ANTES),
    ),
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
        observacoes: 'Migração do acervo em duas etapas, acordada com a equipe técnica.',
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
  exigir(
    await enviarProposta(
      db,
      ctx,
      { organizacao: alvo.organizacao, propostaId: criada.propostaId },
      contextoEm(ANTES),
    ),
    'apresentar a proposta',
  );
  exigir(
    registrarDecisaoDaProposta(
      db,
      ctx,
      { organizacao: alvo.organizacao, propostaId: criada.propostaId, decisao: 'ACEITA' },
      contextoEm(DEPOIS),
    ),
    'registrar o aceite da proposta',
  );
  return { ...alvo, propostaId: criada.propostaId };
}

async function converter(alvo) {
  return exigir(
    converterPropostaEmContrato(
      db,
      ctx,
      { organizacao: alvo.organizacao, propostaId: alvo.propostaId },
      contextoEm(DEPOIS),
    ),
    'converter em contrato',
  ).contratoId;
}

// 1. Rascunho, recém-convertido.
const rascunho = await propostaAceita({
  sufixo: 'rascunho',
  razao: 'Leilões Aurora Ltda',
  cnpj: '45111111000191',
  titulo: 'Plano Aurora 2026, 24 meses',
  descricao: 'Plataforma de leilões, plano Aurora',
  escopo: ESCOPO,
  protocolo: 'FX-314C-RASCUNHO',
});
const contratoRascunho = await converter(rascunho);

// 2. Apresentado, aguardando aceite.
const aguardando = await propostaAceita({
  sufixo: 'aguardando',
  razao: 'Praça Leilões e Avaliações Ltda',
  cnpj: '45222222000192',
  titulo: 'Plano Praça 2026',
  descricao: 'Plataforma de leilões, plano Praça',
  escopo: ESCOPO,
  protocolo: 'FX-314C-AGUARDA',
});
const contratoAguardando = await converter(aguardando);
representanteLegal(aguardando.organizacao, 'aguardando', 'Helena Braga Monteiro');
exigir(
  await enviarContrato(
    db,
    ctx,
    { organizacao: aguardando.organizacao, contratoId: contratoAguardando },
    contextoEm(DEPOIS),
  ),
  'apresentar o contrato',
);

// 4. Ativo, com a evidência do aceite.
const ativo = await propostaAceita({
  sufixo: 'ativo',
  razao: 'Arremate Gestão de Ativos Ltda',
  cnpj: '45333333000193',
  titulo: 'Plano Arremate 2026',
  descricao: 'Plataforma de leilões, plano Arremate',
  escopo: ESCOPO,
  protocolo: 'FX-314C-ATIVO',
});
const contratoAtivo = await converter(ativo);
const legalAtivo = representanteLegal(ativo.organizacao, 'ativo', 'Rogério Albuquerque Tavares');
exigir(
  await enviarContrato(
    db,
    ctx,
    { organizacao: ativo.organizacao, contratoId: contratoAtivo },
    contextoEm(DEPOIS),
  ),
  'apresentar o contrato ativo',
);
exigir(
  registrarAceitePeloPainel(
    db,
    ctx,
    {
      organizacao: ativo.organizacao,
      contratoId: contratoAtivo,
      aceitanteUserId: legalAtivo,
      declaracao:
        'Contrato assinado em papel na sede da empresa e recebido digitalizado por e-mail, ' +
        'conferido pela equipe comercial.',
      vigenciaInicioEm: '2026-11-18',
    },
    contextoEm(DEPOIS),
  ),
  'registrar o aceite do contrato',
);

// 4b. Aditivo (tarefa 4.11): empresa própria, com contrato vigente, que ganha
// uma versão nova nascida de outra proposta aceita da **mesma** empresa. Fica
// separada do cenário 4 de propósito: a tela do contrato ativo sem nada
// pendente é um estado que precisa continuar visível por si.
const comAditivo = await propostaAceita({
  sufixo: 'aditivo',
  razao: 'Martelo & Praça Leilões Ltda',
  cnpj: '45777777000197',
  titulo: 'Plano Martelo 2026',
  descricao: 'Plataforma de leilões, plano Martelo',
  escopo: ESCOPO,
  protocolo: 'FX-314C-ADITIVO',
});
const contratoComAditivo = await converter(comAditivo);
const legalAditivo = representanteLegal(comAditivo.organizacao, 'aditivo', 'Marina Castro Lemos');
exigir(
  await enviarContrato(
    db,
    ctx,
    { organizacao: comAditivo.organizacao, contratoId: contratoComAditivo },
    contextoEm(DEPOIS),
  ),
  'apresentar o contrato que receberá o aditivo',
);
exigir(
  registrarAceitePeloPainel(
    db,
    ctx,
    {
      organizacao: comAditivo.organizacao,
      contratoId: contratoComAditivo,
      aceitanteUserId: legalAditivo,
      declaracao: 'Contrato assinado em papel e conferido pela equipe comercial.',
      vigenciaInicioEm: '2026-11-18',
    },
    contextoEm(DEPOIS),
  ),
  'ativar o contrato que receberá o aditivo',
);
const propostaDoAditivo = await propostaAceitaNaEmpresa(comAditivo, {
  titulo: 'Plano Martelo 2026, segundo pregão',
  descricao: 'Segundo pregão simultâneo e cadastro de lotes ampliado',
  escopo: ESCOPO,
});
exigir(
  abrirVersaoDoContrato(
    db,
    ctx,
    {
      organizacao: comAditivo.organizacao,
      contratoId: contratoComAditivo,
      tipo: 'ADITIVO',
      propostaId: propostaDoAditivo.propostaId,
      alteracaoResumo:
        'Inclusão do segundo pregão simultâneo e ampliação do cadastro de lotes, ' +
        'com o reajuste da mensalidade acordado na proposta.',
    },
    contextoEm(DEPOIS),
  ),
  'abrir o aditivo',
);
exigir(
  await enviarContrato(
    db,
    ctx,
    { organizacao: comAditivo.organizacao, contratoId: contratoComAditivo },
    contextoEm(DEPOIS),
  ),
  'apresentar o aditivo',
);

// 5. Pior caso: texto que estoura coluna em todo lugar que aceita texto.
const pior = await propostaAceita({
  sufixo: 'pior',
  razao:
    'Companhia Brasileira de Leilões, Avaliações Patrimoniais e Gestão de Ativos Judiciais do Sul S.A.',
  cnpj: '45444444000194',
  titulo: 'R'.repeat(160),
  descricao: 'x'.repeat(200),
  escopo: `Escopo extenso sem quebra: ${'e'.repeat(400)} ${'palavra '.repeat(1150)}`.slice(0, 10_000),
  protocolo: 'FX-314C-PIOR',
});
const contratoPior = await converter(pior);
const legalPior = representanteLegal(
  pior.organizacao,
  'pior',
  'Maria Aparecida Gonçalves de Albuquerque Figueiredo do Nascimento',
);
exigir(
  await enviarContrato(
    db,
    ctx,
    { organizacao: pior.organizacao, contratoId: contratoPior },
    contextoEm(DEPOIS),
  ),
  'apresentar o pior caso',
);
exigir(
  registrarAceitePeloPainel(
    db,
    ctx,
    {
      organizacao: pior.organizacao,
      contratoId: contratoPior,
      aceitanteUserId: legalPior,
      declaracao: 'd'.repeat(2000),
    },
    contextoEm(DEPOIS),
  ),
  'registrar o aceite do pior caso',
);

// 6. Aguardando aceite, e a empresa não tem quem possa aceitar.
const semAceitante = await propostaAceita({
  sufixo: 'semaceitante',
  razao: 'Pregão Sul Leilões Ltda',
  cnpj: '45555555000195',
  titulo: 'Plano Pregão Sul 2026',
  descricao: 'Plataforma de leilões, plano Pregão Sul',
  escopo: ESCOPO,
  protocolo: 'FX-314C-SEMACEI',
});
const contratoSemAceitante = await converter(semAceitante);
exigir(
  await enviarContrato(
    db,
    ctx,
    { organizacao: semAceitante.organizacao, contratoId: contratoSemAceitante },
    contextoEm(DEPOIS),
  ),
  'apresentar o contrato sem aceitante',
);

// 7. Proposta aceita e ainda sem contrato: o painel de converter.
const porConverter = await propostaAceita({
  sufixo: 'porconverter',
  razao: 'Lance Certo Leilões Ltda',
  cnpj: '45666666000196',
  titulo: 'Plano Lance Certo 2026',
  descricao: 'Plataforma de leilões, plano Lance Certo',
  escopo: ESCOPO,
  protocolo: 'FX-314C-CONVERTE',
});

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

const nav = await abrirNavegador(9351);
const aba = await novaAba(nav);
await aba.cookie(NOME_COOKIE.FLEX, token, '/admin');

/**
 * Abre o formulário do aceite clicando no botão, como a pessoa faz.
 *
 * O clique é por texto do botão: é o que a pessoa vê, e um seletor de classe
 * passaria a apontar para o lugar errado no primeiro ajuste de estilo.
 */
const ABRIR_ACEITE = `
  (() => {
    const botao = [...document.querySelectorAll('button')]
      .find((b) => b.textContent.trim() === 'Registrar aceite da empresa');
    if (!botao) return 'botao-nao-encontrado';
    botao.click();
    return 'clicado';
  })()
`;

const telas = [
  ['3-14c-01-rascunho-desktop', `/admin/contratos/${contratoRascunho}`, 1440, 1000, false],
  ['3-14c-02-aguardando-desktop', `/admin/contratos/${contratoAguardando}`, 1440, 1000, false],
  [
    '3-14c-03-aceite-aberto-desktop',
    `/admin/contratos/${contratoAguardando}`,
    1440,
    1000,
    false,
    ABRIR_ACEITE,
  ],
  ['3-14c-04-ativo-desktop', `/admin/contratos/${contratoAtivo}`, 1440, 1000, false],
  ['3-14c-18-aditivo-pendente-desktop', `/admin/contratos/${contratoComAditivo}`, 1440, 1000, false],
  ['3-14c-05-pior-caso-desktop', `/admin/contratos/${contratoPior}`, 1440, 1000, false],
  ['3-14c-06-sem-aceitante-desktop', `/admin/contratos/${contratoSemAceitante}`, 1440, 1000, false],
  ['3-14c-07-converter-desktop', `/admin/propostas/${porConverter.propostaId}`, 1440, 1000, false],
  ['3-14c-08-convertida-desktop', `/admin/propostas/${rascunho.propostaId}`, 1440, 1000, false],
  ['3-14c-09-aguardando-celular', `/admin/contratos/${contratoAguardando}`, 390, 844, true],
  [
    '3-14c-10-aceite-aberto-celular',
    `/admin/contratos/${contratoAguardando}`,
    390,
    844,
    true,
    ABRIR_ACEITE,
  ],
  ['3-14c-11-ativo-celular', `/admin/contratos/${contratoAtivo}`, 390, 844, true],
  ['3-14c-19-aditivo-pendente-celular', `/admin/contratos/${contratoComAditivo}`, 390, 844, true],
  ['3-14c-12-pior-caso-celular', `/admin/contratos/${contratoPior}`, 390, 844, true],
  ['3-14c-13-converter-celular', `/admin/propostas/${porConverter.propostaId}`, 390, 844, true],
  ['3-14c-14-aguardando-320', `/admin/contratos/${contratoAguardando}`, 320, 700, true],
  ['3-14c-15-aceite-aberto-320', `/admin/contratos/${contratoAguardando}`, 320, 700, true, ABRIR_ACEITE],
  ['3-14c-20-aditivo-pendente-320', `/admin/contratos/${contratoComAditivo}`, 320, 720, true],
  ['3-14c-16-pior-caso-320', `/admin/contratos/${contratoPior}`, 320, 700, true],
  ['3-14c-17-converter-320', `/admin/propostas/${porConverter.propostaId}`, 320, 700, true],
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
    // Um quadro para o formulário revelado entrar e o foco assentar.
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
  for (const p of problemas) console.error(`  · ${p}`);
  process.exit(1);
}

console.log('\nTodas as telas do contrato passaram: sem erro de console e sem rolagem horizontal.');
