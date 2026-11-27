/**
 * Questionário de dimensionamento: validação e gravação (seção 4.5, tarefa 2.13).
 *
 * É o terceiro passo do cadastro público. O catálogo das perguntas está em
 * `lib/dominio/questionario.ts`; aqui ficam a validação do servidor, a
 * gravação em `lead_respostas_questionario` e a trilha de auditoria.
 *
 * As mesmas três regras do passo da empresa valem aqui:
 *
 *  1. **a validação é do servidor.** A tela repete parte das regras para
 *     responder rápido, nunca para substituir `validarQuestionario`;
 *  2. **o tenant vem da sessão.** Nenhum id de lead vindo da requisição
 *     escolhe o que será gravado: o cadastro é o da organização da sessão;
 *  3. **só se edita cadastro não enviado.** Depois do envio, mudança de
 *     resposta é assunto da equipe comercial, com trilha própria.
 *
 * Duas decisões próprias deste passo:
 *
 * **Gravação parcial.** O questionário é longo, e quem responde seis perguntas
 * e fecha o navegador não pode perder as seis. Cada chamada grava só as
 * perguntas que vierem respondidas; pergunta ausente da entrada fica como
 * estava. O que a pessoa digitou e ainda não enviou continua sendo assunto de
 * `cadastro_rascunhos` (tarefa 2.8).
 *
 * **Resposta não se apaga, se troca.** Mandar uma resposta em branco não
 * remove a que já está gravada, porque o formulário completo chega com as
 * perguntas ainda não respondidas em branco, e um envio parcial apagaria o que
 * já havia. Para mudar de ideia existe outra resposta, e para dizer que não
 * sabe existe "Não sei informar" em todas as perguntas.
 */
import type { Banco } from '../db/driver.ts';
import { novoId } from '../dominio/id.ts';
import { repositorio } from '../db/repositorio.ts';
import { orgIdObrigatorio, type Contexto } from '../tenant/contexto.ts';
import { registrarEvento, type Origem, type Ator } from '../auditoria.ts';
import {
  LIMITE_NUMERO,
  OPCAO_NAO,
  OPCAO_NENHUMA,
  OPCAO_SIM,
  PERGUNTAS,
  PERGUNTAS_OBRIGATORIAS,
  eOpcaoValida,
  perguntaPor,
  rotuloDaOpcao,
  type Pergunta,
} from '../dominio/questionario.ts';
import { cadastroAberto } from './dados-empresa.ts';
import { exigirLeituraDeCadastro, podeEditarCadastro } from './guardas.ts';

export const ACAO_QUESTIONARIO = {
  salvo: 'cadastro.questionario.salvo',
  recusado: 'cadastro.questionario.recusado',
} as const;

/** O que a tela manda por pergunta. Tudo texto, porque é o que um `<form>` dá. */
export type RespostaEntrada = {
  naoSei?: boolean;
  /** Campo numérico. */
  numero?: string;
  /** Faixa ou seleção única: a chave da opção escolhida. */
  opcao?: string;
  /** Seleção múltipla: as chaves marcadas. */
  opcoes?: readonly string[];
  /** Pergunta de sim ou não: `SIM` ou `NAO`. */
  simNao?: string;
  /** Texto livre, descrição ou complemento. */
  texto?: string;
};

/** Entrada do passo: uma chave de pergunta para cada resposta enviada. */
export type EntradaQuestionario = Record<string, RespostaEntrada>;

export type ErrosQuestionario = Record<string, string>;

/** Valores normalizados, nas colunas em que serão gravados. */
export type ValorResposta = {
  nao_sei: 0 | 1;
  valor_numero: number | null;
  valor_faixa: string | null;
  valor_booleano: 0 | 1 | null;
  valor_opcoes: string | null;
  valor_texto: string | null;
};

export type LinhaResposta = ValorResposta & {
  id: string;
  pergunta: string;
  respondido_em: string;
  atualizado_em: string;
};

