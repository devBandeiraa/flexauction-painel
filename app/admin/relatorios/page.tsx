import type { Metadata } from 'next';
import { MolduraPainel } from '@/components/painel/MolduraPainel';
import { RelatoriosGestao } from '@/components/painel/RelatoriosGestao';
import { PAGINA_APOIO, PAGINA_CABECALHO, TIPO } from '@/components/painel/estilo';
import { Aviso } from '@/components/ui/Aviso';
import { exigirSessaoDaPagina, tokenCsrfDaPagina } from '@/lib/auth/servidor';
import { banco } from '@/lib/db/driver';
import { pode } from '@/lib/auth/rbac';
import { cn } from '@/lib/utils';
import { navegacaoDoPainel } from '@/components/painel/navegacao';
import {
  CHAVES_RELATORIO,
  RELATORIOS,
  ROTA_RELATORIOS_GESTAO,
  definicaoDoRelatorio,
  type ChaveRelatorio,
} from '@/lib/relatorios/catalogo';
import {
  clientesDoFiltro,
  filtroDeGestao,
  montarRelatorio,
  responsaveisDoFiltro,
} from '@/lib/relatorios/gestao';
import { PERMISSAO_EXPORTACAO, avisoDeExportacao } from '@/lib/relatorios/exportacao';
import { sairDoPainel } from '../acoes';

export const metadata: Metadata = {
  title: 'Relatórios de gestão · Painel',
  // Receita, CNPJ, inadimplência e custo por cliente: fora de índice de busca.
  robots: { index: false, follow: false },
};

export const dynamic = 'force-dynamic';

const CAMINHO = ROTA_RELATORIOS_GESTAO;

/**
 * Central de relatórios de gestão (seção 6.10; tarefa 7.8).
 *
 * A guarda da página confere `relatorio.ler` para entrar e, por relatório, a
 * permissão da área de onde o dado vem (D-398). Ela não substitui a guarda do
 * módulo: cada leitura de `lib/relatorios/gestao.ts` tem a sua (D-250). O que a
 * página faz a mais é **dizer qual permissão falta** — quem tem `relatorio.ler`
 * sem `financeiro.ler` precisa saber o que pedir, e não receber uma tela que
 * apenas não mostra nada.
 *
 * Relatório pedido por URL que o perfil não pode abrir cai no primeiro que ele
 * pode, com aviso: redirecionar para um erro seco deixaria a pessoa sem o
 * relatório e sem a explicação.
 */
export default function RelatoriosDeGestaoPage({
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

  if (!pode(ctx, 'relatorio.ler')) {
    return (
      <MolduraPainel {...moldura}>
        <Aviso tom="informacao" titulo="Você não tem acesso aos relatórios de gestão">
          Esta tela lê a carteira, a receita, o suporte e a infraestrutura da Flex inteira, e por
          isso exige a permissão de ver relatórios. O seu perfil ({moldura.usuario.papel}) não a
          inclui. Para pedir acesso, fale com um administrador master.
        </Aviso>
      </MolduraPainel>
    );
  }

  // Cada relatório pede a permissão da sua área. O que falta vira rótulo
  // desabilitado na faixa de abas, com o nome da permissão ausente.
  const bloqueados = CHAVES_RELATORIO.flatMap((chave) => {
    const falta = RELATORIOS[chave].permissoes.find((p) => !pode(ctx, p));
    return falta ? [{ chave, falta }] : [];
  });
  const bloqueadas = new Set<ChaveRelatorio>(bloqueados.map((b) => b.chave));
  const liberados = CHAVES_RELATORIO.filter((c) => !bloqueadas.has(c));

  if (liberados.length === 0) {
    return (
      <MolduraPainel {...moldura}>
        <Aviso tom="informacao" titulo="Nenhum relatório está disponível para o seu perfil">
          Cada relatório exige, além de ver relatórios, a permissão da área de onde o dado vem:
          clientes, financeiro, suporte ou infraestrutura. O seu perfil ({moldura.usuario.papel}) não
          tem nenhuma delas. Para pedir acesso, fale com um administrador master.
        </Aviso>
      </MolduraPainel>
    );
  }

  const pedido = filtroDeGestao(searchParams ?? {});
  const trocado = bloqueadas.has(pedido.relatorio);
  // Trocar de relatório descarta o status: ele pertence ao vocabulário do
  // relatório pedido, e levá-lo para outro filtraria por um valor que não
  // existe lá.
  const filtro = trocado
    ? { ...pedido, relatorio: liberados[0] as ChaveRelatorio, status: null }
    : pedido;
  const faltaNoPedido = bloqueados.find((b) => b.chave === pedido.relatorio)?.falta;

  // Um relógio só para a tela inteira: com um `new Date()` por consulta, à
  // meia-noite dois relatórios da mesma tela usariam dias diferentes.
  const agora = new Date();
  const relatorio = montarRelatorio(db, ctx, filtro, agora);

  // A lista de clientes exige `cliente.ler`; sem ela o filtro de cliente fica
  // sem opções em vez de a tela cair.
  const clientes = pode(ctx, 'cliente.ler') ? clientesDoFiltro(db, ctx) : [];
  const responsaveis = responsaveisDoFiltro(db, ctx);

  // Quem pode baixar, e o que dizer a quem tentou pela URL e foi recusado
  // (tarefa 7.9). A guarda de verdade está na rota e no módulo; isto decide só
  // se o controle existe na tela e explica a recusa anterior.
  const podeExportar = pode(ctx, PERMISSAO_EXPORTACAO);
  const avisoExportacao = avisoDeExportacao(searchParams?.aviso);

  return (
    <MolduraPainel {...moldura}>
      <div className="flex flex-col gap-5">
        <div className={PAGINA_CABECALHO}>
          <div className="min-w-0">
            <h1 className={TIPO.h1}>Relatórios de gestão</h1>
            <p className={cn(PAGINA_APOIO, 'max-w-prose')}>
              Oito leituras da operação, cada uma com período, cliente, status e responsável. Todo
              número vem de linha que existe no banco: onde falta dado, a célula fica vazia e o
              rodapé diz o que não foi registrado.
            </p>
          </div>
        </div>

        {avisoExportacao ? (
          <Aviso tom="alerta" titulo="A exportação não foi feita">
            {avisoExportacao}
          </Aviso>
        ) : null}

        {faltaNoPedido ? (
          <Aviso tom="informacao" titulo={`Abrimos ${definicaoDoRelatorio(filtro.relatorio).titulo}`}>
            O relatório {RELATORIOS[pedido.relatorio].titulo.toLowerCase()} exige a permissão{' '}
            {faltaNoPedido}, que o seu perfil ({moldura.usuario.papel}) não tem. Os relatórios do seu
            perfil seguem abaixo; para os outros, fale com um administrador master.
          </Aviso>
        ) : null}

        <RelatoriosGestao
          relatorio={relatorio}
          filtro={filtro}
          clientes={clientes}
          responsaveis={responsaveis}
          bloqueados={bloqueados}
          podeExportar={podeExportar}
          caminho={CAMINHO}
        />
      </div>
    </MolduraPainel>
  );
}
