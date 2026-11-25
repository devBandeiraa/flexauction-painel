import type { Metadata } from 'next';
import { TelaRedefinicao } from '@/components/autenticacao/TelaRedefinicao';
import { redefinirSenhaDoPainel } from '../acoes';

export const metadata: Metadata = {
  title: 'Criar senha nova — Painel',
  robots: { index: false, follow: false },
};
export const dynamic = 'force-dynamic';

export default function RedefinirSenhaPainelPage({
  searchParams,
}: {
  searchParams: { token?: string | string[] };
}) {
  const bruto = searchParams.token;
  const token = Array.isArray(bruto) ? (bruto[0] ?? '') : (bruto ?? '');

  return (
    <TelaRedefinicao
      area="PAINEL"
      nomeArea="Painel Administrativo"
      tom="painel"
      token={token}
      rotaRecuperar="/admin/recuperar-senha"
      acao={redefinirSenhaDoPainel}
    />
  );
}
