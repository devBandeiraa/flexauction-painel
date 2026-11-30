/**
 * Exportação dos relatórios de gestão (tarefa 7.9, seção 6.10).
 *
 * ---------------------------------------------------------------------------
 * A regra que organiza o módulo: exportar é a mesma leitura
 * ---------------------------------------------------------------------------
 * A planilha sai de `montarRelatorio`, a **mesma** função que desenha a tela,
 * com o **mesmo** filtro. Nenhuma consulta nova é escrita aqui — e não é
 * economia de código: uma consulta exclusiva da exportação seria a única cujo
 * `WHERE` ninguém mais confere, e é por ela que o isolamento vazaria. Cada
 * relatório de `gestao.ts` carrega a própria guarda de escopo e de permissão
 * (D-250), e esta camada acrescenta uma só coisa: `relatorio.exportar`.
 *
 * Quem tem `relatorio.ler` vê e não leva. O controle não é renderizado para
 * essa pessoa, e a rota recusa de novo quando a URL chega na mão — a tela que
 * esconde o botão não é guarda de nada.
 *
 * ---------------------------------------------------------------------------
 * Quem exportou o quê
 * ---------------------------------------------------------------------------
 * A seção 6.10 pede "exportação com controle de permissão", e a tarefa pede o
 * registro de **quem exportou o quê**. Então a trilha guarda o ator, a origem,
 * o relatório, o formato, o filtro inteiro, quantas linhas saíram, quantos
 * bytes e se o recorte foi cortado pelo teto. Planilha que sai do sistema vira
 * arquivo em computador alheio: o mínimo é saber que saiu, de que recorte e
 * para as mãos de quem.
 *
 * O registro vem **antes** do retorno: arquivo que chega a quem pediu sem
 * linha na trilha é arquivo que saiu sem ninguém saber. E vem **depois** dos
 * bytes, porque é só aí que se sabe o tamanho e a contagem.
 *
 * ---------------------------------------------------------------------------
 * O que a planilha não leva
 * ---------------------------------------------------------------------------
 * Exatamente as colunas da tela, nem uma a mais: os relatórios da 7.8 já
 * foram desenhados sem representante, sem CPF, sem e-mail de pessoa e sem
 * meio de pagamento. Acrescentar coluna na exportação seria criar uma segunda
 * definição do que o relatório mostra, e a que vaza é sempre a que ninguém
 * revisou.
 */
import type { Banco } from '../db/driver.ts';
import type { Contexto } from '../tenant/contexto.ts';
import { exigirPermissao, pode } from '../auth/rbac.ts';
import type { ChavePermissao } from '../auth/permissoes.ts';
import { registrarEvento, type Ator, type Origem } from '../auditoria.ts';
import { dataDoDia } from '../dominio/formato.ts';
import {
  gerarCsv,
  gerarXlsx,
  nomeDeAba,
  texto,
  validarTabela,
  TIPO_MIME_CSV,
  TIPO_MIME_XLSX,
  SEPARADOR_CSV,
  type Celula,
  type Tabela,
} from '../financeiro/interno/planilha.ts';
import {
  definicaoDoRelatorio,
  eChaveRelatorio,
  type ChaveRelatorio,
  type DefinicaoRelatorio,
} from './catalogo.ts';
import {
  clientesDoFiltro,
  exigirLeituraDeRelatorio,
  montarRelatorio,
  responsaveisDoFiltro,
  TETO_LINHAS,
  type FiltroGestao,
  type RelatorioMontado,
} from './gestao.ts';

// ---------------------------------------------------------------------------
// Vocabulário
// ---------------------------------------------------------------------------

/** A permissão que separa ver de levar. */
export const PERMISSAO_EXPORTACAO: ChavePermissao = 'relatorio.exportar';

/** Rota que entrega o arquivo. */
export const ROTA_EXPORTACAO_GESTAO = '/admin/relatorios/exportar';

/** Verbo da trilha. */
export const ACAO_EXPORTACAO = 'relatorio.exportado';

/** Entidade da trilha. */
export const ENTIDADE_EXPORTACAO = 'exportacao_relatorio';

export const FORMATOS = ['csv', 'xlsx'] as const;
export type Formato = (typeof FORMATOS)[number];

export function eFormato(valor: string): valor is Formato {
  return (FORMATOS as readonly string[]).includes(valor);
}

export const ROTULO_FORMATO: Record<Formato, string> = { csv: 'CSV', xlsx: 'XLSX' };

/**
 * Escopo e permissões do relatório pedido, **mais** `relatorio.exportar`.
 *
 * A guarda de leitura é repetida aqui de propósito: `montarRelatorio` delega a
 * funções que têm a sua, e esta é a que faz a recusa acontecer antes de
 * qualquer consulta — e antes de a permissão de exportar poder ser esquecida
 * em algum ramo novo.
 */
