/**
 * Porta do gateway de pagamento (seções 5.5 e 9; tarefa 5.2).
 *
 * A seção 9 manda avaliar Asaas, Pagar.me, Mercado Pago ou Stripe e diz, em
 * letras tão claras quanto possível, que "a escolha ainda precisa ser
 * definida". Escolher um aqui seria decidir taxa, contrato e requisito fiscal
 * no lugar de quem paga a conta. Então o que existe é esta interface, um
 * adaptador `dev` que não cobra ninguém e se recusa a iniciar em produção, e as
 * variáveis em `.env.example`.
 *
 * ---------------------------------------------------------------------------
 * A decisão que atravessa a interface inteira: o cartão não passa por aqui
 * ---------------------------------------------------------------------------
 * `tokenizarCartao` **não recebe número de cartão nem CVV**. Recebe o token de
 * checkout que o navegador do cliente obteve direto do gateway — é o que todos
 * os quatro candidatos oferecem, com nomes diferentes, e é o que mantém o PAN
 * fora do servidor da Flex, fora do log e fora do banco (seções 5.5 e 8).
 *
 * Isso não é zelo decorativo: a interface **recusa** entrada que pareça PAN ou
 * CVV (`validarEntradaDeCartao`). Se um adaptador futuro tentar aceitar o
 * número do cartão "porque o fornecedor permite", a chamada falha antes de sair
 * do processo. O banco cobra o mesmo do seu lado, em `021_financeiro.sql`.
 *
 * ---------------------------------------------------------------------------
 * Cinco operações, e só
 * ---------------------------------------------------------------------------
 * Criar cliente, tokenizar cartão, cobrar, consultar e estornar. É o mínimo que
 * cobre a seção 5.5 e é o que os quatro candidatos têm em comum; webhook é
 * tarefa 5.6 e ganha porta própria, porque validação de assinatura de evento
 * não se parece com nenhuma destas cinco.
 *
 * Toda operação de dinheiro leva `chaveIdempotencia`: cobrar duas vezes por
 * falha de rede é o erro que não se desfaz com um pedido de desculpas.
 */
import type { Porta } from '../porta.ts';

/** Centavos, sempre inteiros — como todo dinheiro deste projeto. */
export type Centavos = number;

/** A moeda. Uma só hoje; o campo existe para o adaptador não presumir. */
export const MOEDAS = ['BRL'] as const;

export type Moeda = (typeof MOEDAS)[number];

/**
 * A que a operação se refere. Carrega a empresa para que o log do adaptador e
 * a conciliação não dependam de ler o id do gateway de trás para frente.
 */
export type ReferenciaDeCobranca = {
  organizacaoId: string;
  /** Fatura da plataforma. É o elo com `invoices`. */
  faturaId: string;
  /** Assinatura, quando a cobrança for a recorrente. */
  assinaturaId?: string;
};

/** Dado sensível de cartão chegou a uma chamada que não pode recebê-lo. */
export class DadoSensivelDeCartaoError extends Error {
  constructor(campo: string) {
    super(
      `O campo "${campo}" parece conter número de cartão ou CVV. A plataforma não recebe, ` +
        'não registra e não guarda esses dados: a tokenização acontece entre o navegador do ' +
        'cliente e o gateway, e aqui só entra o token de checkout resultante.',
    );
    this.name = 'DadoSensivelDeCartaoError';
  }
}

/** Entrada inválida antes de chegar ao fornecedor. */
export class CobrancaInvalidaError extends Error {
  constructor(motivo: string) {
    super(motivo);
    this.name = 'CobrancaInvalidaError';
  }
}

/** O gateway recusou ou falhou. Quem chama registra a tentativa e segue. */
export class GatewayIndisponivelError extends Error {
  readonly codigo: string;
  constructor(codigo: string, mensagem: string) {
    super(mensagem);
    this.name = 'GatewayIndisponivelError';
    this.codigo = codigo;
  }
}

const SEQUENCIA_DE_PAN = /\d(?:[ -]?\d){12,18}/;

