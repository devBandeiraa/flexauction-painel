/**
 * Webhook do gateway: assinatura, idempotência e reprocessamento (tarefa 5.6).
 *
 * O que este arquivo afirma:
 *
 *  1. **a assinatura é a credencial**: corpo sem assinatura, com assinatura
 *     errada, assinada com outro segredo, assinada fora da janela ou com o
 *     corpo alterado depois de assinado é recusado — e nada disso deixa linha
 *     em `gateway_eventos`, para que ninguém possa bloquear o evento verdadeiro
 *     escolhendo o `evento_id` antes dele;
 *  2. **idempotência**: o mesmo evento chegando duas, três e dez vezes registra
 *     **um** pagamento, **uma** tentativa e deixa a fatura paga uma vez só —
 *     que é o critério da seção 13 ("sem duplicidade por reenvio de webhook");
 *  3. **confirmação move dinheiro**: pagamento `GATEWAY` com o identificador do
 *     fornecedor, soma da fatura conferida, fatura `PAGA`, tentativa `SUCESSO`;
 *  4. **recusa e estorno**: tentativa `FALHA` com código, fatura de volta ao
 *     estado cobrável, estorno baixando a soma e levando a fatura a
 *     `ESTORNADA`, com reenvio do estorno sem efeito;
 *  5. **reprocessamento seguro**: evento que falhou ao aplicar fica `ERRO` e é
 *     retomado no reenvio, incrementando `tentativas`; evento aplicado ou
 *     ignorado nunca é retomado;
 *  6. **isolamento entre empresas**: a empresa vem da fatura encontrada pelo
 *     identificador do gateway, nunca do corpo — corpo que declare outra
 *     empresa não move nada dela;
 *  7. **auditoria na mesma transação**, com ator `SISTEMA`, valor anterior e
 *     valor novo; trilha quebrada desfaz o pagamento inteiro;
 *  8. **nada de dado de cartão**: evento que traga PAN em qualquer campo é
 *     recusado como ilegível.
 */
import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { cenarioDuasEmpresas, T0, type Cenario } from '../ajuda/cenario.ts';
import { comContratoVigente } from '../ajuda/contrato-ativo.ts';
import { bancoComTrilhaQuebrada } from '../ajuda/trilha.ts';
import { eventosDaEntidade } from '../ajuda/auditoria-bruta.ts';
import { criarArmazenamentoLocal } from '../../lib/integracoes/armazenamento/index.ts';
import { definirEscritor } from '../../lib/log.ts';
import {
  criarAssinaturaDoContrato,
  mudarStatusDaAssinatura,
} from '../../lib/financeiro/assinaturas.ts';
import { emitirFaturaDoCiclo } from '../../lib/financeiro/faturas.ts';
import {
  ACAO_WEBHOOK,
  DETALHES_WEBHOOK,
  receberEventoDoGateway,
} from '../../lib/financeiro/webhook.ts';
import {
  CABECALHO_ASSINATURA,
  CABECALHO_INSTANTE,
  criarPortaWebhookDev,
} from '../../lib/integracoes/pagamento/index.ts';
import {
  DadoSensivelDeCartaoError,
  validarEntradaDeCartao,
} from '../../lib/integracoes/pagamento/porta.ts';
import { assinarEventoDev } from '../../lib/integracoes/pagamento/webhook-dev.ts';
import type { EventoBruto } from '../../lib/integracoes/pagamento/webhook-porta.ts';

definirEscritor(() => {});

const armazenamento = criarArmazenamentoLocal({
  raiz: mkdtempSync(join(tmpdir(), 'flex-webhook-')),
});

const SEGREDO = 'segredo-de-teste-do-webhook';
const OUTRO_SEGREDO = 'segredo-de-outra-pessoa';
const ORIGEM = { area: 'API' as const, ip: '203.0.113.9', userAgent: 'gateway/teste' };

/** Instante em que o evento chega. Dentro da janela da porta. */
const AGORA = new Date(T0.getTime() + 3 * 60 * 60_000);
const PASSO = {
  ator: { tipo: 'USUARIO' as const, userId: 'usr_f', nome: 'Caio (Flex)', email: 'caio@flex.test' },
  origem: { area: 'PAINEL' as const, ip: '203.0.113.7', userAgent: 'teste' },
  agora: new Date(T0.getTime() + 60 * 60_000),
};

/**
 * A primeira linha de uma consulta, com a asserção de que ela existe.
 *
 * `noUncheckedIndexedAccess` está ligado, e é melhor assim: a asserção falha
 * com uma frase em vez de um `undefined` percorrendo o resto do teste.
 */
function primeiro<T>(linhas: readonly T[]): T {
  const linha = linhas[0];
  assert.ok(linha, 'esperava ao menos uma linha e não veio nenhuma');
  return linha;
}

function porta(opcoes?: { segredo?: string; agora?: Date }) {
  return criarPortaWebhookDev({
    segredo: opcoes?.segredo ?? SEGREDO,
    agora: () => opcoes?.agora ?? AGORA,
  });
}

type CorpoEvento = {
  id: string;
  tipo: string;
  cobranca_id: string;
  status: string;
  ocorrido_em?: string;
  valor_centavos?: number;
  meio?: string;
  moeda?: string;
  pagamento_id?: string;
  recusa_codigo?: string;
  recusa_motivo?: string;
  comprovante_referencia?: string;
  estorno_id?: string;
  [chave: string]: unknown;
};

/** Monta um evento assinado como o fornecedor assinaria. */
function eventoAssinado(
  corpo: CorpoEvento,
  opcoes?: { segredo?: string; instante?: Date },
): EventoBruto {
  const texto = JSON.stringify({ ocorrido_em: AGORA.toISOString(), ...corpo });
  const instante = (opcoes?.instante ?? AGORA).toISOString();
  return {
    corpo: texto,
    cabecalhos: assinarEventoDev(texto, instante, opcoes?.segredo ?? SEGREDO),
  };
}

function receber(c: Cenario, bruto: EventoBruto, opcoes?: { agora?: Date; segredo?: string }) {
  return receberEventoDoGateway(c.db, bruto, {
    origem: ORIGEM,
    agora: opcoes?.agora ?? AGORA,
    porta: porta({ segredo: opcoes?.segredo, agora: opcoes?.agora }),
  });
}

// ---------------------------------------------------------------------------
// Massa: uma fatura aberta, com a cobrança do gateway vinculada
// ---------------------------------------------------------------------------
type Massa = {
  c: Cenario;
  faturaId: string;
  numero: string;
  totalCentavos: number;
  cobrancaId: string;
};

/**
 * Fatura aberta pelo caminho real (contrato vigente → assinatura → ativação →
 * emissão) e o vínculo com a cobrança do gateway escrito direto na coluna.
 *
 * O vínculo é SQL de propósito: quem o escreve na vida real é o caminho de
 * cobrança da tarefa 5.7, que ainda não existe. O que esta tarefa precisa é de
 * uma fatura que **carrega** um identificador do fornecedor, e é isso que o
 * `UPDATE` produz.
 */
