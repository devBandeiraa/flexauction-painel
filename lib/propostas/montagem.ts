/**
 * Montagem da proposta comercial (seção 6.4, tarefa 3.11).
 *
 * Este módulo é o lado de servidor da proposta **em rascunho**: criar, dar
 * condições e montar as linhas de preço. Ele responde a uma pergunta só —
 * "quanto e sob que condições vamos propor?" — e para em frente de outra:
 * apresentar. Congelar a versão, enviar, registrar aceite, recusa ou
 * expiração, e abrir a rodada seguinte, é a tarefa 3.12 (ciclo); converter em
 * contrato é a 3.14.
 *
 * ---------------------------------------------------------------------------
 * O que este módulo não faz, e não é esquecimento
 * ---------------------------------------------------------------------------
 * **Não libera nada.** Montar proposta não cria cliente, não muda o estado do
 * cadastro, não gera cobrança e não dá acesso ao sistema de leilões (seção 2).
 * Uma proposta montada é um documento de intenção; o acesso depende de
 * contrato formalizado e provisionamento.
 *
 * **Não congela e não envia.** Toda escrita daqui exige versão **aberta**
 * (`congelada_em IS NULL`). Se a versão já foi congelada, a resposta é
 * `versao_congelada` e a saída é criar a rodada seguinte — o que também é 3.12.
 * Os gatilhos de `013_propostas.sql` recusariam a escrita de qualquer jeito; a
 * conferência aqui existe para a tela ter um motivo legível em vez de um erro
 * de banco.
 *
 * **Não grava total.** O total de uma versão é a soma dos itens dela, somada
 * no servidor na hora da leitura (decisão 3 de 013). Duas cópias do mesmo
 * número esperam para divergir, e a versão congelada é imutável no banco —
 * então a soma de hoje é a mesma de dois anos atrás.
 *
 * ---------------------------------------------------------------------------
 * Dinheiro
 * ---------------------------------------------------------------------------
 * Todo valor é `INTEGER` de centavos, e o sufixo `Centavos` está no nome de
 * todo campo que carrega dinheiro (D-194). Nada de `REAL`, nada de `number`
 * fracionário: o total de uma proposta é o que a empresa vai pagar.
 *
 * A soma acontece em JavaScript, onde `Number` é exato até 2^53 − 1. O que
 * sustenta essa exatidão são três tetos: `VALOR_ITEM_MAXIMO_CENTAVOS` e
 * `QUANTIDADE_ITEM_MAXIMA` por item (cobrados também pelo banco) e
 * `ITENS_MAXIMOS_POR_VERSAO`, cobrado aqui. O pior total possível fica em
 * 2 × 10¹³, três ordens de grandeza abaixo do limite. E `somaSegura` confere o
 * resultado de cada soma em vez de confiar na aritmética do teto: se um dia
 * alguém mexer num dos três números, a leitura levanta em lugar de devolver
 * dinheiro aproximado.
 *
 * ---------------------------------------------------------------------------
 * Permissão: proposta **e** preço
 * ---------------------------------------------------------------------------
 * Toda função deste módulo exige as duas permissões, porque toda leitura e
 * toda escrita daqui carrega valor: `proposta.ler` + `preco.ler` para ler,
 * `proposta.editar` + `preco.ler` para escrever. Hoje os três papéis que têm
 * `proposta.ler` também têm `preco.ler`, então nada muda na prática — e é
 * justamente por isso que a amarra fica no código: ela deixa de depender de o
 * catálogo continuar assim. Suporte e técnico não têm nenhuma das duas (seção
 * 6.6), e a tarefa 3.15 cobra isso por papel.
 *
 * Quem um dia precisar ver proposta **sem** preço ganha uma leitura própria,
 * que recorta os valores — como `cadastroRestrito` faz na ficha do cliente
 * (D-176). Construir o recorte agora seria construir para ninguém.
 *
 * ---------------------------------------------------------------------------
 * Erro ou resultado
 * ---------------------------------------------------------------------------
 * Permissão e acesso cruzado levantam, porque são defeito ou ataque. Entrada
 * inválida devolve `{ ok: false, motivo }`, porque é a pessoa operando e a
 * tela precisa saber o que corrigir. Mesma divisão do CRM e da ficha do
 * cliente. E nenhuma escrita acontece fora de transação, com a trilha
 * **dentro** dela: se o banco recusar a linha, o registro de auditoria cai
 * junto.
 */
import type { Banco } from '../db/driver.ts';
import { repositorio } from '../db/repositorio.ts';
import { escopoDeDados, type Contexto } from '../tenant/contexto.ts';
import { exigirTodas } from '../auth/rbac.ts';
import { eUsuarioDaFlex } from '../auth/responsavel.ts';
import { registrarEvento, registrarAlteracao, type Ator, type Origem } from '../auditoria.ts';
import { novoId } from '../dominio/id.ts';
import { eStatusLead } from '../dominio/lead-status.ts';
import { dataDoDia } from '../dominio/formato.ts';
import {
  eCategoriaItemProposta,
  eIndiceReajuste,
  ePeriodicidadePagamento,
  eRecorrenciaItemProposta,
  eStatusProposta,
  DIA_VENCIMENTO_MAXIMO,
  DIA_VENCIMENTO_MINIMO,
  ITENS_MAXIMOS_POR_VERSAO,
  LIMITE_CONDICOES_PAGAMENTO,
  LIMITE_DESCRICAO_ITEM,
  LIMITE_DETALHE_ITEM,
  LIMITE_ESCOPO_PROPOSTA,
  LIMITE_NOTA_INTERNA_PROPOSTA,
  LIMITE_OBSERVACAO_REAJUSTE,
  LIMITE_OBSERVACOES_PROPOSTA,
  LIMITE_TITULO_PROPOSTA,
  PRAZO_MESES_MAXIMO,
  QUANTIDADE_ITEM_MAXIMA,
  VALOR_ITEM_MAXIMO_CENTAVOS,
  type CategoriaItemProposta,
  type IndiceReajuste,
  type PeriodicidadePagamento,
  type RecorrenciaItemProposta,
  type StatusProposta,
} from '../dominio/proposta.ts';

/** Verbos da trilha, no padrão `entidade.acao` da auditoria. */
export const ACAO_PROPOSTA = {
  criada: 'proposta.criada',
  atualizada: 'proposta.atualizada',
  condicoesDefinidas: 'proposta.condicoes.definidas',
  itemAdicionado: 'proposta.item.adicionado',
  itemAlterado: 'proposta.item.alterado',
  itemRemovido: 'proposta.item.removido',
} as const;

const PERMISSOES_LER = ['proposta.ler', 'preco.ler'] as const;
/**
 * Escrever inclui ler: toda mutação daqui lê a versão atual antes de gravar, e
 * grava na trilha o valor anterior. `proposta.ler` entrou na tarefa 3.15 — sem
 * ela, um papel com `proposta.editar` e sem `proposta.ler` montava a proposta
 * que não podia abrir. Nenhum papel semeado é assim; a guarda é para quando a
 * seção 6.6 deixar a Flex remontar a matriz.
 */
const PERMISSOES_EDITAR = ['proposta.editar', 'proposta.ler', 'preco.ler'] as const;

/** Teto da posição manual de um item. Acima disto é número colado por engano. */
const ORDEM_MAXIMA = 10_000;

export type ContextoMontagem = {
  ator: Ator;
  origem: Origem;
  agora?: Date;
};

export type MotivoFalhaProposta =
  | 'proposta_inexistente'
  | 'lead_inexistente'
  | 'lead_nao_negociavel'
  | 'versao_inexistente'
  | 'versao_congelada'
  | 'titulo_obrigatorio'
  | 'titulo_longo'
  | 'responsavel_invalido'
  | 'prazo_invalido'
  | 'fidelidade_invalida'
  | 'periodicidade_invalida'
  | 'dia_vencimento_invalido'
  | 'indice_invalido'
  | 'reajuste_periodicidade_invalida'
  | 'reajuste_observacao_obrigatoria'
  | 'validade_invalida'
  | 'texto_longo'
  | 'categoria_invalida'
  | 'recorrencia_invalida'
  | 'descricao_obrigatoria'
  | 'descricao_longa'
  | 'detalhe_longo'
  | 'quantidade_invalida'
  | 'ordem_invalida'
  | 'valor_invalido'
  | 'sinal_do_desconto'
  | 'item_inexistente'
  | 'itens_demais'
  | 'codigo_indisponivel'
  // Ciclo da versão (tarefa 3.12). Moram na mesma união porque a tela é a
  // mesma e `mensagemRecusaProposta` é o único tradutor de motivo do módulo:
  // duas uniões obrigariam a tela a saber de qual delas veio a recusa.
  | 'montagem_pendente'
  | 'montagem_mudou'
  | 'versao_nao_enviada'
  | 'decisao_ja_registrada'
  | 'decisao_invalida'
  | 'decisao_motivo_obrigatorio'
  | 'validade_nao_vencida'
  | 'proposta_aceita'
  | 'versao_aberta_existente'
  | 'versoes_demais';

