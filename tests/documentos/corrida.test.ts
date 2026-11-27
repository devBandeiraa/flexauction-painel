/**
 * Corrida no catálogo de documentos — a leitura que decide a escrita vive na
 * mesma transação (D-212, D-264, varredura da tarefa 3.30).
 *
 * `editarTipoDocumento` é o defeito de D-212 na forma original: ela lê a linha
 * inteira para implementar "campo ausente é campo intocado", regrava todas as
 * colunas e usa a mesma leitura como `antes` da trilha. Com a leitura antes do
 * `BEGIN`, duas edições concorrentes se sobrescreviam e a segunda gravava um
 * `valor_anterior` que ninguém substituiu.
 */
import { test, describe, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { cenarioDuasEmpresas, T0, type Cenario } from '../ajuda/cenario.ts';
import { comIntercalacao } from '../ajuda/corrida.ts';
import { definirEscritor } from '../../lib/log.ts';
import {
  ACAO_CATALOGO,
  criarTipoDocumento,
  editarTipoDocumento,
  type ContextoCatalogo,
} from '../../lib/documentos/catalogo.ts';

definirEscritor(() => {});

const CTX: ContextoCatalogo = {
  ator: { tipo: 'USUARIO', userId: 'usr_f', email: 'caio@flex.test', nome: 'Caio (Flex)' },
  origem: { area: 'PAINEL', ip: '198.51.100.9', userAgent: 'teste' },
  agora: T0,
};

let cenario: Cenario;
beforeEach(() => {
  cenario = cenarioDuasEmpresas();
});
afterEach(() => cenario.db.close());

function criarTipo(): string {
  const r = criarTipoDocumento(
    cenario.db,
    cenario.ctxFlex,
    {
      chave: 'BALANCO_PATRIMONIAL',
      nome: 'Balanço patrimonial',
      descricao: 'Descrição inicial',
      obrigatoriedade: 'OBRIGATORIO',
      escopo: 'EMPRESA',
    },
    CTX,
  );
  assert.equal(r.ok, true, 'a criação do tipo deveria passar');
  return (r as { ok: true; tipoId: string }).tipoId;
}

describe('corrida na edição do catálogo', () => {
  test('a trilha descreve o valor que esta edição realmente substituiu', () => {
    const id = criarTipo();

    // A concorrente troca o nome e ganha a corrida; esta edição mexe só na
    // descrição e, por "campo ausente é campo intocado", regrava o nome.
    const alvo = comIntercalacao(cenario.db, () => {
      const primeira = editarTipoDocumento(
        cenario.db,
        cenario.ctxFlex,
        { tipoId: id, nome: 'Nome da primeira' },
        CTX,
      );
      assert.equal(primeira.ok, true, 'a primeira edição deveria passar');
    });

    const segunda = editarTipoDocumento(
      alvo,
      cenario.ctxFlex,
      { tipoId: id, descricao: 'Descrição da segunda' },
      CTX,
    );
    assert.equal(segunda.ok, true, 'a segunda edição deveria passar');

    // O nome de quem ganhou a corrida continua no banco: a perdedora não o
    // reverteu com o valor que havia lido antes.
    const linha = cenario.db.one<{ nome: string; descricao: string | null }>(
      'SELECT nome, descricao FROM tipos_documento WHERE id = ?',
      [id],
    );
    assert.equal(linha?.nome, 'Nome da primeira', 'a edição perdedora reverteu o nome');
    assert.equal(linha?.descricao, 'Descrição da segunda');

    // E nenhuma linha de trilha diz que o nome voltou.
    const eventos = cenario.db.query<{ campo: string; valor_anterior: string | null; valor_novo: string | null }>(
      `SELECT campo, valor_anterior, valor_novo FROM audit_log
        WHERE acao = ? AND campo = 'nome' ORDER BY id`,
      [ACAO_CATALOGO.alterado],
    );
    assert.equal(eventos.length, 1, 'o nome foi alterado uma vez e a trilha tem de dizer uma');
    assert.equal(eventos[0]?.valor_novo, 'Nome da primeira');
  });

  test('tipo desativado por quem ganhou a corrida não é editado como ativo', () => {
    const id = criarTipo();

    const alvo = comIntercalacao(cenario.db, () => {
      const primeira = editarTipoDocumento(
        cenario.db,
        cenario.ctxFlex,
        { tipoId: id, ativo: false },
        CTX,
      );
      assert.equal(primeira.ok, true, 'a desativação deveria passar');
    });

    // Esta edição foi montada quando o tipo ainda estava ativo e não fala de
    // `ativo`: intocado tem de ser o valor de agora, que é desativado.
    const segunda = editarTipoDocumento(
      alvo,
      cenario.ctxFlex,
      { tipoId: id, descricao: 'Outra descrição' },
      CTX,
    );
    assert.equal(segunda.ok, true, 'a segunda edição deveria passar');

    const linha = cenario.db.one<{ ativo: number }>(
      'SELECT ativo FROM tipos_documento WHERE id = ?',
      [id],
    );
    assert.equal(linha?.ativo, 0, 'a edição perdedora reativou o tipo que a equipe desativou');
  });
});
