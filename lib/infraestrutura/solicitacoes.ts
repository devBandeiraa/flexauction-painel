/**
 * Solicitação de upgrade ou downgrade: leitura, escrita e trilha
 * (seções 5.6, 6.7 e 7; tarefa 6.8).
 *
 * ---------------------------------------------------------------------------
 * O que este módulo garante
 * ---------------------------------------------------------------------------
 * 1. **Nenhuma execução sem validação técnica e aprovação.** Toda mudança de
 *    estado passa por `requisitosDaTransicao` (módulo puro), e `EXECUTANDO` e
 *    `CONCLUIDA` só saem com a lista de requisitos vazia. O banco repete o
 *    portão em gatilho, de modo que nem uma rotina futura que esqueça desta
 *    camada consegue executar sem as duas condições.
 * 2. **Nenhum valor que a Flex não fatura.** O pedido congela o preço vindo de
 *    `simularParaEmpresa`, e no modelo `CLIENTE_DIRETO` a simulação não produz
 *    valor nenhum — então o pedido nasce sem preço e sem aceite a cobrar, que é
 *    o que a seção 5.6 manda.
 * 3. **Guarda própria em cada função exportada** (D-250), e `organization_id`
 *    no WHERE de toda consulta (D-252). A organização do cliente vem da
 *    sessão; a equipe da Flex tem de dizer de qual empresa fala.
 * 4. **Trilha na mesma transação da escrita.** Pedido, carimbo de validação,
 *    aprovação, aceite, agendamento, execução e recusa gravam auditoria com
 *    autor, data, origem, valor anterior e valor novo dentro do mesmo
 *    `db.transacao` — trilha fora da transação é trilha que o rollback apaga.
 */
import { registrarAlteracao, registrarEvento, type Ator, type Origem } from '../auditoria.ts';
import { exigirEscopo, exigirPermissao, pode } from '../auth/rbac.ts';
import type { ChavePermissao } from '../auth/permissoes.ts';
import type { Banco } from '../db/driver.ts';
import { novoId } from '../dominio/id.ts';
import { dataDoDia, instanteDeBrasilia } from '../dominio/formato.ts';
import { reaisParaCentavos } from '../dominio/dinheiro.ts';
import { escopoDeDados, type Contexto } from '../tenant/contexto.ts';
import {
  entregaDaOpcao,
  UnidadesInvalidasError,
  unidadesDaEntrada,
} from './catalogo-tipos.ts';
import {
  opcaoPorCodigo,
  simularParaEmpresa,
  OpcaoDesconhecidaError,
  SemConfiguracaoError,
} from './catalogo.ts';
import {
  DEFINICAO_ACAO,
  LIMITE_MOTIVO_RECUSA,
  LIMITE_OBSERVACAO,
  LIMITE_POLITICA_BACKUP,
  ROTULO_STATUS_MUDANCA,
  eAcaoMudanca,
  eStatusMudanca,
  eTipoDoCliente,
  eTipoMudanca,
  eTransicaoValida,
  precoPorDefinir,
  recusaPorRequisitos,
  requisitosDaTransicao,
  temValorDaFlex,
  type AcaoMudanca,
  type SolicitacaoDeMudanca,
  type StatusMudanca,
} from './solicitacoes-tipos.ts';

/** Leitura: a mesma chave da infraestrutura. */
export const PERMISSAO_LEITURA_MUDANCA: ChavePermissao = 'infra.ler';
/** O cliente pede e aceita. */
export const PERMISSAO_SOLICITAR: ChavePermissao = 'infra.solicitar';
/** A Flex analisa, valida, aprova, agenda e executa. */
export const PERMISSAO_DECIDIR: ChavePermissao = 'infra.aprovar';

/** Rota da fila do Painel. */
export const ROTA_FILA_MUDANCAS = '/admin/infraestrutura/solicitacoes';

export const ENTIDADE_MUDANCA = 'infraestrutura_solicitacao';
export const ENTIDADE_JANELA = 'infraestrutura_manutencao';

export const ACAO_AUDITORIA = {
  solicitada: 'infraestrutura.mudanca.solicitada',
  validada: 'infraestrutura.mudanca.validada',
  aceita: 'infraestrutura.mudanca.aceita',
  estado: 'infraestrutura.mudanca.estado.mudou',
  janela: 'infraestrutura.manutencao.registrada',
} as const;

/** Teto da lista, rede contra consulta sem fim. */
export const TETO_MUDANCAS = 200;

export type Escrita = { ator: Ator; origem: Origem };

export type MotivoRecusaMudanca =
  | 'campos'
  | 'sem_configuracao'
  | 'opcao'
  | 'unidades'
  | 'inexistente'
  | 'transicao'
  | 'requisitos'
  | 'tipo'
  | 'concorrencia';

/**
 * Outra pessoa decidiu o mesmo pedido entre a leitura e a escrita.
 *
 * Levantado de dentro da transação de propósito: ele desfaz a escrita inteira,
 * inclusive a trilha, e `decidirMudanca` o traduz em recusa com frase.
 */
export class MudancaJaDecididaError extends Error {
  constructor() {
    super('Este pedido foi decidido por outra pessoa enquanto esta tela estava aberta.');
    this.name = 'MudancaJaDecididaError';
  }
}

export type ResultadoMudanca =
  | { ok: true; id: string; status: StatusMudanca }
  | {
      ok: false;
      motivo: MotivoRecusaMudanca;
      campos?: Partial<Record<string, string>>;
      frase?: string;
    };

