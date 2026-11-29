/**
 * Assinatura: a cobrança recorrente derivada do contrato aprovado
 * (seções 5.5, 6.5 e 7; tarefa 5.3).
 *
 * ---------------------------------------------------------------------------
 * A assinatura nasce de um ato da Flex, não do aceite
 * ---------------------------------------------------------------------------
 * O aceite do contrato leva o instrumento a `ATIVO` (tarefa 4.10). Criar a
 * assinatura **ali**, dentro da transação do aceite, faria a empresa gerar a
 * própria cobrança ao clicar em "aceito" — e o ator daquela transação é o
 * representante legal, que não tem `financeiro.editar`. Então a cobrança é um
 * segundo ato, da Flex, sobre um contrato que já está ativo: é a leitura
 * literal de "não presumir cobrança automática" (seção 5.5), e é o que permite
 * conferir as condições derivadas antes de a primeira fatura existir (D-315).
 *
 * O banco cobra a mesma coisa por baixo: `trg_subscriptions_contrato_ativo_insert`
 * recusa assinatura cujo contrato não esteja `ATIVO`. Cadastro, lead e proposta
 * aceita não alcançam este módulo — e o teste prova pelo caminho real.
 *
 * ---------------------------------------------------------------------------
 * Guarda e recorte
 * ---------------------------------------------------------------------------
 * Toda função exportada confere por conta própria (D-250, D-252), nunca por
 * empréstimo de quem a chama:
 *
 *   * escrita — escopo `FLEX` mais `financeiro.editar`;
 *   * leitura no Painel — escopo `FLEX` mais `financeiro.ler` e `preco.ler`,
 *     porque esta superfície publica os valores da proposta de origem, como a
 *     tela do contrato já faz;
 *   * leitura na Central — fica em `lib/central/pagamentos.ts`, com o escopo
 *     `CLIENTE` e `financeiro.ler`.
 *
 * A organização vem da sessão (ou, para a Flex, do escopo de dados do
 * repositório) e entra no `WHERE` de cada consulta; o id do contrato chega pela
 * URL e é tratado como entrada hostil.
 *
 * ---------------------------------------------------------------------------
 * Nada de dado de cartão, nada de valor fora de centavos
 * ---------------------------------------------------------------------------
 * Este módulo não toca meio de pagamento: cartão é a tarefa 5.5, e o que ele
 * guarda é token (ver `021_financeiro.sql`). Todo valor aqui é inteiro em
 * centavos, somado por `somarItens`.
 */
import { registrarAlteracao, registrarEvento } from '../auditoria.ts';
import { aceitePendenteDoContrato } from '../contratos/aditivo.ts';
import { exigirEscopo, exigirPermissao } from '../auth/rbac.ts';
import type { Ator, Origem } from '../auditoria.ts';
import type { Banco } from '../db/driver.ts';
import { repositorio, type Repositorio } from '../db/repositorio.ts';
import { novoId } from '../dominio/id.ts';
import {
  eStatusAssinatura,
  transicaoDeAssinaturaPermitida,
  type StatusAssinatura,
} from '../dominio/financeiro.ts';
import { eCategoriaItemProposta, eRecorrenciaItemProposta } from '../dominio/proposta.ts';
import { instanteDoAto } from '../propostas/ciclo.ts';
import { orgIdObrigatorio, type Contexto } from '../tenant/contexto.ts';
import {
  competenciaDe,
  derivarCondicoes,
  type CondicoesDerivadas,
  type ItemCongelado,
  type VersaoParaDerivacao,
} from './derivacao.ts';
import type { MotivoFalhaAssinatura } from './assinaturas-tipos.ts';

/** As ações desta superfície na trilha. */
export const ACAO_ASSINATURA = {
  criada: 'assinatura.criada',
  statusAlterado: 'assinatura.status.alterado',
} as const;

/** O prefixo do código visível da assinatura. */
const PREFIXO_CODIGO = 'ASS';

export type { MotivoFalhaAssinatura } from './assinaturas-tipos.ts';

export type ResultadoCriacao =
  | { ok: true; assinaturaId: string; condicoes: CondicoesDerivadas }
  | { ok: false; motivo: MotivoFalhaAssinatura };

export type ResultadoTransicao =
  | { ok: true; assinaturaId: string; de: StatusAssinatura; para: StatusAssinatura }
  | { ok: false; motivo: MotivoFalhaAssinatura };