async function comFaturaAberta(
  organizacao = 'org_a',
  cobrancaId = 'chg_dev_alfa',
  cenario?: Cenario,
): Promise<Massa> {
  const c = cenario ?? cenarioDuasEmpresas();
  const { contratoId } = await comContratoVigente(c, armazenamento, { organizacao });
  const criada = criarAssinaturaDoContrato(c.db, c.ctxFlex, { contratoId, organizacao }, PASSO);
  assert.equal(criada.ok, true, JSON.stringify(criada));
  if (!criada.ok) throw new Error('inalcançável');

  const ativa = mudarStatusDaAssinatura(
    c.db,
    c.ctxFlex,
    { assinaturaId: criada.assinaturaId, para: 'ATIVA', organizacao },
    PASSO,
  );
  assert.equal(ativa.ok, true, JSON.stringify(ativa));

  const emitida = emitirFaturaDoCiclo(
    c.db,
    c.ctxFlex,
    { assinaturaId: criada.assinaturaId, organizacao },
    PASSO,
  );
  assert.equal(emitida.ok, true, JSON.stringify(emitida));
  if (!emitida.ok) throw new Error('inalcançável');

  c.db.run(`UPDATE invoices SET gateway_fatura_id = ? WHERE id = ?`, [
    cobrancaId,
    emitida.faturaId,
  ]);

  return {
    c,
    faturaId: emitida.faturaId,
    numero: emitida.numero,
    totalCentavos: emitida.totalCentavos,
    cobrancaId,
  };
}

/**
 * Em que estado cobrável a fatura fica depois de uma cobrança que não deu
 * certo. Calculado do vencimento da própria fatura, e não escrito à mão: o
 * vencimento sai do dia contratado, e um teste que fixasse "ABERTA" passaria ou
 * falharia conforme o dia do mês em que a suíte roda.
 */
function estadoCobravelEsperado(massa: Massa): 'ABERTA' | 'VENCIDA' {
  const linha = massa.c.db.one<{ vencimento_em: string }>(
    'SELECT vencimento_em FROM invoices WHERE id = ?',
    [massa.faturaId],
  );
  assert.ok(linha, 'fatura da massa não encontrada');
  return linha.vencimento_em < AGORA.toISOString().slice(0, 10) ? 'VENCIDA' : 'ABERTA';
}

function fatura(c: Cenario, faturaId: string) {
  return c.db.one<{
    status: string;
    valor_total_centavos: number;
    valor_pago_centavos: number;
    pago_em: string | null;
    estornado_em: string | null;
    estorno_motivo: string | null;
  }>('SELECT * FROM invoices WHERE id = ?', [faturaId]);
}

function pagamentos(c: Cenario, faturaId: string) {
  return c.db.query<{
    id: string;
    organization_id: string;
    status: string;
    valor_centavos: number;
    meio: string;
    origem: string;
    gateway_pagamento_id: string | null;
    comprovante_referencia: string | null;
    recebido_em: string | null;
    conciliado_em: string | null;
    estornado_em: string | null;
    estorno_motivo: string | null;
  }>('SELECT * FROM payments WHERE invoice_id = ? ORDER BY criado_em', [faturaId]);
}

function tentativas(c: Cenario, faturaId: string) {
  return c.db.query<{
    numero: number;
    resultado: string;
    erro_codigo: string | null;
    erro_mensagem: string | null;
    adaptador: string;
    gateway_evento_id: string | null;
    payment_id: string | null;
  }>('SELECT * FROM cobranca_tentativas WHERE invoice_id = ? ORDER BY numero', [faturaId]);
}

function eventosGravados(c: Cenario) {
  return c.db.query<{
    id: string;
    evento_id: string;
    tipo: string;
    resultado: string;
    detalhe: string | null;
    tentativas: number;
    organization_id: string | null;
    invoice_id: string | null;
    payment_id: string | null;
    processado_em: string | null;
  }>('SELECT * FROM gateway_eventos ORDER BY criado_em');
}

function confirmacao(massa: Massa, extra?: Partial<CorpoEvento>): CorpoEvento {
  return {
    id: 'evt_conf_1',
    tipo: 'COBRANCA_CONFIRMADA',
    cobranca_id: massa.cobrancaId,
    status: 'CONFIRMADA',
    valor_centavos: massa.totalCentavos,
    meio: 'CARTAO',
    moeda: 'BRL',
    pagamento_id: 'pag_dev_1',
    comprovante_referencia: 'recibo-dev-1',
    ...extra,
  };
}

