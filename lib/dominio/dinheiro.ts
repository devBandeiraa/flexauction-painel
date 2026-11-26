/**
 * Dinheiro entre a tela e o banco: centavos inteiros de um lado, reais escritos
 * à mão do outro.
 *
 * Módulo **sem nenhum import**, como `proposta.ts` e `estados-cliente.ts`: a
 * tela do construtor de proposta é `'use client'` e precisa das duas funções
 * para mostrar o subtotal da linha enquanto a pessoa digita. Um módulo que
 * alcançasse o banco ou `next/headers` quebraria o build do cliente — foi o
 * defeito D-111.
 *
 * ---------------------------------------------------------------------------
 * Por que o par existe
 * ---------------------------------------------------------------------------
 * O banco guarda `valor_unitario_centavos`, inteiro, e é a única forma em que
 * dinheiro pode ser somado sem erro de arredondamento. Quem digita, porém,
 * digita reais — "1.200,00", "1200", "1200,50", às vezes com "R$" colado. A
 * conversão mora aqui, num lugar só, e é testada com os dois sentidos.
 *
 * O campo da tela é `type="text"` com `inputMode="decimal"`, nunca
 * `type="number"` (D-158): o navegador sanitiza para string vazia tudo o que
 * ele mesmo não entende, e um valor recusado sumiria do campo sem que a pessoa
 * soubesse por quê.
 */

/** Centavos em um real. Existe como nome para que `* 100` não apareça solto. */
export const CENTAVOS_POR_REAL = 100;

/**
 * Centavos → "1.234,56", sem o símbolo da moeda.
 *
 * Sem símbolo porque o rótulo do campo já diz "R$": repetir o símbolo dentro
 * do valor que a pessoa vai editar faria ela apagá-lo junto na primeira
 * correção.
 *
 * O sinal fica **antes** do número ("-1.234,56"), que é como desconto é lido.
 */
export function centavosParaReais(centavos: number): string {
  if (!Number.isFinite(centavos)) return '0,00';
  const inteiro = Math.trunc(centavos);
  const negativo = inteiro < 0;
  const absoluto = Math.abs(inteiro);
  const reais = Math.trunc(absoluto / CENTAVOS_POR_REAL);
  const resto = absoluto % CENTAVOS_POR_REAL;
  const milhares = String(reais).replace(/\B(?=(\d{3})+(?!\d))/g, '.');
  return `${negativo ? '-' : ''}${milhares},${String(resto).padStart(2, '0')}`;
}

/**
 * Centavos → "R$ 1.234,56", e desconto → "-R$ 2.500,00".
 *
 * O sinal vem **antes do símbolo**, e não entre ele e o número: "R$ -2.500,00"
 * é lido como se o sinal pertencesse ao número, e numa coluna de valores
 * alinhada à direita ele desaparece entre o cifrão e o primeiro dígito. Medido
 * na tela do construtor, onde desconto e cobrança ficam na mesma lista.
 */
export function formatarReais(centavos: number): string {
  const texto = centavosParaReais(centavos);
  return texto.startsWith('-') ? `-R$ ${texto.slice(1)}` : `R$ ${texto}`;
}

/**
 * "1.234,56" → 123456 centavos. `null` para campo vazio, `'invalido'` para o
 * resto.
 *
 * Três resultados e não dois: campo vazio é "não informado", que em várias
 * entradas desta tela significa "não mexer neste campo" — tratá-lo como zero
 * gravaria item de valor zero, que a regra recusa, com uma mensagem que não
 * explicaria nada.
 *
 * ---------------------------------------------------------------------------
 * A regra do ponto sozinho
 * ---------------------------------------------------------------------------
 * Com vírgula e ponto juntos não há dúvida: ponto é milhar, vírgula é decimal.
 * Com **só ponto** há — "1.200" é mil e duzentos reais para quem escreve em
 * português e um real e vinte para quem vem do teclado numérico. O desempate é
 * pela forma: `\d{1,3}(\.\d{3})+` exato é agrupamento de milhar; qualquer outro
 * ponto é decimal. Então "1.200" é R$ 1.200,00 e "1.2" é R$ 1,20.
 *
 * Isto é escolha, e a tela a declara no texto de ajuda do campo em vez de
 * deixar a pessoa descobrir pelo total errado.
 *
 * Mais de duas casas decimais é recusado em vez de arredondado: "1,005" pode
 * ser erro de digitação tanto para 1,00 quanto para 10,05, e arredondar
 * escolheria por quem está montando uma proposta.
 */
export function reaisParaCentavos(texto: unknown): number | null | 'invalido' {
  if (typeof texto !== 'string') return texto === null || texto === undefined ? null : 'invalido';

  // ` ` e ` ` entram por cópia e cola de planilha e de PDF, e são
  // invisíveis: sem tirá-los, um valor correto é recusado e a pessoa relê o
  // mesmo texto no campo sem achar o defeito.
  const limpo = texto.replace(/[\s  ]/g, '').replace(/^R\$/i, '');
  if (limpo === '') return null;

  const sinal = limpo.startsWith('-') ? -1 : 1;
  const semSinal = limpo.replace(/^[-+]/, '');
  if (semSinal === '') return 'invalido';
  if (!/^[\d.,]+$/.test(semSinal)) return 'invalido';

  let inteiros: string;
  let decimais: string;

  const virgulas = semSinal.split(',').length - 1;
  if (virgulas > 1) return 'invalido';

  if (virgulas === 1) {
    const partesVirgula = semSinal.split(',');
    const antes = partesVirgula[0] ?? '';
    const depois = partesVirgula[1] ?? '';
    // Ponto só pode ser milhar quando a vírgula já é o decimal, e milhar só
    // existe antes dela: "1,2.3" não é número nenhum.
    if (depois.includes('.')) return 'invalido';
    if (antes.includes('.') && !/^\d{1,3}(\.\d{3})+$/.test(antes)) return 'invalido';
    inteiros = antes.replace(/\./g, '');
    decimais = depois;
  } else if (semSinal.includes('.')) {
    if (/^\d{1,3}(\.\d{3})+$/.test(semSinal)) {
      inteiros = semSinal.replace(/\./g, '');
      decimais = '';
    } else {
      const partes = semSinal.split('.');
      if (partes.length !== 2) return 'invalido';
      inteiros = partes[0] ?? '';
      decimais = partes[1] ?? '';
    }
  } else {
    inteiros = semSinal;
    decimais = '';
  }

  if (inteiros === '' && decimais === '') return 'invalido';
  if (decimais.length > 2) return 'invalido';
  if (inteiros !== '' && !/^\d+$/.test(inteiros)) return 'invalido';
  if (decimais !== '' && !/^\d+$/.test(decimais)) return 'invalido';

  const reais = inteiros === '' ? 0 : Number(inteiros);
  const centavos = decimais === '' ? 0 : Number(decimais.padEnd(2, '0'));

  const bruto = sinal * (reais * CENTAVOS_POR_REAL + centavos);
  // `Number.isSafeInteger` e não `isFinite`: acima de 2^53 a multiplicação já
  // perdeu dígitos, e o número que chegaria ao banco não seria o digitado.
  if (!Number.isSafeInteger(bruto)) return 'invalido';
  // "-0,00" produz `-0`, que passa por inteiro seguro e se compara igual a
  // zero mas serializa como "-0" no JSON da trilha. Zero é zero.
  return bruto === 0 ? 0 : bruto;
}
