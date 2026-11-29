/**
 * O histórico de alterações, manutenções e incidentes (seções 6.7 e 6.8;
 * tarefa 6.10).
 *
 * ---------------------------------------------------------------------------
 * Uma leitura cruzada, pelo mesmo portão do inventário
 * ---------------------------------------------------------------------------
 * A pergunta desta tela é operacional e atravessa a carteira — "o que
 * aconteceu nos ambientes nos últimos dias, e onde ainda não acabou" —, então
 * ela segue o desenho do inventário (tarefa 6.1): `exigirAcessoDeInfraestrutura`
 * (escopo `FLEX` **antes** da permissão `infra.ler`, porque `infra.ler` é de
 * área `AMBAS` e um usuário de empresa também a tem), consulta crua com
 * travessia de organização só depois do porteiro, e guarda própria em cada
 * função exportada — nunca emprestada de quem chama (D-250, D-252).
 *
 * Nenhum valor da requisição entra no SQL por concatenação: estado, origem e
 * direção vêm de mapas fechados, todo o resto entra por `?`, e `%` e `_`
 * digitados na busca são escapados.
 *
 * ---------------------------------------------------------------------------
 * Três consultas, não um UNION
 * ---------------------------------------------------------------------------
 * As três origens têm colunas diferentes e nenhuma delas é subconjunto da
 * outra. Um `UNION ALL` com `NULL AS causa_raiz` em dois terços das colunas
 * ficaria ilegível e teria de ser refeito a cada campo novo. São três `SELECT`
 * pequenos, cada um com o seu recorte e o seu teto, juntados e ordenados em
 * JavaScript — a lista tem teto de `TETO_EVENTOS`, então a ordenação é sobre
 * algumas centenas de linhas, não sobre a tabela.
 *
 * ---------------------------------------------------------------------------
 * A escrita
 * ---------------------------------------------------------------------------
 * Registrar manutenção e incidente é ato da Flex (`infra.editar`, área
 * `PAINEL`), com a empresa **declarada** no formulário e conferida contra
 * `organizations`; quando o ambiente vem, ele tem de ser daquela empresa — id
 * de ambiente alheio na requisição é a troca de id que a seção 8 manda testar,
 * e a FK composta da migração `024` também a recusaria.
 *
 * Toda escrita e a sua trilha estão na mesma transação (`db.transacao`): se a
 * auditoria falhar, a linha não fica gravada sem autor.
 *
 * Toda linha que sai daqui é copiada campo a campo para objeto novo, já em
 * camelCase: `node:sqlite` devolve linha com protótipo `null` e o React recusa
 * o objeto na fronteira servidor/cliente (defeito D-111).
 */
import type { Banco } from '../db/driver.ts';
import {
  registrarAlteracao,
  registrarEvento,
  type Ator,
  type Origem,
} from '../auditoria.ts';
import { exigirEscopo, exigirPermissao, pode } from '../auth/rbac.ts';
import type { ChavePermissao } from '../auth/permissoes.ts';
import type { Contexto } from '../tenant/contexto.ts';
import { novoId } from '../dominio/id.ts';
import { reaisParaCentavos } from '../dominio/dinheiro.ts';
import { instanteDeBrasilia } from '../dominio/formato.ts';
import {
  ROTULO_STATUS_MUDANCA,
  eStatusMudanca,
  type StatusMudanca,
} from './solicitacoes-tipos.ts';
import {
  CAMPO_HISTORICO,
  LIMITE_TEXTO_LONGO,
  LIMITE_TITULO,
  ROTULO_SEVERIDADE,
  ROTULO_STATUS_INCIDENTE,
  ROTULO_STATUS_MANUTENCAO,
  eOrigemHistorico,
  eSeveridadeIncidente,
  eStatusIncidente,
  eStatusManutencao,
  podeMoverIncidente,
  podeMoverManutencao,
  requisitosDaResolucao,
  transicoesDoIncidente,
  transicoesDaManutencao,
  type EventoHistorico,
  type OrigemHistorico,
  type SeveridadeIncidente,
  type StatusIncidente,
  type StatusManutencao,
} from './historico-tipos.ts';

/** Quem lê o histórico, e quem o escreve. */
export const PERMISSAO_LEITURA_HISTORICO: ChavePermissao = 'infra.ler';
export const PERMISSAO_REGISTRO_HISTORICO: ChavePermissao = 'infra.editar';

/** Rota da tela. */
export const ROTA_HISTORICO = '/admin/infraestrutura/historico';

export const ENTIDADE_MANUTENCAO = 'infraestrutura_manutencao';
export const ENTIDADE_INCIDENTE = 'infraestrutura_incidente';

export const ACAO_AUDITORIA_HISTORICO = {
  manutencaoRegistrada: 'infraestrutura.manutencao.registrada',
  manutencaoEstado: 'infraestrutura.manutencao.estado.mudou',
  incidenteRegistrado: 'infraestrutura.incidente.registrado',
  incidenteEstado: 'infraestrutura.incidente.estado.mudou',
} as const;

/** Teto da linha do tempo, rede contra consulta sem fim. */
export const TETO_EVENTOS = 300;

/** Teto por origem, para que uma origem ruidosa não coma a lista inteira. */
const TETO_POR_ORIGEM = 200;

export type Escrita = { ator: Ator; origem: Origem };

export type MotivoRecusaHistorico =
  | 'campos'
  | 'empresa'
  | 'ambiente'
  | 'inexistente'
  | 'transicao'
  | 'requisitos';

export type ResultadoHistorico =
  | { ok: true; id: string }
  | {
      ok: false;
      motivo: MotivoRecusaHistorico;
      campos?: Partial<Record<string, string>>;
      frase?: string;
    };

// ---------------------------------------------------------------------------
// Porteiros
// ---------------------------------------------------------------------------

/** Leitura: equipe da Flex com `infra.ler`. Escopo antes da permissão. */
export function exigirLeituraDoHistorico(ctx: Contexto): void {
  exigirEscopo(ctx, 'FLEX');
  exigirPermissao(ctx, PERMISSAO_LEITURA_HISTORICO);
}

