/**
 * Pedido de alteração de dado sensível (tarefa 4.4, seção 5.2).
 *
 * O que este arquivo afirma:
 *
 *  1. **pedir não altera nada**: depois do pedido, a ficha continua com o
 *     valor antigo, e só a aprovação a move;
 *  2. **a aprovação é auditada** com campo, valor anterior e valor novo, na
 *     mesma transação da escrita — e o valor anterior é o de agora, não o que
 *     o pedido registrou;
 *  3. **a recusa não toca a ficha** e exige motivo, porque o cliente o lê;
 *  4. **um pendente por campo**, conferido na transação e no índice único;
 *  5. **cada função confere a própria permissão e o próprio escopo** (D-250,
 *     D-252): a Central não decide, o Painel não pede, perfil sem a chave não
 *     passa;
 *  6. **o isolamento entre empresas vale na superfície nova**: Alfa não lê,
 *     não cancela e não decide pedido de Beta, nem mandando o id dela;
 *  7. **o CNPJ de outra empresa não entra pela aprovação**, e o campo que já
 *     identifica outro tenant é recusado com motivo em vez de erro de banco.
 */
import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { cenarioDuasEmpresas, ctxComPapel, T0, type Cenario } from '../ajuda/cenario.ts';
import {
  ACAO_SOLICITACAO,
  cancelarSolicitacao,
  decidirSolicitacao,
  podeSolicitarAlteracao,
  solicitacoesDaEmpresa,
  solicitarAlteracao,
} from '../../lib/cadastro/solicitacoes-cadastrais.ts';
import {
  CAMPOS_SENSIVEIS,
  validarJustificativa,
  validarMotivoDecisao,
  validarValorSensivel,
} from '../../lib/cadastro/dados-sensiveis.ts';
import { promoverLeadACliente } from '../../lib/clientes/gestao-cliente.ts';
import { AcessoCruzadoError } from '../../lib/tenant/contexto.ts';
import { EscopoIncorretoError, PermissaoNegadaError } from '../../lib/auth/rbac.ts';
import { definirEscritor } from '../../lib/log.ts';

definirEscritor(() => {});

const CLIENTE = {
  ator: { tipo: 'USUARIO' as const, userId: 'usr_a', nome: 'Ana (Alfa)', email: 'ana@alfa.test' },
  origem: { area: 'CENTRAL' as const, ip: '198.51.100.9', userAgent: 'teste' },
};

const CLIENTE_B = {
  ator: { tipo: 'USUARIO' as const, userId: 'usr_b', nome: 'Bia (Beta)', email: 'bia@beta.test' },
  origem: { area: 'CENTRAL' as const, ip: '198.51.100.10', userAgent: 'teste' },
};

const FLEX = {
  ator: { tipo: 'USUARIO' as const, userId: 'usr_f', nome: 'Caio (Flex)', email: 'caio@flex.test' },
  origem: { area: 'PAINEL' as const, ip: '203.0.113.7', userAgent: 'teste' },
};

const PEDIDO = {
  campo: 'razao_social',
  valor: 'Alfa Leilões e Gestão Ltda',
  justificativa: 'Alteração aprovada em assembleia, com registro na Junta Comercial.',
};

/** Um pedido pendente de Alfa, pronto para a decisão. */
function pedidoDeAlfa(c: Cenario, mudancas: Partial<typeof PEDIDO> = {}): string {
  const r = solicitarAlteracao(c.db, c.ctxClienteA, { ...PEDIDO, ...mudancas }, CLIENTE);
  assert.equal(r.ok, true, `pedido deveria passar: ${JSON.stringify(r)}`);
  return (r as { ok: true; id: string }).id;
}

function trilha(c: Cenario, acao: string) {
  return c.db.query<{
    organization_id: string | null;
    campo: string | null;
    valor_anterior: string | null;
    valor_novo: string | null;
    ator_nome: string | null;
    entidade: string;
  }>(
    'SELECT organization_id, campo, valor_anterior, valor_novo, ator_nome, entidade FROM audit_log WHERE acao = ? ORDER BY ocorrido_em, id',
    [acao],
  );
}

