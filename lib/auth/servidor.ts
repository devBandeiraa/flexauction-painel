/**
 * Ponte entre a autenticação e o Next.js (seções 2 e 8).
 *
 * Único módulo que importa `next/headers`. Tudo que decide regra mora em
 * `login.ts`, `sessao.ts` e `tenant/contexto.ts`, que não conhecem HTTP e por
 * isso são testáveis sem subir servidor. Aqui só se lê cookie, grava cookie e
 * redireciona.
 *
 * **Quem pode gravar cookie.** No Next.js 14, `cookies().set()` funciona em
 * Server Action e em Route Handler, e lança em Server Component. Por isso as
 * funções de escrita abaixo só são chamadas de dentro de ações; as de leitura
 * servem aos dois.
 *
 * **A sessão é a autoridade.** O middleware olha só a presença do cookie; é
 * aqui que a sessão é conferida contra o banco — validade absoluta, janela de
 * inatividade, revogação, escopo da área e segundo fator.
 */
import { cookies, headers } from 'next/headers';
import { redirect } from 'next/navigation';
import { banco } from '../db/driver.ts';
import { config } from '../config/ambiente.ts';
import {
  lerSessao,
  renovarSessao,
  type EscopoSessao,
  type MotivoRecusa,
  type Sessao,
} from './sessao.ts';
import { opcoesCookieExpirado, opcoesCookieSessao, NOME_COOKIE } from './cookie.ts';
import { contextoDaSessao, type Contexto } from '../tenant/contexto.ts';
import { ESCOPO_DA_AREA } from './login.ts';
import { destinoSeguro, RAIZ_DA_AREA, ROTA_LOGIN, ROTA_MFA, type Area } from './rotas.ts';

export { destinoSeguro } from './rotas.ts';
import { gerarTokenCsrf } from '../seguranca/csrf.ts';
import { ipDaRequisicao } from '../seguranca/requisicao.ts';
import {
  nomeCookieCsrf,
  opcoesCookieCsrf,
  vinculoDe,
  type AreaProtegida,
} from '../seguranca/csrf-comum.ts';

export type { Area };

/**
 * Dados da requisição que a auditoria registra e que o limite de taxa usa como
 * chave de IP.
 *
 * A leitura do endereço é delegada a `ipDaRequisicao`: ela é o único lugar com
 * a política de proxy, e ter uma segunda cópia da regra aqui já custou caro —
 * a cópia aplicava `CONFIAR_PROXY` ao `x-forwarded-for` e **esquecia** o
 * `x-real-ip`. Com isso qualquer cliente escrevia `x-real-ip: <qualquer coisa>`
 * e ganhava um balde de rate limiting novo a cada requisição, além de plantar o
 * IP que a trilha de auditoria registraria.
 */
export function requisicaoAtual(): { ip: string | null; userAgent: string | null } {
  const cab = headers();
  const ip = ipDaRequisicao(new Headers(cab), null);
  const userAgent = cab.get('user-agent');
  return {
    ip: ip && ip.length <= 100 ? ip : null,
    userAgent: userAgent ? userAgent.slice(0, 300) : null,
  };
}

/** Cabeçalhos da requisição como `Headers` mutável, para o porteiro de mutação. */
export function cabecalhosAtuais(): Headers {
  return new Headers(headers());
}

export type LeituraDaArea =
  | { ok: true; sessao: Sessao; ctx: Contexto }
  | { ok: false; motivo: MotivoRecusa | 'sem_cookie'; sessao?: Sessao };

export type OpcoesLeitura = {
  /**
   * Renovar a janela de inatividade quando a leitura passa. Verdadeiro em
   * página autenticada — navegar é usar. **Falso na tela de login**: ela é
   * pública, e renovar ali manteria viva para sempre uma sessão esquecida numa
   * aba aberta, que é o contrário do que a janela de inatividade existe para
   * fazer.
   */
  renovar?: boolean;
};

/** Sessão da área, conferida contra o banco. */
export function sessaoDaArea(
  area: Area,
  agora: Date = new Date(),
  opcoes: OpcoesLeitura = {},
): LeituraDaArea {
  const escopo: EscopoSessao = ESCOPO_DA_AREA[area];
  const token = cookies().get(NOME_COOKIE[escopo])?.value;
  if (!token) return { ok: false, motivo: 'sem_cookie' };

  const db = banco();
  const leitura = lerSessao(db, token, escopo, agora);
  if (!leitura.ok) return { ok: false, motivo: leitura.motivo, sessao: leitura.sessao };

  if (opcoes.renovar !== false) renovarSessao(db, leitura.sessao.id, agora);
  return { ok: true, sessao: leitura.sessao, ctx: contextoDaSessao(db, leitura.sessao) };
}

