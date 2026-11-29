/**
 * Indicadores de carteira do dashboard executivo (seção 6.1; tarefa 7.1).
 *
 * ---------------------------------------------------------------------------
 * Nenhum número fabricado
 * ---------------------------------------------------------------------------
 * Tudo aqui é contagem ou soma de linha que existe no banco. Não há meta,
 * projeção, valor de exemplo nem média inventada para preencher cartão: onde
 * não há dado, o número é zero ou `null`, e a tela diz isso com palavras. É a
 * exigência literal da tarefa 7.1 e da seção 14.
 *
 * ---------------------------------------------------------------------------
 * Quem é "cliente" nesta conta
 * ---------------------------------------------------------------------------
 * Empresa **promovida** (`cliente_desde IS NOT NULL`) e não excluída — o mesmo
 * universo de `lib/clientes/carteira.ts`. Quem só preencheu o cadastro é
 * interessado, vive na fila do CRM e não entra na carteira; contá-lo aqui
 * responderia "quantos clientes temos" com quem nunca fechou nada.
 *
 * Os cinco estados são os de `lib/dominio/cliente-status.ts`, que é o mapa
 * único (D-006). "Em análise" da seção 6.1 é `PROSPECT`, e "cancelados" é
 * `ENCERRADO`: a seção 6.1 usa nomes de conversa, e a correspondência está no
 * rótulo que a tela mostra, não num segundo vocabulário de estado aqui.
 *
 * ---------------------------------------------------------------------------
 * Guarda própria em toda função exportada
 * ---------------------------------------------------------------------------
 * Toda leitura chama `exigirLeituraExecutiva`, e nenhuma confia na guarda de
 * quem chama (D-250). O dashboard é leitura da carteira inteira da Flex, então
 * a guarda é escopo `FLEX` + `relatorio.ler`: ela não existe para usuário de
 * empresa, e por isso não há recorte por `organization_id` a oferecer — o
 * escopo `FLEX` é o filtro, e `exigirEscopo` recusa qualquer sessão de cliente
 * antes de a consulta existir.
 *
 * O ticket médio é dado financeiro e tem guarda a mais (`financeiro.ler`):
 * quem não a tem recebe o bloco indisponível com o motivo, e não um zero que
 * mentiria sobre a receita.
 */
import type { Banco } from '../db/driver.ts';
import type { Contexto } from '../tenant/contexto.ts';
import { exigirEscopo, exigirPermissao, pode } from '../auth/rbac.ts';
import {
  STATUS_CLIENTE,
  rotuloInternoCliente,
  type StatusCliente,
} from '../dominio/cliente-status.ts';
import { STATUS_ASSINATURA_QUE_COBRA } from '../dominio/financeiro.ts';
import { dataDoDia } from '../dominio/formato.ts';

/** Leitura do dashboard executivo. */
export const PERMISSAO_LEITURA_EXECUTIVA = 'relatorio.ler';
/** Leitura dos números de dinheiro dentro dele. */
export const PERMISSAO_LEITURA_FINANCEIRA = 'financeiro.ler';

export function exigirLeituraExecutiva(ctx: Contexto): void {
  exigirEscopo(ctx, 'FLEX');
  exigirPermissao(ctx, PERMISSAO_LEITURA_EXECUTIVA);
}

/** Bloco que depende de permissão: ou tem conteúdo, ou tem o motivo de não ter. */
export type BlocoExecutivo<T> =
  | { disponivel: true; valor: T }
  | { disponivel: false; motivo: string };

// ---------------------------------------------------------------------------
// Composição da carteira
// ---------------------------------------------------------------------------

export type LinhaEstadoCarteira = {
  estado: StatusCliente;
  rotulo: string;
  /** Nome que a seção 6.1 dá a este estado. */
  rotuloExecutivo: string;
  clientes: number;
  /** Fração de 0 a 1 sobre o total da carteira. Zero quando a carteira é vazia. */
  participacao: number;
};

