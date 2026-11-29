/**
 * A infraestrutura contratada, na Central (seção 5.6; tarefa 6.4).
 *
 * ---------------------------------------------------------------------------
 * O que esta leitura entrega
 * ---------------------------------------------------------------------------
 * Os sete primeiros pontos da seção 5.6: configuração atual, data de vigência,
 * provedor, ambientes associados, recursos contratados, consumo atual **quando
 * houver telemetria confiável** (tarefa 6.5) e a comparação entre limite
 * contratado e recurso provisionado (tarefa 6.6). Pedir upgrade é a 6.7 e a 6.8.
 *
 * O consumo atravessa duas peneiras antes de chegar à tela, e as duas moram
 * fora desta leitura: `amostrasConfiaveisPorRecurso` descarta amostra simulada
 * e amostra velha (`consumo-tipos.ts`), e o que sobra vira percentual por
 * `calcularUso`. Sem monitoramento contratado nada sobra, e a tela diz "sem
 * telemetria" — que é a verdade, e é o que a seção 5.6 manda.
 *
 * O que a empresa pode cobrar da Flex, e o que não, sai de
 * `apresentacaoFinanceira` (tarefa 6.2): no modelo `CLIENTE_DIRETO` nenhum valor
 * atravessa, porque a conta da nuvem é do cliente com o provedor e simular
 * cobrança da Flex ali seria mentira. Esta leitura não repete a regra: ela
 * atravessa a mesma porta que o Painel.
 *
 * ---------------------------------------------------------------------------
 * Guarda e recorte
 * ---------------------------------------------------------------------------
 * Guarda própria, não herdada de quem chama (D-250): escopo `CLIENTE` **antes**
 * da permissão, porque `infra.ler` é de área `AMBAS` e sem o escopo um usuário
 * de empresa com a chave entraria pela porta do inventário da carteira. A
 * organização vem da sessão (`orgIdObrigatorio`) e entra no `WHERE` das três
 * consultas (D-252); nenhum id chega pela requisição, então não há id de
 * ambiente a adivinhar na URL.
 *
 * As colunas são nomeadas uma a uma, e quatro ficam deliberadamente de fora:
 * `instancia_identificador` e `ip` são endereço de operação interna, que não
 * ajuda a decisão de quem lê esta tela e amplia a superfície exposta;
 * `observacao` é nota da equipe da Flex sobre o cliente, não recado para ele; e
 * `dominio` é o endereço de acesso ao produto, que tem portão próprio na seção
 * 5.7 (`lib/produto/acesso-produto.ts`) e só aparece depois da liberação — esta
 * tela não tem esse portão, então não imprime o endereço.
 * Os quatro status de serviço (aplicação, banco, backup, monitoramento)
 * continuam fora mesmo depois da tarefa 6.5: a seção 5.6 não os pede na
 * Central, a 6.7 os pede no Painel, e todos valem `SEM_DADO` enquanto não
 * houver monitoramento contratado. O consumo, que a 5.6 pede, entra — com a
 * peneira de confiabilidade descrita acima.
 */
import { exigirEscopo, exigirPermissao, pode } from '../auth/rbac.ts';
import type { ChavePermissao } from '../auth/permissoes.ts';
import type { Banco } from '../db/driver.ts';
import { formatarReais } from '../dominio/dinheiro.ts';
import { dataBR, dataHoraBR } from '../dominio/formato.ts';
import {
  eStatusAmbiente,
  eTipoAmbiente,
  DESCRICAO_STATUS_AMBIENTE,
  ROTULO_STATUS_AMBIENTE,
  ROTULO_TIPO_AMBIENTE,
  eResponsabilidadeFinanceira,
  type StatusAmbiente,
  type TipoAmbiente,
} from '../infraestrutura/inventario-tipos.ts';
import {
  calcularUso,
  compararLimite,
  formatarQuantidade,
  resumoDeConsumo,
  resumoDeLimites,
  ROTULO_COMPARACAO,
  DESCRICAO_COMPARACAO,
  type Comparacao,
  type ResumoDeConsumo,
  type ResumoDeLimites,
  type UsoMedido,
} from '../infraestrutura/consumo-tipos.ts';
import {
  amostrasConfiaveisPorRecurso,
  amostrasRecentesDosRecursos,
} from '../infraestrutura/telemetria.ts';
import {
  apresentacaoFinanceira,
  type ApresentacaoFinanceira,
  type ItemContratado,
} from '../infraestrutura/responsabilidade-tipos.ts';
import { orgIdObrigatorio, type Contexto } from '../tenant/contexto.ts';

