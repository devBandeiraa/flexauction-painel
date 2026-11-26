/**
 * Ficha completa do cliente e carteira (seção 6.3; tarefa 3.9).
 *
 * O que estes testes cobram, em ordem de importância:
 *
 *  1. **o CPF do representante nunca sai inteiro daqui**, em papel nenhum, e
 *     nem pela lista de atividades;
 *  2. **nada de outra empresa entra na ficha** — contato, usuário, documento,
 *     atividade e cadastro de origem são todos recortados por organização;
 *  3. seção que o perfil não pode ver vem declarada e vazia, com o motivo —
 *     não desaparece;
 *  4. os blocos que fases seguintes preenchem são declarados **sem dado
 *     falso**, e o teste conta quantos são para cobrar a troca quando a fase
 *     chegar;
 *  5. a carteira só lista empresa promovida, e a busca não aceita curinga.
 */
import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { cenarioDuasEmpresas, ctxComPapel, T0, type Cenario } from '../ajuda/cenario.ts';
import {
  fichaDoCliente,
  organizacaoDaFicha,
  exigirAcessoDeClientes,
  rotuloDaAcao,
  SECOES_FUTURAS,
  LIMITE_ATIVIDADES,
} from '../../lib/clientes/ficha-cliente.ts';
import {
  carteiraDeClientes,
  filtroDaCarteira,
  urlDaCarteira,
  carteiraSemRecorte,
  POR_PAGINA_PADRAO,
} from '../../lib/clientes/carteira.ts';
import { PermissaoNegadaError, EscopoIncorretoError } from '../../lib/auth/rbac.ts';
import { registrarEvento } from '../../lib/auditoria.ts';
import type { Banco } from '../../lib/db/driver.ts';

const AGORA = T0.toISOString();
const CPF = '39053344705';

/** Cadastro ganho com CPF, e a organização promovida apontando para ele. */
function comClientePromovido(c: Cenario, organizacao = 'org_a', leadId = 'led_1'): void {
  c.db.run(
    `INSERT INTO leads (id, organization_id, protocolo, status, status_em, enviado_em,
                        razao_social, cnpj, representante_nome, representante_cpf,
                        representante_user_id, criado_em, atualizado_em)
     VALUES (?, ?, ?, 'GANHO', ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    [
      leadId,
      organizacao,
      `FX-2026-${leadId.toUpperCase()}`,
      AGORA,
      AGORA,
      'Alfa Leilões e Gestão Patrimonial Ltda',
      '11111111000191',
      'Dóris Nascimento Façanha',
      CPF,
      organizacao === 'org_a' ? 'usr_a' : 'usr_b',
      AGORA,
      AGORA,
    ],
  );
  c.db.run(
    `UPDATE organizations
        SET cliente_desde = ?, lead_origem_id = ?,
            nome_fantasia = 'Alfa Leilões', cidade = 'São Paulo', uf = 'SP',
            representante_nome = 'Dóris Nascimento Façanha',
            representante_cargo = 'Sócia-administradora',
            observacao_interna = 'Conta estratégica.'
      WHERE id = ?`,
    [AGORA, leadId, organizacao],
  );
}

function comContato(
  db: Banco,
  organizacao: string,
  id: string,
  tipo: string,
  nome: string,
  doCadastro = false,
): void {
  // `origem_lead_contato_id` referencia `lead_contatos`; sem a linha de origem
  // a FK recusaria, então o contato "do cadastro" nasce com o par.
  if (doCadastro) {
    db.run(
      `INSERT INTO lead_contatos (id, organization_id, lead_id, tipo, nome, criado_em, atualizado_em)
       VALUES (?, ?, 'led_1', ?, ?, ?, ?)`,
      [`lct_${id}`, organizacao, tipo, nome, AGORA, AGORA],
    );
  }
  db.run(
    `INSERT INTO organization_contatos
       (id, organization_id, tipo, nome, email, origem_lead_contato_id, criado_em, atualizado_em)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
    [
      id,
      organizacao,
      tipo,
      nome,
      `${nome.toLowerCase().replace(/\W/g, '')}@alfa.test`,
      doCadastro ? `lct_${id}` : null,
      AGORA,
      AGORA,
    ],
  );
}

