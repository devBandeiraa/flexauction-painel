import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { cenarioDuasEmpresas, T0, type Cenario } from '../ajuda/cenario.ts';
import { definirEscritor } from '../../lib/log.ts';
import { montarRelatorio } from '../../lib/relatorios/gestao.ts';
import type { FiltroGestao } from '../../lib/relatorios/gestao.ts';
import type { ChaveRelatorio } from '../../lib/relatorios/catalogo.ts';
import { marcarFaturasVencidas } from '../../lib/financeiro/faturas.ts';
import { contasAReceber, filtroDeContas } from '../../lib/financeiro/interno/contas-a-receber.ts';

definirEscritor(() => {});
const AGORA = T0.toISOString();
const ATOR = { tipo: 'USUARIO' as const, userId: 'usr_f', nome: 'Caio (Flex)', email: 'caio@flex.test' };
const ORIGEM = { area: 'PAINEL' as const, ip: '203.0.113.7', userAgent: 'sonda' };

function f(relatorio: ChaveRelatorio, extra: Partial<FiltroGestao> = {}): FiltroGestao {
  return { relatorio, de: null, ate: null, cliente: null, status: null, responsavel: null, ...extra };
}
function resumo(m: ReturnType<typeof montarRelatorio>, rot: string): string {
  const i = m.resumo.find((r) => r.rotulo === rot);
  assert.ok(i, `resumo ausente ${rot}`);
  return i.valor;
}
function col(m: ReturnType<typeof montarRelatorio>, rot: string): number {
  const i = m.colunas.findIndex((c) => c.rotulo === rot);
  assert.ok(i >= 0, rot);
  return i;
}
function dia(d: number): string {
  return new Date(T0.getTime() + d * 86_400_000).toISOString().slice(0, 10);
}

function promover(c: Cenario, id: string, desde: string) {
  c.db.run('UPDATE organizations SET cliente_desde = ?, atualizado_em = ? WHERE id = ?', [
    `${desde}T10:00:00.000Z`,
    AGORA,
    id,
  ]);
}

/** Fatura que nasce RASCUNHO, ganha item e abre, pelo caminho que o banco aceita. */
function faturaAberta(
  c: Cenario,
  id: string,
  org: string,
  numero: string,
  venc: string,
  total: number,
  comp = '2026-11',
) {
  let passo = 0;
  const proximo = () => new Date(T0.getTime() + (passo += 1000)).toISOString();
  c.db.run(
    `INSERT INTO invoices (id, organization_id, subscription_id, numero, competencia, status,
       status_em, vencimento_em, valor_total_centavos, valor_pago_centavos, criado_em, atualizado_em)
     VALUES (?, ?, NULL, ?, ?, 'RASCUNHO', ?, ?, 0, 0, ?, ?)`,
    [id, org, numero, comp, AGORA, venc, AGORA, AGORA],
  );
  c.db.run(
    `INSERT INTO invoice_itens (id, organization_id, invoice_id, ordem, descricao, tipo_receita,
       quantidade, valor_unitario_centavos, criado_em)
     VALUES (?, ?, ?, 1, 'Sonda', 'MENSALIDADE', 1, ?, ?)`,
    [`${id}_i1`, org, id, total, AGORA],
  );
  c.db.run(
    `UPDATE invoices SET status = 'ABERTA', status_em = ?, aberta_em = ?,
       valor_total_centavos = ?, atualizado_em = ? WHERE id = ?`,
    [proximo(), AGORA, total, AGORA, id],
  );
}

