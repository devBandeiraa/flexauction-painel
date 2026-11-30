/**
 * Tarefa 7.4: os indicadores do dashboard executivo (seção 6.1) verificados
 * contra **uma** massa conhecida, atravessando as três visões de uma vez.
 *
 * Cobertura deste arquivo, para não prometer o que ele não faz: composição da
 * carteira, entradas e saídas do mês, ticket médio, MRR/ARR, faturado por tipo,
 * contas em aberto e inadimplência, previsão, contratos a vencer por faixa,
 * chamados abertos com SLA, parque de ambientes e atualizações pendentes. A
 * série mensal inteira, o churn, as renovações e os incidentes por severidade
 * seguem cobertos nos arquivos por módulo, que têm massa própria para eles.
 *
 * Por que um arquivo além de `carteira.test.ts`, `receita.test.ts` e
 * `operacional.test.ts`: lá cada módulo tem a sua massa, montada para a sua
 * pergunta. Nenhum deles vê o que a tela mostra — os três blocos lado a lado,
 * lidos do **mesmo** banco no mesmo instante. O defeito que só aparece aqui é o
 * da incoerência entre blocos: dois universos diferentes de "assinatura que
 * cobra", uma empresa excluída que some de um bloco e sobra em outro, uma
 * referência de data que não é a mesma nos três.
 *
 * Regra do arquivo: o número esperado é calculado à mão na tabela da massa e
 * escrito como literal no `assert`. Onde a asserção compara dois blocos, ela
 * compara o que a seção 6.1 promete ser igual — nunca recalcula a métrica com a
 * expressão do código.
 */
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { cenarioDuasEmpresas, ctxComPapel, T0, type Cenario } from '../ajuda/cenario.ts';
import { comContratoVigente } from '../ajuda/contrato-ativo.ts';
import { criarArmazenamentoLocal } from '../../lib/integracoes/armazenamento/index.ts';
import type { Banco } from '../../lib/db/driver.ts';
import { EscopoIncorretoError } from '../../lib/auth/rbac.ts';
import {
  criarAssinaturaDoContrato,
  mudarStatusDaAssinatura,
} from '../../lib/financeiro/assinaturas.ts';
import { visaoDaCarteira } from '../../lib/metricas/carteira.ts';
import { visaoDaReceita } from '../../lib/metricas/receita.ts';
import { visaoDaOperacao } from '../../lib/metricas/operacional.ts';

const armazenamento = criarArmazenamentoLocal({
  raiz: mkdtempSync(join(tmpdir(), 'flex-visao-exec-')),
});

const ATOR = {
  tipo: 'USUARIO' as const,
  userId: 'usr_f',
  nome: 'Equipe Flex',
  email: 'caio@flex.test',
};
const ORIGEM = { area: 'PAINEL' as const, ip: '203.0.113.7', userAgent: 'teste' };

/** 25/11/2026, o `T0` do cenário comum. Competência de referência: 2026-11. */
const REFERENCIA = T0;
const AGORA = T0.toISOString();

/**
 * Data civil a N dias da referência.
 *
 * Toma o dia **UTC**, que coincide com o dia civil de Brasília porque `T0` é
 * 12:00Z. Quem mudar `T0` para uma hora da madrugada ou da noite tem de revisar
 * as expectativas deste arquivo: elas deslocariam um dia.
 */
function dia(deslocamento: number): string {
  return new Date(REFERENCIA.getTime() + deslocamento * 86_400_000).toISOString().slice(0, 10);
}

/** Instante a N dias da referência. */
function instante(deslocamento: number): string {
  return new Date(REFERENCIA.getTime() + deslocamento * 86_400_000).toISOString();
}

// ---------------------------------------------------------------------------
// A massa conhecida
// ---------------------------------------------------------------------------

