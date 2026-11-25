/**
 * Escolha do adaptador de consulta de CNPJ e ponto único de chamada.
 *
 * `CADASTRO_EMPRESA_ADAPTADOR` decide. Hoje existe só `dev`; contratado o
 * fornecedor, o adaptador novo entra em `ADAPTADORES` e a variável passa a
 * apontar para ele. Nenhum outro arquivo muda.
 */
import { config } from '../../config/ambiente.ts';
import { AdaptadorDesconhecidoError } from '../porta.ts';
import {
  criarPortaCadastroEmpresaDev,
  INTEGRACAO,
  VARIAVEL_ADAPTADOR,
} from './dev.ts';
import type { ConsultaCnpj, PortaCadastroEmpresa } from './porta.ts';

export * from './porta.ts';
export { criarPortaCadastroEmpresaDev } from './dev.ts';

const ADAPTADORES: Record<string, () => PortaCadastroEmpresa> = {
  dev: () => criarPortaCadastroEmpresaDev(),
};

let porta: PortaCadastroEmpresa | null = null;

export function portaCadastroEmpresa(): PortaCadastroEmpresa {
  if (porta) return porta;
  const escolhido = config.cadastroEmpresaAdaptador;
  const criar = ADAPTADORES[escolhido];
  if (!criar) {
    throw new AdaptadorDesconhecidoError(INTEGRACAO, escolhido, Object.keys(ADAPTADORES));
  }
  porta = criar();
  return porta;
}

export function definirPortaCadastroEmpresa(nova: PortaCadastroEmpresa | null): void {
  porta = nova;
}

/**
 * Consulta a situação cadastral sem nunca derrubar o fluxo de cadastro.
 *
 * Falha de rede, fornecedor fora do ar ou adaptador inexistente viram
 * `INDISPONIVEL`: o cadastro segue e a análise humana decide. É a regra da
 * porta, e fica aqui para que nenhuma tela precise lembrar dela.
 */
export async function consultarSituacaoCadastral(cnpj: string): Promise<ConsultaCnpj> {
  try {
    return await portaCadastroEmpresa().consultar(cnpj);
  } catch {
    return {
      situacao: 'INDISPONIVEL',
      consultadoEm: new Date().toISOString(),
      adaptador: 'indisponivel',
      consultaReal: false,
      observacao: 'a consulta de situação cadastral falhou; a análise segue sem ela',
    };
  }
}

export { VARIAVEL_ADAPTADOR, INTEGRACAO };
