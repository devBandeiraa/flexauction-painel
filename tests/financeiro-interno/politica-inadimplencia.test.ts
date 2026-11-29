/**
 * Política de suspensão por inadimplência (seções 5.5, 6.5 e 15; tarefa 5.14).
 *
 * O que estes testes cobram, na ordem em que importa:
 *
 *  1. **política vazia nunca age** — é a regra que a seção 15 obriga: enquanto
 *     ninguém decidir, nada é suspenso nem cancelado;
 *  2. a ação devida em cada faixa de atraso, nas bordas e nos casos
 *     degenerados (tolerância zero, cancelamento igual à tolerância);
 *  3. reativação automática contra liberação manual;
 *  4. gravação sem `financeiro.editar` é negada, e leitura sem `financeiro.ler`
 *     também;
 *  5. isolamento entre empresas na leitura e na gravação;
 *  6. a trilha, com autor, data, valor anterior e valor novo — na mesma
 *     transação da escrita.
 */
import assert from 'node:assert/strict';
import { beforeEach, describe, it } from 'node:test';
import { cenarioDuasEmpresas, ctxComPapel, T0, type Cenario } from '../ajuda/cenario.ts';
import { bancoComTrilhaQuebrada, TrilhaQuebradaError } from '../ajuda/trilha.ts';
import { EscopoIncorretoError, PermissaoNegadaError } from '../../lib/auth/rbac.ts';
import { AcessoCruzadoError } from '../../lib/tenant/contexto.ts';
import {
  ALVO_PADRAO_FLEX,
  CAMPO_POLITICA,
  acaoDevida,
  entradaDaPolitica,
  faixasDaPolitica,
  politicaEstaDefinida,
  reativacaoDevida,
  type Politica,
  type PoliticaDefinida,
} from '../../lib/dominio/financeiro-interno.ts';
import {
  ACAO_POLITICA,
  ENTIDADE_POLITICA,
  gravarPolitica,
  historicoDaPolitica,
  politicaDaOrganizacao,
  politicaPadraoDaFlex,
  politicaVigente,
  validarPolitica,
  type EntradaPolitica,
} from '../../lib/financeiro/interno/politica-inadimplencia.ts';

const ATOR = {
  tipo: 'USUARIO' as const,
  userId: 'usr_f',
  nome: 'Caio (Flex)',
  email: 'caio@flex.test',
};
const ORIGEM = { area: 'PAINEL' as const, ip: '203.0.113.7', userAgent: 'teste' };
const ESCRITA = { ator: ATOR, origem: ORIGEM, agora: T0 };

/** `T0` é 25/11/2026 ao meio-dia. */
const HOJE = '2026-11-25';

function entrada(parcial: Partial<EntradaPolitica> = {}): EntradaPolitica {
  return {
    organizacao: null,
    diasTolerancia: '',
    diasAteCancelamento: '',
    reativacao: '',
    ...parcial,
  };
}

/** Fatura em atraso de `dias` dias, nem quitada nem encerrada. */
function vencidaHa(dias: number) {
  const vencimento = new Date(Date.parse(`${HOJE}T00:00:00.000Z`) - dias * 86_400_000);
  return {
    vencimentoEm: vencimento.toISOString().slice(0, 10),
    quitada: false,
    encerrada: false,
  };
}

let c: Cenario;

beforeEach(() => {
  c = cenarioDuasEmpresas();
  // As duas empresas são clientes: política é coisa de cliente, e a gravação
  // recusa empresa que nunca contratou.
  c.db.run(
    'UPDATE organizations SET cliente_desde = ?, atualizado_em = ? WHERE id IN (?, ?)',
    ['2026-01-10', T0.toISOString(), c.orgA, c.orgB],
  );
});

// ---------------------------------------------------------------------------
// 1. Política vazia nunca age
// ---------------------------------------------------------------------------

