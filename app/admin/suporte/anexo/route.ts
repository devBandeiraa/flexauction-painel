/**
 * Rota que entrega o anexo de um chamado à equipe da Flex (seções 6.8 e 8).
 *
 * Dois passos, na mesma rota, como a rota da Central e pelos mesmos motivos:
 *
 *  1. `?chamado=<id>&anexo=<id>` — **emite o bilhete.** Confere a sessão do
 *     Painel, resolve a empresa dona do chamado, confere o anexo contra ela e
 *     redireciona para o passo 2 com o bilhete na URL;
 *  2. `?chamado=<id>&t=<bilhete>` — **entrega os bytes.** O bilhete é assinado,
 *     de validade curta e amarrado à organização; a sessão continua sendo
 *     exigida, porque o bilhete não é credencial.
 *
 * ---------------------------------------------------------------------------
 * Por que o chamado viaja nos dois passos
 * ---------------------------------------------------------------------------
 * A sessão da Flex não tem organização, e o bilhete é conferido **contra uma**.
 * Então a empresa é resolvida a partir do chamado, nos dois passos, por
 * `organizacaoDoChamado` — que tem guarda própria. O id do chamado na URL não é
 * credencial de nada: quem chega aqui já passou pelo escopo `FLEX` e por
 * `suporte.ler`, e a equipe alcança a carteira inteira de propósito.
 *
 * ---------------------------------------------------------------------------
 * `incluirInternos`
 * ---------------------------------------------------------------------------
 * Esta é a única rota do projeto que o liga: anexo de comentário interno é da
 * equipe. A rota da Central não o liga, e o padrão da leitura é restritivo.
 */
import { NextResponse, type NextRequest } from 'next/server';
import { requisicaoAtual, sessaoDaArea } from '@/lib/auth/servidor';
import { atorDoContexto, origemDoContexto } from '@/lib/auditoria';
import { banco } from '@/lib/db/driver';
import { nomeExibivel } from '@/lib/documentos/arquivo';
import { AnexoNaoEntregueError, emitirLinkDeAnexo, entregarAnexo } from '@/lib/suporte/anexos';
import { ROTA_FILA, organizacaoDoChamado } from '@/lib/suporte/fila';

export const dynamic = 'force-dynamic';

const ROTA_ANEXO = `${ROTA_FILA}/anexo`;

/**
 * Volta para a fila com o aviso, em vez de uma página de erro sem saída.
 *
 * O destino é **fixo**, e não um parâmetro: endereço vindo da URL vem de quem
 * quiser, e eco de endereço em redirecionamento é redirect aberto.
 */
function voltarComAviso(requisicao: NextRequest, motivo: string): NextResponse {
  const destino = new URL(ROTA_FILA, requisicao.nextUrl.origin);
  destino.searchParams.set('aviso', motivo);
  return NextResponse.redirect(destino, 303);
}

export async function GET(requisicao: NextRequest): Promise<Response> {
  const parametros = requisicao.nextUrl.searchParams;
  const leitura = sessaoDaArea('PAINEL');

  if (!leitura.ok) {
    const login = new URL('/admin/login', requisicao.nextUrl.origin);
    login.searchParams.set('destino', ROTA_FILA);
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

  const ticketId = parametros.get('chamado');
  if (!ticketId) return voltarComAviso(requisicao, 'nao_encontrado');

  let organizacao: string | null;
  try {
    organizacao = organizacaoDoChamado(db, leitura.ctx, ticketId);
  } catch {
    // Escopo ou permissão: a biblioteca levanta, e a fila responde com texto.
    return voltarComAviso(requisicao, 'sem_permissao');
  }
  if (organizacao === null) return voltarComAviso(requisicao, 'nao_encontrado');

  const opcoes = { incluirInternos: true, organizacao };

  // --- passo 2: entrega -----------------------------------------------------
  const bilhete = parametros.get('t');
  if (bilhete) {
    try {
      const entrega = await entregarAnexo(db, leitura.ctx, bilhete, escrita, opcoes);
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
  const anexoId = parametros.get('anexo');
  if (!anexoId) return voltarComAviso(requisicao, 'nao_encontrado');

  try {
    const emissao = emitirLinkDeAnexo(
      db,
      leitura.ctx,
      { ticketId, anexoId },
      escrita,
      opcoes,
    );
    const destino = new URL(ROTA_ANEXO, requisicao.nextUrl.origin);
    destino.searchParams.set('chamado', ticketId);
    destino.searchParams.set('t', emissao.token);
    return NextResponse.redirect(destino, 303);
  } catch (erro) {
    const motivo = erro instanceof AnexoNaoEntregueError ? erro.motivo : 'sem_permissao';
    return voltarComAviso(requisicao, motivo);
  }
}
