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
import { foraDeDesenvolvimentoLocal } from '../config/ambiente.ts';

/** O adaptador de desenvolvimento foi acionado fora do desenvolvimento local. */
export class AdaptadorDeDesenvolvimentoEmProducaoError extends Error {
  constructor(integracao: string, variavel: string) {
    super(
      `A integração "${integracao}" está no adaptador de desenvolvimento e o ambiente não é ` +
        `desenvolvimento local (NODE_ENV=production, ou APP_URL fora de localhost). ` +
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
 *
 * A trava **não** depende só de `NODE_ENV`, pelo mesmo motivo que
 * `segredoObrigatorio` deixou de depender: `ambiente()` devolve `development`
 * para variável ausente ou desconhecida, e o processo que mais importa aqui —
 * a rodada de cobrança num agendador, `node` puro — costuma rodar sem
 * `NODE_ENV`. Nesse caso o e-mail `dev` subiria calado, `cobranca_alertas`
 * registraria o aviso e o `UNIQUE (invoice_id, tipo, marco)` impediria o aviso
 * verdadeiro de sair depois: o banco afirmando avisado, o cliente sem receber
 * nada (achado da revisão do portão da fase 5). Vale o mesmo critério do
 * segredo: fora de produção **e** servindo em localhost.
 */
export function recusarEmProducao(integracao: string, variavel: string): void {
  if (foraDeDesenvolvimentoLocal()) {
    throw new AdaptadorDeDesenvolvimentoEmProducaoError(integracao, variavel);
  }
}

/** Toda porta de integração se identifica, para log e para diagnóstico. */
export type Porta = {
  /** Nome do adaptador em uso, ex.: `dev`. */
  readonly adaptador: string;
  /** `false` quando o adaptador só simula a operação. */
  readonly realizaOperacaoReal: boolean;
};