export function exigirExportacaoDeRelatorio(
  ctx: Contexto,
  definicao: DefinicaoRelatorio,
): void {
  exigirLeituraDeRelatorio(ctx, definicao);
  exigirPermissao(ctx, PERMISSAO_EXPORTACAO);
}

// ---------------------------------------------------------------------------
// Recusa que volta para a tela
// ---------------------------------------------------------------------------

/**
 * O que a tela diz quando a rota recusa. Nenhum destes textos expõe SQL, nome
 * de permissão interna ou caminho de arquivo.
 */
export const MENSAGEM_AVISO_EXPORTACAO: Record<string, string> = {
  exportacao_sem_permissao:
    'A exportação de relatórios não está liberada para o seu perfil. Você continua vendo os ' +
    'relatórios na tela; para baixar o arquivo, fale com um administrador master.',
  exportacao_invalida:
    'O link de exportação não trazia um relatório e um formato que conhecemos. Escolha o ' +
    'relatório na tela e use os botões de CSV ou XLSX.',
};

/**
 * Lê o `?aviso=` da URL e devolve o texto, ou `null`. Valor desconhecido
 * devolve `null`: aviso é resposta a uma ação, e inventar um para parâmetro
 * inventado faria a tela acusar uma recusa que não houve.
 */
export function avisoDeExportacao(bruto: string | string[] | undefined): string | null {
  const valor = Array.isArray(bruto) ? bruto[0] : bruto;
  if (!valor) return null;
  // `Object.hasOwn`, e não `[valor] ?? null`: o índice em objeto literal
  // alcança a cadeia de protótipos, e `?aviso=__proto__` devolveria um objeto
  // onde o tipo promete string — que o React recusa como filho, derrubando o
  // render da tela inteira. Achado da revisão da 7.9.
  if (!Object.hasOwn(MENSAGEM_AVISO_EXPORTACAO, valor)) return null;
  return MENSAGEM_AVISO_EXPORTACAO[valor] ?? null;
}

// ---------------------------------------------------------------------------
// Nome do arquivo
// ---------------------------------------------------------------------------

/**
 * `relatorio-carteira-2026-11-30.csv`. Só ASCII e sem espaço: o nome atravessa
 * `content-disposition`, sistema de arquivos e anexo de e-mail.
 */
export function nomeDoArquivo(
  chave: ChaveRelatorio,
  formato: Formato,
  hoje: string,
): string {
  return `relatorio-${chave}-${hoje}.${formato}`;
}

// ---------------------------------------------------------------------------
// As notas que viajam dentro do arquivo
// ---------------------------------------------------------------------------

function notaDeCodificacao(formato: Formato): string[] {
  if (formato !== 'csv') return [];
  return [
    `Arquivo CSV em UTF-8 com BOM, separador "${SEPARADOR_CSV}" e fim de linha CRLF. ` +
      'Valor em reais com vírgula decimal.',
  ];
}

/**
 * O nome da empresa do recorte, quando o contexto pode vê-la.
 *
 * A consulta é a **mesma** da lista do filtro, e não um `SELECT` próprio por
 * id: `clientesDoFiltro` carrega escopo FLEX, `relatorio.ler` e `cliente.ler`
 * na própria função (D-250) e já limita o universo às empresas promovidas e
 * não excluídas. Um `SELECT nome FROM organizations WHERE id = ?` escrito aqui
 * seria leitura sem guarda e com universo maior que o da tela — e o nome
 * resolvido é escrito dentro do arquivo que sai do sistema, de modo que a
 * exportação viraria oráculo de nome para qualquer id da URL. Achado da
 * revisão da 7.9.
 *
 * Sem `cliente.ler`, não se resolve nada: o id cru vai para a nota, que é o
 * que a pessoa pediu e tem direito de reler.
 */
function nomeDoCliente(db: Banco, ctx: Contexto, cliente: string | null): string | null {
  if (!cliente || !pode(ctx, 'cliente.ler')) return null;
  return clientesDoFiltro(db, ctx).find((o) => o.id === cliente)?.nome ?? null;
}

/**
 * O nome do responsável do recorte, pela mesma lista que o filtro oferece —
 * quem de fato responde por lead, implantação, chamado ou ambiente. Mesma
 * razão de `nomeDoCliente`: `SELECT nome FROM users WHERE id = ?` sem guarda
 * responderia por qualquer usuário, inclusive representante de empresa
 * cliente.
 */
function nomeDoResponsavel(db: Banco, ctx: Contexto, responsavel: string | null): string | null {
  if (!responsavel) return null;
  return responsaveisDoFiltro(db, ctx).find((o) => o.id === responsavel)?.nome ?? null;
}

