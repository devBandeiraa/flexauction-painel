/**
 * Exportação dos relatórios de gestão (tarefa 7.9, seção 6.10).
 *
 * O que este arquivo afirma:
 *
 *  1. **ver não é levar**: o papel comercial tem `relatorio.ler` e não tem
 *     `relatorio.exportar`; ele monta o relatório na tela e é recusado na
 *     exportação, com `PermissaoNegadaError`;
 *  2. **a permissão da área continua valendo**: quem não pode abrir o
 *     relatório financeiro não o exporta, mesmo tendo `relatorio.exportar` —
 *     a exportação não é porta de fuga da guarda da leitura;
 *  3. **escopo FLEX**: usuário de empresa não exporta nada, nem com a URL na
 *     mão, e a recusa é de escopo (D-250);
 *  4. **quem exportou o quê**: cada exportação deixa uma linha na trilha com
 *     ator, origem, relatório, formato, contagem de linhas, bytes e o filtro
 *     inteiro — e **nenhuma** linha quando a exportação é recusada;
 *  5. **recusa não gera arquivo nem trilha de saída**: contagem antes e depois;
 *  6. **o arquivo é o da tela**: as colunas e as linhas do CSV são as de
 *     `montarRelatorio` com o mesmo filtro, e o recorte viaja escrito dentro
 *     do arquivo;
 *  7. **injeção de fórmula**: razão social que começa com `=` sai neutralizada;
 *  8. **XLSX é um ZIP válido** com as cinco partes;
 *  9. **o filtro é estrito na chave**: `?relatorio=` desconhecido é recusado
 *     por `chaveDaUrl` em vez de virar carteira silenciosamente.
 */
import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { cenarioDuasEmpresas, ctxComPapel, T0, type Cenario } from '../ajuda/cenario.ts';
import { EscopoIncorretoError, PermissaoNegadaError, pode } from '../../lib/auth/rbac.ts';
import { definirEscritor } from '../../lib/log.ts';
import { RELATORIOS, type ChaveRelatorio } from '../../lib/relatorios/catalogo.ts';
import { filtroDeGestao, montarRelatorio } from '../../lib/relatorios/gestao.ts';
import {
  ACAO_EXPORTACAO,
  ENTIDADE_EXPORTACAO,
  avisoDeExportacao,
  chaveDaUrl,
  eFormato,
  exigirExportacaoDeRelatorio,
  exportarRelatorio,
  nomeDoArquivo,
  urlDeExportacaoDeGestao,
} from '../../lib/relatorios/exportacao.ts';
import { BOM, SEPARADOR_CSV } from '../../lib/financeiro/interno/planilha.ts';

definirEscritor(() => {});

const ATOR = {
  tipo: 'USUARIO' as const,
  userId: 'usr_f',
  nome: 'Caio (Flex)',
  email: 'caio@flex.test',
};
const ORIGEM = { area: 'PAINEL' as const, ip: '203.0.113.7', userAgent: 'teste' };
const CONTEXTO = { ator: ATOR, origem: ORIGEM };
const AGORA = T0.toISOString();
/** Dia civil de Brasília de `T0` (12:00Z = 09:00 em Brasília). */
const HOJE = '2026-11-25';

/**
 * Massa mínima para a exportação: duas empresas promovidas a cliente, uma
 * delas com razão social que começa com `=` — o caso de injeção de fórmula,
 * que é exatamente o campo que o cliente escreve no cadastro.
 *
 * A exportação lê pela mesma função da tela, e a correção dos números já é
 * afirmada em `gestao.test.ts`. O que falta provar aqui é o que a exportação
 * acrescenta: permissão, trilha e bytes.
 */
