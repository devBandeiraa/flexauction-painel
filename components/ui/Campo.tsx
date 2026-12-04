'use client';

import * as React from 'react';
import { AlertCircle, Eye, EyeOff } from 'lucide-react';
import { cn } from '@/lib/utils';

export type CampoProps = Omit<React.InputHTMLAttributes<HTMLInputElement>, 'id'> & {
  id: string;
  rotulo: string;
  /** Texto de apoio permanente, acima do campo. */
  ajuda?: string;
  /** Mensagem de erro do servidor para este campo. */
  erro?: string | null;
  /** Mostra o botão de revelar a senha. */
  revelavel?: boolean;
  /** Conteúdo à direita do rótulo (ex.: "Esqueci minha senha"). */
  acessorio?: React.ReactNode;
};

/**
 * Campo de formulário com rótulo, ajuda e erro.
 *
 * Detalhes que decidem se o formulário parece construído ou montado:
 *
 *  * o rótulo é sempre visível. Placeholder como rótulo desaparece justamente
 *    quando a pessoa precisa revisar o que digitou;
 *  * `aria-describedby` amarra ajuda e erro ao campo, e `aria-invalid` faz o
 *    leitor de tela anunciar o estado antes do texto;
 *  * `autoComplete` explícito: o gerenciador de senhas é parte da interface;
 *  * revelar senha é um `<button>` dentro do campo, com rótulo que muda — não
 *    um ícone mudo.
 */
export function Campo({
  id,
  rotulo,
  ajuda,
  erro,
  revelavel = false,
  acessorio,
  className,
  type = 'text',
  ...resto
}: CampoProps) {
  const [revelada, setRevelada] = React.useState(false);
  const idAjuda = `${id}-ajuda`;
  const idErro = `${id}-erro`;
  const descrito = [ajuda ? idAjuda : null, erro ? idErro : null].filter(Boolean).join(' ');
  const tipoAtual = revelavel && revelada ? 'text' : type;

  return (
    <div className="space-y-1.5">
      <div className="flex items-baseline justify-between gap-3">
        <label
          htmlFor={id}
          className="min-w-0 [overflow-wrap:anywhere] text-[0.8125rem] font-medium text-ink-soft painel:text-[12px] painel:text-fx-text-2"
        >
          {rotulo}
        </label>
        {acessorio}
      </div>

      {ajuda ? (
        <p
          id={idAjuda}
          className="[overflow-wrap:anywhere] text-xs text-muted painel:text-[11px] painel:text-fx-text-2"
        >
          {ajuda}
        </p>
      ) : null}

      <div className="relative">
        <input
          id={id}
          type={tipoAtual}
          aria-invalid={erro ? true : undefined}
          aria-describedby={descrito || undefined}
          className={cn(
            'h-11 w-full rounded-md border bg-surface px-3 text-[0.9375rem] text-ink',
            'transition-[border-color,box-shadow] duration-150 ease-out',
            'placeholder:text-muted/90',
            'hover:border-line-strong',
            'focus:outline-none focus:ring-4',
            // Painel: 38 px, raio 10, 13 px (canvas `.input`). O raio vale também
            // no foco — a regra global de foco põe 6 px e perde para o Painel.
            'painel:h-[38px] painel:rounded-fx-md painel:bg-fx-surface painel:text-[13px] painel:text-fx-text-1',
            'painel:placeholder:text-fx-text-2',
            // Campo em erro mantém o vermelho ao receber foco. Trocar para o
            // coral do foco apagaria o estado justamente quando a pessoa volta
            // para consertar o que errou.
            erro
              ? 'border-danger focus:border-danger focus:ring-danger/15 painel:border-fx-danger painel:focus:border-fx-danger painel:focus:ring-fx-danger-soft'
              : 'border-line-strong focus:border-coral focus:ring-coral/15 painel:border-fx-border-strong painel:focus:border-fx-brand-magenta painel:focus:ring-fx-brand-magenta-soft',
            revelavel && 'pr-11',
            className,
          )}
          {...resto}
        />
        {revelavel ? (
          <button
            type="button"
            onClick={() => setRevelada((v) => !v)}
            // `tabIndex={-1}` seria mais cômodo e menos acessível: quem navega
            // por teclado também precisa poder conferir o que digitou.
            className="absolute inset-y-0 right-0 inline-flex w-11 items-center justify-center rounded-r-md text-muted transition-colors hover:text-ink painel:rounded-r-fx-md painel:text-fx-text-2 painel:hover:text-fx-text-1"
            aria-pressed={revelada}
          >
            {revelada ? (
              <EyeOff className="h-4 w-4" aria-hidden="true" />
            ) : (
              <Eye className="h-4 w-4" aria-hidden="true" />
            )}
            <span className="sr-only">{revelada ? 'Ocultar senha' : 'Mostrar senha'}</span>
          </button>
        ) : null}
      </div>

      {erro ? (
        // O ícone é o que separa erro de foco sem depender da cor: o anel de
        // foco e a borda de erro vivem na mesma família de vermelho.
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
