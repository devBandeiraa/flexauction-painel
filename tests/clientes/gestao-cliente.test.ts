/**
 * Promoção a cliente e mudança de estado do cliente (tarefa 3.8).
 *
 * O que estes testes cobram, em ordem de importância:
 *
 *  1. **promover não libera e não promove acesso**: o estado continua
 *     PROSPECT, nenhum vínculo nasce, nenhum contrato aparece;
 *  2. só cadastro GANHO vira cliente;
 *  3. a ficha recebe os dados validados do lead, e o CPF não é copiado;
 *  4. transição inválida é recusada, suspensão sem motivo é recusada, e
 *     quem nunca foi promovido não sai de PROSPECT;
 *  5. cada mudança deixa linha de histórico e trilha de auditoria, e as duas
 *     caem juntas se o banco recusar o UPDATE;
 *  6. empresa nenhuma alcança o dado da outra, nem com o id na mão.
 */
import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { cenarioDuasEmpresas, ctxComPapel, T0, type Cenario } from '../ajuda/cenario.ts';
import {
  promoverLeadACliente,
  mudarStatusCliente,
  clienteDaEquipe,
  historicoDeStatus,
  ACAO_CLIENTE,
  LIMITE_MOTIVO_STATUS,
  LIMITE_NOTA_INTERNA,
} from '../../lib/clientes/gestao-cliente.ts';
import { AcessoCruzadoError } from '../../lib/tenant/contexto.ts';
import { repositorio } from '../../lib/db/repositorio.ts';
import { PermissaoNegadaError } from '../../lib/auth/rbac.ts';
import { ATOR_SISTEMA, ORIGEM_SISTEMA } from '../../lib/auditoria.ts';
import type { Banco } from '../../lib/db/driver.ts';
import type { Contexto } from '../../lib/tenant/contexto.ts';

const AGORA = T0.toISOString();
const DEPOIS = new Date('2026-11-26T15:00:00.000Z');

const CTX_CLIENTE = {
  ator: { tipo: 'USUARIO' as const, userId: 'usr_f', nome: 'Caio (Flex)', email: 'caio@flex.test' },
  origem: { area: 'PAINEL' as const, ip: '203.0.113.7', userAgent: 'teste' },
  agora: DEPOIS,
};