/**
 * Seis empresas, uma só massa, os três blocos da tela:
 *
 *  | empresa | promovida  | estado hoje     | assinatura    | contrato fim | faturas                           |
 *  |---------|------------|-----------------|---------------|--------------|-----------------------------------|
 *  | org_a   | 2026-11-10 | ATIVO           | ATIVA 100.000 | hoje + 10    | 100.000 a vencer, 100.000 vencida |
 *  | org_b   | 2026-03-05 | ENCERRADO 20/11 | —             | hoje + 200   | 200.000 paga (implantação)        |
 *  | org_c   | 2025-12-01 | EM_IMPLANTACAO  | ATIVA  60.000 | hoje + 45    | 50.000 paga (adicional)           |
 *  | org_d   | 2026-06-01 | SUSPENSO        | —             | —            | 50.000 vencida                    |
 *  | org_e   | nunca      | PROSPECT        | ATIVA  30.000 | padrão (24 m)| —                                 |
 *  | org_f   | 2026-02-01 | ATIVO, EXCLUÍDA | ATIVA 999.999 | padrão       | 888.888 aberta                    |
 *
 * As duas agulhas que só este arquivo enxerga:
 *
 *  - **org_e**, nunca promovida, tem assinatura que cobra, chamado e ambiente.
 *    Ela entra no MRR e na operação (universo "empresa não excluída", D-397) e
 *    **não** entra na carteira nem no ticket médio (universo "cliente
 *    promovido", D-393). A diferença entre os dois universos é exatamente a
 *    mensalidade dela, e está escrita em um `assert`.
 *  - **org_f**, excluída logicamente, tem um valor absurdo em cada tabela
 *    (999.999 de mensalidade, 888.888 em aberto, chamado crítico, ambiente
 *    desatualizado, incidente aberto). Qualquer bloco que a conte denuncia na
 *    hora, e nenhum número dela pode aparecer em nenhuma das três visões.
 *
 * Chamados (todos de categoria TECNICO):
 *
 *  | id    | empresa | status         | prioridade | aberto há | 1ª resposta | resp. |
 *  |-------|---------|----------------|------------|-----------|-------------|-------|
 *  | tk_v1 | org_a   | ABERTO         | CRITICA    | 5 dias    | não         | não   |
 *  | tk_v2 | org_a   | EM_ATENDIMENTO | MEDIA      | 1 dia     | sim         | sim   |
 *  | tk_v3 | org_a   | ABERTO         | null       | 3 dias    | não         | não   |
 *  | tk_v4 | org_a   | RESOLVIDO      | ALTA       | 6 dias    | sim         | sim   |
 *  | tk_v5 | org_e   | ABERTO         | ALTA       | 4,8 horas | sim         | sim   |
 *  | tk_v6 | org_f   | ABERTO         | CRITICA    | 30 dias   | não         | não   |
 *  | tk_v7 | org_a   | EM_ATENDIMENTO | MEDIA      | 1,8 dias  | sim         | sim   |
 *
 * Então: 5 abertos (tk_v1, tk_v2, tk_v3, tk_v5, tk_v7), 1 sem classificação, 2
 * sem responsável, 2 sem primeira resposta, mais antigo aberto há 5 dias, 1
 * encerrado no mês (tk_v4, fechado há 2 dias) e tk_v6 fora de tudo.
 *
 * SLA pela política padrão do seed de `104` (CRITICA 60/240 min, ALTA 240/1440,
 * MEDIA 480/2880) e pela fração de alerta de 25 %:
 *
 *  - tk_v1: CRITICA sem resposta há 5 dias — **ESTOURADO**.
 *  - tk_v3: sem prioridade, logo sem prazo — **sem SLA definido**.
 *  - tk_v7: MEDIA respondida em 1,2 h; resolução vence em 2880 min e faltam
 *    288 min, menos que os 720 do alerta — **PRÓXIMO**.
 *  - tk_v2 (faltam 1440 min) e tk_v5 (faltam 1152 min) seguem **dentro**.
 *
 * Ambientes (versão publicada mais recente: 2.0.0):
 *
 *  | ambiente | empresa | estado       | versão | serviços           |
 *  |----------|---------|--------------|--------|--------------------|
 *  | env_v1   | org_a   | ATIVO        | 2.0.0  | todos OK           |
 *  | env_v2   | org_a   | INDISPONIVEL | 1.9.0  | aplicação em FALHA |
 *  | env_v3   | org_e   | ATIVO        | null   | todos SEM_DADO     |
 *  | env_v4   | org_f   | ATIVO        | 1.0.0  | todos OK           |
 *
 * Então: 3 ambientes no parque, 1 indisponível, 1 com falha, 1 sem telemetria,
 * 1 desatualizado (env_v2) e 1 sem versão (env_v3).
 *
 * Incidentes: 1 CRITICA aberto (org_a), 1 resolvido neste mês (org_a) e 1
 * aberto em org_f, que não conta.
 *
 * Atualizações e manutenção: 1 deployment `AGENDADO` em org_a, 1 `FALHOU` há 5
 * dias em org_a, 1 `AGENDADO` em org_f (não conta) e 1 manutenção planejada com
 * indisponibilidade prevista em org_a, mais uma em org_f (não conta).
 */

type Empresa = {
  id: string;
  razao: string;
  cnpj: string;
  /** `null` = nunca promovida a cliente. */
  clienteDesde: string | null;
  /** Transições a aplicar, em ordem, como [para, instanteISO]. */
  transicoes: Array<[string, string]>;
  /** Exclusão lógica, aplicada depois de tudo. */
  excluida?: boolean;
};

const EMPRESAS: Empresa[] = [
  {
    id: 'org_a',
    razao: 'Alfa Leilões Ltda',
    cnpj: '11111111000191',
    clienteDesde: '2026-11-10',
    transicoes: [
      ['EM_IMPLANTACAO', '2026-11-10T10:00:00.000Z'],
      ['ATIVO', '2026-11-12T10:00:00.000Z'],
    ],
  },
  {
    id: 'org_b',
    razao: 'Beta Leilões Ltda',
    cnpj: '22222222000192',
    clienteDesde: '2026-03-05',
    transicoes: [
      ['EM_IMPLANTACAO', '2026-03-05T10:00:00.000Z'],
      ['ATIVO', '2026-03-20T10:00:00.000Z'],
      ['ENCERRADO', '2026-11-20T10:00:00.000Z'],
    ],
  },
  {
    id: 'org_c',
    razao: 'Gama Leilões Ltda',
    cnpj: '33333333000193',
    clienteDesde: '2025-12-01',
    transicoes: [['EM_IMPLANTACAO', '2025-12-01T10:00:00.000Z']],
  },
  {
    id: 'org_d',
    razao: 'Delta Leilões Ltda',
    cnpj: '44444444000194',
    clienteDesde: '2026-06-01',
    transicoes: [
      ['EM_IMPLANTACAO', '2026-06-01T10:00:00.000Z'],
      ['ATIVO', '2026-06-10T10:00:00.000Z'],
      ['SUSPENSO', '2026-08-01T10:00:00.000Z'],
    ],
  },
  {
    id: 'org_e',
    razao: 'Épsilon Leilões Ltda',
    cnpj: '55555555000195',
    clienteDesde: null,
    transicoes: [],
  },
  {
    id: 'org_f',
    razao: 'Zeta Leilões Ltda (excluída)',
    cnpj: '66666666000196',
    clienteDesde: '2026-02-01',
    transicoes: [
      ['EM_IMPLANTACAO', '2026-02-01T10:00:00.000Z'],
      ['ATIVO', '2026-02-10T10:00:00.000Z'],
    ],
    excluida: true,
  },
];

type FaturaDaMassa = {
  id: string;
  org: string;
  numero: string;
  competencia: string;
  vencimento: string;
  tipo: string;
  quantidade: number;
  unitario: number;
  paga?: boolean;
};

