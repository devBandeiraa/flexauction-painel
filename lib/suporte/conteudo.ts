/**
 * Base de conhecimento, perguntas frequentes e comunicados (seções 5.8 e 6.8;
 * tarefa 6.14).
 *
 * Duas pontas sobre as mesmas duas tabelas da migração 104:
 *
 *  * a **Central** lê o que está publicado e vale para a empresa da sessão —
 *    `publicado_em IS NOT NULL` e `organization_id IS NULL OR = ?`. Rascunho e
 *    comunicado de outra empresa não existem para ela;
 *  * o **Painel** cadastra, edita e publica, sob `suporte.responder`, com
 *    trilha na mesma transação.
 *
 * As duas tabelas têm `organization_id` **anulável** com o sentido de "vale
 * para todas as empresas" (nulo = conteúdo geral da Flex; preenchido =
 * público-alvo de uma empresa). Por isso a leitura da Central **não** passa
 * pelo caminho normal do repositório: ela monta
 * `organization_id IS NULL OR organization_id = ?` à mão, com a guarda
 * conferida aqui, como `tabelaDeSla` faz em `sla.ts` (D-252 e D-B46). O
 * comentário de `TABELAS_MULTI_TENANT` aponta para este arquivo.
 *
 * **Conteúdo publicado é dado, não marcação.** O corpo é texto escrito pela
 * equipe da Flex e sai na tela como texto: nenhum componente deste módulo usa
 * `dangerouslySetInnerHTML`, e o endereço de vídeo é validado como `https://`
 * antes de virar link. Texto que vira HTML é como um verbete de ajuda passa a
 * executar script na sessão de quem leu.
 *
 * A situação do comunicado (rascunho, programado, ativo, encerrado) é
 * **derivada** de `publicado_em` e da vigência, nunca gravada: coluna de
 * situação seria o segundo lugar decidindo o que o cliente lê, e os dois
 * divergem no dia em que a vigência vence sem ninguém mexer na tela.
 */
import { registrarAlteracao, registrarEvento } from '../auditoria.ts';
import { exigirEscopo, exigirPermissao, pode } from '../auth/rbac.ts';
import type { ChavePermissao } from '../auth/permissoes.ts';
import type { Banco } from '../db/driver.ts';
import { repositorio } from '../db/repositorio.ts';
import { dataBR, dataHoraBR } from '../dominio/formato.ts';
import { novoId } from '../dominio/id.ts';
import { orgIdObrigatorio, type Contexto } from '../tenant/contexto.ts';
import type { Escrita } from './chamado-tipos.ts';
import {
  LIMITES_CONTEUDO,
  PUBLICO_GERAL,
  ROTULO_SITUACAO_COMUNICADO,
  ROTULO_TIPO_COMUNICADO,
  ROTULO_TIPO_VERBETE,
  TIPOS_COMUNICADO,
  TIPOS_VERBETE,
  type SituacaoComunicado,
  type TipoComunicado,
  type TipoVerbete,
} from './conteudo-tipos.ts';

export const ROTA_AJUDA_CENTRAL = '/central/ajuda';
export const ROTA_COMUNICADOS = '/admin/suporte/comunicados';
export const ROTA_CONHECIMENTO = '/admin/suporte/conhecimento';

/** Entidades da trilha. Constantes: a consulta do histórico depende delas. */
export const ENTIDADE_COMUNICADO = 'comunicado';
export const ENTIDADE_VERBETE = 'verbete_ajuda';

export const ACAO_CONTEUDO = {
  comunicadoCriado: 'comunicado.criado',
  comunicadoEditado: 'comunicado.editado',
  comunicadoPublicacao: 'comunicado.publicacao.mudou',
  verbeteCriado: 'verbete.criado',
  verbeteEditado: 'verbete.editado',
  verbetePublicacao: 'verbete.publicacao.mudou',
} as const;

/**
 * Ler é `suporte.ler`; publicar é `suporte.responder`, pela mesma razão de
 * D-B43: o texto da tarefa cita `suporte.editar`, que não existe no catálogo, e
 * criar a chave custaria migração, catálogo tipado e dois nomes para o mesmo
 * ato — "manter o que a Flex diz ao cliente no suporte".
 */
export const PERMISSAO_LEITURA_CONTEUDO: ChavePermissao = 'suporte.ler';
export const PERMISSAO_ESCRITA_CONTEUDO: ChavePermissao = 'suporte.responder';

// ---------------------------------------------------------------------------
// Guardas
// ---------------------------------------------------------------------------

/** A chave de leitura da Central. Escopo antes de permissão, como em `chamados.ts`. */
function exigirLeituraDaCentral(ctx: Contexto): void {
  exigirEscopo(ctx, 'CLIENTE');
  exigirPermissao(ctx, PERMISSAO_LEITURA_CONTEUDO);
}

/** A chave de leitura do Painel. */
export function exigirAcessoAoConteudo(ctx: Contexto): void {
  exigirEscopo(ctx, 'FLEX');
  exigirPermissao(ctx, PERMISSAO_LEITURA_CONTEUDO);
}

/** Quem cadastra e publica. A tela fica em leitura quando não. */
export function podeEditarConteudo(ctx: Contexto): boolean {
  return ctx.escopo === 'FLEX' && pode(ctx, PERMISSAO_ESCRITA_CONTEUDO);
}

// ---------------------------------------------------------------------------
// Texto: limpeza, busca e vigência
// ---------------------------------------------------------------------------

/** Mesma limpeza de `chamados.ts`: controle fora, `\n` dentro. */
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