/** Dossiê com, opcionalmente, uma versão atual. */
function comDocumento(
  db: Banco,
  organizacao: string,
  id: string,
  tipoId: string,
  opcoes?: { versao?: boolean; decisao?: string | null; titulo?: string | null; nome?: string },
): void {
  db.run(
    `INSERT INTO documentos (id, organization_id, lead_id, tipo_documento_id, titulo, criado_em, atualizado_em)
     VALUES (?, ?, 'led_1', ?, ?, ?, ?)`,
    [id, organizacao, tipoId, opcoes?.titulo ?? null, AGORA, AGORA],
  );
  if (opcoes?.versao === false) return;
  const decisao = opcoes?.decisao ?? null;
  db.run(
    `INSERT INTO documento_versoes
       (id, organization_id, documento_id, numero, atual, nome_original, tipo_mime,
        tamanho_bytes, sha256, storage_chave, storage_adaptador,
        enviado_em, enviado_por_email, enviado_por_area, decisao, decidido_em, motivo)
     VALUES (?, ?, ?, 1, 1, ?, 'application/pdf', 1024, ?, ?, 'local', ?, 'ana@alfa.test', 'CENTRAL', ?, ?, ?)`,
    [
      `dvs_${id}`,
      organizacao,
      id,
      opcoes?.nome ?? 'contrato-social.pdf',
      'a'.repeat(64),
      `${organizacao}/${id}/1`,
      AGORA,
      decisao,
      decisao ? AGORA : null,
      decisao && decisao !== 'APROVADO' ? 'Ilegível.' : null,
    ],
  );
}

describe('fichaDoCliente — cadastro e estado', () => {
  test('devolve a ficha com os dados da empresa e os rótulos do estado', () => {
    const c = cenarioDuasEmpresas();
    comClientePromovido(c);

    const ficha = fichaDoCliente(c.db, c.ctxFlex, 'org_a');

    assert.ok(ficha);
    assert.equal(ficha.id, 'org_a');
    assert.equal(ficha.razaoSocial, 'Alfa Leilões Ltda');
    assert.equal(ficha.nomeFantasia, 'Alfa Leilões');
    assert.equal(ficha.cnpjFormatado, '11.111.111/0001-91');
    assert.equal(ficha.status, 'PROSPECT');
    assert.equal(ficha.rotuloStatus, 'Prospect');
    assert.equal(ficha.promovido, true);
    assert.equal(ficha.clienteDesde, AGORA);
    assert.equal(ficha.observacaoInterna, 'Conta estratégica.');
    // PROSPECT não tem acesso ao produto: a seção 7 e `cliente-status.ts`
    // decidem isso, e a ficha só repete o que o mapa único diz.
    assert.equal(ficha.acessoAoProdutoBloqueado, true);
    assert.deepEqual(ficha.transicoesValidas, ['EM_IMPLANTACAO', 'ENCERRADO']);
  });

  test('empresa que nunca foi promovida tem ficha, e ela diz isso', () => {
    const c = cenarioDuasEmpresas();

    const ficha = fichaDoCliente(c.db, c.ctxFlex, 'org_a');

    assert.ok(ficha);
    assert.equal(ficha.promovido, false);
    assert.equal(ficha.clienteDesde, null);
    assert.equal(ficha.cadastroDeOrigem, null);
    assert.equal(ficha.representante.cpfMascarado, null);
  });

  test('id inexistente, vazio ou de empresa excluída devolve nulo', () => {
    const c = cenarioDuasEmpresas();
    comClientePromovido(c);
    c.db.run('UPDATE organizations SET excluido_em = ? WHERE id = ?', [AGORA, 'org_b']);

    assert.equal(fichaDoCliente(c.db, c.ctxFlex, 'org_inexistente'), null);
    assert.equal(fichaDoCliente(c.db, c.ctxFlex, ''), null);
    assert.equal(fichaDoCliente(c.db, c.ctxFlex, 'org_b'), null);
    assert.equal(organizacaoDaFicha(c.db, c.ctxFlex, 'org_b'), null);
    assert.deepEqual(organizacaoDaFicha(c.db, c.ctxFlex, 'org_a'), { id: 'org_a' });
  });

  test('estado fora do catálogo levanta em vez de virar rótulo inventado', () => {
    const c = cenarioDuasEmpresas();
    comClientePromovido(c);
    // Simular banco corrompido exige passar por cima de **três** garantias: o
    // CHECK de `001`, o gatilho de `012` que exige histórico e o que impede
    // nascer pronto. Elas são a razão de o estado torto não acontecer na
    // prática; a guarda da ficha é a última linha, para o caso de o dado vir
    // de outro caminho (restauração de backup, migração de outro sistema).
    c.db.run('DROP TRIGGER trg_organizations_status_exige_transicao');
    c.db.run('PRAGMA ignore_check_constraints = ON');
    c.db.run("UPDATE organizations SET status = 'INVENTADO' WHERE id = 'org_a'");
    c.db.run('PRAGMA ignore_check_constraints = OFF');

    assert.throws(() => fichaDoCliente(c.db, c.ctxFlex, 'org_a'), /Status de cliente desconhecido/);
  });

  test('o cadastro de origem vem com protocolo e etapa', () => {
    const c = cenarioDuasEmpresas();
    comClientePromovido(c);

    const ficha = fichaDoCliente(c.db, c.ctxFlex, 'org_a');

    assert.equal(ficha?.cadastroDeOrigem?.id, 'led_1');
    assert.equal(ficha?.cadastroDeOrigem?.protocolo, 'FX-2026-LED_1');
    assert.equal(ficha?.cadastroDeOrigem?.status, 'GANHO');
    assert.equal(ficha?.cadastroDeOrigem?.rotuloStatus, 'Ganho');
  });
});

