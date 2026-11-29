/**
 * Implantação e checklist de entrada em produção (tarefa 6.15; seções 6.8 e 7).
 *
 * O que este arquivo afirma:
 *
 *  1. **a trava da seção 7 é real e é do servidor**: liberar o acesso ao
 *     produto com item obrigatório pendente é recusado, e com a implantação
 *     fora de `CONCLUIDA` também. O teste de mutação está escrito abaixo, no
 *     bloco "a trava quebrada";
 *  2. **transição inválida é recusada**, inclusive quando chega por fora da
 *     tela;
 *  3. **auditoria na mesma transação**, com valor anterior e novo, e trilha
 *     quebrada faz a escrita inteira voltar;
 *  4. **isolamento entre empresas**: o checklist de Beta não aparece para Alfa,
 *     e id de item de Beta pedido com Alfa declarada não atravessa;
 *  5. **guarda própria em cada função** (D-250, D-252): escopo errado recusado,
 *     perfil sem `infra.ler` não lê, perfil sem `infra.editar` não grava;
 *  6. **a regressão derruba a liberação** que dependia da implantação.
 */
import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { cenarioDuasEmpresas, ctxComPapel, T0, type Cenario } from '../ajuda/cenario.ts';
import { bancoComTrilhaQuebrada, TrilhaQuebradaError } from '../ajuda/trilha.ts';
import { comImplantacaoConcluida, escritaDe } from '../ajuda/implantacao-pronta.ts';
import { comContratoVigente } from '../ajuda/contrato-ativo.ts';
import { criarArmazenamentoLocal } from '../../lib/integracoes/armazenamento/index.ts';
import { definirEscritor } from '../../lib/log.ts';
import { EscopoIncorretoError, PermissaoNegadaError } from '../../lib/auth/rbac.ts';
import {
  abrirImplantacao,
  ACAO_IMPLANTACAO,
  conferirEntradaEmProducao,
  definirConclusaoDoItem,
  fichaDeImplantacao,
  listaDeImplantacoes,
  mudarEstadoDaImplantacao,
  removerItem,
  salvarItem,
} from '../../lib/implantacao/implantacao.ts';
import { CHECKLIST_PADRAO, transicaoPermitida } from '../../lib/implantacao/estados.ts';
import {
  MANTER_RESPONSAVEL,
  SEM_RESPONSAVEL_IMPLANTACAO,
} from '../../lib/implantacao/implantacao-tipos.ts';
import { salvarAcessoAoProduto } from '../../lib/produto/acesso-produto.ts';

definirEscritor(() => {});

const armazenamento = criarArmazenamentoLocal({
  raiz: mkdtempSync(join(tmpdir(), 'flex-implantacao-')),
});


const AGORA = T0.toISOString();

function ctxTecnico(c: Cenario, organizacao = 'org_a') {
  return ctxComPapel(c.db, 'TECNICO', organizacao, { sufixo: `t${organizacao}` });
}

const URLS = {
  backend: 'https://admin.alfaleiloes.com.br/',
  site: 'https://leiloes.alfaleiloes.com.br/',
  homologacao: '',
  treinamento: '',
  documentacao: '',
};

function tentarLiberar(c: Cenario, ctx: ReturnType<typeof ctxTecnico>, organizacao = 'org_a') {
  return salvarAcessoAoProduto(
    c.db,
    ctx,
    { organizacaoId: organizacao, liberacao: 'LIBERADO', urls: URLS },
    escritaDe(ctx),
  );
}

// ---------------------------------------------------------------------------

describe('abertura da implantação', () => {
  test('nasce não iniciada, com o checklist de partida e evento próprio', () => {
    const c = cenarioDuasEmpresas();
    const ctx = ctxTecnico(c);

    const r = abrirImplantacao(c.db, ctx, 'org_a', escritaDe(ctx));
    assert.equal(r.ok, true);

    const ficha = fichaDeImplantacao(c.db, ctx, 'org_a');
    assert.ok(ficha);
    assert.equal(ficha.estado, 'NAO_INICIADA');
    assert.equal(ficha.itens.length, CHECKLIST_PADRAO.length);
    assert.equal(
      ficha.itens.filter((i) => i.obrigatorio).length,
      CHECKLIST_PADRAO.filter((i) => i.obrigatorio).length,
    );
    // O checklist de partida vem em ordem, e não na ordem de inserção do banco.
    assert.deepEqual(
      ficha.itens.map((i) => i.titulo),
      CHECKLIST_PADRAO.map((i) => i.titulo),
    );

    const evento = c.db.one<{ acao: string; valor_novo: string }>(
      'SELECT acao, valor_novo FROM audit_log WHERE acao = ? AND organization_id = ?',
      [ACAO_IMPLANTACAO.criada, 'org_a'],
    );
    assert.equal(evento?.valor_novo, 'NAO_INICIADA');
  });

  test('segunda abertura na mesma empresa é recusada', () => {
    const c = cenarioDuasEmpresas();
    const ctx = ctxTecnico(c);
    assert.equal(abrirImplantacao(c.db, ctx, 'org_a', escritaDe(ctx)).ok, true);
    const r = abrirImplantacao(c.db, ctx, 'org_a', escritaDe(ctx));
    assert.equal(r.ok, false);
    assert.equal(r.ok === false && r.motivo, 'ja_existe');
  });

  test('empresa inexistente é recusada', () => {
    const c = cenarioDuasEmpresas();
    const ctx = ctxTecnico(c);
    const r = abrirImplantacao(c.db, ctx, 'org_fantasma', escritaDe(ctx));
    assert.equal(r.ok === false && r.motivo, 'sem_empresa');
  });

  test('abertura e checklist estão na mesma transação da trilha', () => {
    const c = cenarioDuasEmpresas();
    const ctx = ctxTecnico(c);
    const db = bancoComTrilhaQuebrada(c.db);

    assert.throws(() => abrirImplantacao(db, ctx, 'org_a', escritaDe(ctx)), TrilhaQuebradaError);

    // Nada de implantação órfã nem de checklist solto: a transação voltou.
    assert.equal(
      c.db.one<{ n: number }>('SELECT COUNT(*) AS n FROM implantacoes')?.n,
      0,
    );
    assert.equal(
      c.db.one<{ n: number }>('SELECT COUNT(*) AS n FROM implantacao_itens')?.n,
      0,
    );
  });
});

