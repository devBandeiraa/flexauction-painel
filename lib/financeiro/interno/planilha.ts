/**
 * Geração de CSV e XLSX (tarefa 5.13, seção 6.5).
 *
 * Uma tabela, dois formatos, nenhuma dependência nova. O módulo não sabe nada
 * de financeiro: recebe `Tabela` e devolve bytes.
 *
 * ---------------------------------------------------------------------------
 * A decisão que organiza o módulo: a célula é tipada
 * ---------------------------------------------------------------------------
 * `texto`, `numero`, `dinheiro` e `data` são tipos diferentes porque as duas
 * ameaças desta tarefa são diferentes:
 *
 *  - **injeção de fórmula** só existe em célula de texto. Planilha trata
 *    conteúdo que começa com `=`, `+`, `-`, `@`, TAB ou CR como fórmula, e
 *    "razão social" é campo que o cliente escreve. Então toda célula de texto
 *    sai neutralizada por apóstrofo no CSV, e como `inlineStr` no XLSX, que
 *    nunca é avaliado;
 *  - **número que vira texto** é o outro erro, o silencioso. Se o guarda do
 *    apóstrofo valesse para tudo, `-1250,00` (desconto) chegaria ao Excel como
 *    texto e a coluna pararia de somar. Número é gerado por este sistema,
 *    nunca digitado por ninguém: não precisa do guarda, precisa de precisão.
 *
 * Dinheiro entra sempre em **centavos inteiros** (`dinheiro`) e a conversão
 * para reais acontece na última linha, na borda, como no resto do projeto.
 *
 * ---------------------------------------------------------------------------
 * Por que o XLSX é escrito à mão
 * ---------------------------------------------------------------------------
 * Um `.xlsx` é um ZIP com cinco XML dentro. Escrevê-lo custa este arquivo e
 * `node:zlib`, que já vem com o Node; a alternativa era uma dependência de
 * leitura-e-escrita de planilha inteira para emitir cinco XML que não mudam.
 * Ver D-B23.
 */
import { deflateRawSync } from 'node:zlib';

// ---------------------------------------------------------------------------
// A tabela
// ---------------------------------------------------------------------------

/** Valor de uma célula. `null` é célula vazia, e sai vazia nos dois formatos. */
export type Celula =
  | { tipo: 'texto'; valor: string | null }
  | { tipo: 'numero'; valor: number | null }
  /** Centavos inteiros. Viram reais com duas casas só na saída. */
  | { tipo: 'dinheiro'; valor: number | null }
  /** `AAAA-MM-DD` ou `AAAA-MM`. Sai como texto, para não depender de locale. */
  | { tipo: 'data'; valor: string | null };

export const texto = (valor: string | null | undefined): Celula => ({
  tipo: 'texto',
  valor: valor ?? null,
});
export const numero = (valor: number | null | undefined): Celula => ({
  tipo: 'numero',
  valor: valor ?? null,
});
export const dinheiro = (valor: number | null | undefined): Celula => ({
  tipo: 'dinheiro',
  valor: valor ?? null,
});
export const data = (valor: string | null | undefined): Celula => ({
  tipo: 'data',
  valor: valor ?? null,
});

export type Tabela = {
  /** Nome da aba no XLSX e título da primeira linha de contexto no CSV. */
  nome: string;
  /**
   * Linhas de contexto que vêm antes do cabeçalho: o recorte aplicado, o dia
   * de referência, o aviso de projeção. Sem elas, uma planilha exportada
   * circula por e-mail sem dizer de que recorte ela é.
   */
  notas: string[];
  colunas: string[];
  linhas: Celula[][];
};

/** Erro de montagem: linha com número de células diferente do cabeçalho. */
export class TabelaInconsistenteError extends Error {
  constructor(indice: number, celulas: number, colunas: number) {
    super(
      `A linha ${indice + 1} tem ${celulas} células e o cabeçalho tem ${colunas} colunas. ` +
        'Planilha com linha torta é pior do que planilha ausente.',
    );
    this.name = 'TabelaInconsistenteError';
  }
}

export function validarTabela(tabela: Tabela): void {
  if (tabela.colunas.length === 0) throw new Error('Tabela sem colunas.');
  tabela.linhas.forEach((linha, i) => {
    if (linha.length !== tabela.colunas.length) {
      throw new TabelaInconsistenteError(i, linha.length, tabela.colunas.length);
    }
  });
}

