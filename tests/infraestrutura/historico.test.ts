/**
 * Histórico de alterações, manutenções e incidentes (tarefa 6.10; seções 6.7 e
 * 6.8).
 *
 * O que este arquivo afirma:
 *
 *  1. **incidente resolvido conta a história inteira** — causa raiz, impacto e
 *     resolução (seção 6.8): sem os três, `RESOLVIDO` é recusado com frase, e
 *     o que falta é apontado por campo;
 *  2. **a linha do tempo junta as três origens** e ordena pelo que aconteceu,
 *     com a origem etiquetada em cada linha;
 *  3. **os estados seguem a tabela**: transição fora dela é recusada, estado
 *     final não aceita mais nada, e incidente resolvido não reabre;
 *  4. **guarda própria em cada função exportada** (D-250): ler exige escopo
 *     `FLEX` **antes** de `infra.ler`; escrever exige `infra.editar`;
 *  5. **isolamento entre empresas** (D-252): a Flex tem de dizer de qual
 *     empresa fala, id de outra empresa na requisição não encontra linha, e
 *     ambiente alheio é recusado;
 *  6. **trilha na mesma transação**: cada escrita gera registro com autor,
 *     data, origem, valor anterior e valor novo.
 */
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';

import { cenarioDuasEmpresas, ctxComPapel, T0, type Cenario } from '../ajuda/cenario.ts';
import { atorDoContexto } from '../../lib/auditoria.ts';
import { EscopoIncorretoError, PermissaoNegadaError } from '../../lib/auth/rbac.ts';
import {
  ACAO_AUDITORIA_HISTORICO,
  ENTIDADE_INCIDENTE,
  ENTIDADE_MANUTENCAO,
  ROTA_HISTORICO,
  ambientesParaRegistro,
  empresasComInfraestrutura,
  entradaDaManutencao,
  entradaDoEstado,
  entradaDoIncidente,
  exigirLeituraDoHistorico,
  exigirRegistroDoHistorico,
  filtroDoHistorico,
  historicoSemRecorte,
  linhaDoTempo,
  moverIncidente,
  moverManutencao,
  podeRegistrarHistorico,
  registrarIncidente,
  registrarManutencao,
  urlDoHistorico,
} from '../../lib/infraestrutura/historico.ts';
import {
  CAMPO_HISTORICO,
  ROTULO_STATUS_INCIDENTE,
  podeMoverIncidente,
  podeMoverManutencao,
  requisitosDaResolucao,
  transicoesDaManutencao,
  transicoesDoIncidente,
} from '../../lib/infraestrutura/historico-tipos.ts';
import { localDeBrasilia } from '../../lib/dominio/formato.ts';
import { definirEscritor } from '../../lib/log.ts';

definirEscritor(() => {});

const AGORA = T0.toISOString();
/** Uma hora antes de `T0`: detecção no passado, que é o que a regra exige. */
const ANTES = new Date(T0.getTime() - 3_600_000);

