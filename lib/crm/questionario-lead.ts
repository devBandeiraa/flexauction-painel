/**
 * As respostas do questionário de dimensionamento, como o Painel as lê
 * (seção 6.2, item 2: "visualizar empresa, representante, documentos e
 * respostas do questionário").
 *
 * ---------------------------------------------------------------------------
 * Por que esta leitura existe, em vez de reusar a da Central
 * ---------------------------------------------------------------------------
 * `respostasDoCadastro` (lib/cadastro/questionario.ts) já lê a mesma tabela,
 * mas pelo `repositorio`, que impõe o filtro da organização da sessão. Ela
 * serve a Central, onde a empresa lê o próprio cadastro. O Painel atravessa
 * organizações por dever de ofício, então não pode usá-la — e emprestar a
 * proteção de quem chama foi exatamente a classe de defeito que a tarefa 3.16
 * encontrou três vezes (D-250, D-252).
 *
 * Então as guardas são declaradas aqui, não herdadas da página:
 *
 *  * `exigirEscopo(ctx, 'FLEX')`, porque `lead.ler` é permissão de área do
 *    backoffice mas o escopo é o que separa as duas portas;
 *  * `exigirPermissao(ctx, 'lead.ler')`, a mesma chave da fila e da ficha;
 *  * `organization_id = ?` no `WHERE`, com a organização que a **ficha** já
 *    confirmou ser a dona do lead — nunca um valor vindo da requisição.
 *
 * ---------------------------------------------------------------------------
 * O texto da resposta sai de uma função só
 * ---------------------------------------------------------------------------
 * `resumoDaResposta` já serve à revisão antes do envio e à trilha de
 * auditoria, e o cabeçalho dela diz que serve também à ficha do Painel. É ela
 * que é chamada aqui: três versões do mesmo texto divergem, e a equipe
 * comercial precisa ler exatamente o que a empresa viu ao responder.
 *
 * ---------------------------------------------------------------------------
 * Falta de resposta é dita, não desenhada como resposta vazia
 * ---------------------------------------------------------------------------
 * "Não sei informar" **é** resposta (seção 4.5) e tem coluna própria no banco.
 * Pergunta sem linha nenhuma é outra coisa. Uma linha com travessão no lugar
 * do valor confundiria as duas, então a pergunta não respondida não vira
 * linha: ela entra em `faltandoObrigatorias` e a tela a nomeia no rodapé.
 */
import type { Banco } from '../db/driver.ts';
import type { Contexto } from '../tenant/contexto.ts';
import { exigirEscopo, exigirPermissao } from '../auth/rbac.ts';
import { lerOpcoes, resumoDaResposta, type LinhaResposta } from '../cadastro/questionario.ts';
import { PERGUNTAS, perguntaPor, type Pergunta } from '../dominio/questionario.ts';

/** Uma pergunta respondida, pronta para a tela. */
export type RespostaNaFicha = {
  /** Chave da pergunta, como está em `lead_respostas_questionario.pergunta`. */
  chave: string;
  rotulo: string;
  /** Resposta em texto, pela mesma função da revisão e da auditoria. */
  resumo: string;
  /**
   * A empresa marcou "Não sei informar".
   *
   * Vai separado do resumo porque a tela o trata diferente: é resposta
   * legítima, e não falha de preenchimento, mas também não é um número em que
   * a proposta possa se apoiar. Quem dimensiona precisa ver a diferença sem
   * reler o texto.
   */
  naoSei: boolean;
  /** `true` quando a pergunta saiu do catálogo e só a resposta sobrou no banco. */
  foraDoCatalogo: boolean;
  respondidoEm: string;
  /** Igual a `respondidoEm` enquanto a empresa não tiver corrigido a resposta. */
  atualizadoEm: string;
  /**
   * A empresa voltou e mudou esta resposta depois de respondê-la.
   *
   * Derivado aqui, e não na tela, porque é comparação de duas colunas e a
   * tela não deveria saber que `respondidoEm` existe para isso. Importa para
   * quem dimensiona: número corrigido é número que a empresa reviu.
   */
  corrigida: boolean;
};

