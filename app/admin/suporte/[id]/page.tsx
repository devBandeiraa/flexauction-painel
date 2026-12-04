import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { ChamadoDaFila } from '@/components/painel/ChamadoDaFila';
import { config } from '@/lib/config/ambiente';
import { tamanhoLegivel } from '@/lib/dominio/formato';
import { OPCOES_PRIORIDADE, ROTA_FILA, chamadoDaFila } from '@/lib/suporte/fila';
import { abrirTelaDaFila } from '../moldura';
import {
  atribuirResponsavelDoChamado,
  classificarChamadoDaFila,
  escreverNoChamadoDaFila,
} from '../acoes';

export const metadata: Metadata = {
  title: 'Chamado · Painel',
  robots: { index: false, follow: false },
};

export const dynamic = 'force-dynamic';

/**
 * Um chamado, do lado da Flex (seção 6.8; tarefa 6.13).
 *
 * `notFound()` quando a leitura devolve nulo. Aqui não há o disfarce da
 * Central — a equipe da Flex alcança a carteira inteira de propósito, então
 * "não encontrado" quer dizer mesmo que o chamado não existe. A guarda e a
 * travessia são da biblioteca, não desta página.
 */
export default function ChamadoDoPainelPage({ params }: { params: { id: string } }) {
  const { db, ctx, tokenCsrf, moldura, semPermissao } = abrirTelaDaFila(
    `${ROTA_FILA}/${params.id}`,
  );
  if (semPermissao) return semPermissao;

  const chamado = chamadoDaFila(db, ctx, params.id);
  if (!chamado) notFound();

  return moldura(
    <ChamadoDaFila
      chamado={chamado}
      tokenCsrf={tokenCsrf}
      rotaFila={ROTA_FILA}
      rotaAnexo={`${ROTA_FILA}/anexo?chamado=${encodeURIComponent(chamado.id)}`}
      acaoAtribuir={atribuirResponsavelDoChamado}
      acaoClassificar={classificarChamadoDaFila}
      acaoEscrever={escreverNoChamadoDaFila}
      formatosAceitos="PDF, JPG ou PNG"
      tamanhoMaximo={tamanhoLegivel(config.documentoTamanhoMaximoBytes)}
      prioridades={OPCOES_PRIORIDADE}
    />,
    chamado.assunto,
  );
}
