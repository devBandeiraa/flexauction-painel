/**
 * Aditivos e novas versões do contrato (tarefa 4.11, seções 5.4 e 6.4).
 *
 * Três coisas moram aqui, e as três são a mesma frase vista de ângulos
 * diferentes: **a versão nova é negociação até a empresa aceitar.**
 *
 *   1. `abrirVersaoDoContrato` — abre a versão seguinte de um contrato vigente,
 *      a partir de uma proposta aceita, herdando as condições coluna por coluna
 *      (seção 6.4: sem redigitação). A versão nasce aberta: congelar, gerar o
 *      documento e apresentar continua sendo `enviarContrato`.
 *   2. `aceitePendenteDoContrato` — a versão atual foi apresentada, cobra
 *      aceite e ninguém deu. É a pendência que a Central mostra e a que bloqueia
 *      a etapa contratual.
 *   3. `etapaContratualLiberada` — a resposta única de "este contrato está
 *      formalizado agora?". O que o aceite muda em `contratos` mora em
 *      `vigencia.ts`, com as contas de vigência: no instrumento original ele
 *      ativa o contrato; no aditivo ele **não** mexe no estado, porque o
 *      contrato já vigora.
 *
 * ---------------------------------------------------------------------------
 * O contrato continua `ATIVO` enquanto o aditivo espera aceite
 * ---------------------------------------------------------------------------
 * É a decisão 3 de `014_contratos.sql`, dita por extenso: a amarra entre estado
 * e evidência vale no instante da transição, e um aditivo em negociação deixa o
 * contrato `ATIVO` com uma versão atual sem aceite — o estado legítimo de quem
 * negocia alteração enquanto o instrumento vigente continua valendo. Levar o
 * contrato de volta a `AGUARDANDO_ACEITE` pararia a cobrança da fase 5 e
 * cortaria o acesso ao produto (seção 5.7) por causa de uma negociação que a
 * empresa pode até recusar. Quem está pendente é a **versão**, não o contrato,
 * e é a versão que esta pendência nomeia.
 *
 * ---------------------------------------------------------------------------
 * O que o aceite pendente bloqueia
 * ---------------------------------------------------------------------------
 * `etapaContratualLiberada` é a resposta única à pergunta "este contrato está
 * formalizado agora?" (seção 5.4, último item). Ela é falsa enquanto a versão
 * atual espera o aceite obrigatório, e com ela falsa:
 *
 *   * não se abre outra versão (um aditivo por vez: dois instrumentos
 *     pendentes ao mesmo tempo e ninguém sabe o que a empresa aceitou);
 *   * a condição nova não vale — quem lê condição vigente lê a versão aceita;
 *   * o contrato não conta como formalizado para a liberação do produto, que a
 *     tarefa 4.13 lê junto com implantação e permissão individual.
 */
import type { Banco } from '../db/driver.ts';
import { repositorio } from '../db/repositorio.ts';
import { escopoDeDados, type Contexto } from '../tenant/contexto.ts';
import { exigirEscopo, exigirPermissao, exigirTodas } from '../auth/rbac.ts';
import { registrarAlteracao, registrarEvento } from '../auditoria.ts';
import { novoId } from '../dominio/id.ts';
import { eTipoVersaoContrato, type TipoVersaoContrato } from '../dominio/contrato.ts';
import {
  propostaDaEquipe,
  versaoAtual,
  type ContextoMontagem,
  type VersaoBruta,
} from '../propostas/montagem.ts';
import { instanteDoAto } from '../propostas/ciclo.ts';
import { COLUNAS_HERDADAS } from './conversao.ts';
import { autoriaDaSessao, contratoDaEquipe, type ContratoBruto } from './formalizacao.ts';

/** Verbo da trilha, no padrão `entidade.acao` da auditoria. */
export const ACAO_ADITIVO = {
  versaoAberta: 'contrato.versao.aberta',
  versaoRetirada: 'contrato.versao.retirada',
} as const;

/**
 * Teto de versões por contrato. Mesmo número que a ficha da Central mostra
 * (`LIMITE_VERSOES_CONTRATO`) e mesma razão do teto das propostas: contrato com
 * vinte aditivos é outro contrato, e um laço que insere versão sem teto é um
 * laço que enche a tabela.
 */
export const VERSOES_MAXIMAS_POR_CONTRATO = 20;

