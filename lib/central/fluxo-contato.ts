/**
 * Borda de servidor dos contatos da empresa, na Central (seção 5.2; tarefa 4.6).
 *
 * É a costura entre o formulário e `contatos.ts`: confere a sessão e o porteiro
 * de mutação, traduz o `FormData` e devolve o estado que a tela desenha.
 * Nenhuma regra mora aqui — permissão, validação, isolamento, o papel único e
 * a trilha são do serviço.
 *
 * A sessão é a única fonte da empresa. O formulário carrega o papel, que o
 * serviço confere contra a lista, e **não** carrega identificador de
 * organização nem de contato: se carregasse, bastaria trocá-lo no navegador
 * para escrever na ficha de outra empresa.
 */
import { atorDoContexto, origemDoContexto } from '../auditoria.ts';
import { cabecalhosAtuais, requisicaoAtual, sessaoDaArea } from '../auth/servidor.ts';
import { banco } from '../db/driver.ts';
import { mensagemRecusa, protegerMutacao } from '../seguranca/requisicao.ts';
import {
  MENSAGEM_RECUSA_CONTATO,
  removerContato,
  salvarContato,
  type EntradaContato,
} from './contatos.ts';
import { CAMPO_CONTATO, type EstadoContato } from './contatos-tipos.ts';

export type { EstadoContato } from './contatos-tipos.ts';

const MENSAGEM_SESSAO = 'Sua sessão expirou. Entre de novo e salve outra vez.';

function texto(dados: FormData, nome: string): string {
  const valor = dados.get(nome);
  return typeof valor === 'string' ? valor : '';
}

export function entradaDoContato(dados: FormData): EntradaContato {
  return {
    tipo: texto(dados, CAMPO_CONTATO.tipo),
    nome: texto(dados, CAMPO_CONTATO.nome),
    email: texto(dados, CAMPO_CONTATO.email),
    telefone: texto(dados, CAMPO_CONTATO.telefone),
    cargo: texto(dados, CAMPO_CONTATO.cargo),
    observacao: texto(dados, CAMPO_CONTATO.observacao),
  };
}

/** O que a tela redesenha quando a resposta é recusa. */
function devolver(dados: FormData): Record<string, string> {
  const valores: Record<string, string> = {};
  for (const nome of Object.values(CAMPO_CONTATO)) valores[nome] = texto(dados, nome);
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

/**
 * Nome do campo da regra → nome do campo deste formulário.
 *
 * Aviso pendurado em campo que a tela não tem é aviso que ninguém lê: o que
 * não estiver aqui vira mensagem geral.
 */
const CAMPO_DA_REGRA: Record<string, string> = {
  nome: CAMPO_CONTATO.nome,
  email: CAMPO_CONTATO.email,
  telefone: CAMPO_CONTATO.telefone,
  cargo: CAMPO_CONTATO.cargo,
  observacao: CAMPO_CONTATO.observacao,
};

export async function processarContato(
  dados: FormData,
  tentativa = Date.now(),
): Promise<EstadoContato> {
  const valores = devolver(dados);
  const borda = abrirBorda(dados);
  if (!borda.ok) return { erro: borda.erro, valores, tentativa };

  const resultado = salvarContato(borda.db, borda.ctx, entradaDoContato(dados), borda.escrita);

  if (!resultado.ok) {
    const campos: Record<string, string> = {};
    for (const [nome, mensagem] of Object.entries(resultado.erros ?? {})) {
      const daTela = CAMPO_DA_REGRA[nome];
      if (daTela) campos[daTela] = mensagem;
    }
    const temCampo = Object.keys(campos).length > 0;
    return {
      // Com erro de campo, a mensagem geral sairia repetindo o óbvio
      // ("confira os campos") acima do campo que já diz o que está errado.
      erro: temCampo ? undefined : MENSAGEM_RECUSA_CONTATO[resultado.motivo],
      campos: temCampo ? campos : undefined,
      valores,
      tentativa,
    };
  }

  return {
    salvo: true,
    papel: resultado.papel,
    criado: resultado.criado,
    alterados: resultado.alterados,
    tentativa,
  };
}

export async function processarRemocaoDeContato(
  dados: FormData,
  tentativa = Date.now(),
): Promise<EstadoContato> {
  const borda = abrirBorda(dados);
  if (!borda.ok) return { erro: borda.erro, tentativa };

  const resultado = removerContato(
    borda.db,
    borda.ctx,
    texto(dados, CAMPO_CONTATO.tipo),
    borda.escrita,
  );

  if (!resultado.ok) return { erro: MENSAGEM_RECUSA_CONTATO[resultado.motivo], tentativa };

  return { removido: true, papel: resultado.papel, tentativa };
}
