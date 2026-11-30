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

/**
 * Lista de inteiros não negativos separados por vírgula, do maior para o menor
 * e sem repetição. Vazia quando a variável não existe: ausência significa
 * "ninguém definiu", e quem lê decide o que fazer com isso — nunca um padrão
 * embutido. Valor torto é erro de inicialização, não silêncio: uma lista de
 * prazos de cobrança lida pela metade avisaria o cliente no dia errado.
 */
function listaDeInteiros(nome: string, padrao: readonly number[] = []): number[] {
  const valor = process.env[nome];
  if (valor === undefined || valor.trim() === '') return [...padrao].sort((a, b) => b - a);
  const numeros = valor
    .split(',')
    .map((parte) => parte.trim())
    .filter((parte) => parte !== '')
    .map((parte) => {
      const n = Number.parseInt(parte, 10);
      if (!Number.isFinite(n) || n < 0 || String(n) !== parte) {
        throw new Error(
          `Variável de ambiente ${nome} aceita só inteiros não negativos separados por vírgula.`,
        );
      }
      return n;
    });
  return [...new Set(numeros)].sort((a, b) => b - a);
}


/**
 * Endereço local? Decide se o atalho do segredo de desenvolvimento pode valer.
 * Qualquer outro host significa que a aplicação está servindo gente de fora.
 */
export function servindoLocalmente(): boolean {
  try {
    const host = new URL(texto('APP_URL', 'http://localhost:3001')).hostname;
    return host === 'localhost' || host === '127.0.0.1' || host === '::1';
  } catch {
    return false;
  }
}

/**
 * Fora do desenvolvimento local?
 *
 * Mesmo critério de `segredoObrigatorio`, e pela mesma razão: `NODE_ENV`
 * sozinho não distingue produção de desenvolvimento, porque ausente ou
 * desconhecido vira `development`. É produção, para efeito de trava, tudo que
 * seja `NODE_ENV=production` **ou** sirva num endereço que não é localhost.
 */
export function foraDeDesenvolvimentoLocal(): boolean {
  return emProducao() || !servindoLocalmente();
}

/**
 * Segredo obrigatório.
 *
 * O atalho de desenvolvimento **não** depende só de `NODE_ENV`. Depender dele
 * era o buraco: um contêiner com `NODE_ENV=staging`, ou um servidor próprio que
 * não define a variável, subiria com `dev-insecure-APP_SECRET` — uma chave que
 * qualquer pessoa deriva deste repositório, com a qual se forja token de CSRF
 * válido e se decifra todo segredo de segundo fator guardado no banco.
 *
 * Então o atalho exige as duas condições: fora de produção **e** servindo em
 * localhost. Qualquer outro endereço obriga o segredo de verdade.
 */
