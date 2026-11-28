/**
 * O que a tela do contrato lê (tarefa 3.14c, seções 6.4 e 5.4).
 *
 * `conversao.ts` e `formalizacao.ts` já têm a regra inteira, com 46 testes. O
 * que falta para a tela é a leitura: o contrato, a versão com as **condições
 * herdadas**, os itens e os totais da versão de proposta que ela aponta, a
 * evidência do envio e do aceite, e o que ainda falta para formalizar.
 *
 * Três funções, como em `visao-proposta.ts`: uma que confirma o contrato e
 * devolve só a organização dona (para as escritas), a leitura inteira (para a
 * página), e a lista de quem pode aceitar pela empresa (para o formulário).
 *
 * ---------------------------------------------------------------------------
 * O preço não mora no contrato, e esta leitura não o copia
 * ---------------------------------------------------------------------------
 * D-224: `contrato_versoes` não tem coluna de valor. Os itens e os dois totais
 * saem da versão de proposta congelada que `proposta_versao_id` aponta — a
 * mesma fonte que o documento do contrato imprime. Duas cópias do mesmo valor
 * divergiriam no primeiro aditivo.
 */
import type { Banco } from '../db/driver.ts';
import type { Contexto } from '../tenant/contexto.ts';
import { escopoDeDados } from '../tenant/contexto.ts';
import { exigirEscopo, exigirTodas, pode } from '../auth/rbac.ts';
import { repositorio } from '../db/repositorio.ts';
import {
  itensDaVersao,
  propostaDaEquipe,
  totaisDeItens,
  type ItemMontado,
  type TotaisDaVersao,
  type VersaoBruta,
} from '../propostas/montagem.ts';
import {
  contratoDaEquipe,
  versaoAtualDoContrato,
  type ContratoBruto,
} from './formalizacao.ts';
import {
  aceitePendenteDoContrato,
  propostasParaAditivo,
  VERSOES_MAXIMAS_POR_CONTRATO,
  type AceitePendente,
  type PropostaParaAditivo,
} from './aditivo.ts';
import type { VersaoContratoBruta } from './documento-contrato.ts';
import { eStatusContrato, type StatusContrato } from '../dominio/contrato.ts';

export type { ItemMontado, TotaisDaVersao };

/**
 * Permissões desta leitura, as mesmas quatro da formalização menos a de editar.
 *
 * `preco.ler` entra por D-209: a tela mostra os itens e os dois totais do que a
 * empresa vai pagar, e `contrato.ler` sozinha deixaria o perfil que não vê
 * preço abrir uma tela cheia de valor.
 *
 * `proposta.ler` entra pelo mesmo motivo, e a ausência dela era defeito real
 * (bloqueante 1 da revisão da 3.14c): esta visão lê a versão de proposta, os
 * itens e os totais dela, e `itensDaVersao` **não tinha** guarda própria. Sem a
 * chave declarada aqui, a proteção dependia de `propostaDaEquipe` ser chamada —
 * o que só acontece quando o contrato tem `proposta_id`, coluna anulável. Com
 * `proposta_id` nulo, um perfil sem `proposta.ler` lia itens e dinheiro da
 * proposta; e, com ela preenchida, recebia uma exceção crua (500) em vez da
 * frase da tela. A tarefa 3.16 deu a `itensDaVersao` a guarda que faltava
 * (D-250), e esta declaração continua: é ela que transforma a recusa na frase
 * da tela em vez de um 500, e é amarra no código em vez de esperança de o
 * catálogo continuar como está.
 */
const PERMISSOES_LER = ['contrato.ler', 'preco.ler', 'proposta.ler'] as const;

/**
 * O contrato e a empresa dona dele, para as escritas.
 *
 * **Esta consulta não filtra por organização, e é deliberado** — ela é o passo
 * que *descobre* a organização. A tela abre por `/admin/contratos/<id>`, sem
 * empresa na URL, e pedir a empresa no formulário criaria exatamente o campo
 * que D-100 proíbe. A conferência de alcance acontece logo depois, em
 * `escopoDeDados`, com o valor lido daqui; e `exigirEscopo(ctx, 'FLEX')` já
 * barrou toda sessão de Central antes da consulta. Mesmo desenho e mesma
 * justificativa de `propostaEOrganizacao`.
 */
