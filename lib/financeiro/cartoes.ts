/**
 * Meio de pagamento da empresa: cartão principal e alternativo (seção 5.5;
 * tarefa 5.5).
 *
 * ---------------------------------------------------------------------------
 * O cartão não passa por aqui
 * ---------------------------------------------------------------------------
 * A seção 5.5 manda cadastrar cartão "por checkout ou tokenização do gateway" e
 * **nunca** guardar número completo, CVV ou dado sensível. Este módulo é escrito
 * em cima dessa frase: a única coisa que entra é o `tokenDeCheckout` que o
 * navegador do cliente obteve direto do gateway, e as únicas coisas que saem
 * para o banco são o token permanente, a bandeira, os quatro últimos dígitos e
 * a validade.
 *
 * São quatro travas na mesma direção, e nenhuma depende das outras:
 *
 *  1. a **interface** (`PedidoDeTokenizacao`) não tem campo para PAN nem CVV;
 *  2. a **validação** (`validarEntradaDeCartao`) recusa qualquer entrada cujo
 *     conteúdo ou nome de campo pareça cartão — inclusive o apelido, que é o
 *     texto livre com mais chance de receber um número digitado por engano;
 *  3. o **banco** recusa treze dígitos seguidos em todo campo de texto da
 *     tabela (`021_financeiro.sql`);
 *  4. aqui, a escrita **nomeia** as colunas que grava, uma a uma. Não existe
 *     caminho que leve um campo novo do formulário para o banco sem passar por
 *     esta lista.
 *
 * ---------------------------------------------------------------------------
 * Dois cartões, e por que exatamente dois
 * ---------------------------------------------------------------------------
 * A seção 5.5 pede "cartão principal e, se suportado, cartão alternativo" —
 * dois papéis, não uma carteira. `LIMITE_CARTOES` é 2, e o terceiro cadastro é
 * recusado com a frase que diz qual remover. Lista sem limite viraria uma
 * coleção de cartões vencidos que ninguém sabe se ainda cobra.
 *
 * O principal é garantido pelo banco: índice único parcial em
 * `(organization_id) WHERE principal = 1`. Então a promoção **sempre** rebaixa o
 * atual antes de promover o novo, na mesma transação — a ordem inversa bate no
 * índice, e é bom que bata.
 *
 * ---------------------------------------------------------------------------
 * Sem gateway contratado, nada é fingido
 * ---------------------------------------------------------------------------
 * Nenhum fornecedor foi escolhido (seção 9). Enquanto `porta.ativa` for falsa,
 * `registrarCartao` recusa com `gateway_inativo` e a tela diz isso em uma frase
 * honesta, em vez de abrir um formulário que não leva a cobrança nenhuma. Os
 * cartões já registrados continuam sendo lidos: esconder o que existe seria uma
 * segunda mentira.
 *
 * ---------------------------------------------------------------------------
 * Guarda e recorte
 * ---------------------------------------------------------------------------
 * Guarda própria em cada função (D-250, D-252): escopo `CLIENTE` sempre;
 * `financeiro.ler` para ler, `pagamento.gerenciar` para mexer. A organização vem
 * da sessão por `orgIdObrigatorio` e entra em todo `WHERE` pelo repositório de
 * tenant; o id do cartão chega pela requisição, mas a leitura dele é por
 * `repo.um`, que já filtra pela empresa — id de outra empresa não é encontrado.
 */
import { atorDoContexto, origemDoContexto, registrarEvento } from '../auditoria.ts';
import { pode, exigirEscopo, exigirPermissao } from '../auth/rbac.ts';
import type { ChavePermissao } from '../auth/permissoes.ts';
import type { Banco, Parametro } from '../db/driver.ts';
import { novoId } from '../dominio/id.ts';
import { repositorio } from '../db/repositorio.ts';
import {
  portaPagamento,
  type PortaPagamento,
  DadoSensivelDeCartaoError,
  pareceNumeroDeCartao,
  validarEntradaDeCartao,
} from '../integracoes/pagamento/index.ts';
import { orgIdObrigatorio, type Contexto } from '../tenant/contexto.ts';
import { dataBR } from '../dominio/formato.ts';
import { CAMPO_CARTAO, LIMITE_APELIDO } from './cartoes-tipos.ts';

export { CAMPO_CARTAO } from './cartoes-tipos.ts';

