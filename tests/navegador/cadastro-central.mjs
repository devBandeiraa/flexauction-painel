/**
 * Verificação no navegador do cadastro na Central, pelos dois papéis que a
 * tarefa 4.0 separou (D-278).
 *
 *     CHROMIUM_BIN=<chromium> node tests/navegador/cadastro-central.mjs
 *
 * Um comando, quatro larguras, duas sessões, e **falha** quando o console tem
 * erro, quando a página rola na horizontal ou quando uma das afirmações abaixo
 * não confere.
 *
 * O que está sendo vigiado, e por quê: a guarda de permissão entrou na
 * biblioteca, debaixo das telas. Se ela subir até a tela como exceção, o
 * usuário de cliente vê erro de servidor em vez de texto — e se não subir
 * **nenhuma** barreira, o formulário aparece para quem não pode salvar e
 * recusa só no fim, depois de vinte campos digitados. As duas falhas são
 * invisíveis numa captura só, por isso cada passo é aberto duas vezes:
 *
 *  1. **CLIENTE_ADMIN** (tem `cadastro.editar`): os quatro passos abrem com o
 *     formulário na tela, e nenhum deles mostra o aviso de recusa;
 *  2. **CLIENTE_CONSULTA** (tem `cadastro.ler`, não tem `cadastro.editar`): os
 *     mesmos passos abrem — a leitura é dele —, nenhum deles tem campo de
 *     formulário, e cada um diz por escrito que ele não pode alterar.
 *
 * A massa reaproveita o cadastro que o seed cria no banco de desenvolvimento, e
 * só acrescenta o usuário de consulta na mesma organização — removido no fim.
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
// Massa: o cadastro em preenchimento do seed, e um usuário de consulta nele
// ---------------------------------------------------------------------------

/**
 * Massa própria, criada e removida por este script: uma organização com um
 * cadastro em RASCUNHO (o estado em que os passos têm formulário), um
 * administrador de cliente e um usuário de consulta. O banco de
 * desenvolvimento semeado tem leads em NEGOCIACAO, e cadastro enviado não tem
 * formulário nenhum — medir a tela do formulário nele mediria o nada.
 */
const ORG = 'org_verif40';
const LEAD = 'lead_verif40';
const ADMIN = 'usr_verif40_admin';
const CONSULTA = 'usr_verif40_consulta';
/** Agulhas: valores gravados que a tela em leitura tem de mostrar. */
const FANTASIA = 'Leilões Verificados 4.0';
const EMAIL_GERAL = 'contato@verif40.test';
const USUARIOS_SISTEMA = 1337;
/** Como a tela escreve esse número: pt-BR agrupa o milhar. */
const USUARIOS_SISTEMA_NA_TELA = '1.337';
const CPF_INTEIRO = '529.982.247-25';
const CPF_MASCARADO = '***.982.247-**';

function limpar() {
  db.run('DELETE FROM memberships WHERE user_id IN (?, ?)', [ADMIN, CONSULTA]);
  db.run('DELETE FROM users WHERE id IN (?, ?)', [ADMIN, CONSULTA]);
  db.run('DELETE FROM lead_respostas_questionario WHERE lead_id = ?', [LEAD]);
  db.run('DELETE FROM leads WHERE id = ?', [LEAD]);
  db.run('DELETE FROM organizations WHERE id = ?', [ORG]);
}

function criarMassa() {
  limpar();
  db.run(
    `INSERT INTO organizations (id, razao_social, cnpj, criado_em, atualizado_em)
     VALUES (?, 'Verificação 4.0 Leilões Ltda', '31222333000181', ?, ?)`,
    [ORG, ts, ts],
  );
  // Dados gravados de propósito: o passo em leitura tem de mostrar o que está
  // no banco para quem não pode editar. Lead só com razão social mediria o nada.
  db.run(
    `INSERT INTO leads (id, organization_id, status, status_em, razao_social, cnpj,
                        nome_fantasia, cidade, uf, email_geral, telefone_geral,
                        representante_nome, representante_cpf,
                        criado_em, atualizado_em)
     VALUES (?, ?, 'RASCUNHO', ?, 'Verificação 4.0 Leilões Ltda', '31222333000181',
             ?, 'Curitiba', 'PR', ?, '4133334444', 'Alice Admin', '52998224725', ?, ?)`,
    [LEAD, ORG, ts, FANTASIA, EMAIL_GERAL, ts, ts],
  );
  db.run(
    `INSERT INTO lead_respostas_questionario
       (id, organization_id, lead_id, pergunta, valor_numero, respondido_em, atualizado_em)
     VALUES (?, ?, ?, 'usuarios_sistema', ?, ?, ?)`,
    ['lrq_verif40', ORG, LEAD, USUARIOS_SISTEMA, ts, ts],
  );
  for (const [id, nome, email, papel] of [
    [ADMIN, 'Alice Admin', 'verif40admin@cliente.test', 'rol_cli_admin'],
    [CONSULTA, 'Clara Consulta', 'verif40consulta@cliente.test', 'rol_cli_consulta'],
  ]) {
    db.run(
      `INSERT INTO users (id, escopo, nome, email, senha_hash, email_confirmado_em,
                          criado_em, atualizado_em)
       VALUES (?, 'CLIENTE', ?, ?, 'nao-usada', ?, ?, ?)`,
      [id, nome, email, ts, ts, ts],
    );
    db.run(
      `INSERT INTO memberships (id, user_id, organization_id, role_id, principal,
                                criado_em, atualizado_em)
       VALUES (?, ?, ?, ?, 1, ?, ?)`,
      [`mem_${id}`, id, ORG, papel, ts, ts],
    );
  }
}
criarMassa();

// ---------------------------------------------------------------------------
// Navegador
// ---------------------------------------------------------------------------

