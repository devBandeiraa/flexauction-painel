/**
 * Classificação, responsável e origem do interessado (seção 6.2, item 3).
 *
 * As três coisas que a equipe comercial faz com um cadastro antes de trabalhá-lo:
 * dizer o quanto ele esquenta, dizer quem responde por ele, e dizer de onde ele
 * veio. Cada uma é uma função aqui, com a mesma forma das demais ações de
 * escrita do projeto: permissão, escopo de organização, transação, trilha.
 *
 * ---------------------------------------------------------------------------
 * Três regras que este módulo não negocia
 * ---------------------------------------------------------------------------
 *
 * **a organização vem conferida, nunca confiada.** A equipe da Flex atravessa
 * organizações, então toda função exige a organização explícita e a confere
 * contra o lead por `escopoDeDados` + repositório. Sessão de cliente que
 * mandasse o id de outra empresa levanta `AcessoCruzadoError` antes de
 * qualquer leitura.
 *
 * **o responsável é histórico, não campo.** Atribuir fecha a linha aberta de
 * `lead_atribuicoes` e abre outra, na mesma transação. Nunca há duas abertas —
 * o índice único parcial de `009_crm.sql` é quem garante, e o teste cobra. Quem
 * respondia pelo cadastro em março continua legível em dezembro.
 *
 * **nada aqui muda etapa, aprova ou libera acesso.** Classificar um lead como
 * quente não o move no funil (isso é a tarefa 3.5) e não cria contrato nem
 * acesso ao sistema de leilões (seção 2).
 *
 * ---------------------------------------------------------------------------
 * Por que o resultado é um objeto e não uma exceção
 * ---------------------------------------------------------------------------
 * Erro de permissão e acesso cruzado levantam, porque são defeito ou ataque.
 * Entrada inválida devolve `{ ok: false, motivo }`, porque é a pessoa digitando
 * — e a tela precisa do motivo para dizer o que corrigir, não de um stack.
 * Mesma divisão de `lib/cadastro/complementacao.ts`.
 */
import type { Banco } from '../db/driver.ts';
import { repositorio } from '../db/repositorio.ts';
import { escopoDeDados, type Contexto } from '../tenant/contexto.ts';
import { exigirPermissao } from '../auth/rbac.ts';
import { registrarEvento, registrarAlteracao, type Ator, type Origem } from '../auditoria.ts';
import { novoId } from '../dominio/id.ts';
import { eStatusLead, type StatusLead } from '../dominio/lead-status.ts';
import {
  eClassificacaoLead,
  eCanalOrigem,
  LIMITE_CAMPANHA,
  LIMITE_INDICADO_POR,
  LIMITE_MOTIVO,
  LIMITE_OBSERVACAO,
  LIMITE_UTM,
  type ClassificacaoLead,
  type CanalOrigem,
} from '../dominio/crm.ts';

/** Verbos da trilha. Um por operação, no padrão `entidade.acao` da auditoria. */
export const ACAO_CRM = {
  classificado: 'lead.classificacao.alterada',
  atribuido: 'lead.responsavel.atribuido',
  liberado: 'lead.responsavel.liberado',
  origemRegistrada: 'lead.origem.registrada',
} as const;

/** `lead.editar` cobre classificar e registrar origem; atribuir tem a própria. */
const PERMISSAO_EDITAR = 'lead.editar';
const PERMISSAO_ATRIBUIR = 'lead.atribuir';

// Os limites passaram para `lib/dominio/crm.ts` quando a tela da tarefa 3.3b
// precisou deles: componente de cliente não pode importar este módulo, que puxa
// o banco. Continuam exportados daqui para quem já os importava.
export {
  LIMITE_MOTIVO,
  LIMITE_CAMPANHA,
  LIMITE_INDICADO_POR,
  LIMITE_OBSERVACAO,
  LIMITE_UTM,
} from '../dominio/crm.ts';

export type ContextoCrm = {
  ator: Ator;
  origem: Origem;
  agora?: Date;
};

export type MotivoFalhaCrm =
  | 'lead_inexistente'
  | 'classificacao_invalida'
  | 'canal_invalido'
  | 'responsavel_inexistente'
  | 'responsavel_sem_permissao'
  | 'motivo_longo'
  | 'campo_longo';