/**
 * Identificadores que a própria Flex gera e põe nos pedidos ao fornecedor.
 *
 * O id de toda entidade é `prefixo_` + 32 hex (`novoId`, `lib/dominio/id.ts`),
 * e o número visível da fatura é `FAT-AAAAMM-XXXXXXXX` (`faturas.ts`). Os dois
 * caem, por sorte, em treze dígitos seguidos — cerca de 2% dos ids e 4% dos
 * números —, e a varredura recusava o pedido de cobrança, que leva o id da
 * fatura, o da assinatura e o número na descrição: perto de 8% das faturas não
 * podiam ser pagas com cartão, sempre as mesmas, porque o id não muda (e a
 * nota fiscal, que leva o id da fatura, tinha o mesmo defeito). Achado pela
 * suíte de isolamento financeiro, rodada dez vezes seguidas.
 *
 * A dispensa é pela forma exata, não pelo nome do campo: só o trecho com a
 * cara de um id da Flex sai da busca, e todo o resto do texto — inclusive o
 * que vem logo antes ou depois dele — continua varrido. O trecho vira um
 * caractere que não é dígito nem separador, para que os dígitos dos dois lados
 * não se juntem numa sequência que não existia.
 */
const IDENTIFICADOR_DA_FLEX = /\b(?:[a-z]{2,3}_[0-9a-f]{32}|FAT-\d{6}-[0-9A-F]{8})\b/g;

/**
 * Procura PAN e CVV em texto livre.
 *
 * Treze a dezenove dígitos seguidos, com ou sem espaço e hífen entre eles, é a
 * forma de todo cartão em circulação. O passo de Luhn fica de fora de
 * propósito: um número que **não** passa em Luhn e tem 16 dígitos continua
 * sendo algo que ninguém deveria estar mandando para cá. Identificador da
 * própria Flex não conta (ver `IDENTIFICADOR_DA_FLEX`).
 */
export function pareceNumeroDeCartao(valor: string): boolean {
  return SEQUENCIA_DE_PAN.test(valor.replace(IDENTIFICADOR_DA_FLEX, '#'));
}

/** Nome de campo que denuncia dado sensível, em português e em inglês. */
const CAMPOS_PROIBIDOS =
  /(^|[^a-z])(cvv|cvc|cvv2|cid|pan|numero_?cartao|cardnumber|card_?number|numero_?do_?cartao|codigo_?seguranca|security_?code)([^a-z]|$)/i;

/**
 * Campos cuja razão de existir é guardar uma sequência longa de dígitos.
 *
 * CNPJ tem 14 dígitos e telefone com DDI chega a 13: os dois caem na mesma
 * faixa de um PAN, e a varredura por conteúdo os acusaria em toda cobrança.
 * Nestes campos a conferência é a de formato, feita por quem valida o dado
 * (`validarClienteParaGateway` exige 14 dígitos exatos no CNPJ) — a varredura
 * por conteúdo continua valendo em todo o resto, que é onde texto livre entra.
 *
 * Os identificadores do fornecedor entram na lista pelo mesmo motivo, e o
 * achado é da revisão da tarefa 5.6: id de gateway costuma ser numérico — um
 * epoch em milissegundos tem **exatamente** treze dígitos —, e a varredura por
 * conteúdo recusava evento de pagamento legítimo como se fosse cartão. Perder
 * confirmação de dinheiro por causa disso é pior do que o risco que a varredura
 * cobre nesses campos: identificador não é texto livre, e o PAN continua
 * barrado em todo campo que seja.
 *
 * Os identificadores da porta fiscal (`documentoId`, `notaId`) entram na mesma
 * lista na junção da tarefa 5.13: o id é `nf_` seguido de 32 dígitos hex
 * aleatórios, e uma corrida de treze dígitos aparece ali por sorte — a nota
 * deixava de ser emitida ou cancelada sem causa nenhuma, em dia aleatório.
 */
const CAMPOS_NUMERICOS_LEGITIMOS =
  /^(cnpj|telefone|cep|id|evento_?id|cobranca_?id|pagamento_?id|estorno_?id|documento_?id|nota_?id|eventoId|cobrancaId|pagamentoId|estornoId|documentoId|notaId)$/i;

