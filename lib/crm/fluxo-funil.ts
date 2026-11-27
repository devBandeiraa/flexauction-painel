/**
 * Borda de servidor dos dois controles do funil (tarefa 3.5b).
 *
 * As regras já existem em `funil.ts`, testadas. Este módulo é só a costura:
 * sessão do Painel, CSRF, permissão e lead vêm de `borda-painel.ts`; daqui saem
 * a leitura dos campos, a chamada da regra e a tradução do resultado para o
 * que a tela mostra. Mesma divisão de `fluxo-ficha-lead.ts` — fluxo devolve
 * estado, a Server Action só repassa.
 *
 * ---------------------------------------------------------------------------
 * Por que duas ações e não uma
 * ---------------------------------------------------------------------------
 * `moverEtapa` aceita a previsão na mesma chamada, e seria tentador servir os
 * dois controles com ela. Mas revisar a data prevista **não é** movimento de
 * funil: ela não reordena a fila (`status_em` não é tocado) e a trilha a grava
 * com outro verbo. Servir a previsão por `moverEtapa` gravaria
 * `lead.etapa.alterada` para quem só corrigiu uma data, e o relatório de
 * movimentação da fase 7 contaria movimento que não houve.
 *
 * ---------------------------------------------------------------------------
 * Nenhuma lista de destino é confiada ao formulário
 * ---------------------------------------------------------------------------
 * A tela oferece só as transições válidas do lead, mas o corpo da requisição é
 * do navegador. Quem recusa o destino impossível é `moverEtapa`, pelo mapa de
 * D-006 — e a recusa volta com `de` e `permitidos`, para a tela se corrigir
 * dizendo o que de fato dá para escolher a partir dali.
 */
import { abrirBordaDoPainel, MENSAGEM_LEAD_FORA_DE_ALCANCE } from './borda-painel.ts';
import {
  definirPrevisaoFechamento,
  moverEtapa,
  LIMITE_ANOS_PREVISAO,
  type MotivoFalhaFunil,
  type ResultadoFunil,
} from './funil.ts';
import { eStatusLead, rotuloInterno } from '../dominio/lead-status.ts';
import { LIMITE_MOTIVO } from '../dominio/crm.ts';
import { CAMPO_FUNIL, type EstadoControleLead } from './estados.ts';

export type { EstadoControleLead } from './estados.ts';

/** Mensagem geral por motivo de recusa da regra. */
const MENSAGEM_GERAL: Partial<Record<MotivoFalhaFunil, string>> = {
  lead_inexistente: MENSAGEM_LEAD_FORA_DE_ALCANCE,
  fora_do_funil:
    'Cadastro em rascunho não entra no funil: quem envia é a própria empresa, pela Central do Cliente.',
  outro_cadastro_aberto:
    'Esta empresa já tem um cadastro em andamento, e só pode haver um. ' +
    'Trabalhe no cadastro aberto, ou feche-o antes de reabrir este.',
};

/** Mensagem de campo por motivo de recusa da regra. */
const MENSAGEM_CAMPO: Partial<Record<MotivoFalhaFunil, string>> = {
  status_invalido: 'Escolha uma das etapas de destino da lista.',
  motivo_perda_ausente: 'Diga por que o negócio foi perdido. Sem isso a etapa não é gravada.',
  motivo_perda_invalido:
    'Este motivo saiu do catálogo. Atualize a página e escolha um dos motivos em uso.',
  motivo_perda_detalhe_ausente: 'Este motivo pede uma explicação curta junto.',
  // Interpolado, e não escrito à mão: com o número fixo, mudar o limite faria
  // a mensagem mentir sem nenhum teste reclamar (lição da D-107).
  motivo_perda_detalhe_longo: `O detalhe passou de ${LIMITE_MOTIVO} caracteres. Resuma o essencial.`,
  previsao_invalida: 'Esta data não existe. Use o seletor do campo.',
  previsao_no_passado:
    'Previsão é o que ainda vai acontecer. Para registrar o que já aconteceu, mova a etapa.',
  previsao_distante: `Previsão além de ${LIMITE_ANOS_PREVISAO} anos costuma ser ano digitado errado. Confira.`,
};

/** Campo da regra → campo do formulário, para a mensagem cair no lugar certo. */
const DO_CAMPO_DA_REGRA: Record<string, string> = {
  status: CAMPO_FUNIL.destino,
  motivoPerda: CAMPO_FUNIL.motivoPerda,
  motivoPerdaDetalhe: CAMPO_FUNIL.motivoPerdaDetalhe,
  previsaoFechamentoEm: CAMPO_FUNIL.previsao,
};