/**
 * Como a seção 6.1 chama cada estado. Mapa de apresentação, não um segundo
 * vocabulário: a chave é o estado canônico, e nada no sistema decide nada a
 * partir deste texto.
 */
const ROTULO_EXECUTIVO: Record<StatusCliente, string> = {
  PROSPECT: 'Em análise',
  EM_IMPLANTACAO: 'Em implantação',
  ATIVO: 'Ativos',
  SUSPENSO: 'Suspensos',
  ENCERRADO: 'Cancelados',
};

/**
 * Quantos clientes em cada estado, sempre com as cinco linhas.
 *
 * As cinco aparecem mesmo valendo zero: a ausência de suspenso é uma
 * informação, e uma tabela que esconde a linha vazia faz a pessoa não saber se
 * o estado não tem ninguém ou se o sistema não o conhece.
 */
export function carteiraPorEstado(db: Banco, ctx: Contexto): LinhaEstadoCarteira[] {
  exigirLeituraExecutiva(ctx);

  const linhas = db.query<{ status: string; total: number }>(
    `SELECT status, COUNT(*) AS total
       FROM organizations
      WHERE cliente_desde IS NOT NULL AND excluido_em IS NULL
      GROUP BY status`,
  );

  const contagem = new Map<string, number>(linhas.map((l) => [l.status, l.total]));
  const total = linhas.reduce((soma, l) => soma + l.total, 0);

  return STATUS_CLIENTE.map((estado) => {
    const clientes = contagem.get(estado) ?? 0;
    return {
      estado,
      rotulo: rotuloInternoCliente(estado),
      rotuloExecutivo: ROTULO_EXECUTIVO[estado],
      clientes,
      participacao: total === 0 ? 0 : clientes / total,
    };
  });
}

// ---------------------------------------------------------------------------
// Evolução mensal: entradas, saídas e churn
// ---------------------------------------------------------------------------

export type LinhaMesCarteira = {
  /** Competência em AAAA-MM. */
  mes: string;
  /** Clientes promovidos no mês (`organizations.cliente_desde`). */
  entradas: number;
  /** Clientes que foram a ENCERRADO no mês (transição registrada). */
  saidas: number;
  /** entradas - saídas. */
  saldo: number;
  /** Clientes não encerrados no primeiro dia do mês. Base do churn. */
  baseInicial: number;
  /**
   * saídas / baseInicial, ou `null` quando a base é zero — divisão por zero
   * não é 0 %, e "0 % de churn" sem cliente nenhum é número fabricado.
   */
  churn: number | null;
};

/** Doze meses é o recorte do dashboard: um ano fechado, sem filtro a escolher. */
export const MESES_DA_EVOLUCAO = 12;

/**
 * Série mensal da carteira, do mês mais antigo ao mês de referência.
 *
 * A saída vem de `organization_status_transicoes` (quem foi a `ENCERRADO`) e
 * não de `organizations.status`, porque a coluna guarda só o estado de hoje:
 * quem encerrou em março e voltou em agosto conta uma saída em março, e a
 * coluna teria perdido esse fato.
 *
 * A base inicial do mês é contada do mesmo jeito, para trás: entrou antes do
 * mês e, na última transição anterior a ele, não estava em `ENCERRADO`.
 *
 * ---------------------------------------------------------------------------
 * O mês é o de Brasília, nunca o de UTC
 * ---------------------------------------------------------------------------
 * `cliente_desde` e `ocorrido_em` são instantes gravados em UTC, e às 21h de
 * Brasília o UTC já virou o dia seguinte. Contado em UTC, o cliente promovido
 * na noite do dia 30 cairia no mês seguinte para sempre — e a ficha dele,
 * formatada por `dataBR`, mostraria o mês anterior. Daí a competência sair de
 * `COMPETENCIA_BR` no SQL e de `dataDoDia` no JavaScript, a mesma regra de
 * `lib/dominio/formato.ts` e de `lib/crm/funil.ts`.
 */
