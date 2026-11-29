/**
 * Varredura de cobertura da auditoria (tarefa 7.6, seções 6.10 e 8).
 *
 * A seção 6.10 nomeia o que a trilha tem de alcançar: «auditoria de login,
 * criação/edição/exclusão, alteração de preço, contrato, pagamento, permissões
 * e infraestrutura». São **nove categorias**. Os testes de cada módulo já
 * conferem a trilha da sua própria operação; o que faltava era a pergunta de
 * cima: existe, para cada uma das nove, uma operação crítica de verdade que
 * grave trilha completa — e ela grava **na mesma transação** da escrita?
 *
 * Este arquivo responde isso executando a operação contra o banco de teste, e
 * não lendo o código. Cada categoria aparece uma vez na tabela `CASOS`, com:
 *
 *  * a operação real de `lib/` que o portão pode conferir pelo nome;
 *  * a `massa` montada pelo caminho que o esquema admite;
 *  * as ações que a trilha tem de ter gravado, e a **forma** de cada uma.
 *
 * Para cada caso, dois testes:
 *
 *  1. **cobertura** — a operação gravou evento com o autor, o instante e a
 *     origem que o caso declara em `autoria` (e não só "algum valor não nulo":
 *     presença é o que o `NOT NULL` da migração 003 já garante) e, quando é
 *     alteração de valor, o par anterior/novo;
 *  2. **atomicidade** — com a gravação da trilha falhando, a escrita que ela
 *     descreve **não** fica no banco. É a invariante da seção 8: dado mudado com
 *     trilha muda é dado sem autor. Quem grava a trilha antes do dado quebra na
 *     gravação seguinte (`quebrarApos`), senão o teste afirmaria que não
 *     sobreviveu uma escrita que nunca começou.
 *
 * Sobre a forma `ato`: login e aceite de contrato não têm "valor anterior e
 * valor novo" porque não alteram um campo — eles acontecem. Nestes a varredura
 * cobra o que é verificável: ator, data, origem e a evidência própria do ato
 * (sessão no login, detalhe no aceite). Fingir um par de valores ali seria
 * inventar prova.
 *
 * ---------------------------------------------------------------------------
 * As nove categorias cobertas, e a operação de cada uma (lista para o portão):
 *
 *  1. login ............... `lib/auth/login.ts` → `autenticar`
 *  2. criação ............. `lib/implantacao/implantacao.ts` → `abrirImplantacao`
 *  3. edição .............. `lib/central/meu-cadastro.ts` → `salvarMeuCadastro`
 *  4. exclusão ............ `lib/central/contatos.ts` → `removerContato`
 *  5. alteração de preço .. `lib/propostas/montagem.ts` → `atualizarItem`
 *  6. contrato ............ `lib/contratos/aceite-central.ts` → `registrarAceitePelaCentral`
 *  7. pagamento ........... `lib/financeiro/interno/conciliacao.ts` → `lancarPagamentoManual`
 *  8. permissões .......... `lib/central/usuarios.ts` → `definirPerfilDoMembro`
 *  9. infraestrutura ...... `lib/infraestrutura/solicitacoes.ts` → `registrarPedido`
 *
 * Operação nova que caia numa destas categorias **não** precisa de linha nova
 * aqui: a categoria já está coberta. Categoria nova na seção 6.10, sim.
 * ---------------------------------------------------------------------------
 */
import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { cenarioDuasEmpresas, ctxComPapel, T0, type Cenario } from '../ajuda/cenario.ts';
import { bancoComTrilhaQuebrada, TrilhaQuebradaError } from '../ajuda/trilha.ts';
import type { Banco, Parametros } from '../../lib/db/driver.ts';
import type { Contexto } from '../../lib/tenant/contexto.ts';
import { definirEscritor } from '../../lib/log.ts';
import { criarArmazenamentoLocal } from '../../lib/integracoes/armazenamento/index.ts';
import { ACAO, type LinhaAuditoria } from '../../lib/auditoria.ts';

import { autenticar } from '../../lib/auth/login.ts';
import { gerarHashSenha } from '../../lib/auth/password.ts';
import { abrirImplantacao, ACAO_IMPLANTACAO } from '../../lib/implantacao/implantacao.ts';
import {
  ACAO_MEU_CADASTRO,
  salvarMeuCadastro,
  type EntradaMeuCadastro,
} from '../../lib/central/meu-cadastro.ts';
import {
  ACAO_CONTATO,
  removerContato,
  salvarContato,
  type EntradaContato,
} from '../../lib/central/contatos.ts';
import {
  ACAO_PROPOSTA,
  adicionarItem,
  atualizarItem,
  criarProposta,
  definirCondicoes,
} from '../../lib/propostas/montagem.ts';
import { enviarProposta, registrarDecisaoDaProposta } from '../../lib/propostas/ciclo.ts';
import { converterPropostaEmContrato } from '../../lib/contratos/conversao.ts';
import { ACAO_FORMALIZACAO, enviarContrato } from '../../lib/contratos/formalizacao.ts';
import {
  ACAO_ACEITE_CENTRAL,
  registrarAceitePelaCentral,
} from '../../lib/contratos/aceite-central.ts';
import {
  ACAO_CONCILIACAO,
  lancarPagamentoManual,
} from '../../lib/financeiro/interno/conciliacao.ts';
import { ACAO_USUARIO, definirPerfilDoMembro } from '../../lib/central/usuarios.ts';
import {
  ACAO_AUDITORIA as ACAO_INFRA,
  entradaDoPedido,
  registrarPedido,
} from '../../lib/infraestrutura/solicitacoes.ts';

