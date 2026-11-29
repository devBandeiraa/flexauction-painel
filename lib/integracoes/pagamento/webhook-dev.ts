/**
 * Adaptador de desenvolvimento do webhook de pagamento (tarefa 5.6).
 *
 * Recusa iniciar em produção, como todo adaptador `dev`: um deploy que esqueça
 * de trocar `PAGAMENTO_ADAPTADOR` falha ao subir, em vez de aceitar evento de
 * dinheiro validado por um esquema inventado aqui.
 *
 * ---------------------------------------------------------------------------
 * Como a assinatura é conferida
 * ---------------------------------------------------------------------------
 * HMAC-SHA256 de `"<instante>.<corpo bruto>"`, com `PAGAMENTO_WEBHOOK_SEGREDO`.
 * É o desenho que Stripe, Asaas, Pagar.me e Mercado Pago usam com nomes
 * diferentes, e tem três propriedades que importam:
 *
 *   1. **o instante entra na mensagem assinada**, então não se reaproveita uma
 *      assinatura antiga com corpo novo nem corpo antigo com instante novo;
 *   2. **a janela é curta** (`JANELA_SEGUNDOS`): evento gravado da rede e
 *      reenviado horas depois é recusado antes de chegar ao banco. Isto é a
 *      defesa contra repetição; a idempotência por `evento_id` é a defesa
 *      contra reenvio legítimo, e são coisas diferentes;
 *   3. **a comparação é de tempo constante** (`timingSafeEqual`), porque
 *      comparar assinatura com `===` entrega o segredo byte a byte a quem
 *      medir o tempo de resposta.
 *
 * O segredo nunca sai daqui: não vai para log, não vai para mensagem de erro e
 * não vai para o banco. O motivo da recusa é um rótulo de catálogo fechado.
 *
 * ---------------------------------------------------------------------------
 * O corpo que este adaptador entende
 * ---------------------------------------------------------------------------
 * JSON achatado, com os nomes da plataforma — porque não há fornecedor para
 * imitar. Quando houver, o adaptador dele traduz o formato próprio para
 * `EventoDePagamento` e nada mais do código muda.
 *
 * `assinarEventoDev` existe para o teste e para o ambiente local mandarem
 * evento válido. Ela **não** faz parte da interface: nenhum caminho de produção
 * consegue forjar evento por ela, porque nenhum caminho de produção a conhece.
 */
import { createHmac, timingSafeEqual } from 'node:crypto';
import { config } from '../../config/ambiente.ts';
import { recusarEmProducao } from '../porta.ts';
import {
  eventoNormalizadoValido,
  eTipoEventoPagamento,
  type EventoBruto,
  type EventoDePagamento,
  type PortaWebhookPagamento,
  type ResultadoValidacaoWebhook,
} from './webhook-porta.ts';
import {
  MEIOS_COBRANCA,
  MOEDAS,
  STATUS_COBRANCA,
  validarEntradaDeCartao,
} from './porta.ts';

export const VARIAVEL_ADAPTADOR_WEBHOOK = 'PAGAMENTO_ADAPTADOR';
export const INTEGRACAO_WEBHOOK = 'Webhook do gateway de pagamento';

/** Cabeçalhos que este adaptador lê. Minúsculas: quem monta `EventoBruto` normaliza. */
export const CABECALHO_ASSINATURA = 'x-flex-assinatura';
export const CABECALHO_INSTANTE = 'x-flex-timestamp';

/**
 * Tolerância da janela de repetição, em segundos. Cinco minutos: o bastante
 * para fila e repetição do fornecedor, pouco para quem grava e reenvia.
 */
export const JANELA_SEGUNDOS = 300;

const PREFIXO = 'sha256=';

/** A mensagem que vai assinada. Uma função só, para assinar e conferir idênticos. */
function mensagem(instante: string, corpo: string): string {
  return `${instante}.${corpo}`;
}

/** Assina um corpo como o fornecedor assinaria. Para teste e ambiente local. */
export function assinarEventoDev(
  corpo: string,
  instante: string,
  segredo: string,
): { [CABECALHO_ASSINATURA]: string; [CABECALHO_INSTANTE]: string } {
  const hex = createHmac('sha256', segredo).update(mensagem(instante, corpo)).digest('hex');
  return { [CABECALHO_ASSINATURA]: `${PREFIXO}${hex}`, [CABECALHO_INSTANTE]: instante };
}

function iguais(a: string, b: string): boolean {
  const x = Buffer.from(a, 'utf8');
  const y = Buffer.from(b, 'utf8');
  // `timingSafeEqual` exige mesmo tamanho; tamanho diferente já é diferente, e
  // revelar isso não revela o segredo (o comprimento do HMAC é público).
  if (x.length !== y.length) return false;
  return timingSafeEqual(x, y);
}

function texto(valor: unknown): string | undefined {
  return typeof valor === 'string' && valor.trim() !== '' ? valor : undefined;
}

function inteiroPositivo(valor: unknown): number | undefined {
  return typeof valor === 'number' && Number.isInteger(valor) && valor > 0 ? valor : undefined;
}

/**
 * Converte o corpo JSON no evento normalizado. Só roda com assinatura
 * conferida. Devolve `null` para o que não é evento legível — e "ilegível"
 * inclui campo faltando: evento de dinheiro pela metade não é interpretado por
 * adivinhação.
 */