// ---------------------------------------------------------------------------
// 1. A assinatura é a credencial
// ---------------------------------------------------------------------------
describe('a assinatura é a credencial', () => {
  test('evento sem cabeçalho de assinatura é recusado e não deixa registro', async () => {
    const massa = await comFaturaAberta();
    const corpo = JSON.stringify(confirmacao(massa));

    const r = receber(massa.c, { corpo, cabecalhos: {} });
    assert.equal(r.ok, false);
    if (!r.ok) assert.equal(r.motivo, 'assinatura_ausente');

    assert.equal(eventosGravados(massa.c).length, 0);
    assert.equal(pagamentos(massa.c, massa.faturaId).length, 0);
    assert.equal(fatura(massa.c, massa.faturaId)?.status, 'ABERTA');
  });

  test('assinatura de outro segredo é recusada', async () => {
    const massa = await comFaturaAberta();
    const bruto = eventoAssinado(confirmacao(massa), { segredo: OUTRO_SEGREDO });

    const r = receber(massa.c, bruto);
    assert.equal(r.ok, false);
    if (!r.ok) assert.equal(r.motivo, 'assinatura_invalida');
    assert.equal(eventosGravados(massa.c).length, 0);
  });

  test('corpo alterado depois de assinado é recusado', async () => {
    const massa = await comFaturaAberta();
    const bruto = eventoAssinado(confirmacao(massa));
    // Um centavo a mais no corpo, a mesma assinatura.
    const adulterado: EventoBruto = {
      corpo: bruto.corpo.replace(
        `"valor_centavos":${massa.totalCentavos}`,
        `"valor_centavos":${massa.totalCentavos + 1}`,
      ),
      cabecalhos: bruto.cabecalhos,
    };
    assert.notEqual(adulterado.corpo, bruto.corpo);

    const r = receber(massa.c, adulterado);
    assert.equal(r.ok, false);
    if (!r.ok) assert.equal(r.motivo, 'assinatura_invalida');
    assert.equal(pagamentos(massa.c, massa.faturaId).length, 0);
  });

  test('assinatura válida fora da janela é recusada (repetição)', async () => {
    const massa = await comFaturaAberta();
    // Assinado com instante de uma hora antes: a assinatura confere, a janela não.
    const bruto = eventoAssinado(confirmacao(massa), {
      instante: new Date(AGORA.getTime() - 60 * 60_000),
    });

    const r = receber(massa.c, bruto);
    assert.equal(r.ok, false);
    if (!r.ok) assert.equal(r.motivo, 'assinatura_expirada');
    assert.equal(eventosGravados(massa.c).length, 0);
  });

  test('porta sem segredo configurado recusa todo evento', async () => {
    const massa = await comFaturaAberta();
    const bruto = eventoAssinado(confirmacao(massa));

    const semSegredo = criarPortaWebhookDev({ segredo: '', agora: () => AGORA });
    assert.equal(semSegredo.podeValidar, false);
    const r = receberEventoDoGateway(massa.c.db, bruto, {
      origem: ORIGEM,
      agora: AGORA,
      porta: semSegredo,
    });
    assert.equal(r.ok, false);
    if (!r.ok) assert.equal(r.motivo, 'segredo_ausente');
    assert.equal(pagamentos(massa.c, massa.faturaId).length, 0);
  });

  test('recusa é auditada sem o corpo recebido', async () => {
    const massa = await comFaturaAberta();
    const bruto = eventoAssinado(confirmacao(massa), { segredo: OUTRO_SEGREDO });
    receber(massa.c, bruto);

    const trilha = massa.c.db.query<{ acao: string; detalhe: string | null; ator_tipo: string }>(
      'SELECT * FROM audit_log WHERE acao = ?',
      [ACAO_WEBHOOK.assinaturaInvalida],
    );
    assert.equal(trilha.length, 1);
    assert.equal(primeiro(trilha).ator_tipo, 'SISTEMA');
    // O que foi registrado é o motivo e o tamanho, não o conteúdo.
    assert.match(primeiro(trilha).detalhe ?? '', /assinatura_invalida/);
    assert.doesNotMatch(primeiro(trilha).detalhe ?? '', new RegExp(massa.cobrancaId));
  });

  test('evento com PAN em campo livre é ilegível, mesmo assinado', async () => {
    const massa = await comFaturaAberta();
    const bruto = eventoAssinado(
      confirmacao(massa, { observacao: 'cartao 4111111111111111 do pagador' }),
    );

    const r = receber(massa.c, bruto);
    assert.equal(r.ok, false);
    if (!r.ok) assert.equal(r.motivo, 'corpo_ilegivel');
    assert.equal(eventosGravados(massa.c).length, 0);
    assert.equal(pagamentos(massa.c, massa.faturaId).length, 0);
  });

  test('corpo que não é JSON de evento é ilegível', async () => {
    const massa = await comFaturaAberta();
    const corpo = 'isto não é json';
    const r = receber(massa.c, {
      corpo,
      cabecalhos: assinarEventoDev(corpo, AGORA.toISOString(), SEGREDO),
    });
    assert.equal(r.ok, false);
    if (!r.ok) assert.equal(r.motivo, 'corpo_ilegivel');
  });
});

// ---------------------------------------------------------------------------
// 2. Confirmação move dinheiro
// ---------------------------------------------------------------------------
describe('confirmação do gateway registra o pagamento', () => {
  test('pagamento GATEWAY, soma conferida, fatura PAGA e tentativa SUCESSO', async () => {
    const massa = await comFaturaAberta();
    const r = receber(massa.c, eventoAssinado(confirmacao(massa)));
    assert.equal(r.ok, true, JSON.stringify(r));
    if (!r.ok || r.situacao !== 'APLICADO') throw new Error('esperava APLICADO');
    assert.equal(r.faturaId, massa.faturaId);

    const linhas = pagamentos(massa.c, massa.faturaId);
    assert.equal(linhas.length, 1);
    assert.equal(primeiro(linhas).origem, 'GATEWAY');
    assert.equal(primeiro(linhas).status, 'RECEBIDO');
    assert.equal(primeiro(linhas).valor_centavos, massa.totalCentavos);
    assert.equal(primeiro(linhas).meio, 'CARTAO');
    assert.equal(primeiro(linhas).gateway_pagamento_id, 'pag_dev_1');
    assert.equal(primeiro(linhas).comprovante_referencia, 'recibo-dev-1');
    assert.equal(primeiro(linhas).organization_id, 'org_a');
    // O instante do recebimento é o do fornecedor, não o nosso.
    assert.equal(primeiro(linhas).recebido_em, AGORA.toISOString());
    // Pagamento vindo do gateway nasce conciliado.
    assert.ok(primeiro(linhas).conciliado_em);

    const f = fatura(massa.c, massa.faturaId);
    assert.equal(f?.status, 'PAGA');
    assert.equal(f?.valor_pago_centavos, massa.totalCentavos);
    assert.ok(f?.pago_em);

    const t = tentativas(massa.c, massa.faturaId);
    assert.equal(t.length, 1);
    assert.equal(primeiro(t).resultado, 'SUCESSO');
    assert.equal(primeiro(t).numero, 1);
    assert.equal(primeiro(t).gateway_evento_id, 'evt_conf_1');
    assert.equal(primeiro(t).adaptador, 'dev');
    assert.equal(primeiro(t).payment_id, primeiro(linhas).id);

    const registro = eventosGravados(massa.c);
    assert.equal(registro.length, 1);
    assert.equal(primeiro(registro).resultado, 'APLICADO');
    assert.equal(primeiro(registro).organization_id, 'org_a');
    assert.equal(primeiro(registro).invoice_id, massa.faturaId);
    assert.equal(primeiro(registro).payment_id, primeiro(linhas).id);
    assert.ok(primeiro(registro).processado_em);
  });

  test('pagamento parcial abate sem quitar a fatura', async () => {
    const massa = await comFaturaAberta();
    const metade = Math.floor(massa.totalCentavos / 2);
    const r = receber(
      massa.c,
      eventoAssinado(confirmacao(massa, { valor_centavos: metade })),
    );
    assert.equal(r.ok, true, JSON.stringify(r));

    const linhas = pagamentos(massa.c, massa.faturaId);
    assert.equal(linhas.length, 1);
    assert.equal(primeiro(linhas).status, 'PARCIAL');

    const f = fatura(massa.c, massa.faturaId);
    assert.equal(f?.valor_pago_centavos, metade);
    assert.equal(f?.status, 'ABERTA');
    assert.equal(f?.pago_em, null);
  });

  test('duas confirmações parciais quitam a fatura, uma de cada vez', async () => {
    const massa = await comFaturaAberta();
    const metade = Math.floor(massa.totalCentavos / 2);
    receber(massa.c, eventoAssinado(confirmacao(massa, { valor_centavos: metade })));
    const segundo = receber(
      massa.c,
      eventoAssinado(
        confirmacao(massa, {
          id: 'evt_conf_2',
          valor_centavos: massa.totalCentavos - metade,
          pagamento_id: 'pag_dev_2',
        }),
      ),
    );
    assert.equal(segundo.ok, true, JSON.stringify(segundo));

    const f = fatura(massa.c, massa.faturaId);
    assert.equal(f?.valor_pago_centavos, massa.totalCentavos);
    assert.equal(f?.status, 'PAGA');
    assert.equal(pagamentos(massa.c, massa.faturaId).length, 2);
    assert.equal(tentativas(massa.c, massa.faturaId).length, 2);
  });

  test('o meio que a plataforma não conhece entra como OUTRO, e não derruba o evento', async () => {
    const massa = await comFaturaAberta();
    const r = receber(massa.c, eventoAssinado(confirmacao(massa, { meio: 'CRIPTO' })));
    assert.equal(r.ok, true, JSON.stringify(r));
    assert.equal(primeiro(pagamentos(massa.c, massa.faturaId)).meio, 'OUTRO');
  });

  test('confirmação é auditada com ator SISTEMA, valor anterior e novo', async () => {
    const massa = await comFaturaAberta();
    receber(massa.c, eventoAssinado(confirmacao(massa)));
    const pagamentoId = primeiro(pagamentos(massa.c, massa.faturaId)).id;

    const doPagamento = eventosDaEntidade(massa.c.db, 'payments', pagamentoId);
    assert.equal(doPagamento.length, 1);
    assert.equal(primeiro(doPagamento).acao, ACAO_WEBHOOK.pagamentoConfirmado);
    assert.equal(primeiro(doPagamento).ator_tipo, 'SISTEMA');
    assert.equal(primeiro(doPagamento).organization_id, 'org_a');
    assert.equal(primeiro(doPagamento).valor_anterior, '0');
    assert.equal(primeiro(doPagamento).valor_novo, String(massa.totalCentavos));

    const daFatura = eventosDaEntidade(massa.c.db, 'invoices', massa.faturaId).filter(
      (e) => e.acao === ACAO_WEBHOOK.pagamentoConfirmado,
    );
    const campos = daFatura.map((e) => e.campo).sort();
    assert.deepEqual(campos, ['status', 'valor_pago_centavos']);
    const status = daFatura.find((e) => e.campo === 'status');
    assert.equal(status?.valor_anterior, 'ABERTA');
    assert.equal(status?.valor_novo, 'PAGA');
  });

  test('trilha quebrada desfaz o pagamento inteiro', async () => {
    const massa = await comFaturaAberta();
    const quebrado = bancoComTrilhaQuebrada(massa.c.db);

    const r = receberEventoDoGateway(quebrado, eventoAssinado(confirmacao(massa)), {
      origem: ORIGEM,
      agora: AGORA,
      porta: porta(),
    });
    assert.equal(r.ok, false);
    if (!r.ok) assert.equal(r.motivo, 'erro_ao_aplicar');

    // Nada de dinheiro entrou, e a reserva ficou para reprocessar.
    assert.equal(pagamentos(massa.c, massa.faturaId).length, 0);
    assert.equal(fatura(massa.c, massa.faturaId)?.status, 'ABERTA');
    const registro = eventosGravados(massa.c);
    assert.equal(registro.length, 1);
    assert.equal(primeiro(registro).resultado, 'ERRO');
  });
});

