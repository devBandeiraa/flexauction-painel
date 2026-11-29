import type { Metadata } from 'next';
import Link from 'next/link';
import { notFound } from 'next/navigation';
import { ArrowLeft } from 'lucide-react';
import { ReleaseFicha } from '@/components/painel/ReleaseFicha';
import { ROTA_RELEASES, fichaDeRelease, rotaDoRelease } from '@/lib/releases/releases';
import { abrirTelaDasReleases } from '../moldura';
import {
  agendarAtualizacaoDeAmbiente,
  mudarEstadoDaAtualizacaoDeAmbiente,
  removerNotaDaVersao,
  salvarNotaDaVersao,
  salvarVersao,
} from '../acoes';

export const metadata: Metadata = {
  title: 'Versão · Painel',
  // Nome de cliente e janela de atualização: não entra em índice.
  robots: { index: false, follow: false },
};

export const dynamic = 'force-dynamic';

type Params = { params: { id: string } };

/**
 * A ficha de uma versão (seção 6.9; tarefa 6.16).
 *
 * O `id` da URL **não** é confiado: `fichaDeRelease` exige escopo e permissão, e
 * um id que não existe cai no `notFound` — a mesma resposta de um id inventado.
 */
export default function FichaDeReleasePage({ params }: Params) {
  const caminho = rotaDoRelease(params.id);
  const { db, ctx, tokenCsrf, moldura, semPermissao } = abrirTelaDasReleases(caminho);
  if (semPermissao) return semPermissao;

  const ficha = fichaDeRelease(db, ctx, params.id);
  if (!ficha) notFound();

  return moldura(
    <div className="mx-auto w-full max-w-[64rem] space-y-6">
      <Link
        href={ROTA_RELEASES}
        className="group inline-flex items-center gap-1.5 rounded-sm text-[0.8125rem] text-muted underline-offset-4 outline-none hover:text-ink hover:underline focus-visible:ring-2 focus-visible:ring-coral/50"
      >
        <ArrowLeft
          aria-hidden
          className="size-3.5 transition-transform duration-150 group-hover:-translate-x-0.5"
        />
        Todas as versões
      </Link>

      <div className="space-y-2">
        {/* `[overflow-wrap:anywhere]` porque o número da versão é texto de quem
            digitou e vai a 40 caracteres: um `2026.11.29-rc1+homologacao.acervo.b7f3e9`
            não tem onde quebrar, e sem isto a página ganhava rolagem horizontal
            em 320 px — o script mediu 338 px de largura numa janela de 320. */}
        <h1 className="font-display text-xl font-semibold tabular-nums tracking-[-0.02em] text-navy [overflow-wrap:anywhere] sm:text-2xl">
          Versão {ficha.versao}
        </h1>
        {ficha.podeEditar ? null : (
          <p className="text-xs text-muted">Somente leitura para o seu perfil</p>
        )}
      </div>

      <ReleaseFicha
        ficha={ficha}
        tokenCsrf={tokenCsrf}
        acoes={{
          release: salvarVersao,
          nota: salvarNotaDaVersao,
          removerNota: removerNotaDaVersao,
          agendar: agendarAtualizacaoDeAmbiente,
          estado: mudarEstadoDaAtualizacaoDeAmbiente,
        }}
      />
    </div>,
  );
}
