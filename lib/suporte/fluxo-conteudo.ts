/**
 * Borda de servidor das quatro mutações do conteúdo de ajuda (seção 6.8;
 * tarefa 6.14): gravar comunicado, publicar/recolher comunicado, gravar
 * verbete e publicar/recolher verbete.
 *
 * É a costura entre o formulário do Painel e `lib/suporte/conteudo.ts`:
 * confere a sessão e o porteiro de mutação (CSRF), lê as partes do `FormData` e
 * devolve o estado que a tela redesenha. Nenhuma regra mora aqui — permissão,
 * escopo, validação, público-alvo, endereço de vídeo e trilha são do serviço,
 * que o teste alcança sem simular o framework.
 *
 * O CSRF e a sessão vêm de `abrirPorteiroDoPainel`, o mesmo das outras
 * mutações do Painel, pelo motivo escrito lá: três lugares conferindo CSRF é um
 * lugar que amanhã deixa de conferir.
 */
import { abrirPorteiroDoPainel } from '../painel/porteiro.ts';
import {
  CAMPOS_COMUNICADO,
  CAMPOS_VERBETE,
  type EstadoConteudo,
} from './conteudo-tipos.ts';
import {
  definirPublicacaoDeComunicado,
  definirPublicacaoDeVerbete,
  salvarComunicado,
  salvarVerbete,
  MENSAGEM_RECUSA_CONTEUDO,
  type ResultadoConteudo,
} from './conteudo.ts';

export { CAMPOS_COMUNICADO, CAMPOS_VERBETE } from './conteudo-tipos.ts';
export type { EstadoConteudo } from './conteudo-tipos.ts';

function texto(dados: FormData, nome: string): string {
  const valor = dados.get(nome);
  return typeof valor === 'string' ? valor : '';
}

/** Traduz a recusa do serviço para a tela, com erro de campo quando houver. */
function recusaParaTela(resultado: Extract<ResultadoConteudo, { ok: false }>): {
  erro?: string;
  campos?: Record<string, string>;
} {
  const campos = resultado.campos ?? {};
  // Com erro de campo, a faixa geral sairia repetindo o óbvio acima do campo
  // que já o diz.
  return Object.keys(campos).length > 0
    ? { campos }
    : { erro: MENSAGEM_RECUSA_CONTEUDO[resultado.motivo] };
}

export async function processarComunicado(
  dados: FormData,
  tentativa = Date.now(),
): Promise<EstadoConteudo> {
  const valores = {
    [CAMPOS_COMUNICADO.tipo]: texto(dados, CAMPOS_COMUNICADO.tipo),
    [CAMPOS_COMUNICADO.titulo]: texto(dados, CAMPOS_COMUNICADO.titulo),
    [CAMPOS_COMUNICADO.corpo]: texto(dados, CAMPOS_COMUNICADO.corpo),
    [CAMPOS_COMUNICADO.inicio]: texto(dados, CAMPOS_COMUNICADO.inicio),
    [CAMPOS_COMUNICADO.fim]: texto(dados, CAMPOS_COMUNICADO.fim),
    [CAMPOS_COMUNICADO.publico]: texto(dados, CAMPOS_COMUNICADO.publico),
  };

  const porteiro = abrirPorteiroDoPainel(dados);
  if (!porteiro.ok) return { erro: porteiro.erro, valores, tentativa };

  const resultado = salvarComunicado(
    porteiro.db,
    porteiro.ctx,
    {
      id: texto(dados, CAMPOS_COMUNICADO.id),
      tipo: valores[CAMPOS_COMUNICADO.tipo]!,
      titulo: valores[CAMPOS_COMUNICADO.titulo]!,
      corpo: valores[CAMPOS_COMUNICADO.corpo]!,
      vigenciaInicio: valores[CAMPOS_COMUNICADO.inicio]!,
      vigenciaFim: valores[CAMPOS_COMUNICADO.fim]!,
      publico: valores[CAMPOS_COMUNICADO.publico]!,
    },
    porteiro.contexto,
  );

  if (!resultado.ok) return { ...recusaParaTela(resultado), valores, tentativa };

  return {
    feito: resultado.criado
      ? 'Comunicado gravado como rascunho. Publique quando ele puder aparecer na Central.'
      : 'Comunicado atualizado.',
    tentativa,
  };
}

