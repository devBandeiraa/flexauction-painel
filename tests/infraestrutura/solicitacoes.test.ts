/**
 * Solicitação de upgrade e downgrade de infraestrutura (tarefa 6.8; seções 5.6,
 * 6.7 e 7).
 *
 * O que este arquivo afirma:
 *
 *  1. **nenhuma execução sem validação técnica e aprovação** — é a regra da
 *     seção 7, e ela é provada por todos os caminhos: pela função pura, pelo
 *     serviço, pela ordem das ações e pelo gatilho do banco, que recusa até um
 *     `UPDATE` direto;
 *  2. **nada é executado sem o aceite do cliente quando há valor** (seção 5.6),
 *     e mudança com risco de indisponibilidade também exige janela de
 *     manutenção e política de backup;
 *  3. **o preço não vem do formulário**: o pedido congela o valor que o
 *     servidor calculou, e um campo de preço na requisição é ignorado;
 *  4. **a Flex não cobra o que não fatura**: no modelo `CLIENTE_DIRETO` o
 *     pedido nasce sem valor e sem aceite a pedir;
 *  5. **os estados seguem a seção 7**: transição fora da tabela é recusada, e
 *     estado final não aceita mais nada;
 *  6. **guarda própria em cada função** (D-250): a leitura e o pedido exigem
 *     escopo `CLIENTE` antes da permissão, e decidir exige `FLEX` +
 *     `infra.aprovar`;
 *  7. **isolamento entre empresas** (D-252): o cliente só vê e só mexe no que é
 *     da empresa dele, e a Flex tem de dizer de qual empresa fala;
 *  8. **trilha na mesma transação**: cada escrita gera registro com autor,
 *     data, origem, valor anterior e valor novo, e escrita que falha não deixa
 *     trilha órfã.
 */
import { test, describe, it } from 'node:test';
import assert from 'node:assert/strict';

import { cenarioDuasEmpresas, T0, type Cenario } from '../ajuda/cenario.ts';
import { atorDoContexto } from '../../lib/auditoria.ts';
import { EscopoIncorretoError, PermissaoNegadaError } from '../../lib/auth/rbac.ts';
import {
  AcessoCruzadoError,
  SemOrganizacaoError,
  escopoDeDados,
} from '../../lib/tenant/contexto.ts';
import {
  aceitarValor,
  decidirMudanca,
  entradaDaDecisao,
  entradaDoPedido,
  filaDeMudancas,
  filtroDaFila,
  meusAmbientes,
  minhaMudanca,
  minhasMudancas,
  podeDecidirMudanca,
  podePedirMudanca,
  registrarPedido,
  ROTA_FILA_MUDANCAS,
} from '../../lib/infraestrutura/solicitacoes.ts';
import {
  acoesDisponiveis,
  eTransicaoValida,
  podeExecutar,
  precoPorDefinir,
  recusaPorRequisitos,
  requisitosDaExecucao,
  requisitosDaTransicao,
  temValorDaFlex,
  TRANSICOES,
  type SolicitacaoDeMudanca,
} from '../../lib/infraestrutura/solicitacoes-tipos.ts';
import { instanteDeBrasilia, localDeBrasilia } from '../../lib/dominio/formato.ts';
import { definirEscritor } from '../../lib/log.ts';

definirEscritor(() => {});

const AGORA = T0.toISOString();

/** Uma configuração vigente, que é o que faz a empresa ter o que expandir. */
function criarInfra(c: Cenario, id: string, org: string, modelo = 'FATURADO_FLEX'): void {
  c.db.run(
    `INSERT INTO infrastructures
       (id, organization_id, provedor, responsabilidade_financeira, vigencia_inicio,
        criado_em, atualizado_em)
     VALUES (?, ?, 'AWS', ?, '2026-01-01', ?, ?)`,
    [id, org, modelo, AGORA, AGORA],
  );
}

function criarAmbiente(c: Cenario, id: string, org: string, infra: string, nome: string): void {
  c.db.run(
    `INSERT INTO environments
       (id, organization_id, infrastructure_id, nome, tipo, status, criado_em, atualizado_em)
     VALUES (?, ?, ?, ?, 'PRODUCAO', 'ATIVO', ?, ?)`,
    [id, org, infra, nome, AGORA, AGORA],
  );
}

/** Põe preço de tabela numa opção, que a migração `027` deixa sem preço. */
function precificar(c: Cenario, codigo: string, mensal: number | null): void {
  c.db.run(
    `UPDATE upgrade_opcoes SET preco_mensal_centavos = ?, atualizado_em = ? WHERE codigo = ?`,
    [mensal, AGORA, codigo],
  );
}

