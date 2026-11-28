/**
 * Rate limiting por IP e por identidade (seção 8).
 *
 * Janela deslizante gravada no banco: uma linha por tentativa aceita, contagem
 * das linhas dentro da janela. Contador em memória zeraria a cada reinício do
 * processo e divergiria entre réplicas — ou seja, não limitaria nada.
 *
 * **Duas dimensões, sempre as duas.** Só por identidade, um atacante troca de
 * e-mail e segue tentando. Só por IP, um escritório inteiro atrás de um NAT
 * trava por culpa de um usuário. Então cada ação tem um teto por IP e um teto
 * por identidade, e estourar qualquer um dos dois já recusa.
 *
 * **Recusa não conta.** Tentativa recusada pelo limite não grava evento novo.
 * Se gravasse, quem insiste empurraria a janela para sempre e nunca sairia do
 * bloqueio — o que vira negação de serviço contra o dono da conta.
 *
 * A identidade é o e-mail tentado ou o id do usuário, nunca a senha, o token
 * nem o código tentados.
 */
import type { Banco } from '../db/driver.ts';
import { config } from '../config/ambiente.ts';
import { novoId } from '../dominio/id.ts';
import { log } from '../log.ts';

export type Dimensao = 'IP' | 'IDENTIDADE';

export type Limite = {
  /** Tamanho da janela deslizante, em segundos. */
  janelaSegundos: number;
  /** Teto de tentativas por endereço de origem dentro da janela. */
  porIp: number;
  /** Teto de tentativas por identidade (e-mail ou id de usuário). */
  porIdentidade: number;
};

export type AcaoLimitada =
  | 'login'
  | 'mfa.verificar'
  | 'senha.reset.solicitar'
  | 'senha.reset.aplicar'
  | 'cadastro.criar'
  | 'cadastro.email.reenviar'
  | 'documento.upload'
  | 'convite.aceitar'
  | 'api.mutacao';

/**
 * Catálogo de ações limitadas. Chave nova entra aqui, não espalhada pelo
 * código: é esta tabela que se lê para auditar a política de abuso.
 *
 * Os tetos são folgados para uso humano normal e apertados para automação.
 * `login`, `senha.reset.solicitar` e companhia reaproveitam os números
 * configuráveis já existentes, para a plataforma ter um só valor de verdade.
 */
export function limites(): Record<AcaoLimitada, Limite> {
  return {
    // Autenticação.
    login: {
      janelaSegundos: config.loginBloqueioMinutos * 60,
      porIp: config.loginMaxTentativas * 4,
      porIdentidade: config.loginMaxTentativas,
    },
    'mfa.verificar': { janelaSegundos: 10 * 60, porIp: 30, porIdentidade: 8 },
    'senha.reset.solicitar': {
      janelaSegundos: 60 * 60,
      porIp: 10,
      porIdentidade: config.resetSenhaMaxPorHora,
    },
    'senha.reset.aplicar': { janelaSegundos: 60 * 60, porIp: 20, porIdentidade: 10 },
    // Superfície pública (usada a partir da fase 2).
    'cadastro.criar': { janelaSegundos: 60 * 60, porIp: 10, porIdentidade: 3 },
    'cadastro.email.reenviar': { janelaSegundos: 60 * 60, porIp: 20, porIdentidade: 5 },
    'documento.upload': { janelaSegundos: 10 * 60, porIp: 60, porIdentidade: 30 },
    // Aceite de convite (seção 5.3): superfície pública sem identidade — quem
    // aceita ainda não tem conta —, então quem segura a enxurrada é o teto por
    // IP. Dez por hora é folgado para quem erra a senha algumas vezes e
    // apertado para quem varre tokens.
    'convite.aceitar': { janelaSegundos: 60 * 60, porIp: 10, porIdentidade: 5 },
    // Teto geral de mutação autenticada: pega laço descontrolado e script.
    'api.mutacao': { janelaSegundos: 60, porIp: 120, porIdentidade: 60 },
  };
}

export function limiteDa(acao: AcaoLimitada): Limite {
  const encontrado = limites()[acao];
  if (!encontrado) throw new Error(`Ação sem limite configurado: ${acao}`);
  return encontrado;
}

export type EntradaLimite = {
  acao: AcaoLimitada;
  /** Endereço de origem. Desconhecido vira uma chave própria, não um passe. */
  ip?: string | null;
  /** E-mail tentado ou id do usuário. Nulo em ação sem identidade. */
  identidade?: string | null;
};

