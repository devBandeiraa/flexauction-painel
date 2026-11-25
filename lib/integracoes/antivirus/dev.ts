/**
 * Adaptador de desenvolvimento da varredura antivírus.
 *
 * Devolve `NAO_VERIFICADO` para todo arquivo, porque é exatamente o que
 * acontece: não há varredura. A única exceção é a assinatura de teste EICAR,
 * que volta como `INFECTADO` — é o que permite exercitar o caminho de arquivo
 * barrado, em teste e à mão, sem fornecedor e sem vírus.
 *
 * Recusa iniciar em produção. Documento de cliente entrando sem varredura é
 * risco que a plataforma não assume em silêncio.
 */
import { log } from '../../log.ts';
import { recusarEmProducao } from '../porta.ts';
import {
  pareceAssinaturaDeTeste,
  type ArquivoParaVarrer,
  type PortaAntivirus,
  type ResultadoVarredura,
} from './porta.ts';

export const VARIAVEL_ADAPTADOR = 'ANTIVIRUS_ADAPTADOR';
export const INTEGRACAO = 'varredura antivírus';

export type PortaAntivirusDev = PortaAntivirus & {
  /** O que passou pela varredura, na ordem. Serve ao teste. */
  varridos(): readonly { sha256: string; status: string }[];
  limpar(): void;
};

export function criarAntivirusDev(): PortaAntivirusDev {
  recusarEmProducao(INTEGRACAO, VARIAVEL_ADAPTADOR);

  const historico: { sha256: string; status: string }[] = [];

  return {
    adaptador: 'dev',
    realizaOperacaoReal: false,

    async varrer(arquivo: ArquivoParaVarrer): Promise<ResultadoVarredura> {
      const infectado = pareceAssinaturaDeTeste(arquivo.conteudo);
      const resultado: ResultadoVarredura = {
        status: infectado ? 'INFECTADO' : 'NAO_VERIFICADO',
        detalhe: infectado ? 'EICAR-Test-File (assinatura de teste)' : null,
        adaptador: 'dev',
        verificadoEm: new Date().toISOString(),
      };
      historico.push({ sha256: arquivo.sha256, status: resultado.status });

      // Log sem nome de arquivo: nome original é dado do cliente e costuma
      // carregar razão social e CPF.
      log.info('antivirus.varredura', {
        adaptador: 'dev',
        status: resultado.status,
        sha256: arquivo.sha256,
        tamanhoBytes: arquivo.conteudo.byteLength,
        aviso:
          resultado.status === 'NAO_VERIFICADO'
            ? 'adaptador de desenvolvimento: nenhuma varredura real aconteceu'
            : undefined,
      });

      return resultado;
    },

    varridos: () => historico,
    limpar: () => {
      historico.length = 0;
    },
  };
}
