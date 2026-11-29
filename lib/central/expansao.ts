/**
 * Expandir a infraestrutura, na Central (seção 5.6; tarefa 6.7).
 *
 * ---------------------------------------------------------------------------
 * O que esta leitura entrega
 * ---------------------------------------------------------------------------
 * Os dois pontos da seção 5.6 que faltavam depois da 6.6: **apresentar opções
 * de upgrade** (mais memória, CPU, armazenamento, máquina adicional,
 * homologação, redundância) e **simular o impacto no preço e a eventual
 * cobrança proporcional**. Aqui nada é escrito e nenhum estado muda — é vitrine
 * e calculadora. Pedir, aprovar, aceitar e executar é `solicitacoes.ts` (tarefa
 * 6.8), e a tela monta o formulário de pedido **dentro** do resultado desta
 * simulação, para o pedido sair do número que a pessoa acabou de ver.
 *
 * A conta é feita **no servidor**, sempre: a escolha chega pela URL
 * (`?opcao=...&unidades=...`), o servidor lê o catálogo, lê o modelo de
 * responsabilidade e o ciclo de cobrança da empresa da sessão e devolve o
 * resultado já calculado. Não existe preço de catálogo no JavaScript do
 * navegador, e por isso não existe maneira de o cliente ver um valor que o
 * servidor não assine. É também por isso que a tela funciona sem JavaScript.
 *
 * ---------------------------------------------------------------------------
 * Guarda e recorte
 * ---------------------------------------------------------------------------
 * A mesma porta de `lib/central/infraestrutura.ts`: escopo `CLIENTE` **antes**
 * da permissão (`infra.ler` é de área `AMBAS`, e sem o escopo um usuário de
 * empresa com a chave entraria pela porta do Painel). A organização vem da
 * sessão, nunca da requisição: o que chega pela URL é o **código da opção** do
 * catálogo global e um número de unidades, e nenhum dos dois identifica
 * empresa. Opção desconhecida ou quantidade fora do teto viram recusa com
 * frase, não erro 500 nem simulação sobre valor inventado.
 */
import { formatarCompetencia } from '../dominio/financeiro.ts';
import { dataBR, dataDoDia } from '../dominio/formato.ts';
import type { Banco } from '../db/driver.ts';
import {
  catalogoDeUpgrade,
  cicloVigente,
  modeloVigente,
  opcaoPorCodigo,
  OpcaoDesconhecidaError,
} from '../infraestrutura/catalogo.ts';
import {
  semPrecoDaFlex,
  simularUpgrade,
  unidadesDaEntrada,
  type OpcaoDeUpgrade,
  type Simulacao,
} from '../infraestrutura/catalogo-tipos.ts';
import {
  EXPLICACAO_UPGRADE,
  type CaminhoDeUpgrade,
} from '../infraestrutura/responsabilidade-tipos.ts';
import type { ResponsabilidadeFinanceira } from '../infraestrutura/inventario-tipos.ts';
import type { Contexto } from '../tenant/contexto.ts';
import { exigirLeituraDaInfraestrutura } from './infraestrutura.ts';

/** Os nomes dos parâmetros da URL. Um lugar só, lido pela tela e pelo teste. */
export const CAMPO_SIMULACAO = {
  opcao: 'opcao',
  unidades: 'unidades',
} as const;

/** A âncora da seção, para o formulário voltar a ela depois do recarregamento. */
export const ANCORA_EXPANSAO = 'expandir';

export type ExpansaoDaEmpresa = {
  /** As opções ativas do catálogo, na ordem de apresentação. */
  opcoes: OpcaoDeUpgrade[];
  /** O modelo de responsabilidade financeira da configuração vigente. */
  modelo: ResponsabilidadeFinanceira;
  /** `SOLICITACAO_TECNICA` ou `PROPOSTA_DA_FLEX` (tarefa 6.2). */
  caminho: CaminhoDeUpgrade;
  /** Em uma frase, como o pedido corre neste modelo. */
  explicacao: string;
  /** A data em que a simulação supõe a mudança valendo, em dd/mm/aaaa. */
  efetivacaoBR: string;
  /** O resultado da escolha que veio na URL, quando houve uma. */
  simulacao: Simulacao | null;
  /** Primeira fatura cheia, já em "mm/aaaa", quando a simulação a tem. */
  primeiraFaturaCheia: string | null;
  /** A competência rateada, em "mm/aaaa", quando há proporcional. */
  competenciaProporcional: string | null;
  /** Frase de recusa quando a escolha da URL não serve. */
  recusa: string | null;
  /**
   * O código da opção que a pessoa escolheu, quando ele existe no catálogo.
   *
   * Serve para a recusa de quantidade não levar junto a opção escolhida: sem
   * isto o formulário volta vazio e a pessoa refaz as duas escolhas por causa
   * de uma (achado da revisão da 6.7).
   */
  codigoEscolhido: string | null;
};