export function evolucaoDaCarteira(
  db: Banco,
  ctx: Contexto,
  referencia: Date,
  meses = MESES_DA_EVOLUCAO,
): LinhaMesCarteira[] {
  exigirLeituraExecutiva(ctx);

  const total = Math.max(1, Math.min(36, Math.trunc(meses)));
  const serie: LinhaMesCarteira[] = [];

  for (let atras = total - 1; atras >= 0; atras -= 1) {
    const mes = competenciaAtras(referencia, atras);

    const entradas =
      db.one<{ total: number }>(
        `SELECT COUNT(*) AS total
           FROM organizations
          WHERE excluido_em IS NULL
            AND cliente_desde IS NOT NULL
            AND ${COMPETENCIA_BR('cliente_desde')} = ?`,
        [mes],
      )?.total ?? 0;

    const saidas =
      db.one<{ total: number }>(
        `SELECT COUNT(DISTINCT t.organization_id) AS total
           FROM organization_status_transicoes t
           JOIN organizations o
             ON o.id = t.organization_id
            AND o.excluido_em IS NULL
            AND o.cliente_desde IS NOT NULL
          WHERE t.para = 'ENCERRADO'
            AND ${COMPETENCIA_BR('t.ocorrido_em')} = ?`,
        [mes],
      )?.total ?? 0;

    const baseInicial =
      db.one<{ total: number }>(
        `SELECT COUNT(*) AS total
           FROM organizations o
          WHERE o.excluido_em IS NULL
            AND o.cliente_desde IS NOT NULL
            AND ${COMPETENCIA_BR('o.cliente_desde')} < ?
            AND COALESCE((
                  SELECT u.para
                    FROM organization_status_transicoes u
                   WHERE u.organization_id = o.id
                     AND ${COMPETENCIA_BR('u.ocorrido_em')} < ?
                   ORDER BY u.ocorrido_em DESC, u.id DESC
                   LIMIT 1), '') <> 'ENCERRADO'`,
        [mes, mes],
      )?.total ?? 0;

    serie.push({
      mes,
      entradas,
      saidas,
      saldo: entradas - saidas,
      baseInicial,
      churn: baseInicial === 0 ? null : saidas / baseInicial,
    });
  }

  return serie;
}

/**
 * A competência AAAA-MM de uma coluna de data, no fuso de Brasília.
 *
 * O `CASE` existe porque a coluna guarda duas formas: a escrita de produção
 * grava instante (`agora.toISOString()`), e há data civil de dez caracteres em
 * massa antiga e de desenvolvimento. Deslocar a data civil em três horas a
 * jogaria para o dia anterior, então só o instante é deslocado.
 */
function COMPETENCIA_BR(coluna: string): string {
  return `strftime('%Y-%m', ${coluna}, CASE WHEN length(${coluna}) > 10 THEN '-3 hours' ELSE '+0 hours' END)`;
}

/** A competência AAAA-MM que está `atras` meses antes da referência, em Brasília. */
function competenciaAtras(referencia: Date, atras: number): string {
  const partes = dataDoDia(referencia).split('-');
  const ano = Number(partes[0]);
  const mes = Number(partes[1]);
  return new Date(Date.UTC(ano, mes - 1 - atras, 1)).toISOString().slice(0, 7);
}

// ---------------------------------------------------------------------------
// Ticket médio
// ---------------------------------------------------------------------------

export type TicketMedio = {
  /** Assinaturas que cobram hoje (ATIVA ou EM_ATRASO). */
  assinaturas: number;
  /** Soma das mensalidades, em centavos. */
  somaMensalCentavos: number;
  /** Média por assinatura, em centavos, arredondada. `null` sem assinatura. */
  medioCentavos: number | null;
};

