/**
 * O que a tela do catálogo de documentos desenha (tarefa 3.7b, seção 4.4).
 *
 * `catalogo.ts` tem a regra e o uso de cada tipo; aqui o dado vira o que a tela
 * mostra: rótulo em vez de constante, extensão em vez de MIME, MiB em vez de
 * byte — e, principalmente, **o motivo de cada ação que não vale**.
 *
 * Por que os impedimentos são calculados no servidor e não no componente:
 * `catalogo.ts` recusa desativar tipo com pedido vivo, recusa desligar "vários
 * arquivos" onde já existe dossiê titulado e exige confirmação para
 * declassificar. Se a tela deduzisse isso por conta própria, as duas cópias da
 * regra divergiriam — e a que a pessoa lê é a da tela. Então quem sabe é um lugar
 * só, e o componente só desenha a frase que recebe.
 *
 * Nada de dado de cliente sai daqui. `usoDoTipo` devolve contagens, e é só
 * contagem que atravessa: nenhuma razão social, nenhum nome de arquivo, nenhum
 * título de dossiê. A pergunta que esta tela responde é da Flex ("posso mudar
 * esta exigência?"), não de uma empresa.
 */
import type { Banco } from '../db/driver.ts';
import { config } from '../config/ambiente.ts';
import { dataHoraBR, tamanhoLegivel } from '../dominio/formato.ts';
import {
  EXTENSOES_POR_MIME,
  FORMATOS_MIME_PADRAO,
  OBRIGATORIEDADES,
  obrigatoriedadeConhecida,
  ROTULO_ESCOPO,
  ROTULO_OBRIGATORIEDADE,
  type EscopoDocumento,
  type Obrigatoriedade,
} from '../dominio/documentos.ts';
import type { Contexto } from '../tenant/contexto.ts';
import {
  catalogoComUso,
  formatosDoTipo,
  FORMATOS_VERIFICAVEIS,
  LIMITES_CATALOGO,
  type UsoDoTipo,
} from './catalogo.ts';

const BYTES_POR_MIB = 1024 * 1024;

/** Extensão que a pessoa reconhece, no lugar do MIME. */
export function rotuloDoFormato(mime: string): string {
  const extensao = EXTENSOES_POR_MIME[mime]?.[0];
  return extensao ? extensao.toUpperCase() : mime;
}

/** MB com até duas casas, sem zero à direita: 15, 2.5, 0.75. */
function emMiB(bytes: number): number {
  return Number((bytes / BYTES_POR_MIB).toFixed(2));
}

/**
 * O teto global em MB, arredondado **para baixo**.
 *
 * Ele vira o `max` do campo de tamanho. Para cima, um teto global fora da
 * grade de MB (ele é configurável) faria a tela oferecer um valor que o
 * servidor recusa. Achado na revisão independente.
 */
function tetoEmMiB(bytes: number): number {
  return Math.floor((bytes / BYTES_POR_MIB) * 100) / 100;
}

/**
 * A frase da ajuda do prazo, derivada dos marcos configurados.
 *
 * Lista vazia desliga só o aviso de "a vencer": o de "vencido" não tem marco e
 * continua saindo (`documentosComValidade`), e é isso que a frase diz.
 */
function fraseDoAviso(marcos: readonly number[]): string {
  const antes = [...new Set(marcos.filter((d) => Number.isInteger(d) && d >= 0))].sort(
    (a, b) => b - a,
  );
  if (antes.length === 0) {
    return 'A plataforma avisa a empresa quando o documento vencer.';
  }
  const emDias = antes.map((d) =>
    d === 0 ? 'no dia do vencimento' : d === 1 ? '1 dia antes' : `${d} dias antes`,
  );
  const lista =
    emDias.length === 1
      ? emDias[0]
      : `${emDias.slice(0, -1).join(', ')} e ${emDias[emDias.length - 1]}`;
  return `A plataforma avisa a empresa ${lista}, e também depois que o prazo passar.`;
}

export type FormatoDisponivel = { mime: string; rotulo: string };