// ---------------------------------------------------------------------------
// 3. Idempotência
// ---------------------------------------------------------------------------
describe('idempotência por id de evento', () => {
  test('o mesmo evento dez vezes registra um pagamento só', async () => {
    const massa = await comFaturaAberta();
    const bruto = eventoAssinado(confirmacao(massa));

    const primeiro = receber(massa.c, bruto);
    assert.equal(primeiro.ok, true);
    if (!primeiro.ok || primeiro.situacao !== 'APLICADO') throw new Error('esperava APLICADO');

    for (let i = 0; i < 9; i += 1) {
      const repetido = receber(massa.c, bruto);
      assert.equal(repetido.ok, true);
      if (!repetido.ok) throw new Error('inalcançável');
      assert.equal(repetido.situacao, 'DUPLICADO');
      assert.equal(repetido.registroId, primeiro.registroId);
    }

    assert.equal(pagamentos(massa.c, massa.faturaId).length, 1);
    assert.equal(tentativas(massa.c, massa.faturaId).length, 1);
    assert.equal(eventosGravados(massa.c).length, 1);
    const f = fatura(massa.c, massa.faturaId);
    assert.equal(f?.valor_pago_centavos, massa.totalCentavos);
    assert.equal(f?.status, 'PAGA');
  });

  test('evento diferente confirmando a mesma cobrança não duplica o pagamento', async () => {
    const massa = await comFaturaAberta();
    receber(massa.c, eventoAssinado(confirmacao(massa)));
    // Outro `evento_id`, o mesmo `pagamento_id`: é o reenvio que o fornecedor
    // manda com identidade nova, e a chave única de `payments` é a segunda rede.
    const segundo = receber(massa.c, eventoAssinado(confirmacao(massa, { id: 'evt_conf_9' })));
    assert.equal(segundo.ok, true, JSON.stringify(segundo));
    if (!segundo.ok) throw new Error('inalcançável');
    assert.equal(segundo.situacao, 'IGNORADO');
    assert.equal(
      'detalhe' in segundo ? segundo.detalhe : '',
      DETALHES_WEBHOOK.pagamentoJaRegistrado,
    );

    assert.equal(pagamentos(massa.c, massa.faturaId).length, 1);
    assert.equal(fatura(massa.c, massa.faturaId)?.valor_pago_centavos, massa.totalCentavos);
  });

  test('duplicado é registrado na trilha e não vira pagamento', async () => {
    const massa = await comFaturaAberta();
    const bruto = eventoAssinado(confirmacao(massa));
    receber(massa.c, bruto);
    receber(massa.c, bruto);

    const duplicados = massa.c.db.query('SELECT id FROM audit_log WHERE acao = ?', [
      ACAO_WEBHOOK.duplicado,
    ]);
    assert.equal(duplicados.length, 1);
    assert.equal(pagamentos(massa.c, massa.faturaId).length, 1);
  });
});