describe('política vazia', () => {
  it('nasce vazia na migração, e vazia não está definida', () => {
    const padrao = politicaPadraoDaFlex(c.db, c.ctxFlex);
    assert.equal(padrao.diasTolerancia, null);
    assert.equal(padrao.diasAteCancelamento, null);
    assert.equal(padrao.reativacao, null);
    assert.equal(padrao.definidaPorUserId, null);
    assert.equal(politicaEstaDefinida(padrao), false);
  });

  it('não suspende nem cancela nenhuma fatura, por velha que seja', () => {
    const padrao = politicaPadraoDaFlex(c.db, c.ctxFlex);
    for (const dias of [1, 30, 180, 3650]) {
      const devida = acaoDevida(vencidaHa(dias), padrao, HOJE);
      assert.equal(devida.acao, 'NENHUMA', `${dias} dias de atraso`);
      assert.match(devida.motivo, /Nenhuma política/);
      assert.equal(devida.diasDeAtraso, dias);
    }
  });

  it('também não age com a política só pela metade', () => {
    // Meia política não passa pela validação, então a massa é posta à mão: o que
    // se testa aqui é a leitura, não o formulário.
    const meia: Politica = {
      organizationId: null,
      diasTolerancia: 5,
      diasAteCancelamento: null,
      reativacao: 'AUTOMATICA',
      definidaPorUserId: 'usr_f',
      definidaPorNome: 'Caio',
      definidaEm: T0.toISOString(),
    };
    assert.equal(politicaEstaDefinida(meia), false);
    assert.equal(acaoDevida(vencidaHa(90), meia, HOJE).acao, 'NENHUMA');
  });

  it('política completa sem autor não vale: ninguém assumiu a decisão', () => {
    const semAutor: Politica = {
      organizationId: null,
      diasTolerancia: 5,
      diasAteCancelamento: 30,
      reativacao: 'MANUAL',
      definidaPorUserId: null,
      definidaPorNome: null,
      definidaEm: null,
    };
    assert.equal(politicaEstaDefinida(semAutor), false);
    assert.equal(acaoDevida(vencidaHa(90), semAutor, HOJE).acao, 'NENHUMA');
  });

  it('nada a reativar quando não há política', () => {
    assert.equal(reativacaoDevida(politicaPadraoDaFlex(c.db, c.ctxFlex)), null);
    assert.equal(reativacaoDevida(null), null);
  });
});

// ---------------------------------------------------------------------------
// 2. A ação devida em cada faixa
// ---------------------------------------------------------------------------

describe('ação devida por faixa de atraso', () => {
  /** Tolerância de 5 dias, cancelamento a partir do 30º. */
  const regua: Politica = {
    organizationId: null,
    diasTolerancia: 5,
    diasAteCancelamento: 30,
    reativacao: 'AUTOMATICA',
    definidaPorUserId: 'usr_f',
    definidaPorNome: 'Caio',
    definidaEm: T0.toISOString(),
  };

  it('fatura que ainda não venceu não pede nada', () => {
    const futura = { vencimentoEm: '2026-12-10', quitada: false, encerrada: false };
    const devida = acaoDevida(futura, regua, HOJE);
    assert.equal(devida.acao, 'NENHUMA');
    assert.equal(devida.diasDeAtraso, -15);
  });

  it('no dia do vencimento o atraso ainda é zero', () => {
    const hoje = { vencimentoEm: HOJE, quitada: false, encerrada: false };
    const devida = acaoDevida(hoje, regua, HOJE);
    assert.equal(devida.acao, 'NENHUMA');
    assert.equal(devida.diasDeAtraso, 0);
    assert.match(devida.motivo, /vence hoje/);
  });

  it('dentro da tolerância, avisa', () => {
    for (const dias of [1, 3, 5]) {
      assert.equal(acaoDevida(vencidaHa(dias), regua, HOJE).acao, 'AVISAR', `${dias} dias`);
    }
  });

  it('passada a tolerância e antes do cancelamento, suspende', () => {
    for (const dias of [6, 15, 29]) {
      assert.equal(acaoDevida(vencidaHa(dias), regua, HOJE).acao, 'SUSPENDER', `${dias} dias`);
    }
  });

  it('do prazo de cancelamento em diante, cancela', () => {
    for (const dias of [30, 31, 400]) {
      assert.equal(acaoDevida(vencidaHa(dias), regua, HOJE).acao, 'CANCELAR', `${dias} dias`);
    }
  });

  it('o motivo cita os dias de atraso e o número da política', () => {
    const devida = acaoDevida(vencidaHa(10), regua, HOJE);
    assert.match(devida.motivo, /10 dia\(s\) de atraso/);
    assert.match(devida.motivo, /tolerância de 5/);
  });

  it('tolerância zero suspende já no primeiro dia, e não avisa nunca', () => {
    const semTolerancia = { ...regua, diasTolerancia: 0 };
    assert.equal(acaoDevida(vencidaHa(1), semTolerancia, HOJE).acao, 'SUSPENDER');
    assert.equal(acaoDevida(vencidaHa(0), semTolerancia, HOJE).acao, 'NENHUMA');
  });

  it('cancelamento igual à tolerância cancela sem passar por suspender', () => {
    const rente = { ...regua, diasTolerancia: 5, diasAteCancelamento: 5 };
    assert.equal(acaoDevida(vencidaHa(4), rente, HOJE).acao, 'AVISAR');
    assert.equal(acaoDevida(vencidaHa(5), rente, HOJE).acao, 'CANCELAR');
  });

  it('fatura quitada ou encerrada sai da régua, por velha que seja', () => {
    const quitada = { ...vencidaHa(200), quitada: true };
    const encerrada = { ...vencidaHa(200), encerrada: true };
    assert.equal(acaoDevida(quitada, regua, HOJE).acao, 'NENHUMA');
    assert.match(acaoDevida(quitada, regua, HOJE).motivo, /quitada/);
    assert.equal(acaoDevida(encerrada, regua, HOJE).acao, 'NENHUMA');
    assert.match(acaoDevida(encerrada, regua, HOJE).motivo, /cancelada ou estornada/);
  });

  // ---------------------------------------------------------------------------
  // 3. Reativação
  // ---------------------------------------------------------------------------
  it('a reativação devida é a que a política diz, e só isso', () => {
    assert.equal(reativacaoDevida(regua), 'AUTOMATICA');
    assert.equal(reativacaoDevida({ ...regua, reativacao: 'MANUAL' }), 'MANUAL');
  });
});