/** Escrita: equipe da Flex com `infra.editar`. */
export function exigirRegistroDoHistorico(ctx: Contexto): void {
  exigirEscopo(ctx, 'FLEX');
  exigirPermissao(ctx, PERMISSAO_REGISTRO_HISTORICO);
}

/** A mesma pergunta do porteiro, para a tela decidir o que oferecer. */
export function podeRegistrarHistorico(ctx: Contexto): boolean {
  return ctx.escopo === 'FLEX' && pode(ctx, PERMISSAO_REGISTRO_HISTORICO);
}

// ---------------------------------------------------------------------------
// Filtro e URL
// ---------------------------------------------------------------------------

/** Janelas de tempo oferecidas, em dias. `null` = desde o começo. */
export const PERIODOS = [7, 30, 90, 365] as const;

export type PeriodoHistorico = (typeof PERIODOS)[number] | null;

export const PERIODO_PADRAO: PeriodoHistorico = 90;

export type FiltroHistorico = {
  /** `null` = as três origens. */
  origem: OrigemHistorico | null;
  /** `''` = toda a carteira. */
  empresa: string;
  /** `null` = sem corte de data. */
  dias: PeriodoHistorico;
  /** Só o que ainda não terminou. */
  abertos: boolean;
  busca: string;
};

type ValorParametro = string | string[] | undefined;

function primeiro(valor: ValorParametro): string {
  if (Array.isArray(valor)) return valor[0] ?? '';
  return valor ?? '';
}

/**
 * Lê a URL e devolve filtro válido.
 *
 * Valor desconhecido cai no padrão em silêncio, como no inventário:
 * `?origem=INVENTADA` é link velho ou URL mexida à mão, não erro de tela.
 */
export function filtroDoHistorico(
  params: Record<string, ValorParametro> = {},
): FiltroHistorico {
  const origemBruta = primeiro(params.origem);
  const diasBrutos = primeiro(params.dias).trim();
  const dias: PeriodoHistorico =
    diasBrutos === 'tudo'
      ? null
      : ((PERIODOS as readonly number[]).includes(Number(diasBrutos))
          ? (Number(diasBrutos) as PeriodoHistorico)
          : PERIODO_PADRAO);

  return {
    origem: eOrigemHistorico(origemBruta) ? origemBruta : null,
    empresa: primeiro(params.empresa).trim().slice(0, 60),
    dias,
    abertos: primeiro(params.abertos) === '1',
    busca: primeiro(params.busca).trim().slice(0, 120),
  };
}

/** O filtro de volta para a URL, só com o que difere do padrão. */
export function urlDoHistorico(
  filtro: FiltroHistorico,
  caminho: string = ROTA_HISTORICO,
): string {
  const p = new URLSearchParams();
  if (filtro.origem) p.set('origem', filtro.origem);
  if (filtro.empresa) p.set('empresa', filtro.empresa);
  if (filtro.dias !== PERIODO_PADRAO) p.set('dias', filtro.dias === null ? 'tudo' : String(filtro.dias));
  if (filtro.abertos) p.set('abertos', '1');
  if (filtro.busca) p.set('busca', filtro.busca);
  const consulta = p.toString();
  return consulta ? `${caminho}?${consulta}` : caminho;
}

export function historicoSemRecorte(filtro: FiltroHistorico): boolean {
  return (
    filtro.origem === null &&
    filtro.empresa === '' &&
    filtro.busca === '' &&
    !filtro.abertos &&
    filtro.dias === PERIODO_PADRAO
  );
}

// ---------------------------------------------------------------------------
// Leitura
// ---------------------------------------------------------------------------

const ESCAPE_LIKE = String.raw`ESCAPE '\'`;

function escaparLike(termo: string): string {
  return termo.replace(/[\\%_]/g, (c) => `\\${c}`);
}

/** O instante do corte de período, em ISO, ou `null` quando não há corte. */
function desde(filtro: FiltroHistorico, agora: Date): string | null {
  if (filtro.dias === null) return null;
  return new Date(agora.getTime() - filtro.dias * 86_400_000).toISOString();
}

function rotuloDaEmpresa(razaoSocial: string, nomeFantasia: string | null): string {
  const fantasia = (nomeFantasia ?? '').trim();
  return fantasia === '' ? razaoSocial : `${razaoSocial} (${fantasia})`;
}

type LinhaManutencao = {
  id: string;
  organization_id: string;
  razao_social: string;
  nome_fantasia: string | null;
  environment_id: string | null;
  ambiente_nome: string | null;
  titulo: string;
  descricao: string | null;
  status: string;
  indisponibilidade_prevista: number;
  inicio_previsto: string;
  fim_previsto: string;
  inicio_real: string | null;
  fim_real: string | null;
  responsavel_nome: string | null;
};

type LinhaIncidente = {
  id: string;
  organization_id: string;
  razao_social: string;
  nome_fantasia: string | null;
  environment_id: string | null;
  ambiente_nome: string | null;
  titulo: string;
  severidade: string;
  status: string;
  detectado_em: string;
  resolvido_em: string | null;
  impacto: string | null;
  causa_raiz: string | null;
  resolucao: string | null;
  custo_centavos: number | null;
};

type LinhaAlteracao = {
  id: string;
  organization_id: string;
  razao_social: string;
  nome_fantasia: string | null;
  environment_id: string | null;
  ambiente_nome: string | null;
  tipo: string;
  escopo: string;
  status: string;
  solicitado_por_nome: string;
  solicitado_em: string;
  agendado_para: string | null;
  executado_em: string | null;
  concluido_em: string | null;
  motivo_recusa: string | null;
};

/** Condições comuns às três consultas: empresa, busca e data. */
function recorteComum(
  filtro: FiltroHistorico,
  agora: Date,
  colunaData: string,
  colunasBusca: readonly string[],
): { sql: string[]; parametros: (string | number)[] } {
  const sql: string[] = [];
  const parametros: (string | number)[] = [];

  if (filtro.empresa !== '') {
    sql.push('t.organization_id = ?');
    parametros.push(filtro.empresa);
  }

  const corte = desde(filtro, agora);
  if (corte !== null) {
    sql.push(`${colunaData} >= ?`);
    parametros.push(corte);
  }

  if (filtro.busca !== '') {
    const termo = `%${escaparLike(filtro.busca)}%`;
    const partes = [
      `o.razao_social LIKE ? ${ESCAPE_LIKE}`,
      `o.nome_fantasia LIKE ? ${ESCAPE_LIKE}`,
      ...colunasBusca.map((coluna) => `${coluna} LIKE ? ${ESCAPE_LIKE}`),
    ];
    parametros.push(termo, termo, ...colunasBusca.map(() => termo));
    sql.push(`(${partes.join(' OR ')})`);
  }

  return { sql, parametros };
}

