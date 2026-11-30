/**
 * Verificação no navegador do questionário na ficha do interessado (tarefa 3.20).
 *
 * Um comando, três larguras, e **falha** quando o console tem erro ou a página
 * rola na horizontal:
 *
 *     CHROMIUM_BIN=<chromium> node tests/navegador/questionario-ficha.mjs
 *
 * A massa é semeada pela função de verdade (`salvarQuestionario`), nunca por
 * `INSERT` à mão: é ela que normaliza número, faixa, seleção múltipla e
 * "não sei informar" nas colunas certas, e massa escrita direto produz estado
 * que a produção não produz. Como `salvarQuestionario` só aceita cadastro em
 * `RASCUNHO` por sessão de Central — que é o caminho real —, o roteiro responde
 * com um contexto de cliente e **depois** move o lead para `NEGOCIACAO`, que é
 * o estado em que a ficha do Painel costuma ser aberta. Idempotente.
 *
 * A sessão do Painel é criada no banco e injetada como cookie: login e MFA já
 * têm suíte própria, e o que se verifica aqui é a tela.
 *
 * ---------------------------------------------------------------------------
 * Os quatro estados, e por que cada um existe
 * ---------------------------------------------------------------------------
 *  1. **vazio**: nenhuma resposta. É o estado em que o painel tem de dizer que
 *     não há porte declarado, em vez de desenhar uma lista de travessões;
 *  2. **completo**: as 14 perguntas respondidas, com os cinco formatos
 *     representados. É onde o rodapé fica sem "em aberto" e onde o grid de
 *     rótulo e valor é lido como a tela que a equipe vai usar;
 *  3. **parcial**: quatro obrigatórias em aberto e três respondidas como "não
 *     sei informar". É o estado que distingue as duas coisas — a seção 4.5
 *     trata "não sei" como resposta, e o rodapé tem de nomear só o que falta
 *     de verdade;
 *  4. **pior caso** (`break-ui`): texto livre no limite de 1500 caracteres com
 *     uma palavra de 300 sem espaço, complemento de integração no limite de
 *     600, número no teto de cem milhões e razão social longa. É o caso que quebra
 *     largura de coluna, e o que prova que `break-words` e
 *     `whitespace-pre-line` seguram o parágrafo em 320 px.
 *
 * O vazio e o parcial são o **mesmo** cadastro, em dois momentos: ele é
 * capturado antes de ser respondido e depois de responder. Um cadastro a menos
 * na massa, e o estado vazio sai do caminho real em vez de um lead especial.
 */
import { carregarEnvLocal } from '../../lib/config/env-local.ts';
carregarEnvLocal();

const { abrirBanco } = await import('../../lib/db/driver.ts');
const { criarSessao } = await import('../../lib/auth/sessao.ts');
const { NOME_COOKIE } = await import('../../lib/auth/cookie.ts');
const { salvarQuestionario } = await import('../../lib/cadastro/questionario.ts');
const { abrirNavegador, novaAba } = await import('./cdp.mjs');

const BASE = process.env.APP_URL ?? process.env.VERIF_BASE ?? 'http://localhost:3001';
const DESTINO = process.argv[2] ?? 'docs/relatorios/capturas/fase-3';
const db = abrirBanco('var/flex-dev.sqlite');
const ts = new Date().toISOString();

// ---------------------------------------------------------------------------
// Massa
// ---------------------------------------------------------------------------

const OPERADOR = 'usr_verif_320';

function garantirOperador() {
  const existe = db.one('SELECT id FROM users WHERE id = ?', [OPERADOR]);
  if (!existe) {
    db.run(
      `INSERT INTO users (id, escopo, nome, email, senha_hash, criado_em, atualizado_em)
       VALUES (?, 'FLEX', 'Verificação 3.20', 'verif320@flex.test', 'nao-usada', ?, ?)`,
      [OPERADOR, ts, ts],
    );
    db.run(
      `INSERT INTO memberships (id, user_id, organization_id, role_id, principal,
                                criado_em, atualizado_em)
       VALUES ('mem_verif_320', ?, NULL, 'rol_admin_master', 1, ?, ?)`,
      [OPERADOR, ts, ts],
    );
  }
  return db.one('SELECT id, nome, email FROM users WHERE id = ?', [OPERADOR]);
}

