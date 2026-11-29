/**
 * Conciliação financeira no Painel (seção 6.5; tarefa 5.11).
 *
 * A massa é montada **direto nas tabelas de `021_financeiro.sql`**, como a
 * divisão da frente B manda. O que não é fabricado à mão é a regra: a fatura
 * nasce `RASCUNHO` e é aberta por `UPDATE`, porque é isso que os gatilhos do
 * esquema exigem.
 *
 * O gateway entra por uma porta de teste com `realizaOperacaoReal: true` —
 * nenhuma chamada externa acontece, e é a porta que o teste controla que diz o
 * que o "fornecedor" responde.
 */
import assert from 'node:assert/strict';
import { beforeEach, describe, it } from 'node:test';
import { cenarioDuasEmpresas, ctxComPapel, T0, type Cenario } from '../ajuda/cenario.ts';
import { bancoComTrilhaQuebrada, TrilhaQuebradaError } from '../ajuda/trilha.ts';
import type { Banco } from '../../lib/db/driver.ts';
import { EscopoIncorretoError, PermissaoNegadaError } from '../../lib/auth/rbac.ts';
import {
  GatewayIndisponivelError,
  type PortaPagamento,
  type ResultadoDeCobranca,
  type StatusCobranca,
} from '../../lib/integracoes/pagamento/porta.ts';
import {
  ACAO_CONCILIACAO,
  MEIOS_LANCAMENTO_MANUAL,
  confrontarComGateway,
  divergenciasInternas,
  faturaParaLancamento,
  filaDeConciliacao,
  filtroDeConciliacao,
  lancarPagamentoManual,
  TETO_FILA,
  urlDeConciliacao,
  type EntradaLancamento,
} from '../../lib/financeiro/interno/conciliacao.ts';
import { eDivergenciaDeConfronto } from '../../lib/financeiro/interno/conciliacao-tipos.ts';

const ATOR = {
  tipo: 'USUARIO' as const,
  userId: 'usr_f',
  nome: 'Caio (Flex)',
  email: 'caio@flex.test',
};
const ORIGEM = { area: 'PAINEL' as const, ip: '203.0.113.7', userAgent: 'teste' };

/** `T0` é 25/11/2026 ao meio-dia. O lançamento acontece um dia depois. */
const DEPOIS = new Date(T0.getTime() + 86_400_000);
const ESCRITA = { ator: ATOR, origem: ORIGEM, agora: DEPOIS };
const HOJE_LANCAMENTO = '2026-11-26';

const SEM_RECORTE = filtroDeConciliacao();

// ---------------------------------------------------------------------------
// Massa
// ---------------------------------------------------------------------------

type Pagamento = {
  valor: number;
  status: 'PENDENTE' | 'PARCIAL' | 'RECEBIDO';
  origem?: 'MANUAL' | 'GATEWAY';
  gatewayId?: string;
  conciliado?: boolean;
};

type Fatura = {
  id: string;
  org: string;
  numero: string;
  competencia: string;
  vencimento: string;
  total: number;
  status?: 'ABERTA' | 'PAGA' | 'VENCIDA' | 'ESTORNADA' | 'CANCELADA' | 'RASCUNHO';
  pagamentos?: Pagamento[];
};

function promover(db: Banco, org: string): void {
  db.run('UPDATE organizations SET cliente_desde = ?, atualizado_em = ? WHERE id = ?', [
    '2026-01-10',
    T0.toISOString(),
    org,
  ]);
}

