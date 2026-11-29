/**
 * Isolamento entre empresas na superfície da fase 6 (tarefa 6.18, seção 8).
 *
 * `tests/isolamento.test.ts` prova o **mecanismo** (a organização vem da
 * sessão, o repositório recusa consulta sem filtro); `isolamento-cadastro`,
 * `isolamento-comercial`, `isolamento-central` e `isolamento-financeiro`
 * provam as entidades das fases 2 a 5. Este arquivo faz o mesmo pelas quatro
 * superfícies que a fase 6 criou e que o critério da tarefa nomeia:
 * **ambiente**, **solicitação** de mudança, **chamado** e **deployment** —
 * mais o que anda com elas: o histórico de manutenção e incidente e os
 * comunicados.
 *
 * O ataque tem quatro formas, uma por bloco, e um controle:
 *
 *  1. **a leitura não mistura empresas.** Com as duas empresas cheias de massa
 *     equivalente, nenhuma leitura de Alfa deixa escapar uma agulha de Beta. A
 *     lista de agulhas tem pelo menos uma por superfície **lida pelo cliente**
 *     — id e nome do ambiente, domínio e identificador da instância, id da
 *     configuração, id do pedido, id, código e assunto do chamado e título do
 *     comunicado —, e cada uma delas aparece de fato na resposta da própria
 *     empresa, que é o que faz a varredura poder falhar. O deployment fica
 *     fora deste bloco porque **nenhuma** leitura o devolve ao cliente: ele é
 *     provado nos blocos 2 e 4, pelo efeito no banco. O teste varre o JSON da
 *     resposta inteira, e não um campo escolhido a dedo: campo novo
 *     acrescentado depois cai dentro da varredura sem ninguém lembrar de
 *     incluí-lo;
 *  2. **id da outra empresa não alcança o alvo.** Alfa manda, na chamada, o id
 *     de um ambiente, pedido ou chamado de Beta — e, nas portas do Painel, a
 *     Flex ainda diz `organizacao: 'org_a'` para que a guarda não tenha como
 *     se apoiar no parâmetro. A porta responde "inexistente" e **o dado de
 *     Beta fica como estava**: a conferência do efeito é o que separa recusa
 *     de verdade de recusa decorativa;
 *  3. **a recusa não revela a existência.** Id de outra empresa e id inventado
 *     recebem a mesma resposta. Diferença entre as duas transforma a lista de
 *     ids num oráculo que diz o que existe na outra empresa;
 *  4. **a sessão não troca de lado.** Sessão da Flex é recusada nas portas da
 *     Central (infraestrutura contratada, pedidos, chamados, ajuda), e sessão
 *     de cliente é recusada nas portas do Painel — inclusive quando o cliente
 *     passa a **própria** organização no parâmetro que essas portas aceitam.
 *
 * E o controle, que não é ataque: as mesmas portas, com o alvo da própria
 * empresa, alcançam. Sem ele o arquivo passaria inteiro com todas as funções
 * quebradas devolvendo `null`.
 *
 * **A camada acima não está aqui, e por quê.** As Server Actions de
 * `app/central/**` derivam a organização da sessão e nunca do `FormData`
 * (D-100); as do Painel declaram a empresa e passam por `escopoDeDados`. Quem
 * prova isso com sessão e CSRF de verdade são os e2e de cada tela.
 */
