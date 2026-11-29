/**
 * Consulta da trilha de auditoria, no Painel da Flex (seção 6.10; tarefa 7.5).
 *
 * ---------------------------------------------------------------------------
 * O que esta tela responde
 * ---------------------------------------------------------------------------
 * "Quem mudou isto, quando, de onde, de qual valor para qual." A escrita da
 * trilha é de `lib/auditoria.ts` e **não muda aqui**: este módulo só lê. A
 * trilha é append-only, então não existe função de escrita neste arquivo — nem
 * de correção, nem de expurgo.
 *
 * ---------------------------------------------------------------------------
 * Guarda e recorte
 * ---------------------------------------------------------------------------
 * Toda função exportada confere por conta própria (D-250), sem herdar a guarda
 * de quem chama: `auditoria.ler`, que é permissão de área `PAINEL` — logo a
 * sessão da Central já é recusada pelo próprio RBAC.
 *
 * Mesmo assim o recorte por empresa é aplicado **de novo**, aqui, no `WHERE`
 * (D-252): se um dia a permissão virar `AMBAS`, ou um papel de cliente a
 * receber por erro de dado, a consulta continua trazendo só a empresa da
 * sessão. Para a equipe da Flex, que não tem empresa, o recorte é o que ela
 * pedir no filtro — e sem filtro ela vê a carteira inteira, que é o trabalho de
 * auditoria. Evento interno da Flex (`organization_id IS NULL`) só aparece para
 * a sessão `FLEX`: ele não é de nenhum cliente.
 *
 * ---------------------------------------------------------------------------
 * Dado pessoal
 * ---------------------------------------------------------------------------
 * A escrita já troca por `[redigido]` o campo que soa a credencial (senha,
 * token, cartão). O que ela **não** redige é CPF: `cadastro.dado_sensivel.
 * alterado` guarda o par de valores de um campo de documento, e tem de guardar
 * — é a trilha de quem mexeu no CPF de quem. Mas a tela de auditoria é uma
 * lista varrida com o olho, exportável por captura de tela, aberta por qualquer
 * perfil com `auditoria.ler`; e a revelação de CPF neste sistema é uma ação
 * deliberada, com permissão própria (`documento.sensivel.ler`) e trilha própria
 * (`cliente.cpf_representante.revelado`). Então aqui o valor que parece
 * documento sai **mascarado para todo mundo**, sem exceção de perfil: a
 * auditoria diz *que* o CPF mudou, e quem precisa do número o busca na ficha,
 * onde a revelação é registrada. Ver D-B65.
 */
import type { LinhaAuditoria, AreaOrigem, TipoAtor } from '../auditoria.ts';
import type { ChavePermissao } from '../auth/permissoes.ts';
import { exigirPermissao } from '../auth/rbac.ts';
import type { Banco, Parametro } from '../db/driver.ts';
import { dataHoraBR, instanteDeBrasilia } from '../dominio/formato.ts';
import { eContextoDeCliente, orgIdObrigatorio, type Contexto } from '../tenant/contexto.ts';
import {
  categoriaDoEvento,
  eCategoriaAuditoria,
  eResultadoAuditoria,
  predicadoDaCategoria,
  predicadoDoResultado,
  resultadoDoEvento,
  ROTULO_CATEGORIA,
  ROTULO_RESULTADO,
  type CategoriaAuditoria,
  type ResultadoAuditoria,
} from './classificacao.ts';

export const PERMISSAO_AUDITORIA: ChavePermissao = 'auditoria.ler';
export const ROTA_AUDITORIA = '/admin/auditoria';

/** O portão da trilha. Guarda própria, não herdada de quem chama (D-250). */
export function exigirAcessoDaAuditoria(ctx: Contexto): void {
  exigirPermissao(ctx, PERMISSAO_AUDITORIA);
}

/** Valor que o filtro usa para dizer "o próprio sistema", sem usuário por trás. */
export const ATOR_DO_SISTEMA = 'SISTEMA';

export const POR_PAGINA_PADRAO = 25;
const POR_PAGINA_MAXIMO = 100;
/** Teto de linhas que a contagem percorre. Acima dele a tela diz "mais de". */
const TETO_CONTAGEM = 10000;
/** Quantas opções de filtro a tela oferece. Lista fechada, não busca. */
const TETO_OPCOES = 100;

