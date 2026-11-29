/**
 * Webhook do gateway: validação de assinatura, idempotência por evento e
 * reprocessamento seguro (seções 5.5, 7 e 13; tarefa 5.6).
 *
 * ---------------------------------------------------------------------------
 * Três perguntas, em ordem, e nenhuma delas confia no corpo
 * ---------------------------------------------------------------------------
 *  1. **quem mandou?** A porta confere a assinatura HMAC sobre os bytes
 *     recebidos. Até isso passar, o corpo é texto de desconhecido: não é
 *     interpretado, não é guardado, não entra em log. Assinatura que não
 *     confere vira um evento de auditoria e nada mais — nem linha em
 *     `gateway_eventos`, porque deixar um desconhecido escolher `evento_id`
 *     permitiria bloquear o evento verdadeiro que chegasse depois;
 *  2. **este evento já foi tratado?** `gateway_eventos` tem `UNIQUE (adaptador,
 *     evento_id)`. O segundo reenvio do mesmo evento não aplica nada: devolve
 *     `DUPLICADO`, que a rota responde com 200 para o fornecedor parar de
 *     insistir;
 *  3. **de quem é este dinheiro?** A empresa **nunca** vem do corpo. Ela é lida
 *     da fatura que carrega a cobrança do gateway (`invoices.gateway_fatura_id`,
 *     único desde 022) ou do pagamento que carrega o identificador dele. Corpo
 *     que mencione organização é ignorado: é a única forma de um evento forjado
 *     não conseguir mover dinheiro de outra empresa.
 *
 * ---------------------------------------------------------------------------
 * Por que o registro do evento é commitado antes de aplicar
 * ---------------------------------------------------------------------------
 * São duas transações, de propósito:
 *
 *   * a primeira **reserva** o evento (`resultado = 'ERRO'`, "em
 *     processamento") e termina. É o que garante que, se a aplicação explodir
 *     no meio, sobra registro de que o evento chegou;
 *   * a segunda **aplica** — pagamento, fatura, tentativa, auditoria e a
 *     conclusão do evento, tudo junto. Se qualquer parte falhar, ela desfaz
 *     inteira e a reserva continua marcada `ERRO`.
 *
 * E é exatamente isso que faz o reprocessamento ser seguro: `APLICADO`,
 * `IGNORADO` e `RETIDO` recusam reenvio; `ERRO` aceita, retoma do começo e
 * incrementa `tentativas`. Uma transação só não daria as duas coisas — ou se
 * perdia o registro do evento, ou se mantinha dinheiro escrito pela metade.
 *
 * ---------------------------------------------------------------------------
 * Ignorar, reter e falhar são três coisas
 * ---------------------------------------------------------------------------
 *  * `IGNORADO` — evento legítimo sem efeito nenhum: tipo que a plataforma não
 *    trata, cobrança que ela não conhece, estorno já registrado. 200, e acabou;
 *  * `RETIDO` — evento que **deveria** ter efeito e a plataforma não aplica
 *    sozinha: confirmação sem valor, confirmação acima do saldo, fatura em
 *    estado que não aceita pagamento, estorno parcial de fatura quitada. Responde
 *    200, porque reenviar não muda nenhum desses — devolver 500 punha o
 *    fornecedor num laço eterno (achado da revisão) —, e sai no log como erro,
 *    com a linha na fila de `RETIDO` para a conciliação manual da seção 6.5;
 *  * `ERRO` — defeito ou indisponibilidade. 500, e o reenvio retoma.
 *
 * Nenhum dos três termina em silêncio: os dois últimos vão para o log e para a
 * trilha, porque dinheiro confirmado que não entrou no banco é o caso em que
 * silêncio custa caro.
 *
 * ---------------------------------------------------------------------------
 * Guarda
 * ---------------------------------------------------------------------------
 * **Sem guarda de permissão, e por um motivo**: não há usuário nesta chamada.
 * Quem autentica é a assinatura do evento, e o ator da trilha é `SISTEMA`. O
 * que substitui a guarda é o recorte: a organização é resolvida no servidor, a
 * partir do identificador do gateway, e todo `WHERE` daqui para frente leva
 * essa organização. Por isso esta função só pode ser chamada pela rota do
 * webhook — nenhum caminho de usuário deve passar por aqui.
 */
import { registrarAlteracao, registrarEvento } from '../auditoria.ts';
import type { Ator, Origem } from '../auditoria.ts';
import type { Banco } from '../db/driver.ts';
import { novoId } from '../dominio/id.ts';
import { eMeioPagamento, type MeioPagamento, type StatusFatura } from '../dominio/financeiro.ts';
import { log } from '../log.ts';
import {
  portaWebhookPagamento,
  type EventoBruto,
  type EventoDePagamento,
  type MotivoRecusaWebhook,
  type PortaWebhookPagamento,
} from '../integracoes/pagamento/index.ts';

/** As ações desta superfície na trilha. */
export const ACAO_WEBHOOK = {
  assinaturaInvalida: 'pagamento.webhook.assinatura_invalida',
  // Assinatura boa e corpo que não é evento: fica separado da assinatura
  // inválida porque é um problema do fornecedor, não de quem o imita.
  corpoIlegivel: 'pagamento.webhook.corpo_ilegivel',
  retido: 'pagamento.webhook.retido',
  duplicado: 'pagamento.webhook.duplicado',
  ignorado: 'pagamento.webhook.ignorado',
  falhou: 'pagamento.webhook.falhou',
  pagamentoConfirmado: 'pagamento.confirmado',
  cobrancaRecusada: 'cobranca.recusada',
  pagamentoEstornado: 'pagamento.estornado',
  faturaSincronizada: 'fatura.sincronizada',
} as const;