function eventoDaManutencao(linha: LinhaManutencao): EventoHistorico {
  const status = eStatusManutencao(linha.status) ? linha.status : 'PLANEJADA';
  // A data do evento é a que de fato aconteceu, com o previsto como recurso: a
  // linha do tempo é do que ocorreu, não do que estava na agenda.
  const quando = linha.fim_real ?? linha.inicio_real ?? linha.inicio_previsto;
  const rotuloQuando =
    linha.fim_real !== null
      ? 'Terminou em'
      : linha.inicio_real !== null
        ? 'Começou em'
        : 'Prevista para';

  return {
    id: linha.id,
    origem: 'MANUTENCAO',
    organizationId: linha.organization_id,
    empresaRotulo: rotuloDaEmpresa(linha.razao_social, linha.nome_fantasia),
    ambienteId: linha.environment_id,
    ambienteNome: linha.ambiente_nome,
    quando,
    rotuloQuando,
    titulo: linha.titulo,
    estado: ROTULO_STATUS_MANUTENCAO[status],
    estadoChave: status,
    detalhe: linha.descricao,
    causaRaiz: null,
    resolucao: null,
    impacto: null,
    severidade: null,
    custoCentavos: null,
    responsavelNome: linha.responsavel_nome,
    inicioPrevisto: linha.inicio_previsto,
    fimPrevisto: linha.fim_previsto,
    inicioReal: linha.inicio_real,
    fimReal: linha.fim_real,
    indisponibilidade: linha.indisponibilidade_prevista === 1,
    proximos: transicoesDaManutencao(status).map((chave) => ({
      chave,
      rotulo: ROTULO_STATUS_MANUTENCAO[chave],
    })),
    faltamParaResolver: [],
  };
}

function eventoDoIncidente(linha: LinhaIncidente): EventoHistorico {
  const status = eStatusIncidente(linha.status) ? linha.status : 'ABERTO';
  const severidade: SeveridadeIncidente = eSeveridadeIncidente(linha.severidade)
    ? linha.severidade
    : 'MEDIA';
  const faltam = requisitosDaResolucao({
    causaRaiz: linha.causa_raiz,
    impacto: linha.impacto,
    resolucao: linha.resolucao,
  });

  return {
    id: linha.id,
    origem: 'INCIDENTE',
    organizationId: linha.organization_id,
    empresaRotulo: rotuloDaEmpresa(linha.razao_social, linha.nome_fantasia),
    ambienteId: linha.environment_id,
    ambienteNome: linha.ambiente_nome,
    // Incidente é datado pela detecção, e não pela resolução: é a detecção que
    // marca o momento em que o cliente sentiu.
    quando: linha.detectado_em,
    rotuloQuando: 'Detectado em',
    titulo: linha.titulo,
    estado: ROTULO_STATUS_INCIDENTE[status],
    estadoChave: status,
    detalhe: linha.impacto,
    causaRaiz: linha.causa_raiz,
    resolucao: linha.resolucao,
    impacto: linha.impacto,
    severidade,
    custoCentavos: linha.custo_centavos,
    responsavelNome: null,
    inicioPrevisto: null,
    fimPrevisto: null,
    inicioReal: linha.detectado_em,
    fimReal: linha.resolvido_em,
    indisponibilidade: false,
    proximos: transicoesDoIncidente(status).map((chave) => ({
      chave,
      rotulo: ROTULO_STATUS_INCIDENTE[chave],
    })),
    faltamParaResolver: status === 'RESOLVIDO' ? [] : faltam,
  };
}

const ROTULO_TIPO_ALTERACAO: Record<string, string> = {
  UPGRADE: 'Aumento de capacidade',
  DOWNGRADE: 'Redução de capacidade',
  EXPANSAO: 'Expansão',
  MIGRACAO: 'Migração',
  MANUTENCAO: 'Manutenção',
};

function eventoDaAlteracao(linha: LinhaAlteracao): EventoHistorico {
  // Validado como nas outras duas origens: estado desconhecido viraria
  // rótulo cru e etiqueta sem tom.
  const status: StatusMudanca = eStatusMudanca(linha.status) ? linha.status : 'SOLICITADA';
  const quando =
    linha.concluido_em ?? linha.executado_em ?? linha.agendado_para ?? linha.solicitado_em;
  const rotuloQuando =
    linha.concluido_em !== null
      ? 'Concluída em'
      : linha.executado_em !== null
        ? 'Em execução desde'
        : linha.agendado_para !== null
          ? 'Agendada para'
          : 'Pedida em';

  return {
    id: linha.id,
    origem: 'ALTERACAO',
    organizationId: linha.organization_id,
    empresaRotulo: rotuloDaEmpresa(linha.razao_social, linha.nome_fantasia),
    ambienteId: linha.environment_id,
    ambienteNome: linha.ambiente_nome,
    quando,
    rotuloQuando,
    titulo: ROTULO_TIPO_ALTERACAO[linha.tipo] ?? 'Alteração',
    estado: ROTULO_STATUS_MUDANCA[status],
    estadoChave: status,
    detalhe: linha.motivo_recusa !== null ? `${linha.escopo}\n\nRecusa: ${linha.motivo_recusa}` : linha.escopo,
    causaRaiz: null,
    resolucao: null,
    impacto: null,
    severidade: null,
    custoCentavos: null,
    responsavelNome: linha.solicitado_por_nome,
    inicioPrevisto: linha.agendado_para,
    fimPrevisto: null,
    inicioReal: linha.executado_em,
    fimReal: linha.concluido_em,
    indisponibilidade: false,
    // A alteração é decidida na fila da tarefa 6.8, e não aqui: esta tela conta
    // a história, não governa o pedido. Sem transição oferecida, de propósito.
    proximos: [],
    faltamParaResolver: [],
  };
}