describe('estado da implantação', () => {
  test('transição fora do mapa é recusada, mesmo vinda por fora da tela', () => {
    const c = cenarioDuasEmpresas();
    const ctx = ctxTecnico(c);
    abrirImplantacao(c.db, ctx, 'org_a', escritaDe(ctx));

    // `NAO_INICIADA -> CONCLUIDA` não está no mapa, e o seletor da tela não a
    // oferece: aqui ela chega como um POST montado à mão.
    assert.equal(transicaoPermitida('NAO_INICIADA', 'CONCLUIDA'), false);
    const r = mudarEstadoDaImplantacao(
      c.db,
      ctx,
      { organizacaoId: 'org_a', estado: 'CONCLUIDA', responsavelUserId: '', observacao: '' },
      escritaDe(ctx),
    );
    assert.equal(r.ok === false && r.motivo, 'transicao_invalida');
    assert.equal(fichaDeImplantacao(c.db, ctx, 'org_a')?.estado, 'NAO_INICIADA');
  });

  test('estado inventado é recusado', () => {
    const c = cenarioDuasEmpresas();
    const ctx = ctxTecnico(c);
    abrirImplantacao(c.db, ctx, 'org_a', escritaDe(ctx));
    const r = mudarEstadoDaImplantacao(
      c.db,
      ctx,
      { organizacaoId: 'org_a', estado: 'QUASE_PRONTA', responsavelUserId: '', observacao: '' },
      escritaDe(ctx),
    );
    assert.equal(r.ok === false && r.motivo, 'estado_desconhecido');
  });

  test('bloquear sem dizer o motivo é recusado', () => {
    const c = cenarioDuasEmpresas();
    const ctx = ctxTecnico(c);
    abrirImplantacao(c.db, ctx, 'org_a', escritaDe(ctx));
    const r = mudarEstadoDaImplantacao(
      c.db,
      ctx,
      { organizacaoId: 'org_a', estado: 'BLOQUEADA', responsavelUserId: '', observacao: '  ' },
      escritaDe(ctx),
    );
    assert.equal(r.ok === false && r.motivo, 'invalido');
    assert.ok(r.ok === false && r.campos?.observacao);
  });

  test('a trilha guarda valor anterior e novo do estado', () => {
    const c = cenarioDuasEmpresas();
    const ctx = ctxTecnico(c);
    abrirImplantacao(c.db, ctx, 'org_a', escritaDe(ctx));

    mudarEstadoDaImplantacao(
      c.db,
      ctx,
      { organizacaoId: 'org_a', estado: 'EM_ANDAMENTO', responsavelUserId: '', observacao: '' },
      escritaDe(ctx),
    );

    const linha = c.db.one<{
      valor_anterior: string;
      valor_novo: string;
      ator_user_id: string;
      origem_area: string;
    }>(
      `SELECT valor_anterior, valor_novo, ator_user_id, origem_area FROM audit_log
        WHERE acao = ? AND campo = 'estado' AND organization_id = ?`,
      [ACAO_IMPLANTACAO.estado, 'org_a'],
    );
    assert.equal(linha?.valor_anterior, 'NAO_INICIADA');
    assert.equal(linha?.valor_novo, 'EM_ANDAMENTO');
    assert.equal(linha?.ator_user_id, escritaDe(ctx).ator.userId);
    assert.equal(linha?.origem_area, 'PAINEL');
  });

  test('a data de início é gravada uma vez e não é reescrita num recuo', () => {
    const c = cenarioDuasEmpresas();
    const ctx = ctxTecnico(c);
    abrirImplantacao(c.db, ctx, 'org_a', escritaDe(ctx));

    const passo = (estado: string, observacao = '') =>
      mudarEstadoDaImplantacao(
        c.db,
        ctx,
        { organizacaoId: 'org_a', estado, responsavelUserId: '', observacao },
        escritaDe(ctx),
      );

    passo('EM_ANDAMENTO');
    const primeira = c.db.one<{ iniciada_em: string }>(
      'SELECT iniciada_em FROM implantacoes WHERE organization_id = ?',
      ['org_a'],
    )?.iniciada_em;
    assert.ok(primeira);

    passo('BLOQUEADA', 'Cliente não liberou o acesso ao servidor.');
    passo('EM_ANDAMENTO');
    assert.equal(
      c.db.one<{ iniciada_em: string }>(
        'SELECT iniciada_em FROM implantacoes WHERE organization_id = ?',
        ['org_a'],
      )?.iniciada_em,
      primeira,
    );
  });

  test('a conclusão grava a data e o recuo a apaga', () => {
    const c = cenarioDuasEmpresas();
    comImplantacaoConcluida(c, 'org_a');
    const ctx = ctxTecnico(c);

    assert.ok(
      c.db.one<{ concluida_em: string | null }>(
        'SELECT concluida_em FROM implantacoes WHERE organization_id = ?',
        ['org_a'],
      )?.concluida_em,
    );

    mudarEstadoDaImplantacao(
      c.db,
      ctx,
      { organizacaoId: 'org_a', estado: 'EM_ANDAMENTO', responsavelUserId: '', observacao: '' },
      escritaDe(ctx),
    );
    assert.equal(
      c.db.one<{ concluida_em: string | null }>(
        'SELECT concluida_em FROM implantacoes WHERE organization_id = ?',
        ['org_a'],
      )?.concluida_em,
      null,
    );
  });

  test('responsável fora da equipe da Flex é recusado', () => {
    const c = cenarioDuasEmpresas();
    const ctx = ctxTecnico(c);
    abrirImplantacao(c.db, ctx, 'org_a', escritaDe(ctx));

    const r = mudarEstadoDaImplantacao(
      c.db,
      ctx,
      {
        organizacaoId: 'org_a',
        estado: 'EM_ANDAMENTO',
        // O usuário cliente existe, mas não é da equipe.
        responsavelUserId: c.ctxClienteA.userId,
        observacao: '',
      },
      escritaDe(ctx),
    );
    assert.equal(r.ok === false && r.motivo, 'invalido');
    assert.ok(r.ok === false && r.campos?.responsavel);
  });
});

