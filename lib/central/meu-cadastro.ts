/**
 * "Dados da empresa": a ficha vigente na Central, em leitura e em edição
 * (seção 5.2, primeiro e último itens).
 *
 * ---------------------------------------------------------------------------
 * Qual dado esta tela mostra, e por que não é o do cadastro
 * ---------------------------------------------------------------------------
 * Há dois registros da mesma empresa, de propósito (comentários de
 * `006_cadastro.sql` e `011_clientes.sql`): `leads` guarda o que o interessado
 * **declarou** num cadastro, congelado, e `organizations` guarda o que **vale
 * hoje** sobre a empresa. Esta tela é a segunda: é onde a empresa corrige o
 * endereço quando muda de sala, sem reescrever o cadastro de 2026.
 *
 * Enquanto a ficha não tem valor próprio, o que a tela mostra é o que foi
 * declarado no cadastro mais recente — e diz isso em voz alta, campo por campo
 * (`origem`), em vez de apresentar dado de uma tabela como se fosse de outra. A
 * primeira gravação materializa esses valores na ficha; a trilha registra a
 * passagem como `null → valor`, que é a verdade sobre a linha alterada.
 *
 * ---------------------------------------------------------------------------
 * Um lugar por vez para editar
 * ---------------------------------------------------------------------------
 * Enquanto existe cadastro em RASCUNHO, quem edita é o formulário do cadastro:
 * ter dois formulários da mesma empresa abertos ao mesmo tempo, gravando em
 * tabelas diferentes, é como se produz divergência silenciosa. Nesse estado a
 * tela fica em leitura e aponta o cadastro (`modo: 'NO_CADASTRO'`), e a escrita
 * recusa com `cadastro_em_preenchimento` — conferido **dentro** da transação,
 * para que a página velha de outra aba não passe por cima.
 *
 * ---------------------------------------------------------------------------
 * O que esta tela não edita
 * ---------------------------------------------------------------------------
 * Razão social, CNPJ e representante legal saem daqui só como leitura: a
 * alteração deles passa por conferência da Flex (`cadastro.solicitar_alteracao`,
 * tarefa 4.4). O CNPJ, além disso, identifica o tenant (D-049). Os contatos
 * administrativo, financeiro e técnico têm tela própria (`contatos.ts`, tarefa
 * 4.6); documentos são da 4.7 — e nenhuma linha desta tela promete tela que
 * ainda não existe.
 *
 * `observacao_interna` é da equipe e nunca atravessa para cá: a leitura nomeia
 * as colunas que quer, e `SELECT *` não entra.
 *
 * ---------------------------------------------------------------------------
 * Guarda e recorte
 * ---------------------------------------------------------------------------
 * Toda função exportada confere por conta própria (D-250, D-252):
 * `exigirEscopo(ctx, 'CLIENTE')` — a equipe da Flex tem a ficha do cliente no
 * Painel, com trilha, e não entra por aqui — mais `cadastro.ler` para ler e
 * `cadastro.editar` para gravar. O recorte por empresa é do repositório, que
 * recusa consulta a tabela multiempresa sem filtro, e a organização vem da
 * sessão, nunca da requisição.
 */
