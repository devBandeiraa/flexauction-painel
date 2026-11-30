/**
 * SLA do chamado: política por prioridade e por contrato, e o prazo calculado
 * no servidor (seção 6.8, segundo item; tarefa 6.13).
 *
 * ---------------------------------------------------------------------------
 * "Se definido" é a metade importante da frase
 * ---------------------------------------------------------------------------
 * A seção 6.8 pede "SLA por prioridade/contrato, **se definido**". Então há
 * dois jeitos legítimos de não haver prazo, e os dois aparecem na tela com
 * palavras em vez de número:
 *
 *  1. a Flex ainda não classificou o chamado (`tickets.prioridade` nula) — sem
 *     prioridade efetiva não existe política aplicável;
 *  2. não há política para aquela prioridade, nem padrão nem do contrato.
 *
 * Nos dois casos a resposta é `{ definido: false }` com o motivo. Nunca um
 * prazo inventado a partir da prioridade **sugerida** pelo cliente: ela é o que
 * ele pediu, não o que a Flex assumiu, e tratá-la como compromisso é prometer
 * em nome de quem não prometeu.
 *
 * ---------------------------------------------------------------------------
 * Qual política vale
 * ---------------------------------------------------------------------------
 * A da empresa, quando existe; a padrão da Flex, quando não. `sla_politicas`
 * tem `organization_id` anulável, e nulo quer dizer "vale para todas" — então
 * a resolução é "override do contrato primeiro, padrão depois", e não o recorte
 * por empresa de sempre (é a ressalva escrita em `TABELAS_MULTI_TENANT`).
 *
 * ---------------------------------------------------------------------------
 * O prazo conta da abertura, sem pausa
 * ---------------------------------------------------------------------------
 * `primeira_resposta_minutos` e `resolucao_minutos` são contados **da
 * abertura**, em minutos corridos — é o que a tarefa pede, e é o único cálculo
 * que esta base consegue fazer sem mentir: o quanto um chamado passou
 * `AGUARDANDO_CLIENTE` não está gravado em lugar nenhum, e descontar um tempo
 * que não foi medido daria um prazo com cara de exato e conteúdo inventado.
 * Quando a pausa importar, ela vira coluna e migração próprias (D-B42).
 *
 * O cálculo (`slaDoChamado`) é função pura, e por isso tem teste direto, sem
 * sessão. A **leitura** da política não é pura e não é livre: `tabelaDeSla`
 * confere escopo e permissão por conta própria e recorta por empresa (D-250,
 * D-252), em vez de confiar na guarda de quem a chama.
 */
import { exigirEscopo, exigirPermissao } from '../auth/rbac.ts';
import type { Banco } from '../db/driver.ts';
import { dataHoraBR } from '../dominio/formato.ts';
import type { Contexto } from '../tenant/contexto.ts';
import { ROTULO_PRIORIDADE, type PrioridadeTicket, type StatusTicket } from './estados.ts';

// ---------------------------------------------------------------------------
// Política
// ---------------------------------------------------------------------------

export type PoliticaSla = {
  id: string;
  /** Nulo na política padrão da Flex. */
  organizationId: string | null;
  prioridade: PrioridadeTicket;
  primeiraRespostaMinutos: number;
  resolucaoMinutos: number;
  /** `true` quando a linha é override do contrato daquela empresa. */
  doContrato: boolean;
};

/** A linha de `sla_politicas` como o banco a devolve. */
export type LinhaPolitica = {
  id: string;
  organization_id: string | null;
  prioridade: string;
  primeira_resposta_minutos: number;
  resolucao_minutos: number;
};

/**
 * As colunas que `converterPolitica` espera, na forma do `SELECT`.
 *
 * Exportada junto do conversor porque as duas pontas andam juntas: quem lê a
 * tabela por outro `WHERE` (a rodada de automações, que varre todas as
 * empresas sem sessão) reusa a lista em vez de repetir os nomes. Coluna nova
 * entra aqui uma vez, e não em cada consulta.
 *
 * Interpolada em SQL, e por isso é constante de módulo: nunca recebe entrada
 * de usuário. Parâmetro de consulta entra por `?`, como os ids abaixo.
 */
export const COLUNAS_POLITICA_SLA =
  'id, organization_id, prioridade, primeira_resposta_minutos, resolucao_minutos';

/**
 * Linha do banco → política. Exportada para haver um conversor só (D-B78).
 *
 * `organization_id` nulo é a política padrão da Flex, e é isso que
 * `doContrato` responde. Uma cópia deste `if` em outro módulo é a que
 * envelhece sozinha e passa a dizer que a política padrão é override de
 * contrato.
 */
export function converterPolitica(linha: LinhaPolitica): PoliticaSla {
  const organizationId = linha.organization_id === null ? null : String(linha.organization_id);
  return {
    id: String(linha.id),
    organizationId,
    prioridade: String(linha.prioridade) as PrioridadeTicket,
    primeiraRespostaMinutos: Number(linha.primeira_resposta_minutos),
    resolucaoMinutos: Number(linha.resolucao_minutos),
    doContrato: organizationId !== null,
  };
}

