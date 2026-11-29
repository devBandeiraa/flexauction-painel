/**
 * Responsabilidade financeira da infraestrutura (tarefa 6.2, seções 5.6 e 6.7).
 *
 * O que este arquivo afirma:
 *
 *  1. **os dois modos**: com `FATURADO_FLEX` os itens saem com valor e o total
 *     soma o que foi informado; com `CLIENTE_DIRETO` não sai valor nenhum —
 *     nem por item, nem no total — e o caminho de upgrade muda para solicitação
 *     técnica (regra explícita da seção 5.6);
 *  2. **o banco impõe a regra**: valor da Flex em recurso sob `CLIENTE_DIRETO`
 *     aborta, virar `CLIENTE_DIRETO` com valor gravado aborta, e preço de
 *     mudança sob `CLIENTE_DIRETO` aborta — a cobrança simulada que a seção 5.6
 *     proíbe não entra nem por outro caminho de escrita;
 *  3. **a guarda de cobrança** (`exigirCobrancaPelaFlex`) levanta erro no
 *     servidor, que é o que a simulação de preço das tarefas 6.7 e 6.8 vai
 *     atravessar;
 *  4. **guarda própria em cada função** (D-250): escopo errado é recusado,
 *     perfil sem `infra.ler` não lê e perfil sem `infra.editar` não grava —
 *     inclusive usuário de empresa que tenha `infra.ler`;
 *  5. **isolamento entre empresas** (D-252): a leitura e a gravação só
 *     alcançam a empresa pedida, e sessão de cliente não alcança outra;
 *  6. **trilha na mesma transação** (seção 8): cada valor apagado tem autor,
 *     data, valor anterior e valor novo, e gravação que falha não deixa trilha.
 */
import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { cenarioDuasEmpresas, ctxComPapel, T0, type Cenario } from '../ajuda/cenario.ts';

import { EscopoIncorretoError, PermissaoNegadaError } from '../../lib/auth/rbac.ts';
import { atorDoContexto } from '../../lib/auditoria.ts';
import {
  CobrancaDaFlexIndevidaError,
  empresasComInfraestrutura,
  entradaDaResponsabilidade,
  exigirCobrancaPelaFlex,
  gravarResponsabilidade,
  responsabilidadeDaEmpresa,
  TETO_ITENS,
} from '../../lib/infraestrutura/responsabilidade.ts';
import {
  CAMPO_RESPONSABILIDADE,
  apresentacaoFinanceira,
} from '../../lib/infraestrutura/responsabilidade-tipos.ts';
import { CAMPO_CSRF } from '../../lib/seguranca/csrf-comum.ts';
import { definirEscritor } from '../../lib/log.ts';

definirEscritor(() => {});

const AGORA = T0.toISOString();