export const ENTIDADE_EVENTO = 'gateway_eventos';
const ENTIDADE_FATURA = 'invoices';
const ENTIDADE_PAGAMENTO = 'payments';

/** Por que o evento não produziu efeito, ou por que falhou. Catálogo fechado. */
export const DETALHES_WEBHOOK = {
  estornoParcialExigeDecisao:
    'estorno parcial de fatura quitada: quanto a empresa ainda deve é decisão de uma pessoa',
  emProcessamento: 'recebido, em processamento',
  tipoNaoTratado: 'tipo de evento que a plataforma não trata',
  cobrancaDesconhecida: 'cobrança do gateway que a plataforma não conhece',
  semEfeito: 'evento sem efeito no estado atual da fatura',
  pagamentoJaRegistrado: 'pagamento já registrado por evento anterior',
  pagamentoDesconhecido: 'estorno de pagamento que a plataforma não registrou',
  estornoJaRegistrado: 'estorno já registrado',
  valorAusente: 'confirmação sem valor: não é possível registrar o pagamento',
  valorAcimaDoSaldo: 'confirmação acima do saldo em aberto da fatura',
  faturaNaoCobravel: 'fatura em estado que não aceita pagamento',
  erroAoAplicar: 'falha ao aplicar o evento',
} as const;

export type DetalheWebhook = (typeof DETALHES_WEBHOOK)[keyof typeof DETALHES_WEBHOOK];

export type ResultadoWebhook =
  | {
      ok: true;
      situacao: 'APLICADO';
      eventoId: string;
      registroId: string;
      faturaId: string;
      pagamentoId?: string;
      /**
       * A cobrança foi recusada, e este cliente precisa saber (tarefa 5.8).
       * Quem recebe o resultado manda o aviso: o envio é rede, e esta função
       * é síncrona de propósito — webhook de dinheiro grava e responde.
       */
      alertaDeFalha?: { organizationId: string; invoiceId: string; tentativaId: string };
    }
  | {
      ok: true;
      situacao: 'IGNORADO' | 'DUPLICADO' | 'RETIDO';
      eventoId: string;
      registroId: string;
      detalhe: string;
    }
  | { ok: false; motivo: MotivoRecusaWebhook }
  | { ok: false; motivo: 'erro_ao_aplicar'; eventoId: string; registroId: string; detalhe: string };

type LinhaEvento = {
  id: string;
  resultado: string;
  tentativas: number;
  invoice_id: string | null;
  payment_id: string | null;
  detalhe: string | null;
};

type FaturaDoEvento = {
  id: string;
  organization_id: string;
  numero: string;
  status: string;
  status_em: string;
  vencimento_em: string;
  valor_total_centavos: number;
  valor_pago_centavos: number;
};

type PagamentoDoEvento = {
  id: string;
  organization_id: string;
  invoice_id: string;
  status: string;
  valor_centavos: number;
};

const ATOR_WEBHOOK: Ator = { tipo: 'SISTEMA', nome: 'Webhook do gateway de pagamento' };

/**
 * Estados de fatura que aceitam pagamento, iguais aos de
 * `trg_payments_fatura_cobravel`. Repetidos aqui para a recusa virar frase em
 * vez de exceção crua de gatilho no meio da transação.
 */
const FATURA_ACEITA_PAGAMENTO: readonly string[] = [
  'ABERTA',
  'EM_PROCESSAMENTO',
  'VENCIDA',
  'PAGA',
];

/** Estados de fatura em que a cobrança está em curso e pode voltar atrás. */
const FATURA_EM_COBRANCA: readonly string[] = ['ABERTA', 'VENCIDA', 'EM_PROCESSAMENTO'];

/**
 * Instante de transição que o banco aceita.
 *
 * `trg_invoices_transicao` recusa `status_em` anterior **ou igual** ao atual.
 * Fatura aberta e paga no mesmo milissegundo é raro em produção e comum em
 * teste, e um milissegundo à frente é mais honesto que uma transação abortada
 * no meio da aplicação de um pagamento confirmado.
 */
function instanteDeTransicao(statusEmAtual: string, agora: Date): string {
  return new Date(Math.max(agora.getTime(), Date.parse(statusEmAtual) + 1)).toISOString();
}

/** O meio da porta de cobrança no vocabulário de `payments`. */
function meioDoPagamento(meio: string | undefined): MeioPagamento {
  return meio !== undefined && eMeioPagamento(meio) ? meio : 'OUTRO';
}

/** Quanto a fatura já recebeu, pela soma dos pagamentos que abatem. */
function recebidoDaFatura(db: Banco, faturaId: string, organizacao: string): number {
  const linha = db.one<{ total: number }>(
    `SELECT COALESCE(SUM(valor_centavos), 0) AS total
       FROM payments
      WHERE invoice_id = ? AND organization_id = ?
        AND status IN ('PARCIAL', 'RECEBIDO')`,
    [faturaId, organizacao],
  );
  return linha?.total ?? 0;
}

/** Próximo número da tentativa de cobrança desta fatura. */
function proximaTentativa(db: Banco, faturaId: string, organizacao: string): number {
  const linha = db.one<{ maximo: number }>(
    `SELECT COALESCE(MAX(numero), 0) AS maximo
       FROM cobranca_tentativas
      WHERE invoice_id = ? AND organization_id = ?`,
    [faturaId, organizacao],
  );
  return (linha?.maximo ?? 0) + 1;
}

/**
 * Recebe um evento do gateway.
 *
 * Nunca lança por causa do evento: toda recusa é um retorno, porque quem chama
 * é uma rota HTTP que precisa escolher o código de resposta. Exceção aqui só
 * sai de defeito de infraestrutura — e mesmo essa é capturada na aplicação,
 * virando `erro_ao_aplicar` com a reserva marcada para reprocessar.
 */