export type VisaoQuestionarioLead = {
  respostas: readonly RespostaNaFicha[];
  /**
   * Quantas das respostas são de pergunta que o catálogo ainda tem.
   *
   * É este o numerador de "X de 14", e não `respostas.length`: a lista também
   * carrega resposta de pergunta aposentada, e somá-la ao denominador do
   * catálogo produzia "16 de 14 perguntas respondidas" (achado 1 da revisão
   * da 3.20).
   */
  respondidasDoCatalogo: number;
  /**
   * Rótulos das perguntas obrigatórias sem resposta nenhuma.
   *
   * Rótulo, e não chave: é o que a tela mostra, e deixar a tela traduzir
   * `usuarios_simultaneos` seria guardar o catálogo em dois lugares.
   */
  faltandoObrigatorias: readonly string[];
  /** Quantas perguntas o catálogo tem hoje. É o denominador que a tela mostra. */
  totalDePerguntas: number;
  /** Nenhuma obrigatória em aberto. */
  completo: boolean;
  /** Quando a empresa mexeu no questionário pela última vez. `null` sem resposta. */
  ultimaAlteracaoEm: string | null;
};

/**
 * Monta a leitura do questionário de um interessado.
 *
 * `organizacao` e `leadId` vêm da ficha já conferida, como em
 * `visaoDaAnalise`: a travessia de organização é explícita, e não um efeito de
 * a função ter sido chamada do lugar certo.
 */
export function visaoDoQuestionario(
  db: Banco,
  ctx: Contexto,
  leadId: string,
  organizacao: string,
): VisaoQuestionarioLead {
  exigirEscopo(ctx, 'FLEX');
  exigirPermissao(ctx, 'lead.ler');

  // Argumento vazio **levanta**, não devolve lista vazia.
  //
  // Devolver `[]` faria a tela afirmar "a empresa ainda não respondeu nenhuma
  // das 14 perguntas" para um erro de chamada — mentira plausível, que é pior
  // que erro visível (achado 4 da revisão da 3.20). Os dois valores vêm da
  // ficha já conferida, então vazio aqui é defeito de programa e não entrada
  // do usuário; a página sabe tratar erro.
  if (typeof leadId !== 'string' || leadId === '') {
    throw new TypeError('visaoDoQuestionario: leadId vazio');
  }
  if (typeof organizacao !== 'string' || organizacao === '') {
    throw new TypeError('visaoDoQuestionario: organizacao vazia');
  }

  // Id e organização sempre por `?`. Organização no `WHERE` mesmo com a
  // função já escopada: a tabela é multiempresa, e consulta crua sem o filtro
  // é o hábito que a próxima leitura copia (achado 2 da revisão da 3.16).
  const linhas = db.query<LinhaResposta>(
    `SELECT id, pergunta, nao_sei, valor_numero, valor_faixa, valor_booleano,
            valor_opcoes, valor_texto, respondido_em, atualizado_em
       FROM lead_respostas_questionario
      WHERE lead_id = ? AND organization_id = ?`,
    [leadId, organizacao],
  );

  const porChave = new Map<string, LinhaResposta>();
  for (const linha of linhas) porChave.set(linha.pergunta, linha);

  const respostas: RespostaNaFicha[] = [];
  const faltandoObrigatorias: string[] = [];

  // Ordem do catálogo, não a do banco: a equipe lê o questionário na mesma
  // sequência em que a empresa o respondeu, e `ORDER BY` por chave daria uma
  // ordem alfabética que não significa nada.
  for (const pergunta of PERGUNTAS) {
    const linha = porChave.get(pergunta.chave);
    // Linha sem nenhum valor legível conta como **não respondida**, e não como
    // resposta cujo texto é "Sem resposta". `validarResposta` não deixa passar
    // uma dessas, mas o CHECK da migração 006 deixa (`valor_opcoes = '[]'`
    // satisfaz "alguma coluna não nula"), e mostrá-la como resposta é a
    // confusão que este módulo existe para não cometer (achado 3 da revisão).
    if (!linha || !temValorLegivel(linha)) {
      if (pergunta.obrigatoria) faltandoObrigatorias.push(pergunta.rotulo);
      continue;
    }
    respostas.push(aResposta(pergunta, linha, false));
  }

  // Resposta de pergunta que saiu do catálogo continua no banco, e esconder não
  // ajuda ninguém a entender o que a empresa respondeu. Mesma decisão de
  // `revisarQuestionario`. Ordenada pela chave porque a ordem do banco não é
  // estável e a tela não pode mudar de ordem entre dois carregamentos.
  const respondidasDoCatalogo = respostas.length;

  const avulsas = [...porChave.keys()].filter((chave) => perguntaPor(chave) === null).sort();
  for (const chave of avulsas) {
    const linha = porChave.get(chave) as LinhaResposta;
    if (!temValorLegivel(linha)) continue;
    respostas.push(aResposta(perguntaAvulsa(chave), linha, true));
  }

  const ultimaAlteracaoEm = respostas.reduce<string | null>(
    (maior, r) => (maior === null || r.atualizadoEm > maior ? r.atualizadoEm : maior),
    null,
  );

  return {
    respostas,
    respondidasDoCatalogo,
    faltandoObrigatorias,
    totalDePerguntas: PERGUNTAS.length,
    completo: faltandoObrigatorias.length === 0,
    ultimaAlteracaoEm,
  };
}

