import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { bancoMigrado } from '../ajuda/banco.ts';
import type { Banco } from '../../lib/db/driver.ts';
import {
  codigoAtual,
  codigoDoPasso,
  conferirCodigo,
  deBase32,
  gerarSegredoTotp,
  paraBase32,
  passoDe,
  uriOtpauth,
  DIGITOS,
  PASSO_SEGUNDOS,
} from '../../lib/auth/totp.ts';
import {
  cifrarSegredo,
  confirmarInscricaoMfa,
  decifrarSegredo,
  desativarMfa,
  estadoMfa,
  iniciarInscricaoMfa,
  mfaObrigatorioPara,
  regerarCodigosRecuperacao,
  verificarMfa,
  QUANTIDADE_CODIGOS_RECUPERACAO,
} from '../../lib/auth/mfa.ts';
import { definirEscritor } from '../../lib/log.ts';

definirEscritor(() => {});

const T0 = new Date('2026-11-25T12:00:00.000Z');
const segundos = (n: number) => new Date(T0.getTime() + n * 1000);

function cenario(): { db: Banco } {
  const db = bancoMigrado();
  const agora = T0.toISOString();
  db.run(
    `INSERT INTO organizations (id, razao_social, criado_em, atualizado_em)
     VALUES ('org_a', 'Alfa Leilões', ?, ?)`,
    [agora, agora],
  );
  db.run(
    `INSERT INTO users (id, escopo, nome, email, senha_hash, criado_em, atualizado_em)
     VALUES ('usr_f', 'FLEX', 'Caio', 'caio@flex.test', 'h', ?, ?),
            ('usr_c', 'CLIENTE', 'Ana', 'ana@alfa.test', 'h', ?, ?)`,
    [agora, agora, agora, agora],
  );
  db.run(
    `INSERT INTO memberships (id, user_id, organization_id, role_id, principal, criado_em, atualizado_em)
     VALUES ('mem_f', 'usr_f', NULL, 'rol_admin_master', 1, ?, ?),
            ('mem_c', 'usr_c', 'org_a', 'rol_cli_admin', 1, ?, ?)`,
    [agora, agora, agora, agora],
  );
  return { db };
}

/** Inscreve e confirma, devolvendo segredo e códigos de recuperação. */
function inscrever(db: Banco, userId: string): { segredo: string; codigos: string[] } {
  const inscricao = iniciarInscricaoMfa(db, userId, T0);
  const r = confirmarInscricaoMfa(db, userId, codigoAtual(inscricao.segredoBase32, T0), T0);
  assert.ok(r.ok, 'a confirmação com código válido deveria passar');
  return { segredo: inscricao.segredoBase32, codigos: r.codigosRecuperacao };
}

