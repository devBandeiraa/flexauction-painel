import * as React from 'react';
import { TIPO } from './estilo';

export type IndicadorProps = {
  rotulo: string;
  valor: string;
  /** Uma linha de contexto abaixo do número. */
  detalhe?: string;
  /**
   * O número pede ação hoje (atraso, SLA estourado, ambiente fora do ar): a
   * barra do topo e o valor passam ao tom de perigo. Sem semáforo: é a única
   * cor além da marca.
   */
  alerta?: boolean;
};

/**
 * KPI do Painel: cartão com barra de 3 px no topo, rótulo em overline, valor
 * 26/700 e legenda 12.
 *
 * É um `div` com `dt`, `dd` e `p`, para morar dentro de `GradeDeIndicadores`
 * (`dl`) — a mesma estrutura que a verificação no navegador da visão executiva
 * lê.
 */
export function Indicador({ rotulo, valor, detalhe, alerta = false }: IndicadorProps) {
  return (
    <div
      className={[
        'relative flex min-w-0 flex-col gap-2 overflow-hidden rounded-fx-lg border border-fx-border bg-fx-surface p-5 shadow-fx-card',
        'before:absolute before:inset-x-0 before:top-0 before:h-[3px]',
        alerta ? 'before:bg-fx-danger' : 'before:bg-fx-gradient',
      ].join(' ')}
    >
      <dt className={TIPO.overline}>{rotulo}</dt>
      <dd
        className={`break-words tabular-nums ${TIPO.kpi} ${
          alerta ? 'text-fx-danger-strong' : 'text-fx-text-1'
        }`}
      >
        {valor}
      </dd>
      {detalhe ? <p className={TIPO.legenda}>{detalhe}</p> : null}
    </div>
  );
}

/** Grade de KPIs: uma coluna no celular, duas a partir de 640 px, quatro a partir de 1280. */
export function GradeDeIndicadores({ children }: { children: React.ReactNode }) {
  return <dl className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-4">{children}</dl>;
}
