import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import {
  DOCUMENTOS_LEGAIS,
  documentoLegal,
  eDocumentoLegal,
  haDocumentoEmRascunho,
  todosOsDocumentosLegais,
  versaoVigente,
} from '../../lib/dominio/legal.ts';
import { rotaExigeSessao } from '../../lib/auth/rotas.ts';

describe('catálogo de documentos legais', () => {
  test('cobre os três documentos que a fase 2 exige', () => {
    assert.deepEqual([...DOCUMENTOS_LEGAIS], [
      'POLITICA_PRIVACIDADE',
      'TERMOS_USO',
      'AVISO_PRIVACIDADE_CADASTRO',
    ]);
  });

  test('todo documento tem versão no formato AAAA-MM-DD.N e data válida', () => {
    for (const doc of todosOsDocumentosLegais()) {
      assert.match(doc.versao, /^\d{4}-\d{2}-\d{2}\.\d+$/, `versão inválida em ${doc.id}`);
      assert.match(doc.vigenteDesde, /^\d{4}-\d{2}-\d{2}$/, `data inválida em ${doc.id}`);
      assert.equal(doc.versao.slice(0, 10), doc.vigenteDesde);
      assert.ok(doc.titulo.length > 0 && doc.resumo.length > 0);
    }
  });

  test('todo caminho é único, começa com /legal/ e é público no roteador', () => {
    const caminhos = todosOsDocumentosLegais().map((d) => d.caminho);
    assert.equal(new Set(caminhos).size, caminhos.length);
    for (const caminho of caminhos) {
      assert.match(caminho, /^\/legal\/[a-z-]+$/);
      // Documento público não pode exigir sessão: quem ainda não tem conta
      // precisa ler o aviso antes de se cadastrar.
      assert.equal(rotaExigeSessao(caminho), null, `${caminho} exigiria sessão`);
    }
  });

  test('versaoVigente devolve a versão do catálogo', () => {
    for (const doc of todosOsDocumentosLegais()) {
      assert.equal(versaoVigente(doc.id), doc.versao);
      assert.equal(documentoLegal(doc.id).id, doc.id);
    }
  });

  test('eDocumentoLegal recusa valor fora do catálogo', () => {
    assert.ok(eDocumentoLegal('TERMOS_USO'));
    assert.ok(!eDocumentoLegal('CONTRATO'));
    assert.ok(!eDocumentoLegal(null));
    assert.ok(!eDocumentoLegal(42));
  });

  test('enquanto houver rascunho, a plataforma sabe disso', () => {
    // Guarda viva: o dia em que a revisão jurídica chegar e `rascunho` virar
    // false, este teste cobra a atualização da pendência humana no progresso.
    assert.equal(haDocumentoEmRascunho(), true);
    for (const doc of todosOsDocumentosLegais()) {
      assert.equal(doc.rascunho, true, `${doc.id} deixou de ser rascunho`);
    }
  });
});

describe('âncoras que a landing referencia', () => {
  /**
   * A landing aponta para `#cookies` e `#seus-direitos` da política
   * (`landing-page/lib/plataforma.ts`). São dois repositórios diferentes: só um
   * teste impede que uma renomeação silenciosa aqui quebre um link lá.
   */
  const ANCORAS_PUBLICAS: Record<string, string[]> = {
    '/legal/privacidade': ['cookies', 'seus-direitos', 'retencao'],
  };

  test('as seções referenciadas de fora continuam existindo no arquivo da página', async () => {
    const { readFile } = await import('node:fs/promises');
    for (const [caminho, ancoras] of Object.entries(ANCORAS_PUBLICAS)) {
      const arquivo = `app${caminho}/page.tsx`;
      const fonte = await readFile(arquivo, 'utf8');
      for (const ancora of ancoras) {
        assert.ok(
          fonte.includes(`id: '${ancora}'`),
          `${arquivo} perdeu a seção '${ancora}', referenciada pela landing`,
        );
      }
    }
  });
});
