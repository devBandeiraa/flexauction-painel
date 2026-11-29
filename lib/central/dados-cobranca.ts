/**
 * Dados de cobrança e contato financeiro da empresa, na Central (seção 5.5,
 * último marcador: "permitir atualização dos dados de cobrança e contato
 * financeiro"; tarefa 5.9).
 *
 * ---------------------------------------------------------------------------
 * O que esta tela mantém, e o que ela não toca
 * ---------------------------------------------------------------------------
 * Mantém `dados_cobranca` (migração 102): para onde a fatura e o aviso vão,
 * para quem a nota é emitida, e qual dos contatos da empresa responde pela
 * cobrança. Não toca em nada de **cartão** — meio de pagamento é
 * `lib/financeiro/cartoes.ts`, e nenhum dado de cartão entra aqui — nem no
 * **cadastro** da empresa: `organizations.cnpj` continua sendo quem a empresa
 * é, e alterá-lo passa por conferência da Flex (`solicitacoes_cadastrais`).
 * O CNPJ daqui é para quem a nota sai, que é outra pergunta.
 *
 * ---------------------------------------------------------------------------
 * Guarda e recorte
 * ---------------------------------------------------------------------------
 * Toda função exportada confere por conta própria (D-250, D-252), nunca
 * emprestando a guarda de quem chama: escopo `CLIENTE`, mais `financeiro.ler`
 * para ler e `pagamento.gerenciar` para gravar — a mesma chave que pagar
 * fatura e trocar cartão já exigem, e que hoje só o papel
 * `CLIENTE_FINANCEIRO` tem. É o que faz a frase da tela ("a alteração é do
 * responsável financeiro") ser verdade cobrada pelo servidor, e não promessa.
 *
 * Endereço, CNPJ de faturamento e os dados do contato são **dado pessoal e de
 * faturamento**: não saem de função sem essa guarda, e nenhuma leitura daqui
 * usa `SELECT *`. O recorte por empresa é do repositório, e a organização vem
 * da sessão — nunca da requisição.
 */
import { exigirEscopo, exigirPermissao, pode } from '../auth/rbac.ts';
import type { ChavePermissao } from '../auth/permissoes.ts';
import { registrarAlteracao, type Ator, type Origem } from '../auditoria.ts';
import type { Banco, Parametro } from '../db/driver.ts';
import { repositorio } from '../db/repositorio.ts';
import { novoId } from '../dominio/id.ts';
import {
  analisarCnpj,
  apenasDigitos,
  cepValido,
  formatarCep,
  formatarCnpj,
  formatarTelefone,
  normalizarTelefone,
  telefoneValido,
  ufValida,
  UFS,
} from '../dominio/documentos-br.ts';
import { eEnderecoPlausivel } from '../integracoes/email/porta.ts';
import { pareceNumeroDeCartao } from '../integracoes/pagamento/index.ts';
import { orgIdObrigatorio, type Contexto } from '../tenant/contexto.ts';
import type { TipoContatoCentral } from './contatos-tipos.ts';
import {
  LIMITE_COBRANCA,
  ROTULO_COBRANCA,
  type CampoDaCobranca,
} from './dados-cobranca-tipos.ts';

export {
  CAMPO_COBRANCA,
  ESTADO_COBRANCA_INICIAL,
  LIMITE_COBRANCA,
  ROTULO_COBRANCA,
  type CampoDaCobranca,
  type EstadoCobranca,
} from './dados-cobranca-tipos.ts';

export { UFS };

/** A rota da página. A navegação, o resumo da conta e os testes leem daqui. */
export const ROTA_COBRANCA_CENTRAL = '/central/cobranca';

/** Ler é `financeiro.ler`: quem vê fatura vê para onde ela é enviada. */
export const PERMISSAO_LER_COBRANCA: ChavePermissao = 'financeiro.ler';

