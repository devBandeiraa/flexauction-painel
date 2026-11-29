/**
 * Implantação e checklist de entrada em produção (seções 6.8 e 7; tarefa 6.15).
 *
 * ---------------------------------------------------------------------------
 * A regra que não se negocia
 * ---------------------------------------------------------------------------
 * A seção 7 dá à implantação uma regra essencial de uma linha: "acesso ao
 * produto só é liberado quando autorizado". Autorizado, aqui, tem definição
 * verificável: a implantação da empresa está `CONCLUIDA` **e** nenhum item
 * obrigatório do checklist está pendente. Quem cobra isso é
 * `conferirEntradaEmProducao`, chamada por `salvarAcessoAoProduto` dentro da
 * transação da liberação — a trava é do servidor, e a tela só explica o que
 * falta.
 *
 * Duas condições e não uma porque elas erram em direções diferentes: o estado é
 * a decisão da equipe, e o checklist é a prova do que foi feito. Estado
 * `CONCLUIDA` com item obrigatório aberto é a equipe tendo pulado uma etapa;
 * checklist inteiro marcado com estado `HOMOLOGACAO` é trabalho feito e ainda
 * não aprovado. Nos dois casos o acesso espera.
 *
 * ---------------------------------------------------------------------------
 * Guarda e recorte
 * ---------------------------------------------------------------------------
 * Toda função exportada confere escopo e permissão por conta própria (D-250) e
 * filtra por `organization_id` no servidor (D-252). A implantação é dado da
 * empresa, e a tela é do Painel: a empresa vem do argumento e o repositório
 * exige que a sessão da Flex declare qual delas está sendo lida. A lista geral
 * atravessa empresas de propósito — é a fila de trabalho da equipe —, e por
 * isso ela exige escopo `FLEX` antes de qualquer consulta, como a fila de
 * chamados.
 *
 * `conferirEntradaEmProducao` é a exceção que confirma a regra: ela é chamada de
 * dentro de outra escrita já autorizada, então não confere permissão (seria a
 * permissão de quem libera o acesso, não a de quem lê a implantação) — mas
 * filtra pela empresa recebida e **não** aceita omissão dela.
 */
import {
  registrarAlteracao,
  registrarEvento,
  type Ator,
  type Origem,
} from '../auditoria.ts';
import type { ChavePermissao } from '../auth/permissoes.ts';
import {
  PERMISSAO_EDICAO_PRODUCAO,
  PERMISSAO_LEITURA_PRODUCAO,
} from './permissoes.ts';
import { MANTER_RESPONSAVEL, SEM_RESPONSAVEL_IMPLANTACAO } from './implantacao-tipos.ts';
import { exigirEscopo, exigirPermissao, pode } from '../auth/rbac.ts';
import type { Banco, Parametro } from '../db/driver.ts';
import { repositorio } from '../db/repositorio.ts';
import { dataHoraBR } from '../dominio/formato.ts';
import { novoId } from '../dominio/id.ts';
import { revogarLiberacaoPorImplantacao } from '../produto/acesso-produto.ts';
import type { Contexto } from '../tenant/contexto.ts';
import {
  CHECKLIST_PADRAO,
  ESTADO_QUE_AUTORIZA_PRODUCAO,
  LIMITES_IMPLANTACAO,
  ROTULO_ESTADO,
  eEstadoImplantacao,
  eLadoItem,
  transicaoPermitida,
  type EstadoImplantacao,
  type LadoItem,
} from './estados.ts';
import {
  conferirEntradaEmProducao,
  type ConferenciaDeProducao,
} from './producao.ts';

export const ENTIDADE_IMPLANTACAO = 'implantacoes';
export const ENTIDADE_ITEM = 'implantacao_itens';

/** Rotas do Painel. */
export const ROTA_IMPLANTACAO = '/admin/implantacao';
export function rotaDaImplantacao(organizacaoId: string): string {
  return `${ROTA_IMPLANTACAO}/${organizacaoId}`;
}

/**
 * Permissões.
 *
 * A implantação é provisionamento, e por isso reaproveita o par que já governa
 * o inventário de ambientes e o cadastro dos endereços do produto:
 * `infra.ler` e `infra.editar` (ver D-B53). Não há `implantacao.*` no catálogo,
 * e criar a chave custaria migração de papel, catálogo tipado e dois nomes para
 * o mesmo recorte — pelo mesmo motivo de D-B43.
 */
export const PERMISSAO_LEITURA: ChavePermissao = PERMISSAO_LEITURA_PRODUCAO;
export const PERMISSAO_EDICAO: ChavePermissao = PERMISSAO_EDICAO_PRODUCAO;

export const ACAO_IMPLANTACAO = {
  criada: 'implantacao.criada',
  estado: 'implantacao.estado.mudou',
  itemCriado: 'implantacao.item.criado',
  itemEditado: 'implantacao.item.editado',
  itemConclusao: 'implantacao.item.conclusao.mudou',
  itemRemovido: 'implantacao.item.removido',
} as const;

function exigirLeitura(ctx: Contexto): void {
  exigirEscopo(ctx, 'FLEX');
  exigirPermissao(ctx, PERMISSAO_LEITURA);
}

// ---------------------------------------------------------------------------
// A trava mora em `./producao.ts` — ver o cabeçalho de lá. Reexportada aqui
// porque a ficha do Painel devolve a conferência junto com o checklist.
// ---------------------------------------------------------------------------
export { conferirEntradaEmProducao } from './producao.ts';
export type { ConferenciaDeProducao } from './producao.ts';

