/**
 * O documento do contrato apresentado (tarefa 3.14b, seção 5.4: "guardar cópia
 * imutável do documento aceito").
 *
 * Mesmo desenho e mesmas razões de `lib/propostas/documento-versao.ts`: HTML em
 * vez de PDF (nenhuma dependência nova, legível por pessoa e por máquina), com
 * `sha256` do conteúdo para provar que o arquivo não mudou, gerado **no UPDATE
 * que congela a versão ou nunca** — depois dele
 * `trg_contrato_versoes_congelada_imutavel` recusa escrever as colunas
 * `documento_*`.
 *
 * ---------------------------------------------------------------------------
 * O preço vem da proposta, porque o contrato não tem preço
 * ---------------------------------------------------------------------------
 * D-224: `contrato_versoes` não guarda valor. Os itens e os dois totais que
 * este documento imprime são os da **versão de proposta congelada e aceita**
 * que `proposta_versao_id` aponta — a mesma linha que a empresa aceitou. É por
 * isso que a entrada traz `itens` e `totais` já lidos de lá: o documento mostra
 * o que foi acordado sem criar a segunda cópia do número.
 *
 * ---------------------------------------------------------------------------
 * O que o documento diz de si mesmo
 * ---------------------------------------------------------------------------
 * Duas frases no rodapé não são decoração. A primeira é
 * `AVISO_ACEITE_NAO_E_ASSINATURA` (seção 5.4, recomendação final): aceite em
 * tela não é assinatura qualificada nem avançada, e o documento tem de dizer
 * isso onde a pessoa lê. A segunda é a regra inegociável da seção 2: contrato
 * vigente não libera, por si, o acesso ao sistema de leilões — isso depende de
 * provisionamento.
 *
 * Todo valor interpolado é escapado por `texto`, reaproveitada do documento da
 * proposta junto com `paragrafos`, `linhaDeItem` e `ESTILO_DOCUMENTO`: o
 * contrato é o mesmo objeto impresso com outro conteúdo, e duas folhas de
 * estilo iguais em dois arquivos divergiriam no primeiro ajuste.
 */
import { createHash } from 'node:crypto';
import { formatarReais } from '../dominio/dinheiro.ts';
import { dataHoraBR } from '../dominio/formato.ts';
import { formatarCnpj } from '../dominio/documentos-br.ts';
import { AVISO_ACEITE_NAO_E_ASSINATURA } from '../dominio/contrato.ts';
import {
  ROTULO_INDICE_REAJUSTE,
  ROTULO_PERIODICIDADE,
  ePeriodicidadePagamento,
  eIndiceReajuste,
} from '../dominio/proposta.ts';
import {
  ESTILO_DOCUMENTO,
  linhaDeItem,
  paragrafos,
  texto,
} from '../propostas/documento-versao.ts';
import type { ItemMontado, TotaisDaVersao } from '../propostas/montagem.ts';

/** O tipo do instantâneo, como no documento da proposta. */
export const TIPO_MIME_DOCUMENTO_CONTRATO = 'text/html';

/** Separador das partes da impressão digital. Mesma escolha de `impressaoDaMontagem`. */
const SEPARADOR = '\u001f';

/**
 * A linha de `contrato_versoes` como ela vem do banco.
 *
 * Mora aqui, e não em `lib/dominio/contrato.ts`, porque é a forma da tabela e
 * não vocabulário de tela — o domínio é importado por componente de cliente, e
 * ele não tem nada a ganhar com os nomes de coluna.
 */
export type VersaoContratoBruta = {
  id: string;
  organization_id: string;
  contrato_id: string;
  numero: number;
  atual: number;
  tipo: string;
  proposta_versao_id: string;
  prazo_meses: number | null;
  fidelidade_meses: number | null;
  pagamento_periodicidade: string;
  pagamento_dia_vencimento: number | null;
  pagamento_condicoes: string | null;
  reajuste_indice: string;
  reajuste_periodicidade_meses: number | null;
  reajuste_observacao: string | null;
  escopo: string | null;
  observacoes: string | null;
  alteracao_resumo: string | null;
  exige_aceite: number;
  congelada_em: string | null;
  documento_storage_chave: string | null;
  documento_storage_adaptador: string | null;
  documento_sha256: string | null;
  documento_tipo_mime: string | null;
  documento_gerado_em: string | null;
  enviada_em: string | null;
  enviada_por_user_id: string | null;
  enviada_por_nome: string | null;
  auditoria_id: string | null;
  criado_em: string;
  atualizado_em: string;
};

export type DadosDoContrato = {
  /** `CTR-AAAA-NNNN`. */
  codigo: string;
  titulo: string;
  empresaNome: string;
  /** Só dígitos, como está no cadastro. `null` quando não há cadastro ativo. */
  empresaCnpj: string | null;
  versao: VersaoContratoBruta;
  /** Número da proposta de origem, e da versão dela. O caminho de volta. */
  propostaCodigo: string | null;
  propostaVersaoNumero: number | null;
  itens: readonly ItemMontado[];
  totais: TotaisDaVersao;
  /** Quem apresentou. `null` quando o ator não é pessoa nomeada. */
  apresentadoPor: string | null;
};

