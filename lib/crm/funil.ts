/**
 * Funil comercial do CRM (seção 6.2, itens 7 e 8; tarefa 3.5).
 *
 * Três coisas, e só estas três:
 *
 *  1. **mover o interessado de etapa**, respeitando as transições válidas do
 *     mapa único de D-006;
 *  2. **exigir motivo de perda** quando a etapa de destino é `PERDIDO`;
 *  3. **registrar a previsão de fechamento**, que é estimativa comercial e
 *     não compromisso contratual.
 *
 * E a leitura que mostra o resultado disso: `funilDoCrm`, as etapas em ordem
 * com quantas linhas estão em cada uma.
 *
 * ---------------------------------------------------------------------------
 * A etapa não é coluna. Nunca foi.
 * ---------------------------------------------------------------------------
 * O banco guarda `leads.status`, e a etapa do funil é derivada dele por
 * `lib/dominio/lead-status.ts` (D-006). Então mover de etapa é gravar status,
 * e agrupar por etapa é agrupar por status e somar as etapas em memória — não
 * é um `CASE` escrito de novo em SQL, que seria a segunda definição do mapa
 * esperando divergir da primeira.
 *
 * ---------------------------------------------------------------------------
 * O que este módulo deliberadamente não faz
 * ---------------------------------------------------------------------------
 * **`GANHO` não cria cliente e não libera nada.** A conversão do lead em
 * `Organization` cliente é a tarefa 3.8, e o acesso ao sistema de leilões
 * depende de contrato formalizado e provisionamento concluído (seção 2 e
 * seção 14, item 18). Chegar ao fim do funil é decisão comercial, não
 * provisionamento — e é por isso que a função abaixo grava um status e nada
 * mais.
 *
 * **Rascunho não se move.** Cadastro em `RASCUNHO` está fora do funil: ele é
 * do interessado, que ainda vai enviá-lo. O `CHECK` de `006_cadastro.sql`
 * aliás recusaria o UPDATE (enviado exige data de envio e protocolo), e o erro
 * chegaria à tela como falha de banco em vez de recusa com motivo.
 */
import type { Banco } from '../db/driver.ts';
import { repositorio } from '../db/repositorio.ts';
import { escopoDeDados, type Contexto } from '../tenant/contexto.ts';
import { exigirPermissao } from '../auth/rbac.ts';
import { registrarAlteracao, type Ator, type Origem } from '../auditoria.ts';
import {
  ETAPAS_CRM,
  eFechado,
  entraNoFunil,
  etapaCrm,
  rotuloDaEtapa,
  exigeMotivoDePerda,
  rotuloInterno,
  rotuloPublico,
  transicaoPermitida,
  transicoesValidas,
  STATUS_LEAD,
  eStatusLead,
  type EtapaCrm,
  type StatusLead,
} from '../dominio/lead-status.ts';
import { LIMITE_MOTIVO, LIMITE_ANOS_PREVISAO } from '../dominio/crm.ts';
import { dataDoDia } from '../dominio/formato.ts';
import { leadDaEquipe } from './gestao-lead.ts';
import { exigirAcessoDeBackoffice } from './interessados.ts';

/** Verbos da trilha, no padrão `entidade.acao` da auditoria. */
export const ACAO_FUNIL = {
  etapaAlterada: 'lead.etapa.alterada',
  previsaoAlterada: 'lead.previsao.alterada',
} as const;

const PERMISSAO = 'lead.editar';

/** Reexportado para quem já lia o limite daqui. A definição é do domínio. */
export { LIMITE_ANOS_PREVISAO } from '../dominio/crm.ts';

export type ContextoFunil = {
  ator: Ator;
  origem: Origem;
  agora?: Date;
};

export type MotivoFalhaFunil =
  | 'lead_inexistente'
  | 'status_invalido'
  | 'fora_do_funil'
  | 'transicao_invalida'
  | 'motivo_perda_ausente'
  | 'motivo_perda_invalido'
  | 'motivo_perda_detalhe_ausente'
  | 'motivo_perda_detalhe_longo'
  | 'outro_cadastro_aberto'
  | 'previsao_invalida'
  | 'previsao_no_passado'
  | 'previsao_distante';

export type ResultadoFunil =
  | { ok: true; alterou: boolean; status: StatusLead }
  | {
      ok: false;
      motivo: MotivoFalhaFunil;
      campo?: string;
      /** Só em `transicao_invalida`: o que a tela precisa para se corrigir. */
      de?: StatusLead;
      permitidos?: readonly StatusLead[];
    };

