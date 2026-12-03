/**
 * Matriz de papéis sobre o Painel comercial (tarefa 3.15, seção 6.6).
 *
 * A seção 6.6 pede duas coisas do RBAC da equipe Flex: os cinco perfis, e
 * "restringir dados financeiros e documentos sensíveis conforme necessidade".
 * `tests/auth/rbac.test.ts` já confere a **matriz de catálogo** — quais chaves
 * cada papel tem no banco. O que falta, e é o que este arquivo faz, é conferir
 * o **comportamento**: cada porta de servidor da superfície comercial chamada
 * com cada um dos cinco papéis, semeados pela migração, e não com permissão de
 * laboratório.
 *
 * Por que uma matriz num arquivo só, e não um caso solto em cada módulo:
 *
 *  1. **porta nova entra na matriz ou não entra no sistema.** A lista `PORTAS`
 *     é a declaração de quem alcança o quê. Função nova de leitura ou de
 *     escrita da superfície comercial que não apareça aqui fica sem a
 *     afirmação por papel — e é por isso que o arquivo mora em `seguranca/`, e
 *     não junto de um domínio;
 *  2. **a recusa é conferida pela exceção de permissão**, não por "deu erro":
 *     `recusouPorPermissao` só aceita `PermissaoNegadaError` e
 *     `EscopoIncorretoError`. Erro de regra de negócio (proposta já aceita,
 *     etapa inválida) não conta como recusa, senão a matriz passaria a verde
 *     pelo motivo errado;
 *  3. **preço e documento sensível têm bloco próprio**, porque neles a regra
 *     não é recusar a tela inteira: é entregar a tela **sem** o valor e sem o
 *     conteúdo do arquivo. Recusar e recortar são comportamentos diferentes, e
 *     a 6.6 pede o segundo nas leituras que SUPORTE e TECNICO precisam abrir.
 *
 * Suporte e técnico são o alvo da verificação: nenhum dos dois tem `preco.ler`
 * nem `documento.sensivel.ler`, e nenhum dos dois tem `lead.ler` — então a
 * ficha do interessado, o construtor de proposta e a tela do contrato são
 * fechados aos dois, e o que eles abrem (carteira, ficha do cliente, análise
 * documental) sai recortado.
 */