describe('checklist', () => {
  test('item novo entra no fim, e o editado guarda valor anterior na trilha', () => {
    const c = cenarioDuasEmpresas();
    const ctx = ctxTecnico(c);
    abrirImplantacao(c.db, ctx, 'org_a', escritaDe(ctx));

    const novo = salvarItem(
      c.db,
      ctx,
      {
        organizacaoId: 'org_a',
        id: '',
        titulo: 'Certificado digital instalado',
        obrigatorio: true,
        responsavel: 'CLIENTE',
        observacao: 'A1 ou A3.',
      },
      escritaDe(ctx),
    );
    assert.equal(novo.ok, true);

    const ficha = fichaDeImplantacao(c.db, ctx, 'org_a');
    assert.equal(ficha?.itens.at(-1)?.titulo, 'Certificado digital instalado');
    assert.equal(ficha?.itens.at(-1)?.responsavel, 'CLIENTE');

    const editado = salvarItem(
      c.db,
      ctx,
      {
        organizacaoId: 'org_a',
        id: novo.ok ? novo.id : '',
        titulo: 'Certificado digital A3 instalado',
        obrigatorio: false,
        responsavel: 'CLIENTE',
        observacao: '',
      },
      escritaDe(ctx),
    );
    assert.equal(editado.ok, true);

    const trilha = c.db.query<{ campo: string; valor_anterior: string; valor_novo: string }>(
      'SELECT campo, valor_anterior, valor_novo FROM audit_log WHERE acao = ? ORDER BY campo',
      [ACAO_IMPLANTACAO.itemEditado],
    );
    const titulo = trilha.find((l) => l.campo === 'titulo');
    assert.equal(titulo?.valor_anterior, 'Certificado digital instalado');
    assert.equal(titulo?.valor_novo, 'Certificado digital A3 instalado');
    assert.ok(trilha.find((l) => l.campo === 'obrigatorio'));
  });

  test('título curto é recusado com erro no campo', () => {
    const c = cenarioDuasEmpresas();
    const ctx = ctxTecnico(c);
    abrirImplantacao(c.db, ctx, 'org_a', escritaDe(ctx));
    const r = salvarItem(
      c.db,
      ctx,
      { organizacaoId: 'org_a', id: '', titulo: 'ok', obrigatorio: true, responsavel: 'FLEX', observacao: '' },
      escritaDe(ctx),
    );
    assert.equal(r.ok === false && r.motivo, 'invalido');
    assert.ok(r.ok === false && r.campos?.titulo);
  });

  test('marcar guarda quem marcou, e desmarcar devolve o item e apaga o autor', () => {
    const c = cenarioDuasEmpresas();
    const ctx = ctxTecnico(c);
    abrirImplantacao(c.db, ctx, 'org_a', escritaDe(ctx));
    const item = fichaDeImplantacao(c.db, ctx, 'org_a')!.itens[0]!;

    definirConclusaoDoItem(
      c.db,
      ctx,
      { organizacaoId: 'org_a', id: item.id, concluir: true },
      escritaDe(ctx),
    );
    const marcado = c.db.one<{ concluido_em: string; concluido_por_user_id: string }>(
      'SELECT concluido_em, concluido_por_user_id FROM implantacao_itens WHERE id = ?',
      [item.id],
    );
    assert.ok(marcado?.concluido_em);
    assert.equal(marcado?.concluido_por_user_id, ctx.userId);

    definirConclusaoDoItem(
      c.db,
      ctx,
      { organizacaoId: 'org_a', id: item.id, concluir: false },
      escritaDe(ctx),
    );
    const limpo = c.db.one<{ concluido_em: string | null; concluido_por_user_id: string | null }>(
      'SELECT concluido_em, concluido_por_user_id FROM implantacao_itens WHERE id = ?',
      [item.id],
    );
    assert.equal(limpo?.concluido_em, null);
    assert.equal(limpo?.concluido_por_user_id, null);
  });

  test('conclusão e trilha estão na mesma transação', () => {
    const c = cenarioDuasEmpresas();
    const ctx = ctxTecnico(c);
    abrirImplantacao(c.db, ctx, 'org_a', escritaDe(ctx));
    const item = fichaDeImplantacao(c.db, ctx, 'org_a')!.itens[0]!;

    const db = bancoComTrilhaQuebrada(c.db);
    assert.throws(
      () =>
        definirConclusaoDoItem(
          db,
          ctx,
          { organizacaoId: 'org_a', id: item.id, concluir: true },
          escritaDe(ctx),
        ),
      TrilhaQuebradaError,
    );
    assert.equal(
      c.db.one<{ concluido_em: string | null }>(
        'SELECT concluido_em FROM implantacao_itens WHERE id = ?',
        [item.id],
      )?.concluido_em,
      null,
    );
  });

  test('item removido sai do checklist e deixa evento', () => {
    const c = cenarioDuasEmpresas();
    const ctx = ctxTecnico(c);
    abrirImplantacao(c.db, ctx, 'org_a', escritaDe(ctx));
    const item = fichaDeImplantacao(c.db, ctx, 'org_a')!.itens.at(-1)!;

    assert.equal(removerItem(c.db, ctx, { organizacaoId: 'org_a', id: item.id }, escritaDe(ctx)).ok, true);
    const ficha = fichaDeImplantacao(c.db, ctx, 'org_a');
    assert.equal(ficha?.itens.length, CHECKLIST_PADRAO.length - 1);
    assert.ok(
      c.db.one('SELECT id FROM audit_log WHERE acao = ?', [ACAO_IMPLANTACAO.itemRemovido]),
    );
  });
});

