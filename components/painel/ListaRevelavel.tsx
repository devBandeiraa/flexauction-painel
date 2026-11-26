'use client';

import * as React from 'react';

export type ListaRevelavelProps = {
  /** Itens já renderizados pelo servidor, cada um com a sua `key`. */
  itens: readonly React.ReactNode[];
  /** Quantos aparecem antes do primeiro clique. */
  porVez: number;
  /** `ol` quando a ordem é informação (linha do tempo), `ul` quando não é. */
  ordenada?: boolean;
  /** Plural do que está na lista, para o botão dizer o que ele revela. */
  substantivo: string;
  /** O que o servidor cortou antes de mandar, quando cortou. */
  avisoDeCorte?: React.ReactNode;
};

/**
 * Lista longa que começa curta.
 *
 * Existe porque a ficha do cliente cresce com o cliente: medido no navegador,
 * a lista de 12 usuários dava 1.657 px e a de 30 atividades, 2.267 px — juntas,
 * cinco telas de celular entre o cabeçalho e o rodapé. É o mesmo problema da
 * tarefa 3.4b (23.686 px de histórico) e a mesma saída decidida lá (D-113):
 * sair de N em N, dizendo quantos faltam.
 *
 * Três cuidados que a versão ingênua não tem:
 *
 *  - **o botão diz o número que falta**, não "mostrar mais". Sem o número, a
 *    pessoa não sabe se clicar traz três linhas ou trezentas;
 *  - **o foco não se perde**: a lista cresce para baixo e o botão continua
 *    onde estava, então o teclado segue de onde parou;
 *  - **o corte é do navegador, não do servidor**. O servidor já mandou todos
 *    os itens, então revelar não custa requisição. Sem JavaScript a lista fica
 *    cortada no primeiro bloco — o mesmo que já vale para os controles da ficha
 *    do interessado, que são todos de cliente; o Painel inteiro pede JS.
 */
export function ListaRevelavel({
  itens,
  porVez,
  ordenada = false,
  substantivo,
  avisoDeCorte,
}: ListaRevelavelProps) {
  const [mostrando, setMostrando] = React.useState(porVez);
  const visiveis = Math.min(mostrando, itens.length);
  const faltam = itens.length - visiveis;
  const Lista = ordenada ? 'ol' : 'ul';

  return (
    <>
      <Lista className="divide-y divide-line">{itens.slice(0, visiveis)}</Lista>

      {faltam > 0 ? (
        <div className="border-t border-line px-4 py-3">
          <button
            type="button"
            onClick={() => setMostrando((atual) => atual + porVez)}
            className="inline-flex h-9 items-center rounded-md border border-line-strong bg-surface px-3 text-[0.8125rem] font-medium text-ink transition-colors duration-150 hover:border-ink/25 hover:bg-surface-sunken focus-visible:outline-none focus-visible:ring-4 focus-visible:ring-coral/20"
          >
            Mostrar mais {Math.min(porVez, faltam)} de {faltam} {substantivo}
          </button>
          {avisoDeCorte ? <div className="mt-2 text-xs text-muted">{avisoDeCorte}</div> : null}
        </div>
      ) : (
        avisoDeCorte ? (
          <div className="border-t border-line px-4 py-3 text-xs text-muted">{avisoDeCorte}</div>
        ) : null
      )}
    </>
  );
}
