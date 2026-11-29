import type { Metadata } from 'next';
import Link from 'next/link';
import { FilaDeMudancas } from '@/components/painel/FilaDeMudancas';
import { MolduraPainel } from '@/components/painel/MolduraPainel';
import { navegacaoDoPainel } from '@/components/painel/navegacao';
import { Aviso } from '@/components/ui/Aviso';
import { exigirSessaoDaPagina, tokenCsrfDaPagina } from '@/lib/auth/servidor';
import { banco } from '@/lib/db/driver';
import {
  ROTA_FILA_MUDANCAS,
  filaDeMudancas,
  filtroDaFila,
  podeDecidirMudanca,
} from '@/lib/infraestrutura/solicitacoes';
import {
  ROTULO_STATUS_MUDANCA,
  STATUS_MUDANCA,
} from '@/lib/infraestrutura/solicitacoes-tipos';
import {
  provedorContratado,
  ultimasOrdensDaFila,
  type OrdemRegistrada,
} from '@/lib/infraestrutura/provisionamento';
import { sairDoPainel } from '../../acoes';
import { decidirSolicitacaoDeMudanca } from './acoes';

export const metadata: Metadata = {
  title: 'Solicitações de mudança · Painel',
  robots: { index: false, follow: false },
};

export const dynamic = 'force-dynamic';

const CAMINHO = ROTA_FILA_MUDANCAS;

type Params = { searchParams?: Record<string, string | string[] | undefined> };

/**
 * A fila de solicitações de mudança de infraestrutura (seções 5.6, 6.7 e 7;
 * tarefa 6.8).
 *
 * Travessia da carteira, como o inventário: a pergunta da operação é "o que
 * espera decisão agora", não "como está o cliente X". A autorização é
 * `infra.aprovar` em sessão `FLEX`, conferida aqui e **de novo** dentro de
 * `filaDeMudancas` (D-250).
 *
 * Sem filtro, a fila mostra só o que está em aberto. Pedido concluído e
 * recusado é histórico, e deixá-lo no topo empurraria para baixo justamente o
 * que espera alguém.
 */
export default function SolicitacoesDeMudancaPage({ searchParams }: Params) {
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

  if (!podeDecidirMudanca(ctx)) {
    return (
      <MolduraPainel {...moldura}>
        <Aviso tom="informacao" titulo="Você não acessa a fila de mudanças">
          O seu perfil ({moldura.usuario.papel}) não inclui a permissão de aprovar e agendar
          alteração de infraestrutura. A fila fica com o time técnico e com o administrador
          master. Para pedir acesso, fale com um deles.
        </Aviso>
      </MolduraPainel>
    );
  }

  const filtro = filtroDaFila(searchParams ?? {});
  const itens = filaDeMudancas(db, ctx, filtro);

  // A última ordem enviada ao provedor por pedido (tarefa 6.9). O par (pedido,
  // empresa) vem dos itens que a fila já recortou, nunca da URL.
  const ordens: Record<string, OrdemRegistrada> = {};
  for (const [id, ordem] of ultimasOrdensDaFila(
    db,
    ctx,
    itens.map((item) => ({ id: item.id, organizationId: item.organizationId })),
  )) {
    ordens[id] = ordem;
  }
  const temProvedor = provedorContratado();

  return (
    <MolduraPainel {...moldura}>
      <div className="mx-auto w-full max-w-[72rem] space-y-6">
        <div className="space-y-1">
          <h1 className="font-display text-xl font-semibold tracking-[-0.02em] text-navy sm:text-2xl">
            Solicitações de mudança
          </h1>
          <p className="max-w-prose text-sm leading-relaxed text-muted">
            O que os clientes pediram de alteração na infraestrutura. Nenhuma execução acontece
            sem validação técnica, aprovação e — quando há valor — o aceite do cliente; cada linha
            diz o que ainda falta.
          </p>
          {!temProvedor ? (
            <p className="max-w-prose text-[0.8125rem] leading-relaxed text-muted">
              Nenhum provedor cloud está integrado: o sistema registra a ordem de cada execução,
              e a alteração no ambiente é feita pela equipe técnica.
            </p>
          ) : null}
          <p className="text-xs text-muted">
            {itens.length === 0
              ? 'Nenhuma solicitação neste recorte'
              : `${itens.length} ${itens.length === 1 ? 'solicitação' : 'solicitações'}`}
          </p>
        </div>

        <nav aria-label="Filtrar por estado" className="flex flex-wrap gap-x-4 gap-y-2">
          <FiltroLink ativo={filtro.status === null} para={CAMINHO} rotulo="Em aberto" />
          {STATUS_MUDANCA.map((status) => (
            <FiltroLink
              key={status}
              ativo={filtro.status === status}
              para={`${CAMINHO}?status=${status}`}
              rotulo={ROTULO_STATUS_MUDANCA[status]}
            />
          ))}
        </nav>

        <FilaDeMudancas
          itens={itens}
          tokenCsrf={moldura.tokenCsrf}
          acao={decidirSolicitacaoDeMudanca}
          podeDecidir
          ordens={ordens}
          provedorContratado={temProvedor}
        />
      </div>
    </MolduraPainel>
  );
}

function FiltroLink({
  ativo,
  para,
  rotulo,
}: {
  ativo: boolean;
  para: string;
  rotulo: string;
}) {
  return (
    <Link
      href={para}
      aria-current={ativo ? 'page' : undefined}
      className={
        ativo
          ? 'rounded text-[0.8125rem] font-medium text-coral-text underline decoration-coral decoration-1 underline-offset-[5px] focus-visible:outline-none focus-visible:ring-4 focus-visible:ring-coral/15'
          : 'rounded text-[0.8125rem] text-muted underline decoration-transparent decoration-1 underline-offset-[5px] transition-colors duration-150 ease-out hover:text-ink hover:decoration-line-strong focus-visible:outline-none focus-visible:ring-4 focus-visible:ring-coral/15'
      }
    >
      {rotulo}
    </Link>
  );
}
