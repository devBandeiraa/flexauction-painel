/**
 * Pagar uma fatura pela Central, no cartão da empresa (seção 5.5; tarefa 5.7).
 *
 * ---------------------------------------------------------------------------
 * O que este módulo faz, e o que ele se recusa a fazer
 * ---------------------------------------------------------------------------
 * Ele pede ao gateway a cobrança do **saldo** da fatura no cartão já
 * tokenizado, registra a tentativa — deu certo, falhou ou ficou pendente — e,
 * só quando o fornecedor confirma na própria resposta, registra o pagamento e
 * quita a fatura. Nada aqui toca número de cartão: o que viaja é o token
 * (seções 5.5 e 8).
 *
 * Três recusas que não são detalhe de implementação:
 *
 *   1. **sem gateway contratado, nada acontece.** Enquanto a escolha do
 *      fornecedor é humana (seção 9), `porta.ativa` é falsa e a resposta diz
 *      isso em português. A plataforma não finge cobrança;
 *   2. **cobrança em curso não vira segunda cobrança.** Fatura em
 *      `EM_PROCESSAMENTO` é recusada: a confirmação vem por webhook (tarefa
 *      5.6), e insistir seria cobrar duas vezes do mesmo cliente. Quem trava é
 *      o **estado da fatura**, e não a tentativa pendente: tentativa é linha
 *      imutável de histórico, nunca volta atrás, e travar por ela deixaria a
 *      fatura sem pagamento possível para sempre (achado da revisão);
 *   3. **a chave de idempotência é determinística** — fatura mais saldo. Dois
 *      cliques no mesmo botão mandam a mesma chave, e o gateway devolve a
 *      cobrança que já existe em vez de criar outra. A terceira rede é o índice
 *      único de `payments.gateway_pagamento_id`.
 *
 * A conversa com o fornecedor acontece **fora** da transação, pelo mesmo
 * motivo de `cartoes.ts`: chamada de rede dentro de transação de SQLite prende
 * o banco pelo tempo do terceiro. O que a transação cobre é o conjunto
 * pagamento + fatura + tentativa + trilha, que entra inteiro ou não entra.
 */
import { registrarAlteracao, registrarEvento } from '../auditoria.ts';
import { alertarFalhaDeCobranca } from './alertas.ts';
import type { Ator, Origem } from '../auditoria.ts';
import type { ChavePermissao } from '../auth/permissoes.ts';
import { exigirEscopo, pode } from '../auth/rbac.ts';
import type { Banco } from '../db/driver.ts';
import {
  eMeioPagamento,
  STATUS_FATURA_PAGAVEIS,
  type MeioPagamento,
} from '../dominio/financeiro.ts';
import { novoId } from '../dominio/id.ts';
import {
  GatewayIndisponivelError,
  portaPagamento,
  type PortaPagamento,
  type ResultadoDeCobranca,
} from '../integracoes/pagamento/index.ts';
import { log } from '../log.ts';
import { orgIdObrigatorio, type Contexto } from '../tenant/contexto.ts';

/** Pagar é ato de quem administra o meio de pagamento, como cadastrar cartão. */
export const PERMISSAO_PAGAR: ChavePermissao = 'pagamento.gerenciar';

/** Ações na trilha. Nomes estáveis: auditoria e relatório os citam. */
export const ACAO_PAGAMENTO = {
  tentativa: 'pagamento.fatura.tentativa',
  confirmado: 'pagamento.fatura.confirmado',
} as const;

export const ENTIDADE_FATURA = 'invoices';
export const ENTIDADE_PAGAMENTO = 'payment';
export const ENTIDADE_TENTATIVA = 'cobranca_tentativas';

export type MotivoRecusaPagamento =
  | 'sem_permissao'
  | 'gateway_inativo'
  | 'fatura_nao_encontrada'
  | 'fatura_ja_paga'
  | 'fatura_nao_pagavel'
  | 'cobranca_em_andamento'
  | 'sem_cartao'
  | 'cartao_vencido'
  | 'cadastro_incompleto'
  | 'recusada'
  | 'gateway_falhou';

