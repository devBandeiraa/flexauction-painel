/**
 * Porta de provedor cloud e ordem de provisionamento (tarefa 6.9; seções 5.6,
 * 6.7, 6.9 e 9).
 *
 * O que este arquivo afirma:
 *
 *  1. **nenhum upgrade de infraestrutura executado sem validação** — a porta
 *     recusa ordem com requisito pendente, o serviço recusa pedido que não está
 *     em execução, e o gatilho de `029_provisionamento.sql` recusa até um
 *     `INSERT` direto;
 *  2. **mudança com risco só vai ao provedor com janela e política de backup**
 *     declaradas (seção 5.6);
 *  3. **nada é dado por aplicado**: sem provedor contratado, a ordem nasce
 *     `SIMULADO` com `realiza_operacao_real = 0`, e é isso que a tela lê;
 *  4. **a ordem não se altera**: simulação não vira "aplicado" por `UPDATE`;
 *  5. **guarda própria em cada função exportada** (D-250) e **isolamento entre
 *     empresas** (D-252): a Flex tem de dizer de qual empresa fala, e o cliente
 *     só lê o que é da empresa dele;
 *  6. **trilha na mesma transação da escrita**: a ordem gera registro de
 *     auditoria com autor, data, origem e valor novo;
 *  7. **o adaptador de desenvolvimento se recusa a iniciar fora do
 *     desenvolvimento local** — um deploy esquecido falha ao subir.
 */
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';

import { cenarioDuasEmpresas, T0, type Cenario } from '../ajuda/cenario.ts';
import { atorDoContexto } from '../../lib/auditoria.ts';
import { EscopoIncorretoError, PermissaoNegadaError } from '../../lib/auth/rbac.ts';
import { AcessoCruzadoError, SemOrganizacaoError } from '../../lib/tenant/contexto.ts';
import {
  aceitarValor,
  decidirMudanca,
  entradaDaDecisao,
  entradaDoPedido,
  registrarPedido,
} from '../../lib/infraestrutura/solicitacoes.ts';
import {
  operacaoDaMudanca,
  ordenarProvisionamento,
  ordensDaMudanca,
  provedorContratado,
  ultimasOrdensDaFila,
} from '../../lib/infraestrutura/provisionamento.ts';
import {
  ProvisionamentoSemAutorizacaoError,
  criarPortaCloudDev,
  definirPortaCloud,
  exigirAutorizacao,
  type Autorizacao,
  type OrdemDeProvisionamento,
  type PortaCloud,
} from '../../lib/integracoes/cloud/index.ts';
import { AdaptadorDeDesenvolvimentoEmProducaoError } from '../../lib/integracoes/porta.ts';
import { definirEscritor } from '../../lib/log.ts';

definirEscritor(() => {});

const AGORA = T0.toISOString();

function criarInfra(c: Cenario, id: string, org: string): void {
  c.db.run(
    `INSERT INTO infrastructures
       (id, organization_id, provedor, responsabilidade_financeira, vigencia_inicio,
        criado_em, atualizado_em)
     VALUES (?, ?, 'AWS', 'FATURADO_FLEX', '2026-01-01', ?, ?)`,
    [id, org, AGORA, AGORA],
  );
}

function criarAmbiente(c: Cenario, id: string, org: string, infra: string): void {
  c.db.run(
    `INSERT INTO environments
       (id, organization_id, infrastructure_id, nome, tipo, status, provedor, regiao,
        instancia_identificador, criado_em, atualizado_em)
     VALUES (?, ?, ?, 'Produção', 'PRODUCAO', 'ATIVO', 'AWS', 'sa-east-1', 'i-123', ?, ?)`,
    [id, org, infra, AGORA, AGORA],
  );
}

function precificar(c: Cenario, codigo: string, mensal: number | null): void {
  c.db.run('UPDATE upgrade_opcoes SET preco_mensal_centavos = ?, atualizado_em = ? WHERE codigo = ?', [
    mensal,
    AGORA,
    codigo,
  ]);
}