export type ResultadoCrm =
  | { ok: true; alterou: boolean }
  | { ok: false; motivo: MotivoFalhaCrm; campo?: string };

/**
 * As colunas do lead que as regras comerciais leem antes de escrever.
 *
 * A previsão e o motivo de perda entram aqui porque `leadDaEquipe` é o leitor
 * único do lead para o módulo do funil também (tarefa 3.5). Dois leitores do
 * mesmo registro, cada um com a sua conferência de organização, é a duplicação
 * em que uma das duas esquece de conferir.
 */
export type LeadBruto = {
  id: string;
  organization_id: string;
  status: string;
  classificacao: string | null;
  previsao_fechamento_em: string | null;
  motivo_perda_id: string | null;
  motivo_perda_detalhe: string | null;
};

/**
 * As colunas que a consulta pede, nome por nome.
 *
 * Sem esta lista o repositório monta `SELECT *`, e o objeto em tempo de
 * execução vinha com as 36 colunas de `leads` — inclusive `representante_cpf`,
 * cujo acesso a 3.9b fez passar por `revelarCpfDoRepresentante`, com
 * `documento.sensivel.ler` e trilha. O tipo `LeadBruto` declarava sete campos e
 * escondia o resto, e bastava um `{...lead}` para um componente de cliente
 * (D-111) para o CPF ir no HTML. Achado 1 da revisão da 3.16.
 */
const COLUNAS_LEAD = [
  'id',
  'organization_id',
  'status',
  'classificacao',
  'previsao_fechamento_em',
  'motivo_perda_id',
  'motivo_perda_detalhe',
] as const;

function limpar(valor: string | null | undefined): string | null {
  if (typeof valor !== 'string') return null;
  const texto = valor.trim();
  return texto === '' ? null : texto;
}

/**
 * O lead, lido pelo repositório com a organização conferida.
 *
 * Status fora do catálogo levanta em vez de ser normalizado: aqui estamos
 * prestes a **escrever**, e escrever sobre uma linha que o domínio não entende
 * é como o dado corrompido se espalha. Na leitura da lista o mesmo caso cai em
 * `ARQUIVADO`, porque lá o custo de parar a fila inteira é maior.
 *
 * `lead.ler` é exigida aqui, e não só em quem chama: a função é exportada, e
 * três módulos a usam como leitor único do lead. Era o único leitor de lead da
 * superfície comercial sem conferência própria (achado 1 da revisão da 3.16).
 */
export function leadDaEquipe(
  db: Banco,
  ctx: Contexto,
  leadId: string,
  organizacao: string,
): (LeadBruto & { status: StatusLead }) | null {
  exigirPermissao(ctx, 'lead.ler');
  const lead = repositorio(db, ctx).um<LeadBruto>('leads', leadId, {
    organizacao,
    colunas: COLUNAS_LEAD,
  });
  if (!lead) return null;
  if (!eStatusLead(lead.status)) {
    throw new Error(`Status de lead desconhecido no banco: ${String(lead.status)}`);
  }
  return lead as LeadBruto & { status: StatusLead };
}

// ---------------------------------------------------------------------------
// Classificação
// ---------------------------------------------------------------------------

export type EntradaClassificacao = {
  leadId: string;
  organizacao: string | null;
  /** `null` desclassifica: "ainda não sei" é uma resposta legítima. */
  classificacao: ClassificacaoLead | null;
};

/**
 * Classifica o interessado em quente, morno ou frio (seção 6.2).
 *
 * Reclassificar para o mesmo valor devolve `alterou: false` e **não** grava
 * trilha: `registrarAlteracao` já descarta campo que não mudou, e uma trilha
 * cheia de "de QUENTE para QUENTE" esconde a mudança que interessa.
 */
