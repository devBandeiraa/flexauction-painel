/**
 * Análise documental (seção 4.4, último parágrafo; seção 7, linha "Documento";
 * tarefa 3.6).
 *
 * A equipe da Flex olha o arquivo que o interessado enviou e decide: aprovar,
 * recusar com motivo ou exigir reenvio. É o único lugar da plataforma que
 * grava `documento_versoes.decisao`.
 *
 * ---------------------------------------------------------------------------
 * O que este módulo reusa em vez de reescrever
 * ---------------------------------------------------------------------------
 * O estado do documento (seção 7) **não** é gravado: ele é derivado da decisão
 * da versão atual por `statusDoDocumento` (`lib/dominio/documentos.ts`). Duas
 * colunas de estado sincronizadas à mão divergem em silêncio, que é a lição de
 * D-006 e a decisão 2 de `008_documentos.sql`.
 *
 * A pendência que a recusa gera **não** é tabela nova nem fluxo paralelo: é
 * `solicitarComplementacao` (tarefa 2.15), que já abre `lead_pendencias`, leva
 * o lead para `AGUARDANDO_DOCUMENTOS` quando a transição vale, grava a trilha
 * e avisa o representante. E a aprovação chama `resolverComplementacao`, que
 * já devolve o lead a `EM_ANALISE` quando a última pendência viva encerra.
 * Esta é a parte da tarefa que diz "pendência refletida no status do lead e na
 * visão do interessado": a visão do interessado é a que já existe, não uma
 * segunda.
 *
 * ---------------------------------------------------------------------------
 * Três regras que este módulo não negocia
 * ---------------------------------------------------------------------------
 * **só a versão atual é decidida.** Versão superada é histórico: a decisão que
 * ela teve é o que a equipe pensou naquele dia, e reescrevê-la apagaria o
 * "manter histórico e justificativa" da seção 7. Corrigir uma decisão errada
 * da versão atual, sim, é permitido — e o valor anterior fica na trilha. Sem
 * isso, uma aprovação equivocada seria definitiva, o que é o pior dos dois
 * lados: aprovado satisfaz a exigência.
 *
 * **não se aprova arquivo que ninguém pode abrir.** Infectado e ainda não
 * varrido não são entregáveis (`arquivoLiberavel`), e aprová-los diria que a
 * documentação está cumprida por um arquivo que nunca vai sair do
 * armazenamento. Recusar e exigir reenvio continuam liberados: é exatamente o
 * que se faz com arquivo infectado.
 *
 * **a decisão é o ato principal; o efeito no lead é consequência.** Se o lead
 * já foi ganho, perdido ou arquivado, ou se quem analisa não tem `lead.editar`,
 * a pendência não abre — e a decisão sobre o documento vale de qualquer jeito.
 * O que não acontece fica na trilha como dispensado, no mesmo padrão que
 * `complementacao.ts` usa para transição de status que não vale.
 */
import type { Banco } from '../db/driver.ts';
import { repositorio } from '../db/repositorio.ts';
import { escopoDeDados, type Contexto } from '../tenant/contexto.ts';
import { exigirPermissao } from '../auth/rbac.ts';
import { pode } from '../auth/rbac.ts';
import { registrarAlteracao, registrarEvento, type Ator, type Origem } from '../auditoria.ts';
import {
  eDecisaoDocumento,
  arquivoLiberavel,
  satisfazExigencia,
  statusDoDocumento,
  type DecisaoDocumento,
  type StatusAntivirus,
  type StatusDocumento,
} from '../dominio/documentos.ts';
import { LIMITE_DESCRICAO, LIMITE_NOTA_INTERNA } from '../dominio/pendencias.ts';
import type { StatusLead } from '../dominio/lead-status.ts';
import {
  pendenciasVivas,
  reabrirComplementacao,
  resolverComplementacao,
  solicitarComplementacao,
} from '../cadastro/complementacao.ts';
import { documentosDaOrganizacao, type VersaoDocumento } from './upload.ts';

/** Verbos da trilha, no padrão `entidade.acao` da auditoria. */
export const ACAO_ANALISE = {
  decidida: 'documento.analise.decidida',
  pendenciaDispensada: 'documento.analise.pendencia_dispensada',
} as const;

