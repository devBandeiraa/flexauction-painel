/**
 * Borda de servidor do histórico de interações (tarefa 3.4b).
 *
 * As regras já existem em `interacoes.ts`, testadas. Este módulo é só a
 * costura: sessão do Painel, CSRF, leitura do lead, chamada da regra e
 * tradução do resultado para o que a tela mostra. Mesma divisão de
 * `fluxo-ficha-lead.ts` — fluxo devolve estado, a Server Action só repassa.
 *
 * ---------------------------------------------------------------------------
 * A organização nunca vem do formulário
 * ---------------------------------------------------------------------------
 * Vale igual aqui (D-100). O corpo traz o id do lead, ou o da interação; a
 * organização dona é lida do próprio lead e é ela que vai para `escopoDeDados`.
 *
 * Nas duas ações que mexem numa interação existente (status da tarefa e
 * exclusão), o corpo traz **os dois** ids: o da interação, que é o alvo, e o
 * do lead, que é de onde a organização sai. O par é conferido — a interação só
 * é alcançada pela organização daquele lead, então mandar o lead A com a
 * interação do lead B da mesma empresa ainda bate na linha certa, e de outra
 * empresa não acha nada. O teste planta as duas tentativas.
 */
import { banco, type Banco } from '../db/driver.ts';
import { cabecalhosAtuais, requisicaoAtual, sessaoDaArea } from '../auth/servidor.ts';
import { protegerMutacao, mensagemRecusa } from '../seguranca/requisicao.ts';
import { atorDoContexto, origemDoContexto, type Ator, type Origem } from '../auditoria.ts';
import { pode } from '../auth/rbac.ts';
import type { Contexto } from '../tenant/contexto.ts';
import { organizacaoDoLead } from './ficha-interessado.ts';
import {
  atualizarStatusTarefa,
  excluirInteracao,
  registrarInteracao,
  type MotivoFalhaInteracao,
  type ResultadoInteracao,
} from './interacoes.ts';
import {
  eCanalInteracao,
  eStatusTarefa,
  eTipoInteracao,
  LIMITE_ASSUNTO,
  LIMITE_DESCRICAO,
  LIMITE_MOTIVO,
} from '../dominio/crm.ts';
import {
  CAMPO_INTERACAO,
  SEM_RESPONSAVEL_DE_TAREFA,
  type EstadoControleLead,
} from './estados.ts';

export type { EstadoControleLead } from './estados.ts';

const MENSAGEM_SESSAO =
  'Sua sessão do Painel expirou. Entre de novo em outra aba e repita a ação.';

const MENSAGEM_SEM_PERMISSAO =
  'Seu perfil não inclui a permissão de editar interessados. Fale com um administrador master.';

/** Mensagem geral por motivo de recusa da regra. */
const MENSAGEM_GERAL: Partial<Record<MotivoFalhaInteracao, string>> = {
  lead_inexistente:
    'Este cadastro não está mais no seu alcance: ele pode ter sido excluído enquanto a tela estava aberta. Volte para a fila e abra de novo.',
  interacao_inexistente:
    'Este registro não está mais no histórico: alguém pode tê-lo excluído enquanto a tela estava aberta. Atualize a página.',
  nao_e_tarefa: 'Só tarefa tem status. Atualize a página e tente de novo.',
  tipo_invalido: 'Escolha um dos quatro tipos de registro.',
  status_invalido: 'Escolha um dos estados da tarefa.',
};

/**
 * Mensagem de campo por motivo de recusa da regra.
 *
 * Os limites são interpolados, não escritos à mão: com o número fixo, mudar o
 * limite faria a mensagem mentir sem nenhum teste reclamar (lição da D-107).
 */
const MENSAGEM_CAMPO: Partial<Record<MotivoFalhaInteracao, string>> = {
  canal_obrigatorio: 'Diga como o contato foi feito: telefone, e-mail, WhatsApp, presencial…',
  canal_invalido: 'Escolha um dos canais da lista.',
  canal_nao_se_aplica: 'Nota e tarefa não têm canal — são registro interno, sem interlocutor.',
  assunto_obrigatorio: 'Escreva em uma linha o que foi este registro.',
  data_invalida: 'Esta data não é uma data. Use o seletor do campo.',
  ocorrencia_no_futuro:
    'Esta data está no futuro. O que ainda vai acontecer é reunião ou tarefa, com data marcada.',
  agendamento_obrigatorio: 'Diga quando a reunião é.',
  responsavel_invalido:
    'Esta pessoa não pode receber tarefa: ou não está mais ativa, ou o perfil dela não trabalha interessados.',
};

