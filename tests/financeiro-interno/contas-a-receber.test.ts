/**
 * Contas a receber no Painel (seção 6.5; tarefa 5.10).
 *
 * A massa é montada **direto nas tabelas de `021_financeiro.sql`**, como a
 * divisão da frente B manda: a geração de fatura recorrente é da frente A e
 * ainda não existe, e esperar por ela deixaria esta tarefa sem teste. O que
 * não é fabricado à mão é a regra: a fatura nasce `RASCUNHO` e é aberta por
 * `UPDATE`, porque é isso que os gatilhos do esquema exigem — fabricar
 * `ABERTA` direto passaria pelo motivo errado.
 */
import assert from 'node:assert/strict';
import { afterEach, beforeEach, describe, it } from 'node:test';
import { cenarioDuasEmpresas, ctxComPapel, T0, type Cenario } from '../ajuda/cenario.ts';
import { bancoComTrilhaQuebrada } from '../ajuda/trilha.ts';
import { comContratoVigente } from '../ajuda/contrato-ativo.ts';
import { criarArmazenamentoLocal } from '../../lib/integracoes/armazenamento/index.ts';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { Banco } from '../../lib/db/driver.ts';
import { EscopoIncorretoError, PermissaoNegadaError } from '../../lib/auth/rbac.ts';
import type { Contexto } from '../../lib/tenant/contexto.ts';
import {
  ACAO_CONTAS,
  clientesFaturaveis,
  contasAReceber,
  criarCobrancaAvulsa,
  filtroDeContas,
  opcoesDosFiltros,
  situacaoDaFatura,
  urlDeContas,
  type EntradaAvulsa,
} from '../../lib/financeiro/interno/contas-a-receber.ts';

const ATOR = {
  tipo: 'USUARIO' as const,
  userId: 'usr_f',
  nome: 'Caio (Flex)',
  email: 'caio@flex.test',
};
const ORIGEM = { area: 'PAINEL' as const, ip: '203.0.113.7', userAgent: 'teste' };
const ESCRITA = { ator: ATOR, origem: ORIGEM, agora: T0 };

/** 25/11/2026 é o `T0` do cenário comum. */
const HOJE = '2026-11-25';

type Fatura = {
  id: string;
  org: string;
  numero: string;
  competencia: string;
  vencimento: string;
  /** Com assinatura = recorrente. */
  assinatura?: string | null;
  itens: Array<{ descricao: string; tipo: string; quantidade: number; unitario: number }>;
  /** Para onde a fatura vai depois de aberta. */
  status?: 'ABERTA' | 'PAGA' | 'VENCIDA' | 'ESTORNADA' | 'CANCELADA' | 'RASCUNHO';
  /** Pagamentos manuais que abatem. */
  pagamentos?: Array<{ valor: number; status: 'PENDENTE' | 'PARCIAL' | 'RECEBIDO' }>;
};

/**
 * Marca a empresa como cliente.
 *
 * Só `cliente_desde`, e **não** `status`: mudar o estado por SQL direto esbarra
 * no gatilho que cobra a linha de `organization_status_transicoes` — e inventar
 * esse histórico à mão seria inventar a prova. O que estas contas a receber
 * exigem é exatamente `cliente_desde`, que é o que distingue cliente de
 * interessado (ver `clientesFaturaveis`).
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
    db.run(
      `INSERT INTO payments (id, organization_id, invoice_id, status, valor_centavos, meio,
                             origem, justificativa, registrado_por_user_id, recebido_em,
                             criado_em, atualizado_em)
       VALUES (?, ?, ?, ?, ?, 'TRANSFERENCIA', 'MANUAL',
               'Semeadura de teste da tarefa 5.10', 'usr_f', ?, ?, ?)`,
      [
        `${f.id}_p${indice}`,
        f.org,
        f.id,
        p.status,
        p.valor,
        abate ? iso : null,
        iso,
        iso,
      ],
    );
    if (abate) {
      pago += p.valor;
      db.run(
        'UPDATE invoices SET valor_pago_centavos = ?, atualizado_em = ? WHERE id = ?',
        [pago, iso, f.id],
      );
    }
  });

  if (destino === 'ABERTA') return;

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

  db.run(
    `UPDATE invoices SET status = 'VENCIDA', status_em = ?, atualizado_em = ? WHERE id = ?`,
    [proximo(), iso, f.id],
  );
}

function filtro(params: Record<string, string> = {}) {
  return filtroDeContas(params);
}

const ENTRADA_BASE: EntradaAvulsa = {
  organizacao: 'org_a',
  competencia: '2026-12',
  vencimento: '2026-12-10',
  itens: [
    {
      descricao: 'Treinamento extra da equipe de pregão',
      tipoReceita: 'SERVICO_ADICIONAL',
      quantidade: '2',
      valorCentavos: 150_000,
    },
  ],
};

/**
 * Pasta temporária do PDF que a formalização do contrato gera.
 *
 * A assinatura só nasce de contrato `ATIVO`
 * (`trg_subscriptions_contrato_ativo_insert`), e o contrato só fica `ATIVO`
 * pelo ciclo real da fase 3 — por isso o armazenamento, e não um `INSERT`
 * direto em `contratos`.
 */
const armazenamento = criarArmazenamentoLocal({
  raiz: mkdtempSync(join(tmpdir(), 'flex-contas-')),
});

