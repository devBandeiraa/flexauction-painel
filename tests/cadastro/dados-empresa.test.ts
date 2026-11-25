/**
 * Dados da empresa, segundo passo do cadastro (seção 4.3, tarefa 2.7).
 *
 * O que estes testes protegem:
 *   1. a validação é do servidor e cobre toda a tabela da seção 4.3;
 *   2. o tenant vem da sessão: usuário da org B não altera o cadastro da org A;
 *   3. cadastro enviado não é editado por este caminho;
 *   4. a trilha guarda valor anterior e novo, sem repetir o CPF;
 *   5. contato financeiro e técnico entram, mudam e saem sem perder histórico.
 */
import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { bancoMigrado } from '../ajuda/banco.ts';
import type { Banco } from '../../lib/db/driver.ts';
import { criarSessao } from '../../lib/auth/sessao.ts';
import { contextoDaSessao, type Contexto } from '../../lib/tenant/contexto.ts';
import { criarContaRepresentante } from '../../lib/cadastro/conta-representante.ts';
import { documentoLegal } from '../../lib/dominio/legal.ts';
import { definirEscritor } from '../../lib/log.ts';
import {
  ACAO_EMPRESA,
  cadastroAberto,
  contatosDoCadastro,
  empresaCompleta,
  normalizarSite,
  salvarDadosEmpresa,
  validarDadosEmpresa,
  type EntradaEmpresa,
} from '../../lib/cadastro/dados-empresa.ts';

definirEscritor(() => {});

const T0 = new Date('2026-11-25T12:00:00.000Z');
const T1 = new Date('2026-11-25T13:00:00.000Z');
const ORIGEM = { area: 'CENTRAL' as const, ip: '203.0.113.7', userAgent: 'Mozilla/5.0' };
/** O ator da trilha é o usuário de verdade: `audit_log` tem chave estrangeira. */
function ator(userId: string) {
  return { tipo: 'USUARIO' as const, userId, email: 'ana@alfaleiloes.test' };
}

function entrada(extra: Partial<EntradaEmpresa> = {}): EntradaEmpresa {
  return {
    razaoSocial: 'Alfa Leilões Ltda',
    nomeFantasia: 'Alfa Leilões',
    inscricaoEstadual: '1234567890',
    inscricaoMunicipal: '',
    cep: '80010-010',
    logradouro: 'Rua XV de Novembro',
    numero: '1200',
    complemento: 'Sala 42',
    bairro: 'Centro',
    cidade: 'Curitiba',
    uf: 'pr',
    site: 'alfaleiloes.com.br',
    emailGeral: 'Contato@AlfaLeiloes.test',
    telefoneGeral: '(41) 3333-4444',
    representanteNome: 'Ana Pereira',
    representanteCpf: '529.982.247-25',
    representanteCargo: 'Sócia administradora',
    representantePoderes: 'Poderes isolados conforme cláusula 8 do contrato social.',
    financeiroNome: 'Rui Financeiro',
    financeiroEmail: 'financeiro@alfaleiloes.test',
    financeiroTelefone: '(41) 3333-5555',
    ...extra,
  };
}

/** Cadastro aberto de verdade: conta do passo 1 e sessão de cliente. */
function cenario(): {
  db: Banco;
  ctx: Contexto;
  leadId: string;
  orgId: string;
  ATOR: { tipo: 'USUARIO'; userId: string; email: string };
} {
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

  const sessao = criarSessao(
    db,
    { userId: criacao.userId, escopo: 'CLIENTE', organizationId: criacao.organizationId },
    T0,
  );
  return {
    db,
    ctx: contextoDaSessao(db, sessao.sessao),
    leadId: criacao.leadId,
    orgId: criacao.organizationId,
    ATOR: ator(criacao.userId),
  };
}

