/**
 * Faturas: emissão do ciclo, estados da seção 7, itens e histórico
 * (seções 5.5 e 7; tarefa 5.4).
 *
 * ---------------------------------------------------------------------------
 * A fatura é emitida por um ato, e cobra o que a assinatura diz
 * ---------------------------------------------------------------------------
 * Não há rotina noturna aqui, e isso é escolha: faturar é o ato que cria
 * dívida, e um agendador que ninguém observou emitindo dinheiro é o que produz
 * cobrança errada em silêncio. A emissão é chamada — hoje pelo cartão de
 * cobrança do contrato, amanhã pela rotina do financeiro interno (tarefa 5.10)
 * — e é **idempotente por contrato e competência**: o mesmo mês faturado duas
 * vezes recusa a segunda, inclusive quando a cobrança foi encerrada e outra
 * nasceu no mesmo contrato (achado da revisão desta tarefa).
 *
 * O que a fatura cobra sai da versão **congelada na assinatura**
 * (`condicoesCongeladasDaAssinatura`), e a mensalidade derivada é conferida
 * contra `subscriptions.valor_mensal_centavos` antes de qualquer linha ser
 * escrita. Divergência não é arredondada: ela recusa a emissão. Uma fatura que
 * cobra um número que a cobrança não registra é dinheiro sem origem.
 *
 * ---------------------------------------------------------------------------
 * Por que `PAGA` não é alcançável daqui
 * ---------------------------------------------------------------------------
 * Esta superfície move a fatura pelo mapa da seção 7, menos para `PAGA`:
 * "paga" é consequência de pagamento registrado e conferido (tarefa 5.7), e o
 * esquema cobra o mesmo (a fatura só é `PAGA` com data de pagamento e valor
 * recebido igual ao cobrado). Deixar um operador declarar "paga" sem dinheiro
 * no caixa seria apagar dívida por digitação.
 *
 * ---------------------------------------------------------------------------
 * Guarda e recorte
 * ---------------------------------------------------------------------------
 * Toda função exportada confere por conta própria (D-250, D-252):
 *
 *   * escrita — escopo `FLEX`, `financeiro.editar` e `contrato.ler`, a mesma
 *     guarda da assinatura, porque a condição vem do contrato;
 *   * leitura no Painel — escopo `FLEX` e `financeiro.ler`. Sem `preco.ler`:
 *     o que esta leitura publica é o que **foi cobrado** da empresa, não a
 *     tabela de preços da proposta;
 *   * leitura na Central — fica em `lib/central/faturas.ts`, escopo `CLIENTE`.
 *
 * A organização vem da sessão (ou do escopo de dados, para a Flex) e entra no
 * `WHERE` de cada consulta; todo id que chega da requisição é entrada hostil, e
 * o par fatura/assinatura é conferido no servidor.
 */
import {
  ATOR_SISTEMA,
  ORIGEM_SISTEMA,
  registrarAlteracao,
  registrarEvento,
} from '../auditoria.ts';
import { exigirEscopo, exigirPermissao } from '../auth/rbac.ts';
import type { Ator, Origem } from '../auditoria.ts';
import type { Banco } from '../db/driver.ts';
import { repositorio } from '../db/repositorio.ts';
import { dataDoDia } from '../dominio/formato.ts';
import { novoId } from '../dominio/id.ts';
import {
  eStatusAssinatura,
  eStatusFatura,
  STATUS_ASSINATURA_QUE_COBRA,
  transicaoDeFaturaPermitida,
  type StatusFatura,
} from '../dominio/financeiro.ts';
import { log } from '../log.ts';
import { instanteDoAto } from '../propostas/ciclo.ts';
import { contextoDoSistema, type Contexto } from '../tenant/contexto.ts';
import { condicoesCongeladasDaAssinatura, type LinhaAssinatura } from './assinaturas.ts';
import type { CondicoesDerivadas } from './derivacao.ts';
import {
  competenciaPassouDaVigencia,
  competenciaSeguinte,
  itensDaFatura,
  mesesDentroDaVigencia,
  totalDaFatura,
  vencimentoDaCompetencia,
  type ItemDeFatura,
} from './ciclo-fatura.ts';
import type { MotivoFalhaFatura } from './faturas-tipos.ts';

/** As ações desta superfície na trilha. */
export const ACAO_FATURA = {
  emitida: 'fatura.emitida',
  statusAlterado: 'fatura.status.alterado',
} as const;