definirEscritor(() => {});

const AGORA = T0.toISOString();
const DEPOIS = (minutos: number) => new Date(T0.getTime() + minutos * 60_000);

const armazenamento = criarArmazenamentoLocal({
  raiz: mkdtempSync(join(tmpdir(), 'flex-cobertura-auditoria-')),
});

const SENHA_LOGIN = 'Senha#Forte-2026';

const ESCRITA_CENTRAL = {
  ator: { tipo: 'USUARIO' as const, userId: 'usr_a', nome: 'Ana (Alfa)', email: 'ana@alfa.test' },
  origem: { area: 'CENTRAL' as const, ip: '198.51.100.9', userAgent: 'teste' },
};

const ESCRITA_PAINEL = {
  ator: { tipo: 'USUARIO' as const, userId: 'usr_f', nome: 'Caio (Flex)', email: 'caio@flex.test' },
  origem: { area: 'PAINEL' as const, ip: '203.0.113.7', userAgent: 'teste' },
};

const escritaDoPapel = (ctx: Contexto) => ({
  ator: {
    tipo: 'USUARIO' as const,
    userId: ctx.userId,
    nome: 'Pessoa do papel',
    email: `papel.${ctx.userId}@flex.test`,
  },
  origem: { area: 'PAINEL' as const, ip: '203.0.113.9', userAgent: 'teste' },
});

// ---------------------------------------------------------------------------
// Massa comum
// ---------------------------------------------------------------------------

function comLead(c: Cenario, organizacao = 'org_a', leadId = 'led_cob', status = 'EM_ANALISE') {
  c.db.run(
    `INSERT INTO leads (id, organization_id, protocolo, status, status_em, enviado_em,
                        razao_social, cnpj, cidade, uf, email_geral, telefone_geral,
                        representante_nome, representante_cargo, representante_cpf,
                        criado_em, atualizado_em)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'Londrina', 'PR', 'declarado@alfa.test', '4133330000',
             'Joana Prado', 'Sócia-administradora', '52998224725', ?, ?)`,
    [
      leadId,
      organizacao,
      `FX-2026-${leadId.toUpperCase()}`,
      status,
      AGORA,
      AGORA,
      organizacao === 'org_a' ? 'Alfa Leilões Ltda' : 'Beta Leilões Ltda',
      organizacao === 'org_a' ? '11111111000191' : '22222222000192',
      AGORA,
      AGORA,
    ],
  );
  return leadId;
}

function cadastro(mudancas: Partial<EntradaMeuCadastro> = {}): EntradaMeuCadastro {
  return {
    nomeFantasia: 'Alfa Leilões',
    inscricaoEstadual: '123456789',
    inscricaoMunicipal: '',
    cep: '80010-010',
    logradouro: 'Rua XV de Novembro',
    numero: '1000',
    complemento: 'Sala 12',
    bairro: 'Centro',
    cidade: 'Curitiba',
    uf: 'PR',
    site: 'alfaleiloes.com.br',
    emailGeral: 'contato@alfaleiloes.com.br',
    telefoneGeral: '(41) 3333-4444',
    ...mudancas,
  };
}

function contato(mudancas: Partial<EntradaContato> = {}): EntradaContato {
  return {
    tipo: 'FINANCEIRO',
    nome: 'Marina Souza',
    email: 'financeiro@alfaleiloes.com.br',
    telefone: '(41) 3333-4444',
    cargo: 'Coordenadora financeira',
    observacao: 'Atende das 9h às 17h.',
    ...mudancas,
  };
}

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

/** Proposta aberta com um item de preço, para a categoria de alteração de preço. */
function propostaComItem(c: Cenario): { propostaId: string; itemId: string } {
  comLead(c, 'org_a', 'led_prp');
  const criada = criarProposta(
    c.db,
    c.ctxFlex,
    { organizacao: 'org_a', titulo: 'Plano Alfa', leadId: 'led_prp' },
    { ...ESCRITA_PAINEL, agora: DEPOIS(1) },
  );
  assert.equal(criada.ok, true, JSON.stringify(criada));
  if (!criada.ok) throw new Error('inalcançável');

  const item = adicionarItem(
    c.db,
    c.ctxFlex,
    {
      organizacao: 'org_a',
      propostaId: criada.propostaId,
      categoria: 'MENSALIDADE' as const,
      recorrencia: 'MENSAL' as const,
      descricao: 'Mensalidade da plataforma',
      valorUnitarioCentavos: 250_000,
    },
    { ...ESCRITA_PAINEL, agora: DEPOIS(2) },
  );
  assert.equal(item.ok, true, JSON.stringify(item));
  if (!item.ok || !item.itemId) throw new Error('inalcançável');

  return { propostaId: criada.propostaId, itemId: item.itemId };
}