export function receberEventoDoGateway(
  db: Banco,
  bruto: EventoBruto,
  contexto: { origem: Origem; agora?: Date; porta?: PortaWebhookPagamento },
): ResultadoWebhook {
  const agora = contexto.agora ?? new Date();
  const porta = contexto.porta ?? portaWebhookPagamento();
  const origem = contexto.origem;

  // --- 1. quem mandou ------------------------------------------------------
  const validacao = porta.validar(bruto);
  if (!validacao.ok) {
    // O corpo não entra na trilha nem no log: ele é de desconhecido, e pode
    // trazer qualquer coisa dentro. O que fica registrado é que chegou, de
    // onde, por qual adaptador e por que foi recusado.
    registrarEvento(
      db,
      {
        ator: ATOR_WEBHOOK,
        origem,
        organizationId: null,
        // Corpo ilegível tem ação própria: a assinatura dele **conferiu**, e
        // arquivá-lo como assinatura inválida confundiria tentativa de fraude
        // com fornecedor que mudou de formato (achado da revisão).
        acao:
          validacao.motivo === 'corpo_ilegivel'
            ? ACAO_WEBHOOK.corpoIlegivel
            : ACAO_WEBHOOK.assinaturaInvalida,
        entidade: ENTIDADE_EVENTO,
        detalhe: {
          motivo: validacao.motivo,
          adaptador: porta.adaptador,
          bytes: bruto.corpo.length,
        },
      },
      agora,
    );
    log.warn('pagamento.webhook.recusado', {
      motivo: validacao.motivo,
      adaptador: porta.adaptador,
    });
    return { ok: false, motivo: validacao.motivo };
  }

  const evento = validacao.evento;

  // --- 2. já foi tratado? --------------------------------------------------
  const reserva = reservar(db, porta.adaptador, evento, agora);
  if (reserva.duplicado) {
    registrarEvento(
      db,
      {
        ator: ATOR_WEBHOOK,
        origem,
        organizationId: reserva.organizacao,
        acao: ACAO_WEBHOOK.duplicado,
        entidade: ENTIDADE_EVENTO,
        entidadeId: reserva.registroId,
        detalhe: {
          eventoId: evento.eventoId,
          tipo: evento.tipo,
          resultadoAnterior: reserva.resultadoAnterior,
        },
      },
      agora,
    );
    return {
      ok: true,
      situacao: 'DUPLICADO',
      eventoId: evento.eventoId,
      registroId: reserva.registroId,
      detalhe: reserva.detalhe ?? DETALHES_WEBHOOK.emProcessamento,
    };
  }

  // --- 3. aplicar ----------------------------------------------------------
  try {
    return db.transacao<ResultadoWebhook>(() =>
      aplicar(db, { evento, registroId: reserva.registroId, origem, agora, adaptador: porta.adaptador }),
    );
  } catch (erro) {
    // A transação de aplicação foi desfeita inteira; a reserva continua
    // `ERRO`, e é por ela que o reenvio retoma. O detalhe é gravado fora da
    // transação que falhou, por isso em escrita própria.
    const mensagem = erro instanceof Error ? erro.message : String(erro);
    // Aqui só chega defeito ou indisponibilidade: estado que não permite
    // aplicar é decidido antes de qualquer escrita e termina em `RETIDO`, sem
    // exceção. A frase do catálogo é a que a fila mostra a quem vai resolver; a
    // mensagem crua vai só para o log.
    const detalhe = DETALHES_WEBHOOK.erroAoAplicar;
    log.error('pagamento.webhook.falhou', {
      eventoId: evento.eventoId,
      tipo: evento.tipo,
      detalhe,
      erro: mensagem,
    });
    try {
      db.run(`UPDATE gateway_eventos SET detalhe = ?, atualizado_em = ? WHERE id = ?`, [
        detalhe,
        agora.toISOString(),
        reserva.registroId,
      ]);
      registrarEvento(
        db,
        {
          ator: ATOR_WEBHOOK,
          origem,
          organizationId: null,
          acao: ACAO_WEBHOOK.falhou,
          entidade: ENTIDADE_EVENTO,
          entidadeId: reserva.registroId,
          detalhe: { eventoId: evento.eventoId, tipo: evento.tipo, motivo: detalhe },
        },
        agora,
      );
    } catch (segundo) {
      // Banco indisponível. O log é o que resta, e a resposta 500 faz o
      // fornecedor reenviar.
      log.error('pagamento.webhook.falhou_ao_registrar', {
        eventoId: evento.eventoId,
        erro: segundo instanceof Error ? segundo.message : String(segundo),
      });
    }
    return {
      ok: false,
      motivo: 'erro_ao_aplicar',
      eventoId: evento.eventoId,
      registroId: reserva.registroId,
      detalhe,
    };
  }
}

type Reserva = {
  registroId: string;
  duplicado: boolean;
  resultadoAnterior?: string;
  detalhe?: string | null;
  organizacao?: string | null;
};

/**
 * Reserva o evento e termina a transação.
 *
 * A corrida entre dois reenvios simultâneos é resolvida pelo índice único: o
 * segundo `INSERT` falha, a leitura seguinte encontra a linha do primeiro e o
 * evento é tratado como duplicado. Não há `SELECT` antes do `INSERT` para
 * "conferir se existe" — essa conferência é justamente a que duas requisições
 * simultâneas passam juntas.
 */
