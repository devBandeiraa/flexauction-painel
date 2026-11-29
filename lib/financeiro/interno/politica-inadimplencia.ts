/**
 * Política de suspensão por inadimplência (seções 5.5, 6.5 e 15; tarefa 5.14).
 *
 * ---------------------------------------------------------------------------
 * O que este módulo faz, e o que ele recusa fazer
 * ---------------------------------------------------------------------------
 * Ele **lê e grava** a política — por empresa, com o padrão da Flex para quem
 * não tiver a sua — e **responde** o que a política manda fazer com uma fatura
 * vencida. Ele não suspende, não cancela e não reativa nada: a transição de
 * `organizations.status` e da assinatura continua passando pelo caminho que já
 * existe e é auditado (`lib/clientes/estado-cliente.ts`). A régua mora aqui; a
 * mão que age é de uma pessoa, na tela daquele caminho.
 *
 * Nenhum número foi decidido aqui. A seção 15 deixa a política em aberto, e a
 * migração `101` cria tudo nulo: enquanto `politicaEstaDefinida` for falsa, a
 * resposta é sempre `NENHUMA` (ver `acaoDevida`, em
 * `lib/dominio/financeiro-interno.ts`).
 *
 * ---------------------------------------------------------------------------
 * Guardas
 * ---------------------------------------------------------------------------
 * Toda função exportada abre com a guarda própria — escopo `FLEX` mais
 * `financeiro.ler` na leitura, `financeiro.editar` na gravação —, nunca
 * emprestada de quem chama (D-250). A permissão de escrita é `financeiro.editar`
 * e não um `financeiro.escrever`: é a chave que existe no catálogo
 * (`lib/auth/permissoes.ts`) e a que as outras escritas do financeiro usam.
 */
import { novoId } from '../../dominio/id.ts';
import { registrarAlteracao, registrarEvento, type Ator, type Origem } from '../../auditoria.ts';
import type { Banco } from '../../db/driver.ts';
import { repositorio } from '../../db/repositorio.ts';
import type { Contexto } from '../../tenant/contexto.ts';
import {
  ALVO_PADRAO_FLEX,
  MAXIMO_DIAS_ATE_CANCELAMENTO,
  MAXIMO_DIAS_TOLERANCIA,
  eModoReativacao,
  politicaEstaDefinida,
  type EntradaPolitica,
  type ModoReativacao,
  type OrigemPolitica,
  type Politica,
} from '../../dominio/financeiro-interno.ts';
import { exigirEdicaoFinanceira, exigirLeituraFinanceira } from './contas-a-receber.ts';

export const ENTIDADE_POLITICA = 'politica_inadimplencia';

/** Rota da tela. */
export const ROTA_POLITICA = '/admin/financeiro/politica';

export const ACAO_POLITICA = {
  definida: 'politica_inadimplencia.definida',
  alterada: 'politica_inadimplencia.alterada',
  limpada: 'politica_inadimplencia.limpada',
} as const;

/** As três ações, para a consulta do histórico e para o teste de cobertura. */
const ACOES_DO_HISTORICO = [
  ACAO_POLITICA.definida,
  ACAO_POLITICA.alterada,
  ACAO_POLITICA.limpada,
] as const;

/** Campos que a trilha acompanha, na ordem em que a tela os mostra. */
export const CAMPOS_AUDITADOS = [
  'dias_tolerancia',
  'dias_ate_cancelamento',
  'reativacao',
] as const;

export const ROTULO_CAMPO_POLITICA: Record<string, string> = {
  dias_tolerancia: 'Dias de tolerância',
  dias_ate_cancelamento: 'Dias até o cancelamento',
  reativacao: 'Reativação',
};

// ---------------------------------------------------------------------------
// Leitura
// ---------------------------------------------------------------------------

type LinhaPolitica = {
  id: string;
  organization_id: string | null;
  dias_tolerancia: number | null;
  dias_ate_cancelamento: number | null;
  reativacao: string | null;
  definida_por_user_id: string | null;
  definida_por_nome: string | null;
  definida_em: string | null;
};

const SELECT_POLITICA = `
  SELECT p.id, p.organization_id, p.dias_tolerancia, p.dias_ate_cancelamento,
         p.reativacao, p.definida_por_user_id, u.nome AS definida_por_nome,
         p.definida_em
    FROM politicas_inadimplencia p
    LEFT JOIN users u ON u.id = p.definida_por_user_id`;

