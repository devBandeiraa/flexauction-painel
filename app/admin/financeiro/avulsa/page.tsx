import type { Metadata } from 'next';
import Link from 'next/link';
import { ArrowLeft } from 'lucide-react';
import { MolduraPainel } from '@/components/painel/MolduraPainel';
import { CobrancaAvulsa } from '@/components/painel/FinanceiroCobrancaAvulsa';
import { PAGINA_APOIO, TIPO } from '@/components/painel/estilo';
import { Aviso } from '@/components/ui/Aviso';
import { classesBotao } from '@/components/ui/Botao';
import { cn } from '@/lib/utils';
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
    // Último passo da trilha: o mesmo texto do título da página.
    trilha: 'Nova cobrança avulsa',
  };

  if (!pode(ctx, 'financeiro.editar')) {
    return (
      <MolduraPainel {...moldura}>
        <Aviso tom="informacao" titulo="Você não emite cobrança">
          O seu perfil ({moldura.usuario.papel}) vê as contas a receber, mas não emite cobrança.
          Quem emite é o perfil financeiro.{' '}
          {/* Na cor do aviso, sublinhado; o `after` leva o alvo a 36 px sem
              mexer na linha do texto. */}
          <Link
            href={ROTA_CONTAS_A_RECEBER}
            className="relative font-medium underline underline-offset-2 after:absolute after:inset-x-0 after:-inset-y-[11px]"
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
      {/* Coluna de formulário alinhada à esquerda, como Documentos exigidos:
          centrada, ela descolava do título da barra e do menu. */}
      <div className="flex w-full max-w-3xl flex-col gap-5">
        {/* Voltar ao lado do título, como na ficha do cliente. */}
        <div className="flex flex-wrap items-start gap-x-3 gap-y-3">
          <Link
            href={ROTA_CONTAS_A_RECEBER}
            className={cn(classesBotao({ variante: 'neutro', tamanho: 'md' }), 'shrink-0')}
          >
            <ArrowLeft className="h-4 w-4" aria-hidden="true" />
            Contas a receber
          </Link>
          <div className="min-w-0 flex-1 basis-[240px]">
            <h1 className={TIPO.h1}>Nova cobrança avulsa</h1>
            <p className={PAGINA_APOIO}>
              Para cobrar algo fora do ciclo da assinatura: implantação, integração, serviço
              adicional. A fatura nasce aberta e aparece na Central do cliente.
            </p>
          </div>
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
