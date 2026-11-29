/**
 * Pagamento de fatura pela Central, comprovante e histórico de cobranças
 * (tarefa 5.7, seções 5.5, 7 e 8).
 *
 * O que este arquivo afirma:
 *
 *  1. **confirmação do gateway quita a fatura**: nasce o pagamento, a fatura
 *     vira `PAGA` com `pago_em` e soma cheia, e a tentativa fica `SUCESSO`;
 *  2. **pendência não é pagamento**: cobrança aceita e ainda não confirmada põe
 *     a fatura em `EM_PROCESSAMENTO` e **nenhuma** linha em `payments`;
 *  3. **recusa é registrada como falha**, com motivo, e não mexe na fatura;
 *  4. **ninguém é cobrado duas vezes**: a chave de idempotência é a mesma em
 *     dois cliques, e a segunda resposta não cria segundo pagamento;
 *  5. **cobrança em curso trava a seguinte**, por estado da fatura e por
 *     tentativa `PENDENTE` viva;
 *  6. **sem gateway contratado nada acontece**, e sem cartão também não;
 *  7. **auditoria na mesma transação**, com autor, origem, valor anterior e
 *     valor novo — e sem token de cartão em nenhum campo;
 *  8. **isolamento entre empresas**: fatura de Beta não é paga nem lida pelo
 *     contexto de Alfa, nem com o id na mão;
 *  9. **guarda própria** (D-250, D-252): escopo errado recusado, perfil sem
 *     `pagamento.gerenciar` não paga, sem `financeiro.ler` não lê o histórico.
 */
import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { cenarioDuasEmpresas, ctxComPapel, T0, type Cenario } from '../ajuda/cenario.ts';
import { comContratoVigente } from '../ajuda/contrato-ativo.ts';
import { bancoComTrilhaQuebrada, TrilhaQuebradaError } from '../ajuda/trilha.ts';
import { eventosDaEntidade } from '../ajuda/auditoria-bruta.ts';
import { criarArmazenamentoLocal } from '../../lib/integracoes/armazenamento/index.ts';
import { EscopoIncorretoError, PermissaoNegadaError } from '../../lib/auth/rbac.ts';
import { definirEscritor } from '../../lib/log.ts';
import { definirPortaEmail } from '../../lib/integracoes/email/index.ts';
import {
  criarPortaPagamentoDev,
  GatewayIndisponivelError,
  type PedidoDeCobranca,
  type PortaPagamento,
  type ResultadoDeCobranca,
  type StatusCobranca,
} from '../../lib/integracoes/pagamento/index.ts';
import {
  criarAssinaturaDoContrato,
  mudarStatusDaAssinatura,
} from '../../lib/financeiro/assinaturas.ts';
import { emitirFaturaDoCiclo } from '../../lib/financeiro/faturas.ts';
import { registrarCartao } from '../../lib/financeiro/cartoes.ts';
import {
  ACAO_PAGAMENTO,
  chaveDaCobranca,
  pagarFaturaDaCentral,
} from '../../lib/financeiro/pagamento-fatura.ts';
import { minhasCobrancas } from '../../lib/central/cobrancas.ts';
import type { Banco } from '../../lib/db/driver.ts';
import type { Contexto } from '../../lib/tenant/contexto.ts';

definirEscritor(() => {});

const armazenamento = criarArmazenamentoLocal({
  raiz: mkdtempSync(join(tmpdir(), 'flex-pagar-')),
});

const ATOR_FLEX = {
  tipo: 'USUARIO' as const,
  userId: 'usr_f',
  nome: 'Caio (Flex)',
  email: 'caio@flex.test',
};
const ATOR_CLIENTE = {
  tipo: 'USUARIO' as const,
  userId: 'usr_a',
  nome: 'Ana (Alfa)',
  email: 'ana@alfa.test',
};
const ORIGEM_PAINEL = { area: 'PAINEL' as const, ip: '203.0.113.7', userAgent: 'teste' };
const ORIGEM_CENTRAL = { area: 'CENTRAL' as const, ip: '203.0.113.9', userAgent: 'teste' };

const PASSO = { ator: ATOR_FLEX, origem: ORIGEM_PAINEL, agora: new Date(T0.getTime() + 60_000) };
const ESCRITA = {
  ator: ATOR_CLIENTE,
  origem: ORIGEM_CENTRAL,
  agora: new Date(T0.getTime() + 120_000),
};

/** Papel que administra o meio de pagamento: o financeiro do cliente. */
function ctxFinanceiro(db: Banco, org = 'org_a', sufixo?: string): Contexto {
  return ctxComPapel(db, 'CLIENTE_FINANCEIRO', org, sufixo ? { sufixo } : undefined);
}

type PortaFalsa = PortaPagamento & {
  pedidos: PedidoDeCobranca[];
  /** Quantas vezes o gateway foi realmente chamado. */
  chamadas: number;
};

/**
 * Um gateway de mentira com desfecho escolhido pelo teste.
 *
 * O adaptador `dev` sempre devolve `PENDENTE` em `cobrar` — confirmar é ato de
 * fora, como na vida real. Para exercitar o caminho da confirmação, da recusa e
 * da repetição por chave, o teste precisa de uma porta que responda o que ele
 * quiser; é esta. A idempotência por chave é imitada aqui porque é contrato da
 * porta (todo gateway candidato a tem), e é ela que o serviço usa como rede.
 */
let instanciaDePorta = 0;

