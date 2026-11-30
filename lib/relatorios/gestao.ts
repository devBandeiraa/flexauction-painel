/**
 * Os oito relatórios de gestão da seção 6.10 (tarefa 7.8).
 *
 * ---------------------------------------------------------------------------
 * Um contrato só para os oito
 * ---------------------------------------------------------------------------
 * Toda consulta devolve a mesma coisa: `RelatorioMontado` — colunas, linhas de
 * `Celula` e um resumo de poucos números. A tela desenha sem saber qual
 * relatório é, e a exportação (tarefa 7.9) empacota pelo mesmo caminho, porque
 * `Celula` e `Tabela` já são os tipos da planilha do financeiro
 * (`lib/financeiro/interno/planilha.ts`, D-B23): um formato de tabela no
 * sistema, não dois.
 *
 * ---------------------------------------------------------------------------
 * Escopo FLEX e guarda própria em toda função
 * ---------------------------------------------------------------------------
 * Relatório de gestão é leitura da carteira inteira da Flex. Não existe versão
 * para usuário de empresa: `exigirLeituraDeRelatorio` cobra escopo `FLEX` mais
 * as permissões declaradas no catálogo, e é chamada dentro de cada função
 * exportada, nunca emprestada da tela (D-250). O escopo `FLEX` é o filtro de
 * tenant aqui — `exigirEscopo` recusa a sessão de cliente antes de a consulta
 * existir, e por isso não há `organization_id` da sessão a aplicar no WHERE
 * (mesmo desenho de `lib/metricas/carteira.ts`).
 *
 * Empresa excluída (`excluido_em IS NOT NULL`) não aparece em relatório
 * nenhum: ela saiu da carteira e somá-la faria todo número divergir das telas
 * de cliente.
 *
 * ---------------------------------------------------------------------------
 * Teto de linhas
 * ---------------------------------------------------------------------------
 * Toda consulta tem `LIMIT TETO_LINHAS + 1` e devolve `truncado` quando passa.
 * A tela e a exportação dizem em palavras que o recorte foi cortado: relatório
 * truncado em silêncio é número errado com cara de número certo.
 */
import type { Banco } from '../db/driver.ts';
import type { Contexto } from '../tenant/contexto.ts';
import { exigirEscopo, exigirPermissao } from '../auth/rbac.ts';
import { type Celula, texto, numero, dinheiro, data } from '../financeiro/interno/planilha.ts';
import { dataDoDia } from '../dominio/formato.ts';
import { rotuloInternoCliente, eStatusCliente } from '../dominio/cliente-status.ts';
import { STATUS_ASSINATURA_QUE_COBRA } from '../dominio/financeiro.ts';
import {
  type ChaveRelatorio,
  type DefinicaoRelatorio,
  RELATORIO_PADRAO,
  ROTA_RELATORIOS_GESTAO,
  definicaoDoRelatorio,
  eChaveRelatorio,
} from './catalogo.ts';

// ---------------------------------------------------------------------------
// Guarda
// ---------------------------------------------------------------------------

/**
 * Escopo FLEX mais todas as permissões que o relatório declara. A ordem
 * importa para a mensagem: escopo errado é porta errada, e dizer "falta
 * permissão" a um usuário de cliente esconderia o fato.
 */
export function exigirLeituraDeRelatorio(ctx: Contexto, definicao: DefinicaoRelatorio): void {
  exigirEscopo(ctx, 'FLEX');
  for (const permissao of definicao.permissoes) exigirPermissao(ctx, permissao);
}

// ---------------------------------------------------------------------------
// Filtro: período, cliente, status e responsável (seção 6.10)
// ---------------------------------------------------------------------------

export type FiltroGestao = {
  relatorio: ChaveRelatorio;
  /** Começo do período, `AAAA-MM-DD`. `null` = sem começo. */
  de: string | null;
  /** Fim do período, `AAAA-MM-DD`. `null` = sem fim. */
  ate: string | null;
  /** Id da organização. */
  cliente: string | null;
  /** Status, já validado contra o vocabulário do relatório. */
  status: string | null;
  /** Id do usuário responsável. */
  responsavel: string | null;
};

type ValorParametro = string | string[] | undefined;

function primeiro(valor: ValorParametro): string {
  if (Array.isArray(valor)) return valor[0] ?? '';
  return valor ?? '';
}

const FORMATO_DATA = /^\d{4}-\d{2}-\d{2}$/;
const ID = /^[A-Za-z0-9_-]{1,64}$/;

function eData(valor: string): boolean {
  if (!FORMATO_DATA.test(valor)) return false;
  // Dia que existe no calendário: `2026-02-30` passa no formato e não é data.
  // A volta por `toISOString` é o teste, e não um `switch` de mês com fevereiro
  // bissexto escrito à mão.
  const instante = Date.parse(`${valor}T00:00:00Z`);
  if (Number.isNaN(instante)) return false;
  return new Date(instante).toISOString().slice(0, 10) === valor;
}

/**
 * Lê a URL e devolve filtro válido. Valor desconhecido cai no padrão em
 * silêncio (link velho ou URL mexida à mão não é erro para mostrar na tela), e
 * faixa invertida é endireitada, pelo mesmo critério dos relatórios
 * financeiros: quem digita de março até janeiro quer os três meses.
 *
 * O status é validado contra o vocabulário **do relatório pedido**: `?status=`
 * com o estado de fatura no relatório de chamados é descartado, e não virou
 * consulta que não acha nada sem dizer por quê.
 */
export function filtroDeGestao(params: Record<string, ValorParametro> = {}): FiltroGestao {
  const relatorioBruto = primeiro(params.relatorio).trim();
  const relatorio = eChaveRelatorio(relatorioBruto) ? relatorioBruto : RELATORIO_PADRAO;
  const definicao = definicaoDoRelatorio(relatorio);

  const deBruto = primeiro(params.de).trim();
  const ateBruto = primeiro(params.ate).trim();
  let de = eData(deBruto) ? deBruto : null;
  let ate = eData(ateBruto) ? ateBruto : null;
  if (de && ate && de > ate) [de, ate] = [ate, de];

  const clienteBruto = primeiro(params.cliente).trim();
  const responsavelBruto = primeiro(params.responsavel).trim();
  const statusBruto = primeiro(params.status).trim();
  const statusValido = definicao.statusDisponiveis.some((o) => o.valor === statusBruto);

  return {
    relatorio,
    de,
    ate,
    cliente: ID.test(clienteBruto) ? clienteBruto : null,
    status: statusValido ? statusBruto : null,
    responsavel: ID.test(responsavelBruto) ? responsavelBruto : null,
  };
}

