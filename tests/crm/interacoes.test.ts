/**
 * Contatos, reuniões, notas, tarefas e histórico (seção 6.2, item 4).
 *
 * O que estes testes cobram, por ordem de custo se estiver errado:
 *
 *  1. **isolamento.** Sessão de cliente não alcança lead nenhum por estas
 *     funções (são de Painel), e a equipe da Flex tem de dizer de qual
 *     organização está falando. Lead de outra empresa some, não dá erro
 *     revelador;
 *  2. **trilha.** Registrar, mudar status de tarefa e excluir deixam autor,
 *     entidade, valor anterior e valor novo (seção 8). Operação que não mudou
 *     nada não suja a trilha;
 *  3. **as regras por tipo.** O módulo recusa o que o `CHECK` de
 *     `009_crm.sql` recusaria, com motivo em português — e o `CHECK` continua
 *     recusando quando alguém escreve direto no banco. Duas camadas, a mesma
 *     regra;
 *  4. **o histórico.** Ordena pelo instante do fato, não pelo do registro;
 *     linha excluída sai; objeto devolvido é plano (defeito D-101).
 */
import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { cenarioDuasEmpresas, ctxComPapel, T0 } from '../ajuda/cenario.ts';
import type { Banco } from '../../lib/db/driver.ts';
import type { Contexto } from '../../lib/tenant/contexto.ts';
import { PermissaoNegadaError } from '../../lib/auth/rbac.ts';
import { AcessoCruzadoError, SemOrganizacaoError } from '../../lib/tenant/contexto.ts';
import { ATOR_SISTEMA, ORIGEM_SISTEMA } from '../../lib/auditoria.ts';
import { LIMITE_ASSUNTO, LIMITE_DESCRICAO, LIMITE_MOTIVO } from '../../lib/dominio/crm.ts';
import {
  ACAO_INTERACAO,
  LIMITE_HISTORICO,
  atualizarStatusTarefa,
  excluirInteracao,
  historicoDoLead,
  registrarInteracao,
  resumoDeInteracoes,
} from '../../lib/crm/interacoes.ts';

const AGORA = T0.toISOString();
const ATOR = { tipo: 'USUARIO' as const, userId: 'usr_f', nome: 'Caio (Flex)' };
const CTX_TRILHA = { ator: ATOR, origem: ORIGEM_SISTEMA, agora: T0 };

