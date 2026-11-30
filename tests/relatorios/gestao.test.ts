/**
 * Os oito relatórios de gestão da seção 6.10 (tarefa 7.8).
 *
 * O que este arquivo afirma:
 *
 *  1. **os oito existem e respondem**: cada chave do catálogo monta tabela com
 *     colunas, linhas e resumo, e o número esperado está calculado à mão na
 *     tabela da massa, abaixo;
 *  2. **permissão por área, não só `relatorio.ler`** (D-398): quem tem
 *     `relatorio.ler` sem `financeiro.ler` não abre receita, inadimplência nem
 *     rentabilidade, e o erro é `PermissaoNegadaError`;
 *  3. **escopo FLEX** (D-250): usuário de empresa não abre relatório nenhum,
 *     nem com as permissões da área, e a recusa é de escopo, não de permissão;
 *  4. **empresa excluída não aparece em bloco nenhum**: a agulha `org_x` tem
 *     valor absurdo em cada tabela, e nenhum número dela entra;
 *  5. **os quatro filtros da 6.10 recortam**: período, cliente, status e
 *     responsável, cada um conferido contra a massa;
 *  6. **o filtro não aceita o que não entende**: status de outro relatório,
 *     data inválida e id com injeção caem no padrão, e faixa invertida é
 *     endireitada;
 *  7. **dado ausente não vira zero**: custo não informado deixa a margem vazia
 *     e o rodapé declara a parcialidade;
 *  8. **quatro regressões**, cada uma de um defeito que a sonda da tarefa 7.8
 *     achou: fatura marcada VENCIDA com vencimento ainda no futuro, custo de
 *     recurso em ambiente apagado, duas empresas de mesma razão social e a
 *     mesma empresa encerrada duas vezes.
 */
import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { cenarioDuasEmpresas, ctxComPapel, T0, type Cenario } from '../ajuda/cenario.ts';
import { comContratoVigente } from '../ajuda/contrato-ativo.ts';
import { criarArmazenamentoLocal } from '../../lib/integracoes/armazenamento/index.ts';
import {
  criarAssinaturaDoContrato,
  mudarStatusDaAssinatura,
} from '../../lib/financeiro/assinaturas.ts';
import { EscopoIncorretoError, PermissaoNegadaError } from '../../lib/auth/rbac.ts';
import { marcarFaturasVencidas } from '../../lib/financeiro/faturas.ts';
import { definirEscritor } from '../../lib/log.ts';
import {
  CHAVES_RELATORIO,
  RELATORIOS,
  RELATORIO_PADRAO,
  definicaoDoRelatorio,
  type ChaveRelatorio,
} from '../../lib/relatorios/catalogo.ts';
import {
  clientesDoFiltro,
  filtroDeGestao,
  montarRelatorio,
  responsaveisDoFiltro,
  semRecorte,
  urlDeGestao,
  type FiltroGestao,
} from '../../lib/relatorios/gestao.ts';

definirEscritor(() => {});

const armazenamento = criarArmazenamentoLocal({
  raiz: mkdtempSync(join(tmpdir(), 'flex-relatorios-')),
});

const ATOR = {
  tipo: 'USUARIO' as const,
  userId: 'usr_f',
  nome: 'Caio (Flex)',
  email: 'caio@flex.test',
};
const ORIGEM = { area: 'PAINEL' as const, ip: '203.0.113.7', userAgent: 'teste' };

const AGORA = T0.toISOString();
/** Dia civil de Brasília de `T0` (12:00Z = 09:00 em Brasília). */
const HOJE = '2026-11-25';

function dia(deslocamento: number): string {
  return new Date(T0.getTime() + deslocamento * 86_400_000).toISOString().slice(0, 10);
}

function instante(deslocamento: number): string {
  return new Date(T0.getTime() + deslocamento * 86_400_000).toISOString();
}

// ---------------------------------------------------------------------------
// A massa conhecida
// ---------------------------------------------------------------------------

/**
 * Três empresas além das duas do cenário comum, e uma agulha:
 *
 *  | empresa | promovida  | estado hoje     | responsável comercial |
 *  |---------|------------|-----------------|-----------------------|
 *  | org_a   | 2026-11-10 | ATIVO           | Caio (usr_f)          |
 *  | org_b   | 2026-03-05 | ENCERRADO 20/11 | Caio (usr_f)          |
 *  | org_c   | 2025-12-01 | EM_IMPLANTACAO  | — (sem atribuição)    |
 *  | org_x   | 2026-02-01 | ATIVO, EXCLUÍDA | —                     |
 *
 * Assinaturas: org_a ATIVA 100.000; org_b ENCERRADA 80.000; org_c PENDENTE
 * 60.000; org_x ATIVA 999.999. Recorrente que cobra = 100.000 (só org_a).
 *
 * Faturas (competência 2026-11 salvo nota):
 *
 *  | id     | empresa | status  | vencimento | total   | pago   |
 *  |--------|---------|---------|------------|---------|--------|
 *  | inv_1  | org_a   | VENCIDA | hoje - 10  | 100.000 | 0      |
 *  | inv_2  | org_a   | PAGA    | hoje - 40  | 100.000 | 100.000|
 *  | inv_3  | org_c   | ABERTA  | hoje - 3   | 50.000  | 20.000 |
 *  | inv_4  | org_c   | ABERTA  | hoje + 5   | 50.000  | 0      |
 *  | inv_5  | org_x   | VENCIDA | hoje - 2   | 888.888 | 0      |
 *  | inv_6  | org_b   | RASCUNHO| hoje - 1   | 70.000  | 0      |
 *
 * Inadimplência = inv_1 (100.000) e inv_3 (saldo 30.000): duas faturas, dois
 * clientes, saldo 130.000, maior atraso 10 dias. inv_4 não venceu, inv_6 é
 * rascunho, inv_2 está paga e inv_5 é da excluída.
 *
 * Implantações: imp_a (org_a) CONCLUIDA, iniciada hoje-30 e concluída hoje-10
 * (20 dias), responsável usr_f, 3 itens com 1 pendente; imp_c (org_c)
 * EM_ANDAMENTO iniciada hoje-5, sem responsável; imp_x (org_x) CONCLUIDA.
 *
 * Chamados: tk_1 (org_a) ABERTO, aberto hoje-4, sem resposta, responsável
 * usr_f; tk_2 (org_a) FECHADO, aberto hoje-6, respondido 24 h depois, fechado
 * 48 h depois; tk_3 (org_x) ABERTO. Média de resposta = 24 h, 1 sem resposta.
 *
 * Infraestrutura: env_a (org_a, ATIVO) com dois recursos de 45.000 e 15.000;
 * env_c (org_c, INDISPONIVEL) sem recurso; env_x (org_x). Custo somado =
 * 60.000, e env_c entra na contagem com custo vazio.
 *
 * Rentabilidade no período inteiro: org_a receita 200.000 (inv_1 + inv_2) e
 * custo 60.000 → margem 140.000; org_b receita 0 (rascunho não conta) e custo
 * desconhecido → margem vazia; org_c receita 100.000 e custo desconhecido.
 */