/** O mesmo, para campo de uma linha só. */
function limparLinha(valor: string, maximo: number): string {
  return limparTexto(valor, maximo).replace(/\s+/g, ' ').trim().slice(0, maximo);
}

/**
 * Chave de comparação da busca: minúscula e sem acento.
 *
 * A busca é feita **em memória**, e não com `LIKE` no banco, de propósito: a
 * base é conteúdo da Flex (dezenas de verbetes, não milhares), e `LIKE` do
 * SQLite não dobra acento — "manutencao" não acharia "manutenção", que é
 * exatamente o que alguém digita com pressa. Se a base crescer a ponto de doer,
 * a saída é uma tabela FTS, não um `LIKE` que mente.
 */
function chaveDeBusca(valor: string): string {
  return valor
    .normalize('NFD')
    // Os acentos que a decomposição separou (bloco de diacríticos combinantes).
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase();
}

const DIA_CIVIL = /^(\d{4})-(\d{2})-(\d{2})$/;

/**
 * Instante de um dia civil no fuso da operação (Brasília, `-03:00` fixo desde
 * 2019). O `input[type=date]` devolve `2026-12-01`; a coluna guarda instante,
 * e é instante que a vigência compara com "agora". Guardar `2026-12-01` cru
 * faria a vigência começar às 21h do dia anterior em Brasília.
 */
function instanteDoDia(dia: string, fimDoDia: boolean): string | null {
  const partes = DIA_CIVIL.exec(dia);
  if (!partes) return null;
  const [, ano, mes, diaDoMes] = partes;
  // `new Date('2026-02-31')` rola para 3 de março: a conferência é comparar a
  // data de volta, como `dataExiste` em `lib/dominio/formato.ts`.
  const meioDia = new Date(`${ano}-${mes}-${diaDoMes}T12:00:00.000Z`);
  if (Number.isNaN(meioDia.getTime())) return null;
  if (meioDia.toISOString().slice(0, 10) !== `${ano}-${mes}-${diaDoMes}`) return null;

  const hora = fimDoDia ? '23:59:59.999' : '00:00:00.000';
  const momento = new Date(`${ano}-${mes}-${diaDoMes}T${hora}-03:00`);
  return Number.isNaN(momento.getTime()) ? null : momento.toISOString();
}

/** De instante guardado para o `value` de um `input[type=date]` de Brasília. */
function diaDoInstante(iso: string | null): string {
  if (!iso) return '';
  const momento = new Date(iso);
  if (Number.isNaN(momento.getTime())) return '';
  // Deslocar antes de cortar: 03:00Z é dia anterior em Brasília.
  const brasilia = new Date(momento.getTime() - 3 * 60 * 60 * 1000);
  return brasilia.toISOString().slice(0, 10);
}

/** A situação do comunicado, derivada. */
function situacaoDoComunicado(
  linha: { publicado_em: string | null; vigencia_inicio: string; vigencia_fim: string | null },
  agoraIso: string,
): SituacaoComunicado {
  if (!linha.publicado_em) return 'RASCUNHO';
  if (linha.vigencia_inicio > agoraIso) return 'PROGRAMADO';
  if (linha.vigencia_fim !== null && linha.vigencia_fim < agoraIso) return 'ENCERRADO';
  return 'ATIVO';
}

/**
 * Quão grave é cada tipo, para ordenar o que está no ar. Menor vem primeiro.
 */
const GRAVIDADE: Record<TipoComunicado, number> = {
  INDISPONIBILIDADE: 0,
  MANUTENCAO: 1,
  ATUALIZACAO: 2,
};

/** "De 01/12/2026 a 03/12/2026" ou "A partir de 01/12/2026". */
function periodoLegivel(inicio: string, fim: string | null): string {
  return fim === null
    ? `A partir de ${dataBR(inicio)}`
    : `De ${dataBR(inicio)} a ${dataBR(fim)}`;
}

/** Primeira linha ou primeiros caracteres, para a lista. */
function resumir(corpo: string, maximo = 180): string {
  const linha = corpo.split('\n').find((l) => l.trim() !== '') ?? '';
  const limpo = linha.trim();
  return limpo.length > maximo ? `${limpo.slice(0, maximo - 1).trimEnd()}…` : limpo;
}

// ---------------------------------------------------------------------------
// Vistas
// ---------------------------------------------------------------------------

export type ComunicadoVisivel = {
  id: string;
  tipo: TipoComunicado;
  tipoRotulo: string;
  titulo: string;
  corpo: string;
  periodo: string;
  /** `true` quando a vigência já começou e ainda não terminou. */
  ativo: boolean;
  /** Início da vigência em instante, só para ordenar. */
  inicioIso: string;
  /** `true` quando o comunicado foi dirigido só a esta empresa. */
  soParaEstaEmpresa: boolean;
};

export type VerbeteResumido = {
  id: string;
  tipo: TipoVerbete;
  tipoRotulo: string;
  categoria: string;
  titulo: string;
  resumo: string;
};

export type FiltroAjuda = {
  /** O que a pessoa digitou, já limpo. */
  busca: string;
  /** Categoria escolhida, ou nulo para todas. */
  categoria: string | null;
};

export type AjudaDaCentral = {
  comunicadosAtivos: ComunicadoVisivel[];
  comunicadosProgramados: ComunicadoVisivel[];
  verbetes: VerbeteResumido[];
  /** Todas as categorias publicadas, para o filtro. */
  categorias: string[];
  /** Quantos verbetes existem sem nenhum filtro. Separa "base vazia" de "busca sem resultado". */
  totalPublicado: number;
  filtro: FiltroAjuda;
};

