import type { Metadata } from 'next';
import Link from 'next/link';
import { redirect } from 'next/navigation';
import { FormularioLogin } from '@/components/autenticacao/FormularioLogin';
import { MolduraAutenticacao } from '@/components/autenticacao/MolduraAutenticacao';
import { LINK_PEQUENO, TIPO } from '@/components/painel/estilo';
import { Aviso } from '@/components/ui/Aviso';
import { destinoSeguro, sessaoDaArea, tokenCsrfDaPagina } from '@/lib/auth/servidor';
import { cn } from '@/lib/utils';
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
          <h1 className={TIPO.h1}>Entrar no Painel</h1>
          <p className={TIPO.corpo}>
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

        <p className={cn('border-t border-fx-border pt-6', TIPO.legenda)}>
          É cliente da FlexAuction?{' '}
          <Link href="/central/login" className={LINK_PEQUENO}>
            Entre pela Central do Cliente
          </Link>
          .
        </p>
      </div>
    </MolduraAutenticacao>
  );
}
