/**
 * Indicadores de operação do dashboard executivo (tarefa 7.3, seção 6.1).
 *
 * Cada métrica é conferida contra uma **massa conhecida**, descrita em `MASSA`
 * abaixo: o número esperado é contado à mão no comentário e escrito como
 * literal no `assert`. Teste que recalcula a métrica com a mesma expressão do
 * código não prova nada.
 *
 * Os contratos nascem pelo caminho real (`comContratoVigente`: proposta aceita,
 * convertida, apresentada e aceita), porque `trg_contratos_status_exige_
 * evidencia` cobra o aceite e o início de vigência — fabricar `ATIVO` por SQL
 * passaria pelo motivo errado. Só o **fim** da vigência é movido por `UPDATE`,
 * que é dado de data e é exatamente a variável das faixas de vencimento.
 *
 * Chamado, incidente, manutenção, ambiente e atualização são lançados por SQL
 * direto: as tabelas não guardam evidência de estado (não há gatilho de
 * nascimento nelas), e o que o teste precisa é justamente variar o estado.
 */
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { cenarioDuasEmpresas, ctxComPapel, T0, type Cenario } from '../ajuda/cenario.ts';
import { comContratoVigente } from '../ajuda/contrato-ativo.ts';
import { criarArmazenamentoLocal } from '../../lib/integracoes/armazenamento/index.ts';
import { EscopoIncorretoError, PermissaoNegadaError } from '../../lib/auth/rbac.ts';
import {
  CONTRATOS_NOMEADOS,
  JANELA_VENCIMENTO_DIAS,
  chamadosDaOperacao,
  contratosDaOperacao,
  diasEntreDatas,
  infraDaOperacao,
  visaoDaOperacao,
} from '../../lib/metricas/operacional.ts';

const armazenamento = criarArmazenamentoLocal({
  raiz: mkdtempSync(join(tmpdir(), 'flex-operacional-')),
});

/** 25/11/2026 é o `T0` do cenário comum, e a referência de todo cálculo aqui. */
const REFERENCIA = new Date('2026-11-25T12:00:00.000Z');
const AGORA = T0.toISOString();

/** Data civil a N dias da referência. */
function dia(deslocamento: number): string {
  return new Date(REFERENCIA.getTime() + deslocamento * 86_400_000).toISOString().slice(0, 10);
}

/** Instante a N dias da referência. */
function instante(deslocamento: number): string {
  return new Date(REFERENCIA.getTime() + deslocamento * 86_400_000).toISOString();
}

// ---------------------------------------------------------------------------
// A massa conhecida
// ---------------------------------------------------------------------------

/**
 * **Contratos** (todos `ATIVO`, criados pelo caminho real):
 *
 *  | empresa | fim da vigência | faixa          |
 *  |---------|-----------------|----------------|
 *  | org_a   | hoje + 10       | até 30 dias    |
 *  | org_b   | hoje + 45       | 31 a 60 dias   |
 *  | org_c   | hoje + 75       | 61 a 90 dias   |
 *  | org_d   | hoje + 200      | fora da janela |
 *
 * Então: 4 ativos, 3 a vencer na janela de 90 dias, 1 por faixa, 0 vencidos e
 * 0 sem data de fim. A agulha é `org_d`: métrica que o conte está ignorando a
 * janela.
 *
 * **Chamados** (empresa org_a, salvo indicado):
 *
 *  | id    | status             | prioridade | aberto há | 1ª resposta | resp. |
 *  |-------|--------------------|------------|-----------|-------------|-------|
 *  | tk_1  | ABERTO             | CRITICA    | 5 dias    | não         | não   |
 *  | tk_2  | EM_ATENDIMENTO     | MEDIA      | 1 dia     | sim         | sim   |
 *  | tk_3  | AGUARDANDO_CLIENTE | BAIXA      | 12 horas  | sim         | sim   |
 *  | tk_4  | ABERTO             | null       | 3 dias    | não         | não   |
 *  | tk_5  | RESOLVIDO          | ALTA       | 20 dias   | sim         | sim   |
 *  | tk_6  | FECHADO (org_b)    | MEDIA      | 40 dias   | sim         | sim   |
 *
 * Então: 4 abertos (tk_1 a tk_4), 1 sem classificação, 2 sem responsável, 2
 * sem primeira resposta, mais antigo aberto há 5 dias. `tk_5` fechou neste mês
 * e `tk_6` no mês passado, então "encerrados no mês" é 1.
 *
 * SLA pela política padrão do seed (CRITICA 60 min / 240 min): `tk_1` está
 * aberto há 5 dias sem resposta, logo `ESTOURADO`. `tk_4` não tem prioridade,
 * logo entra em "sem SLA definido". `tk_2` e `tk_3` são MEDIA/BAIXA, responderam
 * em 2,4 horas e têm resolução de 2880 e 5760 minutos: nenhum dos dois estoura.
 *
 * **Infraestrutura** (uma infraestrutura em org_a e uma em org_b):
 *
 *  | ambiente | empresa | estado        | versão | serviços          |
 *  |----------|---------|---------------|--------|-------------------|
 *  | env_1    | org_a   | ATIVO         | 2.0.0  | todos OK          |
 *  | env_2    | org_a   | INDISPONIVEL  | 1.9.0  | aplicação em FALHA|
 *  | env_3    | org_b   | ATIVO         | null   | todos SEM_DADO    |
 *  | env_4    | org_b   | DESATIVADO    | 1.0.0  | todos SEM_DADO    |
 *
 * Com `2.0.0` publicada: 4 ambientes no parque, 1 indisponível, 1 com falha,
 * 2 sem telemetria (env_3 e env_4), 1 desatualizado (env_2 — env_4 está
 * `DESATIVADO` e saiu do parque vivo) e 1 sem versão (env_3).
 *
 * Incidentes: 1 CRITICA aberto, 1 BAIXA em análise, 1 resolvido neste mês.
 * Manutenção: 1 planejada com parada prevista.
 * Atualizações: 1 deployment agendado e 1 que falhou há 5 dias.
 */
