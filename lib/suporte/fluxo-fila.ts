/**
 * Borda de servidor das três mutações da fila: atribuir, classificar e
 * escrever (seção 6.8; tarefa 6.13).
 *
 * É a costura entre o formulário do Painel e `lib/suporte/fila.ts`: confere a
 * sessão e o porteiro de mutação (CSRF), lê as partes do `FormData` — inclusive
 * os arquivos — e devolve o estado que a tela redesenha. Nenhuma regra mora
 * aqui: permissão, escopo, transições válidas, visibilidade, varredura do
 * arquivo e trilha são do serviço, que o teste alcança sem simular o framework.
 *
 * O CSRF e a sessão vêm de `abrirPorteiroDoPainel`, o mesmo das outras
 * mutações do Painel. Três lugares conferindo CSRF é um lugar que amanhã deixa
 * de conferir.
 *
 * O chamado vem do formulário, por id, e **não** carrega organização: a
 * organização é lida do próprio chamado, dentro do serviço. Campo escondido de
 * empresa seria o campo trocado no navegador.
 */
import { config } from '../config/ambiente.ts';
import { tamanhoLegivel } from '../dominio/formato.ts';
import { abrirPorteiroDoPainel } from '../painel/porteiro.ts';
import type { ArquivoRecebido } from '../documentos/arquivo.ts';
import { mensagemRecusaEnvio } from './anexos.ts';
import { VISIBILIDADE_DO_CLIENTE } from './estados.ts';
import {
  atribuirChamado,
  classificarChamado,
  escreverNoChamado,
  MENSAGEM_RECUSA_FILA,
  type ResultadoFila,
} from './fila.ts';
import {
  CAMPOS_FILA,
  MANTER_STATUS,
  MAX_ANEXOS_DA_FLEX,
  SEM_RESPONSAVEL,
  type EstadoFila,
} from './fila-tipos.ts';

export { CAMPOS_FILA, MANTER_STATUS, SEM_RESPONSAVEL } from './fila-tipos.ts';
export type { EstadoFila } from './fila-tipos.ts';

function texto(dados: FormData, nome: string): string {
  const valor = dados.get(nome);
  return typeof valor === 'string' ? valor : '';
}

/** Traduz a recusa do serviço para a tela, com erro de campo quando houver. */
function recusaParaTela(resultado: Extract<ResultadoFila, { ok: false }>): {
  erro?: string;
  campos?: Record<string, string>;
} {
  if (resultado.motivo === 'anexo' && resultado.detalheAnexo) {
    return {
      erro: mensagemRecusaEnvio(resultado.detalheAnexo.motivo, resultado.detalheAnexo.detalhe),
    };
  }
  const campos = resultado.campos ?? {};
  // Com erro de campo, a faixa geral sairia repetindo o óbvio acima do campo
  // que já o diz.
  return Object.keys(campos).length > 0
    ? { campos }
    : { erro: MENSAGEM_RECUSA_FILA[resultado.motivo] };
}

type Arquivos = { ok: true; arquivos: ArquivoRecebido[] } | { ok: false; erro: string };

/**
 * Lê as partes de arquivo do formulário.
 *
 * Mesmo desenho da borda da Central: `instanceof File` para campo de texto não
 * passar disfarçado, parte de zero byte sumindo em silêncio, e o tamanho
 * declarado conferido **antes** de ler os bytes para a memória.
 */
async function arquivosDoFormulario(dados: FormData): Promise<Arquivos> {
  const partes = dados
    .getAll(CAMPOS_FILA.arquivos)
    .filter((valor): valor is File => valor instanceof File)
    .filter((arquivo) => arquivo.size > 0);

  if (partes.length > MAX_ANEXOS_DA_FLEX) {
    return { ok: false, erro: mensagemRecusaEnvio('anexos_demais', String(MAX_ANEXOS_DA_FLEX)) };
  }

  const arquivos: ArquivoRecebido[] = [];
  for (const parte of partes) {
    if (parte.size > config.documentoTamanhoMaximoBytes) {
      return {
        ok: false,
        erro: `${parte.name} tem ${tamanhoLegivel(parte.size)} e o limite é ${tamanhoLegivel(
          config.documentoTamanhoMaximoBytes,
        )}.`,
      };
    }
    arquivos.push({
      nomeOriginal: parte.name,
      tipoMime: parte.type,
      conteudo: new Uint8Array(await parte.arrayBuffer()),
    });
  }

  return { ok: true, arquivos };
}

