/**
 * Borda de servidor das cinco mutações da tela do construtor de proposta
 * (tarefa 3.11b, seção 6.4).
 *
 * A regra inteira já existe em `montagem.ts` desde a tarefa 3.11, com 59
 * testes: o número `PROP-AAAA-NNNN`, a versão 1 criada junto, os dois totais
 * somados na leitura, o teto de 200 itens, a versão congelada que recusa toda
 * escrita, as sete condições e a trilha dentro da transação. Daqui saem só a
 * costura e a tradução — sessão, CSRF, permissão, campos do formulário e a
 * frase que a tela mostra.
 *
 * Até esta tarefa as seis funções de `montagem.ts` **não tinham tela em lugar
 * nenhum**: só um teste as alcançava. Sem elas a seção 6.4 não existe em
 * operação real, e é por isso que a fase 3 não fecha sem esta tarefa.
 *
 * ---------------------------------------------------------------------------
 * De onde vem a organização
 * ---------------------------------------------------------------------------
 * **Nenhum formulário desta tela carrega organização.** As quatro mutações da
 * tela mandam `propostaId` e a empresa sai de `propostaEOrganizacao`; a
 * criação manda `leadId` e a empresa sai do lead, por `abrirBordaDoPainel`.
 * Trocar um campo escondido no navegador não alcança a empresa de outro: o id
 * que o formulário manda é de proposta ou de lead, e a organização dona de
 * cada um é lida no servidor (D-100).
 *
 * ---------------------------------------------------------------------------
 * `preco.ler` em toda função
 * ---------------------------------------------------------------------------
 * Todas as funções de `montagem.ts` exigem `preco.ler` além de `proposta.*`
 * (D-209), porque toda leitura e toda escrita delas carrega valor. Esta borda
 * confere as duas antes de chamar, para que a tela diga qual permissão falta
 * em vez de deixar `exigirTodas` levantar — e porque quem tem `proposta.editar`
 * sem `preco.ler` precisa saber que é o preço que lhe falta.
 */
import type { Banco } from '../db/driver.ts';
import type { Contexto } from '../tenant/contexto.ts';
import type { Ator, Origem } from '../auditoria.ts';
import { pode } from '../auth/rbac.ts';
import { abrirPorteiroDoPainel } from '../painel/porteiro.ts';
import { abrirBordaDoPainel } from '../crm/borda-painel.ts';
import { propostaEOrganizacao } from './visao-proposta.ts';
import { abrirVersaoNova, enviarProposta, registrarDecisaoDaProposta } from './ciclo.ts';
import {
  adicionarItem,
  atualizarItem,
  atualizarProposta,
  criarProposta,
  definirCondicoes,
  removerItem,
  type MotivoFalhaProposta,
  type ResultadoProposta,
} from './montagem.ts';
import { reaisParaCentavos } from '../dominio/dinheiro.ts';
import {
  DIA_VENCIMENTO_MAXIMO,
  DIA_VENCIMENTO_MINIMO,
  ITENS_MAXIMOS_POR_VERSAO,
  LIMITE_CONDICOES_PAGAMENTO,
  LIMITE_DESCRICAO_ITEM,
  LIMITE_DETALHE_ITEM,
  LIMITE_ESCOPO_PROPOSTA,
  LIMITE_TITULO_PROPOSTA,
  PRAZO_MESES_MAXIMO,
  QUANTIDADE_ITEM_MAXIMA,
} from '../dominio/proposta.ts';
import {
  CAMPO_CICLO,
  CAMPO_CONDICOES,
  CAMPO_ITEM,
  CAMPO_NOVA_PROPOSTA,
  CAMPO_PROPOSTA,
  type EstadoProposta,
} from './estados-proposta.ts';

export type { EstadoProposta } from './estados-proposta.ts';

export const MENSAGEM_SEM_LEITURA_DE_PROPOSTA =
  'Seu perfil não inclui a permissão de ver propostas. Fale com um administrador master.';

export const MENSAGEM_SEM_EDICAO_DE_PROPOSTA =
  'Seu perfil não inclui a permissão de editar propostas. Fale com um administrador master.';

