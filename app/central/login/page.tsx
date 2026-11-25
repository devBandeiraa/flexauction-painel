import type { Metadata } from 'next';
import Link from 'next/link';
import { redirect } from 'next/navigation';
import { FormularioLogin } from '@/components/autenticacao/FormularioLogin';
import { MolduraAutenticacao } from '@/components/autenticacao/MolduraAutenticacao';
import { Aviso } from '@/components/ui/Aviso';
import { destinoSeguro, sessaoDaArea, tokenCsrfDaPagina } from '@/lib/auth/servidor';
import { config } from '@/lib/config/ambiente';
import { entrarNaCentral } from '../acoes';

export const metadata: Metadata = {
  title: 'Entrar na Central do Cliente',
};

// A página lê cookie e sessão: nada aqui pode ser pré-renderizado.
export const dynamic = 'force-dynamic';

const ITENS = [
  'Acompanhe o cadastro da empresa, os documentos enviados e o que ainda falta.',
  'Consulte contratos, faturas e comprovantes da sua operação.',
  'Abra chamados e acompanhe a resposta da equipe FlexAuction.',
] as const;

export default function LoginCentralPage({
  searchParams,
}: {
  searchParams: { destino?: string; saiu?: string };
}) {
  // Quem já tem sessão válida não precisa ver a tela de entrada.
  const leitura = sessaoDaArea('CENTRAL', new Date(), {
    renovar: false,
  });
  if (leitura.ok) redirect(destinoSeguro('CENTRAL', searchParams.destino ?? null));
  // Sessão aberta à espera do segundo fator volta para onde parou.
  if (leitura.motivo === 'mfa_pendente') redirect('/central/mfa');

  const destino = searchParams.destino ? destinoSeguro('CENTRAL', searchParams.destino) : undefined;
  const barrado = Boolean(searchParams.destino) && !leitura.ok;

  return (
    <MolduraAutenticacao
      area="Central do Cliente"
      contexto="A área da sua empresa na FlexAuction."
      itens={ITENS}
      nota="O acesso ao sistema de leilões é liberado depois da aprovação comercial, da formalização do contrato e do provisionamento técnico."
    >
      <div className="space-y-7">
        <div className="space-y-2">
          <h1 className="font-display text-2xl font-semibold tracking-[-0.02em] text-navy">
            Entrar na Central
          </h1>
          <p className="text-sm leading-relaxed text-muted">
            Use o e-mail cadastrado pela sua empresa. Cada usuário tem o próprio acesso.
          </p>
        </div>

        {searchParams.saiu ? (
          <Aviso tom="sucesso">Sua sessão foi encerrada neste dispositivo.</Aviso>
        ) : null}

        {barrado ? (
          <Aviso tom="alerta">
            Entre para continuar. Sua sessão anterior expirou ou ainda não havia começado.
          </Aviso>
        ) : null}

        <FormularioLogin
          acao={entrarNaCentral}
          tokenCsrf={tokenCsrfDaPagina('CENTRAL')}
          destino={destino}
          rotaRecuperacao="/central/recuperar-senha"
        />

        <div className="space-y-4 border-t border-line pt-6">
          <p className="text-sm text-muted">
            Sua empresa ainda não tem cadastro?{' '}
            <Link
              href={config.landingUrl}
              className="font-medium text-coral-text underline-offset-4 transition-colors hover:underline"
            >
              Comece pelo cadastro
            </Link>
            . O envio do cadastro é uma solicitação de avaliação, não uma contratação.
          </p>
          <p className="text-xs text-muted">
            É da equipe FlexAuction?{' '}
            <Link
              href="/admin/login"
              className="font-medium underline-offset-4 transition-colors hover:text-ink hover:underline"
            >
              Entre pelo Painel Administrativo
            </Link>
            .
          </p>
        </div>
      </div>
    </MolduraAutenticacao>
  );
}
