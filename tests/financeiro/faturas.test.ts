/**
 * Faturas: emissão do ciclo, estados da seção 7, itens e histórico (tarefa 5.4).
 *
 * O que este arquivo afirma:
 *
 *  1. **só cobrança ativa fatura**: assinatura pendente, suspensa, cancelada ou
 *     encerrada não emite fatura, e o cadastro inicial continua sem cobrança;
 *  2. **a fatura cobra o que a assinatura diz**: total igual à mensalidade
 *     registrada, vencimento no dia contratado, e divergência de condição
 *     recusa a emissão em vez de arredondá-la;
 *  3. **idempotência por competência**: a mesma competência não é faturada duas
 *     vezes, nem pelo serviço nem por SQL direto (índice parcial do esquema);
 *  4. **o ciclo anda**: `proxima_competencia` avança um ciclo por fatura, e
 *     passar do fim da vigência recusa a emissão em vez de zerar o ciclo
 *     (D-318);
 *  5. **os estados são os da seção 7**, com o mapa cobrado, cancelamento e
 *     estorno exigindo motivo, e `PAGA` inalcançável sem pagamento registrado;
 *  6. **auditoria na mesma transação**, com autor, origem, valor anterior e
 *     valor novo — e trilha quebrada desfaz a emissão inteira;
 *  7. **isolamento entre empresas**: fatura de Beta não é lida nem alterada por
 *     Alfa, nem com o id certo em mãos;
 *  8. **guarda própria em cada função** (D-250, D-252): escopo errado recusado,
 *     perfil sem `financeiro.editar` não emite, sem `financeiro.ler` não lê.
 */
import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { cenarioDuasEmpresas, ctxComPapel, T0, type Cenario } from '../ajuda/cenario.ts';
import { comContratoVigente } from '../ajuda/contrato-ativo.ts';
import { bancoComTrilhaQuebrada, TrilhaQuebradaError } from '../ajuda/trilha.ts';
import { eventosDaEntidade } from '../ajuda/auditoria-bruta.ts';
import { criarArmazenamentoLocal } from '../../lib/integracoes/armazenamento/index.ts';
import { EscopoIncorretoError, PermissaoNegadaError } from '../../lib/auth/rbac.ts';
import { definirEscritor } from '../../lib/log.ts';
import {
  criarAssinaturaDoContrato,
  mudarStatusDaAssinatura,
} from '../../lib/financeiro/assinaturas.ts';
import {
  ACAO_FATURA,
  emitirFaturaDoCiclo,
  historicoDeFaturas,
  marcarFaturasVencidas,
  mudarStatusDaFatura,
} from '../../lib/financeiro/faturas.ts';
import { minhasFaturas } from '../../lib/central/faturas.ts';

definirEscritor(() => {});

const armazenamento = criarArmazenamentoLocal({
  raiz: mkdtempSync(join(tmpdir(), 'flex-fatura-')),
});

const ATOR = {
  tipo: 'USUARIO' as const,
  userId: 'usr_f',
  nome: 'Caio (Flex)',
  email: 'caio@flex.test',
};
const ORIGEM = { area: 'PAINEL' as const, ip: '203.0.113.7', userAgent: 'teste' };
const PASSO = { ator: ATOR, origem: ORIGEM, agora: new Date(T0.getTime() + 60 * 60_000) };
const DEPOIS = { ator: ATOR, origem: ORIGEM, agora: new Date(T0.getTime() + 120 * 60_000) };

/** Cobrança ativa em Alfa, pelo caminho real: contrato vigente, assinatura, ativação. */
async function comCobrancaAtiva(
  organizacao = 'org_a',
): Promise<{ c: Cenario; contratoId: string; assinaturaId: string }> {
  const c = cenarioDuasEmpresas();
  return { c, ...(await ativarCobranca(c, organizacao)) };
}

async function ativarCobranca(
  c: Cenario,
  organizacao: string,
): Promise<{ contratoId: string; assinaturaId: string }> {
  const { contratoId } = await comContratoVigente(c, armazenamento, { organizacao });
  const criada = criarAssinaturaDoContrato(c.db, c.ctxFlex, { contratoId, organizacao }, PASSO);
  assert.equal(criada.ok, true, JSON.stringify(criada));
  if (!criada.ok) throw new Error('inalcançável');

  const ativa = mudarStatusDaAssinatura(
    c.db,
    c.ctxFlex,
    { assinaturaId: criada.assinaturaId, para: 'ATIVA', organizacao },
    PASSO,
  );
  assert.equal(ativa.ok, true, JSON.stringify(ativa));
  return { contratoId, assinaturaId: criada.assinaturaId };
}