// ---------------------------------------------------------------------------
// Validação do formulário
// ---------------------------------------------------------------------------

describe('validação', () => {
  it('os três campos vazios são decisão válida: desligar', () => {
    const r = validarPolitica(entrada());
    assert.ok(r.ok);
    assert.deepEqual(r.valor, {
      diasTolerancia: null,
      diasAteCancelamento: null,
      reativacao: null,
    });
  });

  it('meia política é recusada campo por campo', () => {
    const r = validarPolitica(entrada({ diasTolerancia: '5' }));
    assert.ok(!r.ok);
    assert.ok(r.campos.dias_ate_cancelamento);
    assert.ok(r.campos.reativacao);
  });

  it('cancelamento antes da tolerância é recusado', () => {
    const r = validarPolitica(
      entrada({ diasTolerancia: '30', diasAteCancelamento: '5', reativacao: 'MANUAL' }),
    );
    assert.ok(!r.ok);
    assert.match(r.campos.dias_ate_cancelamento ?? '', /antes da suspensão/);
  });

  it('recusa o que não é dia inteiro, e o que passa do teto', () => {
    for (const valor of ['-1', '5,5', '1e3', 'cinco', ' 5 5 ']) {
      const r = validarPolitica(
        entrada({ diasTolerancia: valor, diasAteCancelamento: '30', reativacao: 'MANUAL' }),
      );
      assert.ok(!r.ok, `aceitou "${valor}"`);
    }
    const alto = validarPolitica(
      entrada({ diasTolerancia: '400', diasAteCancelamento: '400', reativacao: 'MANUAL' }),
    );
    assert.ok(!alto.ok);
    assert.match(alto.campos.dias_tolerancia ?? '', /No máximo 365/);
  });

  it('reativação fora das duas opções é recusada', () => {
    const r = validarPolitica(
      entrada({ diasTolerancia: '5', diasAteCancelamento: '30', reativacao: 'SOZINHA' }),
    );
    assert.ok(!r.ok);
    assert.ok(r.campos.reativacao);
  });
});

// ---------------------------------------------------------------------------
// 4. Permissão
// ---------------------------------------------------------------------------

