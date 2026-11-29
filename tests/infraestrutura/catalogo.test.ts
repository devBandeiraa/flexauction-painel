/**
 * Catálogo de upgrade e simulação de preço (tarefa 6.7; seções 5.6 e 6.7).
 *
 * O que este arquivo afirma:
 *
 *  1. **a aritmética do rateio está certa**: dia 1º cobra o mês inteiro, o
 *     último dia cobra um dia, fevereiro conhece o bissexto, o arredondamento
 *     é meio-para-cima em centavos e nenhum proporcional passa do valor
 *     mensal cheio;
 *  2. **a simulação não inventa preço**: opção sem preço de tabela sai como
 *     `SOB_CONSULTA`, nunca como R$ 0,00 — e preço zero, que é decisão humana
 *     de cortesia, continua sendo R$ 0,00;
 *  3. **a Flex não cobra o que não fatura** (seção 5.6): no modelo
 *     `CLIENTE_DIRETO` a simulação não traz valor nenhum, nem na função pura,
 *     nem na leitura da Central, e a guarda `exigirCobrancaPelaFlex` está no
 *     caminho;
 *  4. **o rateio só sai quando há ciclo mensal**: sem assinatura cobrando, e
 *     em ciclo trimestral, a simulação diz o motivo em vez de dividir por um
 *     mês que não é o ciclo;
 *  5. **a quantidade que vem da URL é validada**: zero, fração, negativo,
 *     texto e acima do teto da opção não viram preço;
 *  6. **guarda própria em cada função** (D-250): sem `infra.ler` ninguém lê o
 *     catálogo nem simula, e na Central o escopo `CLIENTE` é exigido antes da
 *     permissão;
 *  7. **isolamento entre empresas** (D-252): o modelo e o ciclo saem da
 *     empresa do recorte, o cliente não alcança outra empresa, e a Flex tem de
 *     dizer de qual empresa fala.
 */