async function massa(): Promise<Cenario> {
  const c = cenarioDuasEmpresas();
  const db = c.db;

  db.run(
    `INSERT INTO organizations (id, razao_social, nome_fantasia, cnpj, criado_em, atualizado_em)
     VALUES ('org_c', 'Gama Leilões Ltda', 'Gama', '33333333000193', ?, ?),
            ('org_x', 'Excluída Ltda', 'Excluída', '99999999000199', ?, ?)`,
    [AGORA, AGORA, AGORA, AGORA],
  );

  const promover = (id: string, desde: string, transicoes: Array<[string, string]>) => {
    // `cliente_desde` é instante, como a promoção real grava (ISO completo), e
    // não data civil: é dele que o relatório tira o dia de Brasília.
    db.run('UPDATE organizations SET cliente_desde = ?, atualizado_em = ? WHERE id = ?', [
      `${desde}T10:00:00.000Z`,
      AGORA,
      id,
    ]);
    let de = 'PROSPECT';
    for (const [para, quando] of transicoes) {
      db.run(
        `INSERT INTO organization_status_transicoes
           (id, organization_id, de, para, motivo, ator_user_id, ator_nome, origem_area,
            ocorrido_em, criado_em)
         VALUES (?, ?, ?, ?, ?, 'usr_f', 'Caio (Flex)', 'PAINEL', ?, ?)`,
        [
          `ost_${id}_${para}`,
          id,
          de,
          para,
          para === 'ENCERRADO' || para === 'SUSPENSO' ? 'Encerrado a pedido do cliente' : null,
          quando,
          AGORA,
        ],
      );
      db.run('UPDATE organizations SET status = ?, status_em = ? WHERE id = ?', [para, quando, id]);
      de = para;
    }
  };

  promover('org_a', '2026-11-10', [
    ['EM_IMPLANTACAO', '2026-11-10T10:00:00.000Z'],
    ['ATIVO', '2026-11-12T10:00:00.000Z'],
  ]);
  promover('org_b', '2026-03-05', [
    ['EM_IMPLANTACAO', '2026-03-05T10:00:00.000Z'],
    ['ATIVO', '2026-03-20T10:00:00.000Z'],
    ['ENCERRADO', '2026-11-20T10:00:00.000Z'],
  ]);
  promover('org_c', '2025-12-01', [['EM_IMPLANTACAO', '2025-12-01T10:00:00.000Z']]);
  promover('org_x', '2026-02-01', [
    ['EM_IMPLANTACAO', '2026-02-01T10:00:00.000Z'],
    ['ATIVO', '2026-02-10T10:00:00.000Z'],
  ]);

  // Responsável comercial vigente de org_a e org_b. A atribuição pede lead.
  db.run(
    `INSERT INTO leads
       (id, organization_id, protocolo, status, status_em, enviado_em, razao_social, cnpj,
        criado_em, atualizado_em)
     VALUES ('led_a', 'org_a', 'FX-led_a', 'GANHO', ?, ?, 'Alfa Leilões Ltda', '11111111000191', ?, ?),
            ('led_b', 'org_b', 'FX-led_b', 'GANHO', ?, ?, 'Beta Leilões Ltda', '22222222000192', ?, ?)`,
    [AGORA, AGORA, AGORA, AGORA, AGORA, AGORA, AGORA, AGORA],
  );
  db.run(
    `INSERT INTO lead_atribuicoes
       (id, organization_id, lead_id, responsavel_user_id, responsavel_nome, atribuida_em,
        criado_em, atualizado_em)
     VALUES ('atr_a', 'org_a', 'led_a', 'usr_f', 'Caio (Flex)', ?, ?, ?),
            ('atr_b', 'org_b', 'led_b', 'usr_f', 'Caio (Flex)', ?, ?, ?)`,
    [AGORA, AGORA, AGORA, AGORA, AGORA, AGORA],
  );

  // Assinaturas pelo caminho real: contrato vigente da fase 3, assinatura
  // nascida dele e estado andado por `mudarStatusDaAssinatura`. Os gatilhos de
  // `021_financeiro.sql` recusam `INSERT` direto, e com razão — cadastro não
  // gera cobrança.
  const CNPJ: Record<string, string> = {
    org_a: '11111111000191',
    org_b: '22222222000192',
    org_c: '33333333000193',
    org_x: '99999999000199',
  };
  const assinatura = async (
    org: string,
    status: 'PENDENTE' | 'ATIVA' | 'ENCERRADA',
    valor: number,
  ): Promise<void> => {
    const { contratoId } = await comContratoVigente(c, armazenamento, {
      organizacao: org,
      leadId: `led_rel_${org}`,
      cnpj: CNPJ[org],
      mensalidadeCentavos: valor,
    });
    const criada = criarAssinaturaDoContrato(
      c.db,
      c.ctxFlex,
      { contratoId, organizacao: org },
      { ator: ATOR, origem: ORIGEM, agora: new Date(T0.getTime() + 30 * 60_000) },
    );
    assert.equal(criada.ok, true, `assinatura de ${org}`);
    if (!criada.ok) throw new Error('assinatura não criada');

    const andar = (para: 'ATIVA' | 'ENCERRADA', minutos: number) => {
      const mudou = mudarStatusDaAssinatura(
        c.db,
        c.ctxFlex,
        { assinaturaId: criada.assinaturaId, para, organizacao: org },
        { ator: ATOR, origem: ORIGEM, agora: new Date(T0.getTime() + minutos * 60_000) },
      );
      assert.equal(mudou.ok, true, `${org} -> ${para}`);
    };
    if (status === 'ATIVA') andar('ATIVA', 60);
    if (status === 'ENCERRADA') {
      andar('ATIVA', 60);
      andar('ENCERRADA', 90);
    }
  };
  await assinatura('org_a', 'ATIVA', 100_000);
  await assinatura('org_b', 'ENCERRADA', 80_000);
  await assinatura('org_c', 'PENDENTE', 60_000);
  await assinatura('org_x', 'ATIVA', 999_999);

  // Faturas pelo caminho que o banco aceita: nascem RASCUNHO, ganham item e só
  // então abrem com o total conferido pelo gatilho de `021`; o pagamento entra
  // como `payments`, que é quem abate o valor pago. Fabricar status e total por
  // `INSERT` direto o banco recusa, e com razão.
  const fatura = (
    id: string,
    org: string,
    numero: string,
    estado: 'RASCUNHO' | 'ABERTA' | 'VENCIDA' | 'PAGA',
    vencimento: string,
    total: number,
    pago: number,
    competencia = '2026-11',
  ) => {
    let passo = 0;
    const proximo = () => new Date(T0.getTime() + (passo += 1000)).toISOString();

    db.run(
      `INSERT INTO invoices
         (id, organization_id, subscription_id, numero, competencia, status, status_em,
          vencimento_em, valor_total_centavos, valor_pago_centavos, criado_em, atualizado_em)
       VALUES (?, ?, NULL, ?, ?, 'RASCUNHO', ?, ?, 0, 0, ?, ?)`,
      [id, org, numero, competencia, AGORA, vencimento, AGORA, AGORA],
    );
    db.run(
      `INSERT INTO invoice_itens
         (id, organization_id, invoice_id, ordem, descricao, tipo_receita, quantidade,
          valor_unitario_centavos, criado_em)
       VALUES (?, ?, ?, 1, 'Item da massa da tarefa 7.8', 'MENSALIDADE', 1, ?, ?)`,
      [`${id}_i1`, org, id, total, AGORA],
    );
    if (estado === 'RASCUNHO') return;

    db.run(
      `UPDATE invoices SET status = 'ABERTA', status_em = ?, aberta_em = ?,
              valor_total_centavos = ?, atualizado_em = ? WHERE id = ?`,
      [proximo(), AGORA, total, AGORA, id],
    );

    if (pago > 0) {
      db.run(
        `INSERT INTO payments
           (id, organization_id, invoice_id, status, valor_centavos, meio, origem,
            justificativa, registrado_por_user_id, recebido_em, criado_em, atualizado_em)
         VALUES (?, ?, ?, 'RECEBIDO', ?, 'TRANSFERENCIA', 'MANUAL',
                 'Semeadura de teste da tarefa 7.8', 'usr_f', ?, ?, ?)`,
        [`${id}_p1`, org, id, pago, AGORA, AGORA, AGORA],
      );
      // `payments` registra a entrada; o abatimento na fatura é coluna própria,
      // conferida pelo gatilho de `021` contra a soma dos pagamentos.
      db.run(
        `UPDATE invoices SET valor_pago_centavos = ?, atualizado_em = ? WHERE id = ?`,
        [pago, AGORA, id],
      );
    }

    if (estado === 'PAGA') {
      db.run(
        `UPDATE invoices SET status = 'PAGA', status_em = ?, pago_em = ?, atualizado_em = ?
          WHERE id = ?`,
        [proximo(), AGORA, AGORA, id],
      );
      return;
    }
    if (estado === 'VENCIDA') {
      db.run(
        `UPDATE invoices SET status = 'VENCIDA', status_em = ?, atualizado_em = ? WHERE id = ?`,
        [proximo(), AGORA, id],
      );
    }
  };
  fatura('inv_1', 'org_a', '2026-0001', 'VENCIDA', dia(-10), 100_000, 0);
  fatura('inv_2', 'org_a', '2026-0002', 'PAGA', dia(-40), 100_000, 100_000);
  fatura('inv_3', 'org_c', '2026-0003', 'ABERTA', dia(-3), 50_000, 20_000);
  fatura('inv_4', 'org_c', '2026-0004', 'ABERTA', dia(5), 50_000, 0);
  fatura('inv_5', 'org_x', '2026-0005', 'VENCIDA', dia(-2), 888_888, 0);
  fatura('inv_6', 'org_b', '2026-0006', 'RASCUNHO', dia(-1), 70_000, 0);

  // Implantações e itens.
  const implantacao = (
    id: string,
    org: string,
    estado: string,
    iniciada: string | null,
    concluida: string | null,
    responsavel: string | null,
  ) => {
    db.run(
      `INSERT INTO implantacoes
         (id, organization_id, estado, responsavel_user_id, iniciada_em, concluida_em,
          criado_em, atualizado_em)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
      [id, org, estado, responsavel, iniciada, concluida, AGORA, AGORA],
    );
  };
  implantacao('imp_a', 'org_a', 'CONCLUIDA', instante(-30), instante(-10), 'usr_f');
  implantacao('imp_c', 'org_c', 'EM_ANDAMENTO', instante(-5), null, null);
  implantacao('imp_x', 'org_x', 'CONCLUIDA', instante(-30), instante(-20), 'usr_f');

  for (const [id, imp, org, concluido] of [
    ['iti_1', 'imp_a', 'org_a', instante(-20)],
    ['iti_2', 'imp_a', 'org_a', instante(-12)],
    ['iti_3', 'imp_a', 'org_a', null],
  ] as Array<[string, string, string, string | null]>) {
    db.run(
      `INSERT INTO implantacao_itens
         (id, organization_id, implantacao_id, titulo, responsavel, concluido_em,
          concluido_por_user_id, criado_em, atualizado_em)
       VALUES (?, ?, ?, ?, 'FLEX', ?, ?, ?, ?)`,
      [id, org, imp, `Item ${id}`, concluido, concluido ? 'usr_f' : null, AGORA, AGORA],
    );
  }

  // Chamados.
  const chamado = (
    id: string,
    org: string,
    status: string,
    aberto: string,
    resposta: string | null,
    fechado: string | null,
    responsavel: string | null,
  ) => {
    db.run(
      `INSERT INTO tickets
         (id, organization_id, codigo, categoria, assunto, descricao, prioridade, status,
          responsavel_user_id, aberto_em, primeira_resposta_em, fechado_em, atualizado_em)
       VALUES (?, ?, ?, 'TECNICO', ?, 'Descrição do chamado de teste', 'MEDIA', ?, ?, ?, ?, ?, ?)`,
      [
        id,
        org,
        `TK-${id}`,
        `Assunto de ${id}`,
        status,
        responsavel,
        aberto,
        resposta,
        fechado,
        AGORA,
      ],
    );
  };
  chamado('tk_1', 'org_a', 'ABERTO', instante(-4), null, null, 'usr_f');
  chamado('tk_2', 'org_a', 'FECHADO', instante(-6), instante(-5), instante(-4), 'usr_f');
  chamado('tk_3', 'org_x', 'ABERTO', instante(-1), null, null, null);

  // Infraestrutura.
  const infra = (id: string, org: string) => {
    db.run(
      `INSERT INTO infrastructures
         (id, organization_id, provedor, responsabilidade_financeira, vigencia_inicio,
          criado_em, atualizado_em)
       VALUES (?, ?, 'AWS', 'FATURADO_FLEX', '2026-01-01', ?, ?)`,
      [id, org, AGORA, AGORA],
    );
  };
  const ambiente = (id: string, org: string, infraId: string, status: string) => {
    db.run(
      `INSERT INTO environments
         (id, organization_id, infrastructure_id, nome, tipo, status, provedor, regiao,
          versao_sistema, responsavel_user_id, criado_em, atualizado_em)
       VALUES (?, ?, ?, ?, 'PRODUCAO', ?, 'AWS', 'sa-east-1', '2.0.0', 'usr_f', ?, ?)`,
      [id, org, infraId, `Ambiente ${id}`, status, AGORA, AGORA],
    );
  };
  const recurso = (id: string, org: string, env: string, custo: number | null) => {
    db.run(
      `INSERT INTO resources
         (id, organization_id, environment_id, tipo, rotulo, unidade,
          quantidade_contratada, custo_mensal_centavos, criado_em, atualizado_em)
       VALUES (?, ?, ?, 'VCPU', 'vCPU da aplicação', 'vCPU', 4, ?, ?, ?)`,
      [id, org, env, custo, AGORA, AGORA],
    );
  };
  infra('inf_a', 'org_a');
  infra('inf_c', 'org_c');
  infra('inf_x', 'org_x');
  ambiente('env_a', 'org_a', 'inf_a', 'ATIVO');
  ambiente('env_c', 'org_c', 'inf_c', 'INDISPONIVEL');
  ambiente('env_x', 'org_x', 'inf_x', 'ATIVO');
  recurso('rsc_1', 'org_a', 'env_a', 45_000);
  recurso('rsc_2', 'org_a', 'env_a', 15_000);
  recurso('rsc_x', 'org_x', 'env_x', 777_777);

  // A exclusão lógica vem depois de tudo: a agulha tem linha em cada tabela.
  db.run('UPDATE organizations SET excluido_em = ? WHERE id = ?', [AGORA, 'org_x']);

  return c;
}

/** Filtro sem recorte para um relatório. */
function filtro(relatorio: ChaveRelatorio, extra: Partial<FiltroGestao> = {}): FiltroGestao {
  return {
    relatorio,
    de: null,
    ate: null,
    cliente: null,
    status: null,
    responsavel: null,
    ...extra,
  };
}

/** Coluna por rótulo, para a asserção não depender da ordem das colunas. */
function coluna(
  montado: ReturnType<typeof montarRelatorio>,
  rotulo: string,
): number {
  const indice = montado.colunas.findIndex((c) => c.rotulo === rotulo);
  assert.ok(indice >= 0, `coluna ausente: ${rotulo}`);
  return indice;
}

function valores(montado: ReturnType<typeof montarRelatorio>, rotulo: string): unknown[] {
  const i = coluna(montado, rotulo);
  return montado.linhas.map((l) => l[i]?.valor);
}

function resumo(montado: ReturnType<typeof montarRelatorio>, rotulo: string): string {
  const item = montado.resumo.find((r) => r.rotulo === rotulo);
  assert.ok(item, `resumo ausente: ${rotulo}`);
  return item.valor;
}

// ---------------------------------------------------------------------------

describe('relatórios de gestão: os oito da seção 6.10', () => {
  test('cada relatório do catálogo monta tabela com coluna, linha e resumo', async () => {
    const c = await massa();
    for (const chave of CHAVES_RELATORIO) {
      const montado = montarRelatorio(c.db, c.ctxFlex, filtro(chave), T0);
      assert.equal(montado.definicao.chave, chave, chave);
      assert.ok(montado.colunas.length >= 4, `${chave}: colunas`);
      assert.ok(montado.resumo.length >= 1, `${chave}: resumo`);
      assert.equal(montado.referencia, HOJE, `${chave}: referência`);
      for (const linha of montado.linhas) {
        assert.equal(linha.length, montado.colunas.length, `${chave}: linha torta`);
      }
    }
  });

  test('carteira: os três clientes promovidos, com dias na carteira e responsável', async () => {
    const c = await massa();
    const m = montarRelatorio(c.db, c.ctxFlex, filtro('carteira'), T0);

    // Ordem: promoção mais recente primeiro — org_a (10/11/2026),
    // org_b (05/03/2026), org_c (01/12/2025).
    assert.deepEqual(valores(m, 'Cliente'), ['Alfa Leilões Ltda', 'Beta Leilões Ltda', 'Gama']);
    assert.equal(resumo(m, 'Clientes no recorte'), '3');
    assert.equal(resumo(m, 'Ativos'), '1');

    const linhaAlfa = m.linhas[0];
    assert.ok(linhaAlfa);
    assert.equal(linhaAlfa[coluna(m, 'Cliente')]?.valor, 'Alfa Leilões Ltda');
    // Promovida em 10/11, referência 25/11: 15 dias.
    assert.equal(linhaAlfa[coluna(m, 'Dias na carteira')]?.valor, 15);
    assert.equal(linhaAlfa[coluna(m, 'Responsável')]?.valor, 'Caio (Flex)');
    assert.equal(linhaAlfa[coluna(m, 'Assinaturas que cobram')]?.valor, 1);
  });

  test('carteira: a empresa excluída não aparece, nem com valor absurdo em cada tabela', async () => {
    const c = await massa();
    const m = montarRelatorio(c.db, c.ctxFlex, filtro('carteira'), T0);
    assert.ok(!valores(m, 'Cliente').includes('Excluída'));
  });

  test('receita recorrente: só assinatura que cobra entra no recorrente', async () => {
    const c = await massa();
    const m = montarRelatorio(c.db, c.ctxFlex, filtro('receita-recorrente'), T0);

    // Três assinaturas (a excluída fora), e o recorrente é só a de org_a.
    assert.equal(resumo(m, 'Assinaturas no recorte'), '3');
    assert.equal(resumo(m, 'Receita recorrente mensal'), 'R$ 1.000,00');
    assert.ok(!valores(m, 'Mensalidade').includes(999_999));
  });

  test('implantação: dias contados, média só das concluídas, item pendente somado', async () => {
    const c = await massa();
    const m = montarRelatorio(c.db, c.ctxFlex, filtro('implantacao'), T0);

    assert.equal(resumo(m, 'Implantações no recorte'), '2');
    assert.equal(resumo(m, 'Concluídas'), '1');
    // imp_a: iniciada hoje-30, concluída hoje-10 → 20 dias.
    assert.equal(resumo(m, 'Dias até concluir, em média'), '20');

    const alfa = m.linhas.find((l) => l[coluna(m, 'Cliente')]?.valor === 'Alfa Leilões Ltda');
    assert.ok(alfa);
    assert.equal(alfa[coluna(m, 'Itens')]?.valor, 3);
    assert.equal(alfa[coluna(m, 'Itens pendentes')]?.valor, 1);
    assert.equal(alfa[coluna(m, 'Dias')]?.valor, 20);

    // A em andamento conta do início até hoje, não até data nenhuma.
    const gama = m.linhas.find((l) => l[coluna(m, 'Cliente')]?.valor === 'Gama');
    assert.ok(gama);
    assert.equal(gama[coluna(m, 'Dias')]?.valor, 5);
    assert.equal(gama[coluna(m, 'Conclusão')]?.valor, null);
  });

  test('inadimplência: só o que venceu e deve, com saldo e maior atraso', async () => {
    const c = await massa();
    const m = montarRelatorio(c.db, c.ctxFlex, filtro('inadimplencia'), T0);

    assert.equal(resumo(m, 'Faturas vencidas'), '2');
    assert.equal(resumo(m, 'Clientes devedores'), '2');
    assert.equal(resumo(m, 'Saldo devedor'), 'R$ 1.300,00');
    assert.equal(resumo(m, 'Maior atraso'), '10 dias');

    const numeros = valores(m, 'Fatura');
    assert.deepEqual(numeros, ['2026-0001', '2026-0003']);
    // Rascunho, paga, a vencer e a da empresa excluída ficam fora.
    assert.ok(!numeros.includes('2026-0002'));
    assert.ok(!numeros.includes('2026-0004'));
    assert.ok(!numeros.includes('2026-0005'));
    assert.ok(!numeros.includes('2026-0006'));

    const parcial = m.linhas[1];
    assert.ok(parcial);
    assert.equal(parcial[coluna(m, 'Saldo devedor')]?.valor, 30_000);
  });

  test('churn: a saída vem da transição, com dias de vida e mensalidade encerrada', async () => {
    const c = await massa();
    const m = montarRelatorio(c.db, c.ctxFlex, filtro('churn'), T0);

    assert.equal(resumo(m, 'Encerramentos no recorte'), '1');
    assert.equal(resumo(m, 'Mensalidade que saiu'), 'R$ 800,00');

    const linha = m.linhas[0];
    assert.ok(linha);
    assert.equal(linha[coluna(m, 'Cliente')]?.valor, 'Beta Leilões Ltda');
    assert.equal(linha[coluna(m, 'Encerrado em')]?.valor, '2026-11-20');
    assert.equal(linha[coluna(m, 'Motivo')]?.valor, 'Encerrado a pedido do cliente');
    // 05/03 a 20/11 de 2026: 260 dias.
    assert.equal(linha[coluna(m, 'Dias de vida')]?.valor, 260);
  });

  test('chamados: horas até responder e até fechar, e sem resposta contado', async () => {
    const c = await massa();
    const m = montarRelatorio(c.db, c.ctxFlex, filtro('chamados'), T0);

    assert.equal(resumo(m, 'Chamados no recorte'), '2');
    assert.equal(resumo(m, 'Em aberto'), '1');
    assert.equal(resumo(m, 'Sem primeira resposta'), '1');
    assert.equal(resumo(m, 'Horas até a primeira resposta, em média'), '24');

    // O estado sai com o rótulo que o filtro mostra, não com a constante do
    // banco: a coluna e o seletor têm de dizer a mesma palavra.
    const fechado = m.linhas.find((l) => l[coluna(m, 'Estado')]?.valor === 'Fechado');
    assert.ok(fechado);
    assert.equal(fechado[coluna(m, 'Horas até responder')]?.valor, 24);
    assert.equal(fechado[coluna(m, 'Horas até fechar')]?.valor, 48);

    const aberto = m.linhas.find((l) => l[coluna(m, 'Estado')]?.valor === 'Aberto');
    assert.ok(aberto);
    assert.equal(aberto[coluna(m, 'Horas até responder')]?.valor, null);
  });

  test('infraestrutura: custo somado só dos ambientes que têm custo, e o rodapé diz', async () => {
    const c = await massa();
    const m = montarRelatorio(c.db, c.ctxFlex, filtro('infraestrutura'), T0);

    assert.equal(resumo(m, 'Ambientes no recorte'), '2');
    assert.equal(resumo(m, 'Indisponíveis'), '1');
    assert.equal(resumo(m, 'Custo mensal somado'), 'R$ 600,00');

    const detalhe = m.resumo.find((r) => r.rotulo === 'Custo mensal somado')?.detalhe ?? '';
    assert.match(detalhe, /1 de 2/);

    const semCusto = m.linhas.find((l) => l[coluna(m, 'Cliente')]?.valor === 'Gama');
    assert.ok(semCusto);
    // Ambiente sem recurso não vira custo zero: a célula fica vazia.
    assert.equal(semCusto[coluna(m, 'Custo mensal')]?.valor, null);
  });

  test('rentabilidade: margem vazia quando o custo é desconhecido', async () => {
    const c = await massa();
    const m = montarRelatorio(c.db, c.ctxFlex, filtro('rentabilidade'), T0);

    assert.equal(resumo(m, 'Clientes no recorte'), '3');
    // org_a 200.000 + org_c 100.000; o rascunho de org_b não conta.
    assert.equal(resumo(m, 'Receita faturada'), 'R$ 3.000,00');
    assert.equal(resumo(m, 'Custo mensal de infraestrutura'), 'R$ 600,00');

    const alfa = m.linhas.find((l) => l[coluna(m, 'Cliente')]?.valor === 'Alfa Leilões Ltda');
    assert.ok(alfa);
    assert.equal(alfa[coluna(m, 'Receita faturada')]?.valor, 200_000);
    assert.equal(alfa[coluna(m, 'Custo mensal de infraestrutura')]?.valor, 60_000);
    assert.equal(alfa[coluna(m, 'Margem')]?.valor, 140_000);

    const beta = m.linhas.find((l) => l[coluna(m, 'Cliente')]?.valor === 'Beta Leilões Ltda');
    assert.ok(beta);
    assert.equal(beta[coluna(m, 'Receita faturada')]?.valor, 0);
    assert.equal(beta[coluna(m, 'Custo mensal de infraestrutura')]?.valor, null);
    assert.equal(beta[coluna(m, 'Margem')]?.valor, null);
  });
});

describe('relatórios de gestão: permissão e escopo', () => {
  test('usuário de empresa não abre relatório nenhum, nem com a permissão da área', async () => {
    const c = await massa();
    for (const chave of CHAVES_RELATORIO) {
      assert.throws(
        () => montarRelatorio(c.db, c.ctxClienteA, filtro(chave), T0),
        EscopoIncorretoError,
        chave,
      );
    }
  });

  test('relatório financeiro exige financeiro.ler, e o comercial não entra', async () => {
    const c = await massa();
    const comercial = ctxComPapel(c.db, 'COMERCIAL');
    const financeiros: ChaveRelatorio[] = [
      'receita-recorrente',
      'inadimplencia',
      'rentabilidade',
    ];
    for (const chave of financeiros) {
      assert.ok(
        RELATORIOS[chave].permissoes.includes('financeiro.ler'),
        `${chave} deveria exigir financeiro.ler`,
      );
      assert.throws(
        () => montarRelatorio(c.db, comercial, filtro(chave), T0),
        PermissaoNegadaError,
        chave,
      );
    }
    // E o mesmo papel abre o que é da área dele.
    const carteira = montarRelatorio(c.db, comercial, filtro('carteira'), T0);
    assert.equal(resumo(carteira, 'Clientes no recorte'), '3');
  });

  test('relatório de suporte exige suporte.ler e o de infraestrutura exige infra.ler', async () => {
    const c = await massa();
    const financeiro = ctxComPapel(c.db, 'FINANCEIRO');
    assert.throws(
      () => montarRelatorio(c.db, financeiro, filtro('chamados'), T0),
      PermissaoNegadaError,
    );
    assert.throws(
      () => montarRelatorio(c.db, financeiro, filtro('infraestrutura'), T0),
      PermissaoNegadaError,
    );
  });

  test('as listas dos filtros têm guarda própria', async () => {
    const c = await massa();
    assert.throws(() => clientesDoFiltro(c.db, c.ctxClienteA), EscopoIncorretoError);
    assert.throws(() => responsaveisDoFiltro(c.db, c.ctxClienteA), EscopoIncorretoError);

    const clientes = clientesDoFiltro(c.db, c.ctxFlex);
    assert.deepEqual(
      clientes.map((o) => o.id),
      ['org_a', 'org_b', 'org_c'],
    );
    const responsaveis = responsaveisDoFiltro(c.db, c.ctxFlex);
    assert.deepEqual(
      responsaveis.map((o) => o.id),
      ['usr_f'],
    );
  });
});

describe('relatórios de gestão: os quatro filtros da seção 6.10', () => {
  test('período recorta pela data que o relatório declara', async () => {
    const c = await massa();
    // Carteira pela promoção: só org_a entrou em novembro de 2026.
    const novembro = montarRelatorio(
      c.db,
      c.ctxFlex,
      filtro('carteira', { de: '2026-11-01', ate: '2026-11-30' }),
      T0,
    );
    assert.deepEqual(valores(novembro, 'Cliente'), ['Alfa Leilões Ltda']);

    // Inadimplência pelo vencimento: inv_1 venceu em hoje-10, inv_3 em hoje-3.
    const recente = montarRelatorio(
      c.db,
      c.ctxFlex,
      filtro('inadimplencia', { de: dia(-5) }),
      T0,
    );
    assert.deepEqual(valores(recente, 'Fatura'), ['2026-0003']);
  });

  test('cliente recorta, e cliente inexistente devolve lista vazia sem erro', async () => {
    const c = await massa();
    const so = montarRelatorio(c.db, c.ctxFlex, filtro('carteira', { cliente: 'org_c' }), T0);
    assert.deepEqual(valores(so, 'Cliente'), ['Gama']);
    assert.equal(resumo(so, 'Clientes no recorte'), '1');

    const nenhum = montarRelatorio(
      c.db,
      c.ctxFlex,
      filtro('carteira', { cliente: 'org_inexistente' }),
      T0,
    );
    assert.equal(nenhum.linhas.length, 0);
    assert.equal(resumo(nenhum, 'Clientes no recorte'), '0');
  });

  test('a empresa excluída não volta nem sendo pedida pelo id', async () => {
    const c = await massa();
    for (const chave of CHAVES_RELATORIO) {
      const m = montarRelatorio(c.db, c.ctxFlex, filtro(chave, { cliente: 'org_x' }), T0);
      assert.equal(m.linhas.length, 0, chave);
    }
  });

  test('status recorta pelo vocabulário do próprio relatório', async () => {
    const c = await massa();
    const ativos = montarRelatorio(c.db, c.ctxFlex, filtro('carteira', { status: 'ATIVO' }), T0);
    assert.deepEqual(valores(ativos, 'Cliente'), ['Alfa Leilões Ltda']);

    const emAndamento = montarRelatorio(
      c.db,
      c.ctxFlex,
      filtro('implantacao', { status: 'EM_ANDAMENTO' }),
      T0,
    );
    assert.deepEqual(valores(emAndamento, 'Cliente'), ['Gama']);
  });

  test('responsável recorta pelo responsável do objeto, ou pelo comercial da empresa', async () => {
    const c = await massa();
    // Chamados: responsável do chamado.
    const meus = montarRelatorio(
      c.db,
      c.ctxFlex,
      filtro('chamados', { responsavel: 'usr_f' }),
      T0,
    );
    assert.equal(meus.linhas.length, 2);

    // Carteira: responsável comercial vigente — org_c não tem atribuição.
    const carteira = montarRelatorio(
      c.db,
      c.ctxFlex,
      filtro('carteira', { responsavel: 'usr_f' }),
      T0,
    );
    assert.deepEqual(
      valores(carteira, 'Cliente').sort(),
      ['Alfa Leilões Ltda', 'Beta Leilões Ltda'],
    );

    // Responsável que não responde por nada devolve vazio, não a lista inteira.
    const ninguem = montarRelatorio(
      c.db,
      c.ctxFlex,
      filtro('carteira', { responsavel: 'usr_a' }),
      T0,
    );
    assert.equal(ninguem.linhas.length, 0);
  });
});

describe('relatórios de gestão: leitura do filtro na URL', () => {
  test('relatório desconhecido cai no padrão e status de outro relatório é descartado', () => {
    const f = filtroDeGestao({ relatorio: 'inventado', status: 'VENCIDA' });
    assert.equal(f.relatorio, RELATORIO_PADRAO);
    assert.equal(f.status, null);
  });

  test('status do relatório pedido é aceito', () => {
    const f = filtroDeGestao({ relatorio: 'inadimplencia', status: 'VENCIDA' });
    assert.equal(f.relatorio, 'inadimplencia');
    assert.equal(f.status, 'VENCIDA');
  });

  test('data inválida é descartada e faixa invertida é endireitada', () => {
    assert.equal(filtroDeGestao({ de: '2026-02-30' }).de, null);
    assert.equal(filtroDeGestao({ de: '25/11/2026' }).de, null);
    assert.equal(filtroDeGestao({ de: '2026-02-29' }).de, null);
    assert.equal(filtroDeGestao({ de: '2024-02-29' }).de, '2024-02-29');

    const f = filtroDeGestao({ de: '2026-03-01', ate: '2026-01-01' });
    assert.equal(f.de, '2026-01-01');
    assert.equal(f.ate, '2026-03-01');
  });

  test('id com caractere fora do formato é descartado', () => {
    assert.equal(filtroDeGestao({ cliente: "org_a' OR 1=1 --" }).cliente, null);
    assert.equal(filtroDeGestao({ responsavel: 'a'.repeat(65) }).responsavel, null);
    assert.equal(filtroDeGestao({ cliente: 'org_a' }).cliente, 'org_a');
  });

  test('parâmetro repetido na URL usa o primeiro valor', () => {
    const f = filtroDeGestao({ cliente: ['org_a', 'org_b'] });
    assert.equal(f.cliente, 'org_a');
  });

  test('a URL leva só o que difere do padrão, e a ida e volta fecha', () => {
    assert.equal(urlDeGestao({ relatorio: RELATORIO_PADRAO }), '/admin/relatorios');
    const url = urlDeGestao({
      relatorio: 'inadimplencia',
      de: '2026-01-01',
      cliente: 'org_a',
      status: 'VENCIDA',
    });
    assert.equal(
      url,
      '/admin/relatorios?relatorio=inadimplencia&de=2026-01-01&cliente=org_a&status=VENCIDA',
    );
    const params = Object.fromEntries(new URL(`http://x${url}`).searchParams);
    const volta = filtroDeGestao(params);
    assert.equal(volta.relatorio, 'inadimplencia');
    assert.equal(volta.de, '2026-01-01');
    assert.equal(volta.cliente, 'org_a');
    assert.equal(volta.status, 'VENCIDA');
    assert.equal(semRecorte(volta), false);
  });

  test('sem parâmetro nenhum, o filtro não tem recorte', () => {
    assert.equal(semRecorte(filtroDeGestao({})), true);
  });

  test('o catálogo descreve período, status e responsável de cada relatório', () => {
    for (const chave of CHAVES_RELATORIO) {
      const d = definicaoDoRelatorio(chave);
      assert.ok(d.titulo.length > 0, chave);
      assert.ok(d.resposta.length > 0, chave);
      assert.ok(d.periodo.length > 0, chave);
      assert.ok(d.responsavel.length > 0, chave);
      assert.ok(d.permissoes.includes('relatorio.ler'), chave);
      // Relatório com status declarado tem vocabulário, e vice-versa.
      assert.equal(d.status.length > 0, d.statusDisponiveis.length > 0, chave);
    }
  });
});

