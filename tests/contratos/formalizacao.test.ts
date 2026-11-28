/**
 * Formalização do contrato (tarefa 3.14b, seções 5.4 e 6.4).
 *
 * O que estes testes cobram, em ordem de importância:
 *
 *  1. **contrato `ATIVO` não libera acesso ao produto**: o estado da empresa e
 *     o do cadastro não mudam, e nenhuma linha nasce em acesso, assinatura ou
 *     cobrança — a regra inegociável da seção 2;
 *  2. o envio congela a versão 1 e grava o documento no armazenamento privado,
 *     com `sha256` igual ao do objeto, e a versão congelada não se reescreve;
 *  3. o aceite exige pessoa **desta empresa** com vínculo ativo **e com
 *     `contrato.aceitar`** (o representante legal, seção 5.3), guarda nome e
 *     e-mail do cadastro (não da entrada), diz que a origem é `PAINEL` e nomeia
 *     quem transcreveu — autoria lida da sessão, nunca do ator recebido;
 *  4. `ATIVO` só com aceite e início de vigência, e o fim da vigência é
 *     calculado do prazo herdado — sem redigitação;
 *  5. a formalização deixa trilha com autor, data, valor anterior e valor novo;
 *  6. empresa nenhuma alcança o contrato da outra, e papel sem preço não
 *     formaliza.
 */
import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { criarArmazenamentoLocal } from '../../lib/integracoes/armazenamento/index.ts';
import { cenarioDuasEmpresas, ctxComPapel, T0, type Cenario } from '../ajuda/cenario.ts';
import { converterPropostaEmContrato } from '../../lib/contratos/conversao.ts';
import {
  ACAO_FORMALIZACAO,
  DECLARACAO_ACEITE_PAINEL,
  LIMITE_DECLARACAO,
  enviarContrato,
  fimDaVigencia,
  registrarAceitePeloPainel,
  versaoAtualDoContrato,
} from '../../lib/contratos/formalizacao.ts';
import { enviarProposta, registrarDecisaoDaProposta } from '../../lib/propostas/ciclo.ts';
import { adicionarItem, criarProposta, definirCondicoes } from '../../lib/propostas/montagem.ts';
import { EscopoIncorretoError, PermissaoNegadaError } from '../../lib/auth/rbac.ts';
import { eventosDaEntidade } from '../ajuda/auditoria-bruta.ts';
import { definirEscritor } from '../../lib/log.ts';

definirEscritor(() => {});

const AGORA = T0.toISOString();
const DEPOIS = new Date('2026-11-26T15:00:00.000Z');
const MAIS_TARDE = new Date('2026-11-27T10:00:00.000Z');
const OUTRO_DIA = new Date('2026-11-28T10:00:00.000Z');
const CONVERSAO = new Date('2026-11-29T09:30:00.000Z');
const ENVIO = new Date('2026-11-30T14:00:00.000Z');
const ACEITE = new Date('2026-12-01T08:15:00.000Z');

const raiz = mkdtempSync(join(tmpdir(), 'flex-formalizacao-'));
const armazenamento = criarArmazenamentoLocal({ raiz });

const CTX = {
  ator: { tipo: 'USUARIO' as const, userId: 'usr_f', nome: 'Caio (Flex)', email: 'caio@flex.test' },
  origem: { area: 'PAINEL' as const, ip: '203.0.113.7', userAgent: 'teste' },
  agora: DEPOIS,
  armazenamento,
};

const em = (quando: Date) => ({ ...CTX, agora: quando });

const CONDICOES = {
  prazoMeses: 24,
  fidelidadeMeses: 12,
  periodicidade: 'TRIMESTRAL' as const,
  diaVencimento: 10,
  condicoesPagamento: 'Boleto, com 5 dias úteis de carência.',
  indiceReajuste: 'IPCA' as const,
  reajustePeriodicidadeMeses: 12,
  escopo: 'Plataforma de leilões judiciais, com dois ambientes e treinamento da equipe.',
  observacoes: 'Implantação a partir de janeiro, conforme cronograma acordado.',
};

function comLead(c: Cenario, organizacao = 'org_a', leadId = 'led_1', status = 'NEGOCIACAO'): void {
  c.db.run(
    `INSERT INTO leads (id, organization_id, protocolo, status, status_em, enviado_em, motivo_perda_id, razao_social, cnpj, criado_em, atualizado_em)
     VALUES (?, ?, ?, ?, ?, ?, NULL, ?, ?, ?, ?)`,
    [
      leadId,
      organizacao,
      `FX-2026-${leadId.toUpperCase()}`,
      status,
      AGORA,
      AGORA,
      'Alfa Leilões e Gestão Patrimonial Ltda',
      organizacao === 'org_a' ? '11111111000191' : '22222222000192',
      AGORA,
      AGORA,
    ],
  );
}

/**
 * O representante legal da empresa: o único papel com `contrato.aceitar`.
 *
 * `rol_cli_admin` **não** tem a permissão — o seed de `001_base.sql` diz, ao lado
 * do papel, "tudo o que a Central oferece ao cliente, menos aceitar contrato
 * (ato do representante legal)" —, e por isso o aceitante do caminho feliz é
 * este, e não `usr_a` (bloqueante 1 da revisão da 3.14b).
 */
