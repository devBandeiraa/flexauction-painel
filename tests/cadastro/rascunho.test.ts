/**
 * Rascunho do cadastro (seções 4.1 e 4.6, tarefa 2.8).
 *
 * O que estes testes protegem:
 *   1. o que foi digitado e não passou pela validação sobrevive a fechar a aba;
 *   2. o tenant vem da sessão: o rascunho da org B não é lido nem escrito pela
 *      org A, mesmo passando o id do lead da outra;
 *   3. cadastro enviado não aceita mais rascunho;
 *   4. a trilha guarda o ato e a quantidade de campos, nunca os valores;
 *   5. requisição forjada não enche a tabela (teto de campo, de quantidade e de
 *      JSON) e JSON corrompido no banco não derruba a leitura;
 *   6. o vínculo com quem preencheu: a tela sabe quando foi outra pessoa da
 *      empresa que mexeu por último.
 */
import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { bancoMigrado } from '../ajuda/banco.ts';
import type { Banco } from '../../lib/db/driver.ts';
import { criarSessao } from '../../lib/auth/sessao.ts';
import { contextoDaSessao, type Contexto } from '../../lib/tenant/contexto.ts';
import { criarContaRepresentante } from '../../lib/cadastro/conta-representante.ts';
import { documentoLegal } from '../../lib/dominio/legal.ts';
import { novoId } from '../../lib/dominio/id.ts';
import { definirEscritor } from '../../lib/log.ts';
import {
  ACAO_RASCUNHO,
  autorDoRascunho,
  camposDaEtapa,
  descartarRascunho,
  lerRascunho,
  LIMITE_RASCUNHO,
  salvarRascunho,
} from '../../lib/cadastro/rascunho.ts';

definirEscritor(() => {});

const T0 = new Date('2026-11-25T12:00:00.000Z');
const T1 = new Date('2026-11-25T13:30:00.000Z');

function ator(userId: string, email: string) {
  return { tipo: 'USUARIO' as const, userId, email };
}
const ORIGEM = { area: 'CENTRAL' as const, ip: '203.0.113.7', userAgent: 'Mozilla/5.0' };

type Cenario = {
  db: Banco;
  ctx: Contexto;
  leadId: string;
  orgId: string;
  userId: string;
  contexto: { ator: ReturnType<typeof ator>; origem: typeof ORIGEM; agora: Date };
};

/** Conta do passo 1 e sessão de cliente: cadastro aberto de verdade. */
function cenario(
  nome = 'Ana Pereira',
  email = 'ana@alfaleiloes.test',
  razaoSocial = 'Alfa Leilões Ltda',
  cnpj = '11.222.333/0001-81',
  db = bancoMigrado(),
): Cenario {
  const criacao = criarContaRepresentante(
    db,
    {
      nome,
      email,
      telefone: '(41) 99999-8888',
      cargo: 'REPRESENTANTE_LEGAL',
      senha: 'SenhaBoaDeTeste!2026',
      razaoSocial,
      cnpj,
      aceitouAviso: true,
      versaoAviso: documentoLegal('AVISO_CADASTRO').versao,
    },
    { origem: { area: 'PUBLICO' }, agora: T0 },
  );
  assert.equal(criacao.ok, true);
  if (!criacao.ok) throw new Error('cenário inválido');

  const sessao = criarSessao(
    db,
    { userId: criacao.userId, escopo: 'CLIENTE', organizationId: criacao.organizationId },
    T0,
  );
  return {
    db,
    ctx: contextoDaSessao(db, sessao.sessao),
    leadId: criacao.leadId,
    orgId: criacao.organizationId,
    userId: criacao.userId,
    contexto: { ator: ator(criacao.userId, email), origem: ORIGEM, agora: T1 },
  };
}