/**
 * Teto do resumo da alteração, reexportado de `estados-contrato.ts` — o módulo
 * sem nenhum import, de onde o formulário `'use client'` pode lê-lo sem puxar
 * `node:crypto` para o navegador (D-111). O servidor continua lendo-o daqui.
 */
export { LIMITE_RESUMO_ALTERACAO } from './estados-contrato.ts';
import { LIMITE_RESUMO_ALTERACAO } from './estados-contrato.ts';

/** Tipos que uma versão nova pode ter. `ORIGINAL` é só da conversão. */
export const TIPOS_VERSAO_NOVA: readonly TipoVersaoContrato[] = ['ADITIVO', 'RENOVACAO'];

export type MotivoFalhaAditivo =
  | 'contrato_inexistente'
  | 'contrato_nao_vigente'
  | 'versao_aberta_existente'
  | 'aceite_pendente'
  | 'versoes_demais'
  | 'tipo_invalido'
  | 'resumo_ausente'
  | 'resumo_longo'
  | 'proposta_inexistente'
  | 'proposta_nao_aceita'
  | 'versao_nao_aceita'
  | 'proposta_ja_usada'
  | 'dispensa_indevida';

export type MotivoFalhaRetirada =
  | 'contrato_inexistente'
  | 'contrato_nao_vigente'
  | 'versao_original'
  | 'versao_ja_aceita'
  | 'motivo_ausente'
  | 'motivo_longo'
  | 'autoria_invalida';

export type ResultadoRetirada =
  | {
      ok: true;
      contratoId: string;
      versaoRetiradaId: string;
      versaoVigenteId: string;
      numeroVigente: number;
    }
  | { ok: false; motivo: MotivoFalhaRetirada; campo?: string };

export type ResultadoAditivo =
  | { ok: true; contratoId: string; versaoId: string; numero: number; tipo: TipoVersaoContrato }
  | { ok: false; motivo: MotivoFalhaAditivo; campo?: string };

export type EntradaAditivo = {
  organizacao: string | null;
  contratoId: string;
  /** `ADITIVO` muda condição; `RENOVACAO` prorroga. */
  tipo: string;
  /** A proposta aceita que negociou a alteração. */
  propostaId: string;
  /** O que esta versão muda. A 014 exige, e com razão. */
  alteracaoResumo?: string | null;
  /**
   * A versão exige aceite novo da empresa? O padrão é sim — mudar obrigação sem
   * o "sim" da empresa é o que a seção 5.4 não admite. `false` existe para o
   * aditivo que não muda obrigação (correção de redação, troca de dado
   * cadastral), e a tela diz isso ao lado da caixa.
   */
  exigeAceite?: boolean;
};

/** A versão atual, no recorte que as regras daqui precisam. */
type VersaoCorrente = {
  id: string;
  numero: number;
  tipo: string;
  congelada_em: string | null;
  enviada_em: string | null;
  exige_aceite: number;
  prazo_meses: number | null;
};

/** Mesma guarda das irmãs: escrita que não achou a linha perdeu a corrida. */
function exigirUmaLinha(alteradas: number, tabela: string, id: string): void {
  if (alteradas !== 1) {
    throw new Error(
      `Escrita em ${tabela} não alcançou a linha ${id}: ela foi alterada ou apagada ` +
        'entre a leitura e a escrita. Releia e refaça.',
    );
  }
}

function limpar(valor: string | null | undefined): string | null {
  if (typeof valor !== 'string') return null;
  const texto = valor.trim();
  return texto === '' ? null : texto;
}

/**
 * A versão atual do contrato, sem permissão de preço.
 *
 * Não devolve condição comercial nenhuma — só o ciclo da versão e o prazo que o
 * cálculo da vigência usa —, e é por isso que a guarda é `contrato.ler`
 * sozinha, diferente de `versaoAtualDoContrato`, que entrega as condições
 * inteiras e por isso cobra `preco.ler` (D-248). Função interna: a guarda de
 * quem a chama vem antes, em cada chamada.
 */
function versaoCorrente(
  db: Banco,
  ctx: Contexto,
  contratoId: string,
  organizacao: string,
): VersaoCorrente | null {
  const linhas = repositorio(db, ctx).lista<VersaoCorrente>('contrato_versoes', {
    organizacao,
    onde: `contrato_id = ? AND atual = 1
           AND EXISTS (SELECT 1 FROM contratos c
                        WHERE c.id = contrato_versoes.contrato_id
                          AND c.organization_id = contrato_versoes.organization_id
                          AND c.excluido_em IS NULL)`,
    parametros: [contratoId],
    limite: 1,
  });
  return linhas[0] ?? null;
}