/**
 * Gravar é `pagamento.gerenciar` (D-B31).
 *
 * A mesma chave de pagar fatura e trocar cartão, e não `cadastro.editar`:
 * mudar para onde o dinheiro é cobrado é ato financeiro, não administrativo.
 * Hoje só `CLIENTE_FINANCEIRO` a tem — nem o administrador da empresa grava
 * aqui, e a tela diz isso em vez de esconder o bloco.
 */
export const PERMISSAO_GRAVAR_COBRANCA: ChavePermissao = 'pagamento.gerenciar';

export const ACAO_COBRANCA = 'central.cobranca.salva' as const;

const ENTIDADE = 'dados_cobranca';
const TABELA_CONTATOS = 'organization_contatos';

/** O papel do contato que responde pela cobrança, do vocabulário de 5.2. */
const TIPO_FINANCEIRO: TipoContatoCentral = 'FINANCEIRO';

/** Coluna de cada campo, na ordem em que a tela os mostra. */
const CAMPOS: readonly { campo: CampoDaCobranca; coluna: string }[] = [
  { campo: 'email', coluna: 'email_cobranca' },
  { campo: 'telefone', coluna: 'telefone_cobranca' },
  { campo: 'cep', coluna: 'cep' },
  { campo: 'logradouro', coluna: 'logradouro' },
  { campo: 'numero', coluna: 'numero' },
  { campo: 'complemento', coluna: 'complemento' },
  { campo: 'bairro', coluna: 'bairro' },
  { campo: 'cidade', coluna: 'cidade' },
  { campo: 'uf', coluna: 'uf' },
  { campo: 'razaoSocial', coluna: 'razao_social_faturamento' },
  { campo: 'cnpj', coluna: 'cnpj_faturamento' },
  { campo: 'observacao', coluna: 'observacao_nota' },
  { campo: 'contato', coluna: 'contato_financeiro_id' },
];

const COLUNAS = CAMPOS.map((c) => c.coluna);

const CAMPO_POR_COLUNA: Record<string, CampoDaCobranca> = Object.fromEntries(
  CAMPOS.map((c) => [c.coluna, c.campo]),
);

type LinhaCobranca = {
  id: string;
  email_cobranca: string | null;
  telefone_cobranca: string | null;
  cep: string | null;
  logradouro: string | null;
  numero: string | null;
  complemento: string | null;
  bairro: string | null;
  cidade: string | null;
  uf: string | null;
  razao_social_faturamento: string | null;
  cnpj_faturamento: string | null;
  observacao_nota: string | null;
  contato_financeiro_id: string | null;
};

// ---------------------------------------------------------------------------
// Validação
// ---------------------------------------------------------------------------

export type EntradaCobranca = Record<CampoDaCobranca, string>;

export type ErrosCobranca = Partial<Record<CampoDaCobranca, string>>;

function limpar(valor: unknown): string {
  return typeof valor === 'string' ? valor.trim().replace(/\s+/g, ' ') : '';
}

/** Texto de parágrafo: mantém a quebra de linha, corta espaço de sobra. */
function limparTexto(valor: unknown): string {
  return typeof valor === 'string'
    ? valor
        .split('\n')
        .map((linha) => linha.trim().replace(/[ \t]+/g, ' '))
        .join('\n')
        .trim()
    : '';
}

function nuloSeVazio(valor: string): string | null {
  return valor === '' ? null : valor;
}

function cobrarLimite(
  erros: ErrosCobranca,
  campo: CampoDaCobranca,
  valor: string,
  limite: number,
): void {
  if (valor.length > limite) erros[campo] = `Use até ${limite} caracteres.`;
}

