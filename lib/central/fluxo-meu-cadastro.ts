/**
 * Fluxo da gravação dos dados da empresa (seção 5.2), no servidor.
 *
 * É a borda entre o formulário da Central e `salvarMeuCadastro`: confere o
 * porteiro de mutação, traduz o `FormData` e devolve o estado que a tela
 * desenha. Nenhuma regra mora aqui — validação, permissão, isolamento e trilha
 * são do serviço.
 *
 * A sessão é a única fonte da empresa. O formulário não carrega identificador
 * de organização nem de cadastro: se carregasse, bastaria trocá-lo no
 * navegador para escrever na ficha de outra empresa.
 */
import { atorDoContexto, origemDoContexto } from '../auditoria.ts';
import { cabecalhosAtuais, requisicaoAtual, sessaoDaArea } from '../auth/servidor.ts';
import { banco } from '../db/driver.ts';
import { mensagemRecusa, protegerMutacao } from '../seguranca/requisicao.ts';
import {
  CAMPOS_EDITAVEIS,
  MENSAGEM_RECUSA_MEU_CADASTRO,
  salvarMeuCadastro,
  type EntradaMeuCadastro,
} from './meu-cadastro.ts';
import type { EstadoDadosEmpresa } from './estados.ts';

export type { EstadoDadosEmpresa } from './estados.ts';

function texto(dados: FormData, nome: string): string {
  const valor = dados.get(nome);
  return typeof valor === 'string' ? valor : '';
}

export function entradaDosDadosDaEmpresa(dados: FormData): EntradaMeuCadastro {
  const entrada: Record<string, string> = {};
  for (const campo of CAMPOS_EDITAVEIS) entrada[campo.nome] = texto(dados, campo.nome);
  return entrada as EntradaMeuCadastro;
}

/** O que a tela redesenha quando a resposta é recusa. */
function devolver(dados: FormData): Record<string, string> {
  const valores: Record<string, string> = {};
  for (const campo of CAMPOS_EDITAVEIS) valores[campo.nome] = texto(dados, campo.nome);
  return valores;
}

export async function processarDadosDaEmpresa(
  dados: FormData,
  tentativa = Date.now(),
): Promise<EstadoDadosEmpresa> {
  const db = banco();
  const { ip, userAgent } = requisicaoAtual();
  const valores = devolver(dados);

  const leitura = sessaoDaArea('CENTRAL');
  if (!leitura.ok) {
    return {
      erro: 'Sua sessão expirou. Entre de novo e salve outra vez.',
      valores,
      tentativa,
    };
  }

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
  if (!protecao.ok) return { erro: mensagemRecusa(protecao), valores, tentativa };

  const resultado = salvarMeuCadastro(db, leitura.ctx, entradaDosDadosDaEmpresa(dados), {
    ator: atorDoContexto(db, leitura.ctx),
    origem: origemDoContexto(leitura.ctx, { ip: protecao.ip, userAgent }),
  });

  if (!resultado.ok) {
    return {
      erro: MENSAGEM_RECUSA_MEU_CADASTRO[resultado.motivo],
      campos: resultado.erros,
      valores,
      // A tela esconde o formulário só quando insistir nele não resolve.
      bloqueado: resultado.motivo === 'cadastro_em_preenchimento',
      tentativa,
    };
  }

  return { salvo: true, alterados: resultado.alterados, tentativa };
}