/**
 * Recusa qualquer entrada que traga dado sensível de cartão, por nome de campo
 * ou por conteúdo. Chamada por toda operação da porta, inclusive pelo
 * adaptador: a trava tem de valer para o fornecedor que vier, não só para o
 * `dev`.
 */
export function validarEntradaDeCartao(entrada: unknown, caminho = 'entrada'): void {
  if (entrada === null || entrada === undefined) return;
  if (typeof entrada === 'string') {
    if (pareceNumeroDeCartao(entrada)) throw new DadoSensivelDeCartaoError(caminho);
    return;
  }
  if (typeof entrada === 'number' || typeof entrada === 'boolean') return;
  if (Array.isArray(entrada)) {
    entrada.forEach((item, i) => validarEntradaDeCartao(item, `${caminho}[${i}]`));
    return;
  }
  if (typeof entrada === 'object') {
    for (const [chave, valor] of Object.entries(entrada as Record<string, unknown>)) {
      if (CAMPOS_PROIBIDOS.test(chave)) throw new DadoSensivelDeCartaoError(`${caminho}.${chave}`);
      if (CAMPOS_NUMERICOS_LEGITIMOS.test(chave) && typeof valor === 'string') continue;
      validarEntradaDeCartao(valor, `${caminho}.${chave}`);
    }
  }
}

// ---------------------------------------------------------------------------
// Criar cliente
// ---------------------------------------------------------------------------

/**
 * O que o gateway precisa saber da empresa para cobrar. Só isto: razão social,
 * CNPJ, e-mail de cobrança e, quando houver, endereço. Nenhum dado de
 * representante, nenhum CPF — o pagador é a empresa.
 */
export type ClienteParaGateway = {
  organizacaoId: string;
  razaoSocial: string;
  /** Somente dígitos. */
  cnpj: string;
  emailCobranca: string;
  telefone?: string;
  endereco?: {
    cep: string;
    logradouro: string;
    numero: string;
    complemento?: string;
    bairro: string;
    cidade: string;
    uf: string;
  };
  chaveIdempotencia?: string;
};

export type ClienteNoGateway = {
  /**
   * Identificador do cliente no fornecedor. Mesmo contrato do token: nada de
   * treze dígitos seguidos, que é a forma do menor PAN e o que a plataforma
   * recusa em todo campo de texto. Fornecedor com id numérico longo é
   * responsabilidade do adaptador prefixar ou separar.
   */
  clienteId: string;
  criadoEm: string;
};

// ---------------------------------------------------------------------------
// Tokenizar cartão
// ---------------------------------------------------------------------------

/**
 * Pedido de tokenização. `tokenDeCheckout` é o que o navegador trouxe do
 * gateway; o servidor da Flex só o repassa. Não há campo para PAN nem para
 * CVV, e isso é a interface, não uma convenção.
 */
export type PedidoDeTokenizacao = {
  organizacaoId: string;
  clienteId: string;
  /** Token de uso único devolvido pelo checkout do gateway ao navegador. */
  tokenDeCheckout: string;
  /** Deve passar a cobrar primeiro? */
  principal: boolean;
  apelido?: string;
  chaveIdempotencia?: string;
};

/**
 * O que volta e **pode** ser guardado: token permanente, bandeira, os quatro
 * últimos dígitos e a validade. Nada mais do cartão existe deste lado.
 */
export type CartaoTokenizado = {
  /**
   * Token permanente de cobrança. **Contrato do adaptador**: ele não pode ter
   * treze dígitos seguidos, porque essa é a forma do menor PAN existente e é o
   * que a plataforma recusa em todo campo de texto, do banco à porta. Fornecedor
   * cujo identificador seja puramente numérico e longo é responsabilidade do
   * adaptador prefixar ou separar antes de devolver daqui.
   */
  token: string;
  bandeira: string;
  /** Exatamente quatro dígitos. */
  ultimosDigitos: string;
  validadeMes?: number;
  validadeAno?: number;
};

// ---------------------------------------------------------------------------
// Cobrar, consultar, estornar
// ---------------------------------------------------------------------------

export const MEIOS_COBRANCA = ['CARTAO', 'PIX', 'BOLETO'] as const;

export type MeioCobranca = (typeof MEIOS_COBRANCA)[number];

