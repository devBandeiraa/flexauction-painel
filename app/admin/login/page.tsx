import type { Metadata } from 'next';
import Link from 'next/link';
import { redirect } from 'next/navigation';
import { FormularioLogin } from '@/components/autenticacao/FormularioLogin';
import { MolduraAutenticacao } from '@/components/autenticacao/MolduraAutenticacao';
import { Aviso } from '@/components/ui/Aviso';
import { destinoSeguro, sessaoDaArea, tokenCsrfDaPagina } from '@/lib/auth/servidor';
import { entrarNoPainel } from '../acoes';

export const metadata: Metadata = {
  title: 'Entrar no Painel Administrativo',
};

export const dynamic = 'force-dynamic';

const ITENS = [
  'Analise cadastros, documentos e o funil comercial.',
  'Monte propostas, formalize contratos e acompanhe o financeiro.',
  'Opere infraestrutura, chamados e releases dos clientes.',
] as const;

export default function LoginPainelPage({
  searchParams,
}: {
  searchParams: { destino?: string; saiu?: string };
}) {
  const leitura = sessaoDaArea('PAINEL', new Date(), {
    renovar: false,
  });
  if (leitura.ok) redirect(destinoSeguro('PAINEL', searchParams.destino ?? null));
  // Sessão aberta à espera do segundo fator volta para onde parou.
  if (leitura.motivo === 'mfa_pendente') redirect('/admin/mfa');

  const destino = searchParams.destino ? destinoSeguro('PAINEL', searchParams.destino) : undefined;

  return (
    <MolduraAutenticacao
      area="Painel Administrativo"
      contexto="Operação interna da FlexAuction."
      itens={ITENS}
      tom="painel"
      nota="Acesso restrito à equipe FlexAuction. Perfis administrativos exigem segundo fator e toda ação fica registrada em auditoria."
    >
      <div className="space-y-7">
        <div className="space-y-2">
          <h1 className="font-display text-2xl font-semibold tracking-[-0.02em] text-navy">
            Entrar no Painel
          </h1>
          <p className="text-sm leading-relaxed text-muted">
            Acesso da equipe FlexAuction. Clientes entram pela Central.
          </p>
        </div>

        {searchParams.saiu ? (
          <Aviso tom="sucesso">Sua sessão foi encerrada neste dispositivo.</Aviso>
        ) : null}

        {searchParams.destino ? (
          <Aviso tom="alerta">
            Entre para continuar. Sua sessão anterior expirou ou ainda não havia começado.
          </Aviso>
        ) : null}

        <FormularioLogin
          acao={entrarNoPainel}
          tokenCsrf={tokenCsrfDaPagina('PAINEL')}
          destino={destino}
          rotaRecuperacao="/admin/recuperar-senha"
          exemploEmail="nome@flexauction.com.br"
        />

        <p className="border-t border-line pt-6 text-xs text-muted">
          É cliente da FlexAuction?{' '}
          <Link
            href="/central/login"
            className="font-medium underline-offset-4 transition-colors hover:text-ink hover:underline"
          >
            Entre pela Central do Cliente
          </Link>
          .
        </p>
      </div>
    </MolduraAutenticacao>
  );
}
