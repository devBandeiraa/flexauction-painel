/**
 * Indicadores de operação do dashboard executivo (seção 6.1; tarefa 7.3).
 *
 * ---------------------------------------------------------------------------
 * Nenhum número fabricado
 * ---------------------------------------------------------------------------
 * Como na carteira e na receita: tudo aqui é contagem de linha que existe no
 * banco. Não há meta, projeção nem valor de exemplo. Onde não há dado, o
 * número é zero ou `null` e a tela diz isso com palavras (seção 14).
 *
 * ---------------------------------------------------------------------------
 * Qual é o universo da operação
 * ---------------------------------------------------------------------------
 * Empresa **não excluída**, promovida ou não (D-397). É de propósito mais largo
 * que a carteira: chamado aberto por interessado, ambiente provisionado antes
 * da promoção e contrato assinado na véspera são trabalho real da equipe hoje,
 * e esconder qualquer um deles faria a tela dizer "nada em aberto" com a fila
 * cheia. Empresa apagada logicamente sai de tudo.
 *
 * ---------------------------------------------------------------------------
 * Guarda própria, e um bloco por permissão
 * ---------------------------------------------------------------------------
 * Toda função exportada chama `exigirLeituraExecutiva` e nenhuma confia na
 * guarda de quem chama (D-250): escopo `FLEX` + `relatorio.ler`, igual ao resto
 * do dashboard. Cada um dos três blocos pede a **mesma permissão que a tela de
 * origem do dado** pede — contrato (`contrato.ler`), chamados (`suporte.ler`),
 * infraestrutura (`infra.ler`) — e quem não a tem recebe o motivo, não um zero
 * que mentiria sobre a operação. É o desenho que o ticket médio já usa com
 * `financeiro.ler` em `carteira.ts`.
 *
 * Nenhuma consulta daqui lê dado pessoal: contagem, código de contrato, nome
 * fantasia da empresa e estado de ambiente. Nada de CPF, documento ou
 * representante.
 */
import type { Banco } from '../db/driver.ts';
import type { Contexto } from '../tenant/contexto.ts';
import { pode } from '../auth/rbac.ts';
import { dataDoDia, localDeBrasilia } from '../dominio/formato.ts';
import {
  ROTULO_PRIORIDADE,
  ROTULO_STATUS_INTERNO as ROTULO_STATUS_TICKET,
  STATUS_ENCERRADOS,
  type PrioridadeTicket,
  type StatusTicket,
} from '../suporte/estados.ts';
import { tabelaDeSla, slaDoChamado, type SituacaoSla } from '../suporte/sla.ts';
import {
  ROTULO_SEVERIDADE,
  SEVERIDADE_INCIDENTE,
  type SeveridadeIncidente,
} from '../infraestrutura/historico-tipos.ts';
import {
  ROTULO_STATUS_AMBIENTE,
  STATUS_AMBIENTE,
  type StatusAmbiente,
} from '../infraestrutura/inventario-tipos.ts';
import { SQL_ESTADOS_DEPLOY_ABERTOS } from '../releases/estados.ts';
import {
  PERMISSAO_LEITURA_EXECUTIVA,
  exigirLeituraExecutiva,
  type BlocoExecutivo,
} from './carteira.ts';

export { PERMISSAO_LEITURA_EXECUTIVA };

/** Permissões que cada bloco da operação pede, além da executiva. */
export const PERMISSAO_CONTRATO = 'contrato.ler';
export const PERMISSAO_SUPORTE = 'suporte.ler';
export const PERMISSAO_INFRA = 'infra.ler';

/** Janela de "próximo do vencimento", em dias corridos. */
export const JANELA_VENCIMENTO_DIAS = 90;
/** Quantos contratos a vencer a tela nomeia. O resto fica na contagem. */
export const CONTRATOS_NOMEADOS = 8;
/** Teto de chamados abertos agregados de uma vez (o SLA é por chamado). */
export const TETO_CHAMADOS = 500;
/** Teto de ambientes agregados de uma vez. */
export const TETO_AMBIENTES = 500;