export type FiltroAuditoria = {
  /** `null` = toda a carteira (só para a sessão da Flex). */
  cliente: string | null;
  /** Dia inicial em Brasília, `AAAA-MM-DD`. `null` = desde o começo. */
  de: string | null;
  /** Dia final em Brasília, inclusive. `null` = até agora. */
  ate: string | null;
  categoria: CategoriaAuditoria | null;
  resultado: ResultadoAuditoria | null;
  /** Id do autor, ou `ATOR_DO_SISTEMA`. `null` = qualquer. */
  responsavel: string | null;
  pagina: number;
  porPagina: number;
};

type ValorParametro = string | string[] | undefined;

function primeiro(valor: ValorParametro): string {
  if (Array.isArray(valor)) return valor[0] ?? '';
  return valor ?? '';
}

function inteiro(valor: ValorParametro, padrao: number, minimo: number, maximo: number): number {
  const texto = primeiro(valor).trim();
  if (!/^\d{1,6}$/.test(texto)) return padrao;
  return Math.min(Math.max(Number(texto), minimo), maximo);
}

/** Id opaco vindo da URL: só o formato, antes de ir para o `?`. */
function idDaUrl(valor: string): string | null {
  const limpo = valor.trim();
  return /^[A-Za-z0-9_-]{1,64}$/.test(limpo) ? limpo : null;
}

/** Dia vindo da URL. Data impossível (`2026-02-31`) é descartada, não rolada. */
function diaDaUrl(valor: string): string | null {
  const limpo = valor.trim();
  if (!/^\d{4}-\d{2}-\d{2}$/.test(limpo)) return null;
  return instanteDeBrasilia(`${limpo}T00:00`) ? limpo : null;
}

export function filtroDaAuditoria(params: Record<string, ValorParametro> = {}): FiltroAuditoria {
  const categoria = primeiro(params.categoria);
  const resultado = primeiro(params.resultado);
  const responsavelBruto = primeiro(params.responsavel);
  const de = diaDaUrl(primeiro(params.de));
  const ate = diaDaUrl(primeiro(params.ate));

  return {
    cliente: idDaUrl(primeiro(params.cliente)),
    // Intervalo invertido é erro de digitação, não recorte vazio: a tela
    // devolveria "nenhum evento" e a pessoa concluiria que não houve nada.
    de: de && ate && de > ate ? ate : de,
    ate: de && ate && de > ate ? de : ate,
    categoria: eCategoriaAuditoria(categoria) ? categoria : null,
    resultado: eResultadoAuditoria(resultado) ? resultado : null,
    responsavel:
      responsavelBruto === ATOR_DO_SISTEMA ? ATOR_DO_SISTEMA : idDaUrl(responsavelBruto),
    pagina: inteiro(params.pagina, 1, 1, 100000),
    porPagina: inteiro(params.porPagina, POR_PAGINA_PADRAO, 10, POR_PAGINA_MAXIMO),
  };
}

export function urlDaAuditoria(
  filtro: FiltroAuditoria,
  caminho: string = ROTA_AUDITORIA,
): string {
  const p = new URLSearchParams();
  if (filtro.cliente) p.set('cliente', filtro.cliente);
  if (filtro.de) p.set('de', filtro.de);
  if (filtro.ate) p.set('ate', filtro.ate);
  if (filtro.categoria) p.set('categoria', filtro.categoria);
  if (filtro.resultado) p.set('resultado', filtro.resultado);
  if (filtro.responsavel) p.set('responsavel', filtro.responsavel);
  if (filtro.pagina > 1) p.set('pagina', String(filtro.pagina));
  if (filtro.porPagina !== POR_PAGINA_PADRAO) p.set('porPagina', String(filtro.porPagina));
  const consulta = p.toString();
  return consulta ? `${caminho}?${consulta}` : caminho;
}

/** A trilha está sem nenhum recorte? A tela usa para escolher o texto do vazio. */
export function auditoriaSemRecorte(filtro: FiltroAuditoria): boolean {
  return (
    filtro.cliente === null &&
    filtro.de === null &&
    filtro.ate === null &&
    filtro.categoria === null &&
    filtro.resultado === null &&
    filtro.responsavel === null
  );
}

// ---------------------------------------------------------------------------
// Máscara de dado pessoal
// ---------------------------------------------------------------------------

export const MARCA_PESSOAL = '[documento oculto]';

