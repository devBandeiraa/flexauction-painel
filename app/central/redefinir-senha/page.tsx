import type { Metadata } from 'next';
import { TelaRedefinicao } from '@/components/autenticacao/TelaRedefinicao';
import { redefinirSenhaDaCentral } from '../acoes';

export const metadata: Metadata = {
  title: 'Criar senha nova — Central',
  // O token vai na URL desta página; mecanismo de busca não tem o que fazer aqui.
  robots: { index: false, follow: false },
};
export const dynamic = 'force-dynamic';

export default function RedefinirSenhaCentralPage({
  searchParams,
}: {
  searchParams: { token?: string | string[] };
}) {
  const bruto = searchParams.token;
  const token = Array.isArray(bruto) ? (bruto[0] ?? '') : (bruto ?? '');

  return (
    <TelaRedefinicao
      area="CENTRAL"
      nomeArea="Central do Cliente"
      tom="central"
      token={token}
      rotaRecuperar="/central/recuperar-senha"
      acao={redefinirSenhaDaCentral}
    />
  );
}
