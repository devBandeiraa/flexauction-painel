/**
 * Borda de servidor das duas mutações da tarefa 3.9c: promover o interessado
 * ganho a cliente e mudar o estado do cliente.
 *
 * A regra já existe em `gestao-cliente.ts` desde a tarefa 3.8, com 36 testes:
 * as transições do mapa único, o motivo obrigatório na suspensão e no
 * encerramento, a recusa da segunda promoção, a exigência de ficha promovida
 * para sair de PROSPECT, e a trilha dentro da transação. Daqui saem só a
 * costura e a tradução — sessão, CSRF, permissão, campos do formulário e a
 * frase que a tela mostra.
 *
 * Até esta tarefa as duas funções **não tinham tela em lugar nenhum**: só um
 * script as alcançava, e sem elas a carteira nasce permanentemente vazia em
 * operação real (D-180).
 *
 * ---------------------------------------------------------------------------
 * Duas bordas, duas origens de organização
 * ---------------------------------------------------------------------------
 * **Promover** passa por `abrirBordaDoPainel`, como todas as ações da ficha do
 * interessado: o formulário manda só o id do lead, e a organização dona é lida
 * do próprio lead. Nenhum campo escondido carrega organização, porque trocá-lo
 * no navegador seria a tentativa óbvia de escrever na empresa de outro (D-100).
 *
 * **Mudar de estado** não tem lead no caminho: o alvo é a organização, e ela
 * vem no formulário como vem na revelação do CPF. É seguro pelo mesmo motivo
 * que lá — `cliente.editar` é permissão de área `PAINEL`, então nenhuma sessão
 * de Central chega aqui, e o repositório recorta por organização em toda
 * consulta. Quem é da Flex alcança qualquer cliente de propósito: é a equipe
 * que administra a carteira inteira.
 *
 * ---------------------------------------------------------------------------
 * O que nenhuma das duas faz
 * ---------------------------------------------------------------------------
 * Nenhuma libera acesso ao sistema de leilões. Promover organiza a informação
 * e mantém a empresa em PROSPECT (D-166); mudar para ATIVO tira o bloqueio de
 * estado e **não** concede nada, porque a liberação depende de contrato
 * formalizado e provisionamento (seções 2 e 5.7). A tela diz as duas coisas
 * antes do clique, e a de promoção repete depois.
 */
import { pode } from '../auth/rbac.ts';
import { abrirPorteiroDoPainel } from '../painel/porteiro.ts';
import { abrirBordaDoPainel, MENSAGEM_LEAD_FORA_DE_ALCANCE } from '../crm/borda-painel.ts';
import {
  LIMITE_MOTIVO_STATUS,
  LIMITE_NOTA_INTERNA,
  mudarStatusCliente,
  promoverLeadACliente,
  type MotivoFalhaCliente,
  type ResultadoCliente,
} from './gestao-cliente.ts';
import { eStatusCliente } from '../dominio/cliente-status.ts';
// A frase canônica de "o seu perfil não abre clientes" já existe na borda do
// CPF. Importada, e não copiada: duas cópias é a forma de amanhã divergirem, e
// a pessoa precisa pedir ao administrador sempre a mesma permissão.
import { MENSAGEM_SEM_ACESSO_A_CLIENTES } from './fluxo-cpf.ts';
import { CAMPO_ESTADO_CLIENTE, type EstadoMutacaoCliente } from './estados-cliente.ts';
// O formulário de promoção vive na ficha do interessado e é enviado pela mesma
// costura dos outros controles dela, que grava `CAMPO.lead`. Ler a constante é
// o que impede o renome do campo de passar a ser ignorado em silêncio aqui.
import { CAMPO } from '../crm/estados.ts';

export type { EstadoMutacaoCliente } from './estados-cliente.ts';
export { MENSAGEM_SEM_ACESSO_A_CLIENTES } from './fluxo-cpf.ts';

export const MENSAGEM_SEM_PERMISSAO_EDITAR_CLIENTE =
  'Seu perfil não inclui a permissão de editar clientes. Fale com um administrador master.';

export const MENSAGEM_EMPRESA_SEM_IDENTIFICACAO =
  'Não entendemos de que empresa era o pedido. Recarregue a ficha.';

