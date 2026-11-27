/**
 * Solicitação de complementação (seção 4.6, último item; seção 6.2, item 6).
 *
 * É o canal pelo qual a equipe pede um dado ou um documento que faltou, e o
 * interessado fica sabendo. O que este módulo entrega:
 *
 *  * `solicitarComplementacao`, usada pelo Painel: abre a pendência, leva o
 *    lead para `AGUARDANDO_DOCUMENTOS` quando a transição é válida, grava a
 *    trilha e avisa o representante por e-mail;
 *  * `responderComplementacao`, usada pela Central: o interessado diz o que
 *    fez, e a pendência passa a esperar conferência;
 *  * `resolverComplementacao` e `cancelarComplementacao`, usadas pelo Painel,
 *    que devolvem o lead à análise quando nenhuma pendência viva sobra;
 *  * `pendenciasDoLead` (visão da equipe) e `complementacoesVisiveis` (visão do
 *    interessado).
 *
 * Três regras que este módulo não negocia:
 *
 * **a nota interna nunca sai do Painel.** `lead_pendencias.nota_interna` é
 * recado entre colegas da Flex. A visão pública é um tipo diferente, montado
 * por outra função, e não tem o campo — não é filtro de tela, é tipo que não
 * carrega o dado.
 *
 * **a organização vem da sessão, nunca do pedido.** A equipe da Flex atravessa
 * organizações, e por isso toda função daqui exige a organização explícita
 * (`escopoDeDados`), que é conferida contra o lead. Usuário de cliente só
 * alcança pendência da própria empresa, e o repositório é quem garante.
 *
 * **pedir complementação não aprova nem reprova nada.** Abrir pendência muda o
 * status do lead e mais nada: nenhum contrato, nenhuma assinatura, nenhum
 * acesso ao sistema de leilões (seção 2).
 */
import type { Banco } from '../db/driver.ts';
import { repositorio } from '../db/repositorio.ts';
import { escopoDeDados, temPermissao, type Contexto } from '../tenant/contexto.ts';
import { exigirAlguma, exigirPermissao } from '../auth/rbac.ts';
import { registrarAlteracao, registrarEvento, type Ator, type Origem } from '../auditoria.ts';
import { log } from '../log.ts';
import { config } from '../config/ambiente.ts';
import { novoId } from '../dominio/id.ts';
import { dataBR, dataHoraBR } from '../dominio/formato.ts';
import {
  eStatusLead,
  entraNoFunil,
  rotuloPublico,
  transicaoPermitida,
  type StatusLead,
} from '../dominio/lead-status.ts';
import {
  LIMITE_DESCRICAO,
  LIMITE_NOTA_INTERNA,
  LIMITE_RESPOSTA,
  aguardaEquipe,
  aguardaInteressado,
  descricaoPublicaPendencia,
  eStatusPendencia,
  eTipoPendencia,
  exigirTransicaoPendenciaValida,
  pendenciaViva,
  rotuloEquipePendencia,
  rotuloPublicoPendencia,
  rotuloTipoPendencia,
  type StatusPendencia,
  type TipoPendencia,
} from '../dominio/pendencias.ts';
import { tipoPorChave, tiposDeDocumento } from '../documentos/upload.ts';
import { enviarEmail, remetente } from '../integracoes/email/index.ts';
import { cadastroMaisRecente, type LeadDoCadastro } from './dados-empresa.ts';
import { ROTA_DOCUMENTOS, ROTA_EMPRESA } from './passos.ts';

export const ACAO_COMPLEMENTACAO = {
  solicitada: 'cadastro.complementacao.solicitada',
  respondida: 'cadastro.complementacao.respondida',
  resolvida: 'cadastro.complementacao.resolvida',
  cancelada: 'cadastro.complementacao.cancelada',
  statusLead: 'cadastro.complementacao.status_lead',
} as const;

export const ETIQUETA_COMPLEMENTACAO = 'cadastro.complementacao';

/** Permissão da equipe para abrir, resolver e cancelar pedido (seção 6.6). */
export const PERMISSAO_EQUIPE = 'lead.editar';
/** Permissão do cliente para responder: responder é editar o cadastro. */
export const PERMISSAO_CLIENTE = 'cadastro.editar';

export const ROTA_ACOMPANHAMENTO = '/central/cadastro';

// ---------------------------------------------------------------------------
// Linha e visões
// ---------------------------------------------------------------------------

type LinhaPendencia = {
  id: string;
  organization_id: string;
  lead_id: string;
  tipo: string;
  referencia: string | null;
  descricao: string;
  nota_interna: string | null;
  status: string;
  prazo_em: string | null;
  criada_por_user_id: string | null;
  respondida_em: string | null;
  respondida_por_user_id: string | null;
  resolvida_em: string | null;
  resolvida_por_user_id: string | null;
  criado_em: string;
  atualizado_em: string;
};

/** Pendência como a equipe a lê no Painel. Tem nota interna. */
export type PendenciaInterna = {
  id: string;
  leadId: string;
  tipo: TipoPendencia;
  referencia: string | null;
  descricao: string;
  notaInterna: string | null;
  status: StatusPendencia;
  rotulo: string;
  prazoEm: string | null;
  viva: boolean;
  criadoEm: string;
  criadaPorUserId: string | null;
  respondidaEm: string | null;
  resolvidaEm: string | null;
};

/**
 * Pendência como o interessado a lê na Central.
 *
 * Tipo separado de propósito, e não `Omit<PendenciaInterna, 'notaInterna'>`:
 * campo novo no lado da equipe não vaza para o público por esquecimento. O
 * preço é escrever os campos duas vezes, e é um preço bom.
 */