/** Permissão de Painel que a seção 6.6 reserva para esta decisão. */
export const PERMISSAO_ANALISE = 'documento.analisar';
/** Permissão exigida para o efeito colateral no lead (abrir/encerrar pendência). */
export const PERMISSAO_PENDENCIA = 'lead.editar';
/**
 * As duas chaves de leitura de documento, declaradas aqui e não importadas de
 * `visao-analise.ts`: aquele módulo importa `PERMISSAO_ANALISE` deste, e trocar
 * a direção fecharia o ciclo entre os dois.
 */
const PERMISSAO_LEITURA_DOCUMENTO = 'documento.ler';
const PERMISSAO_SENSIVEL_DOCUMENTO = 'documento.sensivel.ler';

export type ContextoAnalise = {
  ator: Ator;
  origem: Origem;
  agora?: Date;
};

export type EntradaAnalise = {
  /** Versão atual do dossiê. Id de linha, conferido contra a organização. */
  versaoId: string;
  /**
   * O cadastro cuja ficha mostra o dossiê. Entra no recorte da leitura, e não
   * só a organização (D-269): uma empresa pode ter um cadastro aberto e outros
   * fechados, e sem o cadastro um `versaoId` trocado no formulário decidia —
   * e movia a pendência e o status — do cadastro vizinho, com a trilha
   * descrevendo o lead errado. Obrigatório: a ficha sempre o tem.
   */
  leadId: string;
  /** Organização dona do documento. Obrigatória: quem analisa é a Flex. */
  organizacao: string;
  decisao: DecisaoDocumento;
  /**
   * O que o interessado lê quando o documento não é aceito. Obrigatório em
   * `RECUSADO` e `REENVIAR`; ignorado em `APROVADO`, porque motivo pendurado
   * em documento aprovado é campo que mente.
   */
  motivo?: string | null;
  /** Recado entre colegas da Flex. Nunca sai do Painel. */
  notaInterna?: string | null;
  /** Prazo repassado à pendência aberta pela recusa. Opcional. */
  prazoEm?: string | null;
};

export type MotivoRecusaAnalise =
  | 'versao_inexistente'
  | 'documento_excluido'
  | 'versao_superada'
  | 'decisao_invalida'
  | 'motivo_ausente'
  | 'motivo_curto'
  | 'motivo_longo'
  | 'nota_longa'
  | 'arquivo_nao_liberavel'
  | 'sem_permissao_sensivel';

/**
 * Por que o efeito no lead não aconteceu. `null` quando aconteceu.
 *
 * Não há variante para "documento sem lead": ali não há efeito a dispensar, e
 * anunciar um motivo faria a tela escrever um ramo que nunca renderiza.
 */
export type MotivoPendenciaDispensada =
  | 'sem_permissao'
  | 'pendencia_ja_aberta'
  | 'lead_nao_aceita'
  | 'outro_dossie_do_tipo_pendente';

export type ResultadoAnalise =
  | {
      ok: true;
      /** `false` quando a decisão enviada é a que já estava gravada. */
      alterou: boolean;
      versaoId: string;
      documentoId: string;
      /** Estado do documento depois da decisão (seção 7). */
      status: StatusDocumento;
      /** Pendência aberta pela recusa, ou a que já estava aberta. */
      pendenciaId: string | null;
      /** Quantas pendências daquele documento a aprovação encerrou. */
      pendenciasResolvidas: number;
      /** Por que o efeito no lead não aconteceu. `null` quando aconteceu. */
      pendenciaDispensada: MotivoPendenciaDispensada | null;
      /** Status do lead depois do efeito. `null` quando não há lead. */
      statusLead: StatusLead | null;
      /** O representante foi avisado da pendência aberta? */
      avisoEnviado: boolean;
    }
  | { ok: false; motivo: MotivoRecusaAnalise; campo?: 'decisao' | 'motivo' | 'nota' };