function cookieDe(userId) {
  const { token } = criarSessao(
    db,
    { userId, escopo: 'CLIENTE', organizationId: ORG },
    new Date(),
  );
  return token;
}

const nav = await abrirNavegador(9371);
const aba = await novaAba(nav);

const problemas = [];

const PASSOS = [
  ['painel', '/central/cadastro'],
  ['empresa', '/central/cadastro/empresa'],
  ['questionario', '/central/cadastro/questionario'],
  ['documentos', '/central/cadastro/documentos'],
  ['revisao', '/central/cadastro/revisao'],
];

const LARGURAS = [
  ['1440', 1440, 900, false],
  ['820', 820, 900, false],
  ['celular', 390, 844, true],
  ['320', 320, 700, true],
];

/** Campos de formulário na tela, e o texto inteiro para procurar o aviso. */
const MEDIR = `(() => {
  const campos = document.querySelectorAll(
    'form input:not([type=hidden]):not([type=submit]), form textarea, form select',
  ).length;
  const botoes = document.querySelectorAll('form button[type=submit]').length;
  const texto = document.body.textContent.replace(/\\s+/g, ' ').trim();
  return JSON.stringify({ campos, botoes, texto });
})()`;

async function abrir(nome, caminho, largura, altura, celular) {
  await aba.tamanho(largura, altura, celular);
  await aba.ir(`${BASE}${caminho}`, 1600);
  const titulo = await aba.avaliar('document.title');
  const rolagem = await aba.avaliar('document.documentElement.scrollWidth');
  const visivel = await aba.avaliar('window.innerWidth');
  const arquivo = await aba.capturar(`${DESTINO}/${nome}.png`, true);
  if (rolagem > visivel + 1) {
    problemas.push(`${nome}: a página rola na horizontal (${rolagem} > ${visivel})`);
  }
  console.log(`${nome} | ${titulo} | largura=${rolagem}/${visivel} | ${arquivo}`);
  return JSON.parse(await aba.avaliar(MEDIR));
}

const AVISO_RECUSA = 'não pode';

/**
 * O que a leitura tem de mostrar em cada passo, por quem não pode editar.
 *
 * Um valor por tipo de dado, e não a lista inteira: o que se vigia aqui é a
 * tela ter trocado o formulário por **leitura do que está gravado**, não a
 * ordem dos campos.
 */
const EM_LEITURA = {
  empresa: [
    ['nome fantasia', FANTASIA],
    ['e-mail geral', EMAIL_GERAL],
    ['cidade', 'Curitiba'],
  ],
  questionario: [
    ['pergunta do questionário', 'Usuários cadastrados no sistema'],
    // Número distintivo de propósito: '37' casaria com qualquer "37" da página.
    ['resposta do questionário', USUARIOS_SISTEMA_NA_TELA],
  ],
  revisao: [
    ['nome fantasia', FANTASIA],
    ['e-mail geral', EMAIL_GERAL],
  ],
};

try {
  for (const [papel, userId, podeEditar] of [
    ['admin', ADMIN, true],
    ['consulta', CONSULTA, false],
  ]) {
    await aba.cookie(NOME_COOKIE.CLIENTE, cookieDe(userId), '/central');
    for (const [passo, caminho] of PASSOS) {
      for (const [rotulo, largura, altura, celular] of LARGURAS) {
        const nome = `4-0-${papel}-${passo}-${rotulo}`;
        const { campos, botoes, texto } = await abrir(nome, caminho, largura, altura, celular);

        // O passo tem de abrir para os dois papéis: a leitura é dos dois.
        if (texto.length < 80) {
          problemas.push(`${nome}: a página abriu praticamente vazia`);
        }
        if (/erro interno|Application error|Internal Server Error/i.test(texto)) {
          problemas.push(`${nome}: a guarda de permissão subiu até a tela como erro`);
        }

        // O painel do cadastro e o passo de documentos não são formulário de
        // campo: a afirmação de campo vale nos três passos que têm formulário.
        const temFormulario = passo === 'empresa' || passo === 'questionario';
        if (podeEditar) {
          if (temFormulario && campos === 0) {
            problemas.push(`${nome}: o formulário desapareceu para quem pode editar`);
          }
          if (texto.toLowerCase().includes('você não pode alterar o cadastro'.toLowerCase())) {
            problemas.push(`${nome}: aviso de recusa na tela de quem pode editar`);
          }
        } else {
          if (campos > 0) {
            problemas.push(
              `${nome}: ${campos} campo(s) de formulário na tela de quem não pode salvar`,
            );
          }
          if (passo !== 'painel' && !texto.toLowerCase().includes(AVISO_RECUSA)) {
            problemas.push(`${nome}: a tela não diz que este perfil não pode alterar o cadastro`);
          }
          // Sem formulário, a tela ainda tem de mostrar o que está gravado:
          // recusa sem dado nenhum deixava o perfil de consulta sem o cadastro
          // que ele tem permissão para ler.
          for (const [agulha, valor] of EM_LEITURA[passo] ?? []) {
            if (!texto.includes(valor)) {
              problemas.push(`${nome}: ${agulha} não aparece na leitura (${valor})`);
            }
          }
          // E o CPF do representante sai mascarado para quem não edita.
          if (passo === 'empresa' || passo === 'revisao') {
            if (texto.includes(CPF_INTEIRO)) {
              problemas.push(`${nome}: CPF do representante inteiro na tela de quem só lê`);
            }
            if (!texto.includes(CPF_MASCARADO)) {
              problemas.push(`${nome}: o CPF do representante não aparece nem mascarado`);
            }
          }
          console.log(`    consulta: campos=${campos} botoes=${botoes}`);
        }
      }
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
console.log('\nSem problemas: cadastro da Central verificado nos dois papéis.');
