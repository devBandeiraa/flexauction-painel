/**
 * Borda de servidor das três mutações da tela do contrato (tarefa 3.14c,
 * seções 6.4 e 5.4).
 *
 * A regra inteira já existe: `conversao.ts` desde a tarefa 3.14 (19 testes) e
 * `formalizacao.ts` desde a 3.14b (27 testes). Daqui saem só a costura e a
 * tradução — sessão, CSRF, permissão, campos do formulário e a frase que a tela
 * mostra.
 *
 * Até esta tarefa, converter, enviar e registrar aceite **não tinham tela em
 * lugar nenhum**: só um teste as alcançava. Sem elas a parte final da seção 6.4
 * não existe em operação real, e é por isso que a fase 3 não fecha sem esta
 * tarefa.
 *
 * ---------------------------------------------------------------------------
 * De onde vem a organização, e por que não há campo de condição
 * ---------------------------------------------------------------------------
 * Nenhum formulário carrega organização: a conversão manda `propostaId` e a
 * empresa sai de `propostaEOrganizacao`; o envio e o aceite mandam `contratoId`
 * e a empresa sai de `contratoEOrganizacao` (D-100). E nenhuma das três tem
 * campo de condição comercial — prazo, pagamento, reajuste e escopo são
 * herdados por `COLUNAS_HERDADAS`, que é a definição de "sem redigitação" da
 * seção 6.4.
 *
 * ---------------------------------------------------------------------------
 * As quatro permissões, conferidas antes de chamar
 * ---------------------------------------------------------------------------
 * `contrato.editar`, `contrato.ler`, `proposta.ler` e `preco.ler` — as mesmas
 * que `PERMISSOES_CONVERTER` e `PERMISSOES_FORMALIZAR` exigem (D-209), porque o
 * instrumento publica os itens e os dois totais da proposta de origem. A borda
 * confere uma a uma para que a tela diga **qual** falta, em vez de deixar
 * `exigirTodas` levantar com uma frase genérica que manda a pessoa pedir ao
 * administrador a permissão errada.
 */
import type { Banco } from '../db/driver.ts';
import type { Contexto } from '../tenant/contexto.ts';
import type { Ator, Origem } from '../auditoria.ts';
import { pode } from '../auth/rbac.ts';
import { abrirPorteiroDoPainel } from '../painel/porteiro.ts';
import { propostaEOrganizacao } from '../propostas/visao-proposta.ts';
import { contratoEOrganizacao } from './visao-contrato.ts';
import { converterPropostaEmContrato, type MotivoFalhaConversao } from './conversao.ts';
import { retirarVersaoDoContrato, type MotivoFalhaRetirada } from './aditivo.ts';
import {
  enviarContrato,
  registrarAceitePeloPainel,
  LIMITE_DECLARACAO,
  type MotivoFalhaFormalizacao,
} from './formalizacao.ts';
import {
  abrirVersaoDoContrato,
  LIMITE_RESUMO_ALTERACAO,
  VERSOES_MAXIMAS_POR_CONTRATO,
  type MotivoFalhaAditivo,
} from './aditivo.ts';
import {
  CAMPO_ACEITE,
  CAMPO_ADITIVO,
  CAMPO_RETIRADA,
  CAMPO_CONTRATO,
  CAMPO_CONVERSAO,
  type EstadoContrato,
} from './estados-contrato.ts';

export type { EstadoContrato } from './estados-contrato.ts';

export const MENSAGEM_SEM_LEITURA_DE_CONTRATO =
  'Seu perfil não inclui a permissão de ver contratos. Fale com um administrador master.';

export const MENSAGEM_SEM_EDICAO_DE_CONTRATO =
  'Seu perfil não inclui a permissão de editar contratos. Fale com um administrador master.';

export const MENSAGEM_SEM_LEITURA_DE_PROPOSTA_NO_CONTRATO =
  'Formalizar contrato exige a permissão de ver propostas, que o seu perfil não tem: as condições vêm da proposta aceita. Fale com um administrador master.';