/** Cadastro ganho em Alfa, com contato financeiro e técnico. */
function comLeadGanho(c: Cenario, organizacao = 'org_a', leadId = 'led_1'): void {
  c.db.run(
    `INSERT INTO leads (
       id, organization_id, protocolo, status, status_em, enviado_em,
       razao_social, nome_fantasia, cnpj, inscricao_estadual, inscricao_municipal,
       cep, logradouro, numero, complemento, bairro, cidade, uf,
       site, email_geral, telefone_geral,
       representante_nome, representante_cpf, representante_cargo, representante_poderes,
       criado_em, atualizado_em
     ) VALUES (?, ?, ?, 'GANHO', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    [
      leadId,
      organizacao,
      `FX-2026-${leadId.toUpperCase()}`,
      AGORA,
      AGORA,
      'Alfa Leilões e Gestão Patrimonial Ltda',
      'Alfa Leilões',
      '11111111000191',
      '123456789',
      '987654321',
      '01310100',
      'Avenida Paulista',
      '1578',
      'Conjunto 42',
      'Bela Vista',
      'São Paulo',
      'SP',
      'https://alfa.test',
      'contato@alfa.test',
      '1133334444',
      'Dóris Nascimento Façanha',
      '39053344705',
      'Sócia-administradora',
      'Procuração pública de 12/03/2024, poderes de representação isolada.',
      AGORA,
      AGORA,
    ],
  );
  // A ficha chega ao envio com a razão social do cadastro: enquanto o cadastro
  // é rascunho, `salvarDadosEmpresa` grava os dois lados (comentário de
  // `dados-empresa.ts`). O cenário reproduz isso porque a promoção passou a
  // preservar o valor da ficha (tarefa 4.4): sem a sincronização, este apoio
  // montaria uma divergência que a operação real não produz.
  c.db.run('UPDATE organizations SET razao_social = ?, nome_fantasia = ? WHERE id = ?', [
    'Alfa Leilões e Gestão Patrimonial Ltda',
    'Alfa Leilões',
    organizacao,
  ]);
  c.db.run(
    `INSERT INTO lead_contatos (id, organization_id, lead_id, tipo, nome, email, telefone, cargo, criado_em, atualizado_em) VALUES
       (?, ?, ?, 'FINANCEIRO', 'Carla Ribeiro', 'carla@alfa.test', '1133334445', 'Gerente financeira', ?, ?),
       (?, ?, ?, 'TECNICO',    'Davi Moreira',  'davi@alfa.test',  '1133334446', 'Coordenador de TI',  ?, ?)`,
    [
      `ctt_${leadId}_fin`,
      organizacao,
      leadId,
      AGORA,
      AGORA,
      `ctt_${leadId}_tec`,
      organizacao,
      leadId,
      AGORA,
      AGORA,
    ],
  );
}

/** Promove e leva o cliente até o estado pedido, pelo caminho válido. */
function levarAte(c: Cenario, destino: 'EM_IMPLANTACAO' | 'ATIVO', organizacao = 'org_a'): void {
  const r = promoverLeadACliente(
    c.db,
    c.ctxFlex,
    { leadId: 'led_1', organizacao },
    CTX_CLIENTE,
  );
  assert.deepEqual(r, { ok: true, alterou: true });
  passo(c, 'EM_IMPLANTACAO', organizacao, new Date('2026-11-26T16:00:00.000Z'));
  if (destino === 'ATIVO') {
    passo(c, 'ATIVO', organizacao, new Date('2026-11-26T17:00:00.000Z'));
  }
}

function passo(
  c: Cenario,
  para: 'EM_IMPLANTACAO' | 'ATIVO' | 'SUSPENSO' | 'ENCERRADO',
  organizacao: string,
  agora: Date,
  motivo?: string,
): void {
  const r = mudarStatusCliente(
    c.db,
    c.ctxFlex,
    { organizacao, para, motivo },
    { ...CTX_CLIENTE, agora },
  );
  assert.deepEqual(r, { ok: true, alterou: true }, `falhou ao ir para ${para}: ${JSON.stringify(r)}`);
}

function status(db: Banco, organizacao = 'org_a'): string {
  return (
    db.one<{ status: string }>('SELECT status FROM organizations WHERE id = ?', [organizacao])
      ?.status ?? '(sem linha)'
  );
}

function eventos(db: Banco, acao: string): number {
  return (
    db.one<{ n: number }>('SELECT COUNT(*) AS n FROM audit_log WHERE acao = ?', [acao])?.n ?? 0
  );
}

describe('promoverLeadACliente — o que ela não faz', () => {
  test('o estado continua PROSPECT: cadastro não é contratação', () => {
    const c = cenarioDuasEmpresas();
    comLeadGanho(c);
    const r = promoverLeadACliente(c.db, c.ctxFlex, { leadId: 'led_1', organizacao: 'org_a' }, CTX_CLIENTE);
    assert.deepEqual(r, { ok: true, alterou: true });
    assert.equal(status(c.db), 'PROSPECT');
    assert.equal(
      c.db.one<{ n: number }>('SELECT COUNT(*) AS n FROM organization_status_transicoes')?.n,
      0,
      'promover não é transição de estado',
    );
  });

  test('nenhum vínculo de usuário nasce da promoção', () => {
    const c = cenarioDuasEmpresas();
    comLeadGanho(c);
    const antes = c.db.one<{ n: number }>('SELECT COUNT(*) AS n FROM memberships')?.n ?? 0;
    promoverLeadACliente(c.db, c.ctxFlex, { leadId: 'led_1', organizacao: 'org_a' }, CTX_CLIENTE);
    assert.equal(c.db.one<{ n: number }>('SELECT COUNT(*) AS n FROM memberships')?.n, antes);
  });

  test('o CPF do representante não é copiado para a ficha', () => {
    const c = cenarioDuasEmpresas();
    comLeadGanho(c);
    promoverLeadACliente(c.db, c.ctxFlex, { leadId: 'led_1', organizacao: 'org_a' }, CTX_CLIENTE);
    const linhas = c.db.query<Record<string, string | null>>(
      "SELECT * FROM organizations WHERE id = 'org_a'",
    );
    for (const [coluna, valor] of Object.entries(linhas[0] ?? {})) {
      assert.ok(
        valor !== '39053344705',
        `o CPF do representante apareceu em organizations.${coluna}`,
      );
    }
  });

  test('a trilha da promoção não grava o CPF em valor nenhum', () => {
    const c = cenarioDuasEmpresas();
    comLeadGanho(c);
    promoverLeadACliente(c.db, c.ctxFlex, { leadId: 'led_1', organizacao: 'org_a' }, CTX_CLIENTE);
    const trilha = c.db.query<{ valor_novo: string | null; detalhe: string | null }>(
      'SELECT valor_novo, detalhe FROM audit_log',
    );
    for (const linha of trilha) {
      assert.ok(!(linha.valor_novo ?? '').includes('39053344705'));
      assert.ok(!(linha.detalhe ?? '').includes('39053344705'));
    }
  });
});

describe('promoverLeadACliente — regras', () => {
  test('só cadastro GANHO vira cliente', () => {
    for (const s of ['ENVIADO', 'EM_ANALISE', 'QUALIFICADO', 'PROPOSTA', 'NEGOCIACAO', 'PERDIDO']) {
      const c = cenarioDuasEmpresas();
      comLeadGanho(c);
      // PERDIDO exige motivo (gatilho de 009): usa o vocabulário da migração.
      if (s === 'PERDIDO') {
        const motivo = c.db.one<{ id: string }>('SELECT id FROM motivos_perda LIMIT 1');
        c.db.run('UPDATE leads SET status = ?, motivo_perda_id = ?, motivo_perda_detalhe = ? WHERE id = ?', [
          s,
          motivo?.id ?? null,
          'Detalhe do teste.',
          'led_1',
        ]);
      } else {
        c.db.run('UPDATE leads SET status = ? WHERE id = ?', [s, 'led_1']);
      }
      const r = promoverLeadACliente(
        c.db,
        c.ctxFlex,
        { leadId: 'led_1', organizacao: 'org_a' },
        CTX_CLIENTE,
      );
      assert.deepEqual(r, { ok: false, motivo: 'lead_nao_ganho' }, `${s} não deveria promover`);
      assert.equal(
        c.db.one<{ cliente_desde: string | null }>(
          "SELECT cliente_desde FROM organizations WHERE id = 'org_a'",
        )?.cliente_desde,
        null,
      );
    }
  });

  test('a ficha recebe os dados validados do lead', () => {
    const c = cenarioDuasEmpresas();
    comLeadGanho(c);
    promoverLeadACliente(c.db, c.ctxFlex, { leadId: 'led_1', organizacao: 'org_a' }, CTX_CLIENTE);
    const ficha = c.db.one<Record<string, string | null>>(
      "SELECT * FROM organizations WHERE id = 'org_a'",
    );
    assert.equal(ficha?.razao_social, 'Alfa Leilões e Gestão Patrimonial Ltda');
    assert.equal(ficha?.nome_fantasia, 'Alfa Leilões');
    assert.equal(ficha?.cep, '01310100');
    assert.equal(ficha?.logradouro, 'Avenida Paulista');
    assert.equal(ficha?.uf, 'SP');
    assert.equal(ficha?.email_geral, 'contato@alfa.test');
    assert.equal(ficha?.representante_nome, 'Dóris Nascimento Façanha');
    assert.equal(ficha?.representante_cargo, 'Sócia-administradora');
    assert.equal(ficha?.cliente_desde, DEPOIS.toISOString());
    assert.equal(ficha?.lead_origem_id, 'led_1');
  });

  test('os contatos do cadastro são copiados, com a origem registrada', () => {
    const c = cenarioDuasEmpresas();
    comLeadGanho(c);
    promoverLeadACliente(c.db, c.ctxFlex, { leadId: 'led_1', organizacao: 'org_a' }, CTX_CLIENTE);
    const contatos = c.db.query<{ tipo: string; nome: string; origem_lead_contato_id: string }>(
      "SELECT tipo, nome, origem_lead_contato_id FROM organization_contatos WHERE organization_id = 'org_a' ORDER BY tipo",
    );
    assert.deepEqual(
      contatos.map((x) => [x.tipo, x.nome, x.origem_lead_contato_id]),
      [
        ['FINANCEIRO', 'Carla Ribeiro', 'ctt_led_1_fin'],
        ['TECNICO', 'Davi Moreira', 'ctt_led_1_tec'],
      ],
    );
  });

  test('contato do cadastro excluído não é copiado', () => {
    const c = cenarioDuasEmpresas();
    comLeadGanho(c);
    c.db.run("UPDATE lead_contatos SET excluido_em = ? WHERE id = 'ctt_led_1_tec'", [AGORA]);
    promoverLeadACliente(c.db, c.ctxFlex, { leadId: 'led_1', organizacao: 'org_a' }, CTX_CLIENTE);
    assert.equal(
      c.db.one<{ n: number }>(
        "SELECT COUNT(*) AS n FROM organization_contatos WHERE organization_id = 'org_a'",
      )?.n,
      1,
    );
  });

  test('promover duas vezes não sobrescreve a ficha corrigida pela equipe', () => {
    const c = cenarioDuasEmpresas();
    comLeadGanho(c);
    promoverLeadACliente(c.db, c.ctxFlex, { leadId: 'led_1', organizacao: 'org_a' }, CTX_CLIENTE);
    c.db.run("UPDATE organizations SET logradouro = 'Rua corrigida pela equipe' WHERE id = 'org_a'");

    const r = promoverLeadACliente(
      c.db,
      c.ctxFlex,
      { leadId: 'led_1', organizacao: 'org_a' },
      CTX_CLIENTE,
    );
    assert.deepEqual(r, { ok: false, motivo: 'ja_promovido' });
    assert.equal(
      c.db.one<{ logradouro: string }>("SELECT logradouro FROM organizations WHERE id = 'org_a'")
        ?.logradouro,
      'Rua corrigida pela equipe',
    );
    assert.equal(
      c.db.one<{ n: number }>(
        "SELECT COUNT(*) AS n FROM organization_contatos WHERE organization_id = 'org_a'",
      )?.n,
      2,
      'a segunda promoção não pode duplicar contato',
    );
  });

  test('a promoção não apaga o que a equipe já escreveu na ficha', () => {
    const c = cenarioDuasEmpresas();
    comLeadGanho(c);
    // Campos que o cadastro não trouxe e a equipe preencheu antes da promoção.
    c.db.run("UPDATE leads SET site = NULL, cidade = NULL WHERE id = 'led_1'");
    c.db.run(
      "UPDATE organizations SET site = 'https://alfa-antigo.test', cidade = 'Campinas' WHERE id = 'org_a'",
    );

    promoverLeadACliente(c.db, c.ctxFlex, { leadId: 'led_1', organizacao: 'org_a' }, CTX_CLIENTE);

    const ficha = c.db.one<{ site: string | null; cidade: string | null; uf: string | null }>(
      "SELECT site, cidade, uf FROM organizations WHERE id = 'org_a'",
    );
    assert.equal(ficha?.site, 'https://alfa-antigo.test', 'o nulo do cadastro não apaga a ficha');
    assert.equal(ficha?.cidade, 'Campinas');
    assert.equal(ficha?.uf, 'SP', 'e o que o cadastro trouxe continua entrando');
  });

  test('a promoção é um ato só: se o banco recusar, nada sobra', () => {
    const c = cenarioDuasEmpresas();
    comLeadGanho(c);
    const trilhaAntes =
      c.db.one<{ n: number }>('SELECT COUNT(*) AS n FROM audit_log')?.n ?? 0;

    // Força a recusa no último passo da transação, com um gatilho temporário
    // sobre a tabela de contatos. É a única maneira honesta de provar a
    // atomicidade que o cabeçalho deste arquivo afirma cobrir (achado 8).
    c.db.exec(`
      CREATE TRIGGER trg_teste_recusa_contato
      BEFORE INSERT ON organization_contatos
      BEGIN SELECT RAISE(ABORT, 'recusa de teste'); END
    `);
    assert.throws(
      () => promoverLeadACliente(c.db, c.ctxFlex, { leadId: 'led_1', organizacao: 'org_a' }, CTX_CLIENTE),
      /recusa de teste/,
    );
    c.db.exec('DROP TRIGGER trg_teste_recusa_contato');

    const ficha = c.db.one<{ cliente_desde: string | null; logradouro: string | null }>(
      "SELECT cliente_desde, logradouro FROM organizations WHERE id = 'org_a'",
    );
    assert.equal(ficha?.cliente_desde, null, 'a ficha não ficou meio promovida');
    assert.equal(ficha?.logradouro, null);
    assert.equal(
      c.db.one<{ n: number }>('SELECT COUNT(*) AS n FROM audit_log')?.n,
      trilhaAntes,
      'a trilha caiu junto com a escrita que ela descrevia',
    );
    assert.equal(
      c.db.one<{ n: number }>('SELECT COUNT(*) AS n FROM organization_contatos')?.n,
      0,
    );

    // E depois da recusa a promoção ainda funciona: nada ficou travado.
    assert.deepEqual(
      promoverLeadACliente(c.db, c.ctxFlex, { leadId: 'led_1', organizacao: 'org_a' }, CTX_CLIENTE),
      { ok: true, alterou: true },
    );
  });

  test('cadastro inexistente e organização inexistente não promovem', () => {
    const c = cenarioDuasEmpresas();
    comLeadGanho(c);
    assert.deepEqual(
      promoverLeadACliente(c.db, c.ctxFlex, { leadId: 'led_zzz', organizacao: 'org_a' }, CTX_CLIENTE),
      { ok: false, motivo: 'lead_inexistente' },
    );
    assert.deepEqual(
      promoverLeadACliente(c.db, c.ctxFlex, { leadId: 'led_1', organizacao: 'org_zzz' }, CTX_CLIENTE),
      { ok: false, motivo: 'cliente_inexistente' },
    );
  });

  test('a promoção deixa trilha com o que foi copiado', () => {
    const c = cenarioDuasEmpresas();
    comLeadGanho(c);
    promoverLeadACliente(c.db, c.ctxFlex, { leadId: 'led_1', organizacao: 'org_a' }, CTX_CLIENTE);
    assert.equal(eventos(c.db, ACAO_CLIENTE.promovido), 1);
    // Número exato, não "> 10": com um piso folgado, metade dos campos podia
    // deixar de ser copiada sem o teste reclamar (achado 11 da revisão).
    //
    // São 17 e não 20: 18 campos copiados + `cliente_desde` + `lead_origem_id`
    // dariam 20, mas CNPJ, razão social e nome fantasia do cadastro já são os
    // da organização — o cadastro em rascunho mantém os três em dia —, e
    // `registrarAlteracao` descarta campo que não mudou: trilha cheia de
    // "de X para X" esconde a mudança que interessa.
    assert.equal(eventos(c.db, ACAO_CLIENTE.fichaAtualizada), 17);
    const camposNaTrilha = c.db
      .query<{ campo: string }>('SELECT campo FROM audit_log WHERE acao = ?', [
        ACAO_CLIENTE.fichaAtualizada,
      ])
      .map((l) => l.campo);
    assert.ok(!camposNaTrilha.includes('cnpj'), 'CNPJ igual não vira linha de trilha');
    for (const esperado of ['logradouro', 'uf', 'representante_nome', 'cliente_desde', 'lead_origem_id']) {
      assert.ok(camposNaTrilha.includes(esperado), `falta ${esperado} na trilha`);
    }

    const evento = c.db.one<{ detalhe: string; organization_id: string; ator_email: string }>(
      'SELECT detalhe, organization_id, ator_email FROM audit_log WHERE acao = ?',
      [ACAO_CLIENTE.promovido],
    );
    assert.equal(evento?.organization_id, 'org_a');
    assert.equal(evento?.ator_email, 'caio@flex.test');
    const detalhe = JSON.parse(evento?.detalhe ?? '{}');
    assert.equal(detalhe.leadId, 'led_1');
    assert.equal(detalhe.contatosCopiados, 2);
    assert.equal(detalhe.statusMantido, 'PROSPECT');
  });
});

describe('mudarStatusCliente — transições', () => {
  test('o ciclo completo passa e deixa histórico em ordem', () => {
    const c = cenarioDuasEmpresas();
    comLeadGanho(c);
    levarAte(c, 'ATIVO');
    passo(c, 'SUSPENSO', 'org_a', new Date('2026-11-26T18:00:00.000Z'), 'Inadimplência de duas faturas.');
    passo(c, 'ATIVO', 'org_a', new Date('2026-11-26T19:00:00.000Z'));
    passo(c, 'ENCERRADO', 'org_a', new Date('2026-11-26T20:00:00.000Z'), 'Pedido de encerramento da empresa.');

    assert.equal(status(c.db), 'ENCERRADO');
    const historico = historicoDeStatus(c.db, c.ctxFlex, 'org_a');
    assert.deepEqual(
      historico.map((h) => `${h.de}->${h.para}`),
      [
        'ATIVO->ENCERRADO',
        'SUSPENSO->ATIVO',
        'ATIVO->SUSPENSO',
        'EM_IMPLANTACAO->ATIVO',
        'PROSPECT->EM_IMPLANTACAO',
      ],
      'histórico vem do mais recente para o mais antigo',
    );
    assert.equal(historico[0]?.ator_nome, 'Caio (Flex)');
    assert.equal(historico[0]?.origem_area, 'PAINEL');
    assert.ok(historico[0]?.auditoria_id, 'a transição aponta o evento da trilha');
  });

  test('transição inválida é recusada e nada é gravado', () => {
    const c = cenarioDuasEmpresas();
    comLeadGanho(c);
    promoverLeadACliente(c.db, c.ctxFlex, { leadId: 'led_1', organizacao: 'org_a' }, CTX_CLIENTE);
    const r = mudarStatusCliente(
      c.db,
      c.ctxFlex,
      { organizacao: 'org_a', para: 'ATIVO' },
      CTX_CLIENTE,
    );
    assert.deepEqual(r, { ok: false, motivo: 'transicao_invalida', campo: 'status' });
    assert.equal(status(c.db), 'PROSPECT');
    assert.equal(
      c.db.one<{ n: number }>('SELECT COUNT(*) AS n FROM organization_status_transicoes')?.n,
      0,
    );
    assert.equal(eventos(c.db, ACAO_CLIENTE.statusAlterado), 0, 'recusa não deixa trilha de mudança');
  });

  test('quem nunca foi promovido não sai de PROSPECT', () => {
    const c = cenarioDuasEmpresas();
    comLeadGanho(c);
    const r = mudarStatusCliente(
      c.db,
      c.ctxFlex,
      { organizacao: 'org_a', para: 'EM_IMPLANTACAO' },
      CTX_CLIENTE,
    );
    assert.deepEqual(r, { ok: false, motivo: 'cliente_nao_promovido' });
    assert.equal(status(c.db), 'PROSPECT');
  });

  test('suspender e encerrar sem motivo é recusado', () => {
    const c = cenarioDuasEmpresas();
    comLeadGanho(c);
    levarAte(c, 'ATIVO');
    for (const para of ['SUSPENSO', 'ENCERRADO'] as const) {
      const r = mudarStatusCliente(
        c.db,
        c.ctxFlex,
        { organizacao: 'org_a', para, motivo: '   ' },
        CTX_CLIENTE,
      );
      assert.deepEqual(r, { ok: false, motivo: 'motivo_obrigatorio', campo: 'motivo' });
    }
    assert.equal(status(c.db), 'ATIVO');
  });

  test('pedir o estado que já vale não grava nada e não é erro', () => {
    const c = cenarioDuasEmpresas();
    comLeadGanho(c);
    levarAte(c, 'EM_IMPLANTACAO');
    const antes = c.db.one<{ n: number }>('SELECT COUNT(*) AS n FROM organization_status_transicoes')?.n;
    const r = mudarStatusCliente(
      c.db,
      c.ctxFlex,
      { organizacao: 'org_a', para: 'EM_IMPLANTACAO' },
      CTX_CLIENTE,
    );
    assert.deepEqual(r, { ok: true, alterou: false });
    assert.equal(
      c.db.one<{ n: number }>('SELECT COUNT(*) AS n FROM organization_status_transicoes')?.n,
      antes,
    );
  });

  test('estado fora do catálogo é recusado antes de qualquer leitura', () => {
    const c = cenarioDuasEmpresas();
    const r = mudarStatusCliente(
      c.db,
      c.ctxFlex,
      { organizacao: 'org_a', para: 'CANCELADO' as 'ATIVO' },
      CTX_CLIENTE,
    );
    assert.deepEqual(r, { ok: false, motivo: 'status_invalido', campo: 'status' });
  });

  test('motivo e nota longos são recusados com o campo que falhou', () => {
    const c = cenarioDuasEmpresas();
    comLeadGanho(c);
    levarAte(c, 'ATIVO');
    assert.deepEqual(
      mudarStatusCliente(
        c.db,
        c.ctxFlex,
        { organizacao: 'org_a', para: 'SUSPENSO', motivo: 'x'.repeat(LIMITE_MOTIVO_STATUS + 1) },
        CTX_CLIENTE,
      ),
      { ok: false, motivo: 'motivo_longo', campo: 'motivo' },
    );
    assert.deepEqual(
      mudarStatusCliente(
        c.db,
        c.ctxFlex,
        {
          organizacao: 'org_a',
          para: 'SUSPENSO',
          motivo: 'Inadimplência.',
          notaInterna: 'y'.repeat(LIMITE_NOTA_INTERNA + 1),
        },
        CTX_CLIENTE,
      ),
      { ok: false, motivo: 'nota_longa', campo: 'notaInterna' },
    );
    assert.equal(status(c.db), 'ATIVO');
  });

  test('o motivo e a nota ficam gravados onde cada um pertence', () => {
    const c = cenarioDuasEmpresas();
    comLeadGanho(c);
    levarAte(c, 'ATIVO');
    passo(c, 'SUSPENSO', 'org_a', new Date('2026-11-26T18:00:00.000Z'), 'Inadimplência de duas faturas.');
    c.db.run("UPDATE organization_status_transicoes SET nota_interna = 'conversa com o financeiro' WHERE para = 'SUSPENSO'");
    const linha = historicoDeStatus(c.db, c.ctxFlex, 'org_a')[0];
    assert.equal(linha?.motivo, 'Inadimplência de duas faturas.');
    assert.equal(linha?.nota_interna, 'conversa com o financeiro');
  });

  test('o estado e a data de estado andam juntos', () => {
    const c = cenarioDuasEmpresas();
    comLeadGanho(c);
    levarAte(c, 'EM_IMPLANTACAO');
    const linha = c.db.one<{ status: string; status_em: string }>(
      "SELECT status, status_em FROM organizations WHERE id = 'org_a'",
    );
    assert.equal(linha?.status, 'EM_IMPLANTACAO');
    assert.equal(linha?.status_em, '2026-11-26T16:00:00.000Z');
    assert.equal(historicoDeStatus(c.db, c.ctxFlex, 'org_a')[0]?.ocorrido_em, linha?.status_em);
  });

  test('cliente encerrado volta por implantação', () => {
    const c = cenarioDuasEmpresas();
    comLeadGanho(c);
    levarAte(c, 'ATIVO');
    passo(c, 'ENCERRADO', 'org_a', new Date('2026-11-26T18:00:00.000Z'), 'Encerramento a pedido.');
    passo(c, 'EM_IMPLANTACAO', 'org_a', new Date('2027-02-01T12:00:00.000Z'));
    assert.equal(status(c.db), 'EM_IMPLANTACAO');
  });

  test('rotina do sistema pode mudar estado e a trilha diz que foi o sistema', () => {
    const c = cenarioDuasEmpresas();
    comLeadGanho(c);
    levarAte(c, 'ATIVO');
    const r = mudarStatusCliente(
      c.db,
      c.ctxFlex,
      { organizacao: 'org_a', para: 'SUSPENSO', motivo: 'Fatura vencida há 30 dias.' },
      { ator: ATOR_SISTEMA, origem: ORIGEM_SISTEMA, agora: new Date('2026-11-26T21:00:00.000Z') },
    );
    assert.deepEqual(r, { ok: true, alterou: true });
    const linha = historicoDeStatus(c.db, c.ctxFlex, 'org_a')[0];
    assert.equal(linha?.ator_user_id, null);
    assert.equal(linha?.origem_area, 'SISTEMA');
  });
});

describe('gestao-cliente — permissão e isolamento', () => {
  function ctxDoPapel(c: Cenario, papel: string): Contexto {
    return ctxComPapel(c.db, papel, 'org_a');
  }

  test('papel sem cliente.editar não promove nem muda estado', () => {
    for (const papel of ['SUPORTE', 'TECNICO', 'FINANCEIRO']) {
      const c = cenarioDuasEmpresas();
      comLeadGanho(c);
      const ctx = ctxDoPapel(c, papel);
      assert.throws(
        () => promoverLeadACliente(c.db, ctx, { leadId: 'led_1', organizacao: 'org_a' }, CTX_CLIENTE),
        PermissaoNegadaError,
        `${papel} não deveria promover`,
      );
      assert.throws(
        () =>
          mudarStatusCliente(
            c.db,
            ctx,
            { organizacao: 'org_a', para: 'EM_IMPLANTACAO' },
            CTX_CLIENTE,
          ),
        PermissaoNegadaError,
        `${papel} não deveria mudar estado`,
      );
    }
  });

  test('comercial promove e muda estado', () => {
    const c = cenarioDuasEmpresas();
    comLeadGanho(c);
    const ctx = ctxDoPapel(c, 'COMERCIAL');
    assert.deepEqual(
      promoverLeadACliente(c.db, ctx, { leadId: 'led_1', organizacao: 'org_a' }, CTX_CLIENTE),
      { ok: true, alterou: true },
    );
    assert.deepEqual(
      mudarStatusCliente(c.db, ctx, { organizacao: 'org_a', para: 'EM_IMPLANTACAO' }, CTX_CLIENTE),
      { ok: true, alterou: true },
    );
  });

  test('sessão de Central nem chega ao escopo: a permissão de Painel barra antes', () => {
    const c = cenarioDuasEmpresas();
    comLeadGanho(c);
    // O erro aqui é SEMPRE de permissão, nunca de acesso cruzado, e afirmar
    // isso é o ponto: `cliente.editar` e `cliente.ler` são de área PAINEL, e
    // nenhum papel de cliente as tem. A versão anterior deste teste aceitava
    // qualquer um dos dois erros e por isso não provava nada sobre o tenant —
    // continuaria verde sem `escopoDeDados` (achado 3 da revisão). A prova do
    // isolamento está nos dois testes seguintes, onde ela é alcançável.
    for (const chamada of [
      () =>
        promoverLeadACliente(c.db, c.ctxClienteB, { leadId: 'led_1', organizacao: 'org_a' }, CTX_CLIENTE),
      () =>
        mudarStatusCliente(c.db, c.ctxClienteB, { organizacao: 'org_a', para: 'EM_IMPLANTACAO' }, CTX_CLIENTE),
      () => clienteDaEquipe(c.db, c.ctxClienteA, 'org_a'),
      () => historicoDeStatus(c.db, c.ctxClienteA, null),
    ]) {
      assert.throws(chamada, PermissaoNegadaError);
    }
    assert.equal(status(c.db), 'PROSPECT');
  });

  test('a nota interna da equipe não chega à empresa pela leitura do histórico', () => {
    const c = cenarioDuasEmpresas();
    comLeadGanho(c);
    levarAte(c, 'ATIVO');
    passo(c, 'SUSPENSO', 'org_a', new Date('2026-11-26T18:00:00.000Z'), 'Inadimplência.');
    c.db.run(
      "UPDATE organization_status_transicoes SET nota_interna = 'cliente problemático, cobrar por telefone' WHERE para = 'SUSPENSO'",
    );
    // `ctxClienteA` é CLIENTE_ADMIN da própria Alfa: o escopo está certo, é a
    // permissão que tem de faltar. Sem ela, a empresa leria o que a equipe
    // escreveu sobre ela — a Central terá leitura própria, sem a nota.
    assert.throws(() => historicoDeStatus(c.db, c.ctxClienteA, 'org_a'), PermissaoNegadaError);
  });

  test('a equipe da Flex precisa dizer de qual empresa está falando', () => {
    const c = cenarioDuasEmpresas();
    comLeadGanho(c);
    assert.throws(() =>
      promoverLeadACliente(c.db, c.ctxFlex, { leadId: 'led_1', organizacao: null }, CTX_CLIENTE),
    );
    assert.throws(() =>
      mudarStatusCliente(c.db, c.ctxFlex, { organizacao: null, para: 'ATIVO' }, CTX_CLIENTE),
    );
  });

  test('cadastro de Beta não promove a ficha de Alfa, nem com o id na mão', () => {
    const c = cenarioDuasEmpresas();
    comLeadGanho(c, 'org_b', 'led_1');
    const r = promoverLeadACliente(
      c.db,
      c.ctxFlex,
      { leadId: 'led_1', organizacao: 'org_a' },
      CTX_CLIENTE,
    );
    assert.deepEqual(r, { ok: false, motivo: 'lead_inexistente' });
    assert.equal(
      c.db.one<{ cliente_desde: string | null }>(
        "SELECT cliente_desde FROM organizations WHERE id = 'org_a'",
      )?.cliente_desde,
      null,
    );
  });

  test('o histórico de uma empresa não vaza para a outra', () => {
    const c = cenarioDuasEmpresas();
    comLeadGanho(c);
    levarAte(c, 'EM_IMPLANTACAO');
    // Dentro deste módulo, quem atravessa organização é só a equipe da Flex, e
    // ela atravessa dizendo o nome: cada pergunta vem com a empresa, e a
    // resposta é só daquela empresa.
    assert.equal(historicoDeStatus(c.db, c.ctxFlex, 'org_a').length, 1);
    assert.equal(historicoDeStatus(c.db, c.ctxFlex, 'org_b').length, 0);
    assert.equal(clienteDaEquipe(c.db, c.ctxFlex, 'org_b')?.cliente_desde, null);
    assert.equal(clienteDaEquipe(c.db, c.ctxFlex, 'org_a')?.cliente_desde, DEPOIS.toISOString());
  });

  test('AcessoCruzadoError é inalcançável aqui, e isso é a barreira sendo mais alta', () => {
    const c = cenarioDuasEmpresas();
    comLeadGanho(c);
    // Registro do raciocínio, para a próxima iteração não "consertar" isto:
    // `escopoDeDados` levanta `AcessoCruzadoError` quando uma sessão de
    // CLIENTE pede outra organização. Neste módulo nenhuma sessão de cliente
    // chega lá, porque `cliente.ler` e `cliente.editar` são de área PAINEL e
    // a permissão é conferida primeiro. A barreira do tenant continua
    // montada — e é provada onde é alcançável, em `tests/db/repositorio.test.ts`
    // e em `tests/isolamento.test.ts`. O que se afirma aqui é que a ordem é
    // essa: permissão antes de escopo, as duas presentes.
    assert.ok(!c.ctxClienteA.permissoes.has('cliente.ler'));
    assert.ok(!c.ctxClienteA.permissoes.has('cliente.editar'));
    assert.throws(() => historicoDeStatus(c.db, c.ctxClienteA, 'org_a'), PermissaoNegadaError);
    const repo = repositorio(c.db, c.ctxClienteA);
    assert.throws(
      () => repo.lista('organization_status_transicoes', { organizacao: 'org_b' }),
      AcessoCruzadoError,
      'a guarda de tenant do repositório segue de pé para quem a alcança',
    );
  });

  test('clienteDaEquipe lê só a empresa pedida e nunca o CPF', () => {
    const c = cenarioDuasEmpresas();
    comLeadGanho(c);
    const cliente = clienteDaEquipe(c.db, c.ctxFlex, 'org_a');
    assert.equal(cliente?.id, 'org_a');
    assert.equal(cliente?.status, 'PROSPECT');
    assert.ok(!('representante_cpf' in (cliente ?? {})));
    assert.equal(clienteDaEquipe(c.db, c.ctxFlex, 'org_zzz'), null);
  });

  test('estado fora do catálogo não entra no banco nem por UPDATE direto', () => {
    const c = cenarioDuasEmpresas();
    assert.throws(
      () => c.db.run("UPDATE organizations SET status = 'LIXO' WHERE id = 'org_a'"),
      /CHECK constraint failed/,
      'o CHECK de 001_base é a primeira barreira contra estado inventado',
    );
    assert.equal(status(c.db), 'PROSPECT');
  });

  test('estado corrompido lido do banco levanta em vez de ser normalizado', () => {
    const c = cenarioDuasEmpresas();
    // Só se chega aqui desligando o CHECK, o que é exatamente o ponto: a
    // guarda de `clienteDaEquipe` é a segunda barreira, para o dia em que o
    // dado entrar por fora da aplicação (restauração de backup, correção
    // manual). Normalizar para PROSPECT seria inventar um estado comercial.
    // O gatilho de 011 continua valendo mesmo com o CHECK desligado, então a
    // linha de histórico também precisa existir — prova de que nem o atalho
    // mais sujo muda estado sem deixar rastro.
    c.db.run('PRAGMA ignore_check_constraints = ON');
    c.db.run(
      `INSERT INTO organization_status_transicoes
         (id, organization_id, de, para, ocorrido_em, criado_em)
       VALUES ('ost_lixo', 'org_a', 'PROSPECT', 'LIXO', ?, ?)`,
      [AGORA, AGORA],
    );
    c.db.run("UPDATE organizations SET status = 'LIXO', status_em = ? WHERE id = 'org_a'", [AGORA]);
    c.db.run('PRAGMA ignore_check_constraints = OFF');
    assert.throws(
      () => clienteDaEquipe(c.db, c.ctxFlex, 'org_a'),
      /Status de cliente desconhecido/,
    );
  });
});
