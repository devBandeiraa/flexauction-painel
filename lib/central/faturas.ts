/**
 * As faturas da empresa, na Central (seção 5.5; tarefa 5.4).
 *
 * ---------------------------------------------------------------------------
 * O que a empresa vê, e o que ela não vê
 * ---------------------------------------------------------------------------
 * A seção 5.5 manda exibir fatura "aberta, paga, vencida, em processamento,
 * estornada ou cancelada" — são os estados da seção 7 **menos** `RASCUNHO`, e a
 * ausência dele é a regra desta leitura: rascunho é fatura que ninguém
 * apresentou, e mostrá-la ao cliente seria cobrar antes de emitir. O filtro
 * está no `WHERE`, não na montagem da tela.
 *
 * Pagar a fatura e baixar o comprovante são a tarefa 5.7; tentativas e falhas
 * de cobrança, também. Esta leitura entrega o histórico: competência, estado,
 * vencimento, valor, o que já entrou e as linhas de cada fatura.
 *
 * ---------------------------------------------------------------------------
 * Guarda e recorte
 * ---------------------------------------------------------------------------
 * Guarda própria (D-250, D-252): escopo `CLIENTE` mais `financeiro.ler`. A
 * organização vem da sessão por `orgIdObrigatorio` e entra no `WHERE` das duas
 * consultas; **nenhum id chega pela requisição** — a leitura acha as faturas da
 * empresa da sessão sozinha, então não há id de fatura a adivinhar na URL.
 *
 * As colunas são nomeadas uma a uma, nunca `SELECT *`: coluna nova em
 * `invoices` não começa a atravessar para o componente de cliente por acidente,
 * e `gateway_fatura_id` fica deliberadamente de fora — identificador de
 * fornecedor não é assunto do cliente.
 */
import { exigirEscopo, exigirPermissao } from '../auth/rbac.ts';
import type { Banco } from '../db/driver.ts';
import { formatarReais } from '../dominio/dinheiro.ts';
import {
  eStatusFatura,
  eTipoReceita,
  formatarCompetencia,
  ROTULO_STATUS_FATURA,
  ROTULO_TIPO_RECEITA,
  type StatusFatura,
} from '../dominio/financeiro.ts';
import { dataBR } from '../dominio/formato.ts';
import { orgIdObrigatorio, type Contexto } from '../tenant/contexto.ts';

/**
 * Quantas faturas a Central lê de uma vez. Três anos de cobrança mensal — rede
 * contra lista sem fim, não paginação: a tela cabe nisso.
 */
export const LIMITE_FATURAS_NA_CENTRAL = 36;

/** Uma linha da fatura, já formatada para a tela. */
export type ItemDaFaturaNaCentral = {
  descricao: string;
  tipo: string;
  quantidade: number;
  valor: string;
  /** `true` quando a linha abate (desconto), para a tela dizer isso. */
  abate: boolean;
};

export type FaturaNaCentral = {
  id: string;
  numero: string;
  competencia: string;
  status: StatusFatura;
  statusRotulo: string;
  vencimentoEm: string;
  valor: string;
  /** O que já entrou, quando entrou algo e a fatura ainda não está paga. */
  valorPago: string | null;
  pagoEm: string | null;
  /** O motivo do cancelamento ou do estorno, que o cliente tem direito de ler. */
  observacao: string | null;
  itens: ItemDaFaturaNaCentral[];
};

type LinhaFatura = {
  id: string;
  numero: string;
  competencia: string;
  status: string;
  vencimento_em: string;
  valor_total_centavos: number;
  valor_pago_centavos: number;
  pago_em: string | null;
  cancelamento_motivo: string | null;
  estorno_motivo: string | null;
};

type LinhaItem = {
  descricao: string;
  tipo_receita: string;
  quantidade: number;
  valor_unitario_centavos: number;
};

/**
 * As faturas emitidas para a empresa da sessão, da mais recente para a mais
 * antiga.
 *
 * Devolve lista vazia — e não erro — quando não há fatura: contratação recém
 * ativada, primeiro ciclo ainda não faturado e cobrança pendente são estados
 * legítimos, e a tela os explica em vez de sugerir que algo falhou.
 */
export function minhasFaturas(db: Banco, ctx: Contexto): FaturaNaCentral[] {
  exigirEscopo(ctx, 'CLIENTE');
  exigirPermissao(ctx, 'financeiro.ler');
  const organizacao = orgIdObrigatorio(ctx);

  const faturas = db.query<LinhaFatura>(
    `SELECT id, numero, competencia, status, vencimento_em, valor_total_centavos,
            valor_pago_centavos, pago_em, cancelamento_motivo, estorno_motivo
       FROM invoices
      WHERE organization_id = ?
        AND status <> 'RASCUNHO'
      ORDER BY competencia DESC, criado_em DESC
      LIMIT ?`,
    [organizacao, LIMITE_FATURAS_NA_CENTRAL],
  );

  return faturas.map((fatura): FaturaNaCentral => {
    // Estado fora do catálogo não é normalizado em silêncio: a tela diria à
    // empresa um estado que não é o do banco.
    if (!eStatusFatura(fatura.status)) {
      throw new Error(`status de fatura fora do catálogo: ${fatura.status}`);
    }

    const itens = db.query<LinhaItem>(
      `SELECT descricao, tipo_receita, quantidade, valor_unitario_centavos
         FROM invoice_itens
        WHERE invoice_id = ? AND organization_id = ?
        ORDER BY ordem`,
      [fatura.id, organizacao],
    );

    return {
      id: fatura.id,
      numero: fatura.numero,
      competencia: formatarCompetencia(fatura.competencia),
      status: fatura.status,
      statusRotulo: ROTULO_STATUS_FATURA[fatura.status],
      vencimentoEm: dataBR(fatura.vencimento_em),
      valor: formatarReais(fatura.valor_total_centavos),
      // Só quando há pagamento parcial: repetir o total como "pago" em fatura
      // quitada seria o mesmo número duas vezes com rótulos diferentes.
      valorPago:
        fatura.valor_pago_centavos > 0 && fatura.status !== 'PAGA'
          ? formatarReais(fatura.valor_pago_centavos)
          : null,
      pagoEm: fatura.pago_em ? dataBR(fatura.pago_em.slice(0, 10)) : null,
      observacao: fatura.estorno_motivo ?? fatura.cancelamento_motivo ?? null,
      itens: itens.map((item): ItemDaFaturaNaCentral => {
        const total = item.quantidade * item.valor_unitario_centavos;
        return {
          descricao: item.descricao,
          tipo: eTipoReceita(item.tipo_receita)
            ? ROTULO_TIPO_RECEITA[item.tipo_receita]
            : item.tipo_receita,
          quantidade: item.quantidade,
          // Desconto é negativo no banco; na tela ele aparece pelo valor
          // absoluto com a palavra "abate" ao lado, como na contratação.
          valor: formatarReais(Math.abs(total)),
          abate: total < 0,
        };
      }),
    };
  });
}
