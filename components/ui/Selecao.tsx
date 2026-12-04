'use client';

import * as React from 'react';
import { AlertCircle, ChevronDown } from 'lucide-react';
import { cn } from '@/lib/utils';

export type OpcaoSelecao = { valor: string; rotulo: string };

export type SelecaoProps = Omit<React.SelectHTMLAttributes<HTMLSelectElement>, 'id'> & {
  id: string;
  rotulo: string;
  opcoes: readonly OpcaoSelecao[];
  /** Primeira opção, desabilitada, para o campo não nascer com valor escolhido. */
  vazio?: string;
  ajuda?: string;
  erro?: string | null;
};

/**
 * Campo de escolha única. `<select>` nativo, de propósito: em formulário longo
 * de cadastro, o seletor do próprio sistema operacional é o que funciona com
 * teclado, com leitor de tela e com a roda do dedo no celular — uma lista
 * desenhada por nós seria pior nos três.
 *
 * O que não é nativo é a seta: a do navegador muda de forma em cada plataforma
 * e não pertence a nenhum sistema de design. Ela sai (`appearance-none`) e
 * entra uma do mesmo conjunto de ícones do resto da plataforma.
 */
export function Selecao({
  id,
  rotulo,
  opcoes,
  vazio,
  ajuda,
  erro,
  className,
  ...resto
}: SelecaoProps) {
  const idAjuda = `${id}-ajuda`;
  const idErro = `${id}-erro`;
  const descrito = [ajuda ? idAjuda : null, erro ? idErro : null].filter(Boolean).join(' ');

  return (
    <div className="space-y-1.5">
      <label
        htmlFor={id}
        className="block text-[0.8125rem] font-medium text-ink-soft painel:text-[12px] painel:text-fx-text-2"
      >
        {rotulo}
      </label>

      {ajuda ? (
        <p id={idAjuda} className="text-xs text-muted painel:text-[11px] painel:text-fx-text-2">
          {ajuda}
        </p>
      ) : null}

      <div className="relative">
        <select
          id={id}
          aria-invalid={erro ? true : undefined}
          aria-describedby={descrito || undefined}
          className={cn(
            'h-11 w-full appearance-none rounded-md border bg-surface px-3 pr-10',
            'text-[0.9375rem] text-ink',
            'transition-[border-color,box-shadow] duration-150 ease-out',
            'hover:border-line-strong focus:outline-none focus:ring-4',
            // Painel: mesmas medidas do `Campo` (38 px, raio 10, 13 px).
            'painel:h-[38px] painel:rounded-fx-md painel:bg-fx-surface painel:text-[13px] painel:text-fx-text-1',
            erro
              ? 'border-danger focus:border-danger focus:ring-danger/15 painel:border-fx-danger painel:focus:border-fx-danger painel:focus:ring-fx-danger-soft'
              : 'border-line-strong focus:border-coral focus:ring-coral/15 painel:border-fx-border-strong painel:focus:border-fx-brand-magenta painel:focus:ring-fx-brand-magenta-soft',
            className,
          )}
          {...resto}
        >
          {vazio ? (
            <option value="" disabled>
              {vazio}
            </option>
          ) : null}
          {opcoes.map((opcao) => (
            <option key={opcao.valor} value={opcao.valor}>
              {opcao.rotulo}
            </option>
          ))}
        </select>
        <ChevronDown
          aria-hidden="true"
          className="pointer-events-none absolute inset-y-0 right-3 my-auto h-4 w-4 text-muted painel:text-fx-text-2"
        />
      </div>

      {erro ? (
        <p
          id={idErro}
          className="flex items-start gap-1.5 text-xs font-medium text-danger painel:text-fx-danger-strong"
        >
          <AlertCircle className="mt-px h-3.5 w-3.5 shrink-0" aria-hidden="true" />
          <span>{erro}</span>
        </p>
      ) : null}
    </div>
  );
}