// ---------------------------------------------------------------------------
// Leitura: a fila de implantações
// ---------------------------------------------------------------------------

export type LinhaDaLista = {
  organizacaoId: string;
  razaoSocial: string;
  statusCliente: string;
  /** `null` quando a empresa é cliente e ninguém abriu a implantação. */
  estado: EstadoImplantacao | null;
  responsavel: string | null;
  itens: number;
  concluidos: number;
  obrigatoriosPendentes: number;
  /**
   * Já formatada para a tela (`dataHoraBR`), não ISO.
   *
   * Toda data que sai desta camada sai pronta para ser escrita — aqui, em
   * `iniciadaEm`, `concluidaEm` e `concluidoEm`. A tela que a reformatasse
   * passaria texto em português para `new Date` e quebraria com
   * `Invalid time value`, que foi o defeito achado na verificação da 6.15.
   */
  atualizadoEm: string | null;
  /** Já pode liberar o acesso ao produto. */
  pronta: boolean;
};

export type ListaDeImplantacoes = {
  linhas: LinhaDaLista[];
  abertas: number;
  prontas: number;
  semImplantacao: number;
};

/**
 * A fila de implantações de todos os clientes.
 *
 * Quem entra na lista: toda empresa que **já tem** implantação, mais toda
 * empresa que deixou de ser prospect e ainda não tem uma. A segunda metade é o
 * ponto da tela — "quem entrou e ninguém começou a implantar" é justamente o
 * caso que se perde quando a lista só mostra o que existe no banco.
 */
export function listaDeImplantacoes(db: Banco, ctx: Contexto): ListaDeImplantacoes {
  exigirLeitura(ctx);

  const linhas = db
    .query<{
      organization_id: string;
      razao_social: string;
      status: string;
      estado: string | null;
      responsavel: string | null;
      atualizado_em: string | null;
      itens: number;
      concluidos: number;
      pendentes: number;
      obrigatorios: number;
    }>(
      `SELECT
         o.id            AS organization_id,
         o.razao_social  AS razao_social,
         o.status        AS status,
         i.estado        AS estado,
         u.nome          AS responsavel,
         i.atualizado_em AS atualizado_em,
         COALESCE(c.itens, 0)      AS itens,
         COALESCE(c.concluidos, 0) AS concluidos,
         COALESCE(c.pendentes, 0)  AS pendentes,
         COALESCE(c.obrigatorios, 0) AS obrigatorios
       FROM organizations o
       LEFT JOIN implantacoes i
         ON i.organization_id = o.id AND i.excluido_em IS NULL
       LEFT JOIN users u ON u.id = i.responsavel_user_id
       LEFT JOIN (
         SELECT implantacao_id,
                COUNT(*) AS itens,
                SUM(CASE WHEN concluido_em IS NOT NULL THEN 1 ELSE 0 END) AS concluidos,
                SUM(CASE WHEN obrigatorio = 1 AND concluido_em IS NULL THEN 1 ELSE 0 END) AS pendentes,
                SUM(CASE WHEN obrigatorio = 1 THEN 1 ELSE 0 END) AS obrigatorios
           FROM implantacao_itens
          WHERE excluido_em IS NULL
          GROUP BY implantacao_id
       ) c ON c.implantacao_id = i.id
       WHERE o.excluido_em IS NULL
         AND (i.id IS NOT NULL OR o.status <> 'PROSPECT')
       ORDER BY
         CASE WHEN i.id IS NULL THEN 0 ELSE 1 END,
         CASE i.estado WHEN 'BLOQUEADA' THEN 0 WHEN 'AGUARDANDO_CLIENTE' THEN 1
                       WHEN 'EM_ANDAMENTO' THEN 2 WHEN 'NAO_INICIADA' THEN 3
                       WHEN 'HOMOLOGACAO' THEN 4 ELSE 5 END,
         o.razao_social COLLATE NOCASE`,
    )
    .map((l) => {
      const estado = l.estado && eEstadoImplantacao(l.estado) ? l.estado : null;
      const pendentes = Number(l.pendentes ?? 0);
      const itens = Number(l.itens ?? 0);
      return {
        organizacaoId: String(l.organization_id),
        razaoSocial: String(l.razao_social),
        statusCliente: String(l.status),
        estado,
        responsavel: l.responsavel ? String(l.responsavel) : null,
        itens,
        concluidos: Number(l.concluidos ?? 0),
        obrigatoriosPendentes: pendentes,
        atualizadoEm: l.atualizado_em ? dataHoraBR(String(l.atualizado_em)) : null,
        // A mesma conta da trava, e de propósito escrita nos mesmos termos:
        // estado concluído, nada obrigatório pendente e checklist obrigatório
        // existente. Contar `itens` aqui divergiria da trava, que só olha
        // obrigatórios: implantação só com item opcional aparecia como
        // "pronta para liberar" e o servidor recusava.
        pronta:
          estado === ESTADO_QUE_AUTORIZA_PRODUCAO &&
          pendentes === 0 &&
          Number(l.obrigatorios ?? 0) > 0,
      };
    });

  return {
    linhas,
    abertas: linhas.filter((l) => l.estado !== null && l.estado !== ESTADO_QUE_AUTORIZA_PRODUCAO)
      .length,
    prontas: linhas.filter((l) => l.pronta).length,
    semImplantacao: linhas.filter((l) => l.estado === null).length,
  };
}