/**
 * Valida a entrada e devolve os valores prontos para gravar.
 *
 * Nenhum campo é obrigatório, e isso é regra, não esquecimento: empresa que não
 * informa nada é faturada pelo cadastro, que é o que a seção 5.5 pressupõe. O
 * que se cobra é **coerência** — CEP com oito dígitos, UF da lista, CNPJ com
 * dígito verificador, telefone com DDD —, mais duas coerências de conjunto:
 * endereço pela metade e razão social sem CNPJ (ou o contrário) produziriam
 * nota que ninguém consegue emitir, e é melhor dizer isso agora do que
 * descobrir no fechamento do mês.
 *
 * A validação roda **no servidor** sempre: `type="email"` e `maxLength` no
 * formulário são conveniência, e qualquer requisição montada à mão passa por
 * aqui.
 */
export function validarDadosDeCobranca(entrada: EntradaCobranca): {
  erros: ErrosCobranca;
  valores: Record<string, string | null>;
} {
  const erros: ErrosCobranca = {};

  const email = limpar(entrada.email).toLowerCase();
  if (email !== '') {
    cobrarLimite(erros, 'email', email, LIMITE_COBRANCA.email);
    if (!erros.email && !eEnderecoPlausivel(email)) {
      erros.email = 'Esse e-mail não parece válido.';
    }
  }

  const telefone = limpar(entrada.telefone);
  if (apenasDigitos(telefone) !== '' && !telefoneValido(telefone)) {
    erros.telefone = 'Confira o telefone: use DDD e número, como (41) 3333-4444.';
  }

  const cep = apenasDigitos(limpar(entrada.cep));
  if (cep !== '' && !cepValido(cep)) {
    erros.cep = 'Confira o CEP: são oito dígitos, como 80010-010.';
  }

  const logradouro = limpar(entrada.logradouro);
  cobrarLimite(erros, 'logradouro', logradouro, LIMITE_COBRANCA.logradouro);
  const numero = limpar(entrada.numero);
  cobrarLimite(erros, 'numero', numero, LIMITE_COBRANCA.numero);
  const complemento = limpar(entrada.complemento);
  cobrarLimite(erros, 'complemento', complemento, LIMITE_COBRANCA.complemento);
  const bairro = limpar(entrada.bairro);
  cobrarLimite(erros, 'bairro', bairro, LIMITE_COBRANCA.bairro);
  const cidade = limpar(entrada.cidade);
  cobrarLimite(erros, 'cidade', cidade, LIMITE_COBRANCA.cidade);

  const uf = limpar(entrada.uf).toUpperCase();
  if (uf !== '' && !ufValida(uf)) erros.uf = 'Escolha uma UF da lista.';

  const razaoSocial = limpar(entrada.razaoSocial);
  cobrarLimite(erros, 'razaoSocial', razaoSocial, LIMITE_COBRANCA.razaoSocial);

  const cnpjDigitos = apenasDigitos(limpar(entrada.cnpj));
  if (cnpjDigitos !== '') {
    const analise = analisarCnpj(cnpjDigitos);
    // A mensagem é a do próprio módulo de documentos: ela distingue tamanho,
    // dígitos repetidos e verificador, e reescrevê-la aqui faria a Central
    // recusar com um texto e o cadastro com outro, pelo mesmo motivo.
    if (!analise.ok) erros.cnpj = analise.mensagem;
  }

  const observacao = limparTexto(entrada.observacao);
  cobrarLimite(erros, 'observacao', observacao, LIMITE_COBRANCA.observacao);
  // O campo mais largo que o cliente digita no financeiro, e o mais parecido
  // com "um campinho para anotar o cartão" — contra o que o cabeçalho da
  // migração 102 adverte sem ter a trava (achado da revisão do portão da fase
  // 5). O valor vai cru para a trilha append-only; PAN aqui ficaria guardado
  // para sempre. A última trava é o gatilho da migração 103.
  if (!erros.observacao && pareceNumeroDeCartao(observacao)) {
    erros.observacao =
      'A observação tem uma sequência longa de dígitos, parecida com um número de cartão. ' +
      'Dado de cartão não se guarda aqui: o meio de pagamento fica em Pagamentos.';
  }

  // Endereço pela metade: logradouro sem cidade, ou cidade sem UF, não vira
  // endereço de nota. Pede-se o conjunto mínimo só de quem começou a informá-lo.
  // `complemento` entra na conta: sala e andar sozinhos também são começo de
  // endereço, e deixá-lo de fora abria a porta para gravar "Sala 8" e mais nada.
  const temEndereco = [cep, logradouro, numero, complemento, bairro, cidade, uf].some(
    (v) => v !== '',
  );
  if (temEndereco) {
    if (cep === '' && !erros.cep) erros.cep = 'Informe o CEP do endereço de cobrança.';
    if (logradouro === '') erros.logradouro = 'Informe o logradouro.';
    if (numero === '') erros.numero = 'Informe o número, ou "s/n".';
    if (cidade === '') erros.cidade = 'Informe a cidade.';
    if (uf === '' && !erros.uf) erros.uf = 'Escolha a UF.';
  }

  // Razão social e CNPJ de faturamento andam juntos: nota sai para um nome com
  // um CNPJ, e metade disso não é dado de faturamento, é dado solto.
  if (razaoSocial !== '' && cnpjDigitos === '' && !erros.cnpj) {
    erros.cnpj = 'Informe o CNPJ junto da razão social de faturamento.';
  }
  if (cnpjDigitos !== '' && razaoSocial === '' && !erros.razaoSocial) {
    erros.razaoSocial = 'Informe a razão social junto do CNPJ de faturamento.';
  }

  return {
    erros,
    valores: {
      email_cobranca: nuloSeVazio(email),
      telefone_cobranca:
        apenasDigitos(telefone) === '' ? null : normalizarTelefone(telefone),
      cep: nuloSeVazio(cep),
      logradouro: nuloSeVazio(logradouro),
      numero: nuloSeVazio(numero),
      complemento: nuloSeVazio(complemento),
      bairro: nuloSeVazio(bairro),
      cidade: nuloSeVazio(cidade),
      uf: nuloSeVazio(uf),
      razao_social_faturamento: nuloSeVazio(razaoSocial),
      cnpj_faturamento: nuloSeVazio(cnpjDigitos),
      observacao_nota: nuloSeVazio(observacao),
      // O contato não é validado aqui: ele depende do banco (ser contato
      // financeiro vivo **desta** empresa), e isso se confere na gravação.
      contato_financeiro_id: nuloSeVazio(limpar(entrada.contato)),
    },
  };
}

