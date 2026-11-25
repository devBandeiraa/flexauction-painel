/**
 * Fluxo do passo do questionário (seção 4.5) do lado do servidor.
 *
 * É a borda entre o formulário e `salvarQuestionario`: traduz o `FormData` em
 * `EntradaQuestionario`, confere o porteiro de mutação e devolve o estado que
 * a tela desenha. Nenhuma regra de resposta mora aqui — formato, exclusividade
 * de "não sei informar", limite de número e de texto são do serviço.
 *
 * Duas decisões próprias desta borda:
 *
 * **só as perguntas do bloco entram.** A tela envia um bloco de cada vez, e o
 * campo `bloco` diz qual. A entrada é montada a partir do catálogo do bloco, e
 * não dos nomes que vieram na requisição: campo de pergunta de outro bloco
 * acrescentado à mão no corpo é ignorado, em vez de gravar resposta de uma
 * pergunta que a pessoa não viu. Bloco desconhecido vira recusa, e não "grava
 * tudo o que vier".
 *
 * **o destino vem do botão, mas só vale se gravou.** "Salvar e continuar" e
 * "Voltar" mandam o mesmo formulário e se distinguem pelo campo `destino`. O
 * servidor devolve o destino apenas quando a gravação passou — assim a tela
 * nunca avança por cima de um campo recusado.
 */
import { banco } from '../db/driver.ts';
import { protegerMutacao, mensagemRecusa } from '../seguranca/requisicao.ts';
import { cabecalhosAtuais, requisicaoAtual, sessaoDaArea } from '../auth/servidor.ts';
import { atorDoContexto, origemDoContexto } from '../auditoria.ts';
import { type Pergunta } from '../dominio/questionario.ts';
import {
  MENSAGEM_RECUSA_QUESTIONARIO,
  salvarQuestionario,
  type EntradaQuestionario,
  type RespostaEntrada,
} from './questionario.ts';
import { CAMPOS_QUESTIONARIO, campoDaPergunta } from './campos-questionario.ts';
import { blocoPor, perguntasDoBloco } from './visao-questionario.ts';
import type { EstadoQuestionario } from './estados.ts';

export type { EstadoQuestionario } from './estados.ts';

/**
 * Os nomes dos campos moram em `campos-questionario.ts`, que não importa nada
 * — é o módulo que a tela `'use client'` pode ler. Daqui eles saem
 * reexportados, para quem consome a borda continuar importando de um só lugar.
 */
export { CAMPOS_QUESTIONARIO, campoDaPergunta } from './campos-questionario.ts';

function texto(dados: FormData, nome: string): string {
  const valor = dados.get(nome);
  return typeof valor === 'string' ? valor : '';
}

function lista(dados: FormData, nome: string): string[] {
  return dados.getAll(nome).filter((valor): valor is string => typeof valor === 'string');
}

/** A resposta de uma pergunta, como ela chega do formulário. */
export function respostaDoFormulario(dados: FormData, pergunta: Pergunta): RespostaEntrada {
  const resposta: RespostaEntrada = {
    naoSei: texto(dados, campoDaPergunta('naoSei', pergunta.chave)) !== '',
    numero: texto(dados, campoDaPergunta('numero', pergunta.chave)),
    opcao: texto(dados, campoDaPergunta('opcao', pergunta.chave)),
    opcoes: lista(dados, campoDaPergunta('opcoes', pergunta.chave)),
    simNao: texto(dados, campoDaPergunta('simNao', pergunta.chave)),
    texto: texto(dados, campoDaPergunta('texto', pergunta.chave)),
  };
  return resposta;
}

/**
 * A entrada do bloco inteiro.
 *
 * Pergunta sem nada preenchido entra como objeto vazio, e o serviço a trata
 * como "não respondida": é isso que faz avançar um bloco sem responder tudo
 * não apagar o que já estava gravado.
 */
export function entradaDoBloco(dados: FormData, chaveBloco: string): EntradaQuestionario | null {
  const bloco = blocoPor(chaveBloco);
  if (!bloco) return null;
  const entrada: EntradaQuestionario = {};
  for (const pergunta of perguntasDoBloco(bloco)) {
    entrada[pergunta.chave] = respostaDoFormulario(dados, pergunta);
  }
  return entrada;
}

export function processarQuestionario(
  dados: FormData,
  tentativa = Date.now(),
): EstadoQuestionario {
  const db = banco();
  const { ip, userAgent } = requisicaoAtual();
  const chaveBloco = texto(dados, CAMPOS_QUESTIONARIO.bloco);
  const destino = texto(dados, CAMPOS_QUESTIONARIO.destino);

  const leitura = sessaoDaArea('CENTRAL');
  if (!leitura.ok) {
    return {
      erro: 'Sua sessão expirou. Abra a Central em outra aba, entre de novo e salve novamente.',
      tentativa,
    };
  }

  const protecao = protegerMutacao(
    db,
    { method: 'POST', headers: cabecalhosAtuais() },
    {
      area: 'CENTRAL',
      acao: 'api.mutacao',
      identidade: leitura.ctx.userId,
      sessaoId: leitura.sessao.id,
      enderecoDireto: ip,
    },
    dados,
  );
  if (!protecao.ok) return { erro: mensagemRecusa(protecao), tentativa };

  const entrada = entradaDoBloco(dados, chaveBloco);
  if (!entrada) {
    // Nenhuma gravação, e nada de ecoar o valor recebido na tela: a lista de
    // blocos é fechada, então isto é requisição montada à mão.
    return {
      erro: 'Não reconhecemos esta parte do questionário. Recarregue a página e tente de novo.',
      tentativa,
    };
  }

  const resultado = salvarQuestionario(db, leitura.ctx, entrada, {
    ator: atorDoContexto(db, leitura.ctx),
    origem: origemDoContexto(leitura.ctx, { ip: protecao.ip, userAgent }),
  });

  if (!resultado.ok) {
    if (resultado.motivo === 'dados_invalidos') {
      return { campos: resultado.erros ?? {}, tentativa };
    }
    return {
      erro: MENSAGEM_RECUSA_QUESTIONARIO[resultado.motivo],
      bloqueado: resultado.motivo === 'cadastro_enviado',
      tentativa,
    };
  }

  return {
    salvo: true,
    alteradas: resultado.perguntasAlteradas.length,
    completo: resultado.completo,
    ...(blocoPor(destino) ? { destino } : {}),
    tentativa,
  };
}
