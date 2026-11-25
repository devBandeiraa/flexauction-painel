import * as React from 'react';
import Link from 'next/link';
import { Marca } from '@/components/marca/Marca';
import { config } from '@/lib/config/ambiente';
import { cn } from '@/lib/utils';

export type MolduraAutenticacaoProps = {
  /** Nome da área, mostrado ao lado da marca nos dois painéis. */
  area: string;
  /** Primeira linha do painel de contexto. Frase, não slogan. */
  contexto: string;
  /** O que esta área faz, em itens curtos e verdadeiros. */
  itens: readonly string[];
  /** Observação de rodapé do painel escuro, quando houver. */
  nota?: React.ReactNode;
  /** Painel escuro mais fechado: usado pelo Painel Administrativo. */
  tom?: 'central' | 'painel';
  children: React.ReactNode;
};

/**
 * Moldura das telas de entrada: painel de contexto à esquerda, tarefa à direita.
 *
 * O padrão é deliberadamente o que a pessoa já conhece de qualquer sistema de
 * gestão — em tela de operação, familiaridade é funcionalidade. O que diferencia
 * é a precisão: uma coluna de tarefa estreita o bastante para ler de um lance de
 * olhos, e um painel que explica onde a pessoa está em vez de vender algo.
 *
 * No celular o painel escuro sai do caminho: sobra uma barra com a marca e o
 * formulário logo abaixo, porque em 390px de largura contexto decorativo é
 * contexto que empurra o campo de senha para fora da tela.
 */
export function MolduraAutenticacao({
  area,
  contexto,
  itens,
  nota,
  tom = 'central',
  children,
}: MolduraAutenticacaoProps) {
  return (
    <div className="flex min-h-dvh flex-col lg:grid lg:grid-cols-[minmax(0,0.85fr)_minmax(0,1fr)]">
      {/* Barra do celular: a marca, e nada mais. */}
      <header className="flex items-center justify-between gap-4 border-b border-line bg-surface px-5 py-4 lg:hidden">
        <Marca area={area} />
        <Link
          href={config.landingUrl}
          className="text-xs font-medium text-muted underline-offset-4 transition-colors hover:text-ink hover:underline"
        >
          flexauction.com.br
        </Link>
      </header>

      {/* Painel de contexto: só a partir de lg. */}
      <aside
        className={cn(
          'relative hidden flex-col justify-between overflow-hidden px-10 py-10 xl:px-14',
          'lg:flex',
          tom === 'painel' ? 'bg-navy-deep' : 'bg-navy',
        )}
      >
        {/* Luz fria vinda de cima, no tom do acento secundário da marca.
            Fica atrás do conteúdo e não participa da leitura. */}
        <div
          aria-hidden="true"
          className="pointer-events-none absolute -left-24 -top-32 h-80 w-80 rounded-full bg-[hsl(var(--accent)/0.16)] blur-3xl"
        />
        <div
          aria-hidden="true"
          className="pointer-events-none absolute -bottom-40 -right-20 h-96 w-96 rounded-full bg-[hsl(var(--coral)/0.14)] blur-3xl"
        />

        <Marca area={area} tom="claro" className="relative" />

        <div className="relative max-w-sm">
          <p className="font-display text-[1.375rem] font-semibold leading-snug tracking-[-0.02em] text-white">
            {contexto}
          </p>
          <ul className="mt-6 space-y-3">
            {itens.map((item) => (
              <li key={item} className="flex gap-3 text-sm leading-relaxed text-white/70">
                <span
                  aria-hidden="true"
                  className="mt-[0.4375rem] h-1.5 w-1.5 shrink-0 rounded-full bg-coral-light"
                />
                {item}
              </li>
            ))}
          </ul>
        </div>

        <p className="relative max-w-sm text-xs leading-relaxed text-white/60">
          {nota ?? (
            <>
              Esta área é de uso restrito e toda atividade fica registrada.{' '}
              <Link
                href={config.landingUrl}
                className="text-white/70 underline underline-offset-4 transition-colors hover:text-white"
              >
                Conheça a FlexAuction
              </Link>
              .
            </>
          )}
        </p>
      </aside>

      {/* Coluna da tarefa. */}
      <main className="flex flex-1 items-center justify-center px-5 py-10 sm:px-8 lg:py-12">
        <div className="w-full max-w-[25rem] animate-fade-up">{children}</div>
      </main>
    </div>
  );
}
