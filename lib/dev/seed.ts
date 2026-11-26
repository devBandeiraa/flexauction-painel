/**
 * Massa mínima de desenvolvimento (tarefa 1.23).
 *
 * Três contas: um administrador master da Flex e **duas organizações
 * distintas** com um administrador cada. Duas, e não uma, porque é esta massa
 * que o teste de isolamento entre empresas usa: sem uma segunda empresa de
 * verdade não há como provar que a primeira não a vê.
 *
 * Regras que o seed respeita:
 *
 *  * **recusa rodar em produção.** Dado de exemplo em base real é incidente;
 *  * **nenhuma senha no código.** A senha vem de `SEED_SENHA`; sem a variável,
 *    o seed sorteia uma e a imprime uma única vez, para quem rodou copiar;
 *  * **idempotente.** Ids fixos e inserção só do que falta. Rodar de novo não
 *    duplica nem sobrescreve o que já existe;
 *  * **nenhuma organização nasce ATIVA.** Cadastro não é contratação (seção 2):
 *    Alfa fica `EM_IMPLANTACAO` e Beta fica `PROSPECT`. Nenhuma das duas recebe
 *    acesso ao sistema de leilões, que depende de aprovação, contrato e
 *    provisionamento;
 *  * **o MFA do admin master fica pendente de inscrição**, como manda o papel:
 *    o seed não fabrica segredo de MFA, quem entra se inscreve na primeira
 *    sessão.
 */
import { randomBytes } from 'node:crypto';
import { gerarHashSenha } from '../auth/password.ts';
import { emProducao } from '../config/ambiente.ts';
import type { Banco } from '../db/driver.ts';

export const ORG_ALFA = 'org_seed_alfa';
export const ORG_BETA = 'org_seed_beta';

export const USUARIO_FLEX = 'usr_seed_flex';
export const USUARIO_ALFA = 'usr_seed_alfa';
export const USUARIO_BETA = 'usr_seed_beta';

export const EMAIL_FLEX = 'admin@flexauction.test';
export const EMAIL_ALFA = 'admin@alfa-leiloes.test';
export const EMAIL_BETA = 'admin@beta-leiloes.test';

export type ContaSemeada = {
  id: string;
  email: string;
  nome: string;
  area: 'PAINEL' | 'CENTRAL';
  papel: string;
  organizacao: string | null;
};

export type ResultadoSeed = {
  /** Senha das três contas. Sorteada quando `SEED_SENHA` não está definida. */
  senha: string;
  senhaSorteada: boolean;
  contas: ContaSemeada[];
  /** O que já existia e foi mantido como estava. */
  mantidos: string[];
};

/** Senha de desenvolvimento: da variável de ambiente ou sorteada na hora. */
function senhaDoSeed(): { senha: string; sorteada: boolean } {
  const configurada = process.env.SEED_SENHA;
  if (configurada !== undefined && configurada !== '') {
    return { senha: configurada, sorteada: false };
  }
  // Sorteada: nenhuma senha de exemplo fica escrita no repositório.
  return { senha: `Dev-${randomBytes(9).toString('base64url')}`, sorteada: true };
}