export const MENSAGEM_RECUSA_PAGAMENTO: Record<MotivoRecusaPagamento, string> = {
  sem_permissao:
    'O seu perfil não administra o pagamento da empresa. Quem cuida do financeiro na Central pode pagar esta fatura.',
  gateway_inativo:
    'O pagamento pela Central ainda não está disponível: nenhum gateway de pagamento foi contratado. Pague pelos dados da fatura e fale com a equipe da Flex Auction.',
  fatura_nao_encontrada: 'Esta fatura não existe ou não é da sua empresa.',
  fatura_ja_paga: 'Esta fatura já está quitada. Nada a pagar.',
  fatura_nao_pagavel:
    'Esta fatura não aceita pagamento na situação em que está. Fale com a equipe da Flex Auction citando o número dela.',
  cobranca_em_andamento:
    'Já existe uma cobrança desta fatura em andamento. Aguarde a confirmação antes de tentar de novo.',
  sem_cartao:
    'Nenhum cartão cadastrado para cobrar. Cadastre um cartão nesta página e tente outra vez.',
  cartao_vencido:
    'O cartão que cobra esta conta está com a validade vencida. Cadastre um cartão válido e tente outra vez.',
  cadastro_incompleto:
    'Falta o cadastro da empresa no gateway de pagamento. Cadastre um cartão nesta página: é ele que cria esse cadastro.',
  recusada: 'O cartão recusou a cobrança.',
  gateway_falhou:
    'O gateway de pagamento não respondeu. Nada foi cobrado; tente de novo em alguns minutos.',
};

export type ResultadoPagamento =
  | {
      ok: true;
      /** `confirmado` quando o dinheiro entrou na própria resposta do gateway. */
      situacao: 'confirmado' | 'em_processamento' | 'ja_registrado';
      /** Quanto foi cobrado, em centavos. */
      valorCentavos: number;
      /** A fatura ficou quitada? */
      quitada: boolean;
      /** Onde consultar o comprovante no fornecedor, quando ele devolveu um. */
      comprovanteReferencia: string | null;
    }
  | {
      ok: false;
      motivo: MotivoRecusaPagamento;
      /** O que o fornecedor disse, quando disse algo legível. */
      detalhe?: string;
      /**
       * A tentativa que acabou de ser gravada, quando a recusa veio do
       * gateway. É dela que o aviso de falha (tarefa 5.8) tira o marco: o
       * e-mail sai **fora** da transação, e quem o manda precisa saber qual
       * acontecimento está avisando.
       */
      tentativaId?: string;
    };

export type ContextoDeEscritaPagamento = {
  ator: Ator;
  origem: Origem;
  /** Relógio injetável: o teste precisa de instantes previsíveis. */
  agora?: Date;
};

type LinhaDaFatura = {
  id: string;
  organization_id: string;
  subscription_id: string | null;
  numero: string;
  competencia: string;
  status: string;
  status_em: string;
  valor_total_centavos: number;
  valor_pago_centavos: number;
};

type LinhaDoCartao = {
  id: string;
  token: string;
  gateway_cliente_id: string | null;
  bandeira: string | null;
  ultimos_digitos: string;
  validade_mes: number | null;
  validade_ano: number | null;
};

/**
 * `status_em` que o gatilho de transição aceita (mesma regra do webhook): ele
 * recusa instante anterior ou igual ao atual.
 */
function instanteDeTransicao(statusEmAtual: string, agora: Date): string {
  return new Date(Math.max(agora.getTime(), Date.parse(statusEmAtual) + 1)).toISOString();
}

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
 * A fatura da empresa **da sessão**, pelo id que veio do formulário.
 *
 * O `organization_id` entra no `WHERE` com a empresa da sessão, nunca com uma
 * que a requisição tenha dito: id de fatura de outra empresa não é encontrado,
 * e a resposta é a mesma de id inexistente (D-252).
 */
