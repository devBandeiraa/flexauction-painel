/**
 * Fluxo do passo da empresa (seção 4.3) do lado do servidor.
 *
 * A sessão é a única fonte do tenant: `sessaoDaArea('CENTRAL')` devolve o
 * contexto, e é dele que `salvarDadosEmpresa` tira a organização. Nenhum id de
 * lead vem do formulário — se viesse, bastaria trocá-lo no navegador para
 * escrever no cadastro de outra empresa.
 */
import { banco } from '../db/driver.ts';
import { protegerMutacao, mensagemRecusa } from '../seguranca/requisicao.ts';
import { cabecalhosAtuais, requisicaoAtual, sessaoDaArea } from '../auth/servidor.ts';
import { atorDoContexto, origemDoContexto } from '../auditoria.ts';
import {
  MENSAGEM_RECUSA_EMPRESA,
  salvarDadosEmpresa,
  type EntradaEmpresa,
} from './dados-empresa.ts';
import type { EstadoEmpresa } from './estados.ts';

export type { EstadoEmpresa } from './estados.ts';

const CAMPOS: readonly (keyof EntradaEmpresa)[] = [
  'razaoSocial',
  'nomeFantasia',
  'inscricaoEstadual',
  'inscricaoMunicipal',
  'cep',
  'logradouro',
  'numero',
  'complemento',
  'bairro',
  'cidade',
  'uf',
  'site',
  'emailGeral',
  'telefoneGeral',
  'representanteNome',
  'representanteCpf',
  'representanteCargo',
  'representantePoderes',
  'financeiroNome',
  'financeiroEmail',
  'financeiroTelefone',
  'tecnicoNome',
  'tecnicoEmail',
  'tecnicoTelefone',
];

function texto(dados: FormData, nome: string): string {
  const valor = dados.get(nome);
  return typeof valor === 'string' ? valor : '';
}

export function entradaDaEmpresa(dados: FormData): EntradaEmpresa {
  const entrada: Record<string, string> = {};
  for (const campo of CAMPOS) entrada[campo] = texto(dados, campo);
  return entrada as unknown as EntradaEmpresa;
}

/** O que a tela redesenha quando a resposta é erro. */
function devolver(dados: FormData): Record<string, string> {
  const valores: Record<string, string> = {};
  for (const campo of CAMPOS) valores[campo] = texto(dados, campo);
  return valores;
}

export function processarEmpresa(dados: FormData, tentativa = Date.now()): EstadoEmpresa {
  const db = banco();
  const { ip, userAgent } = requisicaoAtual();

  const leitura = sessaoDaArea('CENTRAL');
  if (!leitura.ok) {
    // A página só renderiza com sessão válida; chegar aqui sem ela significa
    // sessão expirada no meio do preenchimento. A mensagem diz o que fazer, e
    // o formulário fica na tela para a pessoa não perder o que digitou.
    return {
      erro: 'Sua sessão expirou. Abra a Central em outra aba, entre de novo e salve novamente.',
      valores: devolver(dados),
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
  if (!protecao.ok) {
    return { erro: mensagemRecusa(protecao), valores: devolver(dados), tentativa };
  }

  const resultado = salvarDadosEmpresa(db, leitura.ctx, entradaDaEmpresa(dados), {
    ator: atorDoContexto(db, leitura.ctx),
    origem: origemDoContexto(leitura.ctx, { ip: protecao.ip, userAgent }),
  });

  if (!resultado.ok) {
    if (resultado.motivo === 'dados_invalidos') {
      return { campos: resultado.erros, valores: devolver(dados), tentativa };
    }
    return {
      erro: MENSAGEM_RECUSA_EMPRESA[resultado.motivo],
      bloqueado: resultado.motivo === 'cadastro_enviado',
      valores: devolver(dados),
      tentativa,
    };
  }

  return { salvo: true, alterados: resultado.camposAlterados.length, tentativa };
}