/**
 * Teto de uma linha de fatura, o mesmo de `invoice_itens` em 021. Conferido
 * aqui para a recusa virar frase em vez de erro cru de `CHECK`.
 */
const TETO_LINHA = 100_000_000_000;

/** Quantas faturas o histórico lê de uma vez. Rede, não paginação. */
export const LIMITE_HISTORICO_FATURAS = 36;

export type { MotivoFalhaFatura } from './faturas-tipos.ts';

export type ResultadoEmissao =
  | {
      ok: true;
      faturaId: string;
      numero: string;
      competencia: string;
      vencimentoEm: string;
      totalCentavos: number;
      itens: ItemDeFatura[];
    }
  | { ok: false; motivo: MotivoFalhaFatura };

export type ResultadoTransicaoDeFatura =
  | { ok: true; faturaId: string; de: StatusFatura; para: StatusFatura }
  | { ok: false; motivo: MotivoFalhaFatura };

export type LinhaFatura = {
  id: string;
  organization_id: string;
  subscription_id: string | null;
  numero: string;
  competencia: string;
  status: string;
  status_em: string;
  vencimento_em: string;
  aberta_em: string | null;
  valor_total_centavos: number;
  valor_pago_centavos: number;
  pago_em: string | null;
  cancelado_em: string | null;
  cancelamento_motivo: string | null;
  estornado_em: string | null;
  estorno_motivo: string | null;
  criado_em: string;
};

export type LinhaItemDeFatura = {
  id: string;
  ordem: number;
  descricao: string;
  tipo_receita: string;
  quantidade: number;
  valor_unitario_centavos: number;
};

function guardarEscrita(ctx: Contexto): void {
  exigirEscopo(ctx, 'FLEX');
  exigirPermissao(ctx, 'financeiro.editar');
  // A fatura cobra a condição do contrato, e a derivação consulta o aceite.
  exigirPermissao(ctx, 'contrato.ler');
}

function guardarLeituraNoPainel(ctx: Contexto): void {
  exigirEscopo(ctx, 'FLEX');
  exigirPermissao(ctx, 'financeiro.ler');
}

/**
 * Emite a fatura do ciclo em aberto da assinatura.
 *
 * A competência é sempre `subscriptions.proxima_competencia`: ela não vem da
 * requisição. Deixar a competência ser escolhida pela tela abriria a porta para
 * faturar um mês arbitrário — e a fila de cobrança deixaria de ser a sequência
 * que o contrato descreve.
 *
 * A fatura nasce `RASCUNHO` com as linhas, e é aberta dentro da mesma
 * transação: `RASCUNHO` é o estado em que o esquema permite escrever itens, e
 * `trg_invoices_abre_com_itens` só deixa abrir quando o total confere com a
 * soma deles. Fatura meio emitida não sobrevive a esta função.
 */
