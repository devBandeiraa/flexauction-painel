/**
 * A cópia imutável do contrato e o comprovante do aceite (seção 5.4; tarefa 4.10).
 *
 * ---------------------------------------------------------------------------
 * Dois documentos, e o que cada um é
 * ---------------------------------------------------------------------------
 *  * **a cópia do instrumento** é o arquivo gravado no armazenamento privado
 *    quando a versão foi congelada (`enviarContrato`). Ela não é gerada de novo
 *    aqui: é lida de onde está, conferida contra o `sha256` da coluna e
 *    entregue. Gerar o HTML outra vez a cada leitura seria produzir um
 *    documento parecido com o que a empresa aceitou, o que é o oposto de cópia
 *    imutável;
 *  * **o comprovante do aceite** é derivado da evidência gravada em `aceites`,
 *    na hora do pedido. Ele não vai para o armazenamento, e é deliberado: cada
 *    campo dele é uma coluna imutável de uma linha que não muda e não se apaga
 *    (decisão 4 da `014`), então um arquivo guardado seria uma segunda cópia da
 *    mesma verdade — com a chance de divergir dela e nenhuma de acrescentar
 *    nada.
 *
 * ---------------------------------------------------------------------------
 * Integridade é conferida, não presumida
 * ---------------------------------------------------------------------------
 * O conteúdo lido é re-hasheado e comparado com `documento_sha256`. Divergência
 * recusa a entrega e **fica na trilha**: um instrumento contratual que voltou do
 * armazenamento diferente de como entrou é incidente, não detalhe. A alternativa
 * — entregar e avisar — poria na mão da empresa um documento que a plataforma
 * não pode afirmar ser o aceito.
 *
 * ---------------------------------------------------------------------------
 * Guarda e recorte
 * ---------------------------------------------------------------------------
 * Escopo `CLIENTE` mais `contrato.ler`, com guarda própria (D-250, D-252), e a
 * organização vem da sessão. O contrato e a versão chegam pela URL e são
 * tratados como entrada hostil: o `WHERE` recorta por empresa, e versão de
 * outro contrato não é alcançada porque o par entra junto na consulta.
 */
import { createHash } from 'node:crypto';
import { registrarEvento, type Ator, type Origem } from '../auditoria.ts';
import { exigirEscopo, exigirPermissao } from '../auth/rbac.ts';
import type { ChavePermissao } from '../auth/permissoes.ts';
import type { Banco } from '../db/driver.ts';
import {
  AVISO_ACEITE_NAO_E_ASSINATURA,
  ROTULO_ORIGEM_ACEITE,
  ROTULO_TIPO_VERSAO_CONTRATO,
  eOrigemAceite,
  eTipoVersaoContrato,
} from '../dominio/contrato.ts';
import { dataBR, dataHoraBR } from '../dominio/formato.ts';
import { ESTILO_DOCUMENTO, paragrafos, texto } from '../propostas/documento-versao.ts';
import {
  ArquivoNaoEncontradoError,
  portaArmazenamento,
  type PortaArmazenamento,
} from '../integracoes/armazenamento/index.ts';
import { orgIdObrigatorio, type Contexto } from '../tenant/contexto.ts';

/** Verbos da trilha desta superfície. */
export const ACAO_ENTREGA_CONTRATO = {
  documentoEntregue: 'contrato.documento.entregue',
  documentoRecusado: 'contrato.documento.recusado',
  comprovanteEmitido: 'contrato.comprovante.emitido',
} as const;

const PERMISSAO_LEITURA: ChavePermissao = 'contrato.ler';

/** O que a pessoa pediu fazer com o arquivo. Só muda a trilha e o cabeçalho. */
export type AcaoArquivoContrato = 'VISUALIZACAO' | 'DOWNLOAD';

export const MOTIVOS_RECUSA_ENTREGA = [
  'nao_encontrado',
  'sem_documento',
  'arquivo_ausente',
  'integridade_quebrada',
  'sem_aceite',
] as const;

export type MotivoRecusaEntrega = (typeof MOTIVOS_RECUSA_ENTREGA)[number];

/**
 * O motivo veio do catálogo?
 *
 * A rota do arquivo devolve a pessoa para a ficha com o motivo na URL, e a
 * ficha só transforma em frase o que está nesta lista: texto vindo da URL nunca
 * é exibido, nem como chave de um mapa aberto.
 */
