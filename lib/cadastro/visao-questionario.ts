/**
 * O que a tela do questionário mostra (seção 4.5, tarefa 2.20).
 *
 * O catálogo das 14 perguntas é de `lib/dominio/questionario.ts` e a validação
 * é de `lib/cadastro/questionario.ts`. O que mora aqui é só a **apresentação**:
 * em que ordem as perguntas aparecem, em que bloco cada uma cai, qual valor
 * volta para cada campo e quanto falta. A tela desenha o que este módulo
 * monta, como na tela de documentos.
 *
 * Três escolhas que vale explicar:
 *
 *  * **as 14 perguntas vêm em quatro blocos curtos.** Quatorze perguntas numa
 *    página só é um paredão: a pessoa não sabe quanto falta e perde tudo se
 *    fechar a aba no meio. Em bloco de duas a quatro perguntas, cada "salvar e
 *    continuar" grava o que já foi respondido (a gravação parcial que
 *    `salvarQuestionario` promete) e o fim fica à vista;
 *  * **o bloco é agrupamento por assunto, não um quarto do catálogo.** Quem
 *    responde "acessos mensais" já está pensando no site público, e a pergunta
 *    seguinte na mesma tela é "picos de acesso". Dividir por contagem
 *    espalharia o mesmo assunto em dois blocos;
 *  * **estado de resposta é derivado do dado.** "Respondida" quer dizer que
 *    existe linha em `lead_respostas_questionario` — inclusive quando a linha
 *    diz "não sei informar", que é resposta, e não ausência de resposta.
 *    Nenhum segundo estado é guardado em paralelo.
 */
import type { Banco } from '../db/driver.ts';
import type { Contexto } from '../tenant/contexto.ts';
import { CHAVES_PERGUNTA, PERGUNTAS, perguntaPor, type Pergunta } from '../dominio/questionario.ts';
import {
  lerOpcoes,
  obrigatoriasFaltando,
  questionarioCompleto,
  respostasDoCadastro,
  resumoDaResposta,
  type LinhaResposta,
} from './questionario.ts';
import { cadastroAberto } from './dados-empresa.ts';

export type ChaveBloco = 'equipe' | 'audiencia' | 'operacao' | 'sistemas';

export type Bloco = {
  chave: ChaveBloco;
  rotulo: string;
  /** Uma linha dizendo para que serve o bloco. */
  apoio: string;
  /** Chaves de pergunta, na ordem em que aparecem na tela. */
  perguntas: readonly string[];
};

export const BLOCOS: readonly Bloco[] = [
  {
    chave: 'equipe',
    rotulo: 'Equipe e usuários',
    apoio: 'Quantas pessoas trabalham na empresa e quantas vão usar o sistema.',
    perguntas: ['funcionarios', 'usuarios_sistema', 'usuarios_simultaneos', 'unidades'],
  },
  {
    chave: 'audiencia',
    rotulo: 'Público do site',
    apoio: 'O movimento do site público de leilões, que é o que dimensiona a capacidade.',
    perguntas: ['acessos_mensais', 'picos_simultaneos'],
  },
  {
    chave: 'operacao',
    rotulo: 'Volume de operação',
    apoio: 'Quanto a sua equipe conduz em um mês comum.',
    perguntas: ['processos_mes', 'lotes_mes', 'lances_mes', 'volume_arquivos'],
  },
  {
    chave: 'sistemas',
    rotulo: 'Sistemas e particularidades',
    apoio: 'Com o que o sistema precisa conversar e o que a sua operação tem de próprio.',
    perguntas: ['integracoes', 'migracao_dados', 'modelo_operacao', 'necessidades_especiais'],
  },
];

/** Valores que voltam para os campos de uma pergunta. Tudo texto, como no `<form>`. */
export type ValoresPergunta = {
  naoSei: boolean;
  numero: string;
  /** Faixa ou seleção única. */
  opcao: string;
  /** Seleção múltipla. */
  opcoes: readonly string[];
  /** `SIM`, `NAO` ou vazio. */
  simNao: string;
  texto: string;
};

