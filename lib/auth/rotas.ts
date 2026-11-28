/**
 * Mapa de rotas das duas áreas e as duas decisões que dependem só do caminho:
 * se a rota exige sessão, e se um destino pedido é seguro.
 *
 * **Sem nenhum import**, de propósito. Este módulo é consumido pelo
 * `middleware.ts`, que roda no runtime de borda: qualquer dependência que
 * puxasse `node:crypto` (como `login.ts` puxa, por causa do hash de senha)
 * quebraria a compilação do middleware. Sem import também significa testável
 * direto, sem servidor e sem banco — que é como a proteção de rota é coberta.
 */

export type Area = 'PAINEL' | 'CENTRAL';

export const RAIZ_DA_AREA: Record<Area, string> = {
  PAINEL: '/admin',
  CENTRAL: '/central',
};

export const ROTA_LOGIN: Record<Area, string> = {
  PAINEL: '/admin/login',
  CENTRAL: '/central/login',
};

export const ROTA_MFA: Record<Area, string> = {
  PAINEL: '/admin/mfa',
  CENTRAL: '/central/mfa',
};

/**
 * Rotas de uma área que são públicas por natureza: é por elas que se entra.
 * Tudo o que não está nesta lista exige sessão — a regra é fechada por padrão,
 * então rota nova nasce protegida em vez de nascer aberta por esquecimento.
 */
export const SUFIXOS_PUBLICOS = [
  '/login',
  '/recuperar-senha',
  '/redefinir-senha',
  // `/convite` é a tela em que a pessoa convidada cria a conta (seção 5.3): ela
  // ainda não tem sessão, e exigir uma mandaria o convidado para o login, que é
  // onde ele não consegue entrar. Vale nas duas áreas porque o mapa é comum, e
  // a área sem convite simplesmente não tem a rota. A autorização ali é o token
  // do link, conferido por `lerConvitePorToken`.
  '/convite',
] as const;

/** Área de uma rota de aplicação, ou `null` se a rota não pertence a nenhuma. */
export function areaDaRotaDeApp(caminho: string): Area | null {
  for (const area of ['PAINEL', 'CENTRAL'] as const) {
    const raiz = RAIZ_DA_AREA[area];
    if (caminho === raiz || caminho.startsWith(`${raiz}/`)) return area;
  }
  return null;
}

/**
 * Área cuja sessão a rota exige, ou `null` quando a rota é pública.
 *
 * A tela de MFA **exige** sessão: ela é a parada de quem já se autenticou com
 * senha e ainda não apresentou o segundo fator.
 */
export function rotaExigeSessao(caminho: string): Area | null {
  const area = areaDaRotaDeApp(caminho);
  if (!area) return null;
  const relativo = caminho.slice(RAIZ_DA_AREA[area].length) || '/';
  const publica = SUFIXOS_PUBLICOS.some(
    (s) => relativo === s || relativo.startsWith(`${s}/`),
  );
  return publica ? null : area;
}

/**
 * Destino seguro depois do login.
 *
 * Aceita somente caminho interno da própria área. Qualquer outra coisa — URL
 * absoluta, `//host` (que o navegador lê como protocolo relativo), caminho de
 * outra área, caractere de controle — cai na raiz da área. É a defesa contra
 * redirecionamento aberto: o parâmetro vem da URL, logo vem de quem quiser.
 */
export function destinoSeguro(area: Area, valor: string | null | undefined): string {
  const raiz = RAIZ_DA_AREA[area];
  if (!valor) return raiz;
  const limpo = valor.trim();
  if (!limpo.startsWith('/') || limpo.startsWith('//')) return raiz;
  // Fora de ASCII imprimível, espaço ou contrabarra: ou é tentativa de
  // contornar a checagem, ou é caminho que não existe. Nos dois casos, raiz.
  if (/[^!-~]|\\/.test(limpo)) return raiz;
  // `..` em qualquer segmento: "/central/../admin" começa com a raiz certa e o
  // navegador resolve para a outra área. A checagem de prefixo sozinha não vê.
  if (limpo.split(/[/?#]/).some((parte) => parte === '..' || parte === '.')) return raiz;
  // Forma percent-codificada do mesmo truque (%2e%2e, %2E%2E).
  if (/%2e/i.test(limpo)) return raiz;
  if (limpo !== raiz && !limpo.startsWith(`${raiz}/`)) return raiz;
  // A tela de login nunca é destino: voltaria a pedir o que já foi dado.
  if (limpo === ROTA_LOGIN[area] || limpo.startsWith(`${ROTA_LOGIN[area]}?`)) return raiz;
  return limpo;
}
