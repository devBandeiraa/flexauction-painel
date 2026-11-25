'use client';

import * as React from 'react';
import { AlertCircle } from 'lucide-react';
import { cn } from '@/lib/utils';

export type AreaTextoProps = Omit<React.TextareaHTMLAttributes<HTMLTextAreaElement>, 'id'> & {
  id: string;
  rotulo: string;
  ajuda?: string;
  erro?: string | null;
  /** Limite do servidor. Mostrado quando a pessoa chega perto dele. */
  limite?: number;
};

/**
 * Campo de texto longo.
 *
 * O contador só aparece depois de 70% do limite: mostrar "0/600" desde o
 * primeiro caractere transforma um campo opcional em cobrança de desempenho. E
 * `maxLength` no elemento é conveniência, não validação — quem decide o limite
 * é o servidor, que recusa com mensagem em vez de cortar em silêncio.
 */
export function AreaTexto({
  id,
  rotulo,
  ajuda,
  erro,
  limite,
  className,
  defaultValue,
  onChange,
  ...resto
}: AreaTextoProps) {
  const [tamanho, setTamanho] = React.useState(String(defaultValue ?? '').length);
  const idAjuda = `${id}-ajuda`;
  const idErro = `${id}-erro`;
  const idContagem = `${id}-contagem`;
  const perto = limite !== undefined && tamanho > limite * 0.7;
  const descrito = [ajuda ? idAjuda : null, perto ? idContagem : null, erro ? idErro : null]
    .filter(Boolean)
    .join(' ');

  return (
    <div className="space-y-1.5">
      <label htmlFor={id} className="block text-[0.8125rem] font-medium text-ink-soft">
        {rotulo}
      </label>

      {ajuda ? (
        <p id={idAjuda} className="text-xs text-muted">
          {ajuda}
        </p>
      ) : null}

      <textarea
        id={id}
        rows={3}
        maxLength={limite}
        defaultValue={defaultValue}
        aria-invalid={erro ? true : undefined}
        aria-describedby={descrito || undefined}
        onChange={(evento) => {
          setTamanho(evento.target.value.length);
          onChange?.(evento);
        }}
        className={cn(
          'w-full resize-y rounded-md border bg-surface px-3 py-2.5 text-[0.9375rem] leading-relaxed text-ink',
          'transition-[border-color,box-shadow] duration-150 ease-out',
          'placeholder:text-muted/90 hover:border-line-strong focus:outline-none focus:ring-4',
          erro
            ? 'border-danger focus:border-danger focus:ring-danger/15'
            : 'border-line-strong focus:border-coral focus:ring-coral/15',
          className,
        )}
        {...resto}
      />

      <div className="flex items-start justify-between gap-3">
        {erro ? (
          <p id={idErro} className="flex items-start gap-1.5 text-xs font-medium text-danger">
            <AlertCircle className="mt-px h-3.5 w-3.5 shrink-0" aria-hidden="true" />
            <span>{erro}</span>
          </p>
        ) : (
          <span />
        )}
        {perto && limite !== undefined ? (
          <p
            id={idContagem}
            aria-live="polite"
            className={cn(
              'shrink-0 text-xs tabular-nums',
              tamanho >= limite ? 'font-medium text-warning' : 'text-muted',
            )}
          >
            {tamanho}/{limite}
          </p>
        ) : null}
      </div>
    </div>
  );
}
