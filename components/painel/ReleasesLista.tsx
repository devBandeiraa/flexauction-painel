import Link from 'next/link';
import { ArrowRight, Package } from 'lucide-react';
import { Etiqueta } from '@/components/ui/Etiqueta';
import { ROTULO_TIPO_RELEASE } from '@/lib/releases/estados';
import { rotaDoRelease, type LinhaDeRelease, type ListaDeReleases } from '@/lib/releases/releases';
import { tomDoTipoRelease } from './ReleaseTom';
import { cn } from '@/lib/utils';
import {
  CARTAO,
  CARTAO_TABELA,
  TABELA,
  TD,
  TH,
  THEAD,
  TIPO,
  TR,
  VAZIO,
  VAZIO_TITULO,
} from './estilo';

/** O resumo da versão: 12/16 em text-2, até duas linhas. */
const RESUMO = 'text-[12px] leading-4 text-fx-text-2 [overflow-wrap:anywhere]';

/**
 * A lista de versões do produto (tarefa 6.16, seção 6.9).
 *
 * Componente de servidor: a tela só lê e navega, e a escrita toda mora na
 * ficha e no formulário de cadastro. Sem `use client` não há estado de
 * formulário aqui, e a lista continua sendo HTML que chega pronto.
 */

/** O número da versão, que é o caminho para a ficha. */
function Versao({ linha }: { linha: LinhaDeRelease }) {
  return (
    <Link
      href={rotaDoRelease(linha.id)}
      // Alvo de 36 px: o `after` sobe pelo respiro de cima e para antes do resumo.
      className="group relative flex items-center gap-1.5 rounded-fx-sm font-semibold tabular-nums text-fx-text-1 underline-offset-2 transition-colors duration-150 after:absolute after:inset-x-0 after:-bottom-0.5 after:-top-4 hover:text-fx-brand-magenta hover:underline"
    >
      <span className="truncate">{linha.versao}</span>
      <ArrowRight
        aria-hidden
        className="size-3.5 shrink-0 text-fx-text-2 transition-transform duration-150 group-hover:translate-x-0.5"
      />
    </Link>
  );
}

/**
 * Publicada em que dia, ou rascunho.
 *
 * Rascunho não recebe "—": recebe a palavra, porque a diferença entre "ainda
 * não publicamos" e "não sabemos a data" é a única coisa que esta coluna
 * precisa deixar claro.
 */
function Publicacao({ linha }: { linha: LinhaDeRelease }) {
  if (linha.rascunho) {
    return <Etiqueta tom="informacao">Rascunho</Etiqueta>;
  }
  return <span className="tabular-nums text-fx-text-1">{linha.publicadoEm}</span>;
}

/**
 * Onde a versão chegou.
 *
 * Em clientes, não em ambientes: a pergunta da seção 6.9 é "quais clientes
 * receberam", e um cliente com produção e homologação atualizadas é um cliente,
 * não dois. A contagem de ambientes fica na ficha, onde cabe a linha a linha.
 *
 * Falha em aberto ganha etiqueta porque é a única coisa aqui que pede ação
 * hoje; agendamento é fato, não pendência.
 */
function Cobertura({ linha }: { linha: LinhaDeRelease }) {
  if (linha.concluidos === 0 && linha.emAberto === 0 && linha.falhas === 0) {
    return <span className="text-fx-text-2">Ninguém ainda</span>;
  }
  return (
    <span className="flex flex-wrap items-center gap-x-2 gap-y-1">
      {linha.concluidos > 0 ? (
        <span className="tabular-nums text-fx-text-1">
          {linha.clientes} {linha.clientes === 1 ? 'cliente' : 'clientes'}
        </span>
      ) : null}
      {/* "em aberto", e não "agendadas": a contagem soma o que está agendado
          com o que já está executando, e chamar de agendada uma atualização em
          curso é a tela afirmando o estado errado. */}
      {linha.emAberto > 0 ? (
        <span className="tabular-nums text-fx-text-2">{linha.emAberto} em aberto</span>
      ) : null}
      {linha.falhas > 0 ? (
        <Etiqueta tom="erro">
          {linha.falhas} {linha.falhas === 1 ? 'falha' : 'falhas'}
        </Etiqueta>
      ) : null}
    </span>
  );
}

/**
 * O que a lista diz quando não há uma versão sequer.
 *
 * Vazio aqui não é recorte malfeito — esta tela não tem filtro —, então a frase
 * diz o que fazer em vez de "nenhum resultado", que mandaria a pessoa procurar
 * um filtro que não existe.
 */
