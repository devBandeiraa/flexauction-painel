/**
 * A rodada de cobrança: vencimento pelo calendário e avisos na mesma passada
 * (tarefa 5.17; seções 5.5, 7, 8 e 6.10).
 *
 * O defeito que esta tarefa conserta: `marcarFaturasVencidas` só funciona
 * dentro de uma requisição (exige `Contexto` de usuário e vê uma empresa só),
 * e ninguém a chamava fora dos testes. A fatura avisada "em atraso" pelo
 * e-mail continuava `ABERTA` no banco, e a Central a rotulava "Aberta": dois
 * textos contradizendo-se sobre o mesmo dinheiro.
 *
 * O que este arquivo afirma:
 *
 *  1. **a rodada vence a fatura em atraso de qualquer empresa**, sem usuário e
 *     sem permissão, com ator `SISTEMA` na trilha;
 *  2. **o dia do vencimento ainda está em prazo**: vence só quem passou dele;
 *  3. **idempotente**: a segunda rodada do mesmo dia não produz transição;
 *  4. **só fatura `ABERTA` é tocada**: paga, cancelada e rascunho ficam onde
 *     estão;
 *  5. **a trilha traz valor anterior e valor novo** do status, na empresa certa;
 *  6. **a Central deixa de se contradizer**: depois da rodada, o rótulo é
 *     "Vencida" e o aviso de atraso saiu para a mesma fatura;
 *  7. **o vencimento não depende de prazo de aviso configurado** (D-347): sem
 *     prazo, nenhum e-mail sai, e a fatura vence do mesmo jeito;
 *  8. **isolamento entre empresas**: cada transição é gravada na empresa da
 *     própria fatura, e a Central de Alfa não vê a fatura de Beta;
 *  9. **o limite por rodada é rede, não paginação**: respeitado, e o resto
 *     sobra para a próxima.
 */
