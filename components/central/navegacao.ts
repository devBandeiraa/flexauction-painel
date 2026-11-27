import { pode } from '@/lib/auth/rbac';
import type { Contexto } from '@/lib/tenant/contexto';
import type { ItemCentral } from './MolduraCentral';

/**
 * Navegação da Central: só o que existe e só o que o perfil abre.
 *
 * As duas regras são as mesmas de `navegacaoDoPainel`, e as duas vêm da seção
 * 14: nada de item para área de fase futura, que seria caminho inventado; nada
 * de item que leva a uma tela de "sem permissão", porque menu que mostra o que
 * a pessoa não pode usar ensina errado o que o sistema faz.
 *
 * Hoje são dois itens. "Início" é o resumo da conta (seção 5.1) e não tem
 * permissão própria: é a raiz da área, e quem entrou na Central entrou nela.
 * "Cadastro" cobre o preenchimento, o acompanhamento e os pedidos de
 * complementação da seção 4.6, e exige `cadastro.ler` — a mesma chave que a
 * biblioteca do cadastro confere (D-278), para que o item não leve a uma recusa.
 *
 * Faturas, usuários, contratos, infraestrutura, chamados e os atalhos do sistema
 * de leilões entram aqui nas tarefas que os construírem, uma por uma.
 */
export function navegacaoDaCentral(ctx: Contexto, caminhoAtual: string): ItemCentral[] {
  const itens: ItemCentral[] = [{ rotulo: 'Início', href: '/central' }];

  if (pode(ctx, 'cadastro.ler')) {
    itens.push({ rotulo: 'Cadastro', href: '/central/cadastro' });
  }

  return itens.map((item) => ({
    ...item,
    // A raiz é exata: `startsWith('/central')` marcaria "Início" como página
    // atual em toda tela da área.
    atual:
      item.href === '/central'
        ? caminhoAtual === '/central'
        : caminhoAtual === item.href || caminhoAtual.startsWith(`${item.href}/`),
  }));
}
