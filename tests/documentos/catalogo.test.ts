/**
 * Catálogo de documentos exigidos, configurável pelo Painel (tarefa 3.7,
 * seções 4.4 e 6.6).
 *
 * O que estes testes cobram, por ordem de custo se estiver errado:
 *
 *  1. **permissão.** Configurar exigência documental é ato de Painel com
 *     permissão própria: comercial, suporte e técnico não mexem no catálogo, e
 *     sessão de cliente não entra nem com o papel mais alto do cliente;
 *  2. **obrigatório x condicional**, que é a literalidade da tarefa:
 *     condicional sem dizer quando se aplica não entra, e trocar para
 *     obrigatório apaga a condição em vez de deixá-la mentindo na tela;
 *  3. **a chave é imutável e única**, inclusive contra tipo desativado —
 *     ela é a referência dos pedidos já abertos (`lead_pendencias.referencia`);
 *  4. **o catálogo não anuncia o que o envio recusaria**: formato sem
 *     assinatura conhecida e teto acima do limite global da plataforma;
 *  5. **desativar não abandona pedido vivo**, e desligar "vários arquivos"
 *     não é possível onde já existe empresa com dois dossiês do tipo;
 *  6. **o efeito chega ao interessado**: tipo novo obrigatório passa a ser
 *     exigido na Central, e tipo desativado sai da lista;
 *  7. **trilha** (seção 8): campo, valor anterior e valor novo, com autor, e
 *     sem linha quando nada mudou.
 */