export async function processarAtribuicao(
  dados: FormData,
  tentativa = Date.now(),
): Promise<EstadoFila> {
  const bruto = texto(dados, CAMPOS_FILA.responsavel);
  const valores = { [CAMPOS_FILA.responsavel]: bruto };

  const porteiro = abrirPorteiroDoPainel(dados);
  if (!porteiro.ok) return { erro: porteiro.erro, valores, tentativa };

  const resultado = atribuirChamado(
    porteiro.db,
    porteiro.ctx,
    {
      chamadoId: texto(dados, CAMPOS_FILA.chamado),
      // Campo vazio e "nenhum" querem a mesma coisa: devolver o chamado à fila.
      responsavelUserId: bruto === '' || bruto === SEM_RESPONSAVEL ? null : bruto,
    },
    porteiro.contexto,
  );

  if (!resultado.ok) return { ...recusaParaTela(resultado), valores, tentativa };

  return {
    feito: resultado.mudou
      ? 'Responsável atualizado.'
      : 'Esse já era o responsável: nada foi alterado.',
    tentativa,
  };
}

export async function processarClassificacao(
  dados: FormData,
  tentativa = Date.now(),
): Promise<EstadoFila> {
  const valores = {
    [CAMPOS_FILA.prioridade]: texto(dados, CAMPOS_FILA.prioridade),
    [CAMPOS_FILA.status]: texto(dados, CAMPOS_FILA.status),
  };

  const porteiro = abrirPorteiroDoPainel(dados);
  if (!porteiro.ok) return { erro: porteiro.erro, valores, tentativa };

  const resultado = classificarChamado(
    porteiro.db,
    porteiro.ctx,
    {
      chamadoId: texto(dados, CAMPOS_FILA.chamado),
      prioridade: valores[CAMPOS_FILA.prioridade]!,
      status: valores[CAMPOS_FILA.status] || MANTER_STATUS,
    },
    porteiro.contexto,
  );

  if (!resultado.ok) return { ...recusaParaTela(resultado), valores, tentativa };

  return {
    // Sem prometer prazo: a classificação só produz prazo quando existe
    // política para aquela prioridade, e quem diz isso é o bloco de SLA que a
    // releitura traz logo abaixo.
    feito: resultado.mudou
      ? 'Chamado classificado. O prazo de SLA ao lado já é o desta classificação.'
      : 'Nada mudou: a prioridade e o estado já eram esses.',
    tentativa,
  };
}

export async function processarEscrita(
  dados: FormData,
  tentativa = Date.now(),
): Promise<EstadoFila> {
  const visibilidade = texto(dados, CAMPOS_FILA.visibilidade);
  const valores = {
    [CAMPOS_FILA.corpo]: texto(dados, CAMPOS_FILA.corpo),
    [CAMPOS_FILA.visibilidade]: visibilidade,
  };

  const porteiro = abrirPorteiroDoPainel(dados);
  if (!porteiro.ok) return { erro: porteiro.erro, valores, tentativa };

  const lidos = await arquivosDoFormulario(dados);
  if (!lidos.ok) return { erro: lidos.erro, valores, tentativa };

  const resultado = await escreverNoChamado(
    porteiro.db,
    porteiro.ctx,
    {
      chamadoId: texto(dados, CAMPOS_FILA.chamado),
      corpo: valores[CAMPOS_FILA.corpo]!,
      visibilidade,
      arquivos: lidos.arquivos,
    },
    porteiro.contexto,
  );

  if (!resultado.ok) return { ...recusaParaTela(resultado), valores, tentativa };

  return {
    feito:
      visibilidade === VISIBILIDADE_DO_CLIENTE
        ? 'Resposta enviada. Ela aparece na Central do cliente.'
        : 'Comentário interno gravado. O cliente não o vê.',
    tentativa,
  };
}
