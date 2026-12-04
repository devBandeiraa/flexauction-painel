'use client';

import * as React from 'react';
import { AlertCircle, Check } from 'lucide-react';
import { cn } from '@/lib/utils';

export type CaixaProps = Omit<React.InputHTMLAttributes<HTMLInputElement>, 'id' | 'type'> & {
  id: string;
  /** O que a pessoa está confirmando. Aceita link dentro do texto. */
  children: React.ReactNode;
  erro?: string | null;
};

/**
 * Caixa de confirmação.
 *
 * O `<input>` nativo continua no documento — ele é quem o formulário envia, quem
 * o teclado alcança e quem o leitor de tela anuncia. O que se desenha é a caixa
 * ao lado, pelo estado do par (`peer-checked`), porque a caixa do sistema
 * operacional não aceita a cor da marca nem o raio do resto da plataforma.
 *
 * A área clicável é o rótulo inteiro, não o quadradinho de 16px: num celular,
 * acertar 16px é a diferença entre concluir e desistir.
 */
export function Caixa({ id, children, erro, className, ...resto }: CaixaProps) {
  const idErro = `${id}-erro`;

  return (
    <div className="space-y-1.5">
      <div className="flex items-start gap-3">
        <span className="relative flex h-5 w-5 shrink-0 items-center justify-center">
          <input
            id={id}
            type="checkbox"
            aria-invalid={erro ? true : undefined}
            aria-describedby={erro ? idErro : undefined}
            className={cn(
              'peer h-5 w-5 cursor-pointer appearance-none rounded border bg-surface',
              'transition-[background-color,border-color,box-shadow] duration-150 ease-out',
              'checked:border-coral-deep checked:bg-coral-deep',
              'focus-visible:outline-none focus-visible:ring-4 focus-visible:ring-coral/20',
              erro ? 'border-danger' : 'border-line-strong hover:border-ink/30',
              // Painel: raio 6, marcado em magenta sólido (o gradiente do
              // checklist do canvas fica fora dos quatro usos do spec).
              'painel:rounded-fx-sm painel:bg-fx-surface',
              'painel:checked:border-fx-brand-magenta painel:checked:bg-fx-brand-magenta',
              'painel:focus-visible:ring-fx-brand-magenta-soft',
              erro ? 'painel:border-fx-danger' : 'painel:border-fx-border-strong',
              className,
            )}
            {...resto}
          />
          <Check
            aria-hidden="true"
            className="pointer-events-none absolute h-3.5 w-3.5 scale-75 text-white opacity-0 transition-[opacity,transform] duration-150 ease-out peer-checked:scale-100 peer-checked:opacity-100"
            strokeWidth={3}
          />
        </span>

        <label
          htmlFor={id}
          className="cursor-pointer text-[0.8125rem] leading-relaxed text-ink-soft painel:text-fx-text-1"
        >
          {children}
        </label>
      </div>

      {erro ? (
        <p
          id={idErro}
          className="flex items-start gap-1.5 pl-8 text-xs font-medium text-danger painel:text-fx-danger-strong"
        >
          <AlertCircle className="mt-px h-3.5 w-3.5 shrink-0" aria-hidden="true" />
          <span>{erro}</span>
        </p>
      ) : null}
    </div>
  );
}
