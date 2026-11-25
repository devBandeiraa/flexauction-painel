/**
 * Link assinado de documento (tarefa 2.10, seção 8).
 *
 * As duas recusas que a tarefa nomeia estão aqui — link expirado e link de
 * outra organização —, mais as que importam tanto quanto: assinatura trocada,
 * campo mexido depois de assinado, ação trocada e documento trocado.
 */
import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import {
  emitirLink,
  verificarLink,
  descricaoDoMotivo,
  LinkInvalidoError,
  ACOES_LINK,
  type AcaoLink,
} from '../../lib/documentos/link-assinado.ts';

const AGORA = 1_800_000_000; // segundos do epoch, instante fixo
const ORG_A = 'org_alfa';
const ORG_B = 'org_beta';
const DOC = 'doc_cartao';
const VERSAO = 'dvs_1';

function emitir(extra: Partial<Parameters<typeof emitirLink>[0]> = {}, agora = AGORA) {
  return emitirLink(
    {
      organizationId: ORG_A,
      documentoId: DOC,
      versaoId: VERSAO,
      acao: 'VISUALIZACAO',
      ...extra,
    },
    agora,
  );
}

function motivoDe(fn: () => unknown): string {
  try {
    fn();
  } catch (erro) {
    assert.ok(erro instanceof LinkInvalidoError, `esperava LinkInvalidoError, veio ${String(erro)}`);
    return erro.motivo;
  }
  assert.fail('esperava recusa e não houve');
}

describe('emissão', () => {
  test('o link vale dentro da janela', () => {
    const { token } = emitir({ validadeSegundos: 60 });
    const conteudo = verificarLink(token, { organizationId: ORG_A }, AGORA + 59);
    assert.equal(conteudo.documentoId, DOC);
    assert.equal(conteudo.versaoId, VERSAO);
    assert.equal(conteudo.acao, 'VISUALIZACAO');
  });

  test('a expiração volta nos dois formatos, e eles concordam', () => {
    const emitido = emitir({ validadeSegundos: 120 });
    assert.equal(emitido.expiraEmSegundos, AGORA + 120);
    assert.equal(emitido.expiraEm, new Date((AGORA + 120) * 1000).toISOString());
  });

  test('validade fora do intervalo aceito é recusada na emissão', () => {
    assert.throws(() => emitir({ validadeSegundos: 0 }), /intervalo/i);
    assert.throws(() => emitir({ validadeSegundos: 3601 }), /intervalo/i);
    assert.throws(() => emitir({ validadeSegundos: -60 }), /intervalo/i);
  });

  test('id com o separador do token é recusado na emissão', () => {
    // Sem isto, um id com ponto deslocaria os campos do corpo assinado.
    assert.throws(() => emitir({ documentoId: 'doc.a.b' }), /Id inválido/);
    assert.throws(() => emitir({ organizationId: '' }), /Id inválido/);
  });

  test('dois links do mesmo conteúdo no mesmo instante são iguais; em instantes diferentes, não', () => {
    assert.equal(emitir({ validadeSegundos: 60 }).token, emitir({ validadeSegundos: 60 }).token);
    assert.notEqual(
      emitir({ validadeSegundos: 60 }).token,
      emitir({ validadeSegundos: 60 }, AGORA + 1).token,
    );
  });

  test('cada ação tem o próprio link', () => {
    const tokens = new Set(ACOES_LINK.map((acao) => emitir({ acao }).token));
    assert.equal(tokens.size, ACOES_LINK.length);
  });
});