export type ComplementacaoVisivel = {
  id: string;
  tipo: TipoPendencia;
  /** `Documento` ou `Informação`. */
  rotuloTipo: string;
  /** O que a equipe pediu, escrito para o interessado. */
  descricao: string;
  status: StatusPendencia;
  rotuloStatus: string;
  descricaoStatus: string;
  /** `true` quando a bola está com o interessado. */
  aguardaVoce: boolean;
  /** Prazo em texto de Brasília, quando houver. */
  prazoEm: string | null;
  /** `true` quando o prazo já passou e a pendência segue aberta. */
  prazoVencido: boolean;
  /** Quando o pedido foi feito, em texto de Brasília. */
  pedidoEm: string;
  /** Quando o interessado respondeu, em texto de Brasília. */
  respondidoEm: string | null;
  /** Quando a equipe deu o pedido por atendido, em texto de Brasília. */
  resolvidoEm: string | null;
  /** Nome do tipo de documento pedido, quando a referência aponta para um. */
  documentoPedido: string | null;
  /** Passo que resolve este pedido, quando existe um. */
  rota: string | null;
  /** Rótulo do botão que leva ao passo. */
  rotuloRota: string | null;
};

function tipoDaLinha(linha: LinhaPendencia): TipoPendencia {
  if (!eTipoPendencia(linha.tipo)) {
    throw new Error(`Tipo de pendência desconhecido no banco: ${String(linha.tipo)}`);
  }
  return linha.tipo;
}

function statusDaLinha(linha: LinhaPendencia): StatusPendencia {
  if (!eStatusPendencia(linha.status)) {
    throw new Error(`Status de pendência desconhecido no banco: ${String(linha.status)}`);
  }
  return linha.status;
}

function paraInterna(linha: LinhaPendencia): PendenciaInterna {
  const status = statusDaLinha(linha);
  return {
    id: linha.id,
    leadId: linha.lead_id,
    tipo: tipoDaLinha(linha),
    referencia: linha.referencia,
    descricao: linha.descricao,
    notaInterna: linha.nota_interna,
    status,
    rotulo: rotuloEquipePendencia(status),
    prazoEm: linha.prazo_em,
    viva: pendenciaViva(status),
    criadoEm: linha.criado_em,
    criadaPorUserId: linha.criada_por_user_id,
    respondidaEm: linha.respondida_em,
    resolvidaEm: linha.resolvida_em,
  };
}

// ---------------------------------------------------------------------------
// Leitura
// ---------------------------------------------------------------------------

type Alcance = { organizacao?: string | null };

function linhasDoLead(
  db: Banco,
  ctx: Contexto,
  leadId: string,
  opcoes?: Alcance & { incluirEncerradas?: boolean },
): LinhaPendencia[] {
  const incluirEncerradas = opcoes?.incluirEncerradas ?? true;
  return repositorio(db, ctx).lista<LinhaPendencia>('lead_pendencias', {
    onde: incluirEncerradas
      ? 'lead_id = ?'
      : "lead_id = ? AND status IN ('ABERTA', 'RESPONDIDA')",
    parametros: [leadId],
    ordem: { coluna: 'criado_em', direcao: 'asc' },
    ...(opcoes?.organizacao === undefined ? {} : { organizacao: opcoes.organizacao }),
  });
}

/**
 * Quem alcança a pendência: no Painel, qualquer leitura da superfície do
 * cadastro (o lead ou o dossiê); na Central, quem lê o cadastro da própria
 * empresa. O recorte por empresa continua sendo do repositório.
 */
function exigirLeituraDePendencias(ctx: Contexto): void {
  if (ctx.escopo === 'FLEX') exigirAlguma(ctx, ['lead.ler', 'documento.ler']);
  else exigirPermissao(ctx, 'cadastro.ler');
}

/** Pendências do lead como a equipe as lê. Exige a organização quando é a Flex. */
export function pendenciasDoLead(
  db: Banco,
  ctx: Contexto,
  leadId: string,
  opcoes?: Alcance & { incluirEncerradas?: boolean },
): PendenciaInterna[] {
  // Guarda própria (D-250), e dependente do escopo porque esta leitura serve
  // às duas áreas: no Painel ela desenha a fila de pendências — e quem analisa
  // documento também a lê, sendo que SUPORTE e TECNICO não têm `lead.ler` —, e
  // na Central ela conta o que ainda falta quando o interessado responde um
  // pedido. `nota_interna` sai desta consulta mas nunca chega à tela do
  // interessado: a visão pública é outro tipo, montado por
  // `complementacoesVisiveis`, que não carrega o campo.
  exigirLeituraDePendencias(ctx);
  return linhasDoLead(db, ctx, leadId, opcoes).map(paraInterna);
}

/** Quantas pendências seguem vivas no lead. É o que decide o status dele. */
export function pendenciasVivas(
  db: Banco,
  ctx: Contexto,
  leadId: string,
  opcoes?: Alcance,
): PendenciaInterna[] {
  return pendenciasDoLead(db, ctx, leadId, { ...opcoes, incluirEncerradas: false });
}

function rotaDaPendencia(tipo: TipoPendencia): { rota: string; rotulo: string } {
  // Documento tem passo próprio; dado volta ao formulário da empresa, que é
  // onde todo campo do cadastro mora. Nada de rota inventada por referência:
  // link que erra o destino é pior que texto sem link.
  return tipo === 'DOCUMENTO'
    ? { rota: ROTA_DOCUMENTOS, rotulo: 'Anexar documento' }
    : { rota: ROTA_EMPRESA, rotulo: 'Abrir dados da empresa' };
}

function nomeDoDocumentoPedido(db: Banco, referencia: string | null): string | null {
  if (!referencia) return null;
  return tipoPorChave(db, referencia)?.nome ?? null;
}

/**
 * O que a Central mostra ao interessado (seção 4.6, último item).
 *
 * Mostra as vivas e também as já encerradas: "resolvida" e "não é mais
 * necessário" são informação que evita ligação, e esconder o item faz a pessoa
 * achar que o pedido se perdeu. A ordem põe o que espera resposta primeiro.
 */
