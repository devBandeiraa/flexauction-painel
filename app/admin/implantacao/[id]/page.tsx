import type { Metadata } from 'next';
import Link from 'next/link';
import { notFound } from 'next/navigation';
import { ArrowLeft } from 'lucide-react';
import { ImplantacaoFicha } from '@/components/painel/ImplantacaoFicha';
import { Etiqueta } from '@/components/ui/Etiqueta';
import { ROTA_IMPLANTACAO, fichaDeImplantacao, rotaDaImplantacao } from '@/lib/implantacao/implantacao';
import { eStatusCliente, rotuloInternoCliente } from '@/lib/dominio/cliente-status';
import { tomDoEstadoCliente } from '@/components/ui/tom-cliente';
import { abrirTelaDaImplantacao } from '../moldura';
import {
  abrirImplantacaoDoCliente,
  definirConclusaoDoItemDoChecklist,
  mudarEstadoDaImplantacaoDoCliente,
  removerItemDoChecklist,
  salvarItemDoChecklist,
} from '../acoes';

export const metadata: Metadata = {
  title: 'Implantação do cliente · Painel',
  // Checklist e observação de um cliente nomeado: não entra em índice.
  robots: { index: false, follow: false },
};

export const dynamic = 'force-dynamic';

type Params = { params: { id: string } };

/**
 * A ficha de implantação de uma empresa (seções 6.8 e 7; tarefa 6.15).
 *
 * O `id` da URL é a organização, e ele **não** é confiado: `fichaDeImplantacao`
 * exige escopo e permissão, e o repositório exige a empresa declarada — um id
 * de outra empresa não atravessa, e um id que não existe cai no `notFound`, que
 * é a mesma resposta de um id inventado. A tela não distingue os dois casos de
 * propósito: dizer "essa empresa existe, mas não é sua" é contar o que a pessoa
 * não deveria saber.
 */
export default function FichaDeImplantacaoPage({ params }: Params) {
  const caminho = rotaDaImplantacao(params.id);
  const { db, ctx, tokenCsrf, moldura, semPermissao } = abrirTelaDaImplantacao(caminho);
  if (semPermissao) return semPermissao;

  const ficha = fichaDeImplantacao(db, ctx, params.id);
  if (!ficha) notFound();

  return moldura(
    <div className="mx-auto w-full max-w-[64rem] space-y-6">
      <Link
        href={ROTA_IMPLANTACAO}
        className="group inline-flex items-center gap-1.5 rounded-sm text-[0.8125rem] text-muted underline-offset-4 outline-none hover:text-ink hover:underline focus-visible:ring-2 focus-visible:ring-coral/50"
      >
        <ArrowLeft
          aria-hidden
          className="size-3.5 transition-transform duration-150 group-hover:-translate-x-0.5"
        />
        Todas as implantações
      </Link>

      <div className="space-y-2">
        <h1 className="font-display text-xl font-semibold tracking-[-0.02em] text-navy sm:text-2xl">
          {ficha.razaoSocial}
        </h1>
        <div className="flex flex-wrap items-center gap-2">
          {/* O rótulo interno, e não o status cru do banco: "EM_IMPLANTACAO" é
              nome de coluna, não é o que a equipe chama a situação. */}
          {eStatusCliente(ficha.statusCliente) ? (
            <Etiqueta tom={tomDoEstadoCliente(ficha.statusCliente)}>
              {rotuloInternoCliente(ficha.statusCliente)}
            </Etiqueta>
          ) : null}
          {ficha.podeEditar ? null : (
            <span className="text-xs text-muted">Somente leitura para o seu perfil</span>
          )}
        </div>
      </div>

      <ImplantacaoFicha
        ficha={ficha}
        tokenCsrf={tokenCsrf}
        acoes={{
          abrir: abrirImplantacaoDoCliente,
          estado: mudarEstadoDaImplantacaoDoCliente,
          item: salvarItemDoChecklist,
          conclusao: definirConclusaoDoItemDoChecklist,
          remover: removerItemDoChecklist,
        }}
      />
    </div>,
  );
}