export function classificarLead(
  db: Banco,
  ctx: Contexto,
  entrada: EntradaClassificacao,
  contexto: ContextoCrm,
): ResultadoCrm {
  exigirPermissao(ctx, PERMISSAO_EDITAR);
  const organizacao = escopoDeDados(ctx, entrada.organizacao);
  const agora = contexto.agora ?? new Date();

  const nova = entrada.classificacao;
  if (nova !== null && !eClassificacaoLead(nova)) {
    return { ok: false, motivo: 'classificacao_invalida', campo: 'classificacao' };
  }

  // `LEITURA_DENTRO_DA_TRANSACAO` (a regra está escrita em
  // `lib/propostas/montagem.ts`): a leitura que decide o `antes` da trilha mora
  // na mesma transação da escrita. Fora dela, duas classificações concorrentes
  // se sobrescreviam e o `valor_anterior` gravado não era o valor substituído —
  // e, quando a leitura velha coincidia com o valor pedido, a função devolvia
  // `alterou: false` e descartava a mudança sem trilha nenhuma (D-212).
  return db.transacao<ResultadoCrm>(() => {
    const lead = leadDaEquipe(db, ctx, entrada.leadId, organizacao);
    if (!lead) return { ok: false, motivo: 'lead_inexistente' };

    const anterior = eClassificacaoLead(lead.classificacao) ? lead.classificacao : null;
    if (anterior === nova) return { ok: true, alterou: false };

    repositorio(db, ctx).atualizar(
      'leads',
      lead.id,
      { classificacao: nova, atualizado_em: agora.toISOString() },
      organizacao,
    );
    registrarAlteracao(
      db,
      {
        ator: contexto.ator,
        origem: contexto.origem,
        organizationId: organizacao,
        acao: ACAO_CRM.classificado,
        entidade: 'leads',
        entidadeId: lead.id,
        antes: { classificacao: anterior },
        depois: { classificacao: nova },
      },
      agora,
    );

    return { ok: true, alterou: true };
  });
}

// ---------------------------------------------------------------------------
// Responsável
// ---------------------------------------------------------------------------

export type EntradaAtribuicao = {
  leadId: string;
  organizacao: string | null;
  /** `null` libera o cadastro: ele volta para a fila sem dono. */
  responsavelUserId: string | null;
  motivo?: string | null;
};

type CandidatoResponsavel = { id: string; nome: string; escopo: string; ativo: number };

/**
 * Atribui ou libera o responsável comercial (seção 6.2).
 *
 * O candidato é conferido **antes** de gravar, e por três coisas: existe, é da
 * Flex, e tem `lead.atribuir` em algum papel vivo. Sem isso o Painel aceitaria
 * pendurar um cadastro num usuário de cliente, que nunca o veria — a fila
 * ficaria com um dono que não existe do ponto de vista de quem trabalha nela.
 */
