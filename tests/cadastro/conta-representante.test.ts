/**
 * Conta do representante e abertura do cadastro (seções 4.2 e 4.3, D-047).
 *
 * O que estes testes protegem, em ordem de importância:
 *   1. cadastro **não** cria cliente ativo nem acesso ao produto;
 *   2. ou as cinco gravações entram juntas, ou nenhuma entra;
 *   3. a evidência do consentimento guarda a versão do texto que foi exibido;
 *   4. nada do que é recusado vira enumeração da base de clientes.
 */
import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { bancoMigrado } from '../ajuda/banco.ts';
import type { Banco } from '../../lib/db/driver.ts';
import {
  criarContaRepresentante,
  validarEntradaConta,
  ACAO_CADASTRO,
  DOCUMENTO_DO_CADASTRO,
  CARGOS_REPRESENTANTE,
  eCargoRepresentante,
  type EntradaConta,
} from '../../lib/cadastro/conta-representante.ts';
import { documentoLegal } from '../../lib/dominio/legal.ts';
import { verificarSenha } from '../../lib/auth/password.ts';
import { definirEscritor } from '../../lib/log.ts';
import { criarSessao } from '../../lib/auth/sessao.ts';
import { contextoDaSessao, temPermissao } from '../../lib/tenant/contexto.ts';

definirEscritor(() => {});

const T0 = new Date('2026-11-25T12:00:00.000Z');
const SENHA = 'SenhaBoaDeTeste!2026';
const VERSAO = documentoLegal(DOCUMENTO_DO_CADASTRO).versao;

const ORIGEM = { area: 'PUBLICO' as const, ip: '203.0.113.7', userAgent: 'Mozilla/5.0' };

function entrada(extra: Partial<EntradaConta> = {}): EntradaConta {
  return {
    nome: 'Ana Pereira',
    email: 'ana@alfaleiloes.test',
    telefone: '(41) 99999-8888',
    cargo: 'REPRESENTANTE_LEGAL',
    senha: SENHA,
    razaoSocial: 'Alfa Leilões Ltda',
    cnpj: '11.222.333/0001-81',
    aceitouAviso: true,
    versaoAviso: VERSAO,
    ...extra,
  };
}

function criar(db: Banco, extra: Partial<EntradaConta> = {}) {
  return criarContaRepresentante(db, entrada(extra), { origem: ORIGEM, agora: T0 });
}

describe('validação do primeiro passo', () => {
  test('entrada boa não tem erro, e os valores saem normalizados', () => {
    const { erros, valores } = validarEntradaConta(entrada());
    assert.deepEqual(erros, {});
    assert.equal(valores.email, 'ana@alfaleiloes.test');
    assert.equal(valores.telefone, '41999998888', 'telefone fica só com dígitos');
    assert.equal(valores.cnpj, '11222333000181', 'CNPJ fica só com dígitos');
    assert.equal(valores.cargoTexto, 'Representante legal');
  });

  test('e-mail em caixa alta e com espaço é aceito e normalizado', () => {
    const { erros, valores } = validarEntradaConta(entrada({ email: '  ANA@Alfa.TEST ' }));
    assert.deepEqual(erros, {});
    assert.equal(valores.email, 'ana@alfa.test');
  });

  test('cada campo obrigatório que falta tem mensagem própria', () => {
    const { erros } = validarEntradaConta(
      entrada({
        nome: '',
        email: '',
        telefone: '',
        cargo: '',
        senha: '',
        razaoSocial: '',
        cnpj: '',
        aceitouAviso: false,
      }),
    );
    for (const campo of [
      'nome',
      'email',
      'telefone',
      'cargo',
      'senha',
      'razaoSocial',
      'cnpj',
      'aceitouAviso',
    ]) {
      assert.ok(erros[campo], `falta mensagem para ${campo}`);
    }
  });

  test('nome sem sobrenome, e-mail sem arroba e telefone impossível são recusados', () => {
    assert.ok(validarEntradaConta(entrada({ nome: 'Ana' })).erros.nome);
    assert.ok(validarEntradaConta(entrada({ email: 'ana.alfa.test' })).erros.email);
    assert.ok(validarEntradaConta(entrada({ telefone: '(01) 1234-5678' })).erros.telefone);
  });

  test('CNPJ com dígito verificador errado é recusado pelo servidor', () => {
    const { erros } = validarEntradaConta(entrada({ cnpj: '11.222.333/0001-82' }));
    assert.match(erros.cnpj ?? '', /verificação/i);
  });

  test('senha fraca é recusada com a política que o resto do sistema usa', () => {
    assert.match(validarEntradaConta(entrada({ senha: 'curta' })).erros.senha ?? '', /10/);
    assert.ok(validarEntradaConta(entrada({ senha: '12345678901' })).erros.senha);
  });

  test('cargo "OUTRO" exige a descrição, e a descrição vira o cargo gravado', () => {
    assert.ok(validarEntradaConta(entrada({ cargo: 'OUTRO' })).erros.cargoOutro);
    const { erros, valores } = validarEntradaConta(
      entrada({ cargo: 'OUTRO', cargoOutro: 'Gerente de pátio' }),
    );
    assert.deepEqual(erros, {});
    assert.equal(valores.cargoTexto, 'Gerente de pátio');
  });

  test('cargo inventado não passa', () => {
    assert.ok(validarEntradaConta(entrada({ cargo: 'PRESIDENTE_DO_MUNDO' })).erros.cargo);
    for (const c of CARGOS_REPRESENTANTE) assert.ok(eCargoRepresentante(c));
    assert.equal(eCargoRepresentante('x'), false);
  });

  test('aviso de privacidade: sem a caixa marcada, não segue', () => {
    assert.ok(validarEntradaConta(entrada({ aceitouAviso: false })).erros.aceitouAviso);
  });

  test('versão do aviso diferente da vigente para o cadastro e pede releitura', () => {
    const { erros } = validarEntradaConta(entrada({ versaoAviso: '2020-01-01.1' }));
    assert.match(erros.aceitouAviso ?? '', /atualizado/i);
  });
});

