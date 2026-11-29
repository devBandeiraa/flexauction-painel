/**
 * Cartão principal e alternativo (tarefa 5.5, seções 5.5 e 8).
 *
 * O que este arquivo afirma:
 *
 *  1. **só o token e os últimos dígitos são persistidos**: a linha gravada é
 *     varrida coluna por coluna, e nenhuma delas guarda PAN ou CVV — nem pelo
 *     serviço, nem por SQL direto (o `CHECK` do banco recusa);
 *  2. **a plataforma recusa o que parece cartão**: PAN no token ou no apelido
 *     volta como recusa com frase, antes de qualquer chamada ao fornecedor;
 *  3. **sem gateway contratado nada é cadastrado**, e a tela sabe disso;
 *  4. **dois papéis, dois cartões**: o primeiro cobra sempre, o segundo é
 *     alternativo, há um só principal e o terceiro é recusado;
 *  5. **remover não deixa a cobrança sem meio**: tirar o principal promove o
 *     alternativo, e o último cartão de uma assinatura ativa não sai;
 *  6. **auditoria na mesma transação**, com autor, data, origem, valor anterior
 *     e valor novo — e sem o token, que é credencial e não dado de trilha;
 *  7. **isolamento entre empresas**: cartão de Beta não é lido nem alterado
 *     pelo contexto de Alfa, nem com o id na mão;
 *  8. **guarda própria em cada função** (D-250, D-252): escopo errado recusado,
 *     perfil sem `pagamento.gerenciar` não grava, sem `financeiro.ler` não lê.
 */
import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { cenarioDuasEmpresas, ctxComPapel, T0, type Cenario } from '../ajuda/cenario.ts';
import { comContratoVigente } from '../ajuda/contrato-ativo.ts';
import { bancoComTrilhaQuebrada, TrilhaQuebradaError } from '../ajuda/trilha.ts';
import { eventosDaEntidade } from '../ajuda/auditoria-bruta.ts';
import { criarArmazenamentoLocal } from '../../lib/integracoes/armazenamento/index.ts';
import { EscopoIncorretoError, PermissaoNegadaError } from '../../lib/auth/rbac.ts';
import { definirEscritor } from '../../lib/log.ts';
import {
  criarPortaPagamentoDev,
  type PortaPagamentoDev,
} from '../../lib/integracoes/pagamento/index.ts';
import {
  ACAO_CARTAO,
  definirCartaoPrincipal,
  LIMITE_CARTOES,
  meusCartoes,
  registrarCartao,
  removerCartao,
  validarCartao,
} from '../../lib/financeiro/cartoes.ts';
import {
  criarAssinaturaDoContrato,
  mudarStatusDaAssinatura,
} from '../../lib/financeiro/assinaturas.ts';
import type { Banco } from '../../lib/db/driver.ts';
import type { Contexto } from '../../lib/tenant/contexto.ts';

definirEscritor(() => {});

const armazenamento = criarArmazenamentoLocal({
  raiz: mkdtempSync(join(tmpdir(), 'flex-cartao-')),
});

const ATOR = {
  tipo: 'USUARIO' as const,
  userId: 'usr_a',
  nome: 'Ana (Alfa)',
  email: 'ana@alfa.test',
};
const ORIGEM = { area: 'CENTRAL' as const, ip: '203.0.113.9', userAgent: 'teste' };
const ESCRITA = { ator: ATOR, origem: ORIGEM, agora: new Date(T0.getTime() + 60_000) };

/** O gateway de faz-de-conta, ligado: é o que a tarefa 5.5 exercita. */
function gatewayLigado(): PortaPagamentoDev {
  return criarPortaPagamentoDev({ ativa: true, agora: () => T0.toISOString() });
}

/** Papel que administra o meio de pagamento: o financeiro do cliente. */
function ctxFinanceiro(db: Banco, org = 'org_a', sufixo?: string): Contexto {
  return ctxComPapel(db, 'CLIENTE_FINANCEIRO', org, sufixo ? { sufixo } : undefined);
}

async function comUmCartao(
  c: Cenario,
  porta: PortaPagamentoDev,
  ctx: Contexto,
  entrada: { tokenDeCheckout: string; apelido?: string; principal?: boolean } = {
    tokenDeCheckout: 'chk_um',
  },
) {
  return registrarCartao(
    c.db,
    ctx,
    {
      tokenDeCheckout: entrada.tokenDeCheckout,
      apelido: entrada.apelido ?? '',
      principal: entrada.principal ?? false,
    },
    ESCRITA,
    porta,
  );
}

/** Toda coluna da linha gravada, para a varredura por PAN. */
function linhaCrua(db: Banco, orgId: string): Record<string, unknown>[] {
  return db.query<Record<string, unknown>>(
    'SELECT * FROM payment_method_tokens WHERE organization_id = ?',
    [orgId],
  );
}

