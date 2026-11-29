/**
 * Verificação no navegador do catálogo de upgrade e da simulação na Central
 * (tarefa 6.7, seção 5.6).
 *
 *     CHROMIUM_BIN=<chromium> node tests/navegador/expansao-upgrade.mjs
 *
 * Um comando, três larguras, duas contas e seis endereços, e **falha** quando o
 * console tem erro, quando a página rola na horizontal, quando a seção de
 * expansão não aparece, quando a simulação não mostra o impacto calculado,
 * quando a recusa de parâmetro estragado não aparece **ou quando a tela fala de
 * valor da Flex numa infraestrutura paga direto ao provedor** — que é a
 * proibição da seção 5.6 vista de fora.
 *
 * As duas contas são os dois desenhos da seção:
 *
 *  1. **faturada pela Flex**, com preço de tabela publicado: é o caso em que a
 *     simulação tem acréscimo mensal, custo único, a primeira fatura cheia e a
 *     linha do proporcional dizendo por que não há mês a ratear (esta massa não
 *     tem assinatura em cobrança);
 *  2. **paga direto ao provedor**: a vitrine técnica é a mesma e nenhum "R$"
 *     pode aparecer na página.
 *
 * O catálogo nasce sem preço na migração (`027`), e preço é decisão humana. Por
 * isso este script **publica preço de tabela no início e o devolve a nulo no
 * fim**: sem isso não há simulação a verificar, e deixar o preço no banco de
 * desenvolvimento faria a próxima execução medir outra coisa.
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
const DESTINO = process.argv[2] ?? 'docs/relatorios/capturas/fase-6';
const db = abrirBanco('var/flex-dev.sqlite');
const ts = new Date().toISOString();

/** Preços publicados só durante a verificação, em centavos. */
const PRECOS = [
  ['mais_vcpu', 30_000, 15_000],
  ['mais_memoria', 20_000, null],
  ['mais_armazenamento', 9_900, null],
];

const CONTAS = [
  {
    rotulo: 'faturada',
    org: 'org_verif67_a',
    usuario: 'usr_verif67_a',
    razaoSocial: 'Verificação 6.7 Leilões Ltda',
    nome: 'Ana Admin',
    cnpj: '67222333000181',
    papel: 'rol_cli_admin',
    modelo: 'FATURADO_FLEX',
    infra: 'inf_verif67_a',
    ambiente: 'env_verif67_a',
    esperaValores: true,
  },
  {
    rotulo: 'provedor',
    org: 'org_verif67_b',
    usuario: 'usr_verif67_b',
    razaoSocial: 'Verificação 6.7 Patrimonial S.A.',
    nome: 'Bruno Admin',
    cnpj: '67333444000182',
    papel: 'rol_cli_admin',
    modelo: 'CLIENTE_DIRETO',
    infra: 'inf_verif67_b',
    ambiente: 'env_verif67_b',
    esperaValores: false,
  },
];

function limpar() {
  for (const c of CONTAS) {
    db.run('DELETE FROM resources WHERE organization_id = ?', [c.org]);
    db.run('DELETE FROM environments WHERE organization_id = ?', [c.org]);
    db.run('DELETE FROM infrastructures WHERE organization_id = ?', [c.org]);
    db.run('DELETE FROM sessions WHERE user_id = ?', [c.usuario]);
    db.run('DELETE FROM memberships WHERE user_id = ?', [c.usuario]);
    db.run('DELETE FROM users WHERE id = ?', [c.usuario]);
    db.run('DELETE FROM organizations WHERE id = ?', [c.org]);
  }
  // O catálogo volta a não ter preço: ele é global, e preço é decisão humana.
  for (const [codigo] of PRECOS) {
    db.run(
      `UPDATE upgrade_opcoes
          SET preco_mensal_centavos = NULL, preco_unico_centavos = NULL, atualizado_em = ?
        WHERE codigo = ?`,
      [ts, codigo],
    );
  }
}