export function emitirFaturaDoCiclo(
  db: Banco,
  ctx: Contexto,
  entrada: {
    assinaturaId: string;
    /**
     * O contrato de que a cobrança é, quando quem chama já o conhece.
     *
     * A borda de servidor lê a empresa do contrato e recebe o id da assinatura
     * de um campo oculto: sem conferir o par, operador da mesma empresa que
     * trocasse o campo faturaria **outra** cobrança dela (mesmo achado da 5.3).
     */
    contratoId?: string;
    organizacao?: string | null;
  },
  contexto: { ator: Ator; origem: Origem; agora?: Date },
): ResultadoEmissao {
  guardarEscrita(ctx);
  const relogio = contexto.agora ?? new Date();

  return db.transacao((): ResultadoEmissao => {
    const repo = repositorio(db, ctx);
    const organizacao = repo.organizacaoDe(entrada.organizacao);

    const avaliado = avaliarCiclo(db, ctx, entrada, organizacao);
    if (!avaliado.ok) return { ok: false, motivo: avaliado.motivo };
    const { assinatura, competencia, condicoes, itens, totalCentavos, primeiroCiclo, mesesACobrar } =
      avaliado;

    const faturaId = novoId('inv');
    const numero = numeroDaFatura(competencia, faturaId);
    const vencimentoEm = vencimentoDaCompetencia(competencia, assinatura.dia_vencimento);
    const iso = relogio.toISOString();

    // A trilha vem antes das linhas, na mesma transação: qualquer `CHECK` que
    // recuse adiante derruba as duas juntas.
    registrarEvento(
      db,
      {
        ator: contexto.ator,
        origem: contexto.origem,
        organizationId: organizacao,
        acao: ACAO_FATURA.emitida,
        entidade: 'invoices',
        entidadeId: faturaId,
        // O nascimento do dinheiro recorrente vai à trilha com valor anterior e
        // valor novo, como manda o limite de auditoria do projeto: a fatura não
        // existia, então o anterior é zero, não `null` (mesma regra da cobrança
        // avulsa, do webhook e do lançamento manual; achado da revisão do
        // portão da fase 5).
        campo: 'valor_total_centavos',
        valorAnterior: 0,
        valorNovo: totalCentavos,
        detalhe: {
          assinaturaId: assinatura.id,
          contratoId: assinatura.contrato_id,
          versaoId: condicoes.versaoId,
          numeroVersao: condicoes.numeroVersao,
          competencia,
          vencimentoEm,
          // `numeroFatura`, nunca `codigo`: o redator de segredos da trilha
          // apaga campo cujo nome contenha "codigo" (mesma escolha da 3.14).
          numeroFatura: numero,
          totalCentavos,
          linhas: itens.length,
          primeiroCiclo,
          mesesDoCiclo: condicoes.mesesDoCiclo,
          mesesCobrados: mesesACobrar,
        },
      },
      relogio,
    );

    repo.inserir(
      'invoices',
      {
        id: faturaId,
        subscription_id: assinatura.id,
        numero,
        competencia,
        status: 'RASCUNHO',
        status_em: iso,
        vencimento_em: vencimentoEm,
        aberta_em: null,
        valor_total_centavos: totalCentavos,
        valor_pago_centavos: 0,
        gateway_fatura_id: null,
        criado_por_user_id: ctx.userId ?? null,
        criado_em: iso,
        atualizado_em: iso,
      },
      organizacao,
    );

    for (const item of itens) {
      repo.inserir(
        'invoice_itens',
        {
          id: novoId('iit'),
          invoice_id: faturaId,
          ordem: item.ordem,
          descricao: item.descricao,
          tipo_receita: item.tipoReceita,
          quantidade: item.quantidade,
          valor_unitario_centavos: item.valorUnitarioCentavos,
          criado_em: iso,
        },
        organizacao,
      );
    }

    // Abre na mesma transação. `status_em` tem de crescer (gatilho de
    // transição), e emitir e abrir acontecem no mesmo milissegundo.
    const abertura = instanteDoAto(iso, relogio).toISOString();
    const abriu = repo.atualizar(
      'invoices',
      faturaId,
      { status: 'ABERTA', status_em: abertura, aberta_em: abertura, atualizado_em: abertura },
      organizacao,
    );
    if (abriu !== 1) throw new Error(`abertura da fatura afetou ${abriu} linha(s)`);

    // O ciclo anda sempre, inclusive para além do fim da vigência.
    //
    // Zerar a competência aqui seria o natural — "não há mais o que faturar" —,
    // e o esquema recusa: assinatura `ATIVA` ou `EM_ATRASO` sem
    // `proxima_competencia` é estado proibido (`CHECK` de `subscriptions`), e
    // com razão, porque cobrança ativa sem ciclo é cobrança que ninguém sabe
    // quando cobra. Encerrar a assinatura por conta própria também não serve:
    // `ENCERRADA` é terminal, e fim de vigência costuma virar renovação por
    // aditivo. Então a competência avança e a **emissão** é que recusa, com a
    // frase de `fim_de_vigencia`, até alguém renovar ou encerrar (D-318).
    const proxima = competenciaSeguinte(competencia, mesesACobrar);
    registrarAlteracao(
      db,
      {
        ator: contexto.ator,
        origem: contexto.origem,
        organizationId: organizacao,
        acao: ACAO_FATURA.emitida,
        entidade: 'subscriptions',
        entidadeId: assinatura.id,
        antes: { proxima_competencia: assinatura.proxima_competencia },
        depois: { proxima_competencia: proxima },
        campos: ['proxima_competencia'],
      },
      relogio,
    );
    const andou = repo.atualizar(
      'subscriptions',
      assinatura.id,
      { proxima_competencia: proxima, atualizado_em: abertura },
      organizacao,
    );
    if (andou !== 1) throw new Error(`avanço do ciclo afetou ${andou} linha(s)`);

    return {
      ok: true,
      faturaId,
      numero,
      competencia,
      vencimentoEm,
      totalCentavos,
      itens,
    };
  });
}

