/**
 * Exportação do financeiro interno e porta fiscal (seção 6.5; tarefa 5.13).
 *
 * As faturas são montadas direto nas tabelas de `021_financeiro.sql`, pelo
 * mesmo motivo das tarefas 5.10 a 5.12: a geração de fatura recorrente é da
 * frente A. Nenhum estado é fabricado — a fatura nasce `RASCUNHO` e cada
 * transição passa pelos gatilhos.
 *
 * O XLSX é conferido **por dentro**: o teste abre o ZIP, confere o CRC de cada
 * parte e lê o XML da folha. Planilha gerada que ninguém abriu é planilha que
 * se descobre quebrada no dia em que a contabilidade pede.
 */
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { inflateRawSync } from 'node:zlib';
import { cenarioDuasEmpresas, ctxComPapel, T0, type Cenario } from '../ajuda/cenario.ts';
import type { Banco } from '../../lib/db/driver.ts';
import type { Contexto } from '../../lib/tenant/contexto.ts';
import { EscopoIncorretoError, PermissaoNegadaError } from '../../lib/auth/rbac.ts';
import {
  BOM,
  SEPARADOR_CSV,
  crc32,
  gerarCsv,
  gerarXlsx,
  letraDaColuna,
  neutralizarFormula,
  nomeDeAba,
  reaisComPonto,
  reaisComVirgula,
  texto,
  dinheiro,
  numero,
  data,
  TabelaInconsistenteError,
  type Tabela,
} from '../../lib/financeiro/interno/planilha.ts';
import {
  ACAO_EXPORTACAO,
  ENTIDADE_EXPORTACAO,
  FONTES,
  FORMATOS,
  avisoDeExportacao,
  eFonte,
  eFormato,
  exportar,
  nomeDoArquivo,
  urlDeExportacao,
  type Fonte,
  type Formato,
} from '../../lib/financeiro/interno/exportacao.ts';
import { filtroDeContas } from '../../lib/financeiro/interno/contas-a-receber.ts';
import { filtroDeRelatorio } from '../../lib/financeiro/interno/relatorios.ts';

const AGORA = T0;
const HOJE = '2026-11-25';

const ATOR = {
  tipo: 'USUARIO' as const,
  userId: 'usr_financeiro',
  nome: 'FINANCEIRO',
  email: 'financeiro@teste.test',
};
const ORIGEM = { area: 'PAINEL' as const, ip: '203.0.113.7', userAgent: 'teste' };
const CONTEXTO = { ator: ATOR, origem: ORIGEM };

/**
 * Razão social hostil. Não é teste de laboratório: o nome da empresa chega do
 * cadastro público, e `=HYPERLINK` numa célula faz a planilha exportada
 * chamar uma máquina de fora quando a contabilidade abre o arquivo.
 */
const RAZAO_HOSTIL = '=HYPERLINK("http://exemplo.invalido/roubo","Clique aqui")';

// ---------------------------------------------------------------------------
// Massa
// ---------------------------------------------------------------------------

type Fatura = {
  id: string;
  org: string;
  numero: string;
  competencia: string;
  vencimento: string;
  itens: Array<{ descricao: string; tipo: string; quantidade: number; unitario: number }>;
  pagamentos?: Array<{ valor: number; status: 'PENDENTE' | 'PARCIAL' | 'RECEBIDO' }>;
};

function promover(db: Banco, org: string): void {
  db.run('UPDATE organizations SET cliente_desde = ?, atualizado_em = ? WHERE id = ?', [
    '2026-01-10',
    T0.toISOString(),
    org,
  ]);
}

