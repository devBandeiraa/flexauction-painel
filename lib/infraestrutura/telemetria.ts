/**
 * Telemetria de consumo: ingestão e leitura (seções 5.6 e 6.7; tarefa 6.5).
 *
 * ---------------------------------------------------------------------------
 * Duas portas, com guardas diferentes
 * ---------------------------------------------------------------------------
 *  - **gravar** é ato de rotina automática ou da equipe técnica da Flex:
 *    escopo `FLEX` e, dentro dele, ou o contexto do próprio sistema (a coleta
 *    agendada) ou alguém com `infra.editar`. Nenhum usuário de empresa grava
 *    telemetria da própria empresa: o número viria de quem é medido;
 *  - **ler** é de quem já pode ver a infraestrutura: `infra.ler`, com a
 *    organização decidida por `escopoDeDados` — o cliente só alcança a própria,
 *    a equipe da Flex precisa dizer de qual cliente fala.
 *
 * Guarda própria em cada função (D-250) e `organization_id` no `WHERE` de toda
 * consulta (D-252). Os ids de ambiente que a leitura recebe vêm de uma consulta
 * já recortada pela empresa, e ainda assim entram no `WHERE` junto da empresa:
 * id de ambiente de outra empresa não encontra linha nenhuma.
 *
 * ---------------------------------------------------------------------------
 * Sem trilha de auditoria por amostra, de propósito
 * ---------------------------------------------------------------------------
 * A seção 8 pede trilha de "alteração relevante" com autor, data, valor
 * anterior e valor novo. Amostra de telemetria não é alteração de dado do
 * cliente: é observação, chega de minuto em minuto, não tem valor anterior
 * (cada linha é um instante novo) e nenhuma pessoa a decidiu. Auditar cada
 * amostra encheria a trilha de ruído e tornaria ilegível exatamente o que ela
 * existe para mostrar — quem mudou preço, contrato, permissão. O que a coleta
 * deixa é `log.info`, com a contagem e a fonte.
 *
 * Mudar o que a telemetria *provoca* — um upgrade, um limite novo — é ato
 * humano, e aí a trilha existe, nas tarefas 6.7 e 6.8.
 */
import { exigirEscopo, exigirPermissao } from '../auth/rbac.ts';
import type { ChavePermissao } from '../auth/permissoes.ts';
import type { Banco } from '../db/driver.ts';
import { novoId } from '../dominio/id.ts';
import {
  coletarConsumo,
  eMetricaMonitorada,
  monitoramentoAtivo,
  portaMonitoramento,
  validarAmostra,
  type AmbienteMonitorado,
  type AmostraDeConsumo,
  type ColetaDeConsumo,
  type MetricaMonitorada,
} from '../integracoes/monitoramento/index.ts';
import { log } from '../log.ts';
import { escopoDeDados, type Contexto } from '../tenant/contexto.ts';
import { amostraConfiavel, type AmostraMedida } from './consumo-tipos.ts';

/** Quem lê telemetria é quem já lê a infraestrutura. */
export const PERMISSAO_LER_TELEMETRIA: ChavePermissao = 'infra.ler';
/** Quem grava telemetria à mão é quem edita a infraestrutura. */
export const PERMISSAO_GRAVAR_TELEMETRIA: ChavePermissao = 'infra.editar';

/**
 * Teto de amostras por leitura. Rede contra série sem fim, não paginação: a
 * leitura pede a amostra mais recente de cada recurso, que é um punhado.
 */
export const LIMITE_AMOSTRAS_POR_LEITURA = 500;

/** A amostra mais recente de um recurso, como o banco a devolve. */
export type AmostraDoRecurso = AmostraMedida & {
  ambienteId: string;
  recursoId: string | null;
  metrica: MetricaMonitorada;
  unidade: string;
  fonte: string;
};

// ---------------------------------------------------------------------------
// Guardas
// ---------------------------------------------------------------------------

export function exigirLeituraDeTelemetria(ctx: Contexto): void {
  exigirPermissao(ctx, PERMISSAO_LER_TELEMETRIA);
}