// ---------------------------------------------------------------------------
// Formatação de valor
// ---------------------------------------------------------------------------

/**
 * Centavos em reais com duas casas e **ponto** decimal, para o XLSX, onde o
 * valor é número e quem formata é o Excel.
 */
export function reaisComPonto(centavos: number): string {
  const negativo = centavos < 0;
  const absoluto = Math.abs(Math.trunc(centavos));
  const inteiros = Math.trunc(absoluto / 100);
  const resto = absoluto % 100;
  return `${negativo ? '-' : ''}${inteiros}.${String(resto).padStart(2, '0')}`;
}

/** O mesmo com **vírgula**, para o CSV lido por Excel em português. */
export function reaisComVirgula(centavos: number): string {
  return reaisComPonto(centavos).replace('.', ',');
}

// ---------------------------------------------------------------------------
// CSV
// ---------------------------------------------------------------------------

/**
 * Separador. Ponto e vírgula, não vírgula: no Excel em português a vírgula é
 * separador decimal, e um CSV com vírgula nos dois papéis abre com tudo numa
 * coluna só. A tela diz qual é, e o cabeçalho do arquivo também.
 */
export const SEPARADOR_CSV = ';';

/** Fim de linha. CRLF é o que a RFC 4180 pede e o que o Excel espera. */
export const FIM_DE_LINHA_CSV = '\r\n';

/**
 * Marca de ordem de byte. O Excel abre CSV sem BOM em Latin-1 e estraga todo
 * acento; com BOM ele reconhece UTF-8.
 */
export const BOM = '\uFEFF';

const INICIO_DE_FORMULA = /^[=+\-@\t\r]/;

/**
 * Neutraliza célula de texto que a planilha interpretaria como fórmula.
 *
 * O apóstrofo à frente é o que o Excel e o LibreOffice entendem como "isto é
 * texto"; ele não aparece na célula. `=HYPERLINK(...)` entra numa razão social
 * sem o menor esforço, e um deles basta para a planilha exportada chamar de
 * volta uma máquina de fora.
 */
export function neutralizarFormula(valor: string): string {
  return INICIO_DE_FORMULA.test(valor) ? `'${valor}` : valor;
}

function celulaCsv(celula: Celula): string {
  if (celula.valor === null) return '';
  switch (celula.tipo) {
    case 'numero':
      return String(celula.valor);
    case 'dinheiro':
      return reaisComVirgula(celula.valor);
    case 'data':
      return celula.valor;
    case 'texto':
      return neutralizarFormula(celula.valor);
  }
}

