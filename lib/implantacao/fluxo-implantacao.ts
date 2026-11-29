/**
 * Borda de servidor das mutações da ficha de implantação (seção 6.8 e os
 * estados da seção 7; tarefa 6.15).
 *
 * É a costura entre o formulário do Painel e `lib/implantacao/implantacao.ts`:
 * confere a sessão e o porteiro de mutação (CSRF), lê as partes do `FormData` e
 * devolve o estado que a tela redesenha. Nenhuma regra mora aqui — permissão,
 * escopo, transições válidas, limite de texto e trilha são do serviço, que o
 * teste alcança sem simular o framework.
 *
 * A empresa **vem** do formulário, ao contrário da fila de chamados, onde a
 * organização é lida do próprio chamado. Aqui ela é o alvo da ação, não um
 * detalhe dele: a ficha é "a implantação da empresa X", e a URL já a carrega.
 * Isso não a torna confiável — `empresaViva` e o repositório conferem a empresa
 * declarada dentro do serviço, e é lá que um id trocado no navegador para.
 */
import { abrirPorteiroDoPainel } from '../painel/porteiro.ts';
import {
  abrirImplantacao,
  definirConclusaoDoItem,
  mudarEstadoDaImplantacao,
  removerItem,
  salvarItem,
  MENSAGEM_RECUSA,
  type ResultadoImplantacao,
} from './implantacao.ts';
import { ROTULO_ESTADO, eEstadoImplantacao } from './estados.ts';
import {
  CAMPOS_IMPLANTACAO,
  SEM_RESPONSAVEL_IMPLANTACAO,
  type EstadoImplantacaoTela,
} from './implantacao-tipos.ts';

export { CAMPOS_IMPLANTACAO, SEM_RESPONSAVEL_IMPLANTACAO } from './implantacao-tipos.ts';
export type { EstadoImplantacaoTela } from './implantacao-tipos.ts';

function texto(dados: FormData, nome: string): string {
  const valor = dados.get(nome);
  return typeof valor === 'string' ? valor : '';
}

/**
 * Caixa marcada: o navegador só manda a parte quando ela está marcada, então
 * ausência é `false`. O valor em si não importa.
 */
function marcado(dados: FormData, nome: string): boolean {
  return dados.get(nome) !== null;
}

/** Traduz a recusa do serviço para a tela, com erro de campo quando houver. */
function recusaParaTela(resultado: Extract<ResultadoImplantacao, { ok: false }>): {
  erro?: string;
  campos?: Record<string, string>;
} {
  const campos = resultado.campos ?? {};
  // Com erro de campo, a faixa geral sairia repetindo o óbvio acima do campo
  // que já o diz.
  return Object.keys(campos).length > 0
    ? { campos }
    : { erro: MENSAGEM_RECUSA[resultado.motivo] };
}

export async function processarAbertura(
  dados: FormData,
  tentativa = Date.now(),
): Promise<EstadoImplantacaoTela> {
  const porteiro = abrirPorteiroDoPainel(dados);
  if (!porteiro.ok) return { erro: porteiro.erro, tentativa };

  const resultado = abrirImplantacao(
    porteiro.db,
    porteiro.ctx,
    texto(dados, CAMPOS_IMPLANTACAO.empresa),
    porteiro.contexto,
  );
  if (!resultado.ok) return { ...recusaParaTela(resultado), tentativa };

  return {
    feito:
      resultado.feito ??
      'Implantação aberta com o checklist de partida. Tire ou acrescente o que este cliente exige.',
    tentativa,
  };
}