export function eMotivoRecusaEntrega(valor: unknown): valor is MotivoRecusaEntrega {
  return (
    typeof valor === 'string' && (MOTIVOS_RECUSA_ENTREGA as readonly string[]).includes(valor)
  );
}

export type ResultadoEntregaContrato =
  | {
      ok: true;
      conteudo: Uint8Array;
      tipoMime: string;
      tamanhoBytes: number;
      /** Nome sugerido no `Content-Disposition`. Montado de código e versão. */
      nomeArquivo: string;
    }
  | { ok: false; motivo: MotivoRecusaEntrega };

export type ContextoEntregaContrato = {
  ator: Ator;
  origem: Origem;
  agora?: Date;
  /** Trocável no teste. Em produção é a porta configurada. */
  armazenamento?: PortaArmazenamento;
};

type LinhaVersaoEntrega = {
  id: string;
  numero: number;
  tipo: string;
  codigo: string;
  titulo: string;
  documento_storage_chave: string | null;
  documento_sha256: string | null;
  documento_tipo_mime: string | null;
};

function guardar(ctx: Contexto): string {
  exigirEscopo(ctx, 'CLIENTE');
  exigirPermissao(ctx, PERMISSAO_LEITURA);
  return orgIdObrigatorio(ctx);
}

/**
 * A versão pedida, ou a atual. Recorte por empresa **e** por contrato.
 *
 * Rascunho da Flex fica fora (`status <> 'RASCUNHO'`): instrumento em
 * preparação não é documento da empresa, e a recusa é a mesma de "não existe".
 *
 * Versão **não apresentada** também fica fora (`enviada_em IS NOT NULL`). Hoje o
 * envio congela e apresenta no mesmo passo, mas o esquema admite congelada sem
 * enviada, e a 4.11 separa os dois: sem esta condição, a empresa baixaria um
 * aditivo que a Flex ainda está preparando. Mesma exigência do caminho do
 * aceite (achado da revisão da 4.10).
 */
function versaoParaEntrega(
  db: Banco,
  orgId: string,
  contratoId: string,
  versaoId: string | null,
): LinhaVersaoEntrega | null {
  if (typeof contratoId !== 'string' || contratoId === '') return null;
  if (versaoId !== null && (typeof versaoId !== 'string' || versaoId === '')) return null;

  return db.one<LinhaVersaoEntrega>(
    `SELECT v.id, v.numero, v.tipo, c.codigo, c.titulo,
            v.documento_storage_chave, v.documento_sha256, v.documento_tipo_mime
       FROM contrato_versoes v
       JOIN contratos c ON c.id = v.contrato_id AND c.organization_id = v.organization_id
      WHERE v.contrato_id = ? AND v.organization_id = ?
        AND c.excluido_em IS NULL AND c.status <> 'RASCUNHO'
        AND v.enviada_em IS NOT NULL
        AND ${versaoId === null ? 'v.atual = 1' : 'v.id = ?'}`,
    versaoId === null ? [contratoId, orgId] : [contratoId, orgId, versaoId],
  );
}

/** `contrato-CTR-2026-0001-v2.html`, com o código já saneado pelo banco. */
function nomeDoArquivo(prefixo: string, codigo: string, numero: number, mime: string): string {
  const extensao = mime === 'text/html' ? 'html' : 'bin';
  return `${prefixo}-${codigo}-v${numero}.${extensao}`;
}

/**
 * Entrega a cópia imutável da versão. É o que a rota do arquivo chama.
 *
 * A trilha recebe uma linha por entrega, com a ação pedida, e uma linha por
 * recusa técnica — arquivo que não está mais no armazenamento, ou conteúdo que
 * não bate com o hash. Registro só do caminho feliz deixaria invisível
 * justamente o que precisa ser investigado.
 */