export type VerbeteDetalhado = {
  id: string;
  tipo: TipoVerbete;
  tipoRotulo: string;
  categoria: string;
  titulo: string;
  corpo: string;
  /** Endereço `https` do vídeo, já validado. Nulo fora de `VIDEO`. */
  videoUrl: string | null;
  publicadoEm: string;
};

type LinhaComunicado = {
  id: string;
  organization_id: string | null;
  tipo: string;
  titulo: string;
  corpo: string;
  vigencia_inicio: string;
  vigencia_fim: string | null;
  publicado_em: string | null;
};

type LinhaVerbete = {
  id: string;
  organization_id: string | null;
  tipo: string;
  categoria: string;
  titulo: string;
  corpo: string;
  video_url: string | null;
  publicado_em: string | null;
  ordem: number;
};

// ---------------------------------------------------------------------------
// Central: leitura
// ---------------------------------------------------------------------------

type ValorParametro = string | string[] | undefined;

function primeiro(valor: ValorParametro): string {
  if (Array.isArray(valor)) return valor[0] ?? '';
  return valor ?? '';
}

/** Função pura: a página a chama antes da leitura, como `filtroDaFila`. */
export function filtroDaAjuda(params: Record<string, ValorParametro> = {}): FiltroAjuda {
  const busca = limparLinha(primeiro(params.busca), LIMITES_CONTEUDO.buscaMax);
  const categoria = limparLinha(primeiro(params.categoria), LIMITES_CONTEUDO.categoriaMax);
  return { busca, categoria: categoria === '' ? null : categoria };
}

/** A URL do filtro, omitindo o que é padrão. */
export function urlDaAjuda(filtro: FiltroAjuda, caminho: string = ROTA_AJUDA_CENTRAL): string {
  const partes = new URLSearchParams();
  if (filtro.busca !== '') partes.set('busca', filtro.busca);
  if (filtro.categoria !== null) partes.set('categoria', filtro.categoria);
  const busca = partes.toString();
  return busca === '' ? caminho : `${caminho}?${busca}`;
}

const SELECT_COMUNICADO = `
  SELECT id, organization_id, tipo, titulo, corpo, vigencia_inicio, vigencia_fim, publicado_em
    FROM comunicados`;

const SELECT_VERBETE = `
  SELECT id, organization_id, tipo, categoria, titulo, corpo, video_url, publicado_em, ordem
    FROM base_conhecimento`;

function verVisivel(linha: LinhaComunicado, agoraIso: string): ComunicadoVisivel {
  return {
    id: linha.id,
    tipo: linha.tipo as TipoComunicado,
    tipoRotulo: ROTULO_TIPO_COMUNICADO[linha.tipo as TipoComunicado] ?? linha.tipo,
    titulo: linha.titulo,
    corpo: linha.corpo,
    periodo: periodoLegivel(linha.vigencia_inicio, linha.vigencia_fim),
    ativo: linha.vigencia_inicio <= agoraIso,
    inicioIso: linha.vigencia_inicio,
    soParaEstaEmpresa: linha.organization_id !== null,
  };
}

function resumirVerbete(linha: LinhaVerbete): VerbeteResumido {
  return {
    id: linha.id,
    tipo: linha.tipo as TipoVerbete,
    tipoRotulo: ROTULO_TIPO_VERBETE[linha.tipo as TipoVerbete] ?? linha.tipo,
    categoria: linha.categoria,
    titulo: linha.titulo,
    resumo: resumir(linha.corpo),
  };
}

/**
 * A ajuda da empresa da sessão: comunicados vigentes e programados, e a base de
 * conhecimento publicada, filtrada pela busca.
 *
 * Comunicado **encerrado** não entra: a janela de manutenção que já passou não
 * é aviso, é histórico — e histórico de manutenção e incidente é outra tela
 * (seção 6.7). Mostrá-lo aqui faria a empresa ler como alerta vigente o que
 * terminou semana passada.
 */
export function ajudaDaCentral(
  db: Banco,
  ctx: Contexto,
  filtro: FiltroAjuda = { busca: '', categoria: null },
  agora: Date = new Date(),
): AjudaDaCentral {
  exigirLeituraDaCentral(ctx);

  const orgId = orgIdObrigatorio(ctx);
  const agoraIso = agora.toISOString();
  const repo = repositorio(db, ctx);

  const comunicados = repo.consultaCrua<LinhaComunicado>(
    `${SELECT_COMUNICADO}
      WHERE publicado_em IS NOT NULL
        AND (organization_id IS NULL OR organization_id = ?)
        AND (vigencia_fim IS NULL OR vigencia_fim >= ?)
      ORDER BY vigencia_inicio ASC, titulo COLLATE NOCASE ASC`,
    [orgId, agoraIso],
    { tabela: 'comunicados' },
  );

  const vistos = comunicados.map((linha) => verVisivel(linha, agoraIso));

  // Entre os que estão no ar, a gravidade manda: "o sistema está fora" tem de
  // chegar antes de "sai uma versão nova", e um comunicado de manutenção
  // comprido não pode empurrar a indisponibilidade para baixo da dobra. Entre
  // iguais, o mais recente primeiro. Os programados seguem a ordem do banco,
  // que é cronológica: lá a pergunta é "quando", não "quão grave".
  const ativos = vistos
    .filter((c) => c.ativo)
    .sort(
      (a, b) =>
        GRAVIDADE[a.tipo] - GRAVIDADE[b.tipo] || (a.inicioIso < b.inicioIso ? 1 : -1),
    );

  const verbetes = repo.consultaCrua<LinhaVerbete>(
    `${SELECT_VERBETE}
      WHERE publicado_em IS NOT NULL
        AND (organization_id IS NULL OR organization_id = ?)
      ORDER BY categoria COLLATE NOCASE ASC, ordem ASC, titulo COLLATE NOCASE ASC`,
    [orgId],
    { tabela: 'base_conhecimento' },
  );

  const categorias = [...new Set(verbetes.map((v) => v.categoria))].sort((a, b) =>
    a.localeCompare(b, 'pt-BR'),
  );

  const termo = chaveDeBusca(filtro.busca);
  const filtrados = verbetes.filter((linha) => {
    if (filtro.categoria !== null && linha.categoria !== filtro.categoria) return false;
    if (termo === '') return true;
    return (
      chaveDeBusca(linha.titulo).includes(termo) || chaveDeBusca(linha.categoria).includes(termo)
    );
  });

  return {
    comunicadosAtivos: ativos,
    comunicadosProgramados: vistos.filter((c) => !c.ativo),
    verbetes: filtrados.map(resumirVerbete),
    categorias,
    totalPublicado: verbetes.length,
    filtro,
  };
}