export function complementacoesVisiveis(
  db: Banco,
  ctx: Contexto,
  leadId: string,
  agora = new Date(),
): ComplementacaoVisivel[] {
  // Guarda própria também aqui (D-250): esta leitura não passa por
  // `pendenciasDoLead`, vai direto ao apoio privado, e guarda emprestada do
  // chamador é justamente o desenho que a varredura veio desfazer.
  exigirLeituraDePendencias(ctx);
  const linhas = linhasDoLead(db, ctx, leadId);

  const visiveis = linhas.map((linha): ComplementacaoVisivel => {
    const status = statusDaLinha(linha);
    const tipo = tipoDaLinha(linha);
    const aguardaVoce = aguardaInteressado(status);
    const destino = aguardaVoce ? rotaDaPendencia(tipo) : null;
    return {
      id: linha.id,
      tipo,
      rotuloTipo: rotuloTipoPendencia(tipo),
      descricao: linha.descricao,
      status,
      rotuloStatus: rotuloPublicoPendencia(status),
      descricaoStatus: descricaoPublicaPendencia(status),
      aguardaVoce,
      prazoEm: linha.prazo_em ? dataBR(linha.prazo_em) : null,
      prazoVencido:
        aguardaVoce && linha.prazo_em !== null && new Date(linha.prazo_em) < agora,
      pedidoEm: dataHoraBR(linha.criado_em),
      respondidoEm: linha.respondida_em ? dataHoraBR(linha.respondida_em) : null,
      resolvidoEm: linha.resolvida_em ? dataHoraBR(linha.resolvida_em) : null,
      documentoPedido: nomeDoDocumentoPedido(db, linha.referencia),
      rota: destino?.rota ?? null,
      rotuloRota: destino?.rotulo ?? null,
    };
  });

  // Aberta primeiro, depois em conferência, depois o que já foi encerrado. Em
  // cada grupo, a mais antiga antes: é a que está esperando há mais tempo.
  const peso = (item: ComplementacaoVisivel) =>
    item.status === 'ABERTA' ? 0 : item.status === 'RESPONDIDA' ? 1 : 2;
  return visiveis.sort((a, b) => peso(a) - peso(b));
}

/** As pendências do cadastro mais recente da organização da sessão. */
export function complementacoesDaCentral(
  db: Banco,
  ctx: Contexto,
  agora = new Date(),
): ComplementacaoVisivel[] {
  const lead = cadastroMaisRecente(db, ctx);
  if (!lead) return [];
  return complementacoesVisiveis(db, ctx, lead.id, agora);
}

// ---------------------------------------------------------------------------
// Status do lead
// ---------------------------------------------------------------------------

/**
 * Status para onde o lead vai quando uma pendência abre.
 *
 * `AGUARDANDO_DOCUMENTOS` é o status da seção 4.6 para "há pendência". Quando a
 * transição não é permitida — lead em proposta ou já decidido —, o status fica
 * como está: a pendência existe e aparece ao interessado de qualquer jeito, e
 * forçar a transição corromperia o funil. O caso vai para a trilha.
 */
export const STATUS_COM_PENDENCIA: StatusLead = 'AGUARDANDO_DOCUMENTOS';
/** Status para onde o lead volta quando a última pendência viva encerra. */
export const STATUS_SEM_PENDENCIA: StatusLead = 'EM_ANALISE';

function statusDoLead(db: Banco, ctx: Contexto, leadId: string, organizacao: string): StatusLead {
  const lead = repositorio(db, ctx).um<{ status: string }>('leads', leadId, {
    colunas: ['status'],
    organizacao,
  });
  if (!lead) throw new Error(`Lead inexistente ou de outra organização: ${leadId}`);
  if (!eStatusLead(lead.status)) {
    throw new Error(`Status de lead desconhecido no banco: ${String(lead.status)}`);
  }
  return lead.status;
}

type Trilha = {
  ator: Ator;
  origem: Origem;
  organizationId: string;
  entidade: string;
  entidadeId: string;
};

/**
 * Move o status do lead, se a transição valer. Devolve o status final.
 *
 * Nunca lança por transição inválida: o pedido de complementação é o ato
 * principal, e ele não pode falhar porque o lead está num ponto do funil que
 * não aceita a mudança automática. O que acontece é a trilha registrar que a
 * mudança foi dispensada, e a equipe decidir no Painel.
 */
function moverStatus(
  db: Banco,
  ctx: Contexto,
  leadId: string,
  destino: StatusLead,
  organizacao: string,
  base: Trilha,
  agora: Date,
): StatusLead {
  // `LEITURA_DENTRO_DA_TRANSACAO`: o status lido decide a transição e o
  // `valor_anterior` da trilha, e precisa ser o mesmo que o UPDATE substitui
  // (D-212, D-264).
  //
  // Chamada de dentro da transação de quem encerra a pendência (`encerrar`),
  // esta é um SAVEPOINT, e encerrar a pendência e mover o status do lead são
  // atômicos. Chamada pelos outros dois (`pedirComplementacao` e
  // `reabrirComplementacao`, que comitam a própria antes), é transação de
  // primeiro nível: ali mover o status não é atômico com a pendência que o
  // motivou, e falha entre as duas deixa o lead em `AGUARDANDO_DOCUMENTOS` sem
  // pendência viva. Era assim antes e continua sendo nesses dois; o que a
  // transação garante sempre é a atomicidade entre o `UPDATE` do status e a
  // trilha que o descreve, que é o que D-256 exige.
  return db.transacao<StatusLead>(() => {
    const atual = statusDoLead(db, ctx, leadId, organizacao);
    if (atual === destino) return atual;

    if (!transicaoPermitida(atual, destino)) {
      registrarEvento(
        db,
        {
          ...base,
          acao: ACAO_COMPLEMENTACAO.statusLead,
          entidade: 'leads',
          entidadeId: leadId,
          detalhe: { dispensada: true, de: atual, para: destino },
        },
        agora,
      );
      return atual;
    }

    const iso = agora.toISOString();
    // Mudança de status e trilha na mesma transação: alteração sem autor, data e
    // par de valores viola a seção 8, e é o que uma falha entre as duas deixava.
    repositorio(db, ctx).atualizar(
      'leads',
      leadId,
      { status: destino, status_em: iso, atualizado_em: iso },
      organizacao,
    );
    registrarEvento(
      db,
      {
        ...base,
        acao: ACAO_COMPLEMENTACAO.statusLead,
        entidade: 'leads',
        entidadeId: leadId,
        campo: 'status',
        valorAnterior: atual,
        valorNovo: destino,
        detalhe: { statusPublico: rotuloPublico(destino) },
      },
      agora,
    );
    return destino;
  });
}

