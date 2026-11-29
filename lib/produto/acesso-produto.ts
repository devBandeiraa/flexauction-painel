/**
 * Acesso ao sistema de leilões (seção 5.7; tarefa 4.13).
 *
 * ---------------------------------------------------------------------------
 * As três condições, e por que elas são três
 * ---------------------------------------------------------------------------
 * A seção 5.7 fecha com três exigências numa frase: "Exibir links somente
 * quando a implantação estiver liberada" e "respeitar status contratual e
 * permissões individuais". Aqui elas viram três portões independentes, e os
 * três têm de estar abertos ao mesmo tempo:
 *
 *  1. **liberação** — a ficha desta empresa existe e está `LIBERADO`. Quem
 *     libera é a Flex, no Painel, depois do provisionamento (seções 2 e 6.7);
 *  2. **status contratual** — duas metades, e basta uma fechada para barrar: a
 *     empresa não está em estado que barre o produto (`bloqueiaAcessoAoProduto`,
 *     e só `ATIVO` não barra) **e** existe contrato `ATIVO` dentro da vigência.
 *     As duas são necessárias porque `mudarStatusCliente` nunca consulta
 *     `contratos`: promover um lead `GANHO` a `ATIVO` é decisão comercial, não
 *     prova de formalização. Confiar só no estado deixava empresa `ATIVO` sem
 *     contrato nenhum receber os endereços (correção do portão da fase 4, que
 *     revê D-B02);
 *  3. **permissão individual** — o usuário exerce `acesso_produto.usar`. Ela é
 *     de perfil, não de empresa: o administrador e o técnico a têm, consulta e
 *     financeiro não.
 *
 * ---------------------------------------------------------------------------
 * Nenhuma URL sai numa resposta bloqueada — e isso é estrutural
 * ---------------------------------------------------------------------------
 * `meuAcessoAoProduto` avalia as três condições com uma consulta que **não
 * seleciona nenhuma coluna de URL**. Só quando as três passam vem a segunda
 * consulta, que lê os endereços. Não é cuidado de serialização nem campo
 * apagado depois: a resposta bloqueada não tem o dado porque ele nunca foi
 * lido do banco. Filtrar depois seria confiar que todo caminho futuro de
 * montagem lembre de filtrar.
 *
 * Pelo mesmo motivo o módulo **não exporta** nenhuma função que devolva URL
 * sem checar as condições. A leitura do Painel (`fichaDeAcesso`) devolve os
 * endereços porque é a tela em que a Flex os cadastra, e ela exige `infra.ler`
 * em sessão `PAINEL`.
 *
 * ---------------------------------------------------------------------------
 * Credencial: nenhuma, em lugar nenhum
 * ---------------------------------------------------------------------------
 * A tabela não tem coluna capaz de guardar senha, usuário, token ou chave
 * (ver `100_acesso_produto.sql`), este módulo não aceita nem devolve nada
 * disso, e o log não recebe URL. O que a Central entrega é um link; a
 * autenticação acontece na aplicação de destino, com credencial própria de
 * cada pessoa (seção 5.7: "preferir SSO quando viável; caso contrário, manter
 * autenticação própria em cada aplicação").
 *
 * ---------------------------------------------------------------------------
 * Guarda e recorte
 * ---------------------------------------------------------------------------
 * Toda função exportada confere escopo e permissão por conta própria (D-250) e
 * filtra por `organization_id` no servidor (D-252). Na Central a empresa vem da
 * sessão e nunca da requisição; no Painel ela vem do argumento, e o repositório
 * exige que a sessão da Flex declare qual empresa está lendo.
 */