/**
 * Um verbete publicado da empresa da sessão, ou nulo.
 *
 * Nulo tanto para "não existe" quanto para "existe, é rascunho" e "existe, é de
 * outra empresa": a tela responde 404 nos três, e distinguir diria que o id
 * existe em algum lugar.
 */
export function verbeteDaCentral(db: Banco, ctx: Contexto, id: string): VerbeteDetalhado | null {
  exigirLeituraDaCentral(ctx);

  const orgId = orgIdObrigatorio(ctx);
  const linhas = repositorio(db, ctx).consultaCrua<LinhaVerbete>(
    `${SELECT_VERBETE}
      WHERE id = ?
        AND publicado_em IS NOT NULL
        AND (organization_id IS NULL OR organization_id = ?)`,
    [id, orgId],
    { tabela: 'base_conhecimento' },
  );

  const linha = linhas[0];
  if (!linha) return null;

  return {
    id: linha.id,
    tipo: linha.tipo as TipoVerbete,
    tipoRotulo: ROTULO_TIPO_VERBETE[linha.tipo as TipoVerbete] ?? linha.tipo,
    categoria: linha.categoria,
    titulo: linha.titulo,
    corpo: linha.corpo,
    videoUrl: linha.tipo === 'VIDEO' ? enderecoSeguro(linha.video_url) : null,
    publicadoEm: dataBR(String(linha.publicado_em)),
  };
}

/**
 * Endereço de vídeo que pode virar `href`.
 *
 * Conferido **na leitura também**, e não só na gravação: `javascript:` numa
 * linha antiga, ou escrita por fora da aplicação, viraria clique que executa
 * script. A gravação recusa, e aqui o que não for `https` simplesmente não
 * vira link.
 */
function enderecoSeguro(valor: string | null): string | null {
  if (!valor) return null;
  try {
    const url = new URL(valor);
    return url.protocol === 'https:' ? url.toString() : null;
  } catch {
    return null;
  }
}

// ---------------------------------------------------------------------------
// Painel: leitura
// ---------------------------------------------------------------------------

export type EmpresaParaPublico = { id: string; nome: string };

export type ComunicadoDoPainel = {
  id: string;
  tipo: TipoComunicado;
  tipoRotulo: string;
  titulo: string;
  /** Texto inteiro. Vai para o formulário de edição, não para a lista. */
  corpo: string;
  /** Primeira linha, para a lista não virar uma parede de texto. */
  resumo: string;
  situacao: SituacaoComunicado;
  situacaoRotulo: string;
  periodo: string;
  /** `value` dos dois `input[type=date]` do formulário de edição. */
  inicio: string;
  fim: string;
  /** Id da empresa-alvo, ou o sentinela de "todas". */
  publico: string;
  publicoRotulo: string;
  publicadoEm: string | null;
};

export type PainelDeComunicados = {
  itens: ComunicadoDoPainel[];
  empresas: EmpresaParaPublico[];
  ativos: number;
  rascunhos: number;
  podeEditar: boolean;
};

export type VerbeteDoPainel = {
  id: string;
  tipo: TipoVerbete;
  tipoRotulo: string;
  categoria: string;
  titulo: string;
  corpo: string;
  videoUrl: string;
  ordem: number;
  publicado: boolean;
  publicadoEm: string | null;
  publico: string;
  publicoRotulo: string;
};

export type PainelDeConhecimento = {
  itens: VerbeteDoPainel[];
  empresas: EmpresaParaPublico[];
  categorias: string[];
  publicados: number;
  rascunhos: number;
  podeEditar: boolean;
};

/**
 * As empresas que podem ser público-alvo.
 *
 * Leitura do Painel com escopo `FLEX`: a sessão não tem organização, então não
 * passa pelo repositório — e a guarda é a desta função, conferida acima.
 */
function empresasParaPublico(db: Banco): EmpresaParaPublico[] {
  return db
    .query<{ id: string; razao_social: string }>(
      // `excluido_em IS NULL` como em toda leitura direta de `organizations`
      // (`lib/clientes/ficha-cliente.ts`): empresa excluída não é público-alvo
      // de comunicado nenhum.
      `SELECT id, razao_social FROM organizations
        WHERE excluido_em IS NULL
        ORDER BY razao_social COLLATE NOCASE ASC`,
    )
    .map((linha) => ({ id: linha.id, nome: linha.razao_social }));
}

function rotuloDoPublico(organizationId: string | null, empresas: EmpresaParaPublico[]): string {
  if (organizationId === null) return 'Todas as empresas';
  const empresa = empresas.find((e) => e.id === organizationId);
  return empresa ? empresa.nome : 'Empresa removida';
}

