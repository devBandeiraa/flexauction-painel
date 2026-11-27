/**
 * Solicitação de complementação (seção 4.6, último item; seção 6.2, item 6).
 *
 * O que estes testes protegem:
 *   1. a equipe abre o pedido, e o pedido **chega ao interessado** — na Central
 *      e por e-mail, com o mesmo texto;
 *   2. o lead vai para `AGUARDANDO_DOCUMENTOS` ao abrir e volta para
 *      `EM_ANALISE` quando a última pendência viva encerra;
 *   3. a nota interna **não aparece** na visão do interessado;
 *   4. quem pode o quê: cliente não abre pedido, equipe não responde pelo
 *      cliente, papel sem permissão não faz nenhum dos dois;
 *   5. transição inválida de pendência é recusada;
 *   6. isolamento entre empresas: a empresa A não lê, não responde e não
 *      encerra pendência da empresa B, nem passando o id dela;
 *   7. tudo o que muda fica na trilha de auditoria.
 */
import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { bancoMigrado } from '../ajuda/banco.ts';
import { ctxComPapel } from '../ajuda/cenario.ts';
import { comIntercalacao } from '../ajuda/corrida.ts';
import type { Banco } from '../../lib/db/driver.ts';
import { criarSessao } from '../../lib/auth/sessao.ts';
import { contextoDaSessao, type Contexto } from '../../lib/tenant/contexto.ts';
import { PermissaoNegadaError } from '../../lib/auth/rbac.ts';
import { criarContaRepresentante } from '../../lib/cadastro/conta-representante.ts';
import { documentoLegal } from '../../lib/dominio/legal.ts';
import { definirEscritor } from '../../lib/log.ts';
import { criarPortaEmailDev, definirPortaEmail } from '../../lib/integracoes/email/index.ts';
import type { PortaEmailDev } from '../../lib/integracoes/email/dev.ts';
import {
  TransicaoPendenciaInvalidaError,
  exigirTransicaoPendenciaValida,
} from '../../lib/dominio/pendencias.ts';
import {
  ACAO_COMPLEMENTACAO,
  ETIQUETA_COMPLEMENTACAO,
  cancelarComplementacao,
  complementacoesVisiveis,
  complementacoesDaCentral,
  pendenciasDoLead,
  pendenciasVivas,
  reabrirComplementacao,
  resolverComplementacao,
  responderComplementacao,
  solicitarComplementacao,
} from '../../lib/cadastro/complementacao.ts';

definirEscritor(() => {});

const T0 = new Date('2026-11-25T12:00:00.000Z');
const T1 = new Date('2026-11-26T12:00:00.000Z');
const ORIGEM_PAINEL = { area: 'PAINEL' as const, ip: '203.0.113.9', userAgent: 'Mozilla/5.0' };
const ORIGEM_CENTRAL = { area: 'CENTRAL' as const, ip: '198.51.100.4', userAgent: 'Mozilla/5.0' };

let email: PortaEmailDev;

function prepararEmail() {
  email = criarPortaEmailDev();
  definirPortaEmail(email);
}

type Cadastro = {
  ctx: Contexto;
  leadId: string;
  orgId: string;
  userId: string;
  ator: { tipo: 'USUARIO'; userId: string; email: string };
};

/** Cadastro já enviado: é o estado em que a equipe analisa e pede complemento. */
function cadastroEnviado(db: Banco, sufixo: string, cnpj: string): Cadastro {
  const criacao = criarContaRepresentante(
    db,
    {
      nome: 'Ana Pereira',
      email: `ana@${sufixo}.test`,
      telefone: '(41) 99999-8888',
      cargo: 'REPRESENTANTE_LEGAL',
      senha: 'SenhaBoaDeTeste!2026',
      razaoSocial: `${sufixo} Leilões Ltda`,
      cnpj,
      aceitouAviso: true,
      versaoAviso: documentoLegal('AVISO_CADASTRO').versao,
    },
    { origem: { area: 'PUBLICO' }, agora: T0 },
  );
  assert.equal(criacao.ok, true);
  if (!criacao.ok) throw new Error('cenário inválido');

  // O envio em si tem teste próprio em `envio.test.ts`; aqui ele é só o ponto
  // de partida, então o status entra direto.
  db.run("UPDATE leads SET status = 'EM_ANALISE', protocolo = ?, enviado_em = ? WHERE id = ?", [
    `FX-2026-${sufixo.slice(0, 2).toUpperCase()}23KQ`,
    T0.toISOString(),
    criacao.leadId,
  ]);

  const { sessao } = criarSessao(
    db,
    { userId: criacao.userId, escopo: 'CLIENTE', organizationId: criacao.organizationId },
    T0,
  );
  return {
    ctx: contextoDaSessao(db, sessao),
    leadId: criacao.leadId,
    orgId: criacao.organizationId,
    userId: criacao.userId,
    ator: { tipo: 'USUARIO', userId: criacao.userId, email: `ana@${sufixo}.test` },
  };
}

function atorFlex(ctx: Contexto) {
  return { tipo: 'USUARIO' as const, userId: ctx.userId, email: 'comercial@flex.test' };
}

async function pedirDocumento(
  db: Banco,
  ctxFlex: Contexto,
  cadastro: Cadastro,
  extra?: { notaInterna?: string; prazoEm?: string; referencia?: string; descricao?: string },
) {
  return solicitarComplementacao(
    db,
    ctxFlex,
    {
      leadId: cadastro.leadId,
      organizacao: cadastro.orgId,
      tipo: 'DOCUMENTO',
      referencia: extra?.referencia ?? 'CONTRATO_SOCIAL',
      descricao:
        extra?.descricao ??
        'O contrato social enviado está sem a última alteração. Anexe a versão consolidada e atualizada.',
      ...(extra?.notaInterna ? { notaInterna: extra.notaInterna } : {}),
      ...(extra?.prazoEm ? { prazoEm: extra.prazoEm } : {}),
    },
    { ator: atorFlex(ctxFlex), origem: ORIGEM_PAINEL, agora: T0 },
  );
}