import { exigirEscopo } from '../auth/rbac.ts';
import { registrarAlteracao, type Ator, type Origem } from '../auditoria.ts';
import type { Banco, Parametro } from '../db/driver.ts';
import { repositorio } from '../db/repositorio.ts';
import { orgIdObrigatorio, type Contexto } from '../tenant/contexto.ts';
import {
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
import { LIMITE_EMPRESA, normalizarSite } from '../cadastro/dados-empresa.ts';
import { exigirLeituraDeCadastro, podeEditarCadastro } from '../cadastro/guardas.ts';

export { UFS };

export const ACAO_MEU_CADASTRO = {
  alterado: 'central.dados_empresa.alterado',
} as const;

/** Entidade da trilha: a linha alterada é a da organização. */
const ENTIDADE = 'organizations';

// ---------------------------------------------------------------------------
// Os campos que a empresa muda sozinha
// ---------------------------------------------------------------------------

/**
 * Campo editável: nome na tela, coluna em `organizations`, rótulo da trilha.
 *
 * A lista é a definição única de "o que a empresa pode mudar sem aprovação":
 * o formulário, a validação, o UPDATE e a trilha saem dela. Campo novo entra
 * aqui, e não em quatro lugares esperando divergir.
 */
export const CAMPOS_EDITAVEIS = [
  { nome: 'nomeFantasia', coluna: 'nome_fantasia', rotulo: 'Nome fantasia' },
  { nome: 'inscricaoEstadual', coluna: 'inscricao_estadual', rotulo: 'Inscrição estadual' },
  { nome: 'inscricaoMunicipal', coluna: 'inscricao_municipal', rotulo: 'Inscrição municipal' },
  { nome: 'cep', coluna: 'cep', rotulo: 'CEP' },
  { nome: 'logradouro', coluna: 'logradouro', rotulo: 'Logradouro' },
  { nome: 'numero', coluna: 'numero', rotulo: 'Número' },
  { nome: 'complemento', coluna: 'complemento', rotulo: 'Complemento' },
  { nome: 'bairro', coluna: 'bairro', rotulo: 'Bairro' },
  { nome: 'cidade', coluna: 'cidade', rotulo: 'Cidade' },
  { nome: 'uf', coluna: 'uf', rotulo: 'UF' },
  { nome: 'site', coluna: 'site', rotulo: 'Site' },
  { nome: 'emailGeral', coluna: 'email_geral', rotulo: 'E-mail institucional' },
  { nome: 'telefoneGeral', coluna: 'telefone_geral', rotulo: 'Telefone da empresa' },
] as const;

export type CampoEditavel = (typeof CAMPOS_EDITAVEIS)[number]['nome'];

const ROTULO_POR_COLUNA: Record<string, string> = Object.fromEntries(
  CAMPOS_EDITAVEIS.map((c) => [c.coluna, c.rotulo]),
);

/** Rótulo de um campo da trilha. Coluna desconhecida volta como ela mesma. */
export function rotuloDoCampo(coluna: string): string {
  return ROTULO_POR_COLUNA[coluna] ?? coluna;
}

export type EntradaMeuCadastro = Record<CampoEditavel, string>;
export type ErrosMeuCadastro = Partial<Record<CampoEditavel, string>>;
export type ValoresMeuCadastro = Record<string, string | null>;

// ---------------------------------------------------------------------------
// Validação
// ---------------------------------------------------------------------------

function limpar(valor: unknown): string {
  return typeof valor === 'string' ? valor.trim().replace(/\s+/g, ' ') : '';
}

function nuloSeVazio(valor: string): string | null {
  return valor === '' ? null : valor;
}

/**
 * Valida o que a empresa mandou e devolve os valores prontos para gravar.
 *
 * As mesmas regras do passo da empresa (seção 4.3), e de propósito: é o mesmo
 * dado, e divergir faria o cadastro aceitar um CEP que a Central recusa. O que
 * muda é o conjunto de campos — aqui não há razão social, CNPJ nem
 * representante — e, por isso, a função é própria em vez de um recorte de
 * `validarDadosEmpresa`, que exige os campos que esta tela não mostra.
 */
export function validarMeuCadastro(entrada: EntradaMeuCadastro): {
  erros: ErrosMeuCadastro;
  valores: ValoresMeuCadastro;
} {
  const erros: ErrosMeuCadastro = {};

  const nomeFantasia = limpar(entrada.nomeFantasia);
  if (nomeFantasia.length > LIMITE_EMPRESA.nomeFantasia) {
    erros.nomeFantasia = `Use até ${LIMITE_EMPRESA.nomeFantasia} caracteres.`;
  }

  const inscricaoEstadual = limpar(entrada.inscricaoEstadual);
  if (inscricaoEstadual.length > LIMITE_EMPRESA.inscricao) {
    erros.inscricaoEstadual = `Use até ${LIMITE_EMPRESA.inscricao} caracteres.`;
  }
  const inscricaoMunicipal = limpar(entrada.inscricaoMunicipal);
  if (inscricaoMunicipal.length > LIMITE_EMPRESA.inscricao) {
    erros.inscricaoMunicipal = `Use até ${LIMITE_EMPRESA.inscricao} caracteres.`;
  }

  const cep = apenasDigitos(entrada.cep);
  if (cep === '') erros.cep = 'Informe o CEP.';
  else if (!cepValido(cep)) erros.cep = 'Confira o CEP: são oito dígitos, como 80010-010.';

  const logradouro = limpar(entrada.logradouro);
  if (logradouro === '') erros.logradouro = 'Informe o logradouro.';
  else if (logradouro.length > LIMITE_EMPRESA.logradouro) {
    erros.logradouro = `Use até ${LIMITE_EMPRESA.logradouro} caracteres.`;
  }

  const numero = limpar(entrada.numero);
  if (numero === '') erros.numero = 'Informe o número, ou "S/N".';
  else if (numero.length > LIMITE_EMPRESA.numero) {
    erros.numero = `Use até ${LIMITE_EMPRESA.numero} caracteres.`;
  }

  const complemento = limpar(entrada.complemento);
  if (complemento.length > LIMITE_EMPRESA.complemento) {
    erros.complemento = `Use até ${LIMITE_EMPRESA.complemento} caracteres.`;
  }

  const bairro = limpar(entrada.bairro);
  if (bairro === '') erros.bairro = 'Informe o bairro.';
  else if (bairro.length > LIMITE_EMPRESA.bairro) {
    erros.bairro = `Use até ${LIMITE_EMPRESA.bairro} caracteres.`;
  }

  const cidade = limpar(entrada.cidade);
  if (cidade === '') erros.cidade = 'Informe a cidade.';
  else if (cidade.length > LIMITE_EMPRESA.cidade) {
    erros.cidade = `Use até ${LIMITE_EMPRESA.cidade} caracteres.`;
  }

  const uf = limpar(entrada.uf).toUpperCase();
  if (uf === '') erros.uf = 'Escolha a UF.';
  else if (!ufValida(uf)) erros.uf = 'UF desconhecida.';

  const siteBruto = limpar(entrada.site);
  const site = normalizarSite(siteBruto);
  if (siteBruto !== '' && site === null) {
    erros.site = 'Confira o endereço do site, como flexauction.com.br.';
  } else if (site !== null && site.length > LIMITE_EMPRESA.site) {
    erros.site = `Use até ${LIMITE_EMPRESA.site} caracteres.`;
  }

  const emailGeral = limpar(entrada.emailGeral).toLowerCase();
  if (emailGeral === '') erros.emailGeral = 'Informe o e-mail institucional.';
  else if (emailGeral.length > LIMITE_EMPRESA.email) erros.emailGeral = 'E-mail longo demais.';
  else if (!eEnderecoPlausivel(emailGeral)) erros.emailGeral = 'Esse e-mail não parece válido.';

  if (apenasDigitos(entrada.telefoneGeral) === '') {
    erros.telefoneGeral = 'Informe o telefone da empresa.';
  } else if (!telefoneValido(entrada.telefoneGeral)) {
    erros.telefoneGeral = 'Confira o telefone: use DDD e número, como (41) 3333-4444.';
  }

  return {
    erros,
    valores: {
      nome_fantasia: nuloSeVazio(nomeFantasia),
      inscricao_estadual: nuloSeVazio(inscricaoEstadual),
      inscricao_municipal: nuloSeVazio(inscricaoMunicipal),
      cep,
      logradouro,
      numero,
      complemento: nuloSeVazio(complemento),
      bairro,
      cidade,
      uf,
      site,
      email_geral: emailGeral,
      telefone_geral: normalizarTelefone(entrada.telefoneGeral),
    },
  };
}

// ---------------------------------------------------------------------------
// Leitura
// ---------------------------------------------------------------------------

/** De onde veio o valor que está na tela. */
export type OrigemDoValor = 'FICHA' | 'CADASTRO' | 'VAZIO';

export type ItemDoHistorico = {
  id: string;
  quando: string;
  campo: string;
  de: string | null;
  para: string | null;
  /** Nome de quem alterou, ou `null` quando o usuário já não existe. */
  autor: string | null;
};

export type MeuCadastro = {
  /** `EDICAO` desenha o formulário; `NO_CADASTRO` manda editar no cadastro. */
  modo: 'EDICAO' | 'NO_CADASTRO';
  podeEditar: boolean;
  /** Valor atual de cada campo editável, já formatado para o formulário. */
  valores: Record<CampoEditavel, string>;
  origem: Record<CampoEditavel, OrigemDoValor>;
  /** Alteração destes passa por conferência da Flex (tarefa 4.4). */
  sobAprovacao: {
    razaoSocial: string;
    cnpjFormatado: string | null;
    representanteNome: string | null;
    representanteCargo: string | null;
    representantePoderes: string | null;
  };
  historico: ItemDoHistorico[];
  /**
   * Quantas alterações existem ao todo. A lista vem cortada, e a tela precisa
   * do total para dizer isso — sem ele, "toda alteração" seria afirmação falsa
   * a partir da vigésima primeira linha.
   */
  historicoTotal: number;
};

const COLUNAS_FICHA: readonly string[] = [
  'razao_social',
  'cnpj',
  'representante_nome',
  'representante_cargo',
  'representante_poderes',
  ...CAMPOS_EDITAVEIS.map((c) => c.coluna),
];

const COLUNAS_LEAD: readonly string[] = [
  'status',
  'razao_social',
  'cnpj',
  'representante_nome',
  'representante_cargo',
  'representante_poderes',
  ...CAMPOS_EDITAVEIS.map((c) => c.coluna),
];

function texto(valor: unknown): string | null {
  if (typeof valor === 'string') return valor === '' ? null : valor;
  if (typeof valor === 'number' || typeof valor === 'bigint') return String(valor);
  return null;
}

/** Como o campo aparece no formulário: CEP e telefone com máscara, resto cru. */
function paraFormulario(nome: CampoEditavel, valor: string | null): string {
  if (valor === null) return '';
  if (nome === 'cep') return formatarCep(valor);
  if (nome === 'telefoneGeral') return formatarTelefone(valor);
  return valor;
}

/**
 * A ficha vigente da empresa da sessão, com a origem de cada valor.
 *
 * Três leituras, todas recortadas pelo repositório: a organização, o cadastro
 * mais recente (só para dizer de onde vem o valor que falta na ficha e se há
 * rascunho em andamento) e a trilha das alterações feitas por esta tela.
 */
export function meuCadastro(db: Banco, ctx: Contexto): MeuCadastro {
  exigirEscopo(ctx, 'CLIENTE');
  exigirLeituraDeCadastro(ctx);

  const repo = repositorio(db, ctx);
  const ficha = repo.um(ENTIDADE, orgIdObrigatorio(ctx), { colunas: COLUNAS_FICHA });
  const lead = repo.lista('leads', {
    colunas: COLUNAS_LEAD,
    ordem: { coluna: 'criado_em', direcao: 'desc' },
    limite: 1,
  })[0];

  const valores = {} as Record<CampoEditavel, string>;
  const origem = {} as Record<CampoEditavel, OrigemDoValor>;

  for (const campo of CAMPOS_EDITAVEIS) {
    const daFicha = texto(ficha?.[campo.coluna]);
    const doCadastro = texto(lead?.[campo.coluna]);
    const efetivo = daFicha ?? doCadastro;
    valores[campo.nome] = paraFormulario(campo.nome, efetivo);
    origem[campo.nome] = daFicha !== null ? 'FICHA' : doCadastro !== null ? 'CADASTRO' : 'VAZIO';
  }

  const cnpj = texto(ficha?.cnpj) ?? texto(lead?.cnpj);
  const emRascunho = texto(lead?.status) === 'RASCUNHO';

  return {
    modo: emRascunho ? 'NO_CADASTRO' : 'EDICAO',
    podeEditar: podeEditarCadastro(ctx) && !emRascunho,
    valores,
    origem,
    sobAprovacao: {
      razaoSocial: texto(ficha?.razao_social) ?? texto(lead?.razao_social) ?? '—',
      cnpjFormatado: cnpj === null ? null : formatarCnpj(cnpj),
      representanteNome: texto(ficha?.representante_nome) ?? texto(lead?.representante_nome),
      representanteCargo: texto(ficha?.representante_cargo) ?? texto(lead?.representante_cargo),
      representantePoderes:
        texto(ficha?.representante_poderes) ?? texto(lead?.representante_poderes),
    },
    historico: historicoDoMeuCadastro(db, ctx),
    historicoTotal: totalDoHistorico(db, ctx),
  };
}

/**
 * Quantas alterações desta tela a empresa já fez.
 *
 * Existe para a tela saber que a lista está cortada. A contagem é do mesmo
 * recorte da listagem — mesma organização, mesma ação, mesmos campos — porque
 * um total maior que o conjunto listado faria a tela prometer linha que ela
 * nunca mostraria.
 */
export function totalDoHistorico(db: Banco, ctx: Contexto): number {
  exigirEscopo(ctx, 'CLIENTE');
  exigirLeituraDeCadastro(ctx);

  const marcas = CAMPOS_EDITAVEIS.map(() => '?').join(', ');
  const linha = repositorio(db, ctx).consultaCrua<{ total: number }>(
    `SELECT COUNT(*) AS total
       FROM audit_log
      WHERE organization_id = ?
        AND acao = ?
        AND campo IN (${marcas})`,
    [
      orgIdObrigatorio(ctx),
      ACAO_MEU_CADASTRO.alterado,
      ...CAMPOS_EDITAVEIS.map((campo) => campo.coluna),
    ],
    { tabela: 'audit_log' },
  )[0];

  return Number(linha?.total ?? 0);
}

/**
 * Histórico das alterações feitas nesta tela (seção 5.2, "consultar histórico").
 *
 * Lê `audit_log`, e isso merece justificativa: a trilha é leitura de Painel,
 * atrás de `auditoria.ler`, que nenhum papel de cliente tem. O que esta função
 * devolve não é a trilha — é **um recorte dela**: só a organização da sessão,
 * só a ação desta tela e só os campos que esta tela mostra. Nada de ação
 * interna da Flex, nada de campo sensível, nada de e-mail ou IP de ator. Quem
 * pode ver o valor de hoje pode ver de onde ele veio.
 *
 * O recorte por empresa é da consulta crua do repositório, que confere que a
 * coluna de tenant aparece no SQL e que a organização resolvida está entre os
 * parâmetros.
 */
export function historicoDoMeuCadastro(db: Banco, ctx: Contexto, limite = 20): ItemDoHistorico[] {
  exigirEscopo(ctx, 'CLIENTE');
  exigirLeituraDeCadastro(ctx);

  const linhas = repositorio(db, ctx).consultaCrua<{
    id: string;
    ocorrido_em: string;
    campo: string | null;
    valor_anterior: string | null;
    valor_novo: string | null;
    ator_nome: string | null;
  }>(
    // O recorte por campo é do SQL, e não um `filter` depois: filtrar em
    // JavaScript depois do `LIMIT` faria uma linha de versão antiga consumir
    // vaga da lista e sumir com uma alteração de verdade.
    `SELECT id, ocorrido_em, campo, valor_anterior, valor_novo, ator_nome
       FROM audit_log
      WHERE organization_id = ?
        AND acao = ?
        AND campo IN (${CAMPOS_EDITAVEIS.map(() => '?').join(', ')})
      ORDER BY ocorrido_em DESC, id DESC
      LIMIT ?`,
    [
      orgIdObrigatorio(ctx),
      ACAO_MEU_CADASTRO.alterado,
      ...CAMPOS_EDITAVEIS.map((campo) => campo.coluna),
      limite,
    ],
    { tabela: 'audit_log' },
  );

  return (
    linhas
      .map((linha) => ({
        id: String(linha.id),
        quando: String(linha.ocorrido_em),
        campo: rotuloDoCampo(String(linha.campo)),
        de: linha.valor_anterior ?? null,
        para: linha.valor_novo ?? null,
        autor: linha.ator_nome ?? null,
      }))
  );
}

// ---------------------------------------------------------------------------
// Escrita
// ---------------------------------------------------------------------------

export type MotivoRecusaMeuCadastro =
  | 'sem_permissao'
  | 'sem_ficha'
  | 'cadastro_em_preenchimento'
  | 'invalido';

export const MENSAGEM_RECUSA_MEU_CADASTRO: Record<MotivoRecusaMeuCadastro, string> = {
  sem_permissao:
    'Seu perfil não altera os dados da empresa. Fale com quem administra a conta da sua empresa na Central.',
  sem_ficha: 'Não encontramos o registro da sua empresa. Fale com a nossa equipe.',
  cadastro_em_preenchimento:
    'Seus dados estão sendo preenchidos no cadastro. Edite-os por lá — quando o cadastro for enviado, esta tela passa a ser o lugar da alteração.',
  invalido: 'Confira os campos marcados.',
};

export type ResultadoMeuCadastro =
  | { ok: true; alterados: string[] }
  | { ok: false; motivo: MotivoRecusaMeuCadastro; erros?: ErrosMeuCadastro };

export type ContextoDeEscrita = { ator: Ator; origem: Origem };

/**
 * Grava os campos editáveis da ficha e registra a trilha na mesma transação.
 *
 * A ordem dentro da transação é o que garante que a trilha descreve a escrita:
 * lê o valor anterior, grava, registra. Em erro de qualquer etapa, o rollback
 * leva as três — nunca fica alteração sem trilha nem trilha sem alteração.
 *
 * `registrarAlteracao` grava uma linha por campo que mudou de fato, com valor
 * anterior e valor novo. Gravação que não muda nada devolve `alterados: []`, e
 * a tela diz isso em vez de confirmar uma alteração que não houve.
 */
export function salvarMeuCadastro(
  db: Banco,
  ctx: Contexto,
  entrada: EntradaMeuCadastro,
  { ator, origem }: ContextoDeEscrita,
): ResultadoMeuCadastro {
  exigirEscopo(ctx, 'CLIENTE');
  if (!podeEditarCadastro(ctx)) return { ok: false, motivo: 'sem_permissao' };

  const { erros, valores } = validarMeuCadastro(entrada);
  if (Object.keys(erros).length > 0) return { ok: false, motivo: 'invalido', erros };

  const orgId = orgIdObrigatorio(ctx);
  const repo = repositorio(db, ctx);

  return db.transacao<ResultadoMeuCadastro>(() => {
    const antes = repo.um(ENTIDADE, orgId, {
      colunas: CAMPOS_EDITAVEIS.map((c) => c.coluna),
    });
    if (!antes) return { ok: false, motivo: 'sem_ficha' };

    // Dentro da transação, e não no render: entre abrir a tela e enviar o
    // formulário, o cadastro pode ter voltado a rascunho em outra aba.
    const rascunho = repo.contar('leads', { onde: 'status = ?', parametros: ['RASCUNHO'] });
    if (rascunho > 0) return { ok: false, motivo: 'cadastro_em_preenchimento' };

    const anterior: Record<string, unknown> = {};
    for (const campo of CAMPOS_EDITAVEIS) anterior[campo.coluna] = texto(antes[campo.coluna]);

    const dados: Record<string, Parametro> = {
      ...(valores as Record<string, Parametro>),
      atualizado_em: new Date().toISOString(),
    };
    repo.atualizar(ENTIDADE, orgId, dados);

    const ids = registrarAlteracao(db, {
      ator,
      origem,
      organizationId: orgId,
      acao: ACAO_MEU_CADASTRO.alterado,
      entidade: ENTIDADE,
      entidadeId: orgId,
      antes: anterior,
      depois: valores,
      campos: CAMPOS_EDITAVEIS.map((c) => c.coluna),
    });

    const alterados = CAMPOS_EDITAVEIS.filter(
      (campo) => (anterior[campo.coluna] ?? null) !== (valores[campo.coluna] ?? null),
    ).map((campo) => campo.rotulo);

    // `ids` e `alterados` contam a mesma coisa por dois caminhos; divergência
    // aqui seria trilha incompleta, e é melhor falhar do que gravar torto.
    if (ids.length !== alterados.length) {
      throw new Error('Trilha e alteração divergiram ao gravar os dados da empresa.');
    }

    return { ok: true, alterados };
  });
}
