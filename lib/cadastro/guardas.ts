/**
 * Guarda própria das leituras e escritas do cadastro (D-250, D-252).
 *
 * O cadastro é lido por duas áreas com dois vocabulários de permissão: a equipe
 * da Flex atravessa organizações com `lead.ler` (área PAINEL), e o usuário da
 * empresa lê o próprio cadastro com `cadastro.ler` (área CENTRAL). Como as duas
 * chaves são de áreas diferentes, `exigirPermissao` sozinho não serve: a chave
 * depende de por qual porta a sessão entrou.
 *
 * Por que aqui e não no chamador: `cadastroAberto`, `lerRascunho` e as irmãs
 * devolvem razão social, CNPJ e os dados do representante legal (nome, CPF,
 * cargo, poderes). Tinham o filtro de empresa do repositório, mas a permissão
 * morava — quando morava — na página. Eram dezesseis chamadores; bastava um
 * esquecer. Agora cada leitura confere por conta própria.
 *
 * A escrita é separada da leitura porque os papéis da empresa divergem aí:
 * todo papel de cliente tem `cadastro.ler`, e só o administrador tem
 * `cadastro.editar` (`001_base.sql`). Antes desta varredura, nada conferia
 * `cadastro.editar`: financeiro, técnico e consulta salvavam o formulário da
 * empresa como se fossem administradores.
 */
import { exigirPermissao, pode } from '../auth/rbac.ts';
import type { Contexto } from '../tenant/contexto.ts';

/** Qual chave de leitura vale para esta sessão. */
function chaveDeLeitura(ctx: Contexto): 'lead.ler' | 'cadastro.ler' {
  return ctx.escopo === 'FLEX' ? 'lead.ler' : 'cadastro.ler';
}

/** Qual chave de escrita vale para esta sessão. */
function chaveDeEdicao(ctx: Contexto): 'lead.editar' | 'cadastro.editar' {
  return ctx.escopo === 'FLEX' ? 'lead.editar' : 'cadastro.editar';
}

/** Ler dado do cadastro. Levanta `PermissaoNegadaError` sem a permissão. */
export function exigirLeituraDeCadastro(ctx: Contexto): void {
  exigirPermissao(ctx, chaveDeLeitura(ctx));
}

/** Pode ler o cadastro? Para a tela decidir o que desenhar. */
export function podeLerCadastro(ctx: Contexto): boolean {
  return pode(ctx, chaveDeLeitura(ctx));
}

/**
 * Pode escrever no cadastro?
 *
 * As escritas do cadastro recusam em vez de levantar — a resposta chega à tela
 * como motivo `sem_permissao`, com texto que diz o que falta, no mesmo formato
 * das outras recusas do passo (`cadastro_enviado`, `sem_cadastro`).
 */
export function podeEditarCadastro(ctx: Contexto): boolean {
  return pode(ctx, chaveDeEdicao(ctx));
}
