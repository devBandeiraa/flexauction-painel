/**
 * Porta de emissão fiscal e contábil (seções 6.5 e 9; tarefa 5.13).
 *
 * A seção 6.5 pede "exportação CSV/XLSX e integração contábil/fiscal em etapa
 * própria", e a seção 9 diz que nenhuma integração está contratada. Emissor de
 * nota de serviço é, além disso, a escolha com mais consequência fora do
 * código deste projeto: ele depende do município, do regime tributário, do
 * código de serviço e de certificado digital da Flex. Nada disso se decide
 * aqui. Então existe esta interface, um adaptador `dev` que não emite nada e
 * se recusa a iniciar em produção, e as variáveis em `.env.example`.
 *
 * ---------------------------------------------------------------------------
 * Três operações
 * ---------------------------------------------------------------------------
 * Emitir, consultar e cancelar. É o mínimo que cobre o ciclo de uma nota de
 * serviço em qualquer emissor: a nota é pedida, demora (é a prefeitura que
 * autoriza, não o fornecedor) e às vezes precisa ser cancelada.
 *
 * **Não há "corrigir".** Nota autorizada não se edita: o que existe no mundo é
 * cancelar e emitir outra, e uma operação de ajuste nesta interface
 * convidaria o código a fingir o contrário — a mesma razão pela qual a
 * conciliação (tarefa 5.11) não tem edição de lançamento.
 *
 * ---------------------------------------------------------------------------
 * O que a nota carrega, e o que ela nunca carrega
 * ---------------------------------------------------------------------------
 * O tomador é a **empresa**: razão social, CNPJ e endereço. Nenhum dado de
 * representante, nenhum CPF, nenhum dado de cartão — e a última proibição é
 * verificada, não combinada: `validarPedidoDeEmissao` passa o pedido inteiro
 * por `validarEntradaDeCartao`, a mesma varredura da porta de pagamento.
 *
 * A emissão leva `chaveIdempotencia` por um motivo caro: nota emitida duas
 * vezes pela mesma competência é imposto pago duas vezes e cancelamento com
 * justificativa na prefeitura.
 */
import { validarEntradaDeCartao } from '../pagamento/porta.ts';
import type { Porta } from '../porta.ts';

/** Centavos, sempre inteiros — como todo dinheiro deste projeto. */
export type Centavos = number;

/** A que a emissão se refere. A fatura é o elo com `invoices`. */
export type ReferenciaFiscal = {
  organizacaoId: string;
  faturaId: string;
  /** Competência da nota, em `AAAA-MM`. */
  competencia: string;
};

/** O tomador do serviço. Sempre a empresa, nunca uma pessoa. */
export type TomadorFiscal = {
  razaoSocial: string;
  /** Somente dígitos. */
  cnpj: string;
  emailFiscal?: string;
  endereco?: {
    cep: string;
    logradouro: string;
    numero: string;
    complemento?: string;
    bairro: string;
    cidade: string;
    uf: string;
  };
};

/**
 * Item da nota. `codigoServico` fica como texto livre de propósito: a lista de
 * códigos é municipal, e fechá-la aqui seria escolher a cidade antes de
 * escolher o emissor.
 */
export type ItemFiscal = {
  descricao: string;
  quantidade: number;
  valorUnitarioCentavos: Centavos;
  codigoServico?: string;
};

export type PedidoDeEmissao = {
  referencia: ReferenciaFiscal;
  tomador: TomadorFiscal;
  itens: ItemFiscal[];
  /** Soma dos itens. Vem conferido: a porta recusa quando não fecha. */
  valorTotalCentavos: Centavos;
  /** Observação que sai na nota. */
  observacao?: string;
  chaveIdempotencia: string;
};

/**
 * Situação da nota. Vocabulário da porta, não do fornecedor. `PENDENTE` existe
 * porque autorização é ato de terceiro: o emissor aceita o pedido e a
 * prefeitura responde depois.
 */
export const STATUS_FISCAL = ['PENDENTE', 'AUTORIZADA', 'REJEITADA', 'CANCELADA'] as const;

export type StatusFiscal = (typeof STATUS_FISCAL)[number];

export type DocumentoFiscal = {
  /** Identificador no fornecedor. */
  documentoId: string;
  status: StatusFiscal;
  /** Número e série da nota, quando autorizada. */
  numero?: string;
  serie?: string;
  valorTotalCentavos: Centavos;
  autorizadaEm?: string;
  canceladaEm?: string;
  /** Rejeição traz código e motivo: é o que explica a falha ao financeiro. */
  rejeicaoCodigo?: string;
  rejeicaoMotivo?: string;
  /** Onde buscar o PDF e o XML no fornecedor. Nunca o arquivo embutido. */
  referenciaPdf?: string;
  referenciaXml?: string;
  /** `true` quando a chave de idempotência devolveu a nota já existente. */
  repetida: boolean;
};

export type PedidoDeCancelamento = {
  documentoId: string;
  /** Obrigatório: prefeitura nenhuma aceita cancelamento sem motivo. */
  motivo: string;
  chaveIdempotencia: string;
};

