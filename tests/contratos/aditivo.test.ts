/**
 * Aditivos e novas versões do contrato (tarefa 4.11, seção 5.4).
 *
 * O que estes testes cobram, em ordem de importância:
 *
 *  1. **o contrato vigente não para por causa de uma negociação**: abrir e
 *     apresentar um aditivo deixa o contrato `ATIVO`, com o mesmo `status_em` e
 *     a mesma vigência — o que fica pendente é a versão;
 *  2. **a etapa contratual fica bloqueada enquanto o aceite obrigatório não
 *     vem**: `etapaContratualLiberada` é falsa, e a segunda versão é recusada;
 *  3. o aceite da versão nova é exigido e registrado como evidência própria,
 *     pela Central, sem reescrever o começo da vigência do contrato;
 *  4. renovação prorroga a vigência a partir do dia seguinte ao fim atual;
 *  5. as condições da versão nova são **herdadas** da proposta aceita, coluna
 *     por coluna, e a trilha guarda o par anterior/novo;
 *  6. empresa nenhuma alcança o contrato da outra, e papel sem preço não abre
 *     aditivo.
 */
import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { criarArmazenamentoLocal } from '../../lib/integracoes/armazenamento/index.ts';
import { cenarioDuasEmpresas, ctxComPapel, T0, type Cenario } from '../ajuda/cenario.ts';
import type { Contexto } from '../../lib/tenant/contexto.ts';
import { converterPropostaEmContrato, COLUNAS_HERDADAS } from '../../lib/contratos/conversao.ts';
import { enviarContrato, registrarAceitePeloPainel } from '../../lib/contratos/formalizacao.ts';
import { registrarAceitePelaCentral } from '../../lib/contratos/aceite-central.ts';
import {
  ACAO_ADITIVO,
  abrirVersaoDoContrato,
  aceitePendenteDoContrato,
  etapaContratualLiberada,
  propostasParaAditivo,
} from '../../lib/contratos/aditivo.ts';
import { diaSeguinte, fimDaVigencia } from '../../lib/contratos/vigencia.ts';
import { retirarVersaoDoContrato } from '../../lib/contratos/aditivo.ts';
import { enviarProposta, registrarDecisaoDaProposta } from '../../lib/propostas/ciclo.ts';
import { adicionarItem, criarProposta, definirCondicoes } from '../../lib/propostas/montagem.ts';
import { EscopoIncorretoError, PermissaoNegadaError } from '../../lib/auth/rbac.ts';
import { AcessoCruzadoError } from '../../lib/tenant/contexto.ts';
import { eventosDaEntidade } from '../ajuda/auditoria-bruta.ts';
import { definirEscritor } from '../../lib/log.ts';

definirEscritor(() => {});

const AGORA = T0.toISOString();
const PASSO = (minutos: number) => new Date(T0.getTime() + minutos * 60_000);

const raiz = mkdtempSync(join(tmpdir(), 'flex-aditivo-'));
const armazenamento = criarArmazenamentoLocal({ raiz });

const CTX = {
  ator: { tipo: 'USUARIO' as const, userId: 'usr_f', nome: 'Caio (Flex)', email: 'caio@flex.test' },
  origem: { area: 'PAINEL' as const, ip: '203.0.113.7', userAgent: 'teste' },
  agora: PASSO(10),
  armazenamento,
};
const em = (quando: Date) => ({ ...CTX, agora: quando });

const CTX_CENTRAL = (quando: Date) => ({
  ator: { tipo: 'USUARIO' as const, userId: 'usr_cliente_representante_legal', nome: 'Rep', email: 'rep@alfa.test' },
  origem: { area: 'CENTRAL' as const, ip: '198.51.100.9', userAgent: 'navegador de teste' },
  agora: quando,
});

const CONDICOES = {
  prazoMeses: 24,
  fidelidadeMeses: 12,
  periodicidade: 'MENSAL' as const,
  diaVencimento: 10,
  condicoesPagamento: 'Boleto.',
  indiceReajuste: 'IPCA' as const,
  reajustePeriodicidadeMeses: 12,
  escopo: 'Plataforma de leilões judiciais.',
  observacoes: 'Implantação conforme cronograma.',
};

function comLead(c: Cenario, organizacao = 'org_a', leadId = 'led_1'): void {
  c.db.run(
    `INSERT INTO leads (id, organization_id, protocolo, status, status_em, enviado_em, motivo_perda_id, razao_social, cnpj, criado_em, atualizado_em)
     VALUES (?, ?, ?, 'NEGOCIACAO', ?, ?, NULL, 'Alfa Leilões Ltda', ?, ?, ?)`,
    [
      leadId,
      organizacao,
      `FX-2026-${leadId.toUpperCase()}`,
      AGORA,
      AGORA,
      organizacao === 'org_a' ? '11111111000191' : '22222222000192',
      AGORA,
      AGORA,
    ],
  );
}

/**
 * O contexto do representante legal da empresa, criado uma vez por cenário.
 *
 * Uma vez, e não a cada chamada: `ctxComPapel` insere o usuário sem conferir se
 * ele já existe, e a segunda inserção bate na chave única de e-mail.
 */
const LEGAIS = new WeakMap<object, Contexto>();

function legalDaEmpresa(c: Cenario, organizacao = 'org_a'): Contexto {
  const existente = LEGAIS.get(c.db as object);
  if (existente) return existente;
  const ctx = ctxComPapel(c.db, 'CLIENTE_REPRESENTANTE_LEGAL', organizacao);
  LEGAIS.set(c.db as object, ctx);
  return ctx;
}

function representanteLegal(c: Cenario, organizacao = 'org_a'): string {
  const ctx = legalDaEmpresa(c, organizacao);
  if (!ctx.userId) throw new Error('contexto de teste sem usuário');
  return ctx.userId;
}