describe('validação dos dados da empresa', () => {
  test('entrada boa não tem erro e sai normalizada', () => {
    const { erros, valores, contatos } = validarDadosEmpresa(entrada());
    assert.deepEqual(erros, {});
    assert.equal(valores.cep, '80010010');
    assert.equal(valores.uf, 'PR');
    assert.equal(valores.email_geral, 'contato@alfaleiloes.test');
    assert.equal(valores.telefone_geral, '4133334444');
    assert.equal(valores.representante_cpf, '52998224725');
    assert.equal(valores.site, 'https://alfaleiloes.com.br');
    // Campo opcional vazio vira NULL, não string vazia: o banco diferencia
    // "não informado" de "informado em branco", e consulta por NULL é a que
    // acha cadastro incompleto.
    assert.equal(valores.inscricao_municipal, null);
    assert.equal(contatos.length, 1);
    assert.deepEqual(contatos[0], {
      tipo: 'FINANCEIRO',
      nome: 'Rui Financeiro',
      email: 'financeiro@alfaleiloes.test',
      telefone: '4133335555',
    });
  });

  test('cada campo obrigatório da seção 4.3 tem mensagem própria', () => {
    const { erros } = validarDadosEmpresa({
      razaoSocial: '',
      cep: '',
      logradouro: '',
      numero: '',
      bairro: '',
      cidade: '',
      uf: '',
      emailGeral: '',
      telefoneGeral: '',
      representanteNome: '',
      representanteCargo: '',
    });
    for (const campo of [
      'razaoSocial',
      'cep',
      'logradouro',
      'numero',
      'bairro',
      'cidade',
      'uf',
      'emailGeral',
      'telefoneGeral',
      'representanteNome',
      'representanteCargo',
    ]) {
      assert.ok(erros[campo], `faltou mensagem para ${campo}`);
    }
    // Opcionais vazios não viram erro.
    assert.equal(erros.nomeFantasia, undefined);
    assert.equal(erros.representanteCpf, undefined);
    assert.equal(erros.site, undefined);
  });

  test('formato errado é recusado campo por campo', () => {
    const { erros } = validarDadosEmpresa(
      entrada({
        cep: '123',
        uf: 'XX',
        emailGeral: 'contato arroba empresa',
        telefoneGeral: '1234',
        representanteCpf: '111.111.111-11',
        representanteNome: 'Ana',
        site: 'nao é um site',
      }),
    );
    assert.match(erros.cep ?? '', /oito dígitos/);
    assert.match(erros.uf ?? '', /UF/);
    assert.ok(erros.emailGeral);
    assert.ok(erros.telefoneGeral);
    assert.ok(erros.representanteCpf);
    assert.match(erros.representanteNome ?? '', /nome completo/);
    assert.ok(erros.site);
  });

  test('texto longo demais é recusado em vez de ser cortado no banco', () => {
    const { erros } = validarDadosEmpresa(
      entrada({ razaoSocial: 'A'.repeat(201), representantePoderes: 'P'.repeat(601) }),
    );
    assert.match(erros.razaoSocial ?? '', /até 200/);
    assert.match(erros.representantePoderes ?? '', /até 600/);
  });

  test('site só aceita http e https', () => {
    assert.equal(normalizarSite('flexauction.com.br'), 'https://flexauction.com.br');
    assert.equal(normalizarSite('http://flexauction.com.br/leiloes'), 'http://flexauction.com.br/leiloes');
    // O campo vai aparecer como link na ficha do cliente: esquema de script ali
    // seria XSS entregue pelo próprio interessado.
    assert.equal(normalizarSite('javascript:alert(1)'), null);
    assert.equal(normalizarSite('data:text/html,<script>'), null);
    assert.equal(normalizarSite('https://usuario:senha@site.com.br'), null);
    assert.equal(normalizarSite('   '), null);
  });

  test('contato parcial pede o que falta, e um canal basta', () => {
    const semNome = validarDadosEmpresa(
      entrada({ financeiroNome: '', financeiroEmail: 'a@b.test' }),
    );
    assert.ok(semNome.erros.financeiroNome);

    const semCanal = validarDadosEmpresa(
      entrada({ financeiroEmail: '', financeiroTelefone: '' }),
    );
    assert.match(semCanal.erros.financeiroEmail ?? '', /e-mail ou telefone/);

    const soTelefone = validarDadosEmpresa(
      entrada({ financeiroEmail: '', financeiroTelefone: '(41) 3333-5555' }),
    );
    assert.deepEqual(soTelefone.erros, {});
    assert.equal(soTelefone.contatos[0]?.email, null);
  });

  test('nenhum contato informado é cadastro válido, não erro', () => {
    const { erros, contatos } = validarDadosEmpresa(
      entrada({ financeiroNome: '', financeiroEmail: '', financeiroTelefone: '' }),
    );
    assert.deepEqual(erros, {});
    assert.equal(contatos.length, 0);
  });
});

