/**
 * Infraestrutura contratada na Central (tarefa 6.4, seção 5.6).
 *
 * O que este arquivo afirma:
 *
 *  1. **o que a seção 5.6 manda mostrar**: configuração atual, vigência,
 *     provedor, ambientes associados e recursos contratados chegam à tela, cada
 *     recurso no seu ambiente;
 *  2. **os dois modelos**: com `FATURADO_FLEX` o valor por item e a soma
 *     aparecem; com `CLIENTE_DIRETO` **nenhum** valor atravessa — é a proibição
 *     explícita da seção 5.6, conferida do lado de quem desenha;
 *  3. **guarda própria** (D-250): escopo `CLIENTE` antes da permissão, e
 *     usuário da Flex com `infra.ler` não entra por esta porta;
 *  4. **isolamento entre empresas** (D-252): a leitura só alcança a empresa da
 *     sessão, e configuração de outra empresa não vaza nem por ambiente nem por
 *     recurso;
 *  5. **o que a Central não mostra**: identificador de instância, IP e
 *     observação interna não saem da leitura;
 *  6. **estado vazio honesto**: empresa sem configuração recebe `null`, e
 *     configuração sem ambiente não inventa ambiente;
 *  7. **lista cortada se declara**: com teto estourado a leitura diz quantos
 *     ficaram de fora, e a soma vem marcada como parcial.
 */
import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { cenarioDuasEmpresas, ctxComPapel, T0, type Cenario } from '../ajuda/cenario.ts';

import { EscopoIncorretoError, PermissaoNegadaError } from '../../lib/auth/rbac.ts';
import {
  LIMITE_RECURSOS_NA_CENTRAL,
  minhaInfraestrutura,
  podeVerInfraestrutura,
} from '../../lib/central/infraestrutura.ts';
import { definirEscritor } from '../../lib/log.ts';

definirEscritor(() => {});

const AGORA = T0.toISOString();

function criarInfra(
  c: Cenario,
  id: string,
  org: string,
  modelo: 'CLIENTE_DIRETO' | 'FATURADO_FLEX',
  opcoes: { provedor?: string; inicio?: string; responsavel?: string | null } = {},
): void {
  c.db.run(
    `INSERT INTO infrastructures
       (id, organization_id, provedor, responsabilidade_financeira, vigencia_inicio,
        responsavel_nome, observacao, criado_em, atualizado_em)
     VALUES (?, ?, ?, ?, ?, ?, 'Nota interna da Flex sobre o cliente', ?, ?)`,
    [
      id,
      org,
      opcoes.provedor ?? 'AWS',
      modelo,
      opcoes.inicio ?? '2026-02-01',
      opcoes.responsavel === undefined ? 'Equipe técnica Flex' : opcoes.responsavel,
      AGORA,
      AGORA,
    ],
  );
}

function criarAmbiente(
  c: Cenario,
  id: string,
  org: string,
  infra: string,
  nome: string,
  opcoes: {
    tipo?: string;
    status?: string;
    provedor?: string | null;
    regiao?: string | null;
    dominio?: string | null;
    janela?: string | null;
  } = {},
): void {
  c.db.run(
    `INSERT INTO environments
       (id, organization_id, infrastructure_id, nome, tipo, status, provedor, regiao,
        instancia_identificador, dominio, ip, janela_manutencao, versao_sistema,
        criado_em, atualizado_em)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'i-0abc123segredo', ?, '203.0.113.7', ?, '2.4.1', ?, ?)`,
    [
      id,
      org,
      infra,
      nome,
      opcoes.tipo ?? 'PRODUCAO',
      opcoes.status ?? 'ATIVO',
      opcoes.provedor ?? null,
      opcoes.regiao ?? 'sa-east-1',
      opcoes.dominio ?? 'alfa.flexauction.test',
      opcoes.janela ?? 'domingo, 2h às 5h',
      AGORA,
      AGORA,
    ],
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
    quantidade?: number;
    custo?: number | null;
  } = {},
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
      opcoes.rotulo ?? 'vCPU da aplicação',
      opcoes.unidade ?? 'vCPU',
      opcoes.quantidade ?? 4,
      opcoes.custo === undefined ? 45_000 : opcoes.custo,
      AGORA,
      AGORA,
    ],
  );
}