// ---------------------------------------------------------------------------
// Leitura: a ficha de uma empresa
// ---------------------------------------------------------------------------

export type ItemDoChecklist = {
  id: string;
  titulo: string;
  obrigatorio: boolean;
  responsavel: LadoItem;
  ordem: number;
  /** Já formatada para a tela (`dataHoraBR`), não ISO. */
  concluidoEm: string | null;
  concluidoPor: string | null;
  observacao: string | null;
};

export type FichaDeImplantacao = {
  organizacaoId: string;
  razaoSocial: string;
  statusCliente: string;
  /** `null` quando ninguém abriu a implantação desta empresa. */
  id: string | null;
  estado: EstadoImplantacao | null;
  responsavelUserId: string | null;
  responsavel: string | null;
  observacao: string | null;
  /** Já formatadas para a tela (`dataHoraBR`), não ISO. */
  iniciadaEm: string | null;
  concluidaEm: string | null;
  itens: ItemDoChecklist[];
  /** Transições que a equipe pode pedir a partir do estado de agora. */
  proximosEstados: readonly EstadoImplantacao[];
  /** A mesma conferência que a trava do acesso ao produto faz. */
  conferencia: ConferenciaDeProducao;
  /** Quem a equipe pode pôr como responsável. */
  atendentes: { id: string; nome: string }[];
  podeEditar: boolean;
};

export function fichaDeImplantacao(
  db: Banco,
  ctx: Contexto,
  organizacaoId: string,
): FichaDeImplantacao | null {
  exigirLeitura(ctx);

  const orgId = (organizacaoId ?? '').trim();
  if (orgId === '') return null;

  const repo = repositorio(db, ctx);

  // A empresa passa pelo repositório, que exige a organização declarada: é ele
  // que impede o Painel de ler por id sem dizer de quem é o dado.
  const empresa = repo.consultaCrua<{ id: string; razao_social: string; status: string }>(
    `SELECT organizations.id, organizations.razao_social, organizations.status
       FROM organizations
      WHERE organizations.id = ? AND organizations.excluido_em IS NULL`,
    [orgId],
    { tabela: 'organizations', organizacao: orgId },
  )[0];
  if (!empresa) return null;

  const linha = repo.lista<{
    id: string;
    estado: string;
    responsavel_user_id: string | null;
    observacao: string | null;
    iniciada_em: string | null;
    concluida_em: string | null;
  }>(ENTIDADE_IMPLANTACAO, { organizacao: orgId, limite: 1 })[0];

  const itens: ItemDoChecklist[] = linha
    ? repo
        .lista<{
          id: string;
          titulo: string;
          obrigatorio: number;
          responsavel: string;
          ordem: number;
          concluido_em: string | null;
          concluido_por_user_id: string | null;
          observacao: string | null;
        }>(ENTIDADE_ITEM, {
          organizacao: orgId,
          onde: 'implantacao_id = ?',
          parametros: [linha.id],
          ordem: { coluna: 'ordem' },
        })
        .map((l) => ({
          id: String(l.id),
          titulo: String(l.titulo),
          obrigatorio: Number(l.obrigatorio) === 1,
          responsavel: eLadoItem(String(l.responsavel)) ? (l.responsavel as LadoItem) : 'FLEX',
          ordem: Number(l.ordem),
          concluidoEm: l.concluido_em ? dataHoraBR(String(l.concluido_em)) : null,
          concluidoPor: l.concluido_por_user_id
            ? (db.one<{ nome: string }>('SELECT nome FROM users WHERE id = ?', [
                l.concluido_por_user_id,
              ])?.nome ?? null)
            : null,
          observacao: l.observacao ? String(l.observacao) : null,
        }))
    : [];

  const estado = linha && eEstadoImplantacao(linha.estado) ? linha.estado : null;

  const responsavel = linha?.responsavel_user_id
    ? (db.one<{ nome: string }>('SELECT nome FROM users WHERE id = ?', [
        linha.responsavel_user_id,
      ])?.nome ?? null)
    : null;

  // Quem pode responder pela implantação: usuário da Flex que exerce
  // `infra.editar`. Oferecer todo mundo do escopo `FLEX` poria na lista quem
  // não pode mexer na ficha — o apontamento que a fila de chamados levou para
  // o backlog, e que aqui não se repete.
  const atendentes = db
    .query<{ id: string; nome: string }>(
      `SELECT u.id, u.nome
         FROM users u
         JOIN memberships m ON m.user_id = u.id AND m.revogado_em IS NULL
         JOIN role_permissions rp ON rp.role_id = m.role_id
         JOIN permissions p ON p.id = rp.permission_id
        WHERE u.escopo = 'FLEX' AND u.excluido_em IS NULL AND u.ativo = 1
          AND p.chave = ?
        GROUP BY u.id, u.nome
        ORDER BY u.nome COLLATE NOCASE`,
      [PERMISSAO_EDICAO],
    )
    .map((l) => ({ id: String(l.id), nome: String(l.nome) }));

  return {
    organizacaoId: orgId,
    razaoSocial: String(empresa.razao_social),
    statusCliente: String(empresa.status),
    id: linha ? String(linha.id) : null,
    estado,
    responsavelUserId: linha?.responsavel_user_id ? String(linha.responsavel_user_id) : null,
    responsavel,
    observacao: linha?.observacao ? String(linha.observacao) : null,
    iniciadaEm: linha?.iniciada_em ? dataHoraBR(String(linha.iniciada_em)) : null,
    concluidaEm: linha?.concluida_em ? dataHoraBR(String(linha.concluida_em)) : null,
    itens,
    proximosEstados: estado ? proximosDe(estado) : [],
    conferencia: conferirEntradaEmProducao(db, ctx, orgId),
    atendentes,
    podeEditar: pode(ctx, PERMISSAO_EDICAO),
  };
}

