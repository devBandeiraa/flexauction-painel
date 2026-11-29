/**
 * Porta de emissão fiscal (seções 6.5 e 9, tarefa 5.13).
 *
 * O que estes testes protegem:
 *   1. a validação é da **porta**, não do adaptador: o emissor futuro não
 *      decide o que é nota válida, e o total que não fecha com os itens é
 *      recusado aqui;
 *   2. a integração nasce desligada, e desligada recusa emitir em voz alta;
 *   3. o adaptador de desenvolvimento não emite nada e recusa iniciar em
 *      produção;
 *   4. a nota nasce `PENDENTE` e nenhum caminho da interface a autoriza — quem
 *      autoriza é a prefeitura, e no `dev` é um método fora da interface;
 *   5. idempotência: dois pedidos com a mesma chave são uma nota só;
 *   6. nenhum dado de cartão atravessa a porta.
 */
import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { definirEscritor } from '../../lib/log.ts';
import { AdaptadorDeDesenvolvimentoEmProducaoError } from '../../lib/integracoes/porta.ts';
import { DadoSensivelDeCartaoError } from '../../lib/integracoes/pagamento/porta.ts';
import {
  EmissaoFiscalDesligadaError,
  EmissaoInvalidaError,
  STATUS_FISCAL,
  criarPortaFiscalDev,
  totalDosItens,
  validarPedidoDeCancelamento,
  validarPedidoDeEmissao,
  type PedidoDeEmissao,
} from '../../lib/integracoes/fiscal/index.ts';

definirEscritor(() => {});

function definirEnv(nome: string, valor: string | undefined): void {
  if (valor === undefined) Reflect.deleteProperty(process.env, nome);
  else process.env[nome] = valor;
}

const MIL = 100_000;

function pedido(parcial: Partial<PedidoDeEmissao> = {}): PedidoDeEmissao {
  const itens = parcial.itens ?? [
    { descricao: 'Mensalidade da plataforma', quantidade: 1, valorUnitarioCentavos: 12 * MIL },
  ];
  return {
    referencia: { organizacaoId: 'org_a', faturaId: 'inv_1', competencia: '2026-11' },
    tomador: { razaoSocial: 'Alfa Leilões Ltda', cnpj: '11111111000191' },
    valorTotalCentavos: parcial.valorTotalCentavos ?? totalDosItens(itens),
    chaveIdempotencia: 'nota-inv_1',
    ...parcial,
    // Depois do espalhamento, para que `itens` e `valorTotalCentavos` continuem
    // sendo a mesma lista quando só um dos dois vier em `parcial`.
    itens,
  };
}

function portaAtiva() {
  return criarPortaFiscalDev({ ativa: true });
}