/** Rota da tela. */
export const ROTA_INFRA_CENTRAL = '/central/infraestrutura';

/** A chave que esta leitura exige, e que a navegação confere. */
export const PERMISSAO_INFRA_CENTRAL: ChavePermissao = 'infra.ler';

/**
 * Tetos da leitura. Rede contra lista sem fim, não paginação: a empresa tem
 * punhado de ambientes, e o teto só existe para o caso anômalo não derrubar a
 * tela. Quando ele corta, a tela **diz** que cortou (`ambientesOmitidos`,
 * `itensOmitidos`) em vez de apresentar lista parcial como se fosse completa.
 */
export const LIMITE_AMBIENTES_NA_CENTRAL = 40;
export const LIMITE_RECURSOS_NA_CENTRAL = 200;

/**
 * A ordem em que a empresa pensa nos próprios ambientes: produção primeiro,
 * depois o que apoia produção. O Painel ordena por `tipo ASC` (alfabético), que
 * é ordem de inventário e põe "Homologação" na frente de "Produção" — na
 * Central isso enterraria o ambiente que importa.
 */
const ORDEM_DOS_TIPOS = `CASE e.tipo
       WHEN 'PRODUCAO' THEN 1
       WHEN 'HOMOLOGACAO' THEN 2
       WHEN 'TREINAMENTO' THEN 3
       WHEN 'REDUNDANCIA' THEN 4
       ELSE 5 END`;

/** Porteiro: usuário da empresa com `infra.ler`. */
export function exigirLeituraDaInfraestrutura(ctx: Contexto): void {
  exigirEscopo(ctx, 'CLIENTE');
  exigirPermissao(ctx, PERMISSAO_INFRA_CENTRAL);
}

/**
 * O mesmo recorte do porteiro, em forma de pergunta, para a navegação e para o
 * desvio da página. Escopo **e** permissão: a pergunta tem de ser a mesma que a
 * guarda faz, senão o menu leva a uma recusa.
 */
export function podeVerInfraestrutura(ctx: Contexto): boolean {
  return ctx.escopo === 'CLIENTE' && pode(ctx, PERMISSAO_INFRA_CENTRAL);
}

// ---------------------------------------------------------------------------
// O que a tela recebe
// ---------------------------------------------------------------------------

/** Um recurso contratado, já formatado. */
export type RecursoNaCentral = {
  id: string;
  rotulo: string;
  unidade: string;
  quantidadeContratada: number;
  /** "4 vCPU". A unidade junto do número, que é como se lê um limite. */
  quantidade: string;
  /** Valor mensal cobrado pela Flex, ou `null` quando ela não fatura este item. */
  custoMensal: string | null;
  /** Quanto está de pé, quando registrado (tarefa 6.6). */
  quantidadeProvisionada: number | null;
  /** "4 vCPU", ou `null` quando ninguém registrou o provisionado. */
  provisionado: string | null;
  comparacao: Comparacao;
  rotuloComparacao: string;
  descricaoComparacao: string;
  /**
   * Consumo medido, só quando a telemetria é confiável (tarefa 6.5).
   * `medidoEm` é a hora da medição em pt-BR, para a tela dizer de quando é o
   * número em vez de o apresentar como se fosse deste instante.
   */
  uso: (UsoMedido & { medidoEm: string }) | null;
};