// ---------------------------------------------------------------------------
// Previsão de fechamento: validação compartilhada
// ---------------------------------------------------------------------------

type PrevisaoAferida =
  | { ok: true; valor: string | null }
  | { ok: false; motivo: MotivoFalhaFunil };

/**
 * Confere a previsão de fechamento. `null` e vazio significam "sem previsão".
 *
 * Três recusas, cada uma por um motivo próprio:
 *
 *  - **formato ou data inexistente** (`2026-02-31`): `GLOB` da migração pega o
 *    formato, e nada no banco pega 31 de fevereiro. Aqui pega.
 *  - **no passado**: previsão é estimativa do que vai acontecer. Data que já
 *    passou não é previsão, é erro de digitação — e manter a porta aberta
 *    estragaria o sinal de "previsão vencida" do funil, que existe justamente
 *    para mostrar o que o tempo deixou para trás.
 *  - **distante demais**: ver `LIMITE_ANOS_PREVISAO`.
 *
 * "Hoje" sai de `dataDoDia`, no fuso de Brasília, e não de
 * `toISOString().slice(0, 10)`: às 22h de um dia útil o UTC já virou amanhã, e
 * a previsão para hoje seria recusada como passado.
 */
function aferirPrevisao(bruto: string | null | undefined, agora: Date): PrevisaoAferida {
  if (bruto === null || bruto === undefined || bruto.trim() === '') {
    return { ok: true, valor: null };
  }
  const valor = bruto.trim();
  if (!/^\d{4}-\d{2}-\d{2}$/.test(valor)) return { ok: false, motivo: 'previsao_invalida' };

  // `new Date('2026-02-31')` não levanta: ele rola para 3 de março. A conferência
  // é comparar a data de volta com o que foi escrito.
  const momento = new Date(`${valor}T12:00:00.000Z`);
  if (Number.isNaN(momento.getTime())) return { ok: false, motivo: 'previsao_invalida' };
  if (momento.toISOString().slice(0, 10) !== valor) {
    return { ok: false, motivo: 'previsao_invalida' };
  }

  const hoje = dataDoDia(agora);
  if (valor < hoje) return { ok: false, motivo: 'previsao_no_passado' };

  const teto = new Date(`${hoje}T12:00:00.000Z`);
  teto.setUTCFullYear(teto.getUTCFullYear() + LIMITE_ANOS_PREVISAO);
  if (valor > teto.toISOString().slice(0, 10)) {
    return { ok: false, motivo: 'previsao_distante' };
  }

  return { ok: true, valor };
}

// ---------------------------------------------------------------------------
// Motivo de perda
// ---------------------------------------------------------------------------

export type MotivoDePerda = {
  id: string;
  chave: string;
  nome: string;
  descricao: string | null;
  exigeDetalhe: boolean;
};

type MotivoBruto = {
  id: string;
  chave: string;
  nome: string;
  descricao: string | null;
  exige_detalhe: number;
  ativo: number;
};

/**
 * Catálogo de motivos de perda em uso, na ordem configurada.
 *
 * Sem tenant de propósito (ver `009_crm.sql`): é vocabulário da Flex sobre a
 * própria operação. Motivo desativado não aparece aqui, mas continua legível
 * em lead já perdido — por isso `motivoDePerda` busca por id sem filtrar
 * `ativo`.
 */
export function motivosDePerdaAtivos(db: Banco, ctx: Contexto): MotivoDePerda[] {
  // Guarda própria (D-250): o catálogo não tem tenant, mas é vocabulário
  // comercial da Flex sobre a própria operação, e só o Painel o lê.
  exigirAcessoDeBackoffice(ctx);
  return db
    .query<MotivoBruto>(
      `SELECT id, chave, nome, descricao, exige_detalhe, ativo
         FROM motivos_perda
        WHERE ativo = 1
        ORDER BY ordem ASC, nome ASC`,
    )
    .map((m) => ({
      id: m.id,
      chave: m.chave,
      nome: m.nome,
      descricao: m.descricao,
      exigeDetalhe: m.exige_detalhe === 1,
    }));
}

