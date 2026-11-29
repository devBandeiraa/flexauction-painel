/**
 * Avisos de cobrança antes e depois do vencimento, e em falha de cobrança
 * (tarefa 5.8; seções 5.5, 6.10 e 8).
 *
 * O que este arquivo afirma:
 *
 *  1. **sem prazo configurado, nenhum aviso de calendário sai.** É o estado de
 *     hoje: quantos dias antes a Flex avisa é decisão humana, e a plataforma
 *     não inventa um;
 *  2. **a faixa certa dispara o aviso certo**, e um só por rodada: rotina
 *     atrasada não despeja os avisos de 5, 3 e 1 dia na mesma caixa;
 *  3. **o mesmo marco não é avisado duas vezes**, nem com dez rodadas no mesmo
 *     dia — a trava é o índice único, não um `if`;
 *  4. **falha de cobrança avisa**, com a tentativa como marco, e a mensagem
 *     **não** repassa o que o gateway disse (D-345);
 *  5. **o destinatário é o contato de cobrança**, na ordem financeiro,
 *     administrativo, representante legal — e, sem nenhum, nada é enviado para
 *     endereço adivinhado;
 *  6. **o valor avisado é o saldo**, não o total: fatura paga pela metade
 *     avisada com o valor cheio faria pagar duas vezes;
 *  7. **envio recusado não deixa marco gravado**: a próxima rodada tenta de
 *     novo em vez de considerar avisado quem não recebeu nada;
 *  8. **auditoria na mesma transação** da linha do aviso, com autor `SISTEMA`;
 *  9. **isolamento entre empresas**: o aviso de Beta não aparece na Central de
 *     Alfa, e a rodada manda cada aviso ao contato da sua empresa.
 */
