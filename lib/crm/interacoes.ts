/**
 * Contatos, reuniões, notas, tarefas e histórico do interessado (seção 6.2,
 * item 4).
 *
 * É a linha do tempo do cadastro: o que a equipe comercial fez, quando, com
 * quem e o que ficou para fazer. Quatro tipos numa tabela (`lead_interacoes`,
 * migração `009_crm.sql`), porque o uso dos quatro é o mesmo — ler o histórico
 * em ordem — e separá-los obrigaria a unir quatro consultas para montar a tela
 * que a seção pede.
 *
 * ---------------------------------------------------------------------------
 * Quatro regras que este módulo não negocia
 * ---------------------------------------------------------------------------
 *
 * **a organização vem conferida, nunca confiada, e o cadastro também.** O id
 * do lead chega da requisição; a organização dona é conferida pelo
 * repositório, que já exige o escopo resolvido por `escopoDeDados`. E toda
 * função que recebe id de interação recorta também pelo lead da tela: dentro
 * de uma empresa, o histórico de um cadastro não é alcançável pela ficha de
 * outro (D-269, na direção de D-262/D-263). Sessão de cliente não alcança nada
 * daqui: isto é superfície de Painel, e a permissão é `lead.editar`, que o
 * catálogo de `001_base.sql` descreve como "classificar, mover de etapa e
 * **registrar interação**" — nenhuma permissão nova foi inventada.
 *
 * **o que aconteceu não acontece no futuro.** `ocorrida_em` depois de agora é
 * recusado. Contato "feito" amanhã é erro de digitação, e ele envenena o
 * histórico justamente onde ele serve: na ordem dos fatos. Agendamento é o
 * outro campo (`agendada_em`), e esse pode ser futuro — é para isso que existe.
 *
 * **registro não se reescreve.** Não há função de editar texto de interação.
 * Quem errou exclui (exclusão lógica, com motivo e trilha) e registra de novo.
 * Histórico que pode ser reescrito em silêncio não é histórico; e o caminho
 * excluir + registrar deixa as duas pontas legíveis na auditoria (D-108).
 *
 * **nada aqui muda etapa, aprova nem libera acesso.** Marcar reunião não move
 * o lead no funil — isso é a tarefa 3.5 — e não cria cliente, contrato nem
 * acesso ao sistema de leilões (seção 2).
 *
 * ---------------------------------------------------------------------------
 * O que é interno e o que o interessado vê
 * ---------------------------------------------------------------------------
 * Tudo aqui é interno ao Painel. O que o interessado deve ler vive em
 * `lead_pendencias.descricao` (migração `006`), escrito para ele. Uma nota
 * sobre desconto ou sobre a disposição do comprador não pode vazar para a
 * Central — por isso nenhuma função deste módulo é chamada de lá, e o
 * `exigirPermissao` com permissão de área `PAINEL` é o que garante.
 */
import type { Banco } from '../db/driver.ts';
import { repositorio } from '../db/repositorio.ts';
import { escopoDeDados, type Contexto } from '../tenant/contexto.ts';
import { exigirPermissao } from '../auth/rbac.ts';
import { registrarAlteracao, registrarEvento, type Ator, type Origem } from '../auditoria.ts';
import { novoId } from '../dominio/id.ts';
import {
  eCanalInteracao,
  eStatusTarefa,
  eTipoInteracao,
  LIMITE_ASSUNTO,
  LIMITE_HISTORICO,
  LIMITE_DESCRICAO,
  LIMITE_MOTIVO,
  type CanalInteracao,
  type StatusTarefa,
  type TipoInteracao,
} from '../dominio/crm.ts';

/** Verbos da trilha, no padrão `entidade.acao` da auditoria. */
export const ACAO_INTERACAO = {
  registrada: 'lead.interacao.registrada',
  tarefaAlterada: 'lead.tarefa.status.alterado',
  excluida: 'lead.interacao.excluida',
} as const;

/** `lead.editar` cobre registrar interação (catálogo de `001_base.sql`). */
const PERMISSAO_EDITAR = 'lead.editar';
const PERMISSAO_LER = 'lead.ler';

