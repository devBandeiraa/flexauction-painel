import type { Metadata } from 'next';
import Link from 'next/link';
import { ArrowRight } from 'lucide-react';
import { MolduraCentral } from '@/components/central/MolduraCentral';
import { navegacaoDaCentral } from '@/components/central/navegacao';
import { Aviso } from '@/components/ui/Aviso';
import { pode } from '@/lib/auth/rbac';
import { exigirSessaoDaPagina, tokenCsrfDaPagina } from '@/lib/auth/servidor';
import { identidadeDaCentral } from '@/lib/central/identidade';
import { banco } from '@/lib/db/driver';
import { dataHoraBR } from '@/lib/dominio/formato';
import { sairDaCentral } from './acoes';

export const metadata: Metadata = {
  title: 'Central do Cliente',
  // Área autenticada: fora do índice dos buscadores, como as telas do cadastro.
  robots: { index: false, follow: false },
};
export const dynamic = 'force-dynamic';

/**
 * Raiz da Central do Cliente.
 *
 * Esta tarefa (4.1) entrega a moldura: navegação, identificação da empresa e do
 * usuário, rodapé e o esqueleto responsivo em que as telas da fase vão entrar.
 * O resumo da conta da seção 5.1 — status, assinatura, próxima cobrança,
 * implantação, chamados e comunicados — é a tarefa 4.2, e até lá esta página
 * diz o que ainda não existe em vez de desenhar caixa vazia ou número de
 * exemplo.
 */
export default function CentralPage() {
  const { sessao, ctx } = exigirSessaoDaPagina('CENTRAL', '/central');
  const db = banco();

  // Leitura com guarda própria e recorte de empresa, as duas dentro de
  // `identidadeDaCentral`. A página não monta consulta de cadastro aqui.
  const { empresa, usuario } = identidadeDaCentral(db, ctx);

  const sessaoLinhas: Array<[string, string]> = [
    ['Usuário', usuario.nome],
    ['E-mail', usuario.email],
    ['Perfil', usuario.papel],
    ['Sessão aberta em', dataHoraBR(sessao.criado_em)],
    ['Expira em', dataHoraBR(sessao.expira_em)],
  ];

  return (
    <MolduraCentral
      empresa={empresa}
      usuario={{ nome: usuario.nome, papel: usuario.papel }}
      navegacao={navegacaoDaCentral(ctx, '/central')}
      acaoSair={sairDaCentral}
      tokenCsrf={tokenCsrfDaPagina('CENTRAL', sessao.id)}
    >
      <div className="mx-auto w-full max-w-3xl space-y-6">
        <div className="space-y-1">
          <h1 className="font-display text-xl font-semibold tracking-[-0.02em] text-navy sm:text-2xl">
            Central do Cliente
          </h1>
          <p className="text-sm text-muted">
            Aqui você acompanha e administra a conta da sua empresa na Flex Auction. O que está
            construído aparece abaixo.
          </p>
        </div>

        {pode(ctx, 'cadastro.ler') ? (
          <Link
            href="/central/cadastro"
            className="group flex items-center justify-between gap-4 rounded-lg border border-line bg-surface p-4 shadow-[0_1px_2px_rgba(16,24,40,0.04)] transition-[border-color,box-shadow] duration-150 hover:border-ink/20 hover:shadow-card sm:p-5"
          >
            <div className="min-w-0">
              <p className="font-medium text-ink">Cadastro</p>
              <p className="mt-0.5 text-sm text-muted">
                Dados da empresa, documentos, questionário e a situação da avaliação comercial.
              </p>
            </div>
            <ArrowRight
              className="h-4 w-4 shrink-0 text-muted transition-transform duration-150 group-hover:translate-x-0.5 group-hover:text-ink"
              aria-hidden="true"
            />
          </Link>
        ) : null}

        <section className="space-y-3">
          <h2 className="text-[0.8125rem] font-semibold uppercase tracking-wide text-muted">
            Sua sessão
          </h2>
          <dl className="divide-y divide-line overflow-hidden rounded-lg border border-line bg-surface">
            {sessaoLinhas.map(([rotulo, valor]) => (
              <div
                key={rotulo}
                className="grid gap-1 px-4 py-2.5 sm:grid-cols-[11rem_minmax(0,1fr)] sm:gap-4"
              >
                <dt className="text-[0.8125rem] text-muted">{rotulo}</dt>
                <dd className="break-words text-[0.9375rem] font-medium text-ink">{valor}</dd>
              </div>
            ))}
          </dl>
        </section>

        <Aviso tom="informacao" titulo="O que ainda não existe aqui">
          O resumo da conta, as faturas, os usuários da empresa, os contratos, a infraestrutura, os
          chamados e os atalhos do sistema de leilões são construídos nas tarefas seguintes desta
          fase e nas fases 5 e 6. Nada nesta tela mostra dado de exemplo.
        </Aviso>
      </div>
    </MolduraCentral>
  );
}