/**
 * As políticas que valem para um conjunto de empresas, indexadas em memória.
 *
 * O índice é `empresa|prioridade`, com a empresa vazia na política padrão da
 * Flex. Uma consulta só para a página inteira: a fila calcula o SLA de cem
 * chamados sem cem idas ao banco.
 */
export class TabelaDeSla {
  private readonly porChave = new Map<string, PoliticaSla>();

  constructor(politicas: readonly PoliticaSla[]) {
    for (const politica of politicas) {
      this.porChave.set(`${politica.organizationId ?? ''}|${politica.prioridade}`, politica);
    }
  }

  /** A política que vale: override do contrato primeiro, padrão depois. */
  aplicavel(organizationId: string, prioridade: PrioridadeTicket): PoliticaSla | null {
    return (
      this.porChave.get(`${organizationId}|${prioridade}`) ??
      this.porChave.get(`|${prioridade}`) ??
      null
    );
  }
}

/**
 * Lê as políticas que valem para as empresas pedidas (D-250, D-252).
 *
 * Guarda própria — escopo `FLEX` e `suporte.ler` —, e não emprestada de quem
 * chama: a função é exportada, e guarda emprestada é a que some quando aparece
 * o segundo chamador.
 *
 * O `WHERE` é a ressalva escrita em `TABELAS_MULTI_TENANT`:
 * `organization_id IS NULL` (a política padrão da Flex, que não é dado de
 * cliente) **ou** uma das empresas do recorte, cada id por `?`. Ler a tabela
 * inteira traria o prazo contratado de empresas fora da página — nenhuma
 * tela mostra isso hoje, e é justamente por isso que o filtro precisa estar
 * aqui e não na tela.
 */
export function tabelaDeSla(
  db: Banco,
  ctx: Contexto,
  organizacoes: readonly string[],
): TabelaDeSla {
  exigirEscopo(ctx, 'FLEX');
  exigirPermissao(ctx, 'suporte.ler');

  const ids = [...new Set(organizacoes)];
  const marcas = ids.map(() => '?').join(', ');
  const onde = ids.length === 0 ? 'organization_id IS NULL' : `organization_id IS NULL OR organization_id IN (${marcas})`;

  const linhas = db.query<LinhaPolitica>(
    `SELECT ${COLUNAS_POLITICA_SLA}
       FROM sla_politicas
      WHERE ${onde}`,
    ids,
  );
  return new TabelaDeSla(linhas.map(converterPolitica));
}

// ---------------------------------------------------------------------------
// Cálculo
// ---------------------------------------------------------------------------

export const SITUACOES_SLA = ['CUMPRIDO', 'DENTRO', 'PROXIMO', 'ESTOURADO'] as const;
export type SituacaoSla = (typeof SITUACOES_SLA)[number];

export const ROTULO_SITUACAO_SLA: Record<SituacaoSla, string> = {
  CUMPRIDO: 'No prazo',
  DENTRO: 'Dentro do prazo',
  PROXIMO: 'Próximo do limite',
  ESTOURADO: 'Prazo estourado',
};

/**
 * A partir de quando um prazo é "próximo do limite".
 *
 * Fração do prazo, e não um número fixo de minutos: 30 minutos restantes são
 * folga num prazo de 24 horas e emergência num prazo de 1 hora. Um quarto da
 * janela dá aviso com tempo de agir nas quatro prioridades.
 */
const FRACAO_DE_ALERTA = 0.25;

export type MarcoSla = {
  /** Prazo em ISO, como o servidor o calculou. */
  prazoEm: string;
  /** O mesmo prazo em texto de Brasília, para a tela. */
  prazoTexto: string;
  situacao: SituacaoSla;
  /** Minutos que faltam. Negativo no prazo estourado. Nulo no já cumprido. */
  restanteMinutos: number | null;
  /** Quando o marco já aconteceu: data e hora em que aconteceu. */
  cumpridoEm: string | null;
  /** A frase da tela: "faltam 2 h 10 min", "estourou há 35 min", "respondido". */
  frase: string;
};

export type SlaDoChamado =
  | { definido: false; motivo: string; situacao: null }
  | {
      definido: true;
      politica: PoliticaSla;
      primeiraResposta: MarcoSla;
      resolucao: MarcoSla;
      /** A pior das duas situações: é por ela que a fila ordena e etiqueta. */
      situacao: SituacaoSla;
    };

export const MOTIVO_SEM_PRIORIDADE =
  'SLA não definido: a prioridade deste chamado ainda não foi classificada.';

export function motivoSemPolitica(prioridade: PrioridadeTicket): string {
  return `SLA não definido: não há política de prazo para a prioridade ${ROTULO_PRIORIDADE[
    prioridade
  ].toLowerCase()}.`;
}