const MOTIVO_SEM_CONTRATO =
  'Os contratos a vencer vêm da área de contratos, e o seu perfil não tem acesso a ela.';
const MOTIVO_SEM_SUPORTE =
  'Os números de chamados vêm do suporte, e o seu perfil não tem acesso à fila.';
const MOTIVO_SEM_INFRA =
  'Incidentes, ambientes e atualizações vêm de infraestrutura, e o seu perfil não tem acesso a ela.';

// ---------------------------------------------------------------------------
// Datas civis
// ---------------------------------------------------------------------------

/**
 * Dias corridos entre duas datas civis `AAAA-MM-DD`, sem fuso no meio.
 *
 * `vigencia_fim_em` é data civil, e subtrair instantes daria 89 ou 91 dias
 * conforme a hora do dia em que a página é aberta — o contrato entraria e
 * sairia da faixa de 90 dias ao longo da tarde.
 */
export function diasEntreDatas(de: string, para: string): number | null {
  const a = emUtc(de);
  const b = emUtc(para);
  if (a === null || b === null) return null;
  return Math.round((b - a) / 86_400_000);
}

function emUtc(data: string): number | null {
  const partes = /^(\d{4})-(\d{2})-(\d{2})$/.exec(data);
  if (!partes) return null;
  const ano = Number(partes[1]);
  const mes = Number(partes[2]);
  const dia = Number(partes[3]);
  if (mes < 1 || mes > 12 || dia < 1 || dia > 31) return null;
  return Date.UTC(ano, mes - 1, dia);
}

/** Primeiro dia do mês da referência, em AAAA-MM-DD. */
function inicioDoMes(referencia: Date): string {
  return `${dataDoDia(referencia).slice(0, 7)}-01`;
}

/**
 * O dia civil `AAAA-MM-DD` de uma coluna de data, **no fuso de Brasília**.
 *
 * As colunas de instante são gravadas em UTC (`agora.toISOString()`) e as datas
 * de referência daqui saem de `dataDoDia`, que formata em `America/Sao_Paulo`.
 * Comparar os dois lados crus contaria todo evento das 21h às 23h59 de Brasília
 * no dia — e no mês — seguinte. O `CASE` é o mesmo de `COMPETENCIA_BR` em
 * `carteira.ts`: coluna que já é data civil de dez caracteres não se desloca,
 * senão ela voltaria um dia.
 */
function DIA_BR(coluna: string): string {
  return `date(${coluna}, CASE WHEN length(${coluna}) > 10 THEN '-3 hours' ELSE '+0 hours' END)`;
}

/** A referência menos N dias, em AAAA-MM-DD. */
function diasAtras(referencia: Date, dias: number): string {
  return dataDoDia(new Date(referencia.getTime() - dias * 86_400_000));
}

/** A referência mais N dias, em AAAA-MM-DD. */
function diasAFrente(referencia: Date, dias: number): string {
  return dataDoDia(new Date(referencia.getTime() + dias * 86_400_000));
}

// ---------------------------------------------------------------------------
// Contratos próximos do vencimento e renovações
// ---------------------------------------------------------------------------

/** As três faixas em que a tela separa o que vence. */
export const FAIXAS_VENCIMENTO = [
  { chave: 'ATE_30', rotulo: 'Em até 30 dias', ate: 30 },
  { chave: 'DE_31_A_60', rotulo: 'Entre 31 e 60 dias', ate: 60 },
  { chave: 'DE_61_A_90', rotulo: 'Entre 61 e 90 dias', ate: 90 },
] as const;

export type ChaveFaixaVencimento = (typeof FAIXAS_VENCIMENTO)[number]['chave'];

export type LinhaFaixaVencimento = {
  chave: ChaveFaixaVencimento;
  rotulo: string;
  contratos: number;
};

export type ContratoAVencer = {
  contratoId: string;
  codigo: string;
  titulo: string;
  organizationId: string;
  empresa: string;
  fimEm: string;
  /** Dias corridos da referência até o fim da vigência. Negativo já venceu. */
  diasRestantes: number | null;
};

