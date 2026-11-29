/**
 * Verificação no navegador da infraestrutura contratada na Central (tarefas 6.4,
 * 6.5 e 6.6).
 *
 *     CHROMIUM_BIN=<chromium> node tests/navegador/central-infraestrutura.mjs
 *
 * Um comando, três larguras, cinco contas, e **falha** quando o console tem
 * erro, quando a página rola na horizontal, quando a tela afirma valor da Flex
 * numa infraestrutura paga direto ao provedor, quando um ambiente da conta não
 * aparece, quando o estado vazio não se explica, quando um perfil sem
 * `infra.ler` chega ao conteúdo **ou quando a tela mostra consumo sem
 * telemetria confiável** (tarefa 6.5).
 *
 * As cinco contas são os quatro desenhos possíveis da página:
 *
 *  1. **faturada pela Flex** — valor por recurso, soma do mês e um recurso sem
 *     valor informado, que é o caso em que a soma é parcial e tem de dizê-lo;
 *  2. **paga direto ao provedor, no pior caso de texto** — nome de ambiente,
 *     provedor, domínio, rótulo de recurso e janela de manutenção nos tetos das
 *     colunas, ambiente indisponível, e **nenhum** "R$" na tela: é a proibição
 *     da seção 5.6 vista de fora;
 *  3. **sem configuração** — o estado vazio honesto, que diz o que isso quer
 *     dizer sem prometer data;
 *  4. **perfil financeiro da empresa** — sem `infra.ler`: não vê o item no
 *     menu e, pedindo a URL na mão, recebe a recusa em vez do conteúdo.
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

// ---------------------------------------------------------------------------
// Massa: os tetos das colunas, para a tela romper aqui se for romper
// ---------------------------------------------------------------------------

/** 80 caracteres: o teto de `environments.nome`. */
const NOME_AMBIENTE_LONGO =
  'Produção principal com redundância ativa na região de São Paulo e réplica morna';
/** 80 caracteres: o teto de `infrastructures.provedor`. */
const PROVEDOR_LONGO =
  'Data center próprio em Uberlândia com interconexão dedicada ao provedor público';
/** Domínio longo e sem espaço: o pior caso de quebra de linha. */
const DOMINIO_LONGO =
  'producao-principal-redundante.leiloes-judiciais-e-patrimoniais-do-vale.flexauction.test';
/** 200 caracteres: o teto de `environments.janela_manutencao`. */
const JANELA_LONGA =
  'Todo segundo domingo do mês, das 2h às 5h (horário de Brasília), com aviso prévio de sete ' +
  'dias ao contato técnico e janela estendida até 7h quando houver atualização de banco de dados.';
/** 80 caracteres: o teto de `resources.rotulo`. */
const RECURSO_LONGO =
  'Armazenamento de objetos para mídia dos lotes, com versionamento e retenção';