/**
 * O contexto que vai antes do cabeçalho.
 *
 * Um relatório que circula por e-mail sem dizer de que recorte é vale menos do
 * que relatório nenhum — e vale menos ainda se o recorte estiver cortado pelo
 * teto e a planilha não disser. Daí a nota do corte vir em maiúsculas e com a
 * instrução do que fazer.
 *
 * O resumo da tela entra como nota, e não como linha de tabela: somar um total
 * dentro do corpo faria a coluna da planilha somar duas vezes na mão de quem
 * arrasta a seleção.
 */
function notas(
  db: Banco,
  ctx: Contexto,
  relatorio: RelatorioMontado,
  formato: Formato,
  linhas: number,
): string[] {
  const { definicao, filtro } = relatorio;
  const partes: string[] = [];

  if (filtro.de && filtro.ate) partes.push(`período de ${filtro.de} a ${filtro.ate}`);
  else if (filtro.de) partes.push(`período a partir de ${filtro.de}`);
  else if (filtro.ate) partes.push(`período até ${filtro.ate}`);

  if (filtro.cliente) {
    const nome = nomeDoCliente(db, ctx, filtro.cliente);
    // Id que não casa com empresa nenhuma é dito como tal: a planilha vazia
    // tem de explicar por que veio vazia.
    partes.push(nome ? `cliente ${nome}` : `cliente de id "${filtro.cliente}" (não encontrado)`);
  }
  if (filtro.status) {
    const rotulo = definicao.statusDisponiveis.find((o) => o.valor === filtro.status);
    partes.push(`status ${rotulo?.rotulo ?? filtro.status}`);
  }
  if (filtro.responsavel) {
    const nome = nomeDoResponsavel(db, ctx, filtro.responsavel);
    partes.push(
      nome ? `responsável ${nome}` : `responsável de id "${filtro.responsavel}" (não encontrado)`,
    );
  }

  const linhasDeNota = [
    `${definicao.titulo}: ${definicao.resposta}`,
    partes.length === 0
      ? 'Recorte: nenhum — o relatório inteiro.'
      : `Recorte: ${partes.join('; ')}.`,
    `O período recorta ${definicao.periodo}.`,
    `Dia de referência dos cálculos de atraso e de duração: ${relatorio.referencia}.`,
    `${linhas} ${linhas === 1 ? 'linha' : 'linhas'} nesta planilha.`,
  ];

  for (const item of relatorio.resumo) {
    linhasDeNota.push(
      item.detalhe
        ? `${item.rotulo}: ${item.valor} (${item.detalhe})`
        : `${item.rotulo}: ${item.valor}`,
    );
  }

  if (relatorio.truncado) {
    linhasDeNota.push(
      `ATENÇÃO: o recorte passou de ${TETO_LINHAS} linhas e foi cortado. Os números do resumo ` +
        'acima são os das linhas que saíram, não os do conjunto inteiro — estreite o recorte ' +
        'por período, cliente ou status e exporte de novo.',
    );
  }

  return [...linhasDeNota, ...notaDeCodificacao(formato)];
}

// ---------------------------------------------------------------------------
// A tabela
// ---------------------------------------------------------------------------

/**
 * A tabela da planilha é a tabela da tela: `montarRelatorio` já devolve as
 * células tipadas que `planilha.ts` espera, de modo que texto sai neutralizado
 * contra injeção de fórmula e número sai somável. Aqui só se traduz cabeçalho
 * e se confere o alinhamento das linhas.
 */
function tabelaDoRelatorio(
  db: Banco,
  ctx: Contexto,
  relatorio: RelatorioMontado,
  formato: Formato,
): Tabela {
  const colunas = relatorio.colunas.map((c) => c.rotulo);
  // Linha torta é pior do que planilha ausente: uma coluna a menos desloca
  // todas as seguintes sem nenhum sinal na tela de quem abriu.
  const linhas: Celula[][] = relatorio.linhas.map((linha) => {
    const copia = [...linha];
    while (copia.length < colunas.length) copia.push(texto(null));
    return copia.slice(0, colunas.length);
  });

  const tabela: Tabela = {
    nome: nomeDeAba(relatorio.definicao.titulo),
    notas: notas(db, ctx, relatorio, formato, linhas.length),
    colunas,
    linhas,
  };
  validarTabela(tabela);
  return tabela;
}

// ---------------------------------------------------------------------------
// Exportar
// ---------------------------------------------------------------------------

export type Exportacao = {
  nomeArquivo: string;
  tipoMime: string;
  bytes: Buffer;
  /** Linhas de dado, sem cabeçalho nem notas. Vai para a trilha. */
  linhas: number;
  /** O recorte foi cortado pelo teto. Vai para a trilha e para a planilha. */
  truncado: boolean;
};