export type ResultadoProposta =
  | { ok: true; alterou: boolean; propostaId: string; versaoId: string | null; itemId?: string }
  | { ok: false; motivo: MotivoFalhaProposta; campo?: string };

function limpar(valor: string | null | undefined): string | null {
  if (typeof valor !== 'string') return null;
  const texto = valor.trim();
  return texto === '' ? null : texto;
}

/**
 * `LEITURA_DENTRO_DA_TRANSACAO` — por que as escritas deste módulo começam com
 * `db.transacao` em volta de tudo, validação inclusive.
 *
 * As quatro escritas de edição implementam "campo ausente é campo intocado"
 * relendo a linha atual e regravando o conjunto inteiro de colunas. Enquanto
 * essa leitura ficava **antes** do `BEGIN`, duas edições concorrentes se
 * sobrescreviam e — pior — a trilha não registrava a reversão: o `antes` lido
 * era o de dois passos atrás, `registrarAlteracao` comparava `null` com `null`
 * e **não gravava evento nenhum**. Um prazo contratual de 24 meses, gravado e
 * confirmado, voltava a nulo sem autor, sem data e sem par de valores — a
 * seção 8 quebrada em silêncio, e medido pela revisão da 3.11.
 *
 * `gestao-cliente.ts` já tinha a lição escrita (achado 5 da revisão da 3.8:
 * "a ficha de agora, relida DENTRO da transação"); aqui o padrão estava
 * invertido. Agora vale a regra: se a leitura decide o conteúdo da escrita,
 * ela mora na mesma transação.
 *
 * Isto não é um substituto para trava. O `BEGIN` do driver é *deferred*, então
 * a transação não toma trava de leitura — o que sustenta a correção é o
 * conflito de escrita do WAL. O ganho real é outro: `antes` e `depois` passam
 * a descrever o mesmo instante, então nenhuma alteração fica sem trilha.
 */

/**
 * Escrita que não achou a linha é escrita que perdeu a corrida.
 *
 * `Repositorio.atualizar` devolve quantas linhas mudaram, e descartar esse
 * número deixava passar um `{ ok: true, alterou: true }` com zero linha
 * gravada: a versão apagada entre a leitura e a escrita fazia a tela confirmar
 * "condições salvas" e ainda enchia `audit_log` de eventos de uma versão
 * inexistente. Levanta, e não devolve recusa, porque é corrida perdida e não
 * entrada inválida — a transação inteira cai, a trilha com ela, e quem chamou
 * recarrega e tenta de novo. Mesmo critério de `removerItem` e de
 * `promoverLeadACliente`.
 */
function exigirUmaLinha(alteradas: number, tabela: string, id: string): void {
  if (alteradas !== 1) {
    throw new Error(
      `Escrita em ${tabela} não alcançou a linha ${id}: ela foi alterada ou apagada ` +
        'entre a leitura e a escrita. Releia e refaça.',
    );
  }
}

/**
 * Marca versão e proposta como tocadas por uma escrita de item.
 *
 * As três mutações de item fazem isto, e as duas linhas têm de existir: item
 * gravado numa versão que desapareceu entre a leitura e a escrita é a corrida
 * que `exigirUmaLinha` derruba.
 */
function tocar(
  repo: ReturnType<typeof repositorio>,
  versaoId: string,
  propostaId: string,
  iso: string,
  organizacao: string,
): void {
  exigirUmaLinha(
    repo.atualizar('proposta_versoes', versaoId, { atualizado_em: iso }, organizacao),
    'proposta_versoes',
    versaoId,
  );
  exigirUmaLinha(
    repo.atualizar('propostas', propostaId, { atualizado_em: iso }, organizacao),
    'propostas',
    propostaId,
  );
}

/**
 * Inteiro, ou `null` para "não informado" — e **nunca** silenciosamente zero.
 *
 * `undefined`, `null` e texto vazio são ausência; qualquer outra coisa que não
 * seja inteiro finito é entrada inválida, e quem chama devolve o motivo. O
 * caminho que isto fecha é `Number('')`, que é `0`: prazo em branco viraria
 * prazo de zero mês, e dia de vencimento em branco viraria dia 0 — os dois só
 * não passam porque a migração tem `CHECK`, e depender do banco para isso é
 * devolver erro de constraint a quem deixou um campo vazio.
 */
function inteiroOuNulo(valor: unknown): number | null | 'invalido' {
  // O `trim` vem **antes** do teste de ausência, e não depois. Com ele só na
  // conversão, `'   '` escapava do `=== ''`, caía em `Number('')` — que é `0` —
  // e `Number.isInteger(0)` dizia sim: um campo de fidelidade que chegou com um
  // espaço (colagem, preenchimento automático, campo controlado) virava
  // cláusula de fidelidade **zero** gravada na proposta, em vez de "não
  // informado". Era exatamente o caminho que este comentário dizia fechar.
  const texto = typeof valor === 'string' ? valor.trim() : valor;
  if (texto === null || texto === undefined || texto === '') return null;
  const n = typeof texto === 'number' ? texto : Number(texto);
  if (!Number.isInteger(n)) return 'invalido';
  return n;
}

/**
 * Soma que confere o próprio resultado.
 *
 * Os tetos por item e por versão tornam o estouro impossível **se** os três
 * números continuarem como estão. Esta função não depende disso: ela olha o
 * resultado. Dinheiro que escapou do inteiro exato é defeito de programação,
 * não entrada de usuário, então levanta em vez de devolver `{ ok: false }` —
 * ninguém corrige isso num formulário.
 */
function somaSegura(valores: readonly number[]): number {
  let total = 0;
  for (const v of valores) {
    if (!Number.isSafeInteger(v)) {
      throw new Error(`Valor de proposta fora do inteiro exato: ${String(v)}`);
    }
    total += v;
    if (!Number.isSafeInteger(total)) {
      throw new Error(
        'Total de proposta fora do inteiro exato: revise os tetos por item e por versão.',
      );
    }
  }
  return total;
}

/**
 * Data de calendário em AAAA-MM-DD, conferida de verdade.
 *
 * O `CHECK` da migração usa `date()` do SQLite, que recusa 2026-02-30; aqui a
 * conferência é a mesma, por recomposição: `Date.UTC` normaliza 31 de fevereiro
 * para 3 de março, e comparar o texto de volta é o que pega a normalização.
 * Sem isso, a tela aceitaria uma data que o banco depois recusa com mensagem
 * de constraint.
 */
function dataOuNulo(valor: unknown): string | null | 'invalido' {
  const texto = limpar(typeof valor === 'string' ? valor : null);
  if (!texto) return null;
  if (!/^\d{4}-\d{2}-\d{2}$/.test(texto)) return 'invalido';
  const partes = texto.split('-').map(Number);
  const [ano, mes, dia] = [partes[0] ?? 0, partes[1] ?? 0, partes[2] ?? 0];
  const d = new Date(Date.UTC(ano, mes - 1, dia));
  const volta = [
    d.getUTCFullYear().toString().padStart(4, '0'),
    (d.getUTCMonth() + 1).toString().padStart(2, '0'),
    d.getUTCDate().toString().padStart(2, '0'),
  ].join('-');
  return volta === texto ? texto : 'invalido';
}

// ---------------------------------------------------------------------------
// Leitura
// ---------------------------------------------------------------------------

export type PropostaBruta = {
  id: string;
  organization_id: string;
  lead_id: string | null;
  codigo: string;
  titulo: string;
  status: string;
  status_em: string;
  responsavel_user_id: string | null;
  criado_por_user_id: string | null;
  criado_em: string;
  atualizado_em: string;
};

export type VersaoBruta = {
  id: string;
  organization_id: string;
  proposta_id: string;
  numero: number;
  atual: number;
  prazo_meses: number | null;
  fidelidade_meses: number | null;
  pagamento_periodicidade: string;
  pagamento_dia_vencimento: number | null;
  pagamento_condicoes: string | null;
  reajuste_indice: string;
  reajuste_periodicidade_meses: number | null;
  reajuste_observacao: string | null;
  escopo: string | null;
  observacoes: string | null;
  valida_ate: string | null;
  congelada_em: string | null;
  enviada_em: string | null;
  decisao: string | null;
  nota_interna: string | null;
  criado_em: string;
  atualizado_em: string;
};

export type ItemBruto = {
  id: string;
  versao_id: string;
  categoria: string;
  recorrencia: string;
  descricao: string;
  detalhe: string | null;
  quantidade: number;
  valor_unitario_centavos: number;
  ordem: number;
  criado_em: string;
};

/**
 * A proposta, com a organização conferida.
 *
 * Status fora do catálogo levanta em vez de ser normalizado, mesmo critério de
 * `clienteDaEquipe`: estamos prestes a escrever, e escrever sobre uma linha
 * que o domínio não entende é como o dado corrompido se espalha.
 */
