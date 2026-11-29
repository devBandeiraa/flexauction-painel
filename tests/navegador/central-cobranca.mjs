/**
 * Verificação no navegador dos dados de cobrança na Central (tarefa 5.9,
 * seção 5.5).
 *
 *     CHROMIUM_BIN=<chromium> node tests/navegador/central-cobranca.mjs
 *
 * Um comando, três larguras, três contas, e **falha** quando o console tem
 * erro, quando a página rola na horizontal, quando o formulário aparece para
 * quem não pode gravar, quando a gravação ou a recusa não dizem o que
 * aconteceu, quando o estado vazio promete dado que não existe ou quando algum
 * link leva a rota que esta fase não construiu.
 *
 * As três contas são os três desenhos possíveis da tela:
 *
 *  1. **financeiro, no pior caso de texto** — endereço no teto dos limites,
 *     e-mail longo sem espaço para quebrar, observação de 600 caracteres, razão
 *     social de 200 e um contato financeiro com nome e e-mail longos. É aqui
 *     que a tela rompe, se romper. Esta conta também grava e erra de propósito;
 *  2. **administrador** — vê e não altera: nenhum campo, nenhum botão, e o
 *     aviso de quem faz a mudança;
 *  3. **financeiro de empresa nova** — nada informado e nenhum contato
 *     financeiro cadastrado: os dois estados vazios honestos na mesma tela.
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
const DESTINO = process.argv[2] ?? 'docs/relatorios/capturas/fase-5';
const ROTA = '/central/cobranca';
const db = abrirBanco('var/flex-dev.sqlite');
const ts = new Date().toISOString();

// ---------------------------------------------------------------------------
// Massa
// ---------------------------------------------------------------------------

/** 200 caracteres: o teto de `LIMITE_COBRANCA.razaoSocial`. */
const RAZAO_LONGA =
  'Companhia Nacional de Leilões, Administração Judicial, Avaliações Patrimoniais e ' +
  'Intermediação de Bens Móveis e Imóveis do Estado do Paraná e Regiões Limítrofes ' +
  'Sociedade Anônima Ltda';

/** 600 caracteres: o teto de `LIMITE_COBRANCA.observacao`. */
const OBSERVACAO_LONGA =
  'Emitir a nota com o número do pedido interno no campo de observação, informando o centro ' +
  'de custo 4210 e a conta contábil 3.1.02.004, e enviar o arquivo XML para a caixa do ' +
  'departamento fiscal no mesmo dia da emissão. Notas emitidas depois do dia vinte e cinco ' +
  'de cada mês entram na competência seguinte para fins de conferência interna, e a segunda ' +
  'via precisa ser solicitada com quarenta e oito horas de antecedência, por escrito, com o ' +
  'número do contrato no assunto da mensagem, para que a conferência seja concluída antes do ' +
  'encerramento do período contábil deste grupo econômico.';

/** 180 caracteres: o teto de `LIMITE_COBRANCA.logradouro`. */
const LOGRADOURO_LONGO =
  'Avenida Presidente Getúlio Dornelles Vargas de Albuquerque Bittencourt do Nascimento ' +
  'Filho, Rodovia Marginal do Contorno Leste, Quadrante Industrial Norte, Setor Dois A';

const EMAIL_LONGO =
  'contas.a.pagar.e.a.receber.departamento.fiscal@companhianacionaldeleiloesdoparana.com.br';

const CONTAS = [
  {
    rotulo: 'financeiro',
    org: 'org_verif59_a',
    usuario: 'usr_verif59_a',
    nome: 'Fátima Financeiro',
    cnpj: '59222333000181',
    papel: 'rol_cli_financeiro',
    editavel: true,
    comDados: true,
    comContato: true,
    atua: true,
  },
  {
    rotulo: 'admin',
    org: 'org_verif59_b',
    usuario: 'usr_verif59_b',
    nome: 'Ana Admin',
    cnpj: '59222333000182',
    papel: 'rol_cli_admin',
    editavel: false,
    comDados: true,
    comContato: true,
    atua: false,
  },
  {
    rotulo: 'vazia',
    org: 'org_verif59_c',
    usuario: 'usr_verif59_c',
    nome: 'Nina Nova',
    cnpj: '59222333000183',
    papel: 'rol_cli_financeiro',
    editavel: true,
    comDados: false,
    comContato: false,
    atua: false,
  },
];