export const MENSAGEM_RECUSA_ANALISE: Record<MotivoRecusaAnalise, string> = {
  versao_inexistente: 'Não encontramos este arquivo.',
  documento_excluido:
    'Este documento foi excluído do cadastro, então não há mais o que decidir sobre ele. ' +
    'O arquivo e a decisão que ele teve continuam na trilha de auditoria.',
  versao_superada:
    'Este arquivo foi substituído por uma versão mais nova. Analise a versão atual: ' +
    'a decisão sobre uma versão antiga é o histórico dela.',
  decisao_invalida: 'Escolha aprovar, recusar ou pedir reenvio.',
  motivo_ausente: 'Escreva o motivo: é o texto que o cliente lê para saber o que corrigir.',
  motivo_curto: `Escreva o motivo com pelo menos ${LIMITE_DESCRICAO.minimo} caracteres: é o texto que o cliente lê.`,
  motivo_longo: `O motivo passa de ${LIMITE_DESCRICAO.maximo} caracteres. Resuma o que precisa ser corrigido.`,
  nota_longa: `A nota interna passa de ${LIMITE_NOTA_INTERNA} caracteres.`,
  arquivo_nao_liberavel:
    'Este arquivo não passou pela varredura antivírus ou foi barrado por ela, então não pode ' +
    'ser aprovado. Recuse ou peça reenvio.',
  sem_permissao_sensivel:
    'Este documento é de um tipo restrito, e seu perfil não abre documento restrito. ' +
    'Decidir sobre ele seria decidir sobre um arquivo que você não pode ler.',
};

function limpar(valor: string | null | undefined): string | null {
  if (typeof valor !== 'string') return null;
  const texto = valor.trim();
  return texto === '' ? null : texto;
}

/** Linha do catálogo que a decisão consulta: chave, nome e sensibilidade. */
type LinhaTipoDocumento = { chave: string; nome: string; sensivel: number };

type LinhaDossie = {
  id: string;
  lead_id: string | null;
  tipo_documento_id: string;
  titulo: string | null;
};

/**
 * Decide sobre a versão atual de um documento (seção 4.4).
 *
 * A ordem das conferências é deliberada: permissão e organização antes de
 * qualquer leitura, decisão conhecida antes de ler o banco, e a versão
 * confirmada como atual antes de cobrar motivo — cobrar motivo de uma versão
 * que nem pode ser decidida faria a tela pedir um texto que não vai ser usado.
 */