/** Um motivo por id, ativo ou não. `null` quando o id não existe. */
export function motivoDePerda(
  db: Banco,
  ctx: Contexto,
  id: string,
): (MotivoDePerda & { ativo: boolean }) | null {
  exigirAcessoDeBackoffice(ctx);
  const m = db.one<MotivoBruto>(
    'SELECT id, chave, nome, descricao, exige_detalhe, ativo FROM motivos_perda WHERE id = ?',
    [id],
  );
  if (!m) return null;
  return {
    id: m.id,
    chave: m.chave,
    nome: m.nome,
    descricao: m.descricao,
    exigeDetalhe: m.exige_detalhe === 1,
    ativo: m.ativo === 1,
  };
}

// ---------------------------------------------------------------------------
// Mover de etapa
// ---------------------------------------------------------------------------

export type EntradaMovimento = {
  leadId: string;
  organizacao: string | null;
  /** Status de destino. A etapa é derivada dele (D-006). */
  para: StatusLead;
  motivoPerdaId?: string | null;
  motivoPerdaDetalhe?: string | null;
  /**
   * `undefined` deixa a previsão como está, `null` ou vazio a apaga, data a
   * grava. Mover de etapa e revisar a previsão costumam ser o mesmo gesto.
   */
  previsaoFechamentoEm?: string | null;
};

/**
 * Move o interessado de etapa do funil (seção 6.2).
 *
 * A ordem das conferências é deliberada: permissão e organização antes de
 * qualquer leitura, destino conhecido antes de ler o lead, e transição antes de
 * cobrar motivo de perda — cobrar motivo de uma transição que nem é permitida
 * faria a tela pedir à pessoa um dado que não vai ser usado.
 *
 * Sair de `PERDIDO` **apaga** o motivo registrado. Um lead que voltou para
 * análise com "perdido por preço" pendurado é um campo que mente; o que ele
 * teve fica na trilha, que é onde histórico mora.
 */