/** Uma proposta aceita e congelada, pronta para originar contrato ou aditivo. */
async function propostaAceita(
  c: Cenario,
  {
    organizacao = 'org_a',
    leadId = 'led_1',
    titulo = 'Plataforma de leilões',
    prazoMeses = CONDICOES.prazoMeses,
    escopo = CONDICOES.escopo,
    quando = PASSO(5),
  } = {},
): Promise<string> {
  const criada = criarProposta(c.db, c.ctxFlex, { organizacao, titulo, leadId }, em(quando));
  assert.equal(criada.ok, true, JSON.stringify(criada));
  if (!criada.ok) throw new Error('inalcançável');

  const condicoes = definirCondicoes(
    c.db,
    c.ctxFlex,
    {
      organizacao,
      propostaId: criada.propostaId,
      ...CONDICOES,
      prazoMeses,
      escopo,
      validaAte: '2027-12-31',
    },
    em(quando),
  );
  assert.equal(condicoes.ok, true, JSON.stringify(condicoes));

  const item = adicionarItem(
    c.db,
    c.ctxFlex,
    {
      organizacao,
      propostaId: criada.propostaId,
      categoria: 'MENSALIDADE' as const,
      recorrencia: 'MENSAL' as const,
      descricao: 'Mensalidade da plataforma',
      valorUnitarioCentavos: 250_000,
    },
    em(quando),
  );
  assert.equal(item.ok, true, JSON.stringify(item));

  const envio = await enviarProposta(
    c.db,
    c.ctxFlex,
    { organizacao, propostaId: criada.propostaId },
    em(new Date(quando.getTime() + 60_000)),
  );
  assert.equal(envio.ok, true, JSON.stringify(envio));

  const decisao = registrarDecisaoDaProposta(
    c.db,
    c.ctxFlex,
    { organizacao, propostaId: criada.propostaId, decisao: 'ACEITA' },
    em(new Date(quando.getTime() + 120_000)),
  );
  assert.equal(decisao.ok, true, JSON.stringify(decisao));
  return criada.propostaId;
}

/** Contrato `ATIVO`: proposta aceita, convertida, apresentada e aceita. */
async function contratoAtivo(c: Cenario, organizacao = 'org_a', leadId = 'led_1') {
  const propostaId = await propostaAceita(c, { organizacao, leadId });
  const conversao = converterPropostaEmContrato(
    c.db,
    c.ctxFlex,
    { organizacao, propostaId },
    em(PASSO(20)),
  );
  assert.equal(conversao.ok, true, JSON.stringify(conversao));
  if (!conversao.ok) throw new Error('inalcançável');

  const envio = await enviarContrato(
    c.db,
    c.ctxFlex,
    { organizacao, contratoId: conversao.contratoId },
    em(PASSO(30)),
  );
  assert.equal(envio.ok, true, JSON.stringify(envio));

  const aceitante = representanteLegal(c, organizacao);
  const aceite = registrarAceitePeloPainel(
    c.db,
    c.ctxFlex,
    { organizacao, contratoId: conversao.contratoId, aceitanteUserId: aceitante },
    em(PASSO(40)),
  );
  assert.equal(aceite.ok, true, JSON.stringify(aceite));
  if (!aceite.ok) throw new Error('inalcançável');
  assert.equal(aceite.ativou, true);
  return { contratoId: conversao.contratoId, versaoId: conversao.versaoId, propostaId };
}

function contrato(c: Cenario, contratoId: string) {
  const linha = c.db.one<{
    status: string;
    status_em: string;
    vigencia_inicio_em: string | null;
    vigencia_fim_em: string | null;
  }>(
    'SELECT status, status_em, vigencia_inicio_em, vigencia_fim_em FROM contratos WHERE id = ?',
    [contratoId],
  );
  assert.ok(linha);
  return linha;
}

function versoes(c: Cenario, contratoId: string) {
  return c.db.query<{
    id: string;
    numero: number;
    atual: number;
    tipo: string;
    exige_aceite: number;
    alteracao_resumo: string | null;
    congelada_em: string | null;
    enviada_em: string | null;
    prazo_meses: number | null;
    escopo: string | null;
  }>(
    `SELECT id, numero, atual, tipo, exige_aceite, alteracao_resumo, congelada_em, enviada_em,
            prazo_meses, escopo
       FROM contrato_versoes WHERE contrato_id = ? ORDER BY numero`,
    [contratoId],
  );
}

/** Abre o aditivo padrão: proposta aceita nova, tipo `ADITIVO`, com resumo. */
async function aditivoAberto(
  c: Cenario,
  contratoId: string,
  {
    tipo = 'ADITIVO',
    prazoMeses = 12,
    escopo = 'Escopo ampliado com dois módulos novos.',
    // `quando` existe para quem abre **dois** aditivos no mesmo cenário: a
    // segunda proposta precisa de instantes posteriores aos da primeira.
    quando = PASSO(50),
  } = {},
) {
  const propostaId = await propostaAceita(c, {
    titulo: 'Alteração de escopo',
    prazoMeses,
    escopo,
    quando,
  });
  const resultado = abrirVersaoDoContrato(
    c.db,
    c.ctxFlex,
    {
      organizacao: 'org_a',
      contratoId,
      tipo,
      propostaId,
      alteracaoResumo: 'Inclui dois módulos novos e ajusta a mensalidade.',
    },
    em(new Date(quando.getTime() + 10 * 60_000)),
  );
  return { resultado, propostaId };
}

