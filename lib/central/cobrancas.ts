/**
 * O histórico de cobranças da empresa, na Central (seção 5.5; tarefa 5.7).
 *
 * A seção 5.5 pede três coisas que esta leitura entrega: **comprovante** do que
 * foi pago, **tentativas** de cobrança e **falhas**. A fatura em si é de
 * `central/faturas.ts`; aqui estão os atos de cobrança pendurados em cada uma.
 *
 * ---------------------------------------------------------------------------
 * O que o cliente vê, e o que fica de fora
 * ---------------------------------------------------------------------------
 * Ele vê quando se tentou cobrar, em que meio, se entrou, quanto entrou e o
 * motivo da falha quando houve uma — é o que ele precisa para saber se deve
 * trocar o cartão ou ligar para o banco. Ficam de fora, deliberadamente:
 *
 *   - `adaptador` e `gateway_evento_id`: qual fornecedor a Flex usa é assunto
 *     interno, e o cliente não tem o que fazer com um id de evento;
 *   - `gateway_pagamento_id`: idem, identificador de terceiro;
 *   - `justificativa` e `registrado_por_user_id`: lançamento manual tem autor
 *     interno, e expor quem na Flex lançou é expor pessoa, não cobrança.
 *
 * O comprovante é uma **referência** do fornecedor, não um arquivo nosso: o
 * banco guarda onde achá-lo (`payments.comprovante_referencia`) e a tela diz
 * exatamente isso. Inventar um PDF da Flex com cara de comprovante de
 * instituição financeira seria afirmar o que não é.
 *
 * Guarda própria (D-250, D-252): escopo `CLIENTE`, `financeiro.ler` e a
 * organização da sessão no `WHERE` das duas consultas. Nenhum id chega pela
 * requisição: a leitura acha as cobranças das faturas da própria empresa.
 */
import { exigirEscopo, exigirPermissao, pode } from '../auth/rbac.ts';
import {
  ADAPTADOR_RESERVA,
  eTipoAlertaCobranca,
  ROTULO_TIPO_ALERTA_COBRANCA,
} from '../financeiro/alertas-tipos.ts';
import type { Banco } from '../db/driver.ts';
import { formatarReais } from '../dominio/dinheiro.ts';
import {
  eMeioPagamento,
  eResultadoTentativa,
  eStatusPagamento,
  ROTULO_MEIO_PAGAMENTO,
  ROTULO_STATUS_PAGAMENTO,
  type ResultadoTentativa,
  type StatusPagamento,
} from '../dominio/financeiro.ts';
import { dataHoraBR } from '../dominio/formato.ts';
import { orgIdObrigatorio, type Contexto } from '../tenant/contexto.ts';
import { PERMISSAO_PAGAR } from '../financeiro/pagamento-fatura.ts';

/**
 * Quantas tentativas e quantos pagamentos a Central lê de uma vez.
 *
 * Teto generoso para três anos de cobrança mensal com retentativas, e rede
 * contra lista sem fim — não paginação: o histórico é lido por fatura, e cada
 * fatura tem poucas linhas.
 */
export const LIMITE_COBRANCAS_NA_CENTRAL = 400;

/** Um pagamento que entrou (ou voltou), já formatado para a tela. */
export type PagamentoNaCentral = {
  id: string;
  status: StatusPagamento;
  statusRotulo: string;
  valor: string;
  meioRotulo: string;
  /** Quando o dinheiro entrou. Nulo enquanto o pagamento está pendente. */
  recebidoEm: string | null;
  estornadoEm: string | null;
  /** Onde consultar o comprovante no fornecedor, quando há um. */
  comprovanteReferencia: string | null;
};

/** Uma tentativa de cobrança, já formatada para a tela. */
export type TentativaNaCentral = {
  id: string;
  numero: number;
  resultado: ResultadoTentativa;
  resultadoRotulo: string;
  meioRotulo: string;
  tentadoEm: string;
  /** A frase da falha, quando a tentativa falhou. */
  falha: string | null;
};

