import type { Metadata } from 'next';
import { ReleaseCadastro } from '@/components/painel/ReleaseCadastro';
import { ReleasesLista } from '@/components/painel/ReleasesLista';
import { pode } from '@/lib/auth/rbac';
import { PERMISSAO_EDICAO, ROTA_RELEASES, listaDeReleases } from '@/lib/releases/releases';
import { abrirTelaDasReleases } from './moldura';
import { salvarVersao } from './acoes';

export const metadata: Metadata = {
  title: 'Versões · Painel',
  // Cobertura por cliente e roteiro de atualização: não entra em índice.
  robots: { index: false, follow: false },
};

export const dynamic = 'force-dynamic';

const CAMINHO = ROTA_RELEASES;

/**
 * A lista de versões do produto (seção 6.9; tarefa 6.16).
 *
 * A página não monta consulta nenhuma: pede a leitura com guarda e travessia
 * por dentro (D-250, D-252) e desenha.
 */
export default function ReleasesPage() {
  const { db, ctx, tokenCsrf, moldura, semPermissao } = abrirTelaDasReleases(CAMINHO);
  if (semPermissao) return semPermissao;

  const lista = listaDeReleases(db, ctx);

  return moldura(
    <div className="mx-auto w-full max-w-[90rem] space-y-6">
      <div className="space-y-1">
        <h1 className="font-display text-xl font-semibold tracking-[-0.02em] text-navy sm:text-2xl">
          Versões
        </h1>
        <p className="max-w-prose text-sm leading-relaxed text-muted">
          As versões do produto, o que cada uma mudou e quais ambientes de quais clientes já a
          receberam. Esta tela registra o que a operação fez — ela não executa atualização nenhuma.
        </p>
        <p className="text-xs tabular-nums text-muted">
          {lista.linhas.length === 0
            ? 'Nenhuma versão cadastrada'
            : `${lista.publicadas} ${lista.publicadas === 1 ? 'publicada' : 'publicadas'}`}
          {lista.rascunhos > 0
            ? ` · ${lista.rascunhos} ${lista.rascunhos === 1 ? 'rascunho' : 'rascunhos'}`
            : ''}
          {lista.emAberto > 0
            ? ` · ${lista.emAberto} ${
                lista.emAberto === 1 ? 'atualização em aberto' : 'atualizações em aberto'
              }`
            : ''}
        </p>
      </div>

      {pode(ctx, PERMISSAO_EDICAO) ? (
        <ReleaseCadastro acao={salvarVersao} tokenCsrf={tokenCsrf} />
      ) : null}

      <ReleasesLista lista={lista} />
    </div>,
  );
}