/**
 * Quem formaliza contrato vê preço: o instrumento imprime os itens e os dois
 * totais da proposta de origem (D-224 e D-209). A frase diz isso em vez de
 * mandar pedir "acesso a contratos", que a pessoa já tem.
 */
export const MENSAGEM_SEM_PRECO_NO_CONTRATO =
  'Formalizar contrato exige a permissão de ver preços, que o seu perfil não tem: o instrumento publica os valores da proposta. Fale com um administrador master.';

export const MENSAGEM_CONTRATO_FORA_DE_ALCANCE =
  'Este contrato não está mais no seu alcance: ele pode ter sido excluído enquanto a tela estava aberta. Volte para a proposta e abra de novo.';

export const MENSAGEM_CONTRATO_SEM_IDENTIFICACAO =
  'Não entendemos de que contrato era o pedido. Recarregue a página.';

export const MENSAGEM_PROPOSTA_FORA_DE_ALCANCE_NA_CONVERSAO =
  'Esta proposta não está mais no seu alcance: ela pode ter sido excluída enquanto a tela estava aberta. Volte para a ficha e abra de novo.';

export const MENSAGEM_PROPOSTA_SEM_IDENTIFICACAO_NA_CONVERSAO =
  'Não entendemos de que proposta era o pedido de conversão. Recarregue a página.';

/**
 * Frase que a tela mostra para cada recusa da conversão.
 *
 * `contrato_existente` é a única que não é erro: ela significa que o contrato
 * já nasceu — por outra pessoa, ou por esta mesma em outra aba — e a tela leva
 * até ele. Ver `processarConversaoDeProposta`.
 */
export function mensagemRecusaConversao(motivo: MotivoFalhaConversao): string {
  switch (motivo) {
    case 'proposta_inexistente':
      return MENSAGEM_PROPOSTA_FORA_DE_ALCANCE_NA_CONVERSAO;
    case 'proposta_nao_aceita':
      return 'Só proposta aceita vira contrato: é o aceite da empresa que diz o que ela contratou. Registre a resposta da empresa antes de converter.';
    case 'versao_inexistente':
      return 'Esta proposta não tem versão. Recarregue a página.';
    case 'versao_nao_aceita':
      return 'A versão atual desta proposta não é uma versão apresentada e aceita. Se a negociação voltou, o contrato sai da versão que a empresa aceitar.';
    case 'contrato_existente':
      return 'Esta proposta já tem contrato: ele foi criado enquanto a tela estava aberta. Abra o contrato que existe — converter de novo criaria um segundo instrumento, e ninguém saberia qual vale.';
    case 'responsavel_invalido':
      // Sem "e ter a permissão de editar contratos": `conversao.ts` confere
      // `eUsuarioDaFlex` e nada além disso. O seletor só oferece quem tem a
      // permissão, mas a frase descreve a **regra**, não o seletor — prometer
      // uma conferência que o servidor não faz é como a tela passa a mentir
      // (achado 6 da revisão). A amarra no servidor está no backlog.
      return 'Esta pessoa não pode conduzir o contrato: ela precisa ser da equipe da Flex, ativa. Recarregue a página e escolha de novo.';
    case 'codigo_indisponivel':
      return 'Não conseguimos reservar o número do contrato: outra conversão estava acontecendo no mesmo instante. Tente de novo — nada foi gravado.';
    default:
      return 'Não foi possível converter. Recarregue a página e tente de novo.';
  }
}

/**
 * Frase que a tela mostra para cada recusa do envio e do aceite.
 *
 * Toda recusa de estado fala de **tela velha**, e não de erro de digitação: o
 * contrato que esta tela abriu estava em rascunho, e quem o moveu foi outra
 * pessoa — ou esta mesma, em outra aba. Dizer isso é o que faz a releitura
 * parecer resposta e não castigo.
 */