/**
 * Quem monta proposta vê preço: a frase diz isso em vez de mandar a pessoa
 * pedir "acesso a propostas", que ela já tem.
 */
export const MENSAGEM_SEM_PRECO =
  'Montar proposta exige a permissão de ver preços, que o seu perfil não tem. Fale com um administrador master.';

export const MENSAGEM_PROPOSTA_FORA_DE_ALCANCE =
  'Esta proposta não está mais no seu alcance: ela pode ter sido excluída enquanto a tela estava aberta. Volte para a lista e abra de novo.';

export const MENSAGEM_PROPOSTA_SEM_IDENTIFICACAO =
  'Não entendemos de que proposta era o pedido. Recarregue a página.';

/**
 * Frase que a tela mostra para cada recusa da regra.
 *
 * Toda recusa de versão congelada fala de **tela velha**, e não de erro de
 * digitação: a versão que esta tela abriu estava aberta, e quem a congelou foi
 * outra pessoa — ou esta mesma, em outra aba. Dizer isso é o que faz a
 * releitura parecer resposta e não castigo.
 */
export function mensagemRecusaProposta(motivo: MotivoFalhaProposta): string {
  switch (motivo) {
    case 'proposta_inexistente':
      return MENSAGEM_PROPOSTA_FORA_DE_ALCANCE;
    case 'lead_inexistente':
      return 'Este cadastro não está mais no seu alcance: ele pode ter sido excluído enquanto a tela estava aberta. Volte para a fila e abra de novo.';
    case 'lead_nao_negociavel':
      return 'Cadastro em rascunho, perdido ou arquivado não recebe proposta: no primeiro a empresa nem terminou de preencher, e nos outros dois a negociação acabou. Reabra o cadastro antes de montar uma.';
    case 'versao_inexistente':
      return 'Esta proposta não tem versão aberta. Recarregue a página.';
    case 'versao_congelada':
      return 'Esta versão já foi congelada e não aceita mais alteração: o que ela diz é o que foi apresentado. Abra uma versão nova para mudar condição ou item.';
    case 'titulo_obrigatorio':
      return 'Escreva o título: é por ele que a proposta é reconhecida na lista.';
    case 'titulo_longo':
      return `O título passa de ${LIMITE_TITULO_PROPOSTA} caracteres. Resuma — o detalhe cabe no escopo.`;
    case 'responsavel_invalido':
      return 'Esta pessoa não pode receber a proposta: ela precisa ser da equipe da Flex e ter a permissão de editar propostas. Recarregue a página e escolha de novo.';
    case 'prazo_invalido':
      return `O prazo é em meses, de 1 a ${PRAZO_MESES_MAXIMO}. Deixe em branco se ainda não está definido.`;
    case 'fidelidade_invalida':
      // Sem "não pode passar do prazo": fidelidade acima do prazo **grava** e
      // vira pendência de montagem, porque montar é incremental e travar o
      // par faria metade dos envios serem recusados por um lado que a pessoa
      // ainda estava escrevendo. Prometer recusa aqui seria afirmar o que a
      // regra não faz.
      return `A fidelidade é em meses, de 0 a ${PRAZO_MESES_MAXIMO}. Escreva 0 para declarar que não há fidelidade.`;
    case 'periodicidade_invalida':
      return 'Não entendemos a periodicidade escolhida. Recarregue a página e escolha de novo.';
    case 'dia_vencimento_invalido':
      return `O dia do vencimento vai de ${DIA_VENCIMENTO_MINIMO} a ${DIA_VENCIMENTO_MAXIMO} — acima de ${DIA_VENCIMENTO_MAXIMO} não existe em fevereiro.`;
    case 'indice_invalido':
      return 'Não entendemos o índice escolhido. Recarregue a página e escolha de novo.';
    case 'reajuste_periodicidade_invalida':
      return `A periodicidade do reajuste é em meses, de 1 a ${PRAZO_MESES_MAXIMO}, e só existe quando há índice. Sem reajuste, deixe em branco.`;
    case 'reajuste_observacao_obrigatoria':
      return 'Com o índice “Outro”, escreva qual é: o contrato precisa dizer por que o valor muda.';
    case 'validade_invalida':
      return 'Escolha uma data válida para a validade, ou deixe em branco se a proposta não tem prazo para resposta.';
    case 'texto_longo':
      return `Este texto passou do limite (escopo: ${LIMITE_ESCOPO_PROPOSTA} caracteres; condições de pagamento: ${LIMITE_CONDICOES_PAGAMENTO}). Resuma.`;
    case 'categoria_invalida':
      return 'Não entendemos a categoria do item. Recarregue a página e escolha de novo.';
    case 'recorrencia_invalida':
      return 'Escolha se a cobrança é única ou mensal: é isso que separa os dois totais da proposta.';
    case 'descricao_obrigatoria':
      return 'Escreva a descrição do item: é a linha que a empresa vai ler na proposta.';
    case 'descricao_longa':
      return `A descrição passa de ${LIMITE_DESCRICAO_ITEM} caracteres. Resuma — o resto cabe no detalhe.`;
    case 'detalhe_longo':
      return `O detalhe passa de ${LIMITE_DETALHE_ITEM} caracteres.`;
    case 'quantidade_invalida':
      return `A quantidade é um número inteiro de 1 a ${QUANTIDADE_ITEM_MAXIMA}.`;
    case 'ordem_invalida':
      return 'A posição é um número inteiro. Deixe em branco para o item ir para o fim da lista.';
    case 'valor_invalido':
      return 'Escreva o valor em reais, como 1.200,00. Zero não vale: item que não soma nada não é linha de proposta.';
    case 'sinal_do_desconto':
      return 'Desconto é valor negativo, e só desconto: escreva -1.200,00 na linha de desconto, e valor positivo nas outras. Não corrigimos o sinal por conta própria porque valor positivo numa linha de desconto é tão provavelmente categoria trocada quanto sinal esquecido.';
    case 'item_inexistente':
      return 'Este item não está mais na versão: ele pode ter sido removido enquanto a tela estava aberta. A lista acima já é a de agora.';
    case 'itens_demais':
      return `Esta versão já tem ${ITENS_MAXIMOS_POR_VERSAO} itens, que é o teto. Agrupe linhas parecidas ou abra uma versão nova.`;
    case 'montagem_pendente':
      return 'Esta versão ainda não está pronta para ser apresentada: o quadro “O que falta” ao lado lista o que impede. Congelar é definitivo, então a conferência é antes.';
    case 'montagem_mudou':
      return 'Alguém mexeu nesta versão enquanto a tela estava aberta, e o documento que íamos guardar já não é o dela. Recarregue a página e confira antes de enviar.';
    case 'versao_nao_enviada':
      return 'Esta versão ainda não foi apresentada à empresa, então não há resposta para registrar. Envie-a primeiro.';
    case 'decisao_ja_registrada':
      return 'Esta versão já tem desfecho registrado, e desfecho não se reescreve: ele é a evidência da resposta da empresa. Se a negociação voltou, abra uma versão nova.';
    case 'decisao_invalida':
      return 'Não entendemos qual desfecho registrar. Recarregue a página e escolha de novo.';
    case 'decisao_motivo_obrigatorio':
      return 'Escreva por que a empresa recusou: é o que a conciliação e o relatório de perdas vão ler meses depois.';
    case 'validade_nao_vencida':
      return 'Esta proposta não expirou: ou ela não tem data de validade, ou a data ainda não passou. Proposta que ainda vale e não vai andar se registra como recusada, com o motivo.';
    case 'proposta_aceita':
      return 'Esta proposta foi aceita, e proposta aceita não se revisa: mudar o que a empresa já aceitou é aditivo de contrato, com aceite novo. A versão aceita fica como está.';
    case 'versao_aberta_existente':
      return 'A versão atual ainda está aberta: é nela que se mexe. Versão nova só faz sentido depois de a atual ter sido apresentada.';
    case 'versoes_demais':
      return 'Esta proposta já chegou ao teto de versões. A essa altura, o que a negociação pede é uma proposta nova.';
    default:
      return 'Não foi possível gravar. Recarregue a página e tente de novo.';
  }
}

