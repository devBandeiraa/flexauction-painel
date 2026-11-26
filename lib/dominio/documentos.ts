/**
 * Documentos do cadastro: estado, catálogo de tipos e limites de arquivo.
 *
 * A seção 7 dá quatro estados ao documento — pendente, aprovado, recusado e
 * reenviar — e a seção 4.4 pede histórico de versões. O banco guarda a
 * **decisão sobre cada versão** (`documento_versoes.decisao`), que é histórico
 * imutável, e o estado do documento é derivado da versão atual aqui. Guardar
 * um `status` no dossiê em paralelo repetiria o erro que D-006 evita no lead:
 * duas colunas sincronizadas à mão divergem em silêncio.
 *
 * O quinto estado que a tela precisa, `AUSENTE`, não é do banco: é a ausência
 * de dossiê diante de uma exigência do catálogo. Ele existe neste módulo para
 * a Central poder dizer "falta enviar" sem inventar linha no banco.
 */

/** Decisões possíveis sobre uma versão (coluna `decisao`). */
export const DECISOES_DOCUMENTO = ['APROVADO', 'RECUSADO', 'REENVIAR'] as const;
export type DecisaoDocumento = (typeof DECISOES_DOCUMENTO)[number];

/**
 * Estados do documento (seção 7), mais `AUSENTE` para exigência sem envio.
 * `PENDENTE` é versão enviada e ainda não analisada.
 */
export const STATUS_DOCUMENTO = [
  'AUSENTE',
  'PENDENTE',
  'APROVADO',
  'RECUSADO',
  'REENVIAR',
] as const;
export type StatusDocumento = (typeof STATUS_DOCUMENTO)[number];

/** Resultado da varredura antivírus (coluna `antivirus_status`). */
export const STATUS_ANTIVIRUS = [
  'PENDENTE',
  'LIMPO',
  'INFECTADO',
  'ERRO',
  'NAO_VERIFICADO',
] as const;
export type StatusAntivirus = (typeof STATUS_ANTIVIRUS)[number];

/** Faixas de obrigatoriedade do catálogo (coluna `obrigatoriedade`). */
export const OBRIGATORIEDADES = ['OBRIGATORIO', 'CONDICIONAL', 'OPCIONAL'] as const;
export type Obrigatoriedade = (typeof OBRIGATORIEDADES)[number];

/**
 * A obrigatoriedade do catálogo como faixa tipada.
 *
 * A coluna é texto configurável pelo Painel, então valor fora do catálogo é
 * possível. Ele cai em `CONDICIONAL`: não cobra o que não se sabe exigido, e
 * também não finge que é dispensável.
 */
export function obrigatoriedadeConhecida(valor: string | null | undefined): Obrigatoriedade {
  return (OBRIGATORIEDADES as readonly string[]).includes(valor ?? '')
    ? (valor as Obrigatoriedade)
    : 'CONDICIONAL';
}

export const ROTULO_OBRIGATORIEDADE: Record<Obrigatoriedade, string> = {
  OBRIGATORIO: 'Obrigatório',
  CONDICIONAL: 'Condicional',
  OPCIONAL: 'Opcional',
};

/**
 * O que cada obrigatoriedade significa na prática, em uma frase.
 *
 * Mora no domínio, e não na visão da tela, porque a tela de configuração é
 * `'use client'`: qualquer módulo que ela importe por **valor** entra no pacote
 * do navegador, e a visão puxa o banco por dois níveis de import. Foi o defeito
 * D-111, e desta vez quem o pegou foi o build.
 */
export const AJUDA_OBRIGATORIEDADE: Record<Obrigatoriedade, string> = {
  OBRIGATORIO: 'Todo cadastro precisa enviar. A falta dele segura a análise.',
  CONDICIONAL: 'Exigido só em certos casos. A condição aparece na tela do interessado.',
  OPCIONAL: 'Pode ser enviado, mas nunca é cobrado.',
};

/** Escopo do tipo de documento (coluna `escopo`). */
export const ESCOPOS_DOCUMENTO = ['EMPRESA', 'REPRESENTANTE'] as const;
export type EscopoDocumento = (typeof ESCOPOS_DOCUMENTO)[number];

export const ROTULO_ESCOPO: Record<EscopoDocumento, string> = {
  EMPRESA: 'Da empresa',
  REPRESENTANTE: 'Do representante',
};