export type ContextoInteracao = {
  ator: Ator;
  origem: Origem;
  agora?: Date;
};

export type MotivoFalhaInteracao =
  | 'lead_inexistente'
  | 'interacao_inexistente'
  | 'tipo_invalido'
  | 'canal_invalido'
  | 'canal_obrigatorio'
  | 'canal_nao_se_aplica'
  | 'assunto_obrigatorio'
  | 'campo_longo'
  | 'data_invalida'
  | 'ocorrencia_no_futuro'
  | 'agendamento_obrigatorio'
  | 'responsavel_invalido'
  | 'nao_e_tarefa'
  | 'status_invalido';

export type ResultadoInteracao =
  | { ok: true; interacaoId: string; alterou: boolean }
  | { ok: false; motivo: MotivoFalhaInteracao; campo?: string };

function limpar(valor: string | null | undefined): string | null {
  if (typeof valor !== 'string') return null;
  const texto = valor.trim();
  return texto === '' ? null : texto;
}

/**
 * Data e hora em ISO-8601, normalizada para UTC.
 *
 * `new Date('qualquer coisa')` devolve `Invalid Date` em vez de levantar, e
 * `toISOString()` sobre ele é que levanta — longe de onde o valor entrou.
 * Aqui a recusa acontece na entrada, com motivo.
 */
function instante(valor: string | Date | null | undefined): string | null | 'invalido' {
  if (valor === null || valor === undefined || valor === '') return null;
  const data = valor instanceof Date ? valor : new Date(valor);
  if (Number.isNaN(data.getTime())) return 'invalido';
  return data.toISOString();
}

// ---------------------------------------------------------------------------
// Registro
// ---------------------------------------------------------------------------

export type EntradaInteracao = {
  leadId: string;
  organizacao: string | null;
  tipo: TipoInteracao;
  /** Só contato e reunião têm canal; nota e tarefa recusam. */
  canal?: CanalInteracao | null;
  assunto: string;
  descricao?: string | null;
  /** Quando aconteceu. Nunca no futuro. */
  ocorridaEm?: string | Date | null;
  /** Quando vai acontecer (reunião) ou até quando (prazo da tarefa). */
  agendadaEm?: string | Date | null;
  /** Só tarefa: quem na Flex ficou com ela. */
  tarefaResponsavelUserId?: string | null;
};

type LeadDono = { id: string; organization_id: string };

/** O lead, com a organização conferida pelo repositório. */
function leadDaEquipe(
  db: Banco,
  ctx: Contexto,
  leadId: string,
  organizacao: string,
): LeadDono | null {
  return repositorio(db, ctx).um<LeadDono>('leads', leadId, {
    organizacao,
    colunas: ['id', 'organization_id'],
  });
}

/**
 * Registra um contato, uma reunião, uma nota ou uma tarefa (seção 6.2).
 *
 * As exigências por tipo repetem os `CHECK` de `009_crm.sql` de propósito: o
 * banco é a garantia última, mas quem digitou precisa de um motivo em
 * português, e não de um `SQLITE_CONSTRAINT` subindo pela tela. As duas
 * camadas conferem a mesma regra, e o teste prova que a ordem não importa.
 */