/**
 * Contrato apresentado à empresa, aguardando o aceite. O caminho é o das fases
 * 3 e 4 inteiro, porque `trg_contratos_status_exige_evidencia` não admite
 * estado fabricado por SQL — e o aceite é justamente a evidência.
 */
async function contratoApresentado(c: Cenario): Promise<{ contratoId: string }> {
  comLead(c, 'org_a', 'led_ctr', 'NEGOCIACAO');
  const flex = (minutos: number) => ({ ...ESCRITA_PAINEL, agora: DEPOIS(minutos), armazenamento });

  const criada = criarProposta(
    c.db,
    c.ctxFlex,
    { organizacao: 'org_a', titulo: 'Plataforma de leilões — plano Alfa', leadId: 'led_ctr' },
    flex(1),
  );
  assert.equal(criada.ok, true, JSON.stringify(criada));
  if (!criada.ok) throw new Error('inalcançável');
  const propostaId = criada.propostaId;

  const condicoes = definirCondicoes(
    c.db,
    c.ctxFlex,
    { organizacao: 'org_a', propostaId, ...CONDICOES, validaAte: '2027-12-31' },
    flex(2),
  );
  assert.equal(condicoes.ok, true, JSON.stringify(condicoes));

  const item = adicionarItem(
    c.db,
    c.ctxFlex,
    {
      organizacao: 'org_a',
      propostaId,
      categoria: 'MENSALIDADE' as const,
      recorrencia: 'MENSAL' as const,
      descricao: 'Mensalidade da plataforma',
      valorUnitarioCentavos: 250_000,
    },
    flex(3),
  );
  assert.equal(item.ok, true, JSON.stringify(item));

  const envioProposta = await enviarProposta(
    c.db,
    c.ctxFlex,
    { organizacao: 'org_a', propostaId },
    flex(4),
  );
  assert.equal(envioProposta.ok, true, JSON.stringify(envioProposta));

  const decisao = registrarDecisaoDaProposta(
    c.db,
    c.ctxFlex,
    { organizacao: 'org_a', propostaId, decisao: 'ACEITA' },
    flex(5),
  );
  assert.equal(decisao.ok, true, JSON.stringify(decisao));

  const conversao = converterPropostaEmContrato(
    c.db,
    c.ctxFlex,
    { organizacao: 'org_a', propostaId },
    flex(6),
  );
  assert.equal(conversao.ok, true, JSON.stringify(conversao));
  if (!conversao.ok) throw new Error('inalcançável');

  const envio = await enviarContrato(
    c.db,
    c.ctxFlex,
    { organizacao: 'org_a', contratoId: conversao.contratoId },
    flex(7),
  );
  assert.equal(envio.ok, true, JSON.stringify(envio));

  return { contratoId: conversao.contratoId };
}

/** Fatura aberta de 100.000 centavos, pelo caminho que os gatilhos admitem. */
function faturaAberta(c: Cenario, id = 'inv_cob', organizacao = 'org_a'): string {
  c.db.run('UPDATE organizations SET cliente_desde = ?, atualizado_em = ? WHERE id = ?', [
    '2026-01-10',
    AGORA,
    organizacao,
  ]);
  c.db.run(
    `INSERT INTO invoices (id, organization_id, subscription_id, numero, competencia,
                           status, status_em, vencimento_em, valor_total_centavos,
                           valor_pago_centavos, criado_em, atualizado_em)
     VALUES (?, ?, NULL, ?, '2026-11', 'RASCUNHO', ?, '2026-11-20', 0, 0, ?, ?)`,
    [id, organizacao, `FT-${id.toUpperCase()}`, AGORA, AGORA, AGORA],
  );
  c.db.run(
    `INSERT INTO invoice_itens (id, organization_id, invoice_id, ordem, descricao,
                                tipo_receita, quantidade, valor_unitario_centavos, criado_em)
     VALUES (?, ?, ?, 1, 'Mensalidade da plataforma', 'MENSALIDADE', 1, 100000, ?)`,
    [`${id}_i1`, organizacao, id, AGORA],
  );
  c.db.run(
    `UPDATE invoices SET status = 'ABERTA', status_em = ?, aberta_em = ?,
            valor_total_centavos = 100000, atualizado_em = ? WHERE id = ?`,
    [DEPOIS(1).toISOString(), AGORA, AGORA, id],
  );
  return id;
}

/** Segundo membro da empresa A, para a categoria de permissões. */
function membroFinanceiro(c: Cenario): string {
  c.db.run(
    `INSERT INTO users (id, escopo, nome, email, senha_hash, criado_em, atualizado_em)
     VALUES ('usr_cob', 'CLIENTE', 'Pessoa Dois', 'dois@alfa.test', 'h', ?, ?)`,
    [AGORA, AGORA],
  );
  c.db.run(
    `INSERT INTO memberships (id, user_id, organization_id, role_id, principal, criado_em, atualizado_em)
     VALUES ('mem_cob', 'usr_cob', 'org_a', 'rol_cli_financeiro', 0, ?, ?)`,
    [AGORA, AGORA],
  );
  return 'mem_cob';
}