describe('abrir a versão seguinte de um contrato vigente', () => {
  test('a versão nasce aberta, atual, com as condições herdadas — e o contrato não muda de estado', async () => {
    const c = cenarioDuasEmpresas();
    comLead(c);
    const base = await contratoAtivo(c);
    const antes = contrato(c, base.contratoId);

    const { resultado } = await aditivoAberto(c, base.contratoId);
    assert.equal(resultado.ok, true, JSON.stringify(resultado));
    if (!resultado.ok) return;
    assert.equal(resultado.numero, 2);
    assert.equal(resultado.tipo, 'ADITIVO');

    const lista = versoes(c, base.contratoId);
    assert.equal(lista.length, 2);
    assert.equal(lista[0]?.atual, 0, 'a versão 1 deixa de ser a atual');
    assert.equal(lista[1]?.atual, 1);
    assert.equal(lista[1]?.tipo, 'ADITIVO');
    assert.equal(lista[1]?.exige_aceite, 1, 'o padrão é exigir aceite novo');
    assert.equal(lista[1]?.congelada_em, null, 'nasce aberta: apresentar é o passo seguinte');
    assert.equal(lista[1]?.escopo, 'Escopo ampliado com dois módulos novos.');
    assert.equal(lista[1]?.prazo_meses, 12, 'prazo herdado da proposta da alteração');

    // O contrato segue exatamente como estava: nem estado, nem data de estado,
    // nem vigência. É a regra que impede uma negociação de parar a cobrança.
    const depois = contrato(c, base.contratoId);
    assert.deepEqual(depois, antes);
  });

  test('as dez colunas herdadas vêm da versão de proposta, sem redigitação', async () => {
    const c = cenarioDuasEmpresas();
    comLead(c);
    const base = await contratoAtivo(c);
    const { resultado, propostaId } = await aditivoAberto(c, base.contratoId);
    assert.equal(resultado.ok, true);
    if (!resultado.ok) return;

    const versao = c.db.one<Record<string, unknown>>(
      `SELECT ${COLUNAS_HERDADAS.join(', ')}, proposta_versao_id
         FROM contrato_versoes WHERE id = ?`,
      [resultado.versaoId],
    );
    const origem = c.db.one<Record<string, unknown>>(
      `SELECT ${COLUNAS_HERDADAS.join(', ')} FROM proposta_versoes
        WHERE proposta_id = ? AND atual = 1`,
      [propostaId],
    );
    assert.ok(versao && origem);
    for (const coluna of COLUNAS_HERDADAS) {
      assert.deepEqual(versao[coluna], origem[coluna], `coluna ${coluna} não foi herdada`);
    }
  });

  test('a trilha guarda o evento e o par anterior/novo das condições', async () => {
    const c = cenarioDuasEmpresas();
    comLead(c);
    const base = await contratoAtivo(c);
    const { resultado } = await aditivoAberto(c, base.contratoId);
    assert.equal(resultado.ok, true);
    if (!resultado.ok) return;

    const eventos = eventosDaEntidade(c.db, 'contrato_versoes', resultado.versaoId);
    const aberto = eventos.find((e) => e.acao === ACAO_ADITIVO.versaoAberta);
    assert.ok(aberto, 'o evento da abertura precisa existir');
    assert.equal(aberto.ator_user_id, 'usr_f');

    // Uma linha por campo, com valor anterior e valor novo: é o que a seção 8
    // cobra de toda alteração relevante.
    const escopo = eventos.find((e) => e.campo === 'escopo');
    assert.ok(escopo, 'a mudança de escopo precisa estar na trilha');
    assert.equal(escopo.valor_anterior, CONDICOES.escopo, 'o antes é o da versão anterior');
    assert.equal(escopo.valor_novo, 'Escopo ampliado com dois módulos novos.');
    const prazo = eventos.find((e) => e.campo === 'prazo_meses');
    assert.ok(prazo);
    assert.equal(prazo.valor_anterior, '24');
    assert.equal(prazo.valor_novo, '12');
  });

  test('a lista de origens possíveis só traz proposta aceita ainda não usada', async () => {
    const c = cenarioDuasEmpresas();
    comLead(c);
    const base = await contratoAtivo(c);
    // A proposta do contrato original já virou instrumento: ela não pode valer
    // de novo, e por isso não aparece na lista.
    assert.deepEqual(
      propostasParaAditivo(c.db, c.ctxFlex, 'org_a').map((p) => p.id),
      [],
    );

    const nova = await propostaAceita(c, { titulo: 'Alteração', quando: PASSO(50) });
    assert.deepEqual(
      propostasParaAditivo(c.db, c.ctxFlex, 'org_a').map((p) => p.id),
      [nova],
    );

    const aberta = abrirVersaoDoContrato(
      c.db,
      c.ctxFlex,
      {
        organizacao: 'org_a',
        contratoId: base.contratoId,
        tipo: 'ADITIVO',
        propostaId: nova,
        alteracaoResumo: 'Ajuste de escopo.',
      },
      em(PASSO(60)),
    );
    assert.equal(aberta.ok, true, JSON.stringify(aberta));
    assert.deepEqual(propostasParaAditivo(c.db, c.ctxFlex, 'org_a'), []);
  });
});