describe('fichaDoCliente — CPF do representante', () => {
  test('sai mascarado para quem pode revelar e para quem não pode', () => {
    const c = cenarioDuasEmpresas();
    comClientePromovido(c);

    for (const papel of ['ADMIN_MASTER', 'COMERCIAL', 'FINANCEIRO', 'SUPORTE', 'TECNICO']) {
      const ficha = fichaDoCliente(c.db, ctxComPapel(c.db, papel), 'org_a');
      assert.equal(ficha?.representante.cpfMascarado, '***.533.447-**', papel);
      assert.ok(
        !JSON.stringify(ficha).includes(CPF),
        `o CPF inteiro apareceu na ficha lida por ${papel}`,
      );
    }
  });

  test('cpfRevelavel separa os papéis que têm documento.sensivel.ler', () => {
    const c = cenarioDuasEmpresas();
    comClientePromovido(c);

    const revelavel = (papel: string) =>
      fichaDoCliente(c.db, ctxComPapel(c.db, papel), 'org_a')?.representante.cpfRevelavel;

    assert.equal(revelavel('ADMIN_MASTER'), true);
    assert.equal(revelavel('COMERCIAL'), true);
    assert.equal(revelavel('FINANCEIRO'), true);
    assert.equal(revelavel('SUPORTE'), false);
    assert.equal(revelavel('TECNICO'), false);
  });

  test('a conta do representante na Central vem com nome e e-mail', () => {
    const c = cenarioDuasEmpresas();
    comClientePromovido(c);

    const ficha = fichaDoCliente(c.db, c.ctxFlex, 'org_a');

    assert.deepEqual(ficha?.representante.conta, {
      nome: 'Ana (Alfa)',
      email: 'ana@alfa.test',
    });
  });
});