import {
  registrarAlteracao,
  registrarEvento,
  type Ator,
  type Origem,
} from '../auditoria.ts';
import type { ChavePermissao } from '../auth/permissoes.ts';
import { exigirEscopo, exigirPermissao, pode } from '../auth/rbac.ts';
import type { Banco, Parametro } from '../db/driver.ts';
import { repositorio } from '../db/repositorio.ts';
import {
  bloqueiaAcessoAoProduto,
  eStatusCliente,
  rotuloInternoCliente,
} from '../dominio/cliente-status.ts';
import { dataHoraBR } from '../dominio/formato.ts';
import { novoId } from '../dominio/id.ts';
import { conferirEntradaEmProducao } from '../implantacao/producao.ts';
import { PERMISSAO_EDICAO_PRODUCAO } from '../implantacao/permissoes.ts';
import { orgIdObrigatorio, type Contexto } from '../tenant/contexto.ts';
import {
  CAMPO_ACESSO_PRODUTO,
  DESTINOS_DO_PRODUTO,
  LIMITE_URL_PRODUTO,
  eStatusLiberacao,
  type ChaveDestino,
  type StatusLiberacao,
} from './acesso-tipos.ts';

export const ENTIDADE_ACESSO = 'product_access';

/** Rota da tela da Central. */
export const ROTA_ACESSO_CENTRAL = '/central/acesso';

/** A permissão individual da seção 5.7, na Central. */
export const PERMISSAO_USO: ChavePermissao = 'acesso_produto.usar';

/** Quem cadastra e libera, no Painel. */
export const PERMISSAO_LEITURA_PAINEL: ChavePermissao = 'infra.ler';
export const PERMISSAO_EDICAO_PAINEL: ChavePermissao = 'infra.editar';

export const ACAO_ACESSO = {
  salvo: 'acesso_produto.salvo',
  liberado: 'acesso_produto.liberado',
  bloqueado: 'acesso_produto.bloqueado',
} as const;

// ---------------------------------------------------------------------------
// URL: o que o sistema aceita guardar
// ---------------------------------------------------------------------------

/**
 * Só `https://`, com hospedeiro, e **sem credencial embutida**.
 *
 * A Central desenha estes valores dentro de `href` e também como texto visível.
 * `javascript:` ali é execução de script escolhida por quem preencheu o campo, e
 * `http://` é ambiente de leiloeiro trafegando em claro. A lista é de permissão,
 * e não de recusa: esquema desconhecido cai fora por padrão.
 *
 * ---------------------------------------------------------------------------
 * Por que o userinfo é recusado
 * ---------------------------------------------------------------------------
 * `https://admin:senha@admin.cliente.com.br/painel` é uma URL válida, de esquema
 * permitido e com domínio — e carrega a senha do back-end do cliente dentro de
 * si. Sem esta recusa ela seria gravada literal na coluna, copiada para
 * `audit_log` (o campo não é sensível, então nada é redigido), impressa na tela
 * da Central e devolvida no formulário do Painel. Quatro lugares, e todos
 * contrariam a seção 5.7 ("não expor credenciais compartilhadas nem armazenar
 * senhas do back-end do cliente") e a seção 8. Achado pela revisão independente
 * da tarefa 4.13.
 *
 * ---------------------------------------------------------------------------
 * O que esta função **não** pega
 * ---------------------------------------------------------------------------
 * Segredo na *query string* (`?token=...`) continua passando: a cadeia depois
 * do `?` é parte legítima de muitos endereços de ambiente, e recusá-la por
 * palavra-chave seria adivinhação que barra endereço bom e deixa passar o nome
 * de parâmetro que ninguém previu. O limite é conhecido e é da operação: quem
 * cadastra é a equipe da Flex, no Painel, com trilha, e o aviso da tela diz que
 * credencial não entra aqui. Se um dia precisar ser mecânico, o lugar é esta
 * função.
 */
