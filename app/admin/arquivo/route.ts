/**
 * Rota que entrega o arquivo de um documento à equipe da Flex (seções 4.4 e 8).
 *
 * É a irmã de `/central/arquivo`, com os mesmos dois passos — emitir o bilhete,
 * depois entregar os bytes contra ele — e três diferenças que vêm de quem está
 * do lado de cá:
 *
 *  1. **a sessão é de Painel.** Cookie de cliente não abre esta rota, e sem
 *     sessão o destino do login é a fila de interessados, não a Central;
 *  2. **a organização não está na sessão.** Usuário da Flex atravessa empresas
 *     por dever de ofício, e a travessia é explícita: a organização é lida do
 *     próprio dossiê (`organizacaoDoDocumento`) e passada para
 *     `escopoDeDados`. O que a URL carrega é o id do documento — e id é
 *     conferido contra o banco. Organização vinda da URL seria o parâmetro que
 *     trocar no navegador abre o cadastro de outra empresa;
 *  3. **o retorno é a ficha do interessado**, com o aviso, em vez de uma página
 *     de erro sem saída. Sem lead conhecido a volta é a fila.
 *
 * A permissão continua sendo conferida dentro de `acesso.ts`: `documento.ler`
 * para qualquer documento e, nos tipos sensíveis, também
 * `documento.sensivel.ler`. A tela esconde o que não pode abrir; esta rota
 * recusa — e registra a recusa com motivo, que é o que se investiga depois.
 */
import { NextResponse, type NextRequest } from 'next/server';
import { banco } from '@/lib/db/driver';
import { requisicaoAtual, sessaoDaArea } from '@/lib/auth/servidor';
import { atorDoContexto, origemDoContexto } from '@/lib/auditoria';
import {
  emitirLinkDeDocumento,
  entregarDocumento,
  organizacaoDoDocumento,
  ROTA_ARQUIVO_PAINEL,
} from '@/lib/documentos/acesso';
import { nomeExibivel } from '@/lib/documentos/arquivo';

export const dynamic = 'force-dynamic';

const FILA = '/admin/interessados';

type Modo = 'inline' | 'attachment';

function modoDe(valor: string | null): Modo {
  return valor === 'baixar' ? 'attachment' : 'inline';
}

/** Para onde voltar com o aviso: a ficha do interessado, se ela for conhecida. */
function destinoDeVolta(requisicao: NextRequest): URL {
  const lead = requisicao.nextUrl.searchParams.get('lead');
  // O id do lead só decide o endereço de retorno. Ele não autoriza nada: se
  // for de outra empresa ou inventado, a ficha responde 404 por conta própria,
  // porque `fichaDoInteressado` filtra por organização no servidor.
  const caminho = lead && /^[A-Za-z0-9_-]{1,64}$/.test(lead) ? `${FILA}/${lead}` : FILA;
  return new URL(caminho, requisicao.nextUrl.origin);
}

function voltarComAviso(requisicao: NextRequest, motivo: string): NextResponse {
  const destino = destinoDeVolta(requisicao);
  destino.searchParams.set('aviso', motivo);
  destino.hash = 'documentos';
  return NextResponse.redirect(destino, 303);
}

export async function GET(requisicao: NextRequest): Promise<Response> {
  const parametros = requisicao.nextUrl.searchParams;
  const leitura = sessaoDaArea('PAINEL');

  if (!leitura.ok) {
    const login = new URL('/admin/login', requisicao.nextUrl.origin);
    login.searchParams.set('destino', destinoDeVolta(requisicao).pathname);
    return NextResponse.redirect(login, 303);
  }

  const documentoId = parametros.get('documento');
  if (!documentoId) return voltarComAviso(requisicao, 'nao_encontrado');

  const db = banco();
  // A organização sai do dossiê, e é o mesmo valor nos dois passos: emissão e
  // entrega. É o que faz o bilhete valer só para o documento daquela empresa.
  const organizacao = organizacaoDoDocumento(db, leitura.ctx, documentoId);
  if (!organizacao) return voltarComAviso(requisicao, 'nao_encontrado');

  const { ip, userAgent } = requisicaoAtual();
  const contexto = {
    ator: atorDoContexto(db, leitura.ctx),
    origem: origemDoContexto(leitura.ctx, { ip, userAgent }),
  };

  // --- passo 2: entrega -----------------------------------------------------
  const bilhete = parametros.get('t');
  if (bilhete) {
    const entrega = await entregarDocumento(db, leitura.ctx, bilhete, contexto, { organizacao });
    if (!entrega.ok) return voltarComAviso(requisicao, entrega.motivo);

    const nome = nomeExibivel(entrega.nomeOriginal);
    return new NextResponse(entrega.conteudo as unknown as BodyInit, {
      headers: {
        'content-type': entrega.tipoMime,
        'content-length': String(entrega.tamanhoBytes),
        'content-disposition': `${modoDe(parametros.get('modo'))}; filename="${nome.replace(
          /[^\x20-\x7e]/g,
          '_',
        )}"; filename*=UTF-8''${encodeURIComponent(nome)}`,
        // Documento de uma empresa só: nem cache compartilhado, nem disco.
        'cache-control': 'private, no-store, max-age=0',
      },
    });
  }

  // --- passo 1: emissão -----------------------------------------------------
  const acao = parametros.get('acao') === 'baixar' ? 'DOWNLOAD' : 'VISUALIZACAO';
  const emissao = emitirLinkDeDocumento(
    db,
    leitura.ctx,
    { documentoId, versaoId: parametros.get('versao'), acao },
    contexto,
    { organizacao },
  );
  if (!emissao.ok) return voltarComAviso(requisicao, emissao.motivo);

  const destino = new URL(ROTA_ARQUIVO_PAINEL, requisicao.nextUrl.origin);
  // O id do documento viaja de novo: é dele que o passo 2 resolve a
  // organização, e é contra ela que o bilhete é verificado.
  destino.searchParams.set('documento', documentoId);
  destino.searchParams.set('t', emissao.token);
  const lead = parametros.get('lead');
  if (lead) destino.searchParams.set('lead', lead);
  if (acao === 'DOWNLOAD') destino.searchParams.set('modo', 'baixar');
  return NextResponse.redirect(destino, 303);
}