export async function analisarDocumento(
  db: Banco,
  ctx: Contexto,
  entrada: EntradaAnalise,
  contexto: ContextoAnalise,
): Promise<ResultadoAnalise> {
  exigirPermissao(ctx, PERMISSAO_ANALISE);
  // `documento.analisar` é poder de decidir; `documento.ler` é poder de ver o
  // que se decide. Exigir as duas fecha o caminho de quem postasse um
  // `versaoId` à mão sem nunca ter podido abrir a lista (tarefa 3.15).
  exigirPermissao(ctx, PERMISSAO_LEITURA_DOCUMENTO);
  const organizacao = escopoDeDados(ctx, entrada.organizacao);
  const agora = contexto.agora ?? new Date();
  const iso = agora.toISOString();
  const repo = repositorio(db, ctx);

  if (!eDecisaoDocumento(entrada.decisao)) {
    return { ok: false, motivo: 'decisao_invalida', campo: 'decisao' };
  }

  // `undefined` é campo ausente e preserva a nota; `null` ou vazio é campo
  // enviado em branco e **apaga**. Sem essa distinção uma nota com dado
  // pessoal não teria remoção pela aplicação, e esta é a única função que
  // escreve a coluna — colidiria com a retenção e o descarte da seção 8.
  const notaEnviada = entrada.notaInterna !== undefined;
  const notaInterna = limpar(entrada.notaInterna);
  if (notaInterna && notaInterna.length > LIMITE_NOTA_INTERNA) {
    return { ok: false, motivo: 'nota_longa', campo: 'nota' };
  }

  // `LEITURA_DENTRO_DA_TRANSACAO` (D-212, D-264): a versão lida é o `antes` da
  // trilha e é ela que decide **se** há escrita. Fora da transação, aprovar uma
  // versão que outra requisição acabou de recusar gravava "de nada para
  // APROVADO" sobre uma decisão `RECUSADO` — e, pior, apagava o motivo e a nota
  // interna que a concorrente escreveu **sem** nenhuma linha de trilha, porque
  // o `antes` velho e o `depois` coincidiam em `null`. A nota interna é o único
  // dado pessoal que a aplicação remove (seção 8), e remoção sem trilha é
  // exatamente o que aquela seção não admite.
  //
  // Tudo o que depende do banco mora aqui dentro, inclusive as recusas: a
  // ordem das conferências é a mesma de antes, e recusa não escreve nada, então
  // a transação só confirma leitura.
  const decidido = db.transacao<
    | { ok: false; motivo: MotivoRecusaAnalise; campo?: 'decisao' | 'motivo' | 'nota' }
    | {
        ok: true;
        alterou: boolean;
        versao: VersaoDocumento;
        dossie: LinhaDossie;
        tipo: LinhaTipoDocumento | null;
        motivo: string | null;
      }
  >(() => {
    // O recorte por cadastro é o mesmo que a tela usa para listar os dossiês
    // (`documentosDaOrganizacao` com `lead`): o dossiê deste cadastro e o dossiê
    // **sem** cadastro, que é da empresa e é adotado no reenvio (D-263).
    // `excluido_em` fica fora da subconsulta de propósito: dossiê excluído
    // logicamente tem de continuar chegando ao motivo `documento_excluido`, que
    // é outra resposta. Versão de outro cadastro sai daqui como id inexistente,
    // sem revelar que existe.
    const versao = repo.um<VersaoDocumento>('documento_versoes', entrada.versaoId, {
      organizacao,
      onde:
        'documento_id IN (SELECT id FROM documentos WHERE organization_id = ? ' +
        'AND (lead_id = ? OR lead_id IS NULL))',
      parametros: [organizacao, entrada.leadId],
    });
    if (!versao) return { ok: false, motivo: 'versao_inexistente' };
    if (versao.atual !== 1) return { ok: false, motivo: 'versao_superada' };

    // O motivo vira a descrição da pendência que o interessado lê, então ele
    // obedece ao mesmo limite mínimo de lá. Sem isso, um motivo de 5 letras
    // gravaria a decisão e a pendência não abriria — e ninguém saberia por quê.
    let motivo: string | null = null;
    if (entrada.decisao === 'APROVADO') {
      if (!arquivoLiberavel(versao.antivirus_status as StatusAntivirus)) {
        return { ok: false, motivo: 'arquivo_nao_liberavel', campo: 'decisao' };
      }
    } else {
      const texto = limpar(entrada.motivo);
      if (!texto) return { ok: false, motivo: 'motivo_ausente', campo: 'motivo' };
      if (texto.length < LIMITE_DESCRICAO.minimo) {
        return { ok: false, motivo: 'motivo_curto', campo: 'motivo' };
      }
      if (texto.length > LIMITE_DESCRICAO.maximo) {
        return { ok: false, motivo: 'motivo_longo', campo: 'motivo' };
      }
      motivo = texto;
    }

    // `repo.um` acrescenta `excluido_em IS NULL`, então dossiê excluído
    // logicamente cai aqui — e é um caso rotineiro, não impossível: a versão
    // continua existindo e o dossiê não. Motivo próprio, porque "não
    // encontramos este arquivo" mandaria a equipe procurar o que não se perdeu.
    const dossie = repo.um<LinhaDossie>('documentos', versao.documento_id, {
      colunas: ['id', 'lead_id', 'tipo_documento_id', 'titulo'],
      organizacao,
      // Guarda própria desta leitura, e não emprestada da anterior (D-250,
      // D-252): é `dossie.lead_id` que `refletirNoLead` usa para abrir pendência
      // e mover status. Por construção ela é redundante — a subconsulta de cima
      // já só devolve versão de dossiê deste cadastro —, e por isso nenhum teste
      // falha se ela sair; o que sustenta o recorte são os dois juntos, e tirar
      // qualquer um deixa a leitura dependendo da outra para não vazar.
      onde: '(lead_id = ? OR lead_id IS NULL)',
      parametros: [entrada.leadId],
    });
    if (!dossie) return { ok: false, motivo: 'documento_excluido' };

    const tipo = db.one<LinhaTipoDocumento>(
      'SELECT chave, nome, sensivel FROM tipos_documento WHERE id = ?',
      [dossie.tipo_documento_id],
    );

    // Tipo sensível só é decidido por quem pode abri-lo (seção 6.6). A tela já
    // não oferece o controle — o dossiê restrito sai sem versão —, mas a
    // decisão grava `motivo` e `nota_interna` sobre o conteúdo do arquivo e
    // dispara e-mail ao representante: a recusa tem de morar na função. Tipo
    // ausente do catálogo é tratado como sensível, o mesmo lado seguro do erro
    // que `acesso.ts` escolhe.
    if ((tipo?.sensivel ?? 1) === 1 && !pode(ctx, PERMISSAO_SENSIVEL_DOCUMENTO)) {
      return { ok: false, motivo: 'sem_permissao_sensivel' };
    }

    const antes = {
      decisao: versao.decisao,
      motivo: versao.motivo,
      nota_interna: versao.nota_interna,
    };
    const depois = {
      decisao: entrada.decisao,
      motivo,
      nota_interna: notaEnviada ? notaInterna : versao.nota_interna,
    };
    const alterou = Object.keys(depois).some(
      (k) =>
        (antes[k as keyof typeof antes] ?? null) !== (depois[k as keyof typeof depois] ?? null),
    );
    if (!alterou) return { ok: true, alterou: false, versao, dossie, tipo, motivo };

    repo.atualizar(
      'documento_versoes',
      versao.id,
      {
        decisao: entrada.decisao,
        decidido_em: iso,
        decidido_por_user_id: ctx.userId,
        motivo: depois.motivo,
        nota_interna: depois.nota_interna,
      },
      organizacao,
    );
    repo.atualizar('documentos', dossie.id, { atualizado_em: iso }, organizacao);
    registrarAlteracao(
      db,
      {
        ator: contexto.ator,
        origem: contexto.origem,
        organizationId: organizacao,
        acao: ACAO_ANALISE.decidida,
        entidade: 'documento_versoes',
        entidadeId: versao.id,
        antes,
        depois,
        // A trilha é lida por gente: o tipo e o número da versão dizem sobre o
        // que foi decidido sem precisar de uma segunda consulta, e o estado
        // resultante é o que o interessado passa a ver.
        detalhe: {
          documentoId: dossie.id,
          leadId: dossie.lead_id,
          tipoDocumento: tipo?.chave ?? null,
          versao: versao.numero,
          statusDocumento: statusDoDocumento({ decisao: entrada.decisao }),
        },
      },
      agora,
    );

    return { ok: true, alterou: true, versao, dossie, tipo, motivo };
  });
  if (!decidido.ok) return decidido;

  const { alterou, versao, dossie, tipo, motivo } = decidido;
  const status = statusDoDocumento({ decisao: entrada.decisao });
  const efeito = await refletirNoLead(
    db,
    ctx,
    {
      dossie,
      leadDaFicha: entrada.leadId,
      chaveTipo: tipo?.chave ?? null,
      nomeTipo: tipo?.nome ?? null,
      decisao: entrada.decisao,
      motivo,
      notaInterna,
      prazoEm: entrada.prazoEm ?? null,
      organizacao,
      versaoId: versao.id,
    },
    contexto,
    agora,
  );

  return {
    ok: true,
    alterou,
    versaoId: versao.id,
    documentoId: dossie.id,
    status,
    ...efeito,
  };
}

