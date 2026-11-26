/**
 * Validação do arquivo enviado: formato e tamanho (seção 4.4).
 *
 * Três conferências independentes, e as três precisam concordar:
 *
 *   1. **o tipo declarado** (`Content-Type` da parte do formulário) está na
 *      lista do tipo de documento;
 *   2. **a extensão** do nome enviado corresponde ao tipo declarado;
 *   3. **o conteúdo** começa com a assinatura do formato declarado.
 *
 * A terceira é a que importa de verdade: o navegador declara o tipo que quiser,
 * e renomear `payload.html` para `cartao.pdf` é o caminho mais curto para um
 * XSS armazenado — o arquivo volta pela rota de download e, sem a conferência,
 * voltaria como HTML. As duas primeiras ficam porque dão mensagem de erro útil
 * a quem escolheu o arquivo errado, antes de olhar bytes.
 *
 * O tamanho tem dois tetos: o do tipo de documento, quando configurado, e o
 * global de `DOCUMENTO_TAMANHO_MAXIMO_BYTES`. Vale o menor.
 */
import { createHash } from 'node:crypto';
import { config } from '../config/ambiente.ts';
import { EXTENSOES_POR_MIME, FORMATOS_MIME_PADRAO } from '../dominio/documentos.ts';

export type MotivoRecusaArquivo =
  | 'vazio'
  | 'formato_nao_aceito'
  | 'extensao_divergente'
  | 'conteudo_divergente'
  | 'grande_demais'
  | 'nome_invalido';

export type ArquivoRecebido = {
  nomeOriginal: string;
  tipoMime: string;
  conteudo: Uint8Array;
};

export type ArquivoAceito = {
  nomeOriginal: string;
  tipoMime: string;
  tamanhoBytes: number;
  sha256: string;
};

export type ResultadoArquivo =
  | { ok: true; arquivo: ArquivoAceito }
  | { ok: false; motivo: MotivoRecusaArquivo; detalhe?: string };

/** Assinatura inicial de cada formato aceito. */
const ASSINATURAS: Record<string, readonly number[][]> = {
  'application/pdf': [[0x25, 0x50, 0x44, 0x46]], // %PDF
  'image/jpeg': [[0xff, 0xd8, 0xff]],
  'image/png': [[0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]],
};

/**
 * A aplicação sabe conferir o conteúdo deste formato?
 *
 * Lido de `ASSINATURAS` — a tabela que `validarArquivo` de fato consulta —, e
 * não da tabela de extensões: o catálogo de documentos (tarefa 3.7) usa este
 * predicado para não anunciar formato que o envio sempre recusaria, e derivar a
 * lista da tabela errada deixaria as duas divergirem em silêncio.
 */
export function formatoVerificavel(tipoMime: string): boolean {
  const mime = tipoMime.split(';')[0]!.trim().toLowerCase();
  return Boolean(ASSINATURAS[mime]) && (EXTENSOES_POR_MIME[mime]?.length ?? 0) > 0;
}

/** Formatos que a aplicação sabe conferir, na ordem da tabela de assinaturas. */
export function formatosVerificaveis(): string[] {
  return Object.keys(ASSINATURAS).filter((mime) => formatoVerificavel(mime));
}

function comecaCom(conteudo: Uint8Array, assinatura: readonly number[]): boolean {
  if (conteudo.byteLength < assinatura.length) return false;
  return assinatura.every((byte, i) => conteudo[i] === byte);
}

/** O conteúdo tem a assinatura do formato declarado? */
export function conteudoCorrespondeAoTipo(conteudo: Uint8Array, tipoMime: string): boolean {
  const assinaturas = ASSINATURAS[tipoMime];
  if (!assinaturas) return false;
  return assinaturas.some((a) => comecaCom(conteudo, a));
}

/** Extensão do nome, em minúsculas e sem o ponto. Vazia quando não houver. */
export function extensaoDoNome(nome: string): string {
  const ponto = nome.lastIndexOf('.');
  if (ponto <= 0 || ponto === nome.length - 1) return '';
  return nome.slice(ponto + 1).toLowerCase();
}

const CODIGO_ESPACO = 32;
const CODIGO_DELETE = 127;

/**
 * Tira caractere de controle, que é a entrada hostil clássica em nome de
 * arquivo: quebra de linha para injetar cabeçalho, byte nulo para truncar
 * caminho em biblioteca nativa.
 *
 * Feito por ponto de código, e não por classe de regex, para o arquivo-fonte
 * não precisar carregar byte de controle literal.
 */