describe('base32 e TOTP', () => {
  test('base32 vai e volta sem perder byte', () => {
    for (const tamanho of [1, 2, 5, 10, 20, 32]) {
      const bytes = Buffer.from(Array.from({ length: tamanho }, (_, i) => (i * 37) % 256));
      assert.deepEqual([...deBase32(paraBase32(bytes))], [...bytes], `tamanho ${tamanho}`);
    }
  });

  test('base32 ignora espaço, hífen e caixa, e recusa caractere inválido', () => {
    const texto = paraBase32(Buffer.from('flexauction'));
    const sujo = `${texto.slice(0, 4)} ${texto.slice(4, 8).toLowerCase()}-${texto.slice(8)}`;
    assert.deepEqual([...deBase32(sujo)], [...deBase32(texto)]);
    assert.throws(() => deBase32('AAAA1'), /inválido/);
  });

  test('o código tem seis dígitos e muda a cada passo de 30 segundos', () => {
    const segredo = gerarSegredoTotp();
    const codigo = codigoAtual(segredo, T0);
    assert.match(codigo, new RegExp(`^\\d{${DIGITOS}}$`));
    assert.equal(PASSO_SEGUNDOS, 30);

    assert.equal(codigoAtual(segredo, segundos(29)), codigo, 'dentro do mesmo passo não muda');
    assert.notEqual(codigoAtual(segredo, segundos(60)), codigo);
  });

  test('o vetor de teste da RFC 6238 confere', () => {
    // Apêndice B da RFC 6238, variante SHA-1, com os seis dígitos finais de
    // cada código de oito. O segredo do apêndice é "12345678901234567890".
    const segredo = paraBase32(Buffer.from('12345678901234567890'));
    const vetores: Array<[number, string]> = [
      [1, '287082'], // t = 59
      [37037036, '081804'], // t = 1111111109
      [37037037, '050471'], // t = 1111111111
      [41152263, '005924'], // t = 1234567890
      [66666666, '279037'], // t = 2000000000
      [666666666, '353130'], // t = 20000000000
    ];
    for (const [passo, esperado] of vetores) {
      assert.equal(codigoDoPasso(segredo, passo), esperado, `passo ${passo}`);
    }
  });

  test('a conferência aceita um passo de atraso e um de adiantamento, e nada além', () => {
    const segredo = gerarSegredoTotp();
    const codigo = codigoAtual(segredo, T0);

    assert.equal(conferirCodigo(segredo, codigo, segundos(-30)).ok, true, 'relógio adiantado');
    assert.equal(conferirCodigo(segredo, codigo, segundos(30)).ok, true, 'relógio atrasado');
    assert.equal(conferirCodigo(segredo, codigo, segundos(90)).ok, false, 'fora da janela');
    assert.equal(conferirCodigo(segredo, codigo, segundos(-90)).ok, false, 'fora da janela');
  });

  test('a conferência devolve o passo aceito', () => {
    const segredo = gerarSegredoTotp();
    const r = conferirCodigo(segredo, codigoAtual(segredo, T0), T0);
    assert.ok(r.ok);
    assert.equal(r.passo, passoDe(T0));
  });

  test('código fora de formato é recusado sem calcular nada', () => {
    const segredo = gerarSegredoTotp();
    for (const invalido of ['', '12345', '1234567', 'abcdef', '12 34 56 78']) {
      assert.equal(conferirCodigo(segredo, invalido, T0).ok, false, invalido);
    }
    // Espaço no meio de um código de seis dígitos é tolerado.
    const codigo = codigoAtual(segredo, T0);
    assert.equal(conferirCodigo(segredo, `${codigo.slice(0, 3)} ${codigo.slice(3)}`, T0).ok, true);
  });

  test('a URI otpauth leva emissor, conta e parâmetros do algoritmo', () => {
    const uri = uriOtpauth({ segredoBase32: 'JBSWY3DPEHPK3PXP', conta: 'ana@alfa.test', emissor: 'FlexAuction' });
    assert.ok(uri.startsWith('otpauth://totp/FlexAuction%3Aana%40alfa.test?'));
    const parametros = new URL(uri).searchParams;
    assert.equal(parametros.get('secret'), 'JBSWY3DPEHPK3PXP');
    assert.equal(parametros.get('issuer'), 'FlexAuction');
    assert.equal(parametros.get('digits'), '6');
    assert.equal(parametros.get('period'), '30');
  });
});

describe('segredo cifrado', () => {
  test('cifrar e decifrar devolve o mesmo segredo, e dois cifrados nunca são iguais', () => {
    const segredo = gerarSegredoTotp();
    const a = cifrarSegredo(segredo);
    const b = cifrarSegredo(segredo);

    assert.notEqual(a, b, 'IV aleatório por cifragem');
    assert.ok(!a.includes(segredo), 'o segredo não aparece no texto cifrado');
    assert.equal(decifrarSegredo(a), segredo);
    assert.equal(decifrarSegredo(b), segredo);
  });

  test('cifrado adulterado não decifra', () => {
    const cifrado = cifrarSegredo(gerarSegredoTotp());
    const partes = cifrado.split('$');
    const adulterado = [partes[0], partes[1], partes[2], `${partes[3]?.slice(0, -2)}AA`].join('$');
    assert.throws(() => decifrarSegredo(adulterado));
    assert.throws(() => decifrarSegredo('formato-errado'), /formato desconhecido/);
  });

  test('o banco guarda o segredo cifrado, nunca em base32', () => {
    const { db } = cenario();
    const inscricao = iniciarInscricaoMfa(db, 'usr_f', T0);
    const linha = db.one<{ segredo_cifrado: string; algoritmo: string }>(
      "SELECT segredo_cifrado, algoritmo FROM mfa_secrets WHERE user_id = 'usr_f'",
    );
    assert.ok(linha);
    assert.ok(!linha.segredo_cifrado.includes(inscricao.segredoBase32));
    assert.equal(linha.algoritmo, 'TOTP-SHA1-6-30');
    assert.equal(decifrarSegredo(linha.segredo_cifrado), inscricao.segredoBase32);
    db.close();
  });
});

