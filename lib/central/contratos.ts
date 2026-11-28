/**
 * Contratos da empresa na Central (seção 5.4; tarefa 4.10).
 *
 * ---------------------------------------------------------------------------
 * O que esta leitura mostra, e o que ela não mostra
 * ---------------------------------------------------------------------------
 * A seção 5.4 pede o contrato "com versão, data e status", leitura integral,
 * download de cópia e aceite explícito. A tela mostra o **estado** da
 * formalização e as **condições congeladas na versão** (prazo, fidelidade,
 * pagamento, reajuste, escopo); os valores e os itens não entram na carga da
 * página.
 *
 * Não é omissão: o contrato não guarda preço (D-209, D-224) — os valores são os
 * itens da versão de proposta congelada de onde ele nasceu, e montá-los aqui
 * exigiria da pessoa da empresa `preco.ler` e `proposta.ler`, duas permissões
 * que só existem no Painel. O instrumento inteiro, com valores, é o documento:
 * a cópia imutável gravada no congelamento, que esta mesma tela entrega para
 * leitura e para download. Uma segunda montagem dos valores na Central seria
 * uma segunda verdade ao lado da que a empresa aceitou.
 *
 * ---------------------------------------------------------------------------
 * Guarda e recorte
 * ---------------------------------------------------------------------------
 * Toda função exportada confere por conta própria (D-250, D-252): escopo
 * `CLIENTE` — a equipe da Flex lê contrato no Painel, por `visaoDoContrato` —
 * mais `contrato.ler`, a mesma chave do catálogo. A organização vem da sessão
 * por `orgIdObrigatorio`, nunca da requisição, e entra no `WHERE` de cada
 * consulta. O id do contrato chega pela URL e é tratado como entrada hostil:
 * ele só alcança linha da própria empresa porque o recorte é do servidor.
 *
 * A chave do objeto no armazenamento privado **não sai daqui**: estas visões
 * atravessam para componente de cliente, e caminho interno de armazenamento na
 * carga da página é superfície que a seção 8 não pede. Quem entrega o arquivo
 * relê a versão do banco (`entrega-contrato.ts`).
 */
import { exigirEscopo, exigirPermissao, pode } from '../auth/rbac.ts';
import { VERSOES_MAXIMAS_POR_CONTRATO as LIMITE_VERSOES_CONTRATO } from '../contratos/aditivo.ts';
import type { ChavePermissao } from '../auth/permissoes.ts';
import type { Banco } from '../db/driver.ts';
import { dataBR, dataHoraBR } from '../dominio/formato.ts';
import {
  ROTULO_ORIGEM_ACEITE,
  ROTULO_STATUS_CONTRATO,
  ROTULO_TIPO_VERSAO_CONTRATO,
  eOrigemAceite,
  eStatusContrato,
  eTipoVersaoContrato,
  type OrigemAceite,
  type StatusContrato,
  type TipoVersaoContrato,
} from '../dominio/contrato.ts';
import { orgIdObrigatorio, type Contexto } from '../tenant/contexto.ts';

/** Rota da lista. A rota do arquivo precisa dela para saber para onde voltar. */
export const ROTA_CONTRATOS_CENTRAL = '/central/contratos';

/** A mesma chave em toda leitura daqui, tipada como nas irmãs da Central. */
const PERMISSAO_LEITURA: ChavePermissao = 'contrato.ler';

/** A chave do ato. Só o representante legal a tem (catálogo de `001_base.sql`). */
export const PERMISSAO_ACEITE: ChavePermissao = 'contrato.aceitar';

/**
 * Quantas versões o histórico mostra. A tela diz o corte.
 *
 * É literalmente o teto de versões por contrato, não um numero igual por
 * coincidência: eram dois `20` independentes, e o comentário que afirmava
 * serem "o mesmo número" podia virar mentira na primeira vez que um deles
 * mudasse (achado da revisão da 4.11).
 */