type LinhaContrato = {
  id: string;
  organization_id: string;
  status: string;
  codigo: string;
  vigencia_inicio_em: string | null;
  vigencia_fim_em: string | null;
};

function guardarEscrita(ctx: Contexto): void {
  exigirEscopo(ctx, 'FLEX');
  exigirPermissao(ctx, 'financeiro.editar');
  // A condição vem do contrato e a derivação consulta o aceite: quem gera a
  // cobrança lê o contrato, e a dependência fica dita aqui em vez de estourar
  // lá dentro como erro de permissão sem explicação.
  exigirPermissao(ctx, 'contrato.ler');
}

function guardarLeituraNoPainel(ctx: Contexto): void {
  exigirEscopo(ctx, 'FLEX');
  exigirPermissao(ctx, 'financeiro.ler');
  // A mesma conferência da tela do contrato: esta leitura publica a mensalidade
  // e os itens da proposta de origem, e quem não vê preço não vê isto.
  exigirPermissao(ctx, 'preco.ler');
  exigirPermissao(ctx, 'contrato.ler');
}

/**
 * Lê contrato, versão atual e itens congelados, e deriva as condições.
 *
 * Exportada porque a tela do Painel mostra as condições **antes** de alguém
 * criar a cobrança: conferir é o ponto do ato em dois passos. A guarda é a da
 * leitura, não a da escrita.
 */
export function condicoesDeCobrancaDoContrato(
  db: Banco,
  ctx: Contexto,
  contratoId: string,
  organizacaoPedida?: string | null,
):
  | { ok: true; contrato: LinhaContrato; condicoes: CondicoesDerivadas }
  | { ok: false; motivo: MotivoFalhaAssinatura } {
  guardarLeituraNoPainel(ctx);
  const repo = repositorio(db, ctx);
  const organizacao = repo.organizacaoDe(organizacaoPedida);
  return lerCondicoes(db, ctx, contratoId, organizacao);
}

/** O miolo da leitura, já com a organização resolvida e a guarda feita. */
function lerCondicoes(
  db: Banco,
  ctx: Contexto,
  contratoId: string,
  organizacao: string,
):
  | { ok: true; contrato: LinhaContrato; condicoes: CondicoesDerivadas }
  | { ok: false; motivo: MotivoFalhaAssinatura } {
  const repo = repositorio(db, ctx);

  const contrato = repo.um<LinhaContrato>('contratos', contratoId, { organizacao });
  if (!contrato) return { ok: false, motivo: 'contrato_inexistente' };
  if (contrato.status !== 'ATIVO') return { ok: false, motivo: 'contrato_nao_ativo' };
  if (!contrato.vigencia_inicio_em) return { ok: false, motivo: 'sem_inicio_de_vigencia' };

  // A condição de cobrança sai da versão que vigora, não da versão marcada
  // como atual. Entre apresentar um aditivo e a empresa aceitá-lo, a versão
  // atual é a nova e o contrato segue ATIVO (ver aditivo.ts): derivar dela
  // poria em vigor, no dinheiro, uma condição que ninguém aceitou — achado da
  // revisão da 5.3, o mesmo defeito do achado 2 da 4.11. Vigora a versão
  // enviada de maior número que tenha aceite, ou que dispense aceite
  // (exige_aceite = 0, caso que não deixa linha em aceites).
  const versao = repo
    .lista<VersaoParaDerivacao & { proposta_versao_id: string }>('contrato_versoes', {
      organizacao,
      onde: [
        'contrato_id = ?',
        'AND congelada_em IS NOT NULL',
        'AND enviada_em IS NOT NULL',
        'AND (exige_aceite = 0',
        '     OR EXISTS (SELECT 1 FROM aceites',
        '                 WHERE aceites.versao_id = contrato_versoes.id',
        '                   AND aceites.organization_id = contrato_versoes.organization_id))',
      ].join(' '),
      parametros: [contrato.id],
      ordem: { coluna: 'numero', direcao: 'desc' },
      limite: 1,
    })
    .at(0);

  // Aditivo apresentado e ainda não aceito trava a cobrança mesmo havendo
  // versão aceita anterior: gerar a assinatura agora congelaria a condição
  // velha às vésperas de ela mudar, e a Central diria à empresa, como aceita,
  // uma condição que o aditivo já contradiz. A cobrança espera o aceite.
  if (aceitePendenteDoContrato(db, ctx, contrato.id, organizacao)) {
    return { ok: false, motivo: 'versao_nao_aceita' };
  }
  if (!versao) return { ok: false, motivo: 'versao_inexistente' };

  const itens = itensCongeladosDaVersao(repo, versao.proposta_versao_id, organizacao);

  const derivada = derivarCondicoes(versao, itens);
  if (!derivada.ok) return { ok: false, motivo: derivada.motivo };

  return { ok: true, contrato, condicoes: derivada.condicoes };
}