const operador = garantirOperador();

function permissoesDe(papel) {
  return new Set(
    db
      .query(
        `SELECT p.chave FROM role_permissions rp
           JOIN permissions p ON p.id = rp.permission_id
          WHERE rp.role_id = ?`,
        [papel],
      )
      .map((l) => l.chave),
  );
}

/**
 * Empresa com cadastro em rascunho, mais o usuário da Central que responde o
 * questionário. Recriada a cada execução.
 */
function empresaComCadastro({ id, razao, cnpj }) {
  const leadId = `led_${id}`;
  const userId = `usr_${id}`;
  // Ordem: filha antes de mãe. As respostas caem por `ON DELETE CASCADE`.
  db.run('DELETE FROM leads WHERE organization_id = ?', [id]);
  db.run('DELETE FROM memberships WHERE organization_id = ?', [id]);
  db.run('DELETE FROM users WHERE id = ?', [userId]);
  db.run('DELETE FROM organizations WHERE id = ?', [id]);
  db.run(
    `INSERT INTO organizations (id, razao_social, cnpj, status, status_em, criado_em, atualizado_em)
     VALUES (?, ?, ?, 'PROSPECT', ?, ?, ?)`,
    [id, razao, cnpj, ts, ts, ts],
  );
  db.run(
    `INSERT INTO users (id, escopo, nome, email, senha_hash, criado_em, atualizado_em)
     VALUES (?, 'CLIENTE', 'Ana Pereira', ?, 'nao-usada', ?, ?)`,
    [userId, `ana@${id}.test`, ts, ts],
  );
  db.run(
    `INSERT INTO memberships (id, user_id, organization_id, role_id, principal,
                              criado_em, atualizado_em)
     VALUES (?, ?, ?, 'rol_cli_admin', 1, ?, ?)`,
    [`mem_${id}`, userId, id, ts, ts],
  );
  // Sem protocolo e sem `enviado_em`: a migração 006 exige que rascunho não
  // tenha nenhum dos dois, e os dois entram junto com a saída do rascunho, em
  // `emNegociacao`. A restrição é do banco, e seguir o caminho real é o que
  // mantém a massa parecida com a produção.
  db.run(
    `INSERT INTO leads (id, organization_id, status, status_em,
                        razao_social, cnpj, cep, logradouro, numero, bairro, cidade, uf,
                        email_geral, telefone_geral, representante_nome, representante_cargo,
                        representante_user_id, criado_em, atualizado_em)
     VALUES (?, ?, 'RASCUNHO', ?, ?, ?, '80010000', 'Rua das Flores', '120',
             'Centro', 'Curitiba', 'PR', 'contato@verif.test', '4133221100',
             'Ana Pereira', 'Sócia-administradora', ?, ?, ?)`,
    [leadId, id, ts, razao, cnpj, userId, ts, ts],
  );

  const ctxCliente = {
    userId,
    organizationId: id,
    escopo: 'CLIENTE',
    papel: 'CLIENTE_ADMIN',
    permissoes: permissoesDe('rol_cli_admin'),
  };
  const contextoCliente = {
    ator: { tipo: 'USUARIO', userId, nome: 'Ana Pereira', email: `ana@${id}.test` },
    origem: { area: 'CENTRAL', ip: '127.0.0.1', userAgent: 'verificar-3-20' },
  };
  return { organizacao: id, leadId, ctxCliente, contextoCliente };
}

