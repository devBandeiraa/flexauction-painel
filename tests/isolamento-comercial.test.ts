/**
 * Isolamento entre empresas na superfície comercial (tarefa 3.16, seção 8).
 *
 * `tests/isolamento.test.ts` prova o **mecanismo** (a organização vem da
 * sessão, o repositório recusa consulta sem filtro) e
 * `tests/isolamento-cadastro.test.ts` prova as entidades da fase 2. Este
 * arquivo faz o mesmo pelas entidades da **fase 3**: lead na mão da equipe,
 * ficha, interação, atribuição, origem, etapa do funil, análise documental,
 * proposta, versão, item, contrato, versão de contrato e aceite.
 *
 * O recorte aqui é diferente do da fase 2, e é o que a seção 6.6 desenha: o
 * Painel é operado pela **Flex**, que atravessa organizações por ofício. Por
 * isso a organização é *parâmetro* das portas, e não valor fixo da sessão — e
 * por isso o ataque desta superfície tem três formas, uma por bloco:
 *
 *  1. **sessão de Central não entra.** Um usuário de empresa que chegue a
 *     `/admin/...` tem de ser recusado mesmo pedindo o **próprio** dado. Quem
 *     recusa é uma de duas coisas, e as duas contam: `exigirEscopo(ctx,
 *     'FLEX')`, onde a porta o declara, e a **área** da permissão no catálogo,
 *     conferida por `areaAtendeEscopo` (`lib/auth/rbac.ts`) — é ela que barra a
 *     maioria das portas de `montagem.ts`, `gestao-lead.ts` e `interacoes.ts`,
 *     que não chamam `exigirEscopo`. Permissão de área `AMBAS`
 *     (`documento.ler`) não pode servir de porta dos fundos (D-242);
 *  2. **id de uma empresa com a organização de outra.** O operador da Flex
 *     manda o par (id, organização) e a porta tem de conferir que o alvo é
 *     daquela empresa. O par cruzado sai "inexistente", e a recusa não produz
 *     efeito nenhum no dado da outra empresa;
 *  3. **a recusa não revela a existência.** Id de outra empresa e id inventado
 *     recebem a mesma resposta. Diferença entre as duas transforma a lista de
 *     ids num oráculo que diz quais empresas existem.
 *
 * E um quarto, que não é ataque e sim **controle**: as mesmas portas, com o par
 * certo, alcançam o alvo. Sem ele, o arquivo passaria inteiro com todas as
 * funções quebradas devolvendo `null`.
 *
 * As portas de escrita do controle rodam cada uma sobre uma **massa nova**: a
 * primeira que gravasse mudaria o estado que a seguinte lê, e a prova viraria
 * uma sequência de regra de negócio em vez de uma afirmação de alcance. E o
 * controle cobra `ok: true`, não "diferente do vazio": recusa de regra de
 * negócio satisfazia a segunda forma, e para quatro portas o controle passava
 * sem provar nada (achado 3 da revisão). Porta cujo estado natural da massa não
 * permite a escrita traz o seu `preparar`, que leva a massa ao estado que ela
 * consome.
 *
 * **A camada acima não está aqui, e por quê.** As Server Actions e as rotas de
 * `app/admin/**` derivam a organização do servidor (`organizacaoDoLead`,
 * `propostaEOrganizacao`, `contratoEOrganizacao`), nunca do `FormData` (D-100).
 * Quem prova isso com sessão e CSRF de verdade é `tests/e2e/borda-e-acoes.ts` e
 * os e2e de cada tela — inclusive o caso que planta um campo escondido de
 * organização no corpo. Repetir aqui seria cobrir duas vezes a mesma emenda.
 */
