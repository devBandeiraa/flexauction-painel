/**
 * Rota que entrega a planilha do financeiro interno (tarefa 5.13, seção 6.5).
 *
 * É uma rota, e não uma Server Action, porque o resultado é um **arquivo**: o
 * navegador precisa de uma resposta com `content-type` e `content-disposition`
 * para salvar, e ação de servidor devolve dado para a página, não bytes para o
 * disco.
 *
 * Três recusas, e cada uma com destino próprio:
 *
 *  1. **sem sessão de Painel** → login, com o destino de volta. Cookie de
 *     cliente não abre esta rota;
 *  2. **sem permissão** → de volta à tela com aviso, e a recusa fica na trilha
 *     por `exigirPermissao`. A tela já esconde o controle de quem não pode;
 *     esta é a defesa de quem chegou pela URL;
 *  3. **parâmetro inválido** (fonte ou formato desconhecidos) → de volta à
 *     tela com aviso. Não é erro de servidor: é link velho ou URL mexida.
 *
 * O filtro vem **da URL**, pelas mesmas funções que a tela usa
 * (`filtroDeContas` e `filtroDeRelatorio`), e por isso o arquivo é do mesmo
 * recorte que estava na tela. Parâmetro desconhecido cai no padrão em silêncio,
 * como nas telas.
 */
import { NextResponse, type NextRequest } from 'next/server';
import { banco } from '@/lib/db/driver';
import { requisicaoAtual, sessaoDaArea } from '@/lib/auth/servidor';
import { atorDoContexto, origemDoContexto } from '@/lib/auditoria';
import { EscopoIncorretoError, PermissaoNegadaError } from '@/lib/auth/rbac';
import {
  filtroDeContas,
  ROTA_CONTAS_A_RECEBER,
} from '@/lib/financeiro/interno/contas-a-receber';
import { filtroDeRelatorio, ROTA_RELATORIOS } from '@/lib/financeiro/interno/relatorios';
import {
  eFonte,
  eFormato,
  exportar,
  FONTES_DE_CONTAS,
  type Fonte,
} from '@/lib/financeiro/interno/exportacao';

export const dynamic = 'force-dynamic';

/** De onde a pessoa veio, pela fonte: é para lá que o aviso volta. */
function telaDaFonte(fonte: Fonte | null): string {
  if (fonte && !FONTES_DE_CONTAS.includes(fonte)) return ROTA_RELATORIOS;
  return ROTA_CONTAS_A_RECEBER;
}

function voltarComAviso(
  requisicao: NextRequest,
  fonte: Fonte | null,
  motivo: string,
): NextResponse {
  const destino = new URL(telaDaFonte(fonte), requisicao.nextUrl.origin);
  destino.searchParams.set('aviso', motivo);
  return NextResponse.redirect(destino, 303);
}

/** Converte os parâmetros da URL no formato que as funções de filtro leem. */
function parametros(requisicao: NextRequest): Record<string, string> {
  return Object.fromEntries(requisicao.nextUrl.searchParams.entries());
}

export async function GET(requisicao: NextRequest): Promise<Response> {
  const busca = requisicao.nextUrl.searchParams;
  const fonteBruta = (busca.get('fonte') ?? '').trim();
  const formatoBruto = (busca.get('formato') ?? '').trim();
  const fonte = eFonte(fonteBruta) ? fonteBruta : null;

  const leitura = sessaoDaArea('PAINEL');
  if (!leitura.ok) {
    const login = new URL('/admin/login', requisicao.nextUrl.origin);
    login.searchParams.set('destino', telaDaFonte(fonte));
    return NextResponse.redirect(login, 303);
  }

  if (!fonte || !eFormato(formatoBruto)) {
    return voltarComAviso(requisicao, fonte, 'exportacao_invalida');
  }

  const db = banco();
  const { ip, userAgent } = requisicaoAtual();
  const contexto = {
    ator: atorDoContexto(db, leitura.ctx),
    origem: origemDoContexto(leitura.ctx, { ip, userAgent }),
  };
  const params = parametros(requisicao);

  try {
    const arquivo = exportar(
      db,
      leitura.ctx,
      {
        fonte,
        formato: formatoBruto,
        filtroContas: filtroDeContas(params),
        filtroRelatorio: filtroDeRelatorio(params),
      },
      contexto,
    );

    return new NextResponse(arquivo.bytes as unknown as BodyInit, {
      headers: {
        'content-type': arquivo.tipoMime,
        'content-length': String(arquivo.bytes.length),
        // Sempre anexo: planilha aberta na aba não ajuda ninguém, e o nome do
        // arquivo é o que diz de que dia é o recorte.
        'content-disposition': `attachment; filename="${arquivo.nomeArquivo}"`,
        // Receita da carteira inteira: nem cache compartilhado, nem disco.
        'cache-control': 'private, no-store, max-age=0',
      },
    });
  } catch (erro) {
    if (erro instanceof PermissaoNegadaError || erro instanceof EscopoIncorretoError) {
      return voltarComAviso(requisicao, fonte, 'exportacao_sem_permissao');
    }
    throw erro;
  }
}
