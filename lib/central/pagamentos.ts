/**
 * A contratação da empresa, na Central (seção 5.5; tarefa 5.3).
 *
 * ---------------------------------------------------------------------------
 * O que esta tela mostra nesta tarefa, e por que não mais
 * ---------------------------------------------------------------------------
 * A seção 5.5 começa por "exibir contratação personalizada, mensalidade, itens
 * adicionais, vencimento e periodicidade" — é isso, e só isso, que esta leitura
 * entrega. Faturas, cartão, comprovante e histórico de cobrança são as tarefas
 * 5.4 a 5.7, e cada uma acrescenta o seu bloco a esta mesma página. Um bloco
 * vazio prometendo "em breve" ensinaria a pessoa a voltar e olhar, então ele não
 * existe até existir.
 *
 * ---------------------------------------------------------------------------
 * Por que a Central lê a mensalidade da assinatura, e não dos itens
 * ---------------------------------------------------------------------------
 * A mensalidade exibida é `subscriptions.valor_mensal_centavos`: a condição
 * vigente da cobrança, a mesma que a fatura vai usar. A soma nunca é remontada
 * aqui: remontar criaria uma segunda verdade ao lado da que será cobrada, e as
 * duas divergiriam no primeiro aditivo.
 *
 * Os itens congelados da versão de proposta entram como **composição** desse
 * número — todos os de recorrência mensal, a mensalidade base inclusive. A
 * primeira versão listava só os "adicionais" ao lado do total, e a tela pedia
 * uma soma que já estava feita (achado da revisão da 5.3).
 *
 * ---------------------------------------------------------------------------
 * Guarda e recorte
 * ---------------------------------------------------------------------------
 * Guarda própria (D-250, D-252): escopo `CLIENTE` mais `financeiro.ler` — a
 * equipe da Flex lê cobrança no Painel, por `cobrancaDoContrato`. A organização
 * vem da sessão por `orgIdObrigatorio` e entra no `WHERE`; nenhum id chega pela
 * requisição: a leitura acha as contratações da empresa da sessão sozinha.
 *
 * **Nenhum dado de meio de pagamento atravessa daqui.** Não é só ausência de
 * cartão: a consulta nomeia as colunas que lê, então uma coluna nova em
 * `subscriptions` não começa a vazar para o componente de cliente por `SELECT *`.
 */
import { exigirEscopo, exigirPermissao, pode } from '../auth/rbac.ts';
import type { ChavePermissao } from '../auth/permissoes.ts';
import type { Banco } from '../db/driver.ts';
import { formatarReais } from '../dominio/dinheiro.ts';
import {
  eStatusAssinatura,
  formatarCompetencia,
  MESES_POR_PERIODICIDADE,
  ROTULO_STATUS_ASSINATURA,
  somarItens,
  type StatusAssinatura,
} from '../dominio/financeiro.ts';
import { dataBR } from '../dominio/formato.ts';
import {
  ePeriodicidadePagamento,
  ROTULO_CATEGORIA_ITEM,
  ROTULO_PERIODICIDADE,
  type PeriodicidadePagamento,
} from '../dominio/proposta.ts';
import { orgIdObrigatorio, type Contexto } from '../tenant/contexto.ts';

/** A rota da página. A navegação e os testes leem daqui. */
export const ROTA_PAGAMENTOS_CENTRAL = '/central/pagamentos';

/** A chave de leitura desta superfície, tipada como nas irmãs da Central. */
export const PERMISSAO_LEITURA_PAGAMENTOS: ChavePermissao = 'financeiro.ler';

/**
 * Teto de contratações lidas de uma vez. Não é paginação: é rede contra
 * empresa com dezenas de contratos, para a página não crescer sem limite.
 * Hoje o normal é uma.
 */
export const LIMITE_CONTRATACOES = 20;

/** Um item da contratação, já formatado para a tela. */
export type ItemDaContratacao = {
  descricao: string;
  detalhe: string | null;
  categoria: string;
  quantidade: number;
  valor: string;
  /** `true` quando o item é desconto, para a tela dizer que ele abate. */
  abate: boolean;
};