describe('permissão', () => {
  const completa = entrada({
    diasTolerancia: '5',
    diasAteCancelamento: '30',
    reativacao: 'AUTOMATICA',
  });

  it('gravar sem financeiro.editar é negado', () => {
    // COMERCIAL entra pelo Painel e não tem nenhuma permissão de financeiro.
    const comercial = ctxComPapel(c.db, 'COMERCIAL');
    assert.throws(
      () => gravarPolitica(c.db, comercial, completa, ESCRITA),
      PermissaoNegadaError,
    );
    // E nada foi gravado.
    assert.equal(politicaPadraoDaFlex(c.db, c.ctxFlex).diasTolerancia, null);
  });

  it('quem só lê o financeiro não grava', () => {
    // O papel COMERCIAL ganha `financeiro.ler` e **não** `financeiro.editar`:
    // é o caso real que a seção 6.6 permite (a Flex edita papéis), e o que
    // separa as duas guardas deste módulo.
    c.db.run(
      `INSERT INTO role_permissions (role_id, permission_id)
       SELECT r.id, p.id FROM roles r, permissions p
        WHERE r.chave = 'COMERCIAL' AND p.chave = 'financeiro.ler'`,
    );
    const soLeitura = ctxComPapel(c.db, 'COMERCIAL', 'org_a', { sufixo: 'leitura' });

    assert.doesNotThrow(() => politicaPadraoDaFlex(c.db, soLeitura));
    assert.throws(() => gravarPolitica(c.db, soLeitura, completa, ESCRITA), PermissaoNegadaError);
    assert.equal(politicaPadraoDaFlex(c.db, c.ctxFlex).diasTolerancia, null);
  });

  it('valor de reativação corrompido no banco desliga a política, não a mantém', () => {
    assert.ok(
      gravarPolitica(
        c.db,
        c.ctxFlex,
        entrada({ diasTolerancia: '5', diasAteCancelamento: '30', reativacao: 'MANUAL' }),
        ESCRITA,
      ).ok,
    );
    // O `CHECK` do esquema impede gravar isto pela aplicação; o pragma simula
    // dado estragado para provar que a leitura não confia nele.
    c.db.run('PRAGMA ignore_check_constraints = ON');
    c.db.run(
      "UPDATE politicas_inadimplencia SET reativacao = 'SOZINHA' WHERE alvo = 'PADRAO_FLEX'",
    );
    c.db.run('PRAGMA ignore_check_constraints = OFF');
    const padrao = politicaPadraoDaFlex(c.db, c.ctxFlex);
    assert.equal(padrao.reativacao, null);
    assert.equal(politicaEstaDefinida(padrao), false);
  });

  it('ler sem financeiro.ler é negado', () => {
    const suporte = ctxComPapel(c.db, 'SUPORTE');
    assert.throws(() => politicaPadraoDaFlex(c.db, suporte), PermissaoNegadaError);
    assert.throws(() => politicaVigente(c.db, suporte, c.orgA), PermissaoNegadaError);
    assert.throws(() => historicoDaPolitica(c.db, suporte, c.orgA), PermissaoNegadaError);
  });

  it('sessão de cliente não entra nesta área, nem para ler', () => {
    assert.throws(() => politicaPadraoDaFlex(c.db, c.ctxClienteA), EscopoIncorretoError);
    assert.throws(() => politicaDaOrganizacao(c.db, c.ctxClienteA, c.orgA), EscopoIncorretoError);
    assert.throws(
      () => gravarPolitica(c.db, c.ctxClienteA, completa, ESCRITA),
      EscopoIncorretoError,
    );
  });
});

// ---------------------------------------------------------------------------
// 5. Isolamento entre empresas
// ---------------------------------------------------------------------------

describe('isolamento entre empresas', () => {
  function gravarEm(org: string, tolerancia: string) {
    return gravarPolitica(
      c.db,
      c.ctxFlex,
      entrada({
        organizacao: org,
        diasTolerancia: tolerancia,
        diasAteCancelamento: '60',
        reativacao: 'MANUAL',
      }),
      ESCRITA,
    );
  }

  it('a política de uma empresa não aparece na da outra', () => {
    assert.ok(gravarEm(c.orgA, '7').ok);

    assert.equal(politicaDaOrganizacao(c.db, c.ctxFlex, c.orgA)?.diasTolerancia, 7);
    assert.equal(politicaDaOrganizacao(c.db, c.ctxFlex, c.orgB), null);
  });

  it('cada empresa tem a sua, e uma não sobrescreve a outra', () => {
    assert.ok(gravarEm(c.orgA, '7').ok);
    assert.ok(gravarEm(c.orgB, '21').ok);

    assert.equal(politicaDaOrganizacao(c.db, c.ctxFlex, c.orgA)?.diasTolerancia, 7);
    assert.equal(politicaDaOrganizacao(c.db, c.ctxFlex, c.orgB)?.diasTolerancia, 21);
    // E o padrão da Flex continua intocado.
    assert.equal(politicaPadraoDaFlex(c.db, c.ctxFlex).diasTolerancia, null);
  });

  it('o histórico de uma empresa não traz a alteração da outra', () => {
    assert.ok(gravarEm(c.orgA, '7').ok);
    assert.ok(gravarEm(c.orgB, '21').ok);

    const daA = historicoDaPolitica(c.db, c.ctxFlex, c.orgA);
    assert.ok(daA.length > 0);
    assert.ok(
      daA.every((i) => i.para === null || i.para !== '21'),
      'o histórico de Alfa cita valor de Beta',
    );

    // E o histórico do padrão não mistura nenhuma das duas.
    assert.equal(historicoDaPolitica(c.db, c.ctxFlex, null).length, 0);
  });

  it('sessão de cliente não alcança a política de outra empresa', () => {
    // Mesmo com `financeiro.ler` (que o papel de cliente tem para a Central), a
    // guarda de escopo barra antes — e o recorte por empresa barra depois.
    assert.throws(() => politicaDaOrganizacao(c.db, c.ctxClienteB, c.orgA), EscopoIncorretoError);
  });

  it('empresa que não é cliente não recebe política', () => {
    c.db.run('UPDATE organizations SET cliente_desde = NULL WHERE id = ?', [c.orgB]);
    const r = gravarEm(c.orgB, '7');
    assert.ok(!r.ok);
    assert.equal(r.motivo, 'sem_empresa');
  });

  it('empresa inexistente não vira linha de política', () => {
    const r = gravarEm('org_que_nao_existe', '7');
    assert.ok(!r.ok);
    assert.equal(r.motivo, 'sem_empresa');
    assert.equal(
      c.db.one<{ n: number }>('SELECT COUNT(*) AS n FROM politicas_inadimplencia')?.n,
      1,
      'só a linha padrão da migração',
    );
  });

  it('a política própria definida vence o padrão da Flex; a vazia não', () => {
    // Padrão definido.
    assert.ok(
      gravarPolitica(
        c.db,
        c.ctxFlex,
        entrada({ diasTolerancia: '10', diasAteCancelamento: '90', reativacao: 'AUTOMATICA' }),
        ESCRITA,
      ).ok,
    );

    const semPropria = politicaVigente(c.db, c.ctxFlex, c.orgA);
    assert.equal(semPropria.origem, 'PADRAO_FLEX');
    assert.equal(semPropria.politica?.diasTolerancia, 10);

    assert.ok(gravarEm(c.orgA, '2').ok);
    const comPropria = politicaVigente(c.db, c.ctxFlex, c.orgA);
    assert.equal(comPropria.origem, 'ORGANIZACAO');
    assert.equal(comPropria.politica?.diasTolerancia, 2);

    // Esvaziada, ela volta a seguir o padrão em vez de ganhar isenção.
    assert.ok(gravarPolitica(c.db, c.ctxFlex, entrada({ organizacao: c.orgA }), ESCRITA).ok);
    const esvaziada = politicaVigente(c.db, c.ctxFlex, c.orgA);
    assert.equal(esvaziada.origem, 'PADRAO_FLEX');
    assert.equal(esvaziada.politica?.diasTolerancia, 10);
  });
});