type Montagem = { db: Banco; ctxFlex: Contexto; cadastro: Cadastro };

function montar(): Montagem {
  prepararEmail();
  const db = bancoMigrado();
  const ctxFlex = ctxComPapel(db, 'COMERCIAL');
  const cadastro = cadastroEnviado(db, 'alfa', '11222333000181');
  return { db, ctxFlex, cadastro };
}

// ---------------------------------------------------------------------------

describe('abertura do pedido pela equipe', () => {
  test('grava a pendência, move o lead e avisa o representante', async () => {
    const { db, ctxFlex, cadastro } = montar();

    const r = await pedirDocumento(db, ctxFlex, cadastro, { prazoEm: '2026-12-10' });
    assert.equal(r.ok, true);
    if (!r.ok) return;

    assert.equal(r.statusLead, 'AGUARDANDO_DOCUMENTOS');
    assert.equal(r.statusPublico, 'Aguardando documentos');
    assert.equal(r.avisoEnviado, true);

    const status = db.one<{ status: string }>('SELECT status FROM leads WHERE id = ?', [
      cadastro.leadId,
    ]);
    assert.equal(status?.status, 'AGUARDANDO_DOCUMENTOS');

    const envio = email.porEtiqueta(ETIQUETA_COMPLEMENTACAO)[0];
    assert.ok(envio, 'o representante recebe o pedido por e-mail');
    const mensagem = envio.mensagem;
    assert.deepEqual(mensagem.para, { email: 'ana@alfa.test', nome: 'Ana Pereira' });
    // O e-mail diz o que foi pedido, com as mesmas palavras da Central: dois
    // textos diferentes para o mesmo pedido geram ligação para a equipe.
    assert.match(mensagem.texto, /versão consolidada e atualizada/);
    assert.match(mensagem.texto, /Contrato social/i);
    assert.match(mensagem.texto, /Prazo para envio: 10\/12\/2026/);
  });

  test('o interessado vê o pedido na Central, e nunca a nota interna', async () => {
    const { db, ctxFlex, cadastro } = montar();
    await pedirDocumento(db, ctxFlex, cadastro, {
      notaInterna: 'Cliente já avisado por telefone pelo Caio.',
    });

    const visiveis = complementacoesDaCentral(db, cadastro.ctx, T0);
    assert.equal(visiveis.length, 1);
    const item = visiveis[0]!;
    assert.equal(item.tipo, 'DOCUMENTO');
    assert.equal(item.rotuloTipo, 'Documento');
    assert.equal(item.status, 'ABERTA');
    assert.equal(item.rotuloStatus, 'Aguardando você');
    assert.equal(item.aguardaVoce, true);
    assert.equal(item.documentoPedido, 'Contrato social ou última alteração consolidada');
    assert.equal(item.rota, '/central/cadastro/documentos');
    assert.match(item.descricao, /versão consolidada/);

    // A garantia é de tipo e de dado: nenhuma chave da visão pública carrega a
    // nota, e o texto dela não aparece em lugar nenhum do que foi serializado.
    assert.ok(!('notaInterna' in item));
    assert.ok(!JSON.stringify(visiveis).includes('Caio'));

    // Do lado da equipe, a nota está lá — é o Painel que a mostra.
    const internas = pendenciasDoLead(db, ctxFlex, cadastro.leadId, {
      organizacao: cadastro.orgId,
    });
    assert.equal(internas[0]?.notaInterna, 'Cliente já avisado por telefone pelo Caio.');
  });

  test('pedido de informação aponta para o formulário da empresa', async () => {
    const { db, ctxFlex, cadastro } = montar();
    const r = await solicitarComplementacao(
      db,
      ctxFlex,
      {
        leadId: cadastro.leadId,
        organizacao: cadastro.orgId,
        tipo: 'DADO',
        descricao: 'Informe a inscrição estadual da empresa; o campo ficou em branco.',
      },
      { ator: atorFlex(ctxFlex), origem: ORIGEM_PAINEL, agora: T0 },
    );
    assert.equal(r.ok, true);

    const [item] = complementacoesDaCentral(db, cadastro.ctx, T0);
    assert.equal(item?.tipo, 'DADO');
    assert.equal(item?.rotuloTipo, 'Informação');
    assert.equal(item?.documentoPedido, null);
    assert.equal(item?.rota, '/central/cadastro/empresa');
  });

  test('a trilha guarda autor, origem, status anterior e o texto prometido', async () => {
    const { db, ctxFlex, cadastro } = montar();
    const r = await pedirDocumento(db, ctxFlex, cadastro);
    assert.equal(r.ok, true);
    if (!r.ok) return;

    const evento = db.one<{
      ator_user_id: string;
      origem_area: string;
      origem_ip: string;
      organization_id: string;
      entidade: string;
      entidade_id: string;
      campo: string;
      valor_anterior: string | null;
      valor_novo: string;
      detalhe: string;
    }>('SELECT * FROM audit_log WHERE acao = ? ORDER BY ocorrido_em DESC LIMIT 1', [
      ACAO_COMPLEMENTACAO.solicitada,
    ]);
    assert.ok(evento);
    assert.equal(evento.ator_user_id, ctxFlex.userId);
    assert.equal(evento.origem_area, 'PAINEL');
    assert.equal(evento.origem_ip, '203.0.113.9');
    assert.equal(evento.organization_id, cadastro.orgId);
    assert.equal(evento.entidade, 'lead_pendencias');
    assert.equal(evento.entidade_id, r.pendenciaId);
    assert.equal(evento.campo, 'status');
    assert.equal(evento.valor_anterior, null);
    assert.equal(evento.valor_novo, 'ABERTA');
    assert.match(evento.detalhe, /versão consolidada/);

    // A mudança de status do lead é evento separado, com de/para.
    const doLead = db.one<{ valor_anterior: string; valor_novo: string; entidade: string }>(
      'SELECT * FROM audit_log WHERE acao = ? LIMIT 1',
      [ACAO_COMPLEMENTACAO.statusLead],
    );
    assert.equal(doLead?.entidade, 'leads');
    assert.equal(doLead?.valor_anterior, 'EM_ANALISE');
    assert.equal(doLead?.valor_novo, 'AGUARDANDO_DOCUMENTOS');
  });

  test('falha de e-mail não desfaz o pedido', async () => {
    const { db, ctxFlex, cadastro } = montar();
    // Porta que quebra: a pendência já está gravada e visível quando o aviso
    // roda, e o pedido não pode desaparecer porque o provedor caiu.
    definirPortaEmail({
      adaptador: 'quebrado',
      realizaOperacaoReal: false,
      enviar: async () => {
        throw new Error('fornecedor fora do ar');
      },
    });

    const r = await pedirDocumento(db, ctxFlex, cadastro);
    assert.equal(r.ok, true);
    if (!r.ok) return;
    assert.equal(r.avisoEnviado, false);
    // O pedido está de pé e visível, que é o que importa para o interessado.
    assert.equal(complementacoesDaCentral(db, cadastro.ctx, T0).length, 1);
  });
});