/** Teto por campo, para a mensagem dizer qual é o limite que estourou. */
const LIMITE_DO_CAMPO: Record<string, number> = {
  [CAMPO_INTERACAO.assunto]: LIMITE_ASSUNTO,
  [CAMPO_INTERACAO.descricao]: LIMITE_DESCRICAO,
  [CAMPO_INTERACAO.motivo]: LIMITE_MOTIVO,
};

/** Campo da regra → campo do formulário, para a mensagem cair no lugar certo. */
const DO_CAMPO_DA_REGRA: Record<string, string> = {
  assunto: CAMPO_INTERACAO.assunto,
  descricao: CAMPO_INTERACAO.descricao,
  canal: CAMPO_INTERACAO.canal,
  ocorridaEm: CAMPO_INTERACAO.ocorridaEm,
  agendadaEm: CAMPO_INTERACAO.agendadaEm,
  tarefaResponsavel: CAMPO_INTERACAO.tarefaResponsavel,
  motivo: CAMPO_INTERACAO.motivo,
  status: CAMPO_INTERACAO.status,
  tipo: CAMPO_INTERACAO.tipo,
};

function texto(dados: FormData, nome: string): string {
  const valor = dados.get(nome);
  return typeof valor === 'string' ? valor.trim() : '';
}

/** `''` em vez de `null`, porque a regra trata vazio e ausente igual. */
function opcional(dados: FormData, nome: string): string | null {
  const valor = texto(dados, nome);
  return valor === '' ? null : valor;
}

type Borda =
  | {
      ok: true;
      db: Banco;
      ctx: Contexto;
      leadId: string;
      organizacao: string;
      contexto: { ator: Ator; origem: Origem };
    }
  | { ok: false; estado: EstadoControleLead };

/**
 * O que as três ações fazem igual: sessão, CSRF, permissão e lead.
 *
 * A permissão é conferida aqui e **de novo** dentro da regra. Aqui para a tela
 * dizer o que falta em vez de levantar erro; lá para a regra nunca gravar sem
 * permissão, mesmo chamada por outro caminho.
 */
function abrirBorda(dados: FormData, tentativa: number): Borda {
  const db = banco();
  const { ip, userAgent } = requisicaoAtual();

  const leitura = sessaoDaArea('PAINEL');
  if (!leitura.ok) return { ok: false, estado: { erro: MENSAGEM_SESSAO, tentativa } };

  const protecao = protegerMutacao(
    db,
    { method: 'POST', headers: cabecalhosAtuais() },
    {
      area: 'PAINEL',
      acao: 'api.mutacao',
      identidade: leitura.ctx.userId,
      sessaoId: leitura.sessao.id,
      enderecoDireto: ip,
    },
    dados,
  );
  if (!protecao.ok) {
    return { ok: false, estado: { erro: mensagemRecusa(protecao), tentativa } };
  }

  if (!pode(leitura.ctx, 'lead.ler') || !pode(leitura.ctx, 'lead.editar')) {
    return { ok: false, estado: { erro: MENSAGEM_SEM_PERMISSAO, tentativa } };
  }

  const alvo = organizacaoDoLead(db, leitura.ctx, texto(dados, CAMPO_INTERACAO.lead));
  if (!alvo) return { ok: false, estado: { erro: MENSAGEM_GERAL.lead_inexistente, tentativa } };

  return {
    ok: true,
    db,
    ctx: leitura.ctx,
    leadId: alvo.id,
    organizacao: alvo.organizationId,
    contexto: {
      ator: atorDoContexto(db, leitura.ctx),
      origem: origemDoContexto(leitura.ctx, { ip: protecao.ip, userAgent }),
    },
  };
}

/** Traduz o resultado da regra para o estado da tela. */
function responder(
  resultado: ResultadoInteracao,
  tentativa: number,
  campoPadrao: string,
): EstadoControleLead {
  if (resultado.ok) {
    return resultado.alterou ? { salvo: true, tentativa } : { semMudanca: true, tentativa };
  }

  const geral = MENSAGEM_GERAL[resultado.motivo];
  if (geral) return { erro: geral, tentativa };

  const campoDaRegra = resultado.campo ?? campoPadrao;
  const campo = DO_CAMPO_DA_REGRA[campoDaRegra] ?? campoDaRegra;

  let mensagem = MENSAGEM_CAMPO[resultado.motivo];
  if (!mensagem) {
    const limite = LIMITE_DO_CAMPO[campo];
    mensagem =
      resultado.motivo === 'campo_longo' && limite
        ? `Este texto passou de ${limite} caracteres. Encurte.`
        : 'Não foi possível gravar com este valor.';
  }
  return { campos: { [campo]: mensagem }, tentativa };
}