describe('salvar e retomar o rascunho', () => {
  test('o passo 1 deixa o rascunho vazio, e salvar guarda o que foi digitado', () => {
    const { db, ctx, leadId, contexto } = cenario();

    const inicial = lerRascunho(db, ctx, leadId);
    assert.ok(inicial, 'o passo 1 cria a linha do rascunho');
    assert.deepEqual(inicial.dados, {});
    assert.equal(inicial.etapaAtual, 'empresa');

    // Dado que a validação do lead recusaria: CEP incompleto, e-mail pela
    // metade. É exatamente o que precisa sobreviver.
    const r = salvarRascunho(
      db,
      ctx,
      { etapa: 'empresa', campos: { cep: '8001', emailGeral: 'contato@', logradouro: 'Rua XV' } },
      contexto,
    );
    assert.deepEqual(r, { ok: true, etapa: 'empresa', campos: 3, vazio: false });

    const lido = lerRascunho(db, ctx, leadId);
    assert.deepEqual(camposDaEtapa(lido, 'empresa'), {
      cep: '8001',
      emailGeral: 'contato@',
      logradouro: 'Rua XV',
    });
    assert.equal(lido?.atualizadoEm, T1.toISOString());
  });

  test('salvar de novo substitui a etapa e preserva as outras', () => {
    const { db, ctx, leadId, contexto } = cenario();

    salvarRascunho(db, ctx, { etapa: 'empresa', campos: { cep: '8001' } }, contexto);
    salvarRascunho(db, ctx, { etapa: 'questionario', campos: { usuarios: '12' } }, contexto);
    salvarRascunho(db, ctx, { etapa: 'empresa', campos: { cep: '80010-010' } }, contexto);

    const lido = lerRascunho(db, ctx, leadId);
    assert.deepEqual(camposDaEtapa(lido, 'empresa'), { cep: '80010-010' });
    assert.deepEqual(camposDaEtapa(lido, 'questionario'), { usuarios: '12' });
    assert.equal(lido?.etapaAtual, 'empresa');
  });

  test('campo vazio não é rascunho: formulário em branco não cria o que retomar', () => {
    const { db, ctx, leadId, contexto } = cenario();

    const r = salvarRascunho(
      db,
      ctx,
      { etapa: 'empresa', campos: { cep: '', logradouro: '   ', numero: '' } },
      contexto,
    );
    assert.equal(r.ok && r.vazio, true);
    assert.deepEqual(lerRascunho(db, ctx, leadId)?.dados, {});
  });

  test('esvaziar o formulário descarta a etapa que estava guardada', () => {
    const { db, ctx, leadId, contexto } = cenario();

    salvarRascunho(db, ctx, { etapa: 'empresa', campos: { cep: '8001' } }, contexto);
    salvarRascunho(db, ctx, { etapa: 'empresa', campos: { cep: '' } }, contexto);

    assert.deepEqual(camposDaEtapa(lerRascunho(db, ctx, leadId), 'empresa'), {});
  });

  test('o espaço de sobra sai, o texto da pessoa fica como está', () => {
    const { db, ctx, leadId, contexto } = cenario();
    salvarRascunho(
      db,
      ctx,
      { etapa: 'empresa', campos: { representantePoderes: '  Assina em conjunto\ncom o sócio  ' } },
      contexto,
    );
    assert.equal(
      camposDaEtapa(lerRascunho(db, ctx, leadId), 'empresa').representantePoderes,
      'Assina em conjunto\ncom o sócio',
    );
  });
});