describe('gravação dos dados da empresa', () => {
  test('salva o lead, a organização e o contato, numa só passada', () => {
    const { db, ctx, leadId, orgId, ATOR } = cenario();
    const r = salvarDadosEmpresa(db, ctx, entrada(), { ator: ATOR, origem: ORIGEM, agora: T1 });
    assert.equal(r.ok, true);

    const lead = db.one<Record<string, string | null>>('SELECT * FROM leads WHERE id = ?', [leadId]);
    assert.equal(lead?.cidade, 'Curitiba');
    assert.equal(lead?.uf, 'PR');
    assert.equal(lead?.cep, '80010010');
    assert.equal(lead?.representante_cargo, 'Sócia administradora');
    assert.equal(lead?.status, 'RASCUNHO', 'salvar dado não envia o cadastro');
    assert.equal(lead?.protocolo, null);

    const org = db.one<{ nome_fantasia: string | null; status: string }>(
      'SELECT nome_fantasia, status FROM organizations WHERE id = ?',
      [orgId],
    );
    assert.equal(org?.nome_fantasia, 'Alfa Leilões');
    // A regra que não se negocia: cadastro não é contratação.
    assert.equal(org?.status, 'PROSPECT');

    const contatos = contatosDoCadastro(db, ctx, leadId);
    assert.equal(contatos.FINANCEIRO?.nome, 'Rui Financeiro');
    assert.equal(contatos.TECNICO, undefined);
  });

  test('salvar de novo atualiza, troca contato e remove o que foi esvaziado', () => {
    const { db, ctx, leadId, ATOR } = cenario();
    salvarDadosEmpresa(db, ctx, entrada(), { ator: ATOR, origem: ORIGEM, agora: T0 });

    const r = salvarDadosEmpresa(
      db,
      ctx,
      entrada({
        cidade: 'São José dos Pinhais',
        financeiroNome: '',
        financeiroEmail: '',
        financeiroTelefone: '',
        tecnicoNome: 'Tina Técnica',
        tecnicoEmail: 'ti@alfaleiloes.test',
      }),
      { ator: ATOR, origem: ORIGEM, agora: T1 },
    );
    assert.equal(r.ok, true);
    if (r.ok) assert.deepEqual(r.camposAlterados, ['cidade']);

    const contatos = contatosDoCadastro(db, ctx, leadId);
    assert.equal(contatos.FINANCEIRO, undefined, 'contato esvaziado sai do cadastro');
    assert.equal(contatos.TECNICO?.nome, 'Tina Técnica');

    // Exclusão lógica: a linha continua lá para a trilha e para o histórico.
    const removido = db.one<{ excluido_em: string | null }>(
      "SELECT excluido_em FROM lead_contatos WHERE lead_id = ? AND tipo = 'FINANCEIRO'",
      [leadId],
    );
    assert.equal(removido?.excluido_em, T1.toISOString());
  });

  test('entrada inválida não grava nada', () => {
    const { db, ctx, leadId, ATOR } = cenario();
    const r = salvarDadosEmpresa(db, ctx, entrada({ cep: '1' }), {
      ator: ATOR,
      origem: ORIGEM,
      agora: T1,
    });
    assert.equal(r.ok, false);
    if (!r.ok) {
      assert.equal(r.motivo, 'dados_invalidos');
      assert.ok(r.erros?.cep);
    }
    const lead = db.one<{ cidade: string | null }>('SELECT cidade FROM leads WHERE id = ?', [leadId]);
    assert.equal(lead?.cidade, null);
  });

  test('cadastro já enviado é recusado e a tentativa fica na trilha', () => {
    const { db, ctx, leadId, ATOR } = cenario();
    db.run(
      "UPDATE leads SET status = 'ENVIADO', enviado_em = ?, protocolo = 'FX-2026-0001' WHERE id = ?",
      [T0.toISOString(), leadId],
    );

    const r = salvarDadosEmpresa(db, ctx, entrada(), { ator: ATOR, origem: ORIGEM, agora: T1 });
    assert.equal(r.ok, false);
    if (!r.ok) assert.equal(r.motivo, 'cadastro_enviado');

    const evento = db.one<{ acao: string }>(
      'SELECT acao FROM audit_log WHERE acao = ? AND entidade_id = ?',
      [ACAO_EMPRESA.recusado, leadId],
    );
    assert.ok(evento, 'a recusa precisa aparecer na auditoria');
  });

  test('organização sem cadastro aberto é recusada sem erro de campo', () => {
    const { db, ctx, leadId, ATOR } = cenario();
    db.run("UPDATE leads SET status = 'ARQUIVADO', enviado_em = ?, protocolo = 'FX-X' WHERE id = ?", [
      T0.toISOString(),
      leadId,
    ]);
    const r = salvarDadosEmpresa(db, ctx, entrada(), { ator: ATOR, origem: ORIGEM, agora: T1 });
    assert.equal(r.ok, false);
    if (!r.ok) assert.equal(r.motivo, 'sem_cadastro');
  });
});