export function registrarInteracao(
  db: Banco,
  ctx: Contexto,
  entrada: EntradaInteracao,
  contexto: ContextoInteracao,
): ResultadoInteracao {
  exigirPermissao(ctx, PERMISSAO_EDITAR);
  const organizacao = escopoDeDados(ctx, entrada.organizacao);
  const agora = contexto.agora ?? new Date();
  const iso = agora.toISOString();

  if (!eTipoInteracao(entrada.tipo)) {
    return { ok: false, motivo: 'tipo_invalido', campo: 'tipo' };
  }
  const tipo = entrada.tipo;

  const assunto = limpar(entrada.assunto);
  if (!assunto) return { ok: false, motivo: 'assunto_obrigatorio', campo: 'assunto' };
  if (assunto.length > LIMITE_ASSUNTO) {
    return { ok: false, motivo: 'campo_longo', campo: 'assunto' };
  }

  const descricao = limpar(entrada.descricao);
  if (descricao && descricao.length > LIMITE_DESCRICAO) {
    return { ok: false, motivo: 'campo_longo', campo: 'descricao' };
  }

  // Canal: obrigatório no contato (sem ele o registro não reconstitui nada),
  // opcional na reunião, recusado em nota e tarefa.
  const canalBruto = limpar(entrada.canal);
  let canal: CanalInteracao | null = null;
  if (canalBruto !== null) {
    if (!eCanalInteracao(canalBruto)) {
      return { ok: false, motivo: 'canal_invalido', campo: 'canal' };
    }
    if (tipo === 'NOTA' || tipo === 'TAREFA') {
      return { ok: false, motivo: 'canal_nao_se_aplica', campo: 'canal' };
    }
    canal = canalBruto;
  } else if (tipo === 'CONTATO') {
    return { ok: false, motivo: 'canal_obrigatorio', campo: 'canal' };
  }

  // Nota é escrita agora, por definição: o campo não é oferecido e o valor é o
  // instante do registro. Contato sem hora informada também cai em agora, que
  // é o caso comum ("acabei de ligar").
  let ocorridaEm: string | null;
  if (tipo === 'NOTA') {
    ocorridaEm = iso;
  } else {
    const lida = instante(entrada.ocorridaEm);
    if (lida === 'invalido') return { ok: false, motivo: 'data_invalida', campo: 'ocorridaEm' };
    ocorridaEm = lida ?? (tipo === 'CONTATO' ? iso : null);
  }
  if (ocorridaEm !== null && ocorridaEm > iso) {
    return { ok: false, motivo: 'ocorrencia_no_futuro', campo: 'ocorridaEm' };
  }

  const agendadaEm = instante(entrada.agendadaEm);
  if (agendadaEm === 'invalido') {
    return { ok: false, motivo: 'data_invalida', campo: 'agendadaEm' };
  }
  if (tipo === 'REUNIAO' && agendadaEm === null) {
    return { ok: false, motivo: 'agendamento_obrigatorio', campo: 'agendadaEm' };
  }

  // Responsável da tarefa é usuário da Flex, ativo e com permissão de trabalhar
  // o lead. Pendurar tarefa em usuário de cliente criaria tarefa que ninguém vê.
  let responsavel: { id: string; nome: string } | null = null;
  const responsavelPedido = limpar(entrada.tarefaResponsavelUserId);
  if (responsavelPedido !== null) {
    if (tipo !== 'TAREFA') {
      return { ok: false, motivo: 'responsavel_invalido', campo: 'tarefaResponsavel' };
    }
    responsavel = responsavelDeTarefa(db, responsavelPedido);
    if (!responsavel) {
      return { ok: false, motivo: 'responsavel_invalido', campo: 'tarefaResponsavel' };
    }
  }

  const lead = leadDaEquipe(db, ctx, entrada.leadId, organizacao);
  if (!lead) return { ok: false, motivo: 'lead_inexistente' };

  const id = novoId('lin');
  db.transacao(() => {
    repositorio(db, ctx).inserir(
      'lead_interacoes',
      {
        id,
        lead_id: lead.id,
        tipo,
        canal,
        assunto,
        descricao,
        ocorrida_em: ocorridaEm,
        agendada_em: agendadaEm,
        // Tarefa nasce aberta. Registrar tarefa já concluída é a mesma coisa
        // que registrar uma nota, e a nota é o lugar disso.
        tarefa_status: tipo === 'TAREFA' ? 'ABERTA' : null,
        tarefa_responsavel_user_id: responsavel?.id ?? null,
        registrada_por_user_id: contexto.ator.userId ?? null,
        registrada_por_nome: contexto.ator.nome ?? 'sistema',
        criado_em: iso,
        atualizado_em: iso,
      },
      organizacao,
    );
    registrarEvento(
      db,
      {
        ator: contexto.ator,
        origem: contexto.origem,
        organizationId: organizacao,
        acao: ACAO_INTERACAO.registrada,
        entidade: 'lead_interacoes',
        // O id da linha, e não o do lead: a trilha precisa apontar para o
        // registro criado, que é o que pode ser excluído depois.
        entidadeId: id,
        campo: 'tipo',
        valorAnterior: null,
        valorNovo: tipo,
        detalhe: {
          leadId: lead.id,
          assunto,
          canal,
          ocorridaEm,
          agendadaEm,
          tarefaResponsavel: responsavel?.nome ?? null,
        },
      },
      agora,
    );
  });

  return { ok: true, interacaoId: id, alterou: true };
}

