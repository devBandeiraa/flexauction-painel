/**
 * Mapa único dos estados do cliente (seção 7, objeto "Cliente").
 *
 * `organizations.status` é a coluna canônica, e ela já nasceu em
 * `001_base.sql` com os cinco estados da especificação. Este módulo é o que
 * eles significam: qual transição é permitida, qual exige motivo escrito, o
 * que a equipe lê no Painel e o que a empresa lê na Central.
 *
 * Mesmo desenho de `lead-status.ts` (D-006): um mapa, derivações a partir
 * dele, nenhum segundo lugar guardando a mesma verdade. E o mesmo cuidado de
 * `lib/crm/estados.ts`: nenhum import de servidor aqui, porque componente de
 * cliente precisa destes rótulos e não pode alcançar `next/headers`, o banco
 * nem `node:crypto` — foi o defeito D-111.
 *
 * ---------------------------------------------------------------------------
 * O que este módulo NÃO diz
 * ---------------------------------------------------------------------------
 * **Nenhum estado libera acesso ao sistema de leilões.** `ATIVO` é condição
 * necessária e nunca suficiente: a liberação depende de contrato formalizado e
 * provisionamento concluído (seção 2, seção 5.7 e seção 14, item 18).
 * `bloqueiaAcessoAoProduto` existe para dizer "daqui não passa", jamais para
 * dizer "pode entrar".
 */

export const STATUS_CLIENTE = [
  'PROSPECT',
  'EM_IMPLANTACAO',
  'ATIVO',
  'SUSPENSO',
  'ENCERRADO',
] as const;

export type StatusCliente = (typeof STATUS_CLIENTE)[number];

export function eStatusCliente(valor: unknown): valor is StatusCliente {
  return typeof valor === 'string' && (STATUS_CLIENTE as readonly string[]).includes(valor);
}

type Definicao = {
  /** Rótulo que a equipe da Flex lê no Painel. */
  rotuloInterno: string;
  /** O que a própria empresa lê na Central. */
  rotuloPublico: string;
  /** Frase curta que acompanha o rótulo na Central. */
  descricaoPublica: string;
  /** Estados que podem vir depois deste. */
  proximos: readonly StatusCliente[];
  /**
   * Transição para cá exige motivo escrito. Vale para o que tira ou devolve
   * serviço: a empresa tem direito de saber por que foi suspensa ou encerrada,
   * e `audit_log` é leitura de Painel (`auditoria.ler`), que ela não tem.
   */
  exigeMotivo: boolean;
};

const MAPA: Record<StatusCliente, Definicao> = {
  // Estado de quem só se cadastrou, e também do lead ganho: ganhar no funil é
  // decisão comercial, não contrato (ver STATUS_ORGANIZACAO_AO_GANHAR em
  // lead-status.ts). Sair de PROSPECT exige a ficha de cliente já promovida.
  PROSPECT: {
    rotuloInterno: 'Prospect',
    rotuloPublico: 'Cadastro em avaliação',
    descricaoPublica: 'Ainda não há contrato ativo para esta empresa.',
    proximos: ['EM_IMPLANTACAO', 'ENCERRADO'],
    exigeMotivo: false,
  },
  EM_IMPLANTACAO: {
    rotuloInterno: 'Em implantação',
    rotuloPublico: 'Em implantação',
    descricaoPublica: 'Contrato formalizado. Estamos preparando seu ambiente.',
    proximos: ['ATIVO', 'SUSPENSO', 'ENCERRADO'],
    exigeMotivo: false,
  },
  ATIVO: {
    rotuloInterno: 'Ativo',
    rotuloPublico: 'Ativo',
    descricaoPublica: 'Contrato vigente.',
    proximos: ['SUSPENSO', 'ENCERRADO'],
    exigeMotivo: false,
  },
  SUSPENSO: {
    rotuloInterno: 'Suspenso',
    rotuloPublico: 'Suspenso',
    descricaoPublica: 'O serviço está suspenso. Fale com a Flex Auction para regularizar.',
    proximos: ['ATIVO', 'ENCERRADO'],
    exigeMotivo: true,
  },
  // Encerrado não é terminal por uma razão prática: a organização é única por
  // CNPJ, então a empresa que volta volta nesta mesma ficha, com contrato novo
  // e implantação nova. O caminho de retorno é EM_IMPLANTACAO, nunca ATIVO
  // direto — quem voltou não tem ambiente de pé.
  ENCERRADO: {
    rotuloInterno: 'Encerrado',
    rotuloPublico: 'Encerrado',
    descricaoPublica: 'O contrato foi encerrado.',
    proximos: ['EM_IMPLANTACAO'],
    exigeMotivo: true,
  },
};

function definicao(status: StatusCliente): Definicao {
  const d = MAPA[status];
  if (!d) throw new Error(`Status de cliente desconhecido: ${String(status)}`);
  return d;
}

export function rotuloInternoCliente(status: StatusCliente): string {
  return definicao(status).rotuloInterno;
}

export function rotuloPublicoCliente(status: StatusCliente): string {
  return definicao(status).rotuloPublico;
}

export function descricaoPublicaCliente(status: StatusCliente): string {
  return definicao(status).descricaoPublica;
}

export function transicoesValidasCliente(status: StatusCliente): readonly StatusCliente[] {
  return definicao(status).proximos;
}

export function transicaoClientePermitida(de: StatusCliente, para: StatusCliente): boolean {
  return definicao(de).proximos.includes(para);
}

/** Transição para este estado exige motivo escrito (suspensão e encerramento). */
export function exigeMotivoDeStatus(para: StatusCliente): boolean {
  return definicao(para).exigeMotivo;
}

/**
 * Estado que impede o acesso ao sistema de leilões.
 *
 * Só `ATIVO` não bloqueia — e não bloquear não é liberar. A liberação é
 * decidida pelo provisionamento (fase 6) sobre um contrato formalizado
 * (fase 3), e esta função é apenas o primeiro portão dos dois.
 */
export function bloqueiaAcessoAoProduto(status: StatusCliente): boolean {
  return status !== 'ATIVO';
}

/**
 * Estado em que a empresa ainda não é cliente de fato. Usado para decidir o
 * que a Central mostra e o que o Painel permite.
 */
export function eCliente(status: StatusCliente): boolean {
  return status !== 'PROSPECT';
}

export class TransicaoClienteInvalidaError extends Error {
  readonly de: StatusCliente;
  readonly para: StatusCliente;

  constructor(de: StatusCliente, para: StatusCliente) {
    super(
      `Transição de status de cliente inválida: ${de} -> ${para}. ` +
        `A partir de ${de} só é possível ir para: ${transicoesValidasCliente(de).join(', ')}.`,
    );
    this.name = 'TransicaoClienteInvalidaError';
    this.de = de;
    this.para = para;
  }
}