describe('recusas na abertura', () => {
  test('cadastro em rascunho não recebe pedido', async () => {
    prepararEmail();
    const db = bancoMigrado();
    const ctxFlex = ctxComPapel(db, 'COMERCIAL');
    const cadastro = cadastroEnviado(db, 'alfa', '11222333000181');
    // O CHECK da migração amarra rascunho a protocolo e data de envio nulos:
    // volta ao rascunho é volta ao estado inteiro, não só à coluna de status.
    db.run(
      "UPDATE leads SET status = 'RASCUNHO', protocolo = NULL, enviado_em = NULL WHERE id = ?",
      [cadastro.leadId],
    );

    const r = await pedirDocumento(db, ctxFlex, cadastro);
    assert.equal(r.ok, false);
    if (r.ok) return;
    assert.equal(r.motivo, 'lead_em_rascunho');
  });

  test('cadastro com decisão comercial não recebe pedido', async () => {
    const { db, ctxFlex, cadastro } = montar();
    db.run("UPDATE leads SET status = 'GANHO' WHERE id = ?", [cadastro.leadId]);

    const r = await pedirDocumento(db, ctxFlex, cadastro);
    assert.equal(r.ok, false);
    if (r.ok) return;
    assert.equal(r.motivo, 'lead_encerrado');
  });

  test('descrição curta, descrição longa e prazo inválido são recusados', async () => {
    const { db, ctxFlex, cadastro } = montar();

    const curta = await pedirDocumento(db, ctxFlex, cadastro, { descricao: 'manda o doc' });
    assert.equal(curta.ok, false);
    if (!curta.ok) assert.equal(curta.motivo, 'descricao_curta');

    const longa = await pedirDocumento(db, ctxFlex, cadastro, { descricao: 'x'.repeat(1001) });
    assert.equal(longa.ok, false);
    if (!longa.ok) assert.equal(longa.motivo, 'descricao_longa');

    const prazo = await pedirDocumento(db, ctxFlex, cadastro, { prazoEm: 'amanhã' });
    assert.equal(prazo.ok, false);
    if (!prazo.ok) assert.equal(prazo.motivo, 'prazo_invalido');

    // Nenhuma das três deixou rastro de pendência.
    assert.equal(pendenciasVivas(db, ctxFlex, cadastro.leadId, { organizacao: cadastro.orgId }).length, 0);
  });

  test('documento fora do catálogo é recusado', async () => {
    const { db, ctxFlex, cadastro } = montar();
    const r = await pedirDocumento(db, ctxFlex, cadastro, { referencia: 'ESCRITURA_DA_LUA' });
    assert.equal(r.ok, false);
    if (!r.ok) assert.equal(r.motivo, 'referencia_desconhecida');
  });

  test('documento de tipo desativado é recusado como fora do catálogo', async () => {
    const { db, ctxFlex, cadastro } = montar();
    // A equipe tirou o tipo de circulação (tarefa 3.7). A Central lista só tipo
    // ativo, então pedir este documento deixaria o interessado com uma
    // pendência que ele não acharia onde cumprir.
    db.run("UPDATE tipos_documento SET ativo = 0 WHERE chave = 'COMPROVANTE_ENDERECO'");

    const r = await pedirDocumento(db, ctxFlex, cadastro, {
      referencia: 'COMPROVANTE_ENDERECO',
    });
    assert.equal(r.ok, false);
    if (!r.ok) assert.equal(r.motivo, 'referencia_desconhecida');
    assert.equal(
      pendenciasVivas(db, ctxFlex, cadastro.leadId, { organizacao: cadastro.orgId }).length,
      0,
    );
  });

  test('lead de outra organização não é alcançado nem com o id certo', async () => {
    prepararEmail();
    const db = bancoMigrado();
    const ctxFlex = ctxComPapel(db, 'COMERCIAL');
    const alfa = cadastroEnviado(db, 'alfa', '11222333000181');
    const beta = cadastroEnviado(db, 'beta', '44555666000181');

    // A equipe diz "org Alfa" e passa o lead da Beta: o repositório filtra por
    // organização, e o lead não é encontrado.
    const r = await solicitarComplementacao(
      db,
      ctxFlex,
      {
        leadId: beta.leadId,
        organizacao: alfa.orgId,
        tipo: 'DADO',
        descricao: 'Pedido que não deveria chegar a lead nenhum.',
      },
      { ator: atorFlex(ctxFlex), origem: ORIGEM_PAINEL, agora: T0 },
    );
    assert.equal(r.ok, false);
    if (!r.ok) assert.equal(r.motivo, 'lead_inexistente');
    assert.equal(complementacoesDaCentral(db, beta.ctx, T0).length, 0);
  });
});