/** A versão apresentada que espera o aceite obrigatório da empresa. */
export type AceitePendente = {
  versaoId: string;
  numero: number;
  tipo: TipoVersaoContrato;
  /** `true` quando a versão pendente é aditivo ou renovação, não a original. */
  eAditivo: boolean;
};

/**
 * A versão atual espera aceite obrigatório?
 *
 * Guarda própria (D-250) e filtro por empresa no `WHERE` (D-252): a função é
 * lida pelas duas áreas — o Painel para saber se pode abrir outra versão, a
 * Central para pedir o aceite — e não empresta a permissão de quem a chama.
 * Devolve `null` quando não há pendência: versão em redação, versão que
 * dispensa aceite, versão já aceita, contrato morto ou contrato sem versão.
 */
export function aceitePendenteDoContrato(
  db: Banco,
  ctx: Contexto,
  contratoId: string,
  organizacao: string | null,
): AceitePendente | null {
  exigirPermissao(ctx, 'contrato.ler');
  const orgId = escopoDeDados(ctx, organizacao);
  const repo = repositorio(db, ctx);
  const contrato = repo.um<ContratoBruto>('contratos', contratoId, { organizacao: orgId });
  // Contrato que não existe, foi excluído ou chegou ao fim do ciclo não espera
  // aceite nenhum: rescindido e expirado não voltam a vigorar (gatilho da 014),
  // e rascunho não foi apresentado a ninguém.
  if (!contrato) return null;
  if (contrato.status === 'RASCUNHO') return null;
  if (contrato.status === 'EXPIRADO' || contrato.status === 'RESCINDIDO') return null;

  const versao = versaoCorrente(db, ctx, contratoId, orgId);
  if (!versao) return null;
  if (!versao.enviada_em || versao.exige_aceite !== 1) return null;

  const jaAceita = repo.contar('aceites', {
    organizacao: orgId,
    onde: 'versao_id = ?',
    parametros: [versao.id],
  });
  if (jaAceita > 0) return null;

  const tipo = eTipoVersaoContrato(versao.tipo) ? versao.tipo : 'ORIGINAL';
  return {
    versaoId: versao.id,
    numero: versao.numero,
    tipo,
    eAditivo: tipo !== 'ORIGINAL',
  };
}

/**
 * A etapa contratual está liberada? (seção 5.4, último item.)
 *
 * Verdadeiro só com contrato vigente **e** sem aceite obrigatório pendente. É a
 * resposta única da pergunta, e quem a lê não precisa saber por quê — a tarefa
 * 4.13 lê esta função junto com implantação liberada e permissão individual, e
 * nenhuma das três substitui as outras.
 */
export function etapaContratualLiberada(
  db: Banco,
  ctx: Contexto,
  contratoId: string,
  organizacao: string | null,
): boolean {
  exigirPermissao(ctx, 'contrato.ler');
  const orgId = escopoDeDados(ctx, organizacao);
  const contrato = repositorio(db, ctx).um<ContratoBruto>('contratos', contratoId, {
    organizacao: orgId,
  });
  if (!contrato || contrato.status !== 'ATIVO') return false;
  return aceitePendenteDoContrato(db, ctx, contratoId, orgId) === null;
}

/** Uma proposta aceita que ainda não virou versão de contrato nenhuma. */
export type PropostaParaAditivo = {
  id: string;
  codigo: string;
  titulo: string;
  versaoId: string;
  versaoNumero: number;
};

/**
 * As propostas aceitas da empresa que podem originar uma versão nova.
 *
 * Guarda própria com as duas leituras: a lista nomeia propostas, então
 * `proposta.ler` entra, e `contrato.ler` porque o critério é "ainda não virou
 * contrato". Preço não sai daqui — nem total, nem item —, então `preco.ler`
 * fica fora de propósito: a tela que escolhe a origem do aditivo não publica
 * valor nenhum.
 */
