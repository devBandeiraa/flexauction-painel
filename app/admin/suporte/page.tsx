import type { Metadata } from 'next';
import { FilaChamados } from '@/components/painel/FilaChamados';
import { SuporteAbas } from '@/components/painel/SuporteAbas';
import { Aviso } from '@/components/ui/Aviso';
import { mensagemRecusaAnexo, type MotivoRecusaAbertura } from '@/lib/suporte/anexos';
import { ROTA_FILA, filaDeChamados, filtroDaFila } from '@/lib/suporte/fila';
import { abrirTelaDaFila } from './moldura';

export const metadata: Metadata = {
  title: 'Suporte · Painel',
  // Chamado de cliente, com relato e anexo: não entra em índice de busca.
  robots: { index: false, follow: false },
};

export const dynamic = 'force-dynamic';

const CAMINHO = ROTA_FILA;

type Params = { searchParams?: Record<string, string | string[] | undefined> };

/**
 * Motivos que a rota do anexo devolve na URL quando a entrega não acontece.
 *
 * Lista fechada: o parâmetro vem da URL, então vem de quem quiser. Valor fora
 * da lista é ignorado em silêncio — ecoar texto de parâmetro na tela é como se
 * planta mensagem falsa numa página de verdade.
 */
const MOTIVOS: readonly MotivoRecusaAbertura[] = [
  'link_invalido',
  'sem_permissao',
  'nao_encontrado',
  'arquivo_indisponivel',
];

function avisoDaUrl(valor: string | string[] | undefined): string | null {
  const motivo = Array.isArray(valor) ? valor[0] : valor;
  if (!motivo) return null;
  const conhecido = MOTIVOS.find((m) => m === motivo);
  return conhecido ? mensagemRecusaAnexo(conhecido) : null;
}

/**
 * A fila central de chamados (seção 6.8; tarefa 6.13).
 *
 * A página não monta consulta nenhuma: pede a leitura com guarda e travessia
 * por dentro (D-250, D-252) e desenha. Quem decide se há controle de escrita é
 * o serviço — `podeEditar` vem dele.
 */
export default function FilaDeSuportePage({ searchParams }: Params) {
  const { db, ctx, moldura, semPermissao } = abrirTelaDaFila(CAMINHO);
  if (semPermissao) return semPermissao;

  const filtro = filtroDaFila(searchParams ?? {});
  const pagina = filaDeChamados(db, ctx, filtro);
  const aviso = avisoDaUrl(searchParams?.aviso);

  return moldura(
    <div className="mx-auto w-full max-w-[90rem] space-y-6">
      {aviso ? (
        <Aviso tom="erro" urgente>
          {aviso}
        </Aviso>
      ) : null}
      <SuporteAbas atual={CAMINHO} />
      <div className="space-y-1">
        <h1 className="font-display text-xl font-semibold tracking-[-0.02em] text-navy sm:text-2xl">
          Suporte
        </h1>
        <p className="max-w-prose text-sm leading-relaxed text-muted">
          Os chamados de todos os clientes, do mais urgente para o menos. O prazo de cada linha
          vem da política de SLA que vale para aquele contrato; onde não há política, a fila diz
          que não há — nenhum prazo desta tela é estimado.
        </p>
        <p className="text-xs tabular-nums text-muted">
          {pagina.total === 0
            ? 'Nenhum chamado neste recorte'
            : `${pagina.total} ${pagina.total === 1 ? 'chamado' : 'chamados'} neste recorte`}
          {pagina.semResponsavel > 0 ? ` · ${pagina.semResponsavel} sem responsável` : ''}
          {pagina.semClassificacao > 0 ? ` · ${pagina.semClassificacao} a classificar` : ''}
        </p>
      </div>

      <FilaChamados pagina={pagina} filtro={filtro} caminho={CAMINHO} />
    </div>,
  );
}
