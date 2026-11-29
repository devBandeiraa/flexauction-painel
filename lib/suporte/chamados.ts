/**
 * Chamados da empresa, na Central (seção 5.8, três primeiros itens; tarefa
 * 6.11).
 *
 * ---------------------------------------------------------------------------
 * A regra desta tela em uma frase
 * ---------------------------------------------------------------------------
 * **O cliente lê mensagem pública e nada mais.** Comentário interno
 * (`visibilidade = 'INTERNA'`) é recado entre colegas da Flex e não existe para
 * esta biblioteca: o filtro está na consulta, não na tela, e a tela nem recebe
 * a linha. É o que a tarefa 6.13 manda testar direto na função de leitura, e é
 * por isso que `VISIBILIDADE_DO_CLIENTE` é constante importada e não literal
 * repetido.
 *
 * ---------------------------------------------------------------------------
 * Guarda e recorte
 * ---------------------------------------------------------------------------
 * Toda função exportada confere por conta própria (D-250, D-252): escopo
 * `CLIENTE` — a equipe da Flex trabalha a fila no Painel, com outras funções —,
 * `suporte.ler` para ler e `ticket.abrir` para abrir ou responder. A
 * organização vem **da sessão**, nunca da requisição: id de chamado trocado à
 * mão na URL não acha linha de outra empresa, porque a consulta leva
 * `organization_id = ?` com o valor da sessão.
 *
 * ---------------------------------------------------------------------------
 * Trilha
 * ---------------------------------------------------------------------------
 * Abertura, resposta e mudança de estado gravam auditoria **dentro da mesma
 * transação** da escrita que elas descrevem (seção 8). Nada de "grava e depois
 * audita": processo que morra no meio deixaria chamado sem autor.
 */
import { registrarAlteracao, registrarEvento } from '../auditoria.ts';
import { exigirEscopo, exigirPermissao, pode } from '../auth/rbac.ts';
import type { Banco } from '../db/driver.ts';
import { repositorio } from '../db/repositorio.ts';
import { dataHoraBR } from '../dominio/formato.ts';
import { novoId } from '../dominio/id.ts';
import { orgIdObrigatorio, type Contexto } from '../tenant/contexto.ts';
import type { ArquivoRecebido } from '../documentos/arquivo.ts';
import {
  anexosDoChamado,
  prepararAnexos,
  registrarAnexos,
  type AnexoPreparado,
  type AnexoVisivel,
  type MotivoRecusaAnexo,
} from './anexos.ts';
import {
  eCategoria,
  ePrioridade,
  encerrado,
  LIMITES,
  ROTULO_CATEGORIA,
  ROTULO_PRIORIDADE,
  ROTULO_STATUS,
  transicaoPermitida,
  VISIBILIDADE_DO_CLIENTE,
  type CategoriaTicket,
  type PrioridadeTicket,
  type StatusTicket,
} from './estados.ts';
import type { Escrita } from './chamado-tipos.ts';

export const ROTA_SUPORTE_CENTRAL = '/central/suporte';

export type { Escrita } from './chamado-tipos.ts';

/** Entidade da trilha. Uma constante: a consulta do histórico depende dela. */
export const ENTIDADE_TICKET = 'ticket';

export const ACAO_TICKET = {
  aberto: 'ticket.aberto',
  mensagemCliente: 'ticket.mensagem.cliente',
  mensagemFlex: 'ticket.mensagem.flex',
  comentarioInterno: 'ticket.comentario.interno',
  statusMudou: 'ticket.status.mudou',
  prioridadeMudou: 'ticket.prioridade.mudou',
  responsavelMudou: 'ticket.responsavel.mudou',
} as const;

// ---------------------------------------------------------------------------
// Leitura
// ---------------------------------------------------------------------------

export type ChamadoResumido = {
  id: string;
  codigo: string;
  assunto: string;
  categoria: CategoriaTicket;
  categoriaRotulo: string;
  status: StatusTicket;
  statusRotulo: string;
  /** Prioridade **efetiva**, a que a Flex definiu. Nula até ela classificar. */
  prioridade: PrioridadeTicket | null;
  prioridadeRotulo: string | null;
  /** O que a empresa sugeriu na abertura. */
  prioridadeSugerida: PrioridadeTicket | null;
  prioridadeSugeridaRotulo: string | null;
  /** Nome de quem atende, do lado da Flex. Nulo quando ninguém pegou. */
  responsavel: string | null;
  abertoEm: string;
  /** Data e hora da última mensagem **pública**, ou da abertura. */
  ultimaMensagemEm: string;
  /** Quantas mensagens públicas o chamado tem. */
  mensagens: number;
  /** `true` quando a bola está com a empresa. */
  aguardaCliente: boolean;
  encerrado: boolean;
};