const SEM_VALOR: ValoresPergunta = {
  naoSei: false,
  numero: '',
  opcao: '',
  opcoes: [],
  simNao: '',
  texto: '',
};

/**
 * A resposta gravada, de volta no formato dos campos.
 *
 * O número volta sem separador de milhar de propósito: ele volta para dentro
 * de um campo que a pessoa vai editar, e "1.200" com o cursor no meio vira
 * dígito perdido na próxima digitação. O separador é bem-vindo no resumo, que
 * é texto para ler.
 */
export function valoresDaResposta(linha: LinhaResposta | undefined): ValoresPergunta {
  if (!linha) return { ...SEM_VALOR };
  return {
    naoSei: linha.nao_sei === 1,
    numero: linha.valor_numero === null ? '' : String(linha.valor_numero),
    opcao: linha.valor_faixa ?? '',
    opcoes: lerOpcoes(linha.valor_opcoes),
    simNao: linha.valor_booleano === null ? '' : linha.valor_booleano === 1 ? 'SIM' : 'NAO',
    texto: linha.valor_texto ?? '',
  };
}

export type PerguntaNaTela = {
  pergunta: Pergunta;
  valores: ValoresPergunta;
  respondida: boolean;
  /** A resposta gravada em uma linha de texto, ou `null` quando não há resposta. */
  resumo: string | null;
};

export type ResumoBloco = {
  chave: ChaveBloco;
  rotulo: string;
  /** Quantas perguntas do bloco já têm resposta. */
  respondidas: number;
  total: number;
  /** Quantas obrigatórias do bloco ainda faltam. */
  faltando: number;
  /**
   * As perguntas do bloco com o que foi respondido. Serve à leitura do
   * cadastro já enviado, que mostra as 14 de uma vez: sem formulário não há
   * botão para trocar de parte, e uma parte por vez viraria beco sem saída.
   */
  perguntas: readonly PerguntaNaTela[];
};

export type PerguntaFaltando = { chave: string; rotulo: string; bloco: ChaveBloco };

export type VisaoQuestionario = {
  /** Cadastro já enviado: o questionário fica em leitura (seção 4.6). */
  cadastroEnviado: boolean;
  /** Todas as obrigatórias respondidas. */
  completo: boolean;
  respondidas: number;
  total: number;
  /** Obrigatórias que ainda faltam, na ordem do catálogo. */
  faltando: readonly PerguntaFaltando[];
  /** O bloco aberto agora. */
  bloco: {
    chave: ChaveBloco;
    rotulo: string;
    apoio: string;
    /** Posição do bloco, de 1 a `totalBlocos`. */
    indice: number;
    perguntas: readonly PerguntaNaTela[];
  };
  totalBlocos: number;
  anterior: { chave: ChaveBloco; rotulo: string } | null;
  proximo: { chave: ChaveBloco; rotulo: string } | null;
  /** Trilha dos quatro blocos, para a tela dizer quanto falta. */
  blocos: readonly ResumoBloco[];
};

export function blocoPor(chave: string): Bloco | null {
  return BLOCOS.find((bloco) => bloco.chave === chave) ?? null;
}

/** Perguntas de um bloco, já resolvidas no catálogo. */
export function perguntasDoBloco(bloco: Bloco): readonly Pergunta[] {
  return bloco.perguntas
    .map((chave) => perguntaPor(chave))
    .filter((pergunta): pergunta is Pergunta => pergunta !== null);
}

/**
 * Qual bloco abrir.
 *
 * O valor pedido vem da URL, então é conferido contra a lista fechada: bloco
 * inventado não abre tela em branco, cai no bloco que a pessoa precisa
 * responder. Sem pedido, abre o primeiro bloco com obrigatória faltando — que
 * em cadastro novo é o primeiro de todos e, em cadastro retomado, é onde a
 * pessoa parou. Com tudo respondido, abre o primeiro: é o começo da revisão.
 */