export { VERSOES_MAXIMAS_POR_CONTRATO as LIMITE_VERSOES_CONTRATO } from '../contratos/aditivo.ts';

function guardar(ctx: Contexto): string {
  exigirEscopo(ctx, 'CLIENTE');
  exigirPermissao(ctx, PERMISSAO_LEITURA);
  return orgIdObrigatorio(ctx);
}

/** Status fora do catálogo não é normalizado em silêncio: a tela erraria junto. */
function status(valor: string): StatusContrato {
  if (!eStatusContrato(valor)) {
    throw new Error(`Status de contrato desconhecido no banco: ${String(valor)}`);
  }
  return valor;
}

function tipoVersao(valor: string): TipoVersaoContrato {
  if (!eTipoVersaoContrato(valor)) {
    throw new Error(`Tipo de versão de contrato desconhecido no banco: ${String(valor)}`);
  }
  return valor;
}

function origemAceite(valor: string): OrigemAceite {
  if (!eOrigemAceite(valor)) {
    throw new Error(`Origem de aceite desconhecida no banco: ${String(valor)}`);
  }
  return valor;
}

export type ContratoResumido = {
  id: string;
  codigo: string;
  titulo: string;
  status: StatusContrato;
  statusRotulo: string;
  /** Data e hora, em texto de Brasília, da última mudança de status. */
  statusEm: string;
  vigenciaInicio: string | null;
  vigenciaFim: string | null;
  /** Número e tipo da versão atual. `null` em contrato sem versão nenhuma. */
  versaoNumero: number | null;
  versaoTipo: TipoVersaoContrato | null;
  versaoTipoRotulo: string | null;
  /** A versão atual está apresentada e espera aceite que ninguém deu ainda. */
  aguardaAceite: boolean;
  /** Quando a versão atual foi aceita, se foi. */
  aceitoEm: string | null;
  /** Há cópia imutável gravada para ler e baixar? */
  documentoDisponivel: boolean;
};

export type MeusContratos = {
  contratos: ContratoResumido[];
  /** Quantos esperam o aceite da empresa. É a manchete da tela. */
  aguardandoAceite: number;
  /** Esta pessoa pode aceitar? Sem isso, a tela é leitura e diz por quê. */
  podeAceitar: boolean;
};

/**
 * Forma crua da consulta da lista. Nomes de coluna, porque é SQL cru: o
 * repositório não junta tabelas, e a versão atual e o aceite vivem em outras
 * duas.
 */
type LinhaLista = {
  id: string;
  codigo: string;
  titulo: string;
  status: string;
  status_em: string;
  vigencia_inicio_em: string | null;
  vigencia_fim_em: string | null;
  versao_numero: number | null;
  versao_tipo: string | null;
  exige_aceite: number | null;
  enviada_em: string | null;
  tem_documento: number | null;
  aceito_em: string | null;
};

/**
 * `SELECT` da lista e da ficha, na mesma forma, para que as duas telas digam a
 * mesma coisa sobre o mesmo contrato. A junção com a versão é `atual = 1`, e o
 * aceite é lido da versão atual — aceite de versão anterior não faz a atual
 * aceita.
 *
 * O aceite entra por **subconsulta**, não por `LEFT JOIN`: `aceites` admite uma
 * linha por pessoa que aceitou a mesma versão (`idx_aceites_versao_usuario`), e
 * duas evidências duplicariam o contrato na lista — defeito que só apareceria
 * no dia em que duas pessoas assinassem o mesmo instrumento. `MIN` porque o que
 * importa para o estado é o primeiro aceite: é ele que ativou o contrato.
 *
 * As três tabelas entram com `organization_id = ?` **cada uma**. Repetir o
 * filtro no `JOIN` não é zelo: sem ele, uma linha filha de outra empresa com o
 * mesmo id de pai — que o banco impede hoje pelas chaves compostas — passaria a
 * depender só do esquema, e a consulta deixaria de ser verdadeira por si.
 */
