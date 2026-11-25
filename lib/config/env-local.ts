/**
 * Carga do `.env` para processos que **não** são o Next.js: os scripts de
 * `scripts/` e os testes.
 *
 * Mora fora de `lib/config/ambiente.ts` por um motivo prático: `ambiente.ts` é
 * importado, por uma cadeia curta, pelo `middleware.ts`, que roda no runtime de
 * borda. Lá `process.loadEnvFile` não existe, e a simples *menção* à API faz o
 * empacotador avisar a cada build. Separado, o aviso some e a fronteira fica
 * explícita: isto aqui é código de processo Node, e só.
 */
export function carregarEnvLocal(caminho = '.env'): void {
  try {
    process.loadEnvFile(caminho);
  } catch {
    // Ausência de `.env` é normal em CI e em teste: os padrões de
    // `lib/config/ambiente.ts` bastam.
  }
}