export function normalizarUrl(bruto: string): { ok: true; valor: string | null } | { ok: false; erro: string } {
  const texto = bruto.trim();
  if (texto === '') return { ok: true, valor: null };

  let url: URL;
  try {
    url = new URL(texto);
  } catch {
    return { ok: false, erro: 'Escreva o endereço completo, começando com https://' };
  }
  if (url.protocol !== 'https:') {
    return { ok: false, erro: 'Só endereço https:// entra aqui.' };
  }
  if (url.hostname === '') {
    return { ok: false, erro: 'O endereço não tem domínio.' };
  }
  if (url.username !== '' || url.password !== '') {
    return {
      ok: false,
      erro: 'Tire o usuário e a senha do endereço: credencial não é guardada aqui.',
    };
  }

  const valor = url.toString();
  // O teto é medido no valor **normalizado**, e não no texto digitado: `new URL`
  // percent-encoda acento e espaço, e um endereço de 315 caracteres digitados
  // pode virar 1815 gravados. Medir o bruto deixaria no banco uma linha que a
  // própria tela recusaria a reenviar.
  if (valor.length > LIMITE_URL_PRODUTO) {
    return { ok: false, erro: `O endereço passa de ${LIMITE_URL_PRODUTO} caracteres.` };
  }

  return { ok: true, valor };
}

// ---------------------------------------------------------------------------
// Leitura: a Central
// ---------------------------------------------------------------------------

/** Por que o acesso não está disponível. Uma falta por condição fechada. */
export type FaltaDeAcesso = {
  chave: 'liberacao' | 'contrato' | 'permissao';
  titulo: string;
  texto: string;
};

export type LinkDoProduto = {
  chave: ChaveDestino;
  titulo: string;
  descricao: string;
  url: string;
};

export type MeuAcessoAoProduto = {
  /** `true` só quando as três condições valem. É o que destrava os links. */
  liberado: boolean;
  /** O que falta, em texto honesto. Vazio quando `liberado`. */
  faltas: FaltaDeAcesso[];
  /** Os endereços. **Lista vazia** quando bloqueado — nem lidos do banco. */
  links: LinkDoProduto[];
  /** Quando a Flex liberou, em texto de Brasília. `null` quando bloqueado. */
  liberadoEm: string | null;
};

type LinhaCondicao = {
  liberacao_status: string | null;
  liberado_em: string | null;
  org_status: string;
  tem_contrato_vigente: number;
};

/**
 * As três condições, numa consulta que não toca coluna de URL.
 *
 * `LEFT JOIN` e não `INNER`: empresa sem ficha de acesso é o caso comum, e ela
 * precisa da mesma explicação de quem tem ficha bloqueada.
 *
 * `organizations` escrito por inteiro, sem apelido: o guarda do repositório
 * procura literalmente `organizations.id` na consulta antes de executá-la, e um
 * `FROM organizations o` passaria a leitura por fora do filtro que ele cobra.
 *
 * O `EXISTS` de contrato vigente é a segunda metade do portão contratual, e ele
 * não é redundância do estado do cliente: `mudarStatusCliente` nunca consulta
 * `contratos` — promover um lead `GANHO` a `ATIVO` é decisão comercial e não
 * prova formalização. Sem este `EXISTS`, empresa `ATIVO` sem contrato nenhum
 * recebia os endereços do produto, contra o limite "acesso ao sistema de
 * leilões só depois de aprovação comercial, contrato formalizado e
 * provisionamento" (correção do portão da fase 4; revê D-B02).
 */
function condicoesDaEmpresa(db: Banco, ctx: Contexto): LinhaCondicao {
  const orgId = orgIdObrigatorio(ctx);

  const linha = repositorio(db, ctx).consultaCrua<LinhaCondicao>(
    `SELECT p.liberacao_status, p.liberado_em, organizations.status AS org_status,
            EXISTS (SELECT 1
                      FROM contratos ct
                     WHERE ct.organization_id = organizations.id
                       AND ct.excluido_em IS NULL
                       AND ct.status = 'ATIVO'
                       AND (ct.vigencia_fim_em IS NULL
                            OR ct.vigencia_fim_em >= date('now'))) AS tem_contrato_vigente
       FROM organizations
       LEFT JOIN product_access p
         ON p.organization_id = organizations.id AND p.excluido_em IS NULL
      WHERE organizations.id = ? AND organizations.excluido_em IS NULL`,
    [orgId],
    { tabela: 'organizations' },
  )[0];

  if (!linha) {
    // Sessão viva apontando para empresa excluída. Não é erro da pessoa: o
    // acesso simplesmente não existe, e a tela diz o que falta.
    return {
      liberacao_status: null,
      liberado_em: null,
      org_status: 'ENCERRADO',
      tem_contrato_vigente: 0,
    };
  }
  return linha;
}