function faturaNoBanco(c: Cenario, faturaId: string) {
  return c.db.one<{
    id: string;
    organization_id: string;
    subscription_id: string | null;
    numero: string;
    competencia: string;
    status: string;
    vencimento_em: string;
    aberta_em: string | null;
    valor_total_centavos: number;
    valor_pago_centavos: number;
    cancelado_em: string | null;
    cancelamento_motivo: string | null;
  }>('SELECT * FROM invoices WHERE id = ?', [faturaId]);
}

describe('só cobrança ativa fatura', () => {
  test('assinatura pendente não emite fatura', async () => {
    const c = cenarioDuasEmpresas();
    const { contratoId } = await comContratoVigente(c, armazenamento);
    const criada = criarAssinaturaDoContrato(
      c.db,
      c.ctxFlex,
      { contratoId, organizacao: 'org_a' },
      PASSO,
    );
    assert.equal(criada.ok, true);
    if (!criada.ok) return;

    const emitida = emitirFaturaDoCiclo(
      c.db,
      c.ctxFlex,
      { assinaturaId: criada.assinaturaId, organizacao: 'org_a' },
      PASSO,
    );
    assert.equal(emitida.ok, false);
    if (!emitida.ok) assert.equal(emitida.motivo, 'assinatura_nao_cobra');
    // E nenhuma fatura existe: a recusa não deixou rascunho para trás.
    assert.equal(c.db.query('SELECT id FROM invoices').length, 0);
  });

  test('assinatura suspensa não emite fatura', async () => {
    const { c, assinaturaId } = await comCobrancaAtiva();
    const suspensa = mudarStatusDaAssinatura(
      c.db,
      c.ctxFlex,
      { assinaturaId, para: 'SUSPENSA', organizacao: 'org_a' },
      DEPOIS,
    );
    assert.equal(suspensa.ok, true, JSON.stringify(suspensa));

    const emitida = emitirFaturaDoCiclo(
      c.db,
      c.ctxFlex,
      { assinaturaId, organizacao: 'org_a' },
      DEPOIS,
    );
    assert.equal(emitida.ok, false);
    if (!emitida.ok) assert.equal(emitida.motivo, 'assinatura_nao_cobra');
  });

  test('empresa sem cobrança nenhuma tem histórico vazio na Central', () => {
    const c = cenarioDuasEmpresas();
    assert.deepEqual(minhasFaturas(c.db, c.ctxClienteA), []);
  });
});

