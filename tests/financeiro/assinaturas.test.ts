/**
 * Assinatura derivada do contrato aprovado (tarefa 5.3, seções 5.5, 6.5 e 7).
 *
 * O que este arquivo afirma:
 *
 *  1. **cadastro inicial não gera cobrança**: sem contrato ativo, nenhuma
 *     assinatura existe nem pode ser criada — nem pelo serviço, nem por SQL
 *     direto (o gatilho do banco recusa);
 *  2. **a cobrança é derivada, não redigitada**: mensalidade, periodicidade e
 *     dia de vencimento saem da versão aceita e dos itens congelados;
 *  3. **a assinatura nasce pendente**, e a primeira competência é a do início
 *     da vigência;
 *  4. **os estados são os da seção 7**, com o mapa de transições cobrado, e
 *     cancelamento exige motivo;
 *  5. **auditoria na mesma transação**, com autor, data, origem, valor anterior
 *     e valor novo — e trilha quebrada desfaz a escrita;
 *  6. **isolamento entre empresas**: a assinatura de Beta não é lida nem
 *     alterada pelo contexto de Alfa, nem com `organization_id` trocado à mão;
 *  7. **guarda própria em cada função** (D-250, D-252): escopo errado recusado,
 *     perfil sem `financeiro.editar` não grava, sem `preco.ler` não lê.
 */
import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { cenarioDuasEmpresas, ctxComPapel, T0, type Cenario } from '../ajuda/cenario.ts';
import {
  aceitarAditivo,
  comAditivoApresentado,
  comContratoVigente,
} from '../ajuda/contrato-ativo.ts';
import { bancoComTrilhaQuebrada, TrilhaQuebradaError } from '../ajuda/trilha.ts';
import { eventosDaEntidade } from '../ajuda/auditoria-bruta.ts';
import { criarArmazenamentoLocal } from '../../lib/integracoes/armazenamento/index.ts';
import { EscopoIncorretoError, PermissaoNegadaError } from '../../lib/auth/rbac.ts';
import { definirEscritor } from '../../lib/log.ts';
import {
  ACAO_ASSINATURA,
  cobrancaDoContrato,
  condicoesDeCobrancaDoContrato,
  criarAssinaturaDoContrato,
  mudarStatusDaAssinatura,
} from '../../lib/financeiro/assinaturas.ts';
import { minhaContratacao } from '../../lib/central/pagamentos.ts';

definirEscritor(() => {});

const armazenamento = criarArmazenamentoLocal({
  raiz: mkdtempSync(join(tmpdir(), 'flex-assinatura-')),
});

const ATOR = {
  tipo: 'USUARIO' as const,
  userId: 'usr_f',
  nome: 'Caio (Flex)',
  email: 'caio@flex.test',
};
const ORIGEM = { area: 'PAINEL' as const, ip: '203.0.113.7', userAgent: 'teste' };
const PASSO = { ator: ATOR, origem: ORIGEM, agora: new Date(T0.getTime() + 60 * 60_000) };

/** O cenário com um contrato ativo em Alfa. */
async function comContratoEmAlfa(): Promise<{ c: Cenario; contratoId: string }> {
  const c = cenarioDuasEmpresas();
  const { contratoId } = await comContratoVigente(c, armazenamento);
  return { c, contratoId };
}

