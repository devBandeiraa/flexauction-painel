/**
 * O que a tela do construtor de proposta lê (tarefa 3.11b, seção 6.4).
 *
 * `montagemDaProposta` já entrega proposta, versão aberta, itens, os dois
 * totais e as pendências. O que falta para a tela é o entorno: de que empresa
 * é, de que cadastro nasceu, quem conduz, quem criou — e as versões anteriores,
 * que a seção 6.4 pede ("manter histórico de versões e condições anteriores").
 *
 * Duas funções, como em `ficha-cliente.ts` e `ficha-interessado.ts`: uma que
 * confirma a proposta e devolve só a organização dona, para as escritas, e a
 * leitura inteira, para a página.
 */
import type { Banco } from '../db/driver.ts';
import type { Contexto } from '../tenant/contexto.ts';
import { exigirEscopo, exigirTodas } from '../auth/rbac.ts';
import {
  montagemDaProposta,
  type ItemMontado,
  type MontagemDaProposta,
  type PendenciaDeMontagem,
  type TotaisDaVersao,
  type VersaoBruta,
} from './montagem.ts';
import {
  eDecisaoVersaoProposta,
  eStatusProposta,
  type DecisaoVersaoProposta,
  type StatusProposta,
} from '../dominio/proposta.ts';

export type { ItemMontado, PendenciaDeMontagem, TotaisDaVersao };

/**
 * Permissões desta leitura, as mesmas de `montagemDaProposta` (D-209): toda
 * linha desta tela carrega valor, então `preco.ler` não é opcional.
 */
const PERMISSOES_LER = ['proposta.ler', 'preco.ler'] as const;

/**
 * A proposta e a empresa dona dela, confirmadas pelo porteiro do backoffice.
 *
 * Existe pelo mesmo motivo de `organizacaoDoLead`: as escritas precisam
 * exatamente disto e de nada mais — o id confirmado e a organização dona. Com
 * ela em mãos, `montagem.ts` faz a conferência por `escopoDeDados` e grava.
 *
 * **Esta consulta não filtra por organização, e é deliberado.** Ela é o passo
 * que *descobre* a organização: a tela abre por `/admin/propostas/<id>`, sem
 * empresa na URL, e pedir a empresa no formulário criaria exatamente o campo
 * que D-100 proíbe — um id de organização vindo do navegador. A conferência de
 * alcance acontece logo depois, em `escopoDeDados`, com o valor lido daqui.
 *
 * Ela é segura porque não devolve dado de cliente nenhum (dois ids e um
 * estado) e porque `exigirEscopo(ctx, 'FLEX')` já barrou toda sessão de
 * Central antes da consulta: nenhuma sessão de empresa chega a esta linha.
 */
export function propostaEOrganizacao(
  db: Banco,
  ctx: Contexto,
  propostaId: string,
): { id: string; organizationId: string; status: StatusProposta } | null {
  exigirEscopo(ctx, 'FLEX');
  exigirTodas(ctx, PERMISSOES_LER);
  // Precisa ser texto: um número ou objeto vindo da URL viraria parâmetro de
  // tipo inesperado no driver, e o erro apareceria longe daqui.
  if (typeof propostaId !== 'string' || propostaId === '') return null;
  const linha = db.one<{ id: string; organization_id: string; status: string }>(
    'SELECT id, organization_id, status FROM propostas WHERE id = ? AND excluido_em IS NULL',
    [propostaId],
  );
  if (!linha) return null;
  // Status fora do catálogo levanta em vez de ser normalizado, mesmo critério
  // de `propostaDaEquipe`: quem chama aqui está a um passo de escrever, e
  // escrever sobre uma linha que o domínio não entende é como dado corrompido
  // se espalha.
  if (!eStatusProposta(linha.status)) {
    throw new Error(`Status de proposta desconhecido no banco: ${String(linha.status)}`);
  }
  return { id: linha.id, organizationId: linha.organization_id, status: linha.status };
}

/** O ciclo da versão atual, como o painel de ações o lê. */
export type CicloDaVersao = {
  versaoId: string;
  numero: number;
  congeladaEm: string | null;
  enviadaEm: string | null;
  enviadaPorNome: string | null;
  decisao: DecisaoVersaoProposta | null;
  decididaEm: string | null;
  decididaPorNome: string | null;
  decisaoMotivo: string | null;
  validaAte: string | null;
  /**
   * O documento da versão apresentada (tarefa 3.12b): quando foi gerado e o
   * sha256 do arquivo guardado. A **chave** do objeto não sai daqui: ela é
   * caminho de armazenamento privado, e nenhuma tela precisa dela — abrir o
   * arquivo será rota própria, com link assinado.
   */
  documentoGeradoEm: string | null;
  documentoSha256: string | null;
};

