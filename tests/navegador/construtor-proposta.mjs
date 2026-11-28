/**
 * Verificação no navegador do construtor de proposta (tarefa 3.11b).
 *
 * Um comando, três larguras, e **falha** quando o console tem erro ou a página
 * rola na horizontal:
 *
 *     CHROMIUM_BIN=<chromium> node tests/navegador/construtor-proposta.mjs
 *
 * A massa é semeada no banco de desenvolvimento pelas funções de verdade
 * (`criarProposta`, `definirCondicoes`, `adicionarItem`), nunca por `INSERT`
 * à mão: massa escrita direto produz estado que a produção não produz, e foi
 * defeito real no apoio da tarefa 3.9b. Idempotente — roda quantas vezes
 * quiser.
 *
 * A sessão é criada no banco e injetada como cookie: login e MFA já têm suíte
 * própria, e o que se verifica aqui é a tela.
 *
 * ---------------------------------------------------------------------------
 * Os três casos, e por que cada um existe
 * ---------------------------------------------------------------------------
 *  1. **proposta nova**: nenhum item, nenhuma condição. É o estado em que a
 *     tela é aberta pela primeira vez, e onde as pendências e o vazio dos
 *     itens aparecem;
 *  2. **proposta montada**: mensalidade, implantação e desconto, com as sete
 *     condições. É onde os dois totais têm valor e onde "Antes de apresentar"
 *     fica vazio;
 *  3. **pior caso** (`break-ui`): título no limite de 160 caracteres, empresa
 *     de razão social longa, descrição de 200 caracteres **sem espaço**, valor
 *     de doze dígitos, escopo de 10.000 caracteres e desconto maior que a
 *     cobrança. É o caso que quebra largura de coluna e alinhamento de número.
 */
import { carregarEnvLocal } from '../../lib/config/env-local.ts';
carregarEnvLocal();

const { abrirBanco } = await import('../../lib/db/driver.ts');
const { criarSessao } = await import('../../lib/auth/sessao.ts');
const { NOME_COOKIE } = await import('../../lib/auth/cookie.ts');
const { criarProposta, definirCondicoes, adicionarItem } = await import(
  '../../lib/propostas/montagem.ts'
);
const { abrirNavegador, novaAba } = await import('./cdp.mjs');

const BASE = process.env.APP_URL ?? process.env.VERIF_BASE ?? 'http://localhost:3001';
const DESTINO = process.argv[2] ?? 'docs/relatorios/capturas/fase-3';
const db = abrirBanco('var/flex-dev.sqlite');
const ts = new Date().toISOString();

// ---------------------------------------------------------------------------
// Massa
// ---------------------------------------------------------------------------

const OPERADOR = 'usr_verif_311b';