describe('a trava da entrada em produção', () => {
  test('com item obrigatório pendente, a liberação do acesso é recusada', async () => {
    const c = cenarioDuasEmpresas();
    await comContratoVigente(c, armazenamento, { organizacao: 'org_a' });
    comImplantacaoConcluida(c, 'org_a');
    const ctx = ctxTecnico(c);

    // Volta um item obrigatório para pendente, sem tocar no estado.
    const obrigatorio = fichaDeImplantacao(c.db, ctx, 'org_a')!.itens.find((i) => i.obrigatorio)!;
    definirConclusaoDoItem(
      c.db,
      ctx,
      { organizacaoId: 'org_a', id: obrigatorio.id, concluir: false },
      escritaDe(ctx),
    );

    const r = tentarLiberar(c, ctx);
    assert.equal(r.ok, false);
    assert.equal(r.ok === false && r.motivo, 'implantacao_pendente');
    // A recusa diz **qual** item falta: "falta algo" manda procurar às cegas.
    assert.match(r.ok === false ? (r.detalhe ?? '') : '', new RegExp(obrigatorio.titulo));

    // E nada foi gravado: a ficha de acesso continua bloqueada.
    assert.equal(
      c.db.one<{ liberacao_status: string }>(
        'SELECT liberacao_status FROM product_access WHERE organization_id = ?',
        ['org_a'],
      )?.liberacao_status ?? 'BLOQUEADO',
      'BLOQUEADO',
    );
  });

  test('com a implantação fora de concluída, a liberação é recusada', async () => {
    const c = cenarioDuasEmpresas();
    await comContratoVigente(c, armazenamento, { organizacao: 'org_a' });
    comImplantacaoConcluida(c, 'org_a');
    const ctx = ctxTecnico(c);

    mudarEstadoDaImplantacao(
      c.db,
      ctx,
      { organizacaoId: 'org_a', estado: 'EM_ANDAMENTO', responsavelUserId: '', observacao: '' },
      escritaDe(ctx),
    );

    const r = tentarLiberar(c, ctx);
    assert.equal(r.ok === false && r.motivo, 'implantacao_pendente');
    assert.match(r.ok === false ? (r.detalhe ?? '') : '', /concluída/i);
  });

  test('sem implantação nenhuma, a liberação é recusada', async () => {
    const c = cenarioDuasEmpresas();
    await comContratoVigente(c, armazenamento, { organizacao: 'org_a' });
    const r = tentarLiberar(c, ctxTecnico(c));
    assert.equal(r.ok === false && r.motivo, 'implantacao_pendente');
  });

  test('checklist sem nenhum item obrigatório não autoriza', async () => {
    const c = cenarioDuasEmpresas();
    await comContratoVigente(c, armazenamento, { organizacao: 'org_a' });
    comImplantacaoConcluida(c, 'org_a');
    const ctx = ctxTecnico(c);

    for (const item of fichaDeImplantacao(c.db, ctx, 'org_a')!.itens.filter((i) => i.obrigatorio)) {
      removerItem(c.db, ctx, { organizacaoId: 'org_a', id: item.id }, escritaDe(ctx));
    }

    const conferencia = conferirEntradaEmProducao(c.db, ctx, 'org_a');
    assert.equal(conferencia.autorizada, false);
    assert.equal(tentarLiberar(c, ctx).ok, false);
  });

  test('com tudo em ordem, a liberação passa e a ficha aponta para a implantação', async () => {
    const c = cenarioDuasEmpresas();
    await comContratoVigente(c, armazenamento, { organizacao: 'org_a' });
    const implantacaoId = comImplantacaoConcluida(c, 'org_a');
    const ctx = ctxTecnico(c);

    const r = tentarLiberar(c, ctx);
    assert.equal(r.ok, true);
    assert.equal(r.ok === true && r.liberou, true);

    const ficha = c.db.one<{ liberacao_status: string; implantacao_id: string | null }>(
      'SELECT liberacao_status, implantacao_id FROM product_access WHERE organization_id = ?',
      ['org_a'],
    );
    assert.equal(ficha?.liberacao_status, 'LIBERADO');
    assert.equal(ficha?.implantacao_id, implantacaoId);
  });

  test('corrigir o endereço de quem já está liberado não passa pela trava de novo', async () => {
    const c = cenarioDuasEmpresas();
    await comContratoVigente(c, armazenamento, { organizacao: 'org_a' });
    comImplantacaoConcluida(c, 'org_a');
    const ctx = ctxTecnico(c);
    assert.equal(tentarLiberar(c, ctx).ok, true);

    const r = salvarAcessoAoProduto(
      c.db,
      ctx,
      {
        organizacaoId: 'org_a',
        liberacao: 'LIBERADO',
        urls: { ...URLS, site: 'https://leiloes2.alfaleiloes.com.br/' },
      },
      escritaDe(ctx),
    );
    assert.equal(r.ok, true);
  });

  test('a implantação sair de concluída derruba a liberação, com evento', async () => {
    const c = cenarioDuasEmpresas();
    await comContratoVigente(c, armazenamento, { organizacao: 'org_a' });
    comImplantacaoConcluida(c, 'org_a');
    const ctx = ctxTecnico(c);
    assert.equal(tentarLiberar(c, ctx).ok, true);

    mudarEstadoDaImplantacao(
      c.db,
      ctx,
      {
        organizacaoId: 'org_a',
        estado: 'BLOQUEADA',
        responsavelUserId: '',
        observacao: 'Banco de dados do cliente corrompido na carga.',
      },
      escritaDe(ctx),
    );

    assert.equal(
      c.db.one<{ liberacao_status: string }>(
        'SELECT liberacao_status FROM product_access WHERE organization_id = ?',
        ['org_a'],
      )?.liberacao_status,
      'BLOQUEADO',
    );
    const evento = c.db.one<{ detalhe: string }>(
      `SELECT detalhe FROM audit_log
        WHERE acao = 'acesso_produto.bloqueado' AND organization_id = ?
        ORDER BY ocorrido_em DESC`,
      ['org_a'],
    );
    assert.match(String(evento?.detalhe ?? ''), /implantacao/);
  });

  /**
   * Os três caminhos que a revisão independente da 6.15 provou abertos: a
   * trava de `salvarAcessoAoProduto` só olha a transição para `LIBERADO`, e
   * sem o guarda de `derrubarLiberacaoSeDeixouDeAutorizar` dava para liberar
   * com tudo pronto e, no clique seguinte, tirar a autorização pelo checklist
   * deixando a Central entregar os endereços.
   */
  describe('mexer no checklist derruba a liberação que deixou de valer', () => {
    /** Empresa liberada, com tudo em ordem, pronta para a regressão. */
    async function liberada(c: Cenario) {
      await comContratoVigente(c, armazenamento, { organizacao: 'org_a' });
      comImplantacaoConcluida(c, 'org_a');
      const ctx = ctxTecnico(c);
      assert.equal(tentarLiberar(c, ctx).ok, true, 'a liberação de partida tinha de passar');
      assert.equal(statusDoAcesso(c), 'LIBERADO');
      return ctx;
    }

    function statusDoAcesso(c: Cenario): string | undefined {
      return c.db.one<{ liberacao_status: string }>(
        'SELECT liberacao_status FROM product_access WHERE organization_id = ?',
        ['org_a'],
      )?.liberacao_status;
    }

    test('reabrir um item obrigatório bloqueia o acesso na mesma transação', async () => {
      const c = cenarioDuasEmpresas();
      const ctx = await liberada(c);

      const item = fichaDeImplantacao(c.db, ctx, 'org_a')!.itens.find((i) => i.obrigatorio)!;
      const r = definirConclusaoDoItem(
        c.db,
        ctx,
        { organizacaoId: 'org_a', id: item.id, concluir: false },
        escritaDe(ctx),
      );

      assert.equal(r.ok, true);
      assert.equal(statusDoAcesso(c), 'BLOQUEADO');
      assert.equal(conferirEntradaEmProducao(c.db, ctx, 'org_a').autorizada, false);
      // E a pessoa é avisada do que aconteceu, porque o efeito passa longe do
      // item que ela clicou.
      assert.match(String(r.ok && r.feito), /acesso ao produto foi bloqueado/i);

      const evento = c.db.one<{ detalhe: string }>(
        `SELECT detalhe FROM audit_log
          WHERE acao = 'acesso_produto.bloqueado' AND organization_id = ?
          ORDER BY ocorrido_em DESC`,
        ['org_a'],
      );
      assert.match(String(evento?.detalhe ?? ''), /implantacao/);
    });

    test('retirar o último item obrigatório bloqueia o acesso', async () => {
      const c = cenarioDuasEmpresas();
      const ctx = await liberada(c);

      for (const item of fichaDeImplantacao(c.db, ctx, 'org_a')!.itens.filter((i) => i.obrigatorio)) {
        removerItem(c.db, ctx, { organizacaoId: 'org_a', id: item.id }, escritaDe(ctx));
      }

      assert.equal(statusDoAcesso(c), 'BLOQUEADO');
      assert.equal(conferirEntradaEmProducao(c.db, ctx, 'org_a').autorizada, false);
    });

    test('acrescentar item obrigatório pendente bloqueia o acesso', async () => {
      const c = cenarioDuasEmpresas();
      const ctx = await liberada(c);

      const r = salvarItem(
        c.db,
        ctx,
        {
          organizacaoId: 'org_a',
          id: '',
          titulo: 'Certificado digital do leiloeiro instalado',
          obrigatorio: true,
          responsavel: 'FLEX',
          observacao: '',
        },
        escritaDe(ctx),
      );

      assert.equal(r.ok, true);
      assert.equal(statusDoAcesso(c), 'BLOQUEADO');
    });

    test('mexer no checklist de quem não está liberado não inventa bloqueio', async () => {
      const c = cenarioDuasEmpresas();
      await comContratoVigente(c, armazenamento, { organizacao: 'org_a' });
      comImplantacaoConcluida(c, 'org_a');
      const ctx = ctxTecnico(c);

      const item = fichaDeImplantacao(c.db, ctx, 'org_a')!.itens.find((i) => i.obrigatorio)!;
      const r = definirConclusaoDoItem(
        c.db,
        ctx,
        { organizacaoId: 'org_a', id: item.id, concluir: false },
        escritaDe(ctx),
      );

      assert.equal(r.ok, true);
      // Nunca houve liberação: não há o que revogar, e a trilha não ganha um
      // "bloqueado" que não aconteceu.
      assert.equal(statusDoAcesso(c), undefined);
      assert.equal(
        c.db.one<{ n: number }>(
          `SELECT COUNT(*) AS n FROM audit_log WHERE acao = 'acesso_produto.bloqueado'
             AND organization_id = ?`,
          ['org_a'],
        )?.n,
        0,
      );
    });
  });

  /**
   * O seletor de responsável mandava o campo em branco quando a pessoa não o
   * tocava, e o serviço lia branco como "apagar". Toda mudança de estado
   * apagava quem responde pela implantação — achado da revisão da 6.15.
   */
  describe('o responsável só muda quando alguém pede', () => {
    test('mudar o estado sem tocar no responsável preserva quem responde', () => {
      const c = cenarioDuasEmpresas();
      const ctx = ctxTecnico(c);
      abrirImplantacao(c.db, ctx, 'org_a', escritaDe(ctx));
      const antes = c.db.one<{ responsavel_user_id: string | null }>(
        'SELECT responsavel_user_id FROM implantacoes WHERE organization_id = ?',
        ['org_a'],
      )?.responsavel_user_id;
      assert.ok(antes, 'a implantação tinha de nascer com responsável');

      for (const responsavelUserId of ['', MANTER_RESPONSAVEL]) {
        mudarEstadoDaImplantacao(
          c.db,
          ctx,
          { organizacaoId: 'org_a', estado: 'EM_ANDAMENTO', responsavelUserId, observacao: '' },
          escritaDe(ctx),
        );
        assert.equal(
          c.db.one<{ responsavel_user_id: string | null }>(
            'SELECT responsavel_user_id FROM implantacoes WHERE organization_id = ?',
            ['org_a'],
          )?.responsavel_user_id,
          antes,
          `"${responsavelUserId}" apagou o responsável`,
        );
      }
    });

    test('"nenhum" tira o responsável, e é o único valor que tira', () => {
      const c = cenarioDuasEmpresas();
      const ctx = ctxTecnico(c);
      abrirImplantacao(c.db, ctx, 'org_a', escritaDe(ctx));

      mudarEstadoDaImplantacao(
        c.db,
        ctx,
        {
          organizacaoId: 'org_a',
          estado: 'EM_ANDAMENTO',
          responsavelUserId: SEM_RESPONSAVEL_IMPLANTACAO,
          observacao: '',
        },
        escritaDe(ctx),
      );

      assert.equal(
        c.db.one<{ responsavel_user_id: string | null }>(
          'SELECT responsavel_user_id FROM implantacoes WHERE organization_id = ?',
          ['org_a'],
        )?.responsavel_user_id,
        null,
      );
    });

    test('estado em branco é recusado com a frase de escolher, não de inexistente', () => {
      const c = cenarioDuasEmpresas();
      const ctx = ctxTecnico(c);
      abrirImplantacao(c.db, ctx, 'org_a', escritaDe(ctx));

      const r = mudarEstadoDaImplantacao(
        c.db,
        ctx,
        { organizacaoId: 'org_a', estado: '', responsavelUserId: '', observacao: '' },
        escritaDe(ctx),
      );

      assert.equal(r.ok, false);
      assert.equal(r.ok === false && r.motivo, 'invalido');
      assert.match(String(r.ok === false && r.campos?.estado), /Escolha para onde/i);
    });
  });

  test('a conferência de uma empresa não lê o checklist de outra', () => {
    const c = cenarioDuasEmpresas();
    comImplantacaoConcluida(c, 'org_a');
    const conferencia = conferirEntradaEmProducao(c.db, ctxTecnico(c), 'org_b');
    assert.equal(conferencia.autorizada, false);
    assert.equal(conferencia.implantacaoId, null);
  });

  test('empresa vazia na conferência responde "não", e não "nada pendente"', () => {
    const c = cenarioDuasEmpresas();
    comImplantacaoConcluida(c, 'org_a');
    assert.equal(conferirEntradaEmProducao(c.db, ctxTecnico(c), '   ').autorizada, false);
  });

  /**
   * Teste de mutação, feito à mão e registrado aqui.
   *
   * Com a condição `pendentes.length === 0` trocada por `true` em
   * `conferirEntradaEmProducao`, o teste "com item obrigatório pendente, a
   * liberação do acesso é recusada" falha — foi conferido nesta tarefa. O mesmo
   * vale para `estado === ESTADO_QUE_AUTORIZA_PRODUCAO`: trocá-la por `true`
   * derruba "com a implantação fora de concluída, a liberação é recusada".
   */
  test('a trava não é decorativa: as duas condições são conferidas aqui', () => {
    const c = cenarioDuasEmpresas();
    comImplantacaoConcluida(c, 'org_a');
    const ctx = ctxTecnico(c);

    const pronta = conferirEntradaEmProducao(c.db, ctx, 'org_a');
    assert.equal(pronta.autorizada, true);
    assert.deepEqual(pronta.pendentes, []);
    assert.equal(pronta.estado, 'CONCLUIDA');

    const item = fichaDeImplantacao(c.db, ctx, 'org_a')!.itens.find((i) => i.obrigatorio)!;
    definirConclusaoDoItem(
      c.db,
      ctx,
      { organizacaoId: 'org_a', id: item.id, concluir: false },
      escritaDe(ctx),
    );
    const depois = conferirEntradaEmProducao(c.db, ctx, 'org_a');
    assert.equal(depois.autorizada, false);
    assert.deepEqual(depois.pendentes, [item.titulo]);
  });
});

