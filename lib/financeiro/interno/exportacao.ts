/**
 * Exportação do financeiro interno em CSV e XLSX (tarefa 5.13, seção 6.5).
 *
 * ---------------------------------------------------------------------------
 * A regra que atravessa o módulo: a exportação não é uma porta de fuga
 * ---------------------------------------------------------------------------
 * Exportar é ler. Então cada fonte **chama a mesma função de leitura da tela**
 * — `contasAReceber`, `faturasDoRelatorio`, `previsaoDeRecebimento` — com o
 * mesmo filtro, e cada uma dessas funções tem a sua guarda e o seu recorte por
 * empresa (D-250 e D-252). Nenhuma consulta nova é escrita aqui: se houvesse
 * uma, ela seria o caminho por onde o isolamento vazaria, porque seria a única
 * cujo `WHERE` ninguém mais confere.
 *
 * Em cima disso vem `relatorio.exportar`. Quem só tem `relatorio.ler` vê e não
 * leva: a tela abre e o controle de exportação não existe para essa pessoa,
 * e a rota recusa mesmo com a URL na mão.
 *
 * ---------------------------------------------------------------------------
 * O que a planilha não leva
 * ---------------------------------------------------------------------------
 * Razão social e CNPJ do **cliente** (a empresa pagadora) são o que um
 * relatório financeiro precisa para ser conferido contra a contabilidade.
 * Nada de representante, nada de CPF, nada de e-mail de pessoa, e nenhuma
 * coluna de cartão — nem bandeira, nem últimos dígitos: fatura e pagamento é
 * o assunto aqui, e o meio de pagamento já aparece como `CARTAO` sem precisar
 * dizer qual.
 *
 * A exportação é registrada na auditoria com quem levou, o quê e com que
 * filtro. Planilha que sai do sistema vira arquivo em computador alheio: o
 * mínimo é saber que saiu.
 */
import type { Banco } from '../../db/driver.ts';
import type { Contexto } from '../../tenant/contexto.ts';
import { registrarEvento, type Ator, type Origem } from '../../auditoria.ts';
import { exigirPermissao } from '../../auth/rbac.ts';
import type { ChavePermissao } from '../../auth/permissoes.ts';
import { dataDoDia } from '../../dominio/formato.ts';
import { formatarCompetencia, ROTULO_TIPO_RECEITA } from '../../dominio/financeiro.ts';
import {
  ROTULO_SITUACAO_COBRANCA,
  ROTULO_RECORRENCIA_COBRANCA,
} from './contas-tipos.ts';
import { ROTULO_BASE_PERIODO } from './relatorios-tipos.ts';
import {
  contasAReceber,
  exigirLeituraFinanceira,
  TETO_LINHAS,
  type FiltroContas,
  type LinhaContas,
} from './contas-a-receber.ts';
import {
  exigirExportacaoDeRelatorio,
  faturasDoRelatorio,
  previsaoDeRecebimento,
  relatorioFinanceiro,
  type FaturaDoRelatorio,
  type FiltroRelatorio,
} from './relatorios.ts';
import {
  data,
  dinheiro,
  gerarCsv,
  gerarXlsx,
  numero,
  reaisComVirgula,
  texto,
  SEPARADOR_CSV,
  TIPO_MIME_CSV,
  TIPO_MIME_XLSX,
  type Celula,
  type Tabela,
} from './planilha.ts';

export const PERMISSAO_EXPORTACAO: ChavePermissao = 'relatorio.exportar';

/** Rota que entrega o arquivo. */
export const ROTA_EXPORTACAO = '/admin/financeiro/exportar';

/** Ação da trilha. Uma só para as quatro fontes; o detalhe diz qual foi. */
export const ACAO_EXPORTACAO = 'financeiro.exportado';

/** Entidade da trilha: a exportação, não a fatura. */
export const ENTIDADE_EXPORTACAO = 'exportacao_financeira';

// ---------------------------------------------------------------------------
// Fontes e formatos
// ---------------------------------------------------------------------------

export const FORMATOS = ['csv', 'xlsx'] as const;
export type Formato = (typeof FORMATOS)[number];

export function eFormato(valor: string): valor is Formato {
  return (FORMATOS as readonly string[]).includes(valor);
}