export function propostaDaEquipe(
  db: Banco,
  ctx: Contexto,
  propostaId: string,
  organizacao: string | null,
): (PropostaBruta & { status: StatusProposta }) | null {
  exigirTodas(ctx, PERMISSOES_LER);
  const orgId = escopoDeDados(ctx, organizacao);
  const proposta = repositorio(db, ctx).um<PropostaBruta>('propostas', propostaId, {
    organizacao: orgId,
  });
  if (!proposta) return null;
  if (!eStatusProposta(proposta.status)) {
    throw new Error(`Status de proposta desconhecido no banco: ${String(proposta.status)}`);
  }
  return proposta as PropostaBruta & { status: StatusProposta };
}

/**
 * A versão atual da proposta, congelada ou não. `null` quando não há nenhuma —
 * e `null` também quando a proposta foi descartada.
 *
 * O `EXISTS` não é redundância. `proposta_versoes` não tem `excluido_em`, então
 * o filtro do repositório não acrescenta nada, e sem a junção esta leitura
 * devolvia as condições, a `nota_interna` e o `congelada_em` de uma proposta
 * que a equipe havia descartado. A própria migração avisa, no comentário de
 * `propostas.excluido_em`: "quem somar por versão sem passar pela proposta
 * conta rodada de proposta descartada. Quem lê junta".
 *
 * Dentro deste módulo nenhum caminho chegava aqui sem passar por
 * `propostaDaEquipe` primeiro, então não havia furo hoje — mas a função é
 * exportada, e o furo seria da primeira tela que a chamasse direto.
 */
export function versaoAtual(
  db: Banco,
  ctx: Contexto,
  propostaId: string,
  organizacao: string | null,
): VersaoBruta | null {
  exigirTodas(ctx, PERMISSOES_LER);
  const orgId = escopoDeDados(ctx, organizacao);
  const linhas = repositorio(db, ctx).lista<VersaoBruta>('proposta_versoes', {
    organizacao: orgId,
    onde: `proposta_id = ? AND atual = 1
           AND EXISTS (SELECT 1 FROM propostas p
                        WHERE p.id = proposta_versoes.proposta_id
                          AND p.organization_id = proposta_versoes.organization_id
                          AND p.excluido_em IS NULL)`,
    parametros: [propostaId],
    limite: 1,
  });
  return linhas[0] ?? null;
}

export type ItemMontado = {
  id: string;
  categoria: CategoriaItemProposta;
  recorrencia: RecorrenciaItemProposta;
  descricao: string;
  detalhe: string | null;
  quantidade: number;
  valorUnitarioCentavos: number;
  /** `quantidade × valor unitário`. Negativo quando o item é desconto. */
  totalCentavos: number;
  ordem: number;
};

/**
 * Os dois totais de uma versão, e são dois porque a cobrança é de dois tipos.
 *
 * `unicaCentavos` é o que a empresa paga uma vez — implantação, migração,
 * treinamento. `mensalCentavos` é o que ela paga por mês. Somar os dois num
 * número só daria um valor que não aparece em nenhuma fatura.
 *
 * Desconto entra nos dois, pelo sinal negativo do item: desconto de
 * implantação baixa o total único, desconto de mensalidade baixa o recorrente.
 * É por isso que a soma óbvia já é a soma certa (decisão 2 de 013).
 */
export type TotaisDaVersao = {
  unicaCentavos: number;
  mensalCentavos: number;
  itens: number;
};

/**
 * O que falta para esta versão poder ser apresentada.
 *
 * Não é validação de entrada — é estado da montagem, lido pela tela (3.11b) e
 * pelo congelamento (3.12), que recusa versão com pendência. Montar é
 * incremental: quem lança o desconto antes do item deixa o total negativo por
 * um instante, e travar a escrita por isso tornaria a montagem uma luta. A
 * conferência fica na saída, não na entrada.
 */
export type PendenciaDeMontagem =
  | 'sem_item'
  | 'total_unico_negativo'
  | 'total_mensal_negativo'
  | 'sem_escopo'
  | 'sem_prazo'
  | 'sem_vencimento'
  | 'validade_vencida'
  | 'fidelidade_maior_que_prazo';

export type MontagemDaProposta = {
  proposta: PropostaBruta & { status: StatusProposta };
  /** `null` só em proposta sem versão nenhuma, que a criação não produz. */
  versao: VersaoBruta | null;
  itens: ItemMontado[];
  totais: TotaisDaVersao;
  pendencias: PendenciaDeMontagem[];
};

/**
 * Itens de uma versão, na ordem em que aparecem na proposta.
 *
 * Exportada desde a 3.12: a revisão precisa dos itens da versão **com a
 * conferência de catálogo**, e remapear a linha crua passava por cima dela.
 *
 * **A guarda própria entrou na tarefa 3.16.** Até aqui a função não conferia
 * nada e a proteção morava em cada chamador — desenho que o comentário de
 * `visao-contrato.ts` já descrevia como amarra frágil, e que o bloqueante 1 da
 * revisão da 3.14c tinha cobrado uma vez. O que ela entrega é dinheiro: a
 * descrição, a quantidade e o valor unitário de cada linha da proposta. As duas
 * permissões são as de `versaoAtual`, pelo mesmo motivo que o comentário dela
 * dá: a função é exportada, e o furo seria o da primeira tela que a chamasse
 * direto. Todo chamador de hoje (`montagemDaProposta`, `abrirVersaoNova`,
 * `enviarContrato` e `visaoDoContrato`) já exige as duas, então nada muda para
 * eles. O recorte por empresa já era do repositório, que resolve
 * `opcoes.organizacao` por `escopoDeDados`; o que faltava era a permissão.
 *
 * O `EXISTS` é o mesmo de `versaoAtual`, e pelo mesmo motivo: `proposta_itens`
 * não sabe se a proposta foi descartada, e sem a junção os itens de uma
 * proposta excluída saíam com descrição, quantidade e valor. É alcançável por
 * `visaoDoContrato` quando `contrato.proposta_id` aponta para proposta
 * descartada — ali `propostaDaEquipe` devolve `null` e a lista de itens enchia
 * igual (achado 7 da revisão da 3.16).
 */
export function itensDaVersao(
  db: Banco,
  ctx: Contexto,
  versaoId: string,
  organizacao: string | null,
): ItemMontado[] {
  exigirTodas(ctx, PERMISSOES_LER);
  const linhas = repositorio(db, ctx).lista<ItemBruto>('proposta_itens', {
    organizacao,
    onde: `versao_id = ?
           AND EXISTS (SELECT 1 FROM proposta_versoes v
                         JOIN propostas p ON p.id = v.proposta_id
                        WHERE v.id = proposta_itens.versao_id
                          AND p.organization_id = proposta_itens.organization_id
                          AND p.excluido_em IS NULL)`,
    parametros: [versaoId],
    ordem: { coluna: 'ordem' },
  });
  return linhas
    .slice()
    // Desempate por id: dois itens com a mesma `ordem` voltariam em ordem
    // indefinida, e a proposta impressa mudaria de forma entre duas leituras.
    // O repositório ordena por uma coluna só, então o segundo critério é aqui.
    .sort((a, b) => a.ordem - b.ordem || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0))
    .map((l) => {
      if (!eCategoriaItemProposta(l.categoria)) {
        throw new Error(`Categoria de item desconhecida no banco: ${String(l.categoria)}`);
      }
      if (!eRecorrenciaItemProposta(l.recorrencia)) {
        throw new Error(`Recorrência de item desconhecida no banco: ${String(l.recorrencia)}`);
      }
      const total = l.quantidade * l.valor_unitario_centavos;
      if (!Number.isSafeInteger(total)) {
        throw new Error(`Item de proposta fora do inteiro exato: ${l.id}`);
      }
      return {
        id: l.id,
        categoria: l.categoria,
        recorrencia: l.recorrencia,
        descricao: l.descricao,
        detalhe: l.detalhe,
        quantidade: l.quantidade,
        valorUnitarioCentavos: l.valor_unitario_centavos,
        totalCentavos: total,
        ordem: l.ordem,
      };
    });
}

/**
 * Os dois totais, **multiplicados e somados aqui**.
 *
 * A multiplicação acontece nesta função, e não é detalhe: enquanto ela somava
 * o `totalCentavos` que vinha no item, o produto era um campo de **entrada** —
 * e esta função é exportada para a tela da 3.11b montar a prévia. Um item com
 * `quantidade: 10`, `valorUnitarioCentavos: 100000` e `totalCentavos: 1`
 * devolvia um centavo. "Total calculado no servidor" passava a significar
 * "total que o chamador afirmou", que é o contrário da tarefa.
 *
 * `totalCentavos` continua no `ItemMontado` porque a tela precisa do subtotal
 * da linha, mas quem soma nunca o lê — ele é saída, não entrada.
 */
