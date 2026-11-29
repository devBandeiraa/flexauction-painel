/**
 * Indicadores de carteira do dashboard executivo (tarefa 7.1, seção 6.1).
 *
 * Cada métrica é verificada contra uma **massa conhecida**, montada aqui e
 * descrita em `MASSA` abaixo: o número esperado é calculado à mão no comentário
 * e escrito como literal no `assert`. Teste que recalcula a métrica com a mesma
 * expressão do código não prova nada.
 *
 * Os estados das empresas são mudados pelo caminho que o banco exige
 * (transição gravada + `UPDATE`, por causa de
 * `trg_organizations_status_exige_transicao` em `012`), nunca por `INSERT`
 * direto de estado — fabricar `ENCERRADO` passaria pelo motivo errado, e é
 * justamente a transição que a série mensal lê.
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
  criarAssinaturaDoContrato,
  mudarStatusDaAssinatura,
} from '../../lib/financeiro/assinaturas.ts';
import {
  MESES_DA_EVOLUCAO,
  carteiraPorEstado,
  evolucaoDaCarteira,
  exigirLeituraExecutiva,
  ticketMedioDaCarteira,
  visaoDaCarteira,
} from '../../lib/metricas/carteira.ts';

const armazenamento = criarArmazenamentoLocal({
  raiz: mkdtempSync(join(tmpdir(), 'flex-metricas-')),
});

const ATOR = {
  tipo: 'USUARIO' as const,
  userId: 'usr_f',
  nome: 'Equipe Flex',
  email: 'caio@flex.test',
};
const ORIGEM = { area: 'PAINEL' as const, ip: '203.0.113.7', userAgent: 'teste' };

/** 25/11/2026 é o `T0` do cenário comum, e a referência de todo cálculo aqui. */
const REFERENCIA = new Date('2026-11-25T12:00:00.000Z');

// ---------------------------------------------------------------------------
// A massa conhecida
// ---------------------------------------------------------------------------

/**
 * Seis empresas, e o que cada uma deve produzir nos indicadores:
 *
 *  | empresa | promovida em | estado hoje      | encerrada em |
 *  |---------|--------------|------------------|--------------|
 *  | org_a   | 2026-11-10   | ATIVO            | —            |
 *  | org_b   | 2026-03-05   | ENCERRADO        | 2026-11-20   |
 *  | org_c   | 2025-12-01   | EM_IMPLANTACAO   | —            |
 *  | org_d   | 2026-06-01   | SUSPENSO         | —            |
 *  | org_e   | 2026-11-02   | ATIVO            | —            |
 *  | org_f   | nunca        | PROSPECT         | —            |
 *
 * `org_f` é o interessado que nunca foi promovido: ele não entra em nenhuma
 * conta da carteira, e é a agulha do teste — métrica que o conte está lendo a
 * fila do CRM como se fosse carteira.
 */
type Empresa = {
  id: string;
  razao: string;
  cnpj: string;
  /** `null` = nunca promovida. */
  clienteDesde: string | null;
  /** Transições a aplicar, em ordem, como [para, dataISO]. */
  transicoes: Array<[string, string]>;
};