describe('descartar o rascunho', () => {
  test('descartar uma etapa deixa as outras de pé', () => {
    const { db, ctx, leadId, contexto } = cenario();
    salvarRascunho(db, ctx, { etapa: 'empresa', campos: { cep: '8001' } }, contexto);
    salvarRascunho(db, ctx, { etapa: 'questionario', campos: { usuarios: '12' } }, contexto);

    const r = descartarRascunho(db, ctx, { etapa: 'empresa' }, contexto);
    assert.deepEqual(r, { ok: true, descartou: true });

    const lido = lerRascunho(db, ctx, leadId);
    assert.deepEqual(camposDaEtapa(lido, 'empresa'), {});
    assert.deepEqual(camposDaEtapa(lido, 'questionario'), { usuarios: '12' });
  });

  test('descartar sem etapa limpa o rascunho inteiro (é o que o envio faz)', () => {
    const { db, ctx, leadId, contexto } = cenario();
    salvarRascunho(db, ctx, { etapa: 'empresa', campos: { cep: '8001' } }, contexto);
    salvarRascunho(db, ctx, { etapa: 'questionario', campos: { usuarios: '12' } }, contexto);

    assert.deepEqual(descartarRascunho(db, ctx, {}, contexto), { ok: true, descartou: true });
    assert.deepEqual(lerRascunho(db, ctx, leadId)?.dados, {});
  });

  test('descartar o que não existe não é erro nem gera linha de auditoria', () => {
    const { db, ctx, orgId, contexto } = cenario();
    const antes = db.one<{ total: number }>('SELECT COUNT(*) AS total FROM audit_log', []);

    assert.deepEqual(descartarRascunho(db, ctx, { etapa: 'empresa' }, contexto), {
      ok: true,
      descartou: false,
    });

    const depois = db.one<{ total: number }>('SELECT COUNT(*) AS total FROM audit_log', []);
    assert.equal(depois?.total, antes?.total);
    assert.ok(orgId);
  });
});

describe('cadastro enviado não aceita rascunho', () => {
  function enviar(db: Banco, leadId: string) {
    db.run(
      `UPDATE leads SET status = 'ENVIADO', status_em = ?, enviado_em = ?, protocolo = ?
        WHERE id = ?`,
      [T1.toISOString(), T1.toISOString(), 'FX-2026-0001', leadId],
    );
  }

  test('salvar é recusado com motivo próprio e registra a recusa', () => {
    const { db, ctx, leadId, contexto } = cenario();
    enviar(db, leadId);

    const r = salvarRascunho(db, ctx, { etapa: 'empresa', campos: { cep: '8001' } }, contexto);
    assert.deepEqual(r, { ok: false, motivo: 'cadastro_enviado' });

    const evento = db.one<{ acao: string }>(
      'SELECT acao FROM audit_log WHERE acao = ? ORDER BY ocorrido_em DESC LIMIT 1',
      [ACAO_RASCUNHO.recusado],
    );
    assert.equal(evento?.acao, ACAO_RASCUNHO.recusado);
    assert.deepEqual(camposDaEtapa(lerRascunho(db, ctx, leadId), 'empresa'), {});
  });

  test('sem cadastro aberto, salvar devolve sem_cadastro', () => {
    const { db, ctx, leadId, contexto } = cenario();
    // Arquivado sai da regra de "cadastro aberto". O CHECK da migração exige
    // data de envio e protocolo para todo status fora de RASCUNHO.
    db.run(
      `UPDATE leads SET status = 'ARQUIVADO', status_em = ?, enviado_em = ?, protocolo = ?
        WHERE id = ?`,
      [T1.toISOString(), T1.toISOString(), 'FX-2026-0002', leadId],
    );
    assert.deepEqual(salvarRascunho(db, ctx, { etapa: 'empresa', campos: { cep: '1' } }, contexto), {
      ok: false,
      motivo: 'sem_cadastro',
    });
  });
});