function texto(dados: FormData, nome: string): string {
  const valor = dados.get(nome);
  return typeof valor === 'string' ? valor.trim() : '';
}

/**
 * Campo do formulário, ou `undefined` quando ele não veio.
 *
 * A diferença importa: `montagem.ts` implementa "campo ausente é campo
 * intocado", e `''` é "apague este valor". Mandar `''` onde o formulário não
 * tinha o campo apagaria dado que ninguém pediu para apagar — foi o cuidado
 * que a 3.11 pagou com uma correção.
 */
function campoOuAusente(dados: FormData, nome: string): string | undefined {
  return dados.has(nome) ? texto(dados, nome) : undefined;
}

/**
 * Resultado da regra → estado da tela.
 *
 * A recusa com campo cai no campo; a sem campo, ou a que aponta campo que este
 * formulário não tem, vira mensagem geral — aviso pendurado em campo que não
 * está na tela é aviso que ninguém vê.
 */
function responder(
  resultado: ResultadoProposta,
  tentativa: number,
  deRegraParaTela: Record<string, string>,
): EstadoProposta {
  if (!resultado.ok) {
    const mensagem = mensagemRecusaProposta(resultado.motivo);
    const campo = resultado.campo ? deRegraParaTela[resultado.campo] : undefined;
    if (!campo) return { erro: mensagem, tentativa };
    return { campos: { [campo]: mensagem }, tentativa };
  }
  if (!resultado.alterou) return { semMudanca: true, tentativa };
  return { salvo: true, tentativa, ...(resultado.itemId ? { itemId: resultado.itemId } : {}) };
}