import { test, describe, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { cenarioDuasEmpresas, ctxComPapel, T0, type Cenario } from '../ajuda/cenario.ts';
import { eventosDaEntidade } from '../ajuda/auditoria-bruta.ts';
import { definirEscritor } from '../../lib/log.ts';
import {
  definirPortaEmail,
  type Mensagem,
  type PortaEmail,
} from '../../lib/integracoes/email/index.ts';
import {
  alertarFalhaDeCobranca,
  alertasDevidosDaFatura,
  destinatarioDeCobranca,
  diasEntreDatasCivis,
  enviarAlertasDeCobranca,
} from '../../lib/financeiro/alertas.ts';
import { textoDoAviso } from '../../lib/financeiro/mensagens-alerta.ts';
import { minhasCobrancas } from '../../lib/central/cobrancas.ts';
import type { Banco } from '../../lib/db/driver.ts';

definirEscritor(() => {});

/** Hoje, para toda conta deste arquivo. `T0` é o relógio dos cenários. */
const HOJE = T0.toISOString().slice(0, 10);

type PortaFalsa = PortaEmail & { enviadas: Mensagem[] };

/** Porta de e-mail que registra o que recebeu, ou recusa tudo. */
function portaFalsa(recusar = false): PortaFalsa {
  let sequencia = 0;
  const porChave = new Map<string, string>();
  const porta: PortaFalsa = {
    adaptador: 'falso',
    realizaOperacaoReal: false,
    enviadas: [],
    async enviar(mensagem) {
      if (recusar) throw new Error('fornecedor de e-mail fora do ar');
      porta.enviadas.push(mensagem);
      const chave = mensagem.chaveIdempotencia;
      if (chave && porChave.has(chave)) {
        return {
          id: porChave.get(chave) as string,
          adaptador: 'falso',
          enviadoEm: T0.toISOString(),
          repetido: true,
        };
      }
      sequencia += 1;
      const id = `env_${sequencia}`;
      if (chave) porChave.set(chave, id);
      return { id, adaptador: 'falso', enviadoEm: T0.toISOString(), repetido: false };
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

function prazos(antes: string, depois = '', noVencimento = false): void {
  process.env.COBRANCA_ALERTA_DIAS_ANTES = antes;
  process.env.COBRANCA_ALERTA_DIAS_DEPOIS = depois;
  process.env.COBRANCA_ALERTA_NO_VENCIMENTO = noVencimento ? '1' : '0';
}

/** Contato de cobrança da empresa. */
function semearContato(
  db: Banco,
  org: string,
  tipo: string,
  email: string | null,
  sufixo = '',
): void {
  const iso = T0.toISOString();
  db.run(
    `INSERT INTO organization_contatos (id, organization_id, tipo, nome, email, criado_em, atualizado_em)
     VALUES (?, ?, ?, ?, ?, ?, ?)`,
    [`ctt_${org}_${tipo}${sufixo}`, org, tipo, `Contato ${tipo}`, email, iso, iso],
  );
}

/**
 * Semeia uma fatura ABERTA pelo caminho que o esquema permite: rascunho, item,
 * abertura com o total conferido. `vencimento` é data civil.
 */
function semearFatura(
  db: Banco,
  dados: { id: string; org: string; vencimento: string; total: number; pago?: number },
): void {
  const iso = T0.toISOString();
  let passo = 0;
  const proximo = () => new Date(T0.getTime() + (passo += 1000)).toISOString();
  db.run(
    `INSERT INTO invoices (id, organization_id, numero, competencia, status, status_em,
                           vencimento_em, valor_total_centavos, valor_pago_centavos,
                           criado_em, atualizado_em)
     VALUES (?, ?, ?, '2026-03', 'RASCUNHO', ?, ?, 0, 0, ?, ?)`,
    [dados.id, dados.org, `NF-${dados.id}`, iso, dados.vencimento, iso, iso],
  );
  db.run(
    `INSERT INTO invoice_itens (id, organization_id, invoice_id, ordem, descricao,
                                tipo_receita, quantidade, valor_unitario_centavos, criado_em)
     VALUES (?, ?, ?, 1, 'Mensalidade', 'MENSALIDADE', 1, ?, ?)`,
    [`${dados.id}_i1`, dados.org, dados.id, dados.total, iso],
  );
  db.run(
    `UPDATE invoices SET status = 'ABERTA', status_em = ?, aberta_em = ?,
            valor_total_centavos = ?, atualizado_em = ? WHERE id = ?`,
    [proximo(), iso, dados.total, iso, dados.id],
  );
  if (dados.pago) {
    db.run(
      `INSERT INTO payments (id, organization_id, invoice_id, status, valor_centavos, meio,
                             origem, justificativa, registrado_por_user_id, recebido_em,
                             criado_em, atualizado_em)
       VALUES (?, ?, ?, 'PARCIAL', ?, 'TRANSFERENCIA', 'MANUAL',
               'Semeadura do teste da tarefa 5.8', 'usr_f', ?, ?, ?)`,
      [`${dados.id}_p1`, dados.org, dados.id, dados.pago, iso, iso, iso],
    );
    db.run('UPDATE invoices SET valor_pago_centavos = ?, atualizado_em = ? WHERE id = ?', [
      dados.pago,
      iso,
      dados.id,
    ]);
  }
}

/** Dia civil deslocado de `HOJE`. */
function dia(deslocamento: number): string {
  const partes = HOJE.split('-');
  const ano = Number(partes[0]);
  const mes = Number(partes[1]);
  const d = Number(partes[2]);
  return new Date(Date.UTC(ano, mes - 1, d + deslocamento)).toISOString().slice(0, 10);
}

function alertasNoBanco(db: Banco, org?: string) {
  return db.query<{
    id: string;
    organization_id: string;
    invoice_id: string;
    tipo: string;
    marco: string;
    destinatarios: string;
    assunto: string;
    adaptador: string;
    envio_id: string;
    repetido: number;
  }>(
    org
      ? 'SELECT * FROM cobranca_alertas WHERE organization_id = ? ORDER BY criado_em, id'
      : 'SELECT * FROM cobranca_alertas ORDER BY criado_em, id',
    org ? [org] : [],
  );
}

/** Alfa com contato financeiro e uma fatura aberta vencendo em `deslocamento`. */
function cenarioComFatura(deslocamento: number, total = 150_00, pago?: number) {
  const c = cenarioDuasEmpresas();
  semearContato(c.db, 'org_a', 'FINANCEIRO', 'financeiro@alfa.test');
  semearFatura(c.db, {
    id: 'inv_a1',
    org: 'org_a',
    vencimento: dia(deslocamento),
    total,
    ...(pago ? { pago } : {}),
  });
  return c;
}

describe('a conta de dias', () => {
  test('é em dias civis, sem fuso, e recusa texto que não é data', () => {
    assert.equal(diasEntreDatasCivis('2026-03-10', '2026-03-15'), 5);
    assert.equal(diasEntreDatasCivis('2026-03-15', '2026-03-10'), -5);
    assert.equal(diasEntreDatasCivis('2026-03-10', '2026-03-10'), 0);
    // Virada de mês e de ano contam certo.
    assert.equal(diasEntreDatasCivis('2026-02-26', '2026-03-01'), 3);
    assert.equal(diasEntreDatasCivis('2026-12-30', '2027-01-02'), 3);
    assert.equal(diasEntreDatasCivis('ontem', '2026-03-10'), null);
  });
});

describe('quais avisos são devidos', () => {
  const vazio = { diasAntes: [], diasDepois: [], noVencimento: false };
  const fatura = { id: 'inv_1', organizationId: 'org_a', vencimentoEm: '2026-03-20' };

  test('sem prazo configurado, nenhum aviso de calendário é devido', () => {
    for (const hoje of ['2026-03-01', '2026-03-19', '2026-03-20', '2026-04-30']) {
      assert.deepEqual(alertasDevidosDaFatura(fatura, hoje, vazio), []);
    }
  });

  test('o aviso de antes do vencimento sai no marco alcançado, e um só', () => {
    const p = { diasAntes: [5, 1], diasDepois: [], noVencimento: false };
    // Longe ainda: nada.
    assert.deepEqual(alertasDevidosDaFatura(fatura, '2026-03-14', p), []);
    const base = { invoiceId: 'inv_1', organizationId: 'org_a' };
    // Exatamente cinco dias: o marco de 5.
    assert.deepEqual(alertasDevidosDaFatura(fatura, '2026-03-15', p), [
      { ...base, tipo: 'ANTES_VENCIMENTO', marco: 'D-5', dias: 5 },
    ]);
    // Três dias: continua o marco de 5 — é o que já foi alcançado, e o cliente
    // não recebe dois e-mails por causa de uma rodada atrasada.
    assert.deepEqual(alertasDevidosDaFatura(fatura, '2026-03-17', p), [
      { ...base, tipo: 'ANTES_VENCIMENTO', marco: 'D-5', dias: 3 },
    ]);
    // Um dia: o marco de 1.
    assert.deepEqual(alertasDevidosDaFatura(fatura, '2026-03-19', p), [
      { ...base, tipo: 'ANTES_VENCIMENTO', marco: 'D-1', dias: 1 },
    ]);
  });

  test('no dia do vencimento só sai aviso se o dia estiver ligado', () => {
    const desligado = { diasAntes: [5], diasDepois: [3], noVencimento: false };
    assert.deepEqual(alertasDevidosDaFatura(fatura, '2026-03-20', desligado), []);
    const ligado = { ...desligado, noVencimento: true };
    assert.deepEqual(alertasDevidosDaFatura(fatura, '2026-03-20', ligado), [
      { invoiceId: 'inv_1', organizationId: 'org_a', tipo: 'NO_VENCIMENTO', marco: 'D0', dias: 0 },
    ]);
  });

  test('depois do vencimento, o marco é o maior atraso já alcançado', () => {
    const p = { diasAntes: [], diasDepois: [15, 3], noVencimento: false };
    assert.deepEqual(alertasDevidosDaFatura(fatura, '2026-03-22', p), []);
    const base = { invoiceId: 'inv_1', organizationId: 'org_a', tipo: 'APOS_VENCIMENTO' };
    assert.deepEqual(alertasDevidosDaFatura(fatura, '2026-03-23', p), [
      { ...base, marco: 'D+3', dias: 3 },
    ]);
    assert.deepEqual(alertasDevidosDaFatura(fatura, '2026-04-04', p), [
      { ...base, marco: 'D+15', dias: 15 },
    ]);
  });
});

describe('o texto do aviso', () => {
  const fatura = {
    numero: 'NF-7',
    competencia: '2026-03',
    vencimentoEm: '2026-03-20',
    saldoCentavos: 120_00,
  };

  test('diz o saldo, a competência e o vencimento, em português', () => {
    const antes = textoDoAviso('ANTES_VENCIMENTO', fatura, 3);
    assert.match(antes.assunto, /NF-7 vence em 3 dias/);
    assert.match(antes.texto, /20\/03\/2026/);
    assert.match(antes.texto, /R\$ 120,00/);
    // Um dia é singular: "vence em 1 dias" é desleixo visível ao cliente.
    assert.match(textoDoAviso('ANTES_VENCIMENTO', fatura, 1).assunto, /vence em 1 dia$/);
  });

  test('o aviso de falha não promete consequência nem repassa o gateway', () => {
    const falha = textoDoAviso('FALHA_COBRANCA', fatura);
    assert.match(falha.texto, /Nada foi debitado/);
    assert.match(falha.texto, /cartão/i);
    // Nenhuma ameaça: suspensão e juros dependem da política da tarefa 5.14.
    assert.doesNotMatch(falha.texto, /suspens|juros|multa|cancelamento/i);
  });

  test('o aviso de atraso cobra sem ameaçar', () => {
    const atraso = textoDoAviso('APOS_VENCIMENTO', fatura, 10);
    assert.match(atraso.texto, /em atraso|segue em aberto/i);
    assert.doesNotMatch(atraso.texto, /suspens|bloqueio|juros|multa/i);
  });
});

describe('a rodada de avisos', () => {
  test('sem prazo configurado não manda nada, nem toca o banco', async () => {
    const c = cenarioComFatura(-30);
    const porta = portaFalsa();
    prazos('', '');
    const resumo = await enviarAlertasDeCobranca(c.db, { agora: T0 });
    assert.deepEqual(resumo, { enviados: 0, repetidos: 0, semDestinatario: 0, falhas: 0 });
    assert.equal(porta.enviadas.length, 0);
    assert.equal(alertasNoBanco(c.db).length, 0);
  });

  test('manda o aviso devido, grava o marco e audita como SISTEMA', async () => {
    const c = cenarioComFatura(3);
    const porta = portaFalsa();
    prazos('5,1', '');

    const resumo = await enviarAlertasDeCobranca(c.db, { agora: T0 });
    assert.equal(resumo.enviados, 1);
    assert.equal(porta.enviadas.length, 1);
    const [mensagem] = porta.enviadas;
    assert.ok(mensagem);
    assert.equal(mensagem.etiqueta, 'cobranca.alerta.antes_vencimento');
    assert.deepEqual(mensagem.para, {
      email: 'financeiro@alfa.test',
      nome: 'Contato FINANCEIRO',
    });

    const [linha] = alertasNoBanco(c.db);
    assert.ok(linha);
    assert.equal(linha.tipo, 'ANTES_VENCIMENTO');
    assert.equal(linha.marco, 'D-5');
    assert.equal(linha.destinatarios, 'financeiro@alfa.test');
    assert.equal(linha.adaptador, 'falso');
    assert.equal(linha.envio_id, 'env_1');
    assert.equal(linha.repetido, 0);

    const eventos = eventosDaEntidade(c.db, 'cobranca_alertas', linha.id);
    const acoes = eventos.map((e) => e.acao);
    assert.ok(acoes.includes('cobranca.alerta.reservado'));
    assert.ok(acoes.includes('cobranca.alerta.enviado'));
    for (const evento of eventos) {
      assert.equal(evento.ator_tipo, 'SISTEMA');
      assert.equal(evento.organization_id, 'org_a');
    }
  });

  test('o mesmo marco não sai duas vezes, nem em dez rodadas', async () => {
    const c = cenarioComFatura(3);
    const porta = portaFalsa();
    prazos('5', '');

    const primeira = await enviarAlertasDeCobranca(c.db, { agora: T0 });
    assert.equal(primeira.enviados, 1);
    for (let i = 0; i < 9; i += 1) {
      const outra = await enviarAlertasDeCobranca(c.db, { agora: T0 });
      assert.equal(outra.enviados, 0);
      assert.equal(outra.repetidos, 1);
    }
    assert.equal(porta.enviadas.length, 1);
    assert.equal(alertasNoBanco(c.db).length, 1);
  });

  test('marco novo da mesma fatura sai, e o anterior continua gravado', async () => {
    const c = cenarioComFatura(3);
    const porta = portaFalsa();
    prazos('5,1', '');
    await enviarAlertasDeCobranca(c.db, { agora: T0 });
    // Dois dias depois, o marco de 1 dia é alcançado.
    const depois = new Date(T0.getTime() + 2 * 86_400_000);
    const segunda = await enviarAlertasDeCobranca(c.db, { agora: depois });
    assert.equal(segunda.enviados, 1);
    assert.deepEqual(
      alertasNoBanco(c.db).map((l) => l.marco),
      ['D-5', 'D-1'],
    );
    assert.equal(porta.enviadas.length, 2);
  });

  test('o valor avisado é o saldo, não o total da fatura', async () => {
    const c = cenarioComFatura(3, 150_00, 50_00);
    const porta = portaFalsa();
    prazos('5', '');
    await enviarAlertasDeCobranca(c.db, { agora: T0 });
    const [mensagem] = porta.enviadas;
    assert.ok(mensagem);
    assert.match(mensagem.texto, /R\$ 100,00/);
    assert.doesNotMatch(mensagem.texto, /R\$ 150,00/);
  });

  test('fatura quitada não recebe aviso de atraso', async () => {
    const c = cenarioComFatura(-10);
    const porta = portaFalsa();
    prazos('', '3');
    // Quita a fatura pelo caminho que o esquema permite: o pagamento que abate
    // primeiro (o gatilho confere a soma contra `payments`), e só então a
    // transição com `status`, `status_em` e `pago_em`. UPDATE parcial é
    // recusado pelo banco — a regra funcionando.
    const iso = T0.toISOString();
    c.db.run(
      `INSERT INTO payments (id, organization_id, invoice_id, status, valor_centavos, meio,
                             origem, justificativa, registrado_por_user_id, recebido_em,
                             criado_em, atualizado_em)
       VALUES ('pay_quita', 'org_a', 'inv_a1', 'RECEBIDO',
               (SELECT valor_total_centavos FROM invoices WHERE id = 'inv_a1'),
               'TRANSFERENCIA', 'MANUAL', 'Quitação semeada no teste da 5.8',
               'usr_f', ?, ?, ?)`,
      [iso, iso, iso],
    );
    c.db.run(
      `UPDATE invoices
          SET valor_pago_centavos = valor_total_centavos, status = 'PAGA',
              status_em = ?, pago_em = ?, atualizado_em = ?
        WHERE id = 'inv_a1'`,
      [new Date(T0.getTime() + 60_000).toISOString(), iso, iso],
    );
    const resumo = await enviarAlertasDeCobranca(c.db, { agora: T0 });
    assert.deepEqual(resumo, { enviados: 0, repetidos: 0, semDestinatario: 0, falhas: 0 });
    assert.equal(porta.enviadas.length, 0);
  });

  test('envio recusado não deixa marco: a próxima rodada tenta de novo', async () => {
    const c = cenarioComFatura(3);
    const recusa = portaFalsa(true);
    prazos('5', '');
    const falhou = await enviarAlertasDeCobranca(c.db, { agora: T0 });
    assert.equal(falhou.falhas, 1);
    assert.equal(falhou.enviados, 0);
    assert.equal(alertasNoBanco(c.db).length, 0, 'marco não pode sobrar gravado');
    assert.equal(recusa.enviadas.length, 0);

    // Fornecedor de volta: o aviso sai.
    const boa = portaFalsa();
    const agora = await enviarAlertasDeCobranca(c.db, { agora: T0 });
    assert.equal(agora.enviados, 1);
    assert.equal(boa.enviadas.length, 1);
  });

  test('empresa sem contato de cobrança não recebe aviso em endereço adivinhado', async () => {
    const c = cenarioDuasEmpresas();
    semearFatura(c.db, { id: 'inv_a1', org: 'org_a', vencimento: dia(3), total: 100_00 });
    const porta = portaFalsa();
    prazos('5', '');
    const resumo = await enviarAlertasDeCobranca(c.db, { agora: T0 });
    assert.equal(resumo.semDestinatario, 1);
    assert.equal(resumo.enviados, 0);
    assert.equal(porta.enviadas.length, 0);
    assert.equal(alertasNoBanco(c.db).length, 0);
  });
});

describe('o destinatário do aviso', () => {
  test('é o financeiro; na falta dele, o administrativo e o representante', () => {
    const c = cenarioDuasEmpresas();
    semearContato(c.db, 'org_a', 'REPRESENTANTE_LEGAL', 'legal@alfa.test');
    assert.equal(destinatarioDeCobranca(c.db, 'org_a')?.email, 'legal@alfa.test');
    semearContato(c.db, 'org_a', 'ADMINISTRATIVO', 'adm@alfa.test');
    assert.equal(destinatarioDeCobranca(c.db, 'org_a')?.email, 'adm@alfa.test');
    semearContato(c.db, 'org_a', 'FINANCEIRO', 'fin@alfa.test');
    assert.equal(destinatarioDeCobranca(c.db, 'org_a')?.email, 'fin@alfa.test');
  });

  test('contato com endereço implausível ou apagado não serve', () => {
    const c = cenarioDuasEmpresas();
    semearContato(c.db, 'org_a', 'FINANCEIRO', 'sem arroba');
    assert.equal(destinatarioDeCobranca(c.db, 'org_a'), null);
    semearContato(c.db, 'org_a', 'ADMINISTRATIVO', 'adm@alfa.test');
    c.db.run(
      "UPDATE organization_contatos SET excluido_em = ? WHERE id = 'ctt_org_a_ADMINISTRATIVO'",
      [T0.toISOString()],
    );
    assert.equal(destinatarioDeCobranca(c.db, 'org_a'), null);
  });

  test('cada empresa recebe no seu contato, e nunca no da outra', async () => {
    const c = cenarioDuasEmpresas();
    semearContato(c.db, 'org_a', 'FINANCEIRO', 'fin@alfa.test');
    semearContato(c.db, 'org_b', 'FINANCEIRO', 'fin@beta.test');
    semearFatura(c.db, { id: 'inv_a1', org: 'org_a', vencimento: dia(3), total: 100_00 });
    semearFatura(c.db, { id: 'inv_b1', org: 'org_b', vencimento: dia(3), total: 200_00 });
    const porta = portaFalsa();
    prazos('5', '');

    await enviarAlertasDeCobranca(c.db, { agora: T0 });
    assert.equal(porta.enviadas.length, 2);
    const paraDe = (sufixo: string) =>
      porta.enviadas.find((m) => JSON.stringify(m.para).includes(sufixo));
    assert.match(paraDe('alfa')?.texto ?? '', /R\$ 100,00/);
    assert.match(paraDe('beta')?.texto ?? '', /R\$ 200,00/);
    // Nenhum aviso de uma empresa ficou gravado na outra.
    assert.deepEqual(
      alertasNoBanco(c.db, 'org_a').map((l) => l.invoice_id),
      ['inv_a1'],
    );
    assert.deepEqual(
      alertasNoBanco(c.db, 'org_b').map((l) => l.invoice_id),
      ['inv_b1'],
    );
  });
});

describe('a reserva que ficou para trás (achado da revisão)', () => {
  /** A linha que a reserva deixa quando o processo morre antes de confirmar. */
  function semearReservaOrfa(c: Cenario, quandoISO: string): void {
    c.db.run(
      `INSERT INTO cobranca_alertas (
         id, organization_id, invoice_id, tipo, marco, destinatarios, assunto,
         etiqueta, adaptador, envio_id, repetido, enviado_em, criado_em
       ) VALUES ('cba_orfa', 'org_a', 'inv_a1', 'ANTES_VENCIMENTO', 'D-5',
                 'financeiro@alfa.test', 'Fatura vence em 3 dias',
                 'cobranca.alerta.antes_vencimento', 'reservado', 'reserva:cba_orfa',
                 0, ?, ?)`,
      [quandoISO, quandoISO],
    );
  }

  test('reserva não confirmada não aparece na Central como aviso enviado', async () => {
    const c = cenarioComFatura(3);
    semearReservaOrfa(c, T0.toISOString());
    const visao = minhasCobrancas(
      c.db,
      ctxComPapel(c.db, 'CLIENTE_FINANCEIRO', 'org_a', { sufixo: 'fin_orfa' }),
    );
    // A tela não pode dizer ao cliente que ele foi avisado sobre dinheiro
    // quando o e-mail não chegou a sair.
    assert.deepEqual(visao.porFatura.inv_a1?.avisos ?? [], []);
  });

  test('reserva velha é liberada e a próxima rodada avisa de verdade', async () => {
    const c = cenarioComFatura(3);
    const velha = new Date(T0.getTime() - 30 * 60_000).toISOString();
    semearReservaOrfa(c, velha);
    const porta = portaFalsa();
    prazos('5', '');

    const resumo = await enviarAlertasDeCobranca(c.db, { agora: T0 });
    assert.equal(resumo.enviados, 1, 'o marco preso por reserva morta tem de voltar');
    assert.equal(porta.enviadas.length, 1);
    const linhas = alertasNoBanco(c.db);
    assert.equal(linhas.length, 1);
    assert.equal(linhas[0]?.adaptador, 'falso');
  });

  test('reserva recente é respeitada: o envio em curso não vira segundo e-mail', async () => {
    const c = cenarioComFatura(3);
    semearReservaOrfa(c, new Date(T0.getTime() - 60_000).toISOString());
    const porta = portaFalsa();
    prazos('5', '');

    const resumo = await enviarAlertasDeCobranca(c.db, { agora: T0 });
    assert.equal(resumo.repetidos, 1);
    assert.equal(resumo.enviados, 0);
    assert.equal(porta.enviadas.length, 0);
  });
});

describe('o aviso de falha de cobrança', () => {
  test('sai sem prazo configurado, com a tentativa como marco', async () => {
    const c = cenarioComFatura(3);
    const porta = portaFalsa();
    prazos('', '');

    const r = await alertarFalhaDeCobranca(c.db, {
      organizationId: 'org_a',
      invoiceId: 'inv_a1',
      tentativaId: 'cbt_1',
      agora: T0,
    });
    assert.equal(r, 'enviado');
    const [linha] = alertasNoBanco(c.db);
    assert.ok(linha);
    assert.equal(linha.tipo, 'FALHA_COBRANCA');
    assert.equal(linha.marco, 'tentativa:cbt_1');
    const [mensagem] = porta.enviadas;
    assert.ok(mensagem);
    assert.match(mensagem.assunto, /Não conseguimos cobrar/);
  });

  test('duas falhas são dois avisos; a mesma tentativa, um só', async () => {
    const c = cenarioComFatura(3);
    const porta = portaFalsa();

    assert.equal(
      await alertarFalhaDeCobranca(c.db, {
        organizationId: 'org_a',
        invoiceId: 'inv_a1',
        tentativaId: 'cbt_1',
        agora: T0,
      }),
      'enviado',
    );
    assert.equal(
      await alertarFalhaDeCobranca(c.db, {
        organizationId: 'org_a',
        invoiceId: 'inv_a1',
        tentativaId: 'cbt_1',
        agora: T0,
      }),
      'repetido',
    );
    assert.equal(
      await alertarFalhaDeCobranca(c.db, {
        organizationId: 'org_a',
        invoiceId: 'inv_a1',
        tentativaId: 'cbt_2',
        agora: T0,
      }),
      'enviado',
    );
    assert.equal(porta.enviadas.length, 2);
    assert.equal(alertasNoBanco(c.db).length, 2);
  });

  test('fatura de outra empresa não é avisada, nem com o id na mão', async () => {
    const c = cenarioComFatura(3);
    semearContato(c.db, 'org_b', 'FINANCEIRO', 'fin@beta.test');
    const porta = portaFalsa();
    const r = await alertarFalhaDeCobranca(c.db, {
      organizationId: 'org_b',
      invoiceId: 'inv_a1',
      tentativaId: 'cbt_1',
      agora: T0,
    });
    assert.equal(r, 'fatura_inexistente');
    assert.equal(porta.enviadas.length, 0);
    assert.equal(alertasNoBanco(c.db).length, 0);
  });
});

describe('o histórico de avisos na Central', () => {
  test('a empresa vê os seus avisos, e não os da outra', async () => {
    const c = cenarioDuasEmpresas();
    semearContato(c.db, 'org_a', 'FINANCEIRO', 'fin@alfa.test');
    semearContato(c.db, 'org_b', 'FINANCEIRO', 'fin@beta.test');
    semearFatura(c.db, { id: 'inv_a1', org: 'org_a', vencimento: dia(3), total: 100_00 });
    semearFatura(c.db, { id: 'inv_b1', org: 'org_b', vencimento: dia(3), total: 200_00 });
    portaFalsa();
    prazos('5', '');
    await enviarAlertasDeCobranca(c.db, { agora: T0 });

    const alfa = minhasCobrancas(
      c.db,
      ctxComPapel(c.db, 'CLIENTE_FINANCEIRO', 'org_a', { sufixo: 'fin_a' }),
    );
    assert.deepEqual(Object.keys(alfa.porFatura), ['inv_a1']);
    const avisos = alfa.porFatura.inv_a1?.avisos ?? [];
    const [aviso] = avisos;
    assert.ok(aviso);
    assert.equal(avisos.length, 1);
    assert.equal(aviso.rotulo, 'Aviso de vencimento próximo');
    assert.equal(aviso.destinatario, 'fin@alfa.test');
    assert.ok(aviso.enviadoEm.length > 0);

    const beta = minhasCobrancas(
      c.db,
      ctxComPapel(c.db, 'CLIENTE_FINANCEIRO', 'org_b', { sufixo: 'fin_b' }),
    );
    assert.deepEqual(Object.keys(beta.porFatura), ['inv_b1']);
    const [avisoDeBeta] = beta.porFatura.inv_b1?.avisos ?? [];
    assert.ok(avisoDeBeta);
    assert.equal(avisoDeBeta.destinatario, 'fin@beta.test');
  });
});
