/**
 * Versões, notas de versão e atualização dos ambientes (seção 6.9; tarefa
 * 6.16).
 *
 * ---------------------------------------------------------------------------
 * O que este módulo é, e o que ele não é
 * ---------------------------------------------------------------------------
 * É o registro do que a equipe fez: que versões existem, o que cada uma mudou,
 * quais ambientes de quais clientes a receberam, quando, se falhou e por quê.
 * **Não** executa deploy nenhum e não fala com provedor: a seção 6.9 pede
 * "agendamento e histórico de atualização", e histórico é o que uma pessoa
 * escreveu com o nome dela na trilha. Nenhuma função daqui muda ambiente de
 * verdade — a porta do provedor é da seção 6.7.
 *
 * ---------------------------------------------------------------------------
 * Guarda e recorte
 * ---------------------------------------------------------------------------
 * Toda função exportada tem guarda própria (D-250) e não confia na de quem a
 * chama. `releases` e `release_notas` são catálogo global da Flex, sem coluna
 * de tenant: a guarda delas é escopo `FLEX` + `infra.ler`, e a Central não as
 * lê. `deployments` carrega empresa, e toda leitura e escrita dela passa pelo
 * repositório multi-tenant ou leva `organization_id` explícito no WHERE
 * (D-252) — a leitura Flex-wide da cobertura é legítima porque o escopo `FLEX`
 * já foi exigido, e é a mesma travessia da fila de implantações.
 *
 * ---------------------------------------------------------------------------
 * `environments.versao_sistema`
 * ---------------------------------------------------------------------------
 * A migração `024` (frente A) deixou as colunas `versao_sistema` e
 * `atualizado_sistema_em` dizendo "quem escreve é a tarefa de releases". É o
 * que `mudarEstadoDaAtualizacao` faz, na mesma transação: ao concluir, o
 * ambiente passa a dizer a versão nova; ao reverter, ele volta à última versão
 * que de fato concluiu ali — e não a `NULL`, que apagaria a informação.
 */
import {
  registrarAlteracao,
  registrarEvento,
  type Ator,
  type Origem,
} from '../auditoria.ts';
import { exigirEscopo, exigirPermissao, pode } from '../auth/rbac.ts';
import type { Banco } from '../db/driver.ts';
import { repositorio } from '../db/repositorio.ts';
import { dataBR, dataHoraBR } from '../dominio/formato.ts';
import { novoId } from '../dominio/id.ts';
import type { Contexto } from '../tenant/contexto.ts';
import {
  ESTADOS_QUE_PERMITEM_ROLLBACK,
  ESTADO_QUE_CONFIRMA_VERSAO,
  ESTADO_QUE_EXIGE_CAUSA,
  LIMITES_RELEASE,
  SQL_ESTADOS_DEPLOY_ABERTOS,
  deployEmAberto,
  ROTULO_ESTADO_DEPLOY,
  TRANSICOES_DEPLOY,
  eEstadoDeploy,
  eTipoNota,
  eTipoRelease,
  transicaoDeployPermitida,
  type EstadoDeploy,
  type TipoNota,
  type TipoRelease,
} from './estados.ts';
import { PERMISSAO_EDICAO_RELEASE, PERMISSAO_LEITURA_RELEASE } from './permissoes.ts';
import {
  SEM_AMBIENTE,
  type AtualizacaoDeAmbiente,
  type EmpresaParaAgendar,
  type FichaDeRelease,
  type NotaDeRelease,
} from './releases-tipos.ts';

export const ENTIDADE_RELEASE = 'releases';
export const ENTIDADE_NOTA = 'release_notas';
export const ENTIDADE_DEPLOY = 'deployments';

/** Rotas do Painel. */
export const ROTA_RELEASES = '/admin/releases';
export function rotaDoRelease(id: string): string {
  return `${ROTA_RELEASES}/${id}`;
}

export const PERMISSAO_LEITURA = PERMISSAO_LEITURA_RELEASE;
export const PERMISSAO_EDICAO = PERMISSAO_EDICAO_RELEASE;

export const ACAO_RELEASE = {
  criada: 'release.criada',
  editada: 'release.editada',
  publicada: 'release.publicada',
  notaCriada: 'release.nota.criada',
  notaEditada: 'release.nota.editada',
  notaRemovida: 'release.nota.removida',
  deployAgendado: 'release.deploy.agendado',
  deployEstado: 'release.deploy.estado.mudou',
  versaoDoAmbiente: 'ambiente.versao.mudou',
} as const;

function exigirLeitura(ctx: Contexto): void {
  exigirEscopo(ctx, 'FLEX');
  exigirPermissao(ctx, PERMISSAO_LEITURA);
}

// ---------------------------------------------------------------------------
// Leitura: a lista de versões
// ---------------------------------------------------------------------------

export type LinhaDeRelease = {
  id: string;
  versao: string;
  tipo: TipoRelease;
  resumo: string | null;
  /** Data de publicação em `DD/MM/AAAA`, ou `null` quando é rascunho. */
  publicadoEm: string | null;
  rascunho: boolean;
  notas: number;
  /** Empresas distintas com pelo menos um ambiente concluído nesta versão. */
  clientes: number;
  concluidos: number;
  /** Agendadas **ou** executando: o que ainda não terminou. */
  emAberto: number;
  falhas: number;
};

export type ListaDeReleases = {
  linhas: LinhaDeRelease[];
  rascunhos: number;
  publicadas: number;
  /** Atualizações agendadas ou em execução, somadas em todas as versões. */
  emAberto: number;
};

/**
 * Todas as versões, rascunho no topo e as publicadas por data decrescente.
 *
 * Rascunho primeiro porque é o que está sendo escrito agora: quem abre a tela
 * ou está montando a próxima versão, ou está conferindo a última publicada — e
 * as duas ficam no alto.
 */
