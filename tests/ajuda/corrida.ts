/**
 * Provoca a corrida que D-212 e D-264 descrevem, num processo só.
 *
 * Nasceu em `tests/crm/corrida.test.ts` e saiu para cá quando a segunda
 * família de funções (as pendências de `complementacao.ts`) passou a precisar
 * do mesmo instrumento: duas cópias divergiriam na primeira correção.
 */
import type { Banco } from '../../lib/db/driver.ts';

/**
 * O `db` com a requisição concorrente enfiada na primeira `transacao`.
 *
 * `uma só vez` porque a função sob teste pode abrir mais de uma transação: a
 * concorrente tem de rodar na janela entre a leitura e a escrita, não em todas.
 *
 * **O que isto prova, e o que não prova.** A concorrente roda *antes* de
 * `alvo.transacao(corpo)`, isto é, antes do `BEGIN`. O que está sendo medido é
 * **ordenação**: a leitura que decide a escrita acontece depois da chamada a
 * `db.transacao`, então ela vê o estado de agora. Uma leitura colocada
 * imediatamente antes do `db.transacao` passaria por estes testes e continuaria
 * perdendo a corrida entre processos — a atomicidade real quem sustenta é o
 * conflito de escrita do WAL, e disso nenhum teste de um processo dá notícia.
 */
export function comIntercalacao(db: Banco, concorrente: () => void): Banco {
  let usada = false;
  return new Proxy(db, {
    get(alvo, chave, receptor) {
      if (chave !== 'transacao') return Reflect.get(alvo, chave, receptor);
      return <T,>(corpo: () => T): T => {
        if (!usada) {
          usada = true;
          concorrente();
        }
        return alvo.transacao(corpo);
      };
    },
  }) as Banco;
}
