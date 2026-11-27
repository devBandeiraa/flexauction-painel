/**
 * Corrida — a leitura que decide a escrita vive na mesma transação (D-212).
 *
 * As escritas do CRM leem o estado atual para montar o `antes` da trilha e
 * para decidir **se** escrevem. Enquanto essa leitura ficava antes do `BEGIN`,
 * uma requisição que lesse "Rita é a responsável", perdesse a corrida para
 * outra que atribuísse o Paulo e então gravasse, deixava o banco dizendo
 * "Paulo" e a trilha dizendo "liberado, de Rita para ninguém". Mesma família de
 * defeito que a revisão da 3.11 achou em propostas, aqui no módulo do CRM, que
 * foi escrito antes na mesma fase.
 *
 * ---------------------------------------------------------------------------
 * Como a corrida é provocada sem um segundo processo
 * ---------------------------------------------------------------------------
 * `node:sqlite` é síncrono e nenhuma destas funções tem `await`, então duas
 * requisições do mesmo processo se serializam por construção: não existe
 * intercalação para testar. O que estes testes fazem é interceptar
 * `db.transacao` — o ponto exato em que a função sob teste passa da leitura
 * para a escrita — e executar ali a requisição concorrente, já comitada. Isso
 * reproduz o **estado** que a corrida produz (a linha mudou entre a leitura e a
 * escrita), que é o que a correção precisa tratar.
 *
 * Com a leitura dentro da transação, a função relê depois da intercalação e
 * passa a ver o estado de agora. Os testes cobram as três consequências:
 * o par da trilha descreve o valor realmente substituído; mudança pedida sobre
 * estado já alcançado não é descartada em silêncio; e a troca de responsável
 * que perdeu a corrida é recusada com motivo, não com 500 de índice único.
 */
import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { cenarioDuasEmpresas, T0 } from '../ajuda/cenario.ts';
import type { Banco } from '../../lib/db/driver.ts';
import { ATOR_SISTEMA, ORIGEM_SISTEMA } from '../../lib/auditoria.ts';
import {
  atribuicaoAberta,
  atribuirResponsavel,
  classificarLead,
  registrarOrigem,
} from '../../lib/crm/gestao-lead.ts';
import { atualizarStatusTarefa, registrarInteracao } from '../../lib/crm/interacoes.ts';
import { moverEtapa } from '../../lib/crm/funil.ts';

const AGORA = T0.toISOString();
const CTX_TRILHA = { ator: ATOR_SISTEMA, origem: ORIGEM_SISTEMA, agora: T0 };