/** O histórico de cobrança de uma fatura. */
export type AvisoNaCentral = {
  id: string;
  /** O que motivou o aviso, em português. */
  rotulo: string;
  assunto: string;
  destinatario: string;
  enviadoEm: string;
};

export type CobrancasDaFatura = {
  tentativas: TentativaNaCentral[];
  pagamentos: PagamentoNaCentral[];
  /**
   * Os avisos de cobrança que a plataforma mandou sobre esta fatura (tarefa
   * 5.8). Ficam à vista do cliente porque "vocês nunca me avisaram" é a
   * segunda frase de toda discussão de cobrança, e a primeira é "para qual
   * e-mail?" — por isso o endereço aparece junto.
   */
  avisos: AvisoNaCentral[];
};

export type CobrancasNaCentral = {
  /** Por id de fatura. Fatura sem cobrança simplesmente não tem chave aqui. */
  porFatura: Record<string, CobrancasDaFatura>;
  /** O perfil da sessão pode disparar o pagamento de uma fatura? */
  podePagar: boolean;
};

const ROTULO_RESULTADO: Record<ResultadoTentativa, string> = {
  SUCESSO: 'Paga',
  FALHA: 'Falhou',
  PENDENTE: 'Em andamento',
};

type LinhaTentativa = {
  id: string;
  invoice_id: string;
  numero: number;
  resultado: string;
  meio: string;
  tentado_em: string;
  erro_codigo: string | null;
  erro_mensagem: string | null;
};

type LinhaPagamento = {
  id: string;
  invoice_id: string;
  status: string;
  valor_centavos: number;
  meio: string;
  recebido_em: string | null;
  estornado_em: string | null;
  comprovante_referencia: string | null;
};

type LinhaAviso = {
  id: string;
  invoice_id: string;
  tipo: string;
  assunto: string;
  destinatarios: string;
  enviado_em: string;
};

function meioRotulo(meio: string): string {
  return eMeioPagamento(meio) ? ROTULO_MEIO_PAGAMENTO[meio] : meio;
}

/**
 * A frase da falha: o que o gateway disse, ou o código quando ele só mandou
 * código. Nunca "falhou" sozinho — falha sem motivo não ajuda ninguém a
 * resolver, e o banco já exige um dos dois campos.
 */
function falhaEmFrase(linha: LinhaTentativa): string | null {
  if (linha.resultado !== 'FALHA') return null;
  const mensagem = linha.erro_mensagem?.trim();
  if (mensagem) return mensagem;
  const codigo = linha.erro_codigo?.trim();
  return codigo ? `O gateway recusou com o código ${codigo}.` : 'O gateway recusou a cobrança.';
}

/**
 * As cobranças das faturas da empresa da sessão, agrupadas por fatura.
 *
 * Devolve mapa vazio — e não erro — quando não houve cobrança nenhuma: fatura
 * aberta que ninguém tentou pagar é estado legítimo, e a tela diz isso.
 */
