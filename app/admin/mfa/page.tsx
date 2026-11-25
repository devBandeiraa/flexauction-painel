import type { Metadata } from 'next';
import { LogOut } from 'lucide-react';
import { FormularioMfa } from '@/components/autenticacao/FormularioMfa';
import { MolduraAutenticacao } from '@/components/autenticacao/MolduraAutenticacao';
import { Aviso } from '@/components/ui/Aviso';
import { Botao } from '@/components/ui/Botao';
import { estadoMfa, inscricaoPendente } from '@/lib/auth/mfa';
import { sessaoAguardandoMfa, tokenCsrfDaPagina } from '@/lib/auth/servidor';
import { banco } from '@/lib/db/driver';
import { confirmarMfa, iniciarMfa, sairDoPainel, verificarMfaDaSessao } from '../acoes';

export const metadata: Metadata = { title: 'Segundo fator de autenticação' };
export const dynamic = 'force-dynamic';

const ITENS = [
  'O segundo fator é obrigatório para perfis administrativos da FlexAuction.',
  'O código muda a cada 30 segundos e vale uma única vez.',
  'Os códigos de recuperação substituem o aplicativo se você perder o aparelho.',
] as const;

export default function MfaPage() {
  // Só chega aqui quem tem sessão aberta e segundo fator pendente.
  const sessao = sessaoAguardandoMfa('PAINEL');
  const db = banco();
  const estado = estadoMfa(db, sessao.user_id);
  const tokenCsrf = tokenCsrfDaPagina('PAINEL');
  const pendente = estado.confirmado ? null : inscricaoPendente(db, sessao.user_id);

  return (
    <MolduraAutenticacao
      area="Painel Administrativo"
      contexto="Confirme que é você."
      itens={ITENS}
      tom="painel"
      nota="Enquanto o segundo fator não for verificado, nenhuma tela do Painel abre — a sessão existe, mas não navega."
    >
      <div className="space-y-7">
        <div className="space-y-2">
          <h1 className="font-display text-2xl font-semibold tracking-[-0.02em] text-navy">
            {estado.confirmado ? 'Código de verificação' : 'Ativar o segundo fator'}
          </h1>
          <p className="text-sm leading-relaxed text-muted">
            {estado.confirmado
              ? 'Abra seu aplicativo autenticador e digite o código da conta FlexAuction.'
              : pendente
                ? 'Cadastre a chave abaixo num aplicativo autenticador e confirme com o código que ele mostrar.'
                : 'Seu perfil exige segundo fator. Comece a inscrição para gerar a chave que você vai cadastrar no aplicativo autenticador.'}
          </p>
        </div>

        {estado.confirmado ? (
          <FormularioMfa
            acao={verificarMfaDaSessao}
            tokenCsrf={tokenCsrf}
            rotulo="Código de 6 dígitos"
            ajuda="Também aceita um código de recuperação, se você não estiver com o aplicativo."
            textoBotao="Verificar e entrar"
            aceitaRecuperacao
          />
        ) : pendente ? (
          <FormularioMfa
            acao={confirmarMfa}
            tokenCsrf={tokenCsrf}
            rotulo="Código do aplicativo"
            ajuda="Digite o código que aparece agora para confirmar a inscrição."
            textoBotao="Confirmar inscrição"
            preambulo={
              <div className="space-y-3 rounded-lg border border-line bg-surface p-4 shadow-card">
                <div className="space-y-1">
                  <p className="text-[0.8125rem] font-medium text-ink-soft">
                    Chave de configuração
                  </p>
                  <p className="break-all font-mono text-[0.9375rem] leading-relaxed tracking-[0.08em] text-ink">
                    {pendente.segredoBase32}
                  </p>
                </div>
                <p className="text-xs leading-relaxed text-muted">
                  No aplicativo, escolha adicionar conta por chave manual, cole o valor acima e
                  use a conta <span className="font-medium text-ink-soft">FlexAuction</span>. Em
                  celular, este link abre o aplicativo direto:{' '}
                  <a
                    href={pendente.uri}
                    className="break-all font-medium text-coral-text underline underline-offset-4"
                  >
                    adicionar ao autenticador
                  </a>
                  .
                </p>
              </div>
            }
          />
        ) : (
          <div className="space-y-4">
            <Aviso tom="informacao">
              A chave é gerada no momento em que você começa a inscrição, e não antes: assim
              nenhuma chave fica criada à espera de alguém.
            </Aviso>
            <form action={iniciarMfa}>
              <input type="hidden" name="_csrf" value={tokenCsrf} />
              <Botao type="submit" tamanho="lg" largura="cheia">
                Começar a inscrição
              </Botao>
            </form>
          </div>
        )}

        <form action={sairDoPainel} className="border-t border-line pt-6">
          <input type="hidden" name="_csrf" value={tokenCsrf} />
          <Botao type="submit" variante="fantasma" className="-ml-2">
            <LogOut className="h-4 w-4" aria-hidden="true" />
            Sair e voltar ao login
          </Botao>
        </form>
      </div>
    </MolduraAutenticacao>
  );
}
