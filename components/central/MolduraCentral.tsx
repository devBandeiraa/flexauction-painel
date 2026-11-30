import * as React from 'react';
import Link from 'next/link';
import { Building2, LogOut } from 'lucide-react';
import { Marca } from '@/components/marca/Marca';
import { SinoDaArea } from '@/components/notificacoes/SinoDaArea';
import { cn } from '@/lib/utils';

export type ItemCentral = {
  rotulo: string;
  href: string;
  /** Marca o item da tela atual. */
  atual?: boolean;
};

export type MolduraCentralProps = {
  /** A quem a conta pertence. Razão social, ou nome fantasia quando houver. */
  empresa: string | null;
  /** Quem está usando, e com qual perfil. */
  usuario: { nome: string; papel: string };
  /** Só o que existe. Área de fase futura não entra como item desligado. */
  navegacao: readonly ItemCentral[];
  acaoSair: (dados: FormData) => Promise<void>;
  tokenCsrf: string;
  /**
   * Caminho da tela atual. Só o sino de notificações usa: a navegação já
   * recebe o seu `atual` por item, de `navegacaoDaCentral`.
   */
  caminhoAtual?: string;
  children: React.ReactNode;
};

/**
 * Moldura da Central do Cliente.
 *
 * Mesma arquitetura da `MolduraPainel` — barra superior, faixa rolável em
 * celular, conteúdo centrado — porque é o mesmo produto e é a equipe da Flex
 * que atende quem usa esta tela. Três diferenças, e cada uma tem motivo:
 *
 *  1. **A empresa aparece no cabeçalho.** No Painel importa quem está
 *     trabalhando; aqui importa de quem é a conta. O usuário da empresa delega
 *     para o financeiro e volta semanas depois: ver a razão social no alto é a
 *     confirmação de que está na conta certa — e, com uma sessão por
 *     organização, a garantia visível do isolamento.
 *  2. **A navegação tem "Início".** O usuário da Central entra poucas vezes
 *     por mês e não aprende que a marca é um link; o do Painel trabalha ali
 *     todo dia. Custa um item e devolve o caminho de volta ao resumo.
 *  3. **Coluna mais estreita** (72rem contra 90rem): aqui não há fila de 25
 *     linhas com dez colunas. O que existe é ficha, documento e fatura, e
 *     texto de ficha a 90rem de largura perde o olho na volta da linha.
 *
 * A navegação lista **apenas o que está construído** e apenas o que o perfil
 * abre. Item desligado para fase futura seria promessa na interface, e item que
 * leva a uma tela de "sem permissão" ensina errado o que o sistema faz.
 */