function razaoSocial(c: Cenario, orgId: string): string | null {
  const linha = c.db.one<{ razao_social: string }>(
    'SELECT razao_social FROM organizations WHERE id = ?',
    [orgId],
  );
  return linha?.razao_social ?? null;
}

// ---------------------------------------------------------------------------
describe('validação do valor pedido', () => {
  test('cada campo sensível tem rótulo, limite e ajuda próprios', () => {
    for (const campo of CAMPOS_SENSIVEIS) {
      assert.ok(campo.rotulo.length > 0, `${campo.coluna} sem rótulo`);
      assert.ok(campo.limite > 0, `${campo.coluna} sem limite`);
      assert.ok(campo.ajuda.length > 0, `${campo.coluna} sem ajuda`);
    }
  });

  test('o CNPJ é validado por dígito verificador e guardado em dígitos', () => {
    const bom = validarValorSensivel('cnpj', '11.222.333/0001-81');
    assert.deepEqual(bom, { ok: true, valor: '11222333000181' });

    const ruim = validarValorSensivel('cnpj', '11.222.333/0001-82');
    assert.equal(ruim.ok, false);
  });

  test('texto vazio e texto longo demais são recusados', () => {
    assert.equal(validarValorSensivel('razao_social', '   ').ok, false);
    assert.equal(validarValorSensivel('razao_social', 'x'.repeat(201)).ok, false);
    assert.equal(validarValorSensivel('razao_social', 'x'.repeat(200)).ok, true);
  });

  test('texto de uma linha não guarda quebra de linha', () => {
    // Sem isto, um POST montado à mão grava na ficha uma razão social partida
    // em duas linhas — o campo do cadastro nunca aceitaria.
    assert.deepEqual(validarValorSensivel('razao_social', 'Alfa Leilões\nLtda — Matriz'), {
      ok: true,
      valor: 'Alfa Leilões Ltda — Matriz',
    });
    // Nos poderes do representante a quebra é conteúdo, e fica.
    const poderes = validarValorSensivel('representante_poderes', 'Assinar contratos.\nAbrir contas.');
    assert.deepEqual(poderes, { ok: true, valor: 'Assinar contratos.\nAbrir contas.' });
  });

  test('a justificativa é obrigatória; o motivo da aprovação não é', () => {
    assert.equal(validarJustificativa('  ').ok, false);
    assert.equal(validarJustificativa('Mudou o contrato social.').ok, true);
    assert.deepEqual(validarMotivoDecisao('', false), { ok: true, valor: '' });
    assert.equal(validarMotivoDecisao('', true).ok, false);
  });
});