export function contratoEOrganizacao(
  db: Banco,
  ctx: Contexto,
  contratoId: string,
): { id: string; organizationId: string; status: StatusContrato } | null {
  exigirEscopo(ctx, 'FLEX');
  exigirTodas(ctx, PERMISSOES_LER);
  if (typeof contratoId !== 'string' || contratoId === '') return null;
  const linha = db.one<{ id: string; organization_id: string; status: string }>(
    'SELECT id, organization_id, status FROM contratos WHERE id = ? AND excluido_em IS NULL',
    [contratoId],
  );
  if (!linha) return null;
  // Status fora do catálogo levanta em vez de ser normalizado, mesmo critério
  // de `propostaEOrganizacao`: quem chama está a um passo de escrever, e
  // escrever sobre linha que o domínio não entende é como dado corrompido se
  // espalha.
  if (!eStatusContrato(linha.status)) {
    throw new Error(`Status de contrato desconhecido no banco: ${String(linha.status)}`);
  }
  return { id: linha.id, organizationId: linha.organization_id, status: linha.status };
}

/** A evidência do aceite da versão atual, quando já houve um. */
export type AceiteDaVersao = {
  id: string;
  usuarioNome: string;
  usuarioEmail: string;
  aceitoEm: string;
  declaracao: string;
  origem: string;
  registradoPorNome: string | null;
  documentoSha256: string;
};

/**
 * O que ainda falta para o contrato poder ser apresentado.
 *
 * Estado da formalização, não validação de entrada: a tela lista, e
 * `enviarContrato` recusa com o motivo correspondente. `sem_itens` é a única
 * que vem da proposta de origem — e é defesa em profundidade, porque versão de
 * proposta não congela sem item.
 */
export type PendenciaDoContrato = 'versao_ja_congelada' | 'sem_itens' | 'proposta_ausente';

export type VisaoContrato = {
  contrato: ContratoBruto & { status: StatusContrato };
  /** `null` só em contrato sem versão, que a conversão não produz. */
  versao: VersaoContratoBruta | null;
  /** A empresa dona. O nome que a tela mostra, e o id para o link da ficha. */
  empresa: { id: string; nome: string; status: string };
  /**
   * A proposta de origem e a versão dela de onde as condições vieram. É o
   * caminho de volta, e é o que prova que nada foi redigitado.
   */
  proposta: {
    id: string;
    codigo: string;
    leadId: string | null;
    versaoNumero: number | null;
  } | null;
  /** Os itens da versão de proposta apontada. Vazio quando ela não existe. */
  itens: ItemMontado[];
  totais: TotaisDaVersao;
  responsavel: { id: string; nome: string } | null;
  autor: { id: string; nome: string } | null;
  aceite: AceiteDaVersao | null;
  pendencias: PendenciaDoContrato[];
  /**
   * O histórico de versões, da atual para a original (tarefa 4.11, seção 5.4:
   * "mantendo histórico"). Corta em `VERSOES_MAXIMAS_POR_CONTRATO`, que é
   * também o teto do que o contrato pode ter.
   */
  versoes: VersaoNoHistorico[];
  /**
   * A versão atual foi apresentada e espera aceite obrigatório. Com isto
   * verdadeiro, a etapa contratual está bloqueada: não se abre outra versão, e o
   * contrato não conta como formalizado (seção 5.4, último item).
   */
  aceitePendente: AceitePendente | null;
  /** Propostas aceitas que podem originar um aditivo. Vazio sem `contrato.editar`. */
  propostasParaAditivo: PropostaParaAditivo[];
};

/** Uma versão na linha do tempo da tela do Painel. */
export type VersaoNoHistorico = {
  id: string;
  numero: number;
  atual: boolean;
  tipo: string;
  alteracaoResumo: string | null;
  exigeAceite: boolean;
  congeladaEm: string | null;
  enviadaEm: string | null;
  enviadaPorNome: string | null;
  aceitoEm: string | null;
  aceitoPorNome: string | null;
};

/**
 * A leitura inteira da tela. `null` quando o contrato não existe, foi excluído
 * ou o id é lixo — a tela responde a mesma coisa nos três casos, porque
 * distinguir "não existe" de "existe e você não devia saber" é o que vaza quais
 * ids existem (D-104).
 */