// ---------------------------------------------------------------------------
// Porteiros
// ---------------------------------------------------------------------------

/** Leitura do cliente: escopo antes da permissão (`infra.ler` é de área `AMBAS`). */
export function exigirLeituraDoCliente(ctx: Contexto): void {
  exigirEscopo(ctx, 'CLIENTE');
  exigirPermissao(ctx, PERMISSAO_LEITURA_MUDANCA);
}

/** Pedir e aceitar: só da Central, e só com `infra.solicitar`. */
export function exigirPedidoDoCliente(ctx: Contexto): void {
  exigirEscopo(ctx, 'CLIENTE');
  exigirPermissao(ctx, PERMISSAO_SOLICITAR);
}

/** Decidir: só do Painel, e só com `infra.aprovar`. */
export function exigirDecisaoDaFlex(ctx: Contexto): void {
  exigirEscopo(ctx, 'FLEX');
  exigirPermissao(ctx, PERMISSAO_DECIDIR);
}

/** A mesma pergunta dos porteiros, para a navegação e o desvio da página. */
export function podePedirMudanca(ctx: Contexto): boolean {
  return ctx.escopo === 'CLIENTE' && pode(ctx, PERMISSAO_SOLICITAR);
}

export function podeDecidirMudanca(ctx: Contexto): boolean {
  return ctx.escopo === 'FLEX' && pode(ctx, PERMISSAO_DECIDIR);
}

// ---------------------------------------------------------------------------
// Leitura
// ---------------------------------------------------------------------------

type LinhaMudanca = {
  id: string;
  organization_id: string;
  environment_id: string | null;
  ambiente_nome: string | null;
  tipo: string;
  status: string;
  escopo: string;
  cobranca_da_flex: number;
  preco_centavos: number | null;
  proporcional_centavos: number | null;
  solicitado_por_nome: string;
  solicitado_em: string;
  validado_tecnicamente_em: string | null;
  aprovado_em: string | null;
  aceito_em: string | null;
  risco_indisponibilidade: number;
  janela_manutencao_id: string | null;
  janela_inicio: string | null;
  janela_fim: string | null;
  politica_backup: string | null;
  agendado_para: string | null;
  executado_em: string | null;
  concluido_em: string | null;
  motivo_recusa: string | null;
  atualizado_em: string;
};

/**
 * As colunas da solicitação, com o nome do ambiente e a janela resolvidos.
 *
 * As duas junções trazem `organization_id` na condição, e não só a chave: é a
 * forma que o resto do projeto usa para que nenhuma junção possa puxar linha de
 * outra empresa nem quando o id vier errado (D-252).
 */
const COLUNAS_MUDANCA = `c.id, c.organization_id, c.environment_id, e.nome AS ambiente_nome,
         c.tipo, c.status, c.escopo, c.cobranca_da_flex, c.preco_centavos,
         c.proporcional_centavos,
         c.solicitado_por_nome, c.solicitado_em, c.validado_tecnicamente_em,
         c.aprovado_em, c.aceito_em, c.risco_indisponibilidade,
         c.janela_manutencao_id, m.inicio_previsto AS janela_inicio,
         m.fim_previsto AS janela_fim, c.politica_backup, c.agendado_para,
         c.executado_em, c.concluido_em, c.motivo_recusa, c.atualizado_em`;

const DE_MUDANCA = `FROM change_requests c
    LEFT JOIN environments e
      ON e.id = c.environment_id AND e.organization_id = c.organization_id
    LEFT JOIN manutencoes m
      ON m.id = c.janela_manutencao_id AND m.organization_id = c.organization_id`;

const SELECT_MUDANCA = `SELECT ${COLUNAS_MUDANCA} ${DE_MUDANCA}`;

function deLinha(l: LinhaMudanca): SolicitacaoDeMudanca {
  if (!eStatusMudanca(l.status)) {
    throw new Error(`Status de solicitação desconhecido no banco: ${String(l.status)}`);
  }
  if (!eTipoMudanca(l.tipo)) {
    throw new Error(`Tipo de solicitação desconhecido no banco: ${String(l.tipo)}`);
  }
  return {
    id: l.id,
    organizationId: l.organization_id,
    ambienteId: l.environment_id,
    ambienteNome: l.ambiente_nome,
    tipo: l.tipo,
    status: l.status,
    escopo: l.escopo,
    cobrancaDaFlex: Number(l.cobranca_da_flex) === 1,
    precoCentavos: l.preco_centavos === null ? null : Number(l.preco_centavos),
    proporcionalCentavos:
      l.proporcional_centavos === null ? null : Number(l.proporcional_centavos),
    solicitadoPorNome: l.solicitado_por_nome,
    solicitadoEm: l.solicitado_em,
    validadoTecnicamenteEm: l.validado_tecnicamente_em,
    aprovadoEm: l.aprovado_em,
    aceitoEm: l.aceito_em,
    riscoIndisponibilidade: Number(l.risco_indisponibilidade) === 1,
    janelaManutencaoId: l.janela_manutencao_id,
    janelaInicio: l.janela_inicio,
    janelaFim: l.janela_fim,
    politicaBackup: l.politica_backup,
    agendadoPara: l.agendado_para,
    executadoEm: l.executado_em,
    concluidoEm: l.concluido_em,
    motivoRecusa: l.motivo_recusa,
    atualizadoEm: l.atualizado_em,
  };
}