export async function processarPublicacaoDeComunicado(
  dados: FormData,
  tentativa = Date.now(),
): Promise<EstadoConteudo> {
  const publicar = texto(dados, CAMPOS_COMUNICADO.publicar) === 'sim';

  const porteiro = abrirPorteiroDoPainel(dados);
  if (!porteiro.ok) return { erro: porteiro.erro, tentativa };

  const resultado = definirPublicacaoDeComunicado(
    porteiro.db,
    porteiro.ctx,
    { id: texto(dados, CAMPOS_COMUNICADO.id), publicar },
    porteiro.contexto,
  );

  if (!resultado.ok) return { ...recusaParaTela(resultado), tentativa };

  // A frase depende da situação que o comunicado passou a ter: publicar um
  // comunicado cuja vigência já terminou não muda nada para o cliente, e
  // publicar um programado só muda no dia marcado. Dizer "ele aparece na
  // Central" nos três casos seria a tela afirmando um estado falso.
  const DEPOIS_DE_PUBLICAR: Record<string, string> = {
    ATIVO:
      'Comunicado publicado. Ele já aparece na Central das empresas do público-alvo, e sai de lá quando a vigência terminar.',
    PROGRAMADO:
      'Comunicado publicado. Ele aparece na Central no primeiro dia da vigência, e não antes.',
    ENCERRADO:
      'Comunicado publicado, mas a vigência dele já terminou: o cliente não o vê. Ajuste o período para ele aparecer.',
  };

  return {
    feito: publicar
      ? (DEPOIS_DE_PUBLICAR[resultado.situacao ?? 'ATIVO'] ?? DEPOIS_DE_PUBLICAR.ATIVO)
      : 'Comunicado recolhido. Ele saiu da Central agora.',
    tentativa,
  };
}

export async function processarVerbete(
  dados: FormData,
  tentativa = Date.now(),
): Promise<EstadoConteudo> {
  const valores = {
    [CAMPOS_VERBETE.tipo]: texto(dados, CAMPOS_VERBETE.tipo),
    [CAMPOS_VERBETE.categoria]: texto(dados, CAMPOS_VERBETE.categoria),
    [CAMPOS_VERBETE.titulo]: texto(dados, CAMPOS_VERBETE.titulo),
    [CAMPOS_VERBETE.corpo]: texto(dados, CAMPOS_VERBETE.corpo),
    [CAMPOS_VERBETE.video]: texto(dados, CAMPOS_VERBETE.video),
    [CAMPOS_VERBETE.ordem]: texto(dados, CAMPOS_VERBETE.ordem),
    [CAMPOS_VERBETE.publico]: texto(dados, CAMPOS_VERBETE.publico),
  };

  const porteiro = abrirPorteiroDoPainel(dados);
  if (!porteiro.ok) return { erro: porteiro.erro, valores, tentativa };

  const resultado = salvarVerbete(
    porteiro.db,
    porteiro.ctx,
    {
      id: texto(dados, CAMPOS_VERBETE.id),
      tipo: valores[CAMPOS_VERBETE.tipo]!,
      categoria: valores[CAMPOS_VERBETE.categoria]!,
      titulo: valores[CAMPOS_VERBETE.titulo]!,
      corpo: valores[CAMPOS_VERBETE.corpo]!,
      videoUrl: valores[CAMPOS_VERBETE.video]!,
      ordem: valores[CAMPOS_VERBETE.ordem]!,
      publico: valores[CAMPOS_VERBETE.publico]!,
    },
    porteiro.contexto,
  );

  if (!resultado.ok) return { ...recusaParaTela(resultado), valores, tentativa };

  return {
    feito: resultado.criado
      ? 'Verbete gravado como rascunho. Publique quando ele puder aparecer na Central.'
      : 'Verbete atualizado.',
    tentativa,
  };
}

export async function processarPublicacaoDeVerbete(
  dados: FormData,
  tentativa = Date.now(),
): Promise<EstadoConteudo> {
  const publicar = texto(dados, CAMPOS_VERBETE.publicar) === 'sim';

  const porteiro = abrirPorteiroDoPainel(dados);
  if (!porteiro.ok) return { erro: porteiro.erro, tentativa };

  const resultado = definirPublicacaoDeVerbete(
    porteiro.db,
    porteiro.ctx,
    { id: texto(dados, CAMPOS_VERBETE.id), publicar },
    porteiro.contexto,
  );

  if (!resultado.ok) return { ...recusaParaTela(resultado), tentativa };

  return {
    feito: publicar
      ? 'Verbete publicado. Ele já aparece na ajuda da Central.'
      : 'Verbete recolhido. Ele saiu da ajuda da Central agora.',
    tentativa,
  };
}