describe('a fatura cobra o que a assinatura diz', () => {
  test('total, vencimento, linha e número saem do contrato aceito', async () => {
    const { c, assinaturaId } = await comCobrancaAtiva();

    const emitida = emitirFaturaDoCiclo(
      c.db,
      c.ctxFlex,
      { assinaturaId, organizacao: 'org_a' },
      PASSO,
    );
    assert.equal(emitida.ok, true, JSON.stringify(emitida));
    if (!emitida.ok) return;

    // O ajudante monta mensalidade de R$ 2.500,00, mensal, dia 10, com início
    // de vigência em novembro de 2026 (ver `tests/ajuda/contrato-ativo.ts`).
    assert.equal(emitida.totalCentavos, 250_000);
    assert.equal(emitida.competencia, '2026-11');
    assert.equal(emitida.vencimentoEm, '2026-11-10');
    assert.match(emitida.numero, /^FAT-202611-[0-9A-F]{8}$/);

    const fatura = faturaNoBanco(c, emitida.faturaId);
    assert.equal(fatura?.status, 'ABERTA');
    assert.ok(fatura?.aberta_em, 'fatura emitida foi apresentada');
    assert.equal(fatura?.valor_total_centavos, 250_000);
    assert.equal(fatura?.valor_pago_centavos, 0);

    const itens = c.db.query<{ descricao: string; quantidade: number; tipo_receita: string }>(
      'SELECT descricao, quantidade, tipo_receita FROM invoice_itens WHERE invoice_id = ? ORDER BY ordem',
      [emitida.faturaId],
    );
    assert.deepEqual(
      itens.map((linha) => [linha.descricao, linha.quantidade, linha.tipo_receita]),
      [['Mensalidade da plataforma', 1, 'MENSALIDADE']],
    );
  });

  test('mensalidade divergente da versão aceita recusa a emissão', async () => {
    const { c, assinaturaId } = await comCobrancaAtiva();
    // Alguém mexeu na mensalidade da cobrança sem aditivo: a fatura cobraria um
    // número que a versão aceita não sustenta.
    c.db.run('UPDATE subscriptions SET valor_mensal_centavos = 999999 WHERE id = ?', [
      assinaturaId,
    ]);

    const emitida = emitirFaturaDoCiclo(
      c.db,
      c.ctxFlex,
      { assinaturaId, organizacao: 'org_a' },
      PASSO,
    );
    assert.equal(emitida.ok, false);
    if (!emitida.ok) assert.equal(emitida.motivo, 'condicoes_divergentes');
    assert.equal(c.db.query('SELECT id FROM invoices').length, 0);
  });

  test('a Central mostra a fatura emitida, e nunca o rascunho', async () => {
    const { c, assinaturaId } = await comCobrancaAtiva();
    const emitida = emitirFaturaDoCiclo(
      c.db,
      c.ctxFlex,
      { assinaturaId, organizacao: 'org_a' },
      PASSO,
    );
    assert.equal(emitida.ok, true);
    if (!emitida.ok) return;

    const naCentral = minhasFaturas(c.db, c.ctxClienteA);
    assert.equal(naCentral.length, 1);
    assert.equal(naCentral[0]?.competencia, '11/2026');
    assert.equal(naCentral[0]?.statusRotulo, 'Aberta');
    assert.equal(naCentral[0]?.valor, 'R$ 2.500,00');
    assert.equal(naCentral[0]?.vencimentoEm, '10/11/2026');
    assert.equal(naCentral[0]?.valorPago, null);
    assert.equal(naCentral[0]?.itens.length, 1);
    assert.equal(naCentral[0]?.itens[0]?.tipo, 'Mensalidade');

    // Rascunho fabricado à mão não atravessa para o cliente.
    const agora = T0.toISOString();
    c.db.run(
      `INSERT INTO invoices (id, organization_id, subscription_id, numero, competencia, status,
                             status_em, vencimento_em, valor_total_centavos, criado_em, atualizado_em)
       VALUES ('inv_rascunho', 'org_a', ?, 'FAT-RASCUNHO', '2027-01', 'RASCUNHO', ?, '2027-01-10',
               250000, ?, ?)`,
      [assinaturaId, agora, agora, agora],
    );
    assert.equal(minhasFaturas(c.db, c.ctxClienteA).length, 1);
    // No Painel, quem emite vê o rascunho: é trabalho em curso.
    assert.equal(historicoDeFaturas(c.db, c.ctxFlex, assinaturaId, 'org_a').length, 2);
  });
});