// ---------------------------------------------------------------------------
describe('o pedido da empresa', () => {
  test('registra o pedido, audita e não altera a ficha', () => {
    const c = cenarioDuasEmpresas();
    const antes = razaoSocial(c, c.orgA);

    const id = pedidoDeAlfa(c);

    assert.equal(razaoSocial(c, c.orgA), antes, 'pedir não pode alterar a ficha');

    const lista = solicitacoesDaEmpresa(c.db, c.ctxClienteA);
    assert.equal(lista.length, 1);
    assert.equal(lista[0]!.id, id);
    assert.equal(lista[0]!.status, 'PENDENTE');
    assert.equal(lista[0]!.valorSolicitado, PEDIDO.valor);
    assert.equal(lista[0]!.valorAnterior, antes);
    assert.equal(lista[0]!.valorAtual, antes);
    assert.equal(lista[0]!.fichaMudou, false);
    assert.equal(lista[0]!.solicitadoPor, 'Ana (Alfa)');
    assert.equal(lista[0]!.motivoDecisao, null);

    const eventos = trilha(c, ACAO_SOLICITACAO.pedida);
    assert.equal(eventos.length, 1);
    assert.equal(eventos[0]!.organization_id, c.orgA);
    assert.equal(eventos[0]!.campo, 'razao_social');
    assert.equal(eventos[0]!.valor_anterior, antes);
    assert.equal(eventos[0]!.valor_novo, PEDIDO.valor);
  });

  test('o CNPJ pedido é guardado em dígitos e mostrado com máscara', () => {
    const c = cenarioDuasEmpresas();
    pedidoDeAlfa(c, { campo: 'cnpj', valor: '11.222.333/0001-81' });

    const pedido = solicitacoesDaEmpresa(c.db, c.ctxClienteA)[0]!;
    assert.equal(pedido.valorSolicitado, '11.222.333/0001-81');
    assert.equal(pedido.valorAtual, '11.111.111/0001-91');

    const bruto = c.db.one<{ valor_solicitado: string }>(
      'SELECT valor_solicitado FROM solicitacoes_cadastrais WHERE organization_id = ?',
      [c.orgA],
    );
    assert.equal(bruto?.valor_solicitado, '11222333000181');
  });

  test('recusa o segundo pedido pendente do mesmo campo e aceita de outro', () => {
    const c = cenarioDuasEmpresas();
    pedidoDeAlfa(c);

    const repetido = solicitarAlteracao(c.db, c.ctxClienteA, PEDIDO, CLIENTE);
    assert.deepEqual(repetido, { ok: false, motivo: 'ja_pendente' });

    const outro = solicitarAlteracao(
      c.db,
      c.ctxClienteA,
      { campo: 'representante_nome', valor: 'Joana Prado', justificativa: 'Nova procuração.' },
      CLIENTE,
    );
    assert.equal(outro.ok, true);
    const pendentes = solicitacoesDaEmpresa(c.db, c.ctxClienteA)
      .filter((p) => p.status === 'PENDENTE')
      .map((p) => p.campo)
      .sort();
    assert.deepEqual(pendentes, ['razao_social', 'representante_nome']);
  });

  test('recusa valor igual ao que já está na ficha', () => {
    const c = cenarioDuasEmpresas();
    const resultado = solicitarAlteracao(
      c.db,
      c.ctxClienteA,
      { campo: 'razao_social', valor: 'Alfa Leilões Ltda', justificativa: 'Confirmando.' },
      CLIENTE,
    );
    assert.deepEqual(resultado, { ok: false, motivo: 'igual_ao_atual' });
  });

  test('campo fora da lista, valor inválido e justificativa vazia são recusados', () => {
    const c = cenarioDuasEmpresas();

    assert.deepEqual(
      solicitarAlteracao(
        c.db,
        c.ctxClienteA,
        { campo: 'observacao_interna', valor: 'x', justificativa: 'y' },
        CLIENTE,
      ),
      { ok: false, motivo: 'campo_invalido' },
    );

    const semValor = solicitarAlteracao(
      c.db,
      c.ctxClienteA,
      { campo: 'cnpj', valor: '123', justificativa: 'y' },
      CLIENTE,
    );
    assert.equal(semValor.ok, false);
    assert.equal((semValor as { motivo: string }).motivo, 'valor_invalido');

    const semJustificativa = solicitarAlteracao(
      c.db,
      c.ctxClienteA,
      { campo: 'razao_social', valor: 'Alfa Nova Ltda', justificativa: '   ' },
      CLIENTE,
    );
    assert.equal((semJustificativa as { motivo: string }).motivo, 'justificativa_invalida');

    assert.equal(solicitacoesDaEmpresa(c.db, c.ctxClienteA).length, 0);
  });

  test('com cadastro em rascunho, o pedido é recusado: a edição é no cadastro', () => {
    const c = cenarioDuasEmpresas();
    c.db.run(
      `INSERT INTO leads (id, organization_id, status, status_em, razao_social, cnpj,
                          criado_em, atualizado_em)
       VALUES ('led_rascunho', ?, 'RASCUNHO', ?, 'Alfa Leilões Ltda', '11111111000191', ?, ?)`,
      [c.orgA, T0.toISOString(), T0.toISOString(), T0.toISOString()],
    );

    assert.deepEqual(solicitarAlteracao(c.db, c.ctxClienteA, PEDIDO, CLIENTE), {
      ok: false,
      motivo: 'cadastro_em_preenchimento',
    });
    assert.equal(solicitacoesDaEmpresa(c.db, c.ctxClienteA).length, 0);

    // Beta não tem rascunho, e o rascunho de Alfa não a atrapalha.
    assert.equal(
      solicitarAlteracao(
        c.db,
        c.ctxClienteB,
        { campo: 'razao_social', valor: 'Beta Leilões SA', justificativa: 'Virou SA.' },
        CLIENTE_B,
      ).ok,
      true,
    );
  });

  test('a empresa cancela o próprio pedido pendente e libera o campo', () => {
    const c = cenarioDuasEmpresas();
    const id = pedidoDeAlfa(c);

    const cancelado = cancelarSolicitacao(c.db, c.ctxClienteA, id, CLIENTE);
    assert.deepEqual(cancelado, { ok: true, rotulo: 'Razão social' });
    assert.deepEqual(
      solicitacoesDaEmpresa(c.db, c.ctxClienteA).filter((p) => p.status === 'PENDENTE'),
      [],
    );
    assert.equal(trilha(c, ACAO_SOLICITACAO.cancelada).length, 1);

    // Cancelado é decidido: cancelar de novo não passa.
    assert.deepEqual(cancelarSolicitacao(c.db, c.ctxClienteA, id, CLIENTE), {
      ok: false,
      motivo: 'nao_pendente',
    });

    // E o campo aceita pedido novo.
    assert.equal(solicitarAlteracao(c.db, c.ctxClienteA, PEDIDO, CLIENTE).ok, true);
  });
});