function criarInfra(
  c: Cenario,
  id: string,
  org: string,
  responsabilidade: 'CLIENTE_DIRETO' | 'FATURADO_FLEX',
  provedor = 'AWS',
): void {
  c.db.run(
    `INSERT INTO infrastructures
       (id, organization_id, provedor, responsabilidade_financeira, vigencia_inicio,
        responsavel_nome, criado_em, atualizado_em)
     VALUES (?, ?, ?, ?, '2026-01-01', 'Equipe técnica Flex', ?, ?)`,
    [id, org, provedor, responsabilidade, AGORA, AGORA],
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

function criarRecurso(
  c: Cenario,
  id: string,
  org: string,
  ambiente: string,
  opcoes: { rotulo?: string; tipo?: string; unidade?: string; quantidade?: number; custo?: number | null } = {},
): void {
  c.db.run(
    `INSERT INTO resources
       (id, organization_id, environment_id, tipo, rotulo, unidade,
        quantidade_contratada, custo_mensal_centavos, criado_em, atualizado_em)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    [
      id,
      org,
      ambiente,
      opcoes.tipo ?? 'VCPU',
      opcoes.rotulo ?? 'vCPU',
      opcoes.unidade ?? 'vCPU',
      opcoes.quantidade ?? 4,
      opcoes.custo ?? null,
      AGORA,
      AGORA,
    ],
  );
}

/**
 * Massa: Alfa com a Flex faturando (dois itens, um precificado) e Beta pagando
 * direto ao provedor (um item, sem valor nenhum).
 */
function cenario(): Cenario {
  const c = cenarioDuasEmpresas();
  criarInfra(c, 'inf_a', 'org_a', 'FATURADO_FLEX');
  criarAmbiente(c, 'env_a', 'org_a', 'inf_a', 'Produção');
  criarRecurso(c, 'res_a1', 'org_a', 'env_a', { rotulo: 'vCPU', custo: 45000 });
  criarRecurso(c, 'res_a2', 'org_a', 'env_a', {
    rotulo: 'Armazenamento',
    tipo: 'ARMAZENAMENTO',
    unidade: 'GB',
    quantidade: 200,
    custo: null,
  });

  criarInfra(c, 'inf_b', 'org_b', 'CLIENTE_DIRETO', 'Magalu Cloud');
  criarAmbiente(c, 'env_b', 'org_b', 'inf_b', 'Produção');
  criarRecurso(c, 'res_b1', 'org_b', 'env_b', { rotulo: 'RAM', tipo: 'RAM', unidade: 'GB', quantidade: 16 });
  return c;
}

function escritaDe(c: Cenario) {
  return {
    ator: atorDoContexto(c.db, c.ctxFlex),
    origem: { area: 'PAINEL' as const, ip: '203.0.113.9', userAgent: 'teste' },
    agora: T0,
  };
}

function formulario(campos: Record<string, string>): FormData {
  const dados = new FormData();
  for (const [chave, valor] of Object.entries(campos)) dados.set(chave, valor);
  return dados;
}

// ---------------------------------------------------------------------------
// Os dois modos
// ---------------------------------------------------------------------------

describe('os dois modelos de responsabilidade (seção 5.6)', () => {
  test('com a Flex faturando, os itens saem com valor e o total soma o informado', () => {
    const c = cenario();
    const config = responsabilidadeDaEmpresa(c.db, c.ctxFlex, 'org_a');

    assert.ok(config);
    assert.equal(config.modelo, 'FATURADO_FLEX');
    assert.equal(config.apresentacao.exibeCobrancaDaFlex, true);
    assert.equal(config.apresentacao.caminhoUpgrade, 'PROPOSTA_DA_FLEX');
    assert.equal(config.apresentacao.totalMensalCentavos, 45000);
    // Um item sem valor: o total existe, mas se declara incompleto em vez de
    // contar o item como zero.
    assert.equal(config.apresentacao.itensSemValor, 1);
    assert.equal(config.apresentacao.totalParcial, true);
    // A ordem é a da leitura (ambiente, depois rótulo): "Armazenamento" antes
    // de "vCPU".
    assert.deepEqual(
      config.apresentacao.itens.map((i) => [i.rotulo, i.custoMensalCentavos]),
      [
        ['Armazenamento', null],
        ['vCPU', 45000],
      ],
    );
  });

  test('pago direto ao provedor, nenhum valor da Flex aparece', () => {
    const c = cenario();
    const config = responsabilidadeDaEmpresa(c.db, c.ctxFlex, 'org_b');

    assert.ok(config);
    assert.equal(config.modelo, 'CLIENTE_DIRETO');
    assert.equal(config.apresentacao.exibeCobrancaDaFlex, false);
    assert.equal(config.apresentacao.caminhoUpgrade, 'SOLICITACAO_TECNICA');
    assert.equal(config.apresentacao.totalMensalCentavos, null);
    assert.equal(config.apresentacao.totalParcial, false);
    assert.ok(config.apresentacao.itens.every((i) => i.custoMensalCentavos === null));
    // O item continua listado: a infraestrutura é apresentada, só a cobrança
    // da Flex é que não existe.
    assert.equal(config.apresentacao.itens.length, 1);
  });

  test('a apresentação descarta valor que chegue no modelo do provedor', () => {
    // Segunda tranca, do lado de quem desenha: mesmo recebendo valor, a
    // apresentação de `CLIENTE_DIRETO` não devolve número nenhum.
    const apresentacao = apresentacaoFinanceira('CLIENTE_DIRETO', [
      {
        id: 'res_x',
        ambiente: 'Produção',
        rotulo: 'vCPU',
        unidade: 'vCPU',
        quantidadeContratada: 4,
        quantidadeProvisionada: 4,
        custoMensalCentavos: 99900,
      },
    ]);

    assert.equal(apresentacao.totalMensalCentavos, null);
    assert.equal(apresentacao.itens[0]?.custoMensalCentavos, null);
    assert.equal(apresentacao.exibeCobrancaDaFlex, false);
  });

  test('sem configuração vigente a leitura devolve nulo', () => {
    const c = cenarioDuasEmpresas();
    assert.equal(responsabilidadeDaEmpresa(c.db, c.ctxFlex, 'org_a'), null);
  });

  test('configuração encerrada não é a vigente', () => {
    const c = cenario();
    c.db.run('UPDATE infrastructures SET vigencia_fim = ? WHERE id = ?', ['2026-06-30', 'inf_a']);
    assert.equal(responsabilidadeDaEmpresa(c.db, c.ctxFlex, 'org_a'), null);
    assert.deepEqual(
      empresasComInfraestrutura(c.db, c.ctxFlex).map((e) => e.id),
      ['org_b'],
    );
  });
});

// ---------------------------------------------------------------------------
// A guarda de cobrança
// ---------------------------------------------------------------------------

describe('exigirCobrancaPelaFlex', () => {
  test('passa quando a Flex fatura', () => {
    assert.doesNotThrow(() => exigirCobrancaPelaFlex('FATURADO_FLEX'));
  });

  test('levanta erro quando a conta é do provedor', () => {
    assert.throws(() => exigirCobrancaPelaFlex('CLIENTE_DIRETO'), CobrancaDaFlexIndevidaError);
  });
});

// ---------------------------------------------------------------------------
// O esquema impõe a regra
// ---------------------------------------------------------------------------

describe('o banco recusa cobrança da Flex sobre conta do provedor', () => {
  test('recurso com valor da Flex sob CLIENTE_DIRETO aborta na inserção', () => {
    const c = cenario();
    assert.throws(
      () => criarRecurso(c, 'res_b2', 'org_b', 'env_b', { custo: 10000 }),
      /nao tem valor da Flex/,
    );
  });

  test('gravar valor da Flex em recurso sob CLIENTE_DIRETO aborta na atualização', () => {
    const c = cenario();
    assert.throws(
      () =>
        c.db.run('UPDATE resources SET custo_mensal_centavos = ? WHERE id = ?', [10000, 'res_b1']),
      /nao tem valor da Flex/,
    );
  });

  test('virar CLIENTE_DIRETO com valor da Flex gravado aborta', () => {
    const c = cenario();
    assert.throws(
      () =>
        c.db.run('UPDATE infrastructures SET responsabilidade_financeira = ? WHERE id = ?', [
          'CLIENTE_DIRETO',
          'inf_a',
        ]),
      /limpe os valores da Flex/,
    );
  });

  test('preço de mudança sob CLIENTE_DIRETO aborta', () => {
    const c = cenario();
    assert.throws(
      () =>
        c.db.run(
          `INSERT INTO change_requests
             (id, organization_id, environment_id, tipo, escopo, status, preco_centavos,
              solicitado_por_nome, solicitado_em, criado_em, atualizado_em)
           VALUES ('chg_b', 'org_b', 'env_b', 'UPGRADE', 'Dobrar a memória', 'SOLICITADA', 50000,
                   'Bia (Beta)', ?, ?, ?)`,
          [AGORA, AGORA, AGORA],
        ),
      /nao tem preco da Flex/,
    );
  });

  test('a mesma mudança sem preço entra', () => {
    const c = cenario();
    c.db.run(
      `INSERT INTO change_requests
         (id, organization_id, environment_id, tipo, escopo, status,
          solicitado_por_nome, solicitado_em, criado_em, atualizado_em)
       VALUES ('chg_b', 'org_b', 'env_b', 'UPGRADE', 'Dobrar a memória', 'SOLICITADA',
               'Bia (Beta)', ?, ?, ?)`,
      [AGORA, AGORA, AGORA],
    );
    const linha = c.db.one<{ preco_centavos: number | null }>(
      'SELECT preco_centavos FROM change_requests WHERE id = ?',
      ['chg_b'],
    );
    assert.equal(linha?.preco_centavos, null);
  });
});

// ---------------------------------------------------------------------------
// Guardas
// ---------------------------------------------------------------------------

describe('guarda própria em cada função (D-250)', () => {
  test('sessão de cliente não lê a configuração, mesmo com infra.ler', () => {
    const c = cenario();
    assert.throws(
      () => responsabilidadeDaEmpresa(c.db, c.ctxClienteA, 'org_a'),
      EscopoIncorretoError,
    );
    assert.throws(() => empresasComInfraestrutura(c.db, c.ctxClienteA), EscopoIncorretoError);
  });

  test('perfil da Flex sem infra.ler não lê', () => {
    const c = cenario();
    const comercial = ctxComPapel(c.db, 'COMERCIAL');
    assert.throws(() => empresasComInfraestrutura(c.db, comercial), PermissaoNegadaError);
  });

  test('perfil com infra.ler e sem infra.editar não grava', () => {
    const c = cenario();
    const suporte = ctxComPapel(c.db, 'SUPORTE');
    // Lê, porque suporte tem `infra.ler`...
    assert.ok(responsabilidadeDaEmpresa(c.db, suporte, 'org_a'));
    // ...e não grava, porque não tem `infra.editar`.
    assert.throws(
      () =>
        gravarResponsabilidade(
          c.db,
          suporte,
          { organizacao: 'org_a', modelo: 'CLIENTE_DIRETO', custos: {}, confirmarLimpeza: true },
          escritaDe(c),
        ),
      PermissaoNegadaError,
    );
    const linha = c.db.one<{ responsabilidade_financeira: string }>(
      'SELECT responsabilidade_financeira FROM infrastructures WHERE id = ?',
      ['inf_a'],
    );
    assert.equal(linha?.responsabilidade_financeira, 'FATURADO_FLEX');
  });

  test('o técnico grava: é o papel que tem infra.editar', () => {
    const c = cenario();
    const tecnico = ctxComPapel(c.db, 'TECNICO');
    const r = gravarResponsabilidade(
      c.db,
      tecnico,
      { organizacao: 'org_b', modelo: 'FATURADO_FLEX', custos: { res_b1: '320,00' }, confirmarLimpeza: false },
      escritaDe(c),
    );
    assert.equal(r.ok, true);
  });
});

describe('isolamento entre empresas (D-252)', () => {
  test('a leitura só traz os itens da empresa pedida', () => {
    const c = cenario();
    const alfa = responsabilidadeDaEmpresa(c.db, c.ctxFlex, 'org_a');
    assert.deepEqual(alfa?.itens.map((i) => i.id).sort(), ['res_a1', 'res_a2']);
    const beta = responsabilidadeDaEmpresa(c.db, c.ctxFlex, 'org_b');
    assert.deepEqual(beta?.itens.map((i) => i.id), ['res_b1']);
  });

  test('sessão de cliente não alcança a configuração de outra empresa', () => {
    const c = cenario();
    // O escopo barra antes, e é isso que se afirma: sessão de cliente não tem
    // caminho nenhum para esta leitura.
    assert.throws(
      () => responsabilidadeDaEmpresa(c.db, c.ctxClienteA, 'org_b'),
      EscopoIncorretoError,
    );
  });

  test('empresa inexistente responde igual a empresa sem configuração', () => {
    const c = cenario();
    // `null` nos dois casos, de propósito: distinguir "não existe" de "existe e
    // não tem configuração" transformaria o parâmetro da URL em sonda de
    // existência de empresa.
    assert.equal(responsabilidadeDaEmpresa(c.db, c.ctxFlex, 'org_inexistente'), null);
  });

  test('sessão de cliente pedindo outra empresa não passa nem pelo escopo', () => {
    const c = cenario();
    assert.throws(
      () => responsabilidadeDaEmpresa(c.db, c.ctxClienteB, 'org_a'),
      EscopoIncorretoError,
    );
  });

  test('gravar na Alfa não toca o valor de nenhum recurso da Beta', () => {
    const c = cenario();
    gravarResponsabilidade(
      c.db,
      c.ctxFlex,
      { organizacao: 'org_a', modelo: 'FATURADO_FLEX', custos: { res_a2: '800,00' }, confirmarLimpeza: false },
      escritaDe(c),
    );
    const beta = c.db.one<{ custo_mensal_centavos: number | null }>(
      'SELECT custo_mensal_centavos FROM resources WHERE id = ?',
      ['res_b1'],
    );
    assert.equal(beta?.custo_mensal_centavos, null);
  });

  test('id de recurso de outra empresa é ignorado', () => {
    const c = cenario();
    const r = gravarResponsabilidade(
      c.db,
      c.ctxFlex,
      { organizacao: 'org_a', modelo: 'FATURADO_FLEX', custos: { res_b1: '900,00' }, confirmarLimpeza: false },
      escritaDe(c),
    );
    assert.equal(r.ok, false);
    if (!r.ok) assert.equal(r.motivo, 'nada_mudou');
    const beta = c.db.one<{ custo_mensal_centavos: number | null }>(
      'SELECT custo_mensal_centavos FROM resources WHERE id = ?',
      ['res_b1'],
    );
    assert.equal(beta?.custo_mensal_centavos, null);
  });
});

// ---------------------------------------------------------------------------
// Gravação
// ---------------------------------------------------------------------------

describe('gravação do modelo e dos valores', () => {
  test('passar a conta para o provedor apaga os valores da Flex, com trilha', () => {
    const c = cenario();
    const r = gravarResponsabilidade(
      c.db,
      c.ctxFlex,
      { organizacao: 'org_a', modelo: 'CLIENTE_DIRETO', custos: {}, confirmarLimpeza: true },
      escritaDe(c),
    );

    assert.equal(r.ok, true);
    if (r.ok) assert.equal(r.valoresApagados, 1);

    const infra = c.db.one<{ responsabilidade_financeira: string }>(
      'SELECT responsabilidade_financeira FROM infrastructures WHERE id = ?',
      ['inf_a'],
    );
    assert.equal(infra?.responsabilidade_financeira, 'CLIENTE_DIRETO');

    const semValor =
      c.db.one<{ n: number }>(
        'SELECT COUNT(*) AS n FROM resources WHERE organization_id = ? AND custo_mensal_centavos IS NOT NULL',
        ['org_a'],
      )?.n ?? -1;
    assert.equal(semValor, 0);

    // A trilha guarda o valor apagado: é o caminho de volta.
    const trilha = c.db.query<{ campo: string; valor_anterior: string | null; valor_novo: string | null; ator_nome: string | null }>(
      `SELECT campo, valor_anterior, valor_novo, ator_nome FROM audit_log
        WHERE entidade = 'infraestrutura_recurso' AND entidade_id = ?`,
      ['res_a1'],
    );
    assert.equal(trilha.length, 1);
    assert.equal(trilha[0]?.campo, 'custo_mensal_centavos');
    assert.equal(trilha[0]?.valor_anterior, '45000');
    assert.equal(trilha[0]?.valor_novo, null);
    assert.equal(trilha[0]?.ator_nome, 'Caio (Flex)');

    // E a mudança do modelo também, com valor anterior e novo.
    const doModelo = c.db.query<{ campo: string | null; valor_anterior: string | null; valor_novo: string | null }>(
      `SELECT campo, valor_anterior, valor_novo FROM audit_log
        WHERE entidade = 'infraestrutura' AND entidade_id = ? AND campo IS NOT NULL`,
      ['inf_a'],
    );
    assert.equal(doModelo.length, 1);
    assert.equal(doModelo[0]?.valor_anterior, 'FATURADO_FLEX');
    assert.equal(doModelo[0]?.valor_novo, 'CLIENTE_DIRETO');
  });

  test('sem a confirmação, nada é apagado', () => {
    const c = cenario();
    const r = gravarResponsabilidade(
      c.db,
      c.ctxFlex,
      { organizacao: 'org_a', modelo: 'CLIENTE_DIRETO', custos: {}, confirmarLimpeza: false },
      escritaDe(c),
    );

    assert.equal(r.ok, false);
    if (!r.ok) assert.equal(r.motivo, 'confirme_limpeza');
    const infra = c.db.one<{ responsabilidade_financeira: string }>(
      'SELECT responsabilidade_financeira FROM infrastructures WHERE id = ?',
      ['inf_a'],
    );
    assert.equal(infra?.responsabilidade_financeira, 'FATURADO_FLEX');
    const trilha =
      c.db.one<{ n: number }>('SELECT COUNT(*) AS n FROM audit_log WHERE entidade_id = ?', [
        'inf_a',
      ])?.n ?? -1;
    assert.equal(trilha, 0);
  });

  test('trazer a conta para a Flex aceita valor no mesmo envio', () => {
    const c = cenario();
    const r = gravarResponsabilidade(
      c.db,
      c.ctxFlex,
      {
        organizacao: 'org_b',
        modelo: 'FATURADO_FLEX',
        custos: { res_b1: '1.200,00' },
        confirmarLimpeza: false,
      },
      escritaDe(c),
    );

    assert.equal(r.ok, true);
    const linha = c.db.one<{ custo_mensal_centavos: number | null }>(
      'SELECT custo_mensal_centavos FROM resources WHERE id = ?',
      ['res_b1'],
    );
    assert.equal(linha?.custo_mensal_centavos, 120000);
    const config = responsabilidadeDaEmpresa(c.db, c.ctxFlex, 'org_b');
    assert.equal(config?.apresentacao.totalMensalCentavos, 120000);
    assert.equal(config?.apresentacao.totalParcial, false);
  });

  test('valor em formato que não dá para somar volta como erro de campo', () => {
    const c = cenario();
    const r = gravarResponsabilidade(
      c.db,
      c.ctxFlex,
      { organizacao: 'org_a', modelo: 'FATURADO_FLEX', custos: { res_a2: 'mil reais' }, confirmarLimpeza: false },
      escritaDe(c),
    );

    assert.equal(r.ok, false);
    if (!r.ok) {
      assert.equal(r.motivo, 'campos');
      assert.ok(r.campos?.custo_res_a2);
    }
  });

  test('modelo desconhecido é recusado', () => {
    const c = cenario();
    const r = gravarResponsabilidade(
      c.db,
      c.ctxFlex,
      { organizacao: 'org_a', modelo: 'DE_GRACA', custos: {}, confirmarLimpeza: false },
      escritaDe(c),
    );
    assert.equal(r.ok, false);
    if (!r.ok) assert.equal(r.motivo, 'campos');
  });

  test('empresa sem configuração vigente é recusada sem escrever nada', () => {
    const c = cenarioDuasEmpresas();
    const r = gravarResponsabilidade(
      c.db,
      c.ctxFlex,
      { organizacao: 'org_a', modelo: 'FATURADO_FLEX', custos: {}, confirmarLimpeza: false },
      escritaDe(c),
    );
    assert.equal(r.ok, false);
    if (!r.ok) assert.equal(r.motivo, 'sem_configuracao');
  });

  test('campo de valor ausente não apaga o valor gravado', () => {
    const c = cenario();
    // Só o segundo item vem no envio: o primeiro mantém o valor que tinha.
    gravarResponsabilidade(
      c.db,
      c.ctxFlex,
      { organizacao: 'org_a', modelo: 'FATURADO_FLEX', custos: { res_a2: '100,00' }, confirmarLimpeza: false },
      escritaDe(c),
    );
    const primeiro = c.db.one<{ custo_mensal_centavos: number | null }>(
      'SELECT custo_mensal_centavos FROM resources WHERE id = ?',
      ['res_a1'],
    );
    assert.equal(primeiro?.custo_mensal_centavos, 45000);
  });

  test('campo de valor vazio apaga o valor daquele item', () => {
    const c = cenario();
    gravarResponsabilidade(
      c.db,
      c.ctxFlex,
      { organizacao: 'org_a', modelo: 'FATURADO_FLEX', custos: { res_a1: '' }, confirmarLimpeza: false },
      escritaDe(c),
    );
    const primeiro = c.db.one<{ custo_mensal_centavos: number | null }>(
      'SELECT custo_mensal_centavos FROM resources WHERE id = ?',
      ['res_a1'],
    );
    assert.equal(primeiro?.custo_mensal_centavos, null);
  });

  test('o mesmo modelo e os mesmos valores não gravam nada', () => {
    const c = cenario();
    const r = gravarResponsabilidade(
      c.db,
      c.ctxFlex,
      { organizacao: 'org_a', modelo: 'FATURADO_FLEX', custos: { res_a1: '450,00' }, confirmarLimpeza: false },
      escritaDe(c),
    );
    assert.equal(r.ok, false);
    if (!r.ok) assert.equal(r.motivo, 'nada_mudou');
  });
});

// ---------------------------------------------------------------------------
// A leitura do formulário
// ---------------------------------------------------------------------------

describe('o que a revisão independente da 6.2 encontrou', () => {
  test('o campo do token de CSRF tem o nome que o porteiro lê', () => {
    // O formulário mandava `csrf_token`, e `protegerMutacao` lê `_csrf`:
    // nenhuma gravação da tela passava pelo porteiro, e nem o teste unitário
    // (que chama o serviço direto) nem o script de navegador (que só mede o
    // desenho) viam isso.
    assert.equal(CAMPO_RESPONSABILIDADE.csrf, CAMPO_CSRF);
  });

  test('lista cortada pelo teto não vira total completo', () => {
    const c = cenario();
    for (let i = 1; i <= TETO_ITENS; i += 1) {
      criarRecurso(c, `res_a_extra_${i}`, 'org_a', 'env_a', {
        rotulo: `Extra ${String(i).padStart(3, '0')}`,
        custo: 1000,
      });
    }

    const config = responsabilidadeDaEmpresa(c.db, c.ctxFlex, 'org_a');
    assert.ok(config);
    assert.equal(config.itens.length, TETO_ITENS);
    assert.equal(config.itensOmitidos, 2);
    // O total soma só o que foi lido, e se declara parcial: afirmar "total"
    // sobre lista cortada é dizer um número menor que a fatura.
    assert.equal(config.apresentacao.totalParcial, true);
    assert.equal(config.apresentacao.itensOmitidos, 2);
  });

  test('a troca para o provedor apaga valor também além do teto da tela', () => {
    const c = cenario();
    for (let i = 1; i <= TETO_ITENS; i += 1) {
      criarRecurso(c, `res_a_extra_${i}`, 'org_a', 'env_a', {
        rotulo: `Extra ${String(i).padStart(3, '0')}`,
        custo: 1000,
      });
    }

    const r = gravarResponsabilidade(
      c.db,
      c.ctxFlex,
      { organizacao: 'org_a', modelo: 'CLIENTE_DIRETO', custos: {}, confirmarLimpeza: true },
      escritaDe(c),
    );

    assert.equal(r.ok, true);
    if (r.ok) assert.equal(r.valoresApagados, TETO_ITENS + 1);
    const comValor =
      c.db.one<{ n: number }>(
        'SELECT COUNT(*) AS n FROM resources WHERE organization_id = ? AND custo_mensal_centavos IS NOT NULL',
        ['org_a'],
      )?.n ?? -1;
    assert.equal(comValor, 0);
    const infra = c.db.one<{ responsabilidade_financeira: string }>(
      'SELECT responsabilidade_financeira FROM infrastructures WHERE id = ?',
      ['inf_a'],
    );
    assert.equal(infra?.responsabilidade_financeira, 'CLIENTE_DIRETO');
  });

  test('valor negativo volta como erro de campo, sem chegar ao banco', () => {
    const c = cenario();
    const r = gravarResponsabilidade(
      c.db,
      c.ctxFlex,
      { organizacao: 'org_a', modelo: 'FATURADO_FLEX', custos: { res_a2: '-500,00' }, confirmarLimpeza: false },
      escritaDe(c),
    );

    assert.equal(r.ok, false);
    if (!r.ok) {
      assert.equal(r.motivo, 'campos');
      assert.equal(r.campos?.custo_res_a2, 'O valor não pode ser negativo.');
    }
    const linha = c.db.one<{ custo_mensal_centavos: number | null }>(
      'SELECT custo_mensal_centavos FROM resources WHERE id = ?',
      ['res_a2'],
    );
    assert.equal(linha?.custo_mensal_centavos, null);
  });

  test('sessão de cliente não grava, nem na própria empresa', () => {
    const c = cenario();
    assert.throws(
      () =>
        gravarResponsabilidade(
          c.db,
          c.ctxClienteA,
          { organizacao: 'org_a', modelo: 'CLIENTE_DIRETO', custos: {}, confirmarLimpeza: true },
          escritaDe(c),
        ),
      EscopoIncorretoError,
    );
    const infra = c.db.one<{ responsabilidade_financeira: string }>(
      'SELECT responsabilidade_financeira FROM infrastructures WHERE id = ?',
      ['inf_a'],
    );
    assert.equal(infra?.responsabilidade_financeira, 'FATURADO_FLEX');
  });
});

describe('entradaDaResponsabilidade', () => {
  test('lê empresa, modelo, valores por recurso e a confirmação', () => {
    const entrada = entradaDaResponsabilidade(
      formulario({
        empresa: 'org_a',
        modelo: 'FATURADO_FLEX',
        custo_res_a1: ' 450,00 ',
        custo_res_a2: '',
        confirmar_limpeza: '1',
        csrf_token: 'tok',
      }),
    );

    assert.equal(entrada.organizacao, 'org_a');
    assert.equal(entrada.modelo, 'FATURADO_FLEX');
    assert.deepEqual(entrada.custos, { res_a1: '450,00', res_a2: '' });
    assert.equal(entrada.confirmarLimpeza, true);
  });

  test('sem a caixa marcada, a confirmação é falsa', () => {
    const entrada = entradaDaResponsabilidade(
      formulario({ empresa: 'org_a', modelo: 'CLIENTE_DIRETO' }),
    );
    assert.equal(entrada.confirmarLimpeza, false);
    assert.deepEqual(entrada.custos, {});
  });
});