// ---------------------------------------------------------------------------
// 6. Trilha
// ---------------------------------------------------------------------------

describe('trilha de auditoria', () => {
  const completa = entrada({
    diasTolerancia: '5',
    diasAteCancelamento: '30',
    reativacao: 'AUTOMATICA',
  });

  function linhasDaTrilha(acao?: string) {
    return c.db.query<{
      acao: string;
      campo: string | null;
      valor_anterior: string | null;
      valor_novo: string | null;
      ator_nome: string | null;
      ator_user_id: string | null;
      ocorrido_em: string;
      entidade_id: string | null;
      organization_id: string | null;
    }>(
      `SELECT acao, campo, valor_anterior, valor_novo, ator_nome, ator_user_id,
              ocorrido_em, entidade_id, organization_id
         FROM audit_log
        WHERE entidade = ? ${acao ? 'AND acao = ?' : ''}
        ORDER BY id`,
      acao ? [ENTIDADE_POLITICA, acao] : [ENTIDADE_POLITICA],
    );
  }

  it('grava uma linha por campo, com autor, data e os dois valores', () => {
    const r = gravarPolitica(c.db, c.ctxFlex, completa, ESCRITA);
    assert.ok(r.ok);

    const porCampo = linhasDaTrilha().filter((l) => l.campo !== null);
    // Conjunto, e nao sequencia: o id da trilha e aleatorio (novoId), e as tres
    // linhas nascem no mesmo instante — ordenar por id nao da ordem de insercao.
    assert.deepEqual(
      [...porCampo.map((l) => l.campo)].sort(),
      ['dias_ate_cancelamento', 'dias_tolerancia', 'reativacao'],
    );
    const campo = (nome: string) => porCampo.find((l) => l.campo === nome);
    for (const linha of porCampo) {
      assert.equal(linha.acao, ACAO_POLITICA.definida);
      assert.equal(linha.ator_nome, ATOR.nome);
      assert.equal(linha.ator_user_id, ATOR.userId);
      assert.equal(linha.ocorrido_em, T0.toISOString());
      assert.equal(linha.entidade_id, 'PADRAO_FLEX');
      // Padrão da Flex: linha interna, sem empresa.
      assert.equal(linha.organization_id, null);
      // Valor anterior vazio e valor novo preenchido: a seção 8 pede os dois.
      assert.equal(linha.valor_anterior, null);
      assert.ok(linha.valor_novo);
    }
    assert.equal(campo('dias_tolerancia')?.valor_novo, '5');
    assert.equal(campo('dias_ate_cancelamento')?.valor_novo, '30');
    assert.equal(campo('reativacao')?.valor_novo, 'AUTOMATICA');
  });

  it('alteração registra o valor que havia antes', () => {
    assert.ok(gravarPolitica(c.db, c.ctxFlex, completa, ESCRITA).ok);
    const depois = new Date(T0.getTime() + 86_400_000);
    const r = gravarPolitica(
      c.db,
      c.ctxFlex,
      entrada({ diasTolerancia: '9', diasAteCancelamento: '30', reativacao: 'AUTOMATICA' }),
      { ...ESCRITA, agora: depois },
    );
    assert.ok(r.ok);
    assert.deepEqual(r.alterados, ['dias_tolerancia']);

    const alteradas = linhasDaTrilha(ACAO_POLITICA.alterada).filter((l) => l.campo !== null);
    assert.equal(alteradas.length, 1, 'campo que não mudou não gera linha');
    assert.equal(alteradas[0]?.campo, 'dias_tolerancia');
    assert.equal(alteradas[0]?.valor_anterior, '5');
    assert.equal(alteradas[0]?.valor_novo, '9');
    assert.equal(alteradas[0]?.ocorrido_em, depois.toISOString());
  });

  it('esvaziar é auditado como desligamento, com os valores que saíram', () => {
    assert.ok(gravarPolitica(c.db, c.ctxFlex, completa, ESCRITA).ok);
    const r = gravarPolitica(c.db, c.ctxFlex, entrada(), ESCRITA);
    assert.ok(r.ok);
    assert.equal(r.limpada, true);
    assert.equal(r.definida, false);

    const limpadas = linhasDaTrilha(ACAO_POLITICA.limpada).filter((l) => l.campo !== null);
    assert.equal(limpadas.length, 3);
    const tolerancia = limpadas.find((l) => l.campo === 'dias_tolerancia');
    assert.equal(tolerancia?.valor_anterior, '5');
    assert.equal(tolerancia?.valor_novo, null);
    for (const linha of limpadas) assert.equal(linha.valor_novo, null);

    // E a política deixou de valer: nada é suspenso de novo.
    const padrao = politicaPadraoDaFlex(c.db, c.ctxFlex);
    assert.equal(politicaEstaDefinida(padrao), false);
    assert.equal(acaoDevida(vencidaHa(365), padrao, HOJE).acao, 'NENHUMA');
  });

  it('gravar o mesmo valor de novo não grava nem audita', () => {
    assert.ok(gravarPolitica(c.db, c.ctxFlex, completa, ESCRITA).ok);
    const antes = linhasDaTrilha().length;

    const r = gravarPolitica(c.db, c.ctxFlex, completa, ESCRITA);
    assert.ok(!r.ok);
    assert.equal(r.motivo, 'nada_mudou');
    assert.equal(linhasDaTrilha().length, antes);
  });

  it('a trilha e a política entram na mesma transação: falhando a trilha, nada fica', () => {
    const quebrado = bancoComTrilhaQuebrada(c.db);
    assert.throws(
      () => gravarPolitica(quebrado, c.ctxFlex, completa, ESCRITA),
      TrilhaQuebradaError,
    );
    // Nem a política, nem meia política.
    assert.equal(politicaPadraoDaFlex(c.db, c.ctxFlex).diasTolerancia, null);
  });

  it('a política de empresa é auditada com a empresa no registro', () => {
    assert.ok(
      gravarPolitica(
        c.db,
        c.ctxFlex,
        entrada({
          organizacao: c.orgA,
          diasTolerancia: '3',
          diasAteCancelamento: '45',
          reativacao: 'MANUAL',
        }),
        ESCRITA,
      ).ok,
    );
    const linhas = linhasDaTrilha().filter((l) => l.campo !== null);
    assert.ok(linhas.length > 0);
    for (const linha of linhas) {
      assert.equal(linha.organization_id, c.orgA);
      assert.equal(linha.entidade_id, c.orgA);
    }
  });

  it('o histórico lido é o que a trilha gravou, do mais novo para o mais velho', () => {
    assert.ok(gravarPolitica(c.db, c.ctxFlex, completa, ESCRITA).ok);
    const depois = new Date(T0.getTime() + 86_400_000);
    assert.ok(
      gravarPolitica(
        c.db,
        c.ctxFlex,
        entrada({ diasTolerancia: '9', diasAteCancelamento: '30', reativacao: 'AUTOMATICA' }),
        { ...ESCRITA, agora: depois },
      ).ok,
    );

    const historico = historicoDaPolitica(c.db, c.ctxFlex, null);
    const primeiro = historico[0];
    assert.ok(primeiro);
    assert.equal(primeiro.quando, depois.toISOString());
    assert.equal(primeiro.autor, ATOR.nome);
    // O resumo vem junto: ele é a linha sem campo.
    assert.ok(historico.some((i) => i.campo === null));
    const deCampo = historico.filter((i) => i.campo !== null);
    assert.equal(deCampo[0]?.rotuloDoCampo, 'Dias de tolerância');
    assert.equal(deCampo[0]?.de, '5');
    assert.equal(deCampo[0]?.para, '9');
  });
});

