/**
 * Catálogo de tipos de notificação (seção 6.10; tarefa 7.7).
 *
 * O catálogo vive em código, e não em tabela, pelo mesmo motivo do catálogo de
 * permissões: cada tipo tem um texto, uma área e um canal padrão que só fazem
 * sentido junto do código que dispara o aviso. Tipo digitado errado em
 * `notificar('fatura.vencdia', ...)` falha na compilação, não no dia do
 * vencimento.
 *
 * Três coisas cada tipo declara, e cada uma tem consequência:
 *
 *  1. **a área** (`PAINEL` ou `CENTRAL`), que decide qual sino conta o aviso e
 *     qual tela o lista. A área também decide se a notificação carrega empresa:
 *     a migração `107` exige empresa na Central e a proíbe no Painel;
 *  2. **os canais padrão**, usados quando a pessoa não escolheu nada. E-mail
 *     ligado no que tem prazo ou dinheiro, desligado no que é só informação;
 *     WhatsApp **desligado em tudo**, por D-B70 — canal que chega no celular de
 *     alguém entra por opt-in, nunca por padrão;
 *  3. **se aceita opt-out.** `essencial: true` marca o aviso que a pessoa não
 *     desliga por e-mail: vencimento de fatura e pedido de aceite de contrato
 *     têm consequência contratual, e "eu não fui avisado" não pode ser
 *     verdade por causa de uma caixa desmarcada. O resto se desliga.
 *
 * Nenhum tipo é de uso livre pela interface: quem dispara é o módulo de
 * negócio, pela função `notificar`, dentro da transação da escrita que o
 * justifica.
 */

/** Canais externos. O interno (o sino) é a própria linha de `notificacoes`. */
export const CANAIS_EXTERNOS = ['EMAIL', 'WHATSAPP'] as const;
export type CanalExterno = (typeof CANAIS_EXTERNOS)[number];

export type AreaNotificacao = 'PAINEL' | 'CENTRAL';

export type DescricaoTipo = {
  area: AreaNotificacao;
  /** Rótulo curto, usado na tela de preferências e no histórico. */
  rotulo: string;
  /** Uma frase dizendo quando o aviso sai. É o texto da tela de preferências. */
  quando: string;
  /** Agrupamento da tela de preferências. */
  grupo: string;
  /** Canais externos ligados quando a pessoa não escolheu nada. */
  padrao: Readonly<Record<CanalExterno, boolean>>;
  /** `true` = o e-mail deste tipo não se desliga (ver cabeçalho). */
  essencial?: boolean;
};

const SO_EMAIL = { EMAIL: true, WHATSAPP: false } as const;
const NENHUM = { EMAIL: false, WHATSAPP: false } as const;

export const CATALOGO_NOTIFICACOES = {
  // -------------------------------------------------------------------------
  // Central do Cliente
  // -------------------------------------------------------------------------
  'fatura.vencendo': {
    area: 'CENTRAL',
    rotulo: 'Fatura a vencer',
    quando: 'Alguns dias antes do vencimento de uma fatura em aberto.',
    grupo: 'Financeiro',
    padrao: SO_EMAIL,
    essencial: true,
  },
  'fatura.vencida': {
    area: 'CENTRAL',
    rotulo: 'Fatura vencida',
    quando: 'No dia seguinte ao vencimento, enquanto a fatura seguir em aberto.',
    grupo: 'Financeiro',
    padrao: SO_EMAIL,
    essencial: true,
  },
  'pagamento.confirmado': {
    area: 'CENTRAL',
    rotulo: 'Pagamento confirmado',
    quando: 'Quando a conciliação dá uma fatura por paga.',
    grupo: 'Financeiro',
    padrao: SO_EMAIL,
  },
  'contrato.aguardando_aceite': {
    area: 'CENTRAL',
    rotulo: 'Contrato ou aditivo para aceitar',
    quando: 'Quando a Flex apresenta um contrato ou aditivo e o aceite fica pendente.',
    grupo: 'Contrato',
    padrao: SO_EMAIL,
    essencial: true,
  },
  'contrato.vencendo': {
    area: 'CENTRAL',
    rotulo: 'Contrato a vencer',
    quando: 'Na aproximação do fim da vigência do contrato.',
    grupo: 'Contrato',
    padrao: SO_EMAIL,
    essencial: true,
  },
  'documento.vencendo': {
    area: 'CENTRAL',
    rotulo: 'Documento a vencer',
    quando: 'Quando um documento aprovado se aproxima da data de validade.',
    grupo: 'Documentos',
    padrao: SO_EMAIL,
  },
  'documento.vencido': {
    area: 'CENTRAL',
    rotulo: 'Documento vencido',
    quando: 'Quando a validade de um documento aprovado passa.',
    grupo: 'Documentos',
    padrao: SO_EMAIL,
  },
  'documento.recusado': {
    area: 'CENTRAL',
    rotulo: 'Documento recusado',
    quando: 'Quando a análise documental recusa um envio e pede reenvio.',
    grupo: 'Documentos',
    padrao: SO_EMAIL,
  },
  'chamado.respondido': {
    area: 'CENTRAL',
    rotulo: 'Resposta em chamado',
    quando: 'Quando a equipe da Flex responde um chamado da sua empresa.',
    grupo: 'Suporte',
    padrao: SO_EMAIL,
  },
  'infra.mudanca': {
    area: 'CENTRAL',
    rotulo: 'Mudança de infraestrutura',
    quando: 'Quando um pedido de expansão muda de etapa.',
    grupo: 'Infraestrutura',
    padrao: NENHUM,
  },

  // -------------------------------------------------------------------------
  // Painel Administrativo (equipe da Flex)
  // -------------------------------------------------------------------------
  'lead.novo': {
    area: 'PAINEL',
    rotulo: 'Cadastro novo na fila',
    quando: 'Quando um cadastro é enviado pela landing page.',
    grupo: 'Comercial',
    padrao: NENHUM,
  },
  'contrato.aceito': {
    area: 'PAINEL',
    rotulo: 'Contrato aceito pelo cliente',
    quando: 'Quando o cliente registra o aceite de um contrato ou aditivo.',
    grupo: 'Comercial',
    padrao: SO_EMAIL,
  },
  'contrato.aceite_pendente': {
    area: 'PAINEL',
    rotulo: 'Aceite de contrato parado',
    quando: 'Quando um contrato apresentado passa do prazo sem aceite do cliente.',
    grupo: 'Comercial',
    padrao: NENHUM,
  },
  'pagamento.falhou': {
    area: 'PAINEL',
    rotulo: 'Falha de cobrança',
    quando: 'Quando uma tentativa de cobrança é recusada pelo gateway.',
    grupo: 'Financeiro',
    padrao: SO_EMAIL,
  },
  'chamado.novo': {
    area: 'PAINEL',
    rotulo: 'Chamado novo',
    quando: 'Quando um cliente abre um chamado.',
    grupo: 'Suporte',
    padrao: NENHUM,
  },
  'chamado.sem_resposta': {
    area: 'PAINEL',
    rotulo: 'Chamado sem resposta',
    quando: 'Quando um chamado aberto passa do prazo de primeira resposta.',
    grupo: 'Suporte',
    padrao: SO_EMAIL,
  },
  'infra.solicitacao': {
    area: 'PAINEL',
    rotulo: 'Pedido de expansão',
    quando: 'Quando um cliente pede mudança de infraestrutura.',
    grupo: 'Infraestrutura',
    padrao: NENHUM,
  },
} as const satisfies Record<string, DescricaoTipo>;