export function segredoObrigatorio(nome: string): string {
  const valor = process.env[nome];
  if (valor !== undefined && valor !== '') return valor;
  if (foraDeDesenvolvimentoLocal()) {
    throw new Error(
      `Variável de ambiente ${nome} é obrigatória fora de desenvolvimento local. ` +
        'Defina-a antes de iniciar (ver .env.example).',
    );
  }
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
   * Validade do convite de colaborador, em horas (seção 5.3). Três dias: o
   * convite chega no e-mail de trabalho de alguém que pode estar de folga, e
   * prazo de minutos — como no reset de senha — faria a empresa reenviar
   * convite a cada tentativa.
   */
  get conviteValidadeHoras() {
    return inteiro('CONVITE_VALIDADE_HORAS', 72);
  },
  /** Quantos convites uma empresa envia por dia. Limite contra enxurrada. */
  get conviteMaxPorDia() {
    return inteiro('CONVITE_MAX_POR_DIA', 20);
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
  get cadastroEmpresaAdaptador() {
    return texto('CADASTRO_EMPRESA_ADAPTADOR', 'dev');
  },
  get armazenamentoAdaptador() {
    return texto('ARMAZENAMENTO_ADAPTADOR', 'local');
  },
  /** Raiz do armazenamento local. Fora de `public/`, sempre. */
  get armazenamentoRaiz() {
    return texto('ARMAZENAMENTO_LOCAL_RAIZ', './var/documentos');
  },
  /**
   * Validade do link assinado de documento, em segundos. Curta: o link serve à
   * aba que está abrindo o arquivo agora. O teto de 3600 é cobrado em
   * `emitirLink`.
   */
  get documentoLinkValidadeSegundos() {
    return inteiro('DOCUMENTO_LINK_VALIDADE_SEGUNDOS', 120);
  },
  /** Teto de tamanho de upload, em bytes (seção 4.4: "configurável"). */
  get documentoTamanhoMaximoBytes() {
    return inteiro('DOCUMENTO_TAMANHO_MAXIMO_BYTES', 15728640);
  },
  get antivirusAdaptador() {
    return texto('ANTIVIRUS_ADAPTADOR', 'dev');
  },
  get assinaturaEletronicaAdaptador() {
    return texto('ASSINATURA_ELETRONICA_ADAPTADOR', 'dev');
  },
  /**
   * A formalização passa por provedor de assinatura? Nasce desligada: sem
   * fornecedor contratado, ligar a porta só produziria envelope que ninguém
   * assina. O caminho de hoje é o aceite em tela, com evidência (seção 5.4).
   */
  get assinaturaEletronicaAtiva() {
    return booleano('ASSINATURA_ELETRONICA_ATIVA', false);
  },
  /**
   * Nível de formalização declarado, e o que a tela pode afirmar ao cliente:
   * `ACEITE_ELETRONICO`, `ASSINATURA_AVANCADA` ou `ASSINATURA_QUALIFICADA`.
   * Subir desse padrão é decisão humana, com fornecedor contratado.
   */
  get assinaturaEletronicaNivel() {
    return texto('ASSINATURA_ELETRONICA_NIVEL', 'ACEITE_ELETRONICO');
  },
  get pagamentoAdaptador() {
    return texto('PAGAMENTO_ADAPTADOR', 'dev');
  },
  /**
   * A cobrança passa pelo gateway? Nasce desligada: nenhum fornecedor foi
   * escolhido (seção 9 diz, por escrito, que a escolha ainda precisa ser
   * definida), e ligar sem conta aprovada só produziria erro na hora de cobrar.
   * Quem lê isto é `pagamentoAtivo()`, que também exige adaptador real.
   */
  get pagamentoAtiva() {
    return booleano('PAGAMENTO_ATIVA', false);
  },
  /** Moeda das cobranças. Uma só hoje; existe para o código não presumir. */
  get pagamentoMoeda() {
    return texto('PAGAMENTO_MOEDA', 'BRL');
  },
  /**
   * Segredo que valida a assinatura do webhook do gateway (tarefa 5.6).
   *
   * Sem padrão, nem o de desenvolvimento: este segredo é **compartilhado com o
   * fornecedor**, e inventar um valor aqui não produziria assinatura que
   * confere com a de ninguém — produziria uma rota que aceita evento de
   * dinheiro validado contra uma chave deste repositório. Vazio significa "não
   * sei conferir", e a rota recusa todo evento nesse estado.
   */
  get pagamentoWebhookSegredo() {
    return texto('PAGAMENTO_WEBHOOK_SEGREDO', '');
  },
  /**
   * Dias **antes** do vencimento em que o aviso de fatura sai, do mais longe
   * para o mais perto. Nasce **vazia**: quantos dias de antecedência a Flex
   * avisa é decisão comercial (seção 15 lista a política de cobrança entre as
   * definições humanas pendentes), e inventar um número aqui faria a
   * plataforma escrever ao cliente num prazo que ninguém combinou. Vazia, a
   * rotina não manda aviso de calendário — o de falha de cobrança é evento e
   * sai sempre.
   */
  get cobrancaAlertaDiasAntes() {
    return listaDeInteiros('COBRANCA_ALERTA_DIAS_ANTES');
  },
  /** Dias **depois** do vencimento em que o aviso de atraso sai. Mesma regra. */
  get cobrancaAlertaDiasDepois() {
    return listaDeInteiros('COBRANCA_ALERTA_DIAS_DEPOIS');
  },
  /** Avisa no próprio dia do vencimento? Também desligado por padrão. */
  get cobrancaAlertaNoVencimento() {
    return booleano('COBRANCA_ALERTA_NO_VENCIMENTO', false);
  },
  /**
   * Automações de eficiência (seção 6.10; tarefa 7.10).
   *
   * Aqui os padrões **não** são vazios, ao contrário dos de cobrança acima, e a
   * diferença é de quem o aviso fala. Aviso de cobrança diz ao cliente quando a
   * Flex cobra, e inventar o prazo seria a plataforma combinando prazo
   * comercial no lugar de gente. Lembrete de vencimento de contrato, de
   * documento a vencer e de aceite parado não combina nada: conta um fato que
   * já está no banco, e o único efeito de nascer vazio seria a automação
   * existir sem nunca avisar ninguém.
   *
   * Lista vazia na variável continua desligando a automação, para quem quiser.
   */
  get automacaoContratoDiasAntes() {
    return listaDeInteiros('AUTOMACAO_CONTRATO_DIAS_ANTES', [60, 30, 7]);
  },
  /** Dias de versão entregue e sem aceite que já contam como parada. */
  get automacaoAceiteDiasParado() {
    return listaDeInteiros('AUTOMACAO_ACEITE_DIAS_PARADO', [5, 15]);
  },
  /**
   * Dias antes do fim da validade de um documento aprovado. Vazia desliga só o
   * aviso de "a vencer"; o de "vencido" não tem marco e continua saindo.
   */
  get automacaoDocumentoDiasAntes() {
    return listaDeInteiros('AUTOMACAO_DOCUMENTO_DIAS_ANTES', [30, 7]);
  },
  get whatsappAdaptador() {
    return texto('WHATSAPP_ADAPTADOR', 'dev');
  },
  /**
   * O canal de WhatsApp está ligado? A seção 4.6 trata o aviso por WhatsApp
   * como "se configurado", e o padrão é desligado: sem fornecedor contratado,
   * ligar o canal só produziria erro na hora do envio.
   */
  get whatsappAtivo() {
    return booleano('WHATSAPP_ATIVO', false);
  },
  get monitoramentoAdaptador() {
    return texto('MONITORAMENTO_ADAPTADOR', 'dev');
  },
  /**
   * A coleta de telemetria está ligada? Nasce desligada: nenhum monitoramento
   * foi contratado, e a seção 5.6 só autoriza mostrar consumo "quando houver
   * telemetria confiável". Com o adaptador `dev` a coleta, mesmo ligada, grava
   * amostra marcada como simulada, que a Central não exibe (tarefa 6.5).
   */
  get monitoramentoAtivo() {
    return booleano('MONITORAMENTO_ATIVO', false);
  },
  /**
   * Adaptador do provedor cloud. Hoje só `dev`, que registra a ordem de
   * mudança e **não provisiona nada** — nenhum provedor foi contratado, e a
   * automação depende do modelo de contratação (seção 9, tarefa 6.9).
   */
  get cloudAdaptador() {
    return texto('CLOUD_ADAPTADOR', 'dev');
  },
  get fiscalAdaptador() {
    return texto('FISCAL_ADAPTADOR', 'dev');
  },
  /**
   * A emissão fiscal está ligada? Nasce desligada: nenhum emissor foi
   * contratado, e emitir nota depende de certificado digital, código de
   * serviço homologado no município e regime tributário conferido — tudo
   * decisão humana (tarefa 5.13).
   */
  get fiscalAtiva() {
    return booleano('FISCAL_ATIVA', false);
  },
};