export function atribuirResponsavel(
  db: Banco,
  ctx: Contexto,
  entrada: EntradaAtribuicao,
  contexto: ContextoCrm,
): ResultadoCrm {
  exigirPermissao(ctx, PERMISSAO_ATRIBUIR);
  const organizacao = escopoDeDados(ctx, entrada.organizacao);
  const agora = contexto.agora ?? new Date();
  const iso = agora.toISOString();

  const motivo = limpar(entrada.motivo);
  if (motivo && motivo.length > LIMITE_MOTIVO) {
    return { ok: false, motivo: 'motivo_longo', campo: 'motivo' };
  }

  // `LEITURA_DENTRO_DA_TRANSACAO`: a atribuição aberta decide o `antes` da
  // trilha **e** qual linha encerrar. Lida fora da transação, duas atribuições
  // concorrentes gravavam "liberado, de Rita para ninguém" enquanto o cadastro
  // já era do Paulo; no sentido inverso, estouravam o índice único parcial de
  // `009_crm.sql` com um 500 cru em vez da recusa prevista (D-212).
  return db.transacao<ResultadoCrm>(() => {
    const lead = leadDaEquipe(db, ctx, entrada.leadId, organizacao);
    if (!lead) return { ok: false, motivo: 'lead_inexistente' };

    let candidato: CandidatoResponsavel | null = null;
    if (entrada.responsavelUserId) {
      candidato =
        db.one<CandidatoResponsavel>(
          'SELECT id, nome, escopo, ativo FROM users WHERE id = ? AND excluido_em IS NULL',
          [entrada.responsavelUserId],
        ) ?? null;
      if (!candidato || candidato.ativo !== 1) {
        return { ok: false, motivo: 'responsavel_inexistente', campo: 'responsavel' };
      }
      if (candidato.escopo !== 'FLEX' || !podeReceberLead(db, candidato.id)) {
        return { ok: false, motivo: 'responsavel_sem_permissao', campo: 'responsavel' };
      }
    }

    const aberta = atribuicaoAberta(db, ctx, lead.id, organizacao);
    const anteriorId = aberta?.responsavel_user_id ?? null;
    const anteriorNome = aberta?.responsavel_nome ?? null;
    if (anteriorId === (candidato?.id ?? null)) return { ok: true, alterou: false };

    // Fechar antes de abrir, na mesma transação: o índice único parcial de
    // `009_crm.sql` recusaria a segunda linha aberta, e é essa recusa que
    // prova que o histórico não pode ter dois donos ao mesmo tempo.
    if (aberta) {
      // `AND encerrada_em IS NULL` e a organização no `WHERE`, com a
      // conferência de `alteradas`: se a linha mudou entre a leitura e a
      // escrita, o estado lido não é mais o que se está substituindo e a
      // trilha mentiria.
      //
      // Levanta, e não devolve recusa: é corrida perdida, não entrada
      // inválida, e aí a transação inteira cai com a trilha dentro. Mesmo
      // critério de `exigirUmaLinha` em `lib/propostas/montagem.ts`. Numa só
      // conexão isto é inalcançável, porque a releitura acima acontece na
      // mesma transação; entre processos, o WAL costuma recusar antes com
      // `database is locked`, e esta é a rede por baixo dela.
      const { alteradas } = db.run(
        `UPDATE lead_atribuicoes
            SET encerrada_em = ?, encerrada_por_user_id = ?, atualizado_em = ?
          WHERE id = ? AND encerrada_em IS NULL AND organization_id = ?`,
        [iso, contexto.ator.userId ?? null, iso, aberta.id, organizacao],
      );
      if (alteradas !== 1) {
        throw new Error(
          `Encerramento da atribuição ${aberta.id} não alcançou a linha: ela foi ` +
            'encerrada entre a leitura e a escrita. Releia e refaça.',
        );
      }
    }
    if (candidato) {
      repositorio(db, ctx).inserir(
        'lead_atribuicoes',
        {
          id: novoId('lat'),
          lead_id: lead.id,
          responsavel_user_id: candidato.id,
          responsavel_nome: candidato.nome,
          atribuida_em: iso,
          atribuida_por_user_id: contexto.ator.userId ?? null,
          motivo,
          criado_em: iso,
          atualizado_em: iso,
        },
        organizacao,
      );
    }
    registrarEvento(
      db,
      {
        ator: contexto.ator,
        origem: contexto.origem,
        organizationId: organizacao,
        acao: candidato ? ACAO_CRM.atribuido : ACAO_CRM.liberado,
        entidade: 'lead_atribuicoes',
        entidadeId: lead.id,
        campo: 'responsavel_user_id',
        valorAnterior: anteriorId,
        valorNovo: candidato?.id ?? null,
        // Os nomes vão junto porque a trilha é lida por gente: dois ids opacos
        // não dizem que o cadastro passou da Rita para o Paulo.
        detalhe: {
          responsavelAnterior: anteriorNome,
          responsavelNovo: candidato?.nome ?? null,
          motivo,
        },
      },
      agora,
    );

    return { ok: true, alterou: true };
  });
}

/** Tem `lead.atribuir` por algum papel de escopo Flex ainda vigente. */
function podeReceberLead(db: Banco, userId: string): boolean {
  const linha = db.one<{ n: number }>(
    `SELECT COUNT(*) AS n
       FROM memberships m
       JOIN roles r ON r.id = m.role_id AND r.escopo = 'FLEX'
       JOIN role_permissions rp ON rp.role_id = r.id
       JOIN permissions p ON p.id = rp.permission_id AND p.chave = ?
      WHERE m.user_id = ? AND m.revogado_em IS NULL`,
    [PERMISSAO_ATRIBUIR, userId],
  );
  return (linha?.n ?? 0) > 0;
}