const VAZIO: ValorResposta = {
  nao_sei: 0,
  valor_numero: null,
  valor_faixa: null,
  valor_booleano: null,
  valor_opcoes: null,
  valor_texto: null,
};

/** Sufixo da chave de erro do campo de texto que acompanha uma pergunta. */
export const SUFIXO_ERRO_TEXTO = '_texto';

function limpar(valor: unknown): string {
  return typeof valor === 'string' ? valor.trim().replace(/\s+/g, ' ') : '';
}

/** Texto de parágrafo: preserva quebra de linha, corta espaço de sobra. */
function limparTexto(valor: unknown): string {
  return typeof valor === 'string'
    ? valor.replace(/[ \t]+/g, ' ').replace(/\r\n?/g, '\n').replace(/\n{3,}/g, '\n\n').trim()
    : '';
}

function opcoesLimpas(valor: readonly string[] | undefined): string[] {
  if (!valor) return [];
  const vistas = new Set<string>();
  for (const bruto of valor) {
    const chave = limpar(bruto);
    if (chave !== '') vistas.add(chave);
  }
  return [...vistas];
}

/** A entrada desta pergunta tem alguma coisa dentro? */
function entradaPreenchida(entrada: RespostaEntrada): boolean {
  return (
    entrada.naoSei === true ||
    limpar(entrada.numero) !== '' ||
    limpar(entrada.opcao) !== '' ||
    opcoesLimpas(entrada.opcoes).length > 0 ||
    limpar(entrada.simNao) !== '' ||
    limparTexto(entrada.texto) !== ''
  );
}

function analisarNumero(bruto: string): { ok: true; valor: number } | { ok: false; erro: string } {
  // Separador de milhar é hábito de quem digita número grande, e ponto ou
  // vírgula aqui não significam decimal: quantidade de lote não é fracionada.
  const digitos = bruto.replace(/[.\s]/g, '');
  if (!/^\d+$/.test(digitos)) return { ok: false, erro: 'Informe apenas números.' };
  const valor = Number(digitos);
  if (!Number.isSafeInteger(valor)) return { ok: false, erro: 'Esse número é grande demais.' };
  if (valor > LIMITE_NUMERO) {
    return { ok: false, erro: 'Confira o número: parece ter um dígito a mais.' };
  }
  return { ok: true, valor };
}

/**
 * Valida uma resposta e devolve os valores prontos para gravar. Pura: não toca
 * o banco.
 *
 * Os erros vêm por chave de campo, para a tela marcar o campo certo: a chave da
 * pergunta e, quando houver campo de texto, a chave com o sufixo `_texto`.
 */
