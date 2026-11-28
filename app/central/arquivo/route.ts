/**
 * Rota que entrega o arquivo de um documento à própria empresa (seções 4.4 e 8).
 *
 * Dois passos, na mesma rota, porque são dois estados do mesmo pedido:
 *
 *  1. `?documento=<id>&acao=abrir|baixar` — **emite o bilhete.** Confere a
 *     sessão, confere o dossiê contra a organização da sessão, grava
 *     `LINK_EMITIDO` na trilha e redireciona para o passo 2 com o bilhete na
 *     URL;
 *  2. `?t=<bilhete>` — **entrega os bytes.** O bilhete é assinado, de validade
 *     curta e amarrado à organização; a sessão continua sendo exigida, porque
 *     o bilhete não é credencial.
 *
 * Por que não entregar direto no passo 1: o arquivo nunca sai de uma URL
 * estável. Quem copia o endereço da aba copia um bilhete que expira em minutos,
 * e o registro de acesso separa "pedi o link" de "o arquivo foi entregue" — que
 * são fatos diferentes para quem audita.
 *
 * `modo` só decide se o navegador abre ou baixa (`Content-Disposition`). Ele
 * **não** é autorização: a ação que vale para a trilha vai assinada dentro do
 * bilhete, e trocar `modo` na URL muda apenas a apresentação do próprio pedido.
 */
import { NextResponse, type NextRequest } from 'next/server';
import { banco } from '@/lib/db/driver';
import { requisicaoAtual, sessaoDaArea } from '@/lib/auth/servidor';
import { atorDoContexto, origemDoContexto } from '@/lib/auditoria';
import {
  emitirLinkDeDocumento,
  entregarDocumento,
  ROTA_ARQUIVO,
  ROTA_DOCUMENTOS_CENTRAL,
} from '@/lib/documentos/acesso';
import { nomeExibivel } from '@/lib/documentos/arquivo';
import { ROTA_DOCUMENTOS } from '@/lib/cadastro/passos';

export const dynamic = 'force-dynamic';

type Modo = 'inline' | 'attachment';

function modoDe(valor: string | null): Modo {
  return valor === 'baixar' ? 'attachment' : 'inline';
}

/**
 * Para qual lista voltar: o passo do cadastro ou a pasta da empresa.
 *
 * Duas telas da Central mostram documento (seções 4.4 e 5.2), e voltar sempre
 * para o passo do cadastro mandaria quem clicou na pasta da empresa para uma
 * tela que, sem cadastro em aberto, diz "nenhum cadastro em aberto" — e o aviso
 * do arquivo se perderia no caminho.
 *
 * A lista é **fechada**, e por isso o parâmetro não é um endereço: valor vindo
 * da URL vem de quem quiser, e eco de endereço em redirecionamento é redirect
 * aberto. Valor desconhecido cai no passo do cadastro, o destino de sempre.
 */
const VOLTAS: readonly string[] = [ROTA_DOCUMENTOS, ROTA_DOCUMENTOS_CENTRAL];

function voltaDe(parametros: URLSearchParams): string {
  const pedida = parametros.get('volta');
  return VOLTAS.find((rota) => rota === pedida) ?? ROTA_DOCUMENTOS;
}

/** Volta para a lista com o aviso, em vez de uma página de erro sem saída. */
function voltarComAviso(requisicao: NextRequest, motivo: string): NextResponse {
  const destino = new URL(voltaDe(requisicao.nextUrl.searchParams), requisicao.nextUrl.origin);
  destino.searchParams.set('aviso', motivo);
  return NextResponse.redirect(destino, 303);
}

export async function GET(requisicao: NextRequest): Promise<Response> {
  const parametros = requisicao.nextUrl.searchParams;
  const leitura = sessaoDaArea('CENTRAL');

  if (!leitura.ok) {
    const login = new URL('/central/login', requisicao.nextUrl.origin);
    login.searchParams.set('destino', voltaDe(parametros));
    return NextResponse.redirect(login, 303);
  }

  const db = banco();
  const { ip, userAgent } = requisicaoAtual();
  const contexto = {
    ator: atorDoContexto(db, leitura.ctx),
    origem: origemDoContexto(leitura.ctx, { ip, userAgent }),
  };

  // --- passo 2: entrega -----------------------------------------------------
  const bilhete = parametros.get('t');
  if (bilhete) {
    const entrega = await entregarDocumento(db, leitura.ctx, bilhete, contexto);
    if (!entrega.ok) return voltarComAviso(requisicao, entrega.motivo);

    const nome = nomeExibivel(entrega.nomeOriginal);
    return new NextResponse(entrega.conteudo as unknown as BodyInit, {
      headers: {
        'content-type': entrega.tipoMime,
        'content-length': String(entrega.tamanhoBytes),
        // Duas formas do nome: a simples para navegador antigo, a codificada
        // para nome com acento — que em cadastro brasileiro é a regra.
        'content-disposition': `${modoDe(parametros.get('modo'))}; filename="${nome.replace(
          /[^\x20-\x7e]/g,
          '_',
        )}"; filename*=UTF-8''${encodeURIComponent(nome)}`,
        // Documento de uma organização só: nem cache compartilhado, nem disco.
        'cache-control': 'private, no-store, max-age=0',
      },
    });
  }

  // --- passo 1: emissão -----------------------------------------------------
  const documentoId = parametros.get('documento');
  if (!documentoId) return voltarComAviso(requisicao, 'nao_encontrado');

  const acao = parametros.get('acao') === 'baixar' ? 'DOWNLOAD' : 'VISUALIZACAO';
  const emissao = emitirLinkDeDocumento(
    db,
    leitura.ctx,
    { documentoId, versaoId: parametros.get('versao'), acao },
    contexto,
  );
  if (!emissao.ok) return voltarComAviso(requisicao, emissao.motivo);

  const destino = new URL(ROTA_ARQUIVO, requisicao.nextUrl.origin);
  destino.searchParams.set('t', emissao.token);
  if (acao === 'DOWNLOAD') destino.searchParams.set('modo', 'baixar');
  // A volta segue para o passo 2: a entrega também pode recusar, e a pessoa
  // precisa cair na lista de onde saiu. `voltaDe` resolve a lista fechada uma
  // vez só — repetir o `includes` aqui seria uma segunda regra para a mesma
  // pergunta.
  destino.searchParams.set('volta', voltaDe(parametros));
  return NextResponse.redirect(destino, 303);
}