const MASSA: Empresa[] = [
  {
    id: 'org_m_a',
    razao: 'Alfa Leilões',
    cnpj: '70000000000191',
    clienteDesde: '2026-11-10',
    transicoes: [
      ['EM_IMPLANTACAO', '2026-11-10T10:00:00.000Z'],
      ['ATIVO', '2026-11-12T10:00:00.000Z'],
    ],
  },
  {
    id: 'org_m_b',
    razao: 'Beta Leilões',
    cnpj: '70000000000292',
    clienteDesde: '2026-03-05',
    transicoes: [
      ['EM_IMPLANTACAO', '2026-03-05T10:00:00.000Z'],
      ['ATIVO', '2026-03-20T10:00:00.000Z'],
      ['ENCERRADO', '2026-11-20T10:00:00.000Z'],
    ],
  },
  {
    id: 'org_m_c',
    razao: 'Gama Leilões',
    cnpj: '33333333000193',
    clienteDesde: '2025-12-01',
    transicoes: [['EM_IMPLANTACAO', '2025-12-01T10:00:00.000Z']],
  },
  {
    id: 'org_m_d',
    razao: 'Delta Leilões',
    cnpj: '44444444000194',
    clienteDesde: '2026-06-01',
    transicoes: [
      ['EM_IMPLANTACAO', '2026-06-01T10:00:00.000Z'],
      ['ATIVO', '2026-06-10T10:00:00.000Z'],
      ['SUSPENSO', '2026-08-01T10:00:00.000Z'],
    ],
  },
  {
    id: 'org_m_e',
    razao: 'Épsilon Leilões',
    cnpj: '55555555000195',
    clienteDesde: '2026-11-02',
    transicoes: [
      ['EM_IMPLANTACAO', '2026-11-02T10:00:00.000Z'],
      ['ATIVO', '2026-11-03T10:00:00.000Z'],
    ],
  },
  {
    id: 'org_m_f',
    razao: 'Zeta Leilões (só cadastro)',
    cnpj: '66666666000196',
    clienteDesde: null,
    transicoes: [],
  },
];

function comMassaDeCarteira(): Cenario {
  const c = cenarioDuasEmpresas();
  const agora = T0.toISOString();

  for (const e of MASSA) {
    c.db.run(
      `INSERT INTO organizations (id, razao_social, cnpj, cliente_desde, criado_em, atualizado_em)
       VALUES (?, ?, ?, ?, ?, ?)`,
      [e.id, e.razao, e.cnpj, e.clienteDesde, agora, agora],
    );

    let de = 'PROSPECT';
    for (const [para, quando] of e.transicoes) {
      c.db.run(
        `INSERT INTO organization_status_transicoes
           (id, organization_id, de, para, motivo, ator_user_id, ator_nome, origem_area,
            ocorrido_em, criado_em)
         VALUES (?, ?, ?, ?, ?, 'usr_f', 'Equipe Flex', 'PAINEL', ?, ?)`,
        [
          `ost_${e.id}_${para}`,
          e.id,
          de,
          para,
          para === 'SUSPENSO' || para === 'ENCERRADO' ? 'motivo escrito no teste' : null,
          quando,
          agora,
        ],
      );
      c.db.run('UPDATE organizations SET status = ?, status_em = ?, atualizado_em = ? WHERE id = ?', [
        para,
        quando,
        agora,
        e.id,
      ]);
      de = para;
    }
  }

  return c;
}

// ---------------------------------------------------------------------------
// Guardas
// ---------------------------------------------------------------------------

describe('guarda do dashboard executivo', () => {
  it('recusa sessão de cliente, mesmo com permissão de relatório no papel', () => {
    const c = comMassaDeCarteira();
    assert.throws(() => exigirLeituraExecutiva(c.ctxClienteA), EscopoIncorretoError);
    assert.throws(() => carteiraPorEstado(c.db, c.ctxClienteA), EscopoIncorretoError);
    assert.throws(() => evolucaoDaCarteira(c.db, c.ctxClienteA, REFERENCIA), EscopoIncorretoError);
    assert.throws(() => ticketMedioDaCarteira(c.db, c.ctxClienteA), EscopoIncorretoError);
    assert.throws(() => visaoDaCarteira(c.db, c.ctxClienteA, REFERENCIA), EscopoIncorretoError);
  });

  it('recusa papel da Flex sem relatorio.ler', () => {
    const c = comMassaDeCarteira();
    // O papel técnico cuida de infraestrutura e não lê relatório (seed de 001).
    const tecnico = ctxComPapel(c.db, 'TECNICO');
    assert.throws(() => carteiraPorEstado(c.db, tecnico), PermissaoNegadaError);
    assert.throws(() => visaoDaCarteira(c.db, tecnico, REFERENCIA), PermissaoNegadaError);
  });

  it('cada função exportada tem a própria guarda, e não a de quem chama', () => {
    const c = comMassaDeCarteira();
    const tecnico = ctxComPapel(c.db, 'TECNICO');
    // Chamadas diretas, sem passar por `visaoDaCarteira`: é o caso de D-250.
    assert.throws(() => evolucaoDaCarteira(c.db, tecnico, REFERENCIA), PermissaoNegadaError);
    assert.throws(() => ticketMedioDaCarteira(c.db, tecnico), PermissaoNegadaError);
  });
});

