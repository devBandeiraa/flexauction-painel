/**
 * Adaptador de desenvolvimento da porta de pagamento.
 *
 * **Não cobra ninguém.** Nenhum centavo sai de lugar algum: o adaptador guarda
 * cobranças numa caixa em memória, que o teste inspeciona, e recusa iniciar com
 * `NODE_ENV=production` — deploy que esquecer de trocar `PAGAMENTO_ADAPTADOR`
 * falha ao subir, em vez de dizer ao cliente que a fatura foi paga.
 *
 * ---------------------------------------------------------------------------
 * Por que a cobrança nasce PENDENTE e ninguém confirma sozinho
 * ---------------------------------------------------------------------------
 * No gateway real, confirmar é ato de fora: quem confirma é o banco do pagador,
 * e a notícia chega por webhook. Aqui o avanço é `simularConfirmacao`,
 * `simularRecusa` e `simularExpiracaoPix`, que **não** existem na interface
 * `PortaPagamento`: assim nenhum caminho de produção consegue confirmar um
 * pagamento por conta própria, nem por engano, nem no teste de outro módulo.
 *
 * Fosse o contrário — cobrança que nasce confirmada — a fase 5 inteira seria
 * escrita e testada contra um mundo em que cobrança nunca falha, que é
 * exatamente o mundo que não existe.
 *
 * ---------------------------------------------------------------------------
 * O cartão
 * ---------------------------------------------------------------------------
 * `tokenizarCartao` devolve um token opaco com prefixo `tok_dev_`, bandeira
 * `DEV` e quatro dígitos derivados por hash do token de checkout. Não há número
 * de cartão para derivar — e é esse o ponto: o adaptador não tem acesso ao PAN
 * porque ninguém tem, deste lado.
 */
import { createHash, randomUUID } from 'node:crypto';
import { log } from '../../log.ts';
import { recusarEmProducao } from '../porta.ts';
import {
  CobrancaInvalidaError,
  validarClienteParaGateway,
  validarPedidoDeCobranca,
  validarPedidoDeEstorno,
  validarPedidoDeTokenizacao,
  type CartaoTokenizado,
  type ClienteNoGateway,
  type ClienteParaGateway,
  type Moeda,
  type PedidoDeCobranca,
  type PedidoDeEstorno,
  type PedidoDeTokenizacao,
  type PortaPagamento,
  type ResultadoDeCobranca,
  type ResultadoDeEstorno,
  type StatusCobranca,
} from './porta.ts';

export const VARIAVEL_ADAPTADOR = 'PAGAMENTO_ADAPTADOR';
export const INTEGRACAO = 'Gateway de pagamento';

const AVISO_SIMULADO = 'adaptador de desenvolvimento: nenhuma cobranca real aconteceu';

type CobrancaGuardada = {
  resultado: ResultadoDeCobranca;
  pedido: PedidoDeCobranca;
};

export type PortaPagamentoDev = PortaPagamento & {
  /** Todas as cobranças criadas, na ordem. Só o teste lê. */
  cobrancas(): readonly ResultadoDeCobranca[];
  /** Clientes criados no "gateway". */
  clientes(): readonly ClienteNoGateway[];
  /** Cartões tokenizados. */
  cartoes(): readonly CartaoTokenizado[];
  /** Confirma uma cobrança, como o webhook do fornecedor faria. */
  simularConfirmacao(cobrancaId: string): ResultadoDeCobranca;
  simularRecusa(cobrancaId: string, codigo: string, motivo: string): ResultadoDeCobranca;
  simularExpiracaoPix(cobrancaId: string): ResultadoDeCobranca;
  limpar(): void;
};

/** Relógio injetável: o teste precisa de instantes previsíveis. */
export type OpcoesPagamentoDev = {
  moeda?: Moeda;
  agora?: () => string;
};

/** Sufixo opaco para os ids do gateway de faz-de-conta. */
function sufixo(): string {
  return randomUUID().replaceAll('-', '').slice(0, 20);
}

function digitosDeHash(semente: string): string {
  const hash = createHash('sha256').update(semente).digest('hex');
  const digitos = hash.replace(/\D/g, '');
  return (digitos + '0000').slice(0, 4);
}