function comRisco(c: Cenario, codigo: string, risco: boolean): void {
  c.db.run('UPDATE upgrade_opcoes SET risco_indisponibilidade = ? WHERE codigo = ?', [
    risco ? 1 : 0,
    codigo,
  ]);
}

function escritaCliente(c: Cenario) {
  return {
    ator: atorDoContexto(c.db, c.ctxClienteA),
    origem: { area: 'CENTRAL' as const, ip: '203.0.113.7', userAgent: 'teste' },
  };
}

function escritaFlex(c: Cenario) {
  return {
    ator: atorDoContexto(c.db, c.ctxFlex),
    origem: { area: 'PAINEL' as const, ip: '203.0.113.9', userAgent: 'teste' },
  };
}

function primeiroCodigo(c: Cenario): string {
  const linha = c.db.one<{ codigo: string }>(
    'SELECT codigo FROM upgrade_opcoes WHERE ativo = 1 AND categoria = ? ORDER BY ordem LIMIT 1',
    ['RECURSO'],
  );
  assert.ok(linha, 'a migração 027 deve semear o catálogo');
  return linha.codigo;
}

/**
 * Cenário com a porta `dev` recém-criada: cada teste tem a sua, e o histórico de
 * ordens não atravessa testes.
 */
function cenario(opcoes: { preco?: number | null; risco?: boolean } = {}) {
  const c = cenarioDuasEmpresas();
  criarInfra(c, 'inf_a', 'org_a');
  criarAmbiente(c, 'env_a', 'org_a', 'inf_a');
  criarInfra(c, 'inf_b', 'org_b');
  criarAmbiente(c, 'env_b', 'org_b', 'inf_b');
  const codigo = primeiroCodigo(c);
  precificar(c, codigo, opcoes.preco ?? null);
  comRisco(c, codigo, opcoes.risco ?? false);
  const porta = criarPortaCloudDev();
  definirPortaCloud(porta);
  return { c, codigo, porta };
}

function pedir(c: Cenario, codigo: string): string {
  const dados = new FormData();
  dados.set('opcao', codigo);
  dados.set('unidades', '2');
  dados.set('tipo', 'UPGRADE');
  dados.set('ambiente', 'env_a');
  const resultado = registrarPedido(c.db, c.ctxClienteA, entradaDoPedido(dados), escritaCliente(c));
  assert.ok(resultado.ok, `o pedido deveria passar: ${JSON.stringify(resultado)}`);
  return resultado.id;
}

function decidir(
  c: Cenario,
  id: string,
  acao: string,
  extra: Partial<Record<string, string>> = {},
) {
  const dados = new FormData();
  dados.set('solicitacao', id);
  dados.set('organizacao', 'org_a');
  dados.set('acao', acao);
  if (acao === 'aprovar') dados.set('preco', '0');
  for (const [k, v] of Object.entries(extra)) dados.set(k, v as string);
  return decidirMudanca(c.db, c.ctxFlex, entradaDaDecisao(dados), escritaFlex(c));
}

/** Leva o pedido até `EXECUTANDO`, que é o estado que autoriza a ordem. */
function atéExecutando(c: Cenario, codigo: string, comRiscoDeQueda = false): string {
  const id = pedir(c, codigo);
  assert.ok(decidir(c, id, 'analisar').ok);
  assert.ok(decidir(c, id, 'validar').ok);
  assert.ok(decidir(c, id, 'aprovar').ok);
  const agendamento: Record<string, string> = { agendado_para: '2026-12-05T02:00' };
  if (comRiscoDeQueda) {
    agendamento['janela_inicio'] = '2026-12-05T01:00';
    agendamento['janela_fim'] = '2026-12-05T05:00';
    agendamento['politica_backup'] = 'Snapshot completo antes da mudança, retido por 30 dias.';
  }
  assert.ok(decidir(c, id, 'agendar', agendamento).ok);
  assert.ok(decidir(c, id, 'executar').ok);
  return id;
}