export type ContratosDaOperacao = {
  /** Contratos `ATIVO` de empresa viva. */
  ativos: number;
  /** Ativos com fim de vigência dentro da janela de 90 dias. */
  aVencer: number;
  faixas: LinhaFaixaVencimento[];
  /** Ativos cujo fim de vigência já passou: o estado pede ação, não é previsão. */
  vencidosAindaAtivos: number;
  /** Ativos sem data de fim: não vencem sozinhos e não entram em faixa. */
  semFimDeVigencia: number;
  /** Os que vencem primeiro, nomeados. Inclui os já vencidos e ainda ativos. */
  proximos: ContratoAVencer[];
  /** Quantos a mais existem além dos nomeados. */
  proximosOcultos: number;
  /** Versões de renovação congeladas no mês da referência e nos 365 dias. */
  renovacoesNoMes: number;
  renovacoesNoAno: number;
  /** Contratos que já tiveram ao menos uma renovação registrada. */
  contratosRenovados: number;
};

export function contratosDaOperacao(
  db: Banco,
  ctx: Contexto,
  referencia: Date,
): BlocoExecutivo<ContratosDaOperacao> {
  exigirLeituraExecutiva(ctx);
  if (!pode(ctx, PERMISSAO_CONTRATO)) {
    return { disponivel: false, motivo: MOTIVO_SEM_CONTRATO };
  }

  const hoje = dataDoDia(referencia);
  const limite = diasAFrente(referencia, JANELA_VENCIMENTO_DIAS);

  const totais = db.one<{
    ativos: number;
    sem_fim: number;
    vencidos: number;
    a_vencer: number;
  }>(
    `SELECT COUNT(*) AS ativos,
            SUM(CASE WHEN c.vigencia_fim_em IS NULL THEN 1 ELSE 0 END) AS sem_fim,
            SUM(CASE WHEN c.vigencia_fim_em IS NOT NULL AND c.vigencia_fim_em < ? THEN 1 ELSE 0 END)
              AS vencidos,
            SUM(CASE WHEN c.vigencia_fim_em >= ? AND c.vigencia_fim_em <= ? THEN 1 ELSE 0 END)
              AS a_vencer
       FROM contratos c
       JOIN organizations o ON o.id = c.organization_id AND o.excluido_em IS NULL
      WHERE c.status = 'ATIVO' AND c.excluido_em IS NULL`,
    [hoje, hoje, limite],
  );

  const porFaixa = db.query<{ dias: number; total: number }>(
    `SELECT CAST(julianday(c.vigencia_fim_em) - julianday(?) AS INTEGER) AS dias,
            COUNT(*) AS total
       FROM contratos c
       JOIN organizations o ON o.id = c.organization_id AND o.excluido_em IS NULL
      WHERE c.status = 'ATIVO'
        AND c.excluido_em IS NULL
        AND c.vigencia_fim_em >= ?
        AND c.vigencia_fim_em <= ?
      GROUP BY dias`,
    [hoje, hoje, limite],
  );

  const faixas: LinhaFaixaVencimento[] = FAIXAS_VENCIMENTO.map((faixa, indice) => {
    const anterior = FAIXAS_VENCIMENTO[indice - 1];
    const piso = anterior === undefined ? 0 : anterior.ate + 1;
    const contratos = porFaixa
      .filter((l) => l.dias >= piso && l.dias <= faixa.ate)
      .reduce((soma, l) => soma + l.total, 0);
    return { chave: faixa.chave, rotulo: faixa.rotulo, contratos };
  });

  const nomeados = db.query<{
    id: string;
    codigo: string;
    titulo: string;
    organization_id: string;
    empresa: string;
    vigencia_fim_em: string;
  }>(
    `SELECT c.id, c.codigo, c.titulo, c.organization_id,
            COALESCE(o.nome_fantasia, o.razao_social) AS empresa,
            c.vigencia_fim_em
       FROM contratos c
       JOIN organizations o ON o.id = c.organization_id AND o.excluido_em IS NULL
      WHERE c.status = 'ATIVO'
        AND c.excluido_em IS NULL
        AND c.vigencia_fim_em IS NOT NULL
        AND c.vigencia_fim_em <= ?
      ORDER BY c.vigencia_fim_em ASC, c.codigo ASC
      LIMIT ?`,
    [limite, CONTRATOS_NOMEADOS],
  );

  // Quantos entram na lista ao todo, e não quantas linhas a página trouxe:
  // contar `LIMIT + 1` diria "mais 1" com cem contratos esperando, e a tela
  // escreve esse número como fato.
  const candidatos = db.one<{ total: number }>(
    `SELECT COUNT(*) AS total
       FROM contratos c
       JOIN organizations o ON o.id = c.organization_id AND o.excluido_em IS NULL
      WHERE c.status = 'ATIVO'
        AND c.excluido_em IS NULL
        AND c.vigencia_fim_em IS NOT NULL
        AND c.vigencia_fim_em <= ?`,
    [limite],
  );

  const renovacoes = db.one<{ no_mes: number; no_ano: number; contratos: number }>(
    `SELECT SUM(CASE WHEN ${DIA_BR('v.congelada_em')} >= ? THEN 1 ELSE 0 END) AS no_mes,
            SUM(CASE WHEN ${DIA_BR('v.congelada_em')} >= ? THEN 1 ELSE 0 END) AS no_ano,
            COUNT(DISTINCT CASE WHEN ${DIA_BR('v.congelada_em')} >= ? THEN v.contrato_id END)
              AS contratos
       FROM contrato_versoes v
       JOIN contratos c ON c.id = v.contrato_id AND c.excluido_em IS NULL
       JOIN organizations o ON o.id = c.organization_id AND o.excluido_em IS NULL
      WHERE v.tipo = 'RENOVACAO' AND v.congelada_em IS NOT NULL`,
    [inicioDoMes(referencia), diasAtras(referencia, 365), diasAtras(referencia, 365)],
  );

  return {
    disponivel: true,
    valor: {
      ativos: totais?.ativos ?? 0,
      aVencer: totais?.a_vencer ?? 0,
      faixas,
      vencidosAindaAtivos: totais?.vencidos ?? 0,
      semFimDeVigencia: totais?.sem_fim ?? 0,
      proximos: nomeados.map((l) => ({
        contratoId: l.id,
        codigo: l.codigo,
        titulo: l.titulo,
        organizationId: l.organization_id,
        empresa: l.empresa,
        fimEm: l.vigencia_fim_em,
        diasRestantes: diasEntreDatas(hoje, l.vigencia_fim_em),
      })),
      proximosOcultos: Math.max(0, (candidatos?.total ?? 0) - nomeados.length),
      renovacoesNoMes: renovacoes?.no_mes ?? 0,
      renovacoesNoAno: renovacoes?.no_ano ?? 0,
      contratosRenovados: renovacoes?.contratos ?? 0,
    },
  };
}

