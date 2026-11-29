/**
 * Verificação no navegador do histórico de infraestrutura (tarefa 6.10, seções
 * 6.7 e 6.8).
 *
 *     CHROMIUM_BIN=<chromium> node tests/navegador/historico-infra.mjs
 *
 * Um comando, três larguras, e **falha** quando o console tem erro, quando a
 * página rola na horizontal, quando a linha do tempo não junta as três origens,
 * quando o incidente aberto não diz o que falta para ser resolvido, quando o
 * incidente resolvido esconde a causa raiz, ou quando resolver um incidente
 * pela tela não grava a história no banco.
 *
 * A massa tem as três origens e os dois extremos do incidente:
 *
 *  1. uma alteração concluída (`change_requests`), que entra sozinha;
 *  2. uma janela de manutenção planejada, com indisponibilidade prevista;
 *  3. um incidente aberto, sem causa raiz: a tela tem de dizer o que falta;
 *  4. um incidente resolvido, com a história inteira escrita.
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
const DESTINO = process.argv[2] ?? 'docs/relatorios/capturas/fase-6';
const db = abrirBanco('var/flex-dev.sqlite');
const ts = new Date().toISOString();
/** Ontem: a detecção do incidente fica no passado, como a regra exige. */
const ontem = new Date(Date.now() - 86_400_000).toISOString();
const anteontem = new Date(Date.now() - 2 * 86_400_000).toISOString();

const ORG = 'org_verif610';
const USR_FLEX = 'usr_verif610_flex';
const INFRA = 'inf_verif610';
const AMBIENTE = 'env_verif610';
const JANELA = 'mnt_verif610';
const INC_ABERTO = 'inc_verif610_aberto';
const INC_RESOLVIDO = 'inc_verif610_resolvido';
const ALTERACAO = 'chg_verif610';

function limpar() {
  db.run('DELETE FROM audit_log WHERE organization_id = ?', [ORG]);
  db.run("DELETE FROM audit_log WHERE entidade_id LIKE '%verif610%'", []);
  db.run('DELETE FROM incidentes WHERE organization_id = ?', [ORG]);
  db.run('DELETE FROM manutencoes WHERE organization_id = ?', [ORG]);
  db.run('DELETE FROM change_requests WHERE organization_id = ?', [ORG]);
  db.run('DELETE FROM resources WHERE organization_id = ?', [ORG]);
  db.run('DELETE FROM environments WHERE organization_id = ?', [ORG]);
  db.run('DELETE FROM infrastructures WHERE organization_id = ?', [ORG]);
  db.run('DELETE FROM sessions WHERE user_id = ?', [USR_FLEX]);
  db.run('DELETE FROM memberships WHERE user_id = ?', [USR_FLEX]);
  db.run('DELETE FROM users WHERE id = ?', [USR_FLEX]);
  db.run('DELETE FROM organizations WHERE id = ?', [ORG]);
}