/**
 * Sessão, requisição legítima, as duas permissões e a proposta confirmada.
 *
 * O que as quatro mutações da tela têm em comum. Devolve a organização dona
 * **lida do banco**, que é o que `montagem.ts` recebe em `entrada.organizacao`.
 */
type AberturaDaProposta =
  | {
      ok: true;
      db: Banco;
      ctx: Contexto;
      propostaId: string;
      organizacao: string;
      contexto: { ator: Ator; origem: Origem };
    }
  | { ok: false; estado: EstadoProposta };

function abrirProposta(dados: FormData, tentativa: number): AberturaDaProposta {
  const porteiro = abrirPorteiroDoPainel(dados);
  if (!porteiro.ok) return { ok: false, estado: { erro: porteiro.erro, tentativa } };

  const { db, ctx, contexto } = porteiro;

  // Três conferências e três frases. Com uma só, quem tem proposta e não tem
  // preço ouviria "peça acesso a propostas" — mandando pedir ao administrador
  // a permissão que já tem. Mesmo achado que já custou correção em
  // `borda-painel.ts` e em `fluxo-cpf.ts`.
  if (!pode(ctx, 'proposta.ler')) return { ok: false, estado: { erro: MENSAGEM_SEM_LEITURA_DE_PROPOSTA, tentativa } };
  if (!pode(ctx, 'proposta.editar')) return { ok: false, estado: { erro: MENSAGEM_SEM_EDICAO_DE_PROPOSTA, tentativa } };
  if (!pode(ctx, 'preco.ler')) return { ok: false, estado: { erro: MENSAGEM_SEM_PRECO, tentativa } };

  const propostaId = texto(dados, CAMPO_PROPOSTA.proposta);
  if (propostaId === '') {
    return { ok: false, estado: { erro: MENSAGEM_PROPOSTA_SEM_IDENTIFICACAO, tentativa } };
  }

  const alvo = propostaEOrganizacao(db, ctx, propostaId);
  if (!alvo) return { ok: false, estado: { erro: MENSAGEM_PROPOSTA_FORA_DE_ALCANCE, tentativa } };

  return {
    ok: true,
    db,
    ctx,
    propostaId: alvo.id,
    organizacao: alvo.organizationId,
    contexto,
  };
}

// ---------------------------------------------------------------------------
// Criar a proposta, pela ficha do interessado
// ---------------------------------------------------------------------------

const CAMPOS_DA_CRIACAO: Record<string, string> = {
  titulo: CAMPO_NOVA_PROPOSTA.titulo,
};