/** Responde pela função de verdade, pela porta da Central. */
function responder(alvo, entrada) {
  const r = salvarQuestionario(db, alvo.ctxCliente, entrada, alvo.contextoCliente);
  if (!r.ok) {
    throw new Error(
      `a massa não salvou o questionário: ${r.motivo} ${JSON.stringify(r.erros ?? {})}`,
    );
  }
}

/**
 * Depois de respondido, o cadastro vai para a etapa em que a ficha é aberta.
 *
 * Protocolo e `enviado_em` entram aqui, e não no `INSERT`: a migração 006 exige
 * que rascunho não tenha nenhum dos dois e que todo status fora de rascunho
 * tenha os dois.
 */
function emNegociacao(alvo) {
  db.run(
    `UPDATE leads
        SET status = 'NEGOCIACAO', status_em = ?, enviado_em = ?, protocolo = ?
      WHERE id = ?`,
    [ts, ts, `FX-320-${alvo.organizacao.slice(-8)}`, alvo.leadId],
  );
}

// 1. Questionário completo, com os cinco formatos representados.
const alvoCompleto = empresaComCadastro({
  id: 'org_verif320_completo',
  razao: 'Leilões Aurora Ltda',
  cnpj: '46111111000191',
});
responder(alvoCompleto, {
  funcionarios: { opcao: 'DE_21_A_50' },
  usuarios_sistema: { numero: '34' },
  usuarios_simultaneos: { opcao: 'DE_11_A_50' },
  acessos_mensais: { numero: '42000' },
  picos_simultaneos: { opcao: 'DE_201_A_1000' },
  processos_mes: { numero: '18' },
  lotes_mes: { opcao: 'DE_501_A_2_MIL' },
  lances_mes: { opcao: 'DE_5_A_50_MIL' },
  volume_arquivos: { numero: '640' },
  unidades: { numero: '3' },
  integracoes: {
    opcoes: ['ERP', 'PAGAMENTO', 'WHATSAPP', 'OUTRA'],
    texto: 'TOTVS Protheus e um gerenciador de editais feito em casa.',
  },
  migracao_dados: {
    simNao: 'SIM',
    texto: 'Cerca de 40 GB em editais e fotos de 2018 para cá, hoje num servidor próprio.',
  },
  modelo_operacao: { opcao: 'AMBOS' },
  necessidades_especiais: {
    texto:
      'Pico forte na última semana de cada mês, quando fecham os leilões judiciais. ' +
      'Precisamos de relatório de lances por comitente.',
  },
});
emNegociacao(alvoCompleto);

// 2. O cadastro que sai duas vezes: vazio agora, parcial depois.
const alvoParcial = empresaComCadastro({
  id: 'org_verif320_parcial',
  razao: 'Martelo Digital Leilões Ltda',
  cnpj: '46222222000192',
});

// 3. Pior caso: texto no limite, palavra de 300 sem espaço, número de nove
//    dígitos e razão social longa.
const alvoPior = empresaComCadastro({
  id: 'org_verif320_pior',
  razao:
    'Companhia Nacional de Leilões, Avaliações Judiciais, Extrajudiciais e Gestão de ' +
    'Ativos Imobiliários do Centro-Sul Ltda',
  cnpj: '46333333000193',
});
const PALAVRA_LONGA = 'x'.repeat(300);
responder(alvoPior, {
  funcionarios: { numero: '100000000' },
  usuarios_sistema: { numero: '100000000' },
  usuarios_simultaneos: { numero: '100000000' },
  acessos_mensais: { numero: '100000000' },
  picos_simultaneos: { numero: '100000000' },
  processos_mes: { numero: '100000000' },
  lotes_mes: { numero: '100000000' },
  volume_arquivos: { numero: '100000000' },
  integracoes: {
    opcoes: [
      'ERP',
      'CRM',
      'PORTAIS',
      'EMAIL',
      'WHATSAPP',
      'API',
      'ASSINATURA',
      'PAGAMENTO',
      'OUTRA',
    ],
    texto: `Integração com ${PALAVRA_LONGA} e mais ${'sistemas diversos '.repeat(14)}`.slice(0, 600),
  },
  migracao_dados: { simNao: 'SIM', texto: PALAVRA_LONGA },
  modelo_operacao: { opcao: 'AMBOS' },
  necessidades_especiais: {
    texto: `Primeiro parágrafo com quebra de linha preservada.\n\nPalavra sem espaço: ${PALAVRA_LONGA}\n\n${'Exigência operacional repetida para esticar o parágrafo. '.repeat(14)}`.slice(
      0,
      1500,
    ),
  },
});
emNegociacao(alvoPior);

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

