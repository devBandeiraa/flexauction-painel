/**
 * Camada de acesso a dado de cliente, com guarda de isolamento.
 *
 * O SQLite não tem Row-Level Security, então o isolamento é imposto aqui: toda
 * leitura e escrita em tabela multi-tenant passa por este módulo, que monta o
 * filtro de organização ele mesmo. Quem usa os métodos do repositório não tem
 * como esquecer o filtro; o que é possível é não usar o repositório, e para
 * isso existe o registro `TABELAS_MULTI_TENANT`, que o teste de isolamento
 * varre tabela por tabela.
 *
 * `consultaCrua` existe para JOIN que o repositório não cobre. A guarda dela é
 * **heurística** — recusa SQL que não mencione a coluna de tenant e parâmetros
 * sem a organização resolvida —, então pega o esquecimento, não a má-fé nem o
 * engano sutil: consulta escrita ali continua exigindo revisão humana.
 */
import type { Banco, Linha, Parametro } from './driver.ts';
import { escopoDeDados, type Contexto } from '../tenant/contexto.ts';

/**
 * Tabelas que guardam dado de cliente e a coluna que carrega o tenant.
 * Toda migração que criar tabela de cliente precisa registrá-la aqui; o teste
 * de isolamento falha se uma tabela com coluna `organization_id` ficar de fora.
 */