describe('idempotência por competência e avanço do ciclo', () => {
  test('a segunda emissão fatura o mês seguinte, não o mesmo', async () => {
    const { c, assinaturaId } = await comCobrancaAtiva();

    const primeira = emitirFaturaDoCiclo(
      c.db,
      c.ctxFlex,
      { assinaturaId, organizacao: 'org_a' },
      PASSO,
    );
    assert.equal(primeira.ok, true);
    if (!primeira.ok) return;
    assert.equal(
      c.db.one<{ proxima_competencia: string }>(
        'SELECT proxima_competencia FROM subscriptions WHERE id = ?',
        [assinaturaId],
      )?.proxima_competencia,
      '2026-12',
    );

    const segunda = emitirFaturaDoCiclo(
      c.db,
      c.ctxFlex,
      { assinaturaId, organizacao: 'org_a' },
      DEPOIS,
    );
    assert.equal(segunda.ok, true, JSON.stringify(segunda));
    if (!segunda.ok) return;
    assert.equal(segunda.competencia, '2026-12');
    assert.equal(segunda.vencimentoEm, '2026-12-10');
    assert.equal(segunda.totalCentavos, 250_000);
  });

  test('a mesma competência faturada de novo é recusada', async () => {
    const { c, assinaturaId } = await comCobrancaAtiva();
    const primeira = emitirFaturaDoCiclo(
      c.db,
      c.ctxFlex,
      { assinaturaId, organizacao: 'org_a' },
      PASSO,
    );
    assert.equal(primeira.ok, true);

    // A rotina rodou duas vezes e o ciclo foi reposto por engano: a conferência
    // por competência é o que impede cobrar novembro duas vezes.
    c.db.run("UPDATE subscriptions SET proxima_competencia = '2026-11' WHERE id = ?", [
      assinaturaId,
    ]);
    const repetida = emitirFaturaDoCiclo(
      c.db,
      c.ctxFlex,
      { assinaturaId, organizacao: 'org_a' },
      DEPOIS,
    );
    assert.equal(repetida.ok, false);
    if (!repetida.ok) assert.equal(repetida.motivo, 'fatura_existente');
    assert.equal(c.db.query('SELECT id FROM invoices').length, 1);
  });

  test('o banco também recusa duas faturas vivas na mesma competência', async () => {
    const { c, assinaturaId } = await comCobrancaAtiva();
    const primeira = emitirFaturaDoCiclo(
      c.db,
      c.ctxFlex,
      { assinaturaId, organizacao: 'org_a' },
      PASSO,
    );
    assert.equal(primeira.ok, true);

    const agora = T0.toISOString();
    assert.throws(() =>
      c.db.run(
        `INSERT INTO invoices (id, organization_id, subscription_id, numero, competencia, status,
                               status_em, vencimento_em, valor_total_centavos, criado_em, atualizado_em)
         VALUES ('inv_duplicada', 'org_a', ?, 'FAT-DUPLICADA', '2026-11', 'RASCUNHO', ?,
                 '2026-11-10', 250000, ?, ?)`,
        [assinaturaId, agora, agora, agora],
      ),
    );
  });

  test('cobrança recriada no mesmo contrato não refatura o mês já cobrado', async () => {
    const { c, assinaturaId, contratoId } = await comCobrancaAtiva();
    const primeira = emitirFaturaDoCiclo(
      c.db,
      c.ctxFlex,
      { assinaturaId, organizacao: 'org_a' },
      PASSO,
    );
    assert.equal(primeira.ok, true);
    if (!primeira.ok) return;

    // Encerrar a cobrança e criar outra no mesmo contrato é permitido, e a nova
    // nasce na primeira competência da vigência — a de novembro, que a fatura
    // acima já cobrou. Conferência presa ao `subscription_id` cobraria o mês
    // duas vezes (achado da revisão da 5.4).
    const encerrada = mudarStatusDaAssinatura(
      c.db,
      c.ctxFlex,
      { assinaturaId, para: 'ENCERRADA', organizacao: 'org_a' },
      DEPOIS,
    );
    assert.equal(encerrada.ok, true, JSON.stringify(encerrada));

    const outra = criarAssinaturaDoContrato(
      c.db,
      c.ctxFlex,
      { contratoId, organizacao: 'org_a' },
      DEPOIS,
    );
    assert.equal(outra.ok, true, JSON.stringify(outra));
    if (!outra.ok) return;
    const ativada = mudarStatusDaAssinatura(
      c.db,
      c.ctxFlex,
      { assinaturaId: outra.assinaturaId, para: 'ATIVA', organizacao: 'org_a' },
      DEPOIS,
    );
    assert.equal(ativada.ok, true, JSON.stringify(ativada));

    const repetida = emitirFaturaDoCiclo(
      c.db,
      c.ctxFlex,
      { assinaturaId: outra.assinaturaId, organizacao: 'org_a' },
      DEPOIS,
    );
    assert.equal(repetida.ok, false);
    if (!repetida.ok) assert.equal(repetida.motivo, 'fatura_existente');
    // Uma fatura de novembro, não duas — e a Central vê uma só.
    assert.equal(
      c.db.query("SELECT id FROM invoices WHERE competencia = '2026-11'").length,
      1,
    );
    assert.equal(minhasFaturas(c.db, c.ctxClienteA).length, 1);
  });

  test('fim de vigência desliga a fila de faturamento', async () => {
    const { c, assinaturaId } = await comCobrancaAtiva();
    // Contrato que acaba no próprio mês da primeira competência.
    c.db.run("UPDATE subscriptions SET fim_em = '2026-11-30' WHERE id = ?", [assinaturaId]);

    const primeira = emitirFaturaDoCiclo(
      c.db,
      c.ctxFlex,
      { assinaturaId, organizacao: 'org_a' },
      PASSO,
    );
    assert.equal(primeira.ok, true, JSON.stringify(primeira));
    // A competência avança mesmo passando da vigência: cobrança ativa sem ciclo
    // é estado que o esquema proíbe (D-318).
    assert.equal(
      c.db.one<{ proxima_competencia: string | null }>(
        'SELECT proxima_competencia FROM subscriptions WHERE id = ?',
        [assinaturaId],
      )?.proxima_competencia,
      '2026-12',
    );

    // E é a emissão que recusa, até alguém renovar por aditivo ou encerrar.
    const segunda = emitirFaturaDoCiclo(
      c.db,
      c.ctxFlex,
      { assinaturaId, organizacao: 'org_a' },
      DEPOIS,
    );
    assert.equal(segunda.ok, false);
    if (!segunda.ok) assert.equal(segunda.motivo, 'fim_de_vigencia');
    assert.equal(c.db.query('SELECT id FROM invoices').length, 1);
  });
});

