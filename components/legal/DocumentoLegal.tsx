import * as React from 'react';
import Link from 'next/link';
import { ArrowLeft, FileWarning } from 'lucide-react';
import { Marca } from '@/components/marca/Marca';
import {
  todosOsDocumentosLegais,
  type MetadadosDocumentoLegal,
} from '@/lib/dominio/legal.ts';
import { cn } from '@/lib/utils';

export type SecaoLegal = {
  /** Âncora estável: entra em link externo, então não muda sem motivo. */
  id: string;
  titulo: string;
  corpo: React.ReactNode;
};

/**
 * Trecho que depende de decisão humana — razão social, prazo de retenção, foro.
 * Fica visível de propósito: um rascunho que esconde o que falta vira texto
 * publicado por engano. `data-pendente` permite varrer a página por eles.
 */
export function Pendente({ children }: { children: React.ReactNode }) {
  return (
    <mark
      data-pendente=""
      /* Respiro horizontal mínimo: com `px-1.5`, o realce passava do texto e a
         pontuação seguinte parecia solta ("a confirmar ."). */
      className="box-decoration-clone rounded-[3px] bg-warning-bg px-0.5 py-0.5 text-warning"
    >
      {children}
    </mark>
  );
}

/** Parágrafo e lista do corpo: medida de leitura e ritmo em um lugar só. */
export function P({ children }: { children: React.ReactNode }) {
  return <p className="mt-3 text-[0.9375rem] leading-[1.7] text-ink-soft">{children}</p>;
}

export function Lista({ children }: { children: React.ReactNode }) {
  return (
    <ul className="mt-3 space-y-2 text-[0.9375rem] leading-[1.7] text-ink-soft">{children}</ul>
  );
}

export function Item({ children }: { children: React.ReactNode }) {
  return (
    <li className="relative pl-5 before:absolute before:left-0 before:top-[0.7em] before:h-1.5 before:w-1.5 before:rounded-full before:bg-line-strong">
      {children}
    </li>
  );
}

function dataPorExtenso(iso: string): string {
  // Data fixa vinda do catálogo (não é "agora"), então formatar é seguro no
  // servidor: não há diferença de fuso entre render e hidratação.
  const [ano, mes, dia] = iso.split('-');
  return `${dia}/${mes}/${ano}`;
}

export type DocumentoLegalProps = {
  documento: MetadadosDocumentoLegal;
  secoes: SecaoLegal[];
};

/**
 * Moldura de documento legal. Modo de leitura: uma coluna de texto na medida
 * confortável, o índice ao lado em tela larga e acima do texto no celular, e o
 * estado de rascunho dito antes da primeira palavra do documento.
 */