describe('obrigatoriedade', () => {
  test('papel administrativo da Flex exige MFA; perfil de cliente não', () => {
    const { db } = cenario();
    assert.equal(mfaObrigatorioPara(db, 'usr_f'), true);
    assert.equal(mfaObrigatorioPara(db, 'usr_c'), false);
    assert.equal(estadoMfa(db, 'usr_f').obrigatorio, true);
    assert.equal(estadoMfa(db, 'usr_c').obrigatorio, false);
    db.close();
  });

  test('vínculo revogado deixa de exigir MFA', () => {
    const { db } = cenario();
    db.run("UPDATE memberships SET revogado_em = ? WHERE id = 'mem_f'", [T0.toISOString()]);
    assert.equal(mfaObrigatorioPara(db, 'usr_f'), false);
    db.close();
  });

  test('não é possível desativar MFA de quem é obrigado a ter', () => {
    const { db } = cenario();
    inscrever(db, 'usr_f');
    assert.throws(() => desativarMfa(db, 'usr_f', T0), /exige MFA/);
    assert.equal(estadoMfa(db, 'usr_f').confirmado, true);
    db.close();
  });

  test('o administrador do cliente pode ativar e desativar o próprio MFA', () => {
    const { db } = cenario();
    inscrever(db, 'usr_c');
    assert.equal(estadoMfa(db, 'usr_c').confirmado, true);

    desativarMfa(db, 'usr_c', T0);
    const depois = estadoMfa(db, 'usr_c');
    assert.equal(depois.inscrito, false);
    assert.equal(depois.codigosRecuperacaoRestantes, 0);

    const evento = db.one<{ acao: string }>("SELECT acao FROM audit_log WHERE acao = 'mfa.desativado'");
    assert.ok(evento, 'desativar MFA é ação privilegiada e tem de ficar na trilha');
    db.close();
  });
});