function portaFalsa(
  desfecho: StatusCobranca,
  extra: Partial<ResultadoDeCobranca> = {},
): PortaFalsa {
  // Cada porta tem prefixo próprio: o id da cobrança é único no fornecedor, e
  // `payments.gateway_pagamento_id` é único no banco inteiro — duas portas
  // devolvendo `pay_falso_1` seriam um cenário que não existe na vida real.
  instanciaDePorta += 1;
  const prefixo = `pay_falso_${instanciaDePorta}`;
  const porChave = new Map<string, ResultadoDeCobranca>();
  let sequencia = 0;
  const porta: PortaFalsa = {
    adaptador: 'falso',
    realizaOperacaoReal: false,
    ativa: true,
    moeda: 'BRL',
    pedidos: [],
    chamadas: 0,
    async criarCliente() {
      throw new Error('não usado');
    },
    async tokenizarCartao() {
      throw new Error('não usado');
    },
    async cobrar(pedido) {
      porta.pedidos.push(pedido);
      porta.chamadas += 1;
      const repetida = porChave.get(pedido.chaveIdempotencia);
      if (repetida) return { ...repetida, repetida: true };
      sequencia += 1;
      const resultado: ResultadoDeCobranca = {
        cobrancaId: `${prefixo}_${sequencia}`,
        status: desfecho,
        valorCentavos: pedido.valorCentavos,
        moeda: 'BRL',
        meio: pedido.meio,
        repetida: false,
        ...(desfecho === 'CONFIRMADA'
          ? {
              confirmadaEm: new Date(T0.getTime() + 120_000).toISOString(),
              comprovanteReferencia: `https://gateway.exemplo/comprovante/${prefixo}_${sequencia}`,
            }
          : {}),
        ...(desfecho === 'RECUSADA'
          ? { recusaCodigo: 'sem_saldo', recusaMotivo: 'Cartão sem limite disponível.' }
          : {}),
        ...extra,
      };
      porChave.set(pedido.chaveIdempotencia, resultado);
      return resultado;
    },
    async consultar() {
      return null;
    },
    async estornar() {
      throw new Error('não usado');
    },
  };
  return porta;
}

/** Cobrança ativa e uma fatura aberta, pelo caminho real da fase 5. */
async function comFaturaAberta(
  organizacao = 'org_a',
  c: Cenario = cenarioDuasEmpresas(),
): Promise<{ c: Cenario; faturaId: string; totalCentavos: number }> {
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

  return { c, faturaId: emitida.faturaId, totalCentavos: emitida.totalCentavos };
}

/** Um cartão ativo na empresa, pelo caminho real (tokenização pelo adaptador dev). */
async function comCartao(c: Cenario, ctx: Contexto): Promise<void> {
  const r = await registrarCartao(
    c.db,
    ctx,
    { tokenDeCheckout: `chk_${ctx.organizationId}`, apelido: 'Corporativo', principal: true },
    { ator: ATOR_CLIENTE, origem: ORIGEM_CENTRAL, agora: new Date(T0.getTime() + 90_000) },
    criarPortaPagamentoDev({ ativa: true, agora: () => T0.toISOString() }),
  );
  assert.equal(r.ok, true, JSON.stringify(r));
}

function faturaNoBanco(db: Banco, faturaId: string) {
  return db.one<{
    status: string;
    valor_total_centavos: number;
    valor_pago_centavos: number;
    pago_em: string | null;
    gateway_fatura_id: string | null;
  }>(
    `SELECT status, valor_total_centavos, valor_pago_centavos, pago_em, gateway_fatura_id
       FROM invoices WHERE id = ?`,
    [faturaId],
  );
}

function pagamentosNoBanco(db: Banco, faturaId: string) {
  return db.query<Record<string, unknown>>('SELECT * FROM payments WHERE invoice_id = ?', [
    faturaId,
  ]);
}

function tentativasNoBanco(db: Banco, faturaId: string) {
  return db.query<{
    id: string;
    numero: number;
    resultado: string;
    meio: string;
    payment_id: string | null;
    erro_codigo: string | null;
    erro_mensagem: string | null;
    adaptador: string;
  }>('SELECT * FROM cobranca_tentativas WHERE invoice_id = ? ORDER BY numero', [faturaId]);
}

describe('confirmação do gateway quita a fatura', () => {
  test('nasce o pagamento, a fatura vira PAGA e a tentativa fica SUCESSO', async () => {
    const { c, faturaId, totalCentavos } = await comFaturaAberta();
    const ctx = ctxFinanceiro(c.db);
    await comCartao(c, ctx);
    const porta = portaFalsa('CONFIRMADA');

    const r = await pagarFaturaDaCentral(c.db, ctx, { faturaId }, ESCRITA, porta);
    assert.equal(r.ok, true, JSON.stringify(r));
    if (!r.ok) throw new Error('inalcançável');
    assert.equal(r.situacao, 'confirmado');
    assert.equal(r.valorCentavos, totalCentavos);
    assert.equal(r.quitada, true);
    assert.match(r.comprovanteReferencia ?? '', /comprovante/);

    const fatura = faturaNoBanco(c.db, faturaId);
    assert.equal(fatura?.status, 'PAGA');
    assert.equal(fatura?.valor_pago_centavos, totalCentavos);
    assert.ok(fatura?.pago_em, 'fatura paga tem de ter a data do pagamento');
    assert.ok(fatura?.gateway_fatura_id, 'a cobrança do gateway fica apontada na fatura');

    const pagamentos = pagamentosNoBanco(c.db, faturaId);
    assert.equal(pagamentos.length, 1);
    assert.equal(pagamentos[0]?.status, 'RECEBIDO');
    assert.equal(pagamentos[0]?.origem, 'GATEWAY');
    assert.equal(pagamentos[0]?.meio, 'CARTAO');
    assert.equal(pagamentos[0]?.valor_centavos, totalCentavos);
    assert.ok(pagamentos[0]?.payment_method_token_id, 'o pagamento diz qual cartão cobrou');
    assert.ok(pagamentos[0]?.conciliado_em, 'pagamento do gateway nasce conciliado');

    const tentativas = tentativasNoBanco(c.db, faturaId);
    assert.equal(tentativas.length, 1);
    assert.equal(tentativas[0]?.numero, 1);
    assert.equal(tentativas[0]?.resultado, 'SUCESSO');
    assert.equal(tentativas[0]?.payment_id, pagamentos[0]?.id);
    assert.equal(tentativas[0]?.adaptador, 'falso');
  });

  test('o valor cobrado é o saldo, não o total, quando já houve pagamento parcial', async () => {
    const { c, faturaId, totalCentavos } = await comFaturaAberta();
    const ctx = ctxFinanceiro(c.db);
    await comCartao(c, ctx);
    const iso = new Date(T0.getTime() + 100_000).toISOString();

    // Metade já entrou por outro caminho (conciliação manual, por exemplo).
    const metade = Math.floor(totalCentavos / 2);
    c.db.run(
      `INSERT INTO payments (id, organization_id, invoice_id, status, valor_centavos, meio,
                             origem, justificativa, registrado_por_user_id, recebido_em,
                             criado_em, atualizado_em)
       VALUES ('pay_meio', 'org_a', ?, 'PARCIAL', ?, 'TRANSFERENCIA', 'MANUAL',
               'Transferência conferida no extrato.', 'usr_f', ?, ?, ?)`,
      [faturaId, metade, iso, iso, iso],
    );
    c.db.run('UPDATE invoices SET valor_pago_centavos = ? WHERE id = ?', [metade, faturaId]);

    const porta = portaFalsa('CONFIRMADA');
    const r = await pagarFaturaDaCentral(c.db, ctx, { faturaId }, ESCRITA, porta);
    assert.equal(r.ok, true, JSON.stringify(r));
    if (!r.ok) throw new Error('inalcançável');
    assert.equal(r.valorCentavos, totalCentavos - metade);
    assert.equal(porta.pedidos[0]?.valorCentavos, totalCentavos - metade);
    assert.equal(faturaNoBanco(c.db, faturaId)?.status, 'PAGA');
  });
});