/** Os comunicados, publicados ou não, do mais recente para o mais antigo. */
export function comunicadosDoPainel(
  db: Banco,
  ctx: Contexto,
  agora: Date = new Date(),
): PainelDeComunicados {
  exigirAcessoAoConteudo(ctx);

  const agoraIso = agora.toISOString();
  const empresas = empresasParaPublico(db);

  const linhas = db.query<LinhaComunicado>(
    `${SELECT_COMUNICADO} ORDER BY vigencia_inicio DESC, criado_em DESC, id DESC`,
  );

  const itens = linhas.map((linha) => {
    const situacao = situacaoDoComunicado(linha, agoraIso);
    return {
      id: linha.id,
      tipo: linha.tipo as TipoComunicado,
      tipoRotulo: ROTULO_TIPO_COMUNICADO[linha.tipo as TipoComunicado] ?? linha.tipo,
      titulo: linha.titulo,
      corpo: linha.corpo,
      resumo: resumir(linha.corpo, 240),
      situacao,
      situacaoRotulo: ROTULO_SITUACAO_COMUNICADO[situacao],
      periodo: periodoLegivel(linha.vigencia_inicio, linha.vigencia_fim),
      inicio: diaDoInstante(linha.vigencia_inicio),
      fim: diaDoInstante(linha.vigencia_fim),
      publico: linha.organization_id ?? PUBLICO_GERAL,
      publicoRotulo: rotuloDoPublico(linha.organization_id, empresas),
      publicadoEm: linha.publicado_em ? dataHoraBR(linha.publicado_em) : null,
    };
  });

  return {
    itens,
    empresas,
    ativos: itens.filter((i) => i.situacao === 'ATIVO').length,
    rascunhos: itens.filter((i) => i.situacao === 'RASCUNHO').length,
    podeEditar: podeEditarConteudo(ctx),
  };
}

/** A base de conhecimento inteira, publicada ou não, agrupável por categoria. */
export function conhecimentoDoPainel(db: Banco, ctx: Contexto): PainelDeConhecimento {
  exigirAcessoAoConteudo(ctx);

  const empresas = empresasParaPublico(db);
  const linhas = db.query<LinhaVerbete>(
    `${SELECT_VERBETE}
      ORDER BY categoria COLLATE NOCASE ASC, ordem ASC, titulo COLLATE NOCASE ASC`,
  );

  const itens = linhas.map((linha) => ({
    id: linha.id,
    tipo: linha.tipo as TipoVerbete,
    tipoRotulo: ROTULO_TIPO_VERBETE[linha.tipo as TipoVerbete] ?? linha.tipo,
    categoria: linha.categoria,
    titulo: linha.titulo,
    corpo: linha.corpo,
    videoUrl: linha.video_url ?? '',
    ordem: Number(linha.ordem),
    publicado: linha.publicado_em !== null,
    publicadoEm: linha.publicado_em ? dataHoraBR(linha.publicado_em) : null,
    publico: linha.organization_id ?? PUBLICO_GERAL,
    publicoRotulo: rotuloDoPublico(linha.organization_id, empresas),
  }));

  return {
    itens,
    empresas,
    categorias: [...new Set(itens.map((i) => i.categoria))].sort((a, b) =>
      a.localeCompare(b, 'pt-BR'),
    ),
    publicados: itens.filter((i) => i.publicado).length,
    rascunhos: itens.filter((i) => !i.publicado).length,
    podeEditar: podeEditarConteudo(ctx),
  };
}

// ---------------------------------------------------------------------------
// Painel: escrita
// ---------------------------------------------------------------------------

export type MotivoRecusaConteudo = 'sem_permissao' | 'invalido' | 'nao_encontrado';

export type ResultadoConteudo =
  | {
      ok: true;
      id: string;
      criado: boolean;
      /**
       * Só na publicação de comunicado: a situação que ele passa a ter.
       * Publicar um comunicado cuja vigência já terminou não muda nada para o
       * cliente, e a tela não pode dizer que mudou.
       */
      situacao?: SituacaoComunicado;
    }
  | { ok: false; motivo: MotivoRecusaConteudo; campos?: Record<string, string> };

export const MENSAGEM_RECUSA_CONTEUDO: Record<MotivoRecusaConteudo, string> = {
  sem_permissao: 'O seu perfil não publica conteúdo de ajuda.',
  invalido: 'Confira os campos antes de gravar.',
  nao_encontrado: 'Esse item não está mais na lista. Recarregue a página.',
};

export type EntradaComunicado = {
  /** Vazio ou nulo cria; preenchido edita. */
  id?: string | null;
  tipo: string;
  titulo: string;
  corpo: string;
  vigenciaInicio: string;
  vigenciaFim: string;
  /** Id da empresa-alvo, ou o sentinela de "todas". */
  publico: string;
};

export type EntradaVerbete = {
  id?: string | null;
  tipo: string;
  categoria: string;
  titulo: string;
  corpo: string;
  videoUrl: string;
  ordem: string;
  publico: string;
};

/** O público-alvo: nulo para "todas", ou uma empresa que existe. */
function publicoValido(
  db: Banco,
  valor: string,
): { ok: true; organizationId: string | null } | { ok: false } {
  const limpo = valor.trim();
  if (limpo === '' || limpo === PUBLICO_GERAL) return { ok: true, organizationId: null };
  if (!/^[A-Za-z0-9_-]{1,64}$/.test(limpo)) return { ok: false };
  const existe = db.one<{ id: string }>(
    'SELECT id FROM organizations WHERE id = ? AND excluido_em IS NULL',
    [limpo],
  );
  return existe ? { ok: true, organizationId: limpo } : { ok: false };
}