describe('cadastro inicial não gera cobrança', () => {
  test('empresa sem contrato ativo não tem assinatura nenhuma', () => {
    const c = cenarioDuasEmpresas();
    assert.equal(
      c.db.query('SELECT id FROM subscriptions WHERE organization_id = ?', ['org_a']).length,
      0,
    );
    // E a Central diz isso em vez de inventar uma contratação.
    const visao = minhaContratacao(c.db, c.ctxClienteA);
    assert.deepEqual(visao.contratacoes, []);
    assert.equal(visao.totalMensal, null);
  });

  test('o serviço recusa criar cobrança sem contrato ativo', () => {
    const c = cenarioDuasEmpresas();
    const resultado = criarAssinaturaDoContrato(
      c.db,
      c.ctxFlex,
      { contratoId: 'ctr_que_nao_existe', organizacao: 'org_a' },
      PASSO,
    );
    assert.equal(resultado.ok, false);
    if (!resultado.ok) assert.equal(resultado.motivo, 'contrato_inexistente');
  });

  test('o banco recusa assinatura cujo contrato não está ativo', () => {
    const c = cenarioDuasEmpresas();
    const agora = T0.toISOString();
    assert.throws(() =>
      c.db.run(
        `INSERT INTO subscriptions (id, organization_id, contrato_id, contrato_versao_id, codigo,
                                    status, status_em, periodicidade, dia_vencimento,
                                    valor_mensal_centavos, inicio_em, proxima_competencia,
                                    criado_em, atualizado_em)
         VALUES ('sub_x', 'org_a', 'ctr_inventado', 'cvs_inventado', 'ASS-X', 'PENDENTE', ?,
                 'MENSAL', 10, 250000, '2026-12-01', '2026-12', ?, ?)`,
        [agora, agora, agora],
      ),
    );
  });
});

describe('criação derivada do contrato', () => {
  test('mensalidade, ritmo e vigência vêm do contrato aceito', async () => {
    const { c, contratoId } = await comContratoEmAlfa();

    const condicoes = condicoesDeCobrancaDoContrato(c.db, c.ctxFlex, contratoId, 'org_a');
    assert.equal(condicoes.ok, true);
    if (!condicoes.ok) return;
    // O ajudante monta um contrato com um item de mensalidade de R$ 2.500,00,
    // periodicidade mensal e dia 10 (ver `tests/ajuda/contrato-ativo.ts`).
    assert.equal(condicoes.condicoes.valorMensalCentavos, 250_000);
    assert.equal(condicoes.condicoes.periodicidade, 'MENSAL');
    assert.equal(condicoes.condicoes.diaVencimento, 10);

    const criada = criarAssinaturaDoContrato(c.db, c.ctxFlex, { contratoId, organizacao: 'org_a' }, PASSO);
    assert.equal(criada.ok, true);
    if (!criada.ok) return;

    const linha = c.db.one<{
      status: string;
      valor_mensal_centavos: number;
      dia_vencimento: number;
      periodicidade: string;
      inicio_em: string;
      proxima_competencia: string | null;
      gateway_assinatura_id: string | null;
    }>('SELECT * FROM subscriptions WHERE id = ?', [criada.assinaturaId]);
    assert.ok(linha);
    assert.equal(linha.status, 'PENDENTE', 'a assinatura nasce pendente');
    assert.equal(linha.valor_mensal_centavos, 250_000);
    assert.equal(linha.dia_vencimento, 10);
    assert.equal(linha.periodicidade, 'MENSAL');
    assert.equal(linha.proxima_competencia, linha.inicio_em.slice(0, 7));
    assert.equal(linha.gateway_assinatura_id, null, 'nenhum id de gateway inventado');
  });

  test('uma cobrança viva por contrato', async () => {
    const { c, contratoId } = await comContratoEmAlfa();
    const primeira = criarAssinaturaDoContrato(c.db, c.ctxFlex, { contratoId, organizacao: 'org_a' }, PASSO);
    assert.equal(primeira.ok, true);

    const segunda = criarAssinaturaDoContrato(c.db, c.ctxFlex, { contratoId, organizacao: 'org_a' }, PASSO);
    assert.equal(segunda.ok, false);
    if (!segunda.ok) assert.equal(segunda.motivo, 'assinatura_existente');
  });

  test('a criação é auditada, com as condições derivadas no detalhe', async () => {
    const { c, contratoId } = await comContratoEmAlfa();
    const criada = criarAssinaturaDoContrato(c.db, c.ctxFlex, { contratoId, organizacao: 'org_a' }, PASSO);
    assert.equal(criada.ok, true);
    if (!criada.ok) return;

    const eventos = eventosDaEntidade(c.db, 'subscriptions', criada.assinaturaId);
    const criacao = eventos.find((e) => e.acao === ACAO_ASSINATURA.criada);
    assert.ok(criacao, 'a criação tem evento próprio');
    assert.equal(criacao.organization_id, 'org_a');
    assert.equal(criacao.ator_user_id, 'usr_f');
    const detalhe = JSON.parse(criacao.detalhe ?? '{}');
    assert.equal(detalhe.valorMensalCentavos, 250_000);
    assert.equal(detalhe.statusInicial, 'PENDENTE');
    // Nenhum campo chamado "codigo" na trilha: o redator de segredos o apagaria.
    assert.equal(detalhe.codigo, undefined);

    // Valor anterior e valor novo, não só detalhe: é dinheiro nascendo
    // (achado da revisão do portão da fase 5).
    assert.equal(criacao.campo, 'valor_mensal_centavos');
    assert.equal(criacao.valor_anterior, '0', 'não existia antes: zero, não nulo');
    assert.equal(criacao.valor_novo, '250000');
  });

  test('trilha quebrada desfaz a assinatura: nada de linha sem rastro', async () => {
    const { c, contratoId } = await comContratoEmAlfa();
    const antes = c.db.query('SELECT id FROM subscriptions').length;

    assert.throws(
      () =>
        criarAssinaturaDoContrato(
          bancoComTrilhaQuebrada(c.db),
          c.ctxFlex,
          { contratoId, organizacao: 'org_a' },
          PASSO,
        ),
      TrilhaQuebradaError,
    );

    assert.equal(c.db.query('SELECT id FROM subscriptions').length, antes);
  });
});