export type MeusChamados = {
  chamados: ChamadoResumido[];
  abertos: number;
  aguardandoCliente: number;
  /** Tem `ticket.abrir`? A tela fica em leitura quando não. */
  podeAbrir: boolean;
};

export type MensagemVisivel = {
  id: string;
  autor: string;
  daFlex: boolean;
  quando: string;
  corpo: string;
};

export type ChamadoDetalhado = ChamadoResumido & {
  descricao: string;
  historico: MensagemVisivel[];
  anexos: AnexoVisivel[];
  podeResponder: boolean;
};

/** A chave de leitura, tipada e única para todas as funções daqui. */
function exigirLeitura(ctx: Contexto): void {
  exigirEscopo(ctx, 'CLIENTE');
  exigirPermissao(ctx, 'suporte.ler');
}

/** Quem abre e responde chamado pela empresa. */
export function podeAbrirChamado(ctx: Contexto): boolean {
  return ctx.escopo === 'CLIENTE' && pode(ctx, 'ticket.abrir');
}

type LinhaChamado = {
  id: string;
  codigo: string;
  assunto: string;
  descricao: string;
  categoria: string;
  status: string;
  prioridade: string | null;
  prioridade_sugerida: string | null;
  responsavel_nome: string | null;
  aberto_em: string;
  ultima_publica_em: string | null;
  publicas: number;
};

/**
 * O `SELECT` da lista e do detalhe, com a mesma montagem.
 *
 * Duas montagens seriam duas noções de "qual é o estado deste chamado", e a
 * pessoa veria contagem de mensagens diferente na lista e no detalhe. As duas
 * subconsultas contam **só mensagem pública**, pelo mesmo motivo da leitura:
 * "3 mensagens" com um comentário interno no meio contaria para o cliente uma
 * conversa que ele não tem.
 */
const SELECT_CHAMADO = `
  SELECT t.id, t.codigo, t.assunto, t.descricao, t.categoria, t.status,
         t.prioridade, t.prioridade_sugerida, t.aberto_em,
         u.nome AS responsavel_nome,
         (SELECT MAX(m.criado_em) FROM ticket_mensagens m
           WHERE m.ticket_id = t.id AND m.organization_id = t.organization_id
             AND m.visibilidade = ?) AS ultima_publica_em,
         (SELECT COUNT(*) FROM ticket_mensagens m
           WHERE m.ticket_id = t.id AND m.organization_id = t.organization_id
             AND m.visibilidade = ?) AS publicas
    FROM tickets t
    LEFT JOIN users u ON u.id = t.responsavel_user_id
`;

function resumir(linha: LinhaChamado): ChamadoResumido {
  const status = String(linha.status) as StatusTicket;
  const categoria = String(linha.categoria) as CategoriaTicket;
  const prioridade = linha.prioridade === null ? null : (String(linha.prioridade) as PrioridadeTicket);
  const sugerida =
    linha.prioridade_sugerida === null
      ? null
      : (String(linha.prioridade_sugerida) as PrioridadeTicket);

  return {
    id: String(linha.id),
    codigo: String(linha.codigo),
    assunto: String(linha.assunto),
    categoria,
    categoriaRotulo: ROTULO_CATEGORIA[categoria].titulo,
    status,
    statusRotulo: ROTULO_STATUS[status],
    prioridade,
    prioridadeRotulo: prioridade === null ? null : ROTULO_PRIORIDADE[prioridade],
    prioridadeSugerida: sugerida,
    prioridadeSugeridaRotulo: sugerida === null ? null : ROTULO_PRIORIDADE[sugerida],
    responsavel: linha.responsavel_nome ?? null,
    abertoEm: dataHoraBR(String(linha.aberto_em)),
    ultimaMensagemEm: dataHoraBR(String(linha.ultima_publica_em ?? linha.aberto_em)),
    mensagens: Number(linha.publicas ?? 0),
    aguardaCliente: status === 'AGUARDANDO_CLIENTE',
    encerrado: encerrado(status),
  };
}