/** Usuário da Flex, ativo, com permissão de trabalhar o lead. */
function responsavelDeTarefa(db: Banco, userId: string): { id: string; nome: string } | null {
  const linha = db.one<{ id: string; nome: string }>(
    `SELECT u.id AS id, u.nome AS nome
       FROM users u
       JOIN memberships m ON m.user_id = u.id AND m.revogado_em IS NULL
       JOIN roles r ON r.id = m.role_id AND r.escopo = 'FLEX'
       JOIN role_permissions rp ON rp.role_id = r.id
       JOIN permissions p ON p.id = rp.permission_id AND p.chave = ?
      WHERE u.id = ? AND u.escopo = 'FLEX' AND u.ativo = 1 AND u.excluido_em IS NULL
      LIMIT 1`,
    [PERMISSAO_EDITAR, userId],
  );
  return linha ? { id: linha.id, nome: linha.nome } : null;
}

// ---------------------------------------------------------------------------
// Tarefa: concluir, cancelar, reabrir
// ---------------------------------------------------------------------------

export type EntradaStatusTarefa = {
  /** O cadastro cuja tela mostra a tarefa. Entra no recorte da leitura. */
  leadId: string;
  interacaoId: string;
  organizacao: string | null;
  status: StatusTarefa;
};

type InteracaoBruta = {
  id: string;
  lead_id: string;
  tipo: string;
  assunto: string;
  tarefa_status: string | null;
  concluida_em: string | null;
};

/**
 * Conclui, cancela ou reabre a tarefa.
 *
 * Reabrir limpa `concluida_em`: o `CHECK` de `009_crm.sql` recusa data de
 * conclusão em tarefa que não está concluída, e é bom que recuse — tarefa
 * aberta com data de conclusão é a linha que mente nos dois sentidos.
 */
export function atualizarStatusTarefa(
  db: Banco,
  ctx: Contexto,
  entrada: EntradaStatusTarefa,
  contexto: ContextoInteracao,
): ResultadoInteracao {
  exigirPermissao(ctx, PERMISSAO_EDITAR);
  const organizacao = escopoDeDados(ctx, entrada.organizacao);
  const agora = contexto.agora ?? new Date();
  const iso = agora.toISOString();

  if (!eStatusTarefa(entrada.status)) {
    return { ok: false, motivo: 'status_invalido', campo: 'status' };
  }

  // `LEITURA_DENTRO_DA_TRANSACAO` (D-212, D-264): o `tarefa_status` lido é o
  // `valor_anterior` da trilha. Fora da transação, cancelar uma tarefa que
  // outra requisição acabou de concluir gravava "de ABERTA para CANCELADA"
  // sobre uma tarefa que estava CONCLUIDA.
  return db.transacao<ResultadoInteracao>(() => {
    const linha = repositorio(db, ctx).um<InteracaoBruta>('lead_interacoes', entrada.interacaoId, {
      organizacao,
      // O cadastro entra no recorte, e não é conferido depois da leitura: id
      // de interação de outro cadastro da mesma empresa sai da leitura como
      // qualquer id desconhecido, sem revelar que existe (D-269).
      onde: 'lead_id = ?',
      parametros: [entrada.leadId],
      colunas: ['id', 'lead_id', 'tipo', 'assunto', 'tarefa_status', 'concluida_em'],
    });
    if (!linha) return { ok: false, motivo: 'interacao_inexistente' };
    if (linha.tipo !== 'TAREFA') return { ok: false, motivo: 'nao_e_tarefa' };

    const anterior = eStatusTarefa(linha.tarefa_status) ? linha.tarefa_status : null;
    if (anterior === entrada.status) {
      return { ok: true, interacaoId: linha.id, alterou: false };
    }

    const concluidaEm = entrada.status === 'CONCLUIDA' ? iso : null;
    repositorio(db, ctx).atualizar(
      'lead_interacoes',
      linha.id,
      { tarefa_status: entrada.status, concluida_em: concluidaEm, atualizado_em: iso },
      organizacao,
    );
    registrarAlteracao(
      db,
      {
        ator: contexto.ator,
        origem: contexto.origem,
        organizationId: organizacao,
        acao: ACAO_INTERACAO.tarefaAlterada,
        entidade: 'lead_interacoes',
        entidadeId: linha.id,
        antes: { tarefa_status: anterior },
        depois: { tarefa_status: entrada.status },
        detalhe: { leadId: linha.lead_id, assunto: linha.assunto },
      },
      agora,
    );

    return { ok: true, interacaoId: linha.id, alterou: true };
  });
}