/**
 * Uma assinatura `ATIVA` de verdade para `org_a`; devolve o id.
 *
 * Sem ela não existe fatura recorrente para testar: `subscription_id` tem
 * chave estrangeira e gatilho de existência na mesma empresa, e a distinção
 * recorrente/avulsa que a seção 6.5 pede ficaria só com o lado avulso.
 */
async function comAssinaturaAtiva(c: Cenario): Promise<string> {
  const { contratoId, versaoId } = await comContratoVigente(c, armazenamento, {
    organizacao: 'org_a',
  });
  const iso = T0.toISOString();
  const id = 'sub_a1';
  // Nasce PENDENTE porque `trg_subscriptions_nasce_pendente` exige, e só então
  // vira ATIVA, com `status_em` posterior — a mesma regra das faturas.
  c.db.run(
    `INSERT INTO subscriptions (id, organization_id, contrato_id, contrato_versao_id, codigo,
                                status, status_em, periodicidade, dia_vencimento,
                                valor_mensal_centavos, inicio_em, proxima_competencia,
                                criado_em, atualizado_em)
     VALUES (?, 'org_a', ?, ?, 'ASS-2026-0001', 'PENDENTE', ?, 'MENSAL', 10, 250000,
             '2026-11-01', NULL, ?, ?)`,
    [id, contratoId, versaoId, iso, iso, iso],
  );
  c.db.run(
    `UPDATE subscriptions SET status = 'ATIVA', status_em = ?, proxima_competencia = '2026-12',
            atualizado_em = ? WHERE id = ?`,
    [new Date(T0.getTime() + 1000).toISOString(), iso, id],
  );
  return id;
}

describe('contas a receber: situação derivada', () => {
  const base = { status: 'ABERTA' as const, totalCentavos: 100_000, vencimentoEm: '2026-12-10' };

  it('estornada é ESTORNADO, mesmo com o total pago', () => {
    assert.equal(
      situacaoDaFatura(
        { ...base, status: 'ESTORNADA', recebidoCentavos: 100_000 },
        HOJE,
      ),
      'ESTORNADO',
    );
  });

  it('paga é RECEBIDO', () => {
    assert.equal(
      situacaoDaFatura({ ...base, status: 'PAGA', recebidoCentavos: 100_000 }, HOJE),
      'RECEBIDO',
    );
  });

  it('aberta com o total somado pelos pagamentos é RECEBIDO', () => {
    assert.equal(situacaoDaFatura({ ...base, recebidoCentavos: 100_000 }, HOJE), 'RECEBIDO');
  });

  it('parte paga é PARCIAL, e vence a vencido', () => {
    assert.equal(situacaoDaFatura({ ...base, recebidoCentavos: 40_000 }, HOJE), 'PARCIAL');
    assert.equal(
      situacaoDaFatura(
        { ...base, recebidoCentavos: 40_000, vencimentoEm: '2026-10-01' },
        HOJE,
      ),
      'PARCIAL',
    );
  });

  it('sem pagamento e passado do vencimento é VENCIDO', () => {
    assert.equal(
      situacaoDaFatura({ ...base, recebidoCentavos: 0, vencimentoEm: '2026-11-24' }, HOJE),
      'VENCIDO',
    );
  });

  it('vence hoje ainda é PENDENTE: o dia do vencimento é do cliente', () => {
    assert.equal(
      situacaoDaFatura({ ...base, recebidoCentavos: 0, vencimentoEm: HOJE }, HOJE),
      'PENDENTE',
    );
  });

  it('status VENCIDA no banco vence a data: a tela não contradiz o banco', () => {
    // Vencimento no futuro e a coluna já marcada: desvio de relógio ou de
    // fuso entre a rotina de vencimento e `dataDoDia`. A linha segue vencida.
    assert.equal(
      situacaoDaFatura(
        { ...base, status: 'VENCIDA', recebidoCentavos: 0, vencimentoEm: '2026-12-31' },
        HOJE,
      ),
      'VENCIDO',
    );
  });

  it('status VENCIDA no banco sem pagamento também é VENCIDO', () => {
    assert.equal(
      situacaoDaFatura(
        { ...base, status: 'VENCIDA', recebidoCentavos: 0, vencimentoEm: '2026-11-01' },
        HOJE,
      ),
      'VENCIDO',
    );
  });
});

describe('contas a receber: filtro vindo da URL', () => {
  it('ignora valor desconhecido em silêncio', () => {
    const f = filtro({
      situacao: 'INVENTADA',
      tipo: 'NAO_EXISTE',
      competencia: '2026-13',
      recorrencia: 'TALVEZ',
      cliente: 'org a; DROP TABLE invoices',
    });
    assert.equal(f.situacao, null);
    assert.equal(f.tipoReceita, null);
    assert.equal(f.competencia, null);
    assert.equal(f.recorrencia, null);
    assert.equal(f.cliente, null);
  });

  it('aceita o que conhece e volta para a URL sem o que é padrão', () => {
    const f = filtro({ situacao: 'VENCIDO', competencia: '2026-11', recorrencia: 'AVULSA' });
    assert.equal(f.situacao, 'VENCIDO');
    assert.equal(f.competencia, '2026-11');
    assert.equal(f.recorrencia, 'AVULSA');
    const url = urlDeContas(f);
    assert.match(url, /situacao=VENCIDO/);
    assert.match(url, /competencia=2026-11/);
    assert.doesNotMatch(url, /ordenar=/);
    assert.doesNotMatch(url, /pagina=/);
  });
});

