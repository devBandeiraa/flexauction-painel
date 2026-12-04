import Link from 'next/link';
import { ArrowLeft, SearchX } from 'lucide-react';
import { Marca } from '@/components/marca/Marca';
import { classesBotao } from '@/components/ui/Botao';
import { CARTAO, TIPO } from '@/components/painel/estilo';
import { cn } from '@/lib/utils';

/**
 * Cadastro que não abre.
 *
 * Existe porque a alternativa é a tela 404 crua do Next: fundo branco, texto do
 * framework e nenhum caminho de volta. Quem chega aqui errou um id na URL ou
 * abriu um link de um cadastro que foi excluído — nos dois casos o que serve é
 * voltar para a fila.
 *
 * **Não distingue "não existe" de "existe e não é seu".** Os dois caem na mesma
 * tela de propósito: separar os casos contaria quais ids existem a quem está
 * tentando descobrir.
 *
 * Escopo só desta rota. A 404 das outras áreas é decisão própria delas, e
 * escrever uma aqui não é motivo para mexer na Central nem na landing.
 */
export default function InteressadoNaoEncontrado() {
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
            <h1 className={TIPO.h2}>Este cadastro não abre</h1>
            <p className={TIPO.corpo}>
              O endereço aponta para um interessado que não existe ou que não está no seu alcance.
              Acontece com link antigo e com id digitado à mão.
            </p>
          </div>

          <Link
            href="/admin/interessados"
            className={classesBotao({ variante: 'neutro', tamanho: 'md' })}
          >
            <ArrowLeft className="h-4 w-4" aria-hidden="true" />
            Voltar para a fila de interessados
          </Link>
        </div>
      </main>
    </div>
  );
}
