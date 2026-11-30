/**
 * Quem recebe o aviso de uma automação (tarefa 7.10).
 *
 * As automações rodam **sem sessão**: é rotina de calendário, chamada por um
 * agendador, sem usuário por trás. Então não há `Contexto` de onde tirar
 * permissão nem empresa, e a guarda tem de ser outra — ela é esta função, e é
 * dupla:
 *
 *  1. **a empresa vem da linha de origem, nunca de parâmetro livre.** Quem
 *     chama acabou de ler o contrato, o documento ou o chamado e passa o
 *     `organization_id` daquela linha. É o que garante que o aviso de uma
 *     empresa só alcança gente **dela**: a consulta exige vínculo ativo com
 *     exatamente aquela organização;
 *  2. **a permissão é conferida no banco, por papel**, e não no catálogo em
 *     memória: quem perdeu a permissão ontem não recebe a tarefa hoje.
 *
 * Aviso do Painel (`organizationId === null`) procura a equipe da Flex, que não
 * é uma organização — o vínculo dela tem `organization_id IS NULL` desde a
 * migração 001. Os dois ramos são a mesma consulta com o `WHERE` trocado, de
 * propósito: um ramo que esquecesse o filtro de empresa viraria aviso de
 * cliente entregue a estranho, e vê-los lado a lado é o que torna isso visível.
 *
 * Nenhum dado pessoal sai daqui além do id: nome, e-mail e telefone são lidos
 * depois, pelo despacho da 7.7, e só do destinatário já autorizado.
 */
import type { ChavePermissao } from '../auth/permissoes.ts';
import type { Banco } from '../db/driver.ts';

/**
 * Ids das pessoas que recebem o aviso, em ordem estável.
 *
 * Lista vazia é resposta legítima e comum: empresa sem ninguém com a permissão,
 * ou com o único usuário desativado. Quem chama conta isso como
 * `sem_destinatario` na rodada, em vez de tratar como falha — é lacuna de
 * cadastro, e ela precisa aparecer no extrato.
 */
export function destinatariosPorPermissao(
  db: Banco,
  organizationId: string | null,
  permissao: ChavePermissao,
): string[] {
  const escopo = organizationId === null ? 'FLEX' : 'CLIENTE';
  const filtroEmpresa =
    organizationId === null ? 'm.organization_id IS NULL' : 'm.organization_id = ?';

  const linhas = db.query<{ id: string }>(
    `SELECT DISTINCT u.id, u.nome
       FROM users u
       JOIN memberships m ON m.user_id = u.id AND m.revogado_em IS NULL
       JOIN role_permissions rp ON rp.role_id = m.role_id
       JOIN permissions p ON p.id = rp.permission_id
      WHERE u.escopo = ?
        AND u.ativo = 1
        AND u.bloqueado_em IS NULL
        AND u.excluido_em IS NULL
        AND p.chave = ?
        AND ${filtroEmpresa}
      ORDER BY u.nome, u.id`,
    organizationId === null
      ? [escopo, permissao]
      : [escopo, permissao, organizationId],
  );
  return linhas.map((linha) => String(linha.id));
}

/**
 * O responsável, quando ele serve, e a equipe inteira quando não.
 *
 * Avisos internos do Painel têm dono natural (o responsável pelo contrato, o
 * atendente do chamado), e mandar para a equipe toda quando há um responsável
 * transforma o aviso em ruído que ninguém assume. Mas responsável desativado,
 * sem a permissão ou sem vínculo deixaria o aviso parado numa caixa que ninguém
 * abre — então a lista cheia é o fallback, e não o contrário.
 *
 * O responsável só passa se estiver **na lista** de quem tem a permissão: isso
 * reaproveita a conferência de permissão e de vínculo acima, em vez de repetir
 * uma consulta parecida que poderia divergir dela.
 */
export function destinatariosComResponsavel(
  db: Banco,
  organizationId: string | null,
  permissao: ChavePermissao,
  responsavelUserId: string | null,
): string[] {
  const elegiveis = destinatariosPorPermissao(db, organizationId, permissao);
  if (responsavelUserId && elegiveis.includes(responsavelUserId)) {
    return [responsavelUserId];
  }
  return elegiveis;
}
