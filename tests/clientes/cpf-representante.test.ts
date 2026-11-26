/**
 * Leitura restrita do CPF do representante (tarefa 3.9).
 *
 * O que estes testes cobram, em ordem de importância:
 *
 *  1. **só papel com `documento.sensivel.ler` vê o número**, e a restrição tem
 *     efeito real com os papéis semeados: Suporte e Técnico têm `cliente.ler`
 *     e não têm esta;
 *  2. **toda revelação deixa trilha**, e a trilha **não** guarda o número;
 *  3. recusa sem revelação não deixa trilha nenhuma;
 *  4. empresa nenhuma alcança o CPF da outra, nem com o id do lead na mão.
 */
import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { cenarioDuasEmpresas, ctxComPapel, T0, type Cenario } from '../ajuda/cenario.ts';
import {
  revelarCpfDoRepresentante,
  cpfRevelavelPor,
  mensagemSemCpf,
  ACAO_CPF_REPRESENTANTE,
} from '../../lib/clientes/cpf-representante.ts';
import { PermissaoNegadaError, EscopoIncorretoError } from '../../lib/auth/rbac.ts';
import { AcessoCruzadoError } from '../../lib/tenant/contexto.ts';
import type { Banco } from '../../lib/db/driver.ts';

const AGORA = T0.toISOString();
const CPF = '39053344705';

const CONTEXTO = {
  ator: { tipo: 'USUARIO' as const, userId: 'usr_f', nome: 'Caio (Flex)', email: 'caio@flex.test' },
  origem: { area: 'PAINEL' as const, ip: '203.0.113.7', userAgent: 'teste' },
  de: 'FICHA_CLIENTE' as const,
  agora: T0,
};

/** Cadastro com CPF e a organização já promovida, apontando para ele. */
function comCadastroPromovido(
  c: Cenario,
  organizacao = 'org_a',
  leadId = 'led_1',
  cpf: string | null = CPF,
): void {
  c.db.run(
    `INSERT INTO leads (id, organization_id, protocolo, status, status_em, enviado_em,
                        razao_social, cnpj, representante_nome, representante_cpf,
                        criado_em, atualizado_em)
     VALUES (?, ?, ?, 'GANHO', ?, ?, ?, ?, ?, ?, ?, ?)`,
    [
      leadId,
      organizacao,
      `FX-2026-${leadId.toUpperCase()}`,
      AGORA,
      AGORA,
      'Alfa Leilões Ltda',
      '11111111000191',
      'Dóris Nascimento Façanha',
      cpf,
      AGORA,
      AGORA,
    ],
  );
  c.db.run(
    'UPDATE organizations SET cliente_desde = ?, lead_origem_id = ? WHERE id = ?',
    [AGORA, leadId, organizacao],
  );
}

function trilhaDeCpf(db: Banco): Array<Record<string, unknown>> {
  return db.query<Record<string, unknown>>('SELECT * FROM audit_log WHERE acao = ?', [
    ACAO_CPF_REPRESENTANTE,
  ]);
}

