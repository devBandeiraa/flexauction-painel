/**
 * As permissões das versões, num módulo folha (tarefa 6.16).
 *
 * Separado de `releases.ts` para que a moldura do Painel leia a chave de
 * leitura sem arrastar o driver do banco e a trilha, como em
 * `lib/implantacao/permissoes.ts`.
 *
 * **Leitura** é `infra.ler`: quem opera o ambiente do cliente precisa saber em
 * que versão ele está, e é o mesmo par que já governa o inventário de ambientes
 * e a implantação (D-B53). **Escrita** é `release.gerenciar`, que já existe no
 * catálogo desde a migração `001` — "cadastrar versão, agendar e registrar
 * implantação" é exatamente a descrição dela — e hoje está no técnico e no
 * administrador master.
 *
 * As duas são separadas de propósito: suporte precisa ver em que versão o
 * cliente está para atender um chamado, e não precisa cadastrar versão.
 */
import type { ChavePermissao } from '../auth/permissoes.ts';

export const PERMISSAO_LEITURA_RELEASE: ChavePermissao = 'infra.ler';
export const PERMISSAO_EDICAO_RELEASE: ChavePermissao = 'release.gerenciar';