describe('criação da conta', () => {
  test('cria usuário, organização, vínculo, lead e rascunho de uma vez', () => {
    const db = bancoMigrado();
    const r = criar(db);
    assert.equal(r.ok, true);
    if (!r.ok) return;

    const u = db.one<{ escopo: string; email: string; cargo: string; telefone: string; email_confirmado_em: string | null }>(
      'SELECT escopo, email, cargo, telefone, email_confirmado_em FROM users WHERE id = ?',
      [r.userId],
    );
    assert.equal(u?.escopo, 'CLIENTE');
    assert.equal(u?.email, 'ana@alfaleiloes.test');
    assert.equal(u?.telefone, '41999998888');
    assert.equal(u?.email_confirmado_em, null, 'a posse do e-mail ainda não foi provada');

    const org = db.one<{ status: string; cnpj: string }>(
      'SELECT status, cnpj FROM organizations WHERE id = ?',
      [r.organizationId],
    );
    assert.equal(org?.status, 'PROSPECT', 'cadastro não cria cliente ativo');
    assert.equal(org?.cnpj, '11222333000181');

    const lead = db.one<{ status: string; protocolo: string | null; organization_id: string }>(
      'SELECT status, protocolo, organization_id FROM leads WHERE id = ?',
      [r.leadId],
    );
    assert.equal(lead?.status, 'RASCUNHO');
    assert.equal(lead?.protocolo, null, 'protocolo só existe depois do envio');
    assert.equal(lead?.organization_id, r.organizationId);

    const vinculo = db.one<{ role_id: string }>(
      'SELECT role_id FROM memberships WHERE user_id = ? AND organization_id = ?',
      [r.userId, r.organizationId],
    );
    assert.equal(vinculo?.role_id, 'rol_cli_admin');

    const rascunho = db.one<{ etapa_atual: string }>(
      'SELECT etapa_atual FROM cadastro_rascunhos WHERE lead_id = ?',
      [r.leadId],
    );
    assert.equal(rascunho?.etapa_atual, 'empresa');
    db.close();
  });

  test('a senha é guardada como hash verificável, nunca em texto', () => {
    const db = bancoMigrado();
    const r = criar(db);
    assert.equal(r.ok, true);
    if (!r.ok) return;

    const u = db.one<{ senha_hash: string }>('SELECT senha_hash FROM users WHERE id = ?', [
      r.userId,
    ]);
    assert.ok(u);
    assert.notEqual(u?.senha_hash, SENHA);
    assert.doesNotMatch(u?.senha_hash ?? '', new RegExp(SENHA));
    assert.equal(verificarSenha(SENHA, u?.senha_hash ?? '').ok, true);
    assert.equal(verificarSenha('outra senha boa 2026', u?.senha_hash ?? '').ok, false);
    db.close();
  });

  test('a evidência do consentimento guarda versão, hora, IP e agente', () => {
    const db = bancoMigrado();
    const r = criar(db);
    assert.equal(r.ok, true);
    if (!r.ok) return;

    const c = db.one<{
      documento: string;
      versao: string;
      aceito_em: string;
      origem_ip: string;
      origem_user_agent: string;
      origem_area: string;
      lead_id: string;
      user_id: string;
    }>('SELECT * FROM consentimentos WHERE id = ?', [r.consentimentoId]);
    assert.equal(c?.documento, DOCUMENTO_DO_CADASTRO);
    assert.equal(c?.versao, VERSAO);
    assert.equal(c?.aceito_em, T0.toISOString());
    assert.equal(c?.origem_ip, '203.0.113.7');
    assert.equal(c?.origem_user_agent, 'Mozilla/5.0');
    assert.equal(c?.origem_area, 'PUBLICO');
    assert.equal(c?.lead_id, r.leadId);
    assert.equal(c?.user_id, r.userId);
    db.close();
  });

  test('o representante não ganha acesso ao sistema de leilões por se cadastrar', () => {
    const db = bancoMigrado();
    const r = criar(db);
    assert.equal(r.ok, true);
    if (!r.ok) return;

    // O perfil de administrador da empresa carrega a permissão, mas a
    // organização está em PROSPECT: a liberação depende de contrato e
    // provisionamento (pendência registrada no progresso, tarefa 4.14).
    const { sessao } = criarSessao(
      db,
      { userId: r.userId, escopo: 'CLIENTE', organizationId: r.organizationId },
      T0,
    );
    const ctx = contextoDaSessao(db, sessao);
    assert.equal(ctx.papel, 'CLIENTE_ADMIN');
    const status =
      db.one<{ status: string }>('SELECT status FROM organizations WHERE id = ?', [
        r.organizationId,
      ])?.status ?? '';
    assert.equal(
      temPermissao(ctx, 'acesso_produto.usar') && status === 'ATIVO',
      false,
      'permissão sozinha não libera: o status da organização também é condição',
    );
    assert.equal(status, 'PROSPECT');
    db.close();
  });

  test('tudo entra junto: nada é gravado quando a criação falha', () => {
    const db = bancoMigrado();
    const antes = () => ({
      users: db.query('SELECT 1 FROM users').length,
      orgs: db.query('SELECT 1 FROM organizations').length,
      leads: db.query('SELECT 1 FROM leads').length,
      consentimentos: db.query('SELECT 1 FROM consentimentos').length,
    });
    const inicial = antes();

    const r = criar(db, { cnpj: '00000000000000' });
    assert.equal(r.ok, false);
    assert.deepEqual(antes(), inicial, 'entrada inválida não deixa resto no banco');
    db.close();
  });

  test('falha no meio da gravação desfaz as inserções anteriores', () => {
    const db = bancoMigrado();
    // Quebra de propósito a última inserção da transação. Sem transação, o
    // usuário e a organização ficariam no banco sem consentimento — conta
    // criada sem a evidência que a seção 4.2 exige.
    const original = db.run.bind(db);
    const quebrado: typeof db = Object.create(db);
    quebrado.run = ((sql: string, parametros?: unknown) => {
      if (sql.includes('INSERT INTO consentimentos')) throw new Error('disco cheio');
      return original(sql, parametros as never);
    }) as typeof db.run;

    assert.throws(
      () => criarContaRepresentante(quebrado, entrada(), { origem: ORIGEM, agora: T0 }),
      /disco cheio/,
    );
    assert.equal(db.query('SELECT 1 FROM users').length, 0);
    assert.equal(db.query('SELECT 1 FROM organizations').length, 0);
    assert.equal(db.query('SELECT 1 FROM leads').length, 0);
    assert.equal(db.query('SELECT 1 FROM memberships').length, 0);
    db.close();
  });

  test('três eventos de auditoria: conta, lead e consentimento', () => {
    const db = bancoMigrado();
    const r = criar(db);
    assert.equal(r.ok, true);
    if (!r.ok) return;

    const acoes = db
      .query<{ acao: string; organization_id: string | null; origem_ip: string | null }>(
        'SELECT acao, organization_id, origem_ip FROM audit_log ORDER BY acao',
      )
      .map((l) => l);
    const nomes = acoes.map((a) => a.acao).sort();
    assert.deepEqual(nomes, [
      ACAO_CADASTRO.consentimento,
      ACAO_CADASTRO.contaCriada,
      ACAO_CADASTRO.leadAberto,
    ].sort());
    for (const a of acoes) {
      assert.equal(a.organization_id, r.organizationId, 'o evento fica no tenant do dado tocado');
      assert.equal(a.origem_ip, '203.0.113.7');
    }

    const mudanca = db.one<{ valor_anterior: string | null; valor_novo: string }>(
      'SELECT valor_anterior, valor_novo FROM audit_log WHERE acao = ?',
      [ACAO_CADASTRO.leadAberto],
    );
    assert.equal(mudanca?.valor_anterior, null);
    assert.equal(mudanca?.valor_novo, 'RASCUNHO');
    db.close();
  });

  test('nenhum evento de auditoria carrega senha ou hash', () => {
    const db = bancoMigrado();
    const r = criar(db);
    assert.equal(r.ok, true);
    const bruto = JSON.stringify(db.query('SELECT * FROM audit_log'));
    assert.doesNotMatch(bruto, new RegExp(SENHA));
    assert.doesNotMatch(bruto, /senha_hash|scrypt/i);
    db.close();
  });
});