export function propostasParaAditivo(
  db: Banco,
  ctx: Contexto,
  organizacao: string | null,
): PropostaParaAditivo[] {
  exigirEscopo(ctx, 'FLEX');
  exigirTodas(ctx, ['contrato.ler', 'proposta.ler']);
  const orgId = escopoDeDados(ctx, organizacao);
  return db.query<PropostaParaAditivo>(
    `SELECT p.id, p.codigo, p.titulo, v.id AS versaoId, v.numero AS versaoNumero
       FROM propostas p
       JOIN proposta_versoes v
         ON v.proposta_id = p.id AND v.organization_id = p.organization_id AND v.atual = 1
      WHERE p.organization_id = ? AND p.excluido_em IS NULL AND p.status = 'ACEITA'
        AND v.congelada_em IS NOT NULL AND v.decisao = 'ACEITA'
        AND NOT EXISTS (SELECT 1 FROM contrato_versoes cv
                         WHERE cv.proposta_versao_id = v.id
                           AND cv.organization_id = p.organization_id)
        AND NOT EXISTS (SELECT 1 FROM contratos c
                         WHERE c.proposta_id = p.id
                           AND c.organization_id = p.organization_id
                           AND c.excluido_em IS NULL)
      ORDER BY p.criado_em DESC, p.id DESC
      LIMIT 50`,
    [orgId],
  );
}

/**
 * Abre a versão seguinte do contrato — aditivo ou renovação —, herdando as
 * condições de uma proposta aceita.
 *
 * **Passa por proposta, sempre** (decisão 2 da 014): mudar preço ou escopo de
 * contrato vigente é negociação, e negociação tem documento apresentado e
 * resposta registrada. É também o que mantém o dinheiro num lugar só, nos itens
 * congelados da versão de proposta — o contrato não guarda valor.
 *
 * **Uma proposta, uma versão.** A mesma versão de proposta não origina duas
 * versões de contrato, e proposta que já tem contrato próprio não vira aditivo
 * de outro: as duas conferências são dentro da transação, porque fora dela dois
 * cliques simultâneos passariam os dois.
 *
 * **A versão nasce aberta e o contrato não muda de estado.** Apresentar é
 * `enviarContrato`; aceitar é a Central (ou a transcrição pelo Painel). Abrir
 * um aditivo não suspende o contrato vigente — ver o cabeçalho.
 */
