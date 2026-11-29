/**
 * Fila central de chamados, no Painel (seção 6.8; tarefa 6.13).
 *
 * O que estes testes protegem, em ordem de gravidade:
 *
 *  1. **comentário interno não vaza.** Conferido na função de leitura **do
 *     cliente**, e não na tela: é a leitura que filtra, e um teste de tela
 *     passaria mesmo com a linha chegando ao navegador. O mesmo vale para o
 *     anexo do comentário interno;
 *  2. **isolamento entre empresas**: sessão de cliente não abre a fila, e o
 *     recorte por cliente não devolve chamado de outra empresa;
 *  3. **trilha na mesma transação** da atribuição e da classificação;
 *  4. **SLA**: por prioridade, com override de contrato, e "não definido"
 *     quando não há política nem prioridade — nunca um prazo inventado;
 *  5. **permissão**: `suporte.ler` para ler, `suporte.responder` para escrever.
 */
import { afterEach, beforeEach, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import {
  atribuirChamado,
  chamadoDaFila,
  classificarChamado,
  escreverNoChamado,
  filaDeChamados,
  filtroDaFila,
  organizacaoDoChamado,
  podeTrabalharAFila,
  urlDaFila,
} from '../../lib/suporte/fila.ts';
import {
  ROTULO_SITUACAO_SLA,
  duracaoLegivel,
  slaDoChamado,
  tabelaDeSla,
} from '../../lib/suporte/sla.ts';
import {
  abrirChamado,
  chamadoDaCentral,
  meusChamados,
  ACAO_TICKET,
  ENTIDADE_TICKET,
  type Escrita,
} from '../../lib/suporte/chamados.ts';
import { anexosDoChamado } from '../../lib/suporte/anexos.ts';
import { EscopoIncorretoError, PermissaoNegadaError } from '../../lib/auth/rbac.ts';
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
function pdf(marca = 'diagnostico'): Uint8Array {
  return new Uint8Array([
    ...[0x25, 0x50, 0x44, 0x46, 0x2d, 0x31, 0x2e, 0x34, 0x0a],
    ...Buffer.from(marca, 'utf8'),
  ]);
}

const ANEXO_PDF = {
  nomeOriginal: 'diagnostico.pdf',
  tipoMime: 'application/pdf',
  conteudo: pdf(),
};

const ABERTURA = {
  categoria: 'TECNICO',
  assunto: 'Lance não é aceito no leilão de hoje',
  descricao: 'Ao confirmar o lance, a tela volta para a lista sem mensagem nenhuma.',
  prioridadeSugerida: 'CRITICA',
};

let cenario: Cenario;
let armazenamento: PortaArmazenamento;
/** Equipe da Flex com `suporte.ler` e `suporte.responder`. */
let suporte: ReturnType<typeof ctxComPapel>;

beforeEach(() => {
  cenario = cenarioDuasEmpresas();
  armazenamento = criarArmazenamentoLocal({ raiz: mkdtempSync(join(tmpdir(), 'flex-fila-')) });
  definirPortaArmazenamento(armazenamento);
  suporte = ctxComPapel(cenario.db, 'SUPORTE');
});

afterEach(() => {
  definirPortaArmazenamento(null);
  cenario.db.close();
});

async function abrirNa(
  ctx: Cenario['ctxClienteA'],
  extra: Partial<typeof ABERTURA> = {},
  arquivos?: (typeof ANEXO_PDF)[],
) {
  const resultado = await abrirChamado(
    cenario.db,
    ctx,
    { ...ABERTURA, ...extra, arquivos },
    ESCRITA,
    T0,
  );
  if (!resultado.ok) throw new Error(`abertura recusada: ${resultado.motivo}`);
  return resultado;
}

const FILTRO_PADRAO = filtroDaFila({});

// ---------------------------------------------------------------------------
// Comentário interno
// ---------------------------------------------------------------------------

describe('comentário interno', () => {
  it('não aparece na leitura da Central, nem no texto nem na contagem', async () => {
    const aberto = await abrirNa(cenario.ctxClienteA);

    const interno = await escreverNoChamado(
      cenario.db,
      suporte,
      {
        chamadoId: aberto.id,
        corpo: 'Reproduzi em homologação: é o cache do lance. Não contar ao cliente ainda.',
        visibilidade: 'INTERNA',
      },
      ESCRITA,
      T0,
    );
    assert.equal(interno.ok, true);

    const naCentral = chamadoDaCentral(cenario.db, cenario.ctxClienteA, aberto.id);
    assert.ok(naCentral);
    assert.equal(naCentral.historico.length, 0, 'o cliente não recebe a linha interna');
    assert.equal(naCentral.mensagens, 0, 'nem na contagem de mensagens');

    const lista = meusChamados(cenario.db, cenario.ctxClienteA);
    assert.equal(lista.chamados[0]!.mensagens, 0);

    // E aparece para a equipe, que é o ponto de existir.
    const naFila = chamadoDaFila(cenario.db, suporte, aberto.id);
    assert.ok(naFila);
    assert.equal(naFila.historico.length, 1);
    assert.equal(naFila.historico[0]!.interna, true);
  });

  it('não marca a primeira resposta do SLA, e a resposta pública marca', async () => {
    const aberto = await abrirNa(cenario.ctxClienteA);
    classificarChamado(
      cenario.db,
      suporte,
      { chamadoId: aberto.id, prioridade: 'ALTA' },
      ESCRITA,
      T0,
    );

    await escreverNoChamado(
      cenario.db,
      suporte,
      { chamadoId: aberto.id, corpo: 'olhando', visibilidade: 'INTERNA' },
      ESCRITA,
      T0,
    );

    const depoisDoInterno = cenario.db.one<{ primeira_resposta_em: string | null }>(
      'SELECT primeira_resposta_em FROM tickets WHERE id = ?',
      [aberto.id],
    );
    assert.equal(
      depoisDoInterno?.primeira_resposta_em,
      null,
      'a equipe conversando entre si não é resposta ao cliente',
    );

    await escreverNoChamado(
      cenario.db,
      suporte,
      { chamadoId: aberto.id, corpo: 'Já estamos corrigindo o problema do lance.', visibilidade: 'PUBLICA' },
      ESCRITA,
      new Date(T0.getTime() + 30 * 60_000),
    );

    const depoisDaPublica = cenario.db.one<{ primeira_resposta_em: string | null; status: string }>(
      'SELECT primeira_resposta_em, status FROM tickets WHERE id = ?',
      [aberto.id],
    );
    assert.ok(depoisDaPublica?.primeira_resposta_em, 'a resposta ao cliente marca o SLA');
    assert.equal(depoisDaPublica?.status, 'EM_ATENDIMENTO', 'quem respondeu, pegou');
  });

  it('o anexo do comentário interno fica fora da Central e dentro da fila', async () => {
    const aberto = await abrirNa(cenario.ctxClienteA);

    const escrito = await escreverNoChamado(
      cenario.db,
      suporte,
      {
        chamadoId: aberto.id,
        corpo: 'Rastro de pilha em anexo.',
        visibilidade: 'INTERNA',
        arquivos: [ANEXO_PDF],
      },
      ESCRITA,
      T0,
    );
    assert.equal(escrito.ok, true);

    const doCliente = anexosDoChamado(cenario.db, cenario.ctxClienteA, aberto.id);
    assert.equal(doCliente.length, 0, 'anexo de nota interna não é do cliente');

    const daEquipe = anexosDoChamado(cenario.db, suporte, aberto.id, {
      incluirInternos: true,
      organizacao: cenario.orgA,
    });
    assert.equal(daEquipe.length, 1);
    assert.equal(daEquipe[0]!.interno, true);
  });
});

// ---------------------------------------------------------------------------
// Isolamento entre empresas
// ---------------------------------------------------------------------------

describe('isolamento entre empresas', () => {
  it('sessão de cliente não abre a fila, nem com suporte.ler', () => {
    assert.throws(
      () => filaDeChamados(cenario.db, cenario.ctxClienteA, FILTRO_PADRAO),
      EscopoIncorretoError,
    );
    assert.throws(
      () => chamadoDaFila(cenario.db, cenario.ctxClienteA, 'tkt_qualquer'),
      EscopoIncorretoError,
    );
    assert.ok(cenario.ctxClienteA.permissoes.has('suporte.ler'), 'o papel do cliente lê chamado');
  });

  it('o recorte por cliente só devolve chamado daquela empresa', async () => {
    const naAlfa = await abrirNa(cenario.ctxClienteA);
    const naBeta = await abrirNa(cenario.ctxClienteB, { assunto: 'Nota fiscal não chegou' });

    const todos = filaDeChamados(cenario.db, suporte, FILTRO_PADRAO);
    assert.equal(todos.total, 2, 'a equipe da Flex atravessa a carteira de propósito');

    const soAlfa = filaDeChamados(
      cenario.db,
      suporte,
      filtroDaFila({ cliente: cenario.orgA }),
    );
    assert.equal(soAlfa.total, 1);
    assert.equal(soAlfa.itens[0]!.id, naAlfa.id);
    assert.ok(
      !soAlfa.itens.some((i) => i.id === naBeta.id),
      'chamado da Beta não entra no recorte da Alfa',
    );
  });

  it('o cliente continua sem ver chamado de outra empresa pelo id direto', async () => {
    const naBeta = await abrirNa(cenario.ctxClienteB);
    assert.equal(chamadoDaCentral(cenario.db, cenario.ctxClienteA, naBeta.id), null);
  });
});

// ---------------------------------------------------------------------------
// Atribuição
// ---------------------------------------------------------------------------

describe('atribuição de responsável', () => {
  it('grava a trilha com valor anterior e novo, na mesma transação', async () => {
    const aberto = await abrirNa(cenario.ctxClienteA);

    const feito = atribuirChamado(
      cenario.db,
      suporte,
      { chamadoId: aberto.id, responsavelUserId: 'usr_f' },
      ESCRITA,
      T0,
    );
    assert.equal(feito.ok, true);

    const linha = cenario.db.one<{ responsavel_user_id: string | null }>(
      'SELECT responsavel_user_id FROM tickets WHERE id = ?',
      [aberto.id],
    );
    assert.equal(linha?.responsavel_user_id, 'usr_f');

    const eventos = eventosDaEntidade(cenario.db, ENTIDADE_TICKET, aberto.id);
    const trilha = eventos.find((e) => e.acao === ACAO_TICKET.responsavelMudou);
    assert.ok(trilha, 'a atribuição entra na trilha');
    assert.equal(trilha.valor_anterior, null);
    assert.equal(trilha.valor_novo, 'usr_f');
  });

  it('trilha que falha desfaz a atribuição', async () => {
    const aberto = await abrirNa(cenario.ctxClienteA);
    const quebrado = bancoComTrilhaQuebrada(cenario.db);

    assert.throws(
      () =>
        atribuirChamado(
          quebrado,
          suporte,
          { chamadoId: aberto.id, responsavelUserId: 'usr_f' },
          ESCRITA,
          T0,
        ),
      TrilhaQuebradaError,
    );

    const linha = cenario.db.one<{ responsavel_user_id: string | null }>(
      'SELECT responsavel_user_id FROM tickets WHERE id = ?',
      [aberto.id],
    );
    assert.equal(linha?.responsavel_user_id, null, 'sem trilha, sem atribuição');
  });

  it('responsável tem de ser gente da Flex, e nulo devolve o chamado à fila', async () => {
    const aberto = await abrirNa(cenario.ctxClienteA);

    const recusa = atribuirChamado(
      cenario.db,
      suporte,
      // `usr_a` é usuário da empresa Alfa, não da Flex.
      { chamadoId: aberto.id, responsavelUserId: 'usr_a' },
      ESCRITA,
      T0,
    );
    assert.equal(recusa.ok, false);
    if (recusa.ok) throw new Error('inalcançável');
    assert.equal(recusa.motivo, 'responsavel_invalido');

    atribuirChamado(
      cenario.db,
      suporte,
      { chamadoId: aberto.id, responsavelUserId: 'usr_f' },
      ESCRITA,
      T0,
    );
    const devolvido = atribuirChamado(
      cenario.db,
      suporte,
      { chamadoId: aberto.id, responsavelUserId: null },
      ESCRITA,
      T0,
    );
    assert.equal(devolvido.ok, true);
    if (!devolvido.ok) throw new Error('inalcançável');
    assert.equal(devolvido.mudou, true);

    const linha = cenario.db.one<{ responsavel_user_id: string | null }>(
      'SELECT responsavel_user_id FROM tickets WHERE id = ?',
      [aberto.id],
    );
    assert.equal(linha?.responsavel_user_id, null);
  });

  it('atribuir o mesmo responsável não grava trilha nova', async () => {
    const aberto = await abrirNa(cenario.ctxClienteA);
    atribuirChamado(
      cenario.db,
      suporte,
      { chamadoId: aberto.id, responsavelUserId: 'usr_f' },
      ESCRITA,
      T0,
    );
    const repetido = atribuirChamado(
      cenario.db,
      suporte,
      { chamadoId: aberto.id, responsavelUserId: 'usr_f' },
      ESCRITA,
      T0,
    );
    assert.equal(repetido.ok, true);
    if (!repetido.ok) throw new Error('inalcançável');
    assert.equal(repetido.mudou, false);

    const trilhas = eventosDaEntidade(cenario.db, ENTIDADE_TICKET, aberto.id).filter(
      (e) => e.acao === ACAO_TICKET.responsavelMudou,
    );
    assert.equal(trilhas.length, 1);
  });
});

// ---------------------------------------------------------------------------
// Classificação
// ---------------------------------------------------------------------------

describe('classificação', () => {
  it('a prioridade efetiva entra na trilha e preserva a sugerida', async () => {
    const aberto = await abrirNa(cenario.ctxClienteA);

    const feito = classificarChamado(
      cenario.db,
      suporte,
      { chamadoId: aberto.id, prioridade: 'MEDIA' },
      ESCRITA,
      T0,
    );
    assert.equal(feito.ok, true);

    const linha = cenario.db.one<{ prioridade: string; prioridade_sugerida: string }>(
      'SELECT prioridade, prioridade_sugerida FROM tickets WHERE id = ?',
      [aberto.id],
    );
    assert.equal(linha?.prioridade, 'MEDIA', 'quem decide é a Flex');
    assert.equal(linha?.prioridade_sugerida, 'CRITICA', 'o que o cliente pediu continua gravado');

    const trilha = eventosDaEntidade(cenario.db, ENTIDADE_TICKET, aberto.id).find(
      (e) => e.acao === ACAO_TICKET.prioridadeMudou,
    );
    assert.ok(trilha);
    assert.equal(trilha.valor_anterior, null);
    assert.equal(trilha.valor_novo, 'MEDIA');

    const naFila = chamadoDaFila(cenario.db, suporte, aberto.id);
    assert.equal(naFila?.prioridadeDivergente, true);
  });

  it('trilha que falha desfaz a classificação', async () => {
    const aberto = await abrirNa(cenario.ctxClienteA);
    const quebrado = bancoComTrilhaQuebrada(cenario.db);

    assert.throws(
      () =>
        classificarChamado(
          quebrado,
          suporte,
          { chamadoId: aberto.id, prioridade: 'ALTA', status: 'EM_ATENDIMENTO' },
          ESCRITA,
          T0,
        ),
      TrilhaQuebradaError,
    );

    const linha = cenario.db.one<{ prioridade: string | null; status: string }>(
      'SELECT prioridade, status FROM tickets WHERE id = ?',
      [aberto.id],
    );
    assert.equal(linha?.prioridade, null);
    assert.equal(linha?.status, 'ABERTO');
  });

  it('transição inválida é recusada, e o fechamento grava a data', async () => {
    const aberto = await abrirNa(cenario.ctxClienteA);

    classificarChamado(
      cenario.db,
      suporte,
      { chamadoId: aberto.id, prioridade: 'BAIXA', status: 'FECHADO' },
      ESCRITA,
      T0,
    );
    const fechado = cenario.db.one<{ status: string; fechado_em: string | null }>(
      'SELECT status, fechado_em FROM tickets WHERE id = ?',
      [aberto.id],
    );
    assert.equal(fechado?.status, 'FECHADO');
    assert.ok(fechado?.fechado_em, 'chamado encerrado tem data de fechamento');

    // `FECHADO` é terminal: nem mudança, nem mensagem nova.
    const recusa = classificarChamado(
      cenario.db,
      suporte,
      { chamadoId: aberto.id, prioridade: 'ALTA', status: 'EM_ATENDIMENTO' },
      ESCRITA,
      T0,
    );
    assert.equal(recusa.ok, false);
    if (recusa.ok) throw new Error('inalcançável');
    assert.equal(recusa.motivo, 'encerrado');

    const semMensagem = await escreverNoChamado(
      cenario.db,
      suporte,
      { chamadoId: aberto.id, corpo: 'reabrindo', visibilidade: 'PUBLICA' },
      ESCRITA,
      T0,
    );
    assert.equal(semMensagem.ok, false);
  });

  it('prioridade fora da lista é recusada por campo', async () => {
    const aberto = await abrirNa(cenario.ctxClienteA);
    const recusa = classificarChamado(
      cenario.db,
      suporte,
      { chamadoId: aberto.id, prioridade: 'URGENTISSIMA' },
      ESCRITA,
      T0,
    );
    assert.equal(recusa.ok, false);
    if (recusa.ok) throw new Error('inalcançável');
    assert.equal(recusa.motivo, 'invalido');
    assert.ok(recusa.campos?.prioridade);
  });
});

// ---------------------------------------------------------------------------
// SLA
// ---------------------------------------------------------------------------

describe('SLA', () => {
  const entrada = {
    organizationId: 'org_a',
    abertoEm: T0.toISOString(),
    status: 'ABERTO' as const,
    primeiraRespostaEm: null,
    fechadoEm: null,
  };

  it('usa a política padrão da Flex por prioridade', () => {
    const tabela = tabelaDeSla(cenario.db, suporte, [cenario.orgA, cenario.orgB]);

    const critica = slaDoChamado({ ...entrada, prioridade: 'CRITICA' }, tabela, T0);
    const baixa = slaDoChamado({ ...entrada, prioridade: 'BAIXA' }, tabela, T0);

    assert.equal(critica.definido, true);
    assert.equal(baixa.definido, true);
    if (!critica.definido || !baixa.definido) throw new Error('inalcançável');

    // Migração 104: crítica responde em 60 min, baixa em 1440.
    assert.equal(critica.politica.primeiraRespostaMinutos, 60);
    assert.equal(baixa.politica.primeiraRespostaMinutos, 1440);
    assert.equal(critica.politica.doContrato, false);
    assert.equal(critica.primeiraResposta.situacao, 'DENTRO');
  });

  it('o override do contrato vence a política padrão, e só para aquela empresa', () => {
    cenario.db.run(
      `INSERT INTO sla_politicas
         (id, organization_id, prioridade, primeira_resposta_minutos, resolucao_minutos,
          criado_em, atualizado_em)
       VALUES ('sla_alfa_critica', ?, 'CRITICA', 15, 120, ?, ?)`,
      [cenario.orgA, T0.toISOString(), T0.toISOString()],
    );

    const tabela = tabelaDeSla(cenario.db, suporte, [cenario.orgA, cenario.orgB]);
    const alfa = slaDoChamado(
      { ...entrada, organizationId: cenario.orgA, prioridade: 'CRITICA' },
      tabela,
      T0,
    );
    const beta = slaDoChamado(
      { ...entrada, organizationId: cenario.orgB, prioridade: 'CRITICA' },
      tabela,
      T0,
    );

    if (!alfa.definido || !beta.definido) throw new Error('inalcançável');
    assert.equal(alfa.politica.primeiraRespostaMinutos, 15);
    assert.equal(alfa.politica.doContrato, true);
    assert.equal(beta.politica.primeiraRespostaMinutos, 60, 'a Beta segue o padrão');
  });

  it('dentro, próximo e estourado saem do prazo e da hora, não de coluna nenhuma', () => {
    const tabela = tabelaDeSla(cenario.db, suporte, [cenario.orgA, cenario.orgB]);
    const prioridade = 'CRITICA' as const; // 60 min para a primeira resposta

    const agora = (minutos: number) => new Date(T0.getTime() + minutos * 60_000);

    const inicio = slaDoChamado({ ...entrada, prioridade }, tabela, agora(5));
    const perto = slaDoChamado({ ...entrada, prioridade }, tabela, agora(50));
    const estourado = slaDoChamado({ ...entrada, prioridade }, tabela, agora(75));

    if (!inicio.definido || !perto.definido || !estourado.definido) {
      throw new Error('inalcançável');
    }
    assert.equal(inicio.primeiraResposta.situacao, 'DENTRO');
    assert.equal(perto.primeiraResposta.situacao, 'PROXIMO');
    assert.equal(estourado.primeiraResposta.situacao, 'ESTOURADO');
    assert.equal(estourado.situacao, 'ESTOURADO', 'a pior das duas é a da linha');
    assert.match(estourado.primeiraResposta.frase, /estourou/);
  });

  it('cumprido fora do prazo continua estourado', () => {
    const tabela = tabelaDeSla(cenario.db, suporte, [cenario.orgA, cenario.orgB]);
    const resultado = slaDoChamado(
      {
        ...entrada,
        prioridade: 'CRITICA',
        primeiraRespostaEm: new Date(T0.getTime() + 90 * 60_000).toISOString(),
      },
      tabela,
      new Date(T0.getTime() + 95 * 60_000),
    );
    if (!resultado.definido) throw new Error('inalcançável');
    assert.equal(resultado.primeiraResposta.situacao, 'ESTOURADO');
    assert.match(resultado.primeiraResposta.frase, /depois do prazo/);
  });

  it('sem prioridade e sem política, diz que não há prazo', () => {
    const tabela = tabelaDeSla(cenario.db, suporte, [cenario.orgA, cenario.orgB]);

    const semPrioridade = slaDoChamado({ ...entrada, prioridade: null }, tabela, T0);
    assert.equal(semPrioridade.definido, false);
    if (semPrioridade.definido) throw new Error('inalcançável');
    assert.match(semPrioridade.motivo, /SLA não definido/);

    cenario.db.run("DELETE FROM sla_politicas WHERE prioridade = 'ALTA'");
    const semPolitica = slaDoChamado(
      { ...entrada, prioridade: 'ALTA' },
      tabelaDeSla(cenario.db, suporte, [cenario.orgA, cenario.orgB]),
      T0,
    );
    assert.equal(semPolitica.definido, false);
    if (semPolitica.definido) throw new Error('inalcançável');
    assert.match(semPolitica.motivo, /SLA não definido/);
  });

  it('a linha de chamado sem classificação chega à tela sem prazo nenhum', async () => {
    await abrirNa(cenario.ctxClienteA);
    const pagina = filaDeChamados(cenario.db, suporte, FILTRO_PADRAO);
    const linha = pagina.itens[0]!;
    assert.equal(linha.sla.definido, false, 'sem prioridade efetiva não há prazo');
    assert.equal(linha.sla.situacao, null, 'e não há gravidade a etiquetar');
    assert.equal(pagina.semClassificacao, 1);
  });

  it('a leitura da política de SLA tem guarda própria e recorta por empresa', () => {
    assert.throws(
      () => tabelaDeSla(cenario.db, cenario.ctxClienteA, [cenario.orgA]),
      EscopoIncorretoError,
    );

    cenario.db.run(
      `INSERT INTO sla_politicas
         (id, organization_id, prioridade, primeira_resposta_minutos, resolucao_minutos,
          criado_em, atualizado_em)
       VALUES ('sla_beta_critica', ?, 'CRITICA', 5, 10, ?, ?)`,
      [cenario.orgB, T0.toISOString(), T0.toISOString()],
    );

    // Pedindo só a Alfa, o override da Beta não entra — e a Alfa cai no padrão.
    const soAlfa = tabelaDeSla(cenario.db, suporte, [cenario.orgA]);
    assert.equal(soAlfa.aplicavel(cenario.orgB, 'CRITICA')?.doContrato, false);
    assert.equal(soAlfa.aplicavel(cenario.orgA, 'CRITICA')?.primeiraRespostaMinutos, 60);

    const comBeta = tabelaDeSla(cenario.db, suporte, [cenario.orgB]);
    assert.equal(comBeta.aplicavel(cenario.orgB, 'CRITICA')?.primeiraRespostaMinutos, 5);
  });

  it('a duração legível não arredonda minuto para zero', () => {
    assert.equal(duracaoLegivel(1), '1 min');
    assert.equal(duracaoLegivel(59), '59 min');
    assert.equal(duracaoLegivel(60), '1 h');
    assert.equal(duracaoLegivel(130), '2 h 10 min');
    assert.equal(duracaoLegivel(1440), '1 d');
    assert.equal(ROTULO_SITUACAO_SLA.ESTOURADO, 'Prazo estourado');
  });
});

// ---------------------------------------------------------------------------
// Fila: recorte, ordem e contagem
// ---------------------------------------------------------------------------

describe('fila', () => {
  it('o padrão é a fila de trabalho: o encerrado fica fora', async () => {
    const um = await abrirNa(cenario.ctxClienteA);
    const dois = await abrirNa(cenario.ctxClienteA, { assunto: 'Segundo caso' });

    classificarChamado(
      cenario.db,
      suporte,
      { chamadoId: dois.id, prioridade: 'BAIXA', status: 'RESOLVIDO' },
      ESCRITA,
      T0,
    );

    const abertos = filaDeChamados(cenario.db, suporte, FILTRO_PADRAO);
    assert.equal(abertos.total, 1);
    assert.equal(abertos.itens[0]!.id, um.id);

    const todos = filaDeChamados(cenario.db, suporte, filtroDaFila({ situacao: 'TODOS' }));
    assert.equal(todos.total, 2);
  });

  it('o recorte "ninguém pegou" e a contagem de sem responsável conferem', async () => {
    const um = await abrirNa(cenario.ctxClienteA);
    await abrirNa(cenario.ctxClienteB, { assunto: 'Outro' });
    atribuirChamado(
      cenario.db,
      suporte,
      { chamadoId: um.id, responsavelUserId: 'usr_f' },
      ESCRITA,
      T0,
    );

    const pagina = filaDeChamados(cenario.db, suporte, filtroDaFila({ responsavel: 'nenhum' }));
    assert.equal(pagina.total, 1);
    assert.equal(pagina.itens[0]!.responsavel, null);
    assert.equal(pagina.semResponsavel, 1);
  });

  it('a ordenação põe o não classificado antes do crítico', async () => {
    const semClasse = await abrirNa(cenario.ctxClienteA, { assunto: 'Sem classificação' });
    const critico = await abrirNa(cenario.ctxClienteB, { assunto: 'Crítico' });
    classificarChamado(
      cenario.db,
      suporte,
      { chamadoId: critico.id, prioridade: 'CRITICA' },
      ESCRITA,
      T0,
    );

    const pagina = filaDeChamados(cenario.db, suporte, FILTRO_PADRAO);
    assert.deepEqual(
      pagina.itens.map((i) => i.id),
      [semClasse.id, critico.id],
    );
  });

  it('parâmetro de URL desconhecido cai no padrão, e a URL volta limpa', () => {
    const filtro = filtroDaFila({
      situacao: 'INVENTADO',
      prioridade: 'ALTISSIMA',
      cliente: "org'; DROP TABLE tickets; --",
      ordenar: 'coluna_qualquer',
      pagina: 'x',
    });

    assert.equal(filtro.situacao, 'ABERTOS');
    assert.equal(filtro.prioridade, null);
    assert.equal(filtro.cliente, null, 'id fora do formato não chega ao SQL');
    assert.equal(filtro.ordenarPor, 'prioridade');
    assert.equal(filtro.pagina, 1);
    assert.equal(urlDaFila(filtro), '/admin/suporte');
  });
});

// ---------------------------------------------------------------------------
// Permissão
// ---------------------------------------------------------------------------

describe('permissão', () => {
  it('perfil da Flex sem suporte.ler não abre a fila', () => {
    const comercial = ctxComPapel(cenario.db, 'COMERCIAL');
    assert.ok(!comercial.permissoes.has('suporte.ler'));
    assert.throws(() => filaDeChamados(cenario.db, comercial, FILTRO_PADRAO), PermissaoNegadaError);
  });

  it('quem lê mas não tem suporte.responder não atribui, não classifica e não escreve', async () => {
    const aberto = await abrirNa(cenario.ctxClienteA);

    // A permissão existe no papel semeado; o teste a revoga para exercer a
    // guarda, que é o que protege o dado quando a Flex reconfigura um perfil.
    cenario.db.run(
      `DELETE FROM role_permissions
        WHERE role_id = (SELECT id FROM roles WHERE chave = 'SUPORTE')
          AND permission_id = (SELECT id FROM permissions WHERE chave = 'suporte.responder')`,
    );
    const soLeitura = ctxComPapel(cenario.db, 'SUPORTE', 'org_a', { sufixo: 'rev' });

    assert.equal(podeTrabalharAFila(soLeitura), false);
    assert.equal(filaDeChamados(cenario.db, soLeitura, FILTRO_PADRAO).podeEditar, false);

    const atribuicao = atribuirChamado(
      cenario.db,
      soLeitura,
      { chamadoId: aberto.id, responsavelUserId: 'usr_f' },
      ESCRITA,
      T0,
    );
    assert.equal(atribuicao.ok, false);
    if (atribuicao.ok) throw new Error('inalcançável');
    assert.equal(atribuicao.motivo, 'sem_permissao');

    const classificacao = classificarChamado(
      cenario.db,
      soLeitura,
      { chamadoId: aberto.id, prioridade: 'ALTA' },
      ESCRITA,
      T0,
    );
    assert.equal(classificacao.ok, false);

    const escrita = await escreverNoChamado(
      cenario.db,
      soLeitura,
      { chamadoId: aberto.id, corpo: 'oi', visibilidade: 'PUBLICA' },
      ESCRITA,
      T0,
    );
    assert.equal(escrita.ok, false);
    if (escrita.ok) throw new Error('inalcançável');
    assert.equal(escrita.motivo, 'sem_permissao');
  });

  it('a empresa do chamado é resolvida com guarda própria', async () => {
    const aberto = await abrirNa(cenario.ctxClienteA);
    assert.equal(organizacaoDoChamado(cenario.db, suporte, aberto.id), cenario.orgA);
    assert.equal(organizacaoDoChamado(cenario.db, suporte, 'tkt_inexistente'), null);
    assert.throws(
      () => organizacaoDoChamado(cenario.db, cenario.ctxClienteA, aberto.id),
      EscopoIncorretoError,
    );
  });

  it('visibilidade fora da lista é recusada por campo', async () => {
    const aberto = await abrirNa(cenario.ctxClienteA);
    const recusa = await escreverNoChamado(
      cenario.db,
      suporte,
      { chamadoId: aberto.id, corpo: 'texto', visibilidade: 'SECRETA' },
      ESCRITA,
      T0,
    );
    assert.equal(recusa.ok, false);
    if (recusa.ok) throw new Error('inalcançável');
    assert.equal(recusa.motivo, 'invalido');
    assert.ok(recusa.campos?.visibilidade);
  });
});
