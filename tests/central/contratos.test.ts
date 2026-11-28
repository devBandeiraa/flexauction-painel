/**
 * Contratos na Central: ler, baixar e aceitar (tarefa 4.10, seção 5.4).
 *
 * O que estes testes cobram, em ordem de importância:
 *
 *  1. **isolamento**: a empresa B não lê, não lista, não baixa e não aceita
 *     contrato da empresa A, nem passando o id dela na chamada;
 *  2. **quem pode**: a leitura exige escopo `CLIENTE` e `contrato.ler`; o
 *     aceite exige `contrato.aceitar`, que no catálogo é só do representante
 *     legal — administrador da empresa não aceita;
 *  3. **a evidência**: o aceite grava origem `CENTRAL`, IP, agente, a declaração
 *     da constante (não uma frase da entrada), nome e e-mail copiados do
 *     cadastro, e o `sha256` do documento apresentado;
 *  4. **ação afirmativa e evidência técnica são condição**: sem a caixa marcada
 *     ou sem IP e agente, não há aceite;
 *  5. **aceite não se repete** e **aceite não libera o produto**: nenhuma linha
 *     nasce em acesso, assinatura ou cobrança;
 *  6. **a cópia é conferida**: entrega com hash batendo, recusa registrada
 *     quando o objeto no armazenamento divergiu, e comprovante derivado da
 *     evidência gravada;
 *  7. **trilha**: aceite e ativação na mesma transação, com valor anterior e
 *     valor novo.
 */
import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { criarArmazenamentoLocal } from '../../lib/integracoes/armazenamento/index.ts';
import { cenarioDuasEmpresas, ctxComPapel, T0, type Cenario } from '../ajuda/cenario.ts';
import { converterPropostaEmContrato } from '../../lib/contratos/conversao.ts';
import { enviarContrato, registrarAceitePeloPainel } from '../../lib/contratos/formalizacao.ts';
import {
  ACAO_ACEITE_CENTRAL,
  DECLARACAO_ACEITE_CENTRAL,
  registrarAceitePelaCentral,
} from '../../lib/contratos/aceite-central.ts';
import {
  ACAO_ENTREGA_CONTRATO,
  comprovanteDoAceite,
  entregarDocumentoDoContrato,
} from '../../lib/contratos/entrega-contrato.ts';
import { meuContrato, meusContratos } from '../../lib/central/contratos.ts';
import { enviarProposta, registrarDecisaoDaProposta } from '../../lib/propostas/ciclo.ts';
import { adicionarItem, criarProposta, definirCondicoes } from '../../lib/propostas/montagem.ts';
import { EscopoIncorretoError, PermissaoNegadaError } from '../../lib/auth/rbac.ts';
import { eventosDaEntidade } from '../ajuda/auditoria-bruta.ts';
import { definirEscritor } from '../../lib/log.ts';
import type { Contexto } from '../../lib/tenant/contexto.ts';

definirEscritor(() => {});

const AGORA = T0.toISOString();
const PROPOSTA = new Date('2026-11-26T15:00:00.000Z');
const ENVIO_PROPOSTA = new Date('2026-11-27T10:00:00.000Z');
const DECISAO = new Date('2026-11-28T10:00:00.000Z');
const CONVERSAO = new Date('2026-11-29T09:30:00.000Z');
const ENVIO = new Date('2026-11-30T14:00:00.000Z');
const ACEITE = new Date('2026-12-01T08:15:00.000Z');

const raiz = mkdtempSync(join(tmpdir(), 'flex-contratos-central-'));
const armazenamento = criarArmazenamentoLocal({ raiz });

/** O contexto do Painel, que prepara o contrato até a apresentação. */
const FLEX = {
  ator: { tipo: 'USUARIO' as const, userId: 'usr_f', nome: 'Caio (Flex)', email: 'caio@flex.test' },
  origem: { area: 'PAINEL' as const, ip: '203.0.113.7', userAgent: 'teste' },
  agora: PROPOSTA,
  armazenamento,
};

const emFlex = (quando: Date) => ({ ...FLEX, agora: quando });

