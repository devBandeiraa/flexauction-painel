/**
 * Responsabilidade financeira da infraestrutura (seções 5.6 e 6.7; tarefa 6.2).
 *
 * ---------------------------------------------------------------------------
 * A pergunta que este módulo responde
 * ---------------------------------------------------------------------------
 * De quem é a conta da nuvem. São dois modelos, e a seção 5.6 dá a cada um uma
 * consequência que não é estética:
 *
 *  - `CLIENTE_DIRETO`: o cliente contrata e paga o provedor. A Flex opera e
 *    monitora. A Central apresenta a infraestrutura **sem simular cobrança da
 *    Flex**, e upgrade ali é solicitação técnica, não proposta com preço;
 *  - `FATURADO_FLEX`: a Flex contrata e fatura, e então os itens e valores são
 *    discriminados.
 *
 * O que a tela pode dizer em cada modelo é decidido por
 * `apresentacaoFinanceira` (módulo puro, que a Central reaproveita na tarefa
 * 6.4). Aqui ficam a leitura, a gravação e as guardas.
 *
 * ---------------------------------------------------------------------------
 * Guardas
 * ---------------------------------------------------------------------------
 * Toda função exportada abre com guarda própria, nunca emprestada de quem chama
 * (D-250): escopo `FLEX` mais `infra.ler` na leitura e `infra.editar` na
 * gravação. O escopo vem antes da permissão porque `infra.ler` é de área
 * `AMBAS` — sem conferir o escopo, um usuário de empresa com `infra.ler` leria
 * a configuração de outra.
 *
 * A empresa nunca entra crua no SQL: ela passa por `repositorio().organizacaoDe`,
 * e todas as consultas filtram `organization_id` nas três tabelas da junção
 * (D-252).
 *
 * ---------------------------------------------------------------------------
 * Trocar para `CLIENTE_DIRETO` apaga os valores da Flex
 * ---------------------------------------------------------------------------
 * E apaga de propósito: valor da Flex em infraestrutura que a Flex não fatura é
 * exatamente a cobrança simulada que a seção 5.6 proíbe, e a migração `025` o
 * barra no banco. A tela avisa antes e pede confirmação; a trilha guarda cada
 * valor apagado com autor, data e valor anterior, que é o caminho de volta.
 */
import { registrarAlteracao, registrarEvento, type Ator, type Origem } from '../auditoria.ts';
import type { Banco } from '../db/driver.ts';
import { repositorio } from '../db/repositorio.ts';
import { reaisParaCentavos } from '../dominio/dinheiro.ts';
import { exigirEscopo, exigirPermissao } from '../auth/rbac.ts';
import type { ChavePermissao } from '../auth/permissoes.ts';
import type { Contexto } from '../tenant/contexto.ts';
import { formatarCnpj } from '../dominio/documentos-br.ts';
import {
  ROTULO_RESPONSABILIDADE,
  ROTULO_TIPO_AMBIENTE,
  eResponsabilidadeFinanceira,
  eTipoAmbiente,
  type ResponsabilidadeFinanceira,
} from './inventario-tipos.ts';
import {
  CAMPO_RESPONSABILIDADE,
  apresentacaoFinanceira,
  campoDeCusto,
  type ApresentacaoFinanceira,
  type ErrosResponsabilidade,
  type ItemContratado,
} from './responsabilidade-tipos.ts';

export { exigirCobrancaPelaFlex, CobrancaDaFlexIndevidaError } from './responsabilidade-tipos.ts';

export const PERMISSAO_LEITURA_RESPONSABILIDADE: ChavePermissao = 'infra.ler';
export const PERMISSAO_EDICAO_RESPONSABILIDADE: ChavePermissao = 'infra.editar';

/** Rota da tela. */
export const ROTA_RESPONSABILIDADE = '/admin/infraestrutura/responsabilidade';

export const ENTIDADE_INFRAESTRUTURA = 'infraestrutura';
export const ENTIDADE_RECURSO = 'infraestrutura_recurso';