export type TipoNoCatalogo = {
  id: string;
  chave: string;
  nome: string;
  descricao: string | null;
  obrigatoriedade: Obrigatoriedade;
  rotuloObrigatoriedade: string;
  condicao: string | null;
  escopo: EscopoDocumento;
  rotuloEscopo: string;
  /** MIMEs gravados, na ordem em que estão. */
  formatos: string[];
  /** "PDF · JPG · PNG", para a linha da lista. */
  rotuloFormatos: string;
  /** Teto próprio do tipo, se houver. Nulo significa "vale o da plataforma". */
  tamanhoMaximoBytes: number | null;
  tamanhoMaximoMiB: number | null;
  rotuloTamanho: string;
  /** Prazo de validade em meses. Nulo é "não vence". */
  validadeMeses: number | null;
  /** "Vence em 12 meses" ou "Não vence", para a linha da lista. */
  rotuloValidade: string;
  sensivel: boolean;
  multiplos: boolean;
  ordem: number;
  ativo: boolean;
  uso: UsoDoTipo;
  /** Quem configurou por último, e quando. Nulo quando veio da migração. */
  atualizadoPor: string | null;
  atualizadoEm: string;
  /**
   * Por que desativar este tipo não vale agora. Nulo quando vale.
   * Mesma ordem de recusa de `editarTipoDocumento`: pedido vivo antes de
   * arquivo esperando decisão.
   */
  travaDesativar: string | null;
  /** Por que não é possível voltar a aceitar um arquivo só. Nulo quando vale. */
  travaMultiplos: string | null;
  /**
   * `true` quando tirar a marca de restrito precisa de confirmação porque já
   * existe arquivo guardado deste tipo.
   */
  exigeConfirmacaoDeclassificacao: boolean;
};

export type VisaoCatalogo = {
  tipos: TipoNoCatalogo[];
  /** Formatos que a plataforma sabe conferir por assinatura de conteúdo. */
  formatosDisponiveis: FormatoDisponivel[];
  /** Marcados por padrão no formulário de criação. */
  formatosPadrao: string[];
  /** Teto de tamanho da plataforma: nenhum tipo passa dele. */
  tetoGlobalBytes: number;
  tetoGlobalMiB: number;
  rotuloTetoGlobal: string;
  /**
   * O que a plataforma faz com o prazo de validade, em uma frase, derivada de
   * `AUTOMACAO_DOCUMENTO_DIAS_ANTES`. Escrita aqui e não no componente porque
   * a antecedência é configurável: fixar "30 dias antes" na tela seria a tela
   * afirmando algo que a rodada não cumpre.
   */
  avisoDaValidade: string;
  /** Limites de texto e de ordem, para a tela cobrar antes do servidor. */
  limites: typeof LIMITES_CATALOGO;
  /**
   * Ordem que o formulário de criação já vem preenchido: depois do último tipo.
   * Em branco o campo valeria 0, e o tipo novo nasceria no topo da lista do
   * interessado sem ninguém ter pedido isso.
   */
  ordemSugerida: number;
  obrigatoriedades: readonly Obrigatoriedade[];
  resumo: {
    ativos: number;
    inativos: number;
    obrigatorios: number;
    condicionais: number;
    restritos: number;
  };
};

/** Nome de quem configurou, lido uma vez por pessoa e não uma por linha. */
function nomesDosOperadores(db: Banco, ids: Array<string | null>): Map<string, string> {
  const unicos = [...new Set(ids.filter((id): id is string => Boolean(id)))];
  if (unicos.length === 0) return new Map();
  const marcas = unicos.map(() => '?').join(', ');
  const linhas = db.query<{ id: string; nome: string }>(
    `SELECT id, nome FROM users WHERE id IN (${marcas})`,
    unicos,
  );
  return new Map(linhas.map((l) => [l.id, l.nome]));
}

function travaDeDesativacao(uso: UsoDoTipo): string | null {
  if (uso.pendenciasVivas > 0) {
    const pedidos =
      uso.pendenciasVivas === 1
        ? 'Há 1 pedido deste documento em aberto com um interessado'
        : `Há ${uso.pendenciasVivas} pedidos deste documento em aberto com interessados`;
    return `${pedidos}. Encerre o pedido antes de desativar o tipo.`;
  }
  if (uso.dossiesAguardando > 0) {
    const arquivos =
      uso.dossiesAguardando === 1
        ? 'Há 1 arquivo deste tipo esperando análise ou reenvio'
        : `Há ${uso.dossiesAguardando} arquivos deste tipo esperando análise ou reenvio`;
    return `${arquivos}. Decida esses arquivos antes de desativar o tipo: desativado, o tipo sai da tela do Painel e da Central ao mesmo tempo.`;
  }
  return null;
}

function travaDeMultiplos(uso: UsoDoTipo, multiplos: boolean): string | null {
  if (!multiplos || uso.dossiesComTitulo === 0) return null;
  const arquivos =
    uso.dossiesComTitulo === 1
      ? 'já existe 1 arquivo enviado com título próprio'
      : `já existem ${uso.dossiesComTitulo} arquivos enviados com título próprio`;
  return `Não é possível voltar a aceitar um arquivo só: ${arquivos} neste tipo.`;
}