export function visaoDoContrato(db: Banco, ctx: Contexto, contratoId: string): VisaoContrato | null {
  const alvo = contratoEOrganizacao(db, ctx, contratoId);
  if (!alvo) return null;
  const orgId = escopoDeDados(ctx, alvo.organizationId);

  const contrato = contratoDaEquipe(db, ctx, alvo.id, orgId);
  // `null` depois de `contratoEOrganizacao` ter achado a linha só aconteceria
  // com o contrato sendo excluído entre as duas consultas. A tela responde 404,
  // que é o certo: ele foi excluído.
  if (!contrato) return null;
  const versao = versaoAtualDoContrato(db, ctx, alvo.id, orgId);

  const empresa = db.one<{ id: string; nome: string; status: string }>(
    `SELECT id, COALESCE(NULLIF(nome_fantasia, ''), razao_social) AS nome, status
       FROM organizations WHERE id = ? AND excluido_em IS NULL`,
    [orgId],
  );

  const proposta = contrato.proposta_id
    ? propostaDaEquipe(db, ctx, contrato.proposta_id, orgId)
    : null;

  const repo = repositorio(db, ctx);
  const propostaVersao = versao
    ? repo.um<VersaoBruta>('proposta_versoes', versao.proposta_versao_id, { organizacao: orgId })
    : null;
  const itens = propostaVersao ? itensDaVersao(db, ctx, propostaVersao.id, orgId) : [];

  const pendencias: PendenciaDoContrato[] = [];
  // Congelada **e ainda não apresentada**: o instrumento já apresentado não tem
  // o que resolver, e listar o fato cumprido obrigava a tela a filtrá-lo de
  // volta (achado 10 da revisão).
  if (versao?.congelada_em && !versao.enviada_em) pendencias.push('versao_ja_congelada');
  if (!propostaVersao) pendencias.push('proposta_ausente');
  else if (itens.length === 0) pendencias.push('sem_itens');

  return {
    // Cópia com espalhamento em tudo o que atravessa para componente de
    // cliente: linha de `node:sqlite` tem protótipo `null`, e o Next recusa a
    // página inteira com "Only plain objects can be passed to Client
    // Components" — defeito que não aparece em teste nenhum, só no navegador
    // (D-111 e a terceira aparição dele, na visão da proposta).
    contrato: { ...contrato, status: alvo.status },
    // **A chave do objeto no armazenamento privado não sai daqui.** Esta visão
    // atravessa para componente de cliente, e caminho interno de armazenamento
    // privado na carga da página é superfície que a seção 8 não pede — nenhuma
    // tela precisa dele, e quem escreve relê a versão do banco (achado 5 da
    // revisão). O `sha256` fica: ele é a evidência que a tela mostra.
    versao: versao ? { ...versao, documento_storage_chave: null, documento_storage_adaptador: null } : null,
    empresa: empresa
      ? { id: empresa.id, nome: empresa.nome, status: empresa.status }
      : // Empresa excluída com contrato vivo: a tela mostra o que sabe em vez
        // de 404, porque o contrato existe e o que ele diz importa.
        { id: orgId, nome: 'Empresa excluída', status: 'EXCLUIDA' },
    proposta: proposta
      ? {
          id: proposta.id,
          codigo: proposta.codigo,
          leadId: proposta.lead_id,
          versaoNumero: propostaVersao?.numero ?? null,
        }
      : null,
    itens,
    totais: totaisDeItens(itens),
    responsavel: pessoa(db, contrato.responsavel_user_id),
    autor: pessoa(db, contrato.criado_por_user_id),
    aceite: versao ? aceiteDaVersao(db, orgId, versao.id) : null,
    pendencias,
    versoes: historicoDeVersoes(db, orgId, alvo.id),
    aceitePendente: aceitePendenteDoContrato(db, ctx, alvo.id, orgId),
    // A lista de origens só é lida por quem pode abrir aditivo: para quem lê a
    // tela em modo leitura ela seria uma lista de propostas que a pessoa não vai
    // usar, e a consulta não precisa acontecer.
    propostasParaAditivo: pode(ctx, 'contrato.editar')
      ? propostasParaAditivo(db, ctx, orgId)
      : [],
  };
}

/**
 * As versões do contrato, da atual para a original, com o aceite de cada uma
 * (tarefa 4.11, seção 5.4: "mantendo histórico").
 *
 * A organização entra no `WHERE` das três tabelas, como em toda leitura desta
 * superfície: repetir o filtro no `JOIN` é o que torna a consulta verdadeira por
 * si, sem depender das chaves compostas do esquema.
 */
function historicoDeVersoes(db: Banco, orgId: string, contratoId: string): VersaoNoHistorico[] {
  type Linha = {
    id: string;
    numero: number;
    atual: number;
    tipo: string;
    alteracao_resumo: string | null;
    exige_aceite: number;
    congelada_em: string | null;
    enviada_em: string | null;
    enviada_por_nome: string | null;
    aceito_em: string | null;
    aceito_por_nome: string | null;
  };
  const linhas = db.query<Linha>(
    `SELECT v.id, v.numero, v.atual, v.tipo, v.alteracao_resumo, v.exige_aceite,
            v.congelada_em, v.enviada_em, v.enviada_por_nome,
            (SELECT MIN(a.aceito_em) FROM aceites a
              WHERE a.versao_id = v.id AND a.organization_id = ?) AS aceito_em,
            (SELECT a.usuario_nome FROM aceites a
              WHERE a.versao_id = v.id AND a.organization_id = ?
              ORDER BY a.aceito_em ASC, a.id ASC LIMIT 1) AS aceito_por_nome
       FROM contrato_versoes v
      WHERE v.contrato_id = ? AND v.organization_id = ?
      ORDER BY v.numero DESC
      LIMIT ?`,
    [orgId, orgId, contratoId, orgId, VERSOES_MAXIMAS_POR_CONTRATO],
  );
  return linhas.map((linha) => ({
    id: linha.id,
    numero: linha.numero,
    atual: linha.atual === 1,
    tipo: linha.tipo,
    alteracaoResumo: linha.alteracao_resumo,
    exigeAceite: linha.exige_aceite === 1,
    congeladaEm: linha.congelada_em,
    enviadaEm: linha.enviada_em,
    enviadaPorNome: linha.enviada_por_nome,
    aceitoEm: linha.aceito_em,
    aceitoPorNome: linha.aceito_por_nome,
  }));
}