/** Os chamados da empresa da sessão, do mais recente para o mais antigo. */
export function meusChamados(db: Banco, ctx: Contexto): MeusChamados {
  exigirLeitura(ctx);

  const orgId = orgIdObrigatorio(ctx);
  const linhas = repositorio(db, ctx).consultaCrua<LinhaChamado>(
    `${SELECT_CHAMADO}
      WHERE t.organization_id = ?
      ORDER BY t.aberto_em DESC, t.id DESC`,
    [VISIBILIDADE_DO_CLIENTE, VISIBILIDADE_DO_CLIENTE, orgId],
    { tabela: 'tickets' },
  );

  const chamados = linhas.map(resumir);

  return {
    chamados,
    abertos: chamados.filter((c) => !c.encerrado).length,
    aguardandoCliente: chamados.filter((c) => c.aguardaCliente).length,
    podeAbrir: podeAbrirChamado(ctx),
  };
}

/**
 * Um chamado da empresa da sessão, com histórico e anexos.
 *
 * Devolve `null` — e não erro — quando o id não é da empresa: "não existe para
 * você" e "existe mas é de outra empresa" têm de ser indistinguíveis, senão a
 * própria resposta diz que o chamado existe (seção 8).
 */
export function chamadoDaCentral(db: Banco, ctx: Contexto, id: string): ChamadoDetalhado | null {
  exigirLeitura(ctx);

  const orgId = orgIdObrigatorio(ctx);
  const repo = repositorio(db, ctx);

  const linha = repo.consultaCrua<LinhaChamado>(
    `${SELECT_CHAMADO}
      WHERE t.organization_id = ? AND t.id = ?`,
    [VISIBILIDADE_DO_CLIENTE, VISIBILIDADE_DO_CLIENTE, orgId, id],
    { tabela: 'tickets' },
  )[0];
  if (!linha) return null;

  // O filtro de visibilidade é a linha mais importante deste módulo.
  const mensagens = repo.consultaCrua<{
    id: string;
    lado: string;
    autor_nome: string;
    corpo: string;
    criado_em: string;
  }>(
    `SELECT id, lado, autor_nome, corpo, criado_em
       FROM ticket_mensagens
      WHERE organization_id = ? AND ticket_id = ? AND visibilidade = ?
      ORDER BY criado_em, id`,
    [orgId, id, VISIBILIDADE_DO_CLIENTE],
    { tabela: 'ticket_mensagens' },
  );

  const resumo = resumir(linha);

  return {
    ...resumo,
    descricao: String(linha.descricao),
    historico: mensagens.map((m) => ({
      id: String(m.id),
      autor: String(m.autor_nome),
      daFlex: m.lado === 'FLEX',
      quando: dataHoraBR(String(m.criado_em)),
      corpo: String(m.corpo),
    })),
    // Sem `incluirInternos`: a Central nunca vê anexo de comentário interno.
    anexos: anexosDoChamado(db, ctx, id),
    // Chamado fechado não recebe mensagem nova. Resolvido recebe, e volta para
    // atendimento: é assim que o cliente diz "não resolveu".
    podeResponder: podeAbrirChamado(ctx) && resumo.status !== 'FECHADO',
  };
}

// ---------------------------------------------------------------------------
// Escrita
// ---------------------------------------------------------------------------

export type MotivoRecusaChamado =
  | 'sem_permissao'
  | 'invalido'
  | 'nao_encontrado'
  | 'encerrado'
  | 'anexo'
  | 'transicao_invalida';

export type ResultadoChamado =
  | { ok: true; id: string; codigo: string }
  | {
      ok: false;
      motivo: MotivoRecusaChamado;
      campos?: Record<string, string>;
      detalheAnexo?: { motivo: MotivoRecusaAnexo; detalhe?: string };
    };

export const MENSAGEM_RECUSA: Record<MotivoRecusaChamado, string> = {
  sem_permissao: 'O seu perfil não abre nem responde chamado pela empresa.',
  invalido: 'Confira os campos do chamado.',
  nao_encontrado: 'Esse chamado não está na sua lista.',
  encerrado: 'Esse chamado está fechado. Abra um novo para falar do assunto.',
  anexo: 'Não foi possível anexar o arquivo.',
  transicao_invalida: 'Esse chamado não aceita essa mudança de estado.',
};