// ---------------------------------------------------------------------------
// Leitura
// ---------------------------------------------------------------------------

/** Um contato financeiro que a empresa pode escolher como responsável. */
export type ContatoEscolhivel = {
  id: string;
  nome: string;
  email: string | null;
  telefone: string | null;
};

export type ContatoResponsavel = ContatoEscolhivel & {
  /** `true` quando o contato escolhido foi removido depois da escolha. */
  removido: boolean;
};

export type ValoresDeCobranca = {
  email: string | null;
  /** Já formatado para leitura; o banco guarda só dígitos. */
  telefone: string | null;
  cep: string | null;
  logradouro: string | null;
  numero: string | null;
  complemento: string | null;
  bairro: string | null;
  cidade: string | null;
  uf: string | null;
  razaoSocial: string | null;
  cnpj: string | null;
  observacao: string | null;
};

/** O que o formulário repõe nos campos: valor cru, sem máscara. */
export type CrusDeCobranca = Record<CampoDaCobranca, string>;

export type ItemDoHistoricoDeCobranca = {
  id: string;
  quando: string;
  campo: string;
  de: string | null;
  para: string | null;
  autor: string | null;
};

export type DadosDeCobranca = {
  podeEditar: boolean;
  /** `true` quando nenhum campo está preenchido: a tela diz isso em texto. */
  vazio: boolean;
  valores: ValoresDeCobranca;
  crus: CrusDeCobranca;
  contato: ContatoResponsavel | null;
  /** Contatos financeiros vivos da empresa. Hoje, no máximo um (índice de 011). */
  contatosEscolhiveis: ContatoEscolhivel[];
  historico: ItemDoHistoricoDeCobranca[];
  historicoTotal: number;
};