/** Infraestrutura e ambiente da empresa A, para a categoria de infraestrutura. */
function infraComAmbiente(c: Cenario): string {
  c.db.run(
    `INSERT INTO infrastructures
       (id, organization_id, provedor, responsabilidade_financeira, vigencia_inicio,
        criado_em, atualizado_em)
     VALUES ('inf_cob', 'org_a', 'AWS', 'FATURADO_FLEX', '2026-01-01', ?, ?)`,
    [AGORA, AGORA],
  );
  c.db.run(
    `INSERT INTO environments
       (id, organization_id, infrastructure_id, nome, tipo, status, criado_em, atualizado_em)
     VALUES ('env_cob', 'org_a', 'inf_cob', 'Produção', 'PRODUCAO', 'ATIVO', ?, ?)`,
    [AGORA, AGORA],
  );
  const opcao = c.db.one<{ codigo: string }>(
    'SELECT codigo FROM upgrade_opcoes WHERE ativo = 1 AND categoria = ? ORDER BY ordem LIMIT 1',
    ['RECURSO'],
  );
  assert.ok(opcao, 'a migração do catálogo de upgrades deve semear ao menos uma opção');
  return opcao.codigo;
}

// ---------------------------------------------------------------------------
// A tabela das nove categorias
// ---------------------------------------------------------------------------

/**
 * `criacao` — campo com valor novo e sem anterior (a linha nasceu);
 * `alteracao` — campo com os dois valores, e diferentes;
 * `remocao` — campo com valor anterior e sem valor novo;
 * `ato` — evento sem campo: ele não altera valor, ele acontece.
 */
type Forma = 'criacao' | 'alteracao' | 'remocao' | 'ato';

type Caso<P> = {
  categoria: string;
  operacao: string;
  /** Monta a massa no banco real e devolve o que a execução precisa. */
  massa: (c: Cenario) => P | Promise<P>;
  /** Executa a operação no `db` recebido — no teste de atomicidade, o quebrado. */
  executar: (db: Banco, c: Cenario, p: P) => void | Promise<void>;
  /** Ação na trilha e a forma que ela tem de ter. */
  esperado: ReadonlyArray<{ acao: string; forma: Forma }>;
  /**
   * Quem, quando e de onde — os valores **esperados**, não só "preenchidos".
   *
   * A primeira versão desta varredura conferia que `ator_tipo`, `ocorrido_em` e
   * `origem_area` existiam e estavam no conjunto válido. Isso não afirmava nada:
   * `003_auditoria.sql` já declara as três como `NOT NULL`, as duas últimas com
   * `CHECK` sobre exatamente o mesmo conjunto. Toda linha que o banco aceitou
   * passava. Operação que trocasse a pessoa por `ATOR_SISTEMA`, ignorasse o
   * instante recebido ou carimbasse `SISTEMA` numa ação feita na Central seguia
   * verde. Agora o caso diz o que espera, e o teste compara.
   */
  autoria: (
    c: Cenario,
    p: P,
  ) => {
    atorUserId: string;
    atorEmail: string;
    area: string;
    /**
     * O instante que a operação recebeu. Ausente quando ela não aceita relógio
     * (usa `new Date()` por dentro): aí a conferência é de janela, que ainda
     * reprova data de epoch ou herdada de outro evento.
     */
    instante?: Date;
  };
  /** Contagem da escrita que a trilha descreve. Não pode mudar se a trilha falhar. */
  contar: (c: Cenario) => number;
  /**
   * Gravações de trilha a deixar passar antes de quebrar, no teste de
   * atomicidade.
   *
   * Zero serve para quem grava a trilha **depois** do dado. O aceite do contrato
   * é o contrário: `registrarEvento` vem primeiro porque `aceites.auditoria_id`
   * é coluna do próprio aceite. Quebrando na primeira gravação, nenhuma escrita
   * de dado teria acontecido ainda, e o teste afirmaria que não sobreviveu uma
   * escrita que nunca começou — passava até com a transação removida. Deixando a
   * primeira passar, a quebra pega o par insert-do-aceite + UPDATE do contrato
   * já feito, que é o que a transação tem de desfazer.
   */
  quebrarApos?: number;
};

function contarUm(c: Cenario, sql: string, parametros: readonly unknown[] = []): number {
  const linha = c.db.one<{ n: number }>(sql, parametros as never);
  // Sem `?? -1`: `COUNT(*)` sempre devolve linha, e um valor de consolo faria a
  // conferência de atomicidade comparar -1 com -1 e passar calada.
  assert.ok(linha, `contagem sem resultado: ${sql}`);
  return Number(linha.n);
}

/**
 * Banco que falha ao gravar a trilha a partir da gravação `apos + 1`.
 *
 * Variante de `bancoComTrilhaQuebrada` (de `tests/ajuda/trilha.ts`, que falha na
 * primeira): existe para a operação que grava trilha **antes** da escrita que
 * ela descreve. Fica local a este arquivo porque é apoio desta varredura.
 */