import { test, describe, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { cenarioDuasEmpresas, ctxComPapel, T0, type Cenario } from '../ajuda/cenario.ts';
import { AcessoCruzadoError, type Contexto } from '../../lib/tenant/contexto.ts';
import { EscopoIncorretoError, PermissaoNegadaError } from '../../lib/auth/rbac.ts';
import { definirEscritor } from '../../lib/log.ts';

import { criarArmazenamentoLocal } from '../../lib/integracoes/armazenamento/local.ts';
import { criarAntivirusDev } from '../../lib/integracoes/antivirus/index.ts';

import {
  contagemPorRecorte,
  filtroDaUrl,
  listarInteressados,
  responsaveisPossiveis,
} from '../../lib/crm/interessados.ts';
import { fichaDoInteressado } from '../../lib/crm/ficha-interessado.ts';
import { funilDoCrm, moverEtapa, definirPrevisaoFechamento } from '../../lib/crm/funil.ts';
import {
  atribuirResponsavel,
  classificarLead,
  historicoDeAtribuicoes,
  registrarOrigem,
} from '../../lib/crm/gestao-lead.ts';
import { historicoDoLead, registrarInteracao, resumoDeInteracoes } from '../../lib/crm/interacoes.ts';

import { carteiraDeClientes, filtroDaCarteira } from '../../lib/clientes/carteira.ts';
import { fichaDoCliente } from '../../lib/clientes/ficha-cliente.ts';
import { revelarCpfDoRepresentante } from '../../lib/clientes/cpf-representante.ts';

import { enviarDocumento } from '../../lib/documentos/upload.ts';
import { emitirLinkDeDocumento, entregarDocumento } from '../../lib/documentos/acesso.ts';
import { visaoDaAnalise } from '../../lib/documentos/visao-analise.ts';
import { analisarDocumento } from '../../lib/documentos/analise.ts';
import { criarTipoDocumento, editarTipoDocumento } from '../../lib/documentos/catalogo.ts';
import {
  mudarStatusCliente,
  promoverLeadACliente,
} from '../../lib/clientes/gestao-cliente.ts';
import { atualizarStatusTarefa, excluirInteracao } from '../../lib/crm/interacoes.ts';

import {
  adicionarItem,
  atualizarItem,
  atualizarProposta,
  criarProposta,
  definirCondicoes,
  montagemDaProposta,
  removerItem,
} from '../../lib/propostas/montagem.ts';
import {
  abrirVersaoNova,
  enviarProposta,
  registrarDecisaoDaProposta,
} from '../../lib/propostas/ciclo.ts';
import { visaoDaProposta, propostasDoLead } from '../../lib/propostas/visao-proposta.ts';
import { contratoDaProposta, converterPropostaEmContrato } from '../../lib/contratos/conversao.ts';
import { aceitantesPossiveis, visaoDoContrato } from '../../lib/contratos/visao-contrato.ts';
import {
  contratoDaEquipe,
  enviarContrato,
  registrarAceitePeloPainel,
  versaoAtualDoContrato,
} from '../../lib/contratos/formalizacao.ts';

// `navegacao.ts` é código de tela e importa pelo alias `@/`, que o Node não
// resolve sozinho. `next-falso.ts` registra o gancho de resolução, e por isso a
// navegação entra por `await import`: depois do gancho, não junto dele.
import '../ajuda/next-falso.ts';
const { navegacaoDoPainel } = await import('../../components/painel/navegacao.ts');

definirEscritor(() => {});

/** Os cinco perfis da equipe Flex da seção 6.6, na ordem da especificação. */
const PAPEIS = ['ADMIN_MASTER', 'COMERCIAL', 'FINANCEIRO', 'SUPORTE', 'TECNICO'] as const;
type Papel = (typeof PAPEIS)[number];

const ORG = 'org_a';
const LEAD = 'led_1';
const AGORA = T0.toISOString();
const DEPOIS = new Date('2026-11-26T15:00:00.000Z');
const MAIS_TARDE = new Date('2026-11-27T10:00:00.000Z');
const OUTRO_DIA = new Date('2026-11-28T10:00:00.000Z');
/** CPF válido pelo dígito verificador: a ficha do cliente o exige para gravar. */
const CPF = '52998224725';

const armazenamento = criarArmazenamentoLocal({
  raiz: mkdtempSync(join(tmpdir(), 'flex-papeis-')),
});

const CTX_ESCRITA = {
  ator: { tipo: 'USUARIO' as const, userId: 'usr_f', nome: 'Caio (Flex)', email: 'caio@flex.test' },
  origem: { area: 'PAINEL' as const, ip: '203.0.113.7', userAgent: 'teste' },
  agora: DEPOIS,
  armazenamento,
};

const em = (quando: Date) => ({ ...CTX_ESCRITA, agora: quando });

let cenario: Cenario;
let ctxDe: Record<Papel, Contexto>;
/**
 * Papel de laboratório: Comercial **sem** `documento.sensivel.ler`.
 *
 * A matriz semeada não tem perfil com `documento.analisar` e sem
 * `documento.sensivel.ler`, e dois casos adiante existem justamente porque a
 * seção 6.6 deixa a Flex remontar a matriz. O contexto guarda o conjunto de
 * permissões lido na criação (`contextoDaSessao`), então ele nasce uma vez, com
 * a permissão revogada, e a revogação é desfeita em seguida — nenhum outro
 * caso do arquivo vê a matriz alterada.
 */
let ctxComercialSemSensivel: Contexto;
/**
 * Papel de laboratório: Financeiro **sem** `preco.ler`.
 *
 * Nasce pelo mesmo motivo do de cima, e serve às guardas de função que entregam
 * valor exigindo só `contrato.ler` ou `proposta.ler`. Usar um papel semeado ali
 * provaria pouco: SUPORTE e TECNICO são recusados pela falta de `contrato.ler`
 * antes de a guarda de preço ser alcançada — o teste passaria com a guarda
 * removida.
 */
let ctxFinanceiroSemPreco: Contexto;
/** Comercial **sem** `documento.ler`, para a guarda nova de `analisarDocumento`. */
let ctxComercialSemLeitura: Contexto;
/** Comercial **sem** `proposta.ler`, para a guarda nova das mutações de montagem. */
let ctxComercialSemLeituraDeProposta: Contexto;
let massa: {
  propostaAceitaId: string;
  propostaEmMontagemId: string;
  contratoId: string;
  dossieSensivelId: string;
  versaoSensivelId: string;
  dossieComumId: string;
  versaoComumId: string;
  /** Item da proposta em montagem: alvo de `atualizarItem` e `removerItem`. */
  itemId: string;
  /** Interação (tarefa) do lead: alvo de `atualizarStatusTarefa` e da exclusão. */
  interacaoId: string;
};

/**
 * Massa mínima para que toda porta tenha dado de verdade para alcançar.
 *
 * Importa que exista: sem a linha, a leitura devolve `null` **antes** da
 * guarda e a matriz marcaria "permitido" para quem na verdade nem chegou lá.
 */
before(async () => {
  cenario = cenarioDuasEmpresas();
  const db = cenario.db;

  ctxDe = Object.fromEntries(
    PAPEIS.map((papel) => [papel, ctxComPapel(db, papel)]),
  ) as Record<Papel, Contexto>;

  db.run(
    `INSERT INTO leads (id, organization_id, protocolo, status, status_em, enviado_em,
                        razao_social, cnpj, representante_nome, representante_cpf,
                        criado_em, atualizado_em)
     VALUES (?, ?, 'FX-2026-0001', 'NEGOCIACAO', ?, ?, 'Alfa Leilões Ltda', '11111111000191',
             'Ana Pereira', ?, ?, ?)`,
    [LEAD, ORG, AGORA, AGORA, CPF, AGORA, AGORA],
  );

  // Dois dossiês: um de tipo sensível (contrato social) e um de tipo comum
  // (cartão CNPJ). O recorte da 6.6 só é visível com os dois lado a lado.
  const sensivel = await enviarDocumento(
    db,
    cenario.ctxClienteA,
    {
      chaveTipo: 'CONTRATO_SOCIAL',
      arquivo: {
        nomeOriginal: 'contrato-social.pdf',
        tipoMime: 'application/pdf',
        conteudo: new TextEncoder().encode('%PDF-1.7\nsocietario\n%%EOF\n'),
      },
    },
    { ...CTX_ESCRITA, origem: { area: 'CENTRAL', ip: '198.51.100.7', userAgent: 'teste' }, agora: T0, antivirus: criarAntivirusDev() },
  );
  assert.equal(sensivel.ok, true, JSON.stringify(sensivel));
  if (!sensivel.ok) throw new Error('inalcançável');

  const comum = await enviarDocumento(
    db,
    cenario.ctxClienteA,
    {
      chaveTipo: 'CARTAO_CNPJ',
      arquivo: {
        nomeOriginal: 'cartao-cnpj.pdf',
        tipoMime: 'application/pdf',
        conteudo: new TextEncoder().encode('%PDF-1.7\ncadastral\n%%EOF\n'),
      },
    },
    { ...CTX_ESCRITA, origem: { area: 'CENTRAL', ip: '198.51.100.7', userAgent: 'teste' }, agora: T0, antivirus: criarAntivirusDev() },
  );
  assert.equal(comum.ok, true, JSON.stringify(comum));
  if (!comum.ok) throw new Error('inalcançável');

  const propostaAceitaId = await propostaAceita();
  const contrato = converterPropostaEmContrato(
    db,
    cenario.ctxFlex,
    { organizacao: ORG, propostaId: propostaAceitaId },
    em(OUTRO_DIA),
  );
  assert.equal(contrato.ok, true, JSON.stringify(contrato));
  if (!contrato.ok) throw new Error('inalcançável');

  const emMontagem = criarProposta(
    db,
    cenario.ctxFlex,
    { organizacao: ORG, titulo: 'Proposta em montagem', leadId: LEAD },
    CTX_ESCRITA,
  );
  assert.equal(emMontagem.ok, true, JSON.stringify(emMontagem));
  if (!emMontagem.ok) throw new Error('inalcançável');

  // Um item e uma tarefa de verdade: as portas de editar e remover precisam de
  // alvo existente, senão a recusa por permissão seria indistinguível de
  // "não encontrei a linha".
  const itemDaMontagem = adicionarItem(
    db,
    cenario.ctxFlex,
    {
      organizacao: ORG,
      propostaId: emMontagem.propostaId,
      categoria: 'IMPLANTACAO',
      recorrencia: 'UNICA',
      descricao: 'Implantação',
      valorUnitarioCentavos: 500_000,
    },
    CTX_ESCRITA,
  );
  assert.equal(itemDaMontagem.ok, true, JSON.stringify(itemDaMontagem));

  const tarefa = registrarInteracao(
    db,
    cenario.ctxFlex,
    {
      organizacao: ORG,
      leadId: LEAD,
      tipo: 'TAREFA',
      assunto: 'Retornar a ligação',
      descricao: 'Confirmar a data da reunião.',
    },
    CTX_ESCRITA,
  );
  assert.equal(tarefa.ok, true, JSON.stringify(tarefa));
  if (!tarefa.ok) throw new Error('inalcançável');

  const item = db.one<{ id: string }>(
    `SELECT i.id FROM proposta_itens i
       JOIN proposta_versoes v ON v.id = i.versao_id
      WHERE v.proposta_id = ? AND v.atual = 1
      ORDER BY i.ordem LIMIT 1`,
    [emMontagem.propostaId],
  );
  assert.ok(item, 'a proposta em montagem precisa de um item');

  massa = {
    itemId: item.id,
    interacaoId: tarefa.interacaoId,
    propostaAceitaId,
    propostaEmMontagemId: emMontagem.propostaId,
    contratoId: contrato.contratoId,
    dossieSensivelId: sensivel.documentoId,
    versaoSensivelId: sensivel.versaoId,
    dossieComumId: comum.documentoId,
    versaoComumId: comum.versaoId,
  };

  db.run(
    "DELETE FROM role_permissions WHERE role_id = 'rol_comercial' AND permission_id = 'per_doc_sensivel'",
  );
  ctxComercialSemSensivel = ctxComPapel(db, 'COMERCIAL', ORG, { sufixo: 'sem_sensivel' });
  db.run(
    "INSERT OR IGNORE INTO role_permissions (role_id, permission_id) VALUES ('rol_comercial', 'per_doc_sensivel')",
  );

  db.run(
    "DELETE FROM role_permissions WHERE role_id = 'rol_financeiro' AND permission_id = 'per_preco_ler'",
  );
  ctxFinanceiroSemPreco = ctxComPapel(db, 'FINANCEIRO', ORG, { sufixo: 'sem_preco' });
  db.run(
    "INSERT OR IGNORE INTO role_permissions (role_id, permission_id) VALUES ('rol_financeiro', 'per_preco_ler')",
  );

  for (const [chave, alvo] of [
    ['per_doc_ler', 'leitura'],
    ['per_proposta_ler', 'leitura_proposta'],
  ] as const) {
    db.run(
      'DELETE FROM role_permissions WHERE role_id = ? AND permission_id = ?',
      ['rol_comercial', chave],
    );
    const ctx = ctxComPapel(db, 'COMERCIAL', ORG, { sufixo: `sem_${alvo}` });
    if (alvo === 'leitura') ctxComercialSemLeitura = ctx;
    else ctxComercialSemLeituraDeProposta = ctx;
    db.run(
      'INSERT OR IGNORE INTO role_permissions (role_id, permission_id) VALUES (?, ?)',
      ['rol_comercial', chave],
    );
  }
});

after(() => {
  armazenamento.limpar();
  cenario.db.close();
});

/** Proposta montada, enviada e aceita: ponto de partida da conversão. */
async function propostaAceita(): Promise<string> {
  const db = cenario.db;
  const criada = criarProposta(
    db,
    cenario.ctxFlex,
    { organizacao: ORG, titulo: 'Plataforma de leilões — plano Alfa', leadId: LEAD },
    CTX_ESCRITA,
  );
  assert.equal(criada.ok, true, JSON.stringify(criada));
  if (!criada.ok) throw new Error('inalcançável');

  const condicoes = definirCondicoes(
    db,
    cenario.ctxFlex,
    {
      organizacao: ORG,
      propostaId: criada.propostaId,
      prazoMeses: 24,
      fidelidadeMeses: 12,
      periodicidade: 'MENSAL',
      diaVencimento: 10,
      condicoesPagamento: 'Boleto, com 5 dias úteis de carência.',
      indiceReajuste: 'IPCA',
      reajustePeriodicidadeMeses: 12,
      escopo: 'Plataforma de leilões judiciais, com dois ambientes.',
      observacoes: null,
      validaAte: '2026-12-31',
    },
    CTX_ESCRITA,
  );
  assert.equal(condicoes.ok, true, JSON.stringify(condicoes));

  const item = adicionarItem(
    db,
    cenario.ctxFlex,
    {
      organizacao: ORG,
      propostaId: criada.propostaId,
      categoria: 'MENSALIDADE',
      recorrencia: 'MENSAL',
      descricao: 'Mensalidade da plataforma',
      valorUnitarioCentavos: 250_000,
    },
    CTX_ESCRITA,
  );
  assert.equal(item.ok, true, JSON.stringify(item));

  const envio = await enviarProposta(
    db,
    cenario.ctxFlex,
    { organizacao: ORG, propostaId: criada.propostaId },
    em(MAIS_TARDE),
  );
  assert.equal(envio.ok, true, JSON.stringify(envio));

  const decisao = registrarDecisaoDaProposta(
    db,
    cenario.ctxFlex,
    { organizacao: ORG, propostaId: criada.propostaId, decisao: 'ACEITA' },
    em(OUTRO_DIA),
  );
  assert.equal(decisao.ok, true, JSON.stringify(decisao));
  return criada.propostaId;
}

/**
 * Rodou e foi recusada **por permissão**?
 *
 * Só `PermissaoNegadaError` e `EscopoIncorretoError` contam. Erro de regra de
 * negócio é deixado passar de propósito: ele significa que a porta abriu e a
 * chamada morreu adiante, o que para esta matriz é "permitido".
 */
async function recusouPorPermissao(executar: () => unknown | Promise<unknown>): Promise<boolean> {
  try {
    await executar();
    return false;
  } catch (erro) {
    if (erro instanceof PermissaoNegadaError || erro instanceof EscopoIncorretoError) return true;
    return false;
  }
}

type Porta = {
  /** Nome como ele aparece na falha do teste. */
  nome: string;
  /** Os papéis que a seção 6.6 autoriza nesta porta. Os outros têm de ser recusados. */
  permite: Papel[];
  executar: (ctx: Contexto) => unknown | Promise<unknown>;
};

const SO_ADMIN: Papel[] = ['ADMIN_MASTER'];
const COMERCIAL_E_ADMIN: Papel[] = ['ADMIN_MASTER', 'COMERCIAL'];
const COM_PRECO: Papel[] = ['ADMIN_MASTER', 'COMERCIAL', 'FINANCEIRO'];
/**
 * Os três papéis que abrem documento sensível. O conjunto coincide com
 * `COM_PRECO` hoje, e as duas constantes existem separadas de propósito: a
 * regra do CPF é `cliente.ler` + `documento.sensivel.ler` (D-175), não preço, e
 * reusar o nome errado faria a matriz afirmar a regra errada.
 */
const COM_SENSIVEL: Papel[] = ['ADMIN_MASTER', 'COMERCIAL', 'FINANCEIRO'];
const TODOS: Papel[] = [...PAPEIS];

/**
 * As portas da superfície comercial, agrupadas por permissão exigida.
 *
 * `permite` é afirmação da especificação, não cópia da implementação: é por
 * isso que ela é escrita à mão e não derivada do catálogo. Se alguém afrouxar
 * uma guarda no código, a matriz discorda.
 */
const PORTAS: Porta[] = [
  // --- CRM: atrás de `lead.ler` / `lead.editar` / `lead.atribuir` -----------
  {
    nome: 'listarInteressados (fila do CRM)',
    permite: COMERCIAL_E_ADMIN,
    executar: (ctx) => listarInteressados(cenario.db, ctx, filtroDaUrl()),
  },
  {
    nome: 'contagemPorRecorte (abas da fila)',
    permite: COMERCIAL_E_ADMIN,
    executar: (ctx) => contagemPorRecorte(cenario.db, ctx, filtroDaUrl()),
  },
  {
    nome: 'fichaDoInteressado',
    permite: COMERCIAL_E_ADMIN,
    executar: (ctx) => fichaDoInteressado(cenario.db, ctx, LEAD),
  },
  {
    nome: 'funilDoCrm',
    permite: COMERCIAL_E_ADMIN,
    executar: (ctx) => funilDoCrm(cenario.db, ctx, DEPOIS),
  },
  {
    nome: 'historicoDoLead',
    permite: COMERCIAL_E_ADMIN,
    executar: (ctx) => historicoDoLead(cenario.db, ctx, LEAD, ORG),
  },
  {
    nome: 'resumoDeInteracoes',
    permite: COMERCIAL_E_ADMIN,
    executar: (ctx) => resumoDeInteracoes(cenario.db, ctx, LEAD, ORG),
  },
  {
    nome: 'historicoDeAtribuicoes',
    permite: COMERCIAL_E_ADMIN,
    executar: (ctx) => historicoDeAtribuicoes(cenario.db, ctx, LEAD, ORG),
  },
  {
    nome: 'responsaveisPossiveis',
    permite: COMERCIAL_E_ADMIN,
    executar: (ctx) => responsaveisPossiveis(cenario.db, ctx),
  },
  {
    nome: 'classificarLead',
    permite: COMERCIAL_E_ADMIN,
    executar: (ctx) =>
      classificarLead(
        cenario.db,
        ctx,
        { organizacao: ORG, leadId: LEAD, classificacao: 'QUENTE' },
        em(DEPOIS),
      ),
  },
  {
    nome: 'atribuirResponsavel',
    permite: COMERCIAL_E_ADMIN,
    executar: (ctx) =>
      atribuirResponsavel(
        cenario.db,
        ctx,
        { organizacao: ORG, leadId: LEAD, responsavelUserId: 'usr_f' },
        em(DEPOIS),
      ),
  },
  {
    nome: 'registrarOrigem',
    permite: COMERCIAL_E_ADMIN,
    executar: (ctx) =>
      registrarOrigem(
        cenario.db,
        ctx,
        { organizacao: ORG, leadId: LEAD, canal: 'INDICACAO', campanha: null },
        em(DEPOIS),
      ),
  },
  {
    nome: 'registrarInteracao',
    permite: COMERCIAL_E_ADMIN,
    executar: (ctx) =>
      registrarInteracao(
        cenario.db,
        ctx,
        { organizacao: ORG, leadId: LEAD, tipo: 'NOTA', assunto: 'Nota', descricao: 'Texto.' },
        em(DEPOIS),
      ),
  },
  {
    nome: 'moverEtapa',
    permite: COMERCIAL_E_ADMIN,
    executar: (ctx) =>
      moverEtapa(
        cenario.db,
        ctx,
        { organizacao: ORG, leadId: LEAD, para: 'NEGOCIACAO' },
        em(DEPOIS),
      ),
  },
  {
    nome: 'definirPrevisaoFechamento',
    permite: COMERCIAL_E_ADMIN,
    executar: (ctx) =>
      definirPrevisaoFechamento(
        cenario.db,
        ctx,
        { organizacao: ORG, leadId: LEAD, previsaoFechamentoEm: '2026-12-20' },
        em(DEPOIS),
      ),
  },

  // --- Clientes: `cliente.ler` é dos cinco; o CPF não ----------------------
  {
    nome: 'carteiraDeClientes',
    permite: TODOS,
    executar: (ctx) => carteiraDeClientes(cenario.db, ctx, filtroDaCarteira()),
  },
  {
    nome: 'fichaDoCliente',
    permite: TODOS,
    executar: (ctx) => fichaDoCliente(cenario.db, ctx, ORG),
  },
  {
    nome: 'revelarCpfDoRepresentante (documento.sensivel.ler)',
    permite: COM_SENSIVEL,
    executar: (ctx) =>
      revelarCpfDoRepresentante(
        cenario.db,
        ctx,
        { organizacao: ORG },
        { ...CTX_ESCRITA, de: 'FICHA_CLIENTE' },
      ),
  },

  // --- Documentos: leitura, análise e catálogo -----------------------------
  {
    nome: 'visaoDaAnalise (documento.ler)',
    permite: ['ADMIN_MASTER', 'COMERCIAL', 'FINANCEIRO', 'SUPORTE'],
    executar: (ctx) => visaoDaAnalise(cenario.db, ctx, LEAD, ORG),
  },
  {
    nome: 'analisarDocumento (documento.analisar)',
    permite: COMERCIAL_E_ADMIN,
    executar: (ctx) =>
      analisarDocumento(
        cenario.db,
        ctx,
        { organizacao: ORG, versaoId: massa.versaoComumId, leadId: LEAD, decisao: 'APROVADO' },
        em(DEPOIS),
      ),
  },
  {
    nome: 'criarTipoDocumento (catalogo_documento.gerenciar)',
    permite: SO_ADMIN,
    executar: (ctx) =>
      criarTipoDocumento(
        cenario.db,
        ctx,
        {
          chave: `TIPO_${Math.abs(ctx.userId.length * 7)}`,
          nome: 'Tipo de teste',
          obrigatoriedade: 'OPCIONAL',
          escopo: 'EMPRESA',
          ordem: 900,
        },
        em(DEPOIS),
      ),
  },

  // --- Propostas e contratos: tudo atrás de `preco.ler` --------------------
  {
    nome: 'visaoDaProposta (proposta.ler + preco.ler)',
    permite: COM_PRECO,
    executar: (ctx) => visaoDaProposta(cenario.db, ctx, massa.propostaAceitaId, DEPOIS),
  },
  {
    nome: 'propostasDoLead (lista com valor)',
    permite: COM_PRECO,
    executar: (ctx) => propostasDoLead(cenario.db, ctx, LEAD, ORG),
  },
  {
    nome: 'criarProposta (proposta.editar + preco.ler)',
    permite: COMERCIAL_E_ADMIN,
    executar: (ctx) =>
      criarProposta(
        cenario.db,
        ctx,
        { organizacao: ORG, titulo: 'Proposta da matriz', leadId: LEAD },
        em(DEPOIS),
      ),
  },
  {
    nome: 'definirCondicoes',
    permite: COMERCIAL_E_ADMIN,
    executar: (ctx) =>
      definirCondicoes(
        cenario.db,
        ctx,
        {
          organizacao: ORG,
          propostaId: massa.propostaEmMontagemId,
          prazoMeses: 12,
          fidelidadeMeses: 0,
          periodicidade: 'MENSAL',
          diaVencimento: 5,
          condicoesPagamento: 'Boleto.',
          indiceReajuste: 'IPCA',
          reajustePeriodicidadeMeses: 12,
          escopo: 'Escopo de teste da matriz de papéis.',
          observacoes: null,
          validaAte: '2026-12-31',
        },
        em(DEPOIS),
      ),
  },
  {
    nome: 'adicionarItem (valor unitário)',
    permite: COMERCIAL_E_ADMIN,
    executar: (ctx) =>
      adicionarItem(
        cenario.db,
        ctx,
        {
          organizacao: ORG,
          propostaId: massa.propostaEmMontagemId,
          categoria: 'MENSALIDADE',
          recorrencia: 'MENSAL',
          descricao: 'Item da matriz',
          valorUnitarioCentavos: 1_000,
        },
        em(DEPOIS),
      ),
  },
  {
    nome: 'enviarProposta',
    permite: COMERCIAL_E_ADMIN,
    executar: (ctx) =>
      enviarProposta(
        cenario.db,
        ctx,
        { organizacao: ORG, propostaId: massa.propostaEmMontagemId },
        em(DEPOIS),
      ),
  },
  {
    nome: 'registrarDecisaoDaProposta',
    permite: COMERCIAL_E_ADMIN,
    executar: (ctx) =>
      registrarDecisaoDaProposta(
        cenario.db,
        ctx,
        { organizacao: ORG, propostaId: massa.propostaEmMontagemId, decisao: 'RECUSADA' },
        em(DEPOIS),
      ),
  },
  {
    nome: 'visaoDoContrato (contrato.ler + preco.ler + proposta.ler)',
    permite: COM_PRECO,
    executar: (ctx) => visaoDoContrato(cenario.db, ctx, massa.contratoId),
  },
  {
    nome: 'montagemDaProposta (leitura do construtor)',
    permite: COM_PRECO,
    executar: (ctx) => montagemDaProposta(cenario.db, ctx, massa.propostaEmMontagemId, ORG, DEPOIS),
  },
  {
    nome: 'atualizarProposta (título e responsável)',
    permite: COMERCIAL_E_ADMIN,
    executar: (ctx) =>
      atualizarProposta(
        cenario.db,
        ctx,
        { organizacao: ORG, propostaId: massa.propostaEmMontagemId, titulo: 'Outro título' },
        em(DEPOIS),
      ),
  },
  {
    nome: 'atualizarItem (valor unitário de uma linha)',
    permite: COMERCIAL_E_ADMIN,
    executar: (ctx) =>
      atualizarItem(
        cenario.db,
        ctx,
        {
          organizacao: ORG,
          propostaId: massa.propostaEmMontagemId,
          itemId: massa.itemId,
          categoria: 'MENSALIDADE',
          recorrencia: 'MENSAL',
          descricao: 'Item editado',
          valorUnitarioCentavos: 2_000,
        },
        em(DEPOIS),
      ),
  },
  {
    nome: 'removerItem',
    permite: COMERCIAL_E_ADMIN,
    executar: (ctx) =>
      removerItem(
        cenario.db,
        ctx,
        { organizacao: ORG, propostaId: massa.propostaEmMontagemId, itemId: massa.itemId },
        em(DEPOIS),
      ),
  },
  {
    nome: 'abrirVersaoNova (revisão da proposta)',
    permite: COMERCIAL_E_ADMIN,
    executar: (ctx) =>
      abrirVersaoNova(
        cenario.db,
        ctx,
        { organizacao: ORG, propostaId: massa.propostaEmMontagemId },
        em(DEPOIS),
      ),
  },
  {
    nome: 'contratoDaProposta (devolve o total)',
    permite: COM_PRECO,
    executar: (ctx) => contratoDaProposta(cenario.db, ctx, massa.propostaAceitaId, ORG),
  },
  {
    nome: 'versaoAtualDoContrato (condições herdadas)',
    permite: COM_PRECO,
    executar: (ctx) => versaoAtualDoContrato(cenario.db, ctx, massa.contratoId, ORG),
  },
  {
    nome: 'contratoDaEquipe (sem valor: contrato.ler basta)',
    permite: COM_PRECO,
    executar: (ctx) => contratoDaEquipe(cenario.db, ctx, massa.contratoId, ORG),
  },
  {
    nome: 'aceitantesPossiveis',
    permite: COM_PRECO,
    executar: (ctx) => aceitantesPossiveis(cenario.db, ctx, ORG),
  },
  {
    nome: 'enviarContrato (congela e gera o documento com os totais)',
    permite: COMERCIAL_E_ADMIN,
    executar: (ctx) =>
      enviarContrato(cenario.db, ctx, { organizacao: ORG, contratoId: massa.contratoId }, em(DEPOIS)),
  },
  {
    nome: 'registrarAceitePeloPainel',
    permite: COMERCIAL_E_ADMIN,
    executar: (ctx) =>
      registrarAceitePeloPainel(
        cenario.db,
        ctx,
        { organizacao: ORG, contratoId: massa.contratoId, aceitanteUserId: 'usr_a' },
        em(DEPOIS),
      ),
  },

  // --- Clientes e CRM: escrita que a matriz não cobria ---------------------
  {
    nome: 'promoverLeadACliente (cliente.editar)',
    permite: COMERCIAL_E_ADMIN,
    executar: (ctx) =>
      promoverLeadACliente(cenario.db, ctx, { organizacao: ORG, leadId: LEAD }, em(DEPOIS)),
  },
  {
    nome: 'mudarStatusCliente (cliente.editar)',
    permite: COMERCIAL_E_ADMIN,
    executar: (ctx) =>
      mudarStatusCliente(
        cenario.db,
        ctx,
        { organizacao: ORG, para: 'EM_IMPLANTACAO' },
        em(DEPOIS),
      ),
  },
  {
    nome: 'atualizarStatusTarefa (lead.editar)',
    permite: COMERCIAL_E_ADMIN,
    executar: (ctx) =>
      atualizarStatusTarefa(
        cenario.db,
        ctx,
        { organizacao: ORG, leadId: LEAD, interacaoId: massa.interacaoId, status: 'CONCLUIDA' },
        em(DEPOIS),
      ),
  },
  {
    nome: 'excluirInteracao (lead.editar)',
    permite: COMERCIAL_E_ADMIN,
    executar: (ctx) =>
      excluirInteracao(
        cenario.db,
        ctx,
        {
          organizacao: ORG,
          leadId: LEAD,
          interacaoId: massa.interacaoId,
          motivo: 'Registro em duplicidade.',
        },
        em(DEPOIS),
      ),
  },
  {
    nome: 'editarTipoDocumento (catalogo_documento.gerenciar)',
    permite: SO_ADMIN,
    executar: (ctx) =>
      editarTipoDocumento(
        cenario.db,
        ctx,
        {
          tipoId: 'tpd_comprovante_endereco',
          nome: 'Comprovante de endereço empresarial',
          obrigatoriedade: 'CONDICIONAL',
          descricao: 'Texto editado pela matriz de papéis.',
        },
        em(DEPOIS),
      ),
  },
  {
    nome: 'converterPropostaEmContrato (contrato.editar)',
    permite: COMERCIAL_E_ADMIN,
    executar: (ctx) =>
      converterPropostaEmContrato(
        cenario.db,
        ctx,
        { organizacao: ORG, propostaId: massa.propostaAceitaId },
        em(DEPOIS),
      ),
  },
];

describe('matriz de papéis do Painel comercial (seção 6.6)', () => {
  for (const porta of PORTAS) {
    test(porta.nome, async () => {
      for (const papel of PAPEIS) {
        const recusou = await recusouPorPermissao(() => porta.executar(ctxDe[papel]));
        const deveriaRecusar = !porta.permite.includes(papel);
        assert.equal(
          recusou,
          deveriaRecusar,
          deveriaRecusar
            ? `${papel} alcançou ${porta.nome} e a seção 6.6 não o autoriza`
            : `${papel} foi recusado por permissão em ${porta.nome}, e deveria alcançar`,
        );
      }
    });
  }

  test('a matriz cobre os cinco papéis em toda porta', () => {
    for (const porta of PORTAS) {
      for (const papel of porta.permite) {
        assert.ok(PAPEIS.includes(papel), `papel desconhecido em ${porta.nome}: ${papel}`);
      }
    }
    // Sem folga de propósito: o número é o que existe hoje, e porta removida
    // ou acrescentada tem de passar por aqui. Com folga, a matriz perderia uma
    // porta em silêncio — foi o que a revisão da 3.15 achou na primeira versão.
    assert.equal(PORTAS.length, 45, 'a matriz mudou de tamanho: atualize o número junto');
  });
});

describe('preço e documento sensível: recortar, não recusar (seção 6.6)', () => {
  test('sem preco.ler, nenhuma porta de proposta ou contrato abre', async () => {
    const comValor = PORTAS.filter((p) => /proposta|contrato|Item|Condicoes|preco/i.test(p.nome));
    assert.ok(comValor.length >= 8, 'a lista de portas com valor encolheu');
    for (const porta of comValor) {
      for (const papel of ['SUPORTE', 'TECNICO'] as const) {
        assert.equal(
          await recusouPorPermissao(() => porta.executar(ctxDe[papel])),
          true,
          `${papel} alcançou ${porta.nome}, que mostra valor`,
        );
      }
    }
  });

  test('SUPORTE abre a análise e o dossiê sensível sai sem conteúdo', () => {
    const visao = visaoDaAnalise(cenario.db, ctxDe.SUPORTE, LEAD, ORG);
    const sensiveis = visao.grupos.filter((g) => g.sensivel);
    assert.ok(sensiveis.length > 0, 'a massa precisa de tipo sensível');

    const comDossie = sensiveis.filter((g) => g.dossies.length > 0);
    assert.ok(comDossie.length > 0, 'a massa precisa de dossiê de tipo sensível');

    for (const grupo of comDossie) {
      for (const dossie of grupo.dossies) {
        assert.equal(dossie.restrito, true, `${grupo.nome} deveria sair restrito ao suporte`);
        assert.equal(dossie.versoes.length, 0, 'nem a lista de versões sai no tipo restrito');
        assert.equal(dossie.atual, null, 'nem a versão atual sai no tipo restrito');
      }
    }

    // O nome do arquivo é conteúdo do documento: não pode estar em lugar
    // nenhum do que a tela recebe.
    assert.ok(
      !JSON.stringify(visao).includes('contrato-social.pdf'),
      'o nome do arquivo sensível chegou à tela do suporte',
    );

    // E o tipo comum continua inteiro: restringir não é apagar a tela.
    const comum = visao.grupos.find((g) => !g.sensivel && g.dossies.length > 0);
    assert.ok(comum, 'a massa precisa de dossiê de tipo comum');
    assert.equal(comum.dossies[0]?.restrito, false);
    assert.ok(comum.dossies[0]?.atual, 'o tipo comum continua com a versão atual');
  });

  test('ADMIN_MASTER vê o mesmo dossiê sensível inteiro', () => {
    const visao = visaoDaAnalise(cenario.db, ctxDe.ADMIN_MASTER, LEAD, ORG);
    assert.ok(
      JSON.stringify(visao).includes('contrato-social.pdf'),
      'o administrador master deveria ver o nome do arquivo',
    );
  });

  test('sem documento.sensivel.ler não sai link do documento sensível', () => {
    for (const papel of ['SUPORTE', 'TECNICO'] as const) {
      const link = emitirLinkDeDocumento(
        cenario.db,
        ctxDe[papel],
        { documentoId: massa.dossieSensivelId, versaoId: massa.versaoSensivelId, acao: 'VISUALIZACAO' },
        CTX_ESCRITA,
        { organizacao: ORG },
      );
      assert.equal(link.ok, false, `${papel} recebeu link de documento sensível`);
      // Suporte tem `documento.ler` e para no filtro de sensibilidade; técnico
      // não tem nem `documento.ler`, e para antes. Os dois motivos são a
      // recusa que a 6.6 pede, e distingui-los é o que se investiga depois.
      assert.equal(
        link.ok === false && link.motivo,
        papel === 'SUPORTE' ? 'sem_permissao_sensivel' : 'sem_permissao',
      );
    }
  });

  test('o bilhete do documento sensível não vale na mão de quem não pode abri-lo', async () => {
    const emissao = emitirLinkDeDocumento(
      cenario.db,
      ctxDe.ADMIN_MASTER,
      { documentoId: massa.dossieSensivelId, versaoId: massa.versaoSensivelId, acao: 'VISUALIZACAO' },
      CTX_ESCRITA,
      { organizacao: ORG },
    );
    assert.equal(emissao.ok, true, JSON.stringify(emissao));
    if (!emissao.ok) throw new Error('inalcançável');

    // O passo 2 confere a permissão de novo: bilhete emitido por quem pode não
    // transforma em leitor quem não pode.
    const entrega = await entregarDocumento(
      cenario.db,
      ctxDe.SUPORTE,
      emissao.token,
      CTX_ESCRITA,
      { organizacao: ORG },
    );
    assert.equal(entrega.ok, false, 'o suporte entregou o arquivo sensível com bilhete de outro');
    assert.equal(entrega.ok === false && entrega.motivo, 'sem_permissao_sensivel');
  });

  test('a trilha da ficha do cliente não entrega valor comercial sem preco.ler', () => {
    // A trilha guarda uma linha por campo alterado, com o valor cru: a
    // mensalidade, o desconto e as condições de pagamento passam por ali.
    // Sem `preco.ler` a linha continua (a atividade existiu) e o par de
    // valores sai nulo, marcado como restrito.
    const ENTIDADES = ['propostas', 'proposta_versoes', 'proposta_itens', 'contratos', 'contrato_versoes'];

    const comercial = fichaDoCliente(cenario.db, ctxDe.COMERCIAL, ORG);
    assert.ok(comercial);
    const doComercial = comercial.atividades.filter((a) => ENTIDADES.includes(a.entidade));
    assert.ok(doComercial.length > 0, 'a massa precisa de alteração de proposta ou contrato');
    assert.ok(
      doComercial.some((a) => a.valorNovo !== null),
      'o comercial deveria ver o par de valores',
    );

    // Campos de proposta e contrato que não são dinheiro: a mudança de estado
    // continua legível, porque esconder `RASCUNHO → ENVIADA` faria a tela
    // avisar de uma omissão que não houve.
    const SEM_VALOR = ['status', 'titulo', 'responsavel_user_id', 'atual'];
    const comCampo = doComercial.filter((a) => a.campo !== null);
    assert.ok(
      comCampo.some((a) => SEM_VALOR.includes(String(a.campo))),
      'a massa precisa de mudança de estado de proposta',
    );
    assert.ok(
      comCampo.some((a) => !SEM_VALOR.includes(String(a.campo))),
      'a massa precisa de alteração de condição ou de valor',
    );

    for (const papel of ['SUPORTE', 'TECNICO'] as const) {
      const ficha = fichaDoCliente(cenario.db, ctxDe[papel], ORG);
      assert.ok(ficha);
      const porId = new Map(ficha.atividades.map((a) => [a.id, a]));
      assert.ok(
        doComercial.every((a) => porId.has(a.id)),
        `a trilha comercial deveria aparecer inteira ao ${papel}: a atividade existiu`,
      );

      for (const referencia of comCampo) {
        const linha = porId.get(referencia.id);
        assert.ok(linha);
        if (SEM_VALOR.includes(String(referencia.campo))) {
          assert.equal(linha.campo, referencia.campo, `${referencia.campo} não é preço`);
          assert.equal(linha.valorNovo, referencia.valorNovo);
          assert.equal(linha.valoresRestritos, false);
          continue;
        }
        assert.equal(linha.valorAnterior, null, `valor anterior comercial vazou ao ${papel}`);
        assert.equal(linha.valorNovo, null, `valor novo comercial vazou ao ${papel}`);
        assert.equal(linha.campo, null, `o nome do campo comercial vazou ao ${papel}`);
        assert.equal(linha.valoresRestritos, true, 'a tela precisa saber que houve omissão');
      }
    }

    // O valor em centavos do item da proposta não está em lugar nenhum da
    // ficha do suporte, nem num campo que a varredura por entidade perdesse.
    const doSuporte = fichaDoCliente(cenario.db, ctxDe.SUPORTE, ORG);
    assert.ok(doSuporte);
    assert.ok(
      !JSON.stringify(doSuporte).includes('250000'),
      'a mensalidade em centavos saiu na ficha do suporte',
    );
  });

  test('SUPORTE e TECNICO abrem a ficha do cliente sem o conteúdo sensível', () => {
    for (const papel of ['SUPORTE', 'TECNICO'] as const) {
      const ficha = fichaDoCliente(cenario.db, ctxDe[papel], ORG);
      assert.ok(ficha, `${papel} deveria abrir a ficha do cliente`);

      // Nenhum dos onze dígitos do CPF em lugar nenhum da ficha.
      assert.ok(!JSON.stringify(ficha).includes(CPF), `o CPF inteiro saiu na ficha do ${papel}`);
      // Nem o nome do arquivo sensível, que já conta o conteúdo do documento.
      assert.ok(
        !JSON.stringify(ficha).includes('contrato-social.pdf'),
        `nome de arquivo sensível na ficha do ${papel}`,
      );

      // Técnico não tem nem `documento.ler`: o bloco inteiro sai restrito, com
      // motivo. Suporte tem, e recebe o metadado do dossiê sensível sem o
      // nome do arquivo — restringir não é apagar.
      if (papel === 'TECNICO') {
        assert.equal(ficha.documentos.disponivel, false);
        continue;
      }
      assert.equal(ficha.documentos.disponivel, true);
      if (!ficha.documentos.disponivel) throw new Error('inalcançável');

      const sensiveis = ficha.documentos.itens.filter((d) => d.sensivel);
      assert.ok(sensiveis.length > 0, 'a massa precisa de dossiê sensível na ficha');
      for (const item of sensiveis) {
        assert.equal(item.nomeArquivo, null, 'o nome do arquivo sensível saiu na ficha do suporte');
      }
    }
  });

  test('a ficha do interessado nunca devolve o CPF inteiro, nem ao admin', () => {
    const ficha = fichaDoInteressado(cenario.db, ctxDe.ADMIN_MASTER, LEAD);
    assert.ok(ficha);
    assert.ok(!JSON.stringify(ficha).includes(CPF), 'o CPF inteiro saiu na ficha do interessado');
    assert.ok(ficha.representanteCpfMascarado?.includes('*'));
  });

  test('o dossiê sensível continua alcançável por quem tem a permissão', () => {
    const link = emitirLinkDeDocumento(
      cenario.db,
      ctxDe.FINANCEIRO,
      { documentoId: massa.dossieSensivelId, versaoId: massa.versaoSensivelId, acao: 'VISUALIZACAO' },
      CTX_ESCRITA,
      { organizacao: ORG },
    );
    assert.equal(link.ok, true, JSON.stringify(link));
  });
});

describe('a navegação do Painel não oferece o que o papel não abre', () => {
  // A visão executiva abre a lista de quem tem `relatorio.ler`: administrador
  // master, comercial e financeiro (seed de `001`, tarefa 7.1). Técnico e
  // suporte não a veem — a rota existe e os recusa com uma frase, e um item de
  // menu que leva a "sem permissão" ensina errado o que o sistema faz.
  //
  // A ordem é a dos grupos do menu lateral (VISÃO, COMERCIAL, CLIENTES,
  // FINANCEIRO, OPERAÇÃO, GESTÃO). As notificações entram para todo papel do
  // Painel porque a página não pede permissão além da sessão — é a mesma rota
  // do sino. As três telas do financeiro além de contas a receber entram pela
  // mesma conferência que cada página faz: `financeiro.ler` para conciliação e
  // política, e `financeiro.ler` com `relatorio.ler` para os relatórios
  // financeiros.
  const esperado: Record<Papel, string[]> = {
    ADMIN_MASTER: [
      '/admin/dashboard',
      '/admin/notificacoes',
      '/admin/interessados',
      '/admin/funil',
      '/admin/clientes',
      '/admin/configuracoes/documentos',
      '/admin/financeiro',
      '/admin/financeiro/conciliacao',
      '/admin/financeiro/relatorios',
      '/admin/financeiro/politica',
      '/admin/infraestrutura',
      '/admin/implantacao',
      '/admin/releases',
      '/admin/suporte',
      // Os relatórios de gestão (6.10, tarefa 7.8) entram pela mesma
      // `relatorio.ler` da visão executiva: a lista das oito leituras é a mesma
      // para quem a tem, e o relatório que o perfil não pode abrir aparece
      // desabilitado dentro da tela, com o nome da permissão que falta.
      '/admin/relatorios',
      // A auditoria é do administrador master e de mais ninguém: `auditoria.ler`
      // é de área `PAINEL`, e ele é o único papel que recebe todas elas na
      // migração `001` (tarefa 7.5).
      '/admin/auditoria',
    ],
    COMERCIAL: [
      '/admin/dashboard',
      '/admin/notificacoes',
      '/admin/interessados',
      '/admin/funil',
      '/admin/clientes',
      '/admin/relatorios',
    ],
    // O financeiro entra para quem tem `financeiro.ler`: o papel financeiro e
    // o administrador master (tarefa 5.10).
    FINANCEIRO: [
      '/admin/dashboard',
      '/admin/notificacoes',
      '/admin/clientes',
      '/admin/financeiro',
      '/admin/financeiro/conciliacao',
      '/admin/financeiro/relatorios',
      '/admin/financeiro/politica',
      '/admin/relatorios',
    ],
    // A infraestrutura entra para quem tem `infra.ler`: técnico, suporte e
    // administrador master (migração `001`, tarefa 6.1). O suporte a vê porque
    // atender chamado sem saber se o ambiente está no ar é atender às cegas.
    //
    // A fila de suporte entra para quem tem `suporte.ler` no Painel: os mesmos
    // três (tarefa 6.13). O comercial e o financeiro não a veem — item de menu
    // que leva a uma tela de "sem permissão" ensina errado o que o sistema faz.
    //
    // A implantação entra junto da infraestrutura, e pelos mesmos três: ela
    // reaproveita `infra.ler` (tarefa 6.15, D-B53), porque é provisionamento.
    // Ver é uma coisa e mexer é outra — alterar exige `infra.editar`, que o
    // suporte não tem, e a ficha dele é somente leitura.
    //
    // As versões entram pela mesma `infra.ler` (tarefa 6.16): quem atende um
    // chamado precisa saber em que versão o ambiente do cliente está.
    // Cadastrar versão e agendar atualização exige `release.gerenciar`, que só
    // o técnico e o administrador master têm.
    SUPORTE: [
      '/admin/notificacoes',
      '/admin/clientes',
      '/admin/infraestrutura',
      '/admin/implantacao',
      '/admin/releases',
      '/admin/suporte',
    ],
    TECNICO: [
      '/admin/notificacoes',
      '/admin/clientes',
      '/admin/infraestrutura',
      '/admin/implantacao',
      '/admin/releases',
      '/admin/suporte',
    ],
  };

  for (const papel of PAPEIS) {
    test(papel, () => {
      const itens = navegacaoDoPainel(ctxDe[papel], '/admin').map((i) => i.href);
      assert.deepEqual(itens, esperado[papel]);
    });
  }
});

describe('a porta do Painel é só da equipe Flex', () => {
  test('sessão de cliente não alcança nenhuma porta da matriz', async () => {
    for (const porta of PORTAS) {
      assert.equal(
        await recusouPorPermissao(() => porta.executar(cenario.ctxClienteA)),
        true,
        `a sessão de cliente alcançou ${porta.nome}`,
      );
    }
  });

  test('a empresa Beta não alcança o dossiê da Alfa pela porta do documento', () => {
    // Pedir a organização da outra empresa não devolve "não encontrado": a
    // travessia é barrada antes da consulta, porque a organização de uma
    // sessão de cliente vem da sessão e não da requisição.
    assert.throws(
      () =>
        emitirLinkDeDocumento(
          cenario.db,
          cenario.ctxClienteB,
          {
            documentoId: massa.dossieSensivelId,
            versaoId: massa.versaoSensivelId,
            acao: 'VISUALIZACAO',
          },
          CTX_ESCRITA,
          { organizacao: ORG },
        ),
      AcessoCruzadoError,
    );

    // E sem pedir organização nenhuma, o recorte da sessão responde que o
    // dossiê da Alfa não existe para a Beta.
    const semPedir = emitirLinkDeDocumento(
      cenario.db,
      cenario.ctxClienteB,
      { documentoId: massa.dossieSensivelId, versaoId: massa.versaoSensivelId, acao: 'VISUALIZACAO' },
      CTX_ESCRITA,
    );
    assert.equal(semPedir.ok, false);
    assert.equal(semPedir.ok === false && semPedir.motivo, 'nao_encontrado');
  });
});

describe('guardas que a tela não pode sustentar sozinha (tarefa 3.15)', () => {
  test('sem documento.sensivel.ler, não se decide sobre documento sensível', async () => {
    const recusa = await analisarDocumento(
      cenario.db,
      ctxComercialSemSensivel,
      { organizacao: ORG, versaoId: massa.versaoSensivelId, leadId: LEAD, decisao: 'APROVADO' },
      em(DEPOIS),
    );
    assert.equal(recusa.ok, false, 'a decisão sobre documento restrito foi aceita');
    assert.equal(recusa.ok === false && recusa.motivo, 'sem_permissao_sensivel');

    // E o documento comum continua decidível pelo mesmo papel: a guarda é
    // sobre a sensibilidade do tipo, não sobre a função inteira.
    const comum = await analisarDocumento(
      cenario.db,
      ctxComercialSemSensivel,
      { organizacao: ORG, versaoId: massa.versaoComumId, leadId: LEAD, decisao: 'APROVADO' },
      em(DEPOIS),
    );
    assert.notEqual(
      comum.ok === false ? comum.motivo : null,
      'sem_permissao_sensivel',
      'o tipo comum foi barrado pela guarda do tipo sensível',
    );
  });

  test('o texto do pedido de complementação não sai no tipo restrito', async () => {
    // O pedido nasce da recusa, feita por quem pode abrir o arquivo.
    const recusa = await analisarDocumento(
      cenario.db,
      ctxDe.ADMIN_MASTER,
      {
        organizacao: ORG,
        versaoId: massa.versaoSensivelId,
        leadId: LEAD,
        decisao: 'REENVIAR',
        motivo: 'A página das assinaturas não veio, e a sócia Marina não consta no quadro.',
      },
      em(DEPOIS),
    );
    assert.equal(recusa.ok, true, JSON.stringify(recusa));

    const doAdmin = visaoDaAnalise(cenario.db, ctxDe.ADMIN_MASTER, LEAD, ORG);
    const grupoDoAdmin = doAdmin.grupos.find((g) => g.chave === 'CONTRATO_SOCIAL');
    assert.ok(grupoDoAdmin?.pendencias.length, 'a recusa deveria abrir pedido ao interessado');
    assert.match(String(grupoDoAdmin.pendencias[0]?.descricao), /assinaturas/);

    const restrita = visaoDaAnalise(cenario.db, ctxComercialSemSensivel, LEAD, ORG);
    const grupo = restrita.grupos.find((g) => g.chave === 'CONTRATO_SOCIAL');
    assert.ok(grupo?.pendencias.length, 'o pedido continua visível: o que sai é o texto');
    assert.equal(grupo.pendencias[0]?.descricao, null);
    assert.ok(
      !JSON.stringify(restrita).includes('Marina'),
      'o nome citado no pedido vazou pelo texto da pendência',
    );
  });

  test('contratoDaProposta exige preco.ler, e não a página que o chama', async () => {
    // O papel de laboratório tem `contrato.ler` e não tem `preco.ler`: é a
    // única combinação que alcança a guarda de preço. Com SUPORTE o teste
    // passaria mesmo sem ela, porque a falta de `contrato.ler` barra antes.
    assert.equal(
      await recusouPorPermissao(() =>
        contratoDaProposta(cenario.db, ctxFinanceiroSemPreco, massa.propostaAceitaId, ORG),
      ),
      true,
      'quem não tem preco.ler leu o total do contrato pela função de leitura',
    );

    // E quem tem as duas continua lendo: a guarda endureceu, não fechou.
    assert.equal(
      await recusouPorPermissao(() =>
        contratoDaProposta(cenario.db, ctxDe.FINANCEIRO, massa.propostaAceitaId, ORG),
      ),
      false,
    );
  });

  test('sem documento.ler, não se decide sobre documento nenhum', async () => {
    // `documento.analisar` é poder de decidir, `documento.ler` é poder de ver o
    // que se decide. Sem este caso a guarda nova não se distingue da ausência:
    // nenhum papel semeado tem a primeira sem a segunda.
    assert.equal(
      await recusouPorPermissao(() =>
        analisarDocumento(
          cenario.db,
          ctxComercialSemLeitura,
          { organizacao: ORG, versaoId: massa.versaoComumId, leadId: LEAD, decisao: 'APROVADO' },
          em(DEPOIS),
        ),
      ),
      true,
      'decidiu sobre documento sem poder abrir a lista',
    );
  });

  test('sem proposta.ler, a montagem recusa', async () => {
    // A guarda está na função (D-248): escrever começa lendo a versão atual, e
    // a trilha grava o valor anterior. A frase que a tela mostra no lugar do
    // erro de servidor é exercitada em `tests/e2e/proposta-painel.test.ts`,
    // onde a sessão e o CSRF de verdade existem.
    assert.equal(
      await recusouPorPermissao(() =>
        criarProposta(
          cenario.db,
          ctxComercialSemLeituraDeProposta,
          { organizacao: ORG, titulo: 'Proposta sem leitura', leadId: LEAD },
          em(DEPOIS),
        ),
      ),
      true,
      'montou proposta sem poder ler proposta',
    );
  });

  test('a equipe da Flex não atravessa para a empresa errada pelas portas de valor', async () => {
    // O operador da Flex atravessa organizações por ofício, e é por isso que a
    // organização é **parâmetro**: a porta tem de conferir que o alvo é dela.
    // Aqui o id é da Alfa e a organização pedida é da Beta.
    // A travessia legítima funciona: a organização sai do próprio alvo.
    assert.ok(visaoDaProposta(cenario.db, ctxDe.ADMIN_MASTER, massa.propostaAceitaId, DEPOIS));

    assert.equal(contratoDaEquipe(cenario.db, ctxDe.ADMIN_MASTER, massa.contratoId, cenario.orgB), null);
    assert.equal(
      versaoAtualDoContrato(cenario.db, ctxDe.ADMIN_MASTER, massa.contratoId, cenario.orgB),
      null,
    );
    assert.equal(contratoDaProposta(cenario.db, ctxDe.ADMIN_MASTER, massa.propostaAceitaId, cenario.orgB), null);
    assert.deepEqual(propostasDoLead(cenario.db, ctxDe.ADMIN_MASTER, LEAD, cenario.orgB), []);
    assert.equal(
      montagemDaProposta(cenario.db, ctxDe.ADMIN_MASTER, massa.propostaEmMontagemId, cenario.orgB, DEPOIS),
      null,
    );
  });

  test('a leitura da proposta e do contrato também exige preco.ler', async () => {
    for (const [nome, executar] of [
      ['visaoDaProposta', () => visaoDaProposta(cenario.db, ctxFinanceiroSemPreco, massa.propostaAceitaId, DEPOIS)],
      ['visaoDoContrato', () => visaoDoContrato(cenario.db, ctxFinanceiroSemPreco, massa.contratoId)],
      ['propostasDoLead', () => propostasDoLead(cenario.db, ctxFinanceiroSemPreco, LEAD, ORG)],
    ] as const) {
      assert.equal(
        await recusouPorPermissao(executar),
        true,
        `${nome} entregou valor a quem não tem preco.ler`,
      );
    }
  });
});

describe('o documento sensível que a empresa enviou continua dela', () => {
  test('o cliente abre o próprio contrato social, sem documento.sensivel.ler', () => {
    const link = emitirLinkDeDocumento(
      cenario.db,
      cenario.ctxClienteA,
      { documentoId: massa.dossieSensivelId, versaoId: massa.versaoSensivelId, acao: 'VISUALIZACAO' },
      { ...CTX_ESCRITA, origem: { area: 'CENTRAL', ip: '198.51.100.7', userAgent: 'teste' } },
    );
    assert.equal(link.ok, true, JSON.stringify(link));
  });
});
