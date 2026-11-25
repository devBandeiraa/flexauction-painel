/**
 * Único módulo do código que conhece o driver de banco (ver D-002).
 *
 * Trocar SQLite por outro banco é reescrever este arquivo e traduzir os
 * arquivos de `migrations/`; nenhum repositório de domínio importa
 * `node:sqlite` diretamente.
 */
import { DatabaseSync, type StatementSync } from 'node:sqlite';
import { mkdirSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { config } from '../config/ambiente.ts';

export type Parametro = string | number | bigint | null | Uint8Array;
export type Parametros = Parametro[] | Record<string, Parametro>;
export type Linha = Record<string, unknown>;

export type ResultadoEscrita = {
  alteradas: number;
  ultimoId: number;
};

export type Banco = {
  /** Lista de linhas. */
  query<T extends Linha = Linha>(sql: string, parametros?: Parametros): T[];
  /** Primeira linha ou `null`. */
  one<T extends Linha = Linha>(sql: string, parametros?: Parametros): T | null;
  /** INSERT, UPDATE ou DELETE. */
  run(sql: string, parametros?: Parametros): ResultadoEscrita;
  /** SQL bruto com múltiplas instruções (migrações). */
  exec(sql: string): void;
  /** Transação com rollback automático em erro; aninhamento usa savepoint. */
  transacao<T>(corpo: () => T): T;
  close(): void;
  readonly caminho: string;
};

function normalizar(parametros: Parametros | undefined): Parametros {
  return parametros ?? [];
}

function aplicar(stmt: StatementSync, parametros: Parametros): Linha[] {
  return Array.isArray(parametros)
    ? (stmt.all(...parametros) as Linha[])
    : (stmt.all(parametros) as Linha[]);
}

function aplicarRun(stmt: StatementSync, parametros: Parametros) {
  return Array.isArray(parametros) ? stmt.run(...parametros) : stmt.run(parametros);
}

/**
 * Abre uma conexão. `caminho` aceita `:memory:` (usado em teste).
 * As PRAGMAs são obrigatórias: sem `foreign_keys` o SQLite ignora silenciosamente
 * as chaves estrangeiras, o que esconderia erro de integridade multi-tenant.
 */
export function abrirBanco(caminho: string): Banco {
  const destino = caminho === ':memory:' ? caminho : resolve(caminho);
  if (destino !== ':memory:') {
    mkdirSync(dirname(destino), { recursive: true });
  }

  const db = new DatabaseSync(destino);
  db.exec('PRAGMA foreign_keys = ON');
  db.exec('PRAGMA journal_mode = WAL');
  db.exec('PRAGMA busy_timeout = 5000');

  let profundidade = 0;

  const banco: Banco = {
    caminho: destino,
    query<T extends Linha = Linha>(sql: string, parametros?: Parametros) {
      return aplicar(db.prepare(sql), normalizar(parametros)) as T[];
    },
    one<T extends Linha = Linha>(sql: string, parametros?: Parametros) {
      const linhas = aplicar(db.prepare(sql), normalizar(parametros));
      return (linhas[0] ?? null) as T | null;
    },
    run(sql, parametros) {
      const r = aplicarRun(db.prepare(sql), normalizar(parametros));
      return { alteradas: Number(r.changes), ultimoId: Number(r.lastInsertRowid) };
    },
    exec(sql) {
      db.exec(sql);
    },
    transacao<T>(corpo: () => T): T {
      const nivel = profundidade;
      const abrir = nivel === 0 ? 'BEGIN' : `SAVEPOINT s${nivel}`;
      const confirmar = nivel === 0 ? 'COMMIT' : `RELEASE s${nivel}`;
      const desfazer = nivel === 0 ? 'ROLLBACK' : `ROLLBACK TO s${nivel}`;

      db.exec(abrir);
      profundidade = nivel + 1;
      try {
        const resultado = corpo();
        db.exec(confirmar);
        return resultado;
      } catch (erro) {
        db.exec(desfazer);
        if (nivel > 0) db.exec(`RELEASE s${nivel}`);
        throw erro;
      } finally {
        profundidade = nivel;
      }
    },
    close() {
      db.close();
    },
  };

  return banco;
}

let conexao: Banco | null = null;

/** Conexão compartilhada do processo, apontando para o banco do ambiente atual. */
export function banco(): Banco {
  conexao ??= abrirBanco(config.arquivoBanco);
  return conexao;
}

/** Fecha e esquece a conexão compartilhada (usado entre testes). */
export function fecharBanco(): void {
  conexao?.close();
  conexao = null;
}
