/**
 * Questionário de dimensionamento: o catálogo das 14 perguntas (seção 4.5).
 *
 * O catálogo mora no código, e não no banco, como a migração 006 promete:
 * pergunta nova é mudança de código, revista em diff, e não linha inserida à
 * mão numa tabela de configuração. `lead_respostas_questionario` guarda só a
 * resposta, com a chave da pergunta na coluna `pergunta`.
 *
 * Três regras da seção 4.5 moldam este módulo:
 *
 *  1. **estimativa serve.** Toda pergunta aceita "Não sei informar", em
 *     qualquer formato. É resposta, e não ausência de resposta, e tem coluna
 *     própria no banco (`nao_sei`);
 *  2. **nada aqui é limite técnico.** O número informado é ponto de partida da
 *     conversa comercial. `LIMITE_NUMERO` existe para barrar dígito digitado
 *     por acidente, não para dimensionar nada;
 *  3. **faixa é opção fechada.** Quem não sabe o número exato escolhe uma
 *     faixa da lista, e a lista é a mesma na tela, na validação e na análise.
 *
 * Em qual coluna cada formato grava:
 *
 * | Formato            | Coluna                          |
 * | ------------------ | ------------------------------- |
 * | `NUMERO`           | `valor_numero`                  |
 * | `NUMERO_OU_FAIXA`  | `valor_numero` ou `valor_faixa` |
 * | `SELECAO`          | `valor_faixa`                   |
 * | `SELECAO_MULTIPLA` | `valor_opcoes` (JSON)           |
 * | `SIM_NAO`          | `valor_booleano`                |
 * | `TEXTO`            | `valor_texto`                   |
 *
 * `valor_faixa` recebe a chave da opção única escolhida, seja faixa ou
 * seleção: as duas são "um item de uma lista fechada", e a alternativa seria
 * uma coluna a mais com a mesma forma. O texto que acompanha seleção múltipla
 * e sim/não vai em `valor_texto`.
 */

export const FORMATOS_PERGUNTA = [
  'NUMERO',
  'NUMERO_OU_FAIXA',
  'SELECAO',
  'SELECAO_MULTIPLA',
  'SIM_NAO',
  'TEXTO',
] as const;
export type FormatoPergunta = (typeof FORMATOS_PERGUNTA)[number];

export type OpcaoPergunta = { chave: string; rotulo: string };

export type CampoTextoPergunta = {
  rotulo: string;
  /**
   * Chave de opção que torna o texto obrigatório. "Sim" em migração de dados
   * sem dizer de onde vêm os dados não ajuda a dimensionar nada, e "Outra"
   * integração sem dizer qual é a mesma coisa.
   */
  exigidoPor?: string;
  limite: number;
};

export type Pergunta = {
  /** Chave gravada em `lead_respostas_questionario.pergunta`. */
  chave: string;
  rotulo: string;
  /** Texto curto de apoio, vindo da coluna "Observação" da seção 4.5. */
  ajuda: string;
  formato: FormatoPergunta;
  /**
   * Pergunta obrigatória para o questionário estar completo. Com "Não sei
   * informar" disponível em todas, obrigatória quer dizer "não passe batido",
   * e não "descubra o número antes de continuar". Fica falsa onde a própria
   * especificação diz "se aplicável" ou "se disponível".
   */
  obrigatoria: boolean;
  /** Unidade mostrada ao lado do campo numérico. */
  unidade?: string;
  /** Faixas ou itens de seleção, na ordem em que aparecem na tela. */
  opcoes?: readonly OpcaoPergunta[];
  /** Campo de texto que acompanha o formato. */
  texto?: CampoTextoPergunta;
};

/**
 * Teto do campo numérico. Cem milhões cabe folgado em qualquer resposta real
 * de porte de leiloeira e barra o dedo que escorregou no teclado.
 */
export const LIMITE_NUMERO = 100_000_000;

/** Teto do texto livre de "necessidades especiais". */
export const LIMITE_TEXTO_LIVRE = 1500;

/** Opção que acusa contradição em "integrações desejadas". */
export const OPCAO_NENHUMA = 'NENHUMA';
/** Opção que exige o complemento em texto. */
export const OPCAO_OUTRA = 'OUTRA';
/** Chaves de pergunta de sim ou não, como a tela as envia. */
export const OPCAO_SIM = 'SIM';
export const OPCAO_NAO = 'NAO';