export type Contratacao = {
  assinaturaId: string;
  status: StatusAssinatura;
  statusRotulo: string;
  /** `true` enquanto a cobrança ainda não começou (estado `PENDENTE`). */
  aindaNaoCobra: boolean;
  mensalidade: string;
  periodicidade: PeriodicidadePagamento;
  periodicidadeRotulo: string;
  /** O que cada ciclo cobra, quando o ciclo não é mensal. */
  valorDoCiclo: string | null;
  diaVencimento: number;
  inicioEm: string;
  fimEm: string | null;
  proximaCompetencia: string | null;
  /**
   * Os itens que **compõem** a mensalidade — a mensalidade base, os módulos, as
   * integrações e os descontos, todos os de recorrência mensal.
   *
   * São todos, e não só os "adicionais": `valor_mensal_centavos` é a soma de
   * todos eles (ver `derivacao.ts`), e listar só uma parte ao lado do total
   * convida a somar duas vezes — foi o defeito que a revisão da 5.3 mediu, com
   * a tela sugerindo R$ 2.858,00 onde a cobrança é de R$ 2.679,00.
   */
  itensDaMensalidade: ItemDaContratacao[];
  /** Itens de cobrança única (implantação, integração, serviço). */
  itensUnicos: ItemDaContratacao[];
  totalUnico: string | null;
  contratoId: string;
  numeroVersao: number | null;
};

export type MinhaContratacao = {
  /** As cobranças vivas da empresa, da mais recente para a mais antiga. */
  contratacoes: Contratacao[];
  /**
   * A soma das mensalidades, quando há mais de uma cobrança viva.
   *
   * Duas contratações vivas na mesma empresa são possíveis — o esquema limita
   * uma por **contrato**, não por empresa —, e mostrar só a primeira esconderia
   * dinheiro que o cliente paga (achado da revisão da 5.3).
   */
  totalMensal: string | null;
};

type LinhaItem = {
  categoria: string;
  recorrencia: string;
  descricao: string;
  detalhe: string | null;
  quantidade: number;
  valor_unitario_centavos: number;
};

function paraTela(linha: LinhaItem): ItemDaContratacao {
  const total = linha.quantidade * linha.valor_unitario_centavos;
  const rotulo =
    linha.categoria in ROTULO_CATEGORIA_ITEM
      ? ROTULO_CATEGORIA_ITEM[linha.categoria as keyof typeof ROTULO_CATEGORIA_ITEM]
      : linha.categoria;
  return {
    descricao: linha.descricao,
    detalhe: linha.detalhe,
    categoria: rotulo,
    quantidade: linha.quantidade,
    // Desconto é negativo no banco; na tela ele aparece pelo valor absoluto,
    // com a palavra "abate" ao lado — "-R$ 200,00" em uma coluna de valores
    // positivos se lê como erro de digitação.
    valor: formatarReais(Math.abs(total)),
    abate: total < 0,
  };
}

/**
 * As cobranças vigentes da empresa da sessão.
 *
 * Devolve lista vazia — e não um erro — quando não há assinatura: cadastro
 * enviado, contrato em formalização e implantação em andamento são estados
 * legítimos em que não existe cobrança, e a tela os explica.
 *
 * **Todas as cobranças vivas, não a mais recente.** O esquema limita uma
 * assinatura viva por contrato, e nada impede dois contratos ativos na mesma
 * empresa (produto e serviço, por exemplo). Mostrar só a primeira esconderia
 * mensalidade que o cliente paga — defeito medido na revisão da 5.3.
 */
