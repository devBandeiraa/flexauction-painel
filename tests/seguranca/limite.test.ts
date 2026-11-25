import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { bancoMigrado } from '../ajuda/banco.ts';
import {
  consumirLimite,
  limiteDa,
  limites,
  limparLimitesAntigos,
  perdoarIdentidade,
  restanteDoLimite,
} from '../../lib/seguranca/limite.ts';
import { definirEscritor } from '../../lib/log.ts';

const T0 = new Date('2026-11-25T12:00:00.000Z');

function emSegundos(segundos: number): Date {
  return new Date(T0.getTime() + segundos * 1000);
}

// O limite registra aviso em log; o teste não precisa da saída.
definirEscritor(() => {});

describe('rate limiting — por identidade', () => {
  test('aceita até o teto e recusa a tentativa seguinte', () => {
    const db = bancoMigrado();
    const teto = limiteDa('login').porIdentidade;

    for (let i = 0; i < teto; i += 1) {
      const r = consumirLimite(
        db,
        { acao: 'login', ip: `10.0.0.${i}`, identidade: 'ana@alfa.test' },
        emSegundos(i),
      );
      assert.equal(r.ok, true, `tentativa ${i + 1} deveria passar`);
    }

    const estourou = consumirLimite(
      db,
      { acao: 'login', ip: '10.0.0.99', identidade: 'ana@alfa.test' },
      emSegundos(teto),
    );
    assert.equal(estourou.ok, false);
    if (!estourou.ok) {
      assert.equal(estourou.dimensao, 'IDENTIDADE');
      assert.equal(estourou.limite, teto);
      assert.ok(estourou.liberaEm.getTime() > emSegundos(teto).getTime());
    }
    db.close();
  });

  test('trocar de IP não burla o limite por identidade', () => {
    const db = bancoMigrado();
    const teto = limiteDa('login').porIdentidade;
    for (let i = 0; i < teto; i += 1) {
      consumirLimite(db, { acao: 'login', ip: `1.2.3.${i}`, identidade: 'alvo@alfa.test' }, T0);
    }
    const r = consumirLimite(
      db,
      { acao: 'login', ip: '9.9.9.9', identidade: 'alvo@alfa.test' },
      T0,
    );
    assert.equal(r.ok, false);
    db.close();
  });

  test('a identidade é comparada sem caixa nem espaço em volta', () => {
    const db = bancoMigrado();
    const teto = limiteDa('login').porIdentidade;
    for (let i = 0; i < teto; i += 1) {
      consumirLimite(db, { acao: 'login', ip: `1.1.1.${i}`, identidade: 'Ana@Alfa.test' }, T0);
    }
    const r = consumirLimite(db, { acao: 'login', ip: '2.2.2.2', identidade: '  ana@alfa.test  ' }, T0);
    assert.equal(r.ok, false);
    db.close();
  });

  test('identidade diferente tem janela própria', () => {
    const db = bancoMigrado();
    const teto = limiteDa('login').porIdentidade;
    for (let i = 0; i < teto; i += 1) {
      consumirLimite(db, { acao: 'login', ip: '1.1.1.1', identidade: 'ana@alfa.test' }, T0);
    }
    const outra = consumirLimite(
      db,
      { acao: 'login', ip: '1.1.1.1', identidade: 'bia@beta.test' },
      T0,
    );
    assert.equal(outra.ok, true);
    db.close();
  });
});

describe('rate limiting — por IP', () => {
  test('trocar de identidade não burla o limite por IP', () => {
    const db = bancoMigrado();
    const tetoIp = limiteDa('login').porIp;

    for (let i = 0; i < tetoIp; i += 1) {
      const r = consumirLimite(
        db,
        { acao: 'login', ip: '203.0.113.7', identidade: `usuario${i}@alfa.test` },
        T0,
      );
      assert.equal(r.ok, true, `tentativa ${i + 1} deveria passar`);
    }

    const estourou = consumirLimite(
      db,
      { acao: 'login', ip: '203.0.113.7', identidade: 'novo@alfa.test' },
      T0,
    );
    assert.equal(estourou.ok, false);
    if (!estourou.ok) assert.equal(estourou.dimensao, 'IP');
    db.close();
  });

  test('IP desconhecido não vira chave compartilhada entre pessoas diferentes', () => {
    // Este teste já afirmou o contrário — que o endereço desconhecido ganhava
    // "uma chave própria em vez de passe livre". A chave própria era **uma só
    // para toda a internet**, então estourá-la fechava a operação para todo
    // mundo: deixou de ser limite e virou negação de serviço de plataforma.
    // Sem endereço, a dimensão de IP não se aplica; quem limita é a identidade.
    const db = bancoMigrado();
    const tetoIp = limiteDa('api.mutacao').porIp;
    for (let i = 0; i < tetoIp + 5; i += 1) {
      const r = consumirLimite(
        db,
        { acao: 'api.mutacao', ip: null, identidade: `usr_${i}` },
        T0,
      );
      assert.equal(r.ok, true, `pessoa ${i} foi barrada por tentativa de outra`);
    }
    db.close();
  });
});

