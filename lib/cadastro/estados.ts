/**
 * Estado que as telas do cadastro recebem de volta das Server Actions.
 *
 * Mora num módulo **sem nenhum import**, pelo mesmo motivo de
 * `lib/auth/estados.ts`: é o único pedaço que atravessa a fronteira
 * servidor/cliente. O componente de formulário é `'use client'` e não pode
 * importar módulo que puxe `next/headers` ou o banco.
 */

/** Passo 1: conta do representante e abertura do cadastro. */
export type EstadoConta = {
  /** Mensagem geral do formulário. */
  erro?: string;
  /** Mensagem por campo. */
  campos?: Record<string, string>;
  /** O que foi digitado, devolvido para a pessoa não redigitar tudo. */
  valores?: Record<string, string>;
  /** Muda a cada resposta: é o que faz o leitor de tela reanunciar o erro. */
  tentativa?: number;
};

export const ESTADO_CONTA_INICIAL: EstadoConta = {};

/** Passo 2: dados da empresa (seção 4.3). */
export type EstadoEmpresa = {
  /** `true` quando os dados foram gravados. */
  salvo?: boolean;
  /** Quais campos mudaram na última gravação. Serve à confirmação na tela. */
  alterados?: number;
  erro?: string;
  campos?: Record<string, string>;
  valores?: Record<string, string>;
  /**
   * `true` quando o cadastro deixou de ser editável entre o render e o envio
   * (foi enviado em outra aba, por exemplo). A tela esconde o formulário:
   * insistir nele não tem como dar certo.
   */
  bloqueado?: boolean;
  /**
   * `true` quando o que estava digitado foi guardado como rascunho, sem passar
   * pela validação (seção 4.1). É estado diferente de `salvo`: salvo quer dizer
   * "está no cadastro"; isto quer dizer "está guardado para você continuar".
   */
  rascunhoSalvo?: boolean;
  /** `true` quando o formulário estava em branco e não havia rascunho a guardar. */
  rascunhoVazio?: boolean;
  /** `true` quando o rascunho foi descartado e a tela volta aos valores gravados. */
  descartado?: boolean;
  tentativa?: number;
};

export const ESTADO_EMPRESA_INICIAL: EstadoEmpresa = {};

/** Passo 3: documentos (seção 4.4). Uma resposta por arquivo enviado. */
export type EstadoDocumentos = {
  /** Chave do tipo de documento a que esta resposta se refere. */
  chaveTipo?: string;
  /** Nome do arquivo aceito e o número da versão que ele passou a ser. */
  enviado?: { nome: string; numero: number };
  /** Mensagem geral da resposta: formato, tamanho, varredura, permissão. */
  erro?: string;
  /** Mensagem do campo de nome, nos tipos que aceitam vários documentos. */
  erroTitulo?: string;
  /** O que foi digitado no nome, devolvido para a pessoa não redigitar. */
  titulo?: string;
  tentativa?: number;
};

export const ESTADO_DOCUMENTOS_INICIAL: EstadoDocumentos = {};

/**
 * Mensagem de quando a requisição do envio não chega ao servidor.
 *
 * Mora aqui, e não solta dentro do componente, porque o texto é a única coisa
 * que a pessoa recebe de uma falha que o servidor nunca vê: ele não registra
 * nada, e não há resposta de ação para contar a história.
 *
 * O que foi medido no navegador (tarefa 2.21): o gatilho é o comprimento do
 * caminho do arquivo, e não o do nome. O mesmo nome de 176 caracteres passa em
 * caminho de 258 e falha em caminho de 278; um nome de 9 caracteres falha igual
 * quando o caminho tem 280. A falha aparece como erro de rede no transporte, e
 * o servidor não registra requisição nenhuma. A fronteira de 260 caracteres
 * coincide com o MAX_PATH do Windows, o que torna "o navegador não conseguiu
 * abrir o arquivo" a explicação provável — mas isso é inferência, não medição:
 * o erro que o Chromium reporta é de negociação de protocolo, que não casa com
 * leitura de arquivo local. Por isso a mensagem fala da pasta, que é o que
 * reproduz, e não do mecanismo. Conexão caindo no meio de um arquivo grande dá
 * nesta mesma tela, então o texto cobre as duas causas e diz o que fazer em
 * cada uma.
 */