describe('recusas', () => {
  test('link expirado é recusado', () => {
    const { token } = emitir({ validadeSegundos: 60 });
    assert.equal(motivoDe(() => verificarLink(token, { organizationId: ORG_A }, AGORA + 61)), 'EXPIRADO');
    // E no próprio segundo da expiração também: a janela é fechada no fim.
    assert.equal(motivoDe(() => verificarLink(token, { organizationId: ORG_A }, AGORA + 60)), 'EXPIRADO');
  });

  test('link de outra organização é recusado', () => {
    const { token } = emitir();
    assert.equal(
      motivoDe(() => verificarLink(token, { organizationId: ORG_B }, AGORA + 1)),
      'ORGANIZACAO',
      'bilhete de uma empresa não abre documento na sessão de outra',
    );
  });

  test('trocar a organização dentro do token quebra a assinatura', () => {
    const { token } = emitir();
    const forjado = token.replace(ORG_A, ORG_B);
    assert.notEqual(forjado, token);
    assert.equal(
      motivoDe(() => verificarLink(forjado, { organizationId: ORG_B }, AGORA + 1)),
      'ASSINATURA',
    );
  });

  test('esticar a expiração dentro do token quebra a assinatura', () => {
    const emitido = emitir({ validadeSegundos: 60 });
    const forjado = emitido.token.replace(
      String(emitido.expiraEmSegundos),
      String(emitido.expiraEmSegundos + 86_400),
    );
    assert.equal(
      motivoDe(() => verificarLink(forjado, { organizationId: ORG_A }, AGORA + 120)),
      'ASSINATURA',
    );
  });

  test('assinatura de outro token não serve', () => {
    const a = emitir({ documentoId: 'doc_a' });
    const b = emitir({ documentoId: 'doc_b' });
    const corpoDeA = a.token.split('.').slice(0, 6).join('.');
    const assinaturaDeB = b.token.split('.')[6]!;
    assert.equal(
      motivoDe(() => verificarLink(`${corpoDeA}.${assinaturaDeB}`, { organizationId: ORG_A }, AGORA + 1)),
      'ASSINATURA',
    );
  });

  test('link de outro documento é recusado quando o documento é cobrado', () => {
    const { token } = emitir({ documentoId: 'doc_outro' });
    assert.equal(
      motivoDe(() => verificarLink(token, { organizationId: ORG_A, documentoId: DOC }, AGORA + 1)),
      'DOCUMENTO',
    );
  });

  test('link de visualização não vale como download', () => {
    const { token } = emitir({ acao: 'VISUALIZACAO' });
    assert.equal(
      motivoDe(() =>
        verificarLink(token, { organizationId: ORG_A, acao: 'DOWNLOAD' as AcaoLink }, AGORA + 1),
      ),
      'ACAO',
    );
  });

  test('token malformado é recusado sem explodir', () => {
    for (const ruim of [
      '',
      'nada',
      'v1.org.doc.ver.VISUALIZACAO.123',
      'v2.org_a.doc_a.dvs_1.VISUALIZACAO.9999999999.assinatura',
      'v1.org_a.doc_a.dvs_1.ESPIADA.9999999999.assinatura',
      'v1.org_a.doc_a.dvs_1.VISUALIZACAO.depois.assinatura',
      'v1.org_a.doc_a.dvs_1.VISUALIZACAO.99999999999999999999.assinatura',
    ]) {
      const motivo = motivoDe(() => verificarLink(ruim, { organizationId: ORG_A }, AGORA));
      assert.ok(['FORMATO', 'ASSINATURA'].includes(motivo), `${ruim} -> ${motivo}`);
    }
  });

  test('a mensagem de recusa é a mesma para qualquer motivo', () => {
    const mensagens = new Set<string>();
    const tentativas: Array<() => unknown> = [
      () => verificarLink('lixo', { organizationId: ORG_A }, AGORA),
      () => verificarLink(emitir({ validadeSegundos: 1 }).token, { organizationId: ORG_A }, AGORA + 10),
      () => verificarLink(emitir().token, { organizationId: ORG_B }, AGORA + 1),
    ];
    for (const tentativa of tentativas) {
      try {
        tentativa();
      } catch (erro) {
        mensagens.add((erro as Error).message);
      }
    }
    assert.equal(
      mensagens.size,
      1,
      'quem está sondando não aprende qual barreira recusou (mesma política do login)',
    );
  });

  test('todo motivo tem descrição para a trilha de acesso', () => {
    for (const motivo of [
      'FORMATO',
      'ASSINATURA',
      'EXPIRADO',
      'ORGANIZACAO',
      'DOCUMENTO',
      'ACAO',
    ] as const) {
      assert.ok(descricaoDoMotivo(motivo).length > 0, motivo);
    }
  });
});

describe('o que o token não é', () => {
  test('o token não carrega URL nem caminho de armazenamento', () => {
    const { token } = emitir();
    assert.ok(!token.includes('://'));
    assert.ok(!token.includes('/'), 'base64url e ids opacos; nada de caminho de objeto');
  });

  test('o token não revela nome de arquivo nem dado da empresa', () => {
    const { token } = emitir();
    // Só ids opacos, a ação e o instante. Nada de razão social, CNPJ ou nome
    // de arquivo — o que vazaria se o link fosse compartilhado por engano.
    assert.match(token, /^v1\.org_alfa\.doc_cartao\.dvs_1\.VISUALIZACAO\.\d+\.[A-Za-z0-9_-]+$/);
  });
});
