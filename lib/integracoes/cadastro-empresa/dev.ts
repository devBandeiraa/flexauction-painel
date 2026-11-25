/**
 * Adaptador de desenvolvimento da consulta de situação cadastral.
 *
 * Não consulta nada e **não finge** consultar: devolve `NAO_CONSULTADA`, que é
 * a verdade — ninguém olhou a situação desta empresa. Inventar `ATIVA` aqui
 * seria plantar no banco uma informação que a equipe comercial leria como se
 * tivesse vindo da Receita.
 *
 * Recusa iniciar em produção, como toda porta sem fornecedor contratado.
 *
 * Para exercitar a tela com os outros estados existe `respostasFixas`: o teste
 * e o ambiente local dizem, por CNPJ, o que a consulta deve devolver.
 */
import { log } from '../../log.ts';
import { recusarEmProducao } from '../porta.ts';
import { apenasDigitos } from '../../dominio/documentos-br.ts';
import type { ConsultaCnpj, PortaCadastroEmpresa, SituacaoCadastral } from './porta.ts';

export const VARIAVEL_ADAPTADOR = 'CADASTRO_EMPRESA_ADAPTADOR';
export const INTEGRACAO = 'consulta de situação cadastral de CNPJ';

export type PortaCadastroEmpresaDev = PortaCadastroEmpresa & {
  /** Fixa a resposta de um CNPJ. Usado por teste e por massa local. */
  responder(cnpj: string, resposta: Partial<ConsultaCnpj> & { situacao: SituacaoCadastral }): void;
  /** CNPJs consultados, na ordem. */
  consultados(): readonly string[];
  limpar(): void;
};

export function criarPortaCadastroEmpresaDev(opcoes?: {
  respostasFixas?: Record<string, Partial<ConsultaCnpj> & { situacao: SituacaoCadastral }>;
  agora?: () => Date;
}): PortaCadastroEmpresaDev {
  recusarEmProducao(INTEGRACAO, VARIAVEL_ADAPTADOR);

  const fixas = new Map<string, Partial<ConsultaCnpj> & { situacao: SituacaoCadastral }>();
  for (const [cnpj, resposta] of Object.entries(opcoes?.respostasFixas ?? {})) {
    fixas.set(apenasDigitos(cnpj), resposta);
  }
  const vistos: string[] = [];
  const agora = opcoes?.agora ?? (() => new Date());

  return {
    adaptador: 'dev',
    realizaOperacaoReal: false,

    async consultar(cnpj: string): Promise<ConsultaCnpj> {
      const normalizado = apenasDigitos(cnpj);
      vistos.push(normalizado);

      const fixa = fixas.get(normalizado);
      const resultado: ConsultaCnpj = {
        situacao: fixa?.situacao ?? 'NAO_CONSULTADA',
        razaoSocial: fixa?.razaoSocial,
        nomeFantasia: fixa?.nomeFantasia,
        atividadePrincipal: fixa?.atividadePrincipal,
        consultadoEm: agora().toISOString(),
        adaptador: 'dev',
        consultaReal: false,
        observacao:
          fixa?.observacao ??
          (fixa
            ? undefined
            : 'adaptador de desenvolvimento: nenhuma consulta externa aconteceu'),
      };

      // O CNPJ é dado de empresa, não segredo, mas o log leva só os quatro
      // últimos dígitos: linha de log não é lugar de base de cadastro.
      log.info('cadastro_empresa.consulta_simulada', {
        cnpjFinal: normalizado.slice(-4),
        situacao: resultado.situacao,
        aviso: 'adaptador de desenvolvimento: nenhuma consulta real foi feita',
      });

      return resultado;
    },

    responder(cnpj, resposta) {
      fixas.set(apenasDigitos(cnpj), resposta);
    },
    consultados: () => vistos,
    limpar: () => {
      vistos.length = 0;
      fixas.clear();
    },
  };
}