/**
 * O catálogo e, quando houver escolha na URL, a simulação dela.
 *
 * `null` quando a empresa não tem infraestrutura registrada: não há o que
 * expandir antes de existir ambiente, e a tela não mostra vitrine de upgrade
 * para quem ainda não tem o que atualizar.
 */
export function minhaExpansao(
  db: Banco,
  ctx: Contexto,
  escolha?: { opcao?: string | string[]; unidades?: string | string[] },
  /** Injetado para o teste não depender do relógio. */
  agora: Date = new Date(),
): ExpansaoDaEmpresa | null {
  exigirLeituraDaInfraestrutura(ctx);

  const modelo = modeloVigente(db, ctx);
  if (modelo === null) return null;

  // No modelo do provedor o catálogo vai para a tela sem preço da Flex: a
  // oferta técnica é a mesma, o valor é do provedor, e o dado que não pode ser
  // afirmado não atravessa esta porta (tarefa 6.2).
  const lidas = catalogoDeUpgrade(db, ctx);
  const opcoes = modelo === 'CLIENTE_DIRETO' ? lidas.map(semPrecoDaFlex) : lidas;
  const efetivacao = dataDoDia(agora);
  const base = {
    opcoes,
    modelo,
    caminho: CAMINHO_POR_MODELO[modelo],
    explicacao: EXPLICACAO_UPGRADE[modelo],
    efetivacaoBR: dataBR(efetivacao),
    simulacao: null,
    primeiraFaturaCheia: null,
    competenciaProporcional: null,
    recusa: null,
    codigoEscolhido: null,
  } satisfies ExpansaoDaEmpresa;

  const codigo = primeiro(escolha?.opcao);
  if (!codigo) return base;

  // A opção vem da URL, logo vem de quem quiser: código desconhecido é recusa
  // com frase, não exceção que viraria 500 em cima de uma tela legítima.
  let opcao: OpcaoDeUpgrade;
  try {
    opcao = opcaoPorCodigo(db, ctx, codigo);
  } catch (erro) {
    if (erro instanceof OpcaoDesconhecidaError) {
      return { ...base, recusa: 'Esta opção de expansão não está no catálogo.' };
    }
    throw erro;
  }

  const unidades = unidadesDaEntrada(primeiro(escolha?.unidades) ?? '1', opcao.quantidadeMaxima);
  if (unidades === null) {
    return {
      ...base,
      recusa: `Para ${opcao.nome.toLocaleLowerCase('pt-BR')}, a simulação vai de 1 a ${opcao.quantidadeMaxima} unidades.`,
      codigoEscolhido: opcao.codigo,
    };
  }

  const ciclo = modelo === 'FATURADO_FLEX' ? cicloVigente(db, ctx) : null;
  const simulacao = simularUpgrade({ opcao, unidades, modelo, ciclo, efetivacao });

  return {
    ...base,
    codigoEscolhido: opcao.codigo,
    simulacao,
    primeiraFaturaCheia:
      simulacao.tipo === 'CALCULADA'
        ? formatarCompetencia(simulacao.primeiraCompetenciaCheia)
        : null,
    competenciaProporcional:
      simulacao.tipo === 'CALCULADA' && simulacao.proporcional !== null
        ? formatarCompetencia(simulacao.proporcional.competencia)
        : null,
  };
}

const CAMINHO_POR_MODELO: Record<ResponsabilidadeFinanceira, CaminhoDeUpgrade> = {
  CLIENTE_DIRETO: 'SOLICITACAO_TECNICA',
  FATURADO_FLEX: 'PROPOSTA_DA_FLEX',
};

/** O primeiro valor do parâmetro, que o Next entrega como texto ou lista. */
function primeiro(valor: string | string[] | undefined): string | null {
  const bruto = Array.isArray(valor) ? valor[0] : valor;
  const texto = typeof bruto === 'string' ? bruto.trim() : '';
  return texto === '' ? null : texto;
}