// ---------------------------------------------------------------------------
// 4. Recusa, cancelamento e estorno
// ---------------------------------------------------------------------------
describe('recusa de cobrança', () => {
  function recusa(massa: Massa, extra?: Partial<CorpoEvento>): CorpoEvento {
    return {
      id: 'evt_rec_1',
      tipo: 'COBRANCA_RECUSADA',
      cobranca_id: massa.cobrancaId,
      status: 'RECUSADA',
      valor_centavos: massa.totalCentavos,
      meio: 'CARTAO',
      recusa_codigo: 'saldo_insuficiente',
      recusa_motivo: 'Cartão sem limite disponível',
      ...extra,
    };
  }

  test('grava tentativa FALHA com código e mensagem, sem pagamento', async () => {
    const massa = await comFaturaAberta();
    const r = receber(massa.c, eventoAssinado(recusa(massa)));
    assert.equal(r.ok, true, JSON.stringify(r));

    const t = tentativas(massa.c, massa.faturaId);
    assert.equal(t.length, 1);
    assert.equal(primeiro(t).resultado, 'FALHA');
    assert.equal(primeiro(t).erro_codigo, 'saldo_insuficiente');
    assert.equal(primeiro(t).erro_mensagem, 'Cartão sem limite disponível');
    assert.equal(primeiro(t).payment_id, null);
    assert.equal(pagamentos(massa.c, massa.faturaId).length, 0);
    assert.equal(fatura(massa.c, massa.faturaId)?.valor_pago_centavos, 0);
  });

  test('recusa sem código ainda explica a falha', async () => {
    const massa = await comFaturaAberta();
    receber(
      massa.c,
      eventoAssinado(recusa(massa, { recusa_codigo: undefined, recusa_motivo: undefined })),
    );
    const t = tentativas(massa.c, massa.faturaId);
    assert.equal(primeiro(t).erro_codigo, 'RECUSA_SEM_CODIGO');
  });

  test('fatura em processamento volta ao estado cobrável depois da recusa', async () => {
    const massa = await comFaturaAberta();
    // Primeiro o evento de "em processamento", que é o que leva a fatura lá.
    const emCurso = receber(
      massa.c,
      eventoAssinado({
        id: 'evt_proc_1',
        tipo: 'COBRANCA_PENDENTE',
        cobranca_id: massa.cobrancaId,
        status: 'EM_PROCESSAMENTO',
        meio: 'PIX',
      }),
    );
    assert.equal(emCurso.ok, true, JSON.stringify(emCurso));
    assert.equal(fatura(massa.c, massa.faturaId)?.status, 'EM_PROCESSAMENTO');

    receber(massa.c, eventoAssinado(recusa(massa, { meio: 'PIX' })));
    // `ABERTA` quando o vencimento ainda não passou, `VENCIDA` quando passou —
    // o calendário decide, e o esperado é calculado do próprio vencimento para
    // o teste não depender da data em que roda.
    assert.equal(fatura(massa.c, massa.faturaId)?.status, estadoCobravelEsperado(massa));
  });

  test('cancelamento no gateway não cancela a fatura', async () => {
    const massa = await comFaturaAberta();
    const r = receber(
      massa.c,
      eventoAssinado({
        id: 'evt_canc_1',
        tipo: 'COBRANCA_CANCELADA',
        cobranca_id: massa.cobrancaId,
        status: 'CANCELADA',
        meio: 'BOLETO',
      }),
    );
    assert.equal(r.ok, true, JSON.stringify(r));

    // A dívida continua: cancelar fatura é ato comercial, com motivo escrito.
    const depoisDoCancelamento = fatura(massa.c, massa.faturaId)?.status;
    assert.notEqual(depoisDoCancelamento, 'CANCELADA');
    assert.equal(depoisDoCancelamento, estadoCobravelEsperado(massa));
    const t = tentativas(massa.c, massa.faturaId);
    assert.equal(primeiro(t).resultado, 'FALHA');
    assert.equal(primeiro(t).erro_codigo, 'CANCELADA_NO_GATEWAY');
  });
});

describe('estorno', () => {
  async function comPagamentoConfirmado(): Promise<Massa> {
    const massa = await comFaturaAberta();
    const r = receber(massa.c, eventoAssinado(confirmacao(massa)));
    assert.equal(r.ok, true, JSON.stringify(r));
    return massa;
  }

  function estorno(massa: Massa, extra?: Partial<CorpoEvento>): CorpoEvento {
    return {
      id: 'evt_est_1',
      tipo: 'COBRANCA_ESTORNADA',
      cobranca_id: massa.cobrancaId,
      status: 'ESTORNADA',
      pagamento_id: 'pag_dev_1',
      estorno_id: 'ref_dev_1',
      recusa_motivo: 'Estorno pedido pelo cliente, chamado 4512',
      ...extra,
    };
  }

  test('baixa a soma, estorna o pagamento e leva a fatura a ESTORNADA', async () => {
    const massa = await comPagamentoConfirmado();
    const r = receber(massa.c, eventoAssinado(estorno(massa)));
    assert.equal(r.ok, true, JSON.stringify(r));

    const p = primeiro(pagamentos(massa.c, massa.faturaId));
    assert.equal(p.status, 'ESTORNADO');
    assert.equal(p.estornado_em, AGORA.toISOString());
    assert.equal(p.estorno_motivo, 'Estorno pedido pelo cliente, chamado 4512');

    const f = fatura(massa.c, massa.faturaId);
    assert.equal(f?.status, 'ESTORNADA');
    assert.equal(f?.valor_pago_centavos, 0);
    assert.ok(f?.estornado_em);
    assert.ok(f?.estorno_motivo);
  });

  test('reenvio do estorno não estorna duas vezes', async () => {
    const massa = await comPagamentoConfirmado();
    receber(massa.c, eventoAssinado(estorno(massa)));
    const repetido = receber(massa.c, eventoAssinado(estorno(massa, { id: 'evt_est_2' })));
    assert.equal(repetido.ok, true, JSON.stringify(repetido));
    if (!repetido.ok) throw new Error('inalcançável');
    assert.equal(repetido.situacao, 'IGNORADO');
    assert.equal(
      'detalhe' in repetido ? repetido.detalhe : '',
      DETALHES_WEBHOOK.estornoJaRegistrado,
    );
    assert.equal(fatura(massa.c, massa.faturaId)?.valor_pago_centavos, 0);
  });

  test('estorno de pagamento que a plataforma não registrou é ignorado', async () => {
    const massa = await comFaturaAberta();
    const r = receber(massa.c, eventoAssinado(estorno(massa)));
    assert.equal(r.ok, true, JSON.stringify(r));
    if (!r.ok) throw new Error('inalcançável');
    assert.equal(r.situacao, 'IGNORADO');
    assert.equal(
      'detalhe' in r ? r.detalhe : '',
      DETALHES_WEBHOOK.pagamentoDesconhecido,
    );
  });

  test('estorno é auditado com valor anterior e novo', async () => {
    const massa = await comPagamentoConfirmado();
    const pagamentoId = primeiro(pagamentos(massa.c, massa.faturaId)).id;
    receber(massa.c, eventoAssinado(estorno(massa)));

    const trilha = eventosDaEntidade(massa.c.db, 'payments', pagamentoId).filter(
      (e) => e.acao === ACAO_WEBHOOK.pagamentoEstornado,
    );
    assert.equal(trilha.length, 1);
    assert.equal(primeiro(trilha).ator_tipo, 'SISTEMA');
    assert.equal(primeiro(trilha).valor_anterior, 'RECEBIDO');
    assert.equal(primeiro(trilha).valor_novo, 'ESTORNADO');
  });
});