describe('o que a abertura recusa', () => {
  test('contrato que não vigora, resumo ausente, tipo inválido e proposta já usada', async () => {
    const c = cenarioDuasEmpresas();
    comLead(c);
    const base = await contratoAtivo(c);
    const nova = await propostaAceita(c, { titulo: 'Alteração', quando: PASSO(50) });
    const entrada = {
      organizacao: 'org_a',
      contratoId: base.contratoId,
      tipo: 'ADITIVO',
      propostaId: nova,
      alteracaoResumo: 'Ajuste.',
    };

    const semResumo = abrirVersaoDoContrato(
      c.db,
      c.ctxFlex,
      { ...entrada, alteracaoResumo: '   ' },
      em(PASSO(60)),
    );
    assert.deepEqual(semResumo, {
      ok: false,
      motivo: 'resumo_ausente',
      campo: 'alteracaoResumo',
    });

    const tipoRuim = abrirVersaoDoContrato(
      c.db,
      c.ctxFlex,
      { ...entrada, tipo: 'ORIGINAL' },
      em(PASSO(60)),
    );
    assert.deepEqual(tipoRuim, { ok: false, motivo: 'tipo_invalido', campo: 'tipo' });

    const jaUsada = abrirVersaoDoContrato(
      c.db,
      c.ctxFlex,
      { ...entrada, propostaId: base.propostaId },
      em(PASSO(60)),
    );
    assert.deepEqual(jaUsada, {
      ok: false,
      motivo: 'proposta_ja_usada',
      campo: 'propostaId',
    });

    // Contrato em rascunho não recebe aditivo: a versão dele ainda se edita.
    const propostaRascunho = await propostaAceita(c, { titulo: 'Outro', quando: PASSO(70) });
    const conversao = converterPropostaEmContrato(
      c.db,
      c.ctxFlex,
      { organizacao: 'org_a', propostaId: propostaRascunho },
      em(PASSO(80)),
    );
    assert.equal(conversao.ok, true);
    if (!conversao.ok) return;
    const emRascunho = abrirVersaoDoContrato(
      c.db,
      c.ctxFlex,
      { ...entrada, contratoId: conversao.contratoId },
      em(PASSO(90)),
    );
    assert.deepEqual(emRascunho, { ok: false, motivo: 'contrato_nao_vigente' });
  });

  test('proposta sem aceite não origina aditivo', async () => {
    const c = cenarioDuasEmpresas();
    comLead(c);
    const base = await contratoAtivo(c);
    const criada = criarProposta(
      c.db,
      c.ctxFlex,
      { organizacao: 'org_a', titulo: 'Em negociação', leadId: 'led_1' },
      em(PASSO(50)),
    );
    assert.equal(criada.ok, true);
    if (!criada.ok) return;

    const recusa = abrirVersaoDoContrato(
      c.db,
      c.ctxFlex,
      {
        organizacao: 'org_a',
        contratoId: base.contratoId,
        tipo: 'ADITIVO',
        propostaId: criada.propostaId,
        alteracaoResumo: 'Ajuste.',
      },
      em(PASSO(60)),
    );
    assert.deepEqual(recusa, {
      ok: false,
      motivo: 'proposta_nao_aceita',
      campo: 'propostaId',
    });
  });

  test('versão em redação bloqueia abrir outra', async () => {
    const c = cenarioDuasEmpresas();
    comLead(c);
    const base = await contratoAtivo(c);
    const primeira = await aditivoAberto(c, base.contratoId);
    assert.equal(primeira.resultado.ok, true);

    const outra = await propostaAceita(c, { titulo: 'Mais uma', quando: PASSO(70) });
    const segunda = abrirVersaoDoContrato(
      c.db,
      c.ctxFlex,
      {
        organizacao: 'org_a',
        contratoId: base.contratoId,
        tipo: 'ADITIVO',
        propostaId: outra,
        alteracaoResumo: 'Outro ajuste.',
      },
      em(PASSO(80)),
    );
    assert.deepEqual(segunda, { ok: false, motivo: 'versao_aberta_existente' });
  });
});

