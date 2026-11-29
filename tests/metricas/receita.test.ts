/**
 * Indicadores de receita do dashboard executivo (tarefa 7.2, seção 6.1).
 *
 * Cada métrica é conferida contra a **massa conhecida** descrita em `FATURAS`
 * abaixo: o valor esperado é somado à mão no comentário e escrito como literal
 * no `assert`. Teste que recalcula a métrica com a mesma expressão do código
 * não prova nada — provaria só que a expressão foi copiada.
 *
 * As faturas são montadas direto nas tabelas de `021_financeiro.sql`, pelo
 * caminho que os gatilhos permitem (rascunho → itens → abertura → pagamento →
 * estado final), como `tests/financeiro-interno/relatorios.test.ts` já faz. As
 * assinaturas vêm do caminho real (contrato vigente → assinatura → transição),
 * porque três gatilhos recusam o atalho e porque o MRR só vale se a assinatura
 * estiver cobrando de verdade.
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
import { EscopoIncorretoError, PermissaoNegadaError } from '../../lib/auth/rbac.ts';
import {
  criarAssinaturaDoContrato,
  mudarStatusDaAssinatura,
} from '../../lib/financeiro/assinaturas.ts';
import {
  DEVEDORES_NO_DASHBOARD,
  MESES_DA_RECEITA,
  contasEmAberto,
  exigirLeituraDeReceita,
  receitaFaturada,
  receitaPrevista,
  receitaRecorrente,
  visaoDaReceita,
} from '../../lib/metricas/receita.ts';

const armazenamento = criarArmazenamentoLocal({
  raiz: mkdtempSync(join(tmpdir(), 'flex-receita-')),
});

const ATOR = {
  tipo: 'USUARIO' as const,
  userId: 'usr_f',
  nome: 'Equipe Flex',
  email: 'caio@flex.test',
};
const ORIGEM = { area: 'PAINEL' as const, ip: '203.0.113.7', userAgent: 'teste' };

/** 25/11/2026 é o `T0` do cenário comum: competência de referência 2026-11. */
const REFERENCIA = T0;

// ---------------------------------------------------------------------------
// A massa conhecida
// ---------------------------------------------------------------------------

type FaturaDaMassa = {
  id: string;
  org: string;
  numero: string;
  competencia: string;
  vencimento: string;
  itens: Array<{ tipo: string; quantidade: number; unitario: number }>;
  status?: 'ABERTA' | 'PAGA' | 'CANCELADA';
  pagamentos?: Array<{ valor: number; status: 'PARCIAL' | 'RECEBIDO' | 'PENDENTE' }>;
};

/**
 * Seis faturas, escolhidas para que cada agregado tenha uma agulha:
 *
 *  | fatura | empresa | comp.   | vencimento | total     | recebido | o que prova |
 *  |--------|---------|---------|------------|-----------|----------|-------------|
 *  | f1     | org_a   | 2026-11 | 30/11/2026 | 100.000   | 0        | em aberto, a vencer |
 *  | f2     | org_a   | 2026-10 | 10/10/2026 | 100.000   | 0        | vencida |
 *  | f3     | org_b   | 2026-09 | 30/09/2026 | 200.000   | 30.000   | vencida parcial, implantação |
 *  | f4     | org_b   | 2026-06 | 10/06/2026 |  50.000   | 50.000   | paga, receita adicional |
 *  | f5     | org_a   | 2025-05 | 10/05/2025 |  80.000   | 0        | atraso **fora** da janela de 12 meses |
 *  | f6     | org_b   | 2026-08 | 10/08/2026 | 999.999   | 0        | cancelada: fora de tudo |
 *
 * `f5` é a agulha principal: ela não entra na janela de doze meses (competência
 * 2025-05) e **tem** de entrar nas contas a receber, porque saldo não tem mês.
 * `f6` é a segunda: fatura cancelada não é receita nem conta a receber, e um
 * valor absurdo denuncia na hora qualquer soma que a inclua.
 */