type CicloAvaliado =
  | {
      ok: true;
      assinatura: LinhaAssinatura;
      competencia: string;
      condicoes: CondicoesDerivadas;
      itens: ItemDeFatura[];
      totalCentavos: number;
      primeiroCiclo: boolean;
      /** Quantos meses do ciclo esta fatura cobra: o ciclo, ou o que resta da vigência. */
      mesesACobrar: number;
    }
  | { ok: false; motivo: MotivoFalhaFatura };

/**
 * Decide se o ciclo pode ser faturado, e com quais linhas. **Não escreve nada.**
 *
 * É o miolo que a emissão executa e que a tela consulta em ensaio: a regra de
 * "pode faturar?" existe uma vez só, então o botão da tela nunca fica
 * disponível para um ato que o serviço recusaria, e nenhuma das duas superfícies
 * reimplementa a conferência.
 */
function avaliarCiclo(
  db: Banco,
  ctx: Contexto,
  entrada: { assinaturaId: string; contratoId?: string },
  organizacao: string,
): CicloAvaliado {
  const repo = repositorio(db, ctx);

  const assinatura = repo.um<LinhaAssinatura>('subscriptions', entrada.assinaturaId, {
    organizacao,
  });
  if (!assinatura) return { ok: false, motivo: 'assinatura_inexistente' };
  if (entrada.contratoId && assinatura.contrato_id !== entrada.contratoId) {
    return { ok: false, motivo: 'assinatura_inexistente' };
  }

  // `ATIVA` e `EM_ATRASO` faturam; pendente, suspensa, cancelada e encerrada
  // não (ver `STATUS_ASSINATURA_QUE_COBRA`). Suspensa não faturar é o que dará
  // efeito à política de inadimplência da tarefa 5.14. Status fora do catálogo
  // não é normalizado em silêncio: seria faturar por engano.
  if (!eStatusAssinatura(assinatura.status)) {
    throw new Error(`status de assinatura fora do catálogo: ${assinatura.status}`);
  }
  if (!STATUS_ASSINATURA_QUE_COBRA.includes(assinatura.status)) {
    return { ok: false, motivo: 'assinatura_nao_cobra' };
  }

  const competencia = assinatura.proxima_competencia;
  if (!competencia) return { ok: false, motivo: 'sem_competencia' };
  if (competenciaPassouDaVigencia(competencia, assinatura.fim_em)) {
    return { ok: false, motivo: 'fim_de_vigencia' };
  }

  // Idempotência por **contrato** e competência, dita em frase antes de o
  // índice parcial do esquema dizer em erro.
  //
  // Por contrato, e não por assinatura: o esquema permite uma assinatura viva
  // por contrato, e nada impede encerrar a cobrança e criar outra no mesmo
  // contrato — a nova nasce com a competência do início da vigência, e uma
  // conferência presa ao `subscription_id` não enxergaria as faturas da
  // anterior. Novembro seria cobrado duas vezes, as duas faturas vivas e as
  // duas visíveis para a empresa (achado da revisão desta tarefa). Fatura
  // cancelada não conta: reemitir depois de um erro é o caso que o índice do
  // esquema deixa passar de propósito.
  const DO_CONTRATO =
    'subscription_id IN (SELECT id FROM subscriptions' +
    '                     WHERE contrato_id = ? AND organization_id = ?)';
  const vivasNaCompetencia = repo.contar('invoices', {
    organizacao,
    onde: `${DO_CONTRATO} AND competencia = ? AND status <> 'CANCELADA'`,
    parametros: [assinatura.contrato_id, organizacao, competencia],
  });
  if (vivasNaCompetencia > 0) return { ok: false, motivo: 'fatura_existente' };

  const leitura = condicoesCongeladasDaAssinatura(db, ctx, assinatura, organizacao);
  if (!leitura.ok) return { ok: false, motivo: leitura.motivo };
  const condicoes = leitura.condicoes;

  // A fatura cobra o que a cobrança registra. Divergência entre a mensalidade
  // da assinatura e a derivada da versão aceita recusa a emissão: é sinal de
  // aditivo aceito sem a cobrança ter sido atualizada, e faturar aqui cobraria
  // um valor que a Central não mostra.
  if (condicoes.valorMensalCentavos !== assinatura.valor_mensal_centavos) {
    return { ok: false, motivo: 'condicoes_divergentes' };
  }

  // Primeiro ciclo é o que decide se as cobranças únicas entram: implantação
  // cobrada em toda fatura é o defeito clássico desta rotina. A conta é do
  // **contrato**, pelo mesmo motivo da idempotência acima — senão uma cobrança
  // recriada cobraria a implantação de novo. Fatura cancelada não conta: ela
  // não cobrou nada, então a implantação segue por cobrar.
  const jaFaturadas = repo.contar('invoices', {
    organizacao,
    onde: `${DO_CONTRATO} AND status <> 'CANCELADA'`,
    parametros: [assinatura.contrato_id, organizacao],
  });
  const primeiroCiclo = jaFaturadas === 0;

  // Quantos meses deste ciclo cabem na vigência. Ciclo anual com seis meses de
  // contrato pela frente cobra seis, não doze: cobrar o ciclo cheio seria
  // cobrar mês que ninguém contratou (achado da revisão desta tarefa).
  const mesesACobrar = mesesDentroDaVigencia(
    competencia,
    condicoes.mesesDoCiclo,
    assinatura.fim_em,
  );
  const itens = itensDaFatura(condicoes, { primeiroCiclo, mesesACobrar });
  const totalCentavos = totalDaFatura(itens);
  if (totalCentavos <= 0) return { ok: false, motivo: 'total_invalido' };
  // Teto do esquema (`abs(quantidade * valor_unitario_centavos)`), dito em
  // frase: estourá-lo mataria a emissão com erro cru de `CHECK`.
  if (itens.some((item) => Math.abs(item.quantidade * item.valorUnitarioCentavos) > TETO_LINHA)) {
    return { ok: false, motivo: 'total_invalido' };
  }

  return {
    ok: true,
    assinatura,
    competencia,
    condicoes,
    itens,
    totalCentavos,
    primeiroCiclo,
    mesesACobrar,
  };
}

