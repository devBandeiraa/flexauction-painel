/**
 * Consumo medido e comparação de limites (tarefas 6.5 e 6.6; seções 5.6 e 6.7).
 *
 * O que este arquivo afirma:
 *
 *  1. **a condição da seção 5.6 é respeitada**: amostra simulada, amostra
 *     velha, amostra com data no futuro e amostra em unidade diferente da do
 *     contrato **não** viram consumo na tela — só a medição real e recente
 *     aparece, e na ausência dela a tela diz "sem telemetria";
 *  2. **contratado contra provisionado** (6.6): os quatro estados, o resumo do
 *     ambiente e o fato de a comparação não depender de telemetria nenhuma;
 *  3. **a base do percentual é o provisionado**, com o contratado como
 *     substituto, e o excesso é marcado;
 *  4. **guarda própria em cada função** (D-250): usuário de empresa não grava
 *     telemetria, perfil da Flex sem `infra.editar` não grava, perfil sem
 *     `infra.ler` não lê;
 *  5. **isolamento entre empresas** (D-252): a leitura só alcança a empresa do
 *     recorte, o cliente não alcança outra, a equipe da Flex precisa dizer de
 *     qual empresa fala, e gravar amostra em ambiente de outra empresa aborta;
 *  6. **a porta de monitoramento é neutra**: o adaptador de desenvolvimento não
 *     entrega amostra confiável, recusa coletar desligado e valida o que
 *     devolve.
 */
import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { cenarioDuasEmpresas, ctxComPapel, T0, type Cenario } from '../ajuda/cenario.ts';

import { EscopoIncorretoError, PermissaoNegadaError } from '../../lib/auth/rbac.ts';
import { AcessoCruzadoError, SemOrganizacaoError, contextoDoSistema } from '../../lib/tenant/contexto.ts';
import { minhaInfraestrutura } from '../../lib/central/infraestrutura.ts';
import {
  amostraConfiavel,
  calcularUso,
  compararLimite,
  formatarMedida,
  resumoDeConsumo,
  resumoDeLimites,
  VALIDADE_AMOSTRA_HORAS,
} from '../../lib/infraestrutura/consumo-tipos.ts';
import {
  amostrasConfiaveisPorRecurso,
  amostrasRecentesDosRecursos,
  gravarColeta,
  sincronizarTelemetria,
} from '../../lib/infraestrutura/telemetria.ts';
import {
  AmostraInvalidaError,
  MonitoramentoDesligadoError,
  criarPortaMonitoramentoDev,
  definirPortaMonitoramento,
  horaEmUtc,
  validarAmostra,
} from '../../lib/integracoes/monitoramento/index.ts';
import { definirEscritor } from '../../lib/log.ts';

definirEscritor(() => {});

const AGORA = T0.toISOString();
const ctxSistema = contextoDoSistema();

function horasAtras(horas: number): string {
  return new Date(T0.getTime() - horas * 3600 * 1000).toISOString();
}

function criarInfra(c: Cenario, id: string, org: string, modelo = 'FATURADO_FLEX'): void {
  c.db.run(
    `INSERT INTO infrastructures
       (id, organization_id, provedor, responsabilidade_financeira, vigencia_inicio,
        responsavel_nome, criado_em, atualizado_em)
     VALUES (?, ?, 'AWS', ?, '2026-01-01', 'Equipe técnica Flex', ?, ?)`,
    [id, org, modelo, AGORA, AGORA],
  );
}

function criarAmbiente(
  c: Cenario,
  id: string,
  org: string,
  infra: string,
  nome = 'Produção',
  status = 'ATIVO',
): void {
  c.db.run(
    `INSERT INTO environments
       (id, organization_id, infrastructure_id, nome, tipo, status, criado_em, atualizado_em)
     VALUES (?, ?, ?, ?, 'PRODUCAO', ?, ?, ?)`,
    [id, org, infra, nome, status, AGORA, AGORA],
  );
}