/** O filtro de volta para a URL, só com o que difere do padrão. */
export function urlDeGestao(
  filtro: Partial<FiltroGestao>,
  caminho = ROTA_RELATORIOS_GESTAO,
): string {
  const p = new URLSearchParams();
  if (filtro.relatorio && filtro.relatorio !== RELATORIO_PADRAO) p.set('relatorio', filtro.relatorio);
  if (filtro.de) p.set('de', filtro.de);
  if (filtro.ate) p.set('ate', filtro.ate);
  if (filtro.cliente) p.set('cliente', filtro.cliente);
  if (filtro.status) p.set('status', filtro.status);
  if (filtro.responsavel) p.set('responsavel', filtro.responsavel);
  const consulta = p.toString();
  return consulta ? `${caminho}?${consulta}` : caminho;
}

/** Nenhum recorte aplicado além do relatório escolhido. */
export function semRecorte(filtro: FiltroGestao): boolean {
  return !filtro.de && !filtro.ate && !filtro.cliente && !filtro.status && !filtro.responsavel;
}

// ---------------------------------------------------------------------------
// O que uma consulta devolve
// ---------------------------------------------------------------------------

export type Alinhamento = 'esquerda' | 'direita';

export type ColunaRelatorio = {
  rotulo: string;
  alinhamento: Alinhamento;
};

/** Número de cabeceira: poucos, e sempre soma ou contagem das linhas. */
export type ItemResumo = {
  rotulo: string;
  /** Já formatado pelo módulo: dinheiro em reais, contagem em inteiro. */
  valor: string;
  /** Uma frase que diz de onde o número vem, quando não for óbvio. */
  detalhe?: string;
};

export type RelatorioMontado = {
  definicao: DefinicaoRelatorio;
  filtro: FiltroGestao;
  colunas: readonly ColunaRelatorio[];
  linhas: readonly Celula[][];
  resumo: readonly ItemResumo[];
  /** Houve mais linha do que o teto, e a lista está cortada. */
  truncado: boolean;
  /** Dia de referência usado nos cálculos de atraso e de duração. */
  referencia: string;
};

/** Teto de linhas por relatório. */
export const TETO_LINHAS = 2_000;

// ---------------------------------------------------------------------------
// Costura de WHERE
// ---------------------------------------------------------------------------

type Pedaco = { sql: string; parametros: (string | number)[] };

function recorte(
  filtro: FiltroGestao,
  campos: {
    /** Expressão SQL da data que o período recorta. */
    data: string;
    /** Coluna do id da organização. */
    cliente: string;
    /** Expressão SQL do status, quando o relatório tiver. */
    status?: string;
    /** Coluna do id do responsável, quando o relatório tiver um próprio. */
    responsavel?: string;
  },
): Pedaco {
  const partes: string[] = [];
  const parametros: (string | number)[] = [];

  if (filtro.de) {
    partes.push(`${campos.data} >= ?`);
    parametros.push(filtro.de);
  }
  if (filtro.ate) {
    partes.push(`${campos.data} <= ?`);
    parametros.push(filtro.ate);
  }
  if (filtro.cliente) {
    partes.push(`${campos.cliente} = ?`);
    parametros.push(filtro.cliente);
  }
  if (filtro.status && campos.status) {
    partes.push(`${campos.status} = ?`);
    parametros.push(filtro.status);
  }
  if (filtro.responsavel) {
    // Relatório sem responsável próprio cai no responsável comercial vigente
    // da empresa (D-400): a seção 6.10 pede o filtro nos oito, e inventar uma
    // coluna de responsável em assinatura ou fatura seria dado novo sem fato.
    partes.push(
      campos.responsavel
        ? `${campos.responsavel} = ?`
        : `${campos.cliente} IN (SELECT organization_id FROM lead_atribuicoes
             WHERE encerrada_em IS NULL AND responsavel_user_id = ?)`,
    );
    parametros.push(filtro.responsavel);
  }

  return { sql: partes.length ? ` AND ${partes.join(' AND ')}` : '', parametros };
}

/**
 * Subconsulta do responsável comercial vigente, como nome. Correlacionada à
 * coluna de organização de quem chama.
 */
function responsavelVigente(coluna: string): string {
  return `(SELECT a.responsavel_nome FROM lead_atribuicoes a
            WHERE a.organization_id = ${coluna} AND a.encerrada_em IS NULL
            ORDER BY a.atribuida_em DESC LIMIT 1)`;
}

/**
 * Dia local de Brasília a partir de um instante gravado em UTC.
 *
 * O `CASE` é o mesmo de `DIA_BR` em `lib/metricas/operacional.ts` e de
 * `COMPETENCIA_BR` em `lib/metricas/carteira.ts`, e existe pela mesma razão:
 * coluna que já é data civil de dez caracteres não se desloca, senão ela
 * voltaria um dia — e o relatório passaria a contradizer as métricas sobre a
 * mesma empresa. `organizations.cliente_desde` guarda as duas formas.
 */
const DIA_BR = (coluna: string) =>
  `date(${coluna}, CASE WHEN length(${coluna}) > 10 THEN '-3 hours' ELSE '+0 hours' END)`;

function cortar<T>(linhas: T[]): { linhas: T[]; truncado: boolean } {
  if (linhas.length > TETO_LINHAS) return { linhas: linhas.slice(0, TETO_LINHAS), truncado: true };
  return { linhas, truncado: false };
}

function reais(centavos: number): string {
  // O espaço depois de "R$" sai como espaço não separável do `Intl`, e ele
  // atravessa para o CSV e para a comparação de texto como um caractere que
  // ninguém digita. Trocado por espaço comum aqui, uma vez.
  return (centavos / 100)
    .toLocaleString('pt-BR', { style: 'currency', currency: 'BRL', minimumFractionDigits: 2 })
    .replace(new RegExp(String.fromCharCode(160), 'g'), ' ');
}

function inteiro(valor: number): string {
  return valor.toLocaleString('pt-BR');
}

/** Dias cheios entre duas datas `AAAA-MM-DD`, ou `null` se falta alguma. */
function dias(de: string | null, ate: string | null): number | null {
  if (!de || !ate) return null;
  const a = Date.parse(`${de}T00:00:00Z`);
  const b = Date.parse(`${ate}T00:00:00Z`);
  if (Number.isNaN(a) || Number.isNaN(b)) return null;
  return Math.round((b - a) / 86_400_000);
}