export function minhaContratacao(db: Banco, ctx: Contexto): MinhaContratacao {
  exigirEscopo(ctx, 'CLIENTE');
  exigirPermissao(ctx, PERMISSAO_LEITURA_PAGAMENTOS);
  const organizacao = orgIdObrigatorio(ctx);

  const assinaturas = db.query<{
    id: string;
    contrato_id: string;
    contrato_versao_id: string;
    status: string;
    periodicidade: string;
    dia_vencimento: number;
    valor_mensal_centavos: number;
    inicio_em: string;
    fim_em: string | null;
    proxima_competencia: string | null;
  }>(
    `SELECT id, contrato_id, contrato_versao_id, status, periodicidade, dia_vencimento,
            valor_mensal_centavos, inicio_em, fim_em, proxima_competencia
       FROM subscriptions
      WHERE organization_id = ?
        AND status NOT IN ('CANCELADA', 'ENCERRADA')
      ORDER BY criado_em DESC
      LIMIT ?`,
    [organizacao, LIMITE_CONTRATACOES],
  );
  if (assinaturas.length === 0) return { contratacoes: [], totalMensal: null };

  const contratacoes = assinaturas.map((assinatura): Contratacao => {
    // Status e periodicidade fora do catálogo não são normalizados em
    // silêncio: a tela diria um estado que não é o do banco.
    if (!eStatusAssinatura(assinatura.status)) {
      throw new Error(`status de assinatura fora do catálogo: ${assinatura.status}`);
    }
    if (!ePeriodicidadePagamento(assinatura.periodicidade)) {
      throw new Error(`periodicidade fora do catálogo: ${assinatura.periodicidade}`);
    }

    // Os itens vêm da versão de proposta congelada que originou a versão de
    // contrato desta assinatura — o mesmo caminho da derivação, e com o filtro
    // por empresa em cada passo.
    const versao = db.one<{ numero: number; proposta_versao_id: string }>(
      `SELECT numero, proposta_versao_id
         FROM contrato_versoes
        WHERE id = ? AND organization_id = ?`,
      [assinatura.contrato_versao_id, organizacao],
    );

    const itens = versao
      ? db.query<LinhaItem>(
          `SELECT categoria, recorrencia, descricao, detalhe, quantidade, valor_unitario_centavos
             FROM proposta_itens
            WHERE versao_id = ? AND organization_id = ?
            ORDER BY ordem`,
          [versao.proposta_versao_id, organizacao],
        )
      : [];

    // **Todos** os itens mensais compõem a mensalidade, a base inclusive:
    // `valor_mensal_centavos` é a soma deles. Listar só os "adicionais" ao lado
    // do total fazia a tela pedir uma soma que já estava feita.
    const mensais = itens.filter((item) => item.recorrencia === 'MENSAL');
    const unicos = itens.filter((item) => item.recorrencia === 'UNICA');

    const mesesDoCiclo = MESES_POR_PERIODICIDADE[assinatura.periodicidade];

    return {
      assinaturaId: assinatura.id,
      status: assinatura.status,
      statusRotulo: ROTULO_STATUS_ASSINATURA[assinatura.status],
      aindaNaoCobra: assinatura.status === 'PENDENTE',
      mensalidade: formatarReais(assinatura.valor_mensal_centavos),
      periodicidade: assinatura.periodicidade,
      periodicidadeRotulo: ROTULO_PERIODICIDADE[assinatura.periodicidade],
      valorDoCiclo:
        mesesDoCiclo === 1
          ? null
          : formatarReais(assinatura.valor_mensal_centavos * mesesDoCiclo),
      diaVencimento: assinatura.dia_vencimento,
      inicioEm: dataBR(assinatura.inicio_em),
      fimEm: assinatura.fim_em ? dataBR(assinatura.fim_em) : null,
      proximaCompetencia: assinatura.proxima_competencia
        ? formatarCompetencia(assinatura.proxima_competencia)
        : null,
      itensDaMensalidade: mensais.map(paraTela),
      itensUnicos: unicos.map(paraTela),
      totalUnico:
        unicos.length === 0
          ? null
          : formatarReais(
              somarItens(
                unicos.map((item) => ({
                  quantidade: item.quantidade,
                  valorUnitarioCentavos: item.valor_unitario_centavos,
                })),
              ),
            ),
      contratoId: assinatura.contrato_id,
      numeroVersao: versao?.numero ?? null,
    };
  });

  return {
    contratacoes,
    // Só quando há mais de uma: com uma só, o total seria o mesmo número duas
    // vezes na tela, e dois números iguais com rótulos diferentes confundem.
    totalMensal:
      contratacoes.length > 1
        ? formatarReais(
            assinaturas.reduce((total, linha) => total + linha.valor_mensal_centavos, 0),
          )
        : null,
  };
}

/** `true` quando o perfil da sessão abre esta página. A navegação usa isto. */
export function podeVerPagamentos(ctx: Contexto): boolean {
  return pode(ctx, PERMISSAO_LEITURA_PAGAMENTOS);
}