const CAMPO_PESSOAL = /cpf|documento|rg|identidade|passaporte/i;
/** Onze dígitos seguidos, soltos ou formatados como CPF. CNPJ tem catorze. */
const PARECE_CPF = /(?<!\d)(\d{3}\.?\d{3}\.?\d{3}-?\d{2}|\d{11})(?!\d)/;
/** O mesmo padrão com `g`, porque `replaceAll` recusa regex sem a marca. */
const PARECE_CPF_TODOS = new RegExp(PARECE_CPF.source, 'g');

/**
 * O valor que a tela mostra. Documento sai mascarado sempre — ver o cabeçalho.
 *
 * A máscara olha o **nome do campo** e o **conteúdo**: campo chamado `cpf` sem
 * valor reconhecível ainda é documento, e valor de onze dígitos em campo de
 * nome inocente (`observacao`, `detalhe`) também é.
 */
export function valorVisivel(campo: string | null, valor: string | null): string | null {
  if (valor === null) return null;
  if (campo && CAMPO_PESSOAL.test(campo)) return MARCA_PESSOAL;
  if (PARECE_CPF.test(valor)) return valor.replaceAll(PARECE_CPF_TODOS, MARCA_PESSOAL);
  return valor;
}

// ---------------------------------------------------------------------------
// Leitura
// ---------------------------------------------------------------------------

export type LinhaDaTrilha = {
  id: string;
  /** Instante em ISO, para o `<time dateTime>`. */
  ocorridoEm: string;
  ocorridoEmBR: string;
  autor: string;
  autorEmail: string | null;
  autorTipo: TipoAtor;
  autorUserId: string | null;
  origemArea: AreaOrigem;
  origemIp: string | null;
  origemUserAgent: string | null;
  organizationId: string | null;
  /** Razão social, quando o evento é de um cliente. */
  empresa: string | null;
  acao: string;
  entidade: string;
  entidadeId: string | null;
  campo: string | null;
  valorAnterior: string | null;
  valorNovo: string | null;
  detalhe: string | null;
  categoria: CategoriaAuditoria;
  categoriaRotulo: string;
  resultado: ResultadoAuditoria;
  resultadoRotulo: string;
};

export type OpcaoEmpresa = { id: string; razaoSocial: string };
export type OpcaoAutor = { id: string; nome: string };

export type PaginaDaTrilha = {
  itens: LinhaDaTrilha[];
  /** Total do recorte, limitado a `TETO_CONTAGEM`. */
  total: number;
  /** `true` quando o recorte passa do teto e o total mostrado é "mais de". */
  totalTruncado: boolean;
  pagina: number;
  porPagina: number;
  paginas: number;
  empresas: OpcaoEmpresa[];
  autores: OpcaoAutor[];
  /** A sessão escolhe a empresa? Falso para o cliente, que já tem a sua. */
  podeEscolherEmpresa: boolean;
};

type Recorte = { sql: string; parametros: Parametro[] };

/**
 * O dia civil seguinte a `AAAA-MM-DD`, em aritmética de calendário.
 *
 * `Date.UTC` e não fuso local: a conta é sobre o **dia**, não sobre o instante,
 * e o dia seguinte a 28 de fevereiro depende do ano, não do fuso de quem roda.
 */
function diaSeguinte(dia: string): string {
  const partes = dia.split('-').map(Number);
  const proximo = new Date(Date.UTC(partes[0] ?? 0, (partes[1] ?? 1) - 1, (partes[2] ?? 1) + 1));
  return proximo.toISOString().slice(0, 10);
}

/**
 * O `WHERE` do recorte, com o filtro por empresa aplicado aqui dentro.
 *
 * O recorte por empresa **não** vem do parâmetro da URL para a sessão de
 * cliente: ele vem do contexto, e o parâmetro é ignorado. Pedido explícito de
 * outra empresa também não levanta erro de acesso cruzado — na trilha, o
 * parâmetro é o filtro de uma lista, e recusar com erro ensinaria que o id
 * existe. Ele simplesmente não tem efeito.
 *
 * **Exportada para o teste de isolamento**, e só por isso. Ela não lê banco,
 * não decide permissão e não devolve dado nenhum: monta texto de `WHERE`. Hoje
 * a sessão de cliente nem chega aqui, porque `auditoria.ler` é de área
 * `PAINEL` e o RBAC a recusa antes; o recorte existe como segunda defesa, para
 * o dia em que a permissão mudar de área ou um papel de cliente a receber por
 * erro de dado. Sem exportar, essa segunda defesa ficaria sem teste nenhum — e
 * defesa sem teste é defesa que morre na primeira refatoração.
 */