export async function processarEstado(
  dados: FormData,
  tentativa = Date.now(),
): Promise<EstadoImplantacaoTela> {
  const destino = texto(dados, CAMPOS_IMPLANTACAO.estado);
  const responsavel = texto(dados, CAMPOS_IMPLANTACAO.responsavel);
  const valores = {
    [CAMPOS_IMPLANTACAO.estado]: destino,
    [CAMPOS_IMPLANTACAO.responsavel]: responsavel,
    [CAMPOS_IMPLANTACAO.observacao]: texto(dados, CAMPOS_IMPLANTACAO.observacao),
  };

  const porteiro = abrirPorteiroDoPainel(dados);
  if (!porteiro.ok) return { erro: porteiro.erro, valores, tentativa };

  const resultado = mudarEstadoDaImplantacao(
    porteiro.db,
    porteiro.ctx,
    {
      organizacaoId: texto(dados, CAMPOS_IMPLANTACAO.empresa),
      estado: destino,
      // Repassado cru: `manter`, `nenhum` e um id são três pedidos diferentes,
      // e quem os distingue é o serviço, num lugar só.
      responsavelUserId: responsavel,
      observacao: valores[CAMPOS_IMPLANTACAO.observacao]!,
    },
    porteiro.contexto,
  );
  if (!resultado.ok) return { ...recusaParaTela(resultado), valores, tentativa };

  // A frase nomeia o estado novo em vez de dizer "gravado": é o estado que a
  // pessoa estava mudando, e dizê-lo de volta é a confirmação de que o sistema
  // entendeu o pedido certo. `CONCLUIDA` ganha a consequência, porque é a única
  // transição que destrava outra coisa.
  const rotulo = eEstadoImplantacao(destino) ? ROTULO_ESTADO[destino] : destino;
  return {
    feito:
      resultado.feito ??
      (destino === 'CONCLUIDA'
        ? 'Implantação concluída. O acesso ao produto desta empresa já pode ser liberado na ficha do cliente.'
        : `Implantação em "${rotulo}".`),
    tentativa,
  };
}

export async function processarItem(
  dados: FormData,
  tentativa = Date.now(),
): Promise<EstadoImplantacaoTela> {
  const id = texto(dados, CAMPOS_IMPLANTACAO.item);
  const valores = {
    [CAMPOS_IMPLANTACAO.titulo]: texto(dados, CAMPOS_IMPLANTACAO.titulo),
    [CAMPOS_IMPLANTACAO.lado]: texto(dados, CAMPOS_IMPLANTACAO.lado),
    [CAMPOS_IMPLANTACAO.observacaoItem]: texto(dados, CAMPOS_IMPLANTACAO.observacaoItem),
  };

  const porteiro = abrirPorteiroDoPainel(dados);
  if (!porteiro.ok) return { erro: porteiro.erro, valores, tentativa };

  const resultado = salvarItem(
    porteiro.db,
    porteiro.ctx,
    {
      organizacaoId: texto(dados, CAMPOS_IMPLANTACAO.empresa),
      id,
      titulo: valores[CAMPOS_IMPLANTACAO.titulo]!,
      obrigatorio: marcado(dados, CAMPOS_IMPLANTACAO.obrigatorio),
      responsavel: valores[CAMPOS_IMPLANTACAO.lado]!,
      observacao: valores[CAMPOS_IMPLANTACAO.observacaoItem]!,
    },
    porteiro.contexto,
  );
  if (!resultado.ok) return { ...recusaParaTela(resultado), valores, tentativa };

  return {
    feito: resultado.feito ?? (id === '' ? 'Item acrescentado ao checklist.' : 'Item atualizado.'),
    tentativa,
  };
}

export async function processarConclusao(
  dados: FormData,
  tentativa = Date.now(),
): Promise<EstadoImplantacaoTela> {
  const porteiro = abrirPorteiroDoPainel(dados);
  if (!porteiro.ok) return { erro: porteiro.erro, tentativa };

  const concluir = marcado(dados, CAMPOS_IMPLANTACAO.concluir);
  const resultado = definirConclusaoDoItem(
    porteiro.db,
    porteiro.ctx,
    {
      organizacaoId: texto(dados, CAMPOS_IMPLANTACAO.empresa),
      id: texto(dados, CAMPOS_IMPLANTACAO.item),
      concluir,
    },
    porteiro.contexto,
  );
  if (!resultado.ok) return { ...recusaParaTela(resultado), tentativa };

  return {
    feito: resultado.feito ?? (concluir ? 'Item marcado como concluído.' : 'Item reaberto.'),
    tentativa,
  };
}

export async function processarRemocaoDeItem(
  dados: FormData,
  tentativa = Date.now(),
): Promise<EstadoImplantacaoTela> {
  const porteiro = abrirPorteiroDoPainel(dados);
  if (!porteiro.ok) return { erro: porteiro.erro, tentativa };

  const resultado = removerItem(
    porteiro.db,
    porteiro.ctx,
    {
      organizacaoId: texto(dados, CAMPOS_IMPLANTACAO.empresa),
      id: texto(dados, CAMPOS_IMPLANTACAO.item),
    },
    porteiro.contexto,
  );
  if (!resultado.ok) return { ...recusaParaTela(resultado), tentativa };

  return { feito: resultado.feito ?? 'Item retirado do checklist.', tentativa };
}
