/**
 * Quem pode ser **responsável** por um registro do Painel: lead, proposta,
 * contrato.
 *
 * `009_crm.sql` escreveu a regra ao lado da coluna — "o responsável é usuário
 * da Flex (`users.escopo = 'FLEX'`), e isso é regra de aplicação" —, e
 * `lib/crm/interacoes.ts` já a cumpria. Os módulos de proposta e de contrato
 * conferiam só que o id existia, e com isso aceitavam gravar na ficha de uma
 * empresa um usuário **cliente de outra** como responsável: a ficha passava a
 * nomear alguém da Beta no contrato da Alfa, e toda rotina futura que avise o
 * responsável mandaria dado contratual para a empresa errada (achado 1 da
 * revisão da 3.14).
 *
 * Este módulo é a definição única dessa conferência, para que os três
 * chamadores não voltem a divergir.
 */
import type { Banco } from '../db/driver.ts';

/**
 * O id é de um usuário da Flex, ativo e não excluído?
 *
 * **Não** confere papel nem permissão: isso é do RBAC, e um técnico pode ser
 * responsável por um contrato sem poder editá-lo. O que se confere é o escopo
 * — a que lado da plataforma a pessoa pertence — e que ela ainda trabalha
 * aqui.
 *
 * Sem filtro de organização, e de propósito: usuário da Flex não tem
 * organização (`memberships.organization_id IS NULL`), e o que esta consulta
 * devolve é um booleano sobre um id que quem chama já tinha em mãos. Nenhum
 * dado de cliente atravessa.
 */
export function eUsuarioDaFlex(db: Banco, userId: string): boolean {
  return (
    db.one<{ id: string }>(
      `SELECT id FROM users
        WHERE id = ? AND escopo = 'FLEX' AND ativo = 1 AND excluido_em IS NULL`,
      [userId],
    ) !== null
  );
}
