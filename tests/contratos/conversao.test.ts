/**
 * Conversão da proposta aceita em contrato (tarefa 3.14, seção 6.4).
 *
 * O que estes testes cobram, em ordem de importância:
 *
 *  1. **nenhum acesso ao produto é liberado neste passo**: o estado da empresa
 *     e o do cadastro não mudam, e nenhuma linha nasce em acesso, assinatura
 *     ou cobrança — a regra inegociável da seção 2;
 *  2. **sem redigitação**: as dez colunas de `COLUNAS_HERDADAS` chegam ao
 *     contrato iguais às da versão de proposta aceita, e o escopo também;
 *  3. o contrato nasce `RASCUNHO` com a versão 1 `ORIGINAL` **aberta**, e
 *     aponta a versão de proposta congelada e aceita;
 *  4. proposta que não foi aceita não converte, e a mesma proposta não gera
 *     dois contratos;
 *  5. a conversão deixa trilha com autor, data e o caminho de volta até a
 *     versão de proposta;
 *  6. empresa nenhuma alcança a proposta da outra, nem com o id na mão, e
 *     papel sem preço ou sem contrato não converte.
 */
import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { criarArmazenamentoLocal } from '../../lib/integracoes/armazenamento/index.ts';
import { cenarioDuasEmpresas, ctxComPapel, T0, type Cenario } from '../ajuda/cenario.ts';
import {
  ACAO_CONTRATO,
  COLUNAS_HERDADAS,
  contratoDaProposta,
  converterPropostaEmContrato,
} from '../../lib/contratos/conversao.ts';
import { enviarProposta, registrarDecisaoDaProposta } from '../../lib/propostas/ciclo.ts';
import {
  adicionarItem,
  criarProposta,
  definirCondicoes,
  versaoAtual,
} from '../../lib/propostas/montagem.ts';
import { EscopoIncorretoError, PermissaoNegadaError } from '../../lib/auth/rbac.ts';
import { eventosDaEntidade } from '../ajuda/auditoria-bruta.ts';
import { definirEscritor } from '../../lib/log.ts';

definirEscritor(() => {});

const AGORA = T0.toISOString();
const DEPOIS = new Date('2026-11-26T15:00:00.000Z');
const MAIS_TARDE = new Date('2026-11-27T10:00:00.000Z');
const OUTRO_DIA = new Date('2026-11-28T10:00:00.000Z');
const CONVERSAO = new Date('2026-11-29T09:30:00.000Z');

/** O envio grava o documento da versão: teste não escreve na raiz. */
const armazenamento = criarArmazenamentoLocal({
  raiz: mkdtempSync(join(tmpdir(), 'flex-conversao-')),
});

const CTX = {
  ator: { tipo: 'USUARIO' as const, userId: 'usr_f', nome: 'Caio (Flex)', email: 'caio@flex.test' },
  origem: { area: 'PAINEL' as const, ip: '203.0.113.7', userAgent: 'teste' },
  agora: DEPOIS,
  armazenamento,
};

const em = (quando: Date) => ({ ...CTX, agora: quando });

/** As condições que a conversão tem de herdar, todas diferentes do padrão. */
const CONDICOES = {
  prazoMeses: 24,
  fidelidadeMeses: 12,
  periodicidade: 'TRIMESTRAL' as const,
  diaVencimento: 10,
  condicoesPagamento: 'Boleto, com 5 dias úteis de carência.',
  indiceReajuste: 'IPCA' as const,
  reajustePeriodicidadeMeses: 12,
  escopo:
    'Plataforma de leilões judiciais, com dois ambientes, integração de pagamento e treinamento da equipe.',
  observacoes: 'Implantação a partir de janeiro, conforme cronograma acordado em reunião.',
};

function comLead(c: Cenario, organizacao = 'org_a', leadId = 'led_1', status = 'NEGOCIACAO'): void {
  c.db.run(
    `INSERT INTO leads (id, organization_id, protocolo, status, status_em, enviado_em, motivo_perda_id, razao_social, cnpj, criado_em, atualizado_em)
     VALUES (?, ?, ?, ?, ?, ?, NULL, ?, ?, ?, ?)`,
    [
      leadId,
      organizacao,
      `FX-2026-${leadId.toUpperCase()}`,
      status,
      AGORA,
      AGORA,
      'Alfa Leilões e Gestão Patrimonial Ltda',
      organizacao === 'org_a' ? '11111111000191' : '22222222000192',
      AGORA,
      AGORA,
    ],
  );
}