export const FONTES = ['contas', 'faturas', 'previsao', 'inadimplencia'] as const;
export type Fonte = (typeof FONTES)[number];

export function eFonte(valor: string): valor is Fonte {
  return (FONTES as readonly string[]).includes(valor);
}

/**
 * O que cada fonte é, em uma linha — e é este texto que a tela mostra ao lado
 * do botão. Rótulo de exportação que não diz o que vem dentro faz a pessoa
 * baixar quatro arquivos para descobrir.
 */
export const DESCRICAO_FONTE: Record<Fonte, { rotulo: string; detalhe: string }> = {
  contas: {
    rotulo: 'Contas a receber',
    detalhe: 'Uma linha por fatura do recorte, com o que foi cobrado, o que entrou e o saldo.',
  },
  faturas: {
    rotulo: 'Faturas do relatório',
    detalhe: 'O detalhe por trás dos totais do relatório, uma linha por fatura.',
  },
  previsao: {
    rotulo: 'Previsão de recebimento',
    detalhe: 'Por competência, o que está faturado a vencer e o que é projeção de assinatura.',
  },
  inadimplencia: {
    rotulo: 'Inadimplência',
    detalhe: 'Faturas vencidas com saldo, por cliente e por idade do atraso.',
  },
};

/** As fontes que saem da tela de contas a receber, e as que saem do relatório. */
export const FONTES_DE_CONTAS: readonly Fonte[] = ['contas'];
export const FONTES_DE_RELATORIO: readonly Fonte[] = ['faturas', 'previsao', 'inadimplencia'];

// ---------------------------------------------------------------------------
// Avisos de volta
// ---------------------------------------------------------------------------

/**
 * O que a tela diz quando a rota recusa. Dois motivos, dois textos, e nenhum
 * deles expõe SQL, nome de permissão interna ou caminho de arquivo.
 */
export const MENSAGEM_AVISO_EXPORTACAO: Record<string, string> = {
  exportacao_invalida:
    'O link de exportação não diz qual relatório nem em que formato. Use os botões de exportar ' +
    'desta tela.',
  exportacao_sem_permissao:
    'O seu perfil vê os números nesta tela, mas não pode levá-los para fora. Para exportar, peça ' +
    'a permissão de exportar relatórios a um administrador master.',
};

/**
 * Lê o `?aviso=` da URL e devolve o texto, ou `null`.
 *
 * Valor desconhecido devolve `null` em vez de uma frase genérica: aviso é
 * resposta a uma ação, e inventar um para parâmetro inventado faria a tela
 * acusar uma recusa que não houve.
 */
export function avisoDeExportacao(bruto: string | string[] | undefined): string | null {
  const valor = Array.isArray(bruto) ? bruto[0] : bruto;
  if (typeof valor !== 'string' || valor === '') return null;
  // `Object.hasOwn` antes do índice: o objeto literal alcança a cadeia de
  // protótipos, e `?aviso=__proto__` devolveria objeto onde o tipo promete
  // string — que o React recusa como filho, derrubando o render da tela.
  // Achado da revisão da 7.9, corrigido aqui e lá.
  if (!Object.hasOwn(MENSAGEM_AVISO_EXPORTACAO, valor)) return null;
  return MENSAGEM_AVISO_EXPORTACAO[valor] ?? null;
}

// ---------------------------------------------------------------------------
// Nome do arquivo
// ---------------------------------------------------------------------------

const PREFIXO: Record<Fonte, string> = {
  contas: 'contas-a-receber',
  faturas: 'faturas',
  previsao: 'previsao-de-recebimento',
  inadimplencia: 'inadimplencia',
};

/**
 * `contas-a-receber-2026-11-25.csv`. Só ASCII e sem espaço: o nome atravessa
 * `content-disposition`, sistema de arquivos e anexo de e-mail.
 */
export function nomeDoArquivo(fonte: Fonte, formato: Formato, hoje: string): string {
  return `${PREFIXO[fonte]}-${hoje}.${formato}`;
}

// ---------------------------------------------------------------------------
// Notas de contexto
// ---------------------------------------------------------------------------

const SEM_RECORTE = 'Recorte: nenhum filtro — a carteira inteira.';

