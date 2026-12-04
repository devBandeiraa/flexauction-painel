import type { Metadata } from 'next';
import Link from 'next/link';
import { FilaDeMudancas } from '@/components/painel/FilaDeMudancas';
import { MolduraPainel } from '@/components/painel/MolduraPainel';
import { navegacaoDoPainel } from '@/components/painel/navegacao';
import {
  ABA,
  ABA_ATIVA,
  ABAS as FAIXA_DE_ABAS,
  NOTA,
  PAGINA_APOIO,
  TIPO,
} from '@/components/painel/estilo';
import { Aviso } from '@/components/ui/Aviso';
import { cn } from '@/lib/utils';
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
    // Último passo da trilha: o mesmo texto do título da página.
    trilha: 'Solicitações de mudança',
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
      <div className="flex flex-col gap-5">
        <div className="min-w-0">
          <h1 className={TIPO.h1}>Solicitações de mudança</h1>
          <p className={cn(PAGINA_APOIO, 'max-w-prose')}>
            O que os clientes pediram de alteração na infraestrutura. Nenhuma execução acontece
            sem validação técnica, aprovação e — quando há valor — o aceite do cliente; cada linha
            diz o que ainda falta.
          </p>
          {!temProvedor ? (
            <p className={cn('mt-1.5 max-w-prose', NOTA)}>
              Nenhum provedor cloud está integrado: o sistema registra a ordem de cada execução,
              e a alteração no ambiente é feita pela equipe técnica.
            </p>
          ) : null}
          <p className={cn('mt-1.5 tabular-nums', TIPO.legenda)}>
            {itens.length === 0
              ? 'Nenhuma solicitação neste recorte'
              : `${itens.length} ${itens.length === 1 ? 'solicitação' : 'solicitações'}`}
          </p>
        </div>

        {/* As abas do canvas, numa faixa que rola no celular em vez de quebrar
            em várias linhas sem a linha de base. */}
        <nav aria-label="Filtrar por estado" className="overflow-x-auto pb-1 [scrollbar-width:thin]">
          <div className={cn(FAIXA_DE_ABAS, 'w-max min-w-full flex-nowrap')}>
            <FiltroLink ativo={filtro.status === null} para={CAMINHO} rotulo="Em aberto" />
            {STATUS_MUDANCA.map((status) => (
              <FiltroLink
                key={status}
                ativo={filtro.status === status}
                para={`${CAMINHO}?status=${status}`}
                rotulo={ROTULO_STATUS_MUDANCA[status]}
              />
            ))}
          </div>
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
      className={cn(ABA, 'whitespace-nowrap', ativo && ABA_ATIVA)}
    >
      {rotulo}
    </Link>
  );
}