export function mensagemRecusaFormalizacao(motivo: MotivoFalhaFormalizacao): string {
  switch (motivo) {
    case 'contrato_inexistente':
      return MENSAGEM_CONTRATO_FORA_DE_ALCANCE;
    case 'versao_inexistente':
      return 'Este contrato não tem versão. Recarregue a página.';
    case 'versao_congelada':
      return 'Esta versão já foi congelada: o que ela diz é o que foi apresentado à empresa. Para mudar condição, o caminho é um aditivo com aceite novo.';
    case 'contrato_nao_rascunho':
      return 'Este contrato já saiu do rascunho enquanto a tela estava aberta: ele só se apresenta uma vez. Recarregue a página para ver em que estado ele está.';
    case 'proposta_inexistente':
      return 'A versão de proposta de onde este contrato herdou as condições não está mais no alcance. Sem ela não há o que imprimir no instrumento — recarregue a página.';
    case 'sem_itens':
      return 'A versão de proposta de origem está sem item nenhum, então o instrumento não diria o que a empresa paga. Confira a proposta antes de apresentar o contrato.';
    case 'contrato_mudou':
      return 'Alguém mexeu neste contrato enquanto a tela estava aberta, e o documento que íamos guardar já não é o dele. Recarregue a página e confira antes de enviar.';
    case 'versao_nao_enviada':
      return 'Este contrato ainda não foi apresentado à empresa, então não há aceite para registrar. Envie-o primeiro.';
    case 'contrato_nao_aguarda_aceite':
      return 'Este contrato não está aguardando aceite. Recarregue a página para ver em que estado ele está.';
    case 'aceite_existente':
      return 'Esta versão já tem aceite registrado, e aceite não se reescreve: ele é a evidência do que a empresa confirmou.';
    case 'aceite_dispensado':
      return 'Esta versão não exige aceite: ela foi apresentada como instrumento que já vale. Não há aceite a registrar.';
    case 'aceitante_invalido':
      return 'Esta pessoa não pode constar como quem aceitou: ela precisa ter vínculo ativo nesta empresa. Recarregue a página e escolha de novo.';
    case 'aceitante_sem_poder':
      return 'Esta pessoa tem acesso à empresa, mas não o poder de aceitar contrato — ele é do representante legal. Escolha quem assina pela empresa.';
    case 'autoria_invalida':
      return 'Não conseguimos confirmar quem está registrando este ato. Entre de novo e repita — a evidência precisa dizer quem a lançou.';
    case 'origem_invalida':
      return 'Este registro só vale pelo Painel. Recarregue a página e tente de novo.';
    case 'declaracao_longa':
      return `A descrição do aceite passa de ${LIMITE_DECLARACAO} caracteres. Resuma o que foi confirmado.`;
    case 'vigencia_invalida':
      return 'Escolha uma data que exista no calendário para o início da vigência, ou deixe em branco para valer de hoje.';
    case 'vigencia_futura':
      return 'O início da vigência não pode ser no futuro: este campo existe para o aceite que já aconteceu — contrato assinado em papel na semana passada, por exemplo. Deixe em branco para valer de hoje.';
    default:
      return 'Não foi possível gravar. Recarregue a página e tente de novo.';
  }
}

function texto(dados: FormData, nome: string): string {
  const valor = dados.get(nome);
  return typeof valor === 'string' ? valor.trim() : '';
}

/**
 * Sessão, requisição legítima e as quatro permissões.
 *
 * O que as três mutações têm em comum. O alvo — proposta na conversão, contrato
 * nas outras duas — é resolvido por quem chama, porque são tabelas diferentes.
 */
type Porteiro =
  | { ok: true; db: Banco; ctx: Contexto; contexto: { ator: Ator; origem: Origem } }
  | { ok: false; estado: EstadoContrato };

