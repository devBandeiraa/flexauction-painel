/**
 * Porta de armazenamento privado de arquivos (seções 4.4 e 8).
 *
 * O resto do sistema só conhece `PortaArmazenamento`. Nenhum provedor foi
 * contratado (ver "Pendências humanas"): o adaptador `local` grava em pasta
 * privada de desenvolvimento e recusa iniciar em produção.
 *
 * Três regras são da porta, não do adaptador, porque valem para qualquer
 * provedor e precisam ser cobradas uma vez só:
 *
 *   1. **a porta não devolve URL.** Nem o adaptador local nem um futuro
 *      adaptador de nuvem expõem endereço de leitura direta. O arquivo sai pelo
 *      servidor da aplicação, que confere sessão, organização e permissão antes
 *      de ler um byte. É o que a seção 8 quer com "não disponibilizar
 *      documentos por URL pública";
 *   2. **a chave é validada aqui.** `://`, `..`, barra inicial, barra dupla e
 *      caractere de controle são recusados. O banco repete parte da regra em
 *      CHECK, e os dois juntos são o que impede um nome de arquivo vindo do
 *      navegador de virar caminho de sistema;
 *   3. **a chave nunca carrega o nome que o usuário digitou.** Ela é montada a
 *      partir de ids opacos; o nome original vive em coluna, para a tela mostrar
 *      e o download renomear.
 */
import type { Porta } from '../porta.ts';

/** Conteúdo gravado, com o que o adaptador precisa saber para guardá-lo. */
export type ArquivoParaGravar = {
  chave: string;
  conteudo: Uint8Array;
  tipoMime: string;
};

export type ArquivoGravado = {
  chave: string;
  tamanhoBytes: number;
  /** sha256 em hexadecimal, calculado sobre o conteúdo gravado. */
  sha256: string;
  adaptador: string;
  gravadoEm: string;
};

export type ArquivoLido = {
  chave: string;
  conteudo: Uint8Array;
  tipoMime: string;
  tamanhoBytes: number;
};

export type PortaArmazenamento = Porta & {
  gravar(arquivo: ArquivoParaGravar): Promise<ArquivoGravado>;
  /** Lê o conteúdo. Lança `ArquivoNaoEncontradoError` quando a chave não existe. */
  ler(chave: string): Promise<ArquivoLido>;
  existe(chave: string): Promise<boolean>;
  /**
   * Remove o objeto. Usado só por retenção e descarte (seção 8) — substituir
   * documento cria versão nova e **mantém** a anterior.
   */
  remover(chave: string): Promise<void>;
};

export class ChaveInvalidaError extends Error {
  readonly chave: string;
  constructor(chave: string, motivo: string) {
    super(`Chave de armazenamento inválida (${motivo}): ${chave}`);
    this.name = 'ChaveInvalidaError';
    this.chave = chave;
  }
}

export class ArquivoNaoEncontradoError extends Error {
  readonly chave: string;
  constructor(chave: string) {
    super(`Arquivo não encontrado no armazenamento: ${chave}`);
    this.name = 'ArquivoNaoEncontradoError';
    this.chave = chave;
  }
}

const TAMANHO_MAXIMO_CHAVE = 400;

/**
 * Valida a chave. Lança `ChaveInvalidaError` no primeiro problema.
 *
 * A lista é de recusa, não de permissão branda: qualquer coisa fora de
 * `[a-z0-9._/-]` cai fora. Chave é identificador interno montado por nós, então
 * apertar aqui não custa funcionalidade — e é o que impede `..%2f`, barra
 * invertida do Windows, byte nulo e nome com espaço de virar problema no
 * adaptador que vier depois.
 */
export function validarChave(chave: string): void {
  if (chave.length === 0) throw new ChaveInvalidaError(chave, 'vazia');
  if (chave.length > TAMANHO_MAXIMO_CHAVE) throw new ChaveInvalidaError(chave, 'longa demais');
  if (chave.includes('://')) throw new ChaveInvalidaError(chave, 'parece uma URL');
  if (chave.includes('..')) throw new ChaveInvalidaError(chave, 'travessia de caminho');
  if (chave.startsWith('/')) throw new ChaveInvalidaError(chave, 'caminho absoluto');
  if (chave.includes('//')) throw new ChaveInvalidaError(chave, 'segmento vazio');
  if (chave.endsWith('/')) throw new ChaveInvalidaError(chave, 'termina em barra');
  if (!/^[a-z0-9][a-z0-9._/-]*$/.test(chave)) {
    throw new ChaveInvalidaError(chave, 'caractere fora de [a-z0-9._/-]');
  }
}

/** A chave é válida? Versão sem exceção, para teste e para ramo de decisão. */
export function chaveValida(chave: string): boolean {
  try {
    validarChave(chave);
    return true;
  } catch {
    return false;
  }
}

/** Extensão derivada do tipo MIME aceito. Não confia no nome enviado. */
const EXTENSAO_POR_MIME: Record<string, string> = {
  'application/pdf': 'pdf',
  'image/jpeg': 'jpg',
  'image/png': 'png',
  // O instantâneo da versão de proposta (tarefa 3.12b). Não é arquivo que
  // alguém envia: é documento que a aplicação gera no congelamento.
  'text/html': 'html',
};

export function extensaoDoMime(tipoMime: string): string {
  return EXTENSAO_POR_MIME[tipoMime] ?? 'bin';
}

/**
 * Monta a chave de uma versão de documento.
 *
 * Só ids opacos e a extensão derivada do MIME entram. O nome que a pessoa
 * enviou não participa: ele é dado de exibição, e nome de arquivo vindo do
 * navegador é entrada hostil — `../../`, dois pontos, byte nulo e 300
 * caracteres de acentuação todos já apareceram em algum upload do mundo.
 */