/** Os itens congelados de uma versão de proposta, no formato da derivação. */
function itensCongeladosDaVersao(
  repo: Repositorio,
  propostaVersaoId: string,
  organizacao: string,
): ItemCongelado[] {
  return (
    repo
      .lista<{
        categoria: string;
        recorrencia: string;
        descricao: string;
        detalhe: string | null;
        quantidade: number;
        valor_unitario_centavos: number;
      }>('proposta_itens', {
        organizacao,
        onde: 'versao_id = ?',
        parametros: [propostaVersaoId],
        ordem: { coluna: 'ordem' },
      })
    // Categoria e recorrência fora do catálogo não são normalizadas: o item é
    // descartado da derivação e a soma mudaria em silêncio, então aqui elas
    // lançam — é defeito de dado, e dado de dinheiro errado não se arredonda.
    .map((linha): ItemCongelado => {
      if (!eCategoriaItemProposta(linha.categoria)) {
        throw new Error(`categoria de item fora do catálogo: ${linha.categoria}`);
      }
      if (!eRecorrenciaItemProposta(linha.recorrencia)) {
        throw new Error(`recorrência de item fora do catálogo: ${linha.recorrencia}`);
      }
      return {
        categoria: linha.categoria,
        recorrencia: linha.recorrencia,
        descricao: linha.descricao,
        detalhe: linha.detalhe,
        quantidade: linha.quantidade,
        valorUnitarioCentavos: linha.valor_unitario_centavos,
      };
    })
  );
}

/**
 * As condições **congeladas na assinatura**, derivadas da versão que ela
 * registra — não da versão que vigora hoje no contrato.
 *
 * É a leitura que o faturamento precisa (tarefa 5.4): a fatura cobra o que a
 * assinatura diz, e `subscriptions.contrato_versao_id` é a versão de que a
 * mensalidade saiu. Derivar da versão vigente aqui faria a fatura cobrar uma
 * condição nova sem que a assinatura tivesse sido atualizada — e as duas
 * superfícies passariam a dizer números diferentes para o mesmo mês.
 *
 * O aditivo apresentado e não aceito continua travando (D-317): com condição
 * em disputa, nenhuma fatura nova é emitida.
 *
 * Guarda própria, a da escrita (D-250, D-252): quem chama é o faturamento.
 */
export function condicoesCongeladasDaAssinatura(
  db: Banco,
  ctx: Contexto,
  assinatura: LinhaAssinatura,
  organizacao: string,
): { ok: true; condicoes: CondicoesDerivadas } | { ok: false; motivo: MotivoFalhaAssinatura } {
  guardarEscrita(ctx);
  const repo = repositorio(db, ctx);

  const contrato = repo.um<LinhaContrato>('contratos', assinatura.contrato_id, { organizacao });
  if (!contrato) return { ok: false, motivo: 'contrato_inexistente' };
  if (contrato.status !== 'ATIVO') return { ok: false, motivo: 'contrato_nao_ativo' };

  if (aceitePendenteDoContrato(db, ctx, contrato.id, organizacao)) {
    return { ok: false, motivo: 'versao_nao_aceita' };
  }

  const versao = repo
    .lista<VersaoParaDerivacao & { proposta_versao_id: string }>('contrato_versoes', {
      organizacao,
      // O par versão/contrato é conferido aqui: id de versão de **outro**
      // contrato da mesma empresa não deve derivar condição nenhuma.
      onde: [
        'id = ? AND contrato_id = ?',
        'AND congelada_em IS NOT NULL',
        'AND enviada_em IS NOT NULL',
        'AND (exige_aceite = 0',
        '     OR EXISTS (SELECT 1 FROM aceites',
        '                 WHERE aceites.versao_id = contrato_versoes.id',
        '                   AND aceites.organization_id = contrato_versoes.organization_id))',
      ].join(' '),
      parametros: [assinatura.contrato_versao_id, assinatura.contrato_id],
      limite: 1,
    })
    .at(0);
  if (!versao) return { ok: false, motivo: 'versao_nao_aceita' };

  const derivada = derivarCondicoes(
    versao,
    itensCongeladosDaVersao(repo, versao.proposta_versao_id, organizacao),
  );
  if (!derivada.ok) return { ok: false, motivo: derivada.motivo };

  return { ok: true, condicoes: derivada.condicoes };
}