function faturaDaEmpresa(db: Banco, faturaId: string, organizacao: string): LinhaDaFatura | null {
  return db.one<LinhaDaFatura>(
    `SELECT id, organization_id, subscription_id, numero, competencia, status, status_em,
            valor_total_centavos, valor_pago_centavos
       FROM invoices
      WHERE id = ? AND organization_id = ?`,
    [faturaId, organizacao],
  );
}

/** O cartão que cobra: o principal ativo da empresa da sessão. */
function cartaoQueCobra(db: Banco, organizacao: string): LinhaDoCartao | null {
  return db.one<LinhaDoCartao>(
    `SELECT id, token, gateway_cliente_id, bandeira, ultimos_digitos, validade_mes, validade_ano
       FROM payment_method_tokens
      WHERE organization_id = ? AND status = 'ATIVO'
      ORDER BY principal DESC, criado_em DESC
      LIMIT 1`,
    [organizacao],
  );
}

/** A validade impressa no cartão já passou? */
function cartaoVencido(cartao: LinhaDoCartao, agora: Date): boolean {
  if (cartao.validade_mes === null || cartao.validade_ano === null) return false;
  // O cartão vale até o último instante do mês impresso nele.
  return Date.UTC(cartao.validade_ano, cartao.validade_mes, 1) <= agora.getTime();
}

/**
 * A chave de idempotência da cobrança: fatura, saldo e rodada de tentativa.
 *
 * Determinística dentro da rodada. Dois cliques, dois envios do formulário ou
 * um reenvio do navegador acontecem com o mesmo número de falhas já gravadas,
 * produzem a **mesma** chave, e o gateway devolve a cobrança já criada
 * (`repetida: true`) em vez de cobrar de novo. O saldo entra na chave para que
 * uma cobrança legítima depois de um pagamento parcial não seja confundida com
 * repetição da primeira.
 *
 * A rodada entra porque recusa não muda nem a fatura nem o saldo: sem ela, a
 * segunda tentativa de quem trocou de cartão ou liberou limite reenviaria a
 * chave da recusa e receberia para sempre a resposta guardada, sem nenhuma
 * cobrança nova chegar ao fornecedor (achado da revisão do portão da fase 5).
 * Cada falha encerrada abre uma rodada; tentativa em aberto não abre, porque
 * a fatura fica `EM_PROCESSAMENTO` e nem chega aqui.
 */
export function chaveDaCobranca(
  faturaId: string,
  saldoCentavos: number,
  rodada: number,
): string {
  return `fatura:${faturaId}:saldo:${saldoCentavos}:rodada:${rodada}`;
}

/** Quantas tentativas desta fatura já terminaram em falha, na mesma empresa. */
function falhasDaFatura(db: Banco, faturaId: string, organizacao: string): number {
  const linha = db.one<{ total: number }>(
    `SELECT COUNT(*) AS total
       FROM cobranca_tentativas
      WHERE invoice_id = ? AND organization_id = ? AND resultado = 'FALHA'`,
    [faturaId, organizacao],
  );
  return linha?.total ?? 0;
}