export function totaisDeItens(itens: readonly ItemMontado[]): TotaisDaVersao {
  const produto = (i: ItemMontado) => {
    const total = i.quantidade * i.valorUnitarioCentavos;
    if (!Number.isSafeInteger(total)) {
      throw new Error(`Item de proposta fora do inteiro exato: ${i.id}`);
    }
    return total;
  };
  return {
    unicaCentavos: somaSegura(itens.filter((i) => i.recorrencia === 'UNICA').map(produto)),
    mensalCentavos: somaSegura(itens.filter((i) => i.recorrencia === 'MENSAL').map(produto)),
    itens: itens.length,
  };
}

/**
 * Quais condições da seção 6.4 são pendência, e quais não são.
 *
 * **São:** escopo, prazo e dia de vencimento. Os três porque uma proposta sem
 * eles não diz o que está sendo contratado, por quanto tempo, nem quando se
 * paga — e a 3.12 recusa versão com pendência, então sem isto uma proposta sem
 * prazo nenhum podia ser congelada e enviada ao cliente.
 *
 * **Não são, e é decisão explícita:** fidelidade, reajuste, condições de
 * pagamento em texto e periodicidade. Fidelidade nula e `reajuste_indice =
 * 'NENHUM'` são estados **declarados** — "sem fidelidade" e "sem cláusula de
 * reajuste" são respostas válidas, e exigi-las obrigaria a equipe a preencher
 * zero para dizer nada. A periodicidade tem padrão no banco (mensal), e as
 * condições em texto são complemento do que as colunas já dizem.
 *
 * Duas pendências são de coerência, não de ausência: validade já vencida
 * (`valida_ate` é o que a 3.12 usa para expirar — sem isto, uma versão nasceria
 * morta, seria enviada e expiraria no mesmo instante) e fidelidade maior que o
 * prazo, que é cláusula contraditória e nem o módulo nem o banco recusavam.
 */
function pendenciasDe(
  versao: VersaoBruta | null,
  itens: readonly ItemMontado[],
  totais: TotaisDaVersao,
  hoje: string,
): PendenciaDeMontagem[] {
  const pendencias: PendenciaDeMontagem[] = [];
  if (itens.length === 0) pendencias.push('sem_item');
  if (totais.unicaCentavos < 0) pendencias.push('total_unico_negativo');
  if (totais.mensalCentavos < 0) pendencias.push('total_mensal_negativo');
  if (!versao || !limpar(versao.escopo)) pendencias.push('sem_escopo');
  if (!versao || versao.prazo_meses === null) pendencias.push('sem_prazo');
  if (!versao || versao.pagamento_dia_vencimento === null) pendencias.push('sem_vencimento');
  // Comparação de texto ISO, que ordena como data porque o formato é fixo —
  // o mesmo truque que o resto do projeto usa. `valida_ate` é dia, sem hora:
  // vencer é ser **anterior** a hoje, e não "anterior a agora".
  if (versao?.valida_ate && versao.valida_ate < hoje) pendencias.push('validade_vencida');
  if (
    versao &&
    versao.prazo_meses !== null &&
    versao.fidelidade_meses !== null &&
    versao.fidelidade_meses > versao.prazo_meses
  ) {
    pendencias.push('fidelidade_maior_que_prazo');
  }
  return pendencias;
}

/**
 * A proposta inteira como a montagem a vê: identidade, condições da versão
 * atual, itens em ordem, os dois totais somados aqui e o que falta.
 *
 * Uma leitura só, porque a tela da 3.11b é uma só. Quem precisa de pedaço (a
 * fila do Painel, por exemplo) usa `propostaDaEquipe`.
 */
export function montagemDaProposta(
  db: Banco,
  ctx: Contexto,
  propostaId: string,
  organizacao: string | null,
  /** O "hoje" que decide se a validade venceu. O teste passa o seu. */
  agora = new Date(),
): MontagemDaProposta | null {
  const proposta = propostaDaEquipe(db, ctx, propostaId, organizacao);
  if (!proposta) return null;
  const orgId = escopoDeDados(ctx, organizacao);
  const versao = versaoAtual(db, ctx, propostaId, orgId);
  const itens = versao ? itensDaVersao(db, ctx, versao.id, orgId) : [];
  const totais = totaisDeItens(itens);
  // `dataDoDia` e não `toISOString().slice(0, 10)`: às 23h de Brasília o UTC já
  // virou o dia seguinte, e uma proposta válida até hoje apareceria vencida
  // para quem a está montando.
  return {
    proposta,
    versao,
    itens,
    totais,
    pendencias: pendenciasDe(versao, itens, totais, dataDoDia(agora)),
  };
}

// ---------------------------------------------------------------------------
// Criação
// ---------------------------------------------------------------------------

const PREFIXO_CODIGO = 'PROP';

/** Quantas vezes insistir quando duas criações disputam o mesmo número. */
const TENTATIVAS_DE_CODIGO = 5;

/**
 * Número da proposta: `PROP-AAAA-NNNN`, sequencial por ano.
 *
 * É o número que a equipe cita por telefone ("proposta PROP-2026-0007"), e por
 * isso é único em toda a Flex e **não** por empresa — dois clientes com a
 * proposta 7 é confusão garantida na primeira ligação.
 *
 * Consequência disto: a única consulta do módulo sem filtro de empresa é esta,
 * e ela é deliberada. O que ela devolve é o maior sequencial do ano, um
 * número; nenhum dado de cliente atravessa. Ela não usa o repositório
 * justamente para que a ausência do filtro fique visível na leitura do código,
 * em vez de parecer esquecimento. Roda dentro da transação da criação, e o
 * `UNIQUE` de `codigo` é o árbitro final: se duas criações simultâneas
 * chegarem ao mesmo número, a segunda falha e tenta de novo.
 *
 * Proposta excluída logicamente continua contando. Reaproveitar o número de
 * uma proposta descartada faria duas conversas diferentes atenderem pelo mesmo
 * nome.
 */
function proximoCodigo(db: Banco, ano: number): string {
  const faixa = `${PREFIXO_CODIGO}-${ano}-`;
  const linha = db.one<{ ultimo: number | null }>(
    `SELECT MAX(CAST(substr(codigo, ?) AS INTEGER)) AS ultimo
       FROM propostas
      WHERE codigo GLOB ?`,
    [faixa.length + 1, `${faixa}[0-9]*`],
  );
  const proximo = (linha?.ultimo ?? 0) + 1;
  return `${faixa}${String(proximo).padStart(4, '0')}`;
}

function eColisaoDeCodigo(erro: unknown): boolean {
  const mensagem = erro instanceof Error ? erro.message : String(erro);
  return mensagem.includes('propostas.codigo') || mensagem.includes('com este codigo');
}

export type EntradaCriacao = {
  organizacao: string | null;
  titulo: string;
  /**
   * Cadastro de origem. Opcional porque a proposta de renovação a uma empresa
   * já cliente nasce sem cadastro novo (o espaço que `lead_id` anulável abre);
   * o caminho que a fase 3 usa é com cadastro.
   */
  leadId?: string | null;
  /** Quem conduz a negociação. Ausente, fica o próprio autor. */
  responsavelUserId?: string | null;
};

/**
 * Cria a proposta e, no mesmo ato, a versão 1 aberta.
 *
 * As duas juntas porque proposta sem versão não tem onde guardar condição nem
 * item: ela existiria só para forçar um segundo clique antes de qualquer
 * trabalho. O banco aceita proposta sem versão (o índice de `atual = 1` é
 * teto, não piso) e esse estado continua válido para quem ler dado antigo — a
 * criação simplesmente não o produz.
 *
 * A versão 1 nasce com os padrões do banco: pagamento mensal, sem reajuste,
 * sem prazo. São rascunho, e `definirCondicoes` é quem os substitui.
 */
