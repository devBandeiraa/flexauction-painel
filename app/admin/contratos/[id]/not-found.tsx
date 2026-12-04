import Link from 'next/link';
import { ArrowLeft, SearchX } from 'lucide-react';
import { Marca } from '@/components/marca/Marca';
import { classesBotao } from '@/components/ui/Botao';
import { CARTAO, TIPO } from '@/components/painel/estilo';
import { cn } from '@/lib/utils';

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
    <div className="flex min-h-dvh flex-col bg-fx-bg">
      <header className="border-b border-fx-border bg-fx-surface">
        <div className="mx-auto w-full max-w-[90rem] px-4 py-3 sm:px-6">
          <Link
            href="/admin"
            className="inline-flex min-h-9 items-center rounded-fx-md transition-opacity hover:opacity-80"
            aria-label="Painel Administrativo da FlexAuction"
          >
            <Marca area="Painel" simbolo="painel" />
          </Link>
        </div>
      </header>

      <main className="mx-auto flex w-full max-w-xl flex-1 items-center px-4 py-10 sm:px-6">
        <div className={cn(CARTAO, 'w-full space-y-4 p-6 sm:p-8')}>
          <span className="flex h-11 w-11 items-center justify-center rounded-fx-pill bg-fx-bg text-fx-text-2">
            <SearchX className="h-5 w-5" aria-hidden="true" />
          </span>

          <div className="space-y-2">
            <h1 className={TIPO.h2}>Este contrato não abre</h1>
            <p className={TIPO.corpo}>
              O endereço aponta para um contrato que não existe ou que não está no seu alcance.
              Acontece com link antigo, com id digitado à mão e com rascunho descartado.
            </p>
          </div>

          <Link
            href="/admin/interessados"
            className={classesBotao({ variante: 'neutro', tamanho: 'md' })}
          >
            <ArrowLeft className="h-4 w-4" aria-hidden="true" />
            Voltar para a fila de cadastros
          </Link>
        </div>
      </main>
    </div>
  );
}