/**
 * Vocabulário do banco em palavra de gente: `EM_ATENDIMENTO` vira "Em
 * atendimento". O rótulo oficial, quando existe, vem do catálogo — e é ele que
 * o filtro mostra, então a coluna tem de dizer a mesma coisa que o seletor.
 */
function rotulo(valor: string | null, definicao?: DefinicaoRelatorio): string | null {
  if (valor === null || valor === '') return null;
  const doCatalogo = definicao?.statusDisponiveis.find((o) => o.valor === valor);
  if (doCatalogo) return doCatalogo.rotulo;
  const corrido = valor.replace(/_/g, ' ').toLocaleLowerCase('pt-BR');
  return corrido.charAt(0).toLocaleUpperCase('pt-BR') + corrido.slice(1);
}

/** Média inteira de uma lista, ou `null` quando a lista é vazia. */
function media(valores: number[]): number | null {
  if (valores.length === 0) return null;
  return Math.round(valores.reduce((s, v) => s + v, 0) / valores.length);
}

// ---------------------------------------------------------------------------
// 1. Carteira
// ---------------------------------------------------------------------------

function relatorioCarteira(db: Banco, ctx: Contexto, filtro: FiltroGestao, hoje: string) {
  const definicao = definicaoDoRelatorio('carteira');
  exigirLeituraDeRelatorio(ctx, definicao);

  const r = recorte(filtro, {
    data: DIA_BR('o.cliente_desde'),
    cliente: 'o.id',
    status: 'o.status',
  });

  const brutas = db.query<{
    id: string;
    nome: string;
    cnpj: string | null;
    status: string;
    desde: string | null;
    responsavel: string | null;
    assinaturas: number;
  }>(
    `SELECT o.id,
            COALESCE(o.nome_fantasia, o.razao_social) AS nome,
            o.cnpj,
            o.status,
            ${DIA_BR('o.cliente_desde')} AS desde,
            ${responsavelVigente('o.id')} AS responsavel,
            (SELECT COUNT(*) FROM subscriptions s
              WHERE s.organization_id = o.id AND s.status IN ('ATIVA', 'EM_ATRASO')) AS assinaturas
       FROM organizations o
      WHERE o.excluido_em IS NULL AND o.cliente_desde IS NOT NULL${r.sql}
      ORDER BY o.cliente_desde DESC, nome
      LIMIT ?`,
    [...r.parametros, TETO_LINHAS + 1],
  );

  const { linhas, truncado } = cortar(brutas);
  const ativos = linhas.filter((l) => l.status === 'ATIVO').length;

  return {
    definicao,
    colunas: [
      { rotulo: 'Cliente', alinhamento: 'esquerda' as const },
      { rotulo: 'CNPJ', alinhamento: 'esquerda' as const },
      { rotulo: 'Estado', alinhamento: 'esquerda' as const },
      { rotulo: 'Cliente desde', alinhamento: 'esquerda' as const },
      { rotulo: 'Dias na carteira', alinhamento: 'direita' as const },
      { rotulo: 'Responsável', alinhamento: 'esquerda' as const },
      { rotulo: 'Assinaturas que cobram', alinhamento: 'direita' as const },
    ],
    linhas: linhas.map((l) => [
      texto(l.nome),
      texto(l.cnpj),
      texto(eStatusCliente(l.status) ? rotuloInternoCliente(l.status) : l.status),
      data(l.desde),
      numero(dias(l.desde, hoje)),
      texto(l.responsavel),
      numero(l.assinaturas),
    ]),
    resumo: [
      { rotulo: 'Clientes no recorte', valor: inteiro(linhas.length) },
      {
        rotulo: 'Ativos',
        valor: inteiro(ativos),
        detalhe: 'Dos clientes listados, quantos estão no estado Ativo.',
      },
    ],
    truncado,
  };
}

// ---------------------------------------------------------------------------
// 2. Receita recorrente
// ---------------------------------------------------------------------------

function relatorioReceitaRecorrente(db: Banco, ctx: Contexto, filtro: FiltroGestao) {
  const definicao = definicaoDoRelatorio('receita-recorrente');
  exigirLeituraDeRelatorio(ctx, definicao);

  const r = recorte(filtro, {
    data: 's.inicio_em',
    cliente: 's.organization_id',
    status: 's.status',
  });

  const brutas = db.query<{
    nome: string;
    codigo: string;
    status: string;
    periodicidade: string;
    valor: number;
    inicio: string;
    fim: string | null;
    proxima: string | null;
    responsavel: string | null;
  }>(
    `SELECT COALESCE(o.nome_fantasia, o.razao_social) AS nome,
            s.codigo,
            s.status,
            s.periodicidade,
            s.valor_mensal_centavos AS valor,
            s.inicio_em AS inicio,
            s.fim_em AS fim,
            s.proxima_competencia AS proxima,
            ${responsavelVigente('s.organization_id')} AS responsavel
       FROM subscriptions s
       JOIN organizations o ON o.id = s.organization_id AND o.excluido_em IS NULL
      WHERE 1 = 1${r.sql}
      ORDER BY s.valor_mensal_centavos DESC, nome
      LIMIT ?`,
    [...r.parametros, TETO_LINHAS + 1],
  );

  const { linhas, truncado } = cortar(brutas);
  // Só assinatura que cobra entra no recorrente, pela lista do domínio
  // (`STATUS_ASSINATURA_QUE_COBRA`): pendente e suspensa não geram fatura, e
  // somá-las infla o MRR com dinheiro que ninguém vai receber.
  const mrr = linhas
    .filter((l) => (STATUS_ASSINATURA_QUE_COBRA as readonly string[]).includes(l.status))
    .reduce((s, l) => s + l.valor, 0);

  return {
    definicao,
    colunas: [
      { rotulo: 'Cliente', alinhamento: 'esquerda' as const },
      { rotulo: 'Assinatura', alinhamento: 'esquerda' as const },
      { rotulo: 'Estado', alinhamento: 'esquerda' as const },
      { rotulo: 'Periodicidade', alinhamento: 'esquerda' as const },
      { rotulo: 'Mensalidade', alinhamento: 'direita' as const },
      { rotulo: 'Início', alinhamento: 'esquerda' as const },
      { rotulo: 'Fim programado', alinhamento: 'esquerda' as const },
      { rotulo: 'Próxima competência', alinhamento: 'esquerda' as const },
      { rotulo: 'Responsável', alinhamento: 'esquerda' as const },
    ],
    linhas: linhas.map((l) => [
      texto(l.nome),
      texto(l.codigo),
      texto(rotulo(l.status, definicao)),
      texto(rotulo(l.periodicidade)),
      dinheiro(l.valor),
      data(l.inicio),
      data(l.fim),
      texto(l.proxima),
      texto(l.responsavel),
    ]),
    resumo: [
      { rotulo: 'Assinaturas no recorte', valor: inteiro(linhas.length) },
      {
        rotulo: 'Receita recorrente mensal',
        valor: reais(mrr),
        detalhe:
          'Soma da mensalidade das assinaturas listadas que cobram (ativa e em atraso). As demais não entram.',
      },
    ],
    truncado,
  };
}