describe('pendência não é pagamento', () => {
  test('cobrança aceita e não confirmada põe a fatura em processamento, sem pagamento', async () => {
    const { c, faturaId } = await comFaturaAberta();
    const ctx = ctxFinanceiro(c.db);
    await comCartao(c, ctx);

    const r = await pagarFaturaDaCentral(c.db, ctx, { faturaId }, ESCRITA, portaFalsa('PENDENTE'));
    assert.equal(r.ok, true, JSON.stringify(r));
    if (!r.ok) throw new Error('inalcançável');
    assert.equal(r.situacao, 'em_processamento');
    assert.equal(r.quitada, false);

    const fatura = faturaNoBanco(c.db, faturaId);
    assert.equal(fatura?.status, 'EM_PROCESSAMENTO');
    assert.equal(fatura?.valor_pago_centavos, 0);
    assert.equal(fatura?.pago_em, null);
    assert.equal(pagamentosNoBanco(c.db, faturaId).length, 0);

    const tentativas = tentativasNoBanco(c.db, faturaId);
    assert.equal(tentativas.length, 1);
    assert.equal(tentativas[0]?.resultado, 'PENDENTE');
    assert.equal(tentativas[0]?.payment_id, null);
  });
});

describe('recusa vira falha com motivo', () => {
  test('a tentativa guarda código e mensagem, e a fatura não se move', async () => {
    const { c, faturaId } = await comFaturaAberta();
    const ctx = ctxFinanceiro(c.db);
    await comCartao(c, ctx);

    const r = await pagarFaturaDaCentral(c.db, ctx, { faturaId }, ESCRITA, portaFalsa('RECUSADA'));
    assert.equal(r.ok, false);
    if (r.ok) throw new Error('inalcançável');
    assert.equal(r.motivo, 'recusada');
    assert.match(r.detalhe ?? '', /limite/i);

    assert.equal(faturaNoBanco(c.db, faturaId)?.status, 'ABERTA');
    assert.equal(pagamentosNoBanco(c.db, faturaId).length, 0);

    const tentativas = tentativasNoBanco(c.db, faturaId);
    assert.equal(tentativas.length, 1);
    assert.equal(tentativas[0]?.resultado, 'FALHA');
    assert.equal(tentativas[0]?.erro_codigo, 'sem_saldo');
    assert.match(tentativas[0]?.erro_mensagem ?? '', /limite/i);
  });

  test('a recusa avisa o cliente, uma vez por tentativa (tarefa 5.8)', async () => {
    const { c, faturaId } = await comFaturaAberta();
    const ctx = ctxFinanceiro(c.db);
    await comCartao(c, ctx);
    // O aviso vai para o contato de cobrança da empresa, e sem ele nada sai —
    // por isso o cenário ganha um.
    c.db.run(
      `INSERT INTO organization_contatos (id, organization_id, tipo, nome, email, criado_em, atualizado_em)
       VALUES ('ctt_a_fin', 'org_a', 'FINANCEIRO', 'Financeiro Alfa', 'fin@alfa.test', ?, ?)`,
      [T0.toISOString(), T0.toISOString()],
    );

    const enviadas: Array<{ assunto: string; texto: string; etiqueta: string }> = [];
    definirPortaEmail({
      adaptador: 'falso',
      realizaOperacaoReal: false,
      async enviar(mensagem) {
        enviadas.push({
          assunto: mensagem.assunto,
          texto: mensagem.texto,
          etiqueta: mensagem.etiqueta,
        });
        return {
          id: `env_${enviadas.length}`,
          adaptador: 'falso',
          enviadoEm: T0.toISOString(),
          repetido: false,
        };
      },
    });

    try {
      const r = await pagarFaturaDaCentral(
        c.db,
        ctx,
        { faturaId },
        ESCRITA,
        portaFalsa('RECUSADA'),
      );
      assert.equal(r.ok, false);

      assert.equal(enviadas.length, 1);
      assert.equal(enviadas[0]?.etiqueta, 'cobranca.alerta.falha_cobranca');
      assert.match(enviadas[0]?.assunto ?? '', /Não conseguimos cobrar/);
      // A frase do gateway não atravessa para o cliente (D-345): o aviso fala
      // de cartão, e o "sem limite disponível" fica na tentativa, no Painel.
      assert.doesNotMatch(enviadas[0]?.texto ?? '', /limite disponível/i);

      // O marco é a tentativa, e ela é única: a linha do aviso também.
      const avisos = c.db.query<{ marco: string; tipo: string }>(
        'SELECT marco, tipo FROM cobranca_alertas WHERE organization_id = ?',
        ['org_a'],
      );
      assert.equal(avisos.length, 1);
      assert.equal(avisos[0]?.tipo, 'FALHA_COBRANCA');
      const tentativas = tentativasNoBanco(c.db, faturaId);
      assert.equal(avisos[0]?.marco, `tentativa:${tentativas[0]?.id}`);
    } finally {
      definirPortaEmail(null);
    }
  });

  test('gateway que não responde não registra tentativa nenhuma', async () => {
    const { c, faturaId } = await comFaturaAberta();
    const ctx = ctxFinanceiro(c.db);
    await comCartao(c, ctx);

    const porta = portaFalsa('PENDENTE');
    porta.cobrar = async () => {
      throw new GatewayIndisponivelError('timeout', 'O gateway não respondeu em 30 segundos.');
    };

    const r = await pagarFaturaDaCentral(c.db, ctx, { faturaId }, ESCRITA, porta);
    assert.equal(r.ok, false);
    if (r.ok) throw new Error('inalcançável');
    assert.equal(r.motivo, 'gateway_falhou');
    // Nenhuma cobrança saiu: contar isso como falha de cartão mentiria ao cliente.
    assert.equal(tentativasNoBanco(c.db, faturaId).length, 0);
    assert.equal(faturaNoBanco(c.db, faturaId)?.status, 'ABERTA');
  });

  test('valor diferente do pedido não é gravado', async () => {
    const { c, faturaId, totalCentavos } = await comFaturaAberta();
    const ctx = ctxFinanceiro(c.db);
    await comCartao(c, ctx);

    const porta = portaFalsa('CONFIRMADA', { valorCentavos: totalCentavos - 1 });
    const r = await pagarFaturaDaCentral(c.db, ctx, { faturaId }, ESCRITA, porta);
    assert.equal(r.ok, false);
    if (r.ok) throw new Error('inalcançável');
    assert.equal(r.motivo, 'gateway_falhou');
    assert.equal(pagamentosNoBanco(c.db, faturaId).length, 0);
    assert.equal(tentativasNoBanco(c.db, faturaId).length, 0);
  });
});