export type AtribuicaoAberta = {
  id: string;
  responsavel_user_id: string | null;
  responsavel_nome: string;
  atribuida_em: string;
  motivo: string | null;
};

/**
 * A linha de responsabilidade em aberto, ou nada se o cadastro está na fila.
 *
 * A organização entrou na assinatura na tarefa 3.16 (achado 2 da revisão).
 * `lead_atribuicoes` é tabela multiempresa, e a consulta ia por `db.one` cru,
 * sem `organization_id` no `WHERE` — escapava do repositório **e** da
 * heurística de `consultaCrua`, as duas defesas do limite "filtro por
 * organização no servidor em toda consulta". A irmã `historicoDeAtribuicoes`
 * já fazia certo, e esta passa a seguir o mesmo molde.
 */
export function atribuicaoAberta(
  db: Banco,
  ctx: Contexto,
  leadId: string,
  organizacao: string | null,
): AtribuicaoAberta | null {
  exigirPermissao(ctx, 'lead.ler');
  const org = escopoDeDados(ctx, organizacao);
  return (
    db.one<AtribuicaoAberta>(
      `SELECT id, responsavel_user_id, responsavel_nome, atribuida_em, motivo
         FROM lead_atribuicoes
        WHERE lead_id = ? AND organization_id = ? AND encerrada_em IS NULL`,
      [leadId, org],
    ) ?? null
  );
}

export type LinhaHistoricoAtribuicao = AtribuicaoAberta & { encerrada_em: string | null };

/** Histórico de responsáveis, do mais recente para o mais antigo. */
export function historicoDeAtribuicoes(
  db: Banco,
  ctx: Contexto,
  leadId: string,
  organizacao: string | null,
): LinhaHistoricoAtribuicao[] {
  exigirPermissao(ctx, 'lead.ler');
  const org = escopoDeDados(ctx, organizacao);
  return db.query<LinhaHistoricoAtribuicao>(
    `SELECT id, responsavel_user_id, responsavel_nome, atribuida_em, motivo, encerrada_em
       FROM lead_atribuicoes
      WHERE lead_id = ? AND organization_id = ?
      ORDER BY atribuida_em DESC, id DESC`,
    [leadId, org],
  );
}

// ---------------------------------------------------------------------------
// Origem e campanha
// ---------------------------------------------------------------------------

export type EntradaOrigem = {
  leadId: string;
  organizacao: string | null;
  canal: CanalOrigem;
  campanha?: string | null;
  indicadoPor?: string | null;
  observacao?: string | null;
  utm?: {
    source?: string | null;
    medium?: string | null;
    campaign?: string | null;
    term?: string | null;
    content?: string | null;
  } | null;
};

type OrigemBruta = {
  id: string;
  canal: string;
  campanha: string | null;
  indicado_por: string | null;
  observacao: string | null;
  utm_source: string | null;
  utm_medium: string | null;
  utm_campaign: string | null;
  utm_term: string | null;
  utm_content: string | null;
};

/**
 * Registra de onde o interessado veio (seção 6.2).
 *
 * Uma linha por cadastro, criada ou atualizada — o índice único de
 * `lead_origens.lead_id` existe justamente para que não haja duas respostas
 * divergentes para "de onde veio", que o relatório de conversão da fase 7
 * contaria em dobro.
 */