describe('só o token e os últimos dígitos são persistidos', () => {
  test('a linha gravada não tem nenhuma coluna com cara de cartão', async () => {
    const c = cenarioDuasEmpresas();
    const porta = gatewayLigado();
    const ctx = ctxFinanceiro(c.db);

    const r = await comUmCartao(c, porta, ctx, {
      tokenDeCheckout: 'chk_de_checkout_do_gateway',
      apelido: 'Cartão corporativo',
      principal: true,
    });
    assert.equal(r.ok, true);

    const linhas = linhaCrua(c.db, 'org_a');
    assert.equal(linhas.length, 1);
    const linha = linhas[0]!;

    // Nenhuma coluna existe para PAN ou CVV, e nenhum valor parece um.
    const colunas = Object.keys(linha);
    for (const proibida of ['numero', 'pan', 'cvv', 'cvc', 'codigo_seguranca', 'titular']) {
      assert.equal(
        colunas.some((nome) => nome.includes(proibida)),
        false,
        `a tabela não deveria ter coluna "${proibida}"`,
      );
    }
    // A varredura normaliza **todo** não-dígito antes de contar: limitar a
    // espaço, hífen e ponto deixava passar `4111/1111/1111/1111` (achado da
    // revisão). O `id` e o `token` têm letras, que quebram a sequência.
    for (const [nome, valor] of Object.entries(linha)) {
      if (typeof valor !== 'string') continue;
      for (const trecho of valor.split(/[0-9A-Za-z]*[A-Za-z][0-9A-Za-z]*/)) {
        assert.ok(
          trecho.replace(/\D/g, '').length < 13,
          `a coluna "${nome}" guardou algo com a forma de um número de cartão`,
        );
      }
    }

    // O que sobrou é exatamente o que a seção 5.5 permite exibir.
    assert.equal(linha.ultimos_digitos, (r as { ultimosDigitos: string }).ultimosDigitos);
    assert.equal(String(linha.ultimos_digitos).length, 4);
    assert.equal(linha.bandeira, 'DEV');
    assert.ok(String(linha.token).startsWith('tok_dev_'));
    assert.equal(linha.principal, 1);
  });

  test('o número do cartão nunca chega ao gateway: o PAN é recusado antes', async () => {
    const c = cenarioDuasEmpresas();
    const porta = gatewayLigado();
    const ctx = ctxFinanceiro(c.db);

    const noToken = await comUmCartao(c, porta, ctx, {
      tokenDeCheckout: '4111 1111 1111 1111',
    });
    assert.deepEqual(noToken, {
      ok: false,
      motivo: 'dado_sensivel',
      erros: { token_checkout: 'Este campo não aceita número de cartão.' },
    });

    const noApelido = await comUmCartao(c, porta, ctx, {
      tokenDeCheckout: 'chk_ok',
      apelido: '5555666677778888',
    });
    assert.equal(noApelido.ok, false);
    assert.equal((noApelido as { motivo: string }).motivo, 'dado_sensivel');

    // Nada foi tokenizado e nada foi gravado.
    assert.equal(porta.cartoes().length, 0);
    assert.equal(linhaCrua(c.db, 'org_a').length, 0);
  });

  test('PAN separado por qualquer caractere também é recusado', async () => {
    const c = cenarioDuasEmpresas();
    const porta = gatewayLigado();
    const ctx = ctxFinanceiro(c.db);

    // Nem a varredura da porta (espaço e hífen) nem o `CHECK` do banco (espaço,
    // hífen e ponto) pegavam estes: o PAN ia para o gateway, para o banco e
    // para a trilha. Achado da revisão desta tarefa.
    for (const pan of [
      '4111/1111/1111/1111',
      '4111_1111_1111_1111',
      '4111:1111:1111:1111',
      '4111.1111.1111.1111',
      '4111|1111|1111|1111',
    ]) {
      const r = await comUmCartao(c, porta, ctx, { tokenDeCheckout: 'chk_ok', apelido: pan });
      assert.deepEqual(
        r,
        {
          ok: false,
          motivo: 'dado_sensivel',
          erros: { apelido: 'Este campo não aceita número de cartão.' },
        },
        pan,
      );
      const noToken = await comUmCartao(c, porta, ctx, { tokenDeCheckout: pan });
      assert.equal((noToken as { motivo: string }).motivo, 'dado_sensivel', pan);
    }

    // Nada chegou ao gateway e nada foi gravado.
    assert.equal(porta.cartoes().length, 0);
    assert.equal(linhaCrua(c.db, 'org_a').length, 0);
  });

  test('apelido com cara de CVV é recusado com frase própria', () => {
    const { erros } = validarCartao({ tokenDeCheckout: 'chk', apelido: '123', principal: false });
    assert.match(erros.apelido ?? '', /código de segurança/i);
  });

  test('o banco recusa PAN em campo de texto, mesmo por SQL direto', () => {
    const c = cenarioDuasEmpresas();
    const agora = T0.toISOString();
    assert.throws(() =>
      c.db.run(
        `INSERT INTO payment_method_tokens
           (id, organization_id, token, ultimos_digitos, criado_em, atualizado_em)
         VALUES ('pmt_x', 'org_a', '4111111111111111', '1111', ?, ?)`,
        [agora, agora],
      ),
    );
    assert.throws(() =>
      c.db.run(
        `INSERT INTO payment_method_tokens
           (id, organization_id, token, ultimos_digitos, apelido, criado_em, atualizado_em)
         VALUES ('pmt_y', 'org_a', 'tok_ok', '1111', '4111 1111 1111 1111', ?, ?)`,
        [agora, agora],
      ),
    );
  });

  test('a trilha registra o cartão sem o token', async () => {
    const c = cenarioDuasEmpresas();
    const ctx = ctxFinanceiro(c.db);
    const r = await comUmCartao(c, gatewayLigado(), ctx, { tokenDeCheckout: 'chk_trilha' });
    assert.equal(r.ok, true);

    const id = linhaCrua(c.db, 'org_a')[0]!.id as string;
    const token = linhaCrua(c.db, 'org_a')[0]!.token as string;
    const eventos = eventosDaEntidade(c.db, 'payment_method_tokens', id);
    assert.equal(eventos.length, 1);
    const evento = eventos[0]!;
    assert.equal(evento.acao, ACAO_CARTAO.registrado);
    assert.equal(evento.organization_id, 'org_a');
    assert.equal(evento.ator_email, 'ana@alfa.test');
    assert.equal(evento.origem_area, 'CENTRAL');
    assert.equal(evento.origem_ip, '203.0.113.9');
    assert.equal(evento.ocorrido_em, ESCRITA.agora.toISOString());
    assert.equal(evento.valor_anterior, null);
    assert.ok(String(evento.valor_novo).includes('ultimos_digitos'));
    assert.equal(String(evento.valor_novo).includes(token), false);
  });
});