// ---------------------------------------------------------------------------
// Composição por estado
// ---------------------------------------------------------------------------

describe('carteira por estado', () => {
  it('conta cada estado da massa e ignora quem nunca foi promovido', () => {
    const c = comMassaDeCarteira();
    const linhas = carteiraPorEstado(c.db, c.ctxFlex);

    const por = new Map(linhas.map((l) => [l.estado, l.clientes]));
    // Dois ativos (a, e), um em implantação (c), um suspenso (d), um encerrado
    // (b). Zeta (f) nunca foi promovida e não aparece em lugar nenhum — nem
    // como PROSPECT, que soma zero.
    assert.equal(por.get('ATIVO'), 2);
    assert.equal(por.get('EM_IMPLANTACAO'), 1);
    assert.equal(por.get('SUSPENSO'), 1);
    assert.equal(por.get('ENCERRADO'), 1);
    assert.equal(por.get('PROSPECT'), 0);
    assert.equal(
      linhas.reduce((s, l) => s + l.clientes, 0),
      5,
      'a carteira tem cinco empresas promovidas, não seis',
    );
  });

  it('traz as cinco linhas mesmo quando a carteira está vazia, e sem participação inventada', () => {
    const c = cenarioDuasEmpresas();
    const linhas = carteiraPorEstado(c.db, c.ctxFlex);
    assert.equal(linhas.length, 5);
    assert.ok(linhas.every((l) => l.clientes === 0 && l.participacao === 0));
  });

  it('participação é a fração sobre o total da carteira', () => {
    const c = comMassaDeCarteira();
    const linhas = carteiraPorEstado(c.db, c.ctxFlex);
    const ativo = linhas.find((l) => l.estado === 'ATIVO');
    // 2 de 5.
    assert.equal(ativo?.participacao, 0.4);
    const soma = linhas.reduce((s, l) => s + l.participacao, 0);
    assert.ok(Math.abs(soma - 1) < 1e-9, 'as participações somam 1');
  });

  it('empresa excluída logicamente sai da conta', () => {
    const c = comMassaDeCarteira();
    c.db.run('UPDATE organizations SET excluido_em = ? WHERE id = ?', [
      T0.toISOString(),
      'org_m_a',
    ]);
    const por = new Map(carteiraPorEstado(c.db, c.ctxFlex).map((l) => [l.estado, l.clientes]));
    assert.equal(por.get('ATIVO'), 1);
  });
});

// ---------------------------------------------------------------------------
// Evolução mensal
// ---------------------------------------------------------------------------