export async function entregarDocumentoDoContrato(
  db: Banco,
  ctx: Contexto,
  entrada: { contratoId: string; versaoId?: string | null; acao: AcaoArquivoContrato },
  contexto: ContextoEntregaContrato,
): Promise<ResultadoEntregaContrato> {
  const orgId = guardar(ctx);
  const agora = contexto.agora ?? new Date();

  const versao = versaoParaEntrega(db, orgId, entrada.contratoId, entrada.versaoId ?? null);
  if (!versao) return { ok: false, motivo: 'nao_encontrado' };
  if (!versao.documento_storage_chave || !versao.documento_sha256) {
    return { ok: false, motivo: 'sem_documento' };
  }

  const recusar = (motivo: MotivoRecusaEntrega): ResultadoEntregaContrato => {
    registrarEvento(
      db,
      {
        ator: contexto.ator,
        origem: contexto.origem,
        organizationId: orgId,
        acao: ACAO_ENTREGA_CONTRATO.documentoRecusado,
        entidade: 'contrato_versoes',
        entidadeId: versao.id,
        detalhe: {
          numeroContrato: versao.codigo,
          contratoId: entrada.contratoId,
          numeroVersao: versao.numero,
          motivo,
        },
      },
      agora,
    );
    return { ok: false, motivo };
  };

  const armazenamento = contexto.armazenamento ?? portaArmazenamento();
  let arquivo;
  try {
    arquivo = await armazenamento.ler(versao.documento_storage_chave);
  } catch (erro) {
    if (erro instanceof ArquivoNaoEncontradoError) return recusar('arquivo_ausente');
    throw erro;
  }

  const sha = createHash('sha256').update(arquivo.conteudo).digest('hex');
  if (sha !== versao.documento_sha256) return recusar('integridade_quebrada');

  registrarEvento(
    db,
    {
      ator: contexto.ator,
      origem: contexto.origem,
      organizationId: orgId,
      acao: ACAO_ENTREGA_CONTRATO.documentoEntregue,
      entidade: 'contrato_versoes',
      entidadeId: versao.id,
      detalhe: {
        numeroContrato: versao.codigo,
        contratoId: entrada.contratoId,
        numeroVersao: versao.numero,
        acaoPedida: entrada.acao,
        // Só o começo do hash: o filtro de segredos redige hexadecimal longo, e
        // a prova inteira está na coluna da versão.
        documentoSha256Inicio: sha.slice(0, 12),
      },
    },
    agora,
  );

  const tipoMime = versao.documento_tipo_mime ?? arquivo.tipoMime;
  return {
    ok: true,
    conteudo: arquivo.conteudo,
    tipoMime,
    tamanhoBytes: arquivo.tamanhoBytes,
    nomeArquivo: nomeDoArquivo('contrato', versao.codigo, versao.numero, tipoMime),
  };
}

type LinhaComprovante = {
  id: string;
  usuario_nome: string;
  usuario_email: string;
  aceito_em: string;
  declaracao: string;
  origem: string;
  registrado_por_nome: string | null;
  ip: string | null;
  user_agent: string | null;
  documento_sha256: string;
  vigencia_inicio_em: string | null;
  vigencia_fim_em: string | null;
  empresa_nome: string;
};

/** Uma linha do comprovante. Rótulo e valor, já escapados. */
function linha(rotulo: string, valor: string | null): string {
  if (valor === null || valor.trim() === '') return '';
  return `    <dt>${texto(rotulo)}</dt><dd>${texto(valor)}</dd>\n`;
}

/**
 * Emite o comprovante do aceite da versão, derivado da evidência gravada.
 *
 * O `user_agent` entra **aqui** e não na tela: ele é evidência técnica para
 * quem audita ou litiga, e o comprovante é justamente o documento probatório. A
 * tela mostra o que ajuda a pessoa a entender o próprio aceite.
 */