describe('estados da fatura (seção 7)', () => {
  test('aberta vai e volta de em processamento, e chega a vencida', async () => {
    const { c, assinaturaId } = await comCobrancaAtiva();
    const emitida = emitirFaturaDoCiclo(
      c.db,
      c.ctxFlex,
      { assinaturaId, organizacao: 'org_a' },
      PASSO,
    );
    assert.equal(emitida.ok, true);
    if (!emitida.ok) return;
    const faturaId = emitida.faturaId;

    for (const [de, para] of [
      ['ABERTA', 'EM_PROCESSAMENTO'],
      ['EM_PROCESSAMENTO', 'ABERTA'],
      ['ABERTA', 'VENCIDA'],
    ] as const) {
      const passo = mudarStatusDaFatura(
        c.db,
        c.ctxFlex,
        { faturaId, para, organizacao: 'org_a' },
        DEPOIS,
      );
      assert.equal(passo.ok, true, JSON.stringify(passo));
      if (passo.ok) assert.equal(passo.de, de);
    }
    assert.equal(faturaNoBanco(c, faturaId)?.status, 'VENCIDA');
  });

  test('paga não se declara: exige pagamento registrado', async () => {
    const { c, assinaturaId } = await comCobrancaAtiva();
    const emitida = emitirFaturaDoCiclo(
      c.db,
      c.ctxFlex,
      { assinaturaId, organizacao: 'org_a' },
      PASSO,
    );
    assert.equal(emitida.ok, true);
    if (!emitida.ok) return;

    const tentativa = mudarStatusDaFatura(
      c.db,
      c.ctxFlex,
      { faturaId: emitida.faturaId, para: 'PAGA', organizacao: 'org_a' },
      DEPOIS,
    );
    assert.equal(tentativa.ok, false);
    if (!tentativa.ok) assert.equal(tentativa.motivo, 'pagamento_exige_registro');
    assert.equal(faturaNoBanco(c, emitida.faturaId)?.status, 'ABERTA');
  });

  test('cancelar exige motivo, e cancelada é fim de linha', async () => {
    const { c, assinaturaId } = await comCobrancaAtiva();
    const emitida = emitirFaturaDoCiclo(
      c.db,
      c.ctxFlex,
      { assinaturaId, organizacao: 'org_a' },
      PASSO,
    );
    assert.equal(emitida.ok, true);
    if (!emitida.ok) return;
    const faturaId = emitida.faturaId;

    const semMotivo = mudarStatusDaFatura(
      c.db,
      c.ctxFlex,
      { faturaId, para: 'CANCELADA', motivo: '   ', organizacao: 'org_a' },
      DEPOIS,
    );
    assert.equal(semMotivo.ok, false);
    if (!semMotivo.ok) assert.equal(semMotivo.motivo, 'motivo_obrigatorio');

    const cancelada = mudarStatusDaFatura(
      c.db,
      c.ctxFlex,
      {
        faturaId,
        para: 'CANCELADA',
        motivo: 'Competência faturada por engano antes da implantação.',
        organizacao: 'org_a',
      },
      DEPOIS,
    );
    assert.equal(cancelada.ok, true, JSON.stringify(cancelada));
    const linha = faturaNoBanco(c, faturaId);
    assert.equal(linha?.status, 'CANCELADA');
    assert.ok(linha?.cancelado_em);
    assert.match(linha?.cancelamento_motivo ?? '', /por engano/);

    const voltar = mudarStatusDaFatura(
      c.db,
      c.ctxFlex,
      { faturaId, para: 'ABERTA', organizacao: 'org_a' },
      DEPOIS,
    );
    assert.equal(voltar.ok, false);
    if (!voltar.ok) assert.equal(voltar.motivo, 'transicao_invalida');
  });

  test('cancelada libera a competência para reemissão', async () => {
    const { c, assinaturaId } = await comCobrancaAtiva();
    const emitida = emitirFaturaDoCiclo(
      c.db,
      c.ctxFlex,
      { assinaturaId, organizacao: 'org_a' },
      PASSO,
    );
    assert.equal(emitida.ok, true);
    if (!emitida.ok) return;

    const cancelada = mudarStatusDaFatura(
      c.db,
      c.ctxFlex,
      { faturaId: emitida.faturaId, para: 'CANCELADA', motivo: 'Erro de competência.', organizacao: 'org_a' },
      DEPOIS,
    );
    assert.equal(cancelada.ok, true);

    c.db.run("UPDATE subscriptions SET proxima_competencia = '2026-11' WHERE id = ?", [
      assinaturaId,
    ]);
    const reemitida = emitirFaturaDoCiclo(
      c.db,
      c.ctxFlex,
      { assinaturaId, organizacao: 'org_a' },
      DEPOIS,
    );
    assert.equal(reemitida.ok, true, JSON.stringify(reemitida));
    if (!reemitida.ok) return;
    assert.equal(reemitida.competencia, '2026-11');
    // Fatura cancelada não cobrou nada, então a reemissão é de novo o primeiro
    // ciclo do contrato: as cobranças únicas voltam, e é isso que se quer —
    // implantação cancelada por erro de competência segue por cobrar.
    assert.equal(reemitida.totalCentavos, 250_000);
  });

  test('a rotina de vencimento marca o que passou do dia, e é idempotente', async () => {
    const { c, assinaturaId } = await comCobrancaAtiva();
    const emitida = emitirFaturaDoCiclo(
      c.db,
      c.ctxFlex,
      { assinaturaId, organizacao: 'org_a' },
      PASSO,
    );
    assert.equal(emitida.ok, true);
    if (!emitida.ok) return;

    // Vencimento 10/11/2026; o dia de referência é 26/11/2026.
    const primeira = marcarFaturasVencidas(
      c.db,
      c.ctxFlex,
      { hoje: '2026-11-26', organizacao: 'org_a' },
      DEPOIS,
    );
    assert.deepEqual(primeira.vencidas, [emitida.faturaId]);
    assert.equal(faturaNoBanco(c, emitida.faturaId)?.status, 'VENCIDA');

    const segunda = marcarFaturasVencidas(
      c.db,
      c.ctxFlex,
      { hoje: '2026-11-26', organizacao: 'org_a' },
      DEPOIS,
    );
    assert.deepEqual(segunda.vencidas, []);
  });

  test('fatura que ainda não venceu não é marcada', async () => {
    const { c, assinaturaId } = await comCobrancaAtiva();
    const emitida = emitirFaturaDoCiclo(
      c.db,
      c.ctxFlex,
      { assinaturaId, organizacao: 'org_a' },
      PASSO,
    );
    assert.equal(emitida.ok, true);
    if (!emitida.ok) return;

    const resultado = marcarFaturasVencidas(
      c.db,
      c.ctxFlex,
      { hoje: '2026-11-10', organizacao: 'org_a' },
      DEPOIS,
    );
    assert.deepEqual(resultado.vencidas, []);
    assert.equal(faturaNoBanco(c, emitida.faturaId)?.status, 'ABERTA');
  });
});