// ---------------------------------------------------------------------------
// 5. Ignorar, falhar e reprocessar
// ---------------------------------------------------------------------------
describe('ignorar não é falhar', () => {
  test('tipo que a plataforma não trata é ignorado sem buscar fatura', async () => {
    const massa = await comFaturaAberta();
    const r = receber(
      massa.c,
      eventoAssinado({
        id: 'evt_x_1',
        tipo: 'cliente.criado',
        cobranca_id: massa.cobrancaId,
        status: 'CONFIRMADA',
        valor_centavos: massa.totalCentavos,
      }),
    );
    assert.equal(r.ok, true, JSON.stringify(r));
    if (!r.ok) throw new Error('inalcançável');
    assert.equal(r.situacao, 'IGNORADO');
    assert.equal('detalhe' in r ? r.detalhe : '', DETALHES_WEBHOOK.tipoNaoTratado);

    const registro = eventosGravados(massa.c);
    assert.equal(primeiro(registro).tipo, 'DESCONHECIDO');
    assert.equal(primeiro(registro).organization_id, null);
    assert.equal(pagamentos(massa.c, massa.faturaId).length, 0);
  });

  test('cobrança que a plataforma não conhece é ignorada', async () => {
    const massa = await comFaturaAberta();
    const r = receber(
      massa.c,
      eventoAssinado(confirmacao(massa, { cobranca_id: 'chg_de_ninguem' })),
    );
    assert.equal(r.ok, true, JSON.stringify(r));
    if (!r.ok) throw new Error('inalcançável');
    assert.equal(r.situacao, 'IGNORADO');
    assert.equal('detalhe' in r ? r.detalhe : '', DETALHES_WEBHOOK.cobrancaDesconhecida);
    assert.equal(pagamentos(massa.c, massa.faturaId).length, 0);
  });

  test('confirmação acima do saldo é retida para uma pessoa, não reenviada', async () => {
    const massa = await comFaturaAberta();
    const bruto = eventoAssinado(confirmacao(massa, { valor_centavos: massa.totalCentavos + 1 }));
    const r = receber(massa.c, bruto);
    // 200 com `RETIDO`: reenviar não muda o saldo, e devolver falha punha o
    // fornecedor num laço eterno de 500.
    assert.equal(r.ok, true, JSON.stringify(r));
    if (!r.ok) throw new Error('inalcançável');
    assert.equal(r.situacao, 'RETIDO');
    assert.equal('detalhe' in r ? r.detalhe : '', DETALHES_WEBHOOK.valorAcimaDoSaldo);

    assert.equal(pagamentos(massa.c, massa.faturaId).length, 0);
    const registro = eventosGravados(massa.c);
    assert.equal(primeiro(registro).resultado, 'RETIDO');
    assert.equal(primeiro(registro).detalhe, DETALHES_WEBHOOK.valorAcimaDoSaldo);
    // Retido é decidido, não pendente: tem data de processamento e empresa.
    assert.ok(primeiro(registro).processado_em);
    assert.equal(primeiro(registro).organization_id, 'org_a');

    // E o reenvio não reabre o assunto.
    const repetido = receber(massa.c, bruto);
    assert.equal(repetido.ok, true);
    if (!repetido.ok) throw new Error('inalcançável');
    assert.equal(repetido.situacao, 'DUPLICADO');
  });

  test('confirmação sem valor é retida, não ignorada em silêncio', async () => {
    const massa = await comFaturaAberta();
    const r = receber(massa.c, eventoAssinado(confirmacao(massa, { valor_centavos: undefined })));
    assert.equal(r.ok, true, JSON.stringify(r));
    if (!r.ok) throw new Error('inalcançável');
    assert.equal(r.situacao, 'RETIDO');
    assert.equal('detalhe' in r ? r.detalhe : '', DETALHES_WEBHOOK.valorAusente);
    assert.equal(primeiro(eventosGravados(massa.c)).resultado, 'RETIDO');
    // Retido aparece na trilha com ação própria: ninguém precisa ler log para
    // descobrir que dinheiro confirmado não entrou.
    const trilha = massa.c.db.query('SELECT id FROM audit_log WHERE acao = ?', [
      ACAO_WEBHOOK.retido,
    ]);
    assert.equal(trilha.length, 1);
  });

  test('evento em ERRO é reprocessado, e o reprocessamento conta tentativa', async () => {
    const massa = await comFaturaAberta();
    const bruto = eventoAssinado(confirmacao(massa));
    // As duas primeiras chegadas falham por indisponibilidade (trilha
    // quebrada), que é a falha que o reprocessamento existe para resolver: o
    // evento é bom, o momento é ruim.
    const quebrado = bancoComTrilhaQuebrada(massa.c.db);
    const comFalha = () =>
      receberEventoDoGateway(quebrado, bruto, { origem: ORIGEM, agora: AGORA, porta: porta() });

    const primeira = comFalha();
    assert.equal(primeira.ok, false);
    if (!primeira.ok) assert.equal(primeira.motivo, 'erro_ao_aplicar');

    const segunda = comFalha();
    assert.equal(segunda.ok, false);
    const registro = eventosGravados(massa.c);
    assert.equal(registro.length, 1);
    assert.equal(primeiro(registro).resultado, 'ERRO');
    assert.equal(primeiro(registro).tentativas, 2);
    assert.equal(pagamentos(massa.c, massa.faturaId).length, 0);

    // Terceira chegada, com a trilha funcionando: o mesmo evento aplica.
    const terceira = receber(massa.c, bruto);
    assert.equal(terceira.ok, true, JSON.stringify(terceira));
    const depois = eventosGravados(massa.c);
    assert.equal(depois.length, 1);
    assert.equal(primeiro(depois).resultado, 'APLICADO');
    assert.equal(primeiro(depois).tentativas, 3);
    assert.equal(pagamentos(massa.c, massa.faturaId).length, 1);
  });

  test('evento já aplicado não é reprocessado nem depois de mudar a fatura', async () => {
    const massa = await comFaturaAberta();
    const bruto = eventoAssinado(confirmacao(massa));
    receber(massa.c, bruto);
    const repetido = receber(massa.c, bruto);
    assert.equal(repetido.ok, true);
    if (!repetido.ok) throw new Error('inalcançável');
    assert.equal(repetido.situacao, 'DUPLICADO');
    assert.equal(primeiro(eventosGravados(massa.c)).tentativas, 1);
  });

  test('confirmação em fatura que não aceita pagamento é retida, e não paga nada', async () => {
    const massa = await comFaturaAberta();
    // Fatura cancelada pelo caminho do banco: o que importa aqui é o estado.
    const iso = new Date(AGORA.getTime() + 1000).toISOString();
    massa.c.db.run(
      `UPDATE invoices
          SET status = 'CANCELADA', status_em = ?, cancelado_em = ?,
              cancelamento_motivo = 'cancelada no teste', atualizado_em = ?
        WHERE id = ?`,
      [iso, iso, iso, massa.faturaId],
    );

    const r = receber(massa.c, eventoAssinado(confirmacao(massa)), {
      agora: new Date(AGORA.getTime() + 2000),
    });
    assert.equal(r.ok, true, JSON.stringify(r));
    if (!r.ok) throw new Error('inalcançável');
    assert.equal(r.situacao, 'RETIDO');
    assert.equal('detalhe' in r ? r.detalhe : '', DETALHES_WEBHOOK.faturaNaoCobravel);
    assert.equal(pagamentos(massa.c, massa.faturaId).length, 0);
    assert.equal(fatura(massa.c, massa.faturaId)?.status, 'CANCELADA');
  });
});