const nav = await abrirNavegador(9353);
const aba = await novaAba(nav);
await aba.cookie(NOME_COOKIE.FLEX, token, '/admin');

function fichaDe(alvo) {
  return `/admin/interessados/${alvo.leadId}`;
}

const antesDeResponder = [
  ['3-20-01-vazio-desktop', fichaDe(alvoParcial), 1440, 1100, false],
  ['3-20-02-vazio-celular', fichaDe(alvoParcial), 390, 844, true],
];
const depoisDeResponder = [
  ['3-20-03-completo-desktop', fichaDe(alvoCompleto), 1440, 1400, false],
  ['3-20-04-completo-celular', fichaDe(alvoCompleto), 390, 844, true],
  ['3-20-05-completo-320', fichaDe(alvoCompleto), 320, 700, true],
  ['3-20-06-parcial-desktop', fichaDe(alvoParcial), 1440, 1200, false],
  ['3-20-07-parcial-celular', fichaDe(alvoParcial), 390, 844, true],
  ['3-20-08-pior-desktop', fichaDe(alvoPior), 1440, 1400, false],
  ['3-20-09-pior-celular', fichaDe(alvoPior), 390, 844, true],
  ['3-20-10-pior-320', fichaDe(alvoPior), 320, 700, true],
];

const problemas = [];

// O painel novo lido por texto, para a captura não ser a única prova de que ele
// está na página: `textContent` da seção cujo `h2` é o título dele.
const LER_PAINEL = `(() => {
  const h2 = [...document.querySelectorAll('h2')].find(
    (n) => n.textContent.trim() === 'Questionário de dimensionamento',
  );
  if (!h2) return '(painel ausente)';
  return h2.closest('section').textContent.replace(/\\s+/g, ' ').trim().slice(0, 160);
})()`;

async function percorrer(telas) {
  for (const [nome, caminho, largura, altura, celular] of telas) {
    await aba.tamanho(largura, altura, celular);
    await aba.ir(`${BASE}${caminho}`, 1600);
    const titulo = await aba.avaliar('document.title');
    const painel = await aba.avaliar(LER_PAINEL);
    const rolagem = await aba.avaliar('document.documentElement.scrollWidth');
    const visivel = await aba.avaliar('window.innerWidth');
    const arquivo = await aba.capturar(`${DESTINO}/${nome}.png`, true);

    if (String(painel).startsWith('(painel ausente)')) {
      problemas.push(`${nome}: o painel do questionário não está na página`);
    }
    // Transbordo horizontal é falha, e não observação: é o defeito que o pior
    // caso existe para pegar, e ele não aparece em captura de página inteira.
    // Um pixel de folga porque o próprio scrollWidth arredonda.
    if (rolagem > visivel + 1) {
      problemas.push(`${nome}: a página rola na horizontal (${rolagem} > ${visivel})`);
    }
    console.log(`${nome} | ${titulo} | largura=${rolagem}/${visivel} | ${arquivo}\n    ${painel}`);
  }
}

await percorrer(antesDeResponder);

