/**
 * A borda do formulário da cobrança avulsa (tarefa 5.10, seção 6.5).
 *
 * Este arquivo existe por um defeito que os testes de função pura não pegaram:
 * a validação descartava a linha em branco olhando para `quantidade === ''`,
 * mas o formulário **nunca** manda a quantidade vazia — o campo nasce com `1`
 * e `entradaDaAvulsa` ainda põe `'1'` no lugar do vazio. Resultado: quem
 * clicava em "Acrescentar item" e não preenchia a linha nova tinha a emissão
 * recusada com três erros numa linha que não tocou. O teste antigo passava
 * porque chamava o serviço com `quantidade: ''` à mão, valor que a borda não
 * produz.
 *
 * Por isso aqui a entrada vem sempre de um `FormData` montado como o `<form>`
 * monta, e nunca de um objeto escrito à mão.
 */
import assert from 'node:assert/strict';
import { afterEach, beforeEach, describe, it } from 'node:test';
import '../ajuda/next-falso.ts';
import { cenarioDuasEmpresas, T0, type Cenario } from '../ajuda/cenario.ts';

// Import dinâmico, e depois de `next-falso`: os ganchos de resolução só
// existem depois que aquele módulo roda, e `import` estático resolveria
// `next/headers` antes disso.
const { entradaDaAvulsa } = await import('../../lib/financeiro/interno/fluxo-avulsa.ts');
const { criarCobrancaAvulsa } = await import('../../lib/financeiro/interno/contas-a-receber.ts');

const ESCRITA = {
  ator: {
    tipo: 'USUARIO' as const,
    userId: 'usr_f',
    nome: 'Caio (Flex)',
    email: 'caio@flex.test',
  },
  origem: { area: 'PAINEL' as const, ip: '203.0.113.7', userAgent: 'teste' },
  agora: T0,
};

type LinhaDoFormulario = {
  descricao?: string;
  tipo?: string;
  /** O que o campo manda. Omitir é o campo intocado, que vale `1`. */
  quantidade?: string;
  valor?: string;
};

/** Monta o `FormData` exatamente como o `<form>` da tela o manda. */
function formulario(linhas: LinhaDoFormulario[], cabecalho: Record<string, string> = {}): FormData {
  const dados = new FormData();
  dados.set('organizacao', cabecalho.organizacao ?? 'org_a');
  dados.set('competencia', cabecalho.competencia ?? '2026-12');
  dados.set('vencimento', cabecalho.vencimento ?? '2026-12-10');
  dados.set('itens', String(linhas.length));
  linhas.forEach((linha, i) => {
    dados.set(`item_descricao_${i}`, linha.descricao ?? '');
    dados.set(`item_tipo_${i}`, linha.tipo ?? '');
    // O campo do formulário nasce com `1` e é sempre enviado.
    dados.set(`item_quantidade_${i}`, linha.quantidade ?? '1');
    dados.set(`item_valor_${i}`, linha.valor ?? '');
  });
  return dados;
}

const ITEM_BOM = {
  descricao: 'Treinamento extra da equipe de pregão',
  tipo: 'SERVICO_ADICIONAL',
  valor: '1.250,00',
};

describe('cobrança avulsa: o formulário como ele chega', () => {
  let c: Cenario;

  beforeEach(() => {
    c = cenarioDuasEmpresas();
    c.db.run('UPDATE organizations SET cliente_desde = ? WHERE id = ?', ['2026-01-10', 'org_a']);
  });

  afterEach(() => c.db.close());

  it('a linha acrescentada e não preenchida é descartada, e a emissão passa', () => {
    const entrada = entradaDaAvulsa(formulario([ITEM_BOM, {}]));
    // A borda confirma o que o defeito escondia: a quantidade chega `1`.
    assert.equal(entrada.itens[1]?.quantidade, '1');

    const r = criarCobrancaAvulsa(c.db, c.ctxFlex, entrada, ESCRITA);
    assert.equal(r.ok, true, JSON.stringify(r));

    const itens = c.db.query<{ n: number }>(
      'SELECT COUNT(*) AS n FROM invoice_itens WHERE invoice_id = ?',
      [r.ok ? r.faturaId : ''],
    );
    assert.equal(itens[0]?.n, 1, 'a linha em branco não virou item');
  });

  it('a linha com quantidade digitada não é descartada: é recusada pelo que falta', () => {
    const r = criarCobrancaAvulsa(
      c.db,
      c.ctxFlex,
      entradaDaAvulsa(formulario([ITEM_BOM, { quantidade: '3' }])),
      ESCRITA,
    );
    assert.equal(r.ok, false);
    if (r.ok) return;
    assert.equal(r.motivo, 'campos');
    assert.ok(r.campos?.item_descricao_1, 'quantidade digitada é toque: a linha fica e é cobrada');
  });

  it('a primeira linha nunca é descartada: cobrança sem item não existe', () => {
    const r = criarCobrancaAvulsa(c.db, c.ctxFlex, entradaDaAvulsa(formulario([{}])), ESCRITA);
    assert.equal(r.ok, false);
    if (r.ok) return;
    assert.equal(r.motivo, 'campos');
    assert.ok(r.campos?.item_descricao_0);
  });

  it('o erro aponta a linha do formulário, e não a posição depois do descarte', () => {
    // Três linhas: a 0 boa, a 1 intocada (descartada) e a 2 sem o tipo.
    const r = criarCobrancaAvulsa(
      c.db,
      c.ctxFlex,
      entradaDaAvulsa(
        formulario([
          ITEM_BOM,
          {},
          { descricao: 'Integração de carga inicial', valor: '3.000,00' },
        ]),
      ),
      ESCRITA,
    );
    assert.equal(r.ok, false);
    if (r.ok) return;
    assert.deepEqual(Object.keys(r.campos ?? {}), ['item_tipo_2']);
    assert.equal(
      r.campos?.item_tipo_1,
      undefined,
      'reindexar apontaria o erro para a linha de cima',
    );
  });

  it('duas linhas boas somam em centavos inteiros', () => {
    const r = criarCobrancaAvulsa(
      c.db,
      c.ctxFlex,
      entradaDaAvulsa(
        formulario([
          { ...ITEM_BOM, quantidade: '2' },
          { descricao: 'Integração', tipo: 'INTEGRACAO', valor: '3.000,00' },
          {},
        ]),
      ),
      ESCRITA,
    );
    assert.equal(r.ok, true, JSON.stringify(r));
    const total = c.db.query<{ v: number }>(
      'SELECT valor_total_centavos AS v FROM invoices WHERE id = ?',
      [r.ok ? r.faturaId : ''],
    );
    // 2 × 125.000 + 300.000, em centavos inteiros.
    assert.equal(total[0]?.v, 550_000);
  });
});
