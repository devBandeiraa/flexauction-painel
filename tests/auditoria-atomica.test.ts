/**
 * Alteração e trilha são atômicas (tarefa 3.23, seção 8).
 *
 * A seção 8 pede que **toda alteração relevante** fique registrada com autor,
 * data, origem, valor anterior e valor novo. Até esta tarefa o projeto gravava
 * a alteração, confirmava a transação e **depois** chamava a trilha: uma falha
 * entre as duas — disco cheio, processo derrubado, erro na própria gravação do
 * evento — deixava o dado mudado e a trilha muda. O par escrita+trilha agora
 * acontece dentro de uma `db.transacao` só.
 *
 * O teste pergunta isso do único jeito honesto: faz a gravação da trilha
 * falhar de verdade (`bancoComTrilhaQuebrada`) e olha a tabela alterada depois.
 * Se a alteração sobreviveu à falha da trilha, a invariante está quebrada.
 *
 * Três casos, escolhidos por **forma** e não por área, porque o defeito era de
 * padrão: alteração de coluna (mover de etapa), inserção de linha nova
 * (registrar interação) e revogação em `lib/auth`, que era o grupo com mais
 * escritas soltas. Cada um foi conferido por mutação: desfazer a correção da
 * função faz o teste dela falhar. Função nova que altere dado e grave trilha
 * ganha um caso aqui quando a forma dela não estiver coberta.
 */
import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { cenarioDuasEmpresas, T0 } from './ajuda/cenario.ts';
import { bancoComTrilhaQuebrada, TrilhaQuebradaError } from './ajuda/trilha.ts';
import type { Banco } from '../lib/db/driver.ts';
import { ATOR_SISTEMA, ORIGEM_SISTEMA } from '../lib/auditoria.ts';
import { moverEtapa } from '../lib/crm/funil.ts';
import { registrarInteracao } from '../lib/crm/interacoes.ts';
import { encerrarSessao } from '../lib/auth/login.ts';
import type { Sessao } from '../lib/auth/sessao.ts';

const AGORA = T0.toISOString();
const CTX_TRILHA = { ator: ATOR_SISTEMA, origem: ORIGEM_SISTEMA, agora: T0 };

function inserirLead(db: Banco, id: string, orgId: string): string {
  db.run(
    `INSERT INTO organizations (id, razao_social, cnpj, criado_em, atualizado_em)
     SELECT ?, ?, ?, ?, ?
      WHERE NOT EXISTS (SELECT 1 FROM organizations WHERE id = ?)`,
    [orgId, `Empresa ${orgId}`, `3000000000000${id.length}`, AGORA, AGORA, orgId],
  );
  db.run(
    `INSERT INTO leads
       (id, organization_id, protocolo, status, status_em, enviado_em,
        razao_social, cnpj, criado_em, atualizado_em)
     VALUES (?, ?, ?, 'ENVIADO', ?, ?, ?, ?, ?, ?)`,
    [id, orgId, `FX-${id}`, AGORA, AGORA, `Empresa ${id}`, `4000000000000${id.length}`, AGORA, AGORA],
  );
  return id;
}

describe('trilha que falha desfaz a alteração que ela descreve', () => {
  test('mover de etapa: lead fica na etapa antiga', () => {
    const { db, ctxFlex } = cenarioDuasEmpresas();
    inserirLead(db, 'lead_etapa', 'org_etapa');

    assert.throws(
      () =>
        moverEtapa(
          bancoComTrilhaQuebrada(db),
          ctxFlex,
          { leadId: 'lead_etapa', organizacao: 'org_etapa', para: 'EM_ANALISE' },
          CTX_TRILHA,
        ),
      TrilhaQuebradaError,
    );

    const lead = db.one<{ status: string }>('SELECT status FROM leads WHERE id = ?', ['lead_etapa']);
    assert.equal(lead?.status, 'ENVIADO', 'a etapa mudou apesar de a trilha ter falhado');
  });

  test('registrar interação: nenhuma interação fica no banco', () => {
    const { db, ctxFlex } = cenarioDuasEmpresas();
    inserirLead(db, 'lead_inter', 'org_inter');

    assert.throws(
      () =>
        registrarInteracao(
          bancoComTrilhaQuebrada(db),
          ctxFlex,
          {
            leadId: 'lead_inter',
            organizacao: 'org_inter',
            tipo: 'NOTA',
            assunto: 'Conversa que não deve sobreviver sem trilha',
          },
          CTX_TRILHA,
        ),
      TrilhaQuebradaError,
    );

    const n = db.one<{ n: number }>(
      'SELECT COUNT(*) AS n FROM lead_interacoes WHERE lead_id = ?',
      ['lead_inter'],
    );
    assert.equal(n?.n, 0, 'a interação ficou gravada sem trilha');
  });

  test('encerrar sessão: a sessão continua válida', () => {
    const { db, ctxFlex } = cenarioDuasEmpresas();
    const sessaoAberta = db.one<Sessao>('SELECT * FROM sessions WHERE id = ?', [ctxFlex.sessaoId]);
    assert.ok(sessaoAberta);

    assert.throws(
      () => encerrarSessao(bancoComTrilhaQuebrada(db), sessaoAberta, T0),
      TrilhaQuebradaError,
    );

    const sessao = db.one<{ revogada_em: string | null }>(
      'SELECT revogada_em FROM sessions WHERE id = ?',
      [ctxFlex.sessaoId],
    );
    assert.equal(sessao?.revogada_em, null, 'a sessão foi revogada sem deixar trilha');
  });
});

describe('o apoio do teste não mente', () => {
  test('o banco quebrado só derruba a escrita da trilha', () => {
    const { db, ctxFlex } = cenarioDuasEmpresas();
    const quebrado = bancoComTrilhaQuebrada(db);
    void ctxFlex;

    // Leitura passa, escrita comum passa, escrita da trilha cai. Sem isto, um
    // teste acima poderia passar porque *nada* funciona no banco quebrado.
    assert.equal(quebrado.one<{ n: number }>('SELECT 1 AS n')?.n, 1);
    quebrado.run(
      `INSERT INTO organizations (id, razao_social, criado_em, atualizado_em)
       VALUES ('org_prova', 'Prova', ?, ?)`,
      [AGORA, AGORA],
    );
    assert.ok(db.one('SELECT id FROM organizations WHERE id = ?', ['org_prova']));
    assert.throws(() => quebrado.run('INSERT INTO audit_log (id) VALUES (?)', ['x']), TrilhaQuebradaError);
  });
});