describe('ninguém é cobrado duas vezes', () => {
  test('a chave de idempotência é a mesma e a segunda resposta não cria pagamento', async () => {
    const { c, faturaId, totalCentavos } = await comFaturaAberta();
    const ctx = ctxFinanceiro(c.db);
    await comCartao(c, ctx);
    const porta = portaFalsa('CONFIRMADA');

    const primeira = await pagarFaturaDaCentral(c.db, ctx, { faturaId }, ESCRITA, porta);
    assert.equal(primeira.ok, true, JSON.stringify(primeira));

    // Segundo clique: a fatura já está paga, e a recusa vem antes do gateway.
    const segunda = await pagarFaturaDaCentral(c.db, ctx, { faturaId }, ESCRITA, porta);
    assert.equal(segunda.ok, false);
    if (segunda.ok) throw new Error('inalcançável');
    assert.equal(segunda.motivo, 'fatura_ja_paga');
    assert.equal(porta.chamadas, 1, 'o gateway não é chamado de novo');
    assert.equal(pagamentosNoBanco(c.db, faturaId).length, 1);

    assert.equal(
      porta.pedidos[0]?.chaveIdempotencia,
      chaveDaCobranca(faturaId, totalCentavos, 1),
      'a chave é determinística dentro da rodada: fatura, saldo e rodada',
    );
  });

  test('depois de uma recusa, a tentativa seguinte é cobrança nova no gateway', async () => {
    // O contrário do teste acima, e o buraco que a revisão do portão da fase 5
    // achou: a chave não pode ser tão determinística a ponto de congelar a
    // recusa. Quem troca de cartão ou libera limite precisa de uma cobrança
    // nova, e não da resposta guardada da primeira.
    const { c, faturaId, totalCentavos } = await comFaturaAberta();
    const ctx = ctxFinanceiro(c.db);
    await comCartao(c, ctx);
    const porta = portaFalsa('RECUSADA');

    const primeira = await pagarFaturaDaCentral(c.db, ctx, { faturaId }, ESCRITA, porta);
    assert.equal(primeira.ok, false);
    if (primeira.ok) throw new Error('inalcançável');
    assert.equal(primeira.motivo, 'recusada');

    const segunda = await pagarFaturaDaCentral(c.db, ctx, { faturaId }, ESCRITA, porta);
    assert.equal(segunda.ok, false);
    if (segunda.ok) throw new Error('inalcançável');
    assert.equal(segunda.motivo, 'recusada', 'a porta falsa recusa sempre');

    assert.equal(porta.chamadas, 2, 'as duas tentativas chegam ao fornecedor');
    assert.equal(
      porta.pedidos[0]?.chaveIdempotencia,
      chaveDaCobranca(faturaId, totalCentavos, 1),
    );
    assert.equal(
      porta.pedidos[1]?.chaveIdempotencia,
      chaveDaCobranca(faturaId, totalCentavos, 2),
      'a falha gravada abre a rodada seguinte',
    );
    const cobrancas = porta.pedidos.map((p) => p.chaveIdempotencia);
    assert.equal(new Set(cobrancas).size, 2, 'duas chaves distintas, duas cobranças');

    const tentativas = tentativasNoBanco(c.db, faturaId);
    assert.equal(tentativas.length, 2);
    assert.ok(
      tentativas.every((t) => t.resultado === 'FALHA'),
      'as duas tentativas são falha de verdade, não eco da primeira',
    );
    assert.equal(pagamentosNoBanco(c.db, faturaId).length, 0);
  });

  test('cobrança já registrada em payments não vira segundo pagamento', async () => {
    const { c, faturaId, totalCentavos } = await comFaturaAberta();
    const ctx = ctxFinanceiro(c.db);
    await comCartao(c, ctx);

    // Metade da fatura já entrou por esta cobrança — foi o webhook que a
    // aplicou (tarefa 5.6), antes de a resposta da Central chegar.
    const metade = Math.floor(totalCentavos / 2);
    const iso = new Date(T0.getTime() + 110_000).toISOString();
    c.db.run(
      `INSERT INTO payments (id, organization_id, invoice_id, status, valor_centavos, meio,
                             origem, gateway_pagamento_id, recebido_em, criado_em, atualizado_em)
       VALUES ('pay_do_webhook', 'org_a', ?, 'PARCIAL', ?, 'CARTAO', 'GATEWAY',
               'cob_repetida', ?, ?, ?)`,
      [faturaId, metade, iso, iso, iso],
    );
    c.db.run('UPDATE invoices SET valor_pago_centavos = ? WHERE id = ?', [metade, faturaId]);

    // O gateway devolve a **mesma** cobrança, como manda a idempotência dele.
    const porta = portaFalsa('CONFIRMADA', { cobrancaId: 'cob_repetida' });
    const r = await pagarFaturaDaCentral(c.db, ctx, { faturaId }, ESCRITA, porta);

    assert.equal(r.ok, true, JSON.stringify(r));
    if (!r.ok) throw new Error('inalcançável');
    assert.equal(r.situacao, 'ja_registrado');
    assert.equal(r.valorCentavos, metade, 'o valor devolvido é o do pagamento que já consta');
    assert.equal(pagamentosNoBanco(c.db, faturaId).length, 1, 'continua um pagamento só');
    assert.equal(faturaNoBanco(c.db, faturaId)?.valor_pago_centavos, metade);
  });
});