export function listaDeReleases(db: Banco, ctx: Contexto): ListaDeReleases {
  exigirLeitura(ctx);

  const linhas = db
    .query<{
      id: string;
      versao: string;
      tipo: string;
      resumo: string | null;
      publicado_em: string | null;
      notas: number;
      clientes: number;
      concluidos: number;
      emAberto: number;
      falhas: number;
    }>(
      `SELECT
         r.id           AS id,
         r.versao       AS versao,
         r.tipo         AS tipo,
         r.resumo       AS resumo,
         r.publicado_em AS publicado_em,
         COALESCE(n.notas, 0) AS notas,
         COALESCE(d.clientes, 0)   AS clientes,
         COALESCE(d.concluidos, 0) AS concluidos,
         COALESCE(d.emAberto, 0)   AS emAberto,
         COALESCE(d.falhas, 0)     AS falhas
       FROM releases r
       LEFT JOIN (
         SELECT release_id, COUNT(*) AS notas
           FROM release_notas
          WHERE excluido_em IS NULL
          GROUP BY release_id
       ) n ON n.release_id = r.id
       LEFT JOIN (
         SELECT release_id,
                COUNT(DISTINCT CASE WHEN estado = 'CONCLUIDO' THEN organization_id END) AS clientes,
                SUM(CASE WHEN estado = 'CONCLUIDO' THEN 1 ELSE 0 END) AS concluidos,
                SUM(CASE WHEN estado IN (${SQL_ESTADOS_DEPLOY_ABERTOS}) THEN 1 ELSE 0 END) AS emAberto,
                SUM(CASE WHEN estado = 'FALHOU' THEN 1 ELSE 0 END) AS falhas
           FROM deployments
          WHERE excluido_em IS NULL
          GROUP BY release_id
       ) d ON d.release_id = r.id
       WHERE r.excluido_em IS NULL
       ORDER BY
         CASE WHEN r.publicado_em IS NULL THEN 0 ELSE 1 END,
         r.publicado_em DESC,
         r.criado_em DESC`,
    )
    .map((l) => ({
      id: String(l.id),
      versao: String(l.versao),
      // Tipo fora do vocabulário cai em `CORRECAO`, o mais conservador: o
      // CHECK da migração já impede a linha, e inventar "Maior" para um dado
      // estranho seria a tela afirmando a mudança mais arriscada.
      tipo: eTipoRelease(String(l.tipo)) ? (String(l.tipo) as TipoRelease) : 'CORRECAO',
      resumo: l.resumo ? String(l.resumo) : null,
      publicadoEm: l.publicado_em ? dataBR(String(l.publicado_em)) : null,
      rascunho: l.publicado_em === null,
      notas: Number(l.notas ?? 0),
      clientes: Number(l.clientes ?? 0),
      concluidos: Number(l.concluidos ?? 0),
      emAberto: Number(l.emAberto ?? 0),
      falhas: Number(l.falhas ?? 0),
    }));

  return {
    linhas,
    rascunhos: linhas.filter((l) => l.rascunho).length,
    publicadas: linhas.filter((l) => !l.rascunho).length,
    emAberto: linhas.reduce((soma, l) => soma + l.emAberto, 0),
  };
}

// ---------------------------------------------------------------------------
// Leitura: a ficha de uma versão
// ---------------------------------------------------------------------------

// O desenho da ficha vive em `./releases-tipos.ts`, que não importa servidor:
// o componente de cliente precisa de `notasPorTipo` e dos tipos, e este módulo
// arrasta o driver do banco e `node:crypto` (defeito D-111). Reexportados aqui
// para quem lê o servidor não precisar de dois imports.
export type {
  AmbienteDaEmpresa,
  AtualizacaoDeAmbiente,
  EmpresaParaAgendar,
  FichaDeRelease,
  NotaDeRelease,
} from './releases-tipos.ts';
export { notasPorTipo } from './releases-tipos.ts';

