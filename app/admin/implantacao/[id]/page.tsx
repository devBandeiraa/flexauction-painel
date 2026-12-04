import type { Metadata } from 'next';
import Link from 'next/link';
import { notFound } from 'next/navigation';
import { ArrowLeft } from 'lucide-react';
import { ImplantacaoFicha } from '@/components/painel/ImplantacaoFicha';
import { TIPO } from '@/components/painel/estilo';
import { classesBotao } from '@/components/ui/Botao';
import { Etiqueta } from '@/components/ui/Etiqueta';
import { cn } from '@/lib/utils';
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
    <div className="flex flex-col gap-5">
      {/* Voltar ao lado do título, como no canvas e nas outras fichas: botão
          secundário com o nome de onde volta. */}
      <div className="flex flex-wrap items-start gap-x-3 gap-y-3">
        <Link
          href={ROTA_IMPLANTACAO}
          className={cn(classesBotao({ variante: 'neutro', tamanho: 'md' }), 'shrink-0')}
        >
          <ArrowLeft aria-hidden className="h-4 w-4" />
          Todas as implantações
        </Link>

        <div className="min-w-0 flex-1 basis-[240px]">
          <h1 className={cn(TIPO.h1, '[overflow-wrap:anywhere]')}>{ficha.razaoSocial}</h1>
          <div className="mt-2 flex flex-wrap items-center gap-2">
            {/* O rótulo interno, e não o status cru do banco: "EM_IMPLANTACAO" é
                nome de coluna, não é o que a equipe chama a situação. */}
            {eStatusCliente(ficha.statusCliente) ? (
              <Etiqueta tom={tomDoEstadoCliente(ficha.statusCliente)}>
                {rotuloInternoCliente(ficha.statusCliente)}
              </Etiqueta>
            ) : null}
            {ficha.podeEditar ? null : (
              <span className={TIPO.legenda}>Somente leitura para o seu perfil</span>
            )}
          </div>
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
    ficha.razaoSocial,
  );
}