/**
 * O ensaio da emissão, para a tela do Painel: o que a próxima fatura cobraria,
 * ou o motivo de não ser possível emitir agora.
 *
 * Guarda própria, a da escrita (D-250, D-252): quem lê isto é quem vê o botão
 * de faturar, e quem não pode faturar não precisa do ensaio.
 */
export function ensaioDeEmissao(
  db: Banco,
  ctx: Contexto,
  assinaturaId: string,
  organizacaoPedida?: string | null,
):
  | { ok: true; competencia: string; totalCentavos: number; linhas: number }
  | { ok: false; motivo: MotivoFalhaFatura } {
  guardarEscrita(ctx);
  const repo = repositorio(db, ctx);
  const organizacao = repo.organizacaoDe(organizacaoPedida);

  const avaliado = avaliarCiclo(db, ctx, { assinaturaId }, organizacao);
  if (!avaliado.ok) return { ok: false, motivo: avaliado.motivo };
  return {
    ok: true,
    competencia: avaliado.competencia,
    totalCentavos: avaliado.totalCentavos,
    linhas: avaliado.itens.length,
  };
}

/**
 * Move a fatura de estado, pelo mapa da seção 7.
 *
 * Cancelamento e estorno exigem motivo: ele fica na linha e na trilha, e é o
 * que explica a decisão depois. `PAGA` é recusada aqui de propósito — ver o
 * cabeçalho deste módulo.
 */
export function mudarStatusDaFatura(
  db: Banco,
  ctx: Contexto,
  entrada: {
    faturaId: string;
    para: string;
    motivo?: string;
    /** A assinatura de que a fatura é, quando quem chama já a conhece. */
    assinaturaId?: string;
    organizacao?: string | null;
  },
  contexto: { ator: Ator; origem: Origem; agora?: Date },
): ResultadoTransicaoDeFatura {
  guardarEscrita(ctx);
  return aplicarTransicaoDeFatura(db, ctx, entrada, contexto);
}