export function recorteDaTrilha(ctx: Contexto, filtro: FiltroAuditoria): Recorte {
  const partes: string[] = [];
  const parametros: Parametro[] = [];

  if (ctx.escopo === 'CLIENTE') {
    // Sessão de cliente **sem** organização é dado quebrado, não carteira
    // inteira: `eContextoDeCliente` sozinho devolveria `false` aqui e o recorte
    // cairia no ramo da Flex. Recusar é o que o resto da casa faz
    // (`orgIdObrigatorio`), e é o que mantém a promessa do cabeçalho.
    partes.push('organization_id = ?');
    parametros.push(orgIdObrigatorio(ctx));
  } else if (filtro.cliente) {
    partes.push('organization_id = ?');
    parametros.push(filtro.cliente);
  }

  if (filtro.de) {
    const inicio = instanteDeBrasilia(`${filtro.de}T00:00`);
    if (inicio) {
      partes.push('ocorrido_em >= ?');
      parametros.push(inicio);
    }
  }

  if (filtro.ate) {
    // O dia final é inclusive: o limite é a meia-noite do dia seguinte, aberta.
    // Fechar em `23:59` perderia o evento das 23:59:30 — e perder evento é o
    // único defeito que uma trilha não pode ter.
    const fim = instanteDeBrasilia(`${diaSeguinte(filtro.ate)}T00:00`);
    if (fim) {
      partes.push('ocorrido_em < ?');
      parametros.push(fim);
    }
  }

  if (filtro.categoria) {
    const p = predicadoDaCategoria(filtro.categoria);
    partes.push(p.sql);
    parametros.push(...p.parametros);
  }

  if (filtro.resultado) {
    const p = predicadoDoResultado(filtro.resultado);
    partes.push(p.sql);
    parametros.push(...p.parametros);
  }

  if (filtro.responsavel === ATOR_DO_SISTEMA) {
    partes.push("ator_tipo = 'SISTEMA'");
  } else if (filtro.responsavel) {
    partes.push('ator_user_id = ?');
    parametros.push(filtro.responsavel);
  }

  return { sql: partes.length ? `WHERE ${partes.join(' AND ')}` : '', parametros };
}

type LinhaBruta = LinhaAuditoria & { razao_social: string | null };

function montarLinha(bruta: LinhaBruta): LinhaDaTrilha {
  const categoria = categoriaDoEvento(bruta.acao, bruta.campo);
  const resultado = resultadoDoEvento(bruta.acao);
  return {
    id: bruta.id,
    ocorridoEm: bruta.ocorrido_em,
    ocorridoEmBR: dataHoraBR(bruta.ocorrido_em),
    // Nome, e-mail ou "sistema": a trilha guarda os dois primeiros para o
    // evento sobreviver à exclusão do usuário, e o terceiro não tem pessoa.
    autor:
      bruta.ator_nome ??
      bruta.ator_email ??
      (bruta.ator_tipo === 'SISTEMA' ? 'Sistema' : 'Visitante não identificado'),
    autorEmail: bruta.ator_email,
    autorTipo: bruta.ator_tipo,
    autorUserId: bruta.ator_user_id,
    origemArea: bruta.origem_area,
    origemIp: bruta.origem_ip,
    origemUserAgent: bruta.origem_user_agent,
    organizationId: bruta.organization_id,
    empresa: bruta.razao_social,
    acao: bruta.acao,
    entidade: bruta.entidade,
    entidadeId: bruta.entidade_id,
    campo: bruta.campo,
    valorAnterior: valorVisivel(bruta.campo, bruta.valor_anterior),
    valorNovo: valorVisivel(bruta.campo, bruta.valor_novo),
    detalhe: valorVisivel(null, bruta.detalhe),
    categoria,
    categoriaRotulo: ROTULO_CATEGORIA[categoria],
    resultado,
    resultadoRotulo: ROTULO_RESULTADO[resultado],
  };
}

/**
 * Uma página da trilha, do evento mais recente para o mais antigo.
 *
 * A paginação é do servidor: `LIMIT`/`OFFSET` no banco, e não corte de um
 * `array` já lido. A trilha cresce a cada escrita do sistema inteiro, e ler
 * tudo para mostrar vinte e cinco linhas é o tipo de consulta que funciona na
 * massa de teste e derruba a tela no segundo ano de operação.
 */