describe('inscrição', () => {
  test('a inscrição devolve segredo e URI, e só vale depois de confirmada', () => {
    const { db } = cenario();
    const inscricao = iniciarInscricaoMfa(db, 'usr_f', T0);
    assert.ok(inscricao.segredoBase32.length >= 32);
    assert.ok(inscricao.uri.includes('caio%40flex.test'));

    const antes = estadoMfa(db, 'usr_f');
    assert.equal(antes.inscrito, true);
    assert.equal(antes.confirmado, false);
    assert.equal(antes.codigosRecuperacaoRestantes, 0);

    // Enquanto não confirma, o segundo fator não protege nada.
    assert.deepEqual(verificarMfa(db, 'usr_f', codigoAtual(inscricao.segredoBase32, T0), T0), {
      ok: false,
      motivo: 'nao_confirmado',
    });
    db.close();
  });

  test('código errado não confirma, e a falha fica em auditoria', () => {
    const { db } = cenario();
    iniciarInscricaoMfa(db, 'usr_f', T0);
    const r = confirmarInscricaoMfa(db, 'usr_f', '000000', T0);
    assert.deepEqual(r, { ok: false, motivo: 'codigo_invalido' });
    assert.equal(estadoMfa(db, 'usr_f').confirmado, false);

    const falha = db.one<{ detalhe: string }>("SELECT detalhe FROM audit_log WHERE acao = 'mfa.falha'");
    assert.equal(JSON.parse(String(falha?.detalhe)).etapa, 'inscricao');
    db.close();
  });

  test('confirmar entrega dez códigos de recuperação, guardados em hash', () => {
    const { db } = cenario();
    const { codigos } = inscrever(db, 'usr_f');

    assert.equal(codigos.length, QUANTIDADE_CODIGOS_RECUPERACAO);
    assert.equal(new Set(codigos).size, QUANTIDADE_CODIGOS_RECUPERACAO, 'sem repetição');
    assert.equal(estadoMfa(db, 'usr_f').codigosRecuperacaoRestantes, 10);

    const guardados = db
      .query<{ codigo_hash: string }>("SELECT codigo_hash FROM mfa_recovery_codes WHERE user_id = 'usr_f'")
      .map((l) => l.codigo_hash);
    for (const c of codigos) {
      assert.ok(!guardados.includes(c), 'nenhum código em texto puro no banco');
    }
    db.close();
  });

  test('confirmar duas vezes não gera códigos novos', () => {
    const { db } = cenario();
    const { segredo } = inscrever(db, 'usr_f');
    const r = confirmarInscricaoMfa(db, 'usr_f', codigoAtual(segredo, segundos(60)), segundos(60));
    assert.deepEqual(r, { ok: false, motivo: 'ja_confirmado' });
    assert.equal(estadoMfa(db, 'usr_f').codigosRecuperacaoRestantes, 10);
    db.close();
  });

  test('confirmar sem ter iniciado é recusado', () => {
    const { db } = cenario();
    assert.deepEqual(confirmarInscricaoMfa(db, 'usr_f', '123456', T0), {
      ok: false,
      motivo: 'sem_inscricao',
    });
    db.close();
  });

  test('reiniciar a inscrição pendente troca o segredo; já ativo exige desativar antes', () => {
    const { db } = cenario();
    const primeira = iniciarInscricaoMfa(db, 'usr_f', T0);
    const segunda = iniciarInscricaoMfa(db, 'usr_f', segundos(10));
    assert.notEqual(primeira.segredoBase32, segunda.segredoBase32);

    // O segredo antigo não confirma mais nada.
    assert.equal(
      confirmarInscricaoMfa(db, 'usr_f', codigoAtual(primeira.segredoBase32, segundos(10)), segundos(10)).ok,
      false,
    );
    assert.ok(confirmarInscricaoMfa(db, 'usr_f', codigoAtual(segunda.segredoBase32, segundos(10)), segundos(10)).ok);

    assert.throws(() => iniciarInscricaoMfa(db, 'usr_f', segundos(20)), /já está ativo/);
    db.close();
  });
});

describe('verificação no login', () => {
  test('código válido passa e fica em auditoria', () => {
    const { db } = cenario();
    const { segredo } = inscrever(db, 'usr_f');

    const r = verificarMfa(db, 'usr_f', codigoAtual(segredo, segundos(60)), segundos(60));
    assert.ok(r.ok);
    assert.equal(r.via, 'totp');

    const evento = db.one<{ detalhe: string; origem_area: string }>(
      "SELECT detalhe, origem_area FROM audit_log WHERE acao = 'mfa.verificado'",
    );
    assert.equal(evento?.origem_area, 'PAINEL');
    assert.equal(JSON.parse(String(evento?.detalhe)).via, 'totp');
    db.close();
  });

  test('o mesmo código não serve duas vezes, mesmo dentro dos 30 segundos', () => {
    const { db } = cenario();
    const { segredo } = inscrever(db, 'usr_f');
    const codigo = codigoAtual(segredo, segundos(60));

    assert.ok(verificarMfa(db, 'usr_f', codigo, segundos(60)).ok);
    assert.deepEqual(verificarMfa(db, 'usr_f', codigo, segundos(70)), {
      ok: false,
      motivo: 'codigo_reutilizado',
    });
    db.close();
  });

  test('código de passo anterior, ainda dentro da janela, é recusado como reuso', () => {
    const { db } = cenario();
    const { segredo } = inscrever(db, 'usr_f');
    // Dois passos vizinhos: o anterior continua dentro da tolerância de um
    // passo, então é a gravação do último passo aceito que barra o replay.
    const anterior = codigoAtual(segredo, segundos(60));
    const corrente = codigoAtual(segredo, segundos(90));
    assert.notEqual(anterior, corrente);

    assert.ok(verificarMfa(db, 'usr_f', corrente, segundos(90)).ok);
    assert.deepEqual(verificarMfa(db, 'usr_f', anterior, segundos(90)), {
      ok: false,
      motivo: 'codigo_reutilizado',
    });
    db.close();
  });

  test('código expirado (fora da janela) é recusado', () => {
    const { db } = cenario();
    const { segredo } = inscrever(db, 'usr_f');
    const codigo = codigoAtual(segredo, segundos(60));
    assert.deepEqual(verificarMfa(db, 'usr_f', codigo, segundos(300)), {
      ok: false,
      motivo: 'codigo_invalido',
    });
    db.close();
  });

  test('código inválido é recusado e a falha fica registrada', () => {
    const { db } = cenario();
    inscrever(db, 'usr_f');
    assert.deepEqual(verificarMfa(db, 'usr_f', '000000', segundos(60)), {
      ok: false,
      motivo: 'codigo_invalido',
    });
    const falhas = db.query("SELECT 1 FROM audit_log WHERE acao = 'mfa.falha'");
    assert.equal(falhas.length, 1);
    db.close();
  });

  test('usuário sem inscrição nenhuma é recusado', () => {
    const { db } = cenario();
    assert.deepEqual(verificarMfa(db, 'usr_f', '123456', T0), {
      ok: false,
      motivo: 'sem_inscricao',
    });
    db.close();
  });
});