function texto(dados: FormData, nome: string): string {
  const valor = dados.get(nome);
  return typeof valor === 'string' ? valor.trim() : '';
}

/** O porteiro comum, com o campo de lead deste formulário. */
function abrirBorda(dados: FormData, tentativa: number) {
  return abrirBordaDoPainel(dados, texto(dados, CAMPO_FUNIL.lead), 'editar', tentativa);
}

/**
 * Traduz o resultado da regra para o estado da tela.
 *
 * `transicao_invalida` ganha mensagem montada na hora porque ela depende do
 * lead: dizer "não dá" sem dizer de onde para onde deixa a pessoa tentando de
 * novo. A regra devolve a etapa atual e as válidas, então a mensagem lista o
 * que de fato dá para escolher — a tela abriu com uma lista que o banco já não
 * tem, e precisa ser atualizada.
 */
function responder(
  resultado: ResultadoFunil,
  tentativa: number,
  campoPadrao: string,
): EstadoControleLead {
  if (resultado.ok) {
    return resultado.alterou ? { salvo: true, tentativa } : { semMudanca: true, tentativa };
  }

  if (resultado.motivo === 'transicao_invalida') {
    const permitidos = (resultado.permitidos ?? []).map((s) => rotuloInterno(s)).join(', ');
    const atual = resultado.de ? rotuloInterno(resultado.de) : 'a etapa atual';
    return {
      erro:
        `Esta etapa já mudou enquanto a tela estava aberta: o cadastro está em "${atual}". ` +
        (permitidos
          ? `De lá o destino possível é: ${permitidos}. Atualize a página.`
          : 'Atualize a página.'),
      tentativa,
    };
  }

  const geral = MENSAGEM_GERAL[resultado.motivo];
  if (geral) return { erro: geral, tentativa };

  const campoDaRegra = resultado.campo ?? campoPadrao;
  const campo = DO_CAMPO_DA_REGRA[campoDaRegra] ?? campoDaRegra;
  const mensagem = MENSAGEM_CAMPO[resultado.motivo] ?? 'Não foi possível gravar com este valor.';
  return { campos: { [campo]: mensagem }, tentativa };
}

// ---------------------------------------------------------------------------
// Mover de etapa
// ---------------------------------------------------------------------------

export function processarMovimentoDeEtapa(
  dados: FormData,
  tentativa = Date.now(),
): EstadoControleLead {
  const borda = abrirBorda(dados, tentativa);
  if (!borda.ok) return borda.estado;

  const destino = texto(dados, CAMPO_FUNIL.destino);
  // Conferido aqui antes de chamar a regra só para a mensagem ser de campo e
  // não genérica: `moverEtapa` recusa de novo, e é lá que a garantia mora.
  if (!eStatusLead(destino)) {
    return { campos: { [CAMPO_FUNIL.destino]: MENSAGEM_CAMPO.status_invalido! }, tentativa };
  }

  const resultado = moverEtapa(
    borda.db,
    borda.ctx,
    {
      leadId: borda.leadId,
      organizacao: borda.organizacao,
      para: destino,
      motivoPerdaId: texto(dados, CAMPO_FUNIL.motivoPerda),
      motivoPerdaDetalhe: texto(dados, CAMPO_FUNIL.motivoPerdaDetalhe),
      // `undefined` de propósito: este formulário não tem campo de previsão, e
      // mandar `null` apagaria a data que a equipe registrou noutro controle.
      previsaoFechamentoEm: undefined,
    },
    borda.contexto,
  );

  return responder(resultado, tentativa, CAMPO_FUNIL.destino);
}

// ---------------------------------------------------------------------------
// Previsão de fechamento
// ---------------------------------------------------------------------------

export function processarPrevisaoDeFechamento(
  dados: FormData,
  tentativa = Date.now(),
): EstadoControleLead {
  const borda = abrirBorda(dados, tentativa);
  if (!borda.ok) return borda.estado;

  const resultado = definirPrevisaoFechamento(
    borda.db,
    borda.ctx,
    {
      leadId: borda.leadId,
      organizacao: borda.organizacao,
      // Campo vazio é "sem previsão", e a regra trata `''` como `null`.
      previsaoFechamentoEm: texto(dados, CAMPO_FUNIL.previsao),
    },
    borda.contexto,
  );

  return responder(resultado, tentativa, CAMPO_FUNIL.previsao);
}