describe('cobrança em curso trava a seguinte', () => {
  test('fatura em processamento recusa nova cobrança', async () => {
    const { c, faturaId } = await comFaturaAberta();
    const ctx = ctxFinanceiro(c.db);
    await comCartao(c, ctx);
    const porta = portaFalsa('PENDENTE');

    const primeira = await pagarFaturaDaCentral(c.db, ctx, { faturaId }, ESCRITA, porta);
    assert.equal(primeira.ok, true);

    const segunda = await pagarFaturaDaCentral(c.db, ctx, { faturaId }, ESCRITA, porta);
    assert.equal(segunda.ok, false);
    if (segunda.ok) throw new Error('inalcançável');
    assert.equal(segunda.motivo, 'cobranca_em_andamento');
    assert.equal(porta.chamadas, 1);
    assert.equal(tentativasNoBanco(c.db, faturaId).length, 1);
  });

  test('cobrança recusada pelo webhook destrava a fatura para nova tentativa', async () => {
    // O defeito que este teste barra: a tentativa `PENDENTE` é linha imutável e
    // nunca vira `FALHA`, então travar por ela deixaria a fatura sem pagamento
    // possível para sempre. Quem trava é o **estado da fatura**, que o webhook
    // devolve a `ABERTA` quando a cobrança é recusada.
    const { c, faturaId } = await comFaturaAberta();
    const ctx = ctxFinanceiro(c.db);
    await comCartao(c, ctx);

    const primeira = await pagarFaturaDaCentral(
      c.db,
      ctx,
      { faturaId },
      ESCRITA,
      portaFalsa('PENDENTE'),
    );
    assert.equal(primeira.ok, true, JSON.stringify(primeira));
    assert.equal(faturaNoBanco(c.db, faturaId)?.status, 'EM_PROCESSAMENTO');

    // O gateway recusou: a fatura volta a `ABERTA` e a tentativa pendente fica
    // no histórico, imutável.
    c.db.run(`UPDATE invoices SET status = 'ABERTA', status_em = ? WHERE id = ?`, [
      new Date(T0.getTime() + 300_000).toISOString(),
      faturaId,
    ]);

    const segunda = await pagarFaturaDaCentral(
      c.db,
      ctx,
      { faturaId },
      { ...ESCRITA, agora: new Date(T0.getTime() + 360_000) },
      portaFalsa('CONFIRMADA'),
    );
    assert.equal(segunda.ok, true, JSON.stringify(segunda));
    if (!segunda.ok) throw new Error('inalcançável');
    assert.equal(segunda.situacao, 'confirmado');
    assert.equal(faturaNoBanco(c.db, faturaId)?.status, 'PAGA');
    assert.equal(tentativasNoBanco(c.db, faturaId).length, 2);
  });

  test('fatura cancelada não aceita pagamento', async () => {
    const { c, faturaId } = await comFaturaAberta();
    const ctx = ctxFinanceiro(c.db);
    await comCartao(c, ctx);
    const iso = new Date(T0.getTime() + 300_000).toISOString();
    c.db.run(
      `UPDATE invoices SET status = 'CANCELADA', status_em = ?, cancelado_em = ?,
              cancelamento_motivo = 'Emitida em duplicidade.' WHERE id = ?`,
      [iso, iso, faturaId],
    );

    const r = await pagarFaturaDaCentral(
      c.db,
      ctx,
      { faturaId },
      ESCRITA,
      portaFalsa('CONFIRMADA'),
    );
    assert.equal(r.ok, false);
    if (r.ok) throw new Error('inalcançável');
    assert.equal(r.motivo, 'fatura_nao_pagavel');
  });
});