describe('evolução mensal da carteira', () => {
  it('devolve doze meses, do mais antigo ao mês de referência', () => {
    const c = comMassaDeCarteira();
    const serie = evolucaoDaCarteira(c.db, c.ctxFlex, REFERENCIA);
    assert.equal(serie.length, MESES_DA_EVOLUCAO);
    assert.equal(serie[0]?.mes, '2025-12');
    assert.equal(serie[serie.length - 1]?.mes, '2026-11');
  });

  it('conta entradas pelo mês da promoção', () => {
    const c = comMassaDeCarteira();
    const serie = evolucaoDaCarteira(c.db, c.ctxFlex, REFERENCIA);
    const mes = (m: string) => serie.find((l) => l.mes === m);

    // Novembro: Alfa (10/11) e Épsilon (02/11).
    assert.equal(mes('2026-11')?.entradas, 2);
    // Dezembro de 2025: Gama.
    assert.equal(mes('2025-12')?.entradas, 1);
    // Março: Beta.
    assert.equal(mes('2026-03')?.entradas, 1);
    // Junho: Delta.
    assert.equal(mes('2026-06')?.entradas, 1);
    // Abril não teve ninguém.
    assert.equal(mes('2026-04')?.entradas, 0);
    assert.equal(
      serie.reduce((s, l) => s + l.entradas, 0),
      5,
      'as cinco promoções da massa caem dentro dos doze meses',
    );
  });

  it('conta saída pela transição para ENCERRADO, e não pelo estado de hoje', () => {
    const c = comMassaDeCarteira();
    const serie = evolucaoDaCarteira(c.db, c.ctxFlex, REFERENCIA);
    const novembro = serie.find((l) => l.mes === '2026-11');

    // Beta encerrou em 20/11: uma saída em novembro e nenhuma nos outros meses.
    assert.equal(novembro?.saidas, 1);
    assert.equal(
      serie.reduce((s, l) => s + l.saidas, 0),
      1,
    );

    // A prova de que a série lê a transição: Beta volta a EM_IMPLANTACAO em
    // 24/11, então o estado de hoje deixa de ser ENCERRADO — e a saída de
    // novembro continua existindo, porque ela aconteceu.
    c.db.run(
      `INSERT INTO organization_status_transicoes
         (id, organization_id, de, para, ator_user_id, ator_nome, origem_area, ocorrido_em, criado_em)
       VALUES ('ost_volta', 'org_m_b', 'ENCERRADO', 'EM_IMPLANTACAO', 'usr_f', 'Equipe Flex',
               'PAINEL', '2026-11-24T10:00:00.000Z', ?)`,
      [T0.toISOString()],
    );
    c.db.run(
      `UPDATE organizations SET status = 'EM_IMPLANTACAO', status_em = '2026-11-24T10:00:00.000Z'
        WHERE id = 'org_m_b'`,
    );

    const depois = evolucaoDaCarteira(c.db, c.ctxFlex, REFERENCIA);
    assert.equal(depois.find((l) => l.mes === '2026-11')?.saidas, 1);
  });

  it('saldo é entrada menos saída', () => {
    const c = comMassaDeCarteira();
    const serie = evolucaoDaCarteira(c.db, c.ctxFlex, REFERENCIA);
    // Novembro: 2 entradas, 1 saída.
    assert.equal(serie.find((l) => l.mes === '2026-11')?.saldo, 1);
    // Outubro: nada.
    assert.equal(serie.find((l) => l.mes === '2026-10')?.saldo, 0);
  });

  it('base inicial é quem já era cliente e não estava encerrado no dia 1', () => {
    const c = comMassaDeCarteira();
    const serie = evolucaoDaCarteira(c.db, c.ctxFlex, REFERENCIA);

    // 01/11/2026: Beta (mar), Gama (dez/25) e Delta (jun) já eram clientes, e
    // nenhuma estava encerrada. Alfa e Épsilon entram durante o mês, então não
    // contam na base dele.
    assert.equal(serie.find((l) => l.mes === '2026-11')?.baseInicial, 3);
    // 01/12/2025: ninguém ainda era cliente — Gama entra no dia 1 e conta só
    // como entrada do mês.
    assert.equal(serie.find((l) => l.mes === '2025-12')?.baseInicial, 0);
  });

  it('churn é saída sobre a base, e é nulo quando a base é zero', () => {
    const c = comMassaDeCarteira();
    const serie = evolucaoDaCarteira(c.db, c.ctxFlex, REFERENCIA);

    // Novembro: 1 saída sobre base 3.
    assert.equal(serie.find((l) => l.mes === '2026-11')?.churn, 1 / 3);
    // Dezembro de 2025: base zero. Nulo, e não 0 % — divisão por zero não é
    // "nenhum churn", é "não há o que medir".
    assert.equal(serie.find((l) => l.mes === '2025-12')?.churn, null);
    // Outubro: base 3 e nenhuma saída. Aí 0 é a verdade.
    assert.equal(serie.find((l) => l.mes === '2026-10')?.churn, 0);
  });

  it('empresa encerrada antes do mês sai da base dele', () => {
    const c = comMassaDeCarteira();
    // Beta encerra em 15/10 em vez de novembro.
    c.db.run(
      `UPDATE organization_status_transicoes SET ocorrido_em = '2026-10-15T10:00:00.000Z'
        WHERE id = 'ost_org_m_b_ENCERRADO'`,
    );
    const serie = evolucaoDaCarteira(c.db, c.ctxFlex, REFERENCIA);

    // Base de novembro cai de 3 para 2, e a saída migra para outubro.
    assert.equal(serie.find((l) => l.mes === '2026-11')?.baseInicial, 2);
    assert.equal(serie.find((l) => l.mes === '2026-11')?.saidas, 0);
    assert.equal(serie.find((l) => l.mes === '2026-10')?.saidas, 1);
  });

  it('a janela é limitada, para a URL não pedir uma série infinita', () => {
    const c = comMassaDeCarteira();
    assert.equal(evolucaoDaCarteira(c.db, c.ctxFlex, REFERENCIA, 0).length, 1);
    assert.equal(evolucaoDaCarteira(c.db, c.ctxFlex, REFERENCIA, 9999).length, 36);
  });
});

