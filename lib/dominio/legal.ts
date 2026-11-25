/**
 * Catálogo dos documentos legais públicos.
 *
 * Fonte única da **versão** de cada texto. A seção 4.2 da especificação exige
 * registrar a versão do aviso de privacidade aceita no cadastro e a evidência
 * do consentimento; é desta constante que a tela de cadastro lê o número que
 * grava no banco. Por isso o texto e a versão moram no mesmo repositório: um
 * deploy não pode exibir um texto e registrar outro.
 *
 * **Regra de versionamento.** Mudou qualquer palavra que altere direito,
 * obrigação ou finalidade de tratamento: sobe a versão e atualiza
 * `vigenteDesde`. Correção de digitação não sobe versão.
 */

export const DOCUMENTOS_LEGAIS = [
  'POLITICA_PRIVACIDADE',
  'TERMOS_USO',
  'AVISO_PRIVACIDADE_CADASTRO',
] as const;

export type DocumentoLegal = (typeof DOCUMENTOS_LEGAIS)[number];

export type MetadadosDocumentoLegal = {
  /** Identificador estável, usado em banco e auditoria. */
  readonly id: DocumentoLegal;
  readonly titulo: string;
  /** Uma linha sobre o que o documento resolve, exibida sob o título. */
  readonly resumo: string;
  readonly caminho: string;
  /**
   * `AAAA-MM-DD.N` — a data de publicação mais um contador para o caso de duas
   * versões no mesmo dia. Ordenável como texto.
   */
  readonly versao: string;
  /** Data em que a versão passa a valer, em ISO (`AAAA-MM-DD`). */
  readonly vigenteDesde: string;
  /**
   * `true` enquanto o texto não passou por revisão jurídica. Nenhum documento
   * em rascunho pode ser usado como base de contratação real — a plataforma
   * exibe o aviso em toda página e o registra junto do consentimento.
   */
  readonly rascunho: boolean;
};

const CATALOGO: Record<DocumentoLegal, MetadadosDocumentoLegal> = {
  POLITICA_PRIVACIDADE: {
    id: 'POLITICA_PRIVACIDADE',
    titulo: 'Política de Privacidade',
    resumo:
      'Quais dados pessoais a FlexAuction trata, por quê, com quem compartilha e como você exerce seus direitos.',
    caminho: '/legal/privacidade',
    versao: '2026-11-25.1',
    vigenteDesde: '2026-11-25',
    rascunho: true,
  },
  TERMOS_USO: {
    id: 'TERMOS_USO',
    titulo: 'Termos de Uso',
    resumo:
      'As regras de uso da Plataforma de Gestão: conta, cadastro, documentos, disponibilidade e encerramento.',
    caminho: '/legal/termos',
    versao: '2026-11-25.1',
    vigenteDesde: '2026-11-25',
    rascunho: true,
  },
  AVISO_PRIVACIDADE_CADASTRO: {
    id: 'AVISO_PRIVACIDADE_CADASTRO',
    titulo: 'Aviso de Privacidade do Cadastro',
    resumo:
      'O resumo específico do que acontece com os dados enviados no cadastro de solicitação de avaliação.',
    caminho: '/legal/aviso-cadastro',
    versao: '2026-11-25.1',
    vigenteDesde: '2026-11-25',
    rascunho: true,
  },
};

export function documentoLegal(id: DocumentoLegal): MetadadosDocumentoLegal {
  return CATALOGO[id];
}

export function todosOsDocumentosLegais(): MetadadosDocumentoLegal[] {
  return DOCUMENTOS_LEGAIS.map((id) => CATALOGO[id]);
}

/**
 * Versão vigente de um documento — o valor que vai para o banco junto da
 * evidência de consentimento.
 */
export function versaoVigente(id: DocumentoLegal): string {
  return CATALOGO[id].versao;
}

export function eDocumentoLegal(valor: unknown): valor is DocumentoLegal {
  return typeof valor === 'string' && (DOCUMENTOS_LEGAIS as readonly string[]).includes(valor);
}

/** `true` se existe documento sem revisão jurídica — usado em verificação. */
export function haDocumentoEmRascunho(): boolean {
  return todosOsDocumentosLegais().some((doc) => doc.rascunho);
}