describe('fichaDoCliente — contatos, usuários e documentos', () => {
  test('contatos saem na ordem da função, e dizem se vieram do cadastro', () => {
    const c = cenarioDuasEmpresas();
    comClientePromovido(c);
    comContato(c.db, 'org_a', 'oct_tec', 'TECNICO', 'Tulio');
    comContato(c.db, 'org_a', 'oct_rep', 'REPRESENTANTE_LEGAL', 'Doris', true);
    comContato(c.db, 'org_a', 'oct_fin', 'FINANCEIRO', 'Fabio');

    const ficha = fichaDoCliente(c.db, c.ctxFlex, 'org_a');

    assert.deepEqual(
      ficha?.contatos.map((x) => x.tipo),
      ['REPRESENTANTE_LEGAL', 'FINANCEIRO', 'TECNICO'],
    );
    assert.equal(ficha?.contatos[0]?.rotuloTipo, 'Representante legal');
    assert.equal(ficha?.contatos[0]?.doCadastro, true);
    assert.equal(ficha?.contatos[1]?.doCadastro, false);
  });

  test('contato excluído não aparece', () => {
    const c = cenarioDuasEmpresas();
    comClientePromovido(c);
    comContato(c.db, 'org_a', 'oct_fin', 'FINANCEIRO', 'Fabio');
    c.db.run('UPDATE organization_contatos SET excluido_em = ? WHERE id = ?', [AGORA, 'oct_fin']);

    assert.deepEqual(fichaDoCliente(c.db, c.ctxFlex, 'org_a')?.contatos, []);
  });

  test('usuários vinculados vêm com papel, estado da conta e último acesso', () => {
    const c = cenarioDuasEmpresas();
    comClientePromovido(c);
    c.db.run('UPDATE users SET ultimo_acesso_em = ?, cargo = ? WHERE id = ?', [
      AGORA,
      'Diretora',
      'usr_a',
    ]);

    const bloco = fichaDoCliente(c.db, c.ctxFlex, 'org_a')?.usuarios;

    assert.equal(bloco?.disponivel, true);
    if (!bloco?.disponivel) return;
    // Só Ana: o cenário tem um quarto usuário ("Sem vínculo") de propósito sem
    // vínculo nenhum, e ele não é usuário de empresa alguma.
    assert.equal(bloco.itens.length, 1);
    const ana = bloco.itens.find((u) => u.id === 'usr_a');
    assert.equal(ana?.papel, 'CLIENTE_ADMIN');
    assert.equal(ana?.papelNome, 'Administrador da empresa');
    assert.equal(ana?.ativo, true);
    assert.equal(ana?.ultimoAcessoEm, AGORA);
    assert.equal(ana?.cargo, 'Diretora');
  });

  test('vínculo revogado e usuário excluído não contam como usuário da empresa', () => {
    const c = cenarioDuasEmpresas();
    comClientePromovido(c);
    c.db.run('UPDATE memberships SET revogado_em = ? WHERE id = ?', [AGORA, 'mem_a']);
    c.db.run('UPDATE users SET excluido_em = ? WHERE id = ?', [AGORA, 'usr_s']);

    const bloco = fichaDoCliente(c.db, c.ctxFlex, 'org_a')?.usuarios;

    assert.equal(bloco?.disponivel, true);
    if (bloco?.disponivel) assert.deepEqual(bloco.itens, []);
  });

  test('documento sem versão atual é AUSENTE; com versão sem decisão é PENDENTE', () => {
    const c = cenarioDuasEmpresas();
    comClientePromovido(c);
    comDocumento(c.db, 'org_a', 'doc_1', 'tpd_cartao_cnpj', { versao: false });
    comDocumento(c.db, 'org_a', 'doc_2', 'tpd_comprovante_endereco');
    comDocumento(c.db, 'org_a', 'doc_3', 'tpd_contrato_social', { decisao: 'APROVADO' });

    const bloco = fichaDoCliente(c.db, c.ctxFlex, 'org_a')?.documentos;

    assert.equal(bloco?.disponivel, true);
    if (!bloco?.disponivel) return;
    const porId = new Map(bloco.itens.map((d) => [d.id, d]));
    assert.equal(porId.get('doc_1')?.status, 'AUSENTE');
    assert.equal(porId.get('doc_2')?.status, 'PENDENTE');
    assert.equal(porId.get('doc_3')?.status, 'APROVADO');
    assert.equal(porId.get('doc_3')?.versoes, 1);
    assert.equal(porId.get('doc_3')?.decididoEm, AGORA);
  });

  test('tipo sensível esconde título e nome do arquivo de quem não pode abrir', () => {
    const c = cenarioDuasEmpresas();
    comClientePromovido(c);
    comDocumento(c.db, 'org_a', 'doc_s', 'tpd_procuracao', {
      titulo: 'Procuração — Dóris',
      nome: 'procuracao-revogada.pdf',
    });

    const comSensivel = fichaDoCliente(c.db, ctxComPapel(c.db, 'COMERCIAL'), 'org_a')?.documentos;
    const semSensivel = fichaDoCliente(c.db, ctxComPapel(c.db, 'SUPORTE'), 'org_a')?.documentos;

    assert.equal(comSensivel?.disponivel, true);
    assert.equal(semSensivel?.disponivel, true);
    if (!comSensivel?.disponivel || !semSensivel?.disponivel) return;

    assert.equal(comSensivel.itens[0]?.titulo, 'Procuração — Dóris');
    assert.equal(comSensivel.itens[0]?.nomeArquivo, 'procuracao-revogada.pdf');

    // O metadado fica (o tipo existe, está pendente, tem uma versão); o texto
    // que conta o conteúdo, não.
    assert.equal(semSensivel.itens[0]?.sensivel, true);
    assert.equal(semSensivel.itens[0]?.status, 'PENDENTE');
    assert.equal(semSensivel.itens[0]?.titulo, null);
    assert.equal(semSensivel.itens[0]?.nomeArquivo, null);
  });

  test('seção sem permissão vem declarada com o motivo, e não some', () => {
    const c = cenarioDuasEmpresas();
    comClientePromovido(c);
    comDocumento(c.db, 'org_a', 'doc_1', 'tpd_cartao_cnpj');

    // Papel com `cliente.ler` e sem `documento.ler` nem `usuario.ler` não
    // existe entre os semeados — a pendência humana de D-139 é exatamente
    // sobre isso. O cenário é construído tirando as duas permissões de um
    // papel real, que é o que a Flex vai fazer quando editar perfis (seção
    // 6.6): o comportamento precisa estar certo antes de existir o perfil.
    c.db.run(
      `DELETE FROM role_permissions
        WHERE role_id = 'rol_suporte'
          AND permission_id IN ('per_doc_ler', 'per_usuario_ler')`,
    );
    const ctx = ctxComPapel(c.db, 'SUPORTE');

    const ficha = fichaDoCliente(c.db, ctx, 'org_a');

    assert.equal(ficha?.documentos.disponivel, false);
    assert.equal(ficha?.usuarios.disponivel, false);
    if (ficha?.documentos.disponivel === false) {
      assert.match(ficha.documentos.motivo, /não inclui a permissão de ver documentos/);
    }
    if (ficha?.usuarios.disponivel === false) {
      assert.match(ficha.usuarios.motivo, /não inclui a permissão de ver usuários/);
    }
  });
});