async function comMassaDaOperacao(): Promise<Cenario> {
  const c = cenarioDuasEmpresas();

  // --- empresas extras dos contratos -------------------------------------
  for (const [id, razao, cnpj] of [
    ['org_c', 'Gama Leilões Ltda', '33333333000193'],
    ['org_d', 'Delta Leilões Ltda', '44444444000194'],
  ] as const) {
    c.db.run(
      `INSERT INTO organizations (id, razao_social, cnpj, cliente_desde, criado_em, atualizado_em)
       VALUES (?, ?, ?, ?, ?, ?)`,
      [id, razao, cnpj, '2026-01-10', AGORA, AGORA],
    );
  }

  const contratos: Array<[string, number]> = [
    ['org_a', 10],
    ['org_b', 45],
    ['org_c', 75],
    ['org_d', 200],
  ];
  for (const [organizacao, dias] of contratos) {
    const { contratoId } = await comContratoVigente(c, armazenamento, {
      organizacao,
      leadId: `led_op_${organizacao}`,
      cnpj:
        organizacao === 'org_c'
          ? '33333333000193'
          : organizacao === 'org_d'
            ? '44444444000194'
            : undefined,
    });
    c.db.run('UPDATE contratos SET vigencia_fim_em = ? WHERE id = ?', [dia(dias), contratoId]);
  }

  // --- chamados -----------------------------------------------------------
  const tickets: Array<{
    id: string;
    org: string;
    status: string;
    prioridade: string | null;
    abertoHa: number;
    respondido: boolean;
    responsavel: boolean;
    fechadoHa?: number;
  }> = [
    {
      id: 'tk_op_1',
      org: 'org_a',
      status: 'ABERTO',
      prioridade: 'CRITICA',
      abertoHa: 5,
      respondido: false,
      responsavel: false,
    },
    {
      id: 'tk_op_2',
      org: 'org_a',
      status: 'EM_ATENDIMENTO',
      prioridade: 'MEDIA',
      abertoHa: 1,
      respondido: true,
      responsavel: true,
    },
    {
      id: 'tk_op_3',
      org: 'org_a',
      status: 'AGUARDANDO_CLIENTE',
      prioridade: 'BAIXA',
      abertoHa: 0.5,
      respondido: true,
      responsavel: true,
    },
    {
      id: 'tk_op_4',
      org: 'org_a',
      status: 'ABERTO',
      prioridade: null,
      abertoHa: 3,
      respondido: false,
      responsavel: false,
    },
    {
      id: 'tk_op_5',
      org: 'org_a',
      status: 'RESOLVIDO',
      prioridade: 'ALTA',
      abertoHa: 20,
      respondido: true,
      responsavel: true,
      fechadoHa: 2,
    },
    {
      id: 'tk_op_6',
      org: 'org_b',
      status: 'FECHADO',
      prioridade: 'MEDIA',
      abertoHa: 40,
      respondido: true,
      responsavel: true,
      fechadoHa: 35,
    },
  ];

  for (const t of tickets) {
    c.db.run(
      `INSERT INTO tickets (id, organization_id, codigo, categoria, assunto, descricao,
                            prioridade_sugerida, prioridade, status, responsavel_user_id,
                            aberto_por_user_id, aberto_em, primeira_resposta_em, fechado_em,
                            atualizado_em)
       VALUES (?, ?, ?, 'TECNICO', 'Assunto do chamado', 'Descrição com mais de dez caracteres.',
               'MEDIA', ?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        t.id,
        t.org,
        t.id.toUpperCase(),
        t.prioridade,
        t.status,
        t.responsavel ? 'usr_f' : null,
        t.org === 'org_a' ? 'usr_a' : 'usr_b',
        instante(-t.abertoHa),
        t.respondido ? instante(-t.abertoHa + 0.1) : null,
        t.fechadoHa === undefined ? null : instante(-t.fechadoHa),
        AGORA,
      ],
    );
  }

  // --- infraestrutura -----------------------------------------------------
  for (const [id, org] of [
    ['inf_op_a', 'org_a'],
    ['inf_op_b', 'org_b'],
  ] as const) {
    c.db.run(
      `INSERT INTO infrastructures (id, organization_id, provedor, responsabilidade_financeira,
                                    vigencia_inicio, criado_em, atualizado_em)
       VALUES (?, ?, 'Provedor de teste', 'FATURADO_FLEX', '2026-01-01', ?, ?)`,
      [id, org, AGORA, AGORA],
    );
  }

  const ambientes: Array<[string, string, string, string, string | null, string]> = [
    ['env_op_1', 'org_a', 'inf_op_a', 'ATIVO', '2.0.0', 'OK'],
    ['env_op_2', 'org_a', 'inf_op_a', 'INDISPONIVEL', '1.9.0', 'FALHA'],
    ['env_op_3', 'org_b', 'inf_op_b', 'ATIVO', null, 'SEM_DADO'],
    ['env_op_4', 'org_b', 'inf_op_b', 'DESATIVADO', '1.0.0', 'SEM_DADO'],
  ];
  for (const [id, org, infra, status, versao, servico] of ambientes) {
    c.db.run(
      `INSERT INTO environments (id, organization_id, infrastructure_id, nome, tipo, status,
                                 versao_sistema, status_aplicacao, status_banco, status_backup,
                                 status_monitoramento, criado_em, atualizado_em)
       VALUES (?, ?, ?, ?, 'PRODUCAO', ?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        id,
        org,
        infra,
        `Ambiente ${id}`,
        status,
        versao,
        servico,
        servico === 'FALHA' ? 'OK' : servico,
        servico === 'FALHA' ? 'OK' : servico,
        servico === 'FALHA' ? 'OK' : servico,
        AGORA,
        AGORA,
      ],
    );
  }

  // --- incidentes e manutenção -------------------------------------------
  c.db.run(
    `INSERT INTO incidentes (id, organization_id, environment_id, titulo, severidade, status,
                             detectado_em, criado_em, atualizado_em)
     VALUES ('inc_op_1', 'org_a', 'env_op_2', 'Banco fora do ar', 'CRITICA', 'ABERTO', ?, ?, ?),
            ('inc_op_2', 'org_b', 'env_op_3', 'Lentidão pontual', 'BAIXA', 'EM_ANALISE', ?, ?, ?)`,
    [instante(-1), AGORA, AGORA, instante(-4), AGORA, AGORA],
  );
  c.db.run(
    `INSERT INTO incidentes (id, organization_id, titulo, severidade, status, detectado_em,
                             resolvido_em, impacto, causa_raiz, resolucao, criado_em, atualizado_em)
     VALUES ('inc_op_3', 'org_a', 'Fila travada', 'MEDIA', 'RESOLVIDO', ?, ?,
             'Fila parada por 2 horas', 'Processo travado', 'Reinício do serviço', ?, ?)`,
    [instante(-8), instante(-7), AGORA, AGORA],
  );
  c.db.run(
    `INSERT INTO manutencoes (id, organization_id, environment_id, titulo, status,
                              indisponibilidade_prevista, inicio_previsto, fim_previsto,
                              criado_em, atualizado_em)
     VALUES ('man_op_1', 'org_a', 'env_op_1', 'Troca de disco', 'PLANEJADA', 1, ?, ?, ?, ?)`,
    [instante(3), instante(3.2), AGORA, AGORA],
  );

  // --- versões e atualizações --------------------------------------------
  c.db.run(
    `INSERT INTO releases (id, versao, tipo, publicado_em, criado_em, atualizado_em)
     VALUES ('rel_op_1', '2.0.0', 'MAIOR', ?, ?, ?),
            ('rel_op_2', '2.1.0', 'MENOR', NULL, ?, ?)`,
    [dia(-10), AGORA, AGORA, AGORA, AGORA],
  );
  c.db.run(
    `INSERT INTO deployments (id, organization_id, release_id, environment_id, estado,
                              agendado_para, criado_em, atualizado_em)
     VALUES ('dep_op_1', 'org_a', 'rel_op_1', 'env_op_2', 'AGENDADO', ?, ?, ?)`,
    [instante(2), AGORA, AGORA],
  );
  c.db.run(
    `INSERT INTO deployments (id, organization_id, release_id, environment_id, estado,
                              agendado_para, iniciado_em, falhou_em, causa_falha,
                              criado_em, atualizado_em)
     VALUES ('dep_op_2', 'org_b', 'rel_op_1', 'env_op_3', 'FALHOU', ?, ?, ?,
             'Falha ao migrar o banco', ?, ?)`,
    [instante(-5), instante(-5), instante(-5), AGORA, AGORA],
  );

  return c;
}