// ---------------------------------------------------------------------------
// Chamados abertos
// ---------------------------------------------------------------------------

export type LinhaStatusChamado = { status: StatusTicket; rotulo: string; chamados: number };
export type LinhaPrioridadeChamado = {
  prioridade: PrioridadeTicket | null;
  rotulo: string;
  chamados: number;
};

export type ChamadosDaOperacao = {
  /** Chamados que não estão `RESOLVIDO` nem `FECHADO`. */
  abertos: number;
  porStatus: LinhaStatusChamado[];
  porPrioridade: LinhaPrioridadeChamado[];
  /** Abertos sem prioridade classificada: não têm SLA até alguém classificar. */
  semClassificacao: number;
  /** Abertos sem responsável atribuído. */
  semResponsavel: number;
  /** Abertos que ainda não receberam a primeira resposta pública. */
  semPrimeiraResposta: number;
  /** Situação de SLA dos abertos, pela pior das duas pontas de cada chamado. */
  slaEstourado: number;
  slaProximo: number;
  slaSemDefinicao: number;
  /** Dias corridos desde a abertura do mais antigo em aberto. */
  diasDoMaisAntigo: number | null;
  /** Encerrados no mês da referência. */
  encerradosNoMes: number;
  /** Verdadeiro quando o recorte bateu no teto e as contagens são parciais. */
  truncada: boolean;
};