const FATURAS: FaturaDaMassa[] = [
  {
    id: 'inv_v1',
    org: 'org_a',
    numero: '2026-1001',
    competencia: '2026-11',
    vencimento: dia(5),
    tipo: 'MENSALIDADE',
    quantidade: 1,
    unitario: 100_000,
  },
  {
    id: 'inv_v2',
    org: 'org_a',
    numero: '2026-1002',
    competencia: '2026-10',
    vencimento: dia(-46),
    tipo: 'MENSALIDADE',
    quantidade: 1,
    unitario: 100_000,
  },
  {
    id: 'inv_v3',
    org: 'org_b',
    numero: '2026-1003',
    competencia: '2026-06',
    vencimento: '2026-06-10',
    tipo: 'IMPLANTACAO',
    quantidade: 1,
    unitario: 200_000,
    paga: true,
  },
  {
    id: 'inv_v4',
    org: 'org_c',
    numero: '2026-1004',
    competencia: '2026-11',
    vencimento: dia(-5),
    tipo: 'SERVICO_ADICIONAL',
    quantidade: 2,
    unitario: 25_000,
    paga: true,
  },
  {
    id: 'inv_v5',
    org: 'org_d',
    numero: '2026-1005',
    competencia: '2026-09',
    vencimento: dia(-70),
    tipo: 'MENSALIDADE',
    quantidade: 1,
    unitario: 50_000,
  },
  {
    id: 'inv_v6',
    org: 'org_f',
    numero: '2026-1006',
    competencia: '2026-11',
    vencimento: dia(-3),
    tipo: 'MENSALIDADE',
    quantidade: 1,
    unitario: 888_888,
  },
];

function semearEmpresas(db: Banco): void {
  for (const e of EMPRESAS) {
    // org_a e org_b já vêm do cenário comum; as outras nascem aqui.
    const existe = db.query<{ id: string }>('SELECT id FROM organizations WHERE id = ?', [e.id]);
    if (existe.length === 0) {
      db.run(
        `INSERT INTO organizations (id, razao_social, cnpj, criado_em, atualizado_em)
         VALUES (?, ?, ?, ?, ?)`,
        [e.id, e.razao, e.cnpj, AGORA, AGORA],
      );
    }
    if (e.clienteDesde) {
      db.run('UPDATE organizations SET cliente_desde = ?, atualizado_em = ? WHERE id = ?', [
        e.clienteDesde,
        AGORA,
        e.id,
      ]);
    }

    // O estado anda por transição gravada, como o gatilho de `012` exige:
    // fabricar `status` por UPDATE solto passaria pelo motivo errado, e é a
    // transição que a série mensal da carteira lê.
    let de = 'PROSPECT';
    for (const [para, quando] of e.transicoes) {
      db.run(
        `INSERT INTO organization_status_transicoes
           (id, organization_id, de, para, motivo, ator_user_id, ator_nome, origem_area,
            ocorrido_em, criado_em)
         VALUES (?, ?, ?, ?, ?, 'usr_f', 'Equipe Flex', 'PAINEL', ?, ?)`,
        [
          `ost_v_${e.id}_${para}`,
          e.id,
          de,
          para,
          para === 'SUSPENSO' || para === 'ENCERRADO' ? 'motivo escrito no teste' : null,
          quando,
          AGORA,
        ],
      );
      db.run('UPDATE organizations SET status = ?, status_em = ?, atualizado_em = ? WHERE id = ?', [
        para,
        quando,
        AGORA,
        e.id,
      ]);
      de = para;
    }
  }
}

function semearFatura(db: Banco, f: FaturaDaMassa): void {
  let passo = 0;
  const proximo = () => new Date(T0.getTime() + (passo += 1000)).toISOString();
  const total = f.quantidade * f.unitario;

  db.run(
    `INSERT INTO invoices (id, organization_id, subscription_id, numero, competencia,
                           status, status_em, vencimento_em, valor_total_centavos,
                           valor_pago_centavos, criado_em, atualizado_em)
     VALUES (?, ?, NULL, ?, ?, 'RASCUNHO', ?, ?, 0, 0, ?, ?)`,
    [f.id, f.org, f.numero, f.competencia, AGORA, f.vencimento, AGORA, AGORA],
  );
  db.run(
    `INSERT INTO invoice_itens (id, organization_id, invoice_id, ordem, descricao,
                                tipo_receita, quantidade, valor_unitario_centavos, criado_em)
     VALUES (?, ?, ?, 1, ?, ?, ?, ?, ?)`,
    [
      `${f.id}_i1`,
      f.org,
      f.id,
      'Item da massa da tarefa 7.4',
      f.tipo,
      f.quantidade,
      f.unitario,
      AGORA,
    ],
  );
  db.run(
    `UPDATE invoices SET status = 'ABERTA', status_em = ?, aberta_em = ?,
            valor_total_centavos = ?, atualizado_em = ? WHERE id = ?`,
    [proximo(), AGORA, total, AGORA, f.id],
  );

  if (!f.paga) return;

  db.run(
    `INSERT INTO payments (id, organization_id, invoice_id, status, valor_centavos, meio,
                           origem, justificativa, registrado_por_user_id, recebido_em,
                           criado_em, atualizado_em)
     VALUES (?, ?, ?, 'RECEBIDO', ?, 'TRANSFERENCIA', 'MANUAL',
             'Semeadura de teste da tarefa 7.4', 'usr_f', ?, ?, ?)`,
    [`${f.id}_p1`, f.org, f.id, total, AGORA, AGORA, AGORA],
  );
  db.run(
    `UPDATE invoices SET status = 'PAGA', status_em = ?, pago_em = ?,
            valor_pago_centavos = ?, atualizado_em = ? WHERE id = ?`,
    [proximo(), AGORA, total, AGORA, f.id],
  );
}