describe('quem pode o quê', () => {
  test('cliente não abre pedido de complementação', async () => {
    const { db, cadastro } = montar();
    await assert.rejects(
      () =>
        solicitarComplementacao(
          db,
          cadastro.ctx,
          {
            leadId: cadastro.leadId,
            organizacao: cadastro.orgId,
            tipo: 'DADO',
            descricao: 'A própria empresa tentando abrir pendência para si.',
          },
          { ator: cadastro.ator, origem: ORIGEM_CENTRAL, agora: T0 },
        ),
      PermissaoNegadaError,
    );
  });

  test('papel da Flex sem lead.editar não abre pedido', async () => {
    prepararEmail();
    const db = bancoMigrado();
    const cadastro = cadastroEnviado(db, 'alfa', '11222333000181');
    const suporte = ctxComPapel(db, 'SUPORTE');

    await assert.rejects(
      () =>
        solicitarComplementacao(
          db,
          suporte,
          {
            leadId: cadastro.leadId,
            organizacao: cadastro.orgId,
            tipo: 'DADO',
            descricao: 'Suporte não conduz o ciclo comercial do lead.',
          },
          { ator: atorFlex(suporte), origem: ORIGEM_PAINEL, agora: T0 },
        ),
      PermissaoNegadaError,
    );
  });

  test('equipe não responde no lugar do cliente', async () => {
    const { db, ctxFlex, cadastro } = montar();
    const aberto = await pedirDocumento(db, ctxFlex, cadastro);
    assert.equal(aberto.ok, true);
    if (!aberto.ok) return;

    assert.throws(
      () =>
        responderComplementacao(
          db,
          ctxFlex,
          { pendenciaId: aberto.pendenciaId },
          { ator: atorFlex(ctxFlex), origem: ORIGEM_PAINEL, agora: T1 },
        ),
      PermissaoNegadaError,
    );
  });
});

