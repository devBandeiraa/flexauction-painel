import * as React from 'react';
import { cn } from '@/lib/utils';

export type TomEtiqueta = 'neutro' | 'informacao' | 'sucesso' | 'alerta' | 'erro' | 'magenta' | 'blue';

/*
 * As classes `painel:` só valem dentro do Painel Administrativo: lá a etiqueta
 * é a pílula do canvas, sem borda, com fundo `*-soft` e texto no tom forte de
 * cada cor (os pares passam de 4,5:1). Fora do Painel, a de sempre.
 *
 * `magenta` e `blue` são tons do canvas para classificação e marca; fora do
 * Painel eles usam a família coral e a navy da identidade anterior.
 */
const aparencia: Record<TomEtiqueta, string> = {
  neutro:
    'border-line-strong bg-surface-sunken text-ink-soft painel:bg-fx-bg painel:text-fx-text-2',
  informacao:
    'border-info/25 bg-info-bg text-info painel:bg-fx-info-soft painel:text-fx-info-strong',
  sucesso:
    'border-success/25 bg-success-bg text-success painel:bg-fx-ok-soft painel:text-fx-ok-strong',
  alerta:
    'border-warning/25 bg-warning-bg text-warning painel:bg-fx-warn-soft painel:text-fx-warn-strong',
  erro: 'border-danger/25 bg-danger-bg text-danger painel:bg-fx-danger-soft painel:text-fx-danger-strong',
  magenta:
    'border-coral/25 bg-brand-50 text-coral-text painel:bg-fx-brand-magenta-soft painel:text-fx-brand-magenta-strong',
  blue: 'border-navy/20 bg-surface-sunken text-navy painel:bg-fx-brand-blue-soft painel:text-fx-brand-blue',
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
 *
 * No Painel o ponto sai, como no canvas: ele tem a cor do próprio texto, então
 * não acrescenta nada a quem não distingue as cores — o texto continua sendo a
 * informação.
 */
export function Etiqueta({ tom = 'neutro', children, descricao, className }: EtiquetaProps) {
  return (
    <span
      className={cn(
        'inline-flex items-center gap-1.5 whitespace-nowrap rounded-full border px-2 py-0.5 text-xs font-medium',
        'painel:gap-1 painel:border-0 painel:py-[3px] painel:text-[11px] painel:font-semibold',
        aparencia[tom],
        className,
      )}
      title={descricao}
    >
      <span className="h-1.5 w-1.5 shrink-0 rounded-full bg-current painel:hidden" aria-hidden="true" />
      {children}
    </span>
  );
}
