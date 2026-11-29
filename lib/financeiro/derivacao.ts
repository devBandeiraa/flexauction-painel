/**
 * Derivação das condições de cobrança a partir do contrato aprovado
 * (seções 5.5 e 6.5; tarefa 5.3).
 *
 * ---------------------------------------------------------------------------
 * Por que a derivação é pura e mora sozinha
 * ---------------------------------------------------------------------------
 * A seção 5.5 diz que "a cobrança deve refletir proposta/contrato aprovado".
 * O contrato não guarda preço (D-209, D-224): os valores são os itens da versão
 * de proposta congelada de onde ele nasceu, e as condições de pagamento
 * (periodicidade e dia de vencimento) estão na versão do contrato. Derivar é,
 * então, juntar duas fontes congeladas — nunca redigitar.
 *
 * Esta função é pura de propósito: recebe a versão e os itens já lidos e
 * devolve números. Assim o teste cobre as bordas que importam (desconto que
 * zera a mensalidade, soma negativa, dia de vencimento ausente, item único
 * misturado com recorrente) sem montar um contrato inteiro, e a leitura com
 * guarda e filtro por empresa fica em `assinaturas.ts`, onde há `Contexto`.
 *
 * ---------------------------------------------------------------------------
 * As três regras que a derivação não negocia
 * ---------------------------------------------------------------------------
 * 1. **Mensalidade é a soma dos itens de recorrência mensal, descontos
 *    inclusive.** Desconto é item negativo (`013_propostas.sql`), então ele
 *    entra na soma e não em um campo "desconto" paralelo, que seria uma segunda
 *    verdade. Soma negativa não vira zero em silêncio: é recusa, porque
 *    mensalidade negativa significa reembolso recorrente, que ninguém acordou.
 * 2. **Item de recorrência única não entra na mensalidade.** Implantação,
 *    integração e serviço avulso são receita de cobrança única (seção 6.5) e
 *    viram item de fatura na tarefa 5.4; somá-los na mensalidade cobraria a
 *    implantação todo mês.
 * 3. **Nada é inventado.** Sem dia de vencimento na versão, a derivação recusa
 *    em vez de escolher o dia 1 — escolher seria a plataforma decidindo quando
 *    o dinheiro sai da conta do cliente.
 *
 * O vocabulário vem inteiro de `lib/dominio/`: as categorias e a recorrência de
 * `proposta.ts`, a periodicidade e os meses do ciclo de `financeiro.ts`. Nenhuma
 * lista é redigitada aqui — lista repetida é a que fica para trás quando a
 * outra cresce.
 */
import { MESES_POR_PERIODICIDADE, somarItens, type TipoReceita } from '../dominio/financeiro.ts';
import {
  ePeriodicidadePagamento,
  type CategoriaItemProposta,
  type PeriodicidadePagamento,
  type RecorrenciaItemProposta,
} from '../dominio/proposta.ts';

/** Item congelado na versão de proposta, no recorte que a derivação usa. */
export type ItemCongelado = {
  categoria: CategoriaItemProposta;
  recorrencia: RecorrenciaItemProposta;
  descricao: string;
  detalhe: string | null;
  quantidade: number;
  valorUnitarioCentavos: number;
};

/** O mesmo item, com o total calculado e o tipo de receita que ele gera. */
export type ItemDeCobranca = ItemCongelado & {
  totalCentavos: number;
  tipoReceita: TipoReceita;
};

/**
 * De que receita cada categoria de item é feita.
 *
 * `MODULO` e `SERVICO` caem em `SERVICO_ADICIONAL` porque é o que a seção 6.5
 * nomeia ("serviços adicionais"); `DESCONTO` cai em `OUTRO` e não em uma
 * receita negativa, porque desconto reduz a mensalidade na soma e nunca é
 * apresentado como receita de nada.
 */
export const RECEITA_DA_CATEGORIA: Record<CategoriaItemProposta, TipoReceita> = {
  IMPLANTACAO: 'IMPLANTACAO',
  MENSALIDADE: 'MENSALIDADE',
  MODULO: 'SERVICO_ADICIONAL',
  INTEGRACAO: 'INTEGRACAO',
  INFRAESTRUTURA: 'INFRAESTRUTURA',
  SERVICO: 'SERVICO_ADICIONAL',
  DESCONTO: 'OUTRO',
};