export function semControle(texto: string): string {
  return [...texto]
    .filter((caractere) => {
      const codigo = caractere.codePointAt(0) ?? 0;
      return codigo >= CODIGO_ESPACO && codigo !== CODIGO_DELETE;
    })
    .join('');
}

/**
 * Limpa o nome para exibição e para o cabeçalho de download.
 *
 * O nome original é dado do cliente e vai para a tela; o que não pode é entrar
 * em caminho de arquivo (a chave de armazenamento não o usa) nem quebrar o
 * cabeçalho `Content-Disposition`.
 */
export function nomeExibivel(nome: string): string {
  const limpo = semControle(nome)
    // Separador de caminho vira hífen: o nome não é caminho, e o dossiê não
    // reproduz a pasta de onde o arquivo veio.
    .replace(/[/\\]/g, '-')
    // Aspas quebrariam `Content-Disposition: attachment; filename="..."`.
    .replace(/"/g, '')
    // Espaço em sequência colapsa; espaço simples continua valendo, porque
    // "contrato social.pdf" é nome legítimo.
    .replace(/\s+/g, ' ')
    .trim();
  return limpo.slice(0, 180);
}

/** Teto efetivo: o menor entre o do tipo de documento e o global. */
export function tetoDeTamanho(tamanhoMaximoDoTipo?: number | null): number {
  const global = config.documentoTamanhoMaximoBytes;
  if (!tamanhoMaximoDoTipo || tamanhoMaximoDoTipo <= 0) return global;
  return Math.min(global, tamanhoMaximoDoTipo);
}

/**
 * Valida o arquivo contra os formatos aceitos e o teto de tamanho.
 *
 * `formatosAceitos` vem de `tipos_documento.formatos_mime`. Quando o catálogo
 * trouxer um tipo MIME que a aplicação não sabe conferir por assinatura, ele é
 * recusado: aceitar formato sem saber verificar o conteúdo é abrir o buraco que
 * a terceira conferência existe para fechar.
 */
export function validarArquivo(
  recebido: ArquivoRecebido,
  opcoes?: { formatosAceitos?: readonly string[]; tamanhoMaximoBytes?: number | null },
): ResultadoArquivo {
  const formatos = opcoes?.formatosAceitos ?? FORMATOS_MIME_PADRAO;
  const teto = tetoDeTamanho(opcoes?.tamanhoMaximoBytes);

  const nome = nomeExibivel(recebido.nomeOriginal);
  if (nome.length === 0) return { ok: false, motivo: 'nome_invalido' };

  if (recebido.conteudo.byteLength === 0) return { ok: false, motivo: 'vazio' };
  if (recebido.conteudo.byteLength > teto) {
    return { ok: false, motivo: 'grande_demais', detalhe: String(teto) };
  }

  const tipo = recebido.tipoMime.split(';')[0]!.trim().toLowerCase();
  if (!formatos.includes(tipo) || !ASSINATURAS[tipo]) {
    return { ok: false, motivo: 'formato_nao_aceito', detalhe: tipo };
  }

  const extensoes = EXTENSOES_POR_MIME[tipo] ?? [];
  if (!extensoes.includes(extensaoDoNome(nome))) {
    return { ok: false, motivo: 'extensao_divergente', detalhe: extensaoDoNome(nome) };
  }

  if (!conteudoCorrespondeAoTipo(recebido.conteudo, tipo)) {
    return { ok: false, motivo: 'conteudo_divergente' };
  }

  return {
    ok: true,
    arquivo: {
      nomeOriginal: nome,
      tipoMime: tipo,
      tamanhoBytes: recebido.conteudo.byteLength,
      sha256: createHash('sha256').update(recebido.conteudo).digest('hex'),
    },
  };
}

/** Mensagem para a tela. Diz o que corrigir, sem jargão de MIME. */
export function mensagemRecusaArquivo(motivo: MotivoRecusaArquivo, detalhe?: string): string {
  switch (motivo) {
    case 'vazio':
      return 'O arquivo está vazio.';
    case 'nome_invalido':
      return 'O nome do arquivo não é válido.';
    case 'formato_nao_aceito':
      return 'Formato não aceito. Envie PDF, JPG ou PNG.';
    case 'extensao_divergente':
      return 'A extensão do arquivo não corresponde ao formato dele.';
    case 'conteudo_divergente':
      return 'O conteúdo do arquivo não corresponde ao formato declarado.';
    case 'grande_demais': {
      const mb = detalhe ? Math.floor(Number(detalhe) / (1024 * 1024)) : null;
      return mb
        ? `O arquivo passa do limite de ${mb} MB.`
        : 'O arquivo passa do limite de tamanho.';
    }
  }
}