function criarRecurso(
  c: Cenario,
  id: string,
  org: string,
  ambiente: string,
  opcoes: {
    rotulo?: string;
    tipo?: string;
    unidade?: string;
    contratada?: number;
    provisionada?: number | null;
    custo?: number | null;
  } = {},
): void {
  c.db.run(
    `INSERT INTO resources
       (id, organization_id, environment_id, tipo, rotulo, unidade,
        quantidade_contratada, quantidade_provisionada, custo_mensal_centavos,
        criado_em, atualizado_em)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    [
      id,
      org,
      ambiente,
      opcoes.tipo ?? 'VCPU',
      opcoes.rotulo ?? 'vCPU',
      opcoes.unidade ?? 'vCPU',
      opcoes.contratada ?? 8,
      opcoes.provisionada === undefined ? null : opcoes.provisionada,
      opcoes.custo ?? null,
      AGORA,
      AGORA,
    ],
  );
}

/** Grava uma amostra direto no banco, no lugar de um provedor contratado. */
function gravarAmostra(
  c: Cenario,
  id: string,
  org: string,
  ambiente: string,
  recurso: string | null,
  opcoes: {
    metrica?: string;
    unidade?: string;
    valorMilesimos?: number;
    coletadoEm?: string;
    real?: boolean;
  } = {},
): void {
  c.db.run(
    `INSERT INTO telemetria_amostras
       (id, organization_id, environment_id, resource_id, metrica, unidade,
        valor_milesimos, coletado_em, fonte, adaptador_real, criado_em)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'provedor-teste', ?, ?)`,
    [
      id,
      org,
      ambiente,
      recurso,
      opcoes.metrica ?? 'VCPU',
      opcoes.unidade ?? 'vCPU',
      opcoes.valorMilesimos ?? 4000,
      opcoes.coletadoEm ?? horasAtras(1),
      opcoes.real === false ? 0 : 1,
      AGORA,
    ],
  );
}

/**
 * Massa: Alfa com um ambiente e três recursos — um provisionado conforme o
 * contrato e medido, um provisionado abaixo e medido acima do limite, e um sem
 * provisionado registrado e sem medição. Beta com um ambiente e um recurso.
 */
function cenario(): Cenario {
  const c = cenarioDuasEmpresas();
  criarInfra(c, 'inf_a', 'org_a');
  criarAmbiente(c, 'env_a', 'org_a', 'inf_a');
  criarRecurso(c, 'res_a1', 'org_a', 'env_a', {
    rotulo: 'vCPU',
    contratada: 8,
    provisionada: 8,
    custo: 45000,
  });
  criarRecurso(c, 'res_a2', 'org_a', 'env_a', {
    rotulo: 'Armazenamento',
    tipo: 'ARMAZENAMENTO',
    unidade: 'GB',
    contratada: 200,
    provisionada: 100,
  });
  criarRecurso(c, 'res_a3', 'org_a', 'env_a', {
    rotulo: 'Tráfego',
    tipo: 'TRAFEGO',
    unidade: 'TB/mês',
    contratada: 3,
    provisionada: null,
  });

  criarInfra(c, 'inf_b', 'org_b', 'CLIENTE_DIRETO');
  criarAmbiente(c, 'env_b', 'org_b', 'inf_b');
  criarRecurso(c, 'res_b1', 'org_b', 'env_b', {
    rotulo: 'RAM',
    tipo: 'RAM',
    unidade: 'GB',
    contratada: 16,
    provisionada: 16,
  });
  return c;
}

// ---------------------------------------------------------------------------
// 1. A condição da seção 5.6
// ---------------------------------------------------------------------------

describe('telemetria só aparece quando é confiável (seção 5.6)', () => {
  test('amostra do adaptador que simula nunca é confiável, mesmo recém-coletada', () => {
    assert.equal(
      amostraConfiavel(
        { valorMilesimos: 4000, coletadoEm: AGORA, adaptadorReal: false },
        T0,
      ),
      false,
    );
  });

  test('amostra real e recente é confiável', () => {
    assert.equal(
      amostraConfiavel(
        { valorMilesimos: 4000, coletadoEm: horasAtras(1), adaptadorReal: true },
        T0,
      ),
      true,
    );
  });

  test('amostra mais velha que a validade deixa de ser consumo atual', () => {
    assert.equal(
      amostraConfiavel(
        {
          valorMilesimos: 4000,
          coletadoEm: horasAtras(VALIDADE_AMOSTRA_HORAS + 1),
          adaptadorReal: true,
        },
        T0,
      ),
      false,
    );
    // Na borda ainda vale: o corte é "até", não "menos que".
    assert.equal(
      amostraConfiavel(
        {
          valorMilesimos: 4000,
          coletadoEm: horasAtras(VALIDADE_AMOSTRA_HORAS),
          adaptadorReal: true,
        },
        T0,
      ),
      true,
    );
  });

  test('amostra com hora no futuro é recusada (relógio da fonte adiantado)', () => {
    assert.equal(
      amostraConfiavel(
        { valorMilesimos: 4000, coletadoEm: horasAtras(-3), adaptadorReal: true },
        T0,
      ),
      false,
    );
  });

  test('hora ilegível é recusada em vez de virar número na tela', () => {
    assert.equal(
      amostraConfiavel({ valorMilesimos: 4000, coletadoEm: 'ontem', adaptadorReal: true }, T0),
      false,
    );
  });

  test('a peneira descarta simulada e velha, e ignora amostra sem recurso', () => {
    const amostras = [
      { ambienteId: 'env_a', recursoId: 'res_a1', metrica: 'VCPU' as const, unidade: 'vCPU', fonte: 'x', valorMilesimos: 4000, coletadoEm: horasAtras(1), adaptadorReal: true },
      { ambienteId: 'env_a', recursoId: 'res_a2', metrica: 'ARMAZENAMENTO' as const, unidade: 'GB', fonte: 'dev', valorMilesimos: 9000, coletadoEm: horasAtras(1), adaptadorReal: false },
      { ambienteId: 'env_a', recursoId: 'res_a3', metrica: 'TRAFEGO' as const, unidade: 'TB/mês', fonte: 'x', valorMilesimos: 1000, coletadoEm: horasAtras(500), adaptadorReal: true },
      { ambienteId: 'env_a', recursoId: null, metrica: 'OUTRO' as const, unidade: 'ms', fonte: 'x', valorMilesimos: 120000, coletadoEm: horasAtras(1), adaptadorReal: true },
    ];
    const mapa = amostrasConfiaveisPorRecurso(amostras, T0);
    assert.deepEqual([...mapa.keys()], ['res_a1']);
  });

  test('na Central, consumo simulado não vira uso e o ambiente diz "sem telemetria"', () => {
    const c = cenario();
    gravarAmostra(c, 'tlm_sim', 'org_a', 'env_a', 'res_a1', { real: false });

    const dados = minhaInfraestrutura(c.db, c.ctxClienteA, T0);
    assert.ok(dados);
    const ambiente = dados.ambientes[0]!;
    assert.deepEqual(
      ambiente.recursos.map((r) => r.uso),
      [null, null, null],
    );
    assert.deepEqual(ambiente.resumoConsumo, { tipo: 'sem_telemetria' });
  });

  test('na Central, medição real e recente vira uso, e o resumo fica parcial', () => {
    const c = cenario();
    // 6 de 8 vCPU, provisionado igual ao contratado: 75%.
    gravarAmostra(c, 'tlm_a1', 'org_a', 'env_a', 'res_a1', { valorMilesimos: 6000 });

    const dados = minhaInfraestrutura(c.db, c.ctxClienteA, T0);
    const ambiente = dados!.ambientes[0]!;
    const vcpu = ambiente.recursos.find((r) => r.rotulo === 'vCPU')!;

    assert.ok(vcpu.uso);
    assert.equal(vcpu.uso.valor, '6 vCPU');
    assert.equal(vcpu.uso.percentual, 75);
    assert.equal(vcpu.uso.base, 'PROVISIONADO');
    assert.equal(vcpu.uso.excede, false);
    assert.equal(vcpu.uso.medidoEm.includes('/'), true);
    assert.deepEqual(ambiente.resumoConsumo, { tipo: 'parcial', medidos: 1, total: 3 });
  });

  test('amostra em unidade diferente da do contrato não vira percentual', () => {
    const c = cenario();
    // O contrato fala em GB; a fonte devolveu MB. 90 000 MB não são 90 GB.
    gravarAmostra(c, 'tlm_mb', 'org_a', 'env_a', 'res_a2', {
      metrica: 'ARMAZENAMENTO',
      unidade: 'MB',
      valorMilesimos: 90_000_000,
    });

    const dados = minhaInfraestrutura(c.db, c.ctxClienteA, T0);
    const armazenamento = dados!.ambientes[0]!.recursos.find(
      (r) => r.rotulo === 'Armazenamento',
    )!;
    assert.equal(armazenamento.uso, null);
  });

  test('duas métricas do mesmo recurso no mesmo instante não se anulam', () => {
    const c = cenario();
    gravarAmostra(c, 'tlm_m1', 'org_a', 'env_a', 'res_a1', {
      metrica: 'VCPU',
      unidade: 'vCPU',
      valorMilesimos: 6000,
      coletadoEm: horasAtras(1),
    });
    gravarAmostra(c, 'tlm_m2', 'org_a', 'env_a', 'res_a1', {
      metrica: 'OUTRO',
      unidade: 'vCPU',
      valorMilesimos: 1000,
      coletadoEm: horasAtras(1),
    });
    const amostras = amostrasRecentesDosRecursos(c.db, c.ctxClienteA, ['env_a']);
    assert.equal(amostras.length, 2);
  });

  test('a leitura usa a amostra mais recente de cada recurso', () => {
    const c = cenario();
    gravarAmostra(c, 'tlm_velha', 'org_a', 'env_a', 'res_a1', {
      valorMilesimos: 2000,
      coletadoEm: horasAtras(10),
    });
    gravarAmostra(c, 'tlm_nova', 'org_a', 'env_a', 'res_a1', {
      valorMilesimos: 7000,
      coletadoEm: horasAtras(1),
    });

    const dados = minhaInfraestrutura(c.db, c.ctxClienteA, T0);
    const vcpu = dados!.ambientes[0]!.recursos.find((r) => r.rotulo === 'vCPU')!;
    assert.equal(vcpu.uso?.valor, '7 vCPU');
  });

  test('consumo acima do limite em vigor é marcado como excesso', () => {
    const c = cenario();
    // 150 GB medidos num recurso provisionado com 100 GB: 150%.
    gravarAmostra(c, 'tlm_cheio', 'org_a', 'env_a', 'res_a2', {
      metrica: 'ARMAZENAMENTO',
      unidade: 'GB',
      valorMilesimos: 150_000,
    });

    const dados = minhaInfraestrutura(c.db, c.ctxClienteA, T0);
    const armazenamento = dados!.ambientes[0]!.recursos.find(
      (r) => r.rotulo === 'Armazenamento',
    )!;
    assert.equal(armazenamento.uso?.percentual, 150);
    assert.equal(armazenamento.uso?.excede, true);
  });
});

// ---------------------------------------------------------------------------
// 2. Contratado contra provisionado
// ---------------------------------------------------------------------------

describe('comparação entre contratado e provisionado (tarefa 6.6)', () => {
  test('os quatro estados', () => {
    assert.equal(compararLimite(8, 8), 'CONFORME');
    assert.equal(compararLimite(8, 4), 'ABAIXO');
    assert.equal(compararLimite(8, 12), 'ACIMA');
    assert.equal(compararLimite(8, null), 'SEM_PROVISIONADO');
  });

  test('provisionado zero é "abaixo", não "não informado"', () => {
    // Zero é um fato registrado: o ambiente existe e nada foi provisionado.
    assert.equal(compararLimite(8, 0), 'ABAIXO');
  });

  test('o resumo do ambiente nomeia o que está fora', () => {
    assert.deepEqual(resumoDeLimites([]), { tipo: 'sem_recursos' });
    assert.deepEqual(
      resumoDeLimites([{ comparacao: 'SEM_PROVISIONADO' }, { comparacao: 'SEM_PROVISIONADO' }]),
      { tipo: 'sem_provisionado' },
    );
    assert.deepEqual(resumoDeLimites([{ comparacao: 'CONFORME' }]), { tipo: 'conforme' });
    assert.deepEqual(
      resumoDeLimites([
        { comparacao: 'CONFORME' },
        { comparacao: 'ABAIXO' },
        { comparacao: 'ACIMA' },
        { comparacao: 'SEM_PROVISIONADO' },
      ]),
      { tipo: 'divergente', abaixo: 1, acima: 1, semProvisionado: 1 },
    );
  });

  test('a comparação chega à Central sem depender de telemetria', () => {
    const c = cenario();
    const dados = minhaInfraestrutura(c.db, c.ctxClienteA, T0);
    const ambiente = dados!.ambientes[0]!;

    assert.deepEqual(
      ambiente.recursos.map((r) => [r.rotulo, r.comparacao, r.provisionado]),
      [
        ['Armazenamento', 'ABAIXO', '100 GB'],
        ['Tráfego', 'SEM_PROVISIONADO', null],
        ['vCPU', 'CONFORME', '8 vCPU'],
      ],
    );
    assert.deepEqual(ambiente.resumoLimites, {
      tipo: 'divergente',
      abaixo: 1,
      acima: 0,
      semProvisionado: 1,
    });
    // Nenhum uso: não há amostra nenhuma, e a comparação continua de pé.
    assert.deepEqual(ambiente.resumoConsumo, { tipo: 'sem_telemetria' });
  });
});

// ---------------------------------------------------------------------------
// 3. A conta do uso
// ---------------------------------------------------------------------------

describe('a base do percentual e o texto do número', () => {
  test('a base é o provisionado quando ele existe', () => {
    const uso = calcularUso(
      { valorMilesimos: 90_000, unidade: 'GB', coletadoEm: AGORA },
      { quantidadeContratada: 200, quantidadeProvisionada: 100 },
    );
    assert.equal(uso.percentual, 90);
    assert.equal(uso.base, 'PROVISIONADO');
  });

  test('sem provisionado registrado, a base é o contratado, e a tela sabe qual é', () => {
    const uso = calcularUso(
      { valorMilesimos: 90_000, unidade: 'GB', coletadoEm: AGORA },
      { quantidadeContratada: 200, quantidadeProvisionada: null },
    );
    assert.equal(uso.percentual, 45);
    assert.equal(uso.base, 'CONTRATADO');
  });

  test('provisionado zero é limite em vigor: sem percentual, e nunca "% do contratado"', () => {
    // Registrar zero é dizer "nada está de pé", não "não sei". Dividir pelo
    // contratado escreveria "Provisionado: 0" ao lado de "50% do contratado".
    const uso = calcularUso(
      { valorMilesimos: 4000, unidade: 'vCPU', coletadoEm: AGORA },
      { quantidadeContratada: 8, quantidadeProvisionada: 0 },
    );
    assert.equal(uso.percentual, null);
    assert.equal(uso.base, 'PROVISIONADO');
    assert.equal(uso.valor, '4 vCPU');
  });

  test('o excesso vem da medição, não do percentual arredondado', () => {
    // 8,04 de 8 vCPU arredonda para 100% e mesmo assim passou do limite.
    const uso = calcularUso(
      { valorMilesimos: 8040, unidade: 'vCPU', coletadoEm: AGORA },
      { quantidadeContratada: 8, quantidadeProvisionada: 8 },
    );
    assert.equal(uso.percentual, 100);
    assert.equal(uso.excede, true);
  });

  test('medida com fração ganha uma casa, inteira não ganha nenhuma', () => {
    assert.equal(formatarMedida(3500, 'GB'), '3,5 GB');
    assert.equal(formatarMedida(4000, 'vCPU'), '4 vCPU');
    assert.equal(formatarMedida(1_500_000, 'GB'), '1.500 GB');
  });

  test('o resumo de consumo conta medidos e total', () => {
    assert.deepEqual(resumoDeConsumo([]), { tipo: 'sem_recursos' });
    assert.deepEqual(resumoDeConsumo([{ uso: null }]), { tipo: 'sem_telemetria' });
    const uso = calcularUso(
      { valorMilesimos: 1000, unidade: 'vCPU', coletadoEm: AGORA },
      { quantidadeContratada: 2, quantidadeProvisionada: 2 },
    );
    assert.deepEqual(resumoDeConsumo([{ uso }, { uso: null }]), {
      tipo: 'parcial',
      medidos: 1,
      total: 2,
    });
    assert.deepEqual(resumoDeConsumo([{ uso }]), { tipo: 'completo', total: 1 });
  });
});

// ---------------------------------------------------------------------------
// 4. Guardas
// ---------------------------------------------------------------------------

describe('guarda própria em cada função (D-250)', () => {
  const coleta = (ambienteId: string, recursoId: string | null) => ({
    adaptador: 'provedor-teste',
    confiavel: true,
    amostras: [
      {
        ambienteId,
        recursoId,
        metrica: 'VCPU' as const,
        unidade: 'vCPU',
        valorMilesimos: 5000,
        coletadoEm: horasAtras(1),
      },
    ],
  });

  test('usuário de empresa não grava telemetria da própria empresa', () => {
    const c = cenario();
    assert.throws(
      () => gravarColeta(c.db, c.ctxClienteA, 'org_a', coleta('env_a', 'res_a1'), T0),
      EscopoIncorretoError,
    );
  });

  test('perfil da Flex sem infra.editar não grava', () => {
    const c = cenario();
    const comercial = ctxComPapel(c.db, 'COMERCIAL');
    assert.throws(
      () => gravarColeta(c.db, comercial, 'org_a', coleta('env_a', 'res_a1'), T0),
      PermissaoNegadaError,
    );
  });

  test('o contexto do próprio sistema grava, e a marca de confiabilidade vem da coleta', () => {
    const c = cenario();
    const r = gravarColeta(c.db, ctxSistema, 'org_a', coleta('env_a', 'res_a1'), T0);
    assert.deepEqual(r, { gravadas: 1, repetidas: 0 });

    const linha = c.db.one<{ adaptador_real: number; fonte: string }>(
      'SELECT adaptador_real, fonte FROM telemetria_amostras WHERE organization_id = ?',
      ['org_a'],
    );
    assert.equal(linha?.adaptador_real, 1);
    assert.equal(linha?.fonte, 'provedor-teste');
  });

  test('coleta simulada grava marcada como simulada, e não chega à Central', () => {
    const c = cenario();
    gravarColeta(
      c.db,
      ctxSistema,
      'org_a',
      { ...coleta('env_a', 'res_a1'), adaptador: 'dev', confiavel: false },
      T0,
    );
    const linha = c.db.one<{ adaptador_real: number }>(
      'SELECT adaptador_real FROM telemetria_amostras WHERE organization_id = ?',
      ['org_a'],
    );
    assert.equal(linha?.adaptador_real, 0);

    const dados = minhaInfraestrutura(c.db, c.ctxClienteA, T0);
    assert.deepEqual(dados!.ambientes[0]!.resumoConsumo, { tipo: 'sem_telemetria' });
  });

  test('a mesma amostra duas vezes conta como uma', () => {
    const c = cenario();
    gravarColeta(c.db, ctxSistema, 'org_a', coleta('env_a', 'res_a1'), T0);
    const segunda = gravarColeta(c.db, ctxSistema, 'org_a', coleta('env_a', 'res_a1'), T0);
    assert.deepEqual(segunda, { gravadas: 0, repetidas: 1 });
  });

  test('perfil da empresa sem infra.ler não lê telemetria', () => {
    const c = cenario();
    const financeiro = ctxComPapel(c.db, 'CLIENTE_FINANCEIRO');
    assert.throws(
      () => amostrasRecentesDosRecursos(c.db, financeiro, ['env_a']),
      PermissaoNegadaError,
    );
  });
});

// ---------------------------------------------------------------------------
// 5. Isolamento entre empresas
// ---------------------------------------------------------------------------

describe('isolamento entre empresas (D-252)', () => {
  test('o cliente não alcança telemetria de outra empresa, nem pedindo o ambiente dela', () => {
    const c = cenario();
    gravarAmostra(c, 'tlm_b', 'org_b', 'env_b', 'res_b1', {
      metrica: 'RAM',
      unidade: 'GB',
      valorMilesimos: 8000,
    });

    // Pedindo o ambiente da outra empresa pelo id: a consulta recorta pela
    // organização da sessão e não encontra nada.
    assert.deepEqual(amostrasRecentesDosRecursos(c.db, c.ctxClienteA, ['env_b']), []);
    // Pedindo a organização da outra empresa: acesso cruzado, erro.
    assert.throws(
      () => amostrasRecentesDosRecursos(c.db, c.ctxClienteA, ['env_b'], 'org_b'),
      AcessoCruzadoError,
    );
  });

  test('a equipe da Flex precisa dizer de qual empresa fala', () => {
    const c = cenario();
    assert.throws(
      () => amostrasRecentesDosRecursos(c.db, c.ctxFlex, ['env_a']),
      SemOrganizacaoError,
    );
    assert.deepEqual(amostrasRecentesDosRecursos(c.db, c.ctxFlex, ['env_a'], 'org_a'), []);
  });

  test('gravar amostra em ambiente de outra empresa é recusado', () => {
    const c = cenario();
    assert.throws(
      () =>
        gravarColeta(
          c.db,
          ctxSistema,
          'org_a',
          {
            adaptador: 'provedor-teste',
            confiavel: true,
            amostras: [
              {
                ambienteId: 'env_b',
                recursoId: null,
                metrica: 'VCPU',
                unidade: 'vCPU',
                valorMilesimos: 1000,
                coletadoEm: horasAtras(1),
              },
            ],
          },
          T0,
        ),
      /não é desta empresa/,
    );
    const n = c.db.one<{ n: number }>('SELECT COUNT(*) AS n FROM telemetria_amostras');
    assert.equal(Number(n?.n), 0);
  });

  test('o banco recusa amostra que aponta para recurso de outro ambiente', () => {
    const c = cenario();
    criarAmbiente(c, 'env_a2', 'org_a', 'inf_a', 'Homologação');
    assert.throws(
      () =>
        gravarAmostra(c, 'tlm_cruzada', 'org_a', 'env_a2', 'res_a1'),
      /outro ambiente/,
    );
  });

  test('a Central de uma empresa não mostra consumo da outra', () => {
    const c = cenario();
    gravarAmostra(c, 'tlm_b2', 'org_b', 'env_b', 'res_b1', {
      metrica: 'RAM',
      unidade: 'GB',
      valorMilesimos: 8000,
    });
    const dados = minhaInfraestrutura(c.db, c.ctxClienteA, T0);
    assert.deepEqual(dados!.ambientes[0]!.resumoConsumo, { tipo: 'sem_telemetria' });
  });
});

// ---------------------------------------------------------------------------
// 6. A porta neutra de monitoramento
// ---------------------------------------------------------------------------

describe('porta neutra de monitoramento (seção 9)', () => {
  test('o adaptador de desenvolvimento nasce desligado e recusa coletar', async () => {
    const porta = criarPortaMonitoramentoDev();
    assert.equal(porta.ativo, false);
    assert.equal(porta.realizaOperacaoReal, false);
    await assert.rejects(() => porta.coletar([]), MonitoramentoDesligadoError);
  });

  test('ligado, ele devolve amostra marcada como simulada', async () => {
    const porta = criarPortaMonitoramentoDev({ ativo: true, agora: () => T0 });
    const coleta = await porta.coletar([
      {
        id: 'env_a',
        instanciaIdentificador: null,
        provedor: 'AWS',
        regiao: 'sa-east-1',
        recursos: [{ id: 'res_a1', metrica: 'VCPU', unidade: 'vCPU', quantidadeContratada: 8 }],
      },
    ]);
    assert.equal(coleta.confiavel, false);
    assert.equal(coleta.adaptador, 'dev');
    assert.equal(coleta.amostras.length, 1);
    assert.equal(coleta.amostras[0]!.coletadoEm, AGORA);
  });

  test('a porta valida o que recebe antes de virar linha no banco', () => {
    const base = {
      ambienteId: 'env_a',
      recursoId: null,
      metrica: 'VCPU' as const,
      unidade: 'vCPU',
      valorMilesimos: 1000,
      coletadoEm: AGORA,
    };
    assert.throws(() => validarAmostra({ ...base, valorMilesimos: -1 }), AmostraInvalidaError);
    assert.throws(() => validarAmostra({ ...base, valorMilesimos: 1.5 }), AmostraInvalidaError);
    assert.throws(() => validarAmostra({ ...base, ambienteId: '  ' }), AmostraInvalidaError);
    assert.throws(() => validarAmostra({ ...base, unidade: '' }), AmostraInvalidaError);
    assert.throws(() => validarAmostra({ ...base, coletadoEm: 'ontem' }), AmostraInvalidaError);
    // Hora com fuso local é recusada: `coletado_em` é comparado como texto na
    // consulta que escolhe a amostra mais recente, e "2026-11-25T09:00-03:00"
    // ordenaria **depois** de "2026-11-25T11:00Z", que é mais nova.
    assert.throws(
      () => validarAmostra({ ...base, coletadoEm: '2026-11-25T09:00:00-03:00' }),
      AmostraInvalidaError,
    );
    assert.equal(horaEmUtc('2026-11-25T09:00:00-03:00'), '2026-11-25T12:00:00.000Z');
    assert.doesNotThrow(() => validarAmostra(base));
  });

  test('a sincronização desligada não é falha: devolve nulo e não grava nada', async () => {
    const c = cenario();
    definirPortaMonitoramento(criarPortaMonitoramentoDev({ ativo: false }));
    try {
      const r = await sincronizarTelemetria(c.db, ctxSistema, 'org_a', T0);
      assert.equal(r, null);
      const n = c.db.one<{ n: number }>('SELECT COUNT(*) AS n FROM telemetria_amostras');
      assert.equal(Number(n?.n), 0);
    } finally {
      definirPortaMonitoramento(null);
    }
  });

  test('ligada, a sincronização grava a coleta da empresa pedida, e só dela', async () => {
    const c = cenario();
    definirPortaMonitoramento(criarPortaMonitoramentoDev({ ativo: true, agora: () => T0 }));
    try {
      const r = await sincronizarTelemetria(c.db, ctxSistema, 'org_a', T0);
      assert.ok(r);
      assert.equal(r.confiavel, false);
      assert.equal(r.gravadas, 3);

      const empresas = c.db.query<{ organization_id: string }>(
        'SELECT DISTINCT organization_id FROM telemetria_amostras',
      );
      assert.deepEqual(
        empresas.map((e) => e.organization_id),
        ['org_a'],
      );
      // Simulada: a Central continua dizendo que não há telemetria.
      const dados = minhaInfraestrutura(c.db, c.ctxClienteA, T0);
      assert.deepEqual(dados!.ambientes[0]!.resumoConsumo, { tipo: 'sem_telemetria' });
    } finally {
      definirPortaMonitoramento(null);
    }
  });

  test('ambiente desativado não é consultado', async () => {
    const c = cenario();
    c.db.run("UPDATE environments SET status = 'DESATIVADO' WHERE id = ?", ['env_a']);
    definirPortaMonitoramento(criarPortaMonitoramentoDev({ ativo: true, agora: () => T0 }));
    try {
      const r = await sincronizarTelemetria(c.db, ctxSistema, 'org_a', T0);
      assert.equal(r?.gravadas, 0);
    } finally {
      definirPortaMonitoramento(null);
    }
  });
});
