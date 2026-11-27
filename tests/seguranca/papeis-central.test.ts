/**
 * Matriz de papéis sobre o cadastro da Central (tarefa 4.0, seções 6.6 e 8).
 *
 * Gêmea de `papeis-painel.test.ts`, do outro lado da porta. A varredura da 4.0
 * (D-250, D-252) achou o cadastro inteiro — razão social, CNPJ, representante
 * legal com CPF, contatos, respostas do questionário e rascunho — lido e
 * **escrito** sem ninguém conferir permissão: o filtro de empresa estava lá (é
 * do repositório), mas `cadastro.ler` e `cadastro.editar` existiam no catálogo
 * sem nada que os exigisse. Em números: todo papel de cliente lê o cadastro, e
 * só `CLIENTE_ADMIN` o edita — ou seja, financeiro, técnico, consulta e
 * representante legal salvavam o formulário da empresa como administradores.
 *
 * O que este arquivo afirma, papel por papel, com os papéis semeados pela
 * migração e não com permissão de laboratório:
 *
 *  1. **leitura**: quem tem `cadastro.ler` lê; quem está autenticado sem ela é
 *     recusado por permissão, e não por "deu algum erro" — `recusouPorPermissao`
 *     só aceita `PermissaoNegadaError` e `EscopoIncorretoError`;
 *  2. **escrita**: só quem tem `cadastro.editar` salva, guarda rascunho,
 *     descarta rascunho, responde questionário e envia o cadastro. Os demais
 *     recebem a recusa `sem_permissao`, que é resposta de produto (tem texto na
 *     tela), não exceção;
 *  3. **a visão interna das pendências não atravessa a porta**:
 *     `pendenciasDoLead` carrega `nota_interna`, recado entre colegas da Flex,
 *     e recusa sessão de cliente por escopo.
 */
import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { bancoMigrado } from '../ajuda/banco.ts';
import { ctxComPapel } from '../ajuda/cenario.ts';
import type { Banco } from '../../lib/db/driver.ts';
import { criarSessao } from '../../lib/auth/sessao.ts';
import { contextoDaSessao, type Contexto } from '../../lib/tenant/contexto.ts';
import { EscopoIncorretoError, PermissaoNegadaError } from '../../lib/auth/rbac.ts';
import { criarContaRepresentante } from '../../lib/cadastro/conta-representante.ts';
import { documentoLegal } from '../../lib/dominio/legal.ts';
import { definirEscritor } from '../../lib/log.ts';
import {
  cadastroAberto,
  cadastroMaisRecente,
  contatosDoCadastro,
} from '../../lib/cadastro/dados-empresa.ts';
import { lerRascunho, salvarRascunho, descartarRascunho } from '../../lib/cadastro/rascunho.ts';
import { respostasDoCadastro, salvarQuestionario } from '../../lib/cadastro/questionario.ts';
import { enviarCadastro } from '../../lib/cadastro/envio.ts';
import { pendenciasDoLead } from '../../lib/cadastro/complementacao.ts';
import { documentosDaOrganizacao, versoesDoDocumento } from '../../lib/documentos/upload.ts';
import { acessosDoDocumento } from '../../lib/documentos/acesso.ts';

definirEscritor(() => {});

const T0 = new Date('2026-11-25T12:00:00.000Z');
const ORIGEM = { area: 'CENTRAL' as const, ip: '203.0.113.7', userAgent: 'Mozilla/5.0' };

/**
 * Papéis de cliente semeados pela migração, e o que cada um pode no cadastro.
 *
 * Os cinco leem: `cadastro.ler` está em todos (001_base.sql). Quem não lê é
 * papel com a permissão revogada, e isso tem teste próprio mais abaixo — pôr
 * um `le: false` aqui seria linha que nunca roda.
 */
const PAPEIS = [
  { chave: 'CLIENTE_ADMIN', edita: true },
  { chave: 'CLIENTE_FINANCEIRO', edita: false },
  { chave: 'CLIENTE_TECNICO', edita: false },
  { chave: 'CLIENTE_CONSULTA', edita: false },
  { chave: 'CLIENTE_REPRESENTANTE_LEGAL', edita: false },
] as const;

