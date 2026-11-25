import * as React from 'react';
import Link from 'next/link';
import { Marca } from '@/components/marca/Marca';
import { config } from '@/lib/config/ambiente';
import { cn } from '@/lib/utils';
import { PassosCadastro, type Passo } from './PassosCadastro';

export type MolduraCadastroProps = {
  /** Trilha dos passos. Ausente na primeira tela, que ainda não tem cadastro. */
  passos?: readonly Passo[];
  /** Identificação de quem está preenchendo, quando há sessão. */
  identidade?: React.ReactNode;
  children: React.ReactNode;
};

/**
 * Moldura do cadastro público.
 *
 * Diferente da moldura de login: lá a tela tem uma tarefa curta e cabe numa
 * coluna estreita com painel de contexto ao lado. Aqui a tarefa é longa, e o
 * que ajuda não é contexto institucional — é saber em que passo se está e
 * quanto falta. Então a trilha de passos ocupa o lugar do painel, e a coluna de
 * conteúdo é larga o suficiente para dois campos lado a lado sem apertar.
 */
export function MolduraCadastro({ passos, identidade, children }: MolduraCadastroProps) {
  // Cabeçalho, conteúdo e rodapé compartilham a mesma largura e, por isso, a
  // mesma margem: a marca no alto fica alinhada à primeira letra do título e à
  // primeira do rodapé. Com a trilha de passos a coluna é larga; sem ela, o
  // formulário sozinho não justifica 64rem de página e a borda esquerda
  // andaria 200px para dentro, deixando a marca solta no canto.
  const largura = passos ? 'max-w-5xl' : 'max-w-[38rem]';

  return (
    <div className="flex min-h-dvh flex-col bg-surface-sunken">
      <header className="border-b border-line bg-surface">
        <div className={cn('mx-auto flex w-full items-center justify-between gap-4 px-5 py-4 sm:px-8', largura)}>
          <Marca area="Cadastro" />
          {identidade ?? (
            <Link
              href={config.landingUrl}
              className="text-xs font-medium text-muted underline-offset-4 transition-colors hover:text-ink hover:underline"
            >
              flexauction.com.br
            </Link>
          )}
        </div>
      </header>

      <main className={cn('mx-auto w-full flex-1 px-5 py-8 sm:px-8 lg:py-12', largura)}>
        {passos ? (
          <div className="lg:grid lg:grid-cols-[13rem_minmax(0,1fr)] lg:gap-12">
            <div className="mb-8 lg:mb-0">
              <PassosCadastro passos={passos} />
            </div>
            <div className="animate-fade-up">{children}</div>
          </div>
        ) : (
          <div className="animate-fade-up">{children}</div>
        )}
      </main>

      <footer className="border-t border-line bg-surface">
        <div className={cn('mx-auto w-full px-5 py-5 sm:px-8', largura)}>
          <p className="text-xs leading-relaxed text-muted">
            Enviar o cadastro é solicitar uma avaliação comercial, não contratar o sistema. O acesso
            ao sistema de leilões só é liberado depois da aprovação, da formalização do contrato e do
            provisionamento técnico.{' '}
            <Link
              href="/legal/aviso-cadastro"
              className="font-medium underline-offset-4 transition-colors hover:text-ink hover:underline"
            >
              Aviso de privacidade
            </Link>
            {' · '}
            <Link
              href="/legal/termos"
              className="font-medium underline-offset-4 transition-colors hover:text-ink hover:underline"
            >
              Termos de uso
            </Link>
          </p>
        </div>
      </footer>
    </div>
  );
}
