/**
 * Catálogo de papéis e permissões, em código.
 *
 * As chaves são dado de referência e vivem na migração `001_base.sql`, porque o
 * banco precisa delas para montar `role_permissions`. Este módulo é a cópia
 * tipada das mesmas chaves, para que um erro de digitação em
 * `exigirPermissao('contrato.acietar')` falhe na compilação e não em produção.
 *
 * O teste `tests/auth/rbac.test.ts` compara este catálogo com o banco chave por
 * chave e falha se os dois divergirem. Toda migração que mexer em papel ou
 * permissão tem de mexer aqui também.
 */

/** Onde a permissão vale. `AMBAS` vale no Painel e na Central. */
export type AreaPermissao = 'PAINEL' | 'CENTRAL' | 'AMBAS';

export const CATALOGO_PERMISSOES = {
  'lead.ler': 'PAINEL',
  'lead.editar': 'PAINEL',
  'lead.atribuir': 'PAINEL',
  'cliente.ler': 'PAINEL',
  'cliente.editar': 'PAINEL',
  'documento.ler': 'AMBAS',
  'documento.sensivel.ler': 'PAINEL',
  'documento.analisar': 'PAINEL',
  'catalogo_documento.gerenciar': 'PAINEL',
  'documento.enviar': 'CENTRAL',
  'preco.ler': 'PAINEL',
  'proposta.ler': 'PAINEL',
  'proposta.editar': 'PAINEL',
  'contrato.ler': 'AMBAS',
  'contrato.editar': 'PAINEL',
  'contrato.aceitar': 'CENTRAL',
  'financeiro.ler': 'AMBAS',
  'financeiro.editar': 'PAINEL',
  'pagamento.gerenciar': 'CENTRAL',
  'infra.ler': 'AMBAS',
  'infra.editar': 'PAINEL',
  'infra.solicitar': 'CENTRAL',
  'infra.aprovar': 'PAINEL',
  'suporte.ler': 'AMBAS',
  'suporte.responder': 'PAINEL',
  'ticket.abrir': 'CENTRAL',
  'usuario.ler': 'AMBAS',
  'usuario.gerenciar': 'AMBAS',
  'cadastro.ler': 'CENTRAL',
  'cadastro.editar': 'CENTRAL',
  'cadastro.solicitar_alteracao': 'CENTRAL',
  'acesso_produto.usar': 'CENTRAL',
  'release.gerenciar': 'PAINEL',
  'auditoria.ler': 'PAINEL',
  'relatorio.ler': 'PAINEL',
  'relatorio.exportar': 'PAINEL',
  'permissao.gerenciar': 'PAINEL',
} as const satisfies Record<string, AreaPermissao>;

export type ChavePermissao = keyof typeof CATALOGO_PERMISSOES;

/** Escopo de autenticação: por qual porta o usuário entra (seção 2). */
export type EscopoPapel = 'FLEX' | 'CLIENTE';

type DescricaoPapel = {
  escopo: EscopoPapel;
  /**
   * MFA obrigatório. A seção 6.6 e a seção 8 exigem MFA nos perfis
   * administrativos da Flex; para o cliente o MFA é oferecido, não imposto.
   */
  mfaObrigatorio: boolean;
};

export const CATALOGO_PAPEIS = {
  ADMIN_MASTER: { escopo: 'FLEX', mfaObrigatorio: true },
  COMERCIAL: { escopo: 'FLEX', mfaObrigatorio: true },
  FINANCEIRO: { escopo: 'FLEX', mfaObrigatorio: true },
  SUPORTE: { escopo: 'FLEX', mfaObrigatorio: true },
  TECNICO: { escopo: 'FLEX', mfaObrigatorio: true },
  CLIENTE_ADMIN: { escopo: 'CLIENTE', mfaObrigatorio: false },
  CLIENTE_FINANCEIRO: { escopo: 'CLIENTE', mfaObrigatorio: false },
  CLIENTE_TECNICO: { escopo: 'CLIENTE', mfaObrigatorio: false },
  CLIENTE_CONSULTA: { escopo: 'CLIENTE', mfaObrigatorio: false },
  CLIENTE_REPRESENTANTE_LEGAL: { escopo: 'CLIENTE', mfaObrigatorio: false },
} as const satisfies Record<string, DescricaoPapel>;

export type ChavePapel = keyof typeof CATALOGO_PAPEIS;

export function ePermissaoConhecida(chave: string): chave is ChavePermissao {
  return Object.hasOwn(CATALOGO_PERMISSOES, chave);
}

export function ePapelConhecido(chave: string): chave is ChavePapel {
  return Object.hasOwn(CATALOGO_PAPEIS, chave);
}

/** A área da permissão é compatível com o escopo de quem está pedindo? */
export function areaAtendeEscopo(area: AreaPermissao, escopo: EscopoPapel): boolean {
  if (area === 'AMBAS') return true;
  return area === 'PAINEL' ? escopo === 'FLEX' : escopo === 'CLIENTE';
}

/** O papel exige MFA? Papel desconhecido é tratado como exigente. */
export function papelExigeMfa(papel: string): boolean {
  return ePapelConhecido(papel) ? CATALOGO_PAPEIS[papel].mfaObrigatorio : true;
}