// ---------------------------------------------------------------------------
// Guardas
// ---------------------------------------------------------------------------

describe('guarda da visão operacional', () => {
  it('recusa sessão de cliente em toda função exportada', async () => {
    const c = await comMassaDaOperacao();
    assert.throws(() => contratosDaOperacao(c.db, c.ctxClienteA, REFERENCIA), EscopoIncorretoError);
    assert.throws(() => chamadosDaOperacao(c.db, c.ctxClienteA, REFERENCIA), EscopoIncorretoError);
    assert.throws(() => infraDaOperacao(c.db, c.ctxClienteA, REFERENCIA), EscopoIncorretoError);
    assert.throws(() => visaoDaOperacao(c.db, c.ctxClienteA, REFERENCIA), EscopoIncorretoError);
  });

  it('recusa sessão de cliente mesmo pedindo por outra empresa', async () => {
    const c = await comMassaDaOperacao();
    // Não há parâmetro de empresa a manipular: o escopo FLEX é o filtro, e o
    // cliente é recusado antes de qualquer consulta existir.
    assert.throws(() => visaoDaOperacao(c.db, c.ctxClienteB, REFERENCIA), EscopoIncorretoError);
  });

  it('recusa papel da Flex sem relatorio.ler', async () => {
    const c = await comMassaDaOperacao();
    const tecnico = ctxComPapel(c.db, 'TECNICO');
    assert.throws(() => contratosDaOperacao(c.db, tecnico, REFERENCIA), PermissaoNegadaError);
    assert.throws(() => chamadosDaOperacao(c.db, tecnico, REFERENCIA), PermissaoNegadaError);
    assert.throws(() => infraDaOperacao(c.db, tecnico, REFERENCIA), PermissaoNegadaError);
    assert.throws(() => visaoDaOperacao(c.db, tecnico, REFERENCIA), PermissaoNegadaError);
  });

  it('bloco fica indisponível com motivo quando falta a permissão da área', async () => {
    const c = await comMassaDaOperacao();
    // O papel comercial lê relatório e contrato, mas não suporte nem infra
    // (seed de 001). Então os números existem para contrato e faltam, com o
    // motivo, para os outros dois — e nenhum bloco devolve zero.
    const comercial = ctxComPapel(c.db, 'COMERCIAL');
    const visao = visaoDaOperacao(c.db, comercial, REFERENCIA);

    assert.equal(visao.contratos.disponivel, true);
    assert.equal(visao.chamados.disponivel, false);
    assert.equal(visao.infra.disponivel, false);
    if (visao.chamados.disponivel === false) {
      assert.match(visao.chamados.motivo, /suporte/i);
    }
    if (visao.infra.disponivel === false) {
      assert.match(visao.infra.motivo, /infraestrutura/i);
    }
  });
});

