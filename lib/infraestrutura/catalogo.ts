/**
 * O catálogo de upgrade e a simulação, do lado do banco (seção 5.6; tarefa 6.7).
 *
 * ---------------------------------------------------------------------------
 * Guarda e recorte
 * ---------------------------------------------------------------------------
 * Guarda própria em cada função, não herdada de quem chama (D-250):
 * `infra.ler` é exigida aqui dentro, antes de qualquer consulta.
 *
 * O catálogo em si **não** tem empresa: é a oferta da Flex, igual para toda a
 * carteira (ver `027_catalogo_upgrade.sql`), então não há `organization_id` a
 * filtrar e nenhum dado de um cliente pode sair por esta porta. O que é por
 * empresa — o modelo de responsabilidade financeira e o ciclo de cobrança —
 * entra pela única porta que decide de quem são os dados da requisição
 * (`escopoDeDados`, D-252): o usuário da empresa só alcança a própria
 * organização, e o usuário da Flex tem de dizer de qual empresa fala.
 *
 * A simulação não escreve nada e não muda estado nenhum: é estimativa. Pedir,
 * aprovar e aceitar é `solicitacoes.ts` (tarefa 6.8), e é lá que entra a trilha.
 */
import { exigirPermissao } from '../auth/rbac.ts';
import { ePeriodicidadePagamento } from '../dominio/proposta.ts';
import type { ChavePermissao } from '../auth/permissoes.ts';
import type { Banco } from '../db/driver.ts';
import { escopoDeDados, type Contexto } from '../tenant/contexto.ts';
import { eResponsabilidadeFinanceira, type ResponsabilidadeFinanceira } from './inventario-tipos.ts';
import { exigirCobrancaPelaFlex } from './responsabilidade-tipos.ts';
import {
  eCategoriaUpgrade,
  simularUpgrade,
  type CicloVigente,
  type OpcaoDeUpgrade,
  type Simulacao,
} from './catalogo-tipos.ts';

/** A chave que o catálogo exige. Mesma da leitura da infraestrutura. */
export const PERMISSAO_CATALOGO: ChavePermissao = 'infra.ler';

/** Simulação pedida para empresa sem infraestrutura registrada. */
export class SemConfiguracaoError extends Error {
  constructor() {
    super('Esta empresa ainda não tem infraestrutura registrada para expandir.');
    this.name = 'SemConfiguracaoError';
  }
}

/** Opção pedida que não existe, não está ativa, ou veio com código estragado. */
export class OpcaoDesconhecidaError extends Error {
  readonly codigo: string;

  constructor(codigo: string) {
    super('Esta opção de expansão não está disponível no catálogo.');
    this.name = 'OpcaoDesconhecidaError';
    this.codigo = codigo;
  }
}

type LinhaOpcao = {
  id: string;
  codigo: string;
  nome: string;
  descricao: string;
  categoria: string;
  unidade: string;
  quantidade_incremento: number;
  quantidade_maxima: number;
  preco_mensal_centavos: number | null;
  preco_unico_centavos: number | null;
  risco_indisponibilidade: number;
  observacao_tecnica: string | null;
};

const COLUNAS_OPCAO = `id, codigo, nome, descricao, categoria, unidade,
         quantidade_incremento, quantidade_maxima, preco_mensal_centavos,
         preco_unico_centavos, risco_indisponibilidade, observacao_tecnica`;

function deLinha(l: LinhaOpcao): OpcaoDeUpgrade {
  if (!eCategoriaUpgrade(l.categoria)) {
    throw new Error(`Categoria de upgrade desconhecida no banco: ${String(l.categoria)}`);
  }
  return {
    id: l.id,
    codigo: l.codigo,
    nome: l.nome,
    descricao: l.descricao,
    categoria: l.categoria,
    unidade: l.unidade,
    quantidadeIncremento: Number(l.quantidade_incremento),
    quantidadeMaxima: Number(l.quantidade_maxima),
    precoMensalCentavos:
      l.preco_mensal_centavos === null ? null : Number(l.preco_mensal_centavos),
    precoUnicoCentavos: l.preco_unico_centavos === null ? null : Number(l.preco_unico_centavos),
    riscoIndisponibilidade: Number(l.risco_indisponibilidade) === 1,
    observacaoTecnica: l.observacao_tecnica,
  };
}

/** As opções ativas, na ordem de apresentação do catálogo. */
export function catalogoDeUpgrade(db: Banco, ctx: Contexto): OpcaoDeUpgrade[] {
  exigirPermissao(ctx, PERMISSAO_CATALOGO);
  return db
    .query<LinhaOpcao>(
      `SELECT ${COLUNAS_OPCAO}
         FROM upgrade_opcoes
        WHERE ativo = 1
        ORDER BY ordem ASC, nome COLLATE NOCASE ASC`,
    )
    .map(deLinha);
}

/** Uma opção ativa pelo código, ou erro. Não devolve opção desativada. */
export function opcaoPorCodigo(db: Banco, ctx: Contexto, codigo: string): OpcaoDeUpgrade {
  exigirPermissao(ctx, PERMISSAO_CATALOGO);
  const linha = db.one<LinhaOpcao>(
    `SELECT ${COLUNAS_OPCAO} FROM upgrade_opcoes WHERE codigo = ? AND ativo = 1`,
    [codigo],
  );
  if (!linha) throw new OpcaoDesconhecidaError(codigo);
  return deLinha(linha);
}