export function DocumentoLegalPagina({ documento, secoes }: DocumentoLegalProps) {
  const outros = todosOsDocumentosLegais().filter((d) => d.id !== documento.id);

  return (
    <div className="min-h-dvh bg-bg">
      <header className="border-b border-line bg-surface">
        <div className="mx-auto flex w-full max-w-5xl items-center justify-between gap-4 px-6 py-4">
          <Link
            href="/"
            className="rounded-md focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-coral focus-visible:ring-offset-2"
          >
            <Marca area="Documentos públicos" />
          </Link>
          <Link
            href="/"
            className="inline-flex items-center gap-1.5 rounded-md px-2 py-1.5 text-[0.8125rem] font-medium text-muted transition-colors hover:text-navy focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-coral focus-visible:ring-offset-2"
          >
            <ArrowLeft className="h-3.5 w-3.5" aria-hidden="true" />
            {/* No celular, o rótulo curto evita que o cabeçalho quebre em duas
                linhas e esmague a assinatura da marca ao lado. */}
            <span className="sm:hidden">Voltar</span>
            <span className="hidden sm:inline">Voltar à plataforma</span>
          </Link>
        </div>
      </header>

      <main className="mx-auto w-full max-w-5xl px-6 py-10 lg:py-14">
        <h1 className="font-display text-[1.75rem] font-semibold leading-tight tracking-[-0.02em] text-navy sm:text-[2rem]">
          {documento.titulo}
        </h1>
        <p className="mt-3 max-w-[68ch] text-[0.9375rem] leading-[1.7] text-muted">
          {documento.resumo}
        </p>

        <dl className="mt-5 flex flex-wrap gap-x-8 gap-y-2 border-y border-line py-3 text-[0.8125rem]">
          <div className="flex gap-2">
            <dt className="text-muted">Versão</dt>
            <dd className="font-medium text-ink" data-numerico>
              {documento.versao}
            </dd>
          </div>
          <div className="flex gap-2">
            <dt className="text-muted">Vigente desde</dt>
            <dd className="font-medium text-ink" data-numerico>
              {dataPorExtenso(documento.vigenteDesde)}
            </dd>
          </div>
        </dl>

        {documento.rascunho ? (
          <div className="mt-6 flex items-start gap-3 rounded-lg border border-warning/20 bg-warning-bg px-4 py-3.5 text-warning">
            <FileWarning className="mt-0.5 h-4.5 w-4.5 shrink-0" aria-hidden="true" />
            <div className="space-y-1.5 text-[0.8125rem] leading-relaxed">
              <p className="font-semibold">RASCUNHO, requer revisão jurídica</p>
              <p>
                Este texto foi redigido como ponto de partida para a revisão de um advogado e
                ainda <strong className="font-semibold">não vale</strong> como documento
                jurídico da FlexAuction. Os trechos destacados dependem de decisão da empresa.
                Nenhuma contratação real deve se apoiar nesta versão.
              </p>
            </div>
          </div>
        ) : null}

        <div className="mt-10 gap-12 lg:grid lg:grid-cols-[minmax(0,1fr)_14rem] lg:items-start">
          <article className="order-1 max-w-[68ch]">
            {secoes.map((secao, indice) => (
              <section
                key={secao.id}
                id={secao.id}
                className={cn('scroll-mt-20', indice > 0 && 'mt-10 border-t border-line pt-8')}
              >
                <h2 className="font-display text-[1.0625rem] font-semibold tracking-[-0.01em] text-navy">
                  <span className="mr-2 text-muted" data-numerico>
                    {indice + 1}.
                  </span>
                  {secao.titulo}
                </h2>
                {secao.corpo}
              </section>
            ))}
          </article>

          {/* Índice: ao lado em tela larga, no fim da página no celular — onde
              ele serve de navegação para o próximo documento em vez de empurrar
              o texto para baixo. */}
          <nav
            aria-label="Índice do documento"
            className="order-2 mt-12 border-t border-line pt-6 lg:sticky lg:top-8 lg:mt-0 lg:border-t-0 lg:pt-0"
          >
            <p className="text-[0.6875rem] font-semibold uppercase tracking-[0.1em] text-muted">
              Nesta página
            </p>
            <ol className="mt-3 space-y-1.5">
              {secoes.map((secao, indice) => (
                <li key={secao.id}>
                  <a
                    href={`#${secao.id}`}
                    className="group flex gap-2 rounded text-[0.8125rem] leading-snug text-muted transition-colors hover:text-navy focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-coral focus-visible:ring-offset-2"
                  >
                    <span data-numerico>{indice + 1}.</span>
                    <span className="group-hover:underline group-hover:underline-offset-2">
                      {secao.titulo}
                    </span>
                  </a>
                </li>
              ))}
            </ol>

            <p className="mt-8 text-[0.6875rem] font-semibold uppercase tracking-[0.1em] text-muted">
              Outros documentos
            </p>
            <ul className="mt-3 space-y-1.5">
              {outros.map((doc) => (
                <li key={doc.id}>
                  <Link
                    href={doc.caminho}
                    className="rounded text-[0.8125rem] leading-snug text-muted underline-offset-2 transition-colors hover:text-navy hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-coral focus-visible:ring-offset-2"
                  >
                    {doc.titulo}
                  </Link>
                </li>
              ))}
            </ul>
          </nav>
        </div>
      </main>

      <footer className="border-t border-line bg-surface">
        <div className="mx-auto w-full max-w-5xl px-6 py-6 text-[0.8125rem] text-muted">
          <p>
            FlexAuction — {documento.titulo}, versão {documento.versao}. Dúvidas sobre este
            documento: <Pendente>canal de contato a definir pela empresa</Pendente>.
          </p>
        </div>
      </footer>
    </div>
  );
}