// ---------------------------------------------------------------------------
// 3. Implantação
// ---------------------------------------------------------------------------

function relatorioImplantacao(db: Banco, ctx: Contexto, filtro: FiltroGestao, hoje: string) {
  const definicao = definicaoDoRelatorio('implantacao');
  exigirLeituraDeRelatorio(ctx, definicao);

  // Data do período: início quando houver, criação quando a implantação nunca
  // foi iniciada — senão a implantação não iniciada desapareceria de qualquer
  // recorte com data, e ela é justamente a que a gestão procura.
  const DIA_DO_PERIODO = DIA_BR('COALESCE(i.iniciada_em, i.criado_em)');
  const r = recorte(filtro, {
    data: DIA_DO_PERIODO,
    cliente: 'i.organization_id',
    status: 'i.estado',
    responsavel: 'i.responsavel_user_id',
  });

  const brutas = db.query<{
    nome: string;
    estado: string;
    inicio: string | null;
    conclusao: string | null;
    referencia: string;
    responsavel: string | null;
    itens: number;
    pendentes: number;
  }>(
    `SELECT COALESCE(o.nome_fantasia, o.razao_social) AS nome,
            i.estado,
            ${DIA_BR('i.iniciada_em')} AS inicio,
            ${DIA_BR('i.concluida_em')} AS conclusao,
            ${DIA_DO_PERIODO} AS referencia,
            u.nome AS responsavel,
            (SELECT COUNT(*) FROM implantacao_itens it
              WHERE it.implantacao_id = i.id AND it.excluido_em IS NULL) AS itens,
            (SELECT COUNT(*) FROM implantacao_itens it
              WHERE it.implantacao_id = i.id AND it.excluido_em IS NULL
                AND it.concluido_em IS NULL) AS pendentes
       FROM implantacoes i
       JOIN organizations o ON o.id = i.organization_id AND o.excluido_em IS NULL
       LEFT JOIN users u ON u.id = i.responsavel_user_id
      WHERE i.excluido_em IS NULL${r.sql}
      ORDER BY referencia DESC, nome
      LIMIT ?`,
    [...r.parametros, TETO_LINHAS + 1],
  );

  const { linhas, truncado } = cortar(brutas);
  const concluidas = linhas.filter((l) => l.estado === 'CONCLUIDA');
  const duracoesConcluidas = concluidas
    .map((l) => dias(l.inicio, l.conclusao))
    .filter((d): d is number => d !== null);
  const mediaConcluidas = media(duracoesConcluidas);

  return {
    definicao,
    colunas: [
      { rotulo: 'Cliente', alinhamento: 'esquerda' as const },
      { rotulo: 'Estado', alinhamento: 'esquerda' as const },
      { rotulo: 'Início', alinhamento: 'esquerda' as const },
      { rotulo: 'Conclusão', alinhamento: 'esquerda' as const },
      { rotulo: 'Dias', alinhamento: 'direita' as const },
      { rotulo: 'Itens', alinhamento: 'direita' as const },
      { rotulo: 'Itens pendentes', alinhamento: 'direita' as const },
      { rotulo: 'Responsável', alinhamento: 'esquerda' as const },
    ],
    linhas: linhas.map((l) => [
      texto(l.nome),
      texto(rotulo(l.estado, definicao)),
      data(l.inicio),
      data(l.conclusao),
      numero(dias(l.inicio, l.conclusao ?? hoje)),
      numero(l.itens),
      numero(l.pendentes),
      texto(l.responsavel),
    ]),
    resumo: [
      { rotulo: 'Implantações no recorte', valor: inteiro(linhas.length) },
      { rotulo: 'Concluídas', valor: inteiro(concluidas.length) },
      {
        rotulo: 'Dias até concluir, em média',
        valor: mediaConcluidas === null ? 'sem implantação concluída no recorte' : inteiro(mediaConcluidas),
        detalhe:
          'Média só das concluídas que têm data de início. Em andamento não entra: o tempo delas ainda não terminou.',
      },
    ],
    truncado,
  };
}

// ---------------------------------------------------------------------------
// 4. Inadimplência
// ---------------------------------------------------------------------------

/**
 * Atraso em dias com piso de 1, igual a `atrasoDaFatura`
 * (`lib/financeiro/interno/contas-tipos.ts`): fatura que o banco marcou como
 * `VENCIDA` está atrasada mesmo quando a subtração de datas dá zero ou
 * negativo, e dizer "0 dias" aqui faria a tela contradizer o financeiro.
 */
function atrasoEmDias(vencimento: string, hoje: string): number {
  return Math.max(1, dias(vencimento, hoje) ?? 1);
}