/**
 * As colunas de evidência da versão atual.
 *
 * Consulta por id de versão, com a organização no `WHERE`: a versão já veio da
 * montagem, que filtrou por empresa, e repetir o filtro aqui é o hábito que
 * impede uma leitura futura de escapar do recorte.
 */
function cicloDaVersao(db: Banco, orgId: string, versao: VersaoBruta): CicloDaVersao {
  const linha = db.one<{
    enviada_por_nome: string | null;
    decidida_em: string | null;
    decidida_por_nome: string | null;
    decisao_motivo: string | null;
    documento_gerado_em: string | null;
    documento_sha256: string | null;
  }>(
    `SELECT enviada_por_nome, decidida_em, decidida_por_nome, decisao_motivo,
            documento_gerado_em, documento_sha256
       FROM proposta_versoes WHERE id = ? AND organization_id = ?`,
    [versao.id, orgId],
  );
  // Decisão fora do catálogo levanta em vez de virar texto na tela: é o mesmo
  // critério do status da proposta, e um desfecho que o domínio não entende
  // faria o painel oferecer a ação errada.
  if (versao.decisao !== null && !eDecisaoVersaoProposta(versao.decisao)) {
    throw new Error(`Decisão de versão desconhecida no banco: ${String(versao.decisao)}`);
  }
  return {
    versaoId: versao.id,
    numero: versao.numero,
    congeladaEm: versao.congelada_em,
    enviadaEm: versao.enviada_em,
    enviadaPorNome: linha?.enviada_por_nome ?? null,
    decisao: versao.decisao,
    decididaEm: linha?.decidida_em ?? null,
    decididaPorNome: linha?.decidida_por_nome ?? null,
    decisaoMotivo: linha?.decisao_motivo ?? null,
    validaAte: versao.valida_ate,
    documentoGeradoEm: linha?.documento_gerado_em ?? null,
    documentoSha256: linha?.documento_sha256 ?? null,
  };
}

/** Uma versão anterior, como a tela a lista. */
export type VersaoAnterior = {
  id: string;
  numero: number;
  congeladaEm: string | null;
  enviadaEm: string | null;
  decisao: string | null;
  itens: number;
  unicaCentavos: number;
  mensalCentavos: number;
};

export type VisaoProposta = MontagemDaProposta & {
  /** A empresa dona. O nome que a tela mostra, e o id para o link da ficha. */
  empresa: { id: string; nome: string; status: string };
  /**
   * O ciclo da versão atual (tarefa 3.12): quem apresentou, quando, e qual foi
   * a resposta da empresa.
   *
   * Vem em consulta própria, e não em `VersaoBruta`, porque são colunas de
   * **evidência** e não de montagem: `montagem.ts` nunca as lê para decidir o
   * que gravar, e carregá-las ali faria o tipo da versão crescer para todo
   * mundo por causa de um painel só. `null` em proposta sem versão nenhuma.
   */
  ciclo: CicloDaVersao | null;
  /** O cadastro de origem, quando há. Proposta de renovação nasce sem. */
  lead: { id: string; protocolo: string | null; status: string } | null;
  responsavel: { id: string; nome: string } | null;
  autor: { id: string; nome: string } | null;
  /** Versões fora da atual, da mais nova para a mais velha. */
  anteriores: VersaoAnterior[];
};

/**
 * A leitura inteira da tela. `null` quando a proposta não existe, foi
 * excluída, ou o id é lixo — a tela responde a mesma coisa nos três casos,
 * porque distinguir "não existe" de "existe e você não devia saber" é o que
 * vaza quais ids existem (D-104).
 */