const SELECT_CONTRATOS = `SELECT c.id, c.codigo, c.titulo, c.status, c.status_em,
              c.vigencia_inicio_em, c.vigencia_fim_em,
              v.numero AS versao_numero, v.tipo AS versao_tipo,
              v.exige_aceite, v.enviada_em,
              CASE WHEN v.documento_sha256 IS NULL THEN 0 ELSE 1 END AS tem_documento,
              (SELECT MIN(a.aceito_em)
                 FROM aceites a
                WHERE a.versao_id = v.id AND a.organization_id = ?) AS aceito_em
         FROM contratos c
         LEFT JOIN contrato_versoes v
                ON v.contrato_id = c.id AND v.organization_id = ? AND v.atual = 1
        WHERE c.organization_id = ? AND c.excluido_em IS NULL`;

function montarResumo(linha: LinhaLista): ContratoResumido {
  const tipo = linha.versao_tipo === null ? null : tipoVersao(linha.versao_tipo);
  return {
    id: linha.id,
    codigo: linha.codigo,
    titulo: linha.titulo,
    status: status(linha.status),
    statusRotulo: ROTULO_STATUS_CONTRATO[status(linha.status)],
    statusEm: dataHoraBR(linha.status_em),
    vigenciaInicio: linha.vigencia_inicio_em ? dataBR(linha.vigencia_inicio_em) : null,
    vigenciaFim: linha.vigencia_fim_em ? dataBR(linha.vigencia_fim_em) : null,
    versaoNumero: linha.versao_numero,
    versaoTipo: tipo,
    versaoTipoRotulo: tipo ? ROTULO_TIPO_VERSAO_CONTRATO[tipo] : null,
    // Espera aceite quando a versão atual foi apresentada, cobra aceite e
    // ninguém deu — os três juntos, que é onde a verdade mora.
    //
    // `ATIVO` entra na lista de status na tarefa 4.11, e não é afrouxamento: o
    // aditivo apresentado deixa o contrato vigente com uma versão atual sem
    // aceite, que é o estado legítimo de quem negocia alteração enquanto o
    // instrumento vigente continua valendo (decisão 3 da 014). Sem `ATIVO`
    // aqui, a empresa veria o aditivo no histórico e não teria como aceitá-lo.
    // `RASCUNHO` nem chega a esta tela, e `ENVIADO`, `EXPIRADO` e `RESCINDIDO`
    // ficam fora: o primeiro dispensou aceite, os outros dois acabaram.
    aguardaAceite:
      (linha.status === 'AGUARDANDO_ACEITE' || linha.status === 'ATIVO') &&
      linha.enviada_em !== null &&
      linha.exige_aceite === 1 &&
      linha.aceito_em === null,
    aceitoEm: linha.aceito_em ? dataHoraBR(linha.aceito_em) : null,
    documentoDisponivel: linha.tem_documento === 1,
  };
}

/**
 * Os contratos da empresa, do mais recente ao mais antigo.
 *
 * Rascunho da Flex **não aparece**: `RASCUNHO` é instrumento em preparação no
 * Painel, que a empresa não deve ver nem contar. Tudo o mais aparece, inclusive
 * expirado e rescindido: histórico contratual é o que a empresa tem direito de
 * consultar depois.
 */
export function meusContratos(db: Banco, ctx: Contexto): MeusContratos {
  const orgId = guardar(ctx);

  const linhas = db.query<LinhaLista>(
    `${SELECT_CONTRATOS} AND c.status <> 'RASCUNHO'
        ORDER BY c.criado_em DESC, c.id DESC`,
    [orgId, orgId, orgId],
  );

  const contratos = linhas.map(montarResumo);
  return {
    contratos,
    aguardandoAceite: contratos.filter((contrato) => contrato.aguardaAceite).length,
    podeAceitar: pode(ctx, PERMISSAO_ACEITE),
  };
}