export function validarResposta(
  pergunta: Pergunta,
  entrada: RespostaEntrada,
): { erros: ErrosQuestionario; valor: ValorResposta | null } {
  const erros: ErrosQuestionario = {};
  const chaveTexto = `${pergunta.chave}${SUFIXO_ERRO_TEXTO}`;
  const numero = limpar(entrada.numero);
  const opcao = limpar(entrada.opcao);
  const opcoes = opcoesLimpas(entrada.opcoes);
  const simNao = limpar(entrada.simNao).toUpperCase();
  const texto = limparTexto(entrada.texto);

  if (!entradaPreenchida(entrada)) return { erros, valor: null };

  // "Não sei informar" é exclusivo, e o CHECK do banco também cobra isso. Em
  // vez de descartar em silêncio o que a pessoa escreveu, o passo volta com o
  // aviso: o valor digitado continua na tela.
  if (entrada.naoSei === true) {
    if (numero !== '' || opcao !== '' || opcoes.length > 0 || simNao !== '' || texto !== '') {
      erros[pergunta.chave] =
        'Escolha uma coisa só: informe a resposta ou marque "Não sei informar".';
      return { erros, valor: null };
    }
    return { erros, valor: { ...VAZIO, nao_sei: 1 } };
  }

  const valor: ValorResposta = { ...VAZIO };

  switch (pergunta.formato) {
    case 'NUMERO': {
      const analise = analisarNumero(numero);
      if (!analise.ok) erros[pergunta.chave] = analise.erro;
      else valor.valor_numero = analise.valor;
      break;
    }

    case 'NUMERO_OU_FAIXA': {
      if (numero !== '' && opcao !== '') {
        erros[pergunta.chave] = 'Informe o número ou escolha uma faixa, não os dois.';
        break;
      }
      if (numero !== '') {
        const analise = analisarNumero(numero);
        if (!analise.ok) erros[pergunta.chave] = analise.erro;
        else valor.valor_numero = analise.valor;
        break;
      }
      if (!eOpcaoValida(pergunta, opcao)) {
        erros[pergunta.chave] = 'Escolha uma das faixas da lista.';
        break;
      }
      valor.valor_faixa = opcao;
      break;
    }

    case 'SELECAO': {
      if (!eOpcaoValida(pergunta, opcao)) {
        erros[pergunta.chave] = 'Escolha uma das opções da lista.';
        break;
      }
      valor.valor_faixa = opcao;
      break;
    }

    case 'SELECAO_MULTIPLA': {
      const desconhecida = opcoes.find((chave) => !eOpcaoValida(pergunta, chave));
      if (desconhecida !== undefined) {
        erros[pergunta.chave] = 'Marque apenas opções da lista.';
        break;
      }
      if (opcoes.length === 0) {
        erros[pergunta.chave] = 'Marque ao menos uma opção.';
        break;
      }
      if (opcoes.includes(OPCAO_NENHUMA) && opcoes.length > 1) {
        erros[pergunta.chave] =
          'Você marcou "nenhuma integração" junto com outras. Deixe só uma das duas respostas.';
        break;
      }
      // Ordem do catálogo, para o JSON gravado não depender da ordem em que a
      // pessoa clicou: duas respostas iguais precisam comparar iguais na
      // trilha de auditoria.
      const ordenadas = (pergunta.opcoes ?? [])
        .map((o) => o.chave)
        .filter((chave) => opcoes.includes(chave));
      valor.valor_opcoes = JSON.stringify(ordenadas);
      break;
    }

    case 'SIM_NAO': {
      if (simNao !== OPCAO_SIM && simNao !== OPCAO_NAO) {
        erros[pergunta.chave] = 'Responda sim ou não.';
        break;
      }
      valor.valor_booleano = simNao === OPCAO_SIM ? 1 : 0;
      break;
    }

    case 'TEXTO': {
      if (texto === '') erros[pergunta.chave] = 'Escreva a sua resposta ou deixe a pergunta vazia.';
      break;
    }
  }

  const campoTexto = pergunta.texto;
  if (campoTexto && texto !== '') {
    if (texto.length > campoTexto.limite) {
      erros[pergunta.formato === 'TEXTO' ? pergunta.chave : chaveTexto] =
        `Use até ${campoTexto.limite} caracteres.`;
    } else {
      valor.valor_texto = texto;
    }
  }

  // O texto exigido por uma opção específica só é cobrado quando a opção veio,
  // e só quando o resto da resposta passou: dois avisos para a mesma pergunta
  // mandam a pessoa consertar o que já estava certo.
  if (campoTexto?.exigidoPor !== undefined && erros[pergunta.chave] === undefined) {
    const exige =
      pergunta.formato === 'SIM_NAO'
        ? campoTexto.exigidoPor === OPCAO_SIM && valor.valor_booleano === 1
        : opcoes.includes(campoTexto.exigidoPor);
    if (exige && valor.valor_texto === null && erros[chaveTexto] === undefined) {
      erros[chaveTexto] = `Descreva: ${campoTexto.rotulo.toLowerCase()}.`;
    }
  }

  if (Object.keys(erros).length > 0) return { erros, valor: null };
  return { erros, valor };
}