/** Contrato vigente pelo caminho real e, quando pedido, a assinatura dele. */
async function comContratoEAssinatura(
  c: Cenario,
  org: string,
  cnpj: string,
  opcoes: { fimEm?: string; mensalCentavos?: number },
): Promise<void> {
  const { contratoId } = await comContratoVigente(c, armazenamento, {
    organizacao: org,
    leadId: `led_v_${org}`,
    cnpj,
  });
  if (opcoes.fimEm) {
    c.db.run('UPDATE contratos SET vigencia_fim_em = ? WHERE id = ?', [opcoes.fimEm, contratoId]);
  }
  if (opcoes.mensalCentavos === undefined) return;

  const criada = criarAssinaturaDoContrato(
    c.db,
    c.ctxFlex,
    { contratoId, organizacao: org },
    { ator: ATOR, origem: ORIGEM, agora: new Date(T0.getTime() + 30 * 60_000) },
  );
  assert.equal(criada.ok, true);
  if (!criada.ok) throw new Error('assinatura não criada');
  const mudou = mudarStatusDaAssinatura(
    c.db,
    c.ctxFlex,
    { assinaturaId: criada.assinaturaId, para: 'ATIVA', organizacao: org },
    { ator: ATOR, origem: ORIGEM, agora: new Date(T0.getTime() + 60 * 60_000) },
  );
  assert.equal(mudou.ok, true);
  c.db.run('UPDATE subscriptions SET valor_mensal_centavos = ? WHERE id = ?', [
    opcoes.mensalCentavos,
    criada.assinaturaId,
  ]);
}

function semearChamados(db: Banco): void {
  const tickets: Array<{
    id: string;
    org: string;
    status: string;
    prioridade: string | null;
    abertoHa: number;
    respondido: boolean;
    responsavel: boolean;
    fechadoHa?: number;
  }> = [
    {
      id: 'tk_v1',
      org: 'org_a',
      status: 'ABERTO',
      prioridade: 'CRITICA',
      abertoHa: 5,
      respondido: false,
      responsavel: false,
    },
    {
      id: 'tk_v2',
      org: 'org_a',
      status: 'EM_ATENDIMENTO',
      prioridade: 'MEDIA',
      abertoHa: 1,
      respondido: true,
      responsavel: true,
    },
    {
      id: 'tk_v3',
      org: 'org_a',
      status: 'ABERTO',
      prioridade: null,
      abertoHa: 3,
      respondido: false,
      responsavel: false,
    },
    {
      id: 'tk_v4',
      org: 'org_a',
      status: 'RESOLVIDO',
      prioridade: 'ALTA',
      abertoHa: 6,
      respondido: true,
      responsavel: true,
      fechadoHa: 2,
    },
    {
      id: 'tk_v5',
      org: 'org_e',
      status: 'ABERTO',
      prioridade: 'ALTA',
      abertoHa: 0.2,
      respondido: true,
      responsavel: true,
    },
    {
      id: 'tk_v6',
      org: 'org_f',
      status: 'ABERTO',
      prioridade: 'CRITICA',
      abertoHa: 30,
      respondido: false,
      responsavel: false,
    },
    // O único chamado na janela de alerta de SLA: MEDIA aberta há 1,8 dias, com
    // resolução em 2880 min. Sem ele, `slaProximo` ficaria sem massa que o
    // produza — e um indicador que a tela mostra ficaria sem teste.
    {
      id: 'tk_v7',
      org: 'org_a',
      status: 'EM_ATENDIMENTO',
      prioridade: 'MEDIA',
      abertoHa: 1.8,
      respondido: true,
      responsavel: true,
    },
  ];

  for (const t of tickets) {
    db.run(
      `INSERT INTO tickets (id, organization_id, codigo, categoria, assunto, descricao,
                            prioridade_sugerida, prioridade, status, responsavel_user_id,
                            aberto_por_user_id, aberto_em, primeira_resposta_em, fechado_em,
                            atualizado_em)
       VALUES (?, ?, ?, 'TECNICO', 'Assunto do chamado', 'Descrição com mais de dez caracteres.',
               'MEDIA', ?, ?, ?, 'usr_f', ?, ?, ?, ?)`,
      [
        t.id,
        t.org,
        t.id.toUpperCase(),
        t.prioridade,
        t.status,
        t.responsavel ? 'usr_f' : null,
        instante(-t.abertoHa),
        t.respondido ? instante(-t.abertoHa + 0.05) : null,
        t.fechadoHa === undefined ? null : instante(-t.fechadoHa),
        AGORA,
      ],
    );
  }
}