/** A evidência gravada do aceite de uma versão (seção 5.4, quarto item). */
export type EvidenciaAceite = {
  id: string;
  usuarioNome: string;
  usuarioEmail: string;
  aceitoEm: string;
  declaracao: string;
  origem: OrigemAceite;
  origemRotulo: string;
  /** Quem transcreveu, quando o aceite veio de fora da tela. */
  registradoPorNome: string | null;
  ip: string | null;
  /** Impressão digital do documento aceito. Inteira: é a prova conferível. */
  documentoSha256: string;
};

/** Uma versão do instrumento, na linha do tempo da ficha. */
export type VersaoDoContrato = {
  id: string;
  numero: number;
  atual: boolean;
  tipo: TipoVersaoContrato;
  tipoRotulo: string;
  /** O que o aditivo ou a renovação mudou. `null` na original. */
  alteracaoResumo: string | null;
  exigeAceite: boolean;
  enviadaEm: string | null;
  documentoDisponivel: boolean;
  aceite: EvidenciaAceite | null;
};

/** As condições congeladas na versão atual. Sem valor nenhum: ver o cabeçalho. */
export type CondicoesDoContrato = {
  prazoMeses: number | null;
  fidelidadeMeses: number | null;
  pagamentoPeriodicidade: string;
  pagamentoDiaVencimento: number | null;
  pagamentoCondicoes: string | null;
  reajusteIndice: string;
  reajustePeriodicidadeMeses: number | null;
  reajusteObservacao: string | null;
  escopo: string | null;
  observacoes: string | null;
};

/**
 * O aditivo ou a renovação que foi apresentada e espera o aceite da empresa
 * (tarefa 4.11).
 *
 * Só existe quando a versão atual **não** é a original: o instrumento original
 * aguardando aceite é o contrato inteiro esperando, e a tela já diz isso pelo
 * status. Aqui o contrato vigora, e o que espera é a alteração — a tela precisa
 * dizer as duas coisas sem misturá-las.
 */
export type AditivoPendenteNaCentral = {
  id: string;
  numero: number;
  tipo: TipoVersaoContrato;
  tipoRotulo: string;
  alteracaoResumo: string | null;
  enviadaEm: string | null;
  documentoDisponivel: boolean;
  /** As condições que passam a valer **se** a empresa aceitar. */
  condicoes: CondicoesDoContrato;
};

export type FichaContratoCentral = {
  contrato: ContratoResumido;
  /**
   * As condições da versão atual. Com aditivo pendente, elas são as da versão
   * **proposta** — e aí `aditivoPendente` traz as mesmas, `condicoesVigentes`
   * traz as que valem hoje, e a tela é obrigada a distinguir as duas.
   */
  condicoes: CondicoesDoContrato | null;
  /** O aditivo apresentado que espera aceite. `null` quando não há. */
  aditivoPendente: AditivoPendenteNaCentral | null;
  /** As condições em vigor hoje, quando a versão atual ainda não vale. */
  condicoesVigentes: CondicoesDoContrato | null;
  /** O número da versão em vigor hoje, para a tela nomeá-la. */
  versaoVigenteNumero: number | null;
  /** Id da versão atual, para o formulário de aceite e para o arquivo. */
  versaoAtualId: string | null;
  /** Da versão atual para a original. Corta em `LIMITE_VERSOES_CONTRATO`. */
  versoes: VersaoDoContrato[];
  versoesTotal: number;
  /** Evidência do aceite da versão atual, quando já houve um. */
  aceite: EvidenciaAceite | null;
  /** Esta pessoa tem `contrato.aceitar`? */
  podeAceitar: boolean;
};

