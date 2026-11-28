/**
 * Rota que entrega o contrato e o comprovante do aceite à própria empresa
 * (seção 5.4, segundo e sexto itens; tarefa 4.10).
 *
 * Um passo só, ao contrário de `/central/arquivo`: aqui não há bilhete
 * assinado, porque não há o que o bilhete resolveria. O bilhete do dossiê
 * existe para separar "pedi o link" de "o arquivo foi entregue" num fluxo em
 * que o link pode ser pedido por uma tela e consumido por outra; o documento do
 * contrato é lido da sessão, na hora, e a trilha registra a entrega com a ação
 * pedida. Uma URL de contrato que vale por minutos e não funciona depois seria
 * complexidade sem ganho — e o endereço desta rota não entrega nada sem sessão
 * da Central, permissão `contrato.ler` e o contrato ser da empresa da sessão.
 *
 * `acao` decide se o navegador abre ou baixa, e **isso é apresentação**: a
 * autorização é a sessão, não o parâmetro. `tipo=comprovante` troca o documento
 * entregue — o instrumento pela evidência do aceite.
 */
import { NextResponse, type NextRequest } from 'next/server';
import { banco } from '@/lib/db/driver';
import { requisicaoAtual, sessaoDaArea } from '@/lib/auth/servidor';
import { pode } from '@/lib/auth/rbac';
import { atorDoContexto, origemDoContexto } from '@/lib/auditoria';
import { ROTA_CONTRATOS_CENTRAL } from '@/lib/central/contratos';
import {
  comprovanteDoAceite,
  entregarDocumentoDoContrato,
  type ResultadoEntregaContrato,
} from '@/lib/contratos/entrega-contrato';

export const dynamic = 'force-dynamic';

/**
 * Volta para a ficha do contrato, com o aviso — ou para a lista, quando a ficha
 * também não existiria.
 *
 * `nao_encontrado` é o motivo de contrato que não é desta empresa, foi excluído,
 * é rascunho da Flex ou nunca existiu, e nos quatro casos a ficha responde 404
 * (D-104): mandar para lá seria trocar o aviso por uma página de erro sem
 * saída. A verificação no navegador caiu exatamente nisso. Os outros motivos
 * falam de um contrato que a pessoa alcança, e a ficha é onde o aviso faz
 * sentido, ao lado do que ela queria abrir.
 *
 * O id vai no caminho **sem** ser ecoado como endereço: ele é codificado como
 * segmento, e o destino é sempre uma rota nossa. Eco de endereço vindo da URL
 * em redirecionamento é redirect aberto.
 */
function voltarComAviso(
  requisicao: NextRequest,
  contratoId: string | null,
  motivo: string,
): NextResponse {
  const caminho =
    contratoId === null || motivo === 'nao_encontrado'
      ? ROTA_CONTRATOS_CENTRAL
      : `${ROTA_CONTRATOS_CENTRAL}/${encodeURIComponent(contratoId)}`;
  const destino = new URL(caminho, requisicao.nextUrl.origin);
  destino.searchParams.set('aviso', motivo);
  return NextResponse.redirect(destino, 303);
}

/** Cabeçalhos da entrega. Documento de uma empresa só: nunca cache compartilhado. */
function resposta(entrega: Extract<ResultadoEntregaContrato, { ok: true }>, baixar: boolean) {
  const nome = entrega.nomeArquivo;
  return new NextResponse(entrega.conteudo as unknown as BodyInit, {
    headers: {
      'content-type': entrega.tipoMime,
      'content-length': String(entrega.tamanhoBytes),
      // Duas formas do nome: a simples para navegador antigo, a codificada para
      // nome com acento — mesmo par de `/central/arquivo`.
      'content-disposition': `${baixar ? 'attachment' : 'inline'}; filename="${nome.replace(
        /[^\x20-\x7e]/g,
        '_',
      )}"; filename*=UTF-8''${encodeURIComponent(nome)}`,
      'cache-control': 'private, no-store, max-age=0',
      // O instrumento é HTML gerado por nós e entregue de volta ao navegador:
      // sem estes dois, uma condição com `<script>` dentro viraria execução na
      // origem da aplicação. Mesma defesa do arquivo do dossiê.
      'content-security-policy': "default-src 'none'; style-src 'unsafe-inline'; img-src data:",
      'x-content-type-options': 'nosniff',
    },
  });
}

export async function GET(requisicao: NextRequest): Promise<Response> {
  const parametros = requisicao.nextUrl.searchParams;
  const contratoId = parametros.get('contrato');
  const leitura = sessaoDaArea('CENTRAL');

  if (!leitura.ok) {
    const login = new URL('/central/login', requisicao.nextUrl.origin);
    login.searchParams.set('destino', ROTA_CONTRATOS_CENTRAL);
    return NextResponse.redirect(login, 303);
  }

  if (!contratoId) return voltarComAviso(requisicao, null, 'nao_encontrado');

  // Sem `contrato.ler` o serviço lança, e a rota devolveria 500 a um perfil que
  // só não tem esta permissão — o técnico da empresa, por exemplo. A recusa
  // vira o mesmo redirecionamento com aviso que as duas telas dão.
  if (!pode(leitura.ctx, 'contrato.ler')) {
    return voltarComAviso(requisicao, null, 'nao_encontrado');
  }

  const db = banco();
  const { ip, userAgent } = requisicaoAtual();
  const contexto = {
    ator: atorDoContexto(db, leitura.ctx),
    origem: origemDoContexto(leitura.ctx, { ip, userAgent }),
  };

  const baixar = parametros.get('acao') === 'baixar';
  const versaoId = parametros.get('versao');

  const entrega =
    parametros.get('tipo') === 'comprovante'
      ? comprovanteDoAceite(db, leitura.ctx, { contratoId, versaoId }, contexto)
      : await entregarDocumentoDoContrato(
          db,
          leitura.ctx,
          { contratoId, versaoId, acao: baixar ? 'DOWNLOAD' : 'VISUALIZACAO' },
          contexto,
        );

  if (!entrega.ok) return voltarComAviso(requisicao, contratoId, entrega.motivo);
  return resposta(entrega, baixar);
}
