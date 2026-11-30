/**
 * As quatro regras de disparo das automações (seção 6.10; tarefa 7.10).
 *
 * O que estes testes protegem, em ordem de gravidade:
 *
 *  1. **a janela.** Aviso que sai no dia errado é pior que aviso que não sai:
 *     ele ensina a equipe e o cliente a ignorar a automação. Cada regra é
 *     medida no dia do marco, um dia antes e um dia depois;
 *  2. **o que fica de fora.** Contrato rescindido, versão já aceita, documento
 *     de tipo sem prazo, chamado já respondido e chamado sem prioridade
 *     classificada não geram aviso. É a metade que um teste de caminho feliz
 *     não vê;
 *  3. **a empresa do aviso**, que é o que mantém o recorte: aviso de área
 *     `CENTRAL` nasce com a empresa da linha de origem, e aviso de área
 *     `PAINEL` nasce sem empresa (migração 107).
 *
 * As contas de calendário são testadas direto, porque fim de mês e ano bissexto
 * não aparecem no cenário e são onde uma conta de data erra.
 */
import { describe, it, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { cenarioDuasEmpresas, ctxComPapel, T0, type Cenario } from '../ajuda/cenario.ts';
import {
  aceitarAditivo,
  comAditivoApresentado,
  comContratoVigente,
} from '../ajuda/contrato-ativo.ts';
import { criarArmazenamentoLocal } from '../../lib/integracoes/armazenamento/index.ts';
import { definirEscritor } from '../../lib/log.ts';
import { diasEntre, eDataCivil, somarMeses } from '../../lib/automacoes/datas.ts';
import {
  aceitesParados,
  chamadosSemResposta,
  contratosVencendo,
  documentosComValidade,
  politicasDeSla,
} from '../../lib/automacoes/regras.ts';
import { PRIORIDADES_TICKET } from '../../lib/suporte/estados.ts';
import {
  COLUNAS_POLITICA_SLA,
  converterPolitica,
  tabelaDeSla,
  type LinhaPolitica,
} from '../../lib/suporte/sla.ts';
import type { Contexto } from '../../lib/tenant/contexto.ts';
import { areaDaAutomacao, AUTOMACOES, chaveDoAviso } from '../../lib/automacoes/catalogo.ts';

definirEscritor(() => {});

const armazenamento = criarArmazenamentoLocal({
  raiz: mkdtempSync(join(tmpdir(), 'flex-automacoes-')),
});

const AGORA = T0.toISOString();
const HOJE = '2026-11-25';

/** O dia `n` dias depois de `HOJE`, em calendário puro. */
function daquiA(n: number): string {
  const base = new Date(Date.UTC(2026, 10, 25));
  base.setUTCDate(base.getUTCDate() + n);
  return base.toISOString().slice(0, 10);
}

/** Um instante `horas` horas antes de T0. */
function horasAtras(horas: number): string {
  return new Date(T0.getTime() - horas * 3_600_000).toISOString();
}

// ---------------------------------------------------------------------------
// Contas de calendário
// ---------------------------------------------------------------------------

describe('contas de calendário das automações', () => {
  it('conta os dias entre duas datas civis, inclusive atravessando o ano', () => {
    assert.equal(diasEntre('2026-11-25', '2026-12-25'), 30);
    assert.equal(diasEntre('2026-12-25', '2026-11-25'), -30);
    assert.equal(diasEntre('2026-12-31', '2027-01-01'), 1);
    // 2028 é bissexto: fevereiro tem 29 dias.
    assert.equal(diasEntre('2028-02-01', '2028-03-01'), 29);
    assert.equal(diasEntre('2026-11-25', '2026-11-25'), 0);
  });

  it('soma meses prendendo ao último dia do mês de destino', () => {
    assert.equal(somarMeses('2026-01-31', 1), '2026-02-28');
    assert.equal(somarMeses('2028-01-31', 1), '2028-02-29');
    assert.equal(somarMeses('2026-01-15', 3), '2026-04-15');
    assert.equal(somarMeses('2026-12-15', 1), '2027-01-15');
    assert.equal(somarMeses('2026-11-25', 0), '2026-11-25');
  });

  it('recusa data impossível em vez de rolar para o mês seguinte', () => {
    assert.equal(eDataCivil('2026-02-31'), false);
    assert.equal(eDataCivil('2026-13-01'), false);
    assert.equal(eDataCivil('25/11/2026'), false);
    assert.equal(eDataCivil('2026-11-25'), true);
    assert.throws(() => diasEntre('2026-02-31', '2026-03-01'));
  });

  it('a chave do aviso é determinística e carrega a janela', () => {
    assert.equal(
      chaveDoAviso('contrato.vencendo', 'contrato', 'ctr_1', 'antes:30'),
      'contrato.vencendo:contrato:ctr_1:antes:30',
    );
  });

  it('cada automação do catálogo tem uma área só, coerente com os tipos dela', () => {
    assert.deepEqual(
      AUTOMACOES.map((chave) => areaDaAutomacao(chave)),
      ['CENTRAL', 'PAINEL', 'CENTRAL', 'PAINEL'],
    );
  });
});

// ---------------------------------------------------------------------------
// 1. Lembrete de vencimento de contrato
// ---------------------------------------------------------------------------

describe('lembrete de vencimento de contrato', () => {
  let c: Cenario;
  let contratoId: string;

  before(async () => {
    c = cenarioDuasEmpresas();
    const feito = await comContratoVigente(c, armazenamento, { organizacao: 'org_a' });
    contratoId = feito.contratoId;
  });

  /** Põe o fim da vigência onde o teste precisa. */
  function fimEm(data: string | null): void {
    c.db.run('UPDATE contratos SET vigencia_fim_em = ? WHERE id = ?', [data, contratoId]);
  }

  it('avisa no dia do marco, e só nele', () => {
    fimEm(daquiA(30));
    const avisos = contratosVencendo(c.db, HOJE);
    assert.equal(avisos.length, 1);
    assert.equal(avisos[0]?.organizationId, 'org_a');
    assert.equal(avisos[0]?.entidadeId, contratoId);
    assert.match(avisos[0]?.titulo ?? '', /vence em 30 dias/);
    assert.equal(avisos[0]?.caminho, `/central/contratos/${contratoId}`);

    assert.equal(avisos[0]?.janela, 'antes:30:' + daquiA(30), 'a janela carrega o fim');

    fimEm(daquiA(31));
    assert.equal(contratosVencendo(c.db, HOJE).length, 0, 'um dia antes do marco não avisa');

    fimEm(daquiA(29));
    assert.equal(contratosVencendo(c.db, HOJE).length, 0, 'um dia depois do marco não avisa');
  });

  it('usa cada marco configurado, um em cada dia', () => {
    for (const marco of [60, 30, 7]) {
      fimEm(daquiA(marco));
      const avisos = contratosVencendo(c.db, HOJE);
      assert.equal(avisos.length, 1, `marco de ${marco} dias`);
      assert.equal(avisos[0]?.janela, `antes:${marco}:${daquiA(marco)}`);
    }
  });

  // Achado da revisão da tarefa 7.10: com a janela só de marco, a chave de
  // idempotência `...:antes:30` existiria uma vez na vida do contrato, e o
  // aviso da vigência prorrogada voltaria como repetido — o cliente nunca mais
  // seria lembrado daquele contrato.
  it('vigência prorrogada tem janela própria, e o novo termo volta a avisar', () => {
    fimEm(daquiA(30));
    const primeira = contratosVencendo(c.db, HOJE);
    fimEm(daquiA(760));
    const segunda = contratosVencendo(c.db, daquiA(730));
    assert.equal(segunda.length, 1, 'o novo termo também tem marco de 30 dias');
    assert.notEqual(
      primeira[0]?.janela,
      segunda[0]?.janela,
      'duas vigências, duas janelas — senão o segundo aviso morre como repetido',
    );
  });

  it('vigência já terminada não é vencimento a lembrar', () => {
    fimEm(daquiA(30));
    assert.equal(contratosVencendo(c.db, daquiA(31)).length, 0, 'o fim passou ontem');
    assert.equal(contratosVencendo(c.db, daquiA(30)).length, 0, 'o fim é hoje, e não há marco 0');
  });

  it('contrato sem fim de vigência definido não vence sozinho', () => {
    fimEm(null);
    assert.equal(contratosVencendo(c.db, HOJE).length, 0);
  });

  // A rescisão é definitiva (`trg_contratos_rescisao_definitiva`), então este
  // caso fica por último: depois dele o contrato do cenário não volta a vigorar.
  it('contrato rescindido não vence', () => {
    fimEm(daquiA(30));
    assert.equal(contratosVencendo(c.db, HOJE).length, 1, 'antes da rescisão, avisava');
    const atual = c.db.one<{ status_em: string }>(
      'SELECT status_em FROM contratos WHERE id = ?',
      [contratoId],
    );
    const depois = new Date(new Date(String(atual?.status_em)).getTime() + 60_000).toISOString();
    c.db.run(
      `UPDATE contratos
          SET status = 'RESCINDIDO', status_em = ?, rescindido_em = ?,
              rescisao_motivo = 'Encerramento combinado, para teste.'
        WHERE id = ?`,
      [depois, depois, contratoId],
    );
    assert.equal(contratosVencendo(c.db, HOJE).length, 0);
  });

  after(() => c.db.close());
});

// ---------------------------------------------------------------------------
// 2. Aceite de contrato ou aditivo parado
// ---------------------------------------------------------------------------

describe('aceite de contrato ou aditivo parado', () => {
  let c: Cenario;
  let versaoId: string;
  let contratoId: string;

  before(async () => {
    c = cenarioDuasEmpresas();
    const contrato = await comContratoVigente(c, armazenamento, { organizacao: 'org_a' });
    contratoId = contrato.contratoId;
    const feito = await comAditivoApresentado(c, armazenamento, contratoId, {
      organizacao: 'org_a',
    });
    versaoId = feito.versaoId;
  });

  /**
   * O dia em que a versão entregue completa `dias` parada.
   *
   * A versão congelada é imutável (`trg_contrato_versoes_congelada_imutavel`),
   * e com razão: mexer em `enviada_em` seria reescrever a evidência da
   * entrega. Então o que anda aqui é o **relógio**, que é o argumento da regra.
   */
  function diaEmQueEstaParadaHa(dias: number): string {
    const entregue = c.db.one<{ enviada_em: string }>(
      'SELECT enviada_em FROM contrato_versoes WHERE id = ?',
      [versaoId],
    );
    const base = new Date(String(entregue?.enviada_em));
    return new Date(base.getTime() + dias * 86_400_000).toISOString().slice(0, 10);
  }

  it('avisa a Flex, sem empresa, no marco de dias parado', () => {
    const avisos = aceitesParados(c.db, diaEmQueEstaParadaHa(5));
    assert.equal(avisos.length, 1);
    assert.equal(avisos[0]?.janela, 'parado:5');
    assert.equal(avisos[0]?.organizationId, null, 'aviso do Painel não carrega empresa');
    assert.equal(avisos[0]?.tipo, 'contrato.aceite_pendente');
    assert.equal(avisos[0]?.entidadeId, versaoId);
    assert.match(avisos[0]?.corpo ?? '', /Alfa Leilões/);

    assert.equal(
      aceitesParados(c.db, diaEmQueEstaParadaHa(4)).length,
      0,
      'antes do marco não avisa',
    );
    assert.equal(
      aceitesParados(c.db, diaEmQueEstaParadaHa(15))[0]?.janela,
      'parado:15',
      'o segundo marco também sai',
    );
  });

  // Fica por último: o aceite é imutável (`trg_aceites_imutavel`), e depois
  // dele esta versão não volta a estar pendente.
  it('versão já aceita sai da conta', () => {
    assert.equal(aceitesParados(c.db, diaEmQueEstaParadaHa(5)).length, 1);
    // Pelo caminho real: o aceite inserido à mão não passaria
    // `trg_aceites_versao_apresentada`, que cobra o sha256 do documento
    // congelado — e inventar essa evidência é inventar a prova que o teste
    // deveria colher.
    aceitarAditivo(c, contratoId, { organizacao: 'org_a' });
    assert.equal(
      aceitesParados(c.db, diaEmQueEstaParadaHa(5)).length,
      0,
      'aceite registrado encerra a pendência',
    );
  });

  after(() => c.db.close());
});

// ---------------------------------------------------------------------------
// 3. Documento vencido ou a vencer
// ---------------------------------------------------------------------------

describe('documento vencido ou a vencer', () => {
  let c: Cenario;

  function comDocumentoAprovado(
    organizacao: string,
    id: string,
    decididoEm: string,
    validadeMeses: number | null,
  ): void {
    c.db.run('UPDATE tipos_documento SET validade_meses = ? WHERE id = ?', [
      validadeMeses,
      'tpd_cartao_cnpj',
    ]);
    c.db.run(
      `INSERT INTO documentos (id, organization_id, tipo_documento_id, titulo, criado_em, atualizado_em)
       VALUES (?, ?, 'tpd_cartao_cnpj', 'Cartão CNPJ 2026', ?, ?)`,
      [id, organizacao, AGORA, AGORA],
    );
    c.db.run(
      `INSERT INTO documento_versoes
         (id, organization_id, documento_id, numero, atual, nome_original, tipo_mime,
          tamanho_bytes, sha256, storage_chave, storage_adaptador, antivirus_status,
          antivirus_verificado_em, enviado_em, enviado_por_email, enviado_por_area,
          decisao, decidido_em)
       VALUES (?, ?, ?, 1, 1, 'cartao.pdf', 'application/pdf', 1024, ?, ?, 'local',
               'LIMPO', ?, ?, 'ana@alfa.test', 'CENTRAL', 'APROVADO', ?)`,
      [
        `dvs_${id}`,
        organizacao,
        id,
        'b'.repeat(64),
        `docs/${id}.pdf`,
        AGORA,
        AGORA,
        decididoEm,
      ],
    );
  }

  before(() => {
    c = cenarioDuasEmpresas();
  });

  it('avisa no marco antes do fim da validade', () => {
    // Aprovado hoje, validade de um mês: vence em 25/12, que é o marco de 30.
    comDocumentoAprovado('org_a', 'doc_venc', '2026-11-25T12:00:00.000Z', 1);
    const avisos = documentosComValidade(c.db, HOJE);
    assert.equal(avisos.length, 1);
    assert.equal(avisos[0]?.tipo, 'documento.vencendo');
    assert.equal(avisos[0]?.janela, 'antes:30:2026-12-25');
    assert.equal(avisos[0]?.organizationId, 'org_a');
    assert.equal(avisos[0]?.caminho, '/central/documentos');
    assert.match(avisos[0]?.corpo ?? '', /25\/12\/2026/);
  });

  it('avisa uma vez por validade quando a data já passou', () => {
    c.db.run("UPDATE documento_versoes SET decidido_em = ? WHERE documento_id = 'doc_venc'", [
      '2026-10-01T12:00:00.000Z',
    ]);
    const avisos = documentosComValidade(c.db, HOJE);
    assert.equal(avisos.length, 1);
    assert.equal(avisos[0]?.tipo, 'documento.vencido');
    assert.equal(avisos[0]?.janela, 'vencido:2026-11-01', 'a janela é a validade, não o dia');
    assert.match(avisos[0]?.titulo ?? '', /Documento vencido/);
  });

  it('tipo sem prazo de validade não vence, e documento descartado sai da conta', () => {
    c.db.run("UPDATE tipos_documento SET validade_meses = NULL WHERE id = 'tpd_cartao_cnpj'");
    assert.equal(documentosComValidade(c.db, HOJE).length, 0, 'sem prazo não vence');

    c.db.run("UPDATE tipos_documento SET validade_meses = 1 WHERE id = 'tpd_cartao_cnpj'");
    c.db.run("UPDATE documentos SET excluido_em = ? WHERE id = 'doc_venc'", [AGORA]);
    assert.equal(documentosComValidade(c.db, HOJE).length, 0, 'descartado não vence');
    c.db.run("UPDATE documentos SET excluido_em = NULL WHERE id = 'doc_venc'");
  });

  it('versão recusada ou superada não conta como aprovada', () => {
    c.db.run(
      `UPDATE documento_versoes SET decisao = 'RECUSADO', motivo = 'Ilegível'
        WHERE documento_id = 'doc_venc'`,
    );
    assert.equal(documentosComValidade(c.db, HOJE).length, 0, 'recusada não vale');

    c.db.run(
      `UPDATE documento_versoes SET decisao = 'APROVADO', motivo = NULL, atual = 0
        WHERE documento_id = 'doc_venc'`,
    );
    assert.equal(documentosComValidade(c.db, HOJE).length, 0, 'superada não vale');
  });

  // O caso da tarefa B-7.14: a empresa reenviou, a Flex recusou a nova versão e
  // o documento continua sem versão válida. O aviso de vencimento precisa
  // sobreviver à recusa — é nesse exato momento que ele importa.
  it('vencido com nova versão recusada continua avisado, uma vez só', () => {
    c.db.run("UPDATE tipos_documento SET validade_meses = 1 WHERE id = 'tpd_cartao_cnpj'");
    c.db.run(
      `INSERT INTO documentos (id, organization_id, tipo_documento_id, titulo, criado_em, atualizado_em)
       VALUES ('doc_recusa', 'org_a', 'tpd_cartao_cnpj', 'Cartão CNPJ 2025', ?, ?)`,
      [AGORA, AGORA],
    );
    const versao = (
      numero: number,
      atual: 0 | 1,
      decisao: string | null,
      decididoEm: string | null,
      motivo: string | null,
    ): void => {
      c.db.run(
        `INSERT INTO documento_versoes
           (id, organization_id, documento_id, numero, atual, nome_original, tipo_mime,
            tamanho_bytes, sha256, storage_chave, storage_adaptador, antivirus_status,
            antivirus_verificado_em, enviado_em, enviado_por_email, enviado_por_area,
            decisao, decidido_em, motivo)
         VALUES (?, 'org_a', 'doc_recusa', ?, ?, 'cartao.pdf', 'application/pdf', 1024, ?, ?,
                 'local', 'LIMPO', ?, ?, 'ana@alfa.test', 'CENTRAL', ?, ?, ?)`,
        [
          `dvs_recusa_${numero}`,
          numero,
          atual,
          String(numero).repeat(64).slice(0, 64),
          `docs/doc_recusa_${numero}.pdf`,
          AGORA,
          AGORA,
          decisao,
          decididoEm,
          motivo,
        ],
      );
    };
    // Versão 1 aprovada em 01/10, validade de um mês: venceu em 01/11.
    versao(1, 1, 'APROVADO', '2026-10-01T12:00:00.000Z', null);

    const semReenvio = documentosComValidade(c.db, HOJE).filter(
      (a) => a.entidadeId === 'doc_recusa',
    );
    assert.equal(semReenvio.length, 1, 'a versão aprovada vencida avisa');
    assert.equal(semReenvio[0]?.janela, 'vencido:2026-11-01');

    // Chega a versão 2 e a Flex a recusa: a versão atual deixa de ser aprovada,
    // mas a empresa continua sem documento válido.
    c.db.run("UPDATE documento_versoes SET atual = 0 WHERE id = 'dvs_recusa_1'");
    versao(2, 1, 'RECUSADO', AGORA, 'Ilegível');
    const comRecusa = documentosComValidade(c.db, HOJE).filter(
      (a) => a.entidadeId === 'doc_recusa',
    );
    assert.equal(comRecusa.length, 1, 'a recusa não apaga nem duplica o aviso');
    assert.equal(comRecusa[0]?.tipo, 'documento.vencido');
    assert.equal(
      comRecusa[0]?.janela,
      'vencido:2026-11-01',
      'mesma janela da versão aprovada: a recusa não reabre o aviso',
    );
    assert.equal(comRecusa[0]?.organizationId, 'org_a');

    // Devolvida para reenviar: mesmo caso, a bola está com a empresa.
    c.db.run(
      `UPDATE documento_versoes SET decisao = 'REENVIAR', motivo = 'Página faltando'
        WHERE id = 'dvs_recusa_2'`,
    );
    assert.equal(
      documentosComValidade(c.db, HOJE).filter((a) => a.entidadeId === 'doc_recusa').length,
      1,
      'pedido de reenvio também mantém o aviso',
    );

    // Pendente de análise cala o aviso: quem deve a resposta é a Flex, e pedir
    // "envie a versão atualizada" a quem já enviou mentiria sobre o estado.
    c.db.run(
      `UPDATE documento_versoes SET decisao = NULL, decidido_em = NULL, motivo = NULL
        WHERE id = 'dvs_recusa_2'`,
    );
    assert.equal(
      documentosComValidade(c.db, HOJE).filter((a) => a.entidadeId === 'doc_recusa').length,
      0,
      'versão em análise não vira cobrança à empresa',
    );
  });

  after(() => c.db.close());
});

// ---------------------------------------------------------------------------
// 4. Chamado sem primeira resposta
// ---------------------------------------------------------------------------

describe('chamado sem primeira resposta além do prazo', () => {
  let c: Cenario;

  function comChamado(
    id: string,
    organizacao: string,
    opcoes: {
      prioridade?: string | null;
      abertoEm?: string;
      primeiraRespostaEm?: string | null;
      status?: string;
    } = {},
  ): void {
    c.db.run(
      `INSERT INTO tickets (id, organization_id, codigo, categoria, assunto, descricao,
                            prioridade, status, aberto_em, primeira_resposta_em, atualizado_em)
       VALUES (?, ?, ?, 'TECNICO', 'Ambiente fora do ar',
               'O ambiente de leilões não responde desde a manhã de hoje.',
               ?, ?, ?, ?, ?)`,
      [
        id,
        organizacao,
        `FX-${id.toUpperCase()}`,
        opcoes.prioridade === undefined ? 'ALTA' : opcoes.prioridade,
        opcoes.status ?? 'ABERTO',
        opcoes.abertoEm ?? horasAtras(5),
        opcoes.primeiraRespostaEm ?? null,
        AGORA,
      ],
    );
  }

  before(() => {
    c = cenarioDuasEmpresas();
  });

  it('avisa a Flex quando o prazo de primeira resposta estoura', () => {
    // Prioridade ALTA tem 240 minutos de primeira resposta (migração 104).
    comChamado('tck_estourado', 'org_a', { abertoEm: horasAtras(5) });
    const avisos = chamadosSemResposta(c.db, T0);
    assert.equal(avisos.length, 1);
    assert.equal(avisos[0]?.tipo, 'chamado.sem_resposta');
    assert.equal(avisos[0]?.organizationId, null, 'aviso do Painel não carrega empresa');
    assert.equal(avisos[0]?.entidadeId, 'tck_estourado');
    assert.equal(avisos[0]?.caminho, '/admin/suporte/tck_estourado');
    assert.match(avisos[0]?.janela ?? '', /^prazo:/);
    assert.match(avisos[0]?.corpo ?? '', /Alfa Leilões/);
  });

  it('dentro do prazo, respondido ou aguardando o cliente não avisa', () => {
    comChamado('tck_dentro', 'org_a', { abertoEm: horasAtras(1) });
    comChamado('tck_respondido', 'org_a', {
      abertoEm: horasAtras(9),
      primeiraRespostaEm: horasAtras(8),
    });
    comChamado('tck_cliente', 'org_a', {
      abertoEm: horasAtras(9),
      status: 'AGUARDANDO_CLIENTE',
    });
    const ids = chamadosSemResposta(c.db, T0).map((a) => a.entidadeId);
    assert.deepEqual(ids, ['tck_estourado']);
  });

  it('chamado sem prioridade classificada não tem prazo, e não avisa', () => {
    comChamado('tck_sem_prioridade', 'org_a', {
      prioridade: null,
      abertoEm: horasAtras(48),
    });
    const ids = chamadosSemResposta(c.db, T0).map((a) => a.entidadeId);
    assert.deepEqual(ids, ['tck_estourado'], 'falta classificar, não falta responder');
  });

  it('a janela muda quando a prioridade muda, porque o prazo é outro', () => {
    const antes = chamadosSemResposta(c.db, T0).find((a) => a.entidadeId === 'tck_estourado');
    c.db.run("UPDATE tickets SET prioridade = 'CRITICA' WHERE id = 'tck_estourado'");
    const depois = chamadosSemResposta(c.db, T0).find((a) => a.entidadeId === 'tck_estourado');
    assert.notEqual(antes?.janela, depois?.janela);
  });

  after(() => c.db.close());
});

// ---------------------------------------------------------------------------
// Um só conversor de política de SLA (tarefa B-7.12, D-B78)
// ---------------------------------------------------------------------------

/**
 * A tabela de SLA tem dois leitores: a fila do Painel (`tabelaDeSla`, com
 * sessão e recorte por página) e a rodada de automações (`politicasDeSla`, sem
 * sessão e varrendo todas as empresas). O `WHERE` é diferente de propósito; o
 * resto — colunas lidas e linha→política — tem de ser o mesmo código, senão as
 * duas cópias divergem em silêncio e a fila passa a dizer "dentro do prazo"
 * enquanto o aviso diz "estourou".
 *
 * Estes testes prendem as duas pontas pelo resultado, não pela forma: mesma
 * entrada no banco, mesma política de saída nos dois chamadores, inclusive no
 * caso que o conversor decide sozinho (`doContrato`, derivado de
 * `organization_id` nulo).
 */
describe('conversor único de política de SLA', () => {
  let c: Cenario;
  let suporte: Contexto;

  before(() => {
    c = cenarioDuasEmpresas();
    suporte = ctxComPapel(c.db, 'SUPORTE');
    // Override do contrato da Alfa: prazo menor que o padrão da Flex.
    c.db.run(
      `INSERT INTO sla_politicas (id, organization_id, prioridade,
                                  primeira_resposta_minutos, resolucao_minutos,
                                  criado_em, atualizado_em)
       VALUES ('sla_alfa_alta', 'org_a', 'ALTA', 30, 120, ?, ?)`,
      [AGORA, AGORA],
    );
  });

  after(() => c.db.close());

  it('os dois chamadores devolvem a mesma política para a mesma entrada', () => {
    const daFila = tabelaDeSla(c.db, suporte, [c.orgA, c.orgB]);
    const daRodada = politicasDeSla(c.db);

    for (const organizacao of [c.orgA, c.orgB]) {
      for (const prioridade of PRIORIDADES_TICKET) {
        assert.deepEqual(
          daRodada.aplicavel(organizacao, prioridade),
          daFila.aplicavel(organizacao, prioridade),
          `divergência em ${organizacao}/${prioridade}`,
        );
      }
    }
  });

  it('o recorte da fila não traz o prazo contratado de empresa fora da página', () => {
    // O teste de equivalência acima cobre as duas empresas do cenário, então
    // não notaria a perda do `WHERE` de `tabelaDeSla`. Uma terceira empresa,
    // fora do recorte, prende essa ponta aqui também: a fila cai no padrão da
    // Flex, a rodada (que varre tudo de propósito) vê o override.
    c.db.run(
      `INSERT INTO organizations (id, razao_social, cnpj, criado_em, atualizado_em)
       VALUES ('org_c', 'Gama Leilões Ltda', '33333333000193', ?, ?)`,
      [AGORA, AGORA],
    );
    c.db.run(
      `INSERT INTO sla_politicas (id, organization_id, prioridade,
                                  primeira_resposta_minutos, resolucao_minutos,
                                  criado_em, atualizado_em)
       VALUES ('sla_gama_alta', 'org_c', 'ALTA', 15, 60, ?, ?)`,
      [AGORA, AGORA],
    );

    const daFila = tabelaDeSla(c.db, suporte, [c.orgA, c.orgB]);
    assert.equal(
      daFila.aplicavel('org_c', 'ALTA')?.id,
      'sla_padrao_alta',
      'fora do recorte, a fila não vê o prazo contratado da Gama',
    );
    assert.equal(politicasDeSla(c.db).aplicavel('org_c', 'ALTA')?.id, 'sla_gama_alta');

    // E com a Gama no recorte, os dois voltam a dizer o mesmo.
    assert.equal(
      tabelaDeSla(c.db, suporte, [c.orgA, 'org_c']).aplicavel('org_c', 'ALTA')?.id,
      'sla_gama_alta',
    );
  });

  it('o override do contrato vence o padrão da Flex nos dois, com o mesmo prazo', () => {
    const daFila = tabelaDeSla(c.db, suporte, [c.orgA]);
    const daRodada = politicasDeSla(c.db);

    const fila = daFila.aplicavel(c.orgA, 'ALTA');
    const rodada = daRodada.aplicavel(c.orgA, 'ALTA');
    assert.equal(fila?.id, 'sla_alfa_alta');
    assert.equal(rodada?.id, 'sla_alfa_alta');
    assert.equal(rodada?.primeiraRespostaMinutos, 30);
    assert.equal(fila?.primeiraRespostaMinutos, 30);
    // Beta não tem override: cai no padrão nos dois leitores.
    assert.equal(daRodada.aplicavel(c.orgB, 'ALTA')?.id, 'sla_padrao_alta');
  });

  it('`doContrato` sai do conversor, e não do chamador', () => {
    const daRodada = politicasDeSla(c.db);
    assert.equal(daRodada.aplicavel(c.orgA, 'ALTA')?.doContrato, true);
    assert.equal(daRodada.aplicavel(c.orgB, 'ALTA')?.doContrato, false);
    assert.equal(daRodada.aplicavel(c.orgB, 'ALTA')?.organizationId, null);

    // Direto no conversor: é `organization_id` nulo que define a resposta.
    assert.equal(
      converterPolitica({
        id: 'sla_x',
        organization_id: null,
        prioridade: 'BAIXA',
        primeira_resposta_minutos: 960,
        resolucao_minutos: 5760,
      }).doContrato,
      false,
    );
    assert.equal(
      converterPolitica({
        id: 'sla_y',
        organization_id: 'org_a',
        prioridade: 'BAIXA',
        primeira_resposta_minutos: 960,
        resolucao_minutos: 5760,
      }).doContrato,
      true,
    );
  });

  it('a lista de colunas basta para o conversor, sem campo em branco', () => {
    // O teste acima compara o resultado dos dois leitores; este prende a lista
    // de colunas. Coluna que saia de `COLUNAS_POLITICA_SLA` não derruba o
    // `SELECT`: ela chega ao conversor como `undefined` e vira `NaN` ou
    // `'undefined'` na política, que é o jeito silencioso de quebrar.
    const linhas = c.db.query<LinhaPolitica>(
      `SELECT ${COLUNAS_POLITICA_SLA} FROM sla_politicas ORDER BY id`,
    );
    assert.ok(linhas.length > 0);
    const politicas = linhas.map(converterPolitica);
    for (const politica of politicas) {
      assert.match(politica.id, /^sla_/);
      assert.ok((PRIORIDADES_TICKET as readonly string[]).includes(politica.prioridade));
      assert.ok(Number.isInteger(politica.primeiraRespostaMinutos));
      assert.ok(Number.isInteger(politica.resolucaoMinutos));
      assert.equal(politica.doContrato, politica.organizationId !== null);
    }
    // `organization_id` precisa de assert próprio: sem a coluna no `SELECT`,
    // `String(undefined)` daria `'undefined'` — diferente de `null`, e a
    // igualdade acima continuaria verdadeira com a política padrão da Flex
    // virando override de contrato de uma empresa que não existe.
    assert.equal(
      politicas.find((p) => p.id === 'sla_padrao_alta')?.organizationId,
      null,
      'a política padrão da Flex não tem empresa',
    );
    assert.equal(politicas.find((p) => p.id === 'sla_alfa_alta')?.organizationId, c.orgA);
  });
});