function reservar(
  db: Banco,
  adaptador: string,
  evento: EventoDePagamento,
  agora: Date,
): Reserva {
  const iso = agora.toISOString();
  const id = novoId('gwe');

  try {
    db.run(
      `INSERT INTO gateway_eventos (
         id, adaptador, evento_id, tipo, gateway_cobranca_id, valor_centavos,
         recebido_em, processado_em, resultado, detalhe, tentativas, criado_em, atualizado_em
       ) VALUES (?, ?, ?, ?, ?, ?, ?, NULL, 'ERRO', ?, 1, ?, ?)`,
      [
        id,
        adaptador,
        evento.eventoId,
        evento.tipo,
        evento.cobrancaId,
        evento.valorCentavos ?? null,
        iso,
        DETALHES_WEBHOOK.emProcessamento,
        iso,
        iso,
      ],
    );
    return { registroId: id, duplicado: false };
  } catch {
    const existente = db.one<LinhaEvento & { organization_id: string | null }>(
      `SELECT id, resultado, tentativas, invoice_id, payment_id, detalhe, organization_id
         FROM gateway_eventos
        WHERE adaptador = ? AND evento_id = ?`,
      [adaptador, evento.eventoId],
    );
    // Falha de inserção sem linha correspondente não é duplicidade: é defeito
    // (CHECK recusado, banco indisponível). Ela sobe, e a rota responde 500.
    if (!existente) {
      throw new Error(
        `evento ${evento.eventoId} não pôde ser registrado e não existe: ` +
          'recusa do esquema, não duplicidade',
      );
    }
    if (existente.resultado !== 'ERRO') {
      return {
        registroId: existente.id,
        duplicado: true,
        resultadoAnterior: existente.resultado,
        detalhe: existente.detalhe,
        organizacao: existente.organization_id,
      };
    }
    // Reprocessamento: a mesma linha, uma tentativa a mais.
    db.run(`UPDATE gateway_eventos SET tentativas = tentativas + 1, atualizado_em = ? WHERE id = ?`, [
      iso,
      existente.id,
    ]);
    return { registroId: existente.id, duplicado: false };
  }
}

type Passo = {
  evento: EventoDePagamento;
  registroId: string;
  origem: Origem;
  /** Qual adaptador validou o evento. Vai para `cobranca_tentativas`. */
  adaptador: string;
  agora: Date;
};

/** Conclui o evento na mesma transação em que o efeito foi escrito. */
function concluir(
  db: Banco,
  passo: Passo,
  dados: {
    resultado: 'APLICADO' | 'IGNORADO' | 'RETIDO';
    detalhe?: string;
    organizacao?: string | null;
    faturaId?: string | null;
    pagamentoId?: string | null;
  },
): void {
  db.run(
    `UPDATE gateway_eventos
        SET resultado = ?, detalhe = ?, processado_em = ?, atualizado_em = ?,
            organization_id = COALESCE(?, organization_id),
            invoice_id = COALESCE(?, invoice_id),
            payment_id = COALESCE(?, payment_id)
      WHERE id = ?`,
    [
      dados.resultado,
      dados.detalhe ?? null,
      passo.agora.toISOString(),
      passo.agora.toISOString(),
      dados.organizacao ?? null,
      dados.faturaId ?? null,
      dados.pagamentoId ?? null,
      passo.registroId,
    ],
  );
}

type Alvo = { organizacao?: string | null; faturaId?: string | null };

/**
 * Encerra o evento sem efeito.
 *
 * `IGNORADO` é para evento legítimo que nada tinha a fazer; `RETIDO` é para
 * evento que **deveria** ter efeito e a plataforma não pode aplicar sozinha.
 * Os dois respondem 200 ao fornecedor — reenvio não resolve nenhum dos dois —, e
 * a diferença está na fila: `RETIDO` espera uma pessoa, pela conciliação manual
 * (seção 6.5), e sai no log como erro para quem observa a operação.
 */
function encerrarSemEfeito(
  db: Banco,
  passo: Passo,
  resultado: 'IGNORADO' | 'RETIDO',
  detalhe: string,
  alvo?: Alvo,
): ResultadoWebhook {
  concluir(db, passo, {
    resultado,
    detalhe,
    organizacao: alvo?.organizacao ?? null,
    faturaId: alvo?.faturaId ?? null,
  });
  registrarEvento(
    db,
    {
      ator: ATOR_WEBHOOK,
      origem: passo.origem,
      organizationId: alvo?.organizacao ?? null,
      acao: resultado === 'RETIDO' ? ACAO_WEBHOOK.retido : ACAO_WEBHOOK.ignorado,
      entidade: ENTIDADE_EVENTO,
      entidadeId: passo.registroId,
      detalhe: { eventoId: passo.evento.eventoId, tipo: passo.evento.tipo, motivo: detalhe },
    },
    passo.agora,
  );
  if (resultado === 'RETIDO') {
    log.error('pagamento.webhook.retido', {
      eventoId: passo.evento.eventoId,
      tipo: passo.evento.tipo,
      motivo: detalhe,
    });
  }
  return {
    ok: true,
    situacao: resultado,
    eventoId: passo.evento.eventoId,
    registroId: passo.registroId,
    detalhe,
  };
}

function ignorar(db: Banco, passo: Passo, detalhe: string, alvo?: Alvo): ResultadoWebhook {
  return encerrarSemEfeito(db, passo, 'IGNORADO', detalhe, alvo);
}

/**
 * Evento que a plataforma não aplica sozinha, e que reenvio não resolve.
 *
 * Nenhuma escrita de dinheiro acontece antes daqui: toda retenção é decidida
 * sobre o estado lido, nunca no meio de uma gravação.
 */
function reter(db: Banco, passo: Passo, detalhe: string, alvo?: Alvo): ResultadoWebhook {
  return encerrarSemEfeito(db, passo, 'RETIDO', detalhe, alvo);
}