/**
 * Uma ação só: `responsabilidade_financeira` é coluna obrigatória desde a
 * migração `024`, então não existe "primeira definição" — toda gravação altera
 * o que já estava gravado.
 */
export const ACAO_RESPONSABILIDADE = {
  alterada: 'infraestrutura.responsabilidade.alterada',
} as const;

export const CAMPO_MODELO = 'responsabilidade_financeira';
export const CAMPO_CUSTO = 'custo_mensal_centavos';

/** Teto por empresa, para a tela não puxar inventário sem fim. */
export const TETO_ITENS = 200;

export function exigirLeituraDeResponsabilidade(ctx: Contexto): void {
  exigirEscopo(ctx, 'FLEX');
  exigirPermissao(ctx, PERMISSAO_LEITURA_RESPONSABILIDADE);
}

export function exigirEdicaoDeResponsabilidade(ctx: Contexto): void {
  exigirEscopo(ctx, 'FLEX');
  exigirPermissao(ctx, PERMISSAO_EDICAO_RESPONSABILIDADE);
}

// ---------------------------------------------------------------------------
// Leitura
// ---------------------------------------------------------------------------

export type EmpresaComInfraestrutura = {
  id: string;
  rotulo: string;
  modelo: ResponsabilidadeFinanceira;
  rotuloModelo: string;
};

/**
 * As empresas que têm configuração vigente de infraestrutura.
 *
 * Travessia da carteira, autorizada pelo porteiro e por nenhum outro caminho —
 * o mesmo desenho do inventário. É o seletor da tela: empresa sem configuração
 * não aparece, porque não há modelo a decidir sobre ela.
 */
export function empresasComInfraestrutura(
  db: Banco,
  ctx: Contexto,
): EmpresaComInfraestrutura[] {
  exigirLeituraDeResponsabilidade(ctx);

  const linhas = db.query<{
    id: string;
    razao_social: string;
    nome_fantasia: string | null;
    cnpj: string | null;
    responsabilidade_financeira: string;
  }>(
    `SELECT o.id, o.razao_social, o.nome_fantasia, o.cnpj, i.responsabilidade_financeira
       FROM infrastructures i
       JOIN organizations o ON o.id = i.organization_id
      WHERE i.vigencia_fim IS NULL
        AND i.excluido_em IS NULL
        AND o.excluido_em IS NULL
      ORDER BY o.razao_social COLLATE NOCASE ASC`,
  );

  return linhas.map((l) => ({
    id: l.id,
    rotulo: l.nome_fantasia
      ? `${l.razao_social} (${l.nome_fantasia})`
      : l.cnpj
        ? `${l.razao_social} — ${formatarCnpj(l.cnpj)}`
        : l.razao_social,
    // Valor fora da lista é dado corrompido. Cair em `CLIENTE_DIRETO` é a
    // leitura segura: é o modelo que não deixa a tela mostrar valor da Flex.
    modelo: eResponsabilidadeFinanceira(l.responsabilidade_financeira)
      ? l.responsabilidade_financeira
      : 'CLIENTE_DIRETO',
    rotuloModelo:
      ROTULO_RESPONSABILIDADE[
        eResponsabilidadeFinanceira(l.responsabilidade_financeira)
          ? l.responsabilidade_financeira
          : 'CLIENTE_DIRETO'
      ],
  }));
}

export type ConfiguracaoFinanceira = {
  infraestruturaId: string;
  organizationId: string;
  razaoSocial: string;
  nomeFantasia: string | null;
  cnpjFormatado: string | null;
  provedor: string;
  vigenciaInicio: string;
  responsavelNome: string | null;
  modelo: ResponsabilidadeFinanceira;
  rotuloModelo: string;
  /** Recursos contratados dos ambientes desta configuração, até `TETO_ITENS`. */
  itens: ItemContratado[];
  /** Itens que existem e não couberam no teto da leitura. */
  itensOmitidos: number;
  /** Quantos ambientes a configuração tem. */
  ambientes: number;
  /** O que a tela pode dizer neste modelo. */
  apresentacao: ApresentacaoFinanceira;
};