/**
 * Guarda de página autenticada. Sem sessão válida, redireciona para o login
 * preservando o destino; com segundo fator pendente, manda para a tela de MFA.
 */
export function exigirSessaoDaPagina(
  area: Area,
  caminhoAtual?: string,
): { sessao: Sessao; ctx: Contexto } {
  const leitura = sessaoDaArea(area);
  if (leitura.ok) return { sessao: leitura.sessao, ctx: leitura.ctx };

  if (leitura.motivo === 'mfa_pendente') redirect(ROTA_MFA[area]);

  const destino = caminhoAtual ? destinoSeguro(area, caminhoAtual) : RAIZ_DA_AREA[area];
  const parametro =
    destino === RAIZ_DA_AREA[area] ? '' : `?destino=${encodeURIComponent(destino)}`;
  redirect(`${ROTA_LOGIN[area]}${parametro}`);
}

/**
 * Sessão que ainda espera o segundo fator. Usada só pela tela de MFA, que é a
 * única página que um usuário com MFA pendente pode abrir.
 */
export function sessaoAguardandoMfa(area: Area): Sessao {
  // Sem renovar: a sessão ainda não passou pelo segundo fator, então ficar
  // nesta tela não deve manter a janela de inatividade aberta.
  const leitura = sessaoDaArea(area, new Date(), { renovar: false });
  if (leitura.ok) redirect(RAIZ_DA_AREA[area]);
  if (leitura.motivo === 'mfa_pendente' && leitura.sessao) return leitura.sessao;
  redirect(ROTA_LOGIN[area]);
}

// ---------------------------------------------------------------------------
// Escrita de cookie. Só de dentro de Server Action.
// ---------------------------------------------------------------------------

/** Área protegida correspondente, para o cookie de CSRF. */
export function areaProtegida(area: Area): AreaProtegida {
  return area;
}

export function definirCookieSessao(area: Area, token: string): void {
  const escopo = ESCOPO_DA_AREA[area];
  const { name, ...opcoes } = opcoesCookieSessao(escopo, config.sessaoValidadeHoras * 3600);
  cookies().set({ name, value: token, ...opcoes });
}

export function limparCookieSessao(area: Area): void {
  const { name, ...opcoes } = opcoesCookieExpirado(ESCOPO_DA_AREA[area]);
  cookies().set({ name, value: '', ...opcoes });
}

/**
 * Token de CSRF que a página repete no campo oculto do formulário.
 *
 * `sessaoId` escolhe o cofre: página pública (login, recuperação) não passa
 * nada e lê o cofre anônimo; página autenticada passa o id da sessão.
 */
export function tokenCsrfDaPagina(area: AreaProtegida, sessaoId?: string | null): string {
  return cookies().get(nomeCookieCsrf(area, sessaoId))?.value ?? '';
}

/**
 * Reemite o cookie de CSRF amarrado à sessão nova.
 *
 * Chamado no login: a partir daí, o token da área vale só para aquela sessão.
 * Sem isto, o token anônimo da tela de login continuaria servindo para mutação
 * autenticada — que é exatamente o que o vínculo existe para impedir.
 */
export function rotacionarCsrfParaSessao(area: Area, sessaoId: string): void {
  const { name, ...opcoes } = opcoesCookieCsrf(area, sessaoId);
  cookies().set({ name, value: gerarTokenCsrf(vinculoDe(area, sessaoId)), ...opcoes });
}

/**
 * Apaga o cookie de CSRF **da sessão**, no logout: o token estava amarrado à
 * sessão que acabou. O cofre anônimo não é tocado — é dele que a tela de login
 * para onde a pessoa está indo vai precisar.
 */
export function limparCsrf(area: AreaProtegida, sessaoId: string = 'qualquer'): void {
  const { name, ...opcoes } = opcoesCookieCsrf(area, sessaoId);
  cookies().set({ name, value: '', ...opcoes, maxAge: 0 });
}