describe('trilha de auditoria', () => {
  test('uma linha por campo alterado, com valor anterior e novo', () => {
    const { db, ctx, leadId, ATOR } = cenario();
    salvarDadosEmpresa(db, ctx, entrada(), { ator: ATOR, origem: ORIGEM, agora: T0 });
    salvarDadosEmpresa(db, ctx, entrada({ cidade: 'Pinhais' }), {
      ator: ATOR,
      origem: ORIGEM,
      agora: T1,
    });

    const linhas = db.query<{ campo: string; valor_anterior: string; valor_novo: string }>(
      'SELECT campo, valor_anterior, valor_novo FROM audit_log WHERE acao = ? AND ocorrido_em = ?',
      [ACAO_EMPRESA.salvo, T1.toISOString()],
    );
    assert.equal(linhas.length, 1, 'campo igual não gera linha');
    assert.equal(linhas[0]?.campo, 'cidade');
    assert.match(linhas[0]?.valor_anterior ?? '', /Curitiba/);
    assert.match(linhas[0]?.valor_novo ?? '', /Pinhais/);
    void leadId;
  });

  test('o CPF do representante não é repetido na trilha', () => {
    const { db, ctx, ATOR } = cenario();
    salvarDadosEmpresa(db, ctx, entrada(), { ator: ATOR, origem: ORIGEM, agora: T1 });

    const trilha = JSON.stringify(db.query('SELECT * FROM audit_log', []));
    assert.equal(trilha.includes('52998224725'), false, 'CPF em claro na auditoria');
    assert.equal(trilha.includes('529.982.247-25'), false);
    const linha = db.one<{ valor_novo: string }>(
      'SELECT valor_novo FROM audit_log WHERE campo = ?',
      ['representante_cpf'],
    );
    assert.match(linha?.valor_novo ?? '', /informado/);
  });
});

describe('isolamento entre empresas', () => {
  test('usuário da empresa B não altera o cadastro da empresa A', () => {
    const { db, ctx: ctxA, leadId: leadA, ATOR } = cenario();

    // Segunda empresa, com conta e sessão próprias.
    const criacaoB = criarContaRepresentante(
      db,
      {
        nome: 'Bia Souza',
        email: 'bia@betaleiloes.test',
        telefone: '(41) 98888-7777',
        cargo: 'DIRETOR',
        senha: 'OutraSenhaBoa!2026',
        razaoSocial: 'Beta Leilões Ltda',
        cnpj: '45.723.174/0001-10',
        aceitouAviso: true,
        versaoAviso: documentoLegal('AVISO_CADASTRO').versao,
      },
      { origem: { area: 'PUBLICO' }, agora: T0 },
    );
    assert.equal(criacaoB.ok, true);
    if (!criacaoB.ok) throw new Error('cenário inválido');
    const sessaoB = criarSessao(
      db,
      { userId: criacaoB.userId, escopo: 'CLIENTE', organizationId: criacaoB.organizationId },
      T0,
    );
    const ctxB = contextoDaSessao(db, sessaoB.sessao);

    salvarDadosEmpresa(db, ctxA, entrada(), { ator: ATOR, origem: ORIGEM, agora: T0 });
    salvarDadosEmpresa(
      db,
      ctxB,
      entrada({ razaoSocial: 'Beta Leilões Ltda', cidade: 'Londrina' }),
      { ator: ator(criacaoB.userId), origem: ORIGEM, agora: T1 },
    );

    // Cada escrita caiu no próprio lead: nada de B tocou A.
    const a = db.one<{ cidade: string }>('SELECT cidade FROM leads WHERE id = ?', [leadA]);
    const b = db.one<{ cidade: string }>('SELECT cidade FROM leads WHERE id = ?', [criacaoB.leadId]);
    assert.equal(a?.cidade, 'Curitiba');
    assert.equal(b?.cidade, 'Londrina');

    // E a leitura também: o cadastro aberto de B nunca é o lead de A, mesmo
    // sendo o primeiro da tabela.
    assert.equal(cadastroAberto(db, ctxB)?.id, criacaoB.leadId);
    assert.equal(cadastroAberto(db, ctxA)?.id, leadA);
    assert.equal(Object.keys(contatosDoCadastro(db, ctxB, leadA)).length, 0);
  });
});

describe('completude do passo', () => {
  test('rascunho recém-aberto não está completo; depois de salvar, está', () => {
    const { db, ctx, ATOR } = cenario();
    assert.equal(empresaCompleta(cadastroAberto(db, ctx)), false);
    salvarDadosEmpresa(db, ctx, entrada(), { ator: ATOR, origem: ORIGEM, agora: T1 });
    assert.equal(empresaCompleta(cadastroAberto(db, ctx)), true);
  });

  test('sem cadastro, não está completo', () => {
    assert.equal(empresaCompleta(null), false);
  });
});