const FALTA: Record<FaltaDeAcesso['chave'], Omit<FaltaDeAcesso, 'chave'>> = {
  liberacao: {
    titulo: 'O seu ambiente ainda não foi liberado',
    texto:
      'A Flex Auction libera os endereços quando a implantação termina. Enquanto isso não acontece, ' +
      'eles não aparecem aqui nem para quem administra a conta.',
  },
  contrato: {
    titulo: 'A situação da sua conta não permite o acesso',
    texto:
      'O acesso ao sistema de leilões vale enquanto a conta está ativa, com contrato vigente. Fale ' +
      'com a Flex Auction para saber como regularizar.',
  },
  permissao: {
    titulo: 'O seu perfil não abre o sistema de leilões',
    texto:
      'Outras pessoas da sua empresa podem ter esse acesso. Quem administra a conta da sua empresa na ' +
      'Central ajusta o seu perfil.',
  },
};

function faltasDe(linha: LinhaCondicao, temPermissao: boolean): FaltaDeAcesso[] {
  const faltas: FaltaDeAcesso[] = [];

  if (linha.liberacao_status !== 'LIBERADO') {
    faltas.push({ chave: 'liberacao', ...FALTA.liberacao });
  }

  // O portão contratual tem duas metades, e basta uma fechada para barrar: o
  // estado do cliente (que nenhuma tela do produto deve contrariar) e a
  // existência de um contrato vigente (a formalização em si). Uma única falta
  // para as duas, porque para a empresa a pergunta é a mesma — "a minha
  // situação permite usar o sistema?" — e o caminho de regularização também.
  const status = eStatusCliente(linha.org_status) ? linha.org_status : 'ENCERRADO';
  if (bloqueiaAcessoAoProduto(status) || !linha.tem_contrato_vigente) {
    faltas.push({ chave: 'contrato', ...FALTA.contrato });
  }

  if (!temPermissao) faltas.push({ chave: 'permissao', ...FALTA.permissao });

  return faltas;
}

const COLUNAS_URL = DESTINOS_DO_PRODUTO.map((d) => d.coluna);

type LinhaUrls = Record<string, string | null>;

/**
 * O acesso da empresa da sessão (seção 5.7).
 *
 * Não exige `acesso_produto.usar`: a falta dela é **uma das três condições**, e
 * a tela precisa poder dizer isso em vez de devolver uma recusa seca a quem
 * está autenticado e só não tem o perfil. O que a permissão governa é o dado, e
 * aí ela é absoluta: sem ela nenhuma URL é lida.
 */
export function meuAcessoAoProduto(db: Banco, ctx: Contexto): MeuAcessoAoProduto {
  exigirEscopo(ctx, 'CLIENTE');

  const linha = condicoesDaEmpresa(db, ctx);
  const faltas = faltasDe(linha, pode(ctx, PERMISSAO_USO));

  if (faltas.length > 0) {
    return { liberado: false, faltas, links: [], liberadoEm: null };
  }

  // As três condições valem: agora, e só agora, os endereços são lidos.
  const urls = repositorio(db, ctx).lista<LinhaUrls>(ENTIDADE_ACESSO, {
    colunas: COLUNAS_URL,
    limite: 1,
  })[0];

  const links: LinkDoProduto[] = [];
  for (const destino of DESTINOS_DO_PRODUTO) {
    const valor = urls?.[destino.coluna];
    if (typeof valor === 'string' && valor !== '') {
      links.push({
        chave: destino.chave,
        titulo: destino.titulo,
        descricao: destino.descricao,
        url: valor,
      });
    }
  }

  return {
    liberado: true,
    faltas: [],
    links,
    liberadoEm: linha.liberado_em ? dataHoraBR(linha.liberado_em) : null,
  };
}

// ---------------------------------------------------------------------------
// Leitura: o Painel
// ---------------------------------------------------------------------------