function autorizacaoCompleta(parcial: Partial<Autorizacao> = {}): Autorizacao {
  return {
    solicitacaoId: 'chg_1',
    requisitosPendentes: [],
    riscoIndisponibilidade: false,
    janelaManutencaoId: null,
    politicaBackup: null,
    ...parcial,
  };
}

function ordemFake(autorizacao: Autorizacao): OrdemDeProvisionamento {
  return {
    operacao: 'REDIMENSIONAR',
    ambiente: { id: 'env_a', provedor: 'AWS', regiao: 'sa-east-1', instanciaIdentificador: 'i-1' },
    escopo: 'Acrescentar: 2 vCPU.',
    autorizacao,
  };
}

// ---------------------------------------------------------------------------
// 1. A porta recusa ordem sem autorização
// ---------------------------------------------------------------------------

describe('a porta de provedor cloud (regra que não se negocia)', () => {
  it('recusa ordem com requisito pendente, nomeando o que falta', () => {
    assert.throws(
      () => exigirAutorizacao(autorizacaoCompleta({ requisitosPendentes: ['APROVACAO'] })),
      (erro: unknown) =>
        erro instanceof ProvisionamentoSemAutorizacaoError && /APROVACAO/.test(erro.message),
    );
  });

  it('recusa mudança com risco sem janela de manutenção', () => {
    assert.throws(
      () =>
        exigirAutorizacao(
          autorizacaoCompleta({ riscoIndisponibilidade: true, politicaBackup: 'Snapshot.' }),
        ),
      (erro: unknown) =>
        erro instanceof ProvisionamentoSemAutorizacaoError && /janela/.test(erro.message),
    );
  });

  it('recusa mudança com risco sem política de backup', () => {
    assert.throws(
      () =>
        exigirAutorizacao(
          autorizacaoCompleta({ riscoIndisponibilidade: true, janelaManutencaoId: 'mnt_1' }),
        ),
      (erro: unknown) =>
        erro instanceof ProvisionamentoSemAutorizacaoError && /backup/.test(erro.message),
    );
  });

  it('o adaptador dev também confere a autorização, e não registra a ordem recusada', async () => {
    const porta = criarPortaCloudDev();
    await assert.rejects(
      () => porta.aplicar(ordemFake(autorizacaoCompleta({ requisitosPendentes: ['ACEITE_DO_CLIENTE'] }))),
      ProvisionamentoSemAutorizacaoError,
    );
    assert.equal(porta.ordens().length, 0);
  });

  it('o adaptador dev não provisiona nada, e diz isso na resposta', async () => {
    const porta = criarPortaCloudDev();
    const resposta = await porta.aplicar(ordemFake(autorizacaoCompleta()));
    assert.equal(resposta.status, 'SIMULADO');
    assert.equal(resposta.realizaOperacaoReal, false);
    assert.equal(porta.realizaOperacaoReal, false);
    assert.equal(porta.ativo, false);
    assert.match(resposta.detalhe, /Nenhuma alteração foi aplicada/);
    assert.equal(resposta.mensagemErro, null);
  });

  it('o adaptador dev se recusa a iniciar fora do desenvolvimento local', () => {
    const ambiente = process.env as Record<string, string | undefined>;
    const antes = ambiente['NODE_ENV'];
    ambiente['NODE_ENV'] = 'production';
    try {
      assert.throws(() => criarPortaCloudDev(), AdaptadorDeDesenvolvimentoEmProducaoError);
    } finally {
      if (antes === undefined) delete ambiente['NODE_ENV'];
      else ambiente['NODE_ENV'] = antes;
    }
  });

  it('sem provedor contratado, a tela não pode afirmar que o sistema provisiona', () => {
    definirPortaCloud(criarPortaCloudDev());
    assert.equal(provedorContratado(), false);
    definirPortaCloud(null);
  });

  it('porta que se recusa a subir responde "sem provedor", não derruba a tela', () => {
    definirPortaCloud(null);
    const ambiente = process.env as Record<string, string | undefined>;
    const antes = ambiente['NODE_ENV'];
    ambiente['NODE_ENV'] = 'production';
    try {
      // A fila da 6.8 chama isto na renderização: exceção aqui era 500 em
      // qualquer ambiente que não fosse localhost.
      assert.equal(provedorContratado(), false);
    } finally {
      if (antes === undefined) delete ambiente['NODE_ENV'];
      else ambiente['NODE_ENV'] = antes;
      definirPortaCloud(null);
    }
  });
});

