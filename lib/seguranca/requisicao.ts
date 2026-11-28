/**
 * Porteiro de toda mutação (seção 8).
 *
 * Uma só função a chamar no começo de qualquer rota ou ação que altere estado:
 * ela confere método, origem, token de CSRF e os dois limites de taxa, nessa
 * ordem — a mais barata antes da que toca o banco. Centralizar é o que permite
 * dizer "toda mutação está protegida" sem auditar rota por rota.
 *
 * O resultado traz o motivo exato da recusa para o log e a auditoria, e o
 * status HTTP a devolver. A mensagem ao usuário é sempre neutra: dizer a um
 * atacante *qual* barreira o pegou é entregar o mapa.
 */
import type { Banco } from '../db/driver.ts';
import { config } from '../config/ambiente.ts';
import { log } from '../log.ts';
import {
  CABECALHO_CSRF,
  CAMPO_CSRF,
  nomeCookieCsrf,
  metodoMuta,
  validarTokenCsrf,
  verificarOrigem,
  vinculoDe,
  type AreaProtegida,
  type MotivoCsrf,
  type MotivoOrigem,
} from './csrf.ts';
import { consumirLimite, type AcaoLimitada, type Dimensao } from './limite.ts';

/**
 * Endereço de origem da requisição.
 *
 * `x-forwarded-for` só é lido quando `CONFIAR_PROXY` está ligado. Confiar no
 * cabeçalho sem proxy na frente é pior que não ter limite por IP: qualquer um
 * forja o valor e ganha uma chave nova a cada requisição. Com proxy, o salto
 * confiável é o **último** da lista — os anteriores são escritos pelo cliente.
 */
export function ipDaRequisicao(
  cabecalhos: Headers,
  enderecoDireto?: string | null,
): string | null {
  if (config.confiarProxy) {
    const encaminhado = cabecalhos.get('x-forwarded-for');
    if (encaminhado) {
      const saltos = encaminhado
        .split(',')
        .map((p) => p.trim())
        .filter((p) => p !== '');
      const ultimo = saltos.at(-1);
      if (ultimo) return ultimo;
    }
    const real = cabecalhos.get('x-real-ip');
    if (real) return real.trim();
  }
  return enderecoDireto ?? null;
}

/**
 * Endereço **observado** na requisição, para campo probatório — nunca para
 * controle.
 *
 * `ipDaRequisicao` existe para limite por IP e para a trilha, e por isso
 * descarta `x-forwarded-for` sem `CONFIAR_PROXY`: valor forjável não pode
 * virar chave de limite. Mas há um lugar em que o endereço **é o dado**, e não
 * um controle: a evidência do aceite de contrato, que a seção 5.4 exige
 * registrar com "IP e evidências técnicas disponíveis".
 *
 * Com a configuração que o projeto documenta (`CONFIAR_PROXY=0`), `x-forwarded-for`
 * é descartado — e o cabeçalho é posto pelo **próprio servidor** com o endereço
 * do socket, inclusive em desenvolvimento. O resultado era um aceite impossível:
 * sem IP, o esquema (`014_contratos.sql`) recusa a evidência de origem `CENTRAL`,
 * e a empresa não conseguia aceitar o contrato em nenhum ambiente. Achado da
 * revisão independente da 4.10.
 *
 * O que esta função devolve é "o endereço que apareceu nesta requisição", e a
 * evidência vale como tal: ele não autoriza nada, não escolhe tenant e não abre
 * porta. Primeiro salto, e não o último, porque sem proxy confiável o que
 * interessa é o que o cliente aparenta ser — a cadeia inteira é informativa.
 */
export function ipObservado(cabecalhos: Headers): string | null {
  const confiavel = ipDaRequisicao(cabecalhos);
  if (confiavel) return confiavel;

  const encaminhado = cabecalhos.get('x-forwarded-for');
  const primeiro = encaminhado
    ?.split(',')
    .map((parte) => parte.trim())
    .find((parte) => parte !== '');
  if (primeiro) return primeiro;

  const real = cabecalhos.get('x-real-ip')?.trim();
  return real && real !== '' ? real : null;
}

export type MotivoRecusa =
  | 'metodo_nao_permitido'
  | MotivoOrigem
  | MotivoCsrf
  | 'limite_excedido';

export type ContextoProtecao = {
  /** Área que está sendo mutada: define o cookie de CSRF e o vínculo. */
  area: AreaProtegida;
  /** Ação do catálogo de limites. */
  acao: AcaoLimitada;
  /** Id da sessão, quando há. Amarra o token de CSRF à sessão. */
  sessaoId?: string | null;
  /** E-mail tentado ou id do usuário, para o limite por identidade. */
  identidade?: string | null;
  /** Endereço direto do cliente, quando o servidor o conhece. */
  enderecoDireto?: string | null;
};

