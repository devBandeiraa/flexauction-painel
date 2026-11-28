/**
 * Borda de servidor da gestão de usuários da empresa (seção 5.3; tarefa 4.8).
 *
 * É a costura entre os formulários e `usuarios.ts`: confere a sessão e o
 * porteiro de mutação, traduz o `FormData` e devolve o estado que a tela
 * desenha. Nenhuma regra mora aqui — permissão, isolamento, as travas do último
 * administrador e de si mesmo, e a trilha são do serviço.
 *
 * A sessão é a única fonte da empresa. Os formulários carregam id de **vínculo**
 * ou de **convite**, que o serviço busca pelo recorte do repositório; nenhum
 * deles carrega id de organização nem de usuário. Trocar o id no navegador só
 * alcança linha da própria empresa — e, nas ações de pessoa, o serviço ainda
 * recusa o próprio vínculo.
 */
import { atorDoContexto, origemDoContexto } from '../auditoria.ts';
import { cabecalhosAtuais, requisicaoAtual, sessaoDaArea } from '../auth/servidor.ts';
import { banco } from '../db/driver.ts';
import { mensagemRecusa, protegerMutacao } from '../seguranca/requisicao.ts';
import {
  MENSAGEM_CONVITE_INVALIDO,
  MENSAGEM_RECUSA_USUARIO,
  aceitarConvite,
  bloquearMembro,
  cancelarConvite,
  convidarUsuario,
  definirPerfilDoMembro,
  encerrarSessoesDoMembro,
  reativarMembro,
  type Escrita,
} from './usuarios.ts';
import {
  CAMPO_ACEITE,
  CAMPO_USUARIO,
  type EstadoAceite,
  type EstadoConvite,
  type EstadoMembro,
} from './usuarios-tipos.ts';

export type { EstadoAceite, EstadoConvite, EstadoMembro } from './usuarios-tipos.ts';

const MENSAGEM_SESSAO = 'Sua sessão expirou. Entre de novo e tente outra vez.';

function texto(dados: FormData, nome: string): string {
  const valor = dados.get(nome);
  return typeof valor === 'string' ? valor : '';
}

/** Sessão da Central mais a proteção de mutação, na ordem das outras bordas. */
function abrirBorda(dados: FormData) {
  const db = banco();
  const { ip, userAgent } = requisicaoAtual();

  const leitura = sessaoDaArea('CENTRAL');
  if (!leitura.ok) return { ok: false as const, erro: MENSAGEM_SESSAO };

  const protecao = protegerMutacao(
    db,
    { method: 'POST', headers: cabecalhosAtuais() },
    {
      area: 'CENTRAL',
      acao: 'api.mutacao',
      identidade: leitura.ctx.userId,
      sessaoId: leitura.sessao.id,
      enderecoDireto: ip,
    },
    dados,
  );
  if (!protecao.ok) return { ok: false as const, erro: mensagemRecusa(protecao) };

  const escrita: Escrita = {
    ator: atorDoContexto(db, leitura.ctx),
    origem: origemDoContexto(leitura.ctx, { ip: protecao.ip, userAgent }),
  };

  return { ok: true as const, db, ctx: leitura.ctx, escrita };
}

// ---------------------------------------------------------------------------
// Convite
// ---------------------------------------------------------------------------

/** Nome do campo da regra → nome do campo deste formulário. */
const CAMPO_DA_REGRA: Record<string, string> = {
  nome: CAMPO_USUARIO.nome,
  email: CAMPO_USUARIO.email,
  perfil: CAMPO_USUARIO.perfil,
};

function devolver(dados: FormData): Record<string, string> {
  return {
    [CAMPO_USUARIO.nome]: texto(dados, CAMPO_USUARIO.nome),
    [CAMPO_USUARIO.email]: texto(dados, CAMPO_USUARIO.email),
    [CAMPO_USUARIO.perfil]: texto(dados, CAMPO_USUARIO.perfil),
  };
}

export async function processarConvite(
  dados: FormData,
  tentativa = Date.now(),
): Promise<EstadoConvite> {
  const valores = devolver(dados);
  const borda = abrirBorda(dados);
  if (!borda.ok) return { erro: borda.erro, valores, tentativa };

  const resultado = await convidarUsuario(
    borda.db,
    borda.ctx,
    {
      nome: texto(dados, CAMPO_USUARIO.nome),
      email: texto(dados, CAMPO_USUARIO.email),
      perfil: texto(dados, CAMPO_USUARIO.perfil),
    },
    borda.escrita,
  );

  if (!resultado.ok) {
    const campos: Record<string, string> = {};
    for (const [nome, mensagem] of Object.entries(resultado.erros ?? {})) {
      const daTela = CAMPO_DA_REGRA[nome];
      if (daTela) campos[daTela] = mensagem;
    }
    const temCampo = Object.keys(campos).length > 0;
    return {
      // Com erro de campo, a mensagem geral repetiria o óbvio acima do campo
      // que já diz o que está errado.
      erro: temCampo ? undefined : MENSAGEM_RECUSA_USUARIO[resultado.motivo],
      campos: temCampo ? campos : undefined,
      valores,
      tentativa,
    };
  }

  return { enviado: true, email: resultado.email, substituiu: resultado.substituiu, tentativa };
}

export async function processarCancelamentoDeConvite(
  dados: FormData,
  tentativa = Date.now(),
): Promise<EstadoMembro> {
  const borda = abrirBorda(dados);
  if (!borda.ok) return { erro: borda.erro, tentativa };

  const resultado = cancelarConvite(
    borda.db,
    borda.ctx,
    texto(dados, CAMPO_USUARIO.convite),
    borda.escrita,
  );

  if (!resultado.ok) return { erro: MENSAGEM_RECUSA_USUARIO[resultado.motivo], tentativa };

  return { feito: true, acao: 'convite_cancelado', pessoa: resultado.nome, tentativa };
}

