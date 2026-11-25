'use client';

import * as React from 'react';
import { cn } from '@/lib/utils';

export type RadioProps = Omit<React.InputHTMLAttributes<HTMLInputElement>, 'id' | 'type'> & {
  id: string;
  children: React.ReactNode;
};

/**
 * Escolha única entre poucas opções.
 *
 * Irmão da `Caixa`, e construído igual: o `<input>` nativo continua no
 * documento — é ele que o teclado alcança, que o leitor de tela anuncia e que
 * agrupa por `name` — e o que se desenha é o círculo ao lado, pelo estado do
 * par (`peer-checked`). A área clicável é o rótulo inteiro.
 *
 * Existe em vez de um `<select>` de duas opções porque, com duas ou três
 * alternativas, o seletor nativo custa dois toques e esconde as opções até o
 * segundo. O `<select>` continua sendo o certo nas listas de faixa, que têm
 * cinco ou seis itens e repetem em várias perguntas.
 */
export function Radio({ id, children, className, ...resto }: RadioProps) {
  return (
    <div className="flex items-start gap-3">
      <span className="relative flex h-5 w-5 shrink-0 items-center justify-center">
        <input
          id={id}
          type="radio"
          className={cn(
            'peer h-5 w-5 cursor-pointer appearance-none rounded-full border bg-surface',
            'transition-[background-color,border-color,box-shadow] duration-150 ease-out',
            'border-line-strong hover:border-ink/30',
            'checked:border-coral-deep checked:bg-coral-deep',
            'focus-visible:outline-none focus-visible:ring-4 focus-visible:ring-coral/20',
            'disabled:cursor-not-allowed disabled:opacity-55',
            className,
          )}
          {...resto}
        />
        <span
          aria-hidden="true"
          className="pointer-events-none absolute h-2 w-2 scale-50 rounded-full bg-surface opacity-0 transition-[opacity,transform] duration-150 ease-out peer-checked:scale-100 peer-checked:opacity-100"
        />
      </span>

      <label htmlFor={id} className="cursor-pointer text-[0.8125rem] leading-relaxed text-ink-soft">
        {children}
      </label>
    </div>
  );
}