describe('resposta do interessado', () => {
  test('passa a pendência para conferência e sai do destaque', async () => {
    const { db, ctxFlex, cadastro } = montar();
    const aberto = await pedirDocumento(db, ctxFlex, cadastro);
    assert.equal(aberto.ok, true);
    if (!aberto.ok) return;

    const r = responderComplementacao(
      db,
      cadastro.ctx,
      { pendenciaId: aberto.pendenciaId, mensagem: 'Anexei o contrato consolidado de 2026.' },
      { ator: cadastro.ator, origem: ORIGEM_CENTRAL, agora: T1 },
    );
    assert.equal(r.ok, true);
    if (!r.ok) return;
    assert.equal(r.status, 'RESPONDIDA');

    const [item] = complementacoesDaCentral(db, cadastro.ctx, T1);
    assert.equal(item?.status, 'RESPONDIDA');
    assert.equal(item?.aguardaVoce, false);
    assert.equal(item?.rotuloStatus, 'Em conferência');
    assert.equal(item?.rota, null, 'respondida não insiste com o botão de ação');
    assert.equal(item?.respondidoEm, '26/11/2026 às 09:00');

    // O lead continua em `AGUARDANDO_DOCUMENTOS`: a pendência segue viva até a
    // equipe conferir, e dizer "em análise" antes disso seria promessa falsa.
    const status = db.one<{ status: string }>('SELECT status FROM leads WHERE id = ?', [
      cadastro.leadId,
    ]);
    assert.equal(status?.status, 'AGUARDANDO_DOCUMENTOS');

    const evento = db.one<{ ator_user_id: string; detalhe: string; valor_novo: string }>(
      'SELECT * FROM audit_log WHERE acao = ? LIMIT 1',
      [ACAO_COMPLEMENTACAO.respondida],
    );
    assert.equal(evento?.ator_user_id, cadastro.userId);
    assert.equal(evento?.valor_novo, 'RESPONDIDA');
    assert.match(evento?.detalhe ?? '', /contrato consolidado de 2026/);
  });

  test('pendência do cadastro fechado não é respondida pela Central do cadastro novo', async () => {
    // D-269. `idx_leads_org_aberto` (migração 006) permite o cadastro fechado
    // ao lado de um novo na mesma organização, e nada cancela a pendência que
    // ficou aberta no fechado. A Central só oferece as do cadastro mais
    // recente; sem o recorte por cadastro, um POST montado à mão respondia a
    // do cadastro arquivado, e a trilha descrevia o cadastro errado.
    const { db, ctxFlex, cadastro } = montar();
    const aberto = await pedirDocumento(db, ctxFlex, cadastro);
    assert.equal(aberto.ok, true);
    if (!aberto.ok) return;

    db.run("UPDATE leads SET status = 'ARQUIVADO' WHERE id = ?", [cadastro.leadId]);
    const depois = new Date('2026-11-27T12:00:00.000Z').toISOString();
    db.run(
      `INSERT INTO leads
         (id, organization_id, protocolo, status, status_em, enviado_em,
          razao_social, cnpj, criado_em, atualizado_em)
       VALUES ('led_novo', ?, 'FX-2026-NOVO23KQ', 'EM_ANALISE', ?, ?, ?, ?, ?, ?)`,
      [cadastro.orgId, depois, depois, 'alfa Leilões Ltda', '11222333000181', depois, depois],
    );

    // A Central já não mostra a pendência: ela é do cadastro arquivado.
    assert.deepEqual(complementacoesDaCentral(db, cadastro.ctx, T1), []);

    const r = responderComplementacao(
      db,
      cadastro.ctx,
      { pendenciaId: aberto.pendenciaId, mensagem: 'Resposta pela porta errada.' },
      { ator: cadastro.ator, origem: ORIGEM_CENTRAL, agora: T1 },
    );
    assert.equal(r.ok, false);
    // Mesma recusa de id inexistente: a resposta não revela que a linha existe.
    if (!r.ok) assert.equal(r.motivo, 'pendencia_inexistente');

    const linha = db.one<{ status: string; respondida_em: string | null }>(
      'SELECT status, respondida_em FROM lead_pendencias WHERE id = ?',
      [aberto.pendenciaId],
    );
    assert.equal(linha?.status, 'ABERTA');
    assert.equal(linha?.respondida_em, null);
    assert.equal(
      db.query('SELECT id FROM audit_log WHERE acao = ?', [ACAO_COMPLEMENTACAO.respondida]).length,
      0,
    );
  });

  test('resposta longa é recusada e nada muda', async () => {
    const { db, ctxFlex, cadastro } = montar();
    const aberto = await pedirDocumento(db, ctxFlex, cadastro);
    assert.equal(aberto.ok, true);
    if (!aberto.ok) return;

    const r = responderComplementacao(
      db,
      cadastro.ctx,
      { pendenciaId: aberto.pendenciaId, mensagem: 'x'.repeat(2001) },
      { ator: cadastro.ator, origem: ORIGEM_CENTRAL, agora: T1 },
    );
    assert.equal(r.ok, false);
    if (!r.ok) assert.equal(r.motivo, 'resposta_longa');
    assert.equal(complementacoesDaCentral(db, cadastro.ctx, T1)[0]?.status, 'ABERTA');
  });

  test('responder de novo é recusado, e a data da primeira resposta fica', async () => {
    const { db, ctxFlex, cadastro } = montar();
    const aberto = await pedirDocumento(db, ctxFlex, cadastro);
    assert.equal(aberto.ok, true);
    if (!aberto.ok) return;

    const trilha = { ator: cadastro.ator, origem: ORIGEM_CENTRAL };
    const primeira = responderComplementacao(
      db,
      cadastro.ctx,
      { pendenciaId: aberto.pendenciaId },
      { ...trilha, agora: T1 },
    );
    assert.equal(primeira.ok, true);

    const depois = new Date('2026-11-27T12:00:00.000Z');
    const segunda = responderComplementacao(
      db,
      cadastro.ctx,
      { pendenciaId: aberto.pendenciaId },
      { ...trilha, agora: depois },
    );
    assert.equal(segunda.ok, false);
    if (!segunda.ok) assert.equal(segunda.motivo, 'pendencia_respondida');

    // O que a segunda chamada apagaria em silêncio: quando a pessoa respondeu.
    const linha = db.one<{ respondida_em: string }>(
      'SELECT respondida_em FROM lead_pendencias WHERE id = ?',
      [aberto.pendenciaId],
    );
    assert.equal(linha?.respondida_em, T1.toISOString());
  });

  test('pendência já encerrada não aceita resposta', async () => {
    const { db, ctxFlex, cadastro } = montar();
    const aberto = await pedirDocumento(db, ctxFlex, cadastro);
    assert.equal(aberto.ok, true);
    if (!aberto.ok) return;

    cancelarComplementacao(
      db,
      ctxFlex,
      { pendenciaId: aberto.pendenciaId, organizacao: cadastro.orgId },
      { ator: atorFlex(ctxFlex), origem: ORIGEM_PAINEL, agora: T1 },
    );

    const r = responderComplementacao(
      db,
      cadastro.ctx,
      { pendenciaId: aberto.pendenciaId },
      { ator: cadastro.ator, origem: ORIGEM_CENTRAL, agora: T1 },
    );
    assert.equal(r.ok, false);
    if (!r.ok) assert.equal(r.motivo, 'pendencia_encerrada');
  });
});

