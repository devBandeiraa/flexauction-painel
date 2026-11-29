import Link from 'next/link';
import { cn } from '@/lib/utils';
import { ROTA_FILA } from '@/lib/suporte/fila';
import { ROTA_COMUNICADOS, ROTA_CONHECIMENTO } from '@/lib/suporte/conteudo';

export type SuporteAbasProps = {
  /** Caminho da tela aberta, para marcar a aba atual. */
  atual: string;
};

/**
 * As três telas do suporte da Flex: a fila, os comunicados e a base de
 * conhecimento (tarefas 6.13 e 6.14).
 *
 * Abas e não três itens na barra do Painel: a barra já tem oito itens e rola na
 * horizontal em telas estreitas — e as três telas são o mesmo assunto visto de
 * ângulos diferentes, não três áreas do sistema.
 *
 * `aria-current="page"` e não só a cor: quem navega por leitor de tela precisa
 * ouvir qual aba está aberta.
 */
const ABAS = [
  { rotulo: 'Fila de chamados', href: ROTA_FILA },
  { rotulo: 'Comunicados', href: ROTA_COMUNICADOS },
  { rotulo: 'Base de conhecimento', href: ROTA_CONHECIMENTO },
] as const;

export function SuporteAbas({ atual }: SuporteAbasProps) {
  // A aba mais específica ganha: `/admin/suporte` é prefixo das outras duas, e
  // um `startsWith` ingênuo marcaria "Fila de chamados" dentro de
  // "Comunicados".
  const ativoHref = ABAS.map((aba) => aba.href)
    .filter((href) => atual === href || atual.startsWith(`${href}/`))
    .sort((a, b) => b.length - a.length)[0];

  return (
    <nav aria-label="Telas do suporte" className="-mx-1">
      {/*
        Quebra de linha, e não faixa rolável: três abas caibam em duas linhas
        numa tela de 320 px sem esconder a terceira atrás de um gesto que
        ninguém descobre. A faixa rolável da barra do Painel existe porque lá
        são oito itens; aqui ela só criaria conteúdo mais largo que a janela.
      */}
      <ul className="flex flex-wrap items-center gap-1 px-1">
        {ABAS.map((aba) => {
          const ativa = aba.href === ativoHref;
          return (
            <li key={aba.href}>
              <Link
                href={aba.href}
                aria-current={ativa ? 'page' : undefined}
                className={cn(
                  'inline-flex h-9 items-center rounded-md px-3 text-[0.8125rem] font-medium transition-colors duration-150',
                  ativa
                    ? 'bg-surface-sunken text-ink'
                    : 'text-muted hover:bg-surface-sunken hover:text-ink',
                )}
              >
                {aba.rotulo}
              </Link>
            </li>
          );
        })}
      </ul>
    </nav>
  );
}