/** Cita o campo quando ele carrega separador, aspas ou quebra de linha. */
function citar(campo: string): string {
  if (!/[";\r\n\t]/.test(campo)) return campo;
  return `"${campo.replace(/"/g, '""')}"`;
}

/** Linha de nota: uma célula só, citada, para não quebrar a grade. */
function linhaDeNota(nota: string): string {
  return citar(neutralizarFormula(nota));
}

export function gerarCsv(tabela: Tabela): Buffer {
  validarTabela(tabela);
  const partes: string[] = [linhaDeNota(tabela.nome)];
  for (const nota of tabela.notas) partes.push(linhaDeNota(nota));
  // Linha em branco entre o contexto e a grade: é o que faz o Excel reconhecer
  // o cabeçalho como cabeçalho ao filtrar.
  partes.push('');
  partes.push(tabela.colunas.map((c) => citar(neutralizarFormula(c))).join(SEPARADOR_CSV));
  for (const linha of tabela.linhas) {
    partes.push(linha.map((c) => citar(celulaCsv(c))).join(SEPARADOR_CSV));
  }
  return Buffer.from(BOM + partes.join(FIM_DE_LINHA_CSV) + FIM_DE_LINHA_CSV, 'utf8');
}

export const TIPO_MIME_CSV = 'text/csv; charset=utf-8';

// ---------------------------------------------------------------------------
// XLSX
// ---------------------------------------------------------------------------

export const TIPO_MIME_XLSX =
  'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';

function escaparXml(valor: string): string {
  return (
    valor
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      // Caractere de controle é ilegal em XML 1.0 e derruba o Excel na abertura.
      .replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/g, '')
  );
}

/** `0 → A`, `25 → Z`, `26 → AA`. */
export function letraDaColuna(indice: number): string {
  let n = indice + 1;
  let letra = '';
  while (n > 0) {
    const resto = (n - 1) % 26;
    letra = String.fromCharCode(65 + resto) + letra;
    n = Math.trunc((n - 1) / 26);
  }
  return letra;
}

/**
 * Nome de aba válido: até 31 caracteres, sem `: \ / ? * [ ]`, não vazio. O
 * Excel recusa o arquivo inteiro quando o nome quebra a regra.
 */
export function nomeDeAba(nome: string): string {
  const limpo = nome
    .replace(/[:\\/?*[\]]/g, ' ')
    .trim()
    .slice(0, 31);
  return limpo || 'Planilha';
}

function celulaXml(celula: Celula, ref: string): string {
  if (celula.valor === null) return '';
  if (celula.tipo === 'numero') {
    return `<c r="${ref}"><v>${celula.valor}</v></c>`;
  }
  if (celula.tipo === 'dinheiro') {
    return `<c r="${ref}"><v>${reaisComPonto(celula.valor)}</v></c>`;
  }
  // Texto e data saem como `inlineStr`. Célula de string não é avaliada: não há
  // caminho por onde `=...` vire fórmula, e por isso o guarda do apóstrofo não
  // se repete aqui — ele existiria só para sujar o dado.
  return `<c r="${ref}" t="inlineStr"><is><t xml:space="preserve">${escaparXml(
    celula.valor,
  )}</t></is></c>`;
}

function folha(tabela: Tabela): string {
  const linhas: string[] = [];
  let numeroDaLinha = 1;

  const linhaDeTexto = (valores: string[]): string => {
    const celulas = valores
      .map((valor, i) =>
        celulaXml({ tipo: 'texto', valor }, `${letraDaColuna(i)}${numeroDaLinha}`),
      )
      .join('');
    const xml = `<row r="${numeroDaLinha}">${celulas}</row>`;
    numeroDaLinha += 1;
    return xml;
  };

  linhas.push(linhaDeTexto([tabela.nome]));
  for (const nota of tabela.notas) linhas.push(linhaDeTexto([nota]));
  linhas.push(`<row r="${numeroDaLinha}"/>`);
  numeroDaLinha += 1;
  const linhaDoCabecalho = numeroDaLinha;
  linhas.push(linhaDeTexto(tabela.colunas));

  for (const linha of tabela.linhas) {
    const celulas = linha
      .map((celula, i) => celulaXml(celula, `${letraDaColuna(i)}${numeroDaLinha}`))
      .join('');
    linhas.push(`<row r="${numeroDaLinha}">${celulas}</row>`);
    numeroDaLinha += 1;
  }

  const ultimaColuna = letraDaColuna(tabela.colunas.length - 1);
  const ultimaLinha = numeroDaLinha - 1;
  // Cabeçalho congelado só quando há dado embaixo dele para rolar.
  const painel =
    tabela.linhas.length > 0
      ? `<sheetViews><sheetView workbookViewId="0"><pane ySplit="${linhaDoCabecalho}" topLeftCell="A${
          linhaDoCabecalho + 1
        }" activePane="bottomLeft" state="frozen"/></sheetView></sheetViews>`
      : '';

  return `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">${painel}<sheetData>${linhas.join(
    '',
  )}</sheetData><autoFilter ref="A${linhaDoCabecalho}:${ultimaColuna}${ultimaLinha}"/></worksheet>`;
}

const CONTENT_TYPES = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/><Override PartName="/xl/worksheets/sheet1.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/></Types>`;

const RELS = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/></Relationships>`;

const RELS_WORKBOOK = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet1.xml"/></Relationships>`;

function workbook(nome: string): string {
  return `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><sheets><sheet name="${escaparXml(
    nomeDeAba(nome),
  )}" sheetId="1" r:id="rId1"/></sheets></workbook>`;
}

/** Os cinco nomes de parte do pacote, na ordem em que entram no ZIP. */
export const PARTES_XLSX = [
  '[Content_Types].xml',
  '_rels/.rels',
  'xl/workbook.xml',
  'xl/_rels/workbook.xml.rels',
  'xl/worksheets/sheet1.xml',
] as const;

export function gerarXlsx(tabela: Tabela): Buffer {
  validarTabela(tabela);
  return zipar([
    { nome: PARTES_XLSX[0], conteudo: Buffer.from(CONTENT_TYPES, 'utf8') },
    { nome: PARTES_XLSX[1], conteudo: Buffer.from(RELS, 'utf8') },
    { nome: PARTES_XLSX[2], conteudo: Buffer.from(workbook(tabela.nome), 'utf8') },
    { nome: PARTES_XLSX[3], conteudo: Buffer.from(RELS_WORKBOOK, 'utf8') },
    { nome: PARTES_XLSX[4], conteudo: Buffer.from(folha(tabela), 'utf8') },
  ]);
}

// ---------------------------------------------------------------------------
// ZIP
// ---------------------------------------------------------------------------

const TABELA_CRC = (() => {
  const tabela = new Uint32Array(256);
  for (let i = 0; i < 256; i += 1) {
    let c = i;
    for (let k = 0; k < 8; k += 1) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    tabela[i] = c >>> 0;
  }
  return tabela;
})();

export function crc32(dados: Buffer): number {
  let c = 0xffffffff;
  for (let i = 0; i < dados.length; i += 1) {
    const byte = dados[i] ?? 0;
    c = (TABELA_CRC[(c ^ byte) & 0xff] ?? 0) ^ (c >>> 8);
  }
  return (c ^ 0xffffffff) >>> 0;
}

type Entrada = { nome: string; conteudo: Buffer };

/**
 * ZIP sem data e sem atributo de sistema: o mesmo conteúdo produz sempre os
 * mesmos bytes. É o que torna o arquivo conferível por teste — e a data de
 * modificação de um arquivo gerado não informa nada que o nome dele já não
 * diga.
 */
function zipar(entradas: Entrada[]): Buffer {
  const locais: Buffer[] = [];
  const centrais: Buffer[] = [];
  let deslocamento = 0;

  for (const entrada of entradas) {
    const nome = Buffer.from(entrada.nome, 'utf8');
    const comprimido = deflateRawSync(entrada.conteudo, { level: 9 });
    const crc = crc32(entrada.conteudo);

    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50, 0);
    local.writeUInt16LE(20, 4); // versão necessária
    local.writeUInt16LE(0x0800, 6); // nome em UTF-8
    local.writeUInt16LE(8, 8); // deflate
    local.writeUInt16LE(0, 10); // hora
    local.writeUInt16LE(0x0021, 12); // data: 1980-01-01, fixa
    local.writeUInt32LE(crc, 14);
    local.writeUInt32LE(comprimido.length, 18);
    local.writeUInt32LE(entrada.conteudo.length, 22);
    local.writeUInt16LE(nome.length, 26);
    local.writeUInt16LE(0, 28);
    locais.push(local, nome, comprimido);

    const central = Buffer.alloc(46);
    central.writeUInt32LE(0x02014b50, 0);
    central.writeUInt16LE(20, 4); // versão de quem escreveu
    central.writeUInt16LE(20, 6);
    central.writeUInt16LE(0x0800, 8);
    central.writeUInt16LE(8, 10);
    central.writeUInt16LE(0, 12);
    central.writeUInt16LE(0x0021, 14);
    central.writeUInt32LE(crc, 16);
    central.writeUInt32LE(comprimido.length, 20);
    central.writeUInt32LE(entrada.conteudo.length, 24);
    central.writeUInt16LE(nome.length, 28);
    central.writeUInt16LE(0, 30); // extra
    central.writeUInt16LE(0, 32); // comentário
    central.writeUInt16LE(0, 34); // disco
    central.writeUInt16LE(0, 36); // atributo interno
    central.writeUInt32LE(0, 38); // atributo externo
    central.writeUInt32LE(deslocamento, 42);
    centrais.push(central, nome);

    deslocamento += local.length + nome.length + comprimido.length;
  }

  const diretorio = Buffer.concat(centrais);
  const fim = Buffer.alloc(22);
  fim.writeUInt32LE(0x06054b50, 0);
  fim.writeUInt16LE(0, 4);
  fim.writeUInt16LE(0, 6);
  fim.writeUInt16LE(entradas.length, 8);
  fim.writeUInt16LE(entradas.length, 10);
  fim.writeUInt32LE(diretorio.length, 12);
  fim.writeUInt32LE(deslocamento, 16);
  fim.writeUInt16LE(0, 20);

  return Buffer.concat([...locais, diretorio, fim]);
}