/** Ações registradas em `documento_acessos`. */
export const ACOES_ACESSO = [
  'LINK_EMITIDO',
  'VISUALIZACAO',
  'DOWNLOAD',
  'ACESSO_RECUSADO',
] as const;
export type AcaoAcesso = (typeof ACOES_ACESSO)[number];

/**
 * Chaves do catálogo inicial semeado por `008_documentos.sql`.
 *
 * A lista é configurável pelo Painel (seção 4.4), então o código não pode
 * depender de um tipo existir — só `OUTROS` e os dois obrigatórios são citados
 * em texto de tela. Esta constante serve ao teste de schema, que compara o que
 * a migração semeia com o que o código espera encontrar.
 */
export const TIPOS_DOCUMENTO_INICIAIS = [
  'CARTAO_CNPJ',
  'CONTRATO_SOCIAL',
  'DOCUMENTO_REPRESENTANTE',
  'COMPROVANTE_ENDERECO',
  'PROCURACAO',
  'OUTROS',
] as const;

/** Formatos aceitos por padrão (seção 4.4: "por exemplo PDF, JPG e PNG"). */
export const FORMATOS_MIME_PADRAO = [
  'application/pdf',
  'image/jpeg',
  'image/png',
] as const;

/**
 * Extensão aceita para cada tipo MIME.
 *
 * A validação olha os dois: o navegador manda o MIME que quiser, e a extensão
 * sozinha não diz nada sobre o conteúdo. O conteúdo em si é conferido pela
 * assinatura do arquivo em `lib/documentos/arquivo.ts` (tarefa 2.11).
 */
export const EXTENSOES_POR_MIME: Record<string, readonly string[]> = {
  'application/pdf': ['pdf'],
  'image/jpeg': ['jpg', 'jpeg'],
  'image/png': ['png'],
};

/** Versão como o estado do documento a vê. */
export type VersaoParaStatus = {
  decisao: DecisaoDocumento | null;
};

/**
 * Estado do documento agora, a partir da versão atual.
 * Sem versão atual, o documento está `AUSENTE` — exigência sem envio.
 */
export function statusDoDocumento(versaoAtual: VersaoParaStatus | null | undefined): StatusDocumento {
  if (!versaoAtual) return 'AUSENTE';
  return versaoAtual.decisao ?? 'PENDENTE';
}

type DefinicaoStatus = {
  /** O que o interessado lê na Central. */
  rotuloPublico: string;
  /** Frase curta que explica o que ele deve fazer, se for o caso. */
  descricaoPublica: string;
  /** Rótulo para a equipe, no Painel. */
  rotuloInterno: string;
  /** O interessado precisa enviar (novo ou substituto) neste estado? */
  exigeAcaoDoCliente: boolean;
  /** Conta como entregue para a conferência de documentação obrigatória? */
  satisfazExigencia: boolean;
};

const MAPA: Record<StatusDocumento, DefinicaoStatus> = {
  AUSENTE: {
    rotuloPublico: 'Não enviado',
    descricaoPublica: 'Envie este documento para seguir com a análise.',
    rotuloInterno: 'Não enviado',
    exigeAcaoDoCliente: true,
    satisfazExigencia: false,
  },
  PENDENTE: {
    rotuloPublico: 'Em análise',
    descricaoPublica: 'Recebemos o arquivo. A equipe Flex vai conferir.',
    rotuloInterno: 'Aguardando análise',
    exigeAcaoDoCliente: false,
    // Enviado e ainda não analisado não satisfaz a exigência, mas também não
    // pede nada do interessado: ele já fez a parte dele.
    satisfazExigencia: false,
  },
  APROVADO: {
    rotuloPublico: 'Aprovado',
    descricaoPublica: 'Documento conferido pela equipe Flex.',
    rotuloInterno: 'Aprovado',
    exigeAcaoDoCliente: false,
    satisfazExigencia: true,
  },
  RECUSADO: {
    rotuloPublico: 'Recusado',
    descricaoPublica: 'O documento não pôde ser aceito. Veja o motivo e envie outro.',
    rotuloInterno: 'Recusado',
    exigeAcaoDoCliente: true,
    satisfazExigencia: false,
  },
  REENVIAR: {
    rotuloPublico: 'Reenvio necessário',
    descricaoPublica: 'Precisamos de uma nova cópia deste documento. Veja o motivo.',
    rotuloInterno: 'Reenvio solicitado',
    exigeAcaoDoCliente: true,
    satisfazExigencia: false,
  },
};