// ---------------------------------------------------------------------------
// 2. O serviço: só ordena mudança autorizada
// ---------------------------------------------------------------------------

describe('ordenarProvisionamento', () => {
  it('registra a ordem simulada quando a mudança está em execução', async () => {
    const { c, codigo, porta } = cenario();
    const id = atéExecutando(c, codigo);

    const resultado = await ordenarProvisionamento(
      c.db,
      c.ctxFlex,
      id,
      'org_a',
      escritaFlex(c),
      T0,
    );
    assert.ok(resultado.ok, JSON.stringify(resultado));
    assert.equal(resultado.ordem.status, 'SIMULADO');
    assert.equal(resultado.ordem.realizaOperacaoReal, false);
    assert.equal(resultado.ordem.adaptador, 'dev');
    assert.equal(resultado.ordem.operacao, 'REDIMENSIONAR');
    assert.equal(resultado.ordem.ambienteId, 'env_a');

    // A porta recebeu a ordem com a autorização vazia de pendências.
    assert.equal(porta.ordens().length, 1);
    assert.deepEqual(porta.ordens()[0]?.autorizacao.requisitosPendentes, []);

    const linha = c.db.one<{ realiza_operacao_real: number; status: string }>(
      'SELECT realiza_operacao_real, status FROM provisionamentos WHERE change_request_id = ?',
      [id],
    );
    assert.equal(linha?.realiza_operacao_real, 0);
    assert.equal(linha?.status, 'SIMULADO');
  });

  it('não ordena pedido que ainda não entrou em execução, e nada chega à porta', async () => {
    const { c, codigo, porta } = cenario();
    const id = pedir(c, codigo);
    assert.ok(decidir(c, id, 'analisar').ok);
    assert.ok(decidir(c, id, 'validar').ok);
    assert.ok(decidir(c, id, 'aprovar').ok);

    const resultado = await ordenarProvisionamento(c.db, c.ctxFlex, id, 'org_a', escritaFlex(c), T0);
    assert.equal(resultado.ok, false);
    assert.equal(resultado.ok === false && resultado.motivo, 'nao_autorizada');
    assert.equal(porta.ordens().length, 0);
    assert.equal(
      c.db.one<{ n: number }>('SELECT COUNT(*) AS n FROM provisionamentos', [])?.n,
      0,
    );
  });

  it('pedido agendado, com todos os requisitos cumpridos, ainda não vai ao provedor', async () => {
    // Este caso isola a exigência de estado: a lista de requisitos está vazia
    // (validado, aprovado, sem valor da Flex, agendado), então o que recusa é
    // só o pedido não ter entrado em execução. Sem ele, apagar a condição de
    // estado passava desapercebido — a porta cobria o resto (mutação medida).
    const { c, codigo, porta } = cenario();
    const id = pedir(c, codigo);
    assert.ok(decidir(c, id, 'analisar').ok);
    assert.ok(decidir(c, id, 'validar').ok);
    assert.ok(decidir(c, id, 'aprovar').ok);
    assert.ok(decidir(c, id, 'agendar', { agendado_para: '2026-12-05T02:00' }).ok);

    const resultado = await ordenarProvisionamento(c.db, c.ctxFlex, id, 'org_a', escritaFlex(c), T0);
    assert.equal(resultado.ok, false);
    assert.equal(resultado.ok === false && resultado.motivo, 'nao_autorizada');
    assert.equal(porta.ordens().length, 0);
    assert.equal(c.db.one<{ n: number }>('SELECT COUNT(*) AS n FROM provisionamentos', [])?.n, 0);
  });

  it('mudança com risco chega à porta com a janela e o backup que a execução exigiu', async () => {
    const { c, codigo, porta } = cenario({ risco: true });
    const id = atéExecutando(c, codigo, true);

    const resultado = await ordenarProvisionamento(c.db, c.ctxFlex, id, 'org_a', escritaFlex(c), T0);
    assert.ok(resultado.ok);
    const autorizacao = porta.ordens()[0]?.autorizacao;
    assert.equal(autorizacao?.riscoIndisponibilidade, true);
    assert.ok(autorizacao?.janelaManutencaoId);
    assert.ok(autorizacao?.politicaBackup);
  });

  it('a execução pela borda da decisão já registra a ordem (nenhuma execução sem registro)', async () => {
    const { c, codigo, porta } = cenario({ preco: 20_000 });
    const id = pedir(c, codigo);
    assert.ok(decidir(c, id, 'analisar').ok);
    assert.ok(decidir(c, id, 'validar').ok);
    assert.ok(decidir(c, id, 'aprovar', { preco: '200,00' }).ok);
    assert.ok(decidir(c, id, 'cobrar').ok);
    assert.ok(aceitarValor(c.db, c.ctxClienteA, id, escritaCliente(c)).ok);
    assert.ok(decidir(c, id, 'agendar', { agendado_para: '2026-12-05T02:00' }).ok);
    assert.ok(decidir(c, id, 'executar').ok);

    // A borda é quem chama o provedor na vida real; aqui a chamada é direta,
    // e o que se afirma é que ela aceita este pedido — com aceite de valor
    // registrado — e recusaria sem ele.
    const resultado = await ordenarProvisionamento(c.db, c.ctxFlex, id, 'org_a', escritaFlex(c), T0);
    assert.ok(resultado.ok);
    assert.equal(porta.ordens().length, 1);
  });

  it('registra FALHOU quando o provedor falha, sem perder a trilha', async () => {
    const { c, codigo } = cenario();
    const id = atéExecutando(c, codigo);

    const quebrada: PortaCloud = {
      adaptador: 'teste',
      realizaOperacaoReal: true,
      ativo: true,
      aplicar: async () => {
        throw new Error('provedor fora do ar');
      },
    };
    definirPortaCloud(quebrada);

    const resultado = await ordenarProvisionamento(c.db, c.ctxFlex, id, 'org_a', escritaFlex(c), T0);
    assert.ok(resultado.ok);
    assert.equal(resultado.ordem.status, 'FALHOU');
    assert.match(resultado.ordem.mensagemErro ?? '', /não concluiu a operação/);
    definirPortaCloud(null);
  });

  it('adaptador que não provisiona também consegue registrar FALHOU', async () => {
    // O caso real: o único adaptador do repositório tem
    // `realizaOperacaoReal: false`. Um CHECK que amarrasse SIMULADO e
    // "não opera" nos dois sentidos abortaria este INSERT, e o erro cru subiria
    // pela tela com a mudança já em EXECUTANDO (achado da revisão).
    const { c, codigo } = cenario();
    const id = atéExecutando(c, codigo);

    definirPortaCloud({
      adaptador: 'dev',
      realizaOperacaoReal: false,
      ativo: false,
      aplicar: async () => {
        throw new Error('timeout falando com o provedor');
      },
    });

    const resultado = await ordenarProvisionamento(c.db, c.ctxFlex, id, 'org_a', escritaFlex(c), T0);
    assert.ok(resultado.ok, JSON.stringify(resultado));
    assert.equal(resultado.ordem.status, 'FALHOU');
    assert.equal(resultado.ordem.realizaOperacaoReal, false);
    const linha = c.db.one<{ status: string }>(
      'SELECT status FROM provisionamentos WHERE change_request_id = ?',
      [id],
    );
    assert.equal(linha?.status, 'FALHOU');
    definirPortaCloud(null);
  });

  it('a mensagem do provedor não vaza para o cliente', async () => {
    const { c, codigo } = cenario();
    const id = atéExecutando(c, codigo);
    definirPortaCloud({
      adaptador: 'dev',
      realizaOperacaoReal: false,
      ativo: false,
      aplicar: async () => {
        throw new Error('401 em https://api.provedor.test?token=segredo-da-flex');
      },
    });

    const resultado = await ordenarProvisionamento(c.db, c.ctxFlex, id, 'org_a', escritaFlex(c), T0);
    assert.ok(resultado.ok);
    const lido = ordensDaMudanca(c.db, c.ctxClienteA, id)[0];
    assert.ok(lido);
    for (const texto of [lido.mensagemErro ?? '', lido.detalhe ?? '']) {
      assert.ok(!texto.includes('segredo-da-flex'), `vazou credencial: ${texto}`);
      assert.ok(!texto.includes('api.provedor.test'), `vazou endereço interno: ${texto}`);
    }
    definirPortaCloud(null);
  });

  it('porta mal configurada não derruba a ação nem deixa a mudança sem resposta', async () => {
    const { c, codigo } = cenario();
    const id = atéExecutando(c, codigo);
    // Sem porta no processo e com um adaptador que não existe: montar a porta
    // é o que falha, e isso tem de virar recusa com frase, não exceção.
    definirPortaCloud(null);
    const ambiente = process.env as Record<string, string | undefined>;
    const antes = ambiente['CLOUD_ADAPTADOR'];
    ambiente['CLOUD_ADAPTADOR'] = 'provedor-que-nao-existe';
    try {
      const resultado = await ordenarProvisionamento(
        c.db,
        c.ctxFlex,
        id,
        'org_a',
        escritaFlex(c),
        T0,
      );
      assert.equal(resultado.ok, false);
      assert.equal(resultado.ok === false && resultado.motivo, 'porta_indisponivel');
      assert.equal(c.db.one<{ n: number }>('SELECT COUNT(*) AS n FROM provisionamentos', [])?.n, 0);
    } finally {
      if (antes === undefined) delete ambiente['CLOUD_ADAPTADOR'];
      else ambiente['CLOUD_ADAPTADOR'] = antes;
      definirPortaCloud(null);
    }
  });

  it('pedido sem ambiente registrado não vira ordem', async () => {
    const { c, codigo, porta } = cenario();
    const id = atéExecutando(c, codigo);
    c.db.run('UPDATE change_requests SET environment_id = NULL WHERE id = ?', [id]);

    const resultado = await ordenarProvisionamento(c.db, c.ctxFlex, id, 'org_a', escritaFlex(c), T0);
    assert.equal(resultado.ok, false);
    assert.equal(resultado.ok === false && resultado.motivo, 'sem_ambiente');
    assert.equal(porta.ordens().length, 0);
  });

  it('a operação é derivada do tipo da mudança, não do formulário', () => {
    assert.equal(operacaoDaMudanca({ tipo: 'UPGRADE' }), 'REDIMENSIONAR');
    assert.equal(operacaoDaMudanca({ tipo: 'DOWNGRADE' }), 'REDIMENSIONAR');
    assert.equal(operacaoDaMudanca({ tipo: 'MIGRACAO' }), 'MIGRAR');
    assert.equal(operacaoDaMudanca({ tipo: 'MANUTENCAO' }), 'MANUTENCAO');
  });
});

