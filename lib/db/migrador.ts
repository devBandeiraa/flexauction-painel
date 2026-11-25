/**
 * Runner de migrações versionadas (seção 14, item 15: toda mudança de banco é
 * uma migração versionada).
 *
 * Regras:
 *  - os arquivos de `migrations/` são aplicados em ordem alfabética, por isso o
 *    prefixo numérico (`001_base.sql`);
 *  - cada migração roda dentro de uma transação e é registrada em
 *    `schema_migrations` com o hash do conteúdo;
 *  - rodar de novo não repete nada (idempotente);
 *  - se o conteúdo de uma migração já aplicada mudou, o runner falha. Migração
 *    aplicada é imutável: a correção é uma migração nova.
 */
import { createHash } from 'node:crypto';
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { Banco } from './driver.ts';

const CRIAR_CONTROLE = `
  CREATE TABLE IF NOT EXISTS schema_migrations (
    versao      TEXT PRIMARY KEY,
    checksum    TEXT NOT NULL,
    aplicada_em TEXT NOT NULL
  )
`;

export type MigracaoAplicada = {
  versao: string;
  checksum: string;
  aplicada_em: string;
};

function hash(conteudo: string): string {
  // Normaliza a quebra de linha: o git converte LF/CRLF ao clonar no Windows e
  // isso não pode invalidar o checksum de uma migração já aplicada.
  return createHash('sha256').update(conteudo.replace(/\r\n/g, '\n')).digest('hex');
}

export function listarArquivosDeMigracao(diretorio: string): string[] {
  return readdirSync(diretorio)
    .filter((nome) => nome.endsWith('.sql'))
    .sort((a, b) => a.localeCompare(b, 'en'));
}

export function migracoesAplicadas(db: Banco): MigracaoAplicada[] {
  db.exec(CRIAR_CONTROLE);
  return db.query<MigracaoAplicada>('SELECT * FROM schema_migrations ORDER BY versao');
}

/**
 * Aplica o que falta e devolve as versões aplicadas nesta chamada.
 * `agora` é injetável para manter o teste determinístico.
 */
export function aplicarMigracoes(
  db: Banco,
  diretorio: string,
  agora: () => string = () => new Date().toISOString(),
): string[] {
  db.exec(CRIAR_CONTROLE);

  const jaAplicadas = new Map(
    db
      .query<MigracaoAplicada>('SELECT versao, checksum FROM schema_migrations')
      .map((m) => [m.versao, m.checksum]),
  );

  const novas: string[] = [];

  for (const arquivo of listarArquivosDeMigracao(diretorio)) {
    const versao = arquivo.replace(/\.sql$/, '');
    const conteudo = readFileSync(join(diretorio, arquivo), 'utf8');
    const checksum = hash(conteudo);
    const anterior = jaAplicadas.get(versao);

    if (anterior !== undefined) {
      if (anterior !== checksum) {
        throw new Error(
          `A migração ${arquivo} já foi aplicada e seu conteúdo mudou. ` +
            'Migração aplicada é imutável: reverta o arquivo e crie uma migração nova.',
        );
      }
      continue;
    }

    db.transacao(() => {
      db.exec(conteudo);
      db.run('INSERT INTO schema_migrations (versao, checksum, aplicada_em) VALUES (?, ?, ?)', [
        versao,
        checksum,
        agora(),
      ]);
    });
    novas.push(versao);
  }

  return novas;
}