function criarMassa() {
  limpar();
  for (const [codigo, mensal, unico] of PRECOS) {
    db.run(
      `UPDATE upgrade_opcoes
          SET preco_mensal_centavos = ?, preco_unico_centavos = ?, atualizado_em = ?
        WHERE codigo = ?`,
      [mensal, unico, ts, codigo],
    );
  }

  for (const c of CONTAS) {
    db.run(
      `INSERT INTO organizations (id, razao_social, cnpj, status, status_em, criado_em, atualizado_em)
       VALUES (?, ?, ?, 'PROSPECT', ?, ?, ?)`,
      [c.org, c.razaoSocial, c.cnpj, ts, ts, ts],
    );
    db.run(
      `INSERT INTO users (id, escopo, nome, email, senha_hash, email_confirmado_em,
                          criado_em, atualizado_em)
       VALUES (?, 'CLIENTE', ?, ?, 'nao-usada', ?, ?, ?)`,
      [c.usuario, c.nome, `verif67${c.rotulo}@cliente.test`, ts, ts, ts],
    );
    db.run(
      `INSERT INTO memberships (id, user_id, organization_id, role_id, principal,
                                criado_em, atualizado_em)
       VALUES (?, ?, ?, ?, 1, ?, ?)`,
      [`mem_${c.usuario}`, c.usuario, c.org, c.papel, ts, ts],
    );
    db.run(
      `INSERT INTO infrastructures
         (id, organization_id, provedor, responsabilidade_financeira, vigencia_inicio,
          responsavel_nome, criado_em, atualizado_em)
       VALUES (?, ?, 'AWS', ?, '2026-03-01', 'Equipe técnica Flex', ?, ?)`,
      [c.infra, c.org, c.modelo, ts, ts],
    );
    db.run(
      `INSERT INTO environments
         (id, organization_id, infrastructure_id, nome, tipo, status, regiao,
          criado_em, atualizado_em)
       VALUES (?, ?, ?, 'Produção', 'PRODUCAO', 'ATIVO', 'sa-east-1', ?, ?)`,
      [c.ambiente, c.org, c.infra, ts, ts],
    );
    db.run(
      `INSERT INTO resources
         (id, organization_id, environment_id, tipo, rotulo, unidade,
          quantidade_contratada, quantidade_provisionada, custo_mensal_centavos,
          criado_em, atualizado_em)
       VALUES (?, ?, ?, 'VCPU', 'vCPU', 'vCPU', 8, 8, ?, ?, ?)`,
      [`rsc_${c.ambiente}`, c.org, c.ambiente, c.modelo === 'FATURADO_FLEX' ? 180_000 : null, ts, ts],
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

function cookieDe(conta) {
  const { token } = criarSessao(
    db,
    { userId: conta.usuario, escopo: 'CLIENTE', organizationId: conta.org },
    new Date(),
  );
  return token;
}

const nav = await abrirNavegador(9387);
const aba = await novaAba(nav);

const problemas = [];

const LARGURAS = [
  ['1440', 1440, 900, false],
  ['390', 390, 844, true],
  ['320', 320, 700, true],
];

/**
 * Os seis endereços da seção. Cada um é um estado que a tela tem de saber
 * desenhar, e dois deles vêm de parâmetro estragado na URL — que é o que
 * acontece quando alguém edita o endereço na mão.
 */
const ENDERECOS = [
  ['sem-escolha', '/central/infraestrutura'],
  ['vcpu-3', '/central/infraestrutura?opcao=mais_vcpu&unidades=3'],
  ['memoria-1', '/central/infraestrutura?opcao=mais_memoria&unidades=1'],
  ['sob-consulta', '/central/infraestrutura?opcao=redundancia&unidades=1'],
  ['opcao-invalida', '/central/infraestrutura?opcao=nao_existe&unidades=1'],
  ['unidades-invalidas', '/central/infraestrutura?opcao=mais_vcpu&unidades=999'],
];

const MEDIR = `(() => {
  const visivel = (el) => {
    const r = el.getBoundingClientRect();
    const s = getComputedStyle(el);
    return r.width > 0 && r.height > 0 && s.visibility !== 'hidden' && s.display !== 'none';
  };
  const texto = (el) => (el ? el.textContent.replace(/\\s+/g, ' ').trim() : '');
  const secao = document.querySelector('#expandir');
  if (!secao) return JSON.stringify({ existe: false });
  const campo = secao.querySelector('#unidades-de-upgrade');
  const select = secao.querySelector('#opcao-de-upgrade');
  return JSON.stringify({
    existe: true,
    titulo: texto(secao.querySelector('h2')),
    opcoes: [...secao.querySelectorAll('li h4')].filter(visivel).map(texto),
    rotulos: [...secao.querySelectorAll('dl dt')].filter(visivel).map(texto),
    valores: [...secao.querySelectorAll('dl dd')].filter(visivel).map(texto),
    avisos: [...secao.querySelectorAll('[role=status], [role=alert]')].filter(visivel).map(texto),
    selecionado: select ? select.value : null,
    unidades: campo ? campo.value : null,
    temRotuloSelect: Boolean(secao.querySelector('label[for=opcao-de-upgrade]')),
    temRotuloCampo: Boolean(secao.querySelector('label[for=unidades-de-upgrade]')),
    texto: texto(secao),
  });
})()`;

try {
  for (const conta of CONTAS) {
    await aba.cookie(NOME_COOKIE.CLIENTE, cookieDe(conta), '/central');

    for (const [rotuloLargura, largura, altura, celular] of LARGURAS) {
      await aba.tamanho(largura, altura, celular);

      for (const [rotuloEndereco, caminho] of ENDERECOS) {
        const nome = `6-7-${conta.rotulo}-${rotuloEndereco}-${rotuloLargura}`;
        await aba.ir(`${BASE}${caminho}`, 1600);

        const rolagem = await aba.avaliar('document.documentElement.scrollWidth');
        const janela = await aba.avaliar('window.innerWidth');
        const m = JSON.parse(await aba.avaliar(MEDIR));
        // Captura só do primeiro endereço de cada largura e do caso com
        // simulação: seis capturas por largura por conta seria ruído.
        const capturar = rotuloEndereco === 'sem-escolha' || rotuloEndereco === 'vcpu-3';
        const arquivo = capturar ? await aba.capturar(`${DESTINO}/${nome}.png`, true) : '—';
        console.log(
          `${nome} | secao=${m.existe} | opcoes=${m.opcoes?.length ?? 0} | ` +
            `largura=${rolagem}/${janela} | ${arquivo}`,
        );

        if (rolagem > janela + 1) {
          problemas.push(`${nome}: a página rola na horizontal (${rolagem} > ${janela})`);
        }
        if (!m.existe) {
          problemas.push(`${nome}: a seção de expansão não existe na página`);
          continue;
        }
        if (m.titulo !== 'Expandir a infraestrutura') {
          problemas.push(`${nome}: o título da seção é "${m.titulo}"`);
        }
        if (m.opcoes.length !== 7) {
          problemas.push(`${nome}: o catálogo mostra ${m.opcoes.length} opções, e são 7`);
        }
        if (!m.temRotuloSelect || !m.temRotuloCampo) {
          problemas.push(`${nome}: campo do formulário sem rótulo amarrado`);
        }

        // A proibição da seção 5.6, vista de fora.
        const temValor = /R\$/.test(m.texto);
        if (temValor !== conta.esperaValores) {
          problemas.push(
            `${nome}: valor da Flex ${temValor ? 'aparece' : 'falta'} contra o esperado ` +
              `(modelo ${conta.modelo})`,
          );
        }
        if (!conta.esperaValores && /mensalidade|proporcional de/i.test(m.texto)) {
          problemas.push(`${nome}: a seção fala de cobrança da Flex num ambiente do provedor`);
        }

        if (rotuloEndereco === 'opcao-invalida') {
          if (!/não está no catálogo/i.test(m.texto)) {
            problemas.push(`${nome}: opção inexistente na URL não recebeu recusa`);
          }
          if (m.selecionado !== '') {
            problemas.push(`${nome}: o formulário ficou com opção escolhida depois da recusa`);
          }
        }
        if (rotuloEndereco === 'unidades-invalidas') {
          if (!/simulação vai de 1 a 16/i.test(m.texto)) {
            problemas.push(`${nome}: quantidade fora do teto não recebeu recusa com o teto`);
          }
          if (/Acréscimo na mensalidade/i.test(m.texto)) {
            problemas.push(`${nome}: a tela simulou preço com quantidade recusada`);
          }
        }
        if (rotuloEndereco === 'sem-escolha' && /Acréscimo na mensalidade/i.test(m.texto)) {
          problemas.push(`${nome}: há resultado de simulação sem escolha na URL`);
        }
        if (rotuloEndereco === 'sob-consulta' && conta.esperaValores) {
          if (!/ainda não está publicado/i.test(m.texto)) {
            problemas.push(`${nome}: opção sem preço não diz que o preço não está publicado`);
          }
          if (conta.esperaValores && /Acréscimo na mensalidade/i.test(m.texto)) {
            problemas.push(`${nome}: opção sem preço produziu número`);
          }
        }

        if (rotuloEndereco === 'vcpu-3' && conta.esperaValores) {
          if (m.selecionado !== 'mais_vcpu' || m.unidades !== '3') {
            problemas.push(
              `${nome}: o formulário não lembra a escolha (${m.selecionado}/${m.unidades})`,
            );
          }
          // 3 unidades de R$ 300,00 = R$ 900,00 por mês; R$ 450,00 de execução.
          for (const esperado of ['R$ 900,00', 'R$ 450,00', 'Primeira fatura com o valor cheio']) {
            if (!m.texto.includes(esperado)) {
              problemas.push(`${nome}: a simulação não mostra "${esperado}"`);
            }
          }
          // Esta massa não tem assinatura em cobrança (montá-la pediria o
          // ciclo inteiro da fase 3), então o esperado aqui é a linha do
          // proporcional dizendo por que não há mês a ratear. O rateio com
          // número está coberto em tests/infraestrutura/catalogo.test.ts.
          if (!/Proporcional (do mês|de \d{2}\/\d{4})/.test(m.texto)) {
            problemas.push(`${nome}: a simulação não mostra a linha do proporcional`);
          }
          if (!/não está em cobrança agora|Proporcional de \d{2}\/\d{4}/.test(m.texto)) {
            problemas.push(`${nome}: sem ciclo, a tela não diz por que não há proporcional`);
          }
          if (!/Estimativa/i.test(m.texto)) {
            problemas.push(`${nome}: o resultado não se declara estimativa`);
          }
          if (!/parada programada/i.test(m.texto)) {
            problemas.push(`${nome}: opção com risco de indisponibilidade não avisa da parada`);
          }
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
console.log('\nSem problemas: catálogo de upgrade e simulação verificados nas duas contas.');