export function criarPortaPagamentoDev(opcoes: OpcoesPagamentoDev = {}): PortaPagamentoDev {
  recusarEmProducao(INTEGRACAO, VARIAVEL_ADAPTADOR);

  const moeda: Moeda = opcoes.moeda ?? 'BRL';
  const agora = opcoes.agora ?? (() => new Date().toISOString());

  const clientesPorOrganizacao = new Map<string, ClienteNoGateway>();
  const cartoesPorToken = new Map<string, CartaoTokenizado>();
  const cobrancasPorId = new Map<string, CobrancaGuardada>();
  /** chave de idempotência → id. É o que faz o reenvio não cobrar de novo. */
  const idPorChave = new Map<string, string>();
  const estornosPorChave = new Map<string, ResultadoDeEstorno>();
  const ordemDeCobranca: string[] = [];
  const ordemDeCartao: string[] = [];

  function guardada(cobrancaId: string): CobrancaGuardada {
    const item = cobrancasPorId.get(cobrancaId);
    if (!item) throw new CobrancaInvalidaError(`cobrança desconhecida: ${cobrancaId}`);
    return item;
  }

  function mover(cobrancaId: string, mudanca: Partial<ResultadoDeCobranca>): ResultadoDeCobranca {
    const item = guardada(cobrancaId);
    item.resultado = { ...item.resultado, ...mudanca, repetida: false };
    return item.resultado;
  }

  return {
    adaptador: 'dev',
    realizaOperacaoReal: false,
    /**
     * Desligada, sempre. Quem precisa cobrar de verdade consulta isto antes e
     * segue o caminho manual — a plataforma não finge que o dinheiro entrou.
     */
    ativa: false,
    moeda,

    async criarCliente(dados: ClienteParaGateway): Promise<ClienteNoGateway> {
      validarClienteParaGateway(dados);
      const existente = clientesPorOrganizacao.get(dados.organizacaoId);
      if (existente) return existente;
      const cliente: ClienteNoGateway = {
        clienteId: `cus_dev_${sufixo()}`,
        criadoEm: agora(),
      };
      clientesPorOrganizacao.set(dados.organizacaoId, cliente);
      log.info('pagamento.dev.cliente', {
        organizacaoId: dados.organizacaoId,
        clienteId: cliente.clienteId,
        aviso: AVISO_SIMULADO,
      });
      return cliente;
    },

    async tokenizarCartao(pedido: PedidoDeTokenizacao): Promise<CartaoTokenizado> {
      validarPedidoDeTokenizacao(pedido);
      const token = `tok_dev_${createHash('sha256')
        .update(`${pedido.organizacaoId}:${pedido.tokenDeCheckout}`)
        .digest('hex')
        .slice(0, 24)}`;
      const existente = cartoesPorToken.get(token);
      if (existente) return existente;
      const cartao: CartaoTokenizado = {
        token,
        bandeira: 'DEV',
        ultimosDigitos: digitosDeHash(pedido.tokenDeCheckout),
      };
      cartoesPorToken.set(token, cartao);
      ordemDeCartao.push(token);
      log.info('pagamento.dev.cartao', {
        organizacaoId: pedido.organizacaoId,
        principal: pedido.principal,
        ultimosDigitos: cartao.ultimosDigitos,
        aviso: AVISO_SIMULADO,
      });
      return cartao;
    },

    async cobrar(pedido: PedidoDeCobranca): Promise<ResultadoDeCobranca> {
      validarPedidoDeCobranca(pedido);
      const jaFeita = idPorChave.get(pedido.chaveIdempotencia);
      if (jaFeita) {
        return { ...guardada(jaFeita).resultado, repetida: true };
      }
      const cobrancaId = `pay_dev_${sufixo()}`;
      const resultado: ResultadoDeCobranca = {
        cobrancaId,
        // Nasce pendente: confirmar é ato de fora.
        status: 'PENDENTE',
        valorCentavos: pedido.valorCentavos,
        moeda: pedido.moeda,
        meio: pedido.meio,
        repetida: false,
        ...(pedido.meio === 'PIX'
          ? {
              instrucoesDePagamento: {
                tipo: 'PIX' as const,
                conteudo: `pix-dev-${cobrancaId}`,
                expiraEm: pedido.vencimentoEm,
              },
            }
          : {}),
        ...(pedido.meio === 'BOLETO'
          ? {
              instrucoesDePagamento: {
                tipo: 'BOLETO' as const,
                conteudo: `boleto-dev-${cobrancaId}`,
                expiraEm: pedido.vencimentoEm,
              },
            }
          : {}),
      };
      cobrancasPorId.set(cobrancaId, { resultado, pedido });
      idPorChave.set(pedido.chaveIdempotencia, cobrancaId);
      ordemDeCobranca.push(cobrancaId);
      log.info('pagamento.dev.cobranca', {
        organizacaoId: pedido.referencia.organizacaoId,
        faturaId: pedido.referencia.faturaId,
        cobrancaId,
        valorCentavos: pedido.valorCentavos,
        meio: pedido.meio,
        aviso: AVISO_SIMULADO,
      });
      return resultado;
    },

    async consultar(cobrancaId: string): Promise<ResultadoDeCobranca | null> {
      const item = cobrancasPorId.get(cobrancaId);
      return item ? { ...item.resultado } : null;
    },

    async estornar(pedido: PedidoDeEstorno): Promise<ResultadoDeEstorno> {
      validarPedidoDeEstorno(pedido);
      const repetido = estornosPorChave.get(pedido.chaveIdempotencia);
      if (repetido) return { ...repetido, repetida: true };
      const item = guardada(pedido.cobrancaId);
      if (item.resultado.status !== 'CONFIRMADA') {
        throw new CobrancaInvalidaError(
          'só se estorna cobrança confirmada: cobrança pendente se cancela',
        );
      }
      const valor = pedido.valorCentavos ?? item.resultado.valorCentavos;
      // Estornos parciais **acumulam**: sem isto, dois estornos de 200.000
      // numa cobrança de 250.000 devolviam 400.000, e a fase 5 seria escrita
      // contra um gateway em que isso é possível. Achado da revisão da 5.2.
      const jaEstornado = [...estornosPorChave.values()]
        .filter((e) => e.cobrancaId === pedido.cobrancaId)
        .reduce((total, e) => total + e.valorCentavos, 0);
      if (valor + jaEstornado > item.resultado.valorCentavos) {
        throw new CobrancaInvalidaError('estorno maior que a cobrança');
      }
      const estornadoEm = agora();
      const estorno: ResultadoDeEstorno = {
        cobrancaId: pedido.cobrancaId,
        estornoId: `ref_dev_${sufixo()}`,
        valorCentavos: valor,
        estornadoEm,
        repetida: false,
      };
      estornosPorChave.set(pedido.chaveIdempotencia, estorno);
      // Estorno parcial mantém a cobrança confirmada; o que fecha o valor
      // inteiro — de uma vez ou somando parciais — a encerra.
      if (valor + jaEstornado === item.resultado.valorCentavos) {
        mover(pedido.cobrancaId, { status: 'ESTORNADA' satisfies StatusCobranca });
      }
      log.info('pagamento.dev.estorno', {
        cobrancaId: pedido.cobrancaId,
        valorCentavos: valor,
        motivo: pedido.motivo,
        aviso: AVISO_SIMULADO,
      });
      return estorno;
    },

    cobrancas: () => ordemDeCobranca.map((id) => guardada(id).resultado),
    clientes: () => [...clientesPorOrganizacao.values()],
    cartoes: () => ordemDeCartao.map((t) => cartoesPorToken.get(t)!),

    simularConfirmacao(cobrancaId: string): ResultadoDeCobranca {
      const item = guardada(cobrancaId);
      if (item.resultado.status !== 'PENDENTE' && item.resultado.status !== 'EM_PROCESSAMENTO') {
        throw new CobrancaInvalidaError(
          `cobrança em ${item.resultado.status} não se confirma de novo`,
        );
      }
      return mover(cobrancaId, {
        status: 'CONFIRMADA',
        confirmadaEm: agora(),
        comprovanteReferencia: `comprovante-dev-${cobrancaId}`,
      });
    },

    simularRecusa(cobrancaId: string, codigo: string, motivo: string): ResultadoDeCobranca {
      const item = guardada(cobrancaId);
      if (item.resultado.status === 'CONFIRMADA') {
        throw new CobrancaInvalidaError('cobrança confirmada não se recusa: estorne');
      }
      return mover(cobrancaId, { status: 'RECUSADA', recusaCodigo: codigo, recusaMotivo: motivo });
    },

    simularExpiracaoPix(cobrancaId: string): ResultadoDeCobranca {
      const item = guardada(cobrancaId);
      if (item.resultado.meio === 'CARTAO') {
        throw new CobrancaInvalidaError('cobrança no cartão não expira como Pix ou boleto');
      }
      if (item.resultado.status === 'CONFIRMADA') {
        throw new CobrancaInvalidaError('cobrança confirmada não expira');
      }
      return mover(cobrancaId, { status: 'CANCELADA' });
    },

    limpar(): void {
      clientesPorOrganizacao.clear();
      cartoesPorToken.clear();
      cobrancasPorId.clear();
      idPorChave.clear();
      estornosPorChave.clear();
      ordemDeCobranca.length = 0;
      ordemDeCartao.length = 0;
    },
  };
}