/** Semeia a fatura pelo caminho que o esquema permite, e devolve o id. */
function semearFatura(db: Banco, f: Fatura): string {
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
  db.run(
    `INSERT INTO invoice_itens (id, organization_id, invoice_id, ordem, descricao,
                                tipo_receita, quantidade, valor_unitario_centavos, criado_em)
     VALUES (?, ?, ?, 1, 'Mensalidade da plataforma', 'MENSALIDADE', 1, ?, ?)`,
    [`${f.id}_i1`, f.org, f.id, f.total, iso],
  );

  const destino = f.status ?? 'ABERTA';
  if (destino === 'RASCUNHO') return f.id;

  db.run(
    `UPDATE invoices SET status = 'ABERTA', status_em = ?, aberta_em = ?,
            valor_total_centavos = ?, atualizado_em = ? WHERE id = ?`,
    [proximo(), iso, f.total, iso, f.id],
  );

  let pago = 0;
  (f.pagamentos ?? []).forEach((p, indice) => {
    const abate = p.status === 'PARCIAL' || p.status === 'RECEBIDO';
    const origem = p.origem ?? 'MANUAL';
    db.run(
      `INSERT INTO payments (id, organization_id, invoice_id, status, valor_centavos, meio,
                             origem, gateway_pagamento_id, justificativa,
                             registrado_por_user_id, recebido_em, conciliado_em,
                             criado_em, atualizado_em)
       VALUES (?, ?, ?, ?, ?, 'TRANSFERENCIA', ?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        `${f.id}_p${indice}`,
        f.org,
        f.id,
        p.status,
        p.valor,
        origem,
        origem === 'GATEWAY' ? (p.gatewayId ?? `gw_${f.id}_${indice}`) : null,
        origem === 'MANUAL' ? 'Semeadura de teste da tarefa 5.11' : null,
        origem === 'MANUAL' ? 'usr_f' : null,
        abate ? iso : null,
        p.conciliado ? iso : null,
        iso,
        iso,
      ],
    );
    if (abate) {
      pago += p.valor;
      db.run('UPDATE invoices SET valor_pago_centavos = ?, atualizado_em = ? WHERE id = ?', [
        pago,
        iso,
        f.id,
      ]);
    }
  });

  if (destino === 'ABERTA') return f.id;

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
    return f.id;
  }

  if (destino === 'CANCELADA') {
    db.run(
      `UPDATE invoices SET status = 'CANCELADA', status_em = ?, cancelado_em = ?,
              cancelamento_motivo = 'Cancelamento de teste', atualizado_em = ? WHERE id = ?`,
      [proximo(), iso, iso, f.id],
    );
    return f.id;
  }

  db.run(`UPDATE invoices SET status = 'VENCIDA', status_em = ?, atualizado_em = ? WHERE id = ?`, [
    proximo(),
    iso,
    f.id,
  ]);
  return f.id;
}

/** Porta de teste: não sai do processo, e responde o que o teste combinou. */
function portaDeTeste(
  respostas: Record<string, ResultadoDeCobranca | null>,
  opcoes?: { indisponivel?: boolean },
): PortaPagamento {
  const naoUsado = () => {
    throw new Error('a conciliação não pode cobrar, tokenizar nem estornar');
  };
  return {
    adaptador: 'teste',
    realizaOperacaoReal: true,
    ativa: true,
    moeda: 'BRL',
    criarCliente: naoUsado,
    tokenizarCartao: naoUsado,
    cobrar: naoUsado,
    estornar: naoUsado,
    async consultar(cobrancaId: string) {
      if (opcoes?.indisponivel) {
        throw new GatewayIndisponivelError('timeout', 'o fornecedor não respondeu');
      }
      return respostas[cobrancaId] ?? null;
    },
  };
}

function cobranca(valorCentavos: number, status: StatusCobranca): ResultadoDeCobranca {
  return {
    cobrancaId: 'irrelevante',
    status,
    valorCentavos,
    moeda: 'BRL',
    meio: 'PIX',
    repetida: false,
  };
}

const ENTRADA_BASE: Omit<EntradaLancamento, 'fatura'> = {
  valorCentavos: 50_000,
  meio: 'PIX',
  recebidoEm: HOJE_LANCAMENTO,
  justificativa: 'Pix recebido na conta da Flex, conferido no extrato do dia.',
};

function somaPaga(db: Banco, faturaId: string): number {
  return (
    db.one<{ v: number }>('SELECT valor_pago_centavos AS v FROM invoices WHERE id = ?', [faturaId])
      ?.v ?? -1
  );
}

function statusFatura(db: Banco, faturaId: string): string {
  return db.one<{ s: string }>('SELECT status AS s FROM invoices WHERE id = ?', [faturaId])?.s ?? '';
}

// ---------------------------------------------------------------------------

describe('conciliação: fila de faturas com saldo', () => {
  let c: Cenario;

  beforeEach(() => {
    c = cenarioDuasEmpresas();
    promover(c.db, 'org_a');
    promover(c.db, 'org_b');
    // Aberta, sem nada pago: saldo inteiro.
    semearFatura(c.db, {
      id: 'inv_aberta',
      org: 'org_a',
      numero: 'AV-2026-0001',
      competencia: '2026-11',
      vencimento: '2026-12-05',
      total: 300_000,
    });
    // Parcial: metade entrou.
    semearFatura(c.db, {
      id: 'inv_parcial',
      org: 'org_a',
      numero: 'AV-2026-0002',
      competencia: '2026-10',
      vencimento: '2026-10-05',
      total: 200_000,
      pagamentos: [{ valor: 80_000, status: 'PARCIAL' }],
    });
    // Quitada: sai da fila.
    semearFatura(c.db, {
      id: 'inv_paga',
      org: 'org_a',
      numero: 'AV-2026-0003',
      competencia: '2026-09',
      vencimento: '2026-09-05',
      total: 100_000,
      status: 'PAGA',
      pagamentos: [{ valor: 100_000, status: 'RECEBIDO' }],
    });
    // Da outra empresa.
    semearFatura(c.db, {
      id: 'inv_beta',
      org: 'org_b',
      numero: 'AV-2026-0004',
      competencia: '2026-11',
      vencimento: '2026-11-20',
      total: 500_000,
    });
  });

  it('lista só o que tem saldo, da mais antiga para a mais nova', () => {
    const fila = filaDeConciliacao(c.db, c.ctxFlex, SEM_RECORTE, HOJE_LANCAMENTO);
    assert.deepEqual(
      fila.linhas.map((l) => l.faturaId),
      ['inv_parcial', 'inv_beta', 'inv_aberta'],
    );
    assert.equal(fila.carteiraVazia, false);
    assert.equal(fila.truncado, false);
  });

  it('o saldo exibido é a soma das linhas, em centavos inteiros', () => {
    const fila = filaDeConciliacao(c.db, c.ctxFlex, SEM_RECORTE, HOJE_LANCAMENTO);
    const soma = fila.linhas.reduce((t, l) => t + l.saldoCentavos, 0);
    assert.equal(fila.saldoCentavos, soma);
    // 120.000 + 500.000 + 300.000
    assert.equal(fila.saldoCentavos, 920_000);
    assert.ok(Number.isInteger(fila.saldoCentavos));
  });

  it('a situação derivada distingue parcial de vencido e de pendente', () => {
    const fila = filaDeConciliacao(c.db, c.ctxFlex, SEM_RECORTE, HOJE_LANCAMENTO);
    const porId = new Map(fila.linhas.map((l) => [l.faturaId, l]));
    assert.equal(porId.get('inv_parcial')?.situacao, 'PARCIAL');
    assert.equal(porId.get('inv_beta')?.situacao, 'VENCIDO');
    assert.equal(porId.get('inv_aberta')?.situacao, 'PENDENTE');
  });

  it('o recorte por cliente e por competência fecha', () => {
    const porCliente = filaDeConciliacao(
      c.db,
      c.ctxFlex,
      filtroDeConciliacao({ cliente: 'org_a' }),
      HOJE_LANCAMENTO,
    );
    assert.deepEqual(
      porCliente.linhas.map((l) => l.faturaId),
      ['inv_parcial', 'inv_aberta'],
    );
    assert.equal(porCliente.saldoCentavos, 420_000);

    const porCompetencia = filaDeConciliacao(
      c.db,
      c.ctxFlex,
      filtroDeConciliacao({ competencia: '2026-11' }),
      HOJE_LANCAMENTO,
    );
    assert.deepEqual(
      porCompetencia.linhas.map((l) => l.faturaId),
      ['inv_beta', 'inv_aberta'],
    );

    const ambos = filaDeConciliacao(
      c.db,
      c.ctxFlex,
      filtroDeConciliacao({ cliente: 'org_b', competencia: '2026-11' }),
      HOJE_LANCAMENTO,
    );
    assert.deepEqual(
      ambos.linhas.map((l) => l.faturaId),
      ['inv_beta'],
    );
  });

  it('conta os pagamentos que ainda não foram conferidos', () => {
    const fila = filaDeConciliacao(c.db, c.ctxFlex, SEM_RECORTE, HOJE_LANCAMENTO);
    const parcial = fila.linhas.find((l) => l.faturaId === 'inv_parcial');
    assert.equal(parcial?.pagamentos, 1);
    assert.equal(parcial?.pagamentosSemConciliar, 1);
  });

  it('carteira sem fatura nenhuma se declara vazia', () => {
    const vazio = cenarioDuasEmpresas();
    const fila = filaDeConciliacao(vazio.db, vazio.ctxFlex, SEM_RECORTE, HOJE_LANCAMENTO);
    assert.equal(fila.linhas.length, 0);
    assert.equal(fila.carteiraVazia, true);
  });

  it('o teto da fila não é gasto com fatura quitada', () => {
    // O defeito que este teste tranca: o `LIMIT` ficava antes do filtro de
    // saldo, e faturas quitadas — que são as mais antigas, e a ordem é por
    // vencimento crescente — ocupavam as vagas. A fila voltava vazia havendo
    // saldo a receber, e a tela afirmava que não faltava nada.
    const cheio = cenarioDuasEmpresas();
    promover(cheio.db, 'org_a');
    for (let i = 0; i < TETO_FILA + 1; i += 1) {
      semearFatura(cheio.db, {
        id: `inv_quit_${i}`,
        org: 'org_a',
        numero: `QT-2026-${String(i).padStart(6, '0')}`,
        competencia: '2026-01',
        vencimento: '2026-01-05',
        total: 10_000,
        status: 'PAGA',
        pagamentos: [{ valor: 10_000, status: 'RECEBIDO' }],
      });
    }
    semearFatura(cheio.db, {
      id: 'inv_viva',
      org: 'org_a',
      numero: 'QT-2026-999999',
      competencia: '2026-12',
      vencimento: '2026-12-20',
      total: 777_000,
    });

    const fila = filaDeConciliacao(cheio.db, cheio.ctxFlex, SEM_RECORTE, HOJE_LANCAMENTO);
    assert.deepEqual(
      fila.linhas.map((l) => l.faturaId),
      ['inv_viva'],
    );
    assert.equal(fila.saldoCentavos, 777_000);
    assert.equal(fila.truncado, false, 'nada foi escondido: o corte é da fila de verdade');
  });

  it('parâmetro ilegível na URL vira recorte vazio, não erro', () => {
    const filtro = filtroDeConciliacao({
      cliente: "org_a' OR 1=1",
      competencia: '2026-13',
      fatura: '../../etc',
    });
    assert.deepEqual(filtro, { cliente: '', competencia: '', fatura: '' });
    assert.equal(urlDeConciliacao(filtro), '/admin/financeiro/conciliacao');
    assert.equal(
      urlDeConciliacao({ cliente: 'org_a', fatura: 'inv_aberta' }),
      '/admin/financeiro/conciliacao?cliente=org_a&fatura=inv_aberta',
    );
  });
});

describe('conciliação: divergências internas', () => {
  let c: Cenario;

  beforeEach(() => {
    c = cenarioDuasEmpresas();
    promover(c.db, 'org_a');
  });

  it('nenhuma divergência quando a fatura fecha com os pagamentos', () => {
    semearFatura(c.db, {
      id: 'inv_ok',
      org: 'org_a',
      numero: 'AV-2026-0001',
      competencia: '2026-11',
      vencimento: '2026-12-05',
      total: 100_000,
      pagamentos: [{ valor: 40_000, status: 'PARCIAL' }],
    });
    assert.deepEqual(divergenciasInternas(c.db, c.ctxFlex, SEM_RECORTE), []);
  });

  it('aponta a soma da fatura fora dos pagamentos', () => {
    const id = semearFatura(c.db, {
      id: 'inv_soma',
      org: 'org_a',
      numero: 'AV-2026-0002',
      competencia: '2026-11',
      vencimento: '2026-12-05',
      total: 100_000,
      pagamentos: [{ valor: 40_000, status: 'PARCIAL' }],
    });
    // Defeito de dado fabricado pelo caminho que o esquema deixa aberto: o
    // pagamento é estornado e ninguém atualiza a soma da fatura. Mexer na
    // coluna direto não serviria — o gatilho `trg_invoices_valor_pago_confere`
    // recusa, e é justamente por isso que a divergência que sobra é esta.
    c.db.run(
      `UPDATE payments SET status = 'ESTORNADO', estornado_em = ?, estorno_motivo = ?
        WHERE invoice_id = ?`,
      [T0.toISOString(), 'devolvido pelo banco pagador', id],
    );

    const achados = divergenciasInternas(c.db, c.ctxFlex, SEM_RECORTE);
    assert.equal(achados.length, 1);
    assert.equal(achados[0]?.tipo, 'SOMA_DIVERGENTE');
    // A fatura continua dizendo que recebeu; os pagamentos dizem que não.
    assert.equal(achados[0]?.registradoCentavos, 40_000);
    assert.equal(achados[0]?.esperadoCentavos, 0);
    assert.equal(eDivergenciaDeConfronto(achados[0]!.tipo), false);
  });

  it('aponta fatura paga sem nenhum pagamento, e não a soma', () => {
    // Fatura paga por pagamento que depois foi apagado da base: o caso em que
    // a cobrança consta recebida e nada a sustenta.
    const id = semearFatura(c.db, {
      id: 'inv_fantasma',
      org: 'org_a',
      numero: 'AV-2026-0003',
      competencia: '2026-10',
      vencimento: '2026-10-05',
      total: 70_000,
      status: 'PAGA',
      pagamentos: [{ valor: 70_000, status: 'RECEBIDO' }],
    });
    c.db.run('UPDATE payments SET status = ?, estornado_em = ?, estorno_motivo = ? WHERE invoice_id = ?', [
      'ESTORNADO',
      T0.toISOString(),
      'pagamento devolvido pelo banco',
      id,
    ]);

    const achados = divergenciasInternas(c.db, c.ctxFlex, SEM_RECORTE);
    assert.equal(achados.length, 1);
    assert.equal(achados[0]?.tipo, 'PAGO_SEM_PAGAMENTO');
    assert.equal(achados[0]?.registradoCentavos, 70_000);
  });

  it('aponta pagamento que abate em fatura cancelada', () => {
    const id = semearFatura(c.db, {
      id: 'inv_cancel',
      org: 'org_a',
      numero: 'AV-2026-0004',
      competencia: '2026-09',
      vencimento: '2026-09-05',
      total: 60_000,
      pagamentos: [{ valor: 20_000, status: 'PARCIAL' }],
    });
    // Cancelamento depois do pagamento: o gatilho barra pagamento novo em
    // fatura cancelada, mas não desfaz o que já estava lá.
    c.db.run(
      `UPDATE invoices SET status = 'CANCELADA', status_em = ?, cancelado_em = ?,
              cancelamento_motivo = 'emitida em duplicidade', atualizado_em = ? WHERE id = ?`,
      [new Date(T0.getTime() + 9000).toISOString(), T0.toISOString(), T0.toISOString(), id],
    );

    const achados = divergenciasInternas(c.db, c.ctxFlex, SEM_RECORTE);
    assert.equal(achados.length, 1);
    assert.equal(achados[0]?.tipo, 'PAGAMENTO_EM_FATURA_ENCERRADA');
    assert.equal(achados[0]?.registradoCentavos, 20_000);
    assert.equal(achados[0]?.esperadoCentavos, 0);
  });

  it('rascunho não entra: fatura que ninguém viu não tem o que conciliar', () => {
    semearFatura(c.db, {
      id: 'inv_rasc',
      org: 'org_a',
      numero: 'AV-2026-0005',
      competencia: '2026-11',
      vencimento: '2026-12-05',
      total: 10_000,
      status: 'RASCUNHO',
    });
    assert.deepEqual(divergenciasInternas(c.db, c.ctxFlex, SEM_RECORTE), []);
  });
});

describe('conciliação: confronto com o gateway', () => {
  let c: Cenario;

  beforeEach(() => {
    c = cenarioDuasEmpresas();
    promover(c.db, 'org_a');
    semearFatura(c.db, {
      id: 'inv_gw',
      org: 'org_a',
      numero: 'AV-2026-0001',
      competencia: '2026-11',
      vencimento: '2026-12-05',
      total: 100_000,
      pagamentos: [
        { valor: 100_000, status: 'RECEBIDO', origem: 'GATEWAY', gatewayId: 'gw_1' },
      ],
    });
  });

  it('adaptador que não realiza operação real não confronta, e diz por quê', async () => {
    const dev = { ...portaDeTeste({}), adaptador: 'dev', realizaOperacaoReal: false };
    const r = await confrontarComGateway(c.db, c.ctxFlex, SEM_RECORTE, dev);
    assert.equal(r.consultado, false);
    assert.equal(r.motivo, 'SEM_ADAPTADOR_REAL');
    assert.equal(r.conferidos, 0);
    assert.deepEqual(r.divergencias, []);
  });

  it('sem pagamento de gateway no recorte, nada é confrontado', async () => {
    const semGateway = cenarioDuasEmpresas();
    promover(semGateway.db, 'org_a');
    semearFatura(semGateway.db, {
      id: 'inv_manual',
      org: 'org_a',
      numero: 'AV-2026-0009',
      competencia: '2026-11',
      vencimento: '2026-12-05',
      total: 10_000,
      pagamentos: [{ valor: 10_000, status: 'RECEBIDO' }],
    });
    const r = await confrontarComGateway(
      semGateway.db,
      semGateway.ctxFlex,
      SEM_RECORTE,
      portaDeTeste({}),
    );
    assert.equal(r.motivo, 'SEM_PAGAMENTO_DE_GATEWAY');
    assert.equal(r.conferidos, 0);
    assert.deepEqual(r.divergencias, []);
  });

  it('gateway que confirma o mesmo valor e situação não gera divergência', async () => {
    const r = await confrontarComGateway(
      c.db,
      c.ctxFlex,
      SEM_RECORTE,
      portaDeTeste({ gw_1: cobranca(100_000, 'CONFIRMADA') }),
    );
    assert.equal(r.consultado, true);
    assert.equal(r.motivo, null);
    assert.equal(r.conferidos, 1);
    assert.deepEqual(r.divergencias, []);
  });

  it('valor diferente é apontado com os dois números', async () => {
    const r = await confrontarComGateway(
      c.db,
      c.ctxFlex,
      SEM_RECORTE,
      portaDeTeste({ gw_1: cobranca(99_000, 'CONFIRMADA') }),
    );
    assert.equal(r.divergencias.length, 1);
    assert.equal(r.divergencias[0]?.tipo, 'VALOR_DIFERENTE');
    assert.equal(r.divergencias[0]?.registradoCentavos, 100_000);
    assert.equal(r.divergencias[0]?.esperadoCentavos, 99_000);
    assert.equal(r.divergencias[0]?.pagamentoId, 'inv_gw_p0');
  });

  it('situação diferente é apontada', async () => {
    const r = await confrontarComGateway(
      c.db,
      c.ctxFlex,
      SEM_RECORTE,
      portaDeTeste({ gw_1: cobranca(100_000, 'ESTORNADA') }),
    );
    assert.equal(r.divergencias.length, 1);
    assert.equal(r.divergencias[0]?.tipo, 'SITUACAO_DIFERENTE');
  });

  it('cobrança recusada no gateway com pagamento aqui é divergência', async () => {
    const r = await confrontarComGateway(
      c.db,
      c.ctxFlex,
      SEM_RECORTE,
      portaDeTeste({ gw_1: cobranca(100_000, 'RECUSADA') }),
    );
    assert.equal(r.divergencias[0]?.tipo, 'SITUACAO_DIFERENTE');
  });

  it('pagamento que o gateway não conhece é apontado sem número do outro lado', async () => {
    const r = await confrontarComGateway(c.db, c.ctxFlex, SEM_RECORTE, portaDeTeste({}));
    assert.equal(r.divergencias.length, 1);
    assert.equal(r.divergencias[0]?.tipo, 'AUSENTE_NO_GATEWAY');
    assert.equal(r.divergencias[0]?.esperadoCentavos, null);
  });

  it('gateway indisponível não entrega conferência pela metade', async () => {
    const r = await confrontarComGateway(
      c.db,
      c.ctxFlex,
      SEM_RECORTE,
      portaDeTeste({}, { indisponivel: true }),
    );
    assert.equal(r.consultado, false);
    assert.equal(r.motivo, 'GATEWAY_INDISPONIVEL');
    assert.equal(r.conferidos, 0);
    assert.deepEqual(r.divergencias, []);
  });

  it('o recorte por empresa vale também no confronto', async () => {
    const r = await confrontarComGateway(
      c.db,
      c.ctxFlex,
      filtroDeConciliacao({ cliente: 'org_b' }),
      portaDeTeste({ gw_1: cobranca(99_000, 'CONFIRMADA') }),
    );
    assert.equal(r.motivo, 'SEM_PAGAMENTO_DE_GATEWAY');
    assert.deepEqual(r.divergencias, []);
  });

});

describe('conciliação: lançamento manual', () => {
  let c: Cenario;

  beforeEach(() => {
    c = cenarioDuasEmpresas();
    promover(c.db, 'org_a');
    promover(c.db, 'org_b');
    semearFatura(c.db, {
      id: 'inv_alvo',
      org: 'org_a',
      numero: 'AV-2026-0001',
      competencia: '2026-11',
      vencimento: '2026-12-05',
      total: 100_000,
    });
    semearFatura(c.db, {
      id: 'inv_beta',
      org: 'org_b',
      numero: 'AV-2026-0002',
      competencia: '2026-11',
      vencimento: '2026-12-05',
      total: 80_000,
    });
  });

  it('cartão não é meio de lançamento manual', () => {
    assert.equal(MEIOS_LANCAMENTO_MANUAL.includes('CARTAO' as never), false);
    assert.ok(MEIOS_LANCAMENTO_MANUAL.includes('PIX'));
  });

  it('abatimento parcial reflete na soma da fatura e não a quita', () => {
    const r = lancarPagamentoManual(
      c.db,
      c.ctxFlex,
      { ...ENTRADA_BASE, fatura: 'inv_alvo', valorCentavos: 40_000 },
      ESCRITA,
    );
    assert.equal(r.ok, true);
    if (!r.ok) return;
    assert.equal(r.valorCentavos, 40_000);
    assert.equal(r.saldoRestanteCentavos, 60_000);
    assert.equal(r.faturaQuitada, false);
    assert.equal(somaPaga(c.db, 'inv_alvo'), 40_000);
    assert.equal(statusFatura(c.db, 'inv_alvo'), 'ABERTA');

    const pagamento = c.db.one<{ status: string; origem: string; conciliado: string | null }>(
      'SELECT status, origem, conciliado_em AS conciliado FROM payments WHERE id = ?',
      [r.pagamentoId],
    );
    assert.equal(pagamento?.status, 'PARCIAL');
    assert.equal(pagamento?.origem, 'MANUAL');
    assert.ok(pagamento?.conciliado, 'lançamento manual nasce conciliado');
  });

  it('abatimento total quita a fatura, com data de pagamento', () => {
    const r = lancarPagamentoManual(
      c.db,
      c.ctxFlex,
      { ...ENTRADA_BASE, fatura: 'inv_alvo', valorCentavos: 100_000 },
      ESCRITA,
    );
    assert.equal(r.ok, true);
    if (!r.ok) return;
    assert.equal(r.faturaQuitada, true);
    assert.equal(r.saldoRestanteCentavos, 0);
    assert.equal(somaPaga(c.db, 'inv_alvo'), 100_000);
    assert.equal(statusFatura(c.db, 'inv_alvo'), 'PAGA');
    assert.ok(
      c.db.one<{ p: string | null }>('SELECT pago_em AS p FROM invoices WHERE id = ?', [
        'inv_alvo',
      ])?.p,
    );
    assert.equal(
      c.db.one<{ s: string }>('SELECT status AS s FROM payments WHERE id = ?', [r.pagamentoId])?.s,
      'RECEBIDO',
    );
  });

  it('dois lançamentos parciais somam e quitam no segundo', () => {
    lancarPagamentoManual(
      c.db,
      c.ctxFlex,
      { ...ENTRADA_BASE, fatura: 'inv_alvo', valorCentavos: 30_000 },
      ESCRITA,
    );
    const segundo = lancarPagamentoManual(
      c.db,
      c.ctxFlex,
      { ...ENTRADA_BASE, fatura: 'inv_alvo', valorCentavos: 70_000 },
      { ...ESCRITA, agora: new Date(DEPOIS.getTime() + 5000) },
    );
    assert.equal(segundo.ok, true);
    assert.equal(somaPaga(c.db, 'inv_alvo'), 100_000);
    assert.equal(statusFatura(c.db, 'inv_alvo'), 'PAGA');
  });

  it('lançamento sem justificativa é recusado, com o campo marcado', () => {
    const r = lancarPagamentoManual(
      c.db,
      c.ctxFlex,
      { ...ENTRADA_BASE, fatura: 'inv_alvo', justificativa: '   ' },
      ESCRITA,
    );
    assert.equal(r.ok, false);
    if (r.ok) return;
    assert.equal(r.motivo, 'campos');
    assert.match(r.campos?.justificativa ?? '', /obrigat/i);
    assert.equal(somaPaga(c.db, 'inv_alvo'), 0);
    assert.equal(c.db.one<{ n: number }>('SELECT COUNT(*) AS n FROM payments')?.n, 0);
  });

  it('justificativa curta é recusada antes do banco', () => {
    const r = lancarPagamentoManual(
      c.db,
      c.ctxFlex,
      { ...ENTRADA_BASE, fatura: 'inv_alvo', justificativa: 'pix' },
      ESCRITA,
    );
    assert.equal(r.ok, false);
    if (r.ok) return;
    assert.match(r.campos?.justificativa ?? '', /10 caracteres/);
  });

  it('justificativa com cara de número de cartão é recusada antes do banco', () => {
    // Texto livre do operador que vai cru para a trilha append-only (achado da
    // revisão do portão da fase 5). A última trava é o gatilho da migração 103.
    const r = lancarPagamentoManual(
      c.db,
      c.ctxFlex,
      {
        ...ENTRADA_BASE,
        fatura: 'inv_alvo',
        justificativa: 'Cliente pagou no cartão 4111 1111 1111 1111, conferido no extrato.',
      },
      ESCRITA,
    );
    assert.equal(r.ok, false);
    if (r.ok) return;
    assert.match(r.campos?.justificativa ?? '', /cart/i);
    assert.equal(
      c.db.query("SELECT id FROM payments WHERE origem = 'MANUAL'").length,
      0,
      'nada foi gravado',
    );
  });

  it('lançamento acima do saldo é recusado, e a recusa diz o saldo', () => {
    const r = lancarPagamentoManual(
      c.db,
      c.ctxFlex,
      { ...ENTRADA_BASE, fatura: 'inv_alvo', valorCentavos: 100_001 },
      ESCRITA,
    );
    assert.equal(r.ok, false);
    if (r.ok) return;
    assert.equal(r.motivo, 'acima_do_saldo');
    assert.equal(r.saldoCentavos, 100_000);
    assert.equal(c.db.one<{ n: number }>('SELECT COUNT(*) AS n FROM payments')?.n, 0);
  });

  it('o saldo é o que falta, não o total: o segundo lançamento respeita o primeiro', () => {
    lancarPagamentoManual(
      c.db,
      c.ctxFlex,
      { ...ENTRADA_BASE, fatura: 'inv_alvo', valorCentavos: 90_000 },
      ESCRITA,
    );
    const r = lancarPagamentoManual(
      c.db,
      c.ctxFlex,
      { ...ENTRADA_BASE, fatura: 'inv_alvo', valorCentavos: 20_000 },
      { ...ESCRITA, agora: new Date(DEPOIS.getTime() + 5000) },
    );
    assert.equal(r.ok, false);
    if (r.ok) return;
    assert.equal(r.saldoCentavos, 10_000);
  });

  it('fatura já quitada não recebe mais nada', () => {
    semearFatura(c.db, {
      id: 'inv_quit',
      org: 'org_a',
      numero: 'AV-2026-0003',
      competencia: '2026-10',
      vencimento: '2026-10-05',
      total: 50_000,
      status: 'PAGA',
      pagamentos: [{ valor: 50_000, status: 'RECEBIDO' }],
    });
    const r = lancarPagamentoManual(
      c.db,
      c.ctxFlex,
      { ...ENTRADA_BASE, fatura: 'inv_quit', valorCentavos: 1_000 },
      ESCRITA,
    );
    assert.equal(r.ok, false);
    if (r.ok) return;
    assert.equal(r.motivo, 'fatura_quitada');
  });

  it('valor, meio e data inválidos são recusados campo a campo', () => {
    const r = lancarPagamentoManual(
      c.db,
      c.ctxFlex,
      {
        fatura: 'inv_alvo',
        valorCentavos: 'invalido',
        meio: 'BITCOIN',
        recebidoEm: '2027-01-01',
        justificativa: 'Entrou por meio que não existe no sistema.',
      },
      ESCRITA,
    );
    assert.equal(r.ok, false);
    if (r.ok) return;
    assert.ok(r.campos?.valor);
    assert.ok(r.campos?.meio);
    assert.match(r.campos?.recebido_em ?? '', /futuro/);
  });

  it('fatura cancelada, estornada ou em rascunho não aceita lançamento', () => {
    for (const [id, status] of [
      ['inv_canc', 'CANCELADA'],
      ['inv_est', 'ESTORNADA'],
      ['inv_rasc', 'RASCUNHO'],
    ] as const) {
      semearFatura(c.db, {
        id,
        org: 'org_a',
        numero: `AV-2026-1${id.length}${status.length}`,
        competencia: '2026-08',
        vencimento: '2026-08-05',
        total: 50_000,
        status,
        pagamentos: status === 'ESTORNADA' ? [{ valor: 50_000, status: 'RECEBIDO' }] : [],
      });
      const r = lancarPagamentoManual(
        c.db,
        c.ctxFlex,
        { ...ENTRADA_BASE, fatura: id, valorCentavos: 1_000 },
        ESCRITA,
      );
      assert.equal(r.ok, false, `${status} não aceita lançamento`);
      if (!r.ok) assert.equal(r.motivo, 'fatura_inexistente');
    }
  });

  it('fatura inexistente é recusada sem expor nada', () => {
    const r = lancarPagamentoManual(
      c.db,
      c.ctxFlex,
      { ...ENTRADA_BASE, fatura: 'inv_naoexiste' },
      ESCRITA,
    );
    assert.equal(r.ok, false);
    if (r.ok) return;
    assert.equal(r.motivo, 'fatura_inexistente');
  });

  // -------------------------------------------------------------------------
  // Trilha
  // -------------------------------------------------------------------------

  it('a trilha registra o pagamento e a mudança da fatura, com os dois valores', () => {
    const r = lancarPagamentoManual(
      c.db,
      c.ctxFlex,
      { ...ENTRADA_BASE, fatura: 'inv_alvo', valorCentavos: 100_000 },
      ESCRITA,
    );
    assert.equal(r.ok, true);
    if (!r.ok) return;

    const eventos = c.db.query<{
      entidade: string;
      entidade_id: string;
      campo: string | null;
      valor_anterior: string | null;
      valor_novo: string | null;
      ator_user_id: string | null;
      organization_id: string | null;
      origem_area: string;
      ocorrido_em: string;
    }>('SELECT * FROM audit_log WHERE acao = ? ORDER BY entidade, campo', [
      ACAO_CONCILIACAO.lancamentoManual,
    ]);

    assert.equal(eventos.length, 3, 'pagamento, soma da fatura e status da fatura');
    for (const e of eventos) {
      assert.equal(e.ator_user_id, 'usr_f');
      assert.equal(e.organization_id, 'org_a');
      assert.equal(e.origem_area, 'PAINEL');
      assert.equal(e.ocorrido_em, DEPOIS.toISOString());
    }

    const pagamento = eventos.find((e) => e.entidade === 'payment');
    assert.equal(pagamento?.entidade_id, r.pagamentoId);
    assert.equal(pagamento?.valor_anterior, '0');
    assert.equal(pagamento?.valor_novo, '100000');

    const soma = eventos.find((e) => e.campo === 'valor_pago_centavos');
    assert.equal(soma?.valor_anterior, '0');
    assert.equal(soma?.valor_novo, '100000');

    const status = eventos.find((e) => e.campo === 'status');
    assert.equal(status?.valor_anterior, 'ABERTA');
    assert.equal(status?.valor_novo, 'PAGA');
  });

  it('a justificativa e o meio ficam no detalhe da trilha', () => {
    lancarPagamentoManual(
      c.db,
      c.ctxFlex,
      { ...ENTRADA_BASE, fatura: 'inv_alvo', valorCentavos: 10_000 },
      ESCRITA,
    );
    const detalhe = c.db.one<{ d: string | null }>(
      "SELECT detalhe AS d FROM audit_log WHERE entidade = 'payment' AND acao = ?",
      [ACAO_CONCILIACAO.lancamentoManual],
    )?.d;
    assert.ok(detalhe);
    const lido = JSON.parse(detalhe) as Record<string, unknown>;
    assert.equal(lido.meio, 'PIX');
    assert.equal(lido.origem, 'MANUAL');
    assert.equal(lido.recebidoEm, HOJE_LANCAMENTO);
    assert.equal(lido.justificativa, ENTRADA_BASE.justificativa);
  });

  it('a trilha registra o valor da coluna da fatura, não a soma dos pagamentos', () => {
    // Fatura marcada como paga cuja coluna ficou com o valor antigo depois do
    // estorno do pagamento: é o achado `PAGO_SEM_PAGAMENTO`, e é o reparo que
    // a própria tela recomenda. A trilha tem de dizer que a coluna **não**
    // mudou, em vez de inventar um salto de 0 para o total.
    const id = semearFatura(c.db, {
      id: 'inv_divergente',
      org: 'org_a',
      numero: 'AV-2026-0777',
      competencia: '2026-10',
      vencimento: '2026-10-05',
      total: 100_000,
      status: 'PAGA',
      pagamentos: [{ valor: 100_000, status: 'RECEBIDO' }],
    });
    c.db.run(
      `UPDATE payments SET status = 'ESTORNADO', estornado_em = ?, estorno_motivo = ?
        WHERE invoice_id = ?`,
      [T0.toISOString(), 'devolvido pelo banco pagador', id],
    );
    assert.equal(somaPaga(c.db, id), 100_000, 'a coluna continua dizendo que recebeu');

    const r = lancarPagamentoManual(
      c.db,
      c.ctxFlex,
      { ...ENTRADA_BASE, fatura: id, valorCentavos: 100_000 },
      ESCRITA,
    );
    assert.equal(r.ok, true);

    const soma = c.db.one<{ anterior: string | null; novo: string | null }>(
      `SELECT valor_anterior AS anterior, valor_novo AS novo FROM audit_log
        WHERE acao = ? AND entidade = 'invoice' AND campo = 'valor_pago_centavos'
          AND entidade_id = ?`,
      [ACAO_CONCILIACAO.lancamentoManual, id],
    );
    // A coluna valia 100000 antes e vale 100000 depois: não houve alteração
    // dela, e `registrarAlteracao` não inventa evento para campo que não mudou.
    assert.ok(!soma, 'nenhum evento de alteração para coluna que não mudou');
    // O pagamento, esse sim, entrou e está na trilha.
    assert.equal(
      c.db.one<{ n: number }>(
        "SELECT COUNT(*) AS n FROM audit_log WHERE acao = ? AND entidade = 'payment'",
        [ACAO_CONCILIACAO.lancamentoManual],
      )?.n,
      1,
    );
    assert.equal(somaPaga(c.db, id), 100_000);
  });

  it('trilha e escrita são atômicas: trilha quebrada não deixa pagamento', () => {
    const quebrado = bancoComTrilhaQuebrada(c.db);
    assert.throws(
      () =>
        lancarPagamentoManual(
          quebrado,
          c.ctxFlex,
          { ...ENTRADA_BASE, fatura: 'inv_alvo', valorCentavos: 100_000 },
          ESCRITA,
        ),
      TrilhaQuebradaError,
    );

    assert.equal(c.db.one<{ n: number }>('SELECT COUNT(*) AS n FROM payments')?.n, 0);
    assert.equal(somaPaga(c.db, 'inv_alvo'), 0);
    assert.equal(statusFatura(c.db, 'inv_alvo'), 'ABERTA');
    assert.equal(
      c.db.one<{ n: number }>('SELECT COUNT(*) AS n FROM audit_log WHERE acao = ?', [
        ACAO_CONCILIACAO.lancamentoManual,
      ])?.n,
      0,
      'nem trilha órfã, nem pagamento sem trilha',
    );
  });

  // -------------------------------------------------------------------------
  // Isolamento e permissão
  // -------------------------------------------------------------------------

  it('sessão de cliente não lê a conciliação, nem da própria empresa', async () => {
    const clienteFinanceiro = ctxComPapel(c.db, 'CLIENTE_FINANCEIRO', 'org_a');
    assert.equal(clienteFinanceiro.permissoes.has('financeiro.ler'), true);

    assert.throws(
      () => filaDeConciliacao(c.db, clienteFinanceiro, SEM_RECORTE, HOJE_LANCAMENTO),
      EscopoIncorretoError,
    );
    assert.throws(
      () =>
        filaDeConciliacao(
          c.db,
          clienteFinanceiro,
          filtroDeConciliacao({ cliente: 'org_a' }),
          HOJE_LANCAMENTO,
        ),
      EscopoIncorretoError,
    );
    assert.throws(
      () => divergenciasInternas(c.db, clienteFinanceiro, SEM_RECORTE),
      EscopoIncorretoError,
    );
    assert.throws(
      () => faturaParaLancamento(c.db, clienteFinanceiro, 'inv_alvo'),
      EscopoIncorretoError,
    );
    await assert.rejects(
      () => confrontarComGateway(c.db, clienteFinanceiro, SEM_RECORTE, portaDeTeste({})),
      EscopoIncorretoError,
    );
    assert.throws(
      () => filaDeConciliacao(c.db, c.ctxClienteA, SEM_RECORTE, HOJE_LANCAMENTO),
      EscopoIncorretoError,
    );
  });

  it('sessão de cliente não lança pagamento, nem na fatura da própria empresa', () => {
    const clienteFinanceiro = ctxComPapel(c.db, 'CLIENTE_FINANCEIRO', 'org_a');
    assert.throws(
      () =>
        lancarPagamentoManual(
          c.db,
          clienteFinanceiro,
          { ...ENTRADA_BASE, fatura: 'inv_alvo' },
          ESCRITA,
        ),
      EscopoIncorretoError,
    );
    // E nem na de outra empresa.
    assert.throws(
      () =>
        lancarPagamentoManual(
          c.db,
          clienteFinanceiro,
          { ...ENTRADA_BASE, fatura: 'inv_beta' },
          ESCRITA,
        ),
      EscopoIncorretoError,
    );
    assert.equal(c.db.one<{ n: number }>('SELECT COUNT(*) AS n FROM payments')?.n, 0);
  });

  it('o pagamento fica na empresa da fatura, nunca em outra', () => {
    const r = lancarPagamentoManual(
      c.db,
      c.ctxFlex,
      { ...ENTRADA_BASE, fatura: 'inv_beta', valorCentavos: 10_000 },
      ESCRITA,
    );
    assert.equal(r.ok, true);
    if (!r.ok) return;
    const linha = c.db.one<{ org: string }>(
      'SELECT organization_id AS org FROM payments WHERE id = ?',
      [r.pagamentoId],
    );
    assert.equal(linha?.org, 'org_b');
    // E a fatura da outra empresa não foi tocada.
    assert.equal(somaPaga(c.db, 'inv_alvo'), 0);
  });

  it('papel da Flex sem financeiro.editar não lança', () => {
    const suporte = ctxComPapel(c.db, 'SUPORTE');
    assert.equal(suporte.permissoes.has('financeiro.editar'), false);
    assert.throws(
      () =>
        lancarPagamentoManual(c.db, suporte, { ...ENTRADA_BASE, fatura: 'inv_alvo' }, ESCRITA),
      PermissaoNegadaError,
    );
    assert.equal(c.db.one<{ n: number }>('SELECT COUNT(*) AS n FROM payments')?.n, 0);
  });

  it('papel da Flex sem financeiro.ler não lê a conciliação', async () => {
    const papel = c.db.one<{ id: string }>('SELECT id FROM roles WHERE chave = ?', ['SUPORTE']);
    const permissao = c.db.one<{ id: string }>('SELECT id FROM permissions WHERE chave = ?', [
      'financeiro.ler',
    ]);
    c.db.run('DELETE FROM role_permissions WHERE role_id = ? AND permission_id = ?', [
      papel?.id ?? '',
      permissao?.id ?? '',
    ]);
    const suporte = ctxComPapel(c.db, 'SUPORTE');
    assert.equal(suporte.permissoes.has('financeiro.ler'), false);
    assert.throws(
      () => filaDeConciliacao(c.db, suporte, SEM_RECORTE, HOJE_LANCAMENTO),
      PermissaoNegadaError,
    );
    await assert.rejects(
      () => confrontarComGateway(c.db, suporte, SEM_RECORTE, portaDeTeste({})),
      PermissaoNegadaError,
    );
  });

  // -------------------------------------------------------------------------
  // Fatura escolhida
  // -------------------------------------------------------------------------

  it('a fatura escolhida traz saldo e histórico', () => {
    lancarPagamentoManual(
      c.db,
      c.ctxFlex,
      { ...ENTRADA_BASE, fatura: 'inv_alvo', valorCentavos: 25_000 },
      ESCRITA,
    );
    const fatura = faturaParaLancamento(c.db, c.ctxFlex, 'inv_alvo');
    assert.equal(fatura?.numero, 'AV-2026-0001');
    assert.equal(fatura?.totalCentavos, 100_000);
    assert.equal(fatura?.recebidoCentavos, 25_000);
    assert.equal(fatura?.saldoCentavos, 75_000);
    assert.equal(fatura?.historico.length, 1);
    assert.equal(fatura?.historico[0]?.origem, 'MANUAL');
    assert.equal(fatura?.historico[0]?.autor, 'Caio (Flex)');
    assert.equal(fatura?.historico[0]?.justificativa, ENTRADA_BASE.justificativa);
  });

  it('identificador implausível não chega ao banco', () => {
    assert.equal(faturaParaLancamento(c.db, c.ctxFlex, "x' OR 1=1 --"), null);
  });
});
