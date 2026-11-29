import type { Metadata } from 'next';
import Link from 'next/link';
import { MolduraPainel } from '@/components/painel/MolduraPainel';
import { ContasAReceber } from '@/components/painel/FinanceiroContasAReceber';
import { Exportar } from '@/components/painel/FinanceiroExportar';
import { Aviso } from '@/components/ui/Aviso';
import { exigirSessaoDaPagina, tokenCsrfDaPagina } from '@/lib/auth/servidor';
import { banco } from '@/lib/db/driver';
import { pode } from '@/lib/auth/rbac';
import { navegacaoDoPainel } from '@/components/painel/navegacao';
import {
  ROTA_CONTAS_A_RECEBER,
  contasAReceber,
  filtroDeContas,
  opcoesDosFiltros,
} from '@/lib/financeiro/interno/contas-a-receber';
import { ROTA_CONCILIACAO } from '@/lib/financeiro/interno/conciliacao';
import { ROTA_RELATORIOS } from '@/lib/financeiro/interno/relatorios';
import { ROTA_POLITICA } from '@/lib/financeiro/interno/politica-inadimplencia';
import {
  FONTES_DE_CONTAS,
  PERMISSAO_EXPORTACAO,
  avisoDeExportacao,
} from '@/lib/financeiro/interno/exportacao';
import { sairDoPainel } from '../acoes';

export const metadata: Metadata = {
  title: 'Financeiro · Painel',
  // Receita, CNPJ e valor por cliente: não entra em índice de busca.
  robots: { index: false, follow: false },
};

export const dynamic = 'force-dynamic';

const CAMINHO = ROTA_CONTAS_A_RECEBER;

/**
 * Contas a receber (tarefa 5.10, seção 6.5).
 *
 * Por cliente e por competência, separando cobrança recorrente de avulsa e
 * quebrando a receita por tipo. A situação de cada fatura é derivada no
 * serviço, nunca aqui: a tela desenha o que `contasAReceber` devolveu.
 */
