import * as React from 'react';
import Link from 'next/link';
import { LogOut } from 'lucide-react';
import { Marca } from '@/components/marca/Marca';
import { SinoDaArea } from '@/components/notificacoes/SinoDaArea';
import { cn } from '@/lib/utils';

export type ItemNavegacao = {
  rotulo: string;
  href: string;
  /** Marca o item da tela atual. */
  atual?: boolean;
};

export type MolduraPainelProps = {
  /** Nome de quem está trabalhando, e o papel, no canto do cabeçalho. */
  usuario: { nome: string; papel: string };
  /** Só o que existe. Área de fase futura não entra como item desligado. */
  navegacao: readonly ItemNavegacao[];
  acaoSair: (dados: FormData) => Promise<void>;
  tokenCsrf: string;
  /**
   * Caminho da tela atual. Só o sino de notificações usa: a navegação já
   * recebe o seu `atual` por item, de `navegacaoDoPainel`.
   */
  caminhoAtual?: string;
  children: React.ReactNode;
};

/**
 * Moldura do Painel Administrativo.
 *
 * Barra superior em vez de menu lateral: a fila de interessados é uma tabela
 * larga, e 16rem de navegação fixa saem justamente da largura que a tabela
 * precisa. Com poucas áreas, a barra também diz de relance tudo o que existe —
 * o menu lateral só começa a compensar quando a navegação não cabe em uma
 * linha.
 *
 * A navegação lista **apenas o que está construído**. Item desligado para fase
 * futura seria promessa na interface, e a seção 14 proíbe dado e caminho
 * inventados.
 */
export function MolduraPainel({
  usuario,
  navegacao,
  acaoSair,
  tokenCsrf,
  caminhoAtual,
  children,
}: MolduraPainelProps) {
  return (
    <div className="flex min-h-dvh flex-col bg-surface-sunken">
      {/* O cabeçalho acompanha a rolagem: numa fila de 25 linhas, voltar ao
          topo para trocar de área é atrito sem motivo. */}
      <header className="sticky top-0 z-20 border-b border-line bg-surface/95 backdrop-blur supports-[backdrop-filter]:bg-surface/80">
        <div className="mx-auto flex w-full min-w-0 max-w-[90rem] items-center gap-4 px-4 py-3 sm:px-6">
          <Link
            href="/admin"
            className="shrink-0 rounded-md transition-opacity hover:opacity-80"
            aria-label="Painel Administrativo da FlexAuction"
          >
            <Marca area="Painel" />
          </Link>

          {/* A faixa rola em vez de transbordar: com doze áreas (a de
              relatórios entrou na 7.8) os últimos itens passavam por baixo do
              sino e do nome do usuário em 1440 px. A barra de rolagem fica
              escondida, como na faixa de celular logo abaixo. */}
          {navegacao.length > 0 ? (
            <nav aria-label="Áreas do Painel" className="hidden min-w-0 flex-1 md:block">
              <ul className="flex items-center gap-1 overflow-x-auto [scrollbar-width:none] [&::-webkit-scrollbar]:hidden">
                {navegacao.map((item) => (
                  <li key={item.href} className="shrink-0">
                    <Link
                      href={item.href}
                      aria-current={item.atual ? 'page' : undefined}
                      className={cn(
                        'inline-flex h-9 items-center whitespace-nowrap rounded-md px-3 text-[0.8125rem] font-medium transition-colors duration-150',
                        item.atual
                          ? 'bg-surface-sunken text-ink'
                          : 'text-muted hover:bg-surface-sunken hover:text-ink',
                      )}
                    >
                      {item.rotulo}
                    </Link>
                  </li>
                ))}
              </ul>
            </nav>
          ) : null}

          <div className="ml-auto flex shrink-0 items-center gap-3">
            {/* O sino antes do nome e do "Sair": ele é o único controle do
                cabeçalho que muda de estado sozinho, e fica onde o olho já
                passa ao voltar para a aba. */}
            <SinoDaArea area="PAINEL" caminhoAtual={caminhoAtual} />

            {/* O nome vai até 120 caracteres (`TEXT` no banco): sem teto e sem
                truncagem, entre 768 e ~900 px ele empurrava o cabeçalho e punha
                a página inteira a rolar na horizontal, em todas as telas. */}
            <div className="hidden min-w-0 text-right leading-tight sm:block">
              <p className="max-w-[12rem] truncate text-[0.8125rem] font-medium text-ink" title={usuario.nome}>
                {usuario.nome}
              </p>
              <p className="max-w-[12rem] truncate text-xs text-muted">{usuario.papel}</p>
            </div>
            <form action={acaoSair}>
              <input type="hidden" name="_csrf" value={tokenCsrf} />
              {/* Botão de ícone com rótulo lido: "Sair" escrito ocuparia o
                  lugar do nome em celular, e ícone mudo não se anuncia. */}
              <button
                type="submit"
                className="inline-flex h-9 items-center gap-2 rounded-md border border-line-strong bg-surface px-3 text-[0.8125rem] font-medium text-ink-soft transition-colors duration-150 hover:border-ink/25 hover:text-ink"
              >
                <LogOut className="h-4 w-4" aria-hidden="true" />
                <span className="sr-only sm:not-sr-only">Sair</span>
              </button>
            </form>
          </div>
        </div>

        {navegacao.length > 0 ? (
          <nav
            aria-label="Áreas do Painel"
            className="border-t border-line px-4 md:hidden sm:px-6"
          >
            {/* Em celular a navegação desce para uma faixa própria, rolável na
                horizontal, e não para um menu escondido atrás de um ícone: com
                duas ou três áreas, o menu custa um toque e esconde tudo. */}
            <ul className="-mx-1 flex items-center gap-1 overflow-x-auto py-2 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden">
              {navegacao.map((item) => (
                <li key={item.href} className="shrink-0">
                  <Link
                    href={item.href}
                    aria-current={item.atual ? 'page' : undefined}
                    className={cn(
                      'inline-flex h-8 items-center rounded-md px-3 text-[0.8125rem] font-medium transition-colors',
                      item.atual
                        ? 'bg-surface-sunken text-ink'
                        : 'text-muted hover:bg-surface-sunken hover:text-ink',
                    )}
                  >
                    {item.rotulo}
                  </Link>
                </li>
              ))}
            </ul>
          </nav>
        ) : null}
      </header>

      <main className="mx-auto w-full max-w-[90rem] flex-1 px-4 py-6 sm:px-6 sm:py-8">
        {children}
      </main>

      <footer className="border-t border-line bg-surface">
        <div className="mx-auto w-full max-w-[90rem] px-4 py-4 sm:px-6">
          <p className="text-xs text-muted">
            Uso interno da Flex Auction. Toda consulta e alteração aqui é registrada na trilha de
            auditoria.
          </p>
        </div>
      </footer>
    </div>
  );
}