/** Proposta montada, enviada e aceita: o ponto de partida da conversão. */
async function propostaAceita(c: Cenario, { organizacao = 'org_a', leadId = 'led_1' } = {}) {
  const criada = criarProposta(
    c.db,
    c.ctxFlex,
    { organizacao, titulo: 'Plataforma de leilões — plano Alfa', leadId },
    CTX,
  );
  assert.equal(criada.ok, true, JSON.stringify(criada));
  if (!criada.ok) throw new Error('inalcançável');

  const condicoes = definirCondicoes(
    c.db,
    c.ctxFlex,
    { organizacao, propostaId: criada.propostaId, ...CONDICOES, validaAte: '2026-12-31' },
    CTX,
  );
  assert.equal(condicoes.ok, true, JSON.stringify(condicoes));

  const item = adicionarItem(
    c.db,
    c.ctxFlex,
    {
      organizacao,
      propostaId: criada.propostaId,
      categoria: 'MENSALIDADE',
      recorrencia: 'MENSAL',
      descricao: 'Mensalidade da plataforma',
      valorUnitarioCentavos: 250_000,
    },
    CTX,
  );
  assert.equal(item.ok, true, JSON.stringify(item));

  const envio = await enviarProposta(
    c.db,
    c.ctxFlex,
    { organizacao, propostaId: criada.propostaId },
    em(MAIS_TARDE),
  );
  assert.equal(envio.ok, true, JSON.stringify(envio));

  const decisao = registrarDecisaoDaProposta(
    c.db,
    c.ctxFlex,
    { organizacao, propostaId: criada.propostaId, decisao: 'ACEITA' },
    em(OUTRO_DIA),
  );
  assert.equal(decisao.ok, true, JSON.stringify(decisao));

  return { propostaId: criada.propostaId, versaoId: criada.versaoId as string };
}

/** A mesma proposta, enviada e **não** decidida. */
async function propostaEnviada(c: Cenario, { organizacao = 'org_a', leadId = 'led_1' } = {}) {
  const criada = criarProposta(
    c.db,
    c.ctxFlex,
    { organizacao, titulo: 'Plataforma de leilões — plano Alfa', leadId },
    CTX,
  );
  assert.equal(criada.ok, true, JSON.stringify(criada));
  if (!criada.ok) throw new Error('inalcançável');
  const condicoes = definirCondicoes(
    c.db,
    c.ctxFlex,
    { organizacao, propostaId: criada.propostaId, ...CONDICOES, validaAte: '2026-12-31' },
    CTX,
  );
  assert.equal(condicoes.ok, true, JSON.stringify(condicoes));
  const item = adicionarItem(
    c.db,
    c.ctxFlex,
    {
      organizacao,
      propostaId: criada.propostaId,
      categoria: 'MENSALIDADE',
      recorrencia: 'MENSAL',
      descricao: 'Mensalidade da plataforma',
      valorUnitarioCentavos: 250_000,
    },
    CTX,
  );
  assert.equal(item.ok, true, JSON.stringify(item));
  const envio = await enviarProposta(
    c.db,
    c.ctxFlex,
    { organizacao, propostaId: criada.propostaId },
    em(MAIS_TARDE),
  );
  assert.equal(envio.ok, true, JSON.stringify(envio));
  return { propostaId: criada.propostaId, versaoId: criada.versaoId as string };
}

type LinhaContrato = {
  id: string;
  organization_id: string;
  proposta_id: string | null;
  codigo: string;
  titulo: string;
  status: string;
  status_em: string;
  vigencia_inicio_em: string | null;
  vigencia_fim_em: string | null;
  rescindido_em: string | null;
  responsavel_user_id: string | null;
  criado_por_user_id: string | null;
  criado_em: string;
  excluido_em: string | null;
};

const contrato = (c: Cenario, id: string) =>
  c.db.one<LinhaContrato>('SELECT * FROM contratos WHERE id = ?', [id]);

const versaoDoContrato = (c: Cenario, contratoId: string) =>
  c.db.one<Record<string, string | number | null>>(
    'SELECT * FROM contrato_versoes WHERE contrato_id = ? AND atual = 1',
    [contratoId],
  );

// ---------------------------------------------------------------------------