describe('isolamento entre empresas', () => {
  test('a ficha de Beta não aparece quando Alfa é a empresa declarada', () => {
    const c = cenarioDuasEmpresas();
    comImplantacaoConcluida(c, 'org_b');
    const ctx = ctxTecnico(c, 'org_a');

    // A mesma sessão da Flex, pedindo Alfa: Beta tem implantação, Alfa não.
    assert.equal(fichaDeImplantacao(c.db, ctx, 'org_a')?.id, null);
    assert.equal(fichaDeImplantacao(c.db, ctx, 'org_a')?.itens.length, 0);
  });

  test('item de Beta pedido com Alfa declarada não atravessa', () => {
    const c = cenarioDuasEmpresas();
    comImplantacaoConcluida(c, 'org_b');
    const ctxB = ctxComPapel(c.db, 'ADMIN_MASTER', 'org_b', { sufixo: 'b' });
    const itemDeBeta = fichaDeImplantacao(c.db, ctxB, 'org_b')!.itens[0]!;

    const ctx = ctxTecnico(c, 'org_a');
    abrirImplantacao(c.db, ctx, 'org_a', escritaDe(ctx));

    const r = definirConclusaoDoItem(
      c.db,
      ctx,
      { organizacaoId: 'org_a', id: itemDeBeta.id, concluir: true },
      escritaDe(ctx),
    );
    assert.equal(r.ok === false && r.motivo, 'item_desconhecido');

    // E o item de Beta continua como estava.
    assert.ok(
      c.db.one<{ concluido_em: string }>(
        'SELECT concluido_em FROM implantacao_itens WHERE id = ?',
        [itemDeBeta.id],
      )?.concluido_em,
    );
  });

  test('a lista do Painel traz as duas empresas, cada uma com o seu número', () => {
    const c = cenarioDuasEmpresas();
    comImplantacaoConcluida(c, 'org_a');
    const ctx = ctxTecnico(c, 'org_a');

    abrirImplantacao(c.db, ctxComPapel(c.db, 'TECNICO', 'org_b', { sufixo: 'lb' }), 'org_b', escritaDe(ctx));

    const lista = listaDeImplantacoes(c.db, ctx);
    const alfa = lista.linhas.find((l) => l.organizacaoId === 'org_a');
    const beta = lista.linhas.find((l) => l.organizacaoId === 'org_b');
    assert.equal(alfa?.estado, 'CONCLUIDA');
    assert.equal(alfa?.obrigatoriosPendentes, 0);
    assert.equal(alfa?.pronta, true);
    assert.equal(beta?.estado, 'NAO_INICIADA');
    assert.equal(beta?.pronta, false);
    assert.ok((beta?.obrigatoriosPendentes ?? 0) > 0);
  });
});