function aplicar(db: Banco, passo: Passo): ResultadoWebhook {
  const { evento } = passo;

  // Tipo que a plataforma não trata encerra aqui, antes de qualquer busca:
  // fornecedor manda evento de cliente, de cartão a vencer, de assinatura
  // renovada, e nada disso é assunto desta rota.
  if (evento.tipo === 'DESCONHECIDO') {
    return ignorar(db, passo, DETALHES_WEBHOOK.tipoNaoTratado);
  }

  // --- a empresa, resolvida no servidor ------------------------------------
  const fatura = faturaDoEvento(db, evento);
  if (!fatura) return ignorar(db, passo, DETALHES_WEBHOOK.cobrancaDesconhecida);
  const organizacao = fatura.organization_id;

  switch (evento.status) {
    case 'CONFIRMADA':
      return confirmar(db, passo, fatura);
    case 'RECUSADA':
    case 'CANCELADA':
      return recusar(db, passo, fatura);
    case 'ESTORNADA':
      return estornar(db, passo, fatura);
    case 'EM_PROCESSAMENTO':
      return sincronizarEmProcessamento(db, passo, fatura);
    case 'PENDENTE':
    default:
      return ignorar(db, passo, DETALHES_WEBHOOK.semEfeito, {
        organizacao,
        faturaId: fatura.id,
      });
  }
}

/**
 * A fatura a que o evento se refere.
 *
 * Dois caminhos, nesta ordem: a cobrança do gateway gravada na fatura e, se não
 * houver, o pagamento que carrega o identificador do gateway — que é o caso do
 * estorno de uma cobrança cuja fatura já foi conciliada por outro caminho. Os
 * dois saem de coluna única no banco (`idx_invoices_gateway_fatura`,
 * `idx_payments_gateway`), então não há ambiguidade a resolver por ordem de
 * leitura.
 */
function faturaDoEvento(db: Banco, evento: EventoDePagamento): FaturaDoEvento | null {
  const CAMPOS = `id, organization_id, numero, status, status_em, vencimento_em,
                  valor_total_centavos, valor_pago_centavos`;

  const porCobranca = db.one<FaturaDoEvento>(
    `SELECT ${CAMPOS} FROM invoices WHERE gateway_fatura_id = ?`,
    [evento.cobrancaId],
  );
  if (porCobranca) return porCobranca;

  const pagamento = pagamentoDoEvento(db, evento);
  if (!pagamento) return null;
  return db.one<FaturaDoEvento>(
    `SELECT ${CAMPOS} FROM invoices WHERE id = ? AND organization_id = ?`,
    [pagamento.invoice_id, pagamento.organization_id],
  );
}

/** O pagamento que o gateway identifica neste evento, se já existir. */
function pagamentoDoEvento(db: Banco, evento: EventoDePagamento): PagamentoDoEvento | null {
  const ids = [evento.pagamentoId, evento.cobrancaId].filter(
    (valor): valor is string => typeof valor === 'string' && valor.trim() !== '',
  );
  for (const id of ids) {
    const linha = db.one<PagamentoDoEvento>(
      `SELECT id, organization_id, invoice_id, status, valor_centavos
         FROM payments WHERE gateway_pagamento_id = ?`,
      [id],
    );
    if (linha) return linha;
  }
  return null;
}

/** O identificador que o pagamento vai carregar. */
function idDoPagamentoNoGateway(evento: EventoDePagamento): string {
  return evento.pagamentoId?.trim() || evento.cobrancaId;
}

/**
 * Algum evento anterior desta mesma cobrança já virou pagamento?
 *
 * Lido de `gateway_eventos`, que é onde fica escrito o que cada evento
 * produziu. Serve ao caso do evento sem identificador de pagamento, em que a
 * chave de `payments` não basta para reconhecer a repetição.
 */
function cobrancaJaProduziuPagamento(db: Banco, passo: Passo): boolean {
  const linha = db.one<{ total: number }>(
    `SELECT COUNT(*) AS total
       FROM gateway_eventos
      WHERE gateway_cobranca_id = ?
        AND id <> ?
        AND resultado = 'APLICADO'
        AND payment_id IS NOT NULL`,
    [passo.evento.cobrancaId, passo.registroId],
  );
  return (linha?.total ?? 0) > 0;
}