// ---------------------------------------------------------------------------
// Exclusão lógica
// ---------------------------------------------------------------------------

export type EntradaExclusao = {
  /** O cadastro cuja tela mostra o registro. Entra no recorte da leitura. */
  leadId: string;
  interacaoId: string;
  organizacao: string | null;
  /** Por que o registro sai do histórico. Exigido: ver D-108. */
  motivo: string;
};

/**
 * Tira o registro do histórico, sem apagá-lo do banco.
 *
 * Exclusão lógica (`excluido_em`) e motivo obrigatório. É este o caminho de
 * corrigir um registro errado, e por isso o motivo não é opcional: "quem tirou
 * e por quê" é a única coisa que sobra legível depois que a linha sai da tela.
 */
export function excluirInteracao(
  db: Banco,
  ctx: Contexto,
  entrada: EntradaExclusao,
  contexto: ContextoInteracao,
): ResultadoInteracao {
  exigirPermissao(ctx, PERMISSAO_EDITAR);
  const organizacao = escopoDeDados(ctx, entrada.organizacao);
  const agora = contexto.agora ?? new Date();
  const iso = agora.toISOString();

  const motivo = limpar(entrada.motivo);
  if (!motivo) return { ok: false, motivo: 'campo_longo', campo: 'motivo' };
  if (motivo.length > LIMITE_MOTIVO) return { ok: false, motivo: 'campo_longo', campo: 'motivo' };

  // `LEITURA_DENTRO_DA_TRANSACAO` (D-212, D-264): a linha lida descreve o
  // estado que a trilha da exclusão registra. Fora da transação, duas
  // exclusões concorrentes gravavam dois eventos, e o segundo descrevia um
  // estado que já não existia.
  return db.transacao<ResultadoInteracao>(() => {
    const linha = repositorio(db, ctx).um<InteracaoBruta>('lead_interacoes', entrada.interacaoId, {
      organizacao,
      // O cadastro entra no recorte, e não é conferido depois da leitura: id
      // de interação de outro cadastro da mesma empresa sai da leitura como
      // qualquer id desconhecido, sem revelar que existe (D-269).
      onde: 'lead_id = ?',
      parametros: [entrada.leadId],
      colunas: ['id', 'lead_id', 'tipo', 'assunto', 'tarefa_status', 'concluida_em'],
    });
    if (!linha) return { ok: false, motivo: 'interacao_inexistente' };

    repositorio(db, ctx).atualizar(
      'lead_interacoes',
      linha.id,
      { excluido_em: iso, atualizado_em: iso },
      organizacao,
    );
    registrarEvento(
      db,
      {
        ator: contexto.ator,
        origem: contexto.origem,
        organizationId: organizacao,
        acao: ACAO_INTERACAO.excluida,
        entidade: 'lead_interacoes',
        entidadeId: linha.id,
        campo: 'excluido_em',
        valorAnterior: null,
        valorNovo: iso,
        detalhe: { leadId: linha.lead_id, tipo: linha.tipo, assunto: linha.assunto, motivo },
      },
      agora,
    );

    return { ok: true, interacaoId: linha.id, alterou: true };
  });
}