/** O contexto da Central: é ele que leva a evidência técnica do aceite. */
function naCentral(ctx: Contexto, quando = ACEITE, evidencia?: { ip?: string; agente?: string }) {
  return {
    ator: { tipo: 'USUARIO' as const, userId: ctx.userId, nome: 'Representante', email: 'rep@alfa.test' },
    origem: {
      area: 'CENTRAL' as const,
      ip: evidencia?.ip ?? '198.51.100.22',
      userAgent: evidencia?.agente ?? 'Mozilla/5.0 (teste da Central)',
    },
    agora: quando,
    armazenamento,
  };
}

const CONDICOES = {
  prazoMeses: 24,
  fidelidadeMeses: 12,
  periodicidade: 'TRIMESTRAL' as const,
  diaVencimento: 10,
  condicoesPagamento: 'Boleto, com 5 dias úteis de carência.',
  indiceReajuste: 'IPCA' as const,
  reajustePeriodicidadeMeses: 12,
  escopo: 'Plataforma de leilões judiciais, com dois ambientes e treinamento da equipe.',
  observacoes: 'Implantação a partir de janeiro, conforme cronograma acordado.',
};

function comLead(c: Cenario, organizacao = 'org_a', leadId = 'led_1'): void {
  c.db.run(
    `INSERT INTO leads (id, organization_id, protocolo, status, status_em, enviado_em,
                        motivo_perda_id, razao_social, cnpj, criado_em, atualizado_em)
     VALUES (?, ?, ?, 'NEGOCIACAO', ?, ?, NULL, ?, ?, ?, ?)`,
    [
      leadId,
      organizacao,
      `FX-2026-${leadId.toUpperCase()}`,
      AGORA,
      AGORA,
      'Alfa Leilões e Gestão Patrimonial Ltda',
      organizacao === 'org_a' ? '11111111000191' : '22222222000192',
      AGORA,
      AGORA,
    ],
  );
}

/** O representante legal: o único papel com `contrato.aceitar`. */
function representanteLegal(c: Cenario, organizacao = 'org_a'): Contexto {
  return ctxComPapel(c.db, 'CLIENTE_REPRESENTANTE_LEGAL', organizacao, {
    sufixo: organizacao,
  });
}

/** Contrato apresentado e aguardando o aceite da empresa. */
async function contratoApresentado(
  c: Cenario,
  { organizacao = 'org_a', leadId = 'led_1' } = {},
): Promise<{ contratoId: string; versaoId: string }> {
  comLead(c, organizacao, leadId);

  const criada = criarProposta(
    c.db,
    c.ctxFlex,
    { organizacao, titulo: 'Plataforma de leilões — plano Alfa', leadId },
    FLEX,
  );
  assert.equal(criada.ok, true, JSON.stringify(criada));
  if (!criada.ok) throw new Error('inalcançável');

  const condicoes = definirCondicoes(
    c.db,
    c.ctxFlex,
    { organizacao, propostaId: criada.propostaId, ...CONDICOES, validaAte: '2026-12-31' },
    FLEX,
  );
  assert.equal(condicoes.ok, true, JSON.stringify(condicoes));

  for (const item of [
    {
      categoria: 'IMPLANTACAO' as const,
      recorrencia: 'UNICA' as const,
      descricao: 'Implantação e migração de acervo',
      valorUnitarioCentavos: 1_200_000,
    },
    {
      categoria: 'MENSALIDADE' as const,
      recorrencia: 'MENSAL' as const,
      descricao: 'Mensalidade da plataforma',
      valorUnitarioCentavos: 250_000,
    },
  ]) {
    const r = adicionarItem(
      c.db,
      c.ctxFlex,
      { organizacao, propostaId: criada.propostaId, ...item },
      FLEX,
    );
    assert.equal(r.ok, true, JSON.stringify(r));
  }

  const envioProposta = await enviarProposta(
    c.db,
    c.ctxFlex,
    { organizacao, propostaId: criada.propostaId },
    emFlex(ENVIO_PROPOSTA),
  );
  assert.equal(envioProposta.ok, true, JSON.stringify(envioProposta));

  const decisao = registrarDecisaoDaProposta(
    c.db,
    c.ctxFlex,
    { organizacao, propostaId: criada.propostaId, decisao: 'ACEITA' },
    emFlex(DECISAO),
  );
  assert.equal(decisao.ok, true, JSON.stringify(decisao));

  const conversao = converterPropostaEmContrato(
    c.db,
    c.ctxFlex,
    { organizacao, propostaId: criada.propostaId },
    emFlex(CONVERSAO),
  );
  assert.equal(conversao.ok, true, JSON.stringify(conversao));
  if (!conversao.ok) throw new Error('inalcançável');

  const envio = await enviarContrato(
    c.db,
    c.ctxFlex,
    { organizacao, contratoId: conversao.contratoId },
    emFlex(ENVIO),
  );
  assert.equal(envio.ok, true, JSON.stringify(envio));
  if (!envio.ok) throw new Error('inalcançável');

  return { contratoId: conversao.contratoId, versaoId: envio.versaoId };
}