type EntradaEfeito = {
  dossie: LinhaDossie;
  /**
   * O cadastro cuja ficha decidiu. É ele que recebe a pendência quando o
   * dossiê não tem cadastro: a ficha mostra o dossiê órfão (D-263), então
   * recusar ali tem de abrir o pedido em algum lugar — e o único cadastro em
   * questão é o da ficha. Sem isso, a recusa de um dossiê sem cadastro ficava
   * sem pendência, sem aviso ao interessado e sem motivo de dispensa: a tela
   * dizia "salvo" e nada acontecia.
   */
  leadDaFicha: string;
  chaveTipo: string | null;
  nomeTipo: string | null;
  decisao: DecisaoDocumento;
  motivo: string | null;
  notaInterna: string | null;
  prazoEm: string | null;
  organizacao: string;
  versaoId: string;
};

/**
 * Existe outro dossiê do mesmo tipo, no mesmo cadastro, que ainda não cumpre a
 * exigência?
 *
 * Só `APROVADO` cumpre (`satisfazExigencia`). O dossiê que acabou de ser
 * aprovado já está gravado quando esta função roda, então ele próprio sai da
 * conta naturalmente.
 */
function outroDossieDoTipoPendente(
  db: Banco,
  ctx: Contexto,
  entrada: EntradaEfeito,
  leadId: string,
): boolean {
  // Mesmo recorte da ficha (`lead` une o dossiê do cadastro e o sem cadastro),
  // e não igualdade estrita de `lead_id`: com a igualdade, o dossiê órfão do
  // mesmo tipo — recusado e visível na mesma tela — não contava como pendente,
  // e aprovar o irmão devolvia o lead à análise devendo documento.
  return documentosDaOrganizacao(db, ctx, {
    organizacao: entrada.organizacao,
    lead: leadId,
  }).some(
    ({ documento, status }) =>
      documento.tipo_documento_id === entrada.dossie.tipo_documento_id &&
      !satisfazExigencia(status),
  );
}