/** `null` quando a versão não existe ou já foi excluída. */
export function fichaDeRelease(db: Banco, ctx: Contexto, id: string): FichaDeRelease | null {
  exigirLeitura(ctx);

  const alvo = (id ?? '').trim();
  if (alvo === '') return null;

  const release = db.one<{
    id: string;
    versao: string;
    tipo: string;
    resumo: string | null;
    publicado_em: string | null;
    estrategia_rollback: string | null;
  }>(
    `SELECT id, versao, tipo, resumo, publicado_em, estrategia_rollback
       FROM releases WHERE id = ? AND excluido_em IS NULL`,
    [alvo],
  );
  if (!release) return null;

  const notas = db
    .query<{
      id: string;
      tipo: string;
      titulo: string;
      detalhe: string | null;
      ordem: number;
    }>(
      // A ordem é a da nota de versão lida de cima para baixo: funcionalidade,
      // melhoria, correção — a mesma de `TIPOS_NOTA`, escrita aqui porque o
      // SQLite não ordena por um array do TypeScript.
      `SELECT id, tipo, titulo, detalhe, ordem
         FROM release_notas
        WHERE release_id = ? AND excluido_em IS NULL
        ORDER BY
          CASE tipo WHEN 'FUNCIONALIDADE' THEN 0 WHEN 'MELHORIA' THEN 1 ELSE 2 END,
          ordem, criado_em`,
      [alvo],
    )
    .map((n) => ({
      id: String(n.id),
      tipo: eTipoNota(String(n.tipo)) ? (String(n.tipo) as TipoNota) : 'CORRECAO',
      titulo: String(n.titulo),
      detalhe: n.detalhe ? String(n.detalhe) : null,
      ordem: Number(n.ordem ?? 0),
    }));

  const atualizacoes = db
    .query<{
      id: string;
      organization_id: string;
      razao_social: string;
      environment_id: string | null;
      ambiente_nome: string | null;
      estado: string;
      agendado_para: string;
      iniciado_em: string | null;
      concluido_em: string | null;
      falhou_em: string | null;
      causa_falha: string | null;
      revertido_em: string | null;
      observacao: string | null;
    }>(
      // Travessia por dentro, com `organization_id` na junção: a empresa da
      // atualização é a mesma da linha, e o nome não vem de uma segunda
      // consulta sem recorte. A leitura é Flex-wide de propósito — a tela
      // responde "quais clientes receberam esta versão" —, e o escopo `FLEX`
      // já foi exigido em `exigirLeitura`.
      `SELECT
         d.id              AS id,
         d.organization_id AS organization_id,
         o.razao_social    AS razao_social,
         d.environment_id  AS environment_id,
         e.nome            AS ambiente_nome,
         d.estado          AS estado,
         d.agendado_para   AS agendado_para,
         d.iniciado_em     AS iniciado_em,
         d.concluido_em    AS concluido_em,
         d.falhou_em       AS falhou_em,
         d.causa_falha     AS causa_falha,
         d.revertido_em    AS revertido_em,
         d.observacao      AS observacao
       FROM deployments d
       JOIN organizations o
         ON o.id = d.organization_id AND o.excluido_em IS NULL
       LEFT JOIN environments e
         ON e.id = d.environment_id AND e.organization_id = d.organization_id
       WHERE d.release_id = ? AND d.excluido_em IS NULL
       ORDER BY
         CASE d.estado WHEN 'FALHOU' THEN 0 WHEN 'EXECUTANDO' THEN 1
                       WHEN 'AGENDADO' THEN 2 WHEN 'REVERTIDO' THEN 3 ELSE 4 END,
         d.agendado_para DESC,
         o.razao_social COLLATE NOCASE`,
      [alvo],
    )
    .map((d) => {
      const estado = eEstadoDeploy(String(d.estado))
        ? (String(d.estado) as EstadoDeploy)
        : 'AGENDADO';
      return {
        id: String(d.id),
        organizacaoId: String(d.organization_id),
        razaoSocial: String(d.razao_social),
        ambienteId: d.environment_id ? String(d.environment_id) : null,
        ambienteNome: d.ambiente_nome ? String(d.ambiente_nome) : null,
        estado,
        agendadoPara: dataHoraBR(String(d.agendado_para)),
        iniciadoEm: d.iniciado_em ? dataHoraBR(String(d.iniciado_em)) : null,
        concluidoEm: d.concluido_em ? dataHoraBR(String(d.concluido_em)) : null,
        falhouEm: d.falhou_em ? dataHoraBR(String(d.falhou_em)) : null,
        causaFalha: d.causa_falha ? String(d.causa_falha) : null,
        revertidoEm: d.revertido_em ? dataHoraBR(String(d.revertido_em)) : null,
        observacao: d.observacao ? String(d.observacao) : null,
        proximos: TRANSICOES_DEPLOY[estado],
      };
    });

  const empresas = empresasParaAgendar(db);

  return {
    id: String(release.id),
    versao: String(release.versao),
    tipo: eTipoRelease(String(release.tipo))
      ? (String(release.tipo) as TipoRelease)
      : 'CORRECAO',
    resumo: release.resumo ? String(release.resumo) : null,
    publicadoEmIso: release.publicado_em ? String(release.publicado_em) : null,
    publicadoEm: release.publicado_em ? dataBR(String(release.publicado_em)) : null,
    rascunho: release.publicado_em === null,
    estrategiaRollback: release.estrategia_rollback ? String(release.estrategia_rollback) : null,
    notas,
    atualizacoes,
    empresas,
    cobertura: {
      clientes: new Set(
        atualizacoes
          .filter((a) => a.estado === ESTADO_QUE_CONFIRMA_VERSAO)
          .map((a) => a.organizacaoId),
      ).size,
      concluidos: atualizacoes.filter((a) => a.estado === ESTADO_QUE_CONFIRMA_VERSAO).length,
      emAberto: atualizacoes.filter((a) => deployEmAberto(a.estado)).length,
      falhas: atualizacoes.filter((a) => a.estado === 'FALHOU').length,
      revertidos: atualizacoes.filter((a) => a.estado === 'REVERTIDO').length,
    },
    podeEditar: pode(ctx, PERMISSAO_EDICAO),
  };
}

/**
 * As empresas que podem receber uma atualização, com os ambientes de cada uma.
 *
 * Prospect fica de fora: empresa que nunca foi cliente não tem ambiente para
 * atualizar, e oferecê-la no seletor convidaria a registrar uma atualização que
 * não aconteceu. Função interna, chamada de dentro de `fichaDeRelease`, que já
 * conferiu escopo e permissão.
 */
function empresasParaAgendar(db: Banco): EmpresaParaAgendar[] {
  const linhas = db.query<{
    id: string;
    razao_social: string;
    ambiente_id: string | null;
    ambiente_nome: string | null;
    ambiente_tipo: string | null;
  }>(
    `SELECT
       o.id           AS id,
       o.razao_social AS razao_social,
       e.id           AS ambiente_id,
       e.nome         AS ambiente_nome,
       e.tipo         AS ambiente_tipo
     FROM organizations o
     LEFT JOIN environments e
       ON e.organization_id = o.id AND e.excluido_em IS NULL
     WHERE o.excluido_em IS NULL AND o.status <> ?
     ORDER BY o.razao_social COLLATE NOCASE, e.nome COLLATE NOCASE`,
    [STATUS_QUE_NAO_RECEBE_VERSAO],
  );

  const porEmpresa = new Map<string, EmpresaParaAgendar>();
  for (const l of linhas) {
    const id = String(l.id);
    let empresa = porEmpresa.get(id);
    if (!empresa) {
      empresa = { id, razaoSocial: String(l.razao_social), ambientes: [] };
      porEmpresa.set(id, empresa);
    }
    if (l.ambiente_id) {
      empresa.ambientes.push({
        id: String(l.ambiente_id),
        nome: String(l.ambiente_nome ?? '—'),
        tipo: String(l.ambiente_tipo ?? 'OUTRO'),
      });
    }
  }
  return [...porEmpresa.values()];
}

// ---------------------------------------------------------------------------
// Escrita
// ---------------------------------------------------------------------------

export type MotivoRecusaRelease =
  | 'sem_permissao'
  | 'sem_release'
  | 'sem_nota'
  | 'sem_atualizacao'
  | 'sem_empresa'
  | 'ambiente_de_outra_empresa'
  | 'versao_repetida'
  | 'atualizacao_repetida'
  | 'transicao_invalida'
  | 'estado_desconhecido'
  | 'invalido';