describe('encerramento pela equipe', () => {
  test('resolver a última pendência devolve o lead à análise', async () => {
    const { db, ctxFlex, cadastro } = montar();
    const aberto = await pedirDocumento(db, ctxFlex, cadastro);
    assert.equal(aberto.ok, true);
    if (!aberto.ok) return;

    const r = resolverComplementacao(
      db,
      ctxFlex,
      {
        pendenciaId: aberto.pendenciaId,
        organizacao: cadastro.orgId,
        notaInterna: 'Documento conferido com o cartório.',
      },
      { ator: atorFlex(ctxFlex), origem: ORIGEM_PAINEL, agora: T1 },
    );
    assert.equal(r.ok, true);
    if (!r.ok) return;
    assert.equal(r.status, 'RESOLVIDA');
    assert.equal(r.statusLead, 'EM_ANALISE');

    const [item] = complementacoesDaCentral(db, cadastro.ctx, T1);
    assert.equal(item?.status, 'RESOLVIDA');
    assert.equal(item?.rotuloStatus, 'Resolvida');
    assert.equal(item?.aguardaVoce, false);
  });

  test('com duas pendências, resolver uma mantém o lead aguardando', async () => {
    const { db, ctxFlex, cadastro } = montar();
    const primeira = await pedirDocumento(db, ctxFlex, cadastro);
    const segunda = await solicitarComplementacao(
      db,
      ctxFlex,
      {
        leadId: cadastro.leadId,
        organizacao: cadastro.orgId,
        tipo: 'DADO',
        descricao: 'Confirme o telefone do contato financeiro da empresa.',
      },
      { ator: atorFlex(ctxFlex), origem: ORIGEM_PAINEL, agora: T0 },
    );
    assert.equal(primeira.ok, true);
    assert.equal(segunda.ok, true);
    if (!primeira.ok || !segunda.ok) return;

    const r = resolverComplementacao(
      db,
      ctxFlex,
      { pendenciaId: primeira.pendenciaId, organizacao: cadastro.orgId },
      { ator: atorFlex(ctxFlex), origem: ORIGEM_PAINEL, agora: T1 },
    );
    assert.equal(r.ok, true);
    if (!r.ok) return;
    assert.equal(r.statusLead, 'AGUARDANDO_DOCUMENTOS');
    assert.equal(
      pendenciasVivas(db, ctxFlex, cadastro.leadId, { organizacao: cadastro.orgId }).length,
      1,
    );
  });

  test('cancelar não grava data de resolução', async () => {
    const { db, ctxFlex, cadastro } = montar();
    const aberto = await pedirDocumento(db, ctxFlex, cadastro);
    assert.equal(aberto.ok, true);
    if (!aberto.ok) return;

    const r = cancelarComplementacao(
      db,
      ctxFlex,
      { pendenciaId: aberto.pendenciaId, organizacao: cadastro.orgId },
      { ator: atorFlex(ctxFlex), origem: ORIGEM_PAINEL, agora: T1 },
    );
    assert.equal(r.ok, true);
    if (!r.ok) return;
    assert.equal(r.statusLead, 'EM_ANALISE');

    const linha = db.one<{ status: string; resolvida_em: string | null }>(
      'SELECT status, resolvida_em FROM lead_pendencias WHERE id = ?',
      [aberto.pendenciaId],
    );
    assert.equal(linha?.status, 'CANCELADA');
    assert.equal(linha?.resolvida_em, null);

    const [item] = complementacoesDaCentral(db, cadastro.ctx, T1);
    assert.equal(item?.rotuloStatus, 'Não é mais necessário');
  });

  test('resolver duas vezes é recusado', async () => {
    const { db, ctxFlex, cadastro } = montar();
    const aberto = await pedirDocumento(db, ctxFlex, cadastro);
    assert.equal(aberto.ok, true);
    if (!aberto.ok) return;

    const entrada = { pendenciaId: aberto.pendenciaId, organizacao: cadastro.orgId };
    const trilha = { ator: atorFlex(ctxFlex), origem: ORIGEM_PAINEL, agora: T1 };
    assert.equal(resolverComplementacao(db, ctxFlex, entrada, trilha).ok, true);
    const segunda = resolverComplementacao(db, ctxFlex, entrada, trilha);
    assert.equal(segunda.ok, false);
    if (!segunda.ok) assert.equal(segunda.motivo, 'pendencia_encerrada');
  });
});

describe('ordem, prazo e estado da lista', () => {
  test('aberta vem antes de respondida, e respondida antes de encerrada', async () => {
    const { db, ctxFlex, cadastro } = montar();
    const trilhaFlex = { ator: atorFlex(ctxFlex), origem: ORIGEM_PAINEL, agora: T0 };

    const pedir = (descricao: string) =>
      solicitarComplementacao(
        db,
        ctxFlex,
        { leadId: cadastro.leadId, organizacao: cadastro.orgId, tipo: 'DADO', descricao },
        trilhaFlex,
      );

    const a = await pedir('Primeira pendência, que vai ser resolvida pela equipe.');
    const b = await pedir('Segunda pendência, que o cliente vai responder.');
    const c = await pedir('Terceira pendência, que segue aberta esperando o cliente.');
    assert.ok(a.ok && b.ok && c.ok);
    if (!a.ok || !b.ok || !c.ok) return;

    resolverComplementacao(
      db,
      ctxFlex,
      { pendenciaId: a.pendenciaId, organizacao: cadastro.orgId },
      trilhaFlex,
    );
    responderComplementacao(
      db,
      cadastro.ctx,
      { pendenciaId: b.pendenciaId },
      { ator: cadastro.ator, origem: ORIGEM_CENTRAL, agora: T1 },
    );

    const lista = complementacoesVisiveis(db, cadastro.ctx, cadastro.leadId, T1);
    assert.deepEqual(
      lista.map((i) => i.status),
      ['ABERTA', 'RESPONDIDA', 'RESOLVIDA'],
    );
  });

  test('prazo vencido só é apontado enquanto a pendência espera o cliente', async () => {
    const { db, ctxFlex, cadastro } = montar();
    const aberto = await pedirDocumento(db, ctxFlex, cadastro, { prazoEm: '2026-11-20' });
    assert.equal(aberto.ok, true);
    if (!aberto.ok) return;

    const vencida = complementacoesDaCentral(db, cadastro.ctx, T1)[0];
    assert.equal(vencida?.prazoVencido, true);
    assert.equal(vencida?.prazoEm, '20/11/2026');

    responderComplementacao(
      db,
      cadastro.ctx,
      { pendenciaId: aberto.pendenciaId },
      { ator: cadastro.ator, origem: ORIGEM_CENTRAL, agora: T1 },
    );
    assert.equal(complementacoesDaCentral(db, cadastro.ctx, T1)[0]?.prazoVencido, false);
  });

  test('organização sem cadastro vê lista vazia, não erro', () => {
    prepararEmail();
    const db = bancoMigrado();
    const semCadastro = ctxComPapel(db, 'CLIENTE_ADMIN', 'org_vazia');
    assert.deepEqual(complementacoesDaCentral(db, semCadastro, T0), []);
  });
});

