import type { Metadata } from 'next';
import { TelaMfa } from '@/components/autenticacao/TelaMfa';
import { confirmarMfa, iniciarMfa, sairDoPainel, verificarMfaDaSessao } from '../acoes';

export const metadata: Metadata = { title: 'Segundo fator de autenticação' };
export const dynamic = 'force-dynamic';

export default function MfaPainelPage() {
  return (
    <TelaMfa
      area="PAINEL"
      nomeArea="Painel Administrativo"
      tom="painel"
      acaoIniciar={iniciarMfa}
      acaoConfirmar={confirmarMfa}
      acaoVerificar={verificarMfaDaSessao}
      acaoSair={sairDoPainel}
    />
  );
}