const CONTAS = [
  {
    rotulo: 'faturada',
    org: 'org_verif64_a',
    usuario: 'usr_verif64_a',
    razaoSocial: 'Verificação 6.4 Leilões Ltda',
    nome: 'Ana Admin',
    cnpj: '64222333000181',
    papel: 'rol_cli_admin',
    infra: {
      id: 'inf_verif64_a',
      provedor: 'AWS',
      modelo: 'FATURADO_FLEX',
      inicio: '2026-02-01',
      responsavel: 'Equipe técnica Flex',
    },
    ambientes: [
      {
        id: 'env_verif64_a1',
        nome: 'Produção',
        tipo: 'PRODUCAO',
        status: 'ATIVO',
        provedor: null,
        regiao: 'sa-east-1',
        dominio: 'alfa.flexauction.test',
        janela: 'domingo, 2h às 5h',
        // Telemetria real e recente nos dois: um em uso folgado e um acima do
        // limite em vigor, que é o caso em que a tela tem de gritar.
        recursos: [
          { id: 'res_verif64_a1', rotulo: 'vCPU', tipo: 'VCPU', unidade: 'vCPU', qtd: 8, prov: 8, custo: 45000,
            amostra: { unidade: 'vCPU', valorMilesimos: 6000, horas: 1, real: true } },
          { id: 'res_verif64_a2', rotulo: 'Memória', tipo: 'RAM', unidade: 'GB', qtd: 32, prov: 16, custo: 30000,
            amostra: { unidade: 'GB', valorMilesimos: 20_000, horas: 2, real: true } },
        ],
      },
      {
        id: 'env_verif64_a2',
        nome: 'Homologação',
        tipo: 'HOMOLOGACAO',
        status: 'EM_MANUTENCAO',
        provedor: 'Magalu Cloud',
        regiao: 'br-se1',
        dominio: null,
        janela: null,
        // Sem valor informado: a soma do mês passa a ser parcial, e a tela diz.
        // Sem provisionado e sem amostra: é o ambiente que a tela tem de
        // declarar sem medição, em vez de mostrar zero.
        recursos: [
          { id: 'res_verif64_a3', rotulo: 'vCPU de homologação', tipo: 'VCPU', unidade: 'vCPU', qtd: 2, prov: null, custo: null },
        ],
      },
    ],
    esperaValores: true,
    esperaSomaParcial: true,
    ambientesEsperados: ['Produção', 'Homologação'],
    semPermissao: false,
    esperaConsumo: true,
  },
  {
    rotulo: 'provedor',
    org: 'org_verif64_b',
    usuario: 'usr_verif64_b',
    razaoSocial:
      'Companhia Nacional de Leilões Judiciais e Patrimoniais do Vale do Rio Grande S.A.',
    nome: 'Téo Técnico',
    cnpj: '64222333000182',
    papel: 'rol_cli_tecnico',
    infra: {
      id: 'inf_verif64_b',
      provedor: PROVEDOR_LONGO,
      modelo: 'CLIENTE_DIRETO',
      inicio: '2025-11-15',
      responsavel: null,
    },
    ambientes: [
      {
        id: 'env_verif64_b1',
        nome: NOME_AMBIENTE_LONGO,
        tipo: 'PRODUCAO',
        status: 'INDISPONIVEL',
        provedor: 'Oracle Cloud Infrastructure, região de Vinhedo',
        regiao: 'sa-vinhedo-1',
        dominio: DOMINIO_LONGO,
        janela: JANELA_LONGA,
        // As duas amostras existem e **nenhuma** pode aparecer: uma veio do
        // adaptador que simula, a outra é de duas semanas atrás. É a condição
        // da seção 5.6 vista de fora.
        recursos: [
          { id: 'res_verif64_b1', rotulo: RECURSO_LONGO, tipo: 'OUTRO', unidade: 'TB', qtd: 12, prov: 24, custo: null,
            amostra: { unidade: 'TB', valorMilesimos: 9000, horas: 1, real: false } },
          { id: 'res_verif64_b2', rotulo: 'Tráfego de saída', tipo: 'TRAFEGO', unidade: 'TB/mês', qtd: 3, prov: 3, custo: null,
            amostra: { unidade: 'TB/mês', valorMilesimos: 2000, horas: 336, real: true } },
        ],
      },
    ],
    esperaValores: false,
    esperaSomaParcial: false,
    ambientesEsperados: [NOME_AMBIENTE_LONGO],
    semPermissao: false,
    esperaConsumo: false,
    // Há amostra simulada e amostra vencida no banco desta conta: a tela tem
    // de declarar a ausência de telemetria confiável, e não mostrar número.
    esperaSemTelemetria: true,
  },
  {
    rotulo: 'vazia',
    org: 'org_verif64_c',
    usuario: 'usr_verif64_c',
    razaoSocial: 'Implantação 6.4 Leilões Ltda',
    nome: 'Clara Consulta',
    cnpj: '64222333000183',
    papel: 'rol_cli_consulta',
    infra: null,
    ambientes: [],
    esperaValores: false,
    esperaSomaParcial: false,
    ambientesEsperados: [],
    semPermissao: false,
  },
  {
    rotulo: 'financeiro',
    org: 'org_verif64_d',
    usuario: 'usr_verif64_d',
    razaoSocial: 'Financeira 6.4 Leilões Ltda',
    nome: 'Fábio Financeiro',
    cnpj: '64222333000184',
    papel: 'rol_cli_financeiro',
    infra: {
      id: 'inf_verif64_d',
      provedor: 'AWS',
      modelo: 'FATURADO_FLEX',
      inicio: '2026-03-01',
      responsavel: 'Equipe técnica Flex',
    },
    ambientes: [
      {
        id: 'env_verif64_d1',
        nome: 'Produção',
        tipo: 'PRODUCAO',
        status: 'ATIVO',
        provedor: null,
        regiao: 'sa-east-1',
        dominio: null,
        janela: null,
        recursos: [
          { id: 'res_verif64_d1', rotulo: 'vCPU', tipo: 'VCPU', unidade: 'vCPU', qtd: 4, custo: 45000 },
        ],
      },
    ],
    esperaValores: false,
    esperaSomaParcial: false,
    ambientesEsperados: [],
    semPermissao: true,
  },
  {
    rotulo: 'semrecurso',
    org: 'org_verif64_e',
    usuario: 'usr_verif64_e',
    razaoSocial: 'Recém-provisionada 6.4 Leilões Ltda',
    nome: 'Rita Admin',
    cnpj: '64222333000185',
    papel: 'rol_cli_admin',
    infra: {
      id: 'inf_verif64_e',
      provedor: 'AWS',
      modelo: 'FATURADO_FLEX',
      inicio: '2026-04-01',
      responsavel: 'Equipe técnica Flex',
    },
    // Ambiente de pé e nenhum recurso cadastrado: é a empresa em implantação
    // com a Flex faturando, e a tela não pode dizer que a conta dela é
    // R$ 0,00 — tem de dizer que ainda não há valor a somar.
    ambientes: [
      {
        id: 'env_verif64_e1',
        nome: 'Produção',
        tipo: 'PRODUCAO',
        status: 'PROVISIONANDO',
        provedor: null,
        regiao: 'sa-east-1',
        dominio: null,
        janela: null,
        recursos: [],
      },
    ],
    esperaValores: false,
    esperaSomaParcial: false,
    esperaSemValorASomar: true,
    ambientesEsperados: ['Produção'],
    semPermissao: false,
  },
];