// ---------------------------------------------------------------------------
// Acesso cruzado explícito
// ---------------------------------------------------------------------------

describe('acesso cruzado', () => {
  it('cliente que pede outra empresa é erro, não resultado vazio', () => {
    // A sessão de cliente nem chega ao recorte (a guarda de escopo barra), mas o
    // caminho pelo repositório também recusa — é a defesa em duas camadas que o
    // resto do projeto usa.
    assert.throws(() => politicaDaOrganizacao(c.db, c.ctxClienteA, c.orgB), EscopoIncorretoError);
    void AcessoCruzadoError;
  });
});

// ---------------------------------------------------------------------------
// A régua da tela contra a régua do serviço
// ---------------------------------------------------------------------------

describe('faixas da régua', () => {
  function politicaDe(tolerancia: number, cancelamento: number): PoliticaDefinida {
    return {
      organizationId: null,
      diasTolerancia: tolerancia,
      diasAteCancelamento: cancelamento,
      reativacao: 'MANUAL',
      definidaPorUserId: 'usr_f',
      definidaPorNome: 'Caio',
      definidaEm: T0.toISOString(),
    };
  }

  /** "Dias 1 a 10", "Dia 7" ou "Dia 90 em diante" → o intervalo que a faixa cobre. */
  function intervalo(dias: string): { de: number; ate: number } {
    const emDiante = /^Dia (\d+) em diante$/.exec(dias);
    if (emDiante) return { de: Number(emDiante[1]), ate: Number.POSITIVE_INFINITY };
    const faixa = /^Dias (\d+) a (\d+)$/.exec(dias);
    if (faixa) return { de: Number(faixa[1]), ate: Number(faixa[2]) };
    const unico = /^Dia (\d+)$/.exec(dias);
    if (unico) return { de: Number(unico[1]), ate: Number(unico[1]) };
    throw new Error(`Rótulo de faixa fora do formato: "${dias}"`);
  }

  it('a régua desenhada diz o mesmo que acaoDevida, dia a dia', () => {
    // A tela afirma uma regra; o serviço a executa. Divergir entre as duas é o
    // defeito que este teste existe para pegar — a tela diria à equipe que a
    // empresa é suspensa num dia em que ela não é.
    for (const tolerancia of [0, 1, 2, 5, 30, 364]) {
      for (const cancelamento of [tolerancia, tolerancia + 1, tolerancia + 2, tolerancia + 60]) {
        const politica = politicaDe(tolerancia, cancelamento);
        const faixas = faixasDaPolitica(politica);

        for (let atraso = 1; atraso <= cancelamento + 3; atraso += 1) {
          const daFaixa = faixas.find((f) => {
            const { de, ate } = intervalo(f.dias);
            return atraso >= de && atraso <= ate;
          });
          const devida = acaoDevida(vencidaHa(atraso), politica, HOJE);
          assert.equal(
            daFaixa?.acao,
            devida.acao,
            `tolerância ${tolerancia}, cancelamento ${cancelamento}, atraso ${atraso}`,
          );
        }
      }
    }
  });

  it('não desenha faixa vazia quando tolerância e cancelamento são iguais', () => {
    assert.deepEqual(
      faixasDaPolitica(politicaDe(5, 5)).map((f) => f.acao),
      ['AVISAR', 'CANCELAR'],
    );
  });

  it('com tudo zerado, só o cancelamento existe, e a partir do dia 1', () => {
    const faixas = faixasDaPolitica(politicaDe(0, 0));
    assert.deepEqual(
      faixas.map((f) => f.acao),
      ['CANCELAR'],
    );
    assert.equal(faixas[0]?.dias, 'Dia 1 em diante');
  });
});

