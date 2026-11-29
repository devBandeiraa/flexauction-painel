/**
 * Vocabulário da infraestrutura (seções 5.6 e 6.7; tarefa 6.1).
 *
 * Módulo sem nenhum import de servidor, como `acesso-tipos.ts`: o componente do
 * inventário é renderizado no servidor, mas os mapas daqui também alimentam a
 * Central e a tela de solicitação, e arrastar `lib/db` para dentro de um
 * componente de cliente pelo nome de um estado é o defeito D-111.
 *
 * Aqui mora o que a tela e o servidor precisam concordar: os estados da seção 7,
 * os tipos de ambiente, os quatro status de serviço, os dois modelos de
 * responsabilidade financeira e os rótulos de cada um em português.
 */

// ---------------------------------------------------------------------------
// Estado do ambiente
// ---------------------------------------------------------------------------

/**
 * Em que pé está o ambiente. A ordem é a do ciclo de vida, e é a ordem em que a
 * faixa de filtro da tela os oferece.
 *
 * `PROVISIONANDO` é o padrão do banco porque ambiente nasce sendo montado: um
 * ambiente que aparece já `ATIVO` sem ninguém ter dito que subiu é exatamente a
 * mentira que a seção 14 proíbe a tela de contar.
 */
export const STATUS_AMBIENTE = [
  'PROVISIONANDO',
  'ATIVO',
  'EM_MANUTENCAO',
  'INDISPONIVEL',
  'DESATIVADO',
] as const;

export type StatusAmbiente = (typeof STATUS_AMBIENTE)[number];

export function eStatusAmbiente(valor: unknown): valor is StatusAmbiente {
  return typeof valor === 'string' && (STATUS_AMBIENTE as readonly string[]).includes(valor);
}

export const ROTULO_STATUS_AMBIENTE: Record<StatusAmbiente, string> = {
  PROVISIONANDO: 'Provisionando',
  ATIVO: 'Ativo',
  EM_MANUTENCAO: 'Em manutenção',
  INDISPONIVEL: 'Indisponível',
  DESATIVADO: 'Desativado',
};

/** O que cada estado quer dizer, para a etiqueta explicar sem abrir a ficha. */
export const DESCRICAO_STATUS_AMBIENTE: Record<StatusAmbiente, string> = {
  PROVISIONANDO: 'Em montagem pela equipe técnica. Ainda não serve o cliente.',
  ATIVO: 'No ar e atendendo.',
  EM_MANUTENCAO: 'Dentro de uma janela combinada. Pode oscilar.',
  INDISPONIVEL: 'Fora do ar sem janela combinada. É o estado que pede ação agora.',
  DESATIVADO: 'Encerrado por decisão da Flex ou do cliente. Fica no inventário como histórico.',
};

// ---------------------------------------------------------------------------
// Tipo de ambiente
// ---------------------------------------------------------------------------

export const TIPOS_AMBIENTE = [
  'PRODUCAO',
  'HOMOLOGACAO',
  'TREINAMENTO',
  'REDUNDANCIA',
  'OUTRO',
] as const;

export type TipoAmbiente = (typeof TIPOS_AMBIENTE)[number];

export function eTipoAmbiente(valor: unknown): valor is TipoAmbiente {
  return typeof valor === 'string' && (TIPOS_AMBIENTE as readonly string[]).includes(valor);
}

export const ROTULO_TIPO_AMBIENTE: Record<TipoAmbiente, string> = {
  PRODUCAO: 'Produção',
  HOMOLOGACAO: 'Homologação',
  TREINAMENTO: 'Treinamento',
  REDUNDANCIA: 'Redundância',
  OUTRO: 'Outro',
};

// ---------------------------------------------------------------------------
// Status de serviço: aplicação, banco, backup e monitoramento
// ---------------------------------------------------------------------------

/**
 * Os quatro valores que a seção 6.7 pede "se integrado".
 *
 * `SEM_DADO` existe e é o padrão porque não há integração de monitoramento
 * nesta fase: mostrar "OK" sem telemetria seria afirmar que o backup está bom
 * sem ninguém ter olhado. A tela escreve "sem dado" com essas palavras, e a
 * seção 5.6 manda exatamente isso ("exibir consumo atual e histórico somente
 * quando houver telemetria confiável").
 */
export const STATUS_SERVICO = ['SEM_DADO', 'OK', 'ALERTA', 'FALHA'] as const;

export type StatusServico = (typeof STATUS_SERVICO)[number];

export function eStatusServico(valor: unknown): valor is StatusServico {
  return typeof valor === 'string' && (STATUS_SERVICO as readonly string[]).includes(valor);
}

export const ROTULO_STATUS_SERVICO: Record<StatusServico, string> = {
  SEM_DADO: 'Sem dado',
  OK: 'Normal',
  ALERTA: 'Alerta',
  FALHA: 'Falha',
};

/** Os quatro serviços monitorados, na ordem em que a tela os lista. */
export const SERVICOS_DO_AMBIENTE = [
  { chave: 'aplicacao', coluna: 'status_aplicacao', titulo: 'Aplicação' },
  { chave: 'banco', coluna: 'status_banco', titulo: 'Banco de dados' },
  { chave: 'backup', coluna: 'status_backup', titulo: 'Backup' },
  { chave: 'monitoramento', coluna: 'status_monitoramento', titulo: 'Monitoramento' },
] as const;