/**
 * Os pedidos da empresa da sessão, do mais novo para o mais velho.
 *
 * Guarda própria e recorte pela organização da sessão: o cliente não informa
 * empresa em lugar nenhum desta leitura, então não há parâmetro por onde pedir
 * a de outro.
 */
export function minhasMudancas(db: Banco, ctx: Contexto): SolicitacaoDeMudanca[] {
  exigirLeituraDoCliente(ctx);
  const organizationId = escopoDeDados(ctx);
  return db
    .query<LinhaMudanca>(
      `${SELECT_MUDANCA}
        WHERE c.organization_id = ? AND c.excluido_em IS NULL
        ORDER BY c.solicitado_em DESC
        LIMIT ?`,
      [organizationId, TETO_MUDANCAS],
    )
    .map(deLinha);
}

export type ItemDaFila = SolicitacaoDeMudanca & {
  empresaRotulo: string;
};

export type FiltroDaFila = {
  /** `null` = todos os estados em aberto. */
  status: StatusMudanca | null;
};

export function filtroDaFila(
  parametros: Record<string, string | string[] | undefined>,
): FiltroDaFila {
  const bruto = parametros['status'];
  const valor = Array.isArray(bruto) ? bruto[0] : bruto;
  return { status: eStatusMudanca(valor) ? valor : null };
}

/**
 * A fila da Flex, atravessando a carteira.
 *
 * Travessia autorizada pelo porteiro `infra.aprovar` em sessão `FLEX`, e por
 * nenhum outro caminho — é o mesmo desenho do inventário (tarefa 6.1). Sem
 * filtro de estado, a fila mostra o que está em aberto: pedido concluído e
 * recusado é histórico e some do topo, onde ele só empurraria para baixo o que
 * espera decisão.
 */
export function filaDeMudancas(db: Banco, ctx: Contexto, filtro: FiltroDaFila): ItemDaFila[] {
  exigirDecisaoDaFlex(ctx);

  const condicao = filtro.status
    ? 'c.status = ?'
    : "c.status NOT IN ('CONCLUIDA', 'RECUSADA')";
  const parametros = filtro.status ? [filtro.status, TETO_MUDANCAS] : [TETO_MUDANCAS];

  return db
    .query<LinhaMudanca & { empresa_rotulo: string }>(
      `SELECT ${COLUNAS_MUDANCA},
              COALESCE(NULLIF(TRIM(o.nome_fantasia), ''), o.razao_social) AS empresa_rotulo
         ${DE_MUDANCA}
         JOIN organizations o ON o.id = c.organization_id
        WHERE c.excluido_em IS NULL AND ${condicao}
        ORDER BY c.solicitado_em ASC
        LIMIT ?`,
      parametros,
    )
    .map((l) => ({ ...deLinha(l), empresaRotulo: l.empresa_rotulo }));
}

/**
 * Um pedido pelo id, dentro do recorte de quem pergunta.
 *
 * `null` quando não existe **ou** é de outra empresa: as duas respostas são a
 * mesma de propósito, para a troca de id na URL não virar um oráculo que diz
 * "este id existe, só não é seu" (seção 8).
 */
function mudancaPorId(
  db: Banco,
  organizationId: string,
  id: string,
): SolicitacaoDeMudanca | null {
  const linha = db.one<LinhaMudanca>(
    `${SELECT_MUDANCA}
      WHERE c.id = ? AND c.organization_id = ? AND c.excluido_em IS NULL`,
    [id, organizationId],
  );
  return linha ? deLinha(linha) : null;
}

/** O pedido, do ponto de vista do cliente. Guarda e recorte próprios. */
export function minhaMudanca(db: Banco, ctx: Contexto, id: string): SolicitacaoDeMudanca | null {
  exigirLeituraDoCliente(ctx);
  return mudancaPorId(db, escopoDeDados(ctx), id);
}

/** O pedido, do ponto de vista da Flex. A empresa é obrigatória e explícita. */
export function mudancaDaFila(
  db: Banco,
  ctx: Contexto,
  id: string,
  organizacao: string,
): SolicitacaoDeMudanca | null {
  exigirDecisaoDaFlex(ctx);
  return mudancaPorId(db, escopoDeDados(ctx, organizacao), id);
}

/** Teto de ambientes do seletor: outro domínio, outra ordem de grandeza. */
export const TETO_AMBIENTES = 50;

/**
 * Os ambientes da empresa, para o cliente dizer qual quer mudar.
 *
 * O `.map` não é enfeite: a linha que o driver do SQLite devolve tem
 * **protótipo nulo**, e o React recusa passá-la de componente de servidor para
 * componente de cliente ("Only plain objects... can be passed"). A tela inteira
 * virava 500 — defeito medido no script do navegador, não na suíte.
 */
export function meusAmbientes(
  db: Banco,
  ctx: Contexto,
): Array<{ id: string; nome: string }> {
  exigirLeituraDoCliente(ctx);
  return db
    .query<{ id: string; nome: string }>(
      `SELECT id, nome
         FROM environments
        WHERE organization_id = ? AND excluido_em IS NULL
        ORDER BY nome COLLATE NOCASE ASC
        LIMIT ?`,
      [escopoDeDados(ctx), TETO_AMBIENTES],
    )
    .map((linha) => ({ id: linha.id, nome: linha.nome }));
}

// ---------------------------------------------------------------------------
// Pedir (Central)
// ---------------------------------------------------------------------------

