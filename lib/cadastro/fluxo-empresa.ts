/**
 * Fluxo do passo da empresa (seção 4.3) do lado do servidor.
 *
 * A sessão é a única fonte do tenant: `sessaoDaArea('CENTRAL')` devolve o
 * contexto, e é dele que `salvarDadosEmpresa` tira a organização. Nenhum id de
 * lead vem do formulário — se viesse, bastaria trocá-lo no navegador para
 * escrever no cadastro de outra empresa.
 *
 * O mesmo formulário atende três intenções, e o campo `intencao` diz qual
 * (tarefa 2.8). O que **não** é intenção vira `salvar`, que é o caminho que
 * valida tudo: requisição sem o campo, ou com valor inventado, não ganha o
 * caminho mais permissivo.
 */
import { banco } from '../db/driver.ts';
import { protegerMutacao, mensagemRecusa } from '../seguranca/requisicao.ts';
import { cabecalhosAtuais, requisicaoAtual, sessaoDaArea } from '../auth/servidor.ts';
import { atorDoContexto, origemDoContexto } from '../auditoria.ts';
import {
  MENSAGEM_RECUSA_EMPRESA,
  salvarDadosEmpresa,
  type EntradaEmpresa,
} from './dados-empresa.ts';
import {
  descartarRascunho,
  MENSAGEM_RECUSA_RASCUNHO,
  salvarRascunho,
  type MotivoRecusaRascunho,
} from './rascunho.ts';
import type { EstadoEmpresa } from './estados.ts';

export type { EstadoEmpresa } from './estados.ts';

const CAMPOS: readonly (keyof EntradaEmpresa)[] = [
  'razaoSocial',
  'nomeFantasia',
  'inscricaoEstadual',
  'inscricaoMunicipal',
  'cep',
  'logradouro',
  'numero',
  'complemento',
  'bairro',
  'cidade',
  'uf',
  'site',
  'emailGeral',
  'telefoneGeral',
  'representanteNome',
  'representanteCpf',
  'representanteCargo',
  'representantePoderes',
  'financeiroNome',
  'financeiroEmail',
  'financeiroTelefone',
  'tecnicoNome',
  'tecnicoEmail',
  'tecnicoTelefone',
];

function texto(dados: FormData, nome: string): string {
  const valor = dados.get(nome);
  return typeof valor === 'string' ? valor : '';
}

export function entradaDaEmpresa(dados: FormData): EntradaEmpresa {
  const entrada: Record<string, string> = {};
  for (const campo of CAMPOS) entrada[campo] = texto(dados, campo);
  return entrada as unknown as EntradaEmpresa;
}

/** O que a tela redesenha quando a resposta é erro. */
function devolver(dados: FormData): Record<string, string> {
  const valores: Record<string, string> = {};
  for (const campo of CAMPOS) valores[campo] = texto(dados, campo);
  return valores;
}

/** As três intenções do formulário. Texto desconhecido vira `salvar`. */
export type IntencaoEmpresa = 'salvar' | 'rascunho' | 'descartar';

export function intencaoDaEmpresa(dados: FormData): IntencaoEmpresa {
  const valor = texto(dados, 'intencao');
  return valor === 'rascunho' || valor === 'descartar' ? valor : 'salvar';
}

function recusaDeRascunho(
  motivo: MotivoRecusaRascunho,
  dados: FormData,
  tentativa: number,
): EstadoEmpresa {
  return {
    erro: MENSAGEM_RECUSA_RASCUNHO[motivo],
    bloqueado: motivo === 'cadastro_enviado',
    valores: devolver(dados),
    tentativa,
  };
}

export function processarEmpresa(dados: FormData, tentativa = Date.now()): EstadoEmpresa {
  const db = banco();
  const { ip, userAgent } = requisicaoAtual();
  const intencao = intencaoDaEmpresa(dados);

  const leitura = sessaoDaArea('CENTRAL');
  if (!leitura.ok) {
    // A página só renderiza com sessão válida; chegar aqui sem ela significa
    // sessão expirada no meio do preenchimento. A mensagem diz o que fazer, e
    // o formulário fica na tela para a pessoa não perder o que digitou.
    return {
      erro: 'Sua sessão expirou. Abra a Central em outra aba, entre de novo e salve novamente.',
      valores: devolver(dados),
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
  if (!protecao.ok) {
    return { erro: mensagemRecusa(protecao), valores: devolver(dados), tentativa };
  }

  const contexto = {
    ator: atorDoContexto(db, leitura.ctx),
    origem: origemDoContexto(leitura.ctx, { ip: protecao.ip, userAgent }),
  };

  // Guardar sem validar (seção 4.1). Não toca o lead: o cadastro continua
  // com o último valor que passou pela validação.
  if (intencao === 'rascunho') {
    const guardado = salvarRascunho(
      db,
      leitura.ctx,
      { etapa: 'empresa', campos: devolver(dados) },
      contexto,
    );
    if (!guardado.ok) return recusaDeRascunho(guardado.motivo, dados, tentativa);
    return {
      rascunhoSalvo: true,
      rascunhoVazio: guardado.vazio,
      valores: devolver(dados),
      tentativa,
    };
  }

  // Voltar ao que está gravado no cadastro: joga fora o que estava guardado.
  if (intencao === 'descartar') {
    const descarte = descartarRascunho(db, leitura.ctx, { etapa: 'empresa' }, contexto);
    if (!descarte.ok) return recusaDeRascunho(descarte.motivo, dados, tentativa);
    // Sem `valores`: é o que faz a tela voltar aos valores gravados, em vez de
    // redesenhar o que a pessoa acabou de descartar.
    return { descartado: true, tentativa };
  }

  const resultado = salvarDadosEmpresa(db, leitura.ctx, entradaDaEmpresa(dados), contexto);

  if (!resultado.ok) {
    if (resultado.motivo === 'dados_invalidos') {
      // Recusa não apaga o que foi escrito: o rascunho guarda o formulário
      // como ele está, para a correção sobreviver a fechar a aba. Se nem o
      // rascunho couber, a recusa dos campos continua sendo a resposta — a
      // pessoa precisa saber o que corrigir, e o texto está na tela.
      salvarRascunho(db, leitura.ctx, { etapa: 'empresa', campos: devolver(dados) }, contexto);
      return { campos: resultado.erros, valores: devolver(dados), tentativa };
    }
    return {
      erro: MENSAGEM_RECUSA_EMPRESA[resultado.motivo],
      // Bloqueado também na recusa por permissão: deixar o formulário vivo
      // convidaria a pessoa a tentar de novo o que o servidor nunca aceita.
      bloqueado: resultado.motivo === 'cadastro_enviado' || resultado.motivo === 'sem_permissao',
      valores: devolver(dados),
      tentativa,
    };
  }

  // Gravou: o valor validado é o canônico, e o rascunho da etapa sai de cena.
  // Deixá-lo ali faria a próxima visita retomar o texto antigo por cima do que
  // acabou de ser salvo.
  descartarRascunho(db, leitura.ctx, { etapa: 'empresa' }, contexto);

  return { salvo: true, alterados: resultado.camposAlterados.length, tentativa };
}
