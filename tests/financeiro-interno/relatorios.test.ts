/**
 * Relatórios financeiros no Painel (seção 6.5; tarefa 5.12).
 *
 * As **faturas** são montadas direto nas tabelas de `021_financeiro.sql`, pelo
 * mesmo motivo da tarefa 5.10: a geração de fatura recorrente é da frente A, e
 * esperar por ela deixaria esta tarefa sem teste. Ainda assim nenhum estado é
 * fabricado — a fatura nasce `RASCUNHO` e cada transição passa pelos gatilhos,
 * que cobram a evidência de cada estado terminal.
 *
 * As **assinaturas** não têm esse atalho, e nem deveriam: três gatilhos exigem
 * contrato ativo, nascimento em `PENDENTE` e transição registrada. Elas vêm do
 * caminho real (`comContratoVigente` → `criarAssinaturaDoContrato` →
 * `mudarStatusDaAssinatura`), porque a projeção desta tarefa só vale se a
 * assinatura estiver cobrando de verdade.
 *
 * Os valores da massa são escolhidos para que **toda soma esperada seja
 * conferível de cabeça**: cada fatura é um múltiplo redondo, e os testes somam
 * as parcelas na asserção em vez de repetir um total mágico.
 */
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { cenarioDuasEmpresas, ctxComPapel, T0, type Cenario } from '../ajuda/cenario.ts';
import { comContratoVigente } from '../ajuda/contrato-ativo.ts';
import { criarArmazenamentoLocal } from '../../lib/integracoes/armazenamento/index.ts';
import type { Banco } from '../../lib/db/driver.ts';
import type { Contexto } from '../../lib/tenant/contexto.ts';
import { EscopoIncorretoError, PermissaoNegadaError } from '../../lib/auth/rbac.ts';
import {
  criarAssinaturaDoContrato,
  mudarStatusDaAssinatura,
} from '../../lib/financeiro/assinaturas.ts';
import {
  FAIXAS_ATRASO,
  HORIZONTE_PROJECAO_MESES,
  faixaDoAtraso,
} from '../../lib/financeiro/interno/relatorios-tipos.ts';
import {
  BASE_PADRAO,
  clientesComRelatorio,
  competenciasComRelatorio,
  exigirExportacaoDeRelatorio,
  filtroDeRelatorio,
  previsaoDeRecebimento,
  relatorioFinanceiro,
  relatorioSemRecorte,
  urlDeRelatorio,
  type FiltroRelatorio,
} from '../../lib/financeiro/interno/relatorios.ts';

/** 25/11/2026 é o `T0` do cenário comum. */
const HOJE = '2026-11-25';
const AGORA = T0;

const armazenamento = criarArmazenamentoLocal({
  raiz: mkdtempSync(join(tmpdir(), 'flex-relatorios-')),
});

const ATOR = {
  tipo: 'USUARIO' as const,
  userId: 'usr_f',
  nome: 'Caio (Flex)',
  email: 'caio@flex.test',
};
const ORIGEM = { area: 'PAINEL' as const, ip: '203.0.113.7', userAgent: 'teste' };

const FILTRO_VAZIO: FiltroRelatorio = {
  base: 'COMPETENCIA',
  de: null,
  ate: null,
  cliente: null,
  tipoReceita: null,
  situacao: null,
  busca: '',
};

function filtro(parcial: Partial<FiltroRelatorio> = {}): FiltroRelatorio {
  return { ...FILTRO_VAZIO, ...parcial };
}

// ---------------------------------------------------------------------------
// Semeadores
// ---------------------------------------------------------------------------

type Fatura = {
  id: string;
  org: string;
  numero: string;
  competencia: string;
  vencimento: string;
  /** Com assinatura = recorrente. */
  assinatura?: string | null;
  itens: Array<{ descricao: string; tipo: string; quantidade: number; unitario: number }>;
  status?: 'ABERTA' | 'PAGA' | 'VENCIDA' | 'ESTORNADA' | 'CANCELADA' | 'RASCUNHO';
  pagamentos?: Array<{ valor: number; status: 'PENDENTE' | 'PARCIAL' | 'RECEBIDO' }>;
};

/**
 * Marca a empresa como cliente. Só `cliente_desde`, e **não** `status`: mudar o
 * estado por SQL direto esbarra no gatilho que cobra a linha de
 * `organization_status_transicoes`, e inventar esse histórico à mão seria
 * inventar a prova.
 */
function promover(db: Banco, org: string): void {
  db.run('UPDATE organizations SET cliente_desde = ?, atualizado_em = ? WHERE id = ?', [
    '2026-01-10',
    T0.toISOString(),
    org,
  ]);
}

/**
 * Semeia uma fatura pelo caminho que o esquema permite: rascunho, itens,
 * abertura com o total conferido, pagamentos e, se for o caso, a transição
 * final. Os valores são todos centavos inteiros.
 */