describe('conversão — o contrato nasce da proposta aceita, sem redigitação', () => {
  test('converte: contrato RASCUNHO, versão 1 ORIGINAL aberta, apontando a versão aceita', async () => {
    const c = cenarioDuasEmpresas();
    comLead(c);
    const { propostaId, versaoId } = await propostaAceita(c);

    const r = converterPropostaEmContrato(
      c.db,
      c.ctxFlex,
      { organizacao: 'org_a', propostaId },
      em(CONVERSAO),
    );
    assert.equal(r.ok, true, JSON.stringify(r));
    if (!r.ok) throw new Error('inalcançável');

    const linha = contrato(c, r.contratoId);
    assert.equal(linha?.organization_id, 'org_a');
    assert.equal(linha?.proposta_id, propostaId);
    assert.equal(linha?.status, 'RASCUNHO');
    assert.equal(linha?.status_em, CONVERSAO.toISOString());
    assert.equal(linha?.criado_em, CONVERSAO.toISOString());
    assert.equal(linha?.codigo, 'CTR-2026-0001');
    assert.equal(r.codigo, 'CTR-2026-0001');
    // Título herdado, e não redigitado: é o mesmo negócio.
    assert.equal(linha?.titulo, 'Plataforma de leilões — plano Alfa');
    // Responsável da proposta, porque a entrada não mandou outro.
    assert.equal(linha?.responsavel_user_id, 'usr_f');
    assert.equal(linha?.criado_por_user_id, 'usr_f');
    // Vigência e rescisão ficam vazias: nada vigora neste passo.
    assert.equal(linha?.vigencia_inicio_em, null);
    assert.equal(linha?.vigencia_fim_em, null);
    assert.equal(linha?.rescindido_em, null);
    assert.equal(linha?.excluido_em, null);

    const versao = versaoDoContrato(c, r.contratoId);
    assert.equal(versao?.id, r.versaoId);
    assert.equal(versao?.numero, 1);
    assert.equal(versao?.atual, 1);
    assert.equal(versao?.tipo, 'ORIGINAL');
    assert.equal(versao?.proposta_versao_id, versaoId);
    assert.equal(versao?.exige_aceite, 1);
    // Aberta: montar não é apresentar. Congelamento, documento e envio são o
    // passo seguinte, e nenhuma coluna deles nasce preenchida aqui.
    assert.equal(versao?.congelada_em, null);
    assert.equal(versao?.enviada_em, null);
    assert.equal(versao?.documento_storage_chave, null);
    assert.equal(versao?.documento_sha256, null);
    // Aditivo tem resumo de alteração; original, não.
    assert.equal(versao?.alteracao_resumo, null);
    // E nenhum aceite nasce com a conversão.
    assert.equal(c.db.one<{ n: number }>('SELECT COUNT(*) AS n FROM aceites')?.n, 0);
    c.db.close();
  });

  test('sem redigitação: as dez colunas herdadas chegam iguais às da versão aceita', async () => {
    const c = cenarioDuasEmpresas();
    comLead(c);
    const { propostaId } = await propostaAceita(c);
    const daProposta = versaoAtual(c.db, c.ctxFlex, propostaId, 'org_a');
    assert.ok(daProposta);

    const r = converterPropostaEmContrato(
      c.db,
      c.ctxFlex,
      { organizacao: 'org_a', propostaId },
      em(CONVERSAO),
    );
    assert.equal(r.ok, true, JSON.stringify(r));
    if (!r.ok) throw new Error('inalcançável');
    const doContrato = versaoDoContrato(c, r.contratoId);
    assert.ok(doContrato);

    // A lista única percorrida nos dois lados: o que o módulo copia é o que o
    // teste compara. Coluna herdada que saísse da escrita apareceria aqui.
    for (const coluna of COLUNAS_HERDADAS) {
      assert.equal(
        doContrato[coluna],
        daProposta[coluna],
        `coluna ${coluna} não foi herdada da versão de proposta aceita`,
      );
    }
    // E as condições são as do cenário, não os padrões do banco — sem isto o
    // laço acima passaria comparando dois `MENSAL` que ninguém escolheu.
    assert.equal(doContrato.prazo_meses, 24);
    assert.equal(doContrato.fidelidade_meses, 12);
    assert.equal(doContrato.pagamento_periodicidade, 'TRIMESTRAL');
    assert.equal(doContrato.pagamento_dia_vencimento, 10);
    assert.equal(doContrato.pagamento_condicoes, CONDICOES.condicoesPagamento);
    assert.equal(doContrato.reajuste_indice, 'IPCA');
    assert.equal(doContrato.reajuste_periodicidade_meses, 12);
    assert.equal(doContrato.escopo, CONDICOES.escopo);
    assert.equal(doContrato.observacoes, CONDICOES.observacoes);
    c.db.close();
  });

  test('nenhuma coluna de dinheiro atravessa: o valor continua na versão de proposta', async () => {
    const c = cenarioDuasEmpresas();
    comLead(c);
    const { propostaId } = await propostaAceita(c);
    const r = converterPropostaEmContrato(
      c.db,
      c.ctxFlex,
      { organizacao: 'org_a', propostaId },
      em(CONVERSAO),
    );
    assert.equal(r.ok, true, JSON.stringify(r));
    if (!r.ok) throw new Error('inalcançável');

    // D-224: duas cópias do mesmo valor divergiriam no primeiro aditivo. O
    // contrato guarda a referência à versão congelada, e é ela que tem preço.
    const colunas = c.db
      .query<{ name: string }>("SELECT name FROM pragma_table_info('contrato_versoes')")
      .map((l) => l.name);
    for (const suspeita of colunas) {
      assert.ok(
        !/centavos|valor|preco|desconto|total/i.test(suspeita),
        `contrato_versoes ganhou coluna de dinheiro: ${suspeita}`,
      );
    }
    const versao = versaoDoContrato(c, r.contratoId);
    const itens = c.db.one<{ n: number }>(
      'SELECT COUNT(*) AS n FROM proposta_itens WHERE versao_id = ?',
      [String(versao?.proposta_versao_id)],
    );
    assert.equal(itens?.n, 1);
    c.db.close();
  });

  test('converter não libera acesso ao produto, não contrata e não cobra', async () => {
    const c = cenarioDuasEmpresas();
    comLead(c);
    const { propostaId } = await propostaAceita(c);
    const antes = c.db.one<{ status: string }>('SELECT status FROM organizations WHERE id = ?', [
      'org_a',
    ]);

    const r = converterPropostaEmContrato(
      c.db,
      c.ctxFlex,
      { organizacao: 'org_a', propostaId },
      em(CONVERSAO),
    );
    assert.equal(r.ok, true, JSON.stringify(r));

    // A regra inegociável da seção 2: acesso depende de aprovação comercial,
    // contrato formalizado **e** provisionamento. Converter é o primeiro dos
    // três, e o estado da empresa não se move por causa dele.
    const depois = c.db.one<{ status: string }>('SELECT status FROM organizations WHERE id = ?', [
      'org_a',
    ]);
    assert.equal(depois?.status, antes?.status);
    const lead = c.db.one<{ status: string }>('SELECT status FROM leads WHERE id = ?', ['led_1']);
    assert.equal(lead?.status, 'NEGOCIACAO');

    // Nem acesso, nem assinatura, nem cobrança. **Hoje nenhuma destas seis
    // tabelas existe**, então este laço é sentinela das fases 5 e 6 (D-227) e
    // não prova nada agora: o que sustenta o inegociável neste instante são as
    // duas comparações de status acima e a contagem abaixo. Quando a tabela
    // nascer, o laço passa a cobrar nenhuma linha, sem ninguém lembrar dele.
    const tabelas = c.db
      .query<{ name: string }>("SELECT name FROM sqlite_master WHERE type = 'table'")
      .map((l) => l.name);
    for (const proibida of ['product_access', 'assinaturas', 'subscriptions', 'invoices', 'faturas', 'payments']) {
      if (!tabelas.includes(proibida)) continue;
      assert.equal(
        c.db.one<{ n: number }>(`SELECT COUNT(*) AS n FROM ${proibida}`)?.n,
        0,
        `converter escreveu em ${proibida}: conversão não libera nem cobra`,
      );
    }
    // E o contrato criado não está ATIVO: o banco exige aceite e início de
    // vigência para isso (D-226), e nenhum dos dois existe aqui.
    assert.equal(
      c.db.one<{ n: number }>("SELECT COUNT(*) AS n FROM contratos WHERE status <> 'RASCUNHO'")?.n,
      0,
    );
    c.db.close();
  });

  test('responsável explícito entra; id inventado é recusado com motivo', async () => {
    const c = cenarioDuasEmpresas();
    comLead(c);
    const { propostaId } = await propostaAceita(c);

    const inventado = converterPropostaEmContrato(
      c.db,
      c.ctxFlex,
      { organizacao: 'org_a', propostaId, responsavelUserId: 'usr_que_nao_existe' },
      em(CONVERSAO),
    );
    assert.deepEqual(inventado, {
      ok: false,
      motivo: 'responsavel_invalido',
      campo: 'responsavelUserId',
    });
    // Recusa não deixa contrato pela metade: a transação não gravou nada.
    assert.equal(c.db.one<{ n: number }>('SELECT COUNT(*) AS n FROM contratos')?.n, 0);

    // `ctxComPapel` aqui serve só para criar a linha `usr_comercial` em
    // `users` com escopo FLEX: é um id de responsável que existe e é da Flex.
    ctxComPapel(c.db, 'COMERCIAL');
    const r = converterPropostaEmContrato(
      c.db,
      c.ctxFlex,
      { organizacao: 'org_a', propostaId, responsavelUserId: 'usr_comercial' },
      em(CONVERSAO),
    );
    assert.equal(r.ok, true, JSON.stringify(r));
    if (!r.ok) throw new Error('inalcançável');
    assert.equal(contrato(c, r.contratoId)?.responsavel_user_id, 'usr_comercial');
    c.db.close();
  });

  test('números de contrato são sequenciais por ano, e independentes da empresa', async () => {
    const c = cenarioDuasEmpresas();
    comLead(c);
    comLead(c, 'org_b', 'led_2');
    const alfa = await propostaAceita(c);
    const beta = await propostaAceita(c, { organizacao: 'org_b', leadId: 'led_2' });

    const primeiro = converterPropostaEmContrato(
      c.db,
      c.ctxFlex,
      { organizacao: 'org_a', propostaId: alfa.propostaId },
      em(CONVERSAO),
    );
    const segundo = converterPropostaEmContrato(
      c.db,
      c.ctxFlex,
      { organizacao: 'org_b', propostaId: beta.propostaId },
      em(CONVERSAO),
    );
    assert.equal(primeiro.ok && primeiro.codigo, 'CTR-2026-0001');
    // Único em toda a Flex, e não por empresa: dois clientes com o contrato 1
    // é confusão garantida na primeira ligação.
    assert.equal(segundo.ok && segundo.codigo, 'CTR-2026-0002');
    c.db.close();
  });
});

