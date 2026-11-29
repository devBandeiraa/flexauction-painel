/**
 * Isolamento entre empresas na superfície da Central (tarefa 4.15, seção 8).
 *
 * `tests/isolamento.test.ts` prova o **mecanismo** (a organização vem da
 * sessão, o repositório recusa consulta sem filtro); `isolamento-cadastro` e
 * `isolamento-comercial` provam as entidades das fases 2 e 3. Este arquivo faz
 * o mesmo pela superfície da **fase 4**: meu cadastro, pedido de alteração de
 * dado sensível, contatos, pasta de documentos, usuários e convites da empresa,
 * contratos e aceite, e acesso ao sistema de leilões.
 *
 * O recorte aqui é o oposto do da fase 3. A Central é operada pelo **cliente**,
 * e a organização é valor fixo da sessão, nunca parâmetro. Por isso o ataque
 * desta superfície tem quatro formas, uma por bloco:
 *
 *  1. **a leitura não mistura empresas.** Com as duas empresas cheias de dado
 *     equivalente, nenhuma leitura de Alfa deixa escapar uma agulha de Beta. A
 *     lista de agulhas tem uma por superfície nomeada no critério da tarefa —
 *     razão social e nome fantasia (cadastro), nome do arquivo e título do
 *     dossiê (documento), e-mail da pessoa e do convite (usuário),
 *     justificativa do pedido (contrato e pedido sensível) e endereço do
 *     produto —, porque superfície sem agulha é superfície cuja varredura não
 *     pode falhar. O teste varre o JSON da resposta inteira, e não um campo
 *     escolhido a dedo: campo novo acrescentado depois cai dentro da varredura
 *     sem ninguém lembrar de incluí-lo;
 *  2. **id da outra empresa não alcança o alvo.** O cliente de Alfa manda, na
 *     chamada, o id de um contrato, pedido, convite, vínculo ou documento de
 *     Beta. A porta responde "inexistente" e **o dado de Beta fica como
 *     estava** — a conferência do efeito é o que separa recusa de verdade de
 *     recusa decorativa;
 *  3. **a recusa não revela a existência.** Id de outra empresa e id inventado
 *     recebem a mesma resposta. Diferença entre as duas transforma a lista de
 *     ids num oráculo que diz o que existe na outra empresa;
 *  4. **a sessão não troca de lado.** Sessão da Flex é recusada nas portas da
 *     Central, e sessão de cliente é recusada nas portas do Painel da fase 4 —
 *     inclusive quando o cliente passa a **própria** organização no parâmetro
 *     que essas portas aceitam.
 *
 * E um quinto, que não é ataque e sim **controle**: as mesmas portas, com o
 * alvo da própria empresa, alcançam. Sem ele o arquivo passaria inteiro com
 * todas as funções quebradas devolvendo `null`.
 *
 * **A camada acima não está aqui, e por quê.** As Server Actions de
 * `app/central/**` derivam a organização da sessão e nunca do `FormData`
 * (D-100). Quem prova isso com sessão e CSRF de verdade são os e2e de cada
 * tela, inclusive o caso que planta um campo escondido de organização no corpo.
 */