type LinhaVersao = {
  id: string;
  numero: number;
  atual: number;
  tipo: string;
  alteracao_resumo: string | null;
  exige_aceite: number;
  enviada_em: string | null;
  documento_sha256: string | null;
  prazo_meses: number | null;
  fidelidade_meses: number | null;
  pagamento_periodicidade: string;
  pagamento_dia_vencimento: number | null;
  pagamento_condicoes: string | null;
  reajuste_indice: string;
  reajuste_periodicidade_meses: number | null;
  reajuste_observacao: string | null;
  escopo: string | null;
  observacoes: string | null;
};

type LinhaAceite = {
  id: string;
  versao_id: string;
  usuario_nome: string;
  usuario_email: string;
  aceito_em: string;
  declaracao: string;
  origem: string;
  registrado_por_nome: string | null;
  ip: string | null;
  documento_sha256: string;
};

/** As dez condições de uma versão, na forma que a tela lê. */
function condicoesDaVersao(linha: LinhaVersao): CondicoesDoContrato {
  return {
    prazoMeses: linha.prazo_meses,
    fidelidadeMeses: linha.fidelidade_meses,
    pagamentoPeriodicidade: linha.pagamento_periodicidade,
    pagamentoDiaVencimento: linha.pagamento_dia_vencimento,
    pagamentoCondicoes: linha.pagamento_condicoes,
    reajusteIndice: linha.reajuste_indice,
    reajustePeriodicidadeMeses: linha.reajuste_periodicidade_meses,
    reajusteObservacao: linha.reajuste_observacao,
    escopo: linha.escopo,
    observacoes: linha.observacoes,
  };
}

function montarEvidencia(linha: LinhaAceite): EvidenciaAceite {
  const origem = origemAceite(linha.origem);
  return {
    id: linha.id,
    usuarioNome: linha.usuario_nome,
    usuarioEmail: linha.usuario_email,
    aceitoEm: dataHoraBR(linha.aceito_em),
    declaracao: linha.declaracao,
    origem,
    origemRotulo: ROTULO_ORIGEM_ACEITE[origem],
    registradoPorNome: linha.registrado_por_nome,
    // O `user_agent` fica fora da tela de propósito: é evidência técnica para
    // quem audita, não informação que ajude a pessoa a entender o próprio
    // aceite, e ele entra no comprovante, que é o documento probatório.
    ip: linha.ip,
    documentoSha256: linha.documento_sha256,
  };
}

/**
 * A ficha de um contrato. `null` quando ele não existe, foi excluído, é
 * rascunho da Flex, é de outra empresa ou o id é lixo — a tela responde a mesma
 * coisa nos cinco casos, porque distinguir "não existe" de "existe e não é seu"
 * é o que vaza quais ids existem (D-104).
 */