describe('recusa sem enumerar a base de clientes', () => {
  test('e-mail já cadastrado não é confirmado para quem não está autenticado', () => {
    const db = bancoMigrado();
    assert.equal(criar(db).ok, true);

    const r = criar(db, { cnpj: '11.444.777/0001-61', razaoSocial: 'Outra Empresa Ltda' });
    assert.equal(r.ok, false);
    if (r.ok) return;
    assert.doesNotMatch(r.erros.email ?? '', /já (existe|cadastrad)/i);
    assert.match(r.erros.email ?? '', /Esqueci minha senha/);

    // A equipe vê a tentativa na trilha, que é onde essa informação pertence.
    const evento = db.one<{ acao: string }>('SELECT acao FROM audit_log WHERE acao = ?', [
      ACAO_CADASTRO.emailEmUso,
    ]);
    assert.equal(evento?.acao, ACAO_CADASTRO.emailEmUso);
    assert.equal(db.query('SELECT 1 FROM users').length, 1, 'nenhum usuário a mais');
    db.close();
  });

  test('CNPJ já cadastrado manda pedir acesso a quem administra a conta', () => {
    const db = bancoMigrado();
    assert.equal(criar(db).ok, true);

    const r = criar(db, { email: 'bia@alfaleiloes.test' });
    assert.equal(r.ok, false);
    if (r.ok) return;
    assert.match(r.erros.cnpj ?? '', /administra a conta/i);
    assert.equal(db.query('SELECT 1 FROM organizations').length, 1);
    assert.ok(
      db.one('SELECT 1 FROM audit_log WHERE acao = ?', [ACAO_CADASTRO.cnpjEmUso]),
      'a tentativa fica registrada',
    );
    db.close();
  });

  test('CNPJ com máscara diferente é o mesmo CNPJ', () => {
    const db = bancoMigrado();
    assert.equal(criar(db).ok, true);
    const r = criar(db, { email: 'bia@alfaleiloes.test', cnpj: '11222333000181' });
    assert.equal(r.ok, false);
    db.close();
  });

  test('duas empresas diferentes convivem, cada uma no próprio tenant', () => {
    const db = bancoMigrado();
    const a = criar(db);
    const b = criar(db, {
      email: 'bia@betaleiloes.test',
      cnpj: '11.444.777/0001-61',
      razaoSocial: 'Beta Leilões Ltda',
    });
    assert.equal(a.ok, true);
    assert.equal(b.ok, true);
    if (!a.ok || !b.ok) return;
    assert.notEqual(a.organizationId, b.organizationId);

    const leads = db.query<{ organization_id: string }>('SELECT organization_id FROM leads');
    assert.equal(leads.length, 2);
    assert.equal(new Set(leads.map((l) => l.organization_id)).size, 2);
    db.close();
  });
});