describe('conversão — o que não converte', () => {
  test('proposta enviada e não decidida não converte', async () => {
    const c = cenarioDuasEmpresas();
    comLead(c);
    const { propostaId } = await propostaEnviada(c);

    const r = converterPropostaEmContrato(
      c.db,
      c.ctxFlex,
      { organizacao: 'org_a', propostaId },
      em(CONVERSAO),
    );
    assert.deepEqual(r, { ok: false, motivo: 'proposta_nao_aceita' });
    assert.equal(c.db.one<{ n: number }>('SELECT COUNT(*) AS n FROM contratos')?.n, 0);
    c.db.close();
  });

  test('proposta recusada não converte', async () => {
    const c = cenarioDuasEmpresas();
    comLead(c);
    const { propostaId } = await propostaEnviada(c);
    const recusa = registrarDecisaoDaProposta(
      c.db,
      c.ctxFlex,
      {
        organizacao: 'org_a',
        propostaId,
        decisao: 'RECUSADA',
        motivo: 'Preço acima do orçamento aprovado.',
      },
      em(OUTRO_DIA),
    );
    assert.equal(recusa.ok, true, JSON.stringify(recusa));

    const r = converterPropostaEmContrato(
      c.db,
      c.ctxFlex,
      { organizacao: 'org_a', propostaId },
      em(CONVERSAO),
    );
    assert.deepEqual(r, { ok: false, motivo: 'proposta_nao_aceita' });
    assert.equal(c.db.one<{ n: number }>('SELECT COUNT(*) AS n FROM contratos')?.n, 0);
    c.db.close();
  });

  test('proposta em rascunho não converte, mesmo com condições montadas', async () => {
    const c = cenarioDuasEmpresas();
    comLead(c);
    const criada = criarProposta(
      c.db,
      c.ctxFlex,
      { organizacao: 'org_a', titulo: 'Rascunho', leadId: 'led_1' },
      CTX,
    );
    assert.equal(criada.ok, true, JSON.stringify(criada));
    if (!criada.ok) throw new Error('inalcançável');

    const r = converterPropostaEmContrato(
      c.db,
      c.ctxFlex,
      { organizacao: 'org_a', propostaId: criada.propostaId },
      em(CONVERSAO),
    );
    assert.deepEqual(r, { ok: false, motivo: 'proposta_nao_aceita' });
    c.db.close();
  });

  test('proposta inexistente devolve motivo, e não exceção', async () => {
    const c = cenarioDuasEmpresas();
    const r = converterPropostaEmContrato(
      c.db,
      c.ctxFlex,
      { organizacao: 'org_a', propostaId: 'prp_inventada' },
      em(CONVERSAO),
    );
    assert.deepEqual(r, { ok: false, motivo: 'proposta_inexistente' });
    c.db.close();
  });

  test('a mesma proposta não gera dois contratos', async () => {
    const c = cenarioDuasEmpresas();
    comLead(c);
    const { propostaId } = await propostaAceita(c);

    const primeiro = converterPropostaEmContrato(
      c.db,
      c.ctxFlex,
      { organizacao: 'org_a', propostaId },
      em(CONVERSAO),
    );
    assert.equal(primeiro.ok, true, JSON.stringify(primeiro));
    if (!primeiro.ok) throw new Error('inalcançável');

    const segundo = converterPropostaEmContrato(
      c.db,
      c.ctxFlex,
      { organizacao: 'org_a', propostaId },
      em(new Date('2026-11-30T09:00:00.000Z')),
    );
    assert.deepEqual(segundo, {
      ok: false,
      motivo: 'contrato_existente',
      // O id do que já existe, para a tela levar até ele em vez de oferecer o
      // botão de novo.
      contratoId: primeiro.contratoId,
    });
    assert.equal(c.db.one<{ n: number }>('SELECT COUNT(*) AS n FROM contratos')?.n, 1);
    c.db.close();
  });

  test('contrato em rascunho excluído libera a proposta para converter de novo', async () => {
    const c = cenarioDuasEmpresas();
    comLead(c);
    const { propostaId } = await propostaAceita(c);
    const primeiro = converterPropostaEmContrato(
      c.db,
      c.ctxFlex,
      { organizacao: 'org_a', propostaId },
      em(CONVERSAO),
    );
    assert.equal(primeiro.ok, true, JSON.stringify(primeiro));
    if (!primeiro.ok) throw new Error('inalcançável');

    // Exclusão lógica só é permitida em rascunho (D-230): é o descarte de um
    // instrumento que nunca foi apresentado.
    c.db.run('UPDATE contratos SET excluido_em = ? WHERE id = ?', [
      CONVERSAO.toISOString(),
      primeiro.contratoId,
    ]);

    const segundo = converterPropostaEmContrato(
      c.db,
      c.ctxFlex,
      { organizacao: 'org_a', propostaId },
      em(new Date('2026-11-30T09:00:00.000Z')),
    );
    assert.equal(segundo.ok, true, JSON.stringify(segundo));
    if (!segundo.ok) throw new Error('inalcançável');
    assert.notEqual(segundo.contratoId, primeiro.contratoId);
    // E o número não se reaproveita: dois instrumentos com o mesmo nome é o
    // que `proximoCodigo` evita contando o excluído.
    assert.equal(segundo.codigo, 'CTR-2026-0002');
    c.db.close();
  });

  test('versão atual que não está aceita não converte, e o banco recusa herdá-la', async () => {
    const c = cenarioDuasEmpresas();
    comLead(c);
    const { propostaId, versaoId } = await propostaAceita(c);

    // Dado corrompido de propósito: a proposta continua ACEITA, mas a versão
    // atual passa a ser uma aberta. É o estado que a função tem de recusar com
    // motivo legível em vez de converter sobre rascunho — `atual` não é
    // coluna travada pela imutabilidade da versão congelada, então este
    // caminho é alcançável por escrita direta.
    c.db.run('UPDATE proposta_versoes SET atual = 0 WHERE id = ?', [versaoId]);
    c.db.run(
      `INSERT INTO proposta_versoes
         (id, organization_id, proposta_id, numero, atual, criado_em, atualizado_em)
       VALUES ('pvs_aberta', 'org_a', ?, 2, 1, ?, ?)`,
      [propostaId, AGORA, AGORA],
    );

    const r = converterPropostaEmContrato(
      c.db,
      c.ctxFlex,
      { organizacao: 'org_a', propostaId },
      em(CONVERSAO),
    );
    assert.deepEqual(r, { ok: false, motivo: 'versao_nao_aceita' });
    assert.equal(c.db.one<{ n: number }>('SELECT COUNT(*) AS n FROM contratos')?.n, 0);

    // E o gatilho do banco é a última linha de defesa: mesmo uma escrita que
    // passasse por cima da função não herda versão não congelada nem recusada.
    assert.throws(
      () =>
        c.db.run(
          `INSERT INTO contrato_versoes
             (id, organization_id, contrato_id, numero, atual, tipo, proposta_versao_id, criado_em, atualizado_em)
           VALUES ('cvs_x', 'org_a', 'ctr_x', 1, 1, 'ORIGINAL', 'pvs_aberta', ?, ?)`,
          [AGORA, AGORA],
        ),
      /congelada e aceita/,
    );
    c.db.close();
  });
});

