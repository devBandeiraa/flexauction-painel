import type { Metadata } from 'next';
import { AjudaConteudo } from '@/components/central/AjudaConteudo';
import { ajudaDaCentral, filtroDaAjuda, ROTA_AJUDA_CENTRAL } from '@/lib/suporte/conteudo';
import { abrirTelaDeAjuda } from './moldura';

export const metadata: Metadata = {
  title: 'Ajuda',
  // Área autenticada, fora do índice dos buscadores, como as outras da Central.
  robots: { index: false, follow: false },
};

export const dynamic = 'force-dynamic';

/**
 * Ajuda da empresa: comunicados e base de conhecimento (seção 5.8; tarefa
 * 6.14).
 *
 * A página não monta consulta nem confere permissão: ela abre a tela, lê o
 * filtro da URL com uma função pura e entrega à biblioteca, que é quem recusa
 * sem escopo e sem `suporte.ler` e quem recorta por empresa.
 */
export default function AjudaDaEmpresaPage({
  searchParams,
}: {
  searchParams?: Record<string, string | string[] | undefined>;
}) {
  const { db, ctx, moldura, semPermissao } = abrirTelaDeAjuda(ROTA_AJUDA_CENTRAL);
  if (semPermissao) return semPermissao;

  const dados = ajudaDaCentral(db, ctx, filtroDaAjuda(searchParams ?? {}));

  return moldura(<AjudaConteudo dados={dados} />);
}