function bancoComTrilhaQuebradaApos(db: Banco, apos: number): Banco {
  if (apos === 0) return bancoComTrilhaQuebrada(db);
  let vistas = 0;
  return {
    caminho: db.caminho,
    query: db.query.bind(db),
    one: db.one.bind(db),
    exec: db.exec.bind(db),
    close: db.close.bind(db),
    transacao: db.transacao.bind(db),
    run(sql: string, parametros?: Parametros) {
      if (/audit_log/i.test(sql)) {
        vistas += 1;
        if (vistas > apos) throw new TrilhaQuebradaError();
      }
      return db.run(sql, parametros);
    },
  };
}

const CASOS = [
  {
    categoria: '1. login',
    operacao: 'lib/auth/login.ts → autenticar',
    massa: (c: Cenario) => {
      c.db.run('UPDATE users SET senha_hash = ? WHERE id = ?', [
        gerarHashSenha(SENHA_LOGIN),
        'usr_a',
      ]);
      return {};
    },
    executar: (db: Banco) => {
      const r = autenticar(
        db,
        {
          email: 'ana@alfa.test',
          senha: SENHA_LOGIN,
          area: 'CENTRAL',
          ip: '198.51.100.9',
          userAgent: 'teste',
        },
        DEPOIS(1),
      );
      assert.equal(r.ok, true, JSON.stringify(r));
    },
    esperado: [{ acao: ACAO.loginSucesso, forma: 'ato' as const }],
    autoria: () => ({
      atorUserId: 'usr_a',
      atorEmail: 'ana@alfa.test',
      area: 'CENTRAL',
      instante: DEPOIS(1),
    }),
    contar: (c: Cenario) => contarUm(c, 'SELECT COUNT(*) AS n FROM sessions'),
  } satisfies Caso<Record<string, never>>,

  {
    categoria: '2. criação',
    operacao: 'lib/implantacao/implantacao.ts → abrirImplantacao',
    massa: (c: Cenario) => ({ ctx: ctxComPapel(c.db, 'TECNICO', 'org_a', { sufixo: 'cob' }) }),
    executar: (db: Banco, _c: Cenario, p: { ctx: Contexto }) => {
      const r = abrirImplantacao(db, p.ctx, 'org_a', escritaDoPapel(p.ctx));
      assert.equal(r.ok, true, JSON.stringify(r));
    },
    esperado: [{ acao: ACAO_IMPLANTACAO.criada, forma: 'criacao' as const }],
    // `abrirImplantacao` não recebe relógio: o instante é conferido por janela.
    autoria: (_c: Cenario, p: { ctx: Contexto }) => ({
      atorUserId: p.ctx.userId,
      atorEmail: `papel.${p.ctx.userId}@flex.test`,
      area: 'PAINEL',
    }),
    contar: (c: Cenario) => contarUm(c, 'SELECT COUNT(*) AS n FROM implantacoes'),
  } satisfies Caso<{ ctx: Contexto }>,

  {
    categoria: '3. edição',
    operacao: 'lib/central/meu-cadastro.ts → salvarMeuCadastro',
    massa: (c: Cenario) => {
      comLead(c);
      // A primeira gravação é massa: ela dá o **valor anterior** que a edição
      // seguinte troca. Sem ela o par sairia `null → Curitiba`, que é criação.
      const r = salvarMeuCadastro(c.db, c.ctxClienteA, cadastro(), ESCRITA_CENTRAL);
      assert.equal(r.ok, true, JSON.stringify(r));
      return {};
    },
    executar: (db: Banco, c: Cenario) => {
      const r = salvarMeuCadastro(
        db,
        c.ctxClienteA,
        cadastro({ cidade: 'Maringá' }),
        ESCRITA_CENTRAL,
      );
      assert.equal(r.ok, true, JSON.stringify(r));
    },
    esperado: [{ acao: ACAO_MEU_CADASTRO.alterado, forma: 'alteracao' as const }],
    autoria: () => ({ atorUserId: 'usr_a', atorEmail: 'ana@alfa.test', area: 'CENTRAL' }),
    contar: (c: Cenario) =>
      contarUm(c, 'SELECT COUNT(*) AS n FROM organizations WHERE cidade = ?', ['Maringá']),
  } satisfies Caso<Record<string, never>>,

  {
    categoria: '4. exclusão',
    operacao: 'lib/central/contatos.ts → removerContato',
    massa: (c: Cenario) => {
      const r = salvarContato(c.db, c.ctxClienteA, contato(), ESCRITA_CENTRAL);
      assert.equal(r.ok, true, JSON.stringify(r));
      return {};
    },
    executar: (db: Banco, c: Cenario) => {
      const r = removerContato(db, c.ctxClienteA, 'FINANCEIRO', ESCRITA_CENTRAL);
      assert.equal(r.ok, true, JSON.stringify(r));
    },
    esperado: [{ acao: ACAO_CONTATO.removido, forma: 'remocao' as const }],
    autoria: () => ({ atorUserId: 'usr_a', atorEmail: 'ana@alfa.test', area: 'CENTRAL' }),
    contar: (c: Cenario) =>
      contarUm(c, 'SELECT COUNT(*) AS n FROM organization_contatos WHERE excluido_em IS NOT NULL'),
  } satisfies Caso<Record<string, never>>,

  {
    categoria: '5. alteração de preço',
    operacao: 'lib/propostas/montagem.ts → atualizarItem',
    massa: (c: Cenario) => propostaComItem(c),
    executar: (db: Banco, c: Cenario, p: { propostaId: string; itemId: string }) => {
      const r = atualizarItem(
        db,
        c.ctxFlex,
        {
          organizacao: 'org_a',
          propostaId: p.propostaId,
          itemId: p.itemId,
          categoria: 'MENSALIDADE' as const,
          recorrencia: 'MENSAL' as const,
          descricao: 'Mensalidade da plataforma',
          valorUnitarioCentavos: 310_000,
        },
        { ...ESCRITA_PAINEL, agora: DEPOIS(5) },
      );
      assert.equal(r.ok, true, JSON.stringify(r));
    },
    esperado: [{ acao: ACAO_PROPOSTA.itemAlterado, forma: 'alteracao' as const }],
    autoria: () => ({
      atorUserId: 'usr_f',
      atorEmail: 'caio@flex.test',
      area: 'PAINEL',
      instante: DEPOIS(5),
    }),
    contar: (c: Cenario) =>
      contarUm(c, 'SELECT COUNT(*) AS n FROM proposta_itens WHERE valor_unitario_centavos = ?', [
        310_000,
      ]),
  } satisfies Caso<{ propostaId: string; itemId: string }>,

  {
    categoria: '6. contrato',
    operacao: 'lib/contratos/aceite-central.ts → registrarAceitePelaCentral',
    massa: async (c: Cenario) => {
      const { contratoId } = await contratoApresentado(c);
      return {
        contratoId,
        legal: ctxComPapel(c.db, 'CLIENTE_REPRESENTANTE_LEGAL', 'org_a', { sufixo: 'cob' }),
      };
    },
    executar: (db: Banco, _c: Cenario, p: { contratoId: string; legal: Contexto }) => {
      const r = registrarAceitePelaCentral(
        db,
        p.legal,
        { contratoId: p.contratoId, confirmado: true },
        {
          ator: {
            tipo: 'USUARIO' as const,
            userId: p.legal.userId,
            nome: 'Representante',
            email: 'rep@alfa.test',
          },
          origem: {
            area: 'CENTRAL' as const,
            ip: '198.51.100.22',
            userAgent: 'Mozilla/5.0 (teste da Central)',
          },
          agora: DEPOIS(60),
        },
      );
      assert.equal(r.ok, true, JSON.stringify(r));
    },
    esperado: [
      { acao: ACAO_ACEITE_CENTRAL, forma: 'ato' as const },
      { acao: ACAO_FORMALIZACAO.ativado, forma: 'alteracao' as const },
    ],
    autoria: (_c: Cenario, p: { contratoId: string; legal: Contexto }) => ({
      atorUserId: p.legal.userId,
      atorEmail: 'rep@alfa.test',
      area: 'CENTRAL',
      instante: DEPOIS(60),
    }),
    // A ativação do contrato, e não a linha de `aceites`: o aceite é inserido
    // **depois** do primeiro evento da trilha (`aceites.auditoria_id` é coluna
    // dele), então contar `aceites` com a quebra na primeira gravação não
    // afirmaria nada. Ver `quebrarApos`.
    contar: (c: Cenario) =>
      contarUm(c, 'SELECT COUNT(*) AS n FROM contratos WHERE status = ?', ['ATIVO']),
    quebrarApos: 1,
  } satisfies Caso<{ contratoId: string; legal: Contexto }>,

  {
    categoria: '7. pagamento',
    operacao: 'lib/financeiro/interno/conciliacao.ts → lancarPagamentoManual',
    massa: (c: Cenario) => ({ fatura: faturaAberta(c) }),
    executar: (db: Banco, c: Cenario, p: { fatura: string }) => {
      const r = lancarPagamentoManual(
        db,
        c.ctxFlex,
        {
          fatura: p.fatura,
          valorCentavos: 40_000,
          meio: 'PIX',
          recebidoEm: '2026-11-26',
          justificativa: 'Pix recebido na conta da Flex, conferido no extrato do dia.',
        },
        { ...ESCRITA_PAINEL, agora: new Date('2026-11-26T12:00:00.000Z') },
      );
      assert.equal(r.ok, true, JSON.stringify(r));
    },
    esperado: [{ acao: ACAO_CONCILIACAO.lancamentoManual, forma: 'alteracao' as const }],
    autoria: () => ({
      atorUserId: 'usr_f',
      atorEmail: 'caio@flex.test',
      area: 'PAINEL',
      instante: new Date('2026-11-26T12:00:00.000Z'),
    }),
    contar: (c: Cenario) => contarUm(c, 'SELECT COUNT(*) AS n FROM payments'),
  } satisfies Caso<{ fatura: string }>,

  {
    categoria: '8. permissões',
    operacao: 'lib/central/usuarios.ts → definirPerfilDoMembro',
    massa: (c: Cenario) => ({ vinculo: membroFinanceiro(c) }),
    executar: (db: Banco, c: Cenario, p: { vinculo: string }) => {
      const r = definirPerfilDoMembro(
        db,
        c.ctxClienteA,
        p.vinculo,
        'CLIENTE_TECNICO',
        ESCRITA_CENTRAL,
        DEPOIS(5),
      );
      assert.equal(r.ok, true, JSON.stringify(r));
    },
    esperado: [{ acao: ACAO_USUARIO.perfilAlterado, forma: 'alteracao' as const }],
    autoria: () => ({
      atorUserId: 'usr_a',
      atorEmail: 'ana@alfa.test',
      area: 'CENTRAL',
      instante: DEPOIS(5),
    }),
    contar: (c: Cenario) =>
      contarUm(c, 'SELECT COUNT(*) AS n FROM memberships WHERE role_id = ?', ['rol_cli_tecnico']),
  } satisfies Caso<{ vinculo: string }>,

  {
    categoria: '9. infraestrutura',
    operacao: 'lib/infraestrutura/solicitacoes.ts → registrarPedido',
    massa: (c: Cenario) => ({ codigo: infraComAmbiente(c) }),
    executar: (db: Banco, c: Cenario, p: { codigo: string }) => {
      const dados = new FormData();
      dados.set('opcao', p.codigo);
      dados.set('unidades', '2');
      dados.set('tipo', 'UPGRADE');
      const r = registrarPedido(
        db,
        c.ctxClienteA,
        entradaDoPedido(dados),
        ESCRITA_CENTRAL,
        DEPOIS(5),
      );
      assert.equal(r.ok, true, JSON.stringify(r));
    },
    esperado: [{ acao: ACAO_INFRA.solicitada, forma: 'criacao' as const }],
    autoria: () => ({
      atorUserId: 'usr_a',
      atorEmail: 'ana@alfa.test',
      area: 'CENTRAL',
      instante: DEPOIS(5),
    }),
    // `ENTIDADE_MUDANCA` na trilha é `infraestrutura_solicitacao`; a tabela é
    // `change_requests`. A contagem olha a tabela.
    contar: (c: Cenario) => contarUm(c, 'SELECT COUNT(*) AS n FROM change_requests'),
  } satisfies Caso<{ codigo: string }>,
] as const;