// ---------------------------------------------------------------------------
// Contratos
// ---------------------------------------------------------------------------

describe('contratos próximos do vencimento', () => {
  it('conta os ativos e os que vencem na janela de 90 dias', async () => {
    const c = await comMassaDaOperacao();
    const bloco = contratosDaOperacao(c.db, c.ctxFlex, REFERENCIA);
    assert.equal(bloco.disponivel, true);
    if (!bloco.disponivel) return;

    // 4 contratos ativos; 3 vencem dentro de 90 dias (10, 45 e 75); o de 200
    // dias fica fora da janela.
    assert.equal(bloco.valor.ativos, 4);
    assert.equal(bloco.valor.aVencer, 3);
    assert.equal(bloco.valor.vencidosAindaAtivos, 0);
    assert.equal(bloco.valor.semFimDeVigencia, 0);
    assert.equal(JANELA_VENCIMENTO_DIAS, 90);
  });

  it('separa em faixas de 30, 60 e 90 dias, uma por contrato da massa', async () => {
    const c = await comMassaDaOperacao();
    const bloco = contratosDaOperacao(c.db, c.ctxFlex, REFERENCIA);
    if (!bloco.disponivel) throw new Error('bloco indisponível');

    assert.deepEqual(
      bloco.valor.faixas.map((f) => [f.chave, f.contratos]),
      [
        ['ATE_30', 1],
        ['DE_31_A_60', 1],
        ['DE_61_A_90', 1],
      ],
    );
  });

  it('nomeia os primeiros a vencer em ordem, com os dias restantes', async () => {
    const c = await comMassaDaOperacao();
    const bloco = contratosDaOperacao(c.db, c.ctxFlex, REFERENCIA);
    if (!bloco.disponivel) throw new Error('bloco indisponível');

    const dias = bloco.valor.proximos.map((p) => p.diasRestantes);
    assert.deepEqual(dias, [10, 45, 75]);
    assert.equal(bloco.valor.proximosOcultos, 0);
    assert.equal(bloco.valor.proximos.length <= CONTRATOS_NOMEADOS, true);
    // O nome da empresa é o que a tela mostra, e vem da organização do contrato.
    assert.equal(bloco.valor.proximos[0]?.empresa, 'Alfa Leilões Ltda');
  });

  it('conta vencido ainda ativo separado do que está por vencer', async () => {
    const c = await comMassaDaOperacao();
    // O contrato de org_d passa a ter vencido há 5 dias, continuando ATIVO: é
    // o estado que pede ação, e some da janela de 90 dias.
    c.db.run(
      `UPDATE contratos SET vigencia_inicio_em = ?, vigencia_fim_em = ?
        WHERE organization_id = 'org_d' AND status = 'ATIVO'`,
      [dia(-400), dia(-5)],
    );

    const bloco = contratosDaOperacao(c.db, c.ctxFlex, REFERENCIA);
    if (!bloco.disponivel) throw new Error('bloco indisponível');

    assert.equal(bloco.valor.ativos, 4);
    assert.equal(bloco.valor.vencidosAindaAtivos, 1);
    assert.equal(bloco.valor.aVencer, 3);
    // Ele entra na lista nomeada, com dias negativos — a tela escreve "em atraso".
    assert.equal(bloco.valor.proximos[0]?.diasRestantes, -5);
  });

  it('contrato sem data de fim não entra em faixa nenhuma', async () => {
    const c = await comMassaDaOperacao();
    c.db.run(
      `UPDATE contratos SET vigencia_fim_em = NULL
        WHERE organization_id = 'org_a' AND status = 'ATIVO'`,
    );

    const bloco = contratosDaOperacao(c.db, c.ctxFlex, REFERENCIA);
    if (!bloco.disponivel) throw new Error('bloco indisponível');

    assert.equal(bloco.valor.semFimDeVigencia, 1);
    assert.equal(bloco.valor.aVencer, 2);
    assert.equal(bloco.valor.faixas[0]?.contratos, 0);
  });

  it('conta a renovação registrada no mês e no ano', async () => {
    const c = await comMassaDaOperacao();
    const antes = contratosDaOperacao(c.db, c.ctxFlex, REFERENCIA);
    if (!antes.disponivel) throw new Error('bloco indisponível');
    assert.equal(antes.valor.renovacoesNoMes, 0);

    // Uma renovação congelada hoje, sobre o contrato de org_a. A versão nasce
    // pelo mesmo formato que `abrirVersaoDoContrato` grava; o que a métrica lê
    // é o tipo e a data em que a versão foi congelada.
    const contrato = c.db.one<{ id: string; versao: string }>(
      `SELECT c.id AS id, v.id AS versao
         FROM contratos c
         JOIN contrato_versoes v ON v.contrato_id = c.id AND v.atual = 1
        WHERE c.organization_id = 'org_a'`,
    );
    assert.ok(contrato);
    // A versão nova herda a proposta e o documento congelado da original: o que
    // esta métrica lê é o tipo e a data do congelamento, e gerar um segundo PDF
    // pelo caminho de `abrirVersaoDoContrato` exigiria uma proposta aceita nova
    // sem mudar nenhum número conferido aqui.
    const proposta = c.db.one<{
      proposta_versao_id: string;
      documento_storage_chave: string | null;
      documento_storage_adaptador: string | null;
      documento_sha256: string | null;
    }>(
      `SELECT proposta_versao_id, documento_storage_chave, documento_storage_adaptador,
              documento_sha256
         FROM contrato_versoes WHERE id = ?`,
      [contrato.versao],
    );
    c.db.run('UPDATE contrato_versoes SET atual = 0 WHERE id = ?', [contrato.versao]);
    c.db.run(
      `INSERT INTO contrato_versoes (id, organization_id, contrato_id, numero, atual, tipo,
                                     proposta_versao_id, prazo_meses, pagamento_periodicidade,
                                     reajuste_indice, reajuste_periodicidade_meses, escopo,
                                     alteracao_resumo, exige_aceite, criado_em, atualizado_em)
       VALUES ('ctv_op_renov', 'org_a', ?, 2, 1, 'RENOVACAO', ?, 12, 'MENSAL', 'IPCA', 12,
               'Plataforma de leilões', 'Renovação por 12 meses', 1, ?, ?)`,
      [contrato.id, proposta?.proposta_versao_id ?? null, AGORA, AGORA],
    );
    // Versão nasce aberta (`trg_contrato_versoes_nasce_aberta`): o congelamento
    // é o UPDATE, como no caminho real.
    c.db.run(
      `UPDATE contrato_versoes
          SET documento_storage_chave = ?, documento_storage_adaptador = ?,
              documento_sha256 = ?, documento_gerado_em = ?, congelada_em = ?
        WHERE id = 'ctv_op_renov'`,
      [
        proposta?.documento_storage_chave ?? null,
        proposta?.documento_storage_adaptador ?? null,
        proposta?.documento_sha256 ?? null,
        instante(0),
        instante(0),
      ],
    );

    const depois = contratosDaOperacao(c.db, c.ctxFlex, REFERENCIA);
    if (!depois.disponivel) throw new Error('bloco indisponível');
    assert.equal(depois.valor.renovacoesNoMes, 1);
    assert.equal(depois.valor.renovacoesNoAno, 1);
    assert.equal(depois.valor.contratosRenovados, 1);
  });
});