import { test, describe, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { cenarioDuasEmpresas, ctxComPapel, T0 } from '../ajuda/cenario.ts';
import { eventosDaEntidade } from '../ajuda/auditoria-bruta.ts';
import { definirEscritor } from '../../lib/log.ts';
import {
  definirPortaEmail,
  type Mensagem,
  type PortaEmail,
} from '../../lib/integracoes/email/index.ts';
import { LIMITE_FATURAS_POR_RODADA } from '../../lib/financeiro/alertas.ts';
import {
  LIMITE_VENCIMENTO_POR_RODADA,
  marcarVencidasPeloSistema,
} from '../../lib/financeiro/faturas.ts';
import { rodadaDeCobranca } from '../../lib/financeiro/rodada-cobranca.ts';
import { minhasFaturas } from '../../lib/central/faturas.ts';
import { minhasCobrancas } from '../../lib/central/cobrancas.ts';
import type { Banco } from '../../lib/db/driver.ts';

definirEscritor(() => {});

const HOJE = T0.toISOString().slice(0, 10);

/** Dia civil deslocado de `HOJE`. */
function dia(deslocamento: number): string {
  const partes = HOJE.split('-');
  const ano = Number(partes[0]);
  const mes = Number(partes[1]);
  const d = Number(partes[2]);
  return new Date(Date.UTC(ano, mes - 1, d + deslocamento)).toISOString().slice(0, 10);
}

type PortaFalsa = PortaEmail & {
  enviadas: Mensagem[];
  /**
   * O status de cada fatura **no instante do envio**, e não depois da rodada.
   *
   * É o único ponto de observação que distingue as duas ordens possíveis: lido
   * no fim, o status é `VENCIDA` de qualquer modo, e a asserção passaria mesmo
   * com o aviso saindo antes do vencimento — justamente o defeito que a tarefa
   * 5.17 conserta.
   */
  statusAoEnviar: Record<string, string>;
};

/**
 * Porta de e-mail que registra o que recebeu. `db` é opcional porque só o
 * teste de ordem precisa espiar o banco no momento do envio.
 */
function portaFalsa(db?: Banco): PortaFalsa {
  let sequencia = 0;
  const porta: PortaFalsa = {
    adaptador: 'falso',
    realizaOperacaoReal: false,
    enviadas: [],
    statusAoEnviar: {},
    async enviar(mensagem) {
      porta.enviadas.push(mensagem);
      if (db) {
        for (const linha of db.query<{ id: string; status: string }>(
          'SELECT id, status FROM invoices',
          [],
        )) {
          porta.statusAoEnviar[linha.id] = linha.status;
        }
      }
      sequencia += 1;
      return {
        id: `env_${sequencia}`,
        adaptador: 'falso',
        enviadoEm: T0.toISOString(),
        repetido: false,
      };
    },
  };
  definirPortaEmail(porta);
  return porta;
}

afterEach(() => {
  definirPortaEmail(null);
  delete process.env.COBRANCA_ALERTA_DIAS_ANTES;
  delete process.env.COBRANCA_ALERTA_DIAS_DEPOIS;
  delete process.env.COBRANCA_ALERTA_NO_VENCIMENTO;
});

function semearContato(db: Banco, org: string, email: string): void {
  const iso = T0.toISOString();
  db.run(
    `INSERT INTO organization_contatos (id, organization_id, tipo, nome, email, criado_em, atualizado_em)
     VALUES (?, ?, 'FINANCEIRO', 'Contato financeiro', ?, ?, ?)`,
    [`ctt_${org}_fin`, org, email, iso, iso],
  );
}

/**
 * Semeia uma fatura pelo caminho que o esquema permite: rascunho, item e, se
 * pedido, abertura com o total conferido. O status final é parâmetro porque o
 * teste precisa de fatura paga e cancelada em atraso para provar que a rodada
 * não as toca.
 */
function semearFatura(
  db: Banco,
  dados: {
    id: string;
    org: string;
    vencimento: string;
    total?: number;
    status?: 'RASCUNHO' | 'ABERTA' | 'PAGA' | 'CANCELADA';
    competencia?: string;
  },
): void {
  const iso = T0.toISOString();
  const total = dados.total ?? 150_00;
  const status = dados.status ?? 'ABERTA';
  // O gatilho de `invoices` recusa transição cujo `status_em` não avança: cada
  // passo da semeadura ganha o seu instante, um segundo adiante do anterior.
  let passo = 0;
  const proximo = () => new Date(T0.getTime() + (passo += 1000)).toISOString();
  db.run(
    `INSERT INTO invoices (id, organization_id, numero, competencia, status, status_em,
                           vencimento_em, valor_total_centavos, valor_pago_centavos,
                           criado_em, atualizado_em)
     VALUES (?, ?, ?, ?, 'RASCUNHO', ?, ?, 0, 0, ?, ?)`,
    [
      dados.id,
      dados.org,
      `NF-${dados.id}`,
      dados.competencia ?? '2026-11',
      iso,
      dados.vencimento,
      iso,
      iso,
    ],
  );
  db.run(
    `INSERT INTO invoice_itens (id, organization_id, invoice_id, ordem, descricao,
                                tipo_receita, quantidade, valor_unitario_centavos, criado_em)
     VALUES (?, ?, ?, 1, 'Mensalidade', 'MENSALIDADE', 1, ?, ?)`,
    [`${dados.id}_i1`, dados.org, dados.id, total, iso],
  );
  if (status === 'RASCUNHO') return;

  db.run(
    `UPDATE invoices SET status = 'ABERTA', status_em = ?, aberta_em = ?,
            valor_total_centavos = ?, atualizado_em = ? WHERE id = ?`,
    [proximo(), iso, total, iso, dados.id],
  );
  if (status === 'PAGA') {
    // O banco exige que `valor_pago_centavos` seja a soma dos pagamentos que
    // abatem: a fatura quitada precisa do pagamento recebido correspondente.
    db.run(
      `INSERT INTO payments (id, organization_id, invoice_id, status, valor_centavos, meio,
                             origem, justificativa, registrado_por_user_id, recebido_em,
                             criado_em, atualizado_em)
       VALUES (?, ?, ?, 'RECEBIDO', ?, 'TRANSFERENCIA', 'MANUAL',
               'Semeadura do teste da tarefa 5.17', 'usr_f', ?, ?, ?)`,
      [`${dados.id}_p1`, dados.org, dados.id, total, iso, iso, iso],
    );
    db.run(
      `UPDATE invoices SET status = 'PAGA', status_em = ?, pago_em = ?,
              valor_pago_centavos = ?, atualizado_em = ? WHERE id = ?`,
      [proximo(), iso, total, iso, dados.id],
    );
  }
  if (status === 'CANCELADA') {
    db.run(
      `UPDATE invoices SET status = 'CANCELADA', status_em = ?, cancelado_em = ?,
              cancelamento_motivo = 'Semeadura do teste da tarefa 5.17',
              atualizado_em = ? WHERE id = ?`,
      [proximo(), iso, iso, dados.id],
    );
  }
}

function statusNoBanco(db: Banco, id: string): string {
  const linha = db.one<{ status: string }>('SELECT status FROM invoices WHERE id = ?', [id]);
  if (!linha) throw new Error(`fatura ausente: ${id}`);
  return linha.status;
}

describe('rodada de vencimento de faturas (sistema)', () => {
  test('vence a fatura em atraso de qualquer empresa, sem usuário nem permissão', () => {
    const c = cenarioDuasEmpresas();
    semearFatura(c.db, { id: 'inv_a1', org: 'org_a', vencimento: dia(-1) });
    semearFatura(c.db, { id: 'inv_b1', org: 'org_b', vencimento: dia(-10) });

    const resumo = marcarVencidasPeloSistema(c.db, { agora: T0 });

    assert.equal(resumo.recusadas, 0);
    assert.deepEqual([...resumo.vencidas].sort(), ['inv_a1', 'inv_b1']);
    assert.equal(statusNoBanco(c.db, 'inv_a1'), 'VENCIDA');
    assert.equal(statusNoBanco(c.db, 'inv_b1'), 'VENCIDA');
  });

  test('o dia do vencimento ainda está em prazo', () => {
    const c = cenarioDuasEmpresas();
    semearFatura(c.db, { id: 'inv_hoje', org: 'org_a', vencimento: HOJE });
    semearFatura(c.db, { id: 'inv_amanha', org: 'org_a', vencimento: dia(1) });

    const resumo = marcarVencidasPeloSistema(c.db, { agora: T0 });

    assert.deepEqual(resumo.vencidas, []);
    assert.equal(statusNoBanco(c.db, 'inv_hoje'), 'ABERTA');
    assert.equal(statusNoBanco(c.db, 'inv_amanha'), 'ABERTA');
  });

  test('a segunda rodada do mesmo dia não produz transição nenhuma', () => {
    const c = cenarioDuasEmpresas();
    semearFatura(c.db, { id: 'inv_a1', org: 'org_a', vencimento: dia(-3) });

    const primeira = marcarVencidasPeloSistema(c.db, { agora: T0 });
    const segunda = marcarVencidasPeloSistema(c.db, { agora: T0 });

    assert.deepEqual(primeira.vencidas, ['inv_a1']);
    assert.deepEqual(segunda.vencidas, []);
    assert.equal(segunda.recusadas, 0);
    const trilha = eventosDaEntidade(c.db, 'invoices', 'inv_a1').filter(
      (evento) => evento.acao === 'fatura.status.alterado',
    );
    assert.equal(trilha.length, 1, 'rodada repetida não pode duplicar a trilha');
  });

  test('fatura paga, cancelada ou em rascunho não é tocada mesmo em atraso', () => {
    const c = cenarioDuasEmpresas();
    semearFatura(c.db, { id: 'inv_paga', org: 'org_a', vencimento: dia(-5), status: 'PAGA' });
    semearFatura(c.db, {
      id: 'inv_cancelada',
      org: 'org_a',
      vencimento: dia(-5),
      status: 'CANCELADA',
    });
    semearFatura(c.db, {
      id: 'inv_rascunho',
      org: 'org_a',
      vencimento: dia(-5),
      status: 'RASCUNHO',
    });

    const resumo = marcarVencidasPeloSistema(c.db, { agora: T0 });

    assert.deepEqual(resumo.vencidas, []);
    assert.equal(resumo.recusadas, 0);
    assert.equal(statusNoBanco(c.db, 'inv_paga'), 'PAGA');
    assert.equal(statusNoBanco(c.db, 'inv_cancelada'), 'CANCELADA');
    assert.equal(statusNoBanco(c.db, 'inv_rascunho'), 'RASCUNHO');
  });

  test('a trilha traz autor SISTEMA, origem SISTEMA e o status antes e depois', () => {
    const c = cenarioDuasEmpresas();
    semearFatura(c.db, { id: 'inv_a1', org: 'org_a', vencimento: dia(-2) });

    marcarVencidasPeloSistema(c.db, { agora: T0 });

    const trilha = eventosDaEntidade(c.db, 'invoices', 'inv_a1').filter(
      (evento) => evento.acao === 'fatura.status.alterado' && evento.campo === 'status',
    );
    assert.equal(trilha.length, 1);
    const evento = trilha[0];
    assert.equal(evento?.ator_tipo, 'SISTEMA');
    assert.equal(evento?.origem_area, 'SISTEMA');
    assert.equal(evento?.ator_user_id, null);
    assert.equal(evento?.organization_id, 'org_a');
    assert.equal(evento?.valor_anterior, 'ABERTA');
    assert.equal(evento?.valor_novo, 'VENCIDA');
  });

  test('a transição é gravada na empresa da própria fatura', () => {
    const c = cenarioDuasEmpresas();
    semearFatura(c.db, { id: 'inv_a1', org: 'org_a', vencimento: dia(-1) });
    semearFatura(c.db, { id: 'inv_b1', org: 'org_b', vencimento: dia(-1) });

    marcarVencidasPeloSistema(c.db, { agora: T0 });

    const daAlfa = eventosDaEntidade(c.db, 'invoices', 'inv_a1');
    const daBeta = eventosDaEntidade(c.db, 'invoices', 'inv_b1');
    assert.ok(daAlfa.length > 0 && daBeta.length > 0);
    assert.ok(
      daAlfa.every((evento) => evento.organization_id === 'org_a'),
      'nenhum evento de Alfa pode ser gravado em outra empresa',
    );
    assert.ok(daBeta.every((evento) => evento.organization_id === 'org_b'));
  });

  test('o limite por rodada é respeitado e o resto sobra para a próxima', () => {
    const c = cenarioDuasEmpresas();
    semearFatura(c.db, { id: 'inv_1', org: 'org_a', vencimento: dia(-9) });
    semearFatura(c.db, { id: 'inv_2', org: 'org_a', vencimento: dia(-8) });
    semearFatura(c.db, { id: 'inv_3', org: 'org_b', vencimento: dia(-7) });

    const primeira = marcarVencidasPeloSistema(c.db, { agora: T0, limite: 2 });
    assert.deepEqual(primeira.vencidas, ['inv_1', 'inv_2'], 'a mais antiga vence primeiro');
    assert.equal(statusNoBanco(c.db, 'inv_3'), 'ABERTA');

    const segunda = marcarVencidasPeloSistema(c.db, { agora: T0, limite: 2 });
    assert.deepEqual(segunda.vencidas, ['inv_3']);
  });
});

describe('rodada de cobrança (vencimento + avisos)', () => {
  test('depois da rodada, a Central diz "Vencida" para a fatura avisada em atraso', async () => {
    const c = cenarioDuasEmpresas();
    semearContato(c.db, 'org_a', 'financeiro@alfa.test');
    semearFatura(c.db, { id: 'inv_a1', org: 'org_a', vencimento: dia(-3) });
    const porta = portaFalsa();
    process.env.COBRANCA_ALERTA_DIAS_DEPOIS = '3';

    const resumo = await rodadaDeCobranca(c.db, { agora: T0 });

    assert.deepEqual(resumo.vencimento.vencidas, ['inv_a1']);
    assert.equal(resumo.avisos.enviados, 1, 'o marco de atraso tem de sair na mesma rodada');
    assert.equal(porta.enviadas.length, 1);

    const ctxCliente = ctxComPapel(c.db, 'CLIENTE_FINANCEIRO', 'org_a', { sufixo: 'rc_a' });
    const naCentral = minhasFaturas(c.db, ctxCliente);
    const fatura = naCentral.find((linha) => linha.id === 'inv_a1');
    assert.equal(fatura?.status, 'VENCIDA');
    assert.equal(
      fatura?.statusRotulo,
      'Vencida',
      'a tela não pode dizer "Aberta" sobre a fatura cujo e-mail diz "em atraso"',
    );
    const avisos = minhasCobrancas(c.db, ctxCliente).porFatura.inv_a1?.avisos ?? [];
    assert.equal(avisos.length, 1);
  });

  test('sem prazo de aviso configurado, a fatura vence e nenhum e-mail sai', async () => {
    const c = cenarioDuasEmpresas();
    semearContato(c.db, 'org_a', 'financeiro@alfa.test');
    semearFatura(c.db, { id: 'inv_a1', org: 'org_a', vencimento: dia(-4) });
    const porta = portaFalsa();

    const resumo = await rodadaDeCobranca(c.db, { agora: T0 });

    assert.deepEqual(resumo.vencimento.vencidas, ['inv_a1']);
    assert.equal(resumo.avisos.enviados, 0, 'a plataforma não inventa política de cobrança');
    assert.equal(porta.enviadas.length, 0);
    assert.equal(statusNoBanco(c.db, 'inv_a1'), 'VENCIDA');
  });

  test('a Central de Alfa não vê a fatura vencida de Beta', async () => {
    const c = cenarioDuasEmpresas();
    semearContato(c.db, 'org_a', 'financeiro@alfa.test');
    semearContato(c.db, 'org_b', 'financeiro@beta.test');
    semearFatura(c.db, { id: 'inv_a1', org: 'org_a', vencimento: dia(-2) });
    semearFatura(c.db, { id: 'inv_b1', org: 'org_b', vencimento: dia(-2) });
    portaFalsa();
    process.env.COBRANCA_ALERTA_DIAS_DEPOIS = '2';

    await rodadaDeCobranca(c.db, { agora: T0 });

    const daAlfa = minhasFaturas(
      c.db,
      ctxComPapel(c.db, 'CLIENTE_FINANCEIRO', 'org_a', { sufixo: 'iso_a' }),
    );
    assert.deepEqual(
      daAlfa.map((linha) => linha.id),
      ['inv_a1'],
    );
    const daBeta = minhasFaturas(
      c.db,
      ctxComPapel(c.db, 'CLIENTE_FINANCEIRO', 'org_b', { sufixo: 'iso_b' }),
    );
    assert.deepEqual(
      daBeta.map((linha) => linha.id),
      ['inv_b1'],
    );
  });

  test('a rodada vence antes de avisar: o aviso de atraso nunca sai de fatura ABERTA', async () => {
    const c = cenarioDuasEmpresas();
    semearContato(c.db, 'org_a', 'financeiro@alfa.test');
    semearFatura(c.db, { id: 'inv_a1', org: 'org_a', vencimento: dia(-1) });
    const porta = portaFalsa(c.db);
    process.env.COBRANCA_ALERTA_DIAS_DEPOIS = '1';

    await rodadaDeCobranca(c.db, { agora: T0 });

    assert.equal(porta.enviadas.length, 1);
    assert.equal(
      porta.statusAoEnviar.inv_a1,
      'VENCIDA',
      'inverter os dois passos da rodada reintroduz o defeito da 5.17: ' +
        'e-mail dizendo "em atraso" e tela dizendo "Aberta"',
    );
  });

  test('o teto do vencimento não pode ser menor que o teto dos avisos', () => {
    // Os dois conjuntos são ordenados por vencimento, e o do vencimento é
    // subconjunto do dos avisos. Teto menor aqui deixaria a cauda ser avisada
    // "em atraso" com a fatura ainda `ABERTA` — a contradição de volta, só
    // depois da quingentésima fatura.
    assert.ok(
      LIMITE_VENCIMENTO_POR_RODADA >= LIMITE_FATURAS_POR_RODADA,
      `teto do vencimento (${LIMITE_VENCIMENTO_POR_RODADA}) menor que o dos ` +
        `avisos (${LIMITE_FATURAS_POR_RODADA})`,
    );
  });
});