// ---------------------------------------------------------------------------
describe('a decisão da Flex', () => {
  test('aprovar aplica o valor na ficha e audita a passagem, na mesma transação', () => {
    const c = cenarioDuasEmpresas();
    const antes = razaoSocial(c, c.orgA);
    const id = pedidoDeAlfa(c);

    const decisao = decidirSolicitacao(
      c.db,
      c.ctxFlex,
      { id, aprovar: true, motivo: '', organizacao: c.orgA },
      FLEX,
    );
    assert.deepEqual(decisao, {
      ok: true,
      aprovada: true,
      rotulo: 'Razão social',
      alterou: true,
    });

    assert.equal(razaoSocial(c, c.orgA), PEDIDO.valor);
    assert.equal(razaoSocial(c, c.orgB), 'Beta Leilões Ltda', 'a outra empresa não muda');

    const alteracao = trilha(c, ACAO_SOLICITACAO.aplicada);
    assert.equal(alteracao.length, 1);
    assert.equal(alteracao[0]!.entidade, 'organizations');
    assert.equal(alteracao[0]!.organization_id, c.orgA);
    assert.equal(alteracao[0]!.campo, 'razao_social');
    assert.equal(alteracao[0]!.valor_anterior, antes);
    assert.equal(alteracao[0]!.valor_novo, PEDIDO.valor);
    assert.equal(alteracao[0]!.ator_nome, 'Caio (Flex)');

    assert.equal(trilha(c, ACAO_SOLICITACAO.aprovada).length, 1);

    const pedido = solicitacoesDaEmpresa(c.db, c.ctxClienteA)[0]!;
    assert.equal(pedido.status, 'APROVADA');
    assert.equal(pedido.decididoPor, 'Caio (Flex)');
    assert.ok(pedido.decididoEm);
  });

  test('o valor anterior auditado é o de agora, não o que o pedido viu', () => {
    const c = cenarioDuasEmpresas();
    const id = pedidoDeAlfa(c);

    // A ficha muda por outro caminho entre o pedido e a decisão.
    c.db.run('UPDATE organizations SET razao_social = ? WHERE id = ?', [
      'Alfa Leilões ME',
      c.orgA,
    ]);

    const pendente = solicitacoesDaEmpresa(c.db, c.ctxClienteA)[0]!;
    assert.equal(pendente.fichaMudou, true, 'a tela precisa dizer que o chão se moveu');
    assert.equal(pendente.valorAtual, 'Alfa Leilões ME');
    assert.equal(pendente.valorAnterior, 'Alfa Leilões Ltda');

    decidirSolicitacao(c.db, c.ctxFlex, { id, aprovar: true, motivo: '', organizacao: c.orgA }, FLEX);

    const alteracao = trilha(c, ACAO_SOLICITACAO.aplicada)[0]!;
    assert.equal(alteracao.valor_anterior, 'Alfa Leilões ME');
    assert.equal(alteracao.valor_novo, PEDIDO.valor);
  });

  test('recusar não toca a ficha, guarda o motivo e o cliente o lê', () => {
    const c = cenarioDuasEmpresas();
    const antes = razaoSocial(c, c.orgA);
    const id = pedidoDeAlfa(c);

    const decisao = decidirSolicitacao(
      c.db,
      c.ctxFlex,
      { id, aprovar: false, motivo: 'Falta o contrato social consolidado.', organizacao: c.orgA },
      FLEX,
    );
    assert.deepEqual(decisao, {
      ok: true,
      aprovada: false,
      rotulo: 'Razão social',
      alterou: false,
    });

    assert.equal(razaoSocial(c, c.orgA), antes);
    assert.equal(trilha(c, ACAO_SOLICITACAO.aplicada).length, 0);
    assert.equal(trilha(c, ACAO_SOLICITACAO.recusada).length, 1);

    const pedido = solicitacoesDaEmpresa(c.db, c.ctxClienteA)[0]!;
    assert.equal(pedido.status, 'RECUSADA');
    assert.equal(pedido.motivoDecisao, 'Falta o contrato social consolidado.');
  });

  test('recusa sem motivo não passa, e nada é gravado', () => {
    const c = cenarioDuasEmpresas();
    const id = pedidoDeAlfa(c);

    const decisao = decidirSolicitacao(
      c.db,
      c.ctxFlex,
      { id, aprovar: false, motivo: '   ', organizacao: c.orgA },
      FLEX,
    );
    assert.equal(decisao.ok, false);
    assert.equal((decisao as { motivo: string }).motivo, 'motivo_invalido');
    assert.equal(solicitacoesDaEmpresa(c.db, c.ctxClienteA)[0]!.status, 'PENDENTE');
  });

  test('aprovar o que a ficha já tem devolve alterou:false e não inventa trilha', () => {
    const c = cenarioDuasEmpresas();
    const id = pedidoDeAlfa(c);
    // Alguém grava o mesmo valor por outro caminho antes da decisão.
    c.db.run('UPDATE organizations SET razao_social = ? WHERE id = ?', [PEDIDO.valor, c.orgA]);

    const decisao = decidirSolicitacao(
      c.db,
      c.ctxFlex,
      { id, aprovar: true, motivo: '', organizacao: c.orgA },
      FLEX,
    );
    // `alterou: false` é o que faz a tela dizer "a ficha já estava assim" em
    // vez de prometer um registro de auditoria que não existe.
    assert.deepEqual(decisao, {
      ok: true,
      aprovada: true,
      rotulo: 'Razão social',
      alterou: false,
    });
    assert.equal(trilha(c, ACAO_SOLICITACAO.aplicada).length, 0);
    assert.equal(solicitacoesDaEmpresa(c.db, c.ctxClienteA)[0]!.status, 'APROVADA');
  });

  test('pedido já decidido não é decidido de novo', () => {
    const c = cenarioDuasEmpresas();
    const id = pedidoDeAlfa(c);
    decidirSolicitacao(c.db, c.ctxFlex, { id, aprovar: true, motivo: '', organizacao: c.orgA }, FLEX);

    const outra = decidirSolicitacao(
      c.db,
      c.ctxFlex,
      { id, aprovar: false, motivo: 'mudei de ideia', organizacao: c.orgA },
      FLEX,
    );
    assert.deepEqual(outra, { ok: false, motivo: 'nao_pendente' });
    assert.equal(razaoSocial(c, c.orgA), PEDIDO.valor, 'a ficha fica como a aprovação deixou');
  });

  test('CNPJ de outra empresa é recusado com motivo, sem erro de banco', () => {
    const c = cenarioDuasEmpresas();
    // O CNPJ do cenário é fictício e não fecha os dígitos: Beta passa a ter um
    // CNPJ válido, e Alfa pede justamente esse.
    c.db.run('UPDATE organizations SET cnpj = ? WHERE id = ?', ['11222333000181', c.orgB]);
    const id = pedidoDeAlfa(c, { campo: 'cnpj', valor: '11.222.333/0001-81' });

    const decisao = decidirSolicitacao(
      c.db,
      c.ctxFlex,
      { id, aprovar: true, motivo: '', organizacao: c.orgA },
      FLEX,
    );
    assert.deepEqual(decisao, { ok: false, motivo: 'cnpj_em_uso' });

    const cnpj = c.db.one<{ cnpj: string }>('SELECT cnpj FROM organizations WHERE id = ?', [
      c.orgA,
    ]);
    assert.equal(cnpj?.cnpj, '11111111000191', 'o CNPJ da ficha não muda');
    assert.equal(solicitacoesDaEmpresa(c.db, c.ctxClienteA)[0]!.status, 'PENDENTE');
  });

  test('CNPJ livre é aprovado e grava os dígitos na ficha', () => {
    const c = cenarioDuasEmpresas();
    const id = pedidoDeAlfa(c, { campo: 'cnpj', valor: '11.222.333/0001-81' });

    const decisao = decidirSolicitacao(
      c.db,
      c.ctxFlex,
      { id, aprovar: true, motivo: '', organizacao: c.orgA },
      FLEX,
    );
    assert.equal(decisao.ok, true);

    const cnpj = c.db.one<{ cnpj: string }>('SELECT cnpj FROM organizations WHERE id = ?', [
      c.orgA,
    ]);
    assert.equal(cnpj?.cnpj, '11222333000181');
  });
});