/**
 * Cria a proposta a partir do cadastro de origem.
 *
 * O gesto nasce na ficha do interessado e passa por `abrirBordaDoPainel`, como
 * a promoção a cliente: o formulário manda só o id do lead, e a organização
 * dona é lida do próprio lead.
 *
 * A permissão da borda é `propor`, que mapeia para `proposta.editar`;
 * `lead.ler` continua exigido por ela, e é certo que continue — quem monta
 * proposta está decidindo sobre um cadastro que precisa poder ler. `proposta.ler`
 * e `preco.ler` são conferidas aqui, depois, porque a borda confere uma
 * permissão por vez — e cada uma tem a sua frase, pela razão escrita em
 * `abrirProposta`. Sem a conferência de `proposta.ler`, o perfil que não a tem
 * receberia 500 em vez da frase, porque `criarProposta` a exige desde a
 * tarefa 3.15 (D-248): é o mesmo defeito que a revisão da 3.14c achou na tela
 * do contrato.
 *
 * Devolve `propostaId` para a tela abrir o construtor: a pessoa pediu uma
 * proposta, e fazê-la procurar na lista a proposta que ela acabou de criar
 * seria devolver trabalho.
 */
export async function processarCriacaoDeProposta(
  dados: FormData,
  tentativa = Date.now(),
): Promise<EstadoProposta> {
  const borda = abrirBordaDoPainel(dados, texto(dados, CAMPO_NOVA_PROPOSTA.lead), 'propor', tentativa);
  if (!borda.ok) return borda.estado;

  if (!pode(borda.ctx, 'proposta.ler')) {
    return { erro: MENSAGEM_SEM_LEITURA_DE_PROPOSTA, tentativa };
  }
  if (!pode(borda.ctx, 'preco.ler')) return { erro: MENSAGEM_SEM_PRECO, tentativa };

  const resultado = criarProposta(
    borda.db,
    borda.ctx,
    {
      organizacao: borda.organizacao,
      titulo: texto(dados, CAMPO_NOVA_PROPOSTA.titulo),
      leadId: borda.leadId,
    },
    borda.contexto,
  );

  const estado = responder(resultado, tentativa, CAMPOS_DA_CRIACAO);
  if (!estado.salvo || !resultado.ok) return estado;

  return {
    ...estado,
    propostaId: resultado.propostaId,
    observacao:
      'A proposta nasce em rascunho, com a versão 1 aberta. Nada foi enviado à empresa e nenhum acesso ao sistema de leilões foi liberado.',
  };
}

// ---------------------------------------------------------------------------
// Identidade: título e responsável
// ---------------------------------------------------------------------------

const CAMPOS_DA_IDENTIDADE: Record<string, string> = {
  titulo: CAMPO_PROPOSTA.titulo,
  responsavelUserId: CAMPO_PROPOSTA.responsavel,
};

/**
 * Título e responsável. As duas únicas colunas da proposta que a tela edita —
 * `codigo` nunca muda (já circulou por e-mail) e `status` é a tarefa 3.12.
 *
 * Esta é a única das quatro que continua valendo depois do envio: corrigir
 * erro de digitação no título ou passar a negociação para outra pessoa não
 * muda o que foi apresentado. O que foi apresentado é a versão, e a versão
 * congelada o banco protege.
 */
export async function processarIdentidadeDaProposta(
  dados: FormData,
  tentativa = Date.now(),
): Promise<EstadoProposta> {
  const aberta = abrirProposta(dados, tentativa);
  if (!aberta.ok) return aberta.estado;

  const resultado = atualizarProposta(
    aberta.db,
    aberta.ctx,
    {
      organizacao: aberta.organizacao,
      propostaId: aberta.propostaId,
      titulo: campoOuAusente(dados, CAMPO_PROPOSTA.titulo),
      responsavelUserId: campoOuAusente(dados, CAMPO_PROPOSTA.responsavel),
    },
    aberta.contexto,
  );

  return responder(resultado, tentativa, CAMPOS_DA_IDENTIDADE);
}

// ---------------------------------------------------------------------------
// As sete condições comerciais
// ---------------------------------------------------------------------------