// ---------------------------------------------------------------------------
// Confirmação: o dinheiro entrou
// ---------------------------------------------------------------------------
function confirmar(db: Banco, passo: Passo, fatura: FaturaDoEvento): ResultadoWebhook {
  const { evento, agora } = passo;
  const organizacao = fatura.organization_id;
  const iso = agora.toISOString();

  // Já registrado por evento anterior: nada a fazer, e isto é a segunda rede
  // da idempotência — a primeira é `UNIQUE (adaptador, evento_id)`, e esta pega
  // o caso de dois eventos **diferentes** confirmando a mesma cobrança.
  const existente = pagamentoDoEvento(db, evento);
  if (existente) {
    return ignorar(db, passo, DETALHES_WEBHOOK.pagamentoJaRegistrado, {
      organizacao,
      faturaId: fatura.id,
    });
  }

  // Evento sem identificador de pagamento é ambíguo, e a ambiguidade resolve
  // para "não cobrar duas vezes".
  //
  // O achado é da revisão desta tarefa: a chave gravada é `pagamentoId` quando
  // há um, e a cobrança quando não há. Se o primeiro evento traz
  // `pagamento_id` e o segundo não, as duas chaves divergem, `idx_payments_gateway`
  // não vê colisão e a fatura recebe o dobro. Quando o evento não identifica o
  // pagamento, não há como distinguir confirmação nova de repetição — então
  // qualquer evento já aplicado para a **mesma cobrança** que tenha produzido
  // pagamento encerra este aqui.
  if (!evento.pagamentoId?.trim() && cobrancaJaProduziuPagamento(db, passo)) {
    return ignorar(db, passo, DETALHES_WEBHOOK.pagamentoJaRegistrado, {
      organizacao,
      faturaId: fatura.id,
    });
  }

  if (evento.valorCentavos === undefined) {
    return reter(db, passo, DETALHES_WEBHOOK.valorAusente, {
      organizacao,
      faturaId: fatura.id,
    });
  }
  if (!FATURA_ACEITA_PAGAMENTO.includes(fatura.status)) {
    return reter(db, passo, DETALHES_WEBHOOK.faturaNaoCobravel, {
      organizacao,
      faturaId: fatura.id,
    });
  }

  const recebidoAntes = recebidoDaFatura(db, fatura.id, organizacao);
  const saldo = fatura.valor_total_centavos - recebidoAntes;
  if (evento.valorCentavos > saldo) {
    return reter(db, passo, DETALHES_WEBHOOK.valorAcimaDoSaldo, {
      organizacao,
      faturaId: fatura.id,
    });
  }

  const recebidoDepois = recebidoAntes + evento.valorCentavos;
  const quita = recebidoDepois >= fatura.valor_total_centavos;
  const vaiQuitar = quita && fatura.status !== 'PAGA';
  const pagamentoId = novoId('pay');

  db.run(
    `INSERT INTO payments (
       id, organization_id, invoice_id, status, valor_centavos, meio, origem,
       gateway_pagamento_id, comprovante_referencia, recebido_em, conciliado_em,
       criado_em, atualizado_em
     ) VALUES (?, ?, ?, ?, ?, ?, 'GATEWAY', ?, ?, ?, ?, ?, ?)`,
    [
      pagamentoId,
      organizacao,
      fatura.id,
      quita ? 'RECEBIDO' : 'PARCIAL',
      evento.valorCentavos,
      meioDoPagamento(evento.meio),
      idDoPagamentoNoGateway(evento),
      evento.comprovanteReferencia ?? null,
      // O instante é o do fornecedor, não o nosso: quem confirmou foi o banco
      // do pagador, e a data de recebimento é contábil.
      evento.ocorridoEm,
      // Pagamento vindo do gateway nasce conciliado: ele **é** o extrato.
      iso,
      iso,
      iso,
    ],
  );

  // A soma e a quitação numa escrita só: o gatilho confere a soma contra os
  // pagamentos daquele instante, e `PAGA` exige `pago_em` e soma cheia na mesma
  // linha.
  const statusEm = instanteDeTransicao(fatura.status_em, agora);
  db.run(
    vaiQuitar
      ? `UPDATE invoices
            SET valor_pago_centavos = ?, status = 'PAGA', status_em = ?, pago_em = ?,
                atualizado_em = ?
          WHERE id = ? AND organization_id = ?`
      : `UPDATE invoices
            SET valor_pago_centavos = ?, atualizado_em = ?
          WHERE id = ? AND organization_id = ?`,
    vaiQuitar
      ? [recebidoDepois, statusEm, iso, iso, fatura.id, organizacao]
      : [recebidoDepois, iso, fatura.id, organizacao],
  );

  const tentativaId = novoId('cbt');
  db.run(
    `INSERT INTO cobranca_tentativas (
       id, organization_id, invoice_id, payment_id, numero, tentado_em, resultado,
       meio, adaptador, gateway_evento_id, criado_em
     ) VALUES (?, ?, ?, ?, ?, ?, 'SUCESSO', ?, ?, ?, ?)`,
    [
      tentativaId,
      organizacao,
      fatura.id,
      pagamentoId,
      proximaTentativa(db, fatura.id, organizacao),
      evento.ocorridoEm,
      meioDoPagamento(evento.meio),
      // Qual adaptador respondeu: o do evento, que é o do fornecedor em uso.
      passo.adaptador,
      evento.eventoId,
      iso,
    ],
  );

  registrarEvento(
    db,
    {
      ator: ATOR_WEBHOOK,
      origem: passo.origem,
      organizationId: organizacao,
      acao: ACAO_WEBHOOK.pagamentoConfirmado,
      entidade: ENTIDADE_PAGAMENTO,
      entidadeId: pagamentoId,
      campo: 'valor_centavos',
      // O pagamento não existia: o anterior é zero, não `null` (mesma regra do
      // lançamento manual).
      valorAnterior: 0,
      valorNovo: evento.valorCentavos,
      detalhe: {
        faturaId: fatura.id,
        numeroFatura: fatura.numero,
        meio: meioDoPagamento(evento.meio),
        origem: 'GATEWAY',
        eventoId: evento.eventoId,
        gatewayCobrancaId: evento.cobrancaId,
        comprovante: evento.comprovanteReferencia ?? null,
      },
    },
    agora,
  );

  registrarAlteracao(
    db,
    {
      ator: ATOR_WEBHOOK,
      origem: passo.origem,
      organizationId: organizacao,
      acao: ACAO_WEBHOOK.pagamentoConfirmado,
      entidade: ENTIDADE_FATURA,
      entidadeId: fatura.id,
      antes: { valor_pago_centavos: fatura.valor_pago_centavos, status: fatura.status },
      depois: {
        valor_pago_centavos: recebidoDepois,
        status: vaiQuitar ? 'PAGA' : fatura.status,
      },
    },
    agora,
  );

  concluir(db, passo, {
    resultado: 'APLICADO',
    organizacao,
    faturaId: fatura.id,
    pagamentoId,
  });

  return {
    ok: true,
    situacao: 'APLICADO',
    eventoId: evento.eventoId,
    registroId: passo.registroId,
    faturaId: fatura.id,
    pagamentoId,
  };
}

