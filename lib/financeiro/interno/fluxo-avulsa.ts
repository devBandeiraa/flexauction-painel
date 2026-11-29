/**
 * Borda de servidor da cobrança avulsa (seção 6.5; tarefa 5.10).
 *
 * É a costura entre o formulário do Painel e `contas-a-receber.ts`: confere a
 * sessão e o porteiro de mutação, traduz o `FormData` e devolve o estado que a
 * tela desenha. Nenhuma regra mora aqui — permissão, validação, a regra de só
 * faturar cliente promovido, o recorte por empresa e a trilha são do serviço.
 *
 * A empresa **vem do formulário**, como nas outras bordas do Painel: esta é a
 * tela da Flex, que atende muitas empresas, e o serviço confere que a sessão é
 * de escopo `FLEX` com `financeiro.editar`. Sessão de cliente que mandasse este
 * `FormData` é recusada por escopo antes de qualquer escrita.
 */
import { atorDoContexto, origemDoContexto } from '../../auditoria.ts';
import { cabecalhosAtuais, requisicaoAtual, sessaoDaArea } from '../../auth/servidor.ts';
import { banco } from '../../db/driver.ts';
import { reaisParaCentavos } from '../../dominio/dinheiro.ts';
import { mensagemRecusa, protegerMutacao } from '../../seguranca/requisicao.ts';
import {
  MENSAGEM_RECUSA_AVULSA,
  criarCobrancaAvulsa,
  type EntradaAvulsa,
} from './contas-a-receber.ts';
import {
  CAMPO_AVULSA,
  ITENS_MAXIMOS_AVULSA,
  campoDoItem,
  type EstadoAvulsa,
} from './contas-tipos.ts';

export type { EstadoAvulsa } from './contas-tipos.ts';

const MENSAGEM_SESSAO = 'Sua sessão expirou. Entre de novo e envie outra vez.';

function texto(dados: FormData, nome: string): string {
  const valor = dados.get(nome);
  return typeof valor === 'string' ? valor : '';
}

/**
 * Lê os itens do `FormData`.
 *
 * `itens` diz quantas linhas o formulário mandou; o número é limitado ao teto
 * antes de virar laço, para um `itens=999999` não gerar um milhão de
 * iterações. Menos de uma linha vira uma: a validação precisa de algo para
 * recusar com o nome do campo.
 */
export function entradaDaAvulsa(dados: FormData): EntradaAvulsa {
  const bruto = Number(texto(dados, CAMPO_AVULSA.itens).trim());
  const quantas = Number.isInteger(bruto)
    ? Math.min(Math.max(bruto, 1), ITENS_MAXIMOS_AVULSA)
    : 1;

  const itens = Array.from({ length: quantas }, (_, indice) => ({
    descricao: texto(dados, campoDoItem('descricao', indice)),
    tipoReceita: texto(dados, campoDoItem('tipo', indice)),
    quantidade: texto(dados, campoDoItem('quantidade', indice)).trim() || '1',
    valorCentavos: reaisParaCentavos(texto(dados, campoDoItem('valor', indice))),
  }));

  return {
    organizacao: texto(dados, CAMPO_AVULSA.organizacao),
    competencia: texto(dados, CAMPO_AVULSA.competencia).trim(),
    vencimento: texto(dados, CAMPO_AVULSA.vencimento).trim(),
    itens,
  };
}

/** Sessão do Painel mais a proteção de mutação, na ordem das outras bordas. */
function abrirBorda(dados: FormData) {
  const db = banco();
  const { ip, userAgent } = requisicaoAtual();

  const leitura = sessaoDaArea('PAINEL');
  if (!leitura.ok) return { ok: false as const, erro: MENSAGEM_SESSAO };

  const protecao = protegerMutacao(
    db,
    { method: 'POST', headers: cabecalhosAtuais() },
    {
      area: 'PAINEL',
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

export async function processarCobrancaAvulsa(
  dados: FormData,
  tentativa = Date.now(),
): Promise<EstadoAvulsa> {
  const borda = abrirBorda(dados);
  if (!borda.ok) return { erro: borda.erro, tentativa };

  const resultado = criarCobrancaAvulsa(
    borda.db,
    borda.ctx,
    entradaDaAvulsa(dados),
    borda.escrita,
  );

  if (!resultado.ok) {
    const campos = resultado.campos ?? {};
    const temCampo = Object.keys(campos).length > 0;
    return {
      // Com erro de campo, a mensagem geral sairia repetindo o óbvio acima do
      // campo que já diz o que está errado.
      erro: temCampo ? undefined : MENSAGEM_RECUSA_AVULSA[resultado.motivo],
      campos: temCampo ? campos : undefined,
      tentativa,
    };
  }

  return {
    criada: { numero: resultado.numero, totalCentavos: resultado.totalCentavos },
    tentativa,
  };
}