/** Uma empresa com a Flex faturando, dois ambientes e três recursos. */
function cenarioCompleto(): Cenario {
  const c = cenarioDuasEmpresas();
  criarInfra(c, 'inf_a', 'org_a', 'FATURADO_FLEX', { provedor: 'AWS', inicio: '2026-02-01' });
  criarAmbiente(c, 'env_prod', 'org_a', 'inf_a', 'Produção');
  criarAmbiente(c, 'env_homo', 'org_a', 'inf_a', 'Homologação', {
    tipo: 'HOMOLOGACAO',
    status: 'EM_MANUTENCAO',
    provedor: 'Magalu Cloud',
    regiao: 'br-se1',
    dominio: null,
    janela: null,
  });
  criarRecurso(c, 'res_cpu', 'org_a', 'env_prod', { rotulo: 'vCPU', custo: 45_000 });
  criarRecurso(c, 'res_ram', 'org_a', 'env_prod', {
    rotulo: 'Memória',
    tipo: 'RAM',
    unidade: 'GB',
    quantidade: 16,
    custo: 30_000,
  });
  criarRecurso(c, 'res_homo', 'org_a', 'env_homo', {
    rotulo: 'vCPU de homologação',
    quantidade: 2,
    custo: null,
  });
  return c;
}

describe('infraestrutura contratada na Central', () => {
  test('a configuração vigente chega com provedor, vigência e responsável', () => {
    const c = cenarioCompleto();
    const infra = minhaInfraestrutura(c.db, c.ctxClienteA);

    assert.ok(infra);
    assert.equal(infra.provedor, 'AWS');
    assert.equal(infra.vigenciaDesde, '01/02/2026');
    assert.equal(infra.responsavelNome, 'Equipe técnica Flex');
    assert.equal(infra.ambientes.length, 2);
    // Produção primeiro: a ordem é de relevância, não alfabética.
    assert.deepEqual(
      infra.ambientes.map((a) => a.nome),
      ['Produção', 'Homologação'],
    );
    assert.equal(infra.ambientesOmitidos, 0);
  });

  test('cada ambiente traz tipo, estado, região e os seus recursos', () => {
    const c = cenarioCompleto();
    const infra = minhaInfraestrutura(c.db, c.ctxClienteA);
    assert.ok(infra);

    const producao = infra.ambientes.find((a) => a.nome === 'Produção');
    assert.ok(producao);
    assert.equal(producao.tipo, 'PRODUCAO');
    assert.equal(producao.status, 'ATIVO');
    assert.equal(producao.regiao, 'sa-east-1');
    // O endereço do ambiente **não** sai por aqui: ele tem portão próprio na
    // seção 5.7 (`/central/acesso`), e esta tela não o consulta.
    assert.equal('dominio' in producao, false);
    assert.equal(producao.janelaManutencao, 'domingo, 2h às 5h');
    assert.deepEqual(
      producao.recursos.map((r) => r.rotulo),
      ['Memória', 'vCPU'],
    );
    assert.equal(producao.recursos.find((r) => r.rotulo === 'vCPU')?.quantidade, '4 vCPU');

    const homologacao = infra.ambientes.find((a) => a.nome === 'Homologação');
    assert.ok(homologacao);
    assert.equal(homologacao.status, 'EM_MANUTENCAO');
    // O provedor do ambiente só é dito quando difere do da configuração.
    assert.equal(homologacao.provedor, 'Magalu Cloud');
    assert.equal(producao.provedor, null);
    assert.deepEqual(
      homologacao.recursos.map((r) => r.id),
      ['res_homo'],
    );
  });

  test('o recurso de um ambiente não aparece no outro', () => {
    const c = cenarioCompleto();
    const infra = minhaInfraestrutura(c.db, c.ctxClienteA);
    assert.ok(infra);

    const producao = infra.ambientes.find((a) => a.nome === 'Produção');
    assert.ok(producao);
    assert.equal(
      producao.recursos.some((r) => r.id === 'res_homo'),
      false,
    );
  });

  test('ambiente e recurso excluídos ficam fora', () => {
    const c = cenarioCompleto();
    c.db.run('UPDATE resources SET excluido_em = ? WHERE id = ?', [AGORA, 'res_ram']);
    c.db.run('UPDATE environments SET excluido_em = ? WHERE id = ?', [AGORA, 'env_homo']);

    const infra = minhaInfraestrutura(c.db, c.ctxClienteA);
    assert.ok(infra);
    assert.deepEqual(
      infra.ambientes.map((a) => a.id),
      ['env_prod'],
    );
    const unico = infra.ambientes[0];
    assert.ok(unico);
    assert.deepEqual(
      unico.recursos.map((r) => r.id),
      ['res_cpu'],
    );
  });

  test('configuração encerrada não é a atual', () => {
    const c = cenarioCompleto();
    c.db.run('UPDATE infrastructures SET vigencia_fim = ? WHERE id = ?', ['2026-06-30', 'inf_a']);

    assert.equal(minhaInfraestrutura(c.db, c.ctxClienteA), null);
  });
});