export const PERGUNTAS: readonly Pergunta[] = [
  {
    chave: 'funcionarios',
    rotulo: 'Funcionários e colaboradores',
    ajuda: 'Equipe total da empresa. Quem vai usar o sistema é a pergunta seguinte.',
    formato: 'NUMERO_OU_FAIXA',
    obrigatoria: true,
    opcoes: [
      { chave: 'ATE_5', rotulo: 'Até 5' },
      { chave: 'DE_6_A_20', rotulo: '6 a 20' },
      { chave: 'DE_21_A_50', rotulo: '21 a 50' },
      { chave: 'DE_51_A_200', rotulo: '51 a 200' },
      { chave: 'DE_201_A_500', rotulo: '201 a 500' },
      { chave: 'MAIS_DE_500', rotulo: 'Mais de 500' },
    ],
  },
  {
    chave: 'usuarios_sistema',
    rotulo: 'Usuários cadastrados no sistema',
    ajuda: 'Pessoas que terão login.',
    formato: 'NUMERO',
    obrigatoria: true,
  },
  {
    chave: 'usuarios_simultaneos',
    rotulo: 'Usuários simultâneos',
    ajuda: 'Quantas pessoas da equipe usam o sistema ao mesmo tempo no horário de maior movimento.',
    formato: 'NUMERO_OU_FAIXA',
    obrigatoria: true,
    opcoes: [
      { chave: 'ATE_10', rotulo: 'Até 10' },
      { chave: 'DE_11_A_50', rotulo: '11 a 50' },
      { chave: 'DE_51_A_200', rotulo: '51 a 200' },
      { chave: 'DE_201_A_1000', rotulo: '201 a 1.000' },
      { chave: 'MAIS_DE_1000', rotulo: 'Mais de 1.000' },
    ],
  },
  {
    chave: 'acessos_mensais',
    rotulo: 'Acessos mensais ao site',
    ajuda: 'Visitas ao site público de leilões.',
    formato: 'NUMERO_OU_FAIXA',
    obrigatoria: true,
    opcoes: [
      { chave: 'ATE_1_MIL', rotulo: 'Até 1 mil' },
      { chave: 'DE_1_A_10_MIL', rotulo: '1 mil a 10 mil' },
      { chave: 'DE_10_A_50_MIL', rotulo: '10 mil a 50 mil' },
      { chave: 'DE_50_A_200_MIL', rotulo: '50 mil a 200 mil' },
      { chave: 'MAIS_DE_200_MIL', rotulo: 'Mais de 200 mil' },
    ],
  },
  {
    chave: 'picos_simultaneos',
    rotulo: 'Picos de acessos simultâneos',
    ajuda: 'Quantas pessoas entram no site ao mesmo tempo no fechamento de um leilão disputado.',
    formato: 'NUMERO_OU_FAIXA',
    obrigatoria: true,
    opcoes: [
      { chave: 'ATE_50', rotulo: 'Até 50' },
      { chave: 'DE_51_A_200', rotulo: '51 a 200' },
      { chave: 'DE_201_A_1000', rotulo: '201 a 1.000' },
      { chave: 'DE_1001_A_5000', rotulo: '1.001 a 5.000' },
      { chave: 'MAIS_DE_5000', rotulo: 'Mais de 5.000' },
    ],
  },
  {
    chave: 'processos_mes',
    rotulo: 'Processos ou leilões por mês',
    ajuda: 'Quantos leilões a sua equipe conduz em um mês comum.',
    formato: 'NUMERO_OU_FAIXA',
    obrigatoria: true,
    opcoes: [
      { chave: 'ATE_5', rotulo: 'Até 5' },
      { chave: 'DE_6_A_20', rotulo: '6 a 20' },
      { chave: 'DE_21_A_50', rotulo: '21 a 50' },
      { chave: 'DE_51_A_200', rotulo: '51 a 200' },
      { chave: 'MAIS_DE_200', rotulo: 'Mais de 200' },
    ],
  },
  {
    chave: 'lotes_mes',
    rotulo: 'Lotes por mês',
    ajuda: 'Quantos lotes entram no catálogo em um mês comum.',
    formato: 'NUMERO_OU_FAIXA',
    obrigatoria: true,
    opcoes: [
      { chave: 'ATE_100', rotulo: 'Até 100' },
      { chave: 'DE_101_A_500', rotulo: '101 a 500' },
      { chave: 'DE_501_A_2_MIL', rotulo: '501 a 2 mil' },
      { chave: 'DE_2_A_10_MIL', rotulo: '2 mil a 10 mil' },
      { chave: 'MAIS_DE_10_MIL', rotulo: 'Mais de 10 mil' },
    ],
  },
  {
    chave: 'lances_mes',
    rotulo: 'Lances por mês',
    // Seção 4.5: "se disponível".
    ajuda: 'Responda se a sua operação acompanha esse número hoje.',
    formato: 'NUMERO_OU_FAIXA',
    obrigatoria: false,
    opcoes: [
      { chave: 'ATE_500', rotulo: 'Até 500' },
      { chave: 'DE_501_A_5_MIL', rotulo: '501 a 5 mil' },
      { chave: 'DE_5_A_50_MIL', rotulo: '5 mil a 50 mil' },
      { chave: 'MAIS_DE_50_MIL', rotulo: 'Mais de 50 mil' },
    ],
  },
  {
    chave: 'volume_arquivos',
    rotulo: 'Volume de arquivos',
    ajuda: 'Editais, fotos, vídeos e documentos somados.',
    formato: 'NUMERO_OU_FAIXA',
    obrigatoria: true,
    unidade: 'GB',
    opcoes: [
      { chave: 'ATE_10_GB', rotulo: 'Até 10 GB' },
      { chave: 'DE_10_A_100_GB', rotulo: '10 GB a 100 GB' },
      { chave: 'DE_100_A_500_GB', rotulo: '100 GB a 500 GB' },
      { chave: 'DE_500_GB_A_2_TB', rotulo: '500 GB a 2 TB' },
      { chave: 'MAIS_DE_2_TB', rotulo: 'Mais de 2 TB' },
    ],
  },
  {
    chave: 'unidades',
    rotulo: 'Unidades ou filiais',
    // Seção 4.5: "se aplicável".
    ajuda: 'Conte a matriz. Se a empresa tem um endereço só, informe 1.',
    formato: 'NUMERO',
    obrigatoria: false,
  },
  {
    chave: 'integracoes',
    rotulo: 'Integrações desejadas',
    ajuda: 'Marque o que precisa conversar com o sistema de leilões.',
    formato: 'SELECAO_MULTIPLA',
    obrigatoria: true,
    opcoes: [
      { chave: 'ERP', rotulo: 'ERP' },
      { chave: 'CRM', rotulo: 'CRM' },
      { chave: 'PORTAIS', rotulo: 'Portais de leilão' },
      { chave: 'EMAIL', rotulo: 'E-mail' },
      { chave: 'WHATSAPP', rotulo: 'WhatsApp' },
      { chave: 'API', rotulo: 'API para sistema próprio' },
      { chave: 'ASSINATURA', rotulo: 'Assinatura eletrônica' },
      { chave: 'PAGAMENTO', rotulo: 'Meios de pagamento' },
      { chave: OPCAO_NENHUMA, rotulo: 'Nenhuma integração por enquanto' },
      { chave: OPCAO_OUTRA, rotulo: 'Outra' },
    ],
    texto: {
      rotulo: 'Quais sistemas, se você já souber os nomes',
      exigidoPor: OPCAO_OUTRA,
      limite: 600,
    },
  },
  {
    chave: 'migracao_dados',
    rotulo: 'Migração de dados',
    ajuda: 'Dados de leilões anteriores que precisam entrar no sistema novo.',
    formato: 'SIM_NAO',
    obrigatoria: true,
    texto: {
      rotulo: 'Origem, volume e tipo dos dados',
      exigidoPor: OPCAO_SIM,
      limite: 800,
    },
  },
  {
    chave: 'modelo_operacao',
    rotulo: 'Modelo de operação',
    ajuda: 'Como a sua empresa opera hoje.',
    formato: 'SELECAO',
    obrigatoria: true,
    opcoes: [
      { chave: 'JUDICIAL', rotulo: 'Judicial' },
      { chave: 'EXTRAJUDICIAL', rotulo: 'Extrajudicial' },
      { chave: 'AMBOS', rotulo: 'Judicial e extrajudicial' },
    ],
  },
  {
    chave: 'necessidades_especiais',
    rotulo: 'Necessidades especiais',
    ajuda:
      'Picos sazonais, alta disponibilidade, relatórios próprios, qualquer exigência que valha registrar.',
    formato: 'TEXTO',
    obrigatoria: false,
    texto: { rotulo: 'Necessidades especiais', limite: LIMITE_TEXTO_LIVRE },
  },
];

export const CHAVES_PERGUNTA: readonly string[] = PERGUNTAS.map((p) => p.chave);

/** Perguntas que o questionário precisa ter respondidas para estar completo. */
export const PERGUNTAS_OBRIGATORIAS: readonly string[] = PERGUNTAS.filter(
  (p) => p.obrigatoria,
).map((p) => p.chave);

export function perguntaPor(chave: string): Pergunta | null {
  return PERGUNTAS.find((p) => p.chave === chave) ?? null;
}

export function ePerguntaConhecida(chave: string): boolean {
  return perguntaPor(chave) !== null;
}

/** Rótulo de uma opção, para a tela de revisão e para a ficha do Painel. */
export function rotuloDaOpcao(pergunta: Pergunta, chave: string): string | null {
  return pergunta.opcoes?.find((o) => o.chave === chave)?.rotulo ?? null;
}

export function eOpcaoValida(pergunta: Pergunta, chave: string): boolean {
  return rotuloDaOpcao(pergunta, chave) !== null;
}
