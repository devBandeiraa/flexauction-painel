import { pode } from '@/lib/auth/rbac';
import type { Contexto } from '@/lib/tenant/contexto';
import type { ItemNavegacao } from './MolduraPainel';

/**
 * Navegação do Painel: só o que existe e só o que o papel abre.
 *
 * Duas regras, as duas da seção 14. Nada de item para área de fase futura, que
 * seria caminho inventado; e nada de item que leva a uma tela de "sem
 * permissão", porque menu que mostra o que a pessoa não pode usar ensina errado
 * o que o sistema faz.
 *
 * A lista cresce com as fases, e cada item só entra quando a tela existe de
 * verdade: visão executiva, fila, funil, carteira, financeiro, infraestrutura,
 * implantação, versões, suporte e configuração — e quem não tem a permissão de
 * uma delas não vê o item. Nenhum papel vê todas: o administrador master vê, e
 * os demais, a sua fatia.
 */
export function navegacaoDoPainel(ctx: Contexto, caminhoAtual: string): ItemNavegacao[] {
  const itens: ItemNavegacao[] = [];

  // A visão executiva primeiro, e só para quem lê relatório: ela é a leitura de
  // cima da operação inteira, e quem a tem costuma abrir o Painel por ela. Fica
  // na frente também por um motivo prático de 320 px — a faixa rola, e o item
  // que some é o do fim, nunca o primeiro.
  if (pode(ctx, 'relatorio.ler')) {
    itens.push({ rotulo: 'Visão executiva', href: '/admin/dashboard' });
  }

  if (pode(ctx, 'lead.ler')) {
    // A fila primeiro: é onde o trabalho acontece. O funil é a leitura de cima,
    // e quem abre o Painel para trabalhar abre a fila.
    itens.push({ rotulo: 'Interessados', href: '/admin/interessados' });
    itens.push({ rotulo: 'Funil', href: '/admin/funil' });
  }

  // A carteira depois da fila: o cliente só existe depois de o interessado ser
  // ganho e promovido, e é nessa ordem que a equipe trabalha. Atrás de
  // `cliente.ler`, que os cinco papéis da Flex têm — mas a permissão é
  // conferida, e não presumida, porque a seção 6.6 deixa a Flex editar papéis.
  if (pode(ctx, 'cliente.ler')) {
    itens.push({ rotulo: 'Clientes', href: '/admin/clientes' });
  }

  // O financeiro depois da carteira: a conta a receber só existe depois de o
  // cliente existir, e é nessa ordem que a equipe trabalha. Atrás de
  // `financeiro.ler`, que o papel financeiro e o administrador master têm —
  // e a permissão é conferida, não presumida, porque a seção 6.6 deixa a Flex
  // editar papéis.
  if (pode(ctx, 'financeiro.ler')) {
    itens.push({ rotulo: 'Financeiro', href: '/admin/financeiro' });
  }

  // Infraestrutura depois do financeiro: o ambiente só existe depois de
  // contrato e provisionamento, e é nessa ordem que a operação trabalha. Atrás
  // de `infra.ler`, que o técnico e o administrador master têm — a permissão é
  // conferida, e não presumida, porque a seção 6.6 deixa a Flex editar papéis.
  if (pode(ctx, 'infra.ler')) {
    itens.push({ rotulo: 'Infraestrutura', href: '/admin/infraestrutura' });
  }

  // Implantação junto da infraestrutura, e logo depois dela: é o projeto de
  // entrada em produção de cada cliente, e ele só anda quando o ambiente já
  // está de pé. Mesma `infra.ler` da tela de ambientes, por D-B53.
  if (pode(ctx, 'infra.ler')) {
    itens.push({ rotulo: 'Implantação', href: '/admin/implantacao' });
  }

  // Versões junto da implantação: a atualização do ambiente é a continuação do
  // provisionamento dele, e é a mesma `infra.ler` das duas telas acima — ver o
  // cabeçalho de `lib/releases/permissoes.ts`. Quem só lê vê a tela sem os
  // formulários; cadastrar e agendar exige `release.gerenciar`.
  if (pode(ctx, 'infra.ler')) {
    itens.push({ rotulo: 'Versões', href: '/admin/releases' });
  }

  // Suporte depois da infraestrutura: o chamado chega de um cliente que já
  // opera, e é nessa ordem que o dia da equipe acontece. Atrás de
  // `suporte.ler`, que é permissão de área `AMBAS` — aqui a navegação é do
  // Painel, e o escopo `FLEX` já é dado pela sessão desta área.
  if (pode(ctx, 'suporte.ler')) {
    itens.push({ rotulo: 'Suporte', href: '/admin/suporte' });
  }

  // Os relatórios de gestão (6.10) depois das áreas de operação e antes da
  // auditoria: eles são leitura do que já aconteceu nas áreas, não uma área. A
  // mesma permissão da visão executiva — relatório que o perfil não pode abrir
  // aparece desabilitado dentro da tela, com a permissão que falta.
  if (pode(ctx, 'relatorio.ler')) {
    itens.push({ rotulo: 'Relatórios', href: '/admin/relatorios' });
  }

  // A auditoria depois do trabalho e antes da configuração: ela não é uma área
  // de operação, e sim a leitura do que já aconteceu em todas elas. Atrás de
  // `auditoria.ler`, que hoje só o administrador master tem — ele é o único
  // papel que recebe todas as permissões de área `PAINEL` na migração `001`.
  if (pode(ctx, 'auditoria.ler')) {
    itens.push({ rotulo: 'Auditoria', href: '/admin/auditoria' });
  }

  // Configuração vem depois do trabalho, e só para quem configura: hoje é o
  // administrador master, o único papel com `catalogo_documento.gerenciar`
  // (migração `010`). Quem não tem a permissão não vê o item, porque menu que
  // leva a uma tela de "sem permissão" ensina errado o que o sistema faz.
  if (pode(ctx, 'catalogo_documento.gerenciar')) {
    // "Documentos" e não "Documentos exigidos": com três áreas, o rótulo longo
    // era cortado pela faixa rolável do celular em 320 px, e o item cortado era
    // justamente o da página aberta. O título da página continua inteiro.
    itens.push({ rotulo: 'Documentos', href: '/admin/configuracoes/documentos' });
  }

  return itens.map((item) => ({
    ...item,
    atual: caminhoAtual === item.href || caminhoAtual.startsWith(`${item.href}/`),
  }));
}