/** A assinatura viva do contrato, se houver. Sem guarda: uso interno. */
function assinaturaVivaDoContrato(
  db: Banco,
  ctx: Contexto,
  contratoId: string,
  organizacao: string,
): LinhaAssinatura | null {
  return (
    repositorio(db, ctx)
      .lista<LinhaAssinatura>('subscriptions', {
        organizacao,
        onde: "contrato_id = ? AND status NOT IN ('CANCELADA', 'ENCERRADA')",
        parametros: [contratoId],
        limite: 1,
      })
      .at(0) ?? null
  );
}

export type LinhaAssinatura = {
  id: string;
  organization_id: string;
  contrato_id: string;
  contrato_versao_id: string;
  codigo: string;
  status: string;
  status_em: string;
  periodicidade: string;
  dia_vencimento: number;
  valor_mensal_centavos: number;
  inicio_em: string;
  fim_em: string | null;
  proxima_competencia: string | null;
  suspenso_em: string | null;
  cancelado_em: string | null;
  cancelamento_motivo: string | null;
  encerrado_em: string | null;
};

/**
 * Cria a assinatura do contrato, derivando as condições dele.
 *
 * Nasce `PENDENTE`, nunca `ATIVA`: a assinatura só começa a cobrar depois de
 * um segundo ato explícito (`mudarStatusDaAssinatura`), que é onde a seção 7
 * manda a transição ser controlada e auditada. Entre os dois atos cabe o que a
 * operação precisa conferir — meio de pagamento cadastrado, implantação
 * entregue — sem que uma fatura já tenha sido emitida.
 *
 * `proxima_competencia` já nasce preenchida com a competência do início da
 * vigência: é o ciclo que a tarefa 5.4 vai faturar primeiro, e deixá-la nula
 * seria perder a informação que o contrato já tem.
 */
