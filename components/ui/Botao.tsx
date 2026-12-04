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
 *
 * As classes `painel:` só valem dentro do Painel Administrativo e dão ao botão
 * os tokens de lá (raio 10, 13/600, sem sombra, 38 px). Fora dele — Central,
 * cadastro público — o botão é o de sempre. O raio do Painel vale também no
 * foco: a regra global de foco põe 6 px e perde para o seletor do Painel.
 */
const variantes = cva(
  [
    'relative inline-flex select-none items-center justify-center gap-2 rounded-md',
    'font-medium leading-none transition-[background-color,border-color,color,box-shadow,transform]',
    'duration-150 ease-out active:translate-y-px',
    'disabled:pointer-events-none disabled:opacity-55',
    'painel:rounded-fx-md painel:font-semibold painel:shadow-none',
  ].join(' '),
  {
    variants: {
      variante: {
        // No Painel, magenta sólido e não o gradiente do canvas: o branco sobre
        // a ponta laranja do gradiente fica em 2,35:1 (decisão 2c).
        primario:
          'bg-coral-deep text-white shadow-[0_1px_2px_rgba(16,24,40,0.10)] hover:bg-[hsl(var(--coral-text))] active:bg-[hsl(var(--coral-text))] painel:bg-fx-brand-magenta painel:hover:bg-fx-brand-magenta-strong painel:active:bg-fx-brand-magenta-strong',
        neutro:
          'border border-line-strong bg-surface text-ink shadow-[0_1px_2px_rgba(16,24,40,0.04)] hover:border-ink/25 hover:bg-surface-sunken painel:border-fx-border-strong painel:bg-fx-surface painel:text-fx-text-1 painel:hover:border-fx-border-strong painel:hover:bg-fx-bg',
        fantasma:
          'text-ink-soft hover:bg-surface-sunken hover:text-ink painel:text-fx-text-2 painel:hover:bg-fx-bg painel:hover:text-fx-text-1',
        /** Ação forte que não é a principal da tela (canvas: `btn-navy`). */
        navy: 'bg-navy text-white hover:bg-navy-deep active:bg-navy-deep painel:bg-fx-brand-navy painel:hover:bg-fx-sidebar-active painel:active:bg-fx-sidebar-active',
      },
      tamanho: {
        md: 'h-10 px-4 text-sm painel:h-[38px] painel:px-3.5 painel:text-[13px]',
        lg: 'h-11 px-5 text-[0.9375rem]',
        /**
         * 32 px de altura visível (canvas: `btn-sm`), com a área de clique
         * estendida a 36 px por um pseudo-elemento: o alvo mínimo vale para o
         * dedo, não para o desenho. No Painel o recuo é de 3 px: o pseudo-
         * elemento parte da caixa interna, e a borda de 1 px já tira 2 px.
         */
        sm: 'h-8 px-2.5 text-xs after:absolute after:inset-x-0 after:-inset-y-0.5 painel:after:-inset-y-[3px]',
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