export const TABELAS_MULTI_TENANT: Record<string, string> = {
  // A própria organização é identificada pela chave primária.
  organizations: 'id',
  memberships: 'organization_id',
  sessions: 'organization_id',
  audit_log: 'organization_id',
  // Cadastro público (006_cadastro.sql).
  leads: 'organization_id',
  lead_contatos: 'organization_id',
  lead_respostas_questionario: 'organization_id',
  cadastro_rascunhos: 'organization_id',
  lead_pendencias: 'organization_id',
  consentimentos: 'organization_id',
  // Documentos (008_documentos.sql). `tipos_documento` fica de fora de
  // propósito: é o catálogo de exigências da Flex, igual para todas as
  // empresas, e não tem coluna de tenant.
  documentos: 'organization_id',
  documento_versoes: 'organization_id',
  documento_acessos: 'organization_id',
  // CRM comercial (009_crm.sql). `motivos_perda` fica de fora de propósito: é
  // o vocabulário de perda da Flex, igual para todas as empresas, e não tem
  // coluna de tenant.
  lead_atribuicoes: 'organization_id',
  lead_origens: 'organization_id',
  lead_interacoes: 'organization_id',
  // Cliente (011_clientes.sql). A ficha em si é `organizations`, já registrada
  // acima pela chave primária.
  organization_contatos: 'organization_id',
  organization_status_transicoes: 'organization_id',
  // Propostas (013_propostas.sql). As três carregam o tenant, e nas duas
  // filhas ele é exigido pelo banco por chave estrangeira composta — o que não
  // dispensa o filtro aqui, porque a FK garante a quem a linha pertence, não
  // que a consulta tenha perguntado pela empresa certa.
  propostas: 'organization_id',
  proposta_versoes: 'organization_id',
  proposta_itens: 'organization_id',
  // Contratos (014_contratos.sql). Mesmo desenho das propostas: as três
  // carregam o tenant, e nas duas filhas o banco o exige por chave estrangeira
  // composta — o que não dispensa o filtro aqui.
  contratos: 'organization_id',
  contrato_versoes: 'organization_id',
  aceites: 'organization_id',
  // Pedido de alteração de dado sensível (017_solicitacoes_cadastrais.sql).
  solicitacoes_cadastrais: 'organization_id',
  // Convite de colaborador da empresa (019_convites.sql).
  convites_usuario: 'organization_id',
  // Acesso ao sistema de leilões (100_acesso_produto.sql). Uma linha viva por
  // empresa, e o recorte por tenant é o que impede uma empresa ler o endereço
  // do ambiente de outra.
  product_access: 'organization_id',
  // Financeiro (021_financeiro.sql). As seis carregam o tenant, e nas filhas o
  // banco o exige por chave estrangeira composta — o que não dispensa o filtro
  // aqui: a FK garante a quem a linha pertence, não que a consulta tenha
  // perguntado pela empresa certa. Dinheiro e dado de cartão de uma empresa
  // nunca aparecem na consulta de outra.
  subscriptions: 'organization_id',
  invoices: 'organization_id',
  invoice_itens: 'organization_id',
  payments: 'organization_id',
  payment_method_tokens: 'organization_id',
  cobranca_tentativas: 'organization_id',
  // Evento de webhook do gateway (022). A coluna é anulável — evento órfão não
  // pertence a empresa nenhuma —, e por isso toda leitura dela filtra por
  // empresa explicitamente, como as demais.
  gateway_eventos: 'organization_id',
  // Avisos de cobrança enviados (023, tarefa 5.8). O histórico é do cliente e
  // aparece na Central: leitura sem filtro mostraria a uma empresa para qual
  // endereço a outra foi avisada.
  cobranca_alertas: 'organization_id',
  // Política de inadimplência (101). A coluna é anulável: a linha de
  // `organization_id` nulo é o padrão da Flex, que não é dado de cliente. A
  // leitura dela é a única daqui que não passa pelo recorte por empresa, e
  // passa pela permissão — ver `politicaPadraoDaFlex`.
  politicas_inadimplencia: 'organization_id',
  // Dados de cobrança e contato financeiro da empresa (102, tarefa 5.9). Uma
  // linha por empresa, com endereço, CNPJ de faturamento e a referência ao
  // contato financeiro: tudo dado pessoal ou de faturamento, e leitura sem
  // filtro mostraria a uma empresa para onde a nota da outra é emitida.
  dados_cobranca: 'organization_id',
  // Suporte (104, tarefas 6.11, 6.13 e 6.14). As três primeiras são dado do
  // cliente, e nas filhas o banco exige o tenant por chave estrangeira
  // composta — o que não dispensa o filtro aqui.
  tickets: 'organization_id',
  ticket_mensagens: 'organization_id',
  ticket_anexos: 'organization_id',
  // As três seguintes têm `organization_id` **anulável** com o sentido de
  // "vale para todas as empresas": nulo é a política padrão da Flex, o
  // comunicado geral e o verbete público; preenchido é o override por contrato
  // e o público-alvo de uma empresa. Leitura que use só o recorte por empresa
  // perderia justamente o caso normal, então quem lê estas três monta
  // `organization_id IS NULL OR organization_id = ?` à mão, com a permissão
  // conferida — ver `lib/suporte/sla.ts` e `lib/suporte/conteudo.ts`.
  sla_politicas: 'organization_id',
  comunicados: 'organization_id',
  base_conhecimento: 'organization_id',
  // Infraestrutura (024, tarefa 6.1). As seis carregam o tenant, e nas filhas o
  // banco o exige por chave estrangeira composta — o que não dispensa o filtro
  // aqui: a FK garante a quem a linha pertence, não que a consulta tenha
  // perguntado pela empresa certa. Endereço de ambiente, domínio e IP de uma
  // empresa nunca aparecem na consulta de outra.
  infrastructures: 'organization_id',
  environments: 'organization_id',
  resources: 'organization_id',
  change_requests: 'organization_id',
  manutencoes: 'organization_id',
  incidentes: 'organization_id',
  // Ordens enviadas à porta de provedor cloud (029, tarefa 6.9). A trilha de
  // "o que foi pedido ao provedor sobre o ambiente de quem": ler a de outra
  // empresa expõe provedor, instância e escopo da infraestrutura dela.
  provisionamentos: 'organization_id',
  // Implantação e checklist de entrada em produção (106, tarefa 6.15). As duas
  // carregam o tenant, e na filha o banco o exige por chave estrangeira
  // composta — o que não dispensa o filtro aqui. É o checklist de uma empresa
  // que autoriza o acesso dela ao produto, e ler o de outra empresa seria
  // destravar a liberação errada.
  implantacoes: 'organization_id',
  implantacao_itens: 'organization_id',
  // Telemetria de consumo (026, tarefa 6.5). A amostra diz quanto um ambiente
  // de uma empresa está consumindo — dado de operação dela, e de ninguém mais.
  telemetria_amostras: 'organization_id',
  // Implantação de versão num ambiente do cliente (105, tarefa 6.16). Só esta
  // das três tabelas da `105` carrega tenant: `releases` e `release_notas` são
  // o catálogo de versões do produto da Flex, igual para todas as empresas, e
  // não têm coluna de organização — ficam de fora pelo mesmo motivo de
  // `tipos_documento` e `motivos_perda`. Qual versão um cliente recebeu, em que
  // ambiente e se ela falhou é dado de operação dele, e de ninguém mais.
  deployments: 'organization_id',
  // Notificações e histórico de envio (107, tarefa 7.7). O tenant é anulável
  // nas duas, e aqui nulo significa **aviso interno da Flex**, nunca "vale para
  // todas" como em `comunicados`: a migração proíbe empresa em aviso de área
  // `PAINEL` e a exige em aviso de área `CENTRAL`. Por isso quem lê monta
  // `organization_id = ?` para a sessão de cliente e `organization_id IS NULL`
  // para a da Flex — ver `recorteDaCaixa` em `lib/notificacoes/notificacoes.ts`,
  // que ainda soma o recorte por destinatário, mais estreito que o por empresa.
  notificacoes: 'organization_id',
  notificacao_envios: 'organization_id',
};