describe('a lista de contratos da empresa', () => {
  test('mostra o contrato apresentado, com versão, estado e pendência de aceite', async () => {
    const c = cenarioDuasEmpresas();
    const { contratoId } = await contratoApresentado(c);
    const legal = representanteLegal(c);

    const lista = meusContratos(c.db, legal);
    assert.equal(lista.contratos.length, 1);
    assert.equal(lista.aguardandoAceite, 1);
    assert.equal(lista.podeAceitar, true);

    const contrato = lista.contratos[0];
    assert.ok(contrato);
    assert.equal(contrato.id, contratoId);
    assert.equal(contrato.status, 'AGUARDANDO_ACEITE');
    assert.equal(contrato.versaoNumero, 1);
    assert.equal(contrato.versaoTipo, 'ORIGINAL');
    assert.equal(contrato.aguardaAceite, true);
    assert.equal(contrato.aceitoEm, null);
    assert.equal(contrato.documentoDisponivel, true);
  });

  test('não mostra rascunho: instrumento em preparação não é da empresa', async () => {
    const c = cenarioDuasEmpresas();
    comLead(c, 'org_a', 'led_1');

    const criada = criarProposta(
      c.db,
      c.ctxFlex,
      { organizacao: 'org_a', titulo: 'Plano Alfa', leadId: 'led_1' },
      FLEX,
    );
    assert.equal(criada.ok, true);
    if (!criada.ok) throw new Error('inalcançável');
    const condicoes = definirCondicoes(
      c.db,
      c.ctxFlex,
      { organizacao: 'org_a', propostaId: criada.propostaId, ...CONDICOES, validaAte: '2026-12-31' },
      FLEX,
    );
    assert.equal(condicoes.ok, true);
    const item = adicionarItem(
      c.db,
      c.ctxFlex,
      {
        organizacao: 'org_a',
        propostaId: criada.propostaId,
        categoria: 'MENSALIDADE',
        recorrencia: 'MENSAL',
        descricao: 'Mensalidade',
        valorUnitarioCentavos: 250_000,
      },
      FLEX,
    );
    assert.equal(item.ok, true);
    const envio = await enviarProposta(
      c.db,
      c.ctxFlex,
      { organizacao: 'org_a', propostaId: criada.propostaId },
      emFlex(ENVIO_PROPOSTA),
    );
    assert.equal(envio.ok, true);
    const decisao = registrarDecisaoDaProposta(
      c.db,
      c.ctxFlex,
      { organizacao: 'org_a', propostaId: criada.propostaId, decisao: 'ACEITA' },
      emFlex(DECISAO),
    );
    assert.equal(decisao.ok, true);
    const conversao = converterPropostaEmContrato(
      c.db,
      c.ctxFlex,
      { organizacao: 'org_a', propostaId: criada.propostaId },
      emFlex(CONVERSAO),
    );
    assert.equal(conversao.ok, true);
    if (!conversao.ok) throw new Error('inalcançável');

    const legal = representanteLegal(c);
    assert.deepEqual(meusContratos(c.db, legal).contratos, []);
    // E a ficha do rascunho responde o mesmo que um id inexistente.
    assert.equal(meuContrato(c.db, legal, conversao.contratoId), null);
  });

  test('a equipe da Flex não lê por aqui, e o perfil sem contrato.ler também não', async () => {
    const c = cenarioDuasEmpresas();
    await contratoApresentado(c);

    assert.throws(() => meusContratos(c.db, c.ctxFlex), EscopoIncorretoError);
    const tecnico = ctxComPapel(c.db, 'CLIENTE_TECNICO', 'org_a');
    assert.throws(() => meusContratos(c.db, tecnico), PermissaoNegadaError);
  });

  test('a empresa B não vê nem alcança o contrato da empresa A', async () => {
    const c = cenarioDuasEmpresas();
    const { contratoId } = await contratoApresentado(c);
    const legalB = representanteLegal(c, 'org_b');

    assert.deepEqual(meusContratos(c.db, legalB).contratos, []);
    assert.equal(meuContrato(c.db, legalB, contratoId), null);
  });
});