function notaDeCodificacao(formato: Formato): string[] {
  if (formato !== 'csv') return [];
  return [
    `Arquivo CSV em UTF-8 com BOM, separador "${SEPARADOR_CSV}" e fim de linha CRLF. ` +
      'Valor em reais com vírgula decimal.',
  ];
}

function notasDeContas(filtro: FiltroContas, pagina: { total: number; truncada: boolean }): string[] {
  const partes: string[] = [];
  if (filtro.cliente) partes.push('cliente escolhido');
  if (filtro.competencia) partes.push(`competência ${formatarCompetencia(filtro.competencia)}`);
  if (filtro.situacao) partes.push(`situação ${ROTULO_SITUACAO_COBRANCA[filtro.situacao]}`);
  if (filtro.tipoReceita) partes.push(`tipo de receita ${ROTULO_TIPO_RECEITA[filtro.tipoReceita]}`);
  if (filtro.recorrencia) {
    partes.push(`cobrança ${ROTULO_RECORRENCIA_COBRANCA[filtro.recorrencia]}`);
  }
  if (filtro.busca) partes.push(`busca "${filtro.busca}"`);

  const notas = [
    partes.length === 0 ? SEM_RECORTE : `Recorte: ${partes.join('; ')}.`,
    `${pagina.total} ${pagina.total === 1 ? 'fatura' : 'faturas'} no recorte.`,
  ];
  if (pagina.truncada) {
    notas.push(
      `ATENÇÃO: o recorte passou de ${TETO_LINHAS} faturas e foi cortado. Os totais desta ` +
        'planilha não são os do conjunto inteiro — estreite o recorte e exporte de novo.',
    );
  }
  return notas;
}

function notasDeRelatorio(filtro: FiltroRelatorio, hoje: string, truncada: boolean): string[] {
  const partes: string[] = [`base ${ROTULO_BASE_PERIODO[filtro.base].toLowerCase()}`];
  if (filtro.de) partes.push(`de ${formatarCompetencia(filtro.de)}`);
  if (filtro.ate) partes.push(`até ${formatarCompetencia(filtro.ate)}`);
  if (filtro.cliente) partes.push('cliente escolhido');
  if (filtro.tipoReceita) partes.push(`tipo de receita ${ROTULO_TIPO_RECEITA[filtro.tipoReceita]}`);
  if (filtro.situacao) partes.push(`situação ${ROTULO_SITUACAO_COBRANCA[filtro.situacao]}`);
  if (filtro.busca) partes.push(`busca "${filtro.busca}"`);

  const notas = [
    `Recorte: ${partes.join('; ')}.`,
    `Dia de referência para vencimento e atraso: ${hoje}.`,
  ];
  if (truncada) {
    notas.push(
      'ATENÇÃO: o recorte bateu no teto de faturas e foi cortado. Os números desta planilha ' +
        'não são os do conjunto inteiro — estreite o recorte e exporte de novo.',
    );
  }
  return notas;
}

// ---------------------------------------------------------------------------
// As tabelas
// ---------------------------------------------------------------------------

const COLUNAS_CONTAS = [
  'Fatura',
  'Cliente',
  'CNPJ',
  'Competência',
  'Vencimento',
  'Situação',
  'Cobrança',
  'Cobrado (R$)',
  'Recebido (R$)',
  'Saldo (R$)',
  'Dias de atraso',
  'Composição por tipo de receita',
];

/** A composição da fatura em uma célula: `Mensalidade: 1200,00 | Setup: 500,00`. */
function composicao(linha: LinhaContas): string {
  return linha.receitaPorTipo
    .map((item) => `${item.rotulo}: ${reaisComVirgula(item.totalCentavos)}`)
    .join(' | ');
}

function linhaDeContas(linha: LinhaContas): Celula[] {
  return [
    texto(linha.numero),
    texto(linha.cliente),
    texto(linha.clienteCnpjFormatado),
    data(linha.competencia),
    data(linha.vencimentoEm),
    texto(ROTULO_SITUACAO_COBRANCA[linha.situacao]),
    texto(ROTULO_RECORRENCIA_COBRANCA[linha.recorrencia]),
    dinheiro(linha.totalCentavos),
    dinheiro(linha.recebidoCentavos),
    dinheiro(linha.saldoCentavos),
    numero(linha.atrasada ? linha.diasDeAtraso : 0),
    texto(composicao(linha)),
  ];
}

