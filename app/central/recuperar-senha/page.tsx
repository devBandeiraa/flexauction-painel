import type { Metadata } from 'next';
import { FormularioRecuperacao } from '@/components/autenticacao/FormularioRecuperacao';
import { MolduraAutenticacao } from '@/components/autenticacao/MolduraAutenticacao';
import { tokenCsrfDaPagina } from '@/lib/auth/servidor';
import { recuperarSenhaDaCentral } from '../acoes';

export const metadata: Metadata = { title: 'Recuperar senha da Central' };
export const dynamic = 'force-dynamic';

const ITENS = [
  'O link chega no e-mail cadastrado e vale uma única vez.',
  'Redefinir a senha encerra todas as sessões abertas da sua conta.',
  'Se você não pedir a redefinição, nenhuma senha muda.',
] as const;

export default function RecuperarSenhaCentralPage() {
  return (
    <MolduraAutenticacao
      area="Central do Cliente"
      contexto="Recuperar o acesso."
      itens={ITENS}
      nota="Por segurança, esta tela devolve sempre a mesma resposta — ela não informa se existe conta com o endereço digitado."
    >
      <div className="space-y-7">
        <div className="space-y-2">
          <h1 className="font-display text-2xl font-semibold tracking-[-0.02em] text-navy">
            Esqueci minha senha
          </h1>
          <p className="text-sm leading-relaxed text-muted">
            Informe o e-mail da sua conta na Central. Enviaremos um link para você criar uma
            senha nova.
          </p>
        </div>

        <FormularioRecuperacao
          acao={recuperarSenhaDaCentral}
          tokenCsrf={tokenCsrfDaPagina('CENTRAL')}
          rotaLogin="/central/login"
        />
      </div>
    </MolduraAutenticacao>
  );
}