const LINHA_VAZIA: LinhaCobranca = {
  id: '',
  email_cobranca: null,
  telefone_cobranca: null,
  cep: null,
  logradouro: null,
  numero: null,
  complemento: null,
  bairro: null,
  cidade: null,
  uf: null,
  razao_social_faturamento: null,
  cnpj_faturamento: null,
  observacao_nota: null,
  contato_financeiro_id: null,
};

function linhaVigente(db: Banco, ctx: Contexto): LinhaCobranca | undefined {
  return repositorio(db, ctx).lista<LinhaCobranca>(ENTIDADE, {
    colunas: ['id', ...COLUNAS],
    limite: 1,
  })[0];
}

/**
 * Contatos financeiros vivos da empresa da sessão.
 *
 * Exportada porque a gravação confere o contato escolhido contra esta mesma
 * lista: um só caminho para a pergunta "este contato é escolhível?" evita que
 * a tela ofereça um conjunto e o servidor aceite outro. O recorte por empresa
 * é do repositório — é ele que faz "contato de outra empresa" ser recusa, e
 * não o gatilho do banco, que é a segunda rede.
 */
function contatosFinanceiros(db: Banco, ctx: Contexto): ContatoEscolhivel[] {
  return repositorio(db, ctx)
    .lista<{ id: string; nome: string; email: string | null; telefone: string | null }>(
      TABELA_CONTATOS,
      {
        colunas: ['id', 'nome', 'email', 'telefone'],
        onde: 'tipo = ?',
        parametros: [TIPO_FINANCEIRO],
        ordem: { coluna: 'nome' },
      },
    )
    .map((linha) => ({
      id: linha.id,
      nome: linha.nome,
      email: linha.email,
      telefone: linha.telefone === null ? null : formatarTelefone(linha.telefone),
    }));
}

/**
 * O contato escolhido, mesmo que já tenha sido removido de "Contatos".
 *
 * `incluirExcluidas` de propósito: a linha aponta para quem foi escolhido, e
 * sumir com o nome deixaria a tela dizendo "nenhum responsável" quando há um
 * apontamento gravado. A tela mostra o nome com o aviso de que ele saiu.
 */
function contatoEscolhido(
  db: Banco,
  ctx: Contexto,
  id: string,
): ContatoResponsavel | null {
  const linha = repositorio(db, ctx).lista<{
    id: string;
    nome: string;
    email: string | null;
    telefone: string | null;
    excluido_em: string | null;
  }>(TABELA_CONTATOS, {
    colunas: ['id', 'nome', 'email', 'telefone', 'excluido_em'],
    onde: 'id = ?',
    parametros: [id],
    incluirExcluidas: true,
    limite: 1,
  })[0];

  if (!linha) return null;
  return {
    id: linha.id,
    nome: linha.nome,
    email: linha.email,
    telefone: linha.telefone === null ? null : formatarTelefone(linha.telefone),
    removido: linha.excluido_em !== null,
  };
}

function paraLeitura(linha: LinhaCobranca): ValoresDeCobranca {
  return {
    email: linha.email_cobranca,
    telefone:
      linha.telefone_cobranca === null ? null : formatarTelefone(linha.telefone_cobranca),
    cep: linha.cep === null ? null : formatarCep(linha.cep),
    logradouro: linha.logradouro,
    numero: linha.numero,
    complemento: linha.complemento,
    bairro: linha.bairro,
    cidade: linha.cidade,
    uf: linha.uf,
    razaoSocial: linha.razao_social_faturamento,
    cnpj: linha.cnpj_faturamento === null ? null : formatarCnpj(linha.cnpj_faturamento),
    observacao: linha.observacao_nota,
  };
}

