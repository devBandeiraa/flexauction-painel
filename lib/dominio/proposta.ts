/**
 * Vocabulário único da proposta comercial (seção 6.4).
 *
 * Este módulo é a **única** lista de cada conjunto fechado que
 * `013_propostas.sql` declara em `CHECK`: os cinco estados da proposta, as
 * categorias de item, a recorrência, a periodicidade de pagamento, o índice de
 * reajuste e a decisão sobre a versão enviada. O teste de schema compara as
 * duas listas, pelo mesmo motivo de D-006 — duas definições da mesma verdade
 * esperam para divergir.
 *
 * O que **não** está aqui: quais transições de estado são permitidas, e o que
 * cada estado permite fazer. Isso é a tarefa 3.12 (ciclo da proposta), e entra
 * neste módulo quando houver código que a cumpra. Lista de valores é o que a
 * migração precisa agora; mapa de transição sem fluxo que o use seria código
 * sem leitor.
 *
 * Nenhum import de servidor aqui, como em `cliente-status.ts` e
 * `lib/crm/estados.ts`: componente de cliente precisa destes rótulos e não
 * pode alcançar `next/headers`, o banco nem `node:crypto` (defeito D-111).
 *
 * ---------------------------------------------------------------------------
 * Dinheiro é inteiro de centavos
 * ---------------------------------------------------------------------------
 * `valor_unitario_centavos` é `INTEGER`, nunca `REAL`. Ponto flutuante binário
 * não representa 0,10 exatamente, e a soma de uma proposta é o número que a
 * empresa vai pagar todo mês: `0.1 + 0.2 !== 0.3` dentro de um total contratual
 * é defeito que ninguém encontra a tempo. O sufixo `_centavos` está no nome da
 * coluna de propósito, para que nenhuma leitura confunda a unidade.
 *
 * E **nenhum total é gravado**. O total de uma versão é a soma dos itens dela,
 * e a versão congelada é imutável no banco — então a soma de hoje é a mesma de
 * dois anos atrás, sem uma segunda cópia do número esperando divergir da
 * primeira.
 */

/** Estados da proposta (seção 6.4: "registrar envio, aceite, recusa ou expiração"). */
export const STATUS_PROPOSTA = [
  'RASCUNHO',
  'ENVIADA',
  'ACEITA',
  'RECUSADA',
  'EXPIRADA',
] as const;

export type StatusProposta = (typeof STATUS_PROPOSTA)[number];

export function eStatusProposta(valor: unknown): valor is StatusProposta {
  return typeof valor === 'string' && (STATUS_PROPOSTA as readonly string[]).includes(valor);
}

/**
 * Categorias de item, uma por linha da seção 6.4: "implantação, mensalidade,
 * módulos, integrações, infraestrutura, serviços adicionais e descontos".
 *
 * `DESCONTO` é categoria e não sinal à parte: o item de desconto carrega valor
 * **negativo**, e todos os outros, positivo (o `CHECK` da migração amarra os
 * dois). Assim `SUM(quantidade * valor_unitario_centavos)` — a consulta óbvia —
 * já é o total certo, em vez de depender de quem lê saber subtrair uma
 * categoria.
 */
export const CATEGORIAS_ITEM_PROPOSTA = [
  'IMPLANTACAO',
  'MENSALIDADE',
  'MODULO',
  'INTEGRACAO',
  'INFRAESTRUTURA',
  'SERVICO',
  'DESCONTO',
] as const;

export type CategoriaItemProposta = (typeof CATEGORIAS_ITEM_PROPOSTA)[number];

export function eCategoriaItemProposta(valor: unknown): valor is CategoriaItemProposta {
  return (
    typeof valor === 'string' && (CATEGORIAS_ITEM_PROPOSTA as readonly string[]).includes(valor)
  );
}

/**
 * Recorrência do item, e ela **não** é derivável da categoria: um módulo pode
 * ser cobrado uma vez ou por mês, um serviço também, e um desconto pode
 * incidir sobre a implantação ou sobre a mensalidade. Por isso são dois
 * campos, e é desta coluna que saem os dois totais da proposta — o de entrada
 * e o recorrente.
 */
export const RECORRENCIAS_ITEM_PROPOSTA = ['UNICA', 'MENSAL'] as const;

export type RecorrenciaItemProposta = (typeof RECORRENCIAS_ITEM_PROPOSTA)[number];

