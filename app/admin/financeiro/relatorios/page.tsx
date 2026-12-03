import type { Metadata } from 'next';
import Link from 'next/link';
import { ArrowLeft } from 'lucide-react';
import { MolduraPainel } from '@/components/painel/MolduraPainel';
import { Relatorios } from '@/components/painel/FinanceiroRelatorios';
import { Exportar } from '@/components/painel/FinanceiroExportar';
import { PAGINA_APOIO, TIPO } from '@/components/painel/estilo';
import { Aviso } from '@/components/ui/Aviso';
import { classesBotao } from '@/components/ui/Botao';
import { cn } from '@/lib/utils';
import { exigirSessaoDaPagina, tokenCsrfDaPagina } from '@/lib/auth/servidor';
import { banco } from '@/lib/db/driver';
import { pode } from '@/lib/auth/rbac';
import { navegacaoDoPainel } from '@/components/painel/navegacao';
import { ROTA_CONTAS_A_RECEBER } from '@/lib/financeiro/interno/contas-a-receber';
import {
  ROTA_RELATORIOS,
  clientesComRelatorio,
  competenciasComRelatorio,
  filtroDeRelatorio,
  previsaoDeRecebimento,
  relatorioFinanceiro,
} from '@/lib/financeiro/interno/relatorios';
import {
  FONTES_DE_RELATORIO,
  PERMISSAO_EXPORTACAO,
  avisoDeExportacao,
} from '@/lib/financeiro/interno/exportacao';
import { sairDoPainel } from '../../acoes';

export const metadata: Metadata = {
  title: 'Relatórios financeiros · Painel',
  // Receita, CNPJ e inadimplência por cliente: não entra em índice de busca.
  robots: { index: false, follow: false },
};

export const dynamic = 'force-dynamic';

const CAMINHO = ROTA_RELATORIOS;

/**
 * Relatórios financeiros (tarefa 5.12, seção 6.5).
 *
 * A guarda da página confere as **duas** permissões que o módulo exige, e a
 * mensagem de recusa nomeia a que falta: quem tem `relatorio.ler` sem
 * `financeiro.ler` é o comercial, e dizer-lhe só "você não tem acesso" o
 * deixaria sem saber o que pedir. A guarda da página não substitui a do módulo
 * — cada função de leitura tem a sua, por D-250.
 */
export default function RelatoriosPage({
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

  const leFinanceiro = pode(ctx, 'financeiro.ler');
  const leRelatorio = pode(ctx, 'relatorio.ler');

  if (!leFinanceiro || !leRelatorio) {
    return (
      <MolduraPainel {...moldura}>
        <Aviso tom="informacao" titulo="Você não tem acesso aos relatórios financeiros">
          Esta tela mostra a receita da empresa inteira e a inadimplência por cliente, e por isso
          exige as permissões de ver o financeiro e de ver relatórios. O seu perfil (
          {moldura.usuario.papel}) {!leFinanceiro && !leRelatorio
            ? 'não inclui nenhuma das duas'
            : !leFinanceiro
              ? 'não inclui a de ver o financeiro'
              : 'não inclui a de ver relatórios'}
          . Para pedir acesso, fale com um administrador master.
        </Aviso>
      </MolduraPainel>
    );
  }

  const filtro = filtroDeRelatorio(searchParams ?? {});
  // Um relógio só para as duas metades: com um `new Date()` cada, à meia-noite
  // o relatório e a previsão usariam dias diferentes. Achado da revisão.
  const agora = new Date();
  const relatorio = relatorioFinanceiro(db, ctx, filtro, agora);
  const previsao = previsaoDeRecebimento(db, ctx, filtro, agora);
  const opcoes = {
    clientes: clientesComRelatorio(db, ctx),
    competencias: competenciasComRelatorio(db, ctx),
  };
  const podeExportar = pode(ctx, PERMISSAO_EXPORTACAO);
  // Motivo devolvido pela rota de exportação. Vem da URL, então só os motivos
  // conhecidos viram texto; qualquer outro valor é ignorado.
  const avisoExportacao = avisoDeExportacao(searchParams?.aviso);

  return (
    <MolduraPainel {...moldura}>
      <div className="flex flex-col gap-5">
        {avisoExportacao ? (
          <Aviso tom="alerta" titulo="A exportação não saiu">
            {avisoExportacao}
          </Aviso>
        ) : null}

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
            <h1 className={TIPO.h1}>Relatórios financeiros</h1>
            <p className={cn(PAGINA_APOIO, 'max-w-prose')}>
              O que foi cobrado e o que entrou, por período, cliente, tipo de receita e status —
              mais o que deve entrar e o que está atrasado.
            </p>
          </div>
        </div>

        <Relatorios
          relatorio={relatorio}
          previsao={previsao}
          opcoes={opcoes}
          caminho={CAMINHO}
        />

        {podeExportar ? (
          <Exportar
            fontes={FONTES_DE_RELATORIO}
            parametros={searchParams ?? {}}
            vazio={relatorio.totais.faturas === 0}
          />
        ) : null}
      </div>
    </MolduraPainel>
  );
}