export class ConsultaSemFiltroError extends Error {
  constructor(tabela: string) {
    super(
      `Consulta a "${tabela}" sem filtro de organização. Toda leitura ou escrita ` +
        'em tabela multi-tenant precisa do filtro de organização no servidor.',
    );
    this.name = 'ConsultaSemFiltroError';
  }
}

function colunaDeTenant(tabela: string): string {
  const coluna = TABELAS_MULTI_TENANT[tabela];
  if (!coluna) {
    throw new Error(
      `A tabela "${tabela}" não está registrada em TABELAS_MULTI_TENANT. ` +
        'Registre-a (ou use o driver direto, para tabela que não é de cliente).',
    );
  }
  return coluna;
}

function nomeSeguro(identificador: string): string {
  if (!/^[a-z_][a-z0-9_]*$/.test(identificador)) {
    throw new Error(`Identificador inválido: ${identificador}`);
  }
  return identificador;
}

/**
 * Lista de colunas do `SELECT`, cada nome validado.
 *
 * Interpolar texto livre aqui seria abrir no módulo de isolamento a porta que
 * ele existe para fechar: a primeira tela com `?ordenar=` da requisição
 * entregaria `ORDER BY` arbitrário, e no SQLite `ORDER BY` aceita subconsulta —
 * ou seja, leitura capaz de atravessar organização.
 */
function listaDeColunas(colunas: readonly string[] | undefined): string {
  if (!colunas || colunas.length === 0) return '*';
  return colunas.map((c) => nomeSeguro(c)).join(', ');
}

function clausulaDeOrdem(ordem: { coluna: string; direcao?: 'asc' | 'desc' } | undefined): string {
  if (!ordem) return '';
  const direcao = ordem.direcao === 'desc' ? 'DESC' : 'ASC';
  return ` ORDER BY ${nomeSeguro(ordem.coluna)} ${direcao}`;
}

export type OpcoesSelecao = {
  /**
   * Condição extra. Todo valor entra por `?`, nunca concatenado: o número de
   * `?` precisa bater com `parametros`, e `montarFiltro` recusa se não bater.
   */
  onde?: string;
  parametros?: Parametro[];
  /** Nomes de coluna, validados um a um. Omitido, vira `*`. */
  colunas?: readonly string[];
  /** Ordenação por coluna conhecida, não por texto livre vindo da requisição. */
  ordem?: { coluna: string; direcao?: 'asc' | 'desc' };
  limite?: number;
  deslocamento?: number;
  /** Organização pedida pela requisição — obrigatória para usuário da Flex. */
  organizacao?: string | null;
  /** Inclui linha com exclusão lógica. */
  incluirExcluidas?: boolean;
};

