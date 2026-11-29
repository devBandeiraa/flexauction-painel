/**
 * Rota que entrega o anexo de um chamado à própria empresa (seções 5.8 e 8).
 *
 * Dois passos, na mesma rota, como na rota de documento e pelos mesmos motivos:
 *
 *  1. `?chamado=<id>&anexo=<id>` — **emite o bilhete.** Confere a sessão,
 *     confere o anexo contra a organização da sessão e redireciona para o passo
 *     2 com o bilhete na URL;
 *  2. `?t=<bilhete>` — **entrega os bytes.** O bilhete é assinado, de validade
 *     curta e amarrado à organização; a sessão continua sendo exigida, porque o
 *     bilhete não é credencial.
 *
 * Nada aqui liga `incluirInternos`: anexo de comentário interno é da equipe da
 * Flex, e esta rota é a da Central.
 */
import { NextResponse, type NextRequest } from 'next/server';
import { requisicaoAtual, sessaoDaArea } from '@/lib/auth/servidor';
import { atorDoContexto, origemDoContexto } from '@/lib/auditoria';
import { banco } from '@/lib/db/driver';
import { nomeExibivel } from '@/lib/documentos/arquivo';
import {
  AnexoNaoEntregueError,
  emitirLinkDeAnexo,
  entregarAnexo,
} from '@/lib/suporte/anexos';
import { ROTA_SUPORTE_CENTRAL } from '@/lib/suporte/chamados';

export const dynamic = 'force-dynamic';

const ROTA_ANEXO = `${ROTA_SUPORTE_CENTRAL}/anexo`;

/**
 * Volta para a lista com o aviso, em vez de uma página de erro sem saída.
 *
 * O destino é **fixo**, e não um parâmetro: endereço vindo da URL vem de quem
 * quiser, e eco de endereço em redirecionamento é redirect aberto.
 */
function voltarComAviso(requisicao: NextRequest, motivo: string): NextResponse {
  const destino = new URL(ROTA_SUPORTE_CENTRAL, requisicao.nextUrl.origin);
  destino.searchParams.set('aviso', motivo);
  return NextResponse.redirect(destino, 303);
}

export async function GET(requisicao: NextRequest): Promise<Response> {
  const parametros = requisicao.nextUrl.searchParams;
  const leitura = sessaoDaArea('CENTRAL');

  if (!leitura.ok) {
    const login = new URL('/central/login', requisicao.nextUrl.origin);
    login.searchParams.set('destino', ROTA_SUPORTE_CENTRAL);
    return NextResponse.redirect(login, 303);
  }

  const db = banco();
  const { ip, userAgent } = requisicaoAtual();
  // Quem abriu e de onde: a entrega de byte de arquivo de cliente entra na
  // trilha, e a recusa também.
  const escrita = {
    ator: atorDoContexto(db, leitura.ctx),
    origem: origemDoContexto(leitura.ctx, { ip, userAgent }),
  };

  // --- passo 2: entrega -----------------------------------------------------
  const bilhete = parametros.get('t');
  if (bilhete) {
    try {
      const entrega = await entregarAnexo(db, leitura.ctx, bilhete, escrita);
      const nome = nomeExibivel(entrega.nome);
      return new NextResponse(entrega.conteudo as unknown as BodyInit, {
        headers: {
          'content-type': entrega.tipoMime,
          'content-length': String(entrega.conteudo.byteLength),
          // Duas formas do nome: a simples para navegador antigo, a codificada
          // para nome com acento — que em arquivo brasileiro é a regra.
          'content-disposition': `inline; filename="${nome.replace(
            /[^\x20-\x7e]/g,
            '_',
          )}"; filename*=UTF-8''${encodeURIComponent(nome)}`,
          // Arquivo de uma organização só: nem cache compartilhado, nem disco.
          'cache-control': 'private, no-store, max-age=0',
        },
      });
    } catch (erro) {
      const motivo = erro instanceof AnexoNaoEntregueError ? erro.motivo : 'nao_encontrado';
      return voltarComAviso(requisicao, motivo);
    }
  }

  // --- passo 1: emissão -----------------------------------------------------
  const ticketId = parametros.get('chamado');
  const anexoId = parametros.get('anexo');
  if (!ticketId || !anexoId) return voltarComAviso(requisicao, 'nao_encontrado');

  try {
    const emissao = emitirLinkDeAnexo(db, leitura.ctx, { ticketId, anexoId }, escrita);
    const destino = new URL(ROTA_ANEXO, requisicao.nextUrl.origin);
    destino.searchParams.set('t', emissao.token);
    return NextResponse.redirect(destino, 303);
  } catch (erro) {
    const motivo = erro instanceof AnexoNaoEntregueError ? erro.motivo : 'sem_permissao';
    return voltarComAviso(requisicao, motivo);
  }
}