type Efeito = {
  pendenciaId: string | null;
  pendenciasResolvidas: number;
  pendenciaDispensada: MotivoPendenciaDispensada | null;
  statusLead: StatusLead | null;
  avisoEnviado: boolean;
};

const SEM_EFEITO: Efeito = {
  pendenciaId: null,
  pendenciasResolvidas: 0,
  pendenciaDispensada: null,
  statusLead: null,
  avisoEnviado: false,
};

function dispensar(
  db: Banco,
  entrada: EntradaEfeito,
  contexto: ContextoAnalise,
  agora: Date,
  motivo: MotivoPendenciaDispensada,
  extra: Partial<Efeito> = {},
): Efeito {
  registrarEvento(
    db,
    {
      ator: contexto.ator,
      origem: contexto.origem,
      organizationId: entrada.organizacao,
      acao: ACAO_ANALISE.pendenciaDispensada,
      entidade: 'documento_versoes',
      entidadeId: entrada.versaoId,
      detalhe: {
        dispensada: motivo,
        // O cadastro que **teria** recebido o efeito, e não o do dossiê: no
        // dossiê órfão eles diferem, e o nulo não diria à equipe onde a
        // pendência não abriu.
        leadId: entrada.dossie.lead_id ?? entrada.leadDaFicha,
        tipoDocumento: entrada.chaveTipo,
        decisao: entrada.decisao,
      },
    },
    agora,
  );
  return { ...SEM_EFEITO, pendenciaDispensada: motivo, ...extra };
}

/**
 * Reflete a decisão no cadastro: recusa abre pendência, aprovação encerra a
 * que havia.
 *
 * Nunca lança e nunca desfaz a decisão. Tudo o que pode dar errado aqui — lead
 * ausente, lead já decidido, analista sem `lead.editar` — vira linha de trilha
 * com o motivo e um campo no resultado, para a tela poder dizer à equipe que a
 * pendência não abriu e por quê. O contrário (desfazer a análise porque o lead
 * está arquivado) seria perder o trabalho de quem conferiu o arquivo.
 */