export function criarAssinaturaDoContrato(
  db: Banco,
  ctx: Contexto,
  entrada: { contratoId: string; organizacao?: string | null },
  contexto: { ator: Ator; origem: Origem; agora?: Date },
): ResultadoCriacao {
  guardarEscrita(ctx);
  const agora = contexto.agora ?? new Date();
  const iso = agora.toISOString();

  return db.transacao((): ResultadoCriacao => {
    const repo = repositorio(db, ctx);
    const organizacao = repo.organizacaoDe(entrada.organizacao);

    const leitura = lerCondicoes(db, ctx, entrada.contratoId, organizacao);
    if (!leitura.ok) return { ok: false, motivo: leitura.motivo };
    const { contrato, condicoes } = leitura;

    // Teto de uma assinatura viva por contrato: o índice parcial do esquema
    // cobra o mesmo, e aqui a recusa vira frase em vez de erro de banco.
    if (assinaturaVivaDoContrato(db, ctx, contrato.id, organizacao)) {
      return { ok: false, motivo: 'assinatura_existente' };
    }

    const assinaturaId = novoId('sub');
    const inicioEm = contrato.vigencia_inicio_em as string;

    // A trilha é gravada **antes** da linha, na mesma transação: se a inserção
    // falhar por qualquer `CHECK` do esquema, as duas desaparecem juntas.
    // `subscriptions` não tem coluna `auditoria_id` — o elo é a entidade e o id
    // na própria trilha, como nas tabelas de 011.
    registrarEvento(
      db,
      {
        ator: contexto.ator,
        origem: contexto.origem,
        organizationId: organizacao,
        acao: ACAO_ASSINATURA.criada,
        entidade: 'subscriptions',
        entidadeId: assinaturaId,
        // Valor anterior e valor novo também aqui: a assinatura é o outro
        // nascimento de dinheiro do caminho recorrente, e a trilha dela não
        // pode ficar só com `detalhe` (achado da revisão do portão da fase 5).
        // Não existia antes: o anterior é zero, não `null`.
        campo: 'valor_mensal_centavos',
        valorAnterior: 0,
        valorNovo: condicoes.valorMensalCentavos,
        detalhe: {
          contratoId: contrato.id,
          // `numeroContrato`, nunca `codigo`: o redator de segredos apaga todo
          // campo cujo nome contenha "codigo" (mesma escolha de 3.14).
          numeroContrato: contrato.codigo,
          versaoId: condicoes.versaoId,
          numeroVersao: condicoes.numeroVersao,
          statusInicial: 'PENDENTE',
          periodicidade: condicoes.periodicidade,
          diaVencimento: condicoes.diaVencimento,
          valorMensalCentavos: condicoes.valorMensalCentavos,
          itensMensais: condicoes.itensMensais.length,
          itensUnicos: condicoes.itensUnicos.length,
          inicioEm,
          fimEm: contrato.vigencia_fim_em,
        },
      },
      agora,
    );

    repo.inserir(
      'subscriptions',
      {
        id: assinaturaId,
        contrato_id: contrato.id,
        contrato_versao_id: condicoes.versaoId,
        codigo: `${PREFIXO_CODIGO}-${assinaturaId.slice(-8).toUpperCase()}`,
        status: 'PENDENTE',
        status_em: iso,
        periodicidade: condicoes.periodicidade,
        dia_vencimento: condicoes.diaVencimento,
        valor_mensal_centavos: condicoes.valorMensalCentavos,
        inicio_em: inicioEm,
        fim_em: contrato.vigencia_fim_em,
        proxima_competencia: competenciaDe(inicioEm),
        // Nenhum id de gateway: não há fornecedor contratado, e inventar um
        // identificador externo é inventar um vínculo que não existe.
        gateway_assinatura_id: null,
        criado_por_user_id: ctx.userId ?? null,
        criado_em: iso,
        atualizado_em: iso,
      },
      organizacao,
    );

    return { ok: true, assinaturaId, condicoes };
  });
}

/**
 * Move a assinatura de estado, pelo mapa da seção 7.
 *
 * O mapa de transições é o de `lib/dominio/financeiro.ts`, o mesmo que a tarefa
 * 5.4 consulta — e o gatilho do banco cobra os fatos de cada estado terminal
 * (data de suspensão, data e motivo de cancelamento). Cancelar sem motivo é
 * recusado aqui com frase, antes de o banco recusar com erro.
 *
 * Suspender **não** é a política de inadimplência: tolerância e reativação
 * automática são a tarefa 5.14 e dependem de decisão humana. Aqui a suspensão é
 * o ato manual, registrado.
 */