// ---------------------------------------------------------------------------
// Leitura: o histórico
// ---------------------------------------------------------------------------

export type LinhaInteracao = {
  id: string;
  tipo: TipoInteracao;
  canal: CanalInteracao | null;
  assunto: string;
  descricao: string | null;
  ocorridaEm: string | null;
  agendadaEm: string | null;
  tarefaStatus: StatusTarefa | null;
  tarefaResponsavelUserId: string | null;
  tarefaResponsavelNome: string | null;
  concluidaEm: string | null;
  registradaPorNome: string;
  criadoEm: string;
  /** O instante pelo qual a linha foi ordenada. A tela mostra este. */
  momento: string;
};

type LinhaInteracaoBruta = {
  id: string;
  tipo: string;
  canal: string | null;
  assunto: string;
  descricao: string | null;
  ocorrida_em: string | null;
  agendada_em: string | null;
  tarefa_status: string | null;
  tarefa_responsavel_user_id: string | null;
  tarefa_responsavel_nome: string | null;
  concluida_em: string | null;
  registrada_por_nome: string;
  criado_em: string;
  momento: string;
};

/**
 * Objeto novo a cada linha, e não a linha do driver.
 *
 * `node:sqlite` devolve objeto com protótipo `null`, e o React recusa esse
 * objeto na fronteira servidor/cliente — defeito D-101, que abriu uma tela com
 * 16 erros de console tendo a suíte verde. A cópia também tira o `snake_case`
 * da tela.
 */
function paraLinha(b: LinhaInteracaoBruta): LinhaInteracao {
  return {
    id: b.id,
    tipo: eTipoInteracao(b.tipo) ? b.tipo : 'NOTA',
    canal: eCanalInteracao(b.canal) ? b.canal : null,
    assunto: b.assunto,
    descricao: b.descricao,
    ocorridaEm: b.ocorrida_em,
    agendadaEm: b.agendada_em,
    tarefaStatus: eStatusTarefa(b.tarefa_status) ? b.tarefa_status : null,
    tarefaResponsavelUserId: b.tarefa_responsavel_user_id,
    tarefaResponsavelNome: b.tarefa_responsavel_nome,
    concluidaEm: b.concluida_em,
    registradaPorNome: b.registrada_por_nome,
    criadoEm: b.criado_em,
    momento: b.momento,
  };
}

// O teto mora em `lib/dominio/crm.ts` e é reexportado aqui para quem já o
// importava deste módulo. A tela precisa do valor e não pode importar daqui:
// este módulo puxa o banco, e com ele `node:crypto`, que o pacote do navegador
// não resolve. Medido — ver a nota na declaração.
export { LIMITE_HISTORICO } from '../dominio/crm.ts';

export type OpcoesHistorico = {
  tipos?: readonly TipoInteracao[];
  limite?: number;
};

/**
 * O histórico do cadastro, do mais recente para o mais antigo.
 *
 * Ordena pelo instante do fato (`ocorrida_em`, senão `agendada_em`, senão a
 * hora do registro), e não por `criado_em` puro: quem registra hoje uma
 * reunião de semana passada espera vê-la na semana passada. O desempate por
 * `criado_em` e `id` deixa a ordem estável entre duas leituras.
 */