const MS_POR_MINUTO = 60_000;

/** "2 h 10 min", "45 min", "3 d 4 h". Minutos inteiros, sem arredondar para zero. */
export function duracaoLegivel(minutosBrutos: number): string {
  const minutos = Math.max(0, Math.round(minutosBrutos));
  if (minutos < 60) return `${minutos} min`;

  const horas = Math.floor(minutos / 60);
  if (horas < 24) {
    const resto = minutos % 60;
    return resto === 0 ? `${horas} h` : `${horas} h ${resto} min`;
  }

  const dias = Math.floor(horas / 24);
  const restoHoras = horas % 24;
  return restoHoras === 0 ? `${dias} d` : `${dias} d ${restoHoras} h`;
}

function marco(
  abertoEmIso: string,
  minutos: number,
  cumpridoEmIso: string | null,
  agora: Date,
): MarcoSla {
  const prazo = new Date(new Date(abertoEmIso).getTime() + minutos * MS_POR_MINUTO);
  const prazoEm = prazo.toISOString();
  const prazoTexto = dataHoraBR(prazoEm);

  if (cumpridoEmIso !== null) {
    const atraso = (new Date(cumpridoEmIso).getTime() - prazo.getTime()) / MS_POR_MINUTO;
    const dentro = atraso <= 0;
    return {
      prazoEm,
      prazoTexto,
      // Cumprido fora do prazo continua estourado: o prazo foi perdido, e a
      // tela que dissesse "no prazo" apagaria o fato que a conversa com o
      // cliente vai cobrar.
      situacao: dentro ? 'CUMPRIDO' : 'ESTOURADO',
      restanteMinutos: null,
      cumpridoEm: dataHoraBR(cumpridoEmIso),
      frase: dentro
        ? `cumprido em ${dataHoraBR(cumpridoEmIso)}`
        : `cumprido ${duracaoLegivel(atraso)} depois do prazo`,
    };
  }

  const restante = (prazo.getTime() - agora.getTime()) / MS_POR_MINUTO;
  const situacao: SituacaoSla =
    restante < 0 ? 'ESTOURADO' : restante <= minutos * FRACAO_DE_ALERTA ? 'PROXIMO' : 'DENTRO';

  return {
    prazoEm,
    prazoTexto,
    situacao,
    restanteMinutos: Math.round(restante),
    cumpridoEm: null,
    frase:
      restante < 0
        ? `estourou há ${duracaoLegivel(-restante)}`
        : `faltam ${duracaoLegivel(restante)}`,
  };
}

const GRAVIDADE: Record<SituacaoSla, number> = {
  CUMPRIDO: 0,
  DENTRO: 1,
  PROXIMO: 2,
  ESTOURADO: 3,
};

export function piorSituacao(a: SituacaoSla, b: SituacaoSla): SituacaoSla {
  return GRAVIDADE[a] >= GRAVIDADE[b] ? a : b;
}

export type EntradaSla = {
  organizationId: string;
  abertoEm: string;
  /** Prioridade **efetiva**. Nula enquanto a Flex não classifica. */
  prioridade: PrioridadeTicket | null;
  status: StatusTicket;
  primeiraRespostaEm: string | null;
  fechadoEm: string | null;
};

/**
 * O SLA de um chamado, calculado no servidor.
 *
 * Chamado encerrado sem data de fechamento não existe (o CHECK da migração o
 * impede), mas se existisse o relógio de resolução dele correria para sempre —
 * então `RESOLVIDO`/`FECHADO` sem `fechado_em` usa a hora do cálculo como
 * marco, em vez de acusar prazo estourado por falta de dado.
 */
export function slaDoChamado(
  entrada: EntradaSla,
  tabela: TabelaDeSla,
  agora: Date = new Date(),
): SlaDoChamado {
  if (entrada.prioridade === null) {
    return { definido: false, motivo: MOTIVO_SEM_PRIORIDADE, situacao: null };
  }

  const politica = tabela.aplicavel(entrada.organizationId, entrada.prioridade);
  if (politica === null) {
    return { definido: false, motivo: motivoSemPolitica(entrada.prioridade), situacao: null };
  }

  const encerradoEm =
    entrada.fechadoEm ??
    (entrada.status === 'RESOLVIDO' || entrada.status === 'FECHADO' ? agora.toISOString() : null);

  const primeiraResposta = marco(
    entrada.abertoEm,
    politica.primeiraRespostaMinutos,
    entrada.primeiraRespostaEm,
    agora,
  );
  const resolucao = marco(entrada.abertoEm, politica.resolucaoMinutos, encerradoEm, agora);

  return {
    definido: true,
    politica,
    primeiraResposta,
    resolucao,
    situacao: piorSituacao(primeiraResposta.situacao, resolucao.situacao),
  };
}