// ---------------------------------------------------------------------------
// Desligar pela tela, e a escrita que não acontece
// ---------------------------------------------------------------------------

describe('desligamento pelo formulário', () => {
  const completa = entrada({
    diasTolerancia: '5',
    diasAteCancelamento: '30',
    reativacao: 'AUTOMATICA',
  });

  function formulario(campos: Record<string, string>): FormData {
    const dados = new FormData();
    for (const [nome, valor] of Object.entries(campos)) dados.set(nome, valor);
    return dados;
  }

  it('o botão de desligar vence o rádio marcado', () => {
    // Rádio marcado não se desmarca, então o formulário envia a reativação de
    // volta mesmo quando a pessoa quer desligar. Sem o botão, isto virava
    // "preencha os três campos" — e a política não tinha mais como sair.
    const semBotao = entradaDaPolitica(
      formulario({
        [CAMPO_POLITICA.alvo]: ALVO_PADRAO_FLEX,
        [CAMPO_POLITICA.diasTolerancia]: '',
        [CAMPO_POLITICA.diasAteCancelamento]: '',
        [CAMPO_POLITICA.reativacao]: 'AUTOMATICA',
      }),
    );
    assert.equal(semBotao.reativacao, 'AUTOMATICA');
    assert.ok(!validarPolitica(semBotao).ok, 'sem o botão, o envio seria recusado');

    const comBotao = entradaDaPolitica(
      formulario({
        [CAMPO_POLITICA.alvo]: ALVO_PADRAO_FLEX,
        [CAMPO_POLITICA.diasTolerancia]: '5',
        [CAMPO_POLITICA.diasAteCancelamento]: '30',
        [CAMPO_POLITICA.reativacao]: 'AUTOMATICA',
        [CAMPO_POLITICA.desligar]: '1',
      }),
    );
    assert.deepEqual(
      { t: comBotao.diasTolerancia, c: comBotao.diasAteCancelamento, r: comBotao.reativacao },
      { t: '', c: '', r: '' },
    );
    assert.equal(comBotao.organizacao, null);
  });

  it('desligar pelo botão esvazia a política de verdade', () => {
    assert.ok(gravarPolitica(c.db, c.ctxFlex, completa, ESCRITA).ok);

    const dados = formulario({
      [CAMPO_POLITICA.alvo]: ALVO_PADRAO_FLEX,
      [CAMPO_POLITICA.diasTolerancia]: '5',
      [CAMPO_POLITICA.diasAteCancelamento]: '30',
      [CAMPO_POLITICA.reativacao]: 'AUTOMATICA',
      [CAMPO_POLITICA.desligar]: '1',
    });

    const r = gravarPolitica(c.db, c.ctxFlex, entradaDaPolitica(dados), ESCRITA);
    assert.ok(r.ok);
    assert.equal(r.limpada, true);
    assert.equal(politicaEstaDefinida(politicaPadraoDaFlex(c.db, c.ctxFlex)), false);
  });

  it('o botão de desligar respeita a empresa escolhida', () => {
    const dados = formulario({
      [CAMPO_POLITICA.alvo]: c.orgA,
      [CAMPO_POLITICA.desligar]: '1',
    });
    assert.equal(entradaDaPolitica(dados).organizacao, c.orgA);
  });

  it('linha de empresa com alvo corrompido não passa por padrão da Flex', () => {
    // O filtro por empresa está no WHERE das duas leituras, e não apoiado no
    // `CHECK` de `alvo`. Sem ele, uma linha de empresa com alvo trocado seria
    // lida como o padrão da Flex — e os números de uma empresa virariam a régua
    // de todas as outras, além de "valor anterior" na trilha do padrão.
    assert.ok(
      gravarPolitica(
        c.db,
        c.ctxFlex,
        entrada({
          organizacao: c.orgA,
          diasTolerancia: '7',
          diasAteCancelamento: '60',
          reativacao: 'MANUAL',
        }),
        ESCRITA,
      ).ok,
    );

    // A linha padrão sai da frente (o índice único é por alvo) e a de Alfa
    // assume o alvo dela, mantendo `organization_id = org_a`.
    c.db.run("DELETE FROM politicas_inadimplencia WHERE alvo = 'PADRAO_FLEX'");
    c.db.run('PRAGMA ignore_check_constraints = ON');
    c.db.run("UPDATE politicas_inadimplencia SET alvo = 'PADRAO_FLEX' WHERE organization_id = ?", [
      c.orgA,
    ]);
    c.db.run('PRAGMA ignore_check_constraints = OFF');

    const padrao = politicaPadraoDaFlex(c.db, c.ctxFlex);
    assert.equal(padrao.diasTolerancia, null, 'a política de Alfa virou o padrão da Flex');
    assert.equal(politicaEstaDefinida(padrao), false);

    // E gravar o padrão não escreve em cima da linha de Alfa: ou o índice
    // único recusa, ou a conferência de linhas alteradas recusa. O que não
    // acontece é a gravação devolver sucesso sem ter escrito.
    assert.throws(
      () =>
        gravarPolitica(
          c.db,
          c.ctxFlex,
          entrada({
            diasTolerancia: '1',
            diasAteCancelamento: '2',
            reativacao: 'MANUAL',
          }),
          ESCRITA,
        ),
      /alterou 0 linha|UNIQUE constraint/,
    );
    assert.equal(politicaDaOrganizacao(c.db, c.ctxFlex, c.orgA)?.diasTolerancia, 7);
  });
});