/** A tabela. Registrada em `TABELAS_MULTI_TENANT`. */
const ENTIDADE = 'payment_method_tokens';

/** Principal e alternativo: os dois papéis da seção 5.5, e nada além. */
export const LIMITE_CARTOES = 2;

/** Leitura do meio de pagamento acompanha a leitura do financeiro. */
export const PERMISSAO_LER_CARTAO: ChavePermissao = 'financeiro.ler';

/** Mexer no cartão é `pagamento.gerenciar` — hoje, só o financeiro do cliente. */
export const PERMISSAO_GERIR_CARTAO: ChavePermissao = 'pagamento.gerenciar';

/** Ações na trilha. Nomes estáveis: relatório e auditoria os citam. */
export const ACAO_CARTAO = {
  registrado: 'pagamento.cartao.registrado',
  principalTrocado: 'pagamento.cartao.principal',
  removido: 'pagamento.cartao.removido',
} as const;

/** O menor cartão em circulação tem treze dígitos. É o teto destes campos. */
const DIGITOS_DE_UM_PAN = 13;

/** Só os dígitos, sem separador nenhum: `4111/1111` conta oito. */
function digitosDe(valor: string): string {
  return valor.replace(/\D/g, '');
}

/** Assinatura nestes estados ainda cobra: tirar o último cartão a deixa sem meio. */
const ASSINATURA_QUE_COBRA = ['ATIVA', 'EM_ATRASO'] as const;

export type ContextoDeEscritaCartao = {
  ator: ReturnType<typeof atorDoContexto>;
  origem: ReturnType<typeof origemDoContexto>;
  /** Relógio injetável: o teste precisa de instantes previsíveis. */
  agora?: Date;
};

// ---------------------------------------------------------------------------
// Leitura
// ---------------------------------------------------------------------------

/** Um cartão, já pronto para a tela. Nada aqui reconstrói o número. */
export type CartaoDaConta = {
  id: string;
  /** `Visa ···· 4242`, a forma com que a pessoa reconhece o cartão. */
  mascara: string;
  apelido: string | null;
  principal: boolean;
  /** `12/2028`, ou `null` quando o gateway não devolveu validade. */
  validade: string | null;
  /** Validade já passou: este cartão não cobra mais. */
  vencido: boolean;
  /** Vence nos próximos 60 dias. A tela avisa antes de a cobrança falhar. */
  aVencer: boolean;
  registradoEm: string;
};

export type MeiosDePagamento = {
  cartoes: CartaoDaConta[];
  /** O perfil pode cadastrar, trocar e remover? */
  podeGerenciar: boolean;
  /** Há gateway contratado e ligado? */
  gatewayAtivo: boolean;
  /** O gateway em uso é simulado (nenhuma cobrança real acontece)? */
  gatewaySimulado: boolean;
  limite: number;
  /** Quantos cartões ainda cabem. */
  vagas: number;
};

type LinhaCartao = {
  id: string;
  bandeira: string | null;
  ultimos_digitos: string;
  validade_mes: number | null;
  validade_ano: number | null;
  principal: number;
  apelido: string | null;
  status: string;
  criado_em: string;
};

/** As colunas que a leitura toca. `token` **não** está aqui, de propósito. */
const COLUNAS_DE_TELA = [
  'id',
  'bandeira',
  'ultimos_digitos',
  'validade_mes',
  'validade_ano',
  'principal',
  'apelido',
  'status',
  'criado_em',
] as const;

/** Dias de antecedência do aviso de validade. Dois ciclos mensais. */
const DIAS_PARA_AVISAR_VALIDADE = 60;

function fimDaValidade(mes: number, ano: number): Date {
  // O cartão vale até o último instante do mês impresso nele.
  return new Date(Date.UTC(ano, mes, 1, 0, 0, 0));
}

