/**
 * Borda de servidor do aceite na Central (seção 5.4; tarefa 4.10).
 *
 * É a costura entre o formulário e `registrarAceitePelaCentral`: confere a
 * sessão e o porteiro de mutação, traduz o `FormData` e devolve o estado que a
 * tela desenha. Nenhuma regra mora aqui — permissão, isolamento, a leitura do
 * aceitante, a evidência técnica e a trilha são do serviço.
 *
 * A sessão é a única fonte da empresa e de quem aceita. O formulário carrega só
 * o id do contrato e a caixa marcada; trocar o id no navegador alcança apenas
 * contrato da própria empresa, e nenhum campo diz quem aceitou.
 */
import { atorDoContexto, origemDoContexto } from '../auditoria.ts';
import { cabecalhosAtuais, requisicaoAtual, sessaoDaArea } from '../auth/servidor.ts';
import { pode } from '../auth/rbac.ts';
import { banco } from '../db/driver.ts';
import { ipObservado, mensagemRecusa, protegerMutacao } from '../seguranca/requisicao.ts';
import {
  registrarAceitePelaCentral,
  type MotivoFalhaAceiteCentral,
} from '../contratos/aceite-central.ts';
import {
  CAMPO_ACEITE_CONTRATO,
  VALOR_CONFIRMACAO,
  type EstadoAceiteContrato,
} from './contratos-tipos.ts';
import { PERMISSAO_ACEITE } from './contratos.ts';

export type { EstadoAceiteContrato } from './contratos-tipos.ts';

const MENSAGEM_SESSAO = 'Sua sessão expirou. Entre de novo e tente outra vez.';

/**
 * Duas frases para duas faltas, e não uma só: quem tem `contrato.ler` sem
 * `contrato.aceitar` ouviria "peça acesso aos contratos" — mandando pedir a
 * permissão que já tem. Mesmo achado que já custou correção em quatro bordas.
 */
const MENSAGEM_SEM_LEITURA =
  'O seu perfil não inclui acesso aos contratos da empresa. Quem administra a conta na Central pode ajustar isso.';

const MENSAGEM_SEM_PODER =
  'O seu perfil não inclui aceitar contrato: esse poder é do representante legal da empresa. Quem administra a conta pode indicar quem assina.';

/** O que a pessoa precisa saber depois de aceitar o instrumento original. */
const OBSERVACAO_ACEITE =
  'Guardamos quem aceitou, a data e a hora, o seu IP e a impressão digital do documento aceito, ' +
  'e o contrato está ativo. O comprovante do aceite já pode ser baixado nesta tela. ' +
  'Contrato ativo não libera por si o sistema de leilões: isso depende da implantação liberada ' +
  'e da sua permissão individual.';

/**
 * E depois de aceitar um aditivo (tarefa 4.11): o contrato já vigorava, então
 * dizer "o contrato está ativo" como novidade seria anunciar o que não mudou. O
 * que mudou é que as condições da versão nova passam a valer.
 */
const OBSERVACAO_ACEITE_ADITIVO =
  'Guardamos quem aceitou, a data e a hora, o seu IP e a impressão digital do documento aceito. ' +
  'O contrato seguia em vigor e segue: o que muda é que as condições desta versão passam a ' +
  'valer a partir de agora. O comprovante do aceite já pode ser baixado nesta tela.';

function texto(dados: FormData, nome: string): string {
  const valor = dados.get(nome);
  return typeof valor === 'string' ? valor : '';
}