// ---------------------------------------------------------------------------
// Abertura do pedido
// ---------------------------------------------------------------------------

export type EntradaComplementacao = {
  leadId: string;
  /** Organização do lead. Obrigatória: quem abre pendência é a equipe da Flex. */
  organizacao: string;
  tipo: TipoPendencia;
  /** Chave do tipo de documento pedido, quando `tipo` é `DOCUMENTO`. */
  referencia?: string | null;
  /** O texto que o interessado lê. */
  descricao: string;
  /** Recado entre colegas da Flex. Nunca sai do Painel. */
  notaInterna?: string | null;
  /** Data limite em ISO (`2026-12-10`). Opcional. */
  prazoEm?: string | null;
};

export type ContextoComplementacao = {
  ator: Ator;
  origem: Origem;
  agora?: Date;
};

export type MotivoRecusaComplementacao =
  | 'lead_inexistente'
  | 'lead_em_rascunho'
  | 'lead_encerrado'
  | 'descricao_curta'
  | 'descricao_longa'
  | 'nota_longa'
  | 'tipo_invalido'
  | 'referencia_desconhecida'
  | 'prazo_invalido'
  | 'pendencia_inexistente'
  | 'pendencia_encerrada'
  | 'pendencia_respondida'
  | 'resposta_longa';

export const MENSAGEM_RECUSA_COMPLEMENTACAO: Record<MotivoRecusaComplementacao, string> = {
  lead_inexistente: 'Não encontramos este cadastro.',
  lead_em_rascunho:
    'Este cadastro ainda não foi enviado. Não há o que complementar antes do envio.',
  lead_encerrado: 'Este cadastro já teve decisão comercial e não aceita pedido novo.',
  descricao_curta: `Escreva o pedido com pelo menos ${LIMITE_DESCRICAO.minimo} caracteres: é o texto que o cliente vai ler.`,
  descricao_longa: `O pedido passa de ${LIMITE_DESCRICAO.maximo} caracteres. Resuma o que falta.`,
  nota_longa: `A nota interna passa de ${LIMITE_NOTA_INTERNA} caracteres.`,
  tipo_invalido: 'Escolha se o pedido é de informação ou de documento.',
  referencia_desconhecida: 'O documento escolhido não está no catálogo.',
  prazo_invalido: 'O prazo precisa ser uma data válida.',
  pendencia_inexistente: 'Não encontramos este pedido.',
  pendencia_encerrada: 'Este pedido já foi encerrado.',
  pendencia_respondida:
    'Você já respondeu a este pedido e ele está em conferência com a nossa equipe. ' +
    'Se faltou alguma coisa, a equipe pede de novo por aqui.',
  resposta_longa: `A resposta passa de ${LIMITE_RESPOSTA} caracteres. Resuma o que foi feito.`,
};

export type ResultadoComplementacao =
  | {
      ok: true;
      pendenciaId: string;
      statusLead: StatusLead;
      statusPublico: string;
      avisoEnviado: boolean;
    }
  | { ok: false; motivo: MotivoRecusaComplementacao; campo?: 'descricao' | 'referencia' | 'prazo' | 'nota' };

function limpar(valor: string | null | undefined): string | null {
  if (typeof valor !== 'string') return null;
  const texto = valor.trim();
  return texto === '' ? null : texto;
}

/** `2026-12-10` ou ISO completo. Devolve `undefined` quando o texto não é data. */
function dataValida(valor: string): string | undefined {
  const quando = new Date(valor.length === 10 ? `${valor}T23:59:59.000Z` : valor);
  return Number.isNaN(quando.getTime()) ? undefined : quando.toISOString();
}

type Representante = { nome: string; email: string };

function representanteDoLead(db: Banco, lead: LeadDoCadastro) {
  const userId = lead.representante_user_id;
  if (!userId) return null;
  return db.one<Representante>('SELECT nome, email FROM users WHERE id = ?', [userId]);
}

function corpoDoPedido(
  nome: string,
  razaoSocial: string,
  protocolo: string | null,
  pedido: { rotuloTipo: string; descricao: string; prazo: string | null; documento: string | null },
): string {
  const endereco = `${config.appUrl}${ROTA_ACOMPANHAMENTO}`;
  return [
    `Olá, ${nome}.`,
    '',
    `Estamos analisando o cadastro de ${razaoSocial}${protocolo ? ` (protocolo ${protocolo})` : ''} e`,
    'precisamos de mais uma coisa para continuar.',
    '',
    `${pedido.rotuloTipo} solicitado${pedido.documento ? `: ${pedido.documento}` : ''}`,
    pedido.descricao,
    ...(pedido.prazo ? ['', `Prazo para envio: ${pedido.prazo}.`] : []),
    '',
    `Você pode responder e anexar o que falta pela Central do Cliente: ${endereco}`,
    '',
    'Equipe FlexAuction',
  ].join('\n');
}

/**
 * Avisa o interessado do pedido. Nunca derruba a abertura da pendência.
 *
 * Mesma escolha de `enviarCadastro`: a pendência já está gravada e visível na
 * Central quando este aviso sai. Falha de e-mail vira linha de log, não
 * desfazimento — o pedido continua de pé e a equipe cobra por outro canal.
 */
async function avisarDoPedido(
  db: Banco,
  lead: LeadDoCadastro,
  pendenciaId: string,
  pedido: { rotuloTipo: string; descricao: string; prazo: string | null; documento: string | null },
): Promise<boolean> {
  const representante = representanteDoLead(db, lead);
  if (!representante) {
    log.warn('cadastro.complementacao.sem_representante', { leadId: lead.id, pendenciaId });
    return false;
  }

  try {
    await enviarEmail({
      para: { email: representante.email, nome: representante.nome },
      assunto: `Precisamos de mais uma informação — ${lead.razao_social}`,
      texto: corpoDoPedido(representante.nome, lead.razao_social, lead.protocolo, pedido),
      responderPara: remetente().email,
      etiqueta: ETIQUETA_COMPLEMENTACAO,
      // Uma pendência, um aviso: reprocessar a fila não cobra duas vezes.
      chaveIdempotencia: `${ETIQUETA_COMPLEMENTACAO}:${pendenciaId}`,
    });
    return true;
  } catch (erro) {
    log.error('cadastro.complementacao.email_falhou', {
      leadId: lead.id,
      pendenciaId,
      erro: erro instanceof Error ? erro.message : String(erro),
    });
    return false;
  }
}

