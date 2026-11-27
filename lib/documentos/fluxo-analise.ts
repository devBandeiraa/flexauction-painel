/**
 * Borda de servidor da decisão documental (tarefa 3.6b).
 *
 * A regra já existe em `analise.ts`, com 39 testes. Este módulo é só a
 * costura, no mesmo desenho de `fluxo-funil.ts`: sessão do Painel, par
 * cookie/campo de CSRF, permissão e lead vêm de `borda-painel.ts`; daqui saem a
 * leitura dos campos, a chamada da regra e a tradução do resultado para o que a
 * tela mostra.
 *
 * ---------------------------------------------------------------------------
 * A organização sai do lead, não do formulário
 * ---------------------------------------------------------------------------
 * O corpo da requisição traz o id do lead e o id da versão. A organização dona
 * é lida do lead pelo porteiro, e é ela que vai para `analisarDocumento` — que
 * a passa a `escopoDeDados` e lê a versão dentro dela. Versão de outra empresa
 * simplesmente não é encontrada, e a resposta é a mesma de versão inexistente:
 * quem tenta não descobre se o id existe em algum lugar.
 *
 * ---------------------------------------------------------------------------
 * A permissão pedida é `documento.analisar`, não `lead.editar`
 * ---------------------------------------------------------------------------
 * Conferir documentação e mexer no negócio são permissões separadas desde a
 * migração `001`. Quem só analisa decide o documento; o efeito no lead (abrir
 * ou encerrar o pedido ao interessado) é que exige `lead.editar`, e a regra
 * dispensa esse efeito registrando o motivo em vez de recusar a decisão. A
 * tela diz o que não aconteceu — é o que `observacao` carrega.
 */
import { abrirBordaDoPainel } from '../crm/borda-painel.ts';
import {
  analisarDocumento,
  MENSAGEM_RECUSA_ANALISE,
  type MotivoPendenciaDispensada,
  type ResultadoAnalise,
} from './analise.ts';
import { eDecisaoDocumento } from '../dominio/documentos.ts';
import { CAMPO_ANALISE } from './estados-analise.ts';
import type { EstadoControleLead } from '../crm/estados.ts';

export type { EstadoControleLead } from '../crm/estados.ts';

/**
 * Por que o pedido ao interessado não foi aberto (ou encerrado).
 *
 * Cada frase diz o fato e a consequência prática, porque é isso que decide o
 * passo seguinte de quem está na tela: ligar para o cliente, chamar um colega
 * com outra permissão, ou simplesmente seguir.
 *
 * Nenhuma delas começa dizendo "a decisão foi gravada": quem diz o que houve
 * com a decisão é o estado (`salvo` ou `semMudanca`), e repetir aqui produzia
 * "nada mudou. A decisão foi gravada." na mesma frase quando a pessoa reenviava
 * a decisão que já estava lá. Achado na revisão independente.
 */
const MENSAGEM_DISPENSA: Record<MotivoPendenciaDispensada, string> = {
  sem_permissao:
    'O pedido ao interessado não foi aberto: seu perfil não inclui a permissão de editar ' +
    'interessados. Quem tem essa permissão precisa solicitar o reenvio.',
  pendencia_ja_aberta:
    'Não abrimos outro pedido porque já existe um em aberto para este documento — o interessado ' +
    'continua vendo o pedido anterior.',
  lead_nao_aceita:
    // Três situações chegam aqui (`analise.ts` as reúne num motivo só): o
    // cadastro ainda é rascunho, já foi encerrado, ou sumiu. Dizer "já está
    // fechado" seria mentir no primeiro caso — e documento é enviado durante o
    // cadastro, com o lead em rascunho, que é o caso mais comum dos três.
    'Nada foi pedido ao interessado: este cadastro não está num estado que receba pedido de ' +
    'documento — ou ainda é rascunho e não foi enviado, ou já foi ganho, perdido ou arquivado.',
  outro_dossie_do_tipo_pendente:
    'O pedido deste tipo de documento continua aberto porque outro arquivo do mesmo tipo ainda ' +
    'não foi aprovado.',
};