function validarComunicado(db: Banco, entrada: EntradaComunicado) {
  const erros: Record<string, string> = {};

  const tipo = entrada.tipo.trim() as TipoComunicado;
  if (!TIPOS_COMUNICADO.includes(tipo)) erros.tipo = 'Escolha o tipo do comunicado.';

  const titulo = limparLinha(entrada.titulo, LIMITES_CONTEUDO.tituloMax);
  if (titulo.length < LIMITES_CONTEUDO.tituloMin) {
    erros.titulo = `O título precisa de ao menos ${LIMITES_CONTEUDO.tituloMin} caracteres.`;
  }

  const corpo = limparTexto(entrada.corpo, LIMITES_CONTEUDO.corpoComunicadoMax);
  if (corpo.length < LIMITES_CONTEUDO.corpoComunicadoMin) {
    erros.corpo = `Escreva ao menos ${LIMITES_CONTEUDO.corpoComunicadoMin} caracteres: é o que o cliente vai ler.`;
  }

  const inicio = instanteDoDia(entrada.vigenciaInicio.trim(), false);
  if (inicio === null) erros.vigenciaInicio = 'Informe o dia em que o comunicado passa a valer.';

  const fimBruto = entrada.vigenciaFim.trim();
  const fim = fimBruto === '' ? null : instanteDoDia(fimBruto, true);
  if (fimBruto !== '' && fim === null) erros.vigenciaFim = 'Dia inválido.';
  if (inicio !== null && fim !== null && fim <= inicio) {
    erros.vigenciaFim = 'O fim da vigência precisa ser depois do início.';
  }

  const publico = publicoValido(db, entrada.publico);
  if (!publico.ok) erros.publico = 'Escolha "todas as empresas" ou uma empresa da lista.';

  return {
    erros,
    tipo,
    titulo,
    corpo,
    inicio,
    fim,
    organizationId: publico.ok ? publico.organizationId : null,
  };
}

function validarVerbete(db: Banco, entrada: EntradaVerbete) {
  const erros: Record<string, string> = {};

  const tipo = entrada.tipo.trim() as TipoVerbete;
  if (!TIPOS_VERBETE.includes(tipo)) erros.tipo = 'Escolha o tipo do verbete.';

  const categoria = limparLinha(entrada.categoria, LIMITES_CONTEUDO.categoriaMax);
  if (categoria.length < LIMITES_CONTEUDO.categoriaMin) {
    erros.categoria = `A categoria precisa de ao menos ${LIMITES_CONTEUDO.categoriaMin} caracteres.`;
  }

  const titulo = limparLinha(entrada.titulo, LIMITES_CONTEUDO.tituloMax);
  if (titulo.length < LIMITES_CONTEUDO.tituloMin) {
    erros.titulo =
      tipo === 'FAQ'
        ? `Escreva a pergunta com ao menos ${LIMITES_CONTEUDO.tituloMin} caracteres.`
        : `O título precisa de ao menos ${LIMITES_CONTEUDO.tituloMin} caracteres.`;
  }

  const corpo = limparTexto(entrada.corpo, LIMITES_CONTEUDO.corpoVerbeteMax);
  if (corpo.length < LIMITES_CONTEUDO.corpoVerbeteMin) {
    erros.corpo = `Escreva ao menos ${LIMITES_CONTEUDO.corpoVerbeteMin} caracteres de conteúdo.`;
  }

  const enderecoBruto = limparLinha(entrada.videoUrl, LIMITES_CONTEUDO.videoMax);
  let videoUrl: string | null = null;
  if (tipo === 'VIDEO') {
    videoUrl = enderecoSeguro(enderecoBruto);
    if (videoUrl === null) {
      erros.videoUrl = 'Informe o endereço do vídeo começando com https://.';
    }
  } else if (enderecoBruto !== '') {
    // O CHECK da migração recusaria com erro de banco; aqui a recusa tem frase.
    erros.videoUrl = 'Endereço de vídeo só em verbete do tipo vídeo.';
  }

  const ordemBruta = entrada.ordem.trim();
  let ordem = 0;
  if (ordemBruta !== '') {
    if (!/^\d{1,4}$/.test(ordemBruta)) {
      erros.ordem = `Use um número de 0 a ${LIMITES_CONTEUDO.ordemMax}.`;
    } else {
      ordem = Math.min(Number(ordemBruta), LIMITES_CONTEUDO.ordemMax);
    }
  }

  const publico = publicoValido(db, entrada.publico);
  if (!publico.ok) erros.publico = 'Escolha "todas as empresas" ou uma empresa da lista.';

  return {
    erros,
    tipo,
    categoria,
    titulo,
    corpo,
    videoUrl,
    ordem,
    organizationId: publico.ok ? publico.organizationId : null,
  };
}

/** Id vindo do formulário: só o formato, antes de ir para o `?`. */
function idDoFormulario(valor: string | null | undefined): string | null {
  const limpo = (valor ?? '').trim();
  if (limpo === '') return null;
  return /^[A-Za-z0-9_-]{1,64}$/.test(limpo) ? limpo : null;
}

/**
 * Cria ou edita um comunicado. Nasce **rascunho**: publicar é outro ato, com
 * outro botão e outra linha de trilha — ninguém publica sem querer por ter
 * apertado "gravar".
 */
