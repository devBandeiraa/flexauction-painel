import type { Metadata } from 'next';
import Link from 'next/link';
import { ArrowRight } from 'lucide-react';
import { MolduraPainel } from '@/components/painel/MolduraPainel';
import {
  CARTAO,
  PAGINA_APOIO,
  PAGINA_CABECALHO,
  TEXTO_APOIO,
  TIPO,
} from '@/components/painel/estilo';
import { navegacaoDoPainel } from '@/components/painel/navegacao';
import { Aviso } from '@/components/ui/Aviso';
import { exigirSessaoDaPagina, tokenCsrfDaPagina } from '@/lib/auth/servidor';
import { banco } from '@/lib/db/driver';
import { pode } from '@/lib/auth/rbac';
import { contagemPorRecorte, filtroDaUrl } from '@/lib/crm/interessados';
import { dataHoraBR } from '@/lib/dominio/formato';
import { cn } from '@/lib/utils';
import { sairDoPainel } from './acoes';

export const metadata: Metadata = { title: 'Painel Administrativo' };
export const dynamic = 'force-dynamic';

export default function AdminPage() {
  const { sessao, ctx } = exigirSessaoDaPagina('PAINEL', '/admin');
  const db = banco();

  const usuario = db.one<{ nome: string; email: string }>(
    'SELECT nome, email FROM users WHERE id = ?',
    [ctx.userId],
  );
  const papel = db.one<{ nome: string }>('SELECT nome FROM roles WHERE chave = ?', [ctx.papel]);
  const nomeDoPapel = papel?.nome ?? ctx.papel;

  // Número de verdade, lido na hora. Enquanto não houver cadastro nenhum ele é
  // zero, e zero dito é melhor que número inventado.
  const emAberto = pode(ctx, 'lead.ler')
    ? contagemPorRecorte(db, ctx, filtroDaUrl()).abertos
    : null;

  const sessaoLinhas: Array<[string, string]> = [
    ['Usuário', usuario?.nome ?? '—'],
    ['E-mail', usuario?.email ?? '—'],
    ['Perfil', nomeDoPapel],
    ['Sessão aberta em', dataHoraBR(sessao.criado_em)],
    ['Expira em', dataHoraBR(sessao.expira_em)],
  ];

  return (
    <MolduraPainel
      usuario={{ nome: usuario?.nome ?? '—', papel: nomeDoPapel }}
      navegacao={navegacaoDoPainel(ctx, '/admin')}
      acaoSair={sairDoPainel}
      tokenCsrf={tokenCsrfDaPagina('PAINEL', sessao.id)}
      trilha="Painel Administrativo"
    >
      <div className="flex w-full max-w-3xl flex-col gap-5">
        <div className={PAGINA_CABECALHO}>
          <div className="min-w-0">
            <h1 className={TIPO.h1}>Painel Administrativo</h1>
            <p className={PAGINA_APOIO}>
              Entrada da operação interna da Flex Auction. O que está construído aparece abaixo.
            </p>
          </div>
        </div>

        {emAberto === null ? null : (
          <Link
            href="/admin/interessados"
            className={cn(
              CARTAO,
              'group flex items-center justify-between gap-4 p-[18px] transition-colors duration-150 hover:border-fx-border-strong sm:p-5',
            )}
          >
            <div className="min-w-0">
              <p className="text-[14px] font-semibold leading-5 text-fx-text-1">Interessados</p>
              <p className={cn('mt-0.5', TEXTO_APOIO)}>
                {emAberto === 0
                  ? 'Nenhum cadastro em aberto no momento.'
                  : `${emAberto} ${emAberto === 1 ? 'cadastro' : 'cadastros'} com decisão comercial em aberto.`}
              </p>
            </div>
            <ArrowRight
              className="h-4 w-4 shrink-0 text-fx-text-2 transition-transform duration-150 group-hover:translate-x-0.5 group-hover:text-fx-text-1"
              aria-hidden="true"
            />
          </Link>
        )}

        <section className="space-y-3">
          <h2 className={TIPO.overline}>Sua sessão</h2>
          <dl className={cn(CARTAO, 'divide-y divide-fx-border overflow-hidden')}>
            {sessaoLinhas.map(([rotulo, valor]) => (
              <div
                key={rotulo}
                className="grid gap-1 px-4 py-3 text-[13px] leading-[18px] sm:grid-cols-[160px_minmax(0,1fr)] sm:gap-4"
              >
                <dt className="text-fx-text-2">{rotulo}</dt>
                <dd className="break-words font-medium text-fx-text-1">{valor}</dd>
              </div>
            ))}
          </dl>
        </section>

        <Aviso tom="informacao" titulo="Onde fica o resto da operação">
          Interessados, funil, clientes, financeiro, infraestrutura, implantação, versões,
          suporte e documentos têm área própria na barra acima — cada uma aparece para quem tem
          permissão nela. Proposta e contrato não têm lista própria: eles são abertos de dentro
          da ficha do cliente a que pertencem. A leitura de cima de tudo isso é a{' '}
          <Link
            href="/admin/dashboard"
            className="font-medium underline decoration-1 underline-offset-2"
          >
            visão executiva
          </Link>
          . Nada nesta tela mostra dado de exemplo.
        </Aviso>
      </div>
    </MolduraPainel>
  );
}