// ---------------------------------------------------------------------------
// 3. O gatilho do banco
// ---------------------------------------------------------------------------

describe('o gatilho de 029_provisionamento.sql', () => {
  function inserir(c: Cenario, mudanca: string, org = 'org_a'): void {
    c.db.run(
      `INSERT INTO provisionamentos
         (id, organization_id, change_request_id, environment_id, operacao, adaptador,
          realiza_operacao_real, status, detalhe, solicitado_por_nome, criado_em)
       VALUES (?, ?, ?, 'env_a', 'REDIMENSIONAR', 'dev', 0, 'SIMULADO', 'direto', 'Teste', ?)`,
      [`prv_${Math.abs(mudanca.length)}_${org}`, org, mudanca, AGORA],
    );
  }

  it('recusa INSERT direto de ordem para mudança que não está em execução', () => {
    const { c, codigo } = cenario();
    const id = pedir(c, codigo);
    assert.throws(() => inserir(c, id), /exige mudanca validada/);
  });

  it('recusa INSERT direto quando a mudança com risco está sem janela ou backup', () => {
    const { c, codigo } = cenario({ risco: true });
    const id = atéExecutando(c, codigo, true);
    c.db.run('UPDATE change_requests SET politica_backup = NULL WHERE id = ?', [id]);
    assert.throws(() => inserir(c, id), /exige mudanca validada/);
  });

  it('a ordem não se altera: simulação não vira aplicada por UPDATE', async () => {
    const { c, codigo } = cenario();
    const id = atéExecutando(c, codigo);
    assert.ok((await ordenarProvisionamento(c.db, c.ctxFlex, id, 'org_a', escritaFlex(c), T0)).ok);

    assert.throws(
      () =>
        c.db.run(
          "UPDATE provisionamentos SET status = 'APLICADO', realiza_operacao_real = 1 WHERE change_request_id = ?",
          [id],
        ),
      /nao se altera/,
    );
    const linha = c.db.one<{ status: string }>(
      'SELECT status FROM provisionamentos WHERE change_request_id = ?',
      [id],
    );
    assert.equal(linha?.status, 'SIMULADO');
  });
});