describe('o aceite pendente bloqueia a etapa contratual', () => {
  test('apresentar o aditivo mantém o contrato ativo e deixa a versão esperando aceite', async () => {
    const c = cenarioDuasEmpresas();
    comLead(c);
    const base = await contratoAtivo(c);
    const antes = contrato(c, base.contratoId);
    assert.equal(etapaContratualLiberada(c.db, c.ctxFlex, base.contratoId, 'org_a'), true);

    const { resultado } = await aditivoAberto(c, base.contratoId);
    assert.equal(resultado.ok, true);
    if (!resultado.ok) return;

    const envio = await enviarContrato(
      c.db,
      c.ctxFlex,
      { organizacao: 'org_a', contratoId: base.contratoId },
      em(PASSO(70)),
    );
    assert.equal(envio.ok, true, JSON.stringify(envio));
    if (!envio.ok) return;
    assert.equal(envio.status, 'ATIVO', 'apresentar aditivo não suspende o contrato');

    const depois = contrato(c, base.contratoId);
    assert.deepEqual(depois, antes, 'estado, data de estado e vigência intactos');

    const pendente = aceitePendenteDoContrato(c.db, c.ctxFlex, base.contratoId, 'org_a');
    assert.deepEqual(pendente, {
      versaoId: resultado.versaoId,
      numero: 2,
      tipo: 'ADITIVO',
      eAditivo: true,
    });
    assert.equal(etapaContratualLiberada(c.db, c.ctxFlex, base.contratoId, 'org_a'), false);

    // E a segunda versão é recusada enquanto a primeira espera.
    const outra = await propostaAceita(c, { titulo: 'Mais uma', quando: PASSO(80) });
    const segunda = abrirVersaoDoContrato(
      c.db,
      c.ctxFlex,
      {
        organizacao: 'org_a',
        contratoId: base.contratoId,
        tipo: 'ADITIVO',
        propostaId: outra,
        alteracaoResumo: 'Outro ajuste.',
      },
      em(PASSO(90)),
    );
    assert.deepEqual(segunda, { ok: false, motivo: 'aceite_pendente' });
  });

  test('o aceite do aditivo de mesmo prazo não reescreve a vigência nem o estado', async () => {
    const c = cenarioDuasEmpresas();
    comLead(c);
    const base = await contratoAtivo(c);
    const antes = contrato(c, base.contratoId);
    // Mesmo prazo do original (24): o aditivo muda escopo, e escopo não tem
    // efeito em vigência. Prazo diferente é outro teste — e muda o fim.
    const { resultado } = await aditivoAberto(c, base.contratoId, { prazoMeses: 24 });
    assert.equal(resultado.ok, true);
    if (!resultado.ok) return;
    const envio = await enviarContrato(
      c.db,
      c.ctxFlex,
      { organizacao: 'org_a', contratoId: base.contratoId },
      em(PASSO(70)),
    );
    assert.equal(envio.ok, true);

    const ctxLegal = legalDaEmpresa(c);
    const aceite = registrarAceitePelaCentral(
      c.db,
      ctxLegal,
      { contratoId: base.contratoId, confirmado: true },
      CTX_CENTRAL(PASSO(80)),
    );
    assert.equal(aceite.ok, true, JSON.stringify(aceite));
    if (!aceite.ok) return;
    assert.equal(aceite.ativou, false, 'o contrato já vigorava');
    assert.equal(aceite.status, 'ATIVO');
    assert.equal(aceite.versaoId, resultado.versaoId);

    const depois = contrato(c, base.contratoId);
    assert.deepEqual(depois, antes, 'aditivo de mesmo prazo não muda estado nem vigência');

    const evidencia = c.db.one<{ origem: string; versao_id: string; ip: string | null }>(
      'SELECT origem, versao_id, ip FROM aceites WHERE id = ?',
      [aceite.aceiteId],
    );
    assert.equal(evidencia?.origem, 'CENTRAL');
    assert.equal(evidencia?.versao_id, resultado.versaoId);
    assert.equal(evidencia?.ip, '198.51.100.9');

    // Com o aceite dado, a etapa contratual volta a estar liberada.
    assert.equal(aceitePendenteDoContrato(c.db, c.ctxFlex, base.contratoId, 'org_a'), null);
    assert.equal(etapaContratualLiberada(c.db, c.ctxFlex, base.contratoId, 'org_a'), true);
  });

  test('versão que dispensa aceite não bloqueia nada', async () => {
    const c = cenarioDuasEmpresas();
    comLead(c);
    const base = await contratoAtivo(c);
    const nova = await propostaAceita(c, { titulo: 'Correção', quando: PASSO(50) });
    const aberta = abrirVersaoDoContrato(
      c.db,
      c.ctxFlex,
      {
        organizacao: 'org_a',
        contratoId: base.contratoId,
        tipo: 'ADITIVO',
        propostaId: nova,
        alteracaoResumo: 'Correção de redação, sem mudança de obrigação.',
        exigeAceite: false,
      },
      em(PASSO(60)),
    );
    assert.equal(aberta.ok, true, JSON.stringify(aberta));

    const envio = await enviarContrato(
      c.db,
      c.ctxFlex,
      { organizacao: 'org_a', contratoId: base.contratoId },
      em(PASSO(70)),
    );
    assert.equal(envio.ok, true);
    assert.equal(aceitePendenteDoContrato(c.db, c.ctxFlex, base.contratoId, 'org_a'), null);
    assert.equal(etapaContratualLiberada(c.db, c.ctxFlex, base.contratoId, 'org_a'), true);
  });

  test('o Painel recusa data de início no aceite de aditivo', async () => {
    const c = cenarioDuasEmpresas();
    comLead(c);
    const base = await contratoAtivo(c);
    const { resultado } = await aditivoAberto(c, base.contratoId);
    assert.equal(resultado.ok, true);
    const envio = await enviarContrato(
      c.db,
      c.ctxFlex,
      { organizacao: 'org_a', contratoId: base.contratoId },
      em(PASSO(70)),
    );
    assert.equal(envio.ok, true);

    const recusa = registrarAceitePeloPainel(
      c.db,
      c.ctxFlex,
      {
        organizacao: 'org_a',
        contratoId: base.contratoId,
        aceitanteUserId: representanteLegal(c),
        vigenciaInicioEm: '2026-01-05',
      },
      em(PASSO(80)),
    );
    assert.deepEqual(recusa, {
      ok: false,
      motivo: 'vigencia_invalida',
      campo: 'vigenciaInicioEm',
    });
  });
});

describe('renovação prorroga a vigência', () => {
  test('o novo fim conta do dia seguinte ao fim atual, pelo prazo da proposta', async () => {
    const c = cenarioDuasEmpresas();
    comLead(c);
    const base = await contratoAtivo(c);
    const antes = contrato(c, base.contratoId);
    const fimAtual = antes.vigencia_fim_em;
    assert.ok(fimAtual, 'o contrato de 24 meses tem fim de vigência');

    const { resultado } = await aditivoAberto(c, base.contratoId, {
      tipo: 'RENOVACAO',
      prazoMeses: 12,
      escopo: 'Mesmo escopo, por doze meses a mais.',
    });
    assert.equal(resultado.ok, true, JSON.stringify(resultado));
    const envio = await enviarContrato(
      c.db,
      c.ctxFlex,
      { organizacao: 'org_a', contratoId: base.contratoId },
      em(PASSO(70)),
    );
    assert.equal(envio.ok, true);

    const ctxLegal = legalDaEmpresa(c);
    const aceite = registrarAceitePelaCentral(
      c.db,
      ctxLegal,
      { contratoId: base.contratoId, confirmado: true },
      CTX_CENTRAL(PASSO(80)),
    );
    assert.equal(aceite.ok, true, JSON.stringify(aceite));

    const depois = contrato(c, base.contratoId);
    assert.equal(depois.status, 'ATIVO');
    assert.equal(depois.vigencia_inicio_em, antes.vigencia_inicio_em, 'o começo não se reescreve');
    assert.equal(
      depois.vigencia_fim_em,
      fimDaVigencia(diaSeguinte(fimAtual), 12),
      'prorrogou pelos doze meses da proposta da renovação',
    );
  });
});