// ---------------------------------------------------------------------------
describe('guarda própria de cada função', () => {
  test('sessão da Flex não pede e sessão da Central não decide', () => {
    const c = cenarioDuasEmpresas();
    assert.throws(
      () => solicitarAlteracao(c.db, c.ctxFlex, PEDIDO, FLEX),
      EscopoIncorretoError,
    );

    const id = pedidoDeAlfa(c);
    assert.throws(
      () =>
        decidirSolicitacao(
          c.db,
          c.ctxClienteA,
          { id, aprovar: true, motivo: '' },
          CLIENTE,
        ),
      EscopoIncorretoError,
    );
  });

  test('perfil de cliente sem a chave de pedido não pede nem cancela', () => {
    const c = cenarioDuasEmpresas();
    const id = pedidoDeAlfa(c);

    for (const papel of ['CLIENTE_FINANCEIRO', 'CLIENTE_TECNICO', 'CLIENTE_CONSULTA']) {
      const ctx = ctxComPapel(c.db, papel);
      assert.equal(podeSolicitarAlteracao(ctx), false, papel);
      assert.deepEqual(solicitarAlteracao(c.db, ctx, PEDIDO, CLIENTE), {
        ok: false,
        motivo: 'sem_permissao',
      });
      assert.deepEqual(cancelarSolicitacao(c.db, ctx, id, CLIENTE), {
        ok: false,
        motivo: 'sem_permissao',
      });
      // Mas eles leem: `cadastro.ler` é de todo perfil de cliente.
      assert.equal(solicitacoesDaEmpresa(c.db, ctx).length, 1);
    }
  });

  test('papel da Flex sem cliente.editar não decide, e sem cliente.ler não lê', () => {
    const c = cenarioDuasEmpresas();
    const id = pedidoDeAlfa(c);

    const suporte = ctxComPapel(c.db, 'SUPORTE');
    assert.throws(
      () =>
        decidirSolicitacao(
          c.db,
          suporte,
          { id, aprovar: true, motivo: '', organizacao: c.orgA },
          FLEX,
        ),
      PermissaoNegadaError,
    );
    // Suporte lê a ficha do cliente, então lê o pedido.
    assert.equal(solicitacoesDaEmpresa(c.db, suporte, c.orgA).length, 1);
  });
});

