import { LogOut } from 'lucide-react';
import { FormularioMfa } from '@/components/autenticacao/FormularioMfa';
import { MolduraAutenticacao } from '@/components/autenticacao/MolduraAutenticacao';
import { Aviso } from '@/components/ui/Aviso';
import { Botao } from '@/components/ui/Botao';
import { estadoMfa, inscricaoPendente } from '@/lib/auth/mfa';
import { sessaoAguardandoMfa, tokenCsrfDaPagina } from '@/lib/auth/servidor';
import { banco } from '@/lib/db/driver';
import type { EstadoMfa } from '@/lib/auth/estados';
import type { Area } from '@/lib/auth/rotas';

export type TelaMfaProps = {
  area: Area;
  nomeArea: string;
  tom: 'central' | 'painel';
  acaoIniciar: (dados: FormData) => Promise<void>;
  acaoConfirmar: (anterior: EstadoMfa, dados: FormData) => Promise<EstadoMfa>;
  acaoVerificar: (anterior: EstadoMfa, dados: FormData) => Promise<EstadoMfa>;
  acaoSair: (dados: FormData) => Promise<void>;
};

const ITENS = [
  'O código muda a cada 30 segundos e vale uma única vez.',
  'Os códigos de recuperação substituem o aplicativo se você perder o aparelho.',
  'A chave só é gerada quando você começa a inscrição.',
] as const;

/**
 * Tela do segundo fator, compartilhada pelas duas áreas.
 *
 * Três estados, nesta ordem: ainda não há inscrição; há inscrição pendente de
 * confirmação; o fator está ativo e falta verificar nesta sessão. As ações
 * entram por propriedade porque cada área tem as suas, com o cookie e o vínculo
 * de CSRF da própria área.
 */
export function TelaMfa({
  area,
  nomeArea,
  tom,
  acaoIniciar,
  acaoConfirmar,
  acaoVerificar,
  acaoSair,
}: TelaMfaProps) {
  // Só chega aqui quem tem sessão aberta e segundo fator pendente.
  const sessao = sessaoAguardandoMfa(area);
  const db = banco();
  const estado = estadoMfa(db, sessao.user_id);
  const tokenCsrf = tokenCsrfDaPagina(area, sessao.id);
  const pendente = estado.confirmado ? null : inscricaoPendente(db, sessao.user_id);

  return (
    <MolduraAutenticacao
      area={nomeArea}
      contexto="Confirme que é você."
      itens={ITENS}
      tom={tom}
      nota="Enquanto o segundo fator não for verificado, nenhuma tela desta área abre — a sessão existe, mas não navega."
    >
      <div className="space-y-7 painel:space-y-4">
        <div className="space-y-2 painel:space-y-1">
          <h1 className="font-display text-2xl font-semibold tracking-[-0.02em] text-navy painel:text-[24px] painel:font-bold painel:leading-[30px] painel:tracking-normal painel:text-fx-text-1">
            {estado.confirmado ? 'Código de verificação' : 'Ativar o segundo fator'}
          </h1>
          <p className="text-sm leading-relaxed text-muted painel:text-[14px] painel:leading-5 painel:text-fx-text-2">
            {estado.confirmado
              ? 'Abra seu aplicativo autenticador e digite o código da conta FlexAuction.'
              : pendente
                ? 'Cadastre a chave abaixo num aplicativo autenticador e confirme com o código que ele mostrar.'
                : 'Sua conta exige segundo fator. Comece a inscrição para gerar a chave que você vai cadastrar no aplicativo autenticador.'}
          </p>
        </div>

        {estado.confirmado ? (
          <FormularioMfa
            acao={acaoVerificar}
            tokenCsrf={tokenCsrf}
            rotulo="Código de 6 dígitos"
            ajuda="Também aceita um código de recuperação, se você não estiver com o aplicativo."
            textoBotao="Verificar e entrar"
            aceitaRecuperacao
          />
        ) : pendente ? (
          <FormularioMfa
            acao={acaoConfirmar}
            tokenCsrf={tokenCsrf}
            rotulo="Código do aplicativo"
            ajuda="Digite o código que aparece agora para confirmar a inscrição."
            textoBotao="Confirmar inscrição"
            preambulo={
              // Painel: caixa de apoio dentro do cartão (fundo `--bg`, raio 10,
              // sem sombra), e não um segundo cartão empilhado no primeiro.
              <div className="space-y-3 rounded-lg border border-line bg-surface p-4 shadow-card painel:rounded-fx-md painel:border-fx-border painel:bg-fx-bg painel:p-3.5 painel:shadow-none">
                <div className="space-y-1">
                  <p className="text-[0.8125rem] font-medium text-ink-soft painel:text-[12px] painel:text-fx-text-2">
                    Chave de configuração
                  </p>
                  <p className="break-all font-mono text-[0.9375rem] leading-relaxed tracking-[0.08em] text-ink painel:text-fx-text-1">
                    {pendente.segredoBase32}
                  </p>
                </div>
                <p className="text-xs leading-relaxed text-muted painel:text-[12px] painel:leading-[18px] painel:text-fx-text-2">
                  No aplicativo, escolha adicionar conta por chave manual, cole o valor acima e
                  use a conta <span className="font-medium text-ink-soft painel:text-fx-text-1">FlexAuction</span>. Em
                  celular, este link abre o aplicativo direto:{' '}
                  <a
                    href={pendente.uri}
                    className="break-all font-medium text-coral-text underline underline-offset-4 painel:text-fx-brand-magenta painel:underline-offset-2 painel:hover:text-fx-brand-magenta-strong"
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
              Assim que a inscrição for confirmada, avisamos por e-mail o endereço da conta — se
              não foi você, é por ali que dá para perceber.
            </Aviso>
            <form action={acaoIniciar}>
              <input type="hidden" name="_csrf" value={tokenCsrf} />
              <Botao type="submit" tamanho="lg" largura="cheia">
                Começar a inscrição
              </Botao>
            </form>
          </div>
        )}

        <form action={acaoSair} className="border-t border-line pt-6 painel:border-fx-border painel:pt-4">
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