describe('isolamento entre empresas e permissão', () => {
  test('a Flex não abre aditivo de um contrato dizendo que ele é da outra empresa', async () => {
    const c = cenarioDuasEmpresas();
    comLead(c);
    const base = await contratoAtivo(c);
    const nova = await propostaAceita(c, { titulo: 'Alteração', quando: PASSO(50) });

    // Contrato da Alfa alcançado com a organização da Beta no alvo: a leitura
    // recorta por empresa, e ninguém é alcançado.
    const recusa = abrirVersaoDoContrato(
      c.db,
      c.ctxFlex,
      {
        organizacao: 'org_b',
        contratoId: base.contratoId,
        tipo: 'ADITIVO',
        propostaId: nova,
        alteracaoResumo: 'Ajuste.',
      },
      em(PASSO(60)),
    );
    assert.deepEqual(recusa, { ok: false, motivo: 'contrato_inexistente' });
  });

  test('o cliente de uma empresa não lê a pendência de contrato da outra', async () => {
    const c = cenarioDuasEmpresas();
    comLead(c);
    const base = await contratoAtivo(c);
    const { resultado } = await aditivoAberto(c, base.contratoId);
    assert.equal(resultado.ok, true);
    const envio = await enviarContrato(
      c.db,
      c.ctxFlex,
      { organizacao: 'org_a', contratoId: base.contratoId },
      em(PASSO(70)),
    );
    assert.equal(envio.ok, true);

    // A pendência existe para quem é da Alfa...
    const ctxLegal = legalDaEmpresa(c);
    assert.ok(aceitePendenteDoContrato(c.db, ctxLegal, base.contratoId, 'org_a'));
    // ...e a sessão da Beta pedindo a organização da Alfa é recusada na porta,
    // antes de qualquer consulta: a organização vem da sessão, não da chamada.
    assert.throws(
      () => aceitePendenteDoContrato(c.db, c.ctxClienteB, base.contratoId, 'org_a'),
      AcessoCruzadoError,
    );
    assert.throws(
      () => etapaContratualLiberada(c.db, c.ctxClienteB, base.contratoId, 'org_a'),
      AcessoCruzadoError,
    );
    // E com a própria organização no alvo, o contrato da Alfa simplesmente não
    // é alcançado: a pendência não existe para a Beta.
    assert.equal(aceitePendenteDoContrato(c.db, c.ctxClienteB, base.contratoId, 'org_b'), null);
    assert.equal(etapaContratualLiberada(c.db, c.ctxClienteB, base.contratoId, 'org_b'), false);
  });

  test('papel sem ver preço não abre aditivo', async () => {
    const c = cenarioDuasEmpresas();
    comLead(c);
    const base = await contratoAtivo(c);
    const nova = await propostaAceita(c, { titulo: 'Alteração', quando: PASSO(50) });
    const ctxSemPreco = ctxComPapel(c.db, 'SUPORTE', undefined);

    assert.throws(
      () =>
        abrirVersaoDoContrato(
          c.db,
          ctxSemPreco,
          {
            organizacao: 'org_a',
            contratoId: base.contratoId,
            tipo: 'ADITIVO',
            propostaId: nova,
            alteracaoResumo: 'Ajuste.',
          },
          em(PASSO(60)),
        ),
      PermissaoNegadaError,
    );
  });
});

// ---------------------------------------------------------------------------
// Os três achados bloqueantes da revisão da 4.11
// ---------------------------------------------------------------------------