/** A integração fiscal está desligada e alguém tentou emitir. */
export class EmissaoFiscalDesligadaError extends Error {
  constructor() {
    super(
      'A emissão fiscal está desligada. Nenhum emissor foi contratado: a plataforma registra a ' +
        'fatura e não finge nota. Ligue FISCAL_ATIVA só com emissor contratado, certificado ' +
        'instalado e código de serviço homologado.',
    );
    this.name = 'EmissaoFiscalDesligadaError';
  }
}

/** Entrada inválida antes de chegar ao fornecedor. */
export class EmissaoInvalidaError extends Error {
  constructor(motivo: string) {
    super(motivo);
    this.name = 'EmissaoInvalidaError';
  }
}

/** O emissor recusou ou falhou. Quem chama registra a tentativa e segue. */
export class EmissorIndisponivelError extends Error {
  readonly codigo: string;
  constructor(codigo: string, mensagem: string) {
    super(mensagem);
    this.name = 'EmissorIndisponivelError';
    this.codigo = codigo;
  }
}

export type PortaFiscal = Porta & {
  /** `false` enquanto nenhum emissor estiver contratado e ligado. */
  readonly ativa: boolean;
  emitir(pedido: PedidoDeEmissao): Promise<DocumentoFiscal>;
  consultar(documentoId: string): Promise<DocumentoFiscal | null>;
  cancelar(pedido: PedidoDeCancelamento): Promise<DocumentoFiscal>;
};

const SOMENTE_DIGITOS = /^\d+$/;
const COMPETENCIA = /^\d{4}-(0[1-9]|1[0-2])$/;

/** Soma dos itens em centavos inteiros. Nenhuma conta em ponto flutuante. */
export function totalDosItens(itens: readonly ItemFiscal[]): Centavos {
  return itens.reduce((soma, item) => soma + item.quantidade * item.valorUnitarioCentavos, 0);
}

/** Validação comum a todo adaptador. Roda antes de qualquer chamada externa. */
export function validarPedidoDeEmissao(pedido: PedidoDeEmissao): void {
  // A mesma varredura da porta de pagamento: nota fiscal com número de cartão
  // dentro é dado de cartão num arquivo que vai para a contabilidade.
  validarEntradaDeCartao(pedido, 'emissao');

  const { referencia, tomador, itens } = pedido;
  if (!referencia?.organizacaoId) throw new EmissaoInvalidaError('emissão sem empresa');
  if (!referencia.faturaId) throw new EmissaoInvalidaError('emissão sem fatura');
  if (!COMPETENCIA.test(referencia.competencia)) {
    throw new EmissaoInvalidaError('emissão exige competência em AAAA-MM');
  }
  if (!tomador?.razaoSocial.trim()) throw new EmissaoInvalidaError('emissão sem razão social');
  if (!SOMENTE_DIGITOS.test(tomador.cnpj) || tomador.cnpj.length !== 14) {
    throw new EmissaoInvalidaError('CNPJ do tomador tem de ter 14 dígitos');
  }
  if (itens.length === 0) throw new EmissaoInvalidaError('emissão sem itens');
  for (const item of itens) {
    if (!item.descricao.trim()) throw new EmissaoInvalidaError('item da nota sem descrição');
    if (!Number.isInteger(item.quantidade) || item.quantidade <= 0) {
      throw new EmissaoInvalidaError('item da nota exige quantidade inteira maior que zero');
    }
    if (!Number.isInteger(item.valorUnitarioCentavos)) {
      throw new EmissaoInvalidaError('item da nota exige valor unitário inteiro em centavos');
    }
  }
  if (!Number.isInteger(pedido.valorTotalCentavos) || pedido.valorTotalCentavos <= 0) {
    throw new EmissaoInvalidaError('emissão exige total inteiro em centavos, maior que zero');
  }
  const soma = totalDosItens(itens);
  if (soma !== pedido.valorTotalCentavos) {
    throw new EmissaoInvalidaError(
      `o total da nota (${pedido.valorTotalCentavos}) não é a soma dos itens (${soma}): ` +
        'nota cujo total não fecha com os itens é recusada pela prefeitura e some do caixa aqui',
    );
  }
  if (!pedido.chaveIdempotencia.trim()) {
    throw new EmissaoInvalidaError(
      'emissão exige chave de idempotência: sem ela, uma falha de rede emite a nota duas vezes',
    );
  }
}

export function validarPedidoDeCancelamento(pedido: PedidoDeCancelamento): void {
  validarEntradaDeCartao(pedido, 'cancelamento');
  if (!pedido.documentoId) throw new EmissaoInvalidaError('cancelamento sem documento');
  if (pedido.motivo.trim().length < 10) {
    throw new EmissaoInvalidaError(
      'cancelamento exige motivo escrito: a prefeitura o cobra e a auditoria também',
    );
  }
  if (!pedido.chaveIdempotencia.trim()) {
    throw new EmissaoInvalidaError('cancelamento exige chave de idempotência');
  }
}