// ---------------------------------------------------------------------------
// 6. Isolamento entre empresas
// ---------------------------------------------------------------------------
describe('isolamento entre empresas', () => {
  /** O id da fatura, no `invoice_id` do corpo, seria acusado como cartão pela porta? */
  function pareceCartaoNoCorpo(faturaId: string): boolean {
    try {
      validarEntradaDeCartao({ invoice_id: faturaId }, 'corpo');
      return false;
    } catch (erro) {
      if (erro instanceof DadoSensivelDeCartaoError) return true;
      throw erro;
    }
  }

  test('a empresa vem da fatura encontrada, não do corpo do evento', async () => {
    // A isca do corpo é o id **real** da fatura de Alfa, e esse id é aleatório
    // (`fat_` + 32 hex). Em cerca de 2% das massas ele traz treze dígitos
    // seguidos, a forma de um número de cartão, e a porta recusa o corpo
    // inteiro como `corpo_ilegivel` antes de a regra deste teste rodar:
    // `invoice_id` não está entre os identificadores que a varredura poupa.
    // A massa é refeita até o id não ter essa forma. A varredura tem os testes
    // dela; aqui ela só tiraria a isca do caminho, em rodada aleatória.
    let alfa = await comFaturaAberta('org_a', 'chg_alfa');
    for (let tentativa = 0; tentativa < 20 && pareceCartaoNoCorpo(alfa.faturaId); tentativa++) {
      alfa = await comFaturaAberta('org_a', 'chg_alfa');
    }
    assert.ok(
      !pareceCartaoNoCorpo(alfa.faturaId),
      'toda massa saiu com id de fatura em forma de cartão',
    );
    const beta = await comFaturaAberta('org_b', 'chg_beta', alfa.c);

    // Evento da cobrança de Beta, com o corpo declarando Alfa e a fatura de
    // Alfa. Nada disso é lido: a empresa sai de `gateway_fatura_id`.
    const r = receber(
      alfa.c,
      eventoAssinado({
        id: 'evt_cruzado',
        tipo: 'COBRANCA_CONFIRMADA',
        cobranca_id: beta.cobrancaId,
        status: 'CONFIRMADA',
        valor_centavos: beta.totalCentavos,
        meio: 'PIX',
        organizacao_id: 'org_a',
        organization_id: 'org_a',
        invoice_id: alfa.faturaId,
      }),
    );
    assert.equal(r.ok, true, JSON.stringify(r));
    if (!r.ok || r.situacao !== 'APLICADO') throw new Error('esperava APLICADO');
    assert.equal(r.faturaId, beta.faturaId);

    // Beta recebeu; Alfa não foi tocada.
    assert.equal(fatura(alfa.c, beta.faturaId)?.status, 'PAGA');
    assert.equal(fatura(alfa.c, alfa.faturaId)?.status, 'ABERTA');
    assert.equal(pagamentos(alfa.c, alfa.faturaId).length, 0);
    const linhas = pagamentos(alfa.c, beta.faturaId);
    assert.equal(linhas.length, 1);
    assert.equal(primeiro(linhas).organization_id, 'org_b');
    assert.equal(primeiro(eventosGravados(alfa.c)).organization_id, 'org_b');
  });

  test('a trilha do evento fica na empresa do dado tocado', async () => {
    const alfa = await comFaturaAberta('org_a', 'chg_alfa');
    const beta = await comFaturaAberta('org_b', 'chg_beta', alfa.c);
    receber(
      alfa.c,
      eventoAssinado({
        id: 'evt_beta',
        tipo: 'COBRANCA_CONFIRMADA',
        cobranca_id: beta.cobrancaId,
        status: 'CONFIRMADA',
        valor_centavos: beta.totalCentavos,
        meio: 'PIX',
      }),
    );

    const daFatura = eventosDaEntidade(alfa.c.db, 'invoices', beta.faturaId).filter(
      (e) => e.acao === ACAO_WEBHOOK.pagamentoConfirmado,
    );
    assert.ok(daFatura.length > 0);
    for (const evento of daFatura) assert.equal(evento.organization_id, 'org_b');
    // Nenhum evento de pagamento confirmado foi atribuído a Alfa.
    const deAlfa = alfa.c.db.query<{ id: string }>(
      'SELECT id FROM audit_log WHERE acao = ? AND organization_id = ?',
      [ACAO_WEBHOOK.pagamentoConfirmado, 'org_a'],
    );
    assert.equal(deAlfa.length, 0);
  });
});

// ---------------------------------------------------------------------------
// 7. A porta, isolada
// ---------------------------------------------------------------------------
describe('a porta de webhook', () => {
  const CORPO = JSON.stringify({
    id: 'evt_1',
    tipo: 'COBRANCA_CONFIRMADA',
    cobranca_id: 'chg_1',
    status: 'CONFIRMADA',
    valor_centavos: 1000,
    ocorrido_em: T0.toISOString(),
  });

  test('assina e valida o próprio formato', () => {
    const instante = T0.toISOString();
    const p = criarPortaWebhookDev({ segredo: SEGREDO, agora: () => T0 });
    const r = p.validar({ corpo: CORPO, cabecalhos: assinarEventoDev(CORPO, instante, SEGREDO) });
    assert.equal(r.ok, true, JSON.stringify(r));
    if (!r.ok) return;
    assert.equal(r.evento.eventoId, 'evt_1');
    assert.equal(r.evento.tipo, 'COBRANCA_CONFIRMADA');
    assert.equal(r.evento.status, 'CONFIRMADA');
    assert.equal(r.evento.valorCentavos, 1000);
  });

  test('não realiza operação real e se identifica', () => {
    const p = criarPortaWebhookDev({ segredo: SEGREDO });
    assert.equal(p.adaptador, 'dev');
    assert.equal(p.realizaOperacaoReal, false);
    assert.equal(p.cabecalhoAssinatura, CABECALHO_ASSINATURA);
  });

  test('assinatura sem o prefixo do algoritmo é inválida', () => {
    const instante = T0.toISOString();
    const p = criarPortaWebhookDev({ segredo: SEGREDO, agora: () => T0 });
    const assinada = assinarEventoDev(CORPO, instante, SEGREDO);
    const r = p.validar({
      corpo: CORPO,
      cabecalhos: {
        [CABECALHO_ASSINATURA]: assinada[CABECALHO_ASSINATURA].replace('sha256=', ''),
        [CABECALHO_INSTANTE]: instante,
      },
    });
    assert.equal(r.ok, false);
    if (!r.ok) assert.equal(r.motivo, 'assinatura_invalida');
  });

  test('evento do futuro também está fora da janela', () => {
    const p = criarPortaWebhookDev({ segredo: SEGREDO, agora: () => T0 });
    const instante = new Date(T0.getTime() + 60 * 60_000).toISOString();
    const r = p.validar({ corpo: CORPO, cabecalhos: assinarEventoDev(CORPO, instante, SEGREDO) });
    assert.equal(r.ok, false);
    if (!r.ok) assert.equal(r.motivo, 'assinatura_expirada');
  });

  test('status fora do vocabulário da porta é ilegível', () => {
    const corpo = JSON.stringify({
      id: 'evt_2',
      tipo: 'COBRANCA_CONFIRMADA',
      cobranca_id: 'chg_2',
      status: 'QUITADO',
      ocorrido_em: T0.toISOString(),
    });
    const p = criarPortaWebhookDev({ segredo: SEGREDO, agora: () => T0 });
    const r = p.validar({
      corpo,
      cabecalhos: assinarEventoDev(corpo, T0.toISOString(), SEGREDO),
    });
    assert.equal(r.ok, false);
    if (!r.ok) assert.equal(r.motivo, 'corpo_ilegivel');
  });

  test('evento sem id, sem cobrança ou sem instante é ilegível', () => {
    const p = criarPortaWebhookDev({ segredo: SEGREDO, agora: () => T0 });
    for (const faltando of ['id', 'cobranca_id', 'ocorrido_em']) {
      const base: Record<string, unknown> = {
        id: 'evt_3',
        tipo: 'COBRANCA_CONFIRMADA',
        cobranca_id: 'chg_3',
        status: 'CONFIRMADA',
        ocorrido_em: T0.toISOString(),
      };
      delete base[faltando];
      const corpo = JSON.stringify(base);
      const r = p.validar({
        corpo,
        cabecalhos: assinarEventoDev(corpo, T0.toISOString(), SEGREDO),
      });
      assert.equal(r.ok, false, `faltando ${faltando}`);
      if (!r.ok) assert.equal(r.motivo, 'corpo_ilegivel');
    }
  });
});