describe('achados da revisão da 4.11', () => {
  test('aditivo que muda o prazo reconta a vigência desde o início do contrato', async () => {
    const c = cenarioDuasEmpresas();
    comLead(c);
    const base = await contratoAtivo(c);
    const antes = contrato(c, base.contratoId);
    assert.ok(antes.vigencia_inicio_em);

    // Original de 24 meses; o aditivo traz 60. Antes do conserto, a tela dizia
    // 60 e o banco expirava em 24 — e é o banco que a fase 5 lê para cobrar.
    const { resultado } = await aditivoAberto(c, base.contratoId, { prazoMeses: 60 });
    assert.equal(resultado.ok, true);
    if (!resultado.ok) return;
    const envio = await enviarContrato(
      c.db,
      c.ctxFlex,
      { organizacao: 'org_a', contratoId: base.contratoId },
      em(PASSO(70)),
    );
    assert.equal(envio.ok, true);
    const aceite = registrarAceitePelaCentral(
      c.db,
      legalDaEmpresa(c),
      { contratoId: base.contratoId, confirmado: true },
      CTX_CENTRAL(PASSO(80)),
    );
    assert.equal(aceite.ok, true, JSON.stringify(aceite));

    const depois = contrato(c, base.contratoId);
    assert.equal(depois.status, 'ATIVO', 'o contrato já vigorava e continua vigorando');
    assert.equal(depois.vigencia_inicio_em, antes.vigencia_inicio_em, 'o início não se move');
    assert.equal(
      depois.vigencia_fim_em,
      fimDaVigencia(antes.vigencia_inicio_em, 60),
      'o fim passa a contar os 60 meses da versão em vigor',
    );
    assert.notEqual(depois.vigencia_fim_em, antes.vigencia_fim_em);
  });

  test('aditivo que muda condição não dispensa o aceite da empresa', async () => {
    const c = cenarioDuasEmpresas();
    comLead(c);
    const base = await contratoAtivo(c);
    const propostaId = await propostaAceita(c, {
      titulo: 'Alteração com dispensa indevida',
      prazoMeses: 36,
      escopo: 'Escopo bem diferente do que a empresa aceitou.',
      quando: PASSO(50),
    });
    const recusa = abrirVersaoDoContrato(
      c.db,
      c.ctxFlex,
      {
        organizacao: 'org_a',
        contratoId: base.contratoId,
        tipo: 'ADITIVO',
        propostaId,
        alteracaoResumo: 'Prazo e escopo novos.',
        exigeAceite: false,
      },
      em(PASSO(60)),
    );
    assert.deepEqual(recusa, {
      ok: false,
      motivo: 'dispensa_indevida',
      campo: 'exigeAceite',
    });
    // E nada entrou: o contrato segue com uma versão só.
    const quantas = c.db.one<{ n: number }>(
      'SELECT COUNT(*) AS n FROM contrato_versoes WHERE contrato_id = ?',
      [base.contratoId],
    );
    assert.equal(quantas?.n, 1);
  });

  test('aditivo que não muda nenhuma condição pode dispensar o aceite', async () => {
    const c = cenarioDuasEmpresas();
    comLead(c);
    const base = await contratoAtivo(c);
    const atual = c.db.one<Record<string, string | number | null>>(
      `SELECT ${COLUNAS_HERDADAS.join(', ')} FROM contrato_versoes
        WHERE contrato_id = ? AND atual = 1`,
      [base.contratoId],
    );
    assert.ok(atual);
    // Proposta nova com exatamente as mesmas condições: é o aditivo de
    // redação, o único caso em que dispensar o aceite é legítimo.
    const propostaId = await propostaAceita(c, {
      titulo: 'Correção de redação',
      prazoMeses: Number(atual.prazo_meses),
      escopo: String(atual.escopo),
      quando: PASSO(50),
    });
    const aberta = abrirVersaoDoContrato(
      c.db,
      c.ctxFlex,
      {
        organizacao: 'org_a',
        contratoId: base.contratoId,
        tipo: 'ADITIVO',
        propostaId,
        alteracaoResumo: 'Correção de redação, sem mudança de obrigação.',
        exigeAceite: false,
      },
      em(PASSO(60)),
    );
    assert.equal(aberta.ok, true, JSON.stringify(aberta));
  });

  test('aditivo sem resposta se retira, e a versão anterior volta a vigorar', async () => {
    const c = cenarioDuasEmpresas();
    comLead(c);
    const base = await contratoAtivo(c);
    const { resultado } = await aditivoAberto(c, base.contratoId);
    assert.equal(resultado.ok, true);
    if (!resultado.ok) return;
    const envio = await enviarContrato(
      c.db,
      c.ctxFlex,
      { organizacao: 'org_a', contratoId: base.contratoId },
      em(PASSO(70)),
    );
    assert.equal(envio.ok, true);
    // Antes da retirada o contrato está travado: nada mais se abre.
    assert.notEqual(aceitePendenteDoContrato(c.db, c.ctxFlex, base.contratoId, 'org_a'), null);
    assert.equal(etapaContratualLiberada(c.db, c.ctxFlex, base.contratoId, 'org_a'), false);

    const retirada = retirarVersaoDoContrato(
      c.db,
      c.ctxFlex,
      {
        organizacao: 'org_a',
        contratoId: base.contratoId,
        motivo: 'A empresa desistiu da alteração e pediu para seguir no contrato atual.',
      },
      em(PASSO(90)),
    );
    assert.equal(retirada.ok, true, JSON.stringify(retirada));
    if (!retirada.ok) return;
    assert.equal(retirada.versaoRetiradaId, resultado.versaoId);
    assert.equal(retirada.numeroVigente, 1);

    // A etapa contratual destrava e a versão 1 volta a ser a atual.
    assert.equal(etapaContratualLiberada(c.db, c.ctxFlex, base.contratoId, 'org_a'), true);
    assert.equal(aceitePendenteDoContrato(c.db, c.ctxFlex, base.contratoId, 'org_a'), null);
    const atual = c.db.one<{ numero: number }>(
      'SELECT numero FROM contrato_versoes WHERE contrato_id = ? AND atual = 1',
      [base.contratoId],
    );
    assert.equal(atual?.numero, 1);

    // Retirar não apaga: a versão 2 continua lá, com data, autor e motivo.
    const retirado = c.db.one<{
      retirada_em: string | null;
      retirada_por: string | null;
      retirada_motivo: string | null;
      congelada_em: string | null;
    }>(
      `SELECT retirada_em, retirada_por, retirada_motivo, congelada_em
         FROM contrato_versoes WHERE id = ?`,
      [resultado.versaoId],
    );
    assert.ok(retirado?.retirada_em);
    assert.ok(retirado?.retirada_por);
    assert.ok(retirado?.congelada_em, 'o instrumento apresentado continua no histórico');
    assert.match(String(retirado?.retirada_motivo), /desistiu da alteração/);

    // E a trilha registra a retirada, na mesma transação da escrita.
    const trilha = c.db.one<{ n: number }>(
      'SELECT COUNT(*) AS n FROM audit_log WHERE acao = ? AND entidade_id = ?',
      [ACAO_ADITIVO.versaoRetirada, resultado.versaoId],
    );
    assert.ok((trilha?.n ?? 0) > 0);

    // Destravado de verdade: um aditivo novo se abre depois da retirada.
    const outra = await propostaAceita(c, {
      titulo: 'Alteração renegociada',
      quando: PASSO(100),
    });
    const segunda = abrirVersaoDoContrato(
      c.db,
      c.ctxFlex,
      {
        organizacao: 'org_a',
        contratoId: base.contratoId,
        tipo: 'ADITIVO',
        propostaId: outra,
        alteracaoResumo: 'Alteração renegociada depois da retirada.',
      },
      em(PASSO(110)),
    );
    assert.equal(segunda.ok, true, JSON.stringify(segunda));
  });

  test('a versão original não se retira, e aceite dado não se desfaz por retirada', async () => {
    const c = cenarioDuasEmpresas();
    comLead(c);
    const base = await contratoAtivo(c);
    const semVersaoNova = retirarVersaoDoContrato(
      c.db,
      c.ctxFlex,
      { organizacao: 'org_a', contratoId: base.contratoId, motivo: 'Tentativa indevida.' },
      em(PASSO(90)),
    );
    assert.deepEqual(semVersaoNova, { ok: false, motivo: 'versao_original' });

    // Aditivo já aceito: a evidência está dada, e retirar seria desfazê-la.
    const { resultado } = await aditivoAberto(c, base.contratoId, { prazoMeses: 24 });
    assert.equal(resultado.ok, true);
    await enviarContrato(
      c.db,
      c.ctxFlex,
      { organizacao: 'org_a', contratoId: base.contratoId },
      em(PASSO(70)),
    );
    const aceite = registrarAceitePelaCentral(
      c.db,
      legalDaEmpresa(c),
      { contratoId: base.contratoId, confirmado: true },
      CTX_CENTRAL(PASSO(80)),
    );
    assert.equal(aceite.ok, true, JSON.stringify(aceite));
    const depoisDoAceite = retirarVersaoDoContrato(
      c.db,
      c.ctxFlex,
      { organizacao: 'org_a', contratoId: base.contratoId, motivo: 'Arrependimento da Flex.' },
      em(PASSO(95)),
    );
    assert.deepEqual(depoisDoAceite, { ok: false, motivo: 'versao_ja_aceita' });
  });

  test('a retirada exige motivo, escopo da Flex e não atravessa empresa', async () => {
    const c = cenarioDuasEmpresas();
    comLead(c);
    const base = await contratoAtivo(c);
    await aditivoAberto(c, base.contratoId);
    await enviarContrato(
      c.db,
      c.ctxFlex,
      { organizacao: 'org_a', contratoId: base.contratoId },
      em(PASSO(70)),
    );

    assert.deepEqual(
      retirarVersaoDoContrato(
        c.db,
        c.ctxFlex,
        { organizacao: 'org_a', contratoId: base.contratoId, motivo: '   ' },
        em(PASSO(90)),
      ),
      { ok: false, motivo: 'motivo_ausente', campo: 'motivo' },
    );

    // Cliente não retira instrumento: é ato da Flex.
    assert.throws(
      () =>
        retirarVersaoDoContrato(
          c.db,
          legalDaEmpresa(c),
          { organizacao: 'org_a', contratoId: base.contratoId, motivo: 'Não quero mais.' },
          CTX_CENTRAL(PASSO(90)),
        ),
      // `exigirEscopo` barra antes das permissões: o cliente não entra na
      // área da Flex, e é esse o erro que a guarda deve levantar.
      EscopoIncorretoError,
    );

    // E o contrato da outra empresa não se alcança nem nomeando a organização:
    // a sessão é a mesma da Flex, válida, e mesmo assim o contrato de `org_a`
    // some quando o alvo é `org_b` — é o filtro por empresa no servidor.
    const deOutra = retirarVersaoDoContrato(
      c.db,
      c.ctxFlex,
      { organizacao: 'org_b', contratoId: base.contratoId, motivo: 'Tentativa cruzada.' },
      em(PASSO(90)),
    );
    assert.deepEqual(deOutra, { ok: false, motivo: 'contrato_inexistente' });

    // E a sessão que não é a do ator não lança ato nenhum (autoria pela sessão).
    const semAutoria = retirarVersaoDoContrato(
      c.db,
      ctxComPapel(c.db, 'COMERCIAL', undefined),
      { organizacao: 'org_a', contratoId: base.contratoId, motivo: 'Outra sessão.' },
      em(PASSO(90)),
    );
    assert.deepEqual(semAutoria, { ok: false, motivo: 'autoria_invalida' });
  });
});