export function criarProposta(
  db: Banco,
  ctx: Contexto,
  entrada: EntradaCriacao,
  contexto: ContextoMontagem,
): ResultadoProposta {
  exigirTodas(ctx, PERMISSOES_EDITAR);
  const organizacao = escopoDeDados(ctx, entrada.organizacao);
  const agora = contexto.agora ?? new Date();
  const iso = agora.toISOString();

  const titulo = limpar(entrada.titulo);
  if (!titulo) return { ok: false, motivo: 'titulo_obrigatorio', campo: 'titulo' };
  if (titulo.length > LIMITE_TITULO_PROPOSTA) {
    return { ok: false, motivo: 'titulo_longo', campo: 'titulo' };
  }

  const leadId = limpar(entrada.leadId);
  const pedido = limpar(entrada.responsavelUserId);
  const responsavel = pedido ?? contexto.ator.userId ?? null;

  const propostaId = novoId('prp');
  const versaoId = novoId('pvs');

  for (let tentativa = 1; tentativa <= TENTATIVAS_DE_CODIGO; tentativa += 1) {
    try {
      return db.transacao(() => {
        const repo = repositorio(db, ctx);

        // As duas conferências que decidem a inserção moram DENTRO da
        // transação, como a doutrina deste módulo manda (LEITURA_DENTRO_DA_
        // TRANSACAO). Lidas antes do BEGIN, o cadastro que virava PERDIDO ou
        // ARQUIVADO na janela recebia proposta nova com versão 1 aberta, e o
        // responsável desativado no mesmo intervalo entrava gravado.
        if (leadId) {
          // O gatilho de 013 já recusa cadastro de outra empresa, e o
          // repositório filtra pela organização conferida. A leitura aqui
          // existe para a tela receber um motivo, e para a regra de status
          // abaixo ter o que ler.
          const lead = repo.um<{ id: string; status: string }>('leads', leadId, {
            organizacao,
            colunas: ['id', 'status'],
          });
          if (!lead) return { ok: false, motivo: 'lead_inexistente', campo: 'leadId' } as const;
          if (!eStatusLead(lead.status)) {
            throw new Error(`Status de lead desconhecido no banco: ${String(lead.status)}`);
          }
          // Proposta para cadastro perdido ou arquivado é erro de quem clicou,
          // e cadastro em rascunho é formulário que a empresa nem terminou de
          // preencher. Os demais estados são negociação em algum ponto, e
          // propor é justamente o que faz o cadastro andar — então nenhum
          // deles bloqueia.
          if (
            lead.status === 'RASCUNHO' ||
            lead.status === 'PERDIDO' ||
            lead.status === 'ARQUIVADO'
          ) {
            return { ok: false, motivo: 'lead_nao_negociavel', campo: 'leadId' } as const;
          }
        }

        // Responsável é **usuário da Flex, ativo e não excluído**, pela
        // conferência única de `eUsuarioDaFlex`: qual papel ele tem segue sendo
        // assunto do RBAC, mas a que lado da plataforma ele pertence não.
        // Conferir só a existência do id deixava gravar um usuário cliente de
        // **outra** empresa como responsável (achado 1 da revisão da 3.14).
        if (pedido && !eUsuarioDaFlex(db, pedido)) {
          return { ok: false, motivo: 'responsavel_invalido', campo: 'responsavelUserId' } as const;
        }

        const codigo = proximoCodigo(db, agora.getUTCFullYear());

        repo.inserir(
          'propostas',
          {
            id: propostaId,
            lead_id: leadId,
            codigo,
            titulo,
            status: 'RASCUNHO',
            status_em: iso,
            responsavel_user_id: responsavel,
            criado_por_user_id: contexto.ator.userId ?? null,
            criado_em: iso,
            atualizado_em: iso,
          },
          organizacao,
        );

        repo.inserir(
          'proposta_versoes',
          {
            id: versaoId,
            proposta_id: propostaId,
            numero: 1,
            atual: 1,
            criado_em: iso,
            atualizado_em: iso,
          },
          organizacao,
        );

        registrarEvento(
          db,
          {
            ator: contexto.ator,
            origem: contexto.origem,
            organizationId: organizacao,
            acao: ACAO_PROPOSTA.criada,
            entidade: 'propostas',
            entidadeId: propostaId,
            // `numeroProposta`, e não `codigo`: o redator de segredos apaga
            // todo campo cujo nome contenha "codigo" (código de recuperação,
            // de MFA), e com razão — mas o número da proposta é justamente o
            // que a equipe cita por telefone, e a trilha sem ele não responde
            // "qual proposta era esta". O nome muda; a proteção fica inteira.
            detalhe: { numeroProposta: codigo, titulo, leadId, versaoId, numeroVersao: 1 },
          },
          agora,
        );

        return { ok: true, alterou: true, propostaId, versaoId } as const;
      });
    } catch (erro) {
      // Só a disputa pelo número é motivo para insistir. Qualquer outra falha
      // de banco é defeito, e engolir isso aqui o esconderia atrás de cinco
      // tentativas e de uma mensagem errada.
      //
      // E a condição é só esta: enquanto ela também testava
      // `tentativa === TENTATIVAS_DE_CODIGO`, a quinta colisão **lançava** e o
      // `codigo_indisponivel` declarado em `MotivoFalhaProposta` era código
      // morto — a tela receberia um erro de constraint cru onde o contrato
      // deste módulo promete `{ ok: false, motivo }`. Agora o laço termina e
      // quem chamou recebe o motivo.
      if (!eColisaoDeCodigo(erro)) throw erro;
    }
  }
  return { ok: false, motivo: 'codigo_indisponivel', campo: 'codigo' };
}

// ---------------------------------------------------------------------------
// Identidade da proposta
// ---------------------------------------------------------------------------

export type EntradaIdentidade = {
  organizacao: string | null;
  propostaId: string;
  titulo?: string | null;
  responsavelUserId?: string | null;
};

/**
 * Título e responsável, os dois campos da proposta que a montagem edita.
 *
 * `codigo` não entra, nunca: ele é a identidade que já circulou por e-mail.
 * `status` não entra porque é a 3.12, e o gatilho de 013 o amarra à decisão da
 * versão. `lead_id` não entra porque trocar o cadastro de origem de uma
 * proposta existente é refazer a proposta.
 *
 * Diferente das demais escritas, esta **não** exige versão aberta: corrigir
 * erro de digitação no título ou passar a negociação para outra pessoa
 * continua valendo depois do envio. O que foi apresentado é a versão, e a
 * versão congelada o banco protege.
 */
export function atualizarProposta(
  db: Banco,
  ctx: Contexto,
  entrada: EntradaIdentidade,
  contexto: ContextoMontagem,
): ResultadoProposta {
  exigirTodas(ctx, PERMISSOES_EDITAR);
  const organizacao = escopoDeDados(ctx, entrada.organizacao);
  const agora = contexto.agora ?? new Date();
  const iso = agora.toISOString();

  // Tudo dentro da transação: a leitura que decide o que escrever é a mesma
  // que a escrita usa. Ver `LEITURA_DENTRO_DA_TRANSACAO`.
  return db.transacao(() => {
    const proposta = propostaDaEquipe(db, ctx, entrada.propostaId, organizacao);
    if (!proposta) return { ok: false, motivo: 'proposta_inexistente' } as const;

    // Campo ausente é campo intocado, e campo em branco tem leitura por campo:
    // título vazio é recusado (a coluna é NOT NULL e o `CHECK` exige texto),
    // responsável vazio é liberar a negociação, como a atribuição de lead faz.
    const titulo = entrada.titulo === undefined ? proposta.titulo : limpar(entrada.titulo);
    if (!titulo) return { ok: false, motivo: 'titulo_obrigatorio', campo: 'titulo' } as const;
    if (titulo.length > LIMITE_TITULO_PROPOSTA) {
      return { ok: false, motivo: 'titulo_longo', campo: 'titulo' } as const;
    }

    const responsavel =
      entrada.responsavelUserId === undefined
        ? proposta.responsavel_user_id
        : limpar(entrada.responsavelUserId);
    // Mesma conferência de `criarProposta`, e só sobre a mudança: manter o
    // responsável que já estava lá não se recusa por ele ter saído da Flex.
    if (
      responsavel &&
      responsavel !== proposta.responsavel_user_id &&
      !eUsuarioDaFlex(db, responsavel)
    ) {
      return {
        ok: false,
        motivo: 'responsavel_invalido',
        campo: 'responsavelUserId',
      } as const;
    }

    if (titulo === proposta.titulo && responsavel === proposta.responsavel_user_id) {
      return { ok: true, alterou: false, propostaId: proposta.id, versaoId: null } as const;
    }

    exigirUmaLinha(
      repositorio(db, ctx).atualizar(
        'propostas',
        proposta.id,
        { titulo, responsavel_user_id: responsavel, atualizado_em: iso },
        organizacao,
      ),
      'propostas',
      proposta.id,
    );
    registrarAlteracao(
      db,
      {
        ator: contexto.ator,
        origem: contexto.origem,
        organizationId: organizacao,
        acao: ACAO_PROPOSTA.atualizada,
        entidade: 'propostas',
        entidadeId: proposta.id,
        antes: { titulo: proposta.titulo, responsavel_user_id: proposta.responsavel_user_id },
        depois: { titulo, responsavel_user_id: responsavel },
      },
      agora,
    );

    return { ok: true, alterou: true, propostaId: proposta.id, versaoId: null } as const;
  });
}

// ---------------------------------------------------------------------------
// Condições da versão aberta
// ---------------------------------------------------------------------------

/**
 * A versão aberta desta proposta, ou o motivo de não haver uma.
 *
 * Toda escrita de montagem começa aqui. A conferência é por `congelada_em`, e
 * não por `propostas.status`: o estado da proposta é consequência da decisão
 * da versão (decisão 4 de 013), e é a versão que diz se ainda se pode
 * escrever.
 */
function versaoAbertaPara(
  db: Banco,
  ctx: Contexto,
  propostaId: string,
  orgId: string,
): VersaoBruta | { motivo: MotivoFalhaProposta } {
  const versao = versaoAtual(db, ctx, propostaId, orgId);
  if (!versao) return { motivo: 'versao_inexistente' };
  if (versao.congelada_em) return { motivo: 'versao_congelada' };
  return versao;
}