function paraFormulario(linha: LinhaCobranca): CrusDeCobranca {
  return {
    email: linha.email_cobranca ?? '',
    telefone: linha.telefone_cobranca ?? '',
    cep: linha.cep ?? '',
    logradouro: linha.logradouro ?? '',
    numero: linha.numero ?? '',
    complemento: linha.complemento ?? '',
    bairro: linha.bairro ?? '',
    cidade: linha.cidade ?? '',
    uf: linha.uf ?? '',
    razaoSocial: linha.razao_social_faturamento ?? '',
    cnpj: linha.cnpj_faturamento ?? '',
    observacao: linha.observacao_nota ?? '',
    contato: linha.contato_financeiro_id ?? '',
  };
}

/** `true` quando o perfil da sessão abre esta página. A navegação usa isto. */
export function podeVerDadosDeCobranca(ctx: Contexto): boolean {
  return pode(ctx, PERMISSAO_LER_COBRANCA);
}

/** `true` quando o perfil grava. Só decide o que a tela mostra: não é guarda. */
export function podeGravarDadosDeCobranca(ctx: Contexto): boolean {
  return pode(ctx, PERMISSAO_GRAVAR_COBRANCA);
}

/**
 * Os dados de cobrança da empresa da sessão.
 *
 * Linha ausente é tratada como linha vazia, e não como erro: empresa admitida
 * depois da migração 102 não tem linha, e a tela não pode depender de um
 * `INSERT` que mora em outro módulo. Ler não cria nada — leitura que grava é
 * escrita sem auditoria.
 */
export function lerDadosDeCobranca(db: Banco, ctx: Contexto): DadosDeCobranca {
  exigirEscopo(ctx, 'CLIENTE');
  exigirPermissao(ctx, PERMISSAO_LER_COBRANCA);

  const linha = linhaVigente(db, ctx) ?? LINHA_VAZIA;
  const valores = paraLeitura(linha);
  const contato =
    linha.contato_financeiro_id === null
      ? null
      : contatoEscolhido(db, ctx, linha.contato_financeiro_id);

  const vazio =
    Object.values(valores).every((v) => v === null) && linha.contato_financeiro_id === null;

  return {
    podeEditar: podeGravarDadosDeCobranca(ctx),
    vazio,
    valores,
    crus: paraFormulario(linha),
    contato,
    contatosEscolhiveis: contatosFinanceiros(db, ctx),
    historico: historicoDeCobranca(db, ctx),
    historicoTotal: totalDoHistoricoDeCobranca(db, ctx),
  };
}

/**
 * Quantas alterações a empresa já fez nestes dados.
 *
 * Mesmo recorte da listagem: total maior que o conjunto listado faria a tela
 * prometer linha que ela nunca mostraria.
 */
export function totalDoHistoricoDeCobranca(db: Banco, ctx: Contexto): number {
  exigirEscopo(ctx, 'CLIENTE');
  exigirPermissao(ctx, PERMISSAO_LER_COBRANCA);

  const linha = repositorio(db, ctx).consultaCrua<{ total: number }>(
    `SELECT COUNT(*) AS total
       FROM audit_log
      WHERE organization_id = ?
        AND acao = ?`,
    [orgIdObrigatorio(ctx), ACAO_COBRANCA],
    { tabela: 'audit_log' },
  )[0];

  return Number(linha?.total ?? 0);
}

/**
 * Histórico das alterações (seção 8: autor, data, valor anterior, valor novo).
 *
 * Lê `audit_log`, e pelo mesmo motivo de `historicoDeContatos`: o que sai daqui
 * é **um recorte** da trilha — só a organização da sessão, só esta ação, sem
 * e-mail nem IP do ator. Quem pode ver o dado de hoje pode ver de onde veio.
 *
 * O valor do campo do contato é um id opaco na trilha, porque trilha guarda o
 * valor que mudou, não um rótulo. Para a tela, os ids são resolvidos em nome
 * por um mapa dos contatos da **mesma** empresa — e id que não esteja nesse
 * mapa sai como ele é, em vez de virar nome de alguém de outro cliente.
 */