type LinhaConfiguracao = {
  id: string;
  organization_id: string;
  razao_social: string;
  nome_fantasia: string | null;
  cnpj: string | null;
  provedor: string;
  responsabilidade_financeira: string;
  vigencia_inicio: string;
  responsavel_nome: string | null;
};

type LinhaItem = {
  id: string;
  ambiente: string;
  tipo: string;
  rotulo: string;
  unidade: string;
  quantidade_contratada: number;
  quantidade_provisionada: number | null;
  custo_mensal_centavos: number | null;
};

/**
 * Os recursos contratados de uma configuração, com a empresa no `WHERE`.
 *
 * `limite` é `-1` (sem teto) na gravação, e não por economia de linha: com teto,
 * a troca para `CLIENTE_DIRETO` deixaria para trás o valor dos itens além do
 * corte, o gatilho da migração `025` abortaria a transação inteira e a empresa
 * ficaria sem caminho para passar a conta ao provedor. Achado pela revisão
 * independente da tarefa 6.2.
 */
function itensDaConfiguracao(
  db: Banco,
  infraestruturaId: string,
  organizationId: string,
  limite: number = TETO_ITENS,
): ItemContratado[] {
  const linhas = db.query<LinhaItem>(
    `SELECT r.id, e.nome AS ambiente, e.tipo, r.rotulo, r.unidade,
            r.quantidade_contratada, r.quantidade_provisionada, r.custo_mensal_centavos
       FROM resources r
       JOIN environments e
         ON e.id = r.environment_id AND e.organization_id = r.organization_id
      WHERE e.infrastructure_id = ?
        AND e.organization_id = ?
        AND r.organization_id = ?
        AND r.excluido_em IS NULL
        AND e.excluido_em IS NULL
      ORDER BY e.tipo ASC, e.nome COLLATE NOCASE ASC, r.rotulo COLLATE NOCASE ASC
      LIMIT ?`,
    [infraestruturaId, organizationId, organizationId, limite],
  );

  return linhas.map((l) => ({
    id: l.id,
    // O tipo entra como complemento do nome, e só quando acrescenta algo:
    // "Produção · Produção" é a tela repetindo a si mesma.
    ambiente:
      eTipoAmbiente(l.tipo) &&
      ROTULO_TIPO_AMBIENTE[l.tipo].toLocaleLowerCase('pt-BR') !==
        l.ambiente.trim().toLocaleLowerCase('pt-BR')
        ? `${l.ambiente} · ${ROTULO_TIPO_AMBIENTE[l.tipo]}`
        : l.ambiente,
    rotulo: l.rotulo,
    unidade: l.unidade,
    quantidadeContratada: Number(l.quantidade_contratada),
    quantidadeProvisionada:
      l.quantidade_provisionada === null ? null : Number(l.quantidade_provisionada),
    custoMensalCentavos:
      l.custo_mensal_centavos === null ? null : Number(l.custo_mensal_centavos),
  }));
}

/**
 * A configuração vigente de uma empresa, com o que a tela pode mostrar dela.
 *
 * `null` quando a empresa não tem configuração: a tela diz isso em vez de
 * desenhar um modelo que ninguém escolheu.
 */