export function moverEtapa(
  db: Banco,
  ctx: Contexto,
  entrada: EntradaMovimento,
  contexto: ContextoFunil,
): ResultadoFunil {
  exigirPermissao(ctx, PERMISSAO);
  const organizacao = escopoDeDados(ctx, entrada.organizacao);
  const agora = contexto.agora ?? new Date();
  const iso = agora.toISOString();

  if (!eStatusLead(entrada.para)) {
    return { ok: false, motivo: 'status_invalido', campo: 'status' };
  }
  if (!entraNoFunil(entrada.para)) {
    // `RASCUNHO` é o único caso, e ele não é destino: quem envia o cadastro é
    // o interessado, pela Central.
    return { ok: false, motivo: 'fora_do_funil', campo: 'status' };
  }

  // `LEITURA_DENTRO_DA_TRANSACAO`: o lead lido decide a transição permitida, o
  // `antes` da trilha e o `status_em`. Fora da transação, duas mudanças de
  // etapa concorrentes gravavam um `valor_anterior` que não era o valor
  // substituído, e a etapa passava a contradizer a trilha (D-212).
  return db.transacao<ResultadoFunil>(() => {
    const lead = leadDaEquipe(db, ctx, entrada.leadId, organizacao);
    if (!lead) return { ok: false, motivo: 'lead_inexistente' };

    if (!entraNoFunil(lead.status)) {
      return { ok: false, motivo: 'fora_do_funil', campo: 'status' };
    }

    if (!transicaoPermitida(lead.status, entrada.para)) {
      return {
        ok: false,
        motivo: 'transicao_invalida',
        campo: 'status',
        de: lead.status,
        permitidos: transicoesValidas(lead.status),
      };
    }

    // Reabrir um cadastro fechado (`ARQUIVADO → EM_ANALISE`, `PERDIDO →
    // EM_ANALISE`, que o mapa de D-006 permite) esbarra em
    // `idx_leads_org_aberto` (`006_cadastro.sql`): um cadastro aberto por
    // empresa. Sem esta conferência o UPDATE morria em `UNIQUE constraint
    // failed` — 500 cru na ação de servidor, no caso corriqueiro da empresa
    // perdida que voltou e já tem cadastro novo. Lida **dentro** da transação,
    // porque é ela que decide a escrita (D-273).
    if (eFechado(lead.status) && !eFechado(entrada.para)) {
      const aberto = repositorio(db, ctx).lista<{ id: string }>('leads', {
        onde:
          "id <> ? AND excluido_em IS NULL AND status NOT IN ('GANHO','PERDIDO','ARQUIVADO')",
        parametros: [lead.id],
        colunas: ['id'],
        limite: 1,
        organizacao,
      });
      if (aberto.length > 0) {
        return { ok: false, motivo: 'outro_cadastro_aberto', campo: 'status' };
      }
    }

    const previsao = aferirPrevisao(entrada.previsaoFechamentoEm, agora);
    if (!previsao.ok) {
      return { ok: false, motivo: previsao.motivo, campo: 'previsaoFechamentoEm' };
    }

    // O motivo de perda é exigido pelo status de destino, não pelo de origem:
    // continuar em `PERDIDO` (reenvio do mesmo formulário) também passa por aqui,
    // e o gatilho de `009_crm.sql` recusaria o UPDATE que apagasse o motivo.
    let motivoId: string | null = lead.motivo_perda_id;
    let motivoDetalhe: string | null = lead.motivo_perda_detalhe;

    if (exigeMotivoDePerda(entrada.para)) {
      const escolhido = (entrada.motivoPerdaId ?? '').trim();
      if (escolhido === '') {
        return { ok: false, motivo: 'motivo_perda_ausente', campo: 'motivoPerda' };
      }
      const catalogo = motivoDePerda(db, ctx, escolhido);
      if (!catalogo || !catalogo.ativo) {
        return { ok: false, motivo: 'motivo_perda_invalido', campo: 'motivoPerda' };
      }

      const detalhe = (entrada.motivoPerdaDetalhe ?? '').trim();
      if (catalogo.exigeDetalhe && detalhe === '') {
        return { ok: false, motivo: 'motivo_perda_detalhe_ausente', campo: 'motivoPerdaDetalhe' };
      }
      if (detalhe.length > LIMITE_MOTIVO) {
        return { ok: false, motivo: 'motivo_perda_detalhe_longo', campo: 'motivoPerdaDetalhe' };
      }

      motivoId = catalogo.id;
      motivoDetalhe = detalhe === '' ? null : detalhe;
    } else {
      motivoId = null;
      motivoDetalhe = null;
    }

    const antes: Record<string, unknown> = {
      status: lead.status,
      previsao_fechamento_em: lead.previsao_fechamento_em,
      motivo_perda_id: lead.motivo_perda_id,
      motivo_perda_detalhe: lead.motivo_perda_detalhe,
    };
    const depois: Record<string, unknown> = {
      status: entrada.para,
      // Previsão omitida na entrada fica como está: mover de etapa não é revisar
      // a previsão, e apagá-la por omissão perderia dado sem ninguém pedir.
      previsao_fechamento_em:
        entrada.previsaoFechamentoEm === undefined ? lead.previsao_fechamento_em : previsao.valor,
      motivo_perda_id: motivoId,
      motivo_perda_detalhe: motivoDetalhe,
    };

    const mudou = Object.keys(depois).some((k) => (antes[k] ?? null) !== (depois[k] ?? null));
    if (!mudou) return { ok: true, alterou: false, status: lead.status };

    const mudouDeStatus = entrada.para !== lead.status;
    repositorio(db, ctx).atualizar(
      'leads',
      lead.id,
      {
        status: entrada.para,
        previsao_fechamento_em: depois.previsao_fechamento_em as string | null,
        motivo_perda_id: depois.motivo_perda_id as string | null,
        motivo_perda_detalhe: depois.motivo_perda_detalhe as string | null,
        atualizado_em: iso,
        // `status_em` é a data da última mudança de etapa, e a fila ordena por
        // ela ("Última mudança"). Corrigir só a previsão não é movimento de
        // funil, então não reordena a fila.
        ...(mudouDeStatus ? { status_em: iso } : {}),
      },
      organizacao,
    );

    // A trilha entra na mesma transação da alteração que ela descreve: falha
    // entre as duas deixaria o lead em outra etapa sem autor, data e par de
    // valores, contra a seção 8 (ver D-256).
    registrarAlteracao(
      db,
      {
        ator: contexto.ator,
        origem: contexto.origem,
        organizationId: organizacao,
        acao: ACAO_FUNIL.etapaAlterada,
        entidade: 'leads',
        entidadeId: lead.id,
        antes,
        depois,
        // A trilha é lida por gente: etapa e rótulo público dizem o que mudou
        // para a equipe e o que o interessado passou a ver, que é a pergunta
        // que aparece quando alguém reclama do status na Central.
        // `etapaDestino` e não `etapaNova`: `campoSensivel` redige qualquer
        // nome que **contenha** "pan" (de PAN, o número do cartão), e
        // "eta**pan**ova" contém. A guarda está certa; o nome do campo é que
        // estava errado — e o sintoma era a trilha gravar "[redigido]" no
        // lugar da etapa.
        detalhe: {
          etapaAnterior: etapaCrm(lead.status),
          etapaDestino: etapaCrm(entrada.para),
          statusPublico: rotuloPublico(entrada.para),
        },
      },
      agora,
    );

    return { ok: true, alterou: true, status: entrada.para };
  });
}

