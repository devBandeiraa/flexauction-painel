/**
 * Identidade do cabeçalho da Central: de quem é a conta, e quem está usando.
 *
 * Toda tela da Central precisa disso para desenhar a moldura, e por isso a
 * leitura mora aqui, com guarda própria (D-250, D-252), e não repetida em cada
 * página — eram duas consultas copiadas em cada tela nova, e bastava uma
 * esquecer o recorte.
 *
 * Qual é a guarda, já que não há permissão de "ver o nome da própria empresa"
 * no catálogo: o escopo. `exigirEscopo(ctx, 'CLIENTE')` recusa sessão da equipe
 * Flex nesta função — a Flex tem a ficha do cliente no Painel, com `cliente.ler`
 * e com trilha, e não entra pela moldura da Central. O recorte por empresa é do
 * repositório, que recusa consulta a `organizations` sem o filtro, e o usuário
 * é lido pelo `ctx.userId` da sessão, nunca por identificador vindo da URL.
 */
import { temMfaConfirmado } from '../auth/mfa.ts';
import { exigirEscopo } from '../auth/rbac.ts';
import type { Banco } from '../db/driver.ts';
import { repositorio } from '../db/repositorio.ts';
import { orgIdObrigatorio, type Contexto } from '../tenant/contexto.ts';

export type IdentidadeDaCentral = {
  /** Nome fantasia quando houver, razão social quando não. `null` sem cadastro. */
  empresa: string | null;
  usuario: { nome: string; email: string; papel: string };
  /**
   * A conta desta sessão tem segundo fator ativo (tarefa 4.14).
   *
   * Mora aqui, e não numa consulta por página, porque é a navegação que o usa:
   * o item "Segurança" tem de aparecer para quem tem um fator a desligar, mesmo
   * que o papel atual não pudesse ativá-lo. Fato sobre a própria conta, lido
   * por `ctx.userId`, sem recorte de empresa a esquecer.
   */
  temSegundoFator: boolean;
};

export function identidadeDaCentral(db: Banco, ctx: Contexto): IdentidadeDaCentral {
  exigirEscopo(ctx, 'CLIENTE');

  const usuario = db.one<{ nome: string; email: string }>(
    'SELECT nome, email FROM users WHERE id = ?',
    [ctx.userId],
  );
  const papel = db.one<{ nome: string }>('SELECT nome FROM roles WHERE chave = ?', [ctx.papel]);

  // Pelo repositório, e não por `db.one` direto: é ele que recusa consulta a
  // tabela multiempresa sem filtro de organização.
  const organizacao = repositorio(db, ctx).um<{
    razao_social: string;
    nome_fantasia: string | null;
  }>('organizations', orgIdObrigatorio(ctx));

  return {
    temSegundoFator: temMfaConfirmado(db, ctx.userId),
    // O nome fantasia é como a empresa se reconhece; a razão social é o que
    // está no contrato. Na identificação do cabeçalho vale o primeiro, e a
    // razão social continua inteira na tela do cadastro.
    empresa: organizacao?.nome_fantasia ?? organizacao?.razao_social ?? null,
    usuario: {
      nome: usuario?.nome ?? '—',
      email: usuario?.email ?? '—',
      papel: papel?.nome ?? ctx.papel,
    },
  };
}