export function chamadosDaOperacao(
  db: Banco,
  ctx: Contexto,
  referencia: Date,
): BlocoExecutivo<ChamadosDaOperacao> {
  exigirLeituraExecutiva(ctx);
  if (!pode(ctx, PERMISSAO_SUPORTE)) {
    return { disponivel: false, motivo: MOTIVO_SEM_SUPORTE };
  }

  const marcadores = STATUS_ENCERRADOS.map(() => '?').join(', ');
  const abertos = db.query<{
    id: string;
    organization_id: string;
    status: StatusTicket;
    prioridade: PrioridadeTicket | null;
    aberto_em: string;
    primeira_resposta_em: string | null;
    responsavel_user_id: string | null;
  }>(
    `SELECT t.id, t.organization_id, t.status, t.prioridade, t.aberto_em,
            t.primeira_resposta_em, t.responsavel_user_id
       FROM tickets t
       JOIN organizations o ON o.id = t.organization_id AND o.excluido_em IS NULL
      WHERE t.status NOT IN (${marcadores})
      ORDER BY t.aberto_em ASC
      LIMIT ?`,
    [...STATUS_ENCERRADOS, TETO_CHAMADOS + 1],
  );

  const truncada = abertos.length > TETO_CHAMADOS;
  const fila = truncada ? abertos.slice(0, TETO_CHAMADOS) : abertos;

  // A tabela de SLA é uma leitura só, com as políticas das empresas da fila
  // (mais a padrão da Flex). `tabelaDeSla` tem a própria guarda de
  // `suporte.ler`, que é a mesma que este bloco acabou de conferir.
  const tabela = tabelaDeSla(
    db,
    ctx,
    fila.map((t) => t.organization_id),
  );

  const contagemStatus = new Map<StatusTicket, number>();
  const contagemPrioridade = new Map<PrioridadeTicket | null, number>();
  const contagemSla = new Map<SituacaoSla | null, number>();
  let semResponsavel = 0;
  let semPrimeiraResposta = 0;

  for (const chamado of fila) {
    contagemStatus.set(chamado.status, (contagemStatus.get(chamado.status) ?? 0) + 1);
    contagemPrioridade.set(
      chamado.prioridade,
      (contagemPrioridade.get(chamado.prioridade) ?? 0) + 1,
    );
    if (chamado.responsavel_user_id === null) semResponsavel += 1;
    if (chamado.primeira_resposta_em === null) semPrimeiraResposta += 1;

    const sla = slaDoChamado(
      {
        organizationId: chamado.organization_id,
        abertoEm: chamado.aberto_em,
        prioridade: chamado.prioridade,
        status: chamado.status,
        primeiraRespostaEm: chamado.primeira_resposta_em,
        fechadoEm: null,
      },
      tabela,
      referencia,
    );
    contagemSla.set(sla.situacao, (contagemSla.get(sla.situacao) ?? 0) + 1);
  }

  const encerrados = db.one<{ total: number }>(
    `SELECT COUNT(*) AS total
       FROM tickets t
       JOIN organizations o ON o.id = t.organization_id AND o.excluido_em IS NULL
      WHERE t.status IN (${marcadores})
        AND t.fechado_em IS NOT NULL
        AND ${DIA_BR('t.fechado_em')} >= ?`,
    [...STATUS_ENCERRADOS, inicioDoMes(referencia)],
  );

  const maisAntigo = fila[0];

  return {
    disponivel: true,
    valor: {
      abertos: fila.length,
      porStatus: [...contagemStatus.entries()]
        .map(([status, chamados]) => ({
          status,
          rotulo: ROTULO_STATUS_TICKET[status],
          chamados,
        }))
        .sort((a, b) => b.chamados - a.chamados || a.rotulo.localeCompare(b.rotulo, 'pt-BR')),
      porPrioridade: [...contagemPrioridade.entries()]
        .map(([prioridade, chamados]) => ({
          prioridade,
          rotulo: prioridade === null ? 'Sem classificação' : ROTULO_PRIORIDADE[prioridade],
          chamados,
        }))
        .sort((a, b) => b.chamados - a.chamados || a.rotulo.localeCompare(b.rotulo, 'pt-BR')),
      semClassificacao: contagemPrioridade.get(null) ?? 0,
      semResponsavel,
      semPrimeiraResposta,
      slaEstourado: contagemSla.get('ESTOURADO') ?? 0,
      slaProximo: contagemSla.get('PROXIMO') ?? 0,
      slaSemDefinicao: contagemSla.get(null) ?? 0,
      diasDoMaisAntigo:
        maisAntigo === undefined
          ? null
          : // `aberto_em` é instante UTC e a referência é dia civil de
            // Brasília: sem converter, chamado aberto às 22h erraria um dia.
            diasEntreDatas(localDeBrasilia(maisAntigo.aberto_em).slice(0, 10), dataDoDia(referencia)),
      encerradosNoMes: encerrados?.total ?? 0,
      truncada,
    },
  };
}