function massa(): Cenario {
  const c = cenarioDuasEmpresas();
  const db = c.db;

  // A mudança de status de cliente só passa com a transição registrada: é o
  // gatilho da fase 1 ("transições controladas e auditadas", seção 7).
  const promover = (id: string, desde: string, transicoes: Array<[string, string]>) => {
    db.run('UPDATE organizations SET cliente_desde = ?, atualizado_em = ? WHERE id = ?', [
      `${desde}T10:00:00.000Z`,
      AGORA,
      id,
    ]);
    let de = 'PROSPECT';
    for (const [para, quando] of transicoes) {
      db.run(
        `INSERT INTO organization_status_transicoes
           (id, organization_id, de, para, motivo, ator_user_id, ator_nome, origem_area,
            ocorrido_em, criado_em)
         VALUES (?, ?, ?, ?, NULL, 'usr_f', 'Caio (Flex)', 'PAINEL', ?, ?)`,
        [`ost_${id}_${para}`, id, de, para, quando, AGORA],
      );
      db.run('UPDATE organizations SET status = ?, status_em = ? WHERE id = ?', [para, quando, id]);
      de = para;
    }
  };

  // Razão social que começa com `=`: o caso de injeção de fórmula, e é campo
  // que o cliente escreve no cadastro.
  db.run(
    "UPDATE organizations SET razao_social = '=1+1 Alfa Leilões Ltda' WHERE id = 'org_a'",
  );

  promover('org_a', HOJE, [
    ['EM_IMPLANTACAO', `${HOJE}T10:00:00.000Z`],
    ['ATIVO', `${HOJE}T11:00:00.000Z`],
  ]);
  promover('org_b', '2026-03-05', [
    ['EM_IMPLANTACAO', '2026-03-05T10:00:00.000Z'],
    ['ATIVO', '2026-03-20T10:00:00.000Z'],
  ]);

  return c;
}

function filtro(chave: ChaveRelatorio = 'carteira', extra: Record<string, string> = {}) {
  return filtroDeGestao({ relatorio: chave, ...extra });
}

function trilha(c: Cenario) {
  return c.db.query<{
    ator_user_id: string | null;
    ator_nome: string | null;
    origem_ip: string | null;
    organization_id: string | null;
    acao: string;
    entidade: string;
    entidade_id: string | null;
    detalhe: string | null;
    ocorrido_em: string;
  }>(
    `SELECT ator_user_id, ator_nome, origem_ip, organization_id, acao, entidade, entidade_id,
            detalhe, ocorrido_em
       FROM audit_log WHERE acao = ? ORDER BY ocorrido_em, id`,
    [ACAO_EXPORTACAO],
  );
}

/** O CSV como texto, sem o BOM. */
function csv(bytes: Buffer): string {
  const texto = bytes.toString('utf8');
  return texto.startsWith(BOM) ? texto.slice(BOM.length) : texto;
}

describe('exportação de relatório: permissão', () => {
  test('o comercial vê o relatório na tela e não o exporta', () => {
    const c = massa();
    const comercial = ctxComPapel(c.db, 'COMERCIAL');

    // A premissa do teste: o papel realmente lê e realmente não exporta.
    assert.ok(
      RELATORIOS.carteira.permissoes.every((p) => pode(comercial, p)),
      'o comercial deveria ter as permissões de leitura da carteira',
    );
    assert.ok(
      !pode(comercial, 'relatorio.exportar'),
      'o comercial não deveria ter relatorio.exportar',
    );

    // Vê.
    const tela = montarRelatorio(c.db, comercial, filtro('carteira'), T0);
    assert.equal(tela.linhas.length, 2);

    // Não leva.
    assert.throws(
      () => exportarRelatorio(c.db, comercial, filtro('carteira'), 'csv', CONTEXTO, T0),
      PermissaoNegadaError,
    );
    assert.equal(trilha(c).length, 0, 'recusa não registra saída de arquivo');
  });

  test('exportar não dispensa a permissão da área do relatório', () => {
    const c = massa();
    // O financeiro tem relatorio.exportar, e não tem suporte.ler nem infra.ler.
    const financeiro = ctxComPapel(c.db, 'FINANCEIRO');
    assert.ok(pode(financeiro, 'relatorio.exportar'));

    for (const chave of ['chamados', 'infraestrutura'] as ChaveRelatorio[]) {
      assert.throws(
        () => exportarRelatorio(c.db, financeiro, filtro(chave), 'csv', CONTEXTO, T0),
        PermissaoNegadaError,
        chave,
      );
    }
    assert.equal(trilha(c).length, 0);
  });

  test('o portão de exportação recusa antes de qualquer consulta', () => {
    const c = massa();
    // A guarda de dentro de `montarRelatorio` já recusaria, e é por isso que
    // este teste existe: ele afirma o portão **externo**, o que faz a recusa
    // acontecer antes de a primeira consulta rodar. Sem ele, apagar a chamada
    // de `exigirExportacaoDeRelatorio` passaria sem nenhum teste vermelho.
    const comercial = ctxComPapel(c.db, 'COMERCIAL');
    const financeiro = ctxComPapel(c.db, 'FINANCEIRO');

    // Falta `relatorio.exportar`.
    assert.throws(
      () => exigirExportacaoDeRelatorio(comercial, RELATORIOS.carteira),
      PermissaoNegadaError,
    );
    // Tem `relatorio.exportar` e falta a permissão da área.
    assert.throws(
      () => exigirExportacaoDeRelatorio(financeiro, RELATORIOS.chamados),
      PermissaoNegadaError,
    );
    // Escopo errado antes de tudo.
    assert.throws(
      () => exigirExportacaoDeRelatorio(c.ctxClienteA, RELATORIOS.carteira),
      EscopoIncorretoError,
    );
    // E o portão abre para quem tem as duas coisas.
    exigirExportacaoDeRelatorio(financeiro, RELATORIOS.inadimplencia);
  });

  test('usuário de empresa não exporta relatório nenhum', () => {
    const c = massa();
    for (const chave of Object.keys(RELATORIOS) as ChaveRelatorio[]) {
      assert.throws(
        () => exportarRelatorio(c.db, c.ctxClienteA, filtro(chave), 'csv', CONTEXTO, T0),
        EscopoIncorretoError,
        chave,
      );
    }
    assert.equal(trilha(c).length, 0);
  });
});