// Agora o parcial responde: quatro obrigatórias ficam de fora de propósito
// (funcionários, usuários simultâneos, lotes por mês e migração de dados) e
// três saem como "não sei informar".
responder(alvoParcial, {
  usuarios_sistema: { numero: '12' },
  acessos_mensais: { naoSei: true },
  picos_simultaneos: { naoSei: true },
  processos_mes: { opcao: 'ATE_5' },
  volume_arquivos: { naoSei: true },
  integracoes: { opcoes: ['NENHUMA'] },
  modelo_operacao: { opcao: 'EXTRAJUDICIAL' },
});
emNegociacao(alvoParcial);

await percorrer(depoisDeResponder);

// ---------------------------------------------------------------------------
// Tarefa 7.14: `?aviso=` da rota do arquivo vem da URL
// ---------------------------------------------------------------------------
// A ficha traduzia o motivo da recusa por índice em objeto literal, e
// `?aviso=__proto__` devolvia objeto onde o tipo promete texto — objeto como
// filho de React derruba o render da ficha inteira. Aqui a ficha abre com o
// motivo inventado e com um motivo conhecido: nos dois casos a página desenha,
// sem erro de console, e só o motivo conhecido vira aviso.
const avisosDaUrl = [
  ['7-14-01-aviso-inventado-desktop', `${fichaDe(alvoCompleto)}?aviso=__proto__`, 1440, 1400, false],
  ['7-14-02-aviso-inventado-celular', `${fichaDe(alvoCompleto)}?aviso=__proto__`, 390, 844, true],
  ['7-14-03-aviso-conhecido-desktop', `${fichaDe(alvoCompleto)}?aviso=nao_encontrado`, 1440, 1400, false],
  ['7-14-04-aviso-conhecido-celular', `${fichaDe(alvoCompleto)}?aviso=nao_encontrado`, 390, 844, true],
];
await percorrer(avisosDaUrl);

// `String.raw` e não aspas: dentro de string comum, `\s` colapsa para `s`,
// a expressão vira `replace(/s+/g, ...)` e apaga todo "s" do texto da página —
// as duas conferências abaixo passariam sem conferir nada.
const LER_CORPO = String.raw`document.body.innerText.replace(/\s+/g, " ").trim()`;

// Sem acento e em minúscula: o texto volta do navegador podendo vir decomposto
// (NFD), e comparar "Dossiês" letra a letra escaparia da prova.
const semAcento = (texto) =>
  texto
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase();

const FRASE_RECUSA = semAcento('Não encontramos este arquivo');

for (const [nome, caminho] of [
  ['aviso inventado', `${fichaDe(alvoCompleto)}?aviso=__proto__`],
  ['aviso conhecido', `${fichaDe(alvoCompleto)}?aviso=nao_encontrado`],
]) {
  await aba.tamanho(1440, 1400, false);
  await aba.ir(`${BASE}${caminho}`, 1600);
  const corpo = semAcento(String(await aba.avaliar(LER_CORPO)));
  if (corpo.includes('[object')) {
    problemas.push(`${nome}: a tela mostra "[object ..." em vez de texto`);
  }
  const temDocumentos = corpo.includes(semAcento('Dossiês'));
  if (!temDocumentos) {
    problemas.push(`${nome}: o painel de documentos não está na página`);
  }
  if (nome === 'aviso conhecido' && !corpo.includes(FRASE_RECUSA)) {
    problemas.push('aviso conhecido: o motivo da recusa não virou frase na ficha');
  }
  if (nome === 'aviso inventado' && corpo.includes(FRASE_RECUSA)) {
    problemas.push('aviso inventado: motivo que não existe virou aviso de recusa');
  }
  console.log(`${nome} | documentos=${temDocumentos} | ${corpo.slice(0, 120)}`);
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

const total = antesDeResponder.length + depoisDeResponder.length;
if (problemas.length > 0) {
  console.error('\n--- a verificação falhou ---');
  for (const p of problemas) console.error(`  • ${p}`);
  process.exit(1);
}
console.log(`\nok: ${total} telas, nenhum erro de console e nenhum transbordo.`);
