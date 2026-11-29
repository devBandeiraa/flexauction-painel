/**
 * Borda de servidor dos dados de cobrança, na Central (seção 5.5; tarefa 5.9).
 *
 * É a costura entre o formulário e `dados-cobranca.ts`: confere a sessão e o
 * porteiro de mutação, traduz o `FormData` e devolve o estado que a tela
 * desenha. Nenhuma regra mora aqui — permissão, validação, isolamento e trilha
 * são do serviço.
 *
 * A sessão é a única fonte da empresa. O formulário carrega o id do **contato**
 * escolhido, que o serviço confere contra os contatos financeiros vivos da
 * empresa da sessão, e **não** carrega identificador de organização: se
 * carregasse, bastaria trocá-lo no navegador para escrever na ficha de outra
 * empresa.
 */
import { atorDoContexto, origemDoContexto } from '../auditoria.ts';
import { cabecalhosAtuais, requisicaoAtual, sessaoDaArea } from '../auth/servidor.ts';
import { banco } from '../db/driver.ts';
import { mensagemRecusa, protegerMutacao } from '../seguranca/requisicao.ts';
import {
  gravarDadosDeCobranca,
  MENSAGEM_RECUSA_COBRANCA,
  type EntradaCobranca,
} from './dados-cobranca.ts';
import {
  CAMPO_COBRANCA,
  ROTULO_COBRANCA,
  type CampoDaCobranca,
  type EstadoCobranca,
} from './dados-cobranca-tipos.ts';

export type { EstadoCobranca } from './dados-cobranca-tipos.ts';

const MENSAGEM_SESSAO = 'Sua sessão expirou. Entre de novo e salve outra vez.';

function texto(dados: FormData, nome: string): string {
  const valor = dados.get(nome);
  return typeof valor === 'string' ? valor : '';
}

export function entradaDaCobranca(dados: FormData): EntradaCobranca {
  const entrada = {} as EntradaCobranca;
  for (const [campo, nome] of Object.entries(CAMPO_COBRANCA) as [
    CampoDaCobranca,
    string,
  ][]) {
    entrada[campo] = texto(dados, nome);
  }
  return entrada;
}

/** O que a tela redesenha quando a resposta é recusa. */
function devolver(dados: FormData): Record<string, string> {
  const valores: Record<string, string> = {};
  for (const nome of Object.values(CAMPO_COBRANCA)) valores[nome] = texto(dados, nome);
  return valores;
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

export async function processarDadosDeCobranca(
  dados: FormData,
  tentativa = Date.now(),
): Promise<EstadoCobranca> {
  const valores = devolver(dados);
  const borda = abrirBorda(dados);
  if (!borda.ok) return { erro: borda.erro, valores, tentativa };

  const resultado = gravarDadosDeCobranca(
    borda.db,
    borda.ctx,
    entradaDaCobranca(dados),
    borda.escrita,
  );

  if (!resultado.ok) {
    // Aviso pendurado em campo que a tela não tem é aviso que ninguém lê: o
    // nome do campo da regra é o mesmo nome do campo do formulário, então a
    // tradução é direta — e o que não existir em `CAMPO_COBRANCA` cai na
    // mensagem geral.
    const campos: Record<string, string> = {};
    for (const [campo, mensagem] of Object.entries(resultado.erros ?? {})) {
      const daTela = CAMPO_COBRANCA[campo as CampoDaCobranca];
      if (daTela) campos[daTela] = mensagem;
    }
    const temCampo = Object.keys(campos).length > 0;

    // Contato recusado aparece **nos dois lugares**: no seletor que a pessoa
    // acabou de mexer e como mensagem geral. A repetição é de propósito —
    // quando o seletor não está na tela (empresa sem contato financeiro vivo,
    // em que o campo é escondido), só o aviso geral sobra, e sem ele a
    // gravação seria recusada em silêncio.
    if (resultado.motivo === 'contato_invalido') {
      campos[CAMPO_COBRANCA.contato] = MENSAGEM_RECUSA_COBRANCA.contato_invalido;
      return {
        erro: MENSAGEM_RECUSA_COBRANCA.contato_invalido,
        campos,
        valores,
        tentativa,
      };
    }

    return {
      // Com erro de campo, a mensagem geral sairia repetindo o óbvio
      // ("confira os campos") acima do campo que já diz o que está errado.
      erro: temCampo ? undefined : MENSAGEM_RECUSA_COBRANCA[resultado.motivo],
      campos: temCampo ? campos : undefined,
      valores,
      tentativa,
    };
  }

  return { salvo: true, alterados: resultado.alterados, tentativa };
}

/** Os rótulos, reexportados para a tela não importar dois módulos. */
export { ROTULO_COBRANCA };