export type ResultadoProtecao =
  | { ok: true; ip: string | null }
  | {
      ok: false;
      motivo: MotivoRecusa;
      status: 400 | 403 | 405 | 429;
      /** Preenchido só na recusa por limite. */
      dimensao?: Dimensao;
      liberaEm?: Date;
      /** Segundos a devolver no cabeçalho `Retry-After`. */
      esperarSegundos?: number;
      ip: string | null;
    };

/** Token de CSRF que a requisição apresentou: cabeçalho ou campo do formulário. */
export function tokenApresentado(cabecalhos: Headers, corpo?: FormData | null): string | null {
  const doCabecalho = cabecalhos.get(CABECALHO_CSRF);
  if (doCabecalho) return doCabecalho;
  const doCampo = corpo?.get(CAMPO_CSRF);
  return typeof doCampo === 'string' && doCampo !== '' ? doCampo : null;
}

/** Lê um cookie do cabeçalho `Cookie` sem depender de `next/headers`. */
export function cookieDoCabecalho(cabecalhos: Headers, nome: string): string | null {
  const cru = cabecalhos.get('cookie');
  if (!cru) return null;
  for (const parte of cru.split(';')) {
    const corte = parte.indexOf('=');
    if (corte < 0) continue;
    if (parte.slice(0, corte).trim() !== nome) continue;
    try {
      return decodeURIComponent(parte.slice(corte + 1).trim());
    } catch {
      // Valor com percent-codificação quebrada (`%zz`). Sem o `try`, o
      // `URIError` subia de dentro do porteiro e virava 500 em toda mutação —
      // um cookie estragado transformava recusa limpa em erro de servidor.
      // Cookie indecodificável é cookie que não serve: trata como ausente.
      return null;
    }
  }
  return null;
}

/**
 * Confere as quatro barreiras. `corpo` é opcional: passe o `FormData` já lido
 * quando o token vier em campo de formulário em vez de cabeçalho.
 */
export function protegerMutacao(
  db: Banco,
  requisicao: { method: string; headers: Headers },
  contexto: ContextoProtecao,
  corpo?: FormData | null,
  agora: Date = new Date(),
): ResultadoProtecao {
  const ip = ipDaRequisicao(requisicao.headers, contexto.enderecoDireto);

  const recusar = (
    motivo: MotivoRecusa,
    status: 400 | 403 | 405 | 429,
    extra: Partial<ResultadoProtecao> = {},
  ): ResultadoProtecao => {
    log.warn('mutacao.recusada', {
      motivo,
      status,
      acao: contexto.acao,
      area: contexto.area,
      ip,
      identidade: contexto.identidade ?? null,
    });
    return { ok: false, motivo, status, ip, ...extra } as ResultadoProtecao;
  };

  if (!metodoMuta(requisicao.method)) {
    // Chamar o porteiro num GET é erro de programação: método seguro não muta.
    return recusar('metodo_nao_permitido', 405);
  }

  const origem = verificarOrigem(requisicao.headers);
  if (!origem.ok) return recusar(origem.motivo, 403);

  // O cofre segue o vínculo: mutação anônima lê o cookie anônimo, mutação com
  // sessão lê o da sessão. Nenhuma das duas enxerga a sobra da outra.
  const vinculo = vinculoDe(contexto.area, contexto.sessaoId);
  const csrf = validarTokenCsrf(
    cookieDoCabecalho(
      requisicao.headers,
      nomeCookieCsrf(contexto.area, contexto.sessaoId),
    ),
    tokenApresentado(requisicao.headers, corpo),
    vinculo,
  );
  if (!csrf.ok) return recusar(csrf.motivo, 403);

  const limite = consumirLimite(
    db,
    { acao: contexto.acao, ip, identidade: contexto.identidade ?? null },
    agora,
  );
  if (!limite.ok) {
    const esperarSegundos = Math.max(
      1,
      Math.ceil((limite.liberaEm.getTime() - agora.getTime()) / 1000),
    );
    return recusar('limite_excedido', 429, {
      dimensao: limite.dimensao,
      liberaEm: limite.liberaEm,
      esperarSegundos,
    });
  }

  return { ok: true, ip };
}

/** Mensagem neutra por classe de recusa, pronta para a tela. */
export function mensagemRecusa(resultado: ResultadoProtecao): string {
  if (resultado.ok) return '';
  if (resultado.motivo === 'limite_excedido') {
    return 'Muitas tentativas em pouco tempo. Aguarde alguns minutos e tente novamente.';
  }
  if (resultado.motivo === 'metodo_nao_permitido') {
    return 'Operação não permitida.';
  }
  return 'Não foi possível concluir a operação. Recarregue a página e tente novamente.';
}
