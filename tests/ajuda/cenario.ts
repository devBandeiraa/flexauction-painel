/**
 * Cenário comum dos testes: duas organizações distintas (Alfa e Beta), um
 * usuário cliente em cada e um usuário da Flex. É a massa mínima do teste de
 * isolamento entre empresas.
 */
import { bancoMigrado } from './banco.ts';
import type { Banco } from '../../lib/db/driver.ts';
import { criarSessao } from '../../lib/auth/sessao.ts';
import { contextoDaSessao, type Contexto } from '../../lib/tenant/contexto.ts';

export const T0 = new Date('2026-11-25T12:00:00.000Z');

export type Cenario = {
  db: Banco;
  orgA: string;
  orgB: string;
  ctxClienteA: Contexto;
  ctxClienteB: Contexto;
  ctxFlex: Contexto;
  ctxSemVinculo: Contexto;
};

export function cenarioDuasEmpresas(): Cenario {
  const db = bancoMigrado();
  const agora = T0.toISOString();

  db.run(
    `INSERT INTO organizations (id, razao_social, cnpj, criado_em, atualizado_em) VALUES
       ('org_a', 'Alfa Leilões Ltda', '11111111000191', ?, ?),
       ('org_b', 'Beta Leilões Ltda', '22222222000192', ?, ?)`,
    [agora, agora, agora, agora],
  );

  db.run(
    `INSERT INTO users (id, escopo, nome, email, senha_hash, criado_em, atualizado_em) VALUES
       ('usr_a', 'CLIENTE', 'Ana (Alfa)',  'ana@alfa.test',   'h', ?, ?),
       ('usr_b', 'CLIENTE', 'Bia (Beta)',  'bia@beta.test',   'h', ?, ?),
       ('usr_f', 'FLEX',    'Caio (Flex)', 'caio@flex.test',  'h', ?, ?),
       ('usr_s', 'CLIENTE', 'Sem vínculo', 'sem@alfa.test',   'h', ?, ?)`,
    [agora, agora, agora, agora, agora, agora, agora, agora],
  );

  db.run(
    `INSERT INTO memberships (id, user_id, organization_id, role_id, principal, criado_em, atualizado_em) VALUES
       ('mem_a', 'usr_a', 'org_a', 'rol_cli_admin', 1, ?, ?),
       ('mem_b', 'usr_b', 'org_b', 'rol_cli_admin', 1, ?, ?),
       ('mem_f', 'usr_f', NULL,    'rol_admin_master', 1, ?, ?)`,
    [agora, agora, agora, agora, agora, agora],
  );

  const ctx = (userId: string, escopo: 'FLEX' | 'CLIENTE', orgId: string | null) => {
    const { sessao } = criarSessao(
      db,
      { userId, escopo, organizationId: orgId },
      T0,
    );
    return contextoDaSessao(db, sessao);
  };

  return {
    db,
    orgA: 'org_a',
    orgB: 'org_b',
    ctxClienteA: ctx('usr_a', 'CLIENTE', 'org_a'),
    ctxClienteB: ctx('usr_b', 'CLIENTE', 'org_b'),
    ctxFlex: ctx('usr_f', 'FLEX', null),
    ctxSemVinculo: ctx('usr_s', 'CLIENTE', 'org_a'),
  };
}