// ---------------------------------------------------------------------------
// 4. Guardas e isolamento
// ---------------------------------------------------------------------------

describe('guardas (D-250) e isolamento entre empresas (D-252)', () => {
  it('ordenar exige sessão da Flex', async () => {
    const { c, codigo } = cenario();
    const id = atéExecutando(c, codigo);
    await assert.rejects(
      () => ordenarProvisionamento(c.db, c.ctxClienteA, id, 'org_a', escritaCliente(c), T0),
      EscopoIncorretoError,
    );
  });

  it('ordenar exige infra.aprovar', async () => {
    const { c, codigo } = cenario();
    const id = atéExecutando(c, codigo);
    const semPermissao = { ...c.ctxFlex, permissoes: new Set<string>(['infra.ler']) };
    await assert.rejects(
      () => ordenarProvisionamento(c.db, semPermissao, id, 'org_a', escritaFlex(c), T0),
      PermissaoNegadaError,
    );
  });

  it('a Flex tem de dizer de qual empresa fala', async () => {
    const { c, codigo } = cenario();
    const id = atéExecutando(c, codigo);
    await assert.rejects(
      () => ordenarProvisionamento(c.db, c.ctxFlex, id, undefined, escritaFlex(c), T0),
      SemOrganizacaoError,
    );
  });

  it('pedido de outra empresa não é ordenado nem com a empresa certa no parâmetro', async () => {
    const { c, codigo, porta } = cenario();
    const id = atéExecutando(c, codigo);
    const resultado = await ordenarProvisionamento(c.db, c.ctxFlex, id, 'org_b', escritaFlex(c), T0);
    assert.equal(resultado.ok, false);
    assert.equal(resultado.ok === false && resultado.motivo, 'inexistente');
    assert.equal(porta.ordens().length, 0);
  });

  it('o cliente lê as ordens da própria empresa e não as de outra', async () => {
    const { c, codigo } = cenario();
    const id = atéExecutando(c, codigo);
    assert.ok((await ordenarProvisionamento(c.db, c.ctxFlex, id, 'org_a', escritaFlex(c), T0)).ok);

    const minhas = ordensDaMudanca(c.db, c.ctxClienteA, id);
    assert.equal(minhas.length, 1);
    assert.equal(minhas[0]?.status, 'SIMULADO');

    // Cliente da empresa B pedindo o mesmo pedido: nada.
    assert.equal(ordensDaMudanca(c.db, c.ctxClienteB, id).length, 0);
    // E pedindo explicitamente a empresa A: recusa, não lista vazia.
    assert.throws(() => ordensDaMudanca(c.db, c.ctxClienteB, id, 'org_a'), AcessoCruzadoError);
  });

  it('a leitura em lote da fila casa pedido e empresa, e ignora par trocado', async () => {
    const { c, codigo } = cenario();
    const id = atéExecutando(c, codigo);
    assert.ok((await ordenarProvisionamento(c.db, c.ctxFlex, id, 'org_a', escritaFlex(c), T0)).ok);

    const certo = ultimasOrdensDaFila(c.db, c.ctxFlex, [{ id, organizationId: 'org_a' }]);
    assert.equal(certo.get(id)?.status, 'SIMULADO');

    const trocado = ultimasOrdensDaFila(c.db, c.ctxFlex, [{ id, organizationId: 'org_b' }]);
    assert.equal(trocado.size, 0);

    assert.throws(
      () => ultimasOrdensDaFila(c.db, c.ctxClienteA, [{ id, organizationId: 'org_a' }]),
      EscopoIncorretoError,
    );
  });
});