function criarInfra(c: Cenario, id: string, org: string): void {
  c.db.run(
    `INSERT INTO infrastructures
       (id, organization_id, provedor, responsabilidade_financeira, vigencia_inicio,
        criado_em, atualizado_em)
     VALUES (?, ?, 'AWS', 'FATURADO_FLEX', '2026-01-01', ?, ?)`,
    [id, org, AGORA, AGORA],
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

function escritaFlex(c: Cenario) {
  return {
    ator: atorDoContexto(c.db, c.ctxFlex),
    origem: { area: 'PAINEL' as const, ip: '203.0.113.9', userAgent: 'teste' },
  };
}

function cenario() {
  const c = cenarioDuasEmpresas();
  criarInfra(c, 'inf_a', 'org_a');
  criarAmbiente(c, 'env_a', 'org_a', 'inf_a', 'Produção');
  criarInfra(c, 'inf_b', 'org_b');
  criarAmbiente(c, 'env_b', 'org_b', 'inf_b', 'Produção Beta');
  return c;
}

function formManutencao(extra: Record<string, string> = {}): FormData {
  const dados = new FormData();
  dados.set(CAMPO_HISTORICO.organizacao, 'org_a');
  dados.set(CAMPO_HISTORICO.titulo, 'Atualização do banco');
  dados.set(CAMPO_HISTORICO.descricao, 'Troca de versão menor, com reinício.');
  dados.set(CAMPO_HISTORICO.inicioPrevisto, localDeBrasilia(AGORA));
  dados.set(
    CAMPO_HISTORICO.fimPrevisto,
    localDeBrasilia(new Date(T0.getTime() + 7_200_000).toISOString()),
  );
  for (const [k, v] of Object.entries(extra)) dados.set(k, v);
  return dados;
}

function formIncidente(extra: Record<string, string> = {}): FormData {
  const dados = new FormData();
  dados.set(CAMPO_HISTORICO.organizacao, 'org_a');
  dados.set(CAMPO_HISTORICO.titulo, 'Leilão fora do ar');
  dados.set(CAMPO_HISTORICO.severidade, 'ALTA');
  dados.set(CAMPO_HISTORICO.detectadoEm, localDeBrasilia(ANTES.toISOString()));
  dados.set(CAMPO_HISTORICO.impacto, 'Os pregões ficaram inacessíveis por 20 minutos.');
  for (const [k, v] of Object.entries(extra)) dados.set(k, v);
  return dados;
}

function formEstado(extra: Record<string, string> = {}): FormData {
  const dados = new FormData();
  dados.set(CAMPO_HISTORICO.organizacao, 'org_a');
  for (const [k, v] of Object.entries(extra)) dados.set(k, v);
  return dados;
}

function gravarManutencao(c: Cenario, extra: Record<string, string> = {}): string {
  const resultado = registrarManutencao(
    c.db,
    c.ctxFlex,
    entradaDaManutencao(formManutencao(extra)),
    escritaFlex(c),
    T0,
  );
  assert.ok(resultado.ok, `a manutenção devia gravar: ${JSON.stringify(resultado)}`);
  return resultado.id;
}

function gravarIncidente(c: Cenario, extra: Record<string, string> = {}): string {
  const resultado = registrarIncidente(
    c.db,
    c.ctxFlex,
    entradaDoIncidente(formIncidente(extra)),
    escritaFlex(c),
    T0,
  );
  assert.ok(resultado.ok, `o incidente devia gravar: ${JSON.stringify(resultado)}`);
  return resultado.id;
}

/** As linhas de **estado** da trilha. Os campos alterados têm linha própria,
  * gravada por `registrarAlteracao`, e são conferidos nos testes de dinheiro. */
function trilha(c: Cenario, entidade: string, entidadeId: string) {
  return c.db.query<{
    acao: string;
    ator_nome: string | null;
    origem_area: string;
    valor_anterior: string | null;
    valor_novo: string | null;
    organization_id: string | null;
    ocorrido_em: string;
  }>(
    `SELECT acao, ator_nome, origem_area, valor_anterior, valor_novo, organization_id, ocorrido_em
       FROM audit_log
      WHERE entidade = ? AND entidade_id = ? AND campo = 'status'
      ORDER BY ocorrido_em, id`,
    [entidade, entidadeId],
  );
}

// ---------------------------------------------------------------------------

describe('transições do histórico, como função pura', () => {
  it('a janela anda para frente e não volta', () => {
    assert.ok(podeMoverManutencao('PLANEJADA', 'EM_ANDAMENTO'));
    assert.ok(podeMoverManutencao('EM_ANDAMENTO', 'CONCLUIDA'));
    assert.ok(podeMoverManutencao('PLANEJADA', 'CANCELADA'));
    assert.equal(podeMoverManutencao('CONCLUIDA', 'EM_ANDAMENTO'), false);
    assert.equal(podeMoverManutencao('CANCELADA', 'PLANEJADA'), false);
    assert.deepEqual(transicoesDaManutencao('CONCLUIDA'), []);
  });

  it('o incidente pode saltar etapas, mas não reabrir', () => {
    assert.ok(podeMoverIncidente('ABERTO', 'RESOLVIDO'));
    assert.ok(podeMoverIncidente('ABERTO', 'EM_ANALISE'));
    assert.ok(podeMoverIncidente('MITIGADO', 'RESOLVIDO'));
    assert.equal(podeMoverIncidente('RESOLVIDO', 'ABERTO'), false);
    assert.equal(podeMoverIncidente('MITIGADO', 'EM_ANALISE'), false);
    assert.deepEqual(transicoesDoIncidente('RESOLVIDO'), []);
  });

  it('a resolução exige causa raiz, impacto e resolução', () => {
    assert.deepEqual(requisitosDaResolucao({ causaRaiz: null, impacto: null, resolucao: null }), [
      'causaRaiz',
      'impacto',
      'resolucao',
    ]);
    // Texto só de espaço não conta como história escrita.
    assert.deepEqual(
      requisitosDaResolucao({ causaRaiz: '   ', impacto: 'a', resolucao: 'b' }),
      ['causaRaiz'],
    );
    assert.deepEqual(requisitosDaResolucao({ causaRaiz: 'a', impacto: 'b', resolucao: 'c' }), []);
  });
});

describe('filtro e URL', () => {
  it('valor desconhecido cai no padrão em silêncio', () => {
    const filtro = filtroDoHistorico({ origem: 'INVENTADA', dias: '99999' });
    assert.equal(filtro.origem, null);
    assert.equal(filtro.dias, 90);
    assert.ok(historicoSemRecorte(filtro));
  });

  it('a URL leva só o que difere do padrão', () => {
    assert.equal(urlDoHistorico(filtroDoHistorico({})), ROTA_HISTORICO);
    const comRecorte = filtroDoHistorico({ origem: 'INCIDENTE', dias: 'tudo', abertos: '1' });
    assert.equal(
      urlDoHistorico(comRecorte),
      `${ROTA_HISTORICO}?origem=INCIDENTE&dias=tudo&abertos=1`,
    );
  });
});

describe('porteiros', () => {
  it('ler exige escopo FLEX antes da permissão', () => {
    const c = cenario();
    // O cliente tem `infra.ler` (é permissão de área AMBAS), e mesmo assim não
    // passa: o escopo é conferido primeiro.
    assert.throws(() => exigirLeituraDoHistorico(c.ctxClienteA), EscopoIncorretoError);
    assert.throws(() => linhaDoTempo(c.db, c.ctxClienteA, filtroDoHistorico({})), EscopoIncorretoError);
    assert.throws(() => empresasComInfraestrutura(c.db, c.ctxClienteA), EscopoIncorretoError);
    assert.throws(() => ambientesParaRegistro(c.db, c.ctxClienteA), EscopoIncorretoError);
    assert.doesNotThrow(() => exigirLeituraDoHistorico(c.ctxFlex));
  });

  it('escrever exige infra.editar, e o comercial da Flex não tem', () => {
    const c = cenario();
    const comercial = ctxComPapel(c.db, 'COMERCIAL');
    assert.throws(() => exigirRegistroDoHistorico(comercial), PermissaoNegadaError);
    assert.equal(podeRegistrarHistorico(comercial), false);
    assert.equal(podeRegistrarHistorico(c.ctxClienteA), false);
    assert.ok(podeRegistrarHistorico(c.ctxFlex));

    // A guarda é da função, não da tela: chamar o serviço direto também recusa.
    assert.throws(
      () => registrarManutencao(c.db, comercial, entradaDaManutencao(formManutencao()), escritaFlex(c), T0),
      PermissaoNegadaError,
    );
    assert.throws(
      () => registrarIncidente(c.db, comercial, entradaDoIncidente(formIncidente()), escritaFlex(c), T0),
      PermissaoNegadaError,
    );
    assert.throws(
      () => moverManutencao(c.db, comercial, entradaDoEstado(formEstado()), escritaFlex(c), T0),
      PermissaoNegadaError,
    );
    assert.throws(
      () => moverIncidente(c.db, comercial, entradaDoEstado(formEstado()), escritaFlex(c), T0),
      PermissaoNegadaError,
    );
  });
});

describe('registro de manutenção', () => {
  it('grava a janela planejada com trilha na mesma transação', () => {
    const c = cenario();
    const id = gravarManutencao(c, { [CAMPO_HISTORICO.ambiente]: 'env_a', [CAMPO_HISTORICO.indisponibilidade]: '1' });

    const linha = c.db.one<{
      status: string;
      environment_id: string | null;
      indisponibilidade_prevista: number;
      responsavel_nome: string | null;
      inicio_real: string | null;
    }>('SELECT status, environment_id, indisponibilidade_prevista, responsavel_nome, inicio_real FROM manutencoes WHERE id = ?', [id]);
    assert.equal(linha?.status, 'PLANEJADA');
    assert.equal(linha?.environment_id, 'env_a');
    assert.equal(linha?.indisponibilidade_prevista, 1);
    assert.equal(linha?.inicio_real, null, 'janela planejada não começou');
    assert.equal(linha?.responsavel_nome, 'Caio (Flex)');

    const eventos = trilha(c, ENTIDADE_MANUTENCAO, id);
    assert.equal(eventos.length, 1);
    assert.equal(eventos[0]?.acao, ACAO_AUDITORIA_HISTORICO.manutencaoRegistrada);
    assert.equal(eventos[0]?.ator_nome, 'Caio (Flex)');
    assert.equal(eventos[0]?.origem_area, 'PAINEL');
    assert.equal(eventos[0]?.valor_anterior, null);
    assert.equal(eventos[0]?.valor_novo, 'PLANEJADA');
    assert.equal(eventos[0]?.organization_id, 'org_a');
    assert.equal(eventos[0]?.ocorrido_em, AGORA);
  });

  it('recusa janela que termina antes de começar, e título curto', () => {
    const c = cenario();
    const invertida = registrarManutencao(
      c.db,
      c.ctxFlex,
      entradaDaManutencao(
        formManutencao({
          [CAMPO_HISTORICO.fimPrevisto]: localDeBrasilia(new Date(T0.getTime() - 7_200_000).toISOString()),
        }),
      ),
      escritaFlex(c),
      T0,
    );
    assert.equal(invertida.ok, false);
    assert.ok(invertida.ok === false && invertida.campos?.[CAMPO_HISTORICO.fimPrevisto]);

    const curta = registrarManutencao(
      c.db,
      c.ctxFlex,
      entradaDaManutencao(formManutencao({ [CAMPO_HISTORICO.titulo]: 'ab' })),
      escritaFlex(c),
      T0,
    );
    assert.equal(curta.ok, false);
    assert.ok(curta.ok === false && curta.campos?.[CAMPO_HISTORICO.titulo]);

    // Nenhuma das duas deixou linha nem trilha.
    assert.equal(c.db.one<{ n: number }>('SELECT COUNT(*) AS n FROM manutencoes')?.n, 0);
  });

  it('concluir grava início e fim reais, e estado final não aceita mais nada', () => {
    const c = cenario();
    const id = gravarManutencao(c);

    const depois = new Date(T0.getTime() + 600_000);
    const movida = moverManutencao(
      c.db,
      c.ctxFlex,
      entradaDoEstado(formEstado({ [CAMPO_HISTORICO.evento]: id, [CAMPO_HISTORICO.estado]: 'CONCLUIDA' })),
      escritaFlex(c),
      depois,
    );
    assert.ok(movida.ok);

    const linha = c.db.one<{ status: string; inicio_real: string | null; fim_real: string | null }>(
      'SELECT status, inicio_real, fim_real FROM manutencoes WHERE id = ?',
      [id],
    );
    assert.equal(linha?.status, 'CONCLUIDA');
    // O `CHECK` da migração recusa fim real sem início real: concluir uma
    // janela registrada depois do fato preenche os dois.
    assert.equal(linha?.inicio_real, depois.toISOString());
    assert.equal(linha?.fim_real, depois.toISOString());

    const outra = moverManutencao(
      c.db,
      c.ctxFlex,
      entradaDoEstado(formEstado({ [CAMPO_HISTORICO.evento]: id, [CAMPO_HISTORICO.estado]: 'EM_ANDAMENTO' })),
      escritaFlex(c),
      depois,
    );
    assert.equal(outra.ok, false);
    assert.ok(outra.ok === false && outra.motivo === 'transicao');

    const eventos = trilha(c, ENTIDADE_MANUTENCAO, id);
    assert.equal(eventos.length, 2, 'a transição recusada não deixa trilha de estado');
    assert.equal(eventos[1]?.valor_anterior, 'PLANEJADA');
    assert.equal(eventos[1]?.valor_novo, 'CONCLUIDA');
  });
});

describe('registro de incidente', () => {
  it('nasce aberto, com severidade, custo e trilha', () => {
    const c = cenario();
    const id = gravarIncidente(c, {
      [CAMPO_HISTORICO.ambiente]: 'env_a',
      [CAMPO_HISTORICO.custo]: '1.250,50',
    });

    const linha = c.db.one<{
      status: string;
      severidade: string;
      custo_centavos: number | null;
      detectado_em: string;
      resolvido_em: string | null;
    }>('SELECT status, severidade, custo_centavos, detectado_em, resolvido_em FROM incidentes WHERE id = ?', [id]);
    assert.equal(linha?.status, 'ABERTO');
    assert.equal(linha?.severidade, 'ALTA');
    assert.equal(linha?.custo_centavos, 125_050);
    assert.equal(linha?.detectado_em, ANTES.toISOString());
    assert.equal(linha?.resolvido_em, null);

    const eventos = trilha(c, ENTIDADE_INCIDENTE, id);
    assert.equal(eventos.length, 1);
    assert.equal(eventos[0]?.acao, ACAO_AUDITORIA_HISTORICO.incidenteRegistrado);
    assert.equal(eventos[0]?.valor_novo, 'ABERTO');
    assert.equal(eventos[0]?.organization_id, 'org_a');
  });

  it('recusa detecção no futuro e severidade desconhecida', () => {
    const c = cenario();
    const futuro = registrarIncidente(
      c.db,
      c.ctxFlex,
      entradaDoIncidente(
        formIncidente({
          [CAMPO_HISTORICO.detectadoEm]: localDeBrasilia(new Date(T0.getTime() + 3_600_000).toISOString()),
        }),
      ),
      escritaFlex(c),
      T0,
    );
    assert.equal(futuro.ok, false);
    assert.ok(futuro.ok === false && futuro.campos?.[CAMPO_HISTORICO.detectadoEm]);

    const severidade = registrarIncidente(
      c.db,
      c.ctxFlex,
      entradaDoIncidente(formIncidente({ [CAMPO_HISTORICO.severidade]: 'URGENTISSIMA' })),
      escritaFlex(c),
      T0,
    );
    assert.equal(severidade.ok, false);
    assert.ok(severidade.ok === false && severidade.campos?.[CAMPO_HISTORICO.severidade]);

    assert.equal(c.db.one<{ n: number }>('SELECT COUNT(*) AS n FROM incidentes')?.n, 0);
  });

  it('resolver sem causa raiz e resolução é recusado, campo por campo', () => {
    const c = cenario();
    const id = gravarIncidente(c);

    const semHistoria = moverIncidente(
      c.db,
      c.ctxFlex,
      entradaDoEstado(formEstado({ [CAMPO_HISTORICO.evento]: id, [CAMPO_HISTORICO.estado]: 'RESOLVIDO' })),
      escritaFlex(c),
      T0,
    );
    assert.equal(semHistoria.ok, false);
    assert.ok(semHistoria.ok === false && semHistoria.motivo === 'requisitos');
    // O impacto já estava gravado no registro, então o que falta é causa raiz e
    // resolução — e a recusa diz exatamente esses dois.
    assert.ok(semHistoria.ok === false && semHistoria.campos?.[CAMPO_HISTORICO.causaRaiz]);
    assert.ok(semHistoria.ok === false && semHistoria.campos?.[CAMPO_HISTORICO.resolucao]);
    assert.equal(semHistoria.ok === false && semHistoria.campos?.[CAMPO_HISTORICO.impacto], undefined);
    assert.equal(
      c.db.one<{ status: string }>('SELECT status FROM incidentes WHERE id = ?', [id])?.status,
      'ABERTO',
      'a recusa não muda o estado',
    );
    assert.equal(trilha(c, ENTIDADE_INCIDENTE, id).length, 1, 'recusa não deixa trilha');
  });

  it('resolver com a história inteira fecha o incidente e não reabre', () => {
    const c = cenario();
    const id = gravarIncidente(c);

    const depois = new Date(T0.getTime() + 1_800_000);
    const resolvido = moverIncidente(
      c.db,
      c.ctxFlex,
      entradaDoEstado(
        formEstado({
          [CAMPO_HISTORICO.evento]: id,
          [CAMPO_HISTORICO.estado]: 'RESOLVIDO',
          [CAMPO_HISTORICO.causaRaiz]: 'Disco cheio no nó de aplicação.',
          [CAMPO_HISTORICO.resolucao]: 'Rotação de log corrigida e espaço liberado.',
          [CAMPO_HISTORICO.custo]: '0,00',
        }),
      ),
      escritaFlex(c),
      depois,
    );
    assert.ok(resolvido.ok);

    const linha = c.db.one<{
      status: string;
      resolvido_em: string | null;
      causa_raiz: string | null;
      impacto: string | null;
      resolucao: string | null;
      custo_centavos: number | null;
    }>(
      'SELECT status, resolvido_em, causa_raiz, impacto, resolucao, custo_centavos FROM incidentes WHERE id = ?',
      [id],
    );
    assert.equal(linha?.status, 'RESOLVIDO');
    assert.equal(linha?.resolvido_em, depois.toISOString());
    assert.equal(linha?.causa_raiz, 'Disco cheio no nó de aplicação.');
    assert.equal(linha?.resolucao, 'Rotação de log corrigida e espaço liberado.');
    // O impacto que não veio no formulário é o que já estava gravado: gravar
    // nulo em cima apagaria a história que alguém escreveu.
    assert.equal(linha?.impacto, 'Os pregões ficaram inacessíveis por 20 minutos.');
    assert.equal(linha?.custo_centavos, 0);

    const reabrir = moverIncidente(
      c.db,
      c.ctxFlex,
      entradaDoEstado(formEstado({ [CAMPO_HISTORICO.evento]: id, [CAMPO_HISTORICO.estado]: 'ABERTO' })),
      escritaFlex(c),
      depois,
    );
    assert.equal(reabrir.ok, false);
    assert.ok(reabrir.ok === false && reabrir.frase?.includes('já foi resolvido'));

    const eventos = trilha(c, ENTIDADE_INCIDENTE, id);
    assert.equal(eventos.length, 2);
    assert.equal(eventos[1]?.acao, ACAO_AUDITORIA_HISTORICO.incidenteEstado);
    assert.equal(eventos[1]?.valor_anterior, 'ABERTO');
    assert.equal(eventos[1]?.valor_novo, 'RESOLVIDO');
    assert.equal(eventos[1]?.ocorrido_em, depois.toISOString());
  });
});

describe('isolamento entre empresas', () => {
  it('ambiente de outra empresa é recusado no registro', () => {
    const c = cenario();
    const manutencao = registrarManutencao(
      c.db,
      c.ctxFlex,
      entradaDaManutencao(formManutencao({ [CAMPO_HISTORICO.ambiente]: 'env_b' })),
      escritaFlex(c),
      T0,
    );
    assert.equal(manutencao.ok, false);
    assert.ok(manutencao.ok === false && manutencao.motivo === 'ambiente');

    const incidente = registrarIncidente(
      c.db,
      c.ctxFlex,
      entradaDoIncidente(formIncidente({ [CAMPO_HISTORICO.ambiente]: 'env_b' })),
      escritaFlex(c),
      T0,
    );
    assert.equal(incidente.ok, false);
    assert.ok(incidente.ok === false && incidente.motivo === 'ambiente');
  });

  it('id de registro de outra empresa não encontra linha', () => {
    const c = cenario();
    const manutencao = gravarManutencao(c);
    const incidente = gravarIncidente(c);

    // A empresa declarada é a Beta e o id é da Alfa: o recorte está no WHERE,
    // e não só no id, então a linha simplesmente não é encontrada.
    const janela = moverManutencao(
      c.db,
      c.ctxFlex,
      entradaDoEstado(
        formEstado({
          [CAMPO_HISTORICO.organizacao]: 'org_b',
          [CAMPO_HISTORICO.evento]: manutencao,
          [CAMPO_HISTORICO.estado]: 'CONCLUIDA',
        }),
      ),
      escritaFlex(c),
      T0,
    );
    assert.equal(janela.ok, false);
    assert.ok(janela.ok === false && janela.motivo === 'inexistente');

    const falha = moverIncidente(
      c.db,
      c.ctxFlex,
      entradaDoEstado(
        formEstado({
          [CAMPO_HISTORICO.organizacao]: 'org_b',
          [CAMPO_HISTORICO.evento]: incidente,
          [CAMPO_HISTORICO.estado]: 'EM_ANALISE',
        }),
      ),
      escritaFlex(c),
      T0,
    );
    assert.equal(falha.ok, false);
    assert.ok(falha.ok === false && falha.motivo === 'inexistente');

    // Nenhuma das duas linhas da Alfa foi tocada, e nenhuma trilha foi gravada
    // em nome da Beta.
    assert.equal(
      c.db.one<{ status: string }>('SELECT status FROM manutencoes WHERE id = ?', [manutencao])?.status,
      'PLANEJADA',
    );
    assert.equal(
      c.db.one<{ status: string }>('SELECT status FROM incidentes WHERE id = ?', [incidente])?.status,
      'ABERTO',
    );
    assert.equal(trilha(c, ENTIDADE_MANUTENCAO, manutencao).length, 1);
    assert.equal(trilha(c, ENTIDADE_INCIDENTE, incidente).length, 1);
  });

  it('empresa inexistente ou vazia é recusada antes de qualquer escrita', () => {
    const c = cenario();
    for (const valor of ['', 'org_inventada']) {
      const resultado = registrarIncidente(
        c.db,
        c.ctxFlex,
        entradaDoIncidente(formIncidente({ [CAMPO_HISTORICO.organizacao]: valor })),
        escritaFlex(c),
        T0,
      );
      assert.equal(resultado.ok, false);
      assert.ok(resultado.ok === false && resultado.motivo === 'empresa');
    }
    assert.equal(c.db.one<{ n: number }>('SELECT COUNT(*) AS n FROM incidentes')?.n, 0);
  });
});

describe('linha do tempo', () => {
  it('junta as três origens e ordena pelo que aconteceu', () => {
    const c = cenario();
    gravarManutencao(c, { [CAMPO_HISTORICO.ambiente]: 'env_a' });
    gravarIncidente(c, { [CAMPO_HISTORICO.ambiente]: 'env_a' });
    // Uma alteração pedida, que é a terceira origem.
    c.db.run(
      `INSERT INTO change_requests
         (id, organization_id, environment_id, tipo, escopo, status, solicitado_por_nome,
          solicitado_em, criado_em, atualizado_em)
       VALUES ('chg_1', 'org_a', 'env_a', 'UPGRADE', 'Mais 2 vCPU no nó de aplicação',
               'SOLICITADA', 'Ana (Alfa)', ?, ?, ?)`,
      [AGORA, AGORA, AGORA],
    );

    const pagina = linhaDoTempo(c.db, c.ctxFlex, filtroDoHistorico({}), T0);
    assert.equal(pagina.eventos.length, 3);
    assert.deepEqual(
      [...pagina.porOrigem].sort((a, b) => a.origem.localeCompare(b.origem)),
      [
        { origem: 'ALTERACAO', total: 1 },
        { origem: 'INCIDENTE', total: 1 },
        { origem: 'MANUTENCAO', total: 1 },
      ],
    );
    assert.equal(pagina.empresas, 1);
    assert.equal(pagina.truncada, false);

    // Ordem decrescente pelo instante do evento.
    const quando = pagina.eventos.map((evento) => evento.quando);
    assert.deepEqual([...quando].sort().reverse(), quando);

    const incidente = pagina.eventos.find((evento) => evento.origem === 'INCIDENTE');
    assert.equal(incidente?.rotuloQuando, 'Detectado em');
    assert.equal(incidente?.estado, ROTULO_STATUS_INCIDENTE.ABERTO);
    assert.equal(incidente?.ambienteNome, 'Produção');
    assert.equal(incidente?.empresaRotulo, 'Alfa Leilões Ltda');
    // Incidente aberto diz o que falta para ser resolvido.
    assert.deepEqual(incidente?.faltamParaResolver, ['causaRaiz', 'resolucao']);

    const alteracao = pagina.eventos.find((evento) => evento.origem === 'ALTERACAO');
    assert.equal(alteracao?.rotuloQuando, 'Pedida em');
    assert.deepEqual(alteracao?.proximos, [], 'a alteração é decidida na fila da 6.8');
  });

  it('o recorte por empresa, origem, período e abertos funciona', () => {
    const c = cenario();
    gravarManutencao(c);
    gravarIncidente(c);
    // Um incidente da outra empresa, e um antigo da Alfa.
    const antigo = new Date(T0.getTime() - 200 * 86_400_000).toISOString();
    c.db.run(
      `INSERT INTO incidentes (id, organization_id, titulo, severidade, status, detectado_em,
                               criado_em, atualizado_em)
       VALUES ('inc_b', 'org_b', 'Beta fora do ar', 'MEDIA', 'ABERTO', ?, ?, ?),
              ('inc_velho', 'org_a', 'Lentidão antiga', 'BAIXA', 'ABERTO', ?, ?, ?)`,
      [AGORA, AGORA, AGORA, antigo, AGORA, AGORA],
    );
    // O estado e a história entram na mesma escrita: o `CHECK` da migração
    // `024` recusa `RESOLVIDO` sem causa raiz, impacto e resolução — inclusive
    // num `INSERT` direto, que é a rede que esta tarefa não contorna.
    c.db.run(
      `UPDATE incidentes
          SET status = 'RESOLVIDO', resolvido_em = ?, causa_raiz = 'x', impacto = 'y',
              resolucao = 'z'
        WHERE id = 'inc_velho'`,
      [antigo],
    );

    const tudo = linhaDoTempo(c.db, c.ctxFlex, filtroDoHistorico({}), T0);
    assert.equal(tudo.empresas, 2);
    // O de 200 dias atrás fica fora do período padrão de 90 dias.
    assert.equal(
      tudo.eventos.some((evento) => evento.id === 'inc_velho'),
      false,
    );
    assert.ok(linhaDoTempo(c.db, c.ctxFlex, filtroDoHistorico({ dias: 'tudo' }), T0).eventos.some(
      (evento) => evento.id === 'inc_velho',
    ));

    const soAlfa = linhaDoTempo(c.db, c.ctxFlex, filtroDoHistorico({ empresa: 'org_a' }), T0);
    assert.equal(soAlfa.empresas, 1);
    assert.ok(soAlfa.eventos.every((evento) => evento.organizationId === 'org_a'));

    const soIncidentes = linhaDoTempo(c.db, c.ctxFlex, filtroDoHistorico({ origem: 'INCIDENTE' }), T0);
    assert.ok(soIncidentes.eventos.every((evento) => evento.origem === 'INCIDENTE'));

    const abertos = linhaDoTempo(
      c.db,
      c.ctxFlex,
      filtroDoHistorico({ abertos: '1', dias: 'tudo' }),
      T0,
    );
    assert.equal(
      abertos.eventos.some((evento) => evento.id === 'inc_velho'),
      false,
      'resolvido não é aberto',
    );

    const busca = linhaDoTempo(c.db, c.ctxFlex, filtroDoHistorico({ busca: 'Beta' }), T0);
    assert.ok(busca.eventos.length > 0);
    assert.ok(busca.eventos.every((evento) => evento.organizationId === 'org_b'));
  });

  it('a busca trata % e _ como texto, não como padrão', () => {
    const c = cenario();
    gravarManutencao(c, { [CAMPO_HISTORICO.titulo]: '100% de CPU no nó' });
    gravarManutencao(c, { [CAMPO_HISTORICO.titulo]: 'Reinício combinado' });

    const comPorcento = linhaDoTempo(c.db, c.ctxFlex, filtroDoHistorico({ busca: '100%' }), T0);
    assert.equal(comPorcento.eventos.length, 1);
    assert.equal(comPorcento.eventos[0]?.titulo, '100% de CPU no nó');

    // `%` é o texto que a pessoa escreveu, não um padrão que ela montou: acha
    // só a janela que tem `%` no título, e não as duas.
    const soPorcento = linhaDoTempo(c.db, c.ctxFlex, filtroDoHistorico({ busca: '%' }), T0);
    assert.equal(soPorcento.eventos.length, 1);
    assert.equal(soPorcento.eventos[0]?.titulo, '100% de CPU no nó');

    // E `_`, que casaria com qualquer caractere, também é literal.
    const sublinhado = linhaDoTempo(c.db, c.ctxFlex, filtroDoHistorico({ busca: '_' }), T0);
    assert.equal(sublinhado.eventos.length, 0);
  });

  it('as empresas e os ambientes do formulário saem com o rótulo da tela', () => {
    const c = cenario();
    const empresas = empresasComInfraestrutura(c.db, c.ctxFlex);
    assert.deepEqual(
      empresas.map((e) => e.id),
      ['org_a', 'org_b'],
    );
    const ambientes = ambientesParaRegistro(c.db, c.ctxFlex);
    assert.deepEqual(
      ambientes.map((a) => `${a.organizationId}:${a.nome}`),
      ['org_a:Produção', 'org_b:Produção Beta'],
    );
  });

  it('toda linha é objeto comum, sem protótipo nulo (defeito D-111)', () => {
    const c = cenario();
    gravarIncidente(c);
    const pagina = linhaDoTempo(c.db, c.ctxFlex, filtroDoHistorico({}), T0);
    for (const evento of pagina.eventos) {
      assert.equal(Object.getPrototypeOf(evento), Object.prototype);
    }
  });
});

// ---------------------------------------------------------------------------
// As três lacunas que a revisão da tarefa apontou
// ---------------------------------------------------------------------------

describe('dinheiro do incidente', () => {
  it('custo negativo é recusado na aplicação, e não pelo CHECK do banco', () => {
    const c = cenario();

    const noRegistro = registrarIncidente(
      c.db,
      c.ctxFlex,
      entradaDoIncidente(formIncidente({ [CAMPO_HISTORICO.custo]: '-10,00' })),
      escritaFlex(c),
      T0,
    );
    assert.equal(noRegistro.ok, false);
    assert.equal(
      noRegistro.ok === false && noRegistro.campos?.[CAMPO_HISTORICO.custo],
      'O valor não pode ser negativo.',
    );
    assert.equal(c.db.one<{ n: number }>('SELECT COUNT(*) AS n FROM incidentes')?.n, 0);

    // E na transição, onde o mesmo campo volta a aparecer.
    const id = gravarIncidente(c);
    const naTransicao = moverIncidente(
      c.db,
      c.ctxFlex,
      entradaDoEstado(
        formEstado({
          [CAMPO_HISTORICO.evento]: id,
          [CAMPO_HISTORICO.estado]: 'EM_ANALISE',
          [CAMPO_HISTORICO.custo]: '-7,50',
        }),
      ),
      escritaFlex(c),
      T0,
    );
    assert.equal(naTransicao.ok, false);
    assert.ok(naTransicao.ok === false && naTransicao.campos?.[CAMPO_HISTORICO.custo]);
    assert.equal(
      c.db.one<{ status: string }>('SELECT status FROM incidentes WHERE id = ?', [id])?.status,
      'ABERTO',
    );
  });

  it('a troca de custo e a reescrita da história entram na trilha com os dois valores', () => {
    const c = cenario();
    const id = gravarIncidente(c, { [CAMPO_HISTORICO.custo]: '500,00' });

    const depois = new Date(T0.getTime() + 600_000);
    const movido = moverIncidente(
      c.db,
      c.ctxFlex,
      entradaDoEstado(
        formEstado({
          [CAMPO_HISTORICO.evento]: id,
          [CAMPO_HISTORICO.estado]: 'EM_ANALISE',
          [CAMPO_HISTORICO.custo]: '9.900,00',
          [CAMPO_HISTORICO.impacto]: 'Revisado: 40 minutos sem pregão, e não 20.',
        }),
      ),
      escritaFlex(c),
      depois,
    );
    assert.ok(movido.ok);

    const custo = c.db.one<{ valor_anterior: string | null; valor_novo: string | null }>(
      `SELECT valor_anterior, valor_novo FROM audit_log
        WHERE entidade_id = ? AND campo = 'custo_centavos'`,
      [id],
    );
    assert.ok(custo, 'a troca de dinheiro tem de ter linha própria na trilha');
    assert.equal(custo?.valor_anterior, '50000');
    assert.equal(custo?.valor_novo, '990000');

    const impacto = c.db.one<{ valor_anterior: string | null; valor_novo: string | null }>(
      `SELECT valor_anterior, valor_novo FROM audit_log
        WHERE entidade_id = ? AND campo = 'impacto'`,
      [id],
    );
    assert.ok(impacto, 'a reescrita do impacto tem de ter linha própria na trilha');
    assert.match(String(impacto?.valor_anterior), /20 minutos/);
    assert.match(String(impacto?.valor_novo), /40 minutos/);
  });

  it('a janela audita as horas reais com o par de valores', () => {
    const c = cenario();
    const id = gravarManutencao(c);
    const depois = new Date(T0.getTime() + 900_000);

    assert.ok(
      moverManutencao(
        c.db,
        c.ctxFlex,
        entradaDoEstado(formEstado({ [CAMPO_HISTORICO.evento]: id, [CAMPO_HISTORICO.estado]: 'EM_ANDAMENTO' })),
        escritaFlex(c),
        depois,
      ).ok,
    );

    const inicio = c.db.one<{ valor_anterior: string | null; valor_novo: string | null }>(
      `SELECT valor_anterior, valor_novo FROM audit_log
        WHERE entidade_id = ? AND campo = 'inicio_real'`,
      [id],
    );
    assert.ok(inicio);
    assert.equal(inicio?.valor_anterior, null);
    assert.equal(inicio?.valor_novo, depois.toISOString());
  });
});

describe('teto da linha do tempo', () => {
  it('o corte de uma origem é anunciado, e não calado', () => {
    const c = cenario();
    const detectado = new Date(T0.getTime() - 3_600_000).toISOString();
    for (let i = 0; i < 201; i += 1) {
      c.db.run(
        `INSERT INTO incidentes (id, organization_id, titulo, severidade, status, detectado_em,
                                 criado_em, atualizado_em)
         VALUES (?, 'org_a', ?, 'BAIXA', 'ABERTO', ?, ?, ?)`,
        [`inc_massa_${i}`, `Falha repetida ${i}`, detectado, AGORA, AGORA],
      );
    }

    const pagina = linhaDoTempo(c.db, c.ctxFlex, filtroDoHistorico({}), T0);
    assert.equal(pagina.eventos.length, 200, 'o teto por origem corta a consulta');
    assert.equal(
      pagina.truncada,
      true,
      'a lista cortada tem de dizer que foi cortada, senão a tela afirma um total que não existe',
    );
    // A contagem por origem fala do que a pessoa vê.
    const incidentes = pagina.porOrigem.find((item) => item.origem === 'INCIDENTE');
    assert.equal(incidentes?.total, pagina.eventos.length);
  });
});