export function blocoEscolhido(
  pedido: string | undefined,
  respostas: Record<string, LinhaResposta>,
): Bloco {
  const pedida = pedido ? blocoPor(pedido) : null;
  if (pedida) return pedida;
  const faltando = new Set(obrigatoriasFaltando(respostas));
  const primeiro = BLOCOS.find((bloco) => bloco.perguntas.some((chave) => faltando.has(chave)));
  return primeiro ?? (BLOCOS[0] as Bloco);
}

function perguntasNaTela(
  bloco: Bloco,
  respostas: Record<string, LinhaResposta>,
): PerguntaNaTela[] {
  return perguntasDoBloco(bloco).map((pergunta) => {
    const linha = respostas[pergunta.chave];
    return {
      pergunta,
      valores: valoresDaResposta(linha),
      respondida: linha !== undefined,
      resumo: linha ? resumoDaResposta(pergunta, linha) : null,
    };
  });
}

function resumoDoBloco(bloco: Bloco, respostas: Record<string, LinhaResposta>): ResumoBloco {
  const perguntas = perguntasDoBloco(bloco);
  return {
    chave: bloco.chave,
    rotulo: bloco.rotulo,
    respondidas: perguntas.filter((pergunta) => respostas[pergunta.chave] !== undefined).length,
    total: perguntas.length,
    faltando: perguntas.filter(
      (pergunta) => pergunta.obrigatoria && respostas[pergunta.chave] === undefined,
    ).length,
    perguntas: perguntasNaTela(bloco, respostas),
  };
}

function blocoDaPergunta(chave: string): ChaveBloco {
  return BLOCOS.find((bloco) => bloco.perguntas.includes(chave))?.chave ?? 'equipe';
}

/**
 * Monta a visão a partir das respostas já lidas. Pura: é esta função que o
 * teste exercita, sem banco e sem sessão.
 */
export function visaoDasRespostas(
  respostas: Record<string, LinhaResposta>,
  situacao: { cadastroEnviado: boolean },
  blocoPedido?: string,
): VisaoQuestionario {
  const bloco = blocoEscolhido(blocoPedido, respostas);
  const indice = BLOCOS.findIndex((candidato) => candidato.chave === bloco.chave);
  const anterior = indice > 0 ? BLOCOS[indice - 1] : undefined;
  const proximo = indice < BLOCOS.length - 1 ? BLOCOS[indice + 1] : undefined;

  const naTela = perguntasNaTela(bloco, respostas);

  return {
    cadastroEnviado: situacao.cadastroEnviado,
    completo: questionarioCompleto(respostas),
    respondidas: CHAVES_PERGUNTA.filter((chave) => respostas[chave] !== undefined).length,
    total: PERGUNTAS.length,
    faltando: obrigatoriasFaltando(respostas).map((chave) => ({
      chave,
      rotulo: perguntaPor(chave)?.rotulo ?? chave,
      bloco: blocoDaPergunta(chave),
    })),
    bloco: {
      chave: bloco.chave,
      rotulo: bloco.rotulo,
      apoio: bloco.apoio,
      indice: indice + 1,
      perguntas: naTela,
    },
    totalBlocos: BLOCOS.length,
    anterior: anterior ? { chave: anterior.chave, rotulo: anterior.rotulo } : null,
    proximo: proximo ? { chave: proximo.chave, rotulo: proximo.rotulo } : null,
    blocos: BLOCOS.map((candidato) => resumoDoBloco(candidato, respostas)),
  };
}

/** A visão do cadastro aberto da organização da sessão. */
export function visaoDoQuestionario(
  db: Banco,
  ctx: Contexto,
  blocoPedido?: string,
): VisaoQuestionario | null {
  const lead = cadastroAberto(db, ctx);
  if (!lead) return null;
  const respostas = respostasDoCadastro(db, ctx, lead.id);
  return visaoDasRespostas(respostas, { cadastroEnviado: lead.status !== 'RASCUNHO' }, blocoPedido);
}

/** O questionário do cadastro aberto está completo? É o que a trilha de passos pede. */
export function questionarioDoCadastroCompleto(db: Banco, ctx: Contexto): boolean {
  const lead = cadastroAberto(db, ctx);
  if (!lead) return false;
  return questionarioCompleto(respostasDoCadastro(db, ctx, lead.id));
}