// ---------------------------------------------------------------------------
// 5. Trilha
// ---------------------------------------------------------------------------

describe('trilha de auditoria', () => {
  it('a ordem gera registro com autor, data, origem e valor novo', async () => {
    const { c, codigo } = cenario();
    const id = atéExecutando(c, codigo);
    const resultado = await ordenarProvisionamento(
      c.db,
      c.ctxFlex,
      id,
      'org_a',
      escritaFlex(c),
      T0,
    );
    assert.ok(resultado.ok);

    const evento = c.db.one<{
      ator_nome: string | null;
      ocorrido_em: string;
      origem_area: string;
      origem_ip: string | null;
      valor_novo: string | null;
      organization_id: string | null;
      entidade_id: string | null;
    }>(
      `SELECT ator_nome, ocorrido_em, origem_area, origem_ip, valor_novo, organization_id, entidade_id
         FROM audit_log
        WHERE acao = 'infraestrutura.provisionamento.ordenado'`,
      [],
    );
    assert.ok(evento, 'a ordem tem de deixar trilha');
    assert.ok(evento.ator_nome);
    assert.equal(evento.ocorrido_em, AGORA);
    assert.equal(evento.origem_area, 'PAINEL');
    assert.equal(evento.origem_ip, '203.0.113.9');
    assert.equal(evento.valor_novo, 'SIMULADO');
    assert.equal(evento.organization_id, 'org_a');
    assert.equal(evento.entidade_id, resultado.ordem.id);
  });

  it('ordem recusada pela regra não deixa trilha nem linha', async () => {
    const { c, codigo } = cenario();
    const id = pedir(c, codigo);
    await ordenarProvisionamento(c.db, c.ctxFlex, id, 'org_a', escritaFlex(c), T0);

    assert.equal(
      c.db.one<{ n: number }>(
        "SELECT COUNT(*) AS n FROM audit_log WHERE acao = 'infraestrutura.provisionamento.ordenado'",
        [],
      )?.n,
      0,
    );
    assert.equal(c.db.one<{ n: number }>('SELECT COUNT(*) AS n FROM provisionamentos', [])?.n, 0);
  });
});