/** Frase de cada recusa do serviço. */
export function mensagemRecusaAceiteCentral(motivo: MotivoFalhaAceiteCentral): string {
  switch (motivo) {
    case 'contrato_inexistente':
      return 'Este contrato não está no alcance da sua empresa. Volte à lista e abra um dos contratos que aparecem nela.';
    case 'versao_inexistente':
      return 'Este contrato não tem versão apresentada. Recarregue a página.';
    case 'versao_nao_enviada':
      return 'Esta versão ainda não foi apresentada à sua empresa, então não há o que aceitar.';
    case 'versao_mudou':
      return 'A versão deste contrato mudou enquanto esta página estava aberta, e o aceite vale para o que você leu. Recarregue a página e leia a versão atual antes de confirmar.';
    case 'contrato_nao_aguarda_aceite':
      return 'Este contrato não está aguardando aceite. Recarregue a página para ver em que estado ele está.';
    case 'aceite_existente':
      return 'Esta versão já foi aceita, e aceite não se repete: ele é a evidência do que a empresa confirmou. Recarregue a página para ver o comprovante.';
    case 'aceite_dispensado':
      return 'Esta versão não exige aceite: ela foi apresentada como instrumento que já vale.';
    case 'aceite_nao_confirmado':
      return 'Marque a caixa de confirmação antes de aceitar: o aceite precisa de uma ação afirmativa sua.';
    case 'aceitante_invalido':
      return 'Não conseguimos confirmar o seu vínculo ativo com esta empresa. Entre de novo e tente outra vez.';
    case 'aceitante_sem_poder':
      return MENSAGEM_SEM_PODER;
    case 'evidencia_ausente':
      return 'Não conseguimos registrar a evidência técnica deste aceite (endereço de origem e navegador), e sem ela o aceite não vale. Tente de novo pelo navegador, sem extensão que remova esses dados.';
    case 'origem_invalida':
      return 'Este aceite só vale pela Central do Cliente. Recarregue a página e tente de novo.';
    default:
      return 'Não foi possível registrar o aceite. Recarregue a página e tente de novo.';
  }
}

/**
 * Recebe o aceite do contrato.
 *
 * As duas permissões são conferidas **antes** de chamar o serviço, que as exige
 * e lançaria: aqui a falta vira frase na tela, porque a pessoa está
 * autenticada — só não tem esta permissão.
 */
export async function processarAceiteNaCentral(
  dados: FormData,
  tentativa = Date.now(),
): Promise<EstadoAceiteContrato> {
  const db = banco();
  const cabecalhos = cabecalhosAtuais();
  const { ip, userAgent } = requisicaoAtual();

  const leitura = sessaoDaArea('CENTRAL');
  if (!leitura.ok) return { erro: MENSAGEM_SESSAO, tentativa };

  const protecao = protegerMutacao(
    db,
    { method: 'POST', headers: cabecalhos },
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

  const ctx = leitura.ctx;
  if (!pode(ctx, 'contrato.ler')) return { erro: MENSAGEM_SEM_LEITURA, tentativa };
  if (!pode(ctx, PERMISSAO_ACEITE)) return { erro: MENSAGEM_SEM_PODER, tentativa };

  const resultado = registrarAceitePelaCentral(
    db,
    ctx,
    {
      contratoId: texto(dados, CAMPO_ACEITE_CONTRATO.contrato),
      versaoId: texto(dados, CAMPO_ACEITE_CONTRATO.versao) || undefined,
      confirmado: texto(dados, CAMPO_ACEITE_CONTRATO.confirmacao) === VALOR_CONFIRMACAO,
    },
    {
      ator: atorDoContexto(db, ctx),
      // **O IP da evidência é o observado, não o confiável.** `protecao.ip` é o
      // endereço que vale para o limite por IP, e ele é nulo sem
      // `CONFIAR_PROXY` — o que tornava o aceite impossível, porque o esquema
      // exige IP na evidência de origem `CENTRAL` (achado da revisão da 4.10).
      // Aqui o endereço é o dado probatório que a seção 5.4 pede, não um
      // controle: ver `ipObservado`. Quando nem ele existe, o serviço recusa
      // com `evidencia_ausente`, e aí a falta é real.
      origem: origemDoContexto(ctx, { ip: ipObservado(cabecalhos) ?? protecao.ip, userAgent }),
    },
  );

  if (!resultado.ok) {
    const mensagem = mensagemRecusaAceiteCentral(resultado.motivo);
    if (resultado.campo === 'confirmacao') {
      return { campos: { [CAMPO_ACEITE_CONTRATO.confirmacao]: mensagem }, tentativa };
    }
    return { erro: mensagem, tentativa };
  }

  return {
    aceito: true,
    tentativa,
    observacao: resultado.ativou ? OBSERVACAO_ACEITE : OBSERVACAO_ACEITE_ADITIVO,
  };
}