describe('estados da seção 7', () => {
  async function comAssinatura(): Promise<{ c: Cenario; contratoId: string; assinaturaId: string }> {
    const { c, contratoId } = await comContratoEmAlfa();
    const criada = criarAssinaturaDoContrato(c.db, c.ctxFlex, { contratoId, organizacao: 'org_a' }, PASSO);
    assert.equal(criada.ok, true);
    if (!criada.ok) throw new Error('inalcançável');
    return { c, contratoId, assinaturaId: criada.assinaturaId };
  }

  test('pendente vai a ativa, e ativa a suspensa, com a data do fato', async () => {
    const { c, assinaturaId } = await comAssinatura();

    const ativa = mudarStatusDaAssinatura(c.db, c.ctxFlex, { assinaturaId, para: 'ATIVA', organizacao: 'org_a' }, PASSO);
    assert.equal(ativa.ok, true);

    const suspensa = mudarStatusDaAssinatura(
      c.db,
      c.ctxFlex,
      { assinaturaId, para: 'SUSPENSA', organizacao: 'org_a' },
      PASSO,
    );
    assert.equal(suspensa.ok, true);

    const linha = c.db.one<{ status: string; suspenso_em: string | null }>(
      'SELECT status, suspenso_em FROM subscriptions WHERE id = ?',
      [assinaturaId],
    );
    assert.equal(linha?.status, 'SUSPENSA');
    assert.ok(linha?.suspenso_em, 'estado suspenso carrega a data');
  });

  test('voltar a ativa limpa a data de suspensão', async () => {
    const { c, assinaturaId } = await comAssinatura();
    mudarStatusDaAssinatura(c.db, c.ctxFlex, { assinaturaId, para: 'ATIVA', organizacao: 'org_a' }, PASSO);
    mudarStatusDaAssinatura(c.db, c.ctxFlex, { assinaturaId, para: 'SUSPENSA', organizacao: 'org_a' }, PASSO);
    mudarStatusDaAssinatura(c.db, c.ctxFlex, { assinaturaId, para: 'ATIVA', organizacao: 'org_a' }, PASSO);

    const linha = c.db.one<{ status: string; suspenso_em: string | null }>(
      'SELECT status, suspenso_em FROM subscriptions WHERE id = ?',
      [assinaturaId],
    );
    assert.equal(linha?.status, 'ATIVA');
    assert.equal(linha?.suspenso_em, null);
  });

  test('transição fora do mapa é recusada', async () => {
    const { c, assinaturaId } = await comAssinatura();
    // Pendente não vai direto a `EM_ATRASO`: ela nem começou a cobrar.
    const resultado = mudarStatusDaAssinatura(
      c.db,
      c.ctxFlex,
      { assinaturaId, para: 'EM_ATRASO', organizacao: 'org_a' },
      PASSO,
    );
    assert.equal(resultado.ok, false);
    if (!resultado.ok) assert.equal(resultado.motivo, 'transicao_invalida');
  });

  test('estado fora do catálogo é recusado', async () => {
    const { c, assinaturaId } = await comAssinatura();
    const resultado = mudarStatusDaAssinatura(
      c.db,
      c.ctxFlex,
      { assinaturaId, para: 'INVENTADA', organizacao: 'org_a' },
      PASSO,
    );
    assert.equal(resultado.ok, false);
    if (!resultado.ok) assert.equal(resultado.motivo, 'transicao_invalida');
  });

  test('cancelar exige motivo, e o motivo fica na linha e na trilha', async () => {
    const { c, assinaturaId } = await comAssinatura();

    const semMotivo = mudarStatusDaAssinatura(
      c.db,
      c.ctxFlex,
      { assinaturaId, para: 'CANCELADA', motivo: '   ', organizacao: 'org_a' },
      PASSO,
    );
    assert.equal(semMotivo.ok, false);
    if (!semMotivo.ok) assert.equal(semMotivo.motivo, 'motivo_obrigatorio');

    const comMotivo = mudarStatusDaAssinatura(
      c.db,
      c.ctxFlex,
      { assinaturaId, para: 'CANCELADA', motivo: 'Encerramento acordado.', organizacao: 'org_a' },
      PASSO,
    );
    assert.equal(comMotivo.ok, true);

    const linha = c.db.one<{
      status: string;
      cancelado_em: string | null;
      cancelamento_motivo: string | null;
      proxima_competencia: string | null;
    }>('SELECT * FROM subscriptions WHERE id = ?', [assinaturaId]);
    assert.equal(linha?.status, 'CANCELADA');
    assert.equal(linha?.cancelamento_motivo, 'Encerramento acordado.');
    assert.ok(linha?.cancelado_em);
    assert.equal(linha?.proxima_competencia, null, 'cancelada sai da fila do faturamento');

    const alteracoes = eventosDaEntidade(c.db, 'subscriptions', assinaturaId).filter(
      (e) => e.acao === ACAO_ASSINATURA.statusAlterado,
    );
    const statusMudado = alteracoes.find((e) => e.campo === 'status' && e.valor_novo === 'CANCELADA');
    assert.ok(statusMudado, 'a transição tem par de valores na trilha');
    assert.equal(statusMudado.valor_anterior, 'PENDENTE');
  });

  test('estado terminal não tem para onde ir', async () => {
    const { c, assinaturaId } = await comAssinatura();
    mudarStatusDaAssinatura(
      c.db,
      c.ctxFlex,
      { assinaturaId, para: 'CANCELADA', motivo: 'Fim.', organizacao: 'org_a' },
      PASSO,
    );
    const resultado = mudarStatusDaAssinatura(
      c.db,
      c.ctxFlex,
      { assinaturaId, para: 'ATIVA', organizacao: 'org_a' },
      PASSO,
    );
    assert.equal(resultado.ok, false);
    if (!resultado.ok) assert.equal(resultado.motivo, 'transicao_invalida');
  });

  test('trilha quebrada desfaz a transição', async () => {
    const { c, assinaturaId } = await comAssinatura();
    assert.throws(
      () =>
        mudarStatusDaAssinatura(
          bancoComTrilhaQuebrada(c.db),
          c.ctxFlex,
          { assinaturaId, para: 'ATIVA', organizacao: 'org_a' },
          PASSO,
        ),
      TrilhaQuebradaError,
    );
    const linha = c.db.one<{ status: string }>('SELECT status FROM subscriptions WHERE id = ?', [
      assinaturaId,
    ]);
    assert.equal(linha?.status, 'PENDENTE');
  });
});