function leadDaEquipe(
  db: Banco,
  ctx: Contexto,
  leadId: string,
  organizacao: string,
): LeadDoCadastro | null {
  const lead = repositorio(db, ctx).um<LeadDoCadastro>('leads', leadId, { organizacao });
  if (!lead) return null;
  if (!eStatusLead(lead.status)) {
    throw new Error(`Status de lead desconhecido no banco: ${String(lead.status)}`);
  }
  return lead;
}

/**
 * Abre um pedido de complementação (seção 4.6, último item).
 *
 * Só a equipe abre: `lead.editar` é permissão de Painel, e `exigirPermissao`
 * recusa sessão de Central mesmo que o papel tivesse a chave. O pedido nasce
 * `ABERTA`, o lead vai para `AGUARDANDO_DOCUMENTOS` quando pode, e o
 * representante recebe o texto que a equipe escreveu — o mesmo que ele vê na
 * Central, não dois textos diferentes.
 */
export async function solicitarComplementacao(
  db: Banco,
  ctx: Contexto,
  entrada: EntradaComplementacao,
  contexto: ContextoComplementacao,
): Promise<ResultadoComplementacao> {
  exigirPermissao(ctx, PERMISSAO_EQUIPE);
  const organizacao = escopoDeDados(ctx, entrada.organizacao);
  const agora = contexto.agora ?? new Date();
  const iso = agora.toISOString();

  if (!eTipoPendencia(entrada.tipo)) return { ok: false, motivo: 'tipo_invalido' };

  const descricao = limpar(entrada.descricao) ?? '';
  if (descricao.length < LIMITE_DESCRICAO.minimo) {
    return { ok: false, motivo: 'descricao_curta', campo: 'descricao' };
  }
  if (descricao.length > LIMITE_DESCRICAO.maximo) {
    return { ok: false, motivo: 'descricao_longa', campo: 'descricao' };
  }

  const notaInterna = limpar(entrada.notaInterna);
  if (notaInterna && notaInterna.length > LIMITE_NOTA_INTERNA) {
    return { ok: false, motivo: 'nota_longa', campo: 'nota' };
  }

  const referencia = limpar(entrada.referencia);

  let prazo: string | null = null;
  const prazoBruto = limpar(entrada.prazoEm);
  if (prazoBruto) {
    const normalizado = dataValida(prazoBruto);
    if (!normalizado) return { ok: false, motivo: 'prazo_invalido', campo: 'prazo' };
    prazo = normalizado;
  }

  const base: Trilha = {
    ator: contexto.ator,
    origem: contexto.origem,
    organizationId: organizacao,
    entidade: 'lead_pendencias',
    entidadeId: entrada.leadId,
  };

  type Criacao =
    | { criada: false; resultado: ResultadoComplementacao }
    | { criada: true; pendenciaId: string; leadId: string; documento: string | null };

  // A pendência e a trilha que a descreve entram juntas (seção 8): pendência
  // gravada sem evento ficaria sem autor, data e par de valores. O status do
  // lead e o tipo de documento também são lidos aqui dentro (D-212): lidos
  // antes do BEGIN, o cadastro que virava GANHO, PERDIDO ou ARQUIVADO na
  // janela recebia pendência ABERTA que ninguém mais fecharia — o `moverStatus`
  // abaixo dispensa a transição nesses estados — e o interessado levava um
  // e-mail pedindo complementação de um cadastro já encerrado.
  const criacao = db.transacao<Criacao>(() => {
    const recusa = (resultado: ResultadoComplementacao): Criacao => ({
      criada: false,
      resultado,
    });

    const lead = leadDaEquipe(db, ctx, entrada.leadId, organizacao);
    if (!lead) return recusa({ ok: false, motivo: 'lead_inexistente' });
    // Antes do envio não há análise: o que falta aparece como pendência do
    // próprio cadastro (`pendenciasDoEnvio`), não como pedido da equipe.
    if (!entraNoFunil(lead.status)) return recusa({ ok: false, motivo: 'lead_em_rascunho' });
    if (lead.status === 'GANHO' || lead.status === 'PERDIDO' || lead.status === 'ARQUIVADO') {
      return recusa({ ok: false, motivo: 'lead_encerrado' });
    }

    let documento: string | null = null;
    if (referencia) {
      const tipo = tipoPorChave(db, referencia);
      // Tipo desativado é referência desconhecida para efeito de pedido novo: a
      // Central só lista tipo ativo, então o interessado veria "anexar o
      // documento X" e não acharia onde anexar. `referenciasDeDocumento` já
      // oferece só os ativos; esta é a conferência do servidor, que é a que vale
      // (seção 11: a lista filtra, mas quem decide é o servidor).
      if (!tipo || tipo.ativo !== 1) {
        return recusa({ ok: false, motivo: 'referencia_desconhecida', campo: 'referencia' });
      }
      documento = tipo.nome;
    }

    const id = novoId('pnd');
    repositorio(db, ctx).inserir(
      'lead_pendencias',
      {
        id,
        lead_id: lead.id,
        tipo: entrada.tipo,
        referencia,
        descricao,
        nota_interna: notaInterna,
        status: 'ABERTA',
        prazo_em: prazo,
        criada_por_user_id: contexto.ator.userId ?? null,
        criado_em: iso,
        atualizado_em: iso,
      },
      organizacao,
    );

    registrarEvento(
      db,
      {
        ...base,
        entidadeId: id,
        acao: ACAO_COMPLEMENTACAO.solicitada,
        campo: 'status',
        valorAnterior: null,
        valorNovo: 'ABERTA',
        // A descrição entra na trilha porque é o que foi prometido ao cliente, e
        // o teor do pedido é parte do "valor novo". A nota interna também: ela é
        // do Painel, e a trilha é do Painel.
        detalhe: {
          leadId: lead.id,
          tipo: entrada.tipo,
          referencia,
          descricao,
          notaInterna,
          prazoEm: prazo,
        },
      },
      agora,
    );

    return { criada: true, pendenciaId: id, leadId: lead.id, documento };
  });

  if (!criacao.criada) return criacao.resultado;
  const { pendenciaId, leadId, documento } = criacao;

  const statusLead = moverStatus(
    db,
    ctx,
    leadId,
    STATUS_COM_PENDENCIA,
    organizacao,
    base,
    agora,
  );

  // A ficha do aviso é relida depois do COMMIT: o e-mail cita o cadastro
  // como ele ficou gravado, não como estava antes da transação.
  const lead = leadDaEquipe(db, ctx, leadId, organizacao);
  if (!lead) return { ok: false, motivo: 'lead_inexistente' };

  const avisoEnviado = await avisarDoPedido(db, lead, pendenciaId, {
    rotuloTipo: rotuloTipoPendencia(entrada.tipo),
    descricao,
    prazo: prazo ? dataBR(prazo) : null,
    documento,
  });

  return {
    ok: true,
    pendenciaId,
    statusLead,
    statusPublico: rotuloPublico(statusLead),
    avisoEnviado,
  };
}