export function historicoDeCobranca(
  db: Banco,
  ctx: Contexto,
  limite = 20,
): ItemDoHistoricoDeCobranca[] {
  exigirEscopo(ctx, 'CLIENTE');
  exigirPermissao(ctx, PERMISSAO_LER_COBRANCA);

  const repo = repositorio(db, ctx);

  const linhas = repo.consultaCrua<{
    id: string;
    ocorrido_em: string;
    campo: string | null;
    valor_anterior: string | null;
    valor_novo: string | null;
    ator_nome: string | null;
  }>(
    `SELECT a.id, a.ocorrido_em, a.campo, a.valor_anterior, a.valor_novo, a.ator_nome
       FROM audit_log a
      WHERE a.organization_id = ?
        AND a.acao = ?
      ORDER BY a.ocorrido_em DESC, a.id DESC
      LIMIT ?`,
    [orgIdObrigatorio(ctx), ACAO_COBRANCA, limite],
    { tabela: 'audit_log' },
  );

  const nomePorId = new Map(
    repo
      .lista<{ id: string; nome: string }>(TABELA_CONTATOS, {
        colunas: ['id', 'nome'],
        incluirExcluidas: true,
      })
      .map((linha) => [linha.id, linha.nome]),
  );

  const legivel = (coluna: string | null, valor: string | null): string | null => {
    if (valor === null) return null;
    if (coluna === 'contato_financeiro_id') return nomePorId.get(valor) ?? valor;
    if (coluna === 'telefone_cobranca') return formatarTelefone(valor);
    if (coluna === 'cep') return formatarCep(valor);
    if (coluna === 'cnpj_faturamento') return formatarCnpj(valor);
    return valor;
  };

  return linhas.map((linha) => {
    const coluna = linha.campo === null ? null : String(linha.campo);
    const campo = coluna === null ? null : CAMPO_POR_COLUNA[coluna];
    return {
      id: String(linha.id),
      quando: String(linha.ocorrido_em),
      campo: campo ? ROTULO_COBRANCA[campo] : (coluna ?? 'Dado de cobrança'),
      de: legivel(coluna, linha.valor_anterior ?? null),
      para: legivel(coluna, linha.valor_novo ?? null),
      autor: linha.ator_nome ?? null,
    };
  });
}

// ---------------------------------------------------------------------------
// Escrita
// ---------------------------------------------------------------------------

export type MotivoRecusaCobranca = 'sem_permissao' | 'contato_invalido' | 'invalido';

export const MENSAGEM_RECUSA_COBRANCA: Record<MotivoRecusaCobranca, string> = {
  sem_permissao:
    'Seu perfil não altera os dados de cobrança. Quem responde pelo financeiro da sua empresa faz essa mudança na Central.',
  contato_invalido:
    'Esse contato não está disponível. Escolha um contato financeiro cadastrado em "Contatos".',
  invalido: 'Confira os campos marcados.',
};

export type ResultadoCobranca =
  | { ok: true; alterados: string[] }
  | { ok: false; motivo: MotivoRecusaCobranca; erros?: ErrosCobranca };

export type ContextoDeEscritaCobranca = { ator: Ator; origem: Origem };

/**
 * Grava os dados de cobrança e registra a trilha **na mesma transação**.
 *
 * Cria a linha se ela não existir (empresa admitida depois da migração 102) e
 * atualiza quando já existe. A leitura do valor anterior acontece **dentro** da
 * transação: entre o render e o envio outra aba pode ter gravado, e ler antes
 * faria a trilha dizer que mudou de um valor que já não era o vigente.
 *
 * O contato é conferido contra os contatos financeiros vivos **da empresa da
 * sessão** (a mesma lista que a tela oferece). Pedir o id do contato de outra
 * empresa é recusa aqui, antes de o banco opinar — e o gatilho da 102 é a
 * segunda rede, não a primeira.
 *
 * `registrarAlteracao` grava uma linha por campo que mudou de fato, com autor,
 * data, origem, valor anterior e valor novo. Gravação sem diferença devolve
 * `alterados: []`, e a tela diz isso em vez de confirmar o que não houve.
 */