/** Semeia uma fatura ABERTA pelo caminho que o esquema permite. */
function semearFatura(db: Banco, f: Fatura): void {
  const iso = T0.toISOString();
  let passo = 0;
  const proximo = () => new Date(T0.getTime() + (passo += 1000)).toISOString();

  db.run(
    `INSERT INTO invoices (id, organization_id, subscription_id, numero, competencia,
                           status, status_em, vencimento_em, valor_total_centavos,
                           valor_pago_centavos, criado_em, atualizado_em)
     VALUES (?, ?, NULL, ?, ?, 'RASCUNHO', ?, ?, 0, 0, ?, ?)`,
    [f.id, f.org, f.numero, f.competencia, iso, f.vencimento, iso, iso],
  );

  let total = 0;
  f.itens.forEach((item, indice) => {
    total += item.quantidade * item.unitario;
    db.run(
      `INSERT INTO invoice_itens (id, organization_id, invoice_id, ordem, descricao,
                                  tipo_receita, quantidade, valor_unitario_centavos, criado_em)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        `${f.id}_i${indice}`,
        f.org,
        f.id,
        indice + 1,
        item.descricao,
        item.tipo,
        item.quantidade,
        item.unitario,
        iso,
      ],
    );
  });

  db.run(
    `UPDATE invoices SET status = 'ABERTA', status_em = ?, aberta_em = ?,
            valor_total_centavos = ?, atualizado_em = ? WHERE id = ?`,
    [proximo(), iso, total, iso, f.id],
  );

  let pago = 0;
  (f.pagamentos ?? []).forEach((p, indice) => {
    const abate = p.status === 'PARCIAL' || p.status === 'RECEBIDO';
    if (abate) pago += p.valor;
    db.run(
      `INSERT INTO payments (id, organization_id, invoice_id, status, valor_centavos, meio,
                             origem, justificativa, registrado_por_user_id, recebido_em,
                             criado_em, atualizado_em)
       VALUES (?, ?, ?, ?, ?, 'TRANSFERENCIA', 'MANUAL',
               'Semeadura de teste da tarefa 5.13', 'usr_f', ?, ?, ?)`,
      [`${f.id}_p${indice}`, f.org, f.id, p.status, p.valor, abate ? iso : null, iso, iso],
    );
  });
  if (pago > 0) {
    db.run('UPDATE invoices SET valor_pago_centavos = ?, atualizado_em = ? WHERE id = ?', [
      pago,
      iso,
      f.id,
    ]);
  }
}

const MIL = 100_000; // R$ 1.000,00 em centavos

/**
 * Carteira do teste. Três faturas, e cada uma existe por um motivo:
 *
 *  - `FAT-1` (Alfa): vencida em 10/10, nada pago → vencida há 46 dias;
 *  - `FAT-2` (Alfa): vence em 10/12, R$ 200 pagos de R$ 500 → parcial;
 *  - `FAT-3` (Beta): vence em 30/11, nada pago → pendente, e a Beta carrega a
 *    razão social hostil.
 */
function carteira(): Cenario {
  const c = cenarioDuasEmpresas();
  promover(c.db, c.orgA);
  promover(c.db, c.orgB);
  c.db.run('UPDATE organizations SET razao_social = ? WHERE id = ?', [RAZAO_HOSTIL, c.orgB]);

  semearFatura(c.db, {
    id: 'inv_1',
    org: c.orgA,
    numero: 'FAT-1',
    competencia: '2026-10',
    vencimento: '2026-10-10',
    itens: [{ descricao: 'Mensalidade outubro', tipo: 'MENSALIDADE', quantidade: 1, unitario: 12 * MIL }],
  });
  semearFatura(c.db, {
    id: 'inv_2',
    org: c.orgA,
    numero: 'FAT-2',
    competencia: '2026-11',
    vencimento: '2026-12-10',
    itens: [{ descricao: 'Implantação', tipo: 'IMPLANTACAO', quantidade: 1, unitario: 5 * MIL }],
    pagamentos: [{ valor: 2 * MIL, status: 'PARCIAL' }],
  });
  semearFatura(c.db, {
    id: 'inv_3',
    org: c.orgB,
    numero: 'FAT-3',
    competencia: '2026-11',
    vencimento: '2026-11-30',
    itens: [{ descricao: 'Mensalidade novembro', tipo: 'MENSALIDADE', quantidade: 1, unitario: 8 * MIL }],
  });

  return c;
}

function ctxFinanceiro(db: Banco): Contexto {
  return ctxComPapel(db, 'FINANCEIRO');
}

function pedido(fonte: Fonte, formato: Formato, params: Record<string, string> = {}) {
  return {
    fonte,
    formato,
    filtroContas: filtroDeContas(params),
    filtroRelatorio: filtroDeRelatorio(params),
  };
}

/** O CSV como texto, sem o BOM, em linhas. */
function linhasDoCsv(bytes: Buffer): string[] {
  const conteudo = bytes.toString('utf8');
  assert.ok(conteudo.startsWith(BOM), 'o CSV tem de começar com BOM');
  return conteudo.slice(BOM.length).split('\r\n');
}

// ---------------------------------------------------------------------------
// Leitor de ZIP, só o que o teste precisa
// ---------------------------------------------------------------------------

type EntradaZip = { nome: string; conteudo: Buffer; crcDeclarado: number };

/**
 * Lê o ZIP pelo diretório central, como qualquer descompactador faz — e não
 * varrendo os cabeçalhos locais. É o caminho que o Excel usa, e é por ele que
 * um diretório com deslocamento errado apareceria.
 */
function lerZip(bytes: Buffer): EntradaZip[] {
  const fim = bytes.lastIndexOf(Buffer.from([0x50, 0x4b, 0x05, 0x06]));
  assert.ok(fim > 0, 'o arquivo tem de ter fim de diretório central (EOCD)');
  const quantas = bytes.readUInt16LE(fim + 10);
  let ponteiro = bytes.readUInt32LE(fim + 16);

  const entradas: EntradaZip[] = [];
  for (let i = 0; i < quantas; i += 1) {
    assert.equal(bytes.readUInt32LE(ponteiro), 0x02014b50, 'assinatura de entrada central');
    const crcDeclarado = bytes.readUInt32LE(ponteiro + 16);
    const comprimido = bytes.readUInt32LE(ponteiro + 20);
    const tamanhoNome = bytes.readUInt16LE(ponteiro + 28);
    const extra = bytes.readUInt16LE(ponteiro + 30);
    const comentario = bytes.readUInt16LE(ponteiro + 32);
    const deslocamentoLocal = bytes.readUInt32LE(ponteiro + 42);
    const nome = bytes.subarray(ponteiro + 46, ponteiro + 46 + tamanhoNome).toString('utf8');

    assert.equal(bytes.readUInt32LE(deslocamentoLocal), 0x04034b50, 'assinatura local');
    const tamanhoNomeLocal = bytes.readUInt16LE(deslocamentoLocal + 26);
    const extraLocal = bytes.readUInt16LE(deslocamentoLocal + 28);
    const inicio = deslocamentoLocal + 30 + tamanhoNomeLocal + extraLocal;
    const conteudo = inflateRawSync(bytes.subarray(inicio, inicio + comprimido));

    entradas.push({ nome, conteudo, crcDeclarado });
    ponteiro += 46 + tamanhoNome + extra + comentario;
  }
  return entradas;
}

function folhaDoXlsx(bytes: Buffer): string {
  const entradas = lerZip(bytes);
  for (const entrada of entradas) {
    assert.equal(crc32(entrada.conteudo), entrada.crcDeclarado, `CRC de ${entrada.nome}`);
  }
  const folha = entradas.find((e) => e.nome === 'xl/worksheets/sheet1.xml');
  assert.ok(folha, 'o pacote tem de ter a folha');
  return folha.conteudo.toString('utf8');
}

// ---------------------------------------------------------------------------
// Planilha: as duas ameaças
// ---------------------------------------------------------------------------

describe('planilha (tarefa 5.13)', () => {
  const tabelaSimples = (linhas: Tabela['linhas']): Tabela => ({
    nome: 'Teste',
    notas: ['Uma nota'],
    colunas: ['Cliente', 'Valor (R$)', 'Qtd', 'Data'],
    linhas,
  });

  it('neutraliza texto que a planilha leria como fórmula, nos quatro gatilhos', () => {
    for (const hostil of ['=1+1', '+1', '-cmd', '@SUM(A1)', '\tcolado', '\rcolado']) {
      assert.equal(neutralizarFormula(hostil), `'${hostil}`, hostil);
    }
    // Texto inofensivo passa intacto: o guarda não é para enfeitar a planilha.
    for (const manso of ['Alfa Leilões', 'R$ 1.200,00', '11.111.111/0001-91', '']) {
      assert.equal(neutralizarFormula(manso), manso);
    }
  });

  it('número negativo **não** ganha apóstrofo: desconto continua somando', () => {
    // É a metade silenciosa da regra. Se o guarda valesse para todo valor que
    // começa com `-`, um desconto de R$ 1.250 chegaria ao Excel como texto e a
    // coluna pararia de somar — sem erro, sem aviso, com o total errado.
    const csv = linhasDoCsv(gerarCsv(tabelaSimples([[texto('Alfa'), dinheiro(-125_000), numero(-3), data('2026-11-25')]])));
    const linha = csv[4] ?? '';
    assert.equal(linha, `Alfa${SEPARADOR_CSV}-1250,00${SEPARADOR_CSV}-3${SEPARADOR_CSV}2026-11-25`);
    assert.ok(!linha.includes("'"), 'nenhum apóstrofo em célula numérica');
  });

  it('o CSV tem BOM, separador ponto e vírgula, CRLF e cabeçalho depois do contexto', () => {
    const bytes = gerarCsv(tabelaSimples([[texto('Alfa'), dinheiro(1), numero(1), data('2026-01-01')]]));
    const linhas = linhasDoCsv(bytes);
    assert.equal(linhas[0], 'Teste');
    assert.equal(linhas[1], 'Uma nota');
    assert.equal(linhas[2], '');
    assert.equal(linhas[3], ['Cliente', 'Valor (R$)', 'Qtd', 'Data'].join(SEPARADOR_CSV));
    assert.ok(bytes.toString('utf8').includes('\r\n'), 'fim de linha CRLF');
  });

  it('cita o campo que carrega separador, aspas ou quebra de linha', () => {
    const linhas = linhasDoCsv(
      gerarCsv(
        tabelaSimples([
          [texto('Alfa; Beta'), dinheiro(0), numero(0), data(null)],
          [texto('Diz "oi"'), dinheiro(0), numero(0), data(null)],
          [texto('duas\nlinhas'), dinheiro(0), numero(0), data(null)],
        ]),
      ),
    );
    assert.ok(linhas[4]?.startsWith('"Alfa; Beta"'));
    assert.ok(linhas[5]?.startsWith('"Diz ""oi"""'));
    assert.ok(linhas[6]?.startsWith('"duas'));
  });

  it('centavos viram reais sem ponto flutuante, nas bordas', () => {
    for (const [centavos, comPonto] of [
      [0, '0.00'],
      [1, '0.01'],
      [99, '0.99'],
      [100, '1.00'],
      [-1, '-0.01'],
      [-125_000, '-1250.00'],
      [999_999_999_99, '999999999.99'],
    ] as const) {
      assert.equal(reaisComPonto(centavos), comPonto, String(centavos));
      assert.equal(reaisComVirgula(centavos), comPonto.replace('.', ','));
    }
  });

  it('recusa tabela com linha torta', () => {
    assert.throws(
      () => gerarCsv(tabelaSimples([[texto('só uma célula')]])),
      TabelaInconsistenteError,
    );
  });

  it('o XLSX é um ZIP legível, com as cinco partes e CRC correto', () => {
    const bytes = gerarXlsx(tabelaSimples([[texto('Alfa'), dinheiro(123_456), numero(2), data('2026-11-25')]]));
    assert.equal(bytes.readUInt32LE(0), 0x04034b50, 'começa com cabeçalho local de ZIP');
    const entradas = lerZip(bytes);
    assert.deepEqual(entradas.map((e) => e.nome), [
      '[Content_Types].xml',
      '_rels/.rels',
      'xl/workbook.xml',
      'xl/_rels/workbook.xml.rels',
      'xl/worksheets/sheet1.xml',
    ]);
    for (const entrada of entradas) {
      assert.equal(crc32(entrada.conteudo), entrada.crcDeclarado, entrada.nome);
    }
  });

  it('no XLSX dinheiro é número e texto é `inlineStr`, que não é avaliado', () => {
    const folha = folhaDoXlsx(
      gerarXlsx(tabelaSimples([[texto(RAZAO_HOSTIL), dinheiro(123_456), numero(2), data('2026-11-25')]])),
    );
    // R$ 1.234,56 sai como 1234.56: número, para o Excel somar.
    assert.ok(folha.includes('<v>1234.56</v>'), folha.slice(0, 400));
    // A razão social hostil sai como string, escapada, e **sem** apóstrofo: em
    // célula `inlineStr` não há fórmula para neutralizar.
    assert.ok(folha.includes('t="inlineStr"'));
    assert.ok(folha.includes('=HYPERLINK(&quot;http://exemplo.invalido/roubo&quot;'));
    assert.ok(!folha.includes('<f>'), 'nenhuma célula de fórmula no pacote');
  });

  it('nome de aba e letra de coluna respeitam o que o Excel aceita', () => {
    assert.equal(nomeDeAba('Contas: a/receber [2026]'), 'Contas  a receber  2026');
    assert.equal(nomeDeAba('x'.repeat(40)).length, 31);
    assert.equal(nomeDeAba('  '), 'Planilha');
    assert.equal(letraDaColuna(0), 'A');
    assert.equal(letraDaColuna(25), 'Z');
    assert.equal(letraDaColuna(26), 'AA');
  });
});