export const MENSAGEM_RECUSA_RELEASE: Record<MotivoRecusaRelease, string> = {
  sem_permissao:
    'Mexer nas versões exige a permissão de gerenciar releases, que o seu perfil não tem.',
  sem_release: 'Essa versão não existe por aqui.',
  sem_nota: 'Essa nota não existe nesta versão.',
  sem_atualizacao: 'Essa atualização não existe nesta versão.',
  sem_empresa: 'Essa empresa não existe por aqui.',
  ambiente_de_outra_empresa: 'Esse ambiente não é da empresa escolhida.',
  versao_repetida: 'Já existe uma versão com esse número.',
  atualizacao_repetida: 'Esse ambiente já tem um registro desta versão.',
  transicao_invalida: 'A atualização não vai desse estado para esse outro.',
  estado_desconhecido: 'Esse estado de atualização não existe.',
  invalido: 'Confira os campos marcados.',
};

export type ErrosRelease = Record<string, string>;

export type ResultadoRelease =
  | { ok: true; id: string; feito?: string }
  | { ok: false; motivo: MotivoRecusaRelease; campos?: ErrosRelease };

export type ContextoDeEscrita = { ator: Ator; origem: Origem };

function exigirEdicao(ctx: Contexto): ResultadoRelease | null {
  exigirEscopo(ctx, 'FLEX');
  return pode(ctx, PERMISSAO_EDICAO) ? null : { ok: false, motivo: 'sem_permissao' };
}

/**
 * Normaliza texto de formulário: fim de linha do Windows, espaço no fim de
 * cada linha e espaço das pontas.
 *
 * Mesma função de `lib/suporte/fila.ts`, `lib/suporte/chamados.ts` e
 * `lib/implantacao/implantacao.ts` — a terceira cópia, já anotada no backlog da
 * frente B. Unificá-la aqui mexeria em três módulos no meio de uma tarefa de
 * versões, e é a frente A quem resolve arquivo compartilhado na junção.
 */
function limparTexto(bruto: string): string {
  return (bruto ?? '')
    .replace(/\r\n/g, '\n')
    .replace(/[ \t]+$/gm, '')
    .trim();
}


function ouNulo(valor: string): string | null {
  const limpo = limparTexto(valor);
  return limpo === '' ? null : limpo;
}

/** Data civil (`AAAA-MM-DD`) de verdade, e não só com o formato certo. */
function dataCivilValida(valor: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(valor)) return false;
  // `2026-02-31` casa com a expressão. O `Date` rola para março, e comparar o
  // dia de volta é o que recusa a data impossível.
  const [ano, mes, dia] = valor.split('-').map(Number) as [number, number, number];
  const d = new Date(Date.UTC(ano, mes - 1, dia));
  return d.getUTCFullYear() === ano && d.getUTCMonth() === mes - 1 && d.getUTCDate() === dia;
}

function instanteValido(valor: string): boolean {
  if (valor === '') return false;
  return !Number.isNaN(new Date(valor).getTime());
}

function releaseVivo(
  db: Banco,
  id: string,
): { id: string; versao: string; tipo: string; publicado_em: string | null } | null {
  return (
    db.one<{ id: string; versao: string; tipo: string; publicado_em: string | null }>(
      'SELECT id, versao, tipo, publicado_em FROM releases WHERE id = ? AND excluido_em IS NULL',
      [id],
    ) ?? null
  );
}

/**
 * A empresa existe, **não é prospect**, e o repositório exigiu que a sessão
 * dissesse qual é.
 *
 * O recorte de prospect é cobrado aqui, e não só no seletor da ficha: empresa
 * que nunca foi cliente não tem ambiente para atualizar, e deixar a regra na
 * tela significaria aceitar pelo formulário um agendamento que o seletor nunca
 * ofereceu. É a mesma condição de `empresasParaAgendar`, e as duas apontam para
 * esta constante.
 */
const STATUS_QUE_NAO_RECEBE_VERSAO = 'PROSPECT';

function empresaViva(db: Banco, ctx: Contexto, orgId: string): boolean {
  return (
    repositorio(db, ctx).consultaCrua<{ id: string }>(
      `SELECT organizations.id FROM organizations
        WHERE organizations.id = ? AND organizations.excluido_em IS NULL
          AND organizations.status <> ?`,
      [orgId, STATUS_QUE_NAO_RECEBE_VERSAO],
      { tabela: 'organizations', organizacao: orgId },
    ).length > 0
  );
}

/**
 * O ambiente existe **e é da empresa dita**.
 *
 * Os dois na mesma pergunta de propósito: conferir só a existência deixaria
 * registrar a atualização do ambiente da empresa A dentro da empresa B, e o
 * banco não impede — a FK de `environment_id` só entra na junção das frentes
 * (ver o cabeçalho da migração `105` e D-B61). Até lá, a conferência é esta.
 */
function ambienteDaEmpresa(db: Banco, ctx: Contexto, orgId: string, ambienteId: string): boolean {
  return (
    repositorio(db, ctx).consultaCrua<{ id: string }>(
      `SELECT environments.id FROM environments
        WHERE environments.id = ? AND environments.organization_id = ?
          AND environments.excluido_em IS NULL`,
      [ambienteId, orgId],
      { tabela: 'environments', organizacao: orgId },
    ).length > 0
  );
}

export type EntradaRelease = {
  /** Vazio cria; preenchido edita. */
  id: string;
  versao: string;
  tipo: string;
  resumo: string;
  /** `AAAA-MM-DD` publica; vazio deixa (ou devolve a) rascunho. */
  publicadoEm: string;
  estrategiaRollback: string;
};

/**
 * Cadastra ou edita uma versão.
 *
 * Publicar é preencher a data, e despublicar é apagá-la: não há botão separado,
 * porque "publicada" não é um estado paralelo à data — é a data existir. Um
 * estado à parte podia divergir dela, e aí a lista diria "publicada em —".
 */