const COLUNAS_FATURAS = [
  'Fatura',
  'Cliente',
  'CNPJ',
  'Período',
  'Competência',
  'Vencimento',
  'Situação',
  'Cobrança',
  'Cobrado (R$)',
  'Recebido (R$)',
  'Saldo (R$)',
  'Dias de atraso',
];

function linhaDeFatura(f: FaturaDoRelatorio): Celula[] {
  return [
    texto(f.numero),
    texto(f.cliente),
    texto(f.clienteCnpjFormatado),
    data(f.periodo),
    data(f.competencia),
    data(f.vencimentoEm),
    texto(ROTULO_SITUACAO_COBRANCA[f.situacao]),
    texto(f.recorrente ? 'Recorrente' : 'Avulsa'),
    dinheiro(f.totalCentavos),
    dinheiro(f.recebidoCentavos),
    dinheiro(f.saldoCentavos),
    numero(f.atrasada ? f.diasDeAtraso : 0),
  ];
}

// ---------------------------------------------------------------------------
// A exportação
// ---------------------------------------------------------------------------

export type Exportacao = {
  nomeArquivo: string;
  tipoMime: string;
  bytes: Buffer;
  /** Linhas de dado, sem contar cabeçalho e notas. Vai para a trilha. */
  linhas: number;
  /** O recorte foi cortado por teto. Vai para a trilha e para a planilha. */
  truncada: boolean;
};

export type PedidoDeExportacao = {
  fonte: Fonte;
  formato: Formato;
  /** O filtro da tela de contas a receber. Usado pela fonte `contas`. */
  filtroContas: FiltroContas;
  /** O filtro da tela de relatórios. Usado pelas outras três fontes. */
  filtroRelatorio: FiltroRelatorio;
};

export type ContextoDeAuditoria = { ator: Ator; origem: Origem };

/**
 * Monta a tabela da fonte pedida.
 *
 * Cada ramo delega a leitura à função da tela, que carrega a própria guarda —
 * e a permissão de exportar é conferida **antes**, em `exportar`, de modo que
 * nenhum ramo possa esquecê-la.
 */