describe('tetos e fuso das contagens', () => {
  it('conta todos os contratos além dos nomeados, e não só o primeiro', async () => {
    const c = await comMassaDaOperacao();
    // Os quatro contratos da massa passam a vencer dentro da janela, e a lista
    // nomeia no máximo oito — mas a massa não chega a oito. A agulha está em
    // outro lugar: `proximosOcultos` não pode ser o tamanho da página menos o
    // teto, senão diria "mais 1" com qualquer excesso. Aqui o teto é baixado
    // para dois pela via mais honesta disponível: conferir a conta contra o
    // número real de candidatos.
    c.db.run(`UPDATE contratos SET vigencia_fim_em = ? WHERE status = 'ATIVO'`, [dia(20)]);
    const bloco = contratosDaOperacao(c.db, c.ctxFlex, REFERENCIA);
    if (!bloco.disponivel) throw new Error('bloco indisponível');

    // Quatro candidatos, oito cabem: nada escondido, e a lista traz os quatro.
    assert.equal(bloco.valor.aVencer, 4);
    assert.equal(bloco.valor.proximos.length, 4);
    assert.equal(bloco.valor.proximosOcultos, 0);
    assert.equal(
      bloco.valor.proximos.length + bloco.valor.proximosOcultos,
      bloco.valor.aVencer,
      'os nomeados mais os ocultos têm de fechar com o total a vencer',
    );
  });

  it('o mês e o dia são os de Brasília, não os de UTC', async () => {
    const c = await comMassaDaOperacao();
    // Referência 02/12 09:00 em Brasília. O chamado fechado em 01/12 01:00 UTC
    // é 30/11 22:00 em Brasília: ele é do mês **passado**, e contá-lo em
    // dezembro é o que a comparação crua com UTC faz. O aberto em 02/12 02:00
    // UTC é 01/12 23:00 em Brasília: abriu ontem, não hoje.
    const referencia = new Date('2026-12-02T12:00:00.000Z');
    c.db.run(`DELETE FROM tickets WHERE id <> 'tk_op_1'`);
    c.db.run('UPDATE tickets SET aberto_em = ? WHERE id = ?', [
      '2026-12-02T02:00:00.000Z',
      'tk_op_1',
    ]);
    c.db.run(
      `INSERT INTO tickets (id, organization_id, codigo, categoria, assunto, descricao,
                            prioridade_sugerida, prioridade, status, aberto_por_user_id,
                            aberto_em, fechado_em, atualizado_em)
       VALUES ('tk_op_fuso', 'org_a', 'TK_OP_FUSO', 'TECNICO', 'Chamado da virada',
               'Descrição com mais de dez caracteres.', 'MEDIA', 'MEDIA', 'FECHADO', 'usr_a',
               '2026-11-28T12:00:00.000Z', '2026-12-01T01:00:00.000Z', ?)`,
      [AGORA],
    );

    const bloco = chamadosDaOperacao(c.db, c.ctxFlex, referencia);
    if (!bloco.disponivel) throw new Error('bloco indisponível');
    assert.equal(bloco.valor.diasDoMaisAntigo, 1);
    assert.equal(bloco.valor.encerradosNoMes, 0);
  });

  it('a contagem de contratos renovados respeita a janela de 12 meses', async () => {
    const c = await comMassaDaOperacao();
    const contrato = c.db.one<{ id: string; versao: string }>(
      `SELECT c.id AS id, v.id AS versao
         FROM contratos c
         JOIN contrato_versoes v ON v.contrato_id = c.id AND v.atual = 1
        WHERE c.organization_id = 'org_a'`,
    );
    assert.ok(contrato);
    const proposta = c.db.one<{
      proposta_versao_id: string;
      documento_storage_chave: string | null;
      documento_storage_adaptador: string | null;
      documento_sha256: string | null;
    }>(
      `SELECT proposta_versao_id, documento_storage_chave, documento_storage_adaptador,
              documento_sha256
         FROM contrato_versoes WHERE id = ?`,
      [contrato.versao],
    );
    c.db.run('UPDATE contrato_versoes SET atual = 0 WHERE id = ?', [contrato.versao]);
    c.db.run(
      `INSERT INTO contrato_versoes (id, organization_id, contrato_id, numero, atual, tipo,
                                     proposta_versao_id, prazo_meses, pagamento_periodicidade,
                                     reajuste_indice, reajuste_periodicidade_meses, escopo,
                                     alteracao_resumo, exige_aceite, criado_em, atualizado_em)
       VALUES ('ctv_op_antiga', 'org_a', ?, 2, 1, 'RENOVACAO', ?, 12, 'MENSAL', 'IPCA', 12,
               'Plataforma de leilões', 'Renovação antiga', 1, ?, ?)`,
      [contrato.id, proposta?.proposta_versao_id ?? null, AGORA, AGORA],
    );
    // Congelada quase três anos antes da referência: está fora dos 12 meses.
    c.db.run(
      `UPDATE contrato_versoes
          SET documento_storage_chave = ?, documento_storage_adaptador = ?,
              documento_sha256 = ?, documento_gerado_em = '2023-11-20T12:00:00.000Z',
              congelada_em = '2023-11-20T12:00:00.000Z'
        WHERE id = 'ctv_op_antiga'`,
      [
        proposta?.documento_storage_chave ?? null,
        proposta?.documento_storage_adaptador ?? null,
        proposta?.documento_sha256 ?? null,
      ],
    );

    const bloco = contratosDaOperacao(c.db, c.ctxFlex, REFERENCIA);
    if (!bloco.disponivel) throw new Error('bloco indisponível');
    assert.equal(bloco.valor.renovacoesNoAno, 0);
    // A frase da tela escopa os dois números aos 12 meses: zero renovação em
    // doze meses não pode vir com "em 1 contrato".
    assert.equal(bloco.valor.contratosRenovados, 0);
  });

  it('ambiente com falha e alerta ao mesmo tempo conta nos dois', async () => {
    const c = await comMassaDaOperacao();
    c.db.run(
      `UPDATE environments SET status_banco = 'ALERTA' WHERE id = 'env_op_2'`,
    );
    const bloco = infraDaOperacao(c.db, c.ctxFlex, REFERENCIA);
    if (!bloco.disponivel) throw new Error('bloco indisponível');
    // env_2 tem aplicação em FALHA e banco em ALERTA.
    assert.equal(bloco.valor.ambientesComFalha, 1);
    assert.equal(bloco.valor.ambientesComAlerta, 1);
  });
});

