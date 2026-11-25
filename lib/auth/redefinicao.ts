/**
 * Decisões da tela de redefinição de senha por token (tarefa 1.30).
 *
 * Mora separado de `fluxo-redefinicao.ts` por um motivo prático: aqui não há
 * `next/headers` nem cookie, só banco e texto — então cada regra abaixo é
 * coberta por teste sem subir servidor. O `fluxo-*` ao lado é casca: lê a
 * requisição, chama o porteiro de mutação e delega para cá.
 *
 * Três regras que esta camada garante e que a de baixo (`recuperacao-senha.ts`)
 * não tem como garantir:
 *
 *  * **a área do link tem de bater com a área da tela.** O token nasce com o
 *    escopo do usuário e o e-mail aponta para `/admin` ou `/central`. Abrir um
 *    token da equipe Flex na tela da Central (ou o contrário) é recusado como
 *    link inválido — a separação das duas entradas vale também aqui;
 *  * **confirmação de senha.** A conferência é do servidor: campo que só o
 *    navegador valida é campo que não foi validado;
 *  * **o endereço aparece mascarado na tela.** A pessoa confirma que é a conta
 *    dela por "an•••@alfa.com.br", sem o endereço inteiro à vista de quem
 *    olhasse a tela por cima do ombro ou de uma captura compartilhada. O
 *    endereço completo continua indo para o HTML num campo fora da vista, que é
 *    o que o gerenciador de senhas precisa para guardar a senha nova sob a
 *    conta certa (ver `FormularioRedefinicao` e a decisão D-038).
 */
import type { Banco } from '../db/driver.ts';
import { SENHA_TAMANHO_MINIMO } from './password.ts';
import {
  areaDoEscopo,
  redefinirSenha,
  validarTokenReset,
  type MotivoTokenInvalido,
} from './recuperacao-senha.ts';
import type { Area } from './rotas.ts';

export type MotivoLinkInvalido = MotivoTokenInvalido | 'area_errada';

export type LeituraLink =
  | { ok: true; email: string; emailMascarado: string; nome: string }
  | { ok: false; motivo: MotivoLinkInvalido };

/**
 * Motivo da recusa, em uma frase que completa o título "Este link não vale
 * mais" — por isso nenhuma delas repete o título.
 *
 * Nenhuma diz se existe conta: "desconhecido" e "usuário inativo" compartilham
 * a mesma frase, de propósito. Dizer "esta conta está inativa" transformaria a
 * tela em consulta de quem é cliente.
 */
export const MENSAGEM_LINK: Record<MotivoLinkInvalido, string> = {
  desconhecido: 'Ele pode ter sido copiado pela metade, ou já ter perdido a validade.',
  expirado: 'Ele passou do prazo: cada link vale por tempo limitado.',
  usado: 'Ele já foi usado uma vez, que é o limite de cada link.',
  invalidado:
    'Um pedido mais recente o substituiu. Procure o último e-mail que você recebeu da FlexAuction.',
  usuario_inativo: 'Ele pode ter sido copiado pela metade, ou já ter perdido a validade.',
  area_errada: 'Ele foi emitido para outra área da plataforma — abra o link pelo próprio e-mail.',
};

/** Frase de saída, comum a todos os motivos. */
export const SAIDA_LINK_INVALIDO =
  'Sua senha atual continua valendo, e pedir um link novo leva menos de um minuto.';

/**
 * Mascara o endereço preservando o domínio e as duas primeiras letras do nome.
 * Endereço curto perde o nome inteiro em vez de vazar quase tudo.
 */
export function mascararEmail(email: string): string {
  const corte = email.lastIndexOf('@');
  if (corte <= 0) return '•••';
  const nome = email.slice(0, corte);
  const dominio = email.slice(corte + 1);
  const visivel = nome.length >= 4 ? nome.slice(0, 2) : nome.slice(0, 1);
  return `${visivel}${'•'.repeat(3)}@${dominio}`;
}

/**
 * Valida o link **sem consumir o token**: é o que a página chama no render para
 * decidir entre mostrar o formulário e mostrar "o link não vale mais".
 */
export function lerLink(
  db: Banco,
  area: Area,
  token: string,
  agora: Date = new Date(),
): LeituraLink {
  const leitura = validarTokenReset(db, token, agora);
  if (!leitura.ok) return { ok: false, motivo: leitura.motivo };
  if (areaDoEscopo(leitura.escopo) !== area) return { ok: false, motivo: 'area_errada' };
  return {
    ok: true,
    email: leitura.email,
    emailMascarado: mascararEmail(leitura.email),
    nome: leitura.nome,
  };
}

/** Regras de senha mostradas na tela. Mesma fonte da validação do servidor. */
export const REGRAS_SENHA = [
  `Pelo menos ${SENHA_TAMANHO_MINIMO} caracteres.`,
  'Não pode ser só números nem um caractere repetido.',
  'Não pode ser igual à senha anterior.',
] as const;

export type ResultadoAplicacao =
  | { ok: true }
  | {
      ok: false;
      /** Mensagem geral: link recusado ou senha repetida. */
      erro?: string;
      /** Mensagem por campo. */
      campos?: { senha?: string; confirmacao?: string };
      /** Lista de regras que a senha não cumpriu. */
      problemas?: string[];
      /** `true` quando o token não vale mais: a tela troca de estado. */
      linkInvalido?: boolean;
    };

export type EntradaAplicacao = {
  area: Area;
  token: string;
  senha: string;
  confirmacao: string;
  ip?: string | null;
  userAgent?: string | null;
};

/**
 * Aplica a nova senha. A ordem importa: tudo o que pode ser recusado sem gastar
 * o token é conferido antes de chamar `redefinirSenha`, porque o token é de uso
 * único — errar a confirmação não pode custar o link à pessoa.
 */
export async function aplicarRedefinicao(
  db: Banco,
  entrada: EntradaAplicacao,
  agora: Date = new Date(),
): Promise<ResultadoAplicacao> {
  const leitura = lerLink(db, entrada.area, entrada.token, agora);
  if (!leitura.ok) {
    return { ok: false, erro: MENSAGEM_LINK[leitura.motivo], linkInvalido: true };
  }

  if (entrada.senha === '') {
    return { ok: false, campos: { senha: 'Escolha uma senha.' } };
  }
  if (entrada.senha !== entrada.confirmacao) {
    return {
      ok: false,
      campos: { confirmacao: 'As duas senhas não são iguais.' },
    };
  }

  const resultado = await redefinirSenha(
    db,
    {
      token: entrada.token,
      novaSenha: entrada.senha,
      ip: entrada.ip ?? null,
      userAgent: entrada.userAgent ?? null,
    },
    agora,
  );

  if (resultado.ok) return { ok: true };

  if (resultado.motivo === 'senha_fraca') {
    return {
      ok: false,
      campos: { senha: 'Esta senha não atende à política mínima.' },
      problemas: resultado.problemas ?? [],
    };
  }
  if (resultado.motivo === 'senha_repetida') {
    return {
      ok: false,
      campos: { senha: 'Escolha uma senha diferente da anterior.' },
    };
  }
  // Sobra o caso de corrida: o token venceu, foi usado ou substituído entre o
  // render da tela e o envio do formulário.
  return { ok: false, erro: MENSAGEM_LINK[resultado.motivo], linkInvalido: true };
}