export function salvarRelease(
  db: Banco,
  ctx: Contexto,
  entrada: EntradaRelease,
  { ator, origem }: ContextoDeEscrita,
): ResultadoRelease {
  const recusa = exigirEdicao(ctx);
  if (recusa) return recusa;

  const id = limparTexto(entrada.id);
  const versao = limparTexto(entrada.versao);
  const tipo = limparTexto(entrada.tipo);
  const resumo = ouNulo(entrada.resumo);
  const publicadoEm = limparTexto(entrada.publicadoEm);
  const rollback = ouNulo(entrada.estrategiaRollback);

  const campos: ErrosRelease = {};
  if (versao.length < LIMITES_RELEASE.versaoMin || versao.length > LIMITES_RELEASE.versaoMax) {
    campos.versao = `A versão tem de 1 a ${LIMITES_RELEASE.versaoMax} caracteres.`;
  }
  if (!eTipoRelease(tipo)) {
    campos.tipo = 'Escolha o tamanho da mudança: maior, menor ou correção.';
  }
  if ((resumo?.length ?? 0) > LIMITES_RELEASE.resumoMax) {
    campos.resumo = `O resumo cabe em ${LIMITES_RELEASE.resumoMax} caracteres.`;
  }
  if ((rollback?.length ?? 0) > LIMITES_RELEASE.rollbackMax) {
    campos.estrategiaRollback = `A estratégia cabe em ${LIMITES_RELEASE.rollbackMax} caracteres.`;
  }
  if (publicadoEm !== '' && !dataCivilValida(publicadoEm)) {
    campos.publicadoEm = 'Informe uma data de publicação válida.';
  }
  if (Object.keys(campos).length > 0) return { ok: false, motivo: 'invalido', campos };

  const iso = new Date().toISOString();

  return db.transacao<ResultadoRelease>(() => {
    // Dentro da transação: entre o render e o envio outra pessoa pode ter
    // cadastrado a mesma versão, e o índice único recusaria o INSERT com um
    // erro que a tela não sabe traduzir.
    const repetida = db.one<{ id: string }>(
      'SELECT id FROM releases WHERE versao = ? AND excluido_em IS NULL AND id <> ?',
      [versao, id === '' ? '-' : id],
    );
    if (repetida) {
      return { ok: false, motivo: 'versao_repetida', campos: { versao: 'Essa versão já existe.' } };
    }

    if (id === '') {
      const novo = novoId('rls');
      db.run(
        `INSERT INTO releases
           (id, versao, tipo, resumo, publicado_em, estrategia_rollback, criado_em, atualizado_em)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
        [novo, versao, tipo, resumo, publicadoEm === '' ? null : publicadoEm, rollback, iso, iso],
      );

      registrarEvento(db, {
        ator,
        origem,
        // Versão do produto não pertence a empresa nenhuma: a trilha fica sem
        // tenant, como os demais eventos internos da Flex.
        organizationId: null,
        acao: ACAO_RELEASE.criada,
        entidade: ENTIDADE_RELEASE,
        entidadeId: novo,
        campo: 'versao',
        valorAnterior: null,
        valorNovo: versao,
        detalhe: { tipo, publicada: publicadoEm !== '' },
      });

      return {
        ok: true,
        id: novo,
        feito:
          publicadoEm === ''
            ? `Versão ${versao} criada como rascunho. Escreva as notas e publique quando ela estiver pronta.`
            : `Versão ${versao} cadastrada e publicada.`,
      };
    }

    const antes = releaseVivo(db, id);
    if (!antes) return { ok: false, motivo: 'sem_release' };

    const anterior = db.one<{
      versao: string;
      tipo: string;
      resumo: string | null;
      publicado_em: string | null;
      estrategia_rollback: string | null;
    }>(
      'SELECT versao, tipo, resumo, publicado_em, estrategia_rollback FROM releases WHERE id = ?',
      [id],
    );

    db.run(
      `UPDATE releases
          SET versao = ?, tipo = ?, resumo = ?, publicado_em = ?,
              estrategia_rollback = ?, atualizado_em = ?
        WHERE id = ? AND excluido_em IS NULL`,
      [versao, tipo, resumo, publicadoEm === '' ? null : publicadoEm, rollback, iso, id],
    );

    registrarAlteracao(db, {
      ator,
      origem,
      organizationId: null,
      acao:
        anterior?.publicado_em === null && publicadoEm !== ''
          ? ACAO_RELEASE.publicada
          : ACAO_RELEASE.editada,
      entidade: ENTIDADE_RELEASE,
      entidadeId: id,
      antes: {
        versao: anterior?.versao ?? null,
        tipo: anterior?.tipo ?? null,
        resumo: anterior?.resumo ?? null,
        publicado_em: anterior?.publicado_em ?? null,
        estrategia_rollback: anterior?.estrategia_rollback ?? null,
      },
      depois: {
        versao,
        tipo,
        resumo,
        publicado_em: publicadoEm === '' ? null : publicadoEm,
        estrategia_rollback: rollback,
      },
    });

    return {
      ok: true,
      id,
      feito:
        anterior?.publicado_em === null && publicadoEm !== ''
          ? `Versão ${versao} publicada.`
          : `Versão ${versao} atualizada.`,
    };
  });
}

export type EntradaNota = {
  releaseId: string;
  /** Vazio cria; preenchido edita. */
  id: string;
  tipo: string;
  titulo: string;
  detalhe: string;
};

/** Acrescenta ou edita uma nota de versão (correção, melhoria, funcionalidade). */
export function salvarNota(
  db: Banco,
  ctx: Contexto,
  entrada: EntradaNota,
  { ator, origem }: ContextoDeEscrita,
): ResultadoRelease {
  const recusa = exigirEdicao(ctx);
  if (recusa) return recusa;

  const releaseId = limparTexto(entrada.releaseId);
  const id = limparTexto(entrada.id);
  const tipo = limparTexto(entrada.tipo);
  const titulo = limparTexto(entrada.titulo);
  const detalhe = ouNulo(entrada.detalhe);

  const campos: ErrosRelease = {};
  if (
    titulo.length < LIMITES_RELEASE.tituloNotaMin ||
    titulo.length > LIMITES_RELEASE.tituloNotaMax
  ) {
    campos.tituloNota = `O título tem de ${LIMITES_RELEASE.tituloNotaMin} a ${LIMITES_RELEASE.tituloNotaMax} caracteres.`;
  }
  if (!eTipoNota(tipo)) {
    campos.tipoNota = 'Escolha o tipo: funcionalidade, melhoria ou correção.';
  }
  if ((detalhe?.length ?? 0) > LIMITES_RELEASE.detalheNotaMax) {
    campos.detalheNota = `O detalhe cabe em ${LIMITES_RELEASE.detalheNotaMax} caracteres.`;
  }
  if (Object.keys(campos).length > 0) return { ok: false, motivo: 'invalido', campos };

  const iso = new Date().toISOString();

  return db.transacao<ResultadoRelease>(() => {
    if (!releaseVivo(db, releaseId)) return { ok: false, motivo: 'sem_release' };

    if (id === '') {
      // A ordem nasce no fim da versão, com folga de 10 entre as notas,
      // como no checklist da `106`: reordenar depois não exige reescrever todas
      // as linhas.
      const ultima = db.one<{ maior: number | null }>(
        'SELECT MAX(ordem) AS maior FROM release_notas WHERE release_id = ? AND excluido_em IS NULL',
        [releaseId],
      );
      const novo = novoId('rln');
      db.run(
        `INSERT INTO release_notas
           (id, release_id, tipo, titulo, detalhe, ordem, criado_em, atualizado_em)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
        [novo, releaseId, tipo, titulo, detalhe, Number(ultima?.maior ?? 0) + 10, iso, iso],
      );

      registrarEvento(db, {
        ator,
        origem,
        organizationId: null,
        acao: ACAO_RELEASE.notaCriada,
        entidade: ENTIDADE_NOTA,
        entidadeId: novo,
        campo: 'titulo',
        valorAnterior: null,
        valorNovo: titulo,
        detalhe: { releaseId, tipo },
      });

      return { ok: true, id: novo, feito: 'Nota acrescentada à versão.' };
    }

    const anterior = db.one<{ tipo: string; titulo: string; detalhe: string | null }>(
      `SELECT tipo, titulo, detalhe FROM release_notas
        WHERE id = ? AND release_id = ? AND excluido_em IS NULL`,
      [id, releaseId],
    );
    if (!anterior) return { ok: false, motivo: 'sem_nota' };

    db.run(
      `UPDATE release_notas SET tipo = ?, titulo = ?, detalhe = ?, atualizado_em = ?
        WHERE id = ? AND release_id = ? AND excluido_em IS NULL`,
      [tipo, titulo, detalhe, iso, id, releaseId],
    );

    registrarAlteracao(db, {
      ator,
      origem,
      organizationId: null,
      acao: ACAO_RELEASE.notaEditada,
      entidade: ENTIDADE_NOTA,
      entidadeId: id,
      antes: { tipo: anterior.tipo, titulo: anterior.titulo, detalhe: anterior.detalhe },
      depois: { tipo, titulo, detalhe },
      detalhe: { releaseId },
    });

    return { ok: true, id, feito: 'Nota atualizada.' };
  });
}

