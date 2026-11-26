/**
 * Borda de servidor compartilhada das ações do Painel sobre um lead.
 *
 * Sessão do Painel, par cookie/campo de CSRF, permissão e leitura do lead: é o
 * que toda Server Action da ficha do interessado faz **igual**, antes de
 * chamar a regra. Nasceu de duas cópias idênticas (`fluxo-ficha-lead.ts` e
 * `fluxo-interacoes.ts`) quando a terceira (`fluxo-funil.ts`) ia aparecer.
 *
 * O risco que a cópia carregava não é tamanho, é esquecimento: três lugares
 * conferindo organização e CSRF é um lugar que amanhã deixa de conferir. Com
 * um porteiro só, o teste que prova a recusa prova para as três famílias.
 *
 * ---------------------------------------------------------------------------
 * A organização nunca vem do formulário
 * ---------------------------------------------------------------------------
 * O corpo da requisição traz apenas o id do lead. A organização dona é lida do
 * próprio lead (`organizacaoDoLead`) e é esse valor que vai para
 * `escopoDeDados`. Nenhum campo escondido carrega organização: se carregasse,
 * trocá-lo no navegador seria a tentativa óbvia de escrever no cadastro de
 * outra empresa, e a defesa dependeria de a conferência nunca falhar (D-100).
 *
 * O id do lead continua vindo do corpo, e isso é seguro por outro motivo: ele
 * é conferido contra o banco pelo porteiro do backoffice, que exige escopo
 * `FLEX` e `lead.ler`. Sessão de cliente não tem cookie de Painel, então não
 * chega aqui; e se chegasse, o porteiro recusaria antes de qualquer escrita.
 */
import type { Banco } from '../db/driver.ts';
import { abrirPorteiroDoPainel, MENSAGEM_SESSAO_PAINEL } from '../painel/porteiro.ts';
import type { Ator, Origem } from '../auditoria.ts';
import { pode } from '../auth/rbac.ts';
import type { ChavePermissao } from '../auth/permissoes.ts';
import type { Contexto } from '../tenant/contexto.ts';
import { organizacaoDoLead } from './ficha-interessado.ts';
import type { EstadoControleLead } from './estados.ts';

/** A mesma frase do porteiro: a sessão que expira é a do Painel. */
export const MENSAGEM_SESSAO = MENSAGEM_SESSAO_PAINEL;

export const MENSAGEM_LEAD_FORA_DE_ALCANCE =
  'Este cadastro não está mais no seu alcance: ele pode ter sido excluído enquanto a tela estava aberta. Volte para a fila e abra de novo.';

/**
 * As permissões que as ações da ficha pedem, além de `lead.ler`.
 *
 * `analisar` entrou com a análise documental (tarefa 3.6b): a decisão sobre um
 * documento não é edição de lead — um perfil pode conferir documentação sem
 * poder mexer na etapa do negócio, e o catálogo de permissões separa as duas
 * desde a migração `001`. O efeito colateral no lead (abrir ou encerrar
 * pendência) é que exige `lead.editar`, e quem confere isso é `analise.ts`,
 * que dispensa o efeito em silêncio registrado em vez de recusar a decisão.
 *
 * `promover` entrou com a tarefa 3.9c e é a mais distante das três: o gesto
 * nasce na ficha do interessado e o que ele escreve é a **ficha de cliente**.
 * A permissão é `cliente.editar` porque é a ficha de cliente que passa a
 * existir; `lead.ler` continua exigido por este porteiro, e é certo que
 * continue — quem promove está decidindo sobre um cadastro que precisa poder
 * ler. A borda cabe aqui, e não num porteiro próprio, porque o alvo da
 * conferência é um lead: a organização sai dele, nunca do formulário.
 *
 * `propor` entrou com a tarefa 3.11b e tem a mesma forma de `promover`: o
 * gesto nasce na ficha do interessado e o que ele cria é uma **proposta**. A
 * permissão é `proposta.editar`; `preco.ler`, que `montagem.ts` também exige
 * (D-209), é conferida no fluxo logo depois — esta borda confere uma por vez,
 * e separar as duas frases é o que faz a pessoa pedir ao administrador a
 * permissão certa.
 */