describe('isolamento entre empresas', () => {
  test('a cobrança de Beta não aparece na Central de Alfa', async () => {
    const c = cenarioDuasEmpresas();
    const { contratoId } = await comContratoVigente(c, armazenamento, {
      organizacao: 'org_b',
      leadId: 'led_ctr_org_b',
      cnpj: '22222222000192',
    });
    const criada = criarAssinaturaDoContrato(c.db, c.ctxFlex, { contratoId, organizacao: 'org_b' }, PASSO);
    assert.equal(criada.ok, true);

    assert.equal(minhaContratacao(c.db, c.ctxClienteA).contratacoes.length, 0);
    assert.equal(minhaContratacao(c.db, c.ctxClienteB).contratacoes.length, 1);
  });

  test('contexto de Alfa não alcança a cobrança de Beta nem alterando a entrada', async () => {
    const c = cenarioDuasEmpresas();
    const { contratoId } = await comContratoVigente(c, armazenamento, {
      organizacao: 'org_b',
      leadId: 'led_ctr_org_b',
      cnpj: '22222222000192',
    });
    const criada = criarAssinaturaDoContrato(c.db, c.ctxFlex, { contratoId, organizacao: 'org_b' }, PASSO);
    assert.equal(criada.ok, true);
    if (!criada.ok) return;

    // Um usuário da Flex com organização pedida de Alfa não alcança a linha de
    // Beta, mesmo passando o id certo da assinatura.
    const resultado = mudarStatusDaAssinatura(
      c.db,
      c.ctxFlex,
      { assinaturaId: criada.assinaturaId, para: 'ATIVA', organizacao: 'org_a' },
      PASSO,
    );
    assert.equal(resultado.ok, false);
    if (!resultado.ok) assert.equal(resultado.motivo, 'assinatura_inexistente');

    const visao = cobrancaDoContrato(c.db, c.ctxFlex, contratoId, 'org_a');
    assert.equal(visao.assinatura, null);
    assert.equal(visao.condicoes, null);
  });
});

