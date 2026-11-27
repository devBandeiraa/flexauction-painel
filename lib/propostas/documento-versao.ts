/**
 * O documento da versão apresentada (tarefa 3.12b, decisão 6 da migração 013).
 *
 * Congelar uma versão é dizer "foi isto que a empresa recebeu". A evidência
 * disso são as colunas `documento_*` de `proposta_versoes` — e elas só aceitam
 * escrita **no UPDATE que congela**: depois dele
 * `trg_proposta_versoes_congelada_imutavel` recusa qualquer mudança nelas. Logo
 * o instantâneo é gerado no envio ou nunca (D-219).
 *
 * ---------------------------------------------------------------------------
 * Por que HTML, e não PDF
 * ---------------------------------------------------------------------------
 * PDF exigiria dependência nova — motor de renderização ou biblioteca de
 * layout — para produzir o mesmo conteúdo. HTML sai do `node:crypto` e de um
 * template, é legível por pessoa e por máquina, e preserva o que importa: as
 * condições, os itens, os dois totais e o instante da geração, com sha256 para
 * provar que o arquivo não mudou. Converter para PDF depois é possível a
 * partir deste mesmo HTML; o contrário não é.
 *
 * ---------------------------------------------------------------------------
 * O que entra, e o que nunca entra
 * ---------------------------------------------------------------------------
 * Entra o que foi apresentado: número da proposta, título, empresa, condições,
 * itens em ordem com valor e subtotal, os dois totais e a validade.
 *
 * **Não entra a nota interna.** Ela é observação que não sai do Painel, e este
 * arquivo é justamente o que sai. Também não entram CPF, documento pessoal nem
 * qualquer dado do representante: proposta comercial identifica a empresa
 * contratante, e nada além disso é necessário para o que o arquivo prova.
 *
 * ---------------------------------------------------------------------------
 * Todo valor interpolado é escapado
 * ---------------------------------------------------------------------------
 * Escopo, observações, descrição e detalhe de item são texto livre digitado
 * pela equipe. Interpolados crus, o primeiro `<script>` que alguém colar no
 * escopo vira XSS armazenado no dia em que uma rota servir este arquivo. O
 * escape é na função `texto`, e **nenhuma** interpolação do template a dispensa.
 */
import { createHash } from 'node:crypto';
import { formatarReais } from '../dominio/dinheiro.ts';
import { dataBR, dataHoraBR } from '../dominio/formato.ts';
import { formatarCnpj } from '../dominio/documentos-br.ts';
import {
  ROTULO_CATEGORIA_ITEM,
  ROTULO_INDICE_REAJUSTE,
  ROTULO_PERIODICIDADE,
  ROTULO_RECORRENCIA_ITEM,
  ePeriodicidadePagamento,
  eIndiceReajuste,
} from '../dominio/proposta.ts';
import type { ItemMontado, TotaisDaVersao, VersaoBruta } from './montagem.ts';

/**
 * Separador das partes da impressão digital. Caractere de controle, que não
 * aparece em texto digitado: sem ele, escopo "AB" com observação "C" teria a
 * mesma impressão de "A" com "BC".
 */
const SEPARADOR = '\u001f';

/** O tipo do instantâneo. Combina com a extensão que a chave recebe. */
export const TIPO_MIME_DOCUMENTO_PROPOSTA = 'text/html';

/**
 * A folha de estilo dos documentos gerados pela plataforma.
 *
 * Exportada, e não copiada, porque o documento do contrato (tarefa 3.14b) é o
 * mesmo objeto impresso com outro conteúdo: dois blocos de CSS iguais em dois
 * arquivos divergiriam no primeiro ajuste de margem, e a empresa receberia dois
 * documentos do mesmo negócio com aparência diferente.
 */
export const ESTILO_DOCUMENTO = `  :root { color-scheme: light; }
  body { margin: 0; padding: 2.5rem 2rem; background: #fff; color: #18212f;
         font: 15px/1.6 ui-sans-serif, system-ui, "Segoe UI", Arial, sans-serif; }
  main { max-width: 46rem; margin: 0 auto; }
  h1 { font-size: 1.375rem; margin: 0 0 .25rem; }
  h2 { font-size: .8125rem; text-transform: uppercase; letter-spacing: .06em;
       color: #5b6676; margin: 2rem 0 .5rem; }
  .cabecalho { border-bottom: 1px solid #e3e7ec; padding-bottom: 1rem; }
  .meta { color: #5b6676; font-size: .875rem; margin: 0; }
  dl { display: grid; gap: .5rem 2rem; grid-template-columns: repeat(auto-fit, minmax(14rem, 1fr));
       margin: 0; }
  dt { color: #5b6676; font-size: .8125rem; margin: 0; }
  dd { margin: 0; font-weight: 600; }
  table { width: 100%; border-collapse: collapse; font-size: .9375rem; }
  th, td { text-align: left; padding: .5rem .5rem; border-bottom: 1px solid #e3e7ec;
           vertical-align: top; }
  th { font-size: .75rem; text-transform: uppercase; letter-spacing: .04em; color: #5b6676; }
  .numero { text-align: right; font-variant-numeric: tabular-nums; white-space: nowrap; }
  .detalhe { display: block; color: #5b6676; font-size: .8125rem; }
  .totais { margin-top: 1rem; display: grid; gap: .75rem;
            grid-template-columns: repeat(auto-fit, minmax(13rem, 1fr)); }
  .total { border: 1px solid #e3e7ec; border-radius: .5rem; padding: .75rem 1rem; }
  .total span { display: block; color: #5b6676; font-size: .8125rem; }
  .total strong { font-size: 1.125rem; font-variant-numeric: tabular-nums; }
  .texto p { margin: 0 0 .75rem; white-space: normal; overflow-wrap: anywhere; }
  footer { margin-top: 2.5rem; border-top: 1px solid #e3e7ec; padding-top: 1rem;
           color: #5b6676; font-size: .8125rem; }
  @media print { body { padding: 0; } }`;

