import * as React from 'react';
import { cn } from '@/lib/utils';

export type TomEtiqueta = 'neutro' | 'informacao' | 'sucesso' | 'alerta' | 'erro';

const aparencia: Record<TomEtiqueta, string> = {
  neutro: 'border-line-strong bg-surface-sunken text-ink-soft',
  informacao: 'border-info/25 bg-info-bg text-info',
  sucesso: 'border-success/25 bg-success-bg text-success',
  alerta: 'border-warning/25 bg-warning-bg text-warning',
  erro: 'border-danger/25 bg-danger-bg text-danger',
};

export type EtiquetaProps = {
  tom?: TomEtiqueta;
  children: React.ReactNode;
  /**
   * O que o estado significa, para quem não distingue as cores. O texto da
   * etiqueta já é a informação; o ponto colorido só a reforça.
   */
  descricao?: string;
  className?: string;
};

/**
 * Etiqueta de estado: o rótulo curto que diz em que pé está uma linha da lista.
 *
 * O estado é **texto** com um ponto da cor ao lado, nunca cor sozinha. Em tela
 * de operação, a etiqueta é lida de relance e precisa sobreviver a monitor
 * ruim, impressão em cinza e daltonismo — três situações em que uma bolinha
 * verde e uma vermelha são a mesma bolinha.
 */
export function Etiqueta({ tom = 'neutro', children, descricao, className }: EtiquetaProps) {
  return (
    <span
      className={cn(
        'inline-flex items-center gap-1.5 whitespace-nowrap rounded-full border px-2 py-0.5 text-xs font-medium',
        aparencia[tom],
        className,
      )}
      title={descricao}
    >
      <span className="h-1.5 w-1.5 shrink-0 rounded-full bg-current" aria-hidden="true" />
      {children}
    </span>
  );
}