export type PermissaoDaFicha = 'editar' | 'atribuir' | 'analisar' | 'promover' | 'propor';

const CHAVE_DA_PERMISSAO: Record<PermissaoDaFicha, ChavePermissao> = {
  editar: 'lead.editar',
  atribuir: 'lead.atribuir',
  analisar: 'documento.analisar',
  promover: 'cliente.editar',
  propor: 'proposta.editar',
};

const MENSAGEM_SEM_PERMISSAO: Record<PermissaoDaFicha, string> = {
  editar:
    'Seu perfil não inclui a permissão de editar interessados. Fale com um administrador master.',
  atribuir:
    'Seu perfil não inclui a permissão de atribuir interessados. Fale com um administrador master.',
  analisar:
    'Seu perfil não inclui a permissão de analisar documentos. Fale com um administrador master.',
  promover:
    'Seu perfil não inclui a permissão de editar clientes, que é a que promove um cadastro ganho a cliente. Fale com um administrador master.',
  propor:
    'Seu perfil não inclui a permissão de editar propostas, que é a que monta uma proposta a partir do cadastro. Fale com um administrador master.',
};

export const MENSAGEM_SEM_LEITURA =
  'Seu perfil não inclui a permissão de ver interessados. Fale com um administrador master.';

export type BordaDoPainel =
  | {
      ok: true;
      db: Banco;
      ctx: Contexto;
      leadId: string;
      organizacao: string;
      contexto: { ator: Ator; origem: Origem };
    }
  | { ok: false; estado: EstadoControleLead };

/**
 * Abre a borda: sessão, CSRF, permissão e lead confirmado.
 *
 * A permissão é conferida aqui e **de novo** dentro da regra. Não é redundância
 * inútil: aqui ela existe para a tela dizer o que falta em vez de levantar
 * erro, e lá para a regra nunca gravar sem permissão, mesmo chamada por outro
 * caminho.
 *
 * `idDoLead` chega já lido do formulário porque cada família de ações usa o
 * seu próprio nome de campo (`leadId` nos controles, o mesmo no histórico) — e
 * ler o campo aqui obrigaria este módulo a conhecer os três formulários.
 */
export function abrirBordaDoPainel(
  dados: FormData,
  idDoLead: string,
  permissao: PermissaoDaFicha,
  tentativa: number,
): BordaDoPainel {
  const porteiro = abrirPorteiroDoPainel(dados);
  if (!porteiro.ok) return { ok: false, estado: { erro: porteiro.erro, tentativa } };

  const { db, ctx } = porteiro;

  // Duas conferências, duas mensagens. Com uma só, quem não tem `lead.ler`
  // ouvia "não inclui a permissão de analisar documentos" — mandando pedir ao
  // administrador a permissão errada. Achado na revisão independente.
  if (!pode(ctx, 'lead.ler')) {
    return { ok: false, estado: { erro: MENSAGEM_SEM_LEITURA, tentativa } };
  }
  if (!pode(ctx, CHAVE_DA_PERMISSAO[permissao])) {
    return { ok: false, estado: { erro: MENSAGEM_SEM_PERMISSAO[permissao], tentativa } };
  }

  const alvo = organizacaoDoLead(db, ctx, idDoLead);
  if (!alvo) {
    return { ok: false, estado: { erro: MENSAGEM_LEAD_FORA_DE_ALCANCE, tentativa } };
  }

  return {
    ok: true,
    db,
    ctx,
    leadId: alvo.id,
    organizacao: alvo.organizationId,
    contexto: porteiro.contexto,
  };
}