export type EntradaRemocaoDeNota = { releaseId: string; id: string };

/** Retira uma nota da versão, por exclusão lógica. */
export function removerNota(
  db: Banco,
  ctx: Contexto,
  entrada: EntradaRemocaoDeNota,
  { ator, origem }: ContextoDeEscrita,
): ResultadoRelease {
  const recusa = exigirEdicao(ctx);
  if (recusa) return recusa;

  const releaseId = limparTexto(entrada.releaseId);
  const id = limparTexto(entrada.id);
  const iso = new Date().toISOString();

  return db.transacao<ResultadoRelease>(() => {
    if (!releaseVivo(db, releaseId)) return { ok: false, motivo: 'sem_release' };

    const nota = db.one<{ titulo: string; tipo: string }>(
      `SELECT titulo, tipo FROM release_notas
        WHERE id = ? AND release_id = ? AND excluido_em IS NULL`,
      [id, releaseId],
    );
    if (!nota) return { ok: false, motivo: 'sem_nota' };

    db.run(
      'UPDATE release_notas SET excluido_em = ?, atualizado_em = ? WHERE id = ? AND release_id = ?',
      [iso, iso, id, releaseId],
    );

    registrarEvento(db, {
      ator,
      origem,
      organizationId: null,
      acao: ACAO_RELEASE.notaRemovida,
      entidade: ENTIDADE_NOTA,
      entidadeId: id,
      campo: 'titulo',
      valorAnterior: nota.titulo,
      valorNovo: null,
      detalhe: { releaseId, tipo: nota.tipo },
    });

    return { ok: true, id, feito: 'Nota retirada da versão.' };
  });
}

export type EntradaAgendamento = {
  releaseId: string;
  organizacaoId: string;
  /** Id do ambiente, ou `nenhum` quando a equipe não escolhe um. */
  environmentId: string;
  /** Instante ISO, convertido no navegador a partir do `datetime-local`. */
  agendadoPara: string;
  observacao: string;
};

/**
 * Agenda a atualização de um ambiente de um cliente para esta versão.
 *
 * O agendamento nasce no futuro, e o servidor cobra: data passada aqui seria a
 * equipe registrando "vamos atualizar ontem". Atualização que já aconteceu se
 * registra agendando e avançando o estado, que é o que deixa início e fim na
 * trilha — e é por isso que a cobrança é só do agendamento, não das datas de
 * execução.
 */