export type FichaDeAcesso = {
  /** `null` quando a empresa ainda não tem ficha: o formulário nasce vazio. */
  id: string | null;
  organizacaoId: string;
  liberacao: StatusLiberacao;
  liberadoEm: string | null;
  liberadoPor: string | null;
  /** Endereço por chave de destino, para o formulário. */
  urls: Record<ChaveDestino, string>;
  /** `true` quando o estado da empresa barra o produto (seção 7). */
  estadoBarra: boolean;
  /** Rótulo interno do estado, para a tela dizer qual é. */
  rotuloEstado: string;
  /** Implantação vinculada, quando a fase 6 existir. Hoje sempre `null`. */
  implantacaoId: string | null;
};

const VAZIO: Record<ChaveDestino, string> = {
  backend: '',
  site: '',
  homologacao: '',
  treinamento: '',
  documentacao: '',
};

/**
 * A ficha de acesso de uma empresa, para a tela do Painel.
 *
 * Exige sessão `PAINEL` e `infra.ler`. A empresa vem do argumento, e é o
 * repositório que cobra da sessão da Flex a declaração de qual empresa está
 * sendo lida (`escopoDeDados`): sessão de cliente que chegasse aqui leria a
 * própria empresa, e o `exigirEscopo` a recusa antes disso.
 */
export function fichaDeAcesso(db: Banco, ctx: Contexto, organizacaoId: string): FichaDeAcesso {
  exigirEscopo(ctx, 'FLEX');
  exigirPermissao(ctx, PERMISSAO_LEITURA_PAINEL);

  const repo = repositorio(db, ctx);

  const linha = repo.lista<
    LinhaUrls & {
      id: string;
      liberacao_status: string;
      liberado_em: string | null;
      implantacao_id: string | null;
      liberado_por_user_id: string | null;
    }
  >(ENTIDADE_ACESSO, { organizacao: organizacaoId, limite: 1 })[0];

  const empresa = repo.consultaCrua<{ status: string }>(
    `SELECT organizations.status FROM organizations
      WHERE organizations.id = ? AND organizations.excluido_em IS NULL`,
    [organizacaoId],
    { tabela: 'organizations', organizacao: organizacaoId },
  )[0];

  const autor = linha?.liberado_por_user_id
    ? db.one<{ nome: string }>('SELECT nome FROM users WHERE id = ?', [
        linha.liberado_por_user_id,
      ])
    : null;

  const urls = { ...VAZIO };
  for (const destino of DESTINOS_DO_PRODUTO) {
    const valor = linha?.[destino.coluna];
    urls[destino.chave] = typeof valor === 'string' ? valor : '';
  }

  const status = eStatusCliente(empresa?.status) ? empresa.status : 'ENCERRADO';

  return {
    id: linha?.id ?? null,
    organizacaoId,
    liberacao: eStatusLiberacao(linha?.liberacao_status) ? linha.liberacao_status : 'BLOQUEADO',
    liberadoEm: linha?.liberado_em ? dataHoraBR(linha.liberado_em) : null,
    liberadoPor: autor?.nome ?? null,
    urls,
    estadoBarra: bloqueiaAcessoAoProduto(status),
    rotuloEstado: rotuloInternoCliente(status),
    implantacaoId: linha?.implantacao_id ?? null,
  };
}

// ---------------------------------------------------------------------------
// Escrita: o Painel cadastra e libera
// ---------------------------------------------------------------------------

export type EntradaAcesso = {
  organizacaoId: string;
  liberacao: string;
  urls: Record<ChaveDestino, string>;
};

export type MotivoRecusaAcesso =
  | 'sem_permissao'
  | 'sem_empresa'
  | 'status_desconhecido'
  | 'implantacao_pendente'
  | 'invalido';

export const MENSAGEM_RECUSA_ACESSO: Record<MotivoRecusaAcesso, string> = {
  sem_permissao:
    'Cadastrar e liberar o acesso ao produto exige a permissão de editar infraestrutura, que o seu perfil não tem.',
  sem_empresa: 'Essa empresa não existe por aqui.',
  status_desconhecido: 'Esse estado de liberação não existe.',
  // A frase genérica fica como reserva: a recusa por implantação pendente
  // devolve o motivo exato em `detalhe`, porque "falta concluir o checklist"
  // sem dizer qual item mandaria a pessoa procurar às cegas.
  implantacao_pendente:
    'A implantação desta empresa ainda não autoriza a entrada em produção.',
  invalido: 'Confira os campos marcados.',
};