function daLinha(linha: LinhaPolitica): Politica {
  return {
    organizationId: linha.organization_id,
    diasTolerancia: linha.dias_tolerancia,
    diasAteCancelamento: linha.dias_ate_cancelamento,
    // Valor fora da lista é dado corrompido, e `null` é a leitura segura: ele
    // deixa a política indefinida, e política indefinida não suspende ninguém.
    reativacao: eModoReativacao(linha.reativacao) ? linha.reativacao : null,
    definidaPorUserId: linha.definida_por_user_id,
    definidaPorNome: linha.definida_por_nome,
    definidaEm: linha.definida_em,
  };
}

/**
 * O padrão da Flex. Linha interna, sem organização: não é dado de cliente, e
 * por isso não passa pelo recorte por empresa — passa pela permissão, que é o
 * que a protege.
 */
export function politicaPadraoDaFlex(db: Banco, ctx: Contexto): Politica {
  exigirLeituraFinanceira(ctx);

  // `organization_id IS NULL` junto com o alvo, e não só o alvo: D-252 manda o
  // filtro de empresa estar no `WHERE` de toda consulta crua em tabela
  // multi-tenant, e não apoiado num `CHECK` do esquema.
  const linha = db.one<LinhaPolitica>(
    `${SELECT_POLITICA} WHERE p.alvo = ? AND p.organization_id IS NULL`,
    [ALVO_PADRAO_FLEX],
  );
  // A linha é criada pela migração `101`. Se ela não estiver lá, o banco está
  // atrás da migração, e devolver uma política vazia é a leitura honesta: nada
  // é suspenso.
  return linha
    ? daLinha(linha)
    : {
        organizationId: null,
        diasTolerancia: null,
        diasAteCancelamento: null,
        reativacao: null,
        definidaPorUserId: null,
        definidaPorNome: null,
        definidaEm: null,
      };
}

/**
 * A política própria de uma empresa, ou `null` se ela não tiver.
 *
 * `repositorio(...).organizacaoDe` resolve a empresa por `escopoDeDados`: para
 * a Flex ela tem de vir explícita, e sessão de cliente que pedisse outra
 * levanta `AcessoCruzadoError` antes de a consulta sair.
 */
export function politicaDaOrganizacao(
  db: Banco,
  ctx: Contexto,
  organizacao: string,
): Politica | null {
  exigirLeituraFinanceira(ctx);
  const orgId = repositorio(db, ctx).organizacaoDe(organizacao);

  const linha = db.one<LinhaPolitica>(`${SELECT_POLITICA} WHERE p.organization_id = ?`, [orgId]);
  return linha ? daLinha(linha) : null;
}

export type PoliticaVigente = {
  origem: OrigemPolitica;
  /** A que vale. `null` só quando `origem` é `NENHUMA`. */
  politica: Politica | null;
  /** A própria da empresa, mesmo quando incompleta: é o que o formulário edita. */
  propria: Politica | null;
  /** O padrão, para a tela dizer o que valeria sem a própria. */
  padrao: Politica;
};

/**
 * A política que vale para uma empresa: a dela, senão o padrão da Flex, senão
 * nada.
 *
 * "Senão" é por **definição**, não por existência da linha: empresa com linha
 * pela metade (números nulos) não tem política, e cai no padrão. Deixar uma
 * linha vazia da empresa vencer o padrão definido daria a ela uma isenção que
 * ninguém decidiu.
 */
export function politicaVigente(db: Banco, ctx: Contexto, organizacao: string): PoliticaVigente {
  exigirLeituraFinanceira(ctx);

  const propria = politicaDaOrganizacao(db, ctx, organizacao);
  const padrao = politicaPadraoDaFlex(db, ctx);

  if (politicaEstaDefinida(propria)) return { origem: 'ORGANIZACAO', politica: propria, propria, padrao };
  if (politicaEstaDefinida(padrao)) return { origem: 'PADRAO_FLEX', politica: padrao, propria, padrao };
  return { origem: 'NENHUMA', politica: null, propria, padrao };
}

// ---------------------------------------------------------------------------
// Histórico
// ---------------------------------------------------------------------------

export type ItemDoHistorico = {
  id: string;
  quando: string;
  acao: string;
  campo: string | null;
  rotuloDoCampo: string | null;
  de: string | null;
  para: string | null;
  autor: string | null;
};

/** Teto da consulta do histórico, para a tela não puxar a trilha inteira. */
export const TETO_HISTORICO_POLITICA = 50;

