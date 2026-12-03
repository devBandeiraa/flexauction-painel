import type { Metadata } from 'next';
import Link from 'next/link';
import { ArrowLeft } from 'lucide-react';
import { MolduraPainel } from '@/components/painel/MolduraPainel';
import { Conciliacao } from '@/components/painel/FinanceiroConciliacao';
import { LancamentoManual } from '@/components/painel/FinanceiroLancamentoManual';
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
  opcoesDosFiltros,
} from '@/lib/financeiro/interno/contas-a-receber';
import {
  MEIOS_LANCAMENTO_MANUAL,
  ROTA_CONCILIACAO,
  confrontarComGateway,
  divergenciasInternas,
  faturaParaLancamento,
  filaDeConciliacao,
  filtroDeConciliacao,
  urlDeConciliacao,
} from '@/lib/financeiro/interno/conciliacao';
import { sairDoPainel } from '../../acoes';
import { lancarPagamento } from '../acoes';

export const metadata: Metadata = {
  title: 'Conciliação · Painel',
  // Receita, CNPJ e valor por cliente: não entra em índice de busca.
  robots: { index: false, follow: false },
};

export const dynamic = 'force-dynamic';

const CAMINHO = ROTA_CONCILIACAO;

/**
 * Conciliação financeira (tarefa 5.11, seção 6.5).
 *
 * A página é `async` porque o confronto com o gateway é uma chamada externa.
 * Com o adaptador `dev` ela não sai do processo — e é a própria função que diz
 * isso à tela, em vez de a página adivinhar o que o adaptador faz.
 */
export default async function ConciliacaoPage({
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

  if (!pode(ctx, 'financeiro.ler')) {
    return (
      <MolduraPainel {...moldura}>
        <Aviso tom="informacao" titulo="Você não tem acesso ao financeiro">
          O seu perfil ({moldura.usuario.papel}) não inclui a permissão de ver a conciliação. Para
          pedir acesso, fale com um administrador master.
        </Aviso>
      </MolduraPainel>
    );
  }

  const podeEditar = pode(ctx, 'financeiro.editar');
  const filtro = filtroDeConciliacao(searchParams ?? {});
  const fila = filaDeConciliacao(db, ctx, filtro);
  const internas = divergenciasInternas(db, ctx, filtro);
  const confronto = await confrontarComGateway(db, ctx, filtro);
  const opcoes = opcoesDosFiltros(db, ctx);

  // A fatura do lançamento só é carregada para quem edita: sem a permissão o
  // painel não abre, e o parâmetro na URL não é um atalho para ele.
  const fatura =
    podeEditar && filtro.fatura ? faturaParaLancamento(db, ctx, filtro.fatura) : null;

  return (
    <MolduraPainel {...moldura}>
      <div className="flex flex-col gap-5">
        {/* Voltar ao lado do título, como no canvas e nas fichas: botão
            secundário com o nome de onde volta. */}
        <div className="flex flex-wrap items-start gap-x-3 gap-y-3">
          <Link
            href={ROTA_CONTAS_A_RECEBER}
            className={cn(classesBotao({ variante: 'neutro', tamanho: 'md' }), 'shrink-0')}
          >
            <ArrowLeft className="h-4 w-4" aria-hidden="true" />
            Contas a receber
          </Link>
          <div className="min-w-0 flex-1 basis-[240px]">
            <h1 className={TIPO.h1}>Conciliação</h1>
            <p className={cn(PAGINA_APOIO, 'max-w-prose')}>
              O que entrou contra o que a plataforma registra, e o registro do que entrou fora do
              gateway.
            </p>
          </div>
        </div>

        {/* O painel de lançamento fica acima da fila: quando a pessoa escolhe
            uma fatura, o trabalho dela passa a ser este formulário. */}
        {filtro.fatura && podeEditar && !fatura ? (
          <Aviso tom="alerta" titulo="A fatura escolhida não está disponível">
            Ela pode ter sido cancelada, estornada ou ainda não apresentada. Escolha outra na fila
            abaixo.
          </Aviso>
        ) : null}

        {fatura ? (
          <LancamentoManual
            fatura={fatura}
            acao={lancarPagamento}
            tokenCsrf={moldura.tokenCsrf}
            hoje={dataDoDia(new Date())}
            meios={MEIOS_LANCAMENTO_MANUAL}
            caminhoDaFila={urlDeConciliacao(
              { cliente: filtro.cliente, competencia: filtro.competencia },
              CAMINHO,
            )}
          />
        ) : null}

        <Conciliacao
          fila={fila}
          divergenciasInternas={internas}
          confronto={confronto}
          filtro={filtro}
          opcoes={opcoes}
          caminho={CAMINHO}
          podeEditar={podeEditar}
        />
      </div>
    </MolduraPainel>
  );
}