describe('sem gateway e sem cartão nada acontece', () => {
  test('gateway desligado recusa antes de qualquer leitura de fatura', async () => {
    const { c, faturaId } = await comFaturaAberta();
    const ctx = ctxFinanceiro(c.db);
    await comCartao(c, ctx);
    const desligado = criarPortaPagamentoDev({ agora: () => T0.toISOString() });

    const r = await pagarFaturaDaCentral(c.db, ctx, { faturaId }, ESCRITA, desligado);
    assert.equal(r.ok, false);
    if (r.ok) throw new Error('inalcançável');
    assert.equal(r.motivo, 'gateway_inativo');
    assert.equal(tentativasNoBanco(c.db, faturaId).length, 0);
  });

  test('empresa sem cartão não cobra', async () => {
    const { c, faturaId } = await comFaturaAberta();
    const ctx = ctxFinanceiro(c.db);

    const r = await pagarFaturaDaCentral(
      c.db,
      ctx,
      { faturaId },
      ESCRITA,
      portaFalsa('CONFIRMADA'),
    );
    assert.equal(r.ok, false);
    if (r.ok) throw new Error('inalcançável');
    assert.equal(r.motivo, 'sem_cartao');
  });

  test('cartão com validade vencida não cobra', async () => {
    const { c, faturaId } = await comFaturaAberta();
    const ctx = ctxFinanceiro(c.db);
    await comCartao(c, ctx);
    // O adaptador dev devolve validade futura; aqui ela é empurrada para trás.
    c.db.run('UPDATE payment_method_tokens SET validade_mes = 1, validade_ano = 2020', []);

    const r = await pagarFaturaDaCentral(
      c.db,
      ctx,
      { faturaId },
      ESCRITA,
      portaFalsa('CONFIRMADA'),
    );
    assert.equal(r.ok, false);
    if (r.ok) throw new Error('inalcançável');
    assert.equal(r.motivo, 'cartao_vencido');
  });
});

describe('auditoria na mesma transação', () => {
  test('o pagamento confirmado deixa autor, origem, valor anterior e novo', async () => {
    const { c, faturaId, totalCentavos } = await comFaturaAberta();
    const ctx = ctxFinanceiro(c.db);
    await comCartao(c, ctx);

    const r = await pagarFaturaDaCentral(
      c.db,
      ctx,
      { faturaId },
      ESCRITA,
      portaFalsa('CONFIRMADA'),
    );
    assert.equal(r.ok, true);

    const pagamento = pagamentosNoBanco(c.db, faturaId)[0];
    const eventos = eventosDaEntidade(c.db, 'payment', String(pagamento?.id));
    assert.equal(eventos.length, 1);
    const evento = eventos[0];
    assert.equal(evento?.acao, ACAO_PAGAMENTO.confirmado);
    assert.equal(evento?.organization_id, 'org_a');
    assert.equal(evento?.campo, 'valor_centavos');
    assert.equal(JSON.parse(String(evento?.valor_anterior)), 0);
    assert.equal(JSON.parse(String(evento?.valor_novo)), totalCentavos);
    assert.ok(evento?.ator_user_id, 'a trilha diz quem pagou');

    // Nenhum token de cartão em nenhum campo da trilha.
    const token = c.db.one<{ token: string }>(
      'SELECT token FROM payment_method_tokens LIMIT 1',
      [],
    )?.token;
    assert.ok(token);
    assert.ok(
      !JSON.stringify(evento).includes(String(token)),
      'o token de cobrança não é dado de auditoria',
    );
  });

  test('trilha que falha derruba o pagamento inteiro', async () => {
    const { c, faturaId } = await comFaturaAberta();
    const ctx = ctxFinanceiro(c.db);
    await comCartao(c, ctx);
    const db = bancoComTrilhaQuebrada(c.db);

    await assert.rejects(
      () => pagarFaturaDaCentral(db, ctx, { faturaId }, ESCRITA, portaFalsa('CONFIRMADA')),
      TrilhaQuebradaError,
    );

    assert.equal(pagamentosNoBanco(c.db, faturaId).length, 0);
    assert.equal(tentativasNoBanco(c.db, faturaId).length, 0);
    assert.equal(faturaNoBanco(c.db, faturaId)?.status, 'ABERTA');
  });
});

describe('isolamento entre empresas', () => {
  test('fatura de Beta não é paga pelo contexto de Alfa', async () => {
    const { c, faturaId: deBeta } = await comFaturaAberta('org_b');
    const ctxAlfa = ctxFinanceiro(c.db, 'org_a');
    await comCartao(c, ctxAlfa);

    const r = await pagarFaturaDaCentral(
      c.db,
      ctxAlfa,
      { faturaId: deBeta },
      ESCRITA,
      portaFalsa('CONFIRMADA'),
    );
    assert.equal(r.ok, false);
    if (r.ok) throw new Error('inalcançável');
    assert.equal(r.motivo, 'fatura_nao_encontrada');
    assert.equal(pagamentosNoBanco(c.db, deBeta).length, 0);
    assert.equal(faturaNoBanco(c.db, deBeta)?.status, 'ABERTA');
  });

  test('o histórico de Alfa não traz cobrança de Beta', async () => {
    const primeiro = await comFaturaAberta('org_a');
    const c = primeiro.c;
    const segundo = await comFaturaAberta('org_b', c);

    const ctxAlfa = ctxFinanceiro(c.db, 'org_a');
    const ctxBeta = ctxFinanceiro(c.db, 'org_b', 'org_b');
    await comCartao(c, ctxAlfa);
    await comCartao(c, ctxBeta);

    const pagaAlfa = await pagarFaturaDaCentral(
      c.db,
      ctxAlfa,
      { faturaId: primeiro.faturaId },
      ESCRITA,
      portaFalsa('CONFIRMADA'),
    );
    assert.equal(pagaAlfa.ok, true, JSON.stringify(pagaAlfa));
    const pagaBeta = await pagarFaturaDaCentral(
      c.db,
      ctxBeta,
      { faturaId: segundo.faturaId },
      ESCRITA,
      portaFalsa('CONFIRMADA'),
    );
    assert.equal(pagaBeta.ok, true, JSON.stringify(pagaBeta));

    const deAlfa = minhasCobrancas(c.db, ctxAlfa);
    assert.ok(deAlfa.porFatura[primeiro.faturaId], 'Alfa vê a própria cobrança');
    assert.equal(
      deAlfa.porFatura[segundo.faturaId],
      undefined,
      'a fatura de Beta não aparece no histórico de Alfa',
    );

    const deBeta = minhasCobrancas(c.db, ctxBeta);
    assert.equal(deBeta.porFatura[primeiro.faturaId], undefined);
    assert.ok(deBeta.porFatura[segundo.faturaId]);
  });
});