/**
 * O núcleo da transição, sem guarda de permissão.
 *
 * Existe porque duas portas levam à mesma mudança de estado: o operador do
 * Painel, que passa por `mudarStatusDaFatura` e pela guarda dele, e a rodada
 * de vencimento do sistema, que não tem usuário nem permissão para exigir.
 * Função **privada**: nada fora deste módulo muda status de fatura sem passar
 * por uma das duas portas, e cada porta responde pela sua autorização.
 *
 * O filtro por empresa continua aqui, em `organizacaoDe`: quem chama diz de
 * qual empresa é a fatura, e o repositório recusa o que não casar.
 */
function aplicarTransicaoDeFatura(
  db: Banco,
  ctx: Contexto,
  entrada: {
    faturaId: string;
    para: string;
    motivo?: string;
    assinaturaId?: string;
    organizacao?: string | null;
  },
  contexto: { ator: Ator; origem: Origem; agora?: Date },
): ResultadoTransicaoDeFatura {
  const relogio = contexto.agora ?? new Date();

  return db.transacao((): ResultadoTransicaoDeFatura => {
    const repo = repositorio(db, ctx);
    const organizacao = repo.organizacaoDe(entrada.organizacao);

    const fatura = repo.um<LinhaFatura>('invoices', entrada.faturaId, { organizacao });
    if (!fatura) return { ok: false, motivo: 'fatura_inexistente' };
    if (entrada.assinaturaId && fatura.subscription_id !== entrada.assinaturaId) {
      return { ok: false, motivo: 'fatura_inexistente' };
    }

    if (!eStatusFatura(fatura.status) || !eStatusFatura(entrada.para)) {
      return { ok: false, motivo: 'transicao_invalida' };
    }
    const de = fatura.status;
    const para = entrada.para;
    if (!transicaoDeFaturaPermitida(de, para)) {
      return { ok: false, motivo: 'transicao_invalida' };
    }
    if (para === 'PAGA') return { ok: false, motivo: 'pagamento_exige_registro' };

    const motivo = (entrada.motivo ?? '').trim();
    if ((para === 'CANCELADA' || para === 'ESTORNADA') && motivo.length === 0) {
      return { ok: false, motivo: 'motivo_obrigatorio' };
    }

    const agora = instanteDoAto(fatura.status_em, relogio);
    const iso = agora.toISOString();

    const campos: Record<string, string | number | null> = {
      status: para,
      status_em: iso,
      atualizado_em: iso,
    };
    if (para === 'CANCELADA') {
      campos.cancelado_em = iso;
      campos.cancelamento_motivo = motivo;
    }
    if (para === 'ESTORNADA') {
      campos.estornado_em = iso;
      campos.estorno_motivo = motivo;
    }

    const IGNORADOS = new Set(['atualizado_em', 'status_em']);
    const camposMudados = Object.keys(campos).filter((campo) => !IGNORADOS.has(campo));

    registrarAlteracao(
      db,
      {
        ator: contexto.ator,
        origem: contexto.origem,
        organizationId: organizacao,
        acao: ACAO_FATURA.statusAlterado,
        entidade: 'invoices',
        entidadeId: fatura.id,
        antes: Object.fromEntries(
          camposMudados.map((campo) => [
            campo,
            (fatura as unknown as Record<string, string | number | null>)[campo] ?? null,
          ]),
        ),
        depois: Object.fromEntries(camposMudados.map((campo) => [campo, campos[campo]])),
        campos: camposMudados,
      },
      agora,
    );

    const linhas = repo.atualizar('invoices', fatura.id, campos, organizacao);
    if (linhas !== 1) {
      throw new Error(`transição de fatura afetou ${linhas} linha(s)`);
    }

    return { ok: true, faturaId: fatura.id, de, para };
  });
}

/**
 * Marca como `VENCIDA` a fatura em aberto cujo vencimento já passou.
 *
 * É a rotina que faz o estado `VENCIDA` existir, e ela é idempotente: rodar
 * duas vezes no mesmo dia não produz transição nenhuma na segunda. `hoje` é
 * data civil (AAAA-MM-DD) e entra por parâmetro, porque a comparação é de
 * calendário e o teste precisa de um dia fixo.
 *
 * Alcance: só a empresa do escopo de dados da requisição. A varredura de todas
 * as empresas é `marcarVencidasPeloSistema`, abaixo, que o relógio chama por
 * `rodada-cobranca.ts` (tarefa 5.17) — esta aqui é a porta de quem **pediu**
 * a varredura da própria empresa, com permissão conferida.
 */