export function agendarAtualizacao(
  db: Banco,
  ctx: Contexto,
  entrada: EntradaAgendamento,
  { ator, origem }: ContextoDeEscrita,
  agora = new Date(),
): ResultadoRelease {
  const recusa = exigirEdicao(ctx);
  if (recusa) return recusa;

  const releaseId = limparTexto(entrada.releaseId);
  const orgId = limparTexto(entrada.organizacaoId);
  const ambienteBruto = limparTexto(entrada.environmentId);
  const ambienteId = ambienteBruto === '' || ambienteBruto === SEM_AMBIENTE ? null : ambienteBruto;
  const agendadoPara = limparTexto(entrada.agendadoPara);
  const observacao = ouNulo(entrada.observacao);

  const campos: ErrosRelease = {};
  if (orgId === '') campos.organizacaoId = 'Escolha o cliente que recebe a versão.';
  if (!instanteValido(agendadoPara)) {
    campos.agendadoPara = 'Informe a data e a hora combinadas para a atualização.';
  } else if (new Date(agendadoPara).getTime() <= agora.getTime()) {
    campos.agendadoPara = 'O agendamento tem de ser no futuro.';
  }
  if ((observacao?.length ?? 0) > LIMITES_RELEASE.observacaoMax) {
    campos.observacao = `A observação cabe em ${LIMITES_RELEASE.observacaoMax} caracteres.`;
  }
  if (Object.keys(campos).length > 0) return { ok: false, motivo: 'invalido', campos };

  if (!empresaViva(db, ctx, orgId)) return { ok: false, motivo: 'sem_empresa' };
  if (ambienteId !== null && !ambienteDaEmpresa(db, ctx, orgId, ambienteId)) {
    return { ok: false, motivo: 'ambiente_de_outra_empresa' };
  }

  const iso = new Date(agendadoPara).toISOString();
  const momento = agora.toISOString();
  const repo = repositorio(db, ctx);

  return db.transacao<ResultadoRelease>(() => {
    const release = releaseVivo(db, releaseId);
    if (!release) return { ok: false, motivo: 'sem_release' };

    // Dentro da transação, pelo mesmo motivo de `salvarRelease`: o índice único
    // parcial recusaria o INSERT com um erro que a tela não traduz.
    //
    // O caso sem ambiente é cobrado **aqui** e não pelo índice: o SQLite trata
    // nulo como distinto, então dois registros "a empresa, sem ambiente dito"
    // passariam pelo banco — e a cobertura passaria a dizer "1 cliente · 2
    // ambientes" para um cliente que não tem ambiente nenhum.
    const repetida =
      ambienteId === null
        ? db.one<{ id: string }>(
            `SELECT id FROM deployments
              WHERE organization_id = ? AND release_id = ? AND environment_id IS NULL
                AND excluido_em IS NULL`,
            [orgId, releaseId],
          )
        : db.one<{ id: string }>(
            `SELECT id FROM deployments
              WHERE organization_id = ? AND release_id = ? AND environment_id = ?
                AND excluido_em IS NULL`,
            [orgId, releaseId, ambienteId],
          );
    if (repetida) return { ok: false, motivo: 'atualizacao_repetida' };

    const id = repo.inserir(
      ENTIDADE_DEPLOY,
      {
        id: novoId('dpl'),
        release_id: releaseId,
        environment_id: ambienteId,
        estado: 'AGENDADO',
        agendado_para: iso,
        observacao,
        criado_em: momento,
        atualizado_em: momento,
      },
      orgId,
    );

    registrarEvento(db, {
      ator,
      origem,
      organizationId: orgId,
      acao: ACAO_RELEASE.deployAgendado,
      entidade: ENTIDADE_DEPLOY,
      entidadeId: id,
      campo: 'estado',
      valorAnterior: null,
      valorNovo: 'AGENDADO',
      detalhe: { releaseId, versao: release.versao, environmentId: ambienteId, agendadoPara: iso },
    });

    return {
      ok: true,
      id,
      feito: `Atualização para a versão ${release.versao} agendada.`,
    };
  });
}

export type EntradaEstadoDeploy = {
  releaseId: string;
  id: string;
  estado: string;
  /** Obrigatória ao marcar falha; ignorada nos outros estados. */
  causaFalha: string;
};

/**
 * Avança o estado de uma atualização, com a trilha campo a campo.
 *
 * Três regras, e todas no servidor:
 *
 *  1. a transição tem de estar em `TRANSICOES_DEPLOY` — e o rollback, por
 *     construção dela, só sai de `CONCLUIDO` ou `FALHOU`;
 *  2. marcar falha exige causa escrita;
 *  3. concluir e reverter mexem em `environments.versao_sistema`, na mesma
 *     transação, para o inventário não ficar dizendo uma versão que o ambiente
 *     já não tem.
 */
