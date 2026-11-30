/**
 * Preferências de notificação (seção 6.10; tarefa 7.7).
 *
 * O que estes testes protegem:
 *
 *  1. **o padrão vem do catálogo**, e ausência de linha não é opt-out;
 *  2. **o opt-out é respeitado** depois de gravado;
 *  3. **e-mail de tipo essencial não desliga**, nem pelo serviço (a caixa
 *     desabilitada da tela vale só enquanto o formulário é o que ela desenhou);
 *  4. **a preferência é da pessoa**: a sessão escolhe o `user_id`, e tipo de
 *     outra área é recusado;
 *  5. **trilha na mesma transação** da gravação que ela descreve.
 */
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';

import { ATOR_SISTEMA, ORIGEM_SISTEMA } from '../../lib/auditoria.ts';
import {
  ACAO_PREFERENCIA,
  canalLigado,
  preferenciasDaSessao,
  salvarPreferencias,
  type Escrita,
} from '../../lib/notificacoes/preferencias.ts';
import { CATALOGO_AUTOMACOES } from '../../lib/automacoes/catalogo.ts';
import { TIPOS_EMITIDOS } from '../../lib/notificacoes/catalogo.ts';
import { SemCaixaDeEntradaError } from '../../lib/notificacoes/notificacoes.ts';
import { cenarioDuasEmpresas, T0 } from '../ajuda/cenario.ts';
import { bancoComTrilhaQuebrada, TrilhaQuebradaError } from '../ajuda/trilha.ts';

const ESCRITA: Escrita = { ator: ATOR_SISTEMA, origem: ORIGEM_SISTEMA };

describe('o padrão vem do catálogo', () => {
  it('sem escolha gravada, vale o padrão do tipo', () => {
    const c = cenarioDuasEmpresas();
    // `pagamento.confirmado` nasce com e-mail ligado e WhatsApp desligado.
    assert.equal(canalLigado(c.db, 'usr_a', 'pagamento.confirmado', 'EMAIL'), true);
    assert.equal(canalLigado(c.db, 'usr_a', 'pagamento.confirmado', 'WHATSAPP'), false);
    // `infra.mudanca` nasce com os dois desligados: é informação, não prazo.
    assert.equal(canalLigado(c.db, 'usr_a', 'infra.mudanca', 'EMAIL'), false);
  });

  it('a tela mostra o padrão sem gravar linha nenhuma', () => {
    const c = cenarioDuasEmpresas();
    const painel = preferenciasDaSessao(c.db, c.ctxClienteA, false);
    const documentos = painel.grupos.find((g) => g.grupo === 'Documentos');
    const vencendo = documentos?.linhas.find((l) => l.tipo === 'documento.vencendo');

    assert.equal(vencendo?.canais.find((x) => x.canal === 'EMAIL')?.ligado, true);
    assert.equal(
      c.db.query('SELECT user_id FROM notificacao_preferencias').length,
      0,
      'ler preferência não grava preferência',
    );
  });

  it('a tela da Central não oferece tipo do Painel, e vice-versa', () => {
    const c = cenarioDuasEmpresas();
    const daCentral = preferenciasDaSessao(c.db, c.ctxClienteA, false);
    const tipos = daCentral.grupos.flatMap((g) => g.linhas.map((l) => l.tipo));
    assert.ok(tipos.includes('documento.vencendo'));
    assert.ok(!tipos.includes('chamado.sem_resposta'));

    const doPainel = preferenciasDaSessao(c.db, c.ctxFlex, false);
    const tiposPainel = doPainel.grupos.flatMap((g) => g.linhas.map((l) => l.tipo));
    assert.ok(tiposPainel.includes('chamado.sem_resposta'));
    assert.ok(!tiposPainel.includes('documento.vencendo'));
  });

  /**
   * A tela de preferências é uma afirmação: cada linha diz "este aviso sai, e
   * você escolhe por onde". Oferecer tipo que nenhum módulo emite dá à pessoa
   * uma caixa que não controla nada. Este teste amarra a lista da tela ao
   * único produtor que existe hoje, a rodada de automações — e falha no dia em
   * que alguém acrescentar um tipo ao `TIPOS_EMITIDOS` sem o produtor, ou
   * tirar o produtor sem tirar o tipo. Achado do portão da fase 7.
   */
  it('a tela só oferece aviso que algum módulo realmente emite', () => {
    const c = cenarioDuasEmpresas();
    const daAutomacao = new Set<string>(
      Object.values(CATALOGO_AUTOMACOES).flatMap((a) => [...a.tipos]),
    );

    assert.deepEqual([...TIPOS_EMITIDOS].sort(), [...daAutomacao].sort());

    for (const ctx of [c.ctxClienteA, c.ctxFlex]) {
      const painel = preferenciasDaSessao(c.db, ctx, false);
      const oferecidos = painel.grupos.flatMap((g) => g.linhas.map((l) => l.tipo));
      assert.ok(oferecidos.length > 0, 'a tela não pode ficar sem nenhuma linha');
      for (const tipo of oferecidos) {
        assert.ok(daAutomacao.has(tipo), `${tipo} aparece na tela e ninguém o emite`);
      }
    }
  });
});