describe('rate limiting — janela e drenagem', () => {
  test('a janela desliza: depois dela a tentativa volta a ser aceita', () => {
    const db = bancoMigrado();
    const limite = limiteDa('login');

    for (let i = 0; i < limite.porIdentidade; i += 1) {
      consumirLimite(db, { acao: 'login', ip: '1.1.1.1', identidade: 'ana@alfa.test' }, T0);
    }
    assert.equal(
      consumirLimite(db, { acao: 'login', ip: '1.1.1.1', identidade: 'ana@alfa.test' }, T0).ok,
      false,
    );

    const depois = emSegundos(limite.janelaSegundos + 1);
    assert.equal(
      consumirLimite(db, { acao: 'login', ip: '1.1.1.1', identidade: 'ana@alfa.test' }, depois).ok,
      true,
    );
    db.close();
  });

  test('tentativa recusada não entra na janela: insistir não estende o bloqueio', () => {
    const db = bancoMigrado();
    const limite = limiteDa('login');
    for (let i = 0; i < limite.porIdentidade; i += 1) {
      consumirLimite(db, { acao: 'login', ip: '1.1.1.1', identidade: 'ana@alfa.test' }, T0);
    }

    const antes = db.one<{ total: number }>(
      'SELECT COUNT(*) AS total FROM rate_limit_eventos',
    )?.total;

    // Insiste muitas vezes durante o bloqueio.
    for (let i = 0; i < 20; i += 1) {
      consumirLimite(
        db,
        { acao: 'login', ip: '1.1.1.1', identidade: 'ana@alfa.test' },
        emSegundos(10 + i),
      );
    }

    const depois = db.one<{ total: number }>(
      'SELECT COUNT(*) AS total FROM rate_limit_eventos',
    )?.total;
    assert.equal(depois, antes, 'recusa não deve gravar evento');

    // E a janela libera na hora prevista pela primeira tentativa, não depois.
    const liberou = consumirLimite(
      db,
      { acao: 'login', ip: '1.1.1.1', identidade: 'ana@alfa.test' },
      emSegundos(limite.janelaSegundos + 1),
    );
    assert.equal(liberou.ok, true);
    db.close();
  });

  test('liberaEm aponta para o fim da janela da tentativa mais antiga', () => {
    const db = bancoMigrado();
    const limite = limiteDa('login');
    for (let i = 0; i < limite.porIdentidade; i += 1) {
      consumirLimite(db, { acao: 'login', ip: '1.1.1.1', identidade: 'ana@alfa.test' }, T0);
    }
    const r = consumirLimite(
      db,
      { acao: 'login', ip: '1.1.1.1', identidade: 'ana@alfa.test' },
      emSegundos(30),
    );
    assert.equal(r.ok, false);
    if (!r.ok) {
      assert.equal(r.liberaEm.getTime(), T0.getTime() + limite.janelaSegundos * 1000);
    }
    db.close();
  });
});

