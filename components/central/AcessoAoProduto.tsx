import { ArrowUpRight, Lock } from 'lucide-react';
import { Etiqueta } from '@/components/ui/Etiqueta';
import type { MeuAcessoAoProduto } from '@/lib/produto/acesso-produto';

export type AcessoAoProdutoProps = {
  dados: MeuAcessoAoProduto;
};

/**
 * Acesso ao sistema de leilões, na Central (seção 5.7; tarefa 4.13).
 *
 * Componente de servidor: a tela não tem formulário, nenhum estado e nada a
 * interromper — é uma lista de destinos, ou a explicação de por que ela não
 * está aqui. `'use client'` só para desenhar links seria mandar JavaScript ao
 * navegador para nada.
 *
 * ---------------------------------------------------------------------------
 * Os dois desenhos
 * ---------------------------------------------------------------------------
 * **Liberado**: os destinos, um por linha, com o que cada um é. Linha e não
 * cartão: são cinco itens da mesma natureza, e cinco cartões de ícone, título e
 * texto é o andaime preguiçoso — a lista deixa o olho descer pelos títulos e o
 * alvo de clique cobre a linha inteira, que é o que o dedo quer em 320 px.
 *
 * **Bloqueado**: a tela diz **o que falta**, item por item, e diz também o que
 * ela não vai fazer — nenhum endereço aparece até as três condições valerem.
 * A honestidade aqui é o produto: "em breve" ensinaria a pessoa a voltar e
 * olhar, e "sem permissão" seco deixaria no ar se o ambiente existe.
 *
 * Nenhuma URL chega a este componente quando o acesso está bloqueado:
 * `meuAcessoAoProduto` não a lê do banco (ver o módulo). Aqui não há filtro a
 * esquecer.
 */
export function AcessoAoProduto({ dados }: AcessoAoProdutoProps) {
  return (
    <div className="space-y-6">
      <header className="space-y-1.5">
        <div className="flex flex-wrap items-center gap-x-3 gap-y-1.5">
          <h1 className="text-xl font-semibold tracking-[-0.011em] text-ink">
            Acesso ao sistema de leilões
          </h1>
          {dados.liberado ? (
            <Etiqueta tom="sucesso" descricao="Os endereços do seu ambiente estão disponíveis">
              Liberado
            </Etiqueta>
          ) : (
            <Etiqueta tom="neutro" descricao="Os endereços ainda não estão disponíveis">
              Indisponível
            </Etiqueta>
          )}
        </div>
        <p className="max-w-[62ch] text-sm leading-relaxed text-muted">
          {dados.liberado
            ? 'Cada endereço abre em uma aba nova e pede a sua própria senha: a Flex Auction não guarda nem compartilha credencial de acesso ao seu ambiente.'
            : 'Esta é a página dos endereços do seu ambiente de leilões. Eles aparecem aqui quando as condições abaixo estiverem cumpridas.'}
        </p>
        {dados.liberado && dados.liberadoEm ? (
          <p className="text-xs text-muted">Liberado pela Flex Auction em {dados.liberadoEm}.</p>
        ) : null}
      </header>

      {dados.liberado ? <Destinos dados={dados} /> : <Faltas dados={dados} />}
    </div>
  );
}

function Destinos({ dados }: AcessoAoProdutoProps) {
  if (dados.links.length === 0) {
    // Liberado e sem endereço nenhum é ficha incompleta do lado da Flex. A
    // pessoa não tem como resolver, então a tela diz o fato e para quem falar,
    // em vez de mostrar uma lista vazia que parece defeito do navegador.
    return (
      <section className="rounded-lg border border-line bg-surface p-4 shadow-[0_1px_2px_rgba(16,24,40,0.04)]">
        <h2 className="text-[0.9375rem] font-semibold text-ink">Nenhum endereço cadastrado</h2>
        <p className="mt-1 max-w-[62ch] text-[0.8125rem] leading-relaxed text-muted">
          O seu acesso está liberado, mas os endereços do ambiente ainda não foram informados pela
          Flex Auction. Fale com a nossa equipe para concluir.
        </p>
      </section>
    );
  }

  return (
    <section className="overflow-hidden rounded-lg border border-line bg-surface shadow-[0_1px_2px_rgba(16,24,40,0.04)]">
      <h2 className="border-b border-line px-4 py-3 text-[0.9375rem] font-semibold text-ink">
        Seus endereços
      </h2>
      <ul className="divide-y divide-line">
        {dados.links.map((link) => (
          <li key={link.chave}>
            {/* O alvo é a linha inteira, e `break-all` no endereço: URL de 90
                caracteres sem espaço é o que rola a página na horizontal em
                320 px se ninguém mandar quebrar. */}
            <a
              href={link.url}
              target="_blank"
              rel="noreferrer noopener"
              className="group flex items-start gap-3 px-4 py-3.5 transition-colors hover:bg-surface-sunken/60 focus-visible:bg-surface-sunken/60 focus-visible:outline-none"
            >
              <span className="min-w-0 flex-1">
                <span className="block text-sm font-medium text-ink group-hover:text-coral-text">
                  {link.titulo}
                </span>
                <span className="mt-0.5 block text-[0.8125rem] leading-relaxed text-muted">
                  {link.descricao}
                </span>
                <span className="mt-1 block break-all font-mono text-xs leading-relaxed text-muted">
                  {link.url}
                </span>
              </span>
              <ArrowUpRight
                className="mt-0.5 h-4 w-4 shrink-0 text-muted transition-transform group-hover:-translate-y-0.5 group-hover:translate-x-0.5 group-hover:text-coral-text motion-reduce:transition-none motion-reduce:group-hover:translate-x-0 motion-reduce:group-hover:translate-y-0"
                aria-hidden="true"
              />
              <span className="sr-only">(abre em uma aba nova)</span>
            </a>
          </li>
        ))}
      </ul>
    </section>
  );
}

function Faltas({ dados }: AcessoAoProdutoProps) {
  return (
    <section className="rounded-lg border border-line bg-surface shadow-[0_1px_2px_rgba(16,24,40,0.04)]">
      <div className="flex items-start gap-2.5 border-b border-line px-4 py-3">
        <Lock className="mt-0.5 h-4 w-4 shrink-0 text-muted" aria-hidden="true" />
        <div className="min-w-0">
          <h2 className="text-[0.9375rem] font-semibold text-ink">
            {dados.faltas.length === 1 ? 'Falta uma condição' : `Faltam ${dados.faltas.length} condições`}
          </h2>
          <p className="mt-0.5 text-xs leading-relaxed text-muted">
            As três têm de valer ao mesmo tempo. Até lá, nenhum endereço é mostrado nesta página.
          </p>
        </div>
      </div>

      <dl className="divide-y divide-line">
        {dados.faltas.map((falta) => (
          <div key={falta.chave} className="px-4 py-3.5">
            <dt className="text-sm font-medium text-ink">{falta.titulo}</dt>
            <dd className="mt-1 max-w-[62ch] text-[0.8125rem] leading-relaxed text-muted">
              {falta.texto}
            </dd>
          </div>
        ))}
      </dl>
    </section>
  );
}
