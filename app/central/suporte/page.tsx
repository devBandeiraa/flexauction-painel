import type { Metadata } from 'next';
import { Aviso } from '@/components/ui/Aviso';
import { SuporteChamados } from '@/components/central/SuporteChamados';
import { meusChamados, ROTA_SUPORTE_CENTRAL } from '@/lib/suporte/chamados';
import { mensagemRecusaAnexo, type MotivoRecusaAbertura } from '@/lib/suporte/anexos';
import { abrirTelaDeSuporte } from './moldura';

export const metadata: Metadata = {
  title: 'Chamados',
  // Área autenticada, fora do índice dos buscadores, como as outras da Central.
  robots: { index: false, follow: false },
};

export const dynamic = 'force-dynamic';

/**
 * Motivos que a rota do anexo devolve na URL quando a abertura não acontece.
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
 * Os chamados da empresa (seção 5.8, tarefa 6.11).
 *
 * A página não monta consulta nenhuma: pede a leitura com guarda e recorte por
 * dentro (D-250, D-252) e desenha. Quem decide se há botão de abrir chamado é o
 * serviço — `podeAbrir` vem dele.
 */
export default function ChamadosDaEmpresaPage({
  searchParams,
}: {
  searchParams?: Record<string, string | string[] | undefined>;
}) {
  const { db, ctx, moldura, semPermissao } = abrirTelaDeSuporte(ROTA_SUPORTE_CENTRAL);
  if (semPermissao) return semPermissao;

  const dados = meusChamados(db, ctx);
  const aviso = avisoDaUrl(searchParams?.aviso);

  return moldura(
    <div className="space-y-7">
      {aviso ? (
        <Aviso tom="erro" urgente>
          {aviso}
        </Aviso>
      ) : null}
      <SuporteChamados dados={dados} />
    </div>,
  );
}