function Vazio() {
  return (
    <div className={cn(CARTAO, VAZIO)}>
      <span className="mb-1 flex h-11 w-11 items-center justify-center rounded-fx-pill bg-fx-bg text-fx-text-2">
        <Package className="h-5 w-5" aria-hidden="true" />
      </span>
      <p className={VAZIO_TITULO}>Nenhuma versão cadastrada</p>
      <p className="max-w-prose">
        Cadastre a versão com o número e o tamanho da mudança. Ela nasce como rascunho: as notas
        entram na ficha dela, e a publicação é o último passo, quando a versão está pronta para ir
        aos ambientes.
      </p>
    </div>
  );
}

export function ReleasesLista({ lista }: { lista: ListaDeReleases }) {
  if (lista.linhas.length === 0) return <Vazio />;

  return (
    <div className={CARTAO_TABELA}>
      {/* Desktop. `overflow-x-auto` aqui, e não no container externo, para o
          recorte arredondado continuar no lugar. */}
      <div className="hidden overflow-x-auto lg:block">
        <table className={cn(TABELA, 'min-w-[48rem]')}>
          <caption className="sr-only">
            Versões do produto, {lista.linhas.length} no total, rascunho primeiro e as publicadas da
            mais recente para a mais antiga
          </caption>
          <thead className={THEAD}>
            <tr>
              <th scope="col" className={TH}>
                Versão
              </th>
              <th scope="col" className={TH}>
                Mudança
              </th>
              <th scope="col" className={TH}>
                Publicação
              </th>
              <th scope="col" className={TH}>
                Notas
              </th>
              <th scope="col" className={TH}>
                Onde chegou
              </th>
            </tr>
          </thead>
          <tbody>
            {lista.linhas.map((linha) => (
              <tr key={linha.id} className={cn(TR, 'align-middle')}>
                <td className={cn(TD, 'max-w-[16rem] pb-3 pt-4')}>
                  <Versao linha={linha} />
                  {linha.resumo ? (
                    <p className={cn('mt-0.5 line-clamp-2', RESUMO)}>{linha.resumo}</p>
                  ) : null}
                </td>
                <td className={cn(TD, 'py-3')}>
                  <Etiqueta tom={tomDoTipoRelease(linha.tipo)}>
                    {ROTULO_TIPO_RELEASE[linha.tipo]}
                  </Etiqueta>
                </td>
                <td className={cn(TD, 'whitespace-nowrap py-3')}>
                  <Publicacao linha={linha} />
                </td>
                <td className={cn(TD, 'whitespace-nowrap py-3 tabular-nums')}>
                  {linha.notas === 0 ? (
                    <span className="text-fx-text-2">Nenhuma</span>
                  ) : (
                    linha.notas
                  )}
                </td>
                <td className={cn(TD, 'py-3')}>
                  <Cobertura linha={linha} />
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      {/* Celular e tablet */}
      <ul className="divide-y divide-fx-border lg:hidden">
        {lista.linhas.map((linha) => (
          <li key={linha.id} className="space-y-2 px-4 pb-3.5 pt-4 text-[13px] leading-[18px]">
            <div className="flex items-start justify-between gap-3">
              {/* `min-w-0` segura o `truncate` do número: sem ele o item flex
                  nasce com a largura do conteúdo e uma versão longa vaza pela
                  borda do cartão em 320 px. */}
              <div className="min-w-0">
                <Versao linha={linha} />
              </div>
              <span className="mt-0.5 shrink-0">
                <Etiqueta tom={tomDoTipoRelease(linha.tipo)}>
                  {ROTULO_TIPO_RELEASE[linha.tipo]}
                </Etiqueta>
              </span>
            </div>
            {linha.resumo ? (
              <p className={RESUMO}>{linha.resumo}</p>
            ) : null}
            <dl
              className={cn('flex flex-wrap items-center gap-x-4 gap-y-1.5', TIPO.legenda)}
            >
              <div className="flex items-center gap-1">
                <dt>Publicação</dt>
                <dd>
                  <Publicacao linha={linha} />
                </dd>
              </div>
              <div className="flex items-center gap-1">
                <dt>Notas</dt>
                <dd className="tabular-nums text-fx-text-1">{linha.notas}</dd>
              </div>
              <div className="flex min-w-0 max-w-full items-center gap-1">
                <dt className="sr-only">Onde chegou</dt>
                <dd className="min-w-0">
                  <Cobertura linha={linha} />
                </dd>
              </div>
            </dl>
          </li>
        ))}
      </ul>
    </div>
  );
}