describe('os dois modelos de responsabilidade na Central (seção 5.6)', () => {
  test('com a Flex faturando, cada item tem valor e a soma aparece', () => {
    const c = cenarioCompleto();
    const infra = minhaInfraestrutura(c.db, c.ctxClienteA);
    assert.ok(infra);

    assert.equal(infra.apresentacao.exibeCobrancaDaFlex, true);
    assert.equal(infra.apresentacao.totalMensalCentavos, 75_000);
    // Um recurso sem valor informado: a soma é parcial e diz isso.
    assert.equal(infra.apresentacao.itensSemValor, 1);
    assert.equal(infra.apresentacao.totalParcial, true);

    const producao = infra.ambientes.find((a) => a.nome === 'Produção');
    assert.equal(producao?.recursos.find((r) => r.rotulo === 'vCPU')?.custoMensal, 'R$ 450,00');
  });

  test('pago direto ao provedor: nenhum valor atravessa, nem por item nem no total', () => {
    const c = cenarioDuasEmpresas();
    criarInfra(c, 'inf_a', 'org_a', 'CLIENTE_DIRETO');
    criarAmbiente(c, 'env_prod', 'org_a', 'inf_a', 'Produção');
    // Valor em recurso sob CLIENTE_DIRETO é barrado pelo banco (migração 025),
    // então o cenário honesto é o recurso sem valor — e a tela continua sem
    // simular cobrança da Flex.
    criarRecurso(c, 'res_cpu', 'org_a', 'env_prod', { custo: null });

    const infra = minhaInfraestrutura(c.db, c.ctxClienteA);
    assert.ok(infra);
    assert.equal(infra.apresentacao.exibeCobrancaDaFlex, false);
    assert.equal(infra.apresentacao.totalMensalCentavos, null);
    assert.equal(infra.apresentacao.totalParcial, false);
    assert.equal(infra.apresentacao.caminhoUpgrade, 'SOLICITACAO_TECNICA');
    for (const ambiente of infra.ambientes) {
      for (const recurso of ambiente.recursos) {
        assert.equal(recurso.custoMensal, null);
      }
    }
  });

  test('valor legado não vaza no modelo do provedor, mesmo sem o gatilho', () => {
    const c = cenarioDuasEmpresas();
    criarInfra(c, 'inf_a', 'org_a', 'FATURADO_FLEX');
    criarAmbiente(c, 'env_prod', 'org_a', 'inf_a', 'Produção');
    criarRecurso(c, 'res_cpu', 'org_a', 'env_prod', { custo: 45_000 });
    // O pior caso: o banco já barra esta troca (migração 025), e aqui o gatilho
    // é derrubado de propósito para provar a segunda tranca — a do lado de quem
    // desenha. Dado legado de antes da migração chegaria exatamente assim.
    c.db.run('DROP TRIGGER trg_infrastructures_cliente_direto_sem_valor');
    c.db.run(
      'UPDATE infrastructures SET responsabilidade_financeira = ?, atualizado_em = ? WHERE id = ?',
      ['CLIENTE_DIRETO', AGORA, 'inf_a'],
    );

    const infra = minhaInfraestrutura(c.db, c.ctxClienteA);
    assert.ok(infra);
    assert.equal(infra.apresentacao.exibeCobrancaDaFlex, false);
    assert.equal(infra.apresentacao.totalMensalCentavos, null);
    assert.equal(infra.ambientes[0]?.recursos[0]?.custoMensal, null);
  });
});