// ---------------------------------------------------------------------------
// Conferência
// ---------------------------------------------------------------------------

/** Gravações de trilha que o caso deixa passar antes da quebra (padrão zero). */
const trilhasToleradas = (caso: (typeof CASOS)[number]): number =>
  'quebrarApos' in caso ? caso.quebrarApos : 0;

const AREAS = new Set(['PAINEL', 'CENTRAL', 'PUBLICO', 'API', 'SISTEMA']);

function idsDaTrilha(c: Cenario): Set<string> {
  return new Set(c.db.query<{ id: string }>('SELECT id FROM audit_log').map((l) => l.id));
}

function novasLinhas(c: Cenario, acao: string, antes: Set<string>): LinhaAuditoria[] {
  return c.db
    .query<LinhaAuditoria>('SELECT * FROM audit_log WHERE acao = ?', [acao])
    .filter((linha) => !antes.has(linha.id));
}

type Autoria = {
  atorUserId: string;
  atorEmail: string;
  area: string;
  instante?: Date;
};

/** Janela aceita quando a operação não recebe relógio e usa `new Date()`. */
const JANELA_MS = 120_000;

/**
 * Autor, data e origem: as três que a seção 8 cobra de todo evento — comparadas
 * com o que o caso **esperava**, não só com "está preenchido".
 *
 * Conferir presença não afirmava nada: `003_auditoria.sql` declara as três como
 * `NOT NULL`, e as duas últimas com `CHECK` sobre o mesmo conjunto que este
 * arquivo conhece. Toda linha que o banco aceitou passava.
 */
