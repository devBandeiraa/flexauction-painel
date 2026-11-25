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
  return (
    <div className="space-y-2">
      <h1 className="font-display text-2xl font-semibold tracking-[-0.02em] text-navy">
        {titulo}
      </h1>
      {apoio ? (
        // `break-words` porque esta linha carrega dado: um endereço de e-mail
        // sem hífen nem espaço (`nome@empresaholdingsexemplo.com.br`) não tem
        // onde quebrar e atravessaria a coluna num celular de 320px.
        <p className="text-sm leading-relaxed text-muted [overflow-wrap:anywhere]">{apoio}</p>
      ) : null}
    </div>
  );
}