// ---------------------------------------------------------------------------
// 8. Os achados da revisão desta tarefa
// ---------------------------------------------------------------------------
describe('achados da revisão', () => {
  test('estorno parcial de fatura quitada é retido, e não declara estorno integral', async () => {
    const massa = await comFaturaAberta();
    const metade = Math.floor(massa.totalCentavos / 2);
    // Duas confirmações parciais quitam a fatura, cada uma com o seu pagamento.
    receber(
      massa.c,
      eventoAssinado(confirmacao(massa, { valor_centavos: metade, pagamento_id: 'pag_p1' })),
    );
    receber(
      massa.c,
      eventoAssinado(
        confirmacao(massa, {
          id: 'evt_conf_p2',
          valor_centavos: massa.totalCentavos - metade,
          pagamento_id: 'pag_p2',
        }),
      ),
    );
    assert.equal(fatura(massa.c, massa.faturaId)?.status, 'PAGA');

    // Chega o estorno de **um** dos dois.
    const r = receber(
      massa.c,
      eventoAssinado({
        id: 'evt_est_parcial',
        tipo: 'COBRANCA_ESTORNADA',
        cobranca_id: massa.cobrancaId,
        status: 'ESTORNADA',
        pagamento_id: 'pag_p1',
        recusa_motivo: 'estorno parcial pedido pelo cliente',
      }),
    );
    assert.equal(r.ok, true, JSON.stringify(r));
    if (!r.ok) throw new Error('inalcançável');
    assert.equal(r.situacao, 'RETIDO');
    assert.equal(
      'detalhe' in r ? r.detalhe : '',
      DETALHES_WEBHOOK.estornoParcialExigeDecisao,
    );

    // Nada mudou: a fatura continua paga e nenhum pagamento foi estornado.
    const f = fatura(massa.c, massa.faturaId);
    assert.equal(f?.status, 'PAGA');
    assert.equal(f?.valor_pago_centavos, massa.totalCentavos);
    assert.equal(f?.estornado_em, null);
    for (const p of pagamentos(massa.c, massa.faturaId)) {
      assert.notEqual(p.status, 'ESTORNADO');
    }
  });

  test('evento sem identificador de pagamento não duplica o que outro evento já lançou', async () => {
    const massa = await comFaturaAberta();
    const metade = Math.floor(massa.totalCentavos / 2);

    // Primeiro evento **com** identificador de pagamento.
    const primeiroEvento = receber(
      massa.c,
      eventoAssinado(confirmacao(massa, { valor_centavos: metade, pagamento_id: 'pag_com_id' })),
    );
    assert.equal(primeiroEvento.ok, true, JSON.stringify(primeiroEvento));

    // Segundo evento, mesma cobrança, **sem** identificador de pagamento: é o
    // reenvio que o fornecedor manda com identidade nova e sem o id da
    // transação. A chave gravada divergiria e a fatura receberia o dobro.
    const segundo = receber(
      massa.c,
      eventoAssinado(
        confirmacao(massa, {
          id: 'evt_sem_id',
          valor_centavos: metade,
          pagamento_id: undefined,
        }),
      ),
    );
    assert.equal(segundo.ok, true, JSON.stringify(segundo));
    if (!segundo.ok) throw new Error('inalcançável');
    assert.equal(segundo.situacao, 'IGNORADO');
    assert.equal(
      'detalhe' in segundo ? segundo.detalhe : '',
      DETALHES_WEBHOOK.pagamentoJaRegistrado,
    );

    assert.equal(pagamentos(massa.c, massa.faturaId).length, 1);
    assert.equal(fatura(massa.c, massa.faturaId)?.valor_pago_centavos, metade);
  });

  test('identificador numérico longo do fornecedor é aceito, não confundido com cartão', async () => {
    // Epoch em milissegundos: treze dígitos, a forma do menor PAN — e a forma
    // de id que gateway nenhum tem obrigação de evitar.
    const massa = await comFaturaAberta('org_a', '1764300000000');
    const r = receber(
      massa.c,
      eventoAssinado(
        confirmacao(massa, {
          id: '1764300000001',
          cobranca_id: '1764300000000',
          pagamento_id: '1764300000002',
        }),
      ),
    );
    assert.equal(r.ok, true, JSON.stringify(r));
    if (!r.ok || r.situacao !== 'APLICADO') throw new Error('esperava APLICADO');
    assert.equal(fatura(massa.c, massa.faturaId)?.status, 'PAGA');
    assert.equal(primeiro(eventosGravados(massa.c)).evento_id, '1764300000001');
  });

  test('corpo ilegível é auditado com ação própria, não como assinatura inválida', async () => {
    const massa = await comFaturaAberta();
    const corpo = '{"nada": "a ver"}';
    receber(massa.c, {
      corpo,
      cabecalhos: assinarEventoDev(corpo, AGORA.toISOString(), SEGREDO),
    });

    const ilegivel = massa.c.db.query('SELECT id FROM audit_log WHERE acao = ?', [
      ACAO_WEBHOOK.corpoIlegivel,
    ]);
    assert.equal(ilegivel.length, 1);
    const invalida = massa.c.db.query('SELECT id FROM audit_log WHERE acao = ?', [
      ACAO_WEBHOOK.assinaturaInvalida,
    ]);
    assert.equal(invalida.length, 0);
  });
});