/**
 * O modelo de responsabilidade da configuração vigente da empresa.
 *
 * `null` quando a empresa não tem infraestrutura registrada: sem configuração
 * não há o que expandir, e a tela diz isso em vez de simular sobre o nada.
 */
export function modeloVigente(
  db: Banco,
  ctx: Contexto,
  organizacao?: string | null,
): ResponsabilidadeFinanceira | null {
  exigirPermissao(ctx, PERMISSAO_CATALOGO);
  const organizationId = escopoDeDados(ctx, organizacao);
  const linha = db.one<{ responsabilidade_financeira: string }>(
    `SELECT responsabilidade_financeira
       FROM infrastructures
      WHERE organization_id = ? AND vigencia_fim IS NULL AND excluido_em IS NULL`,
    [organizationId],
  );
  if (!linha) return null;
  if (!eResponsabilidadeFinanceira(linha.responsabilidade_financeira)) {
    throw new Error(
      `Responsabilidade financeira desconhecida no banco: ${String(linha.responsabilidade_financeira)}`,
    );
  }
  return linha.responsabilidade_financeira;
}

/**
 * O ciclo de cobrança que vale hoje para a empresa, ou `null`.
 *
 * Só assinatura que **cobra** entra (`ATIVA` ou `EM_ATRASO`): assinatura
 * pendente, suspensa, cancelada ou encerrada não tem ciclo em que ratear, e
 * usar a mensalidade dela como base daria um "de R$ X para R$ Y" sobre um
 * valor que ninguém está pagando.
 *
 * **Todas as vivas, não a mais recente** (D-374). O esquema limita uma
 * assinatura viva por *contrato*, não por empresa, e dois contratos vivos na
 * mesma empresa são caso real — foi o defeito medido na revisão da 5.3 e
 * corrigido em `lib/central/pagamentos.ts`. Então a mensalidade de hoje é a
 * **soma** das vivas, e o ciclo em que se rateia é o mensal, se houver algum:
 * uma anual ao lado de uma mensal não apaga o mês em curso.
 */
export function cicloVigente(
  db: Banco,
  ctx: Contexto,
  organizacao?: string | null,
): CicloVigente | null {
  exigirPermissao(ctx, PERMISSAO_CATALOGO);
  const organizationId = escopoDeDados(ctx, organizacao);
  const linhas = db.query<{
    periodicidade: string;
    dia_vencimento: number;
    valor_mensal_centavos: number;
  }>(
    `SELECT periodicidade, dia_vencimento, valor_mensal_centavos
       FROM subscriptions
      WHERE organization_id = ?
        AND status IN ('ATIVA', 'EM_ATRASO')
      ORDER BY criado_em ASC`,
    [organizationId],
  );
  if (linhas.length === 0) return null;
  for (const linha of linhas) {
    if (!ePeriodicidadePagamento(linha.periodicidade)) {
      throw new Error(`Periodicidade desconhecida no banco: ${String(linha.periodicidade)}`);
    }
  }
  // A mais antiga mensal manda no rateio: é dela o mês em curso. Sem nenhuma
  // mensal, a primeira viva responde, e a simulação dirá que o ciclo não é
  // mensal em vez de ratear um mês que não existe.
  const governante = linhas.find((l) => l.periodicidade === 'MENSAL') ?? linhas[0]!;
  const soma = linhas.reduce((total, l) => total + Number(l.valor_mensal_centavos), 0);
  return {
    periodicidade: governante.periodicidade as CicloVigente['periodicidade'],
    diaVencimento: Number(governante.dia_vencimento),
    valorMensalCentavos: soma,
  };
}

/**
 * A simulação de uma opção para uma empresa, calculada **no servidor**.
 *
 * A ordem das três perguntas é a ordem em que elas podem recusar: a permissão
 * primeiro, então de quem são os dados, então se a Flex pode falar de dinheiro
 * nesta infraestrutura. A guarda de cobrança (`exigirCobrancaPelaFlex`) só é
 * atravessada no caminho em que há valor a calcular; no modelo
 * `CLIENTE_DIRETO` a simulação devolve a resposta sem valor, que é o que a
 * seção 5.6 manda a Central mostrar.
 */
export function simularParaEmpresa(
  db: Banco,
  ctx: Contexto,
  entrada: {
    codigo: string;
    unidades: number;
    /** Data civil `AAAA-MM-DD` em que a mudança passaria a valer. */
    efetivacao: string;
    /** Só a Flex informa; cliente que informar outra empresa é recusado. */
    organizacao?: string | null;
  },
): Simulacao {
  exigirPermissao(ctx, PERMISSAO_CATALOGO);
  const organizationId = escopoDeDados(ctx, entrada.organizacao);
  const opcao = opcaoPorCodigo(db, ctx, entrada.codigo);
  const modelo = modeloVigente(db, ctx, organizationId);
  if (modelo === null) {
    throw new SemConfiguracaoError();
  }
  const ciclo = modelo === 'FATURADO_FLEX' ? cicloVigente(db, ctx, organizationId) : null;

  const simulacao = simularUpgrade({
    opcao,
    unidades: entrada.unidades,
    modelo,
    ciclo,
    efetivacao: entrada.efetivacao,
  });

  // Rede de segurança: se um caminho futuro produzir valor onde a Flex não
  // fatura, a porta da tarefa 6.2 derruba a requisição em vez de a tela
  // mostrar uma cobrança que não existe.
  if (simulacao.tipo === 'CALCULADA') exigirCobrancaPelaFlex(modelo);

  return simulacao;
}