// ---------------------------------------------------------------------------
// Resposta do interessado
// ---------------------------------------------------------------------------

export type ResultadoRespostaComplementacao =
  | { ok: true; pendenciaId: string; status: StatusPendencia }
  | { ok: false; motivo: MotivoRecusaComplementacao };

/**
 * O interessado responde ao pedido (Central).
 *
 * A resposta não resolve a pendência: a conferência é da equipe. O que muda é
 * de quem é a bola — a pendência vai para `RESPONDIDA`, sai do destaque da
 * Central e aparece no Painel como "a conferir".
 *
 * O texto da resposta vai para a trilha, não para uma coluna nova: o schema de
 * `lead_pendencias` guarda quem respondeu e quando, e a auditoria já é o lugar
 * onde "quem disse o quê, quando e de onde" mora (D-083).
 */
export function responderComplementacao(
  db: Banco,
  ctx: Contexto,
  entrada: { pendenciaId: string; mensagem?: string | null },
  contexto: ContextoComplementacao,
): ResultadoRespostaComplementacao {
  exigirPermissao(ctx, PERMISSAO_CLIENTE);
  const agora = contexto.agora ?? new Date();
  const iso = agora.toISOString();
  const repo = repositorio(db, ctx);

  const mensagem = limpar(entrada.mensagem);
  if (mensagem && mensagem.length > LIMITE_RESPOSTA) {
    return { ok: false, motivo: 'resposta_longa' };
  }

  // O cadastro entra no recorte, e não só a organização (D-269). Sem ele, o id
  // de uma pendência que ficou aberta num cadastro fechado da mesma empresa
  // era respondido por requisição montada à mão, embora a Central só ofereça
  // as pendências do cadastro mais recente — e a trilha passava a descrever o
  // cadastro errado. O escopo de organização continua vindo do repositório:
  // pendência de outra empresa não é encontrada, com a resposta de id
  // inexistente, sem revelar que o registro existe.
  const cadastro = cadastroMaisRecente(db, ctx);
  if (!cadastro) return { ok: false, motivo: 'pendencia_inexistente' };

  // Escrita e trilha numa transação só: a resposta do interessado só existe na
  // trilha (D-083), e perder o evento seria perder a resposta inteira (seção 8).
  // E a leitura que decide a escrita mora dentro dela (D-212, D-264): o status
  // lido é o `valor_anterior` do evento e é ele que recusa a segunda resposta.
  const decidido = db.transacao<
    | { ok: false; motivo: MotivoRecusaComplementacao }
    | { ok: true; linha: LinhaPendencia; status: StatusPendencia }
  >(() => {
    const linha = repo.um<LinhaPendencia>('lead_pendencias', entrada.pendenciaId, {
      onde: 'lead_id = ?',
      parametros: [cadastro.id],
    });
    if (!linha) return { ok: false, motivo: 'pendencia_inexistente' };

    const status = statusDaLinha(linha);
    if (!pendenciaViva(status)) return { ok: false, motivo: 'pendencia_encerrada' };
    // Responder duas vezes é recusado, e não idempotente: a segunda gravação
    // sobrescreveria `respondida_em` e apagaria em silêncio quando a pessoa
    // respondeu de verdade. Quem já respondeu não vê mais o botão; a segunda
    // chamada vem de aba velha ou de requisição montada à mão.
    if (aguardaEquipe(status)) return { ok: false, motivo: 'pendencia_respondida' };
    exigirTransicaoPendenciaValida(status, 'RESPONDIDA');

    repo.atualizar('lead_pendencias', linha.id, {
      status: 'RESPONDIDA',
      respondida_em: iso,
      respondida_por_user_id: ctx.userId,
      atualizado_em: iso,
    });

    registrarEvento(
      db,
      {
        ator: contexto.ator,
        origem: contexto.origem,
        organizationId: linha.organization_id,
        entidade: 'lead_pendencias',
        entidadeId: linha.id,
        acao: ACAO_COMPLEMENTACAO.respondida,
        campo: 'status',
        valorAnterior: status,
        valorNovo: 'RESPONDIDA',
        detalhe: { leadId: linha.lead_id, mensagem },
      },
      agora,
    );

    return { ok: true, linha, status };
  });
  if (!decidido.ok) return decidido;

  return { ok: true, pendenciaId: decidido.linha.id, status: 'RESPONDIDA' };
}

// ---------------------------------------------------------------------------
// Encerramento pela equipe
// ---------------------------------------------------------------------------

export type ResultadoEncerramento =
  | { ok: true; pendenciaId: string; status: StatusPendencia; statusLead: StatusLead }
  | { ok: false; motivo: MotivoRecusaComplementacao };