export type EntradaCondicoes = {
  organizacao: string | null;
  propostaId: string;
  /** Duração da contratação, em meses. */
  prazoMeses?: number | string | null;
  /** Período de fidelidade. `0` é "sem fidelidade", declarado. */
  fidelidadeMeses?: number | string | null;
  periodicidade?: PeriodicidadePagamento | string | null;
  diaVencimento?: number | string | null;
  condicoesPagamento?: string | null;
  indiceReajuste?: IndiceReajuste | string | null;
  reajustePeriodicidadeMeses?: number | string | null;
  reajusteObservacao?: string | null;
  escopo?: string | null;
  observacoes?: string | null;
  /** Até quando a proposta vale, em AAAA-MM-DD. */
  validaAte?: string | null;
  /** Rascunho da equipe. Não sai para a empresa. */
  notaInterna?: string | null;
};

/**
 * Prazo, fidelidade, vencimento, reajuste, condições de pagamento, escopo e
 * validade — as condições que a seção 6.4 pede, todas na versão aberta.
 *
 * Campo ausente é campo intocado; campo em branco apaga o valor. Os pares que
 * a migração amarra em `CHECK` são conferidos aqui primeiro, para que a tela
 * receba `reajuste_observacao_obrigatoria` em vez de um erro de constraint.
 */
export function definirCondicoes(
  db: Banco,
  ctx: Contexto,
  entrada: EntradaCondicoes,
  contexto: ContextoMontagem,
): ResultadoProposta {
  exigirTodas(ctx, PERMISSOES_EDITAR);
  const organizacao = escopoDeDados(ctx, entrada.organizacao);
  const agora = contexto.agora ?? new Date();
  const iso = agora.toISOString();

  // Leitura, validação e escrita na mesma transação: ver
  // `LEITURA_DENTRO_DA_TRANSACAO`. A validação mora em `condicoesDesejadas`,
  // que é pura — ela recebe a versão lida aqui dentro e devolve o conjunto
  // final de colunas, sem tocar o banco.
  return db.transacao((): ResultadoProposta => {
    const proposta = propostaDaEquipe(db, ctx, entrada.propostaId, organizacao);
    if (!proposta) return { ok: false, motivo: 'proposta_inexistente' };
    const alvo = versaoAbertaPara(db, ctx, proposta.id, organizacao);
    if ('motivo' in alvo) return { ok: false, motivo: alvo.motivo };

    const desejado = condicoesDesejadas(alvo, entrada);
    if ('motivo' in desejado) {
      return { ok: false, motivo: desejado.motivo, campo: desejado.campo };
    }
    const { depois, campos } = desejado;
    const antes = Object.fromEntries(campos.map((c) => [c, alvo[c] ?? null]));
    if (campos.every((c) => (alvo[c] ?? null) === depois[c])) {
      return { ok: true, alterou: false, propostaId: proposta.id, versaoId: alvo.id };
    }

    const repo = repositorio(db, ctx);
    exigirUmaLinha(
      repo.atualizar('proposta_versoes', alvo.id, { ...depois, atualizado_em: iso }, organizacao),
      'proposta_versoes',
      alvo.id,
    );
    exigirUmaLinha(
      repo.atualizar('propostas', proposta.id, { atualizado_em: iso }, organizacao),
      'propostas',
      proposta.id,
    );
    registrarAlteracao(
      db,
      {
        ator: contexto.ator,
        origem: contexto.origem,
        organizationId: organizacao,
        acao: ACAO_PROPOSTA.condicoesDefinidas,
        entidade: 'proposta_versoes',
        entidadeId: alvo.id,
        antes,
        depois,
        campos,
      },
      agora,
    );

    return { ok: true, alterou: true, propostaId: proposta.id, versaoId: alvo.id };
  });
}

/** O conjunto final das doze colunas de condição, ou o motivo da recusa. */
type CondicoesFinais = {
  depois: {
    prazo_meses: number | null;
    fidelidade_meses: number | null;
    pagamento_periodicidade: PeriodicidadePagamento;
    pagamento_dia_vencimento: number | null;
    pagamento_condicoes: string | null;
    reajuste_indice: IndiceReajuste;
    reajuste_periodicidade_meses: number | null;
    reajuste_observacao: string | null;
    escopo: string | null;
    observacoes: string | null;
    valida_ate: string | null;
    nota_interna: string | null;
  };
  campos: (keyof CondicoesFinais['depois'])[];
};

/**
 * Validação pura das condições: recebe a versão como ela está e o que chegou
 * do formulário, devolve o que deve ser gravado.
 *
 * Separada de `definirCondicoes` para que a transação possa envolver leitura e
 * escrita sem embrulhar cento e cinquenta linhas de validação num nível de
 * indentação a mais. Não toca o banco, então é também a função que um teste
 * pode exercitar sem cenário.
 */
function condicoesDesejadas(
  alvo: VersaoBruta,
  entrada: EntradaCondicoes,
): CondicoesFinais | { motivo: MotivoFalhaProposta; campo: string } {
  const intocado = <T,>(enviado: unknown, anterior: T, convertido: T): T =>
    enviado === undefined ? anterior : convertido;

  const prazo = inteiroOuNulo(entrada.prazoMeses);
  if (prazo === 'invalido') return { motivo: 'prazo_invalido', campo: 'prazoMeses' };
  const prazoFinal = intocado(entrada.prazoMeses, alvo.prazo_meses, prazo);
  if (prazoFinal !== null && (prazoFinal <= 0 || prazoFinal > PRAZO_MESES_MAXIMO)) {
    return { motivo: 'prazo_invalido', campo: 'prazoMeses' };
  }

  const fidelidade = inteiroOuNulo(entrada.fidelidadeMeses);
  if (fidelidade === 'invalido') {
    return { motivo: 'fidelidade_invalida', campo: 'fidelidadeMeses' };
  }
  const fidelidadeFinal = intocado(entrada.fidelidadeMeses, alvo.fidelidade_meses, fidelidade);
  if (fidelidadeFinal !== null && (fidelidadeFinal < 0 || fidelidadeFinal > PRAZO_MESES_MAXIMO)) {
    return { motivo: 'fidelidade_invalida', campo: 'fidelidadeMeses' };
  }

  // Periodicidade é NOT NULL com padrão MENSAL: em branco volta ao padrão, e
  // não a nulo, que o banco recusaria.
  const periodicidadeFinal =
    entrada.periodicidade === undefined
      ? alvo.pagamento_periodicidade
      : (limpar(String(entrada.periodicidade ?? '')) ?? 'MENSAL');
  if (!ePeriodicidadePagamento(periodicidadeFinal)) {
    return { motivo: 'periodicidade_invalida', campo: 'periodicidade' };
  }

  const dia = inteiroOuNulo(entrada.diaVencimento);
  if (dia === 'invalido') {
    return { motivo: 'dia_vencimento_invalido', campo: 'diaVencimento' };
  }
  const diaFinal = intocado(entrada.diaVencimento, alvo.pagamento_dia_vencimento, dia);
  if (diaFinal !== null && (diaFinal < DIA_VENCIMENTO_MINIMO || diaFinal > DIA_VENCIMENTO_MAXIMO)) {
    return { motivo: 'dia_vencimento_invalido', campo: 'diaVencimento' };
  }

  const indiceFinal =
    entrada.indiceReajuste === undefined
      ? alvo.reajuste_indice
      : (limpar(String(entrada.indiceReajuste ?? '')) ?? 'NENHUM');
  if (!eIndiceReajuste(indiceFinal)) {
    return { motivo: 'indice_invalido', campo: 'indiceReajuste' };
  }

  const periodoReajuste = inteiroOuNulo(entrada.reajustePeriodicidadeMeses);
  if (periodoReajuste === 'invalido') {
    return { motivo: 'reajuste_periodicidade_invalida', campo: 'reajustePeriodicidadeMeses' };
  }
  let periodoFinal = intocado(
    entrada.reajustePeriodicidadeMeses,
    alvo.reajuste_periodicidade_meses,
    periodoReajuste,
  );
  const observacaoFinal =
    entrada.reajusteObservacao === undefined
      ? alvo.reajuste_observacao
      : limpar(entrada.reajusteObservacao);

  // Os três `CHECK` de reajuste da migração, nesta ordem: sem índice não há
  // periodicidade, com índice há, e `OUTRO` exige dizer qual índice é. Em vez
  // de recusar quem trocou o índice para NENHUM e esqueceu de limpar a
  // periodicidade, o módulo zera a periodicidade junto — é o que a pessoa quis
  // dizer, e o contrário obrigaria dois envios para uma decisão só.
  if (indiceFinal === 'NENHUM') {
    periodoFinal = null;
  } else if (periodoFinal === null || periodoFinal <= 0 || periodoFinal > PRAZO_MESES_MAXIMO) {
    return { motivo: 'reajuste_periodicidade_invalida', campo: 'reajustePeriodicidadeMeses' };
  }
  if (indiceFinal === 'OUTRO' && !observacaoFinal) {
    return { motivo: 'reajuste_observacao_obrigatoria', campo: 'reajusteObservacao' };
  }

  const validade = dataOuNulo(entrada.validaAte);
  if (validade === 'invalido') {
    return { motivo: 'validade_invalida', campo: 'validaAte' };
  }
  const validadeFinal = intocado(entrada.validaAte, alvo.valida_ate, validade);

  const condicoesFinal =
    entrada.condicoesPagamento === undefined
      ? alvo.pagamento_condicoes
      : limpar(entrada.condicoesPagamento);
  const escopoFinal = entrada.escopo === undefined ? alvo.escopo : limpar(entrada.escopo);
  const observacoesFinal =
    entrada.observacoes === undefined ? alvo.observacoes : limpar(entrada.observacoes);
  const notaFinal =
    entrada.notaInterna === undefined ? alvo.nota_interna : limpar(entrada.notaInterna);

  const longos: [string | null, number, string][] = [
    [condicoesFinal, LIMITE_CONDICOES_PAGAMENTO, 'condicoesPagamento'],
    [observacaoFinal, LIMITE_OBSERVACAO_REAJUSTE, 'reajusteObservacao'],
    [escopoFinal, LIMITE_ESCOPO_PROPOSTA, 'escopo'],
    [observacoesFinal, LIMITE_OBSERVACOES_PROPOSTA, 'observacoes'],
    [notaFinal, LIMITE_NOTA_INTERNA_PROPOSTA, 'notaInterna'],
  ];
  for (const [valor, limite, campo] of longos) {
    if (valor && valor.length > limite) return { motivo: 'texto_longo', campo };
  }

  const depois = {
    prazo_meses: prazoFinal,
    fidelidade_meses: fidelidadeFinal,
    pagamento_periodicidade: periodicidadeFinal,
    pagamento_dia_vencimento: diaFinal,
    pagamento_condicoes: condicoesFinal,
    reajuste_indice: indiceFinal,
    reajuste_periodicidade_meses: periodoFinal,
    reajuste_observacao: observacaoFinal,
    escopo: escopoFinal,
    observacoes: observacoesFinal,
    valida_ate: validadeFinal,
    nota_interna: notaFinal,
  };
  return { depois, campos: Object.keys(depois) as CondicoesFinais['campos'] };
}