describe('isolamento entre empresas', () => {
  test('a empresa A não lê, não responde e não vê pendência da empresa B', async () => {
    prepararEmail();
    const db = bancoMigrado();
    const ctxFlex = ctxComPapel(db, 'COMERCIAL');
    const alfa = cadastroEnviado(db, 'alfa', '11222333000181');
    const beta = cadastroEnviado(db, 'beta', '44555666000181');

    const daBeta = await pedirDocumento(db, ctxFlex, beta);
    assert.equal(daBeta.ok, true);
    if (!daBeta.ok) return;

    // Leitura: a lista da Alfa não traz a pendência da Beta, nem pedindo o
    // lead da Beta pelo id.
    assert.deepEqual(complementacoesDaCentral(db, alfa.ctx, T0), []);
    assert.deepEqual(complementacoesVisiveis(db, alfa.ctx, beta.leadId, T0), []);

    // Escrita: responder com o id da pendência da Beta não encontra nada.
    const r = responderComplementacao(
      db,
      alfa.ctx,
      { pendenciaId: daBeta.pendenciaId, mensagem: 'tentando responder pela outra empresa' },
      { ator: alfa.ator, origem: ORIGEM_CENTRAL, agora: T1 },
    );
    assert.equal(r.ok, false);
    if (!r.ok) assert.equal(r.motivo, 'pendencia_inexistente');

    const intacta = db.one<{ status: string }>('SELECT status FROM lead_pendencias WHERE id = ?', [
      daBeta.pendenciaId,
    ]);
    assert.equal(intacta?.status, 'ABERTA');
  });

  test('a equipe que diz a organização errada não encerra a pendência', async () => {
    prepararEmail();
    const db = bancoMigrado();
    const ctxFlex = ctxComPapel(db, 'COMERCIAL');
    const alfa = cadastroEnviado(db, 'alfa', '11222333000181');
    const beta = cadastroEnviado(db, 'beta', '44555666000181');

    const daBeta = await pedirDocumento(db, ctxFlex, beta);
    assert.equal(daBeta.ok, true);
    if (!daBeta.ok) return;

    const r = resolverComplementacao(
      db,
      ctxFlex,
      { pendenciaId: daBeta.pendenciaId, organizacao: alfa.orgId },
      { ator: atorFlex(ctxFlex), origem: ORIGEM_PAINEL, agora: T1 },
    );
    assert.equal(r.ok, false);
    if (!r.ok) assert.equal(r.motivo, 'pendencia_inexistente');
  });
});

describe('transição de pendência', () => {
  test('reabrir uma respondida é válido; mexer em resolvida não é', async () => {
    const { db, ctxFlex, cadastro } = montar();
    const aberto = await pedirDocumento(db, ctxFlex, cadastro);
    assert.equal(aberto.ok, true);
    if (!aberto.ok) return;

    responderComplementacao(
      db,
      cadastro.ctx,
      { pendenciaId: aberto.pendenciaId },
      { ator: cadastro.ator, origem: ORIGEM_CENTRAL, agora: T1 },
    );
    // Respondida ainda pode ser resolvida pela equipe.
    assert.equal(
      resolverComplementacao(
        db,
        ctxFlex,
        { pendenciaId: aberto.pendenciaId, organizacao: cadastro.orgId },
        { ator: atorFlex(ctxFlex), origem: ORIGEM_PAINEL, agora: T1 },
      ).ok,
      true,
    );

    // E o domínio é quem recusa o passo impossível, mesmo que alguém chame a
    // transição direto.
    assert.throws(
      () => exigirTransicaoPendenciaValida('RESOLVIDA', 'ABERTA'),
      TransicaoPendenciaInvalidaError,
    );
  });
});

// ---------------------------------------------------------------------------

/**
 * Corrida no encerramento e na reabertura (D-212, D-264, tarefa 3.29).
 *
 * `encerrar` e `reabrirComplementacao` liam o status atual **antes** do
 * `db.transacao` e escreviam incondicionalmente: o status lido é o
 * `valor_anterior` do evento e é ele que decide se a escrita vale. A
 * intercalação de `comIntercalacao` reproduz o estado que a corrida produz —
 * a linha mudou entre a leitura e a escrita — e cobra as duas consequências.
 */
describe('corrida no encerramento e na reabertura da pendência', () => {
  test('a trilha da resolução descreve o status que ela de fato substituiu', async () => {
    const { db, ctxFlex, cadastro } = montar();
    const aberto = await pedirDocumento(db, ctxFlex, cadastro);
    assert.equal(aberto.ok, true);
    if (!aberto.ok) return;

    // Enquanto a equipe resolve, o interessado responde: a pendência sai de
    // ABERTA para RESPONDIDA entre a leitura e a escrita.
    const dbComCorrida = comIntercalacao(db, () => {
      responderComplementacao(
        db,
        cadastro.ctx,
        { pendenciaId: aberto.pendenciaId },
        { ator: cadastro.ator, origem: ORIGEM_CENTRAL, agora: T1 },
      );
    });

    const r = resolverComplementacao(
      dbComCorrida,
      ctxFlex,
      { pendenciaId: aberto.pendenciaId, organizacao: cadastro.orgId },
      { ator: atorFlex(ctxFlex), origem: ORIGEM_PAINEL, agora: T1 },
    );
    assert.equal(r.ok, true);

    const evento = db.one<{ valor_anterior: string | null; valor_novo: string | null }>(
      `SELECT valor_anterior, valor_novo FROM audit_log
        WHERE acao = ? AND entidade_id = ? ORDER BY rowid DESC LIMIT 1`,
      [ACAO_COMPLEMENTACAO.resolvida, aberto.pendenciaId],
    );
    assert.equal(
      evento?.valor_anterior,
      'RESPONDIDA',
      'a trilha diz que resolveu uma pendência ABERTA, e a resposta do interessado já tinha entrado',
    );
    assert.equal(evento?.valor_novo, 'RESOLVIDA');
  });

  test('reabrir uma pendência que a corrida resolveu é recusado, não executado', async () => {
    const { db, ctxFlex, cadastro } = montar();
    const aberto = await pedirDocumento(db, ctxFlex, cadastro);
    assert.equal(aberto.ok, true);
    if (!aberto.ok) return;

    responderComplementacao(
      db,
      cadastro.ctx,
      { pendenciaId: aberto.pendenciaId },
      { ator: cadastro.ator, origem: ORIGEM_CENTRAL, agora: T1 },
    );

    // Dois colegas olham a mesma resposta: um resolve, o outro reabre.
    const dbComCorrida = comIntercalacao(db, () => {
      resolverComplementacao(
        db,
        ctxFlex,
        { pendenciaId: aberto.pendenciaId, organizacao: cadastro.orgId },
        { ator: atorFlex(ctxFlex), origem: ORIGEM_PAINEL, agora: T1 },
      );
    });

    const r = reabrirComplementacao(
      dbComCorrida,
      ctxFlex,
      {
        pendenciaId: aberto.pendenciaId,
        organizacao: cadastro.orgId,
        descricao: 'A versão consolidada ainda não veio: o anexo repete a alteração anterior.',
      },
      { ator: atorFlex(ctxFlex), origem: ORIGEM_PAINEL, agora: T1 },
    );

    assert.equal(r.ok, false, 'reabriu uma pendência que já estava RESOLVIDA');
    assert.equal(r.ok === false && r.motivo, 'pendencia_encerrada');
    const linha = db.one<{ status: string; descricao: string }>(
      'SELECT status, descricao FROM lead_pendencias WHERE id = ?',
      [aberto.pendenciaId],
    );
    assert.equal(linha?.status, 'RESOLVIDA');
    assert.match(linha!.descricao, /sem a última alteração/, 'a descrição foi sobrescrita');
  });
});