function relatorioInadimplencia(db: Banco, ctx: Contexto, filtro: FiltroGestao, hoje: string) {
  const definicao = definicaoDoRelatorio('inadimplencia');
  exigirLeituraDeRelatorio(ctx, definicao);

  const r = recorte(filtro, {
    data: 'f.vencimento_em',
    cliente: 'f.organization_id',
    status: 'f.status',
  });

  // Em aberto e já vencida: rascunho não foi apresentado, e paga, estornada e
  // cancelada não devem nada. O filtro de status restringe dentro disso; ele
  // não traz de volta o que não é dívida.
  //
  // Quem está atrasada é a mesma que `situacaoDaFatura` chama de VENCIDO: a que
  // passou do vencimento, e a que o banco marcou `VENCIDA` por um desvio de
  // relógio da rodada. A segunda vale só para a fatura intocada — fatura com
  // pagamento parcial é PARCIAL, e PARCIAL só atrasa pela data (passo 3 de
  // `situacaoDaFatura` e a regra de `atrasoDaFatura`).
  const brutas = db.query<{
    organizacao: string;
    nome: string;
    numero: string;
    status: string;
    competencia: string;
    vencimento: string;
    total: number;
    pago: number;
    responsavel: string | null;
  }>(
    `SELECT f.organization_id AS organizacao,
            COALESCE(o.nome_fantasia, o.razao_social) AS nome,
            f.numero,
            f.status,
            f.competencia,
            f.vencimento_em AS vencimento,
            f.valor_total_centavos AS total,
            f.valor_pago_centavos AS pago,
            ${responsavelVigente('f.organization_id')} AS responsavel
       FROM invoices f
       JOIN organizations o ON o.id = f.organization_id AND o.excluido_em IS NULL
      WHERE f.status IN ('ABERTA', 'VENCIDA', 'EM_PROCESSAMENTO')
        AND (f.vencimento_em < ?
             OR (f.status = 'VENCIDA' AND f.valor_pago_centavos = 0))
        AND f.valor_total_centavos > f.valor_pago_centavos${r.sql}
      ORDER BY f.vencimento_em, nome
      LIMIT ?`,
    [hoje, ...r.parametros, TETO_LINHAS + 1],
  );

  const { linhas, truncado } = cortar(brutas);
  const saldo = linhas.reduce((s, l) => s + (l.total - l.pago), 0);
  // Devedor é a empresa, e não o nome: duas empresas podem ter a mesma razão
  // social, e contar por nome juntaria as duas num devedor só.
  const clientes = new Set(linhas.map((l) => l.organizacao)).size;
  const atrasos = linhas.map((l) => atrasoEmDias(l.vencimento, hoje));
  const maior = atrasos.length ? Math.max(...atrasos) : null;

  return {
    definicao,
    colunas: [
      { rotulo: 'Cliente', alinhamento: 'esquerda' as const },
      { rotulo: 'Fatura', alinhamento: 'esquerda' as const },
      { rotulo: 'Estado', alinhamento: 'esquerda' as const },
      { rotulo: 'Competência', alinhamento: 'esquerda' as const },
      { rotulo: 'Vencimento', alinhamento: 'esquerda' as const },
      { rotulo: 'Atraso em dias', alinhamento: 'direita' as const },
      { rotulo: 'Valor', alinhamento: 'direita' as const },
      { rotulo: 'Pago', alinhamento: 'direita' as const },
      { rotulo: 'Saldo devedor', alinhamento: 'direita' as const },
      { rotulo: 'Responsável', alinhamento: 'esquerda' as const },
    ],
    linhas: linhas.map((l) => [
      texto(l.nome),
      texto(l.numero),
      texto(rotulo(l.status, definicao)),
      texto(l.competencia),
      data(l.vencimento),
      numero(atrasoEmDias(l.vencimento, hoje)),
      dinheiro(l.total),
      dinheiro(l.pago),
      dinheiro(l.total - l.pago),
      texto(l.responsavel),
    ]),
    resumo: [
      { rotulo: 'Faturas vencidas', valor: inteiro(linhas.length) },
      { rotulo: 'Clientes devedores', valor: inteiro(clientes) },
      {
        rotulo: 'Saldo devedor',
        valor: reais(saldo),
        detalhe: 'Valor da fatura menos o que já entrou, somado nas faturas listadas.',
      },
      {
        rotulo: 'Maior atraso',
        valor: maior === null ? 'nenhuma fatura vencida no recorte' : `${inteiro(maior)} dias`,
      },
    ],
    truncado,
  };
}

// ---------------------------------------------------------------------------
// 5. Churn
// ---------------------------------------------------------------------------

function relatorioChurn(db: Banco, ctx: Contexto, filtro: FiltroGestao) {
  const definicao = definicaoDoRelatorio('churn');
  exigirLeituraDeRelatorio(ctx, definicao);

  // A saída vem da transição para ENCERRADO, e não de `organizations.status`:
  // a coluna guarda só o estado de hoje, e quem encerrou em março e voltou em
  // agosto tem uma saída em março que a coluna perdeu (mesmo critério de
  // `lib/metricas/carteira.ts`).
  const DIA_DO_PERIODO = DIA_BR('t.ocorrido_em');
  const r = recorte(filtro, { data: DIA_DO_PERIODO, cliente: 't.organization_id' });

  const brutas = db.query<{
    organizacao: string;
    nome: string;
    encerrado: string;
    desde: string | null;
    motivo: string | null;
    ator: string | null;
    responsavel: string | null;
    mensalidade: number;
  }>(
    `SELECT t.organization_id AS organizacao,
            COALESCE(o.nome_fantasia, o.razao_social) AS nome,
            ${DIA_DO_PERIODO} AS encerrado,
            ${DIA_BR('o.cliente_desde')} AS desde,
            t.motivo,
            t.ator_nome AS ator,
            ${responsavelVigente('t.organization_id')} AS responsavel,
            (SELECT COALESCE(SUM(s.valor_mensal_centavos), 0) FROM subscriptions s
              WHERE s.organization_id = t.organization_id
                AND s.status IN ('CANCELADA', 'ENCERRADA')) AS mensalidade
       FROM organization_status_transicoes t
       JOIN organizations o ON o.id = t.organization_id AND o.excluido_em IS NULL
      WHERE t.para = 'ENCERRADO'${r.sql}
      ORDER BY t.ocorrido_em DESC, nome
      LIMIT ?`,
    [...r.parametros, TETO_LINHAS + 1],
  );

  const { linhas, truncado } = cortar(brutas);
  const vidas = linhas
    .map((l) => dias(l.desde, l.encerrado))
    .filter((d): d is number => d !== null && d >= 0);
  const mediaVida = media(vidas);
  // A mensalidade é da empresa, e a mesma empresa pode ter encerrado duas vezes
  // no recorte (encerrou, voltou, encerrou). Somar por linha contaria o mesmo
  // dinheiro duas vezes; a soma é por empresa.
  const porEmpresa = new Map<string, number>();
  for (const l of linhas) porEmpresa.set(l.organizacao, l.mensalidade);
  const perdida = [...porEmpresa.values()].reduce((s, v) => s + v, 0);

  return {
    definicao,
    colunas: [
      { rotulo: 'Cliente', alinhamento: 'esquerda' as const },
      { rotulo: 'Encerrado em', alinhamento: 'esquerda' as const },
      { rotulo: 'Cliente desde', alinhamento: 'esquerda' as const },
      { rotulo: 'Dias de vida', alinhamento: 'direita' as const },
      { rotulo: 'Mensalidade encerrada', alinhamento: 'direita' as const },
      { rotulo: 'Motivo', alinhamento: 'esquerda' as const },
      { rotulo: 'Quem encerrou', alinhamento: 'esquerda' as const },
      { rotulo: 'Responsável', alinhamento: 'esquerda' as const },
    ],
    linhas: linhas.map((l) => [
      texto(l.nome),
      data(l.encerrado),
      data(l.desde),
      numero(dias(l.desde, l.encerrado)),
      dinheiro(l.mensalidade),
      texto(l.motivo),
      texto(l.ator),
      texto(l.responsavel),
    ]),
    resumo: [
      { rotulo: 'Encerramentos no recorte', valor: inteiro(linhas.length) },
      {
        rotulo: 'Mensalidade que saiu',
        valor: reais(perdida),
        detalhe:
          'Soma das assinaturas canceladas ou encerradas desses clientes, uma vez por cliente. Não é projeção: é o que estava contratado.',
      },
      {
        rotulo: 'Dias de vida, em média',
        valor: mediaVida === null ? 'sem data de promoção nos encerrados' : inteiro(mediaVida),
        detalhe: 'Da promoção a cliente até o encerramento, só nos que têm as duas datas.',
      },
    ],
    truncado,
  };
}