// ---------------------------------------------------------------------------
// Regressões da tarefa 7.8 (cada uma de um defeito achado por sonda)
// ---------------------------------------------------------------------------

/** Promove a empresa a cliente num instante do dia indicado. */
function promoverEm(c: Cenario, id: string, desde: string): void {
  c.db.run('UPDATE organizations SET cliente_desde = ?, atualizado_em = ? WHERE id = ?', [
    `${desde}T10:00:00.000Z`,
    AGORA,
    id,
  ]);
}

/** Fatura que nasce RASCUNHO, ganha item e abre, pelo caminho que o banco aceita. */
function faturaAberta(
  c: Cenario,
  id: string,
  org: string,
  numero: string,
  vencimento: string,
  total: number,
  competencia = '2026-11',
): void {
  c.db.run(
    `INSERT INTO invoices (id, organization_id, subscription_id, numero, competencia, status,
       status_em, vencimento_em, valor_total_centavos, valor_pago_centavos, criado_em, atualizado_em)
     VALUES (?, ?, NULL, ?, ?, 'RASCUNHO', ?, ?, 0, 0, ?, ?)`,
    [id, org, numero, competencia, AGORA, vencimento, AGORA, AGORA],
  );
  c.db.run(
    `INSERT INTO invoice_itens (id, organization_id, invoice_id, ordem, descricao, tipo_receita,
       quantidade, valor_unitario_centavos, criado_em)
     VALUES (?, ?, ?, 1, 'Mensalidade', 'MENSALIDADE', 1, ?, ?)`,
    [`${id}_i1`, org, id, total, AGORA],
  );
  c.db.run(
    `UPDATE invoices SET status = 'ABERTA', status_em = ?, aberta_em = ?,
       valor_total_centavos = ?, atualizado_em = ? WHERE id = ?`,
    [instante(0.001), AGORA, total, AGORA, id],
  );
}

