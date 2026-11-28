/**
 * Documentos da empresa na Central (seção 5.2, quarto ao sexto item; tarefa 4.7).
 *
 * ---------------------------------------------------------------------------
 * Por que esta tela não é o passo de documentos do cadastro
 * ---------------------------------------------------------------------------
 * O passo do cadastro (`/central/cadastro/documentos`, seção 4.4) pertence ao
 * processo de admissão: só existe enquanto há cadastro em preenchimento, vive
 * dentro da trilha de passos e é recortado pelo cadastro aberto (D-261). Esta
 * tela é a pasta da empresa: responde pela organização inteira, dura depois da
 * aprovação e é onde a empresa envia documento adicional, substitui o que foi
 * recusado e consulta o que já aconteceu com cada arquivo.
 *
 * A lista é a mesma montagem (`gruposDeDocumentos`), com outro recorte. Duas
 * montagens seriam duas noções de "qual é o estado deste tipo", e a pessoa
 * veria um documento aprovado numa tela e ausente na outra.
 *
 * ---------------------------------------------------------------------------
 * O que é "histórico de alterações e solicitações"
 * ---------------------------------------------------------------------------
 * Duas coisas distintas, e a tela as separa:
 *
 *  * **solicitações** são os pedidos de complementação documental que a equipe
 *    abriu (`lead_pendencias`, tipo `DOCUMENTO`), com o que foi pedido, o prazo
 *    e em que pé está. Vêm de `complementacoesDaCentral`;
 *  * **alterações** são o que aconteceu com os arquivos: envio de versão e
 *    decisão da Flex. Saem de um recorte de `audit_log` — só a organização da
 *    sessão, só estas duas ações, sem e-mail nem IP de ator e sem ação interna
 *    da Flex. É o mesmo desenho de `historicoDeContatos`.
 *
 * ---------------------------------------------------------------------------
 * Guarda e recorte
 * ---------------------------------------------------------------------------
 * Toda função exportada confere por conta própria (D-250, D-252): escopo
 * `CLIENTE` — a equipe da Flex lê documento pela análise, no Painel — mais
 * `documento.ler`, a mesma chave que `gruposDeDocumentos` e
 * `documentosDaOrganizacao` exigem. Nome de arquivo e motivo de recusa não saem
 * daqui sem isso. A organização vem da sessão, nunca da requisição.
 */
import { exigirEscopo, exigirPermissao, pode } from '../auth/rbac.ts';
import type { ChavePermissao } from '../auth/permissoes.ts';
import type { Banco, Parametro } from '../db/driver.ts';
import { repositorio } from '../db/repositorio.ts';
import { dataHoraBR } from '../dominio/formato.ts';
import { orgIdObrigatorio, type Contexto } from '../tenant/contexto.ts';
import {
  contagensDosGrupos,
  gruposDeDocumentos,
  type GrupoDocumento,
} from '../cadastro/visao-documentos.ts';
import {
  complementacoesDaCentral,
  type ComplementacaoVisivel,
} from '../cadastro/complementacao.ts';
import { ACAO_DOCUMENTO } from '../documentos/upload.ts';

/**
 * Rota da tela. Reexportada de `lib/documentos/acesso.ts`, onde mora junto das
 * outras rotas de documento: a rota do arquivo precisa dela para saber para
 * onde voltar, e importar este módulo de lá arrastaria o repositório, os
 * grupos e a complementação para dentro do manipulador HTTP.
 */
export { ROTA_DOCUMENTOS_CENTRAL } from '../documentos/acesso.ts';

/** A mesma chave em toda leitura daqui. Tipada, como na irmã do cadastro. */
const PERMISSAO_LEITURA: ChavePermissao = 'documento.ler';

/**
 * Decisão documental da Flex, na trilha.
 *
 * A constante é repetida aqui em vez de importada de `lib/documentos/analise.ts`
 * pelo mesmo motivo de `visao-documentos.ts`: o módulo de análise é do
 * backoffice (ele escreve decisão, abre pendência e move o lead) e não entra na
 * árvore da Central por causa de uma string.
 */
const ACAO_DECISAO_DOCUMENTAL = 'documento.analise.decidida';

export type ItemDoHistoricoDeDocumento = {
  id: string;
  /** Data e hora em texto de Brasília. */
  quando: string;
  /** `true` quando a linha é um envio da empresa; `false` quando é decisão da Flex. */
  envio: boolean;
  /** Nome do tipo de documento, ou `null` quando o tipo saiu do catálogo. */
  tipo: string | null;
  /** Título do dossiê, em tipo que aceita vários arquivos. */
  titulo: string | null;
  /** Número da versão tocada, quando a trilha o conhece. */
  versao: number | null;
  /** O que a decisão passou a dizer: `APROVADO`, `RECUSADO`, `REENVIAR`. */
  decisao: string | null;
  /** Quem fez: a pessoa da empresa, no envio; a equipe Flex, na decisão. */
  autor: string | null;
};

export type MeusDocumentos = {
  grupos: GrupoDocumento[];
  obrigatoriosFaltando: number;
  enviados: number;
  exigindoAcao: number;
  /** Tem `documento.enviar`? A lista fica em leitura quando não. */
  podeEnviar: boolean;
  /** Pedidos de documento que a equipe abriu, do mais urgente ao encerrado. */
  solicitacoes: ComplementacaoVisivel[];
  historico: ItemDoHistoricoDeDocumento[];
  historicoTotal: number;
};