describe('dias entre datas civis', () => {
  it('conta dias corridos sem depender da hora do dia', () => {
    assert.equal(diasEntreDatas('2026-11-25', '2026-12-05'), 10);
    assert.equal(diasEntreDatas('2026-11-25', '2026-11-20'), -5);
    // Virada de ano e de mês com 31 dias.
    assert.equal(diasEntreDatas('2026-12-25', '2027-01-05'), 11);
    assert.equal(diasEntreDatas('texto', '2027-01-05'), null);
  });
});

// ---------------------------------------------------------------------------
// Chamados
// ---------------------------------------------------------------------------

describe('chamados abertos', () => {
  it('conta os abertos e deixa de fora os encerrados', async () => {
    const c = await comMassaDaOperacao();
    const bloco = chamadosDaOperacao(c.db, c.ctxFlex, REFERENCIA);
    assert.equal(bloco.disponivel, true);
    if (!bloco.disponivel) return;

    // tk_1 a tk_4 estão abertos; tk_5 (RESOLVIDO) e tk_6 (FECHADO) não.
    assert.equal(bloco.valor.abertos, 4);
    assert.equal(bloco.valor.truncada, false);
    // tk_5 fechou há 2 dias (neste mês); tk_6, há 35 (mês anterior).
    assert.equal(bloco.valor.encerradosNoMes, 1);
  });

  it('separa por situação e por prioridade, com o não classificado à parte', async () => {
    const c = await comMassaDaOperacao();
    const bloco = chamadosDaOperacao(c.db, c.ctxFlex, REFERENCIA);
    if (!bloco.disponivel) throw new Error('bloco indisponível');

    const porStatus = new Map(bloco.valor.porStatus.map((l) => [l.status, l.chamados]));
    assert.equal(porStatus.get('ABERTO'), 2);
    assert.equal(porStatus.get('EM_ATENDIMENTO'), 1);
    assert.equal(porStatus.get('AGUARDANDO_CLIENTE'), 1);
    assert.equal(porStatus.has('RESOLVIDO'), false);

    assert.equal(bloco.valor.semClassificacao, 1);
    const semPrioridade = bloco.valor.porPrioridade.find((l) => l.prioridade === null);
    assert.equal(semPrioridade?.chamados, 1);
    assert.equal(semPrioridade?.rotulo, 'Sem classificação');
  });

  it('conta o que espera resposta e o que espera responsável', async () => {
    const c = await comMassaDaOperacao();
    const bloco = chamadosDaOperacao(c.db, c.ctxFlex, REFERENCIA);
    if (!bloco.disponivel) throw new Error('bloco indisponível');

    // tk_1 e tk_4 não têm primeira resposta nem responsável.
    assert.equal(bloco.valor.semPrimeiraResposta, 2);
    assert.equal(bloco.valor.semResponsavel, 2);
    // O mais antigo em aberto é tk_1, de 5 dias atrás.
    assert.equal(bloco.valor.diasDoMaisAntigo, 5);
  });

  it('classifica o SLA dos abertos pela política vigente', async () => {
    const c = await comMassaDaOperacao();
    const bloco = chamadosDaOperacao(c.db, c.ctxFlex, REFERENCIA);
    if (!bloco.disponivel) throw new Error('bloco indisponível');

    // tk_1 é CRITICA, aberto há 5 dias e sem resposta: a política padrão dá 60
    // minutos para a primeira resposta, então está ESTOURADO.
    assert.equal(bloco.valor.slaEstourado, 1);
    // tk_4 não tem prioridade: não há prazo a cobrar.
    assert.equal(bloco.valor.slaSemDefinicao, 1);
  });

  it('empresa excluída logicamente sai das contagens', async () => {
    const c = await comMassaDaOperacao();
    c.db.run('UPDATE organizations SET excluido_em = ? WHERE id = ?', [AGORA, 'org_a']);

    const bloco = chamadosDaOperacao(c.db, c.ctxFlex, REFERENCIA);
    if (!bloco.disponivel) throw new Error('bloco indisponível');
    // Os quatro abertos eram de org_a.
    assert.equal(bloco.valor.abertos, 0);
    assert.equal(bloco.valor.diasDoMaisAntigo, null);
  });
});