describe('exportação de relatório: trilha de quem exportou o quê', () => {
  test('a saída fica registrada com ator, origem, recorte e tamanho', () => {
    const c = massa();
    const arquivo = exportarRelatorio(
      c.db,
      c.ctxFlex,
      filtro('carteira', { cliente: 'org_a', status: 'ATIVO' }),
      'csv',
      CONTEXTO,
      T0,
    );

    const linhas = trilha(c);
    assert.equal(linhas.length, 1);
    const evento = linhas[0]!;
    assert.equal(evento.ator_user_id, 'usr_f');
    assert.equal(evento.ator_nome, 'Caio (Flex)');
    assert.equal(evento.origem_ip, '203.0.113.7');
    assert.equal(evento.entidade, ENTIDADE_EXPORTACAO);
    assert.equal(evento.entidade_id, `carteira:csv:${HOJE}`);
    // Recorte de uma empresa só: a trilha aponta para o tenant do dado.
    assert.equal(evento.organization_id, 'org_a');

    const detalhe = JSON.parse(evento.detalhe ?? '{}');
    assert.equal(detalhe.relatorio, 'carteira');
    assert.equal(detalhe.formato, 'csv');
    assert.equal(detalhe.linhas, arquivo.linhas);
    assert.equal(detalhe.bytes, arquivo.bytes.length);
    assert.equal(detalhe.truncado, false);
    assert.equal(detalhe.referencia, HOJE);
    assert.deepEqual(detalhe.filtro, {
      relatorio: 'carteira',
      de: null,
      ate: null,
      cliente: 'org_a',
      status: 'ATIVO',
      responsavel: null,
    });
  });

  test('exportação da carteira inteira é evento interno, sem organização', () => {
    const c = massa();
    exportarRelatorio(c.db, c.ctxFlex, filtro('carteira'), 'xlsx', CONTEXTO, T0);
    const evento = trilha(c)[0]!;
    assert.equal(evento.organization_id, null);
    assert.equal(JSON.parse(evento.detalhe ?? '{}').formato, 'xlsx');
  });

  test('cliente de id inexistente não derruba a trilha e fica no detalhe', () => {
    const c = massa();
    // `organization_id` tem chave estrangeira: id inventado iria para o
    // detalhe, nunca para a coluna. Lição da revisão da 5.13.
    const arquivo = exportarRelatorio(
      c.db,
      c.ctxFlex,
      filtro('carteira', { cliente: 'org_naoexiste' }),
      'csv',
      CONTEXTO,
      T0,
    );
    assert.equal(arquivo.linhas, 0);

    const evento = trilha(c)[0]!;
    assert.equal(evento.organization_id, null);
    assert.equal(JSON.parse(evento.detalhe ?? '{}').filtro.cliente, 'org_naoexiste');
    // E a planilha explica por que veio vazia.
    assert.match(csv(arquivo.bytes), /não encontrado/);
  });

  test('cada exportação é uma linha: duas saídas, duas linhas', () => {
    const c = massa();
    exportarRelatorio(c.db, c.ctxFlex, filtro('carteira'), 'csv', CONTEXTO, T0);
    exportarRelatorio(c.db, c.ctxFlex, filtro('carteira'), 'xlsx', CONTEXTO, T0);
    // As duas saídas têm o mesmo instante (o relógio é injetado), e o id é
    // aleatório: a ordem entre elas não é afirmável, o conjunto é.
    const formatos = trilha(c)
      .map((e) => JSON.parse(e.detalhe ?? '{}').formato as string)
      .sort();
    assert.deepEqual(formatos, ['csv', 'xlsx']);
  });
});