function proximosDe(estado: EstadoImplantacao): readonly EstadoImplantacao[] {
  // A lista vem do mapa de transições, e não de uma segunda cópia da regra: o
  // seletor da tela e a recusa do servidor têm de falar a mesma coisa.
  return (
    [
      'NAO_INICIADA',
      'EM_ANDAMENTO',
      'AGUARDANDO_CLIENTE',
      'HOMOLOGACAO',
      'CONCLUIDA',
      'BLOQUEADA',
    ] as const
  ).filter((destino) => transicaoPermitida(estado, destino));
}

// ---------------------------------------------------------------------------
// Escrita
// ---------------------------------------------------------------------------

export type MotivoRecusa =
  | 'sem_permissao'
  | 'sem_empresa'
  | 'sem_implantacao'
  | 'ja_existe'
  | 'transicao_invalida'
  | 'estado_desconhecido'
  | 'item_desconhecido'
  | 'invalido';

export const MENSAGEM_RECUSA: Record<MotivoRecusa, string> = {
  sem_permissao:
    'Mexer na implantação exige a permissão de editar infraestrutura, que o seu perfil não tem.',
  sem_empresa: 'Essa empresa não existe por aqui.',
  sem_implantacao: 'Essa empresa não tem implantação aberta.',
  ja_existe: 'Essa empresa já tem uma implantação aberta.',
  transicao_invalida: 'A implantação não vai desse estado para esse outro.',
  estado_desconhecido: 'Esse estado de implantação não existe.',
  item_desconhecido: 'Esse item do checklist não existe nesta implantação.',
  invalido: 'Confira os campos marcados.',
};

export type ErrosImplantacao = Record<string, string>;

export type ResultadoImplantacao =
  | { ok: true; id: string; feito?: string }
  | { ok: false; motivo: MotivoRecusa; campos?: ErrosImplantacao };

export type ContextoDeEscrita = { ator: Ator; origem: Origem };

function exigirEdicao(ctx: Contexto): ResultadoImplantacao | null {
  exigirEscopo(ctx, 'FLEX');
  return pode(ctx, PERMISSAO_EDICAO) ? null : { ok: false, motivo: 'sem_permissao' };
}

/** A empresa existe, e o repositório exigiu que a sessão dissesse qual é. */
function empresaViva(db: Banco, ctx: Contexto, orgId: string): boolean {
  return (
    repositorio(db, ctx).consultaCrua<{ id: string }>(
      `SELECT organizations.id FROM organizations
        WHERE organizations.id = ? AND organizations.excluido_em IS NULL`,
      [orgId],
      { tabela: 'organizations', organizacao: orgId },
    ).length > 0
  );
}

function implantacaoViva(
  db: Banco,
  orgId: string,
): { id: string; estado: string; iniciada_em: string | null } | null {
  return (
    db.one<{ id: string; estado: string; iniciada_em: string | null }>(
      `SELECT id, estado, iniciada_em FROM implantacoes
        WHERE organization_id = ? AND excluido_em IS NULL LIMIT 1`,
      [orgId],
    ) ?? null
  );
}

/**
 * Abre a implantação de uma empresa, já com o checklist de partida.
 *
 * O checklist entra na mesma transação da implantação, e não num segundo ato:
 * implantação criada e checklist perdido no meio do caminho é exatamente a
 * ficha que autorizaria a entrada em produção sem nada a conferir.
 */
export function abrirImplantacao(
  db: Banco,
  ctx: Contexto,
  organizacaoId: string,
  { ator, origem }: ContextoDeEscrita,
): ResultadoImplantacao {
  const recusa = exigirEdicao(ctx);
  if (recusa) return recusa;

  const orgId = (organizacaoId ?? '').trim();
  if (orgId === '') return { ok: false, motivo: 'sem_empresa' };
  if (!empresaViva(db, ctx, orgId)) return { ok: false, motivo: 'sem_empresa' };

  const iso = new Date().toISOString();
  const repo = repositorio(db, ctx);

  return db.transacao<ResultadoImplantacao>(() => {
    // Dentro da transação, como em `salvarAcessoAoProduto`: entre o render e o
    // envio outra pessoa pode ter aberto a implantação, e o índice único
    // recusaria o INSERT com um erro que a tela não sabe traduzir.
    if (implantacaoViva(db, orgId)) return { ok: false, motivo: 'ja_existe' };

    const id = repo.inserir(
      ENTIDADE_IMPLANTACAO,
      {
        id: novoId('imp'),
        estado: 'NAO_INICIADA',
        responsavel_user_id: ctx.userId,
        criado_em: iso,
        atualizado_em: iso,
      },
      orgId,
    );

    CHECKLIST_PADRAO.forEach((item, indice) => {
      repo.inserir(
        ENTIDADE_ITEM,
        {
          id: novoId('imi'),
          implantacao_id: id,
          titulo: item.titulo,
          obrigatorio: item.obrigatorio ? 1 : 0,
          responsavel: item.responsavel,
          ordem: (indice + 1) * 10,
          criado_em: iso,
          atualizado_em: iso,
        },
        orgId,
      );
    });

    registrarEvento(db, {
      ator,
      origem,
      organizationId: orgId,
      acao: ACAO_IMPLANTACAO.criada,
      entidade: ENTIDADE_IMPLANTACAO,
      entidadeId: id,
      campo: 'estado',
      valorAnterior: null,
      valorNovo: 'NAO_INICIADA',
      detalhe: { itens: CHECKLIST_PADRAO.length },
    });

    return {
      ok: true,
      id,
      feito:
        'Implantação aberta com o checklist de partida. Ajuste os itens que este cliente exige e avance o estado conforme o trabalho andar.',
    };
  });
}