// ---------------------------------------------------------------------------
// Recusa e cancelamento: a cobrança não aconteceu
// ---------------------------------------------------------------------------
/**
 * Recusa e cancelamento caem no mesmo caminho: nos dois a cobrança não
 * aconteceu, e o que a plataforma faz é registrar a tentativa e devolver a
 * fatura ao estado em que ela pode ser cobrada de novo.
 *
 * O que **não** acontece aqui: cancelar a fatura. Cancelar fatura é ato
 * comercial, exige motivo escrito por alguém e apaga dívida — gateway que
 * cancelou uma cobrança não decidiu que a empresa não deve mais.
 */
function recusar(db: Banco, passo: Passo, fatura: FaturaDoEvento): ResultadoWebhook {
  const { evento, agora } = passo;
  const organizacao = fatura.organization_id;
  const iso = agora.toISOString();

  if (!FATURA_EM_COBRANCA.includes(fatura.status)) {
    return ignorar(db, passo, DETALHES_WEBHOOK.semEfeito, {
      organizacao,
      faturaId: fatura.id,
    });
  }

  const codigo =
    evento.recusaCodigo?.trim() ||
    (evento.status === 'CANCELADA' ? 'CANCELADA_NO_GATEWAY' : 'RECUSA_SEM_CODIGO');

  // O id é guardado: o aviso de falha (tarefa 5.8) usa a tentativa como marco.
  const tentativaId = novoId('cbt');
  db.run(
    `INSERT INTO cobranca_tentativas (
       id, organization_id, invoice_id, payment_id, numero, tentado_em, resultado,
       meio, erro_codigo, erro_mensagem, adaptador, gateway_evento_id, criado_em
     ) VALUES (?, ?, ?, NULL, ?, ?, 'FALHA', ?, ?, ?, ?, ?, ?)`,
    [
      tentativaId,
      organizacao,
      fatura.id,
      proximaTentativa(db, fatura.id, organizacao),
      evento.ocorridoEm,
      meioDoPagamento(evento.meio),
      codigo,
      evento.recusaMotivo?.trim() || null,
      passo.adaptador,
      evento.eventoId,
      iso,
    ],
  );

  // Fatura que estava em processamento volta a cobrável. Vencida continua
  // vencida; aberta cuja data já passou vira vencida, porque é o que o
  // calendário diz — e deixá-la "aberta" esconderia inadimplência.
  const dataDoEvento = evento.ocorridoEm.slice(0, 10);
  const alvo: StatusFatura | null =
    fatura.status === 'EM_PROCESSAMENTO'
      ? fatura.vencimento_em < dataDoEvento
        ? 'VENCIDA'
        : 'ABERTA'
      : fatura.status === 'ABERTA' && fatura.vencimento_em < dataDoEvento
        ? 'VENCIDA'
        : null;

  if (alvo) {
    db.run(
      `UPDATE invoices SET status = ?, status_em = ?, atualizado_em = ?
        WHERE id = ? AND organization_id = ?`,
      [alvo, instanteDeTransicao(fatura.status_em, agora), iso, fatura.id, organizacao],
    );
    registrarAlteracao(
      db,
      {
        ator: ATOR_WEBHOOK,
        origem: passo.origem,
        organizationId: organizacao,
        acao: ACAO_WEBHOOK.cobrancaRecusada,
        entidade: ENTIDADE_FATURA,
        entidadeId: fatura.id,
        antes: { status: fatura.status },
        depois: { status: alvo },
      },
      agora,
    );
  }

  registrarEvento(
    db,
    {
      ator: ATOR_WEBHOOK,
      origem: passo.origem,
      organizationId: organizacao,
      acao: ACAO_WEBHOOK.cobrancaRecusada,
      entidade: ENTIDADE_FATURA,
      entidadeId: fatura.id,
      detalhe: {
        eventoId: evento.eventoId,
        numeroFatura: fatura.numero,
        erroCodigo: codigo,
        erroMensagem: evento.recusaMotivo ?? null,
        meio: meioDoPagamento(evento.meio),
      },
    },
    agora,
  );

  concluir(db, passo, { resultado: 'APLICADO', organizacao, faturaId: fatura.id });

  return {
    ok: true,
    situacao: 'APLICADO',
    eventoId: evento.eventoId,
    registroId: passo.registroId,
    faturaId: fatura.id,
    alertaDeFalha: { organizationId: organizacao, invoiceId: fatura.id, tentativaId },
  };
}