export function salvarComunicado(
  db: Banco,
  ctx: Contexto,
  entrada: EntradaComunicado,
  escrita: Escrita,
  agora: Date = new Date(),
): ResultadoConteudo {
  exigirAcessoAoConteudo(ctx);
  if (!podeEditarConteudo(ctx)) return { ok: false, motivo: 'sem_permissao' };

  const v = validarComunicado(db, entrada);
  if (Object.keys(v.erros).length > 0) return { ok: false, motivo: 'invalido', campos: v.erros };
  if (v.inicio === null) return { ok: false, motivo: 'invalido' };

  const iso = agora.toISOString();
  const alvo = idDoFormulario(entrada.id);

  if (alvo === null) {
    const id = novoId('cmn');
    db.transacao(() => {
      db.run(
        `INSERT INTO comunicados
           (id, organization_id, tipo, titulo, corpo, vigencia_inicio, vigencia_fim,
            publicado_em, criado_por_user_id, criado_em, atualizado_em)
         VALUES (?, ?, ?, ?, ?, ?, ?, NULL, ?, ?, ?)`,
        [id, v.organizationId, v.tipo, v.titulo, v.corpo, v.inicio, v.fim, ctx.userId, iso, iso],
      );

      registrarEvento(
        db,
        {
          ...escrita,
          organizationId: v.organizationId,
          acao: ACAO_CONTEUDO.comunicadoCriado,
          entidade: ENTIDADE_COMUNICADO,
          entidadeId: id,
          campo: 'titulo',
          valorNovo: v.titulo,
          detalhe: {
            tipo: v.tipo,
            vigencia: { inicio: v.inicio, fim: v.fim },
            publico: v.organizationId ?? 'todas',
          },
        },
        agora,
      );
    });

    return { ok: true, id, criado: true };
  }

  const feito = db.transacao(() => {
    const atual = db.one<LinhaComunicado>(`${SELECT_COMUNICADO} WHERE id = ?`, [alvo]);
    if (!atual) return { erro: 'nao_encontrado' as const };

    db.run(
      `UPDATE comunicados
          SET organization_id = ?, tipo = ?, titulo = ?, corpo = ?,
              vigencia_inicio = ?, vigencia_fim = ?, atualizado_em = ?
        WHERE id = ?`,
      [v.organizationId, v.tipo, v.titulo, v.corpo, v.inicio, v.fim, iso, alvo],
    );

    registrarAlteracao(
      db,
      {
        ...escrita,
        organizationId: v.organizationId,
        acao: ACAO_CONTEUDO.comunicadoEditado,
        entidade: ENTIDADE_COMUNICADO,
        entidadeId: alvo,
        antes: {
          tipo: atual.tipo,
          titulo: atual.titulo,
          corpo: atual.corpo,
          vigencia_inicio: atual.vigencia_inicio,
          vigencia_fim: atual.vigencia_fim,
          organization_id: atual.organization_id,
        },
        depois: {
          tipo: v.tipo,
          titulo: v.titulo,
          corpo: v.corpo,
          vigencia_inicio: v.inicio,
          vigencia_fim: v.fim,
          organization_id: v.organizationId,
        },
      },
      agora,
    );

    // Trocar o público-alvo toca **duas** empresas: a que deixa de receber o
    // comunicado e a que passa a receber. A alteração acima fica no tenant
    // novo; sem esta linha, a trilha da empresa antiga não registraria que um
    // aviso dirigido a ela saiu do ar — e é na trilha dela que alguém vai
    // procurar.
    if (atual.organization_id !== null && atual.organization_id !== v.organizationId) {
      registrarEvento(
        db,
        {
          ...escrita,
          organizationId: atual.organization_id,
          acao: ACAO_CONTEUDO.comunicadoEditado,
          entidade: ENTIDADE_COMUNICADO,
          entidadeId: alvo,
          campo: 'organization_id',
          valorAnterior: atual.organization_id,
          valorNovo: v.organizationId,
          detalhe: { titulo: v.titulo, motivo: 'público-alvo mudou' },
        },
        agora,
      );
    }

    return { erro: null };
  });

  if (feito.erro) return { ok: false, motivo: feito.erro };
  return { ok: true, id: alvo, criado: false };
}

/** Publica ou recolhe um comunicado. Recolher some da Central na hora. */
export function definirPublicacaoDeComunicado(
  db: Banco,
  ctx: Contexto,
  entrada: { id: string; publicar: boolean },
  escrita: Escrita,
  agora: Date = new Date(),
): ResultadoConteudo {
  exigirAcessoAoConteudo(ctx);
  if (!podeEditarConteudo(ctx)) return { ok: false, motivo: 'sem_permissao' };

  const alvo = idDoFormulario(entrada.id);
  if (alvo === null) return { ok: false, motivo: 'invalido' };

  const iso = agora.toISOString();

  const feito = db.transacao(() => {
    const atual = db.one<LinhaComunicado>(`${SELECT_COMUNICADO} WHERE id = ?`, [alvo]);
    if (!atual) return { erro: 'nao_encontrado' as const };

    const publicadoEm = entrada.publicar ? (atual.publicado_em ?? iso) : null;
    // A situação que o comunicado passa a ter: é ela que diz à tela se a
    // publicação muda alguma coisa para o cliente hoje, amanhã ou nunca.
    const situacao = situacaoDoComunicado({ ...atual, publicado_em: publicadoEm }, iso);
    if (publicadoEm === atual.publicado_em) return { erro: null, situacao };

    db.run('UPDATE comunicados SET publicado_em = ?, atualizado_em = ? WHERE id = ?', [
      publicadoEm,
      iso,
      alvo,
    ]);

    registrarAlteracao(
      db,
      {
        ...escrita,
        organizationId: atual.organization_id,
        acao: ACAO_CONTEUDO.comunicadoPublicacao,
        entidade: ENTIDADE_COMUNICADO,
        entidadeId: alvo,
        antes: { publicado_em: atual.publicado_em },
        depois: { publicado_em: publicadoEm },
        detalhe: { titulo: atual.titulo, publico: atual.organization_id ?? 'todas' },
      },
      agora,
    );

    return { erro: null, situacao };
  });

  if (feito.erro) return { ok: false, motivo: feito.erro };
  return { ok: true, id: alvo, criado: false, situacao: feito.situacao };
}