/**
 * Quem mudou o quê, quando, de que valor para que valor.
 *
 * A trilha é a fonte: a tabela guarda a política vigente, não as versões dela.
 * O recorte é por `entidade` **e** por `entidade_id`, que é o alvo (o id da
 * organização, ou `PADRAO_FLEX`): sem o segundo, o histórico de uma empresa
 * mostraria a mudança de outra.
 *
 * `organization_id` entra na condição junto, e não no lugar: o padrão da Flex é
 * linha de `organization_id` nulo, e filtrar só por ele perderia o histórico do
 * padrão ou, pior, misturaria os dois.
 */
export function historicoDaPolitica(
  db: Banco,
  ctx: Contexto,
  organizacao: string | null,
  limite = TETO_HISTORICO_POLITICA,
): ItemDoHistorico[] {
  exigirLeituraFinanceira(ctx);

  const alvo = organizacao === null
    ? ALVO_PADRAO_FLEX
    : repositorio(db, ctx).organizacaoDe(organizacao);
  const teto = Math.min(Math.max(Math.trunc(limite) || 0, 1), TETO_HISTORICO_POLITICA);

  const linhas = db.query<{
    id: string;
    ocorrido_em: string;
    acao: string;
    campo: string | null;
    valor_anterior: string | null;
    valor_novo: string | null;
    ator_nome: string | null;
  }>(
    `SELECT id, ocorrido_em, acao, campo, valor_anterior, valor_novo, ator_nome
       FROM audit_log
      WHERE entidade = ?
        AND entidade_id = ?
        AND acao IN (${ACOES_DO_HISTORICO.map(() => '?').join(', ')})
        AND organization_id IS ?
      ORDER BY ocorrido_em DESC, id DESC
      LIMIT ?`,
    [
      ENTIDADE_POLITICA,
      alvo,
      ...ACOES_DO_HISTORICO,
      organizacao === null ? null : alvo,
      teto,
    ],
  );

  return linhas.map((l) => ({
    id: l.id,
    quando: l.ocorrido_em,
    acao: l.acao,
    campo: l.campo,
    rotuloDoCampo: l.campo ? (ROTULO_CAMPO_POLITICA[l.campo] ?? l.campo) : null,
    de: l.valor_anterior,
    para: l.valor_novo,
    autor: l.ator_nome,
  }));
}

// ---------------------------------------------------------------------------
// Gravação
// ---------------------------------------------------------------------------

// A entrada mora no domínio: ela é pura, e o teste do botão de desligar não
// consegue importar a borda de servidor (D-111).
export type { EntradaPolitica } from '../../dominio/financeiro-interno.ts';

export type MotivoRecusaPolitica =
  | 'sem_permissao'
  | 'sem_empresa'
  | 'campos'
  | 'nada_mudou';

export const MENSAGEM_RECUSA_POLITICA: Record<MotivoRecusaPolitica, string> = {
  sem_permissao:
    'Seu perfil não altera a política de inadimplência. Fale com um administrador master.',
  sem_empresa: 'Essa empresa não está na carteira de clientes.',
  campos: 'Confira os campos marcados.',
  nada_mudou: 'A política já está assim: nada foi gravado.',
};

export type ErrosPolitica = Record<string, string>;

export type ResultadoPolitica =
  | {
      ok: true;
      /** Como a política ficou. */
      politica: Politica;
      /** Campos que mudaram, pelo nome de coluna. */
      alterados: string[];
      /** Ficou definida (os três campos com valor) depois desta gravação. */
      definida: boolean;
      /** Esvaziou a política: ela deixou de valer. */
      limpada: boolean;
    }
  | { ok: false; motivo: MotivoRecusaPolitica; campos?: ErrosPolitica };

export type ContextoDeEscritaPolitica = { ator: Ator; origem: Origem; agora?: Date };

/**
 * Escrita que não alterou linha é escrita que não aconteceu.
 *
 * Ignorar o retorno do `UPDATE` deixava a gravação devolver `ok: true` e gravar
 * trilha mesmo quando o filtro por empresa barrava a linha — a trilha diria o
 * que o banco não tem (achado da revisão da 5.14). Lançar dentro da transação
 * desfaz a trilha junto.
 */
function exigirUmaLinha(alteradas: number): void {
  if (alteradas === 1) return;
  throw new Error(
    `Gravação da política de inadimplência alterou ${alteradas} linha(s): esperava exatamente 1.`,
  );
}

type Validado = {
  diasTolerancia: number | null;
  diasAteCancelamento: number | null;
  reativacao: ModoReativacao | null;
};

/**
 * Validação dos três campos.
 *
 * Vazio é decisão: ele **limpa** a política, e a tela diz que limpar desliga a
 * suspensão. Por isso os três são "todos ou nenhum" — meia política é política
 * cuja régua tem um buraco, e o banco a recusaria de qualquer forma.
 */