function encerrar(
  db: Banco,
  ctx: Contexto,
  entrada: { pendenciaId: string; organizacao: string; notaInterna?: string | null },
  destino: Extract<StatusPendencia, 'RESOLVIDA' | 'CANCELADA'>,
  contexto: ContextoComplementacao,
): ResultadoEncerramento {
  exigirPermissao(ctx, PERMISSAO_EQUIPE);
  const organizacao = escopoDeDados(ctx, entrada.organizacao);
  const agora = contexto.agora ?? new Date();
  const iso = agora.toISOString();
  const repo = repositorio(db, ctx);

  const notaInterna = limpar(entrada.notaInterna);
  if (notaInterna && notaInterna.length > LIMITE_NOTA_INTERNA) {
    return { ok: false, motivo: 'nota_longa' };
  }

  // Encerramento e trilha são atômicos por causa da seção 8: pendência fechada
  // sem evento perderia quem fechou, quando e de que status para qual. E a
  // leitura que **decide** a escrita mora na mesma transação (D-212, D-264):
  // o status lido é o `valor_anterior` do evento, e lido fora dela cancelar um
  // pedido que outra requisição acabou de resolver gravava "de ABERTA para
  // CANCELADA" sobre uma pendência que já estava RESOLVIDA.
  const decidido = db.transacao<
    | { ok: false; motivo: MotivoRecusaComplementacao }
    | { ok: true; linha: LinhaPendencia; status: StatusPendencia; statusLead: StatusLead }
  >(() => {
    const linha = repo.um<LinhaPendencia>('lead_pendencias', entrada.pendenciaId, { organizacao });
    if (!linha) return { ok: false, motivo: 'pendencia_inexistente' };

    const status = statusDaLinha(linha);
    if (!pendenciaViva(status)) return { ok: false, motivo: 'pendencia_encerrada' };
    exigirTransicaoPendenciaValida(status, destino);

    repo.atualizar(
      'lead_pendencias',
      linha.id,
      {
        status: destino,
        // `resolvida_em` é a coluna que o CHECK da migração exige em `RESOLVIDA`.
        // Em `CANCELADA` ela fica nula: cancelar não é resolver, e misturar as
        // duas datas apagaria a diferença no relatório.
        ...(destino === 'RESOLVIDA'
          ? { resolvida_em: iso, resolvida_por_user_id: ctx.userId }
          : {}),
        ...(notaInterna ? { nota_interna: notaInterna } : {}),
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
        entidade: 'lead_pendencias',
        entidadeId: linha.id,
        acao:
          destino === 'RESOLVIDA'
            ? ACAO_COMPLEMENTACAO.resolvida
            : ACAO_COMPLEMENTACAO.cancelada,
        campo: 'status',
        valorAnterior: status,
        valorNovo: destino,
        detalhe: { leadId: linha.lead_id, notaInterna },
      },
      agora,
    );

    const base: Trilha = {
      ator: contexto.ator,
      origem: contexto.origem,
      organizationId: organizacao,
      entidade: 'lead_pendencias',
      entidadeId: linha.id,
    };

    // Última pendência viva encerrada devolve o lead à análise: deixá-lo em
    // "aguardando documentos" sem nada pendente mente ao interessado.
    //
    // `LEITURA_DENTRO_DA_TRANSACAO` (D-212, D-264): esta contagem decide se o
    // status do lead muda. Lida depois do `COMMIT`, uma pendência aberta na
    // janela entre a contagem e a chamada devolvia o lead a `EM_ANALISE` com
    // pendência viva — a Central dizia "nada pendente" com um pedido na tela.
    // Agora ela mora na transação que encerrou a pendência, e `moverStatus`
    // roda como SAVEPOINT dentro dela: encerrar a pendência e mover o status
    // do lead passaram a ser atômicos, que é mais do que havia antes.
    const sobraram = pendenciasVivas(db, ctx, linha.lead_id, { organizacao });
    const statusLead =
      sobraram.length === 0
        ? moverStatus(db, ctx, linha.lead_id, STATUS_SEM_PENDENCIA, organizacao, base, agora)
        : statusDoLead(db, ctx, linha.lead_id, organizacao);

    return { ok: true, linha, status, statusLead };
  });
  if (!decidido.ok) return decidido;

  return {
    ok: true,
    pendenciaId: decidido.linha.id,
    status: destino,
    statusLead: decidido.statusLead,
  };
}

/** A equipe confere e dá o pedido por atendido. */
export function resolverComplementacao(
  db: Banco,
  ctx: Contexto,
  entrada: { pendenciaId: string; organizacao: string; notaInterna?: string | null },
  contexto: ContextoComplementacao,
): ResultadoEncerramento {
  return encerrar(db, ctx, entrada, 'RESOLVIDA', contexto);
}

/** A equipe desiste do pedido: deixou de ser necessário. */
export function cancelarComplementacao(
  db: Banco,
  ctx: Contexto,
  entrada: { pendenciaId: string; organizacao: string; notaInterna?: string | null },
  contexto: ContextoComplementacao,
): ResultadoEncerramento {
  return encerrar(db, ctx, entrada, 'CANCELADA', contexto);
}

// ---------------------------------------------------------------------------
// Apoio ao Painel
// ---------------------------------------------------------------------------

/** Catálogo de documentos para o seletor de referência do pedido. */
export function referenciasDeDocumento(db: Banco): Array<{ chave: string; nome: string }> {
  return tiposDeDocumento(db).map((tipo) => ({ chave: tipo.chave, nome: tipo.nome }));
}

// ---------------------------------------------------------------------------
// Reabertura
// ---------------------------------------------------------------------------

/**
 * A equipe conferiu a resposta e ela não resolveu: o pedido volta a `ABERTA`
 * com o texto do que ainda falta.
 *
 * `lib/dominio/pendencias.ts` já descreve `RESPONDIDA → ABERTA` como "o caso
 * real de a resposta não resolver", e até a análise documental entrar (tarefa
 * 3.6) ninguém usava a transição. Sem ela, recusar de novo um documento já
 * respondido deixava a Central dizendo "recebemos a sua resposta e vamos
 * conferir" **depois** de a conferência ter recusado — e o motivo novo nunca
 * chegava ao texto que o interessado lê.
 *
 * A descrição é substituída, e a antiga vai para a trilha como valor anterior:
 * o que a equipe pedia antes é histórico, não o pedido de agora.
 */