type Cenario = {
  db: Banco;
  ctxAdmin: Contexto;
  leadId: string;
  orgId: string;
};

/** Cadastro aberto de verdade, pelo passo 1, e a sessão do representante. */
function cenario(): Cenario {
  const db = bancoMigrado();
  const criacao = criarContaRepresentante(
    db,
    {
      nome: 'Ana Pereira',
      email: 'ana@alfaleiloes.test',
      telefone: '(41) 99999-8888',
      cargo: 'REPRESENTANTE_LEGAL',
      senha: 'SenhaBoaDeTeste!2026',
      razaoSocial: 'Alfa Leilões Ltda',
      cnpj: '11.222.333/0001-81',
      aceitouAviso: true,
      versaoAviso: documentoLegal('AVISO_CADASTRO').versao,
    },
    { origem: { area: 'PUBLICO' }, agora: T0 },
  );
  assert.equal(criacao.ok, true);
  if (!criacao.ok) throw new Error('cenário inválido');
  const { sessao } = criarSessao(
    db,
    { userId: criacao.userId, escopo: 'CLIENTE', organizationId: criacao.organizationId },
    T0,
  );
  return {
    db,
    ctxAdmin: contextoDaSessao(db, sessao),
    leadId: criacao.leadId,
    orgId: criacao.organizationId,
  };
}

/** Recusa que conta: permissão ou escopo. Erro de regra de negócio não vale. */
function recusouPorPermissao(acao: () => unknown): boolean {
  try {
    acao();
    return false;
  } catch (erro) {
    return erro instanceof PermissaoNegadaError || erro instanceof EscopoIncorretoError;
  }
}

/** Sessão recriada depois de mexer no papel: a mesma pessoa, outra permissão. */
function sessaoDe(c: Cenario, userId: string): Contexto {
  const { sessao } = criarSessao(
    c.db,
    { userId, escopo: 'CLIENTE', organizationId: c.orgId },
    T0,
  );
  return contextoDaSessao(c.db, sessao);
}

function revogar(c: Cenario, chavePapel: string, chavePermissao: string): void {
  c.db.run(
    `DELETE FROM role_permissions
      WHERE role_id = (SELECT id FROM roles WHERE chave = ?)
        AND permission_id = (SELECT id FROM permissions WHERE chave = ?)`,
    [chavePapel, chavePermissao],
  );
}

function contextoDeEscrita(ctx: Contexto) {
  return {
    ator: { tipo: 'USUARIO' as const, userId: ctx.userId, email: 'papel@alfaleiloes.test' },
    origem: ORIGEM,
    agora: T0,
  };
}

