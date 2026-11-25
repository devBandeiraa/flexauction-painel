/**
 * Adaptador de desenvolvimento do armazenamento: disco local, pasta privada.
 *
 * A pasta é `var/documentos/` (configurável), **fora de `public/`**. Isso não é
 * detalhe de organização: qualquer coisa dentro de `public/` do Next é servida
 * por URL pública, e o documento societário de um interessado passaria a estar
 * a um palpite de distância. Por isso o adaptador recusa raiz dentro de
 * `public` ao iniciar.
 *
 * Recusa iniciar em produção, como toda porta sem fornecedor contratado: disco
 * local de uma instância não é armazenamento de documento de cliente.
 */
import { createHash } from 'node:crypto';
import { mkdirSync, readFileSync, rmSync, statSync, writeFileSync, existsSync } from 'node:fs';
import { dirname, join, resolve, sep } from 'node:path';
import { log } from '../../log.ts';
import { recusarEmProducao } from '../porta.ts';
import {
  ArquivoNaoEncontradoError,
  validarChave,
  type ArquivoGravado,
  type ArquivoLido,
  type ArquivoParaGravar,
  type PortaArmazenamento,
} from './porta.ts';

export const VARIAVEL_ADAPTADOR = 'ARMAZENAMENTO_ADAPTADOR';
export const INTEGRACAO = 'armazenamento de documentos';

export type PortaArmazenamentoLocal = PortaArmazenamento & {
  /** Raiz em uso, absoluta. Serve ao diagnóstico e ao teste. */
  raiz(): string;
  /** Apaga tudo. Só para teste e para limpar massa local. */
  limpar(): void;
};

/** O tipo MIME é guardado ao lado do arquivo, porque disco não tem metadado. */
type Metadado = { tipoMime: string };

export class RaizPublicaError extends Error {
  constructor(raiz: string) {
    super(
      `A raiz do armazenamento (${raiz}) está dentro de uma pasta pública. ` +
        'Documento em pasta pública é documento servido por URL, o que a seção 8 proíbe.',
    );
    this.name = 'RaizPublicaError';
  }
}

export function criarArmazenamentoLocal(opcoes?: { raiz?: string }): PortaArmazenamentoLocal {
  recusarEmProducao(INTEGRACAO, VARIAVEL_ADAPTADOR);

  const raizAbsoluta = resolve(opcoes?.raiz ?? join('var', 'documentos'));
  const segmentos = raizAbsoluta.split(sep);
  if (segmentos.includes('public') || segmentos.includes('static')) {
    throw new RaizPublicaError(raizAbsoluta);
  }

  /**
   * Caminho do objeto, com a conferência que não depende da validação da chave.
   * Validar a chave já barra `..`; resolver e comparar com a raiz é a segunda
   * barreira, a que sobrevive a um erro na primeira.
   */
  function caminhoDe(chave: string): string {
    validarChave(chave);
    const caminho = resolve(raizAbsoluta, chave);
    if (caminho !== raizAbsoluta && !caminho.startsWith(raizAbsoluta + sep)) {
      throw new ArquivoNaoEncontradoError(chave);
    }
    return caminho;
  }

  function caminhoMeta(chave: string): string {
    return `${caminhoDe(chave)}.meta.json`;
  }

  return {
    adaptador: 'local',
    realizaOperacaoReal: false,

    async gravar(arquivo: ArquivoParaGravar): Promise<ArquivoGravado> {
      const caminho = caminhoDe(arquivo.chave);
      mkdirSync(dirname(caminho), { recursive: true });
      writeFileSync(caminho, arquivo.conteudo);
      const meta: Metadado = { tipoMime: arquivo.tipoMime };
      writeFileSync(caminhoMeta(arquivo.chave), JSON.stringify(meta), 'utf8');

      const sha256 = createHash('sha256').update(arquivo.conteudo).digest('hex');
      // Log sem nada do conteúdo: documento é dado pessoal (seção 8).
      log.info('armazenamento.gravado', {
        adaptador: 'local',
        chave: arquivo.chave,
        tamanhoBytes: arquivo.conteudo.byteLength,
      });

      return {
        chave: arquivo.chave,
        tamanhoBytes: arquivo.conteudo.byteLength,
        sha256,
        adaptador: 'local',
        gravadoEm: new Date().toISOString(),
      };
    },

    async ler(chave: string): Promise<ArquivoLido> {
      const caminho = caminhoDe(chave);
      if (!existsSync(caminho)) throw new ArquivoNaoEncontradoError(chave);
      const conteudo = new Uint8Array(readFileSync(caminho));
      let tipoMime = 'application/octet-stream';
      try {
        const meta = JSON.parse(readFileSync(caminhoMeta(chave), 'utf8')) as Metadado;
        if (typeof meta.tipoMime === 'string') tipoMime = meta.tipoMime;
      } catch {
        // Metadado perdido não impede a leitura; o tipo vem da coluna do banco.
      }
      return { chave, conteudo, tipoMime, tamanhoBytes: conteudo.byteLength };
    },

    async existe(chave: string): Promise<boolean> {
      try {
        return statSync(caminhoDe(chave)).isFile();
      } catch {
        return false;
      }
    },

    async remover(chave: string): Promise<void> {
      const caminho = caminhoDe(chave);
      rmSync(caminho, { force: true });
      rmSync(caminhoMeta(chave), { force: true });
      log.info('armazenamento.removido', { adaptador: 'local', chave });
    },

    raiz: () => raizAbsoluta,
    limpar: () => rmSync(raizAbsoluta, { recursive: true, force: true }),
  };
}