export type ResultadoLimite =
  | { ok: true; restanteIp: number; restanteIdentidade: number | null }
  | { ok: false; dimensao: Dimensao; limite: number; liberaEm: Date };

const SEM_IP = 'desconhecido';

function chaveDe(dimensao: Dimensao, valor: string | null | undefined): string {
  if (dimensao === 'IP') return (valor ?? SEM_IP).trim().toLowerCase() || SEM_IP;
  return (valor ?? '').trim().toLowerCase();
}

function eventosNaJanela(
  db: Banco,
  acao: AcaoLimitada,
  dimensao: Dimensao,
  chave: string,
  desde: Date,
): { total: number; maisAntigo: string | null } {
  const linha = db.one<{ total: number; mais_antigo: string | null }>(
    `SELECT COUNT(*) AS total, MIN(ocorrido_em) AS mais_antigo
       FROM rate_limit_eventos
      WHERE acao = ? AND dimensao = ? AND chave = ? AND ocorrido_em >= ?`,
    [acao, dimensao, chave, desde.toISOString()],
  );
  return { total: linha?.total ?? 0, maisAntigo: linha?.mais_antigo ?? null };
}

function registrar(
  db: Banco,
  acao: AcaoLimitada,
  dimensao: Dimensao,
  chave: string,
  agora: Date,
): void {
  db.run(
    `INSERT INTO rate_limit_eventos (id, acao, dimensao, chave, ocorrido_em)
     VALUES (?, ?, ?, ?, ?)`,
    [novoId('lim'), acao, dimensao, chave, agora.toISOString()],
  );
}

function recusa(
  entrada: EntradaLimite,
  dimensao: Dimensao,
  limite: number,
  maisAntigo: string | null,
  janelaSegundos: number,
  agora: Date,
): ResultadoLimite {
  const base = maisAntigo ? new Date(maisAntigo) : agora;
  const liberaEm = new Date(base.getTime() + janelaSegundos * 1000);
  log.warn('limite.excedido', {
    acao: entrada.acao,
    dimensao,
    limite,
    liberaEm: liberaEm.toISOString(),
    ip: entrada.ip ?? null,
    identidade: entrada.identidade ?? null,
  });
  return { ok: false, dimensao, limite, liberaEm };
}

/** Recusa levada para fora da transação: lançar é o que desfaz a gravação. */
class RecusaDoLimite extends Error {
  veredito: ResultadoLimite;

  constructor(veredito: ResultadoLimite) {
    super('limite excedido');
    this.veredito = veredito;
  }
}

/**
 * Consome uma tentativa. Devolve `ok: false` com a dimensão estourada e a hora
 * em que a janela libera; nesse caso nada é gravado.
 *
 * Chame **antes** de executar a operação. Cada chamada gasta uma tentativa, e é
 * isso que se quer: tentativa malsucedida precisa custar igual à bem-sucedida,
 * senão o limite só atrasa quem erra a senha uma vez.
 *
 * **Grava primeiro, conta depois, tudo numa transação** (D-212, D-272). Contar
 * antes do `BEGIN` furava o teto: N pedidos paralelos liam a mesma contagem
 * abaixo do limite e cada um gravava a sua tentativa, então vinte tentativas de
 * senha passavam onde o teto era cinco. Com o `INSERT` abrindo a transação, a
 * gravação pega o lock de escrita e serializa as conexões, e a contagem abaixo
 * já enxerga toda tentativa concorrente — inclusive a própria. Estourou:
 * `ROLLBACK`, e a tentativa recusada não fica gravada (terceira regra do
 * módulo).
 */
