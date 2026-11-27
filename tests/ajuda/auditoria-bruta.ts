/**
 * Leitura crua da trilha, para o teste conferir o que foi gravado.
 *
 * Morava em `lib/auditoria.ts` como `eventosDaEntidade`, exportada sem guarda
 * nenhuma: sem contexto, sem permissão e sem filtro de empresa. Nenhuma página
 * a usava — os trinta e três chamadores eram todos de teste —, mas uma função
 * exportada de `lib/` que devolve a trilha inteira de qualquer entidade de
 * qualquer empresa é exatamente o que a varredura da tarefa 4.0 procura
 * (D-250, D-252). Em vez de ganhar uma guarda que nenhum caller de produção
 * exercitaria, ela virou apoio de teste.
 *
 * A consulta de produto — a trilha que a equipe lê na tela, com `auditoria.ler`
 * e recorte por empresa — é a seção 6.10, na fase 7.
 */
import type { Banco } from '../../lib/db/driver.ts';
import type { LinhaAuditoria } from '../../lib/auditoria.ts';

/** Eventos de uma entidade, do mais recente para o mais antigo. */
export function eventosDaEntidade(
  db: Banco,
  entidade: string,
  entidadeId: string,
  limite = 100,
): LinhaAuditoria[] {
  return db.query<LinhaAuditoria>(
    `SELECT * FROM audit_log
      WHERE entidade = ? AND entidade_id = ?
      ORDER BY ocorrido_em DESC, id DESC
      LIMIT ?`,
    [entidade, entidadeId, limite],
  );
}
