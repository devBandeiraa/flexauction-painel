import type { Metadata } from 'next';
import Link from 'next/link';
import { notFound } from 'next/navigation';
import { ArrowLeft, ExternalLink } from 'lucide-react';
import { Etiqueta } from '@/components/ui/Etiqueta';
import { classesBotao } from '@/components/ui/Botao';
import { ROTA_AJUDA_CENTRAL, verbeteDaCentral } from '@/lib/suporte/conteudo';
import { abrirTelaDeAjuda } from '../moldura';

export const metadata: Metadata = {
  title: 'Ajuda',
  robots: { index: false, follow: false },
};

export const dynamic = 'force-dynamic';

/**
 * Um verbete da base de conhecimento (seção 5.8; tarefa 6.14).
 *
 * `notFound()` quando a leitura devolve nulo, e ela devolve nulo para id
 * inexistente, para rascunho e para verbete dirigido a outra empresa: as três
 * respostas têm de ser indistinguíveis, senão a própria página diz que o id
 * existe em algum lugar (seção 8).
 *
 * O corpo sai como **texto**, com `whitespace-pre-line`. Conteúdo publicado é
 * dado, mesmo quando foi a Flex que escreveu: `dangerouslySetInnerHTML` aqui
 * seria a porta para um verbete executar script na sessão de quem leu.
 */
export default function VerbeteDaAjudaPage({ params }: { params: { id: string } }) {
  const { db, ctx, moldura, semPermissao } = abrirTelaDeAjuda(
    `${ROTA_AJUDA_CENTRAL}/${params.id}`,
  );
  if (semPermissao) return semPermissao;

  const verbete = verbeteDaCentral(db, ctx, params.id);
  if (!verbete) notFound();

  return moldura(
    <article className="space-y-6">
      <div className="space-y-3">
        <Link
          href={ROTA_AJUDA_CENTRAL}
          className="inline-flex items-center gap-1.5 rounded-sm text-[0.8125rem] font-medium text-muted transition-colors duration-150 hover:text-ink focus-visible:outline-none focus-visible:ring-4 focus-visible:ring-coral/20"
        >
          <ArrowLeft className="h-3.5 w-3.5" aria-hidden="true" strokeWidth={2} />
          Voltar para a ajuda
        </Link>

        <div className="flex flex-wrap items-center gap-2">
          <Etiqueta tom="neutro">{verbete.tipoRotulo}</Etiqueta>
          <Etiqueta tom="neutro">{verbete.categoria}</Etiqueta>
        </div>

        <h1 className="max-w-[46ch] font-display text-xl font-semibold leading-snug tracking-[-0.015em] text-navy [overflow-wrap:anywhere]">
          {verbete.titulo}
        </h1>
        <p className="text-xs text-muted">Publicado em {verbete.publicadoEm}</p>
      </div>

      <div className="max-w-[70ch] whitespace-pre-line text-[0.9375rem] leading-relaxed text-ink-soft [overflow-wrap:anywhere]">
        {verbete.corpo}
      </div>

      {verbete.videoUrl ? (
        <a
          href={verbete.videoUrl}
          target="_blank"
          rel="noopener noreferrer"
          className={`${classesBotao({ variante: 'neutro', tamanho: 'md' })} inline-flex items-center gap-2`}
        >
          Assistir ao vídeo
          <ExternalLink className="h-3.5 w-3.5" aria-hidden="true" strokeWidth={1.75} />
        </a>
      ) : null}

      <div className="border-t border-line pt-6">
        <p className="max-w-[58ch] text-sm leading-relaxed text-muted">
          Ficou faltando alguma coisa aqui?{' '}
          <Link
            href="/central/suporte/novo"
            className="font-medium underline decoration-line-strong underline-offset-[3px] transition-colors duration-150 hover:text-coral-text hover:decoration-coral/50"
          >
            Abra um chamado
          </Link>{' '}
          e a nossa equipe responde no seu caso.
        </p>
      </div>
    </article>,
  );
}