function montarTabela(
  db: Banco,
  ctx: Contexto,
  pedido: PedidoDeExportacao,
  agora: Date,
): { tabela: Tabela; truncada: boolean } {
  const notaFormato = notaDeCodificacao(pedido.formato);

  if (pedido.fonte === 'contas') {
    // Página única do tamanho do teto: a exportação é do recorte inteiro, não
    // da página que a pessoa estava vendo.
    const pagina = contasAReceber(
      db,
      ctx,
      { ...pedido.filtroContas, pagina: 1, porPagina: TETO_LINHAS },
      agora,
    );
    return {
      truncada: pagina.truncada,
      tabela: {
        nome: DESCRICAO_FONTE.contas.rotulo,
        notas: [...notasDeContas(pedido.filtroContas, pagina), ...notaFormato],
        colunas: COLUNAS_CONTAS,
        linhas: pagina.linhas.map(linhaDeContas),
      },
    };
  }

  if (pedido.fonte === 'faturas') {
    const { faturas, truncada, hoje } = faturasDoRelatorio(
      db,
      ctx,
      pedido.filtroRelatorio,
      agora,
    );
    return {
      truncada,
      tabela: {
        nome: DESCRICAO_FONTE.faturas.rotulo,
        notas: [
          ...notasDeRelatorio(pedido.filtroRelatorio, hoje, truncada),
          ...notaFormato,
        ],
        colunas: COLUNAS_FATURAS,
        linhas: faturas.map(linhaDeFatura),
      },
    };
  }

  if (pedido.fonte === 'previsao') {
    const previsao = previsaoDeRecebimento(db, ctx, pedido.filtroRelatorio, agora);
    return {
      truncada: false,
      tabela: {
        nome: DESCRICAO_FONTE.previsao.rotulo,
        notas: [
          `Horizonte: ${formatarCompetencia(previsao.de)} a ${formatarCompetencia(previsao.ate)}.`,
          `Dia de referência: ${previsao.hoje}.`,
          // A regra da projeção viaja **dentro** do arquivo. Uma planilha de
          // previsão sem a regra escrita é lida como receita confirmada assim
          // que sai da tela que a explicava.
          `PROJEÇÃO: ${previsao.regra}`,
          'A coluna "Projetado" não é receita faturada e não se soma à coluna "Faturado".',
          ...(previsao.ciclosAtrasados > 0
            ? [
                `${previsao.ciclosAtrasados} ciclo(s) de assinatura com competência já passada e ` +
                  'sem fatura ficam fora desta tabela.',
              ]
            : []),
          ...notaFormato,
        ],
        colunas: [
          'Competência',
          'Faturas a vencer',
          'Faturado a vencer (R$)',
          'Ciclos projetados',
          'Projetado (R$)',
        ],
        linhas: previsao.linhas.map((l) => [
          data(l.competencia),
          numero(l.faturas),
          dinheiro(l.faturadoCentavos),
          numero(l.ciclos),
          dinheiro(l.projetadoCentavos),
        ]),
      },
    };
  }

  const relatorio = relatorioFinanceiro(db, ctx, pedido.filtroRelatorio, agora);
  const { inadimplencia } = relatorio;
  return {
    truncada: relatorio.truncada,
    tabela: {
      nome: DESCRICAO_FONTE.inadimplencia.rotulo,
      notas: [
        ...notasDeRelatorio(pedido.filtroRelatorio, relatorio.hoje, relatorio.truncada),
        `${inadimplencia.totalFaturas} fatura(s) vencida(s) com saldo.`,
        ...notaFormato,
      ],
      colunas: [
        'Cliente',
        'CNPJ',
        'Faturas vencidas',
        'Saldo vencido (R$)',
        'Maior atraso (dias)',
        'Faixa mais velha',
      ],
      linhas: inadimplencia.porCliente.map((c) => [
        texto(c.cliente),
        texto(c.clienteCnpjFormatado),
        numero(c.faturas),
        dinheiro(c.saldoCentavos),
        numero(c.maiorAtrasoDias),
        texto(c.rotuloFaixaMaisVelha),
      ]),
    },
  };
}

/**
 * A empresa que vai para a coluna `organization_id` da trilha.
 *
 * O id do cliente vem da URL e é aceito como **texto opaco** pelas funções de
 * filtro: `?cliente=inventado` devolve lista vazia, que é a resposta certa da
 * tela. Mas `audit_log.organization_id` tem chave estrangeira para
 * `organizations`, e gravar ali um id que não existe derruba a escrita por
 * violação de chave — a exportação respondia 500 e, pior, **sem** linha na
 * trilha. Achado da revisão da 5.13.
 *
 * Então a coluna só recebe empresa que existe. O valor cru continua guardado
 * em `detalhe.filtro.cliente`, que é texto: quem investigar vê exatamente o
 * que foi pedido, inclusive quando o pedido não correspondia a nada.
 */
function empresaDaTrilha(db: Banco, cliente: string | null): string | null {
  if (!cliente) return null;
  const linha = db.one<{ id: string }>('SELECT id FROM organizations WHERE id = ?', [cliente]);
  return linha?.id ?? null;
}

/** O filtro que foi aplicado, em forma de objeto, para a trilha. */
function filtroParaTrilha(pedido: PedidoDeExportacao): Record<string, unknown> {
  if (pedido.fonte === 'contas') {
    const f = pedido.filtroContas;
    return {
      cliente: f.cliente,
      competencia: f.competencia,
      situacao: f.situacao,
      tipoReceita: f.tipoReceita,
      recorrencia: f.recorrencia,
      busca: f.busca || null,
    };
  }
  const f = pedido.filtroRelatorio;
  return {
    base: f.base,
    de: f.de,
    ate: f.ate,
    cliente: f.cliente,
    tipoReceita: f.tipoReceita,
    situacao: f.situacao,
    busca: f.busca || null,
  };
}