function abrir(dados: FormData, tentativa: number): Porteiro {
  const porteiro = abrirPorteiroDoPainel(dados);
  if (!porteiro.ok) return { ok: false, estado: { erro: porteiro.erro, tentativa } };

  const { db, ctx, contexto } = porteiro;

  // Quatro conferências e quatro frases. Com uma só, quem tem contrato e não
  // tem preço ouviria "peça acesso a contratos" — mandando pedir ao
  // administrador a permissão que já tem. Mesmo achado que já custou correção
  // em `borda-painel.ts`, em `fluxo-cpf.ts` e em `fluxo-proposta.ts`.
  if (!pode(ctx, 'contrato.ler')) {
    return { ok: false, estado: { erro: MENSAGEM_SEM_LEITURA_DE_CONTRATO, tentativa } };
  }
  if (!pode(ctx, 'contrato.editar')) {
    return { ok: false, estado: { erro: MENSAGEM_SEM_EDICAO_DE_CONTRATO, tentativa } };
  }
  if (!pode(ctx, 'proposta.ler')) {
    return { ok: false, estado: { erro: MENSAGEM_SEM_LEITURA_DE_PROPOSTA_NO_CONTRATO, tentativa } };
  }
  if (!pode(ctx, 'preco.ler')) {
    return { ok: false, estado: { erro: MENSAGEM_SEM_PRECO_NO_CONTRATO, tentativa } };
  }

  return { ok: true, db, ctx, contexto };
}

/** O contrato confirmado e a empresa dona, lida do banco. */
type AberturaDoContrato =
  | {
      ok: true;
      db: Banco;
      ctx: Contexto;
      contratoId: string;
      organizacao: string;
      contexto: { ator: Ator; origem: Origem };
    }
  | { ok: false; estado: EstadoContrato };

function abrirContrato(dados: FormData, tentativa: number): AberturaDoContrato {
  const aberta = abrir(dados, tentativa);
  if (!aberta.ok) return aberta;

  const contratoId = texto(dados, CAMPO_CONTRATO.contrato);
  if (contratoId === '') {
    return { ok: false, estado: { erro: MENSAGEM_CONTRATO_SEM_IDENTIFICACAO, tentativa } };
  }

  const alvo = contratoEOrganizacao(aberta.db, aberta.ctx, contratoId);
  if (!alvo) return { ok: false, estado: { erro: MENSAGEM_CONTRATO_FORA_DE_ALCANCE, tentativa } };

  return {
    ok: true,
    db: aberta.db,
    ctx: aberta.ctx,
    contratoId: alvo.id,
    organizacao: alvo.organizationId,
    contexto: aberta.contexto,
  };
}

// ---------------------------------------------------------------------------
// Converter a proposta aceita em contrato (tarefa 3.14)
// ---------------------------------------------------------------------------

/**
 * Cria o contrato a partir da proposta aceita, sem nenhuma condição redigitada.
 *
 * O gesto nasce na coluna de ações da tela da proposta, e o formulário manda só
 * a proposta e, opcional, o responsável. Devolve `contratoId` para a tela abrir
 * o contrato: a pessoa pediu um contrato, e fazê-la procurá-lo seria devolver
 * trabalho.
 *
 * **A recusa por contrato já existente também devolve o id.** Dois cliques
 * simultâneos, ou duas abas, chegam aqui e um dos dois perde a corrida — e o
 * que ele precisa é do caminho até o contrato que ganhou, não de uma mensagem
 * sem saída.
 */