const ABERTOS_MANUTENCAO = "t.status IN ('PLANEJADA', 'EM_ANDAMENTO')";
const ABERTOS_INCIDENTE = "t.status <> 'RESOLVIDO'";
const ABERTOS_ALTERACAO = "t.status NOT IN ('CONCLUIDA', 'RECUSADA')";

export type LinhaDoTempo = {
  eventos: EventoHistorico[];
  /** Quantos eventos há por origem, com o recorte aplicado. */
  porOrigem: Array<{ origem: OrigemHistorico; total: number }>;
  /** Quantas empresas aparecem no recorte. */
  empresas: number;
  /** `true` quando o teto cortou a lista: a tela avisa em vez de calar. */
  truncada: boolean;
};

/**
 * A linha do tempo cruzada do Painel.
 *
 * Guarda própria no começo, antes de qualquer consulta: sessão de cliente não
 * passa daqui, porque o escopo `FLEX` é conferido antes da permissão.
 */
export function linhaDoTempo(
  db: Banco,
  ctx: Contexto,
  filtro: FiltroHistorico,
  agora: Date = new Date(),
): LinhaDoTempo {
  exigirLeituraDoHistorico(ctx);

  const eventos: EventoHistorico[] = [];
  /** Verdadeiro quando alguma das três consultas encheu o próprio teto. */
  let cortadasPorOrigem = false;
  const quer = (origem: OrigemHistorico) => filtro.origem === null || filtro.origem === origem;

  /** Junta o que a consulta trouxe e anota se ela bateu no teto da origem. */
  const juntar = (linhas: EventoHistorico[]) => {
    if (linhas.length >= TETO_POR_ORIGEM) cortadasPorOrigem = true;
    eventos.push(...linhas);
  };

  if (quer('MANUTENCAO')) {
    const recorte = recorteComum(filtro, agora, 'COALESCE(t.inicio_real, t.inicio_previsto)', [
      't.titulo',
      't.descricao',
      'e.nome',
    ]);
    if (filtro.abertos) recorte.sql.push(ABERTOS_MANUTENCAO);
    juntar(
      db
        .query<LinhaManutencao>(
          `SELECT t.id, t.organization_id, o.razao_social, o.nome_fantasia,
                  t.environment_id, e.nome AS ambiente_nome, t.titulo, t.descricao, t.status,
                  t.indisponibilidade_prevista, t.inicio_previsto, t.fim_previsto,
                  t.inicio_real, t.fim_real, t.responsavel_nome
             FROM manutencoes t
             JOIN organizations o ON o.id = t.organization_id
             LEFT JOIN environments e
               ON e.id = t.environment_id AND e.organization_id = t.organization_id
            WHERE t.excluido_em IS NULL AND o.excluido_em IS NULL
                  ${recorte.sql.map((c) => `AND ${c}`).join(' ')}
            ORDER BY COALESCE(t.inicio_real, t.inicio_previsto) DESC
            LIMIT ?`,
          [...recorte.parametros, TETO_POR_ORIGEM],
        )
        .map(eventoDaManutencao),
    );
  }

  if (quer('INCIDENTE')) {
    const recorte = recorteComum(filtro, agora, 't.detectado_em', [
      't.titulo',
      't.impacto',
      't.causa_raiz',
      'e.nome',
    ]);
    if (filtro.abertos) recorte.sql.push(ABERTOS_INCIDENTE);
    juntar(
      db
        .query<LinhaIncidente>(
          `SELECT t.id, t.organization_id, o.razao_social, o.nome_fantasia,
                  t.environment_id, e.nome AS ambiente_nome, t.titulo, t.severidade, t.status,
                  t.detectado_em, t.resolvido_em, t.impacto, t.causa_raiz, t.resolucao,
                  t.custo_centavos
             FROM incidentes t
             JOIN organizations o ON o.id = t.organization_id
             LEFT JOIN environments e
               ON e.id = t.environment_id AND e.organization_id = t.organization_id
            WHERE t.excluido_em IS NULL AND o.excluido_em IS NULL
                  ${recorte.sql.map((c) => `AND ${c}`).join(' ')}
            ORDER BY t.detectado_em DESC
            LIMIT ?`,
          [...recorte.parametros, TETO_POR_ORIGEM],
        )
        .map(eventoDoIncidente),
    );
  }

  if (quer('ALTERACAO')) {
    const recorte = recorteComum(
      filtro,
      agora,
      'COALESCE(t.concluido_em, t.executado_em, t.agendado_para, t.solicitado_em)',
      ['t.escopo', 'e.nome'],
    );
    if (filtro.abertos) recorte.sql.push(ABERTOS_ALTERACAO);
    juntar(
      db
        .query<LinhaAlteracao>(
          `SELECT t.id, t.organization_id, o.razao_social, o.nome_fantasia,
                  t.environment_id, e.nome AS ambiente_nome, t.tipo, t.escopo, t.status,
                  t.solicitado_por_nome, t.solicitado_em, t.agendado_para, t.executado_em,
                  t.concluido_em, t.motivo_recusa
             FROM change_requests t
             JOIN organizations o ON o.id = t.organization_id
             LEFT JOIN environments e
               ON e.id = t.environment_id AND e.organization_id = t.organization_id
            WHERE t.excluido_em IS NULL AND o.excluido_em IS NULL
                  ${recorte.sql.map((c) => `AND ${c}`).join(' ')}
            ORDER BY COALESCE(t.concluido_em, t.executado_em, t.agendado_para, t.solicitado_em) DESC
            LIMIT ?`,
          [...recorte.parametros, TETO_POR_ORIGEM],
        )
        .map(eventoDaAlteracao),
    );
  }

  // Desempate pelo id para que a ordem seja estável entre dois carregamentos
  // da mesma lista — duas linhas com o mesmo instante trocavam de lugar.
  eventos.sort((a, b) => (a.quando === b.quando ? a.id.localeCompare(b.id) : a.quando < b.quando ? 1 : -1));

  // O corte do teto global, e também o de cada origem: uma origem ruidosa
  // bate no teto por origem muito antes de a lista inteira chegar ao teto
  // global, e calar isso seria a tela afirmar um total que não é o que
  // existe — o defeito que o inventário já tem comentado.
  const truncada = eventos.length > TETO_EVENTOS || cortadasPorOrigem;
  const visiveis = eventos.slice(0, TETO_EVENTOS);

  // Contagens sobre o que a pessoa vê: "N registros em M empresas" tem de
  // fechar com a lista desenhada embaixo.
  const porOrigem = (['ALTERACAO', 'MANUTENCAO', 'INCIDENTE'] as const).map((origem) => ({
    origem,
    total: visiveis.filter((evento) => evento.origem === origem).length,
  }));
  const empresas = new Set(visiveis.map((evento) => evento.organizationId)).size;

  return { eventos: visiveis, porOrigem, empresas, truncada };
}