export function mudarStatusDaAssinatura(
  db: Banco,
  ctx: Contexto,
  entrada: {
    assinaturaId: string;
    para: string;
    motivo?: string;
    /**
     * O contrato de que a cobrança é, quando quem chama já o conhece.
     *
     * A borda de servidor lê a empresa do contrato e manda o id da assinatura
     * de um campo oculto: sem conferir o par, operador da mesma empresa que
     * trocasse o campo mudaria o estado da cobrança de **outro** contrato dela
     * — achado da revisão da 5.3. Opcional para quem já tem só a assinatura.
     */
    contratoId?: string;
    organizacao?: string | null;
  },
  contexto: { ator: Ator; origem: Origem; agora?: Date },
): ResultadoTransicao {
  guardarEscrita(ctx);
  const relogio = contexto.agora ?? new Date();

  return db.transacao((): ResultadoTransicao => {
    const repo = repositorio(db, ctx);
    const organizacao = repo.organizacaoDe(entrada.organizacao);

    const assinatura = repo.um<LinhaAssinatura>('subscriptions', entrada.assinaturaId, {
      organizacao,
    });
    if (!assinatura) return { ok: false, motivo: 'assinatura_inexistente' };
    if (entrada.contratoId && assinatura.contrato_id !== entrada.contratoId) {
      return { ok: false, motivo: 'assinatura_inexistente' };
    }

    // `trg_subscriptions_transicao` exige `status_em` estritamente crescente, e
    // duas transições no mesmo milissegundo acontecem (dois cliques, teste com
    // relógio fixo). `instanteDoAto` empurra um milissegundo em vez de deixar o
    // gatilho estourar com erro de constraint cru — mesma escolha do aceite.
    const agora = instanteDoAto(assinatura.status_em, relogio);
    const iso = agora.toISOString();

    if (!eStatusAssinatura(assinatura.status) || !eStatusAssinatura(entrada.para)) {
      return { ok: false, motivo: 'transicao_invalida' };
    }
    const de = assinatura.status;
    const para = entrada.para;
    if (!transicaoDeAssinaturaPermitida(de, para)) {
      return { ok: false, motivo: 'transicao_invalida' };
    }

    const motivo = (entrada.motivo ?? '').trim();
    if (para === 'CANCELADA' && motivo.length === 0) {
      return { ok: false, motivo: 'motivo_obrigatorio' };
    }

    const campos: Record<string, string | number | null> = {
      status: para,
      status_em: iso,
      atualizado_em: iso,
    };

    // Cada estado traz consigo o fato que o sustenta, e os `CHECK` do esquema
    // reavaliam isso em toda escrita da linha.
    if (para === 'SUSPENSA') campos.suspenso_em = iso;
    if (para === 'CANCELADA') {
      campos.cancelado_em = iso;
      campos.cancelamento_motivo = motivo;
      // Assinatura cancelada não tem ciclo a faturar: deixar a competência
      // preenchida manteria a linha na fila do faturamento da 5.4.
      campos.proxima_competencia = null;
    }
    if (para === 'ENCERRADA') {
      campos.encerrado_em = iso;
      campos.proxima_competencia = null;
    }
    // Voltar a cobrar limpa a data de suspensão: ela afirma "está suspensa
    // desde", e uma assinatura ativa com essa data afirmaria o que não é.
    if (para === 'ATIVA') campos.suspenso_em = null;
    if ((para === 'ATIVA' || para === 'EM_ATRASO') && !assinatura.proxima_competencia) {
      campos.proxima_competencia = competenciaDe(assinatura.inicio_em);
    }

    const IGNORADOS = new Set(['atualizado_em', 'status_em']);
    const camposMudados = Object.keys(campos).filter((campo) => !IGNORADOS.has(campo));

    registrarAlteracao(
      db,
      {
        ator: contexto.ator,
        origem: contexto.origem,
        organizationId: organizacao,
        acao: ACAO_ASSINATURA.statusAlterado,
        entidade: 'subscriptions',
        entidadeId: assinatura.id,
        antes: Object.fromEntries(
          camposMudados.map((campo) => [
            campo,
            (assinatura as unknown as Record<string, string | number | null>)[campo] ?? null,
          ]),
        ),
        depois: Object.fromEntries(camposMudados.map((campo) => [campo, campos[campo]])),
        campos: camposMudados,
      },
      agora,
    );

    const linhas = repo.atualizar('subscriptions', assinatura.id, campos, organizacao);
    if (linhas !== 1) {
      // Zero linha aqui é a assinatura ter saído do alcance entre a leitura e a
      // escrita: desfaz tudo, trilha inclusive.
      throw new Error(`transição de assinatura afetou ${linhas} linha(s)`);
    }

    return { ok: true, assinaturaId: assinatura.id, de, para };
  });
}

/**
 * A assinatura do contrato para a tela do Painel, com as condições derivadas.
 *
 * Devolve a assinatura viva quando há uma, e as condições sempre que o contrato
 * as permitir derivar — é com elas que a tela explica o que vai ser cobrado
 * antes de alguém criar a cobrança.
 */
export type VisaoCobrancaDoContrato = {
  assinatura: LinhaAssinatura | null;
  condicoes: CondicoesDerivadas | null;
  impedimento: MotivoFalhaAssinatura | null;
};

export function cobrancaDoContrato(
  db: Banco,
  ctx: Contexto,
  contratoId: string,
  organizacaoPedida?: string | null,
): VisaoCobrancaDoContrato {
  guardarLeituraNoPainel(ctx);
  const repo = repositorio(db, ctx);
  const organizacao = repo.organizacaoDe(organizacaoPedida);

  const assinatura = assinaturaVivaDoContrato(db, ctx, contratoId, organizacao);
  const leitura = lerCondicoes(db, ctx, contratoId, organizacao);

  return {
    assinatura,
    condicoes: leitura.ok ? leitura.condicoes : null,
    impedimento: leitura.ok ? null : leitura.motivo,
  };
}