describe('conversão — o que não converte (continuação)', () => {
  test('responsável de outra empresa, inativo ou excluído é recusado', async () => {
    const c = cenarioDuasEmpresas();
    comLead(c);
    const { propostaId } = await propostaAceita(c);

    // `usr_b` é usuário **cliente da Beta**. Gravá-lo como responsável do
    // contrato da Alfa faria a ficha nomear alguém da outra empresa, e toda
    // rotina futura que avise o responsável mandaria dado contratual da Alfa
    // para a Beta (achado 1 da revisão da 3.14).
    c.db.run(
      `INSERT INTO users (id, escopo, nome, email, senha_hash, ativo, excluido_em, criado_em, atualizado_em)
       VALUES ('usr_desligado', 'FLEX', 'Saiu da Flex', 'saiu@flex.test', 'h', 0, ?, ?, ?)`,
      [AGORA, AGORA, AGORA],
    );

    for (const alvo of ['usr_b', 'usr_a', 'usr_desligado']) {
      const r = converterPropostaEmContrato(
        c.db,
        c.ctxFlex,
        { organizacao: 'org_a', propostaId, responsavelUserId: alvo },
        em(CONVERSAO),
      );
      assert.deepEqual(
        r,
        { ok: false, motivo: 'responsavel_invalido', campo: 'responsavelUserId' },
        `${alvo} foi aceito como responsável de contrato`,
      );
    }
    assert.equal(c.db.one<{ n: number }>('SELECT COUNT(*) AS n FROM contratos')?.n, 0);
    c.db.close();
  });

  test('responsável que a proposta já tinha é herdado mesmo depois de a pessoa sair', async () => {
    const c = cenarioDuasEmpresas();
    comLead(c);
    const { propostaId } = await propostaAceita(c);
    // O vínculo é histórico: recusar a conversão porque quem conduzia saiu da
    // Flex travaria uma operação legítima por um dado que ninguém digitou
    // agora. `ON DELETE SET NULL` é quem cuida da saída.
    c.db.run("UPDATE users SET ativo = 0 WHERE id = 'usr_f'");

    const r = converterPropostaEmContrato(
      c.db,
      c.ctxFlex,
      { organizacao: 'org_a', propostaId },
      em(CONVERSAO),
    );
    assert.equal(r.ok, true, JSON.stringify(r));
    if (!r.ok) throw new Error('inalcançável');
    assert.equal(contrato(c, r.contratoId)?.responsavel_user_id, 'usr_f');
    c.db.close();
  });

  test('o banco também recusa o segundo contrato vivo da mesma proposta', async () => {
    const c = cenarioDuasEmpresas();
    comLead(c);
    const { propostaId } = await propostaAceita(c);
    const primeiro = converterPropostaEmContrato(
      c.db,
      c.ctxFlex,
      { organizacao: 'org_a', propostaId },
      em(CONVERSAO),
    );
    assert.equal(primeiro.ok, true, JSON.stringify(primeiro));

    // D-232 passou a ter árbitro no banco (migração 015): a aplicação recusa
    // com motivo, e uma escrita que passe por cima dela também não cria o
    // gêmeo (achado 4 da revisão).
    assert.throws(
      () =>
        c.db.run(
          `INSERT INTO contratos
             (id, organization_id, proposta_id, codigo, titulo, status, status_em, criado_em, atualizado_em)
           VALUES ('ctr_gemeo', 'org_a', ?, 'CTR-2026-9999', 'Gêmeo', 'RASCUNHO', ?, ?, ?)`,
          [propostaId, AGORA, AGORA, AGORA],
        ),
      /idx_contratos_proposta_viva|UNIQUE/,
    );
    assert.equal(c.db.one<{ n: number }>('SELECT COUNT(*) AS n FROM contratos')?.n, 1);
    c.db.close();
  });

  test('o número continua de onde o ano parou, inclusive sobre linha gravada por fora', async () => {
    const c = cenarioDuasEmpresas();
    comLead(c);
    const { propostaId } = await propostaAceita(c);
    // Sem passar pela conversão: é o caminho de importação, e `proximoCodigo`
    // tem de contá-lo. Sem este teste, a sequência só era exercida pela
    // própria função que a produz (achado 5 da revisão).
    c.db.run(
      `INSERT INTO contratos
         (id, organization_id, codigo, titulo, status, status_em, criado_em, atualizado_em)
       VALUES ('ctr_antigo', 'org_a', 'CTR-2026-0007', 'Importado', 'RASCUNHO', ?, ?, ?)`,
      [AGORA, AGORA, AGORA],
    );

    const r = converterPropostaEmContrato(
      c.db,
      c.ctxFlex,
      { organizacao: 'org_a', propostaId },
      em(CONVERSAO),
    );
    assert.equal(r.ok && r.codigo, 'CTR-2026-0008');
    c.db.close();
  });

  test('proposta aceita sem nenhuma versão atual devolve versao_inexistente', async () => {
    const c = cenarioDuasEmpresas();
    comLead(c);
    const { propostaId, versaoId } = await propostaAceita(c);
    // Dado corrompido: a proposta ficou ACEITA e a versão deixou de ser a
    // atual. `versao_inexistente` é um dos motivos declarados, e nenhum teste
    // o exercia (achado 5 da revisão).
    c.db.run('UPDATE proposta_versoes SET atual = 0 WHERE id = ?', [versaoId]);

    const r = converterPropostaEmContrato(
      c.db,
      c.ctxFlex,
      { organizacao: 'org_a', propostaId },
      em(CONVERSAO),
    );
    assert.deepEqual(r, { ok: false, motivo: 'versao_inexistente' });
    c.db.close();
  });
});