function semearInfra(db: Banco): void {
  for (const [id, org] of [
    ['inf_v_a', 'org_a'],
    ['inf_v_e', 'org_e'],
    ['inf_v_f', 'org_f'],
  ] as const) {
    db.run(
      `INSERT INTO infrastructures (id, organization_id, provedor, responsabilidade_financeira,
                                    vigencia_inicio, criado_em, atualizado_em)
       VALUES (?, ?, 'Provedor de teste', 'FATURADO_FLEX', '2026-01-01', ?, ?)`,
      [id, org, AGORA, AGORA],
    );
  }

  const ambientes: Array<[string, string, string, string, string | null, string]> = [
    ['env_v1', 'org_a', 'inf_v_a', 'ATIVO', '2.0.0', 'OK'],
    ['env_v2', 'org_a', 'inf_v_a', 'INDISPONIVEL', '1.9.0', 'FALHA'],
    ['env_v3', 'org_e', 'inf_v_e', 'ATIVO', null, 'SEM_DADO'],
    ['env_v4', 'org_f', 'inf_v_f', 'ATIVO', '1.0.0', 'OK'],
  ];
  for (const [id, org, infra, status, versao, servico] of ambientes) {
    db.run(
      `INSERT INTO environments (id, organization_id, infrastructure_id, nome, tipo, status,
                                 versao_sistema, status_aplicacao, status_banco, status_backup,
                                 status_monitoramento, criado_em, atualizado_em)
       VALUES (?, ?, ?, ?, 'PRODUCAO', ?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        id,
        org,
        infra,
        `Ambiente ${id}`,
        status,
        versao,
        servico,
        servico === 'FALHA' ? 'OK' : servico,
        servico === 'FALHA' ? 'OK' : servico,
        servico === 'FALHA' ? 'OK' : servico,
        AGORA,
        AGORA,
      ],
    );
  }

  db.run(
    `INSERT INTO incidentes (id, organization_id, environment_id, titulo, severidade, status,
                             detectado_em, criado_em, atualizado_em)
     VALUES ('inc_v1', 'org_a', 'env_v2', 'Banco fora do ar', 'CRITICA', 'ABERTO', ?, ?, ?),
            ('inc_v2', 'org_f', 'env_v4', 'Incidente da excluida', 'CRITICA', 'ABERTO', ?, ?, ?)`,
    [instante(-1), AGORA, AGORA, instante(-1), AGORA, AGORA],
  );
  db.run(
    `INSERT INTO incidentes (id, organization_id, titulo, severidade, status, detectado_em,
                             resolvido_em, impacto, causa_raiz, resolucao, criado_em, atualizado_em)
     VALUES ('inc_v3', 'org_a', 'Fila travada', 'MEDIA', 'RESOLVIDO', ?, ?,
             'Fila parada por 2 horas', 'Processo travado', 'Reinício do serviço', ?, ?)`,
    [instante(-8), instante(-7), AGORA, AGORA],
  );

  db.run(
    `INSERT INTO manutencoes (id, organization_id, environment_id, titulo, status,
                              indisponibilidade_prevista, inicio_previsto, fim_previsto,
                              criado_em, atualizado_em)
     VALUES ('man_v1', 'org_a', 'env_v1', 'Troca de disco', 'PLANEJADA', 1, ?, ?, ?, ?),
            ('man_v2', 'org_f', 'env_v4', 'Parada da excluida', 'PLANEJADA', 1, ?, ?, ?, ?)`,
    [instante(3), instante(3.2), AGORA, AGORA, instante(3), instante(3.2), AGORA, AGORA],
  );

  db.run(
    `INSERT INTO releases (id, versao, tipo, publicado_em, criado_em, atualizado_em)
     VALUES ('rel_v1', '2.0.0', 'MAIOR', ?, ?, ?)`,
    [dia(-10), AGORA, AGORA],
  );

  db.run(
    `INSERT INTO deployments (id, organization_id, release_id, environment_id, estado,
                              agendado_para, criado_em, atualizado_em)
     VALUES ('dep_v1', 'org_a', 'rel_v1', 'env_v2', 'AGENDADO', ?, ?, ?),
            ('dep_v3', 'org_f', 'rel_v1', 'env_v4', 'AGENDADO', ?, ?, ?)`,
    [instante(2), AGORA, AGORA, instante(2), AGORA, AGORA],
  );
  db.run(
    `INSERT INTO deployments (id, organization_id, release_id, environment_id, estado,
                              agendado_para, iniciado_em, falhou_em, causa_falha,
                              criado_em, atualizado_em)
     VALUES ('dep_v2', 'org_a', 'rel_v1', 'env_v1', 'FALHOU', ?, ?, ?,
             'Falha ao migrar o banco', ?, ?)`,
    [instante(-5), instante(-5), instante(-5), AGORA, AGORA],
  );
}

/** A massa inteira, montada uma vez por teste. */
async function comMassaExecutiva(): Promise<Cenario> {
  const c = cenarioDuasEmpresas();
  semearEmpresas(c.db);

  await comContratoEAssinatura(c, 'org_a', '11111111000191', {
    fimEm: dia(10),
    mensalCentavos: 100_000,
  });
  await comContratoEAssinatura(c, 'org_b', '22222222000192', { fimEm: dia(200) });
  await comContratoEAssinatura(c, 'org_c', '33333333000193', {
    fimEm: dia(45),
    mensalCentavos: 60_000,
  });
  await comContratoEAssinatura(c, 'org_e', '55555555000195', { mensalCentavos: 30_000 });
  await comContratoEAssinatura(c, 'org_f', '66666666000196', { mensalCentavos: 999_999 });

  for (const f of FATURAS) semearFatura(c.db, f);

  // A mensalidade de novembro de org_a (inv_v1) é o ciclo da assinatura dela já
  // emitido: a fatura aponta para a assinatura e `proxima_competencia` avança
  // para dezembro, que é o que a emissão real faz (`lib/financeiro/faturas.ts`).
  // Sem isso o banco ficaria num estado que a geração de fatura nunca deixa, e
  // o mesmo dinheiro apareceria nas duas colunas da previsão — o faturado a
  // vencer de novembro e, outra vez, o ciclo projetado de novembro.
  const assinaturaDeA = c.db.one<{ id: string }>(
    "SELECT id FROM subscriptions WHERE organization_id = 'org_a'",
  );
  if (!assinaturaDeA) throw new Error('assinatura de org_a não encontrada');
  c.db.run('UPDATE invoices SET subscription_id = ? WHERE id = ?', [assinaturaDeA.id, 'inv_v1']);
  c.db.run("UPDATE subscriptions SET proxima_competencia = '2026-12' WHERE id = ?", [
    assinaturaDeA.id,
  ]);

  semearChamados(c.db);
  semearInfra(c.db);

  // A exclusão lógica vem por último: tudo de org_f já existe, e é isso que o
  // teste da agulha quer — dado presente no banco e ausente de toda métrica.
  for (const e of EMPRESAS.filter((x) => x.excluida)) {
    c.db.run('UPDATE organizations SET excluido_em = ?, atualizado_em = ? WHERE id = ?', [
      AGORA,
      AGORA,
      e.id,
    ]);
  }

  return c;
}

/** As três visões lidas do mesmo banco, como a tela as lê. */
function tresVisoes(c: Cenario) {
  return {
    carteira: visaoDaCarteira(c.db, c.ctxFlex, REFERENCIA),
    receita: visaoDaReceita(c.db, c.ctxFlex, REFERENCIA),
    operacao: visaoDaOperacao(c.db, c.ctxFlex, REFERENCIA),
  };
}

// ---------------------------------------------------------------------------
// Carteira
// ---------------------------------------------------------------------------

describe('indicadores de carteira na massa integrada', () => {
  it('conta um cliente por estado e deixa fora quem não é cliente', async () => {
    const c = await comMassaExecutiva();
    const { carteira } = tresVisoes(c);

    const por = new Map(carteira.estados.map((l) => [l.estado, l.clientes]));
    // Promovidas e não excluídas: a (ATIVO), b (ENCERRADO), c (EM_IMPLANTACAO)
    // e d (SUSPENSO). org_e nunca foi promovida; org_f foi excluída.
    assert.equal(por.get('ATIVO'), 1);
    assert.equal(por.get('EM_IMPLANTACAO'), 1);
    assert.equal(por.get('SUSPENSO'), 1);
    assert.equal(por.get('ENCERRADO'), 1);
    assert.equal(por.get('PROSPECT'), 0);
    assert.equal(carteira.clientes, 4);
    assert.equal(carteira.vivos, 3);
  });

  it('a entrada e a saída do mês de referência são as da massa', async () => {
    const c = await comMassaExecutiva();
    const { carteira } = tresVisoes(c);

    // Novembro de 2026: org_a entrou em 10/11 e org_b saiu em 20/11.
    assert.equal(carteira.novosNoMes, 1);
    assert.equal(carteira.saidasNoMes, 1);
    assert.equal(carteira.referencia, '2026-11-25');
  });

  it('o ticket médio é a média das assinaturas de cliente promovido', async () => {
    const c = await comMassaExecutiva();
    const { carteira } = tresVisoes(c);

    assert.equal(carteira.ticket.disponivel, true);
    if (!carteira.ticket.disponivel) return;
    // org_a 100.000 + org_c 60.000. A de org_e não é da carteira (não
    // promovida) e a de org_f está excluída.
    assert.equal(carteira.ticket.valor.assinaturas, 2);
    assert.equal(carteira.ticket.valor.somaMensalCentavos, 160_000);
    assert.equal(carteira.ticket.valor.medioCentavos, 80_000);
  });
});

// ---------------------------------------------------------------------------
// Receita
// ---------------------------------------------------------------------------

describe('indicadores de receita na massa integrada', () => {
  it('MRR e ARR somam as assinaturas que cobram, de empresa não excluída', async () => {
    const c = await comMassaExecutiva();
    const { receita } = tresVisoes(c);

    assert.equal(receita.disponivel, true);
    if (!receita.disponivel) return;
    // org_a 100.000 + org_c 60.000 + org_e 30.000 = 190.000.
    assert.equal(receita.valor.recorrente.assinaturas, 3);
    assert.equal(receita.valor.recorrente.mrrCentavos, 190_000);
    assert.equal(receita.valor.recorrente.arrCentavos, 2_280_000);
    assert.equal(receita.valor.recorrente.medioCentavos, 63_333);
  });

  it('o faturado da janela de doze meses se abre por tipo de receita', async () => {
    const c = await comMassaExecutiva();
    const { receita } = tresVisoes(c);
    if (!receita.disponivel) throw new Error('bloco de receita indisponível');
    const f = receita.valor.faturada;

    assert.equal(f.de, '2025-12');
    assert.equal(f.ate, '2026-11');
    // v1 100.000 + v2 100.000 + v3 200.000 + v4 50.000 + v5 50.000 = 500.000.
    // A de org_f (888.888) está fora: empresa excluída.
    assert.equal(f.faturas, 5);
    assert.equal(f.faturadoCentavos, 500_000);
    assert.equal(f.mensalidadeCentavos, 250_000);
    assert.equal(f.implantacaoCentavos, 200_000);
    assert.equal(f.adicionalCentavos, 50_000);
    // Recebido: v3 (200.000) e v4 (50.000).
    assert.equal(f.recebidoCentavos, 250_000);
    // Competência 2026-11: v1 (aberta) e v4 (paga).
    assert.equal(f.mesFaturadoCentavos, 150_000);
    assert.equal(f.mesRecebidoCentavos, 50_000);
    assert.equal(f.carteiraInteiraVazia, false);
    assert.equal(f.truncada, false);
  });

  it('contas a receber e inadimplência saem do saldo, sem recorte de mês', async () => {
    const c = await comMassaExecutiva();
    const { receita } = tresVisoes(c);
    if (!receita.disponivel) throw new Error('bloco de receita indisponível');
    const contas = receita.valor.contas;

    // Em aberto: v1 100.000 (a vencer) + v2 100.000 + v5 50.000 = 250.000.
    assert.equal(contas.emAbertoCentavos, 250_000);
    assert.equal(contas.vencidoCentavos, 150_000);
    assert.equal(contas.faturasVencidas, 2);
    assert.equal(contas.clientesInadimplentes, 2);
    assert.equal(contas.taxaInadimplencia, 0.6);
    assert.equal(contas.maiorAtrasoDias, 70);
    assert.equal(contas.semInadimplencia, false);
    // Maior devedor é org_a (100.000), depois org_d (50.000).
    assert.deepEqual(
      contas.maioresDevedores.map((d) => d.organizationId),
      ['org_a', 'org_d'],
    );
  });

  it('a previsão separa a fatura a vencer do ciclo que ainda não virou fatura', async () => {
    const c = await comMassaExecutiva();
    const { receita } = tresVisoes(c);
    if (!receita.disponivel) throw new Error('bloco de receita indisponível');
    const { prevista } = receita.valor;

    // Realizado = fatura em aberto que ainda não venceu: só inv_v1.
    assert.equal(prevista.aVencerCentavos, 100_000);
    // Projetado = ciclo mensal de cada assinatura, da `proxima_competencia` em
    // diante, parando no fim da vigência do contrato ou no fim do horizonte de
    // doze competências (2026-11 a 2027-10) — o que vier primeiro:
    //   org_a  dezembro (novembro já virou inv_v1) e vigência acaba em 05/12:
    //          1 ciclo  × 100.000 = 100.000
    //   org_c  novembro, dezembro e janeiro (vigência acaba em 09/01):
    //          3 ciclos ×  60.000 = 180.000
    //   org_e  vigência de 24 meses, então o horizonte inteiro:
    //          12 ciclos ×  30.000 = 360.000
    // A vigência curta é o que faz este número não ser doze ciclos de cada um.
    assert.equal(prevista.projetadoCentavos, 640_000);
    // Nenhum ciclo ficou para trás: a competência de novembro de org_a virou
    // fatura e as outras duas começam no próprio mês da referência.
    assert.equal(prevista.ciclosAtrasados, 0);
    // Na data de referência as três assinaturas que cobram ainda projetam. Não
    // é invariante do módulo — `receita.ts` registra que vigência terminada
    // zera a projeção de uma assinatura que segue `ATIVA` —, por isso o número
    // está escrito aqui como literal da massa, e não comparado ao MRR.
    assert.equal(prevista.assinaturas, 3);
    assert.equal(prevista.semPrevisao, false);
    assert.equal(prevista.semAssinaturaQueProjeta, false);
  });
});

// ---------------------------------------------------------------------------
// Operação
// ---------------------------------------------------------------------------

describe('indicadores de operação na massa integrada', () => {
  it('contratos a vencer caem na faixa certa, e os de fora da janela não contam', async () => {
    const c = await comMassaExecutiva();
    const { operacao } = tresVisoes(c);

    assert.equal(operacao.contratos.disponivel, true);
    if (!operacao.contratos.disponivel) return;
    const k = operacao.contratos.valor;
    // Ativos de empresa não excluída: a, b, c e e. O de org_f não conta.
    assert.equal(k.ativos, 4);
    // Dentro de 90 dias: a (+10) e c (+45). b vence em +200 e e usa o prazo
    // padrão de 24 meses.
    assert.equal(k.aVencer, 2);
    const faixas = new Map(k.faixas.map((l) => [l.chave, l.contratos]));
    assert.equal(faixas.get('ATE_30'), 1);
    assert.equal(faixas.get('DE_31_A_60'), 1);
    assert.equal(faixas.get('DE_61_A_90'), 0);
    assert.equal(k.vencidosAindaAtivos, 0);
    assert.equal(k.semFimDeVigencia, 0);
    // A lista inteira, não as duas primeiras: um terceiro contrato que vazasse
    // para cá ficaria escondido por um `slice`.
    assert.deepEqual(
      k.proximos.map((p) => p.organizationId),
      ['org_a', 'org_c'],
    );
  });

  it('chamados abertos contam a empresa não promovida e ignoram a excluída', async () => {
    const c = await comMassaExecutiva();
    const { operacao } = tresVisoes(c);

    assert.equal(operacao.chamados.disponivel, true);
    if (!operacao.chamados.disponivel) return;
    const k = operacao.chamados.valor;
    // tk_v1, tk_v2, tk_v3, tk_v7 (org_a) e tk_v5 (org_e, nunca promovida: a
    // operação cuida de quem tem ambiente, não de quem está na carteira — D-397).
    assert.equal(k.abertos, 5);
    assert.equal(k.semClassificacao, 1);
    assert.equal(k.semResponsavel, 2);
    assert.equal(k.semPrimeiraResposta, 2);
    assert.equal(k.diasDoMaisAntigo, 5);
    assert.equal(k.encerradosNoMes, 1);
    // As três situações de SLA da tabela da massa: tk_v1 estourado, tk_v7 na
    // janela de alerta e tk_v3 sem prioridade, logo sem prazo.
    assert.equal(k.slaEstourado, 1);
    assert.equal(k.slaProximo, 1);
    assert.equal(k.slaSemDefinicao, 1);
    assert.equal(k.truncada, false);
  });

  it('o parque de ambientes e as atualizações pendentes são os da massa', async () => {
    const c = await comMassaExecutiva();
    const { operacao } = tresVisoes(c);

    assert.equal(operacao.infra.disponivel, true);
    if (!operacao.infra.disponivel) return;
    const k = operacao.infra.valor;
    assert.equal(k.ambientes, 3);
    assert.equal(k.ambientesIndisponiveis, 1);
    assert.equal(k.ambientesComFalha, 1);
    assert.equal(k.ambientesSemTelemetria, 1);
    assert.equal(k.ultimaVersaoPublicada, '2.0.0');
    // env_v2 está em 1.9.0; env_v3 nunca reportou versão e não é
    // "desatualizado"; env_v4 é da empresa excluída.
    assert.equal(k.ambientesDesatualizados, 1);
    assert.equal(k.ambientesSemVersao, 1);
    assert.deepEqual(
      k.desatualizados.map((a) => a.environmentId),
      ['env_v2'],
    );
    assert.equal(k.incidentesAbertos, 1);
    assert.equal(k.incidentesResolvidosNoMes, 1);
    // Atualizações e parada prevista: um deployment agendado e um que falhou há
    // 5 dias, mais a manutenção planejada com indisponibilidade. Os de org_f
    // existem no banco e não contam.
    assert.equal(k.atualizacoesEmAberto, 1);
    assert.equal(k.atualizacoesComFalha, 1);
    assert.equal(k.manutencoesComParada, 1);
  });
});

// ---------------------------------------------------------------------------
// Coerência entre os três blocos
// ---------------------------------------------------------------------------

describe('coerência entre os blocos do dashboard', () => {
  it('a diferença entre MRR e ticket médio é exatamente a empresa não promovida', async () => {
    const c = await comMassaExecutiva();
    const { carteira, receita } = tresVisoes(c);
    if (!receita.disponivel) throw new Error('bloco de receita indisponível');
    if (!carteira.ticket.disponivel) throw new Error('ticket indisponível');

    // Os dois universos são de propósito diferentes (D-393): o ticket é "quanto
    // vale o cliente médio" e o MRR é "quanto entra por mês". A diferença tem
    // de ser explicável, e aqui ela é a mensalidade de org_e.
    assert.equal(
      receita.valor.recorrente.mrrCentavos - carteira.ticket.valor.somaMensalCentavos,
      30_000,
    );
    assert.equal(receita.valor.recorrente.assinaturas - carteira.ticket.valor.assinaturas, 1);
  });

  it('os três blocos falam do mesmo dia de referência', async () => {
    const c = await comMassaExecutiva();
    const { carteira, receita, operacao } = tresVisoes(c);
    if (!receita.disponivel) throw new Error('bloco de receita indisponível');

    assert.equal(carteira.referencia, '2026-11-25');
    assert.equal(receita.valor.referencia, '2026-11-25');
    assert.equal(operacao.referencia, '2026-11-25');
  });

  it('o faturado do mês não é maior que o faturado da janela que o contém', async () => {
    const c = await comMassaExecutiva();
    const { receita } = tresVisoes(c);
    if (!receita.disponivel) throw new Error('bloco de receita indisponível');
    const f = receita.valor.faturada;

    assert.ok(f.mesFaturadoCentavos <= f.faturadoCentavos);
    assert.ok(f.recebidoCentavos <= f.faturadoCentavos);
    assert.equal(
      f.porTipo.reduce((soma, l) => soma + l.faturadoCentavos, 0),
      f.faturadoCentavos,
    );
  });

  it('nenhum número da empresa excluída aparece em bloco nenhum', async () => {
    const c = await comMassaExecutiva();
    const { carteira, receita, operacao } = tresVisoes(c);
    if (!receita.disponivel) throw new Error('bloco de receita indisponível');
    if (!operacao.contratos.disponivel) throw new Error('contratos indisponíveis');
    if (!operacao.infra.disponivel) throw new Error('infra indisponível');

    // A varredura pega o que as visões nomeiam: o identificador da empresa, o
    // do ambiente e o saldo em aberto dela, que aparece inteiro na lista de
    // devedores. Os agregados (MRR, contagens) não entregam a cadeia crua, e
    // quem os cobre são as asserções literais abaixo.
    const serializado = JSON.stringify({ carteira, receita, operacao });
    for (const marca of ['888888', 'org_f', 'env_v4']) {
      assert.equal(
        serializado.includes(marca),
        false,
        `a empresa excluída vazou para a visão executiva: ${marca}`,
      );
    }
    // E, explicitamente, nos agregados que ela tentaria inflar.
    assert.equal(carteira.clientes, 4);
    assert.equal(receita.valor.recorrente.mrrCentavos, 190_000);
    assert.equal(receita.valor.contas.emAbertoCentavos, 250_000);
    assert.equal(operacao.contratos.valor.ativos, 4);
    assert.equal(operacao.infra.valor.ambientes, 3);
    assert.equal(operacao.infra.valor.atualizacoesEmAberto, 1);
    assert.equal(operacao.infra.valor.manutencoesComParada, 1);
    if (!operacao.chamados.disponivel) throw new Error('chamados indisponíveis');
    assert.equal(operacao.chamados.valor.abertos, 5);
  });

  it('com o banco vazio os três blocos dizem a mesma coisa: não há carteira', async () => {
    // A incoerência que este arquivo existe para pegar já aconteceu uma vez em
    // produção de teste: a tela dizia "a carteira está vazia" ao lado de um
    // ticket médio em reais. Sem massa, nenhum bloco pode afirmar valor.
    const c = cenarioDuasEmpresas();
    const { carteira, receita, operacao } = tresVisoes(c);
    if (!receita.disponivel) throw new Error('bloco de receita indisponível');
    if (!operacao.contratos.disponivel) throw new Error('contratos indisponíveis');

    assert.equal(carteira.clientes, 0);
    assert.equal(carteira.ticket.disponivel, true);
    if (!carteira.ticket.disponivel) return;
    assert.equal(carteira.ticket.valor.assinaturas, 0);
    assert.equal(carteira.ticket.valor.medioCentavos, null);
    assert.equal(receita.valor.recorrente.mrrCentavos, 0);
    assert.equal(receita.valor.recorrente.medioCentavos, null);
    assert.equal(receita.valor.faturada.carteiraInteiraVazia, true);
    // Sem saldo em aberto a taxa é nula, e não 0 % de inadimplência.
    assert.equal(receita.valor.contas.emAbertoCentavos, 0);
    assert.equal(receita.valor.contas.taxaInadimplencia, null);
    assert.equal(receita.valor.contas.semInadimplencia, true);
    assert.equal(operacao.contratos.valor.ativos, 0);
  });

  it('sessão de cliente não lê nenhum dos três blocos, mesmo com massa cheia', async () => {
    const c = await comMassaExecutiva();

    assert.throws(() => visaoDaCarteira(c.db, c.ctxClienteA, REFERENCIA), EscopoIncorretoError);
    assert.throws(() => visaoDaReceita(c.db, c.ctxClienteA, REFERENCIA), EscopoIncorretoError);
    assert.throws(() => visaoDaOperacao(c.db, c.ctxClienteA, REFERENCIA), EscopoIncorretoError);
  });

  it('cada bloco abre pela permissão da própria área, e o papel comercial vê só o que é dele', async () => {
    const c = await comMassaExecutiva();
    const comercial = ctxComPapel(c.db, 'COMERCIAL');

    // Carteira: `relatorio.ler` abre a composição, e o ticket médio, que é dado
    // financeiro, volta com o motivo escrito (D-398).
    const carteira = visaoDaCarteira(c.db, comercial, REFERENCIA);
    assert.equal(carteira.clientes, 4);
    assert.equal(carteira.ticket.disponivel, false);

    // Receita: bloco inteiro indisponível, com motivo e sem grade de zeros.
    const receita = visaoDaReceita(c.db, comercial, REFERENCIA);
    assert.equal(receita.disponivel, false);
    if (!receita.disponivel) assert.ok(receita.motivo.length > 0);

    // Operação: contratos abrem (`contrato.ler` é do comercial); chamados
    // pedem `suporte.ler` e infraestrutura pede `infra.ler`, que ele não tem.
    const operacao = visaoDaOperacao(c.db, comercial, REFERENCIA);
    assert.equal(operacao.contratos.disponivel, true);
    if (operacao.contratos.disponivel) assert.equal(operacao.contratos.valor.ativos, 4);
    assert.equal(operacao.chamados.disponivel, false);
    if (!operacao.chamados.disponivel) assert.ok(operacao.chamados.motivo.length > 0);
    assert.equal(operacao.infra.disponivel, false);
    if (!operacao.infra.disponivel) assert.ok(operacao.infra.motivo.length > 0);
  });
});