async function refletirNoLead(
  db: Banco,
  ctx: Contexto,
  entrada: EntradaEfeito,
  contexto: ContextoAnalise,
  agora: Date,
): Promise<Efeito> {
  // Dossiê sem cadastro repercute no cadastro da ficha, que é o que a tela
  // mostra junto dele (D-263). Sem cadastro nenhum — documento de empresa já
  // cliente, fora da ficha — não há funil nem pendência a refletir: nem é erro,
  // nem é dispensa, a decisão simplesmente não tem onde repercutir.
  const leadId = entrada.dossie.lead_id ?? entrada.leadDaFicha;
  if (!leadId) return SEM_EFEITO;
  if (!pode(ctx, PERMISSAO_PENDENCIA)) {
    return dispensar(db, entrada, contexto, agora, 'sem_permissao');
  }

  const vivas = pendenciasVivas(db, ctx, leadId, { organizacao: entrada.organizacao });
  const doDocumento = vivas.filter(
    (p) => p.tipo === 'DOCUMENTO' && entrada.chaveTipo !== null && p.referencia === entrada.chaveTipo,
  );

  if (entrada.decisao === 'APROVADO') {
    if (doDocumento.length === 0) return SEM_EFEITO;

    // A pendência referencia o **tipo**, não o dossiê (`lead_pendencias` não
    // tem `documento_id`), e dois tipos do catálogo admitem vários dossiês
    // (`PROCURACAO` e `OUTROS`). Aprovar "Procuração — João" não pode encerrar
    // o pedido que "Procuração — Maria" continua devendo: o lead voltaria para
    // análise com documentação recusada e ninguém saberia.
    if (outroDossieDoTipoPendente(db, ctx, entrada, leadId)) {
      return dispensar(db, entrada, contexto, agora, 'outro_dossie_do_tipo_pendente', {
        pendenciaId: doDocumento[0]!.id,
      });
    }

    let statusLead: StatusLead | null = null;
    let resolvidas = 0;
    for (const pendencia of doDocumento) {
      const r = resolverComplementacao(
        db,
        ctx,
        {
          pendenciaId: pendencia.id,
          organizacao: entrada.organizacao,
          // A nota da análise **não** vira nota da pendência: `encerrar`
          // substituiria a nota escrita na abertura e a trilha da pendência não
          // guarda valor anterior de nota. A observação do analista já mora em
          // `documento_versoes.nota_interna`, com valor anterior e novo.
        },
        { ator: contexto.ator, origem: contexto.origem, agora },
      );
      if (r.ok) {
        resolvidas += 1;
        statusLead = r.statusLead;
      }
    }
    return { ...SEM_EFEITO, pendenciasResolvidas: resolvidas, statusLead };
  }

  // Recusa e pedido de reenvio: uma pendência por documento, não uma por
  // decisão (D-130). Recusar duas vezes o mesmo documento não empilha dois
  // pedidos na Central — o motivo novo já aparece no próprio documento, que é
  // onde o interessado olha para saber o que corrigir.
  const aberta = doDocumento[0];
  if (aberta) {
    // Exceção: pendência que o interessado já respondeu volta a `ABERTA` com o
    // texto novo. Deixá-la em `RESPONDIDA` diria a ele "recebemos a sua
    // resposta e vamos conferir" depois de a conferência ter acontecido e
    // recusado — e o motivo novo nunca chegaria ao texto que ele lê.
    if (aberta.status === 'RESPONDIDA') {
      const reaberta = reabrirComplementacao(
        db,
        ctx,
        {
          pendenciaId: aberta.id,
          organizacao: entrada.organizacao,
          descricao: entrada.motivo ?? '',
          notaInterna: entrada.notaInterna,
        },
        { ator: contexto.ator, origem: contexto.origem, agora },
      );
      if (reaberta.ok) {
        return { ...SEM_EFEITO, pendenciaId: aberta.id, statusLead: reaberta.statusLead };
      }
    }
    return dispensar(db, entrada, contexto, agora, 'pendencia_ja_aberta', {
      pendenciaId: aberta.id,
    });
  }

  const r = await solicitarComplementacao(
    db,
    ctx,
    {
      leadId,
      organizacao: entrada.organizacao,
      tipo: 'DOCUMENTO',
      referencia: entrada.chaveTipo,
      // O texto que o interessado lê é o motivo escrito pela equipe, sem
      // prefixo com o nome do documento: `complementacoesVisiveis` já devolve
      // `documentoPedido` a partir da referência, e o prefixo só servia para
      // empurrar o fim de um motivo longo fora do limite da descrição.
      descricao: entrada.motivo ?? '',
      notaInterna: entrada.notaInterna,
      prazoEm: entrada.prazoEm,
    },
    { ator: contexto.ator, origem: contexto.origem, agora },
  );

  if (!r.ok) {
    // `lead_em_rascunho` e `lead_encerrado` são os casos reais: cadastro não
    // enviado e cadastro já decidido. Os dois caem no mesmo motivo porque a
    // tela diz a mesma coisa nos dois — "a decisão valeu, o pedido não abriu".
    return dispensar(db, entrada, contexto, agora, 'lead_nao_aceita');
  }

  return {
    ...SEM_EFEITO,
    pendenciaId: r.pendenciaId,
    statusLead: r.statusLead,
    avisoEnviado: r.avisoEnviado,
  };
}