export function historicoDoLead(
  db: Banco,
  ctx: Contexto,
  leadId: string,
  organizacao: string | null,
  opcoes: OpcoesHistorico = {},
): LinhaInteracao[] {
  exigirPermissao(ctx, PERMISSAO_LER);
  const org = escopoDeDados(ctx, organizacao);

  const tipos = (opcoes.tipos ?? []).filter(eTipoInteracao);
  const filtroTipo = tipos.length > 0 ? ` AND i.tipo IN (${tipos.map(() => '?').join(', ')})` : '';
  const limite = Math.min(Math.max(opcoes.limite ?? LIMITE_HISTORICO, 1), LIMITE_HISTORICO);

  const brutas = db.query<LinhaInteracaoBruta>(
    `SELECT i.id, i.tipo, i.canal, i.assunto, i.descricao,
            i.ocorrida_em, i.agendada_em, i.tarefa_status,
            i.tarefa_responsavel_user_id, u.nome AS tarefa_responsavel_nome,
            i.concluida_em, i.registrada_por_nome, i.criado_em,
            COALESCE(i.ocorrida_em, i.agendada_em, i.criado_em) AS momento
       FROM lead_interacoes i
       LEFT JOIN users u ON u.id = i.tarefa_responsavel_user_id
      WHERE i.lead_id = ? AND i.organization_id = ? AND i.excluido_em IS NULL${filtroTipo}
      ORDER BY momento DESC, i.criado_em DESC, i.id DESC
      LIMIT ?`,
    [leadId, org, ...tipos, limite],
  );
  return brutas.map(paraLinha);
}

export type ResumoInteracoes = {
  total: number;
  porTipo: Record<TipoInteracao, number>;
  tarefasAbertas: number;
  /** Último fato registrado, ou `null` quando o histórico está vazio. */
  ultimoEm: string | null;
  /** Próxima reunião ou prazo de tarefa ainda por vir, relativo a `agora`. */
  proximoCompromissoEm: string | null;
};

/**
 * Contagem e as duas datas que a ficha mostra sem abrir o histórico.
 *
 * Uma consulta e não cinco: tudo sai de agregação sobre as mesmas linhas, e a
 * ficha do interessado já faz muitas idas ao banco.
 */
export function resumoDeInteracoes(
  db: Banco,
  ctx: Contexto,
  leadId: string,
  organizacao: string | null,
  agora = new Date(),
): ResumoInteracoes {
  exigirPermissao(ctx, PERMISSAO_LER);
  const org = escopoDeDados(ctx, organizacao);
  const iso = agora.toISOString();

  const linha = db.one<{
    total: number;
    contato: number;
    reuniao: number;
    nota: number;
    tarefa: number;
    tarefas_abertas: number;
    ultimo_em: string | null;
    proximo_em: string | null;
  }>(
    `SELECT COUNT(*) AS total,
            SUM(CASE WHEN tipo = 'CONTATO' THEN 1 ELSE 0 END) AS contato,
            SUM(CASE WHEN tipo = 'REUNIAO' THEN 1 ELSE 0 END) AS reuniao,
            SUM(CASE WHEN tipo = 'NOTA'    THEN 1 ELSE 0 END) AS nota,
            SUM(CASE WHEN tipo = 'TAREFA'  THEN 1 ELSE 0 END) AS tarefa,
            SUM(CASE WHEN tipo = 'TAREFA' AND tarefa_status = 'ABERTA' THEN 1 ELSE 0 END)
              AS tarefas_abertas,
            MAX(COALESCE(ocorrida_em, criado_em)) AS ultimo_em,
            MIN(CASE
                  WHEN agendada_em IS NULL OR agendada_em <= ? THEN NULL
                  WHEN tipo = 'TAREFA' AND tarefa_status <> 'ABERTA' THEN NULL
                  ELSE agendada_em
                END) AS proximo_em
       FROM lead_interacoes
      WHERE lead_id = ? AND organization_id = ? AND excluido_em IS NULL`,
    [iso, leadId, org],
  );

  return {
    total: linha?.total ?? 0,
    porTipo: {
      CONTATO: linha?.contato ?? 0,
      REUNIAO: linha?.reuniao ?? 0,
      NOTA: linha?.nota ?? 0,
      TAREFA: linha?.tarefa ?? 0,
    },
    tarefasAbertas: linha?.tarefas_abertas ?? 0,
    ultimoEm: linha?.ultimo_em ?? null,
    proximoCompromissoEm: linha?.proximo_em ?? null,
  };
}