export function gravarDadosDeCobranca(
  db: Banco,
  ctx: Contexto,
  entrada: EntradaCobranca,
  { ator, origem }: ContextoDeEscritaCobranca,
): ResultadoCobranca {
  exigirEscopo(ctx, 'CLIENTE');
  if (!podeGravarDadosDeCobranca(ctx)) return { ok: false, motivo: 'sem_permissao' };

  const { erros, valores } = validarDadosDeCobranca(entrada);
  if (Object.keys(erros).length > 0) return { ok: false, motivo: 'invalido', erros };

  const orgId = orgIdObrigatorio(ctx);
  const repo = repositorio(db, ctx);
  const iso = new Date().toISOString();

  return db.transacao<ResultadoCobranca>(() => {
    const existente = linhaVigente(db, ctx);

    // O contato é conferido quando **muda**, não a cada gravação. Reconferir o
    // que já está gravado trancaria a tela inteira no dia em que a empresa
    // removesse o contato financeiro em "Contatos": o id vigente deixaria de
    // ser escolhível e nenhuma alteração de endereço passaria mais — com a
    // tela devolvendo recusa pendurada num campo que ela nem desenha.
    // Desindicar (mandar vazio) é sempre permitido; indicar outro passa pela
    // lista de escolhíveis da empresa da sessão.
    const escolhido = valores.contato_financeiro_id;
    const vigente = existente?.contato_financeiro_id ?? null;
    if (escolhido !== null && escolhido !== vigente) {
      const escolhiveis = contatosFinanceiros(db, ctx);
      if (!escolhiveis.some((c) => c.id === escolhido)) {
        return { ok: false, motivo: 'contato_invalido' };
      }
    }

    const anterior: Record<string, unknown> = {};
    for (const { coluna } of CAMPOS) {
      anterior[coluna] = existente
        ? ((existente[coluna as keyof LinhaCobranca] as string | null) ?? null)
        : null;
    }

    const dados: Record<string, Parametro> = {
      ...(valores as Record<string, Parametro>),
      atualizado_em: iso,
    };

    // Formulário vazio em empresa que ainda não tem linha: não há o que gravar
    // nem o que auditar. Inserir uma linha toda nula seria escrita sem trilha,
    // e a tela já diz a verdade sem ela ("nenhum dado informado").
    if (!existente && COLUNAS.every((coluna) => valores[coluna] === null)) {
      return { ok: true, alterados: [] };
    }

    let id: string;
    if (existente) {
      id = existente.id;
      repo.atualizar(ENTIDADE, id, dados);
    } else {
      id = repo.inserir(ENTIDADE, { id: novoId('dco'), ...dados, criado_em: iso });
    }

    const ids = registrarAlteracao(db, {
      ator,
      origem,
      organizationId: orgId,
      acao: ACAO_COBRANCA,
      entidade: ENTIDADE,
      entidadeId: id,
      antes: anterior,
      depois: valores,
      campos: COLUNAS,
    });

    const alterados = CAMPOS.filter(
      ({ coluna }) => (anterior[coluna] ?? null) !== (valores[coluna] ?? null),
    ).map(({ campo }) => ROTULO_COBRANCA[campo]);

    // `ids` e `alterados` contam a mesma coisa por dois caminhos; divergência
    // aqui seria trilha incompleta, e é melhor falhar do que gravar torto.
    if (ids.length !== alterados.length) {
      throw new Error('Trilha e alteração divergiram ao gravar os dados de cobrança.');
    }

    return { ok: true, alterados };
  });
}