export const MENSAGEM_ENVIO_SEM_RESPOSTA =
  'O envio não chegou ao servidor. Costuma ser a conexão caindo no meio do envio, ou a pasta ' +
  'onde o arquivo está: com caminho muito longo, o navegador não consegue abrir o arquivo. ' +
  'Copie o arquivo para uma pasta mais curta, como a área de trabalho, e tente de novo.';

/** Passo 4: questionário de dimensionamento (seção 4.5). Uma resposta por bloco salvo. */
export type EstadoQuestionario = {
  /** `true` quando as respostas do bloco foram gravadas. */
  salvo?: boolean;
  /** Quantas respostas mudaram nesta gravação. Serve à confirmação na tela. */
  alteradas?: number;
  /** `true` quando todas as perguntas obrigatórias já têm resposta. */
  completo?: boolean;
  /**
   * Bloco que a tela deve abrir depois desta resposta. Vem do botão que a
   * pessoa apertou: o servidor só o devolve quando a gravação passou, para o
   * avanço nunca pular por cima de uma correção pendente.
   */
  destino?: string;
  /** Mensagem geral: sessão, CSRF, limite, cadastro já enviado. */
  erro?: string;
  /** Mensagem por campo, na chave da pergunta (e `<chave>_texto` no complemento). */
  campos?: Record<string, string>;
  /**
   * `true` quando o cadastro deixou de ser editável entre o render e o envio.
   * A tela troca o formulário pelas respostas em leitura.
   */
  bloqueado?: boolean;
  /** Muda a cada resposta: é o que faz o leitor de tela reanunciar o aviso. */
  tentativa?: number;
};

export const ESTADO_QUESTIONARIO_INICIAL: EstadoQuestionario = {};

/**
 * Passo 5: revisão e envio (seção 4.6).
 *
 * Não existe campo de erro por campo aqui: a tela de revisão não tem campo. O
 * que pode dar errado é de outra natureza — a sessão, o CSRF, o cadastro ter
 * sido enviado em outra aba, ou faltar alguma coisa que mudou de estado entre o
 * desenho da página e o clique. Por isso `pendencias` volta com rota: o aviso
 * precisa oferecer o caminho de volta, não só a notícia.
 */
export type EstadoEnvio = {
  /** Mensagem geral: sessão, CSRF, limite, cadastro já enviado. */
  erro?: string;
  /**
   * O que impediu o envio, recalculado no servidor no momento do clique. Cada
   * item traz a rota do passo que o resolve.
   */
  pendencias?: { chave: string; descricao: string; rota: string }[];
  /** Protocolo do cadastro que já havia sido enviado, quando o clique é repetido. */
  protocolo?: string;
  /** Muda a cada resposta: é o que faz o leitor de tela reanunciar o aviso. */
  tentativa?: number;
};

export const ESTADO_ENVIO_INICIAL: EstadoEnvio = {};

/**
 * Resposta do interessado a um pedido de complementação (seção 4.6).
 *
 * Uma resposta por pedido: a tela tem vários na lista, e o estado precisa dizer
 * de qual deles ele fala — senão o aviso de erro de um aparece embaixo do
 * outro. Daí o `pendenciaId`.
 */
export type EstadoResposta = {
  /** Pedido a que esta resposta se refere. */
  pendenciaId?: string;
  /** `true` quando a resposta foi registrada. */
  respondido?: boolean;
  /** Mensagem geral: sessão, CSRF, limite, pedido já encerrado. */
  erro?: string;
  /** Muda a cada resposta: é o que faz o leitor de tela reanunciar o aviso. */
  tentativa?: number;
};

export const ESTADO_RESPOSTA_INICIAL: EstadoResposta = {};