// ---------------------------------------------------------------------------
describe('o valor aprovado sobrevive ao resto do sistema', () => {
  test('promover a empresa a cliente não desfaz a alteração aprovada', () => {
    const c = cenarioDuasEmpresas();
    // Cadastro ganho, com a ficha em dia como o rascunho a deixa.
    c.db.run(
      `INSERT INTO leads (id, organization_id, protocolo, status, status_em, enviado_em,
                          razao_social, cnpj, cidade, uf, criado_em, atualizado_em)
       VALUES ('led_ganho', ?, 'FX-2026-GANHO', 'GANHO', ?, ?, 'Alfa Leilões Ltda',
               '11111111000191', 'Curitiba', 'PR', ?, ?)`,
      [c.orgA, T0.toISOString(), T0.toISOString(), T0.toISOString(), T0.toISOString()],
    );

    const id = pedidoDeAlfa(c);
    decidirSolicitacao(c.db, c.ctxFlex, { id, aprovar: true, motivo: '', organizacao: c.orgA }, FLEX);
    assert.equal(razaoSocial(c, c.orgA), PEDIDO.valor);

    // O passo seguinte normal do funil. Antes da tarefa 4.4 ele copiava o lead
    // por cima da ficha e **desfazia** a aprovação em silêncio, com as duas
    // telas continuando a dizer que o valor novo valia.
    const promocao = promoverLeadACliente(
      c.db,
      c.ctxFlex,
      { leadId: 'led_ganho', organizacao: c.orgA },
      FLEX,
    );
    assert.equal(promocao.ok, true);
    assert.equal(razaoSocial(c, c.orgA), PEDIDO.valor, 'a promoção não desfaz a aprovação');
    assert.equal(solicitacoesDaEmpresa(c.db, c.ctxClienteA)[0]!.valorAtual, PEDIDO.valor);
  });
});