import { test, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { cenarioDuasEmpresas, ctxComPapel, T0, type Cenario } from '../ajuda/cenario.ts';
import { comContratoVigente } from '../ajuda/contrato-ativo.ts';
import { criarArmazenamentoLocal } from '../../lib/integracoes/armazenamento/index.ts';
import { EscopoIncorretoError, PermissaoNegadaError } from '../../lib/auth/rbac.ts';
import {
  AcessoCruzadoError,
  SemOrganizacaoError,
  contextoDoSistema,
} from '../../lib/tenant/contexto.ts';
import {
  catalogoDeUpgrade,
  cicloVigente,
  modeloVigente,
  opcaoPorCodigo,
  simularParaEmpresa,
  OpcaoDesconhecidaError,
  SemConfiguracaoError,
} from '../../lib/infraestrutura/catalogo.ts';
import {
  entregaDaOpcao,
  proporcionalDoMes,
  simularUpgrade,
  unidadesDaEntrada,
  UnidadesInvalidasError,
  type OpcaoDeUpgrade,
} from '../../lib/infraestrutura/catalogo-tipos.ts';
import {
  CobrancaDaFlexIndevidaError,
  exigirCobrancaPelaFlex,
} from '../../lib/infraestrutura/responsabilidade-tipos.ts';
import { minhaExpansao } from '../../lib/central/expansao.ts';
import { definirEscritor } from '../../lib/log.ts';

definirEscritor(() => {});

const AGORA = T0.toISOString();
const ctxSistema = contextoDoSistema();

/** Pasta temporária do PDF que a formalização do contrato gera. */
const armazenamento = criarArmazenamentoLocal({
  raiz: mkdtempSync(join(tmpdir(), 'flex-catalogo-')),
});

function criarInfra(c: Cenario, id: string, org: string, modelo = 'FATURADO_FLEX'): void {
  c.db.run(
    `INSERT INTO infrastructures
       (id, organization_id, provedor, responsabilidade_financeira, vigencia_inicio,
        criado_em, atualizado_em)
     VALUES (?, ?, 'AWS', ?, '2026-01-01', ?, ?)`,
    [id, org, modelo, AGORA, AGORA],
  );
}

/** Põe preço de tabela numa opção do catálogo, que a migração deixa sem preço. */
function precificar(
  c: Cenario,
  codigo: string,
  mensalCentavos: number | null,
  unicoCentavos: number | null = null,
): void {
  c.db.run(
    `UPDATE upgrade_opcoes
        SET preco_mensal_centavos = ?, preco_unico_centavos = ?, atualizado_em = ?
      WHERE codigo = ?`,
    [mensalCentavos, unicoCentavos, AGORA, codigo],
  );
}

/** Uma assinatura que cobra, com a periodicidade e a mensalidade pedidas. */
async function comAssinatura(
  c: Cenario,
  opcoes: {
    organizacao?: string;
    periodicidade?: 'MENSAL' | 'TRIMESTRAL' | 'ANUAL';
    valorMensalCentavos?: number;
    status?: 'ATIVA' | 'SUSPENSA';
    id?: string;
    codigo?: string;
    /** Segunda contratação viva na mesma empresa: mesmo lead, outro relógio. */
    base?: Date;
  } = {},
): Promise<void> {
  const organizacao = opcoes.organizacao ?? 'org_a';
  const { contratoId, versaoId } = await comContratoVigente(c, armazenamento, {
    organizacao,
    base: opcoes.base,
  });
  const id = opcoes.id ?? `sub_cat_${organizacao}`;
  const iso = AGORA;
  c.db.run(
    `INSERT INTO subscriptions (id, organization_id, contrato_id, contrato_versao_id, codigo,
                                status, status_em, periodicidade, dia_vencimento,
                                valor_mensal_centavos, inicio_em, proxima_competencia,
                                criado_em, atualizado_em)
     VALUES (?, ?, ?, ?, ?, 'PENDENTE', ?, ?, 10, ?, '2026-11-01', NULL, ?, ?)`,
    [
      id,
      organizacao,
      contratoId,
      versaoId,
      opcoes.codigo ?? `ASS-CAT-${organizacao}`,
      iso,
      opcoes.periodicidade ?? 'MENSAL',
      opcoes.valorMensalCentavos ?? 250_000,
      iso,
      iso,
    ],
  );
  const depois = new Date(T0.getTime() + 1000).toISOString();
  if ((opcoes.status ?? 'ATIVA') === 'ATIVA') {
    c.db.run(
      `UPDATE subscriptions SET status = 'ATIVA', status_em = ?, proxima_competencia = '2026-12',
              atualizado_em = ? WHERE id = ?`,
      [depois, iso, id],
    );
  } else {
    // PENDENTE não vai direto a SUSPENSA (o gatilho de transição recusa): o
    // caminho real passa por ATIVA, e o teste segue o caminho real.
    c.db.run(
      `UPDATE subscriptions SET status = 'ATIVA', status_em = ?, proxima_competencia = '2026-12',
              atualizado_em = ? WHERE id = ?`,
      [depois, iso, id],
    );
    const maisTarde = new Date(T0.getTime() + 2000).toISOString();
    c.db.run(
      `UPDATE subscriptions SET status = 'SUSPENSA', status_em = ?, suspenso_em = ?,
              proxima_competencia = NULL, atualizado_em = ? WHERE id = ?`,
      [maisTarde, maisTarde, iso, id],
    );
  }
}

/** Uma opção de catálogo em memória, para os casos da aritmética pura. */
function opcaoFalsa(ajustes: Partial<OpcaoDeUpgrade> = {}): OpcaoDeUpgrade {
  return {
    id: 'upo_teste',
    codigo: 'teste',
    nome: 'Mais CPU',
    descricao: 'Capacidade de processamento.',
    categoria: 'RECURSO',
    unidade: 'vCPU',
    quantidadeIncremento: 2,
    quantidadeMaxima: 16,
    precoMensalCentavos: 30_000,
    precoUnicoCentavos: null,
    riscoIndisponibilidade: false,
    observacaoTecnica: null,
    ...ajustes,
  };
}

// ---------------------------------------------------------------------------
// 1. A aritmética do rateio
// ---------------------------------------------------------------------------

describe('proporcional do mês', () => {
  it('mudança no dia 1º cobra o mês inteiro', () => {
    const p = proporcionalDoMes(30_000, '2026-11-01');
    assert.deepEqual(p, {
      competencia: '2026-11',
      diasCobrados: 30,
      diasDoMes: 30,
      centavos: 30_000,
    });
  });

  it('mudança no último dia cobra um dia, e conta o próprio dia', () => {
    const p = proporcionalDoMes(30_000, '2026-11-30');
    assert.equal(p.diasCobrados, 1);
    assert.equal(p.centavos, 1_000);
  });

  it('fevereiro bissexto rateia sobre 29 dias', () => {
    const p = proporcionalDoMes(29_000, '2028-02-15');
    assert.equal(p.diasDoMes, 29);
    assert.equal(p.diasCobrados, 15);
    assert.equal(p.centavos, 15_000);
  });

  it('fevereiro comum rateia sobre 28 dias', () => {
    assert.equal(proporcionalDoMes(28_000, '2026-02-01').diasDoMes, 28);
  });

  it('arredonda em centavo inteiro, sem fração', () => {
    const p = proporcionalDoMes(10_000, '2026-11-11');
    // 20 de 30 dias de R$ 100,00 = R$ 66,666... -> 6667 centavos.
    assert.equal(p.diasCobrados, 20);
    assert.equal(p.centavos, 6_667);
    assert.ok(Number.isInteger(p.centavos));
  });

  it('nunca passa do valor mensal cheio', () => {
    for (const dia of ['01', '02', '15', '28', '31']) {
      const p = proporcionalDoMes(12_345, `2026-12-${dia}`);
      assert.ok(p.centavos <= 12_345, `dia ${dia} passou do mensal`);
    }
  });

  it('dia além do fim do mês é tratado como o último dia, não como mês seguinte', () => {
    const p = proporcionalDoMes(30_000, '2026-11-31');
    assert.equal(p.competencia, '2026-11');
    assert.equal(p.diasCobrados, 1);
  });
});

describe('quantidade que vem da URL', () => {
  it('aceita inteiro dentro do teto', () => {
    assert.equal(unidadesDaEntrada('3', 16), 3);
    assert.equal(unidadesDaEntrada(1, 16), 1);
  });

  it('recusa zero, negativo, fração, texto, vazio e acima do teto', () => {
    for (const entrada of ['0', '-2', '1.5', 'três', '', ' ', '17', '1e3', null, undefined]) {
      assert.equal(unidadesDaEntrada(entrada, 16), null, `aceitou ${String(entrada)}`);
    }
  });
});

// ---------------------------------------------------------------------------
// 2 e 3. Preço ausente, preço zero e o modelo do provedor
// ---------------------------------------------------------------------------

describe('simulação pura', () => {
  it('opção sem preço de tabela é SOB_CONSULTA, não R$ 0,00', () => {
    const s = simularUpgrade({
      opcao: opcaoFalsa({ precoMensalCentavos: null, precoUnicoCentavos: null }),
      unidades: 2,
      modelo: 'FATURADO_FLEX',
      ciclo: { periodicidade: 'MENSAL', diaVencimento: 10, valorMensalCentavos: 100_000 },
      efetivacao: '2026-11-15',
    });
    assert.equal(s.tipo, 'SOB_CONSULTA');
    assert.equal(s.quantidadeTotal, 4);
  });

  it('preço zero é preço: calcula, e sem proporcional a ratear', () => {
    const s = simularUpgrade({
      opcao: opcaoFalsa({ precoMensalCentavos: 0 }),
      unidades: 1,
      modelo: 'FATURADO_FLEX',
      ciclo: { periodicidade: 'MENSAL', diaVencimento: 10, valorMensalCentavos: 100_000 },
      efetivacao: '2026-11-15',
    });
    assert.equal(s.tipo, 'CALCULADA');
    if (s.tipo !== 'CALCULADA') return;
    assert.equal(s.acrescimoMensalCentavos, 0);
    assert.equal(s.proporcional, null);
    assert.equal(s.motivoSemProporcional, null);
    assert.equal(s.mensalidadeNovaCentavos, 100_000);
  });

  it('no modelo do provedor não há valor nenhum', () => {
    const s = simularUpgrade({
      opcao: opcaoFalsa(),
      unidades: 4,
      modelo: 'CLIENTE_DIRETO',
      ciclo: { periodicidade: 'MENSAL', diaVencimento: 10, valorMensalCentavos: 100_000 },
      efetivacao: '2026-11-15',
    });
    assert.equal(s.tipo, 'SEM_COBRANCA_DA_FLEX');
    assert.equal(JSON.stringify(s).includes('acrescimo'), false);
  });

  it('multiplica o preço pelas unidades e soma à mensalidade de hoje', () => {
    const s = simularUpgrade({
      opcao: opcaoFalsa({ precoMensalCentavos: 30_000, precoUnicoCentavos: 15_000 }),
      unidades: 3,
      modelo: 'FATURADO_FLEX',
      ciclo: { periodicidade: 'MENSAL', diaVencimento: 10, valorMensalCentavos: 250_000 },
      efetivacao: '2026-11-16',
    });
    assert.equal(s.tipo, 'CALCULADA');
    if (s.tipo !== 'CALCULADA') return;
    assert.equal(s.acrescimoMensalCentavos, 90_000);
    assert.equal(s.custoUnicoCentavos, 45_000);
    assert.equal(s.mensalidadeAtualCentavos, 250_000);
    assert.equal(s.mensalidadeNovaCentavos, 340_000);
    assert.equal(s.proporcional?.diasCobrados, 15);
    assert.equal(s.proporcional?.centavos, 45_000);
    assert.equal(s.primeiraCompetenciaCheia, '2026-12');
  });

  it('a primeira competência cheia atravessa a virada do ano', () => {
    const s = simularUpgrade({
      opcao: opcaoFalsa(),
      unidades: 1,
      modelo: 'FATURADO_FLEX',
      ciclo: { periodicidade: 'MENSAL', diaVencimento: 10, valorMensalCentavos: 1 },
      efetivacao: '2026-12-20',
    });
    assert.equal(s.tipo === 'CALCULADA' && s.primeiraCompetenciaCheia, '2027-01');
  });

  it('sem ciclo e em ciclo não mensal, diz o motivo em vez de ratear', () => {
    const semCiclo = simularUpgrade({
      opcao: opcaoFalsa(),
      unidades: 1,
      modelo: 'FATURADO_FLEX',
      ciclo: null,
      efetivacao: '2026-11-15',
    });
    assert.equal(semCiclo.tipo === 'CALCULADA' && semCiclo.motivoSemProporcional, 'SEM_CICLO');
    assert.equal(semCiclo.tipo === 'CALCULADA' && semCiclo.proporcional, null);
    assert.equal(semCiclo.tipo === 'CALCULADA' && semCiclo.mensalidadeNovaCentavos, null);

    const trimestral = simularUpgrade({
      opcao: opcaoFalsa(),
      unidades: 1,
      modelo: 'FATURADO_FLEX',
      ciclo: { periodicidade: 'TRIMESTRAL', diaVencimento: 10, valorMensalCentavos: 100_000 },
      efetivacao: '2026-11-15',
    });
    assert.equal(
      trimestral.tipo === 'CALCULADA' && trimestral.motivoSemProporcional,
      'CICLO_NAO_MENSAL',
    );
    assert.equal(trimestral.tipo === 'CALCULADA' && trimestral.proporcional, null);
  });

  it('recusa quantidade fora do teto da opção', () => {
    for (const unidades of [0, -1, 1.5, 17]) {
      assert.throws(
        () =>
          simularUpgrade({
            opcao: opcaoFalsa({ quantidadeMaxima: 16 }),
            unidades,
            modelo: 'FATURADO_FLEX',
            ciclo: null,
            efetivacao: '2026-11-15',
          }),
        UnidadesInvalidasError,
      );
    }
  });

  it('a guarda de cobrança da tarefa 6.2 recusa o modelo do provedor', () => {
    assert.throws(() => exigirCobrancaPelaFlex('CLIENTE_DIRETO'), CobrancaDaFlexIndevidaError);
    assert.doesNotThrow(() => exigirCobrancaPelaFlex('FATURADO_FLEX'));
  });

  it('entregaDaOpcao multiplica o incremento pelas unidades', () => {
    assert.equal(entregaDaOpcao(opcaoFalsa(), 3), '6 vCPU');
    assert.equal(entregaDaOpcao(opcaoFalsa({ quantidadeIncremento: 500, unidade: 'GB' }), 4), '2.000 GB');
  });
});

// ---------------------------------------------------------------------------
// O catálogo no banco
// ---------------------------------------------------------------------------

describe('catálogo no banco', () => {
  it('a migração publica as opções da seção 5.6 na ordem, todas sem preço', () => {
    const c = cenarioDuasEmpresas();
    const opcoes = catalogoDeUpgrade(c.db, c.ctxClienteA);
    assert.deepEqual(opcoes.map((o) => o.codigo), [
      'mais_vcpu',
      'mais_memoria',
      'mais_armazenamento',
      'mais_trafego',
      'maquina_adicional',
      'ambiente_homologacao',
      'redundancia',
    ]);
    for (const opcao of opcoes) {
      assert.equal(opcao.precoMensalCentavos, null, `${opcao.codigo} nasceu com preço`);
      assert.equal(opcao.precoUnicoCentavos, null);
    }
  });

  it('opção desativada não aparece no catálogo nem pelo código', () => {
    const c = cenarioDuasEmpresas();
    c.db.run(`UPDATE upgrade_opcoes SET ativo = 0 WHERE codigo = 'redundancia'`);
    assert.equal(
      catalogoDeUpgrade(c.db, c.ctxClienteA).some((o) => o.codigo === 'redundancia'),
      false,
    );
    assert.throws(
      () => opcaoPorCodigo(c.db, c.ctxClienteA, 'redundancia'),
      OpcaoDesconhecidaError,
    );
  });

  it('código inexistente é recusa, não linha vazia', () => {
    const c = cenarioDuasEmpresas();
    assert.throws(() => opcaoPorCodigo(c.db, c.ctxClienteA, 'nao_existe'), OpcaoDesconhecidaError);
  });
});

// ---------------------------------------------------------------------------
// 6. Guarda própria
// ---------------------------------------------------------------------------

describe('guarda própria (D-250)', () => {
  it('sem infra.ler ninguém lê o catálogo, o modelo, o ciclo nem simula', () => {
    const c = cenarioDuasEmpresas();
    criarInfra(c, 'inf_a', 'org_a');
    const financeiro = ctxComPapel(c.db, 'CLIENTE_FINANCEIRO', 'org_a');
    assert.throws(() => catalogoDeUpgrade(c.db, financeiro), PermissaoNegadaError);
    assert.throws(() => modeloVigente(c.db, financeiro), PermissaoNegadaError);
    assert.throws(() => cicloVigente(c.db, financeiro), PermissaoNegadaError);
    assert.throws(
      () =>
        simularParaEmpresa(c.db, financeiro, {
          codigo: 'mais_vcpu',
          unidades: 1,
          efetivacao: '2026-11-15',
        }),
      PermissaoNegadaError,
    );
    assert.throws(() => minhaExpansao(c.db, financeiro, {}, T0), PermissaoNegadaError);
  });

  it('a Central exige escopo CLIENTE antes da permissão', () => {
    const c = cenarioDuasEmpresas();
    criarInfra(c, 'inf_a', 'org_a');
    // Administrador master da Flex tem `infra.ler` e continua recusado na
    // porta da Central: o escopo é conferido primeiro.
    assert.throws(() => minhaExpansao(c.db, c.ctxFlex, {}, T0), EscopoIncorretoError);
  });

  it('o contexto do sistema não entra pela porta da Central', () => {
    const c = cenarioDuasEmpresas();
    criarInfra(c, 'inf_a', 'org_a');
    assert.throws(() => minhaExpansao(c.db, ctxSistema, {}, T0), EscopoIncorretoError);
  });
});

// ---------------------------------------------------------------------------
// 7. Isolamento entre empresas
// ---------------------------------------------------------------------------

describe('isolamento entre empresas (D-252)', () => {
  it('o modelo e a simulação saem da empresa da sessão, não da outra', () => {
    const c = cenarioDuasEmpresas();
    criarInfra(c, 'inf_a', 'org_a', 'FATURADO_FLEX');
    criarInfra(c, 'inf_b', 'org_b', 'CLIENTE_DIRETO');
    precificar(c, 'mais_vcpu', 30_000);

    assert.equal(modeloVigente(c.db, c.ctxClienteA), 'FATURADO_FLEX');
    assert.equal(modeloVigente(c.db, c.ctxClienteB), 'CLIENTE_DIRETO');

    const a = simularParaEmpresa(c.db, c.ctxClienteA, {
      codigo: 'mais_vcpu',
      unidades: 1,
      efetivacao: '2026-11-15',
    });
    const b = simularParaEmpresa(c.db, c.ctxClienteB, {
      codigo: 'mais_vcpu',
      unidades: 1,
      efetivacao: '2026-11-15',
    });
    assert.equal(a.tipo, 'CALCULADA');
    assert.equal(b.tipo, 'SEM_COBRANCA_DA_FLEX');
  });

  it('cliente que pede outra empresa é recusado, mesmo com o id certo', () => {
    const c = cenarioDuasEmpresas();
    criarInfra(c, 'inf_b', 'org_b');
    assert.throws(() => modeloVigente(c.db, c.ctxClienteA, 'org_b'), AcessoCruzadoError);
    assert.throws(() => cicloVigente(c.db, c.ctxClienteA, 'org_b'), AcessoCruzadoError);
    assert.throws(
      () =>
        simularParaEmpresa(c.db, c.ctxClienteA, {
          codigo: 'mais_vcpu',
          unidades: 1,
          efetivacao: '2026-11-15',
          organizacao: 'org_b',
        }),
      AcessoCruzadoError,
    );
  });

  it('a Flex tem de dizer de qual empresa fala', () => {
    const c = cenarioDuasEmpresas();
    criarInfra(c, 'inf_a', 'org_a');
    assert.throws(() => modeloVigente(c.db, c.ctxFlex), SemOrganizacaoError);
    precificar(c, 'mais_vcpu', 30_000);
    // Dizendo a empresa, a leitura da Flex funciona e usa o modelo dela.
    const s = simularParaEmpresa(c.db, c.ctxFlex, {
      codigo: 'mais_vcpu',
      unidades: 2,
      efetivacao: '2026-11-15',
      organizacao: 'org_a',
    });
    assert.equal(s.tipo === 'CALCULADA' && s.acrescimoMensalCentavos, 60_000);
  });

  it('o ciclo de uma empresa não vira base da outra', async () => {
    const c = cenarioDuasEmpresas();
    criarInfra(c, 'inf_a', 'org_a');
    criarInfra(c, 'inf_b', 'org_b');
    await comAssinatura(c, { organizacao: 'org_a', valorMensalCentavos: 777_000 });

    assert.equal(cicloVigente(c.db, c.ctxClienteA)?.valorMensalCentavos, 777_000);
    assert.equal(cicloVigente(c.db, c.ctxClienteB), null);
  });
  it('duas contratações vivas somam: a mensalidade de hoje não é só a mais nova', async () => {
    const c = cenarioDuasEmpresas();
    criarInfra(c, 'inf_a', 'org_a');
    await comAssinatura(c, {
      organizacao: 'org_a',
      valorMensalCentavos: 250_000,
      id: 'sub_cat_org_a_1',
      codigo: 'ASS-CAT-A1',
    });
    await comAssinatura(c, {
      organizacao: 'org_a',
      valorMensalCentavos: 100_000,
      id: 'sub_cat_org_a_2',
      codigo: 'ASS-CAT-A2',
      base: new Date(T0.getTime() + 30 * 60_000),
    });

    // O esquema permite uma assinatura viva por contrato, não por empresa
    // (D-374): ler só a mais recente esconderia R$ 2.500,00 que o cliente paga.
    assert.equal(cicloVigente(c.db, c.ctxClienteA)?.valorMensalCentavos, 350_000);
  });

  it('mensal ao lado de anual continua tendo mês em curso a ratear', async () => {
    const c = cenarioDuasEmpresas();
    criarInfra(c, 'inf_a', 'org_a');
    await comAssinatura(c, {
      organizacao: 'org_a',
      valorMensalCentavos: 250_000,
      periodicidade: 'MENSAL',
      id: 'sub_cat_org_a_1',
      codigo: 'ASS-CAT-A1',
    });
    await comAssinatura(c, {
      organizacao: 'org_a',
      valorMensalCentavos: 100_000,
      periodicidade: 'ANUAL',
      id: 'sub_cat_org_a_2',
      codigo: 'ASS-CAT-A2',
      base: new Date(T0.getTime() + 30 * 60_000),
    });

    const ciclo = cicloVigente(c.db, c.ctxClienteA);
    assert.equal(ciclo?.periodicidade, 'MENSAL');
    assert.equal(ciclo?.valorMensalCentavos, 350_000);
  });
});

// ---------------------------------------------------------------------------
// A leitura da Central
// ---------------------------------------------------------------------------

describe('expansão na Central', () => {
  it('sem infraestrutura registrada não há vitrine de upgrade', () => {
    const c = cenarioDuasEmpresas();
    assert.equal(minhaExpansao(c.db, c.ctxClienteA, {}, T0), null);
  });

  it('sem escolha na URL mostra o catálogo e nenhuma simulação', () => {
    const c = cenarioDuasEmpresas();
    criarInfra(c, 'inf_a', 'org_a');
    const e = minhaExpansao(c.db, c.ctxClienteA, {}, T0);
    assert.ok(e);
    assert.equal(e.opcoes.length, 7);
    assert.equal(e.simulacao, null);
    assert.equal(e.recusa, null);
    assert.equal(e.caminho, 'PROPOSTA_DA_FLEX');
  });

  it('opção desconhecida na URL é recusa com frase, não exceção', () => {
    const c = cenarioDuasEmpresas();
    criarInfra(c, 'inf_a', 'org_a');
    const e = minhaExpansao(c.db, c.ctxClienteA, { opcao: 'drop_table' }, T0);
    assert.ok(e);
    assert.equal(e.simulacao, null);
    assert.match(e.recusa ?? '', /não está no catálogo/);
  });

  it('quantidade fora do teto é recusa com o teto da opção na frase', () => {
    const c = cenarioDuasEmpresas();
    criarInfra(c, 'inf_a', 'org_a');
    const e = minhaExpansao(c.db, c.ctxClienteA, { opcao: 'mais_vcpu', unidades: '999' }, T0);
    assert.ok(e);
    assert.equal(e.simulacao, null);
    assert.match(e.recusa ?? '', /1 a 16/);
    // A recusa guarda a opção escolhida, para o formulário não perder as duas
    // escolhas por causa de uma.
    assert.equal(e.codigoEscolhido, 'mais_vcpu');
  });

  it('lista de parâmetros na URL usa o primeiro valor, sem quebrar', () => {
    const c = cenarioDuasEmpresas();
    criarInfra(c, 'inf_a', 'org_a');
    precificar(c, 'mais_vcpu', 30_000);
    const e = minhaExpansao(
      c.db,
      c.ctxClienteA,
      { opcao: ['mais_vcpu', 'mais_memoria'], unidades: ['2', '9'] },
      T0,
    );
    assert.equal(e?.simulacao?.opcao.codigo, 'mais_vcpu');
    assert.equal(e?.simulacao?.unidades, 2);
  });

  it('simula com o ciclo da empresa e formata a competência em mm/aaaa', async () => {
    const c = cenarioDuasEmpresas();
    criarInfra(c, 'inf_a', 'org_a');
    precificar(c, 'mais_memoria', 20_000, 10_000);
    await comAssinatura(c, { organizacao: 'org_a', valorMensalCentavos: 250_000 });

    // T0 é 25/11/2026: 6 dias de 30, sobre R$ 400,00 de acréscimo.
    // O rateio sai do mês da efetivação, não de `proxima_competencia` (que a
    // massa deixa em 2026-12): a simulação não consulta a posição do ciclo
    // hoje, e ligar as duas coisas é item do backlog, para a 6.8.
    const e = minhaExpansao(c.db, c.ctxClienteA, { opcao: 'mais_memoria', unidades: '2' }, T0);
    const s = e?.simulacao;
    assert.equal(s?.tipo, 'CALCULADA');
    if (!s || s.tipo !== 'CALCULADA') return;
    assert.equal(s.acrescimoMensalCentavos, 40_000);
    assert.equal(s.mensalidadeNovaCentavos, 290_000);
    assert.equal(s.custoUnicoCentavos, 20_000);
    assert.equal(s.proporcional?.diasCobrados, 6);
    assert.equal(s.proporcional?.centavos, 8_000);
    assert.equal(e?.competenciaProporcional, '11/2026');
    assert.equal(e?.primeiraFaturaCheia, '12/2026');
  });

  it('assinatura suspensa não é ciclo: a simulação diz que não há mês a ratear', async () => {
    const c = cenarioDuasEmpresas();
    criarInfra(c, 'inf_a', 'org_a');
    precificar(c, 'mais_vcpu', 30_000);
    await comAssinatura(c, { organizacao: 'org_a', status: 'SUSPENSA' });

    const e = minhaExpansao(c.db, c.ctxClienteA, { opcao: 'mais_vcpu' }, T0);
    const s = e?.simulacao;
    assert.equal(s?.tipo, 'CALCULADA');
    if (!s || s.tipo !== 'CALCULADA') return;
    assert.equal(s.motivoSemProporcional, 'SEM_CICLO');
    assert.equal(s.mensalidadeAtualCentavos, null);
    assert.equal(e?.competenciaProporcional, null);
  });

  it('no modelo do provedor a Central não traz valor nenhum, nem com preço de tabela', async () => {
    const c = cenarioDuasEmpresas();
    criarInfra(c, 'inf_b', 'org_b', 'CLIENTE_DIRETO');
    precificar(c, 'mais_vcpu', 30_000, 50_000);
    await comAssinatura(c, { organizacao: 'org_b', valorMensalCentavos: 250_000 });

    const e = minhaExpansao(c.db, c.ctxClienteB, { opcao: 'mais_vcpu', unidades: '4' }, T0);
    assert.equal(e?.caminho, 'SOLICITACAO_TECNICA');
    assert.equal(e?.simulacao?.tipo, 'SEM_COBRANCA_DA_FLEX');
    // Nenhum centavo em nenhum campo do que vai para a tela.
    assert.equal(/\d{5}/.test(JSON.stringify(e?.simulacao)), false);
  });

  it('opção sem preço publicado vira SOB_CONSULTA mesmo faturada pela Flex', () => {
    const c = cenarioDuasEmpresas();
    criarInfra(c, 'inf_a', 'org_a');
    const e = minhaExpansao(c.db, c.ctxClienteA, { opcao: 'redundancia' }, T0);
    assert.equal(e?.simulacao?.tipo, 'SOB_CONSULTA');
    assert.equal(e?.primeiraFaturaCheia, null);
  });
});

// ---------------------------------------------------------------------------
// Simulação pedida para empresa sem configuração
// ---------------------------------------------------------------------------

test('simular para empresa sem infraestrutura registrada é recusa explícita', () => {
  const c = cenarioDuasEmpresas();
  assert.throws(
    () =>
      simularParaEmpresa(c.db, c.ctxClienteA, {
        codigo: 'mais_vcpu',
        unidades: 1,
        efetivacao: '2026-11-15',
      }),
    SemConfiguracaoError,
  );
});