export function validarPolitica(entrada: EntradaPolitica): { ok: true; valor: Validado } | { ok: false; campos: ErrosPolitica } {
  const campos: ErrosPolitica = {};

  const tolerancia = entrada.diasTolerancia.trim();
  const cancelamento = entrada.diasAteCancelamento.trim();
  const reativacao = entrada.reativacao.trim();

  const preenchidos = [tolerancia, cancelamento, reativacao].filter((v) => v !== '').length;
  if (preenchidos === 0) {
    return { ok: true, valor: { diasTolerancia: null, diasAteCancelamento: null, reativacao: null } };
  }

  const inteiro = (texto: string, nome: string, maximo: number): number | null => {
    if (texto === '') {
      campos[nome] = 'Preencha os três campos, ou deixe os três vazios para desligar a política.';
      return null;
    }
    if (!/^\d{1,4}$/.test(texto)) {
      campos[nome] = 'Só dias inteiros, sem sinal e sem pontuação.';
      return null;
    }
    const valor = Number(texto);
    if (valor > maximo) {
      campos[nome] = `No máximo ${maximo} dias.`;
      return null;
    }
    return valor;
  };

  const diasTolerancia = inteiro(tolerancia, 'dias_tolerancia', MAXIMO_DIAS_TOLERANCIA);
  const diasAteCancelamento = inteiro(
    cancelamento,
    'dias_ate_cancelamento',
    MAXIMO_DIAS_ATE_CANCELAMENTO,
  );

  let modo: ModoReativacao | null = null;
  if (reativacao === '') {
    campos.reativacao = 'Escolha o que acontece quando a empresa quita o atraso.';
  } else if (!eModoReativacao(reativacao)) {
    campos.reativacao = 'Escolha uma das duas opções.';
  } else {
    modo = reativacao;
  }

  if (
    diasTolerancia !== null &&
    diasAteCancelamento !== null &&
    diasAteCancelamento < diasTolerancia
  ) {
    campos.dias_ate_cancelamento =
      'O cancelamento não pode vir antes da suspensão: use um prazo igual ou maior que a tolerância.';
  }

  if (Object.keys(campos).length > 0) return { ok: false, campos };
  return {
    ok: true,
    valor: {
      diasTolerancia,
      diasAteCancelamento,
      reativacao: modo,
    },
  };
}

/**
 * Grava a política e a trilha na **mesma transação**.
 *
 * `registrarAlteracao` escreve uma linha por campo que realmente mudou, com
 * autor, data, origem, valor anterior e valor novo (seção 8). Mais um evento de
 * resumo, que é o que dá ao histórico a frase "definida", "alterada" ou
 * "limpada" — e é nele que o `entidade_id` do alvo vira o eixo da consulta.
 *
 * Gravar o padrão da Flex é gravar linha sem organização: ela não é dado de
 * cliente. A linha de empresa passa por `repositorio`, que resolve o tenant.
 */
