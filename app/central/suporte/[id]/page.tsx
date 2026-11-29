import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { SuporteChamado } from '@/components/central/SuporteChamado';
import { chamadoDaCentral, ROTA_SUPORTE_CENTRAL } from '@/lib/suporte/chamados';
import { config } from '@/lib/config/ambiente';
import { tamanhoLegivel } from '@/lib/dominio/formato';
import { abrirTelaDeSuporte } from '../moldura';
import { responderChamadoDaEmpresa } from '../acoes';

export const metadata: Metadata = {
  title: 'Chamado',
  robots: { index: false, follow: false },
};

export const dynamic = 'force-dynamic';

/**
 * Um chamado da empresa, com histórico e resposta (seção 5.8; tarefa 6.11).
 *
 * `notFound()` quando a leitura devolve nulo, e a leitura devolve nulo tanto
 * para id inexistente quanto para chamado de outra empresa: as duas respostas
 * têm de ser indistinguíveis, senão a própria página diz que o chamado existe
 * (seção 8). A guarda e o recorte são da biblioteca, não desta página.
 */
export default function ChamadoDaEmpresaPage({ params }: { params: { id: string } }) {
  const { db, ctx, tokenCsrf, moldura, semPermissao } = abrirTelaDeSuporte(
    `${ROTA_SUPORTE_CENTRAL}/${params.id}`,
  );
  if (semPermissao) return semPermissao;

  const chamado = chamadoDaCentral(db, ctx, params.id);
  if (!chamado) notFound();

  return moldura(
    <SuporteChamado
      chamado={chamado}
      acaoResponder={responderChamadoDaEmpresa}
      tokenCsrf={tokenCsrf}
      rotaAnexo={`${ROTA_SUPORTE_CENTRAL}/anexo?chamado=${encodeURIComponent(chamado.id)}`}
      formatosAceitos="PDF, JPG ou PNG"
      tamanhoMaximo={tamanhoLegivel(config.documentoTamanhoMaximoBytes)}
    />,
  );
}