export type EntradaEstado = {
  organizacaoId: string;
  estado: string;
  responsavelUserId: string;
  observacao: string;
};

/**
 * Avança (ou recua) o estado da implantação, com a trilha campo a campo.
 *
 * Três regras:
 *
 *  1. a transição vem do mapa de `estados.ts`, e um destino fora dele é
 *     recusado — inclusive quando a tela manda o que o seletor não oferecia;
 *  2. `iniciada_em` é gravado na **primeira** saída de `NAO_INICIADA` e nunca
 *     reescrito: quando a implantação começou é fato, e um recuo para
 *     `EM_ANDAMENTO` meses depois não muda esse fato;
 *  3. `concluida_em` acompanha o estado nos dois sentidos, porque o CHECK da
 *     migração exige a data em `CONCLUIDA` e a proíbe fora dela — e porque a
 *     trava do acesso ao produto lê o estado de agora.
 */
export function mudarEstadoDaImplantacao(
  db: Banco,
  ctx: Contexto,
  entrada: EntradaEstado,
  { ator, origem }: ContextoDeEscrita,
): ResultadoImplantacao {
  const recusa = exigirEdicao(ctx);
  if (recusa) return recusa;

  const orgId = (entrada.organizacaoId ?? '').trim();
  if (orgId === '') return { ok: false, motivo: 'sem_empresa' };
  if (!empresaViva(db, ctx, orgId)) return { ok: false, motivo: 'sem_empresa' };

  const destino = (entrada.estado ?? '').trim();
  // O seletor chega sem escolha quando a pessoa não tocou nele, e a recusa
  // precisa dizer isso — "esse estado não existe" mandaria procurar um
  // defeito onde só falta uma escolha.
  if (destino === '') {
    return {
      ok: false,
      motivo: 'invalido',
      campos: { estado: 'Escolha para onde a implantação vai.' },
    };
  }
  if (!eEstadoImplantacao(destino)) return { ok: false, motivo: 'estado_desconhecido' };

  const observacao = limparTexto(entrada.observacao ?? '');
  if (observacao.length > LIMITES_IMPLANTACAO.observacaoMax) {
    return {
      ok: false,
      motivo: 'invalido',
      campos: {
        observacao: `A observação passa de ${LIMITES_IMPLANTACAO.observacaoMax} caracteres. Encurte o texto.`,
      },
    };
  }
  // Bloqueio sem motivo escrito é bloqueio que ninguém sabe desfazer, e a
  // observação é o único lugar em que esse motivo cabe.
  if (destino === 'BLOQUEADA' && observacao === '') {
    return {
      ok: false,
      motivo: 'invalido',
      campos: { observacao: 'Diga o que está impedindo a implantação.' },
    };
  }

  const pessoa = (entrada.responsavelUserId ?? '').trim();
  // Três pedidos diferentes, e o campo em branco é o mais conservador dos
  // três: não mexer. Apagar quem responde pela implantação é ato explícito,
  // e não o efeito colateral de um formulário que não tocou no seletor.
  const manterResponsavel = pessoa === '' || pessoa === MANTER_RESPONSAVEL;
  const tirarResponsavel = pessoa === SEM_RESPONSAVEL_IMPLANTACAO;
  if (!manterResponsavel && !tirarResponsavel) {
    const existe = db.one<{ id: string }>(
      `SELECT id FROM users WHERE id = ? AND escopo = 'FLEX' AND excluido_em IS NULL AND ativo = 1`,
      [pessoa],
    );
    if (!existe) {
      return {
        ok: false,
        motivo: 'invalido',
        campos: { responsavel: 'Essa pessoa não está na equipe da Flex.' },
      };
    }
  }

  const iso = new Date().toISOString();
  const repo = repositorio(db, ctx);

  return db.transacao<ResultadoImplantacao>(() => {
    const atual = implantacaoViva(db, orgId);
    if (!atual) return { ok: false, motivo: 'sem_implantacao' };

    const de = eEstadoImplantacao(atual.estado) ? atual.estado : null;
    if (de === null) return { ok: false, motivo: 'estado_desconhecido' };
    if (de !== destino && !transicaoPermitida(de, destino)) {
      return { ok: false, motivo: 'transicao_invalida' };
    }

    const antes = repo.lista<{
      estado: string;
      responsavel_user_id: string | null;
      observacao: string | null;
    }>(ENTIDADE_IMPLANTACAO, { organizacao: orgId, limite: 1 })[0]!;

    const dados: Record<string, Parametro> = {
      estado: destino,
      responsavel_user_id: manterResponsavel
        ? (antes.responsavel_user_id ?? null)
        : tirarResponsavel
          ? null
          : pessoa,
      observacao: observacao === '' ? null : observacao,
      atualizado_em: iso,
    };
    if (destino !== 'NAO_INICIADA' && atual.iniciada_em === null) dados.iniciada_em = iso;
    // Só quando o estado muda de verdade: pedir `CONCLUIDA` sobre `CONCLUIDA`
    // (para mexer só na observação) reescrevia a data de conclusão, e quando a
    // implantação terminou é fato, não carimbo da última gravação.
    if (de !== destino) {
      dados.concluida_em = destino === ESTADO_QUE_AUTORIZA_PRODUCAO ? iso : null;
    }

    repo.atualizar(ENTIDADE_IMPLANTACAO, atual.id, dados, orgId);

    const campos = ['estado', 'responsavel_user_id', 'observacao'];
    registrarAlteracao(db, {
      ator,
      origem,
      organizationId: orgId,
      acao: ACAO_IMPLANTACAO.estado,
      entidade: ENTIDADE_IMPLANTACAO,
      entidadeId: atual.id,
      antes: {
        estado: antes.estado,
        responsavel_user_id: antes.responsavel_user_id ?? null,
        observacao: antes.observacao ?? null,
      },
      depois: {
        estado: destino,
        responsavel_user_id: dados.responsavel_user_id,
        observacao: dados.observacao,
      },
      campos,
    });

    // Sair de `CONCLUIDA` é dizer que o ambiente não está pronto, e liberação
    // de pé sobre isso é a Central entregando endereço de ambiente que a
    // própria equipe acabou de declarar não pronto. As duas coisas mudam na
    // mesma transação.
    const revogou =
      de === ESTADO_QUE_AUTORIZA_PRODUCAO && destino !== ESTADO_QUE_AUTORIZA_PRODUCAO
        ? revogarLiberacaoPorImplantacao(
            db,
            ctx,
            orgId,
            `Implantação voltou para "${ROTULO_ESTADO[destino]}".`,
            { ator, origem },
          )
        : false;

    // Concluir a implantação é o ato que destrava o acesso ao produto, e a
    // conferência roda aqui para que a tela diga a verdade sobre isso em vez de
    // prometer uma liberação que a trava vai recusar depois.
    const conferencia = conferirEntradaEmProducao(db, ctx, orgId);
    const feito =
      destino === ESTADO_QUE_AUTORIZA_PRODUCAO
        ? conferencia.autorizada
          ? 'Implantação concluída. O acesso ao produto já pode ser liberado na ficha do cliente.'
          : `Implantação concluída, mas o acesso ao produto continua travado. ${conferencia.motivo}`
        : revogou
          ? `Implantação em "${ROTULO_ESTADO[destino]}". O acesso ao produto desta empresa foi bloqueado junto, porque ele dependia da implantação concluída.`
          : `Implantação em "${ROTULO_ESTADO[destino]}".`;

    return { ok: true, id: atual.id, feito };
  });
}