function representanteLegal(c: Cenario, organizacao = 'org_a'): string {
  const id = 'usr_cliente_representante_legal';
  // Idempotente: um teste que registra dois aceites chama esta função duas
  // vezes, e `ctxComPapel` insere o usuário sem conferir se ele já existe.
  if (!c.db.one<{ id: string }>('SELECT id FROM users WHERE id = ?', [id])) {
    ctxComPapel(c.db, 'CLIENTE_REPRESENTANTE_LEGAL', organizacao);
  }
  return id;
}

/** Contrato `RASCUNHO` com a versão 1 aberta: o ponto de partida da 3.14b. */
async function contratoEmRascunho(
  c: Cenario,
  { organizacao = 'org_a', leadId = 'led_1', escopo = CONDICOES.escopo } = {},
) {
  const criada = criarProposta(
    c.db,
    c.ctxFlex,
    { organizacao, titulo: 'Plataforma de leilões — plano Alfa', leadId },
    CTX,
  );
  assert.equal(criada.ok, true, JSON.stringify(criada));
  if (!criada.ok) throw new Error('inalcançável');

  const condicoes = definirCondicoes(
    c.db,
    c.ctxFlex,
    { organizacao, propostaId: criada.propostaId, ...CONDICOES, escopo, validaAte: '2026-12-31' },
    CTX,
  );
  assert.equal(condicoes.ok, true, JSON.stringify(condicoes));

  for (const item of [
    {
      categoria: 'IMPLANTACAO' as const,
      recorrencia: 'UNICA' as const,
      descricao: 'Implantação e migração de acervo',
      valorUnitarioCentavos: 1_200_000,
    },
    {
      categoria: 'MENSALIDADE' as const,
      recorrencia: 'MENSAL' as const,
      descricao: 'Mensalidade da plataforma',
      valorUnitarioCentavos: 250_000,
    },
  ]) {
    const r = adicionarItem(
      c.db,
      c.ctxFlex,
      { organizacao, propostaId: criada.propostaId, ...item },
      CTX,
    );
    assert.equal(r.ok, true, JSON.stringify(r));
  }

  const envio = await enviarProposta(
    c.db,
    c.ctxFlex,
    { organizacao, propostaId: criada.propostaId },
    em(MAIS_TARDE),
  );
  assert.equal(envio.ok, true, JSON.stringify(envio));

  const decisao = registrarDecisaoDaProposta(
    c.db,
    c.ctxFlex,
    { organizacao, propostaId: criada.propostaId, decisao: 'ACEITA' },
    em(OUTRO_DIA),
  );
  assert.equal(decisao.ok, true, JSON.stringify(decisao));

  const conversao = converterPropostaEmContrato(
    c.db,
    c.ctxFlex,
    { organizacao, propostaId: criada.propostaId },
    em(CONVERSAO),
  );
  assert.equal(conversao.ok, true, JSON.stringify(conversao));
  if (!conversao.ok) throw new Error('inalcançável');
  return { propostaId: criada.propostaId, ...conversao };
}

/** Contrato apresentado e aguardando aceite. */
async function contratoApresentado(c: Cenario, opcoes?: Parameters<typeof contratoEmRascunho>[1]) {
  const base = await contratoEmRascunho(c, opcoes);
  const envio = await enviarContrato(
    c.db,
    c.ctxFlex,
    { organizacao: opcoes?.organizacao ?? 'org_a', contratoId: base.contratoId },
    em(ENVIO),
  );
  assert.equal(envio.ok, true, JSON.stringify(envio));
  return base;
}

describe('fim da vigência, calculado do prazo herdado', () => {
  test('o último dia ainda é de vigência', () => {
    assert.equal(fimDaVigencia('2026-01-01', 24), '2027-12-31');
    assert.equal(fimDaVigencia('2026-12-01', 12), '2027-11-30');
  });

  test('dia que não existe no mês de destino fica no último dia dele', () => {
    // 31 de janeiro mais um mês é 28 de fevereiro; menos um dia, 27.
    assert.equal(fimDaVigencia('2026-01-31', 1), '2026-02-27');
    // Ano bissexto: 2028 tem 29 de fevereiro.
    assert.equal(fimDaVigencia('2027-12-31', 2), '2028-02-28');
  });

  test('sem prazo não há fim: contrato que não expira sozinho', () => {
    assert.equal(fimDaVigencia('2026-01-01', null), null);
    assert.equal(fimDaVigencia('2026-01-01', 0), null);
  });

  test('início que não é data ISO levanta em vez de inventar fim', () => {
    assert.throws(() => fimDaVigencia('ontem', 12), /não é data ISO/);
  });
});