export function minhasCobrancas(db: Banco, ctx: Contexto): CobrancasNaCentral {
  exigirEscopo(ctx, 'CLIENTE');
  exigirPermissao(ctx, 'financeiro.ler');
  const organizacao = orgIdObrigatorio(ctx);

  // As colunas são nomeadas uma a uma, nunca `SELECT *`: coluna nova nestas
  // tabelas não começa a atravessar para o componente de cliente por acidente.
  const tentativas = db.query<LinhaTentativa>(
    `SELECT id, invoice_id, numero, resultado, meio, tentado_em, erro_codigo, erro_mensagem
       FROM cobranca_tentativas
      WHERE organization_id = ?
      ORDER BY tentado_em DESC, numero DESC
      LIMIT ?`,
    [organizacao, LIMITE_COBRANCAS_NA_CENTRAL],
  );

  const pagamentos = db.query<LinhaPagamento>(
    `SELECT id, invoice_id, status, valor_centavos, meio, recebido_em, estornado_em,
            comprovante_referencia
       FROM payments
      WHERE organization_id = ?
      ORDER BY COALESCE(recebido_em, criado_em) DESC
      LIMIT ?`,
    [organizacao, LIMITE_COBRANCAS_NA_CENTRAL],
  );

  // Os avisos da mesma empresa, pela mesma regra das outras duas consultas:
  // colunas nomeadas uma a uma e `organization_id` no WHERE. O corpo do
  // e-mail não é lido — ele não está no banco, e o assunto é o que a tela
  // mostra.
  //
  // Reserva **não** é aviso: a linha nasce antes do envio para travar o
  // marco, e enquanto o adaptador for o sentinela o e-mail ainda não saiu.
  // Mostrá-la diria ao cliente que ele foi avisado sobre dinheiro quando
  // nada chegou — e o processo que morreu no meio do envio deixa exatamente
  // essa linha para trás (achado da revisão).
  const avisos = db.query<LinhaAviso>(
    `SELECT id, invoice_id, tipo, assunto, destinatarios, enviado_em
       FROM cobranca_alertas
      WHERE organization_id = ? AND adaptador <> ?
      ORDER BY enviado_em DESC
      LIMIT ?`,
    [organizacao, ADAPTADOR_RESERVA, LIMITE_COBRANCAS_NA_CENTRAL],
  );

  const porFatura: Record<string, CobrancasDaFatura> = {};
  const entrada = (faturaId: string): CobrancasDaFatura => {
    const atual = porFatura[faturaId];
    if (atual) return atual;
    const nova: CobrancasDaFatura = { tentativas: [], pagamentos: [], avisos: [] };
    porFatura[faturaId] = nova;
    return nova;
  };

  for (const linha of tentativas) {
    // Resultado fora do catálogo não é normalizado em silêncio: a tela diria à
    // empresa um desfecho que não é o do banco.
    if (!eResultadoTentativa(linha.resultado)) {
      throw new Error(`resultado de tentativa fora do catálogo: ${linha.resultado}`);
    }
    entrada(linha.invoice_id).tentativas.push({
      id: linha.id,
      numero: linha.numero,
      resultado: linha.resultado,
      resultadoRotulo: ROTULO_RESULTADO[linha.resultado],
      meioRotulo: meioRotulo(linha.meio),
      tentadoEm: dataHoraBR(linha.tentado_em),
      falha: falhaEmFrase(linha),
    });
  }

  for (const linha of pagamentos) {
    if (!eStatusPagamento(linha.status)) {
      throw new Error(`status de pagamento fora do catálogo: ${linha.status}`);
    }
    entrada(linha.invoice_id).pagamentos.push({
      id: linha.id,
      status: linha.status,
      statusRotulo: ROTULO_STATUS_PAGAMENTO[linha.status],
      valor: formatarReais(linha.valor_centavos),
      meioRotulo: meioRotulo(linha.meio),
      recebidoEm: linha.recebido_em ? dataHoraBR(linha.recebido_em) : null,
      estornadoEm: linha.estornado_em ? dataHoraBR(linha.estornado_em) : null,
      comprovanteReferencia: linha.comprovante_referencia,
    });
  }

  for (const linha of avisos) {
    // Tipo fora do catálogo não é maquiado: a tela diria ao cliente que foi
    // avisado de algo diferente do que está gravado.
    if (!eTipoAlertaCobranca(linha.tipo)) {
      throw new Error(`tipo de aviso de cobrança fora do catálogo: ${linha.tipo}`);
    }
    entrada(linha.invoice_id).avisos.push({
      id: linha.id,
      rotulo: ROTULO_TIPO_ALERTA_COBRANCA[linha.tipo],
      assunto: linha.assunto,
      destinatario: linha.destinatarios,
      enviadoEm: dataHoraBR(linha.enviado_em),
    });
  }

  return { porFatura, podePagar: pode(ctx, PERMISSAO_PAGAR) };
}