/**
 * Porteiro da gravação. O contexto do próprio sistema passa sem permissão
 * nominal — ele não é pessoa e não tem papel com chaves — e qualquer outro
 * precisa de `infra.editar` dentro do escopo `FLEX`.
 */
export function exigirGravacaoDeTelemetria(ctx: Contexto): void {
  exigirEscopo(ctx, 'FLEX');
  if (ctx.papel === 'SISTEMA' && ctx.userId === 'sistema') return;
  exigirPermissao(ctx, PERMISSAO_GRAVAR_TELEMETRIA);
}

// ---------------------------------------------------------------------------
// Leitura
// ---------------------------------------------------------------------------

type LinhaAmostra = {
  environment_id: string;
  resource_id: string | null;
  metrica: string;
  unidade: string;
  valor_milesimos: number;
  coletado_em: string;
  fonte: string;
  adaptador_real: number;
};

/**
 * A amostra mais recente de cada recurso dos ambientes pedidos.
 *
 * Devolve o que está gravado, **sem** filtrar por confiabilidade: quem decide
 * o que vai à tela é `amostrasConfiaveis`, e separar as duas coisas deixa o
 * diagnóstico possível (a equipe da Flex precisa ver que há amostra simulada
 * chegando; o cliente, não).
 */
export function amostrasRecentesDosRecursos(
  db: Banco,
  ctx: Contexto,
  ambienteIds: readonly string[],
  organizacaoSolicitada?: string | null,
): AmostraDoRecurso[] {
  exigirLeituraDeTelemetria(ctx);
  const organizationId = escopoDeDados(ctx, organizacaoSolicitada);
  if (ambienteIds.length === 0) return [];

  const marcadores = ambienteIds.map(() => '?').join(', ');
  // A mais recente de cada (ambiente, recurso): `MAX(coletado_em)` agrupado,
  // e o `JOIN` de volta para trazer as outras colunas daquela linha.
  const linhas = db.query<LinhaAmostra>(
    `SELECT a.environment_id, a.resource_id, a.metrica, a.unidade,
            a.valor_milesimos, a.coletado_em, a.fonte, a.adaptador_real
       FROM telemetria_amostras a
       JOIN (
         SELECT environment_id, COALESCE(resource_id, '') AS chave_recurso, metrica,
                MAX(coletado_em) AS ultima
           FROM telemetria_amostras
          WHERE organization_id = ?
            AND environment_id IN (${marcadores})
          GROUP BY environment_id, COALESCE(resource_id, ''), metrica
       ) u
         ON u.environment_id = a.environment_id
        AND u.chave_recurso = COALESCE(a.resource_id, '')
        AND u.metrica = a.metrica
        AND u.ultima = a.coletado_em
      WHERE a.organization_id = ?
        AND a.environment_id IN (${marcadores})
      ORDER BY a.environment_id ASC, a.metrica ASC
      LIMIT ?`,
    [
      organizationId,
      ...ambienteIds,
      organizationId,
      ...ambienteIds,
      LIMITE_AMOSTRAS_POR_LEITURA,
    ],
  );

  return linhas.map((l) => ({
    ambienteId: l.environment_id,
    recursoId: l.resource_id,
    metrica: eMetricaMonitorada(l.metrica) ? l.metrica : 'OUTRO',
    unidade: l.unidade,
    valorMilesimos: Number(l.valor_milesimos),
    coletadoEm: l.coletado_em,
    fonte: l.fonte,
    adaptadorReal: Number(l.adaptador_real) === 1,
  }));
}

/**
 * Só as amostras que a seção 5.6 autoriza exibir, indexadas por recurso.
 *
 * Amostra sem recurso não entra no mapa: ela mede o ambiente, não um item
 * contratado, e não tem limite com que se comparar. Exibi-la é assunto da
 * tarefa 6.10, que trata do histórico.
 */