describe('relatórios de gestão: regressões da 7.8', () => {
  test('fatura que o banco marcou VENCIDA entra, mesmo com vencimento ainda no futuro', () => {
    const c = cenarioDuasEmpresas();
    promoverEm(c, 'org_a', '2026-01-01');
    // Vence amanhã, do ponto de vista do relatório (hoje = 2026-11-25).
    faturaAberta(c, 'inv_1', 'org_a', 'S-0001', dia(1), 100_000);
    // A rodada de vencimento recebe `hoje` por parâmetro e pode rodar com um dia
    // de diferença do relógio que o relatório lê: a fatura fica VENCIDA no banco
    // com a data ainda no futuro. É o caso que `situacaoDaFatura` resolve pela
    // coluna, e o relatório tem de dizer o mesmo que o financeiro.
    const rodada = marcarFaturasVencidas(
      c.db,
      c.ctxFlex,
      { hoje: dia(2), organizacao: 'org_a' },
      { ator: ATOR, origem: ORIGEM, agora: new Date(T0.getTime() + 60_000) },
    );
    assert.deepEqual(rodada.vencidas, ['inv_1']);

    const montado = montarRelatorio(c.db, c.ctxFlex, filtro('inadimplencia'), T0);
    assert.equal(resumo(montado, 'Faturas vencidas'), '1');
    assert.equal(resumo(montado, 'Saldo devedor'), 'R$ 1.000,00');
    // Piso de 1 dia, igual a `atrasoDaFatura`: nunca "0 dias de atraso".
    assert.equal(resumo(montado, 'Maior atraso'), '1 dias');
    assert.deepEqual(valores(montado, 'Atraso em dias'), [1]);
  });

  test('duas empresas de mesma razão social são dois devedores', () => {
    const c = cenarioDuasEmpresas();
    c.db.run(
      `INSERT INTO organizations (id, razao_social, cnpj, criado_em, atualizado_em)
       VALUES ('org_d', 'Alfa Leiloes Ltda', '44444444000194', ?, ?)`,
      [AGORA, AGORA],
    );
    c.db.run("UPDATE organizations SET razao_social = 'Alfa Leiloes Ltda' WHERE id = 'org_a'");
    promoverEm(c, 'org_a', '2026-01-01');
    promoverEm(c, 'org_d', '2026-01-01');
    faturaAberta(c, 'inv_a', 'org_a', 'S-0001', dia(-10), 100_000);
    faturaAberta(c, 'inv_d', 'org_d', 'S-0002', dia(-10), 100_000);

    const montado = montarRelatorio(c.db, c.ctxFlex, filtro('inadimplencia'), T0);
    assert.equal(resumo(montado, 'Faturas vencidas'), '2');
    assert.equal(resumo(montado, 'Clientes devedores'), '2');
  });

  test('recurso de ambiente apagado não entra no custo da rentabilidade', () => {
    const c = cenarioDuasEmpresas();
    promoverEm(c, 'org_a', '2026-01-01');
    c.db.run(
      `INSERT INTO infrastructures (id, organization_id, provedor, responsabilidade_financeira,
         vigencia_inicio, criado_em, atualizado_em)
       VALUES ('inf_a', 'org_a', 'AWS', 'FATURADO_FLEX', '2026-01-01', ?, ?)`,
      [AGORA, AGORA],
    );
    for (const [id, nome] of [
      ['env_1', 'Vivo'],
      ['env_2', 'Apagado'],
    ] as const) {
      c.db.run(
        `INSERT INTO environments (id, organization_id, infrastructure_id, nome, tipo, status,
           provedor, regiao, versao_sistema, responsavel_user_id, criado_em, atualizado_em)
         VALUES (?, 'org_a', 'inf_a', ?, 'PRODUCAO', 'ATIVO', 'AWS', 'sa-east-1', '2.0.0', 'usr_f', ?, ?)`,
        [id, nome, AGORA, AGORA],
      );
    }
    for (const [id, ambiente, custo] of [
      ['rsc_1', 'env_1', 10_000],
      ['rsc_2', 'env_2', 90_000],
    ] as const) {
      c.db.run(
        `INSERT INTO resources (id, organization_id, environment_id, tipo, rotulo, unidade,
           quantidade_contratada, custo_mensal_centavos, criado_em, atualizado_em)
         VALUES (?, 'org_a', ?, 'VCPU', 'vCPU', 'vCPU', 4, ?, ?, ?)`,
        [id, ambiente, custo, AGORA, AGORA],
      );
    }
    c.db.run('UPDATE environments SET excluido_em = ? WHERE id = ?', [AGORA, 'env_2']);

    const infraestrutura = montarRelatorio(c.db, c.ctxFlex, filtro('infraestrutura'), T0);
    const rentabilidade = montarRelatorio(c.db, c.ctxFlex, filtro('rentabilidade'), T0);
    assert.equal(resumo(infraestrutura, 'Custo mensal somado'), 'R$ 100,00');
    // As duas telas leem o mesmo parque: elas têm de dizer o mesmo custo.
    assert.equal(
      resumo(rentabilidade, 'Custo mensal de infraestrutura'),
      resumo(infraestrutura, 'Custo mensal somado'),
    );
  });

  test('empresa encerrada duas vezes conta a mensalidade uma vez', async () => {
    const c = cenarioDuasEmpresas();
    promoverEm(c, 'org_a', '2026-01-01');
    // Assinatura pelo caminho real: contrato vigente, assinatura nascida dele e
    // estado andado por `mudarStatusDaAssinatura`. Os gatilhos de
    // `021_financeiro.sql` recusam `INSERT` direto, e com razão.
    const { contratoId } = await comContratoVigente(c, armazenamento, {
      organizacao: 'org_a',
      leadId: 'led_churn_a',
      mensalidadeCentavos: 80_000,
    });
    const criada = criarAssinaturaDoContrato(
      c.db,
      c.ctxFlex,
      { contratoId, organizacao: 'org_a' },
      { ator: ATOR, origem: ORIGEM, agora: new Date(T0.getTime() + 30 * 60_000) },
    );
    assert.equal(criada.ok, true);
    if (!criada.ok) throw new Error('assinatura não criada');
    for (const [para, minutos] of [
      ['ATIVA', 60],
      ['ENCERRADA', 90],
    ] as const) {
      const mudou = mudarStatusDaAssinatura(
        c.db,
        c.ctxFlex,
        { assinaturaId: criada.assinaturaId, para, organizacao: 'org_a' },
        { ator: ATOR, origem: ORIGEM, agora: new Date(T0.getTime() + minutos * 60_000) },
      );
      assert.equal(mudou.ok, true, para);
    }

    const andar = (id: string, de: string, para: string, quando: string) => {
      c.db.run(
        `INSERT INTO organization_status_transicoes (id, organization_id, de, para, motivo,
           ator_user_id, ator_nome, origem_area, ocorrido_em, criado_em)
         VALUES (?, 'org_a', ?, ?, 'motivo', 'usr_f', 'Caio (Flex)', 'PAINEL', ?, ?)`,
        [id, de, para, quando, AGORA],
      );
      c.db.run('UPDATE organizations SET status = ?, status_em = ? WHERE id = ?', [
        para,
        quando,
        'org_a',
      ]);
    };
    // Encerrou em março, voltou em maio e encerrou de novo em setembro.
    andar('t0', 'PROSPECT', 'EM_IMPLANTACAO', '2026-01-02T10:00:00.000Z');
    andar('t1', 'EM_IMPLANTACAO', 'ATIVO', '2026-02-02T10:00:00.000Z');
    andar('t2', 'ATIVO', 'ENCERRADO', '2026-03-10T10:00:00.000Z');
    andar('t3', 'ENCERRADO', 'ATIVO', '2026-05-10T10:00:00.000Z');
    andar('t4', 'ATIVO', 'ENCERRADO', '2026-09-10T10:00:00.000Z');

    const montado = montarRelatorio(c.db, c.ctxFlex, filtro('churn'), T0);
    // As duas saídas aparecem (a coluna `status` perdeu a de março; a trilha não).
    assert.equal(resumo(montado, 'Encerramentos no recorte'), '2');
    // Mas o dinheiro que saiu é o da empresa, contado uma vez.
    assert.equal(resumo(montado, 'Mensalidade que saiu'), 'R$ 800,00');
  });
});