function limpar() {
  for (const c of CONTAS) {
    // A trilha não é apagada: `audit_log` é append-only (lib/auditoria.ts), e a
    // chave estrangeira da organização é ON DELETE SET NULL — as linhas desta
    // massa ficam sem empresa e fora do recorte de qualquer consulta da Central.
    db.run('DELETE FROM dados_cobranca WHERE organization_id = ?', [c.org]);
    db.run('DELETE FROM organization_contatos WHERE organization_id = ?', [c.org]);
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
                                  criado_em, atualizado_em)
       VALUES (?, ?, ?, ?, 'PROSPECT', ?, ?, ?)`,
      [
        c.org,
        `Verificação 5.9 ${c.rotulo} Leilões Ltda`,
        `Verificação 5.9 ${c.rotulo}`,
        c.cnpj,
        ts,
        ts,
        ts,
      ],
    );
    db.run(
      `INSERT INTO users (id, escopo, nome, email, senha_hash, email_confirmado_em,
                          criado_em, atualizado_em)
       VALUES (?, 'CLIENTE', ?, ?, 'nao-usada', ?, ?, ?)`,
      [c.usuario, c.nome, `verif59${c.rotulo}@cliente.test`, ts, ts, ts],
    );
    db.run(
      `INSERT INTO memberships (id, user_id, organization_id, role_id, principal,
                                criado_em, atualizado_em)
       VALUES (?, ?, ?, ?, 1, ?, ?)`,
      [`mem_${c.usuario}`, c.usuario, c.org, c.papel, ts, ts],
    );

    if (c.comContato) {
      db.run(
        `INSERT INTO organization_contatos
           (id, organization_id, tipo, nome, email, telefone, cargo, criado_em, atualizado_em)
         VALUES (?, ?, 'FINANCEIRO', ?, ?, '4133334444', ?, ?, ?)`,
        [
          `oct_fin_${c.rotulo}`,
          c.org,
          'Maria Aparecida de Souza Albuquerque Bittencourt do Nascimento Filha de Oliveira',
          EMAIL_LONGO,
          'Coordenadora do departamento fiscal e de contas a pagar',
          ts,
          ts,
        ],
      );
    }

    if (c.comDados) {
      db.run(
        `INSERT INTO dados_cobranca
           (id, organization_id, email_cobranca, telefone_cobranca, cep, logradouro, numero,
            complemento, bairro, cidade, uf, razao_social_faturamento, cnpj_faturamento,
            observacao_nota, contato_financeiro_id, criado_em, atualizado_em)
         VALUES (?, ?, ?, '4133335555', '80010010', ?, '1200-B/II-sup',
                 'Conjunto comercial 1.402, torre norte, entrada pelos fundos do bloco II',
                 'Centro Cívico Empresarial',
                 'São José dos Pinhais', 'PR', ?, '11222333000181', ?, ?, ?, ?)`,
        [
          `dco_${c.rotulo}`,
          c.org,
          EMAIL_LONGO,
          LOGRADOURO_LONGO,
          RAZAO_LONGA,
          OBSERVACAO_LONGA,
          c.comContato ? `oct_fin_${c.rotulo}` : null,
          ts,
          ts,
        ],
      );
      // Uma linha de trilha, para o histórico não ficar vazio justamente na
      // conta em que ele é o pior caso de texto.
      db.run(
        `INSERT INTO audit_log
           (id, organization_id, acao, entidade, entidade_id, campo, valor_anterior,
            valor_novo, ator_tipo, ator_user_id, ator_nome, origem_area, ocorrido_em)
         VALUES (?, ?, 'central.cobranca.salva', 'dados_cobranca', ?, 'cidade',
                 'Curitiba', 'São José dos Pinhais', 'USUARIO', ?, ?, 'CENTRAL', ?)`,
        // O id carrega o instante da rodada: `audit_log` é append-only e o
        // `limpar()` não a apaga, então um id fixo colidiria na segunda vez que
        // este script rodasse no mesmo banco de desenvolvimento.
        [`aud_verif59_${c.rotulo}_${Date.now()}`, c.org, `dco_${c.rotulo}`, c.usuario, c.nome, ts],
      );
    }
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

const nav = await abrirNavegador(9381);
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
const ROTAS_PERMITIDAS = [
  '/central',
  '/central/contatos',
  '/central/pagamentos',
  '/central/cadastro',
  '/central/minha-empresa',
  '/central/documentos',
  '/central/usuarios',
  '/central/contratos',
  '/central/acesso',
  '/central/seguranca',
  ROTA,
];

/** Campos que o formulário pode ter. Qualquer outro é campo a mais na tela. */
const CAMPOS_ESPERADOS = [
  'emailCobranca',
  'telefoneCobranca',
  'cepCobranca',
  'logradouroCobranca',
  'numeroCobranca',
  'complementoCobranca',
  'bairroCobranca',
  'cidadeCobranca',
  'ufCobranca',
  'razaoSocialFaturamento',
  'cnpjFaturamento',
  'observacaoNota',
  'contatoFinanceiroId',
];

const SECOES_NA_TELA = [
  'Onde avisamos',
  'Endereço de faturamento',
  'Para quem a nota é emitida',
  'Contato financeiro responsável',
  'Histórico de alterações',
];

/** Escreve num campo do formulário, pelo caminho que o React vê. */
function escrever(nome, valor) {
  return `(() => {
    const el = document.querySelector('main#conteudo form [name="${nome}"]');
    if (!el) return 'sem campo ${nome}';
    const proto = el instanceof HTMLTextAreaElement
      ? HTMLTextAreaElement.prototype
      : el instanceof HTMLSelectElement
        ? HTMLSelectElement.prototype
        : HTMLInputElement.prototype;
    Object.getOwnPropertyDescriptor(proto, 'value').set.call(el, ${JSON.stringify(valor)});
    el.dispatchEvent(new Event('input', { bubbles: true }));
    el.dispatchEvent(new Event('change', { bubbles: true }));
    return 'ok';
  })()`;
}

const ENVIAR = `(() => {
  const form = document.querySelector('main#conteudo form');
  if (!form) return 'sem formulário';
  form.requestSubmit(form.querySelector('button[type=submit]'));
  return 'enviado';
})()`;

const esperar = (ms) => new Promise((r) => setTimeout(r, ms));

try {
  for (const conta of CONTAS) {
    const cookies = cookiesDe(conta);
    await aba.cookie(NOME_COOKIE.CLIENTE, cookies.sessao, '/central');
    await aba.cookie(cookies.csrf.nome, cookies.csrf.valor, '/');

    for (const [rotulo, largura, altura, celular] of LARGURAS) {
      const nome = `5-9-${conta.rotulo}-${rotulo}`;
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
      if (m.h1 !== 'Dados de cobrança') {
        problemas.push(`${nome}: a manchete é "${m.h1}" e deveria ser "Dados de cobrança"`);
      }
      if (!m.tituloDaAba.includes('Dados de cobrança')) {
        problemas.push(`${nome}: o título da aba não é o da tela ("${m.tituloDaAba}")`);
      }
      for (const secao of SECOES_NA_TELA) {
        if (!m.secoes.includes(secao)) {
          problemas.push(`${nome}: a seção "${secao}" não aparece`);
        }
      }

      const campos = m.campos.filter((c) => c !== null);
      if (conta.editavel) {
        const inesperados = campos.filter((c) => !CAMPOS_ESPERADOS.includes(c));
        if (inesperados.length > 0) {
          problemas.push(`${nome}: campo editável fora da lista ${JSON.stringify(inesperados)}`);
        }
        if (!m.botoes.some((b) => /Salvar dados de cobrança/i.test(b))) {
          problemas.push(`${nome}: o formulário não oferece o botão de salvar`);
        }
        if (!/Nenhum dado de cartão/i.test(m.corpoTexto)) {
          problemas.push(`${nome}: a tela não diz que não guarda dado de cartão`);
        }
      } else {
        if (campos.length > 0) {
          problemas.push(
            `${nome}: campo editável para quem não pode gravar ${JSON.stringify(campos)}`,
          );
        }
        if (m.botoes.some((b) => /Salvar/i.test(b))) {
          problemas.push(`${nome}: botão de alteração para quem não pode gravar`);
        }
        if (!/responde pelo financeiro da sua empresa/i.test(m.corpoTexto)) {
          problemas.push(`${nome}: a tela não diz por que a alteração não está aqui`);
        }
      }

      if (conta.comDados) {
        if (/Nenhum dado de cobrança informado/i.test(m.corpoTexto)) {
          problemas.push(`${nome}: a tela diz que está vazia, e há dado gravado`);
        }
        if (!/São José dos Pinhais/.test(m.corpoTexto)) {
          problemas.push(`${nome}: o dado gravado não aparece na tela`);
        }
        if (!/Curitiba/.test(m.corpoTexto)) {
          problemas.push(`${nome}: o histórico de alterações não aparece`);
        }
      } else {
        if (!/Nenhum dado de cobrança informado/i.test(m.corpoTexto)) {
          problemas.push(`${nome}: a tela vazia não diz que usa o cadastro da empresa`);
        }
        if (!/Nenhuma alteração registrada ainda/i.test(m.corpoTexto)) {
          problemas.push(`${nome}: o histórico vazio não é dito como tal`);
        }
      }

      if (!conta.comContato) {
        if (!/ainda não tem contato financeiro cadastrado/i.test(m.corpoTexto)) {
          problemas.push(`${nome}: a tela não diz que falta contato financeiro`);
        }
        if (campos.includes('contatoFinanceiroId')) {
          problemas.push(`${nome}: há seletor de contato sem contato para escolher`);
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
    // 1. Recusa: endereço pela metade e CNPJ com dígito verificador errado.
    // -----------------------------------------------------------------------
    await aba.tamanho(1440, 900, false);
    await aba.ir(`${BASE}${ROTA}`, 1600);
    await aba.avaliar(escrever('cepCobranca', ''));
    await aba.avaliar(escrever('cnpjFaturamento', '11.222.333/0001-99'));
    await aba.avaliar(ENVIAR);
    await esperar(2500);

    const comErro = JSON.parse(await aba.avaliar(MEDIR));
    await aba.capturar(`${DESTINO}/5-9-financeiro-erro-1440.png`, true);
    console.log(`5-9-financeiro-erro | invalidos=${JSON.stringify(comErro.erros)}`);

    if (!comErro.erros.includes('cepCobranca')) {
      problemas.push('validação: o CEP apagado não foi marcado como inválido');
    }
    if (!comErro.erros.includes('cnpjFaturamento')) {
      problemas.push('validação: o CNPJ inválido não foi marcado como inválido');
    }
    const naoMudou = db.one(
      'SELECT cep, cnpj_faturamento FROM dados_cobranca WHERE organization_id = ?',
      [conta.org],
    );
    if (naoMudou?.cep !== '80010010' || naoMudou?.cnpj_faturamento !== '11222333000181') {
      problemas.push(`validação: a recusa alterou o banco (${JSON.stringify(naoMudou)})`);
    }

    // -----------------------------------------------------------------------
    // 2. Gravação: a cidade muda, a tela confirma e o histórico registra.
    // -----------------------------------------------------------------------
    await aba.ir(`${BASE}${ROTA}`, 1600);
    await aba.avaliar(escrever('cidadeCobranca', 'Londrina'));
    await aba.avaliar(escrever('emailCobranca', 'cobranca@verif59.test'));
    await aba.avaliar(ENVIAR);
    await esperar(2500);

    const salvo = JSON.parse(await aba.avaliar(MEDIR));
    await aba.capturar(`${DESTINO}/5-9-financeiro-salvo-1440.png`, true);
    console.log(`5-9-financeiro-salvo | avisos=${JSON.stringify(salvo.avisos).slice(0, 180)}`);

    if (!salvo.avisos.some((a) => /atualizados/i.test(a))) {
      problemas.push('gravação: a tela não confirmou a alteração');
    }
    const gravado = db.one(
      'SELECT cidade, email_cobranca FROM dados_cobranca WHERE organization_id = ?',
      [conta.org],
    );
    if (gravado?.cidade !== 'Londrina' || gravado?.email_cobranca !== 'cobranca@verif59.test') {
      problemas.push(`gravação: o banco ficou com ${JSON.stringify(gravado)}`);
    }
    if (!/de Curitiba para Londrina|para Londrina/i.test(salvo.corpoTexto)) {
      problemas.push('gravação: o histórico não mostra a mudança que acabou de acontecer');
    }
    const trilha = db.one(
      `SELECT COUNT(*) AS n FROM audit_log
        WHERE organization_id = ? AND acao = 'central.cobranca.salva' AND campo = 'cidade'`,
      [conta.org],
    );
    // Duas: a da massa e a que a tela acabou de fazer.
    if (Number(trilha?.n ?? 0) !== 2) {
      problemas.push(`gravação: a trilha tem ${trilha?.n} linha(s) de cidade, e deveriam ser 2`);
    }

    // -----------------------------------------------------------------------
    // 3. Gravação sem diferença: a tela diz que nada mudou, e não mente.
    // -----------------------------------------------------------------------
    await aba.ir(`${BASE}${ROTA}`, 1600);
    await aba.avaliar(ENVIAR);
    await esperar(2500);

    const semMudanca = JSON.parse(await aba.avaliar(MEDIR));
    await aba.capturar(`${DESTINO}/5-9-financeiro-sem-mudanca-1440.png`, true);
    if (!semMudanca.avisos.some((a) => /Nada para alterar/i.test(a))) {
      problemas.push('repetição: a tela confirmou alteração que não houve');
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
console.log('\nSem problemas: dados de cobrança verificados nas três contas.');
