/**
 * Borda de servidor da abertura e da resposta de chamado, na Central
 * (seção 5.8; tarefa 6.11).
 *
 * É a costura entre o formulário e `lib/suporte/chamados.ts`: confere a sessão
 * e o porteiro de mutação, lê as partes do `FormData` — inclusive os arquivos —
 * e devolve o estado que a tela redesenha. Nenhuma regra mora aqui: permissão,
 * validação, isolamento por empresa, varredura do arquivo, protocolo e trilha
 * são do serviço.
 *
 * A sessão é a única fonte da empresa. O formulário não carrega identificador
 * de organização: se carregasse, bastaria trocá-lo no navegador para abrir
 * chamado na ficha de outra empresa.
 *
 * O tamanho declarado do arquivo é conferido **antes** de ler os bytes para a
 * memória, como no envio de documento: `File.size` já vem do navegador, e
 * carregar 300 MB para descobrir no fim que passou do teto é trabalho jogado
 * fora. O resto — formato, extensão, assinatura do conteúdo e vírus — é do
 * serviço, que é quem sabe recusar com motivo.
 */
import { atorDoContexto, origemDoContexto } from '../auditoria.ts';
import { cabecalhosAtuais, requisicaoAtual, sessaoDaArea } from '../auth/servidor.ts';
import { config } from '../config/ambiente.ts';
import { banco } from '../db/driver.ts';
import { tamanhoLegivel } from '../dominio/formato.ts';
import { mensagemRecusa, protegerMutacao } from '../seguranca/requisicao.ts';
import type { ArquivoRecebido } from '../documentos/arquivo.ts';
import { MAX_ANEXOS_POR_ENVIO, mensagemRecusaEnvio } from './anexos.ts';
import { CAMPOS_CHAMADO, type EstadoAbertura, type EstadoResposta } from './chamado-tipos.ts';

import {
  abrirChamado,
  responderChamado,
  MENSAGEM_RECUSA,
  type ResultadoChamado,
} from './chamados.ts';

export { CAMPOS_CHAMADO } from './chamado-tipos.ts';
export type { EstadoAbertura, EstadoResposta } from './chamado-tipos.ts';

const MENSAGEM_SESSAO = 'Sua sessão expirou. Entre de novo e envie outra vez.';

function texto(dados: FormData, nome: string): string {
  const valor = dados.get(nome);
  return typeof valor === 'string' ? valor : '';
}

/** Sessão da Central mais a proteção de mutação, na ordem das outras bordas. */
function abrirBorda(dados: FormData) {
  const db = banco();
  const { ip, userAgent } = requisicaoAtual();

  const leitura = sessaoDaArea('CENTRAL');
  if (!leitura.ok) return { ok: false as const, erro: MENSAGEM_SESSAO };

  const protecao = protegerMutacao(
    db,
    { method: 'POST', headers: cabecalhosAtuais() },
    {
      area: 'CENTRAL',
      acao: 'api.mutacao',
      identidade: leitura.ctx.userId,
      sessaoId: leitura.sessao.id,
      enderecoDireto: ip,
    },
    dados,
  );
  if (!protecao.ok) return { ok: false as const, erro: mensagemRecusa(protecao) };

  return {
    ok: true as const,
    db,
    ctx: leitura.ctx,
    escrita: {
      ator: atorDoContexto(db, leitura.ctx),
      origem: origemDoContexto(leitura.ctx, { ip: protecao.ip, userAgent }),
    },
  };
}

type Arquivos =
  | { ok: true; arquivos: ArquivoRecebido[] }
  | { ok: false; erro: string };

/**
 * Lê as partes de arquivo do formulário.
 *
 * `instanceof File` e não "tem `arrayBuffer`": campo de texto com o mesmo nome
 * não passa por aqui disfarçado de arquivo. Parte vazia sem nome é o
 * `<input type="file">` que ninguém preencheu, e some em silêncio — não é erro.
 */