/**
 * Valida a entrada inteira do passo.
 *
 * Pergunta fora do catálogo é ignorada, e nada é gravado por ela: campo
 * inventado na requisição não cria linha com `pergunta` arbitrária. O
 * `desconhecidas` devolvido existe para o log enxergar a tentativa.
 */
export function validarQuestionario(entrada: EntradaQuestionario): {
  erros: ErrosQuestionario;
  valores: Record<string, ValorResposta>;
  desconhecidas: string[];
} {
  const erros: ErrosQuestionario = {};
  const valores: Record<string, ValorResposta> = {};
  const desconhecidas: string[] = [];

  for (const [chave, resposta] of Object.entries(entrada)) {
    const pergunta = perguntaPor(chave);
    if (!pergunta) {
      desconhecidas.push(chave);
      continue;
    }
    const { erros: errosDaPergunta, valor } = validarResposta(pergunta, resposta ?? {});
    Object.assign(erros, errosDaPergunta);
    if (valor) valores[chave] = valor;
  }

  return { erros, valores, desconhecidas };
}

/** Respostas gravadas do cadastro, por chave de pergunta. */
export function respostasDoCadastro(
  db: Banco,
  ctx: Contexto,
  leadId: string,
): Record<string, LinhaResposta> {
  exigirLeituraDeCadastro(ctx);
  const linhas = repositorio(db, ctx).lista<LinhaResposta>('lead_respostas_questionario', {
    onde: 'lead_id = ?',
    parametros: [leadId],
  });
  const mapa: Record<string, LinhaResposta> = {};
  for (const linha of linhas) mapa[linha.pergunta] = linha;
  return mapa;
}

/**
 * O questionário está completo? É o que diz ao passo de revisão (tarefa 2.14)
 * se este passo pode ser marcado como concluído, sem guardar um segundo estado
 * em paralelo ao dado.
 */
export function questionarioCompleto(respostas: Record<string, LinhaResposta>): boolean {
  return PERGUNTAS_OBRIGATORIAS.every((chave) => respostas[chave] !== undefined);
}

/** Quantas perguntas obrigatórias ainda faltam, para a tela mostrar o quanto falta. */
export function obrigatoriasFaltando(respostas: Record<string, LinhaResposta>): string[] {
  return PERGUNTAS_OBRIGATORIAS.filter((chave) => respostas[chave] === undefined);
}

/**
 * Resposta em uma linha de texto, para a revisão antes do envio, para a ficha
 * do Painel e para a trilha de auditoria. Uma só função para os três, porque
 * três versões do mesmo texto divergem.
 */
export function resumoDaResposta(pergunta: Pergunta, valor: ValorResposta): string {
  if (valor.nao_sei === 1) return 'Não sei informar';

  const partes: string[] = [];
  if (valor.valor_numero !== null) {
    const numero = valor.valor_numero.toLocaleString('pt-BR');
    partes.push(pergunta.unidade ? `${numero} ${pergunta.unidade}` : numero);
  }
  if (valor.valor_faixa !== null) {
    partes.push(rotuloDaOpcao(pergunta, valor.valor_faixa) ?? valor.valor_faixa);
  }
  if (valor.valor_booleano !== null) partes.push(valor.valor_booleano === 1 ? 'Sim' : 'Não');
  if (valor.valor_opcoes !== null) {
    const chaves = lerOpcoes(valor.valor_opcoes);
    const rotulos = chaves.map((chave) => rotuloDaOpcao(pergunta, chave) ?? chave);
    if (rotulos.length > 0) partes.push(rotulos.join(', '));
  }
  if (valor.valor_texto !== null) partes.push(valor.valor_texto);

  // Ponto, e não travessão: o resumo vai para a tela de revisão e para a
  // ficha do cliente, onde ele é lido como frase.
  return partes.length > 0 ? partes.join('. ') : 'Sem resposta';
}