export type EntradaAbertura = {
  categoria: string;
  assunto: string;
  descricao: string;
  prioridadeSugerida: string;
  arquivos?: readonly ArquivoRecebido[];
};

/**
 * Tira caractere de controle e corta no teto do CHECK da migração — o banco
 * recusaria, e recusa de CHECK não dá mensagem útil a quem digitou.
 *
 * A quebra de linha **fica**, e o espaço em sequência também: o conteúdo mais
 * comum de um chamado técnico é rastro de pilha ou trecho de log colado, e
 * colapsar espaço destrói a indentação que faz esse texto ser legível.
 */
function limparTexto(valor: string, maximo: number): string {
  return [...valor]
    .filter((c) => {
      const codigo = c.codePointAt(0) ?? 0;
      return codigo >= 32 || c === '\n';
    })
    .join('')
    .trim()
    .slice(0, maximo);
}

/**
 * O mesmo, para campo de uma linha só.
 *
 * O assunto vira manchete da tela e linha da fila: quebra de linha nele sai
 * como um `h1` de três andares, e espaço em sequência como buraco no meio do
 * título. Os dois viram um espaço simples.
 */
function limparLinha(valor: string, maximo: number): string {
  return limparTexto(valor, maximo).replace(/\s+/g, ' ').trim().slice(0, maximo);
}

function validarAbertura(entrada: EntradaAbertura) {
  const erros: Record<string, string> = {};

  const assunto = limparLinha(entrada.assunto ?? '', LIMITES.assuntoMax);
  const descricao = limparTexto(entrada.descricao ?? '', LIMITES.descricaoMax);

  if (assunto.length < LIMITES.assuntoMin) {
    erros.assunto = 'Escreva um assunto com pelo menos 3 caracteres.';
  }
  if (descricao.length < LIMITES.descricaoMin) {
    erros.descricao = 'Conte o que aconteceu em pelo menos 10 caracteres.';
  }

  const categoria = eCategoria(entrada.categoria ?? '') ? entrada.categoria : null;
  if (categoria === null) erros.categoria = 'Escolha a categoria do chamado.';

  const prioridade = ePrioridade(entrada.prioridadeSugerida ?? '')
    ? entrada.prioridadeSugerida
    : null;
  if (prioridade === null) erros.prioridadeSugerida = 'Diga qual é a urgência.';

  return {
    erros,
    assunto,
    descricao,
    categoria: categoria as CategoriaTicket | null,
    prioridade: prioridade as PrioridadeTicket | null,
  };
}

/** Prefixo do protocolo. Ver `proximoCodigo`. */
const PREFIXO_CODIGO = 'CH';

/**
 * Próximo protocolo do ano, lido **dentro** da transação.
 *
 * Mesmo desenho de `proximoCodigo` dos contratos, e pelo mesmo motivo: lido
 * fora, duas aberturas simultâneas calculam o mesmo número, e a segunda bate na
 * chave única de `codigo` — o que é melhor do que dois chamados com o mesmo
 * protocolo, mas ainda é um erro que o cliente vê sem precisar ver.
 *
 * A sequência é global da plataforma, não por empresa: o protocolo é o que a
 * pessoa cita ao telefone, e dois clientes com "CH-2026-0001" obrigariam a
 * equipe a perguntar "de qual empresa?" em toda conversa. Em troca, a sequência
 * revela o volume de chamados da Flex a quem souber lê-la — custo aceito, e o
 * id opaco continua sendo o que vai na URL.
 */
function proximoCodigo(db: Banco, ano: number): string {
  const faixa = `${PREFIXO_CODIGO}-${ano}-`;
  const linha = db.one<{ ultimo: number | null }>(
    `SELECT MAX(CAST(substr(codigo, ?) AS INTEGER)) AS ultimo
       FROM tickets
      WHERE codigo GLOB ?`,
    [faixa.length + 1, `${faixa}[0-9]*`],
  );
  return `${faixa}${String((linha?.ultimo ?? 0) + 1).padStart(4, '0')}`;
}

/** Nome de quem escreveu, copiado para a linha sobreviver à saída da pessoa. */
function nomeDoAtor(db: Banco, ctx: Contexto, escrita: Escrita): string {
  if (escrita.ator.nome) return escrita.ator.nome;
  const linha = db.one<{ nome: string }>('SELECT nome FROM users WHERE id = ?', [ctx.userId]);
  return linha?.nome ?? 'Usuário da empresa';
}