describe('a ficha do contrato', () => {
  test('traz as condições congeladas e não vaza a chave do armazenamento', async () => {
    const c = cenarioDuasEmpresas();
    const { contratoId, versaoId } = await contratoApresentado(c);
    const legal = representanteLegal(c);

    const ficha = meuContrato(c.db, legal, contratoId);
    assert.ok(ficha);
    assert.equal(ficha.versaoAtualId, versaoId);
    assert.equal(ficha.condicoes?.prazoMeses, 24);
    assert.equal(ficha.condicoes?.fidelidadeMeses, 12);
    assert.equal(ficha.condicoes?.pagamentoPeriodicidade, 'TRIMESTRAL');
    assert.equal(ficha.condicoes?.reajusteIndice, 'IPCA');
    assert.equal(ficha.versoes.length, 1);
    assert.equal(ficha.versoes[0]?.documentoDisponivel, true);
    assert.equal(ficha.aceite, null);
    assert.equal(ficha.podeAceitar, true);

    // Nenhum campo da ficha carrega caminho de armazenamento: o JSON inteiro é
    // varrido, porque a tela atravessa para componente de cliente.
    const texto = JSON.stringify(ficha);
    assert.ok(!texto.includes('contratos/'), texto);
    assert.ok(!texto.includes('.html'), texto);
  });
});