export type ErrosAcesso = Record<string, string>;

export type ResultadoAcesso =
  | { ok: true; alterados: string[]; liberou: boolean; bloqueou: boolean }
  | {
      ok: false;
      motivo: MotivoRecusaAcesso;
      erros?: ErrosAcesso;
      /** O que exatamente falta, quando a recusa é da implantação. */
      detalhe?: string;
    };

export type ContextoDeEscritaAcesso = { ator: Ator; origem: Origem };

/** Rótulo de cada coluna, para a trilha e para o aviso da tela. */
const ROTULO_COLUNA: Record<string, string> = {
  liberacao_status: 'Liberação',
  ...Object.fromEntries(DESTINOS_DO_PRODUTO.map((d) => [d.coluna, d.titulo])),
};

type Validado = {
  erros: ErrosAcesso;
  valores: Record<string, Parametro>;
  liberacao: StatusLiberacao | null;
};

/**
 * Valida a entrada.
 *
 * Duas regras de negócio, além da forma das URLs:
 *
 *  1. **não se libera o que não tem endereço.** Liberar sem o back-end ou sem o
 *     site público é prometer na Central um acesso que levaria a nada;
 *  2. **cada campo é validado por si**, e o erro fica no campo — mensagem geral
 *     em formulário de cinco endereços não diz qual deles está torto.
 */
export function validarAcesso(entrada: EntradaAcesso): Validado {
  const erros: ErrosAcesso = {};
  const valores: Record<string, Parametro> = {};

  for (const destino of DESTINOS_DO_PRODUTO) {
    const resultado = normalizarUrl(entrada.urls?.[destino.chave] ?? '');
    if (!resultado.ok) {
      erros[CAMPO_ACESSO_PRODUTO[destino.campo]] = resultado.erro;
      valores[destino.coluna] = null;
      continue;
    }
    valores[destino.coluna] = resultado.valor;
  }

  const liberacao = eStatusLiberacao(entrada.liberacao) ? entrada.liberacao : null;

  if (liberacao === 'LIBERADO') {
    for (const destino of DESTINOS_DO_PRODUTO) {
      if (!destino.essencial) continue;
      if (valores[destino.coluna] === null && !erros[CAMPO_ACESSO_PRODUTO[destino.campo]]) {
        erros[CAMPO_ACESSO_PRODUTO[destino.campo]] =
          'Obrigatório para liberar: sem ele a empresa receberia um atalho para nada.';
      }
    }
  }

  return { erros, valores, liberacao };
}

const COLUNAS_AUDITADAS = ['liberacao_status', ...COLUNAS_URL];

/**
 * Grava a ficha de acesso e registra a trilha **na mesma transação**.
 *
 * A leitura do valor anterior acontece dentro da transação, como em
 * `salvarContato`: entre o render e o envio outra pessoa pode ter criado a
 * ficha, e ler antes faria o `INSERT` esbarrar no índice único.
 *
 * `liberado_em` e `liberado_por_user_id` só são escritos na **transição** para
 * `LIBERADO`. Reescrevê-los a cada gravação apagaria quando o acesso foi
 * liberado de verdade; e eles ficam no lugar depois de um bloqueio, porque "já
 * esteve liberado, por decisão de alguém" é fato que a ficha precisa guardar.
 *
 * A liberação e o bloqueio ganham, além das linhas campo a campo, um evento
 * próprio (`acesso_produto.liberado` / `.bloqueado`): é o ato que muda o que a
 * empresa vê, e procurá-lo na trilha não deve exigir saber que ele é uma
 * alteração da coluna `liberacao_status`.
 */
