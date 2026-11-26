/**
 * Borda de servidor dos três controles da ficha do interessado (tarefa 3.3b).
 *
 * As regras já existem em `gestao-lead.ts`, testadas. Este módulo é só a
 * costura: sessão do Painel, CSRF, leitura do lead, chamada da regra e
 * tradução do resultado para o que a tela mostra. É a mesma divisão de
 * `lib/cadastro/fluxo-empresa.ts` — fluxo devolve estado, a Server Action só
 * repassa.
 *
 * ---------------------------------------------------------------------------
 * A organização nunca vem do formulário
 * ---------------------------------------------------------------------------
 * O corpo da requisição traz apenas o id do lead. A organização dona é lida do
 * próprio lead (`organizacaoDoLead`) e é esse valor que vai para
 * `escopoDeDados`. Nenhum campo escondido carrega organização: se carregasse,
 * trocá-lo no navegador seria a tentativa óbvia de escrever no cadastro de
 * outra empresa, e a defesa dependeria de a conferência nunca falhar.
 *
 * O id do lead continua vindo do corpo, e isso é seguro por outro motivo: ele
 * é conferido contra o banco pelo porteiro do backoffice, que exige escopo
 * `FLEX` e `lead.ler`. Sessão de cliente não tem cookie de Painel, então não
 * chega aqui; e se chegasse, o porteiro recusaria antes de qualquer escrita.
 */
import { banco, type Banco } from '../db/driver.ts';
import { cabecalhosAtuais, requisicaoAtual, sessaoDaArea } from '../auth/servidor.ts';
import { protegerMutacao, mensagemRecusa } from '../seguranca/requisicao.ts';
import { atorDoContexto, origemDoContexto, type Ator, type Origem } from '../auditoria.ts';
import { pode } from '../auth/rbac.ts';
import type { Contexto } from '../tenant/contexto.ts';
import { organizacaoDoLead } from './ficha-interessado.ts';
import {
  atribuirResponsavel,
  classificarLead,
  registrarOrigem,
  type MotivoFalhaCrm,
  type ResultadoCrm,
} from './gestao-lead.ts';
import { eClassificacaoLead, eCanalOrigem, LIMITE_MOTIVO } from '../dominio/crm.ts';
import {
  CAMPO,
  SEM_CLASSIFICACAO,
  SEM_RESPONSAVEL_NO_FORM,
  type EstadoControleLead,
} from './estados.ts';

export type { EstadoControleLead } from './estados.ts';
export { CAMPO, SEM_CLASSIFICACAO, SEM_RESPONSAVEL_NO_FORM } from './estados.ts';

const MENSAGEM_SESSAO =
  'Sua sessão do Painel expirou. Entre de novo em outra aba e repita a ação.';

const MENSAGEM_SEM_PERMISSAO: Record<'editar' | 'atribuir', string> = {
  editar: 'Seu perfil não inclui a permissão de editar interessados. Fale com um administrador master.',
  atribuir: 'Seu perfil não inclui a permissão de atribuir interessados. Fale com um administrador master.',
};

/** Mensagem geral por motivo de recusa da regra. */
const MENSAGEM_GERAL: Partial<Record<MotivoFalhaCrm, string>> = {
  lead_inexistente:
    'Este cadastro não está mais no seu alcance: ele pode ter sido excluído enquanto a tela estava aberta. Volte para a fila e abra de novo.',
};

/** Mensagem de campo por motivo de recusa da regra. */
const MENSAGEM_CAMPO: Partial<Record<MotivoFalhaCrm, string>> = {
  classificacao_invalida: 'Escolha uma das classificações da lista.',
  canal_invalido: 'Escolha uma das origens da lista.',
  responsavel_inexistente:
    'Esta pessoa não está mais ativa no sistema. Atualize a página e escolha outra.',
  responsavel_sem_permissao:
    'Esta pessoa não pode receber interessados: o perfil dela não tem permissão de atribuição.',
  // Interpolado, e não escrito à mão: com o número fixo, mudar o limite faria
  // a mensagem mentir sem nenhum teste reclamar.
  motivo_longo: `O motivo passou de ${LIMITE_MOTIVO} caracteres. Resuma o essencial.`,
  campo_longo: 'Este texto é longo demais. Encurte.',
};

