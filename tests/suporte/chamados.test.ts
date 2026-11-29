/**
 * Chamados da Central (seção 5.8; tarefa 6.11).
 *
 * O que estes testes protegem, em ordem de gravidade:
 *
 *  1. **comentário interno não vaza.** Conferido na função de leitura, não na
 *     tela: é a leitura que filtra, e um teste de tela passaria mesmo com a
 *     linha chegando ao navegador;
 *  2. **isolamento entre empresas**, por lista e por id direto na URL;
 *  3. **trilha na mesma transação** da escrita que ela descreve;
 *  4. **anexo só por link assinado**, amarrado à empresa e com expiração;
 *  5. **permissão**: escopo errado e permissão revogada.
 */
import { afterEach, beforeEach, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import {
  abrirChamado,
  chamadoDaCentral,
  meusChamados,
  responderChamado,
  ACAO_TICKET,
  ENTIDADE_TICKET,
  type Escrita,
} from '../../lib/suporte/chamados.ts';
import {
  anexosDoChamado,
  AnexoNaoEntregueError,
  emitirLinkDeAnexo,
  entregarAnexo,
} from '../../lib/suporte/anexos.ts';
import { ACAO_ANEXO } from '../../lib/suporte/anexos.ts';
import { VISIBILIDADE_DO_CLIENTE } from '../../lib/suporte/estados.ts';
import { PermissaoNegadaError, EscopoIncorretoError } from '../../lib/auth/rbac.ts';
import { ATOR_SISTEMA, ORIGEM_SISTEMA } from '../../lib/auditoria.ts';
import {
  criarArmazenamentoLocal,
  definirPortaArmazenamento,
  type PortaArmazenamento,
} from '../../lib/integracoes/armazenamento/index.ts';
import { cenarioDuasEmpresas, ctxComPapel, T0, type Cenario } from '../ajuda/cenario.ts';
import { eventosDaEntidade } from '../ajuda/auditoria-bruta.ts';
import { bancoComTrilhaQuebrada, TrilhaQuebradaError } from '../ajuda/trilha.ts';

const ESCRITA: Escrita = { ator: ATOR_SISTEMA, origem: ORIGEM_SISTEMA };

/** PDF mínimo: a assinatura é o que `validarArquivo` confere no conteúdo. */
function pdf(marca = 'evidencia'): Uint8Array {
  return new Uint8Array([
    ...[0x25, 0x50, 0x44, 0x46, 0x2d, 0x31, 0x2e, 0x34, 0x0a],
    ...Buffer.from(marca, 'utf8'),
  ]);
}

const ANEXO_PDF = {
  nomeOriginal: 'print.pdf',
  tipoMime: 'application/pdf',
  conteudo: pdf(),
};

const ABERTURA = {
  categoria: 'TECNICO',
  assunto: 'Lance não é aceito no leilão de hoje',
  descricao: 'Ao confirmar o lance, a tela volta para a lista sem mensagem nenhuma.',
  prioridadeSugerida: 'ALTA',
};

let cenario: Cenario;
let armazenamento: PortaArmazenamento;

beforeEach(() => {
  cenario = cenarioDuasEmpresas();
  armazenamento = criarArmazenamentoLocal({ raiz: mkdtempSync(join(tmpdir(), 'flex-sup-')) });
  definirPortaArmazenamento(armazenamento);
});

afterEach(() => {
  definirPortaArmazenamento(null);
  cenario.db.close();
});

/** Mensagem ou comentário gravado pela Flex, como a 6.13 fará. */
function escreverPelaFlex(
  ticketId: string,
  organizationId: string,
  visibilidade: 'PUBLICA' | 'INTERNA',
  corpo: string,
): void {
  cenario.db.run(
    `INSERT INTO ticket_mensagens
       (id, organization_id, ticket_id, visibilidade, lado, autor_user_id, autor_nome,
        corpo, criado_em)
     VALUES (?, ?, ?, ?, 'FLEX', 'usr_f', 'Caio (Flex)', ?, ?)`,
    [
      `tms_${visibilidade}_${ticketId.slice(-6)}`,
      organizationId,
      ticketId,
      visibilidade,
      corpo,
      new Date(T0.getTime() + 60_000).toISOString(),
    ],
  );
}

async function abrirNaAlfa(extra: Partial<typeof ABERTURA> = {}, arquivos?: typeof ANEXO_PDF[]) {
  const resultado = await abrirChamado(
    cenario.db,
    cenario.ctxClienteA,
    { ...ABERTURA, ...extra, arquivos },
    ESCRITA,
    T0,
  );
  assert.equal(resultado.ok, true, 'a abertura devia ter sido aceita');
  if (!resultado.ok) throw new Error('inalcançável');
  return resultado;
}

describe('abertura de chamado', () => {
  it('grava o chamado com protocolo sequencial e prioridade apenas sugerida', async () => {
    const primeiro = await abrirNaAlfa();
    const segundo = await abrirNaAlfa({ assunto: 'Outro caso, outro protocolo' });

    assert.equal(primeiro.codigo, 'CH-2026-0001');
    assert.equal(segundo.codigo, 'CH-2026-0002');

    const chamado = chamadoDaCentral(cenario.db, cenario.ctxClienteA, primeiro.id);
    assert.ok(chamado);
    assert.equal(chamado.status, 'ABERTO');
    assert.equal(chamado.prioridadeSugerida, 'ALTA');
    // A Flex ainda não classificou: a prioridade efetiva não existe, e a tela
    // não pode inventar uma.
    assert.equal(chamado.prioridade, null);
    assert.equal(chamado.responsavel, null);
  });

  it('recusa campo faltando ou valor fora do vocabulário, por campo', async () => {
    const curto = await abrirChamado(
      cenario.db,
      cenario.ctxClienteA,
      { ...ABERTURA, assunto: 'ab', descricao: 'curto' },
      ESCRITA,
      T0,
    );
    assert.equal(curto.ok, false);
    if (curto.ok) throw new Error('inalcançável');
    assert.equal(curto.motivo, 'invalido');
    assert.ok(curto.campos?.assunto);
    assert.ok(curto.campos?.descricao);

    const categoria = await abrirChamado(
      cenario.db,
      cenario.ctxClienteA,
      { ...ABERTURA, categoria: 'FOLHA_DE_PAGAMENTO' },
      ESCRITA,
      T0,
    );
    assert.equal(categoria.ok, false);
    if (categoria.ok) throw new Error('inalcançável');
    assert.ok(categoria.campos?.categoria);
  });

  it('grava a trilha na mesma transação: trilha quebrada não deixa chamado órfão', async () => {
    const db = bancoComTrilhaQuebrada(cenario.db);

    await assert.rejects(
      () => abrirChamado(db, cenario.ctxClienteA, ABERTURA, ESCRITA, T0),
      TrilhaQuebradaError,
    );

    const linhas = cenario.db.query<{ total: number }>('SELECT COUNT(*) AS total FROM tickets');
    assert.equal(Number(linhas[0]?.total), 0, 'o chamado não podia ter ficado sem trilha');
  });

  it('a trilha diz quem abriu, o protocolo e quantos anexos vieram', async () => {
    const aberto = await abrirNaAlfa({}, [ANEXO_PDF]);

    const eventos = eventosDaEntidade(cenario.db, ENTIDADE_TICKET, aberto.id);
    const abertura = eventos.find((e) => e.acao === ACAO_TICKET.aberto);
    assert.ok(abertura, 'a abertura tem de estar na trilha');
    assert.equal(abertura.organization_id, cenario.orgA);
    assert.equal(abertura.valor_novo, 'ABERTO');
    const detalhe = JSON.parse(String(abertura.detalhe));
    assert.equal(detalhe.protocolo, aberto.codigo);
    assert.equal(detalhe.anexos, 1);
  });
});

describe('comentário interno', () => {
  it('nunca aparece na leitura da Central, nem no detalhe nem na contagem', async () => {
    const aberto = await abrirNaAlfa();
    escreverPelaFlex(aberto.id, cenario.orgA, 'PUBLICA', 'Estamos olhando o caso.');
    escreverPelaFlex(aberto.id, cenario.orgA, 'INTERNA', 'Cliente insistente, ver com o jurídico.');

    const chamado = chamadoDaCentral(cenario.db, cenario.ctxClienteA, aberto.id);
    assert.ok(chamado);

    const corpos = chamado.historico.map((m) => m.corpo);
    assert.deepEqual(corpos, ['Estamos olhando o caso.']);
    assert.ok(
      !corpos.some((corpo) => corpo.includes('jurídico')),
      'o comentário interno não pode sair na leitura do cliente',
    );
    // A contagem conta o mesmo que a lista mostra: "2 mensagens" com um
    // comentário interno no meio contaria uma conversa que o cliente não tem.
    assert.equal(chamado.mensagens, 1);

    const lista = meusChamados(cenario.db, cenario.ctxClienteA);
    assert.equal(lista.chamados[0]?.mensagens, 1);
  });

  it('o banco recusa comentário interno escrito do lado do cliente', async () => {
    const aberto = await abrirNaAlfa();
    assert.throws(
      () =>
        cenario.db.run(
        `INSERT INTO ticket_mensagens
           (id, organization_id, ticket_id, visibilidade, lado, autor_user_id, autor_nome,
            corpo, criado_em)
         VALUES ('tms_proibida', ?, ?, 'INTERNA', 'CLIENTE', 'usr_a', 'Ana', 'nota', ?)`,
          [cenario.orgA, aberto.id, T0.toISOString()],
        ),
      // O CHECK, e não um erro qualquer do SQLite: sem o matcher, o teste
      // passaria com um nome de coluna errado.
      /CHECK constraint failed|constraint failed/,
    );
  });
});

describe('isolamento entre empresas', () => {
  it('a lista de uma empresa não traz chamado da outra', async () => {
    await abrirNaAlfa();
    const daBeta = await abrirChamado(
      cenario.db,
      cenario.ctxClienteB,
      { ...ABERTURA, assunto: 'Caso da Beta' },
      ESCRITA,
      T0,
    );
    assert.equal(daBeta.ok, true);

    const alfa = meusChamados(cenario.db, cenario.ctxClienteA);
    const beta = meusChamados(cenario.db, cenario.ctxClienteB);

    assert.equal(alfa.chamados.length, 1);
    assert.equal(beta.chamados.length, 1);
    assert.ok(!alfa.chamados.some((c) => c.assunto === 'Caso da Beta'));
  });

  it('id de chamado de outra empresa, posto à mão na URL, não abre nem responde', async () => {
    const daAlfa = await abrirNaAlfa();

    // Leitura: indistinguível de "não existe".
    assert.equal(chamadoDaCentral(cenario.db, cenario.ctxClienteB, daAlfa.id), null);

    // Escrita: recusada, e sem deixar mensagem na empresa alheia.
    const resposta = await responderChamado(
      cenario.db,
      cenario.ctxClienteB,
      { chamadoId: daAlfa.id, corpo: 'Mensagem de outra empresa' },
      ESCRITA,
      T0,
    );
    assert.equal(resposta.ok, false);
    if (resposta.ok) throw new Error('inalcançável');
    assert.equal(resposta.motivo, 'nao_encontrado');

    const mensagens = cenario.db.query<{ total: number }>(
      'SELECT COUNT(*) AS total FROM ticket_mensagens WHERE ticket_id = ?',
      [daAlfa.id],
    );
    assert.equal(Number(mensagens[0]?.total), 0);
  });
});

describe('resposta do cliente', () => {
  it('entra como pública e devolve o chamado ao atendimento', async () => {
    const aberto = await abrirNaAlfa();
    cenario.db.run(
      `UPDATE tickets SET status = 'AGUARDANDO_CLIENTE' WHERE id = ?`,
      [aberto.id],
    );

    const resposta = await responderChamado(
      cenario.db,
      cenario.ctxClienteA,
      { chamadoId: aberto.id, corpo: 'Segue o print da tela.', arquivos: [ANEXO_PDF] },
      ESCRITA,
      T0,
    );
    assert.equal(resposta.ok, true);

    const chamado = chamadoDaCentral(cenario.db, cenario.ctxClienteA, aberto.id);
    assert.ok(chamado);
    assert.equal(chamado.status, 'EM_ATENDIMENTO');
    assert.equal(chamado.historico.length, 1);
    assert.equal(chamado.anexos.length, 1);

    const visibilidades = cenario.db.query<{ visibilidade: string }>(
      'SELECT visibilidade FROM ticket_mensagens WHERE ticket_id = ?',
      [aberto.id],
    );
    assert.deepEqual(
      visibilidades.map((v) => v.visibilidade),
      [VISIBILIDADE_DO_CLIENTE],
    );

    const eventos = eventosDaEntidade(cenario.db, ENTIDADE_TICKET, aberto.id);
    assert.ok(eventos.some((e) => e.acao === ACAO_TICKET.mensagemCliente));
    const mudanca = eventos.find((e) => e.acao === ACAO_TICKET.statusMudou);
    assert.ok(mudanca, 'a mudança de estado tem de estar na trilha');
    assert.equal(mudanca.valor_anterior, 'AGUARDANDO_CLIENTE');
    assert.equal(mudanca.valor_novo, 'EM_ATENDIMENTO');
  });

  it('reabre chamado resolvido, e recusa chamado fechado', async () => {
    const resolvido = await abrirNaAlfa();
    cenario.db.run(
      `UPDATE tickets SET status = 'RESOLVIDO', fechado_em = ? WHERE id = ?`,
      [T0.toISOString(), resolvido.id],
    );
    const reabre = await responderChamado(
      cenario.db,
      cenario.ctxClienteA,
      { chamadoId: resolvido.id, corpo: 'O problema voltou hoje.' },
      ESCRITA,
      T0,
    );
    assert.equal(reabre.ok, true);
    assert.equal(
      chamadoDaCentral(cenario.db, cenario.ctxClienteA, resolvido.id)?.status,
      'EM_ATENDIMENTO',
    );

    const fechado = await abrirNaAlfa({ assunto: 'Caso encerrado para sempre' });
    cenario.db.run(
      `UPDATE tickets SET status = 'FECHADO', fechado_em = ? WHERE id = ?`,
      [T0.toISOString(), fechado.id],
    );
    const recusa = await responderChamado(
      cenario.db,
      cenario.ctxClienteA,
      { chamadoId: fechado.id, corpo: 'Mais uma coisa' },
      ESCRITA,
      T0,
    );
    assert.equal(recusa.ok, false);
    if (recusa.ok) throw new Error('inalcançável');
    assert.equal(recusa.motivo, 'encerrado');
  });

  it('a trilha da resposta é atômica', async () => {
    const aberto = await abrirNaAlfa();
    const db = bancoComTrilhaQuebrada(cenario.db);

    await assert.rejects(
      () =>
        responderChamado(
          db,
          cenario.ctxClienteA,
          { chamadoId: aberto.id, corpo: 'Resposta sem trilha' },
          ESCRITA,
          T0,
        ),
      TrilhaQuebradaError,
    );

    const mensagens = cenario.db.query<{ total: number }>(
      'SELECT COUNT(*) AS total FROM ticket_mensagens WHERE ticket_id = ?',
      [aberto.id],
    );
    assert.equal(Number(mensagens[0]?.total), 0);
  });
});

describe('anexo', () => {
  it('sai só por link assinado, e o link de uma empresa não serve na outra', async () => {
    const aberto = await abrirNaAlfa({}, [ANEXO_PDF]);
    const anexos = anexosDoChamado(cenario.db, cenario.ctxClienteA, aberto.id);
    assert.equal(anexos.length, 1);
    const anexoId = anexos[0]!.id;

    // Sem bilhete nenhum: nada sai.
    await assert.rejects(
      () => entregarAnexo(cenario.db, cenario.ctxClienteA, 'nao-e-um-bilhete', ESCRITA),
      AnexoNaoEntregueError,
    );

    const { token } = emitirLinkDeAnexo(
      cenario.db,
      cenario.ctxClienteA,
      { ticketId: aberto.id, anexoId },
      ESCRITA,
    );
    const entrega = await entregarAnexo(cenario.db, cenario.ctxClienteA, token, ESCRITA);
    assert.equal(entrega.nome, 'print.pdf');
    assert.equal(Buffer.from(entrega.conteudo).toString('utf8'), Buffer.from(pdf()).toString('utf8'));

    // Mesmo bilhete, sessão da outra empresa: recusado pela amarração.
    // `ORGANIZACAO` no bilhete, e não "não achei a linha": sem conferir o
    // motivo, este teste passaria mesmo que a amarração por empresa sumisse.
    await assert.rejects(
      () => entregarAnexo(cenario.db, cenario.ctxClienteB, token, ESCRITA),
      (erro: unknown) =>
        erro instanceof AnexoNaoEntregueError && erro.motivo === 'link_invalido',
    );
  });

  it('o bilhete expira', async () => {
    const aberto = await abrirNaAlfa({}, [ANEXO_PDF]);
    const anexoId = anexosDoChamado(cenario.db, cenario.ctxClienteA, aberto.id)[0]!.id;

    const agora = 1_800_000_000;
    const { token } = emitirLinkDeAnexo(
      cenario.db,
      cenario.ctxClienteA,
      { ticketId: aberto.id, anexoId },
      ESCRITA,
      { agoraSegundos: agora },
    );

    await assert.rejects(
      () =>
        entregarAnexo(cenario.db, cenario.ctxClienteA, token, ESCRITA, {
          agoraSegundos: agora + 86_400,
        }),
      (erro: unknown) =>
        erro instanceof AnexoNaoEntregueError && erro.motivo === 'link_invalido',
    );
  });

  it('anexo de comentário interno não aparece nem abre pela Central', async () => {
    const aberto = await abrirNaAlfa();
    escreverPelaFlex(aberto.id, cenario.orgA, 'INTERNA', 'Anexando o log para a equipe.');
    cenario.db.run(
      `INSERT INTO ticket_anexos
         (id, organization_id, ticket_id, mensagem_id, chave_armazenamento, nome_original,
          tipo_mime, tamanho_bytes, sha256, enviado_por_user_id, lado, visibilidade, criado_em)
       VALUES ('tax_interno', ?, ?, NULL, 'organizacoes/org_a/chamados/interno.pdf',
               'log-interno.pdf', 'application/pdf', 12, ?, 'usr_f', 'FLEX', 'INTERNA', ?)`,
      [cenario.orgA, aberto.id, 'a'.repeat(64), T0.toISOString()],
    );

    const visiveis = anexosDoChamado(cenario.db, cenario.ctxClienteA, aberto.id);
    assert.deepEqual(visiveis, []);

    assert.throws(
      () =>
        emitirLinkDeAnexo(
          cenario.db,
          cenario.ctxClienteA,
          { ticketId: aberto.id, anexoId: 'tax_interno' },
          ESCRITA,
        ),
      (erro: unknown) =>
        erro instanceof AnexoNaoEntregueError && erro.motivo === 'nao_encontrado',
    );
  });
});

describe('permissão', () => {
  it('sessão do Painel não usa a leitura da Central', () => {
    assert.throws(() => meusChamados(cenario.db, cenario.ctxFlex), EscopoIncorretoError);
  });

  it('perfil sem suporte.ler não lê chamado nenhum', () => {
    const ctx = ctxComPapel(cenario.db, 'CLIENTE_CONSULTA');
    // A permissão existe no papel semeado; o teste a revoga para exercer a
    // guarda, que é o que protege o dado quando a Flex reconfigura um perfil.
    cenario.db.run(
      `DELETE FROM role_permissions
        WHERE role_id = (SELECT id FROM roles WHERE chave = 'CLIENTE_CONSULTA')
          AND permission_id = (SELECT id FROM permissions WHERE chave = 'suporte.ler')`,
    );
    const semSuporte = ctxComPapel(cenario.db, 'CLIENTE_CONSULTA', 'org_a', { sufixo: 'rev' });

    assert.ok(ctx.permissoes.has('suporte.ler'), 'o papel semeado vê chamado');
    assert.throws(() => meusChamados(cenario.db, semSuporte), PermissaoNegadaError);
  });

  it('perfil que lê mas não abre tem a escrita recusada', async () => {
    const consulta = ctxComPapel(cenario.db, 'CLIENTE_CONSULTA');
    assert.equal(meusChamados(cenario.db, consulta).podeAbrir, false);

    const recusa = await abrirChamado(cenario.db, consulta, ABERTURA, ESCRITA, T0);
    assert.equal(recusa.ok, false);
    if (recusa.ok) throw new Error('inalcançável');
    assert.equal(recusa.motivo, 'sem_permissao');
  });
});

describe('trilha do anexo', () => {
  it('a emissão, a entrega e a recusa entram na trilha', async () => {
    const aberto = await abrirNaAlfa({}, [ANEXO_PDF]);
    const anexoId = anexosDoChamado(cenario.db, cenario.ctxClienteA, aberto.id)[0]!.id;

    const { token } = emitirLinkDeAnexo(
      cenario.db,
      cenario.ctxClienteA,
      { ticketId: aberto.id, anexoId },
      ESCRITA,
    );
    await entregarAnexo(cenario.db, cenario.ctxClienteA, token, ESCRITA);

    const eventos = eventosDaEntidade(cenario.db, 'ticket_anexo', anexoId);
    const acoes = eventos.map((e) => e.acao);
    assert.ok(acoes.includes(ACAO_ANEXO.linkEmitido), 'a emissão do link tem de ficar registrada');
    assert.ok(acoes.includes(ACAO_ANEXO.entregue), 'a entrega dos bytes tem de ficar registrada');

    const entrega = eventos.find((e) => e.acao === ACAO_ANEXO.entregue)!;
    assert.equal(entrega.organization_id, cenario.orgA);
    assert.equal(JSON.parse(String(entrega.detalhe)).arquivo, 'print.pdf');

    // Recusa também: tentativa de abrir arquivo é fato que quem audita precisa
    // ver, e sem isto a sondagem de ids não deixaria rastro nenhum.
    const antes = cenario.db.query<{ total: number }>(
      "SELECT COUNT(*) AS total FROM audit_log WHERE acao = ?",
      [ACAO_ANEXO.recusado],
    );
    await assert.rejects(
      () => entregarAnexo(cenario.db, cenario.ctxClienteA, 'bilhete-torto', ESCRITA),
      (erro: unknown) =>
        erro instanceof AnexoNaoEntregueError && erro.motivo === 'link_invalido',
    );
    const depois = cenario.db.query<{ total: number }>(
      "SELECT COUNT(*) AS total FROM audit_log WHERE acao = ?",
      [ACAO_ANEXO.recusado],
    );
    assert.equal(Number(depois[0]?.total), Number(antes[0]?.total) + 1);
  });

  it('anexo marcado público numa mensagem interna é recusado pelo banco', async () => {
    const aberto = await abrirNaAlfa();
    escreverPelaFlex(aberto.id, cenario.orgA, 'INTERNA', 'Anexando o log para a equipe.');
    const mensagemId = `tms_INTERNA_${aberto.id.slice(-6)}`;

    // O vazamento que o gatilho fecha: a cópia da visibilidade no anexo
    // divergindo da mensagem-mãe entregaria ao cliente o arquivo de um
    // comentário interno, com o texto filtrado e o PDF aberto.
    assert.throws(
      () =>
        cenario.db.run(
          `INSERT INTO ticket_anexos
             (id, organization_id, ticket_id, mensagem_id, chave_armazenamento, nome_original,
              tipo_mime, tamanho_bytes, sha256, enviado_por_user_id, lado, visibilidade, criado_em)
           VALUES ('tax_divergente', ?, ?, ?, 'organizacoes/org_a/chamados/d.pdf',
                   'analise-interna.pdf', 'application/pdf', 10, ?, 'usr_f', 'FLEX', 'PUBLICA', ?)`,
          [cenario.orgA, aberto.id, mensagemId, 'b'.repeat(64), T0.toISOString()],
        ),
      /visibilidade do anexo/,
    );
  });

  it('a leitura também confere a mensagem-mãe, não só a cópia', async () => {
    const aberto = await abrirNaAlfa();
    escreverPelaFlex(aberto.id, cenario.orgA, 'INTERNA', 'Anexando o log para a equipe.');
    const mensagemId = `tms_INTERNA_${aberto.id.slice(-6)}`;

    // Linha gravada **sem** o gatilho, como estaria um dado antigo: a consulta
    // tem de recusá-la por conta própria. Gatilho vale do dia em que entrou.
    cenario.db.exec('DROP TRIGGER trg_ticket_anexos_visibilidade_coerente');
    cenario.db.run(
      `INSERT INTO ticket_anexos
         (id, organization_id, ticket_id, mensagem_id, chave_armazenamento, nome_original,
          tipo_mime, tamanho_bytes, sha256, enviado_por_user_id, lado, visibilidade, criado_em)
       VALUES ('tax_legado', ?, ?, ?, 'organizacoes/org_a/chamados/l.pdf',
               'analise-interna.pdf', 'application/pdf', 10, ?, 'usr_f', 'FLEX', 'PUBLICA', ?)`,
      [cenario.orgA, aberto.id, mensagemId, 'c'.repeat(64), T0.toISOString()],
    );

    assert.deepEqual(anexosDoChamado(cenario.db, cenario.ctxClienteA, aberto.id), []);
    assert.throws(
      () =>
        emitirLinkDeAnexo(
          cenario.db,
          cenario.ctxClienteA,
          { ticketId: aberto.id, anexoId: 'tax_legado' },
          ESCRITA,
        ),
      (erro: unknown) =>
        erro instanceof AnexoNaoEntregueError && erro.motivo === 'nao_encontrado',
    );
  });
});