export type EmpresaDoHistorico = { id: string; rotulo: string };

/**
 * As empresas que têm infraestrutura registrada, para o filtro e os
 * formulários.
 *
 * Guarda própria, de novo: é lista de nomes de clientes, e quem não tem
 * `infra.ler` em sessão da Flex não a recebe.
 */
export function empresasComInfraestrutura(db: Banco, ctx: Contexto): EmpresaDoHistorico[] {
  exigirLeituraDoHistorico(ctx);

  return db
    .query<{ id: string; razao_social: string; nome_fantasia: string | null }>(
      `SELECT o.id, o.razao_social, o.nome_fantasia
         FROM organizations o
        WHERE o.excluido_em IS NULL
              AND EXISTS (SELECT 1 FROM infrastructures i
                           WHERE i.organization_id = o.id AND i.excluido_em IS NULL)
        ORDER BY o.razao_social COLLATE NOCASE
        LIMIT 500`,
    )
    .map((linha) => ({
      id: linha.id,
      rotulo: rotuloDaEmpresa(linha.razao_social, linha.nome_fantasia),
    }));
}

export type AmbienteDoHistorico = { id: string; organizationId: string; nome: string };

/** Os ambientes de cada empresa, para o seletor dos formulários. */
export function ambientesParaRegistro(db: Banco, ctx: Contexto): AmbienteDoHistorico[] {
  exigirLeituraDoHistorico(ctx);

  return db
    .query<{ id: string; organization_id: string; nome: string }>(
      `SELECT e.id, e.organization_id, e.nome
         FROM environments e
         JOIN organizations o ON o.id = e.organization_id
        WHERE e.excluido_em IS NULL AND o.excluido_em IS NULL
        ORDER BY o.razao_social COLLATE NOCASE, e.nome COLLATE NOCASE
        LIMIT 500`,
    )
    .map((linha) => ({
      id: linha.id,
      organizationId: linha.organization_id,
      nome: linha.nome,
    }));
}

// ---------------------------------------------------------------------------
// Entrada dos formulários
// ---------------------------------------------------------------------------

function texto(dados: FormData, chave: string): string {
  const valor = dados.get(chave);
  return typeof valor === 'string' ? valor.trim() : '';
}

export type EntradaManutencao = {
  organizacao: string;
  ambiente: string;
  titulo: string;
  descricao: string;
  inicioPrevisto: string;
  fimPrevisto: string;
  indisponibilidade: boolean;
};

export function entradaDaManutencao(dados: FormData): EntradaManutencao {
  return {
    organizacao: texto(dados, CAMPO_HISTORICO.organizacao),
    ambiente: texto(dados, CAMPO_HISTORICO.ambiente),
    titulo: texto(dados, CAMPO_HISTORICO.titulo),
    descricao: texto(dados, CAMPO_HISTORICO.descricao),
    inicioPrevisto: texto(dados, CAMPO_HISTORICO.inicioPrevisto),
    fimPrevisto: texto(dados, CAMPO_HISTORICO.fimPrevisto),
    indisponibilidade: texto(dados, CAMPO_HISTORICO.indisponibilidade) === '1',
  };
}

export type EntradaIncidente = {
  organizacao: string;
  ambiente: string;
  titulo: string;
  severidade: string;
  detectadoEm: string;
  impacto: string;
  custo: string;
};

export function entradaDoIncidente(dados: FormData): EntradaIncidente {
  return {
    organizacao: texto(dados, CAMPO_HISTORICO.organizacao),
    ambiente: texto(dados, CAMPO_HISTORICO.ambiente),
    titulo: texto(dados, CAMPO_HISTORICO.titulo),
    severidade: texto(dados, CAMPO_HISTORICO.severidade),
    detectadoEm: texto(dados, CAMPO_HISTORICO.detectadoEm),
    impacto: texto(dados, CAMPO_HISTORICO.impacto),
    custo: texto(dados, CAMPO_HISTORICO.custo),
  };
}

export type EntradaEstado = {
  evento: string;
  estado: string;
  organizacao: string;
  causaRaiz: string;
  impacto: string;
  resolucao: string;
  custo: string;
};

export function entradaDoEstado(dados: FormData): EntradaEstado {
  return {
    evento: texto(dados, CAMPO_HISTORICO.evento),
    estado: texto(dados, CAMPO_HISTORICO.estado),
    organizacao: texto(dados, CAMPO_HISTORICO.organizacao),
    causaRaiz: texto(dados, CAMPO_HISTORICO.causaRaiz),
    impacto: texto(dados, CAMPO_HISTORICO.impacto),
    resolucao: texto(dados, CAMPO_HISTORICO.resolucao),
    custo: texto(dados, CAMPO_HISTORICO.custo),
  };
}

// ---------------------------------------------------------------------------
// Conferências comuns às escritas
// ---------------------------------------------------------------------------

/** A empresa declarada existe e não está excluída. */
function empresaDeclarada(db: Banco, id: string): { ok: true } | ResultadoHistorico {
  if (id === '') {
    return {
      ok: false,
      motivo: 'empresa',
      campos: { [CAMPO_HISTORICO.organizacao]: 'Escolha a empresa.' },
    };
  }
  const empresa = db.one<{ id: string }>(
    'SELECT id FROM organizations WHERE id = ? AND excluido_em IS NULL',
    [id],
  );
  if (!empresa) {
    return {
      ok: false,
      motivo: 'empresa',
      campos: { [CAMPO_HISTORICO.organizacao]: 'Esta empresa não existe.' },
    };
  }
  return { ok: true };
}