describe('guarda própria em cada função', () => {
  test('escopo da Flex não paga pela Central', async () => {
    const { c, faturaId } = await comFaturaAberta();
    await assert.rejects(
      () => pagarFaturaDaCentral(c.db, c.ctxFlex, { faturaId }, ESCRITA, portaFalsa('CONFIRMADA')),
      EscopoIncorretoError,
    );
  });

  test('perfil sem pagamento.gerenciar não paga', async () => {
    const { c, faturaId } = await comFaturaAberta();
    const tecnico = ctxComPapel(c.db, 'CLIENTE_TECNICO', 'org_a', { sufixo: 'tec' });

    const r = await pagarFaturaDaCentral(
      c.db,
      tecnico,
      { faturaId },
      ESCRITA,
      portaFalsa('CONFIRMADA'),
    );
    assert.equal(r.ok, false);
    if (r.ok) throw new Error('inalcançável');
    assert.equal(r.motivo, 'sem_permissao');
  });

  test('sem financeiro.ler o histórico não é lido', async () => {
    const { c } = await comFaturaAberta();
    const tecnico = ctxComPapel(c.db, 'CLIENTE_TECNICO', 'org_a', { sufixo: 'tec2' });
    assert.throws(() => minhasCobrancas(c.db, tecnico), PermissaoNegadaError);
  });

  test('escopo da Flex não lê o histórico da Central', async () => {
    const { c } = await comFaturaAberta();
    assert.throws(() => minhasCobrancas(c.db, c.ctxFlex), EscopoIncorretoError);
  });
});

describe('o histórico que a Central mostra', () => {
  test('tentativa com falha leva o motivo, e o pagamento leva o comprovante', async () => {
    const { c, faturaId } = await comFaturaAberta();
    const ctx = ctxFinanceiro(c.db);
    await comCartao(c, ctx);

    const recusada = await pagarFaturaDaCentral(
      c.db,
      ctx,
      { faturaId },
      ESCRITA,
      portaFalsa('RECUSADA'),
    );
    assert.equal(recusada.ok, false);

    const paga = await pagarFaturaDaCentral(
      c.db,
      ctx,
      { faturaId },
      { ...ESCRITA, agora: new Date(T0.getTime() + 180_000) },
      portaFalsa('CONFIRMADA'),
    );
    assert.equal(paga.ok, true, JSON.stringify(paga));

    const historico = minhasCobrancas(c.db, ctx);
    const daFatura = historico.porFatura[faturaId];
    assert.ok(daFatura);
    assert.equal(daFatura.tentativas.length, 2);
    assert.equal(historico.podePagar, true);

    const falha = daFatura.tentativas.find((t) => t.resultado === 'FALHA');
    assert.ok(falha, 'a falha aparece no histórico');
    assert.match(falha.falha ?? '', /limite/i);
    assert.equal(falha.meioRotulo, 'Cartão');

    assert.equal(daFatura.pagamentos.length, 1);
    assert.equal(daFatura.pagamentos[0]?.statusRotulo, 'Recebido');
    assert.match(daFatura.pagamentos[0]?.comprovanteReferencia ?? '', /comprovante/);
    assert.ok(daFatura.pagamentos[0]?.recebidoEm);
  });

  test('o histórico não entrega identificador de fornecedor nem autor interno', async () => {
    const { c, faturaId } = await comFaturaAberta();
    const ctx = ctxFinanceiro(c.db);
    await comCartao(c, ctx);
    const iso = new Date(T0.getTime() + 150_000).toISOString();
    c.db.run(
      `INSERT INTO payments (id, organization_id, invoice_id, status, valor_centavos, meio,
                             origem, justificativa, registrado_por_user_id, recebido_em,
                             criado_em, atualizado_em)
       VALUES ('pay_manual', 'org_a', ?, 'PARCIAL', 100, 'TRANSFERENCIA', 'MANUAL',
               'Lançado por Caio com base no extrato.', 'usr_f', ?, ?, ?)`,
      [faturaId, iso, iso, iso],
    );

    const historico = minhasCobrancas(c.db, ctx);
    const texto = JSON.stringify(historico);
    assert.ok(!texto.includes('usr_f'), 'autor interno não atravessa para o cliente');
    assert.ok(!texto.includes('Lançado por Caio'), 'justificativa interna não atravessa');
    assert.ok(!texto.includes('falso'), 'qual adaptador atende é assunto interno');
  });

  test('fatura sem cobrança nenhuma não tem entrada no histórico', async () => {
    const { c, faturaId } = await comFaturaAberta();
    const ctx = ctxFinanceiro(c.db);

    const historico = minhasCobrancas(c.db, ctx);
    assert.equal(historico.porFatura[faturaId], undefined);
    assert.equal(historico.podePagar, true);
  });
});