describe('sem gateway contratado nada é cadastrado', () => {
  test('a porta desligada recusa o cadastro com frase honesta', async () => {
    const c = cenarioDuasEmpresas();
    const desligada = criarPortaPagamentoDev();
    const r = await comUmCartao(c, desligada, ctxFinanceiro(c.db), {
      tokenDeCheckout: 'chk_sem_gateway',
    });
    assert.deepEqual(r, { ok: false, motivo: 'gateway_inativo' });
    assert.equal(linhaCrua(c.db, 'org_a').length, 0);
  });

  test('a leitura diz à tela que não há gateway, e não esconde o que existe', async () => {
    const c = cenarioDuasEmpresas();
    const ctx = ctxFinanceiro(c.db);
    await comUmCartao(c, gatewayLigado(), ctx, { tokenDeCheckout: 'chk_visivel' });

    const desligada = criarPortaPagamentoDev();
    const visao = meusCartoes(c.db, ctx, { porta: desligada, agora: T0 });
    assert.equal(visao.gatewayAtivo, false);
    assert.equal(visao.gatewaySimulado, true);
    assert.equal(visao.cartoes.length, 1);
    assert.equal(visao.podeGerenciar, true);
  });

  test('empresa sem CNPJ no cadastro não cadastra cartão', async () => {
    const c = cenarioDuasEmpresas();
    c.db.run('UPDATE organizations SET cnpj = NULL WHERE id = ?', ['org_a']);
    const r = await comUmCartao(c, gatewayLigado(), ctxFinanceiro(c.db), {
      tokenDeCheckout: 'chk_sem_cnpj',
    });
    assert.deepEqual(r, { ok: false, motivo: 'cadastro_incompleto' });
  });
});

