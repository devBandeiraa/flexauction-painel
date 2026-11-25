import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import {
  STATUS_LEAD,
  etapaCrm,
  rotuloPublico,
  descricaoPublica,
  entraNoFunil,
  eFechado,
  eStatusLead,
  exigeMotivoDePerda,
  transicoesValidas,
  transicaoPermitida,
  exigirTransicaoValida,
  TransicaoInvalidaError,
  type StatusLead,
} from '../../lib/dominio/lead-status.ts';

describe('mapa de status do lead (D-006)', () => {
  test('cobre os nove estados da seção 7', () => {
    // Seção 7: rascunho; enviado; em análise; aguardando documentos;
    // qualificado; proposta; ganho; perdido; arquivado.
    for (const status of [
      'RASCUNHO',
      'ENVIADO',
      'EM_ANALISE',
      'AGUARDANDO_DOCUMENTOS',
      'QUALIFICADO',
      'PROPOSTA',
      'GANHO',
      'PERDIDO',
      'ARQUIVADO',
    ] as StatusLead[]) {
      assert.ok(STATUS_LEAD.includes(status), `falta o estado ${status} da seção 7`);
    }
  });

  test('cobre as nove etapas do funil da seção 6.2', () => {
    // Seção 6.2: novo, em análise, qualificação, reunião, proposta,
    // negociação, ganho, perdido, arquivado.
    const etapas = new Set(STATUS_LEAD.map((s) => etapaCrm(s)));
    for (const etapa of [
      'NOVO',
      'EM_ANALISE',
      'QUALIFICACAO',
      'REUNIAO',
      'PROPOSTA',
      'NEGOCIACAO',
      'GANHO',
      'PERDIDO',
      'ARQUIVADO',
    ]) {
      assert.ok(etapas.has(etapa as never), `nenhum status mapeia para a etapa ${etapa}`);
    }
  });

  test('cobre os nove rótulos visíveis da seção 4.6', () => {
    // Seção 4.6: rascunho, enviado, em análise, aguardando documentos,
    // em negociação, proposta enviada, aprovado, não aprovado, arquivado.
    const rotulos = new Set(STATUS_LEAD.map((s) => rotuloPublico(s)));
    for (const rotulo of [
      'Rascunho',
      'Enviado',
      'Em análise',
      'Aguardando documentos',
      'Em negociação',
      'Proposta enviada',
      'Aprovado',
      'Não aprovado',
      'Arquivado',
    ]) {
      assert.ok(rotulos.has(rotulo), `nenhum status mostra "${rotulo}" ao interessado`);
    }
  });

  test('todo status tem etapa, rótulo e descrição pública preenchidos', () => {
    for (const status of STATUS_LEAD) {
      assert.ok(etapaCrm(status).length > 0, status);
      assert.ok(rotuloPublico(status).length > 0, status);
      assert.ok(descricaoPublica(status).length > 0, status);
    }
  });

  test('o rascunho fica fora do funil; os demais entram', () => {
    assert.equal(entraNoFunil('RASCUNHO'), false);
    assert.equal(etapaCrm('RASCUNHO'), 'FORA_DO_FUNIL');
    for (const status of STATUS_LEAD.filter((s) => s !== 'RASCUNHO')) {
      assert.equal(entraNoFunil(status), true, status);
    }
  });

  test('etapa interna de qualificação e reunião não vaza para o interessado', () => {
    assert.equal(rotuloPublico('QUALIFICADO'), 'Em análise');
    assert.equal(rotuloPublico('REUNIAO'), 'Em análise');
    for (const status of STATUS_LEAD) {
      assert.ok(
        !/qualific|reuni/i.test(rotuloPublico(status)),
        `o rótulo público de ${status} não deve expor etapa interna`,
      );
    }
  });

  test('aprovado não promete acesso ao sistema de leilões', () => {
    assert.equal(rotuloPublico('GANHO'), 'Aprovado');
    assert.ok(/contrato e implantação/i.test(descricaoPublica('GANHO')));
    for (const status of STATUS_LEAD) {
      assert.ok(
        !/liberad|acesso liberado|já pode acessar/i.test(descricaoPublica(status)),
        `${status} não pode prometer acesso: ele depende de contrato e provisionamento`,
      );
    }
  });

  test('eStatusLead recusa valor fora do domínio', () => {
    assert.equal(eStatusLead('ENVIADO'), true);
    assert.equal(eStatusLead('enviado'), false);
    assert.equal(eStatusLead('INVENTADO'), false);
    assert.equal(eStatusLead(null), false);
    assert.equal(eStatusLead(7), false);
  });

  test('perdido exige motivo de perda; os outros não', () => {
    assert.equal(exigeMotivoDePerda('PERDIDO'), true);
    for (const status of STATUS_LEAD.filter((s) => s !== 'PERDIDO')) {
      assert.equal(exigeMotivoDePerda(status), false, status);
    }
  });

  test('ganho, perdido e arquivado são fechados', () => {
    assert.deepEqual(STATUS_LEAD.filter((s) => eFechado(s)), ['GANHO', 'PERDIDO', 'ARQUIVADO']);
  });
});