// ---------------------------------------------------------------------------
// Itens de preço
// ---------------------------------------------------------------------------

export type EntradaItem = {
  organizacao: string | null;
  propostaId: string;
  categoria: CategoriaItemProposta | string;
  recorrencia: RecorrenciaItemProposta | string;
  descricao: string;
  detalhe?: string | null;
  quantidade?: number | string | null;
  /**
   * Valor unitário em **centavos**, inteiro. Negativo apenas na categoria
   * `DESCONTO`, e obrigatoriamente negativo nela.
   */
  valorUnitarioCentavos: number | string;
  /** Posição na proposta. Ausente, vai para o fim da lista. */
  ordem?: number | string | null;
};

type ItemValidado = {
  categoria: CategoriaItemProposta;
  recorrencia: RecorrenciaItemProposta;
  descricao: string;
  detalhe: string | null;
  quantidade: number;
  valor_unitario_centavos: number;
  ordem: number | null;
};

function validarItem(
  entrada: EntradaItem,
): ItemValidado | { motivo: MotivoFalhaProposta; campo: string } {
  if (!eCategoriaItemProposta(entrada.categoria)) {
    return { motivo: 'categoria_invalida', campo: 'categoria' };
  }
  if (!eRecorrenciaItemProposta(entrada.recorrencia)) {
    return { motivo: 'recorrencia_invalida', campo: 'recorrencia' };
  }
  const descricao = limpar(entrada.descricao);
  if (!descricao) return { motivo: 'descricao_obrigatoria', campo: 'descricao' };
  if (descricao.length > LIMITE_DESCRICAO_ITEM) {
    return { motivo: 'descricao_longa', campo: 'descricao' };
  }
  const detalhe = limpar(entrada.detalhe);
  if (detalhe && detalhe.length > LIMITE_DETALHE_ITEM) {
    return { motivo: 'detalhe_longo', campo: 'detalhe' };
  }

  const quantidadeLida = inteiroOuNulo(entrada.quantidade);
  if (quantidadeLida === 'invalido') return { motivo: 'quantidade_invalida', campo: 'quantidade' };
  const quantidade = quantidadeLida ?? 1;
  if (quantidade < 1 || quantidade > QUANTIDADE_ITEM_MAXIMA) {
    return { motivo: 'quantidade_invalida', campo: 'quantidade' };
  }

  const valorLido = inteiroOuNulo(entrada.valorUnitarioCentavos);
  if (valorLido === 'invalido' || valorLido === null) {
    return { motivo: 'valor_invalido', campo: 'valorUnitarioCentavos' };
  }
  // Item de valor zero é linha que não diz nada e desaparece do total: o
  // `CHECK` da migração a recusa, e aqui ela tem motivo próprio em vez de erro
  // de banco.
  if (valorLido === 0 || Math.abs(valorLido) > VALOR_ITEM_MAXIMO_CENTAVOS) {
    return { motivo: 'valor_invalido', campo: 'valorUnitarioCentavos' };
  }
  // Teto no fator sem teto no produto é meia rede (D-194): acima de 2^63 o
  // SQLite promove inteiro a ponto flutuante em silêncio.
  if (Math.abs(quantidade * valorLido) > VALOR_ITEM_MAXIMO_CENTAVOS) {
    return { motivo: 'valor_invalido', campo: 'valorUnitarioCentavos' };
  }
  // Desconto é negativo, e só ele; é o que faz `SUM(...)` ser o total certo.
  // Corrigir o sinal aqui seria tentador e seria errado: valor positivo numa
  // linha de desconto é tão provavelmente categoria trocada quanto sinal
  // esquecido, e adivinhar entre os dois produziria proposta com desconto que
  // ninguém concedeu.
  if ((entrada.categoria === 'DESCONTO') !== valorLido < 0) {
    return { motivo: 'sinal_do_desconto', campo: 'valorUnitarioCentavos' };
  }

  const ordemLida = inteiroOuNulo(entrada.ordem);
  if (ordemLida === 'invalido' || (ordemLida !== null && (ordemLida < 0 || ordemLida > ORDEM_MAXIMA))) {
    return { motivo: 'ordem_invalida', campo: 'ordem' };
  }

  return {
    categoria: entrada.categoria,
    recorrencia: entrada.recorrencia,
    descricao,
    detalhe,
    quantidade,
    valor_unitario_centavos: valorLido,
    ordem: ordemLida,
  };
}

/** Acrescenta uma linha de preço à versão aberta. */
export function adicionarItem(
  db: Banco,
  ctx: Contexto,
  entrada: EntradaItem,
  contexto: ContextoMontagem,
): ResultadoProposta {
  exigirTodas(ctx, PERMISSOES_EDITAR);
  const organizacao = escopoDeDados(ctx, entrada.organizacao);
  const agora = contexto.agora ?? new Date();
  const iso = agora.toISOString();

  const item = validarItem(entrada);
  if ('motivo' in item) return { ok: false, motivo: item.motivo, campo: item.campo };

  const itemId = novoId('pit');

  return db.transacao((): ResultadoProposta => {
    const proposta = propostaDaEquipe(db, ctx, entrada.propostaId, organizacao);
    if (!proposta) return { ok: false, motivo: 'proposta_inexistente' };
    const alvo = versaoAbertaPara(db, ctx, proposta.id, organizacao);
    if ('motivo' in alvo) return { ok: false, motivo: alvo.motivo };

    const repo = repositorio(db, ctx);
    // A contagem é relida dentro da transação. Isto **não** é trava: o `BEGIN`
    // do driver é *deferred*, então a leitura não bloqueia ninguém, e o que
    // separa duas inserções simultâneas é o conflito de escrita do WAL. O teto
    // é cobrado só aqui — não há `CHECK` no banco que o arbitre —, e a honestia
    // de dizer isso vale mais que a promessa de uma garantia que o *deferred*
    // não dá.
    const quantos = repo.contar('proposta_itens', {
      organizacao,
      onde: 'versao_id = ?',
      parametros: [alvo.id],
    });
    if (quantos >= ITENS_MAXIMOS_POR_VERSAO) {
      return { ok: false, motivo: 'itens_demais', campo: 'descricao' };
    }

    // A posição automática respeita o mesmo teto que a posição enviada: sem
    // isto, um item com `ordem` no teto fazia o seguinte nascer em
    // `ORDEM_MAXIMA + 1` — valor que este módulo recusaria se viesse do
    // formulário, e que deixava o item impossível de reeditar com a própria
    // posição.
    const seguinte =
      (db.one<{ maior: number | null }>(
        `SELECT MAX(ordem) AS maior FROM proposta_itens
          WHERE organization_id = ? AND versao_id = ?`,
        [organizacao, alvo.id],
      )?.maior ?? -1) + 1;
    if (item.ordem === null && seguinte > ORDEM_MAXIMA) {
      return { ok: false, motivo: 'ordem_invalida', campo: 'ordem' };
    }
    const ordem = item.ordem ?? seguinte;

    repo.inserir(
      'proposta_itens',
      {
        id: itemId,
        proposta_id: proposta.id,
        versao_id: alvo.id,
        categoria: item.categoria,
        recorrencia: item.recorrencia,
        descricao: item.descricao,
        detalhe: item.detalhe,
        quantidade: item.quantidade,
        valor_unitario_centavos: item.valor_unitario_centavos,
        ordem,
        criado_em: iso,
        atualizado_em: iso,
      },
      organizacao,
    );
    tocar(repo, alvo.id, proposta.id, iso, organizacao);

    registrarEvento(
      db,
      {
        ator: contexto.ator,
        origem: contexto.origem,
        organizationId: organizacao,
        acao: ACAO_PROPOSTA.itemAdicionado,
        entidade: 'proposta_itens',
        entidadeId: itemId,
        detalhe: {
          propostaId: proposta.id,
          versaoId: alvo.id,
          categoria: item.categoria,
          recorrencia: item.recorrencia,
          descricao: item.descricao,
          quantidade: item.quantidade,
          valorUnitarioCentavos: item.valor_unitario_centavos,
          totalCentavos: item.quantidade * item.valor_unitario_centavos,
        },
      },
      agora,
    );

    return { ok: true, alterou: true, propostaId: proposta.id, versaoId: alvo.id, itemId } as const;
  });
}