export function marcarFaturasVencidas(
  db: Banco,
  ctx: Contexto,
  entrada: { hoje: string; organizacao?: string | null },
  contexto: { ator: Ator; origem: Origem; agora?: Date },
): { vencidas: string[] } {
  guardarEscrita(ctx);
  const repo = repositorio(db, ctx);
  const organizacao = repo.organizacaoDe(entrada.organizacao);

  const candidatas = repo.lista<LinhaFatura>('invoices', {
    organizacao,
    onde: "status = 'ABERTA' AND vencimento_em < ?",
    parametros: [entrada.hoje],
    ordem: { coluna: 'vencimento_em' },
  });

  const vencidas: string[] = [];
  for (const fatura of candidatas) {
    const resultado = mudarStatusDaFatura(
      db,
      ctx,
      { faturaId: fatura.id, para: 'VENCIDA', organizacao },
      contexto,
    );
    if (resultado.ok) vencidas.push(fatura.id);
  }
  return { vencidas };
}

/**
 * Quantas faturas a rodada de vencimento examina de uma vez. Rede, não
 * paginação.
 *
 * Tem de ser **maior ou igual** ao teto da rodada de aviso
 * (`LIMITE_FATURAS_POR_RODADA`, em `alertas.ts`): as duas filas são ordenadas
 * por vencimento, e a do vencimento é subconjunto da de aviso. Teto menor aqui
 * deixaria a cauda ser avisada "em atraso" com a fatura ainda `ABERTA` — a
 * contradição que a tarefa 5.17 conserta, só depois da quingentésima fatura.
 * `tests/financeiro/rodada-cobranca.test.ts` guarda essa relação.
 */
export const LIMITE_VENCIMENTO_POR_RODADA = 500;

/** O que a rodada de vencimento fez. */
export type ResumoDoVencimento = {
  /** As faturas que passaram de `ABERTA` para `VENCIDA` nesta rodada. */
  vencidas: string[];
  /** Faturas examinadas que a transição recusou. Cada uma vira linha de log. */
  recusadas: number;
};

type LinhaVencivel = { id: string; organization_id: string };

/**
 * A rodada de vencimento: passa para `VENCIDA` toda fatura `ABERTA` de
 * **qualquer** empresa cujo vencimento já passou (tarefa 5.17; seção 7).
 *
 * `marcarFaturasVencidas` faz o mesmo dentro de uma requisição, e por isso
 * alcança uma empresa só: ela depende do escopo de dados de quem pediu. Só que
 * ninguém pede o vencimento de uma fatura — ele é consequência do calendário,
 * como o aviso de cobrança de `alertas.ts`. Sem este caminho, a fatura avisada
 * "em atraso" continuava `ABERTA` no banco e a Central a rotulava "Aberta":
 * dois textos contradizendo-se sobre o mesmo dinheiro.
 *
 * Rotina de sistema, nos termos de `alertas.ts` e de `cadastro/situacao-cnpj.ts`:
 * ator `SISTEMA` na trilha (atribuir a transição a uma pessoa diria que ela
 * decidiu vencer a fatura), sem guarda de permissão e, por isso, **sem nenhum
 * id vindo de requisição** — a seleção é do próprio SQL daqui, e o
 * `organization_id` de cada transição sai da linha lida, não do chamador. A
 * leitura é `db.query` direto porque varre todas as empresas, o que o recorte
 * do repositório proíbe de propósito; a escrita continua passando por ele, com
 * o filtro por empresa.
 *
 * Idempotente: a segunda rodada do mesmo dia não encontra mais nada `ABERTA`
 * com vencimento passado. `hoje` é data civil, e a fatura só vence **depois**
 * do dia do vencimento — no próprio dia ela ainda está em prazo.
 */