describe('corrida na resposta do interessado', () => {
  test('responder uma pendência que a equipe acabou de resolver é recusado', async () => {
    const { db, ctxFlex, cadastro } = montar();
    const aberto = await pedirDocumento(db, ctxFlex, cadastro);
    assert.equal(aberto.ok, true);
    if (!aberto.ok) return;

    // A equipe cancela o pedido enquanto o interessado envia a resposta.
    const dbComCorrida = comIntercalacao(db, () => {
      cancelarComplementacao(
        db,
        ctxFlex,
        { pendenciaId: aberto.pendenciaId, organizacao: cadastro.orgId },
        { ator: atorFlex(ctxFlex), origem: ORIGEM_PAINEL, agora: T1 },
      );
    });

    const r = responderComplementacao(
      dbComCorrida,
      cadastro.ctx,
      { pendenciaId: aberto.pendenciaId },
      { ator: cadastro.ator, origem: ORIGEM_CENTRAL, agora: T1 },
    );

    assert.equal(r.ok, false, 'respondeu uma pendência já CANCELADA');
    assert.equal(r.ok === false && r.motivo, 'pendencia_encerrada');
    const linha = db.one<{ status: string; respondida_em: string | null }>(
      'SELECT status, respondida_em FROM lead_pendencias WHERE id = ?',
      [aberto.pendenciaId],
    );
    assert.equal(linha?.status, 'CANCELADA');
    assert.equal(linha?.respondida_em, null);
  });
});

/**
 * Encerrar a pendência e mover o status do lead passaram a ser atômicos
 * (varredura da tarefa 3.30, item que saiu do backlog).
 *
 * A contagem de pendências vivas decide se o lead volta a `EM_ANALISE`, e ela
 * morava depois do `COMMIT` do encerramento. O que um processo só consegue
 * medir não é a corrida entre processos — é a **atomicidade**: com a decisão e
 * a escrita na mesma transação, falha ao mover o status desfaz o encerramento,
 * em vez de deixar a pendência resolvida e o lead parado em
 * `AGUARDANDO_DOCUMENTOS` sem nada pendente, que é o estado que mente ao
 * interessado na Central.
 */
describe('atomicidade entre encerrar a pendência e mover o status do lead', () => {
  test('falha ao mover o status desfaz o encerramento da pendência', async () => {
    const { db, ctxFlex, cadastro } = montar();
    const aberto = await pedirDocumento(db, ctxFlex, cadastro);
    assert.equal(aberto.ok, true);
    if (!aberto.ok) return;

    // `db` com a escrita do status do lead quebrada, e só ela.
    const dbQuebrado = new Proxy(db, {
      get(alvo, chave, receptor) {
        if (chave !== 'run') return Reflect.get(alvo, chave, receptor);
        return (sql: string, ...resto: unknown[]) => {
          if (/UPDATE leads\b[\s\S]*status/.test(sql)) {
            throw new Error('falha simulada ao mover o status do lead');
          }
          return (alvo.run as (s: string, ...r: unknown[]) => unknown)(sql, ...resto);
        };
      },
    }) as Banco;

    assert.throws(
      () =>
        resolverComplementacao(
          dbQuebrado,
          ctxFlex,
          { pendenciaId: aberto.pendenciaId, organizacao: cadastro.orgId },
          { ator: atorFlex(ctxFlex), origem: ORIGEM_PAINEL, agora: T1 },
        ),
      /falha simulada/,
    );

    const linha = db.one<{ status: string; resolvida_em: string | null }>(
      'SELECT status, resolvida_em FROM lead_pendencias WHERE id = ?',
      [aberto.pendenciaId],
    );
    assert.equal(
      linha?.status,
      'ABERTA',
      'a pendência ficou resolvida enquanto o lead continuou aguardando documentos',
    );
    assert.equal(linha?.resolvida_em, null);

    // E a trilha não guardou o encerramento que não aconteceu.
    const eventos = db.query<{ acao: string }>(
      'SELECT acao FROM audit_log WHERE acao = ? AND entidade_id = ?',
      [ACAO_COMPLEMENTACAO.resolvida, aberto.pendenciaId],
    );
    assert.equal(eventos.length, 0, 'trilha de resolução sem resolução no banco');
  });
});
