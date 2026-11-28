/**
 * Tipos e nomes de campo da tela de segurança da conta, na Central
 * (seção 8; tarefa 4.14).
 *
 * Mora num módulo sem nenhum import de servidor porque é o que atravessa a
 * fronteira servidor/cliente: `SegundoFatorDaConta` é `'use client'` e não pode
 * puxar `next/headers`, o banco nem `node:crypto`. Regra, em `seguranca.ts`.
 */

/**
 * Papéis do cliente que administram o próprio segundo fator.
 *
 * Só o administrador, como a seção 8 escreve ("oferecer MFA aos administradores
 * dos clientes"). Estender a oferta aos outros papéis do cliente é acrescentar
 * uma chave a esta lista — nada mais olha o papel.
 *
 * Mora neste módulo, e não em `seguranca.ts`, porque a navegação da Central
 * também a consulta: importar o serviço de lá arrastaria `node:crypto`, o
 * banco e o gerador de QR para qualquer componente de cliente que importasse a
 * navegação.
 */
export const PAPEIS_QUE_GERENCIAM_O_PROPRIO_FATOR: readonly string[] = ['CLIENTE_ADMIN'];

/** Rota da tela, para o desvio de login voltar a ela depois da entrada. */
export const ROTA_SEGURANCA_CENTRAL = '/central/seguranca';

export const CAMPO_SEGURANCA = {
  codigo: 'codigo_segundo_fator',
} as const;

/** Desenho do QR: só o atributo `d` de um `path` e o lado do `viewBox`. */
export type DesenhoQr = { caminho: string; lado: number };

/** Inscrição começada e ainda não confirmada, do jeito que a tela mostra. */
export type InscricaoPendenteNaTela = {
  /** Chave base32, para digitar à mão quando a câmera não é opção. */
  chave: string;
  /** `otpauth://`, que em celular abre o aplicativo direto. */
  uri: string;
  qr: DesenhoQr;
};

export type MinhaSeguranca = {
  /**
   * O papel desta sessão pode **começar** uma ativação? Quando `false`, nenhuma
   * chave é lida do banco e a tela explica qual perfil ativa o fator.
   *
   * Não se confunde com `ativo`, e a diferença tem um caso real: quem ativou o
   * fator como administrador e depois passou o bastão (`definirPerfilDoMembro`
   * deixa trocar o próprio perfil) continua entrando com o segundo fator, e
   * precisa poder desligá-lo. Ligar segue o papel; desligar segue o fator.
   */
  podeAtivar: boolean;
  /** Nome do papel, para a tela dizer qual perfil está vendo a página. */
  papel: string;
  /** Segundo fator confirmado e valendo no próximo login. */
  ativo: boolean;
  /** `null` quando não há inscrição começada, ou quando já está ativa. */
  pendente: InscricaoPendenteNaTela | null;
  /** Códigos de recuperação ainda não usados. */
  codigosRestantes: number;
};

/**
 * O que a tela recebe de volta das Server Actions.
 *
 * `codigos` só vem no retorno da confirmação, e é a única vez em que os códigos
 * de recuperação existem em texto: eles não são relidos em render nenhum.
 */
export type EstadoSeguranca = {
  erro?: string;
  codigos?: string[];
  desativado?: boolean;
  /**
   * Ativação começada: há chave pendente nova no banco.
   *
   * Existe porque o sucesso desta ação não muda nada no estado do formulário —
   * ele muda o que o **servidor** tem a dizer. O marcador é o que faz o
   * componente pedir `router.refresh()`, como as outras telas que gravam
   * fazem; sem ele a tela ficava no desenho "desativado" com a chave já criada
   * no banco, e o botão de ativar parecia não funcionar.
   */
  iniciado?: boolean;
  /** Muda a cada resposta: é o que faz o leitor de tela reanunciar o aviso. */
  tentativa?: number;
};

export const ESTADO_SEGURANCA_INICIAL: EstadoSeguranca = {};