function texto(dados: FormData, nome: string): string {
  const valor = dados.get(nome);
  return typeof valor === 'string' ? valor : '';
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
 * O que os três controles fazem igual: sessão, CSRF, permissão e lead.
 *
 * A permissão é conferida aqui e **de novo** dentro da regra. Não é redundância
 * inútil: aqui ela existe para a tela dizer o que falta em vez de levantar
 * erro, e lá para a regra nunca gravar sem permissão, mesmo chamada por outro
 * caminho.
 */
function abrirBorda(
  dados: FormData,
  permissao: 'editar' | 'atribuir',
  tentativa: number,
): Borda {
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

  const chave = permissao === 'atribuir' ? 'lead.atribuir' : 'lead.editar';
  if (!pode(leitura.ctx, 'lead.ler') || !pode(leitura.ctx, chave)) {
    return { ok: false, estado: { erro: MENSAGEM_SEM_PERMISSAO[permissao], tentativa } };
  }

  const alvo = organizacaoDoLead(db, leitura.ctx, texto(dados, CAMPO.lead));
  if (!alvo) {
    return {
      ok: false,
      estado: { erro: MENSAGEM_GERAL.lead_inexistente, tentativa },
    };
  }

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
  resultado: ResultadoCrm,
  tentativa: number,
  campoPadrao: string,
): EstadoControleLead {
  if (resultado.ok) {
    return resultado.alterou ? { salvo: true, tentativa } : { semMudanca: true, tentativa };
  }

  const geral = MENSAGEM_GERAL[resultado.motivo];
  if (geral) return { erro: geral, tentativa };

  const campo = resultado.campo ?? campoPadrao;
  const mensagem =
    MENSAGEM_CAMPO[resultado.motivo] ?? 'Não foi possível gravar com este valor.';
  // `campo_longo` volta com o nome da coluna (`indicado_por`), e o formulário
  // usa o nome do campo (`indicadoPor`). A tradução mora aqui, na borda, e não
  // nos dois lados.
  return { campos: { [DA_COLUNA[campo] ?? campo]: mensagem }, tentativa };
}

/** Coluna do banco → campo do formulário, para a mensagem cair no lugar certo. */
const DA_COLUNA: Record<string, string> = {
  indicado_por: CAMPO.indicadoPor,
  utm_source: CAMPO.utmSource,
  utm_medium: CAMPO.utmMedium,
  utm_campaign: CAMPO.utmCampaign,
  utm_term: CAMPO.utmTerm,
  utm_content: CAMPO.utmContent,
};

// ---------------------------------------------------------------------------
// Classificação
// ---------------------------------------------------------------------------

export function processarClassificacao(
  dados: FormData,
  tentativa = Date.now(),
): EstadoControleLead {
  const borda = abrirBorda(dados, 'editar', tentativa);
  if (!borda.ok) return borda.estado;

  const bruto = texto(dados, CAMPO.classificacao).trim();
  if (bruto !== SEM_CLASSIFICACAO && !eClassificacaoLead(bruto)) {
    return {
      campos: { [CAMPO.classificacao]: MENSAGEM_CAMPO.classificacao_invalida! },
      tentativa,
    };
  }

  const resultado = classificarLead(
    borda.db,
    borda.ctx,
    {
      leadId: borda.leadId,
      organizacao: borda.organizacao,
      classificacao: bruto === SEM_CLASSIFICACAO ? null : bruto,
    },
    borda.contexto,
  );

  return responder(resultado, tentativa, CAMPO.classificacao);
}

// ---------------------------------------------------------------------------
// Responsável
// ---------------------------------------------------------------------------

export function processarAtribuicao(
  dados: FormData,
  tentativa = Date.now(),
): EstadoControleLead {
  const borda = abrirBorda(dados, 'atribuir', tentativa);
  if (!borda.ok) return borda.estado;

  const escolhido = texto(dados, CAMPO.responsavel).trim();
  const resultado = atribuirResponsavel(
    borda.db,
    borda.ctx,
    {
      leadId: borda.leadId,
      organizacao: borda.organizacao,
      responsavelUserId: escolhido === SEM_RESPONSAVEL_NO_FORM ? null : escolhido,
      motivo: texto(dados, CAMPO.motivo),
    },
    borda.contexto,
  );

  // A regra devolve `campo: 'responsavel'` e `campo: 'motivo'`, que já são os
  // nomes do formulário.
  return responder(resultado, tentativa, CAMPO.responsavel);
}

// ---------------------------------------------------------------------------
// Origem e campanha
// ---------------------------------------------------------------------------

export function processarOrigem(dados: FormData, tentativa = Date.now()): EstadoControleLead {
  const borda = abrirBorda(dados, 'editar', tentativa);
  if (!borda.ok) return borda.estado;

  const canal = texto(dados, CAMPO.canal).trim();
  if (!eCanalOrigem(canal)) {
    return { campos: { [CAMPO.canal]: MENSAGEM_CAMPO.canal_invalido! }, tentativa };
  }

  const resultado = registrarOrigem(
    borda.db,
    borda.ctx,
    {
      leadId: borda.leadId,
      organizacao: borda.organizacao,
      canal,
      campanha: texto(dados, CAMPO.campanha),
      indicadoPor: texto(dados, CAMPO.indicadoPor),
      observacao: texto(dados, CAMPO.observacao),
      utm: {
        source: texto(dados, CAMPO.utmSource),
        medium: texto(dados, CAMPO.utmMedium),
        campaign: texto(dados, CAMPO.utmCampaign),
        term: texto(dados, CAMPO.utmTerm),
        content: texto(dados, CAMPO.utmContent),
      },
    },
    borda.contexto,
  );

  return responder(resultado, tentativa, CAMPO.canal);
}