export function abrirVersaoDoContrato(
  db: Banco,
  ctx: Contexto,
  entrada: EntradaAditivo,
  contexto: ContextoMontagem,
): ResultadoAditivo {
  // `exigirEscopo` antes das permissões: abrir aditivo é ato da Flex. As mesmas
  // quatro de `enviarContrato`, porque a versão nova herda as condições e os
  // valores da proposta — quem não pode ver preço não monta instrumento que o
  // publica (D-209).
  exigirEscopo(ctx, 'FLEX');
  exigirTodas(ctx, ['contrato.editar', 'contrato.ler', 'proposta.ler', 'preco.ler']);
  const organizacao = escopoDeDados(ctx, entrada.organizacao);
  const relogio = contexto.agora ?? new Date();

  if (!eTipoVersaoContrato(entrada.tipo) || !TIPOS_VERSAO_NOVA.includes(entrada.tipo)) {
    return { ok: false, motivo: 'tipo_invalido', campo: 'tipo' };
  }
  const tipo = entrada.tipo;
  // A 014 exige resumo em aditivo e renovação: "aditivo 3" sem dizer o que
  // aditou obriga quem lê a comparar duas versões coluna por coluna.
  const resumo = limpar(entrada.alteracaoResumo);
  if (!resumo) return { ok: false, motivo: 'resumo_ausente', campo: 'alteracaoResumo' };
  if (resumo.length > LIMITE_RESUMO_ALTERACAO) {
    return { ok: false, motivo: 'resumo_longo', campo: 'alteracaoResumo' };
  }
  const dispensaPedida = entrada.exigeAceite === false;

  const versaoId = novoId('cvs');

  return db.transacao((): ResultadoAditivo => {
    const contrato = contratoDaEquipe(db, ctx, entrada.contratoId, organizacao);
    if (!contrato) return { ok: false, motivo: 'contrato_inexistente' };
    // Aditivo é de contrato que **vale**. Rascunho ainda se edita na própria
    // versão; expirado e rescindido não voltam a vigorar, e o gatilho da 014
    // recusaria qualquer tentativa de ressuscitá-los por aqui. `ENVIADO` é o
    // instrumento que dispensou aceite e ainda não entrou em vigor: versão nova
    // dele é edição do que foi apresentado, não aditivo de contrato vigente.
    if (contrato.status !== 'ATIVO') return { ok: false, motivo: 'contrato_nao_vigente' };

    const atual = versaoCorrente(db, ctx, contrato.id, organizacao);
    if (!atual) return { ok: false, motivo: 'contrato_inexistente' };
    // Versão ainda aberta é a versão de trabalho: abrir outra criaria um número
    // a mais sem nada entre os dois (mesma regra de `abrirVersaoNova`).
    if (!atual.congelada_em) return { ok: false, motivo: 'versao_aberta_existente' };
    // **O bloqueio da etapa contratual.** Com aceite obrigatório pendente,
    // ninguém sabe o que a empresa aceitou: um aditivo por vez.
    if (aceitePendenteDoContrato(db, ctx, contrato.id, organizacao)) {
      return { ok: false, motivo: 'aceite_pendente' };
    }

    const proposta = propostaDaEquipe(db, ctx, entrada.propostaId, organizacao);
    if (!proposta) return { ok: false, motivo: 'proposta_inexistente', campo: 'propostaId' };
    if (proposta.status !== 'ACEITA') {
      return { ok: false, motivo: 'proposta_nao_aceita', campo: 'propostaId' };
    }
    const origem = versaoAtual(db, ctx, proposta.id, organizacao);
    if (!origem) return { ok: false, motivo: 'proposta_inexistente', campo: 'propostaId' };
    if (!origem.congelada_em || origem.decisao !== 'ACEITA') {
      return { ok: false, motivo: 'versao_nao_aceita', campo: 'propostaId' };
    }
    // A mesma versão de proposta não origina dois instrumentos, e proposta com
    // contrato próprio não vira aditivo de outro contrato: nos dois casos o
    // negócio apareceria duas vezes, e a cobrança da fase 5 somaria os dois.
    const repo = repositorio(db, ctx);
    const jaUsada = repo.contar('contrato_versoes', {
      organizacao,
      onde: 'proposta_versao_id = ?',
      parametros: [origem.id],
    });
    const contratoDaOrigem = repo.contar('contratos', {
      organizacao,
      onde: 'proposta_id = ? AND excluido_em IS NULL',
      parametros: [proposta.id],
    });
    if (jaUsada > 0 || contratoDaOrigem > 0) {
      return { ok: false, motivo: 'proposta_ja_usada', campo: 'propostaId' };
    }

    const maior = db.one<{ ultimo: number | null }>(
      `SELECT MAX(numero) AS ultimo FROM contrato_versoes
        WHERE contrato_id = ? AND organization_id = ?`,
      [contrato.id, organizacao],
    );
    const numero = (maior?.ultimo ?? atual.numero) + 1;
    if (numero > VERSOES_MAXIMAS_POR_CONTRATO) {
      return { ok: false, motivo: 'versoes_demais' };
    }

    const agora = instanteDoAto(contrato.status_em, relogio);
    const iso = agora.toISOString();

    // A anterior deixa de ser a atual **antes** da inserção: o índice único
    // parcial de `atual = 1` recusa duas versões atuais no mesmo contrato, e a
    // ordem invertida derruba a transação. `atual` está de fora da lista do
    // gatilho de imutabilidade, então a versão congelada aceita esta e só esta
    // mudança.
    exigirUmaLinha(
      repo.atualizar('contrato_versoes', atual.id, { atual: 0, atualizado_em: iso }, organizacao),
      'contrato_versoes',
      atual.id,
    );

    const herdadas: Record<string, string | number | null> = {};
    for (const coluna of COLUNAS_HERDADAS) {
      herdadas[coluna] = (origem as VersaoBruta)[coluna];
    }

    // Dispensar o aceite é privilégio do aditivo que **não muda obrigação** —
    // correção de redação, troca de dado cadastral. Quem decide isso é a
    // comparação coluna por coluna com a versão anterior, não quem redige
    // (achado 2 da revisão da 4.11): sem esta conferência, uma caixa
    // desmarcada punha condições novas em vigor sem o "sim" da empresa, que é
    // exatamente o que a seção 5.4 não admite.
    const mudou = COLUNAS_HERDADAS.filter(
      (coluna) => herdadas[coluna] !== (atual as unknown as VersaoBruta)[coluna],
    );
    if (dispensaPedida && mudou.length > 0) {
      return { ok: false, motivo: 'dispensa_indevida', campo: 'exigeAceite' };
    }
    const exigeAceite = dispensaPedida ? 0 : 1;

    repo.inserir(
      'contrato_versoes',
      {
        id: versaoId,
        contrato_id: contrato.id,
        numero,
        atual: 1,
        tipo,
        proposta_versao_id: origem.id,
        ...herdadas,
        alteracao_resumo: resumo,
        exige_aceite: exigeAceite,
        criado_em: iso,
        atualizado_em: iso,
      },
      organizacao,
    );

    registrarEvento(
      db,
      {
        ator: contexto.ator,
        origem: contexto.origem,
        organizationId: organizacao,
        acao: ACAO_ADITIVO.versaoAberta,
        entidade: 'contrato_versoes',
        entidadeId: versaoId,
        detalhe: {
          // `numeroContrato`, nunca `codigo`: o redator de segredos apaga todo
          // campo cujo nome contenha "codigo" (mesma escolha de 3.14).
          numeroContrato: contrato.codigo,
          contratoId: contrato.id,
          numeroVersao: numero,
          versaoAnteriorId: atual.id,
          numeroVersaoAnterior: atual.numero,
          tipo,
          exigeAceite: exigeAceite === 1,
          propostaId: proposta.id,
          numeroProposta: proposta.codigo,
          propostaVersaoId: origem.id,
          numeroPropostaVersao: origem.numero,
          herdado: [...COLUNAS_HERDADAS],
        },
      },
      agora,
    );

    // E os valores herdados, com par anterior/novo: a seção 8 cobra isso de
    // toda alteração relevante, e dez condições novas entrando no banco sem
    // valor na trilha seriam o ponto cego do fluxo. `antes` é o que a versão
    // **anterior** dizia, porque é dela que a leitura compara — diferente da
    // conversão, onde não havia versão anterior nenhuma.
    const anteriores = db.one<Record<string, string | number | null>>(
      `SELECT ${COLUNAS_HERDADAS.join(', ')} FROM contrato_versoes
        WHERE id = ? AND organization_id = ?`,
      [atual.id, organizacao],
    );
    registrarAlteracao(
      db,
      {
        ator: contexto.ator,
        origem: contexto.origem,
        organizationId: organizacao,
        acao: ACAO_ADITIVO.versaoAberta,
        entidade: 'contrato_versoes',
        entidadeId: versaoId,
        antes: anteriores ?? Object.fromEntries(COLUNAS_HERDADAS.map((c) => [c, null])),
        depois: herdadas,
        campos: [...COLUNAS_HERDADAS],
      },
      agora,
    );

    return { ok: true, contratoId: contrato.id, versaoId, numero, tipo };
  });
}