function criarMassa() {
  limpar();

  db.run(
    `INSERT INTO organizations (id, razao_social, nome_fantasia, cnpj, status, status_em,
                                criado_em, atualizado_em)
     VALUES (?, 'Verificação 6.10 Leilões Ltda', 'Verificação 6.10', '61033444000182',
             'PROSPECT', ?, ?, ?)`,
    [ORG, ts, ts, ts],
  );

  db.run(
    `INSERT INTO users (id, escopo, nome, email, senha_hash, email_confirmado_em,
                        criado_em, atualizado_em)
     VALUES (?, 'FLEX', 'Caio Técnico', 'verif610@flex.test', 'nao-usada', ?, ?, ?)`,
    [USR_FLEX, ts, ts, ts],
  );
  db.run(
    `INSERT INTO memberships (id, user_id, organization_id, role_id, principal,
                              criado_em, atualizado_em)
     VALUES (?, ?, NULL, 'rol_tecnico', 1, ?, ?)`,
    [`mem_${USR_FLEX}`, USR_FLEX, ts, ts],
  );

  db.run(
    `INSERT INTO infrastructures
       (id, organization_id, provedor, responsabilidade_financeira, vigencia_inicio,
        responsavel_nome, criado_em, atualizado_em)
     VALUES (?, ?, 'AWS', 'FATURADO_FLEX', '2026-03-01', 'Equipe técnica Flex', ?, ?)`,
    [INFRA, ORG, ts, ts],
  );
  db.run(
    `INSERT INTO environments
       (id, organization_id, infrastructure_id, nome, tipo, status, regiao,
        criado_em, atualizado_em)
     VALUES (?, ?, ?, 'Produção', 'PRODUCAO', 'ATIVO', 'sa-east-1', ?, ?)`,
    [AMBIENTE, ORG, INFRA, ts, ts],
  );

  // 1. A alteração concluída, que entra na linha do tempo sozinha.
  db.run(
    `INSERT INTO change_requests
       (id, organization_id, environment_id, tipo, escopo, status, cobranca_da_flex,
        preco_centavos, solicitado_por, solicitado_por_nome, solicitado_em,
        validado_tecnicamente_em, aprovado_em, aceito_em, risco_indisponibilidade,
        executado_em, concluido_em, criado_em, atualizado_em)
     VALUES (?, ?, ?, 'UPGRADE', 'Acrescentar: mais memória — 16 GB de RAM.', 'CONCLUIDA', 1,
             40000, ?, 'Ana Admin', ?, ?, ?, ?, 0, ?, ?, ?, ?)`,
    [ALTERACAO, ORG, AMBIENTE, USR_FLEX, anteontem, anteontem, anteontem, anteontem, ontem, ontem, ts, ts],
  );

  // 2. A janela planejada, que derruba o ambiente.
  db.run(
    `INSERT INTO manutencoes
       (id, organization_id, environment_id, titulo, descricao, status,
        indisponibilidade_prevista, inicio_previsto, fim_previsto,
        responsavel_nome, criado_em, atualizado_em)
     VALUES (?, ?, ?, 'Atualização do banco de dados', 'Troca de versão menor, com reinício.',
             'PLANEJADA', 1, ?, ?, 'Caio Técnico', ?, ?)`,
    [
      JANELA,
      ORG,
      AMBIENTE,
      new Date(Date.now() + 3 * 86_400_000).toISOString(),
      new Date(Date.now() + 3 * 86_400_000 + 7_200_000).toISOString(),
      ts,
      ts,
    ],
  );

  // 3. O incidente aberto, sem causa raiz nem resolução.
  db.run(
    `INSERT INTO incidentes
       (id, organization_id, environment_id, titulo, severidade, status, detectado_em,
        impacto, criado_em, atualizado_em)
     VALUES (?, ?, ?, 'Pregão indisponível na abertura', 'CRITICA', 'ABERTO', ?,
             'Os pregões da manhã ficaram inacessíveis por 18 minutos.', ?, ?)`,
    [INC_ABERTO, ORG, AMBIENTE, ontem, ts, ts],
  );

  // 4. O incidente resolvido, com a história inteira e custo associado.
  db.run(
    `INSERT INTO incidentes
       (id, organization_id, environment_id, titulo, severidade, status, detectado_em,
        impacto, criado_em, atualizado_em)
     VALUES (?, ?, ?, 'Lentidão no envio de lances', 'MEDIA', 'ABERTO', ?,
             'Os lances levaram até 8 segundos para confirmar.', ?, ?)`,
    [INC_RESOLVIDO, ORG, AMBIENTE, anteontem, ts, ts],
  );
  // Estado e história na mesma escrita: o `CHECK` da migração 024 recusa
  // `RESOLVIDO` sem causa raiz, impacto e resolução.
  db.run(
    `UPDATE incidentes
        SET status = 'RESOLVIDO', resolvido_em = ?, custo_centavos = 18900,
            causa_raiz = 'Índice ausente na tabela de lances depois da migração.',
            resolucao = 'Índice recriado e consulta revisada; tempo de confirmação volta a 300 ms.'
      WHERE id = ?`,
    [anteontem, INC_RESOLVIDO],
  );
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

function cookiesDe(userId, escopo, org, area) {
  const { sessao, token } = criarSessao(db, { userId, escopo, organizationId: org }, new Date());
  return {
    sessao: token,
    csrf: {
      nome: nomeCookieCsrf(area, sessao.id),
      valor: gerarTokenCsrf(vinculoDe(area, sessao.id)),
    },
  };
}

const nav = await abrirNavegador(9397);
const aba = await novaAba(nav);
const problemas = [];

const LARGURAS = [
  ['1440', 1440, 1100, false],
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
  const itens = [...document.querySelectorAll('main ol > li')].filter(visivel);
  return JSON.stringify({
    titulo: texto(document.querySelector('main h1')),
    quantos: itens.length,
    linhas: itens.map((li) => ({
      titulo: texto(li.querySelector('h3')),
      botoes: [...li.querySelectorAll('button')].filter(visivel).map(texto),
      texto: texto(li),
    })),
    abas: [...document.querySelectorAll('nav[aria-label="Filtrar por origem"] a')]
      .filter(visivel)
      .map(texto),
    dias: [...document.querySelectorAll('main section > h2')].filter(visivel).map(texto),
    texto: texto(document.querySelector('main')),
  });
})()`;

const CLICAR = (rotulo) => `
  (() => {
    const botao = [...document.querySelectorAll('button')]
      .find((b) => b.textContent.replace(/\\s+/g, ' ').trim() === ${JSON.stringify(rotulo)});
    if (!botao) return 'nao-encontrado';
    botao.click();
    return 'clicado';
  })()