export type ContextoDeAuditoria = { ator: Ator; origem: Origem };

/**
 * A empresa que vai para `audit_log.organization_id`.
 *
 * O id do cliente vem da URL e é texto opaco para o filtro: `?cliente=x`
 * devolve lista vazia, que é a resposta certa da tela. Mas a coluna da trilha
 * tem chave estrangeira para `organizations`, e gravar ali um id inexistente
 * derruba a escrita — a exportação responderia erro e, pior, **sem** linha na
 * trilha. O valor cru fica em `detalhe.filtro.cliente`, que é texto: quem
 * investigar vê exatamente o que foi pedido. Mesma lição da revisão da 5.13.
 */
function empresaDaTrilha(db: Banco, cliente: string | null): string | null {
  if (!cliente) return null;
  const linha = db.one<{ id: string }>('SELECT id FROM organizations WHERE id = ?', [cliente]);
  return linha?.id ?? null;
}

/** O filtro aplicado, em forma de objeto, para a trilha. */
function filtroParaTrilha(filtro: FiltroGestao): Record<string, unknown> {
  return {
    relatorio: filtro.relatorio,
    de: filtro.de,
    ate: filtro.ate,
    cliente: filtro.cliente,
    status: filtro.status,
    responsavel: filtro.responsavel,
  };
}

/**
 * Exporta o relatório que o filtro pede e registra a saída na trilha.
 *
 * Ordem: permissão (a do relatório mais a de exportar), leitura (que carrega a
 * sua própria guarda), bytes, trilha, retorno.
 */
export function exportarRelatorio(
  db: Banco,
  ctx: Contexto,
  filtro: FiltroGestao,
  formato: Formato,
  contexto: ContextoDeAuditoria,
  agora = new Date(),
): Exportacao {
  const definicao = definicaoDoRelatorio(filtro.relatorio);
  exigirExportacaoDeRelatorio(ctx, definicao);

  const relatorio = montarRelatorio(db, ctx, filtro, agora);
  const tabela = tabelaDoRelatorio(db, ctx, relatorio, formato);
  const bytes = formato === 'csv' ? gerarCsv(tabela) : gerarXlsx(tabela);
  const hoje = dataDoDia(agora);

  registrarEvento(
    db,
    {
      ator: contexto.ator,
      origem: contexto.origem,
      // A empresa do dado, quando o recorte é de uma só e ela existe.
      // Exportação da carteira inteira é evento interno da Flex e fica sem
      // organização, como a trilha pede.
      organizationId: empresaDaTrilha(db, filtro.cliente),
      acao: ACAO_EXPORTACAO,
      entidade: ENTIDADE_EXPORTACAO,
      entidadeId: `${filtro.relatorio}:${formato}:${hoje}`,
      detalhe: {
        relatorio: filtro.relatorio,
        titulo: definicao.titulo,
        formato,
        linhas: tabela.linhas.length,
        bytes: bytes.length,
        truncado: relatorio.truncado,
        referencia: relatorio.referencia,
        filtro: filtroParaTrilha(filtro),
      },
    },
    agora,
  );

  return {
    nomeArquivo: nomeDoArquivo(definicao.chave, formato, hoje),
    tipoMime: formato === 'csv' ? TIPO_MIME_CSV : TIPO_MIME_XLSX,
    bytes,
    linhas: tabela.linhas.length,
    truncado: relatorio.truncado,
  };
}

// ---------------------------------------------------------------------------
// URL
// ---------------------------------------------------------------------------

/**
 * A URL da exportação, com o recorte da tela por inteiro.
 *
 * O filtro viaja na URL, e não em estado de sessão, pelo mesmo motivo do
 * resto do sistema: o que a planilha contém fica legível no próprio link, e o
 * link é conferível na trilha depois.
 */
export function urlDeExportacaoDeGestao(formato: Formato, filtro: FiltroGestao): string {
  const p = new URLSearchParams();
  p.set('relatorio', filtro.relatorio);
  p.set('formato', formato);
  if (filtro.de) p.set('de', filtro.de);
  if (filtro.ate) p.set('ate', filtro.ate);
  if (filtro.cliente) p.set('cliente', filtro.cliente);
  if (filtro.status) p.set('status', filtro.status);
  if (filtro.responsavel) p.set('responsavel', filtro.responsavel);
  return `${ROTA_EXPORTACAO_GESTAO}?${p.toString()}`;
}

/** `relatorio=` da URL, já validado. Serve à rota, que recusa o desconhecido. */
export function chaveDaUrl(bruto: string | null): ChaveRelatorio | null {
  const valor = (bruto ?? '').trim();
  return eChaveRelatorio(valor) ? valor : null;
}