export type EntradaItemExistente = EntradaItem & { itemId: string };

/**
 * Substitui uma linha de preço inteira.
 *
 * O item chega inteiro, e não em pedaços: o formulário da tela mostra os seis
 * campos de uma linha de uma vez, então mandar os seis é o que a pessoa fez.
 * Mesclar campo a campo aqui criaria uma segunda forma de descrever a mesma
 * edição, e as duas divergiriam no primeiro campo que entrasse depois.
 */
export function atualizarItem(
  db: Banco,
  ctx: Contexto,
  entrada: EntradaItemExistente,
  contexto: ContextoMontagem,
): ResultadoProposta {
  exigirTodas(ctx, PERMISSOES_EDITAR);
  const organizacao = escopoDeDados(ctx, entrada.organizacao);
  const agora = contexto.agora ?? new Date();
  const iso = agora.toISOString();

  const item = validarItem(entrada);
  if ('motivo' in item) return { ok: false, motivo: item.motivo, campo: item.campo };

  return db.transacao((): ResultadoProposta => {
    const proposta = propostaDaEquipe(db, ctx, entrada.propostaId, organizacao);
    if (!proposta) return { ok: false, motivo: 'proposta_inexistente' };
    const alvo = versaoAbertaPara(db, ctx, proposta.id, organizacao);
    if ('motivo' in alvo) return { ok: false, motivo: alvo.motivo };

    const repo = repositorio(db, ctx);
    const antigo = repo.um<ItemBruto>('proposta_itens', entrada.itemId, { organizacao });
    // O item tem de ser desta versão, e não só desta empresa: id de item de uma
    // versão congelada da mesma proposta chegaria até aqui, e o gatilho de 013 o
    // recusaria com erro de banco. Com `versao_id` conferido, a resposta é "item
    // inexistente", que é a verdade do ponto de vista desta versão.
    if (!antigo || antigo.versao_id !== alvo.id) {
      return { ok: false, motivo: 'item_inexistente', campo: 'itemId' };
    }

    const depois = { ...item, ordem: item.ordem ?? antigo.ordem };
    const campos = Object.keys(depois) as (keyof typeof depois)[];
    const bruto = antigo as unknown as Record<string, unknown>;
    const antes = Object.fromEntries(campos.map((c) => [c, bruto[c] ?? null]));
    if (campos.every((c) => (antes[c] ?? null) === depois[c])) {
      return {
        ok: true,
        alterou: false,
        propostaId: proposta.id,
        versaoId: alvo.id,
        itemId: antigo.id,
      };
    }

    // UPDATE escrito à mão, com os três vínculos no `WHERE`, igual ao `DELETE`
    // de `removerItem`. `Repositorio.atualizar` condiciona só `id` e
    // `organization_id`, e `trg_proposta_itens_vinculo_imutavel` congela
    // `proposta_id` e `organization_id` mas **não** `versao_id` — então a
    // conferência de versão feita acima não era reimposta na escrita. Agora é
    // o banco que a impõe, no mesmo comando.
    const atribuicoes = campos.map((c) => `${c} = ?`).join(', ');
    exigirUmaLinha(
      db.run(
        `UPDATE proposta_itens SET ${atribuicoes}, atualizado_em = ?
          WHERE id = ? AND organization_id = ? AND versao_id = ?`,
        [
          ...campos.map((c) => depois[c] as string | number | null),
          iso,
          antigo.id,
          organizacao,
          alvo.id,
        ],
      ).alteradas,
      'proposta_itens',
      antigo.id,
    );
    tocar(repo, alvo.id, proposta.id, iso, organizacao);
    registrarAlteracao(
      db,
      {
        ator: contexto.ator,
        origem: contexto.origem,
        organizationId: organizacao,
        acao: ACAO_PROPOSTA.itemAlterado,
        entidade: 'proposta_itens',
        entidadeId: antigo.id,
        antes,
        depois,
        campos,
      },
      agora,
    );

    return {
      ok: true,
      alterou: true,
      propostaId: proposta.id,
      versaoId: alvo.id,
      itemId: antigo.id,
    };
  });
}

/**
 * Apaga uma linha de preço da versão aberta — de verdade, não logicamente.
 *
 * `proposta_itens` não tem `excluido_em` de propósito (013): item de rascunho
 * apagado tem de sair do `SUM`, e lápide dentro da versão viva faria o total
 * depender de ninguém esquecer o filtro. O histórico de uma proposta é a
 * versão congelada, não a lápide do item. O que foi apagado fica na trilha,
 * com valor e descrição, e é de lá que sai a resposta a "quem tirou o
 * desconto".
 */
export function removerItem(
  db: Banco,
  ctx: Contexto,
  entrada: { organizacao: string | null; propostaId: string; itemId: string },
  contexto: ContextoMontagem,
): ResultadoProposta {
  exigirTodas(ctx, PERMISSOES_EDITAR);
  const organizacao = escopoDeDados(ctx, entrada.organizacao);
  const agora = contexto.agora ?? new Date();
  const iso = agora.toISOString();

  return db.transacao((): ResultadoProposta => {
    const proposta = propostaDaEquipe(db, ctx, entrada.propostaId, organizacao);
    if (!proposta) return { ok: false, motivo: 'proposta_inexistente' };
    const alvo = versaoAbertaPara(db, ctx, proposta.id, organizacao);
    if ('motivo' in alvo) return { ok: false, motivo: alvo.motivo };

    const repo = repositorio(db, ctx);
    const antigo = repo.um<ItemBruto>('proposta_itens', entrada.itemId, { organizacao });
    if (!antigo || antigo.versao_id !== alvo.id) {
      return { ok: false, motivo: 'item_inexistente', campo: 'itemId' };
    }

    // DELETE com os três vínculos no `WHERE`, e não só com o id: é a mesma
    // guarda que o repositório dá às outras escritas, e aqui ela é escrita à
    // mão porque o repositório não tem `apagar` — a exclusão é lógica em todo
    // o resto do projeto.
    exigirUmaLinha(
      db.run(
        `DELETE FROM proposta_itens
          WHERE id = ? AND organization_id = ? AND versao_id = ?`,
        [antigo.id, organizacao, alvo.id],
      ).alteradas,
      'proposta_itens',
      antigo.id,
    );

    tocar(repo, alvo.id, proposta.id, iso, organizacao);
    registrarEvento(
      db,
      {
        ator: contexto.ator,
        origem: contexto.origem,
        organizationId: organizacao,
        acao: ACAO_PROPOSTA.itemRemovido,
        entidade: 'proposta_itens',
        entidadeId: antigo.id,
        detalhe: {
          propostaId: proposta.id,
          versaoId: alvo.id,
          categoria: antigo.categoria,
          recorrencia: antigo.recorrencia,
          descricao: antigo.descricao,
          quantidade: antigo.quantidade,
          valorUnitarioCentavos: antigo.valor_unitario_centavos,
          totalCentavos: antigo.quantidade * antigo.valor_unitario_centavos,
        },
      },
      agora,
    );

    return {
      ok: true,
      alterou: true,
      propostaId: proposta.id,
      versaoId: alvo.id,
      itemId: antigo.id,
    };
  });
}