export function meuContrato(
  db: Banco,
  ctx: Contexto,
  contratoId: string,
): FichaContratoCentral | null {
  const orgId = guardar(ctx);
  if (typeof contratoId !== 'string' || contratoId === '') return null;

  const linha = db.one<LinhaLista>(
    `${SELECT_CONTRATOS} AND c.status <> 'RASCUNHO' AND c.id = ?`,
    [orgId, orgId, orgId, contratoId],
  );
  if (!linha) return null;

  const contrato = montarResumo(linha);

  const versoes = db.query<LinhaVersao>(
    `SELECT id, numero, atual, tipo, alteracao_resumo, exige_aceite, enviada_em,
            documento_sha256, prazo_meses, fidelidade_meses, pagamento_periodicidade,
            pagamento_dia_vencimento, pagamento_condicoes, reajuste_indice,
            reajuste_periodicidade_meses, reajuste_observacao, escopo, observacoes
       FROM contrato_versoes
      WHERE contrato_id = ? AND organization_id = ?
      ORDER BY numero DESC
      LIMIT ?`,
    [contratoId, orgId, LIMITE_VERSOES_CONTRATO],
  );

  const versoesTotal = db.one<{ total: number }>(
    'SELECT COUNT(*) AS total FROM contrato_versoes WHERE contrato_id = ? AND organization_id = ?',
    [contratoId, orgId],
  );

  // Os aceites de todas as versões mostradas, de uma vez: uma consulta por
  // versão dentro do laço seria o mesmo recorte repetido N vezes.
  const aceites = new Map<string, EvidenciaAceite>();
  if (versoes.length > 0) {
    const vagas = versoes.map(() => '?').join(', ');
    const linhasAceite = db.query<LinhaAceite>(
      `SELECT id, versao_id, usuario_nome, usuario_email, aceito_em, declaracao, origem,
              registrado_por_nome, ip, documento_sha256
         FROM aceites
        WHERE organization_id = ? AND contrato_id = ? AND versao_id IN (${vagas})
        ORDER BY aceito_em ASC, id ASC`,
      [orgId, contratoId, ...versoes.map((versao) => versao.id)],
    );
    // O **primeiro** aceite de cada versão, pelo mesmo motivo do `MIN` da
    // lista. `has` antes de `set`, em vez de sobrescrever: assim é a ordem da
    // consulta que decide, e não a última linha lida.
    for (const aceite of linhasAceite) {
      if (!aceites.has(aceite.versao_id)) aceites.set(aceite.versao_id, montarEvidencia(aceite));
    }
  }

  const atual = versoes.find((versao) => versao.atual === 1) ?? null;

  // O aditivo pendente é a versão atual quando ela espera aceite e **não** é a
  // original (tarefa 4.11). A versão em vigor é a última abaixo dela que foi
  // apresentada e aceita — ou que dispensou aceite. As duas são lidas da lista
  // já carregada, que vem em ordem decrescente de número: o primeiro achado é o
  // maior número que satisfaz a condição.
  const pendente = atual && contrato.aguardaAceite && atual.tipo !== 'ORIGINAL' ? atual : null;
  const vigente = pendente
    ? versoes.find(
        (versao) =>
          versao.numero < pendente.numero &&
          versao.enviada_em !== null &&
          (versao.exige_aceite === 0 || aceites.has(versao.id)),
      ) ?? null
    : null;

  return {
    contrato,
    condicoes: atual ? condicoesDaVersao(atual) : null,
    aditivoPendente: pendente
      ? {
          id: pendente.id,
          numero: pendente.numero,
          tipo: tipoVersao(pendente.tipo),
          tipoRotulo: ROTULO_TIPO_VERSAO_CONTRATO[tipoVersao(pendente.tipo)],
          alteracaoResumo: pendente.alteracao_resumo,
          enviadaEm: pendente.enviada_em ? dataHoraBR(pendente.enviada_em) : null,
          documentoDisponivel: pendente.documento_sha256 !== null,
          condicoes: condicoesDaVersao(pendente),
        }
      : null,
    condicoesVigentes: vigente ? condicoesDaVersao(vigente) : null,
    versaoVigenteNumero: vigente?.numero ?? null,
    versaoAtualId: atual?.id ?? null,
    versoes: versoes.map((versao) => {
      const tipo = tipoVersao(versao.tipo);
      return {
        id: versao.id,
        numero: versao.numero,
        atual: versao.atual === 1,
        tipo,
        tipoRotulo: ROTULO_TIPO_VERSAO_CONTRATO[tipo],
        alteracaoResumo: versao.alteracao_resumo,
        exigeAceite: versao.exige_aceite === 1,
        enviadaEm: versao.enviada_em ? dataHoraBR(versao.enviada_em) : null,
        documentoDisponivel: versao.documento_sha256 !== null,
        aceite: aceites.get(versao.id) ?? null,
      };
    }),
    versoesTotal: versoesTotal?.total ?? versoes.length,
    aceite: atual ? aceites.get(atual.id) ?? null : null,
    podeAceitar: pode(ctx, PERMISSAO_ACEITE),
  };
}