describe('o aceite pela Central', () => {
  test('grava a evidência completa, ativa o contrato e não libera o produto', async () => {
    const c = cenarioDuasEmpresas();
    const { contratoId, versaoId } = await contratoApresentado(c);
    const legal = representanteLegal(c);

    const resultado = registrarAceitePelaCentral(
      c.db,
      legal,
      { contratoId, confirmado: true },
      naCentral(legal),
    );
    assert.equal(resultado.ok, true, JSON.stringify(resultado));
    if (!resultado.ok) throw new Error('inalcançável');
    assert.equal(resultado.status, 'ATIVO');

    const aceite = c.db.one<{
      organization_id: string;
      versao_id: string;
      user_id: string;
      usuario_nome: string;
      usuario_email: string;
      declaracao: string;
      origem: string;
      registrado_por_user_id: string | null;
      ip: string;
      user_agent: string;
      documento_sha256: string;
    }>('SELECT * FROM aceites WHERE id = ?', [resultado.aceiteId]);
    assert.ok(aceite);
    assert.equal(aceite.organization_id, 'org_a');
    assert.equal(aceite.versao_id, versaoId);
    assert.equal(aceite.user_id, legal.userId);
    assert.equal(aceite.origem, 'CENTRAL');
    assert.equal(aceite.declaracao, DECLARACAO_ACEITE_CENTRAL);
    assert.equal(aceite.registrado_por_user_id, null);
    assert.equal(aceite.ip, '198.51.100.22');
    assert.equal(aceite.user_agent, 'Mozilla/5.0 (teste da Central)');

    // Nome e e-mail vêm do cadastro, não da entrada.
    const pessoa = c.db.one<{ nome: string; email: string }>(
      'SELECT nome, email FROM users WHERE id = ?',
      [legal.userId],
    );
    assert.equal(aceite.usuario_nome, pessoa?.nome);
    assert.equal(aceite.usuario_email, pessoa?.email);

    // O hash do aceite é o da versão apresentada.
    const versao = c.db.one<{ documento_sha256: string }>(
      'SELECT documento_sha256 FROM contrato_versoes WHERE id = ?',
      [versaoId],
    );
    assert.equal(aceite.documento_sha256, versao?.documento_sha256);

    // Contrato ativo, com vigência calculada do prazo herdado (24 meses).
    const contrato = c.db.one<{
      status: string;
      vigencia_inicio_em: string;
      vigencia_fim_em: string;
    }>('SELECT status, vigencia_inicio_em, vigencia_fim_em FROM contratos WHERE id = ?', [
      contratoId,
    ]);
    assert.equal(contrato?.status, 'ATIVO');
    assert.equal(contrato?.vigencia_inicio_em, '2026-12-01');
    assert.equal(contrato?.vigencia_fim_em, '2028-11-30');

    // **Aceite não é provisionamento**: nada nasce em acesso, assinatura ou
    // cobrança, e o estado da empresa não muda (seção 2).
    for (const tabela of ['product_access', 'assinaturas', 'faturas']) {
      const existe = c.db.one<{ n: number }>(
        "SELECT COUNT(*) AS n FROM sqlite_master WHERE type = 'table' AND name = ?",
        [tabela],
      );
      if ((existe?.n ?? 0) > 0) {
        const linhas = c.db.one<{ n: number }>(`SELECT COUNT(*) AS n FROM ${tabela}`);
        assert.equal(linhas?.n, 0, `${tabela} deveria continuar vazia`);
      }
    }
    const empresa = c.db.one<{ status: string }>('SELECT status FROM organizations WHERE id = ?', [
      'org_a',
    ]);
    assert.notEqual(empresa?.status, 'ATIVO');
  });

  test('deixa trilha do aceite e da ativação, com valor anterior e novo', async () => {
    const c = cenarioDuasEmpresas();
    const { contratoId } = await contratoApresentado(c);
    const legal = representanteLegal(c);

    const resultado = registrarAceitePelaCentral(
      c.db,
      legal,
      { contratoId, confirmado: true },
      naCentral(legal),
    );
    assert.equal(resultado.ok, true);
    if (!resultado.ok) throw new Error('inalcançável');

    const doAceite = eventosDaEntidade(c.db, 'aceites', resultado.aceiteId);
    assert.equal(doAceite.length, 1);
    const evento = doAceite[0];
    assert.ok(evento);
    assert.equal(evento.acao, ACAO_ACEITE_CENTRAL);
    assert.equal(evento.origem_area, 'CENTRAL');
    assert.equal(evento.organization_id, 'org_a');

    const doContrato = eventosDaEntidade(c.db, 'contratos', contratoId).filter(
      (evento) => evento.acao === 'contrato.ativado',
    );
    const status = doContrato.find((evento) => evento.campo === 'status');
    assert.ok(status, JSON.stringify(doContrato));
    assert.equal(status.valor_anterior, 'AGUARDANDO_ACEITE');
    assert.equal(status.valor_novo, 'ATIVO');
    const vigencia = doContrato.find((evento) => evento.campo === 'vigencia_inicio_em');
    assert.ok(vigencia);
    assert.equal(vigencia.valor_anterior, null);
    assert.equal(vigencia.valor_novo, '2026-12-01');
  });

  test('sem a caixa marcada não há aceite', async () => {
    const c = cenarioDuasEmpresas();
    const { contratoId } = await contratoApresentado(c);
    const legal = representanteLegal(c);

    const resultado = registrarAceitePelaCentral(
      c.db,
      legal,
      { contratoId, confirmado: false },
      naCentral(legal),
    );
    assert.deepEqual(resultado, {
      ok: false,
      motivo: 'aceite_nao_confirmado',
      campo: 'confirmacao',
    });
    assert.equal(c.db.one<{ n: number }>('SELECT COUNT(*) AS n FROM aceites')?.n, 0);
  });

  test('sem IP ou sem agente não há aceite: a evidência técnica é condição', async () => {
    const c = cenarioDuasEmpresas();
    const { contratoId } = await contratoApresentado(c);
    const legal = representanteLegal(c);

    for (const evidencia of [{ ip: '' }, { agente: '  ' }]) {
      const resultado = registrarAceitePelaCentral(
        c.db,
        legal,
        { contratoId, confirmado: true },
        naCentral(legal, ACEITE, evidencia),
      );
      assert.deepEqual(resultado, { ok: false, motivo: 'evidencia_ausente' });
    }
    assert.equal(c.db.one<{ n: number }>('SELECT COUNT(*) AS n FROM aceites')?.n, 0);
  });

  test('aceite registrado pelo Painel não vale como ato da Central', async () => {
    const c = cenarioDuasEmpresas();
    const { contratoId } = await contratoApresentado(c);
    const legal = representanteLegal(c);

    const resultado = registrarAceitePelaCentral(c.db, legal, { contratoId, confirmado: true }, {
      ...naCentral(legal),
      origem: { area: 'PAINEL', ip: '198.51.100.22', userAgent: 'teste' },
    });
    assert.deepEqual(resultado, { ok: false, motivo: 'origem_invalida' });
  });

  test('administrador da empresa não aceita: o poder é do representante legal', async () => {
    const c = cenarioDuasEmpresas();
    const { contratoId } = await contratoApresentado(c);
    const admin = ctxComPapel(c.db, 'CLIENTE_ADMIN', 'org_a');

    assert.throws(
      () =>
        registrarAceitePelaCentral(
          c.db,
          admin,
          { contratoId, confirmado: true },
          naCentral(admin),
        ),
      PermissaoNegadaError,
    );
    assert.equal(c.db.one<{ n: number }>('SELECT COUNT(*) AS n FROM aceites')?.n, 0);
  });

  test('a equipe da Flex não aceita pela Central', async () => {
    const c = cenarioDuasEmpresas();
    const { contratoId } = await contratoApresentado(c);

    assert.throws(
      () =>
        registrarAceitePelaCentral(
          c.db,
          c.ctxFlex,
          { contratoId, confirmado: true },
          naCentral(c.ctxFlex),
        ),
      EscopoIncorretoError,
    );
  });

  test('a empresa B não aceita o contrato da empresa A', async () => {
    const c = cenarioDuasEmpresas();
    const { contratoId } = await contratoApresentado(c);
    const legalB = representanteLegal(c, 'org_b');

    const resultado = registrarAceitePelaCentral(
      c.db,
      legalB,
      { contratoId, confirmado: true },
      naCentral(legalB),
    );
    assert.deepEqual(resultado, { ok: false, motivo: 'contrato_inexistente' });
    assert.equal(c.db.one<{ n: number }>('SELECT COUNT(*) AS n FROM aceites')?.n, 0);
  });

  test('o mesmo instrumento não é aceito duas vezes', async () => {
    const c = cenarioDuasEmpresas();
    const { contratoId } = await contratoApresentado(c);
    const legal = representanteLegal(c);

    const primeiro = registrarAceitePelaCentral(
      c.db,
      legal,
      { contratoId, confirmado: true },
      naCentral(legal),
    );
    assert.equal(primeiro.ok, true);

    const segundo = registrarAceitePelaCentral(
      c.db,
      legal,
      { contratoId, confirmado: true },
      naCentral(legal, new Date('2026-12-02T08:15:00.000Z')),
    );
    // A versão já tem evidência de aceite, e é esse o motivo que a tela precisa
    // dizer — a pessoa recarrega e vê a evidência. Era
    // `contrato_nao_aguarda_aceite` até a tarefa 4.11: desde o aditivo, contrato
    // `ATIVO` segue no caminho do aceite, porque pode ter versão nova esperando.
    assert.deepEqual(segundo, { ok: false, motivo: 'aceite_existente' });
    assert.equal(c.db.one<{ n: number }>('SELECT COUNT(*) AS n FROM aceites')?.n, 1);
  });

  test('aceite transcrito pelo Painel fecha a porta da Central para a mesma versão', async () => {
    const c = cenarioDuasEmpresas();
    const { contratoId } = await contratoApresentado(c);
    const legal = representanteLegal(c);

    const pelaFlex = registrarAceitePeloPainel(
      c.db,
      c.ctxFlex,
      { organizacao: 'org_a', contratoId, aceitanteUserId: legal.userId },
      emFlex(ACEITE),
    );
    assert.equal(pelaFlex.ok, true, JSON.stringify(pelaFlex));

    const pelaCentral = registrarAceitePelaCentral(
      c.db,
      legal,
      { contratoId, confirmado: true },
      naCentral(legal, new Date('2026-12-02T08:15:00.000Z')),
    );
    assert.equal(pelaCentral.ok, false);
    assert.equal(c.db.one<{ n: number }>('SELECT COUNT(*) AS n FROM aceites')?.n, 1);
  });

  test('a ficha mostra a evidência depois do aceite', async () => {
    const c = cenarioDuasEmpresas();
    const { contratoId } = await contratoApresentado(c);
    const legal = representanteLegal(c);

    const aceito = registrarAceitePelaCentral(
      c.db,
      legal,
      { contratoId, confirmado: true },
      naCentral(legal),
    );
    assert.equal(aceito.ok, true);

    const ficha = meuContrato(c.db, legal, contratoId);
    assert.ok(ficha);
    assert.equal(ficha.contrato.status, 'ATIVO');
    assert.equal(ficha.contrato.aguardaAceite, false);
    assert.equal(ficha.aceite?.origem, 'CENTRAL');
    assert.equal(ficha.aceite?.ip, '198.51.100.22');
    assert.equal(ficha.aceite?.declaracao, DECLARACAO_ACEITE_CENTRAL);
    assert.equal(ficha.aceite?.documentoSha256.length, 64);
    // A lista concorda com a ficha: uma montagem só para as duas telas.
    const lista = meusContratos(c.db, legal);
    assert.equal(lista.aguardandoAceite, 0);
    assert.ok(lista.contratos[0]?.aceitoEm);
  });
});