describe('fichaDoCliente — histórico e seções futuras', () => {
  test('a lista de atividades é a trilha da empresa, com rótulo legível', () => {
    const c = cenarioDuasEmpresas();
    comClientePromovido(c);
    registrarEvento(
      c.db,
      {
        ator: { tipo: 'USUARIO', userId: 'usr_f', nome: 'Caio (Flex)' },
        origem: { area: 'PAINEL' },
        organizationId: 'org_a',
        acao: 'cliente.promovido',
        entidade: 'organizations',
        entidadeId: 'org_a',
      },
      T0,
    );
    registrarEvento(
      c.db,
      {
        ator: { tipo: 'SISTEMA', nome: 'sistema' },
        origem: { area: 'SISTEMA' },
        organizationId: 'org_a',
        acao: 'acao.que.ninguem.mapeou',
        entidade: 'leads',
        entidadeId: 'led_1',
      },
      new Date('2026-11-26T10:00:00.000Z'),
    );

    const ficha = fichaDoCliente(c.db, c.ctxFlex, 'org_a');

    assert.equal(ficha?.atividades.length, 2);
    // Mais recente primeiro.
    assert.equal(ficha?.atividades[0]?.acao, 'acao.que.ninguem.mapeou');
    // Ação fora do mapa aparece com a própria chave: esconder a linha
    // esconderia atividade real.
    assert.equal(ficha?.atividades[0]?.rotulo, 'acao.que.ninguem.mapeou');
    assert.equal(ficha?.atividades[0]?.autor, 'sistema');
    assert.equal(ficha?.atividades[1]?.rotulo, 'Empresa promovida a cliente');
    assert.equal(ficha?.atividades[1]?.autor, 'Caio (Flex)');
    assert.equal(ficha?.atividadesCortadas, false);
    assert.equal(rotuloDaAcao('cliente.status.alterado'), 'Estado do cliente alterado');
  });

  test('a lista avisa quando está cortada pelo limite', () => {
    const c = cenarioDuasEmpresas();
    comClientePromovido(c);
    for (let i = 0; i < 5; i += 1) {
      registrarEvento(
        c.db,
        {
          ator: { tipo: 'SISTEMA' },
          origem: { area: 'SISTEMA' },
          organizationId: 'org_a',
          acao: 'lead.status.mudou',
          entidade: 'leads',
          entidadeId: 'led_1',
        },
        new Date(T0.getTime() + i * 1000),
      );
    }

    const ficha = fichaDoCliente(c.db, c.ctxFlex, 'org_a', { limiteAtividades: 3 });

    assert.equal(ficha?.atividades.length, 3);
    assert.equal(ficha?.atividadesCortadas, true);
    assert.equal(LIMITE_ATIVIDADES, 30);
  });

  test('o CPF não aparece na lista de atividades, nem como valor alterado', () => {
    const c = cenarioDuasEmpresas();
    comClientePromovido(c);
    // É assim que `dados-empresa.ts` grava a alteração do CPF: o par de
    // valores diz "informado", nunca o número. Se alguém trocar isso, este
    // teste falha aqui, onde o vazamento apareceria.
    registrarEvento(
      c.db,
      {
        ator: { tipo: 'USUARIO', userId: 'usr_a', nome: 'Ana (Alfa)' },
        origem: { area: 'CENTRAL' },
        organizationId: 'org_a',
        acao: 'lead.empresa.atualizada',
        entidade: 'leads',
        entidadeId: 'led_1',
        campo: 'representante_cpf',
        valorAnterior: null,
        valorNovo: 'informado',
      },
      T0,
    );

    const ficha = fichaDoCliente(c.db, ctxComPapel(c.db, 'SUPORTE'), 'org_a');

    assert.equal(ficha?.atividades[0]?.valorNovo, 'informado');
    assert.ok(!JSON.stringify(ficha).includes(CPF));
  });

  test('o histórico de estado vem do mais recente para o mais antigo, com rótulos', () => {
    const c = cenarioDuasEmpresas();
    comClientePromovido(c);
    c.db.run(
      `INSERT INTO organization_status_transicoes
         (id, organization_id, de, para, motivo, nota_interna, ator_nome, origem_area, ocorrido_em, criado_em)
       VALUES
         ('ost_1', 'org_a', 'PROSPECT', 'EM_IMPLANTACAO', NULL, 'Kickoff marcado.', 'Caio (Flex)', 'PAINEL', ?, ?),
         ('ost_2', 'org_a', 'EM_IMPLANTACAO', 'ATIVO', NULL, NULL, 'Caio (Flex)', 'PAINEL', ?, ?)`,
      [AGORA, AGORA, '2026-11-26T10:00:00.000Z', '2026-11-26T10:00:00.000Z'],
    );

    const historico = fichaDoCliente(c.db, c.ctxFlex, 'org_a')?.historicoStatus ?? [];

    assert.equal(historico.length, 2);
    assert.equal(historico[0]?.para, 'ATIVO');
    assert.equal(historico[0]?.rotuloPara, 'Ativo');
    assert.equal(historico[1]?.rotuloDe, 'Prospect');
    assert.equal(historico[1]?.notaInterna, 'Kickoff marcado.');
  });

  test('as seções de fases seguintes são declaradas, e vêm sem dado nenhum', () => {
    const c = cenarioDuasEmpresas();
    comClientePromovido(c);

    const ficha = fichaDoCliente(c.db, c.ctxFlex, 'org_a');

    // Cinco blocos da seção 6.3 sem tabela ainda. O número está no teste de
    // propósito: quando a fase 5 entregar faturas, a seção sai da lista, este
    // teste falha e cobra a troca da declaração por dado real.
    assert.equal(ficha?.secoesFuturas.length, 5);
    assert.deepEqual(
      ficha?.secoesFuturas.map((s) => s.chave),
      ['propostas', 'assinatura', 'financeiro', 'infraestrutura', 'suporte'],
    );
    for (const secao of ficha?.secoesFuturas ?? []) {
      assert.ok(secao.titulo.length > 0);
      assert.ok(secao.conteudo.length > 0);
      // Cada bloco aponta a tarefa que o preenche: a tela mostra isso em vez
      // de prometer prazo ou fingir consulta vazia.
      assert.match(secao.tarefa, /tarefa/);
    }
    assert.equal(SECOES_FUTURAS.length, 5);
  });
});