// ---------------------------------------------------------------------------
// O aceite vale para a versão que a pessoa leu (bloqueante do portão da fase 4)
// ---------------------------------------------------------------------------

describe('o aceite é da versão que a tela mostrou', () => {
  test('versão trocada entre o render e o clique: o aceite é recusado', async () => {
    const c = cenarioDuasEmpresas();
    comLead(c);
    const base = await contratoAtivo(c);

    // A empresa abre a ficha do aditivo v2 e lê as condições dele. O que a
    // página carrega no campo oculto é o id desta versão.
    const v2 = await aditivoAberto(c, base.contratoId);
    assert.equal(v2.resultado.ok, true);
    if (!v2.resultado.ok) return;
    const lida = v2.resultado.versaoId;
    const envioV2 = await enviarContrato(
      c.db,
      c.ctxFlex,
      { organizacao: 'org_a', contratoId: base.contratoId },
      em(PASSO(70)),
    );
    assert.equal(envioV2.ok, true);

    // Enquanto a página está aberta, a Flex retira a v2 e apresenta uma v3 com
    // outro escopo. Sequência operacional normal da 4.11, não ataque.
    const retirada = retirarVersaoDoContrato(
      c.db,
      c.ctxFlex,
      {
        organizacao: 'org_a',
        contratoId: base.contratoId,
        motivo: 'A negociação mudou e o aditivo será reapresentado.',
      },
      em(PASSO(80)),
    );
    assert.equal(retirada.ok, true, JSON.stringify(retirada));

    const v3 = await aditivoAberto(c, base.contratoId, {
      escopo: 'Escopo diferente, com outro ambiente.',
      quando: PASSO(90),
    });
    assert.equal(v3.resultado.ok, true);
    if (!v3.resultado.ok) return;
    assert.notEqual(v3.resultado.versaoId, lida);
    const envioV3 = await enviarContrato(
      c.db,
      c.ctxFlex,
      { organizacao: 'org_a', contratoId: base.contratoId },
      em(PASSO(100)),
    );
    assert.equal(envioV3.ok, true);

    // O clique chega com o id da versão que a tela mostrou.
    const ctxLegal = legalDaEmpresa(c);
    const recusa = registrarAceitePelaCentral(
      c.db,
      ctxLegal,
      { contratoId: base.contratoId, versaoId: lida, confirmado: true },
      CTX_CENTRAL(PASSO(110)),
    );
    assert.deepEqual(recusa, { ok: false, motivo: 'versao_mudou' });

    // E nada foi gravado: nenhuma evidência da v3 nasceu do clique na v2.
    const aceites = c.db.query<{ n: number }>(
      'SELECT COUNT(*) AS n FROM aceites WHERE versao_id = ?',
      [v3.resultado.versaoId],
    );
    assert.equal(aceites[0]?.n, 0, 'o aceite da versão trocada não pode existir');

    // Relendo a página, o aceite da versão atual passa.
    const certo = registrarAceitePelaCentral(
      c.db,
      ctxLegal,
      { contratoId: base.contratoId, versaoId: v3.resultado.versaoId, confirmado: true },
      CTX_CENTRAL(PASSO(120)),
    );
    assert.equal(certo.ok, true, JSON.stringify(certo));
    if (!certo.ok) return;
    assert.equal(certo.versaoId, v3.resultado.versaoId);
  });
});