import { test, describe, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { cenarioDuasEmpresas, ctxComPapel, T0, type Cenario } from './ajuda/cenario.ts';
import { definirEscritor } from '../lib/log.ts';
import { EscopoIncorretoError, PermissaoNegadaError } from '../lib/auth/rbac.ts';
import { criarSessao } from '../lib/auth/sessao.ts';
import { AcessoCruzadoError, contextoDaSessao, type Contexto } from '../lib/tenant/contexto.ts';
import type { Ator, Origem } from '../lib/auditoria.ts';

import { criarArmazenamentoLocal } from '../lib/integracoes/armazenamento/local.ts';
import { criarAntivirusDev } from '../lib/integracoes/antivirus/index.ts';

import { fichaDoInteressado, organizacaoDoLead } from '../lib/crm/ficha-interessado.ts';
import { contagemPorRecorte, filtroDaUrl, listarInteressados } from '../lib/crm/interessados.ts';
import { funilDoCrm, moverEtapa, definirPrevisaoFechamento } from '../lib/crm/funil.ts';
import {
  atribuicaoAberta,
  atribuirResponsavel,
  classificarLead,
  historicoDeAtribuicoes,
  leadDaEquipe,
  origemDoLead,
  registrarOrigem,
} from '../lib/crm/gestao-lead.ts';
import {
  atualizarStatusTarefa,
  excluirInteracao,
  historicoDoLead,
  registrarInteracao,
  resumoDeInteracoes,
} from '../lib/crm/interacoes.ts';

import { carteiraDeClientes, filtroDaCarteira } from '../lib/clientes/carteira.ts';
import { fichaDoCliente, organizacaoDaFicha } from '../lib/clientes/ficha-cliente.ts';
import {
  clienteDaEquipe,
  historicoDeStatus,
  mudarStatusCliente,
  promoverLeadACliente,
} from '../lib/clientes/gestao-cliente.ts';
import { revelarCpfDoRepresentante } from '../lib/clientes/cpf-representante.ts';

import { enviarDocumento } from '../lib/documentos/upload.ts';
import { visaoDaAnalise } from '../lib/documentos/visao-analise.ts';
import { analisarDocumento } from '../lib/documentos/analise.ts';

import {
  adicionarItem,
  atualizarItem,
  atualizarProposta,
  criarProposta,
  definirCondicoes,
  itensDaVersao,
  montagemDaProposta,
  propostaDaEquipe,
  removerItem,
  versaoAtual,
} from '../lib/propostas/montagem.ts';
import {
  abrirVersaoNova,
  enviarProposta,
  registrarDecisaoDaProposta,
} from '../lib/propostas/ciclo.ts';
import {
  propostaEOrganizacao,
  propostasDoLead,
  visaoDaProposta,
} from '../lib/propostas/visao-proposta.ts';
import { contratoDaProposta, converterPropostaEmContrato } from '../lib/contratos/conversao.ts';
import {
  aceitantesPossiveis,
  contratoEOrganizacao,
  visaoDoContrato,
} from '../lib/contratos/visao-contrato.ts';
import {
  contratoDaEquipe,
  enviarContrato,
  registrarAceitePeloPainel,
  versaoAtualDoContrato,
} from '../lib/contratos/formalizacao.ts';

definirEscritor(() => {});

const DEPOIS = new Date('2026-11-26T15:00:00.000Z');
const MAIS_TARDE = new Date('2026-11-27T10:00:00.000Z');
/** CPF válido pelo dígito verificador: a ficha o exige para gravar. */
const CPF = '52998224725';
/** Previsão sempre à frente de `DEPOIS`, senão a recusa vem da data. */
const PREVISAO = '2026-12-20';

/**
 * Ids que não existem em empresa nenhuma, para comparar a resposta da recusa.
 * Um por família, porque o id carrega o prefixo do que ele nomeia.
 */
const INVENTADO = {
  lead: 'led_00000000000000000000000000000000',
  interacao: 'int_00000000000000000000000000000000',
  proposta: 'prp_00000000000000000000000000000000',
  versao: 'prv_00000000000000000000000000000000',
  item: 'pri_00000000000000000000000000000000',
  contrato: 'ctr_00000000000000000000000000000000',
  versaoDocumento: 'dcv_00000000000000000000000000000000',
  usuario: 'usr_00000000000000000000000000000000',
};

const armazenamento = criarArmazenamentoLocal({
  raiz: mkdtempSync(join(tmpdir(), 'flex-isolamento-comercial-')),
});

type ContextoDeEscrita = {
  ator: Ator;
  origem: Origem;
  agora: Date;
  armazenamento: typeof armazenamento;
};

let cenario: Cenario;
/** Contexto de escrita da Flex: o ator tem de ser o usuário da sessão. */
let escrita: ContextoDeEscrita;
const em = (quando: Date): ContextoDeEscrita => ({ ...escrita, agora: quando });

/** Tudo o que a superfície comercial de uma empresa tem, por id. */
type Massa = {
  orgId: string;
  leadId: string;
  interacaoId: string;
  propostaEmMontagemId: string;
  versaoEmMontagemId: string;
  itemId: string;
  propostaAceitaId: string;
  contratoId: string;
  /** Usuário da empresa com `contrato.aceitar` (perfil de representante legal). */
  aceitanteUserId: string;
  /** Versão de documento enviada pela empresa, de tipo não sensível. */
  versaoDocumentoId: string;
};

let alfa: Massa;
let beta: Massa;
let sequencia = 0;
/** O número de sequência com que a massa da Beta nasceu, para os rótulos. */
let sequenciaDaBeta = 0;

/** Condições completas de uma proposta, iguais para toda massa. */
function condicoesDe(organizacao: string, propostaId: string) {
  return {
    organizacao,
    propostaId,
    prazoMeses: 24,
    fidelidadeMeses: 12,
    periodicidade: 'MENSAL' as const,
    diaVencimento: 10,
    condicoesPagamento: 'Boleto, com 5 dias úteis de carência.',
    indiceReajuste: 'IPCA',
    reajustePeriodicidadeMeses: 12,
    escopo: 'Plataforma de leilões judiciais, com dois ambientes.',
    observacoes: null,
    validaAte: '2026-12-31',
  };
}

/** Sessão de Central de uma empresa, para o envio do documento pela própria. */
function sessaoDaEmpresa(organizacao: string, userId: string): Contexto {
  const { sessao } = criarSessao(
    cenario.db,
    { userId, escopo: 'CLIENTE', organizationId: organizacao },
    T0,
  );
  return contextoDaSessao(cenario.db, sessao);
}

/**
 * Monta a superfície comercial completa de uma empresa.
 *
 * A empresa nasce aqui quando ainda não existe: o bloco de controle precisa de
 * uma massa nova por porta de escrita, e cada uma traz a sua própria empresa.
 */
async function massaDeEmpresa(orgId?: string): Promise<Massa> {
  const db = cenario.db;
  const n = ++sequencia;
  const iso = T0.toISOString();
  const organizacao = orgId ?? `org_iso_${n}`;

  db.run(
    `INSERT INTO organizations (id, razao_social, criado_em, atualizado_em)
     SELECT ?, ?, ?, ? WHERE NOT EXISTS (SELECT 1 FROM organizations WHERE id = ?)`,
    [organizacao, `Empresa ${organizacao}`, iso, iso, organizacao],
  );

  // Representante legal da empresa: no catálogo de `001_base.sql` é o único
  // perfil com `contrato.aceitar`, e sem ele o aceite não teria alvo legítimo.
  const aceitanteUserId = `usr_legal_${n}`;
  db.run(
    `INSERT INTO users (id, escopo, nome, email, senha_hash, criado_em, atualizado_em)
     VALUES (?, 'CLIENTE', ?, ?, 'h', ?, ?)`,
    [aceitanteUserId, `Representante ${n}`, `legal${n}@empresa.test`, iso, iso],
  );
  db.run(
    `INSERT INTO memberships (id, user_id, organization_id, role_id, principal, criado_em, atualizado_em)
     VALUES (?, ?, ?, 'rol_cli_legal', 1, ?, ?)`,
    [`mem_legal_${n}`, aceitanteUserId, organizacao, iso, iso],
  );

  // E um administrador da empresa: `documento.enviar` é de `rol_cli_admin` e
  // de `rol_cli_financeiro`, não do representante legal (001_base.sql).
  const remetenteUserId = `usr_admin_${n}`;
  db.run(
    `INSERT INTO users (id, escopo, nome, email, senha_hash, criado_em, atualizado_em)
     VALUES (?, 'CLIENTE', ?, ?, 'h', ?, ?)`,
    [remetenteUserId, `Administrador ${n}`, `admin${n}@empresa.test`, iso, iso],
  );
  db.run(
    `INSERT INTO memberships (id, user_id, organization_id, role_id, principal, criado_em, atualizado_em)
     VALUES (?, ?, ?, 'rol_cli_admin', 0, ?, ?)`,
    [`mem_admin_${n}`, remetenteUserId, organizacao, iso, iso],
  );

  const leadId = `led_iso_${n}`;
  db.run(
    `INSERT INTO leads (id, organization_id, protocolo, status, status_em, enviado_em,
                        razao_social, cnpj, representante_nome, representante_cpf,
                        criado_em, atualizado_em)
     VALUES (?, ?, ?, 'NEGOCIACAO', ?, ?, ?, ?, 'Ana Pereira', ?, ?, ?)`,
    [
      leadId,
      organizacao,
      `FX-2026-${String(9000 + n)}`,
      iso,
      iso,
      `Empresa ${organizacao} Ltda`,
      String(10000000000000 + n),
      CPF,
      iso,
      iso,
    ],
  );

  const tarefa = registrarInteracao(
    db,
    cenario.ctxFlex,
    {
      organizacao,
      leadId,
      tipo: 'TAREFA',
      assunto: 'Retornar a ligação',
      descricao: 'Confirmar a data da reunião.',
    },
    em(T0),
  );
  assert.equal(tarefa.ok, true, JSON.stringify(tarefa));
  if (!tarefa.ok) throw new Error('inalcançável');

  // Responsável comercial atribuído: sem ele `historicoDeAtribuicoes` sairia
  // vazia **também** com a organização certa, e o controle não distinguiria
  // "recortou" de "não achou nada".
  assert.equal(
    atribuirResponsavel(
      db,
      cenario.ctxFlex,
      { organizacao, leadId, responsavelUserId: cenario.ctxFlex.userId },
      em(T0),
    ).ok,
    true,
  );

  // Origem registrada: é o que `origemDoLead` tem para devolver, e sem ela o
  // teste da guarda dessa função não distinguiria "recortou" de "não há nada".
  assert.equal(
    registrarOrigem(
      db,
      cenario.ctxFlex,
      { organizacao, leadId, canal: 'INDICACAO', indicadoPor: `Parceiro ${n}` },
      em(T0),
    ).ok,
    true,
  );

  // Documento enviado pela **própria** empresa, de tipo não sensível: é o alvo
  // de `analisarDocumento` e o que a análise documental mostra na ficha.
  const dossie = await enviarDocumento(
    db,
    sessaoDaEmpresa(organizacao, remetenteUserId),
    {
      chaveTipo: 'CARTAO_CNPJ',
      arquivo: {
        nomeOriginal: 'cartao-cnpj.pdf',
        tipoMime: 'application/pdf',
        conteudo: new TextEncoder().encode('%PDF-1.7\ncadastral\n%%EOF\n'),
      },
    },
    {
      ...escrita,
      origem: { area: 'CENTRAL', ip: '198.51.100.7', userAgent: 'teste' },
      agora: T0,
      antivirus: criarAntivirusDev(),
    },
  );
  assert.equal(dossie.ok, true, JSON.stringify(dossie));
  if (!dossie.ok) throw new Error('inalcançável');

  const emMontagem = criarProposta(
    db,
    cenario.ctxFlex,
    { organizacao, titulo: `Proposta em montagem ${n}`, leadId },
    em(T0),
  );
  assert.equal(emMontagem.ok, true, JSON.stringify(emMontagem));
  if (!emMontagem.ok) throw new Error('inalcançável');

  assert.equal(
    definirCondicoes(db, cenario.ctxFlex, condicoesDe(organizacao, emMontagem.propostaId), em(T0)).ok,
    true,
  );
  assert.equal(
    adicionarItem(
      db,
      cenario.ctxFlex,
      {
        organizacao,
        propostaId: emMontagem.propostaId,
        categoria: 'MENSALIDADE',
        recorrencia: 'MENSAL',
        descricao: 'Mensalidade da plataforma',
        valorUnitarioCentavos: 250_000,
      },
      em(T0),
    ).ok,
    true,
  );

  const versaoDaMontagem = versaoAtual(db, cenario.ctxFlex, emMontagem.propostaId, organizacao);
  assert.ok(versaoDaMontagem, 'a proposta em montagem precisa de versão atual');
  const linhaDoItem = itensDaVersao(db, cenario.ctxFlex, versaoDaMontagem.id, organizacao)[0];
  assert.ok(linhaDoItem, 'a versão em montagem precisa de um item');

  // Segunda proposta, esta levada até o aceite, para o contrato ter origem.
  const paraAceitar = criarProposta(
    db,
    cenario.ctxFlex,
    { organizacao, titulo: `Proposta aceita ${n}`, leadId },
    em(T0),
  );
  assert.equal(paraAceitar.ok, true, JSON.stringify(paraAceitar));
  if (!paraAceitar.ok) throw new Error('inalcançável');

  assert.equal(
    definirCondicoes(db, cenario.ctxFlex, condicoesDe(organizacao, paraAceitar.propostaId), em(T0)).ok,
    true,
  );
  assert.equal(
    adicionarItem(
      db,
      cenario.ctxFlex,
      {
        organizacao,
        propostaId: paraAceitar.propostaId,
        categoria: 'MENSALIDADE',
        recorrencia: 'MENSAL',
        descricao: 'Mensalidade da plataforma',
        valorUnitarioCentavos: 250_000,
      },
      em(T0),
    ).ok,
    true,
  );

  const envio = await enviarProposta(
    db,
    cenario.ctxFlex,
    { organizacao, propostaId: paraAceitar.propostaId },
    em(DEPOIS),
  );
  assert.equal(envio.ok, true, JSON.stringify(envio));
  const decisao = registrarDecisaoDaProposta(
    db,
    cenario.ctxFlex,
    { organizacao, propostaId: paraAceitar.propostaId, decisao: 'ACEITA' },
    em(MAIS_TARDE),
  );
  assert.equal(decisao.ok, true, JSON.stringify(decisao));

  const contrato = converterPropostaEmContrato(
    db,
    cenario.ctxFlex,
    { organizacao, propostaId: paraAceitar.propostaId },
    em(MAIS_TARDE),
  );
  assert.equal(contrato.ok, true, JSON.stringify(contrato));
  if (!contrato.ok) throw new Error('inalcançável');

  // Apresentado: é o estado em que o contrato aguarda aceite, e o único em que
  // `registrarAceitePeloPainel` tem o que fazer.
  const apresentado = await enviarContrato(
    db,
    cenario.ctxFlex,
    { organizacao, contratoId: contrato.contratoId },
    em(MAIS_TARDE),
  );
  assert.equal(apresentado.ok, true, JSON.stringify(apresentado));

  return {
    orgId: organizacao,
    leadId,
    interacaoId: tarefa.interacaoId,
    propostaEmMontagemId: emMontagem.propostaId,
    versaoEmMontagemId: versaoDaMontagem.id,
    itemId: linhaDoItem.id,
    propostaAceitaId: paraAceitar.propostaId,
    contratoId: contrato.contratoId,
    aceitanteUserId,
    versaoDocumentoId: dossie.versaoId,
  };
}

before(async () => {
  cenario = cenarioDuasEmpresas();
  const usuarioDaFlex = cenario.db.one<{ nome: string; email: string }>(
    'SELECT nome, email FROM users WHERE id = ?',
    [cenario.ctxFlex.userId],
  );
  assert.ok(usuarioDaFlex, 'o cenário precisa do usuário da Flex');
  escrita = {
    ator: {
      tipo: 'USUARIO',
      userId: cenario.ctxFlex.userId,
      nome: usuarioDaFlex.nome,
      email: usuarioDaFlex.email,
    },
    origem: { area: 'PAINEL', ip: '203.0.113.7', userAgent: 'teste' },
    agora: DEPOIS,
    armazenamento,
  };

  alfa = await massaDeEmpresa(cenario.orgA);
  beta = await massaDeEmpresa(cenario.orgB);
  sequenciaDaBeta = sequencia;
});

after(() => {
  armazenamento.limpar();
  cenario.db.close();
});

// ---------------------------------------------------------------------------
// Bloco 1 — nenhuma sessão de Central entra na superfície comercial
// ---------------------------------------------------------------------------

/** As portas do Painel, chamadas com o dado de uma empresa. */
function portasDoPainel(ctx: Contexto, alvo: Massa): Array<[string, () => unknown]> {
  const db = cenario.db;
  return [
    ['listarInteressados', () => listarInteressados(db, ctx, filtroDaUrl())],
    ['contagemPorRecorte', () => contagemPorRecorte(db, ctx, filtroDaUrl())],
    ['fichaDoInteressado', () => fichaDoInteressado(db, ctx, alvo.leadId)],
    ['organizacaoDoLead', () => organizacaoDoLead(db, ctx, alvo.leadId)],
    ['funilDoCrm', () => funilDoCrm(db, ctx, DEPOIS)],
    ['historicoDoLead', () => historicoDoLead(db, ctx, alvo.leadId, alvo.orgId)],
    ['resumoDeInteracoes', () => resumoDeInteracoes(db, ctx, alvo.leadId, alvo.orgId)],
    ['historicoDeAtribuicoes', () => historicoDeAtribuicoes(db, ctx, alvo.leadId, alvo.orgId)],
    ['visaoDaAnalise', () => visaoDaAnalise(db, ctx, alvo.leadId, alvo.orgId)],
    [
      'classificarLead',
      () =>
        classificarLead(
          db,
          ctx,
          { organizacao: alvo.orgId, leadId: alvo.leadId, classificacao: 'QUENTE' },
          em(DEPOIS),
        ),
    ],
    [
      'atribuirResponsavel',
      () =>
        atribuirResponsavel(
          db,
          ctx,
          { organizacao: alvo.orgId, leadId: alvo.leadId, responsavelUserId: null },
          em(DEPOIS),
        ),
    ],
    [
      'registrarOrigem',
      () =>
        registrarOrigem(
          db,
          ctx,
          { organizacao: alvo.orgId, leadId: alvo.leadId, canal: 'INDICACAO' },
          em(DEPOIS),
        ),
    ],
    [
      'registrarInteracao',
      () =>
        registrarInteracao(
          db,
          ctx,
          {
            organizacao: alvo.orgId,
            leadId: alvo.leadId,
            tipo: 'NOTA',
            assunto: 'Nota',
            descricao: 'Texto.',
          },
          em(DEPOIS),
        ),
    ],
    [
      'moverEtapa',
      () =>
        moverEtapa(
          db,
          ctx,
          { organizacao: alvo.orgId, leadId: alvo.leadId, para: 'NEGOCIACAO' },
          em(DEPOIS),
        ),
    ],
    [
      'definirPrevisaoFechamento',
      () =>
        definirPrevisaoFechamento(
          db,
          ctx,
          { organizacao: alvo.orgId, leadId: alvo.leadId, previsaoFechamentoEm: PREVISAO },
          em(DEPOIS),
        ),
    ],
    [
      'atualizarStatusTarefa',
      () =>
        atualizarStatusTarefa(
          db,
          ctx,
          {
            organizacao: alvo.orgId,
            leadId: alvo.leadId,
            interacaoId: alvo.interacaoId,
            status: 'CONCLUIDA',
          },
          em(DEPOIS),
        ),
    ],
    [
      'excluirInteracao',
      () =>
        excluirInteracao(
          db,
          ctx,
          {
            organizacao: alvo.orgId,
            leadId: alvo.leadId,
            interacaoId: alvo.interacaoId,
            motivo: 'Registro em duplicidade.',
          },
          em(DEPOIS),
        ),
    ],
    [
      'analisarDocumento',
      () =>
        analisarDocumento(
          db,
          ctx,
          { organizacao: alvo.orgId, versaoId: alvo.versaoDocumentoId, leadId: alvo.leadId, decisao: 'APROVADO' },
          em(DEPOIS),
        ),
    ],
    ['propostaDaEquipe', () => propostaDaEquipe(db, ctx, alvo.propostaEmMontagemId, alvo.orgId)],
    ['propostaEOrganizacao', () => propostaEOrganizacao(db, ctx, alvo.propostaEmMontagemId)],
    ['propostasDoLead', () => propostasDoLead(db, ctx, alvo.leadId, alvo.orgId)],
    ['visaoDaProposta', () => visaoDaProposta(db, ctx, alvo.propostaEmMontagemId, DEPOIS)],
    [
      'montagemDaProposta',
      () => montagemDaProposta(db, ctx, alvo.propostaEmMontagemId, alvo.orgId, DEPOIS),
    ],
    ['versaoAtual', () => versaoAtual(db, ctx, alvo.propostaEmMontagemId, alvo.orgId)],
    ['itensDaVersao', () => itensDaVersao(db, ctx, alvo.versaoEmMontagemId, alvo.orgId)],
    [
      'criarProposta',
      () =>
        criarProposta(
          db,
          ctx,
          { organizacao: alvo.orgId, titulo: 'Proposta de fora', leadId: alvo.leadId },
          em(DEPOIS),
        ),
    ],
    [
      'atualizarProposta',
      () =>
        atualizarProposta(
          db,
          ctx,
          { organizacao: alvo.orgId, propostaId: alvo.propostaEmMontagemId, titulo: 'Outro' },
          em(DEPOIS),
        ),
    ],
    [
      'definirCondicoes',
      () =>
        definirCondicoes(db, ctx, condicoesDe(alvo.orgId, alvo.propostaEmMontagemId), em(DEPOIS)),
    ],
    [
      'adicionarItem',
      () =>
        adicionarItem(
          db,
          ctx,
          {
            organizacao: alvo.orgId,
            propostaId: alvo.propostaEmMontagemId,
            categoria: 'IMPLANTACAO',
            recorrencia: 'UNICA',
            descricao: 'Item de fora',
            valorUnitarioCentavos: 1_000,
          },
          em(DEPOIS),
        ),
    ],
    [
      'atualizarItem',
      () =>
        atualizarItem(
          db,
          ctx,
          {
            organizacao: alvo.orgId,
            propostaId: alvo.propostaEmMontagemId,
            itemId: alvo.itemId,
            categoria: 'MENSALIDADE',
            recorrencia: 'MENSAL',
            descricao: 'Item editado de fora',
            valorUnitarioCentavos: 2_000,
          },
          em(DEPOIS),
        ),
    ],
    [
      'removerItem',
      () =>
        removerItem(
          db,
          ctx,
          { organizacao: alvo.orgId, propostaId: alvo.propostaEmMontagemId, itemId: alvo.itemId },
          em(DEPOIS),
        ),
    ],
    [
      'enviarProposta',
      () =>
        enviarProposta(
          db,
          ctx,
          { organizacao: alvo.orgId, propostaId: alvo.propostaEmMontagemId },
          em(DEPOIS),
        ),
    ],
    [
      'registrarDecisaoDaProposta',
      () =>
        registrarDecisaoDaProposta(
          db,
          ctx,
          { organizacao: alvo.orgId, propostaId: alvo.propostaAceitaId, decisao: 'RECUSADA' },
          em(DEPOIS),
        ),
    ],
    [
      'abrirVersaoNova',
      () =>
        abrirVersaoNova(
          db,
          ctx,
          { organizacao: alvo.orgId, propostaId: alvo.propostaEmMontagemId },
          em(DEPOIS),
        ),
    ],
    [
      'converterPropostaEmContrato',
      () =>
        converterPropostaEmContrato(
          db,
          ctx,
          { organizacao: alvo.orgId, propostaId: alvo.propostaAceitaId },
          em(DEPOIS),
        ),
    ],
    ['contratoDaProposta', () => contratoDaProposta(db, ctx, alvo.propostaAceitaId, alvo.orgId)],
    ['contratoDaEquipe', () => contratoDaEquipe(db, ctx, alvo.contratoId, alvo.orgId)],
    ['contratoEOrganizacao', () => contratoEOrganizacao(db, ctx, alvo.contratoId)],
    ['versaoAtualDoContrato', () => versaoAtualDoContrato(db, ctx, alvo.contratoId, alvo.orgId)],
    ['visaoDoContrato', () => visaoDoContrato(db, ctx, alvo.contratoId)],
    ['aceitantesPossiveis', () => aceitantesPossiveis(db, ctx, alvo.orgId)],
    [
      'enviarContrato',
      () =>
        enviarContrato(db, ctx, { organizacao: alvo.orgId, contratoId: alvo.contratoId }, em(DEPOIS)),
    ],
    [
      'registrarAceitePeloPainel',
      () =>
        registrarAceitePeloPainel(
          db,
          ctx,
          {
            organizacao: alvo.orgId,
            contratoId: alvo.contratoId,
            aceitanteUserId: alvo.aceitanteUserId,
          },
          em(DEPOIS),
        ),
    ],

    // --- Ficha do cliente (seção 6.3, tarefas 3.8 a 3.9c) -------------------
    // Entraram na revisão da 3.16: o título da tarefa diz "ficha", e a
    // superfície de cliente estava fora das duas listas. Nenhuma delas tinha
    // furo — todas declaram `exigirAcessoDeClientes`/`exigirPermissao` e
    // `escopoDeDados` —, mas o que o arquivo afirma cobrir ele tem de cobrir.
    ['carteiraDeClientes', () => carteiraDeClientes(db, ctx, filtroDaCarteira())],
    ['fichaDoCliente', () => fichaDoCliente(db, ctx, alvo.orgId)],
    ['organizacaoDaFicha', () => organizacaoDaFicha(db, ctx, alvo.orgId)],
    ['clienteDaEquipe', () => clienteDaEquipe(db, ctx, alvo.orgId)],
    ['historicoDeStatus', () => historicoDeStatus(db, ctx, alvo.orgId)],
    [
      'promoverLeadACliente',
      () =>
        promoverLeadACliente(db, ctx, { organizacao: alvo.orgId, leadId: alvo.leadId }, em(DEPOIS)),
    ],
    [
      'mudarStatusCliente',
      () => mudarStatusCliente(db, ctx, { organizacao: alvo.orgId, para: 'ATIVO' }, em(DEPOIS)),
    ],
    [
      'revelarCpfDoRepresentante',
      () =>
        revelarCpfDoRepresentante(
          db,
          ctx,
          { leadId: alvo.leadId, organizacao: alvo.orgId },
          { ...em(DEPOIS), de: 'FICHA_INTERESSADO' },
        ),
    ],
  ];
}

/**
 * Recusou por escopo, por permissão ou por acesso cruzado — e não por regra de
 * negócio.
 *
 * `AcessoCruzadoError` entra porque é a recusa que aparece quando a sessão é de
 * uma empresa e a organização pedida é de outra: `escopoDeDados` levanta antes
 * de a porta chegar à conferência de escopo. As três dizem a mesma coisa para
 * esta prova — a porta não atendeu —, e nenhuma delas é "a regra de negócio
 * barrou", que seria a passagem silenciosa.
 */
async function recusouAPorta(nome: string, executar: () => unknown): Promise<void> {
  await assert.rejects(
    async () => await executar(),
    (erro: unknown) => {
      assert.ok(
        erro instanceof EscopoIncorretoError ||
          erro instanceof PermissaoNegadaError ||
          erro instanceof AcessoCruzadoError,
        `${nome} recusou a sessão de Central por outro motivo: ${String(erro)}`,
      );
      return true;
    },
    `${nome} atendeu uma sessão de Central`,
  );
}

describe('a superfície comercial é do Painel: sessão de Central não entra', () => {
  test('o cliente é recusado em toda porta, mesmo pedindo o próprio dado', async () => {
    const portas = portasDoPainel(cenario.ctxClienteA, alfa);
    // A contagem é a declaração de cobertura: porta nova entra na lista, ou o
    // arquivo deixa de cobrir a superfície inteira sem ninguém notar.
    assert.equal(portas.length, 51, `portas cobertas: ${portas.length}`);
    for (const [nome, executar] of portas) await recusouAPorta(nome, executar);
  });

  test('o cliente da outra empresa também não entra pedindo o dado alheio', async () => {
    for (const [nome, executar] of portasDoPainel(cenario.ctxClienteB, alfa)) {
      await recusouAPorta(nome, executar);
    }
  });
});

// ---------------------------------------------------------------------------
// Bloco 2 — id de uma empresa com a organização de outra
// ---------------------------------------------------------------------------

/**
 * Uma porta que recebe o par (id, organização).
 *
 * `vazio` é a resposta que a porta **tem de dar** quando o par não fecha:
 * `null`, lista vazia, ou a recusa com o motivo "inexistente" da família. É o
 * mesmo valor cobrado no ataque e no teste de oráculo, e é o valor que o
 * controle precisa **não** devolver.
 */
type Porta = {
  nome: string;
  executar: (organizacao: string, alvo: Massa) => unknown | Promise<unknown>;
  vazio: unknown;
  /** Escreve? Então o controle roda sobre massa nova e cobra `ok: true`. */
  escreve?: true;
  /**
   * Leva a massa nova ao estado que esta porta consome, só no controle.
   *
   * Existe porque a massa nasce com o contrato já apresentado: nesse estado,
   * decidir, revisar, converter e apresentar **não têm o que fazer**, e o
   * controle media uma recusa de regra de negócio em vez do alcance (achado 3
   * da revisão). Devolve a massa que a porta deve receber.
   */
  preparar?: (alvo: Massa) => Promise<Massa>;
};

/**
 * Leva a proposta em montagem ao envio e, se pedido, registra a decisão dela.
 *
 * Devolve a massa com `propostaAceitaId` apontando para essa proposta: é ela
 * que está no estado que as portas do ciclo consomem.
 */
async function levarAoEnvio(alvo: Massa, decisao?: 'ACEITA' | 'RECUSADA'): Promise<Massa> {
  const envio = await enviarProposta(
    cenario.db,
    cenario.ctxFlex,
    { organizacao: alvo.orgId, propostaId: alvo.propostaEmMontagemId },
    em(DEPOIS),
  );
  assert.equal(envio.ok, true, JSON.stringify(envio));
  if (decisao) {
    const resultado = registrarDecisaoDaProposta(
      cenario.db,
      cenario.ctxFlex,
      {
        organizacao: alvo.orgId,
        propostaId: alvo.propostaEmMontagemId,
        decisao,
        motivo: decisao === 'RECUSADA' ? 'Preço acima do orçamento.' : null,
      },
      em(MAIS_TARDE),
    );
    assert.equal(resultado.ok, true, JSON.stringify(resultado));
  }
  return { ...alvo, propostaAceitaId: alvo.propostaEmMontagemId };
}

const PORTAS: Porta[] = [
  // --- leituras -------------------------------------------------------------
  {
    nome: 'historicoDoLead',
    executar: (org, a) => historicoDoLead(cenario.db, cenario.ctxFlex, a.leadId, org),
    vazio: [],
  },
  {
    nome: 'historicoDeAtribuicoes',
    executar: (org, a) => historicoDeAtribuicoes(cenario.db, cenario.ctxFlex, a.leadId, org),
    vazio: [],
  },
  {
    nome: 'propostasDoLead',
    executar: (org, a) => propostasDoLead(cenario.db, cenario.ctxFlex, a.leadId, org),
    vazio: [],
  },
  {
    nome: 'propostaDaEquipe',
    executar: (org, a) => propostaDaEquipe(cenario.db, cenario.ctxFlex, a.propostaEmMontagemId, org),
    vazio: null,
  },
  {
    nome: 'versaoAtual',
    executar: (org, a) => versaoAtual(cenario.db, cenario.ctxFlex, a.propostaEmMontagemId, org),
    vazio: null,
  },
  {
    nome: 'itensDaVersao',
    executar: (org, a) => itensDaVersao(cenario.db, cenario.ctxFlex, a.versaoEmMontagemId, org),
    vazio: [],
  },
  {
    nome: 'montagemDaProposta',
    executar: (org, a) =>
      montagemDaProposta(cenario.db, cenario.ctxFlex, a.propostaEmMontagemId, org, DEPOIS),
    vazio: null,
  },
  {
    nome: 'contratoDaProposta',
    executar: (org, a) => contratoDaProposta(cenario.db, cenario.ctxFlex, a.propostaAceitaId, org),
    vazio: null,
  },
  {
    nome: 'contratoDaEquipe',
    executar: (org, a) => contratoDaEquipe(cenario.db, cenario.ctxFlex, a.contratoId, org),
    vazio: null,
  },
  {
    nome: 'versaoAtualDoContrato',
    executar: (org, a) => versaoAtualDoContrato(cenario.db, cenario.ctxFlex, a.contratoId, org),
    vazio: null,
  },

  // --- escritas do CRM ------------------------------------------------------
  {
    nome: 'classificarLead',
    escreve: true,
    executar: (org, a) =>
      classificarLead(
        cenario.db,
        cenario.ctxFlex,
        { organizacao: org, leadId: a.leadId, classificacao: 'QUENTE' },
        em(DEPOIS),
      ),
    vazio: { ok: false, motivo: 'lead_inexistente' },
  },
  {
    nome: 'atribuirResponsavel',
    escreve: true,
    executar: (org, a) =>
      atribuirResponsavel(
        cenario.db,
        cenario.ctxFlex,
        { organizacao: org, leadId: a.leadId, responsavelUserId: cenario.ctxFlex.userId },
        em(DEPOIS),
      ),
    vazio: { ok: false, motivo: 'lead_inexistente' },
  },
  {
    nome: 'registrarOrigem',
    escreve: true,
    executar: (org, a) =>
      registrarOrigem(
        cenario.db,
        cenario.ctxFlex,
        { organizacao: org, leadId: a.leadId, canal: 'INDICACAO' },
        em(DEPOIS),
      ),
    vazio: { ok: false, motivo: 'lead_inexistente' },
  },
  {
    nome: 'registrarInteracao',
    escreve: true,
    executar: (org, a) =>
      registrarInteracao(
        cenario.db,
        cenario.ctxFlex,
        {
          organizacao: org,
          leadId: a.leadId,
          tipo: 'NOTA',
          assunto: 'Nota de fora',
          descricao: 'Texto.',
        },
        em(DEPOIS),
      ),
    vazio: { ok: false, motivo: 'lead_inexistente' },
  },
  {
    nome: 'moverEtapa',
    escreve: true,
    executar: (org, a) =>
      moverEtapa(
        cenario.db,
        cenario.ctxFlex,
        { organizacao: org, leadId: a.leadId, para: 'GANHO' },
        em(DEPOIS),
      ),
    vazio: { ok: false, motivo: 'lead_inexistente' },
  },
  {
    nome: 'definirPrevisaoFechamento',
    escreve: true,
    executar: (org, a) =>
      definirPrevisaoFechamento(
        cenario.db,
        cenario.ctxFlex,
        { organizacao: org, leadId: a.leadId, previsaoFechamentoEm: PREVISAO },
        em(DEPOIS),
      ),
    vazio: { ok: false, motivo: 'lead_inexistente' },
  },
  {
    nome: 'atualizarStatusTarefa',
    escreve: true,
    executar: (org, a) =>
      atualizarStatusTarefa(
        cenario.db,
        cenario.ctxFlex,
        { organizacao: org, leadId: a.leadId, interacaoId: a.interacaoId, status: 'CONCLUIDA' },
        em(DEPOIS),
      ),
    vazio: { ok: false, motivo: 'interacao_inexistente' },
  },
  {
    nome: 'excluirInteracao',
    escreve: true,
    executar: (org, a) =>
      excluirInteracao(
        cenario.db,
        cenario.ctxFlex,
        {
          organizacao: org,
          leadId: a.leadId,
          interacaoId: a.interacaoId,
          motivo: 'Registro em duplicidade.',
        },
        em(DEPOIS),
      ),
    vazio: { ok: false, motivo: 'interacao_inexistente' },
  },

  // --- escritas de proposta -------------------------------------------------
  {
    nome: 'criarProposta',
    escreve: true,
    executar: (org, a) =>
      criarProposta(
        cenario.db,
        cenario.ctxFlex,
        { organizacao: org, titulo: 'Proposta cruzada', leadId: a.leadId },
        em(DEPOIS),
      ),
    vazio: { ok: false, motivo: 'lead_inexistente' },
  },
  {
    nome: 'atualizarProposta',
    escreve: true,
    executar: (org, a) =>
      atualizarProposta(
        cenario.db,
        cenario.ctxFlex,
        { organizacao: org, propostaId: a.propostaEmMontagemId, titulo: 'Título cruzado' },
        em(DEPOIS),
      ),
    vazio: { ok: false, motivo: 'proposta_inexistente' },
  },
  {
    nome: 'definirCondicoes',
    escreve: true,
    executar: (org, a) =>
      definirCondicoes(
        cenario.db,
        cenario.ctxFlex,
        condicoesDe(org, a.propostaEmMontagemId),
        em(DEPOIS),
      ),
    vazio: { ok: false, motivo: 'proposta_inexistente' },
  },
  {
    nome: 'adicionarItem',
    escreve: true,
    executar: (org, a) =>
      adicionarItem(
        cenario.db,
        cenario.ctxFlex,
        {
          organizacao: org,
          propostaId: a.propostaEmMontagemId,
          categoria: 'IMPLANTACAO',
          recorrencia: 'UNICA',
          descricao: 'Item cruzado',
          valorUnitarioCentavos: 1_000,
        },
        em(DEPOIS),
      ),
    vazio: { ok: false, motivo: 'proposta_inexistente' },
  },
  {
    nome: 'atualizarItem',
    escreve: true,
    executar: (org, a) =>
      atualizarItem(
        cenario.db,
        cenario.ctxFlex,
        {
          organizacao: org,
          propostaId: a.propostaEmMontagemId,
          itemId: a.itemId,
          categoria: 'MENSALIDADE',
          recorrencia: 'MENSAL',
          descricao: 'Item cruzado',
          valorUnitarioCentavos: 2_000,
        },
        em(DEPOIS),
      ),
    vazio: { ok: false, motivo: 'proposta_inexistente' },
  },
  {
    nome: 'removerItem',
    escreve: true,
    executar: (org, a) =>
      removerItem(
        cenario.db,
        cenario.ctxFlex,
        { organizacao: org, propostaId: a.propostaEmMontagemId, itemId: a.itemId },
        em(DEPOIS),
      ),
    vazio: { ok: false, motivo: 'proposta_inexistente' },
  },
  {
    nome: 'enviarProposta',
    escreve: true,
    executar: (org, a) =>
      enviarProposta(
        cenario.db,
        cenario.ctxFlex,
        { organizacao: org, propostaId: a.propostaEmMontagemId },
        em(DEPOIS),
      ),
    vazio: { ok: false, motivo: 'proposta_inexistente' },
  },
  {
    nome: 'registrarDecisaoDaProposta',
    escreve: true,
    // Versão enviada e ainda sem desfecho: na massa pronta a proposta aceita já
    // foi decidida, e o controle mediria `decisao_ja_registrada`.
    preparar: (a) => levarAoEnvio(a),
    executar: (org, a) =>
      registrarDecisaoDaProposta(
        cenario.db,
        cenario.ctxFlex,
        // Com motivo: a recusa sem motivo é barrada **antes** da busca da
        // proposta, e o teste veria `decisao_motivo_obrigatorio` no lugar da
        // resposta que ele quer medir.
        {
          organizacao: org,
          propostaId: a.propostaAceitaId,
          decisao: 'RECUSADA',
          motivo: 'Preço acima do orçamento.',
        },
        em(DEPOIS),
      ),
    vazio: { ok: false, motivo: 'proposta_inexistente' },
  },
  {
    nome: 'abrirVersaoNova',
    escreve: true,
    // Revisar é abrir rodada nova depois de uma recusa: com a versão em
    // montagem aberta, a resposta seria `versao_aberta_existente`.
    preparar: (a) => levarAoEnvio(a, 'RECUSADA'),
    executar: (org, a) =>
      abrirVersaoNova(
        cenario.db,
        cenario.ctxFlex,
        { organizacao: org, propostaId: a.propostaEmMontagemId },
        em(DEPOIS),
      ),
    vazio: { ok: false, motivo: 'proposta_inexistente' },
  },

  // --- escritas de contrato e de documento ----------------------------------
  {
    nome: 'converterPropostaEmContrato',
    escreve: true,
    // Proposta aceita **sem** contrato: a da massa pronta já tem um, e a
    // resposta seria `contrato_existente`.
    preparar: (a) => levarAoEnvio(a, 'ACEITA'),
    executar: (org, a) =>
      converterPropostaEmContrato(
        cenario.db,
        cenario.ctxFlex,
        { organizacao: org, propostaId: a.propostaAceitaId },
        em(DEPOIS),
      ),
    vazio: { ok: false, motivo: 'proposta_inexistente' },
  },
  {
    nome: 'enviarContrato',
    escreve: true,
    // Contrato em rascunho: o da massa pronta já foi apresentado, e a resposta
    // seria `contrato_nao_rascunho`.
    preparar: async (a) => {
      const pronta = await levarAoEnvio(a, 'ACEITA');
      const contrato = converterPropostaEmContrato(
        cenario.db,
        cenario.ctxFlex,
        { organizacao: pronta.orgId, propostaId: pronta.propostaAceitaId },
        em(MAIS_TARDE),
      );
      assert.equal(contrato.ok, true, JSON.stringify(contrato));
      if (!contrato.ok) throw new Error('inalcançável');
      return { ...pronta, contratoId: contrato.contratoId };
    },
    executar: (org, a) =>
      enviarContrato(
        cenario.db,
        cenario.ctxFlex,
        { organizacao: org, contratoId: a.contratoId },
        em(DEPOIS),
      ),
    vazio: { ok: false, motivo: 'contrato_inexistente' },
  },
  {
    nome: 'registrarAceitePeloPainel',
    escreve: true,
    executar: (org, a) =>
      registrarAceitePeloPainel(
        cenario.db,
        cenario.ctxFlex,
        { organizacao: org, contratoId: a.contratoId, aceitanteUserId: a.aceitanteUserId },
        em(DEPOIS),
      ),
    vazio: { ok: false, motivo: 'contrato_inexistente' },
  },
  {
    nome: 'analisarDocumento',
    escreve: true,
    executar: (org, a) =>
      analisarDocumento(
        cenario.db,
        cenario.ctxFlex,
        { organizacao: org, versaoId: a.versaoDocumentoId, leadId: a.leadId, decisao: 'APROVADO' },
        em(DEPOIS),
      ),
    vazio: { ok: false, motivo: 'versao_inexistente' },
  },

  // --- ficha do cliente: as duas portas que recebem id de cadastro ----------
  {
    nome: 'promoverLeadACliente',
    escreve: true,
    // Só cadastro ganho vira cliente; na massa ele está em negociação.
    preparar: async (a) => {
      const movido = moverEtapa(
        cenario.db,
        cenario.ctxFlex,
        { organizacao: a.orgId, leadId: a.leadId, para: 'GANHO' },
        em(DEPOIS),
      );
      assert.equal(movido.ok, true, JSON.stringify(movido));
      return a;
    },
    executar: (org, a) =>
      promoverLeadACliente(
        cenario.db,
        cenario.ctxFlex,
        { organizacao: org, leadId: a.leadId },
        em(MAIS_TARDE),
      ),
    vazio: { ok: false, motivo: 'lead_inexistente' },
  },
  {
    nome: 'revelarCpfDoRepresentante',
    // Não escreve dado de negócio: grava a trilha da leitura, e por isso ela
    // aparece no retrato da empresa alvo (que inclui `audit_log`).
    executar: (org, a) =>
      revelarCpfDoRepresentante(
        cenario.db,
        cenario.ctxFlex,
        { leadId: a.leadId, organizacao: org },
        { ...em(DEPOIS), de: 'FICHA_INTERESSADO' },
      ),
    vazio: { ok: false, motivo: 'cadastro_inexistente' },
  },
];

/** Os ids inventados na forma de uma massa: o par que não existe em parte alguma. */
function massaInventada(orgId: string): Massa {
  return {
    orgId,
    leadId: INVENTADO.lead,
    interacaoId: INVENTADO.interacao,
    propostaEmMontagemId: INVENTADO.proposta,
    versaoEmMontagemId: INVENTADO.versao,
    itemId: INVENTADO.item,
    propostaAceitaId: INVENTADO.proposta,
    contratoId: INVENTADO.contrato,
    aceitanteUserId: INVENTADO.usuario,
    versaoDocumentoId: INVENTADO.versaoDocumento,
  };
}

/**
 * O que comparar do resultado.
 *
 * A recusa de escrita traz `campo` em alguns motivos e não em outros, e o que
 * diz se a porta achou a linha é o par `{ ok, motivo }`. Leitura passa inteira.
 */
function recorte(valor: unknown): unknown {
  if (valor && typeof valor === 'object' && 'ok' in valor) {
    const r = valor as { ok: boolean; motivo?: string };
    return r.ok ? { ok: true } : { ok: false, motivo: r.motivo };
  }
  return valor;
}

/**
 * Tudo o que a superfície comercial de uma empresa guarda, em ordem estável.
 *
 * `audit_log` está na lista de propósito: trilha é item dos limites do projeto,
 * e uma tentativa recusada que deixasse evento na empresa alvo seria marca —
 * inclusive a trilha de leitura que `revelarCpfDoRepresentante` grava quando
 * entrega o número (achado 12 da revisão).
 */
function retratoDaEmpresa(orgId: string): string {
  const tabelas = [
    'audit_log',
    'leads',
    'lead_atribuicoes',
    'lead_origens',
    'lead_interacoes',
    'propostas',
    'proposta_versoes',
    'proposta_itens',
    'contratos',
    'contrato_versoes',
    'aceites',
  ];
  return tabelas
    .map((tabela) => {
      const linhas = cenario.db.query<Record<string, unknown>>(
        `SELECT * FROM ${tabela} WHERE organization_id = ? ORDER BY id`,
        [orgId],
      );
      return `${tabela}: ${JSON.stringify(linhas.map((l) => ({ ...l })))}`;
    })
    .join('\n');
}

describe('o par (id, organização) é conferido em toda porta da superfície comercial', () => {
  test('o id da Beta com a organização da Alfa não alcança nada', async () => {
    assert.equal(PORTAS.length, 33, `portas cobertas: ${PORTAS.length}`);
    for (const porta of PORTAS) {
      assert.deepEqual(
        recorte(await porta.executar(cenario.orgA, beta)),
        porta.vazio,
        `${porta.nome} alcançou o dado da outra empresa`,
      );
    }
  });

  test('a recusa não revela a existência: id inventado responde igual', async () => {
    for (const porta of PORTAS) {
      const comIdDaOutra = recorte(await porta.executar(cenario.orgA, beta));
      const comIdInventado = recorte(
        await porta.executar(cenario.orgA, massaInventada(cenario.orgA)),
      );
      assert.deepEqual(
        comIdInventado,
        comIdDaOutra,
        `${porta.nome} distingue id de outra empresa de id inexistente`,
      );
    }
  });

  test('a travessia recusada não deixa marca na empresa alvo', async () => {
    const antes = retratoDaEmpresa(cenario.orgB);
    for (const porta of PORTAS) await porta.executar(cenario.orgA, beta);
    assert.deepEqual(retratoDaEmpresa(cenario.orgB), antes, 'a tentativa mudou o dado da Beta');
  });

  test('com a organização certa, a mesma porta alcança o alvo', async () => {
    for (const porta of PORTAS) {
      // Leitura pode usar a massa pronta; escrita ganha massa nova, senão a
      // primeira que gravasse mudaria o estado que a próxima lê.
      const massa = porta.escreve ? await massaDeEmpresa() : beta;
      const alvo = porta.preparar ? await porta.preparar(massa) : massa;
      const resultado = recorte(await porta.executar(alvo.orgId, alvo));

      // Porta que devolve `{ ok }` tem de devolver `ok: true`. "Diferente do
      // vazio" deixava passar recusa de regra de negócio, e com ela o controle
      // não provava que a porta alcançou a linha (achado 3 da revisão).
      if (resultado && typeof resultado === 'object' && 'ok' in resultado) {
        assert.deepEqual(
          resultado,
          { ok: true },
          `${porta.nome} não gravou nem com a organização certa — o teste de travessia estaria passando por engano`,
        );
      } else {
        assert.notDeepEqual(
          resultado,
          porta.vazio,
          `${porta.nome} não alcança o alvo nem com a organização certa — o teste de travessia estaria passando por engano`,
        );
      }
    }
  });
});

// ---------------------------------------------------------------------------
// Bloco 3 — as leituras que descobrem a organização, e as listas
// ---------------------------------------------------------------------------

describe('as leituras do Painel não misturam duas empresas', () => {
  test('a ficha, a visão da proposta e a do contrato dizem de qual empresa são', () => {
    const db = cenario.db;
    assert.equal(fichaDoInteressado(db, cenario.ctxFlex, beta.leadId)?.organizationId, cenario.orgB);

    const proposta = visaoDaProposta(db, cenario.ctxFlex, beta.propostaEmMontagemId, DEPOIS);
    assert.equal(proposta?.empresa.id, cenario.orgB);
    assert.equal(proposta?.proposta.organization_id, cenario.orgB);

    const contrato = visaoDoContrato(db, cenario.ctxFlex, beta.contratoId);
    assert.equal(contrato?.empresa.id, cenario.orgB);
    assert.equal(contrato?.contrato.organization_id, cenario.orgB);
  });

  test('as descobridoras de organização devolvem só id e estado, nunca dado de cliente', () => {
    const db = cenario.db;
    assert.deepEqual(Object.keys(organizacaoDoLead(db, cenario.ctxFlex, beta.leadId) ?? {}).sort(), [
      'id',
      'organizationId',
    ]);
    assert.deepEqual(
      Object.keys(propostaEOrganizacao(db, cenario.ctxFlex, beta.propostaEmMontagemId) ?? {}).sort(),
      ['id', 'organizationId', 'status'],
    );
    assert.deepEqual(
      Object.keys(contratoEOrganizacao(db, cenario.ctxFlex, beta.contratoId) ?? {}).sort(),
      ['id', 'organizationId', 'status'],
    );
  });

  test('a lista de propostas do cadastro não traz a proposta da outra empresa', () => {
    const daBeta = propostasDoLead(cenario.db, cenario.ctxFlex, beta.leadId, cenario.orgB);
    assert.ok(daBeta.length >= 2, 'a Beta tem duas propostas');
    for (const p of daBeta) {
      assert.notEqual(p.id, alfa.propostaEmMontagemId);
      assert.notEqual(p.id, alfa.propostaAceitaId);
    }
  });

  test('a análise documental da ficha só mostra o dossiê daquele cadastro', () => {
    const db = cenario.db;
    const dossies = (leadId: string, org: string) =>
      visaoDaAnalise(db, cenario.ctxFlex, leadId, org).grupos.flatMap((g) =>
        g.dossies.map((d) => d.id),
      );

    const daBeta = dossies(beta.leadId, cenario.orgB);
    assert.ok(daBeta.length >= 1, 'a Beta enviou um documento e ele tem de aparecer');

    // O mesmo cadastro, pedido com a organização da Alfa: nada. E a ficha da
    // Alfa não mostra o dossiê da Beta (o recorte por cadastro de D-144).
    assert.deepEqual(dossies(beta.leadId, cenario.orgA), []);
    for (const id of dossies(alfa.leadId, cenario.orgA)) {
      assert.ok(!daBeta.includes(id), 'dossiê da Beta apareceu na ficha da Alfa');
    }
  });

  test('a lista de quem pode aceitar o contrato é só da empresa pedida', () => {
    const daAlfa = aceitantesPossiveis(cenario.db, cenario.ctxFlex, cenario.orgA);
    const daBeta = aceitantesPossiveis(cenario.db, cenario.ctxFlex, cenario.orgB);
    assert.ok(daAlfa.some((u) => u.id === alfa.aceitanteUserId));
    assert.ok(daBeta.some((u) => u.id === beta.aceitanteUserId));
    assert.ok(!daAlfa.some((u) => u.id === beta.aceitanteUserId));
    assert.ok(!daBeta.some((u) => u.id === alfa.aceitanteUserId));
  });
});

// ---------------------------------------------------------------------------
// Bloco 4 — quem aparece no ato também é conferido
// ---------------------------------------------------------------------------

// ---------------------------------------------------------------------------
// Bloco 5 — os leitores internos do lead, que não eram portas de tela
// ---------------------------------------------------------------------------

describe('leitor interno exportado também tem guarda própria', () => {
  test('leadDaEquipe exige lead.ler', () => {
    // TECNICO é papel da Flex e **não** tem `lead.ler` (seção 6.6). Antes da
    // 3.16 esta chamada devolvia a linha: a função não conferia nada, e a
    // proteção morava em quem a chamava (achado 1 da revisão).
    const semLeitura = ctxComPapel(cenario.db, 'TECNICO');
    assert.throws(
      () => leadDaEquipe(cenario.db, semLeitura, beta.leadId, cenario.orgB),
      PermissaoNegadaError,
    );
  });

  test('leadDaEquipe devolve sete colunas, e nenhuma delas é o CPF', () => {
    const lead = leadDaEquipe(cenario.db, cenario.ctxFlex, beta.leadId, cenario.orgB);
    assert.ok(lead);
    // Lista fechada, não `SELECT *`: o objeto vinha com as 36 colunas de
    // `leads`, inclusive `representante_cpf` — cujo acesso a 3.9b fez passar
    // por `revelarCpfDoRepresentante`, com permissão própria e trilha.
    assert.deepEqual(Object.keys(lead).sort(), [
      'classificacao',
      'id',
      'motivo_perda_detalhe',
      'motivo_perda_id',
      'organization_id',
      'previsao_fechamento_em',
      'status',
    ]);
  });

  test('leadDaEquipe não alcança o cadastro da outra empresa', () => {
    assert.equal(leadDaEquipe(cenario.db, cenario.ctxFlex, beta.leadId, cenario.orgA), null);
    assert.ok(leadDaEquipe(cenario.db, cenario.ctxFlex, beta.leadId, cenario.orgB));
  });

  test('atribuicaoAberta e origemDoLead recortam por empresa, e exigem lead.ler', () => {
    const db = cenario.db;
    const semLeitura = ctxComPapel(db, 'TECNICO', 'org_a', { sufixo: 'sem_leitura' });

    // Com a organização certa as duas devolvem a linha da Beta...
    assert.ok(atribuicaoAberta(db, cenario.ctxFlex, beta.leadId, cenario.orgB));
    assert.ok(origemDoLead(db, cenario.ctxFlex, beta.leadId, cenario.orgB));

    // ...e com a organização da Alfa, nada. As duas liam `lead_atribuicoes` e
    // `lead_origens` — tabelas multiempresa — por consulta crua, sem
    // `organization_id` no `WHERE` (achado 2 da revisão).
    assert.equal(atribuicaoAberta(db, cenario.ctxFlex, beta.leadId, cenario.orgA), null);
    assert.equal(origemDoLead(db, cenario.ctxFlex, beta.leadId, cenario.orgA), null);

    assert.throws(
      () => atribuicaoAberta(db, semLeitura, beta.leadId, cenario.orgB),
      PermissaoNegadaError,
    );
    assert.throws(
      () => origemDoLead(db, semLeitura, beta.leadId, cenario.orgB),
      PermissaoNegadaError,
    );
  });

  test('a ficha do interessado não traz a origem registrada na outra empresa', () => {
    // A consulta da origem dentro da ficha também era crua e sem empresa. A
    // ficha é por id de lead, então o furo não era alcançável de fora; o teste
    // fixa o recorte para que a próxima leitura não copie o hábito.
    const ficha = fichaDoInteressado(cenario.db, cenario.ctxFlex, beta.leadId);
    assert.equal(ficha?.origem?.indicadoPor, `Parceiro ${sequenciaDaBeta}`);
  });
});

describe('quem aparece no ato é da empresa do ato', () => {
  test('o aceite não aceita representante legal de outra empresa', async () => {
    const alvo = await massaDeEmpresa();
    const resultado = registrarAceitePeloPainel(
      cenario.db,
      cenario.ctxFlex,
      {
        organizacao: alvo.orgId,
        contratoId: alvo.contratoId,
        // Pessoa real, com `contrato.aceitar` — mas na **Beta**.
        aceitanteUserId: beta.aceitanteUserId,
      },
      em(DEPOIS),
    );
    assert.deepEqual(recorte(resultado), { ok: false, motivo: 'aceitante_invalido' });
    assert.equal(
      cenario.db.query('SELECT id FROM aceites WHERE organization_id = ?', [alvo.orgId]).length,
      0,
      'o aceite indevido gravou evidência',
    );
  });

  test('o responsável comercial não pode ser usuário de empresa cliente', () => {
    const resultado = atribuirResponsavel(
      cenario.db,
      cenario.ctxFlex,
      { organizacao: cenario.orgB, leadId: beta.leadId, responsavelUserId: beta.aceitanteUserId },
      em(DEPOIS),
    );
    assert.deepEqual(recorte(resultado), { ok: false, motivo: 'responsavel_sem_permissao' });
  });
});
