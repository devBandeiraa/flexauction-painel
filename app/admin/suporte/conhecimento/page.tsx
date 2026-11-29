import type { Metadata } from 'next';
import { SuporteAbas } from '@/components/painel/SuporteAbas';
import { SuporteConhecimento } from '@/components/painel/SuporteConhecimento';
import { conhecimentoDoPainel, ROTA_CONHECIMENTO } from '@/lib/suporte/conteudo';
import { abrirTelaDaFila } from '../moldura';
import { gravarVerbete, publicarVerbete } from '../acoes-conteudo';

export const metadata: Metadata = {
  title: 'Base de conhecimento · Painel',
  robots: { index: false, follow: false },
};

export const dynamic = 'force-dynamic';

/**
 * Base de conhecimento e perguntas frequentes (seção 6.8; tarefa 6.14).
 *
 * Mesma moldura e mesma permissão de leitura da fila (`suporte.ler`), com texto
 * de recusa próprio.
 */
export default function ConhecimentoDoSuportePage() {
  const { db, ctx, tokenCsrf, moldura, semPermissao } = abrirTelaDaFila(ROTA_CONHECIMENTO, {
    titulo: 'Você não acessa a base de conhecimento',
    texto:
      'O seu perfil não inclui a permissão de ver o suporte dos clientes. A base é o que a ajuda da Central mostra a cada empresa, então ela fica com o time de suporte e com o administrador master.',
  });
  if (semPermissao) return semPermissao;

  const dados = conhecimentoDoPainel(db, ctx);

  return moldura(
    <div className="mx-auto w-full max-w-[90rem] space-y-6">
      <SuporteAbas atual={ROTA_CONHECIMENTO} />

      <div className="space-y-1">
        <h1 className="font-display text-xl font-semibold tracking-[-0.02em] text-navy sm:text-2xl">
          Base de conhecimento
        </h1>
        <p className="max-w-prose text-sm leading-relaxed text-muted">
          Os artigos, vídeos e perguntas frequentes que a ajuda da Central mostra. Cada verbete
          nasce rascunho e só aparece para o cliente depois de publicado.
        </p>
        <p className="text-xs tabular-nums text-muted">
          {dados.itens.length === 0
            ? 'Nenhum verbete cadastrado'
            : `${dados.publicados} ${
                dados.publicados === 1 ? 'publicado' : 'publicados'
              } · ${dados.rascunhos} ${
                dados.rascunhos === 1 ? 'rascunho' : 'rascunhos'
              } · ${dados.categorias.length} ${
                dados.categorias.length === 1 ? 'categoria' : 'categorias'
              }`}
        </p>
      </div>

      <SuporteConhecimento
        dados={dados}
        acaoGravar={gravarVerbete}
        acaoPublicar={publicarVerbete}
        tokenCsrf={tokenCsrf}
      />
    </div>,
  );
}