/**
 * Frase que a tela mostra para cada recusa da regra.
 *
 * Toda recusa de estado fala de **tela velha**, e não de erro de digitação: os
 * destinos oferecidos são as transições válidas do estado que a página leu, e
 * quem as invalida é outra pessoa mudando o estado enquanto esta tela estava
 * aberta. Dizer isso é o que faz a releitura parecer resposta e não castigo.
 */
export function mensagemRecusaCliente(motivo: MotivoFalhaCliente): string {
  switch (motivo) {
    case 'lead_inexistente':
      return MENSAGEM_LEAD_FORA_DE_ALCANCE;
    case 'lead_nao_ganho':
      return 'Só cadastro em “Ganho” vira cliente, e a etapa deste mudou enquanto a tela estava aberta. Confira a etapa antes de promover.';
    case 'cliente_inexistente':
      return 'Esta empresa não está mais no seu alcance: ela pode ter sido excluída enquanto a tela estava aberta. Recarregue a página.';
    case 'ja_promovido':
      return 'Esta empresa já tem ficha de cliente. A promoção não foi repetida para não sobrescrever o que a equipe corrigiu depois dela.';
    case 'status_invalido':
      return 'Não entendemos o estado pedido. Recarregue a ficha e escolha de novo.';
    // Sem "recarregue a ficha": a tela relê o servidor na própria recusa, e
    // quando esta frase é lida os destinos ao lado dela **já** são os novos.
    // Mandar recarregar pediria um gesto já feito — e quem o fizesse perderia
    // o aviso sem entender o que tinha acontecido. Medido no navegador.
    case 'transicao_invalida':
      return 'Este destino não é mais válido: o estado do cliente mudou enquanto a tela estava aberta. Os destinos acima já são os de agora.';
    case 'motivo_obrigatorio':
      return 'Escreva o motivo: ele é destinado à empresa, que não tem acesso à trilha de auditoria. Sem ele, a mudança chega sem explicação.';
    case 'motivo_longo':
      return `O motivo passa de ${LIMITE_MOTIVO_STATUS} caracteres. Resuma — o detalhe cabe na nota interna.`;
    case 'nota_longa':
      return `A nota interna passa de ${LIMITE_NOTA_INTERNA} caracteres.`;
    case 'cliente_nao_promovido':
      return 'Esta empresa ainda não foi promovida a cliente, então não há implantação a começar. Promova pela ficha do interessado que originou a conta.';
    default:
      return 'Não foi possível gravar. Recarregue a página e tente de novo.';
  }
}

function texto(dados: FormData, nome: string): string {
  const valor = dados.get(nome);
  return typeof valor === 'string' ? valor.trim() : '';
}

/** Campo da regra → campo deste formulário. Fora do mapa vira aviso geral. */
const CAMPO_DA_REGRA: Record<string, string> = {
  motivo: CAMPO_ESTADO_CLIENTE.motivo,
  notaInterna: CAMPO_ESTADO_CLIENTE.notaInterna,
  status: CAMPO_ESTADO_CLIENTE.destino,
};

/**
 * Resultado da regra → estado da tela.
 *
 * A recusa com campo cai no campo; a sem campo, ou a que aponta campo que este
 * formulário não tem, vira mensagem geral — aviso pendurado em campo que não
 * está na tela é aviso que ninguém vê.
 */
function responder(
  resultado: ResultadoCliente,
  tentativa: number,
  camposDaTela: readonly string[],
): EstadoMutacaoCliente {
  if (!resultado.ok) {
    const mensagem = mensagemRecusaCliente(resultado.motivo);
    const campo = resultado.campo ? CAMPO_DA_REGRA[resultado.campo] : undefined;
    if (!campo || !camposDaTela.includes(campo)) return { erro: mensagem, tentativa };
    return { campos: { [campo]: mensagem }, tentativa };
  }
  if (!resultado.alterou) return { semMudanca: true, tentativa };
  return { salvo: true, tentativa };
}

// ---------------------------------------------------------------------------
// Promover a cliente
// ---------------------------------------------------------------------------