export function responsabilidadeDaEmpresa(
  db: Banco,
  ctx: Contexto,
  organizacao: string,
): ConfiguracaoFinanceira | null {
  exigirLeituraDeResponsabilidade(ctx);
  const organizationId = repositorio(db, ctx).organizacaoDe(organizacao);

  const linha = db.one<LinhaConfiguracao>(
    `SELECT i.id, i.organization_id, o.razao_social, o.nome_fantasia, o.cnpj,
            i.provedor, i.responsabilidade_financeira, i.vigencia_inicio,
            COALESCE(i.responsavel_nome, u.nome) AS responsavel_nome
       FROM infrastructures i
       JOIN organizations o ON o.id = i.organization_id
       LEFT JOIN users u ON u.id = i.responsavel_user_id
      WHERE i.organization_id = ?
        AND o.id = ?
        AND i.vigencia_fim IS NULL
        AND i.excluido_em IS NULL
        AND o.excluido_em IS NULL`,
    [organizationId, organizationId],
  );
  if (!linha) return null;

  if (!eResponsabilidadeFinanceira(linha.responsabilidade_financeira)) {
    throw new Error(
      `Responsabilidade financeira desconhecida no banco: ${String(linha.responsabilidade_financeira)}`,
    );
  }
  const modelo = linha.responsabilidade_financeira;
  const itens = itensDaConfiguracao(db, linha.id, organizationId);
  // Quantos itens existem de verdade: sem esta contagem, lista cortada pelo
  // teto viraria "total" completo na tela, menor que a fatura.
  const totalDeItens =
    db.one<{ n: number }>(
      `SELECT COUNT(*) AS n
         FROM resources r
         JOIN environments e
           ON e.id = r.environment_id AND e.organization_id = r.organization_id
        WHERE e.infrastructure_id = ?
          AND e.organization_id = ?
          AND r.organization_id = ?
          AND r.excluido_em IS NULL
          AND e.excluido_em IS NULL`,
      [linha.id, organizationId, organizationId],
    )?.n ?? 0;
  const itensOmitidos = Math.max(0, Number(totalDeItens) - itens.length);
  const ambientes =
    db.one<{ n: number }>(
      `SELECT COUNT(*) AS n FROM environments
        WHERE infrastructure_id = ? AND organization_id = ? AND excluido_em IS NULL`,
      [linha.id, organizationId],
    )?.n ?? 0;

  return {
    infraestruturaId: linha.id,
    organizationId: linha.organization_id,
    razaoSocial: linha.razao_social,
    nomeFantasia: linha.nome_fantasia,
    cnpjFormatado: linha.cnpj ? formatarCnpj(linha.cnpj) : null,
    provedor: linha.provedor,
    vigenciaInicio: linha.vigencia_inicio,
    responsavelNome: linha.responsavel_nome,
    modelo,
    rotuloModelo: ROTULO_RESPONSABILIDADE[modelo],
    itens,
    itensOmitidos,
    ambientes: Number(ambientes),
    apresentacao: apresentacaoFinanceira(modelo, itens, itensOmitidos),
  };
}

// ---------------------------------------------------------------------------
// Gravação
// ---------------------------------------------------------------------------

export type EntradaResponsabilidade = {
  organizacao: string;
  modelo: string;
  /** Valor mensal digitado por recurso, pelo id do recurso. */
  custos: Record<string, string>;
  /** A pessoa confirmou que os valores da Flex serão apagados. */
  confirmarLimpeza: boolean;
};

/** Lê o `FormData` do Painel. Nenhuma regra aqui: só a forma. */
export function entradaDaResponsabilidade(dados: FormData): EntradaResponsabilidade {
  const texto = (chave: string): string => {
    const valor = dados.get(chave);
    return typeof valor === 'string' ? valor.trim() : '';
  };

  const custos: Record<string, string> = {};
  for (const [chave, valor] of dados.entries()) {
    if (!chave.startsWith(CAMPO_RESPONSABILIDADE.prefixoCusto)) continue;
    if (typeof valor !== 'string') continue;
    custos[chave.slice(CAMPO_RESPONSABILIDADE.prefixoCusto.length)] = valor.trim();
  }

  return {
    organizacao: texto(CAMPO_RESPONSABILIDADE.empresa),
    modelo: texto(CAMPO_RESPONSABILIDADE.modelo),
    custos,
    confirmarLimpeza: texto(CAMPO_RESPONSABILIDADE.confirmarLimpeza) !== '',
  };
}

export type MotivoRecusaResponsabilidade =
  | 'sem_permissao'
  | 'sem_configuracao'
  | 'campos'
  | 'confirme_limpeza'
  | 'nada_mudou';