const FATURAS: FaturaDaMassa[] = [
  {
    id: 'inv_r1',
    org: 'org_a',
    numero: '2026-0001',
    competencia: '2026-11',
    vencimento: '2026-11-30',
    itens: [{ tipo: 'MENSALIDADE', quantidade: 1, unitario: 100_000 }],
  },
  {
    id: 'inv_r2',
    org: 'org_a',
    numero: '2026-0002',
    competencia: '2026-10',
    vencimento: '2026-10-10',
    itens: [{ tipo: 'MENSALIDADE', quantidade: 1, unitario: 100_000 }],
  },
  {
    id: 'inv_r3',
    org: 'org_b',
    numero: '2026-0003',
    competencia: '2026-09',
    vencimento: '2026-09-30',
    itens: [{ tipo: 'IMPLANTACAO', quantidade: 1, unitario: 200_000 }],
    pagamentos: [{ valor: 30_000, status: 'PARCIAL' }],
  },
  {
    id: 'inv_r4',
    org: 'org_b',
    numero: '2026-0004',
    competencia: '2026-06',
    vencimento: '2026-06-10',
    itens: [{ tipo: 'SERVICO_ADICIONAL', quantidade: 2, unitario: 25_000 }],
    status: 'PAGA',
    pagamentos: [{ valor: 50_000, status: 'RECEBIDO' }],
  },
  {
    id: 'inv_r5',
    org: 'org_a',
    numero: '2025-0001',
    competencia: '2025-05',
    vencimento: '2025-05-10',
    itens: [{ tipo: 'MENSALIDADE', quantidade: 1, unitario: 80_000 }],
  },
  {
    id: 'inv_r6',
    org: 'org_b',
    numero: '2026-0006',
    competencia: '2026-08',
    vencimento: '2026-08-10',
    itens: [{ tipo: 'MENSALIDADE', quantidade: 1, unitario: 999_999 }],
    status: 'CANCELADA',
  },
];

/** Marca a empresa como cliente, sem mexer em `status` (gatilho da transição). */
function promover(db: Banco, org: string): void {
  db.run('UPDATE organizations SET cliente_desde = ?, atualizado_em = ? WHERE id = ?', [
    '2025-01-10',
    T0.toISOString(),
    org,
  ]);
}