async function arquivosDoFormulario(dados: FormData): Promise<Arquivos> {
  const partes = dados
    .getAll(CAMPOS_CHAMADO.arquivos)
    .filter((valor): valor is File => valor instanceof File)
    // Parte de tamanho zero e o `<input type="file">` que ninguem preencheu:
    // o navegador manda a parte de qualquer jeito, com nome vazio em alguns
    // casos e com o nome do arquivo em outros. Ela some em silencio, e nao e
    // erro -- arquivo de zero byte nao e evidencia de nada. O teto de cima
    // continua valendo para as partes que tem conteudo.
    .filter((arquivo) => arquivo.size > 0);

  if (partes.length > MAX_ANEXOS_POR_ENVIO) {
    return { ok: false, erro: mensagemRecusaEnvio('anexos_demais', String(MAX_ANEXOS_POR_ENVIO)) };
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

/** Traduz a recusa do serviço para a tela, com erro de campo quando houver. */
function recusaParaTela(resultado: Extract<ResultadoChamado, { ok: false }>): {
  erro?: string;
  campos?: Record<string, string>;
} {
  if (resultado.motivo === 'anexo' && resultado.detalheAnexo) {
    return {
      erro: mensagemRecusaEnvio(resultado.detalheAnexo.motivo, resultado.detalheAnexo.detalhe),
    };
  }
  const campos = resultado.campos ?? {};
  const temCampo = Object.keys(campos).length > 0;
  // Com erro de campo, a faixa geral sairia repetindo o óbvio acima do campo
  // que já o diz.
  return temCampo
    ? { campos }
    : { erro: MENSAGEM_RECUSA[resultado.motivo] };
}

export async function processarAberturaDeChamado(
  dados: FormData,
  tentativa = Date.now(),
): Promise<EstadoAbertura> {
  const valores = {
    [CAMPOS_CHAMADO.categoria]: texto(dados, CAMPOS_CHAMADO.categoria),
    [CAMPOS_CHAMADO.assunto]: texto(dados, CAMPOS_CHAMADO.assunto),
    [CAMPOS_CHAMADO.descricao]: texto(dados, CAMPOS_CHAMADO.descricao),
    [CAMPOS_CHAMADO.prioridade]: texto(dados, CAMPOS_CHAMADO.prioridade),
  };

  const borda = abrirBorda(dados);
  if (!borda.ok) return { erro: borda.erro, valores, tentativa };

  const lidos = await arquivosDoFormulario(dados);
  if (!lidos.ok) return { erro: lidos.erro, valores, tentativa };

  const resultado = await abrirChamado(
    borda.db,
    borda.ctx,
    {
      categoria: valores[CAMPOS_CHAMADO.categoria]!,
      assunto: valores[CAMPOS_CHAMADO.assunto]!,
      descricao: valores[CAMPOS_CHAMADO.descricao]!,
      prioridadeSugerida: valores[CAMPOS_CHAMADO.prioridade]!,
      arquivos: lidos.arquivos,
    },
    borda.escrita,
  );

  if (!resultado.ok) return { ...recusaParaTela(resultado), valores, tentativa };

  return { aberto: { id: resultado.id, codigo: resultado.codigo }, tentativa };
}

export async function processarRespostaDeChamado(
  dados: FormData,
  tentativa = Date.now(),
): Promise<EstadoResposta> {
  const valores = { [CAMPOS_CHAMADO.corpo]: texto(dados, CAMPOS_CHAMADO.corpo) };

  const borda = abrirBorda(dados);
  if (!borda.ok) return { erro: borda.erro, valores, tentativa };

  const lidos = await arquivosDoFormulario(dados);
  if (!lidos.ok) return { erro: lidos.erro, valores, tentativa };

  const resultado = await responderChamado(
    borda.db,
    borda.ctx,
    {
      chamadoId: texto(dados, CAMPOS_CHAMADO.chamado),
      corpo: valores[CAMPOS_CHAMADO.corpo]!,
      arquivos: lidos.arquivos,
    },
    borda.escrita,
  );

  if (!resultado.ok) return { ...recusaParaTela(resultado), valores, tentativa };

  return { respondido: true, tentativa };
}