describe('auditoria', () => {
  test('a emissão registra autor, origem, competência e total', async () => {
    const { c, assinaturaId, contratoId } = await comCobrancaAtiva();
    const emitida = emitirFaturaDoCiclo(
      c.db,
      c.ctxFlex,
      { assinaturaId, organizacao: 'org_a' },
      PASSO,
    );
    assert.equal(emitida.ok, true);
    if (!emitida.ok) return;

    const eventos = eventosDaEntidade(c.db, 'invoices', emitida.faturaId);
    const emissao = eventos.find((evento) => evento.acao === ACAO_FATURA.emitida);
    assert.ok(emissao, 'a emissão deixou evento na trilha');
    assert.equal(emissao?.organization_id, 'org_a');
    assert.equal(emissao?.ator_user_id, 'usr_f');
    assert.equal(emissao?.origem_ip, '203.0.113.7');
    const detalhe = JSON.parse(emissao?.detalhe ?? '{}');
    assert.equal(detalhe.competencia, '2026-11');
    assert.equal(detalhe.totalCentavos, 250_000);
    assert.equal(detalhe.contratoId, contratoId);
    assert.equal(detalhe.primeiroCiclo, true);

    // A emissão também entra com valor anterior e valor novo: é dinheiro
    // nascendo (achado da revisão do portão da fase 5).
    assert.equal(emissao?.campo, 'valor_total_centavos');
    assert.equal(emissao?.valor_anterior, '0', 'a fatura não existia: zero, não nulo');
    assert.equal(emissao?.valor_novo, '250000');

    // E o avanço do ciclo entra com valor anterior e valor novo.
    const naAssinatura = eventosDaEntidade(c.db, 'subscriptions', assinaturaId).find(
      (evento) => evento.campo === 'proxima_competencia',
    );
    assert.equal(naAssinatura?.valor_anterior, '2026-11');
    assert.equal(naAssinatura?.valor_novo, '2026-12');
  });

  test('a mudança de estado registra valor anterior e valor novo', async () => {
    const { c, assinaturaId } = await comCobrancaAtiva();
    const emitida = emitirFaturaDoCiclo(
      c.db,
      c.ctxFlex,
      { assinaturaId, organizacao: 'org_a' },
      PASSO,
    );
    assert.equal(emitida.ok, true);
    if (!emitida.ok) return;

    const passo = mudarStatusDaFatura(
      c.db,
      c.ctxFlex,
      { faturaId: emitida.faturaId, para: 'VENCIDA', organizacao: 'org_a' },
      DEPOIS,
    );
    assert.equal(passo.ok, true);

    const evento = eventosDaEntidade(c.db, 'invoices', emitida.faturaId).find(
      (linha) => linha.acao === ACAO_FATURA.statusAlterado && linha.campo === 'status',
    );
    assert.equal(evento?.valor_anterior, 'ABERTA');
    assert.equal(evento?.valor_novo, 'VENCIDA');
  });

  test('trilha quebrada desfaz a emissão inteira', async () => {
    const { c, assinaturaId } = await comCobrancaAtiva();
    const db = bancoComTrilhaQuebrada(c.db);

    assert.throws(
      () => emitirFaturaDoCiclo(db, c.ctxFlex, { assinaturaId, organizacao: 'org_a' }, PASSO),
      TrilhaQuebradaError,
    );
    assert.equal(c.db.query('SELECT id FROM invoices').length, 0);
    assert.equal(c.db.query('SELECT id FROM invoice_itens').length, 0);
    // E o ciclo não andou: a competência segue a faturar.
    assert.equal(
      c.db.one<{ proxima_competencia: string }>(
        'SELECT proxima_competencia FROM subscriptions WHERE id = ?',
        [assinaturaId],
      )?.proxima_competencia,
      '2026-11',
    );
  });
});