export function amostrasConfiaveisPorRecurso(
  amostras: readonly AmostraDoRecurso[],
  agora: Date,
): Map<string, AmostraDoRecurso> {
  const mapa = new Map<string, AmostraDoRecurso>();
  for (const amostra of amostras) {
    if (amostra.recursoId === null) continue;
    if (!amostraConfiavel(amostra, agora)) continue;
    mapa.set(amostra.recursoId, amostra);
  }
  return mapa;
}

// ---------------------------------------------------------------------------
// Ingestão
// ---------------------------------------------------------------------------

export type ResultadoDaGravacao = {
  gravadas: number;
  /** Amostras que já existiam (mesma métrica, mesmo instante). */
  repetidas: number;
};

/**
 * Grava uma coleta.
 *
 * `adaptador_real` sai de `coleta.confiavel`, nunca de parâmetro de quem chama:
 * é o adaptador que sabe se leu um provedor de verdade, e deixar essa marca na
 * mão de quem chama seria o caminho mais curto para telemetria simulada
 * aparecendo na Central.
 *
 * Amostra repetida (mesma métrica no mesmo instante) não é erro: o agendador
 * que roda duas vezes conta como um. Quem conta é a consulta de repetição
 * abaixo, para a repetição virar número devolvido em vez de transação
 * abortada; o índice único do banco fica de rede, para o caminho de escrita
 * que não passar por aqui.
 */