import { test, describe, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { cenarioDuasEmpresas, T0, type Cenario } from './ajuda/cenario.ts';
import type { Banco } from '../lib/db/driver.ts';
import type { Contexto } from '../lib/tenant/contexto.ts';
import { EscopoIncorretoError, PermissaoNegadaError } from '../lib/auth/rbac.ts';
import { AcessoCruzadoError } from '../lib/tenant/contexto.ts';
import { ATOR_SISTEMA, ORIGEM_SISTEMA, atorDoContexto } from '../lib/auditoria.ts';
import { definirEscritor } from '../lib/log.ts';
import {
  criarArmazenamentoLocal,
  definirPortaArmazenamento,
} from '../lib/integracoes/armazenamento/index.ts';

import {
  filtroDoInventario,
  inventarioDaEmpresa,
  inventarioDeAmbientes,
} from '../lib/infraestrutura/inventario.ts';
import {
  aceitarValor,
  decidirMudanca,
  entradaDaDecisao,
  entradaDoPedido,
  filaDeMudancas,
  meusAmbientes,
  minhaMudanca,
  minhasMudancas,
  registrarPedido,
} from '../lib/infraestrutura/solicitacoes.ts';
import {
  entradaDoEstado,
  entradaDoIncidente,
  entradaDaManutencao,
  filtroDoHistorico,
  linhaDoTempo,
  registrarIncidente,
  moverManutencao,
  registrarManutencao,
} from '../lib/infraestrutura/historico.ts';
import { minhaInfraestrutura } from '../lib/central/infraestrutura.ts';
import {
  abrirChamado,
  chamadoDaCentral,
  meusChamados,
  responderChamado,
} from '../lib/suporte/chamados.ts';
import {
  atribuirChamado,
  chamadoDaFila,
  filaDeChamados,
  filtroDaFila as filtroDaFilaDeChamados,
} from '../lib/suporte/fila.ts';
import { ajudaDaCentral, comunicadosDoPainel } from '../lib/suporte/conteudo.ts';
import {
  agendarAtualizacao,
  fichaDeRelease,
  listaDeReleases,
  mudarEstadoDaAtualizacao,
  salvarRelease,
} from '../lib/releases/releases.ts';
import { listaDeImplantacoes } from '../lib/implantacao/implantacao.ts';

definirEscritor(() => {});

const AGORA = T0.toISOString();
const ESCRITA = { ator: ATOR_SISTEMA, origem: ORIGEM_SISTEMA };

/**
 * O retrato de uma empresa no cenário. Cada valor nasce diferente entre Alfa e
 * Beta de propósito: valor igual nas duas não serve de agulha, porque achá-lo
 * na resposta de Alfa não prova vazamento.
 */
type Perfil = {
  org: string;
  marca: string;
  ctx: () => Contexto;
  dominio: string;
  instancia: string;
  nomeAmbiente: string;
  assuntoChamado: string;
  tituloComunicado: string;
  observacaoDeploy: string;
};

const ALFA: Perfil = {
  org: 'org_a',
  marca: 'Alfa',
  ctx: () => cenario.ctxClienteA,
  dominio: 'leiloes.alfa.test',
  instancia: 'i-alfa-0001',
  nomeAmbiente: 'Producao Alfa',
  assuntoChamado: 'Lance não é aceito no leilão da Alfa',
  tituloComunicado: 'Janela de manutenção combinada com a Alfa',
  observacaoDeploy: 'Atualização acertada com o time da Alfa',
};

const BETA: Perfil = {
  org: 'org_b',
  marca: 'Beta',
  ctx: () => cenario.ctxClienteB,
  dominio: 'leiloes.beta.test',
  instancia: 'i-beta-0002',
  nomeAmbiente: 'Producao Beta',
  assuntoChamado: 'Relatório não abre no portal da Beta',
  tituloComunicado: 'Indisponibilidade programada da Beta',
  observacaoDeploy: 'Atualização acertada com o time da Beta',
};

type Massa = {
  perfil: Perfil;
  infraId: string;
  ambienteId: string;
  pedidoId: string;
  chamadoId: string;
  codigoDoChamado: string;
  comunicadoId: string;
  deploymentId: string;
  agulhas: string[];
};

let cenario: Cenario;
let releaseId: string;

beforeEach(() => {
  cenario = cenarioDuasEmpresas();
  definirPortaArmazenamento(
    criarArmazenamentoLocal({ raiz: mkdtempSync(join(tmpdir(), 'flex-iso6-')) }),
  );
});

afterEach(() => {
  definirPortaArmazenamento(null);
  cenario.db.close();
});

function escritaDe(ctx: Contexto, area: 'CENTRAL' | 'PAINEL') {
  return {
    ator: atorDoContexto(cenario.db, ctx),
    origem: { area, ip: '203.0.113.7', userAgent: 'teste' },
  };
}

/** Primeiro código do catálogo semeado pela migração `027`, já precificado. */
function codigoDoCatalogo(): string {
  const linha = cenario.db.one<{ codigo: string }>(
    "SELECT codigo FROM upgrade_opcoes WHERE ativo = 1 AND categoria = 'RECURSO' ORDER BY ordem LIMIT 1",
  );
  assert.ok(linha, 'a migração 027 deve semear o catálogo');
  cenario.db.run(
    'UPDATE upgrade_opcoes SET preco_mensal_centavos = 50000, risco_indisponibilidade = 0 WHERE codigo = ?',
    [linha.codigo],
  );
  return linha.codigo;
}

/** A versão é da Flex e atravessa a carteira: uma só para as duas empresas. */
function criarRelease(): string {
  const salvo = salvarRelease(
    cenario.db,
    cenario.ctxFlex,
    {
      id: '',
      versao: '3.4.0',
      tipo: 'CORRECAO',
      resumo: 'Correção do envio de lances.',
      publicadoEm: '2026-11-20',
      estrategiaRollback: 'Voltar para a 3.3.9.',
    },
    escritaDe(cenario.ctxFlex, 'PAINEL'),
  );
  assert.ok(salvo.ok, `a versão deveria nascer: ${JSON.stringify(salvo)}`);
  return salvo.id;
}

/** Enche uma empresa com uma linha de cada superfície da fase 6. */
async function encher(perfil: Perfil, codigo: string): Promise<Massa> {
  const db = cenario.db;
  const ctx = perfil.ctx();
  const infraId = `inf_${perfil.marca.toLowerCase()}`;
  const ambienteId = `env_${perfil.marca.toLowerCase()}`;

  db.run(
    `INSERT INTO infrastructures
       (id, organization_id, provedor, responsabilidade_financeira, vigencia_inicio,
        criado_em, atualizado_em)
     VALUES (?, ?, 'AWS', 'FATURADO_FLEX', '2026-01-01', ?, ?)`,
    [infraId, perfil.org, AGORA, AGORA],
  );
  db.run(
    `INSERT INTO environments
       (id, organization_id, infrastructure_id, nome, tipo, status, dominio,
        instancia_identificador, criado_em, atualizado_em)
     VALUES (?, ?, ?, ?, 'PRODUCAO', 'ATIVO', ?, ?, ?, ?)`,
    [
      ambienteId,
      perfil.org,
      infraId,
      perfil.nomeAmbiente,
      perfil.dominio,
      perfil.instancia,
      AGORA,
      AGORA,
    ],
  );

  // Pedido de mudança, levado pela Flex até APROVADA com valor: é o estado em
  // que o aceite do cliente é esperado, e é nele que a troca de id interessa.
  const dados = new FormData();
  dados.set('opcao', codigo);
  dados.set('unidades', '2');
  dados.set('tipo', 'UPGRADE');
  dados.set('ambiente', ambienteId);
  dados.set('observacao', `Pedido da ${perfil.marca}`);
  const pedido = registrarPedido(db, ctx, entradaDoPedido(dados), escritaDe(ctx, 'CENTRAL'), T0);
  assert.ok(pedido.ok, `o pedido deveria passar: ${JSON.stringify(pedido)}`);
  for (const acao of ['analisar', 'validar', 'aprovar']) {
    const decisao = new FormData();
    decisao.set('solicitacao', pedido.id);
    decisao.set('organizacao', perfil.org);
    decisao.set('acao', acao);
    if (acao === 'aprovar') decisao.set('preco', '500,00');
    const feita = decidirMudanca(
      db,
      cenario.ctxFlex,
      entradaDaDecisao(decisao),
      escritaDe(cenario.ctxFlex, 'PAINEL'),
      T0,
    );
    assert.ok(feita.ok, `a decisão "${acao}" deveria passar: ${JSON.stringify(feita)}`);
  }

  // Chamado, aberto pela própria Central.
  const chamado = await abrirChamado(
    db,
    ctx,
    {
      categoria: 'TECNICO',
      assunto: perfil.assuntoChamado,
      descricao: `A tela volta para a lista sem mensagem nenhuma, na ${perfil.marca}.`,
      prioridadeSugerida: 'ALTA',
    },
    ESCRITA,
    T0,
  );
  assert.ok(chamado.ok, `o chamado deveria abrir: ${JSON.stringify(chamado)}`);

  // Comunicado dirigido a esta empresa (o de `organization_id` nulo é de todas
  // e não é agulha).
  const comunicadoId = `com_${perfil.marca.toLowerCase()}`;
  db.run(
    `INSERT INTO comunicados
       (id, organization_id, tipo, titulo, corpo, vigencia_inicio, publicado_em,
        criado_em, atualizado_em)
     VALUES (?, ?, 'MANUTENCAO', ?, ?, ?, ?, ?, ?)`,
    [
      comunicadoId,
      perfil.org,
      perfil.tituloComunicado,
      `Detalhe da janela combinada com a ${perfil.marca}.`,
      AGORA,
      AGORA,
      AGORA,
      AGORA,
    ],
  );

  // Deployment desta empresa, agendado pela Flex.
  const agendado = agendarAtualizacao(
    db,
    cenario.ctxFlex,
    {
      releaseId,
      organizacaoId: perfil.org,
      environmentId: ambienteId,
      agendadoPara: '2026-12-10T03:00:00.000Z',
      observacao: perfil.observacaoDeploy,
    },
    escritaDe(cenario.ctxFlex, 'PAINEL'),
    T0,
  );
  assert.ok(agendado.ok, `o agendamento deveria passar: ${JSON.stringify(agendado)}`);
  const deploymentId =
    db.one<{ id: string }>(
      'SELECT id FROM deployments WHERE organization_id = ? ORDER BY criado_em DESC LIMIT 1',
      [perfil.org],
    )?.id ?? '';
  assert.notEqual(deploymentId, '', 'o deployment deveria existir no banco');

  return {
    perfil,
    infraId,
    ambienteId,
    pedidoId: pedido.id,
    chamadoId: chamado.id,
    codigoDoChamado: chamado.codigo,
    comunicadoId,
    deploymentId,
    agulhas: [
      perfil.org,
      perfil.nomeAmbiente,
      perfil.dominio,
      perfil.instancia,
      perfil.assuntoChamado,
      perfil.tituloComunicado,
      perfil.observacaoDeploy,
      infraId,
      ambienteId,
      pedido.id,
      chamado.id,
      chamado.codigo,
      comunicadoId,
      deploymentId,
    ],
  };
}

/** O cenário completo: as duas empresas cheias, construído uma vez por teste. */
async function duasEmpresasCheias(): Promise<{ a: Massa; b: Massa }> {
  // Empresa em prospecção não recebe versão (`empresaViva`): as duas nascem
  // ativas para que o deployment seja possível nas duas, e o teste meça o
  // isolamento e não o status comercial. Transição primeiro, `UPDATE` depois:
  // é a ordem que o gatilho da migração `011` cobra.
  cenario.db.run(
    `INSERT INTO organization_status_transicoes
       (id, organization_id, de, para, motivo, origem_area, ocorrido_em, criado_em) VALUES
       ('trs_ia', 'org_a', 'PROSPECT', 'ATIVO', 'Entrou em produção.', 'PAINEL', ?, ?),
       ('trs_ib', 'org_b', 'PROSPECT', 'ATIVO', 'Entrou em produção.', 'PAINEL', ?, ?)`,
    [AGORA, AGORA, AGORA, AGORA],
  );
  cenario.db.run(
    "UPDATE organizations SET status = 'ATIVO', status_em = ? WHERE id IN ('org_a', 'org_b')",
    [AGORA],
  );
  const codigo = codigoDoCatalogo();
  releaseId = criarRelease();
  const a = await encher(ALFA, codigo);
  const b = await encher(BETA, codigo);
  return { a, b };
}

/** Nenhuma agulha da outra empresa em nenhum canto da resposta. */
function semAgulhasDe(valor: unknown, massa: Massa, onde: string): void {
  const texto = JSON.stringify(valor ?? null);
  for (const agulha of massa.agulhas) {
    assert.ok(
      !texto.includes(agulha),
      `${onde}: "${agulha}" (da empresa ${massa.perfil.org}) apareceu na resposta`,
    );
  }
}

/** Alguma agulha da própria empresa na resposta: a varredura não é vazia. */
function comAlgumaAgulhaDe(valor: unknown, massa: Massa, onde: string): void {
  const texto = JSON.stringify(valor ?? null);
  assert.ok(
    massa.agulhas.some((agulha) => texto.includes(agulha)),
    `${onde}: nenhuma agulha da própria empresa ${massa.perfil.org} apareceu — a varredura passaria com a leitura quebrada`,
  );
}

function pedidoNoBanco(db: Banco, id: string) {
  return db.one<{ status: string; aceito_em: string | null; preco_centavos: number | null }>(
    'SELECT status, aceito_em, preco_centavos FROM change_requests WHERE id = ?',
    [id],
  );
}

function mensagensDoChamado(db: Banco, ticketId: string): number {
  return (
    db.one<{ n: number }>('SELECT COUNT(*) AS n FROM ticket_mensagens WHERE ticket_id = ?', [
      ticketId,
    ])?.n ?? 0
  );
}

function contar(db: Banco, tabela: string, org: string): number {
  return (
    db.one<{ n: number }>(`SELECT COUNT(*) AS n FROM ${tabela} WHERE organization_id = ?`, [org])
      ?.n ?? 0
  );
}

// ---------------------------------------------------------------------------
// 1. A leitura não mistura empresas
// ---------------------------------------------------------------------------

describe('1. nenhuma leitura de Alfa devolve dado de Beta', () => {
  test('as leituras da Central só trazem a própria empresa', async () => {
    const { a, b } = await duasEmpresasCheias();
    const db = cenario.db;
    const ctx = cenario.ctxClienteA;

    const leituras: Array<[string, unknown]> = [
      ['minhaInfraestrutura', minhaInfraestrutura(db, ctx, T0)],
      ['meusAmbientes', meusAmbientes(db, ctx)],
      ['minhasMudancas', minhasMudancas(db, ctx)],
      ['minhaMudanca (própria)', minhaMudanca(db, ctx, a.pedidoId)],
      ['meusChamados', meusChamados(db, ctx)],
      ['chamadoDaCentral (próprio)', chamadoDaCentral(db, ctx, a.chamadoId)],
      ['ajudaDaCentral', ajudaDaCentral(db, ctx, { busca: '', categoria: null }, T0)],
    ];

    for (const [onde, valor] of leituras) {
      semAgulhasDe(valor, b, onde);
      comAlgumaAgulhaDe(valor, a, onde);
    }
  });

  test('o inventário do Painel recortado em Alfa não traz ambiente de Beta', async () => {
    const { a, b } = await duasEmpresasCheias();
    const linhas = inventarioDaEmpresa(cenario.db, cenario.ctxFlex, 'org_a');
    semAgulhasDe(linhas, b, 'inventarioDaEmpresa(org_a)');
    comAlgumaAgulhaDe(linhas, a, 'inventarioDaEmpresa(org_a)');
  });

  test('a ficha da versão mostra as duas empresas à Flex, e só a ela', async () => {
    // A versão é da Flex e atravessa a carteira de propósito: é ela que diz
    // quais clientes receberam (seção 6.9). O isolamento aqui é o do bloco 4 —
    // cliente não entra —, e o controle é que a ficha vê as duas.
    const { a, b } = await duasEmpresasCheias();
    const ficha = fichaDeRelease(cenario.db, cenario.ctxFlex, releaseId);
    comAlgumaAgulhaDe(ficha, a, 'fichaDeRelease');
    comAlgumaAgulhaDe(ficha, b, 'fichaDeRelease');
  });
});

// ---------------------------------------------------------------------------
// 2. Id da outra empresa não alcança o alvo
// ---------------------------------------------------------------------------

describe('2. id de Beta na chamada de Alfa não alcança o dado', () => {
  test('leitura de pedido e chamado de outra empresa devolve inexistente', async () => {
    const { b } = await duasEmpresasCheias();
    const db = cenario.db;
    const ctx = cenario.ctxClienteA;

    assert.equal(minhaMudanca(db, ctx, b.pedidoId), null);
    assert.equal(chamadoDaCentral(db, ctx, b.chamadoId), null);
  });

  test('o aceite do valor de um pedido de Beta é recusado e não carimba nada', async () => {
    const { b } = await duasEmpresasCheias();
    const db = cenario.db;
    const antes = pedidoNoBanco(db, b.pedidoId);
    assert.equal(antes?.aceito_em, null);

    const recusado = aceitarValor(db, cenario.ctxClienteA, b.pedidoId, ESCRITA, T0);
    assert.equal(recusado.ok, false, JSON.stringify(recusado));
    if (recusado.ok) throw new Error('inalcançável');
    assert.equal(recusado.motivo, 'inexistente');

    const depois = pedidoNoBanco(db, b.pedidoId);
    assert.equal(depois?.aceito_em, null, 'o pedido de Beta foi aceito por Alfa');
    assert.equal(depois?.status, antes?.status);
  });

  test('o aceite do próprio pedido alcança (controle)', async () => {
    const { a } = await duasEmpresasCheias();
    const aceito = aceitarValor(cenario.db, cenario.ctxClienteA, a.pedidoId, ESCRITA, T0);
    assert.equal(aceito.ok, true, JSON.stringify(aceito));
    assert.notEqual(pedidoNoBanco(cenario.db, a.pedidoId)?.aceito_em, null);
  });

  test('resposta a chamado de Beta é recusada e não grava mensagem', async () => {
    const { a, b } = await duasEmpresasCheias();
    const db = cenario.db;
    const antes = mensagensDoChamado(db, b.chamadoId);

    const recusada = await responderChamado(
      db,
      cenario.ctxClienteA,
      { chamadoId: b.chamadoId, corpo: 'Alguma novidade sobre este caso?' },
      ESCRITA,
      T0,
    );
    assert.equal(recusada.ok, false, JSON.stringify(recusada));
    if (recusada.ok) throw new Error('inalcançável');
    assert.equal(recusada.motivo, 'nao_encontrado');
    assert.equal(mensagensDoChamado(db, b.chamadoId), antes, 'Alfa escreveu no chamado de Beta');

    // Controle: a mesma resposta, no próprio chamado, grava.
    const antesDoProprio = mensagensDoChamado(db, a.chamadoId);
    const propria = await responderChamado(
      db,
      cenario.ctxClienteA,
      { chamadoId: a.chamadoId, corpo: 'Alguma novidade sobre este caso?' },
      ESCRITA,
      T0,
    );
    assert.equal(propria.ok, true, JSON.stringify(propria));
    assert.equal(mensagensDoChamado(db, a.chamadoId), antesDoProprio + 1);
  });

  test('pedido de mudança com ambiente de Beta é recusado por campo', async () => {
    const { b } = await duasEmpresasCheias();
    const db = cenario.db;
    const antes = contar(db, 'change_requests', 'org_b');

    const dados = new FormData();
    dados.set('opcao', codigoDoCatalogo());
    dados.set('unidades', '1');
    dados.set('tipo', 'UPGRADE');
    dados.set('ambiente', b.ambienteId);
    const recusado = registrarPedido(
      db,
      cenario.ctxClienteA,
      entradaDoPedido(dados),
      escritaDe(cenario.ctxClienteA, 'CENTRAL'),
      T0,
    );
    assert.equal(recusado.ok, false, JSON.stringify(recusado));
    if (recusado.ok) throw new Error('inalcançável');
    // O motivo por si é ambíguo (observação longa também recusa por `campos`):
    // o campo nomeado é o que prova que a recusa foi a do ambiente alheio.
    assert.equal(recusado.motivo, 'campos');
    assert.equal(recusado.campos?.ambiente, 'Escolha um ambiente da sua empresa.');
    assert.equal(contar(db, 'change_requests', 'org_b'), antes);
  });

  test('a Flex não decide pedido de Beta dizendo que é de Alfa', async () => {
    const { b } = await duasEmpresasCheias();
    const db = cenario.db;
    const antes = pedidoNoBanco(db, b.pedidoId);

    const dados = new FormData();
    dados.set('solicitacao', b.pedidoId);
    dados.set('organizacao', 'org_a');
    dados.set('acao', 'recusar');
    dados.set('motivo', 'Pedido fora do combinado comercial.');
    const recusado = decidirMudanca(
      db,
      cenario.ctxFlex,
      entradaDaDecisao(dados),
      escritaDe(cenario.ctxFlex, 'PAINEL'),
      T0,
    );
    assert.equal(recusado.ok, false, JSON.stringify(recusado));
    if (recusado.ok) throw new Error('inalcançável');
    assert.equal(recusado.motivo, 'inexistente');
    assert.equal(pedidoNoBanco(db, b.pedidoId)?.status, antes?.status);
  });

  test('manutenção e incidente não entram num ambiente de outra empresa', async () => {
    const { a, b } = await duasEmpresasCheias();
    const db = cenario.db;
    const manutencoesAntes = contar(db, 'manutencoes', 'org_a');
    const incidentesAntes = contar(db, 'incidentes', 'org_a');

    const janela = new FormData();
    janela.set('organizacao', 'org_a');
    janela.set('ambiente', b.ambienteId);
    janela.set('titulo', 'Troca de instância');
    janela.set('descricao', 'Troca da instância de produção, com parada curta.');
    janela.set('inicioPrevisto', '2026-12-07T02:00');
    janela.set('fimPrevisto', '2026-12-07T05:00');
    const manutencao = registrarManutencao(
      db,
      cenario.ctxFlex,
      entradaDaManutencao(janela),
      escritaDe(cenario.ctxFlex, 'PAINEL'),
      T0,
    );
    assert.equal(manutencao.ok, false, JSON.stringify(manutencao));
    if (manutencao.ok) throw new Error('inalcançável');
    assert.equal(manutencao.motivo, 'ambiente', JSON.stringify(manutencao));

    const falha = new FormData();
    falha.set('organizacao', 'org_a');
    falha.set('ambiente', b.ambienteId);
    falha.set('titulo', 'Indisponibilidade do portal');
    falha.set('severidade', 'ALTA');
    falha.set('detectadoEm', '2026-11-24T10:00');
    falha.set('impacto', 'O portal ficou fora por quarenta minutos.');
    falha.set('custo', '');
    const incidente = registrarIncidente(
      db,
      cenario.ctxFlex,
      entradaDoIncidente(falha),
      escritaDe(cenario.ctxFlex, 'PAINEL'),
      T0,
    );
    assert.equal(incidente.ok, false, JSON.stringify(incidente));
    if (incidente.ok) throw new Error('inalcançável');
    assert.equal(incidente.motivo, 'ambiente', JSON.stringify(incidente));

    assert.equal(contar(db, 'manutencoes', 'org_a'), manutencoesAntes);
    assert.equal(contar(db, 'incidentes', 'org_a'), incidentesAntes);

    // Controle: as mesmas duas chamadas, com o ambiente da própria empresa,
    // alcançam. Sem ele o teste passaria com as duas escritas quebradas por
    // qualquer outro motivo.
    janela.set('ambiente', a.ambienteId);
    const propria = registrarManutencao(
      db,
      cenario.ctxFlex,
      entradaDaManutencao(janela),
      escritaDe(cenario.ctxFlex, 'PAINEL'),
      T0,
    );
    assert.equal(propria.ok, true, JSON.stringify(propria));
    falha.set('ambiente', a.ambienteId);
    const propriaFalha = registrarIncidente(
      db,
      cenario.ctxFlex,
      entradaDoIncidente(falha),
      escritaDe(cenario.ctxFlex, 'PAINEL'),
      T0,
    );
    assert.equal(propriaFalha.ok, true, JSON.stringify(propriaFalha));
    assert.equal(contar(db, 'manutencoes', 'org_a'), manutencoesAntes + 1);
    assert.equal(contar(db, 'incidentes', 'org_a'), incidentesAntes + 1);
  });

  test('deployment não é agendado em Alfa apontando ambiente de Beta', async () => {
    const { b } = await duasEmpresasCheias();
    const db = cenario.db;
    const antes = contar(db, 'deployments', 'org_a');

    const recusado = agendarAtualizacao(
      db,
      cenario.ctxFlex,
      {
        releaseId,
        organizacaoId: 'org_a',
        environmentId: b.ambienteId,
        agendadoPara: '2026-12-11T03:00:00.000Z',
        observacao: 'tentativa cruzada',
      },
      escritaDe(cenario.ctxFlex, 'PAINEL'),
      T0,
    );
    assert.equal(recusado.ok, false, JSON.stringify(recusado));
    if (recusado.ok) throw new Error('inalcançável');
    assert.equal(recusado.motivo, 'ambiente_de_outra_empresa');
    assert.equal(contar(db, 'deployments', 'org_a'), antes);
  });
});

// ---------------------------------------------------------------------------
// 3. A recusa não revela a existência
// ---------------------------------------------------------------------------

describe('3. id de Beta e id inventado recebem a mesma resposta', () => {
  test('as leituras da Central não distinguem alheio de inexistente', async () => {
    const { b } = await duasEmpresasCheias();
    const db = cenario.db;
    const ctx = cenario.ctxClienteA;

    assert.deepEqual(minhaMudanca(db, ctx, b.pedidoId), minhaMudanca(db, ctx, 'chg_inventado'));
    assert.deepEqual(
      chamadoDaCentral(db, ctx, b.chamadoId),
      chamadoDaCentral(db, ctx, 'tkt_inventado'),
    );
  });

  test('as escritas não distinguem alheio de inexistente', async () => {
    const { b } = await duasEmpresasCheias();
    const db = cenario.db;

    const alheio = aceitarValor(db, cenario.ctxClienteA, b.pedidoId, ESCRITA, T0);
    const inventado = aceitarValor(db, cenario.ctxClienteA, 'chg_inventado', ESCRITA, T0);
    assert.deepEqual(alheio, inventado);

    const respostaAlheia = await responderChamado(
      db,
      cenario.ctxClienteA,
      { chamadoId: b.chamadoId, corpo: 'Alguma novidade sobre este caso?' },
      ESCRITA,
      T0,
    );
    const respostaInventada = await responderChamado(
      db,
      cenario.ctxClienteA,
      { chamadoId: 'tkt_inventado', corpo: 'Alguma novidade sobre este caso?' },
      ESCRITA,
      T0,
    );
    assert.deepEqual(respostaAlheia, respostaInventada);

    const dadosAlheio = new FormData();
    dadosAlheio.set('solicitacao', b.pedidoId);
    dadosAlheio.set('organizacao', 'org_a');
    dadosAlheio.set('acao', 'recusar');
    dadosAlheio.set('motivo', 'Pedido fora do combinado comercial.');
    const dadosInventado = new FormData();
    dadosInventado.set('solicitacao', 'chg_inventado');
    dadosInventado.set('organizacao', 'org_a');
    dadosInventado.set('acao', 'recusar');
    dadosInventado.set('motivo', 'Pedido fora do combinado comercial.');
    assert.deepEqual(
      decidirMudanca(
        db,
        cenario.ctxFlex,
        entradaDaDecisao(dadosAlheio),
        escritaDe(cenario.ctxFlex, 'PAINEL'),
        T0,
      ),
      decidirMudanca(
        db,
        cenario.ctxFlex,
        entradaDaDecisao(dadosInventado),
        escritaDe(cenario.ctxFlex, 'PAINEL'),
        T0,
      ),
    );
  });
});

// ---------------------------------------------------------------------------
// 4. A sessão não troca de lado
// ---------------------------------------------------------------------------

describe('4. a sessão de um lado não entra nas portas do outro', () => {
  test('sessão da Flex é recusada em toda porta da Central', async () => {
    const { a } = await duasEmpresasCheias();
    const db = cenario.db;
    const flex = cenario.ctxFlex;

    const portas: Array<[string, () => unknown]> = [
      ['minhaInfraestrutura', () => minhaInfraestrutura(db, flex, T0)],
      ['meusAmbientes', () => meusAmbientes(db, flex)],
      ['minhasMudancas', () => minhasMudancas(db, flex)],
      ['minhaMudanca', () => minhaMudanca(db, flex, a.pedidoId)],
      ['meusChamados', () => meusChamados(db, flex)],
      ['chamadoDaCentral', () => chamadoDaCentral(db, flex, a.chamadoId)],
      ['ajudaDaCentral', () => ajudaDaCentral(db, flex, { busca: '', categoria: null }, T0)],
      ['aceitarValor', () => aceitarValor(db, flex, a.pedidoId, ESCRITA, T0)],
      [
        'registrarPedido',
        () => registrarPedido(db, flex, entradaDoPedido(new FormData()), ESCRITA, T0),
      ],
    ];

    for (const [nome, chamar] of portas) {
      assert.throws(
        chamar,
        (erro: unknown) =>
          erro instanceof EscopoIncorretoError ||
          erro instanceof PermissaoNegadaError ||
          erro instanceof AcessoCruzadoError,
        `${nome} aceitou a sessão da Flex`,
      );
    }

    await assert.rejects(
      () =>
        abrirChamado(
          db,
          flex,
          {
            categoria: 'TECNICO',
            assunto: 'Chamado aberto pela Flex',
            descricao: 'A Flex não abre chamado pela Central de um cliente.',
            prioridadeSugerida: 'ALTA',
          },
          ESCRITA,
          T0,
        ),
      (erro: unknown) =>
        erro instanceof EscopoIncorretoError || erro instanceof PermissaoNegadaError,
      'abrirChamado aceitou a sessão da Flex',
    );
  });

  test('sessão de cliente é recusada nas portas do Painel, mesmo declarando a própria empresa', async () => {
    const { a } = await duasEmpresasCheias();
    const db = cenario.db;
    const cliente = cenario.ctxClienteA;

    const leituras: Array<[string, () => unknown]> = [
      ['inventarioDeAmbientes', () => inventarioDeAmbientes(db, cliente, filtroDoInventario({}))],
      ['inventarioDaEmpresa (própria)', () => inventarioDaEmpresa(db, cliente, 'org_a')],
      ['linhaDoTempo', () => linhaDoTempo(db, cliente, filtroDoHistorico({}), T0)],
      ['filaDeMudancas', () => filaDeMudancas(db, cliente, { status: null })],
      ['filaDeChamados', () => filaDeChamados(db, cliente, filtroDaFilaDeChamados({}), T0)],
      ['chamadoDaFila', () => chamadoDaFila(db, cliente, a.chamadoId, T0)],
      ['comunicadosDoPainel', () => comunicadosDoPainel(db, cliente, T0)],
      ['listaDeReleases', () => listaDeReleases(db, cliente)],
      ['fichaDeRelease', () => fichaDeRelease(db, cliente, releaseId)],
      ['listaDeImplantacoes', () => listaDeImplantacoes(db, cliente)],
    ];

    for (const [nome, chamar] of leituras) {
      assert.throws(
        chamar,
        (erro: unknown) =>
          erro instanceof EscopoIncorretoError || erro instanceof PermissaoNegadaError,
        `${nome} aceitou a sessão de cliente`,
      );
    }
  });

  test('as escritas do Painel recusam a sessão de cliente, e nada muda no banco', async () => {
    const { a } = await duasEmpresasCheias();
    const db = cenario.db;
    const cliente = cenario.ctxClienteA;
    const escrita = escritaDe(cliente, 'CENTRAL');
    const deploymentsAntes = contar(db, 'deployments', 'org_a');
    const manutencoesAntes = contar(db, 'manutencoes', 'org_a');
    const mensagensAntes = mensagensDoChamado(db, a.chamadoId);
    const statusAntes = pedidoNoBanco(db, a.pedidoId)?.status;

    /** A recusa vale throw **ou** `ok: false`: as duas barram a escrita. */
    const barrada = (nome: string, chamar: () => unknown): void => {
      let resultado: unknown;
      try {
        resultado = chamar();
      } catch (erro) {
        assert.ok(
          erro instanceof EscopoIncorretoError ||
            erro instanceof PermissaoNegadaError ||
            erro instanceof AcessoCruzadoError,
          `${nome} falhou por outro motivo: ${String(erro)}`,
        );
        return;
      }
      const devolvido = resultado as { ok?: boolean; motivo?: string };
      assert.equal(
        devolvido?.ok,
        false,
        `${nome} aceitou a sessão de cliente: ${JSON.stringify(resultado)}`,
      );
      // E recusou por autorização, não por um campo mal preenchido: recusa de
      // validação barraria a escrita hoje e deixaria de barrá-la amanhã.
      assert.equal(
        devolvido?.motivo,
        'sem_permissao',
        `${nome} recusou pelo motivo errado: ${JSON.stringify(resultado)}`,
      );
    };

    const decisao = new FormData();
    decisao.set('solicitacao', a.pedidoId);
    decisao.set('organizacao', 'org_a');
    decisao.set('acao', 'recusar');
    decisao.set('motivo', 'Recusa tentada pelo próprio cliente.');
    barrada('decidirMudanca', () =>
      decidirMudanca(db, cliente, entradaDaDecisao(decisao), escrita, T0),
    );

    const janela = new FormData();
    janela.set('organizacao', 'org_a');
    janela.set('ambiente', a.ambienteId);
    janela.set('titulo', 'Janela pedida pelo cliente');
    janela.set('descricao', 'O cliente não registra janela de manutenção pelo Painel.');
    janela.set('inicioPrevisto', '2026-12-07T02:00');
    janela.set('fimPrevisto', '2026-12-07T05:00');
    barrada('registrarManutencao', () =>
      registrarManutencao(db, cliente, entradaDaManutencao(janela), escrita, T0),
    );

    barrada('atribuirChamado', () =>
      atribuirChamado(
        db,
        cliente,
        { chamadoId: a.chamadoId, responsavelUserId: 'usr_f' },
        escrita,
        T0,
      ),
    );

    barrada('salvarRelease', () =>
      salvarRelease(
        db,
        cliente,
        {
          id: '',
          versao: '9.9.9',
          tipo: 'CORRECAO',
          resumo: 'Versão cadastrada pelo cliente.',
          publicadoEm: '',
          estrategiaRollback: '',
        },
        escrita,
      ),
    );

    barrada('agendarAtualizacao', () =>
      agendarAtualizacao(
        db,
        cliente,
        {
          releaseId,
          organizacaoId: 'org_a',
          environmentId: a.ambienteId,
          agendadoPara: '2026-12-12T03:00:00.000Z',
          observacao: 'agendado pelo cliente',
        },
        escrita,
        T0,
      ),
    );

    // Mover o deployment e mover a manutenção recebem id do evento **e** a
    // empresa: é a mesma forma de ataque que o bloco 2 provou em
    // `decidirMudanca`, e por isso elas também não podem aceitar o cliente.
    barrada('mudarEstadoDaAtualizacao', () =>
      mudarEstadoDaAtualizacao(
        db,
        cliente,
        { releaseId, id: a.deploymentId, estado: 'EXECUTANDO', causaFalha: '' },
        escrita,
        T0,
      ),
    );

    const estado = new FormData();
    estado.set('evento', 'mnt_inexistente');
    estado.set('estado', 'EM_ANDAMENTO');
    estado.set('organizacao', 'org_a');
    barrada('moverManutencao', () =>
      moverManutencao(db, cliente, entradaDoEstado(estado), escrita, T0),
    );

    assert.equal(
      db.one<{ estado: string }>('SELECT estado FROM deployments WHERE id = ?', [a.deploymentId])
        ?.estado,
      'AGENDADO',
      'o cliente mudou o estado do deployment pelo Painel',
    );

    assert.equal(contar(db, 'deployments', 'org_a'), deploymentsAntes);
    assert.equal(contar(db, 'manutencoes', 'org_a'), manutencoesAntes);
    assert.equal(mensagensDoChamado(db, a.chamadoId), mensagensAntes);
    assert.equal(pedidoNoBanco(db, a.pedidoId)?.status, statusAntes);
    assert.equal(
      db.one<{ n: number }>("SELECT COUNT(*) AS n FROM releases WHERE versao = '9.9.9'")?.n,
      0,
    );
  });
});