export function consumirLimite(
  db: Banco,
  entrada: EntradaLimite,
  agora: Date = new Date(),
): ResultadoLimite {
  const limite = limiteDa(entrada.acao);
  const desde = new Date(agora.getTime() - limite.janelaSegundos * 1000);

  const chaveIp = chaveDe('IP', entrada.ip);
  const chaveIdentidade = chaveDe('IDENTIDADE', entrada.identidade);
  const temIdentidade = chaveIdentidade !== '';
  // Endereço desconhecido **não** vira uma chave compartilhada. Juntar todo
  // mundo num balde `desconhecido` transformaria o limite por IP em negação de
  // serviço de plataforma: vinte tentativas de uma pessoa fechariam o login
  // para todas as outras. Sem endereço, sobra a dimensão de identidade, que
  // continua correta — e o endereço some justamente onde não há proxy
  // confiável configurado (ver `CONFIAR_PROXY`).
  const temIp = (entrada.ip ?? '').trim() !== '';

  if (!temIp && !temIdentidade) {
    // Nada para contar: nem origem, nem quem. Acontece quando a aplicação roda
    // sem proxy confiável numa ação sem identidade — e aí não há limite
    // nenhum valendo, o que a operação precisa saber.
    log.warn('limite.sem_origem_nem_identidade', { acao: entrada.acao });
  }

  try {
    return db.transacao(() => {
      if (temIp) registrar(db, entrada.acao, 'IP', chaveIp, agora);
      if (temIdentidade) registrar(db, entrada.acao, 'IDENTIDADE', chaveIdentidade, agora);

      // As contagens já incluem a tentativa gravada acima, então o teto é `>` e
      // não `>=`: total de 6 com teto 5 é a sexta tentativa, que recusa e é
      // desfeita pelo `ROLLBACK`.
      const ip = temIp ? eventosNaJanela(db, entrada.acao, 'IP', chaveIp, desde) : null;
      if (ip && ip.total > limite.porIp) {
        throw new RecusaDoLimite(
          recusa(entrada, 'IP', limite.porIp, ip.maisAntigo, limite.janelaSegundos, agora),
        );
      }

      const identidade = temIdentidade
        ? eventosNaJanela(db, entrada.acao, 'IDENTIDADE', chaveIdentidade, desde)
        : null;
      if (identidade && identidade.total > limite.porIdentidade) {
        throw new RecusaDoLimite(
          recusa(
            entrada,
            'IDENTIDADE',
            limite.porIdentidade,
            identidade.maisAntigo,
            limite.janelaSegundos,
            agora,
          ),
        );
      }

      return {
        ok: true,
        restanteIp: ip ? limite.porIp - ip.total : limite.porIp,
        restanteIdentidade: identidade ? limite.porIdentidade - identidade.total : null,
      };
    });
  } catch (erro) {
    if (erro instanceof RecusaDoLimite) return erro.veredito;
    throw erro;
  }
}

/** Quanto falta para estourar, sem gastar tentativa. Serve à tela e ao teste. */
export function restanteDoLimite(
  db: Banco,
  entrada: EntradaLimite,
  agora: Date = new Date(),
): { restanteIp: number; restanteIdentidade: number | null } {
  const limite = limiteDa(entrada.acao);
  const desde = new Date(agora.getTime() - limite.janelaSegundos * 1000);
  const temIp = (entrada.ip ?? '').trim() !== '';
  const ip = temIp
    ? eventosNaJanela(db, entrada.acao, 'IP', chaveDe('IP', entrada.ip), desde)
    : null;
  const chaveIdentidade = chaveDe('IDENTIDADE', entrada.identidade);
  const identidade =
    chaveIdentidade === ''
      ? null
      : eventosNaJanela(db, entrada.acao, 'IDENTIDADE', chaveIdentidade, desde);
  return {
    restanteIp: ip ? Math.max(0, limite.porIp - ip.total) : limite.porIp,
    restanteIdentidade: identidade ? Math.max(0, limite.porIdentidade - identidade.total) : null,
  };
}

/**
 * Apaga o histórico de uma identidade numa ação. Chamado no login
 * bem-sucedido: quem provou quem é não deve seguir pagando pelas tentativas
 * erradas anteriores.
 */
export function perdoarIdentidade(db: Banco, acao: AcaoLimitada, identidade: string): number {
  return db.run('DELETE FROM rate_limit_eventos WHERE acao = ? AND dimensao = ? AND chave = ?', [
    acao,
    'IDENTIDADE',
    chaveDe('IDENTIDADE', identidade),
  ]).alteradas;
}

/**
 * Remove evento mais velho que a maior janela do catálogo. Rotina de limpeza:
 * sem ela a tabela só cresce.
 */
export function limparLimitesAntigos(db: Banco, agora: Date = new Date()): number {
  const maiorJanela = Math.max(...Object.values(limites()).map((l) => l.janelaSegundos));
  const corte = new Date(agora.getTime() - maiorJanela * 1000).toISOString();
  return db.run('DELETE FROM rate_limit_eventos WHERE ocorrido_em < ?', [corte]).alteradas;
}