function montarCartao(linha: LinhaCartao, agora: Date): CartaoDaConta {
  const bandeira = linha.bandeira?.trim() || 'Cartão';
  const temValidade = linha.validade_mes !== null && linha.validade_ano !== null;
  const expira = temValidade
    ? fimDaValidade(linha.validade_mes as number, linha.validade_ano as number)
    : null;
  const diasAteExpirar = expira
    ? Math.floor((expira.getTime() - agora.getTime()) / 86_400_000)
    : null;

  return {
    id: linha.id,
    mascara: `${bandeira} ···· ${linha.ultimos_digitos}`,
    apelido: linha.apelido,
    principal: linha.principal === 1,
    validade: temValidade
      ? `${String(linha.validade_mes).padStart(2, '0')}/${linha.validade_ano}`
      : null,
    vencido: diasAteExpirar !== null && diasAteExpirar <= 0,
    aVencer:
      diasAteExpirar !== null && diasAteExpirar > 0 && diasAteExpirar <= DIAS_PARA_AVISAR_VALIDADE,
    registradoEm: dataBR(linha.criado_em),
  };
}

/**
 * Os cartões da empresa da sessão, o principal primeiro.
 *
 * `porta` é injetável só para o teste: em produção quem responde é
 * `portaPagamento()`, e a leitura **não** chama o gateway — ela só pergunta à
 * porta se existe fornecedor ligado, para a tela não abrir um formulário que
 * não leva a lugar nenhum.
 */
export function meusCartoes(
  db: Banco,
  ctx: Contexto,
  opcoes: { porta?: PortaPagamento; agora?: Date } = {},
): MeiosDePagamento {
  exigirEscopo(ctx, 'CLIENTE');
  exigirPermissao(ctx, PERMISSAO_LER_CARTAO);
  orgIdObrigatorio(ctx);

  const porta = opcoes.porta ?? portaPagamento();
  const agora = opcoes.agora ?? new Date();
  const repo = repositorio(db, ctx);

  const linhas = repo.lista<LinhaCartao>(ENTIDADE, {
    colunas: COLUNAS_DE_TELA,
    onde: 'status = ?',
    parametros: ['ATIVO'],
    ordem: { coluna: 'criado_em', direcao: 'desc' },
    limite: LIMITE_CARTOES + 1,
  });

  const cartoes = linhas
    .map((linha) => montarCartao(linha, agora))
    // O principal primeiro: é ele que cobra, e é por ele que a leitura começa.
    .sort((a, b) => Number(b.principal) - Number(a.principal));

  return {
    cartoes,
    podeGerenciar: pode(ctx, PERMISSAO_GERIR_CARTAO),
    gatewayAtivo: porta.ativa,
    gatewaySimulado: !porta.realizaOperacaoReal,
    limite: LIMITE_CARTOES,
    vagas: Math.max(0, LIMITE_CARTOES - cartoes.length),
  };
}

// ---------------------------------------------------------------------------
// Escrita
// ---------------------------------------------------------------------------

export type EntradaCartao = {
  tokenDeCheckout: string;
  apelido: string;
  principal: boolean;
};

export type MotivoRecusaCartao =
  | 'sem_permissao'
  | 'gateway_inativo'
  | 'invalido'
  | 'dado_sensivel'
  | 'limite'
  | 'repetido'
  | 'removido_antes'
  | 'cadastro_incompleto'
  | 'gateway_falhou'
  | 'sem_cartao'
  | 'ja_principal'
  | 'cartao_vencido'
  | 'ultimo_cartao';

export type ResultadoCartao =
  | {
      ok: true;
      /** Os quatro dígitos do cartão afetado: a tela nomeia qual mudou. */
      ultimosDigitos: string;
      principal: boolean;
    }
  | {
      ok: false;
      motivo: MotivoRecusaCartao;
      erros?: Record<string, string>;
      /** Detalhe do fornecedor, quando a recusa veio dele. */
      detalhe?: string;
    };