// ---------------------------------------------------------------------------
// Previsão de fechamento, sem mexer na etapa
// ---------------------------------------------------------------------------

export type EntradaPrevisao = {
  leadId: string;
  organizacao: string | null;
  /** `null` ou vazio apaga a previsão. */
  previsaoFechamentoEm: string | null;
};

/**
 * Registra ou apaga a previsão de fechamento (seção 6.2, item 8).
 *
 * Função à parte da anterior porque é outro gesto: a equipe revisa a data
 * prevista sem que a negociação tenha andado de etapa. Mesma conferência de
 * data, para que o funil não tenha duas noções de previsão válida.
 */
export function definirPrevisaoFechamento(
  db: Banco,
  ctx: Contexto,
  entrada: EntradaPrevisao,
  contexto: ContextoFunil,
): ResultadoFunil {
  exigirPermissao(ctx, PERMISSAO);
  const organizacao = escopoDeDados(ctx, entrada.organizacao);
  const agora = contexto.agora ?? new Date();

  const previsao = aferirPrevisao(entrada.previsaoFechamentoEm, agora);
  if (!previsao.ok) {
    return { ok: false, motivo: previsao.motivo, campo: 'previsaoFechamentoEm' };
  }

  // `LEITURA_DENTRO_DA_TRANSACAO`: a previsão lida decide o `antes` da trilha,
  // e precisa ser a mesma linha que o UPDATE substitui (D-212).
  return db.transacao<ResultadoFunil>(() => {
    const lead = leadDaEquipe(db, ctx, entrada.leadId, organizacao);
    if (!lead) return { ok: false, motivo: 'lead_inexistente' };

    if ((lead.previsao_fechamento_em ?? null) === previsao.valor) {
      return { ok: true, alterou: false, status: lead.status };
    }

    const iso = agora.toISOString();
    repositorio(db, ctx).atualizar(
      'leads',
      lead.id,
      { previsao_fechamento_em: previsao.valor, atualizado_em: iso },
      organizacao,
    );

    // Alteração e trilha na mesma transação, pelo motivo de `moverEtapa`.
    registrarAlteracao(
      db,
      {
        ator: contexto.ator,
        origem: contexto.origem,
        organizationId: organizacao,
        acao: ACAO_FUNIL.previsaoAlterada,
        entidade: 'leads',
        entidadeId: lead.id,
        antes: { previsao_fechamento_em: lead.previsao_fechamento_em },
        depois: { previsao_fechamento_em: previsao.valor },
      },
      agora,
    );

    return { ok: true, alterou: true, status: lead.status };
  });
}

// ---------------------------------------------------------------------------
// Leitura: o funil por etapa
// ---------------------------------------------------------------------------

export type LinhaDeStatus = {
  status: StatusLead;
  /** Rótulo interno: distingue `EM_ANALISE` de `AGUARDANDO_DOCUMENTOS`. */
  rotulo: string;
  total: number;
};

export type ColunaDoFunil = {
  etapa: EtapaCrm;
  rotulo: string;
  total: number;
  /** Os status que caem nesta etapa e têm pelo menos uma linha. */
  status: LinhaDeStatus[];
  /** Sem responsável aberto em `lead_atribuicoes`: é a fila que ninguém pegou. */
  semResponsavel: number;
  /** Previsão que já passou. Sempre 0 em etapa fechada (ver comentário). */
  previsaoVencida: number;
  /** A previsão mais próxima daqui para frente, se houver. */
  proximaPrevisao: string | null;
};

export type FunilDoCrm = {
  colunas: ColunaDoFunil[];
  /** Em etapa aberta: nem ganho, nem perdido, nem arquivado. */
  emAberto: number;
  /** Rascunhos: começaram o cadastro e não enviaram. Fora do funil (D-006). */
  foraDoFunil: number;
  /** Dia de referência das contas de previsão, no fuso da operação. */
  hoje: string;
};