export function visaoDaProposta(
  db: Banco,
  ctx: Contexto,
  propostaId: string,
  agora = new Date(),
): VisaoProposta | null {
  const alvo = propostaEOrganizacao(db, ctx, propostaId);
  if (!alvo) return null;

  const montagem = montagemDaProposta(db, ctx, alvo.id, alvo.organizationId, agora);
  // `null` aqui depois de `propostaEOrganizacao` ter achado a linha só
  // aconteceria com a proposta sendo excluída entre as duas consultas. A tela
  // responde 404, que é o certo: ela foi excluída.
  if (!montagem) return null;

  const empresa = db.one<{ id: string; nome: string; status: string }>(
    `SELECT id, COALESCE(NULLIF(nome_fantasia, ''), razao_social) AS nome, status
       FROM organizations WHERE id = ? AND excluido_em IS NULL`,
    [alvo.organizationId],
  );

  const lead = montagem.proposta.lead_id
    ? db.one<{ id: string; protocolo: string | null; status: string }>(
        `SELECT id, protocolo, status FROM leads
          WHERE id = ? AND organization_id = ? AND excluido_em IS NULL`,
        [montagem.proposta.lead_id, alvo.organizationId],
      )
    : null;

  return {
    ...montagem,
    /**
     * `proposta` e `versao` **copiadas**, e não repassadas como vieram.
     *
     * Linha de `node:sqlite` tem protótipo `null`, e esta visão atravessa a
     * fronteira para `ConstrutorProposta`, que é `'use client'`. Sem a cópia o
     * Next recusa a página inteira com "Only plain objects... can be passed to
     * Client Components", e o 500 **não aparece em teste nenhum** — só no
     * navegador, porque é a serialização do payload que falha. É a terceira
     * aparição desta classe de defeito no projeto (D-111 e o `.map` de
     * `responsaveisPossiveis`), e a primeira em que ela derruba a rota.
     *
     * O espalhamento basta: ele produz objeto com protótipo `Object`, e os
     * valores são todos primitivos ou nulos.
     */
    proposta: { ...montagem.proposta },
    versao: montagem.versao ? { ...montagem.versao } : null,
    // `.map`/objeto novo e não a linha crua, pelo mesmo motivo.
    empresa: empresa
      ? { id: empresa.id, nome: empresa.nome, status: empresa.status }
      : // Empresa excluída com proposta viva: a tela mostra o que sabe em vez
        // de 404, porque a proposta existe e o valor dela importa para a
        // conciliação. O nome diz o que houve.
        { id: alvo.organizationId, nome: 'Empresa excluída', status: 'EXCLUIDA' },
    lead: lead ? { id: lead.id, protocolo: lead.protocolo, status: lead.status } : null,
    ciclo: montagem.versao ? cicloDaVersao(db, alvo.organizationId, montagem.versao) : null,
    responsavel: pessoa(db, montagem.proposta.responsavel_user_id),
    autor: pessoa(db, montagem.proposta.criado_por_user_id),
    anteriores: versoesAnteriores(db, alvo.organizationId, alvo.id, montagem.versao?.id ?? null),
  };
}

function pessoa(db: Banco, userId: string | null): { id: string; nome: string } | null {
  if (!userId) return null;
  const linha = db.one<{ id: string; nome: string }>('SELECT id, nome FROM users WHERE id = ?', [
    userId,
  ]);
  // Usuário apagado do banco com proposta apontando para ele: a tela diz o
  // que sabe. Esconder a linha faria a proposta parecer sem responsável.
  return linha ? { id: linha.id, nome: linha.nome } : { id: userId, nome: 'Usuário removido' };
}

/**
 * As versões que não são a atual, com os totais de cada uma.
 *
 * Os totais vêm de `SUM(quantidade × valor_unitario_centavos)` no banco, e não
 * de `totaisDeItens`: carregar os itens de todas as versões para somá-los em
 * memória é trabalho proporcional ao histórico inteiro a cada abertura da
 * tela. A soma é a mesma porque é a mesma expressão — é o que a decisão 2 da
 * migração 013 garante ao exigir desconto negativo.
 *
 * `CAST(... AS REAL)` não entra: a soma é de inteiros e precisa continuar
 * inteira. `Number.isSafeInteger` confere o que voltou, pelo mesmo motivo de
 * `somaSegura` — acima de 2^63 o SQLite promove inteiro a ponto flutuante em
 * silêncio.
 */
