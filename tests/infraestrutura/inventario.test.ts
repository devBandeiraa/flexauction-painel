/**
 * Inventário de ambientes (tarefa 6.1, seções 5.6, 6.7 e 7).
 *
 * O que este arquivo afirma:
 *
 *  1. **o esquema impõe as regras que não se negociam**: nenhuma mudança chega
 *     a EXECUTANDO ou CONCLUIDA sem validação técnica e aprovação, e mudança
 *     com risco de indisponibilidade também exige janela e política de backup;
 *  2. **guarda própria em cada função** (D-250): escopo errado é recusado e
 *     perfil sem `infra.ler` não lê — inclusive um usuário de empresa que
 *     tenha `infra.ler`, porque lá ela vale na Central e não no inventário da
 *     carteira;
 *  3. **isolamento entre empresas** (D-252): a leitura por empresa só devolve
 *     ambiente daquela empresa, e a junção filtra nas três tabelas;
 *  4. **nenhuma telemetria inventada**: os quatro status de serviço nascem
 *     SEM_DADO e a leitura os devolve como estão;
 *  5. **o filtro vindo da URL é saneado**: valor desconhecido cai no padrão,
 *     busca com `%` e `_` não vira padrão de LIKE, e página além do fim volta
 *     para a última;
 *  6. **a tabela de empresa é imutável**: trocar a empresa de uma linha aborta.
 */
import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { cenarioDuasEmpresas, ctxComPapel, T0, type Cenario } from '../ajuda/cenario.ts';
import { EscopoIncorretoError, PermissaoNegadaError } from '../../lib/auth/rbac.ts';
import {
  filtroDoInventario,
  inventarioDaEmpresa,
  inventarioDeAmbientes,
  inventarioSemRecorte,
  urlDoInventario,
  ORDENACAO_PADRAO,
  POR_PAGINA_PADRAO,
} from '../../lib/infraestrutura/inventario.ts';
import { resumoDeServicos } from '../../lib/infraestrutura/inventario-tipos.ts';
import { definirEscritor } from '../../lib/log.ts';

definirEscritor(() => {});

const AGORA = T0.toISOString();

type OpcoesAmbiente = {
  id: string;
  org: string;
  infra: string;
  nome: string;
  tipo?: string;
  status?: string;
  provedor?: string | null;
  regiao?: string | null;
  instancia?: string | null;
  dominio?: string | null;
  ip?: string | null;
  responsavel?: string | null;
  versao?: string | null;
  atualizadoEm?: string | null;
  janela?: string | null;
};

function criarInfra(
  c: Cenario,
  id: string,
  org: string,
  opcoes: { provedor?: string; responsabilidade?: string; responsavel?: string | null } = {},
): void {
  c.db.run(
    `INSERT INTO infrastructures
       (id, organization_id, provedor, responsabilidade_financeira, vigencia_inicio,
        responsavel_nome, criado_em, atualizado_em)
     VALUES (?, ?, ?, ?, '2026-01-01', ?, ?, ?)`,
    [
      id,
      org,
      opcoes.provedor ?? 'AWS',
      opcoes.responsabilidade ?? 'FATURADO_FLEX',
      opcoes.responsavel ?? 'Equipe técnica Flex',
      AGORA,
      AGORA,
    ],
  );
}