describe('conversão — trilha', () => {
  test('a conversão deixa autor, data e o caminho de volta até a versão de proposta', async () => {
    const c = cenarioDuasEmpresas();
    comLead(c);
    const { propostaId, versaoId } = await propostaAceita(c);

    const r = converterPropostaEmContrato(
      c.db,
      c.ctxFlex,
      { organizacao: 'org_a', propostaId },
      em(CONVERSAO),
    );
    assert.equal(r.ok, true, JSON.stringify(r));
    if (!r.ok) throw new Error('inalcançável');

    const eventos = eventosDaEntidade(c.db, 'contratos', r.contratoId);
    assert.equal(eventos.length, 1);
    const evento = eventos[0];
    assert.equal(evento?.acao, ACAO_CONTRATO.convertido);
    assert.equal(evento?.ator_user_id, 'usr_f');
    assert.equal(evento?.ocorrido_em, CONVERSAO.toISOString());
    assert.equal(evento?.organization_id, 'org_a');
    const detalhe = JSON.parse(String(evento?.detalhe ?? '{}')) as Record<string, unknown>;
    assert.equal(detalhe.numeroContrato, 'CTR-2026-0001');
    assert.equal(detalhe.propostaId, propostaId);
    assert.equal(detalhe.propostaVersaoId, versaoId);
    assert.equal(detalhe.tipo, 'ORIGINAL');
    assert.equal(detalhe.numeroVersao, 1);
    // A lista do que veio copiado: é o que uma auditoria precisa para refazer
    // o caminho até a versão congelada e conferir que nada foi digitado.
    assert.deepEqual(detalhe.herdado, [...COLUNAS_HERDADAS]);

    // E os **valores** herdados, com par anterior/novo, uma linha por coluna:
    // sem isto, dez condições comerciais entravam no banco sem nenhum valor na
    // trilha (achado 7 da revisão).
    const daVersao = eventosDaEntidade(c.db, 'contrato_versoes', r.versaoId);
    const porCampo = new Map(daVersao.map((l) => [l.campo, l]));
    const versao = versaoDoContrato(c, r.contratoId);
    // Uma linha por coluna que **passou a valer algo**: `registrarAlteracao`
    // não grava campo cujo antes e depois são iguais, e aqui o antes é sempre
    // nulo — então coluna herdada nula (reajuste sem observação, neste
    // cenário) não gera linha, e é certo que não gere.
    const comValor = COLUNAS_HERDADAS.filter((coluna) => versao?.[coluna] !== null);
    assert.equal(daVersao.length, comValor.length);
    assert.ok(comValor.length >= 9);
    for (const coluna of comValor) {
      const linha = porCampo.get(coluna);
      assert.ok(linha, `a trilha não registrou ${coluna}`);
      assert.equal(linha?.valor_anterior, null);
      assert.equal(linha?.acao, ACAO_CONTRATO.convertido);
      assert.equal(linha?.ator_user_id, 'usr_f');
    }
    assert.equal(porCampo.get('prazo_meses')?.valor_novo, '24');
    assert.equal(porCampo.get('pagamento_periodicidade')?.valor_novo, 'TRIMESTRAL');
    assert.equal(porCampo.get('escopo')?.valor_novo, CONDICOES.escopo);
    c.db.close();
  });
});