describe('isolamento entre empresas', () => {
  test('a fatura de Beta não é lida nem alterada pelo contexto de Alfa', async () => {
    const c = cenarioDuasEmpresas();
    const alfa = await ativarCobranca(c, 'org_a');
    const beta = await ativarCobranca(c, 'org_b');

    const deBeta = emitirFaturaDoCiclo(
      c.db,
      c.ctxFlex,
      { assinaturaId: beta.assinaturaId, organizacao: 'org_b' },
      PASSO,
    );
    assert.equal(deBeta.ok, true, JSON.stringify(deBeta));
    if (!deBeta.ok) return;

    // Id certo de Beta, organização de Alfa: fora de alcance.
    const lida = mudarStatusDaFatura(
      c.db,
      c.ctxFlex,
      { faturaId: deBeta.faturaId, para: 'VENCIDA', organizacao: 'org_a' },
      DEPOIS,
    );
    assert.equal(lida.ok, false);
    if (!lida.ok) assert.equal(lida.motivo, 'fatura_inexistente');
    assert.equal(faturaNoBanco(c, deBeta.faturaId)?.status, 'ABERTA');

    // O histórico de Alfa não traz nada de Beta.
    assert.deepEqual(historicoDeFaturas(c.db, c.ctxFlex, beta.assinaturaId, 'org_a'), []);
    // E a Central de Alfa não vê a fatura de Beta.
    assert.deepEqual(minhasFaturas(c.db, c.ctxClienteA), []);
    assert.equal(minhasFaturas(c.db, c.ctxClienteB).length, 1);

    // A rotina de vencimento de Alfa não encosta na fatura de Beta.
    const varredura = marcarFaturasVencidas(
      c.db,
      c.ctxFlex,
      { hoje: '2027-01-01', organizacao: 'org_a' },
      DEPOIS,
    );
    assert.deepEqual(varredura.vencidas, []);
    assert.equal(faturaNoBanco(c, deBeta.faturaId)?.status, 'ABERTA');
    assert.equal(alfa.assinaturaId === beta.assinaturaId, false);
  });

  test('faturar a assinatura de outro contrato da mesma empresa é recusado', async () => {
    const { c, assinaturaId } = await comCobrancaAtiva();
    const emitida = emitirFaturaDoCiclo(
      c.db,
      c.ctxFlex,
      { assinaturaId, contratoId: 'ctr_de_outro_contrato', organizacao: 'org_a' },
      PASSO,
    );
    assert.equal(emitida.ok, false);
    if (!emitida.ok) assert.equal(emitida.motivo, 'assinatura_inexistente');
  });

  test('o par fatura/assinatura é conferido no servidor', async () => {
    const { c, assinaturaId } = await comCobrancaAtiva();
    const emitida = emitirFaturaDoCiclo(
      c.db,
      c.ctxFlex,
      { assinaturaId, organizacao: 'org_a' },
      PASSO,
    );
    assert.equal(emitida.ok, true);
    if (!emitida.ok) return;

    const trocada = mudarStatusDaFatura(
      c.db,
      c.ctxFlex,
      {
        faturaId: emitida.faturaId,
        assinaturaId: 'sub_de_outra_cobranca',
        para: 'VENCIDA',
        organizacao: 'org_a',
      },
      DEPOIS,
    );
    assert.equal(trocada.ok, false);
    if (!trocada.ok) assert.equal(trocada.motivo, 'fatura_inexistente');
  });
});

