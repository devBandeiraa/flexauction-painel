/**
 * Leitura centralizada de variáveis de ambiente.
 *
 * Único lugar do código que toca `process.env`. Toda variável nova entra aqui
 * e no `.env.example` no mesmo commit. Nenhum valor padrão de segredo: em
 * produção, segredo ausente é erro de inicialização, nunca um valor embutido.
 */

export type Ambiente = 'development' | 'test' | 'production';

export function ambiente(): Ambiente {
  const valor = process.env.NODE_ENV;
  if (valor === 'production' || valor === 'test') return valor;
  return 'development';
}

export function emProducao(): boolean {
  return ambiente() === 'production';
}

/** Carrega o `.env` da raiz quando o processo não é o Next.js (scripts, testes). */
export function carregarEnvLocal(caminho = '.env'): void {
  try {
    process.loadEnvFile(caminho);
  } catch {
    // Ausência de `.env` é normal em CI e em teste: os padrões abaixo bastam.
  }
}

function texto(nome: string, padrao: string): string {
  const valor = process.env[nome];
  return valor === undefined || valor === '' ? padrao : valor;
}

function inteiro(nome: string, padrao: number): number {
  const valor = process.env[nome];
  if (valor === undefined || valor === '') return padrao;
  const n = Number.parseInt(valor, 10);
  if (!Number.isFinite(n)) {
    throw new Error(`Variável de ambiente ${nome} precisa ser um número inteiro.`);
  }
  return n;
}

function booleano(nome: string, padrao: boolean): boolean {
  const valor = process.env[nome];
  if (valor === undefined || valor === '') return padrao;
  return ['1', 'true', 'sim', 'on'].includes(valor.trim().toLowerCase());
}

/** Segredo obrigatório: em produção, ausência é falha de inicialização. */
export function segredoObrigatorio(nome: string): string {
  const valor = process.env[nome];
  if (valor !== undefined && valor !== '') return valor;
  if (emProducao()) {
    throw new Error(
      `Variável de ambiente ${nome} é obrigatória em produção. Defina-a antes de iniciar.`,
    );
  }
  // Fora de produção, um valor derivado e estável permite rodar sem configurar.
  return `dev-insecure-${nome}`;
}

export const config = {
  get appUrl() {
    return texto('APP_URL', 'http://localhost:3001');
  },
  get landingUrl() {
    return texto('NEXT_PUBLIC_LANDING_URL', 'http://localhost:3000');
  },
  get appSecret() {
    return segredoObrigatorio('APP_SECRET');
  },
  get arquivoBanco() {
    return ambiente() === 'test'
      ? texto('DATABASE_FILE_TEST', './var/flex-test.sqlite')
      : texto('DATABASE_FILE', './var/flex-dev.sqlite');
  },
  get arquivoBancoTeste() {
    return texto('DATABASE_FILE_TEST', './var/flex-test.sqlite');
  },
  get sessaoValidadeHoras() {
    return inteiro('SESSAO_VALIDADE_HORAS', 12);
  },
  get sessaoInatividadeMinutos() {
    return inteiro('SESSAO_INATIVIDADE_MINUTOS', 60);
  },
  get loginMaxTentativas() {
    return inteiro('LOGIN_MAX_TENTATIVAS', 5);
  },
  get loginBloqueioMinutos() {
    return inteiro('LOGIN_BLOQUEIO_MINUTOS', 15);
  },
  get resetSenhaValidadeMinutos() {
    return inteiro('RESET_SENHA_VALIDADE_MINUTOS', 30);
  },
  get resetSenhaMaxPorHora() {
    return inteiro('RESET_SENHA_MAX_POR_HORA', 3);
  },
  /**
   * Há proxy reverso confiável na frente? Só com isto ligado o cabeçalho
   * `x-forwarded-for` é lido; sem proxy na frente ele é forjável por qualquer
   * cliente, e o limite por IP viraria teatro.
   */
  get confiarProxy() {
    return booleano('CONFIAR_PROXY', false);
  },
  get logNivel() {
    return texto('LOG_NIVEL', 'info');
  },
  get emailAdaptador() {
    return texto('EMAIL_ADAPTADOR', 'dev');
  },
  get emailRemetente() {
    return texto('EMAIL_REMETENTE', 'nao-responda@exemplo.invalid');
  },
  get emailRemetenteNome() {
    return texto('EMAIL_REMETENTE_NOME', 'FlexAuction');
  },
};
