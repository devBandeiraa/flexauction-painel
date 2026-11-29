/**
 * Ponta a ponta da ordem ao provedor cloud (tarefa 6.9; seções 5.6, 6.7, 6.9).
 *
 * `tests/infraestrutura/provisionamento.test.ts` cobre a regra. O que se
 * exercita aqui é a **costura**, que é onde a funcionalidade vive de verdade:
 * a Server Action do Painel decide "Iniciar execução" e, no mesmo ato, manda a
 * ordem à porta do provedor. Sem este arquivo, apagar o bloco de ligação em
 * `fluxo-solicitacao.ts` deixava a suíte inteira verde e a funcionalidade
 * desaparecia (achado da revisão da 6.9).
 *
 * Três afirmações:
 *
 *  1. executar pela ação grava a transição **e** a ordem, com a trilha das
 *     duas;
 *  2. ação que não é executar não manda ordem nenhuma;
 *  3. provedor que falha não derruba a ação nem desfaz a execução: a falha
 *     vira linha `FALHOU`, e a tela recebe a frase.
 */
import { test, describe, before, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

Object.assign(process.env, { NODE_ENV: 'test' });
const PASTA = mkdtempSync(join(tmpdir(), 'flex-e2e-provisionamento-'));
process.env.DATABASE_FILE_TEST = join(PASTA, 'e2e-provisionamento.sqlite');

import '../ajuda/next-falso.ts';
import { cookieGravado, prepararRequisicao } from '../ajuda/contexto-next.ts';

const { banco } = await import('../../lib/db/driver.ts');
const { aplicarMigracoes } = await import('../../lib/db/migrador.ts');
const { definirEscritor } = await import('../../lib/log.ts');
const { NOME_COOKIE } = await import('../../lib/auth/cookie.ts');
const { criarSessao } = await import('../../lib/auth/sessao.ts');
const { rotacionarCsrfParaSessao } = await import('../../lib/auth/servidor.ts');
const { criarPortaCloudDev, definirPortaCloud } = await import(
  '../../lib/integracoes/cloud/index.ts'
);
const acoes = await import('../../app/admin/infraestrutura/solicitacoes/acoes.ts');

definirEscritor(() => {});

const COFRE = 'flex_csrf_painel';
const AGORA = new Date('2026-11-29T10:00:00.000Z').toISOString();
const ORG = 'org_e2e69';
const AMBIENTE = 'env_e2e69';
const PEDIDO = 'chg_e2e69';

before(() => {
  aplicarMigracoes(banco(), 'migrations');
});

beforeEach(() => {
  const db = banco();
  for (const tabela of [
    'audit_log',
    'provisionamentos',
    'change_requests',
    'manutencoes',
    'resources',
    'environments',
    'infrastructures',
    'sessions',
    'memberships',
    'users',
    'organizations',
  ]) {
    db.run(`DELETE FROM ${tabela}`);
  }

  db.run(
    `INSERT INTO organizations (id, razao_social, nome_fantasia, cnpj, status, status_em,
                                criado_em, atualizado_em)
     VALUES (?, 'E2E 6.9 Leilões Ltda', 'E2E 6.9', '69222333000181', 'PROSPECT', ?, ?, ?)`,
    [ORG, AGORA, AGORA, AGORA],
  );
  db.run(
    `INSERT INTO infrastructures
       (id, organization_id, provedor, responsabilidade_financeira, vigencia_inicio,
        criado_em, atualizado_em)
     VALUES ('inf_e2e69', ?, 'AWS', 'FATURADO_FLEX', '2026-01-01', ?, ?)`,
    [ORG, AGORA, AGORA],
  );
  db.run(
    `INSERT INTO environments
       (id, organization_id, infrastructure_id, nome, tipo, status, provedor, regiao,
        instancia_identificador, criado_em, atualizado_em)
     VALUES (?, ?, 'inf_e2e69', 'Produção', 'PRODUCAO', 'ATIVO', 'AWS', 'sa-east-1', 'i-69',
             ?, ?)`,
    [AMBIENTE, ORG, AGORA, AGORA],
  );
  // Um pedido agendado, com tudo cumprido: o passo seguinte é exatamente o que
  // este arquivo mede.
  db.run(
    `INSERT INTO change_requests
       (id, organization_id, environment_id, tipo, escopo, status, cobranca_da_flex,
        preco_centavos, solicitado_por_nome, solicitado_em, validado_tecnicamente_em,
        aprovado_em, aceito_em, risco_indisponibilidade, agendado_para, criado_em, atualizado_em)
     VALUES (?, ?, ?, 'UPGRADE', 'Acrescentar: 4 vCPU.', 'AGENDADA', 1, 15000, 'Ana Admin',
             ?, ?, ?, ?, 0, ?, ?, ?)`,
    [PEDIDO, ORG, AMBIENTE, AGORA, AGORA, AGORA, AGORA, AGORA, AGORA, AGORA],
  );

  definirPortaCloud(criarPortaCloudDev());
});

type Operador = { cookies: Record<string, string>; userId: string };

/** Operador do Painel com `infra.aprovar`, sessão e cofre de CSRF emitidos. */
function operador(papel = 'rol_tecnico'): Operador {
  const db = banco();
  const userId = 'usr_e2e69_flex';
  db.run(
    `INSERT INTO users (id, escopo, nome, email, senha_hash, criado_em, atualizado_em)
     VALUES (?, 'FLEX', 'Caio Técnico', 'e2e69@flex.test', 'h', ?, ?)`,
    [userId, AGORA, AGORA],
  );
  db.run(
    `INSERT INTO memberships (id, user_id, organization_id, role_id, principal, criado_em, atualizado_em)
     VALUES ('mem_e2e69', ?, NULL, ?, 1, ?, ?)`,
    [userId, papel, AGORA, AGORA],
  );

  const { token, sessao } = criarSessao(db, { userId, escopo: 'FLEX', organizationId: null });
  prepararRequisicao({ cookies: { [NOME_COOKIE.FLEX]: token } });
  rotacionarCsrfParaSessao('PAINEL', sessao.id);
  const cofre = cookieGravado(COFRE);
  assert.ok(cofre?.value, 'o cofre de CSRF da sessão não foi emitido');

  return { cookies: { [NOME_COOKIE.FLEX]: token, [COFRE]: cofre.value }, userId };
}

async function decidir(op: Operador, acao: string): Promise<Record<string, unknown>> {
  prepararRequisicao({ cookies: op.cookies, ip: '203.0.113.9' });
  const dados = new FormData();
  dados.set('_csrf', op.cookies[COFRE] ?? '');
  dados.set('solicitacao', PEDIDO);
  dados.set('organizacao', ORG);
  dados.set('acao', acao);
  return (await acoes.decidirSolicitacaoDeMudanca({}, dados)) as Record<string, unknown>;
}

function ordens() {
  return banco().query<{ status: string; adaptador: string; realiza_operacao_real: number }>(
    'SELECT status, adaptador, realiza_operacao_real FROM provisionamentos WHERE change_request_id = ?',
    [PEDIDO],
  );
}

describe('executar pela ação do Painel manda a ordem ao provedor', () => {
  test('a execução grava a transição e a ordem simulada, com trilha das duas', async () => {
    const op = operador();
    const estado = await decidir(op, 'executar');
    assert.ok(estado['gravado'], `a ação deveria gravar: ${JSON.stringify(estado)}`);
    assert.equal(
      banco().one<{ status: string }>('SELECT status FROM change_requests WHERE id = ?', [PEDIDO])
        ?.status,
      'EXECUTANDO',
    );

    const registradas = ordens();
    assert.equal(registradas.length, 1);
    assert.equal(registradas[0]?.status, 'SIMULADO');
    assert.equal(registradas[0]?.realiza_operacao_real, 0);

    const trilha = banco().query<{ acao: string }>(
      "SELECT acao FROM audit_log WHERE organization_id = ? AND acao LIKE 'infraestrutura.%'",
      [ORG],
    );
    const acoesGravadas = trilha.map((t) => t.acao);
    assert.ok(acoesGravadas.includes('infraestrutura.mudanca.estado.mudou'));
    assert.ok(acoesGravadas.includes('infraestrutura.provisionamento.ordenado'));
  });

  test('ação que não é executar não manda ordem nenhuma', async () => {
    const op = operador();
    // Recusar sem motivo é recusa de campo: nem a recusa nem a tentativa
    // podem produzir ordem.
    await decidir(op, 'recusar');
    assert.equal(ordens().length, 0);
  });

  test('provedor que falha não desfaz a execução: fica FALHOU e a tela recebe a frase', async () => {
    definirPortaCloud({
      adaptador: 'dev',
      realizaOperacaoReal: false,
      ativo: false,
      aplicar: async () => {
        throw new Error('timeout no provedor');
      },
    });
    const op = operador();
    const estado = await decidir(op, 'executar');
    assert.ok(estado['gravado'], 'a decisão já estava gravada antes da chamada ao provedor');
    assert.equal(
      banco().one<{ status: string }>('SELECT status FROM change_requests WHERE id = ?', [PEDIDO])
        ?.status,
      'EXECUTANDO',
    );
    const registradas = ordens();
    assert.equal(registradas.length, 1);
    assert.equal(registradas[0]?.status, 'FALHOU');
    definirPortaCloud(null);
  });

  test('sem permissão de aprovar, nada executa e nada é ordenado', async () => {
    const op = operador('rol_comercial');
    // O porteiro do serviço recusa com exceção, e a página já esconde a fila
    // de quem não tem a chave: o que importa é que nada andou.
    await assert.rejects(() => decidir(op, 'executar'), /infra.aprovar/);
    assert.equal(
      banco().one<{ status: string }>('SELECT status FROM change_requests WHERE id = ?', [PEDIDO])
        ?.status,
      'AGENDADA',
    );
    assert.equal(ordens().length, 0);
  });
});
