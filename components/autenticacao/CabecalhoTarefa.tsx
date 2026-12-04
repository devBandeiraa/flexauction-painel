export type CabecalhoTarefaProps = {
  /** O que esta tela está pedindo, agora. Muda junto com o estado. */
  titulo: string;
  /** Uma frase de apoio. Some quando não há o que acrescentar. */
  apoio?: string;
};

/**
 * Cabeçalho da coluna de tarefa.
 *
 * Existe porque o título precisa acompanhar o estado: quando a senha já foi
 * trocada, manter "Criar uma senha nova" no alto da tela contradiz a própria
 * confirmação logo abaixo. É markup puro, sem estado e sem `'use client'`, para
 * servir ao componente de servidor e ao de cliente da mesma tela.
 */
export function CabecalhoTarefa({ titulo, apoio }: CabecalhoTarefaProps) {
  // Classes `painel:`: título 24/30 em 700 e apoio 14/20 em text-2, como o
  // cabeçalho das telas do Painel. Na Central nada muda.
  return (
    <div className="space-y-2 painel:space-y-1">
      <h1 className="font-display text-2xl font-semibold tracking-[-0.02em] text-navy painel:text-[24px] painel:font-bold painel:leading-[30px] painel:tracking-normal painel:text-fx-text-1">
        {titulo}
      </h1>
      {apoio ? (
        // `break-words` porque esta linha carrega dado: um endereço de e-mail
        // sem hífen nem espaço (`nome@empresaholdingsexemplo.com.br`) não tem
        // onde quebrar e atravessaria a coluna num celular de 320px.
        <p className="text-sm leading-relaxed text-muted [overflow-wrap:anywhere] painel:text-[14px] painel:leading-5 painel:text-fx-text-2">
          {apoio}
        </p>
      ) : null}
    </div>
  );
}