/**
 * Exporta a fonte pedida e registra a saída na trilha.
 *
 * Ordem: permissão, leitura (com a guarda da própria leitura), bytes, trilha.
 * A trilha vem depois dos bytes porque é só aí que se sabe quantas linhas
 * saíram — e vem **antes** do retorno, porque arquivo que chega a quem pediu
 * sem linha na trilha é arquivo que saiu sem ninguém saber.
 */
export function exportar(
  db: Banco,
  ctx: Contexto,
  pedido: PedidoDeExportacao,
  contexto: ContextoDeAuditoria,
  agora = new Date(),
): Exportacao {
  // As duas guardas de leitura, pela fonte, mais a de exportar. A guarda da
  // leitura é repetida aqui de propósito: a função chamada mais abaixo tem a
  // sua, e esta é a que faz a recusa acontecer **antes** de qualquer consulta.
  if (pedido.fonte === 'contas') {
    exigirLeituraFinanceira(ctx);
    exigirPermissao(ctx, PERMISSAO_EXPORTACAO);
  } else {
    // `exigirExportacaoDeRelatorio` foi escrita na 5.12 para este portão:
    // leitura do relatório mais `relatorio.exportar`. Reimplementá-la aqui
    // deixaria duas versões do mesmo gate para divergirem depois.
    exigirExportacaoDeRelatorio(ctx);
  }

  const { tabela, truncada } = montarTabela(db, ctx, pedido, agora);
  const bytes = pedido.formato === 'csv' ? gerarCsv(tabela) : gerarXlsx(tabela);
  const hoje = dataDoDia(agora);

  registrarEvento(
    db,
    {
      ator: contexto.ator,
      origem: contexto.origem,
      // A empresa do dado, quando o recorte é de uma só **e ela existe**.
      // Exportação da carteira inteira é evento interno da Flex e fica sem
      // organização, como a trilha pede (`organizationId` é o tenant do dado
      // tocado); recorte por id inexistente também, e o id pedido fica no
      // detalhe — ver `empresaDaTrilha`.
      organizationId: empresaDaTrilha(
        db,
        pedido.fonte === 'contas' ? pedido.filtroContas.cliente : pedido.filtroRelatorio.cliente,
      ),
      acao: ACAO_EXPORTACAO,
      entidade: ENTIDADE_EXPORTACAO,
      entidadeId: `${pedido.fonte}:${pedido.formato}:${hoje}`,
      detalhe: {
        fonte: pedido.fonte,
        formato: pedido.formato,
        linhas: tabela.linhas.length,
        bytes: bytes.length,
        truncada,
        filtro: filtroParaTrilha(pedido),
      },
    },
    agora,
  );

  return {
    nomeArquivo: nomeDoArquivo(pedido.fonte, pedido.formato, hoje),
    tipoMime: pedido.formato === 'csv' ? TIPO_MIME_CSV : TIPO_MIME_XLSX,
    bytes,
    linhas: tabela.linhas.length,
    truncada,
  };
}

// ---------------------------------------------------------------------------
// URL
// ---------------------------------------------------------------------------

/**
 * A URL da exportação, com o filtro da tela por inteiro.
 *
 * O filtro viaja na URL, e não em estado de sessão, pelo mesmo motivo do resto
 * do financeiro: o que a planilha contém fica legível no próprio link, e o
 * link é conferível na trilha depois.
 */
export function urlDeExportacao(
  fonte: Fonte,
  formato: Formato,
  parametros: Record<string, string | string[] | undefined> = {},
): string {
  const p = new URLSearchParams();
  p.set('fonte', fonte);
  p.set('formato', formato);
  for (const [chave, valor] of Object.entries(parametros)) {
    if (chave === 'fonte' || chave === 'formato') continue;
    const primeiro = Array.isArray(valor) ? valor[0] : valor;
    // `pagina` e `porPagina` ficam fora: a exportação é do recorte inteiro, e
    // carregá-los daria um arquivo que depende de onde a pessoa estava.
    if (chave === 'pagina' || chave === 'porPagina') continue;
    // O aviso é resposta a uma tentativa anterior; carregá-lo adiante poria
    // na trilha um link que diz mais do que o recorte.
    if (chave === 'aviso') continue;
    if (primeiro) p.set(chave, primeiro);
  }
  return `${ROTA_EXPORTACAO}?${p.toString()}`;
}