describe('exportação de relatório: o arquivo', () => {
  test('o CSV leva as colunas e as linhas da tela, com o mesmo filtro', () => {
    const c = massa();
    const f = filtro('carteira');
    const tela = montarRelatorio(c.db, c.ctxFlex, f, T0);
    const arquivo = exportarRelatorio(c.db, c.ctxFlex, f, 'csv', CONTEXTO, T0);

    assert.equal(arquivo.linhas, tela.linhas.length);
    assert.equal(arquivo.nomeArquivo, nomeDoArquivo('carteira', 'csv', HOJE));
    assert.equal(arquivo.tipoMime, 'text/csv; charset=utf-8');
    assert.ok(arquivo.bytes.toString('utf8').startsWith(BOM), 'CSV sai com BOM');

    const texto = csv(arquivo.bytes);
    // O cabeçalho é o da tela, coluna por coluna e na mesma ordem.
    // A busca é pela linha que tem **todas** as colunas: procurar pela
    // primeira acharia a nota de resumo "Clientes no recorte", que também
    // contém a palavra.
    const cabecalho = texto
      .split('\r\n')
      .find((l) => tela.colunas.every((coluna) => l.includes(coluna.rotulo)));
    assert.ok(
      cabecalho,
      `cabeçalho com as ${tela.colunas.length} colunas da tela não encontrado no CSV`,
    );
    assert.ok(cabecalho!.includes(SEPARADOR_CSV));
    // Uma linha de dado por linha da tela, mais cabeçalho e notas.
    assert.ok(texto.includes('Beta Leilões Ltda'));
  });

  test('o recorte e o dia de referência viajam dentro do arquivo', () => {
    const c = massa();
    const arquivo = exportarRelatorio(
      c.db,
      c.ctxFlex,
      filtro('carteira', { de: '2026-01-01', ate: '2026-12-31', status: 'ATIVO' }),
      'csv',
      CONTEXTO,
      T0,
    );
    const texto = csv(arquivo.bytes);
    assert.match(texto, /Recorte:/);
    assert.match(texto, /2026-01-01/);
    assert.match(texto, /2026-12-31/);
    assert.match(texto, /status Ativo/i);
    assert.ok(texto.includes(HOJE), 'o dia de referência tem de estar escrito');
    assert.match(texto, /Carteira de clientes/);
  });

  test('sem recorte, o arquivo diz que é o relatório inteiro', () => {
    const c = massa();
    const texto = csv(
      exportarRelatorio(c.db, c.ctxFlex, filtro('carteira'), 'csv', CONTEXTO, T0).bytes,
    );
    assert.match(texto, /Recorte: nenhum/);
  });

  test('razão social que começa com = sai neutralizada', () => {
    const c = massa();
    const texto = csv(
      exportarRelatorio(c.db, c.ctxFlex, filtro('carteira'), 'csv', CONTEXTO, T0).bytes,
    );
    // A empresa está no arquivo...
    assert.match(texto, /Alfa Leilões Ltda/);
    // ...e nenhuma célula de dado começa com `=` depois da abertura de aspas:
    // planilha trata isso como fórmula, e razão social é campo que o cliente
    // escreve.
    assert.ok(!texto.includes('"=1+1'), 'a célula saiu como fórmula');
    assert.ok(texto.includes("'=1+1"), 'a célula deveria sair com o apóstrofo-guarda');
  });

  test('o XLSX é um ZIP com as cinco partes', () => {
    const c = massa();
    const arquivo = exportarRelatorio(c.db, c.ctxFlex, filtro('carteira'), 'xlsx', CONTEXTO, T0);
    assert.equal(arquivo.nomeArquivo, nomeDoArquivo('carteira', 'xlsx', HOJE));
    assert.match(arquivo.tipoMime, /spreadsheetml\.sheet/);
    // Assinatura local de arquivo do ZIP.
    assert.equal(arquivo.bytes.subarray(0, 4).toString('hex'), '504b0304');
    const bruto = arquivo.bytes.toString('latin1');
    for (const parte of [
      '[Content_Types].xml',
      '_rels/.rels',
      'xl/workbook.xml',
      'xl/_rels/workbook.xml.rels',
      'xl/worksheets/sheet1.xml',
    ]) {
      assert.ok(bruto.includes(parte), `falta a parte ${parte}`);
    }
  });

  test('os oito relatórios exportam nos dois formatos', () => {
    const c = massa();
    for (const chave of Object.keys(RELATORIOS) as ChaveRelatorio[]) {
      for (const formato of ['csv', 'xlsx'] as const) {
        const arquivo = exportarRelatorio(c.db, c.ctxFlex, filtro(chave), formato, CONTEXTO, T0);
        assert.ok(arquivo.bytes.length > 0, `${chave}/${formato} saiu vazio`);
        assert.equal(arquivo.nomeArquivo, nomeDoArquivo(chave, formato, HOJE));
      }
    }
    // Dezesseis saídas, dezesseis linhas na trilha.
    assert.equal(trilha(c).length, 16);
  });
});