function interpretar(corpo: string): EventoDePagamento | null {
  let cru: unknown;
  try {
    cru = JSON.parse(corpo);
  } catch {
    return null;
  }
  if (typeof cru !== 'object' || cru === null || Array.isArray(cru)) return null;

  // Varredura de dado de cartão no corpo **inteiro**, antes de qualquer campo
  // ser lido. O evento normalizado é pobre e não copiaria um `observacao` com o
  // número do cartão dentro — mas o corpo chegou, e fornecedor que mande PAN em
  // campo de notificação (acontece) não deve ter o evento aceito nem em parte:
  // o que não pode existir deste lado é recusado na porta, não filtrado adiante.
  try {
    validarEntradaDeCartao(cru, 'corpo');
  } catch {
    return null;
  }

  const c = cru as Record<string, unknown>;

  const eventoId = texto(c.id);
  const cobrancaId = texto(c.cobranca_id);
  const ocorridoEm = texto(c.ocorrido_em);
  if (!eventoId || !cobrancaId || !ocorridoEm) return null;

  const tipoCru = texto(c.tipo);
  const statusCru = texto(c.status);
  if (!statusCru || !(STATUS_COBRANCA as readonly string[]).includes(statusCru)) return null;

  const meioCru = texto(c.meio);
  const moedaCru = texto(c.moeda);

  const evento: EventoDePagamento = {
    eventoId,
    // Tipo fora do catálogo não derruba o evento: ele vira `DESCONHECIDO` e o
    // caminho de aplicação o ignora. Fornecedor acrescenta tipo de evento sem
    // avisar, e isso não pode virar erro de 500 na cara dele.
    tipo: eTipoEventoPagamento(tipoCru) ? tipoCru : 'DESCONHECIDO',
    cobrancaId,
    status: statusCru as EventoDePagamento['status'],
    ocorridoEm,
    valorCentavos: inteiroPositivo(c.valor_centavos),
    moeda:
      moedaCru && (MOEDAS as readonly string[]).includes(moedaCru)
        ? (moedaCru as EventoDePagamento['moeda'])
        : undefined,
    meio:
      meioCru && (MEIOS_COBRANCA as readonly string[]).includes(meioCru)
        ? (meioCru as EventoDePagamento['meio'])
        : undefined,
    pagamentoId: texto(c.pagamento_id),
    recusaCodigo: texto(c.recusa_codigo),
    recusaMotivo: texto(c.recusa_motivo),
    comprovanteReferencia: texto(c.comprovante_referencia),
    estornoId: texto(c.estorno_id),
  };

  return eventoNormalizadoValido(evento) ? evento : null;
}

export type OpcoesWebhookDev = {
  /** Segredo de validação. Ausente, a porta nasce sem poder validar. */
  segredo?: string;
  /** Relógio, para o teste fixar a janela. */
  agora?: () => Date;
  /** Tolerância da janela, em segundos. */
  janelaSegundos?: number;
};

export function criarPortaWebhookDev(opcoes: OpcoesWebhookDev = {}): PortaWebhookPagamento {
  recusarEmProducao(INTEGRACAO_WEBHOOK, VARIAVEL_ADAPTADOR_WEBHOOK);

  const segredo = opcoes.segredo ?? config.pagamentoWebhookSegredo;
  const agora = opcoes.agora ?? (() => new Date());
  const janela = opcoes.janelaSegundos ?? JANELA_SEGUNDOS;

  return {
    adaptador: 'dev',
    realizaOperacaoReal: false,
    podeValidar: segredo.trim() !== '',
    cabecalhoAssinatura: CABECALHO_ASSINATURA,

    validar(bruto: EventoBruto): ResultadoValidacaoWebhook {
      if (segredo.trim() === '') return { ok: false, motivo: 'segredo_ausente' };

      const assinatura = bruto.cabecalhos[CABECALHO_ASSINATURA]?.trim() ?? '';
      const instante = bruto.cabecalhos[CABECALHO_INSTANTE]?.trim() ?? '';
      if (assinatura === '' || instante === '') return { ok: false, motivo: 'assinatura_ausente' };
      if (!assinatura.startsWith(PREFIXO)) return { ok: false, motivo: 'assinatura_invalida' };

      // A assinatura é conferida **antes** da janela, e a ordem importa: sem
      // ela, um instante qualquer (sem segredo nenhum) decidiria a resposta, e
      // a diferença entre "expirada" e "inválida" diria a um desconhecido que o
      // formato do cabeçalho está certo.
      const esperada =
        PREFIXO +
        createHmac('sha256', segredo).update(mensagem(instante, bruto.corpo)).digest('hex');
      if (!iguais(assinatura, esperada)) return { ok: false, motivo: 'assinatura_invalida' };

      const momento = Date.parse(instante);
      if (!Number.isFinite(momento)) return { ok: false, motivo: 'assinatura_invalida' };
      // Em módulo: evento do futuro é tão suspeito quanto evento do passado, e
      // aceitá-lo deixaria uma assinatura válida guardada para sempre.
      if (Math.abs(agora().getTime() - momento) > janela * 1000) {
        return { ok: false, motivo: 'assinatura_expirada' };
      }

      const evento = interpretar(bruto.corpo);
      if (!evento) return { ok: false, motivo: 'corpo_ilegivel' };
      return { ok: true, evento };
    },
  };
}