/** O que a trilha diz quando a revogação não tem motivo mais específico. */
const MOTIVO_PADRAO_REVOGACAO = 'A implantação deixou de autorizar a entrada em produção.';

/**
 * Derruba a liberação do acesso quando o checklist deixa de autorizar.
 *
 * Chamado por toda escrita que mexe no checklist — marcar, desmarcar, editar
 * a obrigatoriedade e retirar item —, **dentro da transação dela**. A trava de
 * `salvarAcessoAoProduto` só olha a transição para `LIBERADO`: sem isto, era
 * possível liberar o acesso com tudo pronto e, no clique seguinte, reabrir um
 * item obrigatório e deixar a Central entregando os endereços de um ambiente
 * que a equipe acabou de declarar não pronto. Foi o achado da revisão
 * independente da 6.15.
 *
 * Faz par com o que `mudarEstadoDaImplantacao` já fazia ao sair de
 * `CONCLUIDA`: as duas pontas que podem tirar a autorização agora derrubam a
 * liberação, e "liberado" nunca fica de pé sobre implantação que não autoriza.
 */
function derrubarLiberacaoSeDeixouDeAutorizar(
  db: Banco,
  ctx: Contexto,
  orgId: string,
  { ator, origem }: ContextoDeEscrita,
): boolean {
  const conferencia = conferirEntradaEmProducao(db, ctx, orgId);
  if (conferencia.autorizada) return false;
  return revogarLiberacaoPorImplantacao(
    db,
    ctx,
    orgId,
    conferencia.motivo ?? MOTIVO_PADRAO_REVOGACAO,
    { ator, origem },
  );
}

export type EntradaItem = {
  organizacaoId: string;
  /** Vazio cria um item novo. */
  id: string;
  titulo: string;
  obrigatorio: boolean;
  responsavel: string;
  observacao: string;
};