export function reabrirComplementacao(
  db: Banco,
  ctx: Contexto,
  entrada: {
    pendenciaId: string;
    organizacao: string;
    descricao: string;
    notaInterna?: string | null;
  },
  contexto: ContextoComplementacao,
): ResultadoEncerramento {
  exigirPermissao(ctx, PERMISSAO_EQUIPE);
  const organizacao = escopoDeDados(ctx, entrada.organizacao);
  const agora = contexto.agora ?? new Date();
  const iso = agora.toISOString();
  const repo = repositorio(db, ctx);

  const descricao = limpar(entrada.descricao) ?? '';
  if (descricao.length < LIMITE_DESCRICAO.minimo) {
    return { ok: false, motivo: 'descricao_curta' };
  }
  if (descricao.length > LIMITE_DESCRICAO.maximo) {
    return { ok: false, motivo: 'descricao_longa' };
  }
  const notaInterna = limpar(entrada.notaInterna);
  if (notaInterna && notaInterna.length > LIMITE_NOTA_INTERNA) {
    return { ok: false, motivo: 'nota_longa' };
  }

  // A descrição antiga só sobrevive na trilha: escrever a nova sem gravar o
  // evento perderia o valor anterior para sempre, contra a seção 8. E a
  // leitura que decide a reabertura mora na mesma transação (D-212, D-264):
  // `status` e `descricao` lidos aqui são o `antes` da trilha, e fora dela a
  // reabertura descreveria um pedido que outra requisição já tinha mudado.
  const decidido = db.transacao<
    | { ok: false; motivo: MotivoRecusaComplementacao }
    | { ok: true; linha: LinhaPendencia; status: StatusPendencia }
  >(() => {
    const linha = repo.um<LinhaPendencia>('lead_pendencias', entrada.pendenciaId, { organizacao });
    if (!linha) return { ok: false, motivo: 'pendencia_inexistente' };

    const status = statusDaLinha(linha);
    if (!pendenciaViva(status)) return { ok: false, motivo: 'pendencia_encerrada' };
    // Pedido que nunca foi respondido já está `ABERTA`: reabrir não é o verbo.
    if (status !== 'RESPONDIDA') return { ok: false, motivo: 'pendencia_encerrada' };
    exigirTransicaoPendenciaValida(status, 'ABERTA');

    repo.atualizar(
      'lead_pendencias',
      linha.id,
      {
        status: 'ABERTA',
        descricao,
        // A data da resposta é apagada: ela descrevia uma resposta que não
        // serviu, e mantê-la faria a Central contar os dias do pedido novo a
        // partir de um fato antigo. Quem respondeu, quando e o quê fica na
        // trilha, que é onde histórico mora (D-083).
        respondida_em: null,
        respondida_por_user_id: null,
        ...(notaInterna ? { nota_interna: notaInterna } : {}),
        atualizado_em: iso,
      },
      organizacao,
    );

    registrarAlteracao(
      db,
      {
        ator: contexto.ator,
        origem: contexto.origem,
        organizationId: organizacao,
        entidade: 'lead_pendencias',
        entidadeId: linha.id,
        acao: ACAO_COMPLEMENTACAO.solicitada,
        antes: { status, descricao: linha.descricao },
        depois: { status: 'ABERTA', descricao },
        detalhe: { leadId: linha.lead_id, reaberta: true, notaInterna },
      },
      agora,
    );

    return { ok: true, linha, status };
  });
  if (!decidido.ok) return decidido;
  const { linha } = decidido;

  const base: Trilha = {
    ator: contexto.ator,
    origem: contexto.origem,
    organizationId: organizacao,
    entidade: 'lead_pendencias',
    entidadeId: linha.id,
  };

  const statusLead = moverStatus(
    db,
    ctx,
    linha.lead_id,
    STATUS_COM_PENDENCIA,
    organizacao,
    base,
    agora,
  );

  return { ok: true, pendenciaId: linha.id, status: 'ABERTA', statusLead };
}

/**
 * O interessado enviou versão nova de um documento que a equipe havia recusado:
 * a pendência daquele documento passa a esperar conferência.
 *
 * Chamada pela borda do envio (`fluxo-documentos.ts`), e não de dentro de
 * `enviarDocumento`, por dois motivos: `complementacao.ts` já depende de
 * `upload.ts` (o catálogo de tipos vem de lá), e a dependência inversa fecharia
 * um ciclo entre os dois módulos. É o mesmo arranjo de `fluxo-conta.ts`
 * disparando a consulta de CNPJ.
 *
 * Sem isto, o reenvio deixava o documento em "Em análise" e a pendência em
 * `ABERTA`: a Central pedia ao interessado que anexasse o arquivo que ele
 * acabara de anexar, e o prazo podia vencer sobre pedido já atendido. A
 * pendência tinha virado a segunda fonte de verdade de "este documento espera
 * o cliente", sincronizada em dois dos três eventos — o erro que D-006 evita.
 *
 * Nunca lança e nunca desfaz o envio: sem permissão de editar o cadastro, ou
 * sem pendência daquele documento, devolve `0` e o arquivo continua gravado.
 */
export function marcarEnvioComoResposta(
  db: Banco,
  ctx: Contexto,
  entrada: { leadId: string; chaveTipo: string; mensagem?: string | null },
  contexto: ContextoComplementacao,
): number {
  if (!temPermissao(ctx, PERMISSAO_CLIENTE)) return 0;

  const alvo = pendenciasVivas(db, ctx, entrada.leadId).filter(
    (p) => p.tipo === 'DOCUMENTO' && p.referencia === entrada.chaveTipo && p.status === 'ABERTA',
  );

  let respondidas = 0;
  for (const pendencia of alvo) {
    const r = responderComplementacao(
      db,
      ctx,
      { pendenciaId: pendencia.id, mensagem: entrada.mensagem ?? null },
      contexto,
    );
    if (r.ok) respondidas += 1;
  }
  return respondidas;
}