export function semear(db: Banco, agora: Date = new Date()): ResultadoSeed {
  if (emProducao()) {
    throw new Error(
      'O seed de desenvolvimento não roda em produção. Massa de exemplo em base real é incidente.',
    );
  }

  const { senha, sorteada } = senhaDoSeed();
  const hash = gerarHashSenha(senha);
  const ts = agora.toISOString();
  const mantidos: string[] = [];

  const existe = (tabela: 'organizations' | 'users' | 'memberships', id: string): boolean =>
    db.one(`SELECT 1 AS presente FROM ${tabela} WHERE id = ?`, [id]) !== null;

  const organizacao = (
    id: string,
    razao: string,
    fantasia: string,
    cnpj: string,
    status: 'PROSPECT' | 'EM_IMPLANTACAO',
  ): void => {
    if (existe('organizations', id)) {
      mantidos.push(`organização ${razao}`);
      return;
    }
    // Toda organização nasce PROSPECT — o gatilho de `012` recusa outra coisa,
    // e é o mesmo motivo de sempre: cadastro não é contratação.
    db.run(
      `INSERT INTO organizations
         (id, razao_social, nome_fantasia, cnpj, status, status_em, criado_em, atualizado_em)
       VALUES (?, ?, ?, ?, 'PROSPECT', ?, ?, ?)`,
      [id, razao, fantasia, cnpj, ts, ts, ts],
    );

    // Quem é para ficar em implantação chega lá pelo caminho que deixa rastro:
    // linha de histórico e só então o estado novo. O seed fazia o atalho do
    // INSERT direto, e a ficha da tarefa 3.9 mostraria "em implantação" com
    // histórico vazio e sem data — achado 7 da revisão da tarefa 3.8.
    if (status !== 'PROSPECT') {
      // Um segundo depois da criação, e não no mesmo instante: o gatilho de
      // `012` exige que o tempo do estado ande para frente, que é justamente o
      // que fecha o reuso de linha antiga de histórico.
      const depois = new Date(agora.getTime() + 1000).toISOString();
      db.run(
        `INSERT INTO organization_status_transicoes
           (id, organization_id, de, para, nota_interna, ator_nome, origem_area, ocorrido_em, criado_em)
         VALUES (?, ?, 'PROSPECT', ?, 'Massa de desenvolvimento (seed).', 'seed', 'SISTEMA', ?, ?)`,
        [`ost_seed_${id}`, id, status, depois, depois],
      );
      db.run('UPDATE organizations SET status = ?, status_em = ?, atualizado_em = ? WHERE id = ?', [
        status,
        depois,
        depois,
        id,
      ]);
    }
  };

  const usuario = (
    id: string,
    escopo: 'FLEX' | 'CLIENTE',
    nome: string,
    email: string,
    cargo: string,
    papelChave: string,
    organizationId: string | null,
  ): void => {
    if (existe('users', id)) {
      mantidos.push(`usuário ${email}`);
      return;
    }
    const papel = db.one<{ id: string }>('SELECT id FROM roles WHERE chave = ?', [papelChave]);
    if (!papel) throw new Error(`Papel inexistente no banco: ${papelChave}. Rode as migrações.`);

    db.run(
      `INSERT INTO users
         (id, escopo, nome, email, senha_hash, cargo, email_confirmado_em, criado_em, atualizado_em)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [id, escopo, nome, email, hash, cargo, ts, ts, ts],
    );
    db.run(
      `INSERT INTO memberships
         (id, user_id, organization_id, role_id, principal, criado_em, atualizado_em)
       VALUES (?, ?, ?, ?, 1, ?, ?)`,
      [id.replace('usr_', 'mem_'), id, organizationId, papel.id, ts, ts],
    );
  };

  db.transacao(() => {
    organizacao(
      ORG_ALFA,
      'Alfa Leilões Ltda',
      'Alfa Leilões',
      '11222333000181',
      'EM_IMPLANTACAO',
    );
    organizacao(ORG_BETA, 'Beta Leilões S.A.', 'Beta Leilões', '44555666000172', 'PROSPECT');

    usuario(
      USUARIO_FLEX,
      'FLEX',
      'Administradora master (seed)',
      EMAIL_FLEX,
      'Administração',
      'ADMIN_MASTER',
      null,
    );
    usuario(
      USUARIO_ALFA,
      'CLIENTE',
      'Administrador da Alfa (seed)',
      EMAIL_ALFA,
      'Diretoria',
      'CLIENTE_ADMIN',
      ORG_ALFA,
    );
    usuario(
      USUARIO_BETA,
      'CLIENTE',
      'Administrador da Beta (seed)',
      EMAIL_BETA,
      'Diretoria',
      'CLIENTE_ADMIN',
      ORG_BETA,
    );
  });

  return {
    senha,
    senhaSorteada: sorteada,
    mantidos,
    contas: [
      {
        id: USUARIO_FLEX,
        email: EMAIL_FLEX,
        nome: 'Administradora master (seed)',
        area: 'PAINEL',
        papel: 'ADMIN_MASTER',
        organizacao: null,
      },
      {
        id: USUARIO_ALFA,
        email: EMAIL_ALFA,
        nome: 'Administrador da Alfa (seed)',
        area: 'CENTRAL',
        papel: 'CLIENTE_ADMIN',
        organizacao: ORG_ALFA,
      },
      {
        id: USUARIO_BETA,
        email: EMAIL_BETA,
        nome: 'Administrador da Beta (seed)',
        area: 'CENTRAL',
        papel: 'CLIENTE_ADMIN',
        organizacao: ORG_BETA,
      },
    ],
  };
}