/** Cria ou edita um verbete da base de conhecimento. Nasce rascunho. */
export function salvarVerbete(
  db: Banco,
  ctx: Contexto,
  entrada: EntradaVerbete,
  escrita: Escrita,
  agora: Date = new Date(),
): ResultadoConteudo {
  exigirAcessoAoConteudo(ctx);
  if (!podeEditarConteudo(ctx)) return { ok: false, motivo: 'sem_permissao' };

  const v = validarVerbete(db, entrada);
  if (Object.keys(v.erros).length > 0) return { ok: false, motivo: 'invalido', campos: v.erros };

  const iso = agora.toISOString();
  const alvo = idDoFormulario(entrada.id);

  if (alvo === null) {
    const id = novoId('bcn');
    db.transacao(() => {
      db.run(
        `INSERT INTO base_conhecimento
           (id, organization_id, tipo, categoria, titulo, corpo, video_url,
            publicado_em, ordem, criado_por_user_id, criado_em, atualizado_em)
         VALUES (?, ?, ?, ?, ?, ?, ?, NULL, ?, ?, ?, ?)`,
        [
          id,
          v.organizationId,
          v.tipo,
          v.categoria,
          v.titulo,
          v.corpo,
          v.videoUrl,
          v.ordem,
          ctx.userId,
          iso,
          iso,
        ],
      );

      registrarEvento(
        db,
        {
          ...escrita,
          organizationId: v.organizationId,
          acao: ACAO_CONTEUDO.verbeteCriado,
          entidade: ENTIDADE_VERBETE,
          entidadeId: id,
          campo: 'titulo',
          valorNovo: v.titulo,
          detalhe: {
            tipo: v.tipo,
            categoria: v.categoria,
            publico: v.organizationId ?? 'todas',
          },
        },
        agora,
      );
    });

    return { ok: true, id, criado: true };
  }

  const feito = db.transacao(() => {
    const atual = db.one<LinhaVerbete>(`${SELECT_VERBETE} WHERE id = ?`, [alvo]);
    if (!atual) return { erro: 'nao_encontrado' as const };

    db.run(
      `UPDATE base_conhecimento
          SET organization_id = ?, tipo = ?, categoria = ?, titulo = ?, corpo = ?,
              video_url = ?, ordem = ?, atualizado_em = ?
        WHERE id = ?`,
      [
        v.organizationId,
        v.tipo,
        v.categoria,
        v.titulo,
        v.corpo,
        v.videoUrl,
        v.ordem,
        iso,
        alvo,
      ],
    );

    registrarAlteracao(
      db,
      {
        ...escrita,
        organizationId: v.organizationId,
        acao: ACAO_CONTEUDO.verbeteEditado,
        entidade: ENTIDADE_VERBETE,
        entidadeId: alvo,
        antes: {
          tipo: atual.tipo,
          categoria: atual.categoria,
          titulo: atual.titulo,
          corpo: atual.corpo,
          video_url: atual.video_url,
          ordem: Number(atual.ordem),
          organization_id: atual.organization_id,
        },
        depois: {
          tipo: v.tipo,
          categoria: v.categoria,
          titulo: v.titulo,
          corpo: v.corpo,
          video_url: v.videoUrl,
          ordem: v.ordem,
          organization_id: v.organizationId,
        },
      },
      agora,
    );

    return { erro: null };
  });

  if (feito.erro) return { ok: false, motivo: feito.erro };
  return { ok: true, id: alvo, criado: false };
}

/** Publica ou recolhe um verbete. */
export function definirPublicacaoDeVerbete(
  db: Banco,
  ctx: Contexto,
  entrada: { id: string; publicar: boolean },
  escrita: Escrita,
  agora: Date = new Date(),
): ResultadoConteudo {
  exigirAcessoAoConteudo(ctx);
  if (!podeEditarConteudo(ctx)) return { ok: false, motivo: 'sem_permissao' };

  const alvo = idDoFormulario(entrada.id);
  if (alvo === null) return { ok: false, motivo: 'invalido' };

  const iso = agora.toISOString();

  const feito = db.transacao(() => {
    const atual = db.one<LinhaVerbete>(`${SELECT_VERBETE} WHERE id = ?`, [alvo]);
    if (!atual) return { erro: 'nao_encontrado' as const };

    const publicadoEm = entrada.publicar ? (atual.publicado_em ?? iso) : null;
    if (publicadoEm === atual.publicado_em) return { erro: null };

    db.run('UPDATE base_conhecimento SET publicado_em = ?, atualizado_em = ? WHERE id = ?', [
      publicadoEm,
      iso,
      alvo,
    ]);

    registrarAlteracao(
      db,
      {
        ...escrita,
        organizationId: atual.organization_id,
        acao: ACAO_CONTEUDO.verbetePublicacao,
        entidade: ENTIDADE_VERBETE,
        entidadeId: alvo,
        antes: { publicado_em: atual.publicado_em },
        depois: { publicado_em: publicadoEm },
        detalhe: { titulo: atual.titulo, categoria: atual.categoria },
      },
      agora,
    );

    return { erro: null };
  });

  if (feito.erro) return { ok: false, motivo: feito.erro };
  return { ok: true, id: alvo, criado: false };
}