describe('dois papéis, dois cartões', () => {
  test('o primeiro cartão cobra, mesmo sem a pessoa pedir', async () => {
    const c = cenarioDuasEmpresas();
    const ctx = ctxFinanceiro(c.db);
    const r = await comUmCartao(c, gatewayLigado(), ctx, {
      tokenDeCheckout: 'chk_primeiro',
      principal: false,
    });
    assert.equal(r.ok, true);
    assert.equal((r as { principal: boolean }).principal, true);
  });

  test('o segundo entra como alternativo e pode assumir a cobrança', async () => {
    const c = cenarioDuasEmpresas();
    const porta = gatewayLigado();
    const ctx = ctxFinanceiro(c.db);

    await comUmCartao(c, porta, ctx, { tokenDeCheckout: 'chk_a', apelido: 'Primeiro' });
    const segundo = await comUmCartao(c, porta, ctx, {
      tokenDeCheckout: 'chk_b',
      apelido: 'Segundo',
      principal: false,
    });
    assert.equal((segundo as { principal: boolean }).principal, false);

    let visao = meusCartoes(c.db, ctx, { porta, agora: T0 });
    assert.equal(visao.cartoes.length, 2);
    // O principal vem primeiro, sempre: é ele que cobra.
    assert.equal(visao.cartoes[0]!.principal, true);
    assert.equal(visao.cartoes[0]!.apelido, 'Primeiro');
    assert.equal(visao.vagas, 0);

    const alternativo = visao.cartoes[1]!;
    const troca = definirCartaoPrincipal(c.db, ctx, alternativo.id, ESCRITA);
    assert.equal(troca.ok, true);

    visao = meusCartoes(c.db, ctx, { porta, agora: T0 });
    assert.equal(visao.cartoes[0]!.apelido, 'Segundo');
    assert.equal(visao.cartoes.filter((x) => x.principal).length, 1);
  });

  test('um principal por empresa, garantido pelo banco', async () => {
    const c = cenarioDuasEmpresas();
    const porta = gatewayLigado();
    const ctx = ctxFinanceiro(c.db);
    await comUmCartao(c, porta, ctx, { tokenDeCheckout: 'chk_a' });
    await comUmCartao(c, porta, ctx, { tokenDeCheckout: 'chk_b', principal: true });

    const principais = c.db.query<{ n: number }>(
      'SELECT COUNT(*) AS n FROM payment_method_tokens WHERE organization_id = ? AND principal = 1',
      ['org_a'],
    );
    assert.equal(principais[0]!.n, 1);

    // E a tentativa de pôr dois à mão é recusada pelo índice único parcial.
    const ids = c.db.query<{ id: string }>(
      'SELECT id FROM payment_method_tokens WHERE organization_id = ? AND principal = 0',
      ['org_a'],
    );
    assert.throws(() =>
      c.db.run('UPDATE payment_method_tokens SET principal = 1 WHERE id = ?', [ids[0]!.id]),
    );
  });

  test('o terceiro cartão é recusado, com a frase que diz o que fazer', async () => {
    const c = cenarioDuasEmpresas();
    const porta = gatewayLigado();
    const ctx = ctxFinanceiro(c.db);
    await comUmCartao(c, porta, ctx, { tokenDeCheckout: 'chk_a' });
    await comUmCartao(c, porta, ctx, { tokenDeCheckout: 'chk_b' });
    const terceiro = await comUmCartao(c, porta, ctx, { tokenDeCheckout: 'chk_c' });
    assert.deepEqual(terceiro, { ok: false, motivo: 'limite' });
    assert.equal(LIMITE_CARTOES, 2);
  });

  test('o mesmo cartão não entra duas vezes', async () => {
    const c = cenarioDuasEmpresas();
    const porta = gatewayLigado();
    const ctx = ctxFinanceiro(c.db);
    await comUmCartao(c, porta, ctx, { tokenDeCheckout: 'chk_igual' });
    const repetido = await comUmCartao(c, porta, ctx, { tokenDeCheckout: 'chk_igual' });
    assert.deepEqual(repetido, { ok: false, motivo: 'repetido' });
    assert.equal(linhaCrua(c.db, 'org_a').length, 1);
  });

  test('cartão removido não volta a valer: o checkout tem de ser refeito', async () => {
    const c = cenarioDuasEmpresas();
    const porta = gatewayLigado();
    const ctx = ctxFinanceiro(c.db);
    await comUmCartao(c, porta, ctx, { tokenDeCheckout: 'chk_volta' });
    const id = linhaCrua(c.db, 'org_a')[0]!.id as string;
    assert.equal(removerCartao(c.db, ctx, id, ESCRITA).ok, true);

    // O mesmo checkout devolve o mesmo token, e token removido está queimado.
    const devolta = await comUmCartao(c, porta, ctx, { tokenDeCheckout: 'chk_volta' });
    assert.deepEqual(devolta, { ok: false, motivo: 'removido_antes' });
    assert.equal(linhaCrua(c.db, 'org_a')[0]!.status, 'REMOVIDO');

    // E o gatilho do banco diz a mesma coisa, para quem tentar por SQL.
    assert.throws(() =>
      c.db.run("UPDATE payment_method_tokens SET status = 'ATIVO' WHERE id = ?", [id]),
    );

    // Passando pelo checkout outra vez, o cartão entra como cadastro novo.
    const outra = await comUmCartao(c, porta, ctx, { tokenDeCheckout: 'chk_volta_2' });
    assert.equal(outra.ok, true);
    assert.equal(linhaCrua(c.db, 'org_a').length, 2);
  });

  test('token com forma de PAN não é gravado nem que o gateway insista', async () => {
    const c = cenarioDuasEmpresas();
    const ctx = ctxFinanceiro(c.db);
    const porta = gatewayLigado();
    // Adaptador fora do contrato: devolve um identificador puramente numérico.
    const foraDoContrato = {
      ...porta,
      tokenizarCartao: async () => ({
        token: '4111111111111111',
        bandeira: 'XPTO',
        ultimosDigitos: '1111',
      }),
    };

    const r = await registrarCartao(
      c.db,
      ctx,
      { tokenDeCheckout: 'chk_contrato', apelido: '', principal: true },
      ESCRITA,
      foraDoContrato,
    );
    assert.equal(r.ok, false);
    assert.equal((r as { motivo: string }).motivo, 'gateway_falhou');
    assert.equal(linhaCrua(c.db, 'org_a').length, 0);
  });

  test('nenhum identificador do adaptador dev tem treze dígitos seguidos', async () => {
    const c = cenarioDuasEmpresas();
    const porta = gatewayLigado();
    const ctx = ctxFinanceiro(c.db);
    // Trezentas empresas: as versões anteriores do adaptador caíam num token
    // ou num id de cliente com cara de PAN por azar (hexadecimal cai em treze
    // dígitos seguidos uma vez a cada poucas dezenas), e o cadastro falhava sem
    // motivo em 3% das vezes. Este laço é a rede contra a volta disso.
    const panzudo = /\d(?:[ -]?\d){12,}/;
    for (let i = 0; i < 300; i += 1) {
      const cliente = await porta.criarCliente({
        organizacaoId: `org_${i}`,
        razaoSocial: `Empresa ${i}`,
        cnpj: '11111111000191',
        emailCobranca: 'f@e.test',
      });
      assert.equal(panzudo.test(cliente.clienteId), false, cliente.clienteId);
      const cartao = await porta.tokenizarCartao({
        organizacaoId: `org_${i}`,
        clienteId: cliente.clienteId,
        tokenDeCheckout: `chk_${i}`,
        principal: true,
      });
      assert.equal(panzudo.test(cartao.token), false, cartao.token);
    }
    assert.equal(ctx.escopo, 'CLIENTE');
    assert.equal(linhaCrua(c.db, 'org_a').length, 0);
  });

  test('o cliente no gateway é um só por empresa', async () => {
    const c = cenarioDuasEmpresas();
    const porta = gatewayLigado();
    const ctx = ctxFinanceiro(c.db);
    await comUmCartao(c, porta, ctx, { tokenDeCheckout: 'chk_a' });
    await comUmCartao(c, porta, ctx, { tokenDeCheckout: 'chk_b' });
    assert.equal(porta.clientes().length, 1);
  });

  test('a validade devolvida pelo gateway vira aviso antes de a cobrança falhar', async () => {
    const c = cenarioDuasEmpresas();
    const ctx = ctxFinanceiro(c.db);
    await comUmCartao(c, gatewayLigado(), ctx, { tokenDeCheckout: 'chk_val' });
    const id = linhaCrua(c.db, 'org_a')[0]!.id as string;

    c.db.run(
      'UPDATE payment_method_tokens SET validade_mes = 1, validade_ano = 2027 WHERE id = ?',
      [id],
    );
    const porta = gatewayLigado();
    const emDezembro = meusCartoes(c.db, ctx, {
      porta,
      agora: new Date('2026-12-10T00:00:00.000Z'),
    });
    assert.equal(emDezembro.cartoes[0]!.validade, '01/2027');
    assert.equal(emDezembro.cartoes[0]!.aVencer, true);
    assert.equal(emDezembro.cartoes[0]!.vencido, false);

    const depois = meusCartoes(c.db, ctx, {
      porta,
      agora: new Date('2027-03-01T00:00:00.000Z'),
    });
    assert.equal(depois.cartoes[0]!.vencido, true);
  });
});

