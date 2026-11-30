/**
 * Rota que entrega a planilha de um relatório de gestão (tarefa 7.9, seção 6.10).
 *
 * É rota, e não Server Action, porque o resultado é um **arquivo**: o navegador
 * precisa de `content-type` e `content-disposition` para salvar, e ação de
 * servidor devolve dado para a página, não bytes para o disco.
 *
 * Três recusas, cada uma com destino próprio:
 *
 *  1. **sem sessão de Painel** → login, com o destino de volta. Cookie de
 *     cliente não abre esta rota;
 *  2. **sem permissão** (de ler o relatório ou de exportar) → de volta à tela
 *     com aviso. A recusa **não** entra na trilha: `exigirPermissao` só lança,
 *     e o módulo de RBAC não consulta o banco — registrar tentativa recusada
 *     é item de backlog, e não deixe este comentário dizer o contrário. A tela
 *     esconde o controle de quem não pode; esta é a defesa de quem chegou pela
 *     URL;
 *  3. **parâmetro inválido** (relatório ou formato desconhecidos) → de volta à
 *     tela com aviso. Não é erro de servidor: é link velho ou URL mexida.
 *
 * O relatório vem da URL de forma **estrita**: `filtroDeGestao` cai no padrão
 * em silêncio quando a chave é desconhecida, o que está certo para a tela
 * (link velho abre a carteira) e errado aqui — baixaria um arquivo de carteira
 * para quem pediu outra coisa, e a trilha registraria a carteira. Daí
 * `chaveDaUrl` recusar antes.
 */
import { NextResponse, type NextRequest } from 'next/server';
import { banco } from '@/lib/db/driver';
import { requisicaoAtual, sessaoDaArea } from '@/lib/auth/servidor';
import { atorDoContexto, origemDoContexto } from '@/lib/auditoria';
import { EscopoIncorretoError, PermissaoNegadaError } from '@/lib/auth/rbac';
import { ROTA_RELATORIOS_GESTAO } from '@/lib/relatorios/catalogo';
import { filtroDeGestao } from '@/lib/relatorios/gestao';
import { chaveDaUrl, eFormato, exportarRelatorio } from '@/lib/relatorios/exportacao';

export const dynamic = 'force-dynamic';

function voltarComAviso(requisicao: NextRequest, motivo: string): NextResponse {
  const destino = new URL(ROTA_RELATORIOS_GESTAO, requisicao.nextUrl.origin);
  const relatorio = requisicao.nextUrl.searchParams.get('relatorio');
  // O relatório pedido volta junto quando é conhecido: a pessoa cai na aba de
  // onde saiu, e não na carteira com um aviso que parece ser de outra tela.
  const chave = chaveDaUrl(relatorio);
  if (chave) destino.searchParams.set('relatorio', chave);
  destino.searchParams.set('aviso', motivo);
  return NextResponse.redirect(destino, 303);
}

export async function GET(requisicao: NextRequest): Promise<Response> {
  const busca = requisicao.nextUrl.searchParams;
  const chave = chaveDaUrl(busca.get('relatorio'));
  const formatoBruto = (busca.get('formato') ?? '').trim();

  const leitura = sessaoDaArea('PAINEL');
  if (!leitura.ok) {
    const login = new URL('/admin/login', requisicao.nextUrl.origin);
    login.searchParams.set('destino', ROTA_RELATORIOS_GESTAO);
    return NextResponse.redirect(login, 303);
  }

  if (!chave || !eFormato(formatoBruto)) {
    return voltarComAviso(requisicao, 'exportacao_invalida');
  }

  const db = banco();
  const { ip, userAgent } = requisicaoAtual();
  const contexto = {
    ator: atorDoContexto(db, leitura.ctx),
    origem: origemDoContexto(leitura.ctx, { ip, userAgent }),
  };

  // O resto do recorte passa pelas mesmas funções da tela, de modo que o
  // arquivo é do mesmo recorte que estava na tela. Só a chave do relatório é
  // estrita; período, cliente, status e responsável inválidos caem no padrão,
  // como nas telas.
  const params = Object.fromEntries(busca.entries());
  const filtro = { ...filtroDeGestao(params), relatorio: chave };

  try {
    const arquivo = exportarRelatorio(db, leitura.ctx, filtro, formatoBruto, contexto);

    return new NextResponse(arquivo.bytes as unknown as BodyInit, {
      headers: {
        'content-type': arquivo.tipoMime,
        'content-length': String(arquivo.bytes.length),
        // Sempre anexo: planilha aberta na aba não ajuda ninguém, e o nome do
        // arquivo é o que diz de que dia é o recorte.
        'content-disposition': `attachment; filename="${arquivo.nomeArquivo}"`,
        // Receita, inadimplência e custo da carteira inteira: nem cache
        // compartilhado, nem disco.
        'cache-control': 'private, no-store, max-age=0',
      },
    });
  } catch (erro) {
    if (erro instanceof PermissaoNegadaError || erro instanceof EscopoIncorretoError) {
      return voltarComAviso(requisicao, 'exportacao_sem_permissao');
    }
    throw erro;
  }
}