export const MENSAGEM_RECUSA_CARTAO: Record<MotivoRecusaCartao, string> = {
  sem_permissao:
    'O seu perfil não administra o meio de pagamento da empresa. Quem administra a conta pode designar um responsável financeiro.',
  gateway_inativo:
    'O cadastro de cartão ainda não está disponível: a Flex Auction não concluiu a contratação do gateway de pagamento. Até lá, combine a forma de pagamento com a equipe.',
  invalido: 'Confira os campos indicados.',
  dado_sensivel:
    'A plataforma não recebe número de cartão nem código de segurança. Esses dados vão direto do seu navegador para o gateway, e de lá volta apenas um código de uso único.',
  limite: `A empresa já tem ${LIMITE_CARTOES} cartões: um principal e um alternativo. Remova um deles para cadastrar outro.`,
  repetido: 'Este cartão já está cadastrado na empresa.',
  removido_antes:
    'Este cartão foi removido da empresa. Para usá-lo de novo, passe pelo checkout do gateway outra vez: por segurança, o código de cobrança anterior não volta a valer.',
  cadastro_incompleto:
    'O CNPJ da empresa precisa estar no cadastro antes de cadastrar cartão: é com ele que o gateway identifica quem paga.',
  gateway_falhou:
    'O gateway de pagamento não respondeu. Nada foi cadastrado e nenhuma cobrança foi feita. Tente de novo em alguns minutos.',
  sem_cartao: 'Este cartão não está mais cadastrado na empresa.',
  ja_principal: 'Este cartão já é o que cobra primeiro.',
  cartao_vencido:
    'A validade deste cartão passou: ele não cobra mais. Cadastre o substituto e a cobrança passa para ele.',
  ultimo_cartao:
    'Este é o único cartão de uma cobrança ativa. Cadastre o substituto antes de remover este, para a próxima fatura não ficar sem meio de pagamento.',
};

/**
 * Valida o que o formulário mandou.
 *
 * O apelido é conferido com o mesmo rigor do token: é texto livre, e é onde um
 * número de cartão digitado por engano apareceria. Três ou quatro dígitos
 * sozinhos têm mensagem própria porque é a cara de um CVV — e porque o banco
 * recusaria de qualquer jeito, com um erro que ninguém entenderia na tela.
 */
export function validarCartao(entrada: EntradaCartao): {
  erros: Record<string, string>;
  valores: { token_de_checkout: string; apelido: string | null };
  sensivel: boolean;
} {
  const erros: Record<string, string> = {};
  const token = entrada.tokenDeCheckout.trim();
  const apelido = entrada.apelido.trim();
  let sensivel = false;

  // A varredura da porta tolera espaço e hífen entre os dígitos, e o `CHECK` do
  // banco tolera espaço, hífen e ponto — nenhum dos dois pega
  // `4111/1111/1111/1111`, e com ele o PAN ia para o gateway, para o banco e
  // para a trilha (achado da revisão desta tarefa). Estes dois campos são
  // digitados por gente, então aqui a conta é a mais simples e a mais dura que
  // existe: **treze dígitos no campo, separados pelo que for, já é demais**.
  const marcar = (campo: string) => {
    sensivel = true;
    erros[campo] = 'Este campo não aceita número de cartão.';
  };
  if (digitosDe(token).length >= DIGITOS_DE_UM_PAN) marcar(CAMPO_CARTAO.tokenDeCheckout);
  if (digitosDe(apelido).length >= DIGITOS_DE_UM_PAN) marcar(CAMPO_CARTAO.apelido);

  if (!sensivel) {
    try {
      validarEntradaDeCartao({ tokenDeCheckout: token, apelido }, 'cartao');
    } catch (erro) {
      if (!(erro instanceof DadoSensivelDeCartaoError)) throw erro;
      marcar(pareceNumeroDeCartao(token) ? CAMPO_CARTAO.tokenDeCheckout : CAMPO_CARTAO.apelido);
    }
  }

  if (!sensivel) {
    if (!token) {
      erros[CAMPO_CARTAO.tokenDeCheckout] =
        'Informe o código de uso único devolvido pelo checkout do gateway.';
    }
    if (apelido.length > LIMITE_APELIDO) {
      erros[CAMPO_CARTAO.apelido] = `O apelido cabe em ${LIMITE_APELIDO} caracteres.`;
    }
    if (/^\d{3,4}$/.test(apelido)) {
      erros[CAMPO_CARTAO.apelido] =
        'Um apelido de três ou quatro dígitos parece um código de segurança. Dê um nome ao cartão, como "Cartão corporativo".';
    }
  }

  return {
    erros,
    valores: { token_de_checkout: token, apelido: apelido || null },
    sensivel,
  };
}

type DadosDoPagador = {
  razaoSocial: string;
  cnpj: string;
  emailCobranca: string;
} | null;

/**
 * O que o gateway precisa saber de quem paga: a empresa.
 *
 * Nenhum dado de representante e nenhum CPF — o pagador é a pessoa jurídica
 * (regra da própria porta). O e-mail é o do contato financeiro da ficha; sem
 * ele, o de quem está cadastrando o cartão, que é quem vai receber a resposta
 * do fornecedor.
 */