function definicao(status: StatusDocumento): DefinicaoStatus {
  const encontrada = MAPA[status];
  if (!encontrada) throw new Error(`Status de documento desconhecido: ${status}`);
  return encontrada;
}

/** O que o interessado lê (seções 4.6 e 5.2). */
export function rotuloPublicoDocumento(status: StatusDocumento): string {
  return definicao(status).rotuloPublico;
}

/** A frase de orientação que acompanha o rótulo na Central. */
export function descricaoPublicaDocumento(status: StatusDocumento): string {
  return definicao(status).descricaoPublica;
}

/** O que a equipe lê no Painel. */
export function rotuloInternoDocumento(status: StatusDocumento): string {
  return definicao(status).rotuloInterno;
}

/** Documento neste estado espera envio ou substituição pelo interessado. */
export function exigeAcaoDoCliente(status: StatusDocumento): boolean {
  return definicao(status).exigeAcaoDoCliente;
}

/**
 * Documento neste estado cumpre a exigência do catálogo.
 * Só `APROVADO` cumpre: documento em análise ainda pode ser recusado, e tratar
 * "enviado" como "cumprido" deixaria passar cadastro com documentação não
 * conferida.
 */
export function satisfazExigencia(status: StatusDocumento): boolean {
  return definicao(status).satisfazExigencia;
}

/**
 * O arquivo pode ser entregue a quem pede?
 *
 * Arquivo infectado nunca sai, e arquivo ainda não varrido também não: entregar
 * antes da varredura é entregar o que o antivírus existe para barrar. `ERRO` e
 * `NAO_VERIFICADO` liberam porque significam "não há varredura disponível", e
 * aí a decisão é de política, não de código — sem fornecedor configurado,
 * barrar todo documento deixaria a plataforma inutilizável em
 * desenvolvimento. O estado aparece na tela em todos os casos.
 */
export function arquivoLiberavel(status: StatusAntivirus): boolean {
  return status === 'LIMPO' || status === 'ERRO' || status === 'NAO_VERIFICADO';
}

/** Vale avisar a equipe de que o arquivo não passou por varredura confiável. */
export function varreduraInconclusiva(status: StatusAntivirus): boolean {
  return status === 'ERRO' || status === 'NAO_VERIFICADO';
}

/**
 * Guardas de valor vindo do banco ou da requisição.
 *
 * Existem aqui, e não em cada módulo que precisa, pelo mesmo motivo que
 * `eStatusLead` e `eStatusPendencia` existem nos seus domínios: a lista de
 * valores válidos é uma só. Sem elas, cada chamador escrevia o predicado de
 * novo — ou pior, contornava a falta com `as never`, que é o que
 * `visao-documentos.ts` fazia ao derivar o estado de uma coluna de texto.
 */
export function eDecisaoDocumento(valor: unknown): valor is DecisaoDocumento {
  return typeof valor === 'string' && (DECISOES_DOCUMENTO as readonly string[]).includes(valor);
}

export function eStatusDocumento(valor: unknown): valor is StatusDocumento {
  return typeof valor === 'string' && (STATUS_DOCUMENTO as readonly string[]).includes(valor);
}

/**
 * Decisão como o estado do documento a enxerga, a partir de texto do banco.
 * Valor desconhecido vira `null`, que `statusDoDocumento` lê como `PENDENTE`:
 * documento com decisão ilegível não pode contar como aprovado.
 */
export function decisaoDoBanco(valor: unknown): DecisaoDocumento | null {
  return eDecisaoDocumento(valor) ? valor : null;
}

/**
 * Formatos aceitos por um tipo do catálogo, a partir do JSON gravado em
 * `tipos_documento.formatos_mime`.
 *
 * Existia três vezes — no envio, na tela do cadastro e no catálogo — com o
 * mesmo corpo e três comentários dizendo a mesma coisa. Mora aqui porque é
 * leitura de coluna do catálogo, do mesmo jeito que `obrigatoriedadeConhecida`.
 *
 * JSON quebrado devolve lista vazia, que é o lado seguro do erro: o envio
 * recusa por formato em vez de aceitar qualquer arquivo.
 */
export function formatosDeJson(json: string | null | undefined): string[] {
  if (!json) return [];
  try {
    const lista = JSON.parse(json) as unknown;
    if (Array.isArray(lista) && lista.every((x) => typeof x === 'string')) return lista;
  } catch {
    // Catálogo ilegível não libera formato nenhum.
  }
  return [];
}