export function gravarPolitica(
  db: Banco,
  ctx: Contexto,
  entrada: EntradaPolitica,
  escrita: ContextoDeEscritaPolitica,
): ResultadoPolitica {
  exigirEdicaoFinanceira(ctx);

  const validacao = validarPolitica(entrada);
  if (!validacao.ok) return { ok: false, motivo: 'campos', campos: validacao.campos };

  const agora = escrita.agora ?? new Date();
  const iso = agora.toISOString();
  const repo = repositorio(db, ctx);

  // O alvo: `null` é o padrão da Flex; qualquer outro valor é empresa, e tem de
  // ser cliente de verdade. `organizacaoDe` barra sessão de cliente pedindo
  // outra empresa antes de qualquer escrita.
  let orgId: string | null = null;
  if (entrada.organizacao !== null) {
    orgId = repo.organizacaoDe(entrada.organizacao);
    const cliente = db.one<{ id: string }>(
      `SELECT id FROM organizations
        WHERE id = ? AND excluido_em IS NULL AND cliente_desde IS NOT NULL`,
      [orgId],
    );
    if (!cliente) return { ok: false, motivo: 'sem_empresa' };
  }
  const alvo = orgId ?? ALVO_PADRAO_FLEX;

  // O filtro por empresa entra no `WHERE`, e não fica implícito no alvo: é
  // esta leitura que vira `valor_anterior` da trilha, e trilha que pode citar
  // número de outra empresa é pior que trilha ausente (D-252).
  const linha = db.one<LinhaPolitica>(
    `${SELECT_POLITICA} WHERE p.alvo = ? AND p.organization_id IS ?`,
    [alvo, orgId],
  );
  const anterior: Politica | null = linha ? daLinha(linha) : null;

  const antes = {
    dias_tolerancia: anterior?.diasTolerancia ?? null,
    dias_ate_cancelamento: anterior?.diasAteCancelamento ?? null,
    reativacao: anterior?.reativacao ?? null,
  };
  const depois = {
    dias_tolerancia: validacao.valor.diasTolerancia,
    dias_ate_cancelamento: validacao.valor.diasAteCancelamento,
    reativacao: validacao.valor.reativacao,
  };

  const alterados = CAMPOS_AUDITADOS.filter((campo) => antes[campo] !== depois[campo]);
  if (alterados.length === 0) return { ok: false, motivo: 'nada_mudou' };

  const esvaziou =
    depois.dias_tolerancia === null &&
    depois.dias_ate_cancelamento === null &&
    depois.reativacao === null;

  // Sem autor não há política: quem esvazia também assina o esvaziamento, para
  // que o histórico diga quem desligou a suspensão — e quando.
  const definidaPor = ctx.userId;

  return db.transacao<ResultadoPolitica>(() => {
    const valores = {
      ...depois,
      definida_por_user_id: definidaPor,
      definida_em: iso,
      atualizado_em: iso,
    };

    if (!linha) {
      // Linha de empresa nasce aqui; a do padrão nasceu na migração.
      const id = novoId('pin');
      if (orgId === null) {
        // Caminho de borda: o padrão sem linha significa banco atrás da
        // migração `101`. Criar a linha é o que deixa a gravação terminar.
        db.run(
          `INSERT INTO politicas_inadimplencia
             (id, organization_id, alvo, dias_tolerancia, dias_ate_cancelamento, reativacao,
              definida_por_user_id, definida_em, criado_em, atualizado_em)
           VALUES (?, NULL, ?, ?, ?, ?, ?, ?, ?, ?)`,
          [
            id,
            ALVO_PADRAO_FLEX,
            valores.dias_tolerancia,
            valores.dias_ate_cancelamento,
            valores.reativacao,
            definidaPor,
            iso,
            iso,
            iso,
          ],
        );
      } else {
        repo.inserir(
          'politicas_inadimplencia',
          { id, alvo: orgId, ...valores, criado_em: iso },
          orgId,
        );
      }
    } else if (orgId === null) {
      const r = db.run(
        `UPDATE politicas_inadimplencia
            SET dias_tolerancia = ?, dias_ate_cancelamento = ?, reativacao = ?,
                definida_por_user_id = ?, definida_em = ?, atualizado_em = ?
          WHERE alvo = ? AND organization_id IS NULL`,
        [
          valores.dias_tolerancia,
          valores.dias_ate_cancelamento,
          valores.reativacao,
          definidaPor,
          iso,
          iso,
          ALVO_PADRAO_FLEX,
        ],
      );
      exigirUmaLinha(r.alteradas);
    } else {
      exigirUmaLinha(repo.atualizar('politicas_inadimplencia', linha.id, valores, orgId));
    }

    const base = {
      ator: escrita.ator,
      origem: escrita.origem,
      organizationId: orgId,
      entidade: ENTIDADE_POLITICA,
      entidadeId: alvo,
    };

    const acao = esvaziou
      ? ACAO_POLITICA.limpada
      : politicaEstaDefinida(anterior)
        ? ACAO_POLITICA.alterada
        : ACAO_POLITICA.definida;

    // Uma linha por campo que mudou: é o que a seção 8 pede e o que a tela lê.
    registrarAlteracao(
      db,
      { ...base, acao, antes, depois, campos: CAMPOS_AUDITADOS },
      agora,
    );

    // Mais o resumo, sem campo: é a linha que diz o que aconteceu com a
    // política como um todo, e a que sobra no histórico quando um dia a lista de
    // campos mudar.
    registrarEvento(
      db,
      {
        ...base,
        acao,
        campo: null,
        valorAnterior: null,
        valorNovo: null,
        detalhe: {
          alvo,
          alterados,
          suspensaoLigada: !esvaziou,
        },
      },
      agora,
    );

    const politica: Politica = {
      organizationId: orgId,
      diasTolerancia: depois.dias_tolerancia,
      diasAteCancelamento: depois.dias_ate_cancelamento,
      reativacao: depois.reativacao,
      definidaPorUserId: definidaPor,
      definidaPorNome: escrita.ator.nome ?? null,
      definidaEm: iso,
    };

    return {
      ok: true,
      politica,
      alterados: [...alterados],
      definida: politicaEstaDefinida(politica),
      limpada: esvaziou,
    };
  });
}