export async function processarConversaoDeProposta(
  dados: FormData,
  tentativa = Date.now(),
): Promise<EstadoContrato> {
  const aberta = abrir(dados, tentativa);
  if (!aberta.ok) return aberta.estado;

  const propostaId = texto(dados, CAMPO_CONVERSAO.proposta);
  if (propostaId === '') {
    return { erro: MENSAGEM_PROPOSTA_SEM_IDENTIFICACAO_NA_CONVERSAO, tentativa };
  }
  const alvo = propostaEOrganizacao(aberta.db, aberta.ctx, propostaId);
  if (!alvo) return { erro: MENSAGEM_PROPOSTA_FORA_DE_ALCANCE_NA_CONVERSAO, tentativa };

  const responsavel = texto(dados, CAMPO_CONVERSAO.responsavel);
  const resultado = converterPropostaEmContrato(
    aberta.db,
    aberta.ctx,
    {
      organizacao: alvo.organizationId,
      propostaId: alvo.id,
      // Vazio é "herde o da proposta", que é o que a regra faz com ausente.
      responsavelUserId: responsavel === '' ? null : responsavel,
    },
    aberta.contexto,
  );

  if (!resultado.ok) {
    const mensagem = mensagemRecusaConversao(resultado.motivo);
    const campo =
      resultado.campo === 'responsavelUserId' ? CAMPO_CONVERSAO.responsavel : undefined;
    const estado: EstadoContrato = campo
      ? { campos: { [campo]: mensagem }, tentativa }
      : { erro: mensagem, tentativa };
    // O id do contrato que ganhou a corrida, para a tela oferecer o caminho.
    return resultado.contratoId ? { ...estado, contratoId: resultado.contratoId } : estado;
  }

  return {
    salvo: true,
    tentativa,
    contratoId: resultado.contratoId,
    observacao:
      `O contrato ${resultado.codigo} nasceu em rascunho, com as condições da proposta aceita — ` +
      'nenhuma delas foi digitada de novo. Nada foi apresentado à empresa, nenhuma cobrança foi ' +
      'criada e nenhum acesso ao sistema de leilões foi liberado.',
  };
}

// ---------------------------------------------------------------------------
// Apresentar o contrato: congelar, gravar o documento e enviar (tarefa 3.14b)
// ---------------------------------------------------------------------------

/**
 * Congela a versão atual, grava o documento imutável e apresenta o contrato.
 *
 * A observação do êxito diz as duas coisas que a pessoa precisa saber e que a
 * tela não mostra sozinha: a versão virou registro imutável com impressão
 * digital, e apresentar não é contratar — o contrato vigora com o aceite.
 *
 * **Não promete e-mail**: a entrega do arquivo à empresa depende de fornecedor
 * que ainda não existe (pendência humana), e a leitura pela Central é a tarefa
 * 4.10.
 */
export async function processarEnvioDoContrato(
  dados: FormData,
  tentativa = Date.now(),
): Promise<EstadoContrato> {
  const aberta = abrirContrato(dados, tentativa);
  if (!aberta.ok) return aberta.estado;

  const resultado = await enviarContrato(
    aberta.db,
    aberta.ctx,
    { organizacao: aberta.organizacao, contratoId: aberta.contratoId },
    aberta.contexto,
  );

  if (!resultado.ok) {
    return { erro: mensagemRecusaFormalizacao(resultado.motivo), tentativa };
  }

  return {
    salvo: true,
    tentativa,
    contratoId: resultado.contratoId,
    observacao:
      resultado.status === 'AGUARDANDO_ACEITE'
        ? 'A versão está congelada e o documento foi guardado com impressão digital: ele é o ' +
          'instrumento apresentado e não muda mais. O contrato só vigora com o aceite da empresa, ' +
          'e nenhum acesso ao sistema de leilões foi liberado.'
        : 'A versão está congelada e o documento foi guardado com impressão digital. Esta versão ' +
          'não exige aceite, então não há aceite a registrar — e nenhum acesso ao sistema de ' +
          'leilões foi liberado.',
  };
}

// ---------------------------------------------------------------------------
// Registrar, pelo Painel, o aceite recebido fora da plataforma (tarefa 3.14b)
// ---------------------------------------------------------------------------

/** Os dois campos que a regra pode recusar apontando o nome. */
const CAMPOS_DO_ACEITE: Record<string, string> = {
  aceitanteUserId: CAMPO_ACEITE.aceitante,
  declaracao: CAMPO_ACEITE.declaracao,
  vigenciaInicioEm: CAMPO_ACEITE.vigenciaInicio,
};

