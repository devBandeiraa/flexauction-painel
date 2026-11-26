'use client';

import * as React from 'react';
import { Check, Copy } from 'lucide-react';
import { cn } from '@/lib/utils';

/**
 * O protocolo em destaque, com um controle de copiar.
 *
 * Copiar existe porque o protocolo serve justamente para ser citado: em e-mail,
 * em telefone, em mensagem para a equipe. Digitar `FX-2026-K7M4PQ` à mão a
 * partir da tela é onde o caractere troca e o atendimento não acha o cadastro.
 *
 * A confirmação é no próprio botão e dura dois segundos — sem toast, que esta
 * plataforma não tem, e sem alerta, que interromperia uma ação de dois
 * segundos. O texto muda junto do ícone: só o ícone trocando não é lido por
 * quem usa leitor de tela.
 *
 * Se a área de transferência não estiver disponível (navegador antigo, página
 * sem contexto seguro), o botão desaparece e o número continua lá para ser
 * selecionado à mão — nunca um botão que não faz nada.
 */
export function Protocolo({ numero }: { numero: string }) {
  const [copiado, setCopiado] = React.useState(false);
  const [podeCopiar, setPodeCopiar] = React.useState(false);

  React.useEffect(() => {
    setPodeCopiar(typeof navigator !== 'undefined' && Boolean(navigator.clipboard?.writeText));
  }, []);

  React.useEffect(() => {
    if (!copiado) return;
    const relogio = setTimeout(() => setCopiado(false), 2000);
    return () => clearTimeout(relogio);
  }, [copiado]);

  async function copiar() {
    try {
      await navigator.clipboard.writeText(numero);
      setCopiado(true);
    } catch {
      // Permissão negada no meio do caminho: nada de mensagem de erro para uma
      // ação de conveniência. O número continua selecionável na tela.
      setPodeCopiar(false);
    }
  }

  return (
    <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
      <p className="font-display text-[1.75rem] font-semibold leading-none tracking-[-0.02em] text-navy tabular-nums sm:text-[2rem]">
        {numero}
      </p>
      {podeCopiar ? (
        <button
          type="button"
          onClick={() => void copiar()}
          className={cn(
            'inline-flex h-8 items-center gap-1.5 rounded-md border px-2.5 text-xs font-medium',
            'transition-[background-color,border-color,color] duration-150 ease-out',
            'focus-visible:outline-none focus-visible:ring-4 focus-visible:ring-coral/15',
            copiado
              ? 'border-success/25 bg-success-bg text-success'
              : 'border-line-strong bg-surface text-ink-soft hover:border-ink/25 hover:bg-surface-sunken hover:text-ink',
          )}
        >
          {copiado ? (
            <Check className="h-3.5 w-3.5" aria-hidden="true" />
          ) : (
            <Copy className="h-3.5 w-3.5" aria-hidden="true" />
          )}
          {copiado ? 'Copiado' : 'Copiar'}
        </button>
      ) : null}
    </div>
  );
}