// ---------------------------------------------------------------------------
// Ticket médio
// ---------------------------------------------------------------------------

describe('ticket médio da carteira', () => {
  /**
   * Assinatura pelo caminho real: o contrato nasce do ciclo da fase 3, a
   * assinatura nasce dele e o estado anda por transição — os três gatilhos de
   * `021_financeiro.sql` recusam o atalho, e com razão (ver o mesmo apoio em
   * `tests/financeiro-interno/relatorios.test.ts`).
   */
  async function comAssinatura(
    c: Cenario,
    org: string,
    valorCentavos: number,
    status: 'ATIVA' | 'PENDENTE' | 'CANCELADA' = 'ATIVA',
  ): Promise<void> {
    const { contratoId } = await comContratoVigente(c, armazenamento, {
      organizacao: org,
      leadId: `led_met_${org}`,
      cnpj: org === 'org_a' ? '11111111000191' : '22222222000192',
    });

    // A assinatura entra no ticket **da carteira** só se a empresa já é
    // cliente (D-393): é o `JOIN` de `ticketMedioDaCarteira`. Sem promover,
    // o cenário comum deixa `cliente_desde` nulo e o ticket seria zero.
    c.db.run('UPDATE organizations SET cliente_desde = ? WHERE id = ?', ['2026-11-01', org]);
    const criada = criarAssinaturaDoContrato(
      c.db,
      c.ctxFlex,
      { contratoId, organizacao: org },
      { ator: ATOR, origem: ORIGEM, agora: new Date(T0.getTime() + 30 * 60_000) },
    );
    assert.equal(criada.ok, true);
    if (!criada.ok) throw new Error('assinatura não criada');

    for (const [i, para] of (status === 'PENDENTE'
      ? []
      : status === 'CANCELADA'
        ? ['CANCELADA']
        : ['ATIVA']
    ).entries()) {
      const mudou = mudarStatusDaAssinatura(
        c.db,
        c.ctxFlex,
        {
          assinaturaId: criada.assinaturaId,
          para,
          motivo: para === 'CANCELADA' ? 'pedido do cliente, no teste' : undefined,
          organizacao: org,
        },
        { ator: ATOR, origem: ORIGEM, agora: new Date(T0.getTime() + (60 + i * 30) * 60_000) },
      );
      assert.equal(mudou.ok, true, `transição para ${para} tem de ser aceita`);
    }

    c.db.run('UPDATE subscriptions SET valor_mensal_centavos = ? WHERE id = ?', [
      valorCentavos,
      criada.assinaturaId,
    ]);
  }

  it('é a média das mensalidades que cobram hoje', async () => {
    const c = cenarioDuasEmpresas();
    await comAssinatura(c, 'org_a', 150_000);
    await comAssinatura(c, 'org_b', 250_000);

    const bloco = ticketMedioDaCarteira(c.db, c.ctxFlex);
    assert.equal(bloco.disponivel, true);
    if (!bloco.disponivel) throw new Error('bloco indisponível');
    assert.equal(bloco.valor.assinaturas, 2);
    assert.equal(bloco.valor.somaMensalCentavos, 400_000);
    // (150000 + 250000) / 2.
    assert.equal(bloco.valor.medioCentavos, 200_000);
  });

  it('não dilui com assinatura que não cobra', async () => {
    const c = cenarioDuasEmpresas();
    await comAssinatura(c, 'org_a', 150_000, 'ATIVA');
    await comAssinatura(c, 'org_b', 900_000, 'CANCELADA');

    const bloco = ticketMedioDaCarteira(c.db, c.ctxFlex);
    if (!bloco.disponivel) throw new Error('bloco indisponível');
    // Só a ativa entra: a cancelada não gera fatura.
    assert.equal(bloco.valor.assinaturas, 1);
    assert.equal(bloco.valor.medioCentavos, 150_000);
  });

  it('sem assinatura cobrando, o ticket é nulo e não zero', () => {
    const c = cenarioDuasEmpresas();
    const bloco = ticketMedioDaCarteira(c.db, c.ctxFlex);
    if (!bloco.disponivel) throw new Error('bloco indisponível');
    assert.equal(bloco.valor.assinaturas, 0);
    assert.equal(bloco.valor.medioCentavos, null);
  });

  it('quem lê relatório sem financeiro.ler recebe o motivo, não um número', () => {
    const c = cenarioDuasEmpresas();
    // O papel comercial lê relatório (seed de 001) e não lê financeiro.
    const comercial = ctxComPapel(c.db, 'COMERCIAL');
    const bloco = ticketMedioDaCarteira(c.db, comercial);
    assert.equal(bloco.disponivel, false);
    if (bloco.disponivel) throw new Error('não deveria estar disponível');
    assert.match(bloco.motivo, /financeiro/i);

    // E a visão inteira continua abrindo para ele, com a carteira no lugar.
    const visao = visaoDaCarteira(c.db, comercial, REFERENCIA);
    assert.equal(visao.ticket.disponivel, false);
    assert.equal(visao.estados.length, 5);
  });
});