function dadosDoPagador(db: Banco, ctx: Contexto, orgId: string): DadosDoPagador {
  const org = db.one<{ razao_social: string; cnpj: string | null }>(
    'SELECT razao_social, cnpj FROM organizations WHERE id = ? AND excluido_em IS NULL',
    [orgId],
  );
  const cnpj = (org?.cnpj ?? '').replace(/\D/g, '');
  if (!org || cnpj.length !== 14) return null;

  const contato = db.one<{ email: string | null }>(
    `SELECT email FROM organization_contatos
      WHERE organization_id = ? AND tipo = 'FINANCEIRO' AND excluido_em IS NULL`,
    [orgId],
  );
  const usuario = db.one<{ email: string }>('SELECT email FROM users WHERE id = ?', [ctx.userId]);
  const email = contato?.email?.trim() || usuario?.email?.trim() || '';
  if (!email.includes('@')) return null;

  return { razaoSocial: org.razao_social, cnpj, emailCobranca: email };
}

/** Rebaixa o principal vigente, se houver outro. Devolve os dígitos de quem caiu. */
function rebaixarPrincipal(
  db: Banco,
  ctx: Contexto,
  exceto: string | null,
  iso: string,
): { id: string; ultimos: string } | null {
  const repo = repositorio(db, ctx);
  const atual = repo.lista<{ id: string; ultimos_digitos: string }>(ENTIDADE, {
    colunas: ['id', 'ultimos_digitos'],
    onde: 'principal = 1',
  })[0];
  if (!atual || atual.id === exceto) return null;
  repo.atualizar(ENTIDADE, atual.id, { principal: 0, atualizado_em: iso });
  return { id: atual.id, ultimos: atual.ultimos_digitos };
}

/**
 * Cadastra um cartão a partir do token de checkout.
 *
 * A conversa com o gateway acontece **fora** da transação — chamada de rede
 * dentro de transação de SQLite prende o banco pelo tempo do fornecedor. O
 * efeito disso é conhecido e aceito: se o processo morrer entre a tokenização e
 * a gravação, fica um cartão tokenizado no fornecedor que a Flex não guardou.
 * Isso não cobra ninguém e o próximo cadastro do mesmo cartão devolve o mesmo
 * token (a tokenização é idempotente por cartão), que é reconhecido aqui.
 */