describe('exportação de relatório: URL e avisos', () => {
  test('a URL leva o recorte inteiro e nada mais', () => {
    const url = urlDeExportacaoDeGestao(
      'csv',
      filtroDeGestao({
        relatorio: 'inadimplencia',
        de: '2026-01-01',
        cliente: 'org_a',
        // Ruído que não pertence ao recorte: não deve ir para a URL.
        aviso: 'exportacao_sem_permissao',
        pagina: '3',
      }),
    );
    assert.ok(url.startsWith('/admin/relatorios/exportar?'));
    const p = new URL(url, 'http://local').searchParams;
    assert.equal(p.get('relatorio'), 'inadimplencia');
    assert.equal(p.get('formato'), 'csv');
    assert.equal(p.get('de'), '2026-01-01');
    assert.equal(p.get('cliente'), 'org_a');
    assert.equal(p.get('aviso'), null);
    assert.equal(p.get('pagina'), null);
  });

  test('chave e formato desconhecidos são recusados, não corrigidos em silêncio', () => {
    // A tela cai no padrão de propósito (link velho abre a carteira). A rota
    // não pode: baixaria carteira para quem pediu outra coisa, e a trilha
    // registraria carteira.
    assert.equal(chaveDaUrl('churn'), 'churn');
    assert.equal(chaveDaUrl('inventado'), null);
    assert.equal(chaveDaUrl(null), null);
    assert.equal(chaveDaUrl(''), null);
    assert.equal(filtroDeGestao({ relatorio: 'inventado' }).relatorio, 'carteira');

    assert.ok(eFormato('csv'));
    assert.ok(eFormato('xlsx'));
    assert.ok(!eFormato('pdf'));
  });

  test('o aviso da tela só responde a motivo conhecido', () => {
    assert.match(avisoDeExportacao('exportacao_sem_permissao') ?? '', /não está liberado para o seu perfil/);
    assert.match(avisoDeExportacao('exportacao_invalida') ?? '', /formato/);
    assert.equal(avisoDeExportacao('qualquer_coisa'), null);
    assert.equal(avisoDeExportacao(undefined), null);
  });

  test('regressão: chave herdada do protótipo não vira aviso', () => {
    // `MENSAGEM[valor] ?? null` alcançava a cadeia de protótipos: `__proto__`
    // devolvia objeto e `constructor` devolvia função, onde o tipo promete
    // string. O valor ia direto para dentro de `<Aviso>`, e objeto como filho
    // de React derruba o render da tela inteira — qualquer sessão de Painel,
    // com uma URL. Achado da revisão da 7.9.
    for (const chave of ['__proto__', 'constructor', 'toString', 'hasOwnProperty', 'valueOf']) {
      const resposta = avisoDeExportacao(chave);
      assert.equal(resposta, null, `${chave} devolveu ${typeof resposta}`);
    }
  });

  test('regressão: o nome do recorte não sai sem a guarda da lista do filtro', () => {
    const c = massa();
    const financeiro = ctxComPapel(c.db, 'FINANCEIRO');

    // `usr_a` é usuário de empresa e não responde por lead, implantação,
    // chamado nem ambiente: `responsaveisDoFiltro` nunca o listaria. A
    // exportação não pode resolver o nome dele — ela virava oráculo de nome
    // para qualquer id da URL, com zero linha de dado no arquivo. Achado da
    // revisão da 7.9.
    const porResponsavel = exportarRelatorio(
      c.db,
      financeiro,
      filtro('inadimplencia', { responsavel: 'usr_a' }),
      'csv',
      CONTEXTO,
      T0,
    );
    const texto = csv(porResponsavel.bytes);
    // O CSV dobra as aspas dentro da célula citada.
    assert.match(texto, /responsável de id ""usr_a"" \(não encontrado\)/);

    // E o nome que a lista do filtro **oferece** continua aparecendo: a
    // correção não pode cegar a nota de quem tem direito a ela.
    const porCliente = csv(
      exportarRelatorio(
        c.db,
        financeiro,
        filtro('carteira', { cliente: 'org_b' }),
        'csv',
        CONTEXTO,
        T0,
      ).bytes,
    );
    assert.match(porCliente, /cliente Beta Leilões Ltda/);
  });
});