describe('isolamento entre empresas', () => {
  test('a org A não lê nem escreve o rascunho da org B', () => {
    const a = cenario();
    const b = cenario(
      'Bruno Costa',
      'bruno@betaleiloes.test',
      'Beta Leilões Ltda',
      '45.283.163/0001-67',
      a.db,
    );
    assert.notEqual(a.orgId, b.orgId);

    salvarRascunho(a.db, a.ctx, { etapa: 'empresa', campos: { cep: '80010-010' } }, a.contexto);
    salvarRascunho(b.db, b.ctx, { etapa: 'empresa', campos: { cep: '01310-100' } }, b.contexto);

    // Leitura com o id do lead da outra empresa: o filtro é da organização da
    // sessão, então o id alheio não acha nada.
    assert.equal(lerRascunho(a.db, a.ctx, b.leadId), null);
    assert.equal(lerRascunho(b.db, b.ctx, a.leadId), null);

    // E cada uma continua vendo só o que escreveu.
    assert.deepEqual(camposDaEtapa(lerRascunho(a.db, a.ctx, a.leadId), 'empresa'), {
      cep: '80010-010',
    });
    assert.deepEqual(camposDaEtapa(lerRascunho(b.db, b.ctx, b.leadId), 'empresa'), {
      cep: '01310-100',
    });

    // Descartar na org A não toca o rascunho da org B.
    descartarRascunho(a.db, a.ctx, {}, a.contexto);
    assert.deepEqual(camposDaEtapa(lerRascunho(b.db, b.ctx, b.leadId), 'empresa'), {
      cep: '01310-100',
    });
  });

  test('o autor do rascunho não atravessa organização', () => {
    const a = cenario();
    const b = cenario(
      'Bruno Costa',
      'bruno@betaleiloes.test',
      'Beta Leilões Ltda',
      '45.283.163/0001-67',
      a.db,
    );
    salvarRascunho(b.db, b.ctx, { etapa: 'empresa', campos: { cep: '01310-100' } }, b.contexto);

    // Rascunho da org B, lido com o contexto da org A: o JOIN com memberships
    // não encontra o usuário de B dentro de A, então não há nome a mostrar.
    const rascunhoDeB = lerRascunho(b.db, b.ctx, b.leadId);
    assert.ok(rascunhoDeB);
    assert.equal(autorDoRascunho(a.db, a.ctx, rascunhoDeB), null);
  });
});

describe('vínculo com quem preencheu', () => {
  test('a própria pessoa não vira aviso; outra pessoa da empresa, sim', () => {
    const { db, ctx, leadId, orgId, contexto } = cenario();
    salvarRascunho(db, ctx, { etapa: 'empresa', campos: { cep: '8001' } }, contexto);

    // Quem salvou foi quem está olhando: nada a avisar.
    assert.equal(autorDoRascunho(db, ctx, lerRascunho(db, ctx, leadId)), null);

    // Segunda pessoa da mesma empresa, com vínculo ativo.
    const outroId = novoId('usr');
    db.run(
      `INSERT INTO users (id, escopo, nome, email, senha_hash, criado_em, atualizado_em)
       VALUES (?, 'CLIENTE', 'Marina Duarte', 'marina@alfaleiloes.test', 'x', ?, ?)`,
      [outroId, T0.toISOString(), T0.toISOString()],
    );
    db.run(
      `INSERT INTO memberships (id, user_id, organization_id, role_id, criado_em, atualizado_em)
       VALUES (?, ?, ?, 'rol_cli_admin', ?, ?)`,
      [novoId('mem'), outroId, orgId, T0.toISOString(), T0.toISOString()],
    );
    db.run('UPDATE cadastro_rascunhos SET atualizado_por_user_id = ? WHERE lead_id = ?', [
      outroId,
      leadId,
    ]);

    assert.equal(autorDoRascunho(db, ctx, lerRascunho(db, ctx, leadId)), 'Marina Duarte');
  });

  test('rascunho sem autor e rascunho nulo não quebram a tela', () => {
    const { db, ctx, leadId } = cenario();
    db.run('UPDATE cadastro_rascunhos SET atualizado_por_user_id = NULL WHERE lead_id = ?', [
      leadId,
    ]);
    assert.equal(autorDoRascunho(db, ctx, lerRascunho(db, ctx, leadId)), null);
    assert.equal(autorDoRascunho(db, ctx, null), null);
  });
});

