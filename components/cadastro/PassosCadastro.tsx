import * as React from 'react';
import Link from 'next/link';
import { Check } from 'lucide-react';
import { cn } from '@/lib/utils';

export type EstadoPasso = 'concluido' | 'atual' | 'futuro';

export type Passo = {
  chave: string;
  rotulo: string;
  estado: EstadoPasso;
  /** Presente só quando a pessoa já pode abrir este passo. */
  rota?: string;
};

/**
 * Os quatro passos do cadastro (seções 4.3 a 4.6).
 *
 * A sequência **é** informação aqui — "passo 2 de 4" é o que responde "quanto
 * falta" —, então os números ficam. Passo futuro aparece com o nome e sem link:
 * esconder o que vem adiante faria o formulário parecer sem fim, e fingir link
 * para o que ainda não abriu seria mentira de interface.
 *
 * No celular a trilha vira uma linha horizontal rolável acima do conteúdo; em
 * telas largas, uma coluna à esquerda que acompanha a rolagem.
 */
export function PassosCadastro({ passos }: { passos: readonly Passo[] }) {
  const atual = passos.findIndex((p) => p.estado === 'atual');

  return (
    <nav aria-label="Etapas do cadastro" className="lg:sticky lg:top-8">
      <p className="text-xs font-medium uppercase tracking-[0.08em] text-muted">
        Passo {atual + 1} de {passos.length}
        {/* No celular a lista inteira não cabe numa linha, e uma faixa que rola
            de lado sem dizer que rola é pior que não ter faixa. Então abaixo de
            640px fica só o essencial — em que passo se está e qual é ele. */}
        <span className="sm:hidden">
          {' · '}
          <span className="normal-case tracking-normal text-ink">{passos[atual]?.rotulo}</span>
        </span>
      </p>

      <ol className="mt-4 hidden gap-x-6 gap-y-3 overflow-x-auto pb-1 sm:flex lg:flex-col lg:overflow-visible lg:pb-0">
        {passos.map((passo, indice) => {
          const conteudo = (
            <>
              <span
                aria-hidden="true"
                className={cn(
                  'inline-flex h-6 w-6 shrink-0 items-center justify-center rounded-full border text-xs font-semibold tabular-nums',
                  passo.estado === 'concluido' && 'border-success bg-success-bg text-success',
                  passo.estado === 'atual' && 'border-coral-deep bg-coral-deep text-white',
                  passo.estado === 'futuro' && 'border-line-strong text-muted',
                )}
              >
                {passo.estado === 'concluido' ? (
                  <Check className="h-3.5 w-3.5" strokeWidth={3} />
                ) : (
                  indice + 1
                )}
              </span>
              <span className="whitespace-nowrap lg:whitespace-normal">{passo.rotulo}</span>
            </>
          );

          const classes = cn(
            'flex items-center gap-2.5 text-sm',
            passo.estado === 'atual' ? 'font-medium text-ink' : 'text-muted',
          );

          return (
            <li key={passo.chave}>
              {passo.rota && passo.estado !== 'atual' ? (
                <Link
                  href={passo.rota}
                  className={cn(
                    classes,
                    'rounded-sm transition-colors hover:text-ink focus-visible:outline-none focus-visible:ring-4 focus-visible:ring-coral/15',
                  )}
                >
                  {conteudo}
                </Link>
              ) : (
                <span
                  className={classes}
                  aria-current={passo.estado === 'atual' ? 'step' : undefined}
                >
                  {conteudo}
                </span>
              )}
              {passo.estado === 'concluido' ? (
                <span className="sr-only">(concluído)</span>
              ) : null}
            </li>
          );
        })}
      </ol>
    </nav>
  );
}