export function MolduraCentral({
  empresa,
  usuario,
  navegacao,
  acaoSair,
  tokenCsrf,
  caminhoAtual,
  children,
}: MolduraCentralProps) {
  const nomeDaEmpresa = empresa ?? 'Empresa não identificada';

  return (
    <div className="flex min-h-dvh flex-col bg-surface-sunken">
      {/* Primeiro elemento focável da página: quem navega por teclado ou leitor
          de tela pula a barra inteira em vez de tabular por ela em cada tela. */}
      <a
        href="#conteudo"
        className="sr-only focus:not-sr-only focus:fixed focus:left-4 focus:top-4 focus:z-50 focus:rounded-md focus:bg-surface focus:px-4 focus:py-2 focus:text-[0.8125rem] focus:font-medium focus:text-ink focus:shadow-card"
      >
        Pular para o conteúdo
      </a>

      <header className="sticky top-0 z-20 border-b border-line bg-surface/95 backdrop-blur supports-[backdrop-filter]:bg-surface/80">
        <div className="mx-auto flex w-full min-w-0 max-w-[72rem] items-center gap-4 px-4 py-3 sm:px-6">
          <Link
            href="/central"
            className="shrink-0 rounded-md transition-opacity hover:opacity-80"
            aria-label="Central do Cliente da FlexAuction"
          >
            <Marca area="Central" />
          </Link>

          {navegacao.length > 0 ? (
            <nav aria-label="Áreas da Central" className="hidden min-w-0 md:block">
              {/* Rola na horizontal, como a faixa do celular logo abaixo, e os
                  itens não encolhem. Com oito itens (o de "Segurança" entrou na
                  tarefa 4.14) a lista rígida transbordava por cima do bloco da
                  conta em 1440 px: dois textos sobrepostos, nenhum legível. */}
              <ul className="-mx-1 flex items-center gap-1 overflow-x-auto px-1 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden">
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

          <div className="ml-auto flex min-w-0 items-center gap-3">
            {/* O sino antes da empresa, como no Painel: mesma moldura, mesma
                ordem, para que trocar de área não mova o único controle do
                cabeçalho que muda de estado sozinho. */}
            <SinoDaArea area="CENTRAL" caminhoAtual={caminhoAtual} />

            {/* Razão social vai a 120 caracteres, e nome de usuário também: os
                dois têm teto e truncagem, senão o cabeçalho empurra a página a
                rolar na horizontal entre 768 e 900 px. O teto baixou na tarefa
                4.14, quando a navegação chegou a oito itens e passou a
                disputar a mesma linha. O texto inteiro fica no `title`, e a
                empresa aparece inteira na faixa do celular. */}
            <div className="hidden min-w-0 text-right leading-tight sm:block">
              <p
                className="flex items-center justify-end gap-1.5 text-[0.8125rem] font-medium text-ink"
                title={nomeDaEmpresa}
              >
                <Building2 className="h-3.5 w-3.5 shrink-0 text-muted" aria-hidden="true" />
                <span className="max-w-[9rem] truncate">{nomeDaEmpresa}</span>
              </p>
              <p className="max-w-[11rem] truncate text-xs text-muted" title={usuario.nome}>
                {usuario.nome} · {usuario.papel}
              </p>
            </div>
            <form action={acaoSair}>
              <input type="hidden" name="_csrf" value={tokenCsrf} />
              {/* Botão de ícone com rótulo lido: "Sair" escrito ocuparia o
                  lugar do nome da empresa em celular, e ícone mudo não se
                  anuncia. */}
              <button
                type="submit"
                className="inline-flex h-9 shrink-0 items-center gap-2 rounded-md border border-line-strong bg-surface px-3 text-[0.8125rem] font-medium text-ink-soft transition-colors duration-150 hover:border-ink/25 hover:text-ink"
              >
                <LogOut className="h-4 w-4" aria-hidden="true" />
                <span className="sr-only sm:not-sr-only">Sair</span>
              </button>
            </form>
          </div>
        </div>

        {/* Em celular o cabeçalho perde a identificação da direita — não há
            largura para ela ao lado da marca —, então a empresa desce para a
            faixa de navegação, antes dos itens: é o dado que responde "estou na
            conta certa?", e sem ele a tela de celular não responde. */}
        <div className="border-t border-line md:hidden">
          <div className="mx-auto w-full max-w-[72rem] px-4 sm:px-6">
            <p className="flex items-center gap-1.5 pt-2 text-xs text-muted sm:hidden">
              <Building2 className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
              <span className="truncate">{nomeDaEmpresa}</span>
            </p>
            {navegacao.length > 0 ? (
              <nav aria-label="Áreas da Central">
                {/* Faixa rolável, e não menu atrás de um ícone: com três ou
                    quatro áreas o menu custa um toque e esconde tudo. */}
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
          </div>
        </div>
      </header>

      <main
        id="conteudo"
        className="mx-auto w-full max-w-[72rem] flex-1 px-4 py-6 sm:px-6 sm:py-8"
      >
        {children}
      </main>

      <footer className="border-t border-line bg-surface">
        <div className="mx-auto w-full max-w-[72rem] px-4 py-4 sm:px-6">
          <p className="text-xs leading-relaxed text-muted">
            Esta área mostra apenas os dados da sua empresa.{' '}
            <Link
              href="/legal/privacidade"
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