const CAMPOS_DAS_CONDICOES: Record<string, string> = {
  prazoMeses: CAMPO_CONDICOES.prazoMeses,
  fidelidadeMeses: CAMPO_CONDICOES.fidelidadeMeses,
  periodicidade: CAMPO_CONDICOES.periodicidade,
  diaVencimento: CAMPO_CONDICOES.diaVencimento,
  condicoesPagamento: CAMPO_CONDICOES.condicoesPagamento,
  indiceReajuste: CAMPO_CONDICOES.indiceReajuste,
  reajustePeriodicidadeMeses: CAMPO_CONDICOES.reajustePeriodicidadeMeses,
  reajusteObservacao: CAMPO_CONDICOES.reajusteObservacao,
  escopo: CAMPO_CONDICOES.escopo,
  observacoes: CAMPO_CONDICOES.observacoes,
  validaAte: CAMPO_CONDICOES.validaAte,
  notaInterna: CAMPO_CONDICOES.notaInterna,
};

/**
 * Prazo, fidelidade, vencimento, reajuste, condições de pagamento, escopo e
 * validade — as sete condições que a seção 6.4 pede, todas na versão aberta.
 *
 * Um formulário só, e um `submit` só, porque as condições se conferem entre si:
 * a fidelidade é validada contra o prazo, e a observação do reajuste contra o
 * índice. Gravar campo por campo faria metade dos envios serem recusados por
 * um par que a pessoa ainda estava montando.
 */
export async function processarCondicoesDaProposta(
  dados: FormData,
  tentativa = Date.now(),
): Promise<EstadoProposta> {
  const aberta = abrirProposta(dados, tentativa);
  if (!aberta.ok) return aberta.estado;

  const resultado = definirCondicoes(
    aberta.db,
    aberta.ctx,
    {
      organizacao: aberta.organizacao,
      propostaId: aberta.propostaId,
      prazoMeses: campoOuAusente(dados, CAMPO_CONDICOES.prazoMeses),
      fidelidadeMeses: campoOuAusente(dados, CAMPO_CONDICOES.fidelidadeMeses),
      periodicidade: campoOuAusente(dados, CAMPO_CONDICOES.periodicidade),
      diaVencimento: campoOuAusente(dados, CAMPO_CONDICOES.diaVencimento),
      condicoesPagamento: campoOuAusente(dados, CAMPO_CONDICOES.condicoesPagamento),
      indiceReajuste: campoOuAusente(dados, CAMPO_CONDICOES.indiceReajuste),
      reajustePeriodicidadeMeses: campoOuAusente(
        dados,
        CAMPO_CONDICOES.reajustePeriodicidadeMeses,
      ),
      reajusteObservacao: campoOuAusente(dados, CAMPO_CONDICOES.reajusteObservacao),
      escopo: campoOuAusente(dados, CAMPO_CONDICOES.escopo),
      observacoes: campoOuAusente(dados, CAMPO_CONDICOES.observacoes),
      validaAte: campoOuAusente(dados, CAMPO_CONDICOES.validaAte),
      notaInterna: campoOuAusente(dados, CAMPO_CONDICOES.notaInterna),
    },
    aberta.contexto,
  );

  return responder(resultado, tentativa, CAMPOS_DAS_CONDICOES);
}

// ---------------------------------------------------------------------------
// Itens de preço
// ---------------------------------------------------------------------------

const CAMPOS_DO_ITEM: Record<string, string> = {
  categoria: CAMPO_ITEM.categoria,
  recorrencia: CAMPO_ITEM.recorrencia,
  descricao: CAMPO_ITEM.descricao,
  detalhe: CAMPO_ITEM.detalhe,
  quantidade: CAMPO_ITEM.quantidade,
  valorUnitarioCentavos: CAMPO_ITEM.valorUnitario,
  ordem: CAMPO_ITEM.ordem,
};