export type ChaveServico = (typeof SERVICOS_DO_AMBIENTE)[number]['chave'];

// ---------------------------------------------------------------------------
// Responsabilidade financeira (seção 5.6)
// ---------------------------------------------------------------------------

/**
 * Quem paga o provedor. Não tem padrão em lugar nenhum, de propósito: o valor
 * errado faz a Central simular uma cobrança da Flex que não existe, e a seção
 * 5.6 trata isso como regra, não como detalhe. A consequência na tela é a
 * tarefa 6.2.
 */
export const RESPONSABILIDADES_FINANCEIRAS = ['CLIENTE_DIRETO', 'FATURADO_FLEX'] as const;

export type ResponsabilidadeFinanceira = (typeof RESPONSABILIDADES_FINANCEIRAS)[number];

export function eResponsabilidadeFinanceira(
  valor: unknown,
): valor is ResponsabilidadeFinanceira {
  return (
    typeof valor === 'string' &&
    (RESPONSABILIDADES_FINANCEIRAS as readonly string[]).includes(valor)
  );
}

export const ROTULO_RESPONSABILIDADE: Record<ResponsabilidadeFinanceira, string> = {
  CLIENTE_DIRETO: 'Cliente paga o provedor',
  FATURADO_FLEX: 'Faturado pela Flex',
};

// ---------------------------------------------------------------------------
// Limites de texto dos campos de inventário
// ---------------------------------------------------------------------------

/** Os mesmos limites que `024_infraestrutura.sql` impõe no banco. */
export const LIMITES_INVENTARIO = {
  provedor: 80,
  regiao: 40,
  instancia: 120,
  dominio: 253,
  ip: 45,
  nome: 80,
  versao: 40,
  janela: 200,
  busca: 120,
} as const;

// ---------------------------------------------------------------------------
// O resumo dos quatro serviços
// ---------------------------------------------------------------------------

export type ResumoDeServicos =
  | { tipo: 'sem_telemetria' }
  | { tipo: 'normal' }
  /** Parte dos serviços tem dado, e a outra parte não. Os dois lados nomeados. */
  | { tipo: 'parcial'; normais: string[]; semDado: string[] }
  | { tipo: 'problemas'; itens: Array<{ titulo: string; status: StatusServico; rotulo: string }> };

/** Só o que o resumo precisa saber de um ambiente. */
export type ServicosDoAmbiente = {
  statusAplicacao: StatusServico;
  statusBanco: StatusServico;
  statusBackup: StatusServico;
  statusMonitoramento: StatusServico;
};

/**
 * O que dizer dos quatro serviços de um ambiente em uma linha de tabela.
 *
 * Quatro respostas, e nenhuma delas afirma o que não se sabe:
 *
 *  - qualquer alerta ou falha: nomeia **só** os que estão ruins. Listar os
 *    quatro em toda linha encheria a coluna com o que ninguém lê, e esconder os
 *    ruins atrás de um resumo verde seria a tela mentindo;
 *  - os quatro normais: uma frase, com os quatro;
 *  - parte normal e parte sem dado: diz quais estão normais **e** quais não têm
 *    dado. É o estado que a integração por etapas da tarefa 6.5 produz, e a
 *    primeira versão desta função o resumia como "normais" — ou seja, a tela
 *    afirmava que o backup estava bom sem ninguém ter olhado o backup. Achado
 *    pela revisão independente da tarefa 6.1;
 *  - nenhum dado: "sem monitoramento integrado", que é a verdade enquanto não
 *    houver porta de telemetria (seção 5.6).
 *
 * Mora aqui, e não ao lado do componente, por duas razões: o módulo de tipos
 * não importa servidor nenhum (defeito D-111) e é alcançável pelo teste, que
 * roda fora do empacotador e não resolve o alias `@/`.
 */
export function resumoDeServicos(ambiente: ServicosDoAmbiente): ResumoDeServicos {
  const servicos: Array<{ titulo: string; status: StatusServico }> = [
    { titulo: 'Aplicação', status: ambiente.statusAplicacao },
    { titulo: 'Banco', status: ambiente.statusBanco },
    { titulo: 'Backup', status: ambiente.statusBackup },
    { titulo: 'Monitoramento', status: ambiente.statusMonitoramento },
  ];

  const ruins = servicos.filter((s) => s.status === 'ALERTA' || s.status === 'FALHA');
  if (ruins.length > 0) {
    return {
      tipo: 'problemas',
      itens: ruins.map((s) => ({
        titulo: s.titulo,
        status: s.status,
        rotulo: ROTULO_STATUS_SERVICO[s.status],
      })),
    };
  }

  const semDado = servicos.filter((s) => s.status === 'SEM_DADO');
  if (semDado.length === servicos.length) return { tipo: 'sem_telemetria' };
  if (semDado.length === 0) return { tipo: 'normal' };
  return {
    tipo: 'parcial',
    normais: servicos.filter((s) => s.status === 'OK').map((s) => s.titulo),
    semDado: semDado.map((s) => s.titulo),
  };
}