export function marcarVencidasPeloSistema(
  db: Banco,
  opcoes: { agora?: Date; limite?: number } = {},
): ResumoDoVencimento {
  const agora = opcoes.agora ?? new Date();
  const hoje = dataDoDia(agora);
  const ctx = contextoDoSistema();

  const candidatas = db.query<LinhaVencivel>(
    `SELECT id, organization_id
       FROM invoices
      WHERE status = 'ABERTA' AND vencimento_em < ?
      ORDER BY vencimento_em ASC, id ASC
      LIMIT ?`,
    // `Math.max(1, …)` porque `LIMIT 0` calaria a rodada em silêncio e, no
    // SQLite, `LIMIT -1` significa "sem limite nenhum" — o oposto da rede.
    [hoje, Math.max(1, Math.trunc(opcoes.limite ?? LIMITE_VENCIMENTO_POR_RODADA))],
  );

  const resumo: ResumoDoVencimento = { vencidas: [], recusadas: 0 };
  for (const linha of candidatas) {
    // Uma fatura recusada não interrompe as outras: a rodada existe para que o
    // banco diga a verdade sobre o maior número de faturas possível, e parar na
    // primeira deixaria as demais mentindo até amanhã.
    let resultado: ResultadoTransicaoDeFatura;
    try {
      resultado = aplicarTransicaoDeFatura(
        db,
        ctx,
        { faturaId: linha.id, para: 'VENCIDA', organizacao: linha.organization_id },
        { ator: ATOR_SISTEMA, origem: ORIGEM_SISTEMA, agora },
      );
    } catch (erro) {
      resumo.recusadas += 1;
      log.error('cobranca.vencimento.falhou', {
        organizationId: linha.organization_id,
        invoiceId: linha.id,
        erro: erro instanceof Error ? erro.message : String(erro),
      });
      continue;
    }
    if (resultado.ok) {
      resumo.vencidas.push(linha.id);
    } else {
      resumo.recusadas += 1;
      log.warn('cobranca.vencimento.recusado', {
        organizationId: linha.organization_id,
        invoiceId: linha.id,
        motivo: resultado.motivo,
      });
    }
  }
  return resumo;
}

/** Uma fatura com as linhas dela, como o histórico a entrega. */
export type FaturaComItens = { fatura: LinhaFatura; itens: LinhaItemDeFatura[] };

/**
 * O histórico de faturas de uma assinatura, da mais recente para a mais antiga.
 *
 * Inclui `RASCUNHO`: no Painel, rascunho é trabalho em curso que quem emite
 * precisa ver. A Central não o vê — fatura não apresentada não é cobrança, e
 * mostrá-la ao cliente seria cobrar sem ter emitido.
 */
export function historicoDeFaturas(
  db: Banco,
  ctx: Contexto,
  assinaturaId: string,
  organizacaoPedida?: string | null,
): FaturaComItens[] {
  guardarLeituraNoPainel(ctx);
  const repo = repositorio(db, ctx);
  const organizacao = repo.organizacaoDe(organizacaoPedida);

  // Duas faturas podem dividir a competência (reemissão depois de
  // cancelamento): sem o desempate por data de criação, a ordem entre elas
  // seria indefinida, e a tela trocaria a cancelada pela viva de um dia para o
  // outro. `consultaCrua` porque a ordenação do repositório é de uma coluna só.
  const faturas = repo.consultaCrua<LinhaFatura>(
    `SELECT * FROM invoices
      WHERE subscription_id = ? AND organization_id = ?
      ORDER BY competencia DESC, criado_em DESC
      LIMIT ?`,
    [assinaturaId, organizacao, LIMITE_HISTORICO_FATURAS],
    { tabela: 'invoices', organizacao },
  );

  return faturas.map((fatura) => ({
    fatura,
    itens: itensDaFaturaNoBanco(db, ctx, fatura.id, organizacao),
  }));
}

/** As linhas de uma fatura. Sem guarda própria: uso interno deste módulo. */
function itensDaFaturaNoBanco(
  db: Banco,
  ctx: Contexto,
  faturaId: string,
  organizacao: string,
): LinhaItemDeFatura[] {
  return repositorio(db, ctx).lista<LinhaItemDeFatura>('invoice_itens', {
    organizacao,
    onde: 'invoice_id = ?',
    parametros: [faturaId],
    ordem: { coluna: 'ordem' },
  });
}

/**
 * O número visível da fatura: `FAT-AAAAMM-XXXXXXXX`.
 *
 * Competência no número porque é por ela que a fatura é procurada, e sufixo do
 * id opaco no lugar de um sequencial: contador por empresa vazaria o volume de
 * clientes da Flex, e contador global exigiria uma linha de estado que duas
 * emissões simultâneas disputariam.
 */
function numeroDaFatura(competencia: string, faturaId: string): string {
  return `FAT-${competencia.replace('-', '')}-${faturaId.slice(-8).toUpperCase()}`;
}
