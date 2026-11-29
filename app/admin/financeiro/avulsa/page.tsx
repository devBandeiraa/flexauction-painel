import type { Metadata } from 'next';
import Link from 'next/link';
import { ChevronLeft } from 'lucide-react';
import { MolduraPainel } from '@/components/painel/MolduraPainel';
import { CobrancaAvulsa } from '@/components/painel/FinanceiroCobrancaAvulsa';
import { Aviso } from '@/components/ui/Aviso';
import { exigirSessaoDaPagina, tokenCsrfDaPagina } from '@/lib/auth/servidor';
import { banco } from '@/lib/db/driver';
import { pode } from '@/lib/auth/rbac';
import { navegacaoDoPainel } from '@/components/painel/navegacao';
import { dataDoDia } from '@/lib/dominio/formato';
import {
  ROTA_CONTAS_A_RECEBER,
  clientesFaturaveis,
} from '@/lib/financeiro/interno/contas-a-receber';
import { sairDoPainel } from '../../acoes';
import { emitirCobrancaAvulsa } from '../acoes';

export const metadata: Metadata = {
  title: 'Nova cobrança avulsa · Painel',
  robots: { index: false, follow: false },
};

export const dynamic = 'force-dynamic';

const CAMINHO = `${ROTA_CONTAS_A_RECEBER}/avulsa`;

/**
 * Nova cobrança avulsa (tarefa 5.10, seção 6.5).
 *
 * Página própria e não modal: montar itens e conferir o total é trabalho de ida
 * e volta, e um modal esconderia a lista que é o contexto da decisão.
 *
 * A sugestão de competência e vencimento sai daqui, do servidor, para não
 * depender do relógio do navegador — que pode estar em outro fuso e sugerir o
 * mês errado. São só sugestões: a pessoa troca as duas.
 */
export default function CobrancaAvulsaPage() {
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

  if (!pode(ctx, 'financeiro.editar')) {
    return (
      <MolduraPainel {...moldura}>
        <Aviso tom="informacao" titulo="Você não emite cobrança">
          O seu perfil ({moldura.usuario.papel}) vê as contas a receber, mas não emite cobrança.
          Quem emite é o perfil financeiro.{' '}
          <Link
            href={ROTA_CONTAS_A_RECEBER}
            className="font-medium underline underline-offset-4"
          >
            Voltar às contas a receber
          </Link>
        </Aviso>
      </MolduraPainel>
    );
  }

  const clientes = clientesFaturaveis(db, ctx);
  const hoje = dataDoDia(new Date());
  // Vencimento sugerido: dez dias à frente, que é o prazo de boleto que a
  // equipe usa por padrão. Competência sugerida: o mês corrente.
  const vencimentoSugerido = new Date(Date.parse(`${hoje}T00:00:00.000Z`) + 10 * 86_400_000)
    .toISOString()
    .slice(0, 10);

  return (
    <MolduraPainel {...moldura}>
      <div className="mx-auto max-w-3xl space-y-5">
        <div className="space-y-2">
          <Link
            href={ROTA_CONTAS_A_RECEBER}
            className="inline-flex items-center gap-1 text-[0.8125rem] font-medium text-muted underline-offset-4 transition-colors hover:text-ink hover:underline"
          >
            <ChevronLeft className="h-4 w-4" aria-hidden="true" />
            Contas a receber
          </Link>
          <h1 className="font-display text-xl font-semibold tracking-[-0.02em] text-navy sm:text-2xl">
            Nova cobrança avulsa
          </h1>
          <p className="text-sm leading-relaxed text-muted">
            Para cobrar algo fora do ciclo da assinatura: implantação, integração, serviço
            adicional. A fatura nasce aberta e aparece na Central do cliente.
          </p>
        </div>

        <CobrancaAvulsa
          clientes={clientes}
          acao={emitirCobrancaAvulsa}
          tokenCsrf={moldura.tokenCsrf}
          competenciaSugerida={hoje.slice(0, 7)}
          vencimentoSugerido={vencimentoSugerido}
          caminhoDeVolta={ROTA_CONTAS_A_RECEBER}
        />
      </div>
    </MolduraPainel>
  );
}