/**
 * Promove o interessado ganho a cliente, pela ficha do interessado.
 *
 * A observação do sucesso não é enfeite: promover é o gesto que mais parece
 * "liberar o sistema", e não libera nada. Dito depois do clique, do lado do
 * resultado, ele fecha a dúvida no momento em que ela nasce.
 */
export async function processarPromocaoDeCliente(
  dados: FormData,
  tentativa = Date.now(),
): Promise<EstadoMutacaoCliente> {
  const borda = abrirBordaDoPainel(dados, texto(dados, CAMPO.lead), 'promover', tentativa);
  if (!borda.ok) return borda.estado;

  // A regra lê a ficha de cliente antes de escrevê-la, e essa leitura cobra
  // `cliente.ler` levantando. Conferida aqui para virar frase em vez de
  // exceção — mesma guarda que `processarMudancaDeEstado` já tinha.
  if (!pode(borda.ctx, 'cliente.ler')) {
    return { erro: MENSAGEM_SEM_ACESSO_A_CLIENTES, tentativa };
  }

  const resultado = promoverLeadACliente(
    borda.db,
    borda.ctx,
    { leadId: borda.leadId, organizacao: borda.organizacao },
    borda.contexto,
  );

  // Nenhum campo: o formulário de promoção é um botão, então toda recusa é
  // mensagem geral.
  const estado = responder(resultado, tentativa, []);
  if (!estado.salvo) return estado;

  return {
    ...estado,
    observacao:
      'A empresa continua em Prospect e nenhum acesso ao sistema de leilões foi liberado: isso depende de contrato formalizado e provisionamento.',
  };
}

// ---------------------------------------------------------------------------
// Mudar o estado do cliente
// ---------------------------------------------------------------------------

/**
 * Muda o estado do cliente, pela ficha do cliente.
 *
 * O destino é conferido contra o catálogo **aqui** antes de chegar à regra, por
 * um motivo de forma e não de segurança: `EntradaStatus.para` é tipado como
 * `StatusCliente`, e sem a conferência o texto cru do formulário entraria num
 * lugar que promete ser do catálogo. A regra confere de novo, que é onde a
 * garantia mora.
 */
export async function processarMudancaDeEstado(
  dados: FormData,
  tentativa = Date.now(),
): Promise<EstadoMutacaoCliente> {
  const porteiro = abrirPorteiroDoPainel(dados);
  if (!porteiro.ok) return { erro: porteiro.erro, tentativa };

  const { db, ctx, contexto } = porteiro;

  // Duas conferências e duas frases: quem não abre a carteira e quem a abre
  // sem poder editar precisam pedir permissões diferentes. Mensagem genérica
  // manda a pessoa pedir a errada — defeito real já corrigido em
  // `borda-painel.ts` e em `fluxo-cpf.ts`.
  if (!pode(ctx, 'cliente.ler')) return { erro: MENSAGEM_SEM_ACESSO_A_CLIENTES, tentativa };
  if (!pode(ctx, 'cliente.editar')) {
    return { erro: MENSAGEM_SEM_PERMISSAO_EDITAR_CLIENTE, tentativa };
  }

  const organizacao = texto(dados, CAMPO_ESTADO_CLIENTE.organizacao);
  if (organizacao === '') return { erro: MENSAGEM_EMPRESA_SEM_IDENTIFICACAO, tentativa };

  const destino = texto(dados, CAMPO_ESTADO_CLIENTE.destino);
  if (!eStatusCliente(destino)) {
    return {
      campos: { [CAMPO_ESTADO_CLIENTE.destino]: mensagemRecusaCliente('status_invalido') },
      tentativa,
    };
  }

  const resultado = mudarStatusCliente(
    db,
    ctx,
    {
      organizacao,
      para: destino,
      motivo: texto(dados, CAMPO_ESTADO_CLIENTE.motivo),
      notaInterna: texto(dados, CAMPO_ESTADO_CLIENTE.notaInterna),
    },
    contexto,
  );

  return responder(resultado, tentativa, [
    CAMPO_ESTADO_CLIENTE.destino,
    CAMPO_ESTADO_CLIENTE.motivo,
    CAMPO_ESTADO_CLIENTE.notaInterna,
  ]);
}