export const MENSAGEM_RECUSA_RESPONSABILIDADE: Record<MotivoRecusaResponsabilidade, string> = {
  sem_permissao:
    'Seu perfil não altera a responsabilidade financeira da infraestrutura. Fale com um administrador master.',
  sem_configuracao: 'Essa empresa não tem configuração de infraestrutura vigente.',
  campos: 'Confira os campos marcados.',
  confirme_limpeza:
    'Passar a conta para o provedor apaga os valores cobrados pela Flex. Marque a confirmação para seguir.',
  nada_mudou: 'Nada mudou: a configuração já está assim.',
};

export type ResultadoResponsabilidade =
  | {
      ok: true;
      modelo: ResponsabilidadeFinanceira;
      /** Campos alterados, pelo nome da trilha. */
      alterados: string[];
      /** Quantos valores da Flex foram apagados pela troca de modelo. */
      valoresApagados: number;
    }
  | { ok: false; motivo: MotivoRecusaResponsabilidade; campos?: ErrosResponsabilidade };

export type ContextoDeEscritaInfra = { ator: Ator; origem: Origem; agora?: Date };

/** Escrita que não alterou linha é escrita que não aconteceu (D-253). */
function exigirUmaLinha(alteradas: number, oque: string): void {
  if (alteradas === 1) return;
  throw new Error(`Gravação de ${oque} alterou ${alteradas} linha(s): esperava exatamente 1.`);
}

type CustoValidado = { recursoId: string; de: number | null; para: number | null };

/**
 * Grava o modelo e, quando a Flex fatura, o valor mensal de cada item.
 *
 * A ordem dentro da transação não é estética: os gatilhos da migração `025`
 * recusam valor da Flex sob `CLIENTE_DIRETO`, então ao passar a conta para o
 * provedor os valores são apagados **antes** do modelo, e ao trazer a conta para
 * a Flex o modelo muda **antes** dos valores. Trilha e escrita vão juntas, na
 * mesma transação (seção 8).
 */
