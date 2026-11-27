import Link from 'next/link';
import { ArrowLeft, SearchX } from 'lucide-react';
import { Marca } from '@/components/marca/Marca';

/**
 * Contrato que não abre.
 *
 * Existe pelo mesmo motivo das 404 das fichas e da proposta (D-104): a
 * alternativa é a tela crua do Next, sem marca e sem caminho de volta. Quem
 * chega aqui errou um id na URL ou abriu o link de um rascunho descartado — nos
 * dois casos o que serve é voltar para a fila de cadastros, que é de onde a
 * negociação nasce.
 *
 * **Não distingue "não existe" de "existe e não é do seu alcance".** Os dois
 * caem na mesma tela de propósito: separar os casos contaria quais ids existem
 * a quem está tentando descobrir.
 */
export default function ContratoNaoEncontrado() {
  return (
    <div className="flex min-h-dvh flex-col bg-surface-sunken">
      <header className="border-b border-line bg-surface">
        <div className="mx-auto w-full max-w-[90rem] px-4 py-3 sm:px-6">
          <Link
            href="/admin"
            className="inline-block rounded-md transition-opacity hover:opacity-80"
            aria-label="Painel Administrativo da FlexAuction"
          >
            <Marca area="Painel" />
          </Link>
        </div>
      </header>

      <main className="mx-auto flex w-full max-w-xl flex-1 items-center px-4 py-10 sm:px-6">
        <div className="w-full space-y-4 rounded-lg border border-line bg-surface p-6 shadow-[0_1px_2px_rgba(16,24,40,0.04)] sm:p-8">
          <span className="flex h-11 w-11 items-center justify-center rounded-full bg-surface-sunken text-muted">
            <SearchX className="h-5 w-5" aria-hidden="true" />
          </span>

          <div className="space-y-2">
            <h1 className="font-display text-xl font-semibold tracking-[-0.02em] text-navy">
              Este contrato não abre
            </h1>
            <p className="text-sm leading-relaxed text-muted">
              O endereço aponta para um contrato que não existe ou que não está no seu alcance.
              Acontece com link antigo, com id digitado à mão e com rascunho descartado.
            </p>
          </div>

          <Link
            href="/admin/interessados"
            className="inline-flex h-10 items-center gap-2 rounded-md border border-line-strong bg-surface px-4 text-sm font-medium text-ink transition-colors duration-150 hover:border-ink/25 hover:bg-surface-sunken"
          >
            <ArrowLeft className="h-4 w-4" aria-hidden="true" />
            Voltar para a fila de cadastros
          </Link>
        </div>
      </main>
    </div>
  );
}