function versoesAnteriores(
  db: Banco,
  orgId: string,
  propostaId: string,
  versaoAtualId: string | null,
): VersaoAnterior[] {
  const linhas = db.query<{
    id: string;
    numero: number;
    congelada_em: string | null;
    enviada_em: string | null;
    decisao: string | null;
    itens: number;
    unica: number | null;
    mensal: number | null;
  }>(
    `SELECT v.id, v.numero, v.congelada_em, v.enviada_em, v.decisao,
            COUNT(i.id) AS itens,
            SUM(CASE WHEN i.recorrencia = 'UNICA'
                     THEN i.quantidade * i.valor_unitario_centavos END) AS unica,
            SUM(CASE WHEN i.recorrencia = 'MENSAL'
                     THEN i.quantidade * i.valor_unitario_centavos END) AS mensal
       FROM proposta_versoes v
       LEFT JOIN proposta_itens i ON i.versao_id = v.id
      WHERE v.proposta_id = ? AND v.organization_id = ?
        AND (? IS NULL OR v.id <> ?)
      GROUP BY v.id
      ORDER BY v.numero DESC`,
    [propostaId, orgId, versaoAtualId, versaoAtualId],
  );
  return linhas.map((l) => {
    const unica = Number(l.unica ?? 0);
    const mensal = Number(l.mensal ?? 0);
    if (!Number.isSafeInteger(unica) || !Number.isSafeInteger(mensal)) {
      throw new Error(`Total de versão de proposta fora do inteiro exato: ${l.id}`);
    }
    return {
      id: l.id,
      numero: l.numero,
      congeladaEm: l.congelada_em,
      enviadaEm: l.enviada_em,
      decisao: l.decisao,
      itens: Number(l.itens ?? 0),
      unicaCentavos: unica,
      mensalCentavos: mensal,
    };
  });
}

// ---------------------------------------------------------------------------
// As propostas de um cadastro
// ---------------------------------------------------------------------------

/** Uma proposta do cadastro, como a ficha do interessado a lista. */
export type PropostaDoLead = {
  id: string;
  codigo: string;
  titulo: string;
  status: StatusProposta;
  versao: number | null;
  congelada: boolean;
  unicaCentavos: number;
  mensalCentavos: number;
  criadoEm: string;
};

/**
 * As propostas de um cadastro, para a ficha do interessado.
 *
 * Existe porque sem ela a proposta criada fica **inalcançável**: a tela do
 * construtor abre por id, e não há lista de propostas até a tarefa 3.12. Quem
 * criasse uma proposta, saísse da tela e voltasse à ficha não teria caminho de
 * volta — a proposta existiria no banco e em lugar nenhum da interface.
 *
 * Os totais são da **versão atual** de cada proposta, somados no banco pela
 * mesma expressão da leitura da tela. `exigirTodas` aqui também: a lista mostra
 * valor, então quem não tem `preco.ler` não a recebe — a ficha confere antes de
 * chamar e diz o que falta.
 */
export function propostasDoLead(
  db: Banco,
  ctx: Contexto,
  leadId: string,
  organizacao: string,
): PropostaDoLead[] {
  exigirEscopo(ctx, 'FLEX');
  exigirTodas(ctx, PERMISSOES_LER);
  if (typeof leadId !== 'string' || leadId === '') return [];

  const linhas = db.query<{
    id: string;
    codigo: string;
    titulo: string;
    status: string;
    numero: number | null;
    congelada_em: string | null;
    unica: number | null;
    mensal: number | null;
    criado_em: string;
  }>(
    `SELECT p.id, p.codigo, p.titulo, p.status, p.criado_em,
            v.numero, v.congelada_em,
            SUM(CASE WHEN i.recorrencia = 'UNICA'
                     THEN i.quantidade * i.valor_unitario_centavos END) AS unica,
            SUM(CASE WHEN i.recorrencia = 'MENSAL'
                     THEN i.quantidade * i.valor_unitario_centavos END) AS mensal
       FROM propostas p
       LEFT JOIN proposta_versoes v
              ON v.proposta_id = p.id AND v.organization_id = p.organization_id AND v.atual = 1
       LEFT JOIN proposta_itens i ON i.versao_id = v.id
      WHERE p.lead_id = ? AND p.organization_id = ? AND p.excluido_em IS NULL
      GROUP BY p.id
      ORDER BY p.criado_em DESC`,
    [leadId, organizacao],
  );

  return linhas.map((l) => {
    if (!eStatusProposta(l.status)) {
      throw new Error(`Status de proposta desconhecido no banco: ${String(l.status)}`);
    }
    const unica = Number(l.unica ?? 0);
    const mensal = Number(l.mensal ?? 0);
    if (!Number.isSafeInteger(unica) || !Number.isSafeInteger(mensal)) {
      throw new Error(`Total de proposta fora do inteiro exato: ${l.id}`);
    }
    return {
      id: l.id,
      codigo: l.codigo,
      titulo: l.titulo,
      status: l.status,
      versao: l.numero,
      congelada: Boolean(l.congelada_em),
      unicaCentavos: unica,
      mensalCentavos: mensal,
      criadoEm: l.criado_em,
    };
  });
}