/**
 * Ticket médio mensal da carteira: a média da mensalidade contratada entre as
 * assinaturas que cobram hoje.
 *
 * Só `ATIVA` e `EM_ATRASO` entram, porque são os dois estados em que a
 * assinatura gera fatura (ver o CHECK de `subscriptions` em `021`). Pendente,
 * suspensa, cancelada e encerrada não cobram, e incluí-las diluiria o ticket
 * com contrato que não fatura.
 *
 * `valor_mensal_centavos` já é mensal por definição da coluna, qualquer que
 * seja a periodicidade de emissão — não há normalização a fazer aqui, e fazer
 * uma seria inventar número.
 */
export function ticketMedioDaCarteira(db: Banco, ctx: Contexto): BlocoExecutivo<TicketMedio> {
  exigirLeituraExecutiva(ctx);

  if (!pode(ctx, PERMISSAO_LEITURA_FINANCEIRA)) {
    return {
      disponivel: false,
      motivo: 'O ticket médio é dado financeiro, e o seu perfil não tem acesso a ele.',
    };
  }

  // O mesmo universo do resto da tela: assinatura de empresa que não é cliente
  // (ou que foi excluída logicamente) não é ticket **da carteira**. Sem o
  // `JOIN`, a tela do estado vazio dizia "a carteira está vazia" ao lado de um
  // ticket médio em reais.
  const marcadores = STATUS_ASSINATURA_QUE_COBRA.map(() => '?').join(', ');
  const linha = db.one<{ total: number; soma: number | null }>(
    `SELECT COUNT(*) AS total, SUM(s.valor_mensal_centavos) AS soma
       FROM subscriptions s
       JOIN organizations o
         ON o.id = s.organization_id
        AND o.excluido_em IS NULL
        AND o.cliente_desde IS NOT NULL
      WHERE s.status IN (${marcadores})`,
    [...STATUS_ASSINATURA_QUE_COBRA],
  );

  const assinaturas = linha?.total ?? 0;
  const somaMensalCentavos = linha?.soma ?? 0;

  return {
    disponivel: true,
    valor: {
      assinaturas,
      somaMensalCentavos,
      medioCentavos: assinaturas === 0 ? null : Math.round(somaMensalCentavos / assinaturas),
    },
  };
}

// ---------------------------------------------------------------------------
// A visão inteira, em uma leitura
// ---------------------------------------------------------------------------

export type VisaoCarteira = {
  /** Data de referência dos números, em AAAA-MM-DD. */
  referencia: string;
  estados: LinhaEstadoCarteira[];
  /** Total de clientes na carteira (soma das cinco linhas). */
  clientes: number;
  /** Clientes em estado que não é `ENCERRADO`: a carteira viva. */
  vivos: number;
  evolucao: LinhaMesCarteira[];
  /** Entradas, saídas e churn do mês de referência. */
  novosNoMes: number;
  saidasNoMes: number;
  churnNoMes: number | null;
  /** Entradas e saídas dos doze meses da série. */
  novosNoPeriodo: number;
  saidasNoPeriodo: number;
  ticket: BlocoExecutivo<TicketMedio>;
};

export function visaoDaCarteira(db: Banco, ctx: Contexto, referencia: Date): VisaoCarteira {
  exigirLeituraExecutiva(ctx);

  const estados = carteiraPorEstado(db, ctx);
  const evolucao = evolucaoDaCarteira(db, ctx, referencia);
  const mes = evolucao[evolucao.length - 1];

  return {
    referencia: dataDoDia(referencia),
    estados,
    clientes: estados.reduce((soma, l) => soma + l.clientes, 0),
    vivos: estados.reduce((soma, l) => (l.estado === 'ENCERRADO' ? soma : soma + l.clientes), 0),
    evolucao,
    novosNoMes: mes?.entradas ?? 0,
    saidasNoMes: mes?.saidas ?? 0,
    churnNoMes: mes?.churn ?? null,
    novosNoPeriodo: evolucao.reduce((soma, l) => soma + l.entradas, 0),
    saidasNoPeriodo: evolucao.reduce((soma, l) => soma + l.saidas, 0),
    ticket: ticketMedioDaCarteira(db, ctx),
  };
}