describe('envio: congelar a versão e gerar o documento', () => {
  test('a versão 1 congela, o documento vai para o armazenamento e o contrato aguarda aceite', async () => {
    const c = cenarioDuasEmpresas();
    comLead(c);
    const base = await contratoEmRascunho(c);

    const envio = await enviarContrato(
      c.db,
      c.ctxFlex,
      { organizacao: 'org_a', contratoId: base.contratoId },
      em(ENVIO),
    );
    assert.equal(envio.ok, true, JSON.stringify(envio));
    if (!envio.ok) throw new Error('inalcançável');
    assert.equal(envio.status, 'AGUARDANDO_ACEITE');

    const versao = versaoAtualDoContrato(c.db, c.ctxFlex, base.contratoId, 'org_a');
    assert.ok(versao);
    assert.equal(versao.congelada_em, ENVIO.toISOString());
    assert.equal(versao.enviada_em, ENVIO.toISOString());
    assert.equal(versao.enviada_por_user_id, 'usr_f');
    assert.equal(versao.enviada_por_nome, 'Caio (Flex)');
    assert.equal(versao.documento_tipo_mime, 'text/html');
    assert.match(versao.documento_sha256 ?? '', /^[0-9a-f]{64}$/);
    assert.ok(versao.auditoria_id);

    // A chave fica sob o caminho do contrato, dentro da empresa.
    assert.match(
      versao.documento_storage_chave ?? '',
      new RegExp(`^organizacoes/org_a/contratos/${base.contratoId}/v1-[0-9a-f]{16}\\.html$`),
    );

    // O objeto existe, e o hash gravado é o do arquivo.
    const conteudo = readFileSync(join(raiz, versao.documento_storage_chave as string));
    const { createHash } = await import('node:crypto');
    assert.equal(createHash('sha256').update(conteudo).digest('hex'), versao.documento_sha256);

    // E o documento diz o que foi acordado: número do contrato, empresa, as
    // condições herdadas e os dois totais da proposta aceita.
    const html = conteudo.toString('utf8');
    assert.match(html, /Contrato CTR-2026-0001/);
    assert.match(html, /Alfa Leilões Ltda/);
    assert.match(html, /24 meses/);
    assert.match(html, /R\$\s?12\.000,00/);
    assert.match(html, /R\$\s?2\.500,00/);
    // E diz de si mesmo que não é assinatura, e que não libera acesso.
    assert.match(html, /não é assinatura eletrônica qualificada nem avançada/);
    assert.match(html, /não\s+libera o acesso/);
    c.db.close();
  });

  test('o contrato já apresentado não se envia de novo', async () => {
    const c = cenarioDuasEmpresas();
    comLead(c);
    const base = await contratoApresentado(c);

    const outra = await enviarContrato(
      c.db,
      c.ctxFlex,
      { organizacao: 'org_a', contratoId: base.contratoId },
      em(new Date('2026-12-02T10:00:00.000Z')),
    );
    assert.deepEqual(outra, { ok: false, motivo: 'contrato_nao_rascunho' });
    // E a versão congelada continua intacta: um só envio registrado.
    assert.equal(
      c.db.one<{ n: number }>(
        'SELECT COUNT(*) AS n FROM contrato_versoes WHERE enviada_em IS NOT NULL',
      )?.n,
      1,
    );
    c.db.close();
  });

  test('texto livre do escopo sai escapado no documento', async () => {
    const c = cenarioDuasEmpresas();
    comLead(c);
    const base = await contratoApresentado(c, {
      escopo: 'Escopo com <script>alert(1)</script> e "aspas" & e-comercial.',
    });
    const versao = versaoAtualDoContrato(c.db, c.ctxFlex, base.contratoId, 'org_a');
    const html = readFileSync(
      join(raiz, versao?.documento_storage_chave as string),
      'utf8',
    );
    assert.ok(!html.includes('<script>alert(1)</script>'));
    assert.match(html, /&lt;script&gt;alert\(1\)&lt;\/script&gt;/);
    c.db.close();
  });

  test('contrato de outra empresa não é alcançado nem com o id na mão', async () => {
    const c = cenarioDuasEmpresas();
    comLead(c, 'org_a');
    comLead(c, 'org_b', 'led_2');
    const daBeta = await contratoEmRascunho(c, { organizacao: 'org_b', leadId: 'led_2' });

    const tentativa = await enviarContrato(
      c.db,
      c.ctxFlex,
      { organizacao: 'org_a', contratoId: daBeta.contratoId },
      em(ENVIO),
    );
    assert.deepEqual(tentativa, { ok: false, motivo: 'contrato_inexistente' });
    assert.equal(
      c.db.one<{ n: number }>(
        "SELECT COUNT(*) AS n FROM contratos WHERE status <> 'RASCUNHO'",
      )?.n,
      0,
    );
    c.db.close();
  });

  test('adaptador que devolve outro sha256 derruba o envio em vez de registrar prova falsa', async () => {
    const c = cenarioDuasEmpresas();
    comLead(c);
    const base = await contratoEmRascunho(c);

    await assert.rejects(
      () =>
        enviarContrato(
          c.db,
          c.ctxFlex,
          { organizacao: 'org_a', contratoId: base.contratoId },
          {
            ...em(ENVIO),
            armazenamento: {
              ...armazenamento,
              async gravar(arquivo: Parameters<typeof armazenamento.gravar>[0]) {
                const gravado = await armazenamento.gravar(arquivo);
                // Adaptador que transforma o conteúdo: o hash do objeto deixa
                // de resumir o que foi renderizado.
                return { ...gravado, sha256: 'f'.repeat(64) };
              },
            },
          },
        ),
      /sha256 diferente do documento gerado/,
    );
    // E nada foi congelado: sem evidência confiável, não há instrumento.
    assert.equal(
      c.db.one<{ n: number }>(
        'SELECT COUNT(*) AS n FROM contrato_versoes WHERE congelada_em IS NOT NULL',
      )?.n,
      0,
    );
    c.db.close();
  });

  test('papel com contrato.editar e sem preco.ler não gera o instrumento', async () => {
    const c = cenarioDuasEmpresas();
    comLead(c);
    const base = await contratoEmRascunho(c);

    // Nenhum papel semeado tem `contrato.editar` sem `preco.ler`, e é por isso
    // que a amarra fica no código (D-209): o papel deste teste existe para que
    // ela seja conferida, e não presumida. O documento imprime os itens e os
    // dois totais da proposta — quem não pode ver preço não pode publicá-lo.
    c.db.run(
      `INSERT INTO roles (id, chave, nome, escopo, descricao)
       VALUES ('rol_sem_preco', 'SEM_PRECO', 'Contrato sem preço', 'FLEX', 'Só para teste')`,
    );
    c.db.run(
      `INSERT INTO role_permissions (role_id, permission_id)
       SELECT 'rol_sem_preco', id FROM permissions
        WHERE chave IN ('contrato.editar', 'contrato.ler', 'proposta.ler')`,
    );

    await assert.rejects(
      () =>
        enviarContrato(
          c.db,
          ctxComPapel(c.db, 'SEM_PRECO'),
          { organizacao: 'org_a', contratoId: base.contratoId },
          em(ENVIO),
        ),
      PermissaoNegadaError,
    );
    c.db.close();
  });

  test('sessão de cliente não formaliza, e papel sem preço também não', async () => {
    const c = cenarioDuasEmpresas();
    comLead(c);
    const base = await contratoEmRascunho(c);

    await assert.rejects(
      () =>
        enviarContrato(
          c.db,
          c.ctxClienteA,
          { organizacao: 'org_a', contratoId: base.contratoId },
          em(ENVIO),
        ),
      EscopoIncorretoError,
    );
    await assert.rejects(
      () =>
        enviarContrato(
          c.db,
          ctxComPapel(c.db, 'SUPORTE'),
          { organizacao: 'org_a', contratoId: base.contratoId },
          em(ENVIO),
        ),
      PermissaoNegadaError,
    );
    c.db.close();
  });
});