describe('a trilha guarda o ato, não o conteúdo', () => {
  test('o evento tem autor, origem e quantidade de campos, e nenhum valor digitado', () => {
    const { db, ctx, orgId, userId, contexto } = cenario();
    salvarRascunho(
      db,
      ctx,
      { etapa: 'empresa', campos: { cep: '80010-010', representanteCpf: '529.982.247-25' } },
      contexto,
    );

    const evento = db.one<{
      ator_user_id: string;
      organization_id: string;
      acao: string;
      entidade: string;
      campo: string | null;
      detalhe: string | null;
      valor_anterior: string | null;
      valor_novo: string | null;
      origem_ip: string | null;
    }>('SELECT * FROM audit_log WHERE acao = ? ORDER BY ocorrido_em DESC LIMIT 1', [
      ACAO_RASCUNHO.salvo,
    ]);

    assert.ok(evento);
    assert.equal(evento.ator_user_id, userId);
    assert.equal(evento.organization_id, orgId);
    assert.equal(evento.entidade, 'cadastro_rascunhos');
    assert.equal(evento.campo, 'empresa');
    assert.equal(evento.origem_ip, '203.0.113.7');
    assert.deepEqual(JSON.parse(evento.detalhe ?? '{}'), { etapa: 'empresa', campos: 2 });
    assert.equal(evento.valor_anterior, null);
    assert.equal(evento.valor_novo, null);

    // A varredura é na linha inteira: nenhum valor digitado pode aparecer em
    // nenhuma coluna da trilha, nem o CEP nem o número do CPF.
    const linha = JSON.stringify(evento);
    assert.ok(!linha.includes('80010-010'), 'o CEP digitado vazou para a trilha');
    assert.ok(!linha.includes('529.982.247-25'), 'o CPF digitado vazou para a trilha');
    assert.ok(!linha.includes('52998224725'), 'o CPF digitado vazou para a trilha');
  });
});

describe('requisição forjada e banco corrompido', () => {
  test('campo acima do teto recusa o salvamento em vez de cortar o texto', () => {
    const { db, ctx, leadId, contexto } = cenario();
    const r = salvarRascunho(
      db,
      ctx,
      { etapa: 'empresa', campos: { representantePoderes: 'x'.repeat(LIMITE_RASCUNHO.campo + 1) } },
      contexto,
    );
    assert.deepEqual(r, { ok: false, motivo: 'rascunho_grande' });
    assert.deepEqual(camposDaEtapa(lerRascunho(db, ctx, leadId), 'empresa'), {});
  });

  test('campos demais recusam o salvamento', () => {
    const { db, ctx, contexto } = cenario();
    const campos: Record<string, string> = {};
    for (let i = 0; i <= LIMITE_RASCUNHO.campos; i += 1) campos[`campo${i}`] = 'v';
    assert.deepEqual(salvarRascunho(db, ctx, { etapa: 'empresa', campos }, contexto), {
      ok: false,
      motivo: 'rascunho_grande',
    });
  });

  test('nome de campo fora do padrão é ignorado', () => {
    const { db, ctx, leadId, contexto } = cenario();
    salvarRascunho(
      db,
      ctx,
      {
        etapa: 'empresa',
        campos: { cep: '8001', 'cep; DROP TABLE leads': 'x', '': 'y', _oculto: 'z' },
      },
      contexto,
    );
    assert.deepEqual(camposDaEtapa(lerRascunho(db, ctx, leadId), 'empresa'), { cep: '8001' });
    // A tabela continua lá: o nome de campo nunca vira SQL.
    assert.ok(db.one<{ total: number }>('SELECT COUNT(*) AS total FROM leads', []));
  });

  test('JSON corrompido no banco devolve rascunho vazio, não exceção', () => {
    const { db, ctx, leadId } = cenario();
    db.run('UPDATE cadastro_rascunhos SET dados = ?, etapas_concluidas = ? WHERE lead_id = ?', [
      '{isto não é json',
      'nem isto',
      leadId,
    ]);
    const lido = lerRascunho(db, ctx, leadId);
    assert.deepEqual(lido?.dados, {});
    assert.deepEqual(lido?.etapasConcluidas, []);
  });

  test('etapa desconhecida e valor não textual no banco são descartados na leitura', () => {
    const { db, ctx, leadId } = cenario();
    db.run('UPDATE cadastro_rascunhos SET dados = ?, etapa_atual = ? WHERE lead_id = ?', [
      JSON.stringify({ empresa: { cep: '8001', numero: 12 }, inventada: { x: 'y' } }),
      'inventada',
      leadId,
    ]);
    const lido = lerRascunho(db, ctx, leadId);
    assert.deepEqual(lido?.dados, { empresa: { cep: '8001' } });
    assert.equal(lido?.etapaAtual, 'empresa');
  });
});