export function eRecorrenciaItemProposta(valor: unknown): valor is RecorrenciaItemProposta {
  return (
    typeof valor === 'string' && (RECORRENCIAS_ITEM_PROPOSTA as readonly string[]).includes(valor)
  );
}

/** Periodicidade da cobrança recorrente (seção 6.4: "condições de pagamento"). */
export const PERIODICIDADES_PAGAMENTO = ['MENSAL', 'TRIMESTRAL', 'SEMESTRAL', 'ANUAL'] as const;

export type PeriodicidadePagamento = (typeof PERIODICIDADES_PAGAMENTO)[number];

export function ePeriodicidadePagamento(valor: unknown): valor is PeriodicidadePagamento {
  return (
    typeof valor === 'string' && (PERIODICIDADES_PAGAMENTO as readonly string[]).includes(valor)
  );
}

/**
 * Índice de reajuste (seção 6.4: "reajuste"). `NENHUM` é estado honesto de
 * proposta sem cláusula de reajuste, e `OUTRO` exige a observação escrita —
 * mesma ideia de `motivos_perda.exige_detalhe`.
 */
export const INDICES_REAJUSTE = ['NENHUM', 'IPCA', 'IGPM', 'INPC', 'OUTRO'] as const;

export type IndiceReajuste = (typeof INDICES_REAJUSTE)[number];

export function eIndiceReajuste(valor: unknown): valor is IndiceReajuste {
  return typeof valor === 'string' && (INDICES_REAJUSTE as readonly string[]).includes(valor);
}

/**
 * Decisão sobre a versão enviada (coluna `proposta_versoes.decisao`). `NULL` é
 * "ainda sem decisão", no mesmo desenho de `documento_versoes.decisao`: o
 * estado da proposta sai da decisão da versão atual, e não de uma segunda
 * coluna de estado por versão.
 */
export const DECISOES_VERSAO_PROPOSTA = ['ACEITA', 'RECUSADA', 'EXPIRADA'] as const;

export type DecisaoVersaoProposta = (typeof DECISOES_VERSAO_PROPOSTA)[number];

export function eDecisaoVersaoProposta(valor: unknown): valor is DecisaoVersaoProposta {
  return (
    typeof valor === 'string' && (DECISOES_VERSAO_PROPOSTA as readonly string[]).includes(valor)
  );
}

/**
 * Dia de vencimento aceito: 1 a 28.
 *
 * O teto é 28 e não 31 porque fevereiro existe: vencimento 31 numa cobrança
 * mensal é uma data que não acontece em sete meses do ano, e cada sistema a
 * resolve de um jeito diferente. O limite fica no banco (`CHECK`) e aqui, para
 * que a tela saiba o que oferecer.
 */
export const DIA_VENCIMENTO_MINIMO = 1;
export const DIA_VENCIMENTO_MAXIMO = 28;

/**
 * Teto de sanidade por item: R$ 1.000.000.000,00 em centavos.
 *
 * Não é regra de negócio, é rede contra dedo escorregado e contra valor que
 * chegou em reais onde se esperava centavos. Uma proposta de leilão não tem
 * item de um bilhão de reais; se tiver, a conversa não é com um formulário.
 */
export const VALOR_ITEM_MAXIMO_CENTAVOS = 100_000_000_000;

/**
 * Teto de quantidade por item: 1.000.000.
 *
 * Existe porque `quantidade` é o fator que multiplica dinheiro, e teto no
 * valor unitário sem teto no produto é meia rede: acima de ~9,2 × 10¹⁸ o
 * SQLite promove inteiro a ponto flutuante **em silêncio**, e aí "nenhum
 * centavo se perde" deixa de ser verdade. O banco cobra os dois, no fator e
 * no produto — e o produto usa o mesmo teto de `VALOR_ITEM_MAXIMO_CENTAVOS`,
 * porque uma linha de proposta não passa de um bilhão de reais.
 */
export const QUANTIDADE_ITEM_MAXIMA = 1_000_000;

/**
 * Teto de itens por versão: 200.
 *
 * Existe por dois motivos, e o segundo é o que importa. O primeiro é que
 * proposta com mais de duzentas linhas não é proposta, é planilha. O segundo é
 * aritmético: o total é somado no servidor, em JavaScript, e `Number` é exato
 * só até 2^53 − 1. Com este teto o pior total possível é
 * 200 × `VALOR_ITEM_MAXIMO_CENTAVOS`, ou 2 × 10¹³ — três ordens de grandeza
 * abaixo do limite, com folga para a soma intermediária. Sem o teto, "nenhum
 * centavo se perde" voltaria a depender de ninguém colar mil linhas.
 */