// ---------------------------------------------------------------------------
// 6. Chamados
// ---------------------------------------------------------------------------

function relatorioChamados(db: Banco, ctx: Contexto, filtro: FiltroGestao) {
  const definicao = definicaoDoRelatorio('chamados');
  exigirLeituraDeRelatorio(ctx, definicao);

  const DIA_DO_PERIODO = DIA_BR('t.aberto_em');
  const r = recorte(filtro, {
    data: DIA_DO_PERIODO,
    cliente: 't.organization_id',
    status: 't.status',
    responsavel: 't.responsavel_user_id',
  });

  const brutas = db.query<{
    nome: string;
    codigo: string;
    categoria: string;
    prioridade: string | null;
    status: string;
    abertura: string;
    horasResposta: number | null;
    horasFechamento: number | null;
    responsavel: string | null;
  }>(
    `SELECT COALESCE(o.nome_fantasia, o.razao_social) AS nome,
            t.codigo,
            t.categoria,
            t.prioridade,
            t.status,
            ${DIA_DO_PERIODO} AS abertura,
            CASE WHEN t.primeira_resposta_em IS NULL THEN NULL
                 ELSE CAST(ROUND((julianday(t.primeira_resposta_em) - julianday(t.aberto_em)) * 24) AS INTEGER)
            END AS horasResposta,
            CASE WHEN t.fechado_em IS NULL THEN NULL
                 ELSE CAST(ROUND((julianday(t.fechado_em) - julianday(t.aberto_em)) * 24) AS INTEGER)
            END AS horasFechamento,
            u.nome AS responsavel
       FROM tickets t
       JOIN organizations o ON o.id = t.organization_id AND o.excluido_em IS NULL
       LEFT JOIN users u ON u.id = t.responsavel_user_id
      WHERE 1 = 1${r.sql}
      ORDER BY t.aberto_em DESC, t.codigo
      LIMIT ?`,
    [...r.parametros, TETO_LINHAS + 1],
  );

  const { linhas, truncado } = cortar(brutas);
  const abertos = linhas.filter((l) => !['RESOLVIDO', 'FECHADO'].includes(l.status)).length;
  const semResposta = linhas.filter((l) => l.horasResposta === null).length;
  const mediaResposta = media(
    linhas.map((l) => l.horasResposta).filter((h): h is number => h !== null),
  );

  return {
    definicao,
    colunas: [
      { rotulo: 'Cliente', alinhamento: 'esquerda' as const },
      { rotulo: 'Protocolo', alinhamento: 'esquerda' as const },
      { rotulo: 'Categoria', alinhamento: 'esquerda' as const },
      { rotulo: 'Prioridade', alinhamento: 'esquerda' as const },
      { rotulo: 'Estado', alinhamento: 'esquerda' as const },
      { rotulo: 'Aberto em', alinhamento: 'esquerda' as const },
      { rotulo: 'Horas até responder', alinhamento: 'direita' as const },
      { rotulo: 'Horas até fechar', alinhamento: 'direita' as const },
      { rotulo: 'Responsável', alinhamento: 'esquerda' as const },
    ],
    linhas: linhas.map((l) => [
      texto(l.nome),
      texto(l.codigo),
      texto(rotulo(l.categoria)),
      texto(rotulo(l.prioridade)),
      texto(rotulo(l.status, definicao)),
      data(l.abertura),
      numero(l.horasResposta),
      numero(l.horasFechamento),
      texto(l.responsavel),
    ]),
    resumo: [
      { rotulo: 'Chamados no recorte', valor: inteiro(linhas.length) },
      { rotulo: 'Em aberto', valor: inteiro(abertos) },
      {
        rotulo: 'Sem primeira resposta',
        valor: inteiro(semResposta),
        detalhe: 'Primeira resposta ao cliente. Comentário interno não conta.',
      },
      {
        rotulo: 'Horas até a primeira resposta, em média',
        valor: mediaResposta === null ? 'nenhum chamado respondido no recorte' : inteiro(mediaResposta),
      },
    ],
    truncado,
  };
}

// ---------------------------------------------------------------------------
// 7. Infraestrutura
// ---------------------------------------------------------------------------

