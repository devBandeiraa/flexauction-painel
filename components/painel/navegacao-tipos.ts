/**
 * Tipos e grupos da navegação do Painel. Módulo sem nenhum import: o menu
 * lateral é componente de cliente e não pode puxar o que `navegacao.ts` usa
 * (sessão, permissões, banco).
 */

export type GrupoNavegacao = 'VISAO' | 'COMERCIAL' | 'CLIENTES' | 'FINANCEIRO' | 'OPERACAO' | 'GESTAO';

/**
 * Ordem e rótulo dos grupos do menu lateral. `naTrilha` diz se o grupo aparece
 * antes do item na trilha da barra superior ("Comercial › Interessados"): a
 * Visão não aparece, porque "Visão › Visão executiva" repetiria a palavra.
 */
export const GRUPOS_NAVEGACAO: ReadonlyArray<{
  chave: GrupoNavegacao;
  rotulo: string;
  naTrilha: boolean;
}> = [
  { chave: 'VISAO', rotulo: 'Visão', naTrilha: false },
  { chave: 'COMERCIAL', rotulo: 'Comercial', naTrilha: true },
  { chave: 'CLIENTES', rotulo: 'Clientes', naTrilha: true },
  { chave: 'FINANCEIRO', rotulo: 'Financeiro', naTrilha: true },
  { chave: 'OPERACAO', rotulo: 'Operação', naTrilha: true },
  { chave: 'GESTAO', rotulo: 'Gestão', naTrilha: true },
];

/** Um ícone por item; o desenho de cada um mora em `MenuLateral.tsx`. */
export type IconeNavegacao =
  | 'visao'
  | 'notificacoes'
  | 'interessados'
  | 'funil'
  | 'clientes'
  | 'documentos'
  | 'contas'
  | 'conciliacao'
  | 'relatorios-financeiros'
  | 'politica'
  | 'infraestrutura'
  | 'implantacao'
  | 'versoes'
  | 'suporte'
  | 'relatorios'
  | 'auditoria';

export type ItemNavegacao = {
  rotulo: string;
  href: string;
  grupo: GrupoNavegacao;
  icone: IconeNavegacao;
  /** Marca o item da área aberta (a ficha de um interessado acende "Interessados"). */
  atual?: boolean;
  /** A tela aberta é a do próprio item, e não uma ficha ou subtela dele. */
  exato?: boolean;
};
