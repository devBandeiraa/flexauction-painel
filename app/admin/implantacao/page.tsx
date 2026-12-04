import type { Metadata } from 'next';
import { ImplantacaoFila } from '@/components/painel/ImplantacaoFila';
import { PAGINA_APOIO, PAGINA_CABECALHO, TIPO } from '@/components/painel/estilo';
import { cn } from '@/lib/utils';
import { ROTA_IMPLANTACAO, listaDeImplantacoes } from '@/lib/implantacao/implantacao';
import { abrirTelaDaImplantacao } from './moldura';

export const metadata: Metadata = {
  title: 'Implantação · Painel',
  // Carteira de clientes e estado de provisionamento: não entra em índice.
  robots: { index: false, follow: false },
};

export const dynamic = 'force-dynamic';

const CAMINHO = ROTA_IMPLANTACAO;

/**
 * A fila de implantações (seção 6.8; tarefa 6.15).
 *
 * A página não monta consulta nenhuma: pede a leitura com guarda e travessia
 * por dentro (D-250, D-252) e desenha.
 */
export default function ImplantacaoPage() {
  const { db, ctx, moldura, semPermissao } = abrirTelaDaImplantacao(CAMINHO);
  if (semPermissao) return semPermissao;

  const lista = listaDeImplantacoes(db, ctx);

  return moldura(
    <div className="flex flex-col gap-5">
      <div className={PAGINA_CABECALHO}>
        <div className="min-w-0">
          <h1 className={TIPO.h1}>Implantação</h1>
          <p className={cn(PAGINA_APOIO, 'max-w-prose')}>
            O projeto de entrada em produção de cada cliente, do que ainda não terminou para o que já
            está pronto. É o checklist obrigatório daqui que autoriza a liberação do acesso ao
            produto: enquanto faltar um item, a liberação é recusada no servidor.
          </p>
          <p className={cn('mt-2 tabular-nums', TIPO.legenda)}>
            {lista.abertas === 0
              ? 'Nenhuma implantação em aberto'
              : `${lista.abertas} em aberto`}
            {lista.prontas > 0 ? ` · ${lista.prontas} ${lista.prontas === 1 ? 'pronta' : 'prontas'} para liberar` : ''}
            {lista.semImplantacao > 0
              ? ` · ${lista.semImplantacao} ${
                  lista.semImplantacao === 1 ? 'cliente sem implantação aberta' : 'clientes sem implantação aberta'
                }`
              : ''}
          </p>
        </div>
      </div>

      <ImplantacaoFila lista={lista} />
    </div>,
  );
}