import { test, describe, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { cenarioDuasEmpresas, ctxComPapel, T0, type Cenario } from '../ajuda/cenario.ts';
import type { Banco } from '../../lib/db/driver.ts';
import { PermissaoNegadaError } from '../../lib/auth/rbac.ts';
import { definirEscritor } from '../../lib/log.ts';
import {
  ACAO_CATALOGO,
  LIMITES_CATALOGO,
  catalogoComUso,
  criarTipoDocumento,
  editarTipoDocumento,
  mensagemRecusaCatalogo,
  usoDoTipo,
  FORMATOS_VERIFICAVEIS,
  type ContextoCatalogo,
  type EntradaCriacao,
  type MotivoRecusaCatalogo,
} from '../../lib/documentos/catalogo.ts';
import { tipoPorChave, tiposDeDocumento } from '../../lib/documentos/upload.ts';
import { formatoVerificavel } from '../../lib/documentos/arquivo.ts';
import { visaoDosDocumentos } from '../../lib/cadastro/visao-documentos.ts';
import { config } from '../../lib/config/ambiente.ts';

definirEscritor(() => {});

const AGORA = T0.toISOString();

/** Trilha com ator humano: a seção 8 exige autor em toda alteração. */
const CTX: ContextoCatalogo = {
  ator: { tipo: 'USUARIO', userId: 'usr_f', email: 'caio@flex.test', nome: 'Caio (Flex)' },
  origem: { area: 'PAINEL', ip: '198.51.100.9', userAgent: 'teste' },
  agora: T0,
};

let cenario: Cenario;

beforeEach(() => {
  cenario = cenarioDuasEmpresas();
});

afterEach(() => {
  cenario.db.close();
});

const BASE: EntradaCriacao = {
  chave: 'BALANCO_PATRIMONIAL',
  nome: 'Balanço patrimonial do último exercício',
  obrigatoriedade: 'OBRIGATORIO',
  escopo: 'EMPRESA',
};

function criar(entrada: Partial<EntradaCriacao> = {}) {
  return criarTipoDocumento(cenario.db, cenario.ctxFlex, { ...BASE, ...entrada }, CTX);
}

function editar(tipoId: string, campos: Parameters<typeof editarTipoDocumento>[2] | object) {
  return editarTipoDocumento(
    cenario.db,
    cenario.ctxFlex,
    { tipoId, ...(campos as object) },
    CTX,
  );
}

function recusa(resultado: ReturnType<typeof criar>): MotivoRecusaCatalogo {
  assert.equal(resultado.ok, false, 'esperava recusa e veio sucesso');
  return (resultado as { ok: false; motivo: MotivoRecusaCatalogo }).motivo;
}

function tipoId(resultado: ReturnType<typeof criar>): string {
  assert.equal(resultado.ok, true, 'esperava sucesso e veio recusa');
  return (resultado as { ok: true; tipoId: string }).tipoId;
}

function trilha(db: Banco, acao?: string) {
  const onde = acao ? 'WHERE acao = ?' : "WHERE acao LIKE 'tipo_documento.%'";
  return db.query<{
    acao: string;
    entidade: string;
    entidade_id: string;
    campo: string | null;
    valor_anterior: string | null;
    valor_novo: string | null;
    organization_id: string | null;
    ator_user_id: string | null;
    ator_email: string | null;
    detalhe: string | null;
  }>(
    `SELECT acao, entidade, entidade_id, campo, valor_anterior, valor_novo,
            organization_id, ator_user_id, ator_email, detalhe
       FROM audit_log ${onde} ORDER BY campo`,
    acao ? [acao] : [],
  );
}

/** Lead enviado da organização Alfa, para pedido de complementação e dossiê. */
function inserirLead(db: Banco, org = 'org_a', id = 'lead_1'): string {
  db.run(
    `INSERT INTO leads
       (id, organization_id, protocolo, status, status_em, enviado_em, razao_social,
        cnpj, criado_em, atualizado_em)
     VALUES (?, ?, ?, 'ENVIADO', ?, ?, 'Alfa Leilões Ltda', '11111111000191', ?, ?)`,
    [id, org, `FX-${id}`, AGORA, AGORA, AGORA, AGORA],
  );
  return id;
}

function inserirPendencia(
  db: Banco,
  chaveTipo: string,
  status = 'ABERTA',
  leadId = 'lead_1',
  id = 'pnd_1',
): void {
  db.run(
    `INSERT INTO lead_pendencias
       (id, organization_id, lead_id, tipo, referencia, descricao, status,
        resolvida_em, respondida_em, criado_em, atualizado_em)
     VALUES (?, 'org_a', ?, 'DOCUMENTO', ?, 'Envie o documento solicitado pela equipe.', ?, ?, ?, ?, ?)`,
    [
      id,
      leadId,
      chaveTipo,
      status,
      status === 'RESOLVIDA' ? AGORA : null,
      status === 'RESPONDIDA' ? AGORA : null,
      AGORA,
      AGORA,
    ],
  );
}

/** Dossiê vazio do tipo, só para contar uso. */
function inserirDossie(db: Banco, tipo: string, org: string, id: string, titulo: string | null) {
  db.run(
    `INSERT INTO documentos (id, organization_id, lead_id, tipo_documento_id, titulo, criado_em, atualizado_em)
     VALUES (?, ?, NULL, ?, ?, ?, ?)`,
    [id, org, tipo, titulo, AGORA, AGORA],
  );
}

describe('permissão (seção 6.6)', () => {
  test('o administrador master configura o catálogo', () => {
    assert.equal(criar().ok, true);
  });

  for (const papel of ['COMERCIAL', 'FINANCEIRO', 'SUPORTE', 'TECNICO']) {
    test(`${papel} não configura o catálogo`, () => {
      const ctx = ctxComPapel(cenario.db, papel);
      assert.throws(
        () => criarTipoDocumento(cenario.db, ctx, BASE, CTX),
        PermissaoNegadaError,
      );
    });
  }

  test('comercial, que analisa documento, ainda não edita o catálogo', () => {
    const id = tipoId(criar());
    const ctx = ctxComPapel(cenario.db, 'COMERCIAL');
    assert.equal(ctx.permissoes.has('documento.analisar'), true);
    assert.throws(
      () => editarTipoDocumento(cenario.db, ctx, { tipoId: id, nome: 'Outro nome' }, CTX),
      PermissaoNegadaError,
    );
  });

  test('sessão de cliente não entra no catálogo nem como administrador da empresa', () => {
    assert.throws(
      () => criarTipoDocumento(cenario.db, cenario.ctxClienteA, BASE, CTX),
      PermissaoNegadaError,
    );
  });

  test('a permissão é conferida antes de qualquer gravação', () => {
    const ctx = ctxComPapel(cenario.db, 'SUPORTE');
    assert.throws(() => criarTipoDocumento(cenario.db, ctx, BASE, CTX), PermissaoNegadaError);
    assert.equal(tipoPorChave(cenario.db, BASE.chave), null);
    assert.equal(trilha(cenario.db).length, 0);
  });
});

describe('criação', () => {
  test('o tipo novo entra no catálogo com o que foi configurado', () => {
    const id = tipoId(
      criar({
        descricao: 'Demonstração contábil do último exercício encerrado.',
        formatosMime: ['application/pdf'],
        tamanhoMaximoBytes: 1_000_000,
        sensivel: true,
        ordem: 25,
      }),
    );

    const tipo = tipoPorChave(cenario.db, 'BALANCO_PATRIMONIAL');
    assert.ok(tipo);
    assert.equal(tipo.id, id);
    assert.equal(tipo.obrigatoriedade, 'OBRIGATORIO');
    assert.equal(tipo.condicao, null);
    assert.equal(tipo.escopo, 'EMPRESA');
    assert.equal(tipo.formatos_mime, '["application/pdf"]');
    assert.equal(tipo.tamanho_maximo_bytes, 1_000_000);
    assert.equal(tipo.sensivel, 1);
    assert.equal(tipo.multiplos, 0);
    assert.equal(tipo.ordem, 25);
    assert.equal(tipo.ativo, 1);
    assert.equal(tipo.atualizado_por_user_id ?? null, cenario.ctxFlex.userId);
  });

  test('sem formatos informados vale o padrão PDF, JPG e PNG (seção 4.4)', () => {
    criar();
    const tipo = tipoPorChave(cenario.db, 'BALANCO_PATRIMONIAL');
    assert.deepEqual(JSON.parse(tipo!.formatos_mime), [
      'application/pdf',
      'image/jpeg',
      'image/png',
    ]);
  });

  test('a chave é normalizada: minúscula sobe e espaço vira sublinhado', () => {
    const resultado = criar({ chave: ' certidao negativa ' });
    assert.equal(resultado.ok, true);
    assert.ok(tipoPorChave(cenario.db, 'CERTIDAO_NEGATIVA'));
  });

  test('chave fora do formato é recusada', () => {
    assert.equal(recusa(criar({ chave: '1-certidao' })), 'chave_invalida');
    assert.equal(recusa(criar({ chave: 'AB' })), 'chave_curta');
    assert.equal(recusa(criar({ chave: 'A'.repeat(41) })), 'chave_longa');
    assert.equal(recusa(criar({ chave: '   ' })), 'chave_ausente');
  });

  test('chave repetida é recusada, inclusive a de tipo desativado', () => {
    const id = tipoId(criar());
    assert.equal(recusa(criar()), 'chave_em_uso');

    assert.equal(editar(id, { ativo: false }).ok, true);
    assert.equal(recusa(criar()), 'chave_em_uso');
  });

  test('a chave de um tipo do catálogo inicial continua reservada', () => {
    assert.equal(recusa(criar({ chave: 'CARTAO_CNPJ' })), 'chave_em_uso');
    assert.equal(tiposDeDocumento(cenario.db, { incluirInativos: true }).length, 6);
  });
});

describe('obrigatório, condicional e opcional (o que a tarefa 3.7 pede)', () => {
  test('condicional sem dizer quando se aplica não entra', () => {
    assert.equal(recusa(criar({ obrigatoriedade: 'CONDICIONAL' })), 'condicao_ausente');
    assert.equal(
      recusa(criar({ obrigatoriedade: 'CONDICIONAL', condicao: 'às vezes' })),
      'condicao_curta',
    );
    assert.equal(
      recusa(
        criar({ obrigatoriedade: 'CONDICIONAL', condicao: 'x'.repeat(301) }),
      ),
      'condicao_longa',
    );
  });

  test('condicional com condição entra, e a condição chega ao interessado', () => {
    const id = tipoId(
      criar({
        obrigatoriedade: 'CONDICIONAL',
        condicao: 'Quando a empresa tiver menos de um ano de constituição.',
      }),
    );
    const tipo = tipoPorChave(cenario.db, 'BALANCO_PATRIMONIAL');
    assert.equal(tipo!.id, id);
    assert.equal(tipo!.obrigatoriedade, 'CONDICIONAL');
    assert.match(tipo!.condicao ?? '', /menos de um ano/);
  });

  test('passar de condicional a obrigatório apaga a condição', () => {
    const id = tipoId(
      criar({
        obrigatoriedade: 'CONDICIONAL',
        condicao: 'Quando a empresa tiver menos de um ano de constituição.',
      }),
    );
    assert.equal(editar(id, { obrigatoriedade: 'OBRIGATORIO' }).ok, true);

    const tipo = tipoPorChave(cenario.db, 'BALANCO_PATRIMONIAL');
    assert.equal(tipo!.obrigatoriedade, 'OBRIGATORIO');
    assert.equal(tipo!.condicao, null, 'condição pendurada em exigência que vale sempre mente');
  });

  test('voltar a condicional exige a condição de novo', () => {
    const id = tipoId(criar({ obrigatoriedade: 'OPCIONAL' }));
    assert.equal(
      recusa(editar(id, { obrigatoriedade: 'CONDICIONAL' }) as ReturnType<typeof criar>),
      'condicao_ausente',
    );
  });

  test('faixa fora do catálogo é recusada', () => {
    assert.equal(recusa(criar({ obrigatoriedade: 'TALVEZ' })), 'obrigatoriedade_invalida');
  });
});

describe('o catálogo não anuncia o que o envio recusaria', () => {
  test('formato sem assinatura conhecida é recusado', () => {
    assert.equal(
      recusa(criar({ formatosMime: ['application/pdf', 'application/zip'] })),
      'formato_nao_verificavel',
    );
  });

  test('lista de formatos vazia é recusada', () => {
    assert.equal(recusa(criar({ formatosMime: [] })), 'formatos_vazios');
    assert.equal(recusa(criar({ formatosMime: ['  '] })), 'formatos_vazios');
  });

  test('formato é normalizado e não repete', () => {
    criar({ formatosMime: ['APPLICATION/PDF; charset=utf-8', 'application/pdf', 'image/png'] });
    const tipo = tipoPorChave(cenario.db, 'BALANCO_PATRIMONIAL');
    assert.deepEqual(JSON.parse(tipo!.formatos_mime), ['application/pdf', 'image/png']);
  });

  test('teto de tamanho acima do limite da plataforma é recusado', () => {
    assert.equal(
      recusa(criar({ tamanhoMaximoBytes: config.documentoTamanhoMaximoBytes + 1 })),
      'tamanho_acima_do_global',
    );
    assert.equal(
      criar({ tamanhoMaximoBytes: config.documentoTamanhoMaximoBytes }).ok,
      true,
    );
  });

  test('teto de tamanho inválido é recusado', () => {
    assert.equal(recusa(criar({ tamanhoMaximoBytes: 0 })), 'tamanho_invalido');
    assert.equal(recusa(criar({ tamanhoMaximoBytes: -10 })), 'tamanho_invalido');
    assert.equal(recusa(criar({ tamanhoMaximoBytes: 1.5 })), 'tamanho_invalido');
  });

  test('ordem fora da faixa é recusada', () => {
    assert.equal(recusa(criar({ ordem: -1 })), 'ordem_invalida');
    assert.equal(recusa(criar({ ordem: 10_000 })), 'ordem_invalida');
    assert.equal(recusa(criar({ ordem: 3.5 })), 'ordem_invalida');
  });

  test('nome fora dos limites é recusado', () => {
    assert.equal(recusa(criar({ nome: '   ' })), 'nome_ausente');
    assert.equal(recusa(criar({ nome: 'ab' })), 'nome_curto');
    assert.equal(recusa(criar({ nome: 'n'.repeat(151) })), 'nome_longo');
  });

  test('descrição longa é recusada', () => {
    assert.equal(
      recusa(criar({ descricao: 'd'.repeat(LIMITES_CATALOGO.descricao.maximo + 1) })),
      'descricao_longa',
    );
  });

  test('escopo fora do catálogo é recusado', () => {
    assert.equal(recusa(criar({ escopo: 'CONTADOR' })), 'escopo_invalido');
  });
});

describe('edição', () => {
  test('campo ausente preserva o que estava gravado', () => {
    const id = tipoId(criar({ descricao: 'Texto original.', ordem: 70, sensivel: true }));
    assert.equal(editar(id, { nome: 'Balanço patrimonial assinado' }).ok, true);

    const tipo = tipoPorChave(cenario.db, 'BALANCO_PATRIMONIAL');
    assert.equal(tipo!.nome, 'Balanço patrimonial assinado');
    assert.equal(tipo!.descricao, 'Texto original.');
    assert.equal(tipo!.ordem, 70);
    assert.equal(tipo!.sensivel, 1);
  });

  test('campo nulo apaga o que é opcional', () => {
    const id = tipoId(criar({ descricao: 'Texto original.', tamanhoMaximoBytes: 500_000 }));
    assert.equal(editar(id, { descricao: null, tamanhoMaximoBytes: null }).ok, true);

    const tipo = tipoPorChave(cenario.db, 'BALANCO_PATRIMONIAL');
    assert.equal(tipo!.descricao, null);
    assert.equal(tipo!.tamanho_maximo_bytes, null);
  });

  test('edição sem mudança nenhuma não grava nem trilha', () => {
    const id = tipoId(criar());
    const antes = trilha(cenario.db).length;

    const resultado = editar(id, { nome: BASE.nome });
    assert.equal(resultado.ok, true);
    assert.equal((resultado as { ok: true; alterou: boolean }).alterou, false);
    assert.equal(trilha(cenario.db).length, antes, 'trilha de "mudou de X para X" esconde o que importa');
  });

  test('a chave não muda', () => {
    const id = tipoId(criar());
    assert.equal(
      recusa(editar(id, { chave: 'OUTRA_CHAVE' }) as ReturnType<typeof criar>),
      'chave_imutavel',
    );
    assert.ok(tipoPorChave(cenario.db, 'BALANCO_PATRIMONIAL'));
  });

  test('mandar a mesma chave de volta é aceito', () => {
    const id = tipoId(criar());
    assert.equal(editar(id, { chave: 'balanco_patrimonial', ordem: 11 }).ok, true);
    assert.equal(tipoPorChave(cenario.db, 'BALANCO_PATRIMONIAL')!.ordem, 11);
  });

  test('tipo inexistente é recusado sem explodir', () => {
    assert.equal(recusa(editar('tpd_que_nao_existe', { nome: 'Qualquer' }) as ReturnType<typeof criar>), 'tipo_inexistente');
  });
});

describe('desativar e reativar', () => {
  test('tipo desativado sai da lista exigida e continua no catálogo', () => {
    const id = tipoId(criar());
    assert.equal(tiposDeDocumento(cenario.db).length, 7);

    assert.equal(editar(id, { ativo: false }).ok, true);
    assert.equal(tiposDeDocumento(cenario.db).length, 6);
    assert.equal(tiposDeDocumento(cenario.db, { incluirInativos: true }).length, 7);
    assert.equal(tipoPorChave(cenario.db, 'BALANCO_PATRIMONIAL')!.ativo, 0);
  });

  test('não se desativa tipo com pedido aberto com o interessado', () => {
    const id = tipoId(criar());
    inserirLead(cenario.db);
    inserirPendencia(cenario.db, 'BALANCO_PATRIMONIAL', 'ABERTA');

    assert.equal(recusa(editar(id, { ativo: false }) as ReturnType<typeof criar>), 'pendencia_viva');
    assert.equal(tipoPorChave(cenario.db, 'BALANCO_PATRIMONIAL')!.ativo, 1);
  });

  test('pedido já respondido também trava a desativação', () => {
    const id = tipoId(criar());
    inserirLead(cenario.db);
    inserirPendencia(cenario.db, 'BALANCO_PATRIMONIAL', 'RESPONDIDA');

    assert.equal(recusa(editar(id, { ativo: false }) as ReturnType<typeof criar>), 'pendencia_viva');
  });

  test('pedido encerrado não trava a desativação', () => {
    const id = tipoId(criar());
    inserirLead(cenario.db);
    inserirPendencia(cenario.db, 'BALANCO_PATRIMONIAL', 'RESOLVIDA');

    assert.equal(editar(id, { ativo: false }).ok, true);
  });

  test('pedido de outro tipo não trava a desativação', () => {
    const id = tipoId(criar());
    inserirLead(cenario.db);
    inserirPendencia(cenario.db, 'CARTAO_CNPJ', 'ABERTA');

    assert.equal(editar(id, { ativo: false }).ok, true);
  });

  test('reativar é sempre possível', () => {
    const id = tipoId(criar());
    assert.equal(editar(id, { ativo: false }).ok, true);
    assert.equal(editar(id, { ativo: true }).ok, true);
    assert.equal(tipoPorChave(cenario.db, 'BALANCO_PATRIMONIAL')!.ativo, 1);
  });
});

describe('vários arquivos por tipo', () => {
  test('desligar "vários" é recusado onde já existe empresa com dois dossiês', () => {
    const id = tipoId(criar({ multiplos: true }));
    inserirDossie(cenario.db, id, 'org_a', 'doc_1', 'Balanço 2024');
    inserirDossie(cenario.db, id, 'org_a', 'doc_2', 'Balanço 2025');

    assert.equal(recusa(editar(id, { multiplos: false }) as ReturnType<typeof criar>), 'multiplos_em_uso');
    assert.equal(tipoPorChave(cenario.db, 'BALANCO_PATRIMONIAL')!.multiplos, 1);
  });

  test('um dossiê sem título por empresa não trava, mesmo em duas empresas', () => {
    const id = tipoId(criar({ multiplos: true }));
    inserirDossie(cenario.db, id, 'org_a', 'doc_1', null);
    inserirDossie(cenario.db, id, 'org_b', 'doc_2', null);

    assert.equal(editar(id, { multiplos: false }).ok, true);
  });

  test('dossiê titulado já excluído não trava', () => {
    const id = tipoId(criar({ multiplos: true }));
    inserirDossie(cenario.db, id, 'org_a', 'doc_1', null);
    inserirDossie(cenario.db, id, 'org_a', 'doc_2', 'Balanço 2025');
    cenario.db.run("UPDATE documentos SET excluido_em = ? WHERE id = 'doc_2'", [AGORA]);

    assert.equal(editar(id, { multiplos: false }).ok, true);
  });

  test('ligar "vários" é sempre possível', () => {
    const id = tipoId(criar());
    inserirDossie(cenario.db, id, 'org_a', 'doc_1', null);
    assert.equal(editar(id, { multiplos: true }).ok, true);
  });
});

describe('uso de cada tipo (o que a tela precisa dizer antes de desativar)', () => {
  test('conta dossiês, empresas com vários e pedidos vivos', () => {
    const id = tipoId(criar({ multiplos: true }));
    inserirDossie(cenario.db, id, 'org_a', 'doc_1', 'A');
    inserirDossie(cenario.db, id, 'org_a', 'doc_2', 'B');
    inserirDossie(cenario.db, id, 'org_b', 'doc_3', 'C');
    inserirLead(cenario.db);
    inserirPendencia(cenario.db, 'BALANCO_PATRIMONIAL', 'ABERTA');

    assert.deepEqual(usoDoTipo(cenario.db, cenario.ctxFlex, id), {
      dossies: 3,
      dossiesAguardando: 3,
      dossiesComTitulo: 3,
      organizacoesComVarios: 1,
      pendenciasVivas: 1,
    });
  });

  test('o catálogo com uso traz ativo e inativo, na ordem configurada', () => {
    const id = tipoId(criar({ ordem: 1 }));
    assert.equal(editar(id, { ativo: false }).ok, true);

    const lista = catalogoComUso(cenario.db, cenario.ctxFlex);
    assert.equal(lista.length, 7);
    assert.equal(lista[0]!.tipo.id, id, 'ordem 1 vem antes do catálogo inicial, que começa em 10');
    assert.equal(lista[0]!.tipo.ativo, 0);
    assert.deepEqual(lista[0]!.uso, {
      dossies: 0,
      dossiesAguardando: 0,
      dossiesComTitulo: 0,
      organizacoesComVarios: 0,
      pendenciasVivas: 0,
    });
  });
});

describe('o efeito chega ao interessado (seção 4.4 e Central)', () => {
  test('tipo novo obrigatório passa a ser exigido no cadastro', () => {
    inserirLead(cenario.db);
    const antes = visaoDosDocumentos(cenario.db, cenario.ctxClienteA);
    assert.equal(
      antes.grupos.some((g) => g.chave === 'BALANCO_PATRIMONIAL'),
      false,
    );

    criar();

    const depois = visaoDosDocumentos(cenario.db, cenario.ctxClienteA);
    const grupo = depois.grupos.find((g) => g.chave === 'BALANCO_PATRIMONIAL');
    assert.ok(grupo, 'a exigência nova tem de aparecer para quem está cadastrando');
    assert.equal(grupo.obrigatoriedade, 'OBRIGATORIO');
    assert.equal(
      depois.obrigatoriosFaltando,
      antes.obrigatoriosFaltando + 1,
      'exigência nova sem envio entra na conta do que falta',
    );
  });

  test('tipo desativado sai da lista do interessado', () => {
    inserirLead(cenario.db);
    const cartao = tipoPorChave(cenario.db, 'CARTAO_CNPJ')!;

    assert.equal(editar(cartao.id, { ativo: false }).ok, true);

    const visao = visaoDosDocumentos(cenario.db, cenario.ctxClienteA);
    assert.equal(
      visao.grupos.some((g) => g.chave === 'CARTAO_CNPJ'),
      false,
    );
  });

  test('o teto de tamanho configurado chega à tela de envio', () => {
    inserirLead(cenario.db);
    const cartao = tipoPorChave(cenario.db, 'CARTAO_CNPJ')!;
    assert.equal(editar(cartao.id, { tamanhoMaximoBytes: 400_000 }).ok, true);

    const visao = visaoDosDocumentos(cenario.db, cenario.ctxClienteA);
    const grupo = visao.grupos.find((g) => g.chave === 'CARTAO_CNPJ');
    assert.equal(grupo!.tetoBytes, 400_000);
  });
});

describe('trilha (seção 8)', () => {
  test('a criação registra cada campo, com autor e sem tenant', () => {
    const id = tipoId(criar({ descricao: 'Demonstração contábil.' }));
    const linhas = trilha(cenario.db, ACAO_CATALOGO.criado);

    // Uma linha por campo que tem valor. Campo que nasce vazio (condição de
    // tipo obrigatório, teto de tamanho herdado do global) não gera linha:
    // 'de nada para nada' não é alteração.
    assert.deepEqual(linhas.map((l) => l.campo).sort(), [
      'ativo',
      'descricao',
      'escopo',
      'formatos_mime',
      'multiplos',
      'nome',
      'obrigatoriedade',
      'ordem',
      'sensivel',
    ]);
    for (const linha of linhas) {
      assert.equal(linha.entidade, 'tipos_documento');
      assert.equal(linha.entidade_id, id);
      assert.equal(linha.organization_id, null, 'configuração da Flex não é dado de cliente');
      assert.equal(linha.ator_user_id, 'usr_f');
      assert.equal(linha.ator_email, 'caio@flex.test');
      assert.match(linha.detalhe ?? '', /BALANCO_PATRIMONIAL/);
    }
    const nome = linhas.find((l) => l.campo === 'nome');
    assert.equal(nome!.valor_anterior, null);
    assert.equal(nome!.valor_novo, BASE.nome);
  });

  test('a alteração registra valor anterior e valor novo, só do que mudou', () => {
    const id = tipoId(criar({ ordem: 60 }));
    assert.equal(
      editar(id, { obrigatoriedade: 'CONDICIONAL', condicao: 'Quando a empresa for S.A.' }).ok,
      true,
    );

    const linhas = trilha(cenario.db, ACAO_CATALOGO.alterado);
    assert.deepEqual(
      linhas.map((l) => l.campo).sort(),
      ['condicao', 'obrigatoriedade'],
      'ordem e nome não mudaram e não geram linha',
    );
    const faixa = linhas.find((l) => l.campo === 'obrigatoriedade');
    assert.equal(faixa!.valor_anterior, 'OBRIGATORIO');
    assert.equal(faixa!.valor_novo, 'CONDICIONAL');
  });

  test('a desativação fica na trilha como mudança de `ativo`', () => {
    const id = tipoId(criar());
    assert.equal(editar(id, { ativo: false }).ok, true);

    const linhas = trilha(cenario.db, ACAO_CATALOGO.alterado);
    assert.deepEqual(linhas.map((l) => l.campo), ['ativo']);
    assert.equal(linhas[0]!.valor_anterior, '1');
    assert.equal(linhas[0]!.valor_novo, '0');
  });
});

describe('mensagens de recusa', () => {
  test('todo motivo tem mensagem própria, sem jargão de banco', () => {
    const motivos: MotivoRecusaCatalogo[] = [
      'tipo_inexistente',
      'chave_ausente',
      'chave_invalida',
      'chave_curta',
      'chave_longa',
      'chave_em_uso',
      'chave_imutavel',
      'nome_ausente',
      'nome_curto',
      'nome_longo',
      'descricao_longa',
      'obrigatoriedade_invalida',
      'condicao_ausente',
      'condicao_curta',
      'condicao_longa',
      'escopo_invalido',
      'formatos_vazios',
      'formato_nao_verificavel',
      'tamanho_invalido',
      'tamanho_acima_do_global',
      'ordem_invalida',
      'multiplos_em_uso',
      'pendencia_viva',
    ];
    const vistas = new Set<string>();
    for (const motivo of motivos) {
      const texto = mensagemRecusaCatalogo(motivo, '123');
      assert.ok(texto.length > 10, `mensagem curta demais em ${motivo}`);
      assert.doesNotMatch(texto, /MIME|SQL|null|CHECK/i, `jargão em ${motivo}`);
      assert.equal(vistas.has(texto), false, `mensagem repetida em ${motivo}`);
      vistas.add(texto);
    }
  });
});

describe('achados da revisão independente da 3.7', () => {
  /** Dossiê com uma versão: `decisao` nula é "na fila de análise". */
  function inserirVersao(
    db: Banco,
    documentoId: string,
    org: string,
    id: string,
    decisao: string | null,
  ) {
    db.run(
      `INSERT INTO documento_versoes
         (id, organization_id, documento_id, numero, atual, nome_original, tipo_mime,
          tamanho_bytes, sha256, storage_chave, storage_adaptador, antivirus_status,
          antivirus_verificado_em, enviado_em, enviado_por_email, enviado_por_area,
          decisao, decidido_em, motivo)
       VALUES (?, ?, ?, 1, 1, 'arquivo.pdf', 'application/pdf', 1024, ?, ?, 'local',
               'LIMPO', ?, ?, 'ana@alfa.test', 'CENTRAL', ?, ?, ?)`,
      [
        id,
        org,
        documentoId,
        'a'.repeat(64),
        `documentos/${id}`,
        AGORA,
        AGORA,
        decisao,
        decisao ? AGORA : null,
        decisao === 'RECUSADO' || decisao === 'REENVIAR' ? 'Ilegível.' : null,
      ],
    );
  }

  test('não se desativa tipo com arquivo esperando análise', () => {
    const id = tipoId(criar());
    inserirDossie(cenario.db, id, 'org_a', 'doc_1', null);
    inserirVersao(cenario.db, 'doc_1', 'org_a', 'dvs_1', null);

    assert.equal(recusa(editar(id, { ativo: false }) as ReturnType<typeof criar>), 'dossie_vivo');
    assert.equal(tipoPorChave(cenario.db, 'BALANCO_PATRIMONIAL')!.ativo, 1);
  });

  test('arquivo recusado também trava: o interessado perderia onde reenviar', () => {
    const id = tipoId(criar());
    inserirDossie(cenario.db, id, 'org_a', 'doc_1', null);
    inserirVersao(cenario.db, 'doc_1', 'org_a', 'dvs_1', 'RECUSADO');

    assert.equal(recusa(editar(id, { ativo: false }) as ReturnType<typeof criar>), 'dossie_vivo');
  });

  test('arquivo aprovado não trava: a exigência está cumprida', () => {
    const id = tipoId(criar());
    inserirDossie(cenario.db, id, 'org_a', 'doc_1', null);
    inserirVersao(cenario.db, 'doc_1', 'org_a', 'dvs_1', 'APROVADO');

    assert.equal(editar(id, { ativo: false }).ok, true);
  });

  test('dossiê sem nenhuma versão conta como esperando envio', () => {
    const id = tipoId(criar());
    inserirDossie(cenario.db, id, 'org_a', 'doc_1', null);

    assert.equal(recusa(editar(id, { ativo: false }) as ReturnType<typeof criar>), 'dossie_vivo');
  });

  test('um único dossiê com título já trava desligar "vários"', () => {
    const id = tipoId(criar({ multiplos: true }));
    inserirDossie(cenario.db, id, 'org_a', 'doc_1', 'Procuração de Maria');
    inserirVersao(cenario.db, 'doc_1', 'org_a', 'dvs_1', 'APROVADO');

    // Sem esta guarda o envio seguinte iria sem título, não encontraria o
    // dossiê titulado e criaria um segundo num tipo que aceita um só.
    assert.equal(
      recusa(editar(id, { multiplos: false }) as ReturnType<typeof criar>),
      'multiplos_em_uso',
    );
  });

  test('tirar a sensibilidade de tipo com arquivo guardado exige confirmação', () => {
    const contrato = tipoPorChave(cenario.db, 'CONTRATO_SOCIAL')!;
    assert.equal(contrato.sensivel, 1);
    inserirDossie(cenario.db, contrato.id, 'org_a', 'doc_1', null);
    inserirVersao(cenario.db, 'doc_1', 'org_a', 'dvs_1', 'APROVADO');

    assert.equal(
      recusa(editar(contrato.id, { sensivel: false }) as ReturnType<typeof criar>),
      'declassificacao_nao_confirmada',
    );
    assert.equal(tipoPorChave(cenario.db, 'CONTRATO_SOCIAL')!.sensivel, 1);

    assert.equal(
      editar(contrato.id, { sensivel: false, confirmarDeclassificacao: true }).ok,
      true,
    );
    assert.equal(tipoPorChave(cenario.db, 'CONTRATO_SOCIAL')!.sensivel, 0);
  });

  test('tipo sem nenhum arquivo troca de sensibilidade sem confirmação', () => {
    const id = tipoId(criar({ sensivel: true }));
    assert.equal(editar(id, { sensivel: false }).ok, true);
  });

  test('a contagem de dossiês ignora o excluído', () => {
    const id = tipoId(criar({ multiplos: true }));
    inserirDossie(cenario.db, id, 'org_a', 'doc_1', 'A');
    inserirDossie(cenario.db, id, 'org_a', 'doc_2', 'B');
    cenario.db.run("UPDATE documentos SET excluido_em = ? WHERE id = 'doc_2'", [AGORA]);

    const uso = usoDoTipo(cenario.db, cenario.ctxFlex, id);
    assert.equal(uso.dossies, 1);
    assert.equal(uso.dossiesComTitulo, 1);
    assert.equal(uso.organizacoesComVarios, 0);
  });

  test('pendência de DADO com a mesma referência não trava a desativação', () => {
    const id = tipoId(criar());
    inserirLead(cenario.db);
    cenario.db.run(
      `INSERT INTO lead_pendencias
         (id, organization_id, lead_id, tipo, referencia, descricao, status, criado_em, atualizado_em)
       VALUES ('pnd_dado', 'org_a', 'lead_1', 'DADO', 'BALANCO_PATRIMONIAL',
               'Confirme o faturamento declarado no cadastro.', 'ABERTA', ?, ?)`,
      [AGORA, AGORA],
    );

    assert.equal(usoDoTipo(cenario.db, cenario.ctxFlex, id).pendenciasVivas, 0);
    assert.equal(editar(id, { ativo: false }).ok, true);
  });

  test('o uso do tipo exige a permissão de configurar', () => {
    const id = tipoId(criar());
    const ctx = ctxComPapel(cenario.db, 'COMERCIAL');
    assert.throws(() => usoDoTipo(cenario.db, ctx, id), PermissaoNegadaError);
    assert.throws(() => catalogoComUso(cenario.db, ctx), PermissaoNegadaError);
  });

  test('criar sem escopo assume o documento como da empresa', () => {
    const resultado = criarTipoDocumento(
      cenario.db,
      cenario.ctxFlex,
      {
        chave: 'CERTIDAO_FGTS',
        nome: 'Certidão de regularidade do FGTS',
        obrigatoriedade: 'OPCIONAL',
      },
      CTX,
    );
    assert.equal(resultado.ok, true);
    assert.equal(tipoPorChave(cenario.db, 'CERTIDAO_FGTS')!.escopo, 'EMPRESA');
  });

  test('a edição normaliza a chave como a criação normalizou', () => {
    const id = tipoId(criar({ chave: 'balanco patrimonial' }));
    // O operador digitou com espaço e a criação gravou com sublinhado; devolver
    // a própria grafia digitada não pode soar como tentativa de renomear.
    assert.equal(editar(id, { chave: 'balanco patrimonial', ordem: 12 }).ok, true);
    assert.equal(tipoPorChave(cenario.db, 'BALANCO_PATRIMONIAL')!.ordem, 12);
  });

  test('byte de controle no nome não entra: ele truncaria o texto no driver', () => {
    const comNulo = `Balanço${String.fromCharCode(0)}patrimonial consolidado`;
    const resultado = criar({ nome: comNulo });
    assert.equal(resultado.ok, true);
    assert.equal(
      tipoPorChave(cenario.db, 'BALANCO_PATRIMONIAL')!.nome,
      'Balançopatrimonial consolidado',
    );
  });

  test('valor que não é texto vale pela sua forma de texto, sem estourar no driver', () => {
    const naoTexto = { obrigatoriedade: { toString: () => 'CONDICIONAL' } } as unknown as {
      obrigatoriedade: string;
    };
    const resultado = criar({ ...naoTexto, condicao: 'Quando a empresa for sociedade anônima.' });
    assert.equal(resultado.ok, true);
    assert.equal(tipoPorChave(cenario.db, 'BALANCO_PATRIMONIAL')!.obrigatoriedade, 'CONDICIONAL');
  });

  test('a lista de formatos aceitos é a do envio, não uma segunda', () => {
    assert.deepEqual(FORMATOS_VERIFICAVEIS.slice().sort(), [
      'application/pdf',
      'image/jpeg',
      'image/png',
    ]);
    for (const mime of FORMATOS_VERIFICAVEIS) {
      assert.equal(formatoVerificavel(mime), true, `${mime} tem de ser conferível no envio`);
    }
  });
});

// ---------------------------------------------------------------------------
// Prazo de validade (migração 108, tarefa B-7.11)
// ---------------------------------------------------------------------------

/**
 * O prazo de validade é o que faz a automação `documento.validade` ter algo a
 * avisar. Antes desta tarefa a coluna só se preenchia por migração ou seed, e
 * nenhum tipo nascia com prazo.
 *
 * Os três casos que importam: o padrão é "não vence" (nenhum tipo muda de
 * comportamento por esta tarefa), o branco **apaga** o prazo gravado, e a
 * alteração entra na trilha com valor anterior e valor novo.
 */
describe('prazo de validade do tipo', () => {
  test('tipo nasce sem prazo: o padrão é não vencer', () => {
    tipoId(criar());
    assert.equal(tipoPorChave(cenario.db, 'BALANCO_PATRIMONIAL')!.validade_meses, null);
  });

  test('o prazo informado na criação é gravado em meses', () => {
    tipoId(criar({ validadeMeses: 12 }));
    assert.equal(tipoPorChave(cenario.db, 'BALANCO_PATRIMONIAL')!.validade_meses, 12);
  });

  test('campo ausente preserva o prazo; nulo apaga', () => {
    const id = tipoId(criar({ validadeMeses: 6 }));

    assert.equal(editar(id, { nome: 'Balanço patrimonial consolidado' }).ok, true);
    assert.equal(tipoPorChave(cenario.db, 'BALANCO_PATRIMONIAL')!.validade_meses, 6);

    assert.equal(editar(id, { validadeMeses: null }).ok, true);
    assert.equal(
      tipoPorChave(cenario.db, 'BALANCO_PATRIMONIAL')!.validade_meses,
      null,
      'em branco significa "não vence", e isso tem de apagar o prazo',
    );
  });

  test('o prazo é inteiro positivo dentro da faixa', () => {
    for (const valor of [0, -1, 7.5, LIMITES_CATALOGO.validadeMeses.maximo + 1, Number.NaN]) {
      assert.equal(
        recusa(criar({ validadeMeses: valor })),
        'validade_invalida',
        `${valor} não é prazo de validade`,
      );
      assert.equal(tipoPorChave(cenario.db, 'BALANCO_PATRIMONIAL'), null);
    }

    tipoId(criar({ validadeMeses: LIMITES_CATALOGO.validadeMeses.maximo }));
    assert.equal(
      tipoPorChave(cenario.db, 'BALANCO_PATRIMONIAL')!.validade_meses,
      LIMITES_CATALOGO.validadeMeses.maximo,
    );
  });

  test('o prazo recusado tem frase que diz o que fazer, sem jargão', () => {
    const frase = mensagemRecusaCatalogo('validade_invalida');
    assert.match(frase, /meses/);
    assert.match(frase, /em branco/i);
  });

  test('a alteração do prazo entra na trilha com valor anterior e valor novo', () => {
    const id = tipoId(criar({ validadeMeses: 12 }));
    assert.equal(editar(id, { validadeMeses: 24 }).ok, true);

    const linhas = trilha(cenario.db, ACAO_CATALOGO.alterado).filter(
      (l) => l.campo === 'validade_meses',
    );
    assert.equal(linhas.length, 1, 'uma linha de trilha para o campo do prazo');
    assert.equal(linhas[0]?.valor_anterior, '12');
    assert.equal(linhas[0]?.valor_novo, '24');
    assert.equal(linhas[0]?.entidade, 'tipos_documento');
    assert.equal(linhas[0]?.entidade_id, id);
    assert.equal(linhas[0]?.ator_email, 'caio@flex.test');
    // Configuração da plataforma, não dado de cliente: evento sem tenant.
    assert.equal(linhas[0]?.organization_id, null);
  });

  test('reenviar o mesmo prazo não grava nem gera linha de trilha', () => {
    const id = tipoId(criar({ validadeMeses: 12 }));
    const resultado = editar(id, { validadeMeses: 12 });
    assert.equal(resultado.ok, true);
    assert.equal((resultado as { ok: true; alterou: boolean }).alterou, false);
    assert.equal(
      trilha(cenario.db, ACAO_CATALOGO.alterado).filter((l) => l.campo === 'validade_meses')
        .length,
      0,
    );
  });

  test('quem não configura o catálogo não muda o prazo', () => {
    const id = tipoId(criar({ validadeMeses: 12 }));
    for (const papel of ['COMERCIAL', 'FINANCEIRO', 'SUPORTE', 'TECNICO']) {
      const ctx = ctxComPapel(cenario.db, papel);
      assert.throws(
        () => editarTipoDocumento(cenario.db, ctx, { tipoId: id, validadeMeses: 1 }, CTX),
        PermissaoNegadaError,
        `${papel} não mexe no prazo`,
      );
    }
    // Sessão de cliente não entra no catálogo nem com o papel mais alto dele.
    assert.throws(
      () =>
        editarTipoDocumento(cenario.db, cenario.ctxClienteA, { tipoId: id, validadeMeses: 1 }, CTX),
      PermissaoNegadaError,
    );
    assert.equal(tipoPorChave(cenario.db, 'BALANCO_PATRIMONIAL')!.validade_meses, 12);
  });

  test('o prazo aparece na visão que a tela desenha, em palavras', () => {
    const id = tipoId(criar({ validadeMeses: 1 }));
    const um = catalogoComUso(cenario.db, cenario.ctxFlex).find(({ tipo }) => tipo.id === id);
    assert.equal(um?.tipo.validade_meses, 1);
  });
});