// ---------------------------------------------------------------------------
describe('isolamento entre empresas', () => {
  test('o pedido de Beta não aparece para Alfa', () => {
    const c = cenarioDuasEmpresas();
    pedidoDeAlfa(c);
    const deBeta = solicitarAlteracao(
      c.db,
      c.ctxClienteB,
      { campo: 'razao_social', valor: 'Beta Leilões SA', justificativa: 'Virou SA.' },
      CLIENTE_B,
    );
    assert.equal(deBeta.ok, true);

    const listaA = solicitacoesDaEmpresa(c.db, c.ctxClienteA);
    assert.equal(listaA.length, 1);
    assert.equal(listaA[0]!.valorSolicitado, PEDIDO.valor);

    const listaB = solicitacoesDaEmpresa(c.db, c.ctxClienteB);
    assert.equal(listaB.length, 1);
    assert.equal(listaB[0]!.valorSolicitado, 'Beta Leilões SA');
  });

  test('Alfa não cancela pedido de Beta, mesmo com o id em mãos', () => {
    const c = cenarioDuasEmpresas();
    const deBeta = solicitarAlteracao(
      c.db,
      c.ctxClienteB,
      { campo: 'razao_social', valor: 'Beta Leilões SA', justificativa: 'Virou SA.' },
      CLIENTE_B,
    );
    const id = (deBeta as { ok: true; id: string }).id;

    assert.deepEqual(cancelarSolicitacao(c.db, c.ctxClienteA, id, CLIENTE), {
      ok: false,
      motivo: 'inexistente',
    });
    assert.equal(solicitacoesDaEmpresa(c.db, c.ctxClienteB)[0]!.status, 'PENDENTE');
  });

  test('a equipe não decide pedido de Beta dizendo que é de Alfa', () => {
    const c = cenarioDuasEmpresas();
    const deBeta = solicitarAlteracao(
      c.db,
      c.ctxClienteB,
      { campo: 'razao_social', valor: 'Beta Leilões SA', justificativa: 'Virou SA.' },
      CLIENTE_B,
    );
    const id = (deBeta as { ok: true; id: string }).id;

    assert.deepEqual(
      decidirSolicitacao(
        c.db,
        c.ctxFlex,
        { id, aprovar: true, motivo: '', organizacao: c.orgA },
        FLEX,
      ),
      { ok: false, motivo: 'inexistente' },
    );
    assert.equal(razaoSocial(c, c.orgB), 'Beta Leilões Ltda');
  });

  test('sessão de cliente que manda outra organização bate em AcessoCruzadoError', () => {
    const c = cenarioDuasEmpresas();
    assert.throws(() => solicitacoesDaEmpresa(c.db, c.ctxClienteA, c.orgB), AcessoCruzadoError);
  });

  test('a leitura da equipe exige a organização explícita', () => {
    const c = cenarioDuasEmpresas();
    assert.throws(() => solicitacoesDaEmpresa(c.db, c.ctxFlex));
  });
});
