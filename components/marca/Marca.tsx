import { useId } from 'react';
import Image from 'next/image';
import { cn } from '@/lib/utils';

/**
 * Símbolo da FlexAuction: dois blocos inclinados, iguais aos de
 * `landing-page/public/favicon.svg`. Em SVG embutido, e não em `<img>`, por três
 * razões: uma requisição a menos no caminho crítico do login, nitidez em
 * qualquer densidade de tela e `aria-hidden` honesto — o nome ao lado já diz o
 * que é, e um leitor de tela não precisa ouvir duas vezes.
 */
export function SimboloFlex({ className }: { className?: string }) {
  // Um id de gradiente por instância. Com id fixo, a tela de entrada da Central
  // (marca no cabeçalho do celular, escondida no desktop, e outra no painel
  // escuro) fazia a segunda apontar para o gradiente da primeira: escondido,
  // ele não pinta, e o símbolo sumia. Os dois-pontos do `useId` saem para o id
  // valer dentro de `url(#…)`.
  const id = useId().replace(/:/g, '');
  const idB = `marca-b-${id}`;
  const idF = `marca-f-${id}`;
  return (
    <svg
      viewBox="0 0 40 40"
      className={cn('h-7 w-7', className)}
      aria-hidden="true"
      focusable="false"
    >
      <defs>
        <linearGradient id={idB} x1="6" y1="36" x2="26" y2="4" gradientUnits="userSpaceOnUse">
          <stop offset="0" stopColor="#22B8D6" />
          <stop offset="1" stopColor="#E5295E" />
        </linearGradient>
        <linearGradient id={idF} x1="16" y1="36" x2="34" y2="4" gradientUnits="userSpaceOnUse">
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
        fill={`url(#${idB})`}
        transform="rotate(18 20 20)"
      />
      <rect
        x="18"
        y="5"
        width="11"
        height="30"
        rx="5.5"
        fill={`url(#${idF})`}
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
  /**
   * `painel` desenha o símbolo do Painel Administrativo, o mesmo do menu
   * lateral (`public/marca/simbolo-flexauction.svg`), no mesmo arquivo.
   */
  simbolo?: 'flex' | 'painel';
  className?: string;
};

/**
 * Assinatura da marca: símbolo, nome e a área. Não é título de página — é o
 * selo de quem assina a tela, e por isso vive fora do bloco do cabeçalho.
 *
 * No Painel (classes `painel:`) segue o canvas: símbolo e nome na mesma linha,
 * 17 px em peso 800, e a área embaixo dos dois, em caixa alta.
 */
export function Marca({ area, tom = 'escuro', simbolo = 'flex', className }: MarcaProps) {
  return (
    <span
      className={cn(
        'inline-flex items-center gap-2.5',
        // `auto_1fr`: a área, que ocupa as duas colunas, é mais larga que
        // símbolo + nome; a sobra vai para a coluna do nome, não para o símbolo.
        'painel:inline-grid painel:grid-cols-[auto_1fr] painel:gap-x-2',
        className,
      )}
    >
      {simbolo === 'painel' ? (
        <Image
          src="/marca/simbolo-flexauction.svg"
          alt=""
          width={26}
          height={28}
          unoptimized
          className="h-7 w-[26px]"
        />
      ) : (
        <SimboloFlex />
      )}
      <span className="inline-flex flex-col leading-none painel:contents">
        <span
          className={cn(
            'font-display text-[0.9375rem] font-semibold tracking-[-0.01em]',
            'painel:text-[17px] painel:font-extrabold painel:tracking-[-0.3px]',
            tom === 'claro' ? 'text-white' : 'text-navy painel:text-fx-text-1',
          )}
        >
          FlexAuction
        </span>
        {area ? (
          <span
            className={cn(
              'mt-1 text-[0.6875rem] font-medium uppercase tracking-[0.1em]',
              'painel:col-span-2 painel:mt-1.5 painel:text-[12px] painel:font-normal painel:tracking-[0.08em]',
              tom === 'claro'
                ? 'text-white/60 painel:text-fx-sidebar-text'
                : 'text-muted painel:text-fx-text-2',
            )}
          >
            {area}
          </span>
        ) : null}
      </span>
    </span>
  );
}