export type EntradaDoPedido = {
  codigo: string;
  unidades: string;
  tipo: string;
  ambiente: string;
  observacao: string;
};

export function entradaDoPedido(dados: FormData): EntradaDoPedido {
  const texto = (campo: string) => {
    const valor = dados.get(campo);
    return typeof valor === 'string' ? valor.trim() : '';
  };
  return {
    codigo: texto('opcao'),
    unidades: texto('unidades') || '1',
    tipo: texto('tipo') || 'UPGRADE',
    ambiente: texto('ambiente'),
    observacao: texto('observacao'),
  };
}

/**
 * Registra o pedido do cliente, no estado `SOLICITADA`.
 *
 * O preço **não vem do formulário**: ele é recalculado aqui por
 * `simularParaEmpresa` e congelado na linha. Preço que viesse do navegador
 * seria preço escolhido pelo cliente, e o aceite passaria a valer sobre um
 * número que a Flex não assinou.
 *
 * O pedido de redução nasce sem valor de propósito: o catálogo precifica
 * acréscimo, e devolver o acréscimo como se fosse o desconto de uma redução
 * afirmaria um número errado. A linha fica sob consulta e a resposta comercial
 * traz o valor novo (registrado como decisão da tarefa).
 */
export function registrarPedido(
  db: Banco,
  ctx: Contexto,
  entrada: EntradaDoPedido,
  escrita: Escrita,
  agora: Date = new Date(),
): ResultadoMudanca {
  exigirPedidoDoCliente(ctx);
  const organizationId = escopoDeDados(ctx);

  if (!eTipoDoCliente(entrada.tipo)) {
    return { ok: false, motivo: 'tipo', campos: { tipo: 'Escolha aumentar ou reduzir.' } };
  }

  let opcao;
  try {
    opcao = opcaoPorCodigo(db, ctx, entrada.codigo);
  } catch (erro) {
    if (erro instanceof OpcaoDesconhecidaError) {
      return {
        ok: false,
        motivo: 'opcao',
        campos: { opcao: 'Escolha uma opção do catálogo.' },
      };
    }
    throw erro;
  }

  const unidades = unidadesDaEntrada(entrada.unidades, opcao.quantidadeMaxima);
  if (unidades === null) {
    return {
      ok: false,
      motivo: 'unidades',
      campos: { unidades: `Informe de 1 a ${opcao.quantidadeMaxima} unidades.` },
    };
  }

  if (entrada.observacao.length > LIMITE_OBSERVACAO) {
    return {
      ok: false,
      motivo: 'campos',
      campos: { observacao: `Use no máximo ${LIMITE_OBSERVACAO} caracteres.` },
    };
  }

  // O ambiente é opcional, mas quando vem tem de ser da empresa da sessão: id
  // de ambiente alheio na requisição é a troca de id que a seção 8 manda
  // testar, e a FK composta do banco também a recusaria.
  let ambienteId: string | null = null;
  if (entrada.ambiente !== '') {
    const ambiente = db.one<{ id: string }>(
      `SELECT id FROM environments
        WHERE id = ? AND organization_id = ? AND excluido_em IS NULL`,
      [entrada.ambiente, organizationId],
    );
    if (!ambiente) {
      return {
        ok: false,
        motivo: 'campos',
        campos: { ambiente: 'Escolha um ambiente da sua empresa.' },
      };
    }
    ambienteId = ambiente.id;
  }

  let simulacao;
  try {
    simulacao = simularParaEmpresa(db, ctx, {
      codigo: opcao.codigo,
      unidades,
      efetivacao: dataDoDia(agora),
    });
  } catch (erro) {
    if (erro instanceof UnidadesInvalidasError) {
      return {
        ok: false,
        motivo: 'unidades',
        campos: { unidades: `Informe de 1 a ${opcao.quantidadeMaxima} unidades.` },
      };
    }
    // Empresa sem configuração vigente: a tela da Central nem chega aqui, mas
    // uma requisição direta chegaria, e a recusa é com frase. Só este erro é
    // traduzido — recusa de permissão e de empresa cruzada continuam subindo,
    // porque transformá-las em "sem configuração" esconderia uma tentativa de
    // acesso indevido atrás de uma frase inocente.
    if (erro instanceof SemConfiguracaoError) {
      return { ok: false, motivo: 'sem_configuracao' };
    }
    throw erro;
  }

  const reducao = entrada.tipo === 'DOWNGRADE';
  // Quem cobra esta mudança, congelado no pedido (`028`). `SEM_COBRANCA_DA_FLEX`
  // é a resposta da simulação no modelo em que o cliente paga o provedor; nos
  // outros dois a Flex fatura, e o preço pode estar definido (`CALCULADA`) ou
  // ainda não (`SOB_CONSULTA`) — a diferença que o aceite precisa enxergar.
  const cobrancaDaFlex = simulacao.tipo !== 'SEM_COBRANCA_DA_FLEX';
  const precoCentavos =
    !reducao && simulacao.tipo === 'CALCULADA' ? simulacao.acrescimoMensalCentavos : null;
  const proporcionalCentavos =
    !reducao && simulacao.tipo === 'CALCULADA' && simulacao.proporcional !== null
      ? simulacao.proporcional.centavos
      : null;

  const tipo = reducao ? 'DOWNGRADE' : opcao.categoria === 'AMBIENTE' ? 'EXPANSAO' : 'UPGRADE';
  const escopo = montarEscopo(entrada, opcao.nome, entregaDaOpcao(opcao, unidades), reducao);
  const iso = agora.toISOString();
  const id = novoId('chg');

  db.transacao(() => {
    db.run(
      `INSERT INTO change_requests
         (id, organization_id, environment_id, tipo, escopo, status, cobranca_da_flex,
          preco_centavos, proporcional_centavos, solicitado_por, solicitado_por_nome,
          solicitado_em, risco_indisponibilidade, criado_em, atualizado_em)
       VALUES (?, ?, ?, ?, ?, 'SOLICITADA', ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        id,
        organizationId,
        ambienteId,
        tipo,
        escopo,
        cobrancaDaFlex ? 1 : 0,
        precoCentavos,
        proporcionalCentavos,
        ctx.userId,
        escrita.ator.nome ?? 'usuário da empresa',
        iso,
        opcao.riscoIndisponibilidade ? 1 : 0,
        iso,
        iso,
      ],
    );

    registrarEvento(
      db,
      {
        ator: escrita.ator,
        origem: escrita.origem,
        organizationId,
        acao: ACAO_AUDITORIA.solicitada,
        entidade: ENTIDADE_MUDANCA,
        entidadeId: id,
        campo: 'status',
        valorAnterior: null,
        valorNovo: 'SOLICITADA',
        detalhe: {
          tipo,
          opcao: opcao.codigo,
          unidades,
          ambiente: ambienteId,
          precoCentavos,
          proporcionalCentavos,
          riscoIndisponibilidade: opcao.riscoIndisponibilidade,
          cobrancaDaFlex,
        },
      },
      agora,
    );
  });

  return { ok: true, id, status: 'SOLICITADA' };
}

/** O escopo escrito: o que foi pedido, mais o que a pessoa acrescentou. */
function montarEscopo(
  entrada: EntradaDoPedido,
  nomeDaOpcao: string,
  entrega: string,
  reducao: boolean,
): string {
  const verbo = reducao ? 'Reduzir' : 'Acrescentar';
  const cabeca = `${verbo}: ${nomeDaOpcao} — ${entrega}.`;
  return entrada.observacao === '' ? cabeca : `${cabeca}\n\n${entrada.observacao}`;
}

// ---------------------------------------------------------------------------
// Aceitar o valor (Central)
// ---------------------------------------------------------------------------

/**
 * O aceite do cliente ao valor do pedido (seção 5.6: "confirmação de preço e
 * aceite antes da execução").
 *
 * Só aceita o que tem valor da Flex: aceite sobre pedido sem preço seria aceite
 * de nada, e deixaria a trilha afirmando que o cliente concordou com um valor
 * que não existe. O aceite também não é transição: ele carimba `aceito_em` e o
 * estado continua onde está — quem agenda é a Flex, depois.
 */
export function aceitarValor(
  db: Banco,
  ctx: Contexto,
  id: string,
  escrita: Escrita,
  agora: Date = new Date(),
): ResultadoMudanca {
  exigirPedidoDoCliente(ctx);
  const organizationId = escopoDeDados(ctx);
  const atual = mudancaPorId(db, organizationId, id);
  if (!atual) return { ok: false, motivo: 'inexistente' };

  if (!temValorDaFlex(atual)) {
    return {
      ok: false,
      motivo: 'requisitos',
      frase: 'Este pedido não tem valor da Flex a aceitar.',
    };
  }
  if (atual.status !== 'AGUARDANDO_PAGAMENTO' && atual.status !== 'APROVADA') {
    return {
      ok: false,
      motivo: 'transicao',
      frase: `Um pedido ${ROTULO_STATUS_MUDANCA[atual.status].toLocaleLowerCase('pt-BR')} não está esperando o seu aceite.`,
    };
  }
  if (atual.aceitoEm) return { ok: true, id, status: atual.status };

  const iso = agora.toISOString();
  db.transacao(() => {
    // `AND aceito_em IS NULL AND status = ?`: dois cliques no mesmo botão, ou
    // um aceite chegando depois de a Flex já ter mexido no pedido, não
    // reescrevem o carimbo nem geram uma segunda linha de trilha.
    const escrito = db.run(
      `UPDATE change_requests
          SET aceito_em = ?, aceito_por = ?, atualizado_em = ?
        WHERE id = ? AND organization_id = ? AND aceito_em IS NULL AND status = ?`,
      [iso, ctx.userId, iso, id, organizationId, atual.status],
    );
    if (Number(escrito.alteradas ?? 0) === 0) return;
    registrarEvento(
      db,
      {
        ator: escrita.ator,
        origem: escrita.origem,
        organizationId,
        acao: ACAO_AUDITORIA.aceita,
        entidade: ENTIDADE_MUDANCA,
        entidadeId: id,
        campo: 'aceito_em',
        valorAnterior: null,
        valorNovo: iso,
        detalhe: {
          precoCentavos: atual.precoCentavos,
          proporcionalCentavos: atual.proporcionalCentavos,
        },
      },
      agora,
    );
  });

  return { ok: true, id, status: atual.status };
}

// ---------------------------------------------------------------------------
// Decidir (Painel)
// ---------------------------------------------------------------------------

export type EntradaDaDecisao = {
  id: string;
  organizacao: string;
  acao: string;
  motivo: string;
  agendadoPara: string;
  janelaInicio: string;
  janelaFim: string;
  politicaBackup: string;
  preco: string;
  proporcional: string;
};

export function entradaDaDecisao(dados: FormData): EntradaDaDecisao {
  const texto = (campo: string) => {
    const valor = dados.get(campo);
    return typeof valor === 'string' ? valor.trim() : '';
  };
  return {
    id: texto('solicitacao'),
    organizacao: texto('organizacao'),
    acao: texto('acao'),
    motivo: texto('motivo'),
    agendadoPara: texto('agendado_para'),
    janelaInicio: texto('janela_inicio'),
    janelaFim: texto('janela_fim'),
    politicaBackup: texto('politica_backup'),
    preco: texto('preco'),
    proporcional: texto('proporcional'),
  };
}

/**
 * Faz o pedido andar, ou diz o que falta.
 *
 * A ordem das recusas é a ordem em que elas podem acontecer: a ação existe, o
 * pedido existe e é da empresa informada, a transição é válida pela seção 7, os
 * campos da ação vieram, e **então** a lista de requisitos está vazia. A última
 * é a que a regra não negocia, e por isso ela é a última: nenhuma outra recusa
 * pode mascará-la.
 */
export function decidirMudanca(
  db: Banco,
  ctx: Contexto,
  entrada: EntradaDaDecisao,
  escrita: Escrita,
  agora: Date = new Date(),
): ResultadoMudanca {
  exigirDecisaoDaFlex(ctx);
  const organizationId = escopoDeDados(ctx, entrada.organizacao || null);

  if (!eAcaoMudanca(entrada.acao)) {
    return { ok: false, motivo: 'transicao', frase: 'Ação desconhecida.' };
  }
  const acao: AcaoMudanca = entrada.acao;
  const definicao = DEFINICAO_ACAO[acao];

  const atual = mudancaPorId(db, organizationId, entrada.id);
  if (!atual) return { ok: false, motivo: 'inexistente' };

  if (!definicao.de.includes(atual.status)) {
    return {
      ok: false,
      motivo: 'transicao',
      frase: `"${definicao.rotulo}" não se aplica a um pedido ${ROTULO_STATUS_MUDANCA[atual.status].toLocaleLowerCase('pt-BR')}.`,
    };
  }
  if (acao === 'validar' && atual.validadoTecnicamenteEm !== null) {
    return { ok: true, id: atual.id, status: atual.status };
  }
  // A mesma condição que `acoesDisponiveis` usa para esconder o botão, imposta
  // aqui: a tela não é a regra. Sem isto, uma requisição direta punha a Central
  // em "Aguardando pagamento" dizendo "falta o seu aceite do valor" sobre
  // infraestrutura que o cliente paga ao provedor (achado da revisão da 6.8).
  if (acao === 'cobrar' && !temValorDaFlex(atual)) {
    return {
      ok: false,
      motivo: 'requisitos',
      frase: precoPorDefinir(atual)
        ? 'Informe o preço na aprovação antes de pedir o aceite do cliente.'
        : 'Este pedido não tem valor da Flex a ser aceito.',
    };
  }
  // A outra metade da condição de `acoesDisponiveis`: pedido já aceito não
  // volta a "aguardando pagamento", senão a Central diria "falta o seu aceite"
  // sobre um valor que o cliente já aceitou — e o aceite é idempotente, então
  // ele não teria como desfazer a frase (achado do portão da fase 6).
  if (acao === 'cobrar' && atual.aceitoEm !== null) {
    return {
      ok: false,
      motivo: 'requisitos',
      frase: 'O cliente já aceitou o valor deste pedido.',
    };
  }
  const destino = definicao.destino;
  if (destino !== null && !eTransicaoValida(atual.status, destino)) {
    return { ok: false, motivo: 'transicao', frase: 'Esta transição não é permitida.' };
  }

  // Campos da ação, antes dos requisitos: sem a data não há o que conferir, e a
  // recusa certa é "informe a data", não "falta agendamento".
  const campos: Partial<Record<string, string>> = {};
  if (definicao.exigeMotivo && entrada.motivo.length < 5) {
    campos['motivo'] = 'Escreva o motivo da recusa: ele é o que o cliente lê.';
  }
  if (definicao.exigeMotivo && entrada.motivo.length > LIMITE_MOTIVO_RECUSA) {
    campos['motivo'] = `Use no máximo ${LIMITE_MOTIVO_RECUSA} caracteres.`;
  }
  // Os instantes chegam como o `datetime-local` os manda (hora de Brasília,
  // sem fuso) e são convertidos aqui para UTC, como toda outra coluna de
  // instante do projeto. Converter na borda, e não na tela, é o que garante que
  // a hora gravada não dependa do fuso da máquina de quem abriu a página.
  let agendadoParaUtc: string | null = null;
  let janelaInicioUtc: string | null = null;
  let janelaFimUtc: string | null = null;

  // O preço entra na aprovação: é a resposta comercial ao pedido, e sem ele o
  // aceite do cliente não teria objeto. Só é cobrado quando a Flex fatura e o
  // valor ainda não está definido — mudança do provedor não tem preço da Flex a
  // informar, e redefinir um preço já calculado é outra conversa.
  let precoNovoCentavos: number | null = null;
  let proporcionalNovoCentavos: number | null = null;
  const precisaDePreco = definicao.aceitaPreco && precoPorDefinir(atual);

  if (precisaDePreco) {
    precoNovoCentavos = centavosDaEntrada(entrada.preco);
    if (precoNovoCentavos === null) {
      campos['preco'] =
        'Informe o acréscimo mensal desta mudança, em reais. Use 0 para cortesia.';
    }
    if (entrada.proporcional !== '') {
      proporcionalNovoCentavos = centavosDaEntrada(entrada.proporcional);
      if (proporcionalNovoCentavos === null) {
        campos['proporcional'] = 'Informe o proporcional em reais, ou deixe em branco.';
      }
    }
  }

  if (definicao.exigeAgendamento) {
    agendadoParaUtc = instanteDeBrasilia(entrada.agendadoPara);
    if (agendadoParaUtc === null) {
      campos['agendado_para'] = 'Informe a data e a hora da execução.';
    } else if (agendadoParaUtc < agora.toISOString()) {
      // Execução marcada para ontem faria a Central escrever "Execução marcada
      // para" uma data já passada, que é afirmação falsa sobre o estado.
      campos['agendado_para'] = 'A execução não pode ser marcada para uma data que já passou.';
    }
    if (atual.riscoIndisponibilidade) {
      // A mudança que derruba o ambiente só é marcada com janela e backup
      // declarados — é o que a seção 5.6 exige, e é aqui que a equipe tem a
      // informação para declarar.
      janelaInicioUtc = instanteDeBrasilia(entrada.janelaInicio);
      janelaFimUtc = instanteDeBrasilia(entrada.janelaFim);
      if (janelaInicioUtc === null || janelaFimUtc === null) {
        campos['janela_inicio'] = 'Informe o início e o fim da janela de manutenção.';
      } else if (janelaFimUtc < janelaInicioUtc) {
        campos['janela_fim'] = 'O fim da janela não pode ser antes do início.';
      } else if (
        agendadoParaUtc !== null &&
        (agendadoParaUtc < janelaInicioUtc || agendadoParaUtc > janelaFimUtc)
      ) {
        // A janela existe para limitar a execução. Marcar a execução fora dela
        // deixaria a Central afirmando duas datas que se contradizem — e a que
        // o sistema usa seria a de fora da janela (achado da revisão da 6.8).
        campos['agendado_para'] =
          'A execução tem de acontecer dentro da janela de manutenção declarada.';
      }
      const politica = entrada.politicaBackup;
      if (politica.length < 5) {
        campos['politica_backup'] =
          'Descreva a política de backup: o que é salvo antes e como se volta.';
      } else if (politica.length > LIMITE_POLITICA_BACKUP) {
        campos['politica_backup'] = `Use no máximo ${LIMITE_POLITICA_BACKUP} caracteres.`;
      }
    }
  }
  if (Object.keys(campos).length > 0) return { ok: false, motivo: 'campos', campos };

  // A visão do pedido **depois** dos campos desta ação, para os requisitos
  // julgarem o que vai ficar gravado e não o que está gravado.
  const projetado: SolicitacaoDeMudanca = {
    ...atual,
    validadoTecnicamenteEm:
      acao === 'validar' ? agora.toISOString() : atual.validadoTecnicamenteEm,
    aprovadoEm: destino === 'APROVADA' ? agora.toISOString() : atual.aprovadoEm,
    precoCentavos: precisaDePreco ? precoNovoCentavos : atual.precoCentavos,
    proporcionalCentavos: precisaDePreco
      ? (proporcionalNovoCentavos ?? atual.proporcionalCentavos)
      : atual.proporcionalCentavos,
    agendadoPara: definicao.exigeAgendamento ? agendadoParaUtc : atual.agendadoPara,
    janelaManutencaoId:
      definicao.exigeAgendamento && atual.riscoIndisponibilidade
        ? (atual.janelaManutencaoId ?? 'janela-a-criar')
        : atual.janelaManutencaoId,
    politicaBackup:
      definicao.exigeAgendamento && atual.riscoIndisponibilidade
        ? entrada.politicaBackup
        : atual.politicaBackup,
  };

  if (destino !== null) {
    const faltam = requisitosDaTransicao(projetado, destino);
    if (faltam.length > 0) {
      return { ok: false, motivo: 'requisitos', frase: recusaPorRequisitos(faltam) };
    }
  }

  const iso = agora.toISOString();

  try {
    db.transacao(() => {
    let janelaId = atual.janelaManutencaoId;

    // Agendar mudança com risco registra a janela, porque é a janela que a
    // seção 5.6 exige antes da execução. Uma linha de `manutencoes` por
    // pedido, reutilizada quando ele é reagendado.
    if (definicao.exigeAgendamento && atual.riscoIndisponibilidade) {
      if (janelaId === null) {
        janelaId = novoId('mnt');
        db.run(
          `INSERT INTO manutencoes
             (id, organization_id, environment_id, titulo, descricao, status,
              indisponibilidade_prevista, inicio_previsto, fim_previsto,
              responsavel_nome, criado_em, atualizado_em)
           VALUES (?, ?, ?, ?, ?, 'PLANEJADA', 1, ?, ?, ?, ?, ?)`,
          [
            janelaId,
            organizationId,
            atual.ambienteId,
            tituloDaJanela(atual),
            atual.escopo,
            janelaInicioUtc,
            janelaFimUtc,
            escrita.ator.nome ?? null,
            iso,
            iso,
          ],
        );
      } else {
        db.run(
          `UPDATE manutencoes
              SET inicio_previsto = ?, fim_previsto = ?, atualizado_em = ?
            WHERE id = ? AND organization_id = ?`,
          [janelaInicioUtc, janelaFimUtc, iso, janelaId, organizationId],
        );
      }
      registrarEvento(
        db,
        {
          ator: escrita.ator,
          origem: escrita.origem,
          organizationId,
          acao: ACAO_AUDITORIA.janela,
          entidade: ENTIDADE_JANELA,
          entidadeId: janelaId,
          campo: 'inicio_previsto',
          valorAnterior: atual.janelaInicio,
          valorNovo: janelaInicioUtc,
          detalhe: { solicitacao: atual.id, fimPrevisto: janelaFimUtc },
        },
        agora,
      );
    }

    const depois: Record<string, unknown> = {};
    const antes: Record<string, unknown> = {};
    const atribuir = (coluna: string, anterior: unknown, novo: unknown) => {
      antes[coluna] = anterior;
      depois[coluna] = novo;
    };

    if (acao === 'validar') {
      atribuir('validado_tecnicamente_em', atual.validadoTecnicamenteEm, iso);
      db.run(
        `UPDATE change_requests
            SET validado_tecnicamente_em = ?, validado_tecnicamente_por = ?, atualizado_em = ?
          WHERE id = ? AND organization_id = ?`,
        [iso, ctx.userId, iso, atual.id, organizationId],
      );
    } else if (destino !== null) {
      atribuir('status', atual.status, destino);
      const sets: string[] = ['status = ?', 'atualizado_em = ?'];
      const valores: Array<string | number | null> = [destino, iso];

      if (destino === 'APROVADA') {
        atribuir('aprovado_em', atual.aprovadoEm, iso);
        sets.push('aprovado_em = ?', 'aprovado_por = ?');
        valores.push(iso, ctx.userId);
        if (precisaDePreco) {
          // Cada valor vai à trilha como campo próprio: "de nulo para R$ X" é
          // o registro que a seção 8 pede de uma alteração de preço.
          atribuir('preco_centavos', atual.precoCentavos, precoNovoCentavos);
          sets.push('preco_centavos = ?');
          valores.push(precoNovoCentavos);
          if (proporcionalNovoCentavos !== null) {
            atribuir('proporcional_centavos', atual.proporcionalCentavos, proporcionalNovoCentavos);
            sets.push('proporcional_centavos = ?');
            valores.push(proporcionalNovoCentavos);
          }
        }
      }
      if (destino === 'AGENDADA') {
        atribuir('agendado_para', atual.agendadoPara, agendadoParaUtc);
        sets.push('agendado_para = ?');
        valores.push(agendadoParaUtc);
        if (atual.riscoIndisponibilidade) {
          atribuir('politica_backup', atual.politicaBackup, entrada.politicaBackup);
          sets.push('janela_manutencao_id = ?', 'politica_backup = ?');
          valores.push(janelaId, entrada.politicaBackup);
        }
      }
      if (destino === 'EXECUTANDO') {
        atribuir('executado_em', atual.executadoEm, iso);
        sets.push('executado_em = ?');
        valores.push(iso);
      }
      if (destino === 'CONCLUIDA') {
        atribuir('concluido_em', atual.concluidoEm, iso);
        sets.push('concluido_em = ?');
        valores.push(iso);
      }
      if (destino === 'RECUSADA') {
        atribuir('motivo_recusa', atual.motivoRecusa, entrada.motivo);
        sets.push('motivo_recusa = ?');
        valores.push(entrada.motivo);
      }

      // `AND status = ?`: duas decisões concorrentes sobre o mesmo pedido
      // comitavam as duas, e "executar" + "recusar" a partir de AGENDADA
      // deixavam uma linha RECUSADA com `executado_em` preenchido. Quem chega
      // depois não grava, e a tela recarrega mostrando o estado que venceu.
      const escrito = db.run(
        `UPDATE change_requests SET ${sets.join(', ')}
          WHERE id = ? AND organization_id = ? AND status = ?`,
        [...valores, atual.id, organizationId, atual.status],
      );
      if (Number(escrito.alteradas ?? 0) === 0) {
        throw new MudancaJaDecididaError();
      }
    }

    registrarAlteracao(
      db,
      {
        ator: escrita.ator,
        origem: escrita.origem,
        organizationId,
        acao: acao === 'validar' ? ACAO_AUDITORIA.validada : ACAO_AUDITORIA.estado,
        entidade: ENTIDADE_MUDANCA,
        entidadeId: atual.id,
        antes,
        depois,
        detalhe: { acao },
      },
      agora,
    );
    });
  } catch (erro) {
    if (erro instanceof MudancaJaDecididaError) {
      return { ok: false, motivo: 'concorrencia', frase: erro.message };
    }
    throw erro;
  }

  return { ok: true, id: atual.id, status: destino ?? atual.status };
}

/**
 * Reais digitados pela equipe virados em centavos, ou `null` se não for número.
 *
 * Reaproveita `reaisParaCentavos`, que é a conversão que o resto do financeiro
 * usa: escrever outra aqui faria "1.234,56" valer coisas diferentes em telas
 * diferentes.
 */
function centavosDaEntrada(texto: string): number | null {
  if (texto.trim() === '') return null;
  const centavos = reaisParaCentavos(texto);
  if (typeof centavos !== 'number' || centavos < 0) return null;
  return centavos;
}

function tituloDaJanela(solicitacao: SolicitacaoDeMudanca): string {
  const alvo = solicitacao.ambienteNome ? ` — ${solicitacao.ambienteNome}` : '';
  return `Execução de mudança de infraestrutura${alvo}`.slice(0, 160);
}
