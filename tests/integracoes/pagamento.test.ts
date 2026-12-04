/**
 * Porta do gateway de pagamento (tarefa 5.2).
 *
 * O que estes testes cobram é o contrato da **interface**, não o fornecedor:
 *
 *  - número de cartão e CVV não entram, nem por campo nomeado, nem escondidos
 *    em texto livre, nem aninhados em objeto;
 *  - nenhuma operação de dinheiro acontece sem chave de idempotência, e o
 *    reenvio da mesma chave devolve a mesma cobrança em vez de cobrar de novo;
 *  - a cobrança nasce pendente: confirmar é ato de fora, e a interface não
 *    oferece caminho para a aplicação confirmar sozinha;
 *  - estorno exige motivo escrito e só alcança cobrança confirmada;
 *  - o adaptador `dev` recusa iniciar em produção e declara que não realiza
 *    operação real;
 *  - a tradução de estado do gateway para estado de pagamento da plataforma é
 *    total: todo valor da lista tem destino declarado.
 */
import { test, describe, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import {
  CobrancaInvalidaError,
  DadoSensivelDeCartaoError,
  MOEDAS,
  STATUS_COBRANCA,
  STATUS_COBRANCA_PARA_PAGAMENTO,
  criarPortaPagamentoDev,
  definirPortaPagamento,
  pagamentoAtivo,
  pareceNumeroDeCartao,
  portaPagamento,
  validarEntradaDeCartao,
  type PedidoDeCobranca,
  type PortaPagamentoDev,
} from '../../lib/integracoes/pagamento/index.ts';
import { criarPortaWebhookDev } from '../../lib/integracoes/pagamento/webhook-dev.ts';
import { AdaptadorDeDesenvolvimentoEmProducaoError } from '../../lib/integracoes/porta.ts';
import { STATUS_PAGAMENTO } from '../../lib/dominio/financeiro.ts';

const T0 = '2026-11-28T12:00:00.000Z';

/** Mesmo apoio dos outros testes de integração: `process.env` é só leitura no tipo. */
function definirEnv(nome: string, valor: string | undefined): void {
  if (valor === undefined) Reflect.deleteProperty(process.env, nome);
  else Reflect.set(process.env, nome, valor);
}

function porta(): PortaPagamentoDev {
  return criarPortaPagamentoDev({ agora: () => T0 });
}

const CLIENTE = {
  organizacaoId: 'org_a',
  razaoSocial: 'Leiloeira Exemplo Ltda',
  cnpj: '11111111000191',
  emailCobranca: 'financeiro@exemplo.test',
};

function pedido(extras: Partial<PedidoDeCobranca> = {}): PedidoDeCobranca {
  return {
    referencia: { organizacaoId: 'org_a', faturaId: 'inv_1' },
    valorCentavos: 250_000,
    moeda: 'BRL',
    meio: 'CARTAO',
    descricao: 'Mensalidade 12/2026',
    token: 'tok_dev_abc',
    clienteId: 'cus_dev_1',
    chaveIdempotencia: 'inv_1:1',
    ...extras,
  };
}

afterEach(() => definirPortaPagamento(null));

describe('porta de pagamento — o cartão não passa por aqui', () => {
  test('a interface não tem campo para número de cartão nem para CVV', () => {
    // Prova pelo tipo: o pedido de tokenização só aceita token de checkout.
    // Se alguém acrescentar um campo de PAN, a validação abaixo o recusa.
    assert.throws(
      () =>
        validarEntradaDeCartao({
          tokenDeCheckout: 'chk_1',
          numeroCartao: '4111111111111111',
        }),
      DadoSensivelDeCartaoError,
    );
    assert.throws(() => validarEntradaDeCartao({ cvv: '123' }), DadoSensivelDeCartaoError);
    assert.throws(() => validarEntradaDeCartao({ cvc: '123' }), DadoSensivelDeCartaoError);
    assert.throws(
      () => validarEntradaDeCartao({ pagamento: { card_number: '1' } }),
      DadoSensivelDeCartaoError,
    );
  });

  test('PAN escondido em texto livre também é recusado', () => {
    assert.ok(pareceNumeroDeCartao('4111111111111111'));
    assert.ok(pareceNumeroDeCartao('4111 1111 1111 1111'));
    assert.ok(pareceNumeroDeCartao('4111-1111-1111-1111'));
    // Treze dígitos é o menor cartão que existe.
    assert.ok(pareceNumeroDeCartao('4111111111111'));
    // Doze dígitos não é cartão.
    assert.ok(!pareceNumeroDeCartao('411111111111'));
    // CNPJ tem 14 e cai na mesma faixa de um PAN: no campo próprio ele passa
    // (a conferência ali é de formato), em texto livre não.
    validarEntradaDeCartao({ cnpj: '11111111000191' });
    assert.throws(
      () => validarEntradaDeCartao({ descricao: '11111111000191' }),
      DadoSensivelDeCartaoError,
    );
    assert.throws(
      () => validarEntradaDeCartao({ descricao: 'cobrar no 4111 1111 1111 1111' }),
      DadoSensivelDeCartaoError,
    );
    assert.throws(
      () => validarEntradaDeCartao(['ok', { nota: '4111111111111111' }]),
      DadoSensivelDeCartaoError,
    );
  });

  test('id e número de fatura da própria Flex não contam como cartão', () => {
    // `prefixo_` + 32 hex com treze dígitos seguidos: a forma de `novoId` que
    // a varredura confundia com PAN, e o número `FAT-AAAAMM-XXXXXXXX` cujo
    // trecho hex começa com sete dígitos. A fatura com esse id nunca podia ser
    // paga com cartão (achado da suíte de isolamento financeiro).
    const fatura = 'fat_1234567890123abcdefabcdefabcdefa';
    const assinatura = 'sub_9876543210987abcdefabcdefabcdefa';
    const nota = 'nf_1234567890123abcdefabcdefabcdefa';
    const numero = 'FAT-202612-1234567A';
    for (const valor of [fatura, assinatura, nota, numero]) {
      assert.ok(!pareceNumeroDeCartao(valor), valor);
    }

    // O pedido de cobrança como o pagamento da Central o monta: id da fatura e
    // da assinatura na referência, número na descrição, id na chave.
    validarEntradaDeCartao(
      pedido({
        referencia: { organizacaoId: 'org_a', faturaId: fatura, assinaturaId: assinatura },
        descricao: `Flex Auction · fatura ${numero}`,
        chaveIdempotencia: `fatura:${fatura}:saldo:250000:rodada:1`,
      }),
      'cobranca',
    );
  });

  test('cartão ao lado de um id da Flex continua recusado', () => {
    const fatura = 'fat_1234567890123abcdefabcdefabcdefa';
    // Na mesma frase do número da fatura.
    assert.throws(
      () =>
        validarEntradaDeCartao({
          descricao: 'fatura FAT-202612-ABCDEF12, cartão 4111 1111 1111 1111',
        }),
      DadoSensivelDeCartaoError,
    );
    // Colado ao id: a forma deixa de ser a de um id, e o texto inteiro é varrido.
    assert.ok(pareceNumeroDeCartao(`${fatura}4111111111111111`));
    // Parecido com id, mas fora da forma exata: não é dispensado.
    assert.ok(pareceNumeroDeCartao('fat_4111111111111111'));
    assert.ok(pareceNumeroDeCartao('FAT-202612-4111111111111111'));
  });

  test('a cobrança recusa descrição com cartão dentro', async () => {
    const p = porta();
    await assert.rejects(
      () => p.cobrar(pedido({ descricao: 'cartao 4111111111111111' })),
      DadoSensivelDeCartaoError,
    );
  });

  test('tokenizar devolve token, bandeira e quatro dígitos — nada mais', async () => {
    const p = porta();
    const cartao = await p.tokenizarCartao({
      organizacaoId: 'org_a',
      clienteId: 'cus_dev_1',
      tokenDeCheckout: 'chk_abc',
      principal: true,
    });
    assert.match(cartao.token, /^tok_dev_/);
    assert.match(cartao.ultimosDigitos, /^\d{4}$/);
    assert.deepEqual(
      Object.keys(cartao).sort(),
      ['bandeira', 'token', 'ultimosDigitos'].sort(),
    );
    assert.ok(!pareceNumeroDeCartao(cartao.token));
  });

  test('tokenizar sem token de checkout não acontece', async () => {
    const p = porta();
    await assert.rejects(
      () =>
        p.tokenizarCartao({
          organizacaoId: 'org_a',
          clienteId: 'cus_dev_1',
          tokenDeCheckout: '  ',
          principal: false,
        }),
      CobrancaInvalidaError,
    );
  });

  test('o mesmo token de checkout da mesma empresa devolve o mesmo cartão', async () => {
    const p = porta();
    const um = await p.tokenizarCartao({
      organizacaoId: 'org_a',
      clienteId: 'cus_dev_1',
      tokenDeCheckout: 'chk_abc',
      principal: true,
    });
    const dois = await p.tokenizarCartao({
      organizacaoId: 'org_a',
      clienteId: 'cus_dev_1',
      tokenDeCheckout: 'chk_abc',
      principal: false,
    });
    assert.equal(um.token, dois.token);
    // Empresa diferente, token diferente: o token não atravessa empresas.
    const outra = await p.tokenizarCartao({
      organizacaoId: 'org_b',
      clienteId: 'cus_dev_2',
      tokenDeCheckout: 'chk_abc',
      principal: true,
    });
    assert.notEqual(um.token, outra.token);
  });
});

describe('porta de pagamento — cobrar, consultar, estornar', () => {
  test('cobrança nasce pendente, e a interface não oferece como confirmá-la', async () => {
    const p = porta();
    const r = await p.cobrar(pedido());
    assert.equal(r.status, 'PENDENTE');
    assert.equal(r.repetida, false);
    // Nenhum meio devolve cobrança já confirmada: confirmar é ato de fora,
    // e `simularConfirmacao` existe só no adaptador de desenvolvimento (o
    // tipo `PortaPagamento` não o declara, então nenhum caminho de produção o
    // alcança).
    const pix = await p.cobrar(
      pedido({ meio: 'PIX', token: undefined, vencimentoEm: '2026-12-10', chaveIdempotencia: 'inv_1:2' }),
    );
    const boleto = await p.cobrar(
      pedido({ meio: 'BOLETO', token: undefined, vencimentoEm: '2026-12-10', chaveIdempotencia: 'inv_1:3' }),
    );
    assert.deepEqual([pix.status, boleto.status], ['PENDENTE', 'PENDENTE']);
    assert.equal(typeof (p as { simularConfirmacao?: unknown }).simularConfirmacao, 'function');
  });

  test('a mesma chave de idempotência não cobra duas vezes', async () => {
    const p = porta();
    const um = await p.cobrar(pedido());
    const dois = await p.cobrar(pedido({ valorCentavos: 999_999 }));
    assert.equal(dois.cobrancaId, um.cobrancaId);
    assert.equal(dois.repetida, true);
    assert.equal(dois.valorCentavos, 250_000);
    assert.equal(p.cobrancas().length, 1);
  });

  test('cobrança sem chave de idempotência não sai', async () => {
    const p = porta();
    await assert.rejects(
      () => p.cobrar(pedido({ chaveIdempotencia: '' })),
      /chave de idempotência/,
    );
  });

  test('valor tem de ser inteiro em centavos, maior que zero', async () => {
    const p = porta();
    await assert.rejects(() => p.cobrar(pedido({ valorCentavos: 0 })), CobrancaInvalidaError);
    await assert.rejects(() => p.cobrar(pedido({ valorCentavos: -5 })), CobrancaInvalidaError);
    await assert.rejects(() => p.cobrar(pedido({ valorCentavos: 10.5 })), CobrancaInvalidaError);
  });

  test('cartão exige token; Pix e boleto exigem vencimento', async () => {
    const p = porta();
    await assert.rejects(() => p.cobrar(pedido({ token: undefined })), /token do cartão/);
    await assert.rejects(
      () => p.cobrar(pedido({ meio: 'PIX', token: undefined })),
      /exigem vencimento/,
    );
    const pix = await p.cobrar(
      pedido({ meio: 'PIX', token: undefined, vencimentoEm: '2026-12-10' }),
    );
    assert.equal(pix.instrucoesDePagamento?.tipo, 'PIX');
    await assert.rejects(
      () =>
        p.cobrar(
          pedido({
            meio: 'BOLETO',
            token: undefined,
            vencimentoEm: '10/12/2026',
            chaveIdempotencia: 'inv_1:2',
          }),
        ),
      /AAAA-MM-DD/,
    );
  });

  test('consultar devolve a cobrança, e nada para id desconhecido', async () => {
    const p = porta();
    const r = await p.cobrar(pedido());
    assert.equal((await p.consultar(r.cobrancaId))?.cobrancaId, r.cobrancaId);
    assert.equal(await p.consultar('pay_dev_inexistente'), null);
  });

  test('confirmação muda o estado e traz comprovante', async () => {
    const p = porta();
    const r = await p.cobrar(pedido());
    const confirmada = p.simularConfirmacao(r.cobrancaId);
    assert.equal(confirmada.status, 'CONFIRMADA');
    assert.equal(confirmada.confirmadaEm, T0);
    assert.ok(confirmada.comprovanteReferencia);
    assert.throws(() => p.simularConfirmacao(r.cobrancaId), /não se confirma de novo/);
  });

  test('recusa traz código e motivo, e não vira confirmação depois', async () => {
    const p = porta();
    const r = await p.cobrar(pedido());
    const recusada = p.simularRecusa(r.cobrancaId, 'cartao_recusado', 'Emissor recusou.');
    assert.equal(recusada.status, 'RECUSADA');
    assert.equal(recusada.recusaCodigo, 'cartao_recusado');
    assert.throws(() => p.simularConfirmacao(r.cobrancaId), /não se confirma de novo/);
  });

  test('estorno exige motivo escrito e cobrança confirmada', async () => {
    const p = porta();
    const r = await p.cobrar(pedido());
    await assert.rejects(
      () => p.estornar({ cobrancaId: r.cobrancaId, motivo: 'erro', chaveIdempotencia: 'e1' }),
      /motivo escrito/,
    );
    await assert.rejects(
      () =>
        p.estornar({
          cobrancaId: r.cobrancaId,
          motivo: 'Cobrança em duplicidade apurada na conciliação.',
          chaveIdempotencia: 'e1',
        }),
      /cobrança confirmada/,
    );
    p.simularConfirmacao(r.cobrancaId);
    const estorno = await p.estornar({
      cobrancaId: r.cobrancaId,
      motivo: 'Cobrança em duplicidade apurada na conciliação.',
      chaveIdempotencia: 'e1',
    });
    assert.equal(estorno.valorCentavos, 250_000);
    assert.equal(estorno.repetida, false);
    assert.equal((await p.consultar(r.cobrancaId))?.status, 'ESTORNADA');
  });

  test('o mesmo estorno não devolve dinheiro duas vezes', async () => {
    const p = porta();
    const r = await p.cobrar(pedido());
    p.simularConfirmacao(r.cobrancaId);
    const pedidoDeEstorno = {
      cobrancaId: r.cobrancaId,
      motivo: 'Cobrança em duplicidade apurada na conciliação.',
      chaveIdempotencia: 'e1',
    };
    const um = await p.estornar(pedidoDeEstorno);
    const dois = await p.estornar(pedidoDeEstorno);
    assert.equal(dois.estornoId, um.estornoId);
    assert.equal(dois.repetida, true);
  });

  test('estornos parciais acumulam: ninguém devolve mais do que cobrou', async () => {
    const p = porta();
    const r = await p.cobrar(pedido());
    p.simularConfirmacao(r.cobrancaId);
    await p.estornar({
      cobrancaId: r.cobrancaId,
      valorCentavos: 200_000,
      motivo: 'Primeiro estorno parcial acordado.',
      chaveIdempotencia: 'e1',
    });
    await assert.rejects(
      () =>
        p.estornar({
          cobrancaId: r.cobrancaId,
          valorCentavos: 200_000,
          motivo: 'Segundo estorno parcial, que passaria do total.',
          chaveIdempotencia: 'e2',
        }),
      /maior que a cobrança/,
    );
    // O que fecha o valor inteiro encerra a cobrança.
    await p.estornar({
      cobrancaId: r.cobrancaId,
      valorCentavos: 50_000,
      motivo: 'Estorno do saldo restante.',
      chaveIdempotencia: 'e3',
    });
    assert.equal((await p.consultar(r.cobrancaId))?.status, 'ESTORNADA');
  });

  test('estorno parcial mantém a cobrança confirmada', async () => {
    const p = porta();
    const r = await p.cobrar(pedido());
    p.simularConfirmacao(r.cobrancaId);
    await p.estornar({
      cobrancaId: r.cobrancaId,
      valorCentavos: 50_000,
      motivo: 'Desconto acordado depois da emissão.',
      chaveIdempotencia: 'e1',
    });
    assert.equal((await p.consultar(r.cobrancaId))?.status, 'CONFIRMADA');
    await assert.rejects(
      () =>
        p.estornar({
          cobrancaId: r.cobrancaId,
          valorCentavos: 500_000,
          motivo: 'Tentativa de estorno maior que a cobrança.',
          chaveIdempotencia: 'e2',
        }),
      /maior que a cobrança/,
    );
  });

  test('criar cliente exige CNPJ de 14 dígitos e e-mail plausível', async () => {
    const p = porta();
    await assert.rejects(
      () => p.criarCliente({ ...CLIENTE, cnpj: '111' }),
      /14 dígitos/,
    );
    await assert.rejects(
      () => p.criarCliente({ ...CLIENTE, emailCobranca: 'sem-arroba' }),
      /e-mail de cobrança/,
    );
    const cliente = await p.criarCliente(CLIENTE);
    assert.match(cliente.clienteId, /^cus_dev_/);
    // Duas chamadas, um cliente: a empresa não ganha dois cadastros no gateway.
    assert.equal((await p.criarCliente(CLIENTE)).clienteId, cliente.clienteId);
    assert.equal(p.clientes().length, 1);
  });
});

describe('porta de pagamento — escolha do adaptador e produção', () => {
  test('o adaptador dev declara que não realiza operação real e nasce desligado', () => {
    const p = porta();
    assert.equal(p.adaptador, 'dev');
    assert.equal(p.realizaOperacaoReal, false);
    assert.equal(p.ativa, false);
    assert.ok((MOEDAS as readonly string[]).includes(p.moeda));
  });

  test('o adaptador dev recusa iniciar em produção', () => {
    const antes = process.env.NODE_ENV;
    try {
      definirEnv('NODE_ENV', 'production');
      assert.throws(() => criarPortaPagamentoDev(), AdaptadorDeDesenvolvimentoEmProducaoError);
      // O adaptador de webhook é a outra metade da porta e tem a mesma trava
      // (apontado na revisão do portão da fase 5, que notou a falta do teste).
      assert.throws(() => criarPortaWebhookDev(), AdaptadorDeDesenvolvimentoEmProducaoError);
    } finally {
      definirEnv('NODE_ENV', antes);
    }
  });

  test('os dois adaptadores dev recusam endereço público, mesmo sem NODE_ENV', () => {
    const antesNode = process.env.NODE_ENV;
    const antesUrl = process.env.APP_URL;
    try {
      definirEnv('NODE_ENV', undefined);
      definirEnv('APP_URL', 'https://gestao.flexauction.com.br');
      assert.throws(() => criarPortaPagamentoDev(), AdaptadorDeDesenvolvimentoEmProducaoError);
      assert.throws(() => criarPortaWebhookDev(), AdaptadorDeDesenvolvimentoEmProducaoError);
    } finally {
      definirEnv('APP_URL', antesUrl);
      definirEnv('NODE_ENV', antesNode);
    }
  });

  test('pagamentoAtivo é falso com adaptador que não cobra, mesmo ligado', () => {
    const antes = process.env.PAGAMENTO_ATIVA;
    try {
      definirEnv('PAGAMENTO_ATIVA', '1');
      definirPortaPagamento(porta());
      assert.equal(pagamentoAtivo(), false);
    } finally {
      definirEnv('PAGAMENTO_ATIVA', antes);
    }
  });

  test('adaptador desconhecido falha ao escolher, com a lista do que existe', () => {
    const antes = process.env.PAGAMENTO_ADAPTADOR;
    try {
      definirEnv('PAGAMENTO_ADAPTADOR', 'stripe');
      definirPortaPagamento(null);
      assert.throws(() => portaPagamento(), /Adaptador "stripe" não existe/);
    } finally {
      definirEnv('PAGAMENTO_ADAPTADOR', antes);
      definirPortaPagamento(null);
    }
  });
});

describe('porta de pagamento — tradução para o estado da plataforma', () => {
  test('todo estado do gateway tem destino declarado', () => {
    for (const status of STATUS_COBRANCA) {
      assert.ok(
        status in STATUS_COBRANCA_PARA_PAGAMENTO,
        `o estado ${status} não tem tradução declarada`,
      );
      const destino = STATUS_COBRANCA_PARA_PAGAMENTO[status];
      assert.ok(
        destino === null || (STATUS_PAGAMENTO as readonly string[]).includes(destino),
        `a tradução de ${status} não é um estado de pagamento da plataforma`,
      );
    }
  });

  test('cobrança recusada ou cancelada não vira pagamento', () => {
    assert.equal(STATUS_COBRANCA_PARA_PAGAMENTO.RECUSADA, null);
    assert.equal(STATUS_COBRANCA_PARA_PAGAMENTO.CANCELADA, null);
    assert.equal(STATUS_COBRANCA_PARA_PAGAMENTO.CONFIRMADA, 'RECEBIDO');
  });
});