function pessoa(db: Banco, userId: string | null): { id: string; nome: string } | null {
  if (!userId) return null;
  // `escopo = 'FLEX'` no `WHERE`: as duas colunas que chegam aqui
  // (`responsavel_user_id` e `criado_por_user_id`) só são escritas pela
  // conversão, que valida `eUsuarioDaFlex` — mas esta é a única leitura de
  // pessoa desta superfície, e ela ganha a sua própria amarra em vez de confiar
  // em quem escreve (achado 9 da revisão).
  const linha = db.one<{ id: string; nome: string }>(
    "SELECT id, nome FROM users WHERE id = ? AND escopo = 'FLEX'",
    [userId],
  );
  // Usuário apagado do banco com contrato apontando para ele: a tela diz o que
  // sabe. Esconder a linha faria o contrato parecer sem responsável.
  return linha ? { id: linha.id, nome: linha.nome } : { id: userId, nome: 'Usuário removido' };
}

/**
 * O aceite da versão atual, se houver.
 *
 * Com a organização no `WHERE`, como toda leitura desta superfície: o aceite é
 * evidência de uma empresa só, e `aceites` tem `UNIQUE (id, organization_id)`
 * justamente para que o filtro seja sempre possível.
 */
function aceiteDaVersao(db: Banco, orgId: string, versaoId: string): AceiteDaVersao | null {
  const linha = db.one<{
    id: string;
    usuario_nome: string;
    usuario_email: string;
    aceito_em: string;
    declaracao: string;
    origem: string;
    registrado_por_nome: string | null;
    documento_sha256: string;
  }>(
    `SELECT id, usuario_nome, usuario_email, aceito_em, declaracao, origem,
            registrado_por_nome, documento_sha256
       FROM aceites WHERE versao_id = ? AND organization_id = ?
      ORDER BY aceito_em DESC LIMIT 1`,
    [versaoId, orgId],
  );
  if (!linha) return null;
  return {
    id: linha.id,
    usuarioNome: linha.usuario_nome,
    usuarioEmail: linha.usuario_email,
    aceitoEm: linha.aceito_em,
    declaracao: linha.declaracao,
    origem: linha.origem,
    registradoPorNome: linha.registrado_por_nome,
    documentoSha256: linha.documento_sha256,
  };
}

/**
 * Quem pode aceitar pela empresa: as duas condições que
 * `registrarAceitePeloPainel` cobra, lidas de uma vez para o `select`.
 *
 * Vínculo ativo **e** `contrato.aceitar` (hoje só `rol_cli_legal`, o
 * representante legal). Oferecer na lista quem não tem o poder seria convidar a
 * pessoa a escolher uma opção que o servidor recusa — e a recusa certa existe,
 * com motivo próprio, para o caso de o vínculo mudar entre a leitura e o
 * registro.
 */
export function aceitantesPossiveis(
  db: Banco,
  ctx: Contexto,
  organizacao: string,
): { id: string; nome: string; email: string }[] {
  exigirEscopo(ctx, 'FLEX');
  exigirTodas(ctx, ['contrato.ler']);
  const orgId = escopoDeDados(ctx, organizacao);
  const linhas = db.query<{ id: string; nome: string; email: string }>(
    `SELECT DISTINCT u.id, u.nome, u.email
       FROM users u
       JOIN memberships m ON m.user_id = u.id
       JOIN role_permissions rp ON rp.role_id = m.role_id
       JOIN permissions p ON p.id = rp.permission_id
      WHERE u.escopo = 'CLIENTE' AND u.ativo = 1 AND u.excluido_em IS NULL
        AND m.organization_id = ? AND m.revogado_em IS NULL
        AND p.chave = 'contrato.aceitar'
      ORDER BY u.nome`,
    [orgId],
  );
  // `.map` e não a linha crua: isto atravessa para componente de cliente.
  return linhas.map((l) => ({ id: l.id, nome: l.nome, email: l.email }));
}