// ---------------------------------------------------------------------------
// Registrar
// ---------------------------------------------------------------------------

export function processarRegistroDeInteracao(
  dados: FormData,
  tentativa = Date.now(),
): EstadoControleLead {
  const borda = abrirBorda(dados, tentativa);
  if (!borda.ok) return borda.estado;

  const tipo = texto(dados, CAMPO_INTERACAO.tipo);
  if (!eTipoInteracao(tipo)) {
    return { campos: { [CAMPO_INTERACAO.tipo]: MENSAGEM_GERAL.tipo_invalido! }, tentativa };
  }

  // O canal é estreitado aqui para o tipo do catálogo em vez de atravessar
  // como texto livre: a regra o conferiria de novo, mas um `as` na fronteira
  // esconderia justamente o campo que vem de `<select>` editável no navegador.
  const canalBruto = opcional(dados, CAMPO_INTERACAO.canal);
  if (canalBruto !== null && !eCanalInteracao(canalBruto)) {
    return { campos: { [CAMPO_INTERACAO.canal]: MENSAGEM_CAMPO.canal_invalido! }, tentativa };
  }

  const responsavel = texto(dados, CAMPO_INTERACAO.tarefaResponsavel);
  const resultado = registrarInteracao(
    borda.db,
    borda.ctx,
    {
      leadId: borda.leadId,
      organizacao: borda.organizacao,
      tipo,
      canal: canalBruto,
      assunto: texto(dados, CAMPO_INTERACAO.assunto),
      descricao: opcional(dados, CAMPO_INTERACAO.descricao),
      ocorridaEm: opcional(dados, CAMPO_INTERACAO.ocorridaEm),
      agendadaEm: opcional(dados, CAMPO_INTERACAO.agendadaEm),
      tarefaResponsavelUserId:
        responsavel === SEM_RESPONSAVEL_DE_TAREFA ? null : responsavel,
    },
    borda.contexto,
  );

  return responder(resultado, tentativa, CAMPO_INTERACAO.assunto);
}

// ---------------------------------------------------------------------------
// Status da tarefa
// ---------------------------------------------------------------------------

export function processarStatusDeTarefa(
  dados: FormData,
  tentativa = Date.now(),
): EstadoControleLead {
  const borda = abrirBorda(dados, tentativa);
  if (!borda.ok) return borda.estado;

  const status = texto(dados, CAMPO_INTERACAO.status);
  if (!eStatusTarefa(status)) {
    return { erro: MENSAGEM_GERAL.status_invalido, tentativa };
  }

  const resultado = atualizarStatusTarefa(
    borda.db,
    borda.ctx,
    {
      interacaoId: texto(dados, CAMPO_INTERACAO.interacao),
      organizacao: borda.organizacao,
      status,
    },
    borda.contexto,
  );

  return responder(resultado, tentativa, CAMPO_INTERACAO.status);
}

// ---------------------------------------------------------------------------
// Exclusão
// ---------------------------------------------------------------------------

export function processarExclusaoDeInteracao(
  dados: FormData,
  tentativa = Date.now(),
): EstadoControleLead {
  const borda = abrirBorda(dados, tentativa);
  if (!borda.ok) return borda.estado;

  const motivo = texto(dados, CAMPO_INTERACAO.motivo);
  // A regra devolve `campo_longo` para vazio e para longo demais (um motivo só
  // no módulo). Aqui a tela precisa distinguir, porque o que a pessoa tem de
  // fazer é diferente: escrever, ou encurtar.
  if (motivo === '') {
    return {
      campos: { [CAMPO_INTERACAO.motivo]: 'Diga por que este registro sai do histórico.' },
      tentativa,
    };
  }

  const resultado = excluirInteracao(
    borda.db,
    borda.ctx,
    {
      interacaoId: texto(dados, CAMPO_INTERACAO.interacao),
      organizacao: borda.organizacao,
      motivo,
    },
    borda.contexto,
  );

  return responder(resultado, tentativa, CAMPO_INTERACAO.motivo);
}