describe('relatórios de gestão: regressões da revisão da 7.8', () => {
  test('cliente_desde gravado em data civil não volta um dia nem some do recorte', () => {
    const c = cenarioDuasEmpresas();
    // A coluna guarda as duas formas (instante e data civil de dez caracteres),
    // e `lib/metricas/carteira.ts` conta esta empresa como entrada de novembro.
    // Deslocar a data civil em -3 h devolveria 31/10 e tiraria a empresa do
    // recorte do mês: o relatório passaria a contradizer as métricas.
    c.db.run("UPDATE organizations SET cliente_desde = '2026-11-01' WHERE id = 'org_a'");

    const montado = montarRelatorio(c.db, c.ctxFlex, filtro('carteira'), T0);
    const desde = valores(montado, 'Cliente desde');
    assert.deepEqual(desde, ['2026-11-01']);

    const recortado = montarRelatorio(
      c.db,
      c.ctxFlex,
      filtro('carteira', { de: '2026-11-01', ate: '2026-11-30' }),
      T0,
    );
    assert.equal(recortado.linhas.length, 1);
  });

  test('fatura com pagamento parcial só está atrasada pela data, como no financeiro', () => {
    const c = cenarioDuasEmpresas();
    promoverEm(c, 'org_a', '2026-01-01');
    // Vence amanhã, e já entrou parte do dinheiro.
    faturaAberta(c, 'inv_1', 'org_a', 'S-0001', dia(1), 100_000);
    c.db.run(
      `INSERT INTO payments
         (id, organization_id, invoice_id, status, valor_centavos, meio, origem,
          justificativa, registrado_por_user_id, recebido_em, criado_em, atualizado_em)
       VALUES ('pay_1', 'org_a', 'inv_1', 'RECEBIDO', 40000, 'TRANSFERENCIA', 'MANUAL',
               'Entrada parcial da regressão', 'usr_f', ?, ?, ?)`,
      [AGORA, AGORA, AGORA],
    );
    c.db.run('UPDATE invoices SET valor_pago_centavos = 40000, atualizado_em = ? WHERE id = ?', [
      AGORA,
      'inv_1',
    ]);
    // A rodada roda um dia à frente e marca a coluna como VENCIDA.
    marcarFaturasVencidas(
      c.db,
      c.ctxFlex,
      { hoje: dia(2), organizacao: 'org_a' },
      { ator: ATOR, origem: ORIGEM, agora: new Date(T0.getTime() + 60_000) },
    );

    // O financeiro chama esta fatura de PARCIAL, e PARCIAL só atrasa pela data:
    // a inadimplência tem de dizer o mesmo, e não "1 fatura vencida".
    const montado = montarRelatorio(c.db, c.ctxFlex, filtro('inadimplencia'), T0);
    assert.equal(resumo(montado, 'Faturas vencidas'), '0');
    assert.equal(resumo(montado, 'Saldo devedor'), 'R$ 0,00');
    assert.equal(montado.linhas.length, 0);
  });

  test('cliente sem custo registrado não vira margem cheia no resumo da rentabilidade', () => {
    const c = cenarioDuasEmpresas();
    promoverEm(c, 'org_a', '2026-01-01');
    faturaAberta(c, 'inv_1', 'org_a', 'S-0001', dia(-10), 100_000);

    const montado = montarRelatorio(c.db, c.ctxFlex, filtro('rentabilidade'), T0);
    // A célula da linha se recusa a inventar margem; o resumo tem de se recusar
    // também, em vez de somar custo nulo como zero.
    assert.deepEqual(valores(montado, 'Margem'), [null]);
    assert.equal(resumo(montado, 'Margem'), 'nenhum cliente com custo registrado');
    assert.equal(resumo(montado, 'Receita faturada'), 'R$ 1.000,00');
  });
});