export type Repositorio = {
  lista<T extends Linha = Linha>(tabela: string, opcoes?: OpcoesSelecao): T[];
  um<T extends Linha = Linha>(tabela: string, id: string, opcoes?: OpcoesSelecao): T | null;
  contar(tabela: string, opcoes?: OpcoesSelecao): number;
  inserir(tabela: string, dados: Record<string, Parametro>, organizacao?: string | null): string;
  atualizar(
    tabela: string,
    id: string,
    dados: Record<string, Parametro>,
    organizacao?: string | null,
  ): number;
  consultaCrua<T extends Linha = Linha>(
    sql: string,
    parametros: Parametro[],
    opcoes: { tabela: string; organizacao?: string | null },
  ): T[];
  /** Organização resolvida para esta requisição. */
  organizacaoDe(organizacao?: string | null): string;
};

export function repositorio(db: Banco, ctx: Contexto): Repositorio {
  const resolver = (organizacao?: string | null) => escopoDeDados(ctx, organizacao);

  function montarFiltro(tabela: string, opcoes: OpcoesSelecao | undefined) {
    const coluna = colunaDeTenant(nomeSeguro(tabela));
    const orgId = resolver(opcoes?.organizacao);

    const condicoes = [`${coluna} = ?`];
    const parametros: Parametro[] = [orgId];

    if (!opcoes?.incluirExcluidas && temColuna(db, tabela, 'excluido_em')) {
      condicoes.push('excluido_em IS NULL');
    }
    if (opcoes?.onde) {
      // O número de marcadores tem de bater com o de parâmetros. Sobrar `?`
      // quebraria a consulta; faltar `?` significa valor concatenado dentro da
      // condição, que é injeção esperando acontecer.
      const marcadores = (opcoes.onde.match(/\?/g) ?? []).length;
      const valores = opcoes.parametros ?? [];
      if (marcadores !== valores.length) {
        throw new Error(
          `Condição com ${marcadores} marcador(es) e ${valores.length} parâmetro(s): ` +
            'todo valor precisa entrar por "?".',
        );
      }
      condicoes.push(`(${opcoes.onde})`);
      parametros.push(...valores);
    }

    return { where: condicoes.join(' AND '), parametros, coluna, orgId };
  }

  return {
    organizacaoDe: resolver,

    lista<T extends Linha = Linha>(tabela: string, opcoes?: OpcoesSelecao) {
      const { where, parametros } = montarFiltro(tabela, opcoes);
      let sql = `SELECT ${listaDeColunas(opcoes?.colunas)} FROM ${nomeSeguro(tabela)} WHERE ${where}`;
      sql += clausulaDeOrdem(opcoes?.ordem);
      if (opcoes?.limite !== undefined) {
        sql += ' LIMIT ?';
        parametros.push(opcoes.limite);
        if (opcoes.deslocamento !== undefined) {
          sql += ' OFFSET ?';
          parametros.push(opcoes.deslocamento);
        }
      }
      return db.query<T>(sql, parametros);
    },

    um<T extends Linha = Linha>(tabela: string, id: string, opcoes?: OpcoesSelecao) {
      const { where, parametros } = montarFiltro(tabela, opcoes);
      return db.one<T>(
        `SELECT ${listaDeColunas(opcoes?.colunas)} FROM ${nomeSeguro(tabela)} WHERE ${where} AND id = ?`,
        [...parametros, id],
      );
    },

    contar(tabela, opcoes) {
      const { where, parametros } = montarFiltro(tabela, opcoes);
      const linha = db.one<{ total: number }>(
        `SELECT COUNT(*) AS total FROM ${nomeSeguro(tabela)} WHERE ${where}`,
        parametros,
      );
      return linha?.total ?? 0;
    },

    inserir(tabela, dados, organizacao) {
      const coluna = colunaDeTenant(nomeSeguro(tabela));
      const orgId = resolver(organizacao);
      // A organização do registro é a do escopo resolvido, mesmo que o corpo da
      // requisição tenha mandado outra: o cliente não escolhe o próprio tenant.
      const completo: Record<string, Parametro> =
        coluna === 'id' ? { ...dados } : { ...dados, [coluna]: orgId };

      const nomes = Object.keys(completo).map((n) => nomeSeguro(n));
      const marcas = nomes.map(() => '?').join(', ');
      db.run(
        `INSERT INTO ${nomeSeguro(tabela)} (${nomes.join(', ')}) VALUES (${marcas})`,
        nomes.map((n) => completo[n] as Parametro),
      );
      return String(completo.id ?? '');
    },

    atualizar(tabela, id, dados, organizacao) {
      const coluna = colunaDeTenant(nomeSeguro(tabela));
      const orgId = resolver(organizacao);
      const nomes = Object.keys(dados).map((n) => nomeSeguro(n));
      if (nomes.length === 0) return 0;
      if (nomes.includes(coluna)) {
        throw new Error(`A coluna de tenant "${coluna}" não pode ser alterada por atualização.`);
      }
      const atribuicoes = nomes.map((n) => `${n} = ?`).join(', ');
      const r = db.run(
        `UPDATE ${nomeSeguro(tabela)} SET ${atribuicoes} WHERE id = ? AND ${coluna} = ?`,
        [...nomes.map((n) => dados[n] as Parametro), id, orgId],
      );
      return r.alteradas;
    },

    /**
     * Escape de emergência para JOIN que o repositório não cobre.
     *
     * **A checagem é heurística, e isso é para ser lido como limite, não como
     * garantia.** Ela confere que o SQL menciona a coluna de tenant e que a
     * organização resolvida está entre os parâmetros — o que pega o
     * esquecimento mais comum, e **não** pega a menção fora do `WHERE` (na
     * lista do `SELECT`, num comentário, num `JOIN` sem predicado). Consulta
     * escrita aqui continua exigindo leitura humana, e o lugar certo para
     * quase tudo é um método do repositório, que monta o filtro sozinho.
     */
    consultaCrua<T extends Linha = Linha>(
      sql: string,
      parametros: Parametro[],
      opcoes: { tabela: string; organizacao?: string | null },
    ) {
      const coluna = colunaDeTenant(nomeSeguro(opcoes.tabela));
      const orgId = resolver(opcoes.organizacao);
      const alvo = coluna === 'id' ? `${opcoes.tabela}.id` : coluna;
      if (!sql.includes(alvo) && !sql.includes(`${opcoes.tabela}.${coluna}`)) {
        throw new ConsultaSemFiltroError(opcoes.tabela);
      }
      if (!parametros.includes(orgId)) {
        throw new ConsultaSemFiltroError(opcoes.tabela);
      }
      return db.query<T>(sql, parametros);
    },
  };
}

// Cache por conexão (WeakMap, não por caminho: em teste todas as conexões se
// chamam ":memory:" e um cache compartilhado misturaria schemas).
const cacheColunas = new WeakMap<Banco, Map<string, Set<string>>>();

function temColuna(db: Banco, tabela: string, coluna: string): boolean {
  let porTabela = cacheColunas.get(db);
  if (!porTabela) {
    porTabela = new Map();
    cacheColunas.set(db, porTabela);
  }
  let colunas = porTabela.get(tabela);
  if (!colunas) {
    colunas = new Set(
      db
        .query<{ name: string }>('SELECT name FROM pragma_table_info(?)', [tabela])
        .map((l) => l.name),
    );
    porTabela.set(tabela, colunas);
  }
  return colunas.has(coluna);
}