// ---------------------------------------------------------------------------
// Exportação
// ---------------------------------------------------------------------------

describe('exportação do financeiro interno (tarefa 5.13)', () => {
  it('o CSV das contas a receber traz uma linha por fatura, e os valores fecham', () => {
    const c = carteira();
    const ctx = ctxFinanceiro(c.db);
    const arquivo = exportar(c.db, ctx, pedido('contas', 'csv'), CONTEXTO, AGORA);

    assert.equal(arquivo.nomeArquivo, `contas-a-receber-${HOJE}.csv`);
    assert.equal(arquivo.tipoMime, 'text/csv; charset=utf-8');
    assert.equal(arquivo.linhas, 3);
    assert.equal(arquivo.truncada, false);

    const linhas = linhasDoCsv(arquivo.bytes);
    assert.equal(linhas[0], 'Contas a receber');
    assert.ok(linhas[1]?.includes('nenhum filtro'), linhas[1]);
    assert.ok(linhas[2]?.includes('3 faturas no recorte'), linhas[2]);
    const cabecalho = linhas.find((l) => l.startsWith('Fatura;'));
    assert.ok(cabecalho, 'o cabeçalho da grade existe');

    const dados = linhas.filter((l) => /^(FAT-|'=HYPER)/.test(l) || l.startsWith('FAT-'));
    assert.equal(dados.length, 3);

    // FAT-2: R$ 500 cobrados, R$ 200 recebidos, R$ 300 de saldo, sem atraso.
    const fat2 = dados.find((l) => l.startsWith('FAT-2'))?.split(SEPARADOR_CSV) ?? [];
    assert.equal(fat2[7], '5000,00');
    assert.equal(fat2[8], '2000,00');
    assert.equal(fat2[9], '3000,00');
    assert.equal(fat2[10], '0');
    assert.ok(fat2[11]?.includes('Implantação'), fat2[11]);

    // FAT-1: vencida em 10/10, 46 dias de atraso até 25/11.
    const fat1 = dados.find((l) => l.startsWith('FAT-1'))?.split(SEPARADOR_CSV) ?? [];
    assert.equal(fat1[10], '46');
  });

  it('a razão social hostil sai neutralizada na planilha de verdade', () => {
    const c = carteira();
    const arquivo = exportar(c.db, ctxFinanceiro(c.db), pedido('contas', 'csv'), CONTEXTO, AGORA);
    const conteudo = arquivo.bytes.toString('utf8');
    // Citada (tem `;` dentro? não — mas tem `"`), e sempre com o apóstrofo à
    // frente do `=`: é o apóstrofo que impede a avaliação na abertura.
    assert.ok(conteudo.includes(`'=HYPERLINK`), conteudo.slice(0, 1200));
    assert.ok(!/(^|[^'])=HYPERLINK/.test(conteudo), 'nenhum `=` desprotegido');
  });

  it('o filtro da tela é o filtro do arquivo, e o cliente escolhido não vaza o outro', () => {
    const c = carteira();
    const ctx = ctxFinanceiro(c.db);

    const soAlfa = exportar(c.db, ctx, pedido('contas', 'csv', { cliente: c.orgA }), CONTEXTO, AGORA);
    assert.equal(soAlfa.linhas, 2);
    const conteudoAlfa = soAlfa.bytes.toString('utf8');
    assert.ok(conteudoAlfa.includes('Alfa Leilões Ltda'));
    assert.ok(!conteudoAlfa.includes('HYPERLINK'), 'a Beta não aparece no arquivo da Alfa');
    assert.ok(!conteudoAlfa.includes('FAT-3'));

    const soBeta = exportar(c.db, ctx, pedido('contas', 'csv', { cliente: c.orgB }), CONTEXTO, AGORA);
    assert.equal(soBeta.linhas, 1);
    assert.ok(!soBeta.bytes.toString('utf8').includes('Alfa Leilões Ltda'));

    // Competência recorta como na tela: outubro tem uma fatura só.
    const outubro = exportar(c.db, ctx, pedido('contas', 'csv', { competencia: '2026-10' }), CONTEXTO, AGORA);
    assert.equal(outubro.linhas, 1);
  });

  it('a exportação é do recorte inteiro, não da página que estava na tela', () => {
    const c = carteira();
    const ctx = ctxFinanceiro(c.db);
    // `porPagina=1&pagina=2` é o que a URL da tela carrega na segunda página.
    const arquivo = exportar(
      c.db,
      ctx,
      pedido('contas', 'csv', { porPagina: '1', pagina: '2' }),
      CONTEXTO,
      AGORA,
    );
    assert.equal(arquivo.linhas, 3);
    // E a URL do botão também não leva paginação adiante.
    const url = urlDeExportacao('contas', 'csv', { porPagina: '1', pagina: '2', cliente: 'org_a' });
    assert.ok(!url.includes('pagina'), url);
    assert.ok(url.includes('cliente=org_a'), url);
  });

  it('o XLSX das faturas do relatório abre e traz os mesmos números', () => {
    const c = carteira();
    const arquivo = exportar(c.db, ctxFinanceiro(c.db), pedido('faturas', 'xlsx'), CONTEXTO, AGORA);

    assert.equal(arquivo.nomeArquivo, `faturas-${HOJE}.xlsx`);
    assert.equal(
      arquivo.tipoMime,
      'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    );
    assert.equal(arquivo.linhas, 3);

    const folha = folhaDoXlsx(arquivo.bytes);
    assert.ok(folha.includes('<v>12000.00</v>'), 'FAT-1 cobrada: R$ 12.000');
    assert.ok(folha.includes('<v>5000.00</v>'), 'FAT-2 cobrada: R$ 5.000');
    assert.ok(folha.includes('<v>8000.00</v>'), 'FAT-3 cobrada: R$ 8.000');
    assert.ok(folha.includes('FAT-1') && folha.includes('FAT-3'));
    // O recorte viaja dentro do arquivo.
    assert.ok(folha.includes('Dia de referência'), folha.slice(0, 600));
  });

  it('a previsão leva a regra da projeção dentro do arquivo', () => {
    const c = carteira();
    const arquivo = exportar(c.db, ctxFinanceiro(c.db), pedido('previsao', 'csv'), CONTEXTO, AGORA);
    const conteudo = arquivo.bytes.toString('utf8');
    assert.ok(conteudo.includes('PROJEÇÃO:'), conteudo.slice(0, 800));
    assert.ok(conteudo.includes('não se soma'), 'o arquivo diz que projeção não é receita');
    assert.ok(conteudo.includes('Projetado (R$)'));
    // Sem assinatura nenhuma nesta massa: a coluna projetada fica zerada, e
    // nada é inventado.
    assert.ok(!conteudo.includes('Erro'));
  });

  it('a inadimplência exporta só quem está vencido com saldo', () => {
    const c = carteira();
    const arquivo = exportar(
      c.db,
      ctxFinanceiro(c.db),
      pedido('inadimplencia', 'csv'),
      CONTEXTO,
      AGORA,
    );
    // Só a FAT-1 está vencida (10/10). FAT-2 vence em dezembro e FAT-3 em 30/11.
    assert.equal(arquivo.linhas, 1);
    const linhas = linhasDoCsv(arquivo.bytes);
    const dado = linhas[linhas.length - 2] ?? '';
    assert.ok(dado.startsWith('Alfa Leilões Ltda'), dado);
    const colunas = dado.split(SEPARADOR_CSV);
    assert.equal(colunas[2], '1', 'uma fatura vencida');
    assert.equal(colunas[3], '12000,00', 'o saldo vencido');
    assert.equal(colunas[4], '46', 'dias de atraso');
  });

  it('nenhuma planilha leva dado de cartão nem de representante', () => {
    const c = carteira();
    const ctx = ctxFinanceiro(c.db);
    for (const fonte of FONTES) {
      for (const formato of FORMATOS) {
        const arquivo = exportar(c.db, ctx, pedido(fonte, formato), CONTEXTO, AGORA);
        const conteudo =
          formato === 'csv' ? arquivo.bytes.toString('utf8') : folhaDoXlsx(arquivo.bytes);
        for (const proibido of ['Bandeira', 'bandeira', 'ltimos d', 'CPF', 'cpf', 'epresentante']) {
          assert.ok(!conteudo.includes(proibido), `${fonte}/${formato} traz "${proibido}"`);
        }
      }
    }
  });

  it('cada exportação deixa uma linha na trilha, com fonte, formato e filtro', () => {
    const c = carteira();
    const ctx = ctxFinanceiro(c.db);
    exportar(c.db, ctx, pedido('contas', 'xlsx', { cliente: c.orgA, situacao: 'VENCIDO' }), CONTEXTO, AGORA);

    const trilha = c.db.query<{
      acao: string;
      entidade: string;
      entidade_id: string;
      organization_id: string | null;
      ator_user_id: string | null;
      detalhe: string;
    }>('SELECT acao, entidade, entidade_id, organization_id, ator_user_id, detalhe FROM audit_log WHERE acao = ?', [
      ACAO_EXPORTACAO,
    ]);
    assert.equal(trilha.length, 1);
    const linha = trilha[0];
    assert.equal(linha?.entidade, ENTIDADE_EXPORTACAO);
    assert.equal(linha?.entidade_id, `contas:xlsx:${HOJE}`);
    assert.equal(linha?.organization_id, c.orgA, 'o recorte de um cliente registra a empresa');
    assert.equal(linha?.ator_user_id, ATOR.userId);

    const detalhe = JSON.parse(linha?.detalhe ?? '{}');
    assert.equal(detalhe.fonte, 'contas');
    assert.equal(detalhe.formato, 'xlsx');
    assert.equal(detalhe.linhas, 1, 'a Alfa tem uma fatura vencida');
    assert.equal(detalhe.filtro.cliente, c.orgA);
    assert.equal(detalhe.filtro.situacao, 'VENCIDO');
    assert.ok(detalhe.bytes > 0);
  });

  it('exportação da carteira inteira fica sem empresa na trilha, porque é evento da Flex', () => {
    const c = carteira();
    exportar(c.db, ctxFinanceiro(c.db), pedido('faturas', 'csv'), CONTEXTO, AGORA);
    const linha = c.db.one<{ organization_id: string | null; detalhe: string }>(
      'SELECT organization_id, detalhe FROM audit_log WHERE acao = ?',
      [ACAO_EXPORTACAO],
    );
    assert.equal(linha?.organization_id, null);
    assert.equal(JSON.parse(linha?.detalhe ?? '{}').fonte, 'faturas');
  });

  it('cliente inexistente na URL dá planilha vazia, e não erro de servidor', () => {
    // O id do cliente é texto opaco vindo da URL, e `?cliente=inventado`
    // devolve lista vazia na tela. Gravá-lo em `audit_log.organization_id`,
    // que tem chave estrangeira, derrubava a exportação com 500 **e sem**
    // linha na trilha. Achado da revisão da 5.13.
    const c = carteira();
    const ctx = ctxFinanceiro(c.db);
    for (const fonte of FONTES) {
      const arquivo = exportar(
        c.db,
        ctx,
        pedido(fonte, 'csv', { cliente: 'org_que_nao_existe' }),
        CONTEXTO,
        AGORA,
      );
      assert.equal(arquivo.linhas, 0, fonte);
      assert.ok(arquivo.bytes.length > 0, `${fonte}: o arquivo tem cabeçalho`);
    }

    const trilha = c.db.query<{ organization_id: string | null; detalhe: string }>(
      'SELECT organization_id, detalhe FROM audit_log WHERE acao = ?',
      [ACAO_EXPORTACAO],
    );
    assert.equal(trilha.length, FONTES.length, 'cada tentativa deixou a sua linha');
    for (const linha of trilha) {
      // A coluna com chave estrangeira fica nula; o id pedido continua no
      // detalhe, que é texto — quem investigar vê o que foi pedido.
      assert.equal(linha.organization_id, null);
      assert.equal(JSON.parse(linha.detalhe).filtro.cliente, 'org_que_nao_existe');
    }
  });

  it('o aviso de uma recusa anterior não viaja no link de exportação', () => {
    const url = urlDeExportacao('contas', 'csv', {
      cliente: 'org_a',
      aviso: 'exportacao_sem_permissao',
    });
    assert.ok(!url.includes('aviso'), url);
    assert.ok(url.includes('cliente=org_a'), url);
  });

  it('quem só tem `relatorio.ler` não exporta, e a tentativa não gera arquivo', () => {
    const c = carteira();
    const ctx = ctxFinanceiro(c.db);
    // O papel financeiro tem as três permissões; revogar a de exportar é o que
    // produz exatamente o perfil "vê e não leva".
    c.db.run(
      "DELETE FROM role_permissions WHERE role_id = 'rol_financeiro' AND permission_id = 'per_relatorio_exp'",
    );
    const semExportar = ctxComPapel(c.db, 'FINANCEIRO', 'org_a', { sufixo: 'sem_exp' });

    for (const fonte of FONTES) {
      assert.throws(
        () => exportar(c.db, semExportar, pedido(fonte, 'csv'), CONTEXTO, AGORA),
        PermissaoNegadaError,
        fonte,
      );
    }
    // Nenhuma linha de exportação na trilha: a recusa veio antes dos bytes.
    const quantas = c.db.one<{ n: number }>('SELECT COUNT(*) AS n FROM audit_log WHERE acao = ?', [
      ACAO_EXPORTACAO,
    ]);
    assert.equal(quantas?.n, 0);
    // E quem tem as três continua exportando: o teste não passou por efeito
    // colateral de ter quebrado o papel.
    assert.ok(exportar(c.db, ctx, pedido('contas', 'csv'), CONTEXTO, AGORA).bytes.length > 0);
  });

  it('o comercial é recusado nas fontes de relatório, e o suporte em todas', () => {
    const c = carteira();
    const comercial = ctxComPapel(c.db, 'COMERCIAL');
    const suporte = ctxComPapel(c.db, 'SUPORTE');
    for (const fonte of FONTES) {
      assert.throws(() => exportar(c.db, comercial, pedido(fonte, 'csv'), CONTEXTO, AGORA), PermissaoNegadaError);
      assert.throws(() => exportar(c.db, suporte, pedido(fonte, 'csv'), CONTEXTO, AGORA), PermissaoNegadaError);
    }
  });

  it('usuário de empresa é recusado pelo escopo: a exportação não é porta de fuga', () => {
    const c = carteira();
    for (const ctx of [c.ctxClienteA, c.ctxClienteB]) {
      for (const fonte of FONTES) {
        assert.throws(
          () => exportar(c.db, ctx, pedido(fonte, 'csv'), CONTEXTO, AGORA),
          EscopoIncorretoError,
          `${fonte} abriu para usuário de empresa`,
        );
      }
    }
    const quantas = c.db.one<{ n: number }>('SELECT COUNT(*) AS n FROM audit_log WHERE acao = ?', [
      ACAO_EXPORTACAO,
    ]);
    assert.equal(quantas?.n, 0);
  });

  it('fonte e formato desconhecidos não existem, e o nome do arquivo é ASCII', () => {
    assert.ok(eFonte('contas') && eFonte('previsao'));
    assert.ok(!eFonte('tudo') && !eFonte(''));
    assert.ok(eFormato('csv') && eFormato('xlsx'));
    assert.ok(!eFormato('pdf') && !eFormato('XLSX'));
    for (const fonte of FONTES) {
      for (const formato of FORMATOS) {
        const nome = nomeDoArquivo(fonte, formato, HOJE);
        assert.match(nome, /^[a-z0-9-]+-\d{4}-\d{2}-\d{2}\.(csv|xlsx)$/, nome);
      }
    }
  });

  it('o aviso de volta só reconhece os motivos que a rota emite', () => {
    assert.ok(avisoDeExportacao('exportacao_invalida')?.includes('formato'));
    assert.ok(avisoDeExportacao('exportacao_sem_permissao')?.includes('exportar'));
    assert.equal(avisoDeExportacao('inventado'), null);
    assert.equal(avisoDeExportacao(undefined), null);
    assert.equal(avisoDeExportacao(''), null);
    // Regressão: o índice em objeto literal alcançava a cadeia de protótipos,
    // e o valor ia direto para dentro de `<Aviso>`. Objeto como filho de React
    // derruba o render da tela. Achado da revisão da 7.9.
    for (const chave of ['__proto__', 'constructor', 'toString', 'valueOf']) {
      assert.equal(avisoDeExportacao(chave), null, chave);
    }
  });
});