/** Lê o JSON de seleção múltipla sem deixar dado torto derrubar a tela. */
export function lerOpcoes(json: string | null): string[] {
  if (json === null) return [];
  try {
    const bruto: unknown = JSON.parse(json);
    return Array.isArray(bruto) ? bruto.filter((item): item is string => typeof item === 'string') : [];
  } catch {
    return [];
  }
}

export type MotivoRecusaQuestionario =
  | 'sem_cadastro'
  | 'cadastro_enviado'
  | 'dados_invalidos'
  | 'sem_permissao';

export type ResultadoQuestionario =
  | { ok: true; leadId: string; perguntasAlteradas: string[]; completo: boolean }
  | { ok: false; motivo: MotivoRecusaQuestionario; erros?: ErrosQuestionario };

export const MENSAGEM_RECUSA_QUESTIONARIO: Record<
  Exclude<MotivoRecusaQuestionario, 'dados_invalidos'>,
  string
> = {
  sem_cadastro:
    'Não encontramos um cadastro aberto para a sua empresa. Recarregue a página e, se o aviso ' +
    'continuar, fale com a nossa equipe.',
  cadastro_enviado:
    'Este cadastro já foi enviado para análise e o questionário não pode mais ser alterado por ' +
    'aqui. Para corrigir uma resposta, responda o e-mail do protocolo ou fale com a nossa equipe.',
  sem_permissao:
    'O seu perfil pode ver o cadastro, mas não alterá-lo. Peça ao administrador da sua empresa para ' +
    'concluir esta etapa ou para ajustar o seu perfil.',
};

export type ContextoSalvar = {
  ator: Ator;
  origem: Origem;
  agora?: Date;
};

const COLUNAS_VALOR = [
  'nao_sei',
  'valor_numero',
  'valor_faixa',
  'valor_booleano',
  'valor_opcoes',
  'valor_texto',
] as const;

function mesmaResposta(antes: ValorResposta | undefined, depois: ValorResposta): boolean {
  if (!antes) return false;
  return COLUNAS_VALOR.every((coluna) => (antes[coluna] ?? null) === (depois[coluna] ?? null));
}

/**
 * Grava as respostas no cadastro aberto da organização da sessão.
 *
 * Tudo em uma transação: metade das respostas gravada deixaria a tela de
 * revisão mostrando um questionário que a pessoa não respondeu desse jeito.
 *
 * A trilha recebe uma linha por pergunta que mudou, com valor anterior e novo
 * em texto legível (seção 8). Nada aqui é dado pessoal sensível, então o
 * resumo entra inteiro: é ele que a equipe lê para entender o porte declarado.
 */