/**
 * Abre um chamado da empresa da sessão (seção 5.8, primeiro item).
 *
 * Os arquivos vão para o armazenamento **antes** da transação (ver
 * `prepararAnexos`), e as linhas de anexo entram **dentro** dela, junto do
 * chamado e da trilha: ou tudo entra, ou nada entra.
 */
export async function abrirChamado(
  db: Banco,
  ctx: Contexto,
  entrada: EntradaAbertura,
  escrita: Escrita,
  agora: Date = new Date(),
): Promise<ResultadoChamado> {
  exigirLeitura(ctx);
  if (!podeAbrirChamado(ctx)) return { ok: false, motivo: 'sem_permissao' };

  const { erros, assunto, descricao, categoria, prioridade } = validarAbertura(entrada);
  if (Object.keys(erros).length > 0) return { ok: false, motivo: 'invalido', campos: erros };
  if (categoria === null || prioridade === null) return { ok: false, motivo: 'invalido' };

  const orgId = orgIdObrigatorio(ctx);
  const id = novoId('tkt');
  const iso = agora.toISOString();
  const autor = nomeDoAtor(db, ctx, escrita);

  let anexos: AnexoPreparado[] = [];
  if (entrada.arquivos && entrada.arquivos.length > 0) {
    const preparo = await prepararAnexos(entrada.arquivos, {
      organizationId: orgId,
      ticketId: id,
    });
    if (!preparo.ok) {
      return {
        ok: false,
        motivo: 'anexo',
        detalheAnexo: { motivo: preparo.motivo, detalhe: preparo.detalhe },
      };
    }
    anexos = preparo.anexos;
  }

  const codigo = db.transacao(() => {
    const codigo = proximoCodigo(db, agora.getUTCFullYear());

    db.run(
      `INSERT INTO tickets
         (id, organization_id, codigo, categoria, assunto, descricao, prioridade_sugerida,
          status, aberto_por_user_id, aberto_em, atualizado_em)
       VALUES (?, ?, ?, ?, ?, ?, ?, 'ABERTO', ?, ?, ?)`,
      [id, orgId, codigo, categoria, assunto, descricao, prioridade, ctx.userId, iso, iso],
    );

    registrarAnexos(
      db,
      anexos,
      {
        organizationId: orgId,
        ticketId: id,
        mensagemId: null,
        userId: ctx.userId,
        lado: 'CLIENTE',
        visibilidade: VISIBILIDADE_DO_CLIENTE,
      },
      agora,
    );

    registrarEvento(
      db,
      {
        ...escrita,
        organizationId: orgId,
        acao: ACAO_TICKET.aberto,
        entidade: ENTIDADE_TICKET,
        entidadeId: id,
        campo: 'status',
        valorNovo: 'ABERTO',
        detalhe: {
          protocolo: codigo,
          categoria,
          assunto,
          prioridadeSugerida: prioridade,
          anexos: anexos.length,
          autor,
        },
      },
      agora,
    );

    return codigo;
  });

  return { ok: true, id, codigo };
}

export type EntradaResposta = {
  chamadoId: string;
  corpo: string;
  arquivos?: readonly ArquivoRecebido[];
};

/**
 * Resposta do cliente, com anexo de evidência (seção 5.8, terceiro item).
 *
 * A mensagem nasce **pública**: o CHECK da migração recusa `INTERNA` do lado
 * `CLIENTE`, e aqui a visibilidade é constante, não parâmetro — formulário da
 * Central não escolhe visibilidade.
 *
 * O estado é relido **dentro** da transação: lido fora, a resposta do cliente
 * poderia reabrir um chamado que a equipe fechou no mesmo segundo.
 */