/**
 * O ambiente, quando informado, é da empresa declarada.
 *
 * Devolve `null` quando o campo veio vazio (ambiente é opcional: há manutenção
 * e incidente que atingem a conta inteira, não um ambiente).
 */
function ambienteDaEmpresa(
  db: Banco,
  organizationId: string,
  id: string,
): { ok: true; id: string | null } | ResultadoHistorico {
  if (id === '') return { ok: true, id: null };
  const ambiente = db.one<{ id: string }>(
    `SELECT id FROM environments
      WHERE id = ? AND organization_id = ? AND excluido_em IS NULL`,
    [id, organizationId],
  );
  if (!ambiente) {
    return {
      ok: false,
      motivo: 'ambiente',
      campos: { [CAMPO_HISTORICO.ambiente]: 'Este ambiente não é desta empresa.' },
    };
  }
  return { ok: true, id: ambiente.id };
}

function tituloValido(valor: string): string | null {
  if (valor.length < 3) return 'Escreva um título de 3 caracteres ou mais.';
  if (valor.length > LIMITE_TITULO) return `Use no máximo ${LIMITE_TITULO} caracteres.`;
  return null;
}

function longoValido(valor: string): string | null {
  return valor.length > LIMITE_TEXTO_LONGO
    ? `Use no máximo ${LIMITE_TEXTO_LONGO} caracteres.`
    : null;
}

// ---------------------------------------------------------------------------
// Escrita: manutenção
// ---------------------------------------------------------------------------

/**
 * Registra uma janela de manutenção avulsa.
 *
 * Avulsa porque a janela de uma solicitação de mudança já nasce na fila da
 * tarefa 6.8, amarrada ao pedido: esta é a manutenção que a Flex faz por conta
 * própria (atualização, troca de disco, reinício combinado), que não tem pedido
 * do cliente atrás.
 */
export function registrarManutencao(
  db: Banco,
  ctx: Contexto,
  entrada: EntradaManutencao,
  escrita: Escrita,
  agora: Date = new Date(),
): ResultadoHistorico {
  exigirRegistroDoHistorico(ctx);

  const empresa = empresaDeclarada(db, entrada.organizacao);
  if (empresa.ok !== true) return empresa;

  const ambiente = ambienteDaEmpresa(db, entrada.organizacao, entrada.ambiente);
  if (ambiente.ok !== true) return ambiente;

  const campos: Partial<Record<string, string>> = {};
  const erroTitulo = tituloValido(entrada.titulo);
  if (erroTitulo) campos[CAMPO_HISTORICO.titulo] = erroTitulo;
  const erroDescricao = longoValido(entrada.descricao);
  if (erroDescricao) campos[CAMPO_HISTORICO.descricao] = erroDescricao;

  const inicio = instanteDeBrasilia(entrada.inicioPrevisto);
  if (inicio === null) campos[CAMPO_HISTORICO.inicioPrevisto] = 'Informe quando a janela começa.';
  const fim = instanteDeBrasilia(entrada.fimPrevisto);
  if (fim === null) campos[CAMPO_HISTORICO.fimPrevisto] = 'Informe quando a janela termina.';
  if (inicio !== null && fim !== null && fim < inicio) {
    campos[CAMPO_HISTORICO.fimPrevisto] = 'A janela não pode terminar antes de começar.';
  }

  if (Object.keys(campos).length > 0) return { ok: false, motivo: 'campos', campos };

  const id = novoId('mnt');
  const iso = agora.toISOString();

  db.transacao(() => {
    db.run(
      `INSERT INTO manutencoes
         (id, organization_id, environment_id, titulo, descricao, status,
          indisponibilidade_prevista, inicio_previsto, fim_previsto,
          responsavel_nome, criado_em, atualizado_em)
       VALUES (?, ?, ?, ?, ?, 'PLANEJADA', ?, ?, ?, ?, ?, ?)`,
      [
        id,
        entrada.organizacao,
        ambiente.id,
        entrada.titulo,
        entrada.descricao === '' ? null : entrada.descricao,
        entrada.indisponibilidade ? 1 : 0,
        inicio,
        fim,
        escrita.ator.nome ?? null,
        iso,
        iso,
      ],
    );

    registrarEvento(
      db,
      {
        ator: escrita.ator,
        origem: escrita.origem,
        organizationId: entrada.organizacao,
        acao: ACAO_AUDITORIA_HISTORICO.manutencaoRegistrada,
        entidade: ENTIDADE_MANUTENCAO,
        entidadeId: id,
        campo: 'status',
        valorAnterior: null,
        valorNovo: 'PLANEJADA',
        detalhe: {
          titulo: entrada.titulo,
          ambiente: ambiente.id,
          inicioPrevisto: inicio,
          fimPrevisto: fim,
          indisponibilidadePrevista: entrada.indisponibilidade,
        },
      },
      agora,
    );
  });

  return { ok: true, id };
}

type AtualManutencao = {
  id: string;
  status: string;
  inicio_real: string | null;
  fim_real: string | null;
  titulo: string;
};