export async function registrarCartao(
  db: Banco,
  ctx: Contexto,
  entrada: EntradaCartao,
  escrita: ContextoDeEscritaCartao,
  porta: PortaPagamento = portaPagamento(),
): Promise<ResultadoCartao> {
  exigirEscopo(ctx, 'CLIENTE');
  if (!pode(ctx, PERMISSAO_GERIR_CARTAO)) return { ok: false, motivo: 'sem_permissao' };
  if (!porta.ativa) return { ok: false, motivo: 'gateway_inativo' };

  const { erros, valores, sensivel } = validarCartao(entrada);
  if (sensivel) return { ok: false, motivo: 'dado_sensivel', erros };
  if (Object.keys(erros).length > 0) return { ok: false, motivo: 'invalido', erros };

  const orgId = orgIdObrigatorio(ctx);
  const repo = repositorio(db, ctx);

  // O limite conta só cartão vivo: um removido não ocupa vaga.
  const vivos = repo.lista<{ id: string; principal: number }>(ENTIDADE, {
    colunas: ['id', 'principal'],
    onde: 'status = ?',
    parametros: ['ATIVO'],
  });
  if (vivos.length >= LIMITE_CARTOES) return { ok: false, motivo: 'limite' };

  const pagador = dadosDoPagador(db, ctx, orgId);
  if (!pagador) return { ok: false, motivo: 'cadastro_incompleto' };

  // O cliente no gateway é um por empresa: reaproveita o de qualquer cartão já
  // registrado, inclusive removido — criar outro espalharia a mesma empresa em
  // dois cadastros do fornecedor e quebraria a conciliação.
  const comCliente = repo.lista<{ gateway_cliente_id: string | null }>(ENTIDADE, {
    colunas: ['gateway_cliente_id'],
    onde: 'gateway_cliente_id IS NOT NULL',
    incluirExcluidas: true,
    limite: 1,
  })[0];

  let clienteId = comCliente?.gateway_cliente_id ?? null;
  let cartao;
  try {
    if (!clienteId) {
      const cliente = await porta.criarCliente({
        organizacaoId: orgId,
        razaoSocial: pagador.razaoSocial,
        cnpj: pagador.cnpj,
        emailCobranca: pagador.emailCobranca,
      });
      clienteId = cliente.clienteId;
    }
    cartao = await porta.tokenizarCartao({
      organizacaoId: orgId,
      clienteId,
      tokenDeCheckout: valores.token_de_checkout,
      principal: entrada.principal,
      ...(valores.apelido ? { apelido: valores.apelido } : {}),
    });
  } catch (erro) {
    if (erro instanceof DadoSensivelDeCartaoError) {
      return { ok: false, motivo: 'dado_sensivel' };
    }
    return {
      ok: false,
      motivo: 'gateway_falhou',
      detalhe: erro instanceof Error ? erro.message : undefined,
    };
  }

  // Contrato da porta: token permanente não tem treze dígitos seguidos, que é a
  // forma do menor PAN. Adaptador que o quebre falha aqui, com o nome dele na
  // mensagem, em vez de bater no `CHECK` do banco com um erro ilegível.
  const forade = [
    ['token', cartao.token],
    ['identificador de cliente', clienteId],
  ].find(([, valor]) => pareceNumeroDeCartao(valor as string));
  if (forade) {
    return {
      ok: false,
      motivo: 'gateway_falhou',
      detalhe: `O adaptador "${porta.adaptador}" devolveu um ${forade[0]} com a forma de um número de cartão. Nada foi gravado.`,
    };
  }

  const iso = (escrita.agora ?? new Date()).toISOString();
  // Primeiro cartão da empresa cobra, queira a pessoa ou não: cartão
  // alternativo sem principal é cobrança sem meio.
  const seraPrincipal = vivos.length === 0 ? true : entrada.principal;
  const clienteNoGateway = clienteId;

  const gravar = () =>
    db.transacao<ResultadoCartao>(() => {
      // Mesmo cartão já cadastrado? O `UNIQUE (organization_id, token)` recusaria
      // com um erro que a tela não sabe explicar; aqui a resposta é em português.
      //
      // Cartão removido **não** volta a valer, e isso é decisão do banco
      // (`trg_payment_method_tokens_removido_definitivo`): reativar um token que o
      // cliente pediu para apagar é cobrar num cartão descadastrado. A resposta
      // manda passar pelo checkout outra vez, que é o que devolve token novo.
      const mesmo = repo.lista<{ id: string; status: string }>(ENTIDADE, {
        colunas: ['id', 'status'],
        onde: 'token = ?',
        parametros: [cartao.token],
        incluirExcluidas: true,
        limite: 1,
      })[0];

      if (mesmo) {
        return {
          ok: false,
          motivo: mesmo.status === 'ATIVO' ? 'repetido' : 'removido_antes',
        };
      }

      // Quem perdeu a cobrança, quando o cadastro novo assume. A trilha disso é
      // obrigatória: de qual cartão sai a próxima fatura é a alteração mais
      // sensível ao dinheiro desta tela (achado da revisão desta tarefa).
      const rebaixado = seraPrincipal ? rebaixarPrincipal(db, ctx, null, iso) : null;

      // As colunas são escritas **uma a uma**. Campo novo no formulário não chega
      // ao banco sem passar por esta lista, e não há aqui onde um PAN caberia.
      const guardado: Record<string, Parametro> = {
        bandeira: cartao.bandeira.trim() || null,
        ultimos_digitos: cartao.ultimosDigitos,
        validade_mes: cartao.validadeMes ?? null,
        validade_ano: cartao.validadeAno ?? null,
        principal: seraPrincipal ? 1 : 0,
        apelido: valores.apelido,
        status: 'ATIVO',
        atualizado_em: iso,
      };

      const id = repo.inserir(ENTIDADE, {
        id: novoId('pmt'),
        token: cartao.token,
        gateway_cliente_id: clienteNoGateway,
        ...guardado,
        criado_por_user_id: ctx.userId,
        criado_em: iso,
      });

      // Trilha na mesma transação da escrita. O valor anterior é a ausência do
      // cartão; o novo é o que a tela mostra — **nunca** o token, que é credencial
      // de cobrança e não dado de auditoria.
      registrarEvento(
        db,
        {
          ator: escrita.ator,
          origem: escrita.origem,
          organizationId: orgId,
          acao: ACAO_CARTAO.registrado,
          entidade: ENTIDADE,
          entidadeId: id,
          // `cartao` seria **redigido** pela auditoria: o nome está na lista de
          // campos de credencial (`lib/log.ts`), e a trilha gravaria `[redigido]`
          // no lugar da bandeira e dos quatro dígitos — auditoria sem valor novo,
          // que é o contrário do que a seção 8 pede. O campo é o meio de pagamento.
          campo: 'meio_pagamento',
          valorAnterior: null,
          valorNovo: {
            bandeira: guardado.bandeira,
            ultimos_digitos: cartao.ultimosDigitos,
            principal: seraPrincipal,
            apelido: valores.apelido,
          },
        },
        escrita.agora,
      );

      // O cartão que deixou de cobrar ganha o próprio evento, com o mesmo verbo
      // dos outros dois caminhos (`definirCartaoPrincipal` e a promoção de
      // `removerCartao`): quem lê a trilha procura por `pagamento.cartao.principal`
      // para saber de onde a fatura sai, e não por um cadastro.
      if (rebaixado) {
        registrarEvento(
          db,
          {
            ator: escrita.ator,
            origem: escrita.origem,
            organizationId: orgId,
            acao: ACAO_CARTAO.principalTrocado,
            entidade: ENTIDADE,
            entidadeId: id,
            campo: 'principal',
            valorAnterior: { ultimos_digitos: rebaixado.ultimos },
            valorNovo: { ultimos_digitos: cartao.ultimosDigitos },
          },
          escrita.agora,
        );
      }

      return {
        ok: true,
        ultimosDigitos: cartao.ultimosDigitos,
        principal: seraPrincipal,
      };
    });

  // O teto foi contado antes do `await` do gateway. Dois envios ao mesmo tempo
  // passam os dois pela contagem, e quem recusa o segundo é o gatilho do banco
  // (`trg_payment_method_tokens_teto_insert`) — a exceção dele vira a mesma
  // recusa em português, e não um 500 na Central (achado da revisão).
  try {
    return gravar();
  } catch (erro) {
    if (/no maximo dois cartoes/i.test(erro instanceof Error ? erro.message : '')) {
      return { ok: false, motivo: 'limite' };
    }
    throw erro;
  }
}