/**
 * Acrescenta ou altera um item de preço. A presença de `itemId` separa as duas.
 *
 * O valor chega em **reais** e é convertido aqui, num lugar só. A conversão
 * recusa antes de chamar a regra porque o motivo é diferente: "1.2OO,00" não é
 * valor inválido de proposta, é texto que não é número — e a frase precisa
 * ensinar o formato, não falar de regra de negócio.
 *
 * `null` da conversão (campo vazio) chega à regra como string vazia, que ela
 * recusa com `valor_invalido`: item sem valor não é linha de proposta. É de
 * propósito que a borda não invente zero aqui.
 */
export async function processarItemDaProposta(
  dados: FormData,
  tentativa = Date.now(),
): Promise<EstadoProposta> {
  const aberta = abrirProposta(dados, tentativa);
  if (!aberta.ok) return aberta.estado;

  const escrito = texto(dados, CAMPO_ITEM.valorUnitario);
  const centavos = reaisParaCentavos(escrito);
  if (centavos === 'invalido') {
    return {
      campos: {
        [CAMPO_ITEM.valorUnitario]:
          'Escreva o valor em reais, com vírgula nos centavos: 1.200,00 ou 1200,00. Ponto é separador de milhar.',
      },
      tentativa,
    };
  }

  const entrada = {
    organizacao: aberta.organizacao,
    propostaId: aberta.propostaId,
    categoria: texto(dados, CAMPO_ITEM.categoria),
    recorrencia: texto(dados, CAMPO_ITEM.recorrencia),
    descricao: texto(dados, CAMPO_ITEM.descricao),
    detalhe: texto(dados, CAMPO_ITEM.detalhe),
    quantidade: texto(dados, CAMPO_ITEM.quantidade),
    // `''` e não `0` quando o campo está vazio: a regra tem motivo próprio
    // para valor ausente, e zero seria um valor que ninguém digitou.
    valorUnitarioCentavos: centavos === null ? '' : centavos,
    ordem: texto(dados, CAMPO_ITEM.ordem),
  };

  const itemId = texto(dados, CAMPO_ITEM.item);
  const resultado =
    itemId === ''
      ? adicionarItem(aberta.db, aberta.ctx, entrada, aberta.contexto)
      : atualizarItem(aberta.db, aberta.ctx, { ...entrada, itemId }, aberta.contexto);

  return responder(resultado, tentativa, CAMPOS_DO_ITEM);
}

/**
 * Remove um item da versão aberta.
 *
 * Sem confirmação em modal: a remoção é de uma linha de preço numa versão que
 * ainda não foi apresentada, a trilha registra quem removeu e o quê, e a
 * pessoa reacrescenta a linha em dez segundos. Modal aqui seria interrupção
 * para proteger o que não precisa de proteção.
 */
export async function processarRemocaoDeItem(
  dados: FormData,
  tentativa = Date.now(),
): Promise<EstadoProposta> {
  const aberta = abrirProposta(dados, tentativa);
  if (!aberta.ok) return aberta.estado;

  const itemId = texto(dados, CAMPO_ITEM.item);
  if (itemId === '') {
    return { erro: 'Não entendemos qual item remover. Recarregue a página.', tentativa };
  }

  const resultado = removerItem(
    aberta.db,
    aberta.ctx,
    { organizacao: aberta.organizacao, propostaId: aberta.propostaId, itemId },
    aberta.contexto,
  );

  return responder(resultado, tentativa, {});
}

// ---------------------------------------------------------------------------
// Ciclo da versão: envio, decisão e revisão (tarefa 3.12)
// ---------------------------------------------------------------------------

/**
 * Só o motivo entra no mapa, e a ausência de `decisao` é deliberada.
 *
 * O campo `decisao` é escondido: cada botão o preenche antes de enviar. Aviso
 * pendurado nele é aviso que ninguém vê — então recusa que aponta `decisao`
 * (desfecho fora do catálogo, validade que ainda não passou) vira mensagem
 * geral, que é onde a pessoa lê. Mesma regra que `responder` já aplica a campo
 * que o formulário não tem.
 */
const CAMPOS_DO_CICLO: Record<string, string> = {
  motivo: CAMPO_CICLO.motivo,
};

/**
 * Congela a versão aberta e registra que ela foi apresentada à empresa.
 *
 * A observação do êxito diz as duas coisas que a pessoa precisa saber e que a
 * tela não mostra sozinha: a versão virou registro imutável, e enviar não
 * contrata nem libera acesso. É a mesma frase de consequência que a criação da
 * proposta já traz.
 */