export function mudarEstadoDaAtualizacao(
  db: Banco,
  ctx: Contexto,
  entrada: EntradaEstadoDeploy,
  { ator, origem }: ContextoDeEscrita,
  agora = new Date(),
): ResultadoRelease {
  const recusa = exigirEdicao(ctx);
  if (recusa) return recusa;

  const releaseId = limparTexto(entrada.releaseId);
  const id = limparTexto(entrada.id);
  const destinoBruto = limparTexto(entrada.estado);
  const causa = limparTexto(entrada.causaFalha);

  if (!eEstadoDeploy(destinoBruto)) {
    return {
      ok: false,
      motivo: 'estado_desconhecido',
      campos: { estado: 'Escolha o novo estado da atualização.' },
    };
  }
  const destino = destinoBruto;

  if (destino === ESTADO_QUE_EXIGE_CAUSA) {
    if (causa.length < LIMITES_RELEASE.causaMin || causa.length > LIMITES_RELEASE.causaMax) {
      return {
        ok: false,
        motivo: 'invalido',
        campos: {
          causaFalha: `Escreva a causa da falha, de ${LIMITES_RELEASE.causaMin} a ${LIMITES_RELEASE.causaMax} caracteres.`,
        },
      };
    }
  }

  const momento = agora.toISOString();

  return db.transacao<ResultadoRelease>(() => {
    const release = releaseVivo(db, releaseId);
    if (!release) return { ok: false, motivo: 'sem_release' };

    const atual = db.one<{
      id: string;
      organization_id: string;
      environment_id: string | null;
      estado: string;
      iniciado_em: string | null;
      concluido_em: string | null;
      falhou_em: string | null;
      causa_falha: string | null;
      revertido_em: string | null;
    }>(
      `SELECT id, organization_id, environment_id, estado, iniciado_em, concluido_em,
              falhou_em, causa_falha, revertido_em
         FROM deployments
        WHERE id = ? AND release_id = ? AND excluido_em IS NULL`,
      [id, releaseId],
    );
    if (!atual) return { ok: false, motivo: 'sem_atualizacao' };

    const de = eEstadoDeploy(String(atual.estado))
      ? (String(atual.estado) as EstadoDeploy)
      : 'AGENDADO';
    if (!transicaoDeployPermitida(de, destino)) {
      return { ok: false, motivo: 'transicao_invalida' };
    }

    const orgId = String(atual.organization_id);
    const depois = {
      estado: destino as string,
      iniciado_em: atual.iniciado_em,
      concluido_em: atual.concluido_em,
      falhou_em: atual.falhou_em,
      causa_falha: atual.causa_falha,
      revertido_em: atual.revertido_em,
    };

    if (destino === 'EXECUTANDO') {
      // A hora de início é a da primeira execução, e uma retomada depois de
      // falha não a reescreve: a janela começou quando começou.
      depois.iniciado_em = atual.iniciado_em ?? momento;
    }
    if (destino === ESTADO_QUE_CONFIRMA_VERSAO) depois.concluido_em = momento;
    if (destino === ESTADO_QUE_EXIGE_CAUSA) {
      depois.falhou_em = momento;
      depois.causa_falha = causa;
    }
    if (destino === 'REVERTIDO') depois.revertido_em = momento;

    db.run(
      `UPDATE deployments
          SET estado = ?, iniciado_em = ?, concluido_em = ?, falhou_em = ?,
              causa_falha = ?, revertido_em = ?, atualizado_em = ?
        WHERE id = ? AND organization_id = ? AND excluido_em IS NULL`,
      [
        depois.estado,
        depois.iniciado_em,
        depois.concluido_em,
        depois.falhou_em,
        depois.causa_falha,
        depois.revertido_em,
        momento,
        id,
        orgId,
      ],
    );

    registrarAlteracao(db, {
      ator,
      origem,
      organizationId: orgId,
      acao: ACAO_RELEASE.deployEstado,
      entidade: ENTIDADE_DEPLOY,
      entidadeId: id,
      antes: {
        estado: atual.estado,
        iniciado_em: atual.iniciado_em,
        concluido_em: atual.concluido_em,
        falhou_em: atual.falhou_em,
        causa_falha: atual.causa_falha,
        revertido_em: atual.revertido_em,
      },
      depois,
      detalhe: { releaseId, versao: release.versao },
    });

    sincronizarVersaoDoAmbiente(
      db,
      {
        orgId,
        ambienteId: atual.environment_id ? String(atual.environment_id) : null,
        deploymentId: id,
        destino,
        versao: release.versao,
      },
      { ator, origem },
      momento,
    );

    return {
      ok: true,
      id,
      feito: `Atualização marcada como "${ROTULO_ESTADO_DEPLOY[destino]}".`,
    };
  });
}

/**
 * Mantém `environments.versao_sistema` coerente com o que de fato concluiu.
 *
 * Chamada de dentro de `mudarEstadoDaAtualizacao`, já na transação dela e já
 * autorizada: não confere permissão de novo (seria a permissão de quem muda o
 * estado, não a de quem lê o inventário), mas **exige** a empresa e a põe no
 * WHERE, como `conferirEntradaEmProducao` faz na `106`.
 *
 * Ao reverter, o ambiente não vai para `NULL`: ele volta à última versão que
 * concluiu ali e não foi revertida. `NULL` apagaria a informação de que o
 * ambiente está rodando algo.
 */
function sincronizarVersaoDoAmbiente(
  db: Banco,
  dados: {
    orgId: string;
    ambienteId: string | null;
    deploymentId: string;
    destino: EstadoDeploy;
    versao: string;
  },
  { ator, origem }: ContextoDeEscrita,
  momento: string,
): void {
  const { orgId, ambienteId, destino } = dados;
  if (ambienteId === null) return;
  if (destino !== ESTADO_QUE_CONFIRMA_VERSAO && destino !== 'REVERTIDO') return;
  if (orgId === '') throw new Error('sincronizarVersaoDoAmbiente sem organização.');

  const ambiente = db.one<{ versao_sistema: string | null }>(
    `SELECT versao_sistema FROM environments
      WHERE id = ? AND organization_id = ? AND excluido_em IS NULL`,
    [ambienteId, orgId],
  );
  if (!ambiente) return;

  let versaoNova: string | null;
  if (destino === ESTADO_QUE_CONFIRMA_VERSAO) {
    versaoNova = dados.versao;
  } else {
    const anterior = db.one<{ versao: string }>(
      `SELECT r.versao AS versao
         FROM deployments d
         JOIN releases r ON r.id = d.release_id
        WHERE d.organization_id = ? AND d.environment_id = ? AND d.id <> ?
          AND d.estado = 'CONCLUIDO' AND d.excluido_em IS NULL
        ORDER BY d.concluido_em DESC
        LIMIT 1`,
      [orgId, ambienteId, dados.deploymentId],
    );
    versaoNova = anterior ? String(anterior.versao) : null;
  }

  if ((ambiente.versao_sistema ?? null) === versaoNova) return;

  db.run(
    `UPDATE environments SET versao_sistema = ?, atualizado_sistema_em = ?, atualizado_em = ?
      WHERE id = ? AND organization_id = ? AND excluido_em IS NULL`,
    [versaoNova, momento, momento, ambienteId, orgId],
  );

  registrarEvento(db, {
    ator,
    origem,
    organizationId: orgId,
    acao: ACAO_RELEASE.versaoDoAmbiente,
    entidade: 'environments',
    entidadeId: ambienteId,
    campo: 'versao_sistema',
    valorAnterior: ambiente.versao_sistema ?? null,
    valorNovo: versaoNova,
    detalhe: { deploymentId: dados.deploymentId, estado: destino },
  });
}

/** Reexportado para a tela não importar dois módulos só para um rótulo. */
export { ESTADOS_QUE_PERMITEM_ROLLBACK };