export type DadosDoDocumento = {
  codigo: string;
  titulo: string;
  empresaNome: string;
  /** Só dígitos, como está no cadastro. Vazio quando não há cadastro de origem. */
  empresaCnpj: string | null;
  versao: VersaoBruta;
  itens: readonly ItemMontado[];
  totais: TotaisDaVersao;
  /** Quem apresentou. `null` quando o ator não é pessoa nomeada. */
  apresentadaPor: string | null;
};

export type DocumentoGerado = {
  conteudo: Uint8Array;
  tipoMime: string;
  /** sha256 do conteúdo, em hexadecimal. É o que vai para a coluna. */
  sha256: string;
  /** Instante da geração, ISO. É o que vai para `documento_gerado_em`. */
  geradoEm: string;
};

/** Escape de HTML. Os cinco caracteres, sempre, em toda interpolação. */
export function texto(valor: string | number | null | undefined): string {
  if (valor === null || valor === undefined) return '';
  return String(valor)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

/** Texto livre de várias linhas: escapado, com as quebras preservadas. */
export function paragrafos(valor: string | null): string {
  if (!valor) return '';
  return valor
    .split(/\n{2,}/)
    .map((bloco) => `<p>${texto(bloco.trim()).replace(/\n/g, '<br />')}</p>`)
    .join('\n');
}

/**
 * A impressão digital do que foi renderizado.
 *
 * O documento é gravado no armazenamento **antes** da transação que congela
 * (mesmo desenho de `enviarDocumento`), e entre as duas coisas um item pode
 * entrar ou um valor pode mudar. Esta impressão é o que a transação compara
 * para recusar o congelamento em vez de gravar um arquivo que não corresponde
 * às colunas — a evidência errada é pior que evidência nenhuma.
 *
 * Entram **todos** os campos que o documento mostra, inclusive os do
 * cabeçalho: número, título e identidade da empresa. O título é alterável por
 * `atualizarProposta` sem tocar `status_em`, e o nome da empresa vem de outra
 * tabela — deixá-los de fora produzia exatamente o que a conferência existe
 * para impedir: documento imutável discordando do registro sobre qual proposta
 * ele é. `atualizado_em` não entra: ele muda por escrita que não altera nada
 * do conteúdo.
 */
export function impressaoDaMontagem(dados: {
  codigo: string;
  titulo: string;
  empresaNome: string;
  empresaCnpj: string | null;
  versao: VersaoBruta;
  itens: readonly ItemMontado[];
  totais: TotaisDaVersao;
}): string {
  const { versao, itens, totais } = dados;
  const partes = [
    dados.codigo,
    dados.titulo,
    dados.empresaNome,
    dados.empresaCnpj,
    versao.id,
    versao.numero,
    versao.prazo_meses,
    versao.fidelidade_meses,
    versao.pagamento_periodicidade,
    versao.pagamento_dia_vencimento,
    versao.pagamento_condicoes,
    versao.reajuste_indice,
    versao.reajuste_periodicidade_meses,
    versao.reajuste_observacao,
    versao.escopo,
    versao.observacoes,
    versao.valida_ate,
    totais.unicaCentavos,
    totais.mensalCentavos,
    totais.itens,
    ...itens.map((i) =>
      [
        i.id,
        i.categoria,
        i.recorrencia,
        i.descricao,
        i.detalhe,
        i.quantidade,
        i.valorUnitarioCentavos,
        i.ordem,
      ].join(SEPARADOR),
    ),
  ];
  return createHash('sha256')
    .update(partes.map((parte) => String(parte ?? '')).join(SEPARADOR))
    .digest('hex');
}

export function linhaDeItem(item: ItemMontado): string {
  return `      <tr>
        <td>${texto(ROTULO_CATEGORIA_ITEM[item.categoria])}</td>
        <td>
          ${texto(item.descricao)}
          ${item.detalhe ? `<span class="detalhe">${texto(item.detalhe)}</span>` : ''}
        </td>
        <td>${texto(ROTULO_RECORRENCIA_ITEM[item.recorrencia])}</td>
        <td class="numero">${texto(item.quantidade)}</td>
        <td class="numero">${texto(formatarReais(item.valorUnitarioCentavos))}</td>
        <td class="numero">${texto(formatarReais(item.totalCentavos))}</td>
      </tr>`;
}

function condicoes(versao: VersaoBruta): string {
  const periodicidade = ePeriodicidadePagamento(versao.pagamento_periodicidade)
    ? ROTULO_PERIODICIDADE[versao.pagamento_periodicidade]
    : versao.pagamento_periodicidade;
  const indice = eIndiceReajuste(versao.reajuste_indice)
    ? ROTULO_INDICE_REAJUSTE[versao.reajuste_indice]
    : versao.reajuste_indice;

  const linhas: [string, string][] = [
    ['Prazo', versao.prazo_meses === null ? 'não informado' : `${versao.prazo_meses} meses`],
    [
      'Fidelidade',
      versao.fidelidade_meses === null ? 'sem fidelidade' : `${versao.fidelidade_meses} meses`,
    ],
    ['Periodicidade do pagamento', periodicidade],
    [
      'Dia de vencimento',
      versao.pagamento_dia_vencimento === null
        ? 'não informado'
        : `dia ${versao.pagamento_dia_vencimento}`,
    ],
    [
      'Reajuste',
      versao.reajuste_indice === 'NENHUM'
        ? 'sem cláusula de reajuste'
        : `${indice}${
            versao.reajuste_periodicidade_meses === null
              ? ''
              : `, a cada ${versao.reajuste_periodicidade_meses} meses`
          }`,
    ],
    ['Validade da proposta', versao.valida_ate ? dataBR(versao.valida_ate) : 'sem prazo de resposta'],
  ];

  return linhas
    .map(([rotulo, valor]) => `        <div><dt>${texto(rotulo)}</dt><dd>${texto(valor)}</dd></div>`)
    .join('\n');
}

/**
 * Renderiza o documento da versão e calcula o sha256 do que foi renderizado.
 *
 * Função pura: recebe os dados já lidos, não toca banco nem armazenamento.
 * Quem grava é `enviarProposta`.
 */
export function documentoDaVersao(dados: DadosDoDocumento, agora: Date): DocumentoGerado {
  const { versao, itens, totais } = dados;
  const geradoEm = agora.toISOString();
  const cnpj = dados.empresaCnpj ? formatarCnpj(dados.empresaCnpj) : null;

  const html = `<!doctype html>
<html lang="pt-BR">
<head>
<meta charset="utf-8" />
<title>Proposta ${texto(dados.codigo)} — versão ${texto(versao.numero)}</title>
<style>
${ESTILO_DOCUMENTO}
</style>
</head>
<body>
<main>
  <header class="cabecalho">
    <h1>Proposta comercial ${texto(dados.codigo)}</h1>
    <p class="meta">Versão ${texto(versao.numero)} · ${texto(dados.titulo)}</p>
    <p class="meta">${texto(dados.empresaNome)}${cnpj ? ` · CNPJ ${texto(cnpj)}` : ''}</p>
  </header>

  <h2>Condições</h2>
  <dl>
${condicoes(versao)}
  </dl>
${
  versao.pagamento_condicoes
    ? `
  <h2>Condições de pagamento</h2>
  <div class="texto">
${paragrafos(versao.pagamento_condicoes)}
  </div>`
    : ''
}${
    versao.reajuste_observacao
      ? `
  <h2>Observação sobre o reajuste</h2>
  <div class="texto">
${paragrafos(versao.reajuste_observacao)}
  </div>`
      : ''
  }

  <h2>Escopo</h2>
  <div class="texto">
${versao.escopo ? paragrafos(versao.escopo) : '<p>Escopo não informado.</p>'}
  </div>

  <h2>Itens</h2>
  <table>
    <thead>
      <tr>
        <th>Categoria</th><th>Descrição</th><th>Cobrança</th>
        <th class="numero">Qtd.</th><th class="numero">Valor unitário</th><th class="numero">Subtotal</th>
      </tr>
    </thead>
    <tbody>
${itens.map(linhaDeItem).join('\n')}
    </tbody>
  </table>

  <div class="totais">
    <div class="total"><span>Pagamento único</span><strong>${texto(
      formatarReais(totais.unicaCentavos),
    )}</strong></div>
    <div class="total"><span>Mensalidade</span><strong>${texto(
      formatarReais(totais.mensalCentavos),
    )}</strong></div>
  </div>
${
  versao.observacoes
    ? `
  <h2>Observações</h2>
  <div class="texto">
${paragrafos(versao.observacoes)}
  </div>`
    : ''
}

  <footer>
    <p>Apresentada por ${texto(dados.apresentadaPor ?? 'equipe da Flex Auction')} em ${texto(
      dataHoraBR(geradoEm),
    )}.</p>
    <p>
      Este documento registra a proposta apresentada. Ele não é contrato: a contratação depende de
      contrato formalizado e assinado, e o acesso ao sistema de leilões depende de provisionamento.
    </p>
  </footer>
</main>
</body>
</html>
`;

  const conteudo = new TextEncoder().encode(html);
  return {
    conteudo,
    tipoMime: TIPO_MIME_DOCUMENTO_PROPOSTA,
    sha256: createHash('sha256').update(conteudo).digest('hex'),
    geradoEm,
  };
}
