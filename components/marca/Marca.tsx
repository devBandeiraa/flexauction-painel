import { cn } from '@/lib/utils';

/**
 * Símbolo da FlexAuction: dois blocos inclinados, iguais aos de
 * `landing-page/public/favicon.svg`. Em SVG embutido, e não em `<img>`, por três
 * razões: uma requisição a menos no caminho crítico do login, nitidez em
 * qualquer densidade de tela e `aria-hidden` honesto — o nome ao lado já diz o
 * que é, e um leitor de tela não precisa ouvir duas vezes.
 */
export function SimboloFlex({ className }: { className?: string }) {
  return (
    <svg
      viewBox="0 0 40 40"
      className={cn('h-7 w-7', className)}
      aria-hidden="true"
      focusable="false"
    >
      <defs>
        <linearGradient id="marca-b" x1="6" y1="36" x2="26" y2="4" gradientUnits="userSpaceOnUse">
          <stop offset="0" stopColor="#22B8D6" />
          <stop offset="1" stopColor="#E5295E" />
        </linearGradient>
        <linearGradient id="marca-f" x1="16" y1="36" x2="34" y2="4" gradientUnits="userSpaceOnUse">
          <stop offset="0" stopColor="#E5295E" />
          <stop offset="1" stopColor="#FF7A3D" />
        </linearGradient>
      </defs>
      <rect
        x="8"
        y="5"
        width="11"
        height="30"
        rx="5.5"
        fill="url(#marca-b)"
        transform="rotate(18 20 20)"
      />
      <rect
        x="18"
        y="5"
        width="11"
        height="30"
        rx="5.5"
        fill="url(#marca-f)"
        transform="rotate(18 20 20)"
      />
    </svg>
  );
}

export type MarcaProps = {
  /** Qualificador da área, logo depois do nome: "Central do Cliente". */
  area?: string;
  /** `claro` para fundo escuro. */
  tom?: 'escuro' | 'claro';
  className?: string;
};

/**
 * Assinatura da marca: símbolo, nome e a área. Não é título de página — é o
 * selo de quem assina a tela, e por isso vive fora do bloco do cabeçalho.
 */
export function Marca({ area, tom = 'escuro', className }: MarcaProps) {
  return (
    <span className={cn('inline-flex items-center gap-2.5', className)}>
      <SimboloFlex />
      <span className="inline-flex flex-col leading-none">
        <span
          className={cn(
            'font-display text-[0.9375rem] font-semibold tracking-[-0.01em]',
            tom === 'claro' ? 'text-white' : 'text-navy',
          )}
        >
          FlexAuction
        </span>
        {area ? (
          <span
            className={cn(
              'mt-1 text-[0.6875rem] font-medium uppercase tracking-[0.1em]',
              tom === 'claro' ? 'text-white/60' : 'text-muted',
            )}
          >
            {area}
          </span>
        ) : null}
      </span>
    </span>
  );
}