/** Troca qual cartão cobra primeiro. */
export function definirCartaoPrincipal(
  db: Banco,
  ctx: Contexto,
  cartaoId: string,
  escrita: ContextoDeEscritaCartao,
): ResultadoCartao {
  exigirEscopo(ctx, 'CLIENTE');
  if (!pode(ctx, PERMISSAO_GERIR_CARTAO)) return { ok: false, motivo: 'sem_permissao' };

  const orgId = orgIdObrigatorio(ctx);
  const repo = repositorio(db, ctx);
  const iso = (escrita.agora ?? new Date()).toISOString();

  return db.transacao<ResultadoCartao>(() => {
    // `repo.um` já filtra pela empresa da sessão: id de cartão de outra empresa
    // não é encontrado, e a resposta é a mesma de id inexistente.
    const alvo = repo.um<LinhaCartao>(ENTIDADE, cartaoId, {
      colunas: COLUNAS_DE_TELA,
    });
    if (!alvo || alvo.status !== 'ATIVO') return { ok: false, motivo: 'sem_cartao' };
    if (alvo.principal === 1) return { ok: false, motivo: 'ja_principal' };
    // A regra do cartão vencido não pode morar só no `disabled` do botão: com a
    // página aberta desde antes do vencimento, o clique promoveria um cartão
    // morto e a próxima fatura falharia (achado da revisão desta tarefa).
    if (montarCartao(alvo, escrita.agora ?? new Date()).vencido) {
      return { ok: false, motivo: 'cartao_vencido' };
    }

    const caiu = rebaixarPrincipal(db, ctx, alvo.id, iso);
    repo.atualizar(ENTIDADE, alvo.id, { principal: 1, atualizado_em: iso });

    registrarEvento(
      db,
      {
        ator: escrita.ator,
        origem: escrita.origem,
        organizationId: orgId,
        acao: ACAO_CARTAO.principalTrocado,
        entidade: ENTIDADE,
        entidadeId: alvo.id,
        campo: 'principal',
        valorAnterior: caiu ? { ultimos_digitos: caiu.ultimos } : null,
        valorNovo: { ultimos_digitos: alvo.ultimos_digitos },
      },
      escrita.agora,
    );

    return { ok: true, ultimosDigitos: alvo.ultimos_digitos, principal: true };
  });
}