describe('remover não deixa a cobrança sem meio', () => {
  test('tirar o principal promove o alternativo na mesma transação', async () => {
    const c = cenarioDuasEmpresas();
    const porta = gatewayLigado();
    const ctx = ctxFinanceiro(c.db);
    await comUmCartao(c, porta, ctx, { tokenDeCheckout: 'chk_a', apelido: 'Velho' });
    await comUmCartao(c, porta, ctx, { tokenDeCheckout: 'chk_b', apelido: 'Novo' });

    const antes = meusCartoes(c.db, ctx, { porta, agora: T0 });
    const principalId = antes.cartoes[0]!.id;
    assert.equal(removerCartao(c.db, ctx, principalId, ESCRITA).ok, true);

    const depois = meusCartoes(c.db, ctx, { porta, agora: T0 });
    assert.equal(depois.cartoes.length, 1);
    assert.equal(depois.cartoes[0]!.principal, true);
    assert.equal(depois.cartoes[0]!.apelido, 'Novo');

    // A promoção também vai para a trilha: a cobrança mudou de cartão.
    const eventos = eventosDaEntidade(c.db, 'payment_method_tokens', depois.cartoes[0]!.id);
    assert.ok(eventos.some((e) => e.acao === ACAO_CARTAO.principalTrocado));
  });

  test('o último cartão de uma assinatura ativa não sai', async () => {
    const c = cenarioDuasEmpresas();
    const { contratoId } = await comContratoVigente(c, armazenamento);
    const passo = {
      ator: { tipo: 'USUARIO' as const, userId: 'usr_f', nome: 'Caio', email: 'caio@flex.test' },
      origem: { area: 'PAINEL' as const, ip: '203.0.113.7', userAgent: 'teste' },
      agora: new Date(T0.getTime() + 60 * 60_000),
    };
    const criada = criarAssinaturaDoContrato(
      c.db,
      c.ctxFlex,
      { contratoId, organizacao: 'org_a' },
      passo,
    );
    assert.equal(criada.ok, true);
    const assinaturaId = (criada as { assinaturaId: string }).assinaturaId;
    const ativada = mudarStatusDaAssinatura(
      c.db,
      c.ctxFlex,
      { assinaturaId, para: 'ATIVA', organizacao: 'org_a' },
      passo,
    );
    assert.equal(ativada.ok, true);

    const porta = gatewayLigado();
    const ctx = ctxFinanceiro(c.db);
    await comUmCartao(c, porta, ctx, { tokenDeCheckout: 'chk_unico' });
    const id = linhaCrua(c.db, 'org_a')[0]!.id as string;

    assert.deepEqual(removerCartao(c.db, ctx, id, ESCRITA), {
      ok: false,
      motivo: 'ultimo_cartao',
    });
    assert.equal(linhaCrua(c.db, 'org_a')[0]!.status, 'ATIVO');

    // Com o substituto cadastrado, a remoção passa.
    await comUmCartao(c, porta, ctx, { tokenDeCheckout: 'chk_substituto' });
    assert.equal(removerCartao(c.db, ctx, id, ESCRITA).ok, true);
  });

  test('sem cobrança viva, o último cartão sai', async () => {
    const c = cenarioDuasEmpresas();
    const ctx = ctxFinanceiro(c.db);
    await comUmCartao(c, gatewayLigado(), ctx, { tokenDeCheckout: 'chk_so' });
    const id = linhaCrua(c.db, 'org_a')[0]!.id as string;
    assert.equal(removerCartao(c.db, ctx, id, ESCRITA).ok, true);
    const linha = linhaCrua(c.db, 'org_a')[0]!;
    assert.equal(linha.status, 'REMOVIDO');
    assert.equal(linha.principal, 0);
    assert.ok(linha.removido_em);
  });

  test('cartão removido não volta a ser principal nem a ser removido de novo', async () => {
    const c = cenarioDuasEmpresas();
    const ctx = ctxFinanceiro(c.db);
    await comUmCartao(c, gatewayLigado(), ctx, { tokenDeCheckout: 'chk_x' });
    const id = linhaCrua(c.db, 'org_a')[0]!.id as string;
    removerCartao(c.db, ctx, id, ESCRITA);

    assert.deepEqual(removerCartao(c.db, ctx, id, ESCRITA), { ok: false, motivo: 'sem_cartao' });
    assert.deepEqual(definirCartaoPrincipal(c.db, ctx, id, ESCRITA), {
      ok: false,
      motivo: 'sem_cartao',
    });
  });

  test('cartão vencido não vira o que cobra, nem com o pedido na mão', async () => {
    const c = cenarioDuasEmpresas();
    const porta = gatewayLigado();
    const ctx = ctxFinanceiro(c.db);
    await comUmCartao(c, porta, ctx, { tokenDeCheckout: 'chk_a', apelido: 'Vivo' });
    await comUmCartao(c, porta, ctx, { tokenDeCheckout: 'chk_b', apelido: 'Morto' });

    const visao = meusCartoes(c.db, ctx, { porta, agora: T0 });
    const alternativo = visao.cartoes[1]!;
    c.db.run(
      'UPDATE payment_method_tokens SET validade_mes = 1, validade_ano = 2020 WHERE id = ?',
      [alternativo.id],
    );

    // A regra não pode morar só no `disabled` do botão: com a página aberta
    // desde antes do vencimento, o clique promoveria o cartão morto.
    assert.deepEqual(definirCartaoPrincipal(c.db, ctx, alternativo.id, ESCRITA), {
      ok: false,
      motivo: 'cartao_vencido',
    });
    const depois = meusCartoes(c.db, ctx, { porta, agora: T0 });
    assert.equal(depois.cartoes[0]!.id, visao.cartoes[0]!.id);
  });

  test('promover o cartão que já cobra é recusado, sem mexer em nada', async () => {
    const c = cenarioDuasEmpresas();
    const ctx = ctxFinanceiro(c.db);
    await comUmCartao(c, gatewayLigado(), ctx, { tokenDeCheckout: 'chk_p' });
    const id = linhaCrua(c.db, 'org_a')[0]!.id as string;
    assert.deepEqual(definirCartaoPrincipal(c.db, ctx, id, ESCRITA), {
      ok: false,
      motivo: 'ja_principal',
    });
  });
});