function relatorioInfraestrutura(db: Banco, ctx: Contexto, filtro: FiltroGestao) {
  const definicao = definicaoDoRelatorio('infraestrutura');
  exigirLeituraDeRelatorio(ctx, definicao);

  const DIA_DO_PERIODO = DIA_BR('e.criado_em');
  const r = recorte(filtro, {
    data: DIA_DO_PERIODO,
    cliente: 'e.organization_id',
    status: 'e.status',
    responsavel: 'e.responsavel_user_id',
  });

  const brutas = db.query<{
    nome: string;
    ambiente: string;
    tipo: string;
    status: string;
    provedor: string | null;
    regiao: string | null;
    versao: string | null;
    criado: string;
    recursos: number;
    custo: number | null;
    responsavel: string | null;
  }>(
    `SELECT COALESCE(o.nome_fantasia, o.razao_social) AS nome,
            e.nome AS ambiente,
            e.tipo,
            e.status,
            e.provedor,
            e.regiao,
            e.versao_sistema AS versao,
            ${DIA_DO_PERIODO} AS criado,
            (SELECT COUNT(*) FROM resources r2
              WHERE r2.environment_id = e.id AND r2.excluido_em IS NULL) AS recursos,
            (SELECT SUM(r3.custo_mensal_centavos) FROM resources r3
              WHERE r3.environment_id = e.id AND r3.excluido_em IS NULL) AS custo,
            COALESCE(u.nome, e.responsavel_nome) AS responsavel
       FROM environments e
       JOIN organizations o ON o.id = e.organization_id AND o.excluido_em IS NULL
       LEFT JOIN users u ON u.id = e.responsavel_user_id
      WHERE e.excluido_em IS NULL${r.sql}
      ORDER BY nome, e.nome
      LIMIT ?`,
    [...r.parametros, TETO_LINHAS + 1],
  );

  const { linhas, truncado } = cortar(brutas);
  const indisponiveis = linhas.filter((l) => l.status === 'INDISPONIVEL').length;
  const comCusto = linhas.filter((l) => l.custo !== null);
  const custo = comCusto.reduce((s, l) => s + (l.custo ?? 0), 0);

  return {
    definicao,
    colunas: [
      { rotulo: 'Cliente', alinhamento: 'esquerda' as const },
      { rotulo: 'Ambiente', alinhamento: 'esquerda' as const },
      { rotulo: 'Tipo', alinhamento: 'esquerda' as const },
      { rotulo: 'Estado', alinhamento: 'esquerda' as const },
      { rotulo: 'Provedor', alinhamento: 'esquerda' as const },
      { rotulo: 'Região', alinhamento: 'esquerda' as const },
      { rotulo: 'Versão', alinhamento: 'esquerda' as const },
      { rotulo: 'Criado em', alinhamento: 'esquerda' as const },
      { rotulo: 'Recursos', alinhamento: 'direita' as const },
      { rotulo: 'Custo mensal', alinhamento: 'direita' as const },
      { rotulo: 'Responsável', alinhamento: 'esquerda' as const },
    ],
    linhas: linhas.map((l) => [
      texto(l.nome),
      texto(l.ambiente),
      texto(rotulo(l.tipo)),
      texto(rotulo(l.status, definicao)),
      texto(l.provedor),
      texto(l.regiao),
      texto(l.versao),
      data(l.criado),
      numero(l.recursos),
      dinheiro(l.custo),
      texto(l.responsavel),
    ]),
    resumo: [
      { rotulo: 'Ambientes no recorte', valor: inteiro(linhas.length) },
      { rotulo: 'Indisponíveis', valor: inteiro(indisponiveis) },
      {
        rotulo: 'Custo mensal somado',
        valor: reais(custo),
        detalhe:
          comCusto.length === linhas.length
            ? 'Soma do custo mensal dos recursos dos ambientes listados.'
            : `Soma só dos ${comCusto.length} de ${linhas.length} ambientes que têm custo informado; nos outros o custo não foi registrado.`,
      },
    ],
    truncado,
  };
}

// ---------------------------------------------------------------------------
// 8. Rentabilidade por cliente
// ---------------------------------------------------------------------------

function relatorioRentabilidade(db: Banco, ctx: Contexto, filtro: FiltroGestao) {
  const definicao = definicaoDoRelatorio('rentabilidade');
  exigirLeituraDeRelatorio(ctx, definicao);

  // Receita faturada: o que foi apresentado ao cliente e não foi cancelado nem
  // estornado, na competência dentro do período. Rascunho não conta — não foi
  // cobrado de ninguém. O custo é o mensal corrente da infraestrutura, e por
  // isso a margem é "receita do período contra o custo de hoje": a tela diz
  // isso em palavras, para ninguém ler como resultado contábil.
  const partes: string[] = [];
  const parametros: (string | number)[] = [];
  if (filtro.cliente) {
    partes.push('o.id = ?');
    parametros.push(filtro.cliente);
  }
  if (filtro.status) {
    partes.push('o.status = ?');
    parametros.push(filtro.status);
  }
  if (filtro.responsavel) {
    partes.push(`o.id IN (SELECT organization_id FROM lead_atribuicoes
                   WHERE encerrada_em IS NULL AND responsavel_user_id = ?)`);
    parametros.push(filtro.responsavel);
  }
  const onde = partes.length ? ` AND ${partes.join(' AND ')}` : '';

  // O período recorta a competência das faturas (AAAA-MM), e não a lista de
  // clientes: cliente sem fatura no período aparece com receita zero, porque
  // "não faturou nada neste mês" é a resposta que a gestão procura.
  const de = filtro.de ? filtro.de.slice(0, 7) : null;
  const ate = filtro.ate ? filtro.ate.slice(0, 7) : null;

  const brutas = db.query<{
    id: string;
    nome: string;
    status: string;
    receita: number;
    faturas: number;
    custo: number | null;
    responsavel: string | null;
  }>(
    `SELECT o.id,
            COALESCE(o.nome_fantasia, o.razao_social) AS nome,
            o.status,
            (SELECT COALESCE(SUM(f.valor_total_centavos), 0) FROM invoices f
              WHERE f.organization_id = o.id
                AND f.status IN ('ABERTA', 'EM_PROCESSAMENTO', 'PAGA', 'VENCIDA')
                AND (? IS NULL OR f.competencia >= ?)
                AND (? IS NULL OR f.competencia <= ?)) AS receita,
            (SELECT COUNT(*) FROM invoices f WHERE f.organization_id = o.id
                AND f.status IN ('ABERTA', 'EM_PROCESSAMENTO', 'PAGA', 'VENCIDA')
                AND (? IS NULL OR f.competencia >= ?)
                AND (? IS NULL OR f.competencia <= ?)) AS faturas,
            (SELECT SUM(r.custo_mensal_centavos) FROM resources r
              WHERE r.organization_id = o.id AND r.excluido_em IS NULL
                AND EXISTS (SELECT 1 FROM environments e2
                             WHERE e2.id = r.environment_id
                               AND e2.excluido_em IS NULL)) AS custo,
            ${responsavelVigente('o.id')} AS responsavel
       FROM organizations o
      WHERE o.excluido_em IS NULL AND o.cliente_desde IS NOT NULL${onde}
      ORDER BY receita DESC, nome
      LIMIT ?`,
    [de, de, ate, ate, de, de, ate, ate, ...parametros, TETO_LINHAS + 1],
  );

  const { linhas, truncado } = cortar(brutas);
  const receita = linhas.reduce((s, l) => s + l.receita, 0);
  // Custo desconhecido não vira zero no resumo, pela mesma razão da célula da
  // linha: somar nulo como zero diria "margem cheia" de um cliente cujo custo
  // ninguém registrou, e a tela mostraria margem ao lado de linhas com "—". O
  // resumo soma só quem tem custo conhecido, e o rodapé declara quantos são.
  const comCusto = linhas.filter((l) => l.custo !== null);
  const custo = comCusto.reduce((s, l) => s + (l.custo ?? 0), 0);
  const receitaDeQuemTemCusto = comCusto.reduce((s, l) => s + l.receita, 0);
  const parcial = comCusto.length < linhas.length;
  const ressalva = `Só dos ${comCusto.length} de ${linhas.length} clientes com custo de infraestrutura registrado; nos outros o custo não foi informado.`;

  return {
    definicao,
    colunas: [
      { rotulo: 'Cliente', alinhamento: 'esquerda' as const },
      { rotulo: 'Estado', alinhamento: 'esquerda' as const },
      { rotulo: 'Faturas', alinhamento: 'direita' as const },
      { rotulo: 'Receita faturada', alinhamento: 'direita' as const },
      { rotulo: 'Custo mensal de infraestrutura', alinhamento: 'direita' as const },
      { rotulo: 'Margem', alinhamento: 'direita' as const },
      { rotulo: 'Responsável', alinhamento: 'esquerda' as const },
    ],
    linhas: linhas.map((l) => [
      texto(l.nome),
      texto(eStatusCliente(l.status) ? rotuloInternoCliente(l.status) : l.status),
      numero(l.faturas),
      dinheiro(l.receita),
      dinheiro(l.custo),
      // Margem só existe quando o custo é conhecido. Tratar custo ausente como
      // zero diria "margem cheia" de um cliente cujo custo ninguém registrou.
      dinheiro(l.custo === null ? null : l.receita - l.custo),
      texto(l.responsavel),
    ]),
    resumo: [
      { rotulo: 'Clientes no recorte', valor: inteiro(linhas.length) },
      {
        rotulo: 'Receita faturada',
        valor: reais(receita),
        detalhe:
          'Faturas apresentadas ao cliente (aberta, em processamento, paga ou vencida) com competência no período. Rascunho, cancelada e estornada não entram.',
      },
      {
        rotulo: 'Custo mensal de infraestrutura',
        valor: reais(custo),
        detalhe: parcial
          ? `Custo corrente dos recursos, não o custo do período. ${ressalva}`
          : 'Custo corrente dos recursos, não o custo do período.',
      },
      {
        rotulo: 'Margem',
        valor: comCusto.length === 0 ? 'nenhum cliente com custo registrado' : reais(receitaDeQuemTemCusto - custo),
        detalhe: parcial
          ? `Receita do período menos o custo mensal de hoje, grandezas de prazo diferente. ${ressalva} Por isso a receita desta conta é menor que a receita faturada acima.`
          : 'Receita do período menos o custo mensal de hoje. Comparação de grandezas de prazo diferente.',
      },
    ],
    truncado,
  };
}