export const ITENS_MAXIMOS_POR_VERSAO = 200;

/**
 * Limites de texto que a aplicação cobra, e o banco não.
 *
 * As colunas de texto de `013_propostas.sql` não têm limite de tamanho — o
 * SQLite não os impõe de forma útil e o `CHECK` de cada um encheria a migração.
 * Então o limite é aqui, num módulo sem import nenhum, porque o campo da tela
 * (tarefa 3.11b) precisa do mesmo número e componente de cliente não alcança
 * módulo que leia o banco (defeito D-111).
 *
 * Os números saem do uso: título é uma linha, descrição de item é uma linha
 * curta, escopo e condições de pagamento são parágrafos contratuais, e a nota
 * interna é o espaço de rascunho da equipe.
 */
export const LIMITE_TITULO_PROPOSTA = 160;
export const LIMITE_DESCRICAO_ITEM = 200;
export const LIMITE_DETALHE_ITEM = 1000;
export const LIMITE_CONDICOES_PAGAMENTO = 2000;
export const LIMITE_OBSERVACAO_REAJUSTE = 500;
export const LIMITE_ESCOPO_PROPOSTA = 10000;
export const LIMITE_OBSERVACOES_PROPOSTA = 5000;
export const LIMITE_NOTA_INTERNA_PROPOSTA = 2000;
/**
 * Motivo da decisão da proposta (tarefa 3.12): obrigatório na recusa, opcional
 * no aceite e na expiração. Dois mil caracteres porque é a frase que explica
 * por que a negociação acabou daquele jeito — ela é lida meses depois, na
 * conciliação e no relatório de perdas, e um limite curto viraria "preço" sem
 * contexto.
 */
export const LIMITE_MOTIVO_DECISAO = 2000;

/**
 * Tetos de prazo e de fidelidade, em meses: 600 (cinquenta anos).
 *
 * Mesma natureza do teto de valor — rede contra dedo escorregado, não regra de
 * negócio. O banco já exige `> 0` no prazo e `>= 0` na fidelidade; o que ele
 * não tem é teto, e prazo de 99.999 meses numa proposta é erro de digitação
 * que vira cláusula contratual.
 */
export const PRAZO_MESES_MAXIMO = 600;

// ---------------------------------------------------------------------------
// Rótulos
// ---------------------------------------------------------------------------

/**
 * O nome de cada valor do catálogo em português, para a tela.
 *
 * Moram aqui, e não no componente, por dois motivos. O primeiro é que este
 * módulo não tem import nenhum, então o componente de cliente o alcança (D-111).
 * O segundo é que o nome de um estado é parte do catálogo: `RASCUNHO` escrito
 * de duas formas em duas telas é a mesma proposta parecendo estar em dois
 * lugares.
 *
 * Mapas fechados e `Record` tipado: acrescentar valor ao catálogo sem dar nome
 * a ele passa a ser erro de tipo, em vez de uma tela mostrando `SERVICO` cru.
 */
export const ROTULO_STATUS_PROPOSTA: Record<StatusProposta, string> = {
  RASCUNHO: 'Rascunho',
  ENVIADA: 'Enviada',
  ACEITA: 'Aceita',
  RECUSADA: 'Recusada',
  EXPIRADA: 'Expirada',
};

export const ROTULO_CATEGORIA_ITEM: Record<CategoriaItemProposta, string> = {
  IMPLANTACAO: 'Implantação',
  MENSALIDADE: 'Mensalidade',
  MODULO: 'Módulo',
  INTEGRACAO: 'Integração',
  INFRAESTRUTURA: 'Infraestrutura',
  SERVICO: 'Serviço adicional',
  DESCONTO: 'Desconto',
};

export const ROTULO_RECORRENCIA_ITEM: Record<RecorrenciaItemProposta, string> = {
  UNICA: 'Cobrança única',
  MENSAL: 'Cobrança mensal',
};

export const ROTULO_PERIODICIDADE: Record<PeriodicidadePagamento, string> = {
  MENSAL: 'Mensal',
  TRIMESTRAL: 'Trimestral',
  SEMESTRAL: 'Semestral',
  ANUAL: 'Anual',
};

export const ROTULO_INDICE_REAJUSTE: Record<IndiceReajuste, string> = {
  NENHUM: 'Sem reajuste',
  IPCA: 'IPCA',
  IGPM: 'IGP-M',
  INPC: 'INPC',
  OUTRO: 'Outro índice',
};