describe('guarda própria', () => {
  test('a Central não escreve cobrança, e o Painel não usa a leitura da Central', async () => {
    const { c, contratoId } = await comContratoEmAlfa();

    assert.throws(
      () => criarAssinaturaDoContrato(c.db, c.ctxClienteA, { contratoId, organizacao: 'org_a' }, PASSO),
      EscopoIncorretoError,
    );
    assert.throws(() => minhaContratacao(c.db, c.ctxFlex), EscopoIncorretoError);
  });

  test('perfil sem financeiro.editar não cria cobrança', async () => {
    const { c, contratoId } = await comContratoEmAlfa();
    const consulta = ctxComPapel(c.db, 'SUPORTE', undefined);
    assert.throws(
      () => criarAssinaturaDoContrato(c.db, consulta, { contratoId, organizacao: 'org_a' }, PASSO),
      PermissaoNegadaError,
    );
  });

  test('perfil da Central sem financeiro.ler não lê a contratação', async () => {
    const { c } = await comContratoEmAlfa();
    const tecnico = ctxComPapel(c.db, 'CLIENTE_TECNICO', 'org_a');
    assert.throws(() => minhaContratacao(c.db, tecnico), PermissaoNegadaError);
  });
});

describe('a contratação na Central', () => {
  test('mostra mensalidade, ritmo e vencimento da assinatura, já formatados', async () => {
    const { c, contratoId } = await comContratoEmAlfa();
    const criada = criarAssinaturaDoContrato(
      c.db,
      c.ctxFlex,
      { contratoId, organizacao: 'org_a' },
      PASSO,
    );
    assert.equal(criada.ok, true);

    const visao = minhaContratacao(c.db, c.ctxClienteA);
    assert.equal(visao.contratacoes.length, 1);
    const [contratacao] = visao.contratacoes;
    assert.ok(contratacao);
    assert.equal(contratacao.aindaNaoCobra, true, 'pendente: a tela diz que a cobrança não começou');
    assert.equal(contratacao.mensalidade, 'R$ 2.500,00');
    assert.equal(contratacao.periodicidade, 'MENSAL');
    assert.equal(contratacao.valorDoCiclo, null, 'ciclo mensal não repete o valor');
    assert.equal(contratacao.diaVencimento, 10);
    assert.ok(contratacao.proximaCompetencia);
    assert.equal(contratacao.numeroVersao, 1);
    // A composição é o que **soma** a mensalidade, e inclui a base: listar só
    // uma parte ao lado do total faria a tela pedir uma soma já feita.
    assert.equal(contratacao.itensDaMensalidade.length, 1);
    assert.equal(contratacao.itensDaMensalidade[0]?.valor, contratacao.mensalidade);
    assert.equal(visao.totalMensal, null, 'com uma cobrança só, não há total a repetir');

    // Nenhum dado de meio de pagamento atravessa para a tela.
    const serializada = JSON.stringify(visao);
    for (const proibido of ['token', 'cartao', 'cvv', 'gateway']) {
      assert.equal(
        serializada.toLowerCase().includes(proibido),
        false,
        `a visão da Central não carrega "${proibido}"`,
      );
    }
  });

  test('cobrança cancelada sai da Central: não há contratação vigente', async () => {
    const { c, contratoId } = await comContratoEmAlfa();
    const criada = criarAssinaturaDoContrato(
      c.db,
      c.ctxFlex,
      { contratoId, organizacao: 'org_a' },
      PASSO,
    );
    assert.equal(criada.ok, true);
    if (!criada.ok) return;

    mudarStatusDaAssinatura(
      c.db,
      c.ctxFlex,
      { assinaturaId: criada.assinaturaId, para: 'CANCELADA', motivo: 'Fim.', organizacao: 'org_a' },
      PASSO,
    );

    assert.equal(minhaContratacao(c.db, c.ctxClienteA).contratacoes.length, 0);
  });

  test('duas cobranças vivas na empresa aparecem as duas, com o total somado', async () => {
    // A empresa pode ter dois contratos ativos (produto e serviço, por
    // exemplo): o esquema limita uma assinatura viva por **contrato**, não por
    // empresa. Mostrar só a mais recente escondia mensalidade que o cliente
    // paga — achado da revisão da 5.3.
    const c = cenarioDuasEmpresas();
    const primeiro = await comContratoVigente(c, armazenamento);
    // O mesmo lead: `leads` tem chave única por empresa, e o segundo contrato
    // da mesma empresa nasce de outra proposta do mesmo interessado. Só o
    // relógio muda, para os atos dos dois contratos não colidirem.
    const segundo = await comContratoVigente(c, armazenamento, {
      base: new Date(T0.getTime() + 30 * 60_000),
    });
    assert.notEqual(primeiro.contratoId, segundo.contratoId);

    for (const { contratoId } of [primeiro, segundo]) {
      const criada = criarAssinaturaDoContrato(
        c.db,
        c.ctxFlex,
        { contratoId, organizacao: 'org_a' },
        PASSO,
      );
      assert.equal(criada.ok, true, JSON.stringify(criada));
    }

    const visao = minhaContratacao(c.db, c.ctxClienteA);
    assert.equal(visao.contratacoes.length, 2, 'as duas cobranças aparecem');
    assert.equal(visao.totalMensal, 'R$ 5.000,00', 'o total soma as duas mensalidades');
  });
});