function garantirOperador() {
  const existe = db.one('SELECT id FROM users WHERE id = ?', [OPERADOR]);
  if (!existe) {
    db.run(
      `INSERT INTO users (id, escopo, nome, email, senha_hash, criado_em, atualizado_em)
       VALUES (?, 'FLEX', 'Verificação 3.11b', 'verif311b@flex.test', 'nao-usada', ?, ?)`,
      [OPERADOR, ts, ts],
    );
    db.run(
      `INSERT INTO memberships (id, user_id, organization_id, role_id, principal,
                                criado_em, atualizado_em)
       VALUES ('mem_verif_311b', ?, NULL, 'rol_admin_master', 1, ?, ?)`,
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
const contexto = {
  ator: { tipo: 'USUARIO', userId: operador.id, nome: operador.nome, email: operador.email },
  origem: { area: 'PAINEL', ip: '127.0.0.1', userAgent: 'verificar-3-11b' },
};

/** Empresa com cadastro em negociação. Recriada a cada execução. */
function empresaComCadastro({ id, razao, cnpj }) {
  const leadId = `led_${id}`;
  // Ordem: filha antes de mãe. A proposta cai junto por `ON DELETE CASCADE`.
  db.run('DELETE FROM leads WHERE organization_id = ?', [id]);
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
    [leadId, id, ts, `FX-311B-${id.slice(-4)}`, ts, razao, cnpj, ts, ts],
  );
  return { organizacao: id, leadId };
}

function propostaDe(alvo, titulo) {
  const r = criarProposta(
    db,
    ctx,
    { organizacao: alvo.organizacao, titulo, leadId: alvo.leadId },
    contexto,
  );
  if (!r.ok) throw new Error(`a massa não criou a proposta: ${r.motivo}`);
  return r.propostaId;
}

function item(propostaId, organizacao, campos) {
  const r = adicionarItem(db, ctx, { organizacao, propostaId, ...campos }, contexto);
  if (!r.ok) throw new Error(`a massa não lançou o item: ${r.motivo} (${r.campo ?? '—'})`);
}

// 1. Proposta nova, sem item e sem condição.
const alvoNova = empresaComCadastro({
  id: 'org_verif311b_nova',
  razao: 'Leilões Aurora Ltda',
  cnpj: '41111111000191',
});
const propostaNova = propostaDe(alvoNova, 'Plano Aurora, primeira conversa');

// 2. Proposta montada, com os dois totais e as sete condições.
const alvoMontada = empresaComCadastro({
  id: 'org_verif311b_montada',
  razao: 'Martelo Digital Leilões Ltda',
  cnpj: '42222222000192',
});
const propostaMontada = propostaDe(alvoMontada, 'Plano Martelo 2026, 24 meses');
definirCondicoes(
  db,
  ctx,
  {
    organizacao: alvoMontada.organizacao,
    propostaId: propostaMontada,
    prazoMeses: 24,
    fidelidadeMeses: 12,
    periodicidade: 'MENSAL',
    diaVencimento: 10,
    condicoesPagamento: 'Implantação em três parcelas iguais, a primeira na assinatura.',
    indiceReajuste: 'IPCA',
    reajustePeriodicidadeMeses: 12,
    escopo:
      'Plataforma de leilões, dois pregões simultâneos, cadastro ilimitado de lotes, ' +
      'integração com o sistema de pagamento do cliente e suporte em horário comercial.',
    observacoes: 'Treinamento presencial em Curitiba, uma diária incluída.',
    validaAte: '2026-12-31',
    notaInterna: 'Margem aprovada pelo diretor comercial em 20/11.',
  },
  contexto,
);
item(propostaMontada, alvoMontada.organizacao, {
  categoria: 'MENSALIDADE',
  recorrencia: 'MENSAL',
  descricao: 'Plataforma de leilões, plano Martelo',
  quantidade: 1,
  valorUnitarioCentavos: 480_000,
});
item(propostaMontada, alvoMontada.organizacao, {
  categoria: 'MODULO',
  recorrencia: 'MENSAL',
  descricao: 'Módulo de leilão judicial',
  detalhe: 'Inclui a geração dos editais no formato do tribunal.',
  quantidade: 2,
  valorUnitarioCentavos: 90_000,
});
item(propostaMontada, alvoMontada.organizacao, {
  categoria: 'IMPLANTACAO',
  recorrencia: 'UNICA',
  descricao: 'Implantação, migração do acervo e treinamento',
  quantidade: 1,
  valorUnitarioCentavos: 1_250_000,
});
item(propostaMontada, alvoMontada.organizacao, {
  categoria: 'DESCONTO',
  recorrencia: 'UNICA',
  descricao: 'Desconto de fechamento na implantação',
  quantidade: 1,
  valorUnitarioCentavos: -250_000,
});

// 3. Pior caso: tudo no limite, e o desconto maior que a cobrança.
const alvoPior = empresaComCadastro({
  id: 'org_verif311b_pior',
  razao:
    'Companhia Brasileira de Leilões, Avaliações Patrimoniais e Gestão de Ativos Judiciais do Sul S.A.',
  cnpj: '43333333000193',
});
const propostaPior = propostaDe(alvoPior, 'P'.repeat(160));
definirCondicoes(
  db,
  ctx,
  {
    organizacao: alvoPior.organizacao,
    propostaId: propostaPior,
    prazoMeses: 600,
    fidelidadeMeses: 600,
    periodicidade: 'ANUAL',
    diaVencimento: 28,
    indiceReajuste: 'OUTRO',
    reajustePeriodicidadeMeses: 1,
    reajusteObservacao: 'Reajuste por índice setorial a definir em aditivo. '.repeat(10),
    // Escopo no limite exato de 10.000 caracteres: é o campo mais longo da
    // tela, e é o que empurra a coluna quando a palavra não quebra.
    escopo: `${'Escopo extenso sem quebra: '}${'e'.repeat(400)} ${'palavra '.repeat(1150)}`.slice(
      0,
      10_000,
    ),
    condicoesPagamento: 'Pagamento '.repeat(190),
    validaAte: '2020-01-01', // já vencida: a pendência tem de aparecer
  },
  contexto,
);
item(propostaPior, alvoPior.organizacao, {
  categoria: 'SERVICO',
  recorrencia: 'MENSAL',
  // 200 caracteres **sem espaço**: `break-words` não reduz a largura de
  // conteúdo mínimo de uma palavra longa, e é aqui que a coluna estoura.
  descricao: 'x'.repeat(200),
  detalhe: 'Detalhe longo. '.repeat(66),
  quantidade: 1_000_000,
  valorUnitarioCentavos: 99_999,
});
item(propostaPior, alvoPior.organizacao, {
  categoria: 'DESCONTO',
  recorrencia: 'MENSAL',
  descricao: 'Desconto maior que a cobrança, para o total negativo aparecer',
  quantidade: 1,
  valorUnitarioCentavos: -99_999_999_999,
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

const nav = await abrirNavegador(9347);
const aba = await novaAba(nav);
await aba.cookie(NOME_COOKIE.FLEX, token, '/admin');

const telas = [
  ['3-11b-01-nova-desktop', `/admin/propostas/${propostaNova}`, 1440, 1000, false],
  ['3-11b-02-montada-desktop', `/admin/propostas/${propostaMontada}`, 1440, 1000, false],
  ['3-11b-03-pior-desktop', `/admin/propostas/${propostaPior}`, 1440, 1000, false],
  ['3-11b-04-ficha-com-propostas', `/admin/interessados/${alvoMontada.leadId}`, 1440, 1000, false],
  ['3-11b-05-nova-celular', `/admin/propostas/${propostaNova}`, 390, 844, true],
  ['3-11b-06-montada-celular', `/admin/propostas/${propostaMontada}`, 390, 844, true],
  ['3-11b-07-pior-celular', `/admin/propostas/${propostaPior}`, 390, 844, true],
  ['3-11b-08-ficha-celular', `/admin/interessados/${alvoMontada.leadId}`, 390, 844, true],
  ['3-11b-09-montada-320', `/admin/propostas/${propostaMontada}`, 320, 700, true],
  ['3-11b-10-pior-320', `/admin/propostas/${propostaPior}`, 320, 700, true],
  ['3-11b-11-ficha-320', `/admin/interessados/${alvoMontada.leadId}`, 320, 700, true],
  // A 404 fica por último e com a tolerância ligada: navegar de propósito para
  // uma rota que responde 404 produz um "Failed to load resource" no console
  // que é a resposta certa, não defeito. Sem a tolerância, a verificação
  // falharia por acertar.
  ['3-11b-12-404-proposta', '/admin/propostas/prp_inventado', 1440, 900, false, true],
];

/**
 * Quantas linhas de console existiam antes da navegação tolerada.
 *
 * `null` e não `0`: com zero linhas antes da 404 — que é o caso quando tudo
 * está limpo — `consoleAteA404 || length` cairia no segundo operando e a
 * tolerância deixaria de existir justamente na execução em que ela importa.
 */
let consoleAteA404 = null;
/** O mesmo para `falhas`, que é onde o 404 de rede aparece. */
let falhasAteA404 = null;

const problemas = [];

for (const [nome, caminho, largura, altura, celular, tolera] of telas) {
  if (tolera) {
    consoleAteA404 = aba.console.length;
    falhasAteA404 = aba.falhas.length;
  }
  await aba.tamanho(largura, altura, celular);
  await aba.ir(`${BASE}${caminho}`, 1600);
  const titulo = await aba.avaliar('document.title');
  const h1 = await aba.avaliar("document.querySelector('h1')?.textContent ?? '(sem h1)'");
  const rolagem = await aba.avaliar('document.documentElement.scrollWidth');
  const visivel = await aba.avaliar('window.innerWidth');
  const arquivo = await aba.capturar(`${DESTINO}/${nome}.png`, true);

  // Transbordo horizontal é falha, e não observação: é o defeito que o pior
  // caso existe para pegar, e ele não aparece em captura de página inteira.
  // Um pixel de folga porque o próprio scrollWidth arredonda.
  if (rolagem > visivel + 1) {
    problemas.push(`${nome}: a página rola na horizontal (${rolagem} > ${visivel})`);
  }
  console.log(
    `${nome} | ${titulo} | h1=${String(h1).slice(0, 48)} | largura=${rolagem}/${visivel} | ${arquivo}`,
  );
}

const erros = [
  ...aba.falhas.slice(0, falhasAteA404 ?? aba.falhas.length),
  ...aba.console
    .slice(0, consoleAteA404 ?? aba.console.length)
    .filter((l) => l.tipo === 'error')
    .map((l) => l.texto),
  // Um aviso do React sobre chave duplicada ou propriedade inválida é defeito
  // de interface, mesmo não sendo erro: ele aparece como `warning`.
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