export function gravarResponsabilidade(
  db: Banco,
  ctx: Contexto,
  entrada: EntradaResponsabilidade,
  escrita: ContextoDeEscritaInfra,
): ResultadoResponsabilidade {
  exigirEdicaoDeResponsabilidade(ctx);

  const campos: ErrosResponsabilidade = {};
  if (!eResponsabilidadeFinanceira(entrada.modelo)) {
    campos[CAMPO_RESPONSABILIDADE.modelo] = 'Escolha um dos dois modelos.';
    return { ok: false, motivo: 'campos', campos };
  }
  const modelo = entrada.modelo;

  const organizationId = repositorio(db, ctx).organizacaoDe(entrada.organizacao);
  const configuracao = db.one<{ id: string; responsabilidade_financeira: string }>(
    `SELECT id, responsabilidade_financeira FROM infrastructures
      WHERE organization_id = ? AND vigencia_fim IS NULL AND excluido_em IS NULL`,
    [organizationId],
  );
  if (!configuracao) return { ok: false, motivo: 'sem_configuracao' };

  const modeloAnterior = eResponsabilidadeFinanceira(configuracao.responsabilidade_financeira)
    ? configuracao.responsabilidade_financeira
    : null;
  // Sem teto: a gravação precisa ver todos os itens, ou a troca de modelo
  // deixaria valor para trás e o gatilho abortaria a transação inteira.
  const itens = itensDaConfiguracao(db, configuracao.id, organizationId, -1);

  // Os valores. No modelo do provedor eles não são lidos da tela: vão todos a
  // nulo, porque cobrança da Flex não existe ali (seção 5.6).
  const custos: CustoValidado[] = [];
  if (modelo === 'CLIENTE_DIRETO') {
    for (const item of itens) {
      if (item.custoMensalCentavos !== null) {
        custos.push({ recursoId: item.id, de: item.custoMensalCentavos, para: null });
      }
    }
    if (custos.length > 0 && !entrada.confirmarLimpeza) {
      return { ok: false, motivo: 'confirme_limpeza' };
    }
  } else {
    for (const item of itens) {
      // Campo ausente é campo que a tela não mandou: mexer nele seria apagar
      // valor que ninguém pediu para apagar.
      if (!(item.id in entrada.custos)) continue;
      const bruto = entrada.custos[item.id] ?? '';
      const valor = reaisParaCentavos(bruto);
      if (valor === 'invalido') {
        campos[campoDeCusto(item.id)] = 'Use um valor em reais, como 1.200,00.';
        continue;
      }
      // Negativo é recusado aqui, e não só pelo `CHECK` da migração: pelo banco
      // a recusa chegaria como exceção, e a pessoa veria uma tela quebrada em
      // vez da mensagem ao lado do campo errado.
      if (valor !== null && valor < 0) {
        campos[campoDeCusto(item.id)] = 'O valor não pode ser negativo.';
        continue;
      }
      if (valor !== item.custoMensalCentavos) {
        custos.push({ recursoId: item.id, de: item.custoMensalCentavos, para: valor });
      }
    }
  }

  if (Object.keys(campos).length > 0) return { ok: false, motivo: 'campos', campos };

  const modeloMudou = modeloAnterior !== modelo;
  if (!modeloMudou && custos.length === 0) return { ok: false, motivo: 'nada_mudou' };

  const agora = escrita.agora ?? new Date();
  const iso = agora.toISOString();

  const base = {
    ator: escrita.ator,
    origem: escrita.origem,
    organizationId,
  };

  const aplicarCustos = (): void => {
    for (const custo of custos) {
      const r = db.run(
        `UPDATE resources SET custo_mensal_centavos = ?, atualizado_em = ?
          WHERE id = ? AND organization_id = ? AND excluido_em IS NULL`,
        [custo.para, iso, custo.recursoId, organizationId],
      );
      exigirUmaLinha(r.alteradas, 'valor de recurso');
      registrarAlteracao(
        db,
        {
          ...base,
          acao: ACAO_RESPONSABILIDADE.alterada,
          entidade: ENTIDADE_RECURSO,
          entidadeId: custo.recursoId,
          antes: { [CAMPO_CUSTO]: custo.de },
          depois: { [CAMPO_CUSTO]: custo.para },
          campos: [CAMPO_CUSTO],
        },
        agora,
      );
    }
  };

  const aplicarModelo = (): void => {
    if (!modeloMudou) return;
    const r = db.run(
      `UPDATE infrastructures SET responsabilidade_financeira = ?, atualizado_em = ?
        WHERE id = ? AND organization_id = ? AND excluido_em IS NULL`,
      [modelo, iso, configuracao.id, organizationId],
    );
    exigirUmaLinha(r.alteradas, 'responsabilidade financeira');
    registrarAlteracao(
      db,
      {
        ...base,
        acao: ACAO_RESPONSABILIDADE.alterada,
        entidade: ENTIDADE_INFRAESTRUTURA,
        entidadeId: configuracao.id,
        antes: { [CAMPO_MODELO]: modeloAnterior },
        depois: { [CAMPO_MODELO]: modelo },
        campos: [CAMPO_MODELO],
      },
      agora,
    );
  };

  return db.transacao<ResultadoResponsabilidade>(() => {
    if (modelo === 'CLIENTE_DIRETO') {
      // Valor some antes de o modelo mudar: o gatilho da `025` recusaria o
      // modelo novo enquanto houvesse valor da Flex gravado.
      aplicarCustos();
      aplicarModelo();
    } else {
      aplicarModelo();
      aplicarCustos();
    }

    registrarEvento(
      db,
      {
        ...base,
        acao: ACAO_RESPONSABILIDADE.alterada,
        entidade: ENTIDADE_INFRAESTRUTURA,
        entidadeId: configuracao.id,
        detalhe: {
          modelo,
          modeloAnterior,
          itens: itens.length,
          valoresAlterados: custos.length,
          valoresApagados: custos.filter((c) => c.para === null).length,
        },
      },
      agora,
    );

    const alterados = [
      ...(modeloMudou ? [CAMPO_MODELO] : []),
      ...custos.map((c) => `${CAMPO_CUSTO}:${c.recursoId}`),
    ];

    return {
      ok: true,
      modelo,
      alterados,
      valoresApagados: custos.filter((c) => c.para === null).length,
    };
  });
}