describe('aceite registrado pelo Painel e vigência', () => {
  test('o aceite nasce com a evidência que 014 cobra, e o contrato fica ATIVO', async () => {
    const c = cenarioDuasEmpresas();
    comLead(c);
    const base = await contratoApresentado(c);
    const versao = versaoAtualDoContrato(c.db, c.ctxFlex, base.contratoId, 'org_a');

    const aceite = registrarAceitePeloPainel(
      c.db,
      c.ctxFlex,
      { organizacao: 'org_a', contratoId: base.contratoId, aceitanteUserId: representanteLegal(c) },
      em(ACEITE),
    );
    assert.equal(aceite.ok, true, JSON.stringify(aceite));
    if (!aceite.ok) throw new Error('inalcançável');
    assert.equal(aceite.status, 'ATIVO');

    const linha = c.db.one<Record<string, unknown>>('SELECT * FROM aceites WHERE id = ?', [
      aceite.aceiteId as string,
    ]);
    assert.ok(linha);
    assert.equal(linha.origem, 'PAINEL');
    assert.equal(linha.organization_id, 'org_a');
    assert.equal(linha.user_id, 'usr_cliente_representante_legal');
    // Nome e e-mail vêm do cadastro, não da entrada.
    assert.equal(linha.usuario_nome, 'CLIENTE_REPRESENTANTE_LEGAL');
    assert.equal(linha.usuario_email, 'cliente_representante_legal@teste.test');
    assert.equal(linha.registrado_por_user_id, 'usr_f');
    assert.equal(linha.registrado_por_nome, 'Caio (Flex)');
    assert.equal(linha.declaracao, DECLARACAO_ACEITE_PAINEL);
    assert.equal(linha.documento_sha256, versao?.documento_sha256);
    assert.equal(linha.aceito_em, ACEITE.toISOString());
    // IP e agente ficam nulos: quem estava no navegador era a equipe da Flex.
    assert.equal(linha.ip, null);
    assert.equal(linha.user_agent, null);
    assert.ok(linha.auditoria_id);

    const contrato = c.db.one<{
      status: string;
      status_em: string;
      vigencia_inicio_em: string;
      vigencia_fim_em: string;
    }>('SELECT status, status_em, vigencia_inicio_em, vigencia_fim_em FROM contratos WHERE id = ?', [
      base.contratoId,
    ]);
    assert.equal(contrato?.status, 'ATIVO');
    assert.equal(contrato?.status_em, ACEITE.toISOString());
    assert.equal(contrato?.vigencia_inicio_em, '2026-12-01');
    // 24 meses herdados da proposta, sem ninguém digitar data de fim.
    assert.equal(contrato?.vigencia_fim_em, '2028-11-30');
    c.db.close();
  });

  test('contrato ATIVO não libera acesso, não assina e não cobra', async () => {
    const c = cenarioDuasEmpresas();
    comLead(c);
    const empresaAntes = c.db.one<{ status: string }>(
      'SELECT status FROM organizations WHERE id = ?',
      ['org_a'],
    );
    const base = await contratoApresentado(c);
    const aceite = registrarAceitePeloPainel(
      c.db,
      c.ctxFlex,
      { organizacao: 'org_a', contratoId: base.contratoId, aceitanteUserId: representanteLegal(c) },
      em(ACEITE),
    );
    assert.equal(aceite.ok, true, JSON.stringify(aceite));

    // O estado da empresa e o do cadastro não se movem: quem libera acesso é a
    // tarefa 4.14, e ela depende também de implantação e permissão individual.
    assert.equal(
      c.db.one<{ status: string }>('SELECT status FROM organizations WHERE id = ?', ['org_a'])
        ?.status,
      empresaAntes?.status,
    );
    assert.equal(
      c.db.one<{ status: string }>('SELECT status FROM leads WHERE id = ?', ['led_1'])?.status,
      'NEGOCIACAO',
    );

    const tabelas = c.db
      .query<{ name: string }>("SELECT name FROM sqlite_master WHERE type = 'table'")
      .map((l) => l.name);
    for (const proibida of [
      'product_access',
      'assinaturas',
      'subscriptions',
      'invoices',
      'faturas',
      'payments',
      'cobrancas',
    ]) {
      if (!tabelas.includes(proibida)) continue;
      assert.equal(
        c.db.one<{ n: number }>(`SELECT COUNT(*) AS n FROM ${proibida}`)?.n,
        0,
        `formalizar escreveu em ${proibida}: contrato ativo não libera nem cobra`,
      );
    }
    c.db.close();
  });

  test('o aceite exige pessoa desta empresa: a de outra, a da Flex e o id inventado são recusados', async () => {
    const c = cenarioDuasEmpresas();
    comLead(c);
    const base = await contratoApresentado(c);

    for (const aceitanteUserId of ['usr_b', 'usr_f', 'usr_naoexiste']) {
      const r = registrarAceitePeloPainel(
        c.db,
        c.ctxFlex,
        { organizacao: 'org_a', contratoId: base.contratoId, aceitanteUserId },
        em(ACEITE),
      );
      assert.deepEqual(
        r,
        { ok: false, motivo: 'aceitante_invalido', campo: 'aceitanteUserId' },
        `aceite aceitou ${aceitanteUserId}`,
      );
    }
    assert.equal(c.db.one<{ n: number }>('SELECT COUNT(*) AS n FROM aceites')?.n, 0);
    assert.equal(
      c.db.one<{ status: string }>('SELECT status FROM contratos WHERE id = ?', [base.contratoId])
        ?.status,
      'AGUARDANDO_ACEITE',
    );
    c.db.close();
  });

  test('contrato em rascunho não recebe aceite, e o aceite não se repete', async () => {
    const c = cenarioDuasEmpresas();
    comLead(c);
    const base = await contratoEmRascunho(c);

    const antesDoEnvio = registrarAceitePeloPainel(
      c.db,
      c.ctxFlex,
      { organizacao: 'org_a', contratoId: base.contratoId, aceitanteUserId: representanteLegal(c) },
      em(ACEITE),
    );
    assert.deepEqual(antesDoEnvio, { ok: false, motivo: 'contrato_nao_aguarda_aceite' });

    const envio = await enviarContrato(
      c.db,
      c.ctxFlex,
      { organizacao: 'org_a', contratoId: base.contratoId },
      em(ENVIO),
    );
    assert.equal(envio.ok, true, JSON.stringify(envio));

    const primeiro = registrarAceitePeloPainel(
      c.db,
      c.ctxFlex,
      { organizacao: 'org_a', contratoId: base.contratoId, aceitanteUserId: representanteLegal(c) },
      em(ACEITE),
    );
    assert.equal(primeiro.ok, true, JSON.stringify(primeiro));

    const segundo = registrarAceitePeloPainel(
      c.db,
      c.ctxFlex,
      { organizacao: 'org_a', contratoId: base.contratoId, aceitanteUserId: representanteLegal(c) },
      em(new Date('2026-12-02T09:00:00.000Z')),
    );
    // `aceite_existente`, e não `contrato_nao_aguarda_aceite`: desde a tarefa
    // 4.11 o contrato `ATIVO` segue no caminho do aceite, porque ele pode ter
    // um aditivo esperando — e quem recusa passa a ser a evidência que já existe
    // para esta versão. O motivo é mais preciso: o instrumento foi aceito uma vez.
    assert.deepEqual(segundo, { ok: false, motivo: 'aceite_existente' });
    assert.equal(c.db.one<{ n: number }>('SELECT COUNT(*) AS n FROM aceites')?.n, 1);
    c.db.close();
  });

  test('início de vigência explícito entra; formato inválido é recusado', async () => {
    const c = cenarioDuasEmpresas();
    comLead(c);
    const base = await contratoApresentado(c);

    const invalido = registrarAceitePeloPainel(
      c.db,
      c.ctxFlex,
      {
        organizacao: 'org_a',
        contratoId: base.contratoId,
        aceitanteUserId: representanteLegal(c),
        vigenciaInicioEm: '01/12/2026',
      },
      em(ACEITE),
    );
    assert.deepEqual(invalido, {
      ok: false,
      motivo: 'vigencia_invalida',
      campo: 'vigenciaInicioEm',
    });

    const ok = registrarAceitePeloPainel(
      c.db,
      c.ctxFlex,
      {
        organizacao: 'org_a',
        contratoId: base.contratoId,
        aceitanteUserId: representanteLegal(c),
        vigenciaInicioEm: '2026-11-01',
        declaracao: 'Contrato assinado em papel, recebido por e-mail em 30/11/2026.',
      },
      em(ACEITE),
    );
    assert.equal(ok.ok, true, JSON.stringify(ok));
    const contrato = c.db.one<{ vigencia_inicio_em: string; vigencia_fim_em: string }>(
      'SELECT vigencia_inicio_em, vigencia_fim_em FROM contratos WHERE id = ?',
      [base.contratoId],
    );
    assert.equal(contrato?.vigencia_inicio_em, '2026-11-01');
    assert.equal(contrato?.vigencia_fim_em, '2028-10-31');
    assert.equal(
      c.db.one<{ declaracao: string }>('SELECT declaracao FROM aceites')?.declaracao,
      'Contrato assinado em papel, recebido por e-mail em 30/11/2026.',
    );
    c.db.close();
  });

  test('cliente não registra aceite pelo Painel, nem o da própria empresa', async () => {
    const c = cenarioDuasEmpresas();
    comLead(c);
    const base = await contratoApresentado(c);
    assert.throws(
      () =>
        registrarAceitePeloPainel(
          c.db,
          c.ctxClienteA,
          { organizacao: 'org_a', contratoId: base.contratoId, aceitanteUserId: representanteLegal(c) },
          em(ACEITE),
        ),
      EscopoIncorretoError,
    );
    c.db.close();
  });
});