describe('gravação e opt-out', () => {
  it('desligar grava a escolha e o despacho passa a respeitá-la', () => {
    const c = cenarioDuasEmpresas();
    const resultado = salvarPreferencias(
      c.db,
      c.ctxClienteA,
      [{ tipo: 'pagamento.confirmado', canal: 'EMAIL', ativo: false }],
      ESCRITA,
      T0,
    );

    assert.equal(resultado.alteradas, 1);
    assert.equal(resultado.ignoradas, 0);
    assert.equal(canalLigado(c.db, 'usr_a', 'pagamento.confirmado', 'EMAIL'), false);
  });

  it('gravar o mesmo valor duas vezes não conta alteração nem polui a trilha', () => {
    const c = cenarioDuasEmpresas();
    salvarPreferencias(
      c.db,
      c.ctxClienteA,
      [{ tipo: 'pagamento.confirmado', canal: 'EMAIL', ativo: false }],
      ESCRITA,
      T0,
    );
    const segunda = salvarPreferencias(
      c.db,
      c.ctxClienteA,
      [{ tipo: 'pagamento.confirmado', canal: 'EMAIL', ativo: false }],
      ESCRITA,
      T0,
    );

    assert.equal(segunda.alteradas, 0);
    assert.equal(
      c.db.query('SELECT id FROM audit_log WHERE acao = ?', [ACAO_PREFERENCIA]).length,
      1,
      'uma mudança, uma linha de trilha',
    );
  });

  it('e-mail de tipo essencial não desliga nem pelo serviço', () => {
    const c = cenarioDuasEmpresas();
    const resultado = salvarPreferencias(
      c.db,
      c.ctxClienteA,
      [{ tipo: 'fatura.vencida', canal: 'EMAIL', ativo: false }],
      ESCRITA,
      T0,
    );

    assert.equal(resultado.alteradas, 0);
    assert.equal(resultado.ignoradas, 1);
    assert.equal(canalLigado(c.db, 'usr_a', 'fatura.vencida', 'EMAIL'), true);
    assert.equal(
      c.db.query('SELECT user_id FROM notificacao_preferencias').length,
      0,
      'nada foi gravado',
    );
  });

  it('o WhatsApp de tipo essencial, sim, pode ser desligado', () => {
    const c = cenarioDuasEmpresas();
    const resultado = salvarPreferencias(
      c.db,
      c.ctxClienteA,
      // O padrão já é desligado; ligar e desligar prova que a escolha vale.
      [{ tipo: 'fatura.vencida', canal: 'WHATSAPP', ativo: true }],
      ESCRITA,
      T0,
    );
    assert.equal(resultado.alteradas, 1);
    assert.equal(canalLigado(c.db, 'usr_a', 'fatura.vencida', 'WHATSAPP'), true);
  });

  it('tipo de outra área é recusado: a sessão da Central não mexe no Painel', () => {
    const c = cenarioDuasEmpresas();
    const resultado = salvarPreferencias(
      c.db,
      c.ctxClienteA,
      [{ tipo: 'lead.novo', canal: 'EMAIL', ativo: false }],
      ESCRITA,
      T0,
    );

    assert.equal(resultado.alteradas, 0);
    assert.equal(resultado.ignoradas, 1);
  });

  it('canal e tipo desconhecidos são recusados, não gravados', () => {
    const c = cenarioDuasEmpresas();
    const resultado = salvarPreferencias(
      c.db,
      c.ctxClienteA,
      [
        { tipo: 'fatura.vencida', canal: 'POMBO_CORREIO', ativo: true },
        { tipo: 'fatura.inventada', canal: 'EMAIL', ativo: false },
      ],
      ESCRITA,
      T0,
    );
    assert.equal(resultado.alteradas, 0);
    assert.equal(resultado.ignoradas, 2);
  });

  it('a escolha é gravada no usuário da sessão, e só nele', () => {
    const c = cenarioDuasEmpresas();
    salvarPreferencias(
      c.db,
      c.ctxClienteA,
      [{ tipo: 'pagamento.confirmado', canal: 'EMAIL', ativo: false }],
      ESCRITA,
      T0,
    );

    const linhas = c.db.query<{ user_id: string }>(
      'SELECT user_id FROM notificacao_preferencias',
    );
    assert.deepEqual(
      linhas.map((l) => l.user_id),
      ['usr_a'],
    );
    assert.equal(
      canalLigado(c.db, 'usr_b', 'pagamento.confirmado', 'EMAIL'),
      true,
      'a preferência da Alfa não alcança a pessoa da Beta',
    );
  });

  it('sessão sem vínculo ativo não grava preferência', () => {
    const c = cenarioDuasEmpresas();
    assert.throws(
      () =>
        salvarPreferencias(
          c.db,
          c.ctxSemVinculo,
          [{ tipo: 'fatura.vencida', canal: 'WHATSAPP', ativo: true }],
          ESCRITA,
          T0,
        ),
      SemCaixaDeEntradaError,
    );
  });
});