/**
 * Registra o aceite da empresa com origem `PAINEL` e leva o contrato a `ATIVO`.
 *
 * Este é o caminho da transcrição: a equipe lança um aceite que aconteceu fora
 * da tela. O caminho normal — a pessoa da empresa aceitando na própria conta,
 * com IP e agente — é a tarefa 4.10, na Central; a porta de assinatura
 * eletrônica é a 4.12.
 *
 * A observação do êxito carrega a regra que não se negocia da seção 2: contrato
 * ativo **não** libera o sistema de leilões. Sem esta frase, a tela deixaria a
 * pessoa supor que o aceite liberou algo, e ela iria procurar na Central um
 * acesso que depende também de implantação liberada e permissão individual.
 */
export async function processarAceiteDoContrato(
  dados: FormData,
  tentativa = Date.now(),
): Promise<EstadoContrato> {
  const aberta = abrirContrato(dados, tentativa);
  if (!aberta.ok) return aberta.estado;

  const aceitante = texto(dados, CAMPO_ACEITE.aceitante);
  if (aceitante === '') {
    return {
      campos: {
        [CAMPO_ACEITE.aceitante]:
          'Escolha quem aceitou pela empresa: a evidência precisa dizer quem confirmou.',
      },
      tentativa,
    };
  }

  const resultado = registrarAceitePeloPainel(
    aberta.db,
    aberta.ctx,
    {
      organizacao: aberta.organizacao,
      contratoId: aberta.contratoId,
      aceitanteUserId: aceitante,
      declaracao: texto(dados, CAMPO_ACEITE.declaracao),
      vigenciaInicioEm: texto(dados, CAMPO_ACEITE.vigenciaInicio),
    },
    aberta.contexto,
  );

  if (!resultado.ok) {
    const mensagem = mensagemRecusaFormalizacao(resultado.motivo);
    const campo = resultado.campo ? CAMPOS_DO_ACEITE[resultado.campo] : undefined;
    if (!campo) return { erro: mensagem, tentativa };
    return { campos: { [campo]: mensagem }, tentativa };
  }

  return {
    salvo: true,
    tentativa,
    contratoId: resultado.contratoId,
    // Duas frases, porque são dois fatos diferentes: o aceite do
    // instrumento original ativa o contrato e calcula a vigência; o aceite do
    // aditivo não muda o estado de um contrato que já vigora — dizer "o
    // contrato está ativo com a vigência calculada do prazo" ali seria a tela
    // afirmando uma mudança que não houve (tarefa 4.11).
    observacao: resultado.ativou
      ? 'O aceite ficou registrado com quem confirmou, quem transcreveu, a data e a impressão ' +
        'digital do documento aceito, e o contrato está ativo com a vigência calculada do prazo. ' +
        'Contrato ativo não libera o sistema de leilões: isso depende de implantação liberada e ' +
        'permissão individual.'
      : 'O aceite da versão nova ficou registrado com quem confirmou, quem transcreveu, a data e ' +
        'a impressão digital do documento aceito. O contrato seguia em vigor e segue: o que mudou ' +
        'é que as condições desta versão passam a valer.',
  };
}

// ---------------------------------------------------------------------------
// Abrir aditivo ou renovação (tarefa 4.11)
// ---------------------------------------------------------------------------