/** Move a janela de estado, gravando a hora real de início e de fim. */
export function moverManutencao(
  db: Banco,
  ctx: Contexto,
  entrada: EntradaEstado,
  escrita: Escrita,
  agora: Date = new Date(),
): ResultadoHistorico {
  exigirRegistroDoHistorico(ctx);

  const empresa = empresaDeclarada(db, entrada.organizacao);
  if (empresa.ok !== true) return empresa;

  // O recorte por empresa está no WHERE, e não só no id: id de outra empresa
  // na requisição não encontra linha, e a tela responde "não existe mais".
  const atual = db.one<AtualManutencao>(
    `SELECT id, status, inicio_real, fim_real, titulo FROM manutencoes
      WHERE id = ? AND organization_id = ? AND excluido_em IS NULL`,
    [entrada.evento, entrada.organizacao],
  );
  if (!atual) return { ok: false, motivo: 'inexistente' };

  const de = eStatusManutencao(atual.status) ? atual.status : 'PLANEJADA';
  if (!eStatusManutencao(entrada.estado) || !podeMoverManutencao(de, entrada.estado)) {
    return {
      ok: false,
      motivo: 'transicao',
      frase: `Uma janela ${ROTULO_STATUS_MANUTENCAO[de].toLocaleLowerCase('pt-BR')} não vai para esse estado.`,
    };
  }
  const para: StatusManutencao = entrada.estado;
  const iso = agora.toISOString();

  // Datas reais: começar grava o início; concluir grava o fim, e também o
  // início quando a janela foi registrada depois do fato — o `CHECK` da
  // migração recusa fim real sem início real.
  const inicioReal = para === 'EM_ANDAMENTO' || para === 'CONCLUIDA' ? (atual.inicio_real ?? iso) : atual.inicio_real;
  const fimReal = para === 'CONCLUIDA' ? iso : null;

  db.transacao(() => {
    db.run(
      `UPDATE manutencoes
          SET status = ?, inicio_real = ?, fim_real = ?, atualizado_em = ?
        WHERE id = ? AND organization_id = ?`,
      [para, inicioReal, fimReal, iso, atual.id, entrada.organizacao],
    );

    registrarEvento(
      db,
      {
        ator: escrita.ator,
        origem: escrita.origem,
        organizationId: entrada.organizacao,
        acao: ACAO_AUDITORIA_HISTORICO.manutencaoEstado,
        entidade: ENTIDADE_MANUTENCAO,
        entidadeId: atual.id,
        campo: 'status',
        valorAnterior: de,
        valorNovo: para,
        detalhe: { titulo: atual.titulo },
      },
      agora,
    );

    // As horas reais da janela também são campo auditado, com o par de
    // valores: elas são o que alguém vai comparar com o previsto depois.
    registrarAlteracao(
      db,
      {
        ator: escrita.ator,
        origem: escrita.origem,
        organizationId: entrada.organizacao,
        acao: ACAO_AUDITORIA_HISTORICO.manutencaoEstado,
        entidade: ENTIDADE_MANUTENCAO,
        entidadeId: atual.id,
        antes: { inicio_real: atual.inicio_real, fim_real: atual.fim_real },
        depois: { inicio_real: inicioReal, fim_real: fimReal },
      },
      agora,
    );
  });

  return { ok: true, id: atual.id };
}

// ---------------------------------------------------------------------------
// Escrita: incidente
// ---------------------------------------------------------------------------

/** Registra um incidente. Ele nasce `ABERTO`: a história vem depois. */
export function registrarIncidente(
  db: Banco,
  ctx: Contexto,
  entrada: EntradaIncidente,
  escrita: Escrita,
  agora: Date = new Date(),
): ResultadoHistorico {
  exigirRegistroDoHistorico(ctx);

  const empresa = empresaDeclarada(db, entrada.organizacao);
  if (empresa.ok !== true) return empresa;

  const ambiente = ambienteDaEmpresa(db, entrada.organizacao, entrada.ambiente);
  if (ambiente.ok !== true) return ambiente;

  const campos: Partial<Record<string, string>> = {};
  const erroTitulo = tituloValido(entrada.titulo);
  if (erroTitulo) campos[CAMPO_HISTORICO.titulo] = erroTitulo;
  const erroImpacto = longoValido(entrada.impacto);
  if (erroImpacto) campos[CAMPO_HISTORICO.impacto] = erroImpacto;

  if (!eSeveridadeIncidente(entrada.severidade)) {
    campos[CAMPO_HISTORICO.severidade] = 'Escolha a severidade.';
  }

  const detectado = instanteDeBrasilia(entrada.detectadoEm);
  if (detectado === null) {
    campos[CAMPO_HISTORICO.detectadoEm] = 'Informe quando o incidente foi detectado.';
  } else if (detectado > agora.toISOString()) {
    // Detecção no futuro é erro de digitação, e entraria na linha do tempo
    // acima de tudo que de fato aconteceu.
    campos[CAMPO_HISTORICO.detectadoEm] = 'A detecção não pode estar no futuro.';
  }

  const custo = reaisParaCentavos(entrada.custo);
  if (custo === 'invalido') {
    campos[CAMPO_HISTORICO.custo] = 'Informe um valor como 1.234,56.';
  } else if (custo !== null && custo < 0) {
    // Negativo é recusado aqui, e não só pelo CHECK da migração 024: pelo
    // banco a recusa chegaria como exceção de SQL, e a pessoa veria tela
    // quebrada em vez da frase ao lado do campo (o mesmo de responsabilidade.ts).
    campos[CAMPO_HISTORICO.custo] = 'O valor não pode ser negativo.';
  }

  if (Object.keys(campos).length > 0) return { ok: false, motivo: 'campos', campos };

  const id = novoId('inc');
  const iso = agora.toISOString();
  const severidade = entrada.severidade as SeveridadeIncidente;

  db.transacao(() => {
    db.run(
      `INSERT INTO incidentes
         (id, organization_id, environment_id, titulo, severidade, status,
          detectado_em, impacto, custo_centavos, criado_em, atualizado_em)
       VALUES (?, ?, ?, ?, ?, 'ABERTO', ?, ?, ?, ?, ?)`,
      [
        id,
        entrada.organizacao,
        ambiente.id,
        entrada.titulo,
        severidade,
        detectado,
        entrada.impacto === '' ? null : entrada.impacto,
        custo === null ? null : custo,
        iso,
        iso,
      ],
    );

    registrarEvento(
      db,
      {
        ator: escrita.ator,
        origem: escrita.origem,
        organizationId: entrada.organizacao,
        acao: ACAO_AUDITORIA_HISTORICO.incidenteRegistrado,
        entidade: ENTIDADE_INCIDENTE,
        entidadeId: id,
        campo: 'status',
        valorAnterior: null,
        valorNovo: 'ABERTO',
        detalhe: {
          titulo: entrada.titulo,
          severidade,
          ambiente: ambiente.id,
          detectadoEm: detectado,
          custoCentavos: custo,
        },
      },
      agora,
    );
  });

  return { ok: true, id };
}

type AtualIncidente = {
  id: string;
  status: string;
  titulo: string;
  impacto: string | null;
  causa_raiz: string | null;
  resolucao: string | null;
  custo_centavos: number | null;
  resolvido_em: string | null;
};