describe('porta fiscal (tarefa 5.13)', () => {
  test('a porta nasce desligada e recusa emitir em voz alta', async () => {
    const porta = criarPortaFiscalDev();
    assert.equal(porta.ativa, false);
    assert.equal(porta.realizaOperacaoReal, false);
    await assert.rejects(() => porta.emitir(pedido()), EmissaoFiscalDesligadaError);
    await assert.rejects(
      () => porta.cancelar({ documentoId: 'nf_1', motivo: 'motivo bastante longo', chaveIdempotencia: 'c1' }),
      EmissaoFiscalDesligadaError,
    );
  });

  test('recusa iniciar em produção', () => {
    definirEnv('NODE_ENV', 'production');
    try {
      assert.throws(() => criarPortaFiscalDev(), AdaptadorDeDesenvolvimentoEmProducaoError);
    } finally {
      definirEnv('NODE_ENV', 'test');
    }
  });

  test('o total da nota tem de ser a soma dos itens', () => {
    assert.throws(
      () => validarPedidoDeEmissao(pedido({ valorTotalCentavos: 13 * MIL })),
      EmissaoInvalidaError,
    );
    // E a soma é de centavos inteiros, item por item.
    assert.equal(
      totalDosItens([
        { descricao: 'a', quantidade: 3, valorUnitarioCentavos: 33 },
        { descricao: 'b', quantidade: 1, valorUnitarioCentavos: 1 },
      ]),
      100,
    );
    validarPedidoDeEmissao(pedido());
  });

  test('recusa pedido sem empresa, sem fatura, sem competência, sem item ou sem chave', () => {
    const casos: Array<Partial<PedidoDeEmissao>> = [
      { referencia: { organizacaoId: '', faturaId: 'inv_1', competencia: '2026-11' } },
      { referencia: { organizacaoId: 'org_a', faturaId: '', competencia: '2026-11' } },
      { referencia: { organizacaoId: 'org_a', faturaId: 'inv_1', competencia: '2026-13' } },
      { referencia: { organizacaoId: 'org_a', faturaId: 'inv_1', competencia: '2026-11-01' } },
      { tomador: { razaoSocial: '   ', cnpj: '11111111000191' } },
      { tomador: { razaoSocial: 'Alfa', cnpj: '111' } },
      { itens: [] },
      { itens: [{ descricao: '', quantidade: 1, valorUnitarioCentavos: 1 }] },
      { itens: [{ descricao: 'a', quantidade: 0, valorUnitarioCentavos: 1 }] },
      { itens: [{ descricao: 'a', quantidade: 1.5, valorUnitarioCentavos: 1 }] },
      { itens: [{ descricao: 'a', quantidade: 1, valorUnitarioCentavos: 10.5 }] },
      { chaveIdempotencia: '  ' },
    ];
    for (const caso of casos) {
      assert.throws(
        () => validarPedidoDeEmissao(pedido(caso)),
        EmissaoInvalidaError,
        JSON.stringify(caso),
      );
    }
  });

  test('nenhum dado de cartão atravessa a porta fiscal', () => {
    // Número de cartão colado na observação da nota: a varredura da porta de
    // pagamento vale aqui também, porque a nota vai para a contabilidade.
    assert.throws(
      () => validarPedidoDeEmissao(pedido({ observacao: 'Cartão 4111 1111 1111 1111' })),
      DadoSensivelDeCartaoError,
    );
    assert.throws(
      () =>
        validarPedidoDeCancelamento({
          documentoId: 'nf_1',
          motivo: 'cancelado por pedido do cliente',
          chaveIdempotencia: 'cvv 123',
          // @ts-expect-error — campo proibido por nome, que é o ponto do teste
          cvv: '123',
        }),
      DadoSensivelDeCartaoError,
    );
    // O CNPJ do tomador tem 14 dígitos e **não** é confundido com PAN.
    validarPedidoDeEmissao(pedido());
  });

  test('cancelamento exige motivo escrito e chave', () => {
    assert.throws(
      () => validarPedidoDeCancelamento({ documentoId: 'nf_1', motivo: 'erro', chaveIdempotencia: 'c' }),
      EmissaoInvalidaError,
    );
    assert.throws(
      () =>
        validarPedidoDeCancelamento({
          documentoId: 'nf_1',
          motivo: 'cancelado por pedido do cliente',
          chaveIdempotencia: '',
        }),
      EmissaoInvalidaError,
    );
    validarPedidoDeCancelamento({
      documentoId: 'nf_1',
      motivo: 'cancelado por pedido do cliente',
      chaveIdempotencia: 'c1',
    });
  });

  test('a nota nasce PENDENTE e a interface não tem como autorizá-la', async () => {
    const porta = portaAtiva();
    const nota = await porta.emitir(pedido());
    assert.equal(nota.status, 'PENDENTE');
    assert.equal(nota.repetida, false);
    assert.equal(nota.numero, undefined);
    assert.ok(STATUS_FISCAL.includes(nota.status));
    // Nenhum método da interface avança o estado: só os três da porta existem
    // para quem a recebe como `PortaFiscal`.
    assert.deepEqual(
      ['emitir', 'consultar', 'cancelar'].filter((m) => typeof (porta as Record<string, unknown>)[m] === 'function'),
      ['emitir', 'consultar', 'cancelar'],
    );

    const autorizada = porta.simularAutorizacao(nota.documentoId);
    assert.equal(autorizada.status, 'AUTORIZADA');
    assert.match(autorizada.numero ?? '', /^\d{6}$/);
    assert.equal(autorizada.serie, 'DEV');
    assert.ok(autorizada.referenciaPdf?.startsWith('dev://'));

    const consultada = await porta.consultar(nota.documentoId);
    assert.equal(consultada?.status, 'AUTORIZADA');
    assert.equal(await porta.consultar('nf_inexistente'), null);
  });

  test('duas emissões com a mesma chave são uma nota só', async () => {
    const porta = portaAtiva();
    const primeira = await porta.emitir(pedido());
    const segunda = await porta.emitir(pedido());
    assert.equal(segunda.documentoId, primeira.documentoId);
    assert.equal(segunda.repetida, true);
    assert.equal(porta.emissoes().length, 1);
  });

  test('cancelar é idempotente, e nota rejeitada não se cancela', async () => {
    const porta = portaAtiva();
    const nota = await porta.emitir(pedido());
    porta.simularAutorizacao(nota.documentoId);

    const motivo = 'cancelada por erro de competência';
    const cancelada = await porta.cancelar({
      documentoId: nota.documentoId,
      motivo,
      chaveIdempotencia: 'c1',
    });
    assert.equal(cancelada.status, 'CANCELADA');
    assert.ok(cancelada.canceladaEm);
    const denovo = await porta.cancelar({
      documentoId: nota.documentoId,
      motivo,
      chaveIdempotencia: 'c2',
    });
    assert.equal(denovo.repetida, true);

    const outra = await porta.emitir(pedido({ chaveIdempotencia: 'nota-inv_2' }));
    porta.simularRejeicao(outra.documentoId, 'E42', 'código de serviço inválido');
    await assert.rejects(
      () => porta.cancelar({ documentoId: outra.documentoId, motivo, chaveIdempotencia: 'c3' }),
      EmissaoInvalidaError,
    );
  });

  test('cancelar e consultar documento inexistente não inventam nota', async () => {
    const porta = portaAtiva();
    await assert.rejects(
      () =>
        porta.cancelar({
          documentoId: 'nf_que_nao_existe',
          motivo: 'cancelada por erro de competência',
          chaveIdempotencia: 'c1',
        }),
      EmissaoInvalidaError,
    );
    assert.equal(await porta.consultar('nf_que_nao_existe'), null);
  });

  test('id de documento com corrida longa de dígitos não é confundido com cartão', async () => {
    // Regressão da junção da 5.13: o id da porta fiscal é "nf_" seguido de 32
    // dígitos hex, e treze dígitos seguidos caem ali por sorte. A varredura de
    // PAN recusava a nota em dia aleatório.
    const porta = portaAtiva();
    const nota = await porta.emitir(pedido());
    porta.simularAutorizacao(nota.documentoId);
    const cancelada = await porta.cancelar({
      documentoId: 'nf_1234567890123456789012345678901a',
      motivo: 'cancelada por erro de competência',
      chaveIdempotencia: 'cx',
    }).catch((erro) => erro);
    // Recusa por documento inexistente, não por suspeita de PAN.
    assert.equal((cancelada as Error).name, 'EmissaoInvalidaError');
  });
});