describe('códigos de recuperação', () => {
  test('o código de recuperação entra no lugar do aplicativo e é consumido', () => {
    const { db } = cenario();
    const { codigos } = inscrever(db, 'usr_f');
    const codigo = codigos[0]!;

    const r = verificarMfa(db, 'usr_f', codigo, segundos(60));
    assert.ok(r.ok);
    assert.equal(r.via, 'recuperacao');
    assert.equal(r.codigosRecuperacaoRestantes, 9);

    assert.deepEqual(verificarMfa(db, 'usr_f', codigo, segundos(70)), {
      ok: false,
      motivo: 'codigo_invalido',
    });
    db.close();
  });

  test('o código é aceito sem hífen e em minúscula', () => {
    const { db } = cenario();
    const { codigos } = inscrever(db, 'usr_f');
    const variante = codigos[0]!.replace('-', '').toLowerCase();
    assert.ok(verificarMfa(db, 'usr_f', variante, segundos(60)).ok);
    db.close();
  });

  test('regerar descarta os códigos antigos', () => {
    const { db } = cenario();
    const { codigos } = inscrever(db, 'usr_f');
    const novos = regerarCodigosRecuperacao(db, 'usr_f', segundos(60));

    assert.equal(novos.length, QUANTIDADE_CODIGOS_RECUPERACAO);
    assert.equal(estadoMfa(db, 'usr_f').codigosRecuperacaoRestantes, 10);
    assert.deepEqual(verificarMfa(db, 'usr_f', codigos[0]!, segundos(70)), {
      ok: false,
      motivo: 'codigo_invalido',
    });
    assert.ok(verificarMfa(db, 'usr_f', novos[0]!, segundos(80)).ok);
    db.close();
  });

  test('regerar exige MFA ativo', () => {
    const { db } = cenario();
    iniciarInscricaoMfa(db, 'usr_f', T0);
    assert.throws(() => regerarCodigosRecuperacao(db, 'usr_f', T0), /não está ativo/);
    db.close();
  });

  test('nenhum código de recuperação aparece na trilha de auditoria', () => {
    const { db } = cenario();
    const { codigos, segredo } = inscrever(db, 'usr_f');
    verificarMfa(db, 'usr_f', codigos[0]!, segundos(60));

    const bruto = JSON.stringify(db.query('SELECT * FROM audit_log'));
    for (const c of codigos) {
      assert.ok(!bruto.includes(c), 'código de recuperação não pode entrar na trilha');
    }
    assert.ok(!bruto.includes(segredo), 'o segredo TOTP não pode entrar na trilha');
    db.close();
  });
});