describe('o que a revisão da tarefa achou', () => {
  test('a mudança da fatura entra na trilha, com antes e depois', async () => {
    const { c, faturaId, totalCentavos } = await comFaturaAberta();
    const ctx = ctxFinanceiro(c.db);
    await comCartao(c, ctx);

    const r = await pagarFaturaDaCentral(
      c.db,
      ctx,
      { faturaId },
      ESCRITA,
      portaFalsa('CONFIRMADA'),
    );
    assert.equal(r.ok, true, JSON.stringify(r));

    const eventos = eventosDaEntidade(c.db, 'invoices', faturaId).filter(
      (e) => e.acao === ACAO_PAGAMENTO.confirmado,
    );
    // `registrarAlteracao` grava uma linha por campo mudado.
    const porCampo = new Map(eventos.map((e) => [e.campo, e]));
    const status = porCampo.get('status');
    const recebido = porCampo.get('valor_pago_centavos');
    assert.ok(status, 'a mudança de estado da fatura tem linha na trilha');
    assert.ok(recebido, 'a mudança do valor recebido tem linha na trilha');
    assert.match(String(status.valor_anterior), /ABERTA/);
    assert.match(String(status.valor_novo), /PAGA/);
    assert.match(String(recebido.valor_anterior), /^"?0"?$/);
    assert.match(String(recebido.valor_novo), new RegExp(String(totalCentavos)));
    assert.ok(status.ator_user_id, 'a trilha da fatura diz quem pagou');
  });

  test('a ida para em processamento também é auditada', async () => {
    const { c, faturaId } = await comFaturaAberta();
    const ctx = ctxFinanceiro(c.db);
    await comCartao(c, ctx);

    const r = await pagarFaturaDaCentral(c.db, ctx, { faturaId }, ESCRITA, portaFalsa('PENDENTE'));
    assert.equal(r.ok, true, JSON.stringify(r));

    const eventos = eventosDaEntidade(c.db, 'invoices', faturaId).filter(
      (e) => e.acao === ACAO_PAGAMENTO.tentativa,
    );
    const status = eventos.find((e) => e.campo === 'status');
    assert.ok(status, 'a ida para em processamento tem linha na trilha');
    assert.match(String(status.valor_anterior), /ABERTA/);
    assert.match(String(status.valor_novo), /EM_PROCESSAMENTO/);
  });

  test('nenhuma recusa devolve mensagem interna do fornecedor', async () => {
    const { c, faturaId, totalCentavos } = await comFaturaAberta();
    const ctx = ctxFinanceiro(c.db);
    await comCartao(c, ctx);

    const quebrada = portaFalsa('PENDENTE');
    quebrada.cobrar = async () => {
      throw new GatewayIndisponivelError('timeout', 'POST https://api.fornecedor.test/v1 falhou');
    };
    const falhou = await pagarFaturaDaCentral(c.db, ctx, { faturaId }, ESCRITA, quebrada);
    assert.equal(falhou.ok, false);
    if (falhou.ok) throw new Error('inalcançável');
    assert.equal(falhou.detalhe, undefined, 'erro do fornecedor não atravessa para o cliente');

    const divergente = portaFalsa('CONFIRMADA', { valorCentavos: totalCentavos - 1 });
    const recusou = await pagarFaturaDaCentral(c.db, ctx, { faturaId }, ESCRITA, divergente);
    assert.equal(recusou.ok, false);
    if (recusou.ok) throw new Error('inalcançável');
    assert.equal(recusou.detalhe, undefined, 'o nome do adaptador não atravessa para o cliente');
  });

  test('a fatura aponta a cobrança desta tentativa, e não só a primeira', async () => {
    const { c, faturaId } = await comFaturaAberta();
    const ctx = ctxFinanceiro(c.db);
    await comCartao(c, ctx);

    // Uma cobrança antiga já ficou registrada na fatura.
    c.db.run(`UPDATE invoices SET gateway_fatura_id = 'cob_antiga' WHERE id = ?`, [faturaId]);

    const porta = portaFalsa('PENDENTE');
    const r = await pagarFaturaDaCentral(c.db, ctx, { faturaId }, ESCRITA, porta);
    assert.equal(r.ok, true, JSON.stringify(r));

    // Sem isto, a confirmação da cobrança nova chega pelo webhook, não acha a
    // fatura por `gateway_fatura_id` e o dinheiro confirmado some.
    const apontada = faturaNoBanco(c.db, faturaId)?.gateway_fatura_id;
    assert.notEqual(apontada, 'cob_antiga', 'a fatura ficou presa na cobrança antiga');
    assert.match(String(apontada), /^pay_falso_/);
  });

  test('a fatura quitada pelo webhook não é anunciada como "ainda resta saldo"', async () => {
    const { c, faturaId, totalCentavos } = await comFaturaAberta();
    const ctx = ctxFinanceiro(c.db);
    await comCartao(c, ctx);

    // O webhook aplica o pagamento **durante** a chamada de rede: é a janela
    // real entre a leitura da fatura e a resposta do fornecedor.
    const porta = portaFalsa('CONFIRMADA');
    const cobrarOriginal = porta.cobrar.bind(porta);
    porta.cobrar = async (pedido) => {
      const resultado = await cobrarOriginal(pedido);
      const iso = new Date(T0.getTime() + 110_000).toISOString();
      c.db.run(
        `INSERT INTO payments (id, organization_id, invoice_id, status, valor_centavos, meio,
                               origem, gateway_pagamento_id, recebido_em, criado_em, atualizado_em)
         VALUES ('pay_do_webhook2', 'org_a', ?, 'RECEBIDO', ?, 'CARTAO', 'GATEWAY', ?, ?, ?, ?)`,
        [faturaId, totalCentavos, resultado.cobrancaId, iso, iso, iso],
      );
      c.db.run(
        `UPDATE invoices SET valor_pago_centavos = ?, status = 'PAGA', status_em = ?, pago_em = ?
          WHERE id = ?`,
        [totalCentavos, iso, iso, faturaId],
      );
      return resultado;
    };

    const r = await pagarFaturaDaCentral(c.db, ctx, { faturaId }, ESCRITA, porta);
    assert.equal(r.ok, true, JSON.stringify(r));
    if (!r.ok) throw new Error('inalcançável');
    assert.equal(r.situacao, 'ja_registrado');
    assert.equal(r.quitada, true, 'a fatura está paga, e a resposta tem de dizer isso');
    assert.equal(pagamentosNoBanco(c.db, faturaId).length, 1);
  });
});
