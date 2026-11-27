/**
 * Apoio para provar que alteração e trilha são atômicas (tarefa 3.23, seção 8).
 *
 * A pergunta que estes testes respondem é: se a gravação da trilha falhar, a
 * alteração que ela descreve fica no banco **sem autor, sem data e sem par de
 * valores**? A única forma honesta de perguntar isso é fazer a trilha falhar de
 * verdade e olhar a tabela alterada depois.
 *
 * `bancoComTrilhaQuebrada` devolve um `Banco` que repassa tudo para o banco
 * real, menos a escrita em `audit_log`, que lança. Não existe gancho nenhum no
 * código de produção: as funções de domínio recebem o banco por parâmetro, e é
 * esse parâmetro que o teste troca.
 */
import type { Banco, Parametros } from '../../lib/db/driver.ts';

export class TrilhaQuebradaError extends Error {
  constructor() {
    super('falha simulada ao gravar a trilha');
    this.name = 'TrilhaQuebradaError';
  }
}

/** Banco que falha em qualquer `INSERT INTO audit_log`. */
export function bancoComTrilhaQuebrada(db: Banco): Banco {
  return {
    caminho: db.caminho,
    query: db.query.bind(db),
    one: db.one.bind(db),
    exec: db.exec.bind(db),
    close: db.close.bind(db),
    transacao: db.transacao.bind(db),
    run(sql: string, parametros?: Parametros) {
      if (/audit_log/i.test(sql)) throw new TrilhaQuebradaError();
      return db.run(sql, parametros);
    },
  };
}
