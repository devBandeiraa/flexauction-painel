import * as React from 'react';
import { cva, type VariantProps } from 'class-variance-authority';
import { Loader2 } from 'lucide-react';
import { cn } from '@/lib/utils';

/**
 * Botão da plataforma.
 *
 * Diferente do botão da landing (que é um `<a>` com raio total e brilho): aqui é
 * `<button>` de verdade, com raio do sistema de gestão e sete estados —
 * padrão, hover, foco, ativo, desabilitado, carregando e, por `aria-disabled`,
 * o bloqueio temporário. Em tela de operação o botão é controle, não ornamento.
 *
 * Carregando mantém a largura: o rótulo fica invisível no lugar e o indicador
 * entra sobreposto. Trocar o texto por "Entrando…" reflui o botão e a página
 * salta debaixo do cursor.
 */
const variantes = cva(
  [
    'relative inline-flex select-none items-center justify-center gap-2 rounded-md',
    'font-medium leading-none transition-[background-color,border-color,color,box-shadow,transform]',
    'duration-150 ease-out active:translate-y-px',
    'disabled:pointer-events-none disabled:opacity-55',
  ].join(' '),
  {
    variants: {
      variante: {
        primario:
          'bg-coral-deep text-white shadow-[0_1px_2px_rgba(16,24,40,0.10)] hover:bg-[hsl(var(--coral-text))] active:bg-[hsl(var(--coral-text))]',
        neutro:
          'border border-line-strong bg-surface text-ink shadow-[0_1px_2px_rgba(16,24,40,0.04)] hover:border-ink/25 hover:bg-surface-sunken',
        fantasma: 'text-ink-soft hover:bg-surface-sunken hover:text-ink',
      },
      tamanho: {
        md: 'h-10 px-4 text-sm',
        lg: 'h-11 px-5 text-[0.9375rem]',
      },
      largura: {
        auto: '',
        cheia: 'w-full',
      },
    },
    defaultVariants: { variante: 'primario', tamanho: 'md', largura: 'auto' },
  },
);

/**
 * Classes do botão para quando o controle **é** um link de verdade.
 *
 * "Entrar com a senha nova" navega: fazer disso um `<button>` tiraria o menu de
 * contexto, o abrir em nova aba e o papel que o leitor de tela anuncia. Então o
 * elemento continua `<a>` e só empresta a aparência.
 */
export const classesBotao = variantes;

export type BotaoProps = React.ButtonHTMLAttributes<HTMLButtonElement> &
  VariantProps<typeof variantes> & {
    carregando?: boolean;
    /** Texto lido por leitor de tela enquanto carrega. */
    rotuloCarregando?: string;
  };

export const Botao = React.forwardRef<HTMLButtonElement, BotaoProps>(function Botao(
  {
    className,
    variante,
    tamanho,
    largura,
    carregando = false,
    rotuloCarregando = 'Enviando',
    children,
    disabled,
    type = 'button',
    ...resto
  },
  ref,
) {
  return (
    <button
      ref={ref}
      type={type}
      // Desabilitado durante o envio: o duplo clique em formulário de login
      // custaria uma tentativa a mais no limite por identidade.
      disabled={disabled || carregando}
      aria-busy={carregando || undefined}
      className={cn(variantes({ variante, tamanho, largura }), className)}
      {...resto}
    >
      <span className={cn('inline-flex items-center gap-2', carregando && 'invisible')}>
        {children}
      </span>
      {carregando ? (
        <span className="absolute inset-0 inline-flex items-center justify-center gap-2">
          <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
          <span className="sr-only">{rotuloCarregando}</span>
        </span>
      ) : null}
    </button>
  );
});
