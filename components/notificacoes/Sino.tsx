import * as React from 'react';
import Link from 'next/link';
import { Bell } from 'lucide-react';
import { cn } from '@/lib/utils';

export type SinoProps = {
  naoLidas: number;
  href: string;
  /** Marca o sino quando a própria tela de notificações está aberta. */
  atual?: boolean;
  className?: string;
};

const TETO_VISIVEL = 99;

/**
 * Sino de notificações: um link para a caixa de entrada, com a contagem de não
 * lidas.
 *
 * **Link, e não menu suspenso** (D-B68). O painel que abre no cabeçalho custa
 * estado no cliente, foco preso, uma segunda consulta por renderização e, no
 * `overflow-x: auto` da faixa de navegação deste cabeçalho, recorte do próprio
 * painel. O que ele entrega a mais é ler três avisos sem trocar de tela — e
 * esta é uma tela de operação, onde o aviso quase sempre leva a outro lugar
 * (a fatura, o chamado, o contrato). Um toque até a caixa, com histórico,
 * filtro e marcação de lida no mesmo lugar, resolve melhor.
 *
 * A contagem é **texto** dentro de uma pílula, não um ponto colorido: "3" diz o
 * que um ponto não diz, e sobrevive a monitor ruim e a daltonismo. Acima de 99
 * vira "99+", porque o número exato não muda decisão nenhuma e quatro dígitos
 * esticariam o cabeçalho.
 *
 * Sem animação, de propósito: a página é renderizada no servidor, e animar a
 * entrada do número faria o aviso "chegar" a cada navegação, inclusive quando
 * nada mudou. Movimento que mente sobre o estado é pior que movimento nenhum.
 *
 * No Painel (classes `painel:`) é o botão fantasma de ícone do canvas, sem
 * borda e com raio 10. A contagem continua número, numa pílula magenta sólida:
 * o ponto em gradiente do canvas diria menos e usaria o gradiente fora dos
 * lugares onde ele vale.
 */
export function Sino({ naoLidas, href, atual = false, className }: SinoProps) {
  const tem = naoLidas > 0;
  const visivel = naoLidas > TETO_VISIVEL ? `${TETO_VISIVEL}+` : String(naoLidas);

  return (
    <Link
      href={href}
      aria-current={atual ? 'page' : undefined}
      aria-label={
        tem
          ? `Notificações: ${naoLidas} ${naoLidas === 1 ? 'não lida' : 'não lidas'}`
          : 'Notificações: nenhuma não lida'
      }
      className={cn(
        'relative inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-md',
        'border transition-colors duration-150',
        'painel:rounded-fx-md painel:border-0',
        atual
          ? 'border-line-strong bg-surface-sunken text-ink painel:bg-fx-bg painel:text-fx-text-1'
          : 'border-line-strong bg-surface text-ink-soft hover:border-ink/25 hover:text-ink painel:bg-fx-surface painel:text-fx-text-2 painel:hover:bg-fx-bg painel:hover:text-fx-text-1',
        className,
      )}
    >
      <Bell className="h-4 w-4 painel:h-[18px] painel:w-[18px]" aria-hidden="true" />
      {tem ? (
        <span
          aria-hidden="true"
          className={cn(
            'absolute -right-1.5 -top-1.5 inline-flex h-[1.125rem] min-w-[1.125rem] items-center',
            'justify-center rounded-full border border-surface bg-coral-deep px-1',
            'painel:border-fx-surface painel:bg-fx-brand-magenta',
            'text-[0.6875rem] font-semibold leading-none tabular-nums text-white',
          )}
        >
          {visivel}
        </span>
      ) : null}
    </Link>
  );
}