describe('contas a receber: leitura', () => {
  let c: Cenario;

  beforeEach(async () => {
    c = cenarioDuasEmpresas();
    promover(c.db, 'org_a');
    promover(c.db, 'org_b');
    const assinatura = await comAssinaturaAtiva(c);

    // Alfa, competência 11/2026: a mensalidade recorrente paga, uma avulsa
    // parcial e uma avulsa vencida de 10/2026. Beta, mesma competência: uma
    // avulsa pendente. Uma recorrente só por competência, porque é o que o
    // esquema permite (`idx_invoices_assinatura_competencia`).
    c.db.run(
      `INSERT INTO organizations (id, razao_social, criado_em, atualizado_em)
       SELECT 'org_c', 'Gama Leilões Ltda', ?, ? WHERE NOT EXISTS
         (SELECT 1 FROM organizations WHERE id = 'org_c')`,
      [T0.toISOString(), T0.toISOString()],
    );

    semearFatura(c.db, {
      id: 'inv_a1',
      org: 'org_a',
      numero: 'FX-2026-000001',
      competencia: '2026-11',
      vencimento: '2026-11-10',
      assinatura,
      status: 'PAGA',
      itens: [{ descricao: 'Mensalidade', tipo: 'MENSALIDADE', quantidade: 1, unitario: 250_000 }],
      pagamentos: [{ valor: 250_000, status: 'RECEBIDO' }],
    });
    semearFatura(c.db, {
      id: 'inv_a2',
      org: 'org_a',
      numero: 'FX-2026-000002',
      competencia: '2026-11',
      vencimento: '2026-11-20',
      itens: [
        { descricao: 'Implantação', tipo: 'IMPLANTACAO', quantidade: 1, unitario: 500_000 },
        { descricao: 'Integração', tipo: 'INTEGRACAO', quantidade: 2, unitario: 100_000 },
      ],
      pagamentos: [{ valor: 300_000, status: 'PARCIAL' }],
    });
    semearFatura(c.db, {
      id: 'inv_a3',
      org: 'org_a',
      numero: 'AV-2026-000001',
      competencia: '2026-10',
      vencimento: '2026-10-15',
      itens: [
        { descricao: 'Serviço extra', tipo: 'SERVICO_ADICIONAL', quantidade: 1, unitario: 90_000 },
      ],
    });
    semearFatura(c.db, {
      id: 'inv_b1',
      org: 'org_b',
      numero: 'AV-2026-000002',
      competencia: '2026-11',
      vencimento: '2026-12-05',
      itens: [
        { descricao: 'Serviço extra', tipo: 'SERVICO_ADICIONAL', quantidade: 1, unitario: 70_000 },
      ],
    });
    // As duas que não são conta a receber.
    semearFatura(c.db, {
      id: 'inv_a4',
      org: 'org_a',
      numero: 'AV-2026-000003',
      competencia: '2026-11',
      vencimento: '2026-11-28',
      status: 'RASCUNHO',
      itens: [{ descricao: 'Rascunho', tipo: 'OUTRO', quantidade: 1, unitario: 10_000 }],
    });
    semearFatura(c.db, {
      id: 'inv_a5',
      org: 'org_a',
      numero: 'AV-2026-000004',
      competencia: '2026-11',
      vencimento: '2026-11-29',
      status: 'CANCELADA',
      itens: [{ descricao: 'Cancelada', tipo: 'OUTRO', quantidade: 1, unitario: 20_000 }],
    });
  });

  afterEach(() => c.db.close());

  it('traz só fatura apresentada e não cancelada', () => {
    const p = contasAReceber(c.db, c.ctxFlex, filtro(), T0);
    assert.deepEqual(
      p.linhas.map((l) => l.numero).sort(),
      ['AV-2026-000001', 'AV-2026-000002', 'FX-2026-000001', 'FX-2026-000002'],
    );
    assert.equal(p.total, 4);
  });

  it('os totais fecham com a soma das linhas exibidas', () => {
    const p = contasAReceber(c.db, c.ctxFlex, filtro(), T0);
    const somaCobrado = p.linhas.reduce((s, l) => s + l.totalCentavos, 0);
    const somaRecebido = p.linhas.reduce((s, l) => s + l.recebidoCentavos, 0);
    assert.equal(p.totais.cobradoCentavos, somaCobrado);
    assert.equal(p.totais.recebidoCentavos, somaRecebido);
    assert.deepEqual(p.totaisDaPagina, p.totais);
    // 250.000 + 700.000 + 90.000 + 70.000
    assert.equal(p.totais.cobradoCentavos, 1_110_000);
    // 250.000 + 300.000
    assert.equal(p.totais.recebidoCentavos, 550_000);
    // Em aberto: 400.000 (saldo da parcial) + 90.000 + 70.000
    assert.equal(p.totais.emAbertoCentavos, 560_000);
    // Vencido: só o saldo das que passaram do vencimento (a parcial e a de out)
    assert.equal(p.totais.vencidoCentavos, 490_000);
  });

  it('agrupa por competência e por cliente, e cada grupo fecha', () => {
    const p = contasAReceber(c.db, c.ctxFlex, filtro(), T0);

    const nov = p.porCompetencia.find((g) => g.chave === '2026-11');
    const out = p.porCompetencia.find((g) => g.chave === '2026-10');
    assert.equal(nov?.cobradoCentavos, 250_000 + 700_000 + 70_000);
    assert.equal(out?.cobradoCentavos, 90_000);
    assert.equal(
      p.porCompetencia.reduce((s, g) => s + g.cobradoCentavos, 0),
      p.totais.cobradoCentavos,
    );

    const alfa = p.porCliente.find((g) => g.chave === 'org_a');
    const beta = p.porCliente.find((g) => g.chave === 'org_b');
    assert.equal(alfa?.cobradoCentavos, 1_040_000);
    assert.equal(alfa?.faturas, 3);
    assert.equal(beta?.cobradoCentavos, 70_000);
    assert.equal(
      p.porCliente.reduce((s, g) => s + g.cobradoCentavos, 0),
      p.totais.cobradoCentavos,
    );
  });

  it('separa a receita por tipo e a soma fecha com o cobrado', () => {
    const p = contasAReceber(c.db, c.ctxFlex, filtro(), T0);
    const porTipo = new Map(p.porTipoReceita.map((r) => [r.tipo, r.totalCentavos]));
    assert.equal(porTipo.get('MENSALIDADE'), 250_000);
    assert.equal(porTipo.get('IMPLANTACAO'), 500_000);
    assert.equal(porTipo.get('INTEGRACAO'), 200_000);
    assert.equal(porTipo.get('SERVICO_ADICIONAL'), 160_000);
    assert.equal(
      p.porTipoReceita.reduce((s, r) => s + r.totalCentavos, 0),
      p.totais.cobradoCentavos,
    );
    // Tipo sem receita no recorte não aparece.
    assert.equal(porTipo.has('MULTA_OU_JUROS'), false);
  });

  it('distingue recorrente de avulsa', () => {
    // `inv_a1` é a mensalidade da assinatura `sub_a1`; as outras três não têm
    // assinatura nenhuma.
    const tudo = contasAReceber(c.db, c.ctxFlex, filtro(), T0);
    const porRecorrencia = new Map(tudo.porRecorrencia.map((r) => [r.recorrencia, r]));
    assert.equal(porRecorrencia.get('RECORRENTE')?.faturas, 1);
    assert.equal(porRecorrencia.get('RECORRENTE')?.cobradoCentavos, 250_000);
    assert.equal(porRecorrencia.get('AVULSA')?.faturas, 3);
    assert.equal(porRecorrencia.get('AVULSA')?.cobradoCentavos, 860_000);
    // As duas metades somam o recorte inteiro: nenhuma fatura fica fora nem
    // é contada duas vezes.
    assert.equal(
      (porRecorrencia.get('RECORRENTE')?.cobradoCentavos ?? 0) +
        (porRecorrencia.get('AVULSA')?.cobradoCentavos ?? 0),
      tudo.totais.cobradoCentavos,
    );
    assert.equal(
      tudo.linhas.find((l) => l.numero === 'FX-2026-000001')?.recorrencia,
      'RECORRENTE',
    );
    assert.equal(
      tudo.linhas.find((l) => l.numero === 'FX-2026-000002')?.recorrencia,
      'AVULSA',
    );

    const soRecorrente = contasAReceber(
      c.db,
      c.ctxFlex,
      filtro({ recorrencia: 'RECORRENTE' }),
      T0,
    );
    assert.deepEqual(
      soRecorrente.linhas.map((l) => l.numero),
      ['FX-2026-000001'],
    );
    assert.equal(soRecorrente.totais.cobradoCentavos, 250_000);

    const soAvulsa = contasAReceber(c.db, c.ctxFlex, filtro({ recorrencia: 'AVULSA' }), T0);
    assert.equal(soAvulsa.total, 3);
    assert.equal(
      soAvulsa.linhas.some((l) => l.numero === 'FX-2026-000001'),
      false,
      'a recorrente não entra no recorte das avulsas',
    );
    assert.equal(soAvulsa.totais.cobradoCentavos, 860_000);
  });

  it('cada estado de pagamento aparece, e o filtro por situação recorta', () => {
    const p = contasAReceber(c.db, c.ctxFlex, filtro(), T0);
    const porNumero = new Map(p.linhas.map((l) => [l.numero, l]));
    assert.equal(porNumero.get('FX-2026-000001')?.situacao, 'RECEBIDO');
    assert.equal(porNumero.get('FX-2026-000002')?.situacao, 'PARCIAL');
    assert.equal(porNumero.get('AV-2026-000001')?.situacao, 'VENCIDO');
    assert.equal(porNumero.get('AV-2026-000002')?.situacao, 'PENDENTE');

    for (const situacao of ['RECEBIDO', 'PARCIAL', 'VENCIDO', 'PENDENTE'] as const) {
      const recorte = contasAReceber(c.db, c.ctxFlex, filtro({ situacao }), T0);
      assert.equal(recorte.total, 1, situacao);
      assert.equal(recorte.linhas[0]?.situacao, situacao);
    }
  });

  it('a fatura estornada aparece como ESTORNADO e não soma no em aberto', () => {
    semearFatura(c.db, {
      id: 'inv_a6',
      org: 'org_a',
      numero: 'AV-2026-000005',
      competencia: '2026-09',
      vencimento: '2026-09-10',
      status: 'ESTORNADA',
      itens: [{ descricao: 'Devolvido', tipo: 'OUTRO', quantidade: 1, unitario: 40_000 }],
      pagamentos: [{ valor: 40_000, status: 'RECEBIDO' }],
    });
    const p = contasAReceber(c.db, c.ctxFlex, filtro({ situacao: 'ESTORNADO' }), T0);
    assert.equal(p.total, 1);
    assert.equal(p.linhas[0]?.situacao, 'ESTORNADO');
    assert.equal(p.totais.emAbertoCentavos, 0);
    assert.equal(p.totais.recebidoCentavos, 40_000);
  });

  it('a contagem por situação ignora o filtro de situação', () => {
    const p = contasAReceber(c.db, c.ctxFlex, filtro({ situacao: 'VENCIDO' }), T0);
    const mapa = new Map(p.porSituacao.map((s) => [s.situacao, s.faturas]));
    assert.equal(mapa.get('RECEBIDO'), 1);
    assert.equal(mapa.get('PARCIAL'), 1);
    assert.equal(mapa.get('VENCIDO'), 1);
    assert.equal(mapa.get('PENDENTE'), 1);
  });

  it('marca o atraso com os dias, sem perder a situação parcial', () => {
    const p = contasAReceber(c.db, c.ctxFlex, filtro(), T0);
    const parcial = p.linhas.find((l) => l.numero === 'FX-2026-000002');
    assert.equal(parcial?.situacao, 'PARCIAL');
    assert.equal(parcial?.atrasada, true);
    assert.equal(parcial?.diasDeAtraso, 5);
    const pendente = p.linhas.find((l) => l.numero === 'AV-2026-000002');
    assert.equal(pendente?.atrasada, false);
    assert.equal(pendente?.diasDeAtraso, 0);
  });

  it('filtra por competência e por tipo de receita sem multiplicar a linha', () => {
    const porCompetencia = contasAReceber(
      c.db,
      c.ctxFlex,
      filtro({ competencia: '2026-10' }),
      T0,
    );
    assert.equal(porCompetencia.total, 1);
    assert.equal(porCompetencia.totais.cobradoCentavos, 90_000);

    // `inv_a2` tem dois itens; o filtro por um deles não pode dobrar o total.
    const porTipo = contasAReceber(c.db, c.ctxFlex, filtro({ tipo: 'INTEGRACAO' }), T0);
    assert.equal(porTipo.total, 1);
    assert.equal(porTipo.linhas[0]?.numero, 'FX-2026-000002');
    assert.equal(porTipo.totais.cobradoCentavos, 700_000);
  });

  it('a busca acha por razão social, por número e por CNPJ digitado como der', () => {
    assert.equal(contasAReceber(c.db, c.ctxFlex, filtro({ busca: 'Beta' }), T0).total, 1);
    assert.equal(
      contasAReceber(c.db, c.ctxFlex, filtro({ busca: 'FX-2026-000002' }), T0).total,
      1,
    );
    assert.equal(
      contasAReceber(c.db, c.ctxFlex, filtro({ busca: '22.222.222/0001-92' }), T0).total,
      1,
    );
    // `%` digitado é texto, não padrão.
    assert.equal(contasAReceber(c.db, c.ctxFlex, filtro({ busca: '%' }), T0).total, 0);
  });

  it('pagina em memória e os totais continuam sendo do recorte inteiro', () => {
    const p = contasAReceber(c.db, c.ctxFlex, filtro({ porPagina: '10', pagina: '1' }), T0);
    assert.equal(p.porPagina, 10);
    assert.equal(p.paginas, 1);

    const porPagina2 = contasAReceber(
      c.db,
      c.ctxFlex,
      filtro({ porPagina: '10', pagina: '99' }),
      T0,
    );
    assert.equal(porPagina2.pagina, 1, 'página além do fim volta para a última');
  });

  it('o vazio sabe se a carteira inteira está vazia', () => {
    const comRecorte = contasAReceber(c.db, c.ctxFlex, filtro({ busca: 'zzz' }), T0);
    assert.equal(comRecorte.total, 0);
    assert.equal(comRecorte.carteiraInteiraVazia, false);

    const vazio = cenarioDuasEmpresas();
    const p = contasAReceber(vazio.db, vazio.ctxFlex, filtro(), T0);
    assert.equal(p.total, 0);
    assert.equal(p.carteiraInteiraVazia, true);
    assert.equal(p.totais.cobradoCentavos, 0);
    assert.deepEqual(p.porTipoReceita, []);
    vazio.db.close();
  });

  it('as opções dos filtros só oferecem cliente e competência com fatura', () => {
    const o = opcoesDosFiltros(c.db, c.ctxFlex);
    assert.deepEqual(
      o.clientes.map((x) => x.id).sort(),
      ['org_a', 'org_b'],
      'Gama não tem fatura e não entra',
    );
    assert.deepEqual(
      o.competencias.map((x) => x.valor),
      ['2026-11', '2026-10'],
    );
  });

  it('só cliente promovido é faturável', () => {
    const lista = clientesFaturaveis(c.db, c.ctxFlex);
    assert.deepEqual(lista.map((x) => x.id).sort(), ['org_a', 'org_b']);
  });
});