export function registrarOrigem(
  db: Banco,
  ctx: Contexto,
  entrada: EntradaOrigem,
  contexto: ContextoCrm,
): ResultadoCrm {
  exigirPermissao(ctx, PERMISSAO_EDITAR);
  const organizacao = escopoDeDados(ctx, entrada.organizacao);
  const agora = contexto.agora ?? new Date();
  const iso = agora.toISOString();

  if (!eCanalOrigem(entrada.canal)) {
    return { ok: false, motivo: 'canal_invalido', campo: 'canal' };
  }

  const campos: Array<[string, string | null, number]> = [
    ['campanha', limpar(entrada.campanha), LIMITE_CAMPANHA],
    ['indicado_por', limpar(entrada.indicadoPor), LIMITE_INDICADO_POR],
    ['observacao', limpar(entrada.observacao), LIMITE_OBSERVACAO],
    ['utm_source', limpar(entrada.utm?.source), LIMITE_UTM],
    ['utm_medium', limpar(entrada.utm?.medium), LIMITE_UTM],
    ['utm_campaign', limpar(entrada.utm?.campaign), LIMITE_UTM],
    ['utm_term', limpar(entrada.utm?.term), LIMITE_UTM],
    ['utm_content', limpar(entrada.utm?.content), LIMITE_UTM],
  ];
  for (const [nome, valor, limite] of campos) {
    if (valor && valor.length > limite) return { ok: false, motivo: 'campo_longo', campo: nome };
  }

  // `LEITURA_DENTRO_DA_TRANSACAO`: a origem atual decide o `antes` de cada
  // campo da trilha e se a escrita é `INSERT` ou `UPDATE`. Fora da transação,
  // duas requisições concorrentes inseriam duas origens para o mesmo cadastro,
  // e a trilha de uma delas descrevia um estado que nunca existiu (D-212).
  return db.transacao<ResultadoCrm>(() => {
    const lead = leadDaEquipe(db, ctx, entrada.leadId, organizacao);
    if (!lead) return { ok: false, motivo: 'lead_inexistente' };

    const atual = origemDoLead(db, ctx, lead.id, organizacao);
    const valores: Record<string, string | null> = { canal: entrada.canal };
    for (const [nome, valor] of campos) valores[nome] = valor;
    const depois: Record<string, unknown> = { ...valores };

    const antes: Record<string, unknown> = atual
      ? {
          canal: atual.canal,
          campanha: atual.campanha,
          indicado_por: atual.indicado_por,
          observacao: atual.observacao,
          utm_source: atual.utm_source,
          utm_medium: atual.utm_medium,
          utm_campaign: atual.utm_campaign,
          utm_term: atual.utm_term,
          utm_content: atual.utm_content,
        }
      : Object.fromEntries(Object.keys(depois).map((k) => [k, null]));

    const mudou = Object.keys(depois).some((k) => (antes[k] ?? null) !== (depois[k] ?? null));
    if (atual && !mudou) return { ok: true, alterou: false };

    if (atual) {
      repositorio(db, ctx).atualizar(
        'lead_origens',
        atual.id,
        { ...valores, atualizado_em: iso },
        organizacao,
      );
    } else {
      repositorio(db, ctx).inserir(
        'lead_origens',
        {
          id: novoId('lor'),
          lead_id: lead.id,
          ...valores,
          registrada_por_user_id: contexto.ator.userId ?? null,
          criado_em: iso,
          atualizado_em: iso,
        },
        organizacao,
      );
    }

    // Uma linha de trilha por campo mudado, e não um evento com o objeto
    // inteiro: a seção 8 pede valor anterior e valor novo, e isso só existe
    // por campo.
    registrarAlteracao(
      db,
      {
        ator: contexto.ator,
        origem: contexto.origem,
        organizationId: organizacao,
        acao: ACAO_CRM.origemRegistrada,
        entidade: 'lead_origens',
        entidadeId: lead.id,
        antes,
        depois,
      },
      agora,
    );

    return { ok: true, alterou: true };
  });
}

/**
 * A origem registrada do cadastro, se houver.
 *
 * A organização entrou na assinatura na tarefa 3.16, pelo mesmo motivo de
 * `atribuicaoAberta`: `lead_origens` é multiempresa e a consulta corria sem
 * filtro de empresa.
 */
export function origemDoLead(
  db: Banco,
  ctx: Contexto,
  leadId: string,
  organizacao: string | null,
): OrigemBruta | null {
  exigirPermissao(ctx, 'lead.ler');
  const org = escopoDeDados(ctx, organizacao);
  return (
    db.one<OrigemBruta>(
      `SELECT id, canal, campanha, indicado_por, observacao,
              utm_source, utm_medium, utm_campaign, utm_term, utm_content
         FROM lead_origens
        WHERE lead_id = ? AND organization_id = ?`,
      [leadId, org],
    ) ?? null
  );
}