export function chaveDaVersao(entrada: {
  organizationId: string;
  documentoId: string;
  numero: number;
  tipoMime: string;
}): string {
  const { organizationId, documentoId, numero, tipoMime } = entrada;
  if (!Number.isInteger(numero) || numero < 1) {
    throw new ChaveInvalidaError(String(numero), 'número de versão inválido');
  }
  const chave = [
    'organizacoes',
    organizationId.toLowerCase(),
    'documentos',
    documentoId.toLowerCase(),
    `v${numero}.${extensaoDoMime(tipoMime)}`,
  ].join('/');
  validarChave(chave);
  return chave;
}

/**
 * Chave de uma versão de documento pelo id da própria versão.
 *
 * Existe porque a chave precisa ser conhecida **antes** da transação que
 * decide o número da versão: o arquivo vai para o armazenamento primeiro, e o
 * número só pode ser lido e gravado dentro da transação, senão dois envios
 * simultâneos calculam o mesmo número (D-212, D-272). O id da versão nasce no
 * servidor, é único e não depende de leitura nenhuma — então serve de nome.
 *
 * Mesma regra de `chaveDaVersao` no resto: só ids opacos e a extensão derivada
 * do MIME, nunca o nome que o navegador mandou.
 */
export function chaveDaVersaoPorId(entrada: {
  organizationId: string;
  versaoId: string;
  tipoMime: string;
}): string {
  const { organizationId, versaoId, tipoMime } = entrada;
  const chave = [
    'organizacoes',
    organizationId.toLowerCase(),
    'documentos',
    'versoes',
    `${versaoId.toLowerCase()}.${extensaoDoMime(tipoMime)}`,
  ].join('/');
  validarChave(chave);
  return chave;
}

/**
 * Monta a chave do documento de uma versão de proposta (tarefa 3.12b).
 *
 * Mora aqui, ao lado de `chaveDaVersao`, porque a regra da chave é da porta: só
 * ids opacos, extensão derivada do MIME, e a mesma validação. O que muda em
 * relação ao dossiê é o prefixo — `propostas/` e não `documentos/` —, para que
 * uma retenção futura possa tratar os dois conjuntos por caminho.
 *
 * **E o hash entra no nome do arquivo**, o que `chaveDaVersao` não faz. A
 * razão é a ordem de escrita do envio: o objeto é gravado **antes** da
 * transação que congela, e duas tentativas simultâneas da mesma versão — dois
 * cliques, duas abas — chegariam à mesma chave. A que perdesse a corrida
 * sobrescreveria, depois do congelamento, o arquivo que a vencedora acabou de
 * registrar: a coluna `documento_sha256` passaria a resumir bytes que não
 * estão mais lá, e o gatilho de imutabilidade impede corrigir. Com o hash no
 * nome, cada tentativa escreve o próprio objeto e a perdedora deixa só um
 * órfão.
 *
 * O `organizationId` é minusculizado, e isso só é seguro porque `novoId`
 * gera hexadecimal minúsculo: ids que diferissem apenas na caixa
 * compartilhariam prefixo.
 */
export function chaveDaVersaoDeProposta(entrada: {
  organizationId: string;
  propostaId: string;
  numero: number;
  tipoMime: string;
  /** sha256 do conteúdo. Entra no nome para que a chave não se repita. */
  sha256: string;
}): string {
  const { organizationId, propostaId, numero, tipoMime, sha256 } = entrada;
  if (!Number.isInteger(numero) || numero < 1) {
    throw new ChaveInvalidaError(String(numero), 'número de versão inválido');
  }
  if (!/^[0-9a-f]{64}$/.test(sha256)) {
    throw new ChaveInvalidaError(sha256, 'sha256 inválido');
  }
  const chave = [
    'organizacoes',
    organizationId.toLowerCase(),
    'propostas',
    propostaId.toLowerCase(),
    `v${numero}-${sha256.slice(0, 16)}.${extensaoDoMime(tipoMime)}`,
  ].join('/');
  validarChave(chave);
  return chave;
}

/**
 * Monta a chave do documento de uma versão de contrato (tarefa 3.14b).
 *
 * Mesma regra de `chaveDaVersaoDeProposta`, inclusive o hash no nome do
 * arquivo e a razão dele — o objeto é gravado antes da transação que congela, e
 * duas tentativas simultâneas da mesma versão chegariam à mesma chave; a que
 * perdesse a corrida sobrescreveria o arquivo que a vencedora registrou, e o
 * gatilho de imutabilidade impede corrigir. O que muda é o prefixo,
 * `contratos/`, para que uma retenção futura trate os três conjuntos (dossiê,
 * propostas, contratos) por caminho.
 */
export function chaveDaVersaoDeContrato(entrada: {
  organizationId: string;
  contratoId: string;
  numero: number;
  tipoMime: string;
  /** sha256 do conteúdo. Entra no nome para que a chave não se repita. */
  sha256: string;
}): string {
  const { organizationId, contratoId, numero, tipoMime, sha256 } = entrada;
  if (!Number.isInteger(numero) || numero < 1) {
    throw new ChaveInvalidaError(String(numero), 'número de versão inválido');
  }
  if (!/^[0-9a-f]{64}$/.test(sha256)) {
    throw new ChaveInvalidaError(sha256, 'sha256 inválido');
  }
  const chave = [
    'organizacoes',
    organizationId.toLowerCase(),
    'contratos',
    contratoId.toLowerCase(),
    `v${numero}-${sha256.slice(0, 16)}.${extensaoDoMime(tipoMime)}`,
  ].join('/');
  validarChave(chave);
  return chave;
}