/** O catálogo inteiro, pronto para desenhar. Exige `catalogo_documento.gerenciar`. */
export function visaoDoCatalogo(db: Banco, ctx: Contexto): VisaoCatalogo {
  const linhas = catalogoComUso(db, ctx);
  const nomes = nomesDosOperadores(
    db,
    linhas.map(({ tipo }) => tipo.atualizado_por_user_id),
  );

  const tetoGlobalBytes = config.documentoTamanhoMaximoBytes;

  const tipos: TipoNoCatalogo[] = linhas.map(({ tipo, uso }) => {
    const formatos = formatosDoTipo(tipo);
    const obrigatoriedade = obrigatoriedadeConhecida(tipo.obrigatoriedade);
    const multiplos = tipo.multiplos === 1;
    const sensivel = tipo.sensivel === 1;

    return {
      id: tipo.id,
      chave: tipo.chave,
      nome: tipo.nome,
      descricao: tipo.descricao,
      obrigatoriedade,
      rotuloObrigatoriedade: ROTULO_OBRIGATORIEDADE[obrigatoriedade],
      condicao: tipo.condicao,
      escopo: tipo.escopo === 'REPRESENTANTE' ? 'REPRESENTANTE' : 'EMPRESA',
      rotuloEscopo: ROTULO_ESCOPO[tipo.escopo === 'REPRESENTANTE' ? 'REPRESENTANTE' : 'EMPRESA'],
      formatos,
      rotuloFormatos: formatos.map(rotuloDoFormato).join(' · '),
      tamanhoMaximoBytes: tipo.tamanho_maximo_bytes,
      tamanhoMaximoMiB:
        tipo.tamanho_maximo_bytes === null ? null : emMiB(tipo.tamanho_maximo_bytes),
      rotuloTamanho:
        tipo.tamanho_maximo_bytes === null
          ? `${tamanhoLegivel(tetoGlobalBytes)} (limite da plataforma)`
          : tamanhoLegivel(tipo.tamanho_maximo_bytes),
      // `== null` e não `=== null`: a coluna é nova (migração `108`), e banco
      // sem a migração devolve `undefined` num `SELECT *` — a tela anunciava
      // "Vence em undefined meses". Achado na verificação no navegador.
      validadeMeses: tipo.validade_meses ?? null,
      rotuloValidade:
        tipo.validade_meses == null
          ? 'Não vence'
          : tipo.validade_meses === 1
            ? 'Vence em 1 mês'
            : `Vence em ${tipo.validade_meses} meses`,
      sensivel,
      multiplos,
      ordem: tipo.ordem,
      ativo: tipo.ativo === 1,
      uso,
      atualizadoPor: tipo.atualizado_por_user_id
        ? (nomes.get(tipo.atualizado_por_user_id) ?? null)
        : null,
      atualizadoEm: dataHoraBR(tipo.atualizado_em),
      travaDesativar: travaDeDesativacao(uso),
      travaMultiplos: travaDeMultiplos(uso, multiplos),
      exigeConfirmacaoDeclassificacao: sensivel && uso.dossies > 0,
    };
  });

  return {
    tipos,
    formatosDisponiveis: FORMATOS_VERIFICAVEIS.map((mime) => ({
      mime,
      rotulo: rotuloDoFormato(mime),
    })),
    formatosPadrao: [...FORMATOS_MIME_PADRAO],
    tetoGlobalBytes,
    tetoGlobalMiB: tetoEmMiB(tetoGlobalBytes),
    rotuloTetoGlobal: tamanhoLegivel(tetoGlobalBytes),
    limites: LIMITES_CATALOGO,
    avisoDaValidade: fraseDoAviso(config.automacaoDocumentoDiasAntes),
    ordemSugerida: Math.min(
      LIMITES_CATALOGO.ordem.maximo,
      tipos.reduce((maior, t) => Math.max(maior, t.ordem), 0) + 10,
    ),
    obrigatoriedades: OBRIGATORIEDADES,
    resumo: {
      ativos: tipos.filter((t) => t.ativo).length,
      inativos: tipos.filter((t) => !t.ativo).length,
      obrigatorios: tipos.filter((t) => t.ativo && t.obrigatoriedade === 'OBRIGATORIO').length,
      condicionais: tipos.filter((t) => t.ativo && t.obrigatoriedade === 'CONDICIONAL').length,
      restritos: tipos.filter((t) => t.ativo && t.sensivel).length,
    },
  };
}