describe('rate limiting — apoio', () => {
  test('ação sem limite configurado é erro de programação', () => {
    assert.throws(
      // @ts-expect-error ação fora do catálogo, de propósito
      () => limiteDa('acao.inexistente'),
      /sem limite configurado/,
    );
  });

  test('cada ação do catálogo tem janela e tetos positivos', () => {
    for (const [acao, limite] of Object.entries(limites())) {
      assert.ok(limite.janelaSegundos > 0, `${acao}: janela inválida`);
      assert.ok(limite.porIp > 0, `${acao}: teto por IP inválido`);
      assert.ok(limite.porIdentidade > 0, `${acao}: teto por identidade inválido`);
      assert.ok(
        limite.porIp >= limite.porIdentidade,
        `${acao}: teto por IP menor que o por identidade travaria um escritório inteiro`,
      );
    }
  });

  test('restanteDoLimite não gasta tentativa', () => {
    const db = bancoMigrado();
    const teto = limiteDa('login').porIdentidade;
    const antes = restanteDoLimite(db, { acao: 'login', ip: '1.1.1.1', identidade: 'a@a.test' }, T0);
    assert.equal(antes.restanteIdentidade, teto);

    restanteDoLimite(db, { acao: 'login', ip: '1.1.1.1', identidade: 'a@a.test' }, T0);
    const r = consumirLimite(db, { acao: 'login', ip: '1.1.1.1', identidade: 'a@a.test' }, T0);
    assert.equal(r.ok, true);
    if (r.ok) assert.equal(r.restanteIdentidade, teto - 1);
    db.close();
  });

  test('login bem-sucedido perdoa as tentativas da identidade', () => {
    const db = bancoMigrado();
    const teto = limiteDa('login').porIdentidade;
    for (let i = 0; i < teto; i += 1) {
      consumirLimite(db, { acao: 'login', ip: '1.1.1.1', identidade: 'ana@alfa.test' }, T0);
    }
    assert.ok(perdoarIdentidade(db, 'login', 'ana@alfa.test') > 0);
    const r = consumirLimite(db, { acao: 'login', ip: '1.1.1.1', identidade: 'ana@alfa.test' }, T0);
    assert.equal(r.ok, true);
    db.close();
  });

  test('a limpeza apaga evento mais velho que a maior janela e preserva o recente', () => {
    const db = bancoMigrado();
    consumirLimite(db, { acao: 'login', ip: '1.1.1.1', identidade: 'velho@alfa.test' }, T0);
    const maiorJanela = Math.max(...Object.values(limites()).map((l) => l.janelaSegundos));
    const muitoDepois = emSegundos(maiorJanela + 60);
    consumirLimite(db, { acao: 'login', ip: '1.1.1.1', identidade: 'novo@alfa.test' }, muitoDepois);

    const apagados = limparLimitesAntigos(db, muitoDepois);
    assert.ok(apagados > 0);
    const restantes = db.query<{ chave: string }>('SELECT chave FROM rate_limit_eventos');
    assert.ok(!restantes.some((l) => l.chave === 'velho@alfa.test'));
    assert.ok(restantes.some((l) => l.chave === 'novo@alfa.test'));
    db.close();
  });

  test('nenhum valor sensível vai para a tabela: só ação, dimensão e chave', () => {
    const db = bancoMigrado();
    const colunas = db
      .query<{ name: string }>("SELECT name FROM pragma_table_info('rate_limit_eventos')")
      .map((l) => l.name);
    assert.deepEqual(colunas, ['id', 'acao', 'dimensao', 'chave', 'ocorrido_em']);
    db.close();
  });
});

describe('endereço desconhecido', () => {
  // Regressão: quando a origem passou a ser nula fora de proxy confiável, a
  // chave de IP virou a constante `desconhecido` — um balde só para toda a
  // internet. Vinte tentativas erradas de uma pessoa fechavam o login de
  // todas as outras. Sem endereço, a dimensão de IP simplesmente não se
  // aplica; sobra a de identidade.
  test('sem IP, o limite por IP não se aplica e ninguém trava a plataforma', () => {
    const db = bancoMigrado();
    const limite = limiteDa('login');

    for (let i = 0; i < limite.porIp + 10; i += 1) {
      const r = consumirLimite(db, { acao: 'login', ip: null, identidade: `pessoa${i}@test` });
      assert.equal(r.ok, true, `travou na tentativa ${i + 1} sem endereço nenhum`);
    }

    // E nenhum evento de IP foi gravado: não há chave compartilhada.
    const eventos = db.one<{ total: number }>(
      "SELECT COUNT(*) AS total FROM rate_limit_eventos WHERE dimensao = 'IP'",
    );
    assert.equal(eventos?.total, 0);
  });

  test('sem IP, a identidade continua limitada', () => {
    const db = bancoMigrado();
    const limite = limiteDa('login');

    for (let i = 0; i < limite.porIdentidade; i += 1) {
      assert.equal(
        consumirLimite(db, { acao: 'login', ip: null, identidade: 'ana@test' }).ok,
        true,
      );
    }
    const estourou = consumirLimite(db, { acao: 'login', ip: null, identidade: 'ana@test' });
    assert.equal(estourou.ok, false);
    assert.equal(estourou.ok === false && estourou.dimensao, 'IDENTIDADE');
  });
});