describe('transições de status do lead', () => {
  test('o caminho normal do funil é permitido ponta a ponta', () => {
    const caminho: StatusLead[] = [
      'RASCUNHO',
      'ENVIADO',
      'EM_ANALISE',
      'QUALIFICADO',
      'REUNIAO',
      'PROPOSTA',
      'NEGOCIACAO',
      'GANHO',
    ];
    for (let i = 0; i < caminho.length - 1; i += 1) {
      const de = caminho[i] as StatusLead;
      const para = caminho[i + 1] as StatusLead;
      assert.ok(transicaoPermitida(de, para), `${de} -> ${para} deveria ser permitido`);
    }
  });

  test('pular do rascunho direto para ganho é recusado', () => {
    assert.equal(transicaoPermitida('RASCUNHO', 'GANHO'), false);
    assert.throws(() => exigirTransicaoValida('RASCUNHO', 'GANHO'), TransicaoInvalidaError);
  });

  test('voltar de ganho para o funil é recusado', () => {
    for (const para of ['ENVIADO', 'EM_ANALISE', 'PROPOSTA', 'NEGOCIACAO', 'PERDIDO'] as const) {
      assert.equal(transicaoPermitida('GANHO', para), false, `GANHO -> ${para}`);
    }
    assert.equal(transicaoPermitida('GANHO', 'ARQUIVADO'), true);
  });

  test('o erro diz para onde é possível ir', () => {
    try {
      exigirTransicaoValida('RASCUNHO', 'PROPOSTA');
      assert.fail('deveria ter lançado');
    } catch (erro) {
      assert.ok(erro instanceof TransicaoInvalidaError);
      assert.equal(erro.de, 'RASCUNHO');
      assert.equal(erro.para, 'PROPOSTA');
      assert.match(erro.message, /ENVIADO/);
    }
  });

  test('ficar no mesmo status é sempre permitido (gravação idempotente)', () => {
    for (const status of STATUS_LEAD) {
      assert.equal(transicaoPermitida(status, status), true, status);
    }
  });

  test('nenhum status aponta para si mesmo na lista de próximos', () => {
    for (const status of STATUS_LEAD) {
      assert.ok(!transicoesValidas(status).includes(status), status);
    }
  });

  test('todo status alcança um fechamento e nenhum é beco sem saída', () => {
    for (const status of STATUS_LEAD) {
      assert.ok(transicoesValidas(status).length > 0, `${status} não tem saída`);
    }
    // Todo status não fechado tem caminho até ARQUIVADO (busca em largura).
    for (const inicio of STATUS_LEAD) {
      const vistos = new Set<StatusLead>([inicio]);
      const fila: StatusLead[] = [inicio];
      let achou = false;
      while (fila.length > 0) {
        const atual = fila.shift() as StatusLead;
        if (atual === 'ARQUIVADO') {
          achou = true;
          break;
        }
        for (const proximo of transicoesValidas(atual)) {
          if (!vistos.has(proximo)) {
            vistos.add(proximo);
            fila.push(proximo);
          }
        }
      }
      assert.ok(achou, `${inicio} não alcança ARQUIVADO`);
    }
  });

  test('todo status é alcançável a partir do rascunho', () => {
    const vistos = new Set<StatusLead>(['RASCUNHO']);
    const fila: StatusLead[] = ['RASCUNHO'];
    while (fila.length > 0) {
      const atual = fila.shift() as StatusLead;
      for (const proximo of transicoesValidas(atual)) {
        if (!vistos.has(proximo)) {
          vistos.add(proximo);
          fila.push(proximo);
        }
      }
    }
    for (const status of STATUS_LEAD) {
      assert.ok(vistos.has(status), `${status} é inalcançável a partir de RASCUNHO`);
    }
  });
});