export async function responderChamado(
  db: Banco,
  ctx: Contexto,
  entrada: EntradaResposta,
  escrita: Escrita,
  agora: Date = new Date(),
): Promise<ResultadoChamado> {
  exigirLeitura(ctx);
  if (!podeAbrirChamado(ctx)) return { ok: false, motivo: 'sem_permissao' };

  const corpo = limparTexto(entrada.corpo ?? '', LIMITES.mensagemMax);
  if (corpo.length < LIMITES.mensagemMin) {
    return { ok: false, motivo: 'invalido', campos: { corpo: 'Escreva a sua resposta.' } };
  }

  const orgId = orgIdObrigatorio(ctx);
  const repo = repositorio(db, ctx);

  // Leitura com o recorte por empresa: id de outra empresa não acha linha.
  const atual = repo.consultaCrua<{ id: string; codigo: string; status: string }>(
    'SELECT id, codigo, status FROM tickets WHERE organization_id = ? AND id = ?',
    [orgId, entrada.chamadoId],
    { tabela: 'tickets' },
  )[0];
  if (!atual) return { ok: false, motivo: 'nao_encontrado' };
  if (String(atual.status) === 'FECHADO') return { ok: false, motivo: 'encerrado' };

  const autor = nomeDoAtor(db, ctx, escrita);
  const mensagemId = novoId('tms');
  const iso = agora.toISOString();

  let anexos: AnexoPreparado[] = [];
  if (entrada.arquivos && entrada.arquivos.length > 0) {
    const preparo = await prepararAnexos(entrada.arquivos, {
      organizationId: orgId,
      ticketId: entrada.chamadoId,
    });
    if (!preparo.ok) {
      return {
        ok: false,
        motivo: 'anexo',
        detalheAnexo: { motivo: preparo.motivo, detalhe: preparo.detalhe },
      };
    }
    anexos = preparo.anexos;
  }

  const feito = db.transacao(() => {
    const confirmado = db.one<{ status: string }>(
      'SELECT status FROM tickets WHERE id = ? AND organization_id = ?',
      [entrada.chamadoId, orgId],
    );
    if (!confirmado) return { erro: 'nao_encontrado' as const };

    const de = String(confirmado.status) as StatusTicket;
    if (de === 'FECHADO') return { erro: 'encerrado' as const };

    db.run(
      `INSERT INTO ticket_mensagens
         (id, organization_id, ticket_id, visibilidade, lado, autor_user_id, autor_nome,
          corpo, criado_em)
       VALUES (?, ?, ?, ?, 'CLIENTE', ?, ?, ?, ?)`,
      [
        mensagemId,
        orgId,
        entrada.chamadoId,
        VISIBILIDADE_DO_CLIENTE,
        ctx.userId,
        autor,
        corpo,
        iso,
      ],
    );

    registrarAnexos(
      db,
      anexos,
      {
        organizationId: orgId,
        ticketId: entrada.chamadoId,
        mensagemId,
        userId: ctx.userId,
        lado: 'CLIENTE',
        visibilidade: VISIBILIDADE_DO_CLIENTE,
      },
      agora,
    );

    registrarEvento(
      db,
      {
        ...escrita,
        organizationId: orgId,
        acao: ACAO_TICKET.mensagemCliente,
        entidade: ENTIDADE_TICKET,
        entidadeId: entrada.chamadoId,
        detalhe: { mensagemId, anexos: anexos.length, autor, protocolo: String(atual.codigo) },
      },
      agora,
    );

    // Resposta do cliente devolve a bola à Flex. `ABERTO` fica como está:
    // ninguém pegou ainda, e mover para "em atendimento" afirmaria que alguém
    // pegou.
    const para: StatusTicket | null =
      de === 'AGUARDANDO_CLIENTE' || de === 'RESOLVIDO' ? 'EM_ATENDIMENTO' : null;

    if (para !== null) {
      if (!transicaoPermitida(de, para)) return { erro: 'transicao_invalida' as const };
      db.run(
        `UPDATE tickets
            SET status = ?, fechado_em = NULL, atualizado_em = ?
          WHERE id = ? AND organization_id = ?`,
        [para, iso, entrada.chamadoId, orgId],
      );
      registrarAlteracao(
        db,
        {
          ...escrita,
          organizationId: orgId,
          acao: ACAO_TICKET.statusMudou,
          entidade: ENTIDADE_TICKET,
          entidadeId: entrada.chamadoId,
          antes: { status: de },
          depois: { status: para },
          detalhe: { motivo: 'resposta do cliente', protocolo: String(atual.codigo) },
        },
        agora,
      );
    } else {
      db.run('UPDATE tickets SET atualizado_em = ? WHERE id = ? AND organization_id = ?', [
        iso,
        entrada.chamadoId,
        orgId,
      ]);
    }

    return { erro: null };
  });

  if (feito.erro) return { ok: false, motivo: feito.erro };
  return { ok: true, id: entrada.chamadoId, codigo: String(atual.codigo) };
}