describe('a cobrança sai da condição aceita, não da versão apresentada', () => {
  // O defeito que a revisão da 5.3 encontrou: entre apresentar um aditivo e a
  // empresa aceitá-lo, a versão nova já é a `atual` e o contrato segue
  // `ATIVO`. Derivar dela cobraria por condição que ninguém aceitou.

  test('aditivo apresentado e não aceito trava a cobrança, com frase própria', async () => {
    const { c, contratoId } = await comContratoEmAlfa();
    await comAditivoApresentado(c, armazenamento, contratoId, {
      valorMensalCentavos: 900_000,
      diaVencimento: 25,
    });

    const leitura = condicoesDeCobrancaDoContrato(c.db, c.ctxFlex, contratoId, 'org_a');
    assert.equal(leitura.ok, false);
    if (leitura.ok) return;
    assert.equal(leitura.motivo, 'versao_nao_aceita');

    const criada = criarAssinaturaDoContrato(
      c.db,
      c.ctxFlex,
      { contratoId, organizacao: 'org_a' },
      PASSO,
    );
    assert.equal(criada.ok, false, 'nenhuma cobrança nasce do aditivo pendente');
    if (criada.ok) return;
    assert.equal(criada.motivo, 'versao_nao_aceita');

    assert.equal(
      c.db.query('SELECT id FROM subscriptions WHERE organization_id = ?', ['org_a']).length,
      0,
    );
  });

  test('depois do aceite, a cobrança nasce com a condição do aditivo', async () => {
    const { c, contratoId } = await comContratoEmAlfa();
    await comAditivoApresentado(c, armazenamento, contratoId, {
      valorMensalCentavos: 900_000,
      diaVencimento: 25,
    });
    aceitarAditivo(c, contratoId);

    const leitura = condicoesDeCobrancaDoContrato(c.db, c.ctxFlex, contratoId, 'org_a');
    assert.equal(leitura.ok, true, JSON.stringify(leitura));
    if (!leitura.ok) return;
    assert.equal(leitura.condicoes.numeroVersao, 2);
    assert.equal(leitura.condicoes.valorMensalCentavos, 900_000);
    assert.equal(leitura.condicoes.diaVencimento, 25);
  });

  test('cobrança viva não muda de estado pelo contrato errado da mesma empresa', async () => {
    const c = cenarioDuasEmpresas();
    const primeiro = await comContratoVigente(c, armazenamento);
    const segundo = await comContratoVigente(c, armazenamento, {
      base: new Date(T0.getTime() + 30 * 60_000),
    });
    const criada = criarAssinaturaDoContrato(
      c.db,
      c.ctxFlex,
      { contratoId: primeiro.contratoId, organizacao: 'org_a' },
      PASSO,
    );
    assert.equal(criada.ok, true, JSON.stringify(criada));
    if (!criada.ok) return;

    // O par assinatura/contrato é conferido: o campo oculto do formulário não
    // alcança a cobrança do outro contrato da mesma empresa.
    const torto = mudarStatusDaAssinatura(
      c.db,
      c.ctxFlex,
      {
        assinaturaId: criada.assinaturaId,
        contratoId: segundo.contratoId,
        para: 'CANCELADA',
        motivo: 'Tentativa torta.',
        organizacao: 'org_a',
      },
      PASSO,
    );
    assert.equal(torto.ok, false);
    if (torto.ok) return;
    assert.equal(torto.motivo, 'assinatura_inexistente');

    const linha = c.db.one<{ status: string }>('SELECT status FROM subscriptions WHERE id = ?', [
      criada.assinaturaId,
    ]);
    assert.equal(linha?.status, 'PENDENTE', 'a cobrança segue como estava');
  });
});