describe('guarda e isolamento da leitura na Central', () => {
  test('usuário da Flex com infra.ler não entra por esta porta', () => {
    const c = cenarioCompleto();
    assert.throws(() => minhaInfraestrutura(c.db, c.ctxFlex), EscopoIncorretoError);
    assert.equal(podeVerInfraestrutura(c.ctxFlex), false);
  });

  test('perfil da empresa sem infra.ler é recusado', () => {
    const c = cenarioCompleto();
    const financeiro = ctxComPapel(c.db, 'CLIENTE_FINANCEIRO', 'org_a');
    assert.equal(podeVerInfraestrutura(financeiro), false);
    assert.throws(() => minhaInfraestrutura(c.db, financeiro), PermissaoNegadaError);
  });

  test('os perfis que veem infraestrutura leem a própria empresa', () => {
    const c = cenarioCompleto();
    for (const papel of ['CLIENTE_ADMIN', 'CLIENTE_TECNICO', 'CLIENTE_CONSULTA']) {
      const ctx = ctxComPapel(c.db, papel, 'org_a');
      assert.equal(podeVerInfraestrutura(ctx), true, papel);
      const infra = minhaInfraestrutura(c.db, ctx);
      assert.ok(infra, papel);
      assert.equal(infra.ambientes.length, 2, papel);
    }
  });

  test('a empresa vizinha não vê nada desta configuração', () => {
    const c = cenarioCompleto();
    assert.equal(minhaInfraestrutura(c.db, c.ctxClienteB), null);

    // E com configuração própria, vê só a sua.
    criarInfra(c, 'inf_b', 'org_b', 'CLIENTE_DIRETO', { provedor: 'Oracle Cloud' });
    criarAmbiente(c, 'env_b', 'org_b', 'inf_b', 'Produção Beta');
    criarRecurso(c, 'res_b', 'org_b', 'env_b', { custo: null });

    const beta = minhaInfraestrutura(c.db, c.ctxClienteB);
    assert.ok(beta);
    assert.equal(beta.provedor, 'Oracle Cloud');
    assert.deepEqual(
      beta.ambientes.map((a) => a.id),
      ['env_b'],
    );
    assert.equal(beta.ambientes[0]?.recursos.length, 1);
    assert.equal(beta.ambientes[0]?.recursos[0]?.id, 'res_b');
  });

  test('ambiente de outra empresa pendurado na configuração não entra', () => {
    const c = cenarioCompleto();
    // Dado torto que a FK composta impede pela via normal: escrito à força para
    // provar que o `organization_id` no WHERE é o que segura o recorte.
    c.db.run('PRAGMA foreign_keys = OFF');
    criarAmbiente(c, 'env_invasor', 'org_b', 'inf_a', 'Produção Beta');
    criarRecurso(c, 'res_invasor', 'org_b', 'env_invasor', { custo: null });
    c.db.run('PRAGMA foreign_keys = ON');

    const infra = minhaInfraestrutura(c.db, c.ctxClienteA);
    assert.ok(infra);
    assert.equal(
      infra.ambientes.some((a) => a.id === 'env_invasor'),
      false,
    );
    assert.equal(infra.apresentacao.totalMensalCentavos, 75_000);
    assert.equal(infra.ambientesOmitidos, 0);
  });
});

describe('o que a Central não mostra', () => {
  test('usuário de outra empresa apontado como responsável não vira nome na tela', () => {
    const c = cenarioDuasEmpresas();
    criarInfra(c, 'inf_a', 'org_a', 'FATURADO_FLEX', { responsavel: null });
    // Dado torto: o responsável técnico é da Flex (migração 024), e aqui a
    // coluna aponta para um usuário **cliente** da outra empresa.
    c.db.run('UPDATE infrastructures SET responsavel_user_id = ? WHERE id = ?', ['usr_b', 'inf_a']);

    const infra = minhaInfraestrutura(c.db, c.ctxClienteA);
    assert.ok(infra);
    assert.equal(infra.responsavelNome, null);
  });


  test('identificador de instância, IP e nota interna ficam fora da leitura', () => {
    const c = cenarioCompleto();
    const infra = minhaInfraestrutura(c.db, c.ctxClienteA);
    assert.ok(infra);

    const serializado = JSON.stringify(infra);
    assert.equal(serializado.includes('i-0abc123segredo'), false);
    assert.equal(serializado.includes('203.0.113.7'), false);
    assert.equal(serializado.includes('Nota interna'), false);
  });
});