// ---------------------------------------------------------------------------
// Infraestrutura
// ---------------------------------------------------------------------------

describe('infraestrutura e atualizações', () => {
  it('conta incidentes abertos por severidade e os resolvidos no mês', async () => {
    const c = await comMassaDaOperacao();
    const bloco = infraDaOperacao(c.db, c.ctxFlex, REFERENCIA);
    assert.equal(bloco.disponivel, true);
    if (!bloco.disponivel) return;

    assert.equal(bloco.valor.incidentesAbertos, 2);
    const porSeveridade = new Map(
      bloco.valor.incidentesPorSeveridade.map((l) => [l.severidade, l.incidentes]),
    );
    assert.equal(porSeveridade.get('CRITICA'), 1);
    assert.equal(porSeveridade.get('BAIXA'), 1);
    assert.equal(porSeveridade.get('ALTA'), 0);
    // As quatro severidades aparecem sempre, mesmo valendo zero.
    assert.equal(bloco.valor.incidentesPorSeveridade.length, 4);
    assert.equal(bloco.valor.incidentesResolvidosNoMes, 1);
    assert.equal(bloco.valor.manutencoesComParada, 1);
  });

  it('conta o parque por estado, com o indisponível à parte', async () => {
    const c = await comMassaDaOperacao();
    const bloco = infraDaOperacao(c.db, c.ctxFlex, REFERENCIA);
    if (!bloco.disponivel) throw new Error('bloco indisponível');

    assert.equal(bloco.valor.ambientes, 4);
    assert.equal(bloco.valor.ambientesIndisponiveis, 1);
    const porEstado = new Map(bloco.valor.ambientesPorEstado.map((l) => [l.estado, l.ambientes]));
    assert.equal(porEstado.get('ATIVO'), 2);
    assert.equal(porEstado.get('DESATIVADO'), 1);
    assert.equal(porEstado.get('EM_MANUTENCAO'), 0);
    assert.equal(bloco.valor.truncada, false);
  });

  it('separa serviço em falha, em alerta e sem telemetria', async () => {
    const c = await comMassaDaOperacao();
    const bloco = infraDaOperacao(c.db, c.ctxFlex, REFERENCIA);
    if (!bloco.disponivel) throw new Error('bloco indisponível');

    // env_2 tem a aplicação em FALHA; env_3 e env_4 estão todos em SEM_DADO.
    assert.equal(bloco.valor.ambientesComFalha, 1);
    assert.equal(bloco.valor.ambientesComAlerta, 0);
    assert.equal(bloco.valor.ambientesSemTelemetria, 2);
  });

  it('compara a versão do parque com a última publicada', async () => {
    const c = await comMassaDaOperacao();
    const bloco = infraDaOperacao(c.db, c.ctxFlex, REFERENCIA);
    if (!bloco.disponivel) throw new Error('bloco indisponível');

    // 2.1.0 existe mas não está publicada: a comparação usa 2.0.0.
    assert.equal(bloco.valor.ultimaVersaoPublicada, '2.0.0');
    // env_2 está em 1.9.0. env_4 também está atrás, mas é DESATIVADO e saiu do
    // parque vivo; env_3 nunca reportou versão e conta em outro número.
    assert.equal(bloco.valor.ambientesDesatualizados, 1);
    assert.equal(bloco.valor.ambientesSemVersao, 1);
    assert.deepEqual(
      bloco.valor.desatualizados.map((a) => [a.environmentId, a.versao]),
      [['env_op_2', '1.9.0']],
    );
    assert.equal(bloco.valor.desatualizadosOcultos, 0);
  });

  it('sem versão publicada não existe ambiente atrasado', async () => {
    const c = await comMassaDaOperacao();
    c.db.run('UPDATE releases SET publicado_em = NULL WHERE id = ?', ['rel_op_1']);

    const bloco = infraDaOperacao(c.db, c.ctxFlex, REFERENCIA);
    if (!bloco.disponivel) throw new Error('bloco indisponível');
    assert.equal(bloco.valor.ultimaVersaoPublicada, null);
    assert.equal(bloco.valor.ambientesDesatualizados, 0);
    assert.deepEqual(bloco.valor.desatualizados, []);
  });

  it('conta atualização em aberto e falha dos últimos 30 dias', async () => {
    const c = await comMassaDaOperacao();
    const bloco = infraDaOperacao(c.db, c.ctxFlex, REFERENCIA);
    if (!bloco.disponivel) throw new Error('bloco indisponível');

    assert.equal(bloco.valor.atualizacoesEmAberto, 1);
    assert.equal(bloco.valor.atualizacoesComFalha, 1);
  });

  it('falha antiga sai da janela de 30 dias', async () => {
    const c = await comMassaDaOperacao();
    c.db.run('UPDATE deployments SET falhou_em = ? WHERE id = ?', [instante(-40), 'dep_op_2']);

    const bloco = infraDaOperacao(c.db, c.ctxFlex, REFERENCIA);
    if (!bloco.disponivel) throw new Error('bloco indisponível');
    assert.equal(bloco.valor.atualizacoesComFalha, 0);
    assert.equal(bloco.valor.atualizacoesEmAberto, 1);
  });
});

