import * as React from 'react';
import { AlertCircle, CheckCircle2, Info, TriangleAlert } from 'lucide-react';
import { cn } from '@/lib/utils';

export type TomAviso = 'erro' | 'alerta' | 'sucesso' | 'informacao';

const aparencia: Record<TomAviso, { classe: string; Icone: typeof Info; rotulo: string }> = {
  erro: {
    classe: 'bg-danger-bg text-danger painel:bg-fx-danger-soft painel:text-fx-danger-strong',
    Icone: AlertCircle,
    rotulo: 'Erro',
  },
  alerta: {
    classe: 'bg-warning-bg text-warning painel:bg-fx-warn-soft painel:text-fx-warn-strong',
    Icone: TriangleAlert,
    rotulo: 'Atenção',
  },
  sucesso: {
    classe: 'bg-success-bg text-success painel:bg-fx-ok-soft painel:text-fx-ok-strong',
    Icone: CheckCircle2,
    rotulo: 'Pronto',
  },
  informacao: {
    classe: 'bg-info-bg text-info painel:bg-fx-info-soft painel:text-fx-info-strong',
    Icone: Info,
    rotulo: 'Informação',
  },
};

export type AvisoProps = {
  tom?: TomAviso;
  titulo?: string;
  children: React.ReactNode;
  /**
   * `true` quando o aviso aparece em resposta a uma ação da pessoa: o leitor de
   * tela anuncia na hora, sem esperar o foco chegar nele.
   */
  urgente?: boolean;
  className?: string;
};

/**
 * Aviso de estado. Borda completa e fundo tingido do próprio tom — não a barra
 * colorida de um lado, que é decoração fingindo semântica.
 *
 * O texto herda a cor do tom (par texto/fundo já validado em AA na landing), e
 * o ícone é do mesmo conjunto do resto da plataforma.
 *
 * No Painel (classes `painel:`) é o callout do canvas: sem borda, raio 10,
 * fundo `*-soft` e texto no tom forte de cada cor, que passa de 4,5:1. Fora do
 * Painel, o de sempre.
 */
export function Aviso({ tom = 'informacao', titulo, children, urgente, className }: AvisoProps) {
  const { classe, Icone, rotulo } = aparencia[tom];
  return (
    <div
      role={urgente ? 'alert' : 'status'}
      className={cn(
        'flex items-start gap-2.5 rounded-md border border-current/15 px-3.5 py-3 text-[0.8125rem]',
        'painel:rounded-fx-md painel:border-0',
        classe,
        className,
      )}
    >
      <Icone className="mt-px h-4 w-4 shrink-0" aria-hidden="true" />
      <div className="space-y-1">
        <span className="sr-only">{`${rotulo}: `}</span>
        {titulo ? <p className="font-semibold">{titulo}</p> : null}
        <div className="[&_a]:font-medium [&_a]:underline [&_a]:underline-offset-2">{children}</div>
      </div>
    </div>
  );
}