describe('contas a receber: permissão e isolamento entre empresas', () => {
  let c: Cenario;

  beforeEach(() => {
    c = cenarioDuasEmpresas();
    promover(c.db, 'org_a');
    promover(c.db, 'org_b');
    semearFatura(c.db, {
      id: 'inv_a1',
      org: 'org_a',
      numero: 'AV-2026-000001',
      competencia: '2026-11',
      vencimento: '2026-12-10',
      itens: [{ descricao: 'Alfa', tipo: 'MENSALIDADE', quantidade: 1, unitario: 100_000 }],
    });
    semearFatura(c.db, {
      id: 'inv_b1',
      org: 'org_b',
      numero: 'AV-2026-000002',
      competencia: '2026-11',
      vencimento: '2026-12-10',
      itens: [{ descricao: 'Beta', tipo: 'MENSALIDADE', quantidade: 1, unitario: 200_000 }],
    });
  });

  afterEach(() => c.db.close());

  it('o recorte por cliente devolve só as faturas daquela empresa', () => {
    const alfa = contasAReceber(c.db, c.ctxFlex, filtro({ cliente: 'org_a' }), T0);
    assert.deepEqual(alfa.linhas.map((l) => l.organizationId), ['org_a']);
    assert.equal(alfa.totais.cobradoCentavos, 100_000);

    const beta = contasAReceber(c.db, c.ctxFlex, filtro({ cliente: 'org_b' }), T0);
    assert.deepEqual(beta.linhas.map((l) => l.organizationId), ['org_b']);
    assert.equal(beta.totais.cobradoCentavos, 200_000);
  });

  it('sessão de cliente não lê as contas a receber do Painel, nem com a permissão', () => {
    const clienteFinanceiro = ctxComPapel(c.db, 'CLIENTE_FINANCEIRO', 'org_a');
    assert.equal(
      clienteFinanceiro.permissoes.has('financeiro.ler'),
      true,
      'o papel tem a permissão: o que barra é o escopo',
    );
    assert.throws(
      () => contasAReceber(c.db, clienteFinanceiro, filtro(), T0),
      EscopoIncorretoError,
    );
    assert.throws(
      () => contasAReceber(c.db, clienteFinanceiro, filtro({ cliente: 'org_b' }), T0),
      EscopoIncorretoError,
    );
    assert.throws(() => opcoesDosFiltros(c.db, clienteFinanceiro), EscopoIncorretoError);
    assert.throws(() => clientesFaturaveis(c.db, clienteFinanceiro), EscopoIncorretoError);
    assert.throws(() => contasAReceber(c.db, c.ctxClienteA, filtro(), T0), EscopoIncorretoError);
  });

  it('papel da Flex sem financeiro.ler não lê', () => {
    const papel = c.db.one<{ id: string }>('SELECT id FROM roles WHERE chave = ?', ['SUPORTE']);
    const permissao = c.db.one<{ id: string }>(
      'SELECT id FROM permissions WHERE chave = ?',
      ['financeiro.ler'],
    );
    c.db.run('DELETE FROM role_permissions WHERE role_id = ? AND permission_id = ?', [
      papel?.id ?? '',
      permissao?.id ?? '',
    ]);
    const suporte = ctxComPapel(c.db, 'SUPORTE');
    assert.equal(suporte.permissoes.has('financeiro.ler'), false);
    assert.throws(() => contasAReceber(c.db, suporte, filtro(), T0), PermissaoNegadaError);
  });

  it('sessão de cliente não cria cobrança avulsa, nem para a própria empresa', () => {
    const clienteFinanceiro = ctxComPapel(c.db, 'CLIENTE_FINANCEIRO', 'org_a');
    assert.throws(
      () =>
        criarCobrancaAvulsa(
          c.db,
          clienteFinanceiro,
          { ...ENTRADA_BASE, organizacao: 'org_a' },
          ESCRITA,
        ),
      EscopoIncorretoError,
    );
    // Nenhuma fatura entrou.
    assert.equal(
      c.db.one<{ n: number }>('SELECT COUNT(*) AS n FROM invoices')?.n,
      2,
    );
  });

  it('a criação não aceita empresa implícita', () => {
    // A Flex não tem empresa própria: sem o cliente no formulário não há o que
    // faturar, e a recusa nomeia o campo em vez de estourar uma exceção crua.
    const r = criarCobrancaAvulsa(
      c.db,
      c.ctxFlex,
      { ...ENTRADA_BASE, organizacao: '   ' },
      ESCRITA,
    );
    assert.equal(r.ok, false);
    assert.equal(!r.ok && r.campos?.organizacao !== undefined, true);
    assert.equal(c.db.one<{ n: number }>('SELECT COUNT(*) AS n FROM invoices')?.n, 2);
  });
});