// ---------------------------------------------------------------------------
// Pessoas que já têm acesso
// ---------------------------------------------------------------------------

export async function processarPerfilDoMembro(
  dados: FormData,
  tentativa = Date.now(),
): Promise<EstadoMembro> {
  const borda = abrirBorda(dados);
  if (!borda.ok) return { erro: borda.erro, tentativa };

  const resultado = definirPerfilDoMembro(
    borda.db,
    borda.ctx,
    texto(dados, CAMPO_USUARIO.vinculo),
    texto(dados, CAMPO_USUARIO.perfil),
    borda.escrita,
  );

  if (!resultado.ok) return { erro: MENSAGEM_RECUSA_USUARIO[resultado.motivo], tentativa };

  return {
    feito: resultado.mudou,
    semMudanca: !resultado.mudou,
    acao: 'perfil',
    pessoa: resultado.pessoa,
    perfil: resultado.perfil,
    tentativa,
  };
}

/**
 * Bloqueio, reativação e encerramento de sessões, numa action só.
 *
 * As três chegam da mesma linha da lista e a diferença é um campo oculto com o
 * verbo, conferido aqui contra a lista fechada: valor fora dela não cai em
 * nenhum ramo e volta como recusa, nunca como ação parecida.
 */
export async function processarAcaoDoMembro(
  dados: FormData,
  tentativa = Date.now(),
): Promise<EstadoMembro> {
  const pedido = texto(dados, CAMPO_USUARIO.acao);
  if (pedido !== 'bloquear' && pedido !== 'reativar' && pedido !== 'encerrar_sessoes') {
    return { erro: 'Essa ação não existe por aqui. Recarregue a página.', tentativa };
  }

  const borda = abrirBorda(dados);
  if (!borda.ok) return { erro: borda.erro, tentativa };

  const vinculoId = texto(dados, CAMPO_USUARIO.vinculo);
  const executar =
    pedido === 'bloquear'
      ? bloquearMembro
      : pedido === 'reativar'
        ? reativarMembro
        : encerrarSessoesDoMembro;

  const resultado = executar(borda.db, borda.ctx, vinculoId, borda.escrita);
  if (!resultado.ok) return { erro: MENSAGEM_RECUSA_USUARIO[resultado.motivo], tentativa };

  return {
    feito: resultado.mudou,
    semMudanca: !resultado.mudou,
    acao:
      pedido === 'bloquear' ? 'bloqueio' : pedido === 'reativar' ? 'reativacao' : 'sessoes',
    pessoa: resultado.pessoa,
    sessoes: resultado.sessoes,
    tentativa,
  };
}

// ---------------------------------------------------------------------------
// Aceite do convite — superfície pública, sem sessão
// ---------------------------------------------------------------------------

/**
 * Aceita o convite e cria a conta.
 *
 * Sem sessão, então sem `abrirBorda`: o porteiro de mutação é chamado aqui com
 * identidade nula, como em `processarRedefinicao`. O token chega em campo
 * oculto do formulário, e não na URL do POST, para não aparecer em log de
 * acesso nem no `Referer`.
 *
 * A identidade do limite de taxa é o endereço de rede, nunca o token: token em
 * chave de limite é token em log.
 */
export async function processarAceiteDeConvite(
  dados: FormData,
  tentativa = Date.now(),
): Promise<EstadoAceite> {
  const db = banco();
  const { ip, userAgent } = requisicaoAtual();

  const protecao = protegerMutacao(
    db,
    { method: 'POST', headers: cabecalhosAtuais() },
    {
      area: 'CENTRAL',
      acao: 'convite.aceitar',
      identidade: null,
      sessaoId: null,
      enderecoDireto: ip,
    },
    dados,
  );
  if (!protecao.ok) return { erro: mensagemRecusa(protecao), tentativa };

  const resultado = aceitarConvite(db, {
    token: texto(dados, CAMPO_ACEITE.token),
    nome: texto(dados, CAMPO_ACEITE.nome),
    senha: texto(dados, CAMPO_ACEITE.senha),
    confirmacao: texto(dados, CAMPO_ACEITE.confirmacao),
    ip: protecao.ip,
    userAgent,
  });

  if (resultado.ok) return { concluido: true };

  const campos: Record<string, string> = {};
  for (const [nome, mensagem] of Object.entries(resultado.campos ?? {})) {
    const daTela =
      nome === 'nome'
        ? CAMPO_ACEITE.nome
        : nome === 'senha'
          ? CAMPO_ACEITE.senha
          : nome === 'confirmacao'
            ? CAMPO_ACEITE.confirmacao
            : null;
    if (daTela) campos[daTela] = mensagem;
  }

  return {
    linkInvalido: resultado.linkInvalido !== undefined,
    // O motivo vira texto aqui: sem ele a tela diria só "não vale mais", e
    // quem recebeu um convite substituído não saberia que existe outro
    // e-mail mais recente esperando.
    erro: resultado.linkInvalido
      ? MENSAGEM_CONVITE_INVALIDO[resultado.linkInvalido]
      : resultado.erro,
    campos: Object.keys(campos).length > 0 ? campos : undefined,
    problemas: resultado.problemas,
    valores: { [CAMPO_ACEITE.nome]: texto(dados, CAMPO_ACEITE.nome) },
    tentativa,
  };
}