describe('trilha', () => {
  it('registra autor, data e o par de valores de cada escolha mudada', () => {
    const c = cenarioDuasEmpresas();
    salvarPreferencias(
      c.db,
      c.ctxClienteA,
      [
        { tipo: 'pagamento.confirmado', canal: 'EMAIL', ativo: false },
        { tipo: 'documento.vencendo', canal: 'WHATSAPP', ativo: true },
      ],
      ESCRITA,
      T0,
    );

    const eventos = c.db.query<{
      campo: string;
      valor_anterior: string;
      valor_novo: string;
      ocorrido_em: string;
      ator_tipo: string;
      organization_id: string;
    }>(
      `SELECT campo, valor_anterior, valor_novo, ocorrido_em, ator_tipo, organization_id
         FROM audit_log WHERE acao = ? ORDER BY campo`,
      [ACAO_PREFERENCIA],
    );

    assert.equal(eventos.length, 2);
    assert.deepEqual(
      eventos.map((e) => [e.campo, e.valor_anterior, e.valor_novo]),
      [
        ['documento.vencendo:WHATSAPP', 'desligado', 'ligado'],
        ['pagamento.confirmado:EMAIL', 'ligado', 'desligado'],
      ],
    );
    for (const evento of eventos) {
      assert.equal(evento.ocorrido_em, T0.toISOString());
      assert.equal(evento.ator_tipo, 'SISTEMA');
      assert.equal(evento.organization_id, c.orgA, 'a empresa entra para o recorte da trilha');
    }
  });

  it('trilha que falha desfaz a gravação: não existe mudança sem autor', () => {
    const c = cenarioDuasEmpresas();
    const quebrado = bancoComTrilhaQuebrada(c.db);

    assert.throws(
      () =>
        salvarPreferencias(
          quebrado,
          c.ctxClienteA,
          [{ tipo: 'pagamento.confirmado', canal: 'EMAIL', ativo: false }],
          ESCRITA,
          T0,
        ),
      TrilhaQuebradaError,
    );

    assert.equal(
      c.db.query('SELECT user_id FROM notificacao_preferencias').length,
      0,
      'a preferência não ficou gravada sem trilha',
    );
    assert.equal(canalLigado(c.db, 'usr_a', 'pagamento.confirmado', 'EMAIL'), true);
  });
});
