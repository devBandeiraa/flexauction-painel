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
 * A lista cresce com as fases. Enquanto só houver uma área, a barra tem um item
 * — o que é a verdade da fase 3.
 */
export function navegacaoDoPainel(ctx: Contexto, caminhoAtual: string): ItemNavegacao[] {
  const itens: ItemNavegacao[] = [];

  if (pode(ctx, 'lead.ler')) {
    // A fila primeiro: é onde o trabalho acontece. O funil é a leitura de cima,
    // e quem abre o Painel para trabalhar abre a fila.
    itens.push({ rotulo: 'Interessados', href: '/admin/interessados' });
    itens.push({ rotulo: 'Funil', href: '/admin/funil' });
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