// ---------------------------------------------------------------------------
// Infraestrutura: incidentes, ambientes e atualizações pendentes
// ---------------------------------------------------------------------------

export type LinhaSeveridadeIncidente = {
  severidade: SeveridadeIncidente;
  rotulo: string;
  incidentes: number;
};

export type LinhaStatusAmbiente = {
  estado: StatusAmbiente;
  rotulo: string;
  ambientes: number;
};

export type AmbienteDesatualizado = {
  environmentId: string;
  nome: string;
  organizationId: string;
  empresa: string;
  /** Versão instalada, ou `null` quando o ambiente nunca reportou uma. */
  versao: string | null;
};

export type InfraDaOperacao = {
  /** Incidentes em estado diferente de `RESOLVIDO`. */
  incidentesAbertos: number;
  incidentesPorSeveridade: LinhaSeveridadeIncidente[];
  /** Incidentes resolvidos no mês da referência. */
  incidentesResolvidosNoMes: number;
  /** Manutenções planejadas ou em andamento com indisponibilidade prevista. */
  manutencoesComParada: number;

  ambientes: number;
  ambientesPorEstado: LinhaStatusAmbiente[];
  /** `INDISPONIVEL`: fora do ar sem janela combinada. */
  ambientesIndisponiveis: number;
  /** Ambientes com algum serviço em `FALHA`, e com algum em `ALERTA`. */
  ambientesComFalha: number;
  ambientesComAlerta: number;
  /** Ambientes cujos quatro serviços estão em `SEM_DADO`. */
  ambientesSemTelemetria: number;

  /** Deployments `AGENDADO` ou `EXECUTANDO`. */
  atualizacoesEmAberto: number;
  /** Deployments `FALHOU` nos últimos 30 dias. */
  atualizacoesComFalha: number;
  /** Última versão publicada, ou `null` quando nenhuma foi. */
  ultimaVersaoPublicada: string | null;
  /** Ambientes vivos cuja versão instalada não é a última publicada. */
  ambientesDesatualizados: number;
  /** Ambientes vivos que nunca reportaram versão: não são "desatualizados". */
  ambientesSemVersao: number;
  desatualizados: AmbienteDesatualizado[];
  desatualizadosOcultos: number;

  truncada: boolean;
};

/** Estados de ambiente que não contam como parque vivo. */
const AMBIENTE_FORA_DO_PARQUE: readonly StatusAmbiente[] = ['DESATIVADO'];
/** Quantos ambientes desatualizados a tela nomeia. */
export const AMBIENTES_NOMEADOS = 6;