export function salvarAcessoAoProduto(
  db: Banco,
  ctx: Contexto,
  entrada: EntradaAcesso,
  { ator, origem }: ContextoDeEscritaAcesso,
): ResultadoAcesso {
  exigirEscopo(ctx, 'FLEX');
  if (!pode(ctx, PERMISSAO_EDICAO_PAINEL)) return { ok: false, motivo: 'sem_permissao' };

  const orgId = (entrada.organizacaoId ?? '').trim();
  if (orgId === '') return { ok: false, motivo: 'sem_empresa' };

  const { erros, valores, liberacao } = validarAcesso(entrada);
  if (liberacao === null) return { ok: false, motivo: 'status_desconhecido' };
  if (Object.keys(erros).length > 0) return { ok: false, motivo: 'invalido', erros };

  const repo = repositorio(db, ctx);
  const existeEmpresa = repo.consultaCrua<{ id: string }>(
    `SELECT organizations.id FROM organizations
      WHERE organizations.id = ? AND organizations.excluido_em IS NULL`,
    [orgId],
    { tabela: 'organizations', organizacao: orgId },
  )[0];
  if (!existeEmpresa) return { ok: false, motivo: 'sem_empresa' };

  const iso = new Date().toISOString();
  const depois: Record<string, Parametro> = { ...valores, liberacao_status: liberacao };

  return db.transacao<ResultadoAcesso>(() => {
    const atual = repo.lista<LinhaUrls & { id: string; liberacao_status: string }>(
      ENTIDADE_ACESSO,
      { organizacao: orgId, limite: 1 },
    )[0];

    const antes: Record<string, unknown> = {};
    for (const coluna of COLUNAS_AUDITADAS) {
      const valor = atual ? (atual[coluna] ?? null) : null;
      antes[coluna] = coluna === 'liberacao_status' ? (valor ?? 'BLOQUEADO') : valor;
    }

    const liberou = antes.liberacao_status !== 'LIBERADO' && liberacao === 'LIBERADO';
    const bloqueou = antes.liberacao_status === 'LIBERADO' && liberacao === 'BLOQUEADO';

    // ---------------------------------------------------------------------
    // A trava da seção 7: "acesso ao produto só é liberado quando autorizado"
    // ---------------------------------------------------------------------
    // Vale na **transição** para `LIBERADO`, dentro da transação e com a
    // empresa já resolvida. Dentro da transação porque a leitura do estado da
    // implantação tem de ser a mesma que a gravação enxerga: conferir antes do
    // `BEGIN` deixaria a janela em que alguém reabre a implantação e a
    // liberação passa com uma conferência velha.
    //
    // Só na transição, e não a cada gravação de `LIBERADO`: corrigir o endereço
    // de uma empresa já liberada é trabalho rotineiro, e exigir que ela fosse
    // bloqueada primeiro transformaria a trava em obstáculo ao conserto. A
    // regressão da implantação derruba a liberação no mesmo instante, por outro
    // caminho — `revogarLiberacaoPorImplantacao`, chamada por
    // `mudarEstadoDaImplantacao` —, então "liberado" nunca fica de pé sobre uma
    // implantação que deixou de autorizar.
    const conferencia = liberou ? conferirEntradaEmProducao(db, ctx, orgId) : null;
    if (conferencia && !conferencia.autorizada) {
      return {
        ok: false,
        motivo: 'implantacao_pendente',
        detalhe: conferencia.motivo ?? MENSAGEM_RECUSA_ACESSO.implantacao_pendente,
      };
    }

    const dados: Record<string, Parametro> = { ...depois, atualizado_em: iso };
    if (liberou) {
      dados.liberado_em = iso;
      dados.liberado_por_user_id = ctx.userId;
      // A ficha passa a apontar para a implantação que autorizou a liberação:
      // é a resposta auditável à pergunta "com base em quê este acesso foi
      // aberto?", e o que dá sentido à coluna que a migração 100 deixou pronta.
      dados.implantacao_id = conferencia?.implantacaoId ?? null;
    }

    let id: string;
    if (atual) {
      id = atual.id;
      repo.atualizar(ENTIDADE_ACESSO, id, dados, orgId);
    } else {
      id = repo.inserir(ENTIDADE_ACESSO, { id: novoId('pac'), ...dados, criado_em: iso }, orgId);
    }

    const ids = registrarAlteracao(db, {
      ator,
      origem,
      organizationId: orgId,
      acao: ACAO_ACESSO.salvo,
      entidade: ENTIDADE_ACESSO,
      entidadeId: id,
      antes,
      depois,
      campos: COLUNAS_AUDITADAS,
    });

    const alterados = COLUNAS_AUDITADAS.filter(
      (coluna) => (antes[coluna] ?? null) !== (depois[coluna] ?? null),
    ).map((coluna) => ROTULO_COLUNA[coluna] ?? coluna);

    // `ids` e `alterados` contam a mesma coisa por dois caminhos; divergência
    // aqui seria trilha incompleta, e é melhor falhar do que gravar torto.
    if (ids.length !== alterados.length) {
      throw new Error('Trilha e alteração divergiram ao gravar o acesso ao produto.');
    }

    if (liberou || bloqueou) {
      registrarEvento(db, {
        ator,
        origem,
        organizationId: orgId,
        acao: liberou ? ACAO_ACESSO.liberado : ACAO_ACESSO.bloqueado,
        entidade: ENTIDADE_ACESSO,
        entidadeId: id,
        campo: 'liberacao_status',
        valorAnterior: antes.liberacao_status,
        valorNovo: liberacao,
      });
    }

    return { ok: true, alterados, liberou, bloqueou };
  });
}