/**
 * Move o incidente de estado e grava a história dele.
 *
 * `RESOLVIDO` é o estado que a seção 6.8 descreve por inteiro, então ele só
 * passa com causa raiz, impacto e resolução — o que já estava gravado conta, e
 * o que vem no formulário completa. A recusa diz **o que** falta, pelo nome do
 * campo: "não deu para gravar" mandaria a pessoa adivinhar.
 */
export function moverIncidente(
  db: Banco,
  ctx: Contexto,
  entrada: EntradaEstado,
  escrita: Escrita,
  agora: Date = new Date(),
): ResultadoHistorico {
  exigirRegistroDoHistorico(ctx);

  const empresa = empresaDeclarada(db, entrada.organizacao);
  if (empresa.ok !== true) return empresa;

  const atual = db.one<AtualIncidente>(
    `SELECT id, status, titulo, impacto, causa_raiz, resolucao, custo_centavos, resolvido_em
       FROM incidentes
      WHERE id = ? AND organization_id = ? AND excluido_em IS NULL`,
    [entrada.evento, entrada.organizacao],
  );
  if (!atual) return { ok: false, motivo: 'inexistente' };

  const de = eStatusIncidente(atual.status) ? atual.status : 'ABERTO';
  if (!eStatusIncidente(entrada.estado) || !podeMoverIncidente(de, entrada.estado)) {
    return {
      ok: false,
      motivo: 'transicao',
      frase:
        de === 'RESOLVIDO'
          ? 'Este incidente já foi resolvido, e a história dele não é reescrita. Voltou a acontecer? Registre outro.'
          : `Um incidente ${ROTULO_STATUS_INCIDENTE[de].toLocaleLowerCase('pt-BR')} não vai para esse estado.`,
    };
  }
  const para: StatusIncidente = entrada.estado;

  const campos: Partial<Record<string, string>> = {};
  for (const [chave, valor] of [
    [CAMPO_HISTORICO.causaRaiz, entrada.causaRaiz],
    [CAMPO_HISTORICO.impacto, entrada.impacto],
    [CAMPO_HISTORICO.resolucao, entrada.resolucao],
  ] as const) {
    const erro = longoValido(valor);
    if (erro) campos[chave] = erro;
  }
  const custo = reaisParaCentavos(entrada.custo);
  if (custo === 'invalido') {
    campos[CAMPO_HISTORICO.custo] = 'Informe um valor como 1.234,56.';
  } else if (custo !== null && custo < 0) {
    // Negativo é recusado aqui, e não só pelo CHECK da migração 024: pelo
    // banco a recusa chegaria como exceção de SQL, e a pessoa veria tela
    // quebrada em vez da frase ao lado do campo (o mesmo de responsabilidade.ts).
    campos[CAMPO_HISTORICO.custo] = 'O valor não pode ser negativo.';
  }
  if (Object.keys(campos).length > 0) return { ok: false, motivo: 'campos', campos };

  // O que o formulário trouxe vence o que estava gravado; o que ele não trouxe
  // não apaga nada.
  const causaRaiz = entrada.causaRaiz === '' ? atual.causa_raiz : entrada.causaRaiz;
  const impacto = entrada.impacto === '' ? atual.impacto : entrada.impacto;
  const resolucao = entrada.resolucao === '' ? atual.resolucao : entrada.resolucao;

  if (para === 'RESOLVIDO') {
    const faltam = requisitosDaResolucao({ causaRaiz, impacto, resolucao });
    if (faltam.length > 0) {
      const porCampo: Partial<Record<string, string>> = {};
      for (const requisito of faltam) porCampo[CAMPO_HISTORICO[requisito]] = 'Falta este texto para resolver.';
      return {
        ok: false,
        motivo: 'requisitos',
        campos: porCampo,
        frase:
          'Incidente resolvido conta a história inteira: causa raiz, impacto e resolução. Escreva o que falta.',
      };
    }
  }

  const iso = agora.toISOString();
  const resolvidoEm = para === 'RESOLVIDO' ? iso : null;
  const custoNovo = custo === null ? atual.custo_centavos : custo;

  db.transacao(() => {
    db.run(
      `UPDATE incidentes
          SET status = ?, resolvido_em = ?, impacto = ?, causa_raiz = ?, resolucao = ?,
              custo_centavos = ?, atualizado_em = ?
        WHERE id = ? AND organization_id = ?`,
      [
        para,
        resolvidoEm,
        impacto,
        causaRaiz,
        resolucao,
        custoNovo,
        iso,
        atual.id,
        entrada.organizacao,
      ],
    );

    registrarEvento(
      db,
      {
        ator: escrita.ator,
        origem: escrita.origem,
        organizationId: entrada.organizacao,
        acao: ACAO_AUDITORIA_HISTORICO.incidenteEstado,
        entidade: ENTIDADE_INCIDENTE,
        entidadeId: atual.id,
        campo: 'status',
        valorAnterior: de,
        valorNovo: para,
        detalhe: { titulo: atual.titulo, resolvidoEm },
      },
      agora,
    );

    // Uma linha por campo que mudou, com o valor anterior e o novo — e não só
    // um booleano "foi preenchido" no detalhe. Esta escrita troca dinheiro
    // (`custo_centavos`) e reescreve a história que alguém vai ler depois:
    // sem o par de valores, a trilha não diz o que havia antes. É o contrato
    // de `registrarAlteracao`, o mesmo das outras áreas.
    registrarAlteracao(
      db,
      {
        ator: escrita.ator,
        origem: escrita.origem,
        organizationId: entrada.organizacao,
        acao: ACAO_AUDITORIA_HISTORICO.incidenteEstado,
        entidade: ENTIDADE_INCIDENTE,
        entidadeId: atual.id,
        antes: {
          impacto: atual.impacto,
          causa_raiz: atual.causa_raiz,
          resolucao: atual.resolucao,
          custo_centavos: atual.custo_centavos,
          resolvido_em: atual.resolvido_em,
        },
        depois: {
          impacto,
          causa_raiz: causaRaiz,
          resolucao,
          custo_centavos: custoNovo,
          resolvido_em: resolvidoEm,
        },
      },
      agora,
    );
  });

  return { ok: true, id: atual.id };
}

/** Rótulo de severidade para a tela, sem reimportar o mapa. */
export { ROTULO_SEVERIDADE };