export type PedidoDeCobranca = {
  referencia: ReferenciaDeCobranca;
  valorCentavos: Centavos;
  moeda: Moeda;
  meio: MeioCobranca;
  /** O que aparece na fatura do cartão ou no boleto. */
  descricao: string;
  /** Vencimento em AAAA-MM-DD. Pix e boleto precisam; cartão ignora. */
  vencimentoEm?: string;
  /** Token do cartão a cobrar. Obrigatório quando o meio é `CARTAO`. */
  token?: string;
  clienteId: string;
  /** Duas chamadas com a mesma chave contam como uma só cobrança. */
  chaveIdempotencia: string;
};

/**
 * Situação da cobrança no gateway. Vocabulário da porta, não do fornecedor:
 * quem traduz o nome que o fornecedor usa é o adaptador. Repare que não há
 * "VENCIDO" — isso é estado da fatura da Flex, e quem decide é o relógio dela.
 */
export const STATUS_COBRANCA = [
  'PENDENTE',
  'EM_PROCESSAMENTO',
  'CONFIRMADA',
  'RECUSADA',
  'ESTORNADA',
  'CANCELADA',
] as const;

export type StatusCobranca = (typeof STATUS_COBRANCA)[number];

export type ResultadoDeCobranca = {
  /** Identificador da cobrança no fornecedor. Vai para `gateway_pagamento_id`. */
  cobrancaId: string;
  status: StatusCobranca;
  valorCentavos: Centavos;
  moeda: Moeda;
  meio: MeioCobranca;
  /** Quando confirmada, o instante em que o fornecedor confirmou. */
  confirmadaEm?: string;
  /** Recusa traz código e motivo: é o que explica a falha ao cliente. */
  recusaCodigo?: string;
  recusaMotivo?: string;
  /** Onde ver o comprovante no fornecedor. Vai para `comprovante_referencia`. */
  comprovanteReferencia?: string;
  /** Pix e boleto devolvem o que o pagador precisa para pagar. */
  instrucoesDePagamento?: { tipo: 'PIX' | 'BOLETO'; conteudo: string; expiraEm?: string };
  /** `true` quando a chave de idempotência devolveu a cobrança já existente. */
  repetida: boolean;
};

export type PedidoDeEstorno = {
  cobrancaId: string;
  /** Estorno parcial; ausente estorna o valor inteiro. */
  valorCentavos?: Centavos;
  /** Obrigatório: estorno sem motivo é dinheiro que volta sem explicação. */
  motivo: string;
  chaveIdempotencia: string;
};

export type ResultadoDeEstorno = {
  cobrancaId: string;
  estornoId: string;
  valorCentavos: Centavos;
  estornadoEm: string;
  repetida: boolean;
};

/**
 * A interface que o resto do código conhece. Cinco métodos, todos assíncronos,
 * nenhum deles ciente de qual fornecedor atende.
 */
export type PortaPagamento = Porta & {
  /** `false` enquanto nenhum fornecedor estiver contratado. */
  readonly ativa: boolean;
  readonly moeda: Moeda;
  criarCliente(dados: ClienteParaGateway): Promise<ClienteNoGateway>;
  tokenizarCartao(pedido: PedidoDeTokenizacao): Promise<CartaoTokenizado>;
  cobrar(pedido: PedidoDeCobranca): Promise<ResultadoDeCobranca>;
  consultar(cobrancaId: string): Promise<ResultadoDeCobranca | null>;
  estornar(pedido: PedidoDeEstorno): Promise<ResultadoDeEstorno>;
};

const SOMENTE_DIGITOS = /^\d+$/;
const DATA_CIVIL = /^\d{4}-\d{2}-\d{2}$/;

/** Validação comum a todo adaptador. Roda antes de qualquer chamada externa. */
export function validarClienteParaGateway(dados: ClienteParaGateway): void {
  validarEntradaDeCartao(dados, 'cliente');
  if (!dados.organizacaoId) throw new CobrancaInvalidaError('cliente sem empresa');
  if (!dados.razaoSocial.trim()) throw new CobrancaInvalidaError('cliente sem razão social');
  if (!SOMENTE_DIGITOS.test(dados.cnpj) || dados.cnpj.length !== 14) {
    throw new CobrancaInvalidaError('CNPJ do cliente tem de ter 14 dígitos');
  }
  if (!dados.emailCobranca.includes('@')) {
    throw new CobrancaInvalidaError('cliente sem e-mail de cobrança plausível');
  }
}