function limpar() {
  for (const c of CONTAS) {
    db.run('DELETE FROM telemetria_amostras WHERE organization_id = ?', [c.org]);
    for (const a of c.ambientes) {
      for (const r of a.recursos) db.run('DELETE FROM resources WHERE id = ?', [r.id]);
      db.run('DELETE FROM environments WHERE id = ?', [a.id]);
    }
    if (c.infra) db.run('DELETE FROM infrastructures WHERE id = ?', [c.infra.id]);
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
      `INSERT INTO organizations (id, razao_social, cnpj, status, status_em, criado_em, atualizado_em)
       VALUES (?, ?, ?, 'PROSPECT', ?, ?, ?)`,
      [c.org, c.razaoSocial, c.cnpj, ts, ts, ts],
    );
    db.run(
      `INSERT INTO users (id, escopo, nome, email, senha_hash, email_confirmado_em,
                          criado_em, atualizado_em)
       VALUES (?, 'CLIENTE', ?, ?, 'nao-usada', ?, ?, ?)`,
      [c.usuario, c.nome, `verif64${c.rotulo}@cliente.test`, ts, ts, ts],
    );
    db.run(
      `INSERT INTO memberships (id, user_id, organization_id, role_id, principal,
                                criado_em, atualizado_em)
       VALUES (?, ?, ?, ?, 1, ?, ?)`,
      [`mem_${c.usuario}`, c.usuario, c.org, c.papel, ts, ts],
    );

    if (!c.infra) continue;
    db.run(
      `INSERT INTO infrastructures
         (id, organization_id, provedor, responsabilidade_financeira, vigencia_inicio,
          responsavel_nome, observacao, criado_em, atualizado_em)
       VALUES (?, ?, ?, ?, ?, ?, 'Nota interna da Flex: não mostrar ao cliente', ?, ?)`,
      [
        c.infra.id,
        c.org,
        c.infra.provedor,
        c.infra.modelo,
        c.infra.inicio,
        c.infra.responsavel,
        ts,
        ts,
      ],
    );
    for (const a of c.ambientes) {
      db.run(
        `INSERT INTO environments
           (id, organization_id, infrastructure_id, nome, tipo, status, provedor, regiao,
            instancia_identificador, dominio, ip, janela_manutencao, versao_sistema,
            atualizado_sistema_em, criado_em, atualizado_em)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'i-0abc123naomostrar', ?, '203.0.113.7', ?, '2.4.1', ?, ?, ?)`,
        [
          a.id,
          c.org,
          c.infra.id,
          a.nome,
          a.tipo,
          a.status,
          a.provedor,
          a.regiao,
          a.dominio,
          a.janela,
          ts,
          ts,
          ts,
        ],
      );
      for (const r of a.recursos) {
        db.run(
          `INSERT INTO resources
             (id, organization_id, environment_id, tipo, rotulo, unidade,
              quantidade_contratada, quantidade_provisionada, custo_mensal_centavos,
              criado_em, atualizado_em)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
          [
            r.id,
            c.org,
            a.id,
            r.tipo,
            r.rotulo,
            r.unidade,
            r.qtd,
            r.prov === undefined ? null : r.prov,
            r.custo,
            ts,
            ts,
          ],
        );
        if (!r.amostra) continue;
        db.run(
          `INSERT INTO telemetria_amostras
             (id, organization_id, environment_id, resource_id, metrica, unidade,
              valor_milesimos, coletado_em, fonte, adaptador_real, criado_em)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'verificacao', ?, ?)`,
          [
            `tlm_${r.id}`,
            c.org,
            a.id,
            r.id,
            r.tipo,
            r.amostra.unidade,
            r.amostra.valorMilesimos,
            new Date(Date.now() - r.amostra.horas * 3600 * 1000).toISOString(),
            r.amostra.real ? 1 : 0,
            ts,
          ],
        );
      }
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

function cookieDe(conta) {
  const { token } = criarSessao(
    db,
    { userId: conta.usuario, escopo: 'CLIENTE', organizationId: conta.org },
    new Date(),
  );
  return token;
}

const nav = await abrirNavegador(9379);
const aba = await novaAba(nav);

const problemas = [];

const LARGURAS = [
  ['1440', 1440, 900, false],
  ['390', 390, 844, true],
  ['320', 320, 700, true],
];

const MEDIR = `(() => {
  const visivel = (el) => {
    const r = el.getBoundingClientRect();
    const s = getComputedStyle(el);
    return r.width > 0 && r.height > 0 && s.visibility !== 'hidden' && s.display !== 'none';
  };
  const texto = (el) => (el ? el.textContent.replace(/\\s+/g, ' ').trim() : '');
  const principal = document.querySelector('main#conteudo');
  const ambientes = [...principal.querySelectorAll('h3')].filter(visivel).map(texto);
  const rotulos = [...principal.querySelectorAll('dl dt')].filter(visivel).map(texto);
  const avisos = [...principal.querySelectorAll('[role=status], [role=alert]')]
    .filter(visivel)
    .map(texto);
  const navegacao = [...document.querySelectorAll('nav a')].map(texto);
  const links = [...principal.querySelectorAll('a')].map((a) =>
    new URL(a.getAttribute('href'), location.origin).pathname,
  );
  return JSON.stringify({
    h1: texto(principal.querySelector('h1')),
    tituloDaAba: document.title,
    ambientes,
    rotulos,
    avisos,
    navegacao,
    links,
    corpoTexto: texto(principal),
  });
})()`;

try {
  for (const conta of CONTAS) {
    await aba.cookie(NOME_COOKIE.CLIENTE, cookieDe(conta), '/central');

    for (const [rotuloLargura, largura, altura, celular] of LARGURAS) {
      const nome = `6-4-${conta.rotulo}-${rotuloLargura}`;
      await aba.tamanho(largura, altura, celular);
      await aba.ir(`${BASE}/central/infraestrutura`, 1600);

      const rolagem = await aba.avaliar('document.documentElement.scrollWidth');
      const janela = await aba.avaliar('window.innerWidth');
      const m = JSON.parse(await aba.avaliar(MEDIR));
      const arquivo = await aba.capturar(`${DESTINO}/${nome}.png`, true);
      console.log(
        `${nome} | h1="${m.h1}" | ambientes=${m.ambientes.length} | ` +
          `largura=${rolagem}/${janela} | ${arquivo}`,
      );

      if (rolagem > janela + 1) {
        problemas.push(`${nome}: a página rola na horizontal (${rolagem} > ${janela})`);
      }
      if (!m.tituloDaAba.includes('Infraestrutura contratada')) {
        problemas.push(`${nome}: o título da aba não nomeia a tela ("${m.tituloDaAba}")`);
      }

      // O item do menu segue a mesma pergunta que a guarda faz.
      const temItem = m.navegacao.includes('Infraestrutura');
      if (temItem === conta.semPermissao) {
        problemas.push(
          `${nome}: item "Infraestrutura" ${temItem ? 'aparece' : 'falta'} no menu contra o esperado`,
        );
      }

      if (conta.semPermissao) {
        if (!/não inclui acesso à infraestrutura/i.test(m.corpoTexto)) {
          problemas.push(`${nome}: perfil sem infra.ler não recebeu a recusa`);
        }
        if (m.ambientes.length > 0 || /R\$/.test(m.corpoTexto)) {
          problemas.push(`${nome}: perfil sem infra.ler chegou ao conteúdo da infraestrutura`);
        }
        continue;
      }

      if (m.h1 !== 'Infraestrutura') {
        problemas.push(`${nome}: a manchete é "${m.h1}" e deveria ser "Infraestrutura"`);
      }

      // Dado de operação interna não atravessa para o cliente.
      // O endereço do ambiente tem portão próprio (seção 5.7, /central/acesso):
      // esta tela não o imprime, nem para quem administra a conta.
      for (const vazamento of [
        'i-0abc123naomostrar',
        '203.0.113.7',
        'Nota interna',
        'alfa.flexauction.test',
        DOMINIO_LONGO,
      ]) {
        if (m.corpoTexto.includes(vazamento)) {
          problemas.push(`${nome}: a tela mostra dado interno ("${vazamento}")`);
        }
      }

      if (conta.infra === null) {
        if (!/Nenhum ambiente registrado/i.test(m.corpoTexto)) {
          problemas.push(`${nome}: o estado vazio não se explica`);
        }
        if (/R\$/.test(m.corpoTexto)) {
          problemas.push(`${nome}: a tela fala de valor sem haver configuração`);
        }
        continue;
      }

      for (const esperado of conta.ambientesEsperados) {
        if (!m.ambientes.some((a) => a.includes(esperado))) {
          problemas.push(`${nome}: o ambiente "${esperado.slice(0, 40)}" não aparece`);
        }
      }
      if (!m.corpoTexto.includes(conta.infra.provedor.slice(0, 40))) {
        problemas.push(`${nome}: o provedor da configuração não aparece`);
      }

      const temValor = /R\$/.test(m.corpoTexto);
      if (temValor !== conta.esperaValores) {
        problemas.push(
          `${nome}: valor da Flex ${temValor ? 'aparece' : 'falta'} contra o esperado ` +
            `(modelo ${conta.infra.modelo})`,
        );
      }
      // A regra da seção 5.6 vista de fora: no modelo do provedor, nem a
      // palavra de cobrança da Flex pode aparecer.
      if (conta.infra.modelo === 'CLIENTE_DIRETO' && /na sua fatura|soma dos itens/i.test(m.corpoTexto)) {
        problemas.push(`${nome}: a tela simula cobrança da Flex num ambiente pago ao provedor`);
      }
      if (conta.esperaSemValorASomar && !/não há valor a somar/i.test(m.corpoTexto)) {
        problemas.push(`${nome}: configuração sem recurso não diz que não há valor a somar`);
      }
      if (conta.esperaSomaParcial && !/Soma dos itens com valor informado/i.test(m.corpoTexto)) {
        problemas.push(`${nome}: a soma é parcial e a tela a apresenta como total`);
      }
      if (!conta.esperaSomaParcial && conta.esperaValores) {
        if (/Soma dos itens com valor informado/i.test(m.corpoTexto)) {
          problemas.push(`${nome}: a tela diz que a soma é parcial sem item faltando`);
        }
      }

      // Consumo e limites (tarefas 6.5 e 6.6).
      const mostraConsumo = /% do (provisionado|contratado)/.test(m.corpoTexto);
      if (mostraConsumo !== Boolean(conta.esperaConsumo)) {
        problemas.push(
          `${nome}: consumo medido ${mostraConsumo ? 'aparece' : 'falta'} contra o esperado`,
        );
      }
      if (conta.esperaConsumo) {
        if (!/75% do provisionado/.test(m.corpoTexto)) {
          problemas.push(`${nome}: o percentual de uso do vCPU não aparece como 75%`);
        }
        if (!/Consumo acima do limite/i.test(m.corpoTexto)) {
          problemas.push(`${nome}: consumo acima do limite não é marcado`);
        }
        if (!/Abaixo do contratado/i.test(m.corpoTexto)) {
          problemas.push(`${nome}: recurso provisionado abaixo do contratado não é marcado`);
        }
        // O ambiente de homologação não tem medição: a tela tem de dizer.
        if (!/Ainda não há medição de consumo confiável/i.test(m.corpoTexto)) {
          problemas.push(`${nome}: ambiente sem medição não declara a ausência de telemetria`);
        }
        if (!/sem medição/i.test(m.corpoTexto)) {
          problemas.push(`${nome}: recurso sem medição não diz "sem medição"`);
        }
      } else if (conta.esperaSemTelemetria) {
        // Amostra simulada e amostra velha existem no banco desta conta, e
        // nenhuma pode virar número na tela. Ambiente **sem recurso** não entra
        // aqui: sem item contratado não há consumo a declarar, e o bloco de
        // recursos já diz que nada foi registrado.
        if (!/Ainda não há medição de consumo confiável/i.test(m.corpoTexto)) {
          problemas.push(
            `${nome}: a tela não declara a ausência de telemetria confiável`,
          );
        }
        if (/9 TB|2 TB\/mês/.test(m.corpoTexto)) {
          problemas.push(`${nome}: a tela mostra medição simulada ou vencida como consumo`);
        }
      }

      const forasDeRota = m.links.filter((l) => !l.startsWith('/central'));
      if (forasDeRota.length > 0) {
        problemas.push(`${nome}: link para fora da Central ${JSON.stringify(forasDeRota)}`);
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
console.log('\nSem problemas: infraestrutura contratada na Central verificada nas cinco contas.');