export default function FinanceiroPage({
  searchParams,
}: {
  searchParams?: Record<string, string | string[] | undefined>;
}) {
  const { sessao, ctx } = exigirSessaoDaPagina('PAINEL', CAMINHO);
  const db = banco();

  const usuario = db.one<{ nome: string }>('SELECT nome FROM users WHERE id = ?', [ctx.userId]);
  const papel = db.one<{ nome: string }>('SELECT nome FROM roles WHERE chave = ?', [ctx.papel]);
  const moldura = {
    usuario: { nome: usuario?.nome ?? '—', papel: papel?.nome ?? ctx.papel },
    navegacao: navegacaoDoPainel(ctx, CAMINHO),
    acaoSair: sairDoPainel,
    tokenCsrf: tokenCsrfDaPagina('PAINEL', sessao.id),
  };

  // Mesmo tratamento das outras telas do Painel: sem a permissão a tela diz o
  // que falta, porque a pessoa está autenticada — só não tem esta permissão.
  if (!pode(ctx, 'financeiro.ler')) {
    return (
      <MolduraPainel {...moldura}>
        <Aviso tom="informacao" titulo="Você não tem acesso ao financeiro">
          O seu perfil ({moldura.usuario.papel}) não inclui a permissão de ver contas a receber.
          Para pedir acesso, fale com um administrador master.
        </Aviso>
      </MolduraPainel>
    );
  }

  const podeEditar = pode(ctx, 'financeiro.editar');
  const podeVerRelatorios = pode(ctx, 'relatorio.ler');
  const filtro = filtroDeContas(searchParams ?? {});
  const pagina = contasAReceber(db, ctx, filtro);
  const opcoes = opcoesDosFiltros(db, ctx);
  const podeExportar = pode(ctx, PERMISSAO_EXPORTACAO);
  // Motivo devolvido pela rota de exportação. Vem da URL, então só os motivos
  // conhecidos viram texto; qualquer outro valor é ignorado.
  const avisoExportacao = avisoDeExportacao(searchParams?.aviso);

  return (
    <MolduraPainel {...moldura}>
      <div className="space-y-5">
        {avisoExportacao ? (
          <Aviso tom="alerta" titulo="A exportação não saiu">
            {avisoExportacao}
          </Aviso>
        ) : null}

        <div className="flex flex-wrap items-end justify-between gap-3">
          <div className="space-y-1">
            <h1 className="font-display text-xl font-semibold tracking-[-0.02em] text-navy sm:text-2xl">
              Contas a receber
            </h1>
            <p className="text-sm text-muted">
              Faturas emitidas por cliente e competência, com o quanto de cada uma já entrou.
            </p>
          </div>

          {/* Só quem emite vê o atalho: botão que leva a uma tela de "sem
              permissão" ensina errado o que o sistema faz. */}
          <div className="flex flex-wrap items-center gap-2">
            {/* A conciliação é leitura antes de ser escrita: quem só lê também
                precisa ver divergência, então o atalho não depende de
                `financeiro.editar`. */}
            <Link
              href={ROTA_CONCILIACAO}
              className="inline-flex h-10 items-center rounded-md border border-line-strong bg-surface px-4 text-[0.875rem] font-medium text-ink shadow-[0_1px_2px_rgba(16,24,40,0.04)] transition-colors duration-150 hover:border-ink/25 hover:bg-surface-sunken focus-visible:outline-none focus-visible:ring-4 focus-visible:ring-coral/25"
            >
              Conciliação
            </Link>
            {/* Os relatórios exigem `relatorio.ler` **além** de
                `financeiro.ler` (ver `exigirLeituraDeRelatorio`), e o papel
                financeiro tem as duas. Quem não tem a segunda não vê o atalho,
                em vez de chegar a uma tela de "sem permissão". */}
            {podeVerRelatorios ? (
              <Link
                href={ROTA_RELATORIOS}
                className="inline-flex h-10 items-center rounded-md border border-line-strong bg-surface px-4 text-[0.875rem] font-medium text-ink shadow-[0_1px_2px_rgba(16,24,40,0.04)] transition-colors duration-150 hover:border-ink/25 hover:bg-surface-sunken focus-visible:outline-none focus-visible:ring-4 focus-visible:ring-coral/25"
              >
                Relatórios
              </Link>
            ) : null}
            {/* A política é leitura antes de ser escrita, como a conciliação:
                quem só lê precisa saber qual é a régua de corte, então o atalho
                não depende de `financeiro.editar`. */}
            <Link
              href={ROTA_POLITICA}
              className="inline-flex h-10 items-center rounded-md border border-line-strong bg-surface px-4 text-[0.875rem] font-medium text-ink shadow-[0_1px_2px_rgba(16,24,40,0.04)] transition-colors duration-150 hover:border-ink/25 hover:bg-surface-sunken focus-visible:outline-none focus-visible:ring-4 focus-visible:ring-coral/25"
            >
              Política de inadimplência
            </Link>
            {podeEditar ? (
            <Link
              href={`${CAMINHO}/avulsa`}
              className="inline-flex h-10 items-center rounded-md bg-coral px-4 text-[0.875rem] font-medium text-white shadow-[0_1px_2px_rgba(16,24,40,0.08)] transition-colors duration-150 hover:bg-coral-deep focus-visible:outline-none focus-visible:ring-4 focus-visible:ring-coral/25"
            >
              Nova cobrança avulsa
            </Link>
            ) : null}
          </div>
        </div>

        <ContasAReceber
          pagina={pagina}
          filtro={filtro}
          opcoes={opcoes}
          caminho={CAMINHO}
          podeEditar={podeEditar}
        />

        {podeExportar ? (
          <Exportar
            fontes={FONTES_DE_CONTAS}
            parametros={searchParams ?? {}}
            vazio={pagina.total === 0}
          />
        ) : null}
      </div>
    </MolduraPainel>
  );
}