export function trilhaDeAuditoria(
  db: Banco,
  ctx: Contexto,
  filtro: FiltroAuditoria,
): PaginaDaTrilha {
  exigirAcessoDaAuditoria(ctx);

  const recorte = recorteDaTrilha(ctx, filtro);
  const cliente = eContextoDeCliente(ctx);

  // Contagem com teto: `COUNT(*)` sobre a trilha inteira é varredura completa,
  // e o número exato acima de dez mil não muda decisão nenhuma de quem audita.
  const contagem = db.one<{ total: number }>(
    `SELECT COUNT(*) AS total FROM (
       SELECT id FROM audit_log ${recorte.sql} LIMIT ${TETO_CONTAGEM + 1}
     )`,
    recorte.parametros,
  );
  const bruto = contagem?.total ?? 0;
  const totalTruncado = bruto > TETO_CONTAGEM;
  const total = totalTruncado ? TETO_CONTAGEM : bruto;

  const paginas = Math.max(1, Math.ceil(total / filtro.porPagina));
  const pagina = Math.min(filtro.pagina, paginas);
  const deslocamento = (pagina - 1) * filtro.porPagina;

  // Sem apelido para `audit_log`, de propósito: o `WHERE` é montado uma vez e
  // usado nas duas consultas, e um apelido obrigaria a prefixar cada coluna do
  // recorte por substituição de texto no SQL — remendo que erra no dia em que
  // o nome de uma coluna aparecer dentro de um valor. `organizations` não tem
  // nenhuma das colunas filtradas, então a referência é inequívoca; se um dia
  // tiver, o SQLite recusa a consulta em voz alta em vez de escolher sozinho.
  const itens = db
    .query<LinhaBruta>(
      `SELECT audit_log.*, o.razao_social
         FROM audit_log
         LEFT JOIN organizations o ON o.id = audit_log.organization_id
         ${recorte.sql}
        ORDER BY audit_log.ocorrido_em DESC, audit_log.id DESC
        LIMIT ? OFFSET ?`,
      [...recorte.parametros, filtro.porPagina, deslocamento],
    )
    .map(montarLinha);

  return {
    itens,
    total,
    totalTruncado,
    pagina,
    porPagina: filtro.porPagina,
    paginas,
    empresas: cliente ? [] : empresasDaTrilha(db),
    autores: autoresDaTrilha(db, ctx),
    podeEscolherEmpresa: !cliente,
  };
}

/**
 * As empresas que aparecem na trilha. Só para a sessão da Flex — para o cliente
 * a lista teria um item, o dele, e um `<select>` de um item é um enfeite que
 * sugere que existe outra escolha.
 */
function empresasDaTrilha(db: Banco): OpcaoEmpresa[] {
  return db
    .query<{ id: string; razao_social: string }>(
      `SELECT o.id, o.razao_social
         FROM organizations o
        WHERE EXISTS (SELECT 1 FROM audit_log a WHERE a.organization_id = o.id)
        ORDER BY o.razao_social
        LIMIT ?`,
      [TETO_OPCOES],
    )
    .map((l) => ({ id: l.id, razaoSocial: l.razao_social }));
}

/**
 * Os autores que aparecem na trilha, dentro do recorte de empresa da sessão.
 *
 * Filtro por empresa aqui também (D-252): sem ele, o `<select>` de responsável
 * de um cliente listaria o nome de quem trabalhou em outra empresa — vazamento
 * pequeno e real, por uma lista de opções.
 */
function autoresDaTrilha(db: Banco, ctx: Contexto): OpcaoAutor[] {
  const cliente = eContextoDeCliente(ctx);
  const linhas = db.query<{ id: string; nome: string | null; email: string | null }>(
    // `GROUP BY` e não `DISTINCT`: a mesma pessoa pode ter mais de um
    // `ator_email` na trilha (troca de e-mail, chamada que omite o e-mail), e o
    // `DISTINCT` sobre três colunas devolvia a pessoa duas vezes — `<option>`
    // repetida e chave de React duplicada.
    `SELECT a.ator_user_id AS id, MIN(u.nome) AS nome, MIN(a.ator_email) AS email
       FROM audit_log a
       LEFT JOIN users u ON u.id = a.ator_user_id
      WHERE a.ator_user_id IS NOT NULL
        ${cliente ? 'AND a.organization_id = ?' : ''}
      GROUP BY a.ator_user_id
      ORDER BY nome, email
      LIMIT ?`,
    cliente ? [ctx.organizationId, TETO_OPCOES] : [TETO_OPCOES],
  );
  return linhas.map((l) => ({ id: l.id, nome: l.nome ?? l.email ?? l.id }));
}
