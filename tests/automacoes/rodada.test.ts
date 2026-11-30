/**
 * A rodada das automações: idempotência, destinatário, opt-out e extrato
 * (seção 6.10; tarefa 7.10).
 *
 * O que estes testes protegem, em ordem de gravidade:
 *
 *  1. **isolamento entre empresas.** O aviso nasce da linha de uma empresa e
 *     não pode alcançar ninguém de outra. Medido na rodada inteira, e não só na
 *     função de destinatário: é a rodada que junta aviso e pessoa, e é ali que
 *     um recorte trocado viraria vazamento;
 *  2. **idempotência.** Rodar duas vezes no mesmo dia, e todo dia dentro da
 *     faixa do marco, não duplica aviso. É a promessa da tarefa, e ela é do
 *     banco (chave UNIQUE), não de memória;
 *  3. **opt-out respeitado.** Quem desligou o e-mail de um tipo não recebe
 *     e-mail daquele tipo pela automação — o aviso interno continua, porque ele
 *     é a caixa da pessoa;
 *  4. **quem recebe.** Só gente com a permissão do catálogo, ativa e com
 *     vínculo vivo. Responsável assume o aviso interno quando existe;
 *  5. **extrato.** Cada execução deixa linha em `automacao_rodadas` com os
 *     contadores e um evento de auditoria com ator `SISTEMA`, na mesma
 *     transação do fechamento.
 */