export type TipoNotificacao = keyof typeof CATALOGO_NOTIFICACOES;

export function eTipoConhecido(tipo: string): tipo is TipoNotificacao {
  return Object.hasOwn(CATALOGO_NOTIFICACOES, tipo);
}

export function descricaoDoTipo(tipo: TipoNotificacao): DescricaoTipo {
  return CATALOGO_NOTIFICACOES[tipo];
}

/**
 * Tipos que algum módulo realmente emite hoje.
 *
 * O catálogo acima descreve o vocabulário inteiro de avisos da plataforma;
 * esta lista diz quais deles têm produtor em produção — hoje, os da rodada de
 * automações (`lib/automacoes/catalogo.ts`, a única chamadora de `notificar`).
 * A separação existe porque a tela de preferências é uma **afirmação**:
 * oferecer "Documento recusado" com a frase "quando a análise documental
 * recusa um envio" promete um aviso que ninguém escreve, e a pessoa desmarca
 * uma caixa que não controla nada. O tipo sem produtor continua no catálogo —
 * no dia em que o módulo chamar `notificar`, basta acrescentá-lo aqui —, mas
 * não aparece na tela.
 *
 * Os avisos de fatura a vencer e vencida saem por e-mail em
 * `lib/financeiro/alertas.ts`, por fora do centro: por isso também não estão
 * aqui — o histórico de envio desta tela não os conhece e não poderia dizer
 * que saíram. Ligar os demais módulos ao `notificar` está no backlog.
 */
export const TIPOS_EMITIDOS = [
  'contrato.vencendo',
  'contrato.aceite_pendente',
  'documento.vencendo',
  'documento.vencido',
  'chamado.sem_resposta',
] as const satisfies readonly TipoNotificacao[];

export function eTipoEmitido(tipo: TipoNotificacao): boolean {
  return (TIPOS_EMITIDOS as readonly string[]).includes(tipo);
}

/**
 * Tipos de uma área que a tela de preferências oferece, na ordem do catálogo.
 *
 * Só os que algum módulo emite: ver `TIPOS_EMITIDOS`.
 */
export function tiposDaArea(area: AreaNotificacao): TipoNotificacao[] {
  return (Object.keys(CATALOGO_NOTIFICACOES) as TipoNotificacao[]).filter(
    (tipo) => CATALOGO_NOTIFICACOES[tipo].area === area && eTipoEmitido(tipo),
  );
}

/** Grupos de uma área, na ordem em que os tipos aparecem no catálogo. */
export function gruposDaArea(area: AreaNotificacao): string[] {
  const vistos: string[] = [];
  for (const tipo of tiposDaArea(area)) {
    const grupo = CATALOGO_NOTIFICACOES[tipo].grupo;
    if (!vistos.includes(grupo)) vistos.push(grupo);
  }
  return vistos;
}

/**
 * O e-mail deste tipo pode ser desligado pela pessoa?
 *
 * Só o e-mail tem tipo essencial. O WhatsApp é sempre opcional: ele é um canal
 * a mais, e exigir que alguém receba mensagem no celular para ficar em dia com
 * o contrato não é obrigação que a plataforma possa impor.
 */
export function aceitaOptOut(tipo: TipoNotificacao, canal: CanalExterno): boolean {
  if (canal === 'WHATSAPP') return true;
  return descricaoDoTipo(tipo).essencial !== true;
}

/** Etiqueta do envio na porta de integração. */
export function etiquetaDoTipo(tipo: TipoNotificacao): string {
  return `notificacao.${tipo}`;
}
