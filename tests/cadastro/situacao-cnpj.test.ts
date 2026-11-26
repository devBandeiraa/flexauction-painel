/**
 * Consulta da situação cadastral do CNPJ (tarefa 3.18, seções 4.3 e 9).
 *
 * O que estes testes cobram:
 *
 *  1. **o caminho existe.** A porta é chamada com o CNPJ **gravado no lead**,
 *     normalizado, e o resultado é persistido com a data da consulta. Era isso
 *     que faltava: a porta existia e ninguém a chamava (D-091);
 *  2. **o adaptador `dev` não finge.** Ele devolve `NAO_CONSULTADA` e
 *     `consultaReal: false`, e nada é gravado por cima de uma situação que já
 *     se sabia. Data de consulta só aparece quando alguém consultou de verdade;
 *  3. **nunca é barreira.** Porta que levanta exceção vira `INDISPONIVEL`, e o
 *     cadastro segue;
 *  4. **trilha.** A mudança registra autor, campo, valor anterior e novo, com
 *     ator `SISTEMA` — ninguém pediu esta consulta;
 *  5. **tenant.** A gravação passa pelo repositório com a organização
 *     explícita: organização errada não alcança o lead.
 */
import { test, describe, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { bancoMigrado } from '../ajuda/banco.ts';
import { T0 } from '../ajuda/cenario.ts';
import type { Banco } from '../../lib/db/driver.ts';
import { definirEscritor } from '../../lib/log.ts';
import { SemOrganizacaoError } from '../../lib/tenant/contexto.ts';
import { criarContaRepresentante } from '../../lib/cadastro/conta-representante.ts';
import { documentoLegal } from '../../lib/dominio/legal.ts';
import {
  ACAO_SITUACAO,
  atualizarSituacaoCadastral,
} from '../../lib/cadastro/situacao-cnpj.ts';
import {
  criarPortaCadastroEmpresaDev,
  definirPortaCadastroEmpresa,
  type PortaCadastroEmpresa,
} from '../../lib/integracoes/cadastro-empresa/index.ts';

definirEscritor(() => {});

const ORIGEM = { area: 'PUBLICO', ip: '198.51.100.7', userAgent: 'teste' } as const;
/** O CNPJ do cenário, como o lead o guarda: só dígitos. */
const CNPJ = '11222333000181';

let db: Banco;
let porta: ReturnType<typeof criarPortaCadastroEmpresaDev>;
let lead: { leadId: string; organizationId: string };

function cenario(): { leadId: string; organizationId: string } {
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
  return { leadId: criacao.leadId, organizationId: criacao.organizationId };
}

/**
 * Porta que diz ter consultado de verdade.
 *
 * O adaptador `dev` **nunca** devolve `consultaReal: true`, e está certo: nada
 * real aconteceu nele, nem quando a resposta é fixada. Então o caminho de
 * "consulta conclusiva" precisa de um dublê, e é esta função. Trocar o
 * adaptador para mentir aqui seria estragar a única propriedade que o faz
 * confiável em desenvolvimento.
 */
function portaReal(situacao: string, extra: Record<string, unknown> = {}): PortaCadastroEmpresa {
  return {
    adaptador: 'fornecedor-de-teste',
    realizaOperacaoReal: true,
    consultar: (cnpj: string) => {
      vistosReais.push(cnpj);
      return Promise.resolve({
        situacao: situacao as never,
        consultadoEm: T0.toISOString(),
        adaptador: 'fornecedor-de-teste',
        consultaReal: true,
        ...extra,
      });
    },
  };
}

let vistosReais: string[] = [];

function situacaoDoLead(leadId: string) {
  return db.one<{ situacao_cadastral: string; situacao_consultada_em: string | null }>(
    'SELECT situacao_cadastral, situacao_consultada_em FROM leads WHERE id = ?',
    [leadId],
  )!;
}

function trilha() {
  return db.query<{
    campo: string | null;
    valor_anterior: string | null;
    valor_novo: string | null;
    ator_tipo: string;
    detalhe: string | null;
  }>('SELECT * FROM audit_log WHERE acao = ? ORDER BY ocorrido_em, campo', [ACAO_SITUACAO]);
}

beforeEach(() => {
  db = bancoMigrado();
  porta = criarPortaCadastroEmpresaDev();
  definirPortaCadastroEmpresa(porta);
  vistosReais = [];
  lead = cenario();
});

afterEach(() => {
  definirPortaCadastroEmpresa(null);
  db.close();
});

describe('o caminho que faltava', () => {
  test('a porta é chamada com o CNPJ gravado no lead, normalizado', async () => {
    await atualizarSituacaoCadastral(db, { ...lead, origem: ORIGEM, agora: T0 });
    assert.deepEqual(porta.consultados(), [CNPJ]);
  });

  test('o resultado é persistido com a data da consulta', async () => {
    definirPortaCadastroEmpresa(portaReal('ATIVA', { razaoSocial: 'ALFA LEILOES LTDA' }));
    const r = await atualizarSituacaoCadastral(db, { ...lead, origem: ORIGEM, agora: T0 });

    assert.equal(r.gravou, true);
    assert.deepEqual(vistosReais, [CNPJ], 'o CNPJ normalizado chegou à porta');
    const situacao = situacaoDoLead(lead.leadId);
    assert.equal(situacao.situacao_cadastral, 'ATIVA');
    assert.ok(situacao.situacao_consultada_em, 'a data da consulta foi gravada');
  });

  test('cada situação do catálogo chega ao banco', async () => {
    for (const valor of ['INAPTA', 'SUSPENSA', 'BAIXADA', 'NAO_ENCONTRADA'] as const) {
      definirPortaCadastroEmpresa(portaReal(valor));
      const r = await atualizarSituacaoCadastral(db, { ...lead, origem: ORIGEM, agora: T0 });
      assert.equal(r.gravou, true, valor);
      assert.equal(situacaoDoLead(lead.leadId).situacao_cadastral, valor);
    }
  });

  test('lead inexistente não derruba nada', async () => {
    const r = await atualizarSituacaoCadastral(db, {
      leadId: 'lead_que_nao_existe',
      organizationId: lead.organizationId,
      origem: ORIGEM,
      agora: T0,
    });
    assert.equal(r.gravou, false);
    assert.equal(r.consulta, null, 'nem chegou a consultar');
    assert.deepEqual(porta.consultados(), []);
  });
});

describe('o adaptador dev não finge consulta', () => {
  test('situação continua NAO_CONSULTADA e sem data, e nada é gravado', async () => {
    const antes = db.one<{ atualizado_em: string }>(
      'SELECT atualizado_em FROM leads WHERE id = ?',
      [lead.leadId],
    )!.atualizado_em;

    const r = await atualizarSituacaoCadastral(db, { ...lead, origem: ORIGEM, agora: T0 });
    assert.equal(r.consulta?.consultaReal, false);
    // `gravou: false` e nenhum UPDATE: antes havia um UPDATE inócuo que mexia
    // em `atualizado_em` sem mudar nada e devolvia `true` ao chamador,
    // contradizendo o "nada visível muda" do próprio módulo.
    assert.equal(r.gravou, false);
    assert.equal(
      db.one<{ atualizado_em: string }>('SELECT atualizado_em FROM leads WHERE id = ?', [
        lead.leadId,
      ])!.atualizado_em,
      antes,
    );
    assert.equal(trilha().length, 0);
    const situacao = situacaoDoLead(lead.leadId);
    assert.equal(situacao.situacao_cadastral, 'NAO_CONSULTADA');
    assert.equal(
      situacao.situacao_consultada_em,
      null,
      'data de consulta num NAO_CONSULTADA afirmaria que alguém olhou',
    );
  });

  test('consulta que não consultou nada não apaga o que já se sabia', async () => {
    definirPortaCadastroEmpresa(portaReal('ATIVA'));
    await atualizarSituacaoCadastral(db, { ...lead, origem: ORIGEM, agora: T0 });
    definirPortaCadastroEmpresa(porta);

    const r = await atualizarSituacaoCadastral(db, { ...lead, origem: ORIGEM, agora: T0 });
    assert.equal(r.gravou, false);
    assert.equal(situacaoDoLead(lead.leadId).situacao_cadastral, 'ATIVA');
  });

  test('reconsulta que confirma a mesma situação atualiza a data', async () => {
    // A ficha do interessado mostra "Ativa · em <data>". Congelar a data na
    // primeira consulta faria a equipe comercial ler uma verificação antiga
    // como se fosse a última.
    definirPortaCadastroEmpresa(portaReal('ATIVA'));
    await atualizarSituacaoCadastral(db, { ...lead, origem: ORIGEM, agora: T0 });
    const primeira = situacaoDoLead(lead.leadId).situacao_consultada_em;
    assert.ok(primeira);
    const linhasAntes = trilha().length;

    const depois = new Date('2026-12-01T09:00:00.000Z');
    definirPortaCadastroEmpresa({
      adaptador: 'fornecedor-de-teste',
      realizaOperacaoReal: true,
      consultar: () =>
        Promise.resolve({
          situacao: 'ATIVA',
          consultadoEm: depois.toISOString(),
          adaptador: 'fornecedor-de-teste',
          consultaReal: true,
        }),
    });
    const r = await atualizarSituacaoCadastral(db, { ...lead, origem: ORIGEM, agora: depois });

    assert.equal(r.gravou, true);
    const situacao = situacaoDoLead(lead.leadId);
    assert.equal(situacao.situacao_cadastral, 'ATIVA');
    assert.equal(situacao.situacao_consultada_em, depois.toISOString());
    // E a trilha registra só o que mudou: uma linha a mais, da data.
    const novas = trilha().slice(linhasAntes);
    assert.deepEqual(
      novas.map((l) => l.campo),
      ['situacao_consultada_em'],
    );
  });

  test('repetir a consulta com a mesma resposta não gera trilha nova', async () => {
    definirPortaCadastroEmpresa(portaReal('ATIVA'));
    await atualizarSituacaoCadastral(db, { ...lead, origem: ORIGEM, agora: T0 });
    const antes = trilha().length;
    const r = await atualizarSituacaoCadastral(db, { ...lead, origem: ORIGEM, agora: T0 });
    assert.equal(r.gravou, false);
    assert.equal(trilha().length, antes);
  });
});

describe('a consulta nunca é barreira', () => {
  test('porta que levanta exceção vira INDISPONIVEL', async () => {
    const quebrada: PortaCadastroEmpresa = {
      adaptador: 'quebrada',
      realizaOperacaoReal: false,
      consultar: () => Promise.reject(new Error('serviço fora do ar')),
    };
    definirPortaCadastroEmpresa(quebrada);

    const r = await atualizarSituacaoCadastral(db, { ...lead, origem: ORIGEM, agora: T0 });
    assert.equal(r.consulta?.situacao, 'INDISPONIVEL');
    assert.equal(r.gravou, true);
    assert.equal(situacaoDoLead(lead.leadId).situacao_cadastral, 'INDISPONIVEL');
    assert.equal(
      situacaoDoLead(lead.leadId).situacao_consultada_em,
      null,
      'INDISPONIVEL não é consulta concluída',
    );
  });

  test('situação fora do catálogo não entra no banco', async () => {
    const torta: PortaCadastroEmpresa = {
      adaptador: 'torta',
      realizaOperacaoReal: true,
      consultar: () =>
        Promise.resolve({
          situacao: 'MAIS_OU_MENOS' as never,
          consultadoEm: T0.toISOString(),
          adaptador: 'torta',
          consultaReal: true,
        }),
    };
    definirPortaCadastroEmpresa(torta);

    const r = await atualizarSituacaoCadastral(db, { ...lead, origem: ORIGEM, agora: T0 });
    assert.equal(r.gravou, false);
    assert.equal(situacaoDoLead(lead.leadId).situacao_cadastral, 'NAO_CONSULTADA');
  });
});

describe('trilha e tenant', () => {
  test('a mudança registra ator SISTEMA, campo, valor anterior e novo', async () => {
    definirPortaCadastroEmpresa(portaReal('INAPTA'));
    await atualizarSituacaoCadastral(db, { ...lead, origem: ORIGEM, agora: T0 });

    const linhas = trilha();
    const campo = linhas.find((l) => l.campo === 'situacao_cadastral');
    assert.ok(campo, 'a linha do campo existe');
    assert.equal(campo!.valor_anterior, 'NAO_CONSULTADA');
    assert.equal(campo!.valor_novo, 'INAPTA');
    assert.equal(campo!.ator_tipo, 'SISTEMA');
    const detalhe = JSON.parse(String(campo!.detalhe)) as Record<string, unknown>;
    assert.equal(detalhe.consultaReal, true);
    assert.equal(detalhe.adaptador, 'fornecedor-de-teste', 'a trilha diz qual adaptador respondeu');
  });

  test('organização errada não alcança o lead', async () => {
    db.run(
      `INSERT INTO organizations (id, razao_social, cnpj, criado_em, atualizado_em)
       VALUES ('org_outra', 'Beta', '22222222000192', ?, ?)`,
      [T0.toISOString(), T0.toISOString()],
    );
    definirPortaCadastroEmpresa(portaReal('ATIVA'));

    const r = await atualizarSituacaoCadastral(db, {
      leadId: lead.leadId,
      organizationId: 'org_outra',
      origem: ORIGEM,
      agora: T0,
    });
    assert.equal(r.gravou, false, 'o lead não é encontrado no tenant errado');
    assert.equal(situacaoDoLead(lead.leadId).situacao_cadastral, 'NAO_CONSULTADA');
  });

  test('sem organização explícita o repositório recusa a travessia', async () => {
    // `contextoDoSistema` é escopo FLEX, e `escopoDeDados` exige organização
    // explícita de quem atravessa tenants. Sem ela nada é lido nem gravado.
    await assert.rejects(
      () =>
        atualizarSituacaoCadastral(db, {
          leadId: lead.leadId,
          organizationId: null as never,
          origem: ORIGEM,
          agora: T0,
        }),
      SemOrganizacaoError,
    );
    assert.equal(situacaoDoLead(lead.leadId).situacao_cadastral, 'NAO_CONSULTADA');
  });
});