export function gravarColeta(
  db: Banco,
  ctx: Contexto,
  organizationId: string,
  coleta: ColetaDeConsumo,
  agora: Date,
): ResultadoDaGravacao {
  exigirGravacaoDeTelemetria(ctx);
  if (!organizationId) throw new Error('gravarColeta exige a organização explícita.');

  const criadoEm = agora.toISOString();
  const real = coleta.confiavel ? 1 : 0;
  let gravadas = 0;
  let repetidas = 0;

  db.transacao(() => {
    for (const amostra of coleta.amostras) {
      validarAmostra(amostra);
      // O ambiente tem de ser desta empresa. A chave estrangeira composta já
      // barraria, mas a conferência explícita dá erro legível e impede que uma
      // coleta misture empresas sem ninguém notar.
      const pertence = db.one<{ n: number }>(
        `SELECT COUNT(*) AS n FROM environments
          WHERE id = ? AND organization_id = ? AND excluido_em IS NULL`,
        [amostra.ambienteId, organizationId],
      );
      if (!pertence || Number(pertence.n) === 0) {
        throw new Error(
          `Amostra de telemetria para ambiente que não é desta empresa: ${amostra.ambienteId}`,
        );
      }

      const jaExiste = db.one<{ n: number }>(
        `SELECT COUNT(*) AS n FROM telemetria_amostras
          WHERE organization_id = ? AND environment_id = ? AND metrica = ?
            AND coletado_em = ? AND COALESCE(resource_id, '') = ?`,
        [
          organizationId,
          amostra.ambienteId,
          amostra.metrica,
          amostra.coletadoEm,
          amostra.recursoId ?? '',
        ],
      );
      if (jaExiste && Number(jaExiste.n) > 0) {
        repetidas += 1;
        continue;
      }

      db.run(
        `INSERT INTO telemetria_amostras
           (id, organization_id, environment_id, resource_id, metrica, unidade,
            valor_milesimos, coletado_em, fonte, adaptador_real, criado_em)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        [
          novoId('tlm'),
          organizationId,
          amostra.ambienteId,
          amostra.recursoId,
          amostra.metrica,
          amostra.unidade.trim(),
          amostra.valorMilesimos,
          amostra.coletadoEm,
          coleta.adaptador,
          real,
          criadoEm,
        ],
      );
      gravadas += 1;
    }
  });

  log.info('telemetria.gravada', {
    organizationId,
    adaptador: coleta.adaptador,
    confiavel: coleta.confiavel,
    gravadas,
    repetidas,
  });

  return { gravadas, repetidas };
}

// ---------------------------------------------------------------------------
// Sincronização pela porta de monitoramento
// ---------------------------------------------------------------------------

type LinhaAmbienteMonitorado = {
  id: string;
  instancia_identificador: string | null;
  provedor: string | null;
  regiao: string | null;
};

type LinhaRecursoMonitorado = {
  id: string;
  environment_id: string;
  tipo: string;
  unidade: string;
  quantidade_contratada: number;
};

/**
 * Lê as métricas atuais dos ambientes ativos de uma empresa e grava o que
 * voltou.
 *
 * Só ambiente `ATIVO` ou `EM_MANUTENCAO`: ambiente em provisionamento ainda não
 * existe no provedor, e ambiente desativado não deve ser consultado — pedir
 * métrica dele produziria erro do provedor a cada rodada.
 *
 * Devolve `null` quando a coleta está desligada. Não é falha: é o estado normal
 * enquanto nenhum monitoramento estiver contratado, e quem chama não deve
 * tratar isso como erro nem registrar alarme.
 */
export async function sincronizarTelemetria(
  db: Banco,
  ctx: Contexto,
  organizationId: string,
  agora: Date,
): Promise<(ResultadoDaGravacao & { adaptador: string; confiavel: boolean }) | null> {
  exigirGravacaoDeTelemetria(ctx);
  if (!organizationId) throw new Error('sincronizarTelemetria exige a organização explícita.');
  if (!monitoramentoAtivo()) {
    log.info('telemetria.coleta_desligada', { organizationId });
    return null;
  }

  const ambientes = db.query<LinhaAmbienteMonitorado>(
    `SELECT id, instancia_identificador, provedor, regiao
       FROM environments
      WHERE organization_id = ?
        AND excluido_em IS NULL
        AND status IN ('ATIVO', 'EM_MANUTENCAO')
      ORDER BY nome COLLATE NOCASE ASC`,
    [organizationId],
  );
  if (ambientes.length === 0) {
    return {
      gravadas: 0,
      repetidas: 0,
      adaptador: portaMonitoramento().adaptador,
      confiavel: false,
    };
  }

  const recursos = db.query<LinhaRecursoMonitorado>(
    `SELECT r.id, r.environment_id, r.tipo, r.unidade, r.quantidade_contratada
       FROM resources r
       JOIN environments e
         ON e.id = r.environment_id AND e.organization_id = r.organization_id
      WHERE r.organization_id = ?
        AND r.excluido_em IS NULL
        AND e.excluido_em IS NULL
        AND e.status IN ('ATIVO', 'EM_MANUTENCAO')`,
    [organizationId],
  );

  const porAmbiente = new Map<string, AmbienteMonitorado['recursos'][number][]>();
  for (const r of recursos) {
    const lista = porAmbiente.get(r.environment_id) ?? [];
    lista.push({
      id: r.id,
      metrica: eMetricaMonitorada(r.tipo) ? r.tipo : 'OUTRO',
      unidade: r.unidade,
      quantidadeContratada: Number(r.quantidade_contratada),
    });
    porAmbiente.set(r.environment_id, lista);
  }

  const pedido: AmbienteMonitorado[] = ambientes.map((a) => ({
    id: a.id,
    instanciaIdentificador: a.instancia_identificador,
    provedor: a.provedor,
    regiao: a.regiao,
    recursos: porAmbiente.get(a.id) ?? [],
  }));

  const porta = portaMonitoramento();
  const coleta = await coletarConsumo(pedido);
  // Duas afirmações têm de concordar para a amostra valer na Central: o
  // adaptador diz que faz operação real **e** a coleta se declara confiável.
  // Um adaptador futuro que marque `confiavel: true` sem ler provedor nenhum
  // não passa por aqui.
  const confiavel = coleta.confiavel && porta.realizaOperacaoReal;
  // Amostra de ambiente que não foi pedido é descartada: adaptador de
  // fornecedor que devolva mais do que se perguntou não escreve na empresa
  // errada por aqui.
  const permitidos = new Set(pedido.map((a) => a.id));
  const amostras: AmostraDeConsumo[] = coleta.amostras.filter((a) => permitidos.has(a.ambienteId));
  const resultado = gravarColeta(
    db,
    ctx,
    organizationId,
    { ...coleta, amostras, confiavel },
    agora,
  );

  return { ...resultado, adaptador: coleta.adaptador, confiavel };
}