`;

/** O botão de uma linha específica da linha do tempo, achada pelo título. */
const CLICAR_NA_LINHA = (titulo, rotulo) => `
  (() => {
    const texto = (el) => el.textContent.replace(/\\s+/g, ' ').trim();
    const li = [...document.querySelectorAll('main ol > li')]
      .find((item) => texto(item.querySelector('h3') ?? item) === ${JSON.stringify(titulo)});
    if (!li) return 'linha-nao-encontrada';
    const botao = [...li.querySelectorAll('button')]
      .find((b) => texto(b) === ${JSON.stringify(rotulo)});
    if (!botao) return 'nao-encontrado';
    botao.click();
    return 'clicado';
  })()
`;

const PREENCHER = (campo, valor) => `
  (() => {
    const el = document.querySelector('form [name=${JSON.stringify(campo)}]');
    if (!el) return 'nao-encontrado';
    const proto = el instanceof HTMLTextAreaElement
      ? HTMLTextAreaElement.prototype
      : HTMLInputElement.prototype;
    Object.getOwnPropertyDescriptor(proto, 'value').set.call(el, ${JSON.stringify(valor)});
    el.dispatchEvent(new Event('input', { bubbles: true }));
    return 'ok';
  })()
`;

try {
  const daFlex = cookiesDe(USR_FLEX, 'FLEX', null, 'PAINEL');
  await aba.cookie(NOME_COOKIE.FLEX, daFlex.sessao, '/admin');
  await aba.cookie(daFlex.csrf.nome, daFlex.csrf.valor, '/');

  for (const [rotuloLargura, largura, altura, celular] of LARGURAS) {
    await aba.tamanho(largura, altura, celular);
    const nome = `6-10-historico-${rotuloLargura}`;
    await aba.ir(`${BASE}/admin/infraestrutura/historico?empresa=${ORG}`, 1800);

    const rolagem = await aba.avaliar('document.documentElement.scrollWidth');
    const janela = await aba.avaliar('window.innerWidth');
    const m = JSON.parse(await aba.avaliar(MEDIR));
    const arquivo = await aba.capturar(`${DESTINO}/${nome}.png`, true);
    console.log(
      `${nome} | eventos=${m.quantos} | dias=${m.dias.length} | ` +
        `largura=${rolagem}/${janela} | ${arquivo}`,
    );

    if (rolagem > janela + 1) {
      problemas.push(`${nome}: a página rola na horizontal (${rolagem} > ${janela})`);
    }
    if (m.titulo !== 'Histórico de infraestrutura') {
      problemas.push(`${nome}: o título da página é "${m.titulo}"`);
    }
    if (m.quantos !== 4) {
      problemas.push(`${nome}: a linha do tempo mostra ${m.quantos} eventos, e a massa tem 4`);
    }
    // As três origens aparecem etiquetadas, e cada uma com a sua contagem.
    for (const origem of ['Alteração', 'Manutenção', 'Incidente']) {
      if (!m.texto.includes(origem)) {
        problemas.push(`${nome}: a origem "${origem}" não aparece na tela`);
      }
      if (!m.abas.some((aba_) => aba_.startsWith(origem))) {
        problemas.push(`${nome}: falta o filtro de origem "${origem}"`);
      }
    }
    if (m.dias.length < 2) {
      problemas.push(`${nome}: os eventos não estão agrupados por dia (${m.dias.length} grupos)`);
    }

    // O incidente aberto diz o que falta para ser resolvido.
    const aberto = m.linhas.find((l) => l.titulo === 'Pregão indisponível na abertura');
    if (!aberto) {
      problemas.push(`${nome}: o incidente aberto não aparece`);
    } else {
      for (const esperado of ['Crítica', 'Aberto', 'Falta para resolver', 'causa raiz']) {
        if (!aberto.texto.includes(esperado)) {
          problemas.push(`${nome}: o incidente aberto não mostra "${esperado}"`);
        }
      }
      if (!aberto.botoes.includes('Atualizar')) {
        problemas.push(`${nome}: o incidente aberto não oferece "Atualizar" a quem pode editar`);
      }
    }

    // O resolvido conta a história inteira, com custo.
    const resolvido = m.linhas.find((l) => l.titulo === 'Lentidão no envio de lances');
    if (!resolvido) {
      problemas.push(`${nome}: o incidente resolvido não aparece`);
    } else {
      for (const esperado of [
        'Resolvido',
        'Causa raiz:',
        'Índice ausente',
        'Resolução:',
        'R$ 189,00',
      ]) {
        if (!resolvido.texto.includes(esperado)) {
          problemas.push(`${nome}: o incidente resolvido não mostra "${esperado}"`);
        }
      }
      if (resolvido.botoes.includes('Atualizar')) {
        problemas.push(`${nome}: o incidente resolvido oferece "Atualizar", e ele é terminal`);
      }
    }

    // A janela avisa da indisponibilidade e separa previsto de real.
    const janelaLinha = m.linhas.find((l) => l.titulo === 'Atualização do banco de dados');
    if (!janelaLinha) {
      problemas.push(`${nome}: a janela de manutenção não aparece`);
    } else {
      for (const esperado of ['Derruba o ambiente', 'Prevista', 'ainda não começou']) {
        if (!janelaLinha.texto.includes(esperado)) {
          problemas.push(`${nome}: a janela não mostra "${esperado}"`);
        }
      }
    }

    // A alteração é fato, não decisão: aqui ela não tem botão.
    const alteracao = m.linhas.find((l) => l.titulo === 'Aumento de capacidade');
    if (!alteracao) {
      problemas.push(`${nome}: a alteração concluída não aparece na linha do tempo`);
    } else if (alteracao.botoes.length > 0) {
      problemas.push(
        `${nome}: a alteração oferece botão (${alteracao.botoes.join(', ')}), e é decidida na fila`,
      );
    }
  }

  // -------------------------------------------------------------------------
  // Resolver o incidente pela tela, como a pessoa faz
  // -------------------------------------------------------------------------
  await aba.tamanho(1440, 1200, false);
  await aba.ir(`${BASE}/admin/infraestrutura/historico?empresa=${ORG}`, 1800);

  // O botão do **incidente**, e não o primeiro "Atualizar" da página: a janela
  // de manutenção vem antes dele na linha do tempo, e abrir o formulário dela
  // mediria outro fluxo.
  const abriu = await aba.avaliar(CLICAR_NA_LINHA('Pregão indisponível na abertura', 'Atualizar'));
  if (abriu !== 'clicado') {
    problemas.push(`resolver: o botão "Atualizar" não foi encontrado (${abriu})`);
  } else {
    await new Promise((r) => setTimeout(r, 400));
    // Escolher `RESOLVIDO` tem de abrir os três campos da história.
    const escolheu = await aba.avaliar(`
      (() => {
        const sel = document.querySelector('form select[name="estado"]');
        if (!sel) return 'nao-encontrado';
        const opcao = [...sel.options].find((o) => o.value === 'RESOLVIDO');
        if (!opcao) return 'sem-resolvido';
        Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value')
          .set.call(sel, 'RESOLVIDO');
        sel.dispatchEvent(new Event('change', { bubbles: true }));
        return 'ok';
      })()
    `);
    if (escolheu !== 'ok') {
      problemas.push(`resolver: não deu para escolher o estado RESOLVIDO (${escolheu})`);
    } else {
      await new Promise((r) => setTimeout(r, 400));
      const campos = JSON.parse(
        await aba.avaliar(`(() => {
          const nomes = [...document.querySelectorAll('form input, form textarea, form select')]
            .map((e) => e.name).filter(Boolean);
          return JSON.stringify({ nomes });
        })()`),
      );
      for (const campo of ['causaRaiz', 'impacto', 'resolucao', 'custo']) {
        if (!campos.nomes.includes(campo)) {
          problemas.push(`resolver: o formulário não pede "${campo}" para resolver`);
        }
      }
      // Todo controle do formulário tem rótulo amarrado: é o que a auditoria
      // de interface cobra em toda tela desta plataforma.
      for (const nome of campos.nomes) {
        if (nome === '_csrf' || nome === 'evento' || nome === 'organizacao') continue;
        if (nome.startsWith('$')) continue;
        const temRotulo = await aba.avaliar(
          `Boolean(document.querySelector('form [name=${JSON.stringify(nome)}]')?.labels?.length)`,
        );
        if (temRotulo !== true && temRotulo !== 'true') {
          problemas.push(`resolver: o campo "${nome}" não tem rótulo amarrado`);
        }
      }

      await aba.avaliar(PREENCHER('causaRaiz', 'Fila de mensagens travada no nó de aplicação.'));
      await aba.avaliar(PREENCHER('resolucao', 'Fila drenada e limite de consumo elevado.'));
      const capturaFormulario = await aba.capturar(
        `${DESTINO}/6-10-historico-resolver-1440.png`,
        true,
      );
      console.log(`6-10-historico-resolver-1440 | ${capturaFormulario}`);

      const enviou = await aba.avaliar(CLICAR('Confirmar'));
      if (enviou !== 'clicado') {
        problemas.push(`resolver: o botão "Confirmar" não foi encontrado (${enviou})`);
      } else {
        await new Promise((r) => setTimeout(r, 2200));
        const gravado = db.one(
          'SELECT status, resolvido_em, causa_raiz, resolucao, impacto FROM incidentes WHERE id = ?',
          [INC_ABERTO],
        );
        if (gravado?.status !== 'RESOLVIDO') {
          problemas.push(`resolver: o incidente ficou em "${gravado?.status}" depois do envio`);
        }
        if (!gravado?.resolvido_em) {
          problemas.push('resolver: o incidente foi resolvido sem carimbo de data');
        }
        if (!String(gravado?.causa_raiz ?? '').includes('Fila de mensagens')) {
          problemas.push('resolver: a causa raiz digitada não chegou ao banco');
        }
        // O impacto que já estava gravado não foi apagado pelo envio.
        if (!String(gravado?.impacto ?? '').includes('18 minutos')) {
          problemas.push('resolver: o impacto que já estava gravado foi perdido');
        }
        // Uma linha para o estado e uma por campo alterado, cada qual com o
        // valor anterior e o novo — é o contrato da trilha do projeto.
        const doEstado = db.one(
          `SELECT valor_anterior, valor_novo FROM audit_log
            WHERE entidade_id = ? AND campo = 'status'
              AND acao = 'infraestrutura.incidente.estado.mudou'`,
          [INC_ABERTO],
        );
        if (doEstado?.valor_novo !== 'RESOLVIDO' || doEstado?.valor_anterior !== 'ABERTO') {
          problemas.push(
            `resolver: a trilha do estado é ${doEstado?.valor_anterior}→${doEstado?.valor_novo}`,
          );
        }
        const daCausa = db.one(
          `SELECT valor_novo FROM audit_log WHERE entidade_id = ? AND campo = 'causa_raiz'`,
          [INC_ABERTO],
        );
        if (!String(daCausa?.valor_novo ?? '').includes('Fila de mensagens')) {
          problemas.push('resolver: a causa raiz não entrou na trilha como campo alterado');
        }
        const captura = await aba.capturar(`${DESTINO}/6-10-historico-resolvido-1440.png`, true);
        console.log(`6-10-historico-resolvido-1440 | ${captura}`);
      }
    }
  }

  // -------------------------------------------------------------------------
  // Registrar manutenção: o formulário aparece e pede o que a regra exige
  // -------------------------------------------------------------------------
  await aba.tamanho(390, 844, true);
  await aba.ir(`${BASE}/admin/infraestrutura/historico?empresa=${ORG}`, 1800);
  const abriuForm = await aba.avaliar(CLICAR('Registrar manutenção'));
  if (abriuForm !== 'clicado') {
    problemas.push(`registrar: o botão "Registrar manutenção" não foi encontrado (${abriuForm})`);
  } else {
    await new Promise((r) => setTimeout(r, 400));
    const campos = JSON.parse(
      await aba.avaliar(`(() => {
        const nomes = [...document.querySelectorAll('form input, form textarea, form select')]
          .map((e) => e.name).filter(Boolean);
        return JSON.stringify({ nomes });
      })()`),
    );
    for (const campo of [
      'organizacao',
      'ambiente',
      'titulo',
      'inicioPrevisto',
      'fimPrevisto',
      'indisponibilidade',
    ]) {
      if (!campos.nomes.includes(campo)) {
        problemas.push(`registrar: o formulário de manutenção não pede "${campo}"`);
      }
    }
    const rolagem = await aba.avaliar('document.documentElement.scrollWidth');
    const janela = await aba.avaliar('window.innerWidth');
    if (rolagem > janela + 1) {
      problemas.push(`registrar: o formulário rola na horizontal em 390 px (${rolagem} > ${janela})`);
    }
    const captura = await aba.capturar(`${DESTINO}/6-10-historico-registrar-390.png`, true);
    console.log(`6-10-historico-registrar-390 | ${captura}`);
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
console.log('\nSem problemas: linha do tempo, resolução de incidente e registro verificados.');