function conferirQuemQuandoDeOnde(linha: LinhaAuditoria, onde: string, esperada: Autoria): void {
  assert.equal(linha.ator_tipo, 'USUARIO', `${onde}: ato de pessoa gravado como ${linha.ator_tipo}`);
  assert.equal(linha.ator_user_id, esperada.atorUserId, `${onde}: autor diferente do esperado`);
  // O e-mail é o que sobrevive à exclusão do usuário; sem ele a trilha aponta
  // para uma linha que pode não existir mais.
  assert.equal(linha.ator_email, esperada.atorEmail, `${onde}: e-mail do autor diferente`);

  assert.equal(
    AREAS.has(linha.origem_area),
    true,
    `${onde}: origem desconhecida (${linha.origem_area})`,
  );
  assert.equal(linha.origem_area, esperada.area, `${onde}: origem diferente da esperada`);

  const quando = new Date(linha.ocorrido_em).getTime();
  assert.equal(
    Number.isFinite(quando),
    true,
    `${onde}: data ilegível (${linha.ocorrido_em})`,
  );
  if (esperada.instante) {
    assert.equal(
      linha.ocorrido_em,
      esperada.instante.toISOString(),
      `${onde}: a operação ignorou o instante que recebeu`,
    );
  } else {
    const distancia = Math.abs(quando - Date.now());
    assert.ok(
      distancia < JANELA_MS,
      `${onde}: data fora da janela do ato (${linha.ocorrido_em})`,
    );
  }
}

