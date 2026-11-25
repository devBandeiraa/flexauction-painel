/**
 * Base comum das integrações externas.
 *
 * Nenhum fornecedor foi contratado (gateway de pagamento, assinatura
 * eletrônica, e-mail, WhatsApp, cloud, emissão fiscal, monitoramento). Em vez
 * de escolher um, cada integração tem:
 *
 *   1. uma interface neutra, que é o que o resto do código conhece;
 *   2. um adaptador `dev`, que registra a operação e **se recusa a iniciar em
 *      produção** — assim um deploy esquecido falha ao subir, e não em silêncio
 *      na primeira cobrança;
 *   3. as variáveis correspondentes em `.env.example`.
 *
 * Contratar o fornecedor é escrever um adaptador novo e trocar o valor de
 * `*_ADAPTADOR`. Nada mais do código muda.
 */
import { emProducao } from '../config/ambiente.ts';

/** O adaptador de desenvolvimento foi acionado em produção. */
export class AdaptadorDeDesenvolvimentoEmProducaoError extends Error {
  constructor(integracao: string, variavel: string) {
    super(
      `A integração "${integracao}" está no adaptador de desenvolvimento e o ambiente é produção. ` +
        `Nenhuma operação real acontece por aqui. Contrate o fornecedor, escreva o adaptador e ` +
        `defina ${variavel} com o nome dele.`,
    );
    this.name = 'AdaptadorDeDesenvolvimentoEmProducaoError';
  }
}

/** O valor de `*_ADAPTADOR` não corresponde a nenhum adaptador existente. */
export class AdaptadorDesconhecidoError extends Error {
  constructor(integracao: string, valor: string, disponiveis: readonly string[]) {
    super(
      `Adaptador "${valor}" não existe para a integração "${integracao}". ` +
        `Disponíveis: ${disponiveis.join(', ')}. A escolha do fornecedor é decisão humana — ` +
        'veja "Pendências humanas" em docs/flex-progresso.md.',
    );
    this.name = 'AdaptadorDesconhecidoError';
  }
}

/**
 * Trava do adaptador de desenvolvimento. Chamada na criação, não no uso: o erro
 * aparece ao iniciar o processo, que é quando dá tempo de corrigir.
 */
export function recusarEmProducao(integracao: string, variavel: string): void {
  if (emProducao()) throw new AdaptadorDeDesenvolvimentoEmProducaoError(integracao, variavel);
}

/** Toda porta de integração se identifica, para log e para diagnóstico. */
export type Porta = {
  /** Nome do adaptador em uso, ex.: `dev`. */
  readonly adaptador: string;
  /** `false` quando o adaptador só simula a operação. */
  readonly realizaOperacaoReal: boolean;
};