/** Grava um item do checklist, novo ou existente. */
export function salvarItem(
  db: Banco,
  ctx: Contexto,
  entrada: EntradaItem,
  { ator, origem }: ContextoDeEscrita,
): ResultadoImplantacao {
  const recusa = exigirEdicao(ctx);
  if (recusa) return recusa;

  const orgId = (entrada.organizacaoId ?? '').trim();
  if (orgId === '') return { ok: false, motivo: 'sem_empresa' };
  if (!empresaViva(db, ctx, orgId)) return { ok: false, motivo: 'sem_empresa' };

  const titulo = limparTexto(entrada.titulo ?? '');
  const campos: ErrosImplantacao = {};
  if (titulo.length < LIMITES_IMPLANTACAO.tituloMin) {
    campos.titulo = 'Diga o que precisa estar feito, em pelo menos três caracteres.';
  } else if (titulo.length > LIMITES_IMPLANTACAO.tituloMax) {
    campos.titulo = `O título passa de ${LIMITES_IMPLANTACAO.tituloMax} caracteres. Encurte.`;
  }

  const observacao = limparTexto(entrada.observacao ?? '');
  if (observacao.length > LIMITES_IMPLANTACAO.observacaoItemMax) {
    campos.observacaoItem = `A observação passa de ${LIMITES_IMPLANTACAO.observacaoItemMax} caracteres. Encurte.`;
  }

  const lado = (entrada.responsavel ?? '').trim();
  if (!eLadoItem(lado)) campos.responsavelItem = 'Escolha de quem é a tarefa.';

  if (Object.keys(campos).length > 0) return { ok: false, motivo: 'invalido', campos };

  const iso = new Date().toISOString();
  const repo = repositorio(db, ctx);
  const itemId = (entrada.id ?? '').trim();

  return db.transacao<ResultadoImplantacao>(() => {
    const implantacao = implantacaoViva(db, orgId);
    if (!implantacao) return { ok: false, motivo: 'sem_implantacao' };

    if (itemId === '') {
      const ultima = db.one<{ ordem: number | null }>(
        `SELECT MAX(ordem) AS ordem FROM implantacao_itens
          WHERE implantacao_id = ? AND organization_id = ? AND excluido_em IS NULL`,
        [implantacao.id, orgId],
      );
      const id = repo.inserir(
        ENTIDADE_ITEM,
        {
          id: novoId('imi'),
          implantacao_id: implantacao.id,
          titulo,
          obrigatorio: entrada.obrigatorio ? 1 : 0,
          responsavel: lado,
          ordem: Number(ultima?.ordem ?? 0) + 10,
          observacao: observacao === '' ? null : observacao,
          criado_em: iso,
          atualizado_em: iso,
        },
        orgId,
      );

      registrarEvento(db, {
        ator,
        origem,
        organizationId: orgId,
        acao: ACAO_IMPLANTACAO.itemCriado,
        entidade: ENTIDADE_ITEM,
        entidadeId: id,
        campo: 'titulo',
        valorAnterior: null,
        valorNovo: titulo,
        detalhe: { obrigatorio: entrada.obrigatorio, responsavel: lado },
      });

      // Item obrigatório novo entra pendente, e pendente tira a autorização de
      // quem já estava liberado.
      const revogou = derrubarLiberacaoSeDeixouDeAutorizar(db, ctx, orgId, { ator, origem });

      return {
        ok: true,
        id,
        feito: revogou
          ? 'Item acrescentado ao checklist. O acesso ao produto foi bloqueado: o checklist deixou de autorizar a entrada em produção.'
          : 'Item acrescentado ao checklist.',
      };
    }

    const atual = repo.lista<{
      id: string;
      titulo: string;
      obrigatorio: number;
      responsavel: string;
      observacao: string | null;
    }>(ENTIDADE_ITEM, {
      organizacao: orgId,
      onde: 'id = ? AND implantacao_id = ?',
      parametros: [itemId, implantacao.id],
      limite: 1,
    })[0];
    if (!atual) return { ok: false, motivo: 'item_desconhecido' };

    const depois = {
      titulo,
      obrigatorio: entrada.obrigatorio ? 1 : 0,
      responsavel: lado,
      observacao: observacao === '' ? null : observacao,
    };

    repo.atualizar(ENTIDADE_ITEM, atual.id, { ...depois, atualizado_em: iso }, orgId);

    registrarAlteracao(db, {
      ator,
      origem,
      organizationId: orgId,
      acao: ACAO_IMPLANTACAO.itemEditado,
      entidade: ENTIDADE_ITEM,
      entidadeId: atual.id,
      antes: {
        titulo: atual.titulo,
        obrigatorio: Number(atual.obrigatorio),
        responsavel: atual.responsavel,
        observacao: atual.observacao ?? null,
      },
      depois,
      campos: ['titulo', 'obrigatorio', 'responsavel', 'observacao'],
    });

    const revogou = derrubarLiberacaoSeDeixouDeAutorizar(db, ctx, orgId, { ator, origem });

    return {
      ok: true,
      id: atual.id,
      feito: revogou
        ? 'Item atualizado. O acesso ao produto foi bloqueado: o checklist deixou de autorizar a entrada em produção.'
        : 'Item atualizado.',
    };
  });
}

export type EntradaConclusao = {
  organizacaoId: string;
  id: string;
  concluir: boolean;
};

/**
 * Marca ou desmarca um item do checklist.
 *
 * Quem marcou vai para a coluna e para a trilha: é esse par (item, pessoa) que
 * autoriza a entrada em produção, e sem autor o checklist seria uma lista de
 * caixas sem responsável nenhum.
 */