export type AmbienteNaCentral = {
  id: string;
  nome: string;
  tipo: TipoAmbiente;
  rotuloTipo: string;
  status: StatusAmbiente;
  rotuloStatus: string;
  descricaoStatus: string;
  /** Provedor do ambiente, só quando difere do provedor da configuração. */
  provedor: string | null;
  regiao: string | null;
  versaoSistema: string | null;
  atualizadoSistemaEm: string | null;
  janelaManutencao: string | null;
  recursos: RecursoNaCentral[];
  /** Recursos deste ambiente que o teto da leitura não trouxe. */
  recursosOmitidos: number;
  /** O que dizer da telemetria deste ambiente, em uma frase. */
  resumoConsumo: ResumoDeConsumo;
  /** O que dizer da comparação de limites deste ambiente, em uma frase. */
  resumoLimites: ResumoDeLimites;
};

export type MinhaInfraestrutura = {
  provedor: string;
  /** Desde quando esta configuração vale, em dd/mm/aaaa. */
  vigenciaDesde: string;
  /** Quem responde pela operação na Flex, quando registrado. */
  responsavelNome: string | null;
  ambientes: AmbienteNaCentral[];
  /** Ambientes que existem e não couberam no teto. */
  ambientesOmitidos: number;
  /** O que a tela pode dizer sobre dinheiro neste modelo (tarefa 6.2). */
  apresentacao: ApresentacaoFinanceira;
};

type LinhaConfiguracao = {
  id: string;
  provedor: string;
  responsabilidade_financeira: string;
  vigencia_inicio: string;
  responsavel_nome: string | null;
};

type LinhaAmbiente = {
  id: string;
  nome: string;
  tipo: string;
  status: string;
  provedor: string | null;
  regiao: string | null;
  versao_sistema: string | null;
  atualizado_sistema_em: string | null;
  janela_manutencao: string | null;
};

type LinhaRecurso = {
  id: string;
  environment_id: string;
  ambiente: string;
  rotulo: string;
  unidade: string;
  quantidade_contratada: number;
  quantidade_provisionada: number | null;
  custo_mensal_centavos: number | null;
};

/**
 * A configuração vigente da empresa da sessão, ou `null` quando não há.
 *
 * `null` não é erro: empresa em implantação ainda não tem infraestrutura
 * registrada, e a tela diz isso em vez de desenhar uma configuração vazia.
 */