/**
 * Linha do banco → objeto plano.
 *
 * Objeto novo campo a campo, como em toda a ficha: `node:sqlite` devolve linha
 * com protótipo `null`, e o React recusa esse objeto na fronteira entre
 * componente de servidor e de cliente.
 */
function aResposta(
  pergunta: Pergunta,
  linha: LinhaResposta,
  foraDoCatalogo: boolean,
): RespostaNaFicha {
  return {
    chave: pergunta.chave,
    rotulo: pergunta.rotulo,
    resumo: resumoDaResposta(pergunta, linha),
    naoSei: linha.nao_sei === 1,
    foraDoCatalogo,
    respondidoEm: linha.respondido_em,
    atualizadoEm: linha.atualizado_em,
    corrigida: linha.atualizado_em > linha.respondido_em,
  };
}

/**
 * A linha guarda alguma coisa que dê para mostrar?
 *
 * O CHECK da migração 006 exige que **alguma** coluna não seja nula, e
 * `valor_opcoes = '[]'` satisfaz isso sem dizer nada. `resumoDaResposta`
 * devolveria a string "Sem resposta" para esse caso, e uma linha dizendo
 * "Sem resposta" é indistinguível, para quem lê, de uma resposta de verdade.
 */
function temValorLegivel(linha: LinhaResposta): boolean {
  if (linha.nao_sei === 1) return true;
  return (
    linha.valor_numero !== null ||
    linha.valor_faixa !== null ||
    linha.valor_booleano !== null ||
    linha.valor_texto !== null ||
    lerOpcoes(linha.valor_opcoes).length > 0
  );
}

/**
 * Pergunta sintética para a resposta cuja pergunta saiu do catálogo.
 *
 * `TEXTO` e rótulo igual à chave, como `revisarQuestionario` faz: sem o
 * catálogo não há rótulo nem lista de opções, e `resumoDaResposta` ainda
 * consegue mostrar o valor cru que está gravado.
 */
function perguntaAvulsa(chave: string): Pergunta {
  return { chave, rotulo: chave, ajuda: '', formato: 'TEXTO', obrigatoria: false };
}
