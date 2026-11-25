import type { Metadata } from 'next';
import { FormularioRecuperacao } from '@/components/autenticacao/FormularioRecuperacao';
import { MolduraAutenticacao } from '@/components/autenticacao/MolduraAutenticacao';
import { tokenCsrfDaPagina } from '@/lib/auth/servidor';
import { recuperarSenhaDoPainel } from '../acoes';

export const metadata: Metadata = { title: 'Recuperar senha do Painel' };
export const dynamic = 'force-dynamic';

const ITENS = [
  'O link chega no e-mail corporativo cadastrado e vale uma única vez.',
  'Redefinir a senha encerra todas as sessões abertas da conta.',
  'O segundo fator continua obrigatório depois da redefinição.',
] as const;

export default function RecuperarSenhaPainelPage() {
  return (
    <MolduraAutenticacao
      area="Painel Administrativo"
      contexto="Recuperar o acesso interno."
      itens={ITENS}
      tom="painel"
      nota="Por segurança, esta tela devolve sempre a mesma resposta — ela não informa se existe conta com o endereço digitado."
    >
      <div className="space-y-7">
        <div className="space-y-2">
          <h1 className="font-display text-2xl font-semibold tracking-[-0.02em] text-navy">
            Esqueci minha senha
          </h1>
          <p className="text-sm leading-relaxed text-muted">
            Informe seu e-mail da equipe FlexAuction. Enviaremos um link para você criar uma
            senha nova.
          </p>
        </div>

        <FormularioRecuperacao
          acao={recuperarSenhaDoPainel}
          tokenCsrf={tokenCsrfDaPagina('PAINEL')}
          rotaLogin="/admin/login"
        />
      </div>
    </MolduraAutenticacao>
  );
}