/** Frase que a tela mostra para cada recusa da abertura de versão nova. */
export function mensagemRecusaAditivo(motivo: MotivoFalhaAditivo): string {
  switch (motivo) {
    case 'contrato_inexistente':
      return MENSAGEM_CONTRATO_FORA_DE_ALCANCE;
    case 'contrato_nao_vigente':
      return 'Aditivo é de contrato em vigor. Este não está ativo — recarregue a página para ver em que estado ele está.';
    case 'versao_aberta_existente':
      return 'Este contrato já tem uma versão em redação: trabalhe nela, ou apresente-a, antes de abrir outra.';
    case 'aceite_pendente':
      return 'A versão apresentada ainda espera o aceite da empresa, e enquanto ele não vem a etapa contratual fica bloqueada: um aditivo por vez, senão ninguém sabe o que a empresa aceitou.';
    case 'versoes_demais':
      return `Este contrato chegou a ${VERSOES_MAXIMAS_POR_CONTRATO} versões. Contrato com tantos aditivos é outro contrato: converta uma proposta nova.`;
    case 'tipo_invalido':
      return 'Escolha se esta versão é um aditivo, que muda condição, ou uma renovação, que prorroga.';
    case 'resumo_ausente':
      return 'Diga o que esta versão muda em relação à anterior: sem isso, quem ler o contrato depois terá de comparar duas versões coluna por coluna.';
    case 'resumo_longo':
      return `O resumo da alteração passa de ${LIMITE_RESUMO_ALTERACAO} caracteres. O detalhe inteiro é o documento; aqui vai o resumo.`;
    case 'proposta_inexistente':
      return 'Esta proposta não está no alcance desta empresa. Recarregue a página e escolha de novo.';
    case 'proposta_nao_aceita':
      return 'O aditivo nasce de proposta aceita: mudar condição de contrato vigente é negociação, e negociação tem documento apresentado e resposta registrada.';
    case 'versao_nao_aceita':
      return 'A versão atual desta proposta não está congelada e aceita. Apresente a proposta e registre a resposta da empresa antes de abrir o aditivo.';
    case 'proposta_ja_usada':
      return 'Esta proposta já originou um instrumento: ela não pode valer duas vezes. Monte uma proposta nova para a alteração.';
    case 'dispensa_indevida':
      return 'Este aditivo muda condição do contrato, e condição nova só passa a valer com o "sim" da empresa. Dispensar o aceite é para o aditivo que não muda obrigação — correção de redação ou dado cadastral.';
    default:
      return 'Não foi possível abrir a versão nova. Recarregue a página e tente de novo.';
  }
}

/** Nome do campo do formulário para cada campo recusado pela regra. */
const CAMPOS_DO_ADITIVO: Record<string, string> = {
  tipo: CAMPO_ADITIVO.tipo,
  alteracaoResumo: CAMPO_ADITIVO.resumo,
  propostaId: CAMPO_ADITIVO.proposta,
  exigeAceite: CAMPO_ADITIVO.exigeAceite,
};

/**
 * Abre a versão seguinte do contrato — aditivo ou renovação (seção 5.4:
 * "permitir aditivos e novas versões, mantendo histórico e exigindo novo aceite
 * quando aplicável").
 *
 * A versão nasce aberta: apresentar continua sendo o gesto seguinte, com o
 * mesmo botão do instrumento original. A empresa não vê nada ainda, e é por
 * isso que a observação da resposta diz o que falta — abrir não apresenta, e
 * apresentar não é aceitar.
 */