/** A tentativa, a trilha e — quando houver — o pagamento, numa transação só. */
function registrarDesfecho(
  db: Banco,
  contexto: {
    fatura: LinhaDaFatura;
    organizacao: string;
    cartaoId: string;
    ultimosDigitos: string;
    adaptador: string;
    escrita: ContextoDeEscritaPagamento;
    agora: Date;
  },
  cobranca: ResultadoDeCobranca,
): ResultadoPagamento {
  const { fatura, organizacao, cartaoId, ultimosDigitos, escrita, agora } = contexto;
  const iso = agora.toISOString();
  const meio = meioDoPagamento(cobranca.meio);
  const confirmada = cobranca.status === 'CONFIRMADA';
  const recusada = cobranca.status === 'RECUSADA';

  return db.transacao<ResultadoPagamento>(() => {
    // A fatura é relida **dentro** da transação: entre a leitura que escolheu o
    // valor e a resposta do fornecedor houve uma chamada de rede, e nesse
    // intervalo o webhook pode ter movido o estado, o `status_em` e o recebido.
    // Trabalhar com a cópia velha produzia transição recusada pelo gatilho (500
    // na Central) e frase errada sobre o saldo — os dois achados da revisão.
    const atual = faturaDaEmpresa(db, fatura.id, organizacao) ?? fatura;

    // Cobrança repetida que já virou pagamento: nada a escrever, e a resposta
    // diz que o pagamento já consta. Sem isto, o reenvio do formulário bateria
    // no índice único de `gateway_pagamento_id` com um 500.
    if (confirmada) {
      const jaRegistrado = db.one<{ id: string; valor_centavos: number }>(
        `SELECT id, valor_centavos FROM payments
          WHERE gateway_pagamento_id = ? AND organization_id = ?`,
        [cobranca.cobrancaId, organizacao],
      );
      if (jaRegistrado) {
        return {
          ok: true,
          situacao: 'ja_registrado',
          valorCentavos: jaRegistrado.valor_centavos,
          // Do estado **relido**: o pagamento pode ter sido aplicado pelo
          // webhook enquanto esta chamada esperava o fornecedor, e dizer "ainda
          // resta saldo" numa fatura quitada é afirmação falsa sobre dinheiro.
          quitada: atual.status === 'PAGA',
          comprovanteReferencia: cobranca.comprovanteReferencia ?? null,
        };
      }
    }

    let pagamentoId: string | null = null;
    let quitada = false;

    if (confirmada) {
      // O saldo é recontado **dentro** da transação: entre a leitura e aqui, um
      // webhook pode ter aplicado o pagamento desta mesma cobrança.
      const recebidoDepois = recebidoDaFatura(db, fatura.id, organizacao) + cobranca.valorCentavos;
      quitada = recebidoDepois >= atual.valor_total_centavos;
      pagamentoId = novoId('pay');

      db.run(
        `INSERT INTO payments (
           id, organization_id, invoice_id, status, valor_centavos, meio, origem,
           gateway_pagamento_id, payment_method_token_id, comprovante_referencia,
           recebido_em, conciliado_em, criado_em, atualizado_em
         ) VALUES (?, ?, ?, ?, ?, ?, 'GATEWAY', ?, ?, ?, ?, ?, ?, ?)`,
        [
          pagamentoId,
          organizacao,
          fatura.id,
          quitada ? 'RECEBIDO' : 'PARCIAL',
          cobranca.valorCentavos,
          meio,
          cobranca.cobrancaId,
          meio === 'CARTAO' ? cartaoId : null,
          cobranca.comprovanteReferencia ?? null,
          // O instante é o do fornecedor quando ele o devolve: a data de
          // recebimento é contábil, e quem confirmou foi o banco do pagador.
          cobranca.confirmadaEm ?? iso,
          // Pagamento vindo do gateway nasce conciliado: ele **é** o extrato.
          iso,
          iso,
          iso,
        ],
      );

      // `gateway_fatura_id` recebe **sempre** a cobrança desta tentativa, e não
      // `COALESCE`: é por essa coluna que o webhook (5.6) acha a fatura de um
      // evento, e guardar só a primeira cobrança faria a confirmação da segunda
      // ser descartada como "cobrança desconhecida" — dinheiro confirmado que
      // nunca entraria na conta. Achado da revisão desta tarefa.
      const statusEm = instanteDeTransicao(atual.status_em, agora);
      db.run(
        quitada
          ? `UPDATE invoices
                SET valor_pago_centavos = ?, status = 'PAGA', status_em = ?, pago_em = ?,
                    gateway_fatura_id = ?, atualizado_em = ?
              WHERE id = ? AND organization_id = ?`
          : `UPDATE invoices
                SET valor_pago_centavos = ?, gateway_fatura_id = ?, atualizado_em = ?
              WHERE id = ? AND organization_id = ?`,
        quitada
          ? [recebidoDepois, statusEm, iso, cobranca.cobrancaId, iso, fatura.id, organizacao]
          : [recebidoDepois, cobranca.cobrancaId, iso, fatura.id, organizacao],
      );

      // A fatura mudou de estado e de valor recebido: isso é alteração
      // relevante, e vai à trilha com o antes e o depois, na mesma transação —
      // como o caminho irmão do webhook faz.
      registrarAlteracao(
        db,
        {
          ator: escrita.ator,
          origem: escrita.origem,
          organizationId: organizacao,
          acao: ACAO_PAGAMENTO.confirmado,
          entidade: ENTIDADE_FATURA,
          entidadeId: fatura.id,
          antes: { valor_pago_centavos: atual.valor_pago_centavos, status: atual.status },
          depois: {
            valor_pago_centavos: recebidoDepois,
            status: quitada ? 'PAGA' : atual.status,
          },
        },
        agora,
      );
    } else if (!recusada) {
      // Pendente ou em processamento: a fatura passa a dizer que a cobrança
      // está em curso, e a confirmação vem pelo webhook. Nenhum pagamento é
      // registrado — dinheiro que ainda não entrou não entra na conta.
      //
      // O `WHERE` repete os estados pagáveis: se o webhook quitou ou cancelou a
      // fatura durante a chamada de rede, esta escrita não a puxa de volta.
      const statusEm = instanteDeTransicao(atual.status_em, agora);
      db.run(
        `UPDATE invoices
            SET status = 'EM_PROCESSAMENTO', status_em = ?,
                gateway_fatura_id = ?, atualizado_em = ?
          WHERE id = ? AND organization_id = ? AND status IN ('ABERTA', 'VENCIDA')`,
        [statusEm, cobranca.cobrancaId, iso, fatura.id, organizacao],
      );

      registrarAlteracao(
        db,
        {
          ator: escrita.ator,
          origem: escrita.origem,
          organizationId: organizacao,
          acao: ACAO_PAGAMENTO.tentativa,
          entidade: ENTIDADE_FATURA,
          entidadeId: fatura.id,
          antes: { status: atual.status },
          depois: {
            status: (STATUS_FATURA_PAGAVEIS as readonly string[]).includes(atual.status)
              ? 'EM_PROCESSAMENTO'
              : atual.status,
          },
        },
        agora,
      );
    }

    const tentativaId = novoId('cbt');
    db.run(
      `INSERT INTO cobranca_tentativas (
         id, organization_id, invoice_id, payment_id, numero, tentado_em, resultado,
         meio, erro_codigo, erro_mensagem, adaptador, criado_em
       ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        tentativaId,
        organizacao,
        fatura.id,
        pagamentoId,
        proximaTentativa(db, fatura.id, organizacao),
        iso,
        confirmada ? 'SUCESSO' : recusada ? 'FALHA' : 'PENDENTE',
        meio,
        recusada ? (cobranca.recusaCodigo ?? 'recusada') : null,
        recusada ? (cobranca.recusaMotivo ?? 'O cartão recusou a cobrança.') : null,
        contexto.adaptador,
        iso,
      ],
    );

    // Trilha na mesma transação da escrita (seção 8). O autor é quem clicou, a
    // origem é a Central, o valor anterior é o que a fatura já tinha recebido e
    // o novo é o que esta cobrança trouxe. Nenhum token de cartão aqui: o que
    // identifica o meio são os quatro dígitos.
    registrarEvento(
      db,
      {
        ator: escrita.ator,
        origem: escrita.origem,
        organizationId: organizacao,
        acao: confirmada ? ACAO_PAGAMENTO.confirmado : ACAO_PAGAMENTO.tentativa,
        entidade: confirmada ? ENTIDADE_PAGAMENTO : ENTIDADE_TENTATIVA,
        entidadeId: pagamentoId ?? tentativaId,
        campo: confirmada ? 'valor_centavos' : 'resultado',
        // O pagamento não existia: o anterior é zero, não `null` (mesma regra
        // do webhook e do lançamento manual).
        valorAnterior: confirmada ? 0 : null,
        valorNovo: confirmada
          ? cobranca.valorCentavos
          : { resultado: recusada ? 'FALHA' : 'PENDENTE', valor_centavos: cobranca.valorCentavos },
        detalhe: {
          faturaId: fatura.id,
          numeroFatura: fatura.numero,
          competencia: fatura.competencia,
          meio,
          origem: 'GATEWAY',
          cobrancaId: cobranca.cobrancaId,
          ultimos_digitos: ultimosDigitos,
          ...(recusada
            ? {
                recusaCodigo: cobranca.recusaCodigo ?? null,
                recusaMotivo: cobranca.recusaMotivo ?? null,
              }
            : {}),
          ...(confirmada ? { quitouFatura: quitada } : {}),
        },
      },
      agora,
    );

    if (recusada) {
      return {
        ok: false,
        motivo: 'recusada',
        detalhe: cobranca.recusaMotivo ?? cobranca.recusaCodigo,
        tentativaId,
      };
    }

    return {
      ok: true,
      situacao: confirmada ? 'confirmado' : 'em_processamento',
      valorCentavos: cobranca.valorCentavos,
      quitada,
      comprovanteReferencia: cobranca.comprovanteReferencia ?? null,
    };
  });
}

/**
 * Paga a fatura da empresa da sessão, no cartão que cobra.
 *
 * Guarda própria (D-250, D-252): escopo `CLIENTE`, `pagamento.gerenciar` e a
 * empresa vinda da sessão em todo `WHERE`. Nenhuma empresa chega por parâmetro:
 * só o id da fatura, que é procurado dentro da empresa da sessão.
 */
export async function pagarFaturaDaCentral(
  db: Banco,
  ctx: Contexto,
  entrada: { faturaId: string },
  escrita: ContextoDeEscritaPagamento,
  porta: PortaPagamento = portaPagamento(),
): Promise<ResultadoPagamento> {
  exigirEscopo(ctx, 'CLIENTE');
  if (!pode(ctx, PERMISSAO_PAGAR)) return { ok: false, motivo: 'sem_permissao' };
  // Sem fornecedor contratado não há cobrança, e a tela não promete nenhuma.
  if (!porta.ativa) return { ok: false, motivo: 'gateway_inativo' };

  const organizacao = orgIdObrigatorio(ctx);
  const agora = escrita.agora ?? new Date();

  const faturaId = entrada.faturaId.trim();
  if (!faturaId) return { ok: false, motivo: 'fatura_nao_encontrada' };

  const fatura = faturaDaEmpresa(db, faturaId, organizacao);
  if (!fatura) return { ok: false, motivo: 'fatura_nao_encontrada' };

  if (fatura.status === 'PAGA') return { ok: false, motivo: 'fatura_ja_paga' };
  if (fatura.status === 'EM_PROCESSAMENTO') {
    return { ok: false, motivo: 'cobranca_em_andamento' };
  }
  if (!(STATUS_FATURA_PAGAVEIS as readonly string[]).includes(fatura.status)) {
    return { ok: false, motivo: 'fatura_nao_pagavel' };
  }

  const saldo = fatura.valor_total_centavos - recebidoDaFatura(db, fatura.id, organizacao);
  if (saldo <= 0) return { ok: false, motivo: 'fatura_ja_paga' };

  const cartao = cartaoQueCobra(db, organizacao);
  if (!cartao) return { ok: false, motivo: 'sem_cartao' };
  if (cartaoVencido(cartao, agora)) return { ok: false, motivo: 'cartao_vencido' };
  if (!cartao.gateway_cliente_id) return { ok: false, motivo: 'cadastro_incompleto' };

  let cobranca: ResultadoDeCobranca;
  try {
    cobranca = await porta.cobrar({
      referencia: {
        organizacaoId: organizacao,
        faturaId: fatura.id,
        ...(fatura.subscription_id ? { assinaturaId: fatura.subscription_id } : {}),
      },
      valorCentavos: saldo,
      moeda: porta.moeda,
      meio: 'CARTAO',
      descricao: `Flex Auction · fatura ${fatura.numero}`,
      token: cartao.token,
      clienteId: cartao.gateway_cliente_id,
      chaveIdempotencia: chaveDaCobranca(
        fatura.id,
        saldo,
        falhasDaFatura(db, fatura.id, organizacao) + 1,
      ),
    });
  } catch (erro) {
    // Falha de fornecedor **não** vira tentativa no banco: nenhuma cobrança
    // saiu, e registrar "FALHA" aqui contaria ao cliente uma recusa de cartão
    // que não houve.
    //
    // A mensagem do erro também não chega à tela: ela nomeia adaptador,
    // endereço e falha interna, que são assunto da Flex, não do cliente
    // (achado da revisão). Quem a guarda é o log do adaptador; aqui ela vira o
    // código da falha, que é agrupável e não vaza nada.
    log.error('pagamento.fatura.gateway_falhou', {
      organizacaoId: organizacao,
      faturaId: fatura.id,
      codigo: erro instanceof GatewayIndisponivelError ? erro.codigo : 'excecao',
    });
    return { ok: false, motivo: 'gateway_falhou' };
  }

  // Cobrança de valor diferente do pedido é desacordo com o fornecedor sobre
  // dinheiro, e isso não se resolve gravando o que ele mandou.
  if (cobranca.valorCentavos !== saldo) {
    log.error('pagamento.fatura.valor_divergente', {
      organizacaoId: organizacao,
      faturaId: fatura.id,
      adaptador: porta.adaptador,
      pedido: saldo,
      respondido: cobranca.valorCentavos,
    });
    return { ok: false, motivo: 'gateway_falhou' };
  }

  // O índice único de `payments.gateway_pagamento_id` vale no banco inteiro, e
  // a conferência de repetição acima só alcança a empresa da sessão — ela não
  // pode ler a linha de outra. Adaptador que devolva um id já usado por outra
  // empresa não derruba a Central com um 500: vira a mesma recusa em
  // português, e nada é gravado.
  //
  // O desfecho primeiro, o aviso depois. Esta é a ordem que importa: o
  // pagamento é o fato, e o e-mail é consequência dele — mandar o aviso antes
  // de gravar arriscaria avisar de uma falha que não ficou registrada.
  let desfecho: ResultadoPagamento;
  try {
    desfecho = registrarDesfecho(
      db,
      {
        fatura,
        organizacao,
        cartaoId: cartao.id,
        ultimosDigitos: cartao.ultimos_digitos,
        adaptador: porta.adaptador,
        escrita,
        agora,
      },
      cobranca,
    );
  } catch (erro) {
    if (
      /UNIQUE constraint failed: payments\.gateway_pagamento_id/i.test(
        erro instanceof Error ? erro.message : '',
      )
    ) {
      log.error('pagamento.fatura.id_de_cobranca_repetido', {
        organizacaoId: organizacao,
        faturaId: fatura.id,
        adaptador: porta.adaptador,
      });
      return { ok: false, motivo: 'gateway_falhou' };
    }
    throw erro;
  }

  // Cobrança recusada avisa o cliente (tarefa 5.8, seção 5.5). Fora da
  // transação, porque é rede; sem `await` solto, porque promessa não aguardada
  // morre com a resposta do servidor; e sem `try`, porque
  // `alertarFalhaDeCobranca` não lança — aviso que falha não desfaz pagamento.
  if (!desfecho.ok && desfecho.motivo === 'recusada' && desfecho.tentativaId) {
    await alertarFalhaDeCobranca(db, {
      organizationId: organizacao,
      invoiceId: fatura.id,
      tentativaId: desfecho.tentativaId,
      agora,
    });
  }

  return desfecho;
}