describe('estados vazios e lista cortada', () => {
  test('empresa sem configuração recebe null', () => {
    const c = cenarioDuasEmpresas();
    assert.equal(minhaInfraestrutura(c.db, c.ctxClienteA), null);
  });

  test('configuração sem ambiente não inventa ambiente', () => {
    const c = cenarioDuasEmpresas();
    criarInfra(c, 'inf_a', 'org_a', 'FATURADO_FLEX');

    const infra = minhaInfraestrutura(c.db, c.ctxClienteA);
    assert.ok(infra);
    assert.deepEqual(infra.ambientes, []);
    // Sem recurso nenhum não há soma: a tela trata lista vazia como "ainda não
    // há valor a somar", e não como "a sua infraestrutura custa R$ 0,00".
    assert.deepEqual(infra.apresentacao.itens, []);
    assert.equal(infra.apresentacao.totalMensalCentavos, null);
    assert.equal(infra.apresentacao.totalParcial, false);
  });

  test('configuração só com recurso sem valor informado não vira "R$ 0,00"', () => {
    const c = cenarioDuasEmpresas();
    criarInfra(c, 'inf_a', 'org_a', 'FATURADO_FLEX');
    criarAmbiente(c, 'env_a', 'org_a', 'inf_a', 'Produção');
    criarRecurso(c, 'res_1', 'org_a', 'env_a', { rotulo: 'vCPU', custo: null });
    criarRecurso(c, 'res_2', 'org_a', 'env_a', { rotulo: 'Memória', custo: null });

    const infra = minhaInfraestrutura(c.db, c.ctxClienteA);
    assert.ok(infra);
    assert.equal(infra.apresentacao.itens.length, 2);
    // Dois recursos cadastrados e nenhum valor informado é ausência de valor,
    // não cobrança de zero: a tela não pode escrever "R$ 0,00 por mês".
    assert.equal(infra.apresentacao.totalMensalCentavos, null);
    assert.equal(infra.apresentacao.itensSemValor, 2);
  });

  test('ambiente sem recurso diz que não há recurso detalhado', () => {
    const c = cenarioDuasEmpresas();
    criarInfra(c, 'inf_a', 'org_a', 'FATURADO_FLEX');
    criarAmbiente(c, 'env_prod', 'org_a', 'inf_a', 'Produção');

    const infra = minhaInfraestrutura(c.db, c.ctxClienteA);
    assert.ok(infra);
    assert.deepEqual(infra.ambientes[0]?.recursos, []);
    assert.equal(infra.ambientes[0]?.recursosOmitidos, 0);
  });

  test('passado o teto de recursos, a leitura declara o corte e a soma é parcial', () => {
    const c = cenarioDuasEmpresas();
    criarInfra(c, 'inf_a', 'org_a', 'FATURADO_FLEX');
    criarAmbiente(c, 'env_prod', 'org_a', 'inf_a', 'Produção');
    const quantos = LIMITE_RECURSOS_NA_CENTRAL + 3;
    for (let i = 0; i < quantos; i += 1) {
      criarRecurso(c, `res_${String(i).padStart(3, '0')}`, 'org_a', 'env_prod', {
        rotulo: `Recurso ${String(i).padStart(3, '0')}`,
        custo: 1_000,
      });
    }

    const infra = minhaInfraestrutura(c.db, c.ctxClienteA);
    assert.ok(infra);
    assert.equal(infra.ambientes[0]?.recursos.length, LIMITE_RECURSOS_NA_CENTRAL);
    assert.equal(infra.ambientes[0]?.recursosOmitidos, 3);
    assert.equal(infra.apresentacao.itensOmitidos, 3);
    assert.equal(infra.apresentacao.totalParcial, true);
    // A soma é a dos itens lidos, e vem marcada como parcial: o erro a evitar é
    // chamar de "total" um número menor que a fatura.
    assert.equal(infra.apresentacao.totalMensalCentavos, LIMITE_RECURSOS_NA_CENTRAL * 1_000);
  });
});