export type DocumentoContratoGerado = {
  conteudo: Uint8Array;
  tipoMime: string;
  /** sha256 do conteúdo, em hexadecimal. É o que vai para a coluna. */
  sha256: string;
  /** Instante da geração, ISO. É o que vai para `documento_gerado_em`. */
  geradoEm: string;
};

/**
 * A impressão digital do que foi renderizado.
 *
 * Mesma função e mesma necessidade de `impressaoDaMontagem`: o objeto é gravado
 * no armazenamento **antes** da transação que congela, e entre as duas coisas o
 * título, o nome da empresa ou uma condição ainda aberta podem mudar. A
 * transação recompara esta impressão e recusa o congelamento em vez de registrar
 * um documento que discorda das colunas.
 *
 * Entram todos os campos que o documento mostra, inclusive o cabeçalho e os
 * itens da proposta de origem. `atualizado_em` não entra: ele muda por escrita
 * que não altera nada do conteúdo.
 */
export function impressaoDoContrato(dados: {
  codigo: string;
  titulo: string;
  empresaNome: string;
  empresaCnpj: string | null;
  versao: VersaoContratoBruta;
  propostaCodigo: string | null;
  propostaVersaoNumero: number | null;
  itens: readonly ItemMontado[];
  totais: TotaisDaVersao;
}): string {
  const { versao, itens, totais } = dados;
  const partes = [
    dados.codigo,
    dados.titulo,
    dados.empresaNome,
    dados.empresaCnpj,
    dados.propostaCodigo,
    dados.propostaVersaoNumero,
    versao.id,
    versao.numero,
    versao.tipo,
    versao.proposta_versao_id,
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
    versao.alteracao_resumo,
    versao.exige_aceite,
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

/** As condições contratuais, em pares rótulo/valor. Sem validade: ela é da proposta. */
function condicoes(versao: VersaoContratoBruta): string {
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
  ];

  return linhas
    .map(([rotulo, valor]) => `        <div><dt>${texto(rotulo)}</dt><dd>${texto(valor)}</dd></div>`)
    .join('\n');
}

/**
 * Renderiza o documento da versão do contrato e calcula o sha256 do que foi
 * renderizado.
 *
 * Função pura: recebe os dados já lidos, não toca banco nem armazenamento.
 * Quem grava é `enviarContrato`.
 */
export function documentoDoContrato(
  dados: DadosDoContrato,
  agora: Date,
): DocumentoContratoGerado {
  const { versao, itens, totais } = dados;
  const geradoEm = agora.toISOString();
  const cnpj = dados.empresaCnpj ? formatarCnpj(dados.empresaCnpj) : null;
  const origem =
    dados.propostaCodigo === null
      ? null
      : `Proposta ${dados.propostaCodigo}${
          dados.propostaVersaoNumero === null ? '' : `, versão ${dados.propostaVersaoNumero}`
        }`;

  const html = `<!doctype html>
<html lang="pt-BR">
<head>
<meta charset="utf-8" />
<title>Contrato ${texto(dados.codigo)} — versão ${texto(versao.numero)}</title>
<style>
${ESTILO_DOCUMENTO}
</style>
</head>
<body>
<main>
  <header class="cabecalho">
    <h1>Contrato ${texto(dados.codigo)}</h1>
    <p class="meta">Versão ${texto(versao.numero)} · ${texto(versao.tipo === 'ORIGINAL' ? 'instrumento original' : versao.tipo === 'ADITIVO' ? 'aditivo' : 'renovação')} · ${texto(dados.titulo)}</p>
    <p class="meta">${texto(dados.empresaNome)}${cnpj ? ` · CNPJ ${texto(cnpj)}` : ''}</p>
${origem ? `    <p class="meta">${texto(origem)}</p>\n` : ''}  </header>
${
  versao.alteracao_resumo
    ? `
  <h2>O que esta versão altera</h2>
  <div class="texto">
${paragrafos(versao.alteracao_resumo)}
  </div>`
    : ''
}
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

  <h2>Itens e valores acordados</h2>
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
    <p>Apresentado por ${texto(dados.apresentadoPor ?? 'equipe da Flex Auction')} em ${texto(
      dataHoraBR(geradoEm),
    )}.</p>
    <p>${texto(AVISO_ACEITE_NAO_E_ASSINATURA)}</p>
    <p>
      A vigência começa no registro do aceite. O acesso ao sistema de leilões depende de
      provisionamento da infraestrutura e de permissão individual: contrato vigente, por si, não
      libera o acesso.
    </p>
  </footer>
</main>
</body>
</html>
`;

  const conteudo = new TextEncoder().encode(html);
  return {
    conteudo,
    tipoMime: TIPO_MIME_DOCUMENTO_CONTRATO,
    sha256: createHash('sha256').update(conteudo).digest('hex'),
    geradoEm,
  };
}