describe('achados da revisão da 3.14b', () => {
  test('quem não pode aceitar contrato não entra na evidência, nem sendo da empresa', async () => {
    const c = cenarioDuasEmpresas();
    comLead(c);
    const base = await contratoApresentado(c);

    // `usr_a` é `CLIENTE_ADMIN`: tem vínculo ativo e **não** tem
    // `contrato.aceitar`. `CLIENTE_CONSULTA` é o caso extremo — "visualização
    // limitada, sem alterações".
    ctxComPapel(c.db, 'CLIENTE_CONSULTA', 'org_a');
    for (const aceitanteUserId of ['usr_a', 'usr_cliente_consulta']) {
      const r = registrarAceitePeloPainel(
        c.db,
        c.ctxFlex,
        { organizacao: 'org_a', contratoId: base.contratoId, aceitanteUserId },
        em(ACEITE),
      );
      assert.deepEqual(
        r,
        { ok: false, motivo: 'aceitante_sem_poder', campo: 'aceitanteUserId' },
        `aceite aceitou ${aceitanteUserId}`,
      );
    }
    assert.equal(c.db.one<{ n: number }>('SELECT COUNT(*) AS n FROM aceites')?.n, 0);
    assert.equal(
      c.db.one<{ status: string }>('SELECT status FROM contratos WHERE id = ?', [base.contratoId])
        ?.status,
      'AGUARDANDO_ACEITE',
    );
    c.db.close();
  });

  test('a autoria vem da sessão: ator sem usuário ou de outra pessoa não formaliza', async () => {
    const c = cenarioDuasEmpresas();
    comLead(c);
    const base = await contratoEmRascunho(c);
    const anonimo = { ...CTX, ator: { tipo: 'SISTEMA' as const, nome: 'Fulano que não existe' } };
    const outro = {
      ...CTX,
      ator: { ...CTX.ator, userId: 'usr_a', nome: 'Ana (Alfa)' },
    };

    for (const contexto of [anonimo, outro]) {
      const r = await enviarContrato(
        c.db,
        c.ctxFlex,
        { organizacao: 'org_a', contratoId: base.contratoId },
        { ...contexto, agora: ENVIO },
      );
      assert.deepEqual(r, { ok: false, motivo: 'autoria_invalida' });
    }
    // Nada congelou: instrumento sem autor é evidência que não se corrige mais.
    assert.equal(
      c.db.one<{ n: number }>(
        'SELECT COUNT(*) AS n FROM contrato_versoes WHERE congelada_em IS NOT NULL',
      )?.n,
      0,
    );

    const envio = await enviarContrato(
      c.db,
      c.ctxFlex,
      { organizacao: 'org_a', contratoId: base.contratoId },
      em(ENVIO),
    );
    assert.equal(envio.ok, true, JSON.stringify(envio));
    const aceiteSemAutor = registrarAceitePeloPainel(
      c.db,
      c.ctxFlex,
      {
        organizacao: 'org_a',
        contratoId: base.contratoId,
        aceitanteUserId: representanteLegal(c),
      },
      { ...anonimo, agora: ACEITE },
    );
    assert.deepEqual(aceiteSemAutor, { ok: false, motivo: 'autoria_invalida' });
    assert.equal(c.db.one<{ n: number }>('SELECT COUNT(*) AS n FROM aceites')?.n, 0);
    c.db.close();
  });

  test('o aceite do Painel recusa requisição vinda da Central', async () => {
    const c = cenarioDuasEmpresas();
    comLead(c);
    const base = await contratoApresentado(c);
    const r = registrarAceitePeloPainel(
      c.db,
      c.ctxFlex,
      {
        organizacao: 'org_a',
        contratoId: base.contratoId,
        aceitanteUserId: representanteLegal(c),
      },
      { ...CTX, origem: { area: 'CENTRAL' as const, ip: '198.51.100.9', userAgent: 'teste' }, agora: ACEITE },
    );
    assert.deepEqual(r, { ok: false, motivo: 'origem_invalida' });
    c.db.close();
  });

  test('data que não existe no calendário e vigência no futuro são recusadas com motivo', async () => {
    const c = cenarioDuasEmpresas();
    comLead(c);
    const base = await contratoApresentado(c);
    const aceitante = representanteLegal(c);

    assert.deepEqual(
      registrarAceitePeloPainel(
        c.db,
        c.ctxFlex,
        {
          organizacao: 'org_a',
          contratoId: base.contratoId,
          aceitanteUserId: aceitante,
          vigenciaInicioEm: '2026-02-31',
        },
        em(ACEITE),
      ),
      { ok: false, motivo: 'vigencia_invalida', campo: 'vigenciaInicioEm' },
    );
    assert.deepEqual(
      registrarAceitePeloPainel(
        c.db,
        c.ctxFlex,
        {
          organizacao: 'org_a',
          contratoId: base.contratoId,
          aceitanteUserId: aceitante,
          vigenciaInicioEm: '2226-01-01',
        },
        em(ACEITE),
      ),
      { ok: false, motivo: 'vigencia_futura', campo: 'vigenciaInicioEm' },
    );
    assert.equal(c.db.one<{ n: number }>('SELECT COUNT(*) AS n FROM aceites')?.n, 0);
    c.db.close();
  });

  test('declaração acima do teto é recusada antes de qualquer escrita', async () => {
    const c = cenarioDuasEmpresas();
    comLead(c);
    const base = await contratoApresentado(c);
    const r = registrarAceitePeloPainel(
      c.db,
      c.ctxFlex,
      {
        organizacao: 'org_a',
        contratoId: base.contratoId,
        aceitanteUserId: representanteLegal(c),
        declaracao: 'x'.repeat(LIMITE_DECLARACAO + 1),
      },
      em(ACEITE),
    );
    assert.deepEqual(r, { ok: false, motivo: 'declaracao_longa', campo: 'declaracao' });
    assert.equal(c.db.one<{ n: number }>('SELECT COUNT(*) AS n FROM aceites')?.n, 0);
    c.db.close();
  });

  test('versão que dispensa aceite vai a ENVIADO, e aí o aceite não cabe', async () => {
    const c = cenarioDuasEmpresas();
    comLead(c);
    const base = await contratoEmRascunho(c);
    // Hoje a conversão grava sempre `exige_aceite = 1` (D-231); a dispensa é do
    // aditivo da tarefa 4.11, e este teste é a rede do ramo até lá.
    c.db.run('UPDATE contrato_versoes SET exige_aceite = 0 WHERE contrato_id = ?', [
      base.contratoId,
    ]);

    const envio = await enviarContrato(
      c.db,
      c.ctxFlex,
      { organizacao: 'org_a', contratoId: base.contratoId },
      em(ENVIO),
    );
    assert.equal(envio.ok, true, JSON.stringify(envio));
    if (!envio.ok) throw new Error('inalcançável');
    assert.equal(envio.status, 'ENVIADO');

    const r = registrarAceitePeloPainel(
      c.db,
      c.ctxFlex,
      {
        organizacao: 'org_a',
        contratoId: base.contratoId,
        aceitanteUserId: representanteLegal(c),
      },
      em(ACEITE),
    );
    assert.deepEqual(r, { ok: false, motivo: 'aceite_dispensado' });
    c.db.close();
  });

  test('o que mudou entre o documento e o congelamento recusa o envio', async () => {
    const c = cenarioDuasEmpresas();
    comLead(c);
    const base = await contratoEmRascunho(c);

    const r = await enviarContrato(
      c.db,
      c.ctxFlex,
      { organizacao: 'org_a', contratoId: base.contratoId },
      {
        ...em(ENVIO),
        armazenamento: {
          ...armazenamento,
          async gravar(arquivo: Parameters<typeof armazenamento.gravar>[0]) {
            // O título entra no documento e é alterável sem tocar `status_em`:
            // é exatamente a janela que a impressão digital fecha.
            c.db.run('UPDATE contratos SET titulo = ? WHERE id = ?', [
              'Outro título, gravado no meio do caminho',
              base.contratoId,
            ]);
            return armazenamento.gravar(arquivo);
          },
        },
      },
    );
    assert.deepEqual(r, { ok: false, motivo: 'contrato_mudou' });
    assert.equal(
      c.db.one<{ n: number }>(
        'SELECT COUNT(*) AS n FROM contrato_versoes WHERE congelada_em IS NOT NULL',
      )?.n,
      0,
    );
    c.db.close();
  });

  test('a versão congelada não se reescreve: o banco recusa', async () => {
    const c = cenarioDuasEmpresas();
    comLead(c);
    const base = await contratoApresentado(c);
    const versao = versaoAtualDoContrato(c.db, c.ctxFlex, base.contratoId, 'org_a');

    for (const [coluna, valor] of [
      ['escopo', 'Escopo trocado depois de apresentar'],
      ['prazo_meses', 60],
      ['documento_sha256', 'a'.repeat(64)],
    ] as [string, string | number][]) {
      assert.throws(
        () =>
          c.db.run(`UPDATE contrato_versoes SET ${coluna} = ? WHERE id = ?`, [
            valor,
            versao?.id as string,
          ]),
        /congelada e imutavel/,
        `a coluna ${coluna} aceitou reescrita depois do congelamento`,
      );
    }
    c.db.close();
  });

  test('a formalização escreve só nas quatro tabelas que ela tem o direito de tocar', async () => {
    const c = cenarioDuasEmpresas();
    comLead(c);
    const base = await contratoApresentado(c);

    // A conferência por nome de tabela proibida pula tudo enquanto `product_access`
    // e as tabelas de cobrança não existem (fases 4 e 5). Esta compara a contagem
    // de **todas** as tabelas antes e depois: no dia em que a formalização
    // escrever onde não deve, o teste falha em vez de passar em silêncio
    // (bloqueante 3 da revisão).
    const contagens = () =>
      Object.fromEntries(
        c.db
          .query<{ name: string }>(
            "SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%'",
          )
          .map((t) => [
            t.name,
            c.db.one<{ n: number }>(`SELECT COUNT(*) AS n FROM "${t.name}"`)?.n ?? 0,
          ]),
      );

    // O representante legal nasce **antes** da medição: só o ato do aceite deve
    // aparecer na diferença.
    const aceitante = representanteLegal(c);
    const antes = contagens();
    const aceite = registrarAceitePeloPainel(
      c.db,
      c.ctxFlex,
      { organizacao: 'org_a', contratoId: base.contratoId, aceitanteUserId: aceitante },
      em(ACEITE),
    );
    assert.equal(aceite.ok, true, JSON.stringify(aceite));
    const depois = contagens();

    const mexidas = Object.keys(depois)
      .filter((t) => (antes[t] ?? 0) !== depois[t])
      .sort();
    // `aceites` é a evidência e `audit_log` é a trilha. Mais nada: o contrato
    // muda de status, mas isso é UPDATE, não linha nova.
    assert.deepEqual(mexidas, ['aceites', 'audit_log']);
    c.db.close();
  });
});