/** A versão de contrato, no recorte que a derivação usa. */
export type VersaoParaDerivacao = {
  id: string;
  numero: number;
  pagamento_periodicidade: string;
  pagamento_dia_vencimento: number | null;
  prazo_meses: number | null;
  fidelidade_meses: number | null;
};

export type MotivoFalhaDerivacao =
  | 'sem_dia_vencimento'
  | 'periodicidade_desconhecida'
  | 'sem_item_recorrente'
  | 'mensalidade_negativa';

export type CondicoesDerivadas = {
  versaoId: string;
  numeroVersao: number;
  periodicidade: PeriodicidadePagamento;
  mesesDoCiclo: number;
  diaVencimento: number;
  prazoMeses: number | null;
  fidelidadeMeses: number | null;
  /** Mensalidade: soma dos itens mensais, descontos inclusive. */
  valorMensalCentavos: number;
  /** O que cada ciclo cobra: a mensalidade multiplicada pelos meses do ciclo. */
  valorDoCicloCentavos: number;
  /** Itens que compõem a mensalidade, na ordem em que vieram. */
  itensMensais: ItemDeCobranca[];
  /** Itens de cobrança única (implantação, integração, serviço avulso). */
  itensUnicos: ItemDeCobranca[];
  totalUnicoCentavos: number;
};

export type ResultadoDerivacao =
  | { ok: true; condicoes: CondicoesDerivadas }
  | { ok: false; motivo: MotivoFalhaDerivacao };

function comTotal(item: ItemCongelado): ItemDeCobranca {
  return {
    ...item,
    totalCentavos: item.quantidade * item.valorUnitarioCentavos,
    tipoReceita: RECEITA_DA_CATEGORIA[item.categoria],
  };
}

/**
 * Junta versão de contrato e itens congelados nas condições da assinatura.
 *
 * Os totais são aritmética de inteiros em centavos, de ponta a ponta, pela
 * mesma `somarItens` que a proposta e a fatura usam: o esquema já limita
 * quantidade e valor unitário justamente para que o produto não saia de
 * `int64` (ver `013_propostas.sql`), e nenhum ponto flutuante participa.
 */
export function derivarCondicoes(
  versao: VersaoParaDerivacao,
  itens: readonly ItemCongelado[],
): ResultadoDerivacao {
  // Periodicidade fora do catálogo não é normalizada em silêncio: a cobrança
  // sairia em um ritmo que ninguém acordou.
  if (!ePeriodicidadePagamento(versao.pagamento_periodicidade)) {
    return { ok: false, motivo: 'periodicidade_desconhecida' };
  }
  const periodicidade = versao.pagamento_periodicidade;

  if (versao.pagamento_dia_vencimento === null) {
    return { ok: false, motivo: 'sem_dia_vencimento' };
  }

  const todos = itens.map(comTotal);
  const itensMensais = todos.filter((item) => item.recorrencia === 'MENSAL');
  const itensUnicos = todos.filter((item) => item.recorrencia === 'UNICA');

  // Contrato só de implantação existe (serviço fechado sem recorrência), e ele
  // não gera assinatura: gera cobrança avulsa, que é a tarefa 5.10. Aqui a
  // ausência de item mensal é recusa explícita, com a frase na borda.
  if (itensMensais.length === 0) return { ok: false, motivo: 'sem_item_recorrente' };

  const valorMensalCentavos = somarItens(itensMensais);
  if (valorMensalCentavos < 0) return { ok: false, motivo: 'mensalidade_negativa' };

  const mesesDoCiclo = MESES_POR_PERIODICIDADE[periodicidade];

  return {
    ok: true,
    condicoes: {
      versaoId: versao.id,
      numeroVersao: versao.numero,
      periodicidade,
      mesesDoCiclo,
      diaVencimento: versao.pagamento_dia_vencimento,
      prazoMeses: versao.prazo_meses,
      fidelidadeMeses: versao.fidelidade_meses,
      valorMensalCentavos,
      valorDoCicloCentavos: valorMensalCentavos * mesesDoCiclo,
      itensMensais,
      itensUnicos,
      totalUnicoCentavos: somarItens(itensUnicos),
    },
  };
}

/**
 * A competência (AAAA-MM) de uma data civil (AAAA-MM-DD).
 *
 * Recorte de texto e não `Date`: a data já está em ISO, e passar por `Date`
 * aqui traria fuso para dentro de um cálculo que é de calendário civil.
 */
export function competenciaDe(dataCivil: string): string {
  return dataCivil.slice(0, 7);
}