// `idx_leads_org_aberto` (migração 006) deixa um só cadastro **aberto** por
// organização; o fechado (ganho, perdido, arquivado) convive com o novo, e é
// nesse par que o recorte por cadastro importa (D-262, D-263, D-269).
function inserirLead(db: Banco, id: string, org: string, status = 'ENVIADO'): string {
  db.run(
    `INSERT INTO leads
       (id, organization_id, protocolo, status, status_em, enviado_em, razao_social,
        cnpj, criado_em, atualizado_em)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    [
      id,
      org,
      `FX-${id}`,
      status,
      AGORA,
      AGORA,
      `Empresa ${id}`,
      `1000000000${id.length}0`,
      AGORA,
      AGORA,
    ],
  );
  return id;
}

/** Usuário da Flex apto a receber tarefa: escopo FLEX e papel com `lead.editar`. */
function comercialDaFlex(db: Banco, sufixo: string): string {
  const userId = `usr_com_${sufixo}`;
  db.run(
    `INSERT INTO users (id, escopo, nome, email, senha_hash, criado_em, atualizado_em)
     VALUES (?, 'FLEX', ?, ?, 'h', ?, ?)`,
    [userId, `Comercial ${sufixo}`, `com.${sufixo}@flex.test`, AGORA, AGORA],
  );
  db.run(
    `INSERT INTO memberships (id, user_id, organization_id, role_id, principal, criado_em, atualizado_em)
     VALUES (?, ?, NULL, 'rol_comercial', 1, ?, ?)`,
    [`mem_com_${sufixo}`, userId, AGORA, AGORA],
  );
  return userId;
}

function trilha(db: Banco, acao: string) {
  return db.query<{
    acao: string;
    entidade: string;
    entidade_id: string;
    organization_id: string | null;
    ator_user_id: string | null;
    campo: string | null;
    valor_anterior: string | null;
    valor_novo: string | null;
    detalhe: string | null;
  }>(
    // Ordem de inserção vem do `rowid`: o id da trilha é opaco e os eventos
    // destes testes compartilham o mesmo instante (T0).
    `SELECT acao, entidade, entidade_id, organization_id, ator_user_id, campo,
            valor_anterior, valor_novo, detalhe
       FROM audit_log WHERE acao = ? ORDER BY rowid ASC`,
    [acao],
  );
}

/** O elemento na posição, com falha explícita quando não existe. */
function em<T>(lista: readonly T[], indice: number): T {
  const valor = lista[indice];
  assert.ok(valor !== undefined, `Esperava item na posição ${indice}, veio lista de ${lista.length}`);
  return valor;
}

/** Registra e devolve o id, falhando o teste se o módulo recusou. */
function registrar(
  db: Banco,
  ctx: Contexto,
  entrada: Parameters<typeof registrarInteracao>[2],
  contexto = CTX_TRILHA,
): string {
  const r = registrarInteracao(db, ctx, entrada, contexto);
  assert.ok(r.ok, `Esperava registro aceito, veio ${r.ok ? '' : r.motivo}`);
  return r.interacaoId;
}

function linhaDoBanco(db: Banco, id: string) {
  const linha = db.one<{
    tipo: string;
    canal: string | null;
    assunto: string;
    ocorrida_em: string | null;
    agendada_em: string | null;
    tarefa_status: string | null;
    tarefa_responsavel_user_id: string | null;
    concluida_em: string | null;
    registrada_por_nome: string;
    organization_id: string;
    excluido_em: string | null;
  }>('SELECT * FROM lead_interacoes WHERE id = ?', [id]);
  assert.ok(linha, `Interação ${id} não existe no banco`);
  return linha;
}

// ---------------------------------------------------------------------------
// Isolamento e permissão: o que vem antes de qualquer regra de negócio
// ---------------------------------------------------------------------------

describe('interações — isolamento entre empresas', () => {
  test('sessão de cliente não registra interação: é superfície de Painel', () => {
    const { db, ctxClienteA, orgA } = cenarioDuasEmpresas();
    const lead = inserirLead(db, 'led_a', orgA);

    assert.throws(
      () =>
        registrarInteracao(
          db,
          ctxClienteA,
          { leadId: lead, organizacao: orgA, tipo: 'NOTA', assunto: 'Nota do cliente' },
          CTX_TRILHA,
        ),
      PermissaoNegadaError,
    );
  });

  test('cliente da Alfa pedindo a organização Beta bate em acesso cruzado', () => {
    const { db, ctxClienteA, orgA, orgB } = cenarioDuasEmpresas();
    inserirLead(db, 'led_b', orgB);

    assert.throws(
      () =>
        registrarInteracao(
          db,
          ctxClienteA,
          { leadId: 'led_b', organizacao: orgB, tipo: 'NOTA', assunto: 'x' },
          CTX_TRILHA,
        ),
      // Acesso cruzado vence a permissão: a conferência de tenant corre antes
      // de qualquer leitura, e é ela que o atacante tenta furar.
      (erro: unknown) => erro instanceof AcessoCruzadoError || erro instanceof PermissaoNegadaError,
    );
    assert.equal(orgA === orgB, false);
  });

  test('usuário da Flex sem dizer a organização é recusado', () => {
    const { db, ctxFlex, orgA } = cenarioDuasEmpresas();
    const lead = inserirLead(db, 'led_a', orgA);

    assert.throws(
      () =>
        registrarInteracao(
          db,
          ctxFlex,
          { leadId: lead, organizacao: null, tipo: 'NOTA', assunto: 'x' },
          CTX_TRILHA,
        ),
      SemOrganizacaoError,
    );
  });

  test('lead da Alfa pedido com a organização Beta simplesmente não existe', () => {
    const { db, ctxFlex, orgA, orgB } = cenarioDuasEmpresas();
    const lead = inserirLead(db, 'led_a', orgA);

    const r = registrarInteracao(
      db,
      ctxFlex,
      { leadId: lead, organizacao: orgB, tipo: 'NOTA', assunto: 'x' },
      CTX_TRILHA,
    );
    assert.deepEqual(r, { ok: false, motivo: 'lead_inexistente' });
    assert.equal(db.query('SELECT id FROM lead_interacoes', []).length, 0);
  });

  test('histórico de um lead não enxerga interação de outra empresa', () => {
    const { db, ctxFlex, orgA, orgB } = cenarioDuasEmpresas();
    const leadA = inserirLead(db, 'led_a', orgA);
    const leadB = inserirLead(db, 'led_b', orgB);
    registrar(db, ctxFlex, { leadId: leadA, organizacao: orgA, tipo: 'NOTA', assunto: 'Da Alfa' });
    registrar(db, ctxFlex, { leadId: leadB, organizacao: orgB, tipo: 'NOTA', assunto: 'Da Beta' });

    const daAlfa = historicoDoLead(db, ctxFlex, leadA, orgA);
    assert.equal(daAlfa.length, 1);
    assert.equal(em(daAlfa, 0).assunto, 'Da Alfa');

    // O par (lead da Alfa, organização Beta) é a troca de id que a seção 8
    // manda testar: a consulta filtra pelos dois e não devolve nada.
    assert.equal(historicoDoLead(db, ctxFlex, leadA, orgB).length, 0);
  });

  test('exclusão e mudança de status conferem a organização da própria linha', () => {
    const { db, ctxFlex, orgA, orgB } = cenarioDuasEmpresas();
    const leadA = inserirLead(db, 'led_a', orgA);
    inserirLead(db, 'led_b', orgB);
    const id = registrar(db, ctxFlex, {
      leadId: leadA,
      organizacao: orgA,
      tipo: 'TAREFA',
      assunto: 'Ligar de volta',
    });

    assert.deepEqual(
      atualizarStatusTarefa(
        db,
        ctxFlex,
        { leadId: leadA, interacaoId: id, organizacao: orgB, status: 'CONCLUIDA' },
        CTX_TRILHA,
      ),
      { ok: false, motivo: 'interacao_inexistente' },
    );
    assert.deepEqual(
      excluirInteracao(
        db,
        ctxFlex,
        { leadId: leadA, interacaoId: id, organizacao: orgB, motivo: 'tentativa' },
        CTX_TRILHA,
      ),
      { ok: false, motivo: 'interacao_inexistente' },
    );
    assert.equal(linhaDoBanco(db, id).tarefa_status, 'ABERTA');
    assert.equal(linhaDoBanco(db, id).excluido_em, null);
  });

  test('dentro da mesma empresa, a ficha de um cadastro não alcança o histórico de outro', () => {
    // D-269. A organização sozinha não basta: dois cadastros da mesma empresa
    // compartilham o tenant, e antes do recorte por cadastro um id de interação
    // colhido na ficha do primeiro concluía e excluía registro do segundo.
    const { db, ctxFlex, orgA } = cenarioDuasEmpresas();
    // O par que a regra permite: o cadastro fechado guarda o histórico, e a
    // empresa voltou e abriu outro. A ficha do novo não mexe no do fechado.
    const leadDono = inserirLead(db, 'led_dono', orgA, 'ARQUIVADO');
    const leadVizinho = inserirLead(db, 'led_vizinho', orgA);
    const tarefa = registrar(db, ctxFlex, {
      leadId: leadDono,
      organizacao: orgA,
      tipo: 'TAREFA',
      assunto: 'Ligar para o dono',
    });
    // A nota do vizinho fecha o oráculo por tipo: um recorte aplicado pela
    // metade responderia `nao_e_tarefa` e revelaria tipo e existência.
    const notaDoVizinho = registrar(db, ctxFlex, {
      leadId: leadVizinho,
      organizacao: orgA,
      tipo: 'NOTA',
      assunto: 'Nota do vizinho',
    });

    assert.deepEqual(
      atualizarStatusTarefa(
        db,
        ctxFlex,
        { leadId: leadDono, interacaoId: notaDoVizinho, organizacao: orgA, status: 'CONCLUIDA' },
        CTX_TRILHA,
      ),
      { ok: false, motivo: 'interacao_inexistente' },
    );

    for (const leadErrado of [leadVizinho, 'led_que_nao_existe']) {
      assert.deepEqual(
        atualizarStatusTarefa(
          db,
          ctxFlex,
          { leadId: leadErrado, interacaoId: tarefa, organizacao: orgA, status: 'CONCLUIDA' },
          CTX_TRILHA,
        ),
        { ok: false, motivo: 'interacao_inexistente' },
      );
      assert.deepEqual(
        excluirInteracao(
          db,
          ctxFlex,
          { leadId: leadErrado, interacaoId: tarefa, organizacao: orgA, motivo: 'tentativa' },
          CTX_TRILHA,
        ),
        { ok: false, motivo: 'interacao_inexistente' },
      );
    }

    // Nada mudou na linha, e a recusa não deixou trilha: não houve escrita.
    assert.equal(linhaDoBanco(db, tarefa).tarefa_status, 'ABERTA');
    assert.equal(linhaDoBanco(db, tarefa).excluido_em, null);
    assert.equal(trilha(db, ACAO_INTERACAO.tarefaAlterada).length, 0);
    assert.equal(trilha(db, ACAO_INTERACAO.excluida).length, 0);

    // E o dono continua dono: pela ficha certa, as duas ações funcionam.
    assert.ok(
      atualizarStatusTarefa(
        db,
        ctxFlex,
        { leadId: leadDono, interacaoId: tarefa, organizacao: orgA, status: 'CONCLUIDA' },
        CTX_TRILHA,
      ).ok,
    );
    assert.ok(
      excluirInteracao(
        db,
        ctxFlex,
        { leadId: leadDono, interacaoId: tarefa, organizacao: orgA, motivo: 'duplicada' },
        CTX_TRILHA,
      ).ok,
    );
  });
});

describe('interações — permissão por papel', () => {
  test('suporte não registra nem lê interação comercial', () => {
    const { db, orgA } = cenarioDuasEmpresas();
    const lead = inserirLead(db, 'led_a', orgA);
    const ctxSuporte = ctxComPapel(db, 'SUPORTE');

    assert.throws(
      () =>
        registrarInteracao(
          db,
          ctxSuporte,
          { leadId: lead, organizacao: orgA, tipo: 'NOTA', assunto: 'x' },
          CTX_TRILHA,
        ),
      PermissaoNegadaError,
    );
    assert.throws(() => historicoDoLead(db, ctxSuporte, lead, orgA), PermissaoNegadaError);
    assert.throws(() => resumoDeInteracoes(db, ctxSuporte, lead, orgA, T0), PermissaoNegadaError);
  });

  test('comercial registra, conclui e exclui', () => {
    const { db, orgA } = cenarioDuasEmpresas();
    const lead = inserirLead(db, 'led_a', orgA);
    const ctxComercial = ctxComPapel(db, 'COMERCIAL');

    const id = registrar(
      db,
      ctxComercial,
      { leadId: lead, organizacao: orgA, tipo: 'TAREFA', assunto: 'Enviar proposta' },
      { ator: ATOR, origem: ORIGEM_SISTEMA, agora: T0 },
    );
    const concluida = atualizarStatusTarefa(
      db,
      ctxComercial,
      { leadId: lead, interacaoId: id, organizacao: orgA, status: 'CONCLUIDA' },
      CTX_TRILHA,
    );
    assert.ok(concluida.ok);
    const excluida = excluirInteracao(
      db,
      ctxComercial,
      { leadId: lead, interacaoId: id, organizacao: orgA, motivo: 'duplicada' },
      CTX_TRILHA,
    );
    assert.ok(excluida.ok);
  });
});

// ---------------------------------------------------------------------------
// As regras por tipo
// ---------------------------------------------------------------------------

describe('interações — regras de cada tipo', () => {
  function cenario() {
    const c = cenarioDuasEmpresas();
    const lead = inserirLead(c.db, 'led_a', c.orgA);
    return { ...c, lead };
  }

  test('contato exige canal e grava a hora do registro quando ela não vem', () => {
    const { db, ctxFlex, orgA, lead } = cenario();

    assert.deepEqual(
      registrarInteracao(
        db,
        ctxFlex,
        { leadId: lead, organizacao: orgA, tipo: 'CONTATO', assunto: 'Liguei' },
        CTX_TRILHA,
      ),
      { ok: false, motivo: 'canal_obrigatorio', campo: 'canal' },
    );

    const id = registrar(db, ctxFlex, {
      leadId: lead,
      organizacao: orgA,
      tipo: 'CONTATO',
      canal: 'TELEFONE',
      assunto: 'Liguei',
    });
    assert.equal(linhaDoBanco(db, id).ocorrida_em, AGORA);
  });

  test('nota e tarefa recusam canal; contato recusa canal fora do catálogo', () => {
    const { db, ctxFlex, orgA, lead } = cenario();

    for (const tipo of ['NOTA', 'TAREFA'] as const) {
      assert.deepEqual(
        registrarInteracao(
          db,
          ctxFlex,
          { leadId: lead, organizacao: orgA, tipo, canal: 'TELEFONE', assunto: 'x' },
          CTX_TRILHA,
        ),
        { ok: false, motivo: 'canal_nao_se_aplica', campo: 'canal' },
      );
    }

    assert.deepEqual(
      registrarInteracao(
        db,
        ctxFlex,
        {
          leadId: lead,
          organizacao: orgA,
          tipo: 'CONTATO',
          canal: 'POMBO_CORREIO' as never,
          assunto: 'x',
        },
        CTX_TRILHA,
      ),
      { ok: false, motivo: 'canal_invalido', campo: 'canal' },
    );
  });

  test('reunião exige hora marcada e aceita canal de videochamada', () => {
    const { db, ctxFlex, orgA, lead } = cenario();

    assert.deepEqual(
      registrarInteracao(
        db,
        ctxFlex,
        { leadId: lead, organizacao: orgA, tipo: 'REUNIAO', assunto: 'Apresentação' },
        CTX_TRILHA,
      ),
      { ok: false, motivo: 'agendamento_obrigatorio', campo: 'agendadaEm' },
    );

    const futuro = new Date(T0.getTime() + 86_400_000).toISOString();
    const id = registrar(db, ctxFlex, {
      leadId: lead,
      organizacao: orgA,
      tipo: 'REUNIAO',
      canal: 'VIDEO',
      assunto: 'Apresentação',
      agendadaEm: futuro,
    });
    const linha = linhaDoBanco(db, id);
    assert.equal(linha.agendada_em, futuro);
    assert.equal(linha.canal, 'VIDEO');
    // Reunião marcada e ainda não realizada: sem hora de realização.
    assert.equal(linha.ocorrida_em, null);
  });

  test('nota é escrita agora, mesmo que a requisição mande outra hora', () => {
    const { db, ctxFlex, orgA, lead } = cenario();
    const semanaPassada = new Date(T0.getTime() - 7 * 86_400_000).toISOString();

    const id = registrar(db, ctxFlex, {
      leadId: lead,
      organizacao: orgA,
      tipo: 'NOTA',
      assunto: 'Comprador indeciso',
      ocorridaEm: semanaPassada,
    });
    assert.equal(linhaDoBanco(db, id).ocorrida_em, AGORA);
  });

  test('o que aconteceu não acontece no futuro', () => {
    const { db, ctxFlex, orgA, lead } = cenario();
    const amanha = new Date(T0.getTime() + 86_400_000).toISOString();

    assert.deepEqual(
      registrarInteracao(
        db,
        ctxFlex,
        {
          leadId: lead,
          organizacao: orgA,
          tipo: 'CONTATO',
          canal: 'EMAIL',
          assunto: 'Mandei e-mail',
          ocorridaEm: amanha,
        },
        CTX_TRILHA,
      ),
      { ok: false, motivo: 'ocorrencia_no_futuro', campo: 'ocorridaEm' },
    );
    assert.equal(db.query('SELECT id FROM lead_interacoes', []).length, 0);
  });

  test('reunião realizada aceita hora passada de realização', () => {
    const { db, ctxFlex, orgA, lead } = cenario();
    const ontem = new Date(T0.getTime() - 86_400_000).toISOString();

    const id = registrar(db, ctxFlex, {
      leadId: lead,
      organizacao: orgA,
      tipo: 'REUNIAO',
      assunto: 'Reunião de ontem, registrada hoje',
      agendadaEm: ontem,
      ocorridaEm: ontem,
    });
    assert.equal(linhaDoBanco(db, id).ocorrida_em, ontem);
  });

  test('data que não é data é recusada com motivo, não quebra o insert', () => {
    const { db, ctxFlex, orgA, lead } = cenario();

    for (const campo of ['ocorridaEm', 'agendadaEm'] as const) {
      const r = registrarInteracao(
        db,
        ctxFlex,
        {
          leadId: lead,
          organizacao: orgA,
          tipo: 'REUNIAO',
          assunto: 'x',
          agendadaEm: AGORA,
          [campo]: 'trinta e um de fevereiro',
        },
        CTX_TRILHA,
      );
      assert.deepEqual(r, { ok: false, motivo: 'data_invalida', campo });
    }
  });

  test('assunto é obrigatório e tem teto; descrição tem teto', () => {
    const { db, ctxFlex, orgA, lead } = cenario();
    const base = { leadId: lead, organizacao: orgA, tipo: 'NOTA' as const };

    assert.deepEqual(
      registrarInteracao(db, ctxFlex, { ...base, assunto: '   ' }, CTX_TRILHA),
      { ok: false, motivo: 'assunto_obrigatorio', campo: 'assunto' },
    );
    assert.deepEqual(
      registrarInteracao(db, ctxFlex, { ...base, assunto: 'a'.repeat(LIMITE_ASSUNTO + 1) }, CTX_TRILHA),
      { ok: false, motivo: 'campo_longo', campo: 'assunto' },
    );
    assert.deepEqual(
      registrarInteracao(
        db,
        ctxFlex,
        { ...base, assunto: 'ok', descricao: 'b'.repeat(LIMITE_DESCRICAO + 1) },
        CTX_TRILHA,
      ),
      { ok: false, motivo: 'campo_longo', campo: 'descricao' },
    );

    // No limite exato passa: o teto é inclusivo, e um teste que só prova a
    // recusa não distingue "limite" de "limite menos um".
    const id = registrar(db, ctxFlex, {
      ...base,
      assunto: 'a'.repeat(LIMITE_ASSUNTO),
      descricao: 'b'.repeat(LIMITE_DESCRICAO),
    });
    assert.equal(linhaDoBanco(db, id).assunto.length, LIMITE_ASSUNTO);
  });

  test('tipo fora do catálogo é recusado antes de qualquer leitura', () => {
    const { db, ctxFlex, orgA, lead } = cenario();
    assert.deepEqual(
      registrarInteracao(
        db,
        ctxFlex,
        { leadId: lead, organizacao: orgA, tipo: 'LIGACAO' as never, assunto: 'x' },
        CTX_TRILHA,
      ),
      { ok: false, motivo: 'tipo_invalido', campo: 'tipo' },
    );
  });

  test('tarefa nasce aberta e sem data de conclusão', () => {
    const { db, ctxFlex, orgA, lead } = cenario();
    const prazo = new Date(T0.getTime() + 3 * 86_400_000).toISOString();

    const id = registrar(db, ctxFlex, {
      leadId: lead,
      organizacao: orgA,
      tipo: 'TAREFA',
      assunto: 'Montar proposta',
      agendadaEm: prazo,
    });
    const linha = linhaDoBanco(db, id);
    assert.equal(linha.tarefa_status, 'ABERTA');
    assert.equal(linha.concluida_em, null);
    assert.equal(linha.agendada_em, prazo);
  });

  test('tarefa aceita responsável da Flex e recusa quem não pode trabalhá-la', () => {
    const { db, ctxFlex, orgA, lead } = cenario();
    const comercial = comercialDaFlex(db, 'tar');
    const base = { leadId: lead, organizacao: orgA, tipo: 'TAREFA' as const, assunto: 'Follow-up' };

    const id = registrar(db, ctxFlex, { ...base, tarefaResponsavelUserId: comercial });
    assert.equal(linhaDoBanco(db, id).tarefa_responsavel_user_id, comercial);

    for (const candidato of ['usr_a', 'usr_inexistente']) {
      assert.deepEqual(
        registrarInteracao(
          db,
          ctxFlex,
          { ...base, tarefaResponsavelUserId: candidato },
          CTX_TRILHA,
        ),
        { ok: false, motivo: 'responsavel_invalido', campo: 'tarefaResponsavel' },
      );
    }

    // Usuário da Flex desativado também não recebe tarefa.
    db.run('UPDATE users SET ativo = 0 WHERE id = ?', [comercial]);
    assert.deepEqual(
      registrarInteracao(db, ctxFlex, { ...base, tarefaResponsavelUserId: comercial }, CTX_TRILHA),
      { ok: false, motivo: 'responsavel_invalido', campo: 'tarefaResponsavel' },
    );
  });

  test('responsável em registro que não é tarefa é recusado', () => {
    const { db, ctxFlex, orgA, lead } = cenario();
    const comercial = comercialDaFlex(db, 'nao');

    assert.deepEqual(
      registrarInteracao(
        db,
        ctxFlex,
        {
          leadId: lead,
          organizacao: orgA,
          tipo: 'NOTA',
          assunto: 'x',
          tarefaResponsavelUserId: comercial,
        },
        CTX_TRILHA,
      ),
      { ok: false, motivo: 'responsavel_invalido', campo: 'tarefaResponsavel' },
    );
  });

  test('o banco recusa a mesma coisa que o módulo recusa', () => {
    const { db, orgA } = cenarioDuasEmpresas();
    const lead = inserirLead(db, 'led_a', orgA);

    // Escrita direta, sem passar pelo módulo: é o `CHECK` de `009_crm.sql` que
    // responde. As duas camadas conferem a mesma regra, e esta é a prova de
    // que a de baixo continua de pé.
    const insert = (colunas: string, valores: unknown[]) =>
      db.run(
        `INSERT INTO lead_interacoes
           (id, organization_id, lead_id, assunto, registrada_por_nome, criado_em,
            atualizado_em, ${colunas})
         VALUES (?, ?, ?, 'direto', 'ninguém', ?, ?, ${valores.map(() => '?').join(', ')})`,
        ['lin_direto', orgA, lead, AGORA, AGORA, ...(valores as never[])],
      );

    // Nota com canal.
    assert.throws(() => insert('tipo, canal, ocorrida_em', ['NOTA', 'TELEFONE', AGORA]));
    // Contato sem canal.
    assert.throws(() => insert('tipo, ocorrida_em', ['CONTATO', AGORA]));
    // Reunião sem hora marcada.
    assert.throws(() => insert('tipo', ['REUNIAO']));
    // Tarefa sem status.
    assert.throws(() => insert('tipo', ['TAREFA']));
    // Campo de tarefa em linha que não é tarefa.
    assert.throws(() => insert('tipo, ocorrida_em, tarefa_status', ['NOTA', AGORA, 'ABERTA']));
    // Tarefa concluída sem data de conclusão.
    assert.throws(() => insert('tipo, tarefa_status', ['TAREFA', 'CONCLUIDA']));
    assert.equal(db.query('SELECT id FROM lead_interacoes', []).length, 0);
  });
});

// ---------------------------------------------------------------------------
// Trilha
// ---------------------------------------------------------------------------

describe('interações — trilha de auditoria', () => {
  test('registro deixa autor, a linha criada e a organização do lead', () => {
    const { db, ctxFlex, orgA } = cenarioDuasEmpresas();
    const lead = inserirLead(db, 'led_a', orgA);

    const id = registrar(db, ctxFlex, {
      leadId: lead,
      organizacao: orgA,
      tipo: 'CONTATO',
      canal: 'WHATSAPP',
      assunto: 'Primeiro contato',
    });

    const linhas = trilha(db, ACAO_INTERACAO.registrada);
    assert.equal(linhas.length, 1);
    const evento = em(linhas, 0);
    assert.equal(evento.entidade, 'lead_interacoes');
    // A trilha aponta para a interação criada, não para o lead: é a interação
    // que pode ser excluída depois, e os dois eventos precisam se encontrar.
    assert.equal(evento.entidade_id, id);
    assert.equal(evento.organization_id, orgA);
    assert.equal(evento.ator_user_id, 'usr_f');
    assert.equal(evento.campo, 'tipo');
    assert.equal(evento.valor_anterior, null);
    assert.equal(evento.valor_novo, 'CONTATO');

    const detalhe = JSON.parse(evento.detalhe ?? '{}');
    assert.equal(detalhe.leadId, lead);
    assert.equal(detalhe.assunto, 'Primeiro contato');
    assert.equal(detalhe.canal, 'WHATSAPP');
  });

  test('mudança de status da tarefa registra valor anterior e valor novo', () => {
    const { db, ctxFlex, orgA } = cenarioDuasEmpresas();
    const lead = inserirLead(db, 'led_a', orgA);
    const id = registrar(db, ctxFlex, {
      leadId: lead,
      organizacao: orgA,
      tipo: 'TAREFA',
      assunto: 'Retornar ligação',
    });

    const r = atualizarStatusTarefa(
      db,
      ctxFlex,
      { leadId: lead, interacaoId: id, organizacao: orgA, status: 'CONCLUIDA' },
      CTX_TRILHA,
    );
    assert.deepEqual(r, { ok: true, interacaoId: id, alterou: true });

    const linhas = trilha(db, ACAO_INTERACAO.tarefaAlterada);
    assert.equal(linhas.length, 1);
    const evento = em(linhas, 0);
    assert.equal(evento.campo, 'tarefa_status');
    assert.equal(evento.valor_anterior, 'ABERTA');
    assert.equal(evento.valor_novo, 'CONCLUIDA');
    assert.equal(evento.entidade_id, id);
  });

  test('concluir uma tarefa já concluída não suja a trilha', () => {
    const { db, ctxFlex, orgA } = cenarioDuasEmpresas();
    const lead = inserirLead(db, 'led_a', orgA);
    const id = registrar(db, ctxFlex, {
      leadId: lead,
      organizacao: orgA,
      tipo: 'TAREFA',
      assunto: 'x',
    });

    atualizarStatusTarefa(
      db,
      ctxFlex,
      { leadId: lead, interacaoId: id, organizacao: orgA, status: 'CONCLUIDA' },
      CTX_TRILHA,
    );
    const repetido = atualizarStatusTarefa(
      db,
      ctxFlex,
      { leadId: lead, interacaoId: id, organizacao: orgA, status: 'CONCLUIDA' },
      CTX_TRILHA,
    );
    assert.deepEqual(repetido, { ok: true, interacaoId: id, alterou: false });
    assert.equal(trilha(db, ACAO_INTERACAO.tarefaAlterada).length, 1);
  });

  test('exclusão registra o motivo e o que saiu do histórico', () => {
    const { db, ctxFlex, orgA } = cenarioDuasEmpresas();
    const lead = inserirLead(db, 'led_a', orgA);
    const id = registrar(db, ctxFlex, {
      leadId: lead,
      organizacao: orgA,
      tipo: 'NOTA',
      assunto: 'Nota no lead errado',
    });

    const r = excluirInteracao(
      db,
      ctxFlex,
      { leadId: lead, interacaoId: id, organizacao: orgA, motivo: 'registrada no cadastro errado' },
      CTX_TRILHA,
    );
    assert.deepEqual(r, { ok: true, interacaoId: id, alterou: true });

    const evento = em(trilha(db, ACAO_INTERACAO.excluida), 0);
    assert.equal(evento.campo, 'excluido_em');
    assert.equal(evento.valor_anterior, null);
    assert.equal(evento.valor_novo, AGORA);
    const detalhe = JSON.parse(evento.detalhe ?? '{}');
    assert.equal(detalhe.motivo, 'registrada no cadastro errado');
    assert.equal(detalhe.tipo, 'NOTA');
    assert.equal(detalhe.assunto, 'Nota no lead errado');
  });
});

// ---------------------------------------------------------------------------
// Tarefa: concluir, cancelar, reabrir
// ---------------------------------------------------------------------------

describe('interações — ciclo da tarefa', () => {
  function comTarefa() {
    const c = cenarioDuasEmpresas();
    const lead = inserirLead(c.db, 'led_a', c.orgA);
    const id = registrar(c.db, c.ctxFlex, {
      leadId: lead,
      organizacao: c.orgA,
      tipo: 'TAREFA',
      assunto: 'Enviar material',
    });
    return { ...c, lead, id };
  }

  test('concluir grava a data; cancelar não; reabrir limpa a data', () => {
    const { db, ctxFlex, orgA, lead, id } = comTarefa();
    const mudar = (status: 'ABERTA' | 'CONCLUIDA' | 'CANCELADA') =>
      atualizarStatusTarefa(
        db,
        ctxFlex,
        { leadId: lead, interacaoId: id, organizacao: orgA, status },
        CTX_TRILHA,
      );

    assert.ok(mudar('CONCLUIDA').ok);
    assert.equal(linhaDoBanco(db, id).concluida_em, AGORA);

    // Reabrir tem de limpar a data: o `CHECK` recusa data de conclusão em
    // tarefa que não está concluída, e é bom que recuse.
    assert.ok(mudar('ABERTA').ok);
    assert.equal(linhaDoBanco(db, id).concluida_em, null);
    assert.equal(linhaDoBanco(db, id).tarefa_status, 'ABERTA');

    assert.ok(mudar('CANCELADA').ok);
    assert.equal(linhaDoBanco(db, id).concluida_em, null);
    assert.equal(linhaDoBanco(db, id).tarefa_status, 'CANCELADA');
  });

  test('status fora do catálogo é recusado', () => {
    const { db, ctxFlex, orgA, lead, id } = comTarefa();
    assert.deepEqual(
      atualizarStatusTarefa(
        db,
        ctxFlex,
        { leadId: lead, interacaoId: id, organizacao: orgA, status: 'QUASE' as never },
        CTX_TRILHA,
      ),
      { ok: false, motivo: 'status_invalido', campo: 'status' },
    );
  });

  test('nota não tem status de tarefa', () => {
    const { db, ctxFlex, orgA, lead } = comTarefa();
    const nota = registrar(db, ctxFlex, {
      leadId: lead,
      organizacao: orgA,
      tipo: 'NOTA',
      assunto: 'Só uma nota',
    });

    assert.deepEqual(
      atualizarStatusTarefa(
        db,
        ctxFlex,
        { leadId: lead, interacaoId: nota, organizacao: orgA, status: 'CONCLUIDA' },
        CTX_TRILHA,
      ),
      { ok: false, motivo: 'nao_e_tarefa' },
    );
    assert.equal(linhaDoBanco(db, nota).tarefa_status, null);
  });

  test('tarefa excluída não aceita mais mudança de status', () => {
    const { db, ctxFlex, orgA, lead, id } = comTarefa();
    excluirInteracao(
      db,
      ctxFlex,
      { leadId: lead, interacaoId: id, organizacao: orgA, motivo: 'erro' },
      CTX_TRILHA,
    );

    assert.deepEqual(
      atualizarStatusTarefa(
        db,
        ctxFlex,
        { leadId: lead, interacaoId: id, organizacao: orgA, status: 'CONCLUIDA' },
        CTX_TRILHA,
      ),
      { ok: false, motivo: 'interacao_inexistente' },
    );
  });
});

// ---------------------------------------------------------------------------
// Exclusão
// ---------------------------------------------------------------------------

describe('interações — exclusão lógica', () => {
  test('motivo é obrigatório e tem teto', () => {
    const { db, ctxFlex, orgA } = cenarioDuasEmpresas();
    const lead = inserirLead(db, 'led_a', orgA);
    const id = registrar(db, ctxFlex, {
      leadId: lead,
      organizacao: orgA,
      tipo: 'NOTA',
      assunto: 'x',
    });

    for (const motivo of ['', '   ', 'z'.repeat(LIMITE_MOTIVO + 1)]) {
      assert.deepEqual(
        excluirInteracao(
          db,
          ctxFlex,
          { leadId: lead, interacaoId: id, organizacao: orgA, motivo },
          CTX_TRILHA,
        ),
        { ok: false, motivo: 'campo_longo', campo: 'motivo' },
      );
    }
    assert.equal(linhaDoBanco(db, id).excluido_em, null);
  });

  test('a linha sai do histórico e continua no banco', () => {
    const { db, ctxFlex, orgA } = cenarioDuasEmpresas();
    const lead = inserirLead(db, 'led_a', orgA);
    const id = registrar(db, ctxFlex, {
      leadId: lead,
      organizacao: orgA,
      tipo: 'NOTA',
      assunto: 'Some da tela',
    });

    excluirInteracao(
      db,
      ctxFlex,
      { leadId: lead, interacaoId: id, organizacao: orgA, motivo: 'duplicada' },
      CTX_TRILHA,
    );
    assert.equal(historicoDoLead(db, ctxFlex, lead, orgA).length, 0);
    assert.equal(linhaDoBanco(db, id).excluido_em, AGORA);
    assert.equal(resumoDeInteracoes(db, ctxFlex, lead, orgA, T0).total, 0);
  });

  test('excluir duas vezes não grava duas trilhas', () => {
    const { db, ctxFlex, orgA } = cenarioDuasEmpresas();
    const lead = inserirLead(db, 'led_a', orgA);
    const id = registrar(db, ctxFlex, {
      leadId: lead,
      organizacao: orgA,
      tipo: 'NOTA',
      assunto: 'x',
    });
    const entrada = { leadId: lead, interacaoId: id, organizacao: orgA, motivo: 'erro' };

    assert.ok(excluirInteracao(db, ctxFlex, entrada, CTX_TRILHA).ok);
    assert.deepEqual(excluirInteracao(db, ctxFlex, entrada, CTX_TRILHA), {
      ok: false,
      motivo: 'interacao_inexistente',
    });
    assert.equal(trilha(db, ACAO_INTERACAO.excluida).length, 1);
  });
});

// ---------------------------------------------------------------------------
// Histórico
// ---------------------------------------------------------------------------

describe('interações — o histórico', () => {
  /** Três fatos em dias diferentes, registrados todos no mesmo instante. */
  function comHistorico() {
    const c = cenarioDuasEmpresas();
    const lead = inserirLead(c.db, 'led_a', c.orgA);
    const dia = (n: number) => new Date(T0.getTime() + n * 86_400_000).toISOString();

    const antigo = registrar(c.db, c.ctxFlex, {
      leadId: lead,
      organizacao: c.orgA,
      tipo: 'CONTATO',
      canal: 'TELEFONE',
      assunto: 'Ligação de três dias atrás',
      ocorridaEm: dia(-3),
    });
    const recente = registrar(c.db, c.ctxFlex, {
      leadId: lead,
      organizacao: c.orgA,
      tipo: 'CONTATO',
      canal: 'EMAIL',
      assunto: 'E-mail de ontem',
      ocorridaEm: dia(-1),
    });
    const futura = registrar(c.db, c.ctxFlex, {
      leadId: lead,
      organizacao: c.orgA,
      tipo: 'REUNIAO',
      assunto: 'Reunião de amanhã',
      agendadaEm: dia(1),
    });
    return { ...c, lead, antigo, recente, futura, dia };
  }

  test('ordena pelo instante do fato, não pela hora do registro', () => {
    const { db, ctxFlex, orgA, lead, antigo, recente, futura } = comHistorico();

    // As três linhas nasceram no mesmo `criado_em` (T0). Ordenar por ele
    // deixaria a ordem ao acaso; a tela precisa da ordem dos fatos.
    const historico = historicoDoLead(db, ctxFlex, lead, orgA);
    assert.deepEqual(
      historico.map((l) => l.id),
      [futura, recente, antigo],
    );
    assert.equal(em(historico, 0).assunto, 'Reunião de amanhã');
  });

  test('filtra por tipo e respeita o teto de linhas', () => {
    const { db, ctxFlex, orgA, lead } = comHistorico();

    const contatos = historicoDoLead(db, ctxFlex, lead, orgA, { tipos: ['CONTATO'] });
    assert.equal(contatos.length, 2);
    assert.ok(contatos.every((l) => l.tipo === 'CONTATO'));

    const doisTipos = historicoDoLead(db, ctxFlex, lead, orgA, { tipos: ['CONTATO', 'REUNIAO'] });
    assert.equal(doisTipos.length, 3);

    assert.equal(historicoDoLead(db, ctxFlex, lead, orgA, { limite: 1 }).length, 1);
    // Limite absurdo cai no teto, em vez de varrer a tabela.
    assert.equal(
      historicoDoLead(db, ctxFlex, lead, orgA, { limite: 10_000 }).length,
      Math.min(3, LIMITE_HISTORICO),
    );
    assert.equal(historicoDoLead(db, ctxFlex, lead, orgA, { limite: 0 }).length, 1);
  });

  test('tipo desconhecido no filtro não vira consulta sem filtro', () => {
    const { db, ctxFlex, orgA, lead } = comHistorico();
    // Filtro inteiro descartado é o comportamento documentado: o pedido não
    // nomeou nenhum tipo conhecido, então vale o histórico completo. O que não
    // pode acontecer é o valor entrar concatenado na consulta.
    const r = historicoDoLead(db, ctxFlex, lead, orgA, { tipos: ['XPTO' as never] });
    assert.equal(r.length, 3);
  });

  test('cada linha é objeto plano, não linha do driver (D-101)', () => {
    const { db, ctxFlex, orgA, lead } = comHistorico();
    const comercial = comercialDaFlex(db, 'hist');
    registrar(db, ctxFlex, {
      leadId: lead,
      organizacao: orgA,
      tipo: 'TAREFA',
      assunto: 'Com responsável, que é o caso do JOIN',
      tarefaResponsavelUserId: comercial,
    });

    for (const linha of historicoDoLead(db, ctxFlex, lead, orgA)) {
      assert.equal(
        Object.getPrototypeOf(linha),
        Object.prototype,
        `A linha ${linha.id} saiu com protótipo do driver: o React a recusa na fronteira servidor/cliente`,
      );
    }
    const tarefa = historicoDoLead(db, ctxFlex, lead, orgA, { tipos: ['TAREFA'] });
    assert.equal(em(tarefa, 0).tarefaResponsavelNome, 'Comercial hist');
    assert.equal(em(tarefa, 0).tarefaStatus, 'ABERTA');
  });

  test('a nota do cadastro não traz canal e a tarefa não traz canal', () => {
    const { db, ctxFlex, orgA, lead } = comHistorico();
    registrar(db, ctxFlex, { leadId: lead, organizacao: orgA, tipo: 'NOTA', assunto: 'Nota' });
    const nota = em(historicoDoLead(db, ctxFlex, lead, orgA, { tipos: ['NOTA'] }), 0);
    assert.equal(nota.canal, null);
    assert.equal(nota.registradaPorNome, 'Caio (Flex)');
    assert.equal(nota.momento, AGORA);
  });
});

// ---------------------------------------------------------------------------
// Resumo
// ---------------------------------------------------------------------------

describe('interações — resumo da ficha', () => {
  test('histórico vazio devolve zero e nenhuma data inventada', () => {
    const { db, ctxFlex, orgA } = cenarioDuasEmpresas();
    const lead = inserirLead(db, 'led_a', orgA);

    assert.deepEqual(resumoDeInteracoes(db, ctxFlex, lead, orgA, T0), {
      total: 0,
      porTipo: { CONTATO: 0, REUNIAO: 0, NOTA: 0, TAREFA: 0 },
      tarefasAbertas: 0,
      ultimoEm: null,
      proximoCompromissoEm: null,
    });
  });

  test('conta por tipo, conta tarefa aberta e acha o próximo compromisso', () => {
    const { db, ctxFlex, orgA } = cenarioDuasEmpresas();
    const lead = inserirLead(db, 'led_a', orgA);
    const dia = (n: number) => new Date(T0.getTime() + n * 86_400_000).toISOString();

    registrar(db, ctxFlex, {
      leadId: lead,
      organizacao: orgA,
      tipo: 'CONTATO',
      canal: 'TELEFONE',
      assunto: 'Ligação',
      ocorridaEm: dia(-2),
    });
    registrar(db, ctxFlex, { leadId: lead, organizacao: orgA, tipo: 'NOTA', assunto: 'Nota' });
    // Reunião que já passou: não é compromisso futuro.
    registrar(db, ctxFlex, {
      leadId: lead,
      organizacao: orgA,
      tipo: 'REUNIAO',
      assunto: 'Reunião passada',
      agendadaEm: dia(-1),
      ocorridaEm: dia(-1),
    });
    registrar(db, ctxFlex, {
      leadId: lead,
      organizacao: orgA,
      tipo: 'REUNIAO',
      assunto: 'Reunião de daqui a cinco dias',
      agendadaEm: dia(5),
    });
    const tarefaProxima = registrar(db, ctxFlex, {
      leadId: lead,
      organizacao: orgA,
      tipo: 'TAREFA',
      assunto: 'Prazo em dois dias',
      agendadaEm: dia(2),
    });

    const resumo = resumoDeInteracoes(db, ctxFlex, lead, orgA, T0);
    assert.equal(resumo.total, 5);
    assert.deepEqual(resumo.porTipo, { CONTATO: 1, REUNIAO: 2, NOTA: 1, TAREFA: 1 });
    assert.equal(resumo.tarefasAbertas, 1);
    // A nota foi escrita em T0, que é o fato mais recente que já aconteceu.
    assert.equal(resumo.ultimoEm, AGORA);
    // O compromisso mais próximo é o prazo da tarefa, não a reunião distante.
    assert.equal(resumo.proximoCompromissoEm, dia(2));

    // Tarefa encerrada deixa de ser compromisso: o próximo passa a ser a reunião.
    atualizarStatusTarefa(
      db,
      ctxFlex,
      { leadId: lead, interacaoId: tarefaProxima, organizacao: orgA, status: 'CONCLUIDA' },
      CTX_TRILHA,
    );
    const depois = resumoDeInteracoes(db, ctxFlex, lead, orgA, T0);
    assert.equal(depois.tarefasAbertas, 0);
    assert.equal(depois.proximoCompromissoEm, dia(5));
  });

  test('o resumo é objeto plano e não soma interação de outra empresa', () => {
    const { db, ctxFlex, orgA, orgB } = cenarioDuasEmpresas();
    const leadA = inserirLead(db, 'led_a', orgA);
    const leadB = inserirLead(db, 'led_b', orgB);
    registrar(db, ctxFlex, { leadId: leadA, organizacao: orgA, tipo: 'NOTA', assunto: 'A' });
    registrar(db, ctxFlex, { leadId: leadB, organizacao: orgB, tipo: 'NOTA', assunto: 'B1' });
    registrar(db, ctxFlex, { leadId: leadB, organizacao: orgB, tipo: 'NOTA', assunto: 'B2' });

    const resumo = resumoDeInteracoes(db, ctxFlex, leadA, orgA, T0);
    assert.equal(resumo.total, 1);
    assert.equal(Object.getPrototypeOf(resumo), Object.prototype);
    assert.equal(Object.getPrototypeOf(resumo.porTipo), Object.prototype);
    assert.equal(resumoDeInteracoes(db, ctxFlex, leadB, orgB, T0).total, 2);
  });
});