import { afterEach, beforeEach, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { cenarioDuasEmpresas, T0, type Cenario } from '../ajuda/cenario.ts';
import {
  abrirBanco,
  type Banco,
  type Linha,
  type Parametros,
} from '../../lib/db/driver.ts';
import { comContratoVigente, representanteLegalDa } from '../ajuda/contrato-ativo.ts';
import { criarArmazenamentoLocal } from '../../lib/integracoes/armazenamento/index.ts';
import {
  criarPortaEmailDev,
  definirPortaEmail,
} from '../../lib/integracoes/email/index.ts';
import {
  criarPortaWhatsAppDev,
  definirPortaWhatsApp,
} from '../../lib/integracoes/whatsapp/index.ts';
import { definirEscritor } from '../../lib/log.ts';
import { rodadaDeAutomacoes, ultimasRodadas } from '../../lib/automacoes/rodada.ts';
import { destinatariosPorPermissao } from '../../lib/automacoes/destinatarios.ts';

definirEscritor(() => {});

const armazenamento = criarArmazenamentoLocal({
  raiz: mkdtempSync(join(tmpdir(), 'flex-rodada-')),
});

const AGORA = T0.toISOString();

type Caixa = ReturnType<typeof criarPortaEmailDev>;
let email: Caixa;

beforeEach(() => {
  email = criarPortaEmailDev();
  definirPortaEmail(email);
  // Sem fornecedor contratado, o canal de WhatsApp não existe. É o estado real.
  definirPortaWhatsApp(criarPortaWhatsAppDev({ ativo: false }));
});

afterEach(() => {
  definirPortaEmail(null);
  definirPortaWhatsApp(null);
});

/** O dia `n` dias depois de 2026-11-25 (o dia de `T0`), em calendário puro. */
function daquiA(n: number): string {
  const base = new Date(Date.UTC(2026, 10, 25));
  base.setUTCDate(base.getUTCDate() + n);
  return base.toISOString().slice(0, 10);
}

type LinhaAviso = {
  id: string;
  organization_id: string | null;
  destinatario_user_id: string;
  tipo: string;
  chave_idempotencia: string | null;
};

function avisosNoBanco(c: Cenario, tipo?: string): LinhaAviso[] {
  return c.db.query<LinhaAviso>(
    `SELECT id, organization_id, destinatario_user_id, tipo, chave_idempotencia
       FROM notificacoes
      ${tipo ? 'WHERE tipo = ?' : ''}
      ORDER BY destinatario_user_id, tipo`,
    tipo ? [tipo] : [],
  );
}

/** Um contrato ativo em cada empresa, com o fim de vigência no marco de 30. */
async function comContratosVencendo(c: Cenario): Promise<void> {
  for (const organizacao of ['org_a', 'org_b']) {
    const feito = await comContratoVigente(c, armazenamento, {
      organizacao,
      leadId: `led_ctr_${organizacao}`,
      cnpj: organizacao === 'org_a' ? '11111111000191' : '22222222000192',
    });
    c.db.run('UPDATE contratos SET vigencia_fim_em = ? WHERE id = ?', [
      daquiA(30),
      feito.contratoId,
    ]);
  }
}

// ---------------------------------------------------------------------------
// Isolamento entre empresas
// ---------------------------------------------------------------------------

describe('a rodada não cruza empresas', () => {
  it('o aviso de cada contrato só alcança gente da empresa dele', async () => {
    const c = cenarioDuasEmpresas();
    try {
      await comContratosVencendo(c);

      const resumo = await rodadaDeAutomacoes(c.db, {
        agora: T0,
        somente: ['contrato.vencendo'],
        despachar: false,
      });
      const linha = resumo.porAutomacao[0];
      assert.equal(linha?.avaliados, 2, 'os dois contratos estão no marco');
      assert.ok((linha?.notificados ?? 0) >= 2);

      const avisos = avisosNoBanco(c, 'contrato.vencendo');
      assert.ok(avisos.length >= 2);

      // Para cada aviso: a empresa dele é a da pessoa que o recebeu. É a
      // afirmação que um recorte trocado quebraria.
      for (const aviso of avisos) {
        const vinculo = c.db.one<{ organization_id: string | null }>(
          `SELECT organization_id FROM memberships
            WHERE user_id = ? AND revogado_em IS NULL`,
          [aviso.destinatario_user_id],
        );
        assert.equal(
          aviso.organization_id,
          vinculo?.organization_id ?? null,
          `aviso ${aviso.id} foi para alguém de outra empresa`,
        );
      }

      // E ninguém de Beta recebeu aviso de Alfa, nem o contrário.
      const cruzados = c.db.query<{ total: number }>(
        `SELECT COUNT(*) AS total
           FROM notificacoes n
           JOIN memberships m ON m.user_id = n.destinatario_user_id
                             AND m.revogado_em IS NULL
          WHERE n.organization_id IS NOT NULL
            AND m.organization_id IS NOT NULL
            AND n.organization_id <> m.organization_id`,
      );
      assert.equal(Number(cruzados[0]?.total), 0);
    } finally {
      c.db.close();
    }
  });

  it('a busca de destinatário filtra por empresa e por permissão', async () => {
    const c = cenarioDuasEmpresas();
    try {
      const deAlfa = destinatariosPorPermissao(c.db, 'org_a', 'documento.enviar');
      const deBeta = destinatariosPorPermissao(c.db, 'org_b', 'documento.enviar');
      assert.deepEqual(deAlfa, ['usr_a']);
      assert.deepEqual(deBeta, ['usr_b']);

      // Equipe da Flex: vínculo sem empresa, e a permissão é do Painel.
      assert.deepEqual(destinatariosPorPermissao(c.db, null, 'suporte.responder'), ['usr_f']);
      assert.deepEqual(
        destinatariosPorPermissao(c.db, null, 'documento.enviar'),
        [],
        'permissão de cliente não acha ninguém na Flex',
      );

      // Vínculo revogado e usuário desativado saem da lista.
      c.db.run("UPDATE memberships SET revogado_em = ? WHERE user_id = 'usr_a'", [AGORA]);
      assert.deepEqual(destinatariosPorPermissao(c.db, 'org_a', 'documento.enviar'), []);
      c.db.run("UPDATE memberships SET revogado_em = NULL WHERE user_id = 'usr_a'");

      c.db.run("UPDATE users SET ativo = 0 WHERE id = 'usr_a'");
      assert.deepEqual(destinatariosPorPermissao(c.db, 'org_a', 'documento.enviar'), []);
      c.db.run("UPDATE users SET ativo = 1 WHERE id = 'usr_a'");

      c.db.run("UPDATE users SET bloqueado_em = ? WHERE id = 'usr_a'", [AGORA]);
      assert.deepEqual(destinatariosPorPermissao(c.db, 'org_a', 'documento.enviar'), []);
    } finally {
      c.db.close();
    }
  });
});

// ---------------------------------------------------------------------------
// Idempotência
// ---------------------------------------------------------------------------

describe('rodar de novo não duplica aviso', () => {
  it('a segunda rodada do mesmo dia conta repetidos e não cria nada', async () => {
    const c = cenarioDuasEmpresas();
    try {
      await comContratosVencendo(c);

      const primeira = await rodadaDeAutomacoes(c.db, {
        agora: T0,
        somente: ['contrato.vencendo'],
        despachar: false,
      });
      const criadosNaPrimeira = primeira.porAutomacao[0]?.notificados ?? 0;
      assert.ok(criadosNaPrimeira > 0);
      const depoisDaPrimeira = avisosNoBanco(c, 'contrato.vencendo').length;

      const segunda = await rodadaDeAutomacoes(c.db, {
        agora: new Date(T0.getTime() + 3_600_000),
        somente: ['contrato.vencendo'],
        despachar: false,
      });
      assert.equal(segunda.porAutomacao[0]?.notificados, 0, 'nada novo');
      assert.equal(
        segunda.porAutomacao[0]?.repetidos,
        criadosNaPrimeira,
        'cada aviso da primeira volta como repetido',
      );
      assert.equal(avisosNoBanco(c, 'contrato.vencendo').length, depoisDaPrimeira);
    } finally {
      c.db.close();
    }
  });

  it('rodar todo dia dentro da faixa não repete o mesmo marco', async () => {
    const c = cenarioDuasEmpresas();
    try {
      await comContratosVencendo(c);

      // Dia do marco de 30: avisa.
      await rodadaDeAutomacoes(c.db, {
        agora: T0,
        somente: ['contrato.vencendo'],
        despachar: false,
      });
      const apos30 = avisosNoBanco(c, 'contrato.vencendo').length;
      assert.ok(apos30 > 0);

      // Dias seguintes, dentro da faixa mas fora dos marcos: nada sai.
      for (const diasDepois of [1, 2, 3]) {
        const resumo = await rodadaDeAutomacoes(c.db, {
          agora: new Date(T0.getTime() + diasDepois * 86_400_000),
          somente: ['contrato.vencendo'],
          despachar: false,
        });
        assert.equal(resumo.porAutomacao[0]?.avaliados, 0, `dia +${diasDepois}`);
      }
      assert.equal(avisosNoBanco(c, 'contrato.vencendo').length, apos30);

      // No marco de 7 dias sai um aviso novo, com janela própria.
      const no7 = await rodadaDeAutomacoes(c.db, {
        agora: new Date(T0.getTime() + 23 * 86_400_000),
        somente: ['contrato.vencendo'],
        despachar: false,
      });
      assert.ok((no7.porAutomacao[0]?.notificados ?? 0) > 0, 'o marco de 7 é outro aviso');
      const chaves = avisosNoBanco(c, 'contrato.vencendo')
        .map((a) => String(a.chave_idempotencia))
        .filter((chave) => chave.includes('antes:7'));
      assert.ok(chaves.length > 0);
    } finally {
      c.db.close();
    }
  });
});

// ---------------------------------------------------------------------------
// Opt-out
// ---------------------------------------------------------------------------

describe('a automação respeita o opt-out', () => {
  /** Um documento aprovado em Alfa, vencendo no marco de 30 dias. */
  function comDocumentoVencendo(c: Cenario): void {
    c.db.run("UPDATE tipos_documento SET validade_meses = 1 WHERE id = 'tpd_cartao_cnpj'");
    c.db.run(
      `INSERT INTO documentos (id, organization_id, tipo_documento_id, titulo, criado_em, atualizado_em)
       VALUES ('doc_opt', 'org_a', 'tpd_cartao_cnpj', 'Cartão CNPJ', ?, ?)`,
      [AGORA, AGORA],
    );
    c.db.run(
      `INSERT INTO documento_versoes
         (id, organization_id, documento_id, numero, atual, nome_original, tipo_mime,
          tamanho_bytes, sha256, storage_chave, storage_adaptador, antivirus_status,
          antivirus_verificado_em, enviado_em, enviado_por_email, enviado_por_area,
          decisao, decidido_em)
       VALUES ('dvs_opt', 'org_a', 'doc_opt', 1, 1, 'cartao.pdf', 'application/pdf', 1024,
               ?, 'docs/opt.pdf', 'local', 'LIMPO', ?, ?, 'ana@alfa.test', 'CENTRAL',
               'APROVADO', ?)`,
      [
        'c'.repeat(64),
        AGORA,
        AGORA,
        // Aprovado hoje, validade de um mês: vence no marco de 30 dias.
        '2026-11-25T12:00:00.000Z',
      ],
    );
  }

  it('sem opt-out, o e-mail sai; com opt-out, só o aviso interno', async () => {
    const c = cenarioDuasEmpresas();
    try {
      comDocumentoVencendo(c);
      c.db.run("UPDATE users SET email = 'ana@alfa.test' WHERE id = 'usr_a'");

      await rodadaDeAutomacoes(c.db, {
        agora: T0,
        somente: ['documento.validade'],
        despachar: true,
      });
      assert.equal(email.caixaDeSaida().length, 1, 'o canal padrão do tipo é e-mail');
      const enviados = c.db
        .query<{ status: string; canal: string }>(
          "SELECT status, canal FROM notificacao_envios WHERE destinatario_user_id = 'usr_a'",
        )
        .map((linha) => `${String(linha.canal)}:${String(linha.status)}`);
      assert.deepEqual(enviados, ['EMAIL:ENVIADO']);
    } finally {
      c.db.close();
    }
  });

  it('e-mail desligado para o tipo não sai, e o sino continua', async () => {
    const c = cenarioDuasEmpresas();
    try {
      comDocumentoVencendo(c);
      c.db.run(
        `INSERT INTO notificacao_preferencias (user_id, tipo, canal, ativo, atualizado_em)
         VALUES ('usr_a', 'documento.vencendo', 'EMAIL', 0, ?)`,
        [AGORA],
      );

      await rodadaDeAutomacoes(c.db, {
        agora: T0,
        somente: ['documento.validade'],
        despachar: true,
      });

      assert.equal(email.caixaDeSaida().length, 0, 'nenhum e-mail para quem desligou');
      assert.equal(
        c.db.query("SELECT id FROM notificacao_envios WHERE canal = 'EMAIL'").length,
        0,
        'opt-out não gera tentativa no histórico',
      );
      const internos = avisosNoBanco(c, 'documento.vencendo');
      assert.equal(internos.length, 1, 'o sino não se desliga');
      assert.equal(internos[0]?.destinatario_user_id, 'usr_a');
    } finally {
      c.db.close();
    }
  });
});

// ---------------------------------------------------------------------------
// Quem recebe o aviso interno do Painel
// ---------------------------------------------------------------------------

describe('aviso interno do Painel', () => {
  function comChamadoEstourado(c: Cenario, responsavel: string | null): void {
    c.db.run(
      `INSERT INTO tickets (id, organization_id, codigo, categoria, assunto, descricao,
                            prioridade, status, aberto_em, atualizado_em, responsavel_user_id)
       VALUES ('tck_1', 'org_a', 'FX-1', 'TECNICO', 'Ambiente fora do ar',
               'O ambiente de leilões não responde desde a manhã de hoje.',
               'ALTA', 'ABERTO', ?, ?, ?)`,
      [new Date(T0.getTime() - 5 * 3_600_000).toISOString(), AGORA, responsavel],
    );
  }

  it('nasce sem empresa e vai para a equipe da Flex', async () => {
    const c = cenarioDuasEmpresas();
    try {
      comChamadoEstourado(c, null);
      await rodadaDeAutomacoes(c.db, {
        agora: T0,
        somente: ['chamado.sem_resposta'],
        despachar: false,
      });

      const avisos = avisosNoBanco(c, 'chamado.sem_resposta');
      assert.equal(avisos.length, 1);
      assert.equal(avisos[0]?.organization_id, null, 'aviso do Painel não tem empresa');
      assert.equal(avisos[0]?.destinatario_user_id, 'usr_f');
    } finally {
      c.db.close();
    }
  });

  it('com responsável, o aviso é só dele', async () => {
    const c = cenarioDuasEmpresas();
    try {
      // Um segundo usuário da Flex com a mesma permissão: sem responsável, os
      // dois receberiam.
      c.db.run(
        `INSERT INTO users (id, escopo, nome, email, senha_hash, criado_em, atualizado_em)
         VALUES ('usr_f2', 'FLEX', 'Dani (Flex)', 'dani@flex.test', 'h', ?, ?)`,
        [AGORA, AGORA],
      );
      c.db.run(
        `INSERT INTO memberships (id, user_id, organization_id, role_id, principal, criado_em, atualizado_em)
         VALUES ('mem_f2', 'usr_f2', NULL, 'rol_suporte', 0, ?, ?)`,
        [AGORA, AGORA],
      );
      comChamadoEstourado(c, 'usr_f2');

      await rodadaDeAutomacoes(c.db, {
        agora: T0,
        somente: ['chamado.sem_resposta'],
        despachar: false,
      });
      const avisos = avisosNoBanco(c, 'chamado.sem_resposta');
      assert.equal(avisos.length, 1);
      assert.equal(avisos[0]?.destinatario_user_id, 'usr_f2');
    } finally {
      c.db.close();
    }
  });

  it('responsável sem a permissão devolve o aviso para a equipe', async () => {
    const c = cenarioDuasEmpresas();
    try {
      c.db.run(
        `INSERT INTO users (id, escopo, nome, email, senha_hash, criado_em, atualizado_em)
         VALUES ('usr_f3', 'FLEX', 'Edu (Flex)', 'edu@flex.test', 'h', ?, ?)`,
        [AGORA, AGORA],
      );
      // `rol_financeiro` não tem `suporte.responder`.
      c.db.run(
        `INSERT INTO memberships (id, user_id, organization_id, role_id, principal, criado_em, atualizado_em)
         VALUES ('mem_f3', 'usr_f3', NULL, 'rol_financeiro', 0, ?, ?)`,
        [AGORA, AGORA],
      );
      comChamadoEstourado(c, 'usr_f3');

      await rodadaDeAutomacoes(c.db, {
        agora: T0,
        somente: ['chamado.sem_resposta'],
        despachar: false,
      });
      const destinos = avisosNoBanco(c, 'chamado.sem_resposta').map(
        (a) => a.destinatario_user_id,
      );
      assert.deepEqual(destinos, ['usr_f'], 'o aviso não fica numa caixa que ninguém abre');
    } finally {
      c.db.close();
    }
  });
});

// ---------------------------------------------------------------------------
// Extrato: linha da rodada e trilha
// ---------------------------------------------------------------------------

describe('cada rodada deixa extrato', () => {
  it('grava contadores, fecha a linha e registra na trilha com ator SISTEMA', async () => {
    const c = cenarioDuasEmpresas();
    try {
      await comContratosVencendo(c);
      const resumo = await rodadaDeAutomacoes(c.db, { agora: T0, despachar: false });

      assert.equal(resumo.dia, '2026-11-25');
      assert.equal(resumo.porAutomacao.length, 4, 'as quatro automações do catálogo');

      const linhas = c.db.query<{
        id: string;
        automacao: string;
        dia: string;
        concluida_em: string | null;
        avaliados: number;
        notificados: number;
        falhas: number;
      }>('SELECT * FROM automacao_rodadas ORDER BY automacao');
      assert.equal(linhas.length, 4);
      for (const linha of linhas) {
        assert.ok(linha.concluida_em, `${linha.automacao} ficou sem fechar`);
        assert.equal(linha.dia, '2026-11-25');
        assert.equal(Number(linha.falhas), 0);
      }

      const contrato = linhas.find((l) => l.automacao === 'contrato.vencendo');
      assert.equal(Number(contrato?.avaliados), 2);
      assert.ok(Number(contrato?.notificados) >= 2);

      // Um evento de trilha por rodada, com ator de sistema e os contadores.
      const eventos = c.db.query<{
        ator_tipo: string;
        origem_area: string;
        entidade_id: string;
        detalhe: string | null;
      }>(
        `SELECT ator_tipo, origem_area, entidade_id, detalhe
           FROM audit_log WHERE acao = 'automacao.rodada' ORDER BY ocorrido_em`,
      );
      assert.equal(eventos.length, 4);
      for (const evento of eventos) {
        assert.equal(evento.ator_tipo, 'SISTEMA');
        assert.equal(evento.origem_area, 'SISTEMA');
        assert.ok(
          linhas.some((l) => l.id === evento.entidade_id),
          'o evento aponta para a linha da rodada',
        );
        const detalhe = JSON.parse(String(evento.detalhe)) as Record<string, unknown>;
        assert.equal(detalhe.dia, '2026-11-25');
        assert.ok('notificados' in detalhe && 'repetidos' in detalhe);
      }

      const ultimas = ultimasRodadas(c.db);
      assert.equal(ultimas.length, 4);
      assert.ok(ultimas.every((r) => r.concluidaEm !== null));
    } finally {
      c.db.close();
    }
  });

  it('a abertura da rodada também fica na trilha, com ator, data e origem', async () => {
    const c = cenarioDuasEmpresas();
    try {
      await comContratosVencendo(c);

      await rodadaDeAutomacoes(c.db, {
        agora: T0,
        somente: ['contrato.vencendo'],
        despachar: false,
      });

      const linha = c.db.one<{ id: string; iniciada_em: string }>(
        'SELECT id, iniciada_em FROM automacao_rodadas',
      );
      assert.ok(linha, 'a rodada abriu uma linha');

      // A pergunta que a trilha precisa responder é "esta rodada foi
      // disparada?", e não só "ela terminou": rodada que morre no meio nunca
      // chega ao evento de fechamento.
      const aberturas = c.db.query<{
        ator_tipo: string;
        ator_nome: string | null;
        origem_area: string;
        entidade: string;
        entidade_id: string;
        ocorrido_em: string;
        detalhe: string | null;
      }>(
        `SELECT ator_tipo, ator_nome, origem_area, entidade, entidade_id,
                ocorrido_em, detalhe
           FROM audit_log WHERE acao = 'automacao.rodada.iniciada'`,
      );
      assert.equal(aberturas.length, 1, 'uma abertura, uma linha de trilha');
      const abertura = aberturas[0];
      assert.equal(abertura?.ator_tipo, 'SISTEMA');
      assert.equal(abertura?.ator_nome, 'sistema', 'o autor da rodada é o sistema');
      assert.equal(abertura?.origem_area, 'SISTEMA');
      assert.equal(abertura?.entidade, 'automacao_rodada');
      assert.equal(abertura?.entidade_id, linha?.id);
      assert.equal(abertura?.ocorrido_em, linha?.iniciada_em);
      const detalhe = JSON.parse(String(abertura?.detalhe)) as Record<string, unknown>;
      assert.equal(detalhe.automacao, 'contrato.vencendo');
      assert.equal(detalhe.dia, '2026-11-25');

      // E o fechamento continua no seu evento: são dois marcos, não um.
      const fechamentos = c.db.one<{ n: number }>(
        `SELECT COUNT(*) AS n FROM audit_log WHERE acao = 'automacao.rodada'`,
      );
      assert.equal(Number(fechamentos?.n), 1);
    } finally {
      c.db.close();
    }
  });

  it('abertura que não consegue ir para a trilha desfaz a linha da rodada', async () => {
    const c = cenarioDuasEmpresas();
    try {
      await comContratosVencendo(c);

      // Trilha recusada na marra: é o único jeito de medir "na mesma
      // transação". Se o INSERT da rodada estivesse fora dela, a linha
      // sobreviveria ao evento perdido — rodada sem trilha, exatamente o que a
      // tarefa proíbe.
      //
      // A recusa só vale **depois** de a linha da rodada existir (o
      // `quebrarApos` de `tests/auditoria/cobertura.test.ts`): sem essa
      // condição, uma implementação que gravasse a trilha antes do INSERT
      // também passaria — e o teste estaria afirmando que não sobreviveu uma
      // escrita que nunca começou.
      c.db.run(
        `CREATE TRIGGER t_sem_trilha BEFORE INSERT ON audit_log
           WHEN NEW.acao = 'automacao.rodada.iniciada'
            AND (SELECT COUNT(*) FROM automacao_rodadas WHERE id = NEW.entidade_id) = 1
           BEGIN SELECT RAISE(ABORT, 'trilha indisponivel'); END`,
      );

      await assert.rejects(() =>
        rodadaDeAutomacoes(c.db, {
          agora: T0,
          somente: ['contrato.vencendo'],
          despachar: false,
        }),
      );

      const linhas = c.db.one<{ n: number }>('SELECT COUNT(*) AS n FROM automacao_rodadas');
      assert.equal(Number(linhas?.n), 0, 'a linha da rodada voltou atrás com a trilha');
    } finally {
      c.db.run('DROP TRIGGER IF EXISTS t_sem_trilha');
      c.db.close();
    }
  });

  it('rodada concorrente na mesma janela conta repetido, não falha', async () => {
    // Duas rodadas de verdade, cada uma na sua conexão: `:memory:` não se
    // compartilha, então o cenário vai para um arquivo. A ordem encenada é a
    // que acontece quando dois agendadores disparam juntos — a nossa rodada
    // **lê** (vínculo do destinatário), a outra grava e confirma, e só então a
    // nossa tenta escrever. Em WAL isso não dá `UNIQUE constraint failed`: dá
    // `database is locked` (`SQLITE_BUSY_SNAPSHOT`), e é por isso que a regra
    // não pode depender da mensagem do erro.
    const arquivo = join(mkdtempSync(join(tmpdir(), 'flex-corrida-')), 'flex.db');
    const molde = cenarioDuasEmpresas();
    await comContratosVencendo(molde);
    // O arquivo nasce com o cenário e **sem** aviso nenhum.
    molde.db.run('VACUUM INTO ?', [arquivo]);

    // Numa rodada descartável, aprende quais avisos a janela de hoje gera: são
    // eles que a outra rodada vai gravar primeiro.
    await rodadaDeAutomacoes(molde.db, {
      agora: T0,
      somente: ['contrato.vencendo'],
      despachar: false,
    });
    const esperados = molde.db.query<{
      organization_id: string | null;
      destinatario_user_id: string;
      tipo: string;
      area: string;
      titulo: string;
      corpo: string;
      chave_idempotencia: string | null;
      criada_em: string;
    }>(
      `SELECT organization_id, destinatario_user_id, tipo, area, titulo, corpo,
              chave_idempotencia, criada_em
         FROM notificacoes WHERE tipo = 'contrato.vencendo'`,
    );
    molde.db.close();
    assert.ok(esperados.length > 0, 'a janela de hoje gera avisos');

    const outra = abrirBanco(arquivo);
    const nossa = abrirBanco(arquivo);
    try {
      let jaCorreu = false;
      const nossaNaCorrida: Banco = {
        caminho: nossa.caminho,
        query: nossa.query.bind(nossa),
        run: nossa.run.bind(nossa),
        exec: nossa.exec.bind(nossa),
        close: nossa.close.bind(nossa),
        transacao: nossa.transacao.bind(nossa),
        one<T extends Linha = Linha>(sql: string, parametros?: Parametros) {
          const linha = nossa.one<T>(sql, parametros);
          // A leitura de vínculo é a primeira coisa que `notificar` faz dentro
          // da nossa transação. É o momento exato em que a outra rodada tem de
          // confirmar para a corrida ser a real.
          if (!jaCorreu && /FROM memberships/i.test(sql)) {
            jaCorreu = true;
            outra.transacao(() => {
              esperados.forEach((aviso, i) => {
                outra.run(
                  `INSERT INTO notificacoes (
                     id, organization_id, destinatario_user_id, tipo, area,
                     titulo, corpo, chave_idempotencia, criada_em
                   ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
                  [
                    `ntf_corrida_${i}`,
                    aviso.organization_id,
                    aviso.destinatario_user_id,
                    aviso.tipo,
                    aviso.area,
                    aviso.titulo,
                    aviso.corpo,
                    aviso.chave_idempotencia,
                    aviso.criada_em,
                  ],
                );
              });
            });
          }
          return linha;
        },
      };

      const resumo = (
        await rodadaDeAutomacoes(nossaNaCorrida, {
          agora: T0,
          somente: ['contrato.vencendo'],
          despachar: false,
        })
      ).porAutomacao[0];

      assert.ok(jaCorreu, 'a outra rodada entrou no meio, senão o teste não mediu nada');
      assert.equal(resumo?.falhas, 0, 'perder a corrida não é falha da rodada');
      assert.equal(resumo?.erro, null);
      assert.equal(resumo?.notificados, 0, 'nada novo saiu');
      assert.equal(resumo?.repetidos, esperados.length, 'cada aviso volta como repetido');

      // E o aviso continua existindo uma vez só: é a promessa da idempotência.
      const porChave = nossa.query<{ chave_idempotencia: string; n: number }>(
        `SELECT chave_idempotencia, COUNT(*) AS n FROM notificacoes
           WHERE tipo = 'contrato.vencendo' GROUP BY chave_idempotencia`,
      );
      assert.equal(porChave.length, esperados.length);
      for (const linha of porChave) assert.equal(Number(linha.n), 1);

      // O extrato grava o mesmo que o resumo devolveu.
      const linhaDaRodada = nossa.one<{ falhas: number; repetidos: number; erro: string | null }>(
        'SELECT falhas, repetidos, erro FROM automacao_rodadas WHERE id = ?',
        [resumo?.rodadaId ?? ''],
      );
      assert.equal(Number(linhaDaRodada?.falhas), 0);
      assert.equal(Number(linhaDaRodada?.repetidos), esperados.length);
      assert.equal(linhaDaRodada?.erro, null);
    } finally {
      outra.close();
      nossa.close();
    }
  });

  it('erro de validação do domínio continua sendo falha, não repetição', async () => {
    const c = cenarioDuasEmpresas();
    try {
      await comContratosVencendo(c);

      // Primeira rodada: os avisos existem, com as chaves gravadas.
      const primeira = await rodadaDeAutomacoes(c.db, {
        agora: T0,
        somente: ['contrato.vencendo'],
        despachar: false,
      });
      assert.ok((primeira.porAutomacao[0]?.notificados ?? 0) > 0);

      // Agora o vínculo do destinatário cai. A segunda rodada erra por
      // validação — e existe aviso com a mesma chave. Sem a conferência do
      // tipo do erro, isso viraria "repetido" e esconderia o defeito.
      c.db.run('UPDATE memberships SET revogado_em = ? WHERE organization_id IS NULL', [AGORA]);
      // E a chave fica fora do alcance da conferência prévia, para que a falha
      // chegue ao `catch` em vez de voltar como repetida logo na entrada.
      c.db.run(`UPDATE notificacoes SET destinatario_user_id = 'usr_s' WHERE tipo = ?`, [
        'contrato.vencendo',
      ]);

      const segunda = await rodadaDeAutomacoes(c.db, {
        agora: new Date(T0.getTime() + 60_000),
        somente: ['contrato.vencendo'],
        despachar: false,
      });
      const resumo = segunda.porAutomacao[0];
      assert.equal(resumo?.notificados, 0);
      // Sem ninguém com vínculo vivo, a lacuna aparece — como lacuna ou como
      // falha, nunca como repetição.
      assert.equal(resumo?.repetidos, 0, 'erro de validação não é repetição');
    } finally {
      c.db.close();
    }
  });

  it('condição devida sem ninguém a avisar conta como lacuna, não como falha', async () => {
    const c = cenarioDuasEmpresas();
    try {
      await comContratosVencendo(c);
      // Ninguém mais em Alfa com `contrato.ler`: nem a admin, nem a
      // representante legal que o contrato criou.
      c.db.run(
        `UPDATE memberships SET revogado_em = ?
          WHERE organization_id = 'org_a'`,
        [AGORA],
      );

      const resumo = await rodadaDeAutomacoes(c.db, {
        agora: T0,
        somente: ['contrato.vencendo'],
        despachar: false,
      });
      const linha = resumo.porAutomacao[0];
      assert.equal(linha?.avaliados, 2);
      assert.equal(linha?.semDestinatario, 1, 'Alfa ficou sem quem avisar');
      assert.equal(linha?.falhas, 0, 'lacuna de cadastro não é falha');
      assert.equal(linha?.erro, null);

      const avisos = avisosNoBanco(c, 'contrato.vencendo');
      assert.ok(
        avisos.every((a) => a.organization_id === 'org_b'),
        'só Beta foi avisada',
      );
    } finally {
      c.db.close();
    }
  });

  it('o representante legal da empresa também é avisado do vencimento', async () => {
    const c = cenarioDuasEmpresas();
    try {
      await comContratosVencendo(c);
      const legal = representanteLegalDa(c, 'org_a');

      await rodadaDeAutomacoes(c.db, {
        agora: T0,
        somente: ['contrato.vencendo'],
        despachar: false,
      });
      const destinos = avisosNoBanco(c, 'contrato.vencendo')
        .filter((a) => a.organization_id === 'org_a')
        .map((a) => a.destinatario_user_id);
      assert.ok(destinos.includes('usr_a'), 'a administradora da empresa');
      assert.ok(destinos.includes(legal), 'e quem assina');
    } finally {
      c.db.close();
    }
  });
});