describe('auditoria na mesma transação', () => {
  test('o cadastro que assume a cobrança registra de qual cartão ela saiu', async () => {
    const c = cenarioDuasEmpresas();
    const porta = gatewayLigado();
    const ctx = ctxFinanceiro(c.db);
    await comUmCartao(c, porta, ctx, { tokenDeCheckout: 'chk_a', apelido: 'Primeiro' });
    const primeiro = linhaCrua(c.db, 'org_a')[0]!;
    const segundo = await comUmCartao(c, porta, ctx, {
      tokenDeCheckout: 'chk_b',
      apelido: 'Segundo',
      principal: true,
    });
    assert.equal(segundo.ok, true);

    // De qual cartão sai a próxima fatura é a alteração mais sensível ao
    // dinheiro desta tela, e ela ficava fora da trilha quando a troca vinha
    // junto do cadastro (achado da revisão desta tarefa).
    const trocas = c.db.query<{ valor_anterior: string; valor_novo: string }>(
      "SELECT valor_anterior, valor_novo FROM audit_log WHERE acao = ? AND organization_id = 'org_a'",
      [ACAO_CARTAO.principalTrocado],
    );
    assert.equal(trocas.length, 1);
    assert.ok(trocas[0]!.valor_anterior.includes(primeiro.ultimos_digitos as string));
    assert.ok(
      trocas[0]!.valor_novo.includes((segundo as { ultimosDigitos: string }).ultimosDigitos),
    );
  });

  test('o cadastro que não assume a cobrança não inventa troca nenhuma', async () => {
    const c = cenarioDuasEmpresas();
    const porta = gatewayLigado();
    const ctx = ctxFinanceiro(c.db);
    await comUmCartao(c, porta, ctx, { tokenDeCheckout: 'chk_a' });
    await comUmCartao(c, porta, ctx, { tokenDeCheckout: 'chk_b', principal: false });
    const trocas = c.db.query<{ n: number }>(
      "SELECT COUNT(*) AS n FROM audit_log WHERE acao = ? AND organization_id = 'org_a'",
      [ACAO_CARTAO.principalTrocado],
    );
    assert.equal(trocas[0]!.n, 0);
  });

  test('trilha quebrada desfaz a troca de principal', async () => {
    const c = cenarioDuasEmpresas();
    const porta = gatewayLigado();
    const ctx = ctxFinanceiro(c.db);
    await comUmCartao(c, porta, ctx, { tokenDeCheckout: 'chk_a' });
    await comUmCartao(c, porta, ctx, { tokenDeCheckout: 'chk_b' });

    const visao = meusCartoes(c.db, ctx, { porta, agora: T0 });
    const alternativoId = visao.cartoes[1]!.id;
    const principalAntes = visao.cartoes[0]!.id;

    const quebrado = bancoComTrilhaQuebrada(c.db);
    assert.throws(
      () => definirCartaoPrincipal(quebrado, ctx, alternativoId, ESCRITA),
      TrilhaQuebradaError,
    );

    const depois = meusCartoes(c.db, ctx, { porta, agora: T0 });
    assert.equal(depois.cartoes[0]!.id, principalAntes);
    assert.equal(depois.cartoes.filter((x) => x.principal).length, 1);
  });

  test('trilha quebrada desfaz a remoção', async () => {
    const c = cenarioDuasEmpresas();
    const ctx = ctxFinanceiro(c.db);
    await comUmCartao(c, gatewayLigado(), ctx, { tokenDeCheckout: 'chk_a' });
    const id = linhaCrua(c.db, 'org_a')[0]!.id as string;

    const quebrado = bancoComTrilhaQuebrada(c.db);
    assert.throws(() => removerCartao(quebrado, ctx, id, ESCRITA), TrilhaQuebradaError);
    assert.equal(linhaCrua(c.db, 'org_a')[0]!.status, 'ATIVO');
  });
});

