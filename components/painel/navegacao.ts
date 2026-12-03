import { pode } from '@/lib/auth/rbac';
import { ROTA_NOTIFICACOES_PAINEL } from '@/lib/notificacoes/notificacoes';
import type { Contexto } from '@/lib/tenant/contexto';
import type { GrupoNavegacao, IconeNavegacao, ItemNavegacao } from './navegacao-tipos';

/**
 * Navegação do Painel: só o que existe e só o que o papel abre.
 *
 * Duas regras, as duas da seção 14. Nada de item para área de fase futura, que
 * seria caminho inventado; e nada de item que leva a uma tela de "sem
 * permissão", porque menu que mostra o que a pessoa não pode usar ensina errado
 * o que o sistema faz.
 *
 * Os itens vêm agrupados para o menu lateral (VISÃO, COMERCIAL, CLIENTES,
 * FINANCEIRO, OPERAÇÃO, GESTÃO). O agrupamento é só de leitura: cada item
 * continua atrás da mesma permissão que a própria página confere. Nenhum papel
 * vê todos: o administrador master vê, e os demais, a sua fatia.
 *
 * Propostas, contratos e análise documental não têm item: não existe tela de
 * lista para eles — a proposta e o contrato abrem a partir da ficha do
 * interessado e do cliente, e a análise documental é seção da ficha.
 */
export function navegacaoDoPainel(ctx: Contexto, caminhoAtual: string): ItemNavegacao[] {
  const itens: Array<Omit<ItemNavegacao, 'atual' | 'exato'>> = [];
  const item = (grupo: GrupoNavegacao, icone: IconeNavegacao, rotulo: string, href: string) =>
    itens.push({ grupo, icone, rotulo, href });

  // VISÃO ------------------------------------------------------------------

  // A visão executiva primeiro, e só para quem lê relatório: ela é a leitura de
  // cima da operação inteira, e quem a tem costuma abrir o Painel por ela.
  if (pode(ctx, 'relatorio.ler')) {
    item('VISAO', 'visao', 'Visão executiva', '/admin/dashboard');
  }

  // A caixa de notificações não pede permissão: toda sessão do Painel tem a
  // sua. O sino da barra superior continua levando para ela.
  item('VISAO', 'notificacoes', 'Notificações', ROTA_NOTIFICACOES_PAINEL);

  // COMERCIAL --------------------------------------------------------------

  if (pode(ctx, 'lead.ler')) {
    // A fila primeiro: é onde o trabalho acontece. O funil é a leitura de cima,
    // e quem abre o Painel para trabalhar abre a fila.
    item('COMERCIAL', 'interessados', 'Interessados', '/admin/interessados');
    item('COMERCIAL', 'funil', 'Funil comercial', '/admin/funil');
  }

  // CLIENTES ---------------------------------------------------------------

  // Atrás de `cliente.ler`, que os cinco papéis da Flex têm — mas a permissão é
  // conferida, e não presumida, porque a seção 6.6 deixa a Flex editar papéis.
  if (pode(ctx, 'cliente.ler')) {
    item('CLIENTES', 'clientes', 'Clientes', '/admin/clientes');
  }

  // Configuração do catálogo, só para quem configura: hoje é o administrador
  // master, o único papel com `catalogo_documento.gerenciar` (migração `010`).
  if (pode(ctx, 'catalogo_documento.gerenciar')) {
    item('CLIENTES', 'documentos', 'Documentos exigidos', '/admin/configuracoes/documentos');
  }

  // FINANCEIRO -------------------------------------------------------------

  // As quatro telas existem e cada uma confere `financeiro.ler`; os relatórios
  // financeiros conferem também `relatorio.ler`, e o item segue a mesma
  // exigência para não levar ninguém a uma recusa.
  if (pode(ctx, 'financeiro.ler')) {
    item('FINANCEIRO', 'contas', 'Contas a receber', '/admin/financeiro');
    item('FINANCEIRO', 'conciliacao', 'Conciliação', '/admin/financeiro/conciliacao');
    if (pode(ctx, 'relatorio.ler')) {
      item(
        'FINANCEIRO',
        'relatorios-financeiros',
        'Relatórios financeiros',
        '/admin/financeiro/relatorios',
      );
    }
    item('FINANCEIRO', 'politica', 'Política de inadimplência', '/admin/financeiro/politica');
  }

  // OPERAÇÃO ---------------------------------------------------------------

  // Infraestrutura, implantação e versões dividem `infra.ler`, que o técnico e
  // o administrador master têm (D-B53 e `lib/releases/permissoes.ts`). Quem só
  // lê versões vê a tela sem os formulários; agendar exige `release.gerenciar`.
  if (pode(ctx, 'infra.ler')) {
    item('OPERACAO', 'infraestrutura', 'Infraestrutura', '/admin/infraestrutura');
    item('OPERACAO', 'implantacao', 'Implantação', '/admin/implantacao');
    item('OPERACAO', 'versoes', 'Versões', '/admin/releases');
  }

  // `suporte.ler` é permissão de área `AMBAS` — aqui a navegação é do Painel, e
  // o escopo `FLEX` já é dado pela sessão desta área. Chamados, comunicados e
  // base de conhecimento são abas dentro da tela.
  if (pode(ctx, 'suporte.ler')) {
    item('OPERACAO', 'suporte', 'Suporte', '/admin/suporte');
  }

  // GESTÃO -----------------------------------------------------------------

  // A mesma permissão da visão executiva — relatório que o perfil não pode
  // abrir aparece desabilitado dentro da tela, com a permissão que falta.
  if (pode(ctx, 'relatorio.ler')) {
    item('GESTAO', 'relatorios', 'Relatórios', '/admin/relatorios');
  }

  // Atrás de `auditoria.ler`, que hoje só o administrador master tem.
  if (pode(ctx, 'auditoria.ler')) {
    item('GESTAO', 'auditoria', 'Auditoria', '/admin/auditoria');
  }

  // O item atual é o de caminho mais longo que contém a tela aberta: com o
  // financeiro em quatro itens, `/admin/financeiro/conciliacao` também começa
  // com `/admin/financeiro`, e só a conciliação deve acender.
  const cobre = (href: string) => caminhoAtual === href || caminhoAtual.startsWith(`${href}/`);
  const atual = itens
    .filter((i) => cobre(i.href))
    .reduce<string | null>((maior, i) => (maior && maior.length >= i.href.length ? maior : i.href), null);

  return itens.map((i) => ({
    ...i,
    atual: i.href === atual,
    exato: i.href === atual && caminhoAtual === i.href,
  }));
}