// ---------------------------------------------------------------------------
// Retirar a versão que ficou sem resposta
// ---------------------------------------------------------------------------

/**
 * Retira a versão pendente de um contrato vigente, devolvendo a vigência à
 * versão anterior (achado 3 da revisão da 4.11).
 *
 * Sem esta saída, o aditivo apresentado e não aceito travava o contrato para
 * sempre: a versão congelada é imutável, `aceitePendenteDoContrato` fica
 * verdadeiro e, com ele, nenhuma outra versão se abre e `etapaContratualLiberada`
 * é falsa — o que a 4.13 vai ler como acesso ao produto bloqueado. Negociação
 * que morre é fato comum; contrato vigente travado por ela não pode ser.
 *
 * **Retirar não apaga.** A versão fica onde está, congelada, com o documento
 * apresentado, e ganha data, autor e motivo (seção 5.4, "mantendo histórico").
 * O contrato não muda de estado: ele nunca deixou de vigorar pelas condições da
 * versão anterior, que volta a ser a atual.
 *
 * A versão original (`numero = 1`) nunca se retira — retirá-la deixaria o
 * contrato sem condição nenhuma em vigor —, e o gatilho da 020 recusa.
 */
export function retirarVersaoDoContrato(
  db: Banco,
  ctx: Contexto,
  entrada: { organizacao: string | null; contratoId: string; motivo?: string | null },
  contexto: ContextoMontagem,
): ResultadoRetirada {
  // Retirar o que a Flex apresentou é ato da Flex, com as mesmas permissões de
  // abrir: quem não pode montar instrumento não desmonta.
  exigirEscopo(ctx, 'FLEX');
  exigirTodas(ctx, ['contrato.editar', 'contrato.ler', 'preco.ler']);
  const organizacao = escopoDeDados(ctx, entrada.organizacao);
  const relogio = contexto.agora ?? new Date();

  const motivo = limpar(entrada.motivo);
  if (!motivo) return { ok: false, motivo: 'motivo_ausente', campo: 'motivo' };
  if (motivo.length > LIMITE_RESUMO_ALTERACAO) {
    return { ok: false, motivo: 'motivo_longo', campo: 'motivo' };
  }

  // A autoria vem da sessão, como em toda escrita de instrumento: a retirada
  // fica gravada com quem a lançou, e o nome não vem do pedido.
  const autoria = autoriaDaSessao(db, ctx, contexto);
  if (!autoria) return { ok: false, motivo: 'autoria_invalida' };

  return db.transacao((): ResultadoRetirada => {
    const contrato = contratoDaEquipe(db, ctx, entrada.contratoId, organizacao);
    if (!contrato) return { ok: false, motivo: 'contrato_inexistente' };
    if (contrato.status !== 'ATIVO') return { ok: false, motivo: 'contrato_nao_vigente' };

    const atual = versaoCorrente(db, ctx, contrato.id, organizacao);
    if (!atual) return { ok: false, motivo: 'contrato_inexistente' };
    // A original não se retira: é a condição que faz o contrato vigorar.
    if (atual.numero <= 1) return { ok: false, motivo: 'versao_original' };
    // Versão já aceita é evidência do que a empresa confirmou, e evidência não
    // se desfaz. Só se retira o que ainda espera resposta — apresentado sem
    // aceite, ou ainda em redação.
    if (!aceitePendenteDoContrato(db, ctx, contrato.id, organizacao) && atual.congelada_em) {
      return { ok: false, motivo: 'versao_ja_aceita' };
    }

    const anterior = db.one<{ id: string; numero: number }>(
      `SELECT id, numero FROM contrato_versoes
        WHERE contrato_id = ? AND organization_id = ? AND numero < ?
          AND retirada_em IS NULL
        ORDER BY numero DESC LIMIT 1`,
      [contrato.id, organizacao, atual.numero],
    );
    if (!anterior) return { ok: false, motivo: 'versao_original' };

    const agora = instanteDoAto(contrato.status_em, relogio);
    const iso = agora.toISOString();
    const repo = repositorio(db, ctx);

    // A ordem importa: a retirada da atual vem antes de promover a anterior,
    // porque o índice único de `atual = 1` não admite duas ao mesmo tempo.
    exigirUmaLinha(
      repo.atualizar(
        'contrato_versoes',
        atual.id,
        {
          atual: 0,
          retirada_em: iso,
          retirada_por: autoria.userId,
          retirada_motivo: motivo,
          atualizado_em: iso,
        },
        organizacao,
      ),
      'contrato_versoes',
      atual.id,
    );
    exigirUmaLinha(
      repo.atualizar('contrato_versoes', anterior.id, { atual: 1, atualizado_em: iso }, organizacao),
      'contrato_versoes',
      anterior.id,
    );

    registrarEvento(
      db,
      {
        ator: contexto.ator,
        origem: contexto.origem,
        organizationId: organizacao,
        acao: ACAO_ADITIVO.versaoRetirada,
        entidade: 'contrato_versoes',
        entidadeId: atual.id,
        detalhe: {
          numeroContrato: contrato.codigo,
          contratoId: contrato.id,
          numeroVersao: atual.numero,
          tipo: atual.tipo,
          versaoQueVoltaId: anterior.id,
          numeroVersaoQueVolta: anterior.numero,
          motivo,
        },
      },
      agora,
    );
    registrarAlteracao(
      db,
      {
        ator: contexto.ator,
        origem: contexto.origem,
        organizationId: organizacao,
        acao: ACAO_ADITIVO.versaoRetirada,
        entidade: 'contrato_versoes',
        entidadeId: atual.id,
        antes: { atual: 1, retirada_em: null },
        depois: { atual: 0, retirada_em: iso },
        campos: ['atual', 'retirada_em'],
      },
      agora,
    );

    return {
      ok: true,
      contratoId: contrato.id,
      versaoRetiradaId: atual.id,
      versaoVigenteId: anterior.id,
      numeroVigente: anterior.numero,
    };
  });
}