/**
 * Recorte do histórico: a empresa da sessão, e duas ações.
 *
 * O envio é uma linha só. A decisão, não: `registrarAlteracao` grava **uma
 * linha por campo** (`lib/auditoria.ts`), e `analisarDocumento` compara três —
 * `decisao`, `motivo` e `nota_interna`. Sem o `campo = 'decisao'`, uma recusa
 * viraria três alterações na tela, o total mentiria sobre o corte, e a nota
 * interna da Flex — recado entre colegas, que nunca sai do Painel — entraria
 * no modelo de dados desta leitura.
 */
const CAMPO_DA_DECISAO = 'decisao';

function parametrosDoHistorico(ctx: Contexto): Parametro[] {
  return [orgIdObrigatorio(ctx), ACAO_DOCUMENTO.enviado, ACAO_DECISAO_DOCUMENTAL, CAMPO_DA_DECISAO];
}

/** O mesmo `WHERE` na listagem e na contagem: total maior que a lista mente. */
const ONDE_HISTORICO = `a.organization_id = ?
        AND (a.acao = ? OR (a.acao = ? AND a.campo = ?))`;

/** Quantas linhas o histórico mostra de uma vez. A tela diz o corte. */
export const LIMITE_HISTORICO_DOCUMENTOS = 20;

/** Quantas linhas de trilha documental a empresa tem. Mesmo recorte da lista. */
export function totalDoHistoricoDeDocumentos(db: Banco, ctx: Contexto): number {
  exigirEscopo(ctx, 'CLIENTE');
  exigirPermissao(ctx, PERMISSAO_LEITURA);

  const linha = repositorio(db, ctx).consultaCrua<{ total: number }>(
    `SELECT COUNT(*) AS total
       FROM audit_log a
      WHERE ${ONDE_HISTORICO}`,
    parametrosDoHistorico(ctx),
    { tabela: 'audit_log' },
  )[0];

  return Number(linha?.total ?? 0);
}

/**
 * O que aconteceu com os arquivos da empresa (seção 5.2, "histórico de
 * alterações").
 *
 * As duas ações gravam `entidade_id` da versão, então o tipo e o título vêm de
 * uma junção com `documento_versoes` e `documentos`, e não de um campo da
 * trilha: o nome do tipo pode ter sido editado no catálogo depois, e o que a
 * pessoa precisa ler é o nome de agora. A junção repete o recorte por empresa
 * (`d.organization_id = a.organization_id`) para que nem um `entidade_id`
 * trocado à mão traga documento de outra empresa.
 *
 * `valor_novo` da decisão é o estado que a versão passou a ter — é o campo que
 * `registrarAlteracao` grava na decisão documental.
 */
export function historicoDeDocumentos(
  db: Banco,
  ctx: Contexto,
  limite = LIMITE_HISTORICO_DOCUMENTOS,
): ItemDoHistoricoDeDocumento[] {
  exigirEscopo(ctx, 'CLIENTE');
  exigirPermissao(ctx, PERMISSAO_LEITURA);

  const linhas = repositorio(db, ctx).consultaCrua<{
    id: string;
    ocorrido_em: string;
    acao: string;
    valor_novo: string | null;
    ator_nome: string | null;
    numero: number | null;
    titulo: string | null;
    tipo_nome: string | null;
  }>(
    `SELECT a.id, a.ocorrido_em, a.acao, a.valor_novo, a.ator_nome,
            v.numero, d.titulo, t.nome AS tipo_nome
       FROM audit_log a
       LEFT JOIN documento_versoes v
         ON v.id = a.entidade_id AND v.organization_id = a.organization_id
       LEFT JOIN documentos d
         ON d.id = v.documento_id AND d.organization_id = a.organization_id
       LEFT JOIN tipos_documento t ON t.id = d.tipo_documento_id
      WHERE ${ONDE_HISTORICO}
      ORDER BY a.ocorrido_em DESC, a.id DESC
      LIMIT ?`,
    [...parametrosDoHistorico(ctx), limite],
    { tabela: 'audit_log' },
  );

  return linhas.map((linha) => ({
    id: String(linha.id),
    quando: dataHoraBR(String(linha.ocorrido_em)),
    envio: linha.acao === ACAO_DOCUMENTO.enviado,
    tipo: linha.tipo_nome ?? null,
    titulo: linha.titulo ?? null,
    versao: linha.numero === null ? null : Number(linha.numero),
    decisao: linha.acao === ACAO_DOCUMENTO.enviado ? null : (linha.valor_novo ?? null),
    autor: linha.ator_nome ?? null,
  }));
}

/**
 * A pasta de documentos da empresa da sessão, inteira.
 *
 * Sem recorte por cadastro, de propósito: aqui a pergunta é "quais documentos a
 * minha empresa tem na Flex", e um arquivo enviado num cadastro anterior
 * continua sendo documento da empresa.
 */
export function meusDocumentos(db: Banco, ctx: Contexto): MeusDocumentos {
  exigirEscopo(ctx, 'CLIENTE');
  exigirPermissao(ctx, PERMISSAO_LEITURA);

  const grupos = gruposDeDocumentos(db, ctx);
  // Só os pedidos de documento: pedido de informação se responde no cadastro, e
  // mostrá-lo aqui mandaria a pessoa procurar um arquivo que ninguém pediu.
  // `complementacoesDaCentral` exige `cadastro.ler`, que não é a chave desta
  // tela; quem não a tem vê os documentos sem a lista de pedidos, em vez de
  // receber um erro.
  const solicitacoes = pode(ctx, 'cadastro.ler')
    ? complementacoesDaCentral(db, ctx).filter((item) => item.tipo === 'DOCUMENTO')
    : [];

  return {
    grupos,
    ...contagensDosGrupos(grupos),
    podeEnviar: pode(ctx, 'documento.enviar'),
    solicitacoes,
    historico: historicoDeDocumentos(db, ctx),
    historicoTotal: totalDoHistoricoDeDocumentos(db, ctx),
  };
}