describe('trilha da formalização', () => {
  test('envio e ativação ficam registrados com autor, data e valores', async () => {
    const c = cenarioDuasEmpresas();
    comLead(c);
    const base = await contratoApresentado(c);
    const versao = versaoAtualDoContrato(c.db, c.ctxFlex, base.contratoId, 'org_a');
    const aceite = registrarAceitePeloPainel(
      c.db,
      c.ctxFlex,
      { organizacao: 'org_a', contratoId: base.contratoId, aceitanteUserId: representanteLegal(c) },
      em(ACEITE),
    );
    assert.equal(aceite.ok, true, JSON.stringify(aceite));
    if (!aceite.ok) throw new Error('inalcançável');

    const daVersao = eventosDaEntidade(c.db, 'contrato_versoes', versao?.id as string);
    const envio = daVersao.find((e) => e.acao === ACAO_FORMALIZACAO.enviado);
    assert.ok(envio, 'o envio do contrato não deixou evento');
    assert.equal(envio.ator_user_id, 'usr_f');
    assert.equal(envio.ocorrido_em, ENVIO.toISOString());

    const doAceite = eventosDaEntidade(c.db, 'aceites', aceite.aceiteId as string);
    assert.ok(
      doAceite.some((e) => e.acao === ACAO_FORMALIZACAO.aceiteRegistrado),
      'o aceite não deixou evento',
    );

    // E a ativação registra o par anterior/novo das três colunas que mudaram.
    const ativacao = c.db.query<{ campo: string; valor_anterior: string | null; valor_novo: string | null }>(
      `SELECT campo, valor_anterior, valor_novo FROM audit_log
        WHERE acao = ? AND entidade = 'contratos' AND entidade_id = ?
        ORDER BY campo`,
      [ACAO_FORMALIZACAO.ativado, base.contratoId],
    );
    assert.deepEqual(
      ativacao.map((l) => l.campo),
      ['status', 'vigencia_fim_em', 'vigencia_inicio_em'],
    );
    const status = ativacao.find((l) => l.campo === 'status');
    assert.equal(status?.valor_anterior, 'AGUARDANDO_ACEITE');
    assert.equal(status?.valor_novo, 'ATIVO');
    c.db.close();
  });
});