export function validarPedidoDeTokenizacao(pedido: PedidoDeTokenizacao): void {
  validarEntradaDeCartao(pedido, 'tokenizacao');
  if (!pedido.organizacaoId) throw new CobrancaInvalidaError('tokenização sem empresa');
  if (!pedido.clienteId) throw new CobrancaInvalidaError('tokenização sem cliente no gateway');
  if (!pedido.tokenDeCheckout.trim()) {
    throw new CobrancaInvalidaError(
      'tokenização sem token de checkout: ele vem do gateway para o navegador do cliente',
    );
  }
}

export function validarPedidoDeCobranca(pedido: PedidoDeCobranca): void {
  validarEntradaDeCartao(pedido, 'cobranca');
  const { referencia } = pedido;
  if (!referencia?.organizacaoId) throw new CobrancaInvalidaError('cobrança sem empresa');
  if (!referencia.faturaId) throw new CobrancaInvalidaError('cobrança sem fatura');
  if (!Number.isInteger(pedido.valorCentavos) || pedido.valorCentavos <= 0) {
    throw new CobrancaInvalidaError('cobrança exige valor inteiro em centavos, maior que zero');
  }
  if (!pedido.descricao.trim()) throw new CobrancaInvalidaError('cobrança sem descrição');
  if (!pedido.clienteId) throw new CobrancaInvalidaError('cobrança sem cliente no gateway');
  if (!pedido.chaveIdempotencia.trim()) {
    throw new CobrancaInvalidaError(
      'cobrança exige chave de idempotência: sem ela, uma falha de rede cobra duas vezes',
    );
  }
  if (pedido.meio === 'CARTAO' && !pedido.token?.trim()) {
    throw new CobrancaInvalidaError('cobrança no cartão exige o token do cartão');
  }
  if (pedido.meio !== 'CARTAO' && !pedido.vencimentoEm) {
    throw new CobrancaInvalidaError('Pix e boleto exigem vencimento');
  }
  if (pedido.vencimentoEm && !DATA_CIVIL.test(pedido.vencimentoEm)) {
    throw new CobrancaInvalidaError('vencimento da cobrança tem de estar em AAAA-MM-DD');
  }
}

export function validarPedidoDeEstorno(pedido: PedidoDeEstorno): void {
  validarEntradaDeCartao(pedido, 'estorno');
  if (!pedido.cobrancaId) throw new CobrancaInvalidaError('estorno sem cobrança');
  if (pedido.motivo.trim().length < 10) {
    throw new CobrancaInvalidaError(
      'estorno exige motivo escrito: dinheiro que volta sem explicação não se concilia depois',
    );
  }
  if (
    pedido.valorCentavos !== undefined &&
    (!Number.isInteger(pedido.valorCentavos) || pedido.valorCentavos <= 0)
  ) {
    throw new CobrancaInvalidaError('estorno parcial exige valor inteiro em centavos');
  }
  if (!pedido.chaveIdempotencia.trim()) {
    throw new CobrancaInvalidaError('estorno exige chave de idempotência');
  }
}

/**
 * Como o estado do gateway se traduz em estado de pagamento da plataforma
 * (`lib/dominio/financeiro.ts`). Mapa explícito para que a tradução não fique
 * espalhada em `if` pelo caminho do webhook (tarefa 5.6).
 */
export const STATUS_COBRANCA_PARA_PAGAMENTO: Record<
  StatusCobranca,
  'PENDENTE' | 'RECEBIDO' | 'ESTORNADO' | null
> = {
  PENDENTE: 'PENDENTE',
  EM_PROCESSAMENTO: 'PENDENTE',
  CONFIRMADA: 'RECEBIDO',
  RECUSADA: null,
  ESTORNADA: 'ESTORNADO',
  // Cancelada antes de entrar não é pagamento: é tentativa sem dinheiro.
  CANCELADA: null,
};