function semearFatura(db: Banco, f: Fatura): void {
  const iso = T0.toISOString();
  // Cada transição precisa de `status_em` posterior ao anterior
  // (`trg_invoices_transicao`), então o semeador anda no relógio a cada passo.
  let passo = 0;
  const proximo = () => new Date(T0.getTime() + (passo += 1000)).toISOString();

  db.run(
    `INSERT INTO invoices (id, organization_id, subscription_id, numero, competencia,
                           status, status_em, vencimento_em, valor_total_centavos,
                           valor_pago_centavos, criado_em, atualizado_em)
     VALUES (?, ?, ?, ?, ?, 'RASCUNHO', ?, ?, 0, 0, ?, ?)`,
    [f.id, f.org, f.assinatura ?? null, f.numero, f.competencia, iso, f.vencimento, iso, iso],
  );

  let total = 0;
  f.itens.forEach((item, indice) => {
    total += item.quantidade * item.unitario;
    db.run(
      `INSERT INTO invoice_itens (id, organization_id, invoice_id, ordem, descricao,
                                  tipo_receita, quantidade, valor_unitario_centavos, criado_em)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        `${f.id}_i${indice}`,
        f.org,
        f.id,
        indice + 1,
        item.descricao,
        item.tipo,
        item.quantidade,
        item.unitario,
        iso,
      ],
    );
  });

  const destino = f.status ?? 'ABERTA';
  if (destino === 'RASCUNHO') return;

  db.run(
    `UPDATE invoices SET status = 'ABERTA', status_em = ?, aberta_em = ?,
            valor_total_centavos = ?, atualizado_em = ? WHERE id = ?`,
    [proximo(), iso, total, iso, f.id],
  );

  let pago = 0;
  (f.pagamentos ?? []).forEach((p, indice) => {
    const abate = p.status === 'PARCIAL' || p.status === 'RECEBIDO';
    if (abate) pago += p.valor;
    db.run(
      `INSERT INTO payments (id, organization_id, invoice_id, status, valor_centavos, meio,
                             origem, justificativa, registrado_por_user_id, recebido_em,
                             criado_em, atualizado_em)
       VALUES (?, ?, ?, ?, ?, 'TRANSFERENCIA', 'MANUAL',
               'Semeadura de teste da tarefa 5.12', 'usr_f', ?, ?, ?)`,
      [`${f.id}_p${indice}`, f.org, f.id, p.status, p.valor, abate ? iso : null, iso, iso],
    );
  });
  if (pago > 0) {
    db.run('UPDATE invoices SET valor_pago_centavos = ?, atualizado_em = ? WHERE id = ?', [
      pago,
      iso,
      f.id,
    ]);
  }

  if (destino === 'ABERTA') return;

  // Cada estado terminal exige o fato que o sustenta
  // (`trg_invoices_status_exige_evidencia`), e `ESTORNADA` só vem depois de
  // `PAGA`: estornar o que nunca entrou não é transição permitida.
  if (destino === 'PAGA' || destino === 'ESTORNADA') {
    db.run(
      `UPDATE invoices SET status = 'PAGA', status_em = ?, pago_em = ?, atualizado_em = ?
        WHERE id = ?`,
      [proximo(), iso, iso, f.id],
    );
    if (destino === 'ESTORNADA') {
      db.run(
        `UPDATE invoices SET status = 'ESTORNADA', status_em = ?, estornado_em = ?,
                estorno_motivo = 'Estorno de teste', atualizado_em = ? WHERE id = ?`,
        [proximo(), iso, iso, f.id],
      );
    }
    return;
  }

  if (destino === 'CANCELADA') {
    db.run(
      `UPDATE invoices SET status = 'CANCELADA', status_em = ?, cancelado_em = ?,
              cancelamento_motivo = 'Cancelamento de teste', atualizado_em = ? WHERE id = ?`,
      [proximo(), iso, iso, f.id],
    );
    return;
  }

  db.run('UPDATE invoices SET status = ?, status_em = ?, atualizado_em = ? WHERE id = ?', [
    destino,
    proximo(),
    iso,
    f.id,
  ]);
}

type Assinatura = {
  org: string;
  status: 'PENDENTE' | 'ATIVA' | 'EM_ATRASO' | 'SUSPENSA' | 'CANCELADA' | 'ENCERRADA';
  periodicidade?: 'MENSAL' | 'TRIMESTRAL' | 'SEMESTRAL' | 'ANUAL';
  diaVencimento?: number;
  valorMensal: number;
  proximaCompetencia?: string | null;
  fimEm?: string | null;
  /** Distingue dois contratos na mesma empresa; cada um dá uma assinatura. */
  sufixo?: string;
};

/**
 * Cria uma assinatura pelo **caminho real**, e não por `INSERT`.
 *
 * Três gatilhos de `021_financeiro.sql` proíbem o atalho, e com razão:
 * `trg_subscriptions_contrato_ativo_insert` exige contrato `ATIVO`,
 * `trg_subscriptions_nasce_pendente` exige que ela nasça `PENDENTE` porque
 * ativar é ato registrado, e `trg_subscriptions_transicao` cobra que cada
 * mudança de estado seja uma transição permitida com data própria. Fabricar
 * `ATIVA` direto passaria pelo motivo errado — e justamente nesta tarefa, em
 * que a projeção depende de a assinatura **estar** cobrando de verdade.
 *
 * Então o contrato nasce do ciclo da fase 3 (`comContratoVigente`), a
 * assinatura nasce dele (`criarAssinaturaDoContrato`) e o estado anda por
 * `mudarStatusDaAssinatura`. Só os números do ciclo (valor, periodicidade,
 * próxima competência, fim) são ajustados por `UPDATE` depois, como
 * `tests/financeiro/faturas.test.ts` já faz: eles são dado, não transição.
 */
async function criarAssinatura(c: Cenario, a: Assinatura): Promise<string> {
  // Um lead por empresa, e não um por assinatura: `leads.organization_id` é
  // único. O ajudante reaproveita o lead que já existe e monta **outro**
  // contrato a partir dele, que é o que esta massa precisa — a assinatura é uma
  // por contrato (índice parcial do esquema), não uma por lead.
  const { contratoId } = await comContratoVigente(c, armazenamento, {
    organizacao: a.org,
    leadId: `led_rel_${a.org}`,
    cnpj: a.org === 'org_a' ? '11111111000191' : '22222222000192',
  });

  const criada = criarAssinaturaDoContrato(
    c.db,
    c.ctxFlex,
    { contratoId, organizacao: a.org },
    { ator: ATOR, origem: ORIGEM, agora: new Date(T0.getTime() + 30 * 60_000) },
  );
  assert.equal(criada.ok, true, 'a assinatura tem de ser criada pelo caminho real');
  if (!criada.ok) throw new Error('assinatura não criada');
  const id = criada.assinaturaId;

  // O caminho de estados: PENDENTE → ATIVA → (o resto). Nenhum salto, porque
  // é exatamente o que o gatilho de transição recusa.
  const caminho: string[] =
    a.status === 'PENDENTE'
      ? []
      : a.status === 'ATIVA'
        ? ['ATIVA']
        : a.status === 'CANCELADA'
          ? ['CANCELADA']
          : ['ATIVA', a.status];

  let minuto = 60;
  for (const para of caminho) {
    const mudou = mudarStatusDaAssinatura(
      c.db,
      c.ctxFlex,
      {
        assinaturaId: id,
        para,
        motivo: para === 'CANCELADA' ? 'pedido do cliente, no teste' : undefined,
        organizacao: a.org,
      },
      { ator: ATOR, origem: ORIGEM, agora: new Date(T0.getTime() + (minuto += 30) * 60_000) },
    );
    assert.equal(mudou.ok, true, `transição para ${para} tem de ser aceita`);
  }

  // Os números do ciclo. `proxima_competencia` só é ajustada quando a
  // assinatura cobra: o `CHECK` do esquema a quer nula no resto.
  const cobra = a.status === 'ATIVA' || a.status === 'EM_ATRASO';
  c.db.run(
    `UPDATE subscriptions
        SET valor_mensal_centavos = ?, periodicidade = ?, dia_vencimento = ?,
            fim_em = ?, proxima_competencia = ?, atualizado_em = ?
      WHERE id = ?`,
    [
      a.valorMensal,
      a.periodicidade ?? 'MENSAL',
      a.diaVencimento ?? 10,
      a.fimEm ?? null,
      cobra ? (a.proximaCompetencia === undefined ? '2026-12' : a.proximaCompetencia) : null,
      T0.toISOString(),
      id,
    ],
  );

  return id;
}

/**
 * Contexto da Flex com o papel financeiro: tem `financeiro.ler` e
 * `relatorio.ler`, que são as duas permissões que esta tela exige.
 *
 * Memorizado por banco porque `ctxComPapel` insere o usuário sem conferir se
 * ele já existe, e a segunda chamada no mesmo banco bateria na chave única de
 * `users.email` — o mesmo motivo de `representanteLegalDa`.
 */
const FINANCEIROS = new WeakMap<object, Contexto>();

function ctxFinanceiro(db: Banco): Contexto {
  let ctx = FINANCEIROS.get(db as object);
  if (!ctx) {
    ctx = ctxComPapel(db, 'FINANCEIRO');
    FINANCEIROS.set(db as object, ctx);
  }
  return ctx;
}

// ---------------------------------------------------------------------------
// A carteira de referência, usada pela maioria dos testes
// ---------------------------------------------------------------------------

/**
 * Carteira montada para que cada número esperado seja verificável à mão.
 *
 * Alfa (`org_a`):
 *  - F1 `2026-11`, vence 2026-12-10, R$ 1.000, nada pago → PENDENTE, a vencer;
 *  - F2 `2026-11`, vence 2026-11-24 (ontem), R$ 2.000, nada pago → VENCIDO, 1 dia;
 *  - F3 `2026-10`, vence 2026-10-26 (30 dias), R$ 4.000, R$ 1.000 pago → PARCIAL, 30 dias;
 *  - F4 `2026-09`, vence 2026-08-27 (90 dias), R$ 8.000 → VENCIDO, 90 dias;
 *  - F5 `2026-08`, vence 2026-08-26 (91 dias), R$ 16.000 → VENCIDO, 91 dias;
 *  - F6 `2026-11`, vence 2026-11-25 (hoje), R$ 500 → PENDENTE, **não** atrasada;
 *  - F7 `2026-07`, R$ 32.000, PAGA → RECEBIDO;
 *  - F8 `2026-07`, R$ 64.000, CANCELADA → **fora** da carteira;
 *
 * Beta (`org_b`):
 *  - G1 `2026-11`, vence 2026-11-01 (24 dias), R$ 128.000 → VENCIDO.
 */
const MIL = 100_000;

async function carteira(): Promise<Cenario> {
  const c = cenarioDuasEmpresas();
  promover(c.db, c.orgA);
  promover(c.db, c.orgB);

  const assinaturaAlfa = await criarAssinatura(c, { org: c.orgA, status: 'ATIVA', valorMensal: 1 * MIL });

  semearFatura(c.db, {
    id: 'inv_1',
    org: c.orgA,
    numero: 'F-0001',
    competencia: '2026-11',
    vencimento: '2026-12-10',
    assinatura: assinaturaAlfa,
    itens: [{ descricao: 'Mensalidade', tipo: 'MENSALIDADE', quantidade: 1, unitario: 1 * MIL }],
  });
  semearFatura(c.db, {
    id: 'inv_2',
    org: c.orgA,
    numero: 'F-0002',
    competencia: '2026-11',
    vencimento: '2026-11-24',
    itens: [{ descricao: 'Implantação', tipo: 'IMPLANTACAO', quantidade: 1, unitario: 2 * MIL }],
  });
  semearFatura(c.db, {
    id: 'inv_3',
    org: c.orgA,
    numero: 'F-0003',
    competencia: '2026-10',
    vencimento: '2026-10-26',
    itens: [{ descricao: 'Mensalidade', tipo: 'MENSALIDADE', quantidade: 1, unitario: 4 * MIL }],
    pagamentos: [{ valor: 1 * MIL, status: 'PARCIAL' }],
  });
  semearFatura(c.db, {
    id: 'inv_4',
    org: c.orgA,
    numero: 'F-0004',
    competencia: '2026-09',
    vencimento: '2026-08-27',
    itens: [{ descricao: 'Integração', tipo: 'INTEGRACAO', quantidade: 1, unitario: 8 * MIL }],
  });
  semearFatura(c.db, {
    id: 'inv_5',
    org: c.orgA,
    numero: 'F-0005',
    competencia: '2026-08',
    vencimento: '2026-08-26',
    itens: [{ descricao: 'Mensalidade', tipo: 'MENSALIDADE', quantidade: 1, unitario: 16 * MIL }],
  });
  semearFatura(c.db, {
    id: 'inv_6',
    org: c.orgA,
    numero: 'F-0006',
    competencia: '2026-11',
    vencimento: HOJE,
    itens: [{ descricao: 'Serviço', tipo: 'SERVICO_ADICIONAL', quantidade: 1, unitario: 50_000 }],
  });
  semearFatura(c.db, {
    id: 'inv_7',
    org: c.orgA,
    numero: 'F-0007',
    competencia: '2026-07',
    vencimento: '2026-07-10',
    status: 'PAGA',
    itens: [{ descricao: 'Mensalidade', tipo: 'MENSALIDADE', quantidade: 1, unitario: 32 * MIL }],
    pagamentos: [{ valor: 32 * MIL, status: 'RECEBIDO' }],
  });
  semearFatura(c.db, {
    id: 'inv_8',
    org: c.orgA,
    numero: 'F-0008',
    competencia: '2026-07',
    vencimento: '2026-07-10',
    status: 'CANCELADA',
    itens: [{ descricao: 'Mensalidade', tipo: 'MENSALIDADE', quantidade: 1, unitario: 64 * MIL }],
  });
  semearFatura(c.db, {
    id: 'inv_9',
    org: c.orgB,
    numero: 'G-0001',
    competencia: '2026-11',
    vencimento: '2026-11-01',
    itens: [{ descricao: 'Mensalidade', tipo: 'MENSALIDADE', quantidade: 1, unitario: 128 * MIL }],
  });

  return c;
}

// ---------------------------------------------------------------------------
// Permissão e isolamento
// ---------------------------------------------------------------------------

describe('relatórios: permissão e isolamento', () => {
  it('o papel financeiro lê, e o papel suporte não', async () => {
    const c = await carteira();
    const financeiro = ctxFinanceiro(c.db);
    assert.ok(relatorioFinanceiro(c.db, financeiro, filtro(), AGORA).totais.faturas > 0);

    const suporte = ctxComPapel(c.db, 'SUPORTE');
    assert.throws(
      () => relatorioFinanceiro(c.db, suporte, filtro(), AGORA),
      PermissaoNegadaError,
    );
    assert.throws(
      () => previsaoDeRecebimento(c.db, suporte, filtro(), AGORA),
      PermissaoNegadaError,
    );
  });

  it('`relatorio.ler` sozinha não abre o relatório: o comercial é recusado', async () => {
    // O comercial tem `relatorio.ler` e **não** tem `financeiro.ler` (migração
    // `001`). A tela mostra receita da empresa inteira e inadimplência nominal,
    // e a seção 6.6 manda restringir dado financeiro: as duas são exigidas.
    const c = await carteira();
    const comercial = ctxComPapel(c.db, 'COMERCIAL');
    assert.throws(
      () => relatorioFinanceiro(c.db, comercial, filtro(), AGORA),
      PermissaoNegadaError,
    );
  });

  it('cliente com escopo CLIENTE é recusado pelo escopo, não pela permissão', async () => {
    // `rol_cli_financeiro` existe e tem `financeiro.ler`: sem o portão de
    // escopo, ele leria a receita de **todas** as empresas de uma vez.
    const c = await carteira();
    for (const ctx of [c.ctxClienteA, c.ctxClienteB]) {
      assert.throws(() => relatorioFinanceiro(c.db, ctx, filtro(), AGORA), EscopoIncorretoError);
      assert.throws(() => previsaoDeRecebimento(c.db, ctx, filtro(), AGORA), EscopoIncorretoError);
      assert.throws(() => clientesComRelatorio(c.db, ctx), EscopoIncorretoError);
      assert.throws(() => competenciasComRelatorio(c.db, ctx), EscopoIncorretoError);
    }
  });

  it('a exportação exige `relatorio.exportar` além da leitura', async () => {
    const c = await carteira();
    // Financeiro tem as três permissões: passa.
    exigirExportacaoDeRelatorio(ctxFinanceiro(c.db));
    // Suporte não tem nenhuma: recusa.
    assert.throws(
      () => exigirExportacaoDeRelatorio(ctxComPapel(c.db, 'SUPORTE')),
      PermissaoNegadaError,
    );
  });

  it('o filtro de cliente recorta a empresa, e não vaza a outra', async () => {
    const c = await carteira();
    const ctx = ctxFinanceiro(c.db);

    const soAlfa = relatorioFinanceiro(c.db, ctx, filtro({ cliente: c.orgA }), AGORA);
    assert.equal(soAlfa.porCliente.length, 1);
    assert.equal(soAlfa.porCliente[0]?.chave, c.orgA);
    // A fatura de R$ 128.000 da Beta não entrou em nenhum total.
    assert.equal(soAlfa.totais.cobradoCentavos, (1 + 2 + 4 + 8 + 16 + 32) * MIL + 50_000);

    const soBeta = relatorioFinanceiro(c.db, ctx, filtro({ cliente: c.orgB }), AGORA);
    assert.equal(soBeta.totais.faturas, 1);
    assert.equal(soBeta.totais.cobradoCentavos, 128 * MIL);
  });

  it('empresa excluída sai do relatório inteiro', async () => {
    const c = await carteira();
    const ctx = ctxFinanceiro(c.db);
    const antes = relatorioFinanceiro(c.db, ctx, filtro(), AGORA).totais.cobradoCentavos;

    c.db.run('UPDATE organizations SET excluido_em = ? WHERE id = ?', [T0.toISOString(), c.orgB]);

    const depois = relatorioFinanceiro(c.db, ctx, filtro(), AGORA);
    assert.equal(depois.totais.cobradoCentavos, antes - 128 * MIL);
    assert.ok(!depois.porCliente.some((l) => l.chave === c.orgB));
    assert.ok(!depois.inadimplencia.porCliente.some((l) => l.organizationId === c.orgB));
  });
});

// ---------------------------------------------------------------------------
// As somas fecham com os fixtures
// ---------------------------------------------------------------------------

describe('relatórios: as somas fecham', () => {
  it('o total geral é a soma das faturas apresentadas, sem a cancelada', async () => {
    const c = await carteira();
    const r = relatorioFinanceiro(c.db, ctxFinanceiro(c.db), filtro(), AGORA);

    // Oito faturas semeadas; a cancelada (R$ 64.000) fica fora.
    assert.equal(r.totais.faturas, 8);
    assert.equal(r.totais.cobradoCentavos, (1 + 2 + 4 + 8 + 16 + 32 + 128) * MIL + 50_000);
    // Entrou: R$ 1.000 parcial da F3 e os R$ 32.000 da F7.
    assert.equal(r.totais.recebidoCentavos, (1 + 32) * MIL);
    // Em aberto: F1 + F2 + (F3 - pago) + F4 + F5 + F6 + G1. A paga não entra.
    assert.equal(r.totais.emAbertoCentavos, (1 + 2 + 3 + 8 + 16 + 128) * MIL + 50_000);
    // Vencido: só as atrasadas — F2, F3 (saldo), F4, F5, G1. F1 e F6 não.
    assert.equal(r.totais.vencidoCentavos, (2 + 3 + 8 + 16 + 128) * MIL);
  });

  it('a soma por período, por cliente e por situação fecham com o total geral', async () => {
    const c = await carteira();
    const r = relatorioFinanceiro(c.db, ctxFinanceiro(c.db), filtro(), AGORA);

    const somaPeriodo = r.porPeriodo.reduce((s, l) => s + l.cobradoCentavos, 0);
    const somaCliente = r.porCliente.reduce((s, l) => s + l.cobradoCentavos, 0);
    const somaSituacao = r.porSituacao.reduce((s, l) => s + l.cobradoCentavos, 0);
    const somaTipo = r.porTipoReceita.reduce((s, l) => s + l.totalCentavos, 0);

    assert.equal(somaPeriodo, r.totais.cobradoCentavos);
    assert.equal(somaCliente, r.totais.cobradoCentavos);
    assert.equal(somaSituacao, r.totais.cobradoCentavos);
    // A receita por tipo soma os itens, e o total soma as faturas: as duas têm
    // de dar o mesmo dinheiro, senão a tabela não fecha com o cartão acima.
    assert.equal(somaTipo, r.totais.cobradoCentavos);

    // E as contagens de faturas também.
    assert.equal(
      r.porPeriodo.reduce((s, l) => s + l.faturas, 0),
      r.totais.faturas,
    );
    assert.equal(
      r.porSituacao.reduce((s, l) => s + l.faturas, 0),
      r.totais.faturas,
    );
  });

  it('a fatura com dois itens do mesmo tipo não é contada duas vezes', () => {
    // É o defeito que um `JOIN` em invoice_itens produziria: a fatura viraria
    // duas linhas e o total cobrado dobraria.
    const c = cenarioDuasEmpresas();
    promover(c.db, c.orgA);
    semearFatura(c.db, {
      id: 'inv_dois',
      org: c.orgA,
      numero: 'F-9001',
      competencia: '2026-11',
      vencimento: '2026-12-10',
      itens: [
        { descricao: 'Mensalidade A', tipo: 'MENSALIDADE', quantidade: 1, unitario: 3 * MIL },
        { descricao: 'Mensalidade B', tipo: 'MENSALIDADE', quantidade: 2, unitario: 1 * MIL },
      ],
    });

    const r = relatorioFinanceiro(c.db, ctxFinanceiro(c.db), filtro(), AGORA);
    assert.equal(r.totais.faturas, 1);
    assert.equal(r.totais.cobradoCentavos, 5 * MIL);
    assert.equal(r.porTipoReceita.length, 1);
    assert.equal(r.porTipoReceita[0]?.totalCentavos, 5 * MIL);
  });

  it('carteira sem nenhuma fatura diz que está vazia, em vez de mostrar zeros', () => {
    const c = cenarioDuasEmpresas();
    const r = relatorioFinanceiro(c.db, ctxFinanceiro(c.db), filtro(), AGORA);
    assert.equal(r.carteiraInteiraVazia, true);
    assert.equal(r.totais.faturas, 0);
    assert.equal(r.porPeriodo.length, 0);
    assert.equal(r.inadimplencia.semInadimplencia, true);
  });

  it('recorte sem resultado não é carteira vazia', async () => {
    // A distinção que a tela precisa: "não há nada" é diferente de "não há
    // nada **neste filtro**", e as duas frases não são a mesma.
    const c = await carteira();
    const r = relatorioFinanceiro(
      c.db,
      ctxFinanceiro(c.db),
      filtro({ de: '2030-01', ate: '2030-12' }),
      AGORA,
    );
    assert.equal(r.totais.faturas, 0);
    assert.equal(r.carteiraInteiraVazia, false);
  });
});

// ---------------------------------------------------------------------------
// Cada filtro isolado e combinado
// ---------------------------------------------------------------------------

describe('relatórios: filtros', () => {
  it('a faixa por competência recorta pelo mês do serviço', async () => {
    const c = await carteira();
    const r = relatorioFinanceiro(
      c.db,
      ctxFinanceiro(c.db),
      filtro({ base: 'COMPETENCIA', de: '2026-11', ate: '2026-11' }),
      AGORA,
    );
    // F1, F2, F6 (Alfa) e G1 (Beta) são de competência 2026-11.
    assert.equal(r.totais.faturas, 4);
    assert.equal(r.totais.cobradoCentavos, (1 + 2 + 128) * MIL + 50_000);
    assert.equal(r.porPeriodo.length, 1);
    assert.equal(r.porPeriodo[0]?.chave, '2026-11');
  });

  it('a faixa por vencimento recorta outro conjunto, e a base é dita no retorno', async () => {
    const c = await carteira();
    const ctx = ctxFinanceiro(c.db);
    const r = relatorioFinanceiro(
      c.db,
      ctx,
      filtro({ base: 'VENCIMENTO', de: '2026-11', ate: '2026-11' }),
      AGORA,
    );
    // Vencem em 2026-11: F2 (24), F6 (hoje) e G1 (01). F1 vence em dezembro.
    assert.equal(r.base, 'VENCIMENTO');
    assert.equal(r.totais.faturas, 3);
    assert.equal(r.totais.cobradoCentavos, (2 + 128) * MIL + 50_000);
    // E a linha de período é o mês do vencimento, não o da competência: a F4
    // é de competência 2026-09 e vence em agosto.
    const porVencimento = relatorioFinanceiro(c.db, ctx, filtro({ base: 'VENCIMENTO' }), AGORA);
    const agosto = porVencimento.porPeriodo.find((l) => l.chave === '2026-08');
    assert.ok(agosto, 'agosto tem de existir na base de vencimento');
    assert.equal(agosto?.cobradoCentavos, (8 + 16) * MIL);
  });

  it('a faixa invertida é endireitada em vez de devolver vazio', () => {
    const f = filtroDeRelatorio({ de: '2026-11', ate: '2026-08' });
    assert.equal(f.de, '2026-08');
    assert.equal(f.ate, '2026-11');
  });

  it('o filtro por tipo de receita traz a fatura inteira, e a composição não é recortada', () => {
    const c = cenarioDuasEmpresas();
    promover(c.db, c.orgA);
    semearFatura(c.db, {
      id: 'inv_mix',
      org: c.orgA,
      numero: 'F-9002',
      competencia: '2026-11',
      vencimento: '2026-12-10',
      itens: [
        { descricao: 'Mensalidade', tipo: 'MENSALIDADE', quantidade: 1, unitario: 1 * MIL },
        { descricao: 'Implantação', tipo: 'IMPLANTACAO', quantidade: 1, unitario: 9 * MIL },
      ],
    });

    const r = relatorioFinanceiro(
      c.db,
      ctxFinanceiro(c.db),
      filtro({ tipoReceita: 'MENSALIDADE' }),
      AGORA,
    );
    // A fatura entra inteira (R$ 10.000), porque tem **algum** item do tipo…
    assert.equal(r.totais.faturas, 1);
    assert.equal(r.totais.cobradoCentavos, 10 * MIL);
    // …e a composição mostra os dois tipos, para fechar com o total acima.
    assert.equal(r.porTipoReceita.length, 2);
    assert.equal(
      r.porTipoReceita.reduce((s, l) => s + l.totalCentavos, 0),
      10 * MIL,
    );
  });

  it('o filtro por situação recorta as linhas e preserva as contagens das abas', async () => {
    const c = await carteira();
    const r = relatorioFinanceiro(c.db, ctxFinanceiro(c.db), filtro({ situacao: 'VENCIDO' }), AGORA);

    // Vencidas: F2, F4, F5, G1. A F3 é PARCIAL, e a precedência é de propósito.
    assert.equal(r.totais.faturas, 4);
    assert.equal(r.totais.cobradoCentavos, (2 + 8 + 16 + 128) * MIL);
    // A contagem por situação ignora o próprio filtro: o número ao lado do
    // rótulo é o número que escolher aquele rótulo vai mostrar.
    const recebido = r.porSituacao.find((l) => l.situacao === 'RECEBIDO');
    assert.equal(recebido?.faturas, 1);
    const parcial = r.porSituacao.find((l) => l.situacao === 'PARCIAL');
    assert.equal(parcial?.faturas, 1);
  });

  it('a situação não é coluna do banco: parcial vence vencido, e recebido é derivado', async () => {
    const c = await carteira();
    const r = relatorioFinanceiro(c.db, ctxFinanceiro(c.db), filtro(), AGORA);
    const porSituacao = new Map(r.porSituacao.map((l) => [l.situacao, l]));

    assert.equal(porSituacao.get('PENDENTE')?.faturas, 2); // F1 e F6
    assert.equal(porSituacao.get('VENCIDO')?.faturas, 4); // F2, F4, F5, G1
    assert.equal(porSituacao.get('PARCIAL')?.faturas, 1); // F3, atrasada mas parcial
    assert.equal(porSituacao.get('RECEBIDO')?.faturas, 1); // F7
    assert.equal(porSituacao.get('ESTORNADO')?.faturas, 0);
    // Situação que não é conta a receber não carrega saldo.
    assert.equal(porSituacao.get('RECEBIDO')?.saldoCentavos, 0);
  });

  it('os filtros combinados se acumulam', async () => {
    const c = await carteira();
    const r = relatorioFinanceiro(
      c.db,
      ctxFinanceiro(c.db),
      filtro({
        cliente: c.orgA,
        base: 'COMPETENCIA',
        de: '2026-11',
        ate: '2026-11',
        situacao: 'VENCIDO',
      }),
      AGORA,
    );
    // Alfa + competência 2026-11 + vencido = só a F2.
    assert.equal(r.totais.faturas, 1);
    assert.equal(r.totais.cobradoCentavos, 2 * MIL);
  });

  it('a busca por razão social e por CNPJ recorta o relatório', async () => {
    const c = await carteira();
    const ctx = ctxFinanceiro(c.db);

    const porNome = relatorioFinanceiro(c.db, ctx, filtro({ busca: 'Beta' }), AGORA);
    assert.equal(porNome.totais.faturas, 1);

    const porCnpj = relatorioFinanceiro(c.db, ctx, filtro({ busca: '22.222.222/0001-92' }), AGORA);
    assert.equal(porCnpj.totais.faturas, 1);
    assert.equal(porCnpj.porCliente[0]?.chave, c.orgB);

    const porNumero = relatorioFinanceiro(c.db, ctx, filtro({ busca: 'F-0004' }), AGORA);
    assert.equal(porNumero.totais.faturas, 1);
    assert.equal(porNumero.totais.cobradoCentavos, 8 * MIL);
  });

  it('o filtro ignora valor inventado na URL em vez de falhar', () => {
    const f = filtroDeRelatorio({
      base: 'INVENTADA',
      situacao: 'INVENTADA',
      tipo: 'INVENTADO',
      de: '13/2026',
      cliente: 'id com espaço',
    });
    assert.equal(f.base, BASE_PADRAO);
    assert.equal(f.situacao, null);
    assert.equal(f.tipoReceita, null);
    assert.equal(f.de, null);
    assert.equal(f.cliente, null);
    assert.equal(relatorioSemRecorte(f), true);
  });

  it('a URL leva só o que difere do padrão, e volta igual', () => {
    const original = filtro({ base: 'VENCIMENTO', de: '2026-01', situacao: 'VENCIDO' });
    const url = urlDeRelatorio(original);
    assert.ok(url.includes('base=VENCIMENTO'));
    assert.ok(url.includes('de=2026-01'));
    assert.ok(url.includes('situacao=VENCIDO'));
    // A base padrão não aparece na URL.
    assert.equal(urlDeRelatorio(filtro()), '/admin/financeiro/relatorios');

    const consulta = Object.fromEntries(new URL(url, 'http://x').searchParams);
    const voltou = filtroDeRelatorio(consulta);
    assert.deepEqual(voltou, original);
  });

  it('os seletores oferecem só cliente e competência que têm fatura', async () => {
    const c = await carteira();
    const ctx = ctxFinanceiro(c.db);

    const clientes = clientesComRelatorio(c.db, ctx);
    assert.deepEqual(
      clientes.map((x) => x.id).sort(),
      [c.orgA, c.orgB].sort(),
    );

    const competencias = competenciasComRelatorio(c.db, ctx);
    // Mais recente primeiro, e sem repetição.
    assert.equal(competencias[0]?.valor, '2026-11');
    assert.equal(competencias[0]?.rotulo, '11/2026');
    assert.equal(new Set(competencias.map((x) => x.valor)).size, competencias.length);
  });
});

// ---------------------------------------------------------------------------
// Inadimplência: as bordas das faixas
// ---------------------------------------------------------------------------

describe('relatórios: inadimplência', () => {
  it('as faixas não se sobrepõem e cobrem todo atraso a partir de 1 dia', () => {
    assert.equal(faixaDoAtraso(0), null, 'vencida hoje não está atrasada');
    assert.equal(faixaDoAtraso(-5), null);
    assert.equal(faixaDoAtraso(1), 'ATE_30');
    assert.equal(faixaDoAtraso(30), 'ATE_30');
    assert.equal(faixaDoAtraso(31), 'DE_31_A_60');
    assert.equal(faixaDoAtraso(60), 'DE_31_A_60');
    assert.equal(faixaDoAtraso(61), 'DE_61_A_90');
    assert.equal(faixaDoAtraso(90), 'DE_61_A_90');
    assert.equal(faixaDoAtraso(91), 'ACIMA_DE_90');
    assert.equal(faixaDoAtraso(5000), 'ACIMA_DE_90');

    // Nenhum buraco entre faixas consecutivas.
    for (let i = 1; i < FAIXAS_ATRASO.length; i += 1) {
      const anterior = FAIXAS_ATRASO[i - 1];
      assert.equal(FAIXAS_ATRASO[i]?.de, (anterior?.ate ?? 0) + 1);
    }
  });

  it('a fatura que vence hoje não é inadimplência', async () => {
    const c = await carteira();
    const r = relatorioFinanceiro(c.db, ctxFinanceiro(c.db), filtro(), AGORA);
    const ids = r.inadimplencia.porCliente.map((l) => l.organizationId);
    assert.ok(ids.includes(c.orgA));
    // A F6 vence hoje e vale R$ 500: se entrasse, o saldo da Alfa teria 50.000
    // centavos a mais do que a soma das cinco atrasadas.
    const alfa = r.inadimplencia.porCliente.find((l) => l.organizationId === c.orgA);
    assert.equal(alfa?.faturas, 4); // F2, F3, F4, F5
    assert.equal(alfa?.saldoCentavos, (2 + 3 + 8 + 16) * MIL);
  });

  it('cada fatura cai na faixa da sua idade, e a soma das faixas fecha com o total', async () => {
    const c = await carteira();
    const { inadimplencia: i } = relatorioFinanceiro(c.db, ctxFinanceiro(c.db), filtro(), AGORA);
    const porFaixa = new Map(i.porFaixa.map((l) => [l.chave, l]));

    // F2 (1 dia), F3 (30 dias) e G1 (24 dias) na primeira faixa.
    assert.equal(porFaixa.get('ATE_30')?.faturas, 3);
    assert.equal(porFaixa.get('ATE_30')?.saldoCentavos, (2 + 3 + 128) * MIL);
    assert.equal(porFaixa.get('DE_31_A_60')?.faturas, 0);
    // F4, exatamente 90 dias: fecha a terceira faixa, não abre a quarta.
    assert.equal(porFaixa.get('DE_61_A_90')?.faturas, 1);
    assert.equal(porFaixa.get('DE_61_A_90')?.saldoCentavos, 8 * MIL);
    // F5, 91 dias: a primeira da faixa aberta.
    assert.equal(porFaixa.get('ACIMA_DE_90')?.faturas, 1);
    assert.equal(porFaixa.get('ACIMA_DE_90')?.saldoCentavos, 16 * MIL);

    assert.equal(
      i.porFaixa.reduce((s, l) => s + l.saldoCentavos, 0),
      i.totalSaldoCentavos,
    );
    assert.equal(
      i.porFaixa.reduce((s, l) => s + l.faturas, 0),
      i.totalFaturas,
    );
    // E o total da inadimplência é o mesmo "vencido" do cartão de totais.
    const r = relatorioFinanceiro(c.db, ctxFinanceiro(c.db), filtro(), AGORA);
    assert.equal(i.totalSaldoCentavos, r.totais.vencidoCentavos);
  });

  it('a fatura parcial entra pelo saldo, não pelo valor cheio', async () => {
    const c = await carteira();
    const { inadimplencia: i } = relatorioFinanceiro(c.db, ctxFinanceiro(c.db), filtro(), AGORA);
    const ate30 = i.porFaixa.find((l) => l.chave === 'ATE_30');
    // A F3 vale R$ 4.000 e tem R$ 1.000 pago: entra por R$ 3.000.
    assert.equal(ate30?.saldoCentavos, (2 + 3 + 128) * MIL);
  });

  it('a fatura vencida e depois quitada sai da inadimplência', () => {
    const c = cenarioDuasEmpresas();
    promover(c.db, c.orgA);
    semearFatura(c.db, {
      id: 'inv_quit',
      org: c.orgA,
      numero: 'F-9003',
      competencia: '2026-09',
      vencimento: '2026-09-10',
      status: 'PAGA',
      itens: [{ descricao: 'Mensalidade', tipo: 'MENSALIDADE', quantidade: 1, unitario: 5 * MIL }],
      pagamentos: [{ valor: 5 * MIL, status: 'RECEBIDO' }],
    });

    const { inadimplencia: i } = relatorioFinanceiro(c.db, ctxFinanceiro(c.db), filtro(), AGORA);
    assert.equal(i.semInadimplencia, true);
    assert.equal(i.totalSaldoCentavos, 0);
  });

  it('o cliente carrega o maior atraso, e a lista vem do pior saldo para o menor', async () => {
    const c = await carteira();
    const { inadimplencia: i } = relatorioFinanceiro(c.db, ctxFinanceiro(c.db), filtro(), AGORA);

    // Beta deve R$ 128.000 e Alfa R$ 29.000: Beta vem primeiro.
    assert.equal(i.porCliente[0]?.organizationId, c.orgB);
    const alfa = i.porCliente.find((l) => l.organizationId === c.orgA);
    // O atraso mais velho da Alfa é a F5, de 91 dias.
    assert.equal(alfa?.maiorAtrasoDias, 91);
    assert.equal(alfa?.faixaMaisVelha, 'ACIMA_DE_90');
    assert.equal(alfa?.rotuloFaixaMaisVelha, 'Mais de 90 dias');
  });

  it('o filtro de situação recebido devolve inadimplência vazia, e isso é correto', async () => {
    const c = await carteira();
    const r = relatorioFinanceiro(
      c.db,
      ctxFinanceiro(c.db),
      filtro({ situacao: 'RECEBIDO' }),
      AGORA,
    );
    assert.equal(r.inadimplencia.semInadimplencia, true);
    assert.equal(r.carteiraInteiraVazia, false);
  });
});

// ---------------------------------------------------------------------------
// Previsão de recebimento
// ---------------------------------------------------------------------------

describe('relatórios: previsão de recebimento', () => {
  it('a assinatura ativa projeta, e a suspensa e a cancelada não', async () => {
    const c = cenarioDuasEmpresas();
    promover(c.db, c.orgA);
    await criarAssinatura(c, {
      org: c.orgA,
      sufixo: 'at',
      status: 'ATIVA',
      valorMensal: 1 * MIL,
      proximaCompetencia: '2026-12',
    });
    await criarAssinatura(c, {
      org: c.orgA,
      sufixo: 'su',
      status: 'SUSPENSA',
      valorMensal: 70 * MIL,
    });
    await criarAssinatura(c, {
      org: c.orgA,
      sufixo: 'ca',
      status: 'CANCELADA',
      valorMensal: 80 * MIL,
    });
    await criarAssinatura(c, {
      org: c.orgA,
      sufixo: 'pe',
      status: 'PENDENTE',
      valorMensal: 90 * MIL,
    });

    const p = previsaoDeRecebimento(c.db, ctxFinanceiro(c.db), filtro(), AGORA);
    assert.equal(p.assinaturas, 1);
    assert.equal(p.semAssinaturaQueProjeta, false);
    // Mensal, R$ 1.000, de 2026-12 em diante dentro do horizonte de 12 meses.
    // O horizonte vai de 2026-11 a 2027-10, então são 11 ciclos.
    assert.equal(p.totalProjetadoCentavos, 11 * MIL);
    assert.equal(
      p.linhas.reduce((s, l) => s + l.ciclos, 0),
      11,
    );
    // Nenhum centavo das suspensas/canceladas/pendentes entrou.
    assert.ok(p.totalProjetadoCentavos < 70 * MIL);
  });

  it('sem nenhuma assinatura que cobre, a previsão diz isso em vez de mostrar zero', async () => {
    const c = cenarioDuasEmpresas();
    promover(c.db, c.orgA);
    await criarAssinatura(c, {
      org: c.orgA,
      sufixo: 'ss',
      status: 'SUSPENSA',
      valorMensal: 5 * MIL,
    });

    const p = previsaoDeRecebimento(c.db, ctxFinanceiro(c.db), filtro(), AGORA);
    assert.equal(p.semAssinaturaQueProjeta, true);
    assert.equal(p.assinaturas, 0);
    assert.equal(p.totalProjetadoCentavos, 0);
    assert.equal(p.semPrevisao, true);
    // E a regra do cálculo vem no retorno, para a tela mostrar.
    assert.ok(p.regra.includes('Não é fatura'));
  });

  it('a periodicidade multiplica o ciclo e salta os meses certos', async () => {
    const c = cenarioDuasEmpresas();
    promover(c.db, c.orgA);
    await criarAssinatura(c, {
      org: c.orgA,
      sufixo: 'tri',
      status: 'ATIVA',
      periodicidade: 'TRIMESTRAL',
      valorMensal: 1 * MIL,
      proximaCompetencia: '2026-12',
      diaVencimento: 10,
    });

    const p = previsaoDeRecebimento(c.db, ctxFinanceiro(c.db), filtro(), AGORA);
    const comCiclo = p.linhas.filter((l) => l.ciclos > 0);
    // Horizonte 2026-11..2027-10. Ciclos em 12/2026, 03, 06 e 09/2027: quatro.
    assert.equal(comCiclo.length, 4);
    assert.deepEqual(
      comCiclo.map((l) => l.competencia),
      ['2026-12', '2027-03', '2027-06', '2027-09'],
    );
    // Cada ciclo cobra três meses de mensalidade.
    for (const linha of comCiclo) assert.equal(linha.projetadoCentavos, 3 * MIL);
    assert.equal(p.totalProjetadoCentavos, 4 * 3 * MIL);
  });

  it('o ciclo além do fim da vigência não é projetado', async () => {
    const c = cenarioDuasEmpresas();
    promover(c.db, c.orgA);
    await criarAssinatura(c, {
      org: c.orgA,
      sufixo: 'fim',
      status: 'ATIVA',
      valorMensal: 1 * MIL,
      proximaCompetencia: '2026-12',
      // Contrato acaba em fevereiro: só 12/2026, 01 e 02/2027 projetam.
      fimEm: '2027-02-28',
    });

    const p = previsaoDeRecebimento(c.db, ctxFinanceiro(c.db), filtro(), AGORA);
    assert.equal(p.totalProjetadoCentavos, 3 * MIL);
    assert.equal(
      p.linhas.filter((l) => l.ciclos > 0).map((l) => l.competencia).join(','),
      '2026-12,2027-01,2027-02',
    );
  });

  it('a previsão não passa do horizonte', async () => {
    const c = cenarioDuasEmpresas();
    promover(c.db, c.orgA);
    await criarAssinatura(c, {
      org: c.orgA,
      sufixo: 'lon',
      status: 'ATIVA',
      valorMensal: 1 * MIL,
      proximaCompetencia: '2026-12',
    });

    const p = previsaoDeRecebimento(c.db, ctxFinanceiro(c.db), filtro(), AGORA);
    assert.equal(p.de, '2026-11');
    assert.equal(p.ate, '2027-10');
    for (const linha of p.linhas) {
      assert.ok(linha.competencia >= p.de && linha.competencia <= p.ate);
    }
    assert.ok(p.linhas.length <= HORIZONTE_PROJECAO_MESES);
  });

  it('a projeção e o faturado a vencer não se sobrepõem, e não vêm somados', async () => {
    const c = await carteira();
    const p = previsaoDeRecebimento(c.db, ctxFinanceiro(c.db), filtro(), AGORA);

    // Faturado a vencer: F1 (R$ 1.000, vence 10/12) e F6 (R$ 500, vence hoje).
    // As atrasadas ficam de fora: o lugar delas é a inadimplência.
    assert.equal(p.totalFaturadoCentavos, 1 * MIL + 50_000);
    const dezembro = p.linhas.find((l) => l.competencia === '2026-12');
    assert.equal(dezembro?.faturadoCentavos, 1 * MIL);
    assert.equal(dezembro?.faturas, 1);
    // A assinatura da Alfa projeta a partir de 2026-12, que é o primeiro ciclo
    // ainda não faturado — e isso é o que impede a dobra com a F1.
    assert.ok((dezembro?.projetadoCentavos ?? 0) > 0);
    // O retorno não traz nenhum campo que já some as duas colunas.
    assert.ok(!Object.keys(p).some((k) => /total(Geral|Previsto|Esperado)/.test(k)));
  });

  it('a fatura quitada antes do vencimento não entra na previsão', () => {
    const c = cenarioDuasEmpresas();
    promover(c.db, c.orgA);
    semearFatura(c.db, {
      id: 'inv_antec',
      org: c.orgA,
      numero: 'F-9004',
      competencia: '2026-12',
      vencimento: '2026-12-20',
      status: 'PAGA',
      itens: [{ descricao: 'Mensalidade', tipo: 'MENSALIDADE', quantidade: 1, unitario: 7 * MIL }],
      pagamentos: [{ valor: 7 * MIL, status: 'RECEBIDO' }],
    });

    const p = previsaoDeRecebimento(c.db, ctxFinanceiro(c.db), filtro(), AGORA);
    assert.equal(p.totalFaturadoCentavos, 0);
  });

  it('a previsão honra o filtro de cliente', async () => {
    const c = await carteira();
    const ctx = ctxFinanceiro(c.db);

    const soBeta = previsaoDeRecebimento(c.db, ctx, filtro({ cliente: c.orgB }), AGORA);
    // Beta não tem assinatura e a única fatura dela está atrasada.
    assert.equal(soBeta.totalProjetadoCentavos, 0);
    assert.equal(soBeta.totalFaturadoCentavos, 0);

    const soAlfa = previsaoDeRecebimento(c.db, ctx, filtro({ cliente: c.orgA }), AGORA);
    assert.ok(soAlfa.totalProjetadoCentavos > 0);
    assert.equal(soAlfa.totalFaturadoCentavos, 1 * MIL + 50_000);
  });

  it('recorte por tipo que não é mensalidade tira a projeção e diz por quê', async () => {
    const c = await carteira();
    const p = previsaoDeRecebimento(
      c.db,
      ctxFinanceiro(c.db),
      filtro({ tipoReceita: 'IMPLANTACAO' }),
      AGORA,
    );
    assert.equal(p.projecaoForaDoRecorte, true);
    assert.equal(p.totalProjetadoCentavos, 0);
    assert.equal(p.assinaturas, 0);

    const comMensalidade = previsaoDeRecebimento(
      c.db,
      ctxFinanceiro(c.db),
      filtro({ tipoReceita: 'MENSALIDADE' }),
      AGORA,
    );
    assert.equal(comMensalidade.projecaoForaDoRecorte, false);
    assert.ok(comMensalidade.totalProjetadoCentavos > 0);
  });

  it('a assinatura de empresa excluída não projeta', async () => {
    const c = await carteira();
    const ctx = ctxFinanceiro(c.db);
    const antes = previsaoDeRecebimento(c.db, ctx, filtro(), AGORA);
    assert.ok(antes.totalProjetadoCentavos > 0);

    c.db.run('UPDATE organizations SET excluido_em = ? WHERE id = ?', [T0.toISOString(), c.orgA]);

    const depois = previsaoDeRecebimento(c.db, ctx, filtro(), AGORA);
    assert.equal(depois.totalProjetadoCentavos, 0);
    assert.equal(depois.semAssinaturaQueProjeta, true);
  });

  it('assinatura de cortesia conta como ciclo, com valor zero', async () => {
    const c = cenarioDuasEmpresas();
    promover(c.db, c.orgA);
    await criarAssinatura(c, {
      org: c.orgA,
      sufixo: 'zer',
      status: 'ATIVA',
      valorMensal: 0,
      proximaCompetencia: '2026-12',
    });

    const p = previsaoDeRecebimento(c.db, ctxFinanceiro(c.db), filtro(), AGORA);
    assert.equal(p.totalProjetadoCentavos, 0);
    // O ciclo existe, e a contagem é o que impede a tela de dizer "nenhuma
    // assinatura" para quem tem um piloto gratuito em andamento.
    assert.equal(p.assinaturas, 1);
    assert.equal(p.semAssinaturaQueProjeta, false);
    assert.ok(p.linhas.some((l) => l.ciclos > 0));
  });
});

// ---------------------------------------------------------------------------
// Os três bloqueantes da revisão da 5.12
// ---------------------------------------------------------------------------

describe('relatórios: achados da revisão', () => {
  it('fatura marcada VENCIDA no banco antes de a data virar é atraso nas três leituras', async () => {
    // O estado é alcançável: `marcarFaturasVencidas` recebe o seu `hoje` por
    // parâmetro e o relatório calcula o dele em `America/Sao_Paulo`. Quando os
    // dois discordam por um dia existe fatura `VENCIDA` com `vencimento_em >=
    // hoje`. Antes da correção, a mesma página dizia "1 fatura vencida" no
    // status, "R$ 0,00" no total vencido e "nenhuma atrasada" na inadimplência.
    const c = cenarioDuasEmpresas();
    promover(c.db, c.orgA);
    semearFatura(c.db, {
      id: 'inv_rev1',
      org: c.orgA,
      numero: 'F-9100',
      competencia: '2026-11',
      // Amanhã, e ainda assim marcada VENCIDA pela rotina.
      vencimento: '2026-11-26',
      status: 'VENCIDA',
      itens: [{ descricao: 'Mensalidade', tipo: 'MENSALIDADE', quantidade: 1, unitario: 7 * MIL }],
    });

    const r = relatorioFinanceiro(c.db, ctxFinanceiro(c.db), filtro(), AGORA);
    const vencidoNoStatus = r.porSituacao.find((l) => l.situacao === 'VENCIDO');

    // As três leituras concordam, que é o ponto.
    assert.equal(vencidoNoStatus?.faturas, 1);
    assert.equal(vencidoNoStatus?.saldoCentavos, 7 * MIL);
    assert.equal(r.totais.vencidoCentavos, 7 * MIL);
    assert.equal(r.inadimplencia.semInadimplencia, false);
    assert.equal(r.inadimplencia.totalSaldoCentavos, 7 * MIL);
    // E ela cai numa faixa: sem o piso de 1 dia ficaria fora de todas, e a
    // soma das faixas deixaria de fechar com o total vencido.
    assert.equal(
      r.inadimplencia.porFaixa.reduce((s, l) => s + l.saldoCentavos, 0),
      r.totais.vencidoCentavos,
    );
    assert.equal(r.inadimplencia.porFaixa.find((l) => l.chave === 'ATE_30')?.faturas, 1);

    // E ela não é contada como "a vencer" na previsão.
    const p = previsaoDeRecebimento(c.db, ctxFinanceiro(c.db), filtro(), AGORA);
    assert.equal(p.totalFaturadoCentavos, 0);
  });

  it('o último ciclo cobra só os meses que cabem na vigência', async () => {
    // A geração de fatura usa `mesesDentroDaVigencia`; a projeção usava o ciclo
    // cheio e inflava o ciclo final em até onze doze avos.
    const c = cenarioDuasEmpresas();
    promover(c.db, c.orgA);
    await criarAssinatura(c, {
      org: c.orgA,
      status: 'ATIVA',
      periodicidade: 'TRIMESTRAL',
      valorMensal: 1 * MIL,
      proximaCompetencia: '2026-12',
      // Vigência acaba em janeiro: o ciclo de dezembro cobra 12/2026 e 01/2027.
      fimEm: '2027-01-31',
    });

    const p = previsaoDeRecebimento(c.db, ctxFinanceiro(c.db), filtro(), AGORA);
    // Dois meses, e não três.
    assert.equal(p.totalProjetadoCentavos, 2 * MIL);
    assert.equal(p.linhas.filter((l) => l.ciclos > 0).length, 1);
  });

  it('ciclo com competência anterior ao horizonte sai da tabela e é declarado', async () => {
    // `proxima_competencia` nasce de `competenciaDe(inicio_em)`: contrato com
    // vigência iniciada meses atrás e assinatura ativada agora já nasce
    // atrasado. Antes da correção, esses meses entravam na tabela sob o rótulo
    // "os próximos meses" e empurravam o fim do horizonte para fora.
    const c = cenarioDuasEmpresas();
    promover(c.db, c.orgA);
    await criarAssinatura(c, {
      org: c.orgA,
      status: 'ATIVA',
      valorMensal: 1 * MIL,
      proximaCompetencia: '2026-05',
    });

    const p = previsaoDeRecebimento(c.db, ctxFinanceiro(c.db), filtro(), AGORA);

    // Nenhuma linha antes do começo do horizonte.
    assert.equal(
      p.linhas.filter((l) => l.competencia < p.de).length,
      0,
      'a tabela não pode ter mês anterior ao horizonte que ela declara',
    );
    // Os seis ciclos de maio a outubro viram contagem declarada.
    assert.equal(p.ciclosAtrasados, 6);
    // E o horizonte inteiro tem projeção: doze competências, de 11/2026 a 10/2027.
    assert.equal(p.linhas.filter((l) => l.ciclos > 0).length, HORIZONTE_PROJECAO_MESES);
    assert.equal(p.totalProjetadoCentavos, HORIZONTE_PROJECAO_MESES * MIL);
  });

  it('empresa excluída não deixa a carteira parecer cheia nem polui o seletor', () => {
    const c = cenarioDuasEmpresas();
    promover(c.db, c.orgB);
    semearFatura(c.db, {
      id: 'inv_rev4',
      org: c.orgB,
      numero: 'F-9101',
      competencia: '2026-03',
      vencimento: '2026-03-10',
      itens: [{ descricao: 'Mensalidade', tipo: 'MENSALIDADE', quantidade: 1, unitario: 1 * MIL }],
    });
    c.db.run('UPDATE organizations SET excluido_em = ? WHERE id = ?', [T0.toISOString(), c.orgB]);

    const ctx = ctxFinanceiro(c.db);
    // A única empresa com fatura saiu: a tela diz "nunca houve receita", e não
    // "amplie o período", que é conselho que nunca funcionaria.
    assert.equal(relatorioFinanceiro(c.db, ctx, filtro(), AGORA).carteiraInteiraVazia, true);
    assert.deepEqual(competenciasComRelatorio(c.db, ctx), []);
    assert.deepEqual(clientesComRelatorio(c.db, ctx), []);
  });

  it('trocar a base já é um recorte, e o link de limpar aparece', () => {
    assert.equal(relatorioSemRecorte(filtro()), true);
    assert.equal(relatorioSemRecorte(filtro({ base: 'VENCIMENTO' })), false);
  });
});
