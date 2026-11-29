import { TIPOS_NOTA, type EstadoDeploy, type TipoNota, type TipoRelease } from './estados.ts';

/**
 * Nomes de campo e estado de tela das versões, sem dependência de servidor
 * (tarefa 6.16).
 *
 * Separado de `releases.ts` pelo mesmo motivo de `implantacao-tipos.ts`: o
 * componente de cliente e o script de verificação no navegador, que roda em
 * `node` puro, importam daqui — e `releases.ts` arrasta o driver do banco, o
 * repositório e a trilha.
 */

/**
 * Nome das partes dos formulários da lista e da ficha. Lido pela tela, pela
 * borda e pelo script do navegador, para que o teste não repita a string do
 * formulário.
 */
export const CAMPOS_RELEASE = {
  csrf: '_csrf',
  release: 'releaseId',
  versao: 'versao',
  tipo: 'tipo',
  resumo: 'resumo',
  publicadoEm: 'publicadoEm',
  rollback: 'estrategiaRollback',
  nota: 'notaId',
  tipoNota: 'tipoNota',
  tituloNota: 'tituloNota',
  detalheNota: 'detalheNota',
  atualizacao: 'atualizacaoId',
  empresa: 'organizacaoId',
  ambiente: 'environmentId',
  agendadoPara: 'agendadoPara',
  observacao: 'observacao',
  estado: 'estado',
  causa: 'causaFalha',
} as const;

/** Valor do seletor de ambiente que quer dizer "a empresa, sem ambiente dito". */
export const SEM_AMBIENTE = 'nenhum';

/** Valor do seletor de estado que quer dizer "ainda não escolhi". */
export const ESTADO_NAO_ESCOLHIDO = '';

/**
 * Campos que o navegador entrega sem fuso e que viajam convertidos para ISO
 * pelo cliente, como em `HistoricoInteressado`. O servidor não sabe em que
 * fuso a pessoa está, e interpretar `2026-12-01T02:00` no fuso dele faria o
 * agendamento combinado para as 2h cair em outra hora.
 */
export const CAMPOS_DE_DATA_HORA = [CAMPOS_RELEASE.agendadoPara] as const;

/** O que a tela redesenha depois de uma gravação. */
export type EstadoReleaseTela = {
  /** Mensagem de confirmação, quando a gravação passa. */
  feito?: string;
  /** Faixa geral de erro. */
  erro?: string;
  /** Erro por campo, quando há onde pendurá-lo. */
  campos?: Record<string, string>;
  /** O que o formulário redesenha depois de uma recusa. */
  valores?: Record<string, string>;
  /** Carimbo da tentativa, para o `useFormState` distinguir duas iguais. */
  tentativa: number;
};

export const ESTADO_RELEASE_TELA_INICIAL: EstadoReleaseTela = { tentativa: 0 };

// ---------------------------------------------------------------------------
// O desenho da ficha
// ---------------------------------------------------------------------------
//
// Estes tipos descrevem o que a tela recebe, e por isso moram aqui e não em
// `releases.ts`: o componente de cliente importa daqui, e `releases.ts` arrasta
// o driver do banco, o repositório, a trilha e `node:crypto` — que o webpack do
// Next recusa num bundle de navegador (defeito D-111). Quem monta estes objetos
// continua sendo o servidor.

export type NotaDeRelease = {
  id: string;
  tipo: TipoNota;
  titulo: string;
  detalhe: string | null;
  ordem: number;
};

export type AtualizacaoDeAmbiente = {
  id: string;
  organizacaoId: string;
  razaoSocial: string;
  ambienteId: string | null;
  ambienteNome: string | null;
  estado: EstadoDeploy;
  /** Datas prontas para a tela, em `DD/MM/AAAA às HH:MM`. */
  agendadoPara: string;
  iniciadoEm: string | null;
  concluidoEm: string | null;
  falhouEm: string | null;
  causaFalha: string | null;
  revertidoEm: string | null;
  observacao: string | null;
  /** Estados para onde esta atualização pode ir agora. */
  proximos: readonly EstadoDeploy[];
};

export type AmbienteDaEmpresa = { id: string; nome: string; tipo: string };

export type EmpresaParaAgendar = {
  id: string;
  razaoSocial: string;
  ambientes: AmbienteDaEmpresa[];
};

export type FichaDeRelease = {
  id: string;
  versao: string;
  tipo: TipoRelease;
  resumo: string | null;
  /** Data civil crua (`AAAA-MM-DD`), que é o que o campo `date` entende. */
  publicadoEmIso: string | null;
  publicadoEm: string | null;
  rascunho: boolean;
  estrategiaRollback: string | null;
  notas: NotaDeRelease[];
  atualizacoes: AtualizacaoDeAmbiente[];
  /** Empresas que já deixaram de ser prospect, com os ambientes de cada uma. */
  empresas: EmpresaParaAgendar[];
  cobertura: {
    clientes: number;
    concluidos: number;
    /** Agendadas **ou** executando: o que ainda não terminou. */
    emAberto: number;
    falhas: number;
    revertidos: number;
  };
  podeEditar: boolean;
};

/**
 * Os tipos de nota com as notas de cada um, para a ficha agrupar sem repetir a
 * ordem em dois lugares.
 *
 * Tipo sem nota nenhuma não vira grupo: cabeçalho vazio é ruído que afirma que
 * a seção existe.
 */
export function notasPorTipo(
  notas: readonly NotaDeRelease[],
): { tipo: TipoNota; notas: NotaDeRelease[] }[] {
  return TIPOS_NOTA.map((tipo) => ({
    tipo,
    notas: notas.filter((n) => n.tipo === tipo),
  })).filter((grupo) => grupo.notas.length > 0);
}
