import type { Metadata } from 'next';
import { MolduraPainel } from '@/components/painel/MolduraPainel';
import { navegacaoDoPainel } from '@/components/painel/navegacao';
import { DashboardCarteira } from '@/components/painel/DashboardCarteira';
import { DashboardReceita } from '@/components/painel/DashboardReceita';
import { DashboardOperacao } from '@/components/painel/DashboardOperacao';
import { exigirSessaoDaPagina, tokenCsrfDaPagina } from '@/lib/auth/servidor';
import { pode } from '@/lib/auth/rbac';
import { Aviso } from '@/components/ui/Aviso';
import { banco } from '@/lib/db/driver';
import { PERMISSAO_LEITURA_EXECUTIVA, visaoDaCarteira } from '@/lib/metricas/carteira';
import { visaoDaReceita } from '@/lib/metricas/receita';
import { visaoDaOperacao } from '@/lib/metricas/operacional';
import { sairDoPainel } from '../acoes';

/**
 * Visão executiva do Painel (seção 6.1; tarefas 7.1 a 7.3).
 *
 * A tela tem as três seções que a seção 6.1 pede, nesta ordem: **carteira**,
 * **receita** e **operação**. Nenhuma foi desenhada antes de existir, porque
 * bloco vazio prometendo número é caminho inventado (seção 14).
 *
 * As três leituras dividem a mesma guarda executiva (escopo FLEX +
 * `relatorio.ler`), e cada bloco de dentro pede a permissão da área de onde o
 * dado vem — financeiro, contrato, suporte, infraestrutura.
 *
 * A guarda da leitura mora em `lib/metricas/carteira.ts` e é chamada por cada
 * função de lá. A página não a repete nem a substitui: ela escolhe a área da
 * sessão (`PAINEL`) e deixa o módulo recusar quem não tem `relatorio.ler` —
 * que é o que já acontece se alguém digitar a URL.
 */
export const metadata: Metadata = { title: 'Visão executiva' };
export const dynamic = 'force-dynamic';

export default function DashboardExecutivoPage() {
  const { sessao, ctx } = exigirSessaoDaPagina('PAINEL', '/admin/dashboard');
  const db = banco();

  const usuario = db.one<{ nome: string }>('SELECT nome FROM users WHERE id = ?', [ctx.userId]);
  const papel = db.one<{ nome: string }>('SELECT nome FROM roles WHERE chave = ?', [ctx.papel]);

  const moldura = {
    usuario: { nome: usuario?.nome ?? '—', papel: papel?.nome ?? ctx.papel },
    navegacao: navegacaoDoPainel(ctx, '/admin/dashboard'),
    acaoSair: sairDoPainel,
    tokenCsrf: tokenCsrfDaPagina('PAINEL', sessao.id),
  };

  // Mesmo tratamento das outras telas do Painel: sem a permissão a tela diz o
  // que falta, porque a pessoa está autenticada — só não tem esta permissão. A
  // guarda do módulo continua lá e lançaria; esta conferência existe para a
  // recusa ser uma frase em vez de uma página de erro.
  if (!pode(ctx, PERMISSAO_LEITURA_EXECUTIVA)) {
    return (
      <MolduraPainel {...moldura}>
        <Aviso tom="informacao" titulo="Você não tem acesso à visão executiva">
          O seu perfil ({moldura.usuario.papel}) não inclui a permissão de ver dashboards e
          relatórios. Para pedir acesso, fale com um administrador master.
        </Aviso>
      </MolduraPainel>
    );
  }

  // Um instante só para as duas visões: dois `new Date()` daria à carteira e à
  // receita dias de referência diferentes na virada da meia-noite, e a tela
  // declara um único dia de referência no pé.
  const agora = new Date();
  const visao = visaoDaCarteira(db, ctx, agora);
  const receita = visaoDaReceita(db, ctx, agora);
  const operacao = visaoDaOperacao(db, ctx, agora);

  return (
    <MolduraPainel {...moldura}>
      <div className="mx-auto w-full max-w-6xl space-y-5">
        <div className="space-y-1">
          <h1 className="font-display text-xl font-semibold tracking-[-0.02em] text-navy sm:text-2xl">
            Visão executiva
          </h1>
          <p className="max-w-[70ch] text-sm text-muted">
            A carteira de clientes e a receita como estão hoje e como andaram nos últimos doze
            meses, e a operação como está agora. Todo número vem de registro do sistema, não de
            estimativa.
          </p>
        </div>

        <DashboardCarteira visao={visao} />

        <DashboardReceita receita={receita} />

        <DashboardOperacao operacao={operacao} />
      </div>
    </MolduraPainel>
  );
}