export function minhaInfraestrutura(
  db: Banco,
  ctx: Contexto,
  /** Injetado para o teste não depender do relógio; é o corte de idade da amostra. */
  agora: Date = new Date(),
): MinhaInfraestrutura | null {
  exigirLeituraDaInfraestrutura(ctx);
  const organizationId = orgIdObrigatorio(ctx);

  const config = db.one<LinhaConfiguracao>(
    `SELECT i.id, i.provedor, i.responsabilidade_financeira, i.vigencia_inicio,
            COALESCE(i.responsavel_nome, u.nome) AS responsavel_nome
       FROM infrastructures i
       LEFT JOIN users u
         ON u.id = i.responsavel_user_id
        AND u.escopo = 'FLEX'
        AND u.excluido_em IS NULL
      WHERE i.organization_id = ?
        AND i.vigencia_fim IS NULL
        AND i.excluido_em IS NULL`,
    [organizationId],
  );
  if (!config) return null;

  if (!eResponsabilidadeFinanceira(config.responsabilidade_financeira)) {
    throw new Error(
      `Responsabilidade financeira desconhecida no banco: ${String(config.responsabilidade_financeira)}`,
    );
  }
  const modelo = config.responsabilidade_financeira;

  const linhasAmbiente = db.query<LinhaAmbiente>(
    `SELECT e.id, e.nome, e.tipo, e.status, e.provedor, e.regiao,
            e.versao_sistema, e.atualizado_sistema_em, e.janela_manutencao
       FROM environments e
      WHERE e.infrastructure_id = ?
        AND e.organization_id = ?
        AND e.excluido_em IS NULL
      ORDER BY ${ORDEM_DOS_TIPOS}, e.nome COLLATE NOCASE ASC
      LIMIT ?`,
    [config.id, organizationId, LIMITE_AMBIENTES_NA_CENTRAL],
  );

  const totalAmbientes =
    db.one<{ n: number }>(
      `SELECT COUNT(*) AS n FROM environments
        WHERE infrastructure_id = ? AND organization_id = ? AND excluido_em IS NULL`,
      [config.id, organizationId],
    )?.n ?? 0;

  const linhasRecurso = db.query<LinhaRecurso>(
    `SELECT r.id, r.environment_id, e.nome AS ambiente, r.rotulo, r.unidade,
            r.quantidade_contratada, r.quantidade_provisionada, r.custo_mensal_centavos
       FROM resources r
       JOIN environments e
         ON e.id = r.environment_id AND e.organization_id = r.organization_id
      WHERE e.infrastructure_id = ?
        AND e.organization_id = ?
        AND r.organization_id = ?
        AND r.excluido_em IS NULL
        AND e.excluido_em IS NULL
      ORDER BY ${ORDEM_DOS_TIPOS}, e.nome COLLATE NOCASE ASC, r.rotulo COLLATE NOCASE ASC
      LIMIT ?`,
    [config.id, organizationId, organizationId, LIMITE_RECURSOS_NA_CENTRAL],
  );

  const totalRecursos =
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
      [config.id, organizationId, organizationId],
    )?.n ?? 0;

  const itens: ItemContratado[] = linhasRecurso.map((l) => ({
    id: l.id,
    ambiente: l.ambiente,
    rotulo: l.rotulo,
    unidade: l.unidade,
    quantidadeContratada: Number(l.quantidade_contratada),
    quantidadeProvisionada:
      l.quantidade_provisionada === null ? null : Number(l.quantidade_provisionada),
    custoMensalCentavos:
      l.custo_mensal_centavos === null ? null : Number(l.custo_mensal_centavos),
  }));

  // A soma e o valor de cada item passam pela porta da tarefa 6.2: é ela que
  // decide se a Flex pode afirmar cobrança, e os itens que saem dela são os
  // únicos que a tela vê. Os omitidos entram no cálculo porque total somado
  // sobre lista cortada é número menor que a fatura, dito com a palavra "total".
  const recursosOmitidos = Math.max(0, Number(totalRecursos) - itens.length);
  const apresentacao = apresentacaoFinanceira(modelo, itens, recursosOmitidos);

  // Telemetria: uma consulta para todos os ambientes da página, e as duas
  // peneiras da seção 5.6 (simulada e velha) aplicadas antes de qualquer conta.
  // A leitura tem guarda própria e recorta pela empresa por conta dela; os ids
  // que entram já vêm da consulta recortada acima.
  const amostras = amostrasRecentesDosRecursos(
    db,
    ctx,
    linhasAmbiente.map((l) => l.id),
  );
  const consumoPorRecurso = amostrasConfiaveisPorRecurso(amostras, agora);

  const ambienteDoRecurso = new Map(linhasRecurso.map((l) => [l.id, l.environment_id]));
  const porAmbiente = new Map<string, RecursoNaCentral[]>();
  for (const item of apresentacao.itens) {
    const ambienteId = ambienteDoRecurso.get(item.id);
    if (ambienteId === undefined) continue;
    const lista = porAmbiente.get(ambienteId) ?? [];
    const comparacao = compararLimite(item.quantidadeContratada, item.quantidadeProvisionada);
    const amostra = consumoPorRecurso.get(item.id);
    lista.push({
      id: item.id,
      rotulo: item.rotulo,
      unidade: item.unidade,
      quantidadeContratada: item.quantidadeContratada,
      // Separador de milhar: o número do limite fica ao lado de um valor em
      // reais já formatado, e "1000000 GB" ao lado de "R$ 1.000,00" se lê pior.
      quantidade: formatarQuantidade(item.quantidadeContratada, item.unidade),
      custoMensal:
        item.custoMensalCentavos === null ? null : formatarReais(item.custoMensalCentavos),
      quantidadeProvisionada: item.quantidadeProvisionada,
      provisionado:
        item.quantidadeProvisionada === null
          ? null
          : formatarQuantidade(item.quantidadeProvisionada, item.unidade),
      comparacao,
      rotuloComparacao: ROTULO_COMPARACAO[comparacao],
      descricaoComparacao: DESCRICAO_COMPARACAO[comparacao],
      // A unidade do uso é a do recurso, não a que veio na amostra: fonte que
      // devolve MB onde o contrato fala em GB compararia número com número de
      // grandeza diferente. Quando as unidades não batem, o número não é
      // exibido — é a mesma regra de não afirmar o que não se sabe.
      uso:
        amostra && amostra.unidade.trim().toLocaleLowerCase('pt-BR') ===
          item.unidade.trim().toLocaleLowerCase('pt-BR')
          ? {
              ...calcularUso(
                {
                  valorMilesimos: amostra.valorMilesimos,
                  unidade: item.unidade,
                  coletadoEm: amostra.coletadoEm,
                },
                {
                  quantidadeContratada: item.quantidadeContratada,
                  quantidadeProvisionada: item.quantidadeProvisionada,
                },
              ),
              // Dia **e** hora: consumo é dado que envelhece em horas, e
              // "28/11/2026" não diz se o número é de agora ou de ontem à noite.
              medidoEm: dataHoraBR(amostra.coletadoEm),
            }
          : null,
    });
    porAmbiente.set(ambienteId, lista);
  }

  // Quantos recursos cada ambiente tem de verdade, para o aviso de corte sair
  // no ambiente certo e não como um número solto no rodapé da página.
  const contagemPorAmbiente = new Map<string, number>();
  if (recursosOmitidos > 0) {
    const contagens = db.query<{ environment_id: string; n: number }>(
      `SELECT r.environment_id, COUNT(*) AS n
         FROM resources r
         JOIN environments e
           ON e.id = r.environment_id AND e.organization_id = r.organization_id
        WHERE e.infrastructure_id = ?
          AND e.organization_id = ?
          AND r.organization_id = ?
          AND r.excluido_em IS NULL
          AND e.excluido_em IS NULL
        GROUP BY r.environment_id`,
      [config.id, organizationId, organizationId],
    );
    for (const linha of contagens) {
      contagemPorAmbiente.set(linha.environment_id, Number(linha.n));
    }
  }

  const ambientes: AmbienteNaCentral[] = linhasAmbiente.map((l) => {
    const tipo: TipoAmbiente = eTipoAmbiente(l.tipo) ? l.tipo : 'OUTRO';
    const status: StatusAmbiente = eStatusAmbiente(l.status) ? l.status : 'PROVISIONANDO';
    const recursos = porAmbiente.get(l.id) ?? [];
    const total = contagemPorAmbiente.get(l.id) ?? recursos.length;
    return {
      id: l.id,
      nome: l.nome,
      tipo,
      rotuloTipo: ROTULO_TIPO_AMBIENTE[tipo],
      status,
      rotuloStatus: ROTULO_STATUS_AMBIENTE[status],
      descricaoStatus: DESCRICAO_STATUS_AMBIENTE[status],
      // O provedor do ambiente só é dito quando acrescenta algo: repetir o
      // provedor da configuração em cada ambiente é a tela se repetindo.
      provedor:
        l.provedor && l.provedor.trim().toLocaleLowerCase('pt-BR') !==
          config.provedor.trim().toLocaleLowerCase('pt-BR')
          ? l.provedor
          : null,
      regiao: l.regiao,
      versaoSistema: l.versao_sistema,
      atualizadoSistemaEm: l.atualizado_sistema_em ? dataBR(l.atualizado_sistema_em) : null,
      janelaManutencao: l.janela_manutencao,
      recursos,
      recursosOmitidos: Math.max(0, total - recursos.length),
      // Os resumos olham só os recursos que a tela mostra. Resumir sobre os
      // omitidos seria afirmar sobre o que não está lá; o aviso de corte já diz
      // que a lista é parcial.
      resumoConsumo: resumoDeConsumo(recursos),
      resumoLimites: resumoDeLimites(recursos),
    };
  });

  return {
    provedor: config.provedor,
    vigenciaDesde: dataBR(config.vigencia_inicio),
    responsavelNome: config.responsavel_nome,
    ambientes,
    ambientesOmitidos: Math.max(0, Number(totalAmbientes) - ambientes.length),
    apresentacao,
  };
}