function semearFatura(db: Banco, f: FaturaDaMassa): void {
  const iso = T0.toISOString();
  let passo = 0;
  const proximo = () => new Date(T0.getTime() + (passo += 1000)).toISOString();

  db.run(
    `INSERT INTO invoices (id, organization_id, subscription_id, numero, competencia,
                           status, status_em, vencimento_em, valor_total_centavos,
                           valor_pago_centavos, criado_em, atualizado_em)
     VALUES (?, ?, NULL, ?, ?, 'RASCUNHO', ?, ?, 0, 0, ?, ?)`,
    [f.id, f.org, f.numero, f.competencia, iso, f.vencimento, iso, iso],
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
        `Item ${indice + 1} da massa da tarefa 7.2`,
        item.tipo,
        item.quantidade,
        item.unitario,
        iso,
      ],
    );
  });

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
               'Semeadura de teste da tarefa 7.2', 'usr_f', ?, ?, ?)`,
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

  const destino = f.status ?? 'ABERTA';
  if (destino === 'PAGA') {
    db.run(
      `UPDATE invoices SET status = 'PAGA', status_em = ?, pago_em = ?, atualizado_em = ?
        WHERE id = ?`,
      [proximo(), iso, iso, f.id],
    );
    return;
  }
  if (destino === 'CANCELADA') {
    db.run(
      `UPDATE invoices SET status = 'CANCELADA', status_em = ?, cancelado_em = ?,
              cancelamento_motivo = 'Cancelamento da massa de teste', atualizado_em = ?
        WHERE id = ?`,
      [proximo(), iso, iso, f.id],
    );
  }
}

/** O cenário com as seis faturas e as duas empresas já promovidas a cliente. */
function comMassaDeFaturas(): Cenario {
  const c = cenarioDuasEmpresas();
  promover(c.db, 'org_a');
  promover(c.db, 'org_b');
  for (const f of FATURAS) semearFatura(c.db, f);
  return c;
}

/**
 * Assinatura pelo caminho real: contrato vigente da fase 3, assinatura nascida
 * dele e estado andado por transição. Os gatilhos de `021_financeiro.sql`
 * recusam `INSERT` direto, e com razão.
 */
async function comAssinatura(
  c: Cenario,
  org: string,
  valorCentavos: number,
  status: 'ATIVA' | 'PENDENTE' = 'ATIVA',
): Promise<void> {
  const { contratoId } = await comContratoVigente(c, armazenamento, {
    organizacao: org,
    leadId: `led_rec_${org}`,
    cnpj: org === 'org_a' ? '11111111000191' : '22222222000192',
  });

  const criada = criarAssinaturaDoContrato(
    c.db,
    c.ctxFlex,
    { contratoId, organizacao: org },
    { ator: ATOR, origem: ORIGEM, agora: new Date(T0.getTime() + 30 * 60_000) },
  );
  assert.equal(criada.ok, true);
  if (!criada.ok) throw new Error('assinatura não criada');

  if (status === 'ATIVA') {
    const mudou = mudarStatusDaAssinatura(
      c.db,
      c.ctxFlex,
      { assinaturaId: criada.assinaturaId, para: 'ATIVA', organizacao: org },
      { ator: ATOR, origem: ORIGEM, agora: new Date(T0.getTime() + 60 * 60_000) },
    );
    assert.equal(mudou.ok, true);
  }

  c.db.run('UPDATE subscriptions SET valor_mensal_centavos = ? WHERE id = ?', [
    valorCentavos,
    criada.assinaturaId,
  ]);
}

// ---------------------------------------------------------------------------
// Guardas
// ---------------------------------------------------------------------------

describe('guarda da receita executiva', () => {
  it('recusa sessão de cliente em toda função exportada', () => {
    const c = comMassaDeFaturas();
    assert.throws(() => exigirLeituraDeReceita(c.ctxClienteA), EscopoIncorretoError);
    assert.throws(() => receitaRecorrente(c.db, c.ctxClienteA), EscopoIncorretoError);
    assert.throws(() => receitaFaturada(c.db, c.ctxClienteA, REFERENCIA), EscopoIncorretoError);
    assert.throws(() => contasEmAberto(c.db, c.ctxClienteA, REFERENCIA), EscopoIncorretoError);
    assert.throws(() => receitaPrevista(c.db, c.ctxClienteA, REFERENCIA), EscopoIncorretoError);
  });

  it('cada função tem a própria guarda, e não a de quem chama', () => {
    const c = comMassaDeFaturas();
    // O comercial tem `relatorio.ler` e não tem `financeiro.ler` (seed de 001).
    const comercial = ctxComPapel(c.db, 'COMERCIAL');
    assert.throws(() => receitaRecorrente(c.db, comercial), PermissaoNegadaError);
    assert.throws(() => receitaFaturada(c.db, comercial, REFERENCIA), PermissaoNegadaError);
    assert.throws(() => contasEmAberto(c.db, comercial, REFERENCIA), PermissaoNegadaError);
    assert.throws(() => receitaPrevista(c.db, comercial, REFERENCIA), PermissaoNegadaError);
  });

  it('para quem não tem acesso financeiro, a visão diz o motivo e não devolve zeros', () => {
    const c = comMassaDeFaturas();
    const comercial = ctxComPapel(c.db, 'COMERCIAL');
    const bloco = visaoDaReceita(c.db, comercial, REFERENCIA);
    assert.equal(bloco.disponivel, false);
    if (bloco.disponivel) throw new Error('o comercial não deveria ver receita');
    assert.match(bloco.motivo, /dado financeiro/);
  });

  it('recusa sessão de cliente mesmo na visão que devolve bloco', () => {
    const c = comMassaDeFaturas();
    // O cliente financeiro tem `financeiro.ler` no escopo dele, então o `pode`
    // passa e a guarda de escopo é a que tem de recusar. É o caso que um
    // `return` antecipado esconderia.
    const clienteFinanceiro = ctxComPapel(c.db, 'CLIENTE_FINANCEIRO', 'org_a');
    assert.throws(
      () => visaoDaReceita(c.db, clienteFinanceiro, REFERENCIA),
      EscopoIncorretoError,
    );
  });
});

// ---------------------------------------------------------------------------
// MRR e ARR
// ---------------------------------------------------------------------------

describe('receita recorrente', () => {
  it('MRR é a soma das mensalidades que cobram, e ARR é ele vezes doze', async () => {
    const c = cenarioDuasEmpresas();
    promover(c.db, 'org_a');
    promover(c.db, 'org_b');
    await comAssinatura(c, 'org_a', 150_000);
    await comAssinatura(c, 'org_b', 250_000);

    const r = receitaRecorrente(c.db, c.ctxFlex);
    assert.equal(r.assinaturas, 2);
    // 150.000 + 250.000.
    assert.equal(r.mrrCentavos, 400_000);
    // 400.000 × 12.
    assert.equal(r.arrCentavos, 4_800_000);
    assert.equal(r.medioCentavos, 200_000);
  });

  it('assinatura que não cobra fica fora do MRR', async () => {
    const c = cenarioDuasEmpresas();
    promover(c.db, 'org_a');
    promover(c.db, 'org_b');
    await comAssinatura(c, 'org_a', 150_000, 'ATIVA');
    await comAssinatura(c, 'org_b', 900_000, 'PENDENTE');

    const r = receitaRecorrente(c.db, c.ctxFlex);
    assert.equal(r.assinaturas, 1);
    assert.equal(r.mrrCentavos, 150_000);
  });

  it('sem assinatura, MRR e ARR são zero e o médio é nulo', () => {
    const c = comMassaDeFaturas();
    const r = receitaRecorrente(c.db, c.ctxFlex);
    assert.equal(r.assinaturas, 0);
    assert.equal(r.mrrCentavos, 0);
    assert.equal(r.arrCentavos, 0);
    assert.equal(r.medioCentavos, null);
  });

  it('conta a assinatura que cobra mesmo de empresa ainda não promovida', async () => {
    const c = cenarioDuasEmpresas();
    promover(c.db, 'org_a');
    await comAssinatura(c, 'org_a', 150_000);
    await comAssinatura(c, 'org_b', 700_000);

    const r = receitaRecorrente(c.db, c.ctxFlex);
    // Beta não foi promovida a cliente, e a mensalidade dela é cobrada do
    // mesmo jeito: a geração de fatura não olha `cliente_desde`. Deixá-la
    // fora declararia menos receita recorrente do que a Flex fatura.
    assert.equal(r.assinaturas, 2);
    assert.equal(r.mrrCentavos, 850_000);
  });

  it('empresa excluída logicamente sai do MRR', async () => {
    const c = cenarioDuasEmpresas();
    promover(c.db, 'org_a');
    await comAssinatura(c, 'org_a', 150_000);
    await comAssinatura(c, 'org_b', 700_000);
    c.db.run('UPDATE organizations SET excluido_em = ? WHERE id = ?', [T0.toISOString(), 'org_b']);

    const r = receitaRecorrente(c.db, c.ctxFlex);
    assert.equal(r.assinaturas, 1);
    assert.equal(r.mrrCentavos, 150_000);
  });

  it('o MRR e a projeção falam do mesmo conjunto de assinaturas', async () => {
    const c = cenarioDuasEmpresas();
    // Uma promovida e uma não: se os dois números usassem universos
    // diferentes, a tela diria "nenhuma assinatura cobrando" ao lado de uma
    // projeção feita a partir dela. Foi o achado da revisão da 7.2.
    promover(c.db, 'org_a');
    await comAssinatura(c, 'org_a', 150_000);
    await comAssinatura(c, 'org_b', 700_000);

    const r = receitaRecorrente(c.db, c.ctxFlex);
    const p = receitaPrevista(c.db, c.ctxFlex, REFERENCIA);
    assert.equal(r.assinaturas, 2);
    assert.equal(p.assinaturas, 2);
    assert.equal(p.semAssinaturaQueProjeta, false);
  });

  it('assinatura ativa com vigência terminada conta no MRR e não projeta', async () => {
    const c = cenarioDuasEmpresas();
    promover(c.db, 'org_a');
    await comAssinatura(c, 'org_a', 150_000);
    c.db.run(
      `UPDATE subscriptions SET inicio_em = '2025-01-01', fim_em = '2026-10-31',
              proxima_competencia = '2026-11'
        WHERE organization_id = 'org_a'`,
    );

    const r = receitaRecorrente(c.db, c.ctxFlex);
    const p = receitaPrevista(c.db, c.ctxFlex, REFERENCIA);
    // Os dois são verdade ao mesmo tempo, e por isso a tela **não** pode ler
    // `semAssinaturaQueProjeta` como "nenhuma assinatura cobra".
    assert.equal(r.assinaturas, 1);
    assert.equal(p.projetadoCentavos, 0);
    assert.equal(p.semAssinaturaQueProjeta, true);
  });
});

// ---------------------------------------------------------------------------
// Receita faturada na janela
// ---------------------------------------------------------------------------

describe('receita faturada', () => {
  it('a janela é de doze competências e acaba no mês de referência', () => {
    const c = comMassaDeFaturas();
    const f = receitaFaturada(c.db, c.ctxFlex, REFERENCIA);
    assert.equal(MESES_DA_RECEITA, 12);
    assert.equal(f.ate, '2026-11');
    assert.equal(f.de, '2025-12');
  });

  it('soma só as faturas da janela que estão na carteira', () => {
    const c = comMassaDeFaturas();
    const f = receitaFaturada(c.db, c.ctxFlex, REFERENCIA);

    // f1, f2, f3 e f4. f5 é de 2025-05 (fora) e f6 está cancelada.
    assert.equal(f.faturas, 4);
    // 100.000 + 100.000 + 200.000 + 50.000.
    assert.equal(f.faturadoCentavos, 450_000);
    // 30.000 parciais de f3 + 50.000 de f4.
    assert.equal(f.recebidoCentavos, 80_000);
  });

  it('quebra o faturado por tipo e separa implantação de adicional', () => {
    const c = comMassaDeFaturas();
    const f = receitaFaturada(c.db, c.ctxFlex, REFERENCIA);

    // f1 + f2.
    assert.equal(f.mensalidadeCentavos, 200_000);
    // f3.
    assert.equal(f.implantacaoCentavos, 200_000);
    // f4: dois serviços de 25.000.
    assert.equal(f.adicionalCentavos, 50_000);
    assert.equal(
      f.mensalidadeCentavos + f.implantacaoCentavos + f.adicionalCentavos,
      f.faturadoCentavos,
      'os três blocos têm de fechar com o total faturado da janela',
    );

    const porTipo = new Map(f.porTipo.map((l) => [l.tipo, l.faturadoCentavos]));
    assert.equal(porTipo.get('MENSALIDADE'), 200_000);
    assert.equal(porTipo.get('IMPLANTACAO'), 200_000);
    assert.equal(porTipo.get('SERVICO_ADICIONAL'), 50_000);
    assert.equal(porTipo.get('INTEGRACAO') ?? 0, 0);
  });

  it('o mês de referência é só a competência dele', () => {
    const c = comMassaDeFaturas();
    const f = receitaFaturada(c.db, c.ctxFlex, REFERENCIA);
    // Só f1 é de 2026-11, e ninguém pagou nada dela.
    assert.equal(f.mesFaturadoCentavos, 100_000);
    assert.equal(f.mesRecebidoCentavos, 0);
  });

  it('sem fatura nenhuma, diz que a carteira está vazia em vez de somar zero calado', () => {
    const c = cenarioDuasEmpresas();
    const f = receitaFaturada(c.db, c.ctxFlex, REFERENCIA);
    assert.equal(f.carteiraInteiraVazia, true);
    assert.equal(f.faturadoCentavos, 0);
    assert.equal(f.faturas, 0);
  });

  it('com fatura fora da janela, a carteira não é declarada vazia', () => {
    const c = cenarioDuasEmpresas();
    promover(c.db, 'org_a');
    semearFatura(c.db, FATURAS[4]!);
    const f = receitaFaturada(c.db, c.ctxFlex, REFERENCIA);
    // Nada na janela, mas há fatura na carteira: a tela precisa dizer coisas
    // diferentes nos dois casos.
    assert.equal(f.faturas, 0);
    assert.equal(f.carteiraInteiraVazia, false);
  });
});

// ---------------------------------------------------------------------------
// Contas a receber, vencidos e inadimplência
// ---------------------------------------------------------------------------

describe('contas em aberto', () => {
  it('o saldo em aberto não tem recorte de mês', () => {
    const c = comMassaDeFaturas();
    const contas = contasEmAberto(c.db, c.ctxFlex, REFERENCIA);

    // f1 (100.000) + f2 (100.000) + f3 (200.000 − 30.000) + f5 (80.000).
    // f4 está paga e f6 cancelada.
    assert.equal(contas.emAbertoCentavos, 450_000);
    // f2, f3 e f5 já venceram; f1 vence em 30/11 e não conta.
    assert.equal(contas.vencidoCentavos, 350_000);
    assert.equal(contas.faturasVencidas, 3);
  });

  it('a taxa de inadimplência é o vencido sobre o que está em aberto', () => {
    const c = comMassaDeFaturas();
    const contas = contasEmAberto(c.db, c.ctxFlex, REFERENCIA);
    // 350.000 / 450.000.
    assert.ok(contas.taxaInadimplencia !== null);
    assert.ok(Math.abs((contas.taxaInadimplencia ?? 0) - 350_000 / 450_000) < 1e-12);
  });

  it('sem saldo em aberto, a taxa é nula e não 0 %', () => {
    const c = cenarioDuasEmpresas();
    promover(c.db, 'org_b');
    semearFatura(c.db, FATURAS[3]!);
    const contas = contasEmAberto(c.db, c.ctxFlex, REFERENCIA);
    assert.equal(contas.emAbertoCentavos, 0);
    assert.equal(contas.taxaInadimplencia, null);
    assert.equal(contas.semInadimplencia, true);
  });

  it('lista os devedores do maior saldo para o menor, com o atraso de cada um', () => {
    const c = comMassaDeFaturas();
    const contas = contasEmAberto(c.db, c.ctxFlex, REFERENCIA);

    assert.equal(contas.clientesInadimplentes, 2);
    const [primeiro, segundo] = contas.maioresDevedores;
    // Alfa: f2 (100.000) + f5 (80.000) = 180.000. Beta: f3 = 170.000.
    assert.equal(primeiro?.organizationId, 'org_a');
    assert.equal(primeiro?.saldoCentavos, 180_000);
    assert.equal(primeiro?.faturas, 2);
    assert.equal(segundo?.organizationId, 'org_b');
    assert.equal(segundo?.saldoCentavos, 170_000);

    // f5 venceu em 10/05/2025 e a referência é 25/11/2026: 564 dias, contados
    // à mão (365 de um ano + 199 de 10/05 a 25/11).
    assert.equal(primeiro?.maiorAtrasoDias, 564);
    assert.equal(contas.maiorAtrasoDias, 564);
  });

  it('a lista do dashboard para em cinco devedores e a contagem continua inteira', () => {
    const c = comMassaDeFaturas();
    const iso = T0.toISOString();
    // Mais seis empresas, cada uma com uma fatura vencida pequena: sete
    // devedores no total, cinco na lista.
    for (let i = 0; i < 6; i += 1) {
      const org = `org_dev_${i}`;
      c.db.run(
        `INSERT INTO organizations (id, razao_social, cnpj, cliente_desde, criado_em, atualizado_em)
         VALUES (?, ?, ?, '2025-01-10', ?, ?)`,
        [org, `Devedora ${i}`, `8000000000019${i}`, iso, iso],
      );
      semearFatura(c.db, {
        id: `inv_dev_${i}`,
        org,
        numero: `2026-10${i}0`,
        competencia: '2026-07',
        vencimento: '2026-07-10',
        itens: [{ tipo: 'MENSALIDADE', quantidade: 1, unitario: 10_000 + i }],
      });
    }

    const contas = contasEmAberto(c.db, c.ctxFlex, REFERENCIA);
    assert.equal(contas.clientesInadimplentes, 8);
    assert.equal(contas.maioresDevedores.length, DEVEDORES_NO_DASHBOARD);
    assert.equal(contas.maioresDevedores[0]?.organizationId, 'org_a');
  });

  it('fatura vencida e quitada depois não é inadimplência de ninguém', () => {
    const c = comMassaDeFaturas();
    // Beta paga os 170.000 que faltavam de f3.
    c.db.run(
      `INSERT INTO payments (id, organization_id, invoice_id, status, valor_centavos, meio,
                             origem, justificativa, registrado_por_user_id, recebido_em,
                             criado_em, atualizado_em)
       VALUES ('pay_quita', 'org_b', 'inv_r3', 'RECEBIDO', 170000, 'PIX', 'MANUAL',
               'Quitação no teste', 'usr_f', ?, ?, ?)`,
      [T0.toISOString(), T0.toISOString(), T0.toISOString()],
    );

    const contas = contasEmAberto(c.db, c.ctxFlex, REFERENCIA);
    assert.equal(contas.clientesInadimplentes, 1);
    // Sobram f2 (100.000) e f5 (80.000), as duas da Alfa.
    assert.equal(contas.vencidoCentavos, 180_000);
  });
});

// ---------------------------------------------------------------------------
// Receita prevista
// ---------------------------------------------------------------------------

describe('receita prevista', () => {
  it('separa o faturado a vencer da projeção, e não entrega soma dos dois', () => {
    const c = comMassaDeFaturas();
    const p = receitaPrevista(c.db, c.ctxFlex, REFERENCIA);

    // f1 é a única em aberto e a vencer dentro do horizonte.
    assert.equal(p.aVencerCentavos, 100_000);
    // Sem assinatura nenhuma na massa de faturas, não há o que projetar.
    assert.equal(p.projetadoCentavos, 0);
    assert.equal(p.assinaturas, 0);
    assert.equal(p.semAssinaturaQueProjeta, true);
    assert.ok(!Object.keys(p).includes('totalCentavos'), 'não existe total que una as duas colunas');
    assert.match(p.regra, /não é fatura/i);
  });

  it('projeta pelos ciclos da assinatura que cobra, sem misturar com fatura', async () => {
    const c = cenarioDuasEmpresas();
    promover(c.db, 'org_a');
    await comAssinatura(c, 'org_a', 150_000);

    const p = receitaPrevista(c.db, c.ctxFlex, REFERENCIA);
    assert.equal(p.assinaturas, 1);
    assert.equal(p.semAssinaturaQueProjeta, false);
    assert.ok(p.projetadoCentavos > 0, 'a assinatura ativa tem ciclo a projetar');
    assert.equal(p.aVencerCentavos, 0, 'não há fatura emitida nesta massa');
    assert.equal(p.semPrevisao, false);
  });

  it('o horizonte começa no mês de referência', () => {
    const c = comMassaDeFaturas();
    const p = receitaPrevista(c.db, c.ctxFlex, REFERENCIA);
    assert.equal(p.de, '2026-11');
    assert.equal(p.ate, '2027-10');
  });
});

// ---------------------------------------------------------------------------
// A visão inteira
// ---------------------------------------------------------------------------

describe('visão da receita', () => {
  it('junta os quatro blocos no mesmo dia de referência', async () => {
    const c = comMassaDeFaturas();
    await comAssinatura(c, 'org_a', 150_000);

    const bloco = visaoDaReceita(c.db, c.ctxFlex, REFERENCIA);
    assert.equal(bloco.disponivel, true);
    if (!bloco.disponivel) throw new Error('bloco indisponível');
    const v = bloco.valor;

    assert.equal(v.referencia, '2026-11-25');
    assert.equal(v.recorrente.mrrCentavos, 150_000);
    assert.equal(v.faturada.faturadoCentavos, 450_000);
    assert.equal(v.contas.emAbertoCentavos, 450_000);
    assert.equal(v.prevista.aVencerCentavos, 100_000);
    assert.equal(v.faturada.ate, '2026-11');
  });
});