describe('leitura do cadastro por papel', () => {
  for (const papel of PAPEIS) {
    test(`${papel.chave} lê o cadastro da própria empresa`, () => {
      const c = cenario();
      const ctx = ctxComPapel(c.db, papel.chave, c.orgId);
      const leituras: Array<[string, () => unknown]> = [
        ['cadastroAberto', () => cadastroAberto(c.db, ctx)],
        ['cadastroMaisRecente', () => cadastroMaisRecente(c.db, ctx)],
        ['contatosDoCadastro', () => contatosDoCadastro(c.db, ctx, c.leadId)],
        ['respostasDoCadastro', () => respostasDoCadastro(c.db, ctx, c.leadId)],
        ['lerRascunho', () => lerRascunho(c.db, ctx, c.leadId)],
      ];
      for (const [nome, ler] of leituras) {
        // `doesNotThrow` e não "não recusou": leitura que estoura por outro
        // motivo passaria num teste escrito pela negativa.
        assert.doesNotThrow(ler, `${papel.chave} em ${nome}: a leitura não respondeu`);
      }
      c.db.close();
    });
  }

  test('sem cadastro.ler, nenhuma leitura do cadastro responde', () => {
    const c = cenario();
    const ctx = ctxComPapel(c.db, 'CLIENTE_CONSULTA', c.orgId);
    revogar(c, 'CLIENTE_CONSULTA', 'cadastro.ler');
    const semLeitura = sessaoDe(c, ctx.userId);
    assert.ok(recusouPorPermissao(() => cadastroAberto(c.db, semLeitura)));
    assert.ok(recusouPorPermissao(() => cadastroMaisRecente(c.db, semLeitura)));
    assert.ok(recusouPorPermissao(() => contatosDoCadastro(c.db, semLeitura, c.leadId)));
    assert.ok(recusouPorPermissao(() => respostasDoCadastro(c.db, semLeitura, c.leadId)));
    assert.ok(recusouPorPermissao(() => lerRascunho(c.db, semLeitura, c.leadId)));
    c.db.close();
  });

  test('sem documento.ler, nenhuma leitura de dossiê responde', () => {
    const c = cenario();
    const ctx = ctxComPapel(c.db, 'CLIENTE_CONSULTA', c.orgId);
    revogar(c, 'CLIENTE_CONSULTA', 'documento.ler');
    const semDocumento = sessaoDe(c, ctx.userId);
    assert.ok(recusouPorPermissao(() => documentosDaOrganizacao(c.db, semDocumento)));
    assert.ok(recusouPorPermissao(() => versoesDoDocumento(c.db, semDocumento, 'doc_qualquer')));
    assert.ok(recusouPorPermissao(() => acessosDoDocumento(c.db, semDocumento, 'doc_qualquer')));
    c.db.close();
  });

  test('a visão interna das pendências também exige leitura do cadastro', () => {
    // Na Central esta leitura é interna: ela conta o que ainda falta quando o
    // interessado responde um pedido. Quem lê o cadastro a alcança; quem não
    // lê, não — e `nota_interna` nunca chega à tela do interessado, porque a
    // visão pública é outro tipo (`complementacoesVisiveis`).
    const c = cenario();
    assert.doesNotThrow(() => pendenciasDoLead(c.db, c.ctxAdmin, c.leadId));
    const ctx = ctxComPapel(c.db, 'CLIENTE_CONSULTA', c.orgId);
    revogar(c, 'CLIENTE_CONSULTA', 'cadastro.ler');
    const semLeitura = sessaoDe(c, ctx.userId);
    assert.ok(recusouPorPermissao(() => pendenciasDoLead(c.db, semLeitura, c.leadId)));
    c.db.close();
  });
});

describe('escrita no cadastro por papel', () => {
  for (const papel of PAPEIS.filter((p) => !p.edita)) {
    test(`${papel.chave} recebe sem_permissao em toda escrita do cadastro`, async () => {
      const c = cenario();
      const ctx = ctxComPapel(c.db, papel.chave, c.orgId);
      const contexto = contextoDeEscrita(ctx);

      const rascunho = salvarRascunho(
        c.db,
        ctx,
        { etapa: 'empresa', campos: { razaoSocial: 'Outra Razão' } },
        contexto,
      );
      assert.equal(rascunho.ok, false);
      if (!rascunho.ok) assert.equal(rascunho.motivo, 'sem_permissao');

      const descarte = descartarRascunho(c.db, ctx, { etapa: 'empresa' }, contexto);
      assert.equal(descarte.ok, false);
      if (!descarte.ok) assert.equal(descarte.motivo, 'sem_permissao');

      const questionario = salvarQuestionario(
        c.db,
        ctx,
        { modelo_operacao: { opcao: 'JUDICIAL' } },
        contexto,
      );
      assert.equal(questionario.ok, false);
      if (!questionario.ok) assert.equal(questionario.motivo, 'sem_permissao');

      const envio = await enviarCadastro(c.db, ctx, contexto);
      assert.equal(envio.ok, false);
      if (!envio.ok) assert.equal(envio.motivo, 'sem_permissao');

      // E o cadastro continua como estava: recusa não escreve.
      const lead = cadastroAberto(c.db, c.ctxAdmin);
      assert.equal(lead?.status, 'RASCUNHO');
      assert.equal(lead?.razao_social, 'Alfa Leilões Ltda');
      c.db.close();
    });
  }

  test('CLIENTE_ADMIN continua salvando o rascunho do cadastro', () => {
    const c = cenario();
    const guardado = salvarRascunho(
      c.db,
      c.ctxAdmin,
      { etapa: 'empresa', campos: { razaoSocial: 'Alfa Leilões Ltda' } },
      contextoDeEscrita(c.ctxAdmin),
    );
    assert.equal(guardado.ok, true);
    c.db.close();
  });
});