// ---------------------------------------------------------------------------
// A visão inteira
// ---------------------------------------------------------------------------

describe('visão da carteira', () => {
  it('soma os totais da massa e repete o mês de referência', () => {
    const c = comMassaDeCarteira();
    const visao = visaoDaCarteira(c.db, c.ctxFlex, REFERENCIA);

    assert.equal(visao.referencia, '2026-11-25');
    assert.equal(visao.clientes, 5);
    // Cinco menos a encerrada.
    assert.equal(visao.vivos, 4);
    assert.equal(visao.novosNoMes, 2);
    assert.equal(visao.saidasNoMes, 1);
    assert.equal(visao.churnNoMes, 1 / 3);
    assert.equal(visao.novosNoPeriodo, 5);
    assert.equal(visao.saidasNoPeriodo, 1);
    assert.equal(visao.evolucao.length, MESES_DA_EVOLUCAO);
  });

  it('carteira vazia devolve zeros verdadeiros, sem churn fabricado', () => {
    const c = cenarioDuasEmpresas();
    const visao = visaoDaCarteira(c.db, c.ctxFlex, REFERENCIA);

    assert.equal(visao.clientes, 0);
    assert.equal(visao.vivos, 0);
    assert.equal(visao.novosNoMes, 0);
    assert.equal(visao.saidasNoMes, 0);
    assert.equal(visao.churnNoMes, null);
    assert.equal(visao.novosNoPeriodo, 0);
  });
});