function texto(dados: FormData, nome: string): string {
  const valor = dados.get(nome);
  return typeof valor === 'string' ? valor.trim() : '';
}

/** Campo da regra → campo do formulário, para a mensagem cair no lugar certo. */
const DO_CAMPO_DA_REGRA: Record<string, string> = {
  decisao: CAMPO_ANALISE.decisao,
  motivo: CAMPO_ANALISE.motivo,
  nota: CAMPO_ANALISE.nota,
};

/**
 * Traduz o resultado da regra para o estado da tela.
 *
 * Recusa sem campo vira mensagem geral: `versao_superada` e
 * `documento_excluido` não são erro de preenchimento — são a tela desatualizada
 * contra o banco, e o que resolve é recarregar, não corrigir um campo.
 */
function responder(resultado: ResultadoAnalise, tentativa: number): EstadoControleLead {
  if (!resultado.ok) {
    const mensagem = MENSAGEM_RECUSA_ANALISE[resultado.motivo];
    if (!resultado.campo) return { erro: mensagem, tentativa };
    const campo = DO_CAMPO_DA_REGRA[resultado.campo] ?? resultado.campo;
    return { campos: { [campo]: mensagem }, tentativa };
  }

  const observacao = resultado.pendenciaDispensada
    ? MENSAGEM_DISPENSA[resultado.pendenciaDispensada]
    : undefined;

  if (!resultado.alterou) {
    // Reenviar a mesma decisão não grava nem gera linha de trilha. Dizer
    // "salvo" ali faria a pessoa procurar na auditoria um evento que não
    // existe (mesma distinção dos outros controles da ficha).
    return { semMudanca: true, ...(observacao ? { observacao } : {}), tentativa };
  }

  return { salvo: true, ...(observacao ? { observacao } : {}), tentativa };
}

/**
 * Decide sobre a versão atual de um documento do interessado.
 *
 * `notaInterna` é enviada sempre, inclusive em branco: o formulário tem o campo
 * na tela, e campo em branco significa "sem nota" — que é o que apaga a nota
 * anterior. A regra distingue ausente de vazio justamente para isso.
 */
export async function processarDecisaoDocumental(
  dados: FormData,
  tentativa = Date.now(),
): Promise<EstadoControleLead> {
  const borda = abrirBordaDoPainel(dados, texto(dados, CAMPO_ANALISE.lead), 'analisar', tentativa);
  if (!borda.ok) return borda.estado;

  const versaoId = texto(dados, CAMPO_ANALISE.versao);
  // A tela sempre manda o campo; vazio é requisição montada à mão ou formulário
  // de uma versão que já não existe. A mensagem fala do arquivo, não do lead.
  if (versaoId === '') {
    return { erro: MENSAGEM_RECUSA_ANALISE.versao_inexistente, tentativa };
  }

  const decisao = texto(dados, CAMPO_ANALISE.decisao);
  // Conferido aqui antes de chamar a regra só para a mensagem ser de campo:
  // `analisarDocumento` recusa de novo, e é lá que a garantia mora.
  if (!eDecisaoDocumento(decisao)) {
    return {
      campos: { [CAMPO_ANALISE.decisao]: MENSAGEM_RECUSA_ANALISE.decisao_invalida },
      tentativa,
    };
  }

  const resultado = await analisarDocumento(
    borda.db,
    borda.ctx,
    {
      versaoId,
      leadId: borda.leadId,
      organizacao: borda.organizacao,
      decisao,
      motivo: texto(dados, CAMPO_ANALISE.motivo),
      notaInterna: texto(dados, CAMPO_ANALISE.nota),
    },
    borda.contexto,
  );

  return responder(resultado, tentativa);
}