export function salvarQuestionario(
  db: Banco,
  ctx: Contexto,
  entrada: EntradaQuestionario,
  contexto: ContextoSalvar,
): ResultadoQuestionario {
  // Só quem edita o cadastro responde o questionário (D-278).
  if (!podeEditarCadastro(ctx)) return { ok: false, motivo: 'sem_permissao' };
  const agora = contexto.agora ?? new Date();
  const iso = agora.toISOString();
  const orgId = orgIdObrigatorio(ctx);
  const repo = repositorio(db, ctx);

  // Uma transação só, aberta antes da primeira leitura (D-212, D-272). O que
  // decide a escrita aqui é o status do cadastro e o conjunto de respostas
  // atuais, e os dois eram lidos antes do `BEGIN`: duas gravações concorrentes
  // liam o mesmo "antes", regravavam por cima e a trilha saía com um par de
  // valores que nunca existiu — ou com evento nenhum, quando o "antes" lido já
  // era o valor novo. Recusa devolvida daqui não é erro, então o `COMMIT`
  // acontece e a trilha da recusa fica gravada.
  return db.transacao<ResultadoQuestionario>(() => {
    const lead = cadastroAberto(db, ctx);
    if (!lead) return { ok: false, motivo: 'sem_cadastro' };

    if (lead.status !== 'RASCUNHO') {
      registrarEvento(
        db,
        {
          ator: contexto.ator,
          origem: contexto.origem,
          organizationId: orgId,
          acao: ACAO_QUESTIONARIO.recusado,
          entidade: 'leads',
          entidadeId: lead.id,
          detalhe: { motivo: 'cadastro já enviado', status: lead.status },
        },
        agora,
      );
      return { ok: false, motivo: 'cadastro_enviado' };
    }

    const { erros, valores, desconhecidas } = validarQuestionario(entrada);
    if (Object.keys(erros).length > 0) return { ok: false, motivo: 'dados_invalidos', erros };

    if (desconhecidas.length > 0) {
      registrarEvento(
        db,
        {
          ator: contexto.ator,
          origem: contexto.origem,
          organizationId: orgId,
          acao: ACAO_QUESTIONARIO.recusado,
          entidade: 'lead_respostas_questionario',
          entidadeId: lead.id,
          detalhe: { motivo: 'pergunta fora do catálogo', perguntas: desconhecidas },
        },
        agora,
      );
    }

    const antes = respostasDoCadastro(db, ctx, lead.id);
    // Ordem do catálogo, e não a ordem em que a requisição chegou: a trilha fica
    // na mesma sequência da tela.
    const alteradas = PERGUNTAS.filter(
      (pergunta) =>
        valores[pergunta.chave] !== undefined &&
        !mesmaResposta(antes[pergunta.chave], valores[pergunta.chave] as ValorResposta),
    );

    // O id da linha nova nasce antes do `INSERT`, como `upload.ts` já faz com a
    // versão do documento. Sem isso a trilha da primeira resposta de cada
    // pergunta ia com `entidadeId: null` — e um evento que não aponta para a
    // linha que criou obriga quem audita a adivinhar qual é (dívida da fase 2,
    // D-091).
    const idNovo = new Map<string, string>(
      alteradas
        .filter((pergunta) => !antes[pergunta.chave])
        .map((pergunta) => [pergunta.chave, novoId('qst')]),
    );

    for (const pergunta of alteradas) {
      const valor = valores[pergunta.chave] as ValorResposta;
      const existente = antes[pergunta.chave];
      if (existente) {
        repo.atualizar('lead_respostas_questionario', existente.id, {
          ...valor,
          atualizado_em: iso,
        });
      } else {
        repo.inserir('lead_respostas_questionario', {
          id: idNovo.get(pergunta.chave)!,
          lead_id: lead.id,
          pergunta: pergunta.chave,
          ...valor,
          respondido_em: iso,
          atualizado_em: iso,
        });
      }
    }
    if (alteradas.length > 0) repo.atualizar('leads', lead.id, { atualizado_em: iso });

    // A trilha de cada resposta entra na mesma transação das escritas (seção 8):
    // o valor anterior só existe aqui, e falha entre gravar e auditar deixaria
    // respostas alteradas sem autor, data e par de valores.
    for (const pergunta of alteradas) {
      const existente = antes[pergunta.chave];
      registrarEvento(
        db,
        {
          ator: contexto.ator,
          origem: contexto.origem,
          organizationId: orgId,
          acao: ACAO_QUESTIONARIO.salvo,
          entidade: 'lead_respostas_questionario',
          entidadeId: existente?.id ?? idNovo.get(pergunta.chave) ?? null,
          campo: pergunta.chave,
          valorAnterior: existente ? resumoDaResposta(pergunta, existente) : null,
          valorNovo: resumoDaResposta(pergunta, valores[pergunta.chave] as ValorResposta),
        },
        agora,
      );
    }

    const depois = respostasDoCadastro(db, ctx, lead.id);
    return {
      ok: true,
      leadId: lead.id,
      perguntasAlteradas: alteradas.map((p) => p.chave),
      completo: questionarioCompleto(depois),
    };
  });
}