type AgregadoBruto = {
  status: string;
  total: number;
  sem_responsavel: number;
  previsao_vencida: number;
  proxima_previsao: string | null;
};

/**
 * O funil inteiro: uma coluna por etapa da seção 6.2, na ordem do mapa.
 *
 * Atravessa organizações de propósito, como a fila de `interessados.ts`, e pelo
 * mesmo porteiro (`exigirAcessoDeBackoffice`): escopo `FLEX` e `lead.ler`. O
 * funil da Flex é a visão de todas as empresas interessadas; sessão de cliente
 * é recusada antes de a consulta ser montada.
 *
 * Uma consulta só, agrupada por status, e a soma por etapa feita aqui. Etapa
 * sem nenhuma linha continua aparecendo, com zero: funil com coluna faltando
 * esconde exatamente o ponto onde o trabalho parou de fluir.
 */
export function funilDoCrm(db: Banco, ctx: Contexto, agora = new Date()): FunilDoCrm {
  exigirAcessoDeBackoffice(ctx);
  const hoje = dataDoDia(agora);

  const linhas = db.query<AgregadoBruto>(
    `SELECT l.status                                       AS status,
            COUNT(*)                                       AS total,
            SUM(CASE WHEN a.id IS NULL THEN 1 ELSE 0 END)  AS sem_responsavel,
            SUM(CASE WHEN l.previsao_fechamento_em IS NOT NULL
                      AND l.previsao_fechamento_em < ?
                     THEN 1 ELSE 0 END)                    AS previsao_vencida,
            MIN(CASE WHEN l.previsao_fechamento_em >= ?
                     THEN l.previsao_fechamento_em END)    AS proxima_previsao
       FROM leads l
       LEFT JOIN lead_atribuicoes a
              ON a.lead_id = l.id AND a.encerrada_em IS NULL
      WHERE l.excluido_em IS NULL
      GROUP BY l.status`,
    [hoje, hoje],
  );

  const porStatus = new Map<StatusLead, AgregadoBruto>();
  let foraDoFunil = 0;
  for (const linha of linhas) {
    // Status fora do catálogo não derruba a leitura: a contagem do funil não é
    // lugar de descobrir dado corrompido, e parar a tela inteira por uma linha
    // estranha é pior do que não contá-la. A escrita (`moverEtapa`) levanta,
    // porque lá o custo é inverso. Mesma divisão da fila.
    if (!eStatusLead(linha.status)) continue;
    porStatus.set(linha.status, linha);
    if (!entraNoFunil(linha.status)) foraDoFunil += linha.total;
  }

  const colunas: ColunaDoFunil[] = [];
  let emAberto = 0;

  for (const etapa of ETAPAS_CRM) {
    if (etapa === 'FORA_DO_FUNIL') continue;

    const statusDaEtapa = STATUS_LEAD.filter((s) => etapaCrm(s) === etapa);
    const coluna: ColunaDoFunil = {
      etapa,
      rotulo: rotuloDaEtapa(etapa),
      total: 0,
      status: [],
      semResponsavel: 0,
      previsaoVencida: 0,
      proximaPrevisao: null,
    };

    for (const status of statusDaEtapa) {
      const bruto = porStatus.get(status);
      if (!bruto || bruto.total === 0) continue;
      coluna.total += bruto.total;
      coluna.semResponsavel += bruto.sem_responsavel;
      // Etapa fechada não tem previsão vencida: a data ficou para trás porque o
      // negócio acabou, e marcá-la em vermelho mandaria a equipe cobrar o que
      // já foi decidido.
      // Pela mesma razão, etapa fechada também não tem *próxima* previsão: a
      // data continua gravada (sair de uma etapa não apaga previsão), mas
      // anunciar "próxima previsão" num negócio já ganho ou perdido é afirmar
      // um fechamento que não vai acontecer.
      if (!eFechado(status)) {
        coluna.previsaoVencida += bruto.previsao_vencida;
        if (
          bruto.proxima_previsao &&
          (coluna.proximaPrevisao === null || bruto.proxima_previsao < coluna.proximaPrevisao)
        ) {
          coluna.proximaPrevisao = bruto.proxima_previsao;
        }
      }
      coluna.status.push({ status, rotulo: rotuloInterno(status), total: bruto.total });
    }

    if (statusDaEtapa.every((s) => !eFechado(s))) emAberto += coluna.total;
    colunas.push(coluna);
  }

  return { colunas, emAberto, foraDoFunil, hoje };
}