export function definirConclusaoDoItem(
  db: Banco,
  ctx: Contexto,
  entrada: EntradaConclusao,
  { ator, origem }: ContextoDeEscrita,
): ResultadoImplantacao {
  const recusa = exigirEdicao(ctx);
  if (recusa) return recusa;

  const orgId = (entrada.organizacaoId ?? '').trim();
  if (orgId === '') return { ok: false, motivo: 'sem_empresa' };
  if (!empresaViva(db, ctx, orgId)) return { ok: false, motivo: 'sem_empresa' };

  const itemId = (entrada.id ?? '').trim();
  if (itemId === '') return { ok: false, motivo: 'item_desconhecido' };

  const iso = new Date().toISOString();
  const repo = repositorio(db, ctx);

  return db.transacao<ResultadoImplantacao>(() => {
    const implantacao = implantacaoViva(db, orgId);
    if (!implantacao) return { ok: false, motivo: 'sem_implantacao' };

    const atual = repo.lista<{
      id: string;
      titulo: string;
      concluido_em: string | null;
      concluido_por_user_id: string | null;
    }>(ENTIDADE_ITEM, {
      organizacao: orgId,
      onde: 'id = ? AND implantacao_id = ?',
      parametros: [itemId, implantacao.id],
      limite: 1,
    })[0];
    if (!atual) return { ok: false, motivo: 'item_desconhecido' };

    const depois = {
      concluido_em: entrada.concluir ? iso : null,
      concluido_por_user_id: entrada.concluir ? ctx.userId : null,
    };

    repo.atualizar(ENTIDADE_ITEM, atual.id, { ...depois, atualizado_em: iso }, orgId);

    registrarAlteracao(db, {
      ator,
      origem,
      organizationId: orgId,
      acao: ACAO_IMPLANTACAO.itemConclusao,
      entidade: ENTIDADE_ITEM,
      entidadeId: atual.id,
      antes: {
        concluido_em: atual.concluido_em ?? null,
        concluido_por_user_id: atual.concluido_por_user_id ?? null,
      },
      depois,
      campos: ['concluido_em', 'concluido_por_user_id'],
    });

    const revogou = derrubarLiberacaoSeDeixouDeAutorizar(db, ctx, orgId, { ator, origem });

    const base = entrada.concluir
      ? `"${atual.titulo}" marcado como feito.`
      : `"${atual.titulo}" voltou para pendente.`;
    return {
      ok: true,
      id: atual.id,
      feito: revogou
        ? `${base} O acesso ao produto foi bloqueado: o checklist deixou de autorizar a entrada em produção.`
        : base,
    };
  });
}

/** Remove um item do checklist, por exclusão lógica. */
export function removerItem(
  db: Banco,
  ctx: Contexto,
  entrada: { organizacaoId: string; id: string },
  { ator, origem }: ContextoDeEscrita,
): ResultadoImplantacao {
  const recusa = exigirEdicao(ctx);
  if (recusa) return recusa;

  const orgId = (entrada.organizacaoId ?? '').trim();
  if (orgId === '') return { ok: false, motivo: 'sem_empresa' };
  if (!empresaViva(db, ctx, orgId)) return { ok: false, motivo: 'sem_empresa' };

  const itemId = (entrada.id ?? '').trim();
  if (itemId === '') return { ok: false, motivo: 'item_desconhecido' };

  const iso = new Date().toISOString();
  const repo = repositorio(db, ctx);

  return db.transacao<ResultadoImplantacao>(() => {
    const implantacao = implantacaoViva(db, orgId);
    if (!implantacao) return { ok: false, motivo: 'sem_implantacao' };

    const atual = repo.lista<{ id: string; titulo: string; obrigatorio: number }>(ENTIDADE_ITEM, {
      organizacao: orgId,
      onde: 'id = ? AND implantacao_id = ?',
      parametros: [itemId, implantacao.id],
      limite: 1,
    })[0];
    if (!atual) return { ok: false, motivo: 'item_desconhecido' };

    repo.atualizar(ENTIDADE_ITEM, atual.id, { excluido_em: iso, atualizado_em: iso }, orgId);

    registrarEvento(db, {
      ator,
      origem,
      organizationId: orgId,
      acao: ACAO_IMPLANTACAO.itemRemovido,
      entidade: ENTIDADE_ITEM,
      entidadeId: atual.id,
      campo: 'excluido_em',
      valorAnterior: null,
      valorNovo: iso,
      detalhe: { titulo: atual.titulo, obrigatorio: Number(atual.obrigatorio) === 1 },
    });

    const revogou = derrubarLiberacaoSeDeixouDeAutorizar(db, ctx, orgId, { ator, origem });

    return {
      ok: true,
      id: atual.id,
      feito: revogou
        ? `"${atual.titulo}" saiu do checklist. O acesso ao produto foi bloqueado: o checklist deixou de autorizar a entrada em produção.`
        : `"${atual.titulo}" saiu do checklist.`,
    };
  });
}

/**
 * Normaliza texto de formulário.
 *
 * Mesma função de `lib/suporte/fila.ts` e `lib/suporte/chamados.ts`, e a
 * terceira cópia é deliberada por ora: as três estão no backlog para virar uma
 * só, e antecipar o módulo comum nesta tarefa mexeria em arquivo da fila que a
 * frente A ainda vai juntar.
 */
function limparTexto(bruto: string): string {
  return bruto.replace(/\r\n/g, '\n').replace(/[ \t]+$/gm, '').trim();
}