describe('SONDA', () => {
  test('A. inadimplencia: fatura VENCIDA no banco com vencimento >= hoje', () => {
    const c = cenarioDuasEmpresas();
    promover(c, 'org_a', '2026-01-01');
    // Vence amanhã do ponto de vista do relatorio (hoje = 2026-11-25).
    faturaAberta(c, 'inv_1', 'org_a', 'S-0001', dia(1), 100_000);
    // A rodada de vencimento roda com um dia de diferenca (ela recebe `hoje`
    // por parametro; o relatorio calcula o dele no relogio do servidor).
    const r = marcarFaturasVencidas(
      c.db,
      c.ctxFlex,
      { hoje: dia(2), organizacao: 'org_a' },
      { ator: ATOR, origem: ORIGEM, agora: new Date(T0.getTime() + 60_000) },
    );
    console.log('  vencidas pela rodada:', r.vencidas);
    const estado = c.db.one<{ status: string; vencimento_em: string }>(
      'SELECT status, vencimento_em FROM invoices WHERE id = ?',
      ['inv_1'],
    );
    console.log('  estado no banco:', estado);

    // O financeiro interno (definicao canonica, situacaoDaFatura + atrasoDaFatura).
    const pagina = contasAReceber(c.db, c.ctxFlex, filtroDeContas({}), T0);
    console.log('  contas a receber -> situacao:', pagina.linhas[0]?.situacao);
    console.log('  contas a receber -> atrasada:', pagina.linhas[0]?.atrasada);
    console.log('  contas a receber -> dias:', pagina.linhas[0]?.diasDeAtraso);
    console.log('  contas a receber -> vencidoCentavos:', pagina.totais.vencidoCentavos);

    // O relatorio novo.
    const m = montarRelatorio(c.db, c.ctxFlex, f('inadimplencia'), T0);
    console.log('  relatorio 7.8 -> faturas vencidas:', resumo(m, 'Faturas vencidas'));
    console.log('  relatorio 7.8 -> saldo devedor:', resumo(m, 'Saldo devedor'));
    console.log('  relatorio 7.8 -> maior atraso:', resumo(m, 'Maior atraso'));

    assert.equal(
      resumo(m, 'Faturas vencidas'),
      '1',
      'o relatorio tem de listar a fatura que o financeiro conta como vencida',
    );
  });

  test('B. rentabilidade x infraestrutura: ambiente excluido logicamente', () => {
    const c = cenarioDuasEmpresas();
    promover(c, 'org_a', '2026-01-01');
    c.db.run(
      `INSERT INTO infrastructures (id, organization_id, provedor, responsabilidade_financeira,
         vigencia_inicio, criado_em, atualizado_em)
       VALUES ('inf_a', 'org_a', 'AWS', 'FATURADO_FLEX', '2026-01-01', ?, ?)`,
      [AGORA, AGORA],
    );
    for (const [id, nome] of [
      ['env_1', 'Vivo'],
      ['env_2', 'Apagado'],
    ]) {
      c.db.run(
        `INSERT INTO environments (id, organization_id, infrastructure_id, nome, tipo, status,
           provedor, regiao, versao_sistema, responsavel_user_id, criado_em, atualizado_em)
         VALUES (?, 'org_a', 'inf_a', ?, 'PRODUCAO', 'ATIVO', 'AWS', 'sa-east-1', '2.0.0', 'usr_f', ?, ?)`,
        [id, nome, AGORA, AGORA],
      );
    }
    for (const [id, env, custo] of [
      ['rsc_1', 'env_1', 10_000],
      ['rsc_2', 'env_2', 90_000],
    ] as const) {
      c.db.run(
        `INSERT INTO resources (id, organization_id, environment_id, tipo, rotulo, unidade,
           quantidade_contratada, custo_mensal_centavos, criado_em, atualizado_em)
         VALUES (?, 'org_a', ?, 'VCPU', 'vCPU', 'vCPU', 4, ?, ?, ?)`,
        [id, env, custo, AGORA, AGORA],
      );
    }
    c.db.run('UPDATE environments SET excluido_em = ? WHERE id = ?', [AGORA, 'env_2']);

    const infra = montarRelatorio(c.db, c.ctxFlex, f('infraestrutura'), T0);
    const rent = montarRelatorio(c.db, c.ctxFlex, f('rentabilidade'), T0);
    console.log('  infraestrutura, custo somado:', resumo(infra, 'Custo mensal somado'));
    console.log('  rentabilidade, custo:', resumo(rent, 'Custo mensal de infraestrutura'));
    assert.equal(
      resumo(infra, 'Custo mensal somado'),
      resumo(rent, 'Custo mensal de infraestrutura'),
      'as duas telas tem de dizer o mesmo custo',
    );
  });

  test('C. inadimplencia: duas empresas de mesmo nome contam como um devedor', () => {
    const c = cenarioDuasEmpresas();
    c.db.run(
      `INSERT INTO organizations (id, razao_social, cnpj, criado_em, atualizado_em)
       VALUES ('org_d', 'Alfa Leiloes Ltda', '44444444000194', ?, ?)`,
      [AGORA, AGORA],
    );
    c.db.run(`UPDATE organizations SET razao_social = 'Alfa Leiloes Ltda' WHERE id = 'org_a'`);
    promover(c, 'org_a', '2026-01-01');
    promover(c, 'org_d', '2026-01-01');
    faturaAberta(c, 'inv_a', 'org_a', 'S-0001', dia(-10), 100_000);
    faturaAberta(c, 'inv_d', 'org_d', 'S-0002', dia(-10), 100_000);

    const m = montarRelatorio(c.db, c.ctxFlex, f('inadimplencia'), T0);
    console.log('  faturas vencidas:', resumo(m, 'Faturas vencidas'));
    console.log('  clientes devedores:', resumo(m, 'Clientes devedores'), '(esperado 2)');
    assert.equal(resumo(m, 'Faturas vencidas'), '2');
    assert.equal(resumo(m, 'Clientes devedores'), '2');
  });

  test('D. churn: dois encerramentos da mesma empresa', () => {
    const c = cenarioDuasEmpresas();
    promover(c, 'org_a', '2026-01-01');
    const andar = (id: string, de: string, para: string, quando: string) => {
      c.db.run(
        `INSERT INTO organization_status_transicoes (id, organization_id, de, para, motivo,
           ator_user_id, ator_nome, origem_area, ocorrido_em, criado_em)
         VALUES (?, 'org_a', ?, ?, 'motivo', 'usr_f', 'Caio (Flex)', 'PAINEL', ?, ?)`,
        [id, de, para, quando, AGORA],
      );
      c.db.run('UPDATE organizations SET status = ?, status_em = ? WHERE id = ?', [para, quando, 'org_a']);
    };
    andar('t0', 'PROSPECT', 'EM_IMPLANTACAO', '2026-01-02T10:00:00.000Z');
    andar('t1', 'EM_IMPLANTACAO', 'ATIVO', '2026-02-02T10:00:00.000Z');
    andar('t2', 'ATIVO', 'ENCERRADO', '2026-03-10T10:00:00.000Z');
    andar('t3', 'ENCERRADO', 'ATIVO', '2026-05-10T10:00:00.000Z');
    andar('t4', 'ATIVO', 'ENCERRADO', '2026-09-10T10:00:00.000Z');

    const m = montarRelatorio(c.db, c.ctxFlex, f('churn'), T0);
    console.log('  encerramentos:', resumo(m, 'Encerramentos no recorte'));
    console.log('  mensalidade que saiu:', resumo(m, 'Mensalidade que saiu'));
    console.log(
      '  dias de vida por linha:',
      m.linhas.map((l) => l[col(m, 'Dias de vida')]?.valor),
    );
  });
});