describe('isolamento entre empresas', () => {
  test('o cartão de Beta não é lido por Alfa', async () => {
    const c = cenarioDuasEmpresas();
    const porta = gatewayLigado();
    const ctxA = ctxFinanceiro(c.db, 'org_a');
    const ctxB = ctxFinanceiro(c.db, 'org_b', 'beta');

    await comUmCartao(c, porta, ctxA, { tokenDeCheckout: 'chk_alfa', apelido: 'Da Alfa' });
    await comUmCartao(c, porta, ctxB, { tokenDeCheckout: 'chk_beta', apelido: 'Da Beta' });

    const daAlfa = meusCartoes(c.db, ctxA, { porta, agora: T0 });
    assert.equal(daAlfa.cartoes.length, 1);
    assert.equal(daAlfa.cartoes[0]!.apelido, 'Da Alfa');

    const daBeta = meusCartoes(c.db, ctxB, { porta, agora: T0 });
    assert.equal(daBeta.cartoes.length, 1);
    assert.equal(daBeta.cartoes[0]!.apelido, 'Da Beta');
  });

  test('o id do cartão de Beta na mão de Alfa não encontra nada', async () => {
    const c = cenarioDuasEmpresas();
    const porta = gatewayLigado();
    const ctxA = ctxFinanceiro(c.db, 'org_a');
    const ctxB = ctxFinanceiro(c.db, 'org_b', 'beta');

    await comUmCartao(c, porta, ctxA, { tokenDeCheckout: 'chk_alfa' });
    await comUmCartao(c, porta, ctxB, { tokenDeCheckout: 'chk_beta' });
    const idDeBeta = linhaCrua(c.db, 'org_b')[0]!.id as string;

    assert.deepEqual(definirCartaoPrincipal(c.db, ctxA, idDeBeta, ESCRITA), {
      ok: false,
      motivo: 'sem_cartao',
    });
    assert.deepEqual(removerCartao(c.db, ctxA, idDeBeta, ESCRITA), {
      ok: false,
      motivo: 'sem_cartao',
    });
    // E o cartão de Beta continua intacto.
    assert.equal(linhaCrua(c.db, 'org_b')[0]!.status, 'ATIVO');
    assert.equal(linhaCrua(c.db, 'org_b')[0]!.principal, 1);
  });

  test('o mesmo cartão em duas empresas é duas linhas, uma em cada', async () => {
    const c = cenarioDuasEmpresas();
    const porta = gatewayLigado();
    const ctxA = ctxFinanceiro(c.db, 'org_a');
    const ctxB = ctxFinanceiro(c.db, 'org_b', 'beta');
    // Tokens de checkout iguais dão tokens diferentes: a tokenização do dev
    // é por empresa, como a de qualquer gateway sério.
    await comUmCartao(c, porta, ctxA, { tokenDeCheckout: 'chk_mesmo' });
    await comUmCartao(c, porta, ctxB, { tokenDeCheckout: 'chk_mesmo' });
    assert.equal(linhaCrua(c.db, 'org_a').length, 1);
    assert.equal(linhaCrua(c.db, 'org_b').length, 1);
    assert.notEqual(linhaCrua(c.db, 'org_a')[0]!.token, linhaCrua(c.db, 'org_b')[0]!.token);
  });
});

