/**
 * Escolha do adaptador de consulta de CNPJ e ponto único de chamada.
 *
 * `CADASTRO_EMPRESA_ADAPTADOR` decide. Hoje existe só `dev`; contratado o
 * fornecedor, o adaptador novo entra em `ADAPTADORES` e a variável passa a
 * apontar para ele. Nenhum outro arquivo muda.
 */
import { config } from '../../config/ambiente.ts';
import {
  AdaptadorDeDesenvolvimentoEmProducaoError,
  AdaptadorDesconhecidoError,
} from '../porta.ts';
import { log } from '../../log.ts';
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
  } catch (erro) {
    // Erro de **configuração** não é indisponibilidade do fornecedor: engolir o
    // `AdaptadorDeDesenvolvimentoEmProducaoError` faria o processo subir em
    // produção com o adaptador `dev`, carimbar `INDISPONIVEL` em todo lead novo
    // e esconder o deploy errado — o oposto do que a porta promete. Os dois
    // erros de arranque sobem; só a falha do fornecedor vira `INDISPONIVEL`.
    if (
      erro instanceof AdaptadorDeDesenvolvimentoEmProducaoError ||
      erro instanceof AdaptadorDesconhecidoError
    ) {
      log.error('integracao.cadastro_empresa.configuracao_invalida', {
        integracao: INTEGRACAO,
        variavel: VARIAVEL_ADAPTADOR,
        erro: erro.name,
      });
      throw erro;
    }
    // Indisponibilidade segue sendo tolerada, mas deixa rastro: sem esta linha
    // o fornecedor podia estar fora do ar há dias sem ninguém saber.
    log.warn('integracao.cadastro_empresa.indisponivel', {
      integracao: INTEGRACAO,
      erro: erro instanceof Error ? erro.name : 'desconhecido',
    });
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
