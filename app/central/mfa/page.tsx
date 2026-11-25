import type { Metadata } from 'next';
import { TelaMfa } from '@/components/autenticacao/TelaMfa';
import {
  confirmarMfaDaCentral,
  iniciarMfaDaCentral,
  sairDaCentral,
  verificarMfaDaCentral,
} from '../acoes';

export const metadata: Metadata = { title: 'Segundo fator de autenticação' };
export const dynamic = 'force-dynamic';

export default function MfaCentralPage() {
  return (
    <TelaMfa
      area="CENTRAL"
      nomeArea="Central do Cliente"
      tom="central"
      acaoIniciar={iniciarMfaDaCentral}
      acaoConfirmar={confirmarMfaDaCentral}
      acaoVerificar={verificarMfaDaCentral}
      acaoSair={sairDaCentral}
    />
  );
}