export async function processarAberturaDeAditivo(
  dados: FormData,
  tentativa = Date.now(),
): Promise<EstadoContrato> {
  const aberta = abrirContrato(dados, tentativa);
  if (!aberta.ok) return aberta.estado;

  const resultado = abrirVersaoDoContrato(
    aberta.db,
    aberta.ctx,
    {
      organizacao: aberta.organizacao,
      contratoId: aberta.contratoId,
      tipo: texto(dados, CAMPO_ADITIVO.tipo),
      propostaId: texto(dados, CAMPO_ADITIVO.proposta),
      alteracaoResumo: texto(dados, CAMPO_ADITIVO.resumo),
      // Caixa desmarcada chega **ausente** do formulário, e requisição montada
      // à mão também. O campo oculto `exigeAceiteEnviado` separa os dois casos
      // (achado 2 da revisão da 4.11): sem ele, a borda lia "não mandou nada"
      // como "dispensa o aceite" — o avesso do padrão de `EntradaAditivo`.
      exigeAceite:
        dados.get(CAMPO_ADITIVO.exigeAceiteEnviado) === null
          ? true
          : dados.get(CAMPO_ADITIVO.exigeAceite) !== null,
    },
    aberta.contexto,
  );

  if (!resultado.ok) {
    const mensagem = mensagemRecusaAditivo(resultado.motivo);
    const campo = resultado.campo ? CAMPOS_DO_ADITIVO[resultado.campo] : undefined;
    if (!campo) return { erro: mensagem, tentativa };
    return { campos: { [campo]: mensagem }, tentativa };
  }

  return {
    salvo: true,
    tentativa,
    contratoId: resultado.contratoId,
    observacao:
      `Versão ${resultado.numero} aberta, com as condições herdadas da proposta aceita. ` +
      'A empresa ainda não a vê: ela passa a ser o instrumento apresentado quando você clicar ' +
      'em “Apresentar à empresa”. Até o aceite da versão nova, o que vale é a versão anterior.',
  };
}

/** Mensagem de recusa da retirada, no vocabulário de quem está na tela. */
export function mensagemRecusaRetirada(motivo: MotivoFalhaRetirada): string {
  switch (motivo) {
    case 'contrato_inexistente':
      return 'Este contrato não está mais ao seu alcance. Recarregue a página.';
    case 'contrato_nao_vigente':
      return 'Só se retira versão de contrato em vigor. Recarregue a página para ver em que estado ele está.';
    case 'versao_original':
      return 'A versão original do contrato não se retira: é ela que faz o contrato valer. O caminho para encerrar o contrato é a rescisão.';
    case 'versao_ja_aceita':
      return 'Esta versão já tem o aceite da empresa, e aceite é evidência: não se desfaz. Para mudar o que foi acordado, abra um aditivo novo.';
    case 'motivo_ausente':
      return 'Diga por que a versão está sendo retirada. O motivo fica no histórico, e é ele que explica a lacuna entre duas versões.';
    case 'motivo_longo':
      return 'O motivo da retirada ficou longo demais. Resuma em poucas linhas.';
    case 'autoria_invalida':
      return 'Não conseguimos confirmar quem está registrando este ato. Entre de novo e repita.';
    default:
      return 'Não foi possível retirar a versão. Recarregue a página e tente de novo.';
  }
}

/**
 * Retira a versão apresentada que ficou sem resposta, devolvendo a vigência à
 * versão anterior (achado 3 da revisão da 4.11).
 *
 * É a saída do contrato travado: sem ela, aditivo apresentado e nunca aceito
 * deixava o contrato vigente sem nenhum ato contratual possível.
 */
export async function processarRetiradaDeVersao(
  dados: FormData,
  tentativa = Date.now(),
): Promise<EstadoContrato> {
  const aberta = abrirContrato(dados, tentativa);
  if (!aberta.ok) return aberta.estado;

  const resultado = retirarVersaoDoContrato(
    aberta.db,
    aberta.ctx,
    {
      organizacao: aberta.organizacao,
      contratoId: aberta.contratoId,
      motivo: texto(dados, CAMPO_RETIRADA.motivo),
    },
    aberta.contexto,
  );

  if (!resultado.ok) {
    const mensagem = mensagemRecusaRetirada(resultado.motivo);
    if (resultado.campo !== 'motivo') return { erro: mensagem, tentativa };
    return { campos: { [CAMPO_RETIRADA.motivo]: mensagem }, tentativa };
  }

  return {
    salvo: true,
    tentativa,
    contratoId: resultado.contratoId,
    observacao:
      `Versão retirada. O contrato continua em vigor pelas condições da versão ` +
      `${resultado.numeroVigente}, que volta a ser a atual. A versão retirada e o motivo ` +
      'ficam no histórico — retirar não apaga o que foi apresentado.',
  };
}