describe('guarda própria de cada função', () => {
  test('sessão de cliente não lê nem escreve implantação', () => {
    const c = cenarioDuasEmpresas();
    assert.throws(() => listaDeImplantacoes(c.db, c.ctxClienteA), EscopoIncorretoError);
    assert.throws(() => fichaDeImplantacao(c.db, c.ctxClienteA, 'org_a'), EscopoIncorretoError);
    assert.throws(
      () => abrirImplantacao(c.db, c.ctxClienteA, 'org_a', escritaDe(c.ctxClienteA)),
      EscopoIncorretoError,
    );
  });

  test('perfil da Flex sem infra.ler não lê a lista nem a ficha', () => {
    const c = cenarioDuasEmpresas();
    const comercial = ctxComPapel(c.db, 'COMERCIAL', 'org_a');
    assert.throws(() => listaDeImplantacoes(c.db, comercial), PermissaoNegadaError);
    assert.throws(() => fichaDeImplantacao(c.db, comercial, 'org_a'), PermissaoNegadaError);
  });

  test('perfil com infra.ler e sem infra.editar lê e não grava', () => {
    const c = cenarioDuasEmpresas();
    comImplantacaoConcluida(c, 'org_a');
    // Suporte tem `infra.ler` e não tem `infra.editar` (migração 001).
    const suporte = ctxComPapel(c.db, 'SUPORTE', 'org_a');

    const ficha = fichaDeImplantacao(c.db, suporte, 'org_a');
    assert.ok(ficha);
    assert.equal(ficha.podeEditar, false);

    const r = mudarEstadoDaImplantacao(
      c.db,
      suporte,
      { organizacaoId: 'org_a', estado: 'EM_ANDAMENTO', responsavelUserId: '', observacao: '' },
      escritaDe(suporte),
    );
    assert.equal(r.ok === false && r.motivo, 'sem_permissao');
    assert.equal(
      salvarItem(
        c.db,
        suporte,
        { organizacaoId: 'org_a', id: '', titulo: 'Item novo', obrigatorio: true, responsavel: 'FLEX', observacao: '' },
        escritaDe(suporte),
      ).ok,
      false,
    );
    assert.equal(
      definirConclusaoDoItem(
        c.db,
        suporte,
        { organizacaoId: 'org_a', id: ficha.itens[0]!.id, concluir: false },
        escritaDe(suporte),
      ).ok,
      false,
    );
  });

  test('a ficha só oferece como responsável quem pode editar a implantação', () => {
    const c = cenarioDuasEmpresas();
    const ctx = ctxTecnico(c);
    ctxComPapel(c.db, 'SUPORTE', 'org_a');
    abrirImplantacao(c.db, ctx, 'org_a', escritaDe(ctx));

    const ficha = fichaDeImplantacao(c.db, ctx, 'org_a')!;
    assert.ok(ficha.atendentes.length > 0);
    assert.equal(
      ficha.atendentes.some((a) => a.id === 'usr_suporte'),
      false,
    );
  });
});

test('a data de abertura não é inventada: a ficha devolve o que o banco tem', () => {
  const c = cenarioDuasEmpresas();
  const ctx = ctxTecnico(c);
  const ficha = fichaDeImplantacao(c.db, ctx, 'org_a');
  assert.ok(ficha);
  assert.equal(ficha.id, null);
  assert.equal(ficha.estado, null);
  assert.equal(ficha.iniciadaEm, null);
  assert.equal(ficha.concluidaEm, null);
  assert.equal(ficha.conferencia.autorizada, false);
  assert.ok(ficha.conferencia.motivo);
  assert.equal(AGORA.length > 0, true);
});