import { test, describe, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { cenarioDuasEmpresas, ctxComPapel, T0, type Cenario } from './ajuda/cenario.ts';
import { comImplantacaoConcluida } from './ajuda/implantacao-pronta.ts';
import type { Banco } from '../lib/db/driver.ts';
import { contextoDaSessao, type Contexto } from '../lib/tenant/contexto.ts';
import { criarSessao, lerSessao } from '../lib/auth/sessao.ts';
import { EscopoIncorretoError, PermissaoNegadaError } from '../lib/auth/rbac.ts';
import { definirEscritor } from '../lib/log.ts';

import { criarArmazenamentoLocal } from '../lib/integracoes/armazenamento/local.ts';
import { criarAntivirusDev } from '../lib/integracoes/antivirus/index.ts';
import { criarPortaEmailDev, definirPortaEmail } from '../lib/integracoes/email/index.ts';

import {
  historicoDoMeuCadastro,
  meuCadastro,
  salvarMeuCadastro,
  totalDoHistorico,
} from '../lib/central/meu-cadastro.ts';
import { historicoDeContatos, meusContatos, salvarContato } from '../lib/central/contatos.ts';
import { historicoDeDocumentos, meusDocumentos } from '../lib/central/documentos.ts';
import {
  bloquearMembro,
  cancelarConvite,
  convidarUsuario,
  definirPerfilDoMembro,
  encerrarSessoesDoMembro,
  historicoDeUsuarios,
  meusUsuarios,
  reativarMembro,
} from '../lib/central/usuarios.ts';
import { meuContrato, meusContratos } from '../lib/central/contratos.ts';
import { resumoDaCentral } from '../lib/central/resumo.ts';
import {
  cancelarSolicitacao,
  decidirSolicitacao,
  solicitacoesDaEmpresa,
  solicitarAlteracao,
} from '../lib/cadastro/solicitacoes-cadastrais.ts';
import {
  fichaDeAcesso,
  meuAcessoAoProduto,
  salvarAcessoAoProduto,
} from '../lib/produto/acesso-produto.ts';
import { enviarDocumento } from '../lib/documentos/upload.ts';
import { emitirLinkDeDocumento, entregarDocumento } from '../lib/documentos/acesso.ts';
import { entregarDocumentoDoContrato } from '../lib/contratos/entrega-contrato.ts';
import { registrarAceitePelaCentral } from '../lib/contratos/aceite-central.ts';
import { converterPropostaEmContrato } from '../lib/contratos/conversao.ts';
import { enviarContrato } from '../lib/contratos/formalizacao.ts';
import { adicionarItem, criarProposta, definirCondicoes } from '../lib/propostas/montagem.ts';
import { enviarProposta, registrarDecisaoDaProposta } from '../lib/propostas/ciclo.ts';

definirEscritor(() => {});

const AGORA = T0.toISOString();
const PROPOSTA = new Date('2026-11-26T15:00:00.000Z');
const ENVIO_PROPOSTA = new Date('2026-11-27T10:00:00.000Z');
const DECISAO = new Date('2026-11-28T10:00:00.000Z');
const CONVERSAO = new Date('2026-11-29T09:30:00.000Z');
const ENVIO = new Date('2026-11-30T14:00:00.000Z');
const ACEITE = new Date('2026-12-01T08:15:00.000Z');
const IMPLANTACAO = '2026-11-26T10:00:00.000Z';
const ATIVACAO = '2026-11-26T12:00:00.000Z';

const raiz = mkdtempSync(join(tmpdir(), 'flex-isolamento-central-'));
const armazenamento = criarArmazenamentoLocal({ raiz });
const antivirus = criarAntivirusDev();

let caixa = criarPortaEmailDev();
before(() => {
  caixa = criarPortaEmailDev();
  definirPortaEmail(caixa);
});
after(() => definirPortaEmail(null));

/** O que cada empresa recebe de massa. Alfa e Beta levam o mesmo, trocado. */
type Perfil = {
  org: string;
  /** Agulhas: textos que só existem nesta empresa. Nenhuma pode sair na outra. */
  agulhas: string[];
  razaoSocial: string;
  emailContato: string;
  nomeArquivo: string;
  /** Título do dossiê: é ele que aparece no histórico de documentos. */
  tituloDocumento: string;
  urlProduto: string;
  justificativa: string;
  /** Pessoa e convite: é o que a superfície de usuários da seção 5.3 mostra. */
  emailMembro: string;
  emailConvite: string;
  nomeConvidada: string;
  /** Valor editado no cadastro: é o que o histórico de "meu cadastro" guarda. */
  nomeFantasia: string;
};

const ALFA: Perfil = {
  org: 'org_a',
  razaoSocial: 'Alfa Leilões e Gestão Patrimonial Ltda',
  emailContato: 'financeiro-alfa@alfa.test',
  nomeArquivo: 'cnpj-da-alfa.pdf',
  tituloDocumento: 'Cartão CNPJ da matriz da Alfa',
  urlProduto: 'https://leiloes.alfaleiloes.com.br/',
  justificativa: 'Pedido da Alfa, conforme alteração contratual registrada em cartório.',
  emailMembro: 'financeiro.pessoa-alfa@alfa.test',
  emailConvite: 'convidada-alfa@alfa.test',
  nomeConvidada: 'Marina Alencar da Alfa',
  nomeFantasia: 'Alfa Leilões Judiciais',
  agulhas: [],
};

const BETA: Perfil = {
  org: 'org_b',
  razaoSocial: 'Beta Leilões e Participações Ltda',
  emailContato: 'financeiro-beta@beta.test',
  nomeArquivo: 'cnpj-da-beta.pdf',
  tituloDocumento: 'Cartão CNPJ da filial da Beta',
  urlProduto: 'https://leiloes.betaleiloes.com.br/',
  justificativa: 'Pedido da Beta, conforme alteração contratual registrada em cartório.',
  emailMembro: 'financeiro.pessoa-beta@beta.test',
  emailConvite: 'convidada-beta@beta.test',
  nomeConvidada: 'Rafaela Bittencourt da Beta',
  nomeFantasia: 'Beta Leilões Extrajudiciais',
  agulhas: [],
};

// Uma agulha por superfície nomeada no critério da 4.15: cadastro (razão
// social e nome fantasia), documento (arquivo e título do dossiê), usuário
// (pessoa e convite), contrato (justificativa do pedido ligado a ele) e acesso
// ao produto (endereço). Superfície sem agulha é superfície cuja varredura não
// pode falhar.
for (const p of [ALFA, BETA]) {
  p.agulhas = [
    p.razaoSocial,
    p.nomeFantasia,
    p.emailContato,
    p.nomeArquivo,
    p.tituloDocumento,
    p.urlProduto,
    p.justificativa,
    p.emailMembro,
    p.emailConvite,
    p.nomeConvidada,
  ];
}

const FLEX = {
  ator: { tipo: 'USUARIO' as const, userId: 'usr_f', nome: 'Caio (Flex)', email: 'caio@flex.test' },
  origem: { area: 'PAINEL' as const, ip: '203.0.113.7', userAgent: 'teste' },
};
const emFlex = (quando: Date) => ({ ...FLEX, agora: quando, armazenamento });

/** A escrita vista da Central, com a evidência técnica que a seção 5.4 cobra. */
function naCentral(ctx: Contexto, quando = ACEITE) {
  return {
    ator: {
      tipo: 'USUARIO' as const,
      userId: ctx.userId,
      nome: 'Representante',
      email: 'rep@teste.test',
    },
    origem: {
      area: 'CENTRAL' as const,
      ip: '198.51.100.22',
      userAgent: 'Mozilla/5.0 (teste)',
    },
    agora: quando,
    armazenamento,
    antivirus,
  };
}

/** Só o par que as portas de escrita simples pedem. */
const escritaDe = (ctx: Contexto) => ({
  ator: naCentral(ctx).ator,
  origem: naCentral(ctx).origem,
});

const CONDICOES = {
  prazoMeses: 24,
  fidelidadeMeses: 12,
  periodicidade: 'MENSAL' as const,
  diaVencimento: 10,
  condicoesPagamento: 'Boleto, com 5 dias úteis de carência.',
  indiceReajuste: 'IPCA' as const,
  reajustePeriodicidadeMeses: 12,
  escopo: 'Plataforma de leilões judiciais, com dois ambientes e treinamento.',
  observacoes: null,
};

function pdf(extra: string): Uint8Array {
  return new TextEncoder().encode(`%PDF-1.7\n${extra}\n%%EOF\n`);
}

/** Leva a empresa a um estado pelo caminho que o gatilho da migração 011 exige. */
function porEstado(db: Banco, org: string, para: string, quando: string): void {
  const de = db.one<{ status: string }>('SELECT status FROM organizations WHERE id = ?', [org]);
  if (!de || de.status === para) return;
  db.run(
    `INSERT INTO organization_status_transicoes
       (id, organization_id, de, para, motivo, ocorrido_em, criado_em)
     VALUES (?, ?, ?, ?, NULL, ?, ?)`,
    [`ost_${org}_${para}`, org, de.status, para, quando, quando],
  );
  db.run('UPDATE organizations SET status = ?, status_em = ? WHERE id = ?', [para, quando, org]);
}

type Massa = {
  perfil: Perfil;
  /** Representante legal: o único papel com `contrato.aceitar`. */
  legal: Contexto;
  /** Administrador da empresa, que gerencia usuários, contatos e pedidos. */
  admin: Contexto;
  contratoId: string;
  versaoId: string;
  documentoId: string;
  solicitacaoId: string;
  conviteId: string;
  /** Vínculo de um segundo membro, alvo das portas de usuário. */
  vinculoId: string;
  /** Sessão aberta desse segundo membro, para provar que ninguém a derruba. */
  sessaoDoMembro: string;
};

/** Empresa cheia: cadastro, contato, documento, pedido, usuários, contrato, acesso. */
async function encher(c: Cenario, perfil: Perfil, admin: Contexto): Promise<Massa> {
  const db = c.db;
  const org = perfil.org;
  const leadId = `led_${org}`;

  db.run('UPDATE organizations SET razao_social = ? WHERE id = ?', [perfil.razaoSocial, org]);
  db.run(
    `INSERT INTO leads (id, organization_id, protocolo, status, status_em, enviado_em,
                        razao_social, cnpj, criado_em, atualizado_em)
     VALUES (?, ?, ?, 'NEGOCIACAO', ?, ?, ?, ?, ?, ?)`,
    [
      leadId,
      org,
      `FX-2026-${org.toUpperCase()}`,
      AGORA,
      AGORA,
      perfil.razaoSocial,
      org === 'org_a' ? '11111111000191' : '22222222000192',
      AGORA,
      AGORA,
    ],
  );

  const legal = ctxComPapel(db, 'CLIENTE_REPRESENTANTE_LEGAL', org, { sufixo: org });

  // Uma edição de verdade no cadastro: sem ela o histórico nasce vazio nas duas
  // empresas, e a varredura não teria o que varrer.
  const cadastro = salvarMeuCadastro(
    db,
    admin,
    {
      nomeFantasia: perfil.nomeFantasia,
      inscricaoEstadual: '123456789',
      inscricaoMunicipal: '',
      cep: '80010-010',
      logradouro: 'Rua XV de Novembro',
      numero: '1000',
      complemento: '',
      bairro: 'Centro',
      cidade: 'Curitiba',
      uf: 'PR',
      site: '',
      emailGeral: perfil.emailContato,
      telefoneGeral: '(41) 3333-4444',
    },
    escritaDe(admin),
  );
  assert.equal(cadastro.ok, true, JSON.stringify(cadastro));
  if (!cadastro.ok) throw new Error('inalcançável');
  assert.ok(cadastro.alterados.length > 0, 'a edição deveria ter mudado campos');

  const contato = salvarContato(
    db,
    admin,
    {
      tipo: 'FINANCEIRO',
      nome: 'Pessoa do financeiro',
      email: perfil.emailContato,
      telefone: '(11) 98888-7777',
      cargo: 'Gerente',
      observacao: '',
    },
    escritaDe(admin),
  );
  assert.equal(contato.ok, true, JSON.stringify(contato));

  const envio = await enviarDocumento(
    db,
    admin,
    {
      // `OUTROS` aceita vários dossiês e por isso aceita título: é no título
      // que mora a agulha que o histórico de documentos mostra.
      chaveTipo: 'OUTROS',
      titulo: perfil.tituloDocumento,
      documentoId: null,
      arquivo: {
        nomeOriginal: perfil.nomeArquivo,
        tipoMime: 'application/pdf',
        conteudo: pdf(org),
      },
    },
    naCentral(admin, T0),
  );
  assert.equal(envio.ok, true, JSON.stringify(envio));
  if (!envio.ok) throw new Error('inalcançável');

  const pedido = solicitarAlteracao(
    db,
    admin,
    {
      campo: 'razao_social',
      valor: `${perfil.razaoSocial} ME`,
      justificativa: perfil.justificativa,
    },
    { ...escritaDe(admin), agora: T0 },
  );
  assert.equal(pedido.ok, true, JSON.stringify(pedido));
  if (!pedido.ok) throw new Error('inalcançável');

  const membro = ctxComPapel(db, 'CLIENTE_FINANCEIRO', org, { sufixo: org });
  // O apoio nomeia a pessoa pela chave do papel, igual nas duas empresas. Aqui
  // ela recebe nome e e-mail próprios: é essa a agulha da superfície 5.3.
  db.run('UPDATE users SET nome = ?, email = ? WHERE id = ?', [
    `Pessoa do financeiro (${perfil.org})`,
    perfil.emailMembro,
    membro.userId,
  ]);
  const vinculo = db.one<{ id: string }>(
    'SELECT id FROM memberships WHERE user_id = ? AND organization_id = ?',
    [membro.userId, org],
  );
  assert.ok(vinculo, 'o segundo membro deveria ter vínculo');

  const convite = await convidarUsuario(
    db,
    admin,
    { nome: perfil.nomeConvidada, email: perfil.emailConvite, perfil: 'CLIENTE_CONSULTA' },
    escritaDe(admin),
  );
  assert.equal(convite.ok, true, JSON.stringify(convite));
  const conviteLinha = db.one<{ id: string }>(
    `SELECT id FROM convites_usuario
      WHERE organization_id = ? AND aceito_em IS NULL AND cancelado_em IS NULL
      ORDER BY criado_em DESC`,
    [org],
  );
  assert.ok(conviteLinha, 'o convite deveria estar pendente');

  const criada = criarProposta(
    db,
    c.ctxFlex,
    { organizacao: org, titulo: `Plataforma — ${perfil.razaoSocial}`, leadId },
    emFlex(PROPOSTA),
  );
  assert.equal(criada.ok, true, JSON.stringify(criada));
  if (!criada.ok) throw new Error('inalcançável');

  const condicoes = definirCondicoes(
    db,
    c.ctxFlex,
    { organizacao: org, propostaId: criada.propostaId, ...CONDICOES, validaAte: '2026-12-31' },
    emFlex(PROPOSTA),
  );
  assert.equal(condicoes.ok, true, JSON.stringify(condicoes));

  const item = adicionarItem(
    db,
    c.ctxFlex,
    {
      organizacao: org,
      propostaId: criada.propostaId,
      categoria: 'MENSALIDADE',
      recorrencia: 'MENSAL',
      descricao: 'Mensalidade da plataforma',
      valorUnitarioCentavos: 250_000,
    },
    emFlex(PROPOSTA),
  );
  assert.equal(item.ok, true, JSON.stringify(item));

  const envioProposta = await enviarProposta(
    db,
    c.ctxFlex,
    { organizacao: org, propostaId: criada.propostaId },
    emFlex(ENVIO_PROPOSTA),
  );
  assert.equal(envioProposta.ok, true, JSON.stringify(envioProposta));

  const decisao = registrarDecisaoDaProposta(
    db,
    c.ctxFlex,
    { organizacao: org, propostaId: criada.propostaId, decisao: 'ACEITA' },
    emFlex(DECISAO),
  );
  assert.equal(decisao.ok, true, JSON.stringify(decisao));

  const conversao = converterPropostaEmContrato(
    db,
    c.ctxFlex,
    { organizacao: org, propostaId: criada.propostaId },
    emFlex(CONVERSAO),
  );
  assert.equal(conversao.ok, true, JSON.stringify(conversao));
  if (!conversao.ok) throw new Error('inalcançável');

  const envioContrato = await enviarContrato(
    db,
    c.ctxFlex,
    { organizacao: org, contratoId: conversao.contratoId },
    emFlex(ENVIO),
  );
  assert.equal(envioContrato.ok, true, JSON.stringify(envioContrato));
  if (!envioContrato.ok) throw new Error('inalcançável');

  porEstado(db, org, 'EM_IMPLANTACAO', IMPLANTACAO);
  porEstado(db, org, 'ATIVO', ATIVACAO);
  // A trava da tarefa 6.15: liberar o acesso ao produto exige implantação
  // concluída com o checklist obrigatório inteiro. A empresa cheia deste
  // apoio é uma empresa que já entrou em produção, então ela tem a sua.
  comImplantacaoConcluida(c, org);
  const acesso = salvarAcessoAoProduto(
    db,
    c.ctxFlex,
    {
      organizacaoId: org,
      liberacao: 'LIBERADO',
      urls: {
        backend: perfil.urlProduto,
        site: perfil.urlProduto,
        homologacao: '',
        treinamento: '',
        documentacao: '',
      },
    },
    FLEX,
  );
  assert.equal(acesso.ok, true, JSON.stringify(acesso));

  const { token: tokenDoMembro } = criarSessao(
    db,
    { userId: membro.userId, escopo: 'CLIENTE', organizationId: org },
    T0,
  );

  return {
    perfil,
    legal,
    admin,
    contratoId: conversao.contratoId,
    versaoId: envioContrato.versaoId,
    documentoId: envio.documentoId,
    solicitacaoId: pedido.id,
    conviteId: conviteLinha.id,
    vinculoId: vinculo.id,
    sessaoDoMembro: tokenDoMembro,
  };
}

/** O cenário completo: as duas empresas cheias, construído uma vez por teste. */
async function duasEmpresasCheias(): Promise<{ c: Cenario; a: Massa; b: Massa }> {
  const c = cenarioDuasEmpresas();
  const a = await encher(c, ALFA, c.ctxClienteA);
  const b = await encher(c, BETA, c.ctxClienteB);
  return { c, a, b };
}

/** Nenhuma agulha da outra empresa em nenhum canto da resposta. */
function semAgulhasDe(valor: unknown, perfil: Perfil, onde: string): void {
  const texto = JSON.stringify(valor ?? null);
  for (const agulha of perfil.agulhas) {
    assert.ok(
      !texto.includes(agulha),
      `${onde}: "${agulha}" (da empresa ${perfil.org}) apareceu na resposta`,
    );
  }
}

// ---------------------------------------------------------------------------
// 1. A leitura não mistura empresas
// ---------------------------------------------------------------------------

describe('a leitura da Central é da empresa da sessão', () => {
  test('nenhuma leitura de Alfa escapa uma agulha de Beta, nem o contrário', async () => {
    const { c, a, b } = await duasEmpresasCheias();

    const leituras: Array<[string, (ctx: Contexto) => unknown]> = [
      ['meuCadastro', (ctx) => meuCadastro(c.db, ctx)],
      ['historicoDoMeuCadastro', (ctx) => historicoDoMeuCadastro(c.db, ctx)],
      ['meusContatos', (ctx) => meusContatos(c.db, ctx)],
      ['historicoDeContatos', (ctx) => historicoDeContatos(c.db, ctx)],
      ['meusDocumentos', (ctx) => meusDocumentos(c.db, ctx)],
      ['historicoDeDocumentos', (ctx) => historicoDeDocumentos(c.db, ctx)],
      ['meusContratos', (ctx) => meusContratos(c.db, ctx)],
      ['resumoDaCentral', (ctx) => resumoDaCentral(c.db, ctx)],
      ['meuAcessoAoProduto', (ctx) => meuAcessoAoProduto(c.db, ctx)],
      ['solicitacoesDaEmpresa', (ctx) => solicitacoesDaEmpresa(c.db, ctx)],
    ];

    // Os dois perfis, porque cada um vê um recorte: o administrador tem
    // `acesso_produto.usar` e `usuario.ler`; o representante legal tem
    // `contrato.aceitar`. Varrer um só deixaria metade das telas de fora.
    for (const [nome, ler] of leituras) {
      semAgulhasDe(ler(a.legal), BETA, `${nome} no representante de Alfa`);
      semAgulhasDe(ler(b.legal), ALFA, `${nome} no representante de Beta`);
      semAgulhasDe(ler(a.admin), BETA, `${nome} no administrador de Alfa`);
      semAgulhasDe(ler(b.admin), ALFA, `${nome} no administrador de Beta`);
    }

    // As portas de usuário pedem `usuario.ler`, que é do administrador.
    semAgulhasDe(meusUsuarios(c.db, a.admin), BETA, 'meusUsuarios na sessão de Alfa');
    semAgulhasDe(meusUsuarios(c.db, b.admin), ALFA, 'meusUsuarios na sessão de Beta');
    semAgulhasDe(historicoDeUsuarios(c.db, a.admin), BETA, 'historicoDeUsuarios de Alfa');
    semAgulhasDe(historicoDeUsuarios(c.db, b.admin), ALFA, 'historicoDeUsuarios de Beta');

    // Controle: as mesmas leituras alcançam a própria empresa. Sem isto, uma
    // função quebrada devolvendo vazio passaria o bloco inteiro.
    assert.equal(meuCadastro(c.db, a.legal).sobAprovacao.razaoSocial, ALFA.razaoSocial);
    assert.ok(meusContatos(c.db, a.legal).gerenciaveis.FINANCEIRO);
    assert.equal(meusDocumentos(c.db, a.legal).enviados >= 1, true);
    assert.equal(meusContratos(c.db, a.legal).contratos.length, 1);
    assert.equal(solicitacoesDaEmpresa(c.db, a.legal).length, 1);
    // O acesso ao produto exige contrato vigente, e a massa para no contrato
    // apresentado (o aceite é o que outros testes deste arquivo exercitam).
    // Aqui ele é aceito de propósito: sem isso o controle passaria por falta de
    // contrato, e não por a leitura alcançar a própria empresa.
    const aceiteDoControle = registrarAceitePelaCentral(
      c.db,
      a.legal,
      { contratoId: a.contratoId, confirmado: true },
      naCentral(a.legal),
    );
    assert.equal(aceiteDoControle.ok, true, JSON.stringify(aceiteDoControle));
    assert.equal(meuAcessoAoProduto(c.db, a.admin).liberado, true, 'o administrador tem acesso_produto.usar');
    // Os controles do cadastro e dos usuários são **igualdades**, não "maior
    // que zero": a edição da massa mudou campos nas duas empresas, e cada
    // empresa tem exatamente as suas pessoas. Com um vazamento, Alfa veria o
    // dobro — e `>= 1` continuaria verdadeiro.
    const historicoDeAlfa = historicoDoMeuCadastro(c.db, a.admin);
    assert.ok(historicoDeAlfa.length > 0, 'a edição da massa deveria estar no histórico');
    assert.equal(totalDoHistorico(c.db, a.admin), historicoDeAlfa.length);
    assert.equal(totalDoHistorico(c.db, a.admin), totalDoHistorico(c.db, b.admin));

    const deAlfa = meusUsuarios(c.db, a.admin);
    assert.deepEqual(
      deAlfa.membros.map((m) => m.email).sort(),
      [ALFA.emailMembro, 'ana@alfa.test', 'cliente_representante_legal_org_a@teste.test'].sort(),
    );
    assert.deepEqual(
      deAlfa.convites.map((convite) => convite.email),
      [ALFA.emailConvite],
    );
    assert.ok(JSON.stringify(meuAcessoAoProduto(c.db, a.admin)).includes(ALFA.urlProduto));

    c.db.close();
  });

  test('a ficha de acesso do Painel responde por uma empresa só', async () => {
    const { c, a } = await duasEmpresasCheias();

    semAgulhasDe(fichaDeAcesso(c.db, c.ctxFlex, 'org_a'), BETA, 'fichaDeAcesso de Alfa');
    semAgulhasDe(fichaDeAcesso(c.db, c.ctxFlex, 'org_b'), ALFA, 'fichaDeAcesso de Beta');

    // Controle: a ficha certa mostra o endereço certo.
    assert.ok(JSON.stringify(fichaDeAcesso(c.db, c.ctxFlex, 'org_a')).includes(ALFA.urlProduto));
    assert.ok(a.contratoId);

    c.db.close();
  });
});

// ---------------------------------------------------------------------------
// 2. Id da outra empresa não alcança o alvo, e nada muda do outro lado
// ---------------------------------------------------------------------------

describe('id de outra empresa passado na chamada', () => {
  test('o contrato de Beta não é lido, não é baixado e não é aceito por Alfa', async () => {
    const { c, a, b } = await duasEmpresasCheias();

    assert.equal(meuContrato(c.db, a.legal, b.contratoId), null);

    const entrega = await entregarDocumentoDoContrato(
      c.db,
      a.legal,
      { contratoId: b.contratoId, acao: 'DOWNLOAD' },
      naCentral(a.legal),
    );
    assert.equal(entrega.ok, false);
    if (!entrega.ok) assert.equal(entrega.motivo, 'nao_encontrado');

    const aceite = registrarAceitePelaCentral(
      c.db,
      a.legal,
      { contratoId: b.contratoId, confirmado: true },
      naCentral(a.legal),
    );
    assert.equal(aceite.ok, false);

    // O efeito: o contrato de Beta segue aguardando o aceite dela, e nenhum
    // aceite nasceu em nome de Alfa.
    const contratoDeBeta = c.db.one<{ status: string }>(
      'SELECT status FROM contratos WHERE id = ?',
      [b.contratoId],
    );
    assert.equal(contratoDeBeta?.status, 'AGUARDANDO_ACEITE');
    const aceites = c.db.one<{ total: number }>(
      'SELECT COUNT(*) AS total FROM aceites',
      [],
    );
    assert.equal(aceites?.total, 0);

    // Controle: o próprio contrato é lido, baixado e aceito.
    assert.ok(meuContrato(c.db, a.legal, a.contratoId));
    const propria = await entregarDocumentoDoContrato(
      c.db,
      a.legal,
      { contratoId: a.contratoId, acao: 'DOWNLOAD' },
      naCentral(a.legal),
    );
    assert.equal(propria.ok, true, JSON.stringify(propria));
    const aceiteProprio = registrarAceitePelaCentral(
      c.db,
      a.legal,
      { contratoId: a.contratoId, confirmado: true },
      naCentral(a.legal),
    );
    assert.equal(aceiteProprio.ok, true, JSON.stringify(aceiteProprio));

    c.db.close();
  });

  test('o pedido de alteração de Beta não é cancelado por Alfa', async () => {
    const { c, a, b } = await duasEmpresasCheias();

    const r = cancelarSolicitacao(c.db, a.admin, b.solicitacaoId, escritaDe(a.admin));
    assert.equal(r.ok, false);
    if (!r.ok) assert.equal(r.motivo, 'inexistente');

    const deBeta = c.db.one<{ status: string }>(
      'SELECT status FROM solicitacoes_cadastrais WHERE id = ?',
      [b.solicitacaoId],
    );
    assert.equal(deBeta?.status, 'PENDENTE');

    // Controle: o próprio pedido é cancelado.
    assert.equal(cancelarSolicitacao(c.db, a.admin, a.solicitacaoId, escritaDe(a.admin)).ok, true);

    c.db.close();
  });

  test('o convite e o vínculo de Beta não são tocados por Alfa', async () => {
    const { c, a, b } = await duasEmpresasCheias();
    const escrita = escritaDe(a.admin);

    const cancelado = cancelarConvite(c.db, a.admin, b.conviteId, escrita);
    assert.equal(cancelado.ok, false);
    if (!cancelado.ok) assert.equal(cancelado.motivo, 'sem_convite');

    const portas: Array<[string, () => { ok: boolean }]> = [
      [
        'definirPerfilDoMembro',
        () => definirPerfilDoMembro(c.db, a.admin, b.vinculoId, 'CLIENTE_CONSULTA', escrita),
      ],
      ['bloquearMembro', () => bloquearMembro(c.db, a.admin, b.vinculoId, escrita)],
      ['reativarMembro', () => reativarMembro(c.db, a.admin, b.vinculoId, escrita)],
      [
        'encerrarSessoesDoMembro',
        () => encerrarSessoesDoMembro(c.db, a.admin, b.vinculoId, escrita),
      ],
    ];
    for (const [nome, chamar] of portas) {
      assert.equal(chamar().ok, false, `${nome} deveria recusar o vínculo da outra empresa`);
    }

    // O efeito: o convite de Beta segue pendente, o vínculo dela segue ativo
    // com o perfil original, e a sessão do membro dela continua de pé.
    const conviteDeBeta = c.db.one<{ cancelado_em: string | null; aceito_em: string | null }>(
      'SELECT cancelado_em, aceito_em FROM convites_usuario WHERE id = ?',
      [b.conviteId],
    );
    assert.equal(conviteDeBeta?.cancelado_em, null);
    assert.equal(conviteDeBeta?.aceito_em, null);
    // O bloqueio desativa a **conta** (`users.ativo`) e revoga as sessões; o
    // vínculo guarda o perfil. As duas coisas de Beta ficam como estavam.
    const vinculo = c.db.one<{ revogado_em: string | null; role_id: string; user_id: string }>(
      'SELECT revogado_em, role_id, user_id FROM memberships WHERE id = ?',
      [b.vinculoId],
    );
    assert.equal(vinculo?.revogado_em, null);
    assert.equal(
      vinculo?.role_id,
      c.db.one<{ id: string }>('SELECT id FROM roles WHERE chave = ?', ['CLIENTE_FINANCEIRO'])?.id,
    );
    assert.equal(
      c.db.one<{ ativo: number; bloqueado_em: string | null }>(
        'SELECT ativo, bloqueado_em FROM users WHERE id = ?',
        [vinculo?.user_id],
      )?.bloqueado_em,
      null,
    );
    assert.equal(
      lerSessao(c.db, b.sessaoDoMembro, 'CLIENTE', T0).ok,
      true,
      'a sessão do membro de Beta segue viva',
    );

    // Controle: o convite e o vínculo da própria empresa são alcançados, e aí a
    // sessão do membro de Alfa cai.
    // Controle das quatro portas de membro, na ordem que o estado permite:
    // perfil, encerrar sessões, bloquear e reativar. Sem ele, uma porta que
    // passasse a recusar tudo satisfaria o ataque sem alcançar nada.
    assert.equal(cancelarConvite(c.db, a.admin, a.conviteId, escrita).ok, true);
    assert.equal(
      definirPerfilDoMembro(c.db, a.admin, a.vinculoId, 'CLIENTE_CONSULTA', escrita).ok,
      true,
    );
    assert.equal(encerrarSessoesDoMembro(c.db, a.admin, a.vinculoId, escrita).ok, true);
    assert.equal(lerSessao(c.db, a.sessaoDoMembro, 'CLIENTE', T0).ok, false);
    assert.equal(bloquearMembro(c.db, a.admin, a.vinculoId, escrita).ok, true);
    assert.equal(reativarMembro(c.db, a.admin, a.vinculoId, escrita).ok, true);

    c.db.close();
  });

  test('o documento de Beta não gera link para Alfa, e o bilhete de Beta não vale na sessão de Alfa', async () => {
    const { c, a, b } = await duasEmpresasCheias();

    const link = emitirLinkDeDocumento(
      c.db,
      a.legal,
      { documentoId: b.documentoId, acao: 'DOWNLOAD' },
      naCentral(a.legal),
    );
    assert.equal(link.ok, false);
    if (!link.ok) assert.equal(link.motivo, 'nao_encontrado');

    // Bilhete emitido legitimamente em Beta, usado na sessão de Alfa: o bilhete
    // carrega a organização, e a entrega confere as duas.
    const linkDeBeta = emitirLinkDeDocumento(
      c.db,
      b.legal,
      { documentoId: b.documentoId, acao: 'DOWNLOAD' },
      naCentral(b.legal),
    );
    assert.equal(linkDeBeta.ok, true, JSON.stringify(linkDeBeta));
    if (!linkDeBeta.ok) throw new Error('inalcançável');

    const entrega = await entregarDocumento(c.db, a.legal, linkDeBeta.token, naCentral(a.legal));
    assert.equal(entrega.ok, false);

    // Controle: na empresa certa o mesmo bilhete entrega o arquivo.
    const propria = await entregarDocumento(c.db, b.legal, linkDeBeta.token, naCentral(b.legal));
    assert.equal(propria.ok, true, JSON.stringify(propria));
    if (propria.ok) assert.equal(propria.nomeOriginal, BETA.nomeArquivo);
    assert.ok(a.documentoId);

    c.db.close();
  });
});

// ---------------------------------------------------------------------------
// 3. A recusa não revela a existência
// ---------------------------------------------------------------------------

describe('a recusa não diz se o alvo existe na outra empresa', () => {
  test('id de Beta e id inventado recebem a mesma resposta', async () => {
    const { c, a, b } = await duasEmpresasCheias();
    const escrita = escritaDe(a.admin);
    const inventado = (prefixo: string) => `${prefixo}_00000000000000000000000000000000`;

    assert.deepEqual(
      meuContrato(c.db, a.legal, b.contratoId),
      meuContrato(c.db, a.legal, inventado('ctr')),
    );

    const pares: Array<[string, unknown, unknown]> = [
      [
        'cancelarSolicitacao',
        cancelarSolicitacao(c.db, a.admin, b.solicitacaoId, escrita),
        cancelarSolicitacao(c.db, a.admin, inventado('slc'), escrita),
      ],
      [
        'cancelarConvite',
        cancelarConvite(c.db, a.admin, b.conviteId, escrita),
        cancelarConvite(c.db, a.admin, inventado('cvt'), escrita),
      ],
      [
        'bloquearMembro',
        bloquearMembro(c.db, a.admin, b.vinculoId, escrita),
        bloquearMembro(c.db, a.admin, inventado('mem'), escrita),
      ],
      [
        'definirPerfilDoMembro',
        definirPerfilDoMembro(c.db, a.admin, b.vinculoId, 'CLIENTE_CONSULTA', escrita),
        definirPerfilDoMembro(c.db, a.admin, inventado('mem'), 'CLIENTE_CONSULTA', escrita),
      ],
      [
        'encerrarSessoesDoMembro',
        encerrarSessoesDoMembro(c.db, a.admin, b.vinculoId, escrita),
        encerrarSessoesDoMembro(c.db, a.admin, inventado('mem'), escrita),
      ],
      [
        'emitirLinkDeDocumento',
        emitirLinkDeDocumento(
          c.db,
          a.legal,
          { documentoId: b.documentoId, acao: 'DOWNLOAD' },
          naCentral(a.legal),
        ),
        emitirLinkDeDocumento(
          c.db,
          a.legal,
          { documentoId: inventado('doc'), acao: 'DOWNLOAD' },
          naCentral(a.legal),
        ),
      ],
      [
        'registrarAceitePelaCentral',
        registrarAceitePelaCentral(
          c.db,
          a.legal,
          { contratoId: b.contratoId, confirmado: true },
          naCentral(a.legal),
        ),
        registrarAceitePelaCentral(
          c.db,
          a.legal,
          { contratoId: inventado('ctr'), confirmado: true },
          naCentral(a.legal),
        ),
      ],
    ];

    for (const [nome, daOutra, inexistente] of pares) {
      assert.deepEqual(daOutra, inexistente, `${nome}: a recusa distingue id de outra empresa`);
    }

    const entregaDaOutra = await entregarDocumentoDoContrato(
      c.db,
      a.legal,
      { contratoId: b.contratoId, acao: 'DOWNLOAD' },
      naCentral(a.legal),
    );
    const entregaInventada = await entregarDocumentoDoContrato(
      c.db,
      a.legal,
      { contratoId: inventado('ctr'), acao: 'DOWNLOAD' },
      naCentral(a.legal),
    );
    assert.deepEqual(entregaDaOutra, entregaInventada);

    c.db.close();
  });
});

// ---------------------------------------------------------------------------
// 4. A sessão não troca de lado
// ---------------------------------------------------------------------------

describe('a sessão não troca de lado', () => {
  test('a sessão da Flex é recusada nas portas da Central', async () => {
    const { c } = await duasEmpresasCheias();

    const portas: Array<[string, () => unknown]> = [
      ['meuCadastro', () => meuCadastro(c.db, c.ctxFlex)],
      ['totalDoHistorico', () => totalDoHistorico(c.db, c.ctxFlex)],
      ['historicoDoMeuCadastro', () => historicoDoMeuCadastro(c.db, c.ctxFlex)],
      ['meusContatos', () => meusContatos(c.db, c.ctxFlex)],
      ['historicoDeContatos', () => historicoDeContatos(c.db, c.ctxFlex)],
      ['meusDocumentos', () => meusDocumentos(c.db, c.ctxFlex)],
      ['historicoDeDocumentos', () => historicoDeDocumentos(c.db, c.ctxFlex)],
      ['resumoDaCentral', () => resumoDaCentral(c.db, c.ctxFlex)],
      ['meuAcessoAoProduto', () => meuAcessoAoProduto(c.db, c.ctxFlex)],
      [
        'solicitarAlteracao',
        () =>
          solicitarAlteracao(
            c.db,
            c.ctxFlex,
            {
              campo: 'razao_social',
              valor: 'Nome novo Ltda',
              justificativa: ALFA.justificativa,
            },
            { ator: FLEX.ator, origem: FLEX.origem },
          ),
      ],
    ];

    for (const [nome, chamar] of portas) {
      assert.throws(chamar, EscopoIncorretoError, `${nome} aceitou a sessão da Flex`);
    }

    // As portas de usuário recusam por permissão de área: `usuario.ler` e
    // `usuario.gerenciar` são de área CLIENTE, e papel da Flex não as tem.
    for (const [nome, chamar] of [
      ['meusUsuarios', () => meusUsuarios(c.db, c.ctxFlex)],
      ['historicoDeUsuarios', () => historicoDeUsuarios(c.db, c.ctxFlex)],
    ] as const) {
      assert.throws(
        chamar,
        (erro: unknown) =>
          erro instanceof EscopoIncorretoError || erro instanceof PermissaoNegadaError,
        `${nome} aceitou a sessão da Flex`,
      );
    }

    c.db.close();
  });

  test('a sessão do cliente é recusada nas portas do Painel, mesmo passando a própria empresa', async () => {
    const { c, a } = await duasEmpresasCheias();

    assert.throws(() => fichaDeAcesso(c.db, a.admin, 'org_a'), EscopoIncorretoError);
    assert.throws(
      () =>
        salvarAcessoAoProduto(
          c.db,
          a.admin,
          {
            organizacaoId: 'org_a',
            liberacao: 'LIBERADO',
            urls: {
              backend: ALFA.urlProduto,
              site: '',
              homologacao: '',
              treinamento: '',
              documentacao: '',
            },
          },
          escritaDe(a.admin),
        ),
      EscopoIncorretoError,
    );
    assert.throws(
      () =>
        decidirSolicitacao(
          c.db,
          a.admin,
          { id: a.solicitacaoId, aprovar: true, motivo: null, organizacao: 'org_a' },
          escritaDe(a.admin),
        ),
      EscopoIncorretoError,
    );

    c.db.close();
  });

  test('a Flex decidindo um pedido com a organização da outra empresa não alcança nada', async () => {
    const { c, a, b } = await duasEmpresasCheias();

    const cruzado = decidirSolicitacao(
      c.db,
      c.ctxFlex,
      { id: a.solicitacaoId, aprovar: true, motivo: null, organizacao: 'org_b' },
      FLEX,
    );
    assert.equal(cruzado.ok, false);
    if (!cruzado.ok) assert.equal(cruzado.motivo, 'inexistente');

    assert.equal(
      c.db.one<{ status: string }>('SELECT status FROM solicitacoes_cadastrais WHERE id = ?', [
        a.solicitacaoId,
      ])?.status,
      'PENDENTE',
    );
    assert.equal(
      c.db.one<{ razao_social: string }>('SELECT razao_social FROM organizations WHERE id = ?', [
        'org_b',
      ])?.razao_social,
      BETA.razaoSocial,
      'a razão social de Beta não pode ter sido trocada pelo valor pedido por Alfa',
    );
    assert.ok(b.solicitacaoId);

    // Controle: com o par certo, a decisão alcança o pedido.
    const certo = decidirSolicitacao(
      c.db,
      c.ctxFlex,
      { id: a.solicitacaoId, aprovar: true, motivo: null, organizacao: 'org_a' },
      FLEX,
    );
    assert.equal(certo.ok, true, JSON.stringify(certo));

    c.db.close();
  });

  test('a sessão relida do membro de Beta continua presa a Beta', async () => {
    const { c, b } = await duasEmpresasCheias();

    const leitura = lerSessao(c.db, b.sessaoDoMembro, 'CLIENTE', T0);
    assert.equal(leitura.ok, true, JSON.stringify(leitura));
    if (!leitura.ok) throw new Error('inalcançável');
    const ctx = contextoDaSessao(c.db, leitura.sessao);
    assert.equal(ctx.organizationId, 'org_b');
    semAgulhasDe(meusDocumentos(c.db, ctx), ALFA, 'meusDocumentos do membro de Beta');

    c.db.close();
  });
});