describe('guarda própria de cada função', () => {
  test('escopo CLIENTE não emite nem lê no Painel', async () => {
    const { c, assinaturaId } = await comCobrancaAtiva();
    assert.throws(
      () =>
        emitirFaturaDoCiclo(
          c.db,
          c.ctxClienteA,
          { assinaturaId, organizacao: 'org_a' },
          PASSO,
        ),
      EscopoIncorretoError,
    );
    assert.throws(
      () => historicoDeFaturas(c.db, c.ctxClienteA, assinaturaId, 'org_a'),
      EscopoIncorretoError,
    );
    assert.throws(
      () =>
        mudarStatusDaFatura(
          c.db,
          c.ctxClienteA,
          { faturaId: 'inv_qualquer', para: 'VENCIDA', organizacao: 'org_a' },
          PASSO,
        ),
      EscopoIncorretoError,
    );
  });

  test('perfil da Flex sem financeiro.editar não emite nem transiciona', async () => {
    const { c, assinaturaId } = await comCobrancaAtiva();
    const ctxSuporte = ctxComPapel(c.db, 'SUPORTE');
    assert.throws(
      () => emitirFaturaDoCiclo(c.db, ctxSuporte, { assinaturaId, organizacao: 'org_a' }, PASSO),
      PermissaoNegadaError,
    );
    assert.throws(
      () =>
        marcarFaturasVencidas(
          c.db,
          ctxSuporte,
          { hoje: '2026-12-31', organizacao: 'org_a' },
          PASSO,
        ),
      PermissaoNegadaError,
    );
  });

  test('na Central, quem não vê financeiro não vê fatura', async () => {
    const { c } = await comCobrancaAtiva();
    const ctxTecnico = ctxComPapel(c.db, 'CLIENTE_TECNICO', 'org_a');
    assert.throws(() => minhasFaturas(c.db, ctxTecnico), PermissaoNegadaError);
  });

  test('escopo FLEX não lê a Central', async () => {
    const { c } = await comCobrancaAtiva();
    assert.throws(() => minhasFaturas(c.db, c.ctxFlex), EscopoIncorretoError);
  });
});