/**
 * Remove um cartão, por exclusão lógica.
 *
 * Exclusão lógica e não `DELETE`: `payments.payment_method_token_id` aponta para
 * cá, e pagamento tem de continuar dizendo em qual cartão passou.
 *
 * Duas regras de dinheiro moram aqui. A primeira: tirar o principal **promove**
 * o alternativo na mesma transação, porque empresa com cobrança viva e nenhum
 * cartão principal é fatura que vai falhar sem ninguém ter decidido isso. A
 * segunda: o último cartão de uma cobrança ativa não sai — a pessoa cadastra o
 * substituto primeiro.
 */
export function removerCartao(
  db: Banco,
  ctx: Contexto,
  cartaoId: string,
  escrita: ContextoDeEscritaCartao,
): ResultadoCartao {
  exigirEscopo(ctx, 'CLIENTE');
  if (!pode(ctx, PERMISSAO_GERIR_CARTAO)) return { ok: false, motivo: 'sem_permissao' };

  const orgId = orgIdObrigatorio(ctx);
  const repo = repositorio(db, ctx);
  const iso = (escrita.agora ?? new Date()).toISOString();

  return db.transacao<ResultadoCartao>(() => {
    const alvo = repo.um<{
      id: string;
      ultimos_digitos: string;
      principal: number;
      status: string;
    }>(ENTIDADE, cartaoId, {
      colunas: ['id', 'ultimos_digitos', 'principal', 'status'],
    });
    if (!alvo || alvo.status !== 'ATIVO') return { ok: false, motivo: 'sem_cartao' };

    const outros = repo.lista<{ id: string; ultimos_digitos: string }>(ENTIDADE, {
      colunas: ['id', 'ultimos_digitos'],
      onde: 'status = ? AND id <> ?',
      parametros: ['ATIVO', alvo.id],
      ordem: { coluna: 'criado_em', direcao: 'desc' },
    });

    if (outros.length === 0) {
      const marcadores = ASSINATURA_QUE_COBRA.map(() => '?').join(', ');
      const cobrando = repo.contar('subscriptions', {
        onde: `status IN (${marcadores})`,
        parametros: [...ASSINATURA_QUE_COBRA],
      });
      if (cobrando > 0) return { ok: false, motivo: 'ultimo_cartao' };
    }

    repo.atualizar(ENTIDADE, alvo.id, {
      status: 'REMOVIDO',
      // `principal` é zerado junto: o `CHECK (principal = 0 OR status = 'ATIVO')`
      // do banco recusaria a linha, e com razão — cartão fora de uso não cobra.
      principal: 0,
      removido_em: iso,
      atualizado_em: iso,
    });

    // O substituto é o cartão vivo mais recente — a lista já veio nessa ordem.
    const substituto = alvo.principal === 1 ? outros[0] : undefined;
    let promovido: string | null = null;
    if (substituto) {
      repo.atualizar(ENTIDADE, substituto.id, {
        principal: 1,
        atualizado_em: iso,
      });
      promovido = substituto.ultimos_digitos;
    }

    registrarEvento(
      db,
      {
        ator: escrita.ator,
        origem: escrita.origem,
        organizationId: orgId,
        acao: ACAO_CARTAO.removido,
        entidade: ENTIDADE,
        entidadeId: alvo.id,
        campo: 'status',
        valorAnterior: { status: 'ATIVO', principal: alvo.principal === 1 },
        valorNovo: { status: 'REMOVIDO', promovido },
      },
      escrita.agora,
    );

    if (substituto && promovido) {
      registrarEvento(
        db,
        {
          ator: escrita.ator,
          origem: escrita.origem,
          organizationId: orgId,
          acao: ACAO_CARTAO.principalTrocado,
          entidade: ENTIDADE,
          entidadeId: substituto.id,
          campo: 'principal',
          valorAnterior: { ultimos_digitos: alvo.ultimos_digitos },
          valorNovo: { ultimos_digitos: promovido },
        },
        escrita.agora,
      );
    }

    return { ok: true, ultimosDigitos: alvo.ultimos_digitos, principal: false };
  });
}