describe('fichaDoCliente — permissão e isolamento', () => {
  test('sessão de cliente não abre ficha de cliente nenhuma', () => {
    const c = cenarioDuasEmpresas();
    comClientePromovido(c);

    for (const ctx of [c.ctxClienteA, c.ctxClienteB]) {
      assert.throws(
        () => fichaDoCliente(c.db, ctx, 'org_a'),
        (erro: unknown) =>
          erro instanceof EscopoIncorretoError || erro instanceof PermissaoNegadaError,
      );
    }
  });

  test('papel da Flex sem cliente.ler é recusado', () => {
    const c = cenarioDuasEmpresas();
    comClientePromovido(c);
    c.db.run(
      "DELETE FROM role_permissions WHERE role_id = 'rol_suporte' AND permission_id = 'per_cliente_ler'",
    );
    const ctx = ctxComPapel(c.db, 'SUPORTE');

    assert.throws(() => fichaDoCliente(c.db, ctx, 'org_a'), PermissaoNegadaError);
    assert.throws(() => exigirAcessoDeClientes(ctx), PermissaoNegadaError);
  });

  test('nada de outra empresa entra na ficha', () => {
    const c = cenarioDuasEmpresas();
    comClientePromovido(c, 'org_a', 'led_1');
    comClientePromovido(c, 'org_b', 'led_2');
    comContato(c.db, 'org_b', 'oct_b', 'FINANCEIRO', 'Contato de Beta');
    comDocumento(c.db, 'org_b', 'doc_b', 'tpd_cartao_cnpj', { titulo: 'Dossie de Beta' });
    registrarEvento(
      c.db,
      {
        ator: { tipo: 'SISTEMA' },
        origem: { area: 'SISTEMA' },
        organizationId: 'org_b',
        acao: 'lead.enviado',
        entidade: 'leads',
        entidadeId: 'led_2',
      },
      T0,
    );

    const ficha = fichaDoCliente(c.db, c.ctxFlex, 'org_a');
    const texto = JSON.stringify(ficha);

    assert.ok(!texto.includes('org_b'), 'a ficha de Alfa citou a organização Beta');
    assert.ok(!texto.includes('led_2'));
    assert.ok(!texto.includes('Contato de Beta'));
    assert.ok(!texto.includes('Dossie de Beta'));
    assert.ok(!texto.includes('usr_b'));
  });

  test('cadastro de origem apontando para outra empresa não é lido', () => {
    const c = cenarioDuasEmpresas();
    comClientePromovido(c, 'org_a', 'led_1');
    comClientePromovido(c, 'org_b', 'led_2');
    // Dado torto: a ficha de Alfa aponta o cadastro de Beta. A leitura confere
    // a organização junto do id, então ela não traz o cadastro alheio — e o
    // CPF de Beta não vaza por esse caminho.
    c.db.run("UPDATE organizations SET lead_origem_id = 'led_2' WHERE id = 'org_a'");

    const ficha = fichaDoCliente(c.db, c.ctxFlex, 'org_a');

    assert.equal(ficha?.cadastroDeOrigem, null);
    assert.equal(ficha?.representante.cpfMascarado, null);
  });
});