describe('conversão — alcance: empresa, permissão e papel', () => {
  test('sessão de empresa não converte, nem a proposta da própria empresa', async () => {
    const c = cenarioDuasEmpresas();
    comLead(c);
    const { propostaId } = await propostaAceita(c);

    // Formalizar contrato é ato da Flex. O escopo é conferido antes da
    // permissão, então a recusa não depende de qual permissão um papel de
    // cliente venha a receber — e o teste exige **este** erro.
    for (const alvo of [c.ctxClienteA, c.ctxClienteB]) {
      assert.throws(
        () =>
          converterPropostaEmContrato(
            c.db,
            alvo,
            { organizacao: 'org_a', propostaId },
            em(CONVERSAO),
          ),
        EscopoIncorretoError,
      );
    }
    assert.equal(c.db.one<{ n: number }>('SELECT COUNT(*) AS n FROM contratos')?.n, 0);
    c.db.close();
  });

  test('pedir a proposta da Alfa com a organização da Beta não acha nada', async () => {
    const c = cenarioDuasEmpresas();
    comLead(c);
    const { propostaId } = await propostaAceita(c);

    const r = converterPropostaEmContrato(
      c.db,
      c.ctxFlex,
      { organizacao: 'org_b', propostaId },
      em(CONVERSAO),
    );
    assert.deepEqual(r, { ok: false, motivo: 'proposta_inexistente' });
    assert.equal(c.db.one<{ n: number }>('SELECT COUNT(*) AS n FROM contratos')?.n, 0);
    c.db.close();
  });

  test('o contrato da Alfa não aparece para quem pergunta pela Beta', async () => {
    const c = cenarioDuasEmpresas();
    comLead(c);
    const { propostaId } = await propostaAceita(c);
    const r = converterPropostaEmContrato(
      c.db,
      c.ctxFlex,
      { organizacao: 'org_a', propostaId },
      em(CONVERSAO),
    );
    assert.equal(r.ok, true, JSON.stringify(r));

    assert.ok(contratoDaProposta(c.db, c.ctxFlex, propostaId, 'org_a'));
    assert.equal(contratoDaProposta(c.db, c.ctxFlex, propostaId, 'org_b'), null);
    // Nenhuma sessão de empresa lê daqui, nem a da própria empresa com a
    // própria organização: `contrato.ler` é de área AMBAS, mas esta leitura é
    // do Painel, e o que ela devolveria é um RASCUNHO que nunca foi
    // apresentado (D-234). A guarda de escopo barra antes de a pergunta chegar
    // ao tenant — por isso o erro é **este**, e não `AcessoCruzadoError`. A
    // asserção antiga ("Beta pedindo org_b não acha nada") passava só por
    // falta de massa na Beta, e não provava nada (achado 6 da revisão).
    for (const [alvo, organizacao] of [
      [c.ctxClienteA, 'org_a'],
      [c.ctxClienteB, 'org_a'],
      [c.ctxClienteB, 'org_b'],
    ] as const) {
      assert.throws(
        () => contratoDaProposta(c.db, alvo, propostaId, organizacao),
        EscopoIncorretoError,
      );
    }
    c.db.close();
  });

  test('papel da Flex sem preço não converte', async () => {
    const c = cenarioDuasEmpresas();
    comLead(c);
    const { propostaId } = await propostaAceita(c);
    // Tirar só `preco.ler` do papel comercial é o que isola a conferência de
    // preço das outras duas permissões: sem isto, nenhum teste falharia se ela
    // saísse de `PERMISSOES_CONVERTER`.
    c.db.run(
      "DELETE FROM role_permissions WHERE role_id = 'rol_comercial' AND permission_id = 'per_preco_ler'",
    );
    const comercial = ctxComPapel(c.db, 'COMERCIAL');

    assert.throws(
      () =>
        converterPropostaEmContrato(
          c.db,
          comercial,
          { organizacao: 'org_a', propostaId },
          em(CONVERSAO),
        ),
      PermissaoNegadaError,
    );
    assert.equal(c.db.one<{ n: number }>('SELECT COUNT(*) AS n FROM contratos')?.n, 0);
    c.db.close();
  });

  test('suporte e técnico não convertem proposta em contrato', async () => {
    const c = cenarioDuasEmpresas();
    comLead(c);
    const { propostaId } = await propostaAceita(c);

    for (const papel of ['SUPORTE', 'TECNICO']) {
      const ctx = ctxComPapel(c.db, papel);
      assert.throws(
        () =>
          converterPropostaEmContrato(
            c.db,
            ctx,
            { organizacao: 'org_a', propostaId },
            em(CONVERSAO),
          ),
        PermissaoNegadaError,
        `papel ${papel} converteu proposta em contrato`,
      );
    }
    assert.equal(c.db.one<{ n: number }>('SELECT COUNT(*) AS n FROM contratos')?.n, 0);
    c.db.close();
  });
});