/** Marca (ou desmarca) a opção como mudança que derruba o ambiente. */
function comRisco(c: Cenario, codigo: string, risco: boolean): void {
  c.db.run(`UPDATE upgrade_opcoes SET risco_indisponibilidade = ? WHERE codigo = ?`, [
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

/** Primeiro código do catálogo semeado pela migração `027`. */
function primeiroCodigo(c: Cenario): string {
  const linha = c.db.one<{ codigo: string }>(
    'SELECT codigo FROM upgrade_opcoes WHERE ativo = 1 AND categoria = ? ORDER BY ordem LIMIT 1',
    ['RECURSO'],
  );
  assert.ok(linha, 'a migração 027 deve semear o catálogo');
  return linha.codigo;
}

function cenario(opcoes: { modelo?: string; preco?: number | null; risco?: boolean } = {}) {
  const c = cenarioDuasEmpresas();
  criarInfra(c, 'inf_a', 'org_a', opcoes.modelo ?? 'FATURADO_FLEX');
  criarAmbiente(c, 'env_a', 'org_a', 'inf_a', 'Produção');
  criarInfra(c, 'inf_b', 'org_b', 'FATURADO_FLEX');
  criarAmbiente(c, 'env_b', 'org_b', 'inf_b', 'Produção Beta');
  const codigo = primeiroCodigo(c);
  if (opcoes.preco !== undefined) precificar(c, codigo, opcoes.preco);
  // O risco é fixado de propósito em **todo** cenário, e não só quando o teste
  // pede: deixá-lo como o catálogo semeou faria cada teste depender do valor
  // que a migração escolheu para a primeira opção, e um ajuste no catálogo
  // quebraria metade deste arquivo por um motivo que não é o do teste.
  comRisco(c, codigo, opcoes.risco ?? false);
  return { c, codigo };
}

function pedir(
  c: Cenario,
  codigo: string,
  extra: Partial<Record<string, string>> = {},
): string {
  const dados = new FormData();
  dados.set('opcao', codigo);
  dados.set('unidades', '2');
  dados.set('tipo', 'UPGRADE');
  for (const [k, v] of Object.entries(extra)) dados.set(k, v as string);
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
  // Aprovar uma mudança faturada com preço por definir exige o valor; o apoio
  // informa zero quando o teste não está medindo o preço, para cada fluxo não
  // repetir o campo.
  if (acao === 'aprovar') dados.set('preco', '0');
  for (const [k, v] of Object.entries(extra)) dados.set(k, v as string);
  return decidirMudanca(c.db, c.ctxFlex, entradaDaDecisao(dados), escritaFlex(c));
}

/** Pedido em memória, para exercitar as funções puras sem banco. */
function solicitacaoFake(parcial: Partial<SolicitacaoDeMudanca> = {}): SolicitacaoDeMudanca {
  return {
    id: 'chg_1',
    organizationId: 'org_a',
    ambienteId: null,
    ambienteNome: null,
    tipo: 'UPGRADE',
    status: 'SOLICITADA',
    escopo: 'Acrescentar: mais vCPU.',
    // O padrão é o pedido sem valor da Flex (infraestrutura paga ao provedor):
    // é a linha de base mais simples, e o caso com cobrança é construído por
    // quem o testa, explicitamente.
    cobrancaDaFlex: false,
    precoCentavos: null,
    proporcionalCentavos: null,
    solicitadoPorNome: 'Ana',
    solicitadoEm: AGORA,
    validadoTecnicamenteEm: null,
    aprovadoEm: null,
    aceitoEm: null,
    riscoIndisponibilidade: false,
    janelaManutencaoId: null,
    janelaInicio: null,
    janelaFim: null,
    politicaBackup: null,
    agendadoPara: null,
    executadoEm: null,
    concluidoEm: null,
    motivoRecusa: null,
    atualizadoEm: AGORA,
    ...parcial,
  };
}

// ---------------------------------------------------------------------------
// 1. A regra que não se negocia, na função pura
// ---------------------------------------------------------------------------

describe('requisitos de execução (seção 7)', () => {
  it('pedido recém-criado não pode ser executado, e diz as três coisas que faltam', () => {
    const faltam = requisitosDaExecucao(solicitacaoFake());
    assert.deepEqual(faltam, ['VALIDACAO_TECNICA', 'APROVACAO', 'AGENDAMENTO']);
    assert.equal(podeExecutar(solicitacaoFake()), false);
  });

  it('validação sem aprovação continua sem poder executar', () => {
    const s = solicitacaoFake({ validadoTecnicamenteEm: AGORA, agendadoPara: AGORA });
    assert.deepEqual(requisitosDaExecucao(s), ['APROVACAO']);
    assert.equal(podeExecutar(s), false);
  });

  it('aprovação sem validação técnica continua sem poder executar', () => {
    const s = solicitacaoFake({ aprovadoEm: AGORA, agendadoPara: AGORA });
    assert.deepEqual(requisitosDaExecucao(s), ['VALIDACAO_TECNICA']);
    assert.equal(podeExecutar(s), false);
  });

  it('com valor da Flex e sem aceite, não executa', () => {
    const s = solicitacaoFake({
      validadoTecnicamenteEm: AGORA,
      aprovadoEm: AGORA,
      agendadoPara: AGORA,
      cobrancaDaFlex: true,
      precoCentavos: 25_000,
    });
    assert.deepEqual(requisitosDaExecucao(s), ['ACEITE_DO_CLIENTE']);
  });

  it('mudança faturada com preço por definir não executa, e diz que falta o preço', () => {
    const s = solicitacaoFake({
      validadoTecnicamenteEm: AGORA,
      aprovadoEm: AGORA,
      agendadoPara: AGORA,
      cobrancaDaFlex: true,
      precoCentavos: null,
    });
    assert.deepEqual(requisitosDaExecucao(s), ['PRECO_DEFINIDO']);
    assert.equal(podeExecutar(s), false);
    assert.deepEqual(requisitosDaTransicao(s, 'APROVADA'), ['PRECO_DEFINIDO']);
    assert.deepEqual(requisitosDaTransicao(s, 'AGENDADA'), ['PRECO_DEFINIDO']);
  });

  it('valor zero não pede aceite: cortesia não é cobrança', () => {
    const s = solicitacaoFake({ precoCentavos: 0, proporcionalCentavos: 0 });
    assert.equal(temValorDaFlex(s), false);
    assert.ok(!requisitosDaExecucao(s).includes('ACEITE_DO_CLIENTE'));
  });

  it('proporcional sozinho já é valor a aceitar', () => {
    assert.equal(
      temValorDaFlex(solicitacaoFake({ cobrancaDaFlex: true, proporcionalCentavos: 500 })),
      true,
    );
    // E sem cobrança da Flex o mesmo número não é valor a aceitar.
    assert.equal(temValorDaFlex(solicitacaoFake({ proporcionalCentavos: 500 })), false);
  });

  it('risco de indisponibilidade exige janela e política de backup', () => {
    const s = solicitacaoFake({
      validadoTecnicamenteEm: AGORA,
      aprovadoEm: AGORA,
      agendadoPara: AGORA,
      riscoIndisponibilidade: true,
    });
    assert.deepEqual(requisitosDaExecucao(s), ['JANELA_DE_MANUTENCAO', 'POLITICA_DE_BACKUP']);
  });

  it('com tudo cumprido, executa', () => {
    const s = solicitacaoFake({
      validadoTecnicamenteEm: AGORA,
      aprovadoEm: AGORA,
      agendadoPara: AGORA,
      riscoIndisponibilidade: true,
      janelaManutencaoId: 'mnt_1',
      politicaBackup: 'Snapshot do disco e dump do banco antes.',
    });
    assert.equal(podeExecutar(s), true);
    assert.deepEqual(requisitosDaTransicao(s, 'EXECUTANDO'), []);
  });

  it('aprovar cobra só a validação técnica, e não o que ainda não é a vez', () => {
    const s = solicitacaoFake({ precoCentavos: 10_000, riscoIndisponibilidade: true });
    assert.deepEqual(requisitosDaTransicao(s, 'APROVADA'), ['VALIDACAO_TECNICA']);
    const validado = solicitacaoFake({
      validadoTecnicamenteEm: AGORA,
      precoCentavos: 10_000,
      riscoIndisponibilidade: true,
    });
    assert.deepEqual(requisitosDaTransicao(validado, 'APROVADA'), []);
  });

  it('agendar cobra o aceite do valor, a janela e o backup — mas não o agendamento', () => {
    const s = solicitacaoFake({
      validadoTecnicamenteEm: AGORA,
      aprovadoEm: AGORA,
      cobrancaDaFlex: true,
      precoCentavos: 10_000,
      riscoIndisponibilidade: true,
    });
    assert.deepEqual(requisitosDaTransicao(s, 'AGENDADA'), [
      'ACEITE_DO_CLIENTE',
      'JANELA_DE_MANUTENCAO',
      'POLITICA_DE_BACKUP',
    ]);
  });

  it('a frase de recusa nomeia o que falta', () => {
    const frase = recusaPorRequisitos(['VALIDACAO_TECNICA', 'APROVACAO']);
    assert.match(frase, /validação técnica/);
    assert.match(frase, /aprovação comercial/);
    assert.equal(recusaPorRequisitos(['APROVACAO']).includes(' e '), false);
  });
});

describe('transições (seção 7)', () => {
  it('a tabela de transições é a da seção 7', () => {
    assert.deepEqual([...TRANSICOES.SOLICITADA], ['EM_ANALISE', 'RECUSADA']);
    assert.deepEqual([...TRANSICOES.EXECUTANDO], ['CONCLUIDA']);
    assert.deepEqual([...TRANSICOES.CONCLUIDA], []);
    assert.deepEqual([...TRANSICOES.RECUSADA], []);
  });

  it('nenhum estado pula para EXECUTANDO sem passar por AGENDADA', () => {
    for (const [de, destinos] of Object.entries(TRANSICOES)) {
      if (de === 'AGENDADA') continue;
      assert.ok(!destinos.includes('EXECUTANDO'), `${de} não deve alcançar EXECUTANDO`);
    }
    assert.equal(eTransicaoValida('APROVADA', 'EXECUTANDO'), false);
    assert.equal(eTransicaoValida('SOLICITADA', 'CONCLUIDA'), false);
  });

  it('a validação técnica sai da lista de ações depois de registrada', () => {
    assert.ok(acoesDisponiveis(solicitacaoFake()).includes('validar'));
    assert.ok(
      !acoesDisponiveis(solicitacaoFake({ validadoTecnicamenteEm: AGORA })).includes('validar'),
    );
  });

  it('estado final não oferece ação nenhuma', () => {
    assert.deepEqual(acoesDisponiveis(solicitacaoFake({ status: 'CONCLUIDA' })), []);
    assert.deepEqual(acoesDisponiveis(solicitacaoFake({ status: 'RECUSADA' })), []);
  });
});

// ---------------------------------------------------------------------------
// 2. O serviço: pedir
// ---------------------------------------------------------------------------

describe('registrarPedido', () => {
  it('grava o pedido em SOLICITADA, com o escopo escrito e trilha', () => {
    const { c, codigo } = cenario({ preco: 20_000 });
    const id = pedir(c, codigo, { ambiente: 'env_a', observacao: 'Leilão grande em janeiro.' });

    const pedido = minhaMudanca(c.db, c.ctxClienteA, id);
    assert.ok(pedido);
    assert.equal(pedido.status, 'SOLICITADA');
    assert.equal(pedido.tipo, 'UPGRADE');
    assert.equal(pedido.ambienteNome, 'Produção');
    assert.match(pedido.escopo, /Acrescentar/);
    assert.match(pedido.escopo, /Leilão grande em janeiro\./);
    assert.equal(pedido.aceitoEm, null);
    assert.equal(pedido.validadoTecnicamenteEm, null);

    const trilha = c.db.one<{ acao: string; organization_id: string; valor_novo: string }>(
      `SELECT acao, organization_id, valor_novo FROM audit_log
        WHERE entidade_id = ? ORDER BY ocorrido_em DESC LIMIT 1`,
      [id],
    );
    assert.ok(trilha);
    assert.equal(trilha.acao, 'infraestrutura.mudanca.solicitada');
    assert.equal(trilha.organization_id, 'org_a');
    assert.match(trilha.valor_novo, /SOLICITADA/);
  });

  it('o preço é o que o servidor calculou, e não o que o formulário mandou', () => {
    const { c, codigo } = cenario({ preco: 20_000 });
    // 2 unidades de 20.000 centavos = 40.000. O campo mentiroso é ignorado.
    const id = pedir(c, codigo, { preco_centavos: '1', proporcional_centavos: '1' });
    const pedido = minhaMudanca(c.db, c.ctxClienteA, id);
    assert.ok(pedido);
    assert.equal(pedido.precoCentavos, 40_000);
    assert.notEqual(pedido.precoCentavos, 1);
  });

  it('no modelo CLIENTE_DIRETO o pedido nasce sem valor nenhum (seção 5.6)', () => {
    const { c, codigo } = cenario({ modelo: 'CLIENTE_DIRETO', preco: 20_000 });
    const id = pedir(c, codigo);
    const pedido = minhaMudanca(c.db, c.ctxClienteA, id);
    assert.ok(pedido);
    assert.equal(pedido.precoCentavos, null);
    assert.equal(pedido.proporcionalCentavos, null);
    assert.equal(temValorDaFlex(pedido), false);
  });

  it('opção sem preço de tabela vira pedido sob consulta, não R$ 0,00', () => {
    const { c, codigo } = cenario({ preco: null });
    const id = pedir(c, codigo);
    const pedido = minhaMudanca(c.db, c.ctxClienteA, id);
    assert.ok(pedido);
    assert.equal(pedido.precoCentavos, null);
  });

  it('pedido de redução não afirma o valor do acréscimo', () => {
    const { c, codigo } = cenario({ preco: 20_000 });
    const id = pedir(c, codigo, { tipo: 'DOWNGRADE' });
    const pedido = minhaMudanca(c.db, c.ctxClienteA, id);
    assert.ok(pedido);
    assert.equal(pedido.tipo, 'DOWNGRADE');
    assert.equal(pedido.precoCentavos, null);
    assert.match(pedido.escopo, /Reduzir/);
  });

  it('a opção marcada com risco carrega o risco para o pedido', () => {
    const { c, codigo } = cenario({ preco: 20_000, risco: true });
    const id = pedir(c, codigo);
    const pedido = minhaMudanca(c.db, c.ctxClienteA, id);
    assert.equal(pedido?.riscoIndisponibilidade, true);
  });

  it('recusa opção desconhecida, quantidade fora do teto e tipo inválido', () => {
    const { c, codigo } = cenario({ preco: 20_000 });
    const escrita = escritaCliente(c);
    const tentar = (campos: Record<string, string>) => {
      const dados = new FormData();
      for (const [k, v] of Object.entries(campos)) dados.set(k, v);
      return registrarPedido(c.db, c.ctxClienteA, entradaDoPedido(dados), escrita);
    };

    assert.equal(tentar({ opcao: 'nao_existe', unidades: '1' }).ok, false);
    assert.equal(tentar({ opcao: codigo, unidades: '0' }).ok, false);
    assert.equal(tentar({ opcao: codigo, unidades: '1.5' }).ok, false);
    assert.equal(tentar({ opcao: codigo, unidades: '9999' }).ok, false);
    assert.equal(tentar({ opcao: codigo, unidades: '1', tipo: 'MIGRACAO' }).ok, false);
    assert.equal(
      tentar({ opcao: codigo, unidades: '1', observacao: 'x'.repeat(1001) }).ok,
      false,
    );
    // Nenhuma das recusas gravou linha.
    const total = c.db.one<{ n: number }>('SELECT COUNT(*) AS n FROM change_requests');
    assert.equal(total?.n, 0);
  });

  it('ambiente de outra empresa na requisição é recusado', () => {
    const { c, codigo } = cenario({ preco: 20_000 });
    const dados = new FormData();
    dados.set('opcao', codigo);
    dados.set('unidades', '1');
    dados.set('ambiente', 'env_b');
    const resultado = registrarPedido(
      c.db,
      c.ctxClienteA,
      entradaDoPedido(dados),
      escritaCliente(c),
    );
    assert.equal(resultado.ok, false);
    const total = c.db.one<{ n: number }>('SELECT COUNT(*) AS n FROM change_requests');
    assert.equal(total?.n, 0);
  });

  it('empresa sem configuração de infraestrutura não pede expansão', () => {
    const c = cenarioDuasEmpresas();
    const codigo = primeiroCodigo(c);
    const dados = new FormData();
    dados.set('opcao', codigo);
    dados.set('unidades', '1');
    const resultado = registrarPedido(
      c.db,
      c.ctxClienteA,
      entradaDoPedido(dados),
      escritaCliente(c),
    );
    assert.equal(resultado.ok, false);
    assert.equal(resultado.ok === false && resultado.motivo, 'sem_configuracao');
  });
});

// ---------------------------------------------------------------------------
// 3. O serviço: decidir, e o portão da execução
// ---------------------------------------------------------------------------

describe('decidirMudanca', () => {
  it('não executa sem validação técnica e sem aprovação, por nenhuma ordem', () => {
    const { c, codigo } = cenario({ preco: null });
    const id = pedir(c, codigo);

    // Executar direto de SOLICITADA: a ação nem se aplica.
    assert.equal(decidir(c, id, 'executar').ok, false);
    // Aprovar sem validar: recusado por requisito.
    assert.ok(decidir(c, id, 'analisar').ok);
    const semValidacao = decidir(c, id, 'aprovar');
    assert.equal(semValidacao.ok, false);
    assert.equal(semValidacao.ok === false && semValidacao.motivo, 'requisitos');
    assert.match(
      (semValidacao.ok === false && semValidacao.frase) || '',
      /validação técnica/,
    );
    assert.equal(minhaMudanca(c.db, c.ctxClienteA, id)?.status, 'EM_ANALISE');
  });

  it('o caminho completo: análise, validação, aprovação, agendamento, execução, conclusão', () => {
    const { c, codigo } = cenario({ preco: null });
    const id = pedir(c, codigo);

    assert.ok(decidir(c, id, 'analisar').ok);
    assert.ok(decidir(c, id, 'validar').ok);
    assert.ok(decidir(c, id, 'aprovar').ok);
    // Agendar sem data: recusa de campo, e o estado não anda.
    const semData = decidir(c, id, 'agendar');
    assert.equal(semData.ok, false);
    assert.ok(semData.ok === false && semData.campos?.['agendado_para']);
    assert.equal(minhaMudanca(c.db, c.ctxClienteA, id)?.status, 'APROVADA');

    assert.ok(decidir(c, id, 'agendar', { agendado_para: '2026-12-05T02:00' }).ok);
    const agendado = minhaMudanca(c.db, c.ctxClienteA, id);
    assert.equal(agendado?.status, 'AGENDADA');
    // O instante foi gravado em UTC, convertido de Brasília (-03:00).
    assert.equal(agendado?.agendadoPara, instanteDeBrasilia('2026-12-05T02:00'));
    assert.equal(localDeBrasilia(agendado?.agendadoPara ?? ''), '2026-12-05T02:00');

    assert.ok(decidir(c, id, 'executar').ok);
    assert.equal(minhaMudanca(c.db, c.ctxClienteA, id)?.status, 'EXECUTANDO');
    assert.ok(decidir(c, id, 'concluir').ok);
    const final = minhaMudanca(c.db, c.ctxClienteA, id);
    assert.equal(final?.status, 'CONCLUIDA');
    assert.ok(final?.concluidoEm);

    // Terminado, nada mais anda.
    assert.equal(decidir(c, id, 'recusar', { motivo: 'mudei de ideia' }).ok, false);
  });

  it('com valor da Flex, não agenda nem executa antes do aceite do cliente', () => {
    const { c, codigo } = cenario({ preco: 20_000 });
    const id = pedir(c, codigo);
    assert.ok(decidir(c, id, 'analisar').ok);
    assert.ok(decidir(c, id, 'validar').ok);
    assert.ok(decidir(c, id, 'aprovar').ok);
    assert.ok(decidir(c, id, 'cobrar').ok);
    assert.equal(minhaMudanca(c.db, c.ctxClienteA, id)?.status, 'AGUARDANDO_PAGAMENTO');

    const semAceite = decidir(c, id, 'agendar', { agendado_para: '2026-12-05T02:00' });
    assert.equal(semAceite.ok, false);
    assert.match((semAceite.ok === false && semAceite.frase) || '', /aceite do valor/);
    assert.equal(minhaMudanca(c.db, c.ctxClienteA, id)?.status, 'AGUARDANDO_PAGAMENTO');

    assert.ok(aceitarValor(c.db, c.ctxClienteA, id, escritaCliente(c)).ok);
    assert.ok(decidir(c, id, 'agendar', { agendado_para: '2026-12-05T02:00' }).ok);
    assert.ok(decidir(c, id, 'executar').ok);
    assert.equal(minhaMudanca(c.db, c.ctxClienteA, id)?.status, 'EXECUTANDO');
  });

  it('mudança com risco só é agendada com janela e política de backup, e a janela é gravada', () => {
    const { c, codigo } = cenario({ preco: null, risco: true });
    const id = pedir(c, codigo, { ambiente: 'env_a' });
    assert.ok(decidir(c, id, 'analisar').ok);
    assert.ok(decidir(c, id, 'validar').ok);
    assert.ok(decidir(c, id, 'aprovar').ok);

    const semJanela = decidir(c, id, 'agendar', { agendado_para: '2026-12-05T02:00' });
    assert.equal(semJanela.ok, false);
    assert.ok(semJanela.ok === false && semJanela.campos?.['janela_inicio']);

    const semBackup = decidir(c, id, 'agendar', {
      agendado_para: '2026-12-05T02:00',
      janela_inicio: '2026-12-05T02:00',
      janela_fim: '2026-12-05T04:00',
    });
    assert.equal(semBackup.ok, false);
    assert.ok(semBackup.ok === false && semBackup.campos?.['politica_backup']);

    const invertida = decidir(c, id, 'agendar', {
      agendado_para: '2026-12-05T02:00',
      janela_inicio: '2026-12-05T04:00',
      janela_fim: '2026-12-05T02:00',
      politica_backup: 'Snapshot do disco e dump do banco antes de aplicar.',
    });
    assert.equal(invertida.ok, false);
    assert.ok(invertida.ok === false && invertida.campos?.['janela_fim']);
    assert.equal(minhaMudanca(c.db, c.ctxClienteA, id)?.status, 'APROVADA');

    assert.ok(
      decidir(c, id, 'agendar', {
        agendado_para: '2026-12-05T02:00',
        janela_inicio: '2026-12-05T02:00',
        janela_fim: '2026-12-05T04:00',
        politica_backup: 'Snapshot do disco e dump do banco antes de aplicar.',
      }).ok,
    );

    const pedido = minhaMudanca(c.db, c.ctxClienteA, id);
    assert.ok(pedido?.janelaManutencaoId);
    assert.ok(pedido?.politicaBackup);
    const janela = c.db.one<{
      organization_id: string;
      indisponibilidade_prevista: number;
      status: string;
      inicio_previsto: string;
    }>('SELECT organization_id, indisponibilidade_prevista, status, inicio_previsto FROM manutencoes WHERE id = ?', [
      pedido.janelaManutencaoId,
    ]);
    assert.equal(janela?.organization_id, 'org_a');
    assert.equal(janela?.indisponibilidade_prevista, 1);
    assert.equal(janela?.status, 'PLANEJADA');
    assert.equal(janela?.inicio_previsto, instanteDeBrasilia('2026-12-05T02:00'));

    assert.ok(decidir(c, id, 'executar').ok);
  });

  it('reagendar a mesma mudança reaproveita a janela em vez de criar outra', () => {
    const { c, codigo } = cenario({ preco: null, risco: true });
    const id = pedir(c, codigo);
    assert.ok(decidir(c, id, 'analisar').ok);
    assert.ok(decidir(c, id, 'validar').ok);
    assert.ok(decidir(c, id, 'aprovar').ok);
    const campos = {
      agendado_para: '2026-12-05T02:00',
      janela_inicio: '2026-12-05T02:00',
      janela_fim: '2026-12-05T04:00',
      politica_backup: 'Snapshot do disco antes de aplicar.',
    };
    assert.ok(decidir(c, id, 'agendar', campos).ok);
    const primeira = minhaMudanca(c.db, c.ctxClienteA, id)?.janelaManutencaoId;

    // Recusar e reabrir não é caminho; o reagendamento real vem de AGUARDANDO
    // ou APROVADA. Aqui basta chamar agendar outra vez com o estado anterior.
    c.db.run(`UPDATE change_requests SET status = 'APROVADA' WHERE id = ?`, [id]);
    assert.ok(
      decidir(c, id, 'agendar', { ...campos, janela_fim: '2026-12-05T05:00' }).ok,
    );
    const depois = minhaMudanca(c.db, c.ctxClienteA, id);
    assert.equal(depois?.janelaManutencaoId, primeira);
    assert.equal(depois?.janelaFim, instanteDeBrasilia('2026-12-05T05:00'));
    const quantas = c.db.one<{ n: number }>('SELECT COUNT(*) AS n FROM manutencoes');
    assert.equal(quantas?.n, 1);
  });

  it('recusa exige motivo, e o motivo fica legível para o cliente', () => {
    const { c, codigo } = cenario({ preco: null });
    const id = pedir(c, codigo);
    const vazio = decidir(c, id, 'recusar');
    assert.equal(vazio.ok, false);
    assert.ok(vazio.ok === false && vazio.campos?.['motivo']);

    assert.ok(decidir(c, id, 'recusar', { motivo: 'O ambiente já está no teto do plano.' }).ok);
    const pedido = minhaMudanca(c.db, c.ctxClienteA, id);
    assert.equal(pedido?.status, 'RECUSADA');
    assert.equal(pedido?.motivoRecusa, 'O ambiente já está no teto do plano.');
  });

  it('ação desconhecida e pedido inexistente são recusados com frase', () => {
    const { c, codigo } = cenario({ preco: null });
    const id = pedir(c, codigo);
    assert.equal(decidir(c, id, 'dropar_tabela').ok, false);
    assert.equal(decidir(c, 'chg_nao_existe', 'analisar').ok, false);
  });

  it('cada decisão deixa trilha com valor anterior e valor novo', () => {
    const { c, codigo } = cenario({ preco: null });
    const id = pedir(c, codigo);
    assert.ok(decidir(c, id, 'analisar').ok);

    const linha = c.db.one<{
      acao: string;
      campo: string;
      valor_anterior: string;
      valor_novo: string;
      ator_user_id: string;
      origem_area: string;
    }>(
      `SELECT acao, campo, valor_anterior, valor_novo, ator_user_id, origem_area
         FROM audit_log
        WHERE entidade_id = ? AND acao = 'infraestrutura.mudanca.estado.mudou'
        ORDER BY ocorrido_em DESC LIMIT 1`,
      [id],
    );
    assert.ok(linha);
    assert.equal(linha.campo, 'status');
    assert.match(linha.valor_anterior, /SOLICITADA/);
    assert.match(linha.valor_novo, /EM_ANALISE/);
    assert.equal(linha.ator_user_id, 'usr_f');
    assert.equal(linha.origem_area, 'PAINEL');
  });

  it('decisão recusada não deixa trilha nem janela órfã', () => {
    const { c, codigo } = cenario({ preco: null, risco: true });
    const id = pedir(c, codigo);
    const antes = c.db.one<{ n: number }>('SELECT COUNT(*) AS n FROM audit_log');
    assert.ok(decidir(c, id, 'analisar').ok);
    assert.equal(decidir(c, id, 'aprovar').ok, false);
    const janelas = c.db.one<{ n: number }>('SELECT COUNT(*) AS n FROM manutencoes');
    assert.equal(janelas?.n, 0);
    const depois = c.db.one<{ n: number }>('SELECT COUNT(*) AS n FROM audit_log');
    // Uma linha só: a da transição que passou.
    assert.equal((depois?.n ?? 0) - (antes?.n ?? 0), 1);
  });
});

// ---------------------------------------------------------------------------
// 4. O aceite do cliente
// ---------------------------------------------------------------------------

describe('aceitarValor', () => {
  it('registra o aceite com autor e data, e deixa trilha', () => {
    const { c, codigo } = cenario({ preco: 20_000 });
    const id = pedir(c, codigo);
    assert.ok(decidir(c, id, 'analisar').ok);
    assert.ok(decidir(c, id, 'validar').ok);
    assert.ok(decidir(c, id, 'aprovar').ok);

    assert.ok(aceitarValor(c.db, c.ctxClienteA, id, escritaCliente(c)).ok);
    const pedido = minhaMudanca(c.db, c.ctxClienteA, id);
    assert.ok(pedido?.aceitoEm);

    const linha = c.db.one<{ acao: string; origem_area: string; ator_user_id: string }>(
      `SELECT acao, origem_area, ator_user_id FROM audit_log
        WHERE entidade_id = ? AND acao = 'infraestrutura.mudanca.aceita'`,
      [id],
    );
    assert.ok(linha);
    assert.equal(linha.origem_area, 'CENTRAL');
    assert.equal(linha.ator_user_id, 'usr_a');
  });

  it('não aceita pedido sem valor da Flex: não há o que aceitar', () => {
    const { c, codigo } = cenario({ modelo: 'CLIENTE_DIRETO', preco: 20_000 });
    const id = pedir(c, codigo);
    assert.ok(decidir(c, id, 'analisar').ok);
    assert.ok(decidir(c, id, 'validar').ok);
    assert.ok(decidir(c, id, 'aprovar').ok);
    const resultado = aceitarValor(c.db, c.ctxClienteA, id, escritaCliente(c));
    assert.equal(resultado.ok, false);
    assert.equal(minhaMudanca(c.db, c.ctxClienteA, id)?.aceitoEm, null);
  });

  it('não aceita pedido que ainda não foi aprovado', () => {
    const { c, codigo } = cenario({ preco: 20_000 });
    const id = pedir(c, codigo);
    assert.equal(aceitarValor(c.db, c.ctxClienteA, id, escritaCliente(c)).ok, false);
  });

  it('aceitar duas vezes não duplica carimbo nem trilha', () => {
    const { c, codigo } = cenario({ preco: 20_000 });
    const id = pedir(c, codigo);
    assert.ok(decidir(c, id, 'analisar').ok);
    assert.ok(decidir(c, id, 'validar').ok);
    assert.ok(decidir(c, id, 'aprovar').ok);
    assert.ok(aceitarValor(c.db, c.ctxClienteA, id, escritaCliente(c)).ok);
    const primeiro = minhaMudanca(c.db, c.ctxClienteA, id)?.aceitoEm;
    assert.ok(aceitarValor(c.db, c.ctxClienteA, id, escritaCliente(c)).ok);
    assert.equal(minhaMudanca(c.db, c.ctxClienteA, id)?.aceitoEm, primeiro);
    const quantas = c.db.one<{ n: number }>(
      `SELECT COUNT(*) AS n FROM audit_log WHERE entidade_id = ? AND acao = 'infraestrutura.mudanca.aceita'`,
      [id],
    );
    assert.equal(quantas?.n, 1);
  });

  it('pedir o aceite de novo, por requisição direta, é recusado depois do aceite', () => {
    const { c, codigo } = cenario({ preco: 20_000 });
    const id = pedir(c, codigo);
    assert.ok(decidir(c, id, 'analisar').ok);
    assert.ok(decidir(c, id, 'validar').ok);
    assert.ok(decidir(c, id, 'aprovar').ok);
    assert.ok(aceitarValor(c.db, c.ctxClienteA, id, escritaCliente(c)).ok);

    // A tela já esconde o botão; a regra tem de estar no servidor, senão a
    // Central volta a dizer "falta o seu aceite" sobre valor já aceito.
    const resultado = decidir(c, id, 'cobrar');
    assert.equal(resultado.ok, false);
    assert.equal(minhaMudanca(c.db, c.ctxClienteA, id)?.status, 'APROVADA');
  });
});

// ---------------------------------------------------------------------------
// 5. O portão do banco: nem um UPDATE direto executa sem as condições
// ---------------------------------------------------------------------------

describe('o gatilho do banco (024_infraestrutura.sql)', () => {
  it('recusa UPDATE direto para EXECUTANDO sem validação e aprovação', () => {
    // Preço zero de propósito: preço por definir e preço com valor a aceitar
    // disparam os gatilhos da `028` antes, e esconderiam o que este teste mede.
    const { c, codigo } = cenario({ preco: 0 });
    const id = pedir(c, codigo);
    assert.throws(
      () => c.db.run(`UPDATE change_requests SET status = 'EXECUTANDO' WHERE id = ?`, [id]),
      /validacao tecnica e aprovacao/,
    );
  });

  it('recusa INSERT já em CONCLUIDA sem as condições', () => {
    const { c } = cenario({ preco: null });
    assert.throws(
      () =>
        c.db.run(
          `INSERT INTO change_requests
             (id, organization_id, tipo, escopo, status, solicitado_por_nome, solicitado_em,
              concluido_em, criado_em, atualizado_em)
           VALUES ('chg_forjado', 'org_a', 'UPGRADE', 'burlar', 'CONCLUIDA', 'x', ?, ?, ?, ?)`,
          [AGORA, AGORA, AGORA, AGORA],
        ),
      /validacao tecnica e aprovacao/,
    );
  });

  it('recusa execução de mudança com risco sem janela e sem política de backup', () => {
    const { c, codigo } = cenario({ preco: 0, risco: true });
    const id = pedir(c, codigo);
    c.db.run(
      `UPDATE change_requests
          SET validado_tecnicamente_em = ?, aprovado_em = ?, agendado_para = ?, status = 'AGENDADA'
        WHERE id = ?`,
      [AGORA, AGORA, AGORA, id],
    );
    assert.throws(
      () => c.db.run(`UPDATE change_requests SET status = 'EXECUTANDO' WHERE id = ?`, [id]),
      /janela de manutencao e politica de backup/,
    );
  });

  it('não deixa apagar a validação de uma mudança já em execução', () => {
    const { c, codigo } = cenario({ preco: null });
    const id = pedir(c, codigo);
    assert.ok(decidir(c, id, 'analisar').ok);
    assert.ok(decidir(c, id, 'validar').ok);
    assert.ok(decidir(c, id, 'aprovar').ok);
    assert.ok(decidir(c, id, 'agendar', { agendado_para: '2026-12-05T02:00' }).ok);
    assert.ok(decidir(c, id, 'executar').ok);
    assert.throws(
      () =>
        c.db.run(`UPDATE change_requests SET validado_tecnicamente_em = NULL WHERE id = ?`, [id]),
      /nao perde a validacao tecnica/,
    );
  });
});

// ---------------------------------------------------------------------------
// 6. Guardas e isolamento
// ---------------------------------------------------------------------------

describe('guardas (D-250)', () => {
  it('a leitura da Central exige escopo CLIENTE antes da permissão', () => {
    const { c } = cenario({ preco: null });
    assert.throws(() => minhasMudancas(c.db, c.ctxFlex), EscopoIncorretoError);
    assert.throws(() => meusAmbientes(c.db, c.ctxFlex), EscopoIncorretoError);
  });

  it('pedir exige infra.solicitar, que o perfil de consulta não tem', () => {
    const { c, codigo } = cenario({ preco: null });
    c.db.run(`UPDATE memberships SET role_id = 'rol_cli_consulta' WHERE id = 'mem_a'`);
    const ctx = { ...c.ctxClienteA, permissoes: new Set(['infra.ler']) };
    const dados = new FormData();
    dados.set('opcao', codigo);
    dados.set('unidades', '1');
    assert.throws(
      () => registrarPedido(c.db, ctx, entradaDoPedido(dados), escritaCliente(c)),
      PermissaoNegadaError,
    );
    assert.equal(podePedirMudanca(ctx), false);
  });

  it('decidir exige escopo FLEX e infra.aprovar', () => {
    const { c, codigo } = cenario({ preco: null });
    const id = pedir(c, codigo);
    const dados = new FormData();
    dados.set('solicitacao', id);
    dados.set('organizacao', 'org_a');
    dados.set('acao', 'aprovar');
    assert.throws(
      () => decidirMudanca(c.db, c.ctxClienteA, entradaDaDecisao(dados), escritaFlex(c)),
      EscopoIncorretoError,
    );
    const semChave = { ...c.ctxFlex, permissoes: new Set(['infra.ler']) };
    assert.throws(
      () => decidirMudanca(c.db, semChave, entradaDaDecisao(dados), escritaFlex(c)),
      PermissaoNegadaError,
    );
    assert.equal(podeDecidirMudanca(semChave), false);
    assert.equal(podeDecidirMudanca(c.ctxFlex), true);
  });

  it('a rota da fila é a mesma que o teste e a tela usam', () => {
    assert.equal(ROTA_FILA_MUDANCAS, '/admin/infraestrutura/solicitacoes');
  });
});

describe('isolamento entre empresas (D-252)', () => {
  it('o cliente de uma empresa não vê o pedido da outra', () => {
    const { c, codigo } = cenario({ preco: 20_000 });
    const id = pedir(c, codigo);
    assert.equal(minhasMudancas(c.db, c.ctxClienteA).length, 1);
    assert.equal(minhasMudancas(c.db, c.ctxClienteB).length, 0);
    assert.equal(minhaMudanca(c.db, c.ctxClienteB, id), null);
  });

  it('o cliente de outra empresa não aceita o valor de um pedido alheio', () => {
    const { c, codigo } = cenario({ preco: 20_000 });
    const id = pedir(c, codigo);
    assert.ok(decidir(c, id, 'analisar').ok);
    assert.ok(decidir(c, id, 'validar').ok);
    assert.ok(decidir(c, id, 'aprovar').ok);

    const resultado = aceitarValor(c.db, c.ctxClienteB, id, {
      ator: atorDoContexto(c.db, c.ctxClienteB),
      origem: { area: 'CENTRAL' as const },
    });
    assert.equal(resultado.ok, false);
    assert.equal(resultado.ok === false && resultado.motivo, 'inexistente');
    assert.equal(minhaMudanca(c.db, c.ctxClienteA, id)?.aceitoEm, null);
  });

  it('a Flex tem de dizer de qual empresa fala, e o id não pode trocar de empresa', () => {
    const { c, codigo } = cenario({ preco: null });
    const id = pedir(c, codigo);

    const semEmpresa = new FormData();
    semEmpresa.set('solicitacao', id);
    semEmpresa.set('acao', 'analisar');
    assert.throws(
      () => decidirMudanca(c.db, c.ctxFlex, entradaDaDecisao(semEmpresa), escritaFlex(c)),
      SemOrganizacaoError,
    );

    const empresaErrada = new FormData();
    empresaErrada.set('solicitacao', id);
    empresaErrada.set('organizacao', 'org_b');
    empresaErrada.set('acao', 'analisar');
    const resultado = decidirMudanca(
      c.db,
      c.ctxFlex,
      entradaDaDecisao(empresaErrada),
      escritaFlex(c),
    );
    assert.equal(resultado.ok, false);
    assert.equal(resultado.ok === false && resultado.motivo, 'inexistente');
    assert.equal(minhaMudanca(c.db, c.ctxClienteA, id)?.status, 'SOLICITADA');
  });

  it('o cliente não alcança outra empresa nem informando a organização', () => {
    const { c } = cenario({ preco: null });
    // A única porta que aceita organização explícita recusa a de outro: é ela
    // que todas as leituras deste módulo atravessam.
    assert.throws(() => escopoDeDados(c.ctxClienteA, 'org_b'), AcessoCruzadoError);
    assert.equal(escopoDeDados(c.ctxClienteA), 'org_a');
  });

  it('a fila da Flex mostra as duas empresas, cada linha com a sua', () => {
    const { c, codigo } = cenario({ preco: null });
    pedir(c, codigo);
    // Um pedido da Beta, pela própria Beta.
    const dados = new FormData();
    dados.set('opcao', codigo);
    dados.set('unidades', '1');
    const daBeta = registrarPedido(c.db, c.ctxClienteB, entradaDoPedido(dados), {
      ator: atorDoContexto(c.db, c.ctxClienteB),
      origem: { area: 'CENTRAL' as const },
    });
    assert.ok(daBeta.ok);

    const fila = filaDeMudancas(c.db, c.ctxFlex, filtroDaFila({}));
    assert.equal(fila.length, 2);
    const empresas = new Set(fila.map((item) => item.organizationId));
    assert.deepEqual([...empresas].sort(), ['org_a', 'org_b']);
    assert.ok(fila.every((item) => item.empresaRotulo.length > 0));
  });

  it('a fila em aberto não traz pedido concluído nem recusado', () => {
    const { c, codigo } = cenario({ preco: null });
    const id = pedir(c, codigo);
    assert.ok(decidir(c, id, 'recusar', { motivo: 'fora do plano contratado' }).ok);
    assert.equal(filaDeMudancas(c.db, c.ctxFlex, filtroDaFila({})).length, 0);
    assert.equal(
      filaDeMudancas(c.db, c.ctxFlex, filtroDaFila({ status: 'RECUSADA' })).length,
      1,
    );
    // Filtro estragado não vira SQL: cai no padrão "em aberto".
    assert.equal(filtroDaFila({ status: 'DROP TABLE' }).status, null);
  });
});

// ---------------------------------------------------------------------------
// 7. Preço por definir: o buraco que a revisão da 6.8 achou
// ---------------------------------------------------------------------------

describe('preço por definir (seção 5.6)', () => {
  it('o pedido guarda que a Flex cobra, mesmo com o catálogo sem preço', () => {
    const { c, codigo } = cenario({ preco: null });
    const pedido = minhaMudanca(c.db, c.ctxClienteA, pedir(c, codigo));
    assert.equal(pedido?.cobrancaDaFlex, true);
    assert.equal(pedido?.precoCentavos, null);
    assert.equal(precoPorDefinir(pedido!), true);
    // E não é "sem valor da Flex": é valor que ainda não foi dito.
    assert.equal(temValorDaFlex(pedido!), false);
  });

  it('no modelo do provedor o pedido não é da Flex e não tem preço a definir', () => {
    const { c, codigo } = cenario({ modelo: 'CLIENTE_DIRETO', preco: null });
    const pedido = minhaMudanca(c.db, c.ctxClienteA, pedir(c, codigo));
    assert.equal(pedido?.cobrancaDaFlex, false);
    assert.equal(precoPorDefinir(pedido!), false);
  });

  it('não aprova mudança faturada sem informar o preço', () => {
    const { c, codigo } = cenario({ preco: null });
    const id = pedir(c, codigo);
    assert.ok(decidir(c, id, 'analisar').ok);
    assert.ok(decidir(c, id, 'validar').ok);

    const dados = new FormData();
    dados.set('solicitacao', id);
    dados.set('organizacao', 'org_a');
    dados.set('acao', 'aprovar');
    const semPreco = decidirMudanca(c.db, c.ctxFlex, entradaDaDecisao(dados), escritaFlex(c));
    assert.equal(semPreco.ok, false);
    assert.ok(semPreco.ok === false && semPreco.campos?.['preco']);
    assert.equal(minhaMudanca(c.db, c.ctxClienteA, id)?.status, 'EM_ANALISE');
  });

  it('o preço informado na aprovação vai para a linha e para a trilha', () => {
    const { c, codigo } = cenario({ preco: null });
    const id = pedir(c, codigo);
    assert.ok(decidir(c, id, 'analisar').ok);
    assert.ok(decidir(c, id, 'validar').ok);
    assert.ok(decidir(c, id, 'aprovar', { preco: '1.250,00', proporcional: '320,50' }).ok);

    const pedido = minhaMudanca(c.db, c.ctxClienteA, id);
    assert.equal(pedido?.precoCentavos, 125_000);
    assert.equal(pedido?.proporcionalCentavos, 32_050);
    assert.equal(temValorDaFlex(pedido!), true);

    const trilha = c.db.query<{ campo: string; valor_anterior: string; valor_novo: string }>(
      `SELECT campo, valor_anterior, valor_novo FROM audit_log
        WHERE entidade_id = ? AND campo = 'preco_centavos'`,
      [id],
    );
    assert.equal(trilha.length, 1);
    assert.match(trilha[0]!.valor_novo, /125000/);
  });

  it('a execução não acontece sem o aceite do preço que a aprovação definiu', () => {
    const { c, codigo } = cenario({ preco: null });
    const id = pedir(c, codigo);
    assert.ok(decidir(c, id, 'analisar').ok);
    assert.ok(decidir(c, id, 'validar').ok);
    assert.ok(decidir(c, id, 'aprovar', { preco: '900,00' }).ok);

    const semAceite = decidir(c, id, 'agendar', { agendado_para: '2026-12-05T02:00' });
    assert.equal(semAceite.ok, false);
    assert.match((semAceite.ok === false && semAceite.frase) || '', /aceite do valor/);

    // E o banco recusa o atalho, com o pedido já agendado à força.
    c.db.run(
      `UPDATE change_requests SET status = 'AGENDADA', agendado_para = ? WHERE id = ?`,
      [AGORA, id],
    );
    assert.throws(
      () => c.db.run(`UPDATE change_requests SET status = 'EXECUTANDO' WHERE id = ?`, [id]),
      /aceite do cliente antes da execucao/,
    );
  });

  it('o banco recusa executar mudança faturada com o preço ainda por definir', () => {
    const { c, codigo } = cenario({ preco: null });
    const id = pedir(c, codigo);
    c.db.run(
      `UPDATE change_requests
          SET validado_tecnicamente_em = ?, aprovado_em = ?, agendado_para = ?, status = 'AGENDADA'
        WHERE id = ?`,
      [AGORA, AGORA, AGORA, id],
    );
    assert.throws(
      () => c.db.run(`UPDATE change_requests SET status = 'EXECUTANDO' WHERE id = ?`, [id]),
      /preco definido antes da execucao/,
    );
  });

  it('preço zero é cortesia: não pede aceite, e executa', () => {
    const { c, codigo } = cenario({ preco: null });
    const id = pedir(c, codigo);
    assert.ok(decidir(c, id, 'analisar').ok);
    assert.ok(decidir(c, id, 'validar').ok);
    assert.ok(decidir(c, id, 'aprovar', { preco: '0' }).ok);
    assert.ok(decidir(c, id, 'agendar', { agendado_para: '2026-12-05T02:00' }).ok);
    assert.ok(decidir(c, id, 'executar').ok);
  });

  it('"pedir aceite do valor" não aparece em pedido sem valor da Flex', () => {
    const { c, codigo } = cenario({ modelo: 'CLIENTE_DIRETO', preco: null });
    const id = pedir(c, codigo);
    assert.ok(decidir(c, id, 'analisar').ok);
    assert.ok(decidir(c, id, 'validar').ok);
    assert.ok(decidir(c, id, 'aprovar').ok);

    const pedido = minhaMudanca(c.db, c.ctxClienteA, id)!;
    assert.ok(!acoesDisponiveis(pedido).includes('cobrar'));
    const resultado = decidir(c, id, 'cobrar');
    assert.equal(resultado.ok, false);
    assert.equal(minhaMudanca(c.db, c.ctxClienteA, id)?.status, 'APROVADA');
  });
});

describe('janela, data e concorrência', () => {
  it('a execução não é marcada fora da janela de manutenção declarada', () => {
    const { c, codigo } = cenario({ preco: 0, risco: true });
    const id = pedir(c, codigo);
    assert.ok(decidir(c, id, 'analisar').ok);
    assert.ok(decidir(c, id, 'validar').ok);
    assert.ok(decidir(c, id, 'aprovar').ok);

    const fora = decidir(c, id, 'agendar', {
      agendado_para: '2027-03-01T14:00',
      janela_inicio: '2026-12-05T02:00',
      janela_fim: '2026-12-05T04:00',
      politica_backup: 'Snapshot do disco antes de aplicar.',
    });
    assert.equal(fora.ok, false);
    assert.ok(fora.ok === false && fora.campos?.['agendado_para']);
    assert.equal(minhaMudanca(c.db, c.ctxClienteA, id)?.status, 'APROVADA');

    assert.ok(
      decidir(c, id, 'agendar', {
        agendado_para: '2026-12-05T03:00',
        janela_inicio: '2026-12-05T02:00',
        janela_fim: '2026-12-05T04:00',
        politica_backup: 'Snapshot do disco antes de aplicar.',
      }).ok,
    );
  });

  it('a execução não é marcada para uma data que já passou', () => {
    const { c, codigo } = cenario({ preco: 0 });
    const id = pedir(c, codigo);
    assert.ok(decidir(c, id, 'analisar').ok);
    assert.ok(decidir(c, id, 'validar').ok);
    assert.ok(decidir(c, id, 'aprovar').ok);
    const passado = decidir(c, id, 'agendar', { agendado_para: '2020-01-01T10:00' });
    assert.equal(passado.ok, false);
    assert.ok(passado.ok === false && passado.campos?.['agendado_para']);
  });

  /**
   * O que este teste prova é a releitura: a segunda chamada vê o estado novo e
   * recusa pela transição. O `AND status = ?` do `UPDATE` é a rede debaixo
   * disso, para o caso de duas escritas se cruzarem — e ele **não** tem teste,
   * porque o driver síncrono do projeto não deixa duas transações se cruzarem
   * num processo só. Está anotado no diário em vez de fingido aqui.
   */
  it('a segunda decisão sobre o mesmo pedido não grava, e não deixa trilha', () => {
    const { c, codigo } = cenario({ preco: 0 });
    const id = pedir(c, codigo);
    assert.ok(decidir(c, id, 'analisar').ok);
    assert.ok(decidir(c, id, 'validar').ok);
    assert.ok(decidir(c, id, 'aprovar').ok);
    assert.ok(decidir(c, id, 'agendar', { agendado_para: '2026-12-05T02:00' }).ok);

    // Duas abas abertas em AGENDADA: a primeira executa, a segunda recusa.
    const dados = new FormData();
    dados.set('solicitacao', id);
    dados.set('organizacao', 'org_a');
    dados.set('acao', 'executar');
    const entrada = entradaDaDecisao(dados);
    assert.ok(decidirMudanca(c.db, c.ctxFlex, entrada, escritaFlex(c)).ok);

    const antes = c.db.one<{ n: number }>('SELECT COUNT(*) AS n FROM audit_log');
    const segunda = decidirMudanca(c.db, c.ctxFlex, entrada, escritaFlex(c));
    assert.equal(segunda.ok, false);
    const depois = c.db.one<{ n: number }>('SELECT COUNT(*) AS n FROM audit_log');
    assert.equal(depois?.n, antes?.n);
    assert.equal(minhaMudanca(c.db, c.ctxClienteA, id)?.status, 'EXECUTANDO');
  });

  it('instante fora da faixa de anos não vira data gravável', () => {
    assert.equal(instanteDeBrasilia('9999-12-31T23:59'), null);
    assert.equal(instanteDeBrasilia('1800-01-01T00:00'), null);
    assert.equal(instanteDeBrasilia('2026-02-31T10:00'), null);
    assert.equal(instanteDeBrasilia('não é data'), null);
    assert.equal(instanteDeBrasilia('2026-12-05T02:00'), '2026-12-05T05:00:00.000Z');
  });
});

test('o escopo do pedido nunca fica vazio, mesmo sem observação', () => {
  const { c, codigo } = cenario({ preco: null });
  const id = pedir(c, codigo, { observacao: '   ' });
  const pedido = minhaMudanca(c.db, c.ctxClienteA, id);
  assert.ok((pedido?.escopo.trim().length ?? 0) >= 5);
});