// ---------------------------------------------------------------------------
// Estorno: o dinheiro voltou
// ---------------------------------------------------------------------------
function estornar(db: Banco, passo: Passo, fatura: FaturaDoEvento): ResultadoWebhook {
  const { evento, agora } = passo;
  const organizacao = fatura.organization_id;
  const iso = agora.toISOString();

  const pagamento = pagamentoDoEvento(db, evento);
  if (!pagamento) {
    return ignorar(db, passo, DETALHES_WEBHOOK.pagamentoDesconhecido, {
      organizacao,
      faturaId: fatura.id,
    });
  }
  if (pagamento.status === 'ESTORNADO') {
    return ignorar(db, passo, DETALHES_WEBHOOK.estornoJaRegistrado, {
      organizacao,
      faturaId: fatura.id,
    });
  }

  // Estorno parcial de fatura **quitada** não se aplica sozinho, e o achado é
  // da revisão desta tarefa. O esquema só deixa uma fatura `PAGA` sair para
  // `ESTORNADA` (`trg_invoices_transicao`), então aplicar um estorno que devolve
  // parte do dinheiro declararia estorno integral com o resto ainda retido — e
  // apagaria das filas uma dívida que continua existindo. Quanto a empresa ainda
  // deve, nesse caso, é decisão de uma pessoa: o evento fica retido, com trilha,
  // para a conciliação manual (seção 6.5).
  const recebidoAntes = recebidoDaFatura(db, fatura.id, organizacao);
  const sobraDepois = recebidoAntes - pagamento.valor_centavos;
  if (fatura.status === 'PAGA' && sobraDepois > 0) {
    return reter(db, passo, DETALHES_WEBHOOK.estornoParcialExigeDecisao, {
      organizacao,
      faturaId: fatura.id,
    });
  }

  const motivo =
    evento.recusaMotivo?.trim() ||
    `estorno confirmado pelo gateway (evento ${evento.eventoId})`;

  db.run(
    `UPDATE payments
        SET status = 'ESTORNADO', estornado_em = ?, estorno_motivo = ?, atualizado_em = ?
      WHERE id = ? AND organization_id = ?`,
    [evento.ocorridoEm, motivo, iso, pagamento.id, organizacao],
  );

  // A soma cai junto, e a fatura paga vira estornada na mesma escrita: o
  // `CHECK` de `invoices` exige que `PAGA` tenha a soma cheia, e baixar a soma
  // sem mudar o estado abortaria a transação.
  const recebidoDepois = recebidoDaFatura(db, fatura.id, organizacao);
  const vaiEstornar = fatura.status === 'PAGA';
  db.run(
    vaiEstornar
      ? `UPDATE invoices
            SET valor_pago_centavos = ?, status = 'ESTORNADA', status_em = ?,
                estornado_em = ?, estorno_motivo = ?, atualizado_em = ?
          WHERE id = ? AND organization_id = ?`
      : `UPDATE invoices
            SET valor_pago_centavos = ?, atualizado_em = ?
          WHERE id = ? AND organization_id = ?`,
    vaiEstornar
      ? [
          recebidoDepois,
          instanteDeTransicao(fatura.status_em, agora),
          evento.ocorridoEm,
          motivo,
          iso,
          fatura.id,
          organizacao,
        ]
      : [recebidoDepois, iso, fatura.id, organizacao],
  );

  registrarEvento(
    db,
    {
      ator: ATOR_WEBHOOK,
      origem: passo.origem,
      organizationId: organizacao,
      acao: ACAO_WEBHOOK.pagamentoEstornado,
      entidade: ENTIDADE_PAGAMENTO,
      entidadeId: pagamento.id,
      campo: 'status',
      valorAnterior: pagamento.status,
      valorNovo: 'ESTORNADO',
      detalhe: {
        faturaId: fatura.id,
        numeroFatura: fatura.numero,
        valorCentavos: pagamento.valor_centavos,
        eventoId: evento.eventoId,
        estornoId: evento.estornoId ?? null,
        motivo,
      },
    },
    agora,
  );

  registrarAlteracao(
    db,
    {
      ator: ATOR_WEBHOOK,
      origem: passo.origem,
      organizationId: organizacao,
      acao: ACAO_WEBHOOK.pagamentoEstornado,
      entidade: ENTIDADE_FATURA,
      entidadeId: fatura.id,
      antes: { valor_pago_centavos: fatura.valor_pago_centavos, status: fatura.status },
      depois: {
        valor_pago_centavos: recebidoDepois,
        status: vaiEstornar ? 'ESTORNADA' : fatura.status,
      },
    },
    agora,
  );

  concluir(db, passo, {
    resultado: 'APLICADO',
    organizacao,
    faturaId: fatura.id,
    pagamentoId: pagamento.id,
  });

  return {
    ok: true,
    situacao: 'APLICADO',
    eventoId: evento.eventoId,
    registroId: passo.registroId,
    faturaId: fatura.id,
    pagamentoId: pagamento.id,
  };
}

// ---------------------------------------------------------------------------
// Sincronização de estado: a cobrança está em curso
// ---------------------------------------------------------------------------
/**
 * Pix e boleto ficam em curso por horas; cartão, por segundos. O evento de "em
 * processamento" é o que permite a Central dizer "estamos aguardando a
 * confirmação" em vez de "em aberto" — que convidaria a pagar duas vezes.
 */
function sincronizarEmProcessamento(
  db: Banco,
  passo: Passo,
  fatura: FaturaDoEvento,
): ResultadoWebhook {
  const { evento, agora } = passo;
  const organizacao = fatura.organization_id;

  if (fatura.status !== 'ABERTA' && fatura.status !== 'VENCIDA') {
    return ignorar(db, passo, DETALHES_WEBHOOK.semEfeito, {
      organizacao,
      faturaId: fatura.id,
    });
  }

  const iso = agora.toISOString();
  db.run(
    `UPDATE invoices SET status = 'EM_PROCESSAMENTO', status_em = ?, atualizado_em = ?
      WHERE id = ? AND organization_id = ?`,
    [instanteDeTransicao(fatura.status_em, agora), iso, fatura.id, organizacao],
  );

  registrarAlteracao(
    db,
    {
      ator: ATOR_WEBHOOK,
      origem: passo.origem,
      organizationId: organizacao,
      acao: ACAO_WEBHOOK.faturaSincronizada,
      entidade: ENTIDADE_FATURA,
      entidadeId: fatura.id,
      antes: { status: fatura.status },
      depois: { status: 'EM_PROCESSAMENTO' },
    },
    agora,
  );

  concluir(db, passo, { resultado: 'APLICADO', organizacao, faturaId: fatura.id });

  return {
    ok: true,
    situacao: 'APLICADO',
    eventoId: evento.eventoId,
    registroId: passo.registroId,
    faturaId: fatura.id,
  };
}