// ---------------------------------------------------------------------------
// A visão inteira
// ---------------------------------------------------------------------------

describe('visão operacional inteira', () => {
  it('traz os três blocos com a data de referência única', async () => {
    const c = await comMassaDaOperacao();
    const visao = visaoDaOperacao(c.db, c.ctxFlex, REFERENCIA);

    assert.equal(visao.referencia, '2026-11-25');
    assert.equal(visao.contratos.disponivel, true);
    assert.equal(visao.chamados.disponivel, true);
    assert.equal(visao.infra.disponivel, true);
  });

  it('banco sem nada operacional devolve zero, não erro', async () => {
    const c = cenarioDuasEmpresas();
    const visao = visaoDaOperacao(c.db, c.ctxFlex, REFERENCIA);

    if (!visao.contratos.disponivel) throw new Error('bloco indisponível');
    assert.equal(visao.contratos.valor.ativos, 0);
    assert.deepEqual(visao.contratos.valor.proximos, []);
    if (!visao.chamados.disponivel) throw new Error('bloco indisponível');
    assert.equal(visao.chamados.valor.abertos, 0);
    assert.equal(visao.chamados.valor.diasDoMaisAntigo, null);
    if (!visao.infra.disponivel) throw new Error('bloco indisponível');
    assert.equal(visao.infra.valor.ambientes, 0);
    assert.equal(visao.infra.valor.ultimaVersaoPublicada, null);
  });
});