describe('a cópia do instrumento e o comprovante', () => {
  test('entrega o documento guardado e registra a entrega', async () => {
    const c = cenarioDuasEmpresas();
    const { contratoId, versaoId } = await contratoApresentado(c);
    const legal = representanteLegal(c);

    const entrega = await entregarDocumentoDoContrato(
      c.db,
      legal,
      { contratoId, acao: 'DOWNLOAD' },
      naCentral(legal),
    );
    assert.equal(entrega.ok, true, JSON.stringify(entrega));
    if (!entrega.ok) throw new Error('inalcançável');
    assert.equal(entrega.tipoMime, 'text/html');
    assert.ok(entrega.tamanhoBytes > 0);
    assert.match(entrega.nomeArquivo, /^contrato-CTR-\d{4}-\d{4}-v1\.html$/);

    const html = new TextDecoder().decode(entrega.conteudo);
    assert.match(html, /Condições/);
    assert.match(html, /Itens e valores acordados/);

    const trilha = eventosDaEntidade(c.db, 'contrato_versoes', versaoId).filter(
      (evento) => evento.acao === ACAO_ENTREGA_CONTRATO.documentoEntregue,
    );
    assert.equal(trilha.length, 1);
    assert.equal(trilha[0]?.organization_id, 'org_a');
  });

  test('recusa e registra quando o objeto guardado não bate com o hash', async () => {
    const c = cenarioDuasEmpresas();
    const { contratoId, versaoId } = await contratoApresentado(c);
    const legal = representanteLegal(c);

    const chave = c.db.one<{ documento_storage_chave: string }>(
      'SELECT documento_storage_chave FROM contrato_versoes WHERE id = ?',
      [versaoId],
    );
    assert.ok(chave?.documento_storage_chave);
    writeFileSync(join(raiz, chave.documento_storage_chave), '<p>outro documento</p>');

    const entrega = await entregarDocumentoDoContrato(
      c.db,
      legal,
      { contratoId, acao: 'VISUALIZACAO' },
      naCentral(legal),
    );
    assert.deepEqual(entrega, { ok: false, motivo: 'integridade_quebrada' });

    const trilha = eventosDaEntidade(c.db, 'contrato_versoes', versaoId).filter(
      (evento) => evento.acao === ACAO_ENTREGA_CONTRATO.documentoRecusado,
    );
    assert.equal(trilha.length, 1);
  });

  /**
   * A guarda `enviada_em IS NOT NULL` de `versaoParaEntrega` **não tem teste
   * próprio**, e é de propósito: o estado "congelada e não apresentada" não é
   * construível hoje. O envio congela e apresenta no mesmo passo, e
   * `trg_contrato_versoes_congelada_imutavel` recusa desfazer `enviada_em` por
   * UPDATE. A guarda é defesa em profundidade para a 4.11, que separa os dois
   * passos — e é lá que o teste nasce, junto do código que produz o estado.
   */
  test('a empresa B não baixa o contrato da empresa A', async () => {
    const c = cenarioDuasEmpresas();
    const { contratoId } = await contratoApresentado(c);
    const legalB = representanteLegal(c, 'org_b');

    const entrega = await entregarDocumentoDoContrato(
      c.db,
      legalB,
      { contratoId, acao: 'DOWNLOAD' },
      naCentral(legalB),
    );
    assert.deepEqual(entrega, { ok: false, motivo: 'nao_encontrado' });
  });

  test('o comprovante sai da evidência gravada, com IP, agente e impressão digital', async () => {
    const c = cenarioDuasEmpresas();
    const { contratoId } = await contratoApresentado(c);
    const legal = representanteLegal(c);

    const semAceite = comprovanteDoAceite(c.db, legal, { contratoId }, naCentral(legal));
    assert.deepEqual(semAceite, { ok: false, motivo: 'sem_aceite' });

    const aceito = registrarAceitePelaCentral(
      c.db,
      legal,
      { contratoId, confirmado: true },
      naCentral(legal),
    );
    assert.equal(aceito.ok, true);
    if (!aceito.ok) throw new Error('inalcançável');

    const comprovante = comprovanteDoAceite(c.db, legal, { contratoId }, naCentral(legal));
    assert.equal(comprovante.ok, true, JSON.stringify(comprovante));
    if (!comprovante.ok) throw new Error('inalcançável');
    assert.match(comprovante.nomeArquivo, /^comprovante-aceite-CTR-\d{4}-\d{4}-v1\.html$/);

    const html = new TextDecoder().decode(comprovante.conteudo);
    assert.match(html, /Comprovante de aceite/);
    assert.match(html, /198\.5[01]\.100\.22|198\.51\.100\.22/);
    assert.match(html, /Mozilla\/5\.0/);
    assert.match(html, /não é assinatura eletrônica qualificada nem avançada/);

    const versao = c.db.one<{ documento_sha256: string }>(
      'SELECT documento_sha256 FROM contrato_versoes WHERE contrato_id = ? AND atual = 1',
      [contratoId],
    );
    assert.ok(versao);
    assert.ok(html.includes(versao.documento_sha256), 'o hash do documento aceito entra inteiro');

    const trilha = eventosDaEntidade(c.db, 'aceites', aceito.aceiteId).filter(
      (evento) => evento.acao === ACAO_ENTREGA_CONTRATO.comprovanteEmitido,
    );
    assert.equal(trilha.length, 1);
  });

  test('o perfil sem contrato.ler não baixa nem o instrumento nem o comprovante', async () => {
    const c = cenarioDuasEmpresas();
    const { contratoId } = await contratoApresentado(c);
    const tecnico = ctxComPapel(c.db, 'CLIENTE_TECNICO', 'org_a');

    await assert.rejects(
      () =>
        entregarDocumentoDoContrato(
          c.db,
          tecnico,
          { contratoId, acao: 'DOWNLOAD' },
          naCentral(tecnico),
        ),
      PermissaoNegadaError,
    );
    assert.throws(
      () => comprovanteDoAceite(c.db, tecnico, { contratoId }, naCentral(tecnico)),
      PermissaoNegadaError,
    );
  });
});