export async function processarEnvioDaProposta(
  dados: FormData,
  tentativa = Date.now(),
): Promise<EstadoProposta> {
  const aberta = abrirProposta(dados, tentativa);
  if (!aberta.ok) return aberta.estado;

  const resultado = await enviarProposta(
    aberta.db,
    aberta.ctx,
    { organizacao: aberta.organizacao, propostaId: aberta.propostaId },
    aberta.contexto,
  );

  const estado = responder(resultado, tentativa, CAMPOS_DO_CICLO);
  if (!estado.salvo) return estado;
  return {
    ...estado,
    observacao:
      'A versão está congelada: ela é o registro do que foi apresentado e não muda mais. ' +
      'Nada foi contratado e nenhum acesso ao sistema de leilões foi liberado.',
  };
}

/**
 * Registra a resposta da empresa: aceite, recusa ou expiração.
 *
 * Um formulário por desfecho na tela, uma função aqui: o que muda entre os três
 * é o valor do campo `decisao`, e a regra inteira — motivo obrigatório na
 * recusa, validade vencida na expiração — mora em `ciclo.ts`.
 */
export async function processarDecisaoDaProposta(
  dados: FormData,
  tentativa = Date.now(),
): Promise<EstadoProposta> {
  const aberta = abrirProposta(dados, tentativa);
  if (!aberta.ok) return aberta.estado;

  const decisao = texto(dados, CAMPO_CICLO.decisao);
  const resultado = registrarDecisaoDaProposta(
    aberta.db,
    aberta.ctx,
    {
      organizacao: aberta.organizacao,
      propostaId: aberta.propostaId,
      decisao,
      motivo: texto(dados, CAMPO_CICLO.motivo),
    },
    aberta.contexto,
  );

  const estado = responder(resultado, tentativa, CAMPOS_DO_CICLO);
  if (!estado.salvo) return estado;
  return { ...estado, observacao: OBSERVACAO_DA_DECISAO[decisao] ?? undefined };
}

/**
 * A frase de consequência de cada desfecho.
 *
 * A do aceite é a que mais importa, e é a regra que não se negocia da seção 2:
 * dizer "sim" numa proposta não dá acesso ao sistema de leilões. Sem esta
 * frase, a tela deixaria a pessoa supor que o aceite liberou algo — e ela iria
 * procurar na Central um acesso que não existe.
 */
const OBSERVACAO_DA_DECISAO: Record<string, string> = {
  ACEITA:
    'O aceite ficou registrado na versão, com autor e data. Contrato, assinatura e liberação de ' +
    'acesso são passos seguintes: nada disso foi feito agora.',
  RECUSADA:
    'A recusa e o motivo ficaram registrados na versão. Se a negociação voltar, abra uma versão ' +
    'nova — esta fica inteira no histórico.',
  EXPIRADA:
    'A expiração ficou registrada na versão. Para retomar a conversa, abra uma versão nova com ' +
    'validade nova.',
};

/**
 * Abre a versão seguinte, com as condições e os itens da atual.
 *
 * Devolve `versaoId` para a tela poder dizer qual versão nasceu — e a releitura
 * do componente já traz o formulário de condições aberto de novo, porque a
 * versão nova é editável.
 */
export async function processarRevisaoDaProposta(
  dados: FormData,
  tentativa = Date.now(),
): Promise<EstadoProposta> {
  const aberta = abrirProposta(dados, tentativa);
  if (!aberta.ok) return aberta.estado;

  const resultado = abrirVersaoNova(
    aberta.db,
    aberta.ctx,
    { organizacao: aberta.organizacao, propostaId: aberta.propostaId },
    aberta.contexto,
  );

  const estado = responder(resultado, tentativa, CAMPOS_DO_CICLO);
  if (!estado.salvo) return estado;
  return {
    ...estado,
    observacao:
      'A versão nova nasceu aberta, com as condições e os itens da anterior — a validade e a nota ' +
      'interna não vêm copiadas. A versão anterior fica inteira no histórico.',
  };
}