function conferirForma(linhas: LinhaAuditoria[], forma: Forma, onde: string): void {
  if (forma === 'ato') {
    // Ato não altera campo. O que se pode cobrar é a evidência própria dele:
    // sessão (login) ou detalhe (aceite, com contrato, versão e declaração).
    const comEvidencia = linhas.filter((l) => l.sessao_id || l.detalhe);
    assert.ok(comEvidencia.length > 0, `${onde}: ato sem sessão nem detalhe na trilha`);
    return;
  }

  const comCampo = linhas.filter((l) => l.campo !== null);
  assert.ok(comCampo.length > 0, `${onde}: nenhuma linha diz **qual campo** mudou`);

  // Toda linha de campo tem de dizer, no mínimo, para onde o valor foi: linha
  // com os dois lados nulos, ou com os dois lados iguais, não registra nada.
  for (const linha of comCampo) {
    const ondeCampo = `${onde} (campo ${linha.campo})`;
    assert.equal(
      linha.valor_anterior === null && linha.valor_novo === null,
      false,
      `${ondeCampo}: linha sem valor anterior **e** sem valor novo`,
    );
    assert.notEqual(
      linha.valor_anterior,
      linha.valor_novo,
      `${ondeCampo}: par de valores idêntico — a trilha não diz o que mudou`,
    );
  }

  if (forma === 'criacao') {
    for (const linha of comCampo) {
      const ondeCampo = `${onde} (campo ${linha.campo})`;
      assert.equal(linha.valor_anterior, null, `${ondeCampo}: criação com valor anterior`);
      assert.ok(linha.valor_novo !== null, `${ondeCampo}: criação sem valor novo`);
    }
    return;
  }

  if (forma === 'remocao') {
    for (const linha of comCampo) {
      const ondeCampo = `${onde} (campo ${linha.campo})`;
      assert.ok(linha.valor_anterior !== null, `${ondeCampo}: remoção sem valor anterior`);
      assert.equal(linha.valor_novo, null, `${ondeCampo}: remoção com valor novo`);
    }
    return;
  }

  // Alteração: **ao menos um** campo com o par completo, anterior e novo.
  //
  // Não "todos", e a diferença apareceu na primeira execução desta varredura: a
  // ativação do contrato muda `status` de `AGUARDANDO_ACEITE` para `ATIVO` e,
  // no mesmo ato, escreve `vigencia_inicio_em`, que antes era nulo. Exigir par
  // completo de cada campo reprovaria uma trilha correta; não exigir de nenhum
  // deixaria passar evento que só diz "algo virou X" sem dizer de onde veio,
  // que é o que a seção 8 proíbe.
  const comPar = comCampo.filter((l) => l.valor_anterior !== null && l.valor_novo !== null);
  assert.ok(
    comPar.length > 0,
    `${onde}: nenhum campo traz o par anterior/novo — a trilha não diz de quanto para quanto`,
  );
}

describe('as nove categorias da seção 6.10 geram trilha completa', () => {
  // A lista do cabeçalho é comentário; esta é a conferência. Apagar um caso
  // deixaria os dois `describe` com oito testes e a suíte verde.
  test('a tabela cobre as nove categorias, sem repetir nenhuma', () => {
    assert.equal(CASOS.length, 9, 'a seção 6.10 nomeia nove categorias');
    assert.equal(
      new Set(CASOS.map((caso) => caso.categoria)).size,
      9,
      'duas linhas da tabela descrevem a mesma categoria',
    );
  });

  for (const caso of CASOS) {
    test(`${caso.categoria}: ${caso.operacao}`, async () => {
      const c = cenarioDuasEmpresas();
      const preparo = await caso.massa(c);
      const antes = idsDaTrilha(c);

      await caso.executar(c.db, c, preparo as never);
      const esperada = caso.autoria(c, preparo as never);

      for (const { acao, forma } of caso.esperado) {
        const linhas = novasLinhas(c, acao, antes);
        const onde = `${caso.categoria} / ${acao}`;
        assert.ok(linhas.length > 0, `${onde}: a operação não gerou registro de auditoria`);
        for (const linha of linhas) conferirQuemQuandoDeOnde(linha, onde, esperada);
        conferirForma(linhas, forma, onde);
      }
    });
  }
});

describe('nas nove categorias, escrita e trilha estão na mesma transação', () => {
  for (const caso of CASOS) {
    test(`${caso.categoria}: trilha que falha desfaz a escrita`, async () => {
      const c = cenarioDuasEmpresas();
      const preparo = await caso.massa(c);
      const antes = caso.contar(c);
      const quebrado = bancoComTrilhaQuebradaApos(c.db, trilhasToleradas(caso));

      await assert.rejects(
        async () => {
          await caso.executar(quebrado, c, preparo as never);
        },
        (erro: unknown) => {
          assert.ok(
            erro instanceof TrilhaQuebradaError,
            `${caso.categoria}: a falha da trilha foi engolida (${String(erro)})`,
          );
          return true;
        },
      );

      assert.equal(
        caso.contar(c),
        antes,
        `${caso.categoria}: a escrita sobreviveu à falha da trilha — dado sem autor`,
      );
    });
  }
});