/**
 * Derruba a liberação quando a implantação deixa de autorizar a produção.
 *
 * Chamada por `mudarEstadoDaImplantacao` **dentro da transação dela**, e não
 * por um processo à parte: se a implantação recua de `CONCLUIDA` e a liberação
 * continua de pé, a Central segue entregando os endereços de um ambiente que a
 * equipe acabou de declarar não pronto. As duas coisas mudam juntas ou não
 * mudam.
 *
 * A guarda é própria, e não emprestada de quem chama (D-250, D-252): bloquear
 * o acesso ao produto de um cliente e gravar trilha por isso é escrita de
 * verdade, e exige escopo `FLEX` e `infra.editar` aqui dentro. Exige também a
 * empresa, e a ausência dela não vira varredura em tabela inteira.
 *
 * Devolve `true` quando havia liberação para derrubar. O evento registrado é o
 * mesmo `acesso_produto.bloqueado` de um bloqueio manual, com `detalhe`
 * dizendo que a origem foi a implantação — o fato auditado é o mesmo, e quem lê
 * a trilha não deveria precisar conhecer dois verbos para ele.
 */
export function revogarLiberacaoPorImplantacao(
  db: Banco,
  ctx: Contexto,
  organizacaoId: string,
  motivo: string,
  { ator, origem }: ContextoDeEscritaAcesso,
  agora: Date = new Date(),
): boolean {
  exigirEscopo(ctx, 'FLEX');
  exigirPermissao(ctx, PERMISSAO_EDICAO_PRODUCAO);

  const orgId = (organizacaoId ?? '').trim();
  if (orgId === '') return false;

  const atual = db.one<{ id: string }>(
    `SELECT id FROM product_access
      WHERE organization_id = ? AND excluido_em IS NULL AND liberacao_status = 'LIBERADO'
      LIMIT 1`,
    [orgId],
  );
  if (!atual) return false;

  const iso = agora.toISOString();
  db.run(
    `UPDATE product_access SET liberacao_status = 'BLOQUEADO', atualizado_em = ?
      WHERE id = ? AND organization_id = ?`,
    [iso, atual.id, orgId],
  );

  registrarEvento(db, {
    ator,
    origem,
    organizationId: orgId,
    acao: ACAO_ACESSO.bloqueado,
    entidade: ENTIDADE_ACESSO,
    entidadeId: atual.id,
    campo: 'liberacao_status',
    valorAnterior: 'LIBERADO',
    valorNovo: 'BLOQUEADO',
    detalhe: { origem: 'implantacao', motivo },
  });

  return true;
}