export function infraDaOperacao(
  db: Banco,
  ctx: Contexto,
  referencia: Date,
): BlocoExecutivo<InfraDaOperacao> {
  exigirLeituraExecutiva(ctx);
  if (!pode(ctx, PERMISSAO_INFRA)) {
    return { disponivel: false, motivo: MOTIVO_SEM_INFRA };
  }

  const incidentes = db.query<{ severidade: SeveridadeIncidente; total: number }>(
    `SELECT i.severidade, COUNT(*) AS total
       FROM incidentes i
       JOIN organizations o ON o.id = i.organization_id AND o.excluido_em IS NULL
      WHERE i.status <> 'RESOLVIDO' AND i.excluido_em IS NULL
      GROUP BY i.severidade`,
  );
  const porSeveridade = new Map(incidentes.map((l) => [l.severidade, l.total]));

  const resolvidos = db.one<{ total: number }>(
    `SELECT COUNT(*) AS total
       FROM incidentes i
       JOIN organizations o ON o.id = i.organization_id AND o.excluido_em IS NULL
      WHERE i.status = 'RESOLVIDO'
        AND i.excluido_em IS NULL
        AND i.resolvido_em IS NOT NULL
        AND ${DIA_BR('i.resolvido_em')} >= ?`,
    [inicioDoMes(referencia)],
  );

  const manutencoes = db.one<{ total: number }>(
    `SELECT COUNT(*) AS total
       FROM manutencoes m
       JOIN organizations o ON o.id = m.organization_id AND o.excluido_em IS NULL
      WHERE m.status IN ('PLANEJADA', 'EM_ANDAMENTO')
        AND m.indisponibilidade_prevista = 1
        AND m.excluido_em IS NULL`,
  );

  const ambientes = db.query<{
    id: string;
    nome: string;
    organization_id: string;
    empresa: string;
    status: StatusAmbiente;
    versao_sistema: string | null;
    status_aplicacao: string;
    status_banco: string;
    status_backup: string;
    status_monitoramento: string;
  }>(
    `SELECT e.id, e.nome, e.organization_id,
            COALESCE(o.nome_fantasia, o.razao_social) AS empresa,
            e.status, e.versao_sistema,
            e.status_aplicacao, e.status_banco, e.status_backup, e.status_monitoramento
       FROM environments e
       JOIN organizations o ON o.id = e.organization_id AND o.excluido_em IS NULL
      WHERE e.excluido_em IS NULL
      ORDER BY e.nome ASC, e.id ASC
      LIMIT ?`,
    [TETO_AMBIENTES + 1],
  );

  const truncada = ambientes.length > TETO_AMBIENTES;
  const parque = truncada ? ambientes.slice(0, TETO_AMBIENTES) : ambientes;

  const contagemEstado = new Map<StatusAmbiente, number>();
  let comFalha = 0;
  let comAlerta = 0;
  let semTelemetria = 0;

  for (const ambiente of parque) {
    contagemEstado.set(ambiente.status, (contagemEstado.get(ambiente.status) ?? 0) + 1);
    const servicos = [
      ambiente.status_aplicacao,
      ambiente.status_banco,
      ambiente.status_backup,
      ambiente.status_monitoramento,
    ];
    // Os dois contadores são inclusivos, como o tipo descreve: ambiente com
    // banco em falha e backup em alerta conta nos dois. Excluir um do outro
    // subcontaria o alerta justamente onde há mais problema.
    if (servicos.includes('FALHA')) comFalha += 1;
    if (servicos.includes('ALERTA')) comAlerta += 1;
    if (servicos.every((s) => s === 'SEM_DADO')) semTelemetria += 1;
  }

  const ultima = db.one<{ versao: string }>(
    `SELECT versao
       FROM releases
      WHERE publicado_em IS NOT NULL AND excluido_em IS NULL
      ORDER BY publicado_em DESC, versao DESC
      LIMIT 1`,
  );
  const ultimaVersaoPublicada = ultima?.versao ?? null;

  // "Desatualizado" só existe quando há uma versão publicada para comparar, e
  // ambiente sem versão reportada é dado que falta — não é atraso de
  // atualização. Os dois números aparecem separados por isso.
  const vivos = parque.filter((a) => !AMBIENTE_FORA_DO_PARQUE.includes(a.status));
  const semVersao = vivos.filter((a) => a.versao_sistema === null).length;
  const atrasados =
    ultimaVersaoPublicada === null
      ? []
      : vivos.filter((a) => a.versao_sistema !== null && a.versao_sistema !== ultimaVersaoPublicada);

  const emAberto = db.one<{ total: number }>(
    `SELECT COUNT(*) AS total
       FROM deployments d
       JOIN organizations o ON o.id = d.organization_id AND o.excluido_em IS NULL
      WHERE d.estado IN (${SQL_ESTADOS_DEPLOY_ABERTOS}) AND d.excluido_em IS NULL`,
  );

  const falhas = db.one<{ total: number }>(
    `SELECT COUNT(*) AS total
       FROM deployments d
       JOIN organizations o ON o.id = d.organization_id AND o.excluido_em IS NULL
      WHERE d.estado = 'FALHOU'
        AND d.excluido_em IS NULL
        AND d.falhou_em IS NOT NULL
        AND ${DIA_BR('d.falhou_em')} >= ?`,
    [diasAtras(referencia, 30)],
  );

  return {
    disponivel: true,
    valor: {
      incidentesAbertos: incidentes.reduce((soma, l) => soma + l.total, 0),
      incidentesPorSeveridade: SEVERIDADE_INCIDENTE.map((severidade) => ({
        severidade,
        rotulo: ROTULO_SEVERIDADE[severidade],
        incidentes: porSeveridade.get(severidade) ?? 0,
      })),
      incidentesResolvidosNoMes: resolvidos?.total ?? 0,
      manutencoesComParada: manutencoes?.total ?? 0,

      ambientes: parque.length,
      ambientesPorEstado: STATUS_AMBIENTE.map((estado) => ({
        estado,
        rotulo: ROTULO_STATUS_AMBIENTE[estado],
        ambientes: contagemEstado.get(estado) ?? 0,
      })),
      ambientesIndisponiveis: contagemEstado.get('INDISPONIVEL') ?? 0,
      ambientesComFalha: comFalha,
      ambientesComAlerta: comAlerta,
      ambientesSemTelemetria: semTelemetria,

      atualizacoesEmAberto: emAberto?.total ?? 0,
      atualizacoesComFalha: falhas?.total ?? 0,
      ultimaVersaoPublicada,
      ambientesDesatualizados: atrasados.length,
      ambientesSemVersao: semVersao,
      desatualizados: atrasados.slice(0, AMBIENTES_NOMEADOS).map((a) => ({
        environmentId: a.id,
        nome: a.nome,
        organizationId: a.organization_id,
        empresa: a.empresa,
        versao: a.versao_sistema,
      })),
      desatualizadosOcultos: Math.max(0, atrasados.length - AMBIENTES_NOMEADOS),
      truncada,
    },
  };
}

// ---------------------------------------------------------------------------
// A visão inteira, em uma leitura
// ---------------------------------------------------------------------------

export type VisaoOperacional = {
  /** Data de referência dos números, em AAAA-MM-DD. */
  referencia: string;
  contratos: BlocoExecutivo<ContratosDaOperacao>;
  chamados: BlocoExecutivo<ChamadosDaOperacao>;
  infra: BlocoExecutivo<InfraDaOperacao>;
};

export function visaoDaOperacao(db: Banco, ctx: Contexto, referencia: Date): VisaoOperacional {
  exigirLeituraExecutiva(ctx);

  return {
    referencia: dataDoDia(referencia),
    contratos: contratosDaOperacao(db, ctx, referencia),
    chamados: chamadosDaOperacao(db, ctx, referencia),
    infra: infraDaOperacao(db, ctx, referencia),
  };
}