export function comprovanteDoAceite(
  db: Banco,
  ctx: Contexto,
  entrada: { contratoId: string; versaoId?: string | null },
  contexto: ContextoEntregaContrato,
): ResultadoEntregaContrato {
  const orgId = guardar(ctx);
  const agora = contexto.agora ?? new Date();

  const versao = versaoParaEntrega(db, orgId, entrada.contratoId, entrada.versaoId ?? null);
  if (!versao) return { ok: false, motivo: 'nao_encontrado' };

  const aceite = db.one<LinhaComprovante>(
    `SELECT a.id, a.usuario_nome, a.usuario_email, a.aceito_em, a.declaracao, a.origem,
            a.registrado_por_nome, a.ip, a.user_agent, a.documento_sha256,
            c.vigencia_inicio_em, c.vigencia_fim_em,
            COALESCE(NULLIF(o.nome_fantasia, ''), o.razao_social) AS empresa_nome
       FROM aceites a
       JOIN contratos c ON c.id = a.contrato_id AND c.organization_id = a.organization_id
       JOIN organizations o ON o.id = a.organization_id
      WHERE a.versao_id = ? AND a.organization_id = ? AND a.contrato_id = ?
      ORDER BY a.aceito_em ASC, a.id ASC`,
    [versao.id, orgId, entrada.contratoId],
  );
  if (!aceite) return { ok: false, motivo: 'sem_aceite' };

  const origem = eOrigemAceite(aceite.origem) ? ROTULO_ORIGEM_ACEITE[aceite.origem] : aceite.origem;
  const tipo = eTipoVersaoContrato(versao.tipo)
    ? ROTULO_TIPO_VERSAO_CONTRATO[versao.tipo]
    : versao.tipo;

  const html = `<!doctype html>
<html lang="pt-BR">
<head>
<meta charset="utf-8" />
<title>Comprovante de aceite — contrato ${texto(versao.codigo)}</title>
<style>
${ESTILO_DOCUMENTO}
</style>
</head>
<body>
<main>
  <header class="cabecalho">
    <h1>Comprovante de aceite</h1>
    <p class="meta">Contrato ${texto(versao.codigo)} · versão ${texto(versao.numero)} · ${texto(
      tipo,
    )}</p>
    <p class="meta">${texto(aceite.empresa_nome)} · ${texto(versao.titulo)}</p>
  </header>

  <h2>Quem aceitou</h2>
  <dl>
${linha('Nome', aceite.usuario_nome)}${linha('E-mail', aceite.usuario_email)}${linha(
    'Empresa',
    aceite.empresa_nome,
  )}${linha('Origem do aceite', origem)}${linha('Registrado por', aceite.registrado_por_nome)}  </dl>

  <h2>Quando, e de onde</h2>
  <dl>
${linha('Data e hora', dataHoraBR(aceite.aceito_em))}${linha('Endereço IP', aceite.ip)}${linha(
    'Agente do navegador',
    aceite.user_agent,
  )}${linha(
    'Início da vigência',
    aceite.vigencia_inicio_em ? dataBR(aceite.vigencia_inicio_em) : null,
  )}${linha(
    'Fim da vigência',
    aceite.vigencia_fim_em ? dataBR(aceite.vigencia_fim_em) : null,
  )}  </dl>

  <h2>O que foi confirmado</h2>
  <div class="texto">
${paragrafos(aceite.declaracao)}
  </div>

  <h2>Documento aceito</h2>
  <dl>
${linha('Impressão digital (sha256)', aceite.documento_sha256)}${linha(
    'Identificador do aceite',
    aceite.id,
  )}  </dl>
  <p class="meta">${texto(AVISO_ACEITE_NAO_E_ASSINATURA)}</p>
  <p class="meta">Comprovante emitido em ${texto(dataHoraBR(agora.toISOString()))}.</p>
</main>
</body>
</html>
`;

  registrarEvento(
    db,
    {
      ator: contexto.ator,
      origem: contexto.origem,
      organizationId: orgId,
      acao: ACAO_ENTREGA_CONTRATO.comprovanteEmitido,
      entidade: 'aceites',
      entidadeId: aceite.id,
      detalhe: {
        numeroContrato: versao.codigo,
        contratoId: entrada.contratoId,
        numeroVersao: versao.numero,
        documentoSha256Inicio: aceite.documento_sha256.slice(0, 12),
      },
    },
    agora,
  );

  const conteudo = new TextEncoder().encode(html);
  return {
    ok: true,
    conteudo,
    tipoMime: 'text/html',
    tamanhoBytes: conteudo.byteLength,
    nomeArquivo: nomeDoArquivo('comprovante-aceite', versao.codigo, versao.numero, 'text/html'),
  };
}

/** Frase de cada recusa, para a lista que recebe a pessoa de volta. */
export function mensagemRecusaEntrega(motivo: MotivoRecusaEntrega): string {
  switch (motivo) {
    case 'nao_encontrado':
      return 'Este contrato não está no alcance da sua empresa. Volte à lista e abra um dos contratos que aparecem nela.';
    case 'sem_documento':
      return 'Este contrato ainda não tem documento guardado: ele é gerado quando a Flex apresenta a versão à sua empresa.';
    case 'arquivo_ausente':
      return 'O arquivo do contrato não está disponível agora. Registramos a falha e o suporte da Flex já pode investigar — tente de novo mais tarde.';
    case 'integridade_quebrada':
      return 'O arquivo guardado não corresponde ao contrato aceito, então não vamos entregá-lo. A falha ficou registrada e o suporte da Flex já pode investigar.';
    case 'sem_aceite':
      return 'Esta versão ainda não tem aceite registrado, então não há comprovante a emitir.';
    default:
      return 'Não foi possível abrir o documento. Recarregue a página e tente de novo.';
  }
}