function inserirLead(db: Banco, id: string, org: string, status = 'ENVIADO'): string {
  db.run(
    `INSERT INTO leads
       (id, organization_id, protocolo, status, status_em, enviado_em, razao_social,
        cnpj, criado_em, atualizado_em)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    [id, org, `FX-${id}`, status, AGORA, AGORA, `Empresa ${id}`, '00000000000191', AGORA, AGORA],
  );
  return id;
}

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

/**
 * O `db` com a requisição concorrente enfiada na primeira `transacao`.
 *
 * `uma só vez` porque a função sob teste pode abrir mais de uma transação: a
 * concorrente tem de rodar na janela entre a leitura e a escrita, não em todas.
 *
 * **O que isto prova, e o que não prova.** A concorrente roda *antes* de
 * `alvo.transacao(corpo)`, isto é, antes do `BEGIN`. O que está sendo medido é
 * **ordenação**: a leitura que decide a escrita acontece depois da chamada a
 * `db.transacao`, então ela vê o estado de agora. Uma leitura colocada
 * imediatamente antes do `db.transacao` passaria por estes testes e continuaria
 * perdendo a corrida entre processos — a atomicidade real quem sustenta é o
 * conflito de escrita do WAL, e disso nenhum teste de um processo dá notícia.
 */
function comIntercalacao(db: Banco, concorrente: () => void): Banco {
  let usada = false;
  return new Proxy(db, {
    get(alvo, chave, receptor) {
      if (chave !== 'transacao') return Reflect.get(alvo, chave, receptor);
      return <T,>(corpo: () => T): T => {
        if (!usada) {
          usada = true;
          concorrente();
        }
        return alvo.transacao(corpo);
      };
    },
  }) as Banco;
}

/** O último evento da trilha para uma entidade, por ordem de inserção. */
function ultimoEvento(db: Banco, entidade: string, entidadeId: string) {
  const linhas = db.query<{
    acao: string;
    campo: string | null;
    valor_anterior: string | null;
    valor_novo: string | null;
  }>(
    `SELECT acao, campo, valor_anterior, valor_novo
       FROM audit_log
      WHERE entidade = ? AND entidade_id = ?
      ORDER BY rowid`,
    [entidade, entidadeId],
  );
  return linhas[linhas.length - 1] ?? null;
}

function classificacaoDoLead(db: Banco, leadId: string): string | null {
  return (
    db.one<{ classificacao: string | null }>('SELECT classificacao FROM leads WHERE id = ?', [
      leadId,
    ])?.classificacao ?? null
  );
}

describe('corrida no CRM — a leitura decide a escrita dentro da transação', () => {
  test('a trilha da classificação descreve o valor que ela de fato substituiu', () => {
    const c = cenarioDuasEmpresas();
    const lead = inserirLead(c.db, 'led_corrida_cl', 'org_a');

    // Esta requisição leu "sem classificação" e quer gravar FRIO. Entre a
    // leitura e a escrita, outra grava QUENTE e comita.
    const db = comIntercalacao(c.db, () => {
      classificarLead(
        c.db,
        c.ctxFlex,
        { leadId: lead, organizacao: 'org_a', classificacao: 'QUENTE' },
        CTX_TRILHA,
      );
    });

    const r = classificarLead(
      db,
      c.ctxFlex,
      { leadId: lead, organizacao: 'org_a', classificacao: 'FRIO' },
      CTX_TRILHA,
    );

    assert.equal(r.ok, true);
    assert.equal(classificacaoDoLead(c.db, lead), 'FRIO');

    const evento = ultimoEvento(c.db, 'leads', lead);
    assert.equal(evento?.campo, 'classificacao');
    assert.equal(
      evento?.valor_anterior,
      'QUENTE',
      'o valor anterior é o estado de agora, não o que a requisição leu antes',
    );
    assert.equal(evento?.valor_novo, 'FRIO');
    c.db.close();
  });

  test('classificação pedida sobre o valor que a concorrente já alcançou não grava trilha vazia', () => {
    const c = cenarioDuasEmpresas();
    const lead = inserirLead(c.db, 'led_corrida_ig', 'org_a');
    classificarLead(
      c.db,
      c.ctxFlex,
      { leadId: lead, organizacao: 'org_a', classificacao: 'QUENTE' },
      CTX_TRILHA,
    );

    // A requisição leu QUENTE e quer gravar MORNO. Entre leitura e escrita,
    // outra devolve o lead para MORNO. Com a leitura velha, esta função
    // comparava QUENTE com MORNO, escrevia, e a trilha dizia "de QUENTE para
    // MORNO" sobre um lead que já estava MORNO. Agora ela relê e reconhece
    // que não há nada a mudar.
    const db = comIntercalacao(c.db, () => {
      classificarLead(
        c.db,
        c.ctxFlex,
        { leadId: lead, organizacao: 'org_a', classificacao: 'MORNO' },
        CTX_TRILHA,
      );
    });

    const r = classificarLead(
      db,
      c.ctxFlex,
      { leadId: lead, organizacao: 'org_a', classificacao: 'MORNO' },
      CTX_TRILHA,
    );

    assert.deepEqual(r, { ok: true, alterou: false });
    assert.equal(classificacaoDoLead(c.db, lead), 'MORNO');

    const eventos = c.db.query<{ n: number }>(
      `SELECT COUNT(*) AS n FROM audit_log
        WHERE entidade = 'leads' AND entidade_id = ? AND campo = 'classificacao'`,
      [lead],
    );
    assert.equal(eventos[0]?.n, 2, 'duas mudanças reais, e nenhuma linha inventada pela terceira');
    c.db.close();
  });

  test('classificação que a concorrente desfez volta a ser gravada, e não descartada', () => {
    const c = cenarioDuasEmpresas();
    const lead = inserirLead(c.db, 'led_corrida_desfeita', 'org_a');
    classificarLead(
      c.db,
      c.ctxFlex,
      { leadId: lead, organizacao: 'org_a', classificacao: 'QUENTE' },
      CTX_TRILHA,
    );

    // Este é o caso literal de D-212, e o que o comentário de `classificarLead`
    // descreve: a requisição leu QUENTE e pede QUENTE (reenvio do formulário,
    // dois cliques). Entre a leitura e a escrita, a concorrente muda para FRIO.
    //
    // Com a leitura velha, `anterior === nova` era verdade (QUENTE === QUENTE),
    // a função devolvia `alterou: false` e **descartava o pedido em silêncio**:
    // o lead ficava FRIO, sem ninguém saber que QUENTE havia sido pedido depois.
    // Relendo dentro da transação, ela vê FRIO e grava QUENTE, com trilha.
    const db = comIntercalacao(c.db, () => {
      classificarLead(
        c.db,
        c.ctxFlex,
        { leadId: lead, organizacao: 'org_a', classificacao: 'FRIO' },
        CTX_TRILHA,
      );
    });

    const r = classificarLead(
      db,
      c.ctxFlex,
      { leadId: lead, organizacao: 'org_a', classificacao: 'QUENTE' },
      CTX_TRILHA,
    );

    assert.deepEqual(r, { ok: true, alterou: true });
    assert.equal(classificacaoDoLead(c.db, lead), 'QUENTE');

    const evento = ultimoEvento(c.db, 'leads', lead);
    assert.equal(evento?.valor_anterior, 'FRIO');
    assert.equal(evento?.valor_novo, 'QUENTE');
    c.db.close();
  });

  test('a origem registrada duas vezes ao mesmo tempo não cria duas linhas', () => {
    const c = cenarioDuasEmpresas();
    const lead = inserirLead(c.db, 'led_corrida_origem', 'org_a');

    // `registrarOrigem` decide entre `INSERT` e `UPDATE` pela leitura. Com ela
    // fora da transação, duas requisições simultâneas sobre um lead sem origem
    // liam "não existe" e inseriam as duas — duas origens para o mesmo
    // cadastro, com a trilha de uma delas dizendo que partiu do nada.
    const db = comIntercalacao(c.db, () => {
      registrarOrigem(
        c.db,
        c.ctxFlex,
        { leadId: lead, organizacao: 'org_a', canal: 'INDICACAO', campanha: 'da concorrente' },
        CTX_TRILHA,
      );
    });

    const r = registrarOrigem(
      db,
      c.ctxFlex,
      { leadId: lead, organizacao: 'org_a', canal: 'ANUNCIO', campanha: 'desta' },
      CTX_TRILHA,
    );

    assert.equal(r.ok, true);
    const linhas = c.db.query<{ canal: string; campanha: string | null }>(
      'SELECT canal, campanha FROM lead_origens WHERE lead_id = ?',
      [lead],
    );
    assert.equal(linhas.length, 1, 'uma origem por cadastro');
    assert.equal(linhas[0]?.canal, 'ANUNCIO');
    assert.equal(linhas[0]?.campanha, 'desta');

    // E a trilha do segundo registro parte do que a concorrente deixou.
    const canal = c.db
      .query<{ campo: string | null; valor_anterior: string | null; valor_novo: string | null }>(
        `SELECT campo, valor_anterior, valor_novo FROM audit_log
          WHERE entidade = 'lead_origens' AND entidade_id = ? AND campo = 'canal'
          ORDER BY rowid`,
        [lead],
      )
      .at(-1);
    assert.equal(canal?.valor_anterior, 'INDICACAO');
    assert.equal(canal?.valor_novo, 'ANUNCIO');
    c.db.close();
  });

  test('liberar o responsável depois de outra pessoa assumi-lo não grava trilha mentirosa', () => {
    const c = cenarioDuasEmpresas();
    const lead = inserirLead(c.db, 'led_corrida_resp', 'org_a');
    const rita = comercialDaFlex(c.db, 'rita');
    const paulo = comercialDaFlex(c.db, 'paulo');

    atribuirResponsavel(
      c.db,
      c.ctxFlex,
      { leadId: lead, organizacao: 'org_a', responsavelUserId: rita },
      CTX_TRILHA,
    );

    // Esta requisição leu "Rita" e quer liberar o cadastro. Entre a leitura e a
    // escrita, outra passa o cadastro para o Paulo.
    const db = comIntercalacao(c.db, () => {
      atribuirResponsavel(
        c.db,
        c.ctxFlex,
        { leadId: lead, organizacao: 'org_a', responsavelUserId: paulo },
        CTX_TRILHA,
      );
    });

    const r = atribuirResponsavel(
      db,
      c.ctxFlex,
      { leadId: lead, organizacao: 'org_a', responsavelUserId: null },
      CTX_TRILHA,
    );

    // A liberação acontece, mas contra o estado de agora: a trilha diz que
    // saiu do Paulo, e não da Rita. Antes da correção, o evento gravado era
    // `valor_anterior = usr_com_rita` com o cadastro em nome do Paulo.
    assert.equal(r.ok, true);
    assert.equal(atribuicaoAberta(c.db, c.ctxFlex, lead, 'org_a'), null);

    const evento = ultimoEvento(c.db, 'lead_atribuicoes', lead);
    assert.equal(evento?.acao, 'lead.responsavel.liberado');
    assert.equal(evento?.valor_anterior, paulo, 'o dono que de fato perdeu o cadastro');
    assert.equal(evento?.valor_novo, null);
    c.db.close();
  });

  test('trocar o responsável que a concorrente já trocou encerra quem está aberto agora', () => {
    const c = cenarioDuasEmpresas();
    const lead = inserirLead(c.db, 'led_corrida_troca', 'org_a');
    const rita = comercialDaFlex(c.db, 'rita');
    const paulo = comercialDaFlex(c.db, 'paulo');
    const ana = comercialDaFlex(c.db, 'ana');

    atribuirResponsavel(
      c.db,
      c.ctxFlex,
      { leadId: lead, organizacao: 'org_a', responsavelUserId: rita },
      CTX_TRILHA,
    );

    // A requisição leu "Rita" e quer passar para a Ana. A concorrente passa
    // para o Paulo primeiro. Antes da correção, esta função ia encerrar a
    // linha da Rita — já encerrada —, o `INSERT` da Ana encontrava a linha
    // aberta do Paulo e o índice único parcial de `009_crm.sql` estourava:
    // `UNIQUE constraint failed`, 500 cru na tela.
    //
    // A regra depois da correção é "a última escrita vence, com a trilha
    // dizendo a verdade": relendo dentro da transação, a função encerra a
    // linha que está aberta **agora** (a do Paulo) e abre a da Ana.
    const db = comIntercalacao(c.db, () => {
      atribuirResponsavel(
        c.db,
        c.ctxFlex,
        { leadId: lead, organizacao: 'org_a', responsavelUserId: paulo },
        CTX_TRILHA,
      );
    });

    const r = atribuirResponsavel(
      db,
      c.ctxFlex,
      { leadId: lead, organizacao: 'org_a', responsavelUserId: ana },
      CTX_TRILHA,
    );

    assert.deepEqual(r, { ok: true, alterou: true });
    assert.equal(atribuicaoAberta(c.db, c.ctxFlex, lead, 'org_a')?.responsavel_user_id, ana);

    // A invariante que o índice único cobra, e que o 500 anunciava quebrada:
    // nunca duas linhas abertas para o mesmo cadastro.
    const abertas = c.db.query<{ n: number }>(
      'SELECT COUNT(*) AS n FROM lead_atribuicoes WHERE lead_id = ? AND encerrada_em IS NULL',
      [lead],
    );
    assert.equal(abertas[0]?.n, 1);

    // E a trilha diz de quem a Ana recebeu: do Paulo, que era o dono no
    // instante da escrita — não da Rita, que esta requisição havia lido.
    const evento = ultimoEvento(c.db, 'lead_atribuicoes', lead);
    assert.equal(evento?.acao, 'lead.responsavel.atribuido');
    assert.equal(evento?.valor_anterior, paulo);
    assert.equal(evento?.valor_novo, ana);
    c.db.close();
  });

  test('cancelar a tarefa que outra pessoa concluiu registra o estado que de fato havia', () => {
    const c = cenarioDuasEmpresas();
    const lead = inserirLead(c.db, 'led_corrida_tarefa', 'org_a');
    const dono = comercialDaFlex(c.db, 'rita');

    const criada = registrarInteracao(
      c.db,
      c.ctxFlex,
      {
        leadId: lead,
        organizacao: 'org_a',
        tipo: 'TAREFA',
        assunto: 'Ligar para o financeiro',
        agendadaEm: '2026-12-01T12:00:00.000Z',
        tarefaResponsavelUserId: dono,
      },
      CTX_TRILHA,
    );
    assert.equal(criada.ok, true);
    const tarefa = criada.ok ? criada.interacaoId : '';

    // Esta requisição leu `ABERTA` e quer cancelar. Entre a leitura e a
    // escrita, outra conclui a tarefa. Antes da correção, a trilha gravava
    // "de ABERTA para CANCELADA" sobre uma tarefa que estava CONCLUIDA — o
    // bloqueante que a revisão desta mesma tarefa achou no módulo vizinho.
    const db = comIntercalacao(c.db, () => {
      atualizarStatusTarefa(
        c.db,
        c.ctxFlex,
        { leadId: lead, interacaoId: tarefa, organizacao: 'org_a', status: 'CONCLUIDA' },
        CTX_TRILHA,
      );
    });

    const r = atualizarStatusTarefa(
      db,
      c.ctxFlex,
      { leadId: lead, interacaoId: tarefa, organizacao: 'org_a', status: 'CANCELADA' },
      CTX_TRILHA,
    );

    assert.equal(r.ok, true);
    const evento = ultimoEvento(c.db, 'lead_interacoes', tarefa);
    assert.equal(evento?.campo, 'tarefa_status');
    assert.equal(evento?.valor_anterior, 'CONCLUIDA', 'o estado que a escrita substituiu');
    assert.equal(evento?.valor_novo, 'CANCELADA');

    // E o `CHECK` de `009_crm.sql` continua respeitado: tarefa que não está
    // concluída não guarda data de conclusão.
    const linha = c.db.one<{ tarefa_status: string; concluida_em: string | null }>(
      'SELECT tarefa_status, concluida_em FROM lead_interacoes WHERE id = ?',
      [tarefa],
    );
    assert.equal(linha?.tarefa_status, 'CANCELADA');
    assert.equal(linha?.concluida_em, null);
    c.db.close();
  });

  test('a etapa do funil não volta atrás com a trilha apontando o estado velho', () => {
    const c = cenarioDuasEmpresas();
    const lead = inserirLead(c.db, 'led_corrida_etapa', 'org_a');

    // Esta requisição leu `ENVIADO` e quer mover para `EM_ANALISE`. A
    // concorrente move para `EM_ANALISE` primeiro; mover de novo para a mesma
    // etapa não é transição, então a função relê e reconhece que não há
    // mudança — em vez de gravar um evento "de ENVIADO para EM_ANALISE" sobre
    // um lead que já estava em análise.
    const db = comIntercalacao(c.db, () => {
      moverEtapa(c.db, c.ctxFlex, { leadId: lead, organizacao: 'org_a', para: 'EM_ANALISE' }, CTX_TRILHA);
    });

    const r = moverEtapa(
      db,
      c.ctxFlex,
      { leadId: lead, organizacao: 'org_a', para: 'EM_ANALISE' },
      CTX_TRILHA,
    );

    assert.deepEqual(r, { ok: true, alterou: false, status: 'EM_ANALISE' });
    const eventos = c.db.query<{ n: number }>(
      `SELECT COUNT(*) AS n FROM audit_log
        WHERE entidade = 'leads' AND entidade_id = ? AND campo = 'status'`,
      [lead],
    );
    assert.equal(eventos[0]?.n, 1, 'uma mudança de etapa, não duas');
    c.db.close();
  });
});