describe('carteira de clientes', () => {
  test('lista só empresa promovida, com contagem por estado', () => {
    const c = cenarioDuasEmpresas();
    comClientePromovido(c, 'org_a');

    const pagina = carteiraDeClientes(c.db, c.ctxFlex, filtroDaCarteira());

    assert.equal(pagina.total, 1);
    assert.equal(pagina.linhas[0]?.id, 'org_a');
    assert.equal(pagina.linhas[0]?.rotuloStatus, 'Prospect');
    assert.equal(pagina.linhas[0]?.usuariosAtivos, 1);
    assert.equal(pagina.linhas[0]?.cadastroDeOrigemId, 'led_1');
    assert.equal(pagina.primeiro, 1);
    assert.equal(pagina.ultimo, 1);
    // Os cinco estados aparecem, inclusive os de total zero: atalho que
    // desaparece faz a tela parecer outra a cada carga.
    assert.equal(pagina.porEstado.length, 5);
    assert.equal(pagina.porEstado.find((e) => e.estado === 'PROSPECT')?.total, 1);
    assert.equal(pagina.porEstado.find((e) => e.estado === 'ATIVO')?.total, 0);
  });

  test('carteira vazia é estado verdadeiro, com cadastros no banco', () => {
    const c = cenarioDuasEmpresas();

    const pagina = carteiraDeClientes(c.db, c.ctxFlex, filtroDaCarteira());

    assert.equal(pagina.total, 0);
    assert.deepEqual(pagina.linhas, []);
    assert.equal(pagina.primeiro, 0);
    assert.equal(pagina.ultimo, 0);
  });

  test('empresa excluída sai da carteira', () => {
    const c = cenarioDuasEmpresas();
    comClientePromovido(c, 'org_a');
    c.db.run('UPDATE organizations SET excluido_em = ? WHERE id = ?', [AGORA, 'org_a']);

    assert.equal(carteiraDeClientes(c.db, c.ctxFlex, filtroDaCarteira()).total, 0);
  });

  test('busca acha por nome, fantasia e CNPJ digitado como der', () => {
    const c = cenarioDuasEmpresas();
    comClientePromovido(c, 'org_a');

    const busca = (termo: string) =>
      carteiraDeClientes(c.db, c.ctxFlex, filtroDaCarteira({ busca: termo })).total;

    assert.equal(busca('alfa leilões'), 1);
    assert.equal(busca('Alfa Leilões'), 1);
    assert.equal(busca('11.111.111/0001-91'), 1);
    assert.equal(busca('beta'), 0);
  });

  test('curinga digitado na busca é texto, não padrão', () => {
    const c = cenarioDuasEmpresas();
    comClientePromovido(c, 'org_a');

    // Sem o escape, `%` devolveria a carteira inteira como se fosse resultado.
    assert.equal(carteiraDeClientes(c.db, c.ctxFlex, filtroDaCarteira({ busca: '%' })).total, 0);
    assert.equal(carteiraDeClientes(c.db, c.ctxFlex, filtroDaCarteira({ busca: '_' })).total, 0);
  });

  test('filtro de estado recorta a lista e não a contagem por estado', () => {
    const c = cenarioDuasEmpresas();
    comClientePromovido(c, 'org_a');

    const pagina = carteiraDeClientes(c.db, c.ctxFlex, filtroDaCarteira({ estado: 'ATIVO' }));

    assert.equal(pagina.total, 0);
    assert.equal(pagina.porEstado.find((e) => e.estado === 'PROSPECT')?.total, 1);
  });

  test('a URL leva só o que difere do padrão, e volta igual', () => {
    const limpo = filtroDaCarteira();
    assert.equal(urlDaCarteira(limpo), '/admin/clientes');
    assert.equal(carteiraSemRecorte(limpo), true);
    assert.equal(limpo.porPagina, POR_PAGINA_PADRAO);

    const filtro = filtroDaCarteira({ estado: 'ATIVO', busca: 'alfa', ordenar: 'desde' });
    assert.equal(carteiraSemRecorte(filtro), false);
    const url = urlDaCarteira(filtro);
    assert.ok(url.includes('estado=ATIVO'));
    assert.ok(url.includes('busca=alfa'));
    assert.ok(url.includes('ordenar=desde'));
    // `desde` tem direção padrão `desc`, então ela não vai para a URL.
    assert.ok(!url.includes('direcao='));
  });

  test('valor inventado na URL cai no padrão em silêncio', () => {
    const filtro = filtroDaCarteira({
      estado: 'INVENTADO',
      ordenar: 'lucro',
      direcao: 'torto',
      pagina: 'abc',
      porPagina: '9999',
    });

    assert.equal(filtro.estado, null);
    assert.equal(filtro.ordenarPor, 'empresa');
    assert.equal(filtro.direcao, 'asc');
    assert.equal(filtro.pagina, 1);
    assert.equal(filtro.porPagina, 100);
  });

  test('página além do fim volta para a última', () => {
    const c = cenarioDuasEmpresas();
    comClientePromovido(c, 'org_a');

    const pagina = carteiraDeClientes(
      c.db,
      c.ctxFlex,
      filtroDaCarteira({ pagina: '99', porPagina: '10' }),
    );

    assert.equal(pagina.pagina, 1);
    assert.equal(pagina.paginas, 1);
    assert.equal(pagina.linhas.length, 1);
  });

  test('sessão de cliente não lê a carteira', () => {
    const c = cenarioDuasEmpresas();
    comClientePromovido(c, 'org_a');

    assert.throws(
      () => carteiraDeClientes(c.db, c.ctxClienteA, filtroDaCarteira()),
      (erro: unknown) =>
        erro instanceof EscopoIncorretoError || erro instanceof PermissaoNegadaError,
    );
  });
});