describe('cobrança avulsa', () => {
  let c: Cenario;

  beforeEach(() => {
    c = cenarioDuasEmpresas();
    promover(c.db, 'org_a');
    ctxFinanceiro = null;
  });

  afterEach(() => c.db.close());

  /**
   * Um contexto por teste, memorizado: `ctxComPapel` insere o usuário sem
   * conferir se ele já existe, e a segunda chamada bate na chave única de
   * `users.email`.
   */
  let ctxFinanceiro: Contexto | null = null;
  function financeiro(): Contexto {
    ctxFinanceiro ??= ctxComPapel(c.db, 'FINANCEIRO');
    return ctxFinanceiro;
  }

  it('cria a fatura aberta, sem assinatura, com itens e total conferido', () => {
    const r = criarCobrancaAvulsa(c.db, financeiro(), ENTRADA_BASE, ESCRITA);
    assert.equal(r.ok, true, JSON.stringify(r));
    if (!r.ok) throw new Error('inalcançável');
    assert.equal(r.numero, 'AV-2026-000001');
    assert.equal(r.totalCentavos, 300_000);

    const fatura = c.db.one<{
      status: string;
      subscription_id: string | null;
      valor_total_centavos: number;
      competencia: string;
      vencimento_em: string;
      organization_id: string;
    }>('SELECT * FROM invoices WHERE id = ?', [r.faturaId]);
    assert.equal(fatura?.status, 'ABERTA');
    assert.equal(fatura?.subscription_id, null, 'avulsa é fatura sem assinatura');
    assert.equal(fatura?.valor_total_centavos, 300_000);
    assert.equal(fatura?.competencia, '2026-12');
    assert.equal(fatura?.vencimento_em, '2026-12-10');
    assert.equal(fatura?.organization_id, 'org_a');

    const itens = c.db.query<{ tipo_receita: string; quantidade: number; valor_unitario_centavos: number }>(
      'SELECT * FROM invoice_itens WHERE invoice_id = ? ORDER BY ordem',
      [r.faturaId],
    );
    assert.equal(itens.length, 1);
    assert.equal(itens[0]?.tipo_receita, 'SERVICO_ADICIONAL');
    assert.equal(itens[0]?.quantidade, 2);
    assert.equal(itens[0]?.valor_unitario_centavos, 150_000);
  });

  it('a numeração avança e não colide com a da frente A', () => {
    const a = criarCobrancaAvulsa(c.db, financeiro(), ENTRADA_BASE, ESCRITA);
    const b = criarCobrancaAvulsa(c.db, financeiro(), ENTRADA_BASE, ESCRITA);
    assert.equal(a.ok && a.numero, 'AV-2026-000001');
    assert.equal(b.ok && b.numero, 'AV-2026-000002');

    // Uma fatura recorrente com a numeração da frente A não desvia a sequência.
    semearFatura(c.db, {
      id: 'inv_fx',
      org: 'org_a',
      numero: 'FX-2026-009999',
      competencia: '2026-12',
      vencimento: '2026-12-20',
      itens: [{ descricao: 'Mensalidade', tipo: 'MENSALIDADE', quantidade: 1, unitario: 10_000 }],
    });
    const d = criarCobrancaAvulsa(c.db, financeiro(), ENTRADA_BASE, ESCRITA);
    assert.equal(d.ok && d.numero, 'AV-2026-000003');
  });

  it('grava a auditoria na mesma transação, com autor, origem e os dois valores', () => {
    const r = criarCobrancaAvulsa(c.db, financeiro(), ENTRADA_BASE, ESCRITA);
    assert.equal(r.ok, true);
    if (!r.ok) throw new Error('inalcançável');

    const trilha = c.db.one<{
      acao: string;
      entidade: string;
      entidade_id: string;
      organization_id: string;
      ator_user_id: string | null;
      ocorrido_em: string;
      origem_area: string;
      origem_ip: string | null;
      valor_anterior: string | null;
      valor_novo: string | null;
      detalhe: string | null;
    }>('SELECT * FROM audit_log WHERE acao = ? AND entidade_id = ?', [
      ACAO_CONTAS.avulsaCriada,
      r.faturaId,
    ]);
    assert.ok(trilha, 'a trilha da criação tem de existir');
    assert.equal(trilha?.entidade, 'invoice');
    assert.equal(trilha?.organization_id, 'org_a');
    assert.equal(trilha?.origem_area, 'PAINEL');
    assert.equal(trilha?.origem_ip, '203.0.113.7');
    assert.equal(trilha?.ator_user_id, 'usr_f');
    assert.equal(JSON.parse(trilha?.valor_anterior ?? 'null'), 0);
    assert.equal(JSON.parse(trilha?.valor_novo ?? 'null'), 300_000);
    const detalhe = JSON.parse(trilha?.detalhe ?? '{}');
    assert.equal(detalhe.numero, 'AV-2026-000001');
    assert.equal(detalhe.recorrencia, 'AVULSA');
    assert.equal(detalhe.itens.length, 1);
    // A trilha anda no relógio da escrita, e não no relógio real: a fatura e
    // o evento que a descreve têm de datar do mesmo instante.
    assert.equal(trilha?.ocorrido_em, ESCRITA.agora.toISOString());
    assert.equal(
      c.db.one<{ criado_em: string }>('SELECT criado_em FROM invoices WHERE id = ?', [
        r.faturaId,
      ])?.criado_em,
      trilha?.ocorrido_em,
    );
  });

  it('erro depois da escrita não deixa fatura sem trilha nem trilha órfã', () => {
    const quebrado = bancoComTrilhaQuebrada(c.db);
    assert.throws(() => criarCobrancaAvulsa(quebrado, financeiro(), ENTRADA_BASE, ESCRITA));
    assert.equal(c.db.one<{ n: number }>('SELECT COUNT(*) AS n FROM invoices')?.n, 0);
    assert.equal(c.db.one<{ n: number }>('SELECT COUNT(*) AS n FROM invoice_itens')?.n, 0);
    assert.equal(
      c.db.one<{ n: number }>('SELECT COUNT(*) AS n FROM audit_log WHERE acao = ?', [
        ACAO_CONTAS.avulsaCriada,
      ])?.n,
      0,
    );
  });

  it('quem não tem financeiro.editar não cria', () => {
    const suporte = ctxComPapel(c.db, 'SUPORTE');
    assert.equal(suporte.permissoes.has('financeiro.editar'), false);
    assert.throws(
      () => criarCobrancaAvulsa(c.db, suporte, ENTRADA_BASE, ESCRITA),
      PermissaoNegadaError,
    );
    assert.equal(c.db.one<{ n: number }>('SELECT COUNT(*) AS n FROM invoices')?.n, 0);
  });

  it('empresa que não é cliente não recebe cobrança', () => {
    const r = criarCobrancaAvulsa(
      c.db,
      financeiro(),
      { ...ENTRADA_BASE, organizacao: 'org_b' },
      ESCRITA,
    );
    assert.equal(r.ok, false);
    assert.equal(!r.ok && r.motivo, 'sem_empresa');
    assert.equal(c.db.one<{ n: number }>('SELECT COUNT(*) AS n FROM invoices')?.n, 0);
  });

  it('recusa competência, vencimento e item inválidos nomeando o campo', () => {
    const ctx = financeiro();

    const semCompetencia = criarCobrancaAvulsa(
      c.db,
      ctx,
      { ...ENTRADA_BASE, competencia: '2026-13' },
      ESCRITA,
    );
    assert.equal(!semCompetencia.ok && semCompetencia.campos?.competencia !== undefined, true);

    const vencimentoNoPassado = criarCobrancaAvulsa(
      c.db,
      ctx,
      { ...ENTRADA_BASE, vencimento: '2026-11-24' },
      ESCRITA,
    );
    assert.equal(
      !vencimentoNoPassado.ok && vencimentoNoPassado.campos?.vencimento !== undefined,
      true,
    );

    const dataImpossivel = criarCobrancaAvulsa(
      c.db,
      ctx,
      { ...ENTRADA_BASE, vencimento: '2027-02-30' },
      ESCRITA,
    );
    assert.equal(!dataImpossivel.ok && dataImpossivel.campos?.vencimento !== undefined, true);

    const semDescricao = criarCobrancaAvulsa(
      c.db,
      ctx,
      { ...ENTRADA_BASE, itens: [{ ...ENTRADA_BASE.itens[0]!, descricao: '   ' }] },
      ESCRITA,
    );
    assert.equal(
      !semDescricao.ok && semDescricao.campos?.item_descricao_0 !== undefined,
      true,
    );

    const tipoInventado = criarCobrancaAvulsa(
      c.db,
      ctx,
      { ...ENTRADA_BASE, itens: [{ ...ENTRADA_BASE.itens[0]!, tipoReceita: 'INVENTADO' }] },
      ESCRITA,
    );
    assert.equal(!tipoInventado.ok && tipoInventado.campos?.item_tipo_0 !== undefined, true);

    for (const valorCentavos of [null, 'invalido' as const, 0, -1000, 100_000_001]) {
      const r = criarCobrancaAvulsa(
        c.db,
        ctx,
        { ...ENTRADA_BASE, itens: [{ ...ENTRADA_BASE.itens[0]!, valorCentavos }] },
        ESCRITA,
      );
      assert.equal(!r.ok && r.campos?.item_valor_0 !== undefined, true, String(valorCentavos));
    }

    for (const quantidade of ['0', '-1', 'tres', '1,5', '10000']) {
      const r = criarCobrancaAvulsa(
        c.db,
        ctx,
        { ...ENTRADA_BASE, itens: [{ ...ENTRADA_BASE.itens[0]!, quantidade }] },
        ESCRITA,
      );
      assert.equal(!r.ok && r.campos?.item_quantidade_0 !== undefined, true, quantidade);
    }

    assert.equal(
      c.db.one<{ n: number }>('SELECT COUNT(*) AS n FROM invoices')?.n,
      0,
      'nenhuma recusa deixou fatura meia-feita',
    );
  });

  it('soma vários itens em centavos inteiros, sem ponto flutuante', () => {
    const r = criarCobrancaAvulsa(
      c.db,
      financeiro(),
      {
        ...ENTRADA_BASE,
        itens: [
          {
            descricao: 'Implantação',
            tipoReceita: 'IMPLANTACAO',
            quantidade: '1',
            valorCentavos: 1_234_567,
          },
          {
            descricao: 'Integração',
            tipoReceita: 'INTEGRACAO',
            quantidade: '3',
            valorCentavos: 33_333,
          },
          // A linha intocada como o formulário a manda: quantidade `1`, que é
          // o que o campo já traz. Vazio aqui seria valor que a borda não
          // produz — a borda inteira é exercitada em `avulsa-formulario.test.ts`.
          { descricao: '  ', tipoReceita: '', quantidade: '1', valorCentavos: null },
        ],
      },
      ESCRITA,
    );
    assert.equal(r.ok, true, JSON.stringify(r));
    if (!r.ok) throw new Error('inalcançável');
    assert.equal(r.totalCentavos, 1_234_567 + 99_999);
    assert.equal(Number.isInteger(r.totalCentavos), true);
    assert.equal(
      c.db.one<{ n: number }>('SELECT COUNT(*) AS n FROM invoice_itens WHERE invoice_id = ?', [
        r.faturaId,
      ])?.n,
      2,
      'a linha em branco do formulário é descartada',
    );
  });

  it('a avulsa criada aparece nas contas a receber como pendente e avulsa', () => {
    const r = criarCobrancaAvulsa(c.db, financeiro(), ENTRADA_BASE, ESCRITA);
    assert.equal(r.ok, true);
    const p = contasAReceber(c.db, c.ctxFlex, filtro(), T0);
    assert.equal(p.total, 1);
    assert.equal(p.linhas[0]?.recorrencia, 'AVULSA');
    assert.equal(p.linhas[0]?.situacao, 'PENDENTE');
    assert.equal(p.linhas[0]?.totalCentavos, 300_000);
    assert.equal(p.linhas[0]?.divergente, false);
  });
});