describe('guarda própria em cada função', () => {
  test('a Flex não administra cartão pela Central', async () => {
    const c = cenarioDuasEmpresas();
    const porta = gatewayLigado();
    await assert.rejects(
      () => comUmCartao(c, porta, c.ctxFlex, { tokenDeCheckout: 'chk' }),
      EscopoIncorretoError,
    );
    assert.throws(
      () => definirCartaoPrincipal(c.db, c.ctxFlex, 'pmt_x', ESCRITA),
      EscopoIncorretoError,
    );
    assert.throws(() => removerCartao(c.db, c.ctxFlex, 'pmt_x', ESCRITA), EscopoIncorretoError);
    assert.throws(() => meusCartoes(c.db, c.ctxFlex, { porta }), EscopoIncorretoError);
  });

  test('perfil sem pagamento.gerenciar não cadastra, não troca e não remove', async () => {
    const c = cenarioDuasEmpresas();
    const porta = gatewayLigado();
    const financeiro = ctxFinanceiro(c.db);
    await comUmCartao(c, porta, financeiro, { tokenDeCheckout: 'chk_a' });
    const id = linhaCrua(c.db, 'org_a')[0]!.id as string;

    for (const papel of ['CLIENTE_ADMIN', 'CLIENTE_TECNICO', 'CLIENTE_CONSULTA'] as const) {
      const ctx = ctxComPapel(c.db, papel);
      const cadastro = await comUmCartao(c, porta, ctx, { tokenDeCheckout: 'chk_outro' });
      assert.deepEqual(cadastro, { ok: false, motivo: 'sem_permissao' }, papel);
      assert.deepEqual(
        definirCartaoPrincipal(c.db, ctx, id, ESCRITA),
        { ok: false, motivo: 'sem_permissao' },
        papel,
      );
      assert.deepEqual(
        removerCartao(c.db, ctx, id, ESCRITA),
        { ok: false, motivo: 'sem_permissao' },
        papel,
      );
    }
  });

  test('o administrador da conta lê o cartão e vê que não o administra', async () => {
    const c = cenarioDuasEmpresas();
    const porta = gatewayLigado();
    await comUmCartao(c, porta, ctxFinanceiro(c.db), { tokenDeCheckout: 'chk_a' });

    const visao = meusCartoes(c.db, ctxComPapel(c.db, 'CLIENTE_ADMIN'), { porta, agora: T0 });
    assert.equal(visao.cartoes.length, 1);
    assert.equal(visao.podeGerenciar, false);
  });

  test('perfil sem financeiro.ler não lê o meio de pagamento', () => {
    const c = cenarioDuasEmpresas();
    const porta = gatewayLigado();
    assert.throws(
      () => meusCartoes(c.db, ctxComPapel(c.db, 'CLIENTE_TECNICO'), { porta }),
      PermissaoNegadaError,
    );
  });
});
