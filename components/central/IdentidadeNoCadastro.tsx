import Link from 'next/link';
import { ArrowLeft, Building2, LogOut } from 'lucide-react';
import { exigirSessaoDaPagina, tokenCsrfDaPagina } from '@/lib/auth/servidor';
import { identidadeDaCentral } from '@/lib/central/identidade';
import { banco } from '@/lib/db/driver';
import { sairDaCentral } from '@/app/central/acoes';

/**
 * Cabeçalho das telas de cadastro **dentro** da Central.
 *
 * O fluxo de preenchimento mantém a `MolduraCadastro` (D-280): ali a trilha de
 * passos é o que orienta, e um menu de áreas no meio de um formulário longo
 * distrai. Mas o fluxo não pode ser um beco: sem isto, o cabeçalho da moldura
 * do cadastro oferecia um só link — o do site institucional —, e quem entrou
 * pela Central saía da área autenticada para voltar ao resumo.
 *
 * Então o que a `MolduraCentral` garante em toda tela da conta — de quem é a
 * conta, a volta ao resumo e a saída — chega aqui em uma linha, sem trazer a
 * barra de navegação junto.
 *
 * Lê a sessão por conta própria porque é um pedaço de cabeçalho repetido em
 * cinco páginas; passar os três dados por propriedade em cada uma delas seria
 * cinco oportunidades de esquecer um.
 */
export function IdentidadeNoCadastro() {
  const { ctx, sessao } = exigirSessaoDaPagina('CENTRAL', '/central/cadastro');
  const { empresa } = identidadeDaCentral(banco(), ctx);

  return (
    <div className="flex min-w-0 items-center gap-2 sm:gap-3">
      <Link
        href="/central"
        className="inline-flex h-8 shrink-0 items-center gap-1.5 rounded-md px-2 text-xs font-medium text-muted transition-colors duration-150 hover:bg-surface-sunken hover:text-ink"
      >
        <ArrowLeft className="h-3.5 w-3.5" aria-hidden="true" />
        Central
      </Link>

      {/* A empresa some abaixo de 640 px: ao lado da marca, do botão de volta e
          do de sair, não sobra largura para ela sem cortar os três. O resumo da
          Central, a um toque daqui, mostra o nome inteiro. */}
      {empresa ? (
        <p
          className="hidden min-w-0 items-center gap-1.5 text-xs text-muted sm:flex"
          title={empresa}
        >
          <Building2 className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
          <span className="max-w-[12rem] truncate">{empresa}</span>
        </p>
      ) : null}

      <form action={sairDaCentral}>
        <input type="hidden" name="_csrf" value={tokenCsrfDaPagina('CENTRAL', sessao.id)} />
        <button
          type="submit"
          className="inline-flex h-8 shrink-0 items-center gap-1.5 rounded-md border border-line-strong bg-surface px-2.5 text-xs font-medium text-ink-soft transition-colors duration-150 hover:border-ink/25 hover:text-ink"
        >
          <LogOut className="h-3.5 w-3.5" aria-hidden="true" />
          <span className="sr-only sm:not-sr-only">Sair</span>
        </button>
      </form>
    </div>
  );
}