describe('revelarCpfDoRepresentante', () => {
  test('devolve o número inteiro a quem tem documento.sensivel.ler', () => {
    const c = cenarioDuasEmpresas();
    comCadastroPromovido(c);

    const r = revelarCpfDoRepresentante(c.db, c.ctxFlex, { organizacao: 'org_a' }, CONTEXTO);

    assert.equal(r.ok, true);
    if (!r.ok) return;
    assert.equal(r.cpf, CPF);
    assert.equal(r.formatado, '390.533.447-05');
    assert.equal(r.mascarado, '***.533.447-**');
    assert.equal(r.leadId, 'led_1');
  });

  test('aceita o id do cadastro quando a tela já o tem em mão', () => {
    const c = cenarioDuasEmpresas();
    comCadastroPromovido(c);

    const r = revelarCpfDoRepresentante(
      c.db,
      c.ctxFlex,
      { leadId: 'led_1', organizacao: 'org_a' },
      CONTEXTO,
    );

    assert.equal(r.ok, true);
    if (r.ok) assert.equal(r.cpf, CPF);
  });

  test('registra quem revelou, quando e de onde', () => {
    const c = cenarioDuasEmpresas();
    comCadastroPromovido(c);

    revelarCpfDoRepresentante(c.db, c.ctxFlex, { organizacao: 'org_a' }, CONTEXTO);

    const trilha = trilhaDeCpf(c.db);
    assert.equal(trilha.length, 1);
    const evento = trilha[0]!;
    assert.equal(evento.ator_user_id, 'usr_f');
    assert.equal(evento.organization_id, 'org_a');
    assert.equal(evento.entidade, 'leads');
    assert.equal(evento.entidade_id, 'led_1');
    assert.equal(evento.campo, 'representante_cpf');
    assert.equal(evento.origem_area, 'PAINEL');
    assert.equal(evento.origem_ip, '203.0.113.7');
    assert.equal(evento.ocorrido_em, AGORA);
    const detalhe = JSON.parse(String(evento.detalhe)) as Record<string, unknown>;
    assert.equal(detalhe.de, 'FICHA_CLIENTE');
    assert.equal(detalhe.mascarado, '***.533.447-**');
  });

  test('a trilha não guarda o número, em campo nenhum', () => {
    const c = cenarioDuasEmpresas();
    comCadastroPromovido(c);

    revelarCpfDoRepresentante(c.db, c.ctxFlex, { organizacao: 'org_a' }, CONTEXTO);

    // A linha inteira em texto: se o CPF aparecer em qualquer coluna — valor
    // anterior, valor novo ou detalhe —, este teste falha. É a invariante que
    // importa, e conferir só as colunas que hoje existem deixaria passar a
    // coluna de amanhã.
    const linhas = c.db.query<Record<string, unknown>>('SELECT * FROM audit_log');
    const texto = JSON.stringify(linhas);
    assert.ok(!texto.includes(CPF), 'o CPF apareceu na trilha de auditoria');
    assert.ok(!texto.includes('390.533.447-05'), 'o CPF formatado apareceu na trilha');
  });

  test('cadastro sem CPF informado não revela nada e não deixa trilha', () => {
    const c = cenarioDuasEmpresas();
    comCadastroPromovido(c, 'org_a', 'led_1', null);

    const r = revelarCpfDoRepresentante(c.db, c.ctxFlex, { organizacao: 'org_a' }, CONTEXTO);

    assert.equal(r.ok, false);
    if (r.ok) return;
    assert.equal(r.motivo, 'sem_cpf');
    assert.match(mensagemSemCpf(r.motivo), /não informou o CPF/);
    assert.equal(trilhaDeCpf(c.db).length, 0);
  });

  test('empresa sem cadastro de origem diz isso, e não "sem CPF"', () => {
    const c = cenarioDuasEmpresas();
    c.db.run('UPDATE organizations SET cliente_desde = ? WHERE id = ?', [AGORA, 'org_a']);

    const r = revelarCpfDoRepresentante(c.db, c.ctxFlex, { organizacao: 'org_a' }, CONTEXTO);

    assert.equal(r.ok, false);
    if (r.ok) return;
    assert.equal(r.motivo, 'sem_cadastro_de_origem');
    assert.equal(trilhaDeCpf(c.db).length, 0);
  });

  test('empresa excluída devolve motivo, não exceção', () => {
    const c = cenarioDuasEmpresas();
    comCadastroPromovido(c);
    c.db.run('UPDATE organizations SET excluido_em = ? WHERE id = ?', [AGORA, 'org_a']);

    const r = revelarCpfDoRepresentante(c.db, c.ctxFlex, { organizacao: 'org_a' }, CONTEXTO);

    assert.equal(r.ok, false);
    if (!r.ok) assert.equal(r.motivo, 'cliente_inexistente');
  });
});