// ---------------------------------------------------------------------------
// Despachante
// ---------------------------------------------------------------------------

/**
 * Monta o relatório que o filtro pede. Cada função tem a guarda própria; este
 * despachante não é a guarda de ninguém.
 */
export function montarRelatorio(
  db: Banco,
  ctx: Contexto,
  filtro: FiltroGestao,
  referencia: Date,
): RelatorioMontado {
  const hoje = dataDoDia(referencia);

  const bruto = (() => {
    switch (filtro.relatorio) {
      case 'carteira':
        return relatorioCarteira(db, ctx, filtro, hoje);
      case 'receita-recorrente':
        return relatorioReceitaRecorrente(db, ctx, filtro);
      case 'implantacao':
        return relatorioImplantacao(db, ctx, filtro, hoje);
      case 'inadimplencia':
        return relatorioInadimplencia(db, ctx, filtro, hoje);
      case 'churn':
        return relatorioChurn(db, ctx, filtro);
      case 'chamados':
        return relatorioChamados(db, ctx, filtro);
      case 'infraestrutura':
        return relatorioInfraestrutura(db, ctx, filtro);
      case 'rentabilidade':
        return relatorioRentabilidade(db, ctx, filtro);
    }
  })();

  return {
    definicao: bruto.definicao,
    filtro,
    colunas: bruto.colunas,
    linhas: bruto.linhas,
    resumo: bruto.resumo,
    truncado: bruto.truncado,
    referencia: hoje,
  };
}

// ---------------------------------------------------------------------------
// Opções dos filtros
// ---------------------------------------------------------------------------

export type OpcaoCliente = { id: string; nome: string };
export type OpcaoResponsavel = { id: string; nome: string };

/**
 * Clientes que o filtro oferece: empresas promovidas e não excluídas. Guarda
 * própria, porque a lista é a carteira da Flex por outro nome.
 */
export function clientesDoFiltro(db: Banco, ctx: Contexto): OpcaoCliente[] {
  exigirEscopo(ctx, 'FLEX');
  exigirPermissao(ctx, 'relatorio.ler');
  exigirPermissao(ctx, 'cliente.ler');

  return db.query<OpcaoCliente>(
    `SELECT id, COALESCE(nome_fantasia, razao_social) AS nome
       FROM organizations
      WHERE excluido_em IS NULL AND cliente_desde IS NOT NULL
      ORDER BY nome
      LIMIT 1000`,
  );
}

/**
 * Responsáveis que o filtro oferece: quem é responsável comercial vigente de
 * alguma empresa, ou responde por implantação, chamado ou ambiente.
 */
export function responsaveisDoFiltro(db: Banco, ctx: Contexto): OpcaoResponsavel[] {
  exigirEscopo(ctx, 'FLEX');
  exigirPermissao(ctx, 'relatorio.ler');

  return db.query<OpcaoResponsavel>(
    `SELECT u.id, u.nome
       FROM users u
      WHERE u.excluido_em IS NULL
        AND (u.id IN (SELECT responsavel_user_id FROM lead_atribuicoes
                       WHERE encerrada_em IS NULL AND responsavel_user_id IS NOT NULL)
          OR u.id IN (SELECT responsavel_user_id FROM implantacoes
                       WHERE responsavel_user_id IS NOT NULL)
          OR u.id IN (SELECT responsavel_user_id FROM tickets
                       WHERE responsavel_user_id IS NOT NULL)
          OR u.id IN (SELECT responsavel_user_id FROM environments
                       WHERE responsavel_user_id IS NOT NULL))
      ORDER BY u.nome
      LIMIT 500`,
  );
}