function criarAmbiente(c: Cenario, o: OpcoesAmbiente): void {
  c.db.run(
    `INSERT INTO environments
       (id, organization_id, infrastructure_id, nome, tipo, status, provedor, regiao,
        instancia_identificador, dominio, ip, responsavel_nome, versao_sistema,
        atualizado_sistema_em, janela_manutencao, criado_em, atualizado_em)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    [
      o.id,
      o.org,
      o.infra,
      o.nome,
      o.tipo ?? 'PRODUCAO',
      o.status ?? 'ATIVO',
      o.provedor ?? null,
      o.regiao ?? null,
      o.instancia ?? null,
      o.dominio ?? null,
      o.ip ?? null,
      o.responsavel ?? null,
      o.versao ?? null,
      o.atualizadoEm ?? null,
      o.janela ?? null,
      AGORA,
      AGORA,
    ],
  );
}

/** Massa: Alfa com dois ambientes, Beta com um. */
function cenarioComAmbientes(): Cenario {
  const c = cenarioDuasEmpresas();
  criarInfra(c, 'inf_a', 'org_a', { provedor: 'AWS' });
  criarInfra(c, 'inf_b', 'org_b', { provedor: 'Magalu Cloud', responsabilidade: 'CLIENTE_DIRETO' });

  criarAmbiente(c, {
    id: 'env_a1',
    org: 'org_a',
    infra: 'inf_a',
    nome: 'Produção',
    status: 'ATIVO',
    regiao: 'sa-east-1',
    instancia: 'i-0abc123',
    dominio: 'leiloes.alfa.com.br',
    ip: '203.0.113.10',
    versao: '2.14.0',
    atualizadoEm: '2026-11-20T10:00:00.000Z',
    janela: 'Domingo, 2h às 5h',
  });
  criarAmbiente(c, {
    id: 'env_a2',
    org: 'org_a',
    infra: 'inf_a',
    nome: 'Homologação',
    tipo: 'HOMOLOGACAO',
    status: 'EM_MANUTENCAO',
    dominio: 'homolog.alfa.com.br',
  });
  criarAmbiente(c, {
    id: 'env_b1',
    org: 'org_b',
    infra: 'inf_b',
    nome: 'Produção',
    status: 'INDISPONIVEL',
    dominio: 'leiloes.beta.com.br',
  });

  return c;
}

describe('o esquema impõe a regra do upgrade (seção 7)', () => {
  function pedido(
    c: Cenario,
    mudancas: Record<string, string | number | null> = {},
  ): Record<string, string | number | null> {
    return {
      id: 'chg_1',
      organization_id: 'org_a',
      environment_id: 'env_a1',
      tipo: 'UPGRADE',
      escopo: 'Dobrar a memória do ambiente de produção',
      status: 'SOLICITADA',
      solicitado_por_nome: 'Ana (Alfa)',
      solicitado_em: AGORA,
      criado_em: AGORA,
      atualizado_em: AGORA,
      ...mudancas,
    };
  }

  function inserir(c: Cenario, dados: Record<string, string | number | null>): void {
    const colunas = Object.keys(dados);
    c.db.run(
      `INSERT INTO change_requests (${colunas.join(', ')})
       VALUES (${colunas.map(() => '?').join(', ')})`,
      colunas.map((k) => dados[k] ?? null),
    );
  }

  test('não se insere mudança já em execução sem validação e aprovação', () => {
    const c = cenarioComAmbientes();
    assert.throws(
      () => inserir(c, pedido(c, { status: 'EXECUTANDO' })),
      /validacao tecnica e aprovacao/,
    );
  });

  test('não se promove mudança a EXECUTANDO sem validação técnica', () => {
    const c = cenarioComAmbientes();
    inserir(c, pedido(c, { aprovado_em: AGORA }));
    assert.throws(
      () =>
        c.db.run('UPDATE change_requests SET status = ? WHERE id = ?', ['EXECUTANDO', 'chg_1']),
      /validacao tecnica e aprovacao/,
    );
  });

  test('não se promove mudança a EXECUTANDO sem aprovação', () => {
    const c = cenarioComAmbientes();
    inserir(c, pedido(c, { validado_tecnicamente_em: AGORA }));
    assert.throws(
      () =>
        c.db.run('UPDATE change_requests SET status = ? WHERE id = ?', ['EXECUTANDO', 'chg_1']),
      /validacao tecnica e aprovacao/,
    );
  });

  test('com as duas, a execução passa', () => {
    const c = cenarioComAmbientes();
    inserir(c, pedido(c, { validado_tecnicamente_em: AGORA, aprovado_em: AGORA }));
    c.db.run('UPDATE change_requests SET status = ? WHERE id = ?', ['EXECUTANDO', 'chg_1']);
    const linha = c.db.one<{ status: string }>('SELECT status FROM change_requests WHERE id = ?', [
      'chg_1',
    ]);
    assert.equal(linha?.status, 'EXECUTANDO');
  });

  test('mudança com risco de indisponibilidade exige janela e política de backup', () => {
    const c = cenarioComAmbientes();
    inserir(
      c,
      pedido(c, {
        validado_tecnicamente_em: AGORA,
        aprovado_em: AGORA,
        risco_indisponibilidade: 1,
      }),
    );
    assert.throws(
      () =>
        c.db.run('UPDATE change_requests SET status = ? WHERE id = ?', ['EXECUTANDO', 'chg_1']),
      /janela de manutencao e politica de backup/,
    );

    c.db.run(
      `INSERT INTO manutencoes
         (id, organization_id, environment_id, titulo, inicio_previsto, fim_previsto,
          criado_em, atualizado_em)
       VALUES ('man_1', 'org_a', 'env_a1', 'Troca de instância',
               '2026-12-06T05:00:00.000Z', '2026-12-06T08:00:00.000Z', ?, ?)`,
      [AGORA, AGORA],
    );
    c.db.run(
      `UPDATE change_requests
          SET janela_manutencao_id = 'man_1',
              politica_backup = 'Snapshot completo antes da troca, retido por 30 dias'
        WHERE id = 'chg_1'`,
    );
    c.db.run('UPDATE change_requests SET status = ? WHERE id = ?', ['EXECUTANDO', 'chg_1']);
    assert.equal(
      c.db.one<{ status: string }>('SELECT status FROM change_requests WHERE id = ?', ['chg_1'])
        ?.status,
      'EXECUTANDO',
    );
  });

  test('a janela citada tem de ser da mesma empresa', () => {
    const c = cenarioComAmbientes();
    c.db.run(
      `INSERT INTO manutencoes
         (id, organization_id, environment_id, titulo, inicio_previsto, fim_previsto,
          criado_em, atualizado_em)
       VALUES ('man_b', 'org_b', 'env_b1', 'Manutenção da Beta',
               '2026-12-06T05:00:00.000Z', '2026-12-06T08:00:00.000Z', ?, ?)`,
      [AGORA, AGORA],
    );
    assert.throws(
      () => inserir(c, pedido(c, { janela_manutencao_id: 'man_b' })),
      /janela de manutencao da solicitacao e de outra empresa/,
    );
  });

  test('mudança em execução não perde a validação nem a aprovação', () => {
    const c = cenarioComAmbientes();
    inserir(c, pedido(c, { validado_tecnicamente_em: AGORA, aprovado_em: AGORA }));
    c.db.run('UPDATE change_requests SET status = ? WHERE id = ?', ['EXECUTANDO', 'chg_1']);
    assert.throws(
      () => c.db.run('UPDATE change_requests SET aprovado_em = NULL WHERE id = ?', ['chg_1']),
      /nao perde a validacao tecnica nem a aprovacao/,
    );
  });

  test('incidente resolvido exige causa raiz, impacto e resolução', () => {
    const c = cenarioComAmbientes();
    c.db.run(
      `INSERT INTO incidentes
         (id, organization_id, environment_id, titulo, severidade, detectado_em,
          criado_em, atualizado_em)
       VALUES ('inc_1', 'org_a', 'env_a1', 'Indisponibilidade de 12 minutos', 'ALTA', ?, ?, ?)`,
      [AGORA, AGORA, AGORA],
    );
    assert.throws(
      () =>
        c.db.run('UPDATE incidentes SET status = ?, resolvido_em = ? WHERE id = ?', [
          'RESOLVIDO',
          AGORA,
          'inc_1',
        ]),
      /CHECK/i,
    );
    c.db.run(
      `UPDATE incidentes
          SET status = 'RESOLVIDO', resolvido_em = ?, causa_raiz = 'Disco cheio no nó primário',
              impacto = 'Site público fora do ar por 12 minutos',
              resolucao = 'Expansão do volume e alerta de 80% configurado'
        WHERE id = 'inc_1'`,
      [AGORA],
    );
    assert.equal(
      c.db.one<{ status: string }>('SELECT status FROM incidentes WHERE id = ?', ['inc_1'])?.status,
      'RESOLVIDO',
    );
  });

  test('uma só configuração vigente por empresa', () => {
    const c = cenarioComAmbientes();
    assert.throws(
      () => criarInfra(c, 'inf_a2', 'org_a'),
      /UNIQUE|constraint/i,
    );
  });

  test('a empresa de um ambiente não muda', () => {
    const c = cenarioComAmbientes();
    assert.throws(
      () => c.db.run('UPDATE environments SET organization_id = ? WHERE id = ?', ['org_b', 'env_a1']),
      /a empresa de um ambiente nao muda/,
    );
  });
});

describe('guarda própria da leitura (D-250)', () => {
  test('sessão de cliente não lê o inventário da carteira, mesmo com infra.ler', () => {
    const c = cenarioComAmbientes();
    // `rol_cli_tecnico` tem `infra.ler` (área AMBAS): é exatamente o caso que
    // o escopo precisa barrar antes da permissão.
    const ctx = ctxComPapel(c.db, 'CLIENTE_TECNICO', 'org_a');
    assert.ok(ctx.permissoes.has('infra.ler'), 'o papel técnico do cliente tem infra.ler');
    assert.throws(
      () => inventarioDeAmbientes(c.db, ctx, filtroDoInventario()),
      EscopoIncorretoError,
    );
    assert.throws(() => inventarioDaEmpresa(c.db, ctx, 'org_a'), EscopoIncorretoError);
  });

  test('perfil da Flex sem infra.ler não lê', () => {
    const c = cenarioComAmbientes();
    const ctx = ctxComPapel(c.db, 'COMERCIAL');
    assert.ok(!ctx.permissoes.has('infra.ler'), 'o comercial não tem infra.ler');
    assert.throws(
      () => inventarioDeAmbientes(c.db, ctx, filtroDoInventario()),
      PermissaoNegadaError,
    );
    assert.throws(() => inventarioDaEmpresa(c.db, ctx, 'org_a'), PermissaoNegadaError);
  });

  test('o técnico da Flex lê', () => {
    const c = cenarioComAmbientes();
    const ctx = ctxComPapel(c.db, 'TECNICO');
    const pagina = inventarioDeAmbientes(c.db, ctx, filtroDoInventario());
    assert.equal(pagina.total, 3);
  });
});

describe('isolamento entre empresas (D-252)', () => {
  test('a leitura por empresa só devolve o que é dela', () => {
    const c = cenarioComAmbientes();
    const alfa = inventarioDaEmpresa(c.db, c.ctxFlex, 'org_a');
    assert.deepEqual(
      alfa.map((l) => l.id).sort(),
      ['env_a1', 'env_a2'],
    );
    const beta = inventarioDaEmpresa(c.db, c.ctxFlex, 'org_b');
    assert.deepEqual(beta.map((l) => l.id), ['env_b1']);
  });

  test('empresa inexistente devolve lista vazia, não a carteira inteira', () => {
    const c = cenarioComAmbientes();
    assert.deepEqual(inventarioDaEmpresa(c.db, c.ctxFlex, 'org_inexistente'), []);
  });

  test('cada linha carrega a empresa dona, e nenhuma vem trocada', () => {
    const c = cenarioComAmbientes();
    const pagina = inventarioDeAmbientes(c.db, c.ctxFlex, filtroDoInventario());
    const porId = new Map(pagina.linhas.map((l) => [l.id, l.organizationId]));
    assert.equal(porId.get('env_a1'), 'org_a');
    assert.equal(porId.get('env_a2'), 'org_a');
    assert.equal(porId.get('env_b1'), 'org_b');
  });

  test('a junção não mistura configuração de outra empresa', () => {
    const c = cenarioComAmbientes();
    const alfa = inventarioDaEmpresa(c.db, c.ctxFlex, 'org_a');
    // Alfa é FATURADO_FLEX e Beta é CLIENTE_DIRETO: se a junção vazasse, o
    // modelo de cobrança da Beta apareceria na linha da Alfa — e é esse valor
    // que decide se a Central mostra cobrança da Flex (seção 5.6).
    assert.ok(alfa.every((l) => l.responsabilidadeFinanceira === 'FATURADO_FLEX'));
    const beta = inventarioDaEmpresa(c.db, c.ctxFlex, 'org_b');
    assert.ok(beta.every((l) => l.responsabilidadeFinanceira === 'CLIENTE_DIRETO'));
  });
});

describe('o que a tela recebe', () => {
  test('nenhum status de serviço é inventado: todos nascem sem dado', () => {
    const c = cenarioComAmbientes();
    const linha = inventarioDaEmpresa(c.db, c.ctxFlex, 'org_a')[0];
    assert.ok(linha, 'há ambiente da Alfa no inventário');
    assert.equal(linha.statusAplicacao, 'SEM_DADO');
    assert.equal(linha.statusBanco, 'SEM_DADO');
    assert.equal(linha.statusBackup, 'SEM_DADO');
    assert.equal(linha.statusMonitoramento, 'SEM_DADO');
  });

  test('o provedor do ambiente cai no da configuração quando não é declarado', () => {
    const c = cenarioComAmbientes();
    const alfa = inventarioDaEmpresa(c.db, c.ctxFlex, 'org_a');
    assert.ok(alfa.every((l) => l.provedor === 'AWS'));

    c.db.run('UPDATE environments SET provedor = ? WHERE id = ?', ['Magalu Cloud', 'env_a2']);
    const depois = inventarioDaEmpresa(c.db, c.ctxFlex, 'org_a');
    assert.equal(depois.find((l) => l.id === 'env_a2')?.provedor, 'Magalu Cloud');
    assert.equal(depois.find((l) => l.id === 'env_a1')?.provedor, 'AWS');
  });

  test('a linha é objeto comum, serializável para a fronteira do React (D-111)', () => {
    const c = cenarioComAmbientes();
    const pagina = inventarioDeAmbientes(c.db, c.ctxFlex, filtroDoInventario());
    for (const linha of pagina.linhas) {
      assert.equal(Object.getPrototypeOf(linha), Object.prototype);
    }
    assert.doesNotThrow(() => JSON.stringify(pagina));
  });

  test('ambiente de empresa excluída sai do inventário', () => {
    const c = cenarioComAmbientes();
    c.db.run('UPDATE organizations SET excluido_em = ? WHERE id = ?', [AGORA, 'org_b']);
    const pagina = inventarioDeAmbientes(c.db, c.ctxFlex, filtroDoInventario());
    assert.equal(pagina.total, 2);
    assert.ok(pagina.linhas.every((l) => l.organizationId === 'org_a'));
  });

  test('ambiente excluído logicamente sai do inventário', () => {
    const c = cenarioComAmbientes();
    c.db.run('UPDATE environments SET excluido_em = ? WHERE id = ?', [AGORA, 'env_a2']);
    const pagina = inventarioDeAmbientes(c.db, c.ctxFlex, filtroDoInventario());
    assert.equal(pagina.total, 2);
    assert.ok(!pagina.linhas.some((l) => l.id === 'env_a2'));
  });

  test('a contagem de recursos é a do ambiente, e só a dele', () => {
    const c = cenarioComAmbientes();
    c.db.run(
      `INSERT INTO resources
         (id, organization_id, environment_id, tipo, rotulo, unidade,
          quantidade_contratada, quantidade_provisionada, criado_em, atualizado_em)
       VALUES ('res_1', 'org_a', 'env_a1', 'VCPU', 'vCPU', 'vCPU', 8, 8, ?, ?),
              ('res_2', 'org_a', 'env_a1', 'RAM', 'Memória', 'GB', 32, 16, ?, ?),
              ('res_3', 'org_b', 'env_b1', 'VCPU', 'vCPU', 'vCPU', 4, NULL, ?, ?)`,
      [AGORA, AGORA, AGORA, AGORA, AGORA, AGORA],
    );
    const alfa = inventarioDaEmpresa(c.db, c.ctxFlex, 'org_a');
    assert.equal(alfa.find((l) => l.id === 'env_a1')?.recursos, 2);
    assert.equal(alfa.find((l) => l.id === 'env_a2')?.recursos, 0);
  });

  test('a contagem por estado respeita a busca e ignora o estado escolhido', () => {
    const c = cenarioComAmbientes();
    const filtro = { ...filtroDoInventario(), estado: 'ATIVO' as const };
    const pagina = inventarioDeAmbientes(c.db, c.ctxFlex, filtro);
    assert.equal(pagina.total, 1);
    const soma = pagina.porEstado.reduce((s, e) => s + e.total, 0);
    assert.equal(soma, 3, 'a faixa continua mostrando os três ambientes');
    assert.equal(pagina.porEstado.find((e) => e.estado === 'INDISPONIVEL')?.total, 1);
  });

  test('conta as empresas do recorte, não as linhas', () => {
    const c = cenarioComAmbientes();
    const pagina = inventarioDeAmbientes(c.db, c.ctxFlex, filtroDoInventario());
    assert.equal(pagina.total, 3);
    assert.equal(pagina.empresas, 2);
  });
});

describe('o resumo dos serviços não afirma o que não se sabe', () => {
  function linhaCom(servicos: Partial<Record<string, string>>): Cenario {
    const c = cenarioComAmbientes();
    c.db.run(
      `UPDATE environments
          SET status_aplicacao = ?, status_banco = ?, status_backup = ?, status_monitoramento = ?
        WHERE id = 'env_a1'`,
      [
        servicos.aplicacao ?? 'SEM_DADO',
        servicos.banco ?? 'SEM_DADO',
        servicos.backup ?? 'SEM_DADO',
        servicos.monitoramento ?? 'SEM_DADO',
      ],
    );
    return c;
  }

  function resumoDoA1(c: Cenario) {
    const linha = inventarioDaEmpresa(c.db, c.ctxFlex, 'org_a').find((l) => l.id === 'env_a1');
    assert.ok(linha);
    return resumoDeServicos(linha);
  }

  test('sem nenhum dado, diz que não há telemetria', () => {
    assert.deepEqual(resumoDoA1(linhaCom({})), { tipo: 'sem_telemetria' });
  });

  test('com um serviço normal e três sem dado, não chama o conjunto de normal', () => {
    // O caso que a integração por etapas da tarefa 6.5 produz, e o defeito que
    // a revisão independente achou: a primeira versão dizia "Aplicação, banco e
    // backup normais" com o backup nunca medido.
    const resumo = resumoDoA1(linhaCom({ aplicacao: 'OK' }));
    assert.equal(resumo.tipo, 'parcial');
    if (resumo.tipo !== 'parcial') throw new Error('inalcançável');
    assert.deepEqual(resumo.normais, ['Aplicação']);
    assert.deepEqual(resumo.semDado, ['Banco', 'Backup', 'Monitoramento']);
  });

  test('com os quatro normais, o resumo cobre os quatro', () => {
    const resumo = resumoDoA1(
      linhaCom({ aplicacao: 'OK', banco: 'OK', backup: 'OK', monitoramento: 'OK' }),
    );
    assert.deepEqual(resumo, { tipo: 'normal' });
  });

  test('alerta ou falha nomeia só o que está ruim, mesmo com os outros sem dado', () => {
    const resumo = resumoDoA1(linhaCom({ backup: 'FALHA' }));
    assert.equal(resumo.tipo, 'problemas');
    if (resumo.tipo !== 'problemas') throw new Error('inalcançável');
    assert.deepEqual(
      resumo.itens.map((i) => `${i.titulo}:${i.status}`),
      ['Backup:FALHA'],
    );
  });
});

describe('o filtro vindo da URL', () => {
  test('valor desconhecido cai no padrão, em silêncio', () => {
    const filtro = filtroDoInventario({
      estado: 'INVENTADO',
      tipo: 'QUALQUER',
      ordenar: 'xpto',
      direcao: 'torta',
      pagina: 'abc',
    });
    assert.equal(filtro.estado, null);
    assert.equal(filtro.tipo, null);
    assert.equal(filtro.ordenarPor, ORDENACAO_PADRAO);
    assert.equal(filtro.pagina, 1);
    assert.equal(filtro.porPagina, POR_PAGINA_PADRAO);
    assert.ok(inventarioSemRecorte(filtro));
  });

  test('busca com curinga de LIKE é texto, não padrão', () => {
    const c = cenarioComAmbientes();
    const filtro = { ...filtroDoInventario(), busca: '%' };
    const pagina = inventarioDeAmbientes(c.db, c.ctxFlex, filtro);
    assert.equal(pagina.total, 0, 'o % procurado é um caractere, e nenhum nome o tem');

    const sublinhado = { ...filtroDoInventario(), busca: 'Produ_ão' };
    assert.equal(inventarioDeAmbientes(c.db, c.ctxFlex, sublinhado).total, 0);
  });

  test('a busca acha por domínio, IP e instância', () => {
    const c = cenarioComAmbientes();
    const porDominio = inventarioDeAmbientes(c.db, c.ctxFlex, {
      ...filtroDoInventario(),
      busca: 'homolog.alfa',
    });
    assert.deepEqual(porDominio.linhas.map((l) => l.id), ['env_a2']);

    const porIp = inventarioDeAmbientes(c.db, c.ctxFlex, {
      ...filtroDoInventario(),
      busca: '203.0.113.10',
    });
    assert.deepEqual(porIp.linhas.map((l) => l.id), ['env_a1']);

    const porInstancia = inventarioDeAmbientes(c.db, c.ctxFlex, {
      ...filtroDoInventario(),
      busca: 'i-0abc123',
    });
    assert.deepEqual(porInstancia.linhas.map((l) => l.id), ['env_a1']);
  });

  test('a busca acha pelo CNPJ digitado com pontuação', () => {
    const c = cenarioComAmbientes();
    const pagina = inventarioDeAmbientes(c.db, c.ctxFlex, {
      ...filtroDoInventario(),
      busca: '11.111.111/0001-91',
    });
    assert.equal(pagina.total, 2, 'os dois ambientes da Alfa');
  });

  test('filtro de tipo recorta e a faixa de estado o respeita', () => {
    const c = cenarioComAmbientes();
    const pagina = inventarioDeAmbientes(c.db, c.ctxFlex, {
      ...filtroDoInventario(),
      tipo: 'HOMOLOGACAO',
    });
    assert.deepEqual(pagina.linhas.map((l) => l.id), ['env_a2']);
    assert.equal(pagina.porEstado.reduce((s, e) => s + e.total, 0), 1);
  });

  test('página além do fim volta para a última', () => {
    const c = cenarioComAmbientes();
    const pagina = inventarioDeAmbientes(c.db, c.ctxFlex, {
      ...filtroDoInventario(),
      pagina: 99,
      porPagina: 10,
    });
    assert.equal(pagina.pagina, 1);
    assert.equal(pagina.linhas.length, 3);
    assert.equal(pagina.primeiro, 1);
    assert.equal(pagina.ultimo, 3);
  });

  test('a ordenação por estado põe o que está fora do ar no topo', () => {
    const c = cenarioComAmbientes();
    const pagina = inventarioDeAmbientes(c.db, c.ctxFlex, filtroDoInventario());
    assert.equal(pagina.linhas[0]?.status, 'INDISPONIVEL');
  });

  test('a URL leva só o que difere do padrão', () => {
    const padrao = filtroDoInventario();
    assert.equal(urlDoInventario(padrao), '/admin/infraestrutura');
    assert.equal(
      urlDoInventario({ ...padrao, estado: 'ATIVO', busca: 'alfa' }),
      '/admin/infraestrutura?estado=ATIVO&busca=alfa',
    );
  });

  test('inventário vazio devolve zero sem quebrar a paginação', () => {
    const c = cenarioDuasEmpresas();
    const pagina = inventarioDeAmbientes(c.db, c.ctxFlex, filtroDoInventario());
    assert.equal(pagina.total, 0);
    assert.equal(pagina.paginas, 1);
    assert.equal(pagina.primeiro, 0);
    assert.equal(pagina.ultimo, 0);
    assert.equal(pagina.empresas, 0);
    assert.deepEqual(pagina.linhas, []);
  });
});