describe('quem pode revelar', () => {
  test('Suporte e Técnico abrem a ficha e não revelam o CPF', () => {
    const c = cenarioDuasEmpresas();
    comCadastroPromovido(c);

    for (const papel of ['SUPORTE', 'TECNICO']) {
      const ctx = ctxComPapel(c.db, papel);
      assert.equal(cpfRevelavelPor(ctx, 'FICHA_CLIENTE'), false, `${papel} não devia revelar`);
      assert.throws(
        () => revelarCpfDoRepresentante(c.db, ctx, { organizacao: 'org_a' }, CONTEXTO),
        PermissaoNegadaError,
        `${papel} passou pela barreira`,
      );
    }
    assert.equal(trilhaDeCpf(c.db).length, 0);
  });

  test('Administrador master, Comercial e Financeiro revelam', () => {
    const c = cenarioDuasEmpresas();
    comCadastroPromovido(c);

    for (const papel of ['ADMIN_MASTER', 'COMERCIAL', 'FINANCEIRO']) {
      const ctx = ctxComPapel(c.db, papel);
      assert.equal(cpfRevelavelPor(ctx, 'FICHA_CLIENTE'), true, `${papel} devia revelar`);
      const r = revelarCpfDoRepresentante(c.db, ctx, { organizacao: 'org_a' }, CONTEXTO);
      assert.equal(r.ok, true, `${papel} foi recusado`);
    }
    // Uma linha de trilha por leitura: três papéis, três leituras.
    assert.equal(trilhaDeCpf(c.db).length, 3);
  });

  test('quem não pode abrir a tela não revela o CPF dela', () => {
    const c = cenarioDuasEmpresas();
    comCadastroPromovido(c);

    // A seção 6.6 deixa a Flex editar perfis, e tirar `cliente.ler` do
    // Financeiro é edição plausível. Sem a conferência da permissão de
    // leitura, sobrava um perfil que não abre ficha nenhuma e extraía o CPF de
    // qualquer empresa com o id da organização na mão. Achado na revisão
    // independente — e o comportamento tem de estar certo **antes** de o
    // perfil existir, que é o critério já usado na tela de documentos.
    c.db.run(
      "DELETE FROM role_permissions WHERE role_id = 'rol_financeiro' AND permission_id = 'per_cliente_ler'",
    );
    const ctx = ctxComPapel(c.db, 'FINANCEIRO');

    assert.equal(cpfRevelavelPor(ctx, 'FICHA_CLIENTE'), false);
    assert.throws(
      () => revelarCpfDoRepresentante(c.db, ctx, { organizacao: 'org_a' }, CONTEXTO),
      PermissaoNegadaError,
    );
    assert.equal(trilhaDeCpf(c.db).length, 0);
  });

  test('na ficha do interessado a permissão de leitura é lead.ler', () => {
    const c = cenarioDuasEmpresas();
    comCadastroPromovido(c);

    // Financeiro tem `cliente.ler` e `documento.sensivel.ler`, e **não** tem
    // `lead.ler`: ele revela pela ficha do cliente e não pela do interessado.
    const ctx = ctxComPapel(c.db, 'FINANCEIRO');

    assert.equal(cpfRevelavelPor(ctx, 'FICHA_CLIENTE'), true);
    assert.equal(cpfRevelavelPor(ctx, 'FICHA_INTERESSADO'), false);
    assert.throws(
      () =>
        revelarCpfDoRepresentante(
          c.db,
          ctx,
          { leadId: 'led_1', organizacao: 'org_a' },
          { ...CONTEXTO, de: 'FICHA_INTERESSADO' },
        ),
      PermissaoNegadaError,
    );
    assert.equal(trilhaDeCpf(c.db).length, 0);

    // Comercial tem as duas, e a origem vai para a trilha.
    const comercial = ctxComPapel(c.db, 'COMERCIAL');
    const r = revelarCpfDoRepresentante(
      c.db,
      comercial,
      { leadId: 'led_1', organizacao: 'org_a' },
      { ...CONTEXTO, de: 'FICHA_INTERESSADO' },
    );
    assert.equal(r.ok, true);
    const detalhe = JSON.parse(String(trilhaDeCpf(c.db)[0]?.detalhe)) as Record<string, unknown>;
    assert.equal(detalhe.de, 'FICHA_INTERESSADO');
  });

  test('sessão de cliente não alcança o CPF nem do próprio cadastro', () => {
    const c = cenarioDuasEmpresas();
    comCadastroPromovido(c);

    // A Central tem a própria leitura do cadastro e mostra o CPF ao dono do
    // dado (`visao-revisao.ts`). O que esta função não pode é servir de porta
    // lateral: ela é a leitura do Painel, e permissão de área PAINEL barra a
    // sessão de Central antes de qualquer consulta.
    assert.throws(
      () => revelarCpfDoRepresentante(c.db, c.ctxClienteA, { organizacao: 'org_a' }, CONTEXTO),
      (erro: unknown) =>
        erro instanceof EscopoIncorretoError || erro instanceof PermissaoNegadaError,
    );
    assert.equal(trilhaDeCpf(c.db).length, 0);
  });
});

describe('isolamento entre empresas', () => {
  test('a organização pedida fora do escopo é recusada', () => {
    const c = cenarioDuasEmpresas();
    comCadastroPromovido(c);

    // Sessão de cliente de Beta pedindo Alfa: barrada antes por permissão de
    // área. A travessia que importa aqui é a de uma sessão de Painel, que
    // **pode** atravessar por dever de ofício — e é por isso que a trilha
    // existe. O teste de id cruzado abaixo é o que guarda o resto.
    assert.throws(
      () => revelarCpfDoRepresentante(c.db, c.ctxClienteB, { organizacao: 'org_a' }, CONTEXTO),
      (erro: unknown) =>
        erro instanceof EscopoIncorretoError ||
        erro instanceof PermissaoNegadaError ||
        erro instanceof AcessoCruzadoError,
    );
  });

  test('id de cadastro de outra empresa não entrega o CPF dela', () => {
    const c = cenarioDuasEmpresas();
    comCadastroPromovido(c, 'org_a', 'led_1');
    comCadastroPromovido(c, 'org_b', 'led_2', '52998224725');

    // A tentativa óbvia: a tela está em Alfa e o campo escondido leva o id do
    // cadastro de Beta. A organização vem do caminho da ficha, não do campo,
    // então a consulta procura `led_2` dentro de Alfa e não acha nada.
    const r = revelarCpfDoRepresentante(
      c.db,
      c.ctxFlex,
      { leadId: 'led_2', organizacao: 'org_a' },
      CONTEXTO,
    );

    assert.equal(r.ok, false);
    if (!r.ok) assert.equal(r.motivo, 'cadastro_inexistente');
    assert.equal(trilhaDeCpf(c.db).length, 0);
  });
});
