import type { Metadata } from 'next';
import Link from 'next/link';
import { notFound } from 'next/navigation';
import { ArrowLeft } from 'lucide-react';
import { ReleaseFicha } from '@/components/painel/ReleaseFicha';
import { TIPO } from '@/components/painel/estilo';
import { classesBotao } from '@/components/ui/Botao';
import { cn } from '@/lib/utils';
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
    // A ficha fica numa coluna de leitura (64rem), alinhada à esquerda como as
    // outras fichas do painel, em vez de centrada no meio da área de conteúdo.
    <div className="flex w-full max-w-[64rem] flex-col gap-5">
      <div className="flex flex-wrap items-start gap-x-3 gap-y-3">
        <Link
          href={ROTA_RELEASES}
          className={cn(classesBotao({ variante: 'neutro', tamanho: 'md' }), 'shrink-0')}
        >
          <ArrowLeft className="h-4 w-4" aria-hidden="true" />
          Todas as versões
        </Link>

        <div className="min-w-0 flex-1 basis-[240px]">
          {/* `[overflow-wrap:anywhere]` porque o número da versão é texto de quem
              digitou e vai a 40 caracteres: um `2026.11.29-rc1+homologacao.acervo.b7f3e9`
              não tem onde quebrar, e sem isto a página ganhava rolagem horizontal
              em 320 px — o script mediu 338 px de largura numa janela de 320. */}
          <h1 className={cn(TIPO.h1, 'tabular-nums [overflow-wrap:anywhere]')}>
            Versão {ficha.versao}
          </h1>
          {ficha.podeEditar ? null : (
            <p className={cn('mt-1', TIPO.legenda)}>Somente leitura para o seu perfil</p>
          )}
        </div>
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
    `Versão ${ficha.versao}`,
  );
}
