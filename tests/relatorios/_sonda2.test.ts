import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { cenarioDuasEmpresas, T0, type Cenario } from '../ajuda/cenario.ts';
import { comContratoVigente } from '../ajuda/contrato-ativo.ts';
import { criarArmazenamentoLocal } from '../../lib/integracoes/armazenamento/index.ts';
import {
  criarAssinaturaDoContrato,
  mudarStatusDaAssinatura,
} from '../../lib/financeiro/assinaturas.ts';
import { definirEscritor } from '../../lib/log.ts';
import { montarRelatorio } from '../../lib/relatorios/gestao.ts';
import type { FiltroGestao } from '../../lib/relatorios/gestao.ts';
import type { ChaveRelatorio } from '../../lib/relatorios/catalogo.ts';

definirEscritor(() => {});
const AGORA = T0.toISOString();
const ATOR = { tipo: 'USUARIO' as const, userId: 'usr_f', nome: 'Caio (Flex)', email: 'caio@flex.test' };
const ORIGEM = { area: 'PAINEL' as const, ip: '203.0.113.7', userAgent: 'sonda' };
const armazenamento = criarArmazenamentoLocal({ raiz: mkdtempSync(join(tmpdir(), 'flex-sonda-')) });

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

describe('SONDA 2 — churn com dois encerramentos', () => {
  test('a mensalidade encerrada e somada uma vez por transicao', async () => {
    const c: Cenario = cenarioDuasEmpresas();
    c.db.run('UPDATE organizations SET cliente_desde = ?, atualizado_em = ? WHERE id = ?', [
      '2026-01-01T10:00:00.000Z',
      AGORA,
      'org_a',
    ]);

    const { contratoId } = await comContratoVigente(c, armazenamento, {
      organizacao: 'org_a',
      leadId: 'led_sonda',
      cnpj: '11111111000191',
      mensalidadeCentavos: 80_000,
    });
    const criada = criarAssinaturaDoContrato(
      c.db,
      c.ctxFlex,
      { contratoId, organizacao: 'org_a' },
      { ator: ATOR, origem: ORIGEM, agora: new Date(T0.getTime() + 30 * 60_000) },
    );
    assert.equal(criada.ok, true);
    if (!criada.ok) throw new Error('assinatura');
    for (const [para, min] of [['ATIVA', 60], ['ENCERRADA', 90]] as const) {
      const r = mudarStatusDaAssinatura(
        c.db,
        c.ctxFlex,
        { assinaturaId: criada.assinaturaId, para, organizacao: 'org_a' },
        { ator: ATOR, origem: ORIGEM, agora: new Date(T0.getTime() + min * 60_000) },
      );
      assert.equal(r.ok, true, para);
    }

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
    console.log('  linhas:', m.linhas.length);
    console.log('  encerramentos:', resumo(m, 'Encerramentos no recorte'));
    console.log('  mensalidade que saiu:', resumo(m, 'Mensalidade que saiu'), '(contratado: R$ 800,00)');
    console.log(
      '  mensalidade encerrada por linha:',
      m.linhas.map((l) => l[col(m, 'Mensalidade encerrada')]?.valor),
    );
    assert.equal(resumo(m, 'Mensalidade que saiu'), 'R$ 800,00');
  });
});
